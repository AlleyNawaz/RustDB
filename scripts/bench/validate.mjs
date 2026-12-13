#!/usr/bin/env node
// Validator for RustDB benchmark results (schema `rustdb-bench-result/v1`).
//
// Zero dependencies. Usage:
//   node scripts/bench/validate.mjs <results.json> [more.json ...] [--allow-synthetic] [--allow-smoke]
//   node scripts/bench/validate.mjs --latest            # newest run under benchmarks/results/runs
//
// Programmatic use:
//   import { validateResults } from './validate.mjs';
//   const { ok, errors, warnings } = validateResults(doc, { baseDir, allowSynthetic, allowSmoke });
//
// The schema is documented in benchmarks/schema/result-v1.md.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 'rustdb-bench-result/v1';
export const MIN_REPETITIONS = 5;
export const EXPECTED_UNITS = Object.freeze({
  latency: 'microseconds',
  raw_samples: 'nanoseconds',
  throughput: 'operations_per_second',
  wall_time: 'seconds',
  bytes: 'bytes',
});

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const THROUGHPUT_REL_TOL = 1e-4;
const LATENCY_ABS_TOL_US = 0.0005;
const AGG_ABS_TOL = 0.0015;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isPosInt = (v) => Number.isInteger(v) && v > 0;

/** Nearest-rank percentile on an ascending array: rank = ceil(p/100 * N), 1-based. */
export function nearestRank(sorted, p) {
  if (sorted.length === 0) throw new Error('nearestRank on empty array');
  const rank = Math.min(Math.max(Math.ceil((p / 100) * sorted.length), 1), sorted.length);
  return sorted[rank - 1];
}

/** Median (mean of the two middle values for an even count). */
export function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function close(a, b, absTol, relTol = 0) {
  return Math.abs(a - b) <= Math.max(absTol, relTol * Math.max(Math.abs(a), Math.abs(b)));
}

/**
 * Parses a raw samples file: one unsigned integer (nanoseconds) per line.
 * Returns { samples } or { error }.
 */
export function parseSamples(text) {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const samples = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\d+$/.test(lines[i])) return { error: `line ${i + 1} is not an unsigned integer: ${JSON.stringify(lines[i].slice(0, 40))}` };
    const n = Number(lines[i]);
    if (!Number.isSafeInteger(n)) return { error: `line ${i + 1} exceeds safe integer range` };
    samples.push(n);
  }
  return { samples };
}

/**
 * Generic structural rules applied to every value in the document:
 * - numbers must be finite (no NaN / Infinity);
 * - `null` is only allowed when a sibling `<key>_null_reason` string explains it;
 * - a `<key>_null_reason` next to a non-null `<key>` means a placeholder (often 0) was used for an
 *   unavailable value, which is rejected;
 * - arrays must not contain null.
 */
function walk(value, where, err) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) err(where, `non-finite number (${value})`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      if (item === null) err(`${where}[${i}]`, 'null inside an array');
      else walk(item, `${where}[${i}]`, err);
    });
    return;
  }
  if (!isObj(value)) return;
  for (const [key, v] of Object.entries(value)) {
    const here = where ? `${where}.${key}` : key;
    if (key.endsWith('_null_reason')) {
      const base = key.slice(0, -'_null_reason'.length);
      if (!isNonEmptyString(v)) err(here, 'null reason must be a non-empty string');
      if (!(base in value)) err(here, `reason given for missing field "${base}"`);
      else if (value[base] !== null) {
        err(
          where ? `${where}.${base}` : base,
          value[base] === 0
            ? 'zero used for an unavailable value; unavailable values must be null with a reason'
            : 'value present alongside a null reason; unavailable values must be null',
        );
      }
      continue;
    }
    if (v === null) {
      if (!isNonEmptyString(value[`${key}_null_reason`])) err(here, `null without "${key}_null_reason"`);
      continue;
    }
    walk(v, here, err);
  }
}

function requireString(obj, key, where, err) {
  if (!isObj(obj) || !isNonEmptyString(obj[key])) err(`${where}.${key}`, 'required non-empty string missing');
}

function requireBool(obj, key, where, err) {
  if (!isObj(obj) || typeof obj[key] !== 'boolean') err(`${where}.${key}`, 'required boolean missing');
}

