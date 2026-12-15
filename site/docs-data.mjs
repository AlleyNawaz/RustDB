// Task-based, source-verified documentation for RustDB Developer Preview.
// Executable CLI commands and outputs are pulled directly from site/examples/recorded.json,
// which scripts/docs/examples.mjs verifies against the built rustdb-cli binary.

import { codeBlock, notice, statusLabel, tableScroll } from "./lib/html.mjs";
import { REPO_URL } from "./lib/layout.mjs";
import { commandBlock, outputBlock, recordingNote, step, stepWithOutput } from "./lib/examples.mjs";

export const DOC_GROUPS = [
  {
    id: "start",
    label: "Start",
    slugs: [
      "getting-started/overview",
      "getting-started/install",
      "quickstart",
      "getting-started/studio",
      "getting-started/playground",
      "getting-started/embedded",
    ],
  },
  {
    id: "concepts",
    label: "Concepts",
    slugs: [
      "concepts/architecture",
      "concepts/storage",
      "concepts/durability",
      "concepts/browser-storage",
    ],
  },
  {
    id: "sql",
    label: "SQL",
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
    id: "guides",
    label: "Guides",
    slugs: [
      "guides/backup-restore",
      "guides/university-demo",
      "guides/from-mysql",
    ],
  },
  {
    id: "reference",
    label: "Reference",
    slugs: [
      "compatibility",
      "reference/cli",
      "reference/file-format",
      "reference/http-api",
      "reference/wasm-api",
    ],
  },
  {
    id: "operations",
    label: "Operations",
    slugs: [
      "operations/troubleshooting",
      "operations/local-server",
      "operations/security",
    ],
  },
  {
    id: "project",
    label: "Project",
    slugs: ["contributing/development"],
  },
];

export const DOC_PAGES = [
  /* ============================== START ============================== */
  {
    slug: "getting-started/overview",
    section: "Start",
    title: "Overview",
    description: "What RustDB implements today, how to run it, and where its boundaries are.",
    body: `
<p>RustDB is a developer-preview relational database engine written in Rust. Its lexer, recursive-descent parser, validator, executor, in-memory primary-key hash index, and <code>RUSTDB01</code> v1 single-file binary format live in one library crate (<code>crates/engine</code>) with zero external database dependencies.</p>

${notice({
  kind: "info",
  title: "Maturity status: Developer preview",
  html: `<p>RustDB is built for learning database internals, local embedded experiments, and testing a strict SQL subset. It is not ready for production workloads or multi-user network access. Review <a href="/docs/compatibility/">Supported SQL &amp; Compatibility</a> before depending on it.</p>`,
})}

<h2 id="modes">Choose how to run RustDB</h2>
${tableScroll(
  "RustDB execution modes",
  `<table class="data">
    <thead><tr><th scope="col">Mode</th><th scope="col">Artifact</th><th scope="col">Storage</th><th scope="col">Use it for</th></tr></thead>
    <tbody>
      <tr><th scope="row">Native CLI &amp; REPL</th><td><code>rustdb-cli</code></td><td>Local <code>.rdb</code> file</td><td>Scripting, inspection, backup/restore, quickstart</td></tr>
      <tr><th scope="row">Local Studio</th><td><code>rustdb-server</code> / <code>RustDB.app</code></td><td>Local <code>.rdb</code> file on <code>127.0.0.1</code></td><td>Visual schema browser, SQL editor, Live Engine Inspector</td></tr>
      <tr><th scope="row">Embedded Rust API</th><td><code>rustdb-engine</code> crate</td><td><code>NativeFileStore</code> or <code>MemoryStore</code></td><td>Calling SQL directly inside Rust code or unit tests</td></tr>
      <tr><th scope="row">Browser Playground</th><td><code>rustdb-wasm</code> (<code>{{WASM_SIZE_KB}}</code>)</td><td>Browser-local IndexedDB</td><td>Zero-install evaluation at <a href="/playground/">/playground/</a></td></tr>
    </tbody>
  </table>`
)}

<h2 id="scope">Verified capabilities vs. current gaps</h2>
<ul>
  <li><strong>Supported today:</strong> <code>CREATE TABLE</code>, single-row <code>INSERT</code>, single-table <code>SELECT</code> with compound <code>WHERE</code> (<code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses, <code>IS [NOT] NULL</code>), <code>ORDER BY</code> (<code>NULLS LAST</code>), <code>LIMIT</code>/<code>OFFSET</code>, <code>UPDATE ... WHERE</code>, <code>DELETE ... WHERE</code>, and <code>EXPLAIN</code>.</li>
  <li><strong>Data types &amp; constraints:</strong> <code>INTEGER</code> (64-bit signed <code>i64</code>), <code>TEXT</code> (UTF-8), <code>BOOLEAN</code>, <code>NULL</code>, single-column <code>PRIMARY KEY</code>, and <code>NOT NULL</code>.</li>
  <li><strong>Not yet implemented:</strong> <code>JOIN</code>, <code>GROUP BY</code>, aggregates (<code>COUNT</code>, <code>SUM</code>, etc.), <code>LIKE</code>, <code>ALTER</code>, <code>DROP</code>, engine-level <code>FOREIGN KEY</code>/<code>UNIQUE</code>, multi-statement transactions, write-ahead logging (WAL), and authenticated remote networking.</li>
</ul>

<h2 id="next">Next</h2>
<p>Continue to <a href="/docs/getting-started/install/">Installation</a> to build or package RustDB, or jump directly to the <a href="/playground/">Browser Playground</a>.</p>
`,
  },

  {
    slug: "getting-started/install",
    section: "Start",
    title: "Installation",
    description: "Install RustDB on macOS, Linux, or Windows, check CPU architecture, and verify the CLI.",
    body: `
<p><strong>Task:</strong> Install the RustDB CLI and local Studio server, verify your CPU architecture, and confirm <code>rustdb-cli doctor</code> succeeds.</p>

<h2 id="macos-dmg">Install the macOS app</h2>
<p>Find the Developer Preview and Official Notarized Release channels on <a href="/downloads/#macos">Downloads</a>. The developer preview is ad-hoc signed and has not been notarized by Apple. macOS may warn or block it on first launch.</p>
<ul>
  <li><strong>Architectures:</strong> Separate DMGs for Apple Silicon (<code>arm64</code>) and Intel (<code>x86_64</code>). Never guess architecture from a browser user agent. Check your Mac via <strong>Apple menu &gt; About This Mac</strong> (Chip: Apple M-series = <code>arm64</code>; Processor: Intel = <code>x86_64</code>), or run <code>uname -m</code> in Terminal (<code>arm64</code> vs <code>x86_64</code>).</li>
  <li><strong>Minimum OS build target:</strong> macOS 12.0. The install test linked beside each preview DMG records the macOS version used for testing.</li>
  <li><strong>Install &amp; data locations:</strong> App installs to <code>/Applications/RustDB.app</code>. First launch creates an empty database at <code>~/Library/Application Support/RustDB/studio.rdb</code> and logs under <code>~/Library/Logs/RustDB/</code>. Linking <code>rustdb-cli</code> into <code>~/.local/bin</code> is an explicit opt-in action inside the app and never edits shell config files automatically.</li>
</ul>
<p>Before opening the downloaded DMG, compare <code>shasum -a 256 &lt;filename.dmg&gt;</code> with the published checksum. Open the verified DMG, drag <code>RustDB.app</code> into Applications, eject the DMG, and open RustDB from Applications. If macOS cannot verify the developer and you trust the verified download, use <a href="https://support.apple.com/en-us/102445">Apple’s per-app Open Anyway procedure</a> if offered. Keep Gatekeeper enabled. Stop if macOS reports damage or malware.</p>

<h2 id="source-build">Install from source with Cargo (working path today)</h2>
<p><strong>Prerequisites:</strong> Git and a stable Rust toolchain supporting Rust edition 2024 (<code>rustc</code> 1.85 or newer; verified with <code>rustc 1.100.1</code> on macOS arm64 and Ubuntu x86_64). No <code>curl | sh</code> installer is used, and RustDB is not yet published to <code>crates.io</code>, Homebrew, apt, or Docker Hub.</p>

${codeBlock({
  lang: "bash",
  label: "macOS / Linux (bash or zsh)",
  code: `git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked`,
})}

<p>To use <code>rustdb-cli</code> without typing <code>./target/release/</code> during this terminal session (leaves your shell profile untouched):</p>

${codeBlock({
  lang: "bash",
  label: "Add to PATH for this session only",
  code: `export PATH="$PWD/target/release:$PATH"`,
})}

<p><strong>Windows (PowerShell):</strong> Standard Cargo build conventions apply (not directly executed on a Windows host in this project yet):</p>

${codeBlock({
  lang: "powershell",
  label: "Windows PowerShell (illustrative; not tested on Windows)",
  code: `git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked
.\\target\\release\\rustdb-cli.exe --version`,
})}

<h2 id="verify">Verify the installation</h2>
<p>Run <code>--version</code> and the read-only <code>doctor</code> check. <code>doctor</code> never creates or modifies database files.</p>

${stepWithOutput("install", "version")}
${stepWithOutput("install", "doctor")}
${recordingNote()}

<h2 id="local-dmg">Build the macOS developer preview locally</h2>
<p>On an Apple Silicon Mac with Xcode Command Line Tools and Rust installed, build and test a developer preview DMG. Intel contributors can use <code>x86_64</code> on a compatible native toolchain.</p>
${codeBlock({
  lang: "bash",
  label: "macOS contributor preview build",
  code: `scripts/macos/build-app.sh arm64
scripts/macos/sign.sh arm64 --ad-hoc
scripts/macos/build-dmg.sh arm64
scripts/macos/verify.sh arm64
scripts/macos/install-test.sh arm64`,
})}

<h2 id="failures">Common installation failures</h2>
<ul>
  <li><strong>Edition 2024 compiler error:</strong> Run <code>rustup update stable</code> and confirm <code>rustc --version</code> is 1.85 or newer.</li>
  <li><strong><code>rustdb-cli: command not found</code>:</strong> Run <code>export PATH="$PWD/target/release:$PATH"</code> or invoke <code>./target/release/rustdb-cli</code> directly.</li>
  <li><strong>More errors:</strong> See <a href="/docs/operations/troubleshooting/">Troubleshooting</a>.</li>
</ul>

<h2 id="next">Next</h2>
<p>Run your first database session in <a href="/docs/quickstart/">Quickstart</a>.</p>
`,
  },

  {
    slug: "quickstart",
    section: "Start",
    title: "Quickstart: Browser & Native Persistence",
    description: "Run your first SQL queries immediately in the browser with zero install, or create a native .rdb file via rustdb-cli and verify persistence.",
    body: `
<h2 id="browser-quickstart">Fastest path: Run SQL directly in your browser (zero install)</h2>
<p>You do not need Cargo, Docker, a DMG installer, or a local server to use RustDB. Open <a href="/playground/">RustDB Web Studio</a> to run the compiled pure-Rust WebAssembly engine inside a dedicated browser Web Worker with local IndexedDB persistence:</p>
<ol>
  <li>Open <a href="/playground/"><code>/playground/</code></a> and click <strong>Create Empty DB</strong> (or <strong>Create Sample DB</strong> to inspect pre-seeded <code>notes</code> and <code>tags</code> tables).</li>
  <li>Run SQL with <code>Ctrl/Cmd + Enter</code> (or <strong>Run Script</strong> for atomic multi-statement scripts):</li>
</ol>
${codeBlock({
  lang: "sql",
  label: "Browser SQL Studio",
  code: `CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN NOT NULL DEFAULT false);
INSERT INTO notes (id, title) VALUES (1, 'Runs locally in WebAssembly'), (2, 'Persists in IndexedDB');
SELECT id, title, done FROM notes ORDER BY id ASC;`,
})}
<ol start="3">
  <li>Click <strong>Explain</strong> to inspect the live visual execution plan, then refresh the page to confirm your database reopens automatically from IndexedDB.</li>
  <li>Click <strong>Import / Export</strong> anytime to download a portable <code>.rdb</code> binary snapshot, <code>.sql</code> script, <code>.csv</code>, or lossless <code>.json</code> file.</li>
</ol>
${notice({
  kind: "info",
  title: "Browser storage quotas and backups",
  html: `<p>Browser databases stay on your device inside origin-scoped IndexedDB, guarded by per-database Web Locks and atomic generation commits. Clearing browser site data or running in strict private mode can evict local data; export a <code>.rdb</code> backup for anything important. Read <a href="/docs/concepts/browser-storage/">Browser Storage &amp; Safety</a>.</p>`,
})}

<h2 id="native-quickstart">Native CLI quickstart (local disk file)</h2>
<p><strong>Task:</strong> Create a disposable database file in a scratch folder, run your first SQL statements, inspect the query plan, confirm data persists after closing, and know where your files live.</p>
<p><strong>Prerequisites:</strong> <code>rustdb-cli</code> available on <code>PATH</code> from <a href="/docs/getting-started/install/">Installation</a> (or prefix each command with <code>./target/release/</code>).</p>
<p><strong>Expected result:</strong> A 179-byte <code>notes.rdb</code> file with 1 table and 3 rows that survives reopening in a fresh process, verified by <code>rustdb-cli doctor</code>.</p>

<h2 id="step-1-scratch">1. Create a scratch directory and database file</h2>
<p>Always experiment in a disposable folder so you never overwrite an existing database.</p>
${codeBlock({
  lang: "bash",
  label: "Terminal",
  code: `mkdir -p /tmp/rustdb-quickstart
cd /tmp/rustdb-quickstart`,
})}
${stepWithOutput("first-session", "create")}

<h2 id="step-2-schema-and-rows">2. Create a table and insert rows</h2>
<p>Define <code>notes</code> with an <code>INTEGER PRIMARY KEY</code>, a required <code>TEXT</code> column, and a nullable <code>BOOLEAN</code> column, then insert three rows (omitting <code>done</code> on row 3 stores <code>NULL</code>).</p>
${commandBlock([
  step("first-session", "create-table"),
  step("first-session", "insert-1"),
  step("first-session", "insert-2"),
  step("first-session", "insert-3"),
])}
${outputBlock(step("first-session", "create-table"), { label: "Output (first command)" })}

<h2 id="step-3-query">3. Query and filter rows</h2>
<p>Run <code>SELECT</code> with <code>ORDER BY</code>, then update a row and query using both boolean equality and <code>IS NULL</code>.</p>
${stepWithOutput("first-session", "select-all")}
${stepWithOutput("first-session", "update")}
${stepWithOutput("first-session", "select-done")}
${stepWithOutput("first-session", "select-null")}

<h2 id="step-4-explain">4. Inspect the execution plan</h2>
<p><code>EXPLAIN</code> shows the actual operator pipeline without touching disk. Equality lookups on the primary key use the in-memory hash index (<code>PrimaryKeyIndexScan</code>).</p>
${stepWithOutput("first-session", "explain")}

<h2 id="persistence">5. Verify close and reopen persistence</h2>
<p>Every <code>rustdb-cli exec</code> invocation is a separate OS process that opens <code>notes.rdb</code>, applies the write via a synced temp file and atomic rename, and exits. Reopen the file in the interactive REPL (<code>rustdb-cli open</code>) and run <code>doctor</code> to confirm the saved bytes decode cleanly:</p>
${stepWithOutput("first-session", "reopen")}
${stepWithOutput("first-session", "doctor")}
${notice({
  kind: "info",
  title: "Clean restart vs. power-loss durability",
  html: `<p>This confirms clean process-restart persistence and atomic file replacement. RustDB does not yet ship a write-ahead log (WAL) or physical power-cut certification. Read <a href="/docs/concepts/durability/">Durability &amp; Failure Boundaries</a>.</p>`,
})}

<h2 id="step-6-errors">6. See how errors behave</h2>
<p>Constraint violations and unsupported SQL exit with code <code>3</code> and leave <code>notes.rdb</code> untouched:</p>
${stepWithOutput("first-session", "duplicate")}
${stepWithOutput("first-session", "unsupported")}

<h2 id="step-7-exit-and-cleanup">7. Safe exit, file location, and cleanup</h2>
<ul>
  <li>In the interactive REPL (<code>rustdb-cli open notes.rdb</code>), type <code>.exit</code> or press <code>Ctrl-D</code> to close cleanly.</li>
  <li>Your data lives in the exact file path you passed (<code>/tmp/rustdb-quickstart/notes.rdb</code>) alongside an empty advisory lock file (<code>notes.rdb.lock</code>).</li>
  <li>To clean up the scratch database when finished, delete the folder: <code>rm -rf /tmp/rustdb-quickstart</code>.</li>
</ul>

${recordingNote()}

<h2 id="next">Next</h2>
<ul>
  <li>Browse <a href="/docs/compatibility/">Supported SQL &amp; Compatibility</a> to see every accepted and rejected clause.</li>
  <li>Learn <a href="/docs/guides/backup-restore/">Backup &amp; Restore</a> before storing data you care about.</li>
  <li>Open <a href="/docs/getting-started/studio/">RustDB Studio</a> to inspect schemas and binary bytes visually.</li>
</ul>
`,
  },

  {
    slug: "getting-started/studio",
    section: "Start",
    title: "RustDB Studio",
    description: "Run the three-pane workbench UI locally against a .rdb file or via the macOS launcher app.",
    body: `
<p>RustDB Studio is the three-pane web workbench shared by the local loopback server (<code>rustdb-server</code>), the macOS launcher app (<code>RustDB.app</code>), and the <a href="/playground/">Browser Playground</a>.</p>

<h2 id="launch">Launch Studio locally</h2>
<p>Start <code>rustdb-server</code> against a local file (<code>--seed-if-missing</code> creates and populates the synthetic 4-table university demo only when the file does not exist yet):</p>
${codeBlock({
  lang: "bash",
  label: "Terminal",
  code: `./target/release/rustdb-server --db ./runtime/studio.rdb --port 3030 --web-dir ./web --seed-if-missing
# Open http://127.0.0.1:3030 in your browser. Press Ctrl-C to stop cleanly.`,
})}

