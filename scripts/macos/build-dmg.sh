#!/usr/bin/env bash
# Packages a signed dist-release/macos/<arch>/RustDB.app into a DMG.
#
#   scripts/macos/build-dmg.sh arm64
#
# Output: dist-release/macos/RustDB-<version>-macos-<arch>[-unsigned].dmg
# The -unsigned suffix is used unless sign.sh recorded a Developer ID signature.
# With a Developer ID identity (MACOS_SIGNING_IDENTITY) the DMG itself is signed too.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

resolve_arch "${1:-}"
[[ -d "$APP_PATH" ]] || die "app not found at $APP_PATH; run build-app.sh and sign.sh first"
codesign --verify --strict "$APP_PATH" || die "app signature invalid; run scripts/macos/sign.sh $ARCH"

VERSION="$(workspace_version)"
SIGNING="$(signing_state)"
DMG_NAME="$(dmg_name "$VERSION" "$SIGNING")"
DMG_PATH="$DIST_ROOT/$DMG_NAME"

if [[ "$SIGNING" == "developer-id" ]]; then
  SIGNING_TEXT="Signed with a Developer ID Application certificate. Notarization status is
recorded in the release notes; a notarized DMG has its ticket stapled."
else
  SIGNING_TEXT="DEVELOPER PREVIEW. RustDB.app is ad-hoc signed and has not been notarized by
Apple. macOS may warn about or block this download. Obtain it from the RustDB
GitHub release and compare its SHA-256 against SHA256SUMS before opening it.
If you trust the verified download and macOS shows an unidentified-developer
warning, try opening the installed app once, then use the per-app Open Anyway
button under System Settings > Privacy & Security if offered. Leave Gatekeeper
enabled and stop if macOS reports damage or malware.
Apple's installation guidance: https://support.apple.com/en-us/102445"
fi

STAGE="$ARCH_DIR/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
ditto "$APP_PATH" "$STAGE/RustDB.app"
ln -s /Applications "$STAGE/Applications"

cat >"$STAGE/README.txt" <<EOF
RustDB $VERSION for macOS ($ARCH)
=================================

What this installs
  RustDB.app: a small launcher that runs the bundled RustDB server on 127.0.0.1
  (loopback only) and opens RustDB Studio in your default web browser. The app
  also contains the rustdb-server and rustdb-cli command-line tools.
  It installs no login items, background daemons, privileged helpers, telemetry,
  or auto-updater.

Install
  Drag RustDB.app onto the Applications folder, eject this disk image, then open
  RustDB from Applications. Requires macOS $MACOS_MIN_OS or later on $ARCH.

Your data
  Database:  ~/Library/Application Support/RustDB/studio.rdb
             (created empty on first launch; existing files are never replaced)
  Sample:    ~/Library/Application Support/RustDB/sample-university.rdb
             (only if you choose "Use Sample University Database")
  Logs:      ~/Library/Logs/RustDB/

Command line
  rustdb-cli is inside the app:
    /Applications/RustDB.app/Contents/Helpers/rustdb-cli --help
    /Applications/RustDB.app/Contents/Helpers/rustdb-cli exec ~/demo.rdb "SELECT 1;"
  The RustDB window can create a link in ~/.local/bin on request. RustDB allows
  one writer per database: stop the server in the RustDB window before using the
  CLI on the database the Studio has open.

Uninstall
  Quit RustDB and drag RustDB.app to the Trash. This does not delete your data.
  Removing data is a separate, explicit step: delete
  ~/Library/Application Support/RustDB (your databases) and ~/Library/Logs/RustDB,
  and ~/.local/bin/rustdb-cli if you created that link.

Signing and notarization
$SIGNING_TEXT

Source: https://github.com/AlleyNawaz/RustDB
EOF

rm -f "$DMG_PATH"
log "Creating $DMG_PATH"
hdiutil create \
  -volname "RustDB $VERSION" \
  -srcfolder "$STAGE" \
  -fs HFS+ \
  -format UDZO \
  -imagekey zlib-level=9 \
  -ov \
  "$DMG_PATH" >/dev/null
rm -rf "$STAGE"

if [[ "$SIGNING" == "developer-id" ]]; then
  [[ -n "${MACOS_SIGNING_IDENTITY:-}" ]] || die "app is Developer ID signed but MACOS_SIGNING_IDENTITY is not set for the DMG"
  log "Signing DMG with Developer ID"
  codesign --force --timestamp --sign "$MACOS_SIGNING_IDENTITY" \
    ${MACOS_KEYCHAIN:+--keychain "$MACOS_KEYCHAIN"} "$DMG_PATH"
  codesign --verify --strict --verbose=2 "$DMG_PATH"
fi

hdiutil verify "$DMG_PATH" >/dev/null
echo "$DMG_PATH"
