use rustdb_engine::{
    CourseRecord, DbError, DemoRole, DepartmentRecord, Engine, EnrollmentRecord, ErrorKind,
    MAX_COLUMNS_PER_TABLE, MAX_INDEXES, MAX_KV_ENTRIES, MAX_RESULT_ROWS, MAX_ROWS_PER_TABLE,
    MAX_SNAPSHOT_BYTES, MAX_SQL_BYTES, MAX_TABLES, MemoryStore, SNAPSHOT_VERSION,
    SNAPSHOT_VERSION_V2, StorageBackend, StudentRecord, UniversityService, inspect_snapshot_bytes,
    parse_sql, split_sql_statement_spans, split_sql_statements, tokenize,
};
use serde_json::json;
use wasm_bindgen::prelude::*;

pub const BRIDGE_PROTOCOL_VERSION: u32 = 2;

const STARTER_SAMPLE_SQL: &[&str] = &[
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, done BOOLEAN NOT NULL);",
    "INSERT INTO notes VALUES (1, 'Create your first table', 'quickstart', true);",
    "INSERT INTO notes VALUES (2, 'Filter rows with compound WHERE', 'quickstart', true);",
    "INSERT INTO notes VALUES (3, 'Inspect EXPLAIN primary-key lookups', 'performance', false);",
    "INSERT INTO notes VALUES (4, 'Export a portable .rdb snapshot', 'storage', false);",
    "CREATE TABLE tags (tag_id INTEGER PRIMARY KEY, label TEXT NOT NULL, priority INTEGER NOT NULL);",
    "INSERT INTO tags VALUES (1, 'quickstart', 1);",
    "INSERT INTO tags VALUES (2, 'performance', 2);",
    "INSERT INTO tags VALUES (3, 'storage', 3);",
];

/// Returns bridge metadata, format version, resource limits, and verified capabilities
/// so the browser worker validates ABI coherence before opening any database.
#[wasm_bindgen]
pub fn bridge_info_json() -> String {
    json!({
        "ok": true,
        "bridge_protocol": BRIDGE_PROTOCOL_VERSION,
        "engine_version": env!("CARGO_PKG_VERSION"),
        "format_magic": "RUSTDB01",
        "format_version": SNAPSHOT_VERSION,
        "format_versions": [SNAPSHOT_VERSION, SNAPSHOT_VERSION_V2],
        "limits": {
            "max_sql_bytes": MAX_SQL_BYTES,
            "max_tables": MAX_TABLES,
            "max_indexes": MAX_INDEXES,
            "max_kv_entries": MAX_KV_ENTRIES,
            "max_columns_per_table": MAX_COLUMNS_PER_TABLE,
            "max_rows_per_table": MAX_ROWS_PER_TABLE,
            "max_result_rows": MAX_RESULT_ROWS,
            "max_snapshot_bytes": MAX_SNAPSHOT_BYTES
        },
        "capabilities": [
            "sql.create_table",
            "sql.drop_table",
            "sql.alter_table",
            "sql.constraints_extended",
            "sql.insert_single",
            "sql.insert_multi",
            "sql.select",
            "sql.where_compound",
            "sql.order_by",
            "sql.limit_offset",
            "sql.update_where",
            "sql.delete_where",
            "sql.explain",
            "sql.primary_key_hash_index",
            "sql.joins",
            "sql.aggregates",
            "sql.predicates_extended",
            "sql.transactions",
            "sql.secondary_indexes",
            "sql.script_atomic",
            "sql.statement_spans",
            "sql.transactional_script",
            "kv.core",
            "storage.rustdb01_v1",
            "storage.rustdb01_v2_crc32"
        ]
    })
    .to_string()
}

/// Splits a SQL script into individual statements using the real RustDB lexer
/// (quote-aware and comment-aware; never naive semicolon splitting).
#[wasm_bindgen]
pub fn split_sql_statements_json(sql: &str) -> String {
    match split_sql_statements(sql) {
        Ok(statements) => json!({ "ok": true, "statements": statements }).to_string(),
        Err(err) => err_json(err),
    }
}

