use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path as AxumPath, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use rustdb_engine::{
    CourseRecord, DbError, DemoRole, DepartmentRecord, Engine, EnrollmentRecord, ErrorKind,
    LinkedEnrollmentView, MAX_COLUMNS_PER_TABLE, MAX_ROWS_PER_TABLE, MAX_SNAPSHOT_BYTES,
    MAX_SQL_BYTES, MAX_TABLES, NativeFileStore, QueryTrace, SnapshotInspection, StorageBackend,
    StudentRecord, TableSchema, UniversityService, WireQueryResult, decode_snapshot,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const MAX_HTTP_BODY_BYTES: usize = 128 * 1024;

#[derive(Clone)]
pub struct AppState {
    pub engine: Arc<Mutex<Engine<NativeFileStore>>>,
    pub web_dir: PathBuf,
    pub csrf_token: String,
    pub db_label: String,
}

impl AppState {
    pub fn new(engine: Engine<NativeFileStore>, web_dir: PathBuf) -> Self {
        let db_label = engine
            .store()
            .path()
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("rustdb.rdb")
            .to_string();
        let csrf_token = generate_session_token();
        Self {
            engine: Arc::new(Mutex::new(engine)),
            web_dir,
            csrf_token,
            db_label,
        }
    }
}

fn generate_session_token() -> String {
    let mut bytes = [0u8; 16];
    let mut filled = false;

    #[cfg(unix)]
    {
        use std::io::Read;
        if let Ok(mut f) = std::fs::File::open("/dev/urandom")
            && f.read_exact(&mut bytes).is_ok()
        {
            filled = true;
        }
    }

    if !filled {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = u64::from(std::process::id());
        let mut h1 = RandomState::new().build_hasher();
        h1.write_u128(nanos);
        h1.write_u64(pid);
        let mut h2 = RandomState::new().build_hasher();
        h2.write_u64(pid);
        h2.write_u128(nanos ^ 0x9e37_79b9_7f4a_7c15_u128);
        bytes[..8].copy_from_slice(&h1.finish().to_le_bytes());
        bytes[8..].copy_from_slice(&h2.finish().to_le_bytes());
    }

    let mut out = String::with_capacity(32);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Builds the complete local loopback workbench router with Host/Origin/CSRF protection.
pub fn build_router(state: AppState) -> Router {
    let api_routes = Router::new()
        .route("/status", get(get_status))
        .route("/tables", get(get_tables))
        .route("/tables/{name}/schema", get(get_table_schema))
        .route("/inspect", get(get_inspect))
        .route("/query", post(post_query))
        .route("/university/overview", get(get_university_overview))
        .route("/university/departments", post(post_department))
        .route(
            "/university/departments/{id}",
            put(put_department).delete(delete_department),
        )
        .route("/university/students", post(post_student))
        .route(
            "/university/students/{id}",
            put(put_student).delete(delete_student),
        )
        .route("/university/courses", post(post_course))
        .route(
            "/university/courses/{id}",
            put(put_course).delete(delete_course),
        )
        .route("/university/enrollments", post(post_enrollment))
        .route(
            "/university/enrollments/{id}",
            put(put_enrollment).delete(delete_enrollment),
        )
        .route("/admin/seed", post(post_seed_university))
        .route("/backup/download", get(get_backup_download));

    Router::new()
        .route("/", get(serve_index))
        .route("/index.html", get(serve_index))
        .route("/styles.css", get(serve_css))
        .route("/app.js", get(serve_app_js))
        .route("/transport.js", get(serve_transport_js))
        .nest("/api", api_routes)
        .layer(DefaultBodyLimit::max(MAX_HTTP_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security_guard_middleware,
        ))
        .with_state(state)
}

async fn security_guard_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    // 1. Validate Host header is strictly loopback only (protects against DNS rebinding).
    let host_valid = match req.headers().get(header::HOST) {
        Some(raw) => raw.to_str().ok().is_some_and(is_loopback_host),
        None => req.version() < axum::http::Version::HTTP_11,
    };
    if !host_valid {
        return error_response(
            StatusCode::FORBIDDEN,
            DbError::new(
                ErrorKind::PermissionDenied,
                "Rejected missing or non-loopback Host header",
            ),
        );
    }

    // 2. Reject browser-signaled cross-site requests on all endpoints.
    if let Some(fetch_site) = req
        .headers()
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok())
        && fetch_site.eq_ignore_ascii_case("cross-site")
    {
        return error_response(
            StatusCode::FORBIDDEN,
            DbError::new(
                ErrorKind::PermissionDenied,
                "Cross-site requests to the local RustDB server are not permitted",
            ),
        );
    }

    // 3. Reject non-loopback Origin header on all /api/ routes and all mutating requests.
    let is_api = req.uri().path().starts_with("/api/");
    let is_mutation = matches!(
        *req.method(),
        Method::POST | Method::PUT | Method::DELETE | Method::PATCH
    );
    if (is_api || is_mutation)
        && let Some(raw_origin) = req.headers().get(header::ORIGIN)
    {
        let origin_ok = raw_origin.to_str().ok().is_some_and(is_loopback_origin);
        if !origin_ok {
            return error_response(
                StatusCode::FORBIDDEN,
                DbError::new(
                    ErrorKind::PermissionDenied,
                    "Cross-origin requests are not permitted",
                ),
            );
        }
    }

    // 4. Verify per-session CSPRNG anti-CSRF token (constant-time) on API write endpoints.
    if is_mutation && is_api {
        let provided = req
            .headers()
            .get("x-rustdb-token")
            .and_then(|v| v.to_str().ok());
        let valid =
            provided.is_some_and(|p| constant_time_eq(p.as_bytes(), state.csrf_token.as_bytes()));
        if !valid {
            return error_response(
                StatusCode::FORBIDDEN,
                DbError::new(
                    ErrorKind::PermissionDenied,
                    "Missing or invalid local session token (X-RustDB-Token)",
                ),
            );
        }
    }

    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        header::HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        header::HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("geolocation=(), camera=(), microphone=(), payment=()"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        ),
    );
    resp
}

