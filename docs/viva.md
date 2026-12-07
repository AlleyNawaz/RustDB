# RustDB Viva Preparation Guide (50 Questions and Answers)

This guide covers core DBMS theory, Rust implementation internals, SQL processing, binary storage, MySQL comparison, and honest engineering boundaries. Every technical answer points directly to real RustDB files and functions so every team member can explain the full data path clearly during the individual viva.

**Academic integrity note:** Every team member must review the source files directly, run the commands locally, and speak honestly about their own contribution as well as the parts built with AI coding assistance.

---

## Section A: DBMS Fundamentals and Relational Modeling (Q1 to Q10)

**Q1. What is a DBMS, and how does an RDBMS differ from flat files?**
A DBMS manages structured data, metadata, integrity rules, and persistence through a consistent query interface. An RDBMS models data as relations (tables of rows and typed columns) connected by primary and foreign keys, preventing the duplication and update anomalies found in disconnected flat files.

**Q2. Why did you build RustDB from scratch instead of wrapping SQLite or MySQL?**
Wrapping SQLite hides how lexing, parsing, schema validation, execution, and binary file storage actually work. Building `crates/engine` directly in Rust lets us inspect and explain every byte on disk and every step of the query pipeline, while keeping MySQL strictly as an independent reference comparison.

**Q3. What is a metadata catalog, and where does it live in RustDB?**
A catalog stores table names, column names, data types, nullability, and primary-key flags. In RustDB, `Database` (`crates/engine/src/catalog.rs`) holds a deterministic `BTreeMap<String, Table>`, where each `Table` contains its `TableSchema` and `Vec<Row>`, and both catalog and rows are encoded together in the `.rdb` binary file.

**Q4. Explain the difference between a primary key, candidate key, and foreign key in the University schema.**
A primary key uniquely identifies each row and cannot be `NULL` (e.g., `students.student_id`). A candidate key is any minimal unique identifier (e.g., `students.email`, `departments.department_name`, and composite `(student_id, course_id, semester)` in `enrollments`). A foreign key references a parent primary key to maintain referential integrity (e.g., `students.department_id -> departments.department_id`).

**Q5. How does the `enrollments` table resolve a many-to-many relationship?**
One student can take many courses, and one course can enroll many students. Relational tables cannot store repeating lists directly in 1NF, so `enrollments` acts as a junction (associative) table with `student_id` and `course_id` foreign keys plus `semester` and `status`.

**Q6. Walk through 1NF, 2NF, and 3NF for your University schema.**
- **1NF:** Every column holds one atomic scalar value (no comma-separated course lists).
- **2NF:** No non-prime attribute depends on a proper subset of a candidate key. In `enrollments`, `status` depends on the full composite candidate key `(student_id, course_id, semester)`; student details live in `students` and course details live in `courses`.
- **3NF:** No non-key attribute is transitively dependent on a key. `department_name` lives in `departments`, eliminating `student_id -> department_id -> department_name` and `course_id -> department_id -> department_name`.

**Q7. Why is having a numeric surrogate ID (`student_id`) not enough by itself to claim 3NF?**
3NF depends on functional dependencies across all attributes and candidate keys, not just having an integer ID. If `department_name` were stored inside `students`, the table would still have `student_id` as primary key, yet it would violate 3NF because `department_id -> department_name` is a transitive dependency.

**Q8. Distinguish DDL, DML, and DCL with concrete examples from your project.**
- **DDL (Data Definition Language):** Defines structure, e.g. `CREATE TABLE students (...)`.
- **DML (Data Manipulation Language):** Reads and modifies rows, e.g. `INSERT`, `SELECT`, `UPDATE`, `DELETE`.
- **DCL (Data Control Language):** Controls database access privileges, e.g. `GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost'` and `REVOKE SELECT` (demonstrated in `mysql/06_dcl.sql`).

**Q9. What is the difference between conceptual, logical, and physical database design?**
Conceptual design identifies entities, attributes, and relationships (the ERD in `docs/erd.md`). Logical design translates them into normalized relational tables, candidate keys, and constraints (`docs/normalization.md`). Physical design specifies exact storage types, byte layouts, and indexes (`RUSTDB01` in `docs/storage-format.md` and `InnoDB` DDL in `mysql/01_schema.sql`).

**Q10. Why do you enforce `PRIMARY KEY` and `NOT NULL` in the engine, while `FOREIGN KEY` and `UNIQUE` live in `UniversityService`?**
Our P0 proposal committed to engine-level `PRIMARY KEY`, `NOT NULL`, and strict typing in RustDB while labeling additional university relationship rules honestly as application-side validation (`crates/engine/src/service.rs`). Meanwhile, `mysql/01_schema.sql` shows full engine-level `FOREIGN KEY ... ON DELETE RESTRICT` and `UNIQUE` for direct comparison.

