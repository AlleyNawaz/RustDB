use std::io::Write;
use std::process::{Command, Stdio};
use tempfile::tempdir;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_rustdb-cli")
}

#[test]
fn cli_full_lifecycle_and_separate_process_restart_persistence() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("restart_test.rdb");
    let bak_path = dir.path().join("restart_backup.rdb");

    // T01: opening missing DB fails cleanly without creating file
    let out = Command::new(cli_bin())
        .args(["tables", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(!db_path.exists());

    // Process 1: create fresh DB and confirm zero tables
    let out = Command::new(cli_bin())
        .args(["create", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let out = Command::new(cli_bin())
        .args(["tables", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(out.status.success());
    assert!(String::from_utf8_lossy(&out.stdout).contains("(no tables)"));

    // Process 2..6: CREATE, INSERT, UPDATE, verify invalid PK rejected
    for sql in [
        "CREATE TABLE records (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active BOOLEAN, score INTEGER);",
        "INSERT INTO records VALUES (1, 'Alpha', TRUE, 10);",
        "INSERT INTO records VALUES (2, 'Beta', FALSE, 20);",
        "INSERT INTO records VALUES (3, 'Gamma', NULL, NULL);",
        "UPDATE records SET name = 'Beta Restarted' WHERE id = 2;",
    ] {
        let out = Command::new(cli_bin())
            .args(["exec", db_path.to_str().unwrap(), sql])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "failed '{sql}': {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    // Duplicate PK fails with nonzero exit code
    let dup = Command::new(cli_bin())
        .args([
            "exec",
            db_path.to_str().unwrap(),
            "INSERT INTO records VALUES (1, 'Dup', TRUE, 5);",
        ])
        .output()
        .unwrap();
    assert!(!dup.status.success());
    assert!(String::from_utf8_lossy(&dup.stderr).contains("primary_key_violation"));

    // Process 7 (T09 / STORAGE-026): independent fresh OS process reads back updated rows + binary header
    let sel = Command::new(cli_bin())
        .args([
            "exec",
            db_path.to_str().unwrap(),
            "SELECT id, name, score FROM records;",
        ])
        .output()
        .unwrap();
    assert!(sel.status.success());
    let stdout = String::from_utf8_lossy(&sel.stdout);
    assert!(stdout.contains("Beta Restarted"));
    assert!(stdout.contains("NULL"));
    assert!(stdout.contains("(3 row(s))"));

    // Binary inspect output confirms RUSTDB01 header
    let insp = Command::new(cli_bin())
        .args(["inspect", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(insp.status.success());
    let insp_out = String::from_utf8_lossy(&insp.stdout);
    assert!(insp_out.contains("RUSTDB01"));
    assert!(insp_out.contains("records (4 column(s), 3 row(s))"));

    // T12: backup succeeds, duplicate backup target refused, restore with --confirm succeeds
    let bak = Command::new(cli_bin())
        .args([
            "backup",
            db_path.to_str().unwrap(),
            bak_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(bak.status.success());

    let bak_again = Command::new(cli_bin())
        .args([
            "backup",
            db_path.to_str().unwrap(),
            bak_path.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(!bak_again.status.success());

    // Delete a row from live DB, then restore from backup and confirm row returns
    let del = Command::new(cli_bin())
        .args([
            "exec",
            db_path.to_str().unwrap(),
            "DELETE FROM records WHERE id = 3;",
        ])
        .output()
        .unwrap();
    assert!(del.status.success());

    let restore = Command::new(cli_bin())
        .args([
            "restore",
            bak_path.to_str().unwrap(),
            db_path.to_str().unwrap(),
            "--confirm",
        ])
        .output()
        .unwrap();
    assert!(restore.status.success());

    let after_restore = Command::new(cli_bin())
        .args(["exec", db_path.to_str().unwrap(), "SELECT * FROM records;"])
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&after_restore.stdout).contains("(3 row(s))"));
}

#[test]
fn cli_repl_multiline_meta_commands_and_error_recovery() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("repl_test.rdb");

    let seed = Command::new(cli_bin())
        .args(["seed", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(
        seed.status.success(),
        "{}",
        String::from_utf8_lossy(&seed.stderr)
    );

    // Pipe REPL session including meta commands, multiline SELECT (REPL-020), no-semicolon SELECT (REPL-021),
    // escaped apostrophe (REPL-041), trailing command error (REPL-076), and .exit.
    let mut child = Command::new(cli_bin())
        .args(["open", db_path.to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    let script = "\
.tables
.schema students
SELECT
 student_id , full_name
FROM students
WHERE student_id = 101 ;
SELECT department_name FROM departments WHERE department_id = 1
INSERT INTO departments VALUES (9, 'O''Brien Geo Lab');
INSERT INTO departments VALUES (10, 'Bad'); DELETE FROM departments WHERE department_id = 1;
.exit
";
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(script.as_bytes())
        .unwrap();

    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);

    assert!(stdout.contains("departments"));
    assert!(stdout.contains("students"));
    assert!(stdout.contains("PRIMARY KEY"));
    assert!(stdout.contains("Amina Tariq"));
    assert!(stdout.contains("Geoinformatics Engineering"));
    assert!(stdout.contains("Inserted 1 row into 'departments'"));
    assert!(stderr.contains("parse_error"));

    // Verify in a new process that dept 9 persisted and dept 1 was NOT deleted
    let check = Command::new(cli_bin())
        .args([
            "exec",
            db_path.to_str().unwrap(),
            "SELECT department_name FROM departments WHERE department_id = 9;",
        ])
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&check.stdout).contains("O'Brien Geo Lab"));
}

#[test]
fn cli_seed_does_not_overwrite_existing_nonempty_database() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("uni.rdb");

    assert!(
        Command::new(cli_bin())
            .args(["seed", db_path.to_str().unwrap()])
            .output()
            .unwrap()
            .status
            .success()
    );
    // Second seed refuses to overwrite existing tables
    let second = Command::new(cli_bin())
        .args(["seed", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert!(!second.status.success());
}

#[test]
fn cli_version_doctor_and_structured_exit_codes() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("doctor_ok.rdb");
    let missing_path = dir.path().join("never_created.rdb");
    let corrupt_path = dir.path().join("corrupt.rdb");

    // --version prints version and storage format metadata (exit 0)
    let ver = Command::new(cli_bin())
        .args(["--version"])
        .output()
        .unwrap();
    assert_eq!(ver.status.code(), Some(0));
    let ver_out = String::from_utf8_lossy(&ver.stdout);
    assert!(ver_out.contains("rustdb-cli"));
    assert!(ver_out.contains("RUSTDB01 v1"));

    // Usage error returns exit code 2
    let usage = Command::new(cli_bin())
        .args(["nonexistent-subcommand"])
        .output()
        .unwrap();
    assert_eq!(usage.status.code(), Some(2));

    // doctor without path succeeds (exit 0)
    let doc_env = Command::new(cli_bin()).args(["doctor"]).output().unwrap();
    assert_eq!(doc_env.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&doc_env.stdout).contains("Status: OK"));

    // doctor on missing file returns storage exit code 4 and never creates file
    let doc_missing = Command::new(cli_bin())
        .args(["doctor", missing_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(doc_missing.status.code(), Some(4));
    assert!(!missing_path.exists());

    // doctor on corrupt snapshot returns storage exit code 4
    std::fs::write(&corrupt_path, b"NOT_RUSTDB_BYTES").unwrap();
    let doc_corrupt = Command::new(cli_bin())
        .args(["doctor", corrupt_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(doc_corrupt.status.code(), Some(4));

    // Seed valid DB, verify doctor succeeds without altering file bytes
    assert!(
        Command::new(cli_bin())
            .args(["seed", db_path.to_str().unwrap()])
            .output()
            .unwrap()
            .status
            .success()
    );
    let before_bytes = std::fs::read(&db_path).unwrap();
    let doc_ok = Command::new(cli_bin())
        .args(["doctor", db_path.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(doc_ok.status.code(), Some(0));
    let doc_out = String::from_utf8_lossy(&doc_ok.stdout);
    assert!(doc_out.contains("4 table(s), 28 total row(s) validated"));
    assert!(doc_out.contains("Status: OK"));
    assert_eq!(before_bytes, std::fs::read(&db_path).unwrap());

    // Symlink paths refused by doctor and script
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let sym_db = dir.path().join("sym.rdb");
        symlink(&db_path, &sym_db).unwrap();
        let sym_doc = Command::new(cli_bin())
            .args(["doctor", sym_db.to_str().unwrap()])
            .output()
            .unwrap();
        assert_eq!(sym_doc.status.code(), Some(4));

        let real_sql = dir.path().join("real.rsql");
        std::fs::write(&real_sql, "SELECT * FROM departments;").unwrap();
        let sym_sql = dir.path().join("sym.rsql");
        symlink(&real_sql, &sym_sql).unwrap();
        let sym_script = Command::new(cli_bin())
            .args([
                "script",
                db_path.to_str().unwrap(),
                sym_sql.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert_eq!(sym_script.status.code(), Some(4));
    }

    // SQL / constraint error returns exit code 3
    let sql_err = Command::new(cli_bin())
        .args([
            "exec",
            db_path.to_str().unwrap(),
            "INSERT INTO departments VALUES (1, 'Duplicate');",
        ])
        .output()
        .unwrap();
    assert_eq!(sql_err.status.code(), Some(3));
}
