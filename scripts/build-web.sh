#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PREBUILT_OK=0
if [ "${1:-}" = "--prebuilt-ok" ]; then
  PREBUILT_OK=1
fi

if command -v wasm-pack >/dev/null 2>&1; then
  echo "[1/3] Compiling pure-Rust rustdb-engine to WebAssembly (wasm32-unknown-unknown)..."
  mkdir -p web/wasm
  wasm-pack build crates/wasm --target web --release --out-dir "$ROOT/web/wasm" --out-name rustdb_wasm
  rm -f web/wasm/.gitignore web/wasm/package.json web/wasm/README.md web/wasm/*.d.ts
elif [ "$PREBUILT_OK" -eq 1 ] && [ -f web/wasm/rustdb_wasm.js ] && [ -f web/wasm/rustdb_wasm_bg.wasm ]; then
  echo "[1/3] Using verified prebuilt Rust WebAssembly bundle from web/wasm/ (no wasm-pack in container)..."
else
  echo "ERROR: wasm-pack is required to rebuild crates/wasm. Install wasm-pack or pass --prebuilt-ok when deploying verified web/wasm/."
  exit 1
fi

echo "[2/3] Assembling allowlisted static workbench bundle in dist/..."
rm -rf dist
mkdir -p dist/wasm
cp web/index.html dist/index.html
cp web/styles.css dist/styles.css
cp web/transport.js dist/transport.js
cp web/app.js dist/app.js
cp web/wasm/rustdb_wasm.js dist/wasm/rustdb_wasm.js
cp web/wasm/rustdb_wasm_bg.wasm dist/wasm/rustdb_wasm_bg.wasm

echo "[3/3] Auditing dist/ allowlist (no .rdb, .env, private prompts, or Cargo artifacts)..."
ls -la dist dist/wasm
if find dist -type f \( -name '*.rdb' -o -name '*.env*' -o -name '*.pdf' -o -name '*Prompt*' -o -name '*.rs' \) | grep -q .; then
  echo "ERROR: Disallowed file found in dist/!"
  exit 1
fi

echo "Static RustDB WebAssembly playground ready in dist/."
