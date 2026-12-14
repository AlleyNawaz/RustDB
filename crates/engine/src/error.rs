use serde::{Deserialize, Serialize};
use std::fmt;

/// Byte span in the original SQL source string (UTF-8 safe boundaries).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

impl Span {
    pub const fn new(start: usize, end: usize) -> Self {
        Self { start, end }
    }
}

/// Distinct semantic error categories returned by RustDB.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    EmptyStatement,
    LexError,
    ParseError,
    UnsupportedSyntax,
    TableNotFound,
    TableAlreadyExists,
    ColumnNotFound,
    DuplicateColumn,
    InvalidSchema,
    TypeMismatch,
    NotNullViolation,
    PrimaryKeyViolation,
    UniqueViolation,
    ForeignKeyViolation,
    CheckViolation,
    ConstraintViolation,
    AmbiguousColumn,
    IndexNotFound,
    IndexAlreadyExists,
    TransactionError,
    LimitExceeded,
    StorageNotFound,
    StorageAlreadyExists,
    StorageCorrupt,
    StorageLocked,
    StorageIo,
    StorageUncertain,
    PermissionDenied,
}

impl fmt::Display for ErrorKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let label = match self {
            Self::EmptyStatement => "empty_statement",
            Self::LexError => "lex_error",
            Self::ParseError => "parse_error",
            Self::UnsupportedSyntax => "unsupported_syntax",
            Self::TableNotFound => "table_not_found",
            Self::TableAlreadyExists => "table_already_exists",
            Self::ColumnNotFound => "column_not_found",
            Self::DuplicateColumn => "duplicate_column",
            Self::InvalidSchema => "invalid_schema",
            Self::TypeMismatch => "type_mismatch",
            Self::NotNullViolation => "not_null_violation",
            Self::PrimaryKeyViolation => "primary_key_violation",
            Self::UniqueViolation => "unique_violation",
            Self::ForeignKeyViolation => "foreign_key_violation",
            Self::CheckViolation => "check_violation",
            Self::ConstraintViolation => "constraint_violation",
            Self::AmbiguousColumn => "ambiguous_column",
            Self::IndexNotFound => "index_not_found",
            Self::IndexAlreadyExists => "index_already_exists",
            Self::TransactionError => "transaction_error",
            Self::LimitExceeded => "limit_exceeded",
            Self::StorageNotFound => "storage_not_found",
            Self::StorageAlreadyExists => "storage_already_exists",
            Self::StorageCorrupt => "storage_corrupt",
            Self::StorageLocked => "storage_locked",
            Self::StorageIo => "storage_io",
            Self::StorageUncertain => "storage_uncertain",
            Self::PermissionDenied => "permission_denied",
        };
        f.write_str(label)
    }
}

/// Structured error produced by the lexer, parser, validator, executor, or storage layer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbError {
    pub kind: ErrorKind,
    pub message: String,
    pub span: Option<Span>,
}

impl DbError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            span: None,
        }
    }

    pub fn with_span(kind: ErrorKind, message: impl Into<String>, span: Span) -> Self {
        Self {
            kind,
            message: message.into(),
            span: Some(span),
        }
    }

    pub fn code(&self) -> &'static str {
        match self.kind {
            ErrorKind::EmptyStatement => "empty_statement",
            ErrorKind::LexError => "lex_error",
            ErrorKind::ParseError => "parse_error",
            ErrorKind::UnsupportedSyntax => "unsupported_syntax",
            ErrorKind::TableNotFound => "table_not_found",
            ErrorKind::TableAlreadyExists => "table_already_exists",
            ErrorKind::ColumnNotFound => "column_not_found",
            ErrorKind::DuplicateColumn => "duplicate_column",
            ErrorKind::InvalidSchema => "invalid_schema",
            ErrorKind::TypeMismatch => "type_mismatch",
            ErrorKind::NotNullViolation => "not_null_violation",
            ErrorKind::PrimaryKeyViolation => "primary_key_violation",
            ErrorKind::UniqueViolation => "unique_violation",
            ErrorKind::ForeignKeyViolation => "foreign_key_violation",
            ErrorKind::CheckViolation => "check_violation",
            ErrorKind::ConstraintViolation => "constraint_violation",
            ErrorKind::AmbiguousColumn => "ambiguous_column",
            ErrorKind::IndexNotFound => "index_not_found",
            ErrorKind::IndexAlreadyExists => "index_already_exists",
            ErrorKind::TransactionError => "transaction_error",
            ErrorKind::LimitExceeded => "limit_exceeded",
            ErrorKind::StorageNotFound => "storage_not_found",
            ErrorKind::StorageAlreadyExists => "storage_already_exists",
            ErrorKind::StorageCorrupt => "storage_corrupt",
            ErrorKind::StorageLocked => "storage_locked",
            ErrorKind::StorageIo => "storage_io",
            ErrorKind::StorageUncertain => "storage_uncertain",
            ErrorKind::PermissionDenied => "permission_denied",
        }
    }
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.span {
            Some(span) => write!(
                f,
                "[{}] {} (bytes {}..{})",
                self.kind, self.message, span.start, span.end
            ),
            None => write!(f, "[{}] {}", self.kind, self.message),
        }
    }
}

impl std::error::Error for DbError {}
