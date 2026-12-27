use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

#[cfg(target_os = "ios")]
pub(super) fn directory(_: &tauri::AppHandle) -> Result<PathBuf, String> {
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
pub(super) fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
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

fn regular(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let meta = path.symlink_metadata().map_err(|_| "missing_share")?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit {
        return Err("invalid_share".into());
    }
    fs::read(path).map_err(|_| "missing_share".into())
}

fn batch(path: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid(id) {
        return Err("invalid_share".into());
    }
    let folder = path.join(format!("{id}.share"));
    if !folder.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err("missing_share".into());
    }
    Ok(folder)
}

// Only private, digest-named files are eligible. Never accept a path or content URI from JS.
pub(super) fn original(path: &Path, id: &str, key: &str) -> Result<Vec<u8>, String> {
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("invalid_original".into());
    }
    let bytes = regular(
        &batch(path, id)?.join(format!("{key}.bin")),
        64 * 1024 * 1024,
    )?;
    if super::original_digest(&bytes) != key {
        return Err("invalid_original".into());
    }
    Ok(bytes)
}

fn manifest(path: &Path, id: &str, bundled: bool) -> Result<serde_json::Value, String> {
    let raw = if bundled {
        regular(&batch(path, id)?.join("share.json"), 512 * 1024)?
    } else {
        regular(&path.join(format!("{id}.json")), 6 * 1024 * 1024)?
    };
    let value: serde_json::Value = serde_json::from_slice(&raw).map_err(|_| "invalid_share")?;
    if !value["title"].is_string() || !value["note"].is_string() {
        return Err("invalid_share".into());
    }
    if let Some(files) = value.get("files") {
        let files = files.as_array().ok_or("invalid_share")?;
        if !bundled || files.is_empty() || files.len() > 8 {
            return Err("invalid_share".into());
        }
        let mut total = 0;
        for file in files {
            let key = file["sha256"].as_str().ok_or("invalid_original")?;
            let bytes = original(path, id, key)?;
            total += bytes.len();
            if total > 128 * 1024 * 1024 || file["size"].as_u64() != Some(bytes.len() as u64) {
                return Err("invalid_original".into());
            }
        }
    }
    Ok(value)
}

fn next_except(path: &Path, skipped: &[String]) -> Result<Option<Entry>, String> {
    let files = match fs::read_dir(path) {
        Ok(files) => files,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut queue = vec![];
    for file in files {
        let file = file.map_err(|e| e.to_string())?;
        let name = file.file_name();
        let Some((id, ext)) = name.to_str().and_then(|s| s.rsplit_once('.')) else {
            continue;
        };
        if !valid(id) || !matches!(ext, "share" | "json") || skipped.iter().any(|s| s == id) {
            continue;
        }
        let age = file
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        queue.push((age, id.to_string(), ext == "share"));
    }
    queue.sort();
    let Some((_, id, bundled)) = queue.into_iter().next() else {
        return Ok(None);
    };
    let data = manifest(path, &id, bundled).unwrap_or(serde_json::Value::Null);
    Ok(Some((id, data)))
}

#[cfg(test)]
fn next(path: &Path) -> Result<Option<Entry>, String> {
    next_except(path, &[])
}

fn remove(path: &Path, id: &str) -> Result<(), String> {
    if !valid(id) {
        return Err("无效分享编号".into());
    }
    let folder = path.join(format!("{id}.share"));
    if folder.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        fs::remove_dir_all(folder).map_err(|e| e.to_string())?;
    }
    match fs::remove_file(path.join(format!("{id}.json"))) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn pending_shares(
    app: tauri::AppHandle,
    skip: Option<Vec<String>>,
) -> Result<Option<Entry>, String> {
    let path = directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || next_except(&path, &skip.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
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

#[test]
fn incomplete_batch_is_invisible_and_invalid_batch_can_be_skipped() {
    let path = std::env::temp_dir().join(format!(
        "timeisle-pending-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let id = "296ab626-e09a-45f7-92f3-5237588d10cb";
    let legacy = "bb003aaa-2acd-43e1-bd8c-7151062f1823";
    let pending = path.join(format!("{id}.tmp"));
    fs::create_dir_all(&pending).unwrap();
    let bytes = b"test";
    let key = super::original_digest(bytes);
    let manifest = serde_json::json!({"title":"一批","note":"离线分享","files":[{"name":"test.md","size":4,"sha256":key}]});
    fs::write(pending.join("share.json"), manifest.to_string()).unwrap();
    assert!(next(&path).unwrap().is_none());
    let batch = path.join(format!("{id}.share"));
    fs::rename(&pending, &batch).unwrap();
    assert!(next(&path).unwrap().unwrap().1.is_null());
    fs::write(
        path.join(format!("{legacy}.json")),
        r#"{"title":"旧分享","note":"URL"}"#,
    )
    .unwrap();
    assert_eq!(
        next_except(&path, &[id.to_string()]).unwrap().unwrap().0,
        legacy
    );
    remove(&path, legacy).unwrap();
    assert!(original(&path, id, "../share.json").is_err());
    assert!(original(&path, "../other", &key).is_err());
    fs::write(batch.join(format!("{key}.bin")), bytes).unwrap();
    assert_eq!(next(&path).unwrap().unwrap().1, manifest);
    assert_eq!(next(&path).unwrap().unwrap().0, id);
    remove(&path, id).unwrap();
    remove(&path, id).unwrap();
    assert!(!batch.exists());
    assert!(next(&path).unwrap().is_none());
    fs::remove_dir(path).unwrap();
}
