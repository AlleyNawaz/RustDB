// Home page: what RustDB is, what it does today, and the shortest real path to a result.

import { escapeHtml, fmtSig, codeBlock } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";
import { step, commandBlock, outputBlock, RECORDING } from "../lib/examples.mjs";
import { sourceLink } from "../lib/bench.mjs";

function demoPanel() {
  const tabs = [
    { id: "query", label: "Query", illustration: "Filter matching rows", s: step("first-session", "select-done") },
    { id: "plan", label: "Plan", illustration: "Follow a primary-key lookup", s: step("first-session", "explain") },
    { id: "error", label: "Constraint", illustration: "Reject a duplicate key", s: step("first-session", "duplicate") },
  ];
  return `<div class="demo" data-demo>
  <div class="demo-head">
    <div class="demo-tabs" role="tablist" aria-label="Recorded examples">
      ${tabs
        .map(
          (t, i) =>
            `<button type="button" role="tab" id="demo-tab-${t.id}" data-mode="${t.id}" data-illustration="${t.illustration}" aria-controls="demo-panel-${t.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${t.label}</button>`
        )
        .join("")}
    </div>
  </div>
  <div class="query-scene" data-query-scene data-mode="query" data-renderer="static">
    <div class="query-scene-static" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
    <canvas aria-hidden="true"></canvas>
    <button type="button" class="query-scene-pause" data-scene-pause hidden>Pause motion</button>
    <p class="query-scene-caption"><span>SQL illustration</span><strong data-scene-caption>${tabs[0].illustration}</strong></p>
  </div>
  ${tabs
    .map(
      (t, i) => `<div class="demo-panel" role="tabpanel" id="demo-panel-${t.id}" aria-labelledby="demo-tab-${t.id}"${i === 0 ? "" : " data-demo-hidden"}>
    ${commandBlock([t.s], { label: "Terminal" })}
    ${outputBlock(t.s)}
  </div>`
    )
    .join("")}
  <p class="demo-caption">CLI output recorded with <code>${escapeHtml(RECORDING.version.replace(/ \(.*/, ""))}</code> at commit <code>${escapeHtml(
    RECORDING.commit.slice(0, 7)
  )}</code>.</p>
</div>`;
}

function performanceSection(bench, site) {
  if (bench.state !== "ok") {
    return `<p>Benchmark results are being validated. <a href="/benchmarks/#method">Read the method</a>.</p>`;
  }
  const pk = bench.metric("B02-indexed", "throughput");
  const scan = bench.metric("B02-seqscan", "throughput");
  const disk = bench.metric("B04-insert-disk", "throughput");
  const diskP50 = bench.metric("B04-insert-disk", "latency_p50");
  const run = bench.summary.run;
  return `<div class="perf-grid">
    <div class="perf-figure">
      <p class="perf-label">Durable single-row insert</p>
      <p class="perf-value"><span class="mono">${fmtSig(disk.median)}</span> inserts/s</p>
      <p class="meta">Median of ${disk.per_repetition.length} runs, range ${fmtSig(disk.min)} to ${fmtSig(disk.max)}. Median latency ${fmtSig(
        diskP50.median / 1000
      )} ms. Higher is better.</p>
    </div>
    <div class="perf-copy">
      <p>Every write rewrites the whole database file, syncs it to disk, and renames it into place before returning. That keeps a committed write safe across a process restart and simple to reason about, and it makes writes slow. A primary-key lookup on the same machine runs at about ${fmtSig(
        pk.median
      )} per second in memory, versus ${fmtSig(scan.median)} for a full scan of 1,000 rows.</p>
      <p class="meta">Measured on ${escapeHtml(run.cpu_model)}, ${escapeHtml(run.os)}, release build at <a href="${sourceLink(
        site,
        bench.resultsRel
      )}"><code>${escapeHtml(run.source_commit.slice(0, 7))}</code></a>. One developer laptop, not a controlled lab. No other database was measured, so these numbers are not a comparison.</p>
      <p><a class="text-link" href="/benchmarks/">See all six workloads and raw samples</a></p>
    </div>
  </div>`;
}

export function renderHome({ site, bench, hasSignedRelease }) {
  const content = `
