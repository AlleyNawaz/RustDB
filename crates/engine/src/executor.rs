use crate::ast::{AlterTableAction, OnDeleteAction, SelectStmt, Statement};
use crate::catalog::{Database, Row, Table, TableSchema};
use crate::codec::{SnapshotInspection, inspect_snapshot_bytes};
use crate::error::{DbError, ErrorKind};
use crate::lexer::{Token, split_sql_statements, tokenize};
use crate::parser::{parse_predicate_sql, parse_tokens};
use crate::storage::StorageBackend;
use crate::types::{DataType, MAX_RESULT_ROWS, Value, WireValue};
use crate::validate::{
    column_from_def, eval_predicate, extract_pk_point_lookup, validate_and_build_insert_row,
    validate_create_table, validate_order_by, validate_predicate, validate_projection,
    validate_update,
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

/// Core relational database engine coordinating lexer, parser, validator, executor, and storage.
///
/// All mutating commands run against a cloned candidate `Database`, validate all invariants across
/// the final candidate, persist through `StorageBackend`, and only update in-memory state after
/// persistence succeeds. Read-only `SELECT` commands never rewrite storage.
#[derive(Debug)]
pub struct Engine<S: StorageBackend> {
    db: Database,
    store: S,
    last_trace: Option<QueryTrace>,
}

impl<S: StorageBackend> Engine<S> {
    pub fn open(store: S) -> Result<Self, DbError> {
        let db = store.load()?;
        Ok(Self {
            db,
            store,
            last_trace: None,
        })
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
                self.store.save(&candidate)?;
                self.db = candidate;
                steps.push("Persisted binary snapshot and committed in-memory state".to_string());

                self.record_trace(sql, tokens, stmt, steps, 0, true);
                Ok(QueryResult::Command {
                    command: "CREATE TABLE".to_string(),
                    table: table_name.clone(),
                    affected_rows: 0,
                    message: format!("Created table '{table_name}' with {col_count} column(s)"),
                })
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
                self.store.save(&candidate)?;
                self.db = candidate;
                steps.push(format!(
                    "Dropped table '{table_name}' ({dropped_rows} row(s)) and persisted snapshot"
                ));

                self.record_trace(sql, tokens, stmt, steps, dropped_rows, true);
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
                        format!("Dropped column '{column_name}' from table '{table_name}'")
                    }
                };

                candidate.validate_all()?;
                self.store.save(&candidate)?;
                self.db = candidate;
                steps.push(format!(
                    "{summary_msg}; validated full database and persisted snapshot"
                ));

                self.record_trace(sql, tokens, stmt, steps, 0, true);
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

                let row = validate_and_build_insert_row(table, insert_stmt)?;
                table.push_validated_row(row);
                candidate.validate_foreign_keys()?;
                steps.push(format!(
                    "Validated row types, NOT NULL, UNIQUE, CHECK, FK, and PK index on table '{table_name}'"
                ));

                self.store.save(&candidate)?;
                self.db = candidate;
                steps.push("Persisted binary snapshot and committed in-memory state".to_string());

                self.record_trace(sql, tokens, stmt, steps, 1, true);
                Ok(QueryResult::Command {
                    command: "INSERT".to_string(),
                    table: table_name.clone(),
                    affected_rows: 1,
                    message: format!("Inserted 1 row into '{table_name}'"),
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
                candidate.validate_foreign_keys()?;
                steps.push(format!(
                    "Scanned {rows_scanned} row(s), matched {matched}, validated final constraints and foreign keys"
                ));

                let persisted = if matched > 0 {
                    self.store.save(&candidate)?;
                    self.db = candidate;
                    steps.push(
                        "Persisted binary snapshot and committed in-memory state".to_string(),
                    );
                    true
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
                    candidate.validate_foreign_keys()?;
                }
                steps.push(format!(
                    "Scanned {original_len} row(s), removed {deleted} matching row(s), and verified referential integrity"
                ));

                let persisted = if deleted > 0 {
                    self.store.save(&candidate)?;
                    self.db = candidate;
                    steps.push(
                        "Persisted binary snapshot and committed in-memory state".to_string(),
                    );
                    true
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
            Statement::Select(sel) => {
                let table = self.db.get_table(&sel.table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{}' does not exist", sel.table_name),
                    )
                })?;
                let proj_indices = validate_projection(&table.schema, &sel.projection)?;
                let bound_pred = match &sel.predicate {
                    Some(pred) => Some(validate_predicate(&table.schema, pred)?),
                    None => None,
                };
                let order_cols = validate_order_by(&table.schema, &sel.order_by)?;

                if let Some(pred) = &bound_pred {
                    if let Some((key, has_residual)) = extract_pk_point_lookup(&table.schema, pred)
                        && table.has_primary_key_index()
                    {
                        let pk_col = &table.schema.columns
                            [table.schema.primary_key_index().unwrap_or(0)]
                        .name;
                        push_step(
                            "PrimaryKeyIndexScan",
                            format!(
                                "table='{}', index='in-memory PK hash ({})', key={}",
                                table.schema.name, pk_col, key
                            ),
                        );
                        if has_residual {
                            push_step(
                                "ResidualFilter",
                                "evaluate remaining compound WHERE predicate on matched row"
                                    .to_string(),
                            );
                        }
                    } else {
                        push_step(
                            "SeqScan",
                            format!(
                                "table='{}', rows={} (linear scan)",
                                table.schema.name,
                                table.rows.len()
                            ),
                        );
                        push_step(
                            "Filter",
                            "evaluate bound WHERE predicate with SQL three-valued NULL logic"
                                .to_string(),
                        );
                    }
                } else {
                    push_step(
                        "SeqScan",
                        format!(
                            "table='{}', rows={} (unfiltered full scan)",
                            table.schema.name,
                            table.rows.len()
                        ),
                    );
                }

                if !order_cols.is_empty() {
                    let desc: Vec<String> = order_cols
                        .iter()
                        .map(|&(idx, d)| {
                            format!(
                                "{} {}",
                                table.schema.columns[idx].name,
                                if d { "DESC" } else { "ASC" }
                            )
                        })
                        .collect();
                    push_step(
                        "Sort",
                        format!("ORDER BY {} (stable, NULLS LAST)", desc.join(", ")),
                    );
                }

                if sel.limit.is_some() || sel.offset.is_some() {
                    push_step(
                        "LimitOffset",
                        format!(
                            "limit={}, offset={}",
                            sel.limit
                                .map(|n| n.to_string())
                                .unwrap_or_else(|| "none".to_string()),
                            sel.offset.unwrap_or(0)
                        ),
                    );
                }

                let proj_names: Vec<&str> = proj_indices
                    .iter()
                    .map(|&i| table.schema.columns[i].name.as_str())
                    .collect();
                push_step("Project", format!("columns=[{}]", proj_names.join(", ")));
                table.schema.name.clone()
            }
            Statement::Insert(ins) => {
                let table = self.db.get_table(&ins.table_name).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::TableNotFound,
                        format!("Table '{}' does not exist", ins.table_name),
                    )
                })?;
                let _ = validate_and_build_insert_row(table, ins)?;
                push_step(
                    "CandidateSnapshotClone",
                    format!(
                        "clone database snapshot for INSERT into '{}'",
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
        let table = self.db.get_table(&stmt.table_name).ok_or_else(|| {
            DbError::new(
                ErrorKind::TableNotFound,
                format!("Table '{}' does not exist", stmt.table_name),
            )
        })?;

        let proj_indices = validate_projection(&table.schema, &stmt.projection)?;
        let bound_pred = match &stmt.predicate {
            Some(pred) => Some(validate_predicate(&table.schema, pred)?),
            None => None,
        };
        let order_cols = validate_order_by(&table.schema, &stmt.order_by)?;

        let columns: Vec<String> = proj_indices
            .iter()
            .map(|&i| table.schema.columns[i].name.clone())
            .collect();
        let column_types: Vec<DataType> = proj_indices
            .iter()
            .map(|&i| table.schema.columns[i].data_type)
            .collect();

        let (mut matched_rows, rows_scanned, used_pk_index): (Vec<&Row>, usize, bool) =
            if let Some(pred) = &bound_pred
                && let Some((key, has_residual)) = extract_pk_point_lookup(&table.schema, pred)
                && table.has_primary_key_index()
            {
                if let Some(row) = table.lookup_by_primary_key(&key) {
                    if !has_residual || eval_predicate(row, pred) {
                        (vec![row], 1, true)
                    } else {
                        (Vec::new(), 1, true)
                    }
                } else {
                    (Vec::new(), 0, true)
                }
            } else {
                let scanned = table.rows.len();
                let mut found = Vec::new();
                for row in &table.rows {
                    let matches = match &bound_pred {
                        Some(pred) => eval_predicate(row, pred),
                        None => true,
                    };
                    if matches {
                        found.push(row);
                    }
                }
                (found, scanned, false)
            };

        if !order_cols.is_empty() && matched_rows.len() > 1 {
            matched_rows.sort_by(|a, b| {
                for &(col_idx, desc) in &order_cols {
                    let ord = a.values[col_idx].compare_for_order(&b.values[col_idx], desc);
                    if ord != std::cmp::Ordering::Equal {
                        return ord;
                    }
                }
                std::cmp::Ordering::Equal
            });
        }

        let offset = stmt.offset.unwrap_or(0);
        let sliced_iter = matched_rows.into_iter().skip(offset);
        let limited: Vec<&Row> = match stmt.limit {
            Some(lim) => sliced_iter.take(lim).collect(),
            None => sliced_iter.collect(),
        };

        if limited.len() > MAX_RESULT_ROWS {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("SELECT result exceeds maximum limit of {MAX_RESULT_ROWS} rows"),
            ));
        }

        let out_rows: Vec<Vec<Value>> = limited
            .into_iter()
            .map(|row| {
                proj_indices
                    .iter()
                    .map(|&i| row.values[i].clone())
                    .collect()
            })
            .collect();

        if used_pk_index {
            steps.push(format!(
                "PrimaryKeyIndexScan on '{}' probed {rows_scanned} row(s) in O(1) (total {} row(s)) and projected {} row(s) (read-only; no disk write)",
                table.schema.name,
                table.rows.len(),
                out_rows.len()
            ));
        } else {
            steps.push(format!(
                "SeqScan examined {rows_scanned} row(s) in '{}' and projected {} row(s) (read-only; no disk write)",
                table.schema.name,
                out_rows.len()
            ));
        }

        Ok(QueryResult::Select {
            table: table.schema.name.clone(),
            columns,
            column_types,
            rows: out_rows,
            rows_scanned,
        })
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