<h2 id="panes">What each pane shows</h2>
<ul>
  <li><strong>Catalog &amp; Schema (left):</strong> Tables with row counts, column types, and <code>PK</code> / <code>NN</code> constraint badges.</li>
  <li><strong>SQL Editor &amp; Results (center):</strong> Execute with <code>Ctrl/Cmd+Enter</code>, view byte-offset errors, lossless 64-bit integer rendering, and XSS-safe <code>textContent</code> cells. <code>DELETE</code> opens a native <code>&lt;dialog&gt;</code> confirmation prompt.</li>
  <li><strong>Live Engine Inspector (right):</strong> Real token counts, rows scanned, disk-write indicator, execution steps, parsed AST JSON, and live <code>RUSTDB01</code> header + prefix hex bytes directly from Rust.</li>
</ul>

<figure class="doc-figure">
  <img src="/assets/screenshots/workbench_sql_light.png" alt="RustDB Studio light theme showing table explorer, SQL query editor, query results, and Live Engine Inspector" width="1024" height="640">
  <figcaption>RustDB Studio running locally on 127.0.0.1:3030 against a native .rdb file.</figcaption>
</figure>

<h2 id="next">Next</h2>
<p>Read <a href="/docs/operations/local-server/">Running Local Server &amp; File Locations</a> for flags, lock boundaries, and macOS app data paths.</p>
`,
  },

  {
    slug: "getting-started/playground",
    section: "Start",
    title: "RustDB Web Studio & SQL Execution Modes",
    description: "Run individual statements, selections, scripts, transactions, and multi-result queries directly in your browser with the pure-Rust WebAssembly engine.",
    body: `
<p>The <a href="/playground/">RustDB Web Studio</a> compiles <code>crates/engine</code> directly to <code>wasm32-unknown-unknown</code> (<code>{{WASM_SIZE_KB}}</code>) and executes it inside a dedicated Web Worker. No JavaScript SQL emulator, external server, or installation is involved; parsing, validation, planning, transactions, and <code>RUSTDB01</code> v1/v2 binary encoding run in the same Rust engine as the native CLI.</p>

<h2 id="execution-modes">Seven SQL execution modes</h2>
<p>RustDB Web Studio detects statement boundaries using the same quote-aware, comment-aware lexical rules as RustDB's Rust lexer (semicolons inside single-quoted strings or <code>--</code> comments never split statements). Single statements work with or without a trailing semicolon.</p>
<ul>
  <li><strong>Run Current Statement (default when nothing is selected):</strong> Place the cursor anywhere inside a single-line or multi-line statement and click <strong>Run</strong> (or press <code>Ctrl/Cmd + Enter</code>). Only that complete statement runs. Placing the cursor on an empty or comment line highlights the nearest statement without running it unexpectedly.</li>
  <li><strong>Run Selected SQL:</strong> Highlight one statement, multiple statements, or a single line in a larger script. The primary button switches to <strong>Run Selection</strong> and executes only the highlighted SQL. Incomplete selections report the exact problem without expanding your selection.</li>
  <li><strong>Run Current Line (<code>Alt/Option + Enter</code>):</strong> Runs the physical line at the cursor when it contains a complete statement. If the line is part of a multi-line statement, Studio explains the fragment and offers a <strong>Run Complete Statement</strong> action.</li>
  <li><strong>Run Entire Script (<code>Ctrl/Cmd + Shift + Enter</code>):</strong> Executes every complete statement in the active editor tab in original order and records individual status, duration, affected/returned rows, and persistence state for each statement.</li>
  <li><strong>Run From Cursor:</strong> Executes the statement containing the cursor and every statement after it, skipping earlier statements.</li>
  <li><strong>Run Until Cursor:</strong> Highlights and executes every statement from the start of the tab through the statement containing the cursor.</li>
  <li><strong>Run and Advance (<code>Ctrl/Cmd + Alt/Option + Enter</code>):</strong> Runs the current statement and moves the cursor to the start of the next executable statement without running it automatically.</li>