function checkSamplesFile(raw, where, baseDir, err) {
  if (!isObj(raw)) {
    err(where, 'raw_samples descriptor missing');
    return null;
  }
  if (raw.unit !== EXPECTED_UNITS.raw_samples) err(`${where}.unit`, `must be "${EXPECTED_UNITS.raw_samples}"`);
  if (!isNonEmptyString(raw.format)) err(`${where}.format`, 'required');
  if (!isNonEmptyString(raw.path)) {
    err(`${where}.path`, 'required');
    return null;
  }
  const rel = raw.path;
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
    err(`${where}.path`, `must be a relative path inside the run directory: ${rel}`);
    return null;
  }
  if (!HEX64.test(raw.sha256 ?? '')) err(`${where}.sha256`, 'must be a 64-char lowercase hex sha256');
  if (!baseDir) {
    err(where, 'baseDir not provided; raw artifacts cannot be verified');
    return null;
  }
  const abs = path.join(baseDir, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    err(`${where}.path`, `raw artifact not found: ${rel}`);
    return null;
  }
  const bytes = readFileSync(abs);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (raw.sha256 && digest !== raw.sha256) err(`${where}.sha256`, `mismatch (file is ${digest})`);
  const parsed = parseSamples(bytes.toString('utf8'));
  if (parsed.error) {
    err(`${where}.path`, parsed.error);
    return null;
  }
  if (parsed.samples.length !== raw.count) {
    err(`${where}.count`, `declares ${raw.count} samples but file has ${parsed.samples.length}`);
  }
  return parsed.samples;
}

function checkRepetition(rep, where, baseDir, err) {
  const counts = ['attempted_ops', 'successful_ops', 'failed_ops', 'timeout_ops'];
  let countsOk = true;
  for (const c of counts) {
    if (!isNonNegInt(rep[c])) {
      err(`${where}.${c}`, `must be a non-negative integer (got ${JSON.stringify(rep[c])})`);
      countsOk = false;
    }
  }
  if (countsOk && rep.successful_ops + rep.failed_ops + rep.timeout_ops !== rep.attempted_ops) {
    err(where, `successful (${rep.successful_ops}) + failed (${rep.failed_ops}) + timeout (${rep.timeout_ops}) != attempted (${rep.attempted_ops})`);
  }
  for (const c of ['warmup_ops', 'warmup_failed_ops']) {
    if (c in rep && !isNonNegInt(rep[c])) err(`${where}.${c}`, 'must be a non-negative integer');
  }
  if (!(typeof rep.wall_seconds === 'number' && rep.wall_seconds > 0)) {
    err(`${where}.wall_seconds`, 'must be a positive number of seconds');
  }
  if ('wall_ns' in rep) {
    if (!isPosInt(rep.wall_ns)) err(`${where}.wall_ns`, 'must be a positive integer');
    else if (typeof rep.wall_seconds === 'number' && !close(rep.wall_ns / 1e9, rep.wall_seconds, 1e-6)) {
      err(`${where}.wall_seconds`, `inconsistent with wall_ns (${rep.wall_ns})`);
    }
  }
  const wall = isPosInt(rep.wall_ns) ? rep.wall_ns / 1e9 : rep.wall_seconds;
  if (countsOk && rep.successful_ops > 0) {
    if (!(typeof rep.throughput_ops_per_second === 'number' && rep.throughput_ops_per_second > 0)) {
      err(`${where}.throughput_ops_per_second`, 'must be a positive number when successful_ops > 0');
    } else if (typeof wall === 'number' && wall > 0) {
      const expected = rep.successful_ops / wall;
      if (!close(rep.throughput_ops_per_second, expected, 0.001, THROUGHPUT_REL_TOL)) {
        err(`${where}.throughput_ops_per_second`, `${rep.throughput_ops_per_second} != successful_ops / wall_seconds = ${expected.toFixed(3)}`);
      }
    }
  } else if (countsOk && rep.throughput_ops_per_second !== null) {
    err(`${where}.throughput_ops_per_second`, 'must be null (with reason) when there are no successful operations');
  }
  if (countsOk && rep.sample_count !== rep.successful_ops) {
    err(`${where}.sample_count`, `must equal successful_ops (${rep.successful_ops})`);
  }

  const lat = rep.latency_us;
  if (countsOk && rep.successful_ops > 0) {
    if (!isObj(lat)) err(`${where}.latency_us`, 'required when successful_ops > 0');
    else {
      for (const k of ['min', 'p50', 'p95', 'p99', 'max']) {
        if (!(typeof lat[k] === 'number' && lat[k] > 0)) err(`${where}.latency_us.${k}`, 'must be a positive number of microseconds');
      }
      if (!(lat.min <= lat.p50 && lat.p50 <= lat.p95 && lat.p95 <= lat.p99 && lat.p99 <= lat.max)) {
        err(`${where}.latency_us`, 'must satisfy min <= p50 <= p95 <= p99 <= max');
      }
    }
  }

  const samples = checkSamplesFile(rep.raw_samples, `${where}.raw_samples`, baseDir, err);
  if (samples && countsOk) {
    if (samples.length !== rep.successful_ops) {
      err(`${where}.raw_samples`, `file has ${samples.length} samples but successful_ops is ${rep.successful_ops}`);
    }
    if (samples.length > 0 && isObj(lat)) {
      const sorted = [...samples].sort((a, b) => a - b);
      const recomputed = {
        min: sorted[0] / 1000,
        p50: nearestRank(sorted, 50) / 1000,
        p95: nearestRank(sorted, 95) / 1000,
        p99: nearestRank(sorted, 99) / 1000,
        max: sorted[sorted.length - 1] / 1000,
      };
      for (const [k, v] of Object.entries(recomputed)) {
        if (typeof lat[k] === 'number' && !close(lat[k], v, LATENCY_ABS_TOL_US)) {
          err(`${where}.latency_us.${k}`, `${lat[k]} does not match nearest-rank value ${v} recomputed from raw samples`);
        }
      }
    }
  }

  if (!isObj(rep.resources)) err(`${where}.resources`, 'required object');
  else {
    for (const [k, v] of Object.entries(rep.resources)) {
      if (typeof v === 'number' && v < 0) err(`${where}.resources.${k}`, 'must not be negative');
    }
  }
  return samples;
}

