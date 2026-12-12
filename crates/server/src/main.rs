use rustdb_engine::{Engine, NativeFileStore, SNAPSHOT_MAGIC, SNAPSHOT_VERSION, UniversityService};
use rustdb_server::{AppState, build_router};
use std::env;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

struct ServerConfig {
    db_path: PathBuf,
    port: u16,
    web_dir: PathBuf,
    seed_if_missing: bool,
}

fn parse_args() -> Result<Option<ServerConfig>, String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut db_path = PathBuf::from("./runtime/university.rdb");
    let mut port: u16 = 3030;
    let mut web_dir = default_web_dir();
    let mut seed_if_missing = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-h" | "--help" => {
                print_help();
                return Ok(None);
            }
            "-V" | "--version" => {
                let magic = std::str::from_utf8(&SNAPSHOT_MAGIC).unwrap_or("RUSTDB01");
                println!(
                    "rustdb-server {} (format {} v{}, {}/{})",
                    env!("CARGO_PKG_VERSION"),
                    magic,
                    SNAPSHOT_VERSION,
                    env::consts::OS,
                    env::consts::ARCH
                );
                return Ok(None);
            }
            "--db" => {
                let val = args
                    .get(i + 1)
                    .ok_or_else(|| "--db requires a file path".to_string())?;
                db_path = PathBuf::from(val);
                i += 2;
            }
            "--port" => {
                let val = args
                    .get(i + 1)
                    .ok_or_else(|| "--port requires a port number".to_string())?;
                port = val
                    .parse::<u16>()
                    .map_err(|_| format!("Invalid port number '{val}'"))?;
                i += 2;
            }
            "--web-dir" => {
                let val = args
                    .get(i + 1)
                    .ok_or_else(|| "--web-dir requires a directory path".to_string())?;
                web_dir = PathBuf::from(val);
                i += 2;
            }
            "--seed-if-missing" | "--seed-if-empty" => {
                seed_if_missing = true;
                i += 1;
            }
            other => {
                return Err(format!(
                    "Unknown option '{other}'. Run 'rustdb-server --help' for usage."
                ));
            }
        }
    }

    Ok(Some(ServerConfig {
        db_path,
        port,
        web_dir,
        seed_if_missing,
    }))
}

fn default_web_dir() -> PathBuf {
    let local = PathBuf::from("web");
    if local.join("index.html").exists() {
        return local;
    }
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("web")
}

fn print_help() {
    println!(
        "RustDB Local Workbench Server\n\
         Binds exclusively to 127.0.0.1 and serves the database workbench UI backed by NativeFileStore.\n\
         \n\
         Usage:\n\
           rustdb-server [--db <path>] [--port <port>] [--web-dir <dir>] [--seed-if-missing]\n\
         \n\
         Options:\n\
           --db <path>         Path to local .rdb database file (default: ./runtime/university.rdb)\n\
           --port <port>       Loopback port on 127.0.0.1 (default: 3030)\n\
           --web-dir <dir>     Directory containing web workbench assets (default: ./web)\n\
           --seed-if-missing   If --db does not exist yet, create and seed synthetic university data\n\
                               (never overwrites an existing database file)\n\
           -V, --version       Print server version and storage format metadata\n\
           -h, --help          Print this help message"
    );
}

#[tokio::main]
async fn main() -> ExitCode {
    let config = match parse_args() {
        Ok(Some(c)) => c,
        Ok(None) => return ExitCode::SUCCESS,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    let mut engine = match open_or_init_engine(&config) {
        Ok(e) => e,
        Err(msg) => {
            eprintln!("Error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    if config.seed_if_missing && engine.list_tables().is_empty() {
        match UniversityService::seed_university(&mut engine) {
            Ok(count) => {
                println!("Seeded fresh database with {count} synthetic university statements.")
            }
            Err(err) => {
                eprintln!("Error seeding database: {err}");
                return ExitCode::FAILURE;
            }
        }
    }

    let db_display = config.db_path.display().to_string();
    let file_bytes = engine.store().file_size().unwrap_or(0);
    let table_count = engine.list_tables().len();

    let state = AppState::new(engine, config.web_dir.clone());
    let app = build_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], config.port));

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            eprintln!("Failed to bind {addr}: {err}");
            return ExitCode::FAILURE;
        }
    };

    println!("RustDB Workbench running at http://{addr}");
    println!("Database: {db_display} ({file_bytes} bytes, {table_count} table(s))");
    println!("Press Ctrl-C to stop cleanly.");

    let serve_result = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await;

    if let Err(err) = serve_result {
        eprintln!("Server error: {err}");
        return ExitCode::FAILURE;
    }

    ExitCode::SUCCESS
}

fn open_or_init_engine(config: &ServerConfig) -> Result<Engine<NativeFileStore>, String> {
    if config.db_path.exists() {
        let store = NativeFileStore::open(&config.db_path).map_err(|e| e.to_string())?;
        Engine::open(store).map_err(|e| e.to_string())
    } else if config.seed_if_missing {
        let store = NativeFileStore::create(&config.db_path).map_err(|e| e.to_string())?;
        Engine::open(store).map_err(|e| e.to_string())
    } else {
        Err(format!(
            "Database '{}' does not exist. Create it with 'rustdb-cli create' / 'rustdb-cli seed' or start with --seed-if-missing.",
            config.db_path.display()
        ))
    }
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}
