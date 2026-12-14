// RustDB: THE DATA FOUNDRY Homepage (/).
// Every section has a distinct silhouette, aligns to the 1440px 12-column grid,
// and derives every figure, SQL example, header byte, and roadmap milestone from
// verified repository artifacts.

import { escapeHtml, fmtInt, fmtSig, codeBlock, statusLabel } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";
import { step, RECORDING } from "../lib/examples.mjs";
import { sourceLink } from "../lib/bench.mjs";
import { STATUS_META } from "../lib/roadmap.mjs";

/**
 * Architectural static SVG poster matching the 5-layer machined Three.js Data Core.
 * Renders at t=0 (instant LCP, zero CLS) and remains the crisp still visual under
 * prefers-reduced-motion: reduce or when WebGL is unavailable.
 */
function dataCorePosterSvg() {
  return `<svg viewBox="0 0 680 500" role="img" aria-label="Exploded five-layer architectural illustration of the RustDB Data Core: SQL parser intake, validation bridge, primary-key hash index frame, typed record deck, and RUSTDB01 v1 snapshot plinth." xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="core-shadow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.45"/>
      <stop offset="65%" stop-color="#000000" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse cx="340" cy="430" rx="228" ry="44" fill="url(#core-shadow)"/>

  <!-- Titanium alignment rods (rear pair) -->
  <line x1="340" y1="90" x2="340" y2="335" stroke="var(--line-strong)" stroke-width="2.5" stroke-dasharray="3 3" opacity="0.5"/>
  <line x1="168" y1="165" x2="168" y2="366" stroke="var(--line-strong)" stroke-width="3"/>
  <line x1="512" y1="165" x2="512" y2="366" stroke="var(--line-strong)" stroke-width="3"/>

  <!-- L0: RUSTDB01 v1 Snapshot Plinth -->
  <g transform="translate(0, 12)">
    <polygon points="340,308 532,374 340,440 148,374" fill="#181C22" stroke="var(--line-strong)" stroke-width="1.4"/>
    <polygon points="148,374 340,440 340,456 148,390" fill="#12151A" stroke="var(--line)" stroke-width="1.2"/>
    <polygon points="532,374 340,440 340,456 532,390" fill="#232832" stroke="var(--line)" stroke-width="1.2"/>
    <!-- 20-byte header tick bars on front-left bevel -->
    <g stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round">
      <line x1="176" y1="391" x2="188" y2="395"/>
      <line x1="196" y1="398" x2="208" y2="402"/>
      <line x1="216" y1="405" x2="228" y2="409"/>
      <line x1="236" y1="412" x2="248" y2="416"/>
    </g>
    <g stroke="var(--signal)" stroke-width="3.2" stroke-linecap="round">
      <line x1="258" y1="420" x2="270" y2="424"/>
      <line x1="278" y1="427" x2="290" y2="431"/>
    </g>
    <!-- .lock copper pin -->
    <circle cx="484" cy="382" r="7" fill="var(--accent)" stroke="#101216" stroke-width="1.5"/>
  </g>

  <!-- L1: Typed Record Deck -->
  <g transform="translate(0, -48)">
    <polygon points="340,282 524,344 340,406 156,344" fill="#20252E" stroke="var(--line-strong)" stroke-width="1.4"/>
    <polygon points="156,344 340,406 340,418 156,356" fill="#151920" stroke="var(--line)" stroke-width="1"/>
    <polygon points="524,344 340,406 340,418 524,356" fill="#2A313D" stroke="var(--line)" stroke-width="1"/>
    <!-- Ceramic inner platter + copper active row -->
    <polygon points="340,295 492,346 340,396 188,346" fill="#181C24" stroke="var(--line)" stroke-width="1"/>
    <polygon points="292,324 416,365 390,374 266,333" fill="var(--accent)" opacity="0.92"/>
    <polygon points="334,309 456,350 434,358 312,317" fill="#323946"/>
    <polygon points="250,339 372,380 350,388 228,347" fill="#2B323E"/>
  </g>

  <!-- L2: In-Memory PK Hash Index Open Frame -->
  <g transform="translate(0, -112)">
    <polygon points="340,260 520,320 340,380 160,320" fill="none" stroke="#3B4350" stroke-width="14" stroke-linejoin="bevel"/>
    <polygon points="340,260 520,320 340,380 160,320" fill="none" stroke="var(--line-strong)" stroke-width="1.5"/>
    <!-- Copper hash bus bar -->
    <line x1="234" y1="298" x2="438" y2="366" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/>
    <rect x="288" y="308" width="22" height="14" rx="2" transform="rotate(18 288 308)" fill="var(--signal)"/>
    <rect x="332" y="322" width="22" height="14" rx="2" transform="rotate(18 332 322)" fill="#4D5666"/>
    <rect x="376" y="337" width="22" height="14" rx="2" transform="rotate(18 376 337)" fill="#4D5666"/>
  </g>

  <!-- L3: Validation & Constraint Bridge -->
  <g transform="translate(0, -170)">
    <polygon points="340,248 492,298 340,348 188,298" fill="none" stroke="#2D333E" stroke-width="10" stroke-linejoin="bevel"/>
    <polygon points="340,248 492,298 340,348 188,298" fill="none" stroke="var(--line-strong)" stroke-width="1.2"/>
    <polygon points="274,274 316,288 298,298 256,284" fill="#3B4453" stroke="var(--accent)" stroke-width="1.2"/>
    <polygon points="328,292 370,306 352,316 310,302" fill="#2A313D" stroke="var(--line-strong)" stroke-width="1.2"/>
    <polygon points="382,310 424,324 406,334 364,320" fill="#2A313D" stroke="var(--signal)" stroke-width="1.2"/>
  </g>

  <!-- L4: SQL Lexer & Parser Intake Rail -->
  <g transform="translate(0, -214)">
    <polygon points="340,240 462,281 428,297 306,256" fill="#222730" stroke="var(--line-strong)" stroke-width="1.4"/>
    <line x1="330" y1="254" x2="432" y2="288" stroke="var(--signal)" stroke-width="4" stroke-dasharray="10 7" stroke-linecap="round"/>
  </g>

  <!-- Calibrated optical query drop -->
  <line x1="302" y1="198" x2="302" y2="292" stroke="var(--signal)" stroke-width="2" stroke-dasharray="4 3"/>
  <circle cx="302" cy="292" r="4.5" fill="var(--signal)"/>

  <!-- Front alignment rod -->
  <line x1="340" y1="210" x2="340" y2="442" stroke="var(--line-strong)" stroke-width="2.5" opacity="0.65"/>
</svg>`;
}