fn is_valid_port(port: &str) -> bool {
    !port.is_empty()
        && port.bytes().all(|b| b.is_ascii_digit())
        && matches!(port.parse::<u16>(), Ok(1..=65535))
}

fn is_loopback_host(host: &str) -> bool {
    if host.is_empty()
        || host
            .bytes()
            .any(|b| b <= 0x20 || b == b'@' || b == b'/' || b == b'\\')
    {
        return false;
    }
    if let Some(rest) = host.strip_prefix("[::1]") {
        return rest.is_empty() || rest.strip_prefix(':').is_some_and(is_valid_port);
    }
    let (name, port) = match host.split_once(':') {
        Some((n, p)) => (n, Some(p)),
        None => (host, None),
    };
    let name_ok = name == "127.0.0.1" || name.eq_ignore_ascii_case("localhost");
    name_ok && port.is_none_or(is_valid_port)
}

fn is_loopback_origin(origin: &str) -> bool {
    let Some(rest) = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
    else {
        return false;
    };
    is_loopback_host(rest)
}

fn sanitize_download_filename(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .take(80)
        .collect();
    if clean.is_empty() || clean.starts_with('.') {
        "rustdb.rdb".to_string()
    } else {
        clean
    }
}

async fn serve_index(State(state): State<AppState>) -> Response {
    serve_static_file(&state.web_dir, "index.html", "text/html; charset=utf-8")
}

async fn serve_css(State(state): State<AppState>) -> Response {
    serve_static_file(&state.web_dir, "styles.css", "text/css; charset=utf-8")
}

async fn serve_app_js(State(state): State<AppState>) -> Response {
    serve_static_file(
        &state.web_dir,
        "app.js",
        "application/javascript; charset=utf-8",
    )
}

async fn serve_transport_js(State(state): State<AppState>) -> Response {
    serve_static_file(
        &state.web_dir,
        "transport.js",
        "application/javascript; charset=utf-8",
    )
}

