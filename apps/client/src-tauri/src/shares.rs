use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

#[cfg(target_os = "ios")]
fn directory(_: &tauri::AppHandle) -> Result<PathBuf, String> {
    use std::ffi::{c_char, CStr};
    extern "C" {
        fn timeisle_group_path(buffer: *mut c_char, capacity: usize) -> bool;
    }
    let mut buffer = [0; 4096];
    // Foundation writes a null-terminated file system representation on success.
    unsafe {
        if !timeisle_group_path(buffer.as_mut_ptr(), buffer.len()) {
            return Err("App Group 不可用".into());
        }
        Ok(PathBuf::from(
            CStr::from_ptr(buffer.as_ptr())
                .to_str()
                .map_err(|e| e.to_string())?,
        )
        .join("incoming"))
    }
}

#[cfg(not(target_os = "ios"))]
fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    #[cfg(target_os = "android")]
    let root = root.join("files");
    Ok(root.join("incoming"))
}

fn valid(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

type Entry = (String, serde_json::Value);
fn next(path: &Path) -> Result<Option<Entry>, String> {
    let files = match fs::read_dir(path) {
        Ok(files) => files,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    for file in files {
        let file = file.map_err(|e| e.to_string())?;
        let name = file.file_name();
        let Some(id) = name
            .to_str()
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|s| valid(s))
        else {
            continue;
        };
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.len() > 6 * 1024 * 1024 {
            continue;
        }
        if let Ok(bytes) = fs::read(file.path()) {
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                if value["title"].is_string() && value["note"].is_string() {
                    return Ok(Some((id.to_string(), value)));
                }
            }
        }
    }
    Ok(None)
}

fn remove(path: &Path, id: &str) -> Result<(), String> {
    if !valid(id) {
        return Err("无效分享编号".into());
    }
    match fs::remove_file(path.join(format!("{id}.json"))) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn pending_shares(app: tauri::AppHandle) -> Result<Option<Entry>, String> {
    next(&directory(&app)?)
}

#[tauri::command]
pub async fn ack_share(app: tauri::AppHandle, id: String) -> Result<(), String> {
    remove(&directory(&app)?, &id)
}

#[test]
fn share_survives_repeated_reads_until_ack() {
    let id = "74dbb655-6746-40cf-80a0-35a7d9891867";
    let path = std::env::temp_dir().join(format!(
        "share-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&path).unwrap();
    let part = path.join("writing.tmp");
    fs::write(&part, r#"{"title":"灵感","note":"https://example.org"}"#).unwrap();
    assert_eq!(next(&path).unwrap(), None);
    fs::rename(part, path.join(format!("{id}.json"))).unwrap();
    assert!(remove(&path, "../workspace").is_err());
    assert_eq!(next(&path).unwrap().unwrap().0, id);
    assert_eq!(next(&path).unwrap().unwrap().1["title"], "灵感");
    remove(&path, id).unwrap();
    remove(&path, id).unwrap();
    assert_eq!(next(&path).unwrap(), None);
    fs::remove_dir(path).unwrap();
}
