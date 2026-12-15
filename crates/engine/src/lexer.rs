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

/// Exact source-located SQL statement boundary produced by RustDB's lexer-compatible splitter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SqlStatementSpan {
    /// 0-based statement index in the script.
    pub index: usize,
    /// Exact statement slice from the original document (preserving internal comments/newlines
    /// so parser UTF-8 byte spans map directly back via `start_byte + local_span.start`).
    pub sql: String,
    /// UTF-8 byte offset in the original document where the first executable token starts.
    pub start_byte: usize,
    /// UTF-8 byte offset in the original document right after the trailing `;` (or last token).
    pub end_byte: usize,
    /// UTF-8 byte offset right after the last non-semicolon token of this statement.
    pub token_end_byte: usize,
    /// 1-based line number where the first executable token starts.
    pub start_line: usize,
    /// 1-based character column where the first executable token starts.
    pub start_col: usize,
    /// 1-based line number where the statement ends.
    pub end_line: usize,
    /// 1-based character column where the statement ends.
    pub end_col: usize,
    /// Whether the statement ended with an explicit `;`.
    pub has_semicolon: bool,
    /// Human-readable SQL command label (e.g. `SELECT`, `CREATE TABLE`, `INSERT`, `KV SET`).
    pub command: String,
    /// True when this statement is explicit transaction control (`BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`).
    pub is_tx_control: bool,
    /// False if parenthesis nesting `(` / `)` is unbalanced within this statement.
    pub parens_balanced: bool,
}

fn classify_sql_command(sql: &str) -> (String, bool) {
    let mut words: Vec<String> = Vec::with_capacity(3);
    let mut chars = sql.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch.is_ascii_whitespace() {
            continue;
        }
        if ch == '-' && matches!(chars.peek(), Some('-')) {
            chars.next();
            for c in chars.by_ref() {
                if c == '\n' {
                    break;
                }
            }
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == '_' {
            let mut w = String::new();
            w.push(ch.to_ascii_uppercase());
            while let Some(&nc) = chars.peek() {
                if nc.is_ascii_alphanumeric() || nc == '_' {
                    w.push(nc.to_ascii_uppercase());
                    chars.next();
                } else {
                    break;
                }
            }
            words.push(w);
            if words.len() >= 3 {
                break;
            }
        } else {
            break;
        }
    }

    let first = words.first().map(String::as_str).unwrap_or("SQL");
    let second = words.get(1).map(String::as_str).unwrap_or("");
    let third = words.get(2).map(String::as_str).unwrap_or("");

    let command = match (first, second, third) {
        ("CREATE", "TABLE", _) => "CREATE TABLE".to_string(),
        ("CREATE", "INDEX", _) => "CREATE INDEX".to_string(),
        ("CREATE", "UNIQUE", "INDEX") => "CREATE UNIQUE INDEX".to_string(),
        ("DROP", "TABLE", _) => "DROP TABLE".to_string(),
        ("DROP", "INDEX", _) => "DROP INDEX".to_string(),
        ("ALTER", "TABLE", _) => "ALTER TABLE".to_string(),
        ("KV", sub, _) if !sub.is_empty() => format!("KV {sub}"),
        ("ROLLBACK", "TO", _) => "ROLLBACK TO".to_string(),
        ("RELEASE", "SAVEPOINT", _) => "RELEASE SAVEPOINT".to_string(),
        (cmd, _, _) => cmd.to_string(),
    };

    let is_tx_control = matches!(
        first,
        "BEGIN" | "COMMIT" | "ROLLBACK" | "SAVEPOINT" | "RELEASE"
    );

    (command, is_tx_control)
}

