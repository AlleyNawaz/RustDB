use crate::ast::{
    ColumnDef, CompareOp, CreateTableStmt, InsertStmt, Literal, OrderByItem, Predicate, Projection,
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

/// Schema-resolved predicate ready for fast row evaluation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoundPredicate {
    Compare {
        col_idx: usize,
        op: CompareOp,
        value: Value,
    },
    IsNull {
        col_idx: usize,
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

/// Resolves an INSERT statement against the target table schema and validates types,
/// required columns, limits, and primary-key uniqueness.
pub fn validate_and_build_insert_row(table: &Table, stmt: &InsertStmt) -> Result<Row, DbError> {
    if table.rows.len() >= MAX_ROWS_PER_TABLE {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!(
                "Table '{}' has reached the maximum limit of {MAX_ROWS_PER_TABLE} rows",
                table.schema.name
            ),
        ));
    }

    let col_count = table.schema.columns.len();
    let row = match &stmt.columns {
        None => {
            if stmt.values.len() != col_count {
                return Err(DbError::new(
                    ErrorKind::ConstraintViolation,
                    format!(
                        "INSERT into '{}' supplied {} value(s), but table defines {} column(s)",
                        table.schema.name,
                        stmt.values.len(),
                        col_count
                    ),
                ));
            }
            let values = stmt.values.iter().map(Literal::to_value).collect();
            Row::new(values)
        }
        Some(cols) => {
            if cols.len() != stmt.values.len() {
                return Err(DbError::new(
                    ErrorKind::ConstraintViolation,
                    format!(
                        "INSERT into '{}' lists {} column(s) but provides {} value(s)",
                        table.schema.name,
                        cols.len(),
                        stmt.values.len()
                    ),
                ));
            }

            let mut values = vec![Value::Null; col_count];
            let mut seen_indices = HashSet::with_capacity(cols.len());

            for (col_name, lit) in cols.iter().zip(stmt.values.iter()) {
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
                values[idx] = lit.to_value();
            }

            // Apply DEFAULT values for omitted columns, then report omitted required columns.
            for (idx, col) in table.schema.columns.iter().enumerate() {
                if !seen_indices.contains(&idx) {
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

    if let Some(pk_idx) = table.schema.primary_key_index() {
        let new_pk = &row.values[pk_idx];
        let exists = if table.has_primary_key_index() {
            table.contains_primary_key(new_pk)
        } else {
            table
                .rows
                .iter()
                .any(|existing| &existing.values[pk_idx] == new_pk)
        };
        if exists {
            return Err(DbError::new(
                ErrorKind::PrimaryKeyViolation,
                format!(
                    "Duplicate PRIMARY KEY value '{}' for column '{}.{}'",
                    new_pk, table.schema.name, table.schema.columns[pk_idx].name
                ),
            ));
        }
    }

    // Enforce UNIQUE column constraints (multiple NULLs allowed).
    for (idx, col) in table.schema.columns.iter().enumerate() {
        if col.unique && !col.primary_key {
            let val = &row.values[idx];
            if !val.is_null()
                && table
                    .rows
                    .iter()
                    .any(|existing| &existing.values[idx] == val)
            {
                return Err(DbError::new(
                    ErrorKind::UniqueViolation,
                    format!(
                        "Duplicate UNIQUE value '{}' for column '{}.{}'",
                        val, table.schema.name, col.name
                    ),
                ));
            }
        }
    }

    // Enforce CHECK constraints on the candidate row.
    for col in &table.schema.columns {
        if let Some(check_sql) = &col.check_sql {
            let pred = parse_predicate_sql(check_sql)?;
            let bound = validate_predicate(&table.schema, &pred)?;
            if eval_predicate_tri(&row, &bound) == TriBool::False {
                return Err(DbError::new(
                    ErrorKind::CheckViolation,
                    format!(
                        "CHECK constraint ({check_sql}) failed for column '{}.{}'",
                        table.schema.name, col.name
                    ),
                ));
            }
        }
    }

    Ok(row)
}

/// Resolves SELECT projection column indices before scanning rows.
pub fn validate_projection(
    schema: &TableSchema,
    projection: &Projection,
) -> Result<Vec<usize>, DbError> {
    match projection {
        Projection::All => Ok((0..schema.columns.len()).collect()),
        Projection::Columns(names) => {
            let mut indices = Vec::with_capacity(names.len());
            for name in names {
                let Some(idx) = schema.column_index(name) else {
                    return Err(DbError::new(
                        ErrorKind::ColumnNotFound,
                        format!(
                            "Column '{}' does not exist in table '{}'",
                            name, schema.name
                        ),
                    ));
                };
                indices.push(idx);
            }
            Ok(indices)
        }
    }
}

/// Resolves and type-checks a WHERE predicate before scanning any rows.
pub fn validate_predicate(
    schema: &TableSchema,
    predicate: &Predicate,
) -> Result<BoundPredicate, DbError> {
    match predicate {
        Predicate::IsNull { column, negated } => {
            let Some(col_idx) = schema.column_index(column) else {
                return Err(DbError::new(
                    ErrorKind::ColumnNotFound,
                    format!(
                        "Column '{}' in WHERE clause does not exist in table '{}'",
                        column, schema.name
                    ),
                ));
            };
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
            let Some(col_idx) = schema.column_index(column) else {
                return Err(DbError::new(
                    ErrorKind::ColumnNotFound,
                    format!(
                        "Column '{}' in WHERE clause does not exist in table '{}'",
                        column, schema.name
                    ),
                ));
            };
            let col = &schema.columns[col_idx];
            let val = literal.to_value();

            if col.data_type == DataType::Boolean && op.is_ordering() {
                return Err(DbError::new(
                    ErrorKind::TypeMismatch,
                    format!(
                        "Ordered comparison '{}' is not supported for BOOLEAN column '{}.{}'",
                        op.as_str(),
                        schema.name,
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
                        "Type mismatch in WHERE clause: column '{}.{}' is {}, cannot compare with {}",
                        schema.name, col.name, col.data_type, val_type
                    ),
                ));
            }

            Ok(BoundPredicate::Compare {
                col_idx,
                op: *op,
                value: val,
            })
        }
        Predicate::And { left, right } => Ok(BoundPredicate::And(
            Box::new(validate_predicate(schema, left)?),
            Box::new(validate_predicate(schema, right)?),
        )),
        Predicate::Or { left, right } => Ok(BoundPredicate::Or(
            Box::new(validate_predicate(schema, left)?),
            Box::new(validate_predicate(schema, right)?),
        )),
        Predicate::Not { expr } => Ok(BoundPredicate::Not(Box::new(validate_predicate(
            schema, expr,
        )?))),
    }
}

/// Resolves `ORDER BY` columns against the table schema.
pub fn validate_order_by(
    schema: &TableSchema,
    items: &[OrderByItem],
) -> Result<Vec<(usize, bool)>, DbError> {
    let mut resolved = Vec::with_capacity(items.len());
    for item in items {
        let Some(idx) = schema.column_index(&item.column) else {
            return Err(DbError::new(
                ErrorKind::ColumnNotFound,
                format!(
                    "Column '{}' in ORDER BY clause does not exist in table '{}'",
                    item.column, schema.name
                ),
            ));
        };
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
            let cell = &row.values[*col_idx];
            let matched = match (cell, value) {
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