fn serve_static_file(web_dir: &Path, filename: &str, content_type: &'static str) -> Response {
    let path = web_dir.join(filename);
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        Err(_) => (
            StatusCode::NOT_FOUND,
            format!("Static asset '{filename}' not found"),
        )
            .into_response(),
    }
}

#[derive(Serialize)]
struct ErrorEnvelope {
    ok: bool,
    error: SafeErrorPayload,
}

#[derive(Serialize)]
struct SafeErrorPayload {
    kind: ErrorKind,
    code: &'static str,
    message: String,
    span: Option<rustdb_engine::Span>,
}

fn error_status(kind: ErrorKind) -> StatusCode {
    match kind {
        ErrorKind::EmptyStatement
        | ErrorKind::LexError
        | ErrorKind::ParseError
        | ErrorKind::UnsupportedSyntax
        | ErrorKind::InvalidSchema
        | ErrorKind::TypeMismatch
        | ErrorKind::ColumnNotFound
        | ErrorKind::DuplicateColumn
        | ErrorKind::AmbiguousColumn
        | ErrorKind::TransactionError => StatusCode::BAD_REQUEST,
        ErrorKind::PermissionDenied => StatusCode::FORBIDDEN,
        ErrorKind::TableNotFound | ErrorKind::IndexNotFound | ErrorKind::StorageNotFound => {
            StatusCode::NOT_FOUND
        }
        ErrorKind::TableAlreadyExists
        | ErrorKind::IndexAlreadyExists
        | ErrorKind::NotNullViolation
        | ErrorKind::PrimaryKeyViolation
        | ErrorKind::UniqueViolation
        | ErrorKind::ForeignKeyViolation
        | ErrorKind::CheckViolation
        | ErrorKind::ConstraintViolation
        | ErrorKind::StorageAlreadyExists
        | ErrorKind::StorageLocked => StatusCode::CONFLICT,
        ErrorKind::LimitExceeded => StatusCode::PAYLOAD_TOO_LARGE,
        ErrorKind::StorageCorrupt | ErrorKind::StorageIo | ErrorKind::StorageUncertain => {
            StatusCode::INTERNAL_SERVER_ERROR
        }
    }
}

fn error_response(status: StatusCode, err: DbError) -> Response {
    let safe_msg = match err.kind {
        ErrorKind::StorageIo => {
            "Storage write or read operation failed; previous committed snapshot remains intact"
                .to_string()
        }
        _ => err.message.clone(),
    };
    let payload = ErrorEnvelope {
        ok: false,
        error: SafeErrorPayload {
            kind: err.kind,
            code: err.code(),
            message: safe_msg,
            span: err.span,
        },
    };
    (status, Json(payload)).into_response()
}

fn db_err_response(err: DbError) -> Response {
    error_response(error_status(err.kind), err)
}

#[derive(Serialize)]
struct StatusResponse {
    ok: bool,
    mode: &'static str,
    engine: &'static str,
    storage_kind: &'static str,
    db_name: String,
    file_bytes: u64,
    table_count: usize,
    write_count: u64,
    csrf_token: String,
    limits: LimitsPayload,
    role_simulation_note: &'static str,
    relationship_note: &'static str,
}

#[derive(Serialize)]
struct LimitsPayload {
    max_sql_bytes: usize,
    max_tables: usize,
    max_columns_per_table: usize,
    max_rows_per_table: usize,
    max_snapshot_bytes: usize,
}

