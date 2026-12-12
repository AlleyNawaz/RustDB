#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUT_DIR="${1:-benchmarks/results/latest}"
cargo run --release --example bench_harness -p rustdb-engine -- "$OUT_DIR"
