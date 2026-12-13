// Tests for the benchmark result validator and summary builder. Run: node --test scripts/bench/
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { buildSummary } from './summarize.mjs';
import { REPO_ROOT, nearestRank, validateFile, validateResults } from './validate.mjs';

const FIXTURE_DIR = path.join(REPO_ROOT, 'benchmarks', 'fixtures', 'synthetic-minimal');
const FIXTURE = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'results.json'), 'utf8'));
const fresh = () => structuredClone(FIXTURE);
const permissive = { baseDir: FIXTURE_DIR, allowSynthetic: true };

/** Asserts the mutated document is rejected with an error matching `pattern`. */
function rejects(mutate, pattern, opts = permissive) {
  const doc = fresh();
  mutate(doc);
  const { ok, errors } = validateResults(doc, opts);
  assert.equal(ok, false, `expected rejection matching ${pattern}`);
  assert.ok(errors.some((e) => pattern.test(e)), `no error matched ${pattern}:\n${errors.join('\n')}`);
}

const rep0 = (d) => d.workloads[0].repetitions[0];

describe('fixture', () => {
  test('is marked synthetic', () => {
    assert.equal(FIXTURE.synthetic, true);
  });

  test('passes only when synthetic data is explicitly allowed', () => {
    const res = validateResults(fresh(), permissive);
    assert.deepEqual(res.errors, []);
    assert.equal(res.ok, true);
  });

  test('is refused in production mode', () => {
    const { ok, errors } = validateResults(fresh(), { baseDir: FIXTURE_DIR });
    assert.equal(ok, false);
    assert.ok(errors.some((e) => /synthetic/.test(e)));
  });

  test('is refused by the file-level validator in production mode', () => {
    const { ok } = validateFile(path.join(FIXTURE_DIR, 'results.json'));
    assert.equal(ok, false);
  });
});

describe('provenance', () => {
  test('missing source_commit', () => rejects((d) => delete d.provenance.source_commit, /source_commit/));
  test('short source_commit', () => rejects((d) => (d.provenance.source_commit = 'abc123'), /source_commit/));
  test('missing executable digest', () => rejects((d) => delete d.provenance.executable_digest, /executable_digest/));
  test('missing harness_commit', () => rejects((d) => delete d.provenance.harness_commit, /harness_commit/));
  test('debug build', () => rejects((d) => (d.provenance.build_profile = 'debug'), /build_profile/));
  test('dirty engine sources', () => rejects((d) => (d.provenance.engine_build_inputs_dirty = true), /engine_build_inputs_dirty/));
  test('missing environment cpu', () => rejects((d) => delete d.environment.cpu_model, /cpu_model/));
  test('bad timestamp', () => rejects((d) => (d.measured_at = 'yesterday'), /measured_at/));
  test('wrong schema version', () => rejects((d) => (d.schema_version = 'v0'), /schema_version/));
});

