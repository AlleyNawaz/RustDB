use crate::ast::{ForeignKeySpec, Literal};
use crate::error::{DbError, ErrorKind};
use crate::parser::parse_predicate_sql;
use crate::types::{
    DataType, MAX_COLUMNS_PER_TABLE, MAX_INDEXES, MAX_KV_ENTRIES, MAX_ROWS_PER_TABLE, MAX_TABLES,
    MAX_TEXT_BYTES, OrdValue, Value, canonicalize_identifier,
};
use crate::validate::{TriBool, eval_predicate_tri, validate_predicate};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Bound;

/// Metadata for a secondary ordered B-Tree index on a single column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IndexDef {
    pub name: String,
    pub table_name: String,
    pub column_name: String,
    pub unique: bool,
}

/// Entry stored in the bounded Redis-inspired Key-Value store (`expires_at_ms == 0` means no expiry).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KvEntry {
    pub value: String,
    pub expires_at_ms: i64,
}

/// Definition of a single column within a table schema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Column {
    pub name: String,
    pub data_type: DataType,
    pub nullable: bool,
    pub primary_key: bool,
    #[serde(default)]
    pub unique: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<Literal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check_sql: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub foreign_key: Option<ForeignKeySpec>,
}

impl Column {
    pub fn new(
        name: impl Into<String>,
        data_type: DataType,
        nullable: bool,
        primary_key: bool,
    ) -> Self {
        Self {
            name: name.into(),
            data_type,
            nullable: if primary_key { false } else { nullable },
            primary_key,
            unique: false,
            default_value: None,
            check_sql: None,
            foreign_key: None,
        }
    }

    pub fn has_v2_features(&self) -> bool {
        self.unique
            || self.default_value.is_some()
            || self.check_sql.is_some()
            || self.foreign_key.is_some()
    }

    pub fn validate_default(&self, table_name: &str) -> Result<(), DbError> {
        let Some(lit) = &self.default_value else {
            return Ok(());
        };
        let val = lit.to_value();
        match &val {
            Value::Null => {
                if !self.nullable || self.primary_key {
                    return Err(DbError::new(
                        ErrorKind::NotNullViolation,
                        format!(
                            "DEFAULT NULL is invalid on NOT NULL column '{table_name}.{}'",
                            self.name
                        ),
                    ));
                }
            }
            Value::Text(s) => {
                if self.data_type != DataType::Text {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "DEFAULT value for '{table_name}.{}' expects {}, got TEXT",
                            self.name, self.data_type
                        ),
                    ));
                }
                if s.len() > MAX_TEXT_BYTES {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!(
                            "DEFAULT text for '{table_name}.{}' exceeds limit of {MAX_TEXT_BYTES} bytes",
                            self.name
                        ),
                    ));
                }
            }
            Value::Integer(_) => {
                if self.data_type != DataType::Integer {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "DEFAULT value for '{table_name}.{}' expects {}, got INTEGER",
                            self.name, self.data_type
                        ),
                    ));
                }
            }
            Value::Boolean(_) => {
                if self.data_type != DataType::Boolean {
                    return Err(DbError::new(
                        ErrorKind::TypeMismatch,
                        format!(
                            "DEFAULT value for '{table_name}.{}' expects {}, got BOOLEAN",
                            self.name, self.data_type
                        ),
                    ));
                }
            }
        }
        Ok(())
    }
}

/// Ordered table metadata stored in the database catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TableSchema {
    pub name: String,
    pub columns: Vec<Column>,
}

impl TableSchema {
    pub fn new(name: impl Into<String>, columns: Vec<Column>) -> Self {
        Self {
            name: name.into(),
            columns,
        }
    }

    pub fn column_index(&self, canonical_name: &str) -> Option<usize> {
        self.columns.iter().position(|c| c.name == canonical_name)
    }

    pub fn primary_key_index(&self) -> Option<usize> {
        self.columns.iter().position(|c| c.primary_key)
    }

