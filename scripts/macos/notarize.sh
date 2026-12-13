#!/usr/bin/env bash
# Notarizes and staples a Developer ID signed RustDB.app or DMG with notarytool.
#
#   scripts/macos/notarize.sh dist-release/macos/arm64/RustDB.app
#   scripts/macos/notarize.sh dist-release/macos/RustDB-0.1.0-macos-arm64.dmg
#
# Credentials (one of):
#   App Store Connect API key:  APPLE_API_KEY_PATH (path to AuthKey_XXXX.p8),
#                               APPLE_API_KEY_ID, APPLE_API_ISSUER_ID
#   Stored keychain profile:    NOTARY_KEYCHAIN_PROFILE (from `notarytool store-credentials`)
#
# Exits non-zero unless Apple returns status "Accepted" and stapling validates.
# Records are written to dist-release/macos/notarization/.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

TARGET="${1:-}"
[[ -n "$TARGET" ]] || die "usage: notarize.sh <RustDB.app|file.dmg>"
[[ -e "$TARGET" ]] || die "not found: $TARGET"
TARGET="$(cd "$(dirname "$TARGET")" && pwd)/$(basename "$TARGET")"

AUTH=()
if [[ -n "${APPLE_API_KEY_PATH:-}${APPLE_API_KEY_ID:-}${APPLE_API_ISSUER_ID:-}" ]]; then
  [[ -n "${APPLE_API_KEY_PATH:-}" && -f "${APPLE_API_KEY_PATH:-/nonexistent}" ]] || die "APPLE_API_KEY_PATH must point to the .p8 key file"
  [[ -n "${APPLE_API_KEY_ID:-}" ]] || die "APPLE_API_KEY_ID is empty"
  [[ -n "${APPLE_API_ISSUER_ID:-}" ]] || die "APPLE_API_ISSUER_ID is empty"
  AUTH=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID")
elif [[ -n "${NOTARY_KEYCHAIN_PROFILE:-}" ]]; then
  AUTH=(--keychain-profile "$NOTARY_KEYCHAIN_PROFILE")
else
  die "no notarization credentials (set APPLE_API_KEY_PATH/APPLE_API_KEY_ID/APPLE_API_ISSUER_ID or NOTARY_KEYCHAIN_PROFILE)"
fi

# Only Developer ID signed content can be notarized; refuse ad-hoc builds early.
signature="$(codesign -dv --verbose=2 "$TARGET" 2>&1 || true)"
grep -q '^Authority=Developer ID Application: ' <<<"$signature" ||
  die "$TARGET is not signed with a Developer ID Application certificate"
grep -q '^Timestamp=' <<<"$signature" || die "$TARGET has no secure timestamp"

RECORD_DIR="$DIST_ROOT/notarization"
mkdir -p "$RECORD_DIR"
NAME="$(basename "$TARGET")"
if [[ "$TARGET" == *.app ]]; then
  # notarytool accepts zip/dmg/pkg; zip the bundle preserving its signature.
  ARCH_NAME="$(basename "$(dirname "$TARGET")")"
  NAME="RustDB-app-$ARCH_NAME"
  SUBMIT_FILE="$RECORD_DIR/$NAME.zip"
  rm -f "$SUBMIT_FILE"
  ditto -c -k --sequesterRsrc --keepParent "$TARGET" "$SUBMIT_FILE"
elif [[ "$TARGET" == *.dmg ]]; then
  SUBMIT_FILE="$TARGET"
else
  die "unsupported file type: $TARGET"
fi

log "Submitting $NAME to the Apple notary service (waiting for result)"
set +e
xcrun notarytool submit "$SUBMIT_FILE" "${AUTH[@]}" --wait --timeout 2h \
  --output-format json >"$RECORD_DIR/$NAME.submit.json"
submit_rc=$?
set -e
cat "$RECORD_DIR/$NAME.submit.json" >&2 || true

SUBMISSION_ID="$(plutil -extract id raw -o - "$RECORD_DIR/$NAME.submit.json" 2>/dev/null || true)"
STATUS="$(plutil -extract status raw -o - "$RECORD_DIR/$NAME.submit.json" 2>/dev/null || true)"
[[ -n "$SUBMISSION_ID" ]] || die "notarytool did not return a submission id (exit $submit_rc)"
echo "$SUBMISSION_ID" >"$RECORD_DIR/$NAME.submission-id"

log "Fetching notary log for submission $SUBMISSION_ID"
xcrun notarytool log "$SUBMISSION_ID" "${AUTH[@]}" "$RECORD_DIR/$NAME.notary-log.json" ||
  echo "warning: could not fetch notary log" >&2

if [[ "$STATUS" != "Accepted" ]]; then
  [[ -f "$RECORD_DIR/$NAME.notary-log.json" ]] && cat "$RECORD_DIR/$NAME.notary-log.json" >&2
  die "notarization status is '${STATUS:-unknown}', not Accepted (submission $SUBMISSION_ID)"
fi
[[ "$submit_rc" -eq 0 ]] || die "notarytool exited $submit_rc despite status Accepted"

log "Stapling ticket to $TARGET"
xcrun stapler staple "$TARGET"
xcrun stapler validate "$TARGET"
[[ "$TARGET" == *.app ]] && rm -f "$SUBMIT_FILE"

echo "accepted $SUBMISSION_ID" >"$RECORD_DIR/$NAME.status"
log "Notarization accepted and stapled: $NAME ($SUBMISSION_ID)"
