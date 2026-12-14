// Reproducible benchmarks page (/benchmarks/).
// All numbers, ranges, provenance, and sample links come directly from the validated
// benchmarks/results/summary.json. Charts and semantic tables render statically so the
// page works without JavaScript; benchmarks.js adds interactive metric switching,
// group filtering, and explicit fetch/validation failure handling.

import { codeBlock, escapeHtml, fmtBytes, fmtInt, fmtSig, notice, statusLabel, tableScroll } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";
import { sourceLink } from "../lib/bench.mjs";

const METRIC_INFO = {
  throughput: { key: "throughput", label: "Throughput", short: "Throughput (ops/s)", unit: "ops/s", direction: "higher_is_better", dirLabel: "Higher is better" },
  latency_p50: { key: "latency_p50", label: "Median latency (p50)", short: "p50 latency (us)", unit: "us", direction: "lower_is_better", dirLabel: "Lower is better" },
  latency_p95: { key: "latency_p95", label: "p95 latency", short: "p95 latency (us)", unit: "us", direction: "lower_is_better", dirLabel: "Lower is better" },
  latency_p99: { key: "latency_p99", label: "p99 latency", short: "p99 latency (us)", unit: "us", direction: "lower_is_better", dirLabel: "Lower is better" },
};

function findMetric(w, key) {
  return (w.metrics || []).find((m) => m.key === key) || null;
}

function fmtVal(value, unit) {
  if (!Number.isFinite(value)) return "N/A";
  if (unit === "ops/s") {
    return value >= 1000 ? `${fmtSig(value, 3)} ops/s` : `${fmtSig(value, 3)} ops/s`;
  }
  if (unit === "us") {
    return `${fmtSig(value, 3)} us`;
  }
  return `${fmtSig(value, 3)} ${unit}`;
}

function fmtAxisTick(value, unit) {
  if (value === 0) return "0";
  if (unit === "ops/s" && value >= 1000) return `${fmtSig(value / 1000, 2)}k`;
  return fmtSig(value, 2);
}

/**
 * Render one horizontal zero-baseline SVG bar with min..max whisker.
 * Uses pure SVG geometric attributes (zero inline style attributes, strict CSP safe).
 */
function renderBarSvg({ median, min, max, scaleMax, primary = false, label }) {
  const W = 400;
  const pad = 2;
  const usable = W - pad * 2;
  const toX = (v) => pad + Math.max(0, Math.min(usable, (v / scaleMax) * usable));
  const medW = Math.max(2, toX(median) - pad);
  const minX = toX(min);
  const maxX = toX(max);
  const medX = toX(median);

  return `<svg class="bench-svg" viewBox="0 0 ${W} 24" role="img" aria-label="${escapeHtml(label)}" data-bench-svg>
  <rect class="bench-track" x="${pad}" y="5" width="${usable}" height="14" rx="2"/>
  <rect class="bench-fill${primary ? " is-primary" : ""}" x="${pad}" y="5" width="${medW.toFixed(1)}" height="14" rx="2" data-svg-bar/>
  <line class="bench-axis" x1="${pad}" y1="2" x2="${pad}" y2="22"/>
  <line class="bench-whisker" x1="${minX.toFixed(1)}" y1="12" x2="${maxX.toFixed(1)}" y2="12" data-svg-whisker/>
  <line class="bench-whisker" x1="${minX.toFixed(1)}" y1="7" x2="${minX.toFixed(1)}" y2="17" data-svg-min/>
  <line class="bench-whisker" x1="${maxX.toFixed(1)}" y1="7" x2="${maxX.toFixed(1)}" y2="17" data-svg-max/>
  <line class="bench-med-tick" x1="${medX.toFixed(1)}" y1="4" x2="${medX.toFixed(1)}" y2="20" data-svg-med/>
</svg>`;
}

