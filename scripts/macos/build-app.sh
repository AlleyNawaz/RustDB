#!/usr/bin/env bash
# Builds RustDB.app for one architecture into dist-release/macos/<arch>/.
#
#   scripts/macos/build-app.sh arm64
#   scripts/macos/build-app.sh x86_64
#
# The result is unsigned; run scripts/macos/sign.sh next.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

resolve_arch "${1:-}"
cd "$ROOT"

[[ "$(uname -s)" == "Darwin" ]] || die "macOS packaging must run on macOS"
command -v cargo >/dev/null || die "cargo not found"
command -v swiftc >/dev/null || die "swiftc not found (install Xcode or the Command Line Tools)"

if command -v rustup >/dev/null && ! rustup target list --installed | grep -qx "$RUST_TARGET"; then
  die "Rust target $RUST_TARGET is not installed. Run: rustup target add $RUST_TARGET"
fi

VERSION="$(workspace_version)"
[[ -n "$VERSION" ]] || die "could not read [workspace.package] version from Cargo.toml"
SHORT_VERSION="${VERSION%%-*}"

log "Building rustdb-server and rustdb-cli $VERSION for $RUST_TARGET (MACOSX_DEPLOYMENT_TARGET=$MACOSX_DEPLOYMENT_TARGET)"
cargo build --release --locked --target "$RUST_TARGET" -p rustdb-server -p rustdb-cli

BIN_DIR="$ROOT/target/$RUST_TARGET/release"
for bin in rustdb-server rustdb-cli; do
  [[ -x "$BIN_DIR/$bin" ]] || die "expected binary missing: $BIN_DIR/$bin"
done

BUILD_DIR="$ARCH_DIR/build"
rm -rf "$APP_PATH" "$BUILD_DIR" "$ARCH_DIR/signing.env" "$ARCH_DIR/verification.json"
mkdir -p "$BUILD_DIR"

# Back-deploying to macOS 12 links Swift compatibility shims. Some newer toolchains
# (e.g. Command Line Tools for macOS 27) ship them for arm64 only, so an x86_64
# launcher cannot be linked there; fail early with an actionable message.
COMPAT_LIB="$(dirname "$(xcrun --find swiftc)")/../lib/swift/macosx/libswiftCompatibility56.a"
if [[ -f "$COMPAT_LIB" ]] && ! lipo -archs "$COMPAT_LIB" | tr ' ' '\n' | grep -qx "$ARCH"; then
  die "this Swift toolchain ($(swiftc --version 2>&1 | head -n 1)) has no $ARCH back-deployment libraries, so it cannot build a $ARCH launcher for macOS $MACOS_MIN_OS. Build $ARCH on a toolchain that supports it (CI: macos-15-intel runner)."
fi

log "Compiling launcher for $SWIFT_TARGET"
swiftc -O \
  -target "$SWIFT_TARGET" \
  -module-cache-path "$BUILD_DIR/swift-module-cache" \
  -o "$BUILD_DIR/RustDB" \
  "$ROOT/packaging/macos/launcher/main.swift"

log "Assembling $APP_PATH"
CONTENTS="$APP_PATH/Contents"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Helpers" "$CONTENTS/Resources/web"
install -m 0755 "$BUILD_DIR/RustDB" "$CONTENTS/MacOS/RustDB"
install -m 0755 "$BIN_DIR/rustdb-server" "$CONTENTS/Helpers/rustdb-server"
install -m 0755 "$BIN_DIR/rustdb-cli" "$CONTENTS/Helpers/rustdb-cli"

# Native server mode serves exactly these four files (see crates/server/src/lib.rs
# build_router); web/wasm/ is only used by the static browser playground.
for asset in index.html app.js styles.css transport.js; do
  [[ -f "$ROOT/web/$asset" ]] || die "missing web asset web/$asset"
  install -m 0644 "$ROOT/web/$asset" "$CONTENTS/Resources/web/$asset"
done
install -m 0644 "$ROOT/LICENSE" "$CONTENTS/Resources/LICENSE"
install -m 0644 "$ROOT/THIRD_PARTY_NOTICES.md" "$CONTENTS/Resources/THIRD_PARTY_NOTICES.md"

log "Generating Data Foundry AppIcon.icns"
swift -module-cache-path "$BUILD_DIR/swift-module-cache" "$ROOT/scripts/macos/make-icon.swift" "$BUILD_DIR/AppIcon.icns"
install -m 0644 "$BUILD_DIR/AppIcon.icns" "$CONTENTS/Resources/AppIcon.icns"

sed -e "s/@VERSION@/$SHORT_VERSION/g" \
  -e "s/@BUILD_VERSION@/$SHORT_VERSION/g" \
  -e "s/@MIN_OS@/$MACOS_MIN_OS/g" \
  "$ROOT/packaging/macos/Info.plist.in" >"$CONTENTS/Info.plist"
grep -q "$BUNDLE_ID" "$CONTENTS/Info.plist" || die "Info.plist bundle id mismatch"
plutil -lint "$CONTENTS/Info.plist" >/dev/null
printf 'APPL????' >"$CONTENTS/PkgInfo"

log "Checking architectures and linkage"
for exe in "$CONTENTS/MacOS/RustDB" "$CONTENTS/Helpers/rustdb-server" "$CONTENTS/Helpers/rustdb-cli"; do
  archs="$(lipo -archs "$exe")"
  [[ "$archs" == "$ARCH" ]] || die "$exe has architectures '$archs', expected '$ARCH'"
  # Only system libraries may be linked; anything else would not exist on users' Macs.
  if otool -L "$exe" | tail -n +2 | awk '{print $1}' | grep -Ev '^(/usr/lib/|/System/Library/)'; then
    die "$exe links a non-system library (see above)"
  fi
  minos="$(otool -l "$exe" | awk '/LC_BUILD_VERSION/{f=1} f && $1=="minos"{print $2; exit}')"
  [[ "$minos" == "$MACOS_MIN_OS" ]] || die "$exe minos is '$minos', expected $MACOS_MIN_OS"
done

SOURCE_COMMIT="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
DIRTY=false
if [[ -n "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ]]; then DIRTY=true; fi
cat >"$ARCH_DIR/build-info.json" <<JSON
{
  "app": "RustDB.app",
  "bundle_id": "$BUNDLE_ID",
  "version": "$VERSION",
  "bundle_short_version": "$SHORT_VERSION",
  "architecture": "$ARCH",
  "rust_target": "$RUST_TARGET",
  "min_os": "$MACOS_MIN_OS",
  "source_commit": "$SOURCE_COMMIT",
  "source_tree_dirty": $DIRTY,
  "rustc": "$(rustc --version)",
  "swiftc": "$(swiftc --version 2>&1 | grep -m1 'Swift version' | sed 's/"/\\"/g')",
  "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON

log "Built $APP_PATH (unsigned). Next: scripts/macos/sign.sh $ARCH"
