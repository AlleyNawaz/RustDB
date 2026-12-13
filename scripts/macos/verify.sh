#!/usr/bin/env bash
# Verifies a built RustDB DMG and the app inside it, then smoke-tests the bundled
# helpers straight from the read-only mounted image.
#
#   scripts/macos/verify.sh arm64                     # expects the state sign.sh recorded
#   scripts/macos/verify.sh arm64 --expect-notarized  # release: require Accepted + stapled
#
# Writes dist-release/macos/<arch>/verification.json and a copy next to the DMG
# (<dmg>.verification.json). Exits non-zero if any required check fails.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

resolve_arch "${1:-}"
EXPECT_NOTARIZED=false
if [[ "${2:-}" == "--expect-notarized" ]]; then
  EXPECT_NOTARIZED=true
elif [[ -n "${2:-}" ]]; then
  die "unknown option '${2}'"
fi

VERSION="$(workspace_version)"
SIGNING="$(signing_state)"
DMG_NAME="$(dmg_name "$VERSION" "$SIGNING")"
DMG_PATH="$DIST_ROOT/$DMG_NAME"
[[ -f "$DMG_PATH" ]] || die "DMG not found: $DMG_PATH"
if [[ "$EXPECT_NOTARIZED" == true && "$SIGNING" != "developer-id" ]]; then
  die "--expect-notarized requires a Developer ID signed build (recorded: $SIGNING)"
fi

RECORD="$ARCH_DIR/verification.json"
DETAIL_DIR="$ARCH_DIR/verification"
rm -rf "$DETAIL_DIR"
mkdir -p "$DETAIL_DIR"

CHECKS=()
FAILED=0

json_escape() {
  local s
  s="$(printf '%s' "$1" | LC_ALL=C tr -d '\000-\010\013\014\016-\037')"
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\r'/}
  s=${s//$'\t'/\\t}
  printf '%s' "$s"
}

# record <name> <pass|fail|expected-reject|skipped> <required:true|false> <detail>
record() {
  local name="$1" result="$2" required="$3" detail="$4"
  # Records are published next to release DMGs: replace machine-specific paths.
  detail="${detail//$MNT_REAL/<mounted-dmg>}"
  detail="${detail//$MNT/<mounted-dmg>}"
  detail="${detail//$SMOKE_REAL/<smoke-dir>}"
  detail="${detail//$SMOKE/<smoke-dir>}"
  detail="${detail//$ROOT/<repo>}"
  detail="${detail//$HOME/~}"
  CHECKS+=("{\"check\":\"$(json_escape "$name")\",\"result\":\"$result\",\"required\":$required,\"detail\":\"$(json_escape "$detail")\"}")
  printf '%-44s %s\n' "$name" "$result" >&2
  if [[ "$result" == "fail" && "$required" == "true" ]]; then FAILED=$((FAILED + 1)); fi
}

# run_check <name> <command...>: required check that passes iff the command succeeds.
run_check() {
  local name="$1"
  shift
  local out
  if out="$("$@" 2>&1)"; then
    record "$name" pass true "$(tail -n 5 <<<"$out")"
  else
    record "$name" fail true "$(tail -n 20 <<<"$out")"
  fi
}

MNT="$(mktemp -d "${TMPDIR:-/tmp}/rustdb-dmg.XXXXXX")"
SMOKE="$(mktemp -d "${TMPDIR:-/tmp}/rustdb verify.XXXXXX")"
MNT_REAL="$(cd "$MNT" && pwd -P)"
SMOKE_REAL="$(cd "$SMOKE" && pwd -P)"
SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -INT "$SERVER_PID" 2>/dev/null || true
    sleep 1
    kill -TERM "$SERVER_PID" 2>/dev/null || true
  fi
  hdiutil detach "$MNT" -quiet 2>/dev/null || hdiutil detach "$MNT" -force -quiet 2>/dev/null || true
  rmdir "$MNT" 2>/dev/null || true
  rm -rf "$SMOKE"
}
trap cleanup EXIT

log "Verifying $DMG_NAME (signing: $SIGNING, expect notarized: $EXPECT_NOTARIZED)"

# --- Disk image -----------------------------------------------------------------
run_check "dmg: hdiutil verify" hdiutil verify "$DMG_PATH"
hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG_PATH" >/dev/null ||
  die "could not mount $DMG_PATH"
