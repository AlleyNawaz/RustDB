use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use rustdb_engine::{Engine, NativeFileStore, UniversityService};
use rustdb_server::{AppState, build_router};
use serde_json::{Value, json};
use tempfile::tempdir;
use tower::ServiceExt;

async fn body_json(resp: axum::response::Response) -> Value {
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn server_enforces_csrf_origin_role_ast_and_lossless_i64() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("server_test.rdb");
    let store = NativeFileStore::create(&db_path).unwrap();
    let mut engine = Engine::open(store).unwrap();
    UniversityService::seed_test_fixture(&mut engine).unwrap();

    let state = AppState::new(engine, dir.path().to_path_buf());
    let token = state.csrf_token.clone();
    let app = build_router(state);

    // 1. GET /api/status succeeds on loopback Host
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/status")
                .header(header::HOST, "127.0.0.1:3030")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let status_json = body_json(resp).await;
    assert_eq!(status_json["mode"], "native");
    assert_eq!(status_json["csrf_token"], token);

    // 2. Reject missing CSRF token on POST /api/query
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/query")
                .header(header::HOST, "127.0.0.1:3030")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({"sql": "SELECT * FROM students;", "role": "viewer"}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // 3. Reject cross-origin POST even with token
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/query")
                .header(header::HOST, "127.0.0.1:3030")
                .header(header::ORIGIN, "https://evil.example")
                .header("x-rustdb-token", &token)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({"sql": "SELECT * FROM students;", "role": "viewer"}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // 4. SYSTEM-043: Viewer write rejected based on AST with mixed case & leading spaces
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/query")
                .header(header::HOST, "127.0.0.1:3030")
                .header("x-rustdb-token", &token)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "sql": "   iNsErT INTO departments VALUES (99, 'Denied');",
                        "role": "viewer"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    let denied = body_json(resp).await;
    assert_eq!(denied["error"]["code"], "permission_denied");

    // 5. Lossless i64::MAX and i64::MIN transport through JSON wire format (GUI-045, GUI-046)
    let create_req = Request::builder()
        .method(Method::POST)
        .uri("/api/query")
        .header(header::HOST, "127.0.0.1:3030")
        .header("x-rustdb-token", &token)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "sql": "CREATE TABLE bigints (id INTEGER PRIMARY KEY, val INTEGER);",
                "role": "admin"
            })
            .to_string(),
        ))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(create_req).await.unwrap().status(),
        StatusCode::OK
    );

    for (id, num) in [(1, "9223372036854775807"), (2, "-9223372036854775808")] {
        let ins_req = Request::builder()
            .method(Method::POST)
            .uri("/api/query")
            .header(header::HOST, "127.0.0.1:3030")
            .header("x-rustdb-token", &token)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "sql": format!("INSERT INTO bigints VALUES ({id}, {num});"),
                    "role": "admin"
                })
                .to_string(),
            ))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(ins_req).await.unwrap().status(),
            StatusCode::OK
        );
    }

    let sel_req = Request::builder()
        .method(Method::POST)
        .uri("/api/query")
        .header(header::HOST, "127.0.0.1:3030")
        .header("x-rustdb-token", &token)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"sql": "SELECT id, val FROM bigints;", "role": "viewer"}).to_string(),
        ))
        .unwrap();
    let sel_resp = app.clone().oneshot(sel_req).await.unwrap();
    assert_eq!(sel_resp.status(), StatusCode::OK);
    let sel_json = body_json(sel_resp).await;
    assert_eq!(
        sel_json["result"]["rows"][0][1]["value"],
        "9223372036854775807"
    );
    assert_eq!(
        sel_json["result"]["rows"][1][1]["value"],
        "-9223372036854775808"
    );

    // 6. Backup download returns valid RUSTDB01 bytes
    let bak_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/backup/download")
                .header(header::HOST, "127.0.0.1:3030")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bak_resp.status(), StatusCode::OK);
    let bak_bytes = bak_resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&bak_bytes[0..8], b"RUSTDB01");
}

