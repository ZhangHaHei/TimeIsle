use super::*;
use std::{env, path::PathBuf, process, time::SystemTime};

const SNAPSHOT: &str = r#"{"timer":{"ms":600000,"start":0},"title":"练琴"}"#;

struct TempWorkspace(PathBuf);

impl TempWorkspace {
    fn new() -> Self {
        let dir = env::temp_dir().join(format!(
            "timeisle-test-{}-{}-{}",
            process::id(),
            std::thread::current()
                .name()
                .unwrap_or("test")
                .replace(':', "_"),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn db(&self) -> Connection {
        open(&self.0).unwrap()
    }
}

impl Drop for TempWorkspace {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

// Refuse to allocate any more pages on this connection only. Reopening
// restores the normal limit without consuming the host's free disk space.
fn cap_at_current_size(db: &Connection) {
    let pages: i64 = db.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    db.pragma_update(None, "max_page_count", pages).unwrap();
}

#[test]
fn restart_conflict_and_failed_write_preserve_the_last_snapshot() {
    let dir = TempWorkspace::new();
    let first = dir.db();
    let second = dir.db();
    assert_eq!(read(&first).unwrap(), None);
    assert_eq!(write(&first, 0, "{}").unwrap(), 1);
    assert_eq!(write(&second, 0, "{}").unwrap_err(), STALE);
    assert_eq!(write(&second, 1, SNAPSHOT).unwrap(), 2);
    assert_eq!(write(&first, 1, "{}").unwrap_err(), STALE);
    assert!(write(&second, 2, "broken").is_err());
    drop(first);
    drop(second);
    assert_eq!(read(&dir.db()).unwrap(), Some((2, SNAPSHOT.to_owned())));
}

#[test]
fn disk_full_keeps_revision_and_allows_retry() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    write(&db, 0, SNAPSHOT).unwrap();
    cap_at_current_size(&db);
    let next = serde_json::json!({"note": "x".repeat(128 * 1024)}).to_string();
    assert_eq!(write(&db, 1, &next).unwrap_err(), "storage_full");
    drop(db);
    let reopened = dir.db();
    assert_eq!(read(&reopened).unwrap(), Some((1, SNAPSHOT.to_owned())));
    assert_eq!(write(&reopened, 1, &next).unwrap(), 2);
    drop(reopened);
    assert_eq!(read(&dir.db()).unwrap(), Some((2, next)));
}

#[test]
fn out_of_space_on_first_import_leaves_database_ready_for_retry() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    cap_at_current_size(&db);
    let legacy = serde_json::json!({"note": "z".repeat(128 * 1024)}).to_string();
    assert_eq!(write(&db, 0, &legacy).unwrap_err(), "storage_full");
    drop(db);
    assert_eq!(read(&dir.db()).unwrap(), None);
    assert_eq!(write(&dir.db(), 0, &legacy).unwrap(), 1);
    assert_eq!(read(&dir.db()).unwrap(), Some((1, legacy)));
}

#[test]
fn uncommitted_pages_are_rolled_back_after_process_exit() {
    const CHILD: &str = "TIMEISLE_TEST_UNCOMMITTED_WORKSPACE";
    if let Some(path) = env::var_os(CHILD) {
        let db = open(Path::new(&path)).unwrap();
        assert_eq!(read(&db).unwrap(), Some((1, SNAPSHOT.to_owned())));
        db.execute_batch("BEGIN IMMEDIATE").unwrap();
        let next = serde_json::json!({"note": "y".repeat(256 * 1024)}).to_string();
        write(&db, 1, &next).unwrap();
        db.cache_flush().unwrap();
        // No connection drop or ROLLBACK. The next process must recover.
        process::exit(87);
    }

    let dir = TempWorkspace::new();
    write(&dir.db(), 0, SNAPSHOT).unwrap();
    let size = || dir.0.join(DB_NAME).metadata().unwrap().len();
    let committed_size = size();
    let status = process::Command::new(env::current_exe().unwrap())
        .args([
            "--exact",
            "tests::uncommitted_pages_are_rolled_back_after_process_exit",
        ])
        .env(CHILD, &dir.0)
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(87));
    assert!(size() > committed_size);
    assert!(
        dir.0
            .join("timeisle.sqlite3-journal")
            .metadata()
            .unwrap()
            .len()
            > 512
    );
    assert_eq!(read(&dir.db()).unwrap(), Some((1, SNAPSHOT.to_owned())));
    assert_eq!(size(), committed_size);
    assert_eq!(write(&dir.db(), 1, "{}").unwrap(), 2);
    assert_eq!(read(&dir.db()).unwrap(), Some((2, "{}".into())));
}

#[test]
fn damaged_or_unrelated_files_are_never_seeded() {
    let dir = TempWorkspace::new();
    let file = dir.0.join(DB_NAME);
    let db = Connection::open(&file).unwrap();
    db.execute_batch("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)")
        .unwrap();
    drop(db);
    let other = fs::read(&file).unwrap();
    for bytes in [other, b"not a database".to_vec(), vec![]] {
        fs::write(&file, &bytes).unwrap();
        assert!(open(&dir.0).and_then(|db| read(&db)).is_err());
        assert_eq!(fs::read(&file).unwrap(), bytes);
    }
}

#[test]
fn invalid_stored_payload_fails_integrity_check() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    write(&db, 0, SNAPSHOT).unwrap();
    db.execute_batch(
        "PRAGMA ignore_check_constraints = ON;
        UPDATE workspace SET payload = 'broken' WHERE id = 1;",
    )
    .unwrap();
    drop(db);
    let file = dir.0.join(DB_NAME);
    let damaged = fs::read(&file).unwrap();
    assert_eq!(read(&dir.db()).unwrap_err(), "damaged_database");
    assert_eq!(fs::read(&file).unwrap(), damaged);
}

