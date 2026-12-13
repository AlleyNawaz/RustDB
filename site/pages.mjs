// Editorial HTML page templates for RustDB Developer Preview public site & documentation portal.
// Zero external dependencies; strict CSP safe (no inline scripts or inline event handlers).

import { DOC_GROUPS, DOC_PAGES } from "./docs-data.mjs";

const REPO_URL = "https://github.com/AlleyNawaz/RustDB";

export function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fmtOps(n) {
  return Math.round(Number(n)).toLocaleString("en-US");
}

function fmtNum(n, digits = 2) {
  return Number(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function extractHeadings(html) {
  const headings = [];
  const re = /<h2\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1];
    const text = m[2].replace(/<[^>]+>/g, "").trim();
    headings.push({ id, text });
  }
  return headings;
}

export function stripHtml(html) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function renderBrandSvg() {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <rect x="2" y="2" width="28" height="28" rx="6" fill="currentColor" opacity="0.1"/>
  <rect x="2" y="2" width="28" height="28" rx="6" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <rect x="7" y="8" width="18" height="4" rx="1.2" fill="var(--accent)"/>
  <rect x="7" y="14.5" width="12" height="3.5" rx="1" fill="currentColor" opacity="0.85"/>
  <rect x="7" y="20.5" width="18" height="3.5" rx="1" fill="currentColor" opacity="0.5"/>
</svg>`;
}

export function renderLayout({ title, description, activeNav = "", canonicalPath = "/", content }) {
  const fullTitle = title === "RustDB" ? "RustDB | Pure-Rust Relational Database Engine" : `${title} | RustDB`;
  const navItems = [
    { id: "docs", label: "Docs", href: "/docs/" },
    { id: "playground", label: "Playground", href: "/playground/" },
    { id: "benchmarks", label: "Benchmarks", href: "/benchmarks/" },
    { id: "downloads", label: "Downloads", href: "/downloads/" },
    { id: "roadmap", label: "Roadmap", href: "/roadmap/" },
  ];

  const desktopNav = navItems
    .map(
      (item) =>
        `<a href="${item.href}"${activeNav === item.id ? ' aria-current="page"' : ""}>${item.label}</a>`
    )
    .join("");

  const mobileNav = [
    ...navItems,
    { id: "studio", label: "Studio", href: "/studio/" },
    { id: "changelog", label: "Changelog", href: "/changelog/" },
  ]
    .map(
      (item) =>
        `<a href="${item.href}"${activeNav === item.id ? ' aria-current="page"' : ""}>${item.label}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:title" content="${escapeHtml(fullTitle)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://rustdb.vercel.app${escapeHtml(canonicalPath)}">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="/assets/legacy.css">
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to content</a>

  <header class="site-header">
    <div class="container header-inner">
      <a class="brand-link" href="/">
        ${renderBrandSvg()}
        <span>RustDB</span>
        <span class="brand-badge">v0.1.0 preview</span>
      </a>

      <nav class="main-nav" aria-label="Primary navigation">
        ${desktopNav}
      </nav>

      <div class="header-actions">
        <a class="icon-btn header-github-link" href="${REPO_URL}" rel="noopener">GitHub</a>
        <button type="button" class="icon-btn" data-theme-toggle aria-label="Switch theme" aria-pressed="false">Dark</button>
        <a class="btn btn-primary btn-sm header-cta" href="/docs/getting-started/install/">Get started</a>
        <button
          type="button"
          class="icon-btn mobile-menu-btn"
          data-mobile-menu-toggle
          aria-expanded="false"
          aria-controls="mobile-drawer"
          aria-label="Toggle navigation menu"
        >Menu</button>
      </div>
    </div>

    <div id="mobile-drawer" class="mobile-drawer">
      <nav aria-label="Mobile navigation">
        ${mobileNav}
        <a href="${REPO_URL}" rel="noopener">GitHub Repository</a>
        <a href="/docs/getting-started/install/">Get started</a>
      </nav>
    </div>
  </header>

  <main id="main-content" tabindex="-1">
    ${content}
  </main>

  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div>
          <a class="brand-link" href="/">
            ${renderBrandSvg()}
            <span>RustDB</span>
          </a>
          <p class="muted footer-desc">
            A pure-Rust relational database engine built from scratch with a deterministic SQL pipeline, in-memory primary-key hash index, and atomic <code>RUSTDB01</code> binary snapshots.
          </p>
        </div>

        <div class="footer-col">
          <h3>Product</h3>
          <ul>
            <li><a href="/playground/">Browser Playground</a></li>
            <li><a href="/studio/">Local Studio</a></li>
            <li><a href="/benchmarks/">Benchmarks</a></li>
            <li><a href="/downloads/">Downloads</a></li>
          </ul>
        </div>

        <div class="footer-col">
          <h3>Documentation</h3>
          <ul>
            <li><a href="/docs/getting-started/overview/">Overview</a></li>
            <li><a href="/docs/getting-started/install/">Installation</a></li>
            <li><a href="/docs/sql/overview/">SQL Reference</a></li>
            <li><a href="/docs/compatibility/">Compatibility Matrix</a></li>
            <li><a href="/docs/reference/file-format/">RUSTDB01 Format</a></li>
          </ul>
        </div>

        <div class="footer-col">
          <h3>Project</h3>
          <ul>
            <li><a href="/roadmap/">Roadmap</a></li>
            <li><a href="/changelog/">Changelog</a></li>
            <li><a href="/docs/operations/security/">Security Policy</a></li>
            <li><a href="/docs/contributing/development/">Contributing</a></li>
            <li><a href="${REPO_URL}" rel="noopener">GitHub Source</a></li>
          </ul>
        </div>
      </div>

      <div class="footer-bottom">
        <span>RustDB Developer Preview (v0.1.0 / format RUSTDB01 v1). MIT License.</span>
        <span>Pure Rust core engine. No SQLite, MySQL, PostgreSQL, or external DB crates.</span>
      </div>
    </div>
  </footer>

  <script src="/assets/legacy.js" defer></script>
</body>
</html>
`;
}

export function renderHomePage({ manifest, metrics, wasmSizeKb }) {
  const byId = Object.fromEntries(metrics.workloads.map((w) => [w.id, w]));
  const pk = byId["B02-indexed"];
  const seq = byId["B02-seqscan"];
  const ord = byId["B09-ordered"];
  const insMem = byId["B04-insert-memory"];
  const insDisk = byId["B04-insert-disk"];
  const reopen = byId["B14-reopen"];

  const speedup = (pk.median_ops_per_sec / seq.median_ops_per_sec).toFixed(2);
  const maxOps = pk.median_ops_per_sec;
  const pct = (v) => Math.max(1.5, Math.min(100, (v / maxOps) * 100)).toFixed(1);

  const content = `
  <!-- S02: Asymmetrical 5/7 Editorial Hero + Interactive Internals Cutaway -->
  <section class="hero-section">
    <div class="container hero-grid">
      <div class="hero-copy">
        <span class="eyebrow">Developer preview · v0.1.0 · RUSTDB01 v1</span>
        <h1>Data, without the complexity.</h1>
        <p class="hero-lead">
          A pure-Rust relational database engine written from scratch. Inspect every token, execution plan, primary-key lookup, and binary byte from the CLI, embedded Rust, or your browser.
        </p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="/docs/getting-started/install/">Get started</a>
          <a class="btn btn-secondary" href="/playground/">Try SQL in your browser</a>
        </div>
        <div class="hero-meta">
          <span>MIT license</span>
          <span>Pure Rust core</span>
          <span>Zero external DB crates</span>
          <span>macOS / Linux / WebAssembly (${escapeHtml(wasmSizeKb)})</span>
        </div>
      </div>

      <div class="cutaway-panel" aria-label="Interactive RustDB internals cutaway">
        <div class="cutaway-bar">
          <div class="cutaway-tabs" role="tablist" aria-label="Engine internals views">
            <button type="button" class="cutaway-tab" role="tab" aria-selected="true" data-cutaway-tab="query">Query</button>
            <button type="button" class="cutaway-tab" role="tab" aria-selected="false" data-cutaway-tab="index">Index</button>
            <button type="button" class="cutaway-tab" role="tab" aria-selected="false" data-cutaway-tab="storage">Storage</button>
          </div>
          <span class="cutaway-caption">Verified crates/engine runtime trace</span>
        </div>

        <div class="cutaway-body">
          <!-- Tab 1: Query Pipeline + Real EXPLAIN -->
          <div class="cutaway-pane" data-cutaway-pane="query">
            <pre class="cutaway-sql"><span class="kw">EXPLAIN SELECT</span> student_id, full_name <span class="kw">FROM</span> students <span class="kw">WHERE</span> student_id = <span class="num">101</span>;</pre>
            <div class="stage-strip" aria-label="Execution stages">
              <div class="stage-node">
                <span class="stage-num">01</span>
                <span class="stage-name">Lexer</span>
                <span class="stage-detail">12 UTF-8 tokens</span>
              </div>
              <div class="stage-node">
                <span class="stage-num">02</span>
                <span class="stage-name">Parser</span>
                <span class="stage-detail">Typed AST</span>
              </div>
              <div class="stage-node active">
                <span class="stage-num">03</span>
                <span class="stage-name">PK Index</span>
                <span class="stage-detail">O(1) hash probe</span>
              </div>
              <div class="stage-node">
                <span class="stage-num">04</span>
                <span class="stage-name">Result</span>
                <span class="stage-detail">1 row scanned</span>
              </div>
            </div>
            <div class="cutaway-table-wrap">
              <table class="mini-table">
                <thead><tr><th>step</th><th>operator</th><th>details</th></tr></thead>
                <tbody>
                  <tr><td>1</td><td>PrimaryKeyIndexScan</td><td>table='students', index='in-memory PK hash (student_id)', key=101</td></tr>
                  <tr><td>2</td><td>Project</td><td>columns=[student_id, full_name]</td></tr>
                </tbody>
              </table>
            </div>
            <p class="cutaway-note">Run this exact statement live in <a href="/playground/">/playground/</a> or via <code>rustdb-cli exec</code>.</p>
          </div>

          <!-- Tab 2: In-Memory PK Hash Index vs SeqScan -->
          <div class="cutaway-pane" data-cutaway-pane="index" hidden>
            <pre class="cutaway-sql"><span class="cmt">-- Measured 1,000-row dataset (${escapeHtml(manifest.cpu)}, release build, commit ${escapeHtml(manifest.git_commit)})</span>
<span class="kw">SELECT</span> id, title <span class="kw">FROM</span> items <span class="kw">WHERE</span> id = <span class="num">512</span>;  <span class="cmt">-- PrimaryKeyIndexScan (rows_scanned = 1)</span></pre>
            <div class="cutaway-table-wrap">
              <table class="mini-table">
                <thead><tr><th>Plan</th><th>Median ops/s</th><th>p50 latency</th><th>p99 latency</th></tr></thead>
                <tbody>
                  <tr><td>PrimaryKeyIndexScan (hash)</td><td>${fmtOps(pk.median_ops_per_sec)}</td><td>${fmtNum(pk.median_p50_us)} us</td><td>${fmtNum(pk.median_p99_us)} us</td></tr>
                  <tr><td>SeqScan + Filter (non-PK)</td><td>${fmtOps(seq.median_ops_per_sec)}</td><td>${fmtNum(seq.median_p50_us)} us</td><td>${fmtNum(seq.median_p99_us)} us</td></tr>
                </tbody>
              </table>
            </div>
            <p class="cutaway-note">
              <strong>${speedup}x higher throughput</strong> on equality PK lookups today via the rebuilt in-memory <code>HashMap&lt;Value, usize&gt;</code> index. On-disk secondary and range B+ tree indexes are <a href="/roadmap/">planned on the roadmap</a>.
            </p>
          </div>

          <!-- Tab 3: RUSTDB01 Binary Header + Atomic Persist -->
          <div class="cutaway-pane" data-cutaway-pane="storage" hidden>
            <div class="hex-grid" aria-label="RUSTDB01 20-byte file header">
              <div class="hex-cell magic">
                <span class="hex-bytes">52 55 53 54</span>
                <span class="hex-label">0..4 ASCII "RUST"</span>
              </div>
              <div class="hex-cell magic">
                <span class="hex-bytes">44 42 30 31</span>
                <span class="hex-label">4..8 ASCII "DB01"</span>
              </div>
              <div class="hex-cell">
                <span class="hex-bytes">01 00 00 00</span>
                <span class="hex-label">8..12 v1 | flags=0</span>
              </div>
              <div class="hex-cell">
                <span class="hex-bytes">c9 07 00 00 ...</span>
                <span class="hex-label">12..20 payload_len</span>
              </div>
            </div>
            <div class="cutaway-table-wrap">
              <table class="mini-table">
                <thead><tr><th>Commit Step</th><th>NativeFileStore Operation</th></tr></thead>
                <tbody>
                  <tr><td>1. Stage</td><td>Encode complete validated snapshot into sibling temp file</td></tr>
                  <tr><td>2. Flush</td><td><code>file.sync_all()</code> before replacing target path</td></tr>
                  <tr><td>3. Replace</td><td>Atomic OS <code>rename</code> onto target <code>.rdb</code> file</td></tr>
                  <tr><td>4. Dir sync</td><td>Best-effort parent directory sync; OS <code>.lock</code> guard held</td></tr>
                </tbody>
              </table>
            </div>
            <p class="cutaway-note">
              Deterministic little-endian binary encoding with bounded allocations. Read the full byte layout in <a href="/docs/reference/file-format/">RUSTDB01 Format</a>.
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- S03: Quickstart -->
  <section class="section">
    <div class="container two-col">
      <div>
        <span class="eyebrow">Quickstart</span>
        <div class="section-head section-head-compact">
          <h2>Build, create a file, and run your first query.</h2>
          <p>Everything compiles from source with a single Cargo workspace command. No external daemon, no hidden database dependency.</p>
        </div>
        <p class="muted lead-note">
          Prefer to inspect without compiling? Open the <a href="/playground/">Browser Playground</a> to run the compiled WebAssembly build directly in your browser tab, or read the <a href="/docs/getting-started/embedded/">Embedded Rust API guide</a>.
        </p>
      </div>

      <div>
        <div class="code-block">
          <div class="code-block-head"><span>bash (macOS / Linux)</span><button type="button" class="copy-btn" data-copy-code>Copy</button></div>
          <pre>git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked

mkdir -p ./runtime
./target/release/rustdb-cli create ./runtime/demo.rdb
./target/release/rustdb-cli exec ./runtime/demo.rdb "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);"
./target/release/rustdb-cli exec ./runtime/demo.rdb "INSERT INTO items VALUES (1, 'Storage codec');"
./target/release/rustdb-cli exec ./runtime/demo.rdb "EXPLAIN SELECT id, name FROM items WHERE id = 1;"
./target/release/rustdb-cli doctor ./runtime/demo.rdb</pre>
        </div>

        <div class="code-block code-block-flush">
          <div class="code-block-head"><span>verified output</span></div>
          <pre>+------+---------------------+------------------------------------------------------+
| step | operator            | details                                              |
+------+---------------------+------------------------------------------------------+
| 1    | PrimaryKeyIndexScan | table='items', index='in-memory PK hash (id)', key=1 |
| 2    | Project             | columns=[id, name]                                   |
+------+---------------------+------------------------------------------------------+
(2 row(s))</pre>
        </div>
      </div>
    </div>
  </section>

  <!-- S04: Core Capabilities (Honest Verified vs Planned) -->
  <section class="section">
    <div class="container">
      <div class="section-head">
        <span class="eyebrow">Capabilities</span>
        <h2>Built cleanly from scratch, documented without inflation.</h2>
        <p>Every feature listed below is backed by passing automated workspace tests. Unimplemented capabilities are explicitly labeled as planned.</p>
      </div>

      <div class="cap-grid">
        <article class="cap-item">
          <span class="status-pill status-verified">Verified in crates/engine</span>
          <h3>Deterministic Pure-Rust SQL Pipeline</h3>
          <p>Hand-written UTF-8 lexer, recursive-descent parser, strict validator, and query executor with zero silent type coercions.</p>
          <ul class="cap-list">
            <li><code>CREATE TABLE</code>, <code>INSERT</code>, <code>SELECT</code>, <code>UPDATE ... WHERE</code>, <code>DELETE ... WHERE</code></li>
            <li>Compound <code>WHERE</code> with <code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses, and SQL 3-valued <code>NULL</code></li>
            <li><code>ORDER BY ... ASC|DESC</code> (<code>NULLS LAST</code>), <code>LIMIT</code>, <code>OFFSET</code>, and real <code>EXPLAIN</code></li>
          </ul>
          <a href="/docs/sql/overview/">Read SQL Reference</a>
        </article>

        <article class="cap-item">
          <span class="status-pill status-verified">Verified RUSTDB01 v1</span>
          <h3>Atomic Binary File Persistence</h3>
          <p>Original little-endian binary snapshot format engineered directly on Rust <code>std::fs</code> file I/O with explicit allocation bounds.</p>
          <ul class="cap-list">
            <li>Fixed 20-byte <code>RUSTDB01</code> header validated on every open and restore</li>
            <li>Staging temp file + <code>sync_all()</code> + atomic <code>rename</code> + advisory <code>.lock</code></li>
            <li>Verified clean process-restart survival, read-only <code>doctor</code>, and safe <code>backup</code>/<code>restore</code></li>
          </ul>
          <a href="/docs/concepts/durability/">Read Durability Model</a>
        </article>

        <article class="cap-item">
          <span class="status-pill status-verified">Verified CLI &amp; Studio</span>
          <h3>Inspectable Developer Tooling</h3>
          <p>See what the database actually does on every query instead of treating storage and planning as a black box.</p>
          <ul class="cap-list">
            <li><code>rustdb-cli</code> REPL, one-shot <code>exec</code>, script runner, <code>inspect</code>, and structured exit codes (0/2/3/4)</li>
            <li>Loopback <code>127.0.0.1</code> Axum Studio server with SQL editor, schema viewer, and Live Engine Inspector</li>
            <li>Real token counts, scanned row counts, parsed AST JSON, and live binary hex inspection</li>
          </ul>
          <a href="/studio/">Explore Local Studio</a>
        </article>

        <article class="cap-item">
          <span class="status-pill status-verified">Verified WASM (${escapeHtml(wasmSizeKb)})</span>
          <h3>Same Rust Engine in the Browser</h3>
          <p>Compiled from the exact same <code>crates/engine</code> source to <code>wasm32-unknown-unknown</code> via <code>wasm-bindgen</code>.</p>
          <ul class="cap-list">
            <li>Browser-local IndexedDB persistence with cross-tab revision checks</li>
            <li>Export and import native-compatible <code>.rdb</code> snapshots cleanly between browser and CLI</li>
            <li>Zero server database, zero JavaScript SQL reimplementation</li>
          </ul>
          <a href="/playground/">Open Browser Playground</a>
        </article>
      </div>

      <div class="callout mt-24">
        <span class="status-pill status-planned inline-pill">Not yet implemented</span>
        Multi-table SQL <code>JOIN</code>, aggregates (<code>COUNT</code>/<code>SUM</code>/<code>GROUP BY</code>), engine-enforced <code>FOREIGN KEY</code>/<code>UNIQUE</code>, multi-statement <code>BEGIN</code>/<code>COMMIT</code> transactions, write-ahead logging (WAL), and authenticated remote networking are <strong>not yet in the engine</strong>.
        <a href="/docs/compatibility/">View full Compatibility Matrix</a> or <a href="/roadmap/">Roadmap</a>.
      </div>
    </div>
  </section>

  <!-- S05: Studio & Playground Showcase -->
  <section class="section">
    <div class="container">
      <div class="section-head">
        <span class="eyebrow">Workbench &amp; Inspector</span>
        <h2>One interface for native files and browser WebAssembly.</h2>
        <p>Run SQL, browse table schemas, inspect parsed ASTs and live <code>RUSTDB01</code> header bytes, and download portable <code>.rdb</code> backups.</p>
      </div>

      <div class="showcase-frame">
        <div class="showcase-chrome">
          <span>RustDB Workbench · SQL Editor + Live Engine Inspector</span>
          <span>Native 127.0.0.1 or Browser WASM (${escapeHtml(wasmSizeKb)})</span>
        </div>
        <img
          src="/assets/screenshots/workbench_sql_dark.png"
          alt="RustDB Workbench showing the table explorer, SQL query editor, query results grid, and Live Engine Inspector displaying execution trace and RUSTDB01 hex bytes"
          width="1024"
          height="640"
          loading="lazy"
        >
      </div>

      <div class="hero-actions mt-24 mb-0">
        <a class="btn btn-primary" href="/playground/">Launch Browser Playground</a>
        <a class="btn btn-secondary" href="/studio/">Run Studio Locally</a>
      </div>
    </div>
  </section>

  <!-- S06: Interactive Architecture Inspector -->
  <section class="section">
    <div class="container">
      <div class="section-head">
        <span class="eyebrow">Architecture</span>
        <h2>Every query stage is a small, readable Rust module.</h2>
        <p>Select any stage below to inspect its responsibility and source file inside <code>crates/engine/src/</code>.</p>
      </div>

      <div class="arch-flow" role="group" aria-label="RustDB query execution stages">
        <button
          type="button"
          class="arch-btn"
          data-arch-step="1"
          aria-pressed="true"
          data-arch-title="01. SQL Input &amp; Single-Statement Guard"
          data-arch-desc="Accepts one UTF-8 SQL statement per execution call from the CLI, embedded Rust API, loopback HTTP server, or WebAssembly bridge. Stacked multi-statement injection payloads are rejected structurally before validation."
          data-arch-src="Source: crates/engine/src/executor.rs (Engine::execute)"
        >
          <strong>01. SQL Input</strong>
          <span>UTF-8 single stmt</span>
        </button>

        <button
          type="button"
          class="arch-btn"
          data-arch-step="2"
          aria-pressed="false"
          data-arch-title="02. Hand-Written SQL Lexer"
          data-arch-desc="Scans keywords, lowercase-normalized identifiers, exact i64 integer literals, single-quoted UTF-8 strings with '' escapes, comments, and operators while attaching byte spans to every token for clear diagnostics."
          data-arch-src="Source: crates/engine/src/lexer.rs"
        >
          <strong>02. Lexer</strong>
          <span>lexer.rs</span>
        </button>

        <button
          type="button"
          class="arch-btn"
          data-arch-step="3"
          aria-pressed="false"
          data-arch-title="03. Recursive-Descent Parser &amp; AST"
          data-arch-desc="Builds strongly typed AST nodes for CREATE TABLE, INSERT, SELECT (compound WHERE precedence, ORDER BY, LIMIT/OFFSET), UPDATE, DELETE, and EXPLAIN with MAX_PREDICATE_DEPTH = 32 recursion protection."
          data-arch-src="Source: crates/engine/src/parser.rs + ast.rs"
        >
          <strong>03. Parser / AST</strong>
          <span>parser.rs</span>
        </button>

        <button
          type="button"
          class="arch-btn"
          data-arch-step="4"
          aria-pressed="false"
          data-arch-title="04. Schema &amp; Constraint Validator"
          data-arch-desc="Verifies table and column names, enforces strict INTEGER/TEXT/BOOLEAN types (no implicit string-to-int casts), validates NOT NULL and PRIMARY KEY rules, and evaluates SQL three-valued NULL logic."
          data-arch-src="Source: crates/engine/src/validate.rs"
        >
          <strong>04. Validator</strong>
          <span>validate.rs</span>
        </button>

        <button
          type="button"
          class="arch-btn"
          data-arch-step="5"
          aria-pressed="false"
          data-arch-title="05. Executor &amp; In-Memory PK Hash Index"
          data-arch-desc="Probes each table's in-memory HashMap&lt;Value, usize&gt; in O(1) for primary-key equality predicates (PrimaryKeyIndexScan), falls back to SeqScan for general predicates, sorts stably (NULLS LAST), and produces QueryTrace diagnostics."
          data-arch-src="Source: crates/engine/src/executor.rs + catalog.rs"
        >
          <strong>05. Executor</strong>
          <span>executor.rs</span>
        </button>

        <button
          type="button"
          class="arch-btn"
          data-arch-step="6"
          aria-pressed="false"
          data-arch-title="06. RUSTDB01 Binary Codec &amp; Atomic Storage"
          data-arch-desc="Serializes mutated candidate snapshots into little-endian RUSTDB01 v1 bytes, writes to a sibling temporary file, calls sync_all(), atomically renames over the .rdb file, and keeps in-memory state unchanged if persistence fails."
          data-arch-src="Source: crates/engine/src/codec.rs + storage.rs"
        >
          <strong>06. RUSTDB01</strong>
          <span>codec.rs + storage.rs</span>
        </button>
      </div>

      <div class="arch-detail" aria-live="polite">
        <h3 id="arch-detail-title">01. SQL Input &amp; Single-Statement Guard</h3>
        <p id="arch-detail-desc">Accepts one UTF-8 SQL statement per execution call from the CLI, embedded Rust API, loopback HTTP server, or WebAssembly bridge. Stacked multi-statement injection payloads are rejected structurally before validation.</p>
        <p id="arch-detail-src" class="mono muted arch-src-line">Source: crates/engine/src/executor.rs (Engine::execute)</p>
      </div>
    </div>
  </section>

  <!-- S07: Performance, Measured Openly -->
  <section class="section">
    <div class="container">
      <div class="section-head">
        <span class="eyebrow">Open Benchmarks</span>
        <h2>Performance, measured openly.</h2>
        <p>All numbers below come directly from <code>./benchmarks/run.sh</code> on release binaries with a deterministic seed, including honest whole-snapshot disk write latency.</p>
      </div>

      <div class="bench-bars" aria-label="Measured throughput comparison (linear scale)">
        <div>
          <div class="bench-row-head">
            <span><strong>PrimaryKeyIndexScan</strong> (1,000-row PK equality lookup)</span>
            <span class="mono"><strong>${fmtOps(pk.median_ops_per_sec)} ops/s</strong> · p50 ${fmtNum(pk.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill" width="${pct(pk.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>

        <div>
          <div class="bench-row-head">
            <span><strong>SeqScan + Filter</strong> (1,000-row non-PK equality lookup)</span>
            <span class="mono">${fmtOps(seq.median_ops_per_sec)} ops/s · p50 ${fmtNum(seq.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill muted" width="${pct(seq.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>

        <div>
          <div class="bench-row-head">
            <span><strong>Compound WHERE + ORDER BY DESC LIMIT 20</strong></span>
            <span class="mono">${fmtOps(ord.median_ops_per_sec)} ops/s · p50 ${fmtNum(ord.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill muted" width="${pct(ord.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>

        <div>
          <div class="bench-row-head">
            <span><strong>Single-row INSERT (MemoryStore, ephemeral)</strong></span>
            <span class="mono">${fmtOps(insMem.median_ops_per_sec)} ops/s · p50 ${fmtNum(insMem.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill muted" width="${pct(insMem.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>

        <div>
          <div class="bench-row-head">
            <span><strong>Database Reopen (decode 56 KB RUSTDB01 + rebuild PK index)</strong></span>
            <span class="mono">${fmtOps(reopen.median_ops_per_sec)} ops/s · p50 ${fmtNum(reopen.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill muted" width="${pct(reopen.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>

        <div>
          <div class="bench-row-head">
            <span><strong>Single-row INSERT (NativeFileStore atomic whole-snapshot + sync_all)</strong></span>
            <span class="mono">${fmtNum(insDisk.median_ops_per_sec, 1)} ops/s · p50 ${fmtNum(insDisk.median_p50_us)} us</span>
          </div>
          <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill muted" width="${pct(insDisk.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
        </div>
      </div>

      <p class="mono muted bench-meta-line">
        Environment: ${escapeHtml(manifest.cpu)} (${manifest.logical_cores} cores), ${escapeHtml(manifest.os)}/${escapeHtml(manifest.arch)}, ${escapeHtml(manifest.rustc_version)}, release profile, commit <code>${escapeHtml(manifest.git_commit)}</code>, seed <code>${manifest.seed}</code>, ${manifest.repeats} repeats + warmup. Whole-snapshot disk inserts rewrite and sync the full file per statement until WAL/page storage ships.
      </p>

      <div class="hero-actions mb-0">
        <a class="btn btn-secondary" href="/benchmarks/">Read full benchmark report &amp; raw JSON</a>
      </div>
    </div>
  </section>

  <!-- S08: Honest Use Cases -->
  <section class="section">
    <div class="container">
      <div class="section-head">
        <span class="eyebrow">Where RustDB Fits Today</span>
        <h2>Honest workloads for Developer Preview.</h2>
        <p>Focused on scenarios supported and tested right now, not aspirational production claims.</p>
      </div>

      <div class="use-grid">
        <article class="use-card">
          <h3>Inspecting DBMS Internals</h3>
          <p>Study a clean, self-contained SQL lexer, recursive-descent parser, validator, executor, and binary file codec with live AST and byte inspection.</p>
        </article>
        <article class="use-card">
          <h3>Local Embedded Rust Prototyping</h3>
          <p>Embed <code>rustdb-engine</code> in small local Rust tools or deterministic in-memory unit tests without C toolchains or external services.</p>
        </article>
        <article class="use-card">
          <h3>Zero-Install Browser SQL Sandbox</h3>
          <p>Demonstrate relational constraints, <code>EXPLAIN</code> plans, and portable binary <code>.rdb</code> snapshots directly inside any browser tab via WebAssembly.</p>
        </article>
      </div>
    </div>
  </section>

  <!-- S09: Documentation Invitation -->
  <section class="section-tight">
    <div class="container">
      <div class="section-head section-head-tight">
        <span class="eyebrow">Documentation</span>
        <h2>Start with one query.</h2>
        <p>Searchable reference documentation covering installation, SQL grammar, binary layout, limits, and local tooling.</p>
      </div>

      <div class="docs-links-row">
        <a class="doc-tile" href="/docs/getting-started/first-query/">
          <strong>Quickstart</strong>
          <span>Create a .rdb file, run SQL, and inspect EXPLAIN output.</span>
        </a>
        <a class="doc-tile" href="/docs/sql/overview/">
          <strong>SQL Reference</strong>
          <span>Exact grammar, types, 3-valued NULL, ORDER BY, and error codes.</span>
        </a>
        <a class="doc-tile" href="/docs/compatibility/">
          <strong>Compatibility Matrix</strong>
          <span>Clear table of Supported, Partial, and Unsupported SQL features.</span>
        </a>
        <a class="doc-tile" href="/docs/concepts/architecture/">
          <strong>Architecture</strong>
          <span>How the lexer, parser, PK hash index, and RUSTDB01 codec fit together.</span>
        </a>
      </div>
    </div>
  </section>
`;

  return renderLayout({
    title: "RustDB",
    description:
      "RustDB is a developer-preview pure-Rust relational database engine built from scratch with a deterministic SQL pipeline, primary-key hash index, RUSTDB01 binary storage, and WebAssembly playground.",
    activeNav: "",
    canonicalPath: "/",
    content,
  });
}

function renderDocsSidebar(currentSlug) {
  const pageMap = new Map(DOC_PAGES.map((p) => [p.slug, p]));
  const groupsHtml = DOC_GROUPS.map((group) => {
    const items = group.slugs
      .map((slug) => {
        const page = pageMap.get(slug);
        if (!page) return "";
        const active = slug === currentSlug ? ' aria-current="page"' : "";
        return `<li><a href="/docs/${slug}/"${active}>${escapeHtml(page.title)}</a></li>`;
      })
      .join("");
    return `<div class="docs-nav-group"><h3>${escapeHtml(group.label)}</h3><ul>${items}</ul></div>`;
  }).join("");

  return `<aside class="docs-sidebar" id="docs-sidebar" aria-label="Documentation navigation">
    <div class="docs-search-box">
      <label class="sr-only" for="docs-search-input">Search documentation</label>
      <input
        type="search"
        id="docs-search-input"
        class="docs-search-input"
        placeholder="Search docs (press /)"
        autocomplete="off"
      >
      <div id="docs-search-results" class="docs-search-results" hidden aria-live="polite"></div>
    </div>
    ${groupsHtml}
  </aside>`;
}

export function renderDocsIndexPage() {
  const pageMap = new Map(DOC_PAGES.map((p) => [p.slug, p]));
  const sectionsHtml = DOC_GROUPS.map((group) => {
    const cards = group.slugs
      .map((slug) => {
        const p = pageMap.get(slug);
        if (!p) return "";
        return `<a class="doc-tile" href="/docs/${p.slug}/">
          <strong>${escapeHtml(p.title)}</strong>
          <span>${escapeHtml(p.description)}</span>
        </a>`;
      })
      .join("");
    return `<h2 id="${escapeHtml(group.id)}">${escapeHtml(group.label)}</h2>
      <div class="docs-index-grid">${cards}</div>`;
  }).join("");

  const content = `
  <div class="container">
    <div class="docs-shell">
      ${renderDocsSidebar("")}
      <article class="docs-article prose">
        <button type="button" class="icon-btn docs-mobile-toggle" data-docs-nav-toggle aria-expanded="false" aria-controls="docs-sidebar">
          Toggle docs menu
        </button>
        <span class="eyebrow">Documentation Portal</span>
        <h1>RustDB Documentation</h1>
        <p class="doc-lead">Complete, source-verified reference for RustDB Developer Preview (v0.1.0 / format <code>RUSTDB01</code> v1). Press <code>/</code> to search across all ${DOC_PAGES.length} pages.</p>
        <div class="callout">
          <strong>Need an immediate hands-on test?</strong> Open the <a href="/playground/">Browser Playground</a> to execute queries on the compiled WebAssembly engine, or follow <a href="/docs/getting-started/install/">Installation</a> to build native binaries from source.
        </div>
        ${sectionsHtml}
      </article>
      <aside class="docs-toc" aria-label="On this page">
        <h3>Sections</h3>
        <ul>
          ${DOC_GROUPS.map((g) => `<li><a href="#${escapeHtml(g.id)}">${escapeHtml(g.label)}</a></li>`).join("")}
        </ul>
      </aside>
    </div>
  </div>`;

  return renderLayout({
    title: "Documentation",
    description: "Complete source-verified documentation for RustDB Developer Preview: quickstart, SQL reference, compatibility matrix, RUSTDB01 file format, CLI, and WebAssembly.",
    activeNav: "docs",
    canonicalPath: "/docs/",
    content,
  });
}

export function renderDocPage(page, prevPage, nextPage, renderedBody) {
  const headings = extractHeadings(renderedBody);
  const tocHtml =
    headings.length > 0
      ? `<aside class="docs-toc" aria-label="On this page">
          <h3>On this page</h3>
          <ul>${headings.map((h) => `<li><a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`).join("")}</ul>
        </aside>`
      : `<aside class="docs-toc" aria-label="Related links">
          <h3>Related</h3>
          <ul>
            <li><a href="/playground/">Browser Playground</a></li>
            <li><a href="/docs/compatibility/">Compatibility Matrix</a></li>
            <li><a href="/benchmarks/">Benchmarks</a></li>
          </ul>
        </aside>`;

  const pagerHtml = `<nav class="docs-pager" aria-label="Documentation pagination">
    ${
      prevPage
        ? `<a class="pager-link prev" href="/docs/${prevPage.slug}/">
            <span class="pager-label">Previous</span>
            <strong>${escapeHtml(prevPage.title)}</strong>
          </a>`
        : `<div></div>`
    }
    ${
      nextPage
        ? `<a class="pager-link next" href="/docs/${nextPage.slug}/">
            <span class="pager-label">Next</span>
            <strong>${escapeHtml(nextPage.title)}</strong>
          </a>`
        : `<div></div>`
    }
  </nav>`;

  const content = `
  <div class="container">
    <div class="docs-shell">
      ${renderDocsSidebar(page.slug)}
      <article class="docs-article prose">
        <button type="button" class="icon-btn docs-mobile-toggle" data-docs-nav-toggle aria-expanded="false" aria-controls="docs-sidebar">
          Toggle docs menu
        </button>
        <nav class="breadcrumbs" aria-label="Breadcrumb">
          <a href="/">Home</a>
          <span aria-hidden="true">/</span>
          <a href="/docs/">Docs</a>
          <span aria-hidden="true">/</span>
          <span>${escapeHtml(page.section)}</span>
        </nav>
        <h1>${escapeHtml(page.title)}</h1>
        <p class="doc-lead">${escapeHtml(page.description)}</p>
        <div class="docs-meta-bar">
          <span>Audience: ${escapeHtml(page.audience)}</span>
          <span>Status: ${escapeHtml(page.status)}</span>
        </div>
        ${renderedBody}
        ${pagerHtml}
      </article>
      ${tocHtml}
    </div>
  </div>`;

  return renderLayout({
    title: `${page.title} - Docs`,
    description: page.description,
    activeNav: "docs",
    canonicalPath: `/docs/${page.slug}/`,
    content,
  });
}

export function renderBenchmarksPage({ manifest, metrics, correctness }) {
  const maxOps = Math.max(...metrics.workloads.map((w) => w.median_ops_per_sec));
  const pct = (v) => Math.max(1.5, Math.min(100, (v / maxOps) * 100)).toFixed(1);

  const barRows = metrics.workloads
    .map(
      (w) => `<div>
      <div class="bench-row-head">
        <span><strong>${escapeHtml(w.id)}</strong> · ${escapeHtml(w.name)}</span>
        <span class="mono"><strong>${fmtNum(w.median_ops_per_sec, w.median_ops_per_sec < 1000 ? 1 : 0)} ops/s</strong> · p50 ${fmtNum(w.median_p50_us)} us · p99 ${fmtNum(w.median_p99_us)} us</span>
      </div>
      <svg class="bench-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><rect class="bench-bar-bg" width="100" height="12" rx="1.5"/><rect class="bench-bar-fill${w.id === "B02-indexed" ? "" : " muted"}" width="${pct(w.median_ops_per_sec)}" height="12" rx="1.5"/></svg>
    </div>`
    )
    .join("");

  const tableRows = metrics.workloads
    .map(
      (w) => `<tr>
      <td class="mono"><strong>${escapeHtml(w.id)}</strong></td>
      <td>${escapeHtml(w.name)}<br><span class="muted cell-sub">${escapeHtml(w.durability)}</span></td>
      <td class="mono">${escapeHtml(w.plan_operator)}</td>
      <td class="mono">${w.dataset_rows.toLocaleString("en-US")} (${w.snapshot_bytes.toLocaleString("en-US")} B)</td>
      <td class="mono"><strong>${fmtNum(w.median_ops_per_sec, 1)}</strong></td>
      <td class="mono">${fmtNum(w.median_p50_us)}</td>
      <td class="mono">${fmtNum(w.median_p95_us)}</td>
      <td class="mono">${fmtNum(w.median_p99_us)}</td>
    </tr>`
    )
    .join("");

  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">Reproducible Release Benchmarks</span>
      <h1>Measured openly, including write costs.</h1>
      <p>Every figure on this page is generated directly from <code>benchmarks/results/latest/metrics.json</code> produced by <code>./benchmarks/run.sh</code> on release binaries with correctness verification enabled.</p>
    </div>
  </section>

  <section class="page-body">
    <div class="container prose prose-wide">
      <h2 id="summary" class="first-heading">Throughput Overview (Linear Scale, 0 Baseline)</h2>
      <div class="bench-bars">${barRows}</div>

      <h2 id="metrics-table">Full Workload Metrics (Median of ${manifest.repeats} Repeats + Warmup)</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Workload &amp; Durability Mode</th>
              <th>Plan Operator</th>
              <th>Dataset (File Size)</th>
              <th>Median ops/s</th>
              <th>p50 (us)</th>
              <th>p95 (us)</th>
              <th>p99 (us)</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>

      <div class="callout">
        <strong>Honest bottleneck note:</strong> Single-statement durable inserts on <code>NativeFileStore</code> (<code>B04-insert-disk</code>) measure <code>${fmtNum(metrics.workloads.find((w) => w.id === "B04-insert-disk").median_ops_per_sec, 1)} ops/s</code> because every mutation encodes and <code>sync_all()</code>-flushes a complete atomic <code>RUSTDB01</code> snapshot before renaming. Write-ahead logging (WAL) and incremental page storage are planned on the <a href="/roadmap/">Roadmap</a>.
      </div>

      <h2 id="environment">Hardware &amp; Build Manifest</h2>
      <div class="table-wrap">
        <table class="data-table">
          <tbody>
            <tr><th>Engine Version &amp; Commit</th><td class="mono">${escapeHtml(manifest.engine)} ${escapeHtml(manifest.version)} · commit ${escapeHtml(manifest.git_commit)}</td></tr>
            <tr><th>Compiler &amp; Profile</th><td class="mono">${escapeHtml(manifest.rustc_version)} · --${escapeHtml(manifest.build_profile)}</td></tr>
            <tr><th>Host Hardware</th><td class="mono">${escapeHtml(manifest.cpu)} (${manifest.logical_cores} logical cores) · ${escapeHtml(manifest.os)}/${escapeHtml(manifest.arch)}</td></tr>
            <tr><th>Seed &amp; Methodology</th><td class="mono">seed=${manifest.seed}, ${manifest.repeats} timed repeats after untimed warmup, correctness.all_passed=${String(correctness.all_passed)}</td></tr>
            <tr><th>Raw Artifacts</th><td class="mono"><a href="/benchmarks/raw/manifest.json">manifest.json</a> · <a href="/benchmarks/raw/metrics.json">metrics.json</a> · <a href="/benchmarks/raw/correctness.json">correctness.json</a></td></tr>
          </tbody>
        </table>
      </div>

      <h2 id="comparators">External Database Comparators</h2>
      <p>RustDB does not publish invented or unmatched comparisons against other database engines. External engines were not executed in this benchmark run and are marked transparently below:</p>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Database</th><th>Status in This Run</th><th>Reason</th></tr></thead>
          <tbody>
            <tr><td>SQLite / PostgreSQL / MySQL</td><td>Not executed</td><td>Matched single-machine runs with identical durability flags and SQL workload subset have not been run yet.</td></tr>
            <tr><td>Redis</td><td>Not applicable</td><td>Key-value store rather than a typed relational SQL engine.</td></tr>
          </tbody>
        </table>
      </div>

      <h2 id="reproduce">Reproduce Locally</h2>
      <div class="code-block">
        <div class="code-block-head"><span>bash</span><button type="button" class="copy-btn" data-copy-code>Copy</button></div>
        <pre>git clone ${REPO_URL}.git
cd RustDB
./benchmarks/run.sh</pre>
      </div>
    </div>
  </section>`;

  return renderLayout({
    title: "Benchmarks",
    description: "Reproducible release benchmarks for RustDB Developer Preview with hardware manifest, latency percentiles, honest whole-snapshot write cost, and raw JSON artifacts.",
    activeNav: "benchmarks",
    canonicalPath: "/benchmarks/",
    content,
  });
}

export function renderDownloadsPage({ wasmSizeKb }) {
  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">Downloads &amp; Build</span>
      <h1>Build verified native binaries from source.</h1>
      <p>RustDB Developer Preview is currently distributed via verified Cargo source builds and the live WebAssembly playground. Package registries (crates.io, Homebrew, Docker) are not published yet.</p>
    </div>
  </section>

  <section class="page-body">
    <div class="container prose prose-medium">
      <h2 id="source-build" class="first-heading">1. Build from Source (Recommended)</h2>
      <div class="code-block">
        <div class="code-block-head"><span>bash (macOS / Linux)</span><button type="button" class="copy-btn" data-copy-code>Copy</button></div>
        <pre>git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked

./target/release/rustdb-cli --version
./target/release/rustdb-cli doctor
./target/release/rustdb-server --version</pre>
      </div>

      <h2 id="package-archive">2. Create a Local SHA-256 Release Archive</h2>
      <p>To package compiled <code>rustdb-cli</code> and <code>rustdb-server</code> binaries with license notices and SHA-256 checksums for offline sharing or air-gapped testing:</p>
      <div class="code-block">
        <div class="code-block-head"><span>bash</span><button type="button" class="copy-btn" data-copy-code>Copy</button></div>
        <pre>./scripts/package-release.sh
# Writes archive + SHA256SUMS.txt under dist-release/ (untracked)</pre>
      </div>

      <h2 id="platforms">Verified Platform Matrix</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Target</th><th>Verification Status</th><th>Artifacts Built</th></tr></thead>
          <tbody>
            <tr><td><strong>macOS arm64</strong> (Apple Silicon)</td><td><span class="status-pill status-verified table-pill">Verified locally</span></td><td><code>rustdb-cli</code>, <code>rustdb-server</code>, <code>rustdb-wasm</code></td></tr>
            <tr><td><strong>Linux x86_64</strong> (Ubuntu)</td><td><span class="status-pill status-verified table-pill">Verified in GitHub Actions CI</span></td><td><code>rustdb-cli</code>, <code>rustdb-server</code>, workspace tests + Clippy</td></tr>
            <tr><td><strong>Browser WebAssembly</strong></td><td><span class="status-pill status-verified table-pill">Verified (${escapeHtml(wasmSizeKb)})</span></td><td>Live at <a href="/playground/">/playground/</a></td></tr>
            <tr><td><strong>Windows x86_64</strong></td><td><span class="status-pill status-planned table-pill">Standard Cargo conventions</span></td><td>Documented source build; not directly executed on a Windows host yet</td></tr>
          </tbody>
        </table>
      </div>

      <h2 id="not-published">Distribution Channels Not Yet Published</h2>
      <p>RustDB does not yet publish packages to <code>crates.io</code>, Homebrew, Debian/Ubuntu apt, or Docker Hub. Always verify commands against this page or <a href="${REPO_URL}" rel="noopener">GitHub Releases / main branch</a>.</p>
    </div>
  </section>`;

  return renderLayout({
    title: "Downloads",
    description: "Build RustDB native CLI and Studio server binaries from source with Cargo, create SHA-256 archives, or run the WebAssembly playground.",
    activeNav: "downloads",
    canonicalPath: "/downloads/",
    content,
  });
}

export function renderStudioPage({ wasmSizeKb }) {
  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">RustDB Studio</span>
      <h1>Inspect schemas, SQL traces, and binary bytes locally.</h1>
      <p>Run the exact same workbench against a real local <code>.rdb</code> file on <code>127.0.0.1</code>, or evaluate it immediately in Browser WebAssembly mode.</p>
    </div>
  </section>

  <section class="page-body">
    <div class="container prose prose-studio">
      <div class="hero-actions mt-0">
        <a class="btn btn-primary" href="/playground/">Open Browser Playground (${escapeHtml(wasmSizeKb)} WASM)</a>
        <a class="btn btn-secondary" href="/docs/getting-started/server/">Read Local Server Docs</a>
      </div>

      <h2 id="start-local">Run Against a Native .rdb File</h2>
      <div class="code-block">
        <div class="code-block-head"><span>bash</span><button type="button" class="copy-btn" data-copy-code>Copy</button></div>
        <pre>./target/release/rustdb-server --db ./runtime/studio.rdb --port 3030 --web-dir ./web --seed-if-missing
# Open http://127.0.0.1:3030</pre>
      </div>

      <h2 id="screenshots">Verified Studio Views</h2>
      <div class="showcase-frame mb-24">
        <div class="showcase-chrome">
          <span>Dark Theme · SQL Editor + Live Engine Inspector</span>
          <span>1024x640 verified capture</span>
        </div>
        <img src="/assets/screenshots/workbench_sql_dark.png" alt="RustDB Studio dark theme workbench" width="1024" height="640" loading="lazy">
      </div>

      <div class="showcase-frame">
        <div class="showcase-chrome">
          <span>Light Theme · Full Contrast Parity</span>
          <span>1024x640 verified capture</span>
        </div>
        <img src="/assets/screenshots/workbench_sql_light.png" alt="RustDB Studio light theme workbench" width="1024" height="640" loading="lazy">
      </div>
    </div>
  </section>`;

  return renderLayout({
    title: "Studio",
    description: "Run the RustDB Studio workbench locally against native .rdb files or try the browser WebAssembly playground.",
    activeNav: "studio",
    canonicalPath: "/studio/",
    content,
  });
}

export function renderRoadmapPage() {
  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">Public Roadmap</span>
      <h1>Verified progress and upcoming architecture work.</h1>
      <p>Capabilities move into <strong>Now (Verified)</strong> only after passing automated workspace tests, Clippy, and verification scripts.</p>
    </div>
  </section>

  <section class="page-body">
    <div class="container prose prose-medium">
      <h2 id="now" class="first-heading">Now (Verified in Developer Preview)</h2>
      <ul>
        <li>Pure-Rust SQL lexer, recursive-descent parser, strict type validator, and executor (<code>crates/engine</code>)</li>
        <li>Compound <code>WHERE</code> (<code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses, SQL 3-valued <code>NULL</code>), <code>ORDER BY</code> (<code>NULLS LAST</code>), <code>LIMIT</code>/<code>OFFSET</code>, and real <code>EXPLAIN</code></li>
        <li>In-memory primary-key hash lookup index (<code>PrimaryKeyIndexScan</code>) with O(1) point lookups and O(1) insert PK uniqueness checks</li>
        <li>Deterministic <code>RUSTDB01</code> v1 binary storage with atomic temp-file replacement, <code>sync_all()</code>, OS advisory locking, and safe backup/restore</li>
        <li>Developer CLI with <code>--version</code>, read-only <code>doctor</code>, structured exit codes (0/2/3/4), loopback Studio server, and WebAssembly playground</li>
        <li>Reproducible release benchmark harness (<code>./benchmarks/run.sh</code>) and public searchable documentation portal</li>
      </ul>

      <h2 id="next">Next (Planned Engine Milestones)</h2>
      <ul>
        <li>Write-ahead logging (WAL) and incremental page storage to eliminate whole-snapshot write amplification on single-row disk writes</li>
        <li>Engine-enforced <code>FOREIGN KEY</code> and <code>UNIQUE</code> constraints (moving integrity checks currently in <code>UniversityService</code> into core SQL)</li>
        <li>Multi-statement <code>BEGIN</code> / <code>COMMIT</code> / <code>ROLLBACK</code> transactions</li>
        <li>Inner/left <code>JOIN</code> execution and core aggregates (<code>COUNT</code>, <code>SUM</code>, <code>MIN</code>, <code>MAX</code>, <code>GROUP BY</code>)</li>
      </ul>

      <h2 id="later">Later (Proposed Future Work)</h2>
      <ul>
        <li>Persistent on-disk B+ tree indexes for range scans and secondary columns</li>
        <li>Authenticated remote client/server protocol and prebuilt multi-platform release binaries via GitHub Releases</li>
        <li>Dedicated crash-injection and fuzzing test suites for storage recovery verification</li>
      </ul>
    </div>
  </section>`;

  return renderLayout({
    title: "Roadmap",
    description: "Public engineering roadmap for RustDB separating verified Developer Preview capabilities from planned engine milestones.",
    activeNav: "roadmap",
    canonicalPath: "/roadmap/",
    content,
  });
}

export function renderChangelogPage({ wasmSizeKb }) {
  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">Changelog</span>
      <h1>Release history.</h1>
      <p>Every entry reflects real commits and verified capabilities in the RustDB repository.</p>
    </div>
  </section>

  <section class="page-body">
    <div class="container prose prose-medium">
      <h2 id="v0-2-0-dev" class="first-heading">v0.2.0-dev (Developer Preview Upgrade)</h2>
      <ul>
        <li><strong>Engine SQL &amp; Indexing:</strong> Added in-memory primary-key hash index (<code>PrimaryKeyIndexScan</code>), compound <code>WHERE</code> (<code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses, SQL 3-valued <code>NULL</code>), <code>ORDER BY</code> (<code>NULLS LAST</code>), <code>LIMIT</code>/<code>OFFSET</code>, and real <code>EXPLAIN</code> execution plans while preserving 100% <code>RUSTDB01</code> v1 file compatibility.</li>
        <li><strong>CLI &amp; Server UX:</strong> Added <code>--version</code>/<code>-V</code>, read-only <code>rustdb-cli doctor [db_path]</code>, structured exit codes (<code>0</code>/<code>2</code>/<code>3</code>/<code>4</code>), and <code>--seed-if-empty</code> alias on <code>rustdb-server</code>.</li>
        <li><strong>Benchmarks:</strong> Added reproducible release harness (<code>crates/engine/examples/bench_harness.rs</code> and <code>./benchmarks/run.sh</code>) publishing raw JSON artifacts and honest whole-snapshot disk insert latency.</li>
        <li><strong>Product Site &amp; Docs Portal:</strong> Launched editorial landing page, searchable ${DOC_PAGES.length}-page documentation portal, open benchmark report, and integrated Browser Playground (<code>${escapeHtml(wasmSizeKb)}</code> WebAssembly).</li>
        <li><strong>Governance:</strong> Added <code>ROADMAP.md</code>, <code>CHANGELOG.md</code>, <code>SECURITY.md</code>, <code>CONTRIBUTING.md</code>, and <code>THIRD_PARTY_NOTICES.md</code>.</li>
      </ul>

      <h2 id="v0-1-0">v0.1.0 (Initial Public Prototype)</h2>
      <ul>
        <li>Initial pure-Rust relational engine: UTF-8 lexer, recursive-descent parser, validator, executor, and original <code>RUSTDB01</code> v1 binary persistence.</li>
        <li>Core SQL support: <code>CREATE TABLE</code>, <code>INSERT INTO</code>, <code>SELECT</code>, single-predicate <code>WHERE</code>, <code>UPDATE ... WHERE</code>, <code>DELETE ... WHERE</code>, <code>PRIMARY KEY</code>, and <code>NOT NULL</code>.</li>
        <li>Native <code>rustdb-cli</code>, loopback <code>rustdb-server</code> Studio UI, 4-table synthetic University Records demo, standalone MySQL comparison scripts, and initial WebAssembly + IndexedDB deployment.</li>
      </ul>
    </div>
  </section>`;

  return renderLayout({
    title: "Changelog",
    description: "Verified release history and developer preview updates for RustDB.",
    activeNav: "changelog",
    canonicalPath: "/changelog/",
    content,
  });
}

export function renderNotFoundPage() {
  const content = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">HTTP 404</span>
      <h1>Page not found.</h1>
      <p>The page you requested does not exist on this site. Try the documentation portal, benchmarks, or live WebAssembly playground.</p>
      <div class="hero-actions mt-24 mb-0">
        <a class="btn btn-primary" href="/">Return home</a>
        <a class="btn btn-secondary" href="/docs/">Browse documentation</a>
        <a class="btn btn-secondary" href="/playground/">Open Playground</a>
      </div>
    </div>
  </section>`;

  return renderLayout({
    title: "Page Not Found",
    description: "The requested RustDB page could not be found.",
    activeNav: "",
    canonicalPath: "/404.html",
    content,
  });
}