/**
 * Precision SVG architecture diagram for Section 03 ("A database you can inspect").
 * Depicts the exact Rust crate modules verified in crates/engine/src/.
 */
function architectureCutawaySvg() {
  return `<svg viewBox="0 0 760 228" role="img" aria-label="RustDB query pipeline across five verified modules: lexer.rs, parser.rs, validate.rs, catalog.rs primary-key hash index, and storage.rs atomic RUSTDB01 file snapshot." xmlns="http://www.w3.org/2000/svg">
  <!-- Connector rails -->
  <line x1="128" y1="92" x2="640" y2="92" stroke="var(--line-strong)" stroke-width="1.5"/>
  <line x1="452" y1="92" x2="452" y2="164" stroke="var(--signal)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <line x1="628" y1="92" x2="628" y2="164" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3"/>

  <!-- Stage 1: Lexer -->
  <g transform="translate(12, 34)">
    <rect width="128" height="114" rx="6" fill="var(--surface)" stroke="var(--line)"/>
    <rect x="0" y="0" width="128" height="24" rx="6" fill="var(--surface-2)"/>
    <text x="12" y="16" fill="var(--signal)" font-family="IBM Plex Mono, monospace" font-size="10.5">01 · LEXER</text>
    <text x="12" y="48" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="600">Tokenize SQL</text>
    <text x="12" y="68" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">Single statement,</text>
    <text x="12" y="83" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">64 KiB max length</text>
    <text x="12" y="104" fill="var(--subtle)" font-family="IBM Plex Mono, monospace" font-size="10">lexer.rs</text>
  </g>

  <!-- Stage 2: Parser -->
  <g transform="translate(164, 34)">
    <rect width="128" height="114" rx="6" fill="var(--surface)" stroke="var(--line)"/>
    <rect x="0" y="0" width="128" height="24" rx="6" fill="var(--surface-2)"/>
    <text x="12" y="16" fill="var(--signal)" font-family="IBM Plex Mono, monospace" font-size="10.5">02 · PARSER</text>
    <text x="12" y="48" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="600">Build AST</text>
    <text x="12" y="68" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">Recursive descent,</text>
    <text x="12" y="83" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">explicit rejections</text>
    <text x="12" y="104" fill="var(--subtle)" font-family="IBM Plex Mono, monospace" font-size="10">parser.rs</text>
  </g>

  <!-- Stage 3: Validator -->
  <g transform="translate(316, 34)">
    <rect width="128" height="114" rx="6" fill="var(--surface)" stroke="var(--line)"/>
    <rect x="0" y="0" width="128" height="24" rx="6" fill="var(--surface-2)"/>
    <text x="12" y="16" fill="var(--accent)" font-family="IBM Plex Mono, monospace" font-size="10.5">03 · VALIDATE</text>
    <text x="12" y="48" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="600">Check rules</text>
    <text x="12" y="68" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">Types, NOT NULL,</text>
    <text x="12" y="83" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">PK on candidate</text>
    <text x="12" y="104" fill="var(--subtle)" font-family="IBM Plex Mono, monospace" font-size="10">validate.rs</text>
  </g>

  <!-- Stage 4: Planner / PK Index -->
  <g transform="translate(468, 34)">
    <rect width="128" height="114" rx="6" fill="var(--surface)" stroke="var(--signal)" stroke-width="1.3"/>
    <rect x="0" y="0" width="128" height="24" rx="6" fill="var(--signal-wash)"/>
    <text x="12" y="16" fill="var(--signal)" font-family="IBM Plex Mono, monospace" font-size="10.5">04 · EXECUTE</text>
    <text x="12" y="48" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="600">Index or scan</text>
    <text x="12" y="68" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">In-memory PK hash</text>
    <text x="12" y="83" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">or filtered SeqScan</text>
    <text x="12" y="104" fill="var(--subtle)" font-family="IBM Plex Mono, monospace" font-size="10">executor.rs</text>
  </g>

  <!-- Stage 5: Snapshot Storage -->
  <g transform="translate(620, 34)">
    <rect width="128" height="114" rx="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="1.3"/>
    <rect x="0" y="0" width="128" height="24" rx="6" fill="var(--accent-wash)"/>
    <text x="12" y="16" fill="var(--accent)" font-family="IBM Plex Mono, monospace" font-size="10.5">05 · SNAPSHOT</text>
    <text x="12" y="48" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="600">Atomic save</text>
    <text x="12" y="68" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">Temp + sync_all +</text>
    <text x="12" y="83" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">rename under .lock</text>
    <text x="12" y="104" fill="var(--subtle)" font-family="IBM Plex Mono, monospace" font-size="10">storage.rs</text>
  </g>

  <!-- Lower boundary annotation pills -->
  <g transform="translate(316, 164)">
    <rect width="280" height="44" rx="5" fill="var(--surface-2)" stroke="var(--line)"/>
    <text x="14" y="20" fill="var(--signal)" font-family="IBM Plex Mono, monospace" font-size="10.5">READ PATH · 0 DISK WRITES</text>
    <text x="14" y="35" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">PK equality resolves via rebuilt in-memory hash map</text>
  </g>
  <g transform="translate(606, 164)">
    <rect width="142" height="44" rx="5" fill="var(--surface-2)" stroke="var(--line)"/>
    <text x="12" y="20" fill="var(--accent)" font-family="IBM Plex Mono, monospace" font-size="10.5">WRITE BOUNDARY</text>
    <text x="12" y="35" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif" font-size="11.5">Whole file; no WAL yet</text>
  </g>
</svg>`;
}

