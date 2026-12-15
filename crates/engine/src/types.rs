use crate::error::{DbError, ErrorKind};
use serde::{Deserialize, Serialize};
use std::fmt;

/// Bounded resource limits enforced across SQL parsing, execution, and binary decoding.
pub const MAX_SQL_BYTES: usize = 64 * 1024;
pub const MAX_IDENTIFIER_BYTES: usize = 64;
pub const MAX_TABLES: usize = 128;
pub const MAX_INDEXES: usize = 128;
pub const MAX_KV_ENTRIES: usize = 10_000;
pub const MAX_SAVEPOINTS: usize = 32;
pub const MAX_COLUMNS_PER_TABLE: usize = 64;
pub const MAX_ROWS_PER_TABLE: usize = 10_000;
pub const MAX_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_SNAPSHOT_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_RESULT_ROWS: usize = 10_000;
pub const MAX_PREDICATE_DEPTH: usize = 32;
pub const MAX_IN_LIST_ITEMS: usize = 1_024;
pub const MAX_JOIN_PROBES: usize = 2_000_000;
pub const MAX_SCRIPT_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_SCRIPT_STATEMENTS: usize = 20_000;
/// Maximum KV TTL in seconds (~100 years) to keep epoch-millisecond addition overflow-free.
pub const MAX_KV_TTL_SECONDS: i64 = 3_153_600_000;

/// Supported column data types in RustDB.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum DataType {
    Integer,
    Text,
    Boolean,
}

impl DataType {
    pub fn as_sql(&self) -> &'static str {
        match self {
            Self::Integer => "INTEGER",
            Self::Text => "TEXT",
            Self::Boolean => "BOOLEAN",
        }
    }
}

impl fmt::Display for DataType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_sql())
    }
}

/// Total-ordered wrapper over `Value` for deterministic `BTreeMap` secondary indexes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrdValue(pub Value);

impl Ord for OrdValue {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        use std::cmp::Ordering;
        match (&self.0, &other.0) {
            (Value::Null, Value::Null) => Ordering::Equal,
            (Value::Null, _) => Ordering::Greater,
            (_, Value::Null) => Ordering::Less,
            (Value::Integer(a), Value::Integer(b)) => a.cmp(b),
            (Value::Text(a), Value::Text(b)) => a.cmp(b),
            (Value::Boolean(a), Value::Boolean(b)) => a.cmp(b),
            (a, b) => value_type_rank(a).cmp(&value_type_rank(b)),
        }
    }
}

impl PartialOrd for OrdValue {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

const fn value_type_rank(v: &Value) -> u8 {
    match v {
        Value::Integer(_) => 1,
        Value::Text(_) => 2,
        Value::Boolean(_) => 3,
        Value::Null => 4,
    }
}

/// Strictly typed cell value stored in a table row.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Value {
    Integer(i64),
    Text(String),
    Boolean(bool),
    Null,
}

impl Value {
    pub fn data_type(&self) -> Option<DataType> {
        match self {
            Self::Integer(_) => Some(DataType::Integer),
            Self::Text(_) => Some(DataType::Text),
            Self::Boolean(_) => Some(DataType::Boolean),
            Self::Null => None,
        }
    }

    pub fn is_null(&self) -> bool {
        matches!(self, Self::Null)
    }

    /// Deterministic ordering for `ORDER BY` using explicit `NULLS LAST` semantics.
    pub fn compare_for_order(&self, other: &Self, descending: bool) -> std::cmp::Ordering {
        use std::cmp::Ordering;
        match (self, other) {
            (Self::Null, Self::Null) => Ordering::Equal,
            (Self::Null, _) => Ordering::Greater,
            (_, Self::Null) => Ordering::Less,
            (Self::Integer(a), Self::Integer(b)) => {
                if descending {
                    b.cmp(a)
                } else {
                    a.cmp(b)
                }
            }
            (Self::Text(a), Self::Text(b)) => {
                if descending {
                    b.cmp(a)
                } else {
                    a.cmp(b)
                }
            }
            (Self::Boolean(a), Self::Boolean(b)) => {
                if descending {
                    b.cmp(a)
                } else {
                    a.cmp(b)
                }
            }
            _ => Ordering::Equal,
        }
    }

    pub fn display_text(&self) -> String {
        match self {
            Self::Integer(v) => v.to_string(),
            Self::Text(s) => s.clone(),
            Self::Boolean(b) => if *b { "true" } else { "false" }.to_string(),
            Self::Null => "NULL".to_string(),
        }
    }

    /// Converts a typed value to a lossless wire representation so 64-bit integers
    /// are never rounded through JavaScript Number.
    pub fn to_wire(&self) -> WireValue {
        match self {
            Self::Integer(v) => WireValue::Integer {
                value: v.to_string(),
            },
            Self::Text(s) => WireValue::Text { value: s.clone() },
            Self::Boolean(b) => WireValue::Boolean { value: *b },
            Self::Null => WireValue::Null,
        }
    }
}

impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Integer(v) => write!(f, "{v}"),
            Self::Text(s) => f.write_str(s),
            Self::Boolean(b) => f.write_str(if *b { "true" } else { "false" }),
            Self::Null => f.write_str("NULL"),
        }
    }
}

/// Lossless JSON/WASM transport value preserving exact i64 precision as decimal strings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WireValue {
    Integer { value: String },
    Text { value: String },
    Boolean { value: bool },
    Null,
}

impl WireValue {
    pub fn to_value(&self) -> Result<Value, DbError> {
        match self {
            Self::Integer { value } => value
                .parse::<i64>()
                .map(Value::Integer)
                .map_err(|_| DbError::new(ErrorKind::TypeMismatch, "Invalid 64-bit integer value")),
            Self::Text { value } => {
                if value.len() > MAX_TEXT_BYTES {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!("Text value exceeds limit of {MAX_TEXT_BYTES} bytes"),
                    ));
                }
                Ok(Value::Text(value.clone()))
            }
            Self::Boolean { value } => Ok(Value::Boolean(*value)),
            Self::Null => Ok(Value::Null),
        }
    }
}

/// Returns true when the canonical lowercase identifier is a reserved SQL keyword.
pub fn is_reserved_keyword(ident: &str) -> bool {
    matches!(
        ident,
        "create"
            | "table"
            | "insert"
            | "into"
            | "values"
            | "select"
            | "from"
            | "where"
            | "update"
            | "set"
            | "delete"
            | "integer"
            | "text"
            | "boolean"
            | "not"
            | "null"
            | "primary"
            | "key"
            | "true"
            | "false"
            | "is"
            | "and"
            | "or"
            | "drop"
            | "order"
            | "by"
            | "asc"
            | "desc"
            | "limit"
            | "offset"
            | "explain"
            | "inner"
            | "join"
            | "on"
            | "foreign"
            | "references"
    )
}

/// Validates an unquoted SQL identifier and returns its canonical ASCII lowercase form.
pub fn canonicalize_identifier(raw: &str) -> Result<String, DbError> {
    if raw.is_empty() {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            "Identifier cannot be empty",
        ));
    }
    if raw.len() > MAX_IDENTIFIER_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("Identifier exceeds maximum length of {MAX_IDENTIFIER_BYTES} bytes"),
        ));
    }
    let bytes = raw.as_bytes();
    if !(bytes[0].is_ascii_alphabetic() || bytes[0] == b'_') {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            format!("Invalid identifier '{raw}': must start with an ASCII letter or underscore"),
        ));
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_')
    {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            format!(
                "Invalid identifier '{raw}': only ASCII letters, digits, and underscores are allowed"
            ),
        ));
    }
    let lower = raw.to_ascii_lowercase();
    if is_reserved_keyword(&lower) {
        return Err(DbError::new(
            ErrorKind::InvalidSchema,
            format!("Reserved keyword '{lower}' cannot be used as an unquoted identifier"),
        ));
    }
    Ok(lower)
}

/// Escapes a Rust string into a valid single-quoted SQL text literal by doubling apostrophes.
pub fn sql_quote_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for ch in s.chars() {
        if ch == '\'' {
            out.push('\'');
            out.push('\'');
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonicalizes_valid_identifiers() {
        assert_eq!(canonicalize_identifier("Students").unwrap(), "students");
        assert_eq!(canonicalize_identifier("_col_2").unwrap(), "_col_2");
    }

    #[test]
    fn rejects_invalid_and_reserved_identifiers() {
        assert_eq!(
            canonicalize_identifier("select").unwrap_err().kind,
            ErrorKind::InvalidSchema
        );
        assert_eq!(
            canonicalize_identifier("1abc").unwrap_err().kind,
            ErrorKind::InvalidSchema
        );
        assert_eq!(
            canonicalize_identifier("a-b").unwrap_err().kind,
            ErrorKind::InvalidSchema
        );
        let too_long = "a".repeat(MAX_IDENTIFIER_BYTES + 1);
        assert_eq!(
            canonicalize_identifier(&too_long).unwrap_err().kind,
            ErrorKind::LimitExceeded
        );
    }

    #[test]
    fn wire_value_preserves_i64_extremes() {
        for n in [i64::MIN, -25, 0, 42, i64::MAX] {
            let wire = Value::Integer(n).to_wire();
            assert_eq!(wire.to_value().unwrap(), Value::Integer(n));
        }
    }

    #[test]
    fn sql_quote_doubles_apostrophes() {
        assert_eq!(sql_quote_text("O'Brien"), "'O''Brien'");
        assert_eq!(sql_quote_text(""), "''");
    }
}
