# Contributing to RustDB

Thank you for your interest in RustDB. Every contribution should keep the core Rust engine readable, well-tested, honest about boundaries, and free of hidden database dependencies.

## Engineering Principles

1. **No hidden database engines:** Never replace or wrap `rustdb-engine` with SQLite, PostgreSQL, MySQL, Redis, DuckDB, or embedded KV store crates. External databases may only be used as isolated reference comparators in `mysql/` or `benchmarks/`.
2. **Evidence before claims:** Update `docs/internal/CAPABILITY-LEDGER.md` and user documentation only after automated tests verify the behavior. Never add placeholder UI buttons or speculative marketing copy.
3. **Preserve backward compatibility:** Never silently break `RUSTDB01` v1 `.rdb` decoding or remove the preserved university demonstration fixtures (`UniversityService` and `mysql/`).
4. **No private data in Git:** Never commit personal IDs, `.env` files, private `.rdb` databases, or local submission archives.

## Local Development Setup

Prerequisites:
- Stable Rust toolchain (`rustc` and `cargo`, edition `2024`)
- Optional: `rustup target add wasm32-unknown-unknown` and `wasm-pack` for browser playground rebuilds
- For website builds: Node.js (`v20+`) and npm. Run `npm ci` to install the graphics build dependencies before running `node site/build.mjs` or `scripts/build-web.sh`.

Run the full verification suite before opening a PR or pushing:

```bash
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets -- -D warnings
cargo doc --workspace --no-deps
./scripts/check-release.sh
```

If you changed `crates/engine` or `crates/wasm`, also verify the WebAssembly target and static site build:

```bash
cargo clippy -p rustdb-wasm --target wasm32-unknown-unknown -- -D warnings
./scripts/build-web.sh
```

## Commit Style

Use readable Conventional Commit subjects (`<= 72` characters), one cohesive tested change per commit:
- `feat(engine): add in-memory primary-key lookup index`
- `feat(cli): add doctor subcommand and structured exit codes`
- `docs(sql): document compound WHERE and EXPLAIN output`
- `test(storage): add corrupt snapshot regression test`
- `perf(executor): avoid extra row copies during projection`