</ul>
<p>You can also click the subtle <strong>Run icon</strong> in the editor gutter beside the first line of any executable statement (comments, blank lines, and continuation lines do not display run icons).</p>

<h2 id="script-policies">Script error handling and multiple result sets</h2>
<ul>
  <li><strong>Stop on error (default):</strong> Stops at the first failing statement, preserves earlier committed statements, and marks remaining statements as <em>Not executed</em>.</li>
  <li><strong>Continue on error:</strong> Continues running independent statements after a failure (warning that partial database changes may persist). Never continues inside an open explicit transaction.</li>
  <li><strong>In transaction:</strong> Wraps the script in RustDB's real <code>BEGIN</code> / <code>COMMIT</code> / <code>ROLLBACK</code> transaction engine so any failure rolls back all earlier changes. Scripts that already contain explicit transaction commands are never double-wrapped.</li>
  <li><strong>Multiple result sets and failed-result separation:</strong> Running a script with several <code>SELECT</code> statements creates separate result tabs (for example <code>Result 1: students</code>, <code>Result 2: courses</code>) with independent sorting, pagination, Copy TSV, CSV export, and typed JSON export. When a later query fails, Results switches to an explicit <strong>Current: Failed</strong> view while preserving earlier successful rows behind clearly labeled read-only <strong>Previous</strong> result tabs.</li>
</ul>

<h2 id="diagnostics-and-formatting">Diagnostics, autocomplete, formatting, and history</h2>
<ul>
  <li><strong>Document-accurate errors, Apply Fix, and Define Columns:</strong> Errors from anywhere in a multi-line script or selected SQL map back to their exact original document line and column. Beginner-friendly explanations include <strong>Apply Fix</strong> (edits only the failing statement and never auto-executes), <strong>Define Columns</strong> (opens the visual Create Table Wizard with your table name pre-filled), <strong>Copy Example</strong>, <strong>View Documentation</strong>, and collapsible <strong>Technical Details</strong>.</li>
  <li><strong>Context-aware autocomplete and auto-parentheses:</strong> Suggests active tables, qualified <code>table.column</code> and <code>alias.column</code> names, foreign-key <code>JOIN ON</code> pairs, <code>CREATE TABLE</code> templates, and verified capabilities only, and automatically pairs parentheses outside strings and comments.</li>
  <li><strong>SQL Formatter (<code>Ctrl/Cmd + Shift + F</code>):</strong> Formats either the selected SQL or the full script while preserving string literals, identifiers, comments, and semantics.</li>
  <li><strong>Per-statement local history:</strong> Records each executed statement independently in browser-local storage with search, Success/Failed filters, Restore, Copy, Run, and Delete controls.</li>
  <li><strong>Build Info and safe updates:</strong> The bottom status bar displays the live engine version, deployed application commit, WebAssembly runtime, <strong>Check for updates</strong>, and <strong>Backup DB</strong>. Update reloads preserve IndexedDB databases and unsaved SQL tabs and block reloads while a query or uncommitted transaction is active.</li>
</ul>

<h2 id="shortcuts">Keyboard shortcuts</h2>
<p>All shortcuts below work across macOS, Windows, and Linux and can be customized or reset in <strong>Settings</strong>:</p>
<table>
  <thead>
    <tr><th>Shortcut</th><th>Action</th></tr>
  </thead>
  <tbody>
    <tr><td><code>Ctrl/Cmd + Enter</code></td><td>Run selected SQL or current statement</td></tr>
    <tr><td><code>Ctrl/Cmd + Shift + Enter</code></td><td>Run entire script</td></tr>
    <tr><td><code>Alt/Option + Enter</code></td><td>Run current line</td></tr>
    <tr><td><code>Ctrl/Cmd + Alt/Option + Enter</code></td><td>Run current statement and advance</td></tr>
    <tr><td><code>Ctrl/Cmd + S</code></td><td>Save query locally</td></tr>
    <tr><td><code>Ctrl/Cmd + Space</code></td><td>Show context-aware autocomplete</td></tr>
    <tr><td><code>Escape</code></td><td>Dismiss autocomplete, menus, or dialogs</td></tr>
    <tr><td><code>Ctrl/Cmd + Shift + F</code></td><td>Format SQL (selection or script)</td></tr>
    <tr><td><code>Ctrl/Cmd + K</code></td><td>Open Command Palette</td></tr>
  </tbody>
</table>

<h2 id="differences">How browser mode differs from native mode</h2>
<ul>
  <li><strong>Same engine:</strong> Same SQL subset, joins, aggregates, transactions, secondary B-Tree indexes, KV store with TTL, <code>EXPLAIN</code>, and <code>RUSTDB01</code> v1/v2 binary snapshots.</li>
  <li><strong>Local browser storage only:</strong> Data stays in your browser's IndexedDB with generation-based CAS commits and cross-tab writer locks (never sent to a server). Clearing browser site data deletes it.</li>
  <li><strong>Portable files:</strong> Use <strong>Import / Export</strong> to download a native-compatible <code>.rdb</code> backup and open it with <code>rustdb-cli</code>, or import a native <code>.rdb</code> or CSV file into your browser.</li>
</ul>

<p><a class="btn btn-primary" href="/playground/">Open RustDB Web Studio</a></p>
`,
  },

  {
    slug: "getting-started/embedded",
    section: "Start",
    title: "Embedded Rust API",
    description: "Call rustdb-engine directly inside a Rust program with NativeFileStore or MemoryStore.",
    body: `
<p><code>crates/engine</code> (<code>rustdb_engine</code>) has zero HTTP, GUI, or external database dependencies. Because RustDB is not yet published to <code>crates.io</code>, add it as a local path or Git dependency.</p>

<h2 id="cargo-dep">Add the dependency</h2>
${codeBlock({
  lang: "toml",
  label: "Cargo.toml (path dependency example)",
  code: `[dependencies]
rustdb-engine = { path = "../RustDB/crates/engine" }`,
})}

<h2 id="example">Minimal embedded usage</h2>
<p class="example-note">Non-executable excerpt illustrating the verified <code>Engine::open</code> and <code>Engine::execute</code> API (see <code>crates/engine/tests/</code> for automated coverage).</p>
${codeBlock({
  lang: "rust",
  label: "Rust (illustrative excerpt)",
  code: `use rustdb_engine::{Engine, NativeFileStore, QueryResult};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let store = NativeFileStore::create("./runtime/embedded_demo.rdb")?;
    let mut engine = Engine::open(store)?;

    engine.execute("CREATE TABLE kv (id INTEGER PRIMARY KEY, label TEXT NOT NULL);")?;
    engine.execute("INSERT INTO kv VALUES (1, 'embedded-row');")?;

    if let QueryResult::Select { rows, rows_scanned, .. } =
        engine.execute("SELECT id, label FROM kv WHERE id = 1;")?
    {
        println!("Found {} row(s) after scanning {} row(s)", rows.len(), rows_scanned);
    }
    Ok(())
}`,
})}

<h2 id="rustdoc">Generate API documentation</h2>
${codeBlock({
  lang: "bash",
  label: "Terminal",
  code: `cargo doc --workspace --no-deps --open`,
})}
<p>Use <code>MemoryStore::new_empty()</code> for ephemeral in-memory tests. Engine APIs are at Developer Preview (<code>0.1.0</code>) and may change.</p>
`,
  },

  /* ============================== CONCEPTS ============================== */
  {
    slug: "concepts/architecture",
    section: "Concepts",
    title: "Engine Architecture",
    description: "How a SQL statement flows through the lexer, parser, validator, executor, and storage codec.",
    body: `
<p>The Cargo workspace separates the database core (<code>crates/engine</code>) from the three entry points that wrap it: <code>crates/cli</code>, <code>crates/server</code>, and <code>crates/wasm</code>.</p>

<h2 id="pipeline">Five-stage execution pipeline</h2>
<ol>
  <li><strong>Lexer (<code>crates/engine/src/lexer.rs</code>):</strong> Scans UTF-8 input with byte spans, skips <code>--</code> line comments, decodes doubled single quotes (<code>''</code>), enforces <code>MAX_SQL_BYTES = 64 KiB</code>, and parses full <code>i64</code> integers including <code>i64::MIN</code>.</li>
  <li><strong>Parser (<code>crates/engine/src/parser.rs</code>):</strong> Recursive-descent parser building typed AST nodes (<code>ast.rs</code>). Rejects stacked multi-statement input and bounds predicate recursion at <code>MAX_PREDICATE_DEPTH = 32</code>.</li>
  <li><strong>Validator &amp; Planner (<code>crates/engine/src/validate.rs</code>):</strong> Resolves tables and columns, rejects implicit type coercions, and detects exact primary-key equality lookups via <code>extract_pk_point_lookup()</code>.</li>
  <li><strong>Executor (<code>crates/engine/src/executor.rs</code>):</strong>
    <ul>
      <li><code>SELECT</code> / <code>EXPLAIN</code>: Read-only, zero disk writes. Uses <code>PrimaryKeyIndexScan</code> for top-level PK equality or <code>SeqScan</code> + SQL 3-valued <code>NULL</code> filter, stable <code>ORDER BY</code> (<code>NULLS LAST</code>), and <code>LIMIT</code>/<code>OFFSET</code>.</li>
      <li>Writes (<code>CREATE TABLE</code>, <code>INSERT</code>, <code>UPDATE</code>, <code>DELETE</code>): Clones a candidate <code>Database</code>, applies and checks all table invariants, calls <code>store.save(&amp;candidate)</code>, and commits to memory only on <code>Ok</code>.</li>
    </ul>
  </li>
  <li><strong>Codec &amp; Storage (<code>codec.rs</code>, <code>storage.rs</code>):</strong> Deterministic little-endian <code>RUSTDB01</code> v1 snapshot encoding behind the <code>StorageBackend</code> trait (<code>NativeFileStore</code> and <code>MemoryStore</code>).</li>
</ol>
`,
  },

  {
    slug: "concepts/storage",
    section: "Concepts",
    title: "Storage & Indexing Model",
    description: "Single-file RUSTDB01 snapshots, whole-file rewrite trade-offs, and the in-memory PK hash index.",
    body: `
