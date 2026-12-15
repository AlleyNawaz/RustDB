use rustdb_engine::{
    DbError, Engine, ErrorKind, MAX_SCRIPT_BYTES, MAX_SNAPSHOT_BYTES, NativeFileStore, QueryResult,
    SNAPSHOT_MAGIC, SNAPSHOT_VERSION, TableSchema, UniversityService, Value, decode_snapshot,
    inspect_snapshot_bytes, parse_sql,
};
use std::env;
use std::io::{self, BufRead, IsTerminal, Read, Write};
use std::path::Path;
use std::process::ExitCode;

const EXIT_USAGE: u8 = 2;
const EXIT_SQL: u8 = 3;
const EXIT_STORAGE: u8 = 4;

struct CliError {
    code: u8,
    message: String,
}

impl CliError {
    fn usage(msg: impl Into<String>) -> Self {
        Self {
            code: EXIT_USAGE,
            message: msg.into(),
        }
    }

    fn storage(msg: impl Into<String>) -> Self {
        Self {
            code: EXIT_STORAGE,
            message: msg.into(),
        }
    }

    fn from_db(err: DbError) -> Self {
        let code = match err.kind {
            ErrorKind::StorageNotFound
            | ErrorKind::StorageAlreadyExists
            | ErrorKind::StorageCorrupt
            | ErrorKind::StorageLocked
            | ErrorKind::StorageIo
            | ErrorKind::StorageUncertain => EXIT_STORAGE,
            _ => EXIT_SQL,
        };
        Self {
            code,
            message: err.to_string(),
        }
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_usage();
        return ExitCode::SUCCESS;
    }
    if matches!(args[0].as_str(), "-V" | "--version" | "version") {
        print_version();
        return ExitCode::SUCCESS;
    }

    match run_command(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("Error: {}", err.message);
            ExitCode::from(err.code)
        }
    }
}

fn print_version() {
    let magic = std::str::from_utf8(&SNAPSHOT_MAGIC).unwrap_or("RUSTDB01");
    println!(
        "rustdb-cli {} (format {} v{}, {}/{})",
        env!("CARGO_PKG_VERSION"),
        magic,
        SNAPSHOT_VERSION,
        env::consts::OS,
        env::consts::ARCH
    );
}

fn print_usage() {
    println!(
        "RustDB CLI {} - Developer Preview Relational Database Engine in Pure Rust\n\
         \n\
         Usage:\n\
           rustdb-cli create <db_path>                     Create a new empty .rdb database file\n\
           rustdb-cli seed <db_path>                       Create/open an empty .rdb and seed synthetic university data\n\
           rustdb-cli open <db_path>                       Open an existing .rdb in interactive SQL REPL\n\
           rustdb-cli exec <db_path> <sql>                 Execute one SQL statement non-interactively\n\
           rustdb-cli script <db_path> <script_file>       Execute a .rsql script one statement at a time\n\
           rustdb-cli tables <db_path>                     List tables in the database catalog\n\
           rustdb-cli schema <db_path> <table>             Inspect column definitions for a table\n\
           rustdb-cli inspect <db_path>                    Inspect RUSTDB01 binary header, size, and hex dump\n\
           rustdb-cli doctor [db_path]                     Verify environment and read-only .rdb format health\n\
           rustdb-cli backup <source_db> <dest_backup>     Create a verified snapshot backup (refuses overwrite)\n\
           rustdb-cli restore <backup> <target> [--safety-backup <path>] --confirm\n\
                                                           Validate and restore a snapshot into target\n\
           rustdb-cli --version | -V                       Print version and storage format metadata\n\
           rustdb-cli --help | -h                          Print this help message\n\
         \n\
         Exit Codes:\n\
           0  Success\n\
           2  CLI usage or argument error\n\
           3  SQL syntax, validation, constraint, or role error\n\
           4  Storage, file I/O, lock, or corrupt snapshot error\n\
         \n\
         Examples:\n\
           rustdb-cli create ./demo.rdb\n\
           rustdb-cli exec ./demo.rdb \"CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);\"\n\
           rustdb-cli doctor ./demo.rdb\n\
         \n\
         REPL Meta-Commands (not standard SQL):\n\
           .help | .tables | .schema <table> | .inspect | .backup <dest> | .exit",
        env!("CARGO_PKG_VERSION")
    );
}

