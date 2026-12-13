#!/usr/bin/env node
// Builds benchmarks/results/summary.json (schema `rustdb-bench-summary/v1`) for the website from one
// validated results.json. Zero dependencies.
//
//   node scripts/bench/summarize.mjs                       # newest run under benchmarks/results/runs
//   node scripts/bench/summarize.mjs <results.json> [--out <file>]
//   node scripts/bench/summarize.mjs <results.json> --stdout
//
// The input must pass validateResults() in production mode (no synthetic or smoke data); the
// summary only re-arranges and derives values from it (median, min/max, spread), never edits them.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, findLatestRun, median, validateResults } from './validate.mjs';

export const SUMMARY_SCHEMA_VERSION = 'rustdb-bench-summary/v1';
/** Spread (max - min) / median above which a metric is flagged as high variance. */
export const HIGH_VARIANCE_SPREAD_PCT = 10;

const toPosix = (p) => p.split(path.sep).join('/');
const round3 = (x) => Math.round(x * 1000) / 1000;

function metric(key, label, unit, direction, values, method) {
  const med = median(values);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = med > 0 ? round3(((max - min) / med) * 100) : null;
  const m = {
    key,
    label,
    unit,
    direction,
    per_repetition: values,
    median: round3(med),
    min,
    max,
    spread_pct_of_median: spread,
    high_variance: spread !== null && spread > HIGH_VARIANCE_SPREAD_PCT,
    method,
  };
  if (spread === null) m.spread_pct_of_median_null_reason = 'median is zero';
  return m;
}

/**
 * @param {object} doc validated results document
 * @param {{resultsRelPath: string, resultsSha256: string}} source
 */
