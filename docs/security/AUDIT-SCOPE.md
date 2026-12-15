# RustDB Security Audit Scope

## 1. Audited Target & Baseline

- **Project:** RustDB (pure-Rust relational SQL engine, WebAssembly browser SQL Studio, native CLI, loopback Studio server, macOS launcher bundle, static product/docs/support site)
- **Repository:** `https://github.com/AlleyNawaz/RustDB`
- **Production Website:** `https://rustdb.vercel.app`
- **Browser SQL Studio:** `https://rustdb.vercel.app/playground/`
- **Baseline Commit Verified:** `c6bdbe664be6758d8508fd3177996eb38652e2b5` (`main`)
- **Audit Branch:** `sec/comprehensive-audit`
- **Audit Date:** 2026-12-15

## 2. Components In Scope

Every source crate, runtime layer, build script, deployment manifest, and CI workflow in the repository is audited directly from source:

| Area | Primary Source Paths | Runtime / Trust Zone |
|---|---|---|
| Core Rust SQL Engine | `crates/engine/src/{lexer,parser,ast,validate,query,executor,catalog,types,error,service}.rs` | Native library + `wasm32-unknown-unknown` |
| Binary Storage & Codec | `crates/engine/src/{codec,storage}.rs` | Untrusted `.rdb` bytes + native filesystem |
| WebAssembly Adapter | `crates/wasm/src/lib.rs`, `web/wasm/rustdb_wasm*` | Dedicated Browser Web Worker |
| Browser Web Studio | `site/studio-web/{app,client,worker,storage,protocol,editor,page}.mjs`, `studio.css` | Browser main thread + Worker + IndexedDB |
| Public Editorial, Docs & Benchmarks | `site/{build,docs-data}.mjs`, `site/pages/*`, `site/assets/*`, `site/lib/*` | Static CDN output (`dist/`) |
| Multi-Network USDT Support System | `site/data/donations.json`, `site/lib/{donations,qr}.mjs`, `site/pages/support.mjs`, `site/scripts/support-client.mjs` | Static build + client-side QR/clipboard |
| Native CLI | `crates/cli/src/main.rs` | Local OS user process |
| Local Loopback Studio Server | `crates/server/src/{lib,main}.rs`, `web/{index.html,app.js,transport.js,styles.css}` | `127.0.0.1` HTTP server |
| macOS Application Bundle | `packaging/macos/launcher/main.swift`, `packaging/macos/Info.plist.in`, `scripts/macos/*.sh` | Local macOS AppKit app + helper subprocesses |
| Supply Chain, CI & Hosting | `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `.github/workflows/*.yml`, `vercel.json`, `.vercelignore`, `scripts/build-web.sh` | GitHub Actions + Vercel static deployment |

## 3. Out-of-Scope & Safety Boundaries

- **No Denial-of-Service against production:** All fuzzing, stress, memory-exhaustion, and adversarial tests execute exclusively against local Rust tests, local `serve-dist.mjs`, or local isolated browser profiles.
- **Safe production verification only:** Live checks against `https://rustdb.vercel.app` are limited to low-volume HTTP header/manifest verification and read-only/client-local browser smoke tests.
- **No unauthorized credential or access-control changes:** Repository access controls, Git history rewrites, and third-party account settings are never altered without explicit authorization.
- **No cryptocurrency transfers:** All donation-system tests verify configuration immutability, address formatting, clipboard output, and independent `jsQR` decoding locally without initiating network transfers.
- **Preservation guarantee:** Existing working features, the five approved USDT receiving addresses in `site/data/donations.json`, native CLI/server workflows, and `RUSTDB01` v1 backward compatibility are preserved.
- **Honest claims boundary:** RustDB is a Developer Preview. Neither this audit nor its documentation claims independent third-party audit certification, OWASP certification, enterprise readiness, or absolute immunity from defects.

## 4. Environment & Coverage Disclosures

- **Local audit host:** macOS arm64 (`aarch64-apple-darwin`), Rust stable (`rustc` + `wasm32-unknown-unknown`), Node.js, Homebrew security tools (`cargo-audit 0.23.0`, `cargo-deny 0.22.3`, `osv-scanner 2.7.1`, `gitleaks 8.30.1`), `sqlite3` for SQL differential verification, and headless Chromium (`Chrome/159.0.8154.59`).
- **Unavailable local environments:** Automated Firefox, WebKit/Safari, Edge, Windows, and mobile physical-device test runners are not installed on this local host. Where executed in GitHub Actions Linux runners, those results are recorded separately; unavailable platforms are explicitly labeled `Not Run`.