<section class="hero">
  <div class="container hero-grid">
    <div class="hero-copy">
      <p class="hero-status"><span class="status" data-status="preview">Developer preview</span><span>Engine ${escapeHtml(
        site.engineVersion
      )}${site.engineReleased ? "" : " unreleased"} · <a href="/changelog/">Changelog</a></span></p>
      <h1>A single-file SQL database, written in Rust.</h1>
      <p class="hero-lead">Create typed tables, query them with a focused SQL subset, and store everything in one <code>.rdb</code> file. Use RustDB from the CLI, Studio, Rust, or your browser.</p>
      <div class="btn-row">
        <a class="btn btn-primary" href="${hasSignedRelease ? "/downloads/" : ROUTES.install}">Install RustDB</a>
        <a class="btn btn-secondary" href="${ROUTES.quickstart}">Run your first query</a>
      </div>
      <p class="hero-note">${hasSignedRelease ? "Install on macOS or build with Cargo." : "Build from source with Cargo."} Or <a href="/playground/">try the browser playground</a>.</p>
    </div>
    <div class="hero-demo">
      ${demoPanel()}
    </div>
  </div>
</section>

<section class="section" aria-labelledby="today" data-enter>
  <div class="container split">
    <div class="split-head">
      <h2 id="today">What RustDB does today</h2>
      <p>Each SQL statement is parsed, validated against the table definitions, and executed against the copy of the database held in memory. A write is applied to a scratch copy, checked, and only then saved as a complete new file; if saving fails, nothing changes.</p>
      <p><a class="text-link" href="${ROUTES.compatibility}">Read supported SQL and limits</a></p>
    </div>
    <div class="scope">
      <div class="scope-col">
        <h3>${'<span class="status" data-status="supported">Supported</span>'}</h3>
        <ul>
          <li><code>CREATE TABLE</code> with <code>INTEGER</code>, <code>TEXT</code>, <code>BOOLEAN</code>, one-column <code>PRIMARY KEY</code>, <code>NOT NULL</code></li>
          <li><code>INSERT</code>, one row per statement</li>
          <li><code>SELECT</code> from one table with <code>WHERE</code> (<code>AND</code>, <code>OR</code>, <code>NOT</code>, <code>IS NULL</code>), <code>ORDER BY</code>, <code>LIMIT</code>, <code>OFFSET</code></li>
          <li><code>UPDATE</code> and <code>DELETE</code>, with a required <code>WHERE</code></li>
          <li><code>EXPLAIN</code>, primary-key index lookups, backup and validated restore</li>
        </ul>
      </div>
      <div class="scope-col">
        <h3>${'<span class="status" data-status="unsupported">Not yet</span>'}</h3>
        <ul>
          <li><code>JOIN</code>, <code>GROUP BY</code>, <code>COUNT</code> and other aggregates, <code>LIKE</code></li>
          <li><code>ALTER</code>, <code>DROP</code>, <code>FOREIGN KEY</code>, <code>UNIQUE</code></li>
          <li>Multi-statement transactions and a write-ahead log</li>
          <li>Network access: the Studio server listens on <code>127.0.0.1</code> only</li>
          <li>Tables larger than 10,000 rows</li>
        </ul>
      </div>
    </div>
  </div>
</section>

<section class="section" aria-labelledby="path" data-enter>
  <div class="container">
    <div class="section-head">
      <h2 id="path">From install to result</h2>
      <p>The abridged path on macOS or Linux with a Rust toolchain. The <a href="${ROUTES.quickstart}">quickstart</a> covers each step, expected output, and what to do if it fails.</p>
    </div>
    <ol class="steps">
      <li>
        <h3>Build the CLI</h3>
        <p>Takes a minute or two on first build. Requires Rust 1.85 or newer.</p>
        ${codeBlock({
          lang: "bash",
          label: "Terminal",
          code: `git clone ${REPO_URL}.git\ncd RustDB\ncargo build --release -p rustdb-cli --locked`,
        })}
      </li>
      <li>
        <h3>Put it on your PATH for this shell</h3>
        <p>Only affects the current terminal window. Nothing in your shell configuration changes.</p>
        ${codeBlock({ lang: "bash", label: "Terminal", code: `export PATH="$PWD/target/release:$PATH"\nrustdb-cli --version` })}
      </li>
      <li>
        <h3>Create a file and query it</h3>
        <p>Each command opens the file, runs one statement, and saves before exiting.</p>
        ${commandBlock([
          step("first-session", "create"),
          step("first-session", "create-table"),
          step("first-session", "insert-1"),
          step("first-session", "select-all"),
        ])}
      </li>
    </ol>
  </div>