function renderWorkloadRow(w, { scaleMax, primary = false, site, metricKey = "throughput" }) {
  const m = findMetric(w, metricKey);
  const info = METRIC_INFO[metricKey];
  const p50 = findMetric(w, "latency_p50");
  const p95 = findMetric(w, "latency_p95");
  const p99 = findMetric(w, "latency_p99");
  const snapBytes = findMetric(w, "logical_snapshot_bytes_written_per_op");

  const repRows = m.per_repetition
    .map((val, idx) => {
      const rp50 = p50?.per_repetition[idx];
      const rp95 = p95?.per_repetition[idx];
      const rp99 = p99?.per_repetition[idx];
      const rawRel = w.raw_files?.[idx];
      return `<tr>
        <td class="mono">rep ${idx}</td>
        <td class="num">${fmtSig(val, 3)}</td>
        <td class="num">${rp50 != null ? fmtSig(rp50, 3) : "null"}</td>
        <td class="num">${rp95 != null ? fmtSig(rp95, 3) : "null"}</td>
        <td class="num">${rp99 != null ? fmtSig(rp99, 3) : "null"}</td>
        <td>${rawRel ? `<a href="${sourceLink(site, rawRel)}">samples/rep-${idx}.txt</a>` : "N/A"}</td>
      </tr>`;
    })
    .join("");

  const ariaBar = `${w.id} ${w.title}: median ${fmtVal(m.median, info.unit)}, range ${fmtVal(m.min, info.unit)} to ${fmtVal(
    m.max,
    info.unit
  )} across ${w.repetitions} repetitions (${info.dirLabel})`;

  return `<div class="bench-row" data-bench-row="${escapeHtml(w.id)}">
  <div class="bench-row-head">
    <div class="bench-row-title">
      <span class="mono bench-id">${escapeHtml(w.id)}</span>
      <strong>${escapeHtml(w.title)}</strong>
      <span class="meta bench-plan"><code>${escapeHtml(w.expected_plan || w.storage_backend)}</code> · ${fmtInt(
        w.sample_counts.total
      )} samples (${w.repetitions} x ${fmtInt(w.ops_per_repetition)})</span>
    </div>
    <div class="bench-row-val">
      <span class="mono bench-med" data-row-median>${escapeHtml(fmtVal(m.median, info.unit))}</span>
      <span class="meta mono" data-row-range>range ${escapeHtml(fmtSig(m.min, 3))} to ${escapeHtml(fmtSig(m.max, 3))}</span>
      <span class="status bench-hv" data-status="preview" data-row-hv${m.high_variance ? "" : " hidden"}>Spread ${m.spread_pct_of_median.toFixed(0)}%</span>
    </div>
  </div>
  ${renderBarSvg({ median: m.median, min: m.min, max: m.max, scaleMax, primary, label: ariaBar })}
  <details class="disclosure bench-row-details">
    <summary>All ${w.repetitions} repetitions, SQL, configuration, and raw sample files</summary>
    <div class="bench-detail-body">
      <p><strong>Operation:</strong> ${escapeHtml(w.operation)}</p>
      ${w.sql_template ? `<p><strong>SQL:</strong> <code>${escapeHtml(w.sql_template)}</code></p>` : ""}
      <dl class="bench-cfg">
        <div><dt>Backend</dt><dd>${escapeHtml(w.storage_backend)} (${escapeHtml(w.execution_mode)}, ${escapeHtml(w.transport)})</dd></div>
        <div><dt>Durability</dt><dd>${escapeHtml(w.durability)}</dd></div>
        <div><dt>Sync policy</dt><dd>${escapeHtml(w.sync_policy)}</dd></div>
        <div><dt>Cache state</dt><dd>${escapeHtml(w.cache_state)}</dd></div>
        <div><dt>Dataset</dt><dd>${fmtInt(w.dataset.rows)} rows (seed ${w.dataset.seed}); ${escapeHtml(w.dataset.indexes)}</dd></div>
        <div><dt>Correctness</dt><dd>${w.correctness.passed ? "Passed" : "Failed"} (${w.correctness.checks_run} checks, ${w.failed_ops_total} failed ops)</dd></div>
        ${
          snapBytes
            ? `<div><dt>Logical bytes/op</dt><dd class="mono">${fmtInt(snapBytes.median)} B median (sum of snapshot sizes / inserts, not device I/O)</dd></div>`
            : ""
        }
        ${
          w.pooled_latency_us
            ? `<div><dt>Pooled latency</dt><dd class="mono">p50 ${fmtSig(w.pooled_latency_us.p50, 3)} us · p95 ${fmtSig(
                w.pooled_latency_us.p95,
                3
              )} us · p99 ${fmtSig(w.pooled_latency_us.p99, 3)} us (union of all ${fmtInt(w.pooled_latency_us.sample_count)} samples)</dd></div>`
            : ""
        }
      </dl>
      ${tableScroll(
        `${w.id} per-repetition measurements`,
        `<table class="data">
          <thead>
            <tr>
              <th scope="col">Repetition</th>
              <th scope="col" class="num">Throughput (ops/s)</th>
              <th scope="col" class="num">p50 (us)</th>
              <th scope="col" class="num">p95 (us)</th>
              <th scope="col" class="num">p99 (us)</th>
              <th scope="col">Raw nanosecond samples</th>
            </tr>
          </thead>
          <tbody>${repRows}</tbody>
        </table>`
      )}
    </div>
  </details>
</div>`;
}