APP="$MNT/RustDB.app"
C="$APP/Contents"
run_check "dmg: contains RustDB.app" test -x "$C/MacOS/RustDB"
run_check "dmg: Applications symlink" test "$(readlink "$MNT/Applications")" = "/Applications"
run_check "dmg: README.txt" test -s "$MNT/README.txt"

# --- Bundle metadata ------------------------------------------------------------
plist_get() { /usr/libexec/PlistBuddy -c "Print :$1" "$C/Info.plist"; }
run_check "plist: lint" plutil -lint "$C/Info.plist"
run_check "plist: bundle id" test "$(plist_get CFBundleIdentifier)" = "$BUNDLE_ID"
run_check "plist: CFBundleIconFile" test "$(plist_get CFBundleIconFile)" = "AppIcon"
run_check "plist: version ${VERSION%%-*}" test "$(plist_get CFBundleShortVersionString)" = "${VERSION%%-*}"
run_check "plist: LSMinimumSystemVersion $MACOS_MIN_OS" test "$(plist_get LSMinimumSystemVersion)" = "$MACOS_MIN_OS"
run_check "bundle: Resources/AppIcon.icns" test -s "$C/Resources/AppIcon.icns"
for asset in index.html app.js styles.css transport.js; do
  run_check "bundle: web/$asset" test -s "$C/Resources/web/$asset"
done

# --- Binaries ---------------------------------------------------------------------
for exe in MacOS/RustDB Helpers/rustdb-server Helpers/rustdb-cli; do
  f="$C/$exe"
  file "$f" >>"$DETAIL_DIR/file.txt"
  otool -L "$f" >>"$DETAIL_DIR/otool-L.txt"
  run_check "arch: $exe is $ARCH only" test "$(lipo -archs "$f")" = "$ARCH"
  nonsystem="$(otool -L "$f" | tail -n +2 | awk '{print $1}' | grep -Ev '^(/usr/lib/|/System/Library/)' || true)"
  if [[ -z "$nonsystem" ]]; then
    record "linkage: $exe system libraries only" pass true ""
  else
    record "linkage: $exe system libraries only" fail true "$nonsystem"
  fi
  minos="$(otool -l "$f" | awk '/LC_BUILD_VERSION/{x=1} x && $1=="minos"{print $2; exit}')"
  run_check "minos: $exe = $MACOS_MIN_OS" test "$minos" = "$MACOS_MIN_OS"
done

# --- Code signatures ----------------------------------------------------------------
run_check "codesign: app --verify --deep --strict" codesign --verify --deep --strict --verbose=2 "$APP"
for exe in Helpers/rustdb-server Helpers/rustdb-cli; do
  run_check "codesign: $exe --verify --strict" codesign --verify --strict --verbose=2 "$C/$exe"
done
for target in "$APP" "$C/Helpers/rustdb-server" "$C/Helpers/rustdb-cli" "$DMG_PATH"; do
  codesign -dv --verbose=4 "$target" >>"$DETAIL_DIR/codesign-dv.txt" 2>&1 || echo "(no signature) $target" >>"$DETAIL_DIR/codesign-dv.txt"
done
app_sig="$(codesign -dv --verbose=4 "$APP" 2>&1 || true)"
if [[ "$SIGNING" == "developer-id" ]]; then
  if grep -q '^Authority=Developer ID Application: ' <<<"$app_sig" && grep -q 'flags=.*runtime' <<<"$app_sig" &&
    grep -q '^Timestamp=' <<<"$app_sig"; then
    record "codesign: Developer ID + hardened runtime + timestamp" pass true ""
  else
    record "codesign: Developer ID + hardened runtime + timestamp" fail true "$app_sig"
  fi
  run_check "codesign: dmg --verify --strict" codesign --verify --strict --verbose=2 "$DMG_PATH"
else
  if grep -q '^Signature=adhoc' <<<"$app_sig"; then
    record "codesign: ad-hoc (unsigned developer preview)" pass true ""
  else
    record "codesign: ad-hoc (unsigned developer preview)" fail true "$app_sig"
  fi
fi

