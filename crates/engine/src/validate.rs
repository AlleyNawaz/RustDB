use crate::ast::{
    ColumnDef, ColumnRef, CompareOp, CreateTableStmt, InsertStmt, Literal, OrderByItem, Predicate,
    UpdateStmt,
};
use crate::catalog::{Column, Database, Row, Table, TableSchema};
use crate::error::{DbError, ErrorKind};
use crate::parser::parse_predicate_sql;
use crate::types::{DataType, MAX_ROWS_PER_TABLE, MAX_TABLES, MAX_TEXT_BYTES, Value};
use std::collections::HashSet;

/// SQL three-valued truth table result for predicate evaluation with NULL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TriBool {
    True,
    False,
    Unknown,
}

impl TriBool {
    pub fn negate(self) -> Self {
        match self {
            Self::True => Self::False,
            Self::False => Self::True,
            Self::Unknown => Self::Unknown,
        }
    }

    pub fn and(self, other: Self) -> Self {
        match (self, other) {
            (Self::False, _) | (_, Self::False) => Self::False,
            (Self::True, Self::True) => Self::True,
            _ => Self::Unknown,
        }
    }

    pub fn or(self, other: Self) -> Self {
        match (self, other) {
            (Self::True, _) | (_, Self::True) => Self::True,
            (Self::False, Self::False) => Self::False,
            _ => Self::Unknown,
        }
    }
}

/// Multi-table column scope for resolving qualified and unqualified `ColumnRef`s.
#[derive(Debug, Clone)]
pub struct ScopedColumn {
    pub qualifier: String,
    pub table_name: String,
    pub column: Column,
}

#[derive(Debug, Clone)]
pub struct ScopedSchema {
    pub columns: Vec<ScopedColumn>,
}

impl ScopedSchema {
    pub fn single(schema: &TableSchema, alias: Option<&str>) -> Self {
        let qualifier = alias.unwrap_or(&schema.name).to_string();
        let columns = schema
            .columns
            .iter()
            .cloned()
            .map(|column| ScopedColumn {
                qualifier: qualifier.clone(),
                table_name: schema.name.clone(),
                column,
            })
            .collect();
        Self { columns }
    }

    pub fn extend_table(&mut self, schema: &TableSchema, alias: Option<&str>) {
        let qualifier = alias.unwrap_or(&schema.name).to_string();
        for col in &schema.columns {
            self.columns.push(ScopedColumn {
                qualifier: qualifier.clone(),
                table_name: schema.name.clone(),
                column: col.clone(),
            });
        }
    }

    pub fn resolve(&self, col_ref: &ColumnRef, clause: &str) -> Result<usize, DbError> {
        let mut matches = Vec::new();
        for (idx, sc) in self.columns.iter().enumerate() {
            if sc.column.name != col_ref.column {
                continue;
            }
            if let Some(tbl) = &col_ref.table {
                if sc.qualifier == *tbl {
                    matches.push(idx);
                }
            } else {
                matches.push(idx);
            }
        }
        match matches.len() {
            1 => Ok(matches[0]),
            0 => Err(DbError::new(
                ErrorKind::ColumnNotFound,
                format!("Column '{}' in {clause} does not exist", col_ref.to_sql()),
            )),
            _ => Err(DbError::new(
                ErrorKind::AmbiguousColumn,
                format!(
                    "Column '{}' in {clause} is ambiguous; qualify it with a table name or alias",
                    col_ref.to_sql()
                ),
            )),
        }
    }
}

/// Schema-resolved predicate ready for fast row evaluation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoundPredicate {
    Compare {
        col_idx: usize,
        op: CompareOp,
        value: Value,
    },
    CompareColumns {
        left_idx: usize,
        op: CompareOp,
        right_idx: usize,
    },
    IsNull {
        col_idx: usize,
        negated: bool,
    },
    Like {
        col_idx: usize,
        pattern: String,
        escape: Option<char>,
        negated: bool,
    },
    InList {
        col_idx: usize,
        values: HashSet<Value>,
        has_null: bool,
        negated: bool,
    },
    Between {
        col_idx: usize,
        low: Value,
        high: Value,
        negated: bool,
    },
    And(Box<BoundPredicate>, Box<BoundPredicate>),
    Or(Box<BoundPredicate>, Box<BoundPredicate>),
    Not(Box<BoundPredicate>),
}