function checkAggregate(agg, reps, where, pooledSamples, err) {
  if (!isObj(agg)) {
    err(where, 'required for included workloads');
    return;
  }
  if (!isNonEmptyString(agg.method)) err(`${where}.method`, 'required');
  if (agg.repetitions !== reps.length) err(`${where}.repetitions`, `must equal number of repetitions (${reps.length})`);
  const series = {
    throughput_ops_per_second: reps.map((r) => r.throughput_ops_per_second),
    latency_p50_us: reps.map((r) => r.latency_us?.p50),
    latency_p95_us: reps.map((r) => r.latency_us?.p95),
    latency_p99_us: reps.map((r) => r.latency_us?.p99),
  };
  for (const [key, values] of Object.entries(series)) {
    const block = agg[key];
    if (!isObj(block)) {
      err(`${where}.${key}`, 'required');
      continue;
    }
    if (!values.every((v) => typeof v === 'number')) continue; // reported per repetition
    const expected = { median: median(values), min: Math.min(...values), max: Math.max(...values) };
    for (const [stat, v] of Object.entries(expected)) {
      if (typeof block[stat] !== 'number' || !close(block[stat], v, AGG_ABS_TOL, 1e-9)) {
        err(`${where}.${key}.${stat}`, `${block[stat]} != ${stat} of per-repetition values (${v})`);
      }
    }
    if (block.n !== values.length) err(`${where}.${key}.n`, `must equal ${values.length}`);
  }
  const pooled = agg.pooled_latency_us;
  if (pooled !== undefined) {
    if (!isObj(pooled)) err(`${where}.pooled_latency_us`, 'must be an object');
    else if (pooledSamples) {
      const sorted = [...pooledSamples].sort((a, b) => a - b);
      if (pooled.sample_count !== sorted.length) err(`${where}.pooled_latency_us.sample_count`, `must equal ${sorted.length}`);
      if (sorted.length) {
        for (const p of [50, 95, 99]) {
          const v = nearestRank(sorted, p) / 1000;
          if (!close(pooled[`p${p}`], v, LATENCY_ABS_TOL_US)) {
            err(`${where}.pooled_latency_us.p${p}`, `${pooled[`p${p}`]} != pooled nearest-rank value ${v}`);
          }
        }
      }
    }
  }
}