---

## Section B: Lexing, Parsing, AST, and SQL Semantics (Q11 to Q22)

**Q11. What does the lexer do, and where is it implemented?**
`tokenize()` in `crates/engine/src/lexer.rs` scans UTF-8 input safely with `char_indices()`, skips whitespace and `--` line comments, decodes doubled apostrophes (`''`) in single-quoted strings, matches longest comparison operators (`<=`, `>=`, `<>`, `!=`), parses `i64` literals, canonicalizes unquoted identifiers to ASCII lowercase, and attaches exact byte `Span { start, end }` to every token.

**Q12. Why does the lexer parse `-9223372036854775808` (`i64::MIN`) directly with the sign attached?**
Because positive `9223372036854775808` overflows `i64::MAX` (`9223372036854775807`). Reading `-` immediately followed by ASCII digits as one slice lets Rust's `str::parse::<i64>()` accept `i64::MIN` accurately while still rejecting `-9223372036854775809` as an overflow error.

**Q13. How does RustDB prevent UTF-8 slicing panics in the lexer?**
Instead of indexing raw byte offsets blindly, `lexer.rs` iterates using `input.char_indices().peekable()`, so every span boundary aligns strictly with valid UTF-8 character boundaries (verified with multi-byte Unicode input including Urdu and accented Latin text in `CORE-043`).

**Q14. What is an Abstract Syntax Tree (AST), and why build one instead of executing tokens directly?**
An AST (`Statement` enum in `crates/engine/src/ast.rs`) is a strongly typed tree representation of the parsed SQL command. Building an AST cleanly separates syntax checking (`parser.rs`) from role checks (`executor.rs`), schema validation (`validate.rs`), and execution, and makes it impossible to partially run malformed or trailing statements.

**Q15. Explain how your recursive-descent parser works.**
`Parser` (`crates/engine/src/parser.rs`) maintains a cursor (`pos`) over `&[Token]` with `peek()`, `advance()`, and `expect()` helpers, dispatching on the leading keyword to `parse_create_table`, `parse_insert`, `parse_select`, `parse_update`, or `parse_delete`, plus `parse_column_definition`, `parse_predicate`, and `parse_literal`. Every loop strictly advances or errors, and trailing tokens after an optional semicolon are rejected.

**Q16. How do you handle `INSERT ...; DELETE ...;` submitted as a single query?**
`parse_single_statement()` consumes at most one optional terminal semicolon and immediately errors with `ErrorKind::ParseError` if the next token is not `TokenKind::Eof`. Because parsing runs before execution, neither statement executes.

**Q17. How do you split multi-statement `.rsql` seed scripts without breaking `'A; B'`?**
`split_sql_statements()` in `crates/engine/src/lexer.rs` tracks single-quoted string state (including `''` escapes) and `--` comments, splitting only on semicolons outside strings rather than using naive `str::split(';')`.

**Q18. What is the difference between `parser.rs` and `validate.rs`?**
`parser.rs` checks syntax only without accessing the catalog or disk (e.g., missing parenthesis, reserved keyword as table name). `validate.rs` binds the AST against the actual `Database` catalog to verify that tables and columns exist, types match strictly, operators are valid for the column type, and `NOT NULL` / `PRIMARY KEY` constraints hold.

**Q19. How does RustDB evaluate `WHERE score = NULL` versus `WHERE score IS NULL`?**
Following SQL three-valued logic, any comparison (`=`, `!=`, `<`, `>`, etc.) where either side is `Value::Null` evaluates to unknown (false in `WHERE`), so `score = NULL` and `score != NULL` return zero rows (`CORE-012`, `CORE-013`). `IS NULL` and `IS NOT NULL` explicitly check `Value::is_null()` in `eval_predicate()`.

**Q20. Why does `SELECT id FROM records WHERE active > TRUE;` fail?**
`validate_predicate()` checks operator/type compatibility before scanning rows and rejects ordering operators (`<`, `<=`, `>`, `>=`) on `DataType::Boolean` with `ErrorKind::TypeMismatch` (`CORE-026`).

**Q21. Why do `UPDATE` and `DELETE` require a `WHERE` clause in RustDB?**
Requiring `WHERE` in `parse_update()` and `parse_delete()` prevents accidental full-table overwrites or wipes in an educational engine without `ROLLBACK` (`CORE-071`, `CORE-075`).

