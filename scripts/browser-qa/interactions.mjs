#!/usr/bin/env node
// Keyboard and pointer checks for shared site behaviour, run in a real browser.
// Usage: node scripts/browser-qa/interactions.mjs [--base http://127.0.0.1:4173]
// Prints PASS/FAIL per check and exits non-zero on any failure.

import { launchBrowser } from "./cdp.mjs";

const args = process.argv.slice(2);
const i = args.indexOf("--base");
const BASE = i >= 0 ? args[i + 1] : "http://127.0.0.1:4173";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const active = (page) =>
  page.eval(`(() => { const a = document.activeElement; return a ? (a.id || a.getAttribute("data-menu-toggle") !== null && "menu-btn" || a.getAttribute("href") || a.tagName) : null })()`);

async function until(page, expression) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await page.eval(expression)) return true;
    await sleep(100);
  }
  return false;
}

async function main() {
  const { newPage, close } = await launchBrowser({ port: 9334 });
  const page = await newPage();
  try {
    await page.s.send("Browser.grantPermissions", {
      origin: new URL(BASE).origin,
      permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
    }).catch(() => {});

    // --- Theme: follows system, toggles, persists ---
    await page.viewport(1440, 900);
    await page.media({ colorScheme: "dark" });
    await page.goto(`${BASE}/docs/`);
    await page.eval(`localStorage.clear()`);
    await page.goto(`${BASE}/docs/`);
    check("theme follows system dark preference", (await page.eval(`document.documentElement.dataset.theme`)) === "dark");
    await page.click("[data-theme-toggle]");
    check("theme toggle switches to light", (await page.eval(`document.documentElement.dataset.theme`)) === "light");
    check("theme toggle reports aria-pressed=false in light", (await page.eval(`document.querySelector("[data-theme-toggle]").getAttribute("aria-pressed")`)) === "false");
    await page.goto(`${BASE}/docs/compatibility/`);
    check("theme choice persists across navigation", (await page.eval(`document.documentElement.dataset.theme`)) === "light");
    await page.eval(`localStorage.clear()`);
    await page.media({ colorScheme: "light" });

    // --- Skip link ---
    await page.goto(`${BASE}/docs/`);
    await page.key("Tab");
    check("first Tab focuses the skip link", (await page.eval(`document.activeElement.className`)) === "skip-link");
    await page.key("Enter");
    await sleep(150);
    check("skip link moves focus to main", (await page.eval(`document.activeElement.id`)) === "main");

    // --- Search dialog ---
    await page.goto(`${BASE}/docs/`);
    await page.key("/");
    await sleep(200);
    check("'/' opens the search dialog", await page.eval(`document.getElementById("search-dialog").open`));
    check("search input receives focus", (await page.eval(`document.activeElement.id`)) === "search-input");
    await page.type("explain");
    await sleep(400);
    const count = await page.eval(`document.querySelectorAll("#search-results a").length`);
    check("typing shows results", count > 0, `${count} results`);
    await page.key("ArrowDown");
    check("ArrowDown selects the first result", (await page.eval(`document.querySelector("#search-results a[aria-selected=true]")?.id`)) === "sr-0");
    await page.key("Escape");
    await sleep(150);
    check("Escape closes search", !(await page.eval(`document.getElementById("search-dialog").open`)));
    check("focus returns after closing search", (await page.eval(`document.activeElement.tagName`)) !== "INPUT");
    await page.key("/");
    await sleep(150);
    await page.type("zzzqqq");
    await sleep(300);
    check("no-results state is announced", /No pages match/.test(await page.eval(`document.getElementById("search-status").textContent`)));
    await page.key("Escape");
    await page.click("[data-search-open]");
    await sleep(150);
    await page.type("primary key");
    await sleep(300);
    await page.key("Enter");
    await sleep(800);
    check("Enter opens the top result", (await page.eval(`location.pathname`)) !== "/docs/", await page.eval(`location.pathname`));

    // --- Copy button feedback ---
    await page.goto(`${BASE}/docs/quickstart/`);
    await page.click(".copy-btn");
    await sleep(150);
    const state = await page.eval(`document.querySelector(".copy-btn").dataset.state || ""`);
    check("copy button reports an outcome", state === "copied" || state === "failed", state);
    if (state === "copied") {
      const clip = await page.eval(`navigator.clipboard.readText()`).catch(() => "");
      check("copied text has no prompt or trailing newline", clip.startsWith("mkdir") && !clip.endsWith("\n"), JSON.stringify(clip.slice(0, 20)));
    }

    // --- Redirects, canonical URLs and response headers ---
    for (const [slug, destination] of [
      ["first-query", "/docs/quickstart/"],
      ["restart", "/docs/quickstart/#persistence"],
      ["server", "/docs/operations/local-server/"],
    ]) {
      const legacyPath = `/docs/getting-started/${slug}`;
      const [bare, canonical] = await Promise.all([legacyPath, `${legacyPath}/`].map((route) => fetch(
        `${BASE}${route}`,
        { redirect: "manual" },
      )));
      check(`${slug} redirects permanently with and without a trailing slash`,
        bare.status === 308 && canonical.status === 308 &&
        new URL(bare.headers.get("location"), BASE).href === new URL(`${legacyPath}/`, BASE).href &&
        new URL(canonical.headers.get("location"), BASE).href === new URL(destination, BASE).href);
    }
    await page.goto(`${BASE}/docs/getting-started/first-query/`);
    check("old first-query URL redirects to /docs/quickstart/", (await page.eval(`location.pathname`)) === "/docs/quickstart/", await page.eval(`location.pathname`));
    await page.goto(`${BASE}/docs/getting-started/restart/`);
    check("old restart URL lands on the persistence heading", await page.eval(`document.querySelector(":target")?.id === "persistence"`));
    const notFound = await fetch(`${BASE}/missing-rustdb-page/`);
    check("missing routes serve a noindex 404", notFound.status === 404 && (await notFound.text()).includes('<meta name="robots" content="noindex">'));
    const wasm = await fetch(`${BASE}/playground/wasm/rustdb_wasm_bg.wasm`, { method: "HEAD" });
    check("server sends the compiled WASM MIME type and CSP", wasm.ok && wasm.headers.get("content-type") === "application/wasm" && /wasm-unsafe-eval/.test(wasm.headers.get("content-security-policy") ?? ""));

    // --- Mobile menu ---
    await page.viewport(390, 844, { mobile: true });
    await page.goto(`${BASE}/docs/`);
    check("menu is hidden initially", await page.eval(`document.getElementById("mobile-menu").hidden`));
    await page.click("[data-menu-toggle]");
    check("menu button opens the menu", !(await page.eval(`document.getElementById("mobile-menu").hidden`)));
    check("menu reports aria-expanded=true", (await page.eval(`document.querySelector("[data-menu-toggle]").getAttribute("aria-expanded")`)) === "true");
    check("focus moves into the menu", (await page.eval(`document.getElementById("mobile-menu").contains(document.activeElement)`)));
    await page.key("Escape");
    check("Escape closes the menu", await page.eval(`document.getElementById("mobile-menu").hidden`));
    check("focus returns to the menu button", await page.eval(`document.activeElement === document.querySelector("[data-menu-toggle]")`));
    const overflow = await page.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    check("no horizontal page overflow at 390px", overflow <= 1, `${overflow}px`);

    // --- Docs drawer on narrow screens ---
    await page.goto(`${BASE}/docs/compatibility/`);
    check("docs nav hidden by default on mobile", (await page.eval(`getComputedStyle(document.getElementById("docs-sidebar")).display`)) === "none");
    await page.click("[data-docs-nav-toggle]");
    check("docs menu button reveals navigation", (await page.eval(`getComputedStyle(document.getElementById("docs-sidebar")).display`)) !== "none");
    check("focus lands on the current page link", (await page.eval(`document.activeElement.getAttribute("aria-current")`)) === "page");
    await page.key("Escape");
    check("Escape closes docs navigation", (await page.eval(`getComputedStyle(document.getElementById("docs-sidebar")).display`)) === "none");

    // --- Direct load of a deep anchor keeps heading below the sticky header ---
    await page.viewport(1440, 900);
    await page.goto(`${BASE}/docs/quickstart/#step-4-explain`);
    await sleep(400);
    const top = await page.eval(`document.getElementById("step-4-explain")?.getBoundingClientRect().top ?? -1`);
    const header = await page.eval(`document.querySelector(".site-header").getBoundingClientRect().bottom`);
    check("anchored heading is not under the sticky header", top >= header, `heading ${Math.round(top)} vs header ${Math.round(header)}`);

    // --- Home 3D Data Core, Live WASM SQL Lab, and Environment tabs ---
    await page.viewport(1440, 900);
    await page.goto(`${BASE}/`);
    const animated = await until(page, `document.querySelector("[data-core-stage]").dataset.renderer === "webgl"`);
    check("home shows the 3D Data Core or its static SVG poster", animated || await page.eval(`Boolean(document.querySelector(".core-poster svg"))`));
    if (process.env.BROWSER_SOFTWARE_WEBGL === "1") check("the CI software renderer runs the Three.js Data Core", animated);
    if (animated) {
      await page.click("[data-core-pause]");
      check("the 3D Data Core motion can be paused", (await page.eval(`document.querySelector("[data-core-pause]").getAttribute("aria-pressed")`)) === "true");
      await page.click("[data-core-pause]");
      check("the 3D Data Core motion can be resumed", (await page.eval(`document.querySelector("[data-core-pause]").getAttribute("aria-pressed")`)) === "false");
    }
    await page.click('[data-core-mode="query"]');
    check("Query mode updates the 3D Data Core and caption", await page.eval(`document.querySelector("[data-core-stage]").dataset.mode === "query" && document.querySelector("[data-core-caption]").textContent.includes("PrimaryKeyIndexScan")`));
    await page.click('[data-core-mode="storage"]');
    check("Storage mode updates the 3D Data Core", await page.eval(`document.querySelector("[data-core-stage]").dataset.mode === "storage"`));
    await page.click('[data-core-mode="integrity"]');
    check("Integrity mode updates the 3D Data Core", await page.eval(`document.querySelector("[data-core-stage]").dataset.mode === "integrity"`));

    // SQL Lab preset switching & live WebAssembly execution
    await page.click("#lab-preset-select");
    await page.key("ArrowDown");
    check("ArrowDown moves to the EXPLAIN preset", (await page.eval(`document.activeElement.id`)) === "lab-preset-explain");
    check("EXPLAIN preset shows PrimaryKeyIndexScan output", /PrimaryKeyIndexScan/.test(await page.eval(`document.querySelector("[data-lab-output]").textContent`)));
    await page.click("[data-lab-run]");
    check("Run SQL executes live in pure-Rust WebAssembly", await until(page, `document.querySelector("[data-lab-timing]").textContent.includes("browser WASM") && document.querySelector("[data-lab-output]").textContent.includes("PrimaryKeyIndexScan")`));
    await page.click("#lab-preset-constraint");
    check("Constraint preset returns real primary_key_violation from WASM", await until(page, `document.querySelector("[data-lab-output]").textContent.includes("primary_key_violation")`));

    // Environment platform switcher tabs
    await page.click("#env-tab-macos");
    check("Environment switcher reveals macOS App panel", await page.eval(`!document.getElementById("env-panel-macos").hidden && document.getElementById("env-panel-cli").hidden`));

    // Reduced motion respects preference and skips Three.js bundle
    await page.media({ reducedMotion: "reduce" });
    check("changing to reduced motion shows static SVG poster and hides pause control", await until(page, `document.querySelector("[data-core-stage]").dataset.renderer === "static" && getComputedStyle(document.querySelector("[data-core-pause]")).display === "none"`));
    await page.viewport(320, 840, { mobile: true });
    await page.goto(`${BASE}/`);
    check("reduced motion skips loading Three.js Data Core bundle", await page.eval(`!performance.getEntriesByType("resource").some((entry) => new URL(entry.name).pathname === "/assets/data-core-scene.js")`));
    check("the Data Core stage fits inside the 320px mobile layout", await page.eval(`document.querySelector("[data-core-stage]").getBoundingClientRect().right <= document.documentElement.clientWidth`));
    await page.media({ reducedMotion: "no-preference" });

    // --- Roadmap filters, URL query, empty state, reset, disclosure ---
    await page.viewport(1440, 900);
    await page.goto(`${BASE}/roadmap/`);
    const totalRm = await page.eval(`document.querySelectorAll("[data-roadmap-item]").length`);
    check("roadmap renders all items upfront", totalRm >= 10, `${totalRm} items`);
    await page.click('[data-filter-status="next"]');
    const nextVis = await page.eval(`document.querySelectorAll("[data-roadmap-item]:not([hidden])").length`);
    check("status=next filters visible items", nextVis > 0 && nextVis < totalRm, `${nextVis} visible`);
    check("URL reflects ?status=next", (await page.eval(`location.search`)) === "?status=next");
    await page.goto(`${BASE}/roadmap/?status=next&category=SQL`);
    const sqlNext = await page.eval(`document.querySelectorAll("[data-roadmap-item]:not([hidden])").length`);
    check("URL query restores status + category filters on reload", sqlNext > 0 && sqlNext <= nextVis, `${sqlNext} visible`);
    await page.click('[data-filter-status="released"]');
    const visibleReleased = await page.eval(`document.querySelectorAll("[data-roadmap-item][data-status='released'][data-category='SQL']").length`);
    check("Released filter shows the empty state only when there are no matches", (await page.eval(`document.querySelector("[data-roadmap-empty]").hidden`)) === (visibleReleased > 0));
    await page.click(visibleReleased ? "[data-roadmap-controls] [data-roadmap-reset]" : "[data-roadmap-empty] [data-roadmap-reset]");
    const afterReset = await page.eval(`document.querySelectorAll("[data-roadmap-item]:not([hidden])").length`);
    check("Reset restores all roadmap items", afterReset === totalRm, `${afterReset}/${totalRm}`);
    await page.click('#item-signed-release details summary');
    check("disclosure expands item scope and evidence", await page.eval(`document.querySelector("#item-signed-release details").open`));
    await page.click('[data-roadmap-view="list"]');
    check("roadmap switches between Grid and List view", (await page.eval(`document.querySelector("[data-roadmap-stages]").dataset.view`)) === "list");

    // --- Benchmarks metric switch, group filter, disclosure, URL reload ---
    await page.viewport(1440, 900);
    await page.goto(`${BASE}/benchmarks/`);
    check("benchmarks shows 3 separated workload panels", (await page.eval(`document.querySelectorAll("[data-bench-panel]").length`)) === 3);
    check("default metric shows Higher is better", /Higher is better/.test(await page.eval(`document.querySelector("[data-panel-dir]").textContent`)));
    await page.click('[data-bench-metric="latency_p99"]');
    const selectedP99 = await until(page, `location.search === "?metric=latency_p99"`);
    check("switching to p99 updates direction to Lower is better", /Lower is better/.test(await page.eval(`document.querySelector("[data-panel-dir]").textContent`)));
    check("p99 value updates with us unit", /us$/.test(await page.eval(`document.querySelector('[data-bench-row="B02-indexed"] [data-row-median]').textContent.trim()`)));
    check("URL reflects ?metric=latency_p99", selectedP99);
    await page.goto(`${BASE}/benchmarks/?metric=latency_p50&group=writes`);
    const selectedP50 = await until(page, `document.querySelector('[data-bench-metric="latency_p50"]').getAttribute("aria-pressed") === "true"`);
    const visPanels = await page.eval(`[...document.querySelectorAll("[data-bench-panel]")].filter(p => !p.hidden).map(p => p.dataset.benchPanel)`);
    check("URL restores group=writes", visPanels.length === 1 && visPanels[0] === "writes", visPanels.join(","));
    check("URL restores metric=latency_p50", selectedP50);
    await page.click('[data-bench-row="B04-insert-disk"] details summary');
    check("per-repetition details disclosure opens", await page.eval(`document.querySelector('[data-bench-row="B04-insert-disk"] details').open`));

    await page.goto(`${BASE}/downloads/`);
    const manifestResponse = await fetch(`${BASE}/release-manifest.json`);
    const manifest = await manifestResponse.json();
    const assetLinks = (await page.eval(`[...document.querySelectorAll("main a[href$='.dmg']")].map(a => a.href)`)).sort();
    const manifestLinks = manifest.releases.flatMap((release) => release.assets.map((asset) => asset.url)).sort();
    check("downloads links match the published manifest", manifestResponse.ok && JSON.stringify(assetLinks) === JSON.stringify(manifestLinks));
    check("downloads offers a Cargo source build", await page.eval(`document.querySelector("#source-build + p + figure").textContent.includes("cargo build --release --workspace --locked")`));

    await page.goto(`${BASE}/changelog/#v0-2-0-dev`);
    check("historic changelog anchor links to source evidence", await page.eval(`Boolean(document.querySelector(":target")?.querySelector("a[href*='/commit/']"))`));

    await page.goto(`${BASE}/playground/`);
    check("playground loads the WASM engine", await until(page, `document.querySelector("#mode-indicator").textContent.includes("Browser WASM")`));
    check("playground declares its canonical URL", await page.eval(`document.querySelector('link[rel="canonical"]').href === 'https://rustdb.vercel.app/playground/'`));
    for (const sql of ["CREATE TABLE qa_check (id INTEGER PRIMARY KEY, name TEXT);", "INSERT INTO qa_check VALUES (1, 'persists after reload');"]) {
      await page.eval(`document.querySelector("#sql-editor").value = ${JSON.stringify(sql)}`);
      await page.click("#run-query-btn");
      if (sql.startsWith("CREATE")) {
        check("playground creates a table", await until(page, `document.querySelector("#table-list").textContent.includes("qa_check")`));
      } else {
        check("playground inserts a row", await until(page, `document.querySelector("#result-meta").textContent.includes("1 row(s) affected")`));
      }
    }
    await page.goto(`${BASE}/playground/`);
    await until(page, `document.querySelector("#table-list").textContent.includes("qa_check")`);
    await page.eval(`document.querySelector("#sql-editor").value = "SELECT name FROM qa_check WHERE id = 1;"`);
    await page.click("#run-query-btn");
    check("playground persists and queries rows across reloads", await until(page, `document.querySelector("#results-grid-wrap").textContent.includes("persists after reload")`));

    check("no console errors on visited pages", page.consoleErrors.length === 0, page.consoleErrors.slice(0, 2).join(" | "));
    if (page.gpuWarnings.length) console.log(`Browser GPU diagnostics (${page.gpuWarnings.length}): ${page.gpuWarnings[0]}`);
  } finally {
    await close();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} interaction checks passed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
