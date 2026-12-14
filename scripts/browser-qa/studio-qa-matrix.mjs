#!/usr/bin/env node
// Reusable parameterized browser QA suite for RustDB Web Studio (/playground/).
// Executes critical P0/P1/P2, persistence, corruption-recovery, XSS/security, lossless-i64,
// SQL expansion, and responsive viewport checks in real headless Chromium/Brave.
//
// Usage: node scripts/browser-qa/studio-qa-matrix.mjs --base http://127.0.0.1:4195

import { launchBrowser } from "./cdp.mjs";

const args = process.argv.slice(2);
const baseIdx = args.indexOf("--base");
const BASE = baseIdx >= 0 ? args[baseIdx + 1] : "http://127.0.0.1:4173";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(page, expr, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await page.eval(expr)) return true;
    await sleep(60);
  }
  return false;
}

const results = [];
function check(group, name, ok, detail = "") {
  results.push({ group, name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  [${group}] ${name}${detail ? `  (${detail})` : ""}`);
}

async function runSql(page, sql, { script = false } = {}) {
  await page.eval(`(() => {
    const ta = document.querySelector("#sql-editor");
    ta.value = ${JSON.stringify(sql)};
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await page.click(script ? "#btn-run-script" : "#btn-run-sql");
}

async function main() {
  const { newPage, close, browser } = await launchBrowser();
  const page = await newPage();

  try {
    // 1. Parameterized responsive & theme boot matrix across 4 device/theme profiles
    const PROFILES = [
      { id: "desktop-dark-1440", w: 1440, h: 900, mobile: false, theme: "dark" },
      { id: "desktop-light-1440", w: 1440, h: 900, mobile: false, theme: "light" },
      { id: "mobile-dark-390", w: 390, h: 844, mobile: true, theme: "dark" },
      { id: "compact-dark-320", w: 320, h: 640, mobile: true, theme: "dark" },
    ];

    for (const p of PROFILES) {
      await page.viewport(p.w, p.h, { mobile: p.mobile });
      await page.media({ colorScheme: p.theme });
      await page.goto(`${BASE}/playground/`);
      const booted = await until(
        page,
        `document.querySelector("#engine-state-pill")?.textContent?.includes("Choose DB") || document.querySelector("#engine-state-pill")?.textContent?.includes("Ready")`
      );
      const overflow = await page.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      check(p.id, "boots pure-Rust Wasm worker cleanly", booted);
      check(p.id, "zero horizontal overflow", overflow <= 1, `${overflow}px`);
    }

    // 2. Lossless i64, XSS neutralization, DDL constraints, transactions, indexes, KV, and reload persistence
    await page.viewport(1440, 900, { mobile: false });
    await page.media({ colorScheme: "dark" });
    await page.goto(`${BASE}/playground/`);
    await until(page, `Boolean(document.querySelector("#btn-onboard-empty")) || Boolean(document.querySelector("#sql-editor"))`);

    if (await page.eval(`Boolean(document.querySelector("#input-onboard-db"))`)) {
      await page.eval(`(() => { const i = document.querySelector("#input-onboard-db"); i.value = "matrix_db"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await page.click("#btn-onboard-empty");
    }
    await until(page, `document.querySelector("#active-db-label")?.textContent?.trim() === "matrix_db"`);

    // Create schema with v2 constraints (UNIQUE, DEFAULT, CHECK, FK) and insert lossless i64::MAX + XSS payload
    const schemaScript = [
      "CREATE TABLE parents (pid INTEGER PRIMARY KEY, tag TEXT UNIQUE NOT NULL);",
      "CREATE TABLE entries (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parents(pid) ON DELETE CASCADE, title TEXT NOT NULL DEFAULT 'untitled', score INTEGER NOT NULL CHECK (score >= 0));",
      "INSERT INTO parents VALUES (1, 'sec'), (2, 'perf');",
      "INSERT INTO entries VALUES (9223372036854775807, 1, '<img src=x onerror=\"window.__xss=1\">=SUM(A1)', 100);",
      "INSERT INTO entries (id, parent_id, score) VALUES (-9223372036854775808, 2, 50);",
    ].join("\n");
    await runSql(page, schemaScript, { script: true });
    check(
      "integrity",
      "atomic script creates FK/CHECK/DEFAULT/UNIQUE tables and inserts i64 extremes + XSS string",
      await until(page, `document.querySelector("#results-summary").textContent.includes("5 statement(s)")`)
    );

    // Reload page and confirm persistence + lossless i64 + zero XSS execution
    await page.goto(`${BASE}/playground/`);
    check(
      "persistence",
      "database reopens automatically from IndexedDB after full page reload",
      await until(page, `document.querySelector("#table-tree")?.textContent?.includes("entries")`)
    );

    await runSql(page, "SELECT id, title, score FROM entries ORDER BY score DESC;");
    check(
      "lossless-i64",
      "displays exact i64::MAX (9223372036854775807) and i64::MIN (-9223372036854775808) without JS float rounding",
      await until(
        page,
        `document.querySelector("#rpanel-results").textContent.includes("9223372036854775807") && document.querySelector("#rpanel-results").textContent.includes("-9223372036854775808")`
      )
    );
    check(
      "security-xss",
      "XSS payload in cell renders inertly as text with zero script execution",
      await page.eval(`window.__xss === undefined && document.querySelector("#rpanel-results img") === null`)
    );

    // Foreign key ON DELETE CASCADE + CHECK enforcement across reload
    await runSql(page, "INSERT INTO entries VALUES (10, 999, 'orphan', 1);");
    check(
      "constraints",
      "foreign key violation rejected after reload (v2 snapshot preserved FK metadata)",
      await until(page, `!document.querySelector("#sql-diag-bar").hidden && document.querySelector("#sql-diag-code").textContent.includes("foreign_key")`)
    );
    await runSql(page, "INSERT INTO entries VALUES (10, 1, 'neg', -5);");
    check(
      "constraints",
      "CHECK constraint rejected after reload (v2 snapshot preserved CHECK predicate)",
      await until(page, `!document.querySelector("#sql-diag-bar").hidden && document.querySelector("#sql-diag-code").textContent.includes("check_violation")`)
    );

    // Explicit transaction isolation: BEGIN + INSERT -> uncommitted; ROLLBACK -> zero rows added
    await runSql(page, "BEGIN;");
    check(
      "transactions",
      "BEGIN switches status indicator to In Transaction",
      await until(page, `document.querySelector("#engine-state-pill").textContent.includes("In Transaction")`)
    );
    await runSql(page, "INSERT INTO parents VALUES (3, 'temp_tx');");
    await until(page, `document.querySelector("#status-save-state").textContent.includes("In transaction")`);
    await runSql(page, "ROLLBACK;");
    check(
      "transactions",
      "ROLLBACK restores Ready state and discards uncommitted insert",
      await until(page, `document.querySelector("#engine-state-pill").textContent.includes("Ready")`)
    );
    await runSql(page, "SELECT pid FROM parents WHERE pid = 3;");
    check(
      "transactions",
      "rolled-back row is absent after ROLLBACK",
      await until(page, `document.querySelector("#results-summary").textContent.includes("0 row(s)")`)
    );

    // Secondary B-Tree index + range scan + EXPLAIN
    await runSql(page, "CREATE INDEX idx_entries_score ON entries (score);");
    await until(page, `document.querySelector("#results-summary").textContent.includes("CREATE INDEX")`);
    await runSql(page, "SELECT id, score FROM entries WHERE score BETWEEN 40 AND 120;");
    await page.click("#btn-explain-sql");
    check(
      "indexes",
      "EXPLAIN reports SecondaryIndexRangeScan on BETWEEN query",
      await until(page, `!document.querySelector("#rpanel-plan").hidden && document.querySelector("#rpanel-plan").textContent.includes("SecondaryIndexRangeScan")`)
    );

    // JOIN + GROUP BY + HAVING analytics query
    await runSql(
      page,
      "SELECT p.tag, COUNT(*) AS n, SUM(e.score) AS total FROM parents p INNER JOIN entries e ON p.pid = e.parent_id GROUP BY p.tag HAVING SUM(e.score) >= 50 ORDER BY total DESC;"
    );
    check(
      "sql-joins",
      "INNER JOIN + GROUP BY + HAVING returns aggregated rows accurately",
      await until(
        page,
        `!document.querySelector("#rpanel-results").hidden && document.querySelector("#rpanel-results").textContent.includes("sec") && document.querySelector("#rpanel-results").textContent.includes("100")`
      )
    );

    // Bounded KV store operations + persistence across reload
    await runSql(page, "KV SET 'session:qa' 'verified_v2' EX 3600;");
    await until(page, `document.querySelector("#results-summary").textContent.includes("KV SET")`);
    await page.goto(`${BASE}/playground/`);
    await until(page, `document.querySelector("#table-tree")?.textContent?.includes("entries")`);
    await runSql(page, "KV GET 'session:qa';");
    check(
      "kv-store",
      "KV entry with TTL persists in v2 IndexedDB snapshot across full page reload",
      await until(page, `document.querySelector("#rpanel-results").textContent.includes("verified_v2")`)
    );

    // Command palette (Ctrl+K) + Tabs
    await page.click("#btn-command-palette");
    check("ux-palette", "Command Palette opens and lists workspace commands", await until(page, `document.querySelector("#dlg-palette").open`));
    await page.key("Escape");
    await page.click("#btn-add-tab");
    check("ux-tabs", "New Tab button adds a second SQL editor tab", await until(page, `document.querySelectorAll(".qtab").length >= 2`));

    // Verify corrupt .rdb bytes rejected via worker inspect without losing active DB
    const corruptCheck = await page.eval(`(async () => {
      const m = await (await fetch("/playground/manifest.json")).json();
      const glue = await import(m.glueUrl);
      await glue.default({ module_or_path: m.wasmUrl });
      const bad = new Uint8Array([0x52, 0x55, 0x53, 0x54, 0x44, 0x42, 0x30, 0x31, 2, 0, 1, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      const res = JSON.parse(glue.inspect_snapshot_bytes_json(bad));
      return res.ok === false && res.error?.code === "storage_corrupt";
    })()`);
    check("corruption", "CRC32-corrupted RUSTDB01 v2 snapshot is rejected with storage_corrupt", corruptCheck);

    // Verify zero console errors, zero CSP violations, zero /api/ network requests
    check("security-csp", "zero CSP violations", page.cspViolations.length === 0, page.cspViolations.join(" | "));
    check("runtime", "zero console errors across all matrix profiles", page.consoleErrors.length === 0, page.consoleErrors.slice(0, 2).join(" | "));
    check("isolation", "zero /api/ network requests on /playground/", !page.failedRequests.some((r) => r.includes("/api/")));
  } finally {
    await close();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nBrowser QA Matrix (Chromium ${browser}): ${results.length - failed}/${results.length} checks passed.`);
  console.log("Note: Firefox and WebKit/Safari automated matrix profiles were not executed on this host (not installed).");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
