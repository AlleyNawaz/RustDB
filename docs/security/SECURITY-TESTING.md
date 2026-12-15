# Security Testing and Verification

RustDB maintains reproducible local and CI security test suites covering Rust memory/parser/codec safety, SQL semantics, loopback server defenses, browser Wasm isolation, and supply-chain integrity.

## Automated Local and CI Checks

| Check | Command | What It Verifies |
|---|---|---|
| Rust formatting and strict lints | `cargo fmt --all -- --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo clippy -p rustdb-wasm --target wasm32-unknown-unknown --locked -- -D warnings` | Zero compiler/Clippy warnings across native and `wasm32` targets |
| Workspace unit, integration, and security/fuzz tests | `cargo test --workspace --locked` | Engine unit tests, `crates/engine/tests/security_and_fuzz.rs` (2,000-case deterministic SQL parser fuzz, pathological `LIKE`, v2 every-byte truncation & every-byte CRC32 bit-flip, 1,000-case binary codec fuzz, JOIN probe cap, randomized secondary index vs full-scan oracle, self-FK cascade cycle), Unix `0600` & symlink rejection (`storage.rs`), CLI symlink rejection (`cli_and_restart.rs`), and loopback server Host/Origin/Sec-Fetch-Site/CSPRNG CSRF tests (`server_api.rs`) |
| SQLite differential semantics | `cargo build --release -p rustdb-cli --locked && node scripts/security/sql-differential.mjs` | 25 differential SQL cases comparing `rustdb-cli` against host `sqlite3` (three-valued NULL logic, `IN`/`NOT IN`, `BETWEEN`, `LIKE`, `INNER`/`LEFT JOIN`, `GROUP BY`/`HAVING`, `DISTINCT`, `ORDER BY`/`LIMIT`/`OFFSET`, `BEGIN`/`ROLLBACK`, `CHECK`, `UNIQUE`, `FK ON DELETE CASCADE`, secondary index parity, `i64` extremes) |
| Dependency & license audit | `cargo audit --deny warnings && cargo deny check && npm audit && osv-scanner scan source --lockfile Cargo.lock --lockfile package-lock.json` | Zero known Rust/npm advisories, zero yanked crates, allowed licenses only, locked sources |
| Secret history scan | `gitleaks git --redact --no-banner .` | Zero leaked credentials across full commit history |
| SBOM generation | `node scripts/security/generate-sbom.mjs --out /tmp/rustdb-sbom.cdx.json --check` | Valid CycloneDX 1.5 inventory of all Cargo and npm dependencies |
| Web build, donations, and header policy | `bash scripts/build-web.sh --prebuilt-ok && node --test scripts/site/*.test.mjs scripts/bench/*.test.mjs && bash scripts/site/vercel-sim.sh` | Hashed Wasm manifest & SHA-256 integrity, zero `/api/` references in `/playground/`, zero `innerHTML` in client runtime JS, exact 5-network USDT addresses & `jsQR` QR decode, `vercel.json` security headers, Vercel upload simulation |
| Real-browser Studio QA matrix & site interactions | `node scripts/browser-qa/studio-qa-matrix.mjs` and `node scripts/browser-qa/interactions.mjs` against `serve-dist.mjs` | Real Chromium execution of Wasm worker, IndexedDB persistence, CRC32 corruption recovery, XSS cell inertness, lossless `i64` display, zero CSP violations, zero console errors, search without `innerHTML`, and all 5 USDT donation flows |

## Testing Scope and Honest Limitations

- **Deterministic fuzzing vs coverage-guided fuzzing.** `crates/engine/tests/security_and_fuzz.rs` runs deterministic seeded fuzzing on stable Rust in every CI build. Coverage-guided `cargo-fuzz` / `libFuzzer` and `cargo-miri` require a nightly toolchain and were not run on this stable-only environment.
- **Browser engine coverage.** Local and CI headless browser suites execute in Chromium (`google-chrome`). Automated Firefox and WebKit/Safari matrix runs are not yet configured in CI and are tracked explicitly as not run until dedicated browser runners are added.
- **No destructive testing against production.** Fuzzing, oversized payload tests, and corruption tests run strictly locally or inside ephemeral CI containers, never against `https://rustdb.vercel.app`.