<p>RustDB stores both schema definitions and table rows in one deterministic binary file (<code>.rdb</code>) built directly on Rust <code>std::fs</code>.</p>

<h2 id="pk-index">In-memory primary-key hash index</h2>
<p>Every table with a <code>PRIMARY KEY</code> maintains a <code>HashMap&lt;Value, usize&gt;</code> in memory mapping each key to its row position:</p>
<ul>
  <li><strong>Point reads:</strong> Top-level <code>WHERE pk = literal</code> probes one row via <code>PrimaryKeyIndexScan</code> instead of scanning the table (measured at ~3.6x the median throughput of a full scan on 1,000 rows in <a href="/benchmarks/">Benchmarks</a>).</li>
  <li><strong>Insert uniqueness:</strong> Duplicate primary keys are rejected in O(1) before writing.</li>
  <li><strong>Boundaries:</strong> The hash map lives only in memory and is rebuilt when decoding the file on open. Range comparisons (<code>&lt;</code>, <code>&gt;</code>) and non-PK columns still run a linear <code>SeqScan</code>. Persistent on-disk B+ trees are tracked as research on the <a href="/roadmap/#item-btree-indexes">roadmap</a>.</li>
</ul>

<h2 id="snapshot-tradeoff">Whole-snapshot write trade-off</h2>
<p>Because every write rewrites and fsyncs the entire file, durable single-row inserts are slow (~119 inserts/s on an Apple M1 laptop in <a href="/benchmarks/#group-writes">Benchmarks</a>) and bounded by explicit safety caps (<code>MAX_SNAPSHOT_BYTES = 32 MiB</code>, <code>MAX_ROWS_PER_TABLE = 10,000</code>). Write-ahead logging (WAL) and incremental page storage are Priority 1 next work on the <a href="/roadmap/#item-wal-pages">roadmap</a>.</p>
`,
  },

  {
    slug: "concepts/durability",
    section: "Concepts",
    title: "Durability & Failure Boundaries",
    description: "Exact atomic save steps, what fault injection tests cover, and what is not guaranteed yet.",
    body: `
<p><code>NativeFileStore::save()</code> never overwrites the live <code>.rdb</code> file in place. Every committed native write executes five steps:</p>
<ol>
  <li>Acquire an exclusive OS advisory lock (<code>File::try_lock()</code>) on the sibling <code>&lt;db&gt;.lock</code> file.</li>
  <li>Create a new sibling temporary file via <code>OpenOptions::create_new(true)</code>.</li>
  <li>Encode the validated <code>RUSTDB01</code> v1 snapshot, call <code>write_all()</code>, <code>flush()</code>, and <code>sync_all()</code> (<code>F_FULLFSYNC</code> on macOS).</li>
  <li>Atomically replace the target file with <code>std::fs::rename()</code>.</li>
  <li>Sync the parent directory. If post-rename directory sync fails, the engine returns <code>ErrorKind::StorageUncertain</code> explicitly rather than reporting silent success.</li>
</ol>

<h2 id="tested">Verified fault behavior</h2>
<ul>
  <li><strong>Every-byte truncation:</strong> All prefix lengths <code>0..N</code> of a valid snapshot return <code>[storage_corrupt]</code> without panicking.</li>
  <li><strong>Simulated write failpoints:</strong> <code>FailBeforeWrite</code>, <code>FailBeforeRename</code>, and <code>FailAfterRenameSync</code> tests confirm pre-commit failures leave both disk and memory state unchanged.</li>
  <li><strong>Process restart:</strong> Separate-process CLI tests confirm saved schema and rows decode cleanly after exit.</li>
</ul>

<h2 id="not-guaranteed">Not guaranteed today</h2>
<p>RustDB does not yet provide a write-ahead log (WAL), multi-statement ACID transactions, concurrent multi-writer access, or physical power-cut certification across arbitrary disk controllers.</p>
`,
  },

  {
    slug: "concepts/browser-storage",
    section: "Concepts",
    title: "Browser Storage & Safety",
    description: "How multi-database IndexedDB persistence, Web Locks, generation CAS commits, corruption rollback, and .rdb backups work in /playground/.",
    body: `
<p><a href="/playground/">RustDB Web Studio</a> executes the compiled pure-Rust <code>rustdb-engine</code> inside a dedicated ES-module Web Worker and stores multiple isolated local databases inside origin-scoped IndexedDB (<code>rustdb_studio_v2</code>). No remote SQL server or native daemon is ever contacted.</p>

${tableScroll(
  "Native disk storage vs browser Web Studio storage",
  `<table class="data">
    <thead><tr><th scope="col">Property</th><th scope="col">Native (CLI / Server / App)</th><th scope="col">Browser Web Studio (/playground/)</th></tr></thead>
    <tbody>
      <tr><th scope="row">Engine</th><td>Native <code>rustdb-engine</code></td><td>Same pure-Rust <code>rustdb-engine</code> compiled to <code>wasm32</code> (<code>{{WASM_SIZE_KB}}</code>) in a Web Worker</td></tr>
      <tr><th scope="row">File format</th><td><code>RUSTDB01</code> v1 / v2 (CRC32) <code>.rdb</code></td><td>Identical portable <code>RUSTDB01</code> v1 / v2 (CRC32) bytes</td></tr>
      <tr><th scope="row">Storage</th><td>Local OS filesystem</td><td>Multi-database origin-scoped IndexedDB with atomic generation CAS commits</td></tr>
      <tr><th scope="row">Concurrency guard</th><td>OS advisory <code>.lock</code> file</td><td>Per-database Web Locks (<code>navigator.locks</code>) + <code>BroadcastChannel</code> sync + read-only fallback</td></tr>
      <tr><th scope="row">Corruption recovery</th><td>Atomic temp-file rename + <code>doctor</code></td><td>Previous committed generation retained (<code>previousBytes</code>) + explicit recovery screen</td></tr>
      <tr><th scope="row">Permanence</th><td>Stays until deleted</td><td>Survives normal reloads; subject to browser storage quotas and site-data eviction</td></tr>
    </tbody>
  </table>`
)}

<h2 id="quotas">Quotas, private browsing, and backups</h2>
<ul>
  <li><strong>No silent data loss:</strong> If IndexedDB is blocked (for example, in strict private browsing), Web Studio fails visibly and requires explicit opt-in before enabling Temporary Memory Mode.</li>
  <li><strong>Storage quota visibility:</strong> Open <strong>Inspector -> Storage</strong> inside Web Studio to inspect live <code>navigator.storage.estimate()</code> usage, persistence grant status, snapshot generation, and byte size.</li>
  <li><strong>Portable backups:</strong> Use <strong>Import / Export</strong> to download a binary <code>.rdb</code> snapshot that opens identically in another browser or with native <code>rustdb-cli</code>.</li>
</ul>
`,
  },

  /* ============================== SQL ============================== */
  {
    slug: "sql/overview",
    section: "SQL",
    title: "SQL Subset Overview",
    description: "Exact statements accepted by the parser, identifier and string rules, and hard limits.",
    body: `
<p>RustDB implements a strict, deterministic SQL subset. Familiar keywords from PostgreSQL or MySQL are never silently coerced or ignored: anything unimplemented is rejected explicitly with <code>[unsupported_syntax]</code> or <code>[parse_error]</code>.</p>

<h2 id="statements">Accepted statements</h2>
<ul>
  <li><code>CREATE TABLE [IF NOT EXISTS] name (col TYPE [PRIMARY KEY] [NOT NULL] [UNIQUE] [DEFAULT lit] [CHECK (expr)] [REFERENCES parent(col) [ON DELETE RESTRICT|CASCADE]], ...);</code></li>
  <li><code>DROP TABLE [IF EXISTS] name;</code> and <code>ALTER TABLE name RENAME TO ... | ADD COLUMN ... | RENAME COLUMN ... | DROP COLUMN ...;</code></li>
  <li><code>CREATE [UNIQUE] INDEX [IF NOT EXISTS] idx ON name (col);</code> and <code>DROP INDEX [IF EXISTS] idx;</code></li>
  <li><code>INSERT INTO name [(c1, c2)] VALUES (lit1, lit2), (...);</code> (single or atomic multi-row)</li>
  <li><code>SELECT [DISTINCT] * | expr [AS alias], ... FROM name [alias] [INNER|LEFT JOIN ...] [WHERE expr] [GROUP BY ...] [HAVING ...] [ORDER BY ...] [LIMIT n] [OFFSET m];</code></li>
  <li><code>UPDATE name SET c1 = lit1, ... WHERE expr;</code> and <code>DELETE FROM name WHERE expr;</code> (<code>WHERE</code> required)</li>
  <li><code>BEGIN [TRANSACTION];</code>, <code>COMMIT;</code>, <code>ROLLBACK;</code>, <code>SAVEPOINT sp;</code>, <code>ROLLBACK TO sp;</code>, <code>RELEASE SAVEPOINT sp;</code></li>
  <li><code>EXPLAIN &lt;statement&gt;;</code> and bounded key-value commands <code>KV SET / GET / DEL / EXISTS / TTL / KEYS</code></li>
</ul>

<h2 id="lexical">Identifiers, strings, comments, and limits</h2>
<ul>
  <li><strong>Identifiers:</strong> Unquoted ASCII <code>[A-Za-z_][A-Za-z0-9_]*</code> (max 64 bytes), folded to lowercase.</li>
  <li><strong>Strings:</strong> Single-quoted UTF-8 literals; escape an apostrophe by doubling it (<code>'O''Brien'</code>). Backslashes stay literal.</li>
  <li><strong>Comments:</strong> <code>--</code> to end of line outside strings.</li>
  <li><strong>Single statement only:</strong> Stacked statements separated by <code>;</code> are rejected by <code>Engine::execute</code>. Use <code>rustdb-cli script</code> for <code>.rsql</code> files.</li>
  <li><strong>Hard engine limits (<code>crates/engine/src/types.rs</code>):</strong> 128 tables, 64 columns/table, 10,000 rows/table, 64 KiB text/cell, 64 KiB SQL input, 32 MiB snapshot, predicate nesting depth 32.</li>
</ul>
`,
  },

  {
    slug: "sql/types",
    section: "SQL",
    title: "Data Types & NULL",
    description: "INTEGER (i64), TEXT (UTF-8), BOOLEAN, strict typing, and SQL three-valued NULL logic.",
    body: `