function checkWorkload(w, where, baseDir, err) {
  for (const k of ['workload_id', 'title', 'storage_backend', 'durability', 'sync_policy', 'transaction_boundaries', 'cache_state']) {
    requireString(w, k, where, err);
  }
  if (w.execution_mode !== 'embedded') err(`${where}.execution_mode`, 'must be "embedded" for this harness');
  if (w.transport !== 'in-process') err(`${where}.transport`, 'must be "in-process" for this harness');
  for (const k of ['connection_count', 'concurrency', 'batch_size']) {
    if (!isPosInt(w[k])) err(`${where}.${k}`, 'must be a positive integer');
  }
  requireString(w.workload_definition, 'operation', `${where}.workload_definition`, err);
  requireString(w.workload_definition, 'sql_template', `${where}.workload_definition`, err);
  if (!isObj(w.dataset)) err(`${where}.dataset`, 'required object');
  else {
    if (!isNonNegInt(w.dataset.dataset_seed)) err(`${where}.dataset.dataset_seed`, 'must be a non-negative integer');
    if (!isNonNegInt(w.dataset.rows)) err(`${where}.dataset.rows`, 'must be a non-negative integer');
    requireString(w.dataset, 'row_shape', `${where}.dataset`, err);
    requireString(w.dataset, 'indexes', `${where}.dataset`, err);
  }
  requireString(w.warmup, 'definition', `${where}.warmup`, err);
  requireString(w.measurement, 'definition', `${where}.measurement`, err);
  if (!isObj(w.units)) err(`${where}.units`, 'required object');
  else {
    for (const [k, v] of Object.entries(EXPECTED_UNITS)) {
      if (w.units[k] !== v) err(`${where}.units.${k}`, `must be "${v}" (got ${JSON.stringify(w.units[k])})`);
    }
  }

  const corr = w.correctness;
  let anyCheckFailed = false;
  if (!isObj(corr) || typeof corr.passed !== 'boolean') err(`${where}.correctness.passed`, 'required boolean');
  if (!isObj(corr) || !Array.isArray(corr.checks) || corr.checks.length === 0) {
    err(`${where}.correctness.checks`, 'at least one correctness check is required');
  } else {
    corr.checks.forEach((c, i) => {
      if (!isNonEmptyString(c?.name) || typeof c?.passed !== 'boolean') err(`${where}.correctness.checks[${i}]`, 'needs name and boolean passed');
      if (c?.passed === false) anyCheckFailed = true;
    });
    if (anyCheckFailed && corr.passed === true) err(`${where}.correctness.passed`, 'true although a check failed');
  }

  const reps = Array.isArray(w.repetitions) ? w.repetitions : [];
  if (!Array.isArray(w.repetitions)) err(`${where}.repetitions`, 'required array');
  const indices = reps.map((r) => r?.repetition_index);
  const expectedIdx = reps.map((_, i) => i);
  if ([...indices].sort((a, b) => a - b).some((v, i) => v !== expectedIdx[i])) {
    err(`${where}.repetitions`, 'repetition_index values must be unique and cover 0..n-1');
  }
  let pooled = [];
  reps.forEach((r, i) => {
    const samples = checkRepetition(r, `${where}.repetitions[${i}]`, baseDir, err);
    if (samples && pooled) pooled.push(...samples);
    else pooled = null;
  });

  if (w.status === 'included') {
    if (corr?.passed !== true || anyCheckFailed) err(`${where}.status`, 'included although correctness failed');
    if (reps.length < MIN_REPETITIONS) err(`${where}.repetitions`, `published workloads need at least ${MIN_REPETITIONS} repetitions (got ${reps.length})`);
    if (reps.some((r) => r.failed_ops !== 0 || r.timeout_ops !== 0)) err(`${where}.status`, 'included although some operations failed or timed out');
    if ('exclusion_reason' in w) err(`${where}.exclusion_reason`, 'must be absent for included workloads');
    checkAggregate(w.aggregate, reps, `${where}.aggregate`, pooled, err);
  } else if (w.status === 'excluded') {
    requireString(w, 'exclusion_reason', where, err);
    if (w.aggregate !== null) err(`${where}.aggregate`, 'must be null (with reason) for excluded workloads; excluded numbers are not valid');
  } else {
    err(`${where}.status`, 'must be "included" or "excluded"');
  }
}

