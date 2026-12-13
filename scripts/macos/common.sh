# shellcheck shell=bash
# Shared settings for the macOS packaging scripts. Source, do not execute.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export ROOT

# Deployment target used for BOTH the Rust helpers and the Swift launcher.
# This is the build target written to LSMinimumSystemVersion; it is not a claim
# that every macOS version from 12.0 onward has been tested.
MACOS_MIN_OS="12.0"
export MACOSX_DEPLOYMENT_TARGET="$MACOS_MIN_OS"

BUNDLE_ID="io.github.alleynawaz.rustdb"
DIST_ROOT="$ROOT/dist-release/macos"

die() {
  echo "error: $*" >&2
  exit 1
}

log() {
  echo "==> $*" >&2
}

# Workspace version from [workspace.package] in Cargo.toml.
workspace_version() {
  awk '
    /^\[workspace\.package\]/ { in_pkg = 1; next }
    /^\[/ { in_pkg = 0 }
    in_pkg && /^version[[:space:]]*=/ {
      gsub(/.*=[[:space:]]*"/, ""); gsub(/".*/, ""); print; exit
    }
  ' "$ROOT/Cargo.toml"
}

# Validates an arch argument and sets ARCH, RUST_TARGET, SWIFT_TARGET, ARCH_DIR.
resolve_arch() {
  local requested="${1:-}"
  case "$requested" in
    arm64 | aarch64)
      ARCH="arm64"
      RUST_TARGET="aarch64-apple-darwin"
      ;;
    x86_64 | x64 | amd64)
      ARCH="x86_64"
      RUST_TARGET="x86_64-apple-darwin"
      ;;
    "") die "missing architecture argument (arm64 or x86_64)" ;;
    *) die "unsupported architecture '$requested' (expected arm64 or x86_64)" ;;
  esac
  SWIFT_TARGET="${ARCH}-apple-macos${MACOS_MIN_OS}"
  ARCH_DIR="$DIST_ROOT/$ARCH"
  APP_PATH="$ARCH_DIR/RustDB.app"
  export ARCH RUST_TARGET SWIFT_TARGET ARCH_DIR APP_PATH
}

sha256_of() {
  shasum -a 256 "$1" | awk '{print $1}'
}

bytes_of() {
  stat -f %z "$1"
}

# Prints the signing state recorded by sign.sh (ad-hoc or developer-id).
signing_state() {
  local f="$ARCH_DIR/signing.env"
  [[ -f "$f" ]] || die "no signing record at $f; run scripts/macos/sign.sh $ARCH first"
  # shellcheck disable=SC1090
  (source "$f" && echo "$SIGNING")
}

dmg_name() {
  local version="$1" signing="$2"
  if [[ "$signing" == "developer-id" ]]; then
    echo "RustDB-${version}-macos-${ARCH}.dmg"
  else
    echo "RustDB-${version}-macos-${ARCH}-unsigned.dmg"
  fi
}