**Q22. How does RustDB handle `SELECT` projection and filtering internally?**
`execute_select()` resolves `Projection` to column indices (`validate_projection`), binds the optional `Predicate` (`validate_predicate`), performs a bounded linear scan over `table.rows` in insertion order, projects matching column values, records actual `rows_scanned` in `QueryTrace`, and never writes to disk.

---

## Section C: Execution, Validation, and Binary Storage (Q23 to Q35)

**Q23. What happens if a multi-row `UPDATE` causes a primary-key collision on the second matched row?**
`Engine::execute_with_role()` clones `self.db` into a candidate `Database`, applies all matched assignments to the candidate, and calls `table.validate_all_rows()` across the entire final table BEFORE saving (`CORE-066`). When the duplicate PK is detected, the candidate is discarded and neither disk nor in-memory state changes.

**Q24. Does a read-only `SELECT` or a zero-match `UPDATE`/`DELETE` rewrite the binary file?**
No. `SELECT` never calls `store.save()`, and `UPDATE`/`DELETE` skip `store.save()` whenever `matched == 0` / `deleted == 0`, verified via `store.write_count()` in `STORAGE-030` and `CORE-064`/`CORE-074`.

**Q25. Explain every field in the 20-byte `RUSTDB01` file header.**
Bytes `0..8`: ASCII magic `RUSTDB01` (`52 55 53 54 44 42 30 31`); bytes `8..10`: format version `u16` little-endian (`1`); bytes `10..12`: reserved flags `u16` LE (`0`); bytes `12..20`: `payload_len` `u64` LE declaring the exact byte length of the remaining payload (`crates/engine/src/codec.rs`).

**Q26. How are column constraints and cell values encoded in binary?**
Each column stores `type_tag` (`1` Integer, `2` Text, `3` Boolean) and `constraint_bits` (`bit 0` = nullable, `bit 1` = primary_key; PK forces nullable=0). Each row has a `record_len: u32` prefix followed by tagged cells: `0` = NULL (0 bytes), `1` = `i64` LE (8 bytes), `2` = `u32` len + UTF-8 bytes, `3` = `u8` (`0` or `1`).

**Q27. Why do you use little-endian byte order and `BTreeMap` in the codec?**
Explicit `to_le_bytes()` / `from_le_bytes()` guarantees identical portable binary files across CPUs (Apple Silicon arm64, x86_64, and wasm32). `BTreeMap` guarantees alphabetical deterministic table order instead of `HashMap`'s randomized hash iteration.

**Q28. How do you guard against corrupt or malicious `.rdb` files causing an out-of-memory crash?**
`read_bounded_file()` checks metadata size and reads via `file.take(MAX_SNAPSHOT_BYTES + 1)` (32 MiB limit). `decode_snapshot()` validates `payload_len == remaining`, caps counts against `MAX_TABLES` (128), `MAX_COLUMNS_PER_TABLE` (64), `MAX_ROWS_PER_TABLE` (10,000), and `remaining()` bytes before allocating any `Vec`, and verifies every byte offset and constraint (`STORAGE-001`..`STORAGE-023`).

**Q29. What is the purpose of your independent golden-bytes test in `codec.rs`?**
A roundtrip test alone (`decode(encode(db)) == db`) can miss matching bugs where both encoder and decoder make the same mistake (such as swapping version and flags). `golden_bytes_match_encoder_and_decode_exact_db` hand-assembles the expected bytes directly from the specification to verify exact layout compliance.

**Q30. Walk through the exact file I/O steps when RustDB saves a mutation on disk.**
In `write_atomic_replacement()` (`crates/engine/src/storage.rs`):
1. Encode candidate `Database` to bytes.
2. Create a unique sibling temporary file in the same directory using `OpenOptions::create_new(true)`.
3. `write_all()`, `flush()`, and `sync_all()` on the temp file, then close it.
4. Atomically replace the live target via `std::fs::rename(&temp_path, target)` (never deleting the original first).
5. `sync_all()` on the parent directory (Unix).
6. Only then swap `self.db = candidate` in memory.

**Q31. What happens if a disk write fails before rename versus after rename?**
Before rename (`WriteFault::FailBeforeWrite`, `WriteFault::FailBeforeRename`): the temp file is deleted, the original `.rdb` file is untouched, and `self.db` stays at the prior state. After rename (`WriteFault::FailAfterRenameSync`): the new file may already be live, so `NativeFileStore` sets `self.uncertain = true`, returns `ErrorKind::StorageUncertain`, and refuses further writes until reopened rather than falsely claiming rollback.