fn run_command(args: &[String]) -> Result<(), CliError> {
    match args[0].as_str() {
        "create" => {
            if args.len() != 2 {
                return Err(CliError::usage("Usage: rustdb-cli create <db_path>"));
            }
            let store = NativeFileStore::create(&args[1]).map_err(CliError::from_db)?;
            let size = store.file_size().map_err(CliError::from_db)?;
            println!("Created database '{}' ({size} bytes).", args[1]);
            Ok(())
        }
        "seed" => {
            if args.len() != 2 {
                return Err(CliError::usage("Usage: rustdb-cli seed <db_path>"));
            }
            let path = Path::new(&args[1]);
            let store = if path.exists() {
                NativeFileStore::open(path).map_err(CliError::from_db)?
            } else {
                NativeFileStore::create(path).map_err(CliError::from_db)?
            };
            let mut engine = Engine::open(store).map_err(CliError::from_db)?;
            let count =
                UniversityService::seed_university(&mut engine).map_err(CliError::from_db)?;
            let size = engine.store().file_size().map_err(CliError::from_db)?;
            println!(
                "Seeded synthetic university dataset into '{}' ({count} statements executed, {size} bytes).",
                args[1]
            );
            Ok(())
        }
        "exec" => {
            if args.len() != 3 {
                return Err(CliError::usage("Usage: rustdb-cli exec <db_path> <sql>"));
            }
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let mut engine = Engine::open(store).map_err(CliError::from_db)?;
            let res = engine.execute(&args[2]).map_err(CliError::from_db)?;
            print_query_result(&res);
            Ok(())
        }
        "script" => {
            if args.len() != 3 {
                return Err(CliError::usage(
                    "Usage: rustdb-cli script <db_path> <script_file>",
                ));
            }
            let script_bytes =
                read_bounded_regular_file(Path::new(&args[2]), MAX_SCRIPT_BYTES, "SQL script")?;
            let sql_script = String::from_utf8(script_bytes).map_err(|_| {
                CliError::storage(format!("Script '{}' is not valid UTF-8", args[2]))
            })?;
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let mut engine = Engine::open(store).map_err(CliError::from_db)?;
            match engine.execute_script(&sql_script) {
                Ok(results) => {
                    println!(
                        "Executed {} statement(s) from '{}' cleanly.",
                        results.len(),
                        args[2]
                    );
                    Ok(())
                }
                Err((completed, err)) => {
                    let mut cli_err = CliError::from_db(err);
                    cli_err.message = format!(
                        "Script failed after {completed} committed statement(s): {}",
                        cli_err.message
                    );
                    Err(cli_err)
                }
            }
        }
        "tables" => {
            if args.len() != 2 {
                return Err(CliError::usage("Usage: rustdb-cli tables <db_path>"));
            }
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let engine = Engine::open(store).map_err(CliError::from_db)?;
            print_tables(&engine.list_tables());
            Ok(())
        }
        "schema" => {
            if args.len() != 3 {
                return Err(CliError::usage(
                    "Usage: rustdb-cli schema <db_path> <table>",
                ));
            }
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let engine = Engine::open(store).map_err(CliError::from_db)?;
            let schema = engine.table_schema(&args[2]).ok_or_else(|| {
                CliError::from_db(DbError::new(
                    ErrorKind::TableNotFound,
                    format!("Table '{}' does not exist", args[2]),
                ))
            })?;
            print_schema(schema);
            Ok(())
        }
        "inspect" => {
            if args.len() != 2 {
                return Err(CliError::usage("Usage: rustdb-cli inspect <db_path>"));
            }
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let info = store.inspect().map_err(CliError::from_db)?;
            print_inspection(&args[1], &info);
            Ok(())
        }
        "doctor" => {
            if args.len() > 2 {
                return Err(CliError::usage("Usage: rustdb-cli doctor [db_path]"));
            }
            run_doctor(args.get(1).map(String::as_str))
        }
        "backup" => {
            if args.len() != 3 {
                return Err(CliError::usage(
                    "Usage: rustdb-cli backup <source_db> <dest_backup>",
                ));
            }
            let store = NativeFileStore::open(&args[1]).map_err(CliError::from_db)?;
            let report = store.backup(&args[2]).map_err(CliError::from_db)?;
            println!(
                "Verified backup written to '{}' ({} bytes, {} table(s), {} row(s)).",
                report.destination, report.bytes, report.table_count, report.total_rows
            );
            Ok(())
        }
        "restore" => {
            if args.len() < 4 {
                return Err(CliError::usage(
                    "Usage: rustdb-cli restore <backup> <target> [--safety-backup <path>] --confirm",
                ));
            }
            let source = &args[1];
            let target = &args[2];
            let mut safety_backup: Option<&Path> = None;
            let mut confirmed = false;
            let mut i = 3;
            while i < args.len() {
                match args[i].as_str() {
                    "--confirm" => {
                        confirmed = true;
                        i += 1;
                    }
                    "--safety-backup" => {
                        let Some(path_str) = args.get(i + 1) else {
                            return Err(CliError::usage(
                                "--safety-backup requires a destination path",
                            ));
                        };
                        safety_backup = Some(Path::new(path_str));
                        i += 2;
                    }
                    other => {
                        return Err(CliError::usage(format!(
                            "Unexpected restore argument '{other}'"
                        )));
                    }
                }
            }
            if !confirmed {
                return Err(CliError::usage(
                    "Restore is destructive and requires explicit --confirm flag",
                ));
            }
            let report = NativeFileStore::restore_from(source, target, safety_backup)
                .map_err(CliError::from_db)?;
            println!(
                "Restored '{}' into '{}' ({} bytes, {} table(s), {} row(s)).",
                report.source, report.target, report.bytes, report.table_count, report.total_rows
            );
            if let Some(bak) = report.safety_backup {
                println!("Previous target backed up to '{bak}'.");
            }
            Ok(())
        }
        "open" => {
            if args.len() != 2 {
                return Err(CliError::usage("Usage: rustdb-cli open <db_path>"));
            }
            run_repl(&args[1])
        }
        other => Err(CliError::usage(format!(
            "Unknown subcommand '{other}'. Run 'rustdb-cli --help' for usage."
        ))),
    }
}