    /// Validates canonical naming, column uniqueness, single-column PK invariant, and bounds.
    pub fn validate(&self) -> Result<(), DbError> {
        let canonical_table = canonicalize_identifier(&self.name)?;
        if canonical_table != self.name {
            return Err(DbError::new(
                ErrorKind::InvalidSchema,
                format!("Table name '{}' must be canonical lowercase", self.name),
            ));
        }

        if self.columns.is_empty() {
            return Err(DbError::new(
                ErrorKind::InvalidSchema,
                format!("Table '{}' must define at least one column", self.name),
            ));
        }
        if self.columns.len() > MAX_COLUMNS_PER_TABLE {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!(
                    "Table '{}' exceeds maximum of {MAX_COLUMNS_PER_TABLE} columns",
                    self.name
                ),
            ));
        }

        let mut seen = HashSet::with_capacity(self.columns.len());
        let mut pk_count = 0usize;

        for col in &self.columns {
            let canonical_col = canonicalize_identifier(&col.name)?;
            if canonical_col != col.name {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!("Column name '{}' must be canonical lowercase", col.name),
                ));
            }
            if !seen.insert(col.name.as_str()) {
                return Err(DbError::new(
                    ErrorKind::DuplicateColumn,
                    format!("Duplicate column '{}' in table '{}'", col.name, self.name),
                ));
            }
            if col.primary_key {
                if col.nullable {
                    return Err(DbError::new(
                        ErrorKind::InvalidSchema,
                        format!(
                            "Primary key column '{}' in table '{}' cannot be nullable",
                            col.name, self.name
                        ),
                    ));
                }
                pk_count += 1;
                if pk_count > 1 {
                    return Err(DbError::new(
                        ErrorKind::InvalidSchema,
                        format!(
                            "Table '{}' cannot define more than one PRIMARY KEY column",
                            self.name
                        ),
                    ));
                }
            }
            col.validate_default(&self.name)?;
        }

        // Validate CHECK predicates against the complete schema.
        for col in &self.columns {
            if let Some(check_sql) = &col.check_sql {
                let pred = parse_predicate_sql(check_sql)?;
                let _ = validate_predicate(self, &pred)?;
            }
        }

        Ok(())
    }
}

/// Ordered sequence of typed values matching a table's columns.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub values: Vec<Value>,
}

impl Row {
    pub fn new(values: Vec<Value>) -> Self {
        Self { values }
    }
}

/// In-memory table holding its schema, rows in deterministic insertion order,
/// and an optional in-memory hash index over the primary-key column (rebuilt on load).
#[derive(Debug, Clone)]
pub struct Table {
    pub schema: TableSchema,
    pub rows: Vec<Row>,
    pk_index: HashMap<Value, usize>,
    secondary_indexes: BTreeMap<String, BTreeMap<OrdValue, Vec<usize>>>,
}

impl PartialEq for Table {
    fn eq(&self, other: &Self) -> bool {
        self.schema == other.schema && self.rows == other.rows
    }
}

impl Eq for Table {}

impl Table {
    pub fn new(schema: TableSchema) -> Self {
        Self {
            schema,
            rows: Vec::new(),
            pk_index: HashMap::new(),
            secondary_indexes: BTreeMap::new(),
        }
    }

    pub fn from_parts(schema: TableSchema, rows: Vec<Row>) -> Self {
        let mut table = Self {
            schema,
            rows,
            pk_index: HashMap::new(),
            secondary_indexes: BTreeMap::new(),
        };
        table.rebuild_pk_index();
        table
    }