<h2 id="types">Column types</h2>
${tableScroll(
  "Supported RustDB SQL column types",
  `<table class="data">
    <thead><tr><th scope="col">SQL Type</th><th scope="col">Rust Type</th><th scope="col">Binary Tag</th><th scope="col">Rules &amp; Limits</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>INTEGER</code></th><td><code>i64</code></td><td><code>1</code> + 8-byte LE</td><td>Signed 64-bit integer; no implicit text conversion; serialized as strings in HTTP/WASM JSON to avoid JS precision loss</td></tr>
      <tr><th scope="row"><code>TEXT</code></th><td><code>String</code></td><td><code>2</code> + <code>u32</code> len + UTF-8</td><td>Max 64 KiB per cell; NUL bytes rejected</td></tr>
      <tr><th scope="row"><code>BOOLEAN</code></th><td><code>bool</code></td><td><code>3</code> + <code>u8</code> (<code>0</code>/<code>1</code>)</td><td>Literals <code>true</code>/<code>false</code> (case-insensitive); only <code>=</code>, <code>!=</code>, <code>&lt;&gt;</code> allowed</td></tr>
      <tr><th scope="row"><code>NULL</code></th><td><code>Value::Null</code></td><td><code>0</code></td><td>Allowed on nullable columns only</td></tr>
    </tbody>
  </table>`
)}
<p><code>FLOAT</code>, <code>DOUBLE</code>, <code>DECIMAL</code>, <code>BLOB</code>, <code>DATE</code>, and <code>TIMESTAMP</code> are not implemented.</p>

<h2 id="strict-typing">Strict typing (no implicit coercion)</h2>
<p>Comparing or inserting the wrong type always fails with <code>[type_mismatch]</code>:</p>
${stepWithOutput("sql-errors", "type-mismatch")}
${stepWithOutput("sql-errors", "where-type")}

<h2 id="null-logic">SQL three-valued NULL logic</h2>
<ul>
  <li>Comparisons against <code>NULL</code> (<code>col = NULL</code> or <code>col != 10</code> when <code>col</code> is <code>NULL</code>) yield <code>UNKNOWN</code>, not <code>TRUE</code> or <code>FALSE</code>.</li>
  <li><code>NOT UNKNOWN</code> remains <code>UNKNOWN</code>. Test nullability with <code>IS NULL</code> and <code>IS NOT NULL</code>.</li>
  <li><code>ORDER BY</code> places <code>NULL</code> values last (<code>NULLS LAST</code>) under both <code>ASC</code> and <code>DESC</code>.</li>
</ul>
${recordingNote()}
`,
  },

  {
    slug: "sql/create-table",
    section: "SQL",
    title: "CREATE TABLE & Constraints",
    description: "Create tables with typed columns, single-column PRIMARY KEY, and NOT NULL.",
    body: `
<h2 id="syntax">Recorded example</h2>
${stepWithOutput("first-session", "create-table")}
${stepWithOutput("first-session", "schema")}

<h2 id="rules">Rules and limits</h2>
<ul>
  <li>1 to 64 columns per table; up to 128 tables per database; up to 64 secondary indexes per database.</li>
  <li>At most one single-column <code>PRIMARY KEY</code> per table. A <code>PRIMARY KEY</code> column is implicitly <code>NOT NULL</code> and indexed by the in-memory hash map.</li>
  <li>Supported constraints: <code>NOT NULL</code>, <code>PRIMARY KEY</code>, <code>UNIQUE</code> (NULLs distinct), <code>DEFAULT &lt;literal&gt;</code>, <code>CHECK (&lt;predicate&gt;)</code>, and <code>REFERENCES parent(col) [ON DELETE RESTRICT | CASCADE]</code> (foreign keys enforced by default).</li>
  <li>Supported DDL evolution: <code>DROP TABLE [IF EXISTS]</code>, <code>ALTER TABLE RENAME TO</code>, <code>ADD COLUMN</code>, <code>RENAME COLUMN</code>, <code>DROP COLUMN</code>, and <code>CREATE [UNIQUE] INDEX</code> / <code>DROP INDEX</code>.</li>
  <li>Column names are unique after ASCII lowercase folding (<code>id</code> and <code>ID</code> collide with <code>[duplicate_column]</code>).</li>
  <li>Unsupported column types (such as <code>FLOAT</code> or <code>DECIMAL</code>) are rejected explicitly with <code>[unsupported_syntax]</code>:</li>
</ul>
${stepWithOutput("sql-errors", "unsupported-type")}
${recordingNote()}
`,
  },

  {
    slug: "sql/insert",
    section: "SQL",
    title: "INSERT",
    description: "Insert a single positional or column-mapped row with strict type and constraint enforcement.",
    body: `
<h2 id="examples">Recorded examples</h2>
<p>Positional insert provides values in table column order; column-mapped insert sets omitted nullable columns to <code>NULL</code>:</p>
${stepWithOutput("first-session", "insert-1")}
${stepWithOutput("first-session", "insert-3")}

<h2 id="errors">Multi-row inserts and validation errors</h2>
<p>Every insert (including multi-row <code>VALUES (...), (...)</code>) is validated atomically before persisting. If any row violates a type or constraint check, zero rows are inserted:</p>
${stepWithOutput("sql-errors", "multi-values")}
${stepWithOutput("sql-errors", "not-null")}
${stepWithOutput("first-session", "duplicate")}
${recordingNote()}
`,
  },

  {
    slug: "sql/select",
    section: "SQL",
    title: "SELECT, ORDER BY & LIMIT",
    description: "Project columns, filter with WHERE, sort deterministically, and paginate results.",
    body: `
<h2 id="examples">Recorded examples</h2>
<p>Setup for the queries below creates <code>items(id, name, price, in_stock)</code> with 4 rows (prices 450, 90, 3200, and 60 with <code>in_stock = NULL</code>):</p>
${stepWithOutput("sql-select", "where-and")}
${stepWithOutput("sql-select", "limit-offset")}

<h2 id="semantics">Semantics and limits</h2>
<ul>
  <li><code>SELECT</code> is strictly read-only and never writes to disk.</li>
  <li>Without <code>ORDER BY</code>, rows return in insertion order.</li>
  <li><code>ORDER BY</code> accepts multiple columns with <code>ASC</code> (default) or <code>DESC</code>, stable tie-breaking, and <code>NULLS LAST</code>.</li>
  <li><code>LIMIT</code> and <code>OFFSET</code> require non-negative integers.</li>
  <li>Supports <code>INNER JOIN</code>, <code>LEFT [OUTER] JOIN</code>, table aliases, <code>DISTINCT</code>, <code>GROUP BY</code>, <code>HAVING</code>, and aggregates (<code>COUNT</code>, <code>SUM</code>, <code>AVG</code>, <code>MIN</code>, <code>MAX</code>).</li>
  <li>Unsupported join types (<code>RIGHT JOIN</code>, <code>FULL JOIN</code>, <code>CROSS JOIN</code>), subqueries, CTEs (<code>WITH</code>), and set operations (<code>UNION</code>) return explicit errors:</li>
</ul>
${stepWithOutput("sql-errors", "join")}
${recordingNote()}
`,
  },

  {
    slug: "sql/where",
    section: "SQL",
    title: "WHERE Predicates",
    description: "Comparison operators, AND/OR/NOT precedence, parentheses, IS [NOT] NULL, and index activation.",
    body: `
<p>Boolean operator precedence from highest to lowest: parentheses <code>(...)</code>, <code>NOT</code>, <code>AND</code>, <code>OR</code>. Nesting depth is bounded at <code>MAX_PREDICATE_DEPTH = 32</code>.</p>

<h2 id="example">Recorded example</h2>
${stepWithOutput("sql-select", "where-not-or-null")}

<h2 id="operators">Supported vs. unsupported operators</h2>
<ul>
  <li><strong>Supported:</strong> <code>=</code>, <code>!=</code>, <code>&lt;&gt;</code>; ordered <code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code>, <code>&gt;=</code> (<code>INTEGER</code> and <code>TEXT</code>); <code>LIKE</code> / <code>NOT LIKE</code> (<code>%</code>, <code>_</code>, <code>ESCAPE</code>); <code>IN</code> / <code>NOT IN</code>; <code>BETWEEN</code> / <code>NOT BETWEEN</code>; <code>IS NULL</code>, <code>IS NOT NULL</code>; <code>AND</code>, <code>OR</code>, <code>NOT</code>, parentheses.</li>
  <li><strong>Unsupported:</strong> Arithmetic expressions (such as <code>id = 1 + 1</code>), regex operators, and subqueries in <code>WHERE</code>.</li>
</ul>
${stepWithOutput("sql-errors", "like")}
${stepWithOutput("sql-errors", "arithmetic")}

<h2 id="index">When index scans activate</h2>
<p>Top-level <code>pk = literal</code> probes the primary-key hash index (<code>PrimaryKeyIndexScan</code>). Equality, range (<code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code>, <code>&gt;=</code>), and <code>BETWEEN</code> predicates on a secondary-indexed column use the ordered B-Tree index (<code>SecondaryIndexScan</code> / <code>SecondaryIndexRangeScan</code>). Predicates inside <code>OR</code> or <code>NOT</code> fall back to <code>SeqScan</code>.</p>
${recordingNote()}
`,
  },

  {
    slug: "sql/update-delete",
    section: "SQL",
    title: "UPDATE & DELETE",
    description: "Filtered updates and deletes with mandatory WHERE clauses and atomic candidate validation.",
    body: `
<h2 id="examples">Recorded examples</h2>
${stepWithOutput("first-session", "update")}
${stepWithOutput("sql-select", "delete")}

<h2 id="safety">Safety rules</h2>
<ul>
  <li><strong>Mandatory <code>WHERE</code>:</strong> Unfiltered <code>UPDATE</code> or <code>DELETE</code> is rejected with <code>[unsupported_syntax]</code> to prevent accidental full-table overwrites.</li>
  <li><strong>Atomic candidate check:</strong> All matching row updates are validated together on a cloned table (including primary-key uniqueness) before saving; any conflict leaves zero rows changed.</li>
  <li><strong>Zero-match skip:</strong> When zero rows match <code>WHERE</code>, RustDB skips rewriting the <code>.rdb</code> file.</li>
</ul>
${stepWithOutput("sql-errors", "update-no-where")}
${recordingNote()}
`,
  },

  {
    slug: "sql/explain",
    section: "SQL",
    title: "EXPLAIN",
    description: "Inspect the physical execution plan RustDB selects before running a statement.",
    body: `
<p><code>EXPLAIN</code> validates the inner statement against the live catalog and prints the exact operator steps without modifying data or writing to disk.</p>

<h2 id="examples">Index scan vs. full table scan</h2>
<p>Primary-key equality activates <code>PrimaryKeyIndexScan</code>; non-indexed columns use <code>SeqScan + Filter</code>:</p>
${stepWithOutput("first-session", "explain")}
${stepWithOutput("sql-select", "explain-seq")}