#[test]
fn recovery_publishes_verified_copy_and_gates_stale_clients() {
    for damaged in [b"truncated".to_vec(), vec![]] {
        let dir = TempWorkspace::new();
        let file = dir.0.join(DB_NAME);
        fs::write(&file, &damaged).unwrap();
        assert!(recover(&dir.0, None, "invalid").is_err());
        assert!(!has_recovery(&dir.0).unwrap());
        recover(&dir.0, None, SNAPSHOT).unwrap();
        assert_eq!(
            read(&active(&dir.0, true).unwrap()).unwrap(),
            Some((1, SNAPSHOT.into()))
        );
        assert_eq!(active(&dir.0, false).unwrap_err(), STALE);
        assert_eq!(recover(&dir.0, None, "{}").unwrap_err(), STALE);
        write(&active(&dir.0, true).unwrap(), 1, "{}").unwrap();
        assert_eq!(
            read(&active(&dir.0, true).unwrap()).unwrap(),
            Some((2, "{}".into()))
        );
        assert_eq!(fs::read(&file).unwrap(), damaged);
        fs::remove_file(dir.0.join(RECOVERY).join(DB_NAME)).unwrap();
        assert!(active(&dir.0, true).is_err());
        assert!(active(&dir.0, false).is_err());
    }
}

#[test]
fn recovery_rechecks_invalid_model_revision() {
    let dir = TempWorkspace::new();
    assert!(recover(&dir.0, None, SNAPSHOT).is_err());
    write(&dir.db(), 0, "{}").unwrap();
    assert_eq!(recover(&dir.0, None, SNAPSHOT).unwrap_err(), STALE);
    assert_eq!(recover(&dir.0, Some(2), SNAPSHOT).unwrap_err(), STALE);
    recover(&dir.0, Some(1), SNAPSHOT).unwrap();
    assert_eq!(read(&dir.db()).unwrap(), Some((1, "{}".into())));
}

#[test]
fn damaged_recovery_never_seeds_or_reverts_to_the_original() {
    let dir = TempWorkspace::new();
    let original = dir.0.join(DB_NAME);
    let copy = dir.0.join(RECOVERY).join(DB_NAME);
    let source = b"unreadable primary sqlite";
    fs::write(&original, source).unwrap();
    recover(&dir.0, None, SNAPSHOT).unwrap();
    for damaged in [b"truncated recovery".to_vec(), vec![]] {
        fs::write(&copy, &damaged).unwrap();
        assert!(has_recovery(&dir.0).unwrap());
        assert!(active(&dir.0, true).and_then(|db| read(&db)).is_err());
        assert_eq!(active(&dir.0, false).unwrap_err(), STALE);
        assert_eq!(recover(&dir.0, None, SNAPSHOT).unwrap_err(), STALE);
        assert_eq!(fs::read(&original).unwrap(), source);
        assert_eq!(fs::read(&copy).unwrap(), damaged);
    }
}

