use crate::catalog::Database;
#[cfg(not(target_arch = "wasm32"))]
use crate::codec::{SnapshotInspection, inspect_snapshot_bytes};
use crate::codec::{decode_snapshot, encode_snapshot};
use crate::error::DbError;
#[cfg(not(target_arch = "wasm32"))]
use crate::error::ErrorKind;
#[cfg(not(target_arch = "wasm32"))]
use crate::types::MAX_SNAPSHOT_BYTES;
use serde::{Deserialize, Serialize};
#[cfg(not(target_arch = "wasm32"))]
use std::sync::atomic::{AtomicU64, Ordering};

/// Persistence abstraction shared across native disk I/O, in-memory tests, and WASM adapters.
pub trait StorageBackend {
    fn load(&self) -> Result<Database, DbError>;
    fn save(&mut self, db: &Database) -> Result<(), DbError>;
    fn read_raw_bytes(&self) -> Result<Vec<u8>, DbError>;
    fn write_count(&self) -> u64;
    fn is_uncertain(&self) -> bool {
        false
    }
}

/// Pure in-memory binary-backed store using the exact `RUSTDB01` codec (used for pure engine
/// unit tests and browser WebAssembly runtime before IndexedDB commit).
#[derive(Debug, Clone)]
pub struct MemoryStore {
    bytes: Vec<u8>,
    writes: u64,
}

impl MemoryStore {
    pub fn new_empty() -> Self {
        let bytes = encode_snapshot(&Database::new()).expect("empty database encodes");
        Self { bytes, writes: 0 }
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, DbError> {
        // Validate eagerly so corrupt snapshots are rejected immediately.
        decode_snapshot(&bytes)?;
        Ok(Self { bytes, writes: 0 })
    }

    pub fn snapshot_bytes(&self) -> &[u8] {
        &self.bytes
    }
}

impl Default for MemoryStore {
    fn default() -> Self {
        Self::new_empty()
    }
}

impl StorageBackend for MemoryStore {
    fn load(&self) -> Result<Database, DbError> {
        decode_snapshot(&self.bytes)
    }

    fn save(&mut self, db: &Database) -> Result<(), DbError> {
        let encoded = encode_snapshot(db)?;
        self.bytes = encoded;
        self.writes += 1;
        Ok(())
    }

    fn read_raw_bytes(&self) -> Result<Vec<u8>, DbError> {
        Ok(self.bytes.clone())
    }

    fn write_count(&self) -> u64 {
        self.writes
    }
}

/// Summary returned after creating a verified backup snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupReport {
    pub destination: String,
    pub bytes: usize,
    pub table_count: usize,
    pub total_rows: usize,
}

/// Summary returned after restoring a validated backup snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RestoreReport {
    pub source: String,
    pub target: String,
    pub safety_backup: Option<String>,
    pub bytes: usize,
    pub table_count: usize,
    pub total_rows: usize,
}

/// Deterministic failure-injection hooks for verifying native persistence boundaries in tests.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteFault {
    FailBeforeWrite,
    FailBeforeRename,
    FailAfterRenameSync,
}

#[cfg(not(target_arch = "wasm32"))]
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Native single-writer file storage built directly on Rust `std::fs` and `std::io`.
///
/// Safeguards:
/// - Exclusive OS advisory lock on a sibling `.lock` file (`File::try_lock()`).
/// - Bounded reads capped at `MAX_SNAPSHOT_BYTES + 1`.
/// - Candidate snapshot written to a unique sibling temp file (`create_new`), flushed, `sync_all`ed,
///   then atomically renamed over the target file without ever truncating the live file in place.
/// - Refuses symlink targets for reads, writes, and backups.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug)]
pub struct NativeFileStore {
    path: std::path::PathBuf,
    _lock_file: std::fs::File,
    writes: u64,
    uncertain: bool,
    injected_fault: Option<WriteFault>,
}

