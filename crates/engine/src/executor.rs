use crate::ast::{AlterTableAction, KvCommand, OnDeleteAction, SelectStmt, Statement};
use crate::catalog::{Database, IndexDef, Row, Table, TableSchema};
use crate::codec::{SnapshotInspection, inspect_snapshot_bytes};
use crate::error::{DbError, ErrorKind};
use crate::lexer::{Token, split_sql_statements, tokenize};
use crate::parser::{parse_predicate_sql, parse_tokens};
use crate::query::{execute_select_query, explain_select_plan};
use crate::storage::StorageBackend;
use crate::types::{DataType, MAX_SAVEPOINTS, Value, WireValue};
use crate::validate::{
    column_from_def, eval_predicate, validate_and_build_insert_rows, validate_create_table,
    validate_predicate, validate_update,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Simulated educational demo roles enforced on parsed AST statement kinds.
/// This is NOT production authentication; actual SQL GRANT/REVOKE is shown in MySQL.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DemoRole {
    Viewer,
    Editor,
    #[default]
    Admin,
}

impl DemoRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Editor => "editor",
            Self::Admin => "admin",
        }
    }

    pub fn permits(&self, stmt: &Statement) -> bool {
        match self {
            Self::Viewer => matches!(stmt, Statement::Select(_) | Statement::Explain(_)),
            Self::Editor => matches!(
                stmt,
                Statement::Select(_)
                    | Statement::Explain(_)
                    | Statement::Insert(_)
                    | Statement::Update(_)
                    | Statement::Delete(_)
            ),
            Self::Admin => true,
        }
    }
}

/// Typed result returned from `Engine::execute`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QueryResult {
    Select {
        table: String,
        columns: Vec<String>,
        column_types: Vec<DataType>,
        rows: Vec<Vec<Value>>,
        rows_scanned: usize,
    },
    Command {
        command: String,
        table: String,
        affected_rows: usize,
        message: String,
    },
}

impl QueryResult {
    pub fn to_wire(&self) -> WireQueryResult {
        match self {
            Self::Select {
                table,
                columns,
                column_types,
                rows,
                rows_scanned,
            } => WireQueryResult::Select {
                table: table.clone(),
                columns: columns.clone(),
                column_types: column_types.clone(),
                rows: rows
                    .iter()
                    .map(|r| r.iter().map(Value::to_wire).collect())
                    .collect(),
                row_count: rows.len(),
                rows_scanned: *rows_scanned,
            },
            Self::Command {
                command,
                table,
                affected_rows,
                message,
            } => WireQueryResult::Command {
                command: command.clone(),
                table: table.clone(),
                affected_rows: *affected_rows,
                message: message.clone(),
            },
        }
    }
}

/// Lossless JSON/WASM wire representation of a query result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "result_type", rename_all = "snake_case")]
pub enum WireQueryResult {
    Select {
        table: String,
        columns: Vec<String>,
        column_types: Vec<DataType>,
        rows: Vec<Vec<WireValue>>,
        row_count: usize,
        rows_scanned: usize,
    },
    Command {
        command: String,
        table: String,
        affected_rows: usize,
        message: String,
    },
}

/// Genuine lexer/parser/executor trace captured from the last executed statement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueryTrace {
    pub sql: String,
    pub token_count: usize,
    pub tokens: Vec<Token>,
    pub ast: Statement,
    pub steps: Vec<String>,
    pub rows_scanned: usize,
    pub persisted_write: bool,
}

#[derive(Debug, Clone)]
struct TransactionState {
    base_db: Database,
    savepoints: Vec<(String, Database)>,
}

/// Core relational database engine coordinating lexer, parser, validator, executor, and storage.
///
/// Outside an explicit transaction, every mutating command runs against a cloned candidate `Database`,
/// validates all invariants, persists atomically through `StorageBackend`, and only updates in-memory
/// state after persistence succeeds. Inside `BEGIN ... COMMIT`, mutations stage in memory with zero
/// storage writes until `COMMIT` persists the entire transaction atomically (or `ROLLBACK` discards it).
#[derive(Debug)]
pub struct Engine<S: StorageBackend> {
    db: Database,
    store: S,
    active_tx: Option<TransactionState>,
    clock_override_ms: Option<i64>,
    last_trace: Option<QueryTrace>,
}

impl<S: StorageBackend> Engine<S> {
    pub fn open(store: S) -> Result<Self, DbError> {
        let mut db = store.load()?;
        db.rebuild_all_secondary_indexes()?;
        Ok(Self {
            db,
            store,
            active_tx: None,
            clock_override_ms: None,
            last_trace: None,
        })
    }

    pub fn in_transaction(&self) -> bool {
        self.active_tx.is_some()
    }

    pub fn savepoint_depth(&self) -> usize {
        self.active_tx.as_ref().map_or(0, |tx| tx.savepoints.len())
    }

    /// Sets an explicit millisecond epoch clock (used by browser Wasm `Date.now()` and deterministic TTL tests).
    pub fn set_clock_ms(&mut self, now_ms: i64) {
        self.clock_override_ms = Some(now_ms.max(0));
    }

    pub fn clock_override_ms(&self) -> Option<i64> {
        self.clock_override_ms
    }

