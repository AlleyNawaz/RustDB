#!/usr/bin/env bash
# Install/launch test for a built DMG. Needs a logged-in GUI session (uses
# `open`). Data and logs go to a
# temporary directory via the launcher's test hooks, never your real Library.
#
#   scripts/macos/install-test.sh arm64
#
# Covers: copy from the mounted DMG to a path with spaces, first launch (empty DB
# created), Studio HTML on loopback, write via the Studio HTTP API, bundled CLI on
# a scratch DB, quit stops the child server, relaunch persistence, port conflict on
# 3030, lock conflict with another server, orphan recovery after a force-killed
# launcher, and bundle integrity afterwards.
set -euo pipefail
# shellcheck source=scripts/macos/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

resolve_arch "${1:-}"
VERSION="$(workspace_version)"
SIGNING="$(signing_state)"
DMG="$DIST_ROOT/$(dmg_name "$VERSION" "$SIGNING")"
[[ -f "$DMG" ]] || die "DMG not found: $DMG"

T="$(mktemp -d "${TMPDIR:-/tmp}/rustdb install test.XXXXXX")"
# Resolve symlinks (/var -> /private/var) so process paths match for pgrep.
T="$(cd "$T" && pwd -P)"
APP_DIR="$T/Applications Folder"
DATA="$T/data dir"
LOGS="$T/log dir"
MNT="$T/mnt"
mkdir -p "$APP_DIR" "$DATA" "$LOGS" "$MNT"
APP="$APP_DIR/RustDB.app"
LAUNCHER_LOG="$LOGS/launcher.log"
RESULTS="$ARCH_DIR/install-test.txt"
{
  echo "DMG: $(basename "$DMG")"
  echo "SHA-256: $(sha256_of "$DMG")"
  echo "Test host: macOS $(sw_vers -productVersion) ($(uname -m))"
} >"$RESULTS"
FAILED=0
BLOCKER_PIDS=()

result() {
  printf '%-58s %s%s\n' "$1" "$2" "${3:+  ($3)}" | tee -a "$RESULTS" >&2
  [[ "$2" == FAIL ]] && FAILED=$((FAILED + 1))
  return 0
}

# Match by the unique test directory name (fixed string), because the same path can
# appear as /var/... or /private/var/... in process arguments.
APP_TAIL="/$(basename "$T")/Applications Folder/RustDB.app/Contents"
procs_matching() { ps -axo pid=,command= | grep -F -- "$APP_TAIL/$1" | grep -v grep | awk '{print $1}' || true; }
launcher_pid() { procs_matching "MacOS/RustDB"; }
server_pids() { procs_matching "Helpers/rustdb-server"; }

cleanup() {
  for pid in ${BLOCKER_PIDS[@]+"${BLOCKER_PIDS[@]}"}; do kill -TERM "$pid" 2>/dev/null || true; done
  local lp
  lp="$(launcher_pid)"
  [[ -n "$lp" ]] && kill -TERM $lp 2>/dev/null || true
  sleep 1
  for pid in $(server_pids); do kill -INT "$pid" 2>/dev/null || true; done
  hdiutil detach "$MNT" -quiet 2>/dev/null || true
  echo "Test directory kept for inspection: $T" >&2
}
trap cleanup EXIT

log_lines() { [[ -f "$LAUNCHER_LOG" ]] && wc -l <"$LAUNCHER_LOG" | tr -d ' ' || echo 0; }

# launch: starts the copied app with isolated data/log dirs; waits for a state.
launch() {
  local mark
  mark="$(log_lines)"
  open --env "RUSTDB_STUDIO_DATA_DIR=$DATA" --env "RUSTDB_STUDIO_LOG_DIR=$LOGS" \
    --env "RUSTDB_STUDIO_NO_BROWSER=1" "$APP"
  STATE_LINE=""
  for _ in $(seq 1 150); do
    STATE_LINE="$(tail -n +"$((mark + 1))" "$LAUNCHER_LOG" 2>/dev/null | grep -E 'State: (running|failed)' | tail -n 1 || true)"
    [[ -n "$STATE_LINE" ]] && break
    sleep 0.1
  done
  NEW_LOG="$(tail -n +"$((mark + 1))" "$LAUNCHER_LOG" 2>/dev/null || true)"
  PORT="$(sed -n 's/.*Server running at http:\/\/127\.0\.0\.1:\([0-9]*\).*/\1/p' <<<"$NEW_LOG" | tail -n 1)"
}