**Q32. How does RustDB prevent two processes from corrupting the same `.rdb` file simultaneously?**
`acquire_exclusive_lock()` opens a sibling `<db>.lock` file and calls Rust std's `File::try_lock()`. If another process already holds the lock, `open()`/`create()` fails immediately with `ErrorKind::StorageLocked`. When the owning process exits, the OS automatically releases the advisory lock (no stale lock deletion hazards).

**Q33. Why is RustDB's candidate-snapshot mechanism NOT full ACID?**
RustDB provides statement-level validation and atomic file replacement, not multi-statement `BEGIN`/`COMMIT`/`ROLLBACK` transactions, not write-ahead logging (WAL), not concurrent multi-writer isolation (MVCC/locking), and no claim of power-loss crash recovery across arbitrary filesystem/hardware caches.

**Q34. How do `backup` and `restore` protect against accidental data loss?**
`backup` uses `create_new(true)` (refusing silent overwrites), writes and `sync_all`s the snapshot, then decodes the written copy to verify integrity. `restore` fully decodes the source backup BEFORE touching the live file, requires `--confirm`, and supports `--safety-backup` to save the existing live file first.

**Q35. How does `rustdb-server` prevent path traversal and symlink attacks?**
`resolve_safe_db_path()` allows only ASCII `[A-Za-z0-9_-]{1,64}` names inside a canonicalized root, and `reject_symlink()` checks `symlink_metadata()` before opening, creating, writing, or backing up any file.

---

## Section D: Workbench GUI, Security, MySQL, Rust, and WASM (Q36 to Q50)

**Q36. Why did you choose Axum + vanilla HTML/CSS/JS instead of a heavy desktop toolkit or React bundler?**
Serving plain static HTML/CSS/ES modules from a minimal local Axum server (`crates/server`) keeps the presentation layer lightweight, dependency-free on the frontend, fast to audit, and directly reusable across both native `NativeFileStore` mode and the optional browser WebAssembly playground.

**Q37. How does the workbench transport 64-bit integers (`i64::MAX`, `i64::MIN`) without JavaScript precision loss?**
JavaScript `Number` loses integer precision above $2^{53} - 1$. RustDB converts `Value::Integer(i64)` into `WireValue::Integer { value: v.to_string() }` (`crates/engine/src/types.rs`), transmitting exact decimal strings over JSON/WASM so `9223372036854775807` and `-9223372036854775808` render identically (`GUI-045`, `GUI-046`).

**Q38. How does the GUI prevent XSS when a database cell contains `<img src=x onerror=alert(1)>`?**
`web/app.js` renders every table name, column name, typed cell value, and error message exclusively via DOM `textContent`, never `innerHTML`, and `rustdb-server` sets strict `Content-Security-Policy` and `X-Content-Type-Options: nosniff` headers (`GUI-084`).

**Q39. How does `rustdb-server` secure local endpoints against cross-origin browser requests?**
It binds strictly to loopback `127.0.0.1`, validates the `Host` header against loopback hosts, rejects non-loopback `Origin` headers on mutating requests, enforces a per-session `X-RustDB-Token` anti-CSRF header, and caps request bodies at 128 KiB (`crates/server/src/lib.rs`).

**Q40. How is the simulated `Viewer` / `Editor` / `Admin` role model enforced, and how does it differ from MySQL DCL?**
In `Engine::execute_with_role()`, the role check inspects the parsed `Statement` AST variant (`Viewer` permits only `Select`, `Editor` permits DML, `Admin` permits DDL + DML), so leading whitespace or mixed casing (`   iNsErT ...`) cannot bypass it. However, users can switch roles in the demo UI; it is classroom simulation, whereas MySQL `GRANT`/`REVOKE` authenticates distinct accounts (`'rustdb_viewer'@'localhost'`) with real server-enforced privileges (`ERROR 1142`).

**Q41. How does the Linked Enrollments view work in RustDB versus MySQL?**
MySQL executes a single native 5-table `INNER JOIN` (`mysql/04_relationships.sql`). RustDB's `UniversityService::list_linked_enrollments()` executes four genuine `SELECT` queries against the RustDB engine and joins them by ID in Rust, explicitly labeling the view as an application-side join and flagging any missing parent reference created via raw SQL.

**Q42. Summarize three concrete behavioral differences you verified between RustDB and MySQL `26.10.0`.**
1. RustDB rejects implicit casts (`WHERE id = '1'`, boolean `2`); MySQL coerces strings to numbers and aliases `BOOLEAN` to `TINYINT(1)`.
2. RustDB compares text with case-sensitive UTF-8 scalar equality (`'Beta' != 'beta'`); MySQL `utf8mb4_0900_ai_ci` defaults to case-insensitive equality.
3. MySQL enforces `FOREIGN KEY`, `UNIQUE`, `CHECK`, and `GRANT`/`REVOKE` natively in the server; RustDB enforces `PRIMARY KEY`, `NOT NULL`, and strict types in the core engine and university relationships in `UniversityService`.

