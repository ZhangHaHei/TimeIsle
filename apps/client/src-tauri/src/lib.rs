#[cfg(desktop)]
mod desktop;
mod shares;
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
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

fn original_digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
type Originals = HashMap<String, String>;

fn with_originals(
    db: &Connection,
    expected: i64,
    payload: &str,
    originals: Originals,
    keep: Vec<String>,
) -> Result<i64, String> {
    with_queue(db, expected, payload, originals, keep, None)
}

fn with_queue(
    db: &Connection,
    expected: i64,
    payload: &str,
    originals: Originals,
    keep: Vec<String>,
    queue: Option<(&Path, HashMap<String, String>)>,
) -> Result<i64, String> {
    let tx = db.unchecked_transaction().map_err(database_error)?;
    let revision = write(&tx, expected, payload)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS originals(digest TEXT PRIMARY KEY, body BLOB NOT NULL)",
    )
    .map_err(database_error)?;
    let mut keep: HashSet<_> = keep.into_iter().collect();
    if let Some((path, batches)) = queue {
        for (key, id) in batches {
            if !keep.contains(&key) || originals.contains_key(&key) {
                return Err("invalid_original".into());
            }
            let bytes = shares::original(path, &id, &key)?;
            tx.execute(
                "INSERT OR REPLACE INTO originals VALUES(?1,?2)",
                params![key, bytes],
            )
            .map_err(database_error)?;
        }
    }
    for (key, encoded) in originals {
        if !keep.contains(&key) {
            return Err("invalid_original".into());
        }
        let bytes = STANDARD.decode(encoded).map_err(|_| "invalid_original")?;
        if bytes.is_empty() || bytes.len() > 64 * 1024 * 1024 || original_digest(&bytes) != key {
            return Err("invalid_original".into());
        }
        tx.execute(
            "INSERT OR REPLACE INTO originals VALUES(?1,?2)",
            params![key, bytes],
        )
        .map_err(database_error)?;
    }
    let keys = tx
        .prepare("SELECT digest FROM originals")
        .map_err(database_error)?
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(database_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(database_error)?;
    for key in keys {
        if !keep.remove(&key) {
            tx.execute("DELETE FROM originals WHERE digest=?1", [key])
                .map_err(database_error)?;
        }
    }
    if !keep.is_empty() {
        return Err("missing_original".into());
    }
    tx.commit().map_err(database_error)?;
    Ok(revision)
}

fn has_originals(db: &Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='originals')",
        [],
        |r| r.get(0),
    )
    .map_err(database_error)
}

// Only digest and length cross the webview bridge when opening the file center.
fn stored_sizes(db: &Connection) -> Result<Vec<(String, u64)>, String> {
    if !has_originals(db)? {
        return Ok(vec![]);
    }
    let mut query = db
        .prepare("SELECT digest, length(body) FROM originals")
        .map_err(database_error)?;
    let rows = query
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(database_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(database_error)
}

#[tauri::command]
async fn original_sizes(
    app: tauri::AppHandle,
    recovered: bool,
) -> Result<Vec<(String, u64)>, String> {
    let path = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || stored_sizes(&active(&path, recovered)?))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn load_original(
    app: tauri::AppHandle,
    recovered: bool,
    key: String,
    share: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    if let Some(id) = share {
        let bytes = shares::original(&shares::directory(&app)?, &id, &key)?;
        return Ok(tauri::ipc::Response::new(bytes));
    }
    let db = active(&root(&app)?, recovered)?;
    let data = if has_originals(&db)? {
        db.query_row("SELECT body FROM originals WHERE digest=?1", [key], |r| {
            r.get::<_, Vec<u8>>(0)
        })
        .optional()
        .map_err(database_error)?
        .unwrap_or_default()
    } else {
        Vec::new()
    };
    Ok(tauri::ipc::Response::new(data))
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

#[cfg(test)]
fn recover(path: &Path, expected: Option<i64>, payload: &str) -> Result<(), String> {
    recover_files(path, expected, payload, Originals::new(), vec![])
}
fn recover_files(
    path: &Path,
    expected: Option<i64>,
    payload: &str,
    originals: Originals,
    keep: Vec<String>,
) -> Result<(), String> {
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
        with_originals(&db, 0, payload, originals, keep)?;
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
    originals: Originals,
    keep: Vec<String>,
) -> Result<(), String> {
    recover_files(&root(&app)?, expected, &payload, originals, keep)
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
async fn save_workspace(
    app: tauri::AppHandle,
    expected: i64,
    payload: String,
    recovered: Option<bool>,
    originals: Originals,
    keep: Vec<String>,
    queued: Option<HashMap<String, String>>,
) -> Result<i64, String> {
    let path = root(&app)?;
    let source = match queued.filter(|v| !v.is_empty()) {
        Some(batch) => Some((shares::directory(&app)?, batch)),
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let db = active(&path, recovered.unwrap_or(false))?;
        match source {
            Some((queue, batch)) => with_queue(
                &db,
                expected,
                &payload,
                originals,
                keep,
                Some((&queue, batch)),
            ),
            None => with_originals(&db, expected, &payload, originals, keep),
        }
    })
    .await
    .map_err(|e| e.to_string())?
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
            load_original,
            original_sizes,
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
