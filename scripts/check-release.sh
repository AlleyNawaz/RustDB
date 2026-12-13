#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[1/6] Checking Rust formatting..."
cargo fmt --all -- --check

echo "[2/6] Running full workspace test suite..."
cargo test --workspace

echo "[3/6] Running Clippy (-D warnings) and rustdoc check..."
cargo clippy --workspace --all-targets -- -D warnings
cargo doc --workspace --no-deps

echo "[4/6] Building native release binaries..."
cargo build --release --workspace

echo "[5/6] Checking web & site JS syntax and assembling static bundle..."
if command -v node >/dev/null 2>&1; then
  node --check web/transport.js
  node --check web/app.js
  node --check site/assets/site.js
  node --check site/assets/theme-init.js
  node --check site/assets/playground-mode.js
  node --check site/build.mjs
  node --check site/docs-data.mjs
  bash scripts/build-web.sh --prebuilt-ok
  node --test scripts/bench/*.test.mjs scripts/site/*.test.mjs
  node scripts/site/sync-roadmap.mjs --check
  node scripts/site/check-contrast.mjs
  node scripts/docs/examples.mjs --check
fi

echo "[6/6] Scanning tracked files for private leaks..."
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if git ls-files | grep -v '^scripts/check-release\.sh$' | grep -v '^site/build\.mjs$' | xargs grep -nEi 'CMS[[:space:]]*ID|DBMS Project Proposal - Group 7|RustDB_Master_Prompt|RustDB_Enterprise|@nust\.edu\.pk' 2>/dev/null; then
    echo "ERROR: Private academic metadata detected in tracked repository files!"
    exit 1
  fi
fi

echo "All RustDB release checks passed."