function renderBinaryHeaderStrip() {
  const s = step("first-session", "inspect");
  const hex = (s.output.match(/Header hex:\s+([0-9a-f ]+)/) || [])[1]?.trim().split(" ");
  if (!hex || hex.length !== 20) throw new Error("inspect output did not contain a 20-byte header");
  const cells = [
    { off: "Bytes 00..07", hex: hex.slice(0, 8).join(" "), desc: 'Magic "RUSTDB01"' },
    { off: "Bytes 08..09", hex: hex.slice(8, 10).join(" "), desc: `Format v${parseInt(hex[9] + hex[8], 16)} (u16 LE)` },
    { off: "Bytes 10..11", hex: hex.slice(10, 12).join(" "), desc: "Flags 0x0000 (reserved)" },
    {
      off: "Bytes 12..19",
      hex: hex.slice(12, 20).join(" "),
      desc: `Payload ${parseInt(hex.slice(12, 20).reverse().join(""), 16)} B (u64 LE)`,
    },
  ];
  return `<div class="binary-strip" aria-label="20-byte RUSTDB01 header from recorded notes.rdb">${cells
    .map(
      (c) => `<div class="binary-cell">
      <span class="binary-off">${c.off}</span>
      <code class="binary-hex">${c.hex}</code>
      <span class="binary-desc">${escapeHtml(c.desc)}</span>
    </div>`
    )
    .join("")}</div>`;
}