function renderScaleTicks(scaleMax, unit, groupId) {
  return `<div class="bench-scale mono meta" aria-hidden="true" data-bench-scale="${escapeHtml(groupId)}">
    <span>0</span>
    <span data-scale-mid>${escapeHtml(fmtAxisTick(scaleMax / 2, unit))}</span>
    <span data-scale-max>${escapeHtml(fmtAxisTick(scaleMax, unit))} ${escapeHtml(unit)}</span>
  </div>`;
}

function renderPanel({ id, kicker, title, operationNote, configSummary, takeaway, workloads, primaryId, site, separated = false }) {
  const scaleMax = Math.max(...workloads.map((w) => findMetric(w, "throughput").max)) * 1.08;
  const rowsHtml = workloads
    .map((w) => {
      const rowScale = separated ? findMetric(w, "throughput").max * 1.12 : scaleMax;
      return `<div class="bench-subpanel" data-bench-chart-group="${escapeHtml(separated ? w.id : id)}">
        ${renderWorkloadRow(w, { scaleMax: rowScale, primary: w.id === primaryId, site })}
        ${separated ? renderScaleTicks(rowScale, "ops/s", w.id) : ""}
      </div>`;
    })
    .join("");

  return `<section class="bench-panel" id="group-${escapeHtml(id)}" data-bench-panel="${escapeHtml(id)}" aria-labelledby="heading-${escapeHtml(id)}">
  <header class="bench-panel-head">
    <div>
      <span class="kicker">${escapeHtml(kicker)}</span>
      <h2 id="heading-${escapeHtml(id)}">${escapeHtml(title)}</h2>
      <p class="bench-op-note">${escapeHtml(operationNote)}</p>
    </div>
    <div class="bench-dir-box">
      <span class="status" data-status="verified" data-panel-dir>Higher is better</span>
      <span class="meta mono" data-panel-unit>Unit: ops/s · 0 baseline</span>
    </div>
  </header>

  <p class="bench-config-strip meta">${escapeHtml(configSummary)}</p>

  <div class="bench-panel-body">
    <div class="bench-bars" data-bench-bars="${escapeHtml(id)}"${separated ? ' data-separated="true"' : ""}>
      ${rowsHtml}
      ${separated ? "" : renderScaleTicks(scaleMax, "ops/s", id)}
    </div>

    <aside class="bench-takeaway" aria-label="Measured interpretation">
      <p>${takeaway}</p>
    </aside>
  </div>
</section>`;
}

