#!/usr/bin/env bash
# Signs dist-release/macos/<arch>/RustDB.app inside-out (no --deep).
#
#   scripts/macos/sign.sh arm64                        # ad-hoc: unsigned developer preview
#   MACOS_SIGNING_IDENTITY="Developer ID Application: Name (TEAMID)" \
#     scripts/macos/sign.sh arm64 --require-developer-id
#
# Environment:
#   MACOS_SIGNING_IDENTITY  Developer ID Application identity (name or SHA-1). Optional
#                           unless --require-developer-id is given.
#   MACOS_KEYCHAIN          Keychain to search (CI temporary keychain). Optional.
#
# No entitlements are applied: the launcher and helpers need no JIT, unsigned
# executable memory, library-validation exceptions, or sandbox. Hardened runtime
# is enabled for all three executables.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

resolve_arch "${1:-}"
REQUIRE_DEVELOPER_ID=false
if [[ "${2:-}" == "--require-developer-id" ]]; then
  REQUIRE_DEVELOPER_ID=true
elif [[ -n "${2:-}" ]]; then
  die "unknown option '${2}'"
fi

[[ -d "$APP_PATH" ]] || die "app not found at $APP_PATH; run scripts/macos/build-app.sh $ARCH first"

IDENTITY="${MACOS_SIGNING_IDENTITY:-}"
KEYCHAIN_ARGS=()
if [[ -n "${MACOS_KEYCHAIN:-}" ]]; then
  KEYCHAIN_ARGS=(--keychain "$MACOS_KEYCHAIN")
fi

if [[ -z "$IDENTITY" ]]; then
  if [[ "$REQUIRE_DEVELOPER_ID" == true ]]; then
    die "--require-developer-id given but MACOS_SIGNING_IDENTITY is empty"
  fi
  MODE="ad-hoc"
else
  # The identity must be a valid Developer ID Application certificate with its key.
  identities="$(security find-identity -v -p codesigning ${MACOS_KEYCHAIN:+"$MACOS_KEYCHAIN"})"
  match="$(grep -F -- "$IDENTITY" <<<"$identities" || true)"
  [[ -n "$match" ]] || die "signing identity not found among valid codesigning identities"
  grep -q '"Developer ID Application: ' <<<"$match" ||
    die "identity is not a 'Developer ID Application' certificate"
  [[ "$(wc -l <<<"$match" | tr -d ' ')" == "1" ]] || die "identity matches more than one certificate; use its SHA-1"
  MODE="developer-id"
fi

CONTENTS="$APP_PATH/Contents"
sign_one() {
  local path="$1" identifier="$2"
  if [[ "$MODE" == "developer-id" ]]; then
    codesign --force --timestamp --options runtime \
      --identifier "$identifier" --sign "$IDENTITY" ${KEYCHAIN_ARGS[@]+"${KEYCHAIN_ARGS[@]}"} "$path"
  else
    codesign --force --timestamp=none --options runtime \
      --identifier "$identifier" --sign - "$path"
  fi
}

# Strip extended attributes (e.g. com.apple.quarantine, Finder info) that break signing.
xattr -cr "$APP_PATH"

log "Signing ($MODE) helpers"
sign_one "$CONTENTS/Helpers/rustdb-server" "$BUNDLE_ID.server"
sign_one "$CONTENTS/Helpers/rustdb-cli" "$BUNDLE_ID.cli"
log "Signing ($MODE) launcher"
sign_one "$CONTENTS/MacOS/RustDB" "$BUNDLE_ID"
log "Signing ($MODE) app bundle"
sign_one "$APP_PATH" "$BUNDLE_ID"

codesign --verify --strict --verbose=2 "$APP_PATH"
for helper in rustdb-server rustdb-cli; do
  codesign --verify --strict --verbose=2 "$CONTENTS/Helpers/$helper"
done

{
  echo "SIGNING=$MODE"
  if [[ "$MODE" == "developer-id" ]]; then
    echo "SIGNING_LABEL='Developer ID signed'"
  else
    echo "SIGNING_LABEL='unsigned developer preview (ad-hoc signature, not notarized)'"
  fi
} >"$ARCH_DIR/signing.env"

log "Signed $APP_PATH ($MODE)"