    fn current_time_ms(&self) -> i64 {
        if let Some(ms) = self.clock_override_ms {
            return ms;
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0)
        }
        #[cfg(target_arch = "wasm32")]
        {
            0
        }
    }

    fn commit_candidate(&mut self, candidate: Database) -> Result<bool, DbError> {
        if self.active_tx.is_some() {
            self.db = candidate;
            Ok(false)
        } else {
            self.store.save(&candidate)?;
            self.db = candidate;
            Ok(true)
        }
    }

    pub fn database(&self) -> &Database {
        &self.db
    }

    pub fn store(&self) -> &S {
        &self.store
    }

    pub fn store_mut(&mut self) -> &mut S {
        &mut self.store
    }

    pub fn list_tables(&self) -> Vec<String> {
        self.db.table_names()
    }

    pub fn table_schema(&self, name: &str) -> Option<&TableSchema> {
        self.db.get_schema(&name.to_ascii_lowercase())
    }

    pub fn all_schemas(&self) -> Vec<TableSchema> {
        self.db.tables().map(|t| t.schema.clone()).collect()
    }

    pub fn last_trace(&self) -> Option<&QueryTrace> {
        self.last_trace.as_ref()
    }

    pub fn inspect_storage(&self) -> Result<SnapshotInspection, DbError> {
        let bytes = self.store.read_raw_bytes()?;
        inspect_snapshot_bytes(&bytes)
    }

    /// Executes a single SQL statement unrestricted (used by native CLI and Admin role).
    pub fn execute(&mut self, sql: &str) -> Result<QueryResult, DbError> {
        self.execute_with_role(sql, DemoRole::Admin)
    }

    /// Executes a single SQL statement while enforcing the simulated demo role against the parsed AST.
    pub fn execute_with_role(&mut self, sql: &str, role: DemoRole) -> Result<QueryResult, DbError> {
        let tokens = tokenize(sql)?;
        let stmt = parse_tokens(&tokens)?;

        if !role.permits(&stmt) {
            return Err(DbError::new(
                ErrorKind::PermissionDenied,
                format!(
                    "Demo role '{}' is not permitted to execute {} statements (educational role simulation, not SQL authentication)",
                    role.as_str(),
                    stmt.kind_name()
                ),
            ));
        }

        let mut steps = vec![
            format!("Lexed {} tokens", tokens.len()),
            format!("Parsed {} AST", stmt.kind_name()),
        ];

        match &stmt {
            Statement::Explain(exp) => {
                let result = self.execute_explain(&exp.inner, &mut steps)?;
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(result)
            }
            Statement::Select(select_stmt) => {
                let result = self.execute_select(select_stmt, &mut steps)?;
                let rows_scanned = match &result {
                    QueryResult::Select { rows_scanned, .. } => *rows_scanned,
                    QueryResult::Command { .. } => 0,
                };
                self.record_trace(sql, tokens, stmt, steps, rows_scanned, false);
                Ok(result)
            }
            Statement::CreateTable(create_stmt) => {
                if create_stmt.if_not_exists && self.db.get_table(&create_stmt.table_name).is_some()
                {
                    let table_name = create_stmt.table_name.clone();
                    steps.push(format!(
                        "Table '{table_name}' already exists; IF NOT EXISTS skipped creation"
                    ));
                    self.record_trace(sql, tokens, stmt, steps, 0, false);
                    return Ok(QueryResult::Command {
                        command: "CREATE TABLE".to_string(),
                        table: table_name.clone(),
                        affected_rows: 0,
                        message: format!("Table '{table_name}' already exists (IF NOT EXISTS)"),
                    });
                }
                let mut candidate = self.db.clone();
                let schema = validate_create_table(&candidate, create_stmt)?;
                let table_name = schema.name.clone();
                let col_count = schema.columns.len();
                steps.push(format!(
                    "Validated CREATE TABLE '{}' ({col_count} column(s)) on candidate snapshot",
                    table_name
                ));
                candidate.add_table(Table::new(schema))?;
                candidate.validate_foreign_keys()?;
                let persisted = self.commit_candidate(candidate)?;
                steps.push(if persisted {
                    "Persisted binary snapshot and committed in-memory state".to_string()
                } else {
                    "Staged CREATE TABLE inside active transaction (uncommitted)".to_string()
                });

                self.record_trace(sql, tokens, stmt, steps, 0, persisted);
                Ok(QueryResult::Command {
                    command: "CREATE TABLE".to_string(),
                    table: table_name.clone(),
                    affected_rows: 0,
                    message: format!("Created table '{table_name}' with {col_count} column(s)"),
                })
            }
            Statement::CreateIndex(idx_stmt) => {
                let idx_name = idx_stmt.index_name.clone();
                let tbl_name = idx_stmt.table_name.clone();
                let col_name = idx_stmt.column_name.clone();
                if idx_stmt.if_not_exists && self.db.get_index(&idx_name).is_some() {
                    steps.push(format!(
                        "Index '{idx_name}' already exists; IF NOT EXISTS skipped creation"
                    ));
                    self.record_trace(sql, tokens, stmt, steps, 0, false);
                    return Ok(QueryResult::Command {
                        command: "CREATE INDEX".to_string(),
                        table: tbl_name,
                        affected_rows: 0,
                        message: format!("Index '{idx_name}' already exists (IF NOT EXISTS)"),
                    });
                }
                let mut candidate = self.db.clone();
                candidate.add_index(IndexDef {
                    name: idx_name.clone(),
                    table_name: tbl_name.clone(),
                    column_name: col_name.clone(),
                    unique: idx_stmt.unique,
                })?;
                let persisted = self.commit_candidate(candidate)?;
                steps.push(format!(
                    "Built {} B-Tree index '{idx_name}' on '{tbl_name}.{col_name}'",
                    if idx_stmt.unique { "UNIQUE" } else { "ordered" }
                ));
                self.record_trace(sql, tokens, stmt, steps, 0, persisted);
                Ok(QueryResult::Command {
                    command: "CREATE INDEX".to_string(),
                    table: tbl_name,
                    affected_rows: 0,
                    message: format!("Created index '{idx_name}' on column '{col_name}'"),
                })
            }
            Statement::DropIndex(drop_idx) => {
                let idx_name = drop_idx.index_name.clone();
                if self.db.get_index(&idx_name).is_none() {
                    if drop_idx.if_exists {
                        steps.push(format!(
                            "Index '{idx_name}' does not exist; DROP INDEX IF EXISTS skipped"
                        ));
                        self.record_trace(sql, tokens, stmt, steps, 0, false);
                        return Ok(QueryResult::Command {
                            command: "DROP INDEX".to_string(),
                            table: idx_name.clone(),
                            affected_rows: 0,
                            message: format!("Index '{idx_name}' does not exist (IF EXISTS)"),
                        });
                    }
                    return Err(DbError::new(
                        ErrorKind::IndexNotFound,
                        format!("Index '{idx_name}' does not exist"),
                    ));
                }
                let mut candidate = self.db.clone();
                let removed = candidate.remove_index(&idx_name).unwrap();
                let persisted = self.commit_candidate(candidate)?;
                steps.push(format!(
                    "Dropped index '{idx_name}' from table '{}'",
                    removed.table_name
                ));
                self.record_trace(sql, tokens, stmt, steps, 0, persisted);
                Ok(QueryResult::Command {
                    command: "DROP INDEX".to_string(),
                    table: removed.table_name,
                    affected_rows: 0,
                    message: format!("Dropped index '{idx_name}'"),
                })
            }
            Statement::Begin => {
                if self.active_tx.is_some() {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "A transaction is already active; use SAVEPOINT for nested rollback points",
                    ));
                }
                self.active_tx = Some(TransactionState {
                    base_db: self.db.clone(),
                    savepoints: Vec::new(),
                });
                steps.push(
                    "Started explicit session transaction (writes buffered until COMMIT)"
                        .to_string(),
                );
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(QueryResult::Command {
                    command: "BEGIN".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: "Transaction started".to_string(),
                })
            }
            Statement::Commit => {
                if self.active_tx.is_none() {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "No active transaction to COMMIT",
                    ));
                }
                self.db.validate_all()?;
                self.store.save(&self.db)?;
                self.active_tx = None;
                steps.push(
                    "Validated final transaction state and persisted atomic snapshot".to_string(),
                );
                self.record_trace(sql, tokens, stmt, steps, 0, true);
                Ok(QueryResult::Command {
                    command: "COMMIT".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: "Transaction committed".to_string(),
                })
            }
            Statement::Rollback => {
                let Some(tx) = self.active_tx.take() else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "No active transaction to ROLLBACK",
                    ));
                };
                self.db = tx.base_db;
                steps.push(
                    "Rolled back transaction and restored pre-BEGIN database snapshot".to_string(),
                );
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(QueryResult::Command {
                    command: "ROLLBACK".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: "Transaction rolled back".to_string(),
                })
            }
            Statement::Savepoint(sp_name) => {
                let name = sp_name.clone();
                let Some(tx) = self.active_tx.as_mut() else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "SAVEPOINT requires an active transaction (run BEGIN first)",
                    ));
                };
                if tx.savepoints.len() >= MAX_SAVEPOINTS {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!("Transaction cannot exceed {MAX_SAVEPOINTS} active savepoints"),
                    ));
                }
                tx.savepoints.push((name.clone(), self.db.clone()));
                steps.push(format!("Created savepoint '{name}'"));
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(QueryResult::Command {
                    command: "SAVEPOINT".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: format!("Savepoint '{name}' created"),
                })
            }
            Statement::RollbackTo(sp_name) => {
                let name = sp_name.clone();
                let Some(tx) = self.active_tx.as_mut() else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "ROLLBACK TO SAVEPOINT requires an active transaction",
                    ));
                };
                let Some(pos) = tx.savepoints.iter().rposition(|(n, _)| n == &name) else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        format!("Savepoint '{name}' does not exist in active transaction"),
                    ));
                };
                self.db = tx.savepoints[pos].1.clone();
                tx.savepoints.truncate(pos + 1);
                steps.push(format!("Restored transaction state to savepoint '{name}'"));
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(QueryResult::Command {
                    command: "ROLLBACK TO".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: format!("Rolled back to savepoint '{name}'"),
                })
            }
            Statement::ReleaseSavepoint(sp_name) => {
                let name = sp_name.clone();
                let Some(tx) = self.active_tx.as_mut() else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        "RELEASE SAVEPOINT requires an active transaction",
                    ));
                };
                let Some(pos) = tx.savepoints.iter().rposition(|(n, _)| n == &name) else {
                    return Err(DbError::new(
                        ErrorKind::TransactionError,
                        format!("Savepoint '{name}' does not exist in active transaction"),
                    ));
                };
                tx.savepoints.truncate(pos);
                steps.push(format!("Released savepoint '{name}'"));
                self.record_trace(sql, tokens, stmt, steps, 0, false);
                Ok(QueryResult::Command {
                    command: "RELEASE SAVEPOINT".to_string(),
                    table: "transaction".to_string(),
                    affected_rows: 0,
                    message: format!("Released savepoint '{name}'"),
                })
            }
            Statement::Kv(kv_cmd) => {
                let kv_cloned = kv_cmd.clone();
                let (result, persisted) = self.execute_kv(&kv_cloned, &mut steps)?;
                self.record_trace(sql, tokens, stmt, steps, 0, persisted);
                Ok(result)
            }
            Statement::DropTable(drop_stmt) => {
                let table_name = drop_stmt.table_name.clone();
                if self.db.get_table(&table_name).is_none() {
                    if drop_stmt.if_exists {
                        steps.push(format!(
                            "Table '{table_name}' does not exist; DROP TABLE IF EXISTS skipped"
                        ));
                        self.record_trace(sql, tokens, stmt, steps, 0, false);
                        return Ok(QueryResult::Command {
                            command: "DROP TABLE".to_string(),
                            table: table_name.clone(),
                            affected_rows: 0,
                            message: format!("Table '{table_name}' does not exist (IF EXISTS)"),
                        });
                    }
                    return Err(DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{table_name}' does not exist"),
                    ));
                }

                // Refuse dropping a table referenced by another table's FOREIGN KEY.
                for other in self.db.tables() {
                    if other.schema.name == table_name {
                        continue;
                    }
                    for col in &other.schema.columns {
                        if let Some(fk) = &col.foreign_key
                            && fk.ref_table == table_name
                        {
                            return Err(DbError::new(
                                ErrorKind::ForeignKeyViolation,
                                format!(
                                    "Cannot drop table '{table_name}': referenced by foreign key '{}.{}'",
                                    other.schema.name, col.name
                                ),
                            ));
                        }
                    }
                }

                let mut candidate = self.db.clone();
                let removed = candidate.remove_table(&table_name).unwrap();
                let dropped_rows = removed.rows.len();
                let persisted = self.commit_candidate(candidate)?;
                steps.push(format!(
                    "Dropped table '{table_name}' ({dropped_rows} row(s)){}",
                    if persisted {
                        " and persisted snapshot"
                    } else {
                        " (staged in transaction)"
                    }
                ));

                self.record_trace(sql, tokens, stmt, steps, dropped_rows, persisted);
                Ok(QueryResult::Command {
                    command: "DROP TABLE".to_string(),
                    table: table_name.clone(),
                    affected_rows: dropped_rows,
                    message: format!("Dropped table '{table_name}'"),
                })
            }
            Statement::AlterTable(alter_stmt) => {
                let mut candidate = self.db.clone();
                let table_name = alter_stmt.table_name.clone();
                if candidate.get_table(&table_name).is_none() {
                    return Err(DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{table_name}' does not exist"),
                    ));
                }

                let summary_msg = match &alter_stmt.action {
                    AlterTableAction::RenameTable { new_name } => {
                        candidate.rename_table(&table_name, new_name)?;
                        format!("Renamed table '{table_name}' to '{new_name}'")
                    }
                    AlterTableAction::AddColumn { column } => {
                        let new_col = column_from_def(column);
                        if new_col.primary_key {
                            return Err(DbError::new(
                                ErrorKind::InvalidSchema,
                                "ALTER TABLE ADD COLUMN cannot add a PRIMARY KEY column",
                            ));
                        }
                        new_col.validate_default(&table_name)?;
                        let backfill = match &new_col.default_value {
                            Some(lit) => lit.to_value(),
                            None => Value::Null,
                        };
                        let tbl = candidate.get_table_mut(&table_name).unwrap();
                        if !new_col.nullable && backfill.is_null() && !tbl.rows.is_empty() {
                            return Err(DbError::new(
                                ErrorKind::NotNullViolation,
                                format!(
                                    "Cannot add NOT NULL column '{}.{}' without a DEFAULT value when table has {} row(s)",
                                    table_name,
                                    new_col.name,
                                    tbl.rows.len()
                                ),
                            ));
                        }
                        let col_name = new_col.name.clone();
                        tbl.schema.columns.push(new_col);
                        for row in &mut tbl.rows {
                            row.values.push(backfill.clone());
                        }
                        format!("Added column '{col_name}' to table '{table_name}'")
                    }
                    AlterTableAction::RenameColumn { old_name, new_name } => {
                        let tbl = candidate.get_table_mut(&table_name).unwrap();
                        let col_idx = tbl.schema.column_index(old_name).ok_or_else(|| {
                            DbError::new(
                                ErrorKind::ColumnNotFound,
                                format!(
                                    "Column '{old_name}' does not exist in table '{table_name}'"
                                ),
                            )
                        })?;
                        if tbl.schema.column_index(new_name).is_some() {
                            return Err(DbError::new(
                                ErrorKind::DuplicateColumn,
                                format!(
                                    "Column '{new_name}' already exists in table '{table_name}'"
                                ),
                            ));
                        }
                        tbl.schema.columns[col_idx].name = new_name.clone();
                        // Update CHECK constraints on this table referencing old_name.
                        for col in &mut tbl.schema.columns {
                            if let Some(check_sql) = &col.check_sql {
                                let mut pred = parse_predicate_sql(check_sql)?;
                                pred.rename_column(old_name, new_name);
                                col.check_sql = Some(pred.to_canonical_sql());
                            }
                        }
                        // Update any foreign keys across database pointing to table_name.old_name.
                        for other in candidate.tables_mut() {
                            for col in &mut other.schema.columns {
                                if let Some(fk) = &mut col.foreign_key
                                    && fk.ref_table == table_name
                                    && fk.ref_column == *old_name
                                {
                                    fk.ref_column = new_name.clone();
                                }
                            }
                        }
                        candidate.rename_column_in_indexes(&table_name, old_name, new_name);
                        format!("Renamed column '{table_name}.{old_name}' to '{new_name}'")
                    }
                    AlterTableAction::DropColumn { column_name } => {
                        // Refuse dropping a column referenced by any foreign key.
                        for other in candidate.tables() {
                            for col in &other.schema.columns {
                                if let Some(fk) = &col.foreign_key
                                    && fk.ref_table == table_name
                                    && fk.ref_column == *column_name
                                {
                                    return Err(DbError::new(
                                        ErrorKind::ForeignKeyViolation,
                                        format!(
                                            "Cannot drop column '{table_name}.{column_name}': referenced by foreign key '{}.{}'",
                                            other.schema.name, col.name
                                        ),
                                    ));
                                }
                            }
                        }
                        let tbl = candidate.get_table_mut(&table_name).unwrap();
                        let col_idx = tbl.schema.column_index(column_name).ok_or_else(|| {
                            DbError::new(
                                ErrorKind::ColumnNotFound,
                                format!(
                                    "Column '{column_name}' does not exist in table '{table_name}'"
                                ),
                            )
                        })?;
                        if tbl.schema.columns.len() <= 1 {
                            return Err(DbError::new(
                                ErrorKind::InvalidSchema,
                                format!(
                                    "Cannot drop the only remaining column '{column_name}' from table '{table_name}'"
                                ),
                            ));
                        }
                        // Refuse if another column's CHECK references the dropped column.
                        for (i, col) in tbl.schema.columns.iter().enumerate() {
                            if i != col_idx
                                && let Some(check_sql) = &col.check_sql
                            {
                                let pred = parse_predicate_sql(check_sql)?;
                                if pred.references_column(column_name) {
                                    return Err(DbError::new(
                                        ErrorKind::ConstraintViolation,
                                        format!(
                                            "Cannot drop column '{table_name}.{column_name}': referenced by CHECK constraint on column '{}'",
                                            col.name
                                        ),
                                    ));
                                }
                            }
                        }
                        tbl.schema.columns.remove(col_idx);
                        for row in &mut tbl.rows {
                            row.values.remove(col_idx);
                        }
                        tbl.rebuild_pk_index();
                        candidate.drop_indexes_for_column(&table_name, column_name);
                        format!("Dropped column '{column_name}' from table '{table_name}'")
                    }
                };

                candidate.rebuild_all_secondary_indexes()?;
                candidate.validate_all()?;
                let persisted = self.commit_candidate(candidate)?;
                steps.push(format!(
                    "{summary_msg}; validated full database{}",
                    if persisted {
                        " and persisted snapshot"
                    } else {
                        " (staged in transaction)"
                    }
                ));

                self.record_trace(sql, tokens, stmt, steps, 0, persisted);
                Ok(QueryResult::Command {
                    command: "ALTER TABLE".to_string(),
                    table: table_name,
                    affected_rows: 0,
                    message: summary_msg,
                })
            }
            Statement::Insert(insert_stmt) => {
                let mut candidate = self.db.clone();
                let table_name = insert_stmt.table_name.clone();
                let table = candidate.get_table_mut(&table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{table_name}' does not exist"),
                    )
                })?;

                let rows = validate_and_build_insert_rows(table, insert_stmt)?;
                let inserted_count = rows.len();
                for row in rows {
                    table.push_validated_row(row);
                }
                candidate.rebuild_table_secondary_indexes(&table_name)?;
                candidate.validate_foreign_keys()?;
                steps.push(format!(
                    "Validated {inserted_count} row(s) (types, NOT NULL, UNIQUE, CHECK, FK, indexes) on table '{table_name}'"
                ));

                let persisted = self.commit_candidate(candidate)?;
                steps.push(if persisted {
                    "Persisted binary snapshot and committed in-memory state".to_string()
                } else {
                    "Staged INSERT inside active transaction (uncommitted)".to_string()
                });

                self.record_trace(sql, tokens, stmt, steps, inserted_count, persisted);
                Ok(QueryResult::Command {
                    command: "INSERT".to_string(),
                    table: table_name.clone(),
                    affected_rows: inserted_count,
                    message: format!(
                        "Inserted {inserted_count} row{} into '{table_name}'",
                        if inserted_count == 1 { "" } else { "s" }
                    ),
                })
            }
            Statement::Update(update_stmt) => {
                let mut candidate = self.db.clone();
                let table_name = update_stmt.table_name.clone();
                let table = candidate.get_table_mut(&table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{table_name}' does not exist"),
                    )
                })?;

                let (assignments, predicate) = validate_update(table, update_stmt)?;
                let rows_scanned = table.rows.len();

                // Evaluate WHERE against original rows and stage all updates onto candidate.
                let mut matched = 0usize;
                for row in &mut table.rows {
                    if eval_predicate(row, &predicate) {
                        for (col_idx, new_val) in &assignments {
                            row.values[*col_idx] = new_val.clone();
                        }
                        matched += 1;
                    }
                }

                // Atomically validate all table + cross-table FK invariants
                // across the final candidate database before persisting anything.
                table.validate_all_rows()?;
                table.rebuild_pk_index();
                candidate.rebuild_table_secondary_indexes(&table_name)?;
                candidate.validate_foreign_keys()?;
                steps.push(format!(
                    "Scanned {rows_scanned} row(s), matched {matched}, validated final constraints, indexes, and foreign keys"
                ));

                let persisted = if matched > 0 {
                    let did_persist = self.commit_candidate(candidate)?;
                    steps.push(if did_persist {
                        "Persisted binary snapshot and committed in-memory state".to_string()
                    } else {
                        "Staged UPDATE inside active transaction (uncommitted)".to_string()
                    });
                    did_persist
                } else {
                    steps.push(
                        "Zero rows matched; skipped unnecessary snapshot rewrite".to_string(),
                    );
                    false
                };

                self.record_trace(sql, tokens, stmt, steps, rows_scanned, persisted);
                Ok(QueryResult::Command {
                    command: "UPDATE".to_string(),
                    table: table_name.clone(),
                    affected_rows: matched,
                    message: format!("Updated {matched} matching row(s) in '{table_name}'"),
                })
            }
            Statement::Delete(delete_stmt) => {
                let mut candidate = self.db.clone();
                let table_name = delete_stmt.table_name.clone();
                let table = candidate.get_table_mut(&table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{table_name}' does not exist"),
                    )
                })?;

                let predicate = validate_predicate(&table.schema, &delete_stmt.predicate)?;
                let original_len = table.rows.len();
                let mut removed_rows = Vec::new();
                let mut kept_rows = Vec::with_capacity(original_len);
                for row in table.rows.drain(..) {
                    if eval_predicate(&row, &predicate) {
                        removed_rows.push(row);
                    } else {
                        kept_rows.push(row);
                    }
                }
                table.rows = kept_rows;
                let deleted = removed_rows.len();
                if deleted > 0 {
                    table.rebuild_pk_index();
                    apply_on_delete_cascades(&mut candidate, &table_name, &removed_rows)?;
                    candidate.rebuild_all_secondary_indexes()?;
                    candidate.validate_foreign_keys()?;
                }
                steps.push(format!(
                    "Scanned {original_len} row(s), removed {deleted} matching row(s), and verified referential integrity"
                ));

                let persisted = if deleted > 0 {
                    let did_persist = self.commit_candidate(candidate)?;
                    steps.push(if did_persist {
                        "Persisted binary snapshot and committed in-memory state".to_string()
                    } else {
                        "Staged DELETE inside active transaction (uncommitted)".to_string()
                    });
                    did_persist
                } else {
                    steps.push(
                        "Zero rows matched; skipped unnecessary snapshot rewrite".to_string(),
                    );
                    false
                };

                self.record_trace(sql, tokens, stmt, steps, original_len, persisted);
                Ok(QueryResult::Command {
                    command: "DELETE".to_string(),
                    table: table_name.clone(),
                    affected_rows: deleted,
                    message: format!("Deleted {deleted} matching row(s) from '{table_name}'"),
                })
            }
        }
    }

    /// Executes a `.rsql` script one parsed statement at a time using the lexer-aware splitter.
    /// Reports how many statements executed before any error (no multi-statement transaction claim).
    pub fn execute_script(&mut self, script: &str) -> Result<Vec<QueryResult>, (usize, DbError)> {
        let statements = split_sql_statements(script).map_err(|e| (0, e))?;
        let mut results = Vec::with_capacity(statements.len());
        for (idx, stmt_sql) in statements.iter().enumerate() {
            match self.execute(stmt_sql) {
                Ok(res) => results.push(res),
                Err(err) => return Err((idx, err)),
            }
        }
        Ok(results)
    }

    fn execute_explain(
        &self,
        inner: &Statement,
        steps: &mut Vec<String>,
    ) -> Result<QueryResult, DbError> {
        let mut plan_rows: Vec<Vec<Value>> = Vec::new();
        let mut push_step = |op: &str, details: String| {
            let step_num = (plan_rows.len() + 1) as i64;
            plan_rows.push(vec![
                Value::Integer(step_num),
                Value::Text(op.to_string()),
                Value::Text(details),
            ]);
        };

        let target_table = match inner {
            Statement::Select(sel) => explain_select_plan(&self.db, sel, &mut push_step)?,
            Statement::Insert(ins) => {
                let table = self.db.get_table(&ins.table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{}' does not exist", ins.table_name),
                    )
                })?;
                let _ = validate_and_build_insert_rows(table, ins)?;
                push_step(
                    "CandidateSnapshotClone",
                    format!(
                        "clone database snapshot for INSERT ({} row(s)) into '{}'",
                        ins.rows.len(),
                        table.schema.name
                    ),
                );
                push_step(
                    "ValidateAndInsert",
                    if table.has_primary_key_index() {
                        "strict types + NOT NULL + O(1) in-memory PK hash check".to_string()
                    } else {
                        "strict types + NOT NULL validation".to_string()
                    },
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "encode RUSTDB01 v1 -> temp file -> sync_all -> atomic rename".to_string(),
                );
                table.schema.name.clone()
            }
            Statement::Update(upd) => {
                let table = self.db.get_table(&upd.table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{}' does not exist", upd.table_name),
                    )
                })?;
                let _ = validate_update(table, upd)?;
                push_step(
                    "CandidateSnapshotClone",
                    format!(
                        "clone database snapshot for UPDATE on '{}'",
                        table.schema.name
                    ),
                );
                push_step(
                    "SeqScanAndStageUpdate",
                    format!(
                        "scan {} row(s), evaluate WHERE, stage assignments, re-validate PK uniqueness",
                        table.rows.len()
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "persist RUSTDB01 v1 snapshot only if matched_rows > 0".to_string(),
                );
                table.schema.name.clone()
            }
            Statement::Delete(del) => {
                let table = self.db.get_table(&del.table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{}' does not exist", del.table_name),
                    )
                })?;
                let _ = validate_predicate(&table.schema, &del.predicate)?;
                push_step(
                    "CandidateSnapshotClone",
                    format!(
                        "clone database snapshot for DELETE from '{}'",
                        table.schema.name
                    ),
                );
                push_step(
                    "SeqScanAndRetain",
                    format!(
                        "scan {} row(s) and remove rows matching WHERE",
                        table.rows.len()
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "persist RUSTDB01 v1 snapshot only if deleted_rows > 0".to_string(),
                );
                table.schema.name.clone()
            }
            Statement::CreateTable(ct) => {
                let schema = validate_create_table(&self.db, ct)?;
                push_step(
                    "ValidateCreateTable",
                    format!(
                        "table='{}', columns={}, constraints + FK check",
                        schema.name,
                        schema.columns.len()
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "encode RUSTDB01 catalog -> temp file -> sync_all -> atomic rename".to_string(),
                );
                schema.name
            }
            Statement::DropTable(dt) => {
                push_step(
                    "ValidateDropTable",
                    format!(
                        "table='{}', if_exists={}, check inbound foreign keys",
                        dt.table_name, dt.if_exists
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "remove table from catalog and persist RUSTDB01 snapshot".to_string(),
                );
                dt.table_name.clone()
            }
            Statement::AlterTable(at) => {
                push_step(
                    "ValidateAlterTable",
                    format!(
                        "table='{}', clone candidate, apply schema mutation, re-validate all rows & FKs",
                        at.table_name
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "encode updated RUSTDB01 snapshot atomically".to_string(),
                );
                at.table_name.clone()
            }
            Statement::CreateIndex(ci) => {
                push_step(
                    "BuildSecondaryBTreeIndex",
                    format!(
                        "index='{}', table='{}', column='{}', unique={}",
                        ci.index_name, ci.table_name, ci.column_name, ci.unique
                    ),
                );
                push_step(
                    "AtomicSnapshotPersist",
                    "persist RUSTDB01 v2 catalog with CRC32 checksum".to_string(),
                );
                ci.table_name.clone()
            }
            Statement::DropIndex(di) => {
                push_step(
                    "DropSecondaryIndex",
                    format!("index='{}', if_exists={}", di.index_name, di.if_exists),
                );
                di.index_name.clone()
            }
            Statement::Begin
            | Statement::Commit
            | Statement::Rollback
            | Statement::Savepoint(_)
            | Statement::RollbackTo(_)
            | Statement::ReleaseSavepoint(_) => {
                push_step(
                    "TransactionControl",
                    format!("command={}", inner.kind_name()),
                );
                "transaction".to_string()
            }
            Statement::Kv(cmd) => {
                push_step("KvOperation", format!("command={}", cmd.kind_name()));
                "kv".to_string()
            }
            Statement::Explain(_) => {
                return Err(DbError::new(
                    ErrorKind::ParseError,
                    "Nested EXPLAIN is not supported",
                ));
            }
        };

        steps.push(format!(
            "Generated actual {} step physical execution plan for '{}' (read-only; no disk write)",
            plan_rows.len(),
            target_table
        ));

        Ok(QueryResult::Select {
            table: format!("explain:{target_table}"),
            columns: vec![
                "step".to_string(),
                "operator".to_string(),
                "details".to_string(),
            ],
            column_types: vec![DataType::Integer, DataType::Text, DataType::Text],
            rows: plan_rows,
            rows_scanned: 0,
        })
    }

    fn execute_select(
        &self,
        stmt: &SelectStmt,
        steps: &mut Vec<String>,
    ) -> Result<QueryResult, DbError> {
        execute_select_query(&self.db, stmt, steps)
    }

    fn execute_kv(
        &mut self,
        cmd: &KvCommand,
        steps: &mut Vec<String>,
    ) -> Result<(QueryResult, bool), DbError> {
        let now_ms = self.current_time_ms();
        match cmd {
            KvCommand::Set {
                key,
                value,
                ex_seconds,
            } => {
                let mut candidate = self.db.clone();
                candidate.kv_purge_expired(now_ms);
                let expires_at_ms = match ex_seconds {
                    Some(secs) => {
                        let delta_ms = secs.checked_mul(1000).ok_or_else(|| {
                            DbError::new(
                                ErrorKind::LimitExceeded,
                                "KV EX expiration duration overflows 64-bit millisecond timestamp",
                            )
                        })?;
                        now_ms.checked_add(delta_ms).ok_or_else(|| {
                            DbError::new(
                                ErrorKind::LimitExceeded,
                                "KV EX expiration timestamp overflows 64-bit integer range",
                            )
                        })?
                    }
                    None => 0,
                };
                candidate.kv_set(key.clone(), value.clone(), expires_at_ms)?;
                let persisted = self.commit_candidate(candidate)?;
                steps.push(format!(
                    "KV SET '{}' (ttl={})",
                    key,
                    ex_seconds
                        .map(|s| format!("{s}s"))
                        .unwrap_or_else(|| "none".to_string())
                ));
                Ok((
                    QueryResult::Command {
                        command: "KV SET".to_string(),
                        table: "kv".to_string(),
                        affected_rows: 1,
                        message: format!("Stored KV key '{key}'"),
                    },
                    persisted,
                ))
            }
            KvCommand::Get { key } => {
                let rows = match self.db.kv_get(key, now_ms) {
                    Some(entry) => {
                        let ttl = remaining_ttl_seconds(entry.expires_at_ms, now_ms);
                        vec![vec![
                            Value::Text(key.clone()),
                            Value::Text(entry.value.clone()),
                            Value::Integer(ttl),
                        ]]
                    }
                    None => vec![vec![
                        Value::Text(key.clone()),
                        Value::Null,
                        Value::Integer(-2),
                    ]],
                };
                steps.push(format!("KV GET '{key}' (read-only)"));
                Ok((
                    QueryResult::Select {
                        table: "kv".to_string(),
                        columns: vec![
                            "key".to_string(),
                            "value".to_string(),
                            "ttl_seconds".to_string(),
                        ],
                        column_types: vec![DataType::Text, DataType::Text, DataType::Integer],
                        rows,
                        rows_scanned: 1,
                    },
                    false,
                ))
            }
            KvCommand::Del { key } => {
                let mut candidate = self.db.clone();
                candidate.kv_purge_expired(now_ms);
                let removed = candidate.kv_del(key);
                let persisted = if removed {
                    self.commit_candidate(candidate)?
                } else {
                    false
                };
                steps.push(format!("KV DEL '{key}' (removed={removed})"));
                Ok((
                    QueryResult::Command {
                        command: "KV DEL".to_string(),
                        table: "kv".to_string(),
                        affected_rows: usize::from(removed),
                        message: if removed {
                            format!("Deleted KV key '{key}'")
                        } else {
                            format!("KV key '{key}' did not exist")
                        },
                    },
                    persisted,
                ))
            }
            KvCommand::Exists { key } => {
                let exists = self.db.kv_get(key, now_ms).is_some();
                steps.push(format!("KV EXISTS '{key}' -> {exists}"));
                Ok((
                    QueryResult::Select {
                        table: "kv".to_string(),
                        columns: vec!["key".to_string(), "exists".to_string()],
                        column_types: vec![DataType::Text, DataType::Boolean],
                        rows: vec![vec![Value::Text(key.clone()), Value::Boolean(exists)]],
                        rows_scanned: 1,
                    },
                    false,
                ))
            }
            KvCommand::Ttl { key } => {
                let ttl = match self.db.kv_get(key, now_ms) {
                    None => -2,
                    Some(entry) => remaining_ttl_seconds(entry.expires_at_ms, now_ms),
                };
                steps.push(format!("KV TTL '{key}' -> {ttl}s"));
                Ok((
                    QueryResult::Select {
                        table: "kv".to_string(),
                        columns: vec!["key".to_string(), "ttl_seconds".to_string()],
                        column_types: vec![DataType::Text, DataType::Integer],
                        rows: vec![vec![Value::Text(key.clone()), Value::Integer(ttl)]],
                        rows_scanned: 1,
                    },
                    false,
                ))
            }
            KvCommand::Keys { prefix } => {
                let mut rows = Vec::new();
                let mut scanned = 0usize;
                for (k, entry) in self.db.kv_entries() {
                    scanned += 1;
                    if entry.expires_at_ms > 0 && now_ms >= entry.expires_at_ms {
                        continue;
                    }
                    if let Some(p) = prefix
                        && !k.starts_with(p.as_str())
                    {
                        continue;
                    }
                    let ttl = remaining_ttl_seconds(entry.expires_at_ms, now_ms);
                    rows.push(vec![
                        Value::Text(k.clone()),
                        Value::Text(entry.value.clone()),
                        Value::Integer(ttl),
                    ]);
                }
                steps.push(format!("KV KEYS matched {} live key(s)", rows.len()));
                Ok((
                    QueryResult::Select {
                        table: "kv".to_string(),
                        columns: vec![
                            "key".to_string(),
                            "value".to_string(),
                            "ttl_seconds".to_string(),
                        ],
                        column_types: vec![DataType::Text, DataType::Text, DataType::Integer],
                        rows,
                        rows_scanned: scanned,
                    },
                    false,
                ))
            }
        }
    }

    fn record_trace(
        &mut self,
        sql: &str,
        tokens: Vec<Token>,
        ast: Statement,
        steps: Vec<String>,
        rows_scanned: usize,
        persisted_write: bool,
    ) {
        let token_count = tokens.len();
        // Cap stored tokens to avoid bloating memory on huge string queries.
        let capped_tokens = tokens.into_iter().take(128).collect();
        self.last_trace = Some(QueryTrace {
            sql: sql.to_string(),
            token_count,
            tokens: capped_tokens,
            ast,
            steps,
            rows_scanned,
            persisted_write,
        });
    }
}