async fn get_status(State(state): State<AppState>) -> Response {
    let Ok(engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };

    let file_bytes = engine.store().file_size().unwrap_or(0);
    Json(StatusResponse {
        ok: true,
        mode: "native",
        engine: "RustDB Pure-Rust Relational Engine",
        storage_kind: "Native local binary file (RUSTDB01 v1)",
        db_name: state.db_label.clone(),
        file_bytes,
        table_count: engine.list_tables().len(),
        write_count: engine.store().write_count(),
        csrf_token: state.csrf_token.clone(),
        limits: LimitsPayload {
            max_sql_bytes: MAX_SQL_BYTES,
            max_tables: MAX_TABLES,
            max_columns_per_table: MAX_COLUMNS_PER_TABLE,
            max_rows_per_table: MAX_ROWS_PER_TABLE,
            max_snapshot_bytes: MAX_SNAPSHOT_BYTES,
        },
        role_simulation_note: "Demo roles (Viewer, Editor, Admin) are enforced server-side on parsed SQL ASTs for classroom demonstration, not cryptographic authentication.",
        relationship_note: "PRIMARY KEY, NOT NULL, and strict column types are enforced inside the RustDB core engine. Foreign-key existence, parent delete/ID-update restrictions, UNIQUE email/department/enrollment tuples, and status domains are enforced by the Rust UniversityService application layer.",
    })
    .into_response()
}

#[derive(Serialize)]
struct TableSummary {
    name: String,
    column_count: usize,
    row_count: usize,
    schema: TableSchema,
}

#[derive(Serialize)]
struct TablesResponse {
    ok: bool,
    tables: Vec<TableSummary>,
}

async fn get_tables(State(state): State<AppState>) -> Response {
    let Ok(engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };
    let tables = engine
        .database()
        .tables()
        .map(|t| TableSummary {
            name: t.schema.name.clone(),
            column_count: t.schema.columns.len(),
            row_count: t.rows.len(),
            schema: t.schema.clone(),
        })
        .collect();
    Json(TablesResponse { ok: true, tables }).into_response()
}

#[derive(Serialize)]
struct SchemaResponse {
    ok: bool,
    schema: TableSchema,
    row_count: usize,
}

async fn get_table_schema(
    State(state): State<AppState>,
    AxumPath(name): AxumPath<String>,
) -> Response {
    let Ok(engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };
    let canonical = name.to_ascii_lowercase();
    let Some(table) = engine.database().get_table(&canonical) else {
        return db_err_response(DbError::new(
            ErrorKind::TableNotFound,
            format!("Table '{canonical}' does not exist"),
        ));
    };
    Json(SchemaResponse {
        ok: true,
        schema: table.schema.clone(),
        row_count: table.rows.len(),
    })
    .into_response()
}

#[derive(Serialize)]
struct InspectResponse {
    ok: bool,
    inspection: SnapshotInspection,
    last_trace: Option<QueryTrace>,
}

