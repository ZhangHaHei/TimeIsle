#[cfg(desktop)]
mod desktop;
mod shares;
use rusqlite::{params, Connection, OptionalExtension};
use std::{fs, path::Path, time::Duration};
use tauri::Manager;

const STALE: &str = "stale_revision";

fn open(path: &Path) -> Result<Connection, String> {
    fs::create_dir_all(path).map_err(|e| e.to_string())?;
    let db = Connection::open(path.join("timeisle.sqlite3")).map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(3))
        .map_err(|e| e.to_string())?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            revision INTEGER NOT NULL CHECK (revision > 0),
            payload TEXT NOT NULL CHECK (json_valid(payload))
        );",
    )
    .map_err(|e| e.to_string())?;
    Ok(db)
}

fn read(db: &Connection) -> Result<Option<(i64, String)>, String> {
    db.query_row(
        "SELECT revision, payload FROM workspace WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(|e| e.to_string())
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
    .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err(STALE.into());
    }
    Ok(expected + 1)
}

fn database(app: &tauri::AppHandle) -> Result<Connection, String> {
    open(&app.path().app_data_dir().map_err(|e| e.to_string())?)
}

#[tauri::command]
fn load_workspace(app: tauri::AppHandle) -> Result<Option<(i64, String)>, String> {
    read(&database(&app)?)
}

#[tauri::command]
fn save_workspace(app: tauri::AppHandle, expected: i64, payload: String) -> Result<i64, String> {
    write(&database(&app)?, expected, &payload)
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
mod tests {
    use super::*;

    #[test]
    fn restart_conflict_and_failed_write_preserve_the_last_snapshot() {
        let dir = std::env::temp_dir().join(format!(
            "timeisle-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let first = open(&dir).unwrap();
        let second = open(&dir).unwrap();
        assert_eq!(read(&first).unwrap(), None);
        assert_eq!(write(&first, 0, "{}").unwrap(), 1);
        assert_eq!(write(&second, 0, "{}").unwrap_err(), STALE);
        let snapshot = r#"{"timer":{"ms":600000,"start":0},"title":"练琴"}"#;
        assert_eq!(write(&second, 1, snapshot).unwrap(), 2);
        assert_eq!(write(&first, 1, "{}").unwrap_err(), STALE);
        assert!(write(&second, 2, "broken").is_err());
        drop(first);
        drop(second);
        assert_eq!(
            read(&open(&dir).unwrap()).unwrap(),
            Some((2, snapshot.to_owned()))
        );
        fs::remove_file(dir.join("timeisle.sqlite3")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