quit_app() {
  local lp sp how="osascript"
  lp="$(launcher_pid)"
  sp="$(server_pids)"
  # Hosted runners should not request permission to send Apple events.
  if [[ "${CI:-}" == true ]] || ! osascript -e "tell application \"$APP\" to quit" >/dev/null 2>&1; then
    how="SIGTERM"
    [[ -n "$lp" ]] && kill -TERM $lp
  fi
  for _ in $(seq 1 150); do
    [[ -z "$(launcher_pid)" && -z "$(server_pids)" ]] && break
    sleep 0.1
  done
  QUIT_HOW="$how"
  [[ -n "$lp" && -n "$sp" ]] || return 1 # nothing was running: the check would be meaningless
  [[ -z "$(launcher_pid)" && -z "$(server_pids)" ]]
}

api_token() { curl -fsS "http://127.0.0.1:$1/api/status" | sed -n 's/.*"csrf_token":"\([^"]*\)".*/\1/p'; }
api_sql() {
  local port="$1" sql="$2" token
  token="$(api_token "$port")"
  curl -sS -X POST "http://127.0.0.1:$port/api/query" -H 'Content-Type: application/json' \
    -H "X-RustDB-Token: $token" -H "Origin: http://127.0.0.1:$port" \
    --data "{\"sql\":\"$sql\",\"role\":\"admin\"}"
}

[[ -z "$(pgrep -f 'RustDB.app/Contents/MacOS/RustDB' || true)" ]] ||
  die "another RustDB.app is running; quit it first"

# --- Install from DMG ---------------------------------------------------------------
hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG" >/dev/null
ditto "$MNT/RustDB.app" "$APP"
hdiutil detach "$MNT" -quiet
if codesign --verify --strict "$APP" 2>/dev/null; then
  result "install: copied app to path with spaces, signature intact" PASS
else
  result "install: copied app to path with spaces, signature intact" FAIL
fi

# --- First launch ---------------------------------------------------------------------
launch
if [[ "$STATE_LINE" == *running* && -n "$PORT" ]]; then
  result "launch 1: server running" PASS "port $PORT"
else
  result "launch 1: server running" FAIL "$STATE_LINE"
  die "installed app did not start; see $LAUNCHER_LOG"
fi
[[ -f "$DATA/studio.rdb" ]] && grep -q "Creating empty database" <<<"$NEW_LOG" &&
  result "launch 1: empty studio.rdb created via bundled CLI" PASS ||
  result "launch 1: empty studio.rdb created via bundled CLI" FAIL
[[ "$PORT" == "3030" ]] && result "launch 1: preferred port 3030" PASS || result "launch 1: preferred port 3030" FAIL "got ${PORT:-none}"
SP="$(server_pids)"
[[ "$(wc -w <<<"$SP" | tr -d ' ')" == "1" ]] && result "launch 1: exactly one child rustdb-server" PASS "pid $SP" ||
  result "launch 1: exactly one child rustdb-server" FAIL "pids: $SP"
if curl -fsS "http://127.0.0.1:$PORT/" | grep -q 'src="./app.js"'; then
  result "launch 1: Studio HTML served on loopback" PASS
else
  result "launch 1: Studio HTML served on loopback" FAIL
fi
tables="$(curl -fsS "http://127.0.0.1:$PORT/api/tables" || true)"
result "launch 1: database starts empty (no demo seed)" "$(grep -q '"tables":\[\]' <<<"$tables" && echo PASS || echo FAIL)" "$(head -c 120 <<<"$tables")"
w1="$(api_sql "$PORT" "CREATE TABLE persist_check (id INTEGER PRIMARY KEY, note TEXT NOT NULL);" || true)"
w2="$(api_sql "$PORT" "INSERT INTO persist_check (id, note) VALUES (1, 'written-through-studio-api');" || true)"
if grep -q '"ok":true' <<<"$w1" && grep -q '"ok":true' <<<"$w2"; then
  result "launch 1: write through Studio HTTP API" PASS
else
  result "launch 1: write through Studio HTTP API" FAIL "$w1 $w2"
fi

CLI="$APP/Contents/Helpers/rustdb-cli"
SCRATCH="$T/scratch db.rdb"
if "$CLI" create "$SCRATCH" >/dev/null && "$CLI" exec "$SCRATCH" "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT);" >/dev/null &&
  "$CLI" exec "$SCRATCH" "INSERT INTO t (id, v) VALUES (7, 'cli-ok');" >/dev/null &&
  "$CLI" exec "$SCRATCH" "SELECT * FROM t;" | grep -q "cli-ok"; then
  result "cli: create/exec/select on scratch DB" PASS