#[test]
fn failed_recovery_write_preserves_both_original_and_last_commit() {
    let dir = TempWorkspace::new();
    let original = dir.0.join(DB_NAME);
    let source = b"unreadable original";
    fs::write(&original, source).unwrap();
    recover(&dir.0, None, SNAPSHOT).unwrap();
    let db = active(&dir.0, true).unwrap();
    cap_at_current_size(&db);
    let edit = serde_json::json!({"draft":"x".repeat(256*1024)}).to_string();
    assert_eq!(write(&db, 1, &edit).unwrap_err(), "storage_full");
    drop(db);
    let reopened = active(&dir.0, true).unwrap();
    assert_eq!(read(&reopened).unwrap(), Some((1, SNAPSHOT.into())));
    assert_eq!(write(&reopened, 1, &edit).unwrap(), 2);
    assert_eq!(write(&reopened, 1, &edit).unwrap_err(), STALE);
    drop(reopened);
    assert_eq!(
        read(&active(&dir.0, true).unwrap()).unwrap(),
        Some((2, edit))
    );
    assert_eq!(fs::read(&original).unwrap(), source);
}

#[test]
fn disk_full_creating_originals_table_preserves_legacy_workspace() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    write(&db, 0, SNAPSHOT).unwrap();
    let key = original_digest(b"new file");
    let next = serde_json::json!({"file": key}).to_string();
    let save = |connection: &Connection| {
        with_originals(
            connection,
            1,
            &next,
            Originals::from([(key.clone(), STANDARD.encode(b"new file"))]),
            vec![key.clone()],
        )
    };
    cap_at_current_size(&db);
    assert_eq!(save(&db).unwrap_err(), "storage_full");
    drop(db);
    let reopened = dir.db();
    assert_eq!(read(&reopened).unwrap(), Some((1, SNAPSHOT.to_owned())));
    assert!(!has_originals(&reopened).unwrap());
    assert_eq!(save(&reopened).unwrap(), 2);
    drop(reopened);
    let saved = dir.db();
    assert_eq!(read(&saved).unwrap(), Some((2, next)));
    assert_eq!(stored_sizes(&saved).unwrap(), vec![(key, 8)]);
}

#[test]
fn disk_full_mid_batch_rolls_back_snapshot_and_originals_before_retry() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    let previous = original_digest(b"previous");
    let old = serde_json::json!({"file": previous}).to_string();
    with_originals(
        &db,
        0,
        &old,
        Originals::from([(previous.clone(), STANDARD.encode(b"previous"))]),
        vec![previous.clone()],
    )
    .unwrap();

    // with_queue writes the snapshot and the small shared file first. Only
    // the large inline upload needs extra pages, after both writes succeeded.
    let queue = dir.0.join("incoming");
    let id = "1d13c831-074b-4153-a0d4-b9a57e8b0afe";
    let bundle = queue.join(format!("{id}.share"));
    fs::create_dir_all(&bundle).unwrap();
    let small = original_digest(b"queued");
    let source = bundle.join(format!("{small}.bin"));
    fs::write(&source, b"queued").unwrap();
    let bytes = vec![0x5a; 128 * 1024];
    let large = original_digest(&bytes);
    let next = serde_json::json!({"files": [small, large]}).to_string();
    let save = |connection: &Connection| {
        with_queue(
            connection,
            1,
            &next,
            Originals::from([(large.clone(), STANDARD.encode(&bytes))]),
            vec![small.clone(), large.clone()],
            Some((&queue, HashMap::from([(small.clone(), id.to_owned())]))),
        )
    };
    cap_at_current_size(&db);
    let before = db.total_changes();
    assert_eq!(save(&db).unwrap_err(), "storage_full");
    // SQLite counts completed statements even when their transaction rolls back.
    assert_eq!(db.total_changes() - before, 2);
    assert!(db.is_autocommit());
    drop(db);

    let reopened = dir.db();
    assert_eq!(read(&reopened).unwrap(), Some((1, old)));
    assert_eq!(
        stored_sizes(&reopened).unwrap(),
        vec![(previous.clone(), 8)]
    );
    let body = |connection: &Connection, key: &str| {
        connection
            .query_row("SELECT body FROM originals WHERE digest=?1", [key], |r| {
                r.get::<_, Vec<u8>>(0)
            })
            .unwrap()
    };
    assert_eq!(body(&reopened, &previous), b"previous");
    assert_eq!(fs::read(&source).unwrap(), b"queued");
    assert_eq!(save(&reopened).unwrap(), 2);
    assert_eq!(save(&reopened).unwrap_err(), STALE);
    drop(reopened);

    let saved = dir.db();
    assert_eq!(read(&saved).unwrap(), Some((2, next)));
    assert_eq!(stored_sizes(&saved).unwrap().len(), 2);
    assert_eq!(body(&saved, &small), b"queued");
    assert_eq!(body(&saved, &large), bytes);
}

