use crate::ast::{
    AggregateFunc, AlterTableAction, AlterTableStmt, Assignment, ColumnDef, ColumnRef, CompareOp,
    CreateIndexStmt, CreateTableStmt, DeleteStmt, DropIndexStmt, DropTableStmt, ExplainStmt,
    ForeignKeySpec, HavingExpr, HavingPredicate, InsertStmt, JoinClause, JoinType, KvCommand,
    Literal, OnDeleteAction, OrderByItem, Predicate, SelectExpr, SelectStmt, Statement, UpdateStmt,
};
use crate::error::{DbError, ErrorKind};
use crate::lexer::{Token, TokenKind, tokenize};
use crate::types::{DataType, MAX_IN_LIST_ITEMS, MAX_KV_TTL_SECONDS, MAX_PREDICATE_DEPTH};

/// Parses a single SQL statement from source text into a typed AST.
pub fn parse_sql(sql: &str) -> Result<Statement, DbError> {
    let tokens = tokenize(sql)?;
    parse_tokens(&tokens)
}

/// Parses a standalone SQL predicate expression (used for persisted CHECK constraints).
pub fn parse_predicate_sql(sql: &str) -> Result<Predicate, DbError> {
    let tokens = tokenize(sql)?;
    let mut parser = Parser::new(&tokens);
    let pred = parser.parse_predicate()?;
    if parser.peek().kind != TokenKind::Eof {
        let tok = parser.peek();
        return Err(DbError::with_span(
            ErrorKind::ParseError,
            format!(
                "Unexpected trailing {} in CHECK predicate",
                tok.kind.description()
            ),
            tok.span,
        ));
    }
    Ok(pred)
}