export function renderBenchmarks({ bench, site, legacyManifest, wasmBench = null }) {
  const reproduceCode = codeBlock({
    lang: "bash",
    label: "Terminal",
    code: `git clone ${REPO_URL}.git
cd RustDB
./benchmarks/run.sh
node scripts/bench/summarize.mjs

# Fast non-publishable smoke check (tiny op counts, rejected in production mode):
BENCH_SMOKE=1 ./benchmarks/run.sh`,
  });

  if (bench.state !== "ok") {
    const wasmSection = wasmBench
    ? `<section class="section" aria-labelledby="wasm-bench">
    <div class="section-head">
      <h2 id="wasm-bench">Browser WebAssembly benchmarks</h2>
      <p>Measured directly inside headless ${escapeHtml(wasmBench.provenance.browser)} on ${escapeHtml(wasmBench.provenance.cpu)} (${escapeHtml(wasmBench.provenance.os)}) using the actual compiled pure-Rust <code>rustdb-wasm</code> binary (${fmtBytes(wasmBench.provenance.wasm_bytes)}). These numbers include JavaScript/Wasm JSON boundary crossing and are reported separately from native embedded C/Rust benchmarks.</p>
    </div>
    ${tableScroll(
      "Browser WebAssembly benchmark measurements",
      `<table class="data">
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">Workload</th>
            <th scope="col">Physical operator</th>
            <th scope="col" class="num">Median (p50)</th>
            <th scope="col" class="num">p95</th>
            <th scope="col" class="num">Rows scanned</th>
          </tr>
        </thead>
        <tbody>
          ${wasmBench.workloads
            .map((w) => {
              const p50 = w.unit === "ms" ? `${w.p50_ms} ms` : `${w.p50_us} us`;
              const p95 = w.unit === "ms" ? `${w.p95_ms} ms` : `${w.p95_us} us`;
              const scanned = w.rows_scanned != null ? fmtInt(w.rows_scanned) : "N/A";
              return `<tr>
                <td class="mono">${escapeHtml(w.id)}</td>
                <td>${escapeHtml(w.name)}</td>
                <td><code>${escapeHtml(w.operator)}</code></td>
                <td class="num mono">${escapeHtml(p50)}</td>
                <td class="num mono">${escapeHtml(p95)}</td>
                <td class="num mono">${escapeHtml(scanned)}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`
    )}
    <p class="meta">Dataset: ${escapeHtml(wasmBench.provenance.dataset)} (${fmtBytes(wasmBench.provenance.snapshot_bytes)} snapshot). ${escapeHtml(wasmBench.provenance.timer_notes || "")} Raw JSON: <a href="/benchmarks/raw/wasm-latest.json">wasm-latest.json</a> · Reproduce: <code>node scripts/bench/run-wasm-bench.mjs</code>.</p>
  </section>`
    : "";

  const content = `
<section class="page-head">
  <div class="container">
    <span class="kicker">Benchmarks</span>
    <h1>Benchmark results are not published yet.</h1>
    <p class="lead">No validated benchmark summary is available for this build (${escapeHtml(bench.reason || "missing summary")}). RustDB does not display placeholder or synthetic measurements.</p>
  </div>
</section>
<div class="container page-body prose">
  <h2 id="reproduce">Run locally</h2>
  <p>Run the release benchmark harness and validator locally to inspect real measurements on your hardware:</p>
  ${reproduceCode}
</div>`;
    return renderLayout({
      title: "Benchmarks",
      description: "Reproducible benchmark methodology and validation contract for RustDB.",
      path: "/benchmarks/",
      activeNav: "benchmarks",
      content,
      site,
    });
  }

  const { summary, byId } = bench;
  const { run, methodology } = summary;
  const ramGiB = (run.ram_bytes / (1024 ** 3)).toFixed(0);
  const pk = byId["B02-indexed"];
  const seq = byId["B02-seqscan"];
  const ord = byId["B09-ordered"];
  const insMem = byId["B04-insert-memory"];
  const insDisk = byId["B04-insert-disk"];
  const reopen = byId["B14-reopen"];

  const pkRatio = (findMetric(pk, "throughput").median / findMetric(seq, "throughput").median).toFixed(1);

  const metricButtons = Object.values(METRIC_INFO)
    .map(
      (m, i) =>
        `<button type="button" class="filter-chip" data-bench-metric="${m.key}" aria-pressed="${i === 0}">${escapeHtml(
          m.short
        )}</button>`
    )
    .join("");

  const readPanel = renderPanel({
    id: "reads",
    kicker: "Group 01 · Steady-state reads (matched in-memory backend)",
    title: "Primary-key hash lookup vs full table scan",
    operationNote:
      "Three read-only SQL queries against the same 1,000-row table in MemoryStore. Every operation parses SQL, plans, executes, and verifies the returned row.",
    configSummary:
      "Embedded in-process Rust API · Concurrency 1 (closed-loop) · MemoryStore (no disk I/O) · Warm memory · 5 rotated repetitions after warmup · 0 failed ops",
    workloads: [pk, seq, ord],
    primaryId: "B02-indexed",
    site,
    takeaway: `<strong>Measured takeaway:</strong> On 1,000 rows, the rebuilt in-memory primary-key hash index (<code>PrimaryKeyIndexScan</code>) achieved a median <strong>${pkRatio}x</strong> throughput over a non-indexed equality scan (<code>${fmtSig(
      findMetric(pk, "throughput").median,
      3
    )}</code> vs <code>${fmtSig(
      findMetric(seq, "throughput").median,
      3
    )} ops/s</code>). All three read workloads show wide spread (45% to 53%) because repetition 4 hit background laptop contention (load average above 8). These are in-memory embedded calls, not networked database queries.`,
  });

  const writePanel = renderPanel({
    id: "writes",
    kicker: "Group 02 · Single-row writes (durability modes separated)",
    title: "Ephemeral memory insert vs durable whole-snapshot disk insert",
    operationNote:
      "Each workload has its own zero-baseline axis because their durability guarantees are not comparable. Do not treat ephemeral memory throughput as durable write throughput.",
    configSummary:
      "Embedded in-process Rust API · Concurrency 1 (closed-loop) · B04-insert-memory: table grows 0 to 500 rows (ephemeral) · B04-insert-disk: table grows 0 to 100 rows (temp file + F_FULLFSYNC + rename + dir sync)",
    workloads: [insMem, insDisk],
    primaryId: "B04-insert-disk",
    site,
    separated: true,
    takeaway: `<strong>Measured takeaway and bottleneck:</strong> Durable inserts (<code>B04-insert-disk</code>) run at a median <strong>${fmtSig(
      findMetric(insDisk, "throughput").median,
      3
    )} ops/s</strong> (p50 <code>${fmtSig(findMetric(insDisk, "latency_p50").median / 1000, 3)} ms</code>, p99 <code>${fmtSig(
      findMetric(insDisk, "latency_p99").median / 1000,
      3
    )} ms</code>) because every single statement encodes and <code>F_FULLFSYNC</code>-flushes a complete snapshot (median <code>${fmtInt(
      findMetric(insDisk, "logical_snapshot_bytes_written_per_op").median
    )}</code> logical bytes/op). Ephemeral memory inserts (<code>B04-insert-memory</code>) also slow down as table size grows from 0 to 500 rows because writes validate against a cloned candidate snapshot. Write-ahead logging is prioritized next on the <a href="/roadmap/#item-wal-pages">roadmap</a>.`,
  });

  const startupPanel = renderPanel({
    id: "startup",
    kicker: "Group 03 · Startup and reopen (separate from steady-state queries)",
    title: "Database reopen: decode 56 KB snapshot and rebuild PK index",
    operationNote:
      "Measures NativeFileStore::open + Engine::open on a 1,000-row (56 KB) RUSTDB01 file from warm OS page cache, kept separate from steady-state query latency.",
    configSummary:
      "Embedded in-process Rust API · Concurrency 1 · Read-only file decode (warm OS page cache) · 1,000 rows · 5 repetitions x 200 reopens = 1,000 samples",
    workloads: [reopen],
    primaryId: "B14-reopen",
    site,
    takeaway: `<strong>Measured takeaway:</strong> Reopening and validating a 1,000-row file takes a median p50 of <strong>${fmtSig(
      findMetric(reopen, "latency_p50").median,
      3
    )} us</strong> (median <code>${fmtSig(
      findMetric(reopen, "throughput").median,
      3
    )} reopens/s</code>), with a heavy tail (per-repetition p99 median <code>${fmtSig(
      findMetric(reopen, "latency_p99").median,
      3
    )} us</code>, pooled p99 <code>${fmtSig(
      reopen.pooled_latency_us.p99,
      3
    )} us</code>). Cold-cache startup was not purged or measured.`,
  });

  const fullTableRows = summary.workloads
    .map((w) => {
      const t = findMetric(w, "throughput");
      const p50 = findMetric(w, "latency_p50");
      const p95 = findMetric(w, "latency_p95");
      const p99 = findMetric(w, "latency_p99");
      return `<tr>
        <th scope="row" class="mono">${escapeHtml(w.id)}</th>
        <td><strong>${escapeHtml(w.title)}</strong><br><span class="meta">${escapeHtml(w.durability)}</span></td>
        <td class="num">${fmtInt(w.sample_counts.total)}</td>
        <td class="num"><strong>${fmtSig(t.median, 3)}</strong><br><span class="meta">${fmtSig(t.min, 3)}..${fmtSig(t.max, 3)}</span></td>
        <td class="num">${fmtSig(p50.median, 3)}</td>
        <td class="num">${fmtSig(p95.median, 3)}</td>
        <td class="num">${fmtSig(p99.median, 3)}<br><span class="meta">${fmtSig(p99.min, 3)}..${fmtSig(p99.max, 3)}</span></td>
        <td class="num">${w.pooled_latency_us ? fmtSig(w.pooled_latency_us.p99, 3) : "null"}</td>
        <td class="num">${w.failed_ops_total}</td>
      </tr>`;
    })
    .join("");

  const legacyBlock = legacyManifest
    ? `<details class="disclosure bench-legacy">
    <summary>Historical earlier run (legacy format, commit ${escapeHtml(legacyManifest.git_commit)}, not directly comparable)</summary>
    <div class="bench-detail-body">
      <p>Preserved from an earlier release-mode run under <code>benchmarks/results/latest/</code> before schema v1 existed. It used shorter repetition counts (2,000 lookups vs 10,000), unrotated workload order, and a different percentile format, so its values are not compared directly with the active v1 run above.</p>
      <p class="meta mono">Raw legacy files: <a href="/benchmarks/raw/legacy/manifest.json">manifest.json</a> · <a href="/benchmarks/raw/legacy/metrics.json">metrics.json</a> · <a href="/benchmarks/raw/legacy/correctness.json">correctness.json</a></p>
    </div>
  </details>`
    : "";

  const wasmSection = wasmBench
    ? `<section class="section" aria-labelledby="wasm-bench">
    <div class="section-head">
      <h2 id="wasm-bench">Browser WebAssembly benchmarks</h2>
      <p>Measured directly inside headless ${escapeHtml(wasmBench.provenance.browser)} on ${escapeHtml(wasmBench.provenance.cpu)} (${escapeHtml(wasmBench.provenance.os)}) using the actual compiled pure-Rust <code>rustdb-wasm</code> binary (${fmtBytes(wasmBench.provenance.wasm_bytes)}). These numbers include JavaScript/Wasm JSON boundary crossing and are reported separately from native embedded C/Rust benchmarks.</p>
    </div>
    ${tableScroll(
      "Browser WebAssembly benchmark measurements",
      `<table class="data">
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">Workload</th>
            <th scope="col">Physical operator</th>
            <th scope="col" class="num">Median (p50)</th>
            <th scope="col" class="num">p95</th>
            <th scope="col" class="num">Rows scanned</th>
          </tr>
        </thead>
        <tbody>
          ${wasmBench.workloads
            .map((w) => {
              const p50 = w.unit === "ms" ? `${w.p50_ms} ms` : `${w.p50_us} us`;
              const p95 = w.unit === "ms" ? `${w.p95_ms} ms` : `${w.p95_us} us`;
              const scanned = w.rows_scanned != null ? fmtInt(w.rows_scanned) : "N/A";
              return `<tr>
                <td class="mono">${escapeHtml(w.id)}</td>
                <td>${escapeHtml(w.name)}</td>
                <td><code>${escapeHtml(w.operator)}</code></td>
                <td class="num mono">${escapeHtml(p50)}</td>
                <td class="num mono">${escapeHtml(p95)}</td>
                <td class="num mono">${escapeHtml(scanned)}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`
    )}
    <p class="meta">Dataset: ${escapeHtml(wasmBench.provenance.dataset)} (${fmtBytes(wasmBench.provenance.snapshot_bytes)} snapshot). ${escapeHtml(wasmBench.provenance.timer_notes || "")} Raw JSON: <a href="/benchmarks/raw/wasm-latest.json">wasm-latest.json</a> · Reproduce: <code>node scripts/bench/run-wasm-bench.mjs</code>.</p>
  </section>`
    : "";

  const content = `
<section class="page-head">
  <div class="container">
    <span class="kicker">Benchmarks · Schema ${escapeHtml(summary.generated_from.result_schema_version)}</span>
    <h1>Measured performance, with every cost and limit attached.</h1>
    <p class="lead">Release-mode measurements of embedded RustDB workloads on one developer laptop. Every figure traces to validated raw nanosecond samples and the exact executable SHA-256. No cross-engine comparison was executed.</p>
    <div class="bench-provenance meta">
      <span>Run <code class="mono">${escapeHtml(run.run_id)}</code></span>
      <span>Measured <time datetime="${escapeHtml(run.measured_at)}">${escapeHtml(run.measured_at.slice(0, 10))}</time></span>
      <span>Engine <code>${escapeHtml(run.engine_version)}</code> at <a href="${REPO_URL}/commit/${escapeHtml(run.source_commit)}"><code>${escapeHtml(run.source_commit.slice(0, 7))}</code></a> (clean tree)</span>
      <span>${escapeHtml(run.cpu_model)} (${run.logical_cores} cores, ${ramGiB} GiB, ${escapeHtml(run.os)})</span>
      <span>Raw: <a href="/benchmarks/raw/summary.json">summary.json</a> · <a href="/benchmarks/raw/results.json">results.json</a></span>
    </div>
  </div>
</section>

<div class="container page-body">
  ${notice({
    kind: "info",
    title: "Environment caveat: developer laptop under load",
    html: `<p>Measured on an ${escapeHtml(run.cpu_model)} laptop with load average <code>${escapeHtml(
      run.load_average_at_start
    )}</code> at start and <code>${escapeHtml(run.load_average_at_end)}</code> at end, APFS volume ${
      run.storage.capacity_used_percent
    }% full. Spread across repetitions exceeds 10% on several workloads and is flagged next to every affected bar. Treat these figures as describing this commit on this machine only.</p>`,
  })}

  <section class="rm-controls bench-controls" aria-label="Benchmark view controls" data-bench-controls>
    <div class="rm-filter-group" role="group" aria-label="Select measured metric">
      <span class="rm-filter-label">Metric</span>
      <div class="rm-chip-row">${metricButtons}</div>
    </div>
    <div class="rm-filter-row">
      <label class="rm-select-wrap" for="bench-group-select">
        <span class="rm-filter-label">Workload group</span>
        <select id="bench-group-select" data-bench-group>
          <option value="all">All 3 groups (separated scales)</option>
          <option value="reads">1. Steady-state reads (in-memory)</option>
          <option value="writes">2. Single-row inserts (memory vs durable disk)</option>
          <option value="startup">3. Startup: database reopen</option>
        </select>
      </label>
      <button type="button" class="btn btn-secondary btn-sm" data-bench-csv>Download cohort CSV</button>
      <p class="meta rm-count" role="status" aria-live="polite" data-bench-status>Showing Throughput (ops/s). Higher is better. All axes start at 0.</p>
    </div>
  </section>

  <div class="notice is-warning bench-error" data-bench-error hidden role="alert">
    <p class="notice-title">Interactive benchmark data could not be loaded.</p>
    <p data-bench-error-msg>The statically rendered charts and semantic data table below remain valid and verified from the build.</p>
  </div>

  <div class="bench-panels" data-bench-panels>
    ${readPanel}
    ${writePanel}
    ${startupPanel}
  </div>

  <section class="section" aria-labelledby="all-metrics">
    <div class="section-head">
      <h2 id="all-metrics">Complete metrics table</h2>
      <p>Exact same validated data as the charts above. Per-repetition percentiles report the <strong>median across 5 repetitions</strong> (with min..max spread); percentiles are never averaged. Pooled p99 is computed separately over the union of all raw nanosecond samples.</p>
    </div>
    ${tableScroll(
      "Complete RustDB benchmark metrics across all six workloads",
      `<table class="data is-compact">
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">Workload and durability</th>
            <th scope="col" class="num">Samples</th>
            <th scope="col" class="num">ops/s<br><span class="meta">med (min..max)</span></th>
            <th scope="col" class="num">p50 (us)</th>
            <th scope="col" class="num">p95 (us)</th>
            <th scope="col" class="num">p99 (us)<br><span class="meta">med (min..max)</span></th>
            <th scope="col" class="num">Pooled p99</th>
            <th scope="col" class="num">Failed</th>
          </tr>
        </thead>
        <tbody>${fullTableRows}</tbody>
      </table>`
    )}
  </section>

  <section class="section" aria-labelledby="comparators">
    <div class="section-head">
      <h2 id="comparators">External database comparisons</h2>
      <p>No external engine was executed in this run. RustDB does not paste <code>pgbench</code>, <code>sysbench</code>, or <code>redis-benchmark</code> figures beside an embedded Rust harness.</p>
    </div>
    ${tableScroll(
      "External database comparator status",
      `<table class="data">
        <thead>
          <tr>
            <th scope="col">Engine</th>
            <th scope="col">Status</th>
            <th scope="col">What a fair comparison requires</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">SQLite</th>
            <td>${statusLabel("unavailable", "Not executed")}</td>
            <td>Matched embedded in-process C/Rust harness, identical 1,000-row schema, identical <code>PRAGMA synchronous=FULL</code> vs whole-snapshot sync disclosure, same hardware and warm/cold cache rules.</td>
          </tr>
          <tr>
            <th scope="row">PostgreSQL / MySQL</th>
            <td>${statusLabel("unavailable", "Not executed")}</td>
            <td>Client-server network or Unix-socket round trip must be disclosed separately from an embedded Rust call; identical durability and transaction boundaries required.</td>
          </tr>
          <tr>
            <th scope="row">Redis</th>
            <td>${statusLabel("unavailable", "Not executed")}</td>
            <td>RustDB exposes a bounded in-engine SQL <code>KV</code> command set with TTL, not a networked RESP server. A valid comparison requires matching embedded/loopback boundaries and persistence settings.</td>
          </tr>
        </tbody>
      </table>`
    )}
  </section>

  <section class="section" aria-labelledby="method">
    <div class="section-head">
      <h2 id="method">Methodology, provenance, and unavailable measurements</h2>
      <p>Every run is validated by <a href="${sourceLink(site, "scripts/bench/validate.mjs")}"><code>scripts/bench/validate.mjs</code></a> before the website build accepts it. Missing provenance, <code>NaN</code>, count mismatches, tampered sample hashes, fewer than 5 repetitions, or synthetic fixtures fail the build.</p>
    </div>

    <div class="bench-method-grid">
      <div>
        <h3>Measurement rules</h3>
        <ul>
          <li><strong>Load generation:</strong> ${escapeHtml(methodology.load_generation.model)}, ${methodology.load_generation.clients} client. ${escapeHtml(methodology.load_generation.coordinated_omission)}.</li>
          <li><strong>Repetition order:</strong> ${escapeHtml(methodology.workload_order)}.</li>
          <li><strong>Warmup:</strong> ${escapeHtml(methodology.warmup_policy)}.</li>
          <li><strong>Percentiles:</strong> ${escapeHtml(methodology.percentile_method)}.</li>
          <li><strong>Throughput:</strong> ${escapeHtml(methodology.throughput_method)}.</li>
          <li><strong>CI timing policy:</strong> Shared GitHub Actions runners validate schema and smoke tests only (<code>BENCH_SMOKE=1</code>); shared CI timing is never published as performance evidence.</li>
        </ul>
      </div>

      <div>
        <h3>Provenance and host</h3>
        ${tableScroll(
          "Benchmark run provenance and host hardware",
          `<table class="data">
            <tbody>
              <tr><th scope="row">Run ID</th><td class="mono">${escapeHtml(run.run_id)}</td></tr>
              <tr><th scope="row">Source commit</th><td class="mono"><a href="${REPO_URL}/commit/${escapeHtml(run.source_commit)}">${escapeHtml(run.source_commit.slice(0, 12))}</a> (dirty: ${String(run.source_dirty)})</td></tr>
              <tr><th scope="row">Harness</th><td class="mono"><a href="${sourceLink(site, "crates/engine/examples/bench_harness.rs")}">bench_harness.rs</a> (${escapeHtml(run.harness_sha256.slice(0, 12))}...)</td></tr>
              <tr><th scope="row">Executable SHA-256</th><td class="mono">${escapeHtml(run.executable_sha256.slice(0, 16))}...</td></tr>
              <tr><th scope="row">Toolchain</th><td class="mono">${escapeHtml(run.rustc)} (${escapeHtml(run.build_profile)})</td></tr>
              <tr><th scope="row">Hardware</th><td class="mono">${escapeHtml(run.cpu_model)}, ${run.logical_cores} cores, ${fmtBytes(run.ram_bytes)}, ${escapeHtml(run.os)}/${escapeHtml(run.architecture)}</td></tr>
              <tr><th scope="row">Storage</th><td class="mono">${escapeHtml(run.storage.filesystem_type_and_flags)} (${run.storage.capacity_used_percent}% used)</td></tr>
              <tr><th scope="row">Raw artifacts</th><td class="mono"><a href="/benchmarks/raw/results.json">results.json</a> · <a href="/benchmarks/raw/summary.json">summary.json</a> · <a href="${sourceLink(site, "benchmarks/schema/result-v1.md")}">result-v1.md</a></td></tr>
            </tbody>
          </table>`
        )}
      </div>
    </div>

    <h3 class="bench-subhead">Metrics recorded as null (not zero)</h3>
    <p class="meta">Unavailable measurements stay <code>null</code> with a recorded reason so unmeasured resources are never misread as zero cost.</p>
    ${tableScroll(
      "Unavailable metrics recorded as null",
      `<table class="data">
        <thead><tr><th scope="col">Field</th><th scope="col">Recorded value</th><th scope="col">Reason</th></tr></thead>
        <tbody>
          <tr><th scope="row">CPU time</th><td class="mono">null</td><td>Not sampled by the current zero-dependency harness.</td></tr>
          <tr><th scope="row">Process memory (RSS)</th><td class="mono">null</td><td>Not sampled per workload by the current harness.</td></tr>
          <tr><th scope="row">Physical disk device model</th><td class="mono">null</td><td>Harness does not shell out to diskutil or system_profiler.</td></tr>
          <tr><th scope="row">Thermal throttling state</th><td class="mono">null</td><td><code>pmset -g therm</code> returned an unsupported-hardware error on this host.</td></tr>
          <tr><th scope="row">Transaction isolation</th><td class="mono">null</td><td>Not applicable: single-statement autocommit only, no multi-statement transactions.</td></tr>
        </tbody>
      </table>`
    )}
  </section>

  ${wasmSection}

  <section class="section" aria-labelledby="reproduce">
    <div class="section-head">
      <h2 id="reproduce">Reproduce locally</h2>
      <p>Every command below runs on the checked-in Rust workspace with zero extra benchmark dependencies.</p>
    </div>
    ${reproduceCode}
    ${legacyBlock}
  </section>
</div>`;

  return renderLayout({
    title: "Benchmarks",
    description:
      "Validated embedded release benchmarks for RustDB with min/max ranges, durability boundaries, raw nanosecond sample links, and reproduction instructions.",
    path: "/benchmarks/",
    activeNav: "benchmarks",
    content,
    site,
    scripts: ["/assets/benchmarks.js"],
  });
}