</section>

<section class="section" aria-labelledby="file" data-enter>
  <div class="container split">
    <div class="split-head">
      <h2 id="file">One file you can inspect</h2>
      <p>A RustDB database is a single file with a 20-byte header followed by the encoded tables. <code>rustdb-cli inspect</code> prints the header exactly as stored. The format is documented byte by byte, so you can check what the engine wrote.</p>
      <p><a class="text-link" href="${ROUTES.fileFormat}">Read the file format</a> or <a class="text-link" href="${ROUTES.durability}">what "saved" guarantees</a></p>
    </div>
    <div>
      ${header20()}
    </div>
  </div>
</section>

<section class="section" aria-labelledby="perf" data-enter>
  <div class="container">
    <div class="section-head">
      <h2 id="perf">Performance, with its cost stated</h2>
    </div>
    ${performanceSection(bench, site)}
  </div>
</section>

<section class="section" aria-labelledby="next" data-enter>
  <div class="container">
    <div class="section-head">
      <h2 id="next">Choose your next step</h2>
    </div>
    <ul class="next-list">
      <li><a href="${ROUTES.install}">Install RustDB</a><span>Build from source today, or read about the unsigned macOS preview app.</span></li>
      <li><a href="${ROUTES.compatibility}">Read supported SQL</a><span>Every accepted statement, the rejected ones, and the hard limits.</span></li>
      <li><a href="/roadmap/">See what is planned</a><span>Work in progress and next, each linked to its evidence.</span></li>
      <li><a href="/changelog/">Inspect changes by version</a><span>What landed, and what has not been released.</span></li>
      <li><a href="${REPO_URL}/blob/main/CONTRIBUTING.md">Contribute</a><span>Build, test, and send a change.</span></li>
    </ul>
  </div>
</section>`;

  return renderLayout({
    title: "",
    description:
      "RustDB is a developer-preview relational database engine written in Rust. It stores tables in one .rdb file and runs a small, documented SQL subset from the CLI, a local Studio, Rust code, or the browser.",
    path: "/",
    content,
    site,
    scripts: ["/assets/home.js"],
  });
}

function header20() {
  const s = step("first-session", "inspect");
  const hex = (s.output.match(/Header hex:\s+([0-9a-f ]+)/) || [])[1]?.trim().split(" ");
  if (!hex || hex.length !== 20) throw new Error("inspect output did not contain a 20-byte header");
  const groups = [
    { bytes: hex.slice(0, 8), field: "Magic", value: "ASCII “RUSTDB01”" },
    { bytes: hex.slice(8, 10), field: "Format version", value: `${parseInt(hex[9] + hex[8], 16)} (little-endian u16)` },
    { bytes: hex.slice(10, 12), field: "Flags", value: "0 (reserved)" },
    {
      bytes: hex.slice(12, 20),
      field: "Payload length",
      value: `${parseInt(hex.slice(12, 20).reverse().join(""), 16)} bytes (little-endian u64)`,
    },
  ];
  return `<figure class="hexmap">
  <div class="table-scroll" role="region" aria-label="Annotated file header" tabindex="0">
  <table class="data">
    <caption>Header of <code>notes.rdb</code> from the first-session example</caption>
    <thead><tr><th scope="col">Bytes</th><th scope="col">Field</th><th scope="col">Value</th></tr></thead>
    <tbody>${groups
      .map((g) => `<tr><td class="mono hex">${g.bytes.join(" ")}</td><th scope="row">${g.field}</th><td>${escapeHtml(g.value)}</td></tr>`)
      .join("")}</tbody>
  </table>
  </div>
  <figcaption class="example-note">Bytes copied from recorded <code>rustdb-cli inspect notes.rdb</code> output.</figcaption>
</figure>`;
}
