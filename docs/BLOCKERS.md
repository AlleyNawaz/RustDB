# RustDB Blockers and Constraints

Active and resolved blockers recorded honestly during development.

## Active Items

1. **Windows Native Execution Verification**
   - Status: Not executed on a Windows host
   - Details: All native Rust build, test, CLI, server, and browser checks were executed on macOS arm64 (Apple Silicon), and `.github/workflows/ci.yml` targets Ubuntu Linux (`ubuntu-latest`). Equivalent Windows PowerShell Cargo commands are documented in `README.md` with an explicit platform note.
2. **Cross-Engine Browser Matrix (Firefox & WebKit/Safari Automated Execution)**
   - Status: Not installed locally for automated CDP/WebDriver execution
   - Details: Automated browser QA (`scripts/browser-qa/interactions.mjs`, `capture.mjs`, `studio-qa-matrix.mjs`, `run-wasm-bench.mjs`) ran in real Chromium/Brave (`Chrome/159`) across desktop (1440px) and mobile (390px, 320px) dark/light profiles. Firefox and Safari/WebKit automated profiles were not executed on this host and are reported honestly as not run rather than assumed passing.
3. **Apple Developer ID & Notarization Credentials**
   - Status: Awaiting Apple Developer Program membership ($99/year)
   - Details: Official notarized macOS DMG releases await Apple Developer ID signing and notarization secrets; voluntary contributions are accepted on `/support/`.

## Resolved Items

1. **Public `/playground/` Disconnected State & Main-Thread Wasm Failure**
   - Resolution: Separated public `/playground/` completely from native `/api/status` probing by building `site/studio-web/` with a dedicated ES-module Web Worker, content-hashed `/playground/manifest.json` verification, multi-database IndexedDB CAS persistence, and strict CSP (`worker-src 'self'`). Verified end-to-end in headless Brave and Vercel simulation.

1. **Live Vercel Production Deployment (`T23` / `SYSTEM-059`)**
   - Resolution: Connected `AlleyNawaz/RustDB` (`main`) to Vercel (`rustdb.vercel.app`), fixed `.vercelignore` so `scripts/build-web.sh` is preserved during remote builds, and skipped the loopback `/api/status` probe on non-loopback hosts (`web/transport.js`). Verified live at `https://rustdb.vercel.app` (HTTP `200` on all 6 assets, `0` console/page errors, `Browser WASM (IndexedDB)` mode, SQL execution, Engine Inspector AST + `RUSTDB01` hex, and IndexedDB persistence across `page.reload()`).
2. **Rust Toolchain Absence**
   - Resolution: User authorized installing stable Rust (`rustc 1.100.1`, `cargo 1.100.1`, `rustfmt`, `clippy`), `wasm32-unknown-unknown`, and `wasm-pack 0.15.1` into `~/.rustup` / `~/.cargo`.
3. **GitHub Repository Target Confirmation**
   - Resolution: Confirmed `https://github.com/AlleyNawaz/RustDB.git` (public repo under authenticated account `AlleyNawaz`, branch `main`).
4. **MySQL Reference Execution Isolation**
   - Resolution: User authorized running a temporary isolated `mysqld` instance in `/tmp` on `127.0.0.1:3317`. All 7 MySQL scripts (`01_schema.sql` through `07_cleanup.sql`, including 9 constraint checks and `GRANT`/`REVOKE` DCL verification) passed live on MySQL `26.10.0`, and the temporary server and directory were cleaned up afterward leaving `/opt/homebrew/var/mysql` untouched.