/// Detects every SQL statement boundary in `script` using RustDB's exact lexical rules,
/// returning original document UTF-8 byte offsets and 1-based line/column positions.
///
/// Respects:
/// - Single-quoted string literals with doubled `''` escaping (semicolons inside strings never split)
/// - Double-quoted segments (never split mid-quote so the real lexer reports exact errors)
/// - `--` single-line comments (never start a statement and semicolons inside comments never split)
/// - `/* ... */` block spans (never split on internal semicolons so the real lexer reports exact unsupported syntax location)
/// - Nested parentheses, empty lines, multi-line statements, multiple statements on one line,
///   Unicode UTF-8 characters, and LF / CRLF / CR newlines.
pub fn split_sql_statement_spans(script: &str) -> Result<Vec<SqlStatementSpan>, DbError> {
    if script.len() > MAX_SCRIPT_BYTES {
        return Err(DbError::new(
            ErrorKind::LimitExceeded,
            format!("SQL script exceeds maximum size of {MAX_SCRIPT_BYTES} bytes"),
        ));
    }

    let mut statements = Vec::new();
    let mut chars = script.char_indices().peekable();

    let mut line = 1usize;
    let mut col = 1usize;

    let mut stmt_start: Option<(usize, usize, usize)> = None;
    let mut last_token_end: (usize, usize, usize) = (0, 1, 1);
    let mut paren_depth: i32 = 0;
    let mut paren_underflow = false;

    let mut in_single_quote = false;
    let mut single_quote_start = 0usize;
    let mut in_double_quote = false;
    let mut in_block_comment = false;

    while let Some((idx, ch)) = chars.next() {
        let ch_end = idx + ch.len_utf8();
        let ch_line = line;
        let ch_col = col;

        if ch == '\0' {
            return Err(DbError::with_span(
                ErrorKind::LexError,
                "NUL byte is not permitted in SQL script",
                Span::new(idx, ch_end),
            ));
        }

        // Compute line/col advancement after this character (handling \r\n as one newline).
        let advance_pos = |c: char,
                           peek: Option<&(usize, char)>,
                           cur_line: &mut usize,
                           cur_col: &mut usize|
         -> bool {
            if c == '\r' {
                if matches!(peek, Some(&(_, '\n'))) {
                    return true; // caller will consume '\n' too
                }
                *cur_line += 1;
                *cur_col = 1;
            } else if c == '\n' {
                *cur_line += 1;
                *cur_col = 1;
            } else {
                *cur_col += 1;
            }
            false
        };

        if in_single_quote {
            if ch == '\'' {
                if let Some(&(next_idx, '\'')) = chars.peek() {
                    chars.next();
                    col += 2;
                    last_token_end = (next_idx + 1, line, col);
                    continue;
                }
                in_single_quote = false;
                col += 1;
                last_token_end = (ch_end, line, col);
                continue;
            }
            if advance_pos(ch, chars.peek(), &mut line, &mut col) {
                let (nl_idx, _) = chars.next().unwrap();
                line += 1;
                col = 1;
                last_token_end = (nl_idx + 1, line, col);
            } else {
                last_token_end = (ch_end, line, col);
            }
            continue;
        }

        if in_double_quote {
            if ch == '"' {
                if let Some(&(next_idx, '"')) = chars.peek() {
                    chars.next();
                    col += 2;
                    last_token_end = (next_idx + 1, line, col);
                    continue;
                }
                in_double_quote = false;
                col += 1;
                last_token_end = (ch_end, line, col);
                continue;
            }
            if advance_pos(ch, chars.peek(), &mut line, &mut col) {
                let (nl_idx, _) = chars.next().unwrap();
                line += 1;
                col = 1;
                last_token_end = (nl_idx + 1, line, col);
            } else {
                last_token_end = (ch_end, line, col);
            }
            continue;
        }

        if in_block_comment {
            if ch == '*' && matches!(chars.peek(), Some(&(_, '/'))) {
                let (slash_idx, _) = chars.next().unwrap();
                in_block_comment = false;
                col += 2;
                last_token_end = (slash_idx + 1, line, col);
                continue;
            }
            if advance_pos(ch, chars.peek(), &mut line, &mut col) {
                let (nl_idx, _) = chars.next().unwrap();
                line += 1;
                col = 1;
                last_token_end = (nl_idx + 1, line, col);
            } else {
                last_token_end = (ch_end, line, col);
            }
            continue;
        }

        // Outside quotes and block comments: check whitespace
        if ch.is_ascii_whitespace() {
            if advance_pos(ch, chars.peek(), &mut line, &mut col) {
                chars.next();
                line += 1;
                col = 1;
            }
            continue;
        }

        // Single-line comment `--` (never starts a statement, never splits on `;`)
        if ch == '-' && matches!(chars.peek(), Some(&(_, '-'))) {
            chars.next();
            col += 2;
            while let Some((cidx, c)) = chars.next() {
                if c == '\0' {
                    return Err(DbError::with_span(
                        ErrorKind::LexError,
                        "NUL byte is not permitted in SQL script",
                        Span::new(cidx, cidx + 1),
                    ));
                }
                if c == '\r' {
                    if matches!(chars.peek(), Some(&(_, '\n'))) {
                        chars.next();
                    }
                    line += 1;
                    col = 1;
                    break;
                }
                if c == '\n' {
                    line += 1;
                    col = 1;
                    break;
                }
                col += 1;
            }
            continue;
        }

        // Statement terminator `;`
        if ch == ';' {
            col += 1;
            if let Some((sb, sl, sc)) = stmt_start {
                if statements.len() >= MAX_SCRIPT_STATEMENTS {
                    return Err(DbError::new(
                        ErrorKind::LimitExceeded,
                        format!(
                            "SQL script exceeds maximum limit of {MAX_SCRIPT_STATEMENTS} statements"
                        ),
                    ));
                }
                let slice = &script[sb..ch_end];
                let (command, is_tx_control) = classify_sql_command(slice);
                statements.push(SqlStatementSpan {
                    index: statements.len(),
                    sql: slice.to_string(),
                    start_byte: sb,
                    end_byte: ch_end,
                    token_end_byte: last_token_end.0,
                    start_line: sl,
                    start_col: sc,
                    end_line: ch_line,
                    end_col: ch_col + 1,
                    has_semicolon: true,
                    command,
                    is_tx_control,
                    parens_balanced: !paren_underflow && paren_depth == 0,
                });
            }
            stmt_start = None;
            paren_depth = 0;
            paren_underflow = false;
            continue;
        }

        // Any other non-whitespace, non-comment character starts/extends a statement.
        if stmt_start.is_none() {
            stmt_start = Some((idx, ch_line, ch_col));
        }

        if ch == '\'' {
            in_single_quote = true;
            single_quote_start = idx;
            col += 1;
            last_token_end = (ch_end, line, col);
            continue;
        }

        if ch == '"' {
            in_double_quote = true;
            col += 1;
            last_token_end = (ch_end, line, col);
            continue;
        }

        if ch == '/' && matches!(chars.peek(), Some(&(_, '*'))) {
            let (star_idx, _) = chars.next().unwrap();
            in_block_comment = true;
            col += 2;
            last_token_end = (star_idx + 1, line, col);
            continue;
        }

        if ch == '(' {
            paren_depth += 1;
        } else if ch == ')' {
            paren_depth -= 1;
            if paren_depth < 0 {
                paren_underflow = true;
            }
        }

        col += 1;
        last_token_end = (ch_end, line, col);
    }

    if in_single_quote {
        return Err(DbError::with_span(
            ErrorKind::LexError,
            "Unterminated single-quoted string literal in SQL script",
            Span::new(single_quote_start, script.len()),
        ));
    }

    if let Some((sb, sl, sc)) = stmt_start {
        if statements.len() >= MAX_SCRIPT_STATEMENTS {
            return Err(DbError::new(
                ErrorKind::LimitExceeded,
                format!("SQL script exceeds maximum limit of {MAX_SCRIPT_STATEMENTS} statements"),
            ));
        }
        let end_b = last_token_end.0;
        let slice = &script[sb..end_b];
        let (command, is_tx_control) = classify_sql_command(slice);
        statements.push(SqlStatementSpan {
            index: statements.len(),
            sql: slice.to_string(),
            start_byte: sb,
            end_byte: end_b,
            token_end_byte: end_b,
            start_line: sl,
            start_col: sc,
            end_line: last_token_end.1,
            end_col: last_token_end.2,
            has_semicolon: false,
            command,
            is_tx_control,
            parens_balanced: !paren_underflow && paren_depth == 0,
        });
    }

    Ok(statements)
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

    #[test]
    fn statement_spans_preserve_exact_document_offsets_across_comments_unicode_and_crlf() {
        let script = "-- leading comment; not a statement\r\nCREATE TABLE users (\r\n    id INTEGER PRIMARY KEY,\r\n    name TEXT -- inline; comment\r\n);\r\n\r\nINSERT INTO users VALUES (1, 'Ali; café 🚀'); SELECT * FROM users";
        let spans = split_sql_statement_spans(script).unwrap();
        assert_eq!(spans.len(), 3);

        assert_eq!(spans[0].command, "CREATE TABLE");
        assert_eq!(spans[0].start_line, 2);
        assert_eq!(spans[0].end_line, 5);
        assert!(spans[0].has_semicolon);
        assert!(spans[0].parens_balanced);
        assert_eq!(
            &script[spans[0].start_byte..spans[0].end_byte],
            spans[0].sql
        );

        assert_eq!(spans[1].command, "INSERT");
        assert_eq!(spans[1].start_line, 7);
        assert_eq!(spans[1].end_line, 7);
        assert_eq!(
            spans[1].sql,
            "INSERT INTO users VALUES (1, 'Ali; café 🚀');"
        );
        assert_eq!(
            &script[spans[1].start_byte..spans[1].end_byte],
            spans[1].sql
        );

        assert_eq!(spans[2].command, "SELECT");
        assert_eq!(spans[2].start_line, 7);
        assert_eq!(spans[2].end_line, 7);
        assert!(!spans[2].has_semicolon);
        assert_eq!(spans[2].sql, "SELECT * FROM users");
        assert_eq!(
            &script[spans[2].start_byte..spans[2].end_byte],
            spans[2].sql
        );
    }

    #[test]
    fn statement_spans_flag_tx_control_and_unbalanced_parens() {
        let script = "BEGIN;\nCREATE TABLE bad (id INTEGER;\nSELECT * FROM users;\nROLLBACK;";
        let spans = split_sql_statement_spans(script).unwrap();
        assert_eq!(spans.len(), 4);
        assert!(spans[0].is_tx_control);
        assert_eq!(spans[0].command, "BEGIN");
        assert!(!spans[1].parens_balanced);
        assert!(spans[2].parens_balanced);
        assert_eq!(spans[2].start_line, 3);
        assert!(spans[3].is_tx_control);
        assert_eq!(spans[3].command, "ROLLBACK");
    }
}
