# Security Policy

## Maturity and Intended Deployment Boundary

RustDB is currently a **Developer Preview** (`v0.1.0`). It is designed for:

- Local embedded Rust library usage (`rustdb-engine`)
- Local CLI and interactive shell usage (`rustdb-cli`)
- Local loopback developer workbench usage (`rustdb-server`, bound strictly to `127.0.0.1`)
- Client-side browser database execution (`https://rustdb.vercel.app/playground/`), running the compiled Rust engine inside a dedicated Web Worker with local IndexedDB persistence

**Do not expose `rustdb-server` on the public internet or untrusted networks.** The loopback HTTP workbench does not provide user authentication, password hashing, TLS termination, multi-tenant authorization, or network rate limiting. The `Demo Role` selector (`Viewer`, `Editor`, `Admin`) is an educational AST statement filter, not cryptographic authentication or access control.

## Security Controls Summary

| Surface | Implemented Controls | Known Boundary / Residual Risk |
|---|---|---|
| SQL parser, planner, and executor | Pure-Rust hand-written lexer/parser with zero `unsafe` blocks; single-statement boundary enforcement; explicit resource caps (`MAX_SQL_BYTES = 1 MiB`, `MAX_SCRIPT_BYTES = 4 MiB`, `MAX_SCRIPT_STATEMENTS = 20,000`, `MAX_EXPR_DEPTH = 64`, `MAX_IN_LIST_ITEMS = 1,024`, `MAX_JOIN_PROBES = 2,000,000`, `MAX_KV_TTL_SECONDS = 100 years`); checked integer arithmetic; NUL-byte rejection in text and KV payloads. | No parameterized wire protocol (`$1` / `?`) yet for external network drivers; no wall-clock cooperative query preemption inside synchronous Wasm execution (worker termination handles cancellation in the browser). |
| Binary `.rdb` storage (`RUSTDB01` v1/v2) | Strict magic (`RUSTDB01`), version (`1` or `2`), flags, exact payload length, CRC32 integrity verification on v2 snapshots, canonical identifier and FK/CHECK/KV validation before allocation, bounded caps (`MAX_SNAPSHOT_BYTES = 32 MiB`, `MAX_TABLES = 256`, `MAX_ROWS_PER_TABLE = 10,000`), and Unix owner-only `0600` file permissions on `.rdb`, `.rdb.lock`, backups, and temp files. | CRC32 detects accidental corruption and non-adversarial tampering, not malicious forgery by an attacker who can rewrite both payload and checksum. Snapshot format is unencrypted at rest. |
| Native CLI and loopback server | `rustdb-server` binds `127.0.0.1` only, requires valid loopback `Host` (HTTP/1.1), rejects `Sec-Fetch-Site: cross-site`, rejects non-loopback `Origin`, generates a 128-bit OS-CSPRNG `X-RustDB-Token` verified in constant time, and serves strict CSP/COOP/CORP/Permissions-Policy headers. Native CLI rejects symlinks and non-regular files on `doctor` and `script` reads. | Any local OS process running as the same user can connect to loopback or read `0600` database files. |
| Browser WebAssembly Studio (`/playground/`) | Pure-Rust Wasm compiled to `wasm32-unknown-unknown` and isolated in a dedicated Web Worker; manifest `protocolVersion`, exact `wasmBytes`, Wasm magic (`00 61 73 6d`), and `SHA-256` digest verified before `WebAssembly.compile`; strict worker message allowlist; atomic IndexedDB database creation/rename with 50-DB cap and expected-generation CAS commits; zero `innerHTML` sinks in client runtime JS; spreadsheet-safe CSV export; zero `/api/` requests. | IndexedDB is unencrypted origin-local storage subject to browser eviction or user clearing, and is readable by any script executing under the same origin. Manifest SHA-256 protects against accidental corruption or CDN skew, not a fully compromised hosting origin. |
| Multi-network USDT donations (`/support/`) | Central deep-frozen receiving address config (`site/data/donations.json`), protected by `.github/CODEOWNERS` and automated address/QR tests; zero URL/hash overrides; zero wallet-connect or third-party payment scripts; local QR generation verified by independent `jsQR` decoding. | Receiving addresses are public exchange deposit addresses; transfers on public blockchains are irreversible. |
| Supply chain and deployment | `cargo-audit`, `cargo-deny`, `osv-scanner`, `npm audit`, `gitleaks`, and CycloneDX 1.5 SBOM generation run via `.github/workflows/security.yml`; all GitHub Actions pinned by full commit SHA; `vercel.json` enforces CSP (`object-src 'none'`, `frame-ancestors 'none'`, worker CSP), HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `COOP`, and `CORP`. | Official Apple Developer ID signed and notarized macOS DMGs remain gated on funding for Apple Developer Program membership. |

## Security Documentation Index

Detailed documentation lives under [`docs/security/`](docs/security/):

- [Audit Scope](docs/security/AUDIT-SCOPE.md)
- [Threat Model (STRIDE)](docs/security/THREAT-MODEL.md)
- [Attack Surface Inventory](docs/security/ATTACK-SURFACE.md)
- [Security Architecture](docs/security/SECURITY-ARCHITECTURE.md)
- [Browser Storage Security](docs/security/BROWSER-STORAGE.md)
- [File Format Security](docs/security/FILE-FORMAT-SECURITY.md)
- [Dependency Policy](docs/security/DEPENDENCY-POLICY.md)
- [Release Security](docs/security/RELEASE-SECURITY.md)
- [Security Testing](docs/security/SECURITY-TESTING.md)
- [Disclosure Policy](docs/security/DISCLOSURE-POLICY.md)

## Reporting a Vulnerability

Do **not** open a public GitHub issue for suspected security vulnerabilities.

1. Use GitHub Private Vulnerability Reporting if enabled: `https://github.com/AlleyNawaz/RustDB/security/advisories/new`.
2. If private advisories are unavailable on the repository, contact the maintainer (`@AlleyNawaz`) directly via GitHub before public disclosure.

See [Disclosure Policy](docs/security/DISCLOSURE-POLICY.md) for response timelines, scope, and safe-harbor guidelines.