fn run_doctor(db_path: Option<&str>) -> Result<(), CliError> {
    let magic = std::str::from_utf8(&SNAPSHOT_MAGIC).unwrap_or("RUSTDB01");
    let cwd = env::current_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| "<unknown>".to_string());

    println!("RustDB Doctor (read-only diagnostic)");
    println!("  CLI version:     {}", env!("CARGO_PKG_VERSION"));
    println!(
        "  Platform:        {}/{}",
        env::consts::OS,
        env::consts::ARCH
    );
    println!("  Storage format:  {} v{}", magic, SNAPSHOT_VERSION);
    println!("  Working dir:     {cwd}");

    let Some(path_str) = db_path else {
        println!("  Database check:  skipped (pass a .rdb path to validate a file)");
        println!("Status: OK");
        return Ok(());
    };

    let path = Path::new(path_str);
    let meta = std::fs::symlink_metadata(path).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            CliError::storage(format!(
                "Database file '{path_str}' does not exist (doctor never creates files)"
            ))
        } else {
            CliError::storage(format!("Cannot inspect metadata for '{path_str}': {e}"))
        }
    })?;
    if meta.file_type().is_symlink() {
        return Err(CliError::storage(format!(
            "Refusing to inspect symbolic link '{path_str}'"
        )));
    }
    if !meta.is_file() {
        return Err(CliError::storage(format!(
            "Path '{path_str}' is not a regular file"
        )));
    }

    let bytes = read_bounded_regular_file(path, MAX_SNAPSHOT_BYTES, "Database file")?;
    let info = inspect_snapshot_bytes(&bytes).map_err(CliError::from_db)?;
    let db = decode_snapshot(&bytes).map_err(CliError::from_db)?;
    let total_rows: usize = db.tables().map(|t| t.rows.len()).sum();
    let readonly = meta.permissions().readonly();

    println!("  Database file:   {path_str}");
    println!("  File size:       {} bytes", info.total_bytes);
    println!(
        "  Header:          {} v{} (flags 0x{:04x}, payload {} bytes)",
        info.magic, info.version, info.flags, info.payload_len
    );
    println!(
        "  Catalog health:  {} table(s), {} total row(s) validated",
        db.table_count(),
        total_rows
    );
    println!(
        "  Permissions:     {}",
        if readonly { "read-only" } else { "read-write" }
    );
    println!("Status: OK");
    Ok(())
}

fn read_bounded_regular_file(
    path: &Path,
    max_bytes: usize,
    label: &str,
) -> Result<Vec<u8>, CliError> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| {
        CliError::storage(format!("Cannot inspect {label} '{}': {e}", path.display()))
    })?;
    if meta.file_type().is_symlink() {
        return Err(CliError::storage(format!(
            "Refusing to read symbolic link '{}' for {label}",
            path.display()
        )));
    }
    if !meta.is_file() {
        return Err(CliError::storage(format!(
            "{label} '{}' is not a regular file",
            path.display()
        )));
    }
    if meta.len() > max_bytes as u64 {
        return Err(CliError::storage(format!(
            "{label} '{}' exceeds maximum allowed size of {max_bytes} bytes",
            path.display()
        )));
    }
    let file = std::fs::File::open(path)
        .map_err(|e| CliError::storage(format!("Cannot open {label} '{}': {e}", path.display())))?;
    let mut bytes = Vec::new();
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| CliError::storage(format!("Cannot read {label} '{}': {e}", path.display())))?;
    if bytes.len() > max_bytes {
        return Err(CliError::storage(format!(
            "{label} '{}' exceeds maximum allowed size of {max_bytes} bytes",
            path.display()
        )));
    }
    Ok(bytes)
}