pub fn column_from_def(def: &ColumnDef) -> Column {
    let nullable = !def.not_null && !def.primary_key;
    Column {
        name: def.name.clone(),
        data_type: def.data_type,
        nullable,
        primary_key: def.primary_key,
        unique: def.unique && !def.primary_key,
        default_value: def.default.clone(),
        check_sql: def.check.as_ref().map(Predicate::to_canonical_sql),
        foreign_key: def.foreign_key.clone(),
    }
}

/// Validates a CREATE TABLE AST against the current catalog and builds its `TableSchema`.
pub fn validate_create_table(
    db: &Database,
    stmt: &CreateTableStmt,
) -> Result<TableSchema, DbError> {
    if db.table_count() >= MAX_TABLES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Database cannot exceed {MAX_TABLES} tables"),
        ));
    }
    if db.get_table(&stmt.table_name).is_some() {
        return Err(DbError::new(
            ErrorKind::TableAlreadyExists,
            format!("Table '{}' already exists", stmt.table_name),
        ));
    }

    let columns: Vec<Column> = stmt.columns.iter().map(column_from_def).collect();

    let schema = TableSchema::new(stmt.table_name.clone(), columns);
    schema.validate()?;

    // Validate foreign key targets against existing catalog (or self-referencing table).
    for col in &schema.columns {
        if let Some(fk) = &col.foreign_key {
            let parent_schema = if fk.ref_table == schema.name {
                &schema
            } else {
                db.get_schema(&fk.ref_table).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::ForeignKeyViolation,
                        format!(
                            "Foreign key '{}.{}' references nonexistent table '{}'",
                            schema.name, col.name, fk.ref_table
                        ),
                    )
                })?
            };
            let parent_col_idx = parent_schema.column_index(&fk.ref_column).ok_or_else(|| {
                DbError::new(
                    ErrorKind::ForeignKeyViolation,
                    format!(
                        "Foreign key '{}.{}' references nonexistent column '{}.{}'",
                        schema.name, col.name, fk.ref_table, fk.ref_column
                    ),
                )
            })?;
            let parent_col = &parent_schema.columns[parent_col_idx];
            if !parent_col.primary_key && !parent_col.unique {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Foreign key target '{}.{}' must be PRIMARY KEY or UNIQUE",
                        fk.ref_table, fk.ref_column
                    ),
                ));
            }
            if parent_col.data_type != col.data_type {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Foreign key '{}.{}' ({}) does not match referenced column '{}.{}' ({})",
                        schema.name,
                        col.name,
                        col.data_type,
                        fk.ref_table,
                        fk.ref_column,
                        parent_col.data_type
                    ),
                ));
            }
        }
    }

    Ok(schema)
}