describe('numbers and units', () => {
  test('NaN throughput', () => rejects((d) => (rep0(d).throughput_ops_per_second = Number.NaN), /non-finite/));
  test('Infinity latency', () => rejects((d) => (rep0(d).latency_us.p99 = Number.POSITIVE_INFINITY), /non-finite/));
  test('NaN token in a file is a parse error', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rustdb-bench-test-'));
    try {
      const file = path.join(dir, 'results.json');
      writeFileSync(file, readFileSync(path.join(FIXTURE_DIR, 'results.json'), 'utf8').replace('"throughput_ops_per_second": 4000', '"throughput_ops_per_second": NaN'));
      const { ok, errors } = validateFile(file, { allowSynthetic: true });
      assert.equal(ok, false);
      assert.match(errors[0], /not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('negative failed_ops', () => rejects((d) => (rep0(d).failed_ops = -1), /failed_ops.*non-negative/));
  test('counts that do not add up', () => rejects((d) => (rep0(d).failed_ops = 1), /!= attempted/));
  test('throughput inconsistent with successful/wall', () => rejects((d) => (rep0(d).throughput_ops_per_second = 4400), /successful_ops \/ wall_seconds/));
  test('wall_seconds inconsistent with wall_ns', () => rejects((d) => (rep0(d).wall_seconds = 0.002), /inconsistent with wall_ns/));
  test('throughput reported with zero successes', () =>
    rejects((d) => {
      Object.assign(rep0(d), { successful_ops: 0, failed_ops: 4 });
    }, /throughput_ops_per_second.*null/));
  test('wrong latency unit', () => rejects((d) => (d.workloads[0].units.latency = 'milliseconds'), /units\.latency/));
  test('missing units', () => rejects((d) => delete d.workloads[0].units, /units/));
  test('wrong raw sample unit', () => rejects((d) => (rep0(d).raw_samples.unit = 'microseconds'), /raw_samples\.unit/));
  test('latency not matching raw samples', () => rejects((d) => (rep0(d).latency_us.p50 = 2.5), /recomputed from raw samples/));
  test('aggregate median not matching repetitions', () => rejects((d) => (d.workloads[0].aggregate.latency_p99_us.median = 3), /latency_p99_us\.median/));
  test('percentiles out of order', () => rejects((d) => (rep0(d).latency_us.p95 = 1.5), /min <= p50 <= p95/));
});

describe('unavailable values', () => {
  test('zero used where null + reason is required', () => rejects((d) => (rep0(d).resources.cpu_time_seconds = 0), /zero used for an unavailable value/));
  test('placeholder string alongside a reason', () => rejects((d) => (d.environment.storage.device_model = 'n/a'), /alongside a null reason/));
  test('null without a reason', () => rejects((d) => delete d.workloads[0].isolation_null_reason, /isolation.*null without/));
  test('null hidden in an array', () => rejects((d) => d.environment.environment_notes.push(null), /null inside an array/));
});

describe('raw artifacts', () => {
  test('missing file', () => rejects((d) => (rep0(d).raw_samples.path = 'samples/SYNTH-01/nope.txt'), /raw artifact not found/));
  test('path traversal', () => rejects((d) => (rep0(d).raw_samples.path = '../synthetic-minimal/results.json'), /relative path inside/));
  test('digest mismatch', () => rejects((d) => (rep0(d).raw_samples.sha256 = 'f'.repeat(64)), /sha256.*mismatch/));
  test('declared count mismatch', () => rejects((d) => (rep0(d).raw_samples.count = 5), /declares 5 samples/));
  test('baseDir is required to verify artifacts', () => rejects(() => {}, /baseDir not provided/, { allowSynthetic: true }));
});

describe('publication rules', () => {
  test('fewer than 5 repetitions', () =>
    rejects((d) => {
      const w = d.workloads[0];
      w.repetitions = w.repetitions.slice(0, 4);
      w.aggregate.repetitions = 4;
      for (const k of ['throughput_ops_per_second', 'latency_p50_us', 'latency_p95_us', 'latency_p99_us']) w.aggregate[k].n = 4;
      w.aggregate.pooled_latency_us.sample_count = 16;
    }, /at least 5 repetitions/));
  test('duplicate repetition index', () => rejects((d) => (d.workloads[0].repetitions[1].repetition_index = 0), /repetition_index/));
  test('included despite failed correctness check', () =>
    rejects((d) => {
      d.workloads[0].correctness.checks[0].passed = false;
    }, /correctness/));
  test('excluded workload still carrying numbers', () =>
    rejects((d) => {
      d.workloads[0].status = 'excluded';
      d.workloads[0].exclusion_reason = 'test';
      d.excluded_workloads = ['SYNTH-01'];
    }, /aggregate.*excluded/));
  test('excluded list out of sync', () => rejects((d) => (d.excluded_workloads = ['SYNTH-01']), /excluded_workloads/));
  test('smoke runs are refused in production', () => rejects((d) => (d.smoke = true), /smoke/));
  test('smoke runs pass when explicitly allowed', () => {
    const d = fresh();
    d.smoke = true;
    assert.equal(validateResults(d, { ...permissive, allowSmoke: true }).ok, true);
  });
  test('a properly excluded workload validates', () => {
    const d = fresh();
    const w = d.workloads[0];
    w.status = 'excluded';
    w.exclusion_reason = 'correctness check failed';
    w.correctness.passed = false;
    w.correctness.checks[0].passed = false;
    w.aggregate = null;
    w.aggregate_null_reason = 'workload excluded';
    d.excluded_workloads = ['SYNTH-01'];
    const res = validateResults(d, permissive);
    assert.deepEqual(res.errors, []);
  });
});

describe('helpers and summary', () => {
  test('nearest-rank percentile', () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    assert.equal(nearestRank(v, 50), 5);
    assert.equal(nearestRank(v, 95), 10);
    assert.equal(nearestRank(v, 99), 10);
    assert.equal(nearestRank([7], 99), 7);
  });

  test('summary carries directions, units, per-repetition values and raw links', () => {
    const s = buildSummary(fresh(), { resultsRelPath: 'benchmarks/fixtures/synthetic-minimal/results.json', resultsSha256: '0'.repeat(64) });
    const w = s.workloads[0];
    const tput = w.metrics.find((m) => m.key === 'throughput');
    const p99 = w.metrics.find((m) => m.key === 'latency_p99');
    assert.equal(tput.direction, 'higher_is_better');
    assert.equal(tput.unit, 'operations_per_second');
    assert.equal(p99.direction, 'lower_is_better');
    assert.equal(p99.unit, 'microseconds');
    assert.deepEqual(tput.per_repetition, [4000, 4000, 4000, 4000, 4000]);
    assert.equal(tput.median, 4000);
    assert.equal(w.raw_files[0], 'benchmarks/fixtures/synthetic-minimal/samples/SYNTH-01/rep-0.txt');
    assert.deepEqual(s.comparisons.external_engines, []);
  });
});

// Every committed real run must validate in production mode.
const RUNS_DIR = path.join(REPO_ROOT, 'benchmarks', 'results', 'runs');
describe('committed runs', () => {
  const runs = existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).filter((d) => existsSync(path.join(RUNS_DIR, d, 'results.json'))) : [];
  for (const run of runs) {
    test(`${run} validates in production mode`, () => {
      const { ok, errors } = validateFile(path.join(RUNS_DIR, run, 'results.json'));
      assert.deepEqual(errors, []);
      assert.equal(ok, true);
    });
  }
  test('summary.json, if present, points at a validated run', () => {
    const file = path.join(REPO_ROOT, 'benchmarks', 'results', 'summary.json');
    if (!existsSync(file)) return;
    const s = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(s.schema_version, 'rustdb-bench-summary/v1');
    const { ok, errors } = validateFile(path.join(REPO_ROOT, s.generated_from.results_path));
    assert.deepEqual(errors, []);
    assert.equal(ok, true);
  });
});

// Keep the temp-copy helper honest: a copied fixture with a broken sample file is rejected.
describe('copied fixture', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rustdb-bench-copy-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  test('corrupted sample file is detected', () => {
    cpSync(FIXTURE_DIR, dir, { recursive: true });
    writeFileSync(path.join(dir, 'samples', 'SYNTH-01', 'rep-2.txt'), '1000\n2000\nabc\n4000\n');
    const { ok, errors } = validateFile(path.join(dir, 'results.json'), { allowSynthetic: true });
    assert.equal(ok, false);
    assert.ok(errors.some((e) => /rep-2|repetitions\[2\]/.test(e)));
  });
});