fn run_repl(db_path: &str) -> Result<(), CliError> {
    let store = NativeFileStore::open(db_path).map_err(CliError::from_db)?;
    let size = store.file_size().map_err(CliError::from_db)?;
    let mut engine = Engine::open(store).map_err(CliError::from_db)?;
    let interactive = io::stdin().is_terminal();

    if interactive {
        println!(
            "RustDB interactive shell opened '{}' ({size} bytes, {} table(s)).",
            db_path,
            engine.list_tables().len()
        );
        println!("Type SQL statements or .help for CLI meta-commands (not standard SQL).");
    }

    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut buffer = String::new();
    let mut line = String::new();

    loop {
        if interactive {
            let prompt = if buffer.is_empty() {
                "rustdb> "
            } else {
                "   ...> "
            };
            print!("{prompt}");
            let _ = io::stdout().flush();
        }

        line.clear();
        let bytes_read = reader
            .read_line(&mut line)
            .map_err(|e| CliError::storage(format!("Failed to read input: {e}")))?;

        if bytes_read == 0 {
            // EOF: flush any buffered SQL statement cleanly.
            if !buffer.trim().is_empty() {
                execute_repl_sql(&mut engine, &buffer);
            }
            break;
        }

        let trimmed = line.trim();
        if buffer.is_empty() {
            if trimmed.is_empty() {
                continue;
            }
            if trimmed.starts_with('.') {
                if handle_meta_command(&mut engine, db_path, trimmed) {
                    break;
                }
                continue;
            }
        }

        if !buffer.is_empty() {
            buffer.push('\n');
        }
        buffer.push_str(line.trim_end_matches(&['\r', '\n'][..]));

        let should_execute = if trimmed.ends_with(';') {
            true
        } else {
            // Execute immediately if it already parses as a complete statement (e.g. without ';'),
            // or if it fails with a non-EOF syntax/lex error; keep buffering only on incomplete input.
            match parse_sql(&buffer) {
                Ok(_) => true,
                Err(err) => !is_likely_incomplete(&buffer, &err),
            }
        };

        if should_execute {
            execute_repl_sql(&mut engine, &buffer);
            buffer.clear();
        }
    }

    Ok(())
}

fn is_likely_incomplete(buf: &str, err: &rustdb_engine::DbError) -> bool {
    // Only continue reading subsequent lines if the parser hit unexpected end-of-input
    // and there is no trailing semicolon yet.
    if buf.trim_end().ends_with(';') {
        return false;
    }
    matches!(err.kind, ErrorKind::ParseError) && err.message.contains("found end of input")
}

fn execute_repl_sql(engine: &mut Engine<NativeFileStore>, sql: &str) {
    match engine.execute(sql) {
        Ok(res) => print_query_result(&res),
        Err(err) => eprintln!("Error: {err}"),
    }
}

/// Returns `true` when the REPL should exit.
fn handle_meta_command(engine: &mut Engine<NativeFileStore>, db_path: &str, cmd: &str) -> bool {
    let parts: Vec<&str> = cmd.split_whitespace().collect();
    match parts.first().copied().unwrap_or("") {
        ".exit" | ".quit" => true,
        ".help" => {
            println!("CLI meta-commands (not standard SQL):");
            println!("  .help              Show this message");
            println!("  .tables            List tables in catalog order");
            println!("  .schema <table>    Show columns and constraints for a table");
            println!("  .inspect           Show RUSTDB01 binary header and hex preview");
            println!("  .backup <dest>     Write a verified backup copy without overwriting");
            println!("  .exit              Exit the REPL");
            println!("\nSupported SQL subset:");
            println!(
                "  CREATE TABLE | INSERT INTO | SELECT ... FROM [WHERE] | UPDATE ... WHERE | DELETE FROM ... WHERE"
            );
            false
        }
        ".tables" => {
            print_tables(&engine.list_tables());
            false
        }
        ".schema" => {
            if parts.len() != 2 {
                eprintln!("Usage: .schema <table>");
            } else if let Some(schema) = engine.table_schema(parts[1]) {
                print_schema(schema);
            } else {
                eprintln!(
                    "Error: [table_not_found] Table '{}' does not exist",
                    parts[1]
                );
            }
            false
        }
        ".inspect" => {
            match engine.store().inspect() {
                Ok(info) => print_inspection(db_path, &info),
                Err(err) => eprintln!("Error: {err}"),
            }
            false
        }
        ".backup" => {
            if parts.len() != 2 {
                eprintln!("Usage: .backup <destination_path>");
            } else {
                match engine.store().backup(parts[1]) {
                    Ok(report) => println!(
                        "Verified backup written to '{}' ({} bytes, {} table(s), {} row(s)).",
                        report.destination, report.bytes, report.table_count, report.total_rows
                    ),
                    Err(err) => eprintln!("Error: {err}"),
                }
            }
            false
        }
        other => {
            eprintln!("Unknown meta-command '{other}'. Type .help for available commands.");
            false
        }
    }
}