/// Resolves a single or multi-row INSERT statement against the target table schema and validates
/// types, defaults, required columns, limits, PK, UNIQUE, and CHECK constraints atomically.
pub fn validate_and_build_insert_rows(
    table: &Table,
    stmt: &InsertStmt,
) -> Result<Vec<Row>, DbError> {
    if stmt.rows.is_empty() {
        return Err(DbError::new(
            ErrorKind::ParseError,
            "INSERT must specify at least one row tuple",
        ));
    }
    if table.rows.len().saturating_add(stmt.rows.len()) > MAX_ROWS_PER_TABLE {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!(
                "Table '{}' would exceed maximum limit of {MAX_ROWS_PER_TABLE} rows",
                table.schema.name
            ),
        ));
    }

    let col_count = table.schema.columns.len();
    let mut built_rows = Vec::with_capacity(stmt.rows.len());

    // Pre-resolve explicit column indices once.
    let explicit_indices: Option<Vec<usize>> = match &stmt.columns {
        None => None,
        Some(cols) => {
            let mut seen_indices = HashSet::with_capacity(cols.len());
            let mut idxs = Vec::with_capacity(cols.len());
            for col_name in cols {
                let Some(idx) = table.schema.column_index(col_name) else {
                    return Err(DbError::new(
                        ErrorKind::ColumnNotFound,
                        format!(
                            "Column '{}' does not exist in table '{}'",
                            col_name, table.schema.name
                        ),
                    ));
                };
                if !seen_indices.insert(idx) {
                    return Err(DbError::new(
                        ErrorKind::DuplicateColumn,
                        format!(
                            "Column '{}' is specified more than once in INSERT",
                            col_name
                        ),
                    ));
                }
                idxs.push(idx);
            }
            Some(idxs)
        }
    };

    let pk_idx = table.schema.primary_key_index();
    let mut batch_pks: HashSet<Value> = HashSet::with_capacity(stmt.rows.len());
    let unique_cols: Vec<usize> = table
        .schema
        .columns
        .iter()
        .enumerate()
        .filter_map(|(i, c)| (c.unique && !c.primary_key).then_some(i))
        .collect();
    let mut batch_uniques: Vec<HashSet<Value>> = unique_cols
        .iter()
        .map(|_| HashSet::with_capacity(stmt.rows.len()))
        .collect();

    let mut bound_checks = Vec::new();
    for col in &table.schema.columns {
        if let Some(check_sql) = &col.check_sql {
            let pred = parse_predicate_sql(check_sql)?;
            let bound = validate_predicate(&table.schema, &pred)?;
            bound_checks.push((col.name.as_str(), check_sql.as_str(), bound));
        }
    }

    for tuple in &stmt.rows {
        let row = match &explicit_indices {
            None => {
                if tuple.len() != col_count {
                    return Err(DbError::new(
                        ErrorKind::ConstraintViolation,
                        format!(
                            "INSERT into '{}' supplied {} value(s), but table defines {} column(s)",
                            table.schema.name,
                            tuple.len(),
                            col_count
                        ),
                    ));
                }
                Row::new(tuple.iter().map(Literal::to_value).collect())
            }
            Some(idxs) => {
                if idxs.len() != tuple.len() {
                    return Err(DbError::new(
                        ErrorKind::ConstraintViolation,
                        format!(
                            "INSERT into '{}' lists {} column(s) but provides {} value(s)",
                            table.schema.name,
                            idxs.len(),
                            tuple.len()
                        ),
                    ));
                }
                let mut values = vec![Value::Null; col_count];
                let mut provided = vec![false; col_count];
                for (&idx, lit) in idxs.iter().zip(tuple.iter()) {
                    values[idx] = lit.to_value();
                    provided[idx] = true;
                }
                for (idx, col) in table.schema.columns.iter().enumerate() {
                    if !provided[idx] {
                        if let Some(default_lit) = &col.default_value {
                            values[idx] = default_lit.to_value();
                        } else if !col.nullable || col.primary_key {
                            return Err(DbError::new(
                                ErrorKind::NotNullViolation,
                                format!(
                                    "Required column '{}.{}' was omitted from INSERT",
                                    table.schema.name, col.name
                                ),
                            ));
                        }
                    }
                }
                Row::new(values)
            }
        };

        table.validate_row_shape(&row)?;

        if let Some(pidx) = pk_idx {
            let new_pk = &row.values[pidx];
            let exists_in_table = if table.has_primary_key_index() {
                table.contains_primary_key(new_pk)
            } else {
                table
                    .rows
                    .iter()
                    .any(|existing| &existing.values[pidx] == new_pk)
            };
            if exists_in_table || !batch_pks.insert(new_pk.clone()) {
                return Err(DbError::new(
                    ErrorKind::PrimaryKeyViolation,
                    format!(
                        "Duplicate PRIMARY KEY value '{}' for column '{}.{}'",
                        new_pk, table.schema.name, table.schema.columns[pidx].name
                    ),
                ));
            }
        }

        for (slot, &uidx) in unique_cols.iter().enumerate() {
            let val = &row.values[uidx];
            if !val.is_null() {
                let exists_in_table = table
                    .rows
                    .iter()
                    .any(|existing| &existing.values[uidx] == val);
                if exists_in_table || !batch_uniques[slot].insert(val.clone()) {
                    return Err(DbError::new(
                        ErrorKind::UniqueViolation,
                        format!(
                            "Duplicate UNIQUE value '{}' for column '{}.{}'",
                            val, table.schema.name, table.schema.columns[uidx].name
                        ),
                    ));
                }
            }
        }

        for (col_name, check_sql, bound) in &bound_checks {
            if eval_predicate_tri(&row, bound) == TriBool::False {
                return Err(DbError::new(
                    ErrorKind::CheckViolation,
                    format!(
                        "CHECK constraint ({check_sql}) failed for column '{}.{col_name}'",
                        table.schema.name
                    ),
                ));
            }
        }

        built_rows.push(row);
    }

    Ok(built_rows)
}