**Q43. Explain how Rust's ownership, borrowing, and `Result`/`Option` helped build RustDB safely.**
`Result<T, DbError>` forces explicit error propagation at every lex, parse, validate, codec, and file I/O boundary (zero `.unwrap()` on user input). `Option` represents nullable values and missing catalog lookups cleanly without null-pointer dereferences. Cloning `Database` into a candidate before mutation uses Rust's ownership model so uncommitted mutations are automatically dropped on error. Zero `unsafe` Rust blocks were needed anywhere in the workspace.

**Q44. What is the difference between unit tests, integration tests, and process-restart tests in your suite?**
Unit tests (inside `crates/engine/src/*.rs`) verify isolated functions like `tokenize`, `parse_sql`, golden binary bytes, and fault injection. Integration tests (`crates/engine/tests/*.rs`, `crates/server/tests/server_api.rs`) test the full SQL pipeline across all 84 `CORE` and 84 `DISK` scenarios plus HTTP security. Process-restart tests (`crates/cli/tests/cli_and_restart.rs`) spawn independent OS child processes (`rustdb-cli`) to prove persisted `.rdb` bytes survive full process termination.

**Q45. How does the WebAssembly online demo work without rewriting RustDB in JavaScript?**
`crates/wasm` compiles the exact same `rustdb-engine` crate (with native `std::fs` gated out via `#[cfg(not(target_arch = "wasm32"))]`) to `wasm32-unknown-unknown` using `wasm-bindgen` and `wasm-pack`. `web/transport.js` calls the compiled Rust binary for every SQL query and binary snapshot encode/decode.

**Q46. What is the difference between native `.rdb` file storage and browser IndexedDB persistence?**
Native RustDB writes real `.rdb` files on your local filesystem using `NativeFileStore` (`std::fs` + `sync_all` + atomic `rename` + advisory file lock). The Vercel browser playground runs in a browser sandbox with no local filesystem access, so it stores the `RUSTDB01` snapshot bytes inside origin-scoped browser IndexedDB (isolated per browser profile, subject to browser quota/clearing, with Web Locks + revision compare-and-swap against competing tabs).

**Q47. What happens in the GUI if a network response is lost after clicking Run on an INSERT or UPDATE?**
`web/transport.js` raises a `TransportError` with `uncertain: true`, displays a warning banner stating that the write may have committed, and automatically refreshes catalog/table state rather than blindly retrying a potentially duplicate mutation (`SYSTEM-046`).

**Q48. How would you add B-tree indexing or engine-level `FOREIGN KEY` support in a future version?**
For engine-level foreign keys, extend `Column` / `TableSchema` (and bump snapshot format to `RUSTDB02`) to store `(ref_table, ref_column)`, validate referenced parents during `INSERT`/`UPDATE` and check child references during parent `DELETE`/`UPDATE` inside `validate.rs`/`executor.rs`. For indexing, maintain a secondary `BTreeMap<Value, Vec<usize>>` updated on every mutation or switch to fixed-size 4 KiB slotted pages with a persistent B+Tree.

**Q49. What are the main limitations you would report honestly to the instructor?**
No compound `AND`/`OR` predicates, no SQL `JOIN`/`ORDER BY`/`GROUP BY`, no `DROP TABLE` or `ALTER TABLE`, single-writer only (no concurrent multi-user transactions or MVCC), snapshot-level persistence rather than WAL/page buffer manager, and no native SQL authentication/DCL inside RustDB itself.

**Q50. How were responsibilities divided across Group 7, and how should each member prepare for the viva?**
Per the 11 November 2026 proposal plan:
- Storage engine, binary format, and disk primitives (`codec.rs`, `storage.rs`)
- Relational data modeling, ERD, 3NF normalization, and MySQL reference (`docs/erd.md`, `docs/normalization.md`, `mysql/*`)
- Lexing, AST parsing, validation, and query execution (`lexer.rs`, `ast.rs`, `parser.rs`, `validate.rs`, `executor.rs`)
- Workbench GUI, university demo, testing, documentation, and viva prep (`crates/server`, `web/*`, `crates/cli`, `docs/testing-report.md`)
Each member should trace one full query (`INSERT` or `UPDATE` with a constraint check) end-to-end across all three tiers and disclose AI-assisted implementation transparently according to course policy.
