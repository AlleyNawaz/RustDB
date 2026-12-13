#!/usr/bin/env bash
# Reproduce the Vercel build environment locally: copy only the files Vercel would
# upload (tracked and untracked-unignored files minus .vercelignore), hide cargo and
# wasm-pack, and run the configured install and build commands. Catches builds that depend on files
# Vercel never receives.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/rustdb-vercel-sim.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
cd "$ROOT"

node - "$WORK" <<'NODE'
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const dest = process.argv[2];
const rules = fs.readFileSync(".vercelignore", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const toRe = (glob) => glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
const matchers = rules.map((r) => {
  const anchored = r.startsWith("/");
  const dir = r.endsWith("/");
  const body = toRe(r.replace(/^\//, "").replace(/\/$/, ""));
  const hasSlash = r.replace(/^\//, "").replace(/\/$/, "").includes("/");
  const prefix = anchored || hasSlash ? "^" : "(^|/)";
  return new RegExp(`${prefix}${body}${dir ? "/" : "(/|$)"}`);
});
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\0").filter(Boolean).filter((f) => fs.existsSync(f));
let kept = 0;
for (const f of files) {
  if (matchers.some((m) => m.test(f))) continue;
  const to = path.join(dest, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(f, to);
  kept++;
}
console.log(`Copied ${kept} of ${files.length} files (${files.length - kept} excluded by .vercelignore).`);
NODE

# Vercel's build image has node but no Rust toolchain or wasm-pack.
NODE_DIR="$(dirname "$(command -v node)")"
SIM_PATH="$NODE_DIR:/usr/bin:/bin"
INSTALL_CMD="$(node -e 'console.log(require("./vercel.json").installCommand || "")')"
BUILD_CMD="$(node -e 'console.log(require("./vercel.json").buildCommand)')"
COMMIT="$(git rev-parse HEAD)"
echo "Simulating Vercel build in $WORK"
echo "  build command: $BUILD_CMD"
(
  cd "$WORK"
  if [ -n "$INSTALL_CMD" ]; then
    env -i PATH="$SIM_PATH" VERCEL=1 npm_config_cache="$WORK/.npm" npm_config_userconfig="$WORK/.npmrc" bash -c "$INSTALL_CMD"
  fi
  env -i PATH="$SIM_PATH" HOME="$WORK" VERCEL=1 VERCEL_GIT_COMMIT_SHA="$COMMIT" bash -c "$BUILD_CMD"
)
test -f "$WORK/dist/index.html" || { echo "dist/index.html missing"; exit 1; }
echo "Vercel simulation: build succeeded ($(find "$WORK/dist" -type f | wc -l | tr -d ' ') files)."