/// Parses a pre-tokenized stream into a typed AST without performing any I/O.
pub fn parse_tokens(tokens: &[Token]) -> Result<Statement, DbError> {
    let mut parser = Parser::new(tokens);
    parser.parse_single_statement()
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(tokens: &'a [Token]) -> Self {
        Self { tokens, pos: 0 }
    }

    fn peek(&self) -> &'a Token {
        self.tokens.get(self.pos).unwrap_or_else(|| {
            self.tokens
                .last()
                .expect("token stream always ends with Eof")
        })
    }

    fn advance(&mut self) -> &'a Token {
        let tok = self.peek();
        if self.pos + 1 < self.tokens.len() {
            self.pos += 1;
        }
        tok
    }

    fn expect(&mut self, expected: TokenKind) -> Result<&'a Token, DbError> {
        let tok = self.peek();
        if tok.kind == expected {
            Ok(self.advance())
        } else {
            Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected {}, found {}",
                    expected.description(),
                    tok.kind.description()
                ),
                tok.span,
            ))
        }
    }

    fn peek_ident_eq(&self, kw: &str) -> bool {
        matches!(&self.peek().kind, TokenKind::Identifier(s) if s == kw)
    }

    fn eat_ident_eq(&mut self, kw: &str) -> bool {
        if self.peek_ident_eq(kw) {
            self.advance();
            true
        } else {
            false
        }
    }

    fn expect_ident_eq(&mut self, kw: &str) -> Result<&'a Token, DbError> {
        let tok = self.peek();
        if matches!(&tok.kind, TokenKind::Identifier(s) if s == kw) {
            Ok(self.advance())
        } else {
            Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected {}, found {}",
                    kw.to_ascii_uppercase(),
                    tok.kind.description()
                ),
                tok.span,
            ))
        }
    }

    fn parse_single_statement(&mut self) -> Result<Statement, DbError> {
        if self.peek().kind == TokenKind::Eof {
            return Err(DbError::new(
                ErrorKind::EmptyStatement,
                "SQL input is empty; enter a CREATE TABLE, INSERT, SELECT, UPDATE, or DELETE statement",
            ));
        }

        let stmt = match &self.peek().kind {
            TokenKind::Explain => {
                self.advance();
                if self.peek().kind == TokenKind::Explain {
                    let tok = self.peek();
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        "Nested EXPLAIN EXPLAIN is not allowed",
                        tok.span,
                    ));
                }
                let inner = self.parse_executable_statement()?;
                Statement::Explain(ExplainStmt {
                    inner: Box::new(inner),
                })
            }
            _ => self.parse_executable_statement()?,
        };

        // Optional single terminal semicolon.
        if self.peek().kind == TokenKind::Semicolon {
            self.advance();
            if self.peek().kind != TokenKind::Eof {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    format!(
                        "Multiple statements or trailing tokens are not allowed in a single query (found {})",
                        tok.kind.description()
                    ),
                    tok.span,
                ));
            }
        } else if self.peek().kind != TokenKind::Eof {
            let tok = self.peek();
            match &tok.kind {
                TokenKind::Identifier(word)
                    if matches!(word.as_str(), "union" | "intersect" | "except") =>
                {
                    return Err(DbError::with_span(
                        ErrorKind::UnsupportedSyntax,
                        format!(
                            "Set operation '{}' is not supported in RustDB SQL yet",
                            word.to_ascii_uppercase()
                        ),
                        tok.span,
                    ));
                }
                _ => {
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        format!(
                            "Unexpected trailing {} after statement",
                            tok.kind.description()
                        ),
                        tok.span,
                    ));
                }
            }
        }

        Ok(stmt)
    }

    fn parse_executable_statement(&mut self) -> Result<Statement, DbError> {
        match &self.peek().kind {
            TokenKind::Create => self.parse_create(),
            TokenKind::Drop => self.parse_drop(),
            TokenKind::Identifier(word) if word == "alter" => self.parse_alter_table(),
            TokenKind::Identifier(word) if word == "begin" => {
                self.advance();
                let _ = self.eat_ident_eq("transaction");
                Ok(Statement::Begin)
            }
            TokenKind::Identifier(word) if word == "commit" => {
                self.advance();
                let _ = self.eat_ident_eq("transaction");
                Ok(Statement::Commit)
            }
            TokenKind::Identifier(word) if word == "rollback" => {
                self.advance();
                let _ = self.eat_ident_eq("transaction");
                if self.eat_ident_eq("to") {
                    let _ = self.eat_ident_eq("savepoint");
                    let name = self.parse_ident("savepoint name")?;
                    Ok(Statement::RollbackTo(name))
                } else {
                    Ok(Statement::Rollback)
                }
            }
            TokenKind::Identifier(word) if word == "savepoint" => {
                self.advance();
                let name = self.parse_ident("savepoint name")?;
                Ok(Statement::Savepoint(name))
            }
            TokenKind::Identifier(word) if word == "release" => {
                self.advance();
                let _ = self.eat_ident_eq("savepoint");
                let name = self.parse_ident("savepoint name")?;
                Ok(Statement::ReleaseSavepoint(name))
            }
            TokenKind::Identifier(word) if word == "kv" => self.parse_kv_command(),
            TokenKind::Insert => self.parse_insert(),
            TokenKind::Select => self.parse_select(),
            TokenKind::Update => self.parse_update(),
            TokenKind::Delete => self.parse_delete(),
            TokenKind::Identifier(word) => {
                let tok = self.peek();
                Err(DbError::with_span(
                    ErrorKind::UnsupportedSyntax,
                    format!(
                        "Unsupported SQL statement starting with '{word}'; supported statements are CREATE TABLE/INDEX, DROP TABLE/INDEX, ALTER TABLE, BEGIN/COMMIT/ROLLBACK/SAVEPOINT, INSERT, SELECT, UPDATE, DELETE, EXPLAIN, and KV"
                    ),
                    tok.span,
                ))
            }
            other => {
                let tok = self.peek();
                Err(DbError::with_span(
                    ErrorKind::ParseError,
                    format!("Unexpected {} at start of statement", other.description()),
                    tok.span,
                ))
            }
        }
    }

    fn parse_create(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Create)?;
        if self.eat_ident_eq("unique") {
            self.expect_ident_eq("index")?;
            return self.parse_create_index_body(true);
        }
        if self.eat_ident_eq("index") {
            return self.parse_create_index_body(false);
        }
        self.parse_create_table_body()
    }

    fn parse_create_index_body(&mut self, unique: bool) -> Result<Statement, DbError> {
        let if_not_exists = if self.eat_ident_eq("if") {
            self.expect(TokenKind::Not)?;
            self.expect_ident_eq("exists")?;
            true
        } else {
            false
        };
        let index_name = self.parse_ident("index name")?;
        self.expect(TokenKind::On)?;
        let table_name = self.parse_ident("table name")?;
        self.expect(TokenKind::LParen)?;
        let column_name = self.parse_ident("indexed column name")?;
        self.expect(TokenKind::RParen)?;
        Ok(Statement::CreateIndex(CreateIndexStmt {
            index_name,
            table_name,
            column_name,
            unique,
            if_not_exists,
        }))
    }

    fn parse_drop(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Drop)?;
        if self.eat_ident_eq("index") {
            let if_exists = if self.eat_ident_eq("if") {
                self.expect_ident_eq("exists")?;
                true
            } else {
                false
            };
            let index_name = self.parse_ident("index name")?;
            return Ok(Statement::DropIndex(DropIndexStmt {
                index_name,
                if_exists,
            }));
        }
        self.parse_drop_table_body()
    }

    fn parse_kv_command(&mut self) -> Result<Statement, DbError> {
        self.expect_ident_eq("kv")?;
        let tok = self.peek().clone();
        let op = match &tok.kind {
            TokenKind::Set => {
                self.advance();
                "set"
            }
            TokenKind::Identifier(w) => {
                let s = w.as_str();
                if matches!(s, "get" | "del" | "exists" | "ttl" | "keys") {
                    self.advance();
                    s
                } else {
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        format!(
                            "Unknown KV subcommand '{w}'; supported subcommands are SET, GET, DEL, EXISTS, TTL, and KEYS"
                        ),
                        tok.span,
                    ));
                }
            }
            other => {
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    format!(
                        "Expected KV subcommand (SET, GET, DEL, EXISTS, TTL, KEYS), found {}",
                        other.description()
                    ),
                    tok.span,
                ));
            }
        };

        let cmd = match op {
            "set" => {
                let key = self.parse_string_lit("KV key")?;
                let value = self.parse_string_lit("KV value")?;
                let ex_seconds = if self.eat_ident_eq("ex") {
                    let secs = match self.peek().clone().kind {
                        TokenKind::IntegerLiteral(n) if n > MAX_KV_TTL_SECONDS => {
                            let sp = self.peek().span;
                            return Err(DbError::with_span(
                                ErrorKind::LimitExceeded,
                                format!(
                                    "KV EX seconds ({n}) exceeds maximum allowed TTL of {MAX_KV_TTL_SECONDS} seconds"
                                ),
                                sp,
                            ));
                        }
                        TokenKind::IntegerLiteral(n) if n > 0 => {
                            self.advance();
                            n
                        }
                        TokenKind::IntegerLiteral(n) => {
                            let sp = self.peek().span;
                            return Err(DbError::with_span(
                                ErrorKind::ParseError,
                                format!("KV EX seconds must be a positive integer, got {n}"),
                                sp,
                            ));
                        }
                        other => {
                            let sp = self.peek().span;
                            return Err(DbError::with_span(
                                ErrorKind::ParseError,
                                format!(
                                    "Expected positive integer after EX, found {}",
                                    other.description()
                                ),
                                sp,
                            ));
                        }
                    };
                    Some(secs)
                } else {
                    None
                };
                KvCommand::Set {
                    key,
                    value,
                    ex_seconds,
                }
            }
            "get" => KvCommand::Get {
                key: self.parse_string_lit("KV key")?,
            },
            "del" => KvCommand::Del {
                key: self.parse_string_lit("KV key")?,
            },
            "exists" => KvCommand::Exists {
                key: self.parse_string_lit("KV key")?,
            },
            "ttl" => KvCommand::Ttl {
                key: self.parse_string_lit("KV key")?,
            },
            "keys" => {
                let prefix = if matches!(self.peek().kind, TokenKind::StringLiteral(_)) {
                    Some(self.parse_string_lit("KV key prefix")?)
                } else {
                    None
                };
                KvCommand::Keys { prefix }
            }
            _ => unreachable!(),
        };
        Ok(Statement::Kv(cmd))
    }

    fn parse_string_lit(&mut self, context: &str) -> Result<String, DbError> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::StringLiteral(s) => {
                self.advance();
                Ok(s)
            }
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected single-quoted string for {context}, found {}",
                    other.description()
                ),
                tok.span,
            )),
        }
    }

    fn parse_ident(&mut self, context: &str) -> Result<String, DbError> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Identifier(name) => {
                self.advance();
                Ok(name)
            }
            ref k if k.is_keyword() => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Reserved keyword {} cannot be used as {context}",
                    k.description()
                ),
                tok.span,
            )),
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!("Expected {context}, found {}", other.description()),
                tok.span,
            )),
        }
    }

    fn parse_create_table_body(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Table)?;
        let if_not_exists = if self.eat_ident_eq("if") {
            self.expect(TokenKind::Not)?;
            self.expect_ident_eq("exists")?;
            true
        } else {
            false
        };
        let table_name = self.parse_ident("table name")?;
        self.expect(TokenKind::LParen)?;

        if self.peek().kind == TokenKind::RParen {
            let tok = self.peek();
            return Err(DbError::with_span(
                ErrorKind::InvalidSchema,
                "CREATE TABLE must define at least one column",
                tok.span,
            ));
        }

        let mut columns: Vec<ColumnDef> = Vec::new();
        let mut table_fks: Vec<(String, ForeignKeySpec)> = Vec::new();
        loop {
            if self.peek().kind == TokenKind::Foreign {
                self.advance();
                self.expect(TokenKind::Key)?;
                self.expect(TokenKind::LParen)?;
                let col_name = self.parse_ident("foreign key column name")?;
                self.expect(TokenKind::RParen)?;
                let fk = self.parse_references_clause()?;
                table_fks.push((col_name, fk));
            } else {
                columns.push(self.parse_column_definition()?);
            }
            if self.peek().kind == TokenKind::Comma {
                self.advance();
                if self.peek().kind == TokenKind::RParen {
                    let tok = self.peek();
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        "Trailing comma in CREATE TABLE column list is not allowed",
                        tok.span,
                    ));
                }
            } else {
                break;
            }
        }

        self.expect(TokenKind::RParen)?;

        for (col_name, fk) in table_fks {
            let Some(col) = columns.iter_mut().find(|c| c.name == col_name) else {
                return Err(DbError::new(
                    ErrorKind::ColumnNotFound,
                    format!(
                        "FOREIGN KEY references unknown column '{col_name}' in table '{table_name}'"
                    ),
                ));
            };
            if col.foreign_key.is_some() {
                return Err(DbError::new(
                    ErrorKind::InvalidSchema,
                    format!("Column '{col_name}' already has a FOREIGN KEY constraint"),
                ));
            }
            col.foreign_key = Some(fk);
        }

        Ok(Statement::CreateTable(CreateTableStmt {
            table_name,
            if_not_exists,
            columns,
        }))
    }

    fn parse_drop_table_body(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Table)?;
        let if_exists = if self.eat_ident_eq("if") {
            self.expect_ident_eq("exists")?;
            true
        } else {
            false
        };
        let table_name = self.parse_ident("table name")?;
        Ok(Statement::DropTable(DropTableStmt {
            table_name,
            if_exists,
        }))
    }

    fn parse_alter_table(&mut self) -> Result<Statement, DbError> {
        self.expect_ident_eq("alter")?;
        self.expect(TokenKind::Table)?;
        let table_name = self.parse_ident("table name")?;
        let action = if self.eat_ident_eq("rename") {
            if self.eat_ident_eq("to") {
                let new_name = self.parse_ident("new table name")?;
                AlterTableAction::RenameTable { new_name }
            } else {
                let _ = self.eat_ident_eq("column");
                let old_name = self.parse_ident("existing column name")?;
                self.expect_ident_eq("to")?;
                let new_name = self.parse_ident("new column name")?;
                AlterTableAction::RenameColumn { old_name, new_name }
            }
        } else if self.eat_ident_eq("add") {
            let _ = self.eat_ident_eq("column");
            let column = self.parse_column_definition()?;
            AlterTableAction::AddColumn { column }
        } else if self.peek().kind == TokenKind::Drop {
            self.advance();
            let _ = self.eat_ident_eq("column");
            let column_name = self.parse_ident("column name to drop")?;
            AlterTableAction::DropColumn { column_name }
        } else {
            let tok = self.peek();
            return Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected RENAME TO, ADD [COLUMN], RENAME [COLUMN], or DROP [COLUMN] after ALTER TABLE, found {}",
                    tok.kind.description()
                ),
                tok.span,
            ));
        };
        Ok(Statement::AlterTable(AlterTableStmt { table_name, action }))
    }

    fn parse_references_clause(&mut self) -> Result<ForeignKeySpec, DbError> {
        self.expect(TokenKind::References)?;
        let ref_table = self.parse_ident("referenced table name")?;
        self.expect(TokenKind::LParen)?;
        let ref_column = self.parse_ident("referenced column name")?;
        self.expect(TokenKind::RParen)?;
        let mut on_delete = OnDeleteAction::Restrict;
        if self.peek().kind == TokenKind::On {
            self.advance();
            self.expect(TokenKind::Delete)?;
            if self.eat_ident_eq("cascade") {
                on_delete = OnDeleteAction::Cascade;
            } else if self.eat_ident_eq("restrict") {
                on_delete = OnDeleteAction::Restrict;
            } else {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::UnsupportedSyntax,
                    format!(
                        "Unsupported ON DELETE action {}; supported actions are RESTRICT and CASCADE",
                        tok.kind.description()
                    ),
                    tok.span,
                ));
            }
        }
        Ok(ForeignKeySpec {
            ref_table,
            ref_column,
            on_delete,
        })
    }

    fn parse_column_definition(&mut self) -> Result<ColumnDef, DbError> {
        let name = self.parse_ident("column name")?;
        let data_type = self.parse_data_type()?;
        let mut not_null = false;
        let mut primary_key = false;
        let mut unique = false;
        let mut default = None;
        let mut check = None;
        let mut foreign_key = None;

        loop {
            match &self.peek().kind {
                TokenKind::Not => {
                    let span = self.peek().span;
                    if not_null {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate NOT NULL constraint on column '{name}'"),
                            span,
                        ));
                    }
                    self.advance();
                    self.expect(TokenKind::Null)?;
                    not_null = true;
                }
                TokenKind::Primary => {
                    let span = self.peek().span;
                    if primary_key {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate PRIMARY KEY constraint on column '{name}'"),
                            span,
                        ));
                    }
                    self.advance();
                    self.expect(TokenKind::Key)?;
                    primary_key = true;
                }
                TokenKind::References => {
                    let span = self.peek().span;
                    if foreign_key.is_some() {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate REFERENCES constraint on column '{name}'"),
                            span,
                        ));
                    }
                    foreign_key = Some(self.parse_references_clause()?);
                }
                TokenKind::Identifier(word) if word == "unique" => {
                    let span = self.peek().span;
                    if unique {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate UNIQUE constraint on column '{name}'"),
                            span,
                        ));
                    }
                    self.advance();
                    unique = true;
                }
                TokenKind::Identifier(word) if word == "default" => {
                    let span = self.peek().span;
                    if default.is_some() {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate DEFAULT constraint on column '{name}'"),
                            span,
                        ));
                    }
                    self.advance();
                    default = Some(self.parse_literal()?);
                }
                TokenKind::Identifier(word) if word == "check" => {
                    let span = self.peek().span;
                    if check.is_some() {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!("Duplicate CHECK constraint on column '{name}'"),
                            span,
                        ));
                    }
                    self.advance();
                    self.expect(TokenKind::LParen)?;
                    let pred = self.parse_predicate()?;
                    self.expect(TokenKind::RParen)?;
                    check = Some(pred);
                }
                TokenKind::Identifier(word) => {
                    let tok = self.peek();
                    return Err(DbError::with_span(
                        ErrorKind::UnsupportedSyntax,
                        format!(
                            "Unsupported column constraint '{word}'; supported constraints are PRIMARY KEY, NOT NULL, UNIQUE, DEFAULT, CHECK, and REFERENCES"
                        ),
                        tok.span,
                    ));
                }
                _ => break,
            }
        }

        Ok(ColumnDef {
            name,
            data_type,
            not_null: not_null || primary_key,
            primary_key,
            unique: unique || primary_key,
            default,
            check,
            foreign_key,
        })
    }

    fn parse_data_type(&mut self) -> Result<DataType, DbError> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Integer => {
                self.advance();
                Ok(DataType::Integer)
            }
            TokenKind::Text => {
                self.advance();
                Ok(DataType::Text)
            }
            TokenKind::Boolean => {
                self.advance();
                Ok(DataType::Boolean)
            }
            TokenKind::Identifier(word) => Err(DbError::with_span(
                ErrorKind::UnsupportedSyntax,
                format!(
                    "Unsupported data type '{word}'; supported types are INTEGER, TEXT, and BOOLEAN"
                ),
                tok.span,
            )),
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected column type (INTEGER, TEXT, BOOLEAN), found {}",
                    other.description()
                ),
                tok.span,
            )),
        }
    }

    fn parse_insert(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Insert)?;
        self.expect(TokenKind::Into)?;
        let table_name = self.parse_ident("table name")?;

        let columns = if self.peek().kind == TokenKind::LParen {
            self.advance();
            if self.peek().kind == TokenKind::RParen {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    "INSERT column list cannot be empty",
                    tok.span,
                ));
            }
            let mut cols = Vec::new();
            loop {
                cols.push(self.parse_ident("column name")?);
                if self.peek().kind == TokenKind::Comma {
                    self.advance();
                    if self.peek().kind == TokenKind::RParen {
                        let tok = self.peek();
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            "Trailing comma in INSERT column list is not allowed",
                            tok.span,
                        ));
                    }
                } else {
                    break;
                }
            }
            self.expect(TokenKind::RParen)?;
            Some(cols)
        } else {
            None
        };

        self.expect(TokenKind::Values)?;
        let mut rows = Vec::new();
        loop {
            self.expect(TokenKind::LParen)?;
            if self.peek().kind == TokenKind::RParen {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    "INSERT VALUES list cannot be empty",
                    tok.span,
                ));
            }

            let mut values = Vec::new();
            loop {
                values.push(self.parse_literal()?);
                if self.peek().kind == TokenKind::Comma {
                    self.advance();
                    if self.peek().kind == TokenKind::RParen {
                        let tok = self.peek();
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            "Trailing comma in INSERT VALUES list is not allowed",
                            tok.span,
                        ));
                    }
                } else {
                    break;
                }
            }
            self.expect(TokenKind::RParen)?;
            rows.push(values);

            if self.peek().kind == TokenKind::Comma {
                self.advance();
                if self.peek().kind != TokenKind::LParen {
                    let tok = self.peek();
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        format!(
                            "Expected '(' for next INSERT row tuple after ',', found {}",
                            tok.kind.description()
                        ),
                        tok.span,
                    ));
                }
            } else {
                break;
            }
        }

        Ok(Statement::Insert(InsertStmt {
            table_name,
            columns,
            rows,
        }))
    }

    fn parse_column_ref(&mut self, context: &str) -> Result<ColumnRef, DbError> {
        let first = self.parse_ident(context)?;
        if self.peek().kind == TokenKind::Dot {
            self.advance();
            let col = self.parse_ident(context)?;
            Ok(ColumnRef::qualified(first, col))
        } else {
            Ok(ColumnRef::unqualified(first))
        }
    }

    fn parse_aggregate_func(&self) -> Option<AggregateFunc> {
        let TokenKind::Identifier(word) = &self.peek().kind else {
            return None;
        };
        let next_is_lparen = self
            .tokens
            .get(self.pos + 1)
            .is_some_and(|t| t.kind == TokenKind::LParen);
        if !next_is_lparen {
            return None;
        }
        match word.as_str() {
            "count" => Some(AggregateFunc::Count),
            "sum" => Some(AggregateFunc::Sum),
            "avg" => Some(AggregateFunc::Avg),
            "min" => Some(AggregateFunc::Min),
            "max" => Some(AggregateFunc::Max),
            _ => None,
        }
    }

    fn parse_aggregate_call(
        &mut self,
        func: AggregateFunc,
    ) -> Result<(Option<ColumnRef>, bool), DbError> {
        self.advance(); // function name
        self.expect(TokenKind::LParen)?;
        let mut distinct = false;
        let arg = if self.peek().kind == TokenKind::Star {
            if func != AggregateFunc::Count {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    format!(
                        "{}(*) is not valid; only COUNT(*) accepts '*'",
                        func.as_sql()
                    ),
                    tok.span,
                ));
            }
            self.advance();
            None
        } else {
            if self.eat_ident_eq("distinct") {
                distinct = true;
            }
            Some(self.parse_column_ref("column name in aggregate argument")?)
        };
        self.expect(TokenKind::RParen)?;
        Ok((arg, distinct))
    }

    fn parse_optional_alias(&mut self) -> Result<Option<String>, DbError> {
        if self.eat_ident_eq("as") {
            Ok(Some(self.parse_ident("alias name")?))
        } else {
            Ok(None)
        }
    }

    fn parse_optional_table_alias(&mut self) -> Result<Option<String>, DbError> {
        if self.eat_ident_eq("as") {
            return Ok(Some(self.parse_ident("table alias")?));
        }
        if let TokenKind::Identifier(word) = &self.peek().kind
            && !matches!(
                word.as_str(),
                "left"
                    | "right"
                    | "full"
                    | "cross"
                    | "natural"
                    | "outer"
                    | "group"
                    | "having"
                    | "union"
                    | "intersect"
                    | "except"
                    | "window"
            )
        {
            return Ok(Some(self.parse_ident("table alias")?));
        }
        Ok(None)
    }

    fn parse_select(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Select)?;
        let distinct = self.eat_ident_eq("distinct");

        let mut items = Vec::new();
        loop {
            if self.peek().kind == TokenKind::Star {
                self.advance();
                items.push(SelectExpr::Wildcard { table: None });
            } else if let Some(func) = self.parse_aggregate_func() {
                let (arg, agg_distinct) = self.parse_aggregate_call(func)?;
                let alias = self.parse_optional_alias()?;
                items.push(SelectExpr::Aggregate {
                    func,
                    arg,
                    distinct: agg_distinct,
                    alias,
                });
            } else {
                let first = self.parse_ident("column name")?;
                if self.peek().kind == TokenKind::Dot {
                    self.advance();
                    if self.peek().kind == TokenKind::Star {
                        self.advance();
                        items.push(SelectExpr::Wildcard { table: Some(first) });
                    } else {
                        let col_name = self.parse_ident("column name")?;
                        let alias = self.parse_optional_alias()?;
                        items.push(SelectExpr::Column {
                            col: ColumnRef::qualified(first, col_name),
                            alias,
                        });
                    }
                } else {
                    let alias = self.parse_optional_alias()?;
                    items.push(SelectExpr::Column {
                        col: ColumnRef::unqualified(first),
                        alias,
                    });
                }
            }
            if self.peek().kind == TokenKind::Comma {
                self.advance();
            } else {
                break;
            }
        }

        self.expect(TokenKind::From)?;
        let table_name = self.parse_ident("table name")?;
        let table_alias = self.parse_optional_table_alias()?;

        let mut joins = Vec::new();
        loop {
            let join_type = if self.peek().kind == TokenKind::Inner {
                self.advance();
                self.expect(TokenKind::Join)?;
                JoinType::Inner
            } else if self.peek().kind == TokenKind::Join {
                self.advance();
                JoinType::Inner
            } else if self.eat_ident_eq("left") {
                let _ = self.eat_ident_eq("outer");
                self.expect(TokenKind::Join)?;
                JoinType::Left
            } else if self.peek_ident_eq("right")
                || self.peek_ident_eq("full")
                || self.peek_ident_eq("cross")
            {
                let tok = self.peek();
                let label = match &tok.kind {
                    TokenKind::Identifier(w) => w.to_ascii_uppercase(),
                    other => other.description(),
                };
                return Err(DbError::with_span(
                    ErrorKind::UnsupportedSyntax,
                    format!(
                        "{label} JOIN is not supported yet; supported joins are INNER JOIN and LEFT [OUTER] JOIN"
                    ),
                    tok.span,
                ));
            } else {
                break;
            };

            let join_table = self.parse_ident("joined table name")?;
            let join_alias = self.parse_optional_table_alias()?;
            self.expect(TokenKind::On)?;
            let on = self.parse_predicate()?;
            joins.push(JoinClause {
                join_type,
                table_name: join_table,
                alias: join_alias,
                on,
            });
        }

        let predicate = if self.peek().kind == TokenKind::Where {
            self.advance();
            Some(self.parse_predicate()?)
        } else {
            None
        };

        let group_by = if self.eat_ident_eq("group") {
            self.expect(TokenKind::By)?;
            let mut cols = Vec::new();
            loop {
                cols.push(self.parse_column_ref("column name in GROUP BY")?);
                if self.peek().kind == TokenKind::Comma {
                    self.advance();
                } else {
                    break;
                }
            }
            cols
        } else {
            Vec::new()
        };

        let having = if self.eat_ident_eq("having") {
            Some(self.parse_having_or(0)?)
        } else {
            None
        };

        let order_by = if self.peek().kind == TokenKind::Order {
            self.advance();
            self.expect(TokenKind::By)?;
            let mut order_items = Vec::new();
            loop {
                let column = self.parse_column_ref("column name in ORDER BY")?;
                let descending = match self.peek().kind {
                    TokenKind::Asc => {
                        self.advance();
                        false
                    }
                    TokenKind::Desc => {
                        self.advance();
                        true
                    }
                    _ => false,
                };
                order_items.push(OrderByItem { column, descending });
                if self.peek().kind == TokenKind::Comma {
                    self.advance();
                } else {
                    break;
                }
            }
            order_items
        } else {
            Vec::new()
        };

        let limit = if self.peek().kind == TokenKind::Limit {
            self.advance();
            Some(self.parse_non_negative_usize("LIMIT")?)
        } else {
            None
        };

        let offset = if self.peek().kind == TokenKind::Offset {
            self.advance();
            Some(self.parse_non_negative_usize("OFFSET")?)
        } else {
            None
        };

        Ok(Statement::Select(SelectStmt {
            distinct,
            table_name,
            table_alias,
            joins,
            items,
            predicate,
            group_by,
            having,
            order_by,
            limit,
            offset,
        }))
    }

    fn parse_having_or(&mut self, depth: usize) -> Result<HavingPredicate, DbError> {
        self.check_predicate_depth(depth)?;
        let mut left = self.parse_having_and(depth + 1)?;
        while self.peek().kind == TokenKind::Or {
            self.advance();
            let right = self.parse_having_and(depth + 1)?;
            left = HavingPredicate::Or {
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_having_and(&mut self, depth: usize) -> Result<HavingPredicate, DbError> {
        self.check_predicate_depth(depth)?;
        let mut left = self.parse_having_not(depth + 1)?;
        while self.peek().kind == TokenKind::And {
            self.advance();
            let right = self.parse_having_not(depth + 1)?;
            left = HavingPredicate::And {
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_having_not(&mut self, depth: usize) -> Result<HavingPredicate, DbError> {
        self.check_predicate_depth(depth)?;
        if self.peek().kind == TokenKind::Not {
            self.advance();
            let inner = self.parse_having_not(depth + 1)?;
            return Ok(HavingPredicate::Not {
                expr: Box::new(inner),
            });
        }
        self.parse_having_primary(depth + 1)
    }

    fn parse_having_primary(&mut self, depth: usize) -> Result<HavingPredicate, DbError> {
        self.check_predicate_depth(depth)?;
        if self.peek().kind == TokenKind::LParen {
            self.advance();
            let inner = self.parse_having_or(depth + 1)?;
            self.expect(TokenKind::RParen)?;
            return Ok(inner);
        }
        let expr = if let Some(func) = self.parse_aggregate_func() {
            let (arg, distinct) = self.parse_aggregate_call(func)?;
            HavingExpr::Aggregate {
                func,
                arg,
                distinct,
            }
        } else {
            HavingExpr::Column(self.parse_column_ref("column or aggregate in HAVING")?)
        };

        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Is => {
                self.advance();
                let negated = if self.peek().kind == TokenKind::Not {
                    self.advance();
                    true
                } else {
                    false
                };
                self.expect(TokenKind::Null)?;
                Ok(HavingPredicate::IsNull { expr, negated })
            }
            TokenKind::Eq
            | TokenKind::NotEq
            | TokenKind::Lt
            | TokenKind::LtEq
            | TokenKind::Gt
            | TokenKind::GtEq => {
                let op = self.parse_compare_op()?;
                let literal = self.parse_literal()?;
                Ok(HavingPredicate::Compare {
                    left: expr,
                    op,
                    literal,
                })
            }
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected comparison operator or IS [NOT] NULL in HAVING, found {}",
                    other.description()
                ),
                tok.span,
            )),
        }
    }

    fn parse_compare_op(&mut self) -> Result<CompareOp, DbError> {
        let tok = self.peek().clone();
        let op = match tok.kind {
            TokenKind::Eq => CompareOp::Eq,
            TokenKind::NotEq => CompareOp::NotEq,
            TokenKind::Lt => CompareOp::Lt,
            TokenKind::LtEq => CompareOp::LtEq,
            TokenKind::Gt => CompareOp::Gt,
            TokenKind::GtEq => CompareOp::GtEq,
            other => {
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    format!(
                        "Expected comparison operator, found {}",
                        other.description()
                    ),
                    tok.span,
                ));
            }
        };
        self.advance();
        Ok(op)
    }

    fn parse_non_negative_usize(&mut self, clause: &str) -> Result<usize, DbError> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::IntegerLiteral(n) if n >= 0 => {
                self.advance();
                usize::try_from(n).map_err(|_| {
                    DbError::with_span(
                        ErrorKind::LimitExceeded,
                        format!("{clause} value '{n}' exceeds platform range"),
                        tok.span,
                    )
                })
            }
            TokenKind::IntegerLiteral(n) => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!("{clause} requires a non-negative integer, found '{n}'"),
                tok.span,
            )),
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected non-negative integer after {clause}, found {}",
                    other.description()
                ),
                tok.span,
            )),
        }
    }

    fn parse_update(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Update)?;
        let table_name = self.parse_ident("table name")?;
        self.expect(TokenKind::Set)?;

        let mut assignments = Vec::new();
        loop {
            let column = self.parse_ident("column name")?;
            self.expect(TokenKind::Eq)?;
            let literal = self.parse_literal()?;
            assignments.push(Assignment { column, literal });
            if self.peek().kind == TokenKind::Comma {
                self.advance();
            } else {
                break;
            }
        }

        if self.peek().kind != TokenKind::Where {
            let tok = self.peek();
            return Err(DbError::with_span(
                ErrorKind::UnsupportedSyntax,
                "UPDATE without a WHERE clause is not supported to prevent accidental bulk updates",
                tok.span,
            ));
        }
        self.advance();
        let predicate = self.parse_predicate()?;

        Ok(Statement::Update(UpdateStmt {
            table_name,
            assignments,
            predicate,
        }))
    }

    fn parse_delete(&mut self) -> Result<Statement, DbError> {
        self.expect(TokenKind::Delete)?;
        self.expect(TokenKind::From)?;
        let table_name = self.parse_ident("table name")?;

        if self.peek().kind != TokenKind::Where {
            let tok = self.peek();
            return Err(DbError::with_span(
                ErrorKind::UnsupportedSyntax,
                "DELETE without a WHERE clause is not supported to prevent accidental bulk deletes",
                tok.span,
            ));
        }
        self.advance();
        let predicate = self.parse_predicate()?;

        Ok(Statement::Delete(DeleteStmt {
            table_name,
            predicate,
        }))
    }

    fn parse_predicate(&mut self) -> Result<Predicate, DbError> {
        self.parse_or_predicate(0)
    }

    fn parse_or_predicate(&mut self, depth: usize) -> Result<Predicate, DbError> {
        self.check_predicate_depth(depth)?;
        let mut left = self.parse_and_predicate(depth + 1)?;
        while self.peek().kind == TokenKind::Or {
            self.advance();
            let right = self.parse_and_predicate(depth + 1)?;
            left = Predicate::Or {
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_and_predicate(&mut self, depth: usize) -> Result<Predicate, DbError> {
        self.check_predicate_depth(depth)?;
        let mut left = self.parse_not_predicate(depth + 1)?;
        while self.peek().kind == TokenKind::And {
            self.advance();
            let right = self.parse_not_predicate(depth + 1)?;
            left = Predicate::And {
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_not_predicate(&mut self, depth: usize) -> Result<Predicate, DbError> {
        self.check_predicate_depth(depth)?;
        if self.peek().kind == TokenKind::Not {
            self.advance();
            let inner = self.parse_not_predicate(depth + 1)?;
            return Ok(Predicate::Not {
                expr: Box::new(inner),
            });
        }
        self.parse_primary_predicate(depth + 1)
    }

    fn parse_primary_predicate(&mut self, depth: usize) -> Result<Predicate, DbError> {
        self.check_predicate_depth(depth)?;
        if self.peek().kind == TokenKind::LParen {
            self.advance();
            let inner = self.parse_or_predicate(depth + 1)?;
            self.expect(TokenKind::RParen)?;
            return Ok(inner);
        }

        let column = self.parse_column_ref("column name in predicate")?;

        // Handle optional NOT before LIKE / IN / BETWEEN
        if self.peek().kind == TokenKind::Not {
            let next_is_pred_op = self.tokens.get(self.pos + 1).is_some_and(|t| {
                matches!(
                    &t.kind,
                    TokenKind::Identifier(w) if matches!(w.as_str(), "like" | "in" | "between")
                )
            });
            if next_is_pred_op {
                self.advance(); // consume NOT
                return self.parse_postfix_predicate(column, true);
            }
        }

        if self.peek_ident_eq("like") || self.peek_ident_eq("in") || self.peek_ident_eq("between") {
            return self.parse_postfix_predicate(column, false);
        }

        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Is => {
                self.advance();
                let negated = if self.peek().kind == TokenKind::Not {
                    self.advance();
                    true
                } else {
                    false
                };
                self.expect(TokenKind::Null)?;
                Ok(Predicate::IsNull { column, negated })
            }
            TokenKind::Eq
            | TokenKind::NotEq
            | TokenKind::Lt
            | TokenKind::LtEq
            | TokenKind::Gt
            | TokenKind::GtEq => {
                let op = self.parse_compare_op()?;
                if matches!(self.peek().kind, TokenKind::Identifier(_)) {
                    let right = self.parse_column_ref("right-hand column in comparison")?;
                    Ok(Predicate::CompareColumns {
                        left: column,
                        op,
                        right,
                    })
                } else {
                    let literal = self.parse_literal()?;
                    Ok(Predicate::Compare {
                        column,
                        op,
                        literal,
                    })
                }
            }
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected comparison operator (=, !=, <>, <, <=, >, >=), LIKE, IN, BETWEEN, or IS [NOT] NULL, found {}",
                    other.description()
                ),
                tok.span,
            )),
        }
    }

    fn parse_postfix_predicate(
        &mut self,
        column: ColumnRef,
        negated: bool,
    ) -> Result<Predicate, DbError> {
        if self.eat_ident_eq("like") {
            let pat_tok = self.peek().clone();
            let pattern = match pat_tok.kind {
                TokenKind::StringLiteral(s) => {
                    self.advance();
                    s
                }
                other => {
                    return Err(DbError::with_span(
                        ErrorKind::ParseError,
                        format!(
                            "Expected string pattern after LIKE, found {}",
                            other.description()
                        ),
                        pat_tok.span,
                    ));
                }
            };
            let escape = if self.eat_ident_eq("escape") {
                let esc_tok = self.peek().clone();
                match esc_tok.kind {
                    TokenKind::StringLiteral(s) => {
                        let mut chars = s.chars();
                        let ch = chars.next().ok_or_else(|| {
                            DbError::with_span(
                                ErrorKind::ParseError,
                                "ESCAPE string must be exactly one character",
                                esc_tok.span,
                            )
                        })?;
                        if chars.next().is_some() {
                            return Err(DbError::with_span(
                                ErrorKind::ParseError,
                                "ESCAPE string must be exactly one character",
                                esc_tok.span,
                            ));
                        }
                        self.advance();
                        Some(ch)
                    }
                    other => {
                        return Err(DbError::with_span(
                            ErrorKind::ParseError,
                            format!(
                                "Expected single-character string after ESCAPE, found {}",
                                other.description()
                            ),
                            esc_tok.span,
                        ));
                    }
                }
            } else {
                None
            };
            Ok(Predicate::Like {
                column,
                pattern,
                escape,
                negated,
            })
        } else if self.eat_ident_eq("in") {
            self.expect(TokenKind::LParen)?;
            if self.peek().kind == TokenKind::RParen {
                let tok = self.peek();
                return Err(DbError::with_span(
                    ErrorKind::ParseError,
                    "IN (...) list cannot be empty",
                    tok.span,
                ));
            }
            let mut list = Vec::new();
            loop {
                if list.len() >= MAX_IN_LIST_ITEMS {
                    return Err(DbError::with_span(
                        ErrorKind::LimitExceeded,
                        format!("IN (...) list exceeds maximum of {MAX_IN_LIST_ITEMS} items"),
                        self.peek().span,
                    ));
                }
                list.push(self.parse_literal()?);
                if self.peek().kind == TokenKind::Comma {
                    self.advance();
                } else {
                    break;
                }
            }
            self.expect(TokenKind::RParen)?;
            Ok(Predicate::InList {
                column,
                list,
                negated,
            })
        } else if self.eat_ident_eq("between") {
            let low = self.parse_literal()?;
            self.expect(TokenKind::And)?;
            let high = self.parse_literal()?;
            Ok(Predicate::Between {
                column,
                low,
                high,
                negated,
            })
        } else {
            let tok = self.peek();
            Err(DbError::with_span(
                ErrorKind::ParseError,
                format!(
                    "Expected LIKE, IN, or BETWEEN, found {}",
                    tok.kind.description()
                ),
                tok.span,
            ))
        }
    }

    fn check_predicate_depth(&self, depth: usize) -> Result<(), DbError> {
        if depth > MAX_PREDICATE_DEPTH {
            return Err(DbError::with_span(
                ErrorKind::LimitExceeded,
                format!("WHERE predicate exceeds maximum nesting depth of {MAX_PREDICATE_DEPTH}"),
                self.peek().span,
            ));
        }
        Ok(())
    }

    fn parse_literal(&mut self) -> Result<Literal, DbError> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::IntegerLiteral(n) => {
                self.advance();
                Ok(Literal::Integer(n))
            }
            TokenKind::StringLiteral(s) => {
                self.advance();
                Ok(Literal::Text(s))
            }
            TokenKind::True => {
                self.advance();
                Ok(Literal::Boolean(true))
            }
            TokenKind::False => {
                self.advance();
                Ok(Literal::Boolean(false))
            }
            TokenKind::Null => {
                self.advance();
                Ok(Literal::Null)
            }
            other => Err(DbError::with_span(
                ErrorKind::ParseError,
                format!("Expected literal value, found {}", other.description()),
                tok.span,
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_create_insert_select_update_delete() {
        let create = parse_sql(
            "CREATE TABLE students (student_id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, active BOOLEAN);",
        )
        .unwrap();
        assert_eq!(create.kind_name(), "CREATE TABLE");

        let insert =
            parse_sql("INSERT INTO students (student_id, full_name) VALUES (1, 'Amina');").unwrap();
        assert_eq!(insert.kind_name(), "INSERT");

        let select = parse_sql("SELECT full_name FROM students WHERE student_id = 1").unwrap();
        assert_eq!(select.kind_name(), "SELECT");

        let update = parse_sql(
            "UPDATE students SET full_name = 'Bilal', active = TRUE WHERE student_id = 1;",
        )
        .unwrap();
        assert_eq!(update.kind_name(), "UPDATE");

        let delete = parse_sql("DELETE FROM students WHERE active IS NULL;").unwrap();
        assert_eq!(delete.kind_name(), "DELETE");
    }

    #[test]
    fn rejects_invalid_and_unsupported_forms() {
        assert_eq!(
            parse_sql("CREATE TABLE notes ();").unwrap_err().kind,
            ErrorKind::InvalidSchema
        );
        assert_eq!(
            parse_sql("CREATE TABLE select (id INTEGER);")
                .unwrap_err()
                .kind,
            ErrorKind::ParseError
        );
        assert_eq!(
            parse_sql("CREATE TABLE notes (id FLOAT);")
                .unwrap_err()
                .kind,
            ErrorKind::UnsupportedSyntax
        );
        assert_eq!(
            parse_sql("CREATE TABLE notes (id INTEGER,);")
                .unwrap_err()
                .kind,
            ErrorKind::ParseError
        );
        assert_eq!(
            parse_sql("UPDATE records SET name = 'X';")
                .unwrap_err()
                .kind,
            ErrorKind::UnsupportedSyntax
        );
        assert_eq!(
            parse_sql("DELETE FROM records;").unwrap_err().kind,
            ErrorKind::UnsupportedSyntax
        );
        assert_eq!(
            parse_sql("SELECT * FROM records UNION SELECT * FROM records;")
                .unwrap_err()
                .kind,
            ErrorKind::UnsupportedSyntax
        );
        assert_eq!(
            parse_sql(
                "INSERT INTO records VALUES (1, 'A', TRUE, 1); DELETE FROM records WHERE id = 1;"
            )
            .unwrap_err()
            .kind,
            ErrorKind::ParseError
        );
        assert_eq!(
            parse_sql("SELECT * FROM records r extra_garbage;")
                .unwrap_err()
                .kind,
            ErrorKind::ParseError
        );
        assert_eq!(
            parse_sql("VACUUM records;").unwrap_err().kind,
            ErrorKind::UnsupportedSyntax
        );
    }
}
