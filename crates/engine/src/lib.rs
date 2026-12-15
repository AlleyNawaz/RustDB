pub mod ast;
pub mod catalog;
pub mod codec;
pub mod error;
pub mod executor;
pub mod lexer;
pub mod parser;
pub mod query;
pub mod service;
pub mod storage;
pub mod types;
pub mod validate;

pub use ast::{
    AggregateFunc, AlterTableAction, AlterTableStmt, Assignment, ColumnDef, ColumnRef, CompareOp,
    CreateIndexStmt, CreateTableStmt, DeleteStmt, DropIndexStmt, DropTableStmt, ExplainStmt,
    ForeignKeySpec, HavingExpr, HavingPredicate, InsertStmt, JoinClause, JoinType, KvCommand,
    Literal, OnDeleteAction, OrderByItem, Predicate, SelectExpr, SelectStmt, Statement, UpdateStmt,
};
pub use catalog::{Column, Database, IndexDef, KvEntry, Row, Table, TableSchema};
pub use codec::{
    SNAPSHOT_FLAG_CRC32, SNAPSHOT_FLAGS_NONE, SNAPSHOT_HEADER_LEN, SNAPSHOT_MAGIC,
    SNAPSHOT_VERSION, SNAPSHOT_VERSION_V2, SnapshotInspection, TableBinarySummary, decode_snapshot,
    encode_snapshot, inspect_snapshot_bytes,
};
pub use error::{DbError, ErrorKind, Span};
pub use executor::{DemoRole, Engine, QueryResult, QueryTrace, WireQueryResult};
pub use lexer::{
    SqlStatementSpan, Token, TokenKind, split_sql_statement_spans, split_sql_statements, tokenize,
};
pub use parser::{parse_sql, parse_tokens};
pub use service::{
    ALLOWED_ENROLLMENT_STATUSES, CourseRecord, DepartmentRecord, EnrollmentRecord,
    LinkedEnrollmentView, StudentRecord, UNIVERSITY_SEED_SQL, UNIVERSITY_TEST_FIXTURE_SQL,
    UniversityService,
};
pub use storage::{BackupReport, MemoryStore, RestoreReport, StorageBackend};
#[cfg(not(target_arch = "wasm32"))]
pub use storage::{NativeFileStore, WriteFault, resolve_safe_db_path};
pub use types::{
    DataType, MAX_COLUMNS_PER_TABLE, MAX_IDENTIFIER_BYTES, MAX_IN_LIST_ITEMS, MAX_INDEXES,
    MAX_JOIN_PROBES, MAX_KV_ENTRIES, MAX_KV_TTL_SECONDS, MAX_PREDICATE_DEPTH, MAX_RESULT_ROWS,
    MAX_ROWS_PER_TABLE, MAX_SAVEPOINTS, MAX_SCRIPT_BYTES, MAX_SCRIPT_STATEMENTS,
    MAX_SNAPSHOT_BYTES, MAX_SQL_BYTES, MAX_TABLES, MAX_TEXT_BYTES, OrdValue, Value, WireValue,
    canonicalize_identifier, is_reserved_keyword, sql_quote_text,
};