/// Detects exact SQL statement boundaries with original document UTF-8 byte offsets and
/// 1-based line/column coordinates using RustDB's lexer-compatible splitter.
#[wasm_bindgen]
pub fn split_sql_spans_json(sql: &str) -> String {
    match split_sql_statement_spans(sql) {
        Ok(statements) => json!({ "ok": true, "statements": statements }).to_string(),
        Err(err) => err_json(err),
    }
}

/// Validates a SQL fragment against the real RustDB lexer and parser without mutating database state.
#[wasm_bindgen]
pub fn validate_sql_json(sql: &str) -> String {
    match parse_sql(sql) {
        Ok(_) => json!({ "ok": true }).to_string(),
        Err(err) => err_json(err),
    }
}

/// Tokenizes SQL using the real RustDB lexer and returns token kinds with UTF-8 byte spans.
#[wasm_bindgen]
pub fn tokenize_sql_json(sql: &str) -> String {
    match tokenize(sql) {
        Ok(tokens) => json!({ "ok": true, "tokens": tokens }).to_string(),
        Err(err) => err_json(err),
    }
}

/// Validates and inspects a binary RUSTDB01 snapshot without mutating any active database.
#[wasm_bindgen]
pub fn inspect_snapshot_bytes_json(bytes: &[u8]) -> String {
    if bytes.len() > MAX_SNAPSHOT_BYTES {
        return err_json(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Snapshot exceeds maximum limit of {MAX_SNAPSHOT_BYTES} bytes"),
        ));
    }
    match inspect_snapshot_bytes(bytes) {
        Ok(inspection) => json!({ "ok": true, "inspection": inspection }).to_string(),
        Err(err) => err_json(err),
    }
}

/// WebAssembly adapter exposing the exact same pure-Rust `rustdb-engine` and `RUSTDB01`
/// binary codec to the browser worker and IndexedDB persistence layer.
#[wasm_bindgen]
pub struct WasmRustDb {
    engine: Engine<MemoryStore>,
}

#[wasm_bindgen]
impl WasmRustDb {
    #[wasm_bindgen(constructor)]
    pub fn new_empty() -> Result<WasmRustDb, JsValue> {
        let engine = Engine::open(MemoryStore::new_empty()).map_err(err_to_js)?;
        Ok(Self { engine })
    }

    pub fn new_seeded_university() -> Result<WasmRustDb, JsValue> {
        let mut engine = Engine::open(MemoryStore::new_empty()).map_err(err_to_js)?;
        UniversityService::seed_university(&mut engine).map_err(err_to_js)?;
        Ok(Self { engine })
    }

    pub fn new_seeded_starter() -> Result<WasmRustDb, JsValue> {
        let mut engine = Engine::open(MemoryStore::new_empty()).map_err(err_to_js)?;
        for stmt in STARTER_SAMPLE_SQL {
            engine.execute(stmt).map_err(err_to_js)?;
        }
        Ok(Self { engine })
    }

    pub fn from_snapshot_bytes(bytes: &[u8]) -> Result<WasmRustDb, JsValue> {
        if bytes.len() > MAX_SNAPSHOT_BYTES {
            return Err(err_to_js(DbError::new(
                ErrorKind::LimitExceeded,
                format!(
                    "Snapshot size ({} bytes) exceeds maximum limit of {MAX_SNAPSHOT_BYTES} bytes",
                    bytes.len()
                ),
            )));
        }
        let store = MemoryStore::from_bytes(bytes.to_vec()).map_err(err_to_js)?;
        let engine = Engine::open(store).map_err(err_to_js)?;
        Ok(Self { engine })
    }

    pub fn export_snapshot_bytes(&self) -> Vec<u8> {
        self.engine.store().snapshot_bytes().to_vec()
    }