<h2 id="operators">Reported operators</h2>
<ul>
  <li><code>PrimaryKeyIndexScan</code>: O(1) lookup in the table's in-memory primary-key hash index.</li>
  <li><code>ResidualFilter</code>: Evaluates additional <code>AND</code> predicates after a PK probe.</li>
  <li><code>SeqScan</code> + <code>Filter</code>: Linear table scan with SQL three-valued <code>NULL</code> evaluation.</li>
  <li><code>Sort</code> / <code>LimitOffset</code> / <code>Project</code>: Stable multi-column sort (<code>NULLS LAST</code>), slice pagination, and column projection.</li>
  <li><code>CandidateSnapshotClone</code> / <code>AtomicSnapshotPersist</code>: Shown for write statements.</li>
</ul>
${recordingNote()}
`,
  },

  {
    slug: "sql/errors",
    section: "SQL",
    title: "Error Codes",
    description: "Stable ErrorKind codes and CLI exit codes returned by the engine.",
    body: `
<p>Every failure in <code>crates/engine/src/error.rs</code> returns a stable machine-readable code and message, mapped to structured CLI exit codes (<code>2</code> usage, <code>3</code> SQL/constraint, <code>4</code> storage).</p>
${tableScroll(
  "RustDB engine error codes and CLI exit codes",
  `<table class="data">
    <thead><tr><th scope="col">ErrorKind code</th><th scope="col" class="num">CLI exit</th><th scope="col">Cause</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>empty_statement</code></th><td class="num">3</td><td>Empty or comment-only SQL input</td></tr>
      <tr><th scope="row"><code>lex_error</code></th><td class="num">3</td><td>Unterminated string, NUL byte, invalid token, <code>i64</code> overflow</td></tr>
      <tr><th scope="row"><code>parse_error</code></th><td class="num">3</td><td>Grammar mismatch, stacked statements, multi-row VALUES, negative LIMIT</td></tr>
      <tr><th scope="row"><code>unsupported_syntax</code></th><td class="num">3</td><td>Unimplemented clause (<code>RIGHT JOIN</code>, <code>UNION</code>, <code>FLOAT</code>, arithmetic expressions, unfiltered <code>UPDATE</code>/<code>DELETE</code>)</td></tr>
      <tr><th scope="row"><code>table_not_found</code> / <code>table_already_exists</code></th><td class="num">3</td><td>Unknown or duplicate table name</td></tr>
      <tr><th scope="row"><code>column_not_found</code> / <code>duplicate_column</code></th><td class="num">3</td><td>Unknown or repeated column name</td></tr>
      <tr><th scope="row"><code>type_mismatch</code></th><td class="num">3</td><td>Strict type error in INSERT, UPDATE, or WHERE</td></tr>
      <tr><th scope="row"><code>not_null_violation</code> / <code>primary_key_violation</code></th><td class="num">3</td><td>NULL in NOT NULL column or duplicate PRIMARY KEY</td></tr>
      <tr><th scope="row"><code>limit_exceeded</code></th><td class="num">3</td><td>Exceeded table, column, row, text, SQL, snapshot, or predicate-depth limit</td></tr>
      <tr><th scope="row"><code>permission_denied</code></th><td class="num">3</td><td>Blocked by Studio/WASM demo role filter</td></tr>
      <tr><th scope="row"><code>storage_not_found</code> / <code>storage_already_exists</code></th><td class="num">4</td><td>Missing file on open or existing path on exclusive create/backup</td></tr>
      <tr><th scope="row"><code>storage_corrupt</code> / <code>storage_locked</code> / <code>storage_io</code> / <code>storage_uncertain</code></th><td class="num">4</td><td>Truncated/invalid header, active writer lock, OS I/O error, or post-rename sync ambiguity</td></tr>
    </tbody>
  </table>`
)}

<h2 id="recorded">Recorded examples</h2>
${stepWithOutput("sql-errors", "stacked")}
${stepWithOutput("sql-errors", "missing-table")}
${stepWithOutput("sql-errors", "not-found")}
${stepWithOutput("sql-errors", "bad-usage")}
${recordingNote()}
`,
  },

  /* ============================== GUIDES ============================== */
  {
    slug: "guides/backup-restore",
    section: "Guides",
    title: "Backup & Restore",
    description: "Create verified snapshot backups and restore them safely with a pre-restore safety copy.",
    body: `
<p><strong>Task:</strong> Back up a <code>.rdb</code> file without overwriting existing backups, then restore it safely after an unwanted write.</p>
<p><strong>Prerequisites:</strong> <code>rustdb-cli</code> installed and no active writer holding the database lock (stop <code>rustdb-server</code> or <code>RustDB.app</code> first).</p>
<p><strong>Expected result:</strong> A validated backup file, followed by an atomic restore that saves a copy of the overwritten database to <code>before-restore.rdb</code>.</p>

<h2 id="backup">1. Create a verified backup</h2>
<p><code>backup</code> decodes and validates the source before writing, and refuses to overwrite an existing destination path (exit code <code>4</code>):</p>
${commandBlock([
  step("backup-restore", "create"),
  step("backup-restore", "create-table"),
  step("backup-restore", "insert"),
])}
${stepWithOutput("backup-restore", "backup")}
${stepWithOutput("backup-restore", "backup-exists")}

<h2 id="restore">2. Restore with explicit confirmation</h2>
<p><code>restore</code> requires <code>--confirm</code> (omitting it exits with code <code>2</code>) and validates the backup file before touching the target. Pass <code>--safety-backup</code> to save the previous target automatically:</p>
${stepWithOutput("backup-restore", "update")}
${stepWithOutput("backup-restore", "restore-no-confirm")}
${stepWithOutput("backup-restore", "restore")}
${stepWithOutput("backup-restore", "verify")}
${recordingNote()}

<h2 id="next">Next</h2>
<p>Read <a href="/docs/operations/troubleshooting/">Troubleshooting</a> if a backup or restore fails with <code>[storage_locked]</code> or <code>[storage_corrupt]</code>.</p>
`,
  },

  {
    slug: "guides/university-demo",
    section: "Guides",
    title: "University Records Demo",
    description: "Synthetic 4-table demo schema and the boundary between engine and application-layer constraints.",
    body: `
<p><code>rustdb-cli seed &lt;db_path&gt;</code> (and the <strong>University Records</strong> tab in Studio and the Playground) creates four synthetic tables: <code>departments</code> (4 rows), <code>students</code> (8 rows), <code>courses</code> (6 rows), and <code>enrollments</code> (10 rows).</p>

<h2 id="boundary">Where constraints are enforced</h2>
<ul>
  <li><strong>Core <code>rustdb-engine</code>:</strong> Enforces <code>PRIMARY KEY</code>, <code>NOT NULL</code>, and strict column types on every raw SQL statement.</li>
  <li><strong><code>UniversityService</code> wrapper (<code>crates/engine/src/service.rs</code>):</strong> Enforces foreign-key existence, delete/PK-update <code>RESTRICT</code>, unique department names, unique emails, unique <code>(student_id, course_id, semester)</code> tuples, credit range <code>1..=6</code>, and valid enrollment status values.</li>
  <li>Raw SQL statements executed outside <code>UniversityService</code> do not enforce foreign keys today; the Studio linked view flags any orphan reference clearly instead of crashing.</li>
</ul>
`,
  },

  {
    slug: "guides/from-mysql",
    section: "Guides",
    title: "MySQL Reference Comparison",
    description: "How RustDB compares with the standalone MySQL reference scripts included in the repository.",
    body: `
<p>The repository's <code>mysql/</code> directory holds seven standalone SQL scripts (<code>01_schema.sql</code> through <code>07_cleanup.sql</code>) modeling the same synthetic 4-table university schema on MySQL for educational comparison. RustDB never links against or connects to MySQL.</p>
<ul>
  <li><strong>Engine constraints:</strong> MySQL InnoDB enforces <code>FOREIGN KEY ... ON DELETE RESTRICT</code>, <code>UNIQUE</code>, and <code>CHECK</code> natively inside the engine; RustDB currently checks those only in the <code>UniversityService</code> wrapper.</li>
  <li><strong>Access control:</strong> <code>mysql/06_dcl.sql</code> exercises real server-side <code>GRANT</code>/<code>REVOKE</code>; RustDB Studio's <code>Demo Role</code> selector is a local educational AST filter, not user authentication.</li>
</ul>
`,
  },

  /* ============================== REFERENCE ============================== */
  {
    slug: "compatibility",
    section: "Reference",
    title: "Supported SQL & Compatibility",
    description: "Verified capability matrix across Native CLI, Local Server, and Browser WASM, plus differences vs PostgreSQL, MySQL, SQLite, and Redis.",
    body: `
<p>Every row below reflects audited source code and passing workspace tests at the current commit. Planned features stay on the <a href="/roadmap/">Roadmap</a> and are marked unsupported here.</p>

<h2 id="matrix">Capability matrix</h2>
${tableScroll(
  "RustDB capability availability across runtimes",
  `<table class="data">
    <thead><tr><th scope="col">Capability</th><th scope="col">Status</th><th scope="col">Native CLI / Embedded</th><th scope="col">Local Server / App</th><th scope="col">Browser WASM</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>CREATE TABLE [IF NOT EXISTS]</code>, <code>DROP TABLE [IF EXISTS]</code>, <code>ALTER TABLE</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row"><code>PRIMARY KEY</code>, <code>NOT NULL</code>, <code>UNIQUE</code>, <code>DEFAULT</code>, <code>CHECK</code>, <code>FOREIGN KEY</code> (<code>RESTRICT</code>/<code>CASCADE</code>)</th><td>${statusLabel("supported", "Supported")}</td><td>Verified (on by default)</td><td>Verified (on by default)</td><td>Verified (on by default)</td></tr>
      <tr><th scope="row">Single &amp; multi-row atomic <code>INSERT</code>, <code>UPDATE ... WHERE</code>, <code>DELETE ... WHERE</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row"><code>SELECT [DISTINCT]</code>, aliases (<code>AS</code>), <code>INNER JOIN</code>, <code>LEFT [OUTER] JOIN</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified (equi-hash join)</td><td>Verified (equi-hash join)</td><td>Verified (equi-hash join)</td></tr>
      <tr><th scope="row"><code>COUNT</code>, <code>SUM</code>, <code>AVG</code>, <code>MIN</code>, <code>MAX</code>, <code>GROUP BY</code>, <code>HAVING</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row">Compound <code>WHERE</code>, <code>LIKE [ESCAPE]</code>, <code>IN</code>, <code>BETWEEN</code>, <code>ORDER BY</code>, <code>LIMIT/OFFSET</code>, <code>EXPLAIN</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row"><code>BEGIN</code> / <code>COMMIT</code> / <code>ROLLBACK</code> / <code>SAVEPOINT</code> / <code>RELEASE</code></th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row">PK hash index (<code>PrimaryKeyIndexScan</code>) + ordered B-Tree secondary indexes (<code>CREATE [UNIQUE] INDEX</code>)</th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row">Bounded Redis-inspired KV store (<code>KV SET/GET/DEL/EXISTS/TTL/KEYS</code>)</th><td>${statusLabel("supported", "Supported")}</td><td>Verified</td><td>Verified</td><td>Verified</td></tr>
      <tr><th scope="row"><code>RUSTDB01</code> v1 (preserved) &amp; v2 (IEEE CRC32) binary snapshots</th><td>${statusLabel("supported", "Supported")}</td><td>OS disk + <code>sync_all</code> + <code>.lock</code></td><td>OS disk + <code>sync_all</code> + <code>.lock</code></td><td>IndexedDB CAS + Web Locks + <code>.rdb</code> export</td></tr>
      <tr><th scope="row">Subqueries, CTEs (<code>WITH</code>), <code>UNION</code>, window functions, <code>RIGHT/FULL JOIN</code></th><td>${statusLabel("unsupported", "Unsupported")}</td><td>Rejected</td><td>Rejected</td><td>Rejected</td></tr>
      <tr><th scope="row">Page-level WAL / B+Tree disk engine &amp; OPFS storage adapter</th><td>${statusLabel("unsupported", "Planned")}</td><td>Snapshot-only today</td><td>Snapshot-only today</td><td>IndexedDB today</td></tr>
      <tr><th scope="row">PostgreSQL / MySQL wire protocol or Redis RESP</th><td>${statusLabel("unsupported", "Unsupported")}</td><td>Not implemented</td><td>Not implemented</td><td>Not implemented</td></tr>
    </tbody>
  </table>`
)}