#[tokio::test]
async fn server_rejects_spoofed_host_origin_cross_site_and_uses_random_tokens() {
    let dir = tempdir().unwrap();
    let db1 = dir.path().join("sec1.rdb");
    let db2 = dir.path().join("sec2.rdb");
    let eng1 = Engine::open(NativeFileStore::create(&db1).unwrap()).unwrap();
    let eng2 = Engine::open(NativeFileStore::create(&db2).unwrap()).unwrap();

    let state1 = AppState::new(eng1, dir.path().to_path_buf());
    let state2 = AppState::new(eng2, dir.path().to_path_buf());
    assert_eq!(state1.csrf_token.len(), 32);
    assert_ne!(
        state1.csrf_token, state2.csrf_token,
        "independent server instances must generate distinct random session tokens"
    );

    let token = state1.csrf_token.clone();
    let app = build_router(state1);

    // Reject spoofed Host headers (DNS rebinding / userinfo / suffix tricks / missing Host)
    for bad_host in [
        "evil.example:3030",
        "127.0.0.1:80.evil.com",
        "localhost:80@evil.com",
        "localhost:0",
        "localhost:99999",
        "127.0.0.1:3030/path",
        "[::1]:bad",
    ] {
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/status")
                    .header(header::HOST, bad_host)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::FORBIDDEN,
            "must reject spoofed Host: {bad_host}"
        );
    }

    // Missing Host header on HTTP/1.1 is rejected
    let no_host = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(no_host.status(), StatusCode::FORBIDDEN);

    // Reject spoofed Origin headers on both GET and POST (even with valid token)
    for bad_origin in [
        "http://localhost:80@evil.com",
        "http://127.0.0.1:80.evil.com",
        "https://evil.example",
        "http://localhost:3030/evil",
        "null",
    ] {
        let get_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/status")
                    .header(header::HOST, "127.0.0.1:3030")
                    .header(header::ORIGIN, bad_origin)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            get_resp.status(),
            StatusCode::FORBIDDEN,
            "must reject cross-origin GET /api/status from {bad_origin}"
        );

        let post_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/query")
                    .header(header::HOST, "127.0.0.1:3030")
                    .header(header::ORIGIN, bad_origin)
                    .header("x-rustdb-token", &token)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"sql": "SELECT 1;"}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            post_resp.status(),
            StatusCode::FORBIDDEN,
            "must reject cross-origin POST /api/query from {bad_origin}"
        );
    }

    // Reject Sec-Fetch-Site: cross-site on read and download endpoints
    for uri in ["/api/status", "/api/backup/download"] {
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header(header::HOST, "127.0.0.1:3030")
                    .header("sec-fetch-site", "cross-site")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::FORBIDDEN,
            "must reject Sec-Fetch-Site: cross-site on {uri}"
        );
    }

    // Valid IPv6 loopback [::1]:3030 Host + Origin succeeds and returns security headers
    let ipv6_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/status")
                .header(header::HOST, "[::1]:3030")
                .header(header::ORIGIN, "http://[::1]:3030")
                .header("sec-fetch-site", "same-origin")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ipv6_resp.status(), StatusCode::OK);
    assert_eq!(
        ipv6_resp
            .headers()
            .get(header::X_CONTENT_TYPE_OPTIONS)
            .unwrap(),
        "nosniff"
    );
    assert_eq!(
        ipv6_resp.headers().get(header::REFERRER_POLICY).unwrap(),
        "no-referrer"
    );
    assert_eq!(
        ipv6_resp
            .headers()
            .get("cross-origin-resource-policy")
            .unwrap(),
        "same-origin"
    );
    assert!(
        ipv6_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .unwrap()
            .to_str()
            .unwrap()
            .contains("object-src 'none'")
    );
}
