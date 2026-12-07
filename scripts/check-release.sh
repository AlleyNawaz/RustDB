#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[1/5] Checking Rust formatting..."
cargo fmt --all -- --check

echo "[2/5] Running full workspace test suite..."
cargo test --workspace

echo "[3/5] Running Clippy (-D warnings)..."
cargo clippy --workspace --all-targets -- -D warnings

echo "[4/5] Building native release binaries..."
cargo build --release --workspace

echo "[5/5] Checking web JS syntax and scanning tracked files for private leaks..."
if command -v node >/dev/null 2>&1; then
  node --check web/transport.js
  node --check web/app.js
fi

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if git ls-files | xargs grep -nE '526123|518139|508529|527803' 2>/dev/null; then
    echo "ERROR: Private academic ID detected in tracked repository files!"
    exit 1
  fi
fi

echo "All RustDB release checks passed."