#[cfg(not(target_arch = "wasm32"))]
impl NativeFileStore {
    /// Creates a brand new RustDB snapshot file exclusively; fails if the file already exists.
    pub fn create(path: impl AsRef<std::path::Path>) -> Result<Self, DbError> {
        let path = path.as_ref().to_path_buf();
        reject_symlink(&path)?;

        if path.exists() {
            return Err(DbError::new(
                ErrorKind::StorageAlreadyExists,
                "Target database file already exists; use open instead of create",
            ));
        }

        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
            && !parent.exists()
        {
            std::fs::create_dir_all(parent).map_err(|e| {
                DbError::new(
                    ErrorKind::StorageIo,
                    format!("Failed to create parent directory: {e}"),
                )
            })?;
        }

        let lock_file = acquire_exclusive_lock(&path)?;
        let initial_bytes = encode_snapshot(&Database::new())?;

        use std::io::Write;
        let mut file = open_options_owner_only()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    DbError::new(
                        ErrorKind::StorageAlreadyExists,
                        "Target database file already exists",
                    )
                } else {
                    DbError::new(
                        ErrorKind::StorageIo,
                        format!("Failed to create database file: {e}"),
                    )
                }
            })?;

        file.write_all(&initial_bytes).map_err(|e| {
            let _ = std::fs::remove_file(&path);
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to write initial snapshot: {e}"),
            )
        })?;
        file.flush().map_err(|e| {
            let _ = std::fs::remove_file(&path);
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to flush initial snapshot: {e}"),
            )
        })?;
        file.sync_all().map_err(|e| {
            let _ = std::fs::remove_file(&path);
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to sync initial snapshot: {e}"),
            )
        })?;
        drop(file);
        sync_parent_dir(&path)?;

        Ok(Self {
            path,
            _lock_file: lock_file,
            writes: 0,
            uncertain: false,
            injected_fault: None,
        })
    }

    /// Opens an existing RustDB file, acquires its single-writer lock, and verifies snapshot decode.
    pub fn open(path: impl AsRef<std::path::Path>) -> Result<Self, DbError> {
        let path = path.as_ref().to_path_buf();
        reject_symlink(&path)?;

        if !path.exists() {
            return Err(DbError::new(
                ErrorKind::StorageNotFound,
                "Database file does not exist; use create to initialize a new database",
            ));
        }

        let lock_file = acquire_exclusive_lock(&path)?;
        let bytes = read_bounded_file(&path)?;
        // Validate completely before returning; corrupt files are never modified or reset.
        decode_snapshot(&bytes)?;

        Ok(Self {
            path,
            _lock_file: lock_file,
            writes: 0,
            uncertain: false,
            injected_fault: None,
        })
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    pub fn file_size(&self) -> Result<u64, DbError> {
        std::fs::metadata(&self.path).map(|m| m.len()).map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to inspect database file metadata: {e}"),
            )
        })
    }

    pub fn inspect(&self) -> Result<SnapshotInspection, DbError> {
        let bytes = self.read_raw_bytes()?;
        inspect_snapshot_bytes(&bytes)
    }

    /// Injects a one-shot write fault for deterministic persistence failure tests.
    pub fn set_next_write_fault(&mut self, fault: Option<WriteFault>) {
        self.injected_fault = fault;
    }

    /// Writes a verified copy of the current committed database to a new backup destination.
    /// Never overwrites an existing file.
    pub fn backup(&self, dest: impl AsRef<std::path::Path>) -> Result<BackupReport, DbError> {
        let dest = dest.as_ref();
        reject_symlink(dest)?;
        if dest.exists() {
            return Err(DbError::new(
                ErrorKind::StorageAlreadyExists,
                "Backup destination already exists; choose a new file path",
            ));
        }
        if let Some(parent) = dest.parent()
            && !parent.as_os_str().is_empty()
            && !parent.exists()
        {
            std::fs::create_dir_all(parent).map_err(|e| {
                DbError::new(
                    ErrorKind::StorageIo,
                    format!("Failed to create backup directory: {e}"),
                )
            })?;
        }

        let bytes = read_bounded_file(&self.path)?;
        let decoded = decode_snapshot(&bytes)?;

        use std::io::Write;
        let mut out = open_options_owner_only()
            .write(true)
            .create_new(true)
            .open(dest)
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    DbError::new(
                        ErrorKind::StorageAlreadyExists,
                        "Backup destination already exists",
                    )
                } else {
                    DbError::new(
                        ErrorKind::StorageIo,
                        format!("Failed to create backup file: {e}"),
                    )
                }
            })?;

        if let Err(e) = out
            .write_all(&bytes)
            .and_then(|()| out.flush())
            .and_then(|()| out.sync_all())
        {
            let _ = std::fs::remove_file(dest);
            return Err(DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to write verified backup: {e}"),
            ));
        }
        drop(out);
        sync_parent_dir(dest)?;

        // Re-read and verify backup decodes identically.
        let verify_bytes = read_bounded_file(dest)?;
        let verify_db = decode_snapshot(&verify_bytes)?;
        if verify_db != decoded {
            let _ = std::fs::remove_file(dest);
            return Err(DbError::new(
                ErrorKind::StorageCorrupt,
                "Backup verification failed after write",
            ));
        }

        let total_rows = verify_db.tables().map(|t| t.rows.len()).sum();
        Ok(BackupReport {
            destination: dest.display().to_string(),
            bytes: verify_bytes.len(),
            table_count: verify_db.table_count(),
            total_rows,
        })
    }

    /// Validates a backup snapshot completely, optionally backs up an existing target first,
    /// and atomically replaces the target database file.
    pub fn restore_from(
        source: impl AsRef<std::path::Path>,
        target: impl AsRef<std::path::Path>,
        safety_backup: Option<&std::path::Path>,
    ) -> Result<RestoreReport, DbError> {
        let source = source.as_ref();
        let target = target.as_ref();
        reject_symlink(source)?;
        reject_symlink(target)?;

        if !source.exists() {
            return Err(DbError::new(
                ErrorKind::StorageNotFound,
                "Backup source file does not exist",
            ));
        }

        // Validate source completely BEFORE touching the live target file.
        let source_bytes = read_bounded_file(source)?;
        let source_db = decode_snapshot(&source_bytes)?;

        let mut saved_backup = None;
        if target.exists()
            && let Some(backup_path) = safety_backup
        {
            let existing = NativeFileStore::open(target)?;
            let report = existing.backup(backup_path)?;
            saved_backup = Some(report.destination);
        }

        if let Some(parent) = target.parent()
            && !parent.as_os_str().is_empty()
            && !parent.exists()
        {
            std::fs::create_dir_all(parent).map_err(|e| {
                DbError::new(
                    ErrorKind::StorageIo,
                    format!("Failed to create target directory: {e}"),
                )
            })?;
        }

        let _lock = acquire_exclusive_lock(target)?;
        write_atomic_replacement(target, &source_bytes, None)?;

        let total_rows = source_db.tables().map(|t| t.rows.len()).sum();
        Ok(RestoreReport {
            source: source.display().to_string(),
            target: target.display().to_string(),
            safety_backup: saved_backup,
            bytes: source_bytes.len(),
            table_count: source_db.table_count(),
            total_rows,
        })
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl StorageBackend for NativeFileStore {
    fn load(&self) -> Result<Database, DbError> {
        let bytes = read_bounded_file(&self.path)?;
        decode_snapshot(&bytes)
    }

    fn save(&mut self, db: &Database) -> Result<(), DbError> {
        if self.uncertain {
            return Err(DbError::new(
                ErrorKind::StorageUncertain,
                "Previous commit had an uncertain post-rename sync; reopen the database to reconcile state before writing again",
            ));
        }

        let encoded = encode_snapshot(db)?;
        let fault = self.injected_fault.take();

        match write_atomic_replacement(&self.path, &encoded, fault) {
            Ok(()) => {
                self.writes += 1;
                Ok(())
            }
            Err(err) if err.kind == ErrorKind::StorageUncertain => {
                self.uncertain = true;
                Err(err)
            }
            Err(err) => Err(err),
        }
    }

    fn read_raw_bytes(&self) -> Result<Vec<u8>, DbError> {
        read_bounded_file(&self.path)
    }

    fn write_count(&self) -> u64 {
        self.writes
    }

    fn is_uncertain(&self) -> bool {
        self.uncertain
    }
}

/// Validates a safe database name within an explicit root directory, preventing path traversal
/// (`../`) and symlink escapes for local GUI endpoints.
#[cfg(not(target_arch = "wasm32"))]
pub fn resolve_safe_db_path(
    root: &std::path::Path,
    db_name: &str,
) -> Result<std::path::PathBuf, DbError> {
    if db_name.is_empty()
        || db_name.len() > 64
        || db_name.starts_with('.')
        || !db_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            "Invalid database name; use 1..=64 ASCII letters, digits, underscores, or hyphens",
        ));
    }

    let canonical_root = std::fs::canonicalize(root).map_err(|_| {
        DbError::new(
            ErrorKind::StorageNotFound,
            "Configured database root directory does not exist",
        )
    })?;
    let candidate = canonical_root.join(format!("{db_name}.rdb"));
    reject_symlink(&candidate)?;

    if candidate.parent() != Some(canonical_root.as_path()) {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            "Database path escapes configured root directory",
        ));
    }

    Ok(candidate)
}