/// Resolves and type-checks a WHERE predicate against a single table schema.
pub fn validate_predicate(
    schema: &TableSchema,
    predicate: &Predicate,
) -> Result<BoundPredicate, DbError> {
    let scope = ScopedSchema::single(schema, None);
    validate_predicate_scoped(&scope, predicate, "WHERE clause")
}

/// Resolves and type-checks a predicate against a multi-table `ScopedSchema`.
pub fn validate_predicate_scoped(
    scope: &ScopedSchema,
    predicate: &Predicate,
    clause: &str,
) -> Result<BoundPredicate, DbError> {
    match predicate {
        Predicate::IsNull { column, negated } => {
            let col_idx = scope.resolve(column, clause)?;
            Ok(BoundPredicate::IsNull {
                col_idx,
                negated: *negated,
            })
        }
        Predicate::Compare {
            column,
            op,
            literal,
        } => {
            let col_idx = scope.resolve(column, clause)?;
            let col = &scope.columns[col_idx].column;
            let val = literal.to_value();

            if col.data_type == DataType::Boolean && op.is_ordering() {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Ordered comparison '{}' is not supported for BOOLEAN column '{}'",
                        op.as_str(),
                        col.name
                    ),
                ));
            }

            if let Some(val_type) = val.data_type()
                && val_type != col.data_type
            {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Type mismatch in {clause}: column '{}' is {}, cannot compare with {}",
                        col.name, col.data_type, val_type
                    ),
                ));
            }

            Ok(BoundPredicate::Compare {
                col_idx,
                op: *op,
                value: val,
            })
        }
        Predicate::CompareColumns { left, op, right } => {
            let left_idx = scope.resolve(left, clause)?;
            let right_idx = scope.resolve(right, clause)?;
            let lc = &scope.columns[left_idx].column;
            let rc = &scope.columns[right_idx].column;
            if lc.data_type != rc.data_type {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Type mismatch in {clause}: '{}' ({}) cannot be compared with '{}' ({})",
                        left.to_sql(),
                        lc.data_type,
                        right.to_sql(),
                        rc.data_type
                    ),
                ));
            }
            if lc.data_type == DataType::Boolean && op.is_ordering() {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Ordered comparison '{}' is not supported for BOOLEAN columns",
                        op.as_str()
                    ),
                ));
            }
            Ok(BoundPredicate::CompareColumns {
                left_idx,
                op: *op,
                right_idx,
            })
        }
        Predicate::Like {
            column,
            pattern,
            escape,
            negated,
        } => {
            let col_idx = scope.resolve(column, clause)?;
            let col = &scope.columns[col_idx].column;
            if col.data_type != DataType::Text {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "LIKE requires a TEXT column, but '{}' is {}",
                        col.name, col.data_type
                    ),
                ));
            }
            Ok(BoundPredicate::Like {
                col_idx,
                pattern: pattern.clone(),
                escape: *escape,
                negated: *negated,
            })
        }
        Predicate::InList {
            column,
            list,
            negated,
        } => {
            let col_idx = scope.resolve(column, clause)?;
            let col = &scope.columns[col_idx].column;
            let mut values = HashSet::with_capacity(list.len());
            let mut has_null = false;
            for lit in list {
                let val = lit.to_value();
                if let Some(vt) = val.data_type()
                    && vt != col.data_type
                {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "Type mismatch in IN list: column '{}' is {}, got {}",
                            col.name, col.data_type, vt
                        ),
                    ));
                }
                if val.is_null() {
                    has_null = true;
                } else {
                    values.insert(val);
                }
            }
            Ok(BoundPredicate::InList {
                col_idx,
                values,
                has_null,
                negated: *negated,
            })
        }
        Predicate::Between {
            column,
            low,
            high,
            negated,
        } => {
            let col_idx = scope.resolve(column, clause)?;
            let col = &scope.columns[col_idx].column;
            if col.data_type == DataType::Boolean {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!("BETWEEN is not supported for BOOLEAN column '{}'", col.name),
                ));
            }
            let low_val = low.to_value();
            let high_val = high.to_value();
            for v in [&low_val, &high_val] {
                if let Some(vt) = v.data_type()
                    && vt != col.data_type
                {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "Type mismatch in BETWEEN: column '{}' is {}, got {}",
                            col.name, col.data_type, vt
                        ),
                    ));
                }
            }
            Ok(BoundPredicate::Between {
                col_idx,
                low: low_val,
                high: high_val,
                negated: *negated,
            })
        }
        Predicate::And { left, right } => Ok(BoundPredicate::And(
            Box::new(validate_predicate_scoped(scope, left, clause)?),
            Box::new(validate_predicate_scoped(scope, right, clause)?),
        )),
        Predicate::Or { left, right } => Ok(BoundPredicate::Or(
            Box::new(validate_predicate_scoped(scope, left, clause)?),
            Box::new(validate_predicate_scoped(scope, right, clause)?),
        )),
        Predicate::Not { expr } => Ok(BoundPredicate::Not(Box::new(validate_predicate_scoped(
            scope, expr, clause,
        )?))),
    }
}