    /// Rebuilds all ordered B-Tree secondary indexes on this table from `defs`.
    pub fn rebuild_secondary_indexes(&mut self, defs: &[&IndexDef]) -> Result<(), DbError> {
        self.secondary_indexes.clear();
        for def in defs {
            let Some(col_idx) = self.schema.column_index(&def.column_name) else {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Index '{}' references missing column '{}.{}'",
                        def.name, self.schema.name, def.column_name
                    ),
                ));
            };
            let mut btree: BTreeMap<OrdValue, Vec<usize>> = BTreeMap::new();
            for (row_idx, row) in self.rows.iter().enumerate() {
                let val = &row.values[col_idx];
                if val.is_null() {
                    continue;
                }
                let slot = btree.entry(OrdValue(val.clone())).or_default();
                if def.unique && !slot.is_empty() {
                    return Err(DbError::new(
                        ErrorKind::UniqueViolation,
                        format!(
                            "Duplicate key '{}' violates UNIQUE INDEX '{}' on '{}.{}'",
                            val, def.name, self.schema.name, def.column_name
                        ),
                    ));
                }
                slot.push(row_idx);
            }
            self.secondary_indexes.insert(def.name.clone(), btree);
        }
        Ok(())
    }

    /// Point lookup via a named ordered secondary B-Tree index in O(log N + K).
    pub fn lookup_by_secondary_index(&self, index_name: &str, key: &Value) -> Option<Vec<&Row>> {
        if key.is_null() {
            return Some(Vec::new());
        }
        let btree = self.secondary_indexes.get(index_name)?;
        let Some(indices) = btree.get(&OrdValue(key.clone())) else {
            return Some(Vec::new());
        };
        Some(indices.iter().filter_map(|&i| self.rows.get(i)).collect())
    }

    /// Range lookup via a named ordered secondary B-Tree index in O(log N + K).
    pub fn range_by_secondary_index(
        &self,
        index_name: &str,
        lower: Bound<OrdValue>,
        upper: Bound<OrdValue>,
    ) -> Option<Vec<&Row>> {
        let btree = self.secondary_indexes.get(index_name)?;
        let mut out = Vec::new();
        for (_k, indices) in btree.range((lower, upper)) {
            for &i in indices {
                if let Some(row) = self.rows.get(i) {
                    out.push(row);
                }
            }
        }
        Some(out)
    }

    /// Rebuilds the in-memory primary-key lookup hash index from `self.rows`.
    /// Note: this index lives in memory only and is rebuilt deterministically when opening a `.rdb` file.
    pub fn rebuild_pk_index(&mut self) {
        self.pk_index.clear();
        let Some(pk_idx) = self.schema.primary_key_index() else {
            return;
        };
        self.pk_index.reserve(self.rows.len());
        for (row_idx, row) in self.rows.iter().enumerate() {
            if let Some(key) = row.values.get(pk_idx) {
                self.pk_index.insert(key.clone(), row_idx);
            }
        }
    }

    pub fn has_primary_key_index(&self) -> bool {
        self.schema.primary_key_index().is_some()
    }

    pub fn contains_primary_key(&self, key: &Value) -> bool {
        self.pk_index.contains_key(key)
    }

    /// O(1) in-memory primary-key point lookup. Returns `None` if no PK exists or key is absent.
    pub fn lookup_by_primary_key(&self, key: &Value) -> Option<&Row> {
        let &row_idx = self.pk_index.get(key)?;
        self.rows.get(row_idx)
    }

    /// Appends a pre-validated row and maintains the in-memory primary-key index in O(1).
    pub fn push_validated_row(&mut self, row: Row) {
        let row_idx = self.rows.len();
        if let Some(pk_idx) = self.schema.primary_key_index()
            && let Some(key) = row.values.get(pk_idx)
        {
            self.pk_index.insert(key.clone(), row_idx);
        }
        self.rows.push(row);
    }

    /// Validates a single row against this table's column count, types, text limits, and NOT NULL rules.
    pub fn validate_row_shape(&self, row: &Row) -> Result<(), DbError> {
        if row.values.len() != self.schema.columns.len() {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "Row value count ({}) does not match column count ({}) for table '{}'",
                    row.values.len(),
                    self.schema.columns.len(),
                    self.schema.name
                ),
            ));
        }

        for (col, val) in self.schema.columns.iter().zip(row.values.iter()) {
            match val {
                Value::Null => {
                    if col.primary_key {
                        return Err(DbError::new(
                            ErrorKind::NotNullViolation,
                            format!(
                                "Primary key column '{}.{}' cannot be NULL",
                                self.schema.name, col.name
                            ),
                        ));
                    }
                    if !col.nullable {
                        return Err(DbError::new(
                            ErrorKind::NotNullViolation,
                            format!(
                                "Column '{}.{}' has NOT NULL constraint and cannot be NULL",
                                self.schema.name, col.name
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
                                self.schema.name, col.name, col.data_type
                            ),
                        ));
                    }
                    if s.as_bytes().contains(&0) {
                        return Err(DbError::new(
                            ErrorKind::ConstraintViolation,
                            format!(
                                "Value for '{}.{}' cannot contain NUL bytes",
                                self.schema.name, col.name
                            ),
                        ));
                    }
                    if s.len() > MAX_TEXT_BYTES {
                        return Err(DbError::new(
                            ErrorKind::LimitExceeded,
                            format!(
                                "Value for '{}.{}' exceeds maximum text length of {MAX_TEXT_BYTES} bytes",
                                self.schema.name, col.name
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
                                self.schema.name, col.name, col.data_type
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
                                self.schema.name, col.name, col.data_type
                            ),
                        ));
                    }
                }
            }
        }
        Ok(())
    }

    /// Validates schema, row limits, every row's shape/types/nullability, PK, UNIQUE, and CHECK rules.
    pub fn validate_all_rows(&self) -> Result<(), DbError> {
        self.schema.validate()?;
        if self.rows.len() > MAX_ROWS_PER_TABLE {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!(
                    "Table '{}' exceeds maximum of {MAX_ROWS_PER_TABLE} rows",
                    self.schema.name
                ),
            ));
        }

        let pk_idx = self.schema.primary_key_index();
        let mut seen_pks: HashSet<&Value> = HashSet::with_capacity(self.rows.len());

        let unique_cols: Vec<usize> = self
            .schema
            .columns
            .iter()
            .enumerate()
            .filter_map(|(i, c)| (c.unique && !c.primary_key).then_some(i))
            .collect();
        let mut seen_uniques: Vec<HashSet<&Value>> = unique_cols
            .iter()
            .map(|_| HashSet::with_capacity(self.rows.len()))
            .collect();

        let mut bound_checks = Vec::new();
        for col in &self.schema.columns {
            if let Some(check_sql) = &col.check_sql {
                let pred = parse_predicate_sql(check_sql)?;
                let bound = validate_predicate(&self.schema, &pred)?;
                bound_checks.push((col.name.as_str(), check_sql.as_str(), bound));
            }
        }

        for row in &self.rows {
            self.validate_row_shape(row)?;
            if let Some(idx) = pk_idx {
                let pk_val = &row.values[idx];
                if !seen_pks.insert(pk_val) {
                    return Err(DbError::new(
                        ErrorKind::PrimaryKeyViolation,
                        format!(
                            "Duplicate PRIMARY KEY value '{}' in table '{}'",
                            pk_val, self.schema.name
                        ),
                    ));
                }
            }
            for (u_slot, &col_idx) in unique_cols.iter().enumerate() {
                let val = &row.values[col_idx];
                if !val.is_null() && !seen_uniques[u_slot].insert(val) {
                    return Err(DbError::new(
                        ErrorKind::UniqueViolation,
                        format!(
                            "Duplicate UNIQUE value '{}' for column '{}.{}'",
                            val, self.schema.name, self.schema.columns[col_idx].name
                        ),
                    ));
                }
            }
            for (col_name, check_sql, bound) in &bound_checks {
                if eval_predicate_tri(row, bound) == TriBool::False {
                    return Err(DbError::new(
                        ErrorKind::CheckViolation,
                        format!(
                            "CHECK constraint ({check_sql}) failed for column '{}.{col_name}'",
                            self.schema.name
                        ),
                    ));
                }
            }
        }
        Ok(())
    }
}

