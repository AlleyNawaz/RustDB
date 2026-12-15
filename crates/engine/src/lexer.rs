use crate::error::{DbError, ErrorKind, Span};
use crate::types::{
    MAX_IDENTIFIER_BYTES, MAX_SCRIPT_BYTES, MAX_SCRIPT_STATEMENTS, MAX_SQL_BYTES, MAX_TEXT_BYTES,
};
use serde::{Deserialize, Serialize};

/// Lexical token kinds produced by the hand-written RustDB SQL lexer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum TokenKind {
    // Supported P0 keywords
    Create,
    Table,
    Insert,
    Into,
    Values,
    Select,
    From,
    Where,
    Update,
    Set,
    Delete,
    Integer,
    Text,
    Boolean,
    Not,
    Null,
    Primary,
    Key,
    True,
    False,
    Is,

    // Reserved keywords for explicit unsupported-syntax diagnostics
    And,
    Or,
    Drop,
    Order,
    By,
    Asc,
    Desc,
    Limit,
    Offset,
    Explain,
    Inner,
    Join,
    On,
    Foreign,
    References,

    // Identifiers and literals
    Identifier(String),
    IntegerLiteral(i64),
    StringLiteral(String),

    // Punctuation
    LParen,
    RParen,
    Comma,
    Dot,
    Semicolon,
    Star,

    // Comparison operators
    Eq,
    NotEq,
    Lt,
    LtEq,
    Gt,
    GtEq,

    Eof,
}

impl TokenKind {
    pub fn is_keyword(&self) -> bool {
        matches!(
            self,
            Self::Create
                | Self::Table
                | Self::Insert
                | Self::Into
                | Self::Values
                | Self::Select
                | Self::From
                | Self::Where
                | Self::Update
                | Self::Set
                | Self::Delete
                | Self::Integer
                | Self::Text
                | Self::Boolean
                | Self::Not
                | Self::Null
                | Self::Primary
                | Self::Key
                | Self::True
                | Self::False
                | Self::Is
                | Self::And
                | Self::Or
                | Self::Drop
                | Self::Order
                | Self::By
                | Self::Asc
                | Self::Desc
                | Self::Limit
                | Self::Offset
                | Self::Explain
                | Self::Inner
                | Self::Join
                | Self::On
                | Self::Foreign
                | Self::References
        )
    }

    pub fn description(&self) -> String {
        match self {
            Self::Create => "CREATE".to_string(),
            Self::Table => "TABLE".to_string(),
            Self::Insert => "INSERT".to_string(),
            Self::Into => "INTO".to_string(),
            Self::Values => "VALUES".to_string(),
            Self::Select => "SELECT".to_string(),
            Self::From => "FROM".to_string(),
            Self::Where => "WHERE".to_string(),
            Self::Update => "UPDATE".to_string(),
            Self::Set => "SET".to_string(),
            Self::Delete => "DELETE".to_string(),
            Self::Integer => "INTEGER".to_string(),
            Self::Text => "TEXT".to_string(),
            Self::Boolean => "BOOLEAN".to_string(),
            Self::Not => "NOT".to_string(),
            Self::Null => "NULL".to_string(),
            Self::Primary => "PRIMARY".to_string(),
            Self::Key => "KEY".to_string(),
            Self::True => "TRUE".to_string(),
            Self::False => "FALSE".to_string(),
            Self::Is => "IS".to_string(),
            Self::And => "AND".to_string(),
            Self::Or => "OR".to_string(),
            Self::Drop => "DROP".to_string(),
            Self::Order => "ORDER".to_string(),
            Self::By => "BY".to_string(),
            Self::Asc => "ASC".to_string(),
            Self::Desc => "DESC".to_string(),
            Self::Limit => "LIMIT".to_string(),
            Self::Offset => "OFFSET".to_string(),
            Self::Explain => "EXPLAIN".to_string(),
            Self::Inner => "INNER".to_string(),
            Self::Join => "JOIN".to_string(),
            Self::On => "ON".to_string(),
            Self::Foreign => "FOREIGN".to_string(),
            Self::References => "REFERENCES".to_string(),
            Self::Identifier(name) => format!("identifier '{name}'"),
            Self::IntegerLiteral(n) => format!("integer '{n}'"),
            Self::StringLiteral(_) => "string literal".to_string(),
            Self::LParen => "'('".to_string(),
            Self::RParen => "')'".to_string(),
            Self::Comma => "','".to_string(),
            Self::Dot => "'.'".to_string(),
            Self::Semicolon => "';'".to_string(),
            Self::Star => "'*'".to_string(),
            Self::Eq => "'='".to_string(),
            Self::NotEq => "'!='".to_string(),
            Self::Lt => "'<'".to_string(),
            Self::LtEq => "'<='".to_string(),
            Self::Gt => "'>'".to_string(),
            Self::GtEq => "'>='".to_string(),
            Self::Eof => "end of input".to_string(),
        }
    }
}