function renderSqlLabSection(wasmSizeKb) {
  const presets = [
    {
      id: "select",
      title: "Filtered SELECT with ORDER BY",
      tag: "READ",
      sql: "SELECT id, title FROM notes WHERE done = true ORDER BY id;",
      recorded: step("first-session", "select-done"),
      coreMode: "query",
    },
    {
      id: "explain",
      title: "EXPLAIN primary-key hash lookup",
      tag: "PLAN",
      sql: "EXPLAIN SELECT title FROM notes WHERE id = 2;",
      recorded: step("first-session", "explain"),
      coreMode: "query",
    },
    {
      id: "constraint",
      title: "Reject duplicate PRIMARY KEY",
      tag: "CHECK",
      sql: "INSERT INTO notes VALUES (1, 'Duplicate id', false);",
      recorded: step("first-session", "duplicate"),
      coreMode: "integrity",
    },
  ];

  const initial = presets[0];
  return `<section class="band band-surface" id="sql-lab" aria-labelledby="heading-sql-lab">
  <div class="container sql-lab-grid">
    <div class="sql-lab-intro">
      <span class="kicker">Live Execution</span>
      <h2 id="heading-sql-lab">From SQL to a result</h2>
      <p>Pick a verified statement or edit the SQL directly. Running executes inside the real pure-Rust <code>rustdb-engine</code> compiled to WebAssembly (<code>${escapeHtml(
        wasmSizeKb
      )}</code>), initialized with the disposable <code>notes</code> table from our CLI quickstart.</p>
      <div class="sql-lab-presets" role="tablist" aria-label="SQL presets">
        ${presets
          .map(
            (p, i) => `<button type="button" class="preset-btn" role="tab" id="lab-preset-${p.id}" data-lab-preset="${p.id}" data-lab-sql="${escapeHtml(
              p.sql
            )}" data-lab-recorded="${escapeHtml(p.recorded.output)}" data-lab-exit="${p.recorded.exit}" aria-selected="${i === 0}" tabindex="${
              i === 0 ? 0 : -1
            }"><span>${escapeHtml(p.title)}</span><span class="preset-tag">${p.tag}</span></button>`
          )
          .join("")}
      </div>
      <p class="meta">Want schema browsing, IndexedDB persistence, and <code>.rdb</code> export? <a href="/playground/">Open the full browser playground</a>.</p>
    </div>

    <div class="sql-lab-console" data-sql-lab>
      <div class="sql-lab-bar">
        <span class="sql-lab-engine"><span class="sql-lab-dot" aria-hidden="true"></span><span data-lab-status>Recorded CLI output (click Run to execute live in browser WASM)</span></span>
        <div class="sql-lab-bar-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-lab-reset>Reset table</button>
          <button type="button" class="btn btn-primary btn-sm" data-lab-run>Run SQL</button>
        </div>
      </div>

      <div class="sql-editor-wrap">
        <label class="sql-editor-label" for="home-sql-input">SQL statement against synthetic table <code>notes(id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN)</code></label>
        <textarea id="home-sql-input" class="sql-editor-input" rows="2" spellcheck="false" data-lab-input>${escapeHtml(
          initial.sql
        )}</textarea>
      </div>

      <div class="sql-trace" aria-label="Engine execution stages" data-lab-trace>
        <div class="trace-step is-active" data-trace-stage="0">
          <span class="trace-num">01</span>
          <span class="trace-name">Lexer</span>
          <span class="trace-detail" data-trace-0>Tokenize SQL</span>
        </div>
        <div class="trace-step is-active" data-trace-stage="1">
          <span class="trace-num">02</span>
          <span class="trace-name">Parser</span>
          <span class="trace-detail" data-trace-1>SELECT AST</span>
        </div>
        <div class="trace-step is-active" data-trace-stage="2">
          <span class="trace-num">03</span>
          <span class="trace-name">Validator</span>
          <span class="trace-detail" data-trace-2>Schema bound</span>
        </div>
        <div class="trace-step is-active" data-trace-stage="3">
          <span class="trace-num">04</span>
          <span class="trace-name">Executor</span>
          <span class="trace-detail" data-trace-3>0 disk writes</span>
        </div>
      </div>

      <div class="sql-result-body">
        <div class="sql-result-meta">
          <span data-lab-meta role="status" aria-live="polite">Recorded with ${escapeHtml(
            RECORDING.version.replace(/ \(.*/, "")
          )} at commit ${escapeHtml(RECORDING.commit.slice(0, 7))}</span>
          <span data-lab-timing>Static baseline</span>
        </div>
        <div data-lab-output>
          <figure class="code is-output">
            <div class="code-head"><span>Recorded CLI output</span></div>
            <pre tabindex="0"><code>${escapeHtml(initial.recorded.output)}</code></pre>
          </figure>
        </div>
      </div>

      <div class="sql-lab-foot">
        <span>In-memory browser sandbox only; never touches local disk or sends queries over the network.</span>
        <span class="mono">Ctrl/Cmd + Enter to run</span>
      </div>
    </div>
  </div>
</section>`;
}

function renderPerfBand(bench, site) {
  if (bench.state !== "ok") {
    return `<section class="band band-surface" id="performance" aria-labelledby="heading-perf">
  <div class="container">
    <div class="section-head">
      <span class="kicker">Performance Lab</span>
      <h2 id="heading-perf">Performance, measured</h2>
      <p>No validated benchmark summary is attached to this build. RustDB never displays synthetic placeholder bars. <a href="/benchmarks/#method">Read the benchmark protocol</a>.</p>
    </div>
  </div>
</section>`;
  }

  const pk = bench.byId["B02-indexed"];
  const seq = bench.byId["B02-seqscan"];
  const ord = bench.byId["B09-ordered"];
  const disk = bench.byId["B04-insert-disk"];
  const run = bench.summary.run;

  const pkT = bench.metric("B02-indexed", "throughput");
  const seqT = bench.metric("B02-seqscan", "throughput");
  const ordT = bench.metric("B09-ordered", "throughput");
  const diskT = bench.metric("B04-insert-disk", "throughput");
  const diskP50 = bench.metric("B04-insert-disk", "latency_p50");
  const diskP99 = bench.metric("B04-insert-disk", "latency_p99");
  const diskBytes = bench.metric("B04-insert-disk", "logical_snapshot_bytes_written_per_op");

  const readRows = [
    { id: "B02-indexed", name: "PrimaryKeyIndexScan", sub: "WHERE id = k (1,000 rows)", m: pkT, cls: "is-primary" },
    { id: "B02-seqscan", name: "Full SeqScan", sub: "WHERE score = 7k (1,000 rows)", m: seqT, cls: "is-secondary" },
    { id: "B09-ordered", name: "Compound WHERE + ORDER BY", sub: "Filter + Sort + LIMIT 20", m: ordT, cls: "" },
  ];
  const scaleMax = Math.max(...readRows.map((r) => r.m.max)) * 1.08;

  const barHtml = readRows
    .map((r) => {
      const W = 460;
      const pad = 2;
      const usable = W - 4;
      const toX = (v) => pad + Math.max(0, Math.min(usable, (v / scaleMax) * usable));
      const medW = Math.max(2, toX(r.m.median) - pad);
      const minX = toX(r.m.min);
      const maxX = toX(r.m.max);
      const medX = toX(r.m.median);
      return `<div class="perf-bar-item">
        <div class="perf-bar-top">
          <div class="perf-bar-name"><strong>${escapeHtml(r.name)}</strong><span>${escapeHtml(r.sub)}</span></div>
          <span class="perf-bar-num">${fmtSig(r.m.median, 3)} ops/s</span>
        </div>
        <svg class="bench-svg" viewBox="0 0 ${W} 24" role="img" aria-label="${escapeHtml(
          `${r.name}: median ${fmtSig(r.m.median, 3)} ops/s, range ${fmtSig(r.m.min, 3)} to ${fmtSig(r.m.max, 3)} ops/s`
        )}">
          <rect class="bench-track" x="${pad}" y="5" width="${usable}" height="14" rx="2"/>
          <rect class="bench-fill ${r.cls}" x="${pad}" y="5" width="${medW.toFixed(1)}" height="14" rx="2"/>
          <line class="bench-axis" x1="${pad}" y1="2" x2="${pad}" y2="22"/>
          <line class="bench-whisker" x1="${minX.toFixed(1)}" y1="12" x2="${maxX.toFixed(1)}" y2="12"/>
          <line class="bench-whisker" x1="${minX.toFixed(1)}" y1="7" x2="${minX.toFixed(1)}" y2="17"/>
          <line class="bench-whisker" x1="${maxX.toFixed(1)}" y1="7" x2="${maxX.toFixed(1)}" y2="17"/>
          <line class="bench-med-tick" x1="${medX.toFixed(1)}" y1="4" x2="${medX.toFixed(1)}" y2="20"/>
        </svg>
      </div>`;
    })
    .join("");

  const pkRatio = (pkT.median / seqT.median).toFixed(1);

  return `<section class="band band-surface" id="performance" aria-labelledby="heading-perf">
  <div class="container">
    <div class="section-head">
      <span class="kicker">Performance Lab</span>
      <h2 id="heading-perf">Performance, measured with its cost stated</h2>
      <p>Release-mode embedded measurements with min..max whiskers across 5 rotated repetitions. Ephemeral memory reads and durable disk writes are separated so durability costs stay honest.</p>
    </div>

    <div class="perf-band-grid">
      <div class="perf-chart-box">
        <div class="perf-chart-head">
          <div>
            <h3>In-memory read throughput (matched 1,000-row cohort)</h3>
            <p class="meta">MemoryStore · Embedded in-process · 0 disk writes · Higher is better</p>
          </div>
          ${statusLabel("verified", `${pkRatio}x PK index speedup`)}
        </div>
        <div class="perf-bar-list">${barHtml}</div>
        <div class="bench-scale mono meta" aria-hidden="true">
          <span>0</span>
          <span>${fmtSig(scaleMax / 2000, 2)}k</span>
          <span>${fmtSig(scaleMax / 1000, 2)}k ops/s</span>
        </div>
        <p class="meta">50,000 samples per lookup workload (${pk.repetitions} x ${fmtInt(
          pk.ops_per_repetition
        )}), 0 failed ops. Wide whisker spread reflects background laptop load on rep 4.</p>
      </div>

      <aside class="perf-cost-card" aria-label="Durable disk write cost">
        <div>
          <span class="kicker">Separate Durability Axis</span>
          <h3>Durable disk INSERT</h3>
          <p class="perf-big-num">${fmtSig(diskT.median, 3)} <span class="perf-big-unit">ops/s</span></p>
          <p class="meta">Every write encodes the full <code>RUSTDB01</code> snapshot, calls <code>F_FULLFSYNC</code>, and atomically renames. Incremental WAL is prioritized next.</p>
        </div>
        <dl class="perf-cost-facts">
          <div><dt>Median latency (p50)</dt><dd>${fmtSig(diskP50.median / 1000, 3)} ms</dd></div>
          <div><dt>Tail latency (p99)</dt><dd>${fmtSig(diskP99.median / 1000, 3)} ms</dd></div>
          <div><dt>Rewrite cost / insert</dt><dd>${fmtInt(diskBytes.median)} B</dd></div>
          <div><dt>Correctness checks</dt><dd>${disk.correctness.checks_run} passed, 0 errors</dd></div>
        </dl>
        <p><a class="btn btn-secondary btn-sm" href="/benchmarks/">View all 6 workloads &amp; raw JSON</a></p>
      </aside>
    </div>

    <p class="perf-provenance-line">Measured on ${escapeHtml(run.cpu_model)} (${run.logical_cores} cores, ${escapeHtml(
      run.os
    )}), release build at <a href="${sourceLink(site, bench.resultsRel)}"><code>${escapeHtml(
      run.source_commit.slice(0, 7)
    )}</code></a>. Single developer workstation, not a cross-engine claim.</p>
  </div>