<h2 id="external">Comparison with other databases</h2>
<ul>
  <li><strong>No wire-protocol compatibility:</strong> Standard <code>psql</code>, <code>mysql</code>, <code>sqlite3</code>, and <code>redis-cli</code> clients cannot connect to RustDB.</li>
  <li><strong>Strict typing:</strong> Unlike SQLite type affinity or permissive casts, <code>WHERE id = '1'</code> fails with <code>[type_mismatch]</code>.</li>
  <li><strong>No fabricated speed claims:</strong> See <a href="/benchmarks/#comparators">External database comparisons</a> for why RustDB does not claim to be faster than SQLite, PostgreSQL, MySQL, or Redis.</li>
</ul>
`,
  },

  {
    slug: "reference/cli",
    section: "Reference",
    title: "CLI Reference",
    description: "Exact rustdb-cli subcommands, REPL meta-commands, and structured exit codes.",
    body: `
<p>Derived directly from <code>crates/cli/src/main.rs</code> and verified against <code>rustdb-cli --help</code>.</p>

<h2 id="subcommands">Subcommands</h2>
${tableScroll(
  "rustdb-cli subcommands",
  `<table class="data">
    <thead><tr><th scope="col">Command</th><th scope="col">Behavior</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>rustdb-cli create &lt;db_path&gt;</code></th><td>Create an empty <code>.rdb</code> file (creates parent directories; refuses overwriting existing files)</td></tr>
      <tr><th scope="row"><code>rustdb-cli seed &lt;db_path&gt;</code></th><td>Create or open an empty <code>.rdb</code> and populate the synthetic 4-table university dataset</td></tr>
      <tr><th scope="row"><code>rustdb-cli open &lt;db_path&gt;</code></th><td>Open the interactive multiline SQL REPL</td></tr>
      <tr><th scope="row"><code>rustdb-cli exec &lt;db_path&gt; &lt;sql&gt;</code></th><td>Run one SQL statement non-interactively</td></tr>
      <tr><th scope="row"><code>rustdb-cli script &lt;db_path&gt; &lt;file&gt;</code></th><td>Run a <code>.rsql</code> file one statement at a time</td></tr>
      <tr><th scope="row"><code>rustdb-cli tables &lt;db_path&gt;</code></th><td>List tables in alphabetical order</td></tr>
      <tr><th scope="row"><code>rustdb-cli schema &lt;db_path&gt; &lt;table&gt;</code></th><td>Print column names, types, nullability, and primary key</td></tr>
      <tr><th scope="row"><code>rustdb-cli inspect &lt;db_path&gt;</code></th><td>Print <code>RUSTDB01</code> header metadata, byte counts, and prefix hex dump</td></tr>
      <tr><th scope="row"><code>rustdb-cli doctor [db_path]</code></th><td>Read-only check of environment and optional <code>.rdb</code> file (never creates or modifies files)</td></tr>
      <tr><th scope="row"><code>rustdb-cli backup &lt;src&gt; &lt;dest&gt;</code></th><td>Write a validated backup copy (refuses overwriting existing files)</td></tr>
      <tr><th scope="row"><code>rustdb-cli restore &lt;bak&gt; &lt;target&gt; [--safety-backup &lt;p&gt;] --confirm</code></th><td>Validate backup and atomically replace target</td></tr>
      <tr><th scope="row"><code>rustdb-cli --version</code> / <code>-V</code></th><td>Print CLI version, storage format version, and OS/arch</td></tr>
    </tbody>
  </table>`
)}

<h2 id="repl">REPL meta-commands</h2>
<p>Inside <code>rustdb-cli open &lt;db_path&gt;</code>, dot-commands (not standard SQL) inspect the open file: <code>.help</code>, <code>.tables</code>, <code>.schema &lt;table&gt;</code>, <code>.inspect</code>, <code>.backup &lt;dest&gt;</code>, <code>.exit</code>.</p>

<h2 id="exit-codes">Exit codes</h2>
<ul>
  <li><code>0</code>: Success</li>
  <li><code>2</code>: CLI usage or argument error</li>
  <li><code>3</code>: SQL syntax, validation, constraint, or role error</li>
  <li><code>4</code>: Storage missing, already exists, lock conflict, I/O, or corrupt file error</li>
</ul>
`,
  },

  {
    slug: "reference/file-format",
    section: "Reference",
    title: "RUSTDB01 Binary Format",
    description: "Exact 20-byte header offsets, little-endian encoding, allocation bounds, and recorded inspect output.",
    body: `
<p>Implemented in <code>crates/engine/src/codec.rs</code>. Every <code>.rdb</code> file starts with a fixed 20-byte header followed by deterministically ordered table schemas and rows.</p>

<h2 id="header">20-byte file header</h2>
${tableScroll(
  "RUSTDB01 v1 fixed header layout",
  `<table class="data">
    <thead><tr><th scope="col">Byte offset</th><th scope="col">Size</th><th scope="col">Field</th><th scope="col">Encoding</th></tr></thead>
    <tbody>
      <tr><th scope="row" class="mono">0..8</th><td class="num">8 B</td><td><code>magic</code></td><td>ASCII <code>RUSTDB01</code> (<code>52 55 53 54 44 42 30 31</code>)</td></tr>
      <tr><th scope="row" class="mono">8..10</th><td class="num">2 B</td><td><code>version</code></td><td><code>u16</code> little-endian = <code>1</code> (<code>01 00</code>)</td></tr>
      <tr><th scope="row" class="mono">10..12</th><td class="num">2 B</td><td><code>flags</code></td><td><code>u16</code> little-endian = <code>0</code> (non-zero rejected)</td></tr>
      <tr><th scope="row" class="mono">12..20</th><td class="num">8 B</td><td><code>payload_len</code></td><td><code>u64</code> little-endian exact payload byte length after offset 20</td></tr>
    </tbody>
  </table>`
)}

<h2 id="recorded-inspect">Recorded inspect output</h2>
${stepWithOutput("first-session", "inspect")}
${recordingNote()}

<h2 id="bounds">Allocation bounds</h2>
<p>Before allocating vectors or strings, the decoder checks <code>MAX_TABLES = 128</code>, <code>MAX_COLUMNS_PER_TABLE = 64</code>, <code>MAX_ROWS_PER_TABLE = 10,000</code>, <code>MAX_TEXT_BYTES = 64 KiB</code>, and <code>MAX_SNAPSHOT_BYTES = 32 MiB</code>.</p>
`,
  },

  {
    slug: "reference/http-api",
    section: "Reference",
    title: "Local HTTP API",
    description: "Loopback JSON routes exposed by rustdb-server on 127.0.0.1.",
    body: `
<p><code>rustdb-server</code> binds strictly to <code>127.0.0.1</code> and enforces a 128 KiB JSON request limit, loopback <code>Host</code>/<code>Origin</code> checks, and a per-session <code>X-RustDB-Token</code> anti-CSRF header on writes.</p>

${tableScroll(
  "rustdb-server local HTTP endpoints",
  `<table class="data">
    <thead><tr><th scope="col">Endpoint</th><th scope="col">Response / purpose</th><th scope="col">Token header</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>GET /api/status</code></th><td>Mode, DB filename, byte size, table count, session <code>csrf_token</code></td><td>No</td></tr>
      <tr><th scope="row"><code>GET /api/tables</code></th><td>Table names and row counts</td><td>No</td></tr>
      <tr><th scope="row"><code>GET /api/tables/:name/schema</code></th><td>Column definitions and constraint flags</td><td>No</td></tr>
      <tr><th scope="row"><code>GET /api/inspect</code></th><td>Live <code>RUSTDB01</code> header metadata, hex dump, and last <code>QueryTrace</code></td><td>No</td></tr>
      <tr><th scope="row"><code>POST /api/query</code></th><td>Execute one SQL statement: <code>{"sql":"...","role":"admin"}</code></td><td>Required</td></tr>
      <tr><th scope="row"><code>GET /api/backup/download</code></th><td>Download verified <code>RUSTDB01</code> binary snapshot</td><td>No</td></tr>
    </tbody>
  </table>`
)}
<p>64-bit integer cells serialize as <code>{"type":"integer","value":"9223372036854775807"}</code> strings so JavaScript never truncates integers above <code>2^53 - 1</code>.</p>
`,
  },

  {
    slug: "reference/wasm-api",
    section: "Reference",
    title: "WebAssembly API",
    description: "Exports provided by crates/wasm (rustdb_wasm) for browser usage.",
    body: `
<p><code>crates/wasm</code> exports <code>WasmRustDb</code> via <code>wasm-bindgen</code>:</p>
<ul>
  <li><code>WasmRustDb.new_empty()</code> / <code>WasmRustDb.new_seeded_university()</code></li>
  <li><code>WasmRustDb.from_snapshot_bytes(bytes: Uint8Array)</code> (strict <code>RUSTDB01</code> v1 validation)</li>
  <li><code>status_json()</code>, <code>tables_json()</code>, <code>table_schema_json(name)</code>, <code>inspect_json()</code></li>
  <li><code>execute_query_json(sql, role)</code> (lossless JSON result + <code>QueryTrace</code>)</li>
  <li><code>export_snapshot_bytes() -&gt; Uint8Array</code> (native-compatible <code>.rdb</code> bytes)</li>