/// Token with its byte span in the source SQL string.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Token {
    pub kind: TokenKind,
    pub span: Span,
}

impl Token {
    pub const fn new(kind: TokenKind, start: usize, end: usize) -> Self {
        Self {
            kind,
            span: Span::new(start, end),
        }
    }
}

/// Tokenizes a single SQL input string into a stream ending with `TokenKind::Eof`.
///
/// Lexical rules:
/// - Keywords are ASCII case-insensitive.
/// - Unquoted identifiers are ASCII `[A-Za-z_][A-Za-z0-9_]*` canonicalized to lowercase.
/// - Single-quoted text literals decode doubled quotes (`''`) to `'` and preserve backslashes literally.
/// - Single-line `--` comments outside strings are skipped until newline or EOF.
/// - Signed 64-bit integer literals (`i64::MIN..=i64::MAX`) are parsed strictly without overflow.
pub fn tokenize(input: &str) -> Result<Vec<Token>, DbError> {
    if input.len() > MAX_SQL_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("SQL input exceeds maximum length of {MAX_SQL_BYTES} bytes"),
        ));
    }

    let mut tokens = Vec::new();
    let mut iter = input.char_indices().peekable();

    while let Some(&(start, ch)) = iter.peek() {
        if ch == '\0' {
            return Err(DbError::with_span(
                ErrorKind::LexError,
                "NUL byte is not permitted in SQL input",
                Span::new(start, start + 1),
            ));
        }

        if ch.is_ascii_whitespace() {
            iter.next();
            continue;
        }

        match ch {
            '(' => {
                iter.next();
                tokens.push(Token::new(TokenKind::LParen, start, start + 1));
            }
            ')' => {
                iter.next();
                tokens.push(Token::new(TokenKind::RParen, start, start + 1));
            }
            ',' => {
                iter.next();
                tokens.push(Token::new(TokenKind::Comma, start, start + 1));
            }
            '.' => {
                iter.next();
                tokens.push(Token::new(TokenKind::Dot, start, start + 1));
            }
            ';' => {
                iter.next();
                tokens.push(Token::new(TokenKind::Semicolon, start, start + 1));
            }
            '*' => {
                iter.next();
                tokens.push(Token::new(TokenKind::Star, start, start + 1));
            }
            '=' => {
                iter.next();
                tokens.push(Token::new(TokenKind::Eq, start, start + 1));
            }
            '!' => {
                iter.next();
                match iter.peek() {
                    Some(&(next_idx, '=')) => {
                        iter.next();
                        tokens.push(Token::new(TokenKind::NotEq, start, next_idx + 1));
                    }
                    _ => {
                        return Err(DbError::with_span(
                            ErrorKind::LexError,
                            "Unexpected '!'; use '!=' or '<>' for inequality comparison",
                            Span::new(start, start + 1),
                        ));
                    }
                }
            }
            '<' => {
                iter.next();
                match iter.peek() {
                    Some(&(next_idx, '=')) => {
                        iter.next();
                        tokens.push(Token::new(TokenKind::LtEq, start, next_idx + 1));
                    }
                    Some(&(next_idx, '>')) => {
                        iter.next();
                        tokens.push(Token::new(TokenKind::NotEq, start, next_idx + 1));
                    }
                    _ => {
                        tokens.push(Token::new(TokenKind::Lt, start, start + 1));
                    }
                }
            }
            '>' => {
                iter.next();
                match iter.peek() {
                    Some(&(next_idx, '=')) => {
                        iter.next();
                        tokens.push(Token::new(TokenKind::GtEq, start, next_idx + 1));
                    }
                    _ => {
                        tokens.push(Token::new(TokenKind::Gt, start, start + 1));
                    }
                }
            }
            '+' => {
                return Err(DbError::with_span(
                    ErrorKind::UnsupportedSyntax,
                    "Arithmetic operator '+' is not supported in RustDB SQL subset",
                    Span::new(start, start + 1),
                ));
            }
            '/' => {
                iter.next();
                if matches!(iter.peek(), Some(&(_, '*'))) {
                    return Err(DbError::with_span(
                        ErrorKind::UnsupportedSyntax,
                        "Block comments '/* ... */' are not supported; use '--' line comments",
                        Span::new(start, start + 2),
                    ));
                }
                return Err(DbError::with_span(
                    ErrorKind::UnsupportedSyntax,
                    "Arithmetic operator '/' is not supported in RustDB SQL subset",
                    Span::new(start, start + 1),
                ));
            }
            '-' => {
                iter.next();
                match iter.peek() {
                    Some(&(_, '-')) => {
                        // Skip single-line comment until newline or EOF.
                        iter.next();
                        while let Some(&(_, c)) = iter.peek() {
                            iter.next();
                            if c == '\n' {
                                break;
                            }
                        }
                    }
                    Some(&(_, next_ch)) if next_ch.is_ascii_digit() => {
                        let mut end = start + 1;
                        while let Some(&(idx, c)) = iter.peek() {
                            if c.is_ascii_digit() {
                                iter.next();
                                end = idx + 1;
                            } else {
                                break;
                            }
                        }
                        if let Some(&(bad_idx, bad_ch)) = iter.peek()
                            && (bad_ch.is_ascii_alphabetic() || bad_ch == '_' || bad_ch == '.')
                        {
                            return Err(DbError::with_span(
                                ErrorKind::LexError,
                                format!(
                                    "Invalid numeric literal near '{}'",
                                    &input[start..=bad_idx]
                                ),
                                Span::new(start, bad_idx + bad_ch.len_utf8()),
                            ));
                        }
                        let raw = &input[start..end];
                        let parsed = raw.parse::<i64>().map_err(|_| {
                            DbError::with_span(
                                ErrorKind::LexError,
                                format!("Integer literal '{raw}' overflows 64-bit signed range"),
                                Span::new(start, end),
                            )
                        })?;
                        tokens.push(Token::new(TokenKind::IntegerLiteral(parsed), start, end));
                    }
                    _ => {
                        return Err(DbError::with_span(
                            ErrorKind::UnsupportedSyntax,
                            "Standalone '-' or subtraction is not supported; attach '-' directly to digits for negative integers",
                            Span::new(start, start + 1),
                        ));
                    }
                }
            }
            '0'..='9' => {
                let mut end = start;
                while let Some(&(idx, c)) = iter.peek() {
                    if c.is_ascii_digit() {
                        iter.next();
                        end = idx + 1;
                    } else {
                        break;
                    }
                }
                if let Some(&(bad_idx, bad_ch)) = iter.peek()
                    && (bad_ch.is_ascii_alphabetic() || bad_ch == '_' || bad_ch == '.')
                {
                    return Err(DbError::with_span(
                        ErrorKind::LexError,
                        format!("Invalid numeric literal near '{}'", &input[start..=bad_idx]),
                        Span::new(start, bad_idx + bad_ch.len_utf8()),
                    ));
                }
                let raw = &input[start..end];
                let parsed = raw.parse::<i64>().map_err(|_| {
                    DbError::with_span(
                        ErrorKind::LexError,
                        format!("Integer literal '{raw}' overflows 64-bit signed range"),
                        Span::new(start, end),
                    )
                })?;
                tokens.push(Token::new(TokenKind::IntegerLiteral(parsed), start, end));
            }
            '\'' => {
                iter.next();
                let mut text = String::new();
                let mut closed = false;
                let mut end = input.len();
                while let Some((idx, c)) = iter.next() {
                    if c == '\0' {
                        return Err(DbError::with_span(
                            ErrorKind::LexError,
                            "NUL byte is not permitted inside string literals",
                            Span::new(idx, idx + 1),
                        ));
                    }
                    if c == '\'' {
                        if let Some(&(_, '\'')) = iter.peek() {
                            iter.next();
                            text.push('\'');
                        } else {
                            closed = true;
                            end = idx + 1;
                            break;
                        }
                    } else {
                        text.push(c);
                    }
                    if text.len() > MAX_TEXT_BYTES {
                        return Err(DbError::with_span(
                            ErrorKind::LimitExceeded,
                            format!(
                                "String literal exceeds maximum length of {MAX_TEXT_BYTES} bytes"
                            ),
                            Span::new(start, idx + c.len_utf8()),
                        ));
                    }
                }
                if !closed {
                    return Err(DbError::with_span(
                        ErrorKind::LexError,
                        "Unterminated single-quoted string literal",
                        Span::new(start, input.len()),
                    ));
                }
                tokens.push(Token::new(TokenKind::StringLiteral(text), start, end));
            }
            c if c.is_ascii_alphabetic() || c == '_' => {
                let mut end = start;
                while let Some(&(idx, ch2)) = iter.peek() {
                    if ch2.is_ascii_alphanumeric() || ch2 == '_' {
                        iter.next();
                        end = idx + 1;
                    } else {
                        break;
                    }
                }
                let raw = &input[start..end];
                let lower = raw.to_ascii_lowercase();
                let kind = match lower.as_str() {
                    "create" => TokenKind::Create,
                    "table" => TokenKind::Table,
                    "insert" => TokenKind::Insert,
                    "into" => TokenKind::Into,
                    "values" => TokenKind::Values,
                    "select" => TokenKind::Select,
                    "from" => TokenKind::From,
                    "where" => TokenKind::Where,
                    "update" => TokenKind::Update,
                    "set" => TokenKind::Set,
                    "delete" => TokenKind::Delete,
                    "integer" => TokenKind::Integer,
                    "text" => TokenKind::Text,
                    "boolean" => TokenKind::Boolean,
                    "not" => TokenKind::Not,
                    "null" => TokenKind::Null,
                    "primary" => TokenKind::Primary,
                    "key" => TokenKind::Key,
                    "true" => TokenKind::True,
                    "false" => TokenKind::False,
                    "is" => TokenKind::Is,
                    "and" => TokenKind::And,
                    "or" => TokenKind::Or,
                    "drop" => TokenKind::Drop,
                    "order" => TokenKind::Order,
                    "by" => TokenKind::By,
                    "asc" => TokenKind::Asc,
                    "desc" => TokenKind::Desc,
                    "limit" => TokenKind::Limit,
                    "offset" => TokenKind::Offset,
                    "explain" => TokenKind::Explain,
                    "inner" => TokenKind::Inner,
                    "join" => TokenKind::Join,
                    "on" => TokenKind::On,
                    "foreign" => TokenKind::Foreign,
                    "references" => TokenKind::References,
                    _ => {
                        if lower.len() > MAX_IDENTIFIER_BYTES {
                            return Err(DbError::with_span(
                                ErrorKind::LimitExceeded,
                                format!(
                                    "Identifier exceeds maximum length of {MAX_IDENTIFIER_BYTES} bytes"
                                ),
                                Span::new(start, end),
                            ));
                        }
                        TokenKind::Identifier(lower)
                    }
                };
                tokens.push(Token::new(kind, start, end));
            }
            _ => {
                return Err(DbError::with_span(
                    ErrorKind::LexError,
                    format!("Unexpected character '{ch}' in SQL input"),
                    Span::new(start, start + ch.len_utf8()),
                ));
            }
        }
    }

    tokens.push(Token::new(TokenKind::Eof, input.len(), input.len()));
    Ok(tokens)
}