/// Resolves `ORDER BY` columns against a single table schema.
pub fn validate_order_by(
    schema: &TableSchema,
    items: &[OrderByItem],
) -> Result<Vec<(usize, bool)>, DbError> {
    let scope = ScopedSchema::single(schema, None);
    let mut resolved = Vec::with_capacity(items.len());
    for item in items {
        let idx = scope.resolve(&item.column, "ORDER BY clause")?;
        resolved.push((idx, item.descending));
    }
    Ok(resolved)
}

/// Extracts an exact non-null primary-key equality probe `(key, needs_residual_filter)`
/// when a bound predicate can safely use the table's in-memory primary-key hash index.
pub fn extract_pk_point_lookup(
    schema: &TableSchema,
    predicate: &BoundPredicate,
) -> Option<(Value, bool)> {
    let pk_idx = schema.primary_key_index()?;
    match predicate {
        BoundPredicate::Compare {
            col_idx,
            op: CompareOp::Eq,
            value,
        } if *col_idx == pk_idx && !value.is_null() => Some((value.clone(), false)),
        BoundPredicate::And(left, right) => {
            if let Some((key, _)) = extract_pk_point_lookup(schema, left) {
                Some((key, true))
            } else if let Some((key, _)) = extract_pk_point_lookup(schema, right) {
                Some((key, true))
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Validates UPDATE target columns, assignment types/nullability, and WHERE predicate before scanning.
pub fn validate_update(
    table: &Table,
    stmt: &UpdateStmt,
) -> Result<(Vec<(usize, Value)>, BoundPredicate), DbError> {
    let predicate = validate_predicate(&table.schema, &stmt.predicate)?;
    let mut seen = HashSet::with_capacity(stmt.assignments.len());
    let mut bound = Vec::with_capacity(stmt.assignments.len());

    for assign in &stmt.assignments {
        let Some(idx) = table.schema.column_index(&assign.column) else {
            return Err(DbError::new(
                ErrorKind::ColumnNotFound,
                format!(
                    "Column '{}' in UPDATE SET does not exist in table '{}'",
                    assign.column, table.schema.name
                ),
            ));
        };
        if !seen.insert(idx) {
            return Err(DbError::new(
                ErrorKind::DuplicateColumn,
                format!(
                    "Duplicate assignment to column '{}' in UPDATE SET",
                    assign.column
                ),
            ));
        }

        let col = &table.schema.columns[idx];
        let val = assign.literal.to_value();

        match &val {
            Value::Null => {
                if col.primary_key {
                    return Err(DbError::new(
                        ErrorKind::NotNullViolation,
                        format!(
                            "Cannot set PRIMARY KEY column '{}.{}' to NULL",
                            table.schema.name, col.name
                        ),
                    ));
                }
                if !col.nullable {
                    return Err(DbError::new(
                        ErrorKind::NotNullViolation,
                        format!(
                            "Cannot set NOT NULL column '{}.{}' to NULL",
                            table.schema.name, col.name
                        ),
                    ));
                }
            }
            Value::Text(s) => {
                if col.data_type != DataType::Text {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "Column '{}.{}' expects {}, got TEXT",
                            table.schema.name, col.name, col.data_type
                        ),
                    ));
                }
                if s.len() > MAX_TEXT_BYTES {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!(
                            "Assigned text for '{}.{}' exceeds limit of {MAX_TEXT_BYTES} bytes",
                            table.schema.name, col.name
                        ),
                    ));
                }
            }
            Value::Integer(_) => {
                if col.data_type != DataType::Integer {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "Column '{}.{}' expects {}, got INTEGER",
                            table.schema.name, col.name, col.data_type
                        ),
                    ));
                }
            }
            Value::Boolean(_) => {
                if col.data_type != DataType::Boolean {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "Column '{}.{}' expects {}, got BOOLEAN",
                            table.schema.name, col.name, col.data_type
                        ),
                    ));
                }
            }
        }

        bound.push((idx, val));
    }

    Ok((bound, predicate))
}