else
  result "cli: create/exec/select on scratch DB" FAIL
fi

if quit_app; then
  result "quit 1: launcher and child server exited" PASS "via $QUIT_HOW"
else
  result "quit 1: launcher and child server exited" FAIL "launcher=$(launcher_pid) server=$(server_pids)"
  die "installed app did not quit; see $LAUNCHER_LOG"
fi
grep -q "rustdb-server exited (exit code 0)" "$LAUNCHER_LOG" &&
  result "quit 1: server shut down cleanly (SIGINT, exit 0)" PASS ||
  result "quit 1: server shut down cleanly (SIGINT, exit 0)" FAIL

# --- Relaunch persistence -------------------------------------------------------------
launch
rows="$(api_sql "$PORT" "SELECT * FROM persist_check;" || true)"
if grep -q "written-through-studio-api" <<<"$rows" && ! grep -q "Creating empty database" <<<"$NEW_LOG"; then
  result "relaunch: data persisted, DB not recreated" PASS
else
  result "relaunch: data persisted, DB not recreated" FAIL "$rows"
fi
quit_app || result "quit 2" FAIL

# --- Port conflict ------------------------------------------------------------------
python3 -m http.server 3030 --bind 127.0.0.1 >/dev/null 2>&1 &
PORT_BLOCKER=$!
BLOCKER_PIDS+=("$PORT_BLOCKER")
sleep 1
launch
if [[ "$STATE_LINE" == *running* && -n "$PORT" && "$PORT" != "3030" ]] &&
  curl -fsS "http://127.0.0.1:$PORT/" | grep -q 'src="./app.js"'; then
  result "port conflict: 3030 busy, fell back to another port" PASS "port $PORT"
else
  result "port conflict: 3030 busy, fell back to another port" FAIL "$STATE_LINE port=${PORT:-none}"
fi
quit_app || result "quit 3" FAIL
kill "$PORT_BLOCKER" 2>/dev/null || true
wait "$PORT_BLOCKER" 2>/dev/null || true

# --- Lock conflict ---------------------------------------------------------------------
"$APP/Contents/Helpers/rustdb-server" --db "$DATA/studio.rdb" --port 3299 \
  --web-dir "$APP/Contents/Resources/web" >"$T/other-server.log" 2>&1 &
OTHER=$!
BLOCKER_PIDS+=("$OTHER")
sleep 1
launch
if [[ "$STATE_LINE" == *failed* && "$STATE_LINE" == *"already open in another RustDB process"* ]]; then
  result "lock conflict: clear 'already open' failure shown" PASS
else
  result "lock conflict: clear 'already open' failure shown" FAIL "$STATE_LINE"
fi
kill -0 "$OTHER" 2>/dev/null && result "lock conflict: other process left untouched" PASS ||
  result "lock conflict: other process left untouched" FAIL
# Stop the other server first so quit_app only waits for the launcher.
kill -INT "$OTHER" 2>/dev/null || true
wait "$OTHER" 2>/dev/null || true
quit_app || true

# --- Orphan recovery after force-killed launcher ---------------------------------------
launch
OLD_SERVER="$(server_pids)"
kill -KILL "$(launcher_pid)"
sleep 1
if [[ -n "$OLD_SERVER" ]] && kill -0 "$OLD_SERVER" 2>/dev/null; then
  result "orphan: server survives SIGKILL of launcher (known limitation)" PASS "pid $OLD_SERVER"
else
  result "orphan: server survives SIGKILL of launcher (known limitation)" PASS "server also exited"
fi
launch
if grep -q "left by a previous launcher session" <<<"$NEW_LOG" && ! kill -0 "$OLD_SERVER" 2>/dev/null &&
  [[ "$STATE_LINE" == *running* ]]; then
  result "orphan: relaunch stopped the orphan and started fresh" PASS
else
  result "orphan: relaunch stopped the orphan and started fresh" FAIL "$STATE_LINE"
fi
quit_app || result "quit 5" FAIL

codesign --verify --strict "$APP" 2>/dev/null &&
  result "bundle: still valid after all runs (nothing written inside)" PASS ||
  result "bundle: still valid after all runs (nothing written inside)" FAIL
[[ -z "$(server_pids)" && -z "$(launcher_pid)" ]] && result "cleanup: no RustDB processes left" PASS ||
  result "cleanup: no RustDB processes left" FAIL

printf 'Install test failures: %s\n' "$FAILED" >>"$RESULTS"
echo "Results: $RESULTS ($FAILED failure(s))" >&2
[[ $FAILED -eq 0 ]]