/// Splits a multi-statement `.rsql` script into individual SQL statements while respecting
/// single-quoted literals (`''` escapes) and `--` line comments.
pub fn split_sql_statements(script: &str) -> Result<Vec<String>, DbError> {
    if script.len() > MAX_SCRIPT_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("SQL script exceeds maximum size of {MAX_SCRIPT_BYTES} bytes"),
        ));
    }

    let mut statements = Vec::new();
    let mut current = String::new();
    let mut chars = script.char_indices().peekable();
    let mut in_string = false;
    let mut string_start = 0usize;

    while let Some((idx, ch)) = chars.next() {
        if ch == '\0' {
            return Err(DbError::with_span(
                ErrorKind::LexError,
                "NUL byte is not permitted in SQL script",
                Span::new(idx, idx + 1),
            ));
        }

        if in_string {
            current.push(ch);
            if ch == '\'' {
                if let Some(&(_, '\'')) = chars.peek() {
                    let (_, second) = chars.next().unwrap();
                    current.push(second);
                } else {
                    in_string = false;
                }
            }
            continue;
        }

        if ch == '\'' {
            in_string = true;
            string_start = idx;
            current.push(ch);
            continue;
        }

        if ch == '-' && matches!(chars.peek(), Some(&(_, '-'))) {
            chars.next();
            for (cidx, c) in chars.by_ref() {
                if c == '\0' {
                    return Err(DbError::with_span(
                        ErrorKind::LexError,
                        "NUL byte is not permitted in SQL script",
                        Span::new(cidx, cidx + 1),
                    ));
                }
                if c == '\n' {
                    current.push('\n');
                    break;
                }
            }
            continue;
        }

        if ch == ';' {
            let trimmed = current.trim();
            if !trimmed.is_empty() {
                if statements.len() >= MAX_SCRIPT_STATEMENTS {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!(
                            "SQL script exceeds maximum limit of {MAX_SCRIPT_STATEMENTS} statements"
                        ),
                    ));
                }
                statements.push(format!("{trimmed};"));
            }
            current.clear();
            continue;
        }

        current.push(ch);
    }

    if in_string {
        return Err(DbError::with_span(
            ErrorKind::LexError,
            "Unterminated single-quoted string literal in SQL script",
            Span::new(string_start, script.len()),
        ));
    }

    let trimmed = current.trim();
    if !trimmed.is_empty() {
        if statements.len() >= MAX_SCRIPT_STATEMENTS {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("SQL script exceeds maximum limit of {MAX_SCRIPT_STATEMENTS} statements"),
            ));
        }
        statements.push(trimmed.to_string());
    }

    Ok(statements)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenizes_select_with_operators_and_case_folding() {
        let tokens = tokenize("sElEcT NAME, id FrOm RECORDS WhErE ID <> 2;").unwrap();
        let kinds: Vec<TokenKind> = tokens.into_iter().map(|t| t.kind).collect();
        assert_eq!(
            kinds,
            vec![
                TokenKind::Select,
                TokenKind::Identifier("name".to_string()),
                TokenKind::Comma,
                TokenKind::Identifier("id".to_string()),
                TokenKind::From,
                TokenKind::Identifier("records".to_string()),
                TokenKind::Where,
                TokenKind::Identifier("id".to_string()),
                TokenKind::NotEq,
                TokenKind::IntegerLiteral(2),
                TokenKind::Semicolon,
                TokenKind::Eof,
            ]
        );
    }

    #[test]
    fn tokenizes_i64_bounds_and_rejects_overflow() {
        let ok = tokenize("9223372036854775807 -9223372036854775808").unwrap();
        assert_eq!(ok[0].kind, TokenKind::IntegerLiteral(i64::MAX));
        assert_eq!(ok[1].kind, TokenKind::IntegerLiteral(i64::MIN));

        assert_eq!(
            tokenize("9223372036854775808").unwrap_err().kind,
            ErrorKind::LexError
        );
        assert_eq!(
            tokenize("-9223372036854775809").unwrap_err().kind,
            ErrorKind::LexError
        );
    }

    #[test]
    fn handles_escaped_quotes_semicolons_and_unicode() {
        let tokens = tokenize("'O''Brien' 'A; B' 'پاکستان — café' ''").unwrap();
        assert_eq!(
            tokens[0].kind,
            TokenKind::StringLiteral("O'Brien".to_string())
        );
        assert_eq!(tokens[1].kind, TokenKind::StringLiteral("A; B".to_string()));
        assert_eq!(
            tokens[2].kind,
            TokenKind::StringLiteral("پاکستان — café".to_string())
        );
        assert_eq!(tokens[3].kind, TokenKind::StringLiteral(String::new()));
    }

    #[test]
    fn rejects_isolated_bang_unknown_char_and_unterminated_string() {
        assert_eq!(
            tokenize("SELECT * FROM records WHERE id ! 1;")
                .unwrap_err()
                .kind,
            ErrorKind::LexError
        );
        assert_eq!(
            tokenize("SELECT @ FROM records;").unwrap_err().kind,
            ErrorKind::LexError
        );
        let err = tokenize("INSERT INTO records VALUES (4, 'Delta, TRUE, 10);").unwrap_err();
        assert_eq!(err.kind, ErrorKind::LexError);
        assert_eq!(err.span, Some(Span::new(31, 49)));
    }

    #[test]
    fn splits_scripts_without_breaking_semicolons_in_strings() {
        let script = "-- Seed comment\nINSERT INTO t VALUES (1, 'A; B');\nINSERT INTO t VALUES (2, 'O''Brien; C');";
        let stmts = split_sql_statements(script).unwrap();
        assert_eq!(stmts.len(), 2);
        assert_eq!(stmts[0], "INSERT INTO t VALUES (1, 'A; B');");
        assert_eq!(stmts[1], "INSERT INTO t VALUES (2, 'O''Brien; C');");
    }
}
