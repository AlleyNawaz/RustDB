# RustDB Live Demonstration Script

This step-by-step script supports a 10 to 15 minute university classroom or viva demonstration using real verified commands and synthetic data.

## Prerequisites

- Stable Rust and Cargo installed (`rustc --version`, `cargo --version`).
- Optional: MySQL client/server only for Step 8 (RustDB itself runs with MySQL stopped).
- Work inside `/Users/alinawaz/Developer/Projects/rustdb` using a disposable `./runtime/` database path.

## Step 1: Start Native CLI and Show Clean Database Lifecycle

Create a fresh database and confirm it starts empty, then seed synthetic university records:

```bash
rm -rf ./runtime && mkdir -p ./runtime
cargo run --release -p rustdb-cli -- create ./runtime/demo_blank.rdb
cargo run --release -p rustdb-cli -- tables ./runtime/demo_blank.rdb
cargo run --release -p rustdb-cli -- seed ./runtime/university.rdb
cargo run --release -p rustdb-cli -- tables ./runtime/university.rdb
cargo run --release -p rustdb-cli -- schema ./runtime/university.rdb students
```

## Step 2: Launch the Native Local Workbench GUI

Start the loopback server backed by `./runtime/university.rdb` and open `http://127.0.0.1:3030`:

```bash
cargo run --release -p rustdb-server -- --db ./runtime/university.rdb --port 3030
```

Show the top bar (`Native Local File`, `university.rdb`, actual byte size), left Tables explorer (`courses`, `departments`, `enrollments`, `students`), Schema viewer, SQL Workbench, and right Engine Inspector.

## Step 3: DDL Creation and Invalid Schema Rejection

1. In SQL Workbench (with `Admin` role), run:
   ```sql
   CREATE TABLE lab_notes (note_id INTEGER PRIMARY KEY, title TEXT NOT NULL, archived BOOLEAN);
   ```
   Point out that `lab_notes` immediately appears in the left Tables explorer and that the Engine Inspector shows the parsed `create_table` AST and updated `RUSTDB01` file size.
2. Demonstrate invalid DDL rejection:
   ```sql
   CREATE TABLE bad_notes (id INTEGER, ID TEXT);
   ```
   Show the structured `[duplicate_column]` error and confirm the catalog did not change.

## Step 4: CRUD Operations and Confirmation Safeguard

1. Insert a synthetic row:
   ```sql
   INSERT INTO lab_notes VALUES (1, 'O''Brien Note', FALSE);
   ```
2. Query projected columns with `WHERE`:
   ```sql
   SELECT note_id, title FROM lab_notes WHERE archived = FALSE;
   ```
3. Update the row:
   ```sql
   UPDATE lab_notes SET title = 'Updated Note', archived = TRUE WHERE note_id = 1;
   ```
4. Delete with GUI confirmation:
   ```sql
   DELETE FROM lab_notes WHERE note_id = 1;
   ```
   Click **Cancel** first (confirm the row stays intact), then run again and click **Execute DELETE** (confirm 1 row deleted).

## Step 5: Engine Integrity Checks (PK, NOT NULL, Strict Types)

Demonstrate that invalid writes are rejected inside the Rust engine and never corrupt the file:
- Duplicate PK: `INSERT INTO departments VALUES (1, 'Duplicate Key');` -> `[primary_key_violation]`
- Missing required field: `INSERT INTO students VALUES (199, NULL, 'null@example.invalid', 1);` -> `[not_null_violation]`
- Strict type check: `SELECT * FROM students WHERE student_id = '101';` -> `[type_mismatch]`

## Step 6: University Records Management, Relationships, and Role Simulation

1. Open the **University Records** tab and show **Linked Enrollments** (10 synthetic records assembled from genuine RustDB `SELECT` queries).
2. Switch to **Enrollments**, add a valid enrollment (`1011`, student `102`, course `202`, `Fall 2026`, `Enrolled`), then attempt a duplicate `(102, 202, Fall 2026)` tuple to show the application-side `[constraint_violation]` check.
3. Switch to **Departments**, try deleting Department `1`, and show the application-side `RESTRICT` error (`referenced by 3 student(s) and 2 course(s)`). Explicitly state that foreign-key and unique-tuple rules live in `UniversityService` in RustDB P0, whereas MySQL enforces them inside InnoDB.
4. Switch **Demo Role** to `Viewer (Read-only)` and submit `INSERT INTO departments VALUES (99, 'Blocked');` in SQL Workbench to show server-side AST `[permission_denied]` rejection. Clarify that this is educational role simulation, not cryptographic authentication.

## Step 7: True Process-Restart Persistence and Binary Format Inspection

1. Stop `rustdb-server` completely (`Ctrl-C`).
2. Reopen the exact same `./runtime/university.rdb` binary file using a separate native process (`rustdb-cli`):
   ```bash
   cargo run --release -p rustdb-cli -- exec ./runtime/university.rdb "SELECT * FROM enrollments WHERE enrollment_id = 1011;"
   cargo run --release -p rustdb-cli -- inspect ./runtime/university.rdb
   ```
3. Point to the real `RUSTDB01` magic bytes (`52 55 53 54 44 42 30 31`), format version `1`, flags `0x0000`, `payload_len`, and deterministic table/row encoding.

## Step 8: Independent MySQL Reference Comparison and DCL

Show `mysql/01_schema.sql` through `mysql/06_dcl.sql` and `docs/mysql-comparison.md`:
- Point out InnoDB `FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT`, `UNIQUE`, `CHECK`, and multi-table `INNER JOIN`.
- Walk through the verified MySQL `26.10.0` DCL evidence: `GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost'`, successful `SELECT`, denied `INSERT` (`ERROR 1142`), `REVOKE SELECT`, and denied `SELECT` on reconnect (`ERROR 1142`).

## Step 9: Backup, Automated Tests, and Optional WebAssembly Playground

1. Create a verified backup and demonstrate overwrite protection:
   ```bash
   cargo run --release -p rustdb-cli -- backup ./runtime/university.rdb ./runtime/university_backup.rdb
   ```
2. Run automated verification:
   ```bash
   ./scripts/check-release.sh
   ```
3. If presenting the optional Vercel WebAssembly playground, explain clearly that it compiles the exact same pure-Rust `rustdb-engine` to `wasm32-unknown-unknown` and stores `RUSTDB01` bytes in browser-local IndexedDB (isolated per browser profile, not native disk storage or a shared server database).

## Step 10: Reset Disposable State Safely

To reset the demo file cleanly without losing data, restore from the verified backup or re-seed a fresh path:

```bash
cargo run --release -p rustdb-cli -- restore ./runtime/university_backup.rdb ./runtime/university.rdb --confirm
```
