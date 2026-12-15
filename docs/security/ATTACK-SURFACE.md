# RustDB Attack Surface Inventory

This document enumerates every external entry point, data sink, storage interface, and privileged boundary in RustDB at commit `c6bdbe664be6758d8508fd3177996eb38652e2b5`.

## 1. Public Web Attack Surface (`https://rustdb.vercel.app`)

| Entry Point | Inputs Accepted | Processing Layer | Security Controls |
|---|---|---|---|
| `GET /playground/` | URL path, query/hash (ignored by DB engine), browser theme pref | Static HTML + `studio.<hash>.js` | Strict CSP (`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP/Permissions-Policy. |
| SQL Editor & Script Runner | Arbitrary UTF-8 SQL statements and multi-statement scripts | Dedicated Web Worker -> `rustdb-wasm` -> `rustdb-engine` | Lexer/parser/executor bounds (`64 KiB`/stmt, `4 MiB`/script, depth `32`, `IN` cap `1024`, JOIN probe cap), zero network I/O, worker termination cancel. |
| `.rdb` Import / Restore | User-selected binary files (`File.arrayBuffer()`) | UI size pre-check -> Worker -> `inspect_snapshot_bytes_json` + `from_snapshot_bytes` | Hard `32 MiB` pre-read & decode cap, strict `RUSTDB01` v1/v2 validation, CRC32 check on v2, full catalog/FK/CHECK/index validation before replacing or saving DB. |
| CSV Import | User-selected `.csv`/`.tsv`/`.txt` files or pasted text | UI size pre-check -> RFC 4180 `parseCsv` -> validated SQL script | Pre-read `10 MiB` cap, `10,000` row cap, reserved-keyword-safe identifier sanitizer, NUL-byte rejection, strict literal typing, atomic script rollback on error. |
| CSV / JSON / SQL / `.rdb` Export | Active query results or database snapshot | `protocol.mjs` + Worker -> Blob download | Spreadsheet formula neutralization (`=`, `+`, `-`, `@`, tab/CR/leading whitespace) on CSV export, lossless `i64` string encoding in JSON, sanitized download filenames. |
| Docs Search (`/search-index.json`) | User search query string | `site/assets/site.js` | Pure DOM construction (`textContent` + `<mark>` nodes, zero `innerHTML`), strict relative URL check (`url.startsWith("/")`). |
| Roadmap & Benchmarks Filters | URL query params (`?status=`, `?category=`, `?metric=`, `?group=`) | `site/assets/roadmap.js`, `site/assets/benchmarks.js` | Allowlisted enum checks only; values never interpolated into HTML or URLs. |
| Multi-Network USDT Support (`/support/`) | User click/keyboard network selection, optional reference amount | `site/scripts/support-client.mjs` + frozen `site/data/donations.json` | URL query/hash ignored completely; addresses read exclusively from deep-frozen canonical config; 100% local SVG/PNG QR generation; zero external scripts or wallet APIs. |

## 2. Browser Storage & Cross-Tab Surface

- **IndexedDB (`rustdb_studio_v2`):** Stores binary `RUSTDB01` snapshots, generation numbers, and 1-step `previousBytes` backup per database ID. Same-origin isolated by browser SOP; **not encrypted at rest** (documented transparently).
- **Legacy IndexedDB (`rustdb_wasm_storage`):** Read-only one-time migration check when `rustdb_studio_v2` has zero databases; never destructively deletes legacy data.
- **Web Locks (`navigator.locks`) + `BroadcastChannel` (`rustdb_studio_sync_v2`):** Per-database exclusive writer lock (`rustdb_studio_writer_<dbId>`) backed by atomic IndexedDB generation CAS so even browsers without Web Locks cannot silently overwrite newer generations.
- **`localStorage`:** Stores theme preference (`rustdb_site_theme`), motion-pause flags, active database ID, query tabs, saved queries, and recent query history locally in the browser profile. Never transmitted over the network; clearable via Settings or browser site data controls.

## 3. Native & Loopback Attack Surface (Local Install Only)

| Entry Point | Inputs Accepted | Security Controls |
|---|---|---|
| `rustdb-cli` subcommands (`create`, `open`, `exec`, `script`, `doctor`, `inspect`, `backup`, `restore`) | CLI args, `.rdb` paths, `.rsql` files, stdin REPL | Symlink rejection, regular-file checks, bounded reads (`32 MiB` `.rdb`, `4 MiB` `.rsql`), `0600` Unix permissions on newly created DB/lock/backup/temp files, exclusive advisory `.lock`, mandatory `--confirm` on destructive `restore`, atomic write + `sync_all` + rename. |
| `rustdb-server` HTTP API (`127.0.0.1:<port>`) | HTTP headers (`Host`, `Origin`, `Sec-Fetch-Site`, `X-RustDB-Token`, `X-RustDB-Role`), JSON payloads up to `128 KiB` | Binds `127.0.0.1` only; strict loopback `Host` + `Origin` + `Sec-Fetch-Site` checks; 128-bit CSPRNG `X-RustDB-Token` with constant-time compare on all mutations; sanitized backup `Content-Disposition`; strict loopback CSP/XFO/nosniff/CORP/Referrer-Policy. |
| `RustDB.app` macOS Launcher | Bundle resources, `~/Library/Application Support/RustDB`, env overrides (`RUSTDB_STUDIO_DATA_DIR`, `RUSTDB_STUDIO_LOG_DIR`) | Resolves helpers strictly from `Bundle.main`; invokes subprocesses via `Process.arguments` array (no shell interpolation); validates orphan PID executable via `proc_pidpath` + `realpath` before signalling. |

## 4. Build, Dependency & Deployment Surface

- **Rust crates (`Cargo.lock`):** 71 locked packages; zero `unsafe` blocks in workspace-owned crates (`crates/*`); audited via `cargo audit`, `cargo deny`, and `osv-scanner`.
- **Node build/test tooling (`package-lock.json`):** 5 direct devDependencies (`esbuild`, `three`, `qrcode-generator`, `jsqr`, `pngjs`), 31 total locked packages, installed via `npm ci --include=dev`; audited via `npm audit` and `osv-scanner`.
- **Static build output (`dist/`):** Assembled by `scripts/build-web.sh` + `site/build.mjs` with `verifyDist` checks (allowlist audit, zero `.rdb`/`.env`/private docs, zero inline `<script>` or `style=""`, zero broken links).
- **GitHub Actions (`.github/workflows/`):** All actions SHA-pinned with `persist-credentials: false`, least-privilege `permissions`, and gated `release` environment for Apple Developer ID secrets.