    pub fn set_clock_ms(&mut self, now_ms: f64) {
        const MAX_SAFE_CLOCK_MS: f64 = 4_000_000_000_000_000.0; // > 100,000 years, safe below i64::MAX
        if now_ms.is_finite() && (0.0..=MAX_SAFE_CLOCK_MS).contains(&now_ms) {
            self.engine.set_clock_ms(now_ms as i64);
        }
    }

    pub fn status_json(&self) -> String {
        let raw = self.engine.store().snapshot_bytes();
        let file_bytes = raw.len() as u64;
        let format_ver = if raw.len() >= 10 {
            u16::from_le_bytes([raw[8], raw[9]])
        } else {
            SNAPSHOT_VERSION
        };
        let indexes: Vec<_> = self.engine.database().indexes().cloned().collect();
        json!({
            "ok": true,
            "mode": "wasm",
            "engine": "RustDB Pure-Rust Engine (WebAssembly)",
            "storage_kind": format!("Browser-local IndexedDB (RUSTDB01 v{format_ver} binary snapshot)"),
            "format_version": format_ver,
            "db_name": "university_browser.rdb",
            "file_bytes": file_bytes,
            "table_count": self.engine.list_tables().len(),
            "index_count": indexes.len(),
            "indexes": indexes,
            "kv_count": self.engine.database().kv_len(),
            "in_transaction": self.engine.in_transaction(),
            "savepoint_depth": self.engine.savepoint_depth(),
            "write_count": self.engine.store().write_count(),
            "limits": {
                "max_sql_bytes": MAX_SQL_BYTES,
                "max_tables": MAX_TABLES,
                "max_indexes": MAX_INDEXES,
                "max_kv_entries": MAX_KV_ENTRIES,
                "max_columns_per_table": MAX_COLUMNS_PER_TABLE,
                "max_rows_per_table": MAX_ROWS_PER_TABLE,
                "max_snapshot_bytes": MAX_SNAPSHOT_BYTES
            }
        })
        .to_string()
    }

    pub fn tables_json(&self) -> String {
        let tables: Vec<_> = self
            .engine
            .database()
            .tables()
            .map(|t| {
                json!({
                    "name": t.schema.name,
                    "column_count": t.schema.columns.len(),
                    "row_count": t.rows.len(),
                    "schema": t.schema,
                })
            })
            .collect();
        json!({ "ok": true, "tables": tables }).to_string()
    }

    pub fn table_schema_json(&self, name: &str) -> String {
        let canonical = name.to_ascii_lowercase();
        match self.engine.database().get_table(&canonical) {
            Some(t) => json!({
                "ok": true,
                "schema": t.schema,
                "row_count": t.rows.len(),
            })
            .to_string(),
            None => err_json(DbError::new(
                ErrorKind::TableNotFound,
                format!("Table '{canonical}' does not exist"),
            )),
        }
    }

    pub fn inspect_json(&self) -> String {
        match self.engine.inspect_storage() {
            Ok(inspection) => json!({
                "ok": true,
                "inspection": inspection,
                "last_trace": self.engine.last_trace(),
            })
            .to_string(),
            Err(err) => err_json(err),
        }
    }

    pub fn execute_query_json(&mut self, sql: &str, role: &str) -> String {
        let demo_role = parse_role(role);
        let before_writes = self.engine.store().write_count();
        match self.engine.execute_with_role(sql, demo_role) {
            Ok(res) => json!({
                "ok": true,
                "role": demo_role,
                "mutated": self.engine.store().write_count() > before_writes,
                "in_transaction": self.engine.in_transaction(),
                "result": res.to_wire(),
                "trace": self.engine.last_trace(),
            })
            .to_string(),
            Err(err) => err_json(err),
        }
    }