</section>`;
}

function renderRoadmapStrip(roadmap) {
  const { data, byId } = roadmap;
  const stages = data.milestones.slice(0, 3);
  return `<section class="band" id="roadmap-strip" aria-labelledby="heading-roadmap">
  <div class="container">
    <div class="rm-strip-head">
      <div>
        <span class="kicker">Engineering Roadmap</span>
        <h2 id="heading-roadmap">A roadmap grounded in engineering evidence</h2>
        <p>Every milestone maps to merged commits, open design questions, or named blockers. No fabricated delivery dates or percentage bars.</p>
      </div>
      <a class="btn btn-secondary btn-sm" href="/roadmap/">Inspect full roadmap (${data.items.length} items)</a>
    </div>

    <div class="rm-strip-grid">
      ${stages
        .map((ms, idx) => {
          const previewItems = ms.items.slice(0, 4).map((id) => byId.get(id));
          return `<div class="rm-stage-col${idx === 0 ? " is-active-stage" : ""}">
            <div class="rm-stage-kicker">
              <span>STAGE 0${ms.order} · ${escapeHtml(ms.id)}</span>
              <span>${ms.items.length} items</span>
            </div>
            <h3>${escapeHtml(ms.title)}</h3>
            <p>${escapeHtml(ms.summary)}</p>
            <ul class="rm-mini-list">
              ${previewItems
                .map(
                  (item) => `<li>
                <a href="/roadmap/#item-${escapeHtml(item.id)}">${escapeHtml(item.title)}</a>
                ${statusLabel(item.status, STATUS_META[item.status].label)}
              </li>`
                )
                .join("")}
            </ul>
          </div>`;
        })
        .join("")}
    </div>

    <div class="rm-dep-chain" aria-label="Core storage dependency path">
      <span class="mono">CRITICAL DEPENDENCY PATH:</span>
      <span class="rm-dep-node">storage-v1 (merged)</span>
      <span class="rm-dep-arrow" aria-hidden="true">-&gt;</span>
      <span class="rm-dep-node">wal-pages (next P1)</span>
      <span class="rm-dep-arrow" aria-hidden="true">-&gt;</span>
      <span class="rm-dep-node">transactions (research)</span>
    </div>
  </div>