fn print_tables(tables: &[String]) {
    if tables.is_empty() {
        println!("(no tables)");
        return;
    }
    for name in tables {
        println!("{name}");
    }
}

fn print_schema(schema: &TableSchema) {
    println!("Table: {}", schema.name);
    let headers = vec![
        "column".to_string(),
        "type".to_string(),
        "nullable".to_string(),
        "primary_key".to_string(),
    ];
    let rows: Vec<Vec<String>> = schema
        .columns
        .iter()
        .map(|c| {
            vec![
                c.name.clone(),
                c.data_type.to_string(),
                if c.nullable { "YES" } else { "NO" }.to_string(),
                if c.primary_key { "PRIMARY KEY" } else { "" }.to_string(),
            ]
        })
        .collect();
    print_table(&headers, &rows);
}

fn print_inspection(path: &str, info: &rustdb_engine::SnapshotInspection) {
    println!("File:        {path}");
    println!("Magic:       {}", info.magic);
    println!("Version:     {}", info.version);
    println!("Flags:       0x{:04x}", info.flags);
    println!("Total bytes: {}", info.total_bytes);
    println!("Payload len: {}", info.payload_len);
    println!("Tables:      {}", info.table_count);
    for t in &info.tables {
        println!(
            "  - {} ({} column(s), {} row(s))",
            t.name, t.column_count, t.row_count
        );
    }
    println!("Header hex:  {}", info.header_hex);
    println!("Sample hex:  {}", info.sample_hex);
}

fn print_query_result(result: &QueryResult) {
    match result {
        QueryResult::Select { columns, rows, .. } => {
            let formatted: Vec<Vec<String>> = rows
                .iter()
                .map(|r| r.iter().map(format_cell).collect())
                .collect();
            print_table(columns, &formatted);
            println!("({} row(s))", rows.len());
        }
        QueryResult::Command { message, .. } => {
            println!("{message}");
        }
    }
}

fn format_cell(val: &Value) -> String {
    match val {
        Value::Null => "NULL".to_string(),
        Value::Integer(n) => n.to_string(),
        Value::Boolean(b) => if *b { "true" } else { "false" }.to_string(),
        Value::Text(s) => sanitize_terminal_text(s),
    }
}

fn sanitize_terminal_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\u{{{:04x}}}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn print_table(headers: &[String], rows: &[Vec<String>]) {
    let mut widths: Vec<usize> = headers.iter().map(|h| h.chars().count()).collect();
    for row in rows {
        for (i, cell) in row.iter().enumerate() {
            if let Some(w) = widths.get_mut(i) {
                *w = (*w).max(cell.chars().count());
            }
        }
    }

    let separator = format!(
        "+-{}-+",
        widths
            .iter()
            .map(|&w| "-".repeat(w))
            .collect::<Vec<_>>()
            .join("-+-")
    );

    println!("{separator}");
    println!(
        "| {} |",
        headers
            .iter()
            .enumerate()
            .map(|(i, h)| pad_cell(h, widths[i]))
            .collect::<Vec<_>>()
            .join(" | ")
    );
    println!("{separator}");
    for row in rows {
        println!(
            "| {} |",
            row.iter()
                .enumerate()
                .map(|(i, c)| pad_cell(c, widths[i]))
                .collect::<Vec<_>>()
                .join(" | ")
        );
    }
    println!("{separator}");
}

fn pad_cell(text: &str, width: usize) -> String {
    let len = text.chars().count();
    let pad = width.saturating_sub(len);
    format!("{text}{}", " ".repeat(pad))
}