# --- Gatekeeper ---------------------------------------------------------------------
gk_app="$(spctl --assess --type execute -vv "$APP" 2>&1)" && gk_app_rc=0 || gk_app_rc=$?
gk_dmg="$(spctl --assess --type open --context context:primary-signature -vv "$DMG_PATH" 2>&1)" && gk_dmg_rc=0 || gk_dmg_rc=$?
if [[ "$EXPECT_NOTARIZED" == true ]]; then
  if [[ $gk_app_rc -eq 0 ]] && grep -q 'source=Notarized Developer ID' <<<"$gk_app"; then
    record "spctl: app accepted (Notarized Developer ID)" pass true "$gk_app"
  else
    record "spctl: app accepted (Notarized Developer ID)" fail true "$gk_app"
  fi
  if [[ $gk_dmg_rc -eq 0 ]]; then
    record "spctl: dmg accepted" pass true "$gk_dmg"
  else
    record "spctl: dmg accepted" fail true "$gk_dmg"
  fi
  run_check "stapler: app ticket" xcrun stapler validate "$APP"
  run_check "stapler: dmg ticket" xcrun stapler validate "$DMG_PATH"
else
  # Not notarized: Gatekeeper rejection is the expected, honest result. Record it.
  if [[ $gk_app_rc -eq 0 ]]; then
    record "spctl: app assessment" pass false "$gk_app"
  else
    record "spctl: app assessment" expected-reject false "$gk_app"
  fi
  if [[ $gk_dmg_rc -eq 0 ]]; then
    record "spctl: dmg assessment" pass false "$gk_dmg"
  else
    record "spctl: dmg assessment" expected-reject false "$gk_dmg"
  fi
  record "stapler: tickets" skipped false "not notarized"
fi

# --- Smoke test from the read-only image --------------------------------------------
CLI="$C/Helpers/rustdb-cli"
SERVER="$C/Helpers/rustdb-server"
WEB="$C/Resources/web"
DB="$SMOKE/smoke db.rdb"

run_check "cli: --version" "$CLI" --version
run_check "cli: create (path with space)" "$CLI" create "$DB"
run_check "cli: create table" "$CLI" exec "$DB" "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);"
run_check "cli: insert" "$CLI" exec "$DB" "INSERT INTO notes (id, body) VALUES (1, 'from-cli');"

# Starts the server in this shell (so `wait` can read its exit status); sets
# SERVER_PID and PORT. Retries on the next port if the bind fails.
start_server() {
  local db="$1" out="$2" err="$3" port
  for port in $(seq 3190 3230); do
    "$SERVER" --db "$db" --port "$port" --web-dir "$WEB" >"$out" 2>"$err" &
    local pid=$!
    SERVER_PID="$pid"
    for _ in $(seq 1 100); do
      if grep -q "RustDB Workbench running at http://127.0.0.1:$port" "$out" 2>/dev/null; then
        PORT="$port"
        return 0
      fi
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -INT "$pid" 2>/dev/null || true
      return 1
    fi
    wait "$pid" 2>/dev/null || true
    grep -q "Failed to bind" "$err" || return 1
  done
  return 1
}

