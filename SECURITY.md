# Security Policy

## Maturity & Intended Deployment Boundary

RustDB is currently a **Developer Preview**. It is designed for:
- Local embedded Rust library usage (`rustdb-engine`)
- Local CLI and interactive shell usage (`rustdb-cli`)
- Local loopback developer workbench usage (`rustdb-server` bound to `127.0.0.1`)
- Isolated client-side browser sandbox exploration (`https://rustdb.vercel.app/playground/`)

**Do NOT expose `rustdb-server` directly on the public internet or untrusted networks.** The current loopback server does not implement user authentication, password hashing, TLS termination, multi-tenant authorization, or rate limiting. The `Demo Role` selector (`Viewer`, `Editor`, `Admin`) is an educational AST statement filter, not cryptographic authentication or RBAC.

## Threat Model & Current Mitigations

| Threat Surface | Mitigation Implemented | Residual Boundary |
|---|---|---|
| Malicious or stacked SQL input | Single-statement parser rejects trailing tokens/statements (`[parse_error]`), bounded SQL length (`MAX_SQL_BYTES`), bounded recursion depth, strict typing, zero shell execution | No bind parameters yet for remote clients |
| Malformed / truncated `.rdb` files | Fixed `RUSTDB01` magic/version/flags header, exact payload length verification, strict bounded allocations before decoding (`MAX_TABLES`, `MAX_ROWS_PER_TABLE`, `MAX_TEXT_BYTES`, `MAX_SNAPSHOT_BYTES`), every-byte truncation tests with 0 panics | Whole-snapshot format has no cryptographic signature or page-level checksums yet |
| Path traversal on native storage | `resolve_safe_db_path()` rejects parent-directory traversal outside allowed root; HTTP API never accepts arbitrary client filesystem paths | Local CLI trusts paths explicitly supplied by the local OS user |
| Browser XSS in Studio / Playground | All database cell values, table names, error strings, and AST text render via `textContent` / DOM node APIs (zero `innerHTML` with untrusted data); strict CSP header in `vercel.json` | Requires keeping browser sandbox isolated from third-party scripts |
| Local CSRF / DNS rebinding | `rustdb-server` binds `127.0.0.1` only, validates loopback `Host` and `Origin` headers, and requires per-session `X-RustDB-Token` on all mutating HTTP routes | Loopback-only protection; do not reverse-proxy publicly without adding real auth |
| Browser sandbox privacy | Browser WASM playground executes 100% locally in the user's browser; zero SQL queries, records, or telemetry are sent to any server | Browser IndexedDB data can be cleared by the user or browser storage policies |

## Reporting a Vulnerability

Please report security issues responsibly through the repository's GitHub Security tab or issue tracker:
- Repository: `https://github.com/AlleyNawaz/RustDB`
- Security Advisories (if enabled on the repository): `https://github.com/AlleyNawaz/RustDB/security/advisories`

Please include reproduction steps, affected commit SHA or version, platform, and expected vs. observed behavior. Do not include private personal data or real credentials in public reports.