/// Evaluates two typed values with a comparison operator using SQL three-valued NULL logic.
pub fn compare_values_tri(left: &Value, op: CompareOp, right: &Value) -> TriBool {
    let matched = match (left, right) {
        (Value::Null, _) | (_, Value::Null) => return TriBool::Unknown,
        (Value::Integer(a), Value::Integer(b)) => match op {
            CompareOp::Eq => a == b,
            CompareOp::NotEq => a != b,
            CompareOp::Lt => a < b,
            CompareOp::LtEq => a <= b,
            CompareOp::Gt => a > b,
            CompareOp::GtEq => a >= b,
        },
        (Value::Text(a), Value::Text(b)) => match op {
            CompareOp::Eq => a == b,
            CompareOp::NotEq => a != b,
            CompareOp::Lt => a < b,
            CompareOp::LtEq => a <= b,
            CompareOp::Gt => a > b,
            CompareOp::GtEq => a >= b,
        },
        (Value::Boolean(a), Value::Boolean(b)) => match op {
            CompareOp::Eq => a == b,
            CompareOp::NotEq => a != b,
            CompareOp::Lt | CompareOp::LtEq | CompareOp::Gt | CompareOp::GtEq => false,
        },
        _ => false,
    };
    if matched {
        TriBool::True
    } else {
        TriBool::False
    }
}

