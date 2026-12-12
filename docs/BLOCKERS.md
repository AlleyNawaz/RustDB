# RustDB Blockers and Constraints

Active and resolved blockers recorded honestly during development.

## Active Items

1. **Windows Native Execution Verification**
   - Status: Not executed on a Windows host
   - Details: All native Rust build, test, CLI, server, and browser checks were executed on macOS arm64 (Apple Silicon), and `.github/workflows/ci.yml` targets Ubuntu Linux (`ubuntu-latest`). Equivalent Windows PowerShell Cargo commands are documented in `README.md` with an explicit platform note.

## Resolved Items

1. **Live Vercel Production Deployment (`T23` / `SYSTEM-059`)**
   - Resolution: Connected `AlleyNawaz/RustDB` (`main`) to Vercel (`rustdb.vercel.app`), fixed `.vercelignore` so `scripts/build-web.sh` is preserved during remote builds, and skipped the loopback `/api/status` probe on non-loopback hosts (`web/transport.js`). Verified live at `https://rustdb.vercel.app` (HTTP `200` on all 6 assets, `0` console/page errors, `Browser WASM (IndexedDB)` mode, SQL execution, Engine Inspector AST + `RUSTDB01` hex, and IndexedDB persistence across `page.reload()`).
2. **Rust Toolchain Absence**
   - Resolution: User authorized installing stable Rust (`rustc 1.100.1`, `cargo 1.100.1`, `rustfmt`, `clippy`), `wasm32-unknown-unknown`, and `wasm-pack 0.15.1` into `~/.rustup` / `~/.cargo`.
3. **GitHub Repository Target Confirmation**
   - Resolution: Confirmed `https://github.com/AlleyNawaz/RustDB.git` (public repo under authenticated account `AlleyNawaz`, branch `main`).
4. **MySQL Reference Execution Isolation**
   - Resolution: User authorized running a temporary isolated `mysqld` instance in `/tmp` on `127.0.0.1:3317`. All 7 MySQL scripts (`01_schema.sql` through `07_cleanup.sql`, including 9 constraint checks and `GRANT`/`REVOKE` DCL verification) passed live on MySQL `26.10.0`, and the temporary server and directory were cleaned up afterward leaving `/opt/homebrew/var/mysql` untouched.