/// Complete database catalog, tables, secondary indexes, and bounded KV store.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Database {
    tables: BTreeMap<String, Table>,
    indexes: BTreeMap<String, IndexDef>,
    kv: BTreeMap<String, KvEntry>,
}

impl Database {
    pub fn new() -> Self {
        Self {
            tables: BTreeMap::new(),
            indexes: BTreeMap::new(),
            kv: BTreeMap::new(),
        }
    }

    pub fn indexes(&self) -> impl Iterator<Item = &IndexDef> {
        self.indexes.values()
    }

    pub fn index_count(&self) -> usize {
        self.indexes.len()
    }

    pub fn get_index(&self, name: &str) -> Option<&IndexDef> {
        self.indexes.get(name)
    }

    pub fn table_indexes(&self, table_name: &str) -> Vec<&IndexDef> {
        self.indexes
            .values()
            .filter(|i| i.table_name == table_name)
            .collect()
    }

    pub fn find_index_on(&self, table_name: &str, column_name: &str) -> Option<&IndexDef> {
        self.indexes
            .values()
            .find(|i| i.table_name == table_name && i.column_name == column_name)
    }

    pub fn add_index(&mut self, def: IndexDef) -> Result<(), DbError> {
        if self.indexes.len() >= MAX_INDEXES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("Database cannot exceed {MAX_INDEXES} secondary indexes"),
            ));
        }
        let canonical = canonicalize_identifier(&def.name)?;
        if canonical != def.name {
            return Err(DbError::new(
                ErrorKind::InvalidSchema,
                format!("Index name '{}' must be canonical lowercase", def.name),
            ));
        }
        if self.indexes.contains_key(&def.name) {
            return Err(DbError::new(
                ErrorKind::IndexAlreadyExists,
                format!("Index '{}' already exists", def.name),
            ));
        }
        let table = self.tables.get(&def.table_name).ok_or_else(|| {
            DbError::new(
                ErrorKind::TableNotFound,
                format!("Table '{}' does not exist", def.table_name),
            )
        })?;
        if table.schema.column_index(&def.column_name).is_none() {
            return Err(DbError::new(
                ErrorKind::ColumnNotFound,
                format!(
                    "Column '{}' does not exist in table '{}'",
                    def.column_name, def.table_name
                ),
            ));
        }
        let table_name = def.table_name.clone();
        self.indexes.insert(def.name.clone(), def);
        self.rebuild_table_secondary_indexes(&table_name)
    }

    pub fn remove_index(&mut self, name: &str) -> Option<IndexDef> {
        let removed = self.indexes.remove(name)?;
        let _ = self.rebuild_table_secondary_indexes(&removed.table_name);
        Some(removed)
    }

    pub fn rebuild_table_secondary_indexes(&mut self, table_name: &str) -> Result<(), DbError> {
        let defs: Vec<IndexDef> = self
            .indexes
            .values()
            .filter(|i| i.table_name == table_name)
            .cloned()
            .collect();
        let refs: Vec<&IndexDef> = defs.iter().collect();
        if let Some(table) = self.tables.get_mut(table_name) {
            table.rebuild_secondary_indexes(&refs)?;
        }
        Ok(())
    }

    pub fn rebuild_all_secondary_indexes(&mut self) -> Result<(), DbError> {
        let names: Vec<String> = self.tables.keys().cloned().collect();
        for name in names {
            self.rebuild_table_secondary_indexes(&name)?;
        }
        Ok(())
    }

    pub fn kv_entries(&self) -> impl Iterator<Item = (&String, &KvEntry)> {
        self.kv.iter()
    }

    pub fn kv_len(&self) -> usize {
        self.kv.len()
    }

    pub fn kv_set(
        &mut self,
        key: String,
        value: String,
        expires_at_ms: i64,
    ) -> Result<(), DbError> {
        if expires_at_ms < 0 {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                "KV expiration timestamp cannot be negative",
            ));
        }
        if key.is_empty() || key.len() > MAX_TEXT_BYTES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("KV key length must be 1..={MAX_TEXT_BYTES} bytes"),
            ));
        }
        if key.as_bytes().contains(&0) || value.as_bytes().contains(&0) {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                "KV key and value cannot contain NUL bytes",
            ));
        }
        if value.len() > MAX_TEXT_BYTES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("KV value length exceeds limit of {MAX_TEXT_BYTES} bytes"),
            ));
        }
        if !self.kv.contains_key(&key) && self.kv.len() >= MAX_KV_ENTRIES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("KV store cannot exceed {MAX_KV_ENTRIES} entries"),
            ));
        }
        self.kv.insert(
            key,
            KvEntry {
                value,
                expires_at_ms,
            },
        );
        Ok(())
    }

    pub fn kv_get(&self, key: &str, now_ms: i64) -> Option<&KvEntry> {
        let entry = self.kv.get(key)?;
        if entry.expires_at_ms > 0 && now_ms >= entry.expires_at_ms {
            None
        } else {
            Some(entry)
        }
    }

    pub fn kv_del(&mut self, key: &str) -> bool {
        self.kv.remove(key).is_some()
    }

    pub fn kv_purge_expired(&mut self, now_ms: i64) {
        self.kv
            .retain(|_, v| v.expires_at_ms <= 0 || now_ms < v.expires_at_ms);
    }

    pub fn table_count(&self) -> usize {
        self.tables.len()
    }

    pub fn table_names(&self) -> Vec<String> {
        self.tables.keys().cloned().collect()
    }

    pub fn get_table(&self, canonical_name: &str) -> Option<&Table> {
        self.tables.get(canonical_name)
    }

    pub fn get_table_mut(&mut self, canonical_name: &str) -> Option<&mut Table> {
        self.tables.get_mut(canonical_name)
    }

    pub fn get_schema(&self, canonical_name: &str) -> Option<&TableSchema> {
        self.tables.get(canonical_name).map(|t| &t.schema)
    }

    pub fn tables(&self) -> impl Iterator<Item = &Table> {
        self.tables.values()
    }

    pub fn tables_mut(&mut self) -> impl Iterator<Item = &mut Table> {
        self.tables.values_mut()
    }

    pub fn has_v2_features(&self) -> bool {
        !self.indexes.is_empty()
            || !self.kv.is_empty()
            || self
                .tables
                .values()
                .any(|t| t.schema.columns.iter().any(Column::has_v2_features))
    }

    pub fn remove_table(&mut self, canonical_name: &str) -> Option<Table> {
        let removed = self.tables.remove(canonical_name)?;
        self.indexes
            .retain(|_, idx| idx.table_name != canonical_name);
        Some(removed)
    }

    pub fn rename_table(&mut self, old_name: &str, new_name: &str) -> Result<(), DbError> {
        if self.tables.contains_key(new_name) {
            return Err(DbError::new(
                ErrorKind::TableAlreadyExists,
                format!("Table '{new_name}' already exists"),
            ));
        }
        let mut table = self.tables.remove(old_name).ok_or_else(|| {
            DbError::new(
                ErrorKind::TableNotFound,
                format!("Table '{old_name}' does not exist"),
            )
        })?;
        table.schema.name = new_name.to_string();
        self.tables.insert(new_name.to_string(), table);

        // Update any foreign keys and secondary indexes referencing old_name -> new_name.
        for tbl in self.tables.values_mut() {
            for col in &mut tbl.schema.columns {
                if let Some(fk) = &mut col.foreign_key
                    && fk.ref_table == old_name
                {
                    fk.ref_table = new_name.to_string();
                }
            }
        }
        for idx in self.indexes.values_mut() {
            if idx.table_name == old_name {
                idx.table_name = new_name.to_string();
            }
        }
        Ok(())
    }

    pub fn rename_column_in_indexes(&mut self, table_name: &str, old_col: &str, new_col: &str) {
        for idx in self.indexes.values_mut() {
            if idx.table_name == table_name && idx.column_name == old_col {
                idx.column_name = new_col.to_string();
            }
        }
    }

    pub fn drop_indexes_for_column(&mut self, table_name: &str, col_name: &str) {
        self.indexes
            .retain(|_, idx| !(idx.table_name == table_name && idx.column_name == col_name));
    }

    pub fn add_table(&mut self, table: Table) -> Result<(), DbError> {
        if self.tables.len() >= MAX_TABLES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("Database cannot exceed {MAX_TABLES} tables"),
            ));
        }
        if self.tables.contains_key(&table.schema.name) {
            return Err(DbError::new(
                ErrorKind::TableAlreadyExists,
                format!("Table '{}' already exists", table.schema.name),
            ));
        }
        table.validate_all_rows()?;
        let mut indexed = table;
        indexed.rebuild_pk_index();
        self.tables.insert(indexed.schema.name.clone(), indexed);
        Ok(())
    }

    pub fn validate_foreign_keys(&self) -> Result<(), DbError> {
        for table in self.tables.values() {
            for (col_idx, col) in table.schema.columns.iter().enumerate() {
                let Some(fk) = &col.foreign_key else {
                    continue;
                };
                let parent = self.tables.get(&fk.ref_table).ok_or_else(|| {
                    DbError::new(
                        ErrorKind::ForeignKeyViolation,
                        format!(
                            "Foreign key '{}.{}' references missing table '{}'",
                            table.schema.name, col.name, fk.ref_table
                        ),
                    )
                })?;
                let parent_col_idx =
                    parent.schema.column_index(&fk.ref_column).ok_or_else(|| {
                        DbError::new(
                            ErrorKind::ForeignKeyViolation,
                            format!(
                                "Foreign key '{}.{}' references missing column '{}.{}'",
                                table.schema.name, col.name, fk.ref_table, fk.ref_column
                            ),
                        )
                    })?;
                let parent_col = &parent.schema.columns[parent_col_idx];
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
                            "Foreign key '{}.{}' ({}) does not match target '{}.{}' ({})",
                            table.schema.name,
                            col.name,
                            col.data_type,
                            fk.ref_table,
                            fk.ref_column,
                            parent_col.data_type
                        ),
                    ));
                }

                // Check every non-null child value exists in parent column.
                if parent_col.primary_key && parent.has_primary_key_index() {
                    for row in &table.rows {
                        let val = &row.values[col_idx];
                        if !val.is_null() && !parent.contains_primary_key(val) {
                            return Err(DbError::new(
                                ErrorKind::ForeignKeyViolation,
                                format!(
                                    "Foreign key violation on '{}.{}': value '{}' does not exist in '{}.{}'",
                                    table.schema.name, col.name, val, fk.ref_table, fk.ref_column
                                ),
                            ));
                        }
                    }
                } else {
                    let parent_vals: HashSet<&Value> = parent
                        .rows
                        .iter()
                        .map(|r| &r.values[parent_col_idx])
                        .filter(|v| !v.is_null())
                        .collect();
                    for row in &table.rows {
                        let val = &row.values[col_idx];
                        if !val.is_null() && !parent_vals.contains(val) {
                            return Err(DbError::new(
                                ErrorKind::ForeignKeyViolation,
                                format!(
                                    "Foreign key violation on '{}.{}': value '{}' does not exist in '{}.{}'",
                                    table.schema.name, col.name, val, fk.ref_table, fk.ref_column
                                ),
                            ));
                        }
                    }
                }
            }
        }
        Ok(())
    }

    pub fn validate_all(&self) -> Result<(), DbError> {
        if self.tables.len() > MAX_TABLES {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("Database cannot exceed {MAX_TABLES} tables"),
            ));
        }
        for (key, table) in &self.tables {
            if key != &table.schema.name {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Catalog key '{key}' does not match schema name '{}'",
                        table.schema.name
                    ),
                ));
            }
            table.validate_all_rows()?;
        }
        self.validate_foreign_keys()?;
        // Verify every secondary index points to a valid table/column and satisfies UNIQUE if set.
        for idx in self.indexes.values() {
            let table = self.tables.get(&idx.table_name).ok_or_else(|| {
                DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Index '{}' references missing table '{}'",
                        idx.name, idx.table_name
                    ),
                )
            })?;
            let col_idx = table.schema.column_index(&idx.column_name).ok_or_else(|| {
                DbError::new(
                    ErrorKind::InvalidSchema,
                    format!(
                        "Index '{}' references missing column '{}.{}'",
                        idx.name, idx.table_name, idx.column_name
                    ),
                )
            })?;
            if idx.unique {
                let mut seen: HashSet<&Value> = HashSet::with_capacity(table.rows.len());
                for row in &table.rows {
                    let v = &row.values[col_idx];
                    if !v.is_null() && !seen.insert(v) {
                        return Err(DbError::new(
                            ErrorKind::UniqueViolation,
                            format!(
                                "Duplicate value '{}' violates UNIQUE INDEX '{}' on '{}.{}'",
                                v, idx.name, idx.table_name, idx.column_name
                            ),
                        ));
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_single_primary_key_and_unique_columns() {
        let valid = TableSchema::new(
            "students",
            vec![
                Column::new("student_id", DataType::Integer, false, true),
                Column::new("full_name", DataType::Text, false, false),
            ],
        );
        assert!(valid.validate().is_ok());

        let dup_pk = TableSchema::new(
            "bad",
            vec![
                Column::new("a", DataType::Integer, false, true),
                Column::new("b", DataType::Integer, false, true),
            ],
        );
        assert_eq!(
            dup_pk.validate().unwrap_err().kind,
            ErrorKind::InvalidSchema
        );

        let dup_col = TableSchema::new(
            "bad",
            vec![
                Column::new("id", DataType::Integer, true, false),
                Column::new("id", DataType::Text, true, false),
            ],
        );
        assert_eq!(
            dup_col.validate().unwrap_err().kind,
            ErrorKind::DuplicateColumn
        );
    }

    #[test]
    fn deterministic_table_ordering() {
        let mut db = Database::new();
        for name in ["students", "courses", "departments", "enrollments"] {
            let schema = TableSchema::new(
                name,
                vec![Column::new("id", DataType::Integer, false, true)],
            );
            db.add_table(Table::new(schema)).unwrap();
        }
        assert_eq!(
            db.table_names(),
            vec!["courses", "departments", "enrollments", "students"]
        );
    }
}