/// Linear-time / polynomial-bounded SQL LIKE matcher (`%` = 0+ chars, `_` = 1 char, optional ESCAPE).
pub fn sql_like_match(text: &str, pattern: &str, escape: Option<char>) -> bool {
    #[derive(Clone, Copy)]
    enum Pat {
        AnySeq,
        AnyOne,
        Literal(char),
    }
    let mut pats = Vec::new();
    let mut chars = pattern.chars();
    while let Some(c) = chars.next() {
        if escape == Some(c) {
            if let Some(next_c) = chars.next() {
                pats.push(Pat::Literal(next_c));
            } else {
                pats.push(Pat::Literal(c));
            }
        } else if c == '%' {
            if !matches!(pats.last(), Some(Pat::AnySeq)) {
                pats.push(Pat::AnySeq);
            }
        } else if c == '_' {
            pats.push(Pat::AnyOne);
        } else {
            pats.push(Pat::Literal(c));
        }
    }

    let t: Vec<char> = text.chars().collect();
    let mut ti = 0usize;
    let mut pi = 0usize;
    let mut star_pi: Option<usize> = None;
    let mut star_ti = 0usize;

    while ti < t.len() {
        if pi < pats.len() {
            match pats[pi] {
                Pat::Literal(ch) if ch == t[ti] => {
                    ti += 1;
                    pi += 1;
                    continue;
                }
                Pat::AnyOne => {
                    ti += 1;
                    pi += 1;
                    continue;
                }
                Pat::AnySeq => {
                    star_pi = Some(pi);
                    pi += 1;
                    star_ti = ti;
                    continue;
                }
                _ => {}
            }
        }
        if let Some(sp) = star_pi {
            star_ti += 1;
            ti = star_ti;
            pi = sp + 1;
        } else {
            return false;
        }
    }
    while pi < pats.len() && matches!(pats[pi], Pat::AnySeq) {
        pi += 1;
    }
    pi == pats.len()
}

/// Evaluates a schema-bound predicate against a row using SQL three-valued logic.
pub fn eval_predicate_tri(row: &Row, predicate: &BoundPredicate) -> TriBool {
    match predicate {
        BoundPredicate::IsNull { col_idx, negated } => {
            let is_null = row.values[*col_idx].is_null();
            if if *negated { !is_null } else { is_null } {
                TriBool::True
            } else {
                TriBool::False
            }
        }
        BoundPredicate::Compare { col_idx, op, value } => {
            compare_values_tri(&row.values[*col_idx], *op, value)
        }
        BoundPredicate::CompareColumns {
            left_idx,
            op,
            right_idx,
        } => compare_values_tri(&row.values[*left_idx], *op, &row.values[*right_idx]),
        BoundPredicate::Like {
            col_idx,
            pattern,
            escape,
            negated,
        } => match &row.values[*col_idx] {
            Value::Null => TriBool::Unknown,
            Value::Text(s) => {
                let matched = sql_like_match(s, pattern, *escape);
                let out = if *negated { !matched } else { matched };
                if out { TriBool::True } else { TriBool::False }
            }
            _ => TriBool::False,
        },
        BoundPredicate::InList {
            col_idx,
            values,
            has_null,
            negated,
        } => {
            let cell = &row.values[*col_idx];
            if cell.is_null() {
                return TriBool::Unknown;
            }
            if values.contains(cell) {
                return if *negated {
                    TriBool::False
                } else {
                    TriBool::True
                };
            }
            if *has_null {
                TriBool::Unknown
            } else if *negated {
                TriBool::True
            } else {
                TriBool::False
            }
        }
        BoundPredicate::Between {
            col_idx,
            low,
            high,
            negated,
        } => {
            let cell = &row.values[*col_idx];
            let ge_low = compare_values_tri(cell, CompareOp::GtEq, low);
            let le_high = compare_values_tri(cell, CompareOp::LtEq, high);
            let within = ge_low.and(le_high);
            if *negated { within.negate() } else { within }
        }
        BoundPredicate::And(left, right) => {
            eval_predicate_tri(row, left).and(eval_predicate_tri(row, right))
        }
        BoundPredicate::Or(left, right) => {
            eval_predicate_tri(row, left).or(eval_predicate_tri(row, right))
        }
        BoundPredicate::Not(inner) => eval_predicate_tri(row, inner).negate(),
    }
}

/// Evaluates a schema-bound predicate against a row; returns true only for SQL TRUE (not UNKNOWN).
pub fn eval_predicate(row: &Row, predicate: &BoundPredicate) -> bool {
    eval_predicate_tri(row, predicate) == TriBool::True
}