#[cfg(not(target_arch = "wasm32"))]
fn reject_symlink(path: &std::path::Path) -> Result<(), DbError> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(DbError::new(
                    ErrorKind::StorageIo,
                    "Refusing to operate on a symbolic link database path",
                ));
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(DbError::new(
            ErrorKind::StorageIo,
            format!("Failed to inspect target path: {e}"),
        )),
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn open_options_owner_only() -> std::fs::OpenOptions {
    let mut opts = std::fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts
}

#[cfg(not(target_arch = "wasm32"))]
fn acquire_exclusive_lock(db_path: &std::path::Path) -> Result<std::fs::File, DbError> {
    let mut lock_os = db_path.as_os_str().to_os_string();
    lock_os.push(".lock");
    let lock_path = std::path::PathBuf::from(lock_os);
    reject_symlink(&lock_path)?;

    let lock_file = open_options_owner_only()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to open database lock file: {e}"),
            )
        })?;

    lock_file.try_lock().map_err(|_| {
        DbError::new(
            ErrorKind::StorageLocked,
            "Database is currently open by another writer; RustDB supports a single writer at a time",
        )
    })?;

    Ok(lock_file)
}

#[cfg(not(target_arch = "wasm32"))]
fn read_bounded_file(path: &std::path::Path) -> Result<Vec<u8>, DbError> {
    use std::io::Read;
    reject_symlink(path)?;

    let file = std::fs::File::open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            DbError::new(ErrorKind::StorageNotFound, "Database file does not exist")
        } else {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to open database file: {e}"),
            )
        }
    })?;

    let meta = file.metadata().map_err(|e| {
        DbError::new(
            ErrorKind::StorageIo,
            format!("Failed to read file metadata: {e}"),
        )
    })?;
    if !meta.is_file() {
        return Err(DbError::new(
            ErrorKind::StorageIo,
            "Refusing to read non-regular file as database snapshot",
        ));
    }
    let meta_len = meta.len();
    if meta_len > MAX_SNAPSHOT_BYTES as u64 {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Database file exceeds maximum supported size of {MAX_SNAPSHOT_BYTES} bytes"),
        ));
    }

    let mut bytes = Vec::new();
    file.take(MAX_SNAPSHOT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to read database file: {e}"),
            )
        })?;
    if bytes.len() > MAX_SNAPSHOT_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Database file exceeds maximum supported size of {MAX_SNAPSHOT_BYTES} bytes"),
        ));
    }
    Ok(bytes)
}