export function buildSummary(doc, { resultsRelPath, resultsSha256 }) {
  const runDir = path.posix.dirname(resultsRelPath);
  const p = doc.provenance;
  const e = doc.environment;
  const m = doc.methodology;
  const workloads = doc.workloads.map((w) => {
    const reps = [...w.repetitions].sort((a, b) => a.repetition_index - b.repetition_index);
    const out = {
      id: w.workload_id,
      title: w.title,
      status: w.status,
      operation: w.workload_definition.operation,
      sql_template: w.workload_definition.sql_template,
      expected_plan: w.workload_definition.expected_plan_first_operator ?? null,
      storage_backend: w.storage_backend,
      execution_mode: w.execution_mode,
      transport: w.transport,
      concurrency: w.concurrency,
      durability: w.durability,
      sync_policy: w.sync_policy,
      transaction_boundaries: w.transaction_boundaries,
      cache_state: w.cache_state,
      dataset: {
        seed: w.dataset.dataset_seed,
        rows: w.dataset.rows,
        row_shape: w.dataset.row_shape,
        indexes: w.dataset.indexes,
      },
      ops_per_repetition: w.measurement.ops_per_repetition,
      warmup_ops_per_repetition: w.warmup.ops_per_repetition,
      measurement_definition: w.measurement.definition,
      correctness: {
        passed: w.correctness.passed,
        checks_run: w.correctness.checks.length,
        failed_checks: w.correctness.checks.filter((c) => !c.passed).map((c) => `${c.scope ?? ''} ${c.name}: ${c.detail ?? ''}`.trim()),
      },
      repetitions: reps.length,
      sample_counts: {
        per_repetition: reps.map((r) => r.sample_count),
        total: reps.reduce((a, r) => a + r.sample_count, 0),
      },
      failed_ops_total: reps.reduce((a, r) => a + r.failed_ops, 0),
      raw_files: reps.map((r) => `${runDir}/${r.raw_samples.path}`),
    };
    if (out.expected_plan === null) out.expected_plan_null_reason = 'no query plan is asserted for this workload';
    if (w.status === 'excluded') {
      out.exclusion_reason = w.exclusion_reason;
      out.metrics = null;
      out.metrics_null_reason = `excluded: ${w.exclusion_reason}`;
      out.pooled_latency_us = null;
      out.pooled_latency_us_null_reason = out.metrics_null_reason;
      return out;
    }
    const perRep = 'per-repetition value; summary is median and min/max across repetitions (no averaging of percentiles)';
    out.metrics = [
      metric('throughput', 'Throughput', 'operations_per_second', 'higher_is_better', reps.map((r) => r.throughput_ops_per_second), `successful_ops / wall_seconds; ${perRep}`),
      metric('latency_p50', 'Latency p50', 'microseconds', 'lower_is_better', reps.map((r) => r.latency_us.p50), `nearest-rank p50 within each repetition; ${perRep}`),
      metric('latency_p95', 'Latency p95', 'microseconds', 'lower_is_better', reps.map((r) => r.latency_us.p95), `nearest-rank p95 within each repetition; ${perRep}`),
      metric('latency_p99', 'Latency p99', 'microseconds', 'lower_is_better', reps.map((r) => r.latency_us.p99), `nearest-rank p99 within each repetition; ${perRep}`),
    ];
    const bytesPerOp = reps.map((r) => r.resources?.logical_snapshot_bytes_written_per_op);
    if (bytesPerOp.every((v) => typeof v === 'number')) {
      out.metrics.push(
        metric('logical_snapshot_bytes_written_per_op', 'Snapshot bytes written per insert', 'bytes', 'lower_is_better', bytesPerOp, reps[0].resources.logical_snapshot_bytes_written_method),
      );
    }
    const pooled = w.aggregate.pooled_latency_us;
    out.pooled_latency_us = pooled
      ? { unit: 'microseconds', direction: 'lower_is_better', sample_count: pooled.sample_count, p50: pooled.p50, p95: pooled.p95, p99: pooled.p99, method: pooled.method }
      : null;
    if (!pooled) out.pooled_latency_us_null_reason = 'not present in results';
    return out;
  });

  return {
    schema_version: SUMMARY_SCHEMA_VERSION,
    generated_from: {
      results_path: resultsRelPath,
      results_sha256: resultsSha256,
      result_schema_version: doc.schema_version,
      validated: true,
    },
    run: {
      run_id: doc.run_id,
      measured_at: doc.measured_at,
      source_commit: p.source_commit,
      source_dirty: p.source_dirty,
      engine_build_inputs_dirty: p.engine_build_inputs_dirty ?? null,
      ...(p.engine_build_inputs_dirty === undefined ? { engine_build_inputs_dirty_null_reason: 'not recorded' } : {}),
      harness_commit: p.harness_commit,
      harness_dirty: p.harness_dirty,
      harness_sha256: p.harness_sha256 ?? null,
      ...(p.harness_sha256 === undefined ? { harness_sha256_null_reason: 'not recorded' } : {}),
      engine_name: p.engine_name,
      engine_version: p.engine_version,
      build_profile: p.build_profile,
      executable_sha256: p.executable_digest.value,
      rustc: p.toolchain.rustc,
      os: `${e.os_name ?? ''} ${e.os_version}`.trim(),
      cpu_model: e.cpu_model,
      architecture: e.architecture,
      logical_cores: e.logical_cores,
      ram_bytes: e.ram_bytes,
      storage: e.storage,
      load_average_at_start: e.load_average_at_start ?? null,
      ...(e.load_average_at_start === undefined || e.load_average_at_start === null ? { load_average_at_start_null_reason: e.load_average_at_start_null_reason ?? 'not recorded' } : {}),
      load_average_at_end: e.load_average_at_end ?? null,
      ...(e.load_average_at_end === undefined || e.load_average_at_end === null ? { load_average_at_end_null_reason: e.load_average_at_end_null_reason ?? 'not recorded' } : {}),
      environment_notes: e.environment_notes,
    },
    methodology: {
      execution_mode: m.execution_mode,
      transport: m.transport,
      concurrency: m.concurrency,
      load_generation: m.load_generation,
      repetitions_per_workload: m.repetitions_per_workload,
      workload_order: m.workload_order,
      warmup_policy: m.warmup_policy,
      percentile_method: m.percentile_method,
      throughput_method: m.throughput_method,
      aggregation_method: m.aggregation_method,
      high_variance_threshold_spread_pct: HIGH_VARIANCE_SPREAD_PCT,
    },
    comparisons: {
      external_engines: [],
      note: 'No cross-engine comparison has been run. A fair comparison needs matched semantics, durability settings, transport and hardware; none is claimed.',
    },
    workloads,
    excluded_workloads: doc.excluded_workloads,
  };
}

function main(argv) {
  const args = [...argv];
  let out = path.join(REPO_ROOT, 'benchmarks', 'results', 'summary.json');
  let toStdout = false;
  const files = [];
  while (args.length) {
    const a = args.shift();
    if (a === '--out') out = path.resolve(args.shift() ?? '');
    else if (a === '--stdout') toStdout = true;
    else if (a.startsWith('--')) {
      console.error(`unknown flag ${a}`);
      return 64;
    } else files.push(a);
  }
  const file = files[0] ?? findLatestRun(path.join(REPO_ROOT, 'benchmarks', 'results', 'runs'));
  if (!file) {
    console.error('no results.json given and none found under benchmarks/results/runs');
    return 1;
  }
  const abs = path.resolve(file);
  const bytes = readFileSync(abs);
  let doc;
  try {
    doc = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    console.error(`${file}: not valid JSON (${e.message})`);
    return 1;
  }
  const { ok, errors } = validateResults(doc, { baseDir: path.dirname(abs) });
  if (!ok) {
    console.error(`refusing to summarize invalid results ${file}:`);
    for (const e of errors) console.error(`  - ${e}`);
    return 1;
  }
  const summary = buildSummary(doc, {
    resultsRelPath: toPosix(path.relative(REPO_ROOT, abs)),
    resultsSha256: createHash('sha256').update(bytes).digest('hex'),
  });
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  if (toStdout) process.stdout.write(text);
  else {
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(`wrote ${toPosix(path.relative(process.cwd(), out))} from ${toPosix(path.relative(REPO_ROOT, abs))}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
