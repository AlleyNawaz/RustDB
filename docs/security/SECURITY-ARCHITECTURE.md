# Security Architecture

## Design Principles

RustDB follows five concrete security engineering principles across its Rust workspace and static browser deployment:

1. **Memory safety without `unsafe` Rust.** Every crate in the workspace (`rustdb-engine`, `rustdb-cli`, `rustdb-server`, `rustdb-wasm`) contains zero `unsafe` blocks. CI enforces this invariant in `.github/workflows/security.yml`.
2. **Explicit resource ceilings at every untrusted boundary.** SQL length, script size, statement counts, expression depth, `IN` list length, join probe budgets, KV TTL bounds, row limits, table limits, and `.rdb` snapshot size are bounded before allocation or quadratic work.
3. **Browser-local isolation by default.** The public `/playground/` web IDE runs the real Rust engine compiled to WebAssembly inside a dedicated Web Worker. Zero SQL queries, schema definitions, rows, or telemetry leave the browser.
4. **Zero raw HTML injection sinks.** Client-side runtime scripts (`site/assets/site.js`, `site/studio-web/*.mjs`, `web/app.js`) render untrusted text, SQL diagnostics, table cells, and search excerpts exclusively via `textContent` and DOM element APIs (`createElement`, `createTextNode`).
5. **Defense-in-depth deployment headers.** Both `vercel.json` (static production site) and `rustdb-server` (local loopback workbench) emit strict Content Security Policy, framing, MIME-sniffing, referrer, and cross-origin resource policies.

## Component Trust Boundaries

### 1. Rust Engine (`crates/engine`)

- Single-file transactional relational + key-value database engine.
- `lexer.rs` rejects NUL bytes and enforces `MAX_SQL_BYTES` (1 MiB), `MAX_SCRIPT_BYTES` (4 MiB), and `MAX_SCRIPT_STATEMENTS` (20,000).
- `parser.rs` enforces `MAX_EXPR_DEPTH` (64), `MAX_IN_LIST_ITEMS` (1,024), and `MAX_KV_TTL_SECONDS` (`3,153,600,000` seconds, 100 years).
- `query.rs` enforces `MAX_JOIN_PROBES` (2,000,000) across both hash joins and nested-loop joins, plus intermediate row limits (`MAX_ROWS_PER_TABLE`) on every join path including unmatched `LEFT JOIN` rows.
- `executor.rs` uses checked 64-bit integer arithmetic (`checked_add`, `checked_mul`, `i128` TTL remaining-seconds math) to prevent silent wraparound and panics.
- `storage.rs` enforces `resolve_safe_db_path()` confinement for managed roots, rejects symlinks and non-regular files in `read_bounded_file`, and creates database files, lock files, temp files, and backups with Unix mode `0600` (owner read/write only).

### 2. Local CLI (`crates/cli`) and Loopback Server (`crates/server`)

- `rustdb-cli` operates only on paths explicitly provided by the local OS user, while enforcing bounded non-symlink regular-file reads on `doctor` and `script` commands.
- `rustdb-server` binds exclusively to `127.0.0.1` (non-loopback bind addresses are rejected).
- Every HTTP request is checked for:
  - Strict loopback `Host` header (required on HTTP/1.1; rejects userinfo `@`, trailing paths, and spoofed hostnames like `127.0.0.1:80.evil.com`).
  - `Sec-Fetch-Site: cross-site` rejection across all routes.
  - Non-loopback `Origin` rejection across `/api/*` reads and mutations.
  - Per-process 128-bit OS-CSPRNG `X-RustDB-Token` verified with constant-time comparison on every mutating request.
- `rustdb-server` is **not** hardened for public internet exposure. It intentionally omits multi-user authentication and TLS termination.

### 3. WebAssembly Bridge (`crates/wasm`) and Browser Worker (`site/studio-web/worker.mjs`)

- `crates/wasm` validates `MAX_SNAPSHOT_BYTES` before copying bytes from JS into Wasm linear memory, clamps `set_clock_ms`, prevents atomic scripts from running while an explicit `BEGIN` transaction is open, and preserves test clock overrides on rollback.
- `site/studio-web/worker.mjs` validates:
  - Same-origin `/playground/` asset paths for `manifest.json`, `wasmUrl`, and `glueUrl`.
  - Exact `PROTOCOL_VERSION` match between UI, manifest, worker, and Wasm bridge.
  - Exact `wasmBytes` length, Wasm binary magic (`00 61 73 6d`), and `SHA-256(wasmBytes) === manifest.wasmSha256` (in secure contexts with `crypto.subtle`) before calling `WebAssembly.compile`.
  - Strict worker message validation (`requestId`, `protocol`, explicit `ALLOWED_OPS` allowlist, plain-object `params`, 4 MiB SQL cap, 32 MiB binary cap).

### 4. Production Static Hosting (`vercel.json`)

Global response headers configured in `vercel.json`:

- `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
- Dedicated worker CSP on `/playground/assets/worker(.*)\.js`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'`
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: geolocation=(), camera=(), microphone=(), payment=(), usb=()`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`

`Cross-Origin-Embedder-Policy` (`COEP`) is not currently enabled because the browser engine runs single-threaded inside its Web Worker without `SharedArrayBuffer`.
