#!/usr/bin/env bash
# Runs the RustDB benchmark harness in release mode and validates the result.
#
#   ./benchmarks/run.sh                 # publishable run -> benchmarks/results/runs/<run_id>/
#   ./benchmarks/run.sh <output-root>   # same, different output root
#   BENCH_SMOKE=1 ./benchmarks/run.sh   # tiny op counts -> benchmarks/results/smoke/ (never publishable)
#
# benchmarks/results/latest/ holds the earlier legacy-format run and is never written by this script.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ "${BENCH_SMOKE:-0}" == "1" ]]; then
  OUT_ROOT="${1:-benchmarks/results/smoke}"
  VALIDATE_FLAGS=(--allow-smoke)
else
  OUT_ROOT="${1:-benchmarks/results/runs}"
  VALIDATE_FLAGS=()
fi

cargo build --release --example bench_harness -p rustdb-engine
# Run the built binary directly so the measured executable is exactly the one that was digested.
./target/release/examples/bench_harness "$OUT_ROOT"

LATEST="$(ls -1d "$OUT_ROOT"/*/ 2>/dev/null | sort | tail -n 1)"
if command -v node >/dev/null 2>&1; then
  node scripts/bench/validate.mjs "${LATEST}results.json" "${VALIDATE_FLAGS[@]+"${VALIDATE_FLAGS[@]}"}"
else
  echo "node not found; validate with: node scripts/bench/validate.mjs ${LATEST}results.json" >&2
fi