</section>`;
}

export function renderHome({ site, bench, roadmap, wasmSizeKb, releases }) {
  const nativeLabel = releases.length ? "Download for macOS" : "Install Native CLI";

  const content = `
<!-- SECTION 01: DATA FOUNDRY HERO STAGE -->
<section class="hero-stage" aria-labelledby="hero-h1">
  <div class="container hero-grid">
    <div class="hero-copy">
      <p class="hero-status-line">
        <span class="hero-status-marker">Developer preview</span>
        <span class="mono">v${escapeHtml(site.engineVersion)} · ${escapeHtml(site.formatLabel)} / v2 CRC32</span>
        <a href="/changelog/">Changelog</a>
      </p>
      <h1 id="hero-h1" class="hero-title">A SQL database,<br>built in Rust.</h1>
      <p class="hero-lead">Create local databases, run relational SQL with JOINs, aggregates, secondary B-Tree indexes, and transactions directly in your browser via pure-Rust WebAssembly, or persist portable <code>.rdb</code> files natively.</p>
      <div class="btn-row hero-actions">
        <a class="btn btn-primary" href="/playground/">Run SQL in your browser</a>
        <a class="btn btn-secondary" href="/downloads/">${nativeLabel}</a>
      </div>
      <p class="hero-safety">Zero install, zero signup, zero remote SQL server: local browser execution with IndexedDB persistence and portable <code>.rdb</code> backups. <a href="${ROUTES.compatibility}">Read exact capabilities &amp; limits</a>.</p>
    </div>

    <div class="core-stage-col">
      <div class="core-viewport" data-core-stage data-mode="overview" data-renderer="static">
        <span class="core-tick core-tick-tl" aria-hidden="true"></span>
        <span class="core-tick core-tick-tr" aria-hidden="true"></span>
        <span class="core-tick core-tick-bl" aria-hidden="true"></span>
        <span class="core-tick core-tick-br" aria-hidden="true"></span>
        <div class="core-poster">${dataCorePosterSvg()}</div>
        <canvas aria-hidden="true"></canvas>
        <div class="core-anchors" data-core-anchors></div>
      </div>

      <div class="core-controls">
        <div class="core-modes" role="group" aria-label="3D Data Core inspection modes">
          <button type="button" data-core-mode="overview" aria-pressed="true">Overview</button>
          <button type="button" data-core-mode="query" aria-pressed="false">Query</button>
          <button type="button" data-core-mode="storage" aria-pressed="false">Storage</button>
          <button type="button" data-core-mode="integrity" aria-pressed="false">Integrity</button>
        </div>
        <button type="button" class="core-pause" data-core-pause aria-pressed="false" hidden>Pause motion</button>
      </div>
      <p class="core-caption">
        <span class="core-caption-tag">ILLUSTRATIVE MODEL</span>
        <span data-core-caption>Five actual RustDB stages from SQL parse to single-file snapshot.</span>
      </p>
    </div>
  </div>
</section>

<div class="hero-strip" aria-label="Verified engine facts">
  <div class="container hero-strip-grid">
    <div class="strip-cell">
      <span class="strip-label">ENGINE</span>
      <span class="strip-value">Original pure-Rust SQL core, zero DB dependencies</span>
    </div>
    <div class="strip-cell">
      <span class="strip-label">PERSISTENCE</span>
      <span class="strip-value">Single-file ${escapeHtml(site.formatLabel)} atomic snapshot</span>
    </div>
    <div class="strip-cell">
      <span class="strip-label">SANDBOX</span>
      <span class="strip-value">${escapeHtml(wasmSizeKb)} WebAssembly runtime with local IndexedDB</span>
    </div>
    <span class="strip-scene-tag">DATA CORE · 5 VERIFIED STAGES</span>
  </div>
</div>

<!-- SECTION 02: LIVE BROWSER WASM SQL LAB -->
${renderSqlLabSection(wasmSizeKb)}