    /// Executes a multi-statement SQL script atomically (all-or-nothing).
    /// On any error, restores the exact pre-script snapshot so no partial mutation survives.
    pub fn execute_script_atomic_json(&mut self, sql: &str, role: &str) -> String {
        if self.engine.in_transaction() {
            return err_json(DbError::new(
                ErrorKind::TransactionError,
                "Cannot run an atomic multi-statement script while an explicit transaction is open; COMMIT or ROLLBACK first",
            ));
        }
        let demo_role = parse_role(role);
        let statements = match split_sql_statements(sql) {
            Ok(s) => s,
            Err(err) => return err_json(err),
        };
        if statements.is_empty() {
            return err_json(DbError::new(
                ErrorKind::EmptyStatement,
                "Enter at least one SQL statement before running.",
            ));
        }

        let prev_bytes = self.engine.store().snapshot_bytes().to_vec();
        let prev_clock = self.engine.clock_override_ms();
        let initial_writes = self.engine.store().write_count();
        let mut results = Vec::with_capacity(statements.len());

        for (idx, stmt_sql) in statements.iter().enumerate() {
            match self.engine.execute_with_role(stmt_sql, demo_role) {
                Ok(res) => {
                    results.push(json!({
                        "index": idx,
                        "sql": stmt_sql,
                        "result": res.to_wire(),
                    }));
                }
                Err(err) => {
                    // Atomically restore the prior committed snapshot and clock before returning the error.
                    if let Ok(store) = MemoryStore::from_bytes(prev_bytes)
                        && let Ok(mut restored) = Engine::open(store)
                    {
                        if let Some(ms) = prev_clock {
                            restored.set_clock_ms(ms);
                        }
                        self.engine = restored;
                    }
                    return json!({
                        "ok": false,
                        "failed_index": idx,
                        "failed_sql": stmt_sql,
                        "rolled_back": true,
                        "error": {
                            "kind": err.kind,
                            "code": err.code(),
                            "message": err.message,
                            "span": err.span,
                        }
                    })
                    .to_string();
                }
            }
        }

        let mutated = self.engine.store().write_count() > initial_writes;
        json!({
            "ok": true,
            "role": demo_role,
            "statement_count": results.len(),
            "mutated": mutated,
            "results": results,
            "trace": self.engine.last_trace(),
        })
        .to_string()
    }

    pub fn university_overview_json(&mut self) -> String {
        let has_all = ["departments", "students", "courses", "enrollments"]
            .iter()
            .all(|t| self.engine.table_schema(t).is_some());
        if !has_all {
            return json!({
                "ok": true,
                "seeded": false,
                "departments": [],
                "students": [],
                "courses": [],
                "enrollments": [],
                "linked_enrollments": [],
            })
            .to_string();
        }

        let res = (|| -> Result<serde_json::Value, DbError> {
            let departments = UniversityService::list_departments(&mut self.engine)?;
            let students = UniversityService::list_students(&mut self.engine)?;
            let courses = UniversityService::list_courses(&mut self.engine)?;
            let enrollments = UniversityService::list_enrollments(&mut self.engine)?;
            let linked_enrollments = UniversityService::list_linked_enrollments(&mut self.engine)?;
            Ok(json!({
                "ok": true,
                "seeded": true,
                "departments": departments,
                "students": students,
                "courses": courses,
                "enrollments": enrollments,
                "linked_enrollments": linked_enrollments,
            }))
        })();

        match res {
            Ok(v) => v.to_string(),
            Err(err) => err_json(err),
        }
    }

    pub fn university_mutate_json(
        &mut self,
        action: &str,
        entity: &str,
        id_str: &str,
        payload_json: &str,
        role: &str,
    ) -> String {
        let demo_role = parse_role(role);
        let result =
            self.dispatch_university_mutation(action, entity, id_str, payload_json, demo_role);
        match result {
            Ok(qres) => json!({ "ok": true, "result": qres.to_wire() }).to_string(),
            Err(err) => err_json(err),
        }
    }

