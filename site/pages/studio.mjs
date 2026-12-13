// Local Studio overview (/studio/).
// Clearly separates local native Studio (127.0.0.1 rustdb-server / RustDB.app) from
// the browser WebAssembly sandbox (/playground/).

import { codeBlock, escapeHtml, notice, statusLabel } from "../lib/html.mjs";
import { renderLayout } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";

const screenshots = [
  ["dark", "RustDB Studio in dark mode showing SQL results, schema explorer, and the Live Engine Inspector"],
  ["light", "RustDB Studio in light mode executing a SQL query against a local database file"],
];

export function renderStudio({ site, wasmSizeKb }) {
  const content = `<section class="page-head">
  <div class="container">
    <span class="kicker">Visual Workbench</span>
    <h1>RustDB Studio</h1>
    <p class="lead">Inspect table schemas, run SQL statements, read <code>EXPLAIN</code> plans, and examine live <code>RUSTDB01</code> header bytes against a local <code>.rdb</code> database file.</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="/downloads/">Install local Studio</a>
      <a class="btn btn-secondary" href="/playground/">Try browser sandbox (${escapeHtml(wasmSizeKb)} WASM)</a>
    </div>
  </div>
</section>

<div class="container page-body">
  <div class="studio-grid">
    <div class="prose">
      ${notice({
        kind: "info",
        title: "Local native Studio vs. browser playground",
        html: `<p>This public URL does not connect to a remote database server. Run <code>rustdb-server</code> (or <code>RustDB.app</code> on macOS) locally to work with real <code>.rdb</code> files on disk, or open <a href="/playground/">/playground/</a> to run the compiled WebAssembly engine inside your browser's IndexedDB.</p>`,
      })}

      <h2 id="start-local">Start the loopback server</h2>
      <p>Studio binds strictly to <code>127.0.0.1</code> with <code>Host</code>/<code>Origin</code> validation and a per-session <code>X-RustDB-Token</code> anti-CSRF header. It is designed for local single-user work, not public internet exposure.</p>
      ${codeBlock({
        lang: "bash",
        label: "Terminal (from repository root)",
        code: "./target/release/rustdb-server \\\n  --db ./runtime/studio.rdb \\\n  --port 3030 \\\n  --web-dir ./web \\\n  --seed-if-missing",
      })}

      <h2 id="capabilities">What Studio inspects</h2>
      <ul>
        <li><strong>Schema explorer:</strong> browse tables, column types (<code>INTEGER</code>, <code>TEXT</code>, <code>BOOLEAN</code>), <code>PRIMARY KEY</code>, and <code>NOT NULL</code> badges.</li>
        <li><strong>SQL workbench:</strong> execute supported queries, review execution traces (token count, rows scanned, snapshot write status), and export results.</li>
        <li><strong>Live Engine Inspector:</strong> inspect the exact 20-byte <code>RUSTDB01</code> header and payload hex bytes after every write.</li>
        <li><strong>Native macOS launcher:</strong> <code>RustDB.app</code> supervises <code>rustdb-server</code> automatically and stores data in <code>~/Library/Application Support/RustDB/</code>.</li>
      </ul>
      <p><a href="${ROUTES.studio}">Read the Studio guide</a> · <a href="${ROUTES.localServer}">Local server security &amp; flags</a></p>
    </div>

    <div>
      ${screenshots
        .map(
          ([theme, alt]) => `<figure class="studio-screenshot">
        <img src="/assets/screenshots/workbench_sql_${theme}.png" alt="${escapeHtml(alt)}" width="1024" height="640" decoding="sync">
        <figcaption>${statusLabel("verified", theme === "dark" ? "Dark theme" : "Light theme")} ${escapeHtml(alt)}.</figcaption>
      </figure>`
        )
        .join("\n")}
    </div>
  </div>
</div>`;

  return renderLayout({
    title: "Studio",
    description:
      "Run RustDB Studio locally on 127.0.0.1 against .rdb files or evaluate the same workbench in your browser with WebAssembly.",
    path: "/studio/",
    content,
    site,
  });
}