if start_server "$DB" "$SMOKE/server.out" "$SMOKE/server.err"; then
  BASE="http://127.0.0.1:$PORT"
  record "server: starts on loopback" pass true "$BASE"

  html="$(curl -fsS "$BASE/" || true)"
  if grep -q 'src="./app.js"' <<<"$html"; then
    record "server: serves Studio HTML" pass true "$(head -c 200 <<<"$html")"
  else
    record "server: serves Studio HTML" fail true "$(head -c 400 <<<"$html")"
  fi
  run_check "server: serves transport.js" curl -fsS -o /dev/null "$BASE/transport.js"

  status="$(curl -fsS "$BASE/api/status" || true)"
  if grep -q '"mode":"native"' <<<"$status"; then
    record "server: /api/status native mode" pass true ""
  else
    record "server: /api/status native mode" fail true "$status"
  fi
  token="$(sed -n 's/.*"csrf_token":"\([^"]*\)".*/\1/p' <<<"$status")"

  write="$(curl -sS -X POST "$BASE/api/query" -H 'Content-Type: application/json' \
    -H "X-RustDB-Token: $token" -H "Origin: $BASE" \
    --data "{\"sql\":\"INSERT INTO notes (id, body) VALUES (2, 'from-http');\",\"role\":\"admin\"}" || true)"
  if grep -q '"ok":true' <<<"$write"; then
    record "server: write via HTTP API" pass true ""
  else
    record "server: write via HTTP API" fail true "$write"
  fi

  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/query" -H 'Content-Type: application/json' \
    --data '{"sql":"SELECT 1;"}' || true)"
  if [[ "$code" == "403" ]]; then record "server: rejects write without token" pass true "HTTP $code"; else record "server: rejects write without token" fail true "HTTP $code"; fi
  code="$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: rebind.example' "$BASE/api/status" || true)"
  if [[ "$code" == "403" ]]; then record "server: rejects non-loopback Host" pass true "HTTP $code"; else record "server: rejects non-loopback Host" fail true "HTTP $code"; fi

  # Single-writer lock: a second server and the CLI must refuse the open database.
  if "$SERVER" --db "$DB" --port 0 --web-dir "$WEB" >"$SMOKE/second.out" 2>"$SMOKE/second.err"; then
    record "lock: second server refused" fail true "second server exited 0"
  elif grep -q "currently open by another writer" "$SMOKE/second.err"; then
    record "lock: second server refused" pass true "$(cat "$SMOKE/second.err")"
  else
    record "lock: second server refused" fail true "$(cat "$SMOKE/second.err")"
  fi
  if lock_out="$("$CLI" exec "$DB" "SELECT * FROM notes;" 2>&1)"; then
    record "lock: cli refused while server runs" fail true "$lock_out"
  else
    record "lock: cli refused while server runs" pass true "$lock_out"
  fi

  kill -INT "$SERVER_PID"
  exited=false
  for _ in $(seq 1 100); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then exited=true; break; fi
    sleep 0.1
  done
  if [[ "$exited" == true ]]; then
    wait "$SERVER_PID" && rc=0 || rc=$?
    if [[ $rc -eq 0 ]]; then record "server: clean exit on SIGINT" pass true ""; else record "server: clean exit on SIGINT" fail true "exit $rc"; fi
  else
    record "server: clean exit on SIGINT" fail true "still running after 10s"
  fi
  SERVER_PID=""
else
  record "server: starts on loopback" fail true "$(cat "$SMOKE/server.err" 2>/dev/null)"
fi

rows="$("$CLI" exec "$DB" "SELECT * FROM notes;" 2>&1 || true)"
if grep -q "from-cli" <<<"$rows" && grep -q "from-http" <<<"$rows"; then
  record "persistence: CLI + HTTP rows after restart" pass true "$rows"
else
  record "persistence: CLI + HTTP rows after restart" fail true "$rows"
fi
run_check "cli: doctor" "$CLI" doctor "$DB"
if [[ -z "$(find "$APP" -newer "$DMG_PATH" -print -quit 2>/dev/null)" ]]; then
  record "bundle: unchanged by smoke test" pass true ""
else
  record "bundle: unchanged by smoke test" fail true "files in the mounted app changed"
fi

# --- Record ---------------------------------------------------------------------------
DMG_SHA="$(sha256_of "$DMG_PATH")"
DMG_BYTES="$(bytes_of "$DMG_PATH")"
OVERALL="pass"
[[ $FAILED -eq 0 ]] || OVERALL="fail"
NOTARIZATION="not-submitted"
[[ "$EXPECT_NOTARIZED" == true && $FAILED -eq 0 ]] && NOTARIZATION="accepted"
{
  echo "{"
  echo "  \"schema_version\": 1,"
  echo "  \"dmg\": \"$DMG_NAME\","
  echo "  \"version\": \"$VERSION\","
  echo "  \"architecture\": \"$ARCH\","
  echo "  \"min_os\": \"$MACOS_MIN_OS\","
  echo "  \"signing\": \"$SIGNING\","
  echo "  \"notarization\": \"$NOTARIZATION\","
  echo "  \"bytes\": $DMG_BYTES,"
  echo "  \"sha256\": \"$DMG_SHA\","
  host_arm64="$(sysctl -in hw.optional.arm64 2>/dev/null || echo 0)"
  rosetta=false
  [[ "$ARCH" == "x86_64" && "$host_arm64" == "1" ]] && rosetta=true
  echo "  \"host\": {\"macos\": \"$(sw_vers -productVersion)\", \"apple_silicon\": $([[ "$host_arm64" == "1" ]] && echo true || echo false), \"helpers_ran_under_rosetta\": $rosetta},"
  echo "  \"verified_at\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
  echo "  \"result\": \"$OVERALL\","
  echo "  \"checks\": ["
  for i in "${!CHECKS[@]}"; do
    sep=","
    [[ $i -eq $((${#CHECKS[@]} - 1)) ]] && sep=""
    echo "    ${CHECKS[$i]}$sep"
  done
  echo "  ]"
  echo "}"
} >"$RECORD"
cp "$RECORD" "$DMG_PATH.verification.json"

log "Verification $OVERALL ($FAILED required check(s) failed). Record: $RECORD"
[[ $FAILED -eq 0 ]]