async fn get_inspect(State(state): State<AppState>) -> Response {
    let Ok(engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };
    match engine.inspect_storage() {
        Ok(inspection) => Json(InspectResponse {
            ok: true,
            inspection,
            last_trace: engine.last_trace().cloned(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

#[derive(Deserialize)]
struct QueryRequest {
    sql: String,
    #[serde(default)]
    role: DemoRole,
}

#[derive(Serialize)]
struct QueryResponse {
    ok: bool,
    role: DemoRole,
    elapsed_ms: f64,
    result: WireQueryResult,
    trace: Option<QueryTrace>,
}

async fn post_query(State(state): State<AppState>, Json(req): Json<QueryRequest>) -> Response {
    let Ok(mut engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };

    let started = Instant::now();
    match engine.execute_with_role(&req.sql, req.role) {
        Ok(res) => {
            let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
            Json(QueryResponse {
                ok: true,
                role: req.role,
                elapsed_ms: (elapsed_ms * 1000.0).round() / 1000.0,
                result: res.to_wire(),
                trace: engine.last_trace().cloned(),
            })
            .into_response()
        }
        Err(err) => db_err_response(err),
    }
}

#[derive(Serialize)]
struct UniversityOverviewResponse {
    ok: bool,
    seeded: bool,
    departments: Vec<DepartmentRecord>,
    students: Vec<StudentRecord>,
    courses: Vec<CourseRecord>,
    enrollments: Vec<EnrollmentRecord>,
    linked_enrollments: Vec<LinkedEnrollmentView>,
}

async fn get_university_overview(State(state): State<AppState>) -> Response {
    let Ok(mut engine) = state.engine.lock() else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"),
        );
    };

    let has_all = ["departments", "students", "courses", "enrollments"]
        .iter()
        .all(|t| engine.table_schema(t).is_some());

    if !has_all {
        return Json(UniversityOverviewResponse {
            ok: true,
            seeded: false,
            departments: vec![],
            students: vec![],
            courses: vec![],
            enrollments: vec![],
            linked_enrollments: vec![],
        })
        .into_response();
    }

    let departments = match UniversityService::list_departments(&mut engine) {
        Ok(v) => v,
        Err(e) => return db_err_response(e),
    };
    let students = match UniversityService::list_students(&mut engine) {
        Ok(v) => v,
        Err(e) => return db_err_response(e),
    };
    let courses = match UniversityService::list_courses(&mut engine) {
        Ok(v) => v,
        Err(e) => return db_err_response(e),
    };
    let enrollments = match UniversityService::list_enrollments(&mut engine) {
        Ok(v) => v,
        Err(e) => return db_err_response(e),
    };
    let linked_enrollments = match UniversityService::list_linked_enrollments(&mut engine) {
        Ok(v) => v,
        Err(e) => return db_err_response(e),
    };

    Json(UniversityOverviewResponse {
        ok: true,
        seeded: true,
        departments,
        students,
        courses,
        enrollments,
        linked_enrollments,
    })
    .into_response()
}

fn extract_role(headers: &HeaderMap) -> DemoRole {
    match headers
        .get("x-rustdb-role")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("viewer") => DemoRole::Viewer,
        Some("editor") => DemoRole::Editor,
        _ => DemoRole::Admin,
    }
}

#[derive(Serialize)]
struct MutationResponse {
    ok: bool,
    result: WireQueryResult,
}

async fn post_department(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(rec): Json<DepartmentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::create_department(&mut engine, role, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn put_department(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(rec): Json<DepartmentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::update_department(&mut engine, role, id, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn delete_department(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::delete_department(&mut engine, role, id) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn post_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(rec): Json<StudentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::create_student(&mut engine, role, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn put_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(rec): Json<StudentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::update_student(&mut engine, role, id, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn delete_student(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::delete_student(&mut engine, role, id) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn post_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(rec): Json<CourseRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::create_course(&mut engine, role, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn put_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(rec): Json<CourseRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::update_course(&mut engine, role, id, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn delete_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::delete_course(&mut engine, role, id) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn post_enrollment(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(rec): Json<EnrollmentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::create_enrollment(&mut engine, role, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn put_enrollment(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(rec): Json<EnrollmentRecord>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::update_enrollment(&mut engine, role, id, &rec) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn delete_enrollment(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
) -> Response {
    let role = extract_role(&headers);
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::delete_enrollment(&mut engine, role, id) {
        Ok(res) => Json(MutationResponse {
            ok: true,
            result: res.to_wire(),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

#[derive(Serialize)]
struct SeedResponse {
    ok: bool,
    statements_executed: usize,
    message: String,
}

async fn post_seed_university(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let role = extract_role(&headers);
    if role != DemoRole::Admin {
        return db_err_response(DbError::new(
            ErrorKind::PermissionDenied,
            "Only the Admin demo role can seed initial tables",
        ));
    }
    let Ok(mut engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    match UniversityService::seed_university(&mut engine) {
        Ok(count) => Json(SeedResponse {
            ok: true,
            statements_executed: count,
            message: format!("Seeded synthetic university dataset ({count} SQL statements)."),
        })
        .into_response(),
        Err(err) => db_err_response(err),
    }
}

async fn get_backup_download(State(state): State<AppState>) -> Response {
    let Ok(engine) = state.engine.lock() else {
        return db_err_response(DbError::new(ErrorKind::StorageIo, "Engine mutex poisoned"));
    };
    let bytes = match rustdb_engine::StorageBackend::read_raw_bytes(engine.store()) {
        Ok(b) => b,
        Err(err) => return db_err_response(err),
    };
    if let Err(err) = decode_snapshot(&bytes) {
        return db_err_response(err);
    }

    let safe_label = sanitize_download_filename(&state.db_label);
    let filename = format!("backup-{safe_label}");
    let disposition = format!("attachment; filename=\"{filename}\"");
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