    pub fn seed_university_json(&mut self, role: &str) -> String {
        let demo_role = parse_role(role);
        if demo_role != DemoRole::Admin {
            return err_json(DbError::new(
                ErrorKind::PermissionDenied,
                "Only the Admin demo role can seed initial tables",
            ));
        }
        match UniversityService::seed_university(&mut self.engine) {
            Ok(count) => json!({
                "ok": true,
                "statements_executed": count,
                "message": format!("Seeded synthetic university dataset ({count} SQL statements)."),
            })
            .to_string(),
            Err(err) => err_json(err),
        }
    }
}

impl WasmRustDb {
    fn dispatch_university_mutation(
        &mut self,
        action: &str,
        entity: &str,
        id_str: &str,
        payload_json: &str,
        role: DemoRole,
    ) -> Result<rustdb_engine::QueryResult, DbError> {
        let parse_id = || -> Result<i64, DbError> {
            id_str
                .parse::<i64>()
                .map_err(|_| DbError::new(ErrorKind::TypeMismatch, "Invalid entity ID"))
        };

        match (entity, action) {
            ("departments", "create") => {
                let rec: DepartmentRecord = parse_payload(payload_json)?;
                UniversityService::create_department(&mut self.engine, role, &rec)
            }
            ("departments", "update") => {
                let rec: DepartmentRecord = parse_payload(payload_json)?;
                UniversityService::update_department(&mut self.engine, role, parse_id()?, &rec)
            }
            ("departments", "delete") => {
                UniversityService::delete_department(&mut self.engine, role, parse_id()?)
            }
            ("students", "create") => {
                let rec: StudentRecord = parse_payload(payload_json)?;
                UniversityService::create_student(&mut self.engine, role, &rec)
            }
            ("students", "update") => {
                let rec: StudentRecord = parse_payload(payload_json)?;
                UniversityService::update_student(&mut self.engine, role, parse_id()?, &rec)
            }
            ("students", "delete") => {
                UniversityService::delete_student(&mut self.engine, role, parse_id()?)
            }
            ("courses", "create") => {
                let rec: CourseRecord = parse_payload(payload_json)?;
                UniversityService::create_course(&mut self.engine, role, &rec)
            }
            ("courses", "update") => {
                let rec: CourseRecord = parse_payload(payload_json)?;
                UniversityService::update_course(&mut self.engine, role, parse_id()?, &rec)
            }
            ("courses", "delete") => {
                UniversityService::delete_course(&mut self.engine, role, parse_id()?)
            }
            ("enrollments", "create") => {
                let rec: EnrollmentRecord = parse_payload(payload_json)?;
                UniversityService::create_enrollment(&mut self.engine, role, &rec)
            }
            ("enrollments", "update") => {
                let rec: EnrollmentRecord = parse_payload(payload_json)?;
                UniversityService::update_enrollment(&mut self.engine, role, parse_id()?, &rec)
            }
            ("enrollments", "delete") => {
                UniversityService::delete_enrollment(&mut self.engine, role, parse_id()?)
            }
            _ => Err(DbError::new(
                ErrorKind::UnsupportedSyntax,
                format!("Unsupported entity action '{entity}:{action}'"),
            )),
        }
    }
}

fn parse_role(raw: &str) -> DemoRole {
    match raw.to_ascii_lowercase().as_str() {
        "viewer" => DemoRole::Viewer,
        "editor" => DemoRole::Editor,
        _ => DemoRole::Admin,
    }
}

fn parse_payload<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, DbError> {
    serde_json::from_str(raw).map_err(|e| {
        DbError::new(
            ErrorKind::ConstraintViolation,
            format!("Invalid payload: {e}"),
        )
    })
}

fn err_to_js(err: DbError) -> JsValue {
    JsValue::from_str(&err.to_string())
}