</ul>
`,
  },

  /* ============================== OPERATIONS ============================== */
  {
    slug: "operations/troubleshooting",
    section: "Operations",
    title: "Troubleshooting",
    description: "Observed error messages, causes, and tested fixes for CLI, storage locks, SQL, and macOS packaging.",
    body: `
<p>Every error message below comes directly from the audited RustDB source code or recorded CLI executions.</p>

<h2 id="lock-conflict">Database is locked by another writer (exit code 4)</h2>
${codeBlock({
  lang: "text",
  output: true,
  label: "Observed error (crates/engine/src/storage.rs)",
  code: `Error: [storage_locked] Database is currently open by another writer; RustDB supports a single writer at a time`,
})}
<p><strong>Cause:</strong> Another process (such as <code>rustdb-server</code>, <code>RustDB.app</code>, or an open <code>rustdb-cli open</code> REPL) holds the OS advisory lock on <code>&lt;db&gt;.lock</code>.</p>
<p><strong>Fix:</strong> Stop the running server (click <strong>Stop</strong> or quit <code>RustDB.app</code>, or press <code>Ctrl-C</code> in <code>rustdb-server</code>) before running CLI commands on the same file, or target a different <code>.rdb</code> path.</p>

<h2 id="missing-or-existing">Missing file or existing file on create (exit code 4)</h2>
${stepWithOutput("sql-errors", "not-found")}
${stepWithOutput("sql-errors", "already-exists")}
${stepWithOutput("sql-errors", "doctor-missing")}
<p><strong>Fix:</strong> Use <code>rustdb-cli create &lt;path&gt;</code> for a brand-new database, and <code>open</code> / <code>exec</code> for an existing file. Note that <code>doctor</code> is strictly read-only and never creates files.</p>

<h2 id="path-missing"><code>rustdb-cli: command not found</code></h2>
<p><strong>Cause:</strong> Source builds place binaries in <code>./target/release/</code>, and <code>RustDB.app</code> keeps its bundled CLI inside <code>/Applications/RustDB.app/Contents/Helpers/rustdb-cli</code> without modifying your shell configuration automatically.</p>
<p><strong>Fix:</strong> From a source checkout, run <code>export PATH="$PWD/target/release:$PATH"</code> for the current shell. From <code>RustDB.app</code>, open the launcher window and either copy the bundled CLI path or use the explicit <strong>Link CLI into ~/.local/bin</strong> button (ensuring <code>~/.local/bin</code> is on your <code>PATH</code>).</p>

<h2 id="permission-denied">Permission denied reading or writing a database file</h2>
<p><strong>Cause:</strong> The target directory is read-only (for example, inside a mounted read-only DMG or <code>/Applications/RustDB.app</code>), or the <code>.rdb</code> file lacks write permissions. Remember RustDB must create a sibling temporary file and <code>.lock</code> file in the same directory as the database.</p>
<p><strong>Fix:</strong> Store databases in a user-writable folder such as <code>~/Library/Application Support/RustDB/</code> or a working directory you own. Run <code>rustdb-cli doctor &lt;path&gt;</code> to check read/write permissions.</p>

<h2 id="unsupported-sql">Unsupported SQL or strict type error (exit code 3)</h2>
${stepWithOutput("sql-errors", "join")}
${stepWithOutput("sql-errors", "where-type")}
<p><strong>Cause:</strong> The statement uses a clause outside RustDB's documented SQL subset (such as <code>RIGHT JOIN</code>, <code>UNION</code>, subqueries, CTEs, arithmetic expressions, or unfiltered <code>UPDATE</code>/<code>DELETE</code>) or compares mismatched types without matching literal types.</p>
<p><strong>Fix:</strong> Check <a href="/docs/compatibility/">Supported SQL &amp; Compatibility</a> and match column types explicitly (for example, <code>WHERE id = 1</code> instead of <code>WHERE id = '1'</code>).</p>

<h2 id="macos-signing-arch">macOS architecture mismatch, minimum OS, and signing status</h2>
<ul>
  <li><strong>Architecture mismatch (<code>Bad CPU type in executable</code>):</strong> Check <code>uname -m</code> (<code>arm64</code> for Apple Silicon, <code>x86_64</code> for Intel) and choose the matching build.</li>
  <li><strong>Minimum macOS version:</strong> macOS artifacts target macOS 12.0 or newer (verified locally on macOS 27.2.1 arm64). Older macOS versions cannot launch the bundle.</li>
  <li><strong>macOS cannot verify the developer:</strong> Follow the <a href="/downloads/#developer-preview">developer preview installation instructions</a> to verify the checksum and review Apple’s per-app prompt.</li>
</ul>
${recordingNote()}
`,
  },

  {
    slug: "operations/local-server",
    section: "Operations",
    title: "Local Server, File Locations & Uninstall",
    description: "Flags for rustdb-server, macOS app data and log locations, upgrading, and uninstalling without losing databases.",
    body: `
<h2 id="server-flags"><code>rustdb-server</code> flags</h2>
${codeBlock({
  lang: "bash",
  label: "Terminal",
  code: `./target/release/rustdb-server \\
  --db ./runtime/university.rdb \\
  --port 3030 \\
  --web-dir ./web \\
  --seed-if-missing`,
})}
<ul>
  <li><strong>Bind address:</strong> Fixed to <code>127.0.0.1</code> (non-configurable until remote authentication exists).</li>
  <li><strong>Graceful shutdown:</strong> Press <code>Ctrl-C</code> (SIGINT). Never kill the process mid-write if avoidable.</li>
  <li><strong>Port conflict:</strong> Pass a different <code>--port</code>. The macOS <code>RustDB.app</code> launcher probes ports automatically starting at 3030.</li>
</ul>

<h2 id="locations">Where data and logs live</h2>
${tableScroll(
  "RustDB data and log paths",
  `<table class="data">
    <thead><tr><th scope="col">Method</th><th scope="col">Database files</th><th scope="col">Logs</th></tr></thead>
    <tbody>
      <tr><th scope="row"><code>rustdb-cli</code> / <code>rustdb-server</code></th><td>Exact <code>&lt;db_path&gt;</code> you pass (default server path: <code>./runtime/university.rdb</code>) + sibling <code>.lock</code></td><td>Standard output / error</td></tr>
      <tr><th scope="row">macOS <code>RustDB.app</code></th><td><code>~/Library/Application Support/RustDB/studio.rdb</code> (created empty on first launch)</td><td><code>~/Library/Logs/RustDB/</code> (kept separate from databases)</td></tr>
    </tbody>
  </table>`
)}

<h2 id="upgrade-uninstall">Upgrade and uninstall</h2>
<ul>
  <li><strong>Upgrade:</strong> Replacing <code>/Applications/RustDB.app</code> (or rebuilding binaries from source) replaces program files only and preserves your existing <code>.rdb</code> files. Always run <code>rustdb-cli backup</code> before upgrading across future format versions.</li>
  <li><strong>Uninstall:</strong> Drag <code>RustDB.app</code> to Trash (and remove <code>~/.local/bin/rustdb-cli</code> if you explicitly created that symlink). Your databases under <code>~/Library/Application Support/RustDB/</code> remain untouched unless you explicitly delete them.</li>
</ul>
`,
  },

  {
    slug: "operations/security",
    section: "Operations",
    title: "Security & Threat Model",
    description: "Implemented safeguards, loopback server boundaries, and vulnerability reporting.",
    body: `
<p>Maintained in <a href="${REPO_URL}/blob/main/SECURITY.md"><code>SECURITY.md</code></a>. Verified boundaries:</p>
<ul>
  <li><strong>Single-statement SQL guard:</strong> Stacked multi-statement SQL injection strings are rejected before execution.</li>
  <li><strong>Bounded binary decoding:</strong> Explicit table, column, row, text, and snapshot caps prevent unbounded allocation from crafted <code>.rdb</code> files.</li>
  <li><strong>Strict UI CSP &amp; XSS protection:</strong> Studio and this site render untrusted database text with <code>textContent</code> and enforce a strict Content-Security-Policy with zero inline styles or scripts.</li>
  <li><strong>Local loopback only:</strong> <code>rustdb-server</code> validates loopback <code>Host</code>/<code>Origin</code> headers and requires an <code>X-RustDB-Token</code> header on writes, but does not provide authentication, TLS, or real RBAC. Do not expose it to a LAN or public network.</li>
</ul>
<p>Report vulnerabilities via <a href="${REPO_URL}/security">GitHub Security Advisories</a>.</p>
`,
  },

  /* ============================== PROJECT ============================== */
  {
    slug: "contributing/development",
    section: "Project",
    title: "Development, Testing & Release Policy",
    description: "Run Rust checks, benchmark validation, documented example checks, browser QA, and macOS packaging locally.",
    body: `
<p>Every pull request and release follows verifiable checks documented in <a href="${REPO_URL}/blob/main/CONTRIBUTING.md"><code>CONTRIBUTING.md</code></a>.</p>

<h2 id="checks">Verification commands</h2>
${codeBlock({
  lang: "bash",
  label: "Terminal",
  code: `# 1. Rust formatting, workspace tests, Clippy (-D warnings), rustdoc, release build
./scripts/check-release.sh

# 2. Verify all 57 documented CLI examples match target/release/rustdb-cli
node scripts/docs/examples.mjs --check

# 3. Verify roadmap data, ROADMAP.md sync, and benchmark validator tests
node scripts/site/sync-roadmap.mjs --check
node --test scripts/site/roadmap.test.mjs scripts/bench/

# 4. Verify contrast tokens and Vercel-equivalent static site build
node scripts/site/check-contrast.mjs
scripts/site/vercel-sim.sh`,
})}

<h2 id="release-policy">Release &amp; versioning policy</h2>
<ul>
  <li><strong>Developer Preview:</strong> <code>macos-preview-v&lt;version&gt;-&lt;revision&gt;</code> prereleases contain ad-hoc signed builds tested on Apple Silicon and Intel, with SHA-256 checksums and install reports.</li>
  <li><strong>Official Notarized Release:</strong> Official <code>v&lt;version&gt;</code> releases require Developer ID Application signing, Apple <code>notarytool</code> acceptance, stapled tickets, and a verified release manifest.</li>
  <li><strong>Published assets:</strong> Fixes ship under a new tag. See the <a href="${REPO_URL}/blob/main/docs/internal/product-overhaul/RELEASE.md">maintainer release guide</a>.</li>
  <li><strong>Benchmarks:</strong> Shared CI runs only <code>BENCH_SMOKE=1</code> correctness and schema checks; published numbers come from recorded non-smoke runs validated by <code>scripts/bench/validate.mjs</code>.</li>
</ul>
`,
  },
];
