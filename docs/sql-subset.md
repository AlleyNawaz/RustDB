# RustDB SQL Subset Specification

RustDB implements a deliberate, strictly parsed SQL subset using an original hand-written lexer (`crates/engine/src/lexer.rs`) and recursive-descent parser (`crates/engine/src/parser.rs`). Unsupported syntax is always rejected before any state mutation rather than partially executed.

## 1. Supported Data Types and Literals

| Type | Internal Representation | Valid Literals | Notes |
|---|---|---|---|
| `INTEGER` | Signed 64-bit integer (`i64`) | `-9223372036854775808` to `9223372036854775807` | Strict; overflow rejected at lex time. Transported as exact strings over JSON/WASM. |
| `TEXT` | UTF-8 `String` | Single-quoted strings (`'O''Brien'`, `''`, Unicode) | Doubled apostrophe (`''`) escapes `'`. Backslash (`\`) is preserved literally. Max 64 KiB per value. |
| `BOOLEAN` | `bool` | `TRUE`, `FALSE` (case-insensitive) | Strict; integers (`0`/`1`/`2`) are never silently coerced to boolean. |
| `NULL` | `Value::Null` | `NULL` (case-insensitive) | Explicit missing value. Distinct from `''`, `0`, and `FALSE`. |

## 2. Formal Grammar (EBNF)

```text
statement  = ( create | insert | select | update | delete ) [ ';' ] EOF ;
create     = CREATE TABLE ident '(' column_def ( ',' column_def )* ')' ;
column_def = ident type { NOT NULL | PRIMARY KEY } ;
type       = INTEGER | TEXT | BOOLEAN ;
insert     = INSERT INTO ident [ '(' ident ( ',' ident )* ')' ]
             VALUES '(' literal ( ',' literal )* ')' ;
select     = SELECT ( '*' | ident ( ',' ident )* ) FROM ident [ WHERE predicate ] ;
update     = UPDATE ident SET assignment ( ',' assignment )* WHERE predicate ;
assignment = ident '=' literal ;
delete     = DELETE FROM ident WHERE predicate ;
predicate  = ident comparator literal
           | ident IS [ NOT ] NULL ;
comparator = '=' | '!=' | '<>' | '<' | '<=' | '>' | '>=' ;
literal    = signed_integer | single_quoted_text | TRUE | FALSE | NULL ;
```

## 3. Lexical and Semantic Rules

- **Keywords and identifiers:** Keywords are ASCII case-insensitive. Unquoted identifiers must match `[A-Za-z_][A-Za-z0-9_]*` (1 to 64 ASCII bytes) and are canonicalized to ASCII lowercase. Reserved SQL keywords cannot be used as unquoted identifiers.
- **Comments and whitespace:** Spaces, tabs, newlines, and `--` single-line comments outside string literals are skipped. Block comments (`/* ... */`) are rejected explicitly.
- **Single-statement boundary:** One optional trailing `;` is accepted. Trailing tokens or a second statement in a single query (`INSERT ...; DELETE ...;`) are rejected before any mutation.
- **String comparison:** Exact case-sensitive UTF-8 scalar comparison (`'Beta' != 'beta'`).
- **NULL comparison semantics:** Comparisons with `NULL` (`= NULL`, `!= NULL`, `> 10` on a `NULL` cell) evaluate to SQL-like unknown (non-matching). Use `IS NULL` or `IS NOT NULL` to match missing values.
- **Operator/type checks:** Validated before scanning any rows. Ordering operators (`<`, `<=`, `>`, `>=`) are supported for `INTEGER` and `TEXT`, and rejected with `type_mismatch` for `BOOLEAN`.
- **Projection and row ordering:** `SELECT` returns columns in query order (repeated projection columns are permitted) and scans rows in deterministic insertion order.
- **Required `WHERE` on mutations:** `UPDATE` and `DELETE` require a `WHERE` clause to prevent accidental full-table writes. Zero-match `UPDATE`/`DELETE` succeeds with `affected_rows = 0` without rewriting disk.
- **Atomicity of multi-row `UPDATE`:** Candidate rows are staged and validated as a whole before persistence; a multi-row `UPDATE` causing duplicate `PRIMARY KEY` values fails atomically with zero partial writes.

## 4. Explicitly Unsupported Syntax (Rejected Cleanly)

- Compound predicates (`AND`, `OR`, `NOT (...)`)
- Arithmetic expressions (`1 + 1`, `score * 2`) or functions (`COUNT(*)`, `LOWER(...)`)
- SQL `JOIN`, `ORDER BY`, `GROUP BY`, `HAVING`, `LIMIT`, subqueries, aliases
- `DROP TABLE`, `ALTER TABLE`, `CREATE INDEX`, `BEGIN` / `COMMIT` / `ROLLBACK`
- Engine-level `FOREIGN KEY`, `UNIQUE`, `CHECK`, `DEFAULT`, or `AUTO_INCREMENT` DDL clauses
- SQL `GRANT` / `REVOKE` (demonstrated in the independent MySQL reference in `mysql/06_dcl.sql`)

## 5. Structured Error Categories

| Error Code | Typical Cause |
|---|---|
| `empty_statement` | Blank SQL input |
| `lex_error` | Unterminated string, integer overflow, isolated `!`, unknown character `@`, NUL byte |
| `parse_error` | Missing parenthesis, trailing comma, trailing token, second statement |
| `unsupported_syntax` | `FLOAT`, `AND`/`OR`, `VACUUM`, arithmetic `+`, `UPDATE`/`DELETE` without `WHERE` |
| `table_not_found` / `table_already_exists` | Missing or duplicate table in catalog |
| `column_not_found` / `duplicate_column` | Unknown or repeated column name |
| `invalid_schema` | Empty column list, multiple primary keys, invalid identifier |
| `type_mismatch` | Implicit cast attempt (`id = '1'`, boolean `2`, `active > TRUE`) |
| `not_null_violation` | `NULL` in PK/`NOT NULL` column or omitted required column |
| `primary_key_violation` | Duplicate primary key on `INSERT` or `UPDATE` |
| `constraint_violation` | Positional value count mismatch or `UniversityService` application-level rule failure |
| `limit_exceeded` | Input > 64 KiB, text > 64 KiB, tables > 128, columns > 64, rows > 10,000, snapshot > 32 MiB |
| `permission_denied` | Simulated `Viewer` or `Editor` role blocked on parsed AST statement kind |