/// Computes remaining whole TTL seconds (rounded up) using overflow-free i128 arithmetic.
fn remaining_ttl_seconds(expires_at_ms: i64, now_ms: i64) -> i64 {
    if expires_at_ms <= 0 {
        return -1;
    }
    let rem = (i128::from(expires_at_ms) - i128::from(now_ms)).max(0);
    let secs = (rem + 999) / 1000;
    i64::try_from(secs).unwrap_or(i64::MAX)
}

/// Applies `ON DELETE CASCADE` iteratively across referencing child tables with a bounded depth guard.
fn apply_on_delete_cascades(
    db: &mut Database,
    initial_table: &str,
    initial_removed: &[Row],
) -> Result<(), DbError> {
    let mut queue: Vec<(String, Vec<Row>)> =
        vec![(initial_table.to_string(), initial_removed.to_vec())];
    let mut iterations = 0usize;
    while let Some((parent_name, removed_rows)) = queue.pop() {
        if removed_rows.is_empty() {
            continue;
        }
        iterations += 1;
        if iterations > 64 {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                "Foreign key ON DELETE CASCADE exceeded maximum recursion depth",
            ));
        }
        let Some(parent_schema) = db.get_schema(&parent_name).cloned() else {
            continue;
        };

        // Find all child tables with ON DELETE CASCADE targeting parent_name.
        let mut child_targets: Vec<(String, usize, usize)> = Vec::new();
        for t in db.tables() {
            for (col_idx, col) in t.schema.columns.iter().enumerate() {
                if let Some(fk) = &col.foreign_key
                    && fk.ref_table == parent_name
                    && fk.on_delete == OnDeleteAction::Cascade
                    && let Some(parent_col_idx) = parent_schema.column_index(&fk.ref_column)
                {
                    child_targets.push((t.schema.name.clone(), col_idx, parent_col_idx));
                }
            }
        }

        for (child_name, child_col_idx, parent_col_idx) in child_targets {
            let deleted_keys: HashSet<&Value> = removed_rows
                .iter()
                .map(|r| &r.values[parent_col_idx])
                .filter(|v| !v.is_null())
                .collect();
            if deleted_keys.is_empty() {
                continue;
            }
            if let Some(child_table) = db.get_table_mut(&child_name) {
                let mut child_removed = Vec::new();
                let mut child_kept = Vec::with_capacity(child_table.rows.len());
                for row in child_table.rows.drain(..) {
                    if deleted_keys.contains(&row.values[child_col_idx]) {
                        child_removed.push(row);
                    } else {
                        child_kept.push(row);
                    }
                }
                child_table.rows = child_kept;
                if !child_removed.is_empty() {
                    child_table.rebuild_pk_index();
                    queue.push((child_name, child_removed));
                }
            }
        }
    }
    Ok(())
}
