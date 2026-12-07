# RustDB Blockers and Constraints

Active and resolved blockers recorded honestly during development.

## Active Items

1. **Vercel CLI / Account Authorization (Deferred until after P0 + WASM build)**
   - Status: Open (non-blocking for core native DBMS development)
   - Details: `vercel` CLI is not currently installed or authenticated on this machine. Per project priorities, native RustDB (P0) and local WebAssembly verification will be completed first; user authorization for Vercel deployment will be requested only once the verified static `dist/` build is ready.

## Resolved Items

1. **Rust Toolchain Absence**
   - Resolution: User authorized installing stable Rust (`rustup`, `rustc`, `cargo`, `rustfmt`, `clippy`), `wasm32-unknown-unknown`, and `wasm-pack` into `~/.rustup` / `~/.cargo`. Installation in progress.
2. **GitHub Repository Target Confirmation**
   - Resolution: Confirmed `https://github.com/AlleyNawaz/RustDB.git` (empty public repo under authenticated account `AlleyNawaz`, branch `main`).
3. **MySQL Reference Execution Isolation**
   - Resolution: User authorized running a temporary isolated `mysqld` instance in `/tmp` on an alternate localhost port so `/opt/homebrew/var/mysql` and system Homebrew services remain untouched.
