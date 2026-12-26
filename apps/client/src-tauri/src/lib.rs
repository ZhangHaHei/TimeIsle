#[cfg(desktop)]
mod desktop;
mod shares;
use rusqlite::{params, Connection, OptionalExtension};
use std::{fs, path::Path, time::Duration};
use tauri::Manager;

const DB_NAME: &str = "timeisle.sqlite3";
const STALE: &str = "stale_revision";

fn database_error(error: rusqlite::Error) -> String {
    if matches!(
        error.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
    ) {
        "damaged_database".into()
    } else if error.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull) {
        "storage_full".into()
    } else {
        error.to_string()
    }
}

fn open(path: &Path) -> Result<Connection, String> {
    fs::create_dir_all(path).map_err(|e| e.to_string())?;
    let file = path.join(DB_NAME);
    // An empty file can also be a truncated database. Only initialize a new
    // workspace when there was no file at all; never repair in place on open.
    let fresh = match fs::metadata(&file) {
        Ok(meta) if meta.len() == 0 => return Err("empty_database".into()),
        Ok(_) => false,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(e) => return Err(e.to_string()),
    };
    let db = Connection::open(file).map_err(database_error)?;
    db.busy_timeout(Duration::from_secs(3))
        .map_err(database_error)?;
    if fresh {
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS workspace (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                revision INTEGER NOT NULL CHECK (revision > 0),
                payload TEXT NOT NULL CHECK (json_valid(payload))
            );",
        )
        .map_err(database_error)?;
    }
    Ok(db)
}

fn read(db: &Connection) -> Result<Option<(i64, String)>, String> {
    // Run only on workspace load, not on each edit. The first read also
    // lets SQLite roll back a hot journal before judging the database.
    let check: String = db
        .query_row("PRAGMA quick_check(1)", [], |row| row.get(0))
        .map_err(database_error)?;
    if check != "ok" {
        return Err("damaged_database".into());
    }
    db.query_row(
        "SELECT revision, payload FROM workspace WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(database_error)
}

// The revision comparison belongs in the write statement so two processes
// cannot both replace the same snapshot, even on first launch.
fn write(db: &Connection, expected: i64, payload: &str) -> Result<i64, String> {
    let changed = if expected == 0 {
        db.execute(
            "INSERT INTO workspace VALUES (1, 1, ?1) ON CONFLICT(id) DO NOTHING",
            [payload],
        )
    } else {
        db.execute(
            "UPDATE workspace SET revision = revision + 1, payload = ?1
                    WHERE id = 1 AND revision = ?2",
            params![payload, expected],
        )
    }
    .map_err(database_error)?;
    if changed != 1 {
        return Err(STALE.into());
    }
    Ok(expected + 1)
}

fn root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

const RECOVERY: &str = "recovered";
fn has_recovery(path: &Path) -> Result<bool, String> {
    path.join(RECOVERY).try_exists().map_err(|e| e.to_string())
}

fn active(path: &Path, recovered: bool) -> Result<Connection, String> {
    if has_recovery(path)? != recovered {
        return Err(STALE.into());
    }
    if recovered {
        let dir = path.join(RECOVERY);
        // Never recreate a missing recovery file over an activated workspace.
        if !dir.join(DB_NAME).is_file() {
            return Err("missing_recovery".into());
        }
        open(&dir)
    } else {
        open(path)
    }
}

fn recover(path: &Path, expected: Option<i64>, payload: &str) -> Result<(), String> {
    if has_recovery(path)? || !path.join(DB_NAME).is_file() {
        return Err(STALE.into());
    }
    // A readable row may have failed the client's model validation. Its revision
    // must still match. I/O, busy and permission errors never authorize recovery.
    match open(path).and_then(|db| read(&db)) {
        Ok(Some((rev, _))) if Some(rev) == expected => (),
        Err(e)
            if expected.is_none()
                && matches!(e.as_str(), "empty_database" | "damaged_database") =>
        {
            ()
        }
        _ => return Err(STALE.into()),
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let pending = path.join(format!("recovery-{}-{stamp}", std::process::id()));
    fs::create_dir(&pending).map_err(|e| e.to_string())?;
    let result = (|| {
        let db = open(&pending)?;
        write(&db, 0, payload)?;
        drop(db);
        let (revision, saved) = read(&open(&pending)?)?.ok_or("empty_recovery")?;
        if revision != 1 || saved != payload {
            return Err("failed_verification".into());
        }
        // Publishing one populated directory makes activation atomic. A concurrent
        // recovery cannot replace a populated directory.
        fs::rename(&pending, path.join(RECOVERY)).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(pending.join(DB_NAME));
        let _ = fs::remove_dir(pending);
    }
    result
}

#[tauri::command]
fn recovered_workspace(app: tauri::AppHandle) -> Result<bool, String> {
    has_recovery(&root(&app)?)
}

#[tauri::command]
fn recover_workspace(
    app: tauri::AppHandle,
    expected: Option<i64>,
    payload: String,
) -> Result<(), String> {
    recover(&root(&app)?, expected, &payload)
}

#[tauri::command]
fn load_workspace(
    app: tauri::AppHandle,
    recovered: Option<bool>,
) -> Result<Option<(i64, String)>, String> {
    let recovered = recovered.unwrap_or(false);
    let row = read(&active(&root(&app)?, recovered)?)?;
    if recovered && row.is_none() {
        return Err("empty_recovery".into());
    }
    Ok(row)
}

#[tauri::command]
fn save_workspace(
    app: tauri::AppHandle,
    expected: i64,
    payload: String,
    recovered: Option<bool>,
) -> Result<i64, String> {
    write(
        &active(&root(&app)?, recovered.unwrap_or(false))?,
        expected,
        &payload,
    )
}

#[tauri::command]
async fn desktop_shortcut(app: tauri::AppHandle, key: String) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        desktop::register(&app, &key)
    }
    #[cfg(mobile)]
    {
        let _ = (app, key);
        Ok(false)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = desktop::configure(builder);
    builder
        .invoke_handler(tauri::generate_handler![
            recovered_workspace,
            recover_workspace,
            load_workspace,
            save_workspace,
            desktop_shortcut,
            shares::pending_shares,
            shares::ack_share
        ])
        .run(tauri::generate_context!())
        .expect("无法启动时光屿");
}

#[cfg(test)]
mod tests;
