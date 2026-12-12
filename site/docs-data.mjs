// Verified documentation portal pages for RustDB Developer Preview (v0.1.0 / v0.2.0-dev).
// Every command, flag, SQL form, error code, and limitation reflects audited source code.

export const DOC_GROUPS = [
  {
    id: "getting-started",
    label: "Getting Started",
    slugs: [
      "getting-started/overview",
      "getting-started/install",
      "getting-started/first-query",
      "getting-started/restart",
      "getting-started/embedded",
      "getting-started/server",
      "getting-started/playground",
      "getting-started/studio",
    ],
  },
  {
    id: "concepts",
    label: "Core Concepts",
    slugs: [
      "concepts/architecture",
      "concepts/storage",
      "concepts/durability",
      "concepts/browser-storage",
    ],
  },
  {
    id: "sql",
    label: "SQL Reference",
    slugs: [
      "sql/overview",
      "sql/types",
      "sql/create-table",
      "sql/insert",
      "sql/select",
      "sql/where",
      "sql/update-delete",
      "sql/explain",
      "sql/errors",
    ],
  },
  {
    id: "reference",
    label: "Reference & Compatibility",
    slugs: [
      "compatibility",
      "reference/cli",
      "reference/file-format",
      "reference/http-api",
      "reference/wasm-api",
    ],
  },
  {
    id: "guides",
    label: "Guides & Operations",
    slugs: [
      "guides/university-demo",
      "guides/backup-restore",
      "guides/from-mysql",
      "operations/local-server",
      "operations/security",
      "contributing/development",
    ],
  },
];