#[cfg(not(target_arch = "wasm32"))]
fn write_atomic_replacement(
    target: &std::path::Path,
    bytes: &[u8],
    fault: Option<WriteFault>,
) -> Result<(), DbError> {
    use std::io::Write;
    reject_symlink(target)?;

    if fault == Some(WriteFault::FailBeforeWrite) {
        return Err(DbError::new(
            ErrorKind::StorageIo,
            "Injected storage failure before writing temporary snapshot",
        ));
    }

    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| std::path::Path::new("."));
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("rustdb.rdb");

    let pid = std::process::id();
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp_path = parent.join(format!(".{file_name}.tmp.{pid}.{seq}"));

    let mut temp_file = open_options_owner_only()
        .write(true)
        .create_new(true)
        .open(&temp_path)
        .map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to create temporary snapshot file: {e}"),
            )
        })?;

    if let Err(e) = temp_file
        .write_all(bytes)
        .and_then(|()| temp_file.flush())
        .and_then(|()| temp_file.sync_all())
    {
        drop(temp_file);
        let _ = std::fs::remove_file(&temp_path);
        return Err(DbError::new(
            ErrorKind::StorageIo,
            format!("Failed to write temporary snapshot: {e}"),
        ));
    }
    drop(temp_file);

    if fault == Some(WriteFault::FailBeforeRename) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(DbError::new(
            ErrorKind::StorageIo,
            "Injected storage failure before atomic snapshot rename",
        ));
    }

    if let Err(e) = std::fs::rename(&temp_path, target) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(DbError::new(
            ErrorKind::StorageIo,
            format!("Failed to replace snapshot atomically: {e}"),
        ));
    }

    if fault == Some(WriteFault::FailAfterRenameSync) {
        return Err(DbError::new(
            ErrorKind::StorageUncertain,
            "Snapshot rename completed, but post-commit directory sync failed (injected fault); reopen to reconcile",
        ));
    }

    if let Err(e) = sync_parent_dir(target) {
        return Err(DbError::new(
            ErrorKind::StorageUncertain,
            format!(
                "Snapshot rename completed, but post-commit directory sync failed: {}",
                e.message
            ),
        ));
    }

    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn sync_parent_dir(path: &std::path::Path) -> Result<(), DbError> {
    #[cfg(unix)]
    {
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| std::path::Path::new("."));
        let dir = std::fs::File::open(parent).map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to open parent directory for sync: {e}"),
            )
        })?;
        dir.sync_all().map_err(|e| {
            DbError::new(
                ErrorKind::StorageIo,
                format!("Failed to sync parent directory: {e}"),
            )
        })?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use crate::catalog::{Column, Row, Table, TableSchema};
    use crate::types::{DataType, Value};
    use tempfile::tempdir;

    fn sample_db(label: &str) -> Database {
        let mut db = Database::new();
        let mut t = Table::new(TableSchema::new(
            "items",
            vec![
                Column::new("id", DataType::Integer, false, true),
                Column::new("name", DataType::Text, false, false),
            ],
        ));
        t.rows.push(Row::new(vec![
            Value::Integer(1),
            Value::Text(label.to_string()),
        ]));
        db.add_table(t).unwrap();
        db
    }

    #[test]
    fn create_open_exclusive_and_missing_errors() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("test.rdb");

        // STORAGE-024: opening missing file fails without creating it
        assert_eq!(
            NativeFileStore::open(&path).unwrap_err().kind,
            ErrorKind::StorageNotFound
        );
        assert!(!path.exists());

        // Create succeeds and persists empty database
        let store = NativeFileStore::create(&path).unwrap();
        assert_eq!(store.load().unwrap().table_count(), 0);

        // STORAGE-025: creating existing path fails
        assert_eq!(
            NativeFileStore::create(&path).unwrap_err().kind,
            ErrorKind::StorageAlreadyExists
        );

        // STORAGE-034: second concurrent writer rejected while lock held
        assert_eq!(
            NativeFileStore::open(&path).unwrap_err().kind,
            ErrorKind::StorageLocked
        );

        drop(store);

        // Reopen succeeds after lock released
        let reopened = NativeFileStore::open(&path).unwrap();
        assert_eq!(reopened.load().unwrap().table_count(), 0);
    }

    #[test]
    fn write_faults_preserve_previous_snapshot_and_mark_postcommit_uncertainty() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("faults.rdb");

        let mut store = NativeFileStore::create(&path).unwrap();
        store.save(&sample_db("Initial")).unwrap();

        // STORAGE-027: fail before write
        store.set_next_write_fault(Some(WriteFault::FailBeforeWrite));
        assert_eq!(
            store.save(&sample_db("ShouldNotPersist")).unwrap_err().kind,
            ErrorKind::StorageIo
        );
        assert_eq!(store.load().unwrap(), sample_db("Initial"));

        // STORAGE-028: fail before rename cleans temp and preserves original
        store.set_next_write_fault(Some(WriteFault::FailBeforeRename));
        assert_eq!(
            store.save(&sample_db("ShouldNotRename")).unwrap_err().kind,
            ErrorKind::StorageIo
        );
        assert_eq!(store.load().unwrap(), sample_db("Initial"));
        let leftover_tmps = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp."))
            .count();
        assert_eq!(leftover_tmps, 0);

        // STORAGE-029: post-commit sync failure marks store uncertain and blocks further writes
        store.set_next_write_fault(Some(WriteFault::FailAfterRenameSync));
        assert_eq!(
            store.save(&sample_db("AfterRename")).unwrap_err().kind,
            ErrorKind::StorageUncertain
        );
        assert!(store.is_uncertain());
        assert_eq!(
            store.save(&sample_db("BlockedWrite")).unwrap_err().kind,
            ErrorKind::StorageUncertain
        );

        drop(store);
        let reopened = NativeFileStore::open(&path).unwrap();
        assert_eq!(reopened.load().unwrap(), sample_db("AfterRename"));
    }

    #[test]
    fn backup_collision_and_corrupt_restore_handling() {
        let dir = tempdir().unwrap();
        let live = dir.path().join("live.rdb");
        let bak = dir.path().join("backup_1.rdb");
        let corrupt = dir.path().join("corrupt.rdb");

        let mut store = NativeFileStore::create(&live).unwrap();
        store.save(&sample_db("LiveRow")).unwrap();

        // STORAGE-031: backup succeeds and verifies
        let report = store.backup(&bak).unwrap();
        assert_eq!(report.table_count, 1);
        assert_eq!(report.total_rows, 1);

        // STORAGE-032: backup collision refused without overwriting
        assert_eq!(
            store.backup(&bak).unwrap_err().kind,
            ErrorKind::StorageAlreadyExists
        );

        drop(store);

        // STORAGE-033: corrupt restore rejected before touching live DB
        std::fs::write(&corrupt, b"NOT_A_VALID_RUSTDB").unwrap();
        assert_eq!(
            NativeFileStore::restore_from(&corrupt, &live, None)
                .unwrap_err()
                .kind,
            ErrorKind::StorageCorrupt
        );
        let still_live = NativeFileStore::open(&live).unwrap();
        assert_eq!(still_live.load().unwrap(), sample_db("LiveRow"));
    }

    #[test]
    fn rejects_path_traversal_outside_root() {
        let dir = tempdir().unwrap();
        assert!(resolve_safe_db_path(dir.path(), "university").is_ok());
        assert_eq!(
            resolve_safe_db_path(dir.path(), "../outside")
                .unwrap_err()
                .kind,
            ErrorKind::InvalidSchema
        );
        assert_eq!(
            resolve_safe_db_path(dir.path(), ".hidden")
                .unwrap_err()
                .kind,
            ErrorKind::InvalidSchema
        );
    }

    #[cfg(unix)]
    #[test]
    fn creates_owner_only_files_and_rejects_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("private.rdb");
        let bak_path = dir.path().join("private_bak.rdb");
        let link_path = dir.path().join("link.rdb");

        let mut store = NativeFileStore::create(&db_path).unwrap();
        store.save(&sample_db("Private")).unwrap();
        store.backup(&bak_path).unwrap();

        for p in [&db_path, &bak_path, &dir.path().join("private.rdb.lock")] {
            let mode = std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(
                mode & 0o077,
                0,
                "expected owner-only permissions on {}, got {:o}",
                p.display(),
                mode
            );
        }

        symlink(&db_path, &link_path).unwrap();
        assert_eq!(
            NativeFileStore::open(&link_path).unwrap_err().kind,
            ErrorKind::StorageIo
        );
        assert_eq!(
            store.backup(&link_path).unwrap_err().kind,
            ErrorKind::StorageIo
        );
        assert_eq!(
            NativeFileStore::restore_from(&link_path, &db_path, None)
                .unwrap_err()
                .kind,
            ErrorKind::StorageIo
        );
    }
}