fn err_json(err: DbError) -> String {
    json!({
        "ok": false,
        "error": {
            "kind": err.kind,
            "code": err.code(),
            "message": err.message,
            "span": err.span,
        }
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasm_adapter_preserves_parity_i64_and_snapshot_roundtrip() {
        let mut db = WasmRustDb::new_seeded_university().unwrap();
        let status: serde_json::Value = serde_json::from_str(&db.status_json()).unwrap();
        assert_eq!(status["mode"], "wasm");
        assert_eq!(status["table_count"], 4);

        // Viewer write denied via AST
        let denied: serde_json::Value = serde_json::from_str(
            &db.execute_query_json("  iNsErT INTO departments VALUES (99, 'No');", "viewer"),
        )
        .unwrap();
        assert_eq!(denied["ok"], false);
        assert_eq!(denied["error"]["code"], "permission_denied");

        // Lossless i64::MAX / i64::MIN parity
        let _ = db.execute_query_json(
            "CREATE TABLE big (id INTEGER PRIMARY KEY, n INTEGER);",
            "admin",
        );
        let _ = db.execute_query_json("INSERT INTO big VALUES (1, 9223372036854775807);", "admin");
        let _ = db.execute_query_json("INSERT INTO big VALUES (2, -9223372036854775808);", "admin");

        // Export RUSTDB01 bytes and reload into fresh WasmRustDb instance
        let bytes = db.export_snapshot_bytes();
        assert_eq!(&bytes[0..8], b"RUSTDB01");
        let mut reloaded = WasmRustDb::from_snapshot_bytes(&bytes).unwrap();
        let sel: serde_json::Value =
            serde_json::from_str(&reloaded.execute_query_json("SELECT id, n FROM big;", "viewer"))
                .unwrap();
        assert_eq!(sel["ok"], true);
        assert_eq!(sel["result"]["rows"][0][1]["value"], "9223372036854775807");
        assert_eq!(sel["result"]["rows"][1][1]["value"], "-9223372036854775808");
    }

    #[test]
    fn bridge_info_splitter_inspector_and_atomic_script_rollback_work() {
        let info: serde_json::Value = serde_json::from_str(&bridge_info_json()).unwrap();
        assert_eq!(info["ok"], true);
        assert_eq!(info["bridge_protocol"], BRIDGE_PROTOCOL_VERSION);
        assert_eq!(info["format_magic"], "RUSTDB01");
        assert_eq!(info["format_version"], SNAPSHOT_VERSION);

        let split: serde_json::Value = serde_json::from_str(&split_sql_statements_json(
            "-- comment; ignored\nCREATE TABLE a (id INTEGER PRIMARY KEY);\nINSERT INTO a VALUES (1);",
        ))
        .unwrap();
        assert_eq!(split["ok"], true);
        assert_eq!(split["statements"].as_array().unwrap().len(), 2);

        let mut db = WasmRustDb::new_seeded_starter().unwrap();
        let bytes = db.export_snapshot_bytes();
        let inspected: serde_json::Value =
            serde_json::from_str(&inspect_snapshot_bytes_json(&bytes)).unwrap();
        assert_eq!(inspected["ok"], true);
        assert_eq!(inspected["inspection"]["table_count"], 2);

        // Atomic script rollback: first insert succeeds, second violates PK -> full rollback
        let bad_script = "INSERT INTO notes VALUES (10, 'Temp', 'test', false); INSERT INTO notes VALUES (1, 'Dup', 'test', false);";
        let res: serde_json::Value =
            serde_json::from_str(&db.execute_script_atomic_json(bad_script, "admin")).unwrap();
        assert_eq!(res["ok"], false);
        assert_eq!(res["rolled_back"], true);
        assert_eq!(res["failed_index"], 1);

        // Confirm row 10 was NOT persisted
        let check: serde_json::Value = serde_json::from_str(
            &db.execute_query_json("SELECT id FROM notes WHERE id = 10;", "admin"),
        )
        .unwrap();
        assert_eq!(check["result"]["row_count"], 0);
    }
}
