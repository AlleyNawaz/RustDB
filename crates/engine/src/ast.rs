use crate::types::{DataType, Value, sql_quote_text};
use serde::{Deserialize, Serialize};

/// Top-level SQL statement represented as a typed Abstract Syntax Tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "statement", rename_all = "snake_case")]
pub enum Statement {
    CreateTable(CreateTableStmt),
    DropTable(DropTableStmt),
    AlterTable(AlterTableStmt),
    Insert(InsertStmt),
    Select(SelectStmt),
    Update(UpdateStmt),
    Delete(DeleteStmt),
    Explain(ExplainStmt),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExplainStmt {
    pub inner: Box<Statement>,
}

impl Statement {
    pub fn is_mutating(&self) -> bool {
        !matches!(self, Self::Select(_) | Self::Explain(_))
    }

    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::CreateTable(_) => "CREATE TABLE",
            Self::DropTable(_) => "DROP TABLE",
            Self::AlterTable(_) => "ALTER TABLE",
            Self::Insert(_) => "INSERT",
            Self::Select(_) => "SELECT",
            Self::Update(_) => "UPDATE",
            Self::Delete(_) => "DELETE",
            Self::Explain(_) => "EXPLAIN",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnDeleteAction {
    #[default]
    Restrict,
    Cascade,
}

impl OnDeleteAction {
    pub fn as_sql(&self) -> &'static str {
        match self {
            Self::Restrict => "RESTRICT",
            Self::Cascade => "CASCADE",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForeignKeySpec {
    pub ref_table: String,
    pub ref_column: String,
    #[serde(default)]
    pub on_delete: OnDeleteAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateTableStmt {
    pub table_name: String,
    #[serde(default)]
    pub if_not_exists: bool,
    pub columns: Vec<ColumnDef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DropTableStmt {
    pub table_name: String,
    #[serde(default)]
    pub if_exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AlterTableAction {
    RenameTable { new_name: String },
    AddColumn { column: ColumnDef },
    RenameColumn { old_name: String, new_name: String },
    DropColumn { column_name: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AlterTableStmt {
    pub table_name: String,
    pub action: AlterTableAction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnDef {
    pub name: String,
    pub data_type: DataType,
    pub not_null: bool,
    pub primary_key: bool,
    #[serde(default)]
    pub unique: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Literal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<Predicate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub foreign_key: Option<ForeignKeySpec>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InsertStmt {
    pub table_name: String,
    pub columns: Option<Vec<String>>,
    pub values: Vec<Literal>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderByItem {
    pub column: String,
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelectStmt {
    pub table_name: String,
    pub projection: Projection,
    pub predicate: Option<Predicate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order_by: Vec<OrderByItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "columns", rename_all = "snake_case")]
pub enum Projection {
    All,
    Columns(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateStmt {
    pub table_name: String,
    pub assignments: Vec<Assignment>,
    pub predicate: Predicate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Assignment {
    pub column: String,
    pub literal: Literal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeleteStmt {
    pub table_name: String,
    pub predicate: Predicate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Predicate {
    Compare {
        column: String,
        op: CompareOp,
        literal: Literal,
    },
    IsNull {
        column: String,
        negated: bool,
    },
    And {
        left: Box<Predicate>,
        right: Box<Predicate>,
    },
    Or {
        left: Box<Predicate>,
        right: Box<Predicate>,
    },
    Not {
        expr: Box<Predicate>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CompareOp {
    Eq,
    NotEq,
    Lt,
    LtEq,
    Gt,
    GtEq,
}

impl CompareOp {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Eq => "=",
            Self::NotEq => "!=",
            Self::Lt => "<",
            Self::LtEq => "<=",
            Self::Gt => ">",
            Self::GtEq => ">=",
        }
    }

    pub fn is_ordering(&self) -> bool {
        matches!(self, Self::Lt | Self::LtEq | Self::Gt | Self::GtEq)
    }
}

impl Predicate {
    pub fn to_canonical_sql(&self) -> String {
        match self {
            Self::Compare {
                column,
                op,
                literal,
            } => format!("{column} {} {}", op.as_str(), literal.to_sql()),
            Self::IsNull { column, negated } => {
                if *negated {
                    format!("{column} IS NOT NULL")
                } else {
                    format!("{column} IS NULL")
                }
            }
            Self::And { left, right } => {
                format!(
                    "({} AND {})",
                    left.to_canonical_sql(),
                    right.to_canonical_sql()
                )
            }
            Self::Or { left, right } => {
                format!(
                    "({} OR {})",
                    left.to_canonical_sql(),
                    right.to_canonical_sql()
                )
            }
            Self::Not { expr } => format!("(NOT {})", expr.to_canonical_sql()),
        }
    }

    pub fn references_column(&self, col_name: &str) -> bool {
        match self {
            Self::Compare { column, .. } | Self::IsNull { column, .. } => column == col_name,
            Self::And { left, right } | Self::Or { left, right } => {
                left.references_column(col_name) || right.references_column(col_name)
            }
            Self::Not { expr } => expr.references_column(col_name),
        }
    }

    pub fn rename_column(&mut self, old_name: &str, new_name: &str) {
        match self {
            Self::Compare { column, .. } | Self::IsNull { column, .. } => {
                if column == old_name {
                    *column = new_name.to_string();
                }
            }
            Self::And { left, right } | Self::Or { left, right } => {
                left.rename_column(old_name, new_name);
                right.rename_column(old_name, new_name);
            }
            Self::Not { expr } => expr.rename_column(old_name, new_name),
        }
    }
}

/// Literal expression supported in INSERT, UPDATE SET, DEFAULT, and WHERE predicates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
pub enum Literal {
    Integer(i64),
    Text(String),
    Boolean(bool),
    Null,
}

impl Literal {
    pub fn to_value(&self) -> Value {
        match self {
            Self::Integer(v) => Value::Integer(*v),
            Self::Text(s) => Value::Text(s.clone()),
            Self::Boolean(b) => Value::Boolean(*b),
            Self::Null => Value::Null,
        }
    }

    pub fn to_sql(&self) -> String {
        match self {
            Self::Integer(v) => v.to_string(),
            Self::Text(s) => sql_quote_text(s),
            Self::Boolean(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
            Self::Null => "NULL".to_string(),
        }
    }

    pub fn from_value(v: &Value) -> Self {
        match v {
            Value::Integer(n) => Self::Integer(*n),
            Value::Text(s) => Self::Text(s.clone()),
            Value::Boolean(b) => Self::Boolean(*b),
            Value::Null => Self::Null,
        }
    }
}