export const DOC_PAGES = [
  {
    slug: "getting-started/overview",
    section: "Getting Started",
    title: "Overview",
    description: "Understand what RustDB implements today and pick the right execution mode.",
    audience: "New developers",
    status: "Verified (Developer Preview)",
    body: `
<p>RustDB is a developer-preview relational database engine written from scratch in pure Rust. It implements its own UTF-8 SQL lexer, recursive-descent parser, typed AST, validator, executor, in-memory primary-key hash index, and original binary snapshot storage format (<code>RUSTDB01</code> v1) without wrapping SQLite, MySQL, PostgreSQL, or an embedded key-value crate.</p>

<div class="callout"><strong>Maturity notice:</strong> RustDB is a <strong>Developer Preview</strong>. It is suitable for learning database internals, local embedded prototyping, and synthetic SQL experiments. It is not certified for production financial or multi-tenant workloads.</div>

<h2 id="modes">Choose an Execution Mode</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Mode</th><th>Binary / Package</th><th>Storage Backend</th><th>Best For</th></tr></thead>
<tbody>
<tr><td><strong>Native CLI &amp; REPL</strong></td><td><code>rustdb-cli</code></td><td>Local <code>.rdb</code> file (<code>NativeFileStore</code>)</td><td>Scripting, inspection, backup/restore, restart verification</td></tr>
<tr><td><strong>Embedded Rust Library</strong></td><td><code>rustdb-engine</code></td><td><code>NativeFileStore</code> or <code>MemoryStore</code></td><td>Calling SQL directly inside a Rust application or test</td></tr>
<tr><td><strong>Local Studio Server</strong></td><td><code>rustdb-server</code></td><td>Local <code>.rdb</code> file via <code>127.0.0.1</code> HTTP</td><td>Visual schema explorer, SQL editor, Live Engine Inspector</td></tr>
<tr><td><strong>Browser Playground</strong></td><td><code>rustdb-wasm</code> (<code>{{WASM_SIZE_KB}}</code>)</td><td>Browser-local IndexedDB (isolated per browser)</td><td>Zero-install evaluation at <a href="/playground/">/playground/</a></td></tr>
</tbody>
</table></div>

<h2 id="what-is-verified">What Is Verified Today</h2>
<ul>
  <li><strong>SQL Subset:</strong> <code>CREATE TABLE</code>, <code>INSERT INTO</code>, <code>SELECT</code>, <code>UPDATE ... WHERE</code>, <code>DELETE ... WHERE</code>, compound <code>WHERE</code> (<code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses, <code>IS [NOT] NULL</code>), <code>ORDER BY</code>, <code>LIMIT</code>/<code>OFFSET</code>, and real <code>EXPLAIN</code> plans.</li>
  <li><strong>Data Types &amp; Constraints:</strong> <code>INTEGER</code> (64-bit signed <code>i64</code>), <code>TEXT</code> (UTF-8), <code>BOOLEAN</code>, <code>NULL</code> (SQL three-valued logic), <code>PRIMARY KEY</code>, and <code>NOT NULL</code>.</li>
  <li><strong>Indexing:</strong> In-memory primary-key hash lookup index (O(1) point reads, rebuilt on reopen).</li>
  <li><strong>Persistence:</strong> Atomic whole-snapshot <code>RUSTDB01</code> v1 binary files with OS advisory locking (<code>.lock</code>) and verified backup/restore.</li>
</ul>

<h2 id="explicit-non-goals">Current Limitations</h2>
<p>RustDB does not yet implement multi-table SQL <code>JOIN</code>, <code>GROUP BY</code>, aggregates, engine-level <code>FOREIGN KEY</code> or <code>UNIQUE</code> constraints, multi-statement <code>BEGIN</code>/<code>COMMIT</code> transactions, write-ahead logging (WAL), or authenticated remote networking. See the <a href="/docs/compatibility/">Compatibility Matrix</a> for full details.</p>
`,
  },
  {
    slug: "getting-started/install",
    section: "Getting Started",
    title: "Installation",
    description: "Build RustDB from source using Cargo on macOS, Linux, or Windows.",
    audience: "New developers",
    status: "Verified (macOS arm64 & Ubuntu Linux CI)",
    body: `
<p>RustDB is currently distributed via verified source builds using Cargo. No crates.io package, Homebrew tap, apt repository, or Docker image is published yet.</p>

<h2 id="prerequisites">Prerequisites</h2>
<ul>
  <li><strong>Rust toolchain (stable):</strong> <code>rustc</code> and <code>cargo</code> supporting Rust edition <code>2024</code> (verified with <code>rustc 1.100.1</code> on macOS arm64 and <code>ubuntu-latest</code> in GitHub Actions).</li>
  <li><strong>Git:</strong> Required to clone the repository.</li>
  <li><strong>Optional:</strong> <code>rustup target add wasm32-unknown-unknown</code> and <code>wasm-pack</code> only if rebuilding the browser WebAssembly bundle.</li>
</ul>

<h2 id="source-build">Clone and Build Release Binaries</h2>
<p><strong>macOS and Linux (bash / zsh):</strong></p>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>git clone https://github.com/AlleyNawaz/RustDB.git
cd RustDB
cargo build --release --workspace --locked
./target/release/rustdb-cli --version
./target/release/rustdb-cli doctor</pre></div>

<p><strong>Windows (PowerShell, standard Cargo conventions; not directly executed on a Windows host):</strong></p>
<div class="code-block"><div class="code-block-head"><span>powershell</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>git clone https://github.com/AlleyNawaz/RustDB.git
cd RustDB
cargo build --release --workspace --locked
.\\target\\release\\rustdb-cli.exe --version</pre></div>

<h2 id="expected-output">Expected Output</h2>
<div class="code-block"><div class="code-block-head"><span>output</span></div><pre>rustdb-cli 0.1.0 (format RUSTDB01 v1, macos/aarch64)
RustDB Doctor (read-only diagnostic)
  CLI version:     0.1.0
  Platform:        macos/aarch64
  Storage format:  RUSTDB01 v1
  Database check:  skipped (pass a .rdb path to validate a file)
Status: OK</pre></div>

<h2 id="troubleshooting">Common Build Error</h2>
<p>If Cargo fails with an edition <code>2024</code> error, update your stable toolchain via <code>rustup update stable</code> and confirm <code>rustc --version</code> reports Rust 1.85 or newer.</p>
`,
  },
  {
    slug: "getting-started/first-query",
    section: "Getting Started",
    title: "First Query",
    description: "Create a disposable .rdb file, define a table, insert rows, and inspect EXPLAIN output.",
    audience: "New developers",
    status: "Verified",
    body: `
<p>This guide uses a disposable temporary file under <code>./runtime/</code> so you can experiment without touching any existing database.</p>

<h2 id="create-and-query">Create, Insert, and Query</h2>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>mkdir -p ./runtime
./target/release/rustdb-cli create ./runtime/quickstart.rdb
./target/release/rustdb-cli exec ./runtime/quickstart.rdb "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN);"
./target/release/rustdb-cli exec ./runtime/quickstart.rdb "INSERT INTO notes VALUES (1, 'Read storage format', FALSE);"
./target/release/rustdb-cli exec ./runtime/quickstart.rdb "INSERT INTO notes VALUES (2, 'Test EXPLAIN plan', TRUE);"
./target/release/rustdb-cli exec ./runtime/quickstart.rdb "SELECT id, title FROM notes WHERE done = FALSE ORDER BY id ASC;"</pre></div>

<h2 id="inspect-plan">Inspect the Real Execution Plan</h2>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>./target/release/rustdb-cli exec ./runtime/quickstart.rdb "EXPLAIN SELECT id, title FROM notes WHERE id = 1;"</pre></div>
<div class="code-block"><div class="code-block-head"><span>output</span></div><pre>+------+---------------------+------------------------------------------------------------+
| step | operator            | details                                                    |
+------+---------------------+------------------------------------------------------------+
| 1    | PrimaryKeyIndexScan | table='notes', index='in-memory PK hash (id)', key=1       |
| 2    | Project             | columns=[id, title]                                        |
+------+---------------------+------------------------------------------------------------+
(2 row(s))</pre></div>

<h2 id="error-path">Constraint Error Example</h2>
<p>Attempting to insert a duplicate primary key exits with status code <code>3</code> and leaves the database file untouched:</p>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>./target/release/rustdb-cli exec ./runtime/quickstart.rdb "INSERT INTO notes VALUES (1, 'Duplicate', FALSE);"
# Error: [primary_key_violation] Duplicate PRIMARY KEY value '1' for column 'notes.id'</pre></div>
`,
  },
  {
    slug: "getting-started/restart",
    section: "Getting Started",
    title: "Close & Reopen Persistence",
    description: "Verify that catalog schemas and rows survive full OS process restarts.",
    audience: "New developers",
    status: "Verified",
    body: `
<p>Every mutating CLI command opens the <code>.rdb</code> file, commits via a sibling temp file, flushes with <code>sync_all()</code>, atomically renames over the target, and exits. Running a completely separate OS process verifies persistence cleanly.</p>

<h2 id="verify-restart">Restart Verification Commands</h2>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>./target/release/rustdb-cli exec ./runtime/quickstart.rdb "UPDATE notes SET done = TRUE WHERE id = 1;"
./target/release/rustdb-cli doctor ./runtime/quickstart.rdb
./target/release/rustdb-cli inspect ./runtime/quickstart.rdb
./target/release/rustdb-cli exec ./runtime/quickstart.rdb "SELECT id, title, done FROM notes ORDER BY id ASC;"</pre></div>

<h2 id="durability-boundary">Important Distinction</h2>
<div class="callout"><strong>Clean restart vs. power-loss durability:</strong> This test confirms clean OS process-restart persistence and atomic file replacement. RustDB does not yet include a write-ahead log (WAL) or physical power-cut certification. See <a href="/docs/concepts/durability/">Durability Model</a>.</div>
`,
  },
  {
    slug: "getting-started/embedded",
    section: "Getting Started",
    title: "Embedded Rust API",
    description: "Embed rustdb-engine directly inside a Rust program with NativeFileStore or MemoryStore.",
    audience: "Rust developers",
    status: "Verified",
    body: `
<p>The core library crate <code>crates/engine</code> (<code>rustdb_engine</code>) has zero GUI, HTTP, or external database dependencies. You can embed it directly via a path dependency in Cargo.</p>

<h2 id="cargo-dep">Cargo Path Dependency</h2>
<div class="code-block"><div class="code-block-head"><span>toml</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>[dependencies]
rustdb-engine = { path = "../RustDB/crates/engine" }</pre></div>

<h2 id="minimal-example">Minimal Verified Example</h2>
<div class="code-block"><div class="code-block-head"><span>rust</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>use rustdb_engine::{Engine, NativeFileStore, QueryResult};

fn main() -&gt; Result&lt;(), Box&lt;dyn std::error::Error&gt;&gt; {
    let store = NativeFileStore::create("./runtime/embedded_demo.rdb")?;
    let mut engine = Engine::open(store)?;

    engine.execute("CREATE TABLE kv_items (id INTEGER PRIMARY KEY, label TEXT NOT NULL);")?;
    engine.execute("INSERT INTO kv_items VALUES (1, 'embedded-row');")?;

    if let QueryResult::Select { rows, rows_scanned, .. } =
        engine.execute("SELECT id, label FROM kv_items WHERE id = 1;")?
    {
        println!("Found {} row(s) after scanning {} row(s)", rows.len(), rows_scanned);
    }
    Ok(())
}</pre></div>

<h2 id="rustdoc">Generate Local Rustdoc</h2>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>cargo doc --workspace --no-deps --open</pre></div>
<p><strong>Limitation:</strong> API signatures are at Developer Preview (<code>0.1.0</code>) and may change before <code>1.0.0</code>. Use <code>MemoryStore::new_empty()</code> for isolated in-memory unit tests.</p>
`,
  },
  {
    slug: "getting-started/server",
    section: "Getting Started",
    title: "Local Server",
    description: "Start the loopback 127.0.0.1 Axum server backed by a real .rdb file.",
    audience: "Backend developers",
    status: "Verified (Loopback Only)",
    body: `
<p><code>rustdb-server</code> binds strictly to <code>127.0.0.1</code> and exposes the Studio workbench UI and local JSON API backed by <code>NativeFileStore</code>.</p>

<h2 id="start-server">Start on Loopback</h2>
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>mkdir -p ./runtime
./target/release/rustdb-server --db ./runtime/university.rdb --port 3030 --seed-if-missing</pre></div>
<p>Open <code>http://127.0.0.1:3030</code> in your browser. Press <code>Ctrl-C</code> to shut down cleanly.</p>

<h2 id="security-warning">Do Not Expose Publicly</h2>
<div class="callout"><strong>Loopback only:</strong> <code>rustdb-server</code> validates loopback <code>Host</code>/<code>Origin</code> headers and requires a per-session <code>X-RustDB-Token</code> anti-CSRF header on writes, but it does NOT implement user authentication, TLS, or real RBAC. Never bind or reverse-proxy it onto the public internet without adding authentication. See <a href="/docs/operations/security/">Security &amp; Threat Model</a>.</div>
`,
  },
  {
    slug: "getting-started/playground",
    section: "Getting Started",
    title: "Browser Playground",
    description: "Run the exact same Rust engine in your browser via WebAssembly and IndexedDB.",
    audience: "All developers",
    status: "Verified (Live at /playground/)",
    body: `
<p>The <a href="/playground/">RustDB Browser Playground</a> runs the exact same <code>rustdb-engine</code> Rust crate compiled to <code>wasm32-unknown-unknown</code> (<code>{{WASM_SIZE_KB}}</code>). Zero SQL parsing or execution is rewritten in JavaScript.</p>

<h2 id="how-it-works">How Browser Mode Differs from Native Mode</h2>
<ul>
  <li><strong>Engine parity:</strong> Same lexer, parser, validator, PK hash index, compound <code>WHERE</code>, <code>ORDER BY</code>, <code>LIMIT</code>, <code>EXPLAIN</code>, and <code>RUSTDB01</code> binary codec.</li>
  <li><strong>Storage:</strong> Snapshots are saved locally in your browser's IndexedDB with Web Locks and CAS revision conflict detection. Clearing browser site data removes saved rows.</li>
  <li><strong>Portability:</strong> Click <strong>Backup .rdb</strong> to download a genuine <code>RUSTDB01</code> v1 file that opens directly in native <code>rustdb-cli</code>, or use <strong>Import .rdb</strong> to load a native file into the browser sandbox.</li>
</ul>

<p><a class="btn btn-primary" href="/playground/">Open Browser Playground</a></p>
`,
  },
  {
    slug: "getting-started/studio",
    section: "Getting Started",
    title: "RustDB Studio",
    description: "Explore schemas, run SQL, inspect live AST and RUSTDB01 hex dumps, and confirm destructive queries.",
    audience: "All developers",
    status: "Verified",
    body: `
<p>RustDB Studio is the three-pane workbench UI shared by both local native mode (<code>rustdb-server</code>) and the browser sandbox (<a href="/playground/">/playground/</a>).</p>

<h2 id="panes">Three-Pane Layout</h2>
<ul>
  <li><strong>Left Pane (Catalog &amp; Schema):</strong> Live table list with row counts, column data types, and <code>PK</code> / <code>NN</code> constraint badges.</li>
  <li><strong>Center Pane (SQL Editor &amp; Typed Results):</strong> Keyboard shortcut <code>Ctrl/Cmd+Enter</code>, structured error banners with byte offsets, lossless 64-bit integer display, and XSS-safe <code>textContent</code> rendering. Destructive <code>DELETE</code> statements open a native <code>&lt;dialog&gt;</code> confirmation prompt.</li>
  <li><strong>Right Pane (Live Engine Inspector):</strong> Shows real token counts, scanned rows, disk-write indicator, execution steps, parsed AST JSON, and live <code>RUSTDB01</code> header + prefix hex bytes directly from Rust.</li>
</ul>

<div class="showcase-frame showcase-spaced"><div class="showcase-chrome"><span>RustDB Studio (Native Local File Mode)</span><span>127.0.0.1:3030</span></div><img src="/assets/screenshots/workbench_sql_dark.png" alt="RustDB Studio dark theme showing table explorer, SQL editor, results grid, and Live Engine Inspector with AST JSON and RUSTDB01 hex dump"></div>
`,
  },
  {
    slug: "concepts/architecture",
    section: "Core Concepts",
    title: "Engine Architecture",
    description: "Trace a SQL statement from raw UTF-8 text through parsing, validation, PK index lookup, and binary storage.",
    audience: "Systems & Rust engineers",
    status: "Verified",
    body: `
<p>RustDB uses a three-tier Cargo workspace centered on one pure-Rust library crate (<code>crates/engine</code>) shared unchanged by the native CLI, loopback server, and WebAssembly build.</p>

<h2 id="pipeline">Query Execution Pipeline</h2>
<ol>
  <li><strong>Lexer (<code>crates/engine/src/lexer.rs</code>):</strong> Scans UTF-8 input safely with <code>char_indices().peekable()</code>, skips <code>--</code> comments, decodes doubled apostrophes (<code>''</code>), enforces <code>MAX_SQL_BYTES</code> (64 KiB), and parses signed 64-bit integers including <code>i64::MIN</code>.</li>
  <li><strong>Parser (<code>crates/engine/src/parser.rs</code>):</strong> Hand-written recursive-descent parser producing a strongly typed <code>Statement</code> AST. Enforces single-statement input and bounded predicate depth (<code>MAX_PREDICATE_DEPTH = 32</code>).</li>
  <li><strong>Validator &amp; Planner (<code>crates/engine/src/validate.rs</code>):</strong> Resolves tables and columns, type-checks literals strictly (no implicit coercion), and extracts exact primary-key point lookups via <code>extract_pk_point_lookup()</code>.</li>
  <li><strong>Executor (<code>crates/engine/src/executor.rs</code>):</strong>
    <ul>
      <li><code>SELECT</code>: Uses O(1) <code>PrimaryKeyIndexScan</code> when probing a primary key by equality, otherwise runs <code>SeqScan</code> with SQL three-valued NULL evaluation, stable <code>ORDER BY</code> (<code>NULLS LAST</code>), and <code>LIMIT</code>/<code>OFFSET</code>. Never writes disk.</li>
      <li><code>CREATE TABLE</code> / <code>INSERT</code> / <code>UPDATE</code> / <code>DELETE</code>: Clones a candidate <code>Database</code>, applies and validates all invariants, calls <code>store.save(&amp;candidate)</code>, and swaps live memory only if persistence returns <code>Ok</code>.</li>
    </ul>
  </li>
  <li><strong>Storage Trait (<code>crates/engine/src/storage.rs</code> + <code>codec.rs</code>):</strong> Encodes and decodes <code>RUSTDB01</code> v1 binary snapshots behind <code>StorageBackend</code> (implemented by <code>NativeFileStore</code> and <code>MemoryStore</code>).</li>
</ol>
`,
  },
  {
    slug: "concepts/storage",
    section: "Core Concepts",
    title: "Storage & Indexing Model",
    description: "Understand whole-snapshot RUSTDB01 files and the in-memory primary-key hash index.",
    audience: "Systems engineers",
    status: "Verified",
    body: `
<p>RustDB persists catalog metadata and row records together inside one deterministic little-endian binary snapshot file (<code>.rdb</code>) using Rust <code>std::fs</code> and <code>std::io</code>.</p>

<h2 id="in-memory-index">In-Memory Primary-Key Lookup Index</h2>
<p>Each <code>Table</code> maintains a <code>HashMap&lt;Value, usize&gt;</code> mapping primary-key values to row indices in memory:</p>
<ul>
  <li><strong>O(1) point reads:</strong> <code>SELECT ... WHERE pk = lit</code> probes at most 1 row instead of scanning all <code>N</code> rows (measured at <code>4.17x</code> higher throughput and <code>13x</code> lower p99 latency on 1,000 rows in <a href="/benchmarks/">Benchmarks</a>).</li>
  <li><strong>O(1) insert PK check:</strong> Duplicate primary keys are rejected in O(1) before appending.</li>
  <li><strong>Honest boundary:</strong> This index lives in memory only and is rebuilt deterministically when decoding a <code>.rdb</code> file on open. It is NOT an on-disk B+ tree index and does not accelerate range predicates (<code>&lt;</code>, <code>&gt;</code>) yet.</li>
</ul>

<h2 id="whole-snapshot-tradeoff">Whole-Snapshot Trade-Off</h2>
<p>Writing the entire database snapshot atomically keeps schema and rows consistent with zero partial updates, but write cost grows with total database size (bounded at <code>MAX_SNAPSHOT_BYTES = 32 MiB</code>, <code>MAX_ROWS_PER_TABLE = 10,000</code>). Page-based storage and WAL are tracked on the <a href="/roadmap/">Roadmap</a>.</p>
`,
  },
  {
    slug: "concepts/durability",
    section: "Core Concepts",
    title: "Durability & Failure Boundaries",
    description: "Exact persistence steps, write-fault injection tests, and what RustDB does and does not guarantee.",
    audience: "Engineers evaluating reliability",
    status: "Verified (Clean Restart + Atomic Rename)",
    body: `
<p>Every mutating native write in <code>NativeFileStore::save()</code> executes five explicit steps without mutating the live <code>.rdb</code> file in place:</p>
<ol>
  <li>Acquire an exclusive OS advisory lock (<code>File::try_lock()</code>) on a sibling <code>&lt;db&gt;.lock</code> file.</li>
  <li>Create a brand-new sibling temporary file via <code>OpenOptions::create_new(true)</code>.</li>
  <li>Encode the full <code>RUSTDB01</code> v1 snapshot, call <code>write_all()</code>, <code>flush()</code>, and <code>sync_all()</code>.</li>
  <li>Atomically replace the target path via <code>std::fs::rename()</code>.</li>
  <li>Sync the parent directory; if post-rename directory sync fails, return <code>ErrorKind::StorageUncertain</code> explicitly instead of hiding ambiguity.</li>
</ol>

<h2 id="tested-faults">What Is Tested</h2>
<ul>
  <li><strong>Every-byte truncation test:</strong> All prefix lengths <code>0..N</code> of a valid snapshot are rejected with <code>[storage_corrupt]</code> and zero panics.</li>
  <li><strong>Write failpoints:</strong> Simulated <code>FailBeforeWrite</code>, <code>FailBeforeRename</code>, and <code>FailAfterRenameSync</code> verify previous disk and memory state stay intact on pre-commit failure.</li>
  <li><strong>Separate OS process restart:</strong> Verified end-to-end in <code>crates/cli/tests/cli_and_restart.rs</code>.</li>
</ul>

<h2 id="not-guaranteed">What Is NOT Claimed Yet</h2>
<p>RustDB does NOT yet claim physical power-loss certification across arbitrary storage controllers, multi-statement ACID transactions, or WAL crash replay.</p>
`,
  },
  {
    slug: "concepts/browser-storage",
    section: "Core Concepts",
    title: "Browser Sandbox Storage",
    description: "How WebAssembly IndexedDB persistence works and how it differs from native filesystem storage.",
    audience: "Frontend & evaluating developers",
    status: "Verified",
    body: `
<p>When you open <a href="/playground/">/playground/</a>, your browser downloads <code>rustdb_wasm_bg.wasm</code> (<code>{{WASM_SIZE_KB}}</code>) and runs the compiled pure-Rust engine locally inside your browser tab.</p>

<h2 id="native-vs-browser">Native Disk vs. Browser Sandbox</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Property</th><th>Native (<code>rustdb-cli</code> / <code>rustdb-server</code>)</th><th>Browser Sandbox (<code>/playground/</code>)</th></tr></thead>
<tbody>
<tr><td>Execution engine</td><td>Native compiled <code>rustdb-engine</code></td><td>Exact same <code>rustdb-engine</code> compiled to <code>wasm32</code></td></tr>
<tr><td>Binary format</td><td><code>RUSTDB01</code> v1 <code>.rdb</code> file</td><td>Identical <code>RUSTDB01</code> v1 bytes</td></tr>
<tr><td>Persistence target</td><td>Local OS filesystem</td><td>Browser-local IndexedDB (origin-scoped)</td></tr>
<tr><td>Multi-tab coordination</td><td>OS advisory <code>.lock</code> file</td><td>Web Locks API + CAS revision counter</td></tr>
<tr><td>Data permanence</td><td>Persists on disk until removed</td><td>Can be cleared by browser storage eviction or private mode</td></tr>
</tbody>
</table></div>
<p>If IndexedDB is blocked in strict private browsing, the playground falls back to volatile tab memory and displays an explicit warning banner.</p>
`,
  },
  {
    slug: "sql/overview",
    section: "SQL Reference",
    title: "SQL Subset Overview",
    description: "Supported statements, identifier rules, comments, and explicitly unsupported syntax.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<p>RustDB implements a strict, deterministic SQL subset. Unsupported clauses are always rejected with <code>[unsupported_syntax]</code> or <code>[parse_error]</code> rather than silently ignored.</p>

<h2 id="statements">Supported Statements</h2>
<ul>
  <li><code>CREATE TABLE name (col TYPE [PRIMARY KEY] [NOT NULL], ...);</code></li>
  <li><code>INSERT INTO name [(c1, c2)] VALUES (lit1, lit2);</code></li>
  <li><code>SELECT * | c1, c2 FROM name [WHERE expr] [ORDER BY col [ASC|DESC], ...] [LIMIT n] [OFFSET m];</code></li>
  <li><code>UPDATE name SET c1 = lit1, ... WHERE expr;</code></li>
  <li><code>DELETE FROM name WHERE expr;</code></li>
  <li><code>EXPLAIN &lt;statement&gt;;</code></li>
</ul>

<h2 id="lexical-rules">Identifiers, Comments &amp; Semicolons</h2>
<ul>
  <li>Unquoted ASCII identifiers match <code>[A-Za-z_][A-Za-z0-9_]*</code> (max 64 bytes) and fold to lowercase.</li>
  <li>Single-quoted strings decode doubled apostrophes (<code>'O''Brien'</code> -> <code>O'Brien</code>) and preserve backslashes literally.</li>
  <li>Single-line comments start with <code>--</code> outside string literals.</li>
  <li>Single-statement enforcement: passing <code>INSERT ...; DELETE ...;</code> to <code>Engine::execute</code> is rejected with <code>[parse_error]</code>. Use <code>rustdb-cli script</code> for multi-statement <code>.rsql</code> files.</li>
</ul>
`,
  },
  {
    slug: "sql/types",
    section: "SQL Reference",
    title: "Data Types & NULL",
    description: "INTEGER (i64), TEXT (UTF-8), BOOLEAN, strict typing, and SQL three-valued NULL logic.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<h2 id="types-table">Supported Column Types</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>SQL Type</th><th>Rust Representation</th><th>Binary Encoding (<code>RUSTDB01</code>)</th><th>Notes</th></tr></thead>
<tbody>
<tr><td><code>INTEGER</code></td><td><code>i64</code></td><td>Tag <code>1</code> + 8-byte little-endian signed int</td><td>Full range <code>-9223372036854775808..=9223372036854775807</code>; lossless string wire JSON</td></tr>
<tr><td><code>TEXT</code></td><td><code>String</code> (UTF-8)</td><td>Tag <code>2</code> + <code>u32</code> LE length + UTF-8 bytes</td><td>Max 64 KiB per cell; NUL bytes rejected</td></tr>
<tr><td><code>BOOLEAN</code></td><td><code>bool</code></td><td>Tag <code>3</code> + <code>u8</code> (<code>0</code> or <code>1</code>)</td><td>Only <code>=</code>, <code>!=</code>, <code>&lt;&gt;</code> allowed in comparisons (ordered <code>&lt;</code>/<code>&gt;</code> rejected)</td></tr>
<tr><td><code>NULL</code></td><td><code>Value::Null</code></td><td>Tag <code>0</code> (0 payload bytes)</td><td>Allowed only on nullable columns</td></tr>
</tbody>
</table></div>

<h2 id="three-valued-null">SQL Three-Valued NULL Semantics</h2>
<p>Comparisons involving <code>NULL</code> (such as <code>score = NULL</code> or <code>score != 10</code> when <code>score</code> is <code>NULL</code>) evaluate to <code>UNKNOWN</code>, not <code>TRUE</code> or <code>FALSE</code>. Under SQL three-valued logic:</p>
<ul>
  <li><code>NOT UNKNOWN</code> stays <code>UNKNOWN</code> (so <code>WHERE NOT (score = 10)</code> does not match rows where <code>score</code> is <code>NULL</code>).</li>
  <li><code>TRUE OR UNKNOWN</code> evaluates to <code>TRUE</code>; <code>FALSE AND UNKNOWN</code> evaluates to <code>FALSE</code>.</li>
  <li>Use explicit <code>IS NULL</code> and <code>IS NOT NULL</code> predicates to test nullability.</li>
  <li>In <code>ORDER BY</code>, <code>NULL</code> values sort <strong>last</strong> (<code>NULLS LAST</code>) under both <code>ASC</code> and <code>DESC</code>.</li>
</ul>
`,
  },
  {
    slug: "sql/create-table",
    section: "SQL Reference",
    title: "CREATE TABLE & Constraints",
    description: "Define schemas with PRIMARY KEY and NOT NULL constraints.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>CREATE TABLE products (
  product_id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL,
  in_stock BOOLEAN
);</pre></div>

<h2 id="rules">Validation Rules</h2>
<ul>
  <li>At least 1 column, at most <code>64</code> columns per table, and at most <code>128</code> tables per database.</li>
  <li>At most one single-column <code>PRIMARY KEY</code> per table. A <code>PRIMARY KEY</code> column is implicitly <code>NOT NULL</code> and backed by the in-memory PK hash index.</li>
  <li>Column names must be unique after ASCII lowercase folding (<code>id</code> and <code>ID</code> collide with <code>[duplicate_column]</code>).</li>
  <li>Unsupported constraints (<code>FOREIGN KEY</code>, <code>REFERENCES</code>, <code>UNIQUE</code>, <code>CHECK</code>) are rejected cleanly with <code>[unsupported_syntax]</code> in core DDL.</li>
</ul>
`,
  },
  {
    slug: "sql/insert",
    section: "SQL Reference",
    title: "INSERT",
    description: "Insert positional or column-mapped rows with strict type and key checks.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>-- Positional insert (all columns in schema order)
INSERT INTO products VALUES (101, 'RDB-001', TRUE);

-- Column-mapped insert (omitted nullable columns default to NULL)
INSERT INTO products (product_id, sku) VALUES (102, 'RDB-002');</pre></div>

<h2 id="checks">Enforcement Behavior</h2>
<ul>
  <li>Omitting a <code>NOT NULL</code> or <code>PRIMARY KEY</code> column fails with <code>[not_null_violation]</code>.</li>
  <li>Supplying a string for an <code>INTEGER</code> column fails with <code>[type_mismatch]</code> (no implicit casts).</li>
  <li>Duplicate primary keys fail in O(1) via the PK hash index with <code>[primary_key_violation]</code> before persisting to disk.</li>
</ul>
`,
  },
  {
    slug: "sql/select",
    section: "SQL Reference",
    title: "SELECT, ORDER BY & LIMIT",
    description: "Query tables with projections, deterministic sorting, and pagination.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>SELECT student_id, full_name, department_id
FROM students
WHERE department_id = 1 OR department_id = 2
ORDER BY department_id ASC, full_name ASC
LIMIT 5 OFFSET 0;</pre></div>

<h2 id="behavior">Semantics</h2>
<ul>
  <li><code>SELECT</code> is strictly read-only and never rewrites storage.</li>
  <li>Without <code>ORDER BY</code>, rows are returned in deterministic insertion order.</li>
  <li><code>ORDER BY</code> supports multiple comma-separated columns with <code>ASC</code> (default) or <code>DESC</code>, stable tie-breaking, and explicit <code>NULLS LAST</code>.</li>
  <li><code>LIMIT</code> and <code>OFFSET</code> require non-negative integers; negative values return <code>[parse_error]</code>.</li>
</ul>
`,
  },
  {
    slug: "sql/where",
    section: "SQL Reference",
    title: "WHERE Predicates",
    description: "Comparison operators, compound AND / OR / NOT precedence, parentheses, and IS [NOT] NULL.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<p><code>WHERE</code> expressions support standard SQL boolean precedence from highest to lowest: parentheses <code>(...)</code>, unary <code>NOT</code>, binary <code>AND</code>, and binary <code>OR</code>.</p>

<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>-- Precedence: AND binds tighter than OR
SELECT id, label FROM items
WHERE (category = 'core' OR category = 'storage')
  AND NOT (score &lt; 100)
  AND label IS NOT NULL;</pre></div>

<h2 id="operators">Supported Operators</h2>
<ul>
  <li>Equality &amp; inequality: <code>=</code>, <code>!=</code>, <code>&lt;&gt;</code></li>
  <li>Ordering (<code>INTEGER</code> and <code>TEXT</code> only): <code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code>, <code>&gt;=</code></li>
  <li>Nullability: <code>IS NULL</code>, <code>IS NOT NULL</code></li>
  <li>Boolean combinators: <code>AND</code>, <code>OR</code>, <code>NOT</code>, and parentheses (bounded to <code>MAX_PREDICATE_DEPTH = 32</code> to prevent stack overflow).</li>
</ul>

<h2 id="index-usage">When the PK Index Activates</h2>
<p>Top-level <code>pk = literal</code> or <code>pk = literal AND &lt;residual&gt;</code> automatically selects <code>PrimaryKeyIndexScan</code> (O(1) lookup). Predicates wrapped in <code>OR</code> or <code>NOT</code> fall back safely to <code>SeqScan</code>.</p>
`,
  },
  {
    slug: "sql/update-delete",
    section: "SQL Reference",
    title: "UPDATE & DELETE",
    description: "Safe filtered mutations with mandatory WHERE clauses and atomic rollback on conflict.",
    audience: "All SQL users",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>UPDATE notes SET title = 'Revised title', done = TRUE WHERE id = 1;
DELETE FROM notes WHERE id = 2 AND done = TRUE;</pre></div>

<h2 id="safety-guarantees">Mutation Safety Rules</h2>
<ul>
  <li><strong>Mandatory <code>WHERE</code>:</strong> Unfiltered <code>UPDATE</code> or <code>DELETE</code> without <code>WHERE</code> is rejected with <code>[unsupported_syntax]</code> to prevent accidental table wipes.</li>
  <li><strong>Atomic candidate validation:</strong> Multi-row <code>UPDATE</code> applies all row edits onto a cloned candidate table and checks primary-key uniqueness across the entire resulting table before saving. If a collision occurs, zero rows change.</li>
  <li><strong>Zero-match optimization:</strong> If zero rows match <code>WHERE</code>, RustDB skips rewriting the <code>.rdb</code> snapshot.</li>
</ul>
`,
  },
  {
    slug: "sql/explain",
    section: "SQL Reference",
    title: "EXPLAIN",
    description: "Inspect the actual physical plan RustDB selects before executing a query.",
    audience: "Developers & performance engineers",
    status: "Verified",
    body: `
<p><code>EXPLAIN</code> validates the inner statement against the live catalog and returns the exact operator sequence the executor will run without modifying memory or disk. Read-only <code>Viewer</code> roles are permitted to run <code>EXPLAIN</code>.</p>

<div class="code-block"><div class="code-block-head"><span>sql</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>EXPLAIN SELECT id, label FROM items WHERE id = 42;
EXPLAIN SELECT id, label FROM items WHERE active = TRUE ORDER BY score DESC LIMIT 10;</pre></div>

<h2 id="operators">Reported Physical Operators</h2>
<ul>
  <li><code>PrimaryKeyIndexScan</code>: O(1) lookup via the table's in-memory primary-key hash index.</li>
  <li><code>ResidualFilter</code>: Evaluates remaining compound <code>AND</code> predicates on a PK-matched row.</li>
  <li><code>SeqScan</code> + <code>Filter</code>: Linear scan over table rows with SQL three-valued predicate evaluation.</li>
  <li><code>Sort</code>: Stable multi-column <code>ORDER BY</code> (<code>NULLS LAST</code>).</li>
  <li><code>LimitOffset</code> / <code>Project</code>: Slice pagination and column projection.</li>
  <li><code>CandidateSnapshotClone</code> / <code>AtomicSnapshotPersist</code>: Shown for mutating statements.</li>
</ul>
`,
  },
  {
    slug: "sql/errors",
    section: "SQL Reference",
    title: "Error Codes",
    description: "Structured ErrorKind codes returned by the engine, CLI, server API, and WASM bridge.",
    audience: "Application developers",
    status: "Verified",
    body: `
<p>Every failure in <code>crates/engine/src/error.rs</code> returns a stable machine-readable <code>ErrorKind</code> code, human explanation, and byte span (when lexical or syntactic):</p>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Code</th><th>CLI Exit</th><th>When Returned</th></tr></thead>
<tbody>
<tr><td><code>empty_statement</code></td><td><code>3</code></td><td>Empty or comment-only SQL input</td></tr>
<tr><td><code>lex_error</code></td><td><code>3</code></td><td>Unterminated string, NUL byte, unknown character, 64-bit integer overflow</td></tr>
<tr><td><code>parse_error</code></td><td><code>3</code></td><td>Grammar mismatch, trailing tokens, stacked multi-statement input, negative LIMIT</td></tr>
<tr><td><code>unsupported_syntax</code></td><td><code>3</code></td><td>Unimplemented SQL clause (<code>JOIN</code>, <code>DROP</code>, <code>FOREIGN KEY</code>, unfiltered <code>UPDATE</code>/<code>DELETE</code>)</td></tr>
<tr><td><code>table_not_found</code> / <code>table_already_exists</code></td><td><code>3</code></td><td>Missing or duplicate catalog table name</td></tr>
<tr><td><code>column_not_found</code> / <code>duplicate_column</code></td><td><code>3</code></td><td>Unknown or repeated column name in DDL/DML/ORDER BY</td></tr>
<tr><td><code>type_mismatch</code></td><td><code>3</code></td><td>Strict type error (e.g. comparing <code>INTEGER</code> to <code>TEXT</code>, ordered compare on <code>BOOLEAN</code>)</td></tr>
<tr><td><code>not_null_violation</code> / <code>primary_key_violation</code></td><td><code>3</code></td><td>Null in required column or duplicate primary key</td></tr>
<tr><td><code>limit_exceeded</code></td><td><code>3</code></td><td>Exceeded SQL size, identifier length, row/table cap, or predicate nesting depth (32)</td></tr>
<tr><td><code>permission_denied</code></td><td><code>3</code></td><td>Blocked by simulated AST <code>DemoRole</code> in Studio / WASM</td></tr>
<tr><td><code>storage_not_found</code> / <code>storage_already_exists</code></td><td><code>4</code></td><td>Missing database file on open or existing file on exclusive create/backup</td></tr>
<tr><td><code>storage_corrupt</code> / <code>storage_locked</code> / <code>storage_io</code> / <code>storage_uncertain</code></td><td><code>4</code></td><td>Bad header/truncation, active <code>.lock</code> writer, OS I/O error, or post-rename sync ambiguity</td></tr>
</tbody>
</table></div>
`,
  },
  {
    slug: "compatibility",
    section: "Reference & Compatibility",
    title: "Compatibility Matrix",
    description: "Honest runtime availability across Native, Server, and Browser modes, plus differences vs PostgreSQL, MySQL, and Redis.",
    audience: "Architects & evaluators",
    status: "Verified",
    body: `
<p>This matrix reports only features verified in the current repository commit. No hypothetical checkmarks are included.</p>

<h2 id="runtime-matrix">Runtime Feature Availability</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Capability</th><th>Native CLI / Embedded</th><th>Local Server (<code>127.0.0.1</code>)</th><th>Browser WASM (<code>/playground/</code>)</th></tr></thead>
<tbody>
<tr><td><code>CREATE TABLE</code>, <code>INSERT</code>, <code>SELECT</code>, <code>UPDATE</code>, <code>DELETE</code></td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
<tr><td>Compound <code>WHERE</code> (<code>AND</code>/<code>OR</code>/<code>NOT</code>/<code>()</code>/<code>IS NULL</code>)</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
<tr><td><code>ORDER BY</code>, <code>LIMIT</code>, <code>OFFSET</code>, <code>EXPLAIN</code></td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
<tr><td>In-memory PK hash index (O(1) point lookup)</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
<tr><td><code>RUSTDB01</code> v1 binary format (<code>.rdb</code>)</td><td>Verified (OS disk)</td><td>Verified (OS disk)</td><td>Verified (IndexedDB + <code>.rdb</code> export/import)</td></tr>
<tr><td>OS advisory file lock (<code>.lock</code>) + <code>sync_all</code></td><td>Verified</td><td>Verified</td><td>Not applicable (uses Web Locks + CAS)</td></tr>
<tr><td>SQL <code>JOIN</code>, <code>GROUP BY</code>, aggregates, <code>ALTER</code>, <code>DROP</code></td><td>Unsupported</td><td>Unsupported</td><td>Unsupported</td></tr>
<tr><td>Engine-level <code>FOREIGN KEY</code>, <code>UNIQUE</code>, <code>CHECK</code></td><td>Unsupported (app-layer in <code>UniversityService</code>)</td><td>Unsupported (app-layer)</td><td>Unsupported (app-layer)</td></tr>
<tr><td><code>BEGIN</code> / <code>COMMIT</code> / <code>ROLLBACK</code> transactions</td><td>Planned</td><td>Planned</td><td>Planned</td></tr>
<tr><td>Key-Value / Redis RESP mode</td><td>Unsupported</td><td>Unsupported</td><td>Unsupported</td></tr>
</tbody>
</table></div>

<h2 id="external-diff">Differences vs. PostgreSQL, MySQL, and Redis</h2>
<ul>
  <li><strong>Not wire-compatible:</strong> RustDB does not speak PostgreSQL wire protocol (<code>libpq</code>/<code>psql</code>), MySQL wire protocol, or Redis RESP.</li>
  <li><strong>Strict typing:</strong> Unlike SQLite's dynamic affinity or MySQL's permissive casts, RustDB rejects <code>WHERE id = '1'</code> with <code>[type_mismatch]</code>.</li>
  <li><strong>MySQL reference scripts:</strong> The repository includes standalone <code>mysql/</code> scripts for educational comparison; RustDB never connects to MySQL at runtime.</li>
</ul>
`,
  },
  {
    slug: "reference/cli",
    section: "Reference & Compatibility",
    title: "CLI Reference",
    description: "Verified rustdb-cli subcommands, REPL meta-commands, and exit codes.",
    audience: "All CLI users",
    status: "Verified",
    body: `
<h2 id="subcommands">Subcommands (Matched to <code>rustdb-cli --help</code>)</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Command</th><th>Behavior</th></tr></thead>
<tbody>
<tr><td><code>rustdb-cli create &lt;db_path&gt;</code></td><td>Create a new empty <code>.rdb</code> file (refuses overwriting existing files)</td></tr>
<tr><td><code>rustdb-cli seed &lt;db_path&gt;</code></td><td>Create/open an empty <code>.rdb</code> and seed the synthetic 4-table university demo</td></tr>
<tr><td><code>rustdb-cli open &lt;db_path&gt;</code></td><td>Start interactive multiline SQL REPL (<code>.help</code>, <code>.tables</code>, <code>.schema</code>, <code>.inspect</code>, <code>.backup</code>, <code>.exit</code>)</td></tr>
<tr><td><code>rustdb-cli exec &lt;db_path&gt; &lt;sql&gt;</code></td><td>Execute one SQL statement non-interactively</td></tr>
<tr><td><code>rustdb-cli script &lt;db_path&gt; &lt;file&gt;</code></td><td>Execute a <code>.rsql</code> file one statement at a time</td></tr>
<tr><td><code>rustdb-cli tables &lt;db_path&gt;</code></td><td>List tables in deterministic alphabetical order</td></tr>
<tr><td><code>rustdb-cli schema &lt;db_path&gt; &lt;table&gt;</code></td><td>Print columns, types, nullability, and primary key</td></tr>
<tr><td><code>rustdb-cli inspect &lt;db_path&gt;</code></td><td>Print <code>RUSTDB01</code> header, byte counts, table counts, and hex dump</td></tr>
<tr><td><code>rustdb-cli doctor [db_path]</code></td><td>Read-only check of CLI environment and optional <code>.rdb</code> integrity (never creates/edits files)</td></tr>
<tr><td><code>rustdb-cli backup &lt;src&gt; &lt;dest&gt;</code></td><td>Write validated snapshot backup (refuses overwriting existing destination)</td></tr>
<tr><td><code>rustdb-cli restore &lt;bak&gt; &lt;target&gt; [--safety-backup &lt;p&gt;] --confirm</code></td><td>Validate backup snapshot and atomically replace target</td></tr>
<tr><td><code>rustdb-cli --version</code> / <code>-V</code></td><td>Print version, storage format version, and OS/arch</td></tr>
</tbody>
</table></div>

<h2 id="exit-codes">Structured Exit Codes</h2>
<ul>
  <li><code>0</code>: Success</li>
  <li><code>2</code>: CLI usage or argument error</li>
  <li><code>3</code>: SQL lexer, parser, validation, constraint, or role error</li>
  <li><code>4</code>: Storage file missing, I/O, lock contention, or corrupt snapshot error</li>
</ul>
`,
  },
  {
    slug: "reference/file-format",
    section: "Reference & Compatibility",
    title: "RUSTDB01 Binary Format",
    description: "Exact byte offsets, endianness, type tags, and real hex dump of RUSTDB01 v1.",
    audience: "Storage & systems engineers",
    status: "Verified",
    body: `
<p>Every RustDB <code>.rdb</code> file is a deterministic little-endian binary snapshot encoded by <code>crates/engine/src/codec.rs</code>.</p>

<h2 id="header">Fixed 20-Byte File Header</h2>
<div class="table-wrap"><table class="data-table">
<thead><tr><th>Offset</th><th>Size</th><th>Field</th><th>Encoding</th></tr></thead>
<tbody>
<tr><td><code>0..8</code></td><td>8 B</td><td><code>magic</code></td><td>ASCII <code>RUSTDB01</code> (<code>52 55 53 54 44 42 30 31</code>)</td></tr>
<tr><td><code>8..10</code></td><td>2 B</td><td><code>version</code></td><td><code>u16</code> LE = <code>1</code> (<code>01 00</code>)</td></tr>
<tr><td><code>10..12</code></td><td>2 B</td><td><code>flags</code></td><td><code>u16</code> LE = <code>0</code> (<code>00 00</code>; non-zero rejected)</td></tr>
<tr><td><code>12..20</code></td><td>8 B</td><td><code>payload_len</code></td><td><code>u64</code> LE exact payload byte length after offset 20</td></tr>
</tbody>
</table></div>

<h2 id="real-hex">Verified Seeded File Prefix (<code>2,013</code> Bytes Total)</h2>
<div class="code-block"><div class="code-block-head"><span>hex (RUSTDB01 v1)</span></div><pre>0000: 52 55 53 54 44 42 30 31  01 00 00 00 c9 07 00 00  | RUSTDB01 v1 flags=0 len=1993
0010: 00 00 00 00 04 00 00 00  07 00 00 00 63 6f 75 72  | len_hi | 4 tables | "cour"
0020: 73 65 73 04 00 00 00 09  00 00 00 63 6f 75 72 73  | "ses" | 4 cols | "cours"</pre></div>
<p>All length fields are checked against strict caps (<code>MAX_TABLES = 128</code>, <code>MAX_COLUMNS_PER_TABLE = 64</code>, <code>MAX_ROWS_PER_TABLE = 10,000</code>, <code>MAX_TEXT_BYTES = 64 KiB</code>, <code>MAX_SNAPSHOT_BYTES = 32 MiB</code>) before allocating memory.</p>
`,
  },
  {
    slug: "reference/http-api",
    section: "Reference & Compatibility",
    title: "Local HTTP API",
    description: "Loopback JSON routes served by rustdb-server for Studio.",
    audience: "Backend & tool developers",
    status: "Verified (Loopback Only)",
    body: `
<p><code>rustdb-server</code> binds strictly to <code>127.0.0.1</code> and serves a bounded JSON API (128 KiB request cap). Mutating routes require the session <code>X-RustDB-Token</code> returned by <code>GET /api/status</code>.</p>

<div class="table-wrap"><table class="data-table">
<thead><tr><th>Method &amp; Path</th><th>Purpose</th><th>CSRF Token</th></tr></thead>
<tbody>
<tr><td><code>GET /api/status</code></td><td>Mode, DB filename, byte size, table count, session <code>csrf_token</code></td><td>No</td></tr>
<tr><td><code>GET /api/tables</code></td><td>Catalog table names and row counts</td><td>No</td></tr>
<tr><td><code>GET /api/tables/:name/schema</code></td><td>Column types and PK/NOT NULL flags</td><td>No</td></tr>
<tr><td><code>GET /api/inspect</code></td><td>Live <code>RUSTDB01</code> header metadata, hex dump, and last <code>QueryTrace</code></td><td>No</td></tr>
<tr><td><code>POST /api/query</code></td><td>Execute single SQL statement with JSON body <code>{"sql":"...","role":"admin"}</code></td><td>Required</td></tr>
<tr><td><code>GET /api/backup/download</code></td><td>Download verified <code>RUSTDB01</code> binary snapshot</td><td>No</td></tr>
</tbody>
</table></div>
<p>All 64-bit integer cells serialize as <code>{"type":"integer","value":"9223372036854775807"}</code> strings to preserve exact precision in JavaScript.</p>
`,
  },
  {
    slug: "reference/wasm-api",
    section: "Reference & Compatibility",
    title: "WebAssembly API",
    description: "Exports provided by crates/wasm (rustdb_wasm) for browser sandboxes.",
    audience: "Frontend & WASM developers",
    status: "Verified",
    body: `
<p><code>crates/wasm</code> compiles <code>rustdb-engine</code> directly to <code>wasm32-unknown-unknown</code> via <code>wasm-bindgen</code> and exposes <code>WasmRustDb</code>:</p>
<ul>
  <li><code>WasmRustDb.new_empty()</code> / <code>WasmRustDb.new_seeded_university()</code></li>
  <li><code>WasmRustDb.from_snapshot_bytes(bytes: Uint8Array)</code> (validates <code>RUSTDB01</code> v1 strictly)</li>
  <li><code>status_json()</code> / <code>tables_json()</code> / <code>table_schema_json(name: string)</code></li>
  <li><code>execute_query_json(sql: string, role: string) -&gt; string</code> (returns lossless JSON result + <code>QueryTrace</code>)</li>
  <li><code>inspect_json() -&gt; string</code> (live header, tables, prefix hex, last trace)</li>
  <li><code>export_snapshot_bytes() -&gt; Uint8Array</code> (native-compatible <code>.rdb</code> bytes)</li>
</ul>
`,
  },
  {
    slug: "guides/university-demo",
    section: "Guides & Operations",
    title: "University Records Demo",
    description: "Preserved 4-table synthetic schema and honest application-layer constraint boundary.",
    audience: "Learners & reviewers",
    status: "Verified",
    body: `
<p>RustDB preserves its original 4-table synthetic University Records example (<code>departments</code>, <code>students</code>, <code>courses</code>, <code>enrollments</code>: 4 / 8 / 6 / 10 synthetic rows) accessible via <code>rustdb-cli seed</code> and the <strong>University Records</strong> tab in Studio and the Playground.</p>

<h2 id="boundary">Explicit Enforcement Boundary</h2>
<ul>
  <li><strong>Core RustDB Engine:</strong> Enforces <code>PRIMARY KEY</code>, <code>NOT NULL</code>, and strict column data types on every SQL statement.</li>
  <li><strong><code>UniversityService</code> Application Layer:</strong> Enforces foreign-key parent checks, parent delete/PK-update <code>RESTRICT</code>, unique department names, unique emails, unique <code>(student_id, course_id, semester)</code> tuples, credit hours <code>1..=6</code>, and valid enrollment statuses.</li>
  <li>If raw SQL bypasses an application foreign key, the linked view flags the missing reference transparently rather than crashing.</li>
</ul>
`,
  },
  {
    slug: "guides/backup-restore",
    section: "Guides & Operations",
    title: "Backup & Restore",
    description: "Safely copy and validate .rdb snapshots without overwriting live databases by accident.",
    audience: "Developers",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre># Create a verified backup (refuses to overwrite an existing destination file)
./target/release/rustdb-cli backup ./runtime/quickstart.rdb ./runtime/quickstart_backup.rdb

# Restore with explicit confirmation and automatic safety backup of current file
./target/release/rustdb-cli restore ./runtime/quickstart_backup.rdb ./runtime/quickstart.rdb \\
  --safety-backup ./runtime/pre_restore.rdb --confirm</pre></div>
<p>Restore decodes and validates every table and row in the backup file before replacing the target. Corrupt or truncated backups fail with exit code <code>4</code> without modifying the target database.</p>
`,
  },
  {
    slug: "guides/from-mysql",
    section: "Guides & Operations",
    title: "MySQL Reference Comparison",
    description: "How RustDB compares with the standalone mysql/ reference scripts in this repository.",
    audience: "SQL developers",
    status: "Verified (MySQL 26.10.0)",
    body: `
<p>The <code>mysql/</code> folder contains seven standalone MySQL reference scripts (<code>01_schema.sql</code> through <code>07_cleanup.sql</code>) modeling the same synthetic 4-table domain for direct comparison. RustDB itself never uses or connects to MySQL.</p>
<ul>
  <li><strong>Engine constraints:</strong> MySQL InnoDB enforces <code>FOREIGN KEY ... ON DELETE RESTRICT</code>, <code>UNIQUE</code>, and <code>CHECK</code> inside the storage engine (verified live with error codes <code>1062</code>, <code>1048</code>, <code>1452</code>, <code>1451</code>, <code>3819</code>).</li>
  <li><strong>SQL DCL:</strong> <code>mysql/06_dcl.sql</code> demonstrates real server-side <code>GRANT SELECT</code> / <code>REVOKE SELECT</code> (<code>ERROR 1142</code>), contrasted with RustDB Studio's educational AST role simulator.</li>
</ul>
`,
  },
  {
    slug: "operations/local-server",
    section: "Guides & Operations",
    title: "Running Local Server Safely",
    description: "Configuration flags, default paths, and safe local shutdown for rustdb-server.",
    audience: "Developers",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre>./target/release/rustdb-server \\
  --db ./runtime/university.rdb \\
  --port 3030 \\
  --web-dir ./web \\
  --seed-if-missing</pre></div>
<ul>
  <li><strong>Bind address:</strong> Fixed to <code>127.0.0.1</code> (non-configurable by design until remote authentication is implemented).</li>
  <li><strong>Single writer:</strong> Do not run <code>rustdb-cli</code> mutations concurrently against the same <code>.rdb</code> file while <code>rustdb-server</code> holds its active lock; stop the server with <code>Ctrl-C</code> first or use a separate file path.</li>
</ul>
`,
  },
  {
    slug: "operations/security",
    section: "Guides & Operations",
    title: "Security & Threat Model",
    description: "Implemented mitigations, loopback boundaries, and vulnerability reporting.",
    audience: "Security reviewers",
    status: "Verified",
    body: `
<p>Full details are maintained in <code>SECURITY.md</code> at the repository root. Key verified boundaries:</p>
<ul>
  <li><strong>Zero stacked SQL execution:</strong> Single-statement parser rejects multi-statement payloads before execution.</li>
  <li><strong>Bounded decoding:</strong> Malformed length prefixes in <code>.rdb</code> snapshots cannot trigger unbounded memory allocations.</li>
  <li><strong>XSS-safe UI:</strong> Studio and the Browser Playground render all untrusted database text strictly via <code>textContent</code> and ship a strict Content-Security-Policy header.</li>
  <li><strong>Not production auth:</strong> Do not expose <code>rustdb-server</code> publicly; <code>Demo Role</code> is a local educational AST filter.</li>
</ul>
<p>Report security concerns via the GitHub repository: <a href="https://github.com/AlleyNawaz/RustDB/security" rel="noopener">github.com/AlleyNawaz/RustDB/security</a>.</p>
`,
  },
  {
    slug: "contributing/development",
    section: "Guides & Operations",
    title: "Development & Testing",
    description: "Run the full Rust, Clippy, WebAssembly, benchmark, and static site checks locally.",
    audience: "Contributors",
    status: "Verified",
    body: `
<div class="code-block"><div class="code-block-head"><span>bash</span><button class="copy-btn" data-copy-code>Copy</button></div><pre># Full Rust formatting, tests, Clippy, release build, and privacy scan
./scripts/check-release.sh

# WebAssembly clippy &amp; static site + docs + playground assembly
cargo clippy -p rustdb-wasm --target wasm32-unknown-unknown -- -D warnings
./scripts/build-web.sh

# Reproducible release benchmarks
./benchmarks/run.sh</pre></div>
<p>See <code>CONTRIBUTING.md</code> and <code>docs/internal/CAPABILITY-LEDGER.md</code> for commit conventions and verification gates.</p>
`,
  },
];