/**
 * Validates a parsed results document.
 * @param {object} doc parsed results.json
 * @param {{baseDir?: string, allowSynthetic?: boolean, allowSmoke?: boolean}} [opts]
 *   baseDir: directory containing results.json (raw sample paths are relative to it).
 * @returns {{ok: boolean, errors: string[], warnings: string[]}}
 */
export function validateResults(doc, { baseDir, allowSynthetic = false, allowSmoke = false } = {}) {
  const errors = [];
  const warnings = [];
  const err = (where, msg) => errors.push(`${where || '<root>'}: ${msg}`);
  if (!isObj(doc)) return { ok: false, errors: ['<root>: document must be a JSON object'], warnings };

  walk(doc, '', err);

  if (doc.schema_version !== SCHEMA_VERSION) err('schema_version', `must be "${SCHEMA_VERSION}"`);
  if (typeof doc.synthetic !== 'boolean') err('synthetic', 'required boolean');
  if (doc.synthetic === true && !allowSynthetic) err('synthetic', 'synthetic fixture data is not accepted in production mode');
  if (typeof doc.smoke !== 'boolean') err('smoke', 'required boolean');
  if (doc.smoke === true && !allowSmoke) err('smoke', 'smoke-mode runs (tiny op counts) are not publishable');
  requireString(doc, 'run_id', '', err);
  for (const k of ['measured_at', 'finished_at']) {
    if (!ISO_UTC.test(doc[k] ?? '') || Number.isNaN(Date.parse(doc[k]))) err(k, 'must be an ISO-8601 UTC timestamp');
  }
  if (Date.parse(doc.finished_at) < Date.parse(doc.measured_at)) err('finished_at', 'earlier than measured_at');

  const p = doc.provenance;
  if (!isObj(p)) err('provenance', 'required object');
  else {
    if (!HEX40.test(p.source_commit ?? '')) err('provenance.source_commit', 'must be a full 40-char git commit');
    requireBool(p, 'source_dirty', 'provenance', err);
    if (!HEX40.test(p.harness_commit ?? '')) err('provenance.harness_commit', 'must be a full 40-char git commit');
    requireBool(p, 'harness_dirty', 'provenance', err);
    for (const k of ['engine_name', 'engine_version', 'build_profile']) requireString(p, k, 'provenance', err);
    if (!isObj(p.executable_digest) || p.executable_digest.algorithm !== 'sha256' || !HEX64.test(p.executable_digest.value ?? '')) {
      err('provenance.executable_digest', 'must be {algorithm: "sha256", value: <64 hex>}');
    }
    if (!isObj(p.toolchain) || !isNonEmptyString(p.toolchain.rustc)) err('provenance.toolchain.rustc', 'required');
    if (p.build_profile !== 'release' && !allowSmoke) err('provenance.build_profile', 'only release builds are publishable');
    if (p.engine_build_inputs_dirty === true) {
      if (!allowSmoke) err('provenance.engine_build_inputs_dirty', 'engine sources differ from source_commit; results do not describe a commit');
      else warnings.push('engine build inputs were dirty');
    }
    if (p.source_dirty === true) warnings.push('working tree was dirty (see provenance.source_dirty_paths)');
    if (p.harness_dirty === true) warnings.push('harness file had uncommitted changes (harness_sha256 identifies the exact file)');
  }

  const e = doc.environment;
  if (!isObj(e)) err('environment', 'required object');
  else {
    for (const k of ['os_version', 'cpu_model', 'architecture']) requireString(e, k, 'environment', err);
    for (const k of ['logical_cores', 'ram_bytes']) if (!isPosInt(e[k])) err(`environment.${k}`, 'must be a positive integer');
    if (!isObj(e.storage)) err('environment.storage', 'required object (fields may be null with reasons)');
    if (!Array.isArray(e.environment_notes) || e.environment_notes.length === 0) err('environment.environment_notes', 'required non-empty array');
  }

  const m = doc.methodology;
  if (!isObj(m)) err('methodology', 'required object');
  else {
    if (m.latency_unit !== 'microseconds') err('methodology.latency_unit', 'must be "microseconds"');
    if (m.raw_sample_unit !== 'nanoseconds') err('methodology.raw_sample_unit', 'must be "nanoseconds"');
    if (!/nearest-rank/.test(m.percentile_method ?? '')) err('methodology.percentile_method', 'must describe the nearest-rank method');
    for (const k of ['execution_mode', 'transport', 'aggregation_method', 'throughput_method', 'warmup_policy']) requireString(m, k, 'methodology', err);
    if (!isObj(m.load_generation) || !isNonEmptyString(m.load_generation.model) || !isNonEmptyString(m.load_generation.coordinated_omission)) {
      err('methodology.load_generation', 'model and coordinated_omission note required');
    }
  }

  if (!Array.isArray(doc.config_paths) || doc.config_paths.length === 0) err('config_paths', 'required non-empty array');

  if (!Array.isArray(doc.workloads) || doc.workloads.length === 0) err('workloads', 'required non-empty array');
  else {
    const seen = new Set();
    doc.workloads.forEach((w, i) => {
      const where = `workloads[${i}]${w?.workload_id ? `(${w.workload_id})` : ''}`;
      if (!isObj(w)) return err(where, 'must be an object');
      if (seen.has(w.workload_id)) err(where, 'duplicate workload_id');
      seen.add(w.workload_id);
      checkWorkload(w, where, baseDir, err);
    });
    const excluded = doc.workloads.filter((w) => w?.status === 'excluded').map((w) => w.workload_id).sort();
    const listed = Array.isArray(doc.excluded_workloads) ? [...doc.excluded_workloads].sort() : null;
    if (!listed || JSON.stringify(listed) !== JSON.stringify(excluded)) {
      err('excluded_workloads', `must list exactly the excluded workloads (${JSON.stringify(excluded)})`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Reads, parses and validates a results.json file. Parse failures (e.g. NaN tokens) are errors. */
export function validateFile(file, opts = {}) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return { ok: false, errors: [`${file}: not valid JSON (${e.message})`], warnings: [], doc: null };
  }
  return { ...validateResults(doc, { baseDir: path.dirname(path.resolve(file)), ...opts }), doc };
}

/** Newest results.json under a runs directory (run ids start with a UTC timestamp). */
export function findLatestRun(runsDir) {
  if (!existsSync(runsDir)) return null;
  const dirs = readdirSync(runsDir)
    .filter((d) => existsSync(path.join(runsDir, d, 'results.json')))
    .sort();
  return dirs.length ? path.join(runsDir, dirs[dirs.length - 1], 'results.json') : null;
}

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  let files = argv.filter((a) => !a.startsWith('--'));
  const known = new Set(['--allow-synthetic', '--allow-smoke', '--latest']);
  for (const f of flags) if (!known.has(f)) {
    console.error(`unknown flag ${f}`);
    return 64;
  }
  if (flags.has('--latest')) {
    const latest = findLatestRun(path.join(REPO_ROOT, 'benchmarks', 'results', 'runs'));
    if (!latest) {
      console.error('no runs found under benchmarks/results/runs');
      return 1;
    }
    files.push(latest);
  }
  if (files.length === 0) {
    console.error('usage: validate.mjs <results.json>... [--allow-synthetic] [--allow-smoke] | --latest');
    return 64;
  }
  const opts = { allowSynthetic: flags.has('--allow-synthetic'), allowSmoke: flags.has('--allow-smoke') };
  let failed = false;
  for (const f of files) {
    const { ok, errors, warnings } = validateFile(f, opts);
    for (const w of warnings) console.warn(`warning: ${f}: ${w}`);
    if (ok) console.log(`ok: ${f}`);
    else {
      failed = true;
      console.error(`INVALID: ${f} (${errors.length} error${errors.length === 1 ? '' : 's'})`);
      for (const e of errors) console.error(`  - ${e}`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
