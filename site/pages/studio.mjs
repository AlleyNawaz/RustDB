import { codeBlock, escapeHtml } from "../lib/html.mjs";
import { renderLayout } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";

const screenshots = [
  ["light", "SQL results and the Engine Inspector in Studio’s light theme"],
  ["dark", "SQL results and the Engine Inspector in Studio’s dark theme"],
];

export function renderStudio({ site, wasmSizeKb }) {
  const content = `<section class="page-head">
  <div class="container">
    <h1>RustDB Studio</h1>
    <p class="lead">Run SQL, inspect table schemas and query plans, and view the bytes in a local <code>.rdb</code> file.</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="${ROUTES.studio}">Set up local Studio</a>
      <a class="btn btn-secondary" href="/playground/">Try the browser playground</a>
    </div>
  </div>
</section>
<div class="container page-body">
  <div class="prose">
    <h2 id="start-local">Start the local server</h2>
    <p>From the repository root, after <a href="${ROUTES.install}">building the server</a>, start Studio and open <code>http://127.0.0.1:3030</code> in your browser.</p>
    ${codeBlock({ lang: "bash", code: "./target/release/rustdb-server --db ./runtime/studio.rdb --port 3030 --web-dir ./web --seed-if-missing" })}
    <p>The <a href="/playground/">browser playground</a> uses the same interface with a ${escapeHtml(wasmSizeKb)} WebAssembly engine and keeps data in IndexedDB.</p>

    <h2 id="screenshots">Studio workbench</h2>
    ${screenshots.map(([theme, alt]) => `<figure class="studio-screenshot">
      <img src="/assets/screenshots/workbench_sql_${theme}.png" alt="${escapeHtml(alt)}" width="1024" height="640" loading="lazy">
    </figure>`).join("\n")}
  </div>
</div>`;

  return renderLayout({
    title: "Studio",
    description: "Run RustDB Studio against a local database file or try the same workbench in your browser.",
    path: "/studio/",
    content,
    site,
  });
}