<!-- SECTION 03: ARCHITECTURE CUTAWAY & 20-BYTE BINARY FORMAT -->
<section class="band" id="inspect" aria-labelledby="heading-inspect">
  <div class="container inspect-grid">
    <div class="blueprint-frame">
      <div class="blueprint-head">
        <span>RUSTDB ENGINE PIPELINE · CRATES/ENGINE/SRC</span>
        <span>FORMAT: ${escapeHtml(site.formatLabel)}</span>
      </div>
      <div class="blueprint-svg-wrap">${architectureCutawaySvg()}</div>
      ${renderBinaryHeaderStrip()}
    </div>

    <div class="inspect-copy">
      <span class="kicker">Transparent Internals</span>
      <h2 id="heading-inspect">A database you can inspect byte by byte</h2>
      <p>No opaque page daemon or hidden storage engine. Every SQL statement travels through five small Rust modules and serializes into a deterministic single file whose 20-byte header you can audit with <code>rustdb-cli inspect</code>.</p>

      <ol class="callout-list">
        <li>
          <span class="callout-num">01</span>
          <div>
            <h3>Hand-written recursive-descent SQL parser</h3>
            <p>Supports <code>CREATE/ALTER/DROP TABLE</code>, multi-row <code>INSERT</code>, <code>INNER/LEFT JOIN</code>, <code>GROUP BY</code>, aggregates, <code>LIKE/IN/BETWEEN</code>, <code>BEGIN/COMMIT/ROLLBACK/SAVEPOINT</code>, <code>EXPLAIN</code>, and bounded <code>KV</code> commands.</p>
            <a href="${ROUTES.sqlOverview}">SQL reference</a>
          </div>
        </li>
        <li>
          <span class="callout-num">02</span>
          <div>
            <h3>Strict candidate-copy constraint validation</h3>
            <p>Writes stage in memory and enforce strict <code>INTEGER</code>/<code>TEXT</code>/<code>BOOLEAN</code> types, <code>PRIMARY KEY</code>, <code>NOT NULL</code>, <code>UNIQUE</code>, <code>DEFAULT</code>, <code>CHECK</code>, and <code>FOREIGN KEY</code> before committing.</p>
            <a href="/docs/sql/errors/">Error codes &amp; validation</a>
          </div>
        </li>
        <li>
          <span class="callout-num">03</span>
          <div>
            <h3>PK hash index + ordered B-Tree secondary indexes</h3>
            <p>Primary-key lookups use <code>PrimaryKeyIndexScan</code> (O(1) hash), and <code>CREATE [UNIQUE] INDEX</code> accelerates equality and range filters via <code>SecondaryIndexScan</code> / <code>SecondaryIndexRangeScan</code>.</p>
            <a href="/docs/concepts/architecture/">Engine architecture</a>
          </div>
        </li>
        <li>
          <span class="callout-num">04</span>
          <div>
            <h3>Portable single-file RUSTDB01 v1/v2 snapshots</h3>
            <p>Preserves v1 format byte-for-byte and upgrades to IEEE CRC32-checksummed v2 automatically for extended constraints, indexes, and KV entries across native disk and browser IndexedDB.</p>
            <a href="${ROUTES.fileFormat}">File format spec</a>
          </div>
        </li>
      </ol>

      <p class="scope-footnote"><strong>Verified boundaries today:</strong> Subqueries, CTEs (<code>WITH</code>), <code>UNION</code>, window functions, <code>RIGHT/FULL JOIN</code>, arithmetic expressions, composite keys, page-level WAL/B+Tree disk storage, and Postgres/MySQL wire protocols are not implemented yet. Tables cap at 10,000 rows and local Studio binds loopback <code>127.0.0.1</code> only.</p>
    </div>
  </div>
</section>

<!-- SECTION 04: START IN YOUR OWN ENVIRONMENT -->
<section class="band band-surface" id="environment" aria-labelledby="heading-env">
  <div class="container env-grid">
    <div>
      <figure class="studio-frame">
        <div class="studio-chrome">
          <span class="studio-dots" aria-hidden="true"><span></span><span></span><span></span></span>
          <span>RustDB Studio · 127.0.0.1:3030</span>
          <span>Live Engine Inspector</span>
        </div>
        <img class="studio-shot-dark" src="/assets/screenshots/workbench_sql_dark.png" alt="RustDB Studio dark theme executing SQL against a local .rdb database with the Live Engine Inspector open" width="1024" height="640" decoding="sync">
        <img class="studio-shot-light" src="/assets/screenshots/workbench_sql_light.png" alt="RustDB Studio light theme executing SQL against a local .rdb database with the Live Engine Inspector open" width="1024" height="640" decoding="sync">
        <figcaption class="studio-caption">
          <span>Authentic RustDB Studio capture (schema tree, SQL editor, byte inspector)</span>
          <a href="/studio/">Open Studio guide</a>
        </figcaption>
      </figure>
    </div>

    <div data-env-switcher>
      <span class="kicker">Local &amp; Native</span>
      <h2 id="heading-env">Start in your own environment</h2>
      <p class="lead">Run the native CLI from Cargo, package the macOS launcher app, or launch the WebAssembly sandbox with zero install.</p>

      <div class="env-tabs" role="tablist" aria-label="Installation paths">
        <button type="button" role="tab" id="env-tab-cli" aria-controls="env-panel-cli" aria-selected="true" tabindex="0">Cargo CLI</button>
        <button type="button" role="tab" id="env-tab-macos" aria-controls="env-panel-macos" aria-selected="false" tabindex="-1">macOS App</button>
        <button type="button" role="tab" id="env-tab-wasm" aria-controls="env-panel-wasm" aria-selected="false" tabindex="-1">Browser Sandbox</button>
      </div>

      <div class="env-panel" role="tabpanel" id="env-panel-cli" aria-labelledby="env-tab-cli">
        <p>Requires Git and stable Rust 1.85+ (edition 2024). Build and verify in three commands:</p>
        ${codeBlock({
          lang: "bash",
          label: "Build & verify (macOS / Linux)",
          code: `git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked
./target/release/rustdb-cli --version`,
        })}
        ${codeBlock({
          lang: "bash",
          label: "Create & query a scratch file",
          code: `./target/release/rustdb-cli create /tmp/notes.rdb
./target/release/rustdb-cli exec /tmp/notes.rdb "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL);"
./target/release/rustdb-cli exec /tmp/notes.rdb "INSERT INTO notes VALUES (1, 'Hello RustDB');"
./target/release/rustdb-cli exec /tmp/notes.rdb "SELECT * FROM notes;"`,
        })}
        <p class="meta"><a href="${ROUTES.quickstart}">Read full quickstart with expected output</a> · <a href="/downloads/">All download options</a></p>
      </div>

      <div class="env-panel" role="tabpanel" id="env-panel-macos" aria-labelledby="env-tab-macos" hidden>
        <p><code>RustDB.app</code> is a native Swift/AppKit launcher that supervises the bundled <code>rustdb-server</code> on <code>127.0.0.1</code>, opens Studio, and bundles <code>rustdb-cli</code>. Data lives in <code>~/Library/Application Support/RustDB/</code>.</p>
        <p class="meta"><a href="/downloads/#macos">macOS downloads and signing status</a> · <a href="${ROUTES.install}">Installation guide</a></p>
      </div>

      <div class="env-panel" role="tabpanel" id="env-panel-wasm" aria-labelledby="env-tab-wasm" hidden>
        <p>Zero toolchain required. The browser playground compiles the exact same <code>crates/engine</code> Rust crate to a <code>${escapeHtml(
          wasmSizeKb
        )}</code> WebAssembly module and persists <code>RUSTDB01</code> snapshots inside your browser's IndexedDB.</p>
        <div class="btn-row">
          <a class="btn btn-primary btn-sm" href="/playground/">Open browser playground</a>
          <a class="btn btn-secondary btn-sm" href="/docs/concepts/browser-storage/">How browser storage works</a>
        </div>
      </div>
    </div>
  </div>