#[test]
fn originals_are_atomic_deduplicated_and_collected_after_last_reference() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    let key = original_digest(b"offline");
    let keep = vec![key.clone(), key.clone()];
    let files = Originals::from([(key.clone(), STANDARD.encode(b"offline"))]);
    assert_eq!(
        with_originals(&db, 0, SNAPSHOT, files.clone(), keep.clone()).unwrap(),
        1
    );
    assert_eq!(
        with_originals(&db, 1, SNAPSHOT, Originals::new(), keep.clone()).unwrap(),
        2
    );
    assert_eq!(
        with_originals(&db, 2, "{}", Originals::new(), vec!["lost".into()]).unwrap_err(),
        "missing_original"
    );
    assert_eq!(
        with_originals(&db, 1, "{}", Originals::new(), vec![]).unwrap_err(),
        STALE
    );
    let invalid = Originals::from([(key.clone(), STANDARD.encode(b"wrong"))]);
    assert_eq!(
        with_originals(&db, 2, "{}", invalid, keep.clone()).unwrap_err(),
        "invalid_original"
    );
    assert_eq!(read(&db).unwrap().unwrap().0, 2);
    assert_eq!(
        db.query_row("SELECT body FROM originals", [], |r| r.get::<_, Vec<u8>>(0))
            .unwrap(),
        b"offline"
    );
    with_originals(&db, 2, "{}", Originals::new(), vec![]).unwrap();
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM originals", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    drop(db);
    recover_files(&dir.0, Some(3), SNAPSHOT, files, keep).unwrap();
    assert_eq!(
        active(&dir.0, true)
            .unwrap()
            .query_row("SELECT body FROM originals", [], |r| r.get::<_, Vec<u8>>(0))
            .unwrap(),
        b"offline"
    );
}

#[test]
fn native_queue_rollback_retry_and_restart() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    let queue = dir.0.join("incoming");
    let id = "1d13c831-074b-4153-a0d4-b9a57e8b0afe";
    let bundle = queue.join(format!("{id}.share"));
    fs::create_dir_all(&bundle).unwrap();
    let a = original_digest(b"shared file");
    let b = original_digest(b"other");
    fs::write(bundle.join(format!("{a}.bin")), b"shared file").unwrap();
    fs::write(bundle.join(format!("{b}.bin")), b"damaged").unwrap();
    let source = HashMap::from([(a.clone(), id.to_string()), (b.clone(), id.to_string())]);
    let keep = vec![a.clone(), b.clone()];
    let save = || {
        with_queue(
            &db,
            0,
            SNAPSHOT,
            Originals::new(),
            keep.clone(),
            Some((&queue, source.clone())),
        )
    };
    assert_eq!(save().unwrap_err(), "invalid_original");
    assert_eq!(read(&db).unwrap(), None);
    assert!(bundle.join(format!("{a}.bin")).is_file());
    fs::write(bundle.join(format!("{b}.bin")), b"other").unwrap();
    assert_eq!(save().unwrap(), 1);
    assert_eq!(save().unwrap_err(), STALE);
    assert_eq!(read(&db).unwrap().unwrap().0, 1);
    drop(db);
    fs::remove_dir_all(bundle).unwrap();
    let reopened = dir.db();
    assert_eq!(
        reopened
            .query_row("SELECT count(*) FROM originals", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        reopened
            .query_row("SELECT body FROM originals WHERE digest=?1", [a], |row| row
                .get::<_, Vec<u8>>(0))
            .unwrap(),
        b"shared file"
    );
}

#[test]
fn storage_inventory_supports_legacy_databases_and_isolates_recovery() {
    let dir = TempWorkspace::new();
    let db = dir.db();
    assert!(stored_sizes(&db).unwrap().is_empty());
    let key = original_digest(b"local");
    let recovery_key = original_digest(b"from backup");
    with_originals(
        &db,
        0,
        SNAPSHOT,
        Originals::from([(key.clone(), STANDARD.encode(b"local"))]),
        vec![key.clone()],
    )
    .unwrap();
    assert_eq!(stored_sizes(&db).unwrap(), vec![(key.clone(), 5)]);
    drop(db);
    recover_files(
        &dir.0,
        Some(1),
        SNAPSHOT,
        Originals::from([(recovery_key.clone(), STANDARD.encode(b"from backup"))]),
        vec![recovery_key.clone()],
    )
    .unwrap();
    assert_eq!(
        stored_sizes(&active(&dir.0, true).unwrap()).unwrap(),
        vec![(recovery_key, 11)]
    );
    assert_eq!(stored_sizes(&dir.db()).unwrap(), vec![(key, 5)]);
}
