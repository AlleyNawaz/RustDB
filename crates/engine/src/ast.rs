use crate::types::{DataType, Value, sql_quote_text};
use serde::{Deserialize, Serialize};

/// Top-level SQL statement represented as a typed Abstract Syntax Tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "statement", rename_all = "snake_case")]
pub enum Statement {
    CreateTable(CreateTableStmt),
    DropTable(DropTableStmt),
    AlterTable(AlterTableStmt),
    CreateIndex(CreateIndexStmt),
    DropIndex(DropIndexStmt),
    Begin,
    Commit,
    Rollback,
    Savepoint(String),
    RollbackTo(String),
    ReleaseSavepoint(String),
    Kv(KvCommand),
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
        match self {
            Self::Select(_)
            | Self::Explain(_)
            | Self::Begin
            | Self::Rollback
            | Self::Savepoint(_)
            | Self::RollbackTo(_)
            | Self::ReleaseSavepoint(_) => false,
            Self::Kv(cmd) => matches!(cmd, KvCommand::Set { .. } | KvCommand::Del { .. }),
            _ => true,
        }
    }

    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::CreateTable(_) => "CREATE TABLE",
            Self::DropTable(_) => "DROP TABLE",
            Self::AlterTable(_) => "ALTER TABLE",
            Self::CreateIndex(_) => "CREATE INDEX",
            Self::DropIndex(_) => "DROP INDEX",
            Self::Begin => "BEGIN",
            Self::Commit => "COMMIT",
            Self::Rollback => "ROLLBACK",
            Self::Savepoint(_) => "SAVEPOINT",
            Self::RollbackTo(_) => "ROLLBACK TO",
            Self::ReleaseSavepoint(_) => "RELEASE SAVEPOINT",
            Self::Kv(cmd) => cmd.kind_name(),
            Self::Insert(_) => "INSERT",
            Self::Select(_) => "SELECT",
            Self::Update(_) => "UPDATE",
            Self::Delete(_) => "DELETE",
            Self::Explain(_) => "EXPLAIN",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateIndexStmt {
    pub index_name: String,
    pub table_name: String,
    pub column_name: String,
    #[serde(default)]
    pub unique: bool,
    #[serde(default)]
    pub if_not_exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DropIndexStmt {
    pub index_name: String,
    #[serde(default)]
    pub if_exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum KvCommand {
    Set {
        key: String,
        value: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ex_seconds: Option<i64>,
    },
    Get {
        key: String,
    },
    Del {
        key: String,
    },
    Exists {
        key: String,
    },
    Ttl {
        key: String,
    },
    Keys {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prefix: Option<String>,
    },
}

impl KvCommand {
    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::Set { .. } => "KV SET",
            Self::Get { .. } => "KV GET",
            Self::Del { .. } => "KV DEL",
            Self::Exists { .. } => "KV EXISTS",
            Self::Ttl { .. } => "KV TTL",
            Self::Keys { .. } => "KV KEYS",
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

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ColumnRef {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
    pub column: String,
}

impl ColumnRef {
    pub fn unqualified(column: impl Into<String>) -> Self {
        Self {
            table: None,
            column: column.into(),
        }
    }

    pub fn qualified(table: impl Into<String>, column: impl Into<String>) -> Self {
        Self {
            table: Some(table.into()),
            column: column.into(),
        }
    }

    pub fn to_sql(&self) -> String {
        match &self.table {
            Some(t) => format!("{t}.{}", self.column),
            None => self.column.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum AggregateFunc {
    Count,
    Sum,
    Avg,
    Min,
    Max,
}

impl AggregateFunc {
    pub fn as_sql(&self) -> &'static str {
        match self {
            Self::Count => "COUNT",
            Self::Sum => "SUM",
            Self::Avg => "AVG",
            Self::Min => "MIN",
            Self::Max => "MAX",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SelectExpr {
    Wildcard {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        table: Option<String>,
    },
    Column {
        col: ColumnRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
    Aggregate {
        func: AggregateFunc,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arg: Option<ColumnRef>,
        #[serde(default)]
        distinct: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JoinType {
    Inner,
    Left,
}

impl JoinType {
    pub fn as_sql(&self) -> &'static str {
        match self {
            Self::Inner => "INNER JOIN",
            Self::Left => "LEFT JOIN",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JoinClause {
    pub join_type: JoinType,
    pub table_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    pub on: Predicate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HavingExpr {
    Column(ColumnRef),
    Aggregate {
        func: AggregateFunc,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arg: Option<ColumnRef>,
        #[serde(default)]
        distinct: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HavingPredicate {
    Compare {
        left: HavingExpr,
        op: CompareOp,
        literal: Literal,
    },
    IsNull {
        expr: HavingExpr,
        negated: bool,
    },
    And {
        left: Box<HavingPredicate>,
        right: Box<HavingPredicate>,
    },
    Or {
        left: Box<HavingPredicate>,
        right: Box<HavingPredicate>,
    },
    Not {
        expr: Box<HavingPredicate>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InsertStmt {
    pub table_name: String,
    pub columns: Option<Vec<String>>,
    pub rows: Vec<Vec<Literal>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderByItem {
    pub column: ColumnRef,
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelectStmt {
    #[serde(default)]
    pub distinct: bool,
    pub table_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_alias: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub joins: Vec<JoinClause>,
    pub items: Vec<SelectExpr>,
    pub predicate: Option<Predicate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub group_by: Vec<ColumnRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub having: Option<HavingPredicate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order_by: Vec<OrderByItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<usize>,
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
        column: ColumnRef,
        op: CompareOp,
        literal: Literal,
    },
    CompareColumns {
        left: ColumnRef,
        op: CompareOp,
        right: ColumnRef,
    },
    IsNull {
        column: ColumnRef,
        negated: bool,
    },
    Like {
        column: ColumnRef,
        pattern: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        escape: Option<char>,
        #[serde(default)]
        negated: bool,
    },
    InList {
        column: ColumnRef,
        list: Vec<Literal>,
        #[serde(default)]
        negated: bool,
    },
    Between {
        column: ColumnRef,
        low: Literal,
        high: Literal,
        #[serde(default)]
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
            } => format!("{} {} {}", column.to_sql(), op.as_str(), literal.to_sql()),
            Self::CompareColumns { left, op, right } => {
                format!("{} {} {}", left.to_sql(), op.as_str(), right.to_sql())
            }
            Self::IsNull { column, negated } => {
                if *negated {
                    format!("{} IS NOT NULL", column.to_sql())
                } else {
                    format!("{} IS NULL", column.to_sql())
                }
            }
            Self::Like {
                column,
                pattern,
                escape,
                negated,
            } => {
                let not_str = if *negated { "NOT " } else { "" };
                let esc = escape
                    .map(|c| format!(" ESCAPE {}", sql_quote_text(&c.to_string())))
                    .unwrap_or_default();
                format!(
                    "{} {not_str}LIKE {}{esc}",
                    column.to_sql(),
                    sql_quote_text(pattern)
                )
            }
            Self::InList {
                column,
                list,
                negated,
            } => {
                let not_str = if *negated { "NOT " } else { "" };
                let items: Vec<String> = list.iter().map(Literal::to_sql).collect();
                format!("{} {not_str}IN ({})", column.to_sql(), items.join(", "))
            }
            Self::Between {
                column,
                low,
                high,
                negated,
            } => {
                let not_str = if *negated { "NOT " } else { "" };
                format!(
                    "{} {not_str}BETWEEN {} AND {}",
                    column.to_sql(),
                    low.to_sql(),
                    high.to_sql()
                )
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
            Self::Compare { column, .. }
            | Self::IsNull { column, .. }
            | Self::Like { column, .. }
            | Self::InList { column, .. }
            | Self::Between { column, .. } => column.column == col_name,
            Self::CompareColumns { left, right, .. } => {
                left.column == col_name || right.column == col_name
            }
            Self::And { left, right } | Self::Or { left, right } => {
                left.references_column(col_name) || right.references_column(col_name)
            }
            Self::Not { expr } => expr.references_column(col_name),
        }
    }

    pub fn rename_column(&mut self, old_name: &str, new_name: &str) {
        match self {
            Self::Compare { column, .. }
            | Self::IsNull { column, .. }
            | Self::Like { column, .. }
            | Self::InList { column, .. }
            | Self::Between { column, .. } => {
                if column.column == old_name {
                    column.column = new_name.to_string();
                }
            }
            Self::CompareColumns { left, right, .. } => {
                if left.column == old_name {
                    left.column = new_name.to_string();
                }
                if right.column == old_name {
                    right.column = new_name.to_string();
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
