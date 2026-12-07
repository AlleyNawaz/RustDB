# RustDB Blockers and Constraints

Active and resolved blockers recorded honestly during development.

## Active Items

1. **Live Vercel Production Deployment (`T23` / `SYSTEM-059`)**
   - Status: Blocked (awaiting user Vercel account import/authorization; non-blocking for core native DBMS and local WebAssembly verification)
   - Details: `vercel.json`, `scripts/build-web.sh --prebuilt-ok`, and the verified compiled pure-Rust WebAssembly bundle (`web/wasm/rustdb_wasm.js`, `web/wasm/rustdb_wasm_bg.wasm`, 362,020 bytes) are committed on `origin/main` and verified locally over HTTP (`T22` pass: `application/wasm` 200 OK, IndexedDB reload persistence, 0 console/page errors) as well as inside an isolated Node-only container simulation. No Vercel CLI credentials are installed locally, and the user elected to complete all documentation and submission deliverables before importing `AlleyNawaz/RustDB` in the Vercel dashboard. No production URL is claimed until live deployment is verified.

2. **Windows Native Execution Verification**
   - Status: Not executed on a Windows host
   - Details: All native Rust build, test, CLI, server, and browser checks were executed on macOS arm64 (Apple Silicon), and `.github/workflows/ci.yml` targets Ubuntu Linux (`ubuntu-latest`). Equivalent Windows PowerShell Cargo commands are documented in `README.md` with an explicit platform note.

## Resolved Items

1. **Rust Toolchain Absence**
   - Resolution: User authorized installing stable Rust (`rustc 1.100.1`, `cargo 1.100.1`, `rustfmt`, `clippy`), `wasm32-unknown-unknown`, and `wasm-pack 0.15.1` into `~/.rustup` / `~/.cargo`.
2. **GitHub Repository Target Confirmation**
   - Resolution: Confirmed `https://github.com/AlleyNawaz/RustDB.git` (public repo under authenticated account `AlleyNawaz`, branch `main`).
3. **MySQL Reference Execution Isolation**
   - Resolution: User authorized running a temporary isolated `mysqld` instance in `/tmp` on `127.0.0.1:3317`. All 7 MySQL scripts (`01_schema.sql` through `07_cleanup.sql`, including 9 constraint checks and `GRANT`/`REVOKE` DCL verification) passed live on MySQL `26.10.0`, and the temporary server and directory were cleaned up afterward leaving `/opt/homebrew/var/mysql` untouched.
