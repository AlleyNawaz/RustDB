#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(awk -F'"' '/^version =/{print $2; exit}' Cargo.toml)"
OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"
OUT_DIR="$ROOT/dist-release"
STAGE_NAME="rustdb-v${VERSION}-${OS}-${ARCH}"
STAGE_DIR="$OUT_DIR/$STAGE_NAME"

echo "[1/3] Building verified release binaries (locked)..."
cargo build --release --workspace --locked

echo "[2/3] Staging binaries and notices in dist-release/${STAGE_NAME}..."
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp target/release/rustdb-cli "$STAGE_DIR/"
cp target/release/rustdb-server "$STAGE_DIR/"
cp README.md LICENSE THIRD_PARTY_NOTICES.md SECURITY.md "$STAGE_DIR/"

ARCHIVE="$OUT_DIR/${STAGE_NAME}.tar.gz"
tar -C "$OUT_DIR" -czf "$ARCHIVE" "$STAGE_NAME"
rm -rf "$STAGE_DIR"

echo "[3/3] Generating SHA-256 checksums..."
if command -v shasum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && shasum -a 256 "${STAGE_NAME}.tar.gz" > SHA256SUMS.txt)
elif command -v sha256sum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && sha256sum "${STAGE_NAME}.tar.gz" > SHA256SUMS.txt)
else
  echo "ERROR: neither shasum nor sha256sum found."
  exit 1
fi

echo "Release archive ready:"
ls -lh "$ARCHIVE" "$OUT_DIR/SHA256SUMS.txt"
cat "$OUT_DIR/SHA256SUMS.txt"