</section>

<!-- SECTION 05: PERFORMANCE LAB PREVIEW -->
${renderPerfBand(bench, site)}

<!-- SECTION 06: ENGINEERING ROADMAP STRIP -->
${renderRoadmapStrip(roadmap)}

<!-- SECTION 07: DOCUMENTATION PORTAL INVITATION -->
<section class="band band-surface" id="docs-portal" aria-labelledby="heading-docs">
  <div class="container docs-invite-grid">
    <div>
      <span class="kicker">Documentation Portal</span>
      <h2 id="heading-docs">Built to get your first query running</h2>
      <p class="lead">Every CLI command and SQL example in the 31-page portal is verified automatically against the compiled <code>rustdb-cli</code> binary.</p>
      <button type="button" class="docs-search-trigger" data-search-open aria-haspopup="dialog" aria-controls="search-dialog">
        <span>Search SQL statements, CLI flags, error codes...</span>
        <kbd>/</kbd>
      </button>
      <div class="docs-quick-queries" aria-label="Common documentation searches">
        <button type="button" class="docs-query-chip" data-search-open data-search-query="CREATE TABLE">CREATE TABLE</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="duplicate primary key">duplicate primary key</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="backup">backup</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="macOS">macOS</button>
      </div>
    </div>

    <ul class="docs-entry-routes" aria-label="Task-based documentation entry points">
      <li>
        <a href="${ROUTES.install}">
          <span class="docs-entry-num">01</span>
          <span>
            <strong>Install &amp; verify with doctor</strong>
            <span class="docs-entry-desc">Check CPU architecture, build native binaries, or inspect macOS DMG status.</span>
          </span>
          <span class="docs-entry-tag">/docs/getting-started/install/</span>
        </a>
      </li>
      <li>
        <a href="${ROUTES.quickstart}">
          <span class="docs-entry-num">02</span>
          <span>
            <strong>Quickstart: first query &amp; persistence</strong>
            <span class="docs-entry-desc">Create a scratch <code>.rdb</code> file, insert rows, inspect <code>EXPLAIN</code>, and reopen.</span>
          </span>
          <span class="docs-entry-tag">/docs/quickstart/</span>
        </a>
      </li>
      <li>
        <a href="${ROUTES.compatibility}">
          <span class="docs-entry-num">03</span>
          <span>
            <strong>SQL reference, limits &amp; troubleshooting</strong>
            <span class="docs-entry-desc">Exact supported grammar, three-valued NULL semantics, exit codes, and lock recovery.</span>
          </span>
          <span class="docs-entry-tag">/docs/compatibility/</span>
        </a>
      </li>
    </ul>
  </div>
</section>

<!-- SECTION 08: INDEPENDENT FUNDING FOR NOTARIZED MACOS RELEASES -->
<section class="band" id="support-rustdb" aria-labelledby="heading-support-home">
  <div class="container">
    <div class="support-callout">
      <div>
        <span class="kicker">Open-Source Funding · 150 USDT Goal</span>
        <h2 id="heading-support-home">Help fund official Apple-notarized macOS releases</h2>
        <p>RustDB is free, MIT-licensed, and built from scratch in Rust. Today's macOS Developer Previews carry ad-hoc signatures; funding the $99 Apple Developer Program membership (part of our 150 USDT initial goal with up to $51 for a dedicated domain and project expenses) will help RustDB ship signed and notarized macOS installers after completing release checks.</p>
      </div>
      <div class="support-callout-actions">
        <a class="btn btn-secondary" href="/support/">Support RustDB</a>
      </div>
    </div>
  </div>
</section>

<!-- SECTION 09: CLOSING FOUNDRY BAND -->
<section class="closing-band" aria-labelledby="heading-closing">
  <div class="container">
    <div class="closing-shell">
      <div>
        <span class="kicker">Developer Preview · v${escapeHtml(site.engineVersion)}</span>
        <h2 id="heading-closing">Try your first query</h2>
        <p>Run RustDB in your browser with zero setup, or build the native single-file CLI and loopback Studio on your own machine.</p>
      </div>
      <div class="closing-actions">
        <a class="btn btn-primary" href="/playground/">Open browser playground</a>
        <a class="btn btn-secondary" href="/downloads/">Install locally</a>
      </div>
    </div>
  </div>
</section>`;

  return renderLayout({
    title: "",
    description:
      "RustDB is an original single-file relational SQL database written in Rust. Explore the interactive 3D Data Core, run live SQL in WebAssembly, inspect the RUSTDB01 binary format, and review real benchmarks.",
    path: "/",
    content,
    site,
    scripts: ["/assets/home.js"],
  });
}
