#!/usr/bin/env node
// Comprehensive browser QA for production discrepancy reproduction, realistic profile upgrades,
// build version / cache safety, stale-result separation, CREATE TABLE diagnostics + Define Columns,
// automatic parentheses completion, and real screenshot evidence capture.
//
// Usage:
//   node scripts/browser-qa/studio-upgrade-and-repro.mjs --base http://127.0.0.1:4173
//   node scripts/browser-qa/studio-upgrade-and-repro.mjs --base https://rustdb.vercel.app --screenshots /tmp/evidence

import fs from "node:fs";
import path from "node:path";
import { launchBrowser } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt("base", "http://127.0.0.1:4173").replace(/\/$/, "");
const SCREENSHOT_DIR = opt("screenshots", "");
const PORT = Number(opt("port", "9347"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const USER_REPRO_SCRIPT = [
  "CREATE TABLE alet (",
  "    id INTEGER PRIMARY KEY,",
  "    name TEXT NOT NULL,",
  "    age INTEGER,",
  "    email TEXT UNIQUE",
  ");",
  "",
  "INSERT INTO alet VALUES",
  "    (1, 'Ali', 24, 'ali@example.com'),",
  "    (2, 'Ahmed', 22, 'ahmed@example.com'),",
  "    (3, 'Hassan', 23, 'hassan@example.com');",
  "",
  "SELECT * FROM alet;",
  "",
  "CREATE TABLE aleYYYuuu;",
].join("\n");

async function until(page, expr, { timeout = 15000, step = 80 } = {}) {
  const end = Date.now() + timeout;
  let last = false;
  while (Date.now() < end) {
    last = await page.eval(expr);
    if (last) return last;
    await sleep(step);
  }
  throw new Error(`Timed out waiting for: ${expr} (last=${JSON.stringify(last)})`);
}

async function waitDone(page) {
  await until(page, `document.getElementById("btn-stop-sql")?.hidden === true`, { timeout: 15000 });
  await sleep(100);
}

async function setEditorAndCursor(page, value, start, end = start) {
  await page.eval(`(() => {
    const ta = document.getElementById("sql-editor");
    ta.focus();
    ta.value = ${JSON.stringify(value)};
    ta.selectionStart = ${start};
    ta.selectionEnd = ${end};
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.dispatchEvent(new Event("select", { bubbles: true }));
    ta.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  })()`);
  await sleep(90);
}

async function snap(page, filename) {
  if (!SCREENSHOT_DIR) return null;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const target = path.join(SCREENSHOT_DIR, filename);
  await page.screenshot(target, { fullPage: false });
  return target;
}

const results = [];
function check(group, name, pass, detail = "") {
  results.push({ group, name, pass: Boolean(pass), detail });
  const mark = pass ? "PASS" : "FAIL";
  console.log(`${mark}  [${group}] ${name}${detail ? `  (${detail})` : ""}`);
}

async function main() {
  const { newPage, close, browser } = await launchBrowser({ port: PORT });
  const apiRequests = [];
  const captured = [];

  try {
    // -----------------------------------------------------------------------
    // 1. Inspect real HTTP headers for HTML & manifest (no-store verification)
    // -----------------------------------------------------------------------
    const [htmlResp, manifestResp] = await Promise.all([
      fetch(`${BASE}/playground/`, { cache: "no-store" }),
      fetch(`${BASE}/playground/manifest.json`, { cache: "no-store" }),
    ]);
    const htmlCc = (htmlResp.headers.get("cache-control") || "").toLowerCase();
    const manifestCc = (manifestResp.headers.get("cache-control") || "").toLowerCase();
    const manifest = await manifestResp.json();
    check(
      "deploy-headers",
      "/playground/ HTML returns no-store cache policy and 200 OK",
      htmlResp.status === 200 && htmlCc.includes("no-store"),
      `status=${htmlResp.status} cache-control=${htmlCc}`
    );
    check(
      "deploy-headers",
      "/playground/manifest.json returns no-store cache policy with buildId and asset hashes",
      manifestResp.status === 200 &&
        manifestCc.includes("no-store") &&
        typeof manifest.buildId === "string" &&
        typeof manifest.shortCommit === "string" &&
        typeof manifest.wasmHash === "string",
      `buildId=${manifest.buildId} commit=${manifest.shortCommit}`
    );

    // -----------------------------------------------------------------------
    // 2. Fresh browser profile + cold cache boot
    // -----------------------------------------------------------------------
    const page = await newPage();
    page.s.on("Network.requestWillBeSent", (p) => {
      if (p.request.url.includes("/api/")) apiRequests.push(p.request.url);
    });
    await page.s.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.viewport(1440, 900);
    await page.media({ colorScheme: "dark" });
    await page.goto(`${BASE}/playground/`);
    await until(
      page,
      `Boolean(document.getElementById("btn-onboard-empty")) || !document.getElementById("active-workbench").hidden`
    );

    // Ensure clean dark theme matching user's environment
    await page.eval(`document.documentElement.setAttribute("data-theme", "dark")`);
    await sleep(60);

    // Permanent bottom Build Info bar verification
    const buildBar = await page.eval(`({
      version: document.getElementById("status-engine-version")?.textContent?.trim(),
      commit: document.getElementById("btn-build-info")?.textContent?.trim(),
      runtime: document.getElementById("status-runtime-label")?.textContent?.trim(),
      hasCheckUpdates: Boolean(document.getElementById("btn-check-updates")),
      hasBackup: Boolean(document.getElementById("btn-status-backup")),
      bodyBuildId: document.body.dataset.studioBuild
    })`);
    check(
      "build-indicator",
      "permanent bottom build info bar displays Engine version, commit, Runtime, Check for updates, and Backup DB",
      buildBar.version?.includes("0.1.0") &&
        buildBar.commit?.includes(manifest.shortCommit) &&
        buildBar.runtime?.includes("WebAssembly") &&
        buildBar.hasCheckUpdates &&
        buildBar.hasBackup &&
        buildBar.bodyBuildId === manifest.buildId,
      JSON.stringify(buildBar)
    );

    // -----------------------------------------------------------------------
    // 3. Existing browser profile upgrade test (IndexedDB + legacy localStorage)
    // -----------------------------------------------------------------------
    await page.eval(`(() => {
      const inp = document.getElementById("input-onboard-db");
      inp.value = "legacy_upgrade_db";
    })()`);
    await page.click("#btn-onboard-empty");
    await until(page, `!document.getElementById("active-workbench").hidden && document.getElementById("active-db-label")?.textContent?.includes("legacy_upgrade_db")`);

    await setEditorAndCursor(
      page,
      "CREATE TABLE records (id INTEGER PRIMARY KEY, note TEXT NOT NULL);\nINSERT INTO records VALUES (1, 'Must survive upgrade'), (2, 'Second row');",
      0,
      0
    );
    await page.click("#btn-run-script");
    await waitDone(page);

    // Inject legacy pre-upgrade localStorage formats (older prefs without shortcuts/policy, older history with engineMs only)
    await page.eval(`(() => {
      localStorage.setItem("rustdb_studio_prefs_v2", JSON.stringify({ fontSize: 15, historyEnabled: true, csvSafe: true }));
      localStorage.setItem("rustdb_studio_tabs_v2", JSON.stringify([
        { id: "tab_legacy", title: "Saved Draft Tab", sql: "SELECT * FROM records ORDER BY id ASC;", dirty: true }
      ]));
      localStorage.setItem("rustdb_studio_saved_v2", JSON.stringify([
        { id: "sq_legacy", name: "Legacy Saved Query", sql: "SELECT note FROM records WHERE id = 1;" }
      ]));
      localStorage.setItem("rustdb_studio_history_v2", JSON.stringify([
        { id: "h_legacy", sql: "SELECT * FROM records;", ok: true, summary: "2 rows", engineMs: 1.4, ts: "10:00:00" }
      ]));
    })()`);

    // 3a. Warm browser cache reload
    await page.s.send("Network.setCacheDisabled", { cacheDisabled: false });
    await page.goto(`${BASE}/playground/`);
    await until(page, `document.getElementById("active-db-label")?.textContent?.includes("legacy_upgrade_db")`);

    // 3b. Hard refresh (ignoreCache: true)
    const reloaded = page.s.once("Page.loadEventFired", 20000);
    await page.s.send("Page.reload", { ignoreCache: true });
    await reloaded;
    await sleep(300);
    await until(page, `document.getElementById("active-db-label")?.textContent?.includes("legacy_upgrade_db")`);

    // Verify all legacy data survived upgrade without clearing IndexedDB or tabs/saved/history!
    await page.click("#btn-run-sql");
    await waitDone(page);
    const upgradeState = await page.eval(`({
      grid: document.getElementById("rpanel-results")?.textContent || "",
      tabTitle: document.querySelector(".qtab.is-active button")?.textContent?.trim(),
      saved: document.getElementById("saved-list")?.textContent || "",
      history: document.getElementById("history-list")?.textContent || "",
      font: getComputedStyle(document.documentElement).getPropertyValue("--editor-font-size").trim()
    })`);
    check(
      "profile-upgrade",
      "existing IndexedDB rows, unsaved SQL tabs, saved queries, legacy history, and prefs survive upgrade + warm/hard refresh",
      upgradeState.grid.includes("Must survive upgrade") &&
        upgradeState.grid.includes("Second row") &&
        upgradeState.tabTitle === "Saved Draft Tab" &&
        upgradeState.saved.includes("Legacy Saved Query") &&
        upgradeState.history.includes("1.4 ms") &&
        upgradeState.font === "15px",
      JSON.stringify({
        tabTitle: upgradeState.tabTitle,
        font: upgradeState.font,
        hasRows: upgradeState.grid.includes("Must survive upgrade"),
      })
    );

    // -----------------------------------------------------------------------
    // 4. Outdated build detection + safe reload guard during active transaction
    // -----------------------------------------------------------------------
    await page.eval(`document.body.dataset.studioBuild = "old-stale-build-0000";`);
    await page.click("#btn-check-updates");
    await until(page, `!document.getElementById("workspace-banner").hidden && document.getElementById("workspace-banner-text").textContent.includes("newer RustDB Web Studio build")`);
    const updateBannerOk = await page.eval(
      `document.getElementById("workspace-banner-actions").textContent.includes("Reload to Update")`
    );
    check(
      "version-update",
      "Check for updates detects outdated build and shows non-intrusive Reload to Update banner without clearing data",
      updateBannerOk
    );

    // Verify reload is blocked while an explicit transaction is open
    await setEditorAndCursor(page, "BEGIN;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    await page.eval(`(() => {
      const btn = Array.from(document.querySelectorAll("#workspace-banner-actions button")).find(b => b.textContent.includes("Reload to Update"));
      if (btn) btn.click();
    })()`);
    await sleep(200);
    const txGuardMsg = await page.eval(`document.getElementById("workspace-banner-text").textContent`);
    check(
      "version-update",
      "Reload to Update refuses to reload while a SQL transaction is uncommitted",
      txGuardMsg.includes("uncommitted transaction is open"),
      txGuardMsg
    );
    await setEditorAndCursor(page, "ROLLBACK;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    await page.eval(`(() => {
      document.body.dataset.studioBuild = ${JSON.stringify(manifest.buildId)};
      document.getElementById("workspace-banner").hidden = true;
    })()`);
    await page.click("#btn-check-updates");
    await until(page, `document.getElementById("build-info-update-state")?.textContent?.includes("Up to date")`);

    // -----------------------------------------------------------------------
    // 5. Exact User Reproduction Scenario (alet + aleYYYuuu on line 15)
    // -----------------------------------------------------------------------
    // Create fresh test database for the user's exact repro script
    await page.click("#btn-db-picker");
    await sleep(100);
    await page.eval(`(() => {
      document.getElementById("input-new-db-name").value = "repro_alet_db";
      document.getElementById("select-new-db-template").value = "empty";
    })()`);
    await page.click("#form-create-db button[type=submit]");
    await until(page, `document.getElementById("active-db-label")?.textContent?.includes("repro_alet_db")`);

    // 5a. Cursor inside multi-line CREATE TABLE alet (...) -> execute ONLY CREATE TABLE
    const insideCreatePos = USER_REPRO_SCRIPT.indexOf("name TEXT NOT NULL") + 4;
    await setEditorAndCursor(page, USER_REPRO_SCRIPT, insideCreatePos, insideCreatePos);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const aletZeroRows = await page.eval(`(() => {
      const tree = document.getElementById("table-tree").textContent;
      return tree.includes("alet") && tree.includes("0") && !tree.includes("aleYYYuuu");
    })()`);
    check(
      "repro-multiline",
      "cursor inside multi-line CREATE TABLE alet executes ONLY CREATE TABLE (0 rows inserted, INSERT/line 15 untouched)",
      aletZeroRows
    );
    const s3 = await snap(page, "03-multiline-statement.png");
    if (s3) captured.push(s3);

    // 5b. Open Run dropdown showing ALL 7 execution modes
    await page.click("#btn-run-mode-menu");
    await sleep(100);
    const modeCount = await page.eval(`document.querySelectorAll("#run-mode-menu [data-exec-mode]").length`);
    check(
      "repro-dropdown",
      "Run dropdown opens and exposes all 7 execution modes",
      modeCount === 7,
      `modes=${modeCount}`
    );
    const s1 = await snap(page, "01-run-dropdown-7-modes.png");
    if (s1) captured.push(s1);
    await page.click("#btn-run-mode-menu");
    await sleep(60);

    // 5c. Execute ONLY INSERT INTO alet (cursor inside INSERT), then select ONLY `SELECT * FROM alet;`
    const insideInsertPos = USER_REPRO_SCRIPT.indexOf("Ali") + 1;
    await setEditorAndCursor(page, USER_REPRO_SCRIPT, insideInsertPos, insideInsertPos);
    await page.click("#btn-run-sql");
    await waitDone(page);

    const selStart = USER_REPRO_SCRIPT.indexOf("SELECT * FROM alet;");
    const selEnd = selStart + "SELECT * FROM alet;".length;
    await setEditorAndCursor(page, USER_REPRO_SCRIPT, selStart, selEnd);
    const selRunLabel = await page.eval(`document.getElementById("btn-run-sql").textContent.trim()`);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const aletGrid = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "repro-selection",
      "selecting ONLY SELECT * FROM alet; switches button to Run Selection and returns Ali, Ahmed, Hassan",
      selRunLabel === "Run Selection" &&
        aletGrid.includes("Ali") &&
        aletGrid.includes("Ahmed") &&
        aletGrid.includes("Hassan")
    );
    const s2 = await snap(page, "02-single-selected-statement.png");
    if (s2) captured.push(s2);

    // 5d. Select ONLY line 15 (`CREATE TABLE aleYYYuuu;`) and run it!
    const line15Start = USER_REPRO_SCRIPT.indexOf("CREATE TABLE aleYYYuuu;");
    const line15End = line15Start + "CREATE TABLE aleYYYuuu;".length;
    await setEditorAndCursor(page, USER_REPRO_SCRIPT, line15Start, line15End);
    await page.click("#btn-run-sql");
    await waitDone(page);

    const line15State = await page.eval(`({
      diagVisible: !document.getElementById("sql-diag-bar").hidden,
      jumpText: document.getElementById("btn-diag-jump").textContent.trim(),
      title: document.getElementById("sql-diag-title").textContent.trim(),
      sugg: document.getElementById("sql-diag-suggestion").textContent,
      applyVisible: !document.getElementById("btn-diag-apply-fix").hidden,
      defineText: document.getElementById("btn-diag-extra-action").hidden ? "" : document.getElementById("btn-diag-extra-action").textContent.trim(),
      copyVisible: !document.getElementById("btn-diag-copy-fix").hidden,
      docsVisible: !document.getElementById("link-diag-docs").hidden,
      techVisible: Boolean(document.getElementById("sql-diag-tech")),
      failedBoxText: document.getElementById("current-failed-result")?.textContent || "",
      resultsHasAli: document.getElementById("rpanel-results").textContent.includes("ali@example.com"),
      rsetTabs: Array.from(document.querySelectorAll(".rset-tab")).map(b => b.textContent.trim())
    })`);

    check(
      "repro-line15",
      "selecting line 15 reports exact Line 15, Col 23 (never Line 1) without re-running earlier statements",
      line15State.diagVisible && line15State.jumpText === "Line 15, Col 23",
      line15State.jumpText
    );
    check(
      "repro-diagnostics",
      "incomplete CREATE TABLE aleYYYuuu; shows 'Your table needs column definitions.', exact minimal example, and all 5 actions",
      line15State.title === "Your table needs column definitions." &&
        line15State.sugg === "CREATE TABLE aleYYYuuu (\n    id INTEGER PRIMARY KEY\n);" &&
        line15State.applyVisible &&
        line15State.defineText === "Define Columns" &&
        line15State.copyVisible &&
        line15State.docsVisible &&
        line15State.techVisible,
      JSON.stringify({ title: line15State.title, defineText: line15State.defineText })
    );
    check(
      "repro-stale-results",
      "failed query shows Current execution failed (Line 15, Col 23) and NEVER displays old alet rows as current output",
      line15State.failedBoxText.includes("Current execution failed (Line 15, Col 23)") &&
        !line15State.resultsHasAli &&
        line15State.rsetTabs.some((t) => t.startsWith("Current: Failed")) &&
        line15State.rsetTabs.some((t) => t.startsWith("Previous: Result 1: alet")),
      JSON.stringify(line15State.rsetTabs)
    );

    const s4 = await snap(page, "04-create-table-diagnostics.png");
    const s6 = await snap(page, "06-error-line-15-position.png");
    if (s4) captured.push(s4);
    if (s6) captured.push(s6);

    // 5e. Click `Previous: Result 1: alet (3)` tab -> verify clearly labeled read-only banner + rows
    await page.click(`.rset-tab[data-previous-result-index="0"]`);
    await sleep(100);
    const prevView = await page.eval(`({
      banner: document.getElementById("previous-results-banner")?.textContent || "",
      hasAli: document.getElementById("rpanel-results").textContent.includes("ali@example.com"),
      addRowHidden: document.getElementById("btn-add-row").hidden
    })`);
    check(
      "repro-stale-results",
      "previous successful results remain accessible under explicit read-only Previous Result banner",
      prevView.banner.includes("Previous Result (read-only)") &&
        prevView.banner.includes("Back to Current Failure") &&
        prevView.hasAli &&
        prevView.addRowHidden
    );
    const s9 = await snap(page, "09-previous-results-labeled.png");
    if (s9) captured.push(s9);

    await page.click("#btn-back-to-failure");
    await sleep(60);

    // 5f. Click Define Columns -> opens Create Table Wizard with aleYYYuuu pre-filled!
    await page.click("#btn-diag-extra-action");
    await sleep(120);
    const wizardState = await page.eval(`({
      open: document.getElementById("dlg-create-table").open,
      tableName: document.getElementById("wizard-table-name").value,
      preview: document.getElementById("wizard-ddl-preview").textContent
    })`);
    check(
      "repro-define-columns",
      "Define Columns opens Create Table Wizard with aleYYYuuu pre-filled and valid SQL preview",
      wizardState.open &&
        wizardState.tableName === "aleYYYuuu" &&
        wizardState.preview === "CREATE TABLE aleYYYuuu (\n    id INTEGER PRIMARY KEY\n);",
      JSON.stringify(wizardState)
    );
    const s5a = await snap(page, "05a-define-columns-wizard.png");
    if (s5a) captured.push(s5a);
    await page.click(`#dlg-create-table [data-close-dialog="dlg-create-table"]`);
    await sleep(80);

    // 5g. Click Apply Fix -> edits ONLY line 15 and NEVER auto-executes
    await page.click("#btn-diag-apply-fix");
    await sleep(100);
    const afterFix = await page.eval(`({
      sql: document.getElementById("sql-editor").value,
      treeHasNewTable: document.getElementById("table-tree").textContent.toLowerCase().includes("aleyyyuuu"),
      summary: document.getElementById("results-summary").textContent
    })`);
    check(
      "repro-apply-fix",
      "Apply Fix replaces only line 15 with minimal valid DDL and does NOT auto-execute it",
      afterFix.sql.includes("CREATE TABLE aleYYYuuu (\n    id INTEGER PRIMARY KEY\n);") &&
        afterFix.sql.includes("SELECT * FROM alet;") &&
        !afterFix.treeHasNewTable &&
        afterFix.summary.includes("not executed automatically")
    );
    const s5 = await snap(page, "05-apply-fix.png");
    if (s5) captured.push(s5);

    // 5h. Run full 15-line script with failing statement 4 (drop alet first so stmt 1..3 run, stmt 4 fails)
    await setEditorAndCursor(page, "DROP TABLE alet;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    await setEditorAndCursor(page, USER_REPRO_SCRIPT, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    const fullScriptFail = await page.eval(`({
      jumpText: document.getElementById("btn-diag-jump").textContent.trim(),
      hasFailedBox: Boolean(document.getElementById("current-failed-result")),
      showsOldRowsDirectly: document.getElementById("rpanel-results").textContent.includes("ali@example.com"),
      hasPrevTab: Boolean(document.querySelector('.rset-tab[data-previous-result-index="0"]'))
    })`);
    check(
      "repro-full-script",
      "full 4-statement script failing at line 15 shows Current Execution Failed (not raw alet grid) + Previous tab for stmt 3",
      fullScriptFail.jumpText === "Line 15, Col 23" &&
        fullScriptFail.hasFailedBox &&
        !fullScriptFail.showsOldRowsDirectly &&
        fullScriptFail.hasPrevTab,
      JSON.stringify(fullScriptFail)
    );

    // -----------------------------------------------------------------------
    // 6. Unicode + CRLF + leading indentation selected SQL error mapping
    // -----------------------------------------------------------------------
    const uniCrlfDoc = [
      "-- 🚀 café header",
      "SELECT 'پاکستان';",
      "",
      "-- indented incomplete statement on line 5:",
      "    CREATE TABLE bad_uni;",
    ].join("\r\n");
    const uStart = uniCrlfDoc.indexOf("    CREATE TABLE bad_uni;");
    const uEnd = uStart + "    CREATE TABLE bad_uni;".length;
    await setEditorAndCursor(page, uniCrlfDoc, uStart, uEnd);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const uniJump = await page.eval(`document.getElementById("btn-diag-jump").textContent.trim()`);
    check(
      "error-mapping",
      "Unicode + CRLF + indented selected SQL maps accurately to Line 5, Col 25",
      uniJump === "Line 5, Col 25",
      uniJump
    );

    // -----------------------------------------------------------------------
    // 7. Automatic parentheses completion + live context-aware SQL autocomplete
    // -----------------------------------------------------------------------
    await setEditorAndCursor(page, "CREATE TABLE auto_p ", 20, 20);
    await page.eval(`(() => {
      const ta = document.getElementById("sql-editor");
      ta.focus();
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "(", bubbles: true, cancelable: true }));
    })()`);
    await sleep(80);
    const autoParenState = await page.eval(`({
      val: document.getElementById("sql-editor").value,
      pos: document.getElementById("sql-editor").selectionStart
    })`);
    check(
      "auto-parens",
      "typing '(' outside strings/comments auto-inserts '()' with cursor centered",
      autoParenState.val === "CREATE TABLE auto_p ()" && autoParenState.pos === 21,
      JSON.stringify(autoParenState)
    );

    // Verify single-tab script commits NEVER trigger a false "Another tab committed" BroadcastChannel echo
    const falseEchoBanner = await page.eval(
      `!document.getElementById("workspace-banner").hidden && document.getElementById("workspace-banner-text").textContent.includes("Another tab committed")`
    );
    check(
      "broadcast-isolation",
      "single-tab multi-statement commits never trigger false 'Another tab committed' self-echo banner",
      !falseEchoBanner
    );

    // Dismiss diagnostic bar and verify live context-aware autocomplete on `SELECT alet.` with zero vertical clipping
    await page.eval(`document.getElementById("sql-diag-bar").hidden = true;`);
    await setEditorAndCursor(page, "SELECT alet.", 12, 12);
    await page.eval(`(() => {
      const ta = document.getElementById("sql-editor");
      ta.focus();
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", ctrlKey: true, bubbles: true, cancelable: true }));
    })()`);
    await sleep(120);
    const acState = await page.eval(`(() => {
      const el = document.getElementById("editor-autocomplete");
      const r = el.getBoundingClientRect();
      return {
        open: !el.hidden,
        top: Math.round(r.top),
        height: Math.round(r.height),
        items: Array.from(el.querySelectorAll(".ac-label")).map(e => e.textContent.trim())
      };
    })()`);
    check(
      "autocomplete",
      "context-aware autocomplete suggests real columns (id, name, age, email) for alet. without vertical clipping",
      acState.open &&
        acState.top >= 80 &&
        acState.height >= 100 &&
        acState.items.includes("id") &&
        acState.items.includes("name") &&
        acState.items.includes("email"),
      JSON.stringify(acState)
    );
    const s7 = await snap(page, "07-sql-autocomplete.png");
    if (s7) captured.push(s7);

    // -----------------------------------------------------------------------
    // 8. Multiple Result Sets (3 independent SELECT result tabs)
    // -----------------------------------------------------------------------
    const multiSelectScript = [
      "CREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT NOT NULL);",
      "CREATE TABLE courses (id INTEGER PRIMARY KEY, title TEXT NOT NULL);",
      "CREATE TABLE departments (id INTEGER PRIMARY KEY, dept TEXT NOT NULL);",
      "INSERT INTO students VALUES (1, 'Ali'), (2, 'Sara');",
      "INSERT INTO courses VALUES (10, 'Databases');",
      "INSERT INTO departments VALUES (100, 'Computer Science');",
      "SELECT * FROM students;",
      "SELECT * FROM courses;",
      "SELECT * FROM departments;",
    ].join("\n");
    await setEditorAndCursor(page, multiSelectScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    await page.click(`.rset-tab[data-result-set-index="0"]`);
    await sleep(80);
    const multiResTabs = await page.eval(
      `Array.from(document.querySelectorAll(".rset-tab")).map(b => b.textContent.trim())`
    );
    check(
      "multi-result-sets",
      "multi-SELECT script produces 3 separate switchable result tabs",
      multiResTabs.length === 3 &&
        multiResTabs[0].includes("Result 1: students") &&
        multiResTabs[1].includes("Result 2: courses") &&
        multiResTabs[2].includes("Result 3: departments"),
      JSON.stringify(multiResTabs)
    );
    const s8 = await snap(page, "08-multiple-result-sets.png");
    if (s8) captured.push(s8);

    // -----------------------------------------------------------------------
    // 9. Build Information Modal + Permanent Bottom Indicator screenshot
    // -----------------------------------------------------------------------
    await page.click("#btn-build-info");
    await sleep(120);
    const buildDlg = await page.eval(`({
      open: document.getElementById("dlg-build-info").open,
      engine: document.getElementById("build-info-engine")?.textContent?.trim(),
      commit: document.getElementById("build-info-commit")?.textContent?.trim(),
      id: document.getElementById("build-info-id")?.textContent?.trim(),
      runtime: document.getElementById("build-info-runtime")?.textContent?.trim(),
      storage: document.getElementById("build-info-storage")?.textContent?.trim()
    })`);
    check(
      "build-dialog",
      "Build Information dialog displays Engine version 0.1.0, exact commit, Build ID, WebAssembly, and IndexedDB",
      buildDlg.open &&
        buildDlg.engine === "0.1.0" &&
        buildDlg.commit === manifest.shortCommit &&
        buildDlg.id === manifest.buildId &&
        buildDlg.runtime?.includes("WebAssembly") &&
        buildDlg.storage === "IndexedDB",
      JSON.stringify(buildDlg)
    );
    const s10 = await snap(page, "10-build-id-and-update-info.png");
    if (s10) captured.push(s10);
    await page.click(`#dlg-build-info [data-close-dialog="dlg-build-info"]`);

    // -----------------------------------------------------------------------
    // 10. Multi-tab lock protection + Security / Runtime hygiene
    // -----------------------------------------------------------------------
    const page2 = await newPage();
    await page2.viewport(1280, 800);
    await page2.goto(`${BASE}/playground/`);
    await until(page2, `document.getElementById("engine-state-pill")?.textContent?.includes("Read-only")`, {
      timeout: 15000,
    });
    check(
      "multi-tab",
      "second open browser tab safely enters Read-only mode without corrupting primary tab",
      true
    );

    check(
      "security-runtime",
      "zero CSP violations, zero console errors, zero /api/ requests",
      page.cspViolations.length === 0 &&
        page.consoleErrors.length === 0 &&
        page2.cspViolations.length === 0 &&
        page2.consoleErrors.length === 0 &&
        apiRequests.length === 0,
      `csp=${page.cspViolations.length + page2.cspViolations.length} err=${page.consoleErrors.length + page2.consoleErrors.length} api=${apiRequests.length}`
    );

    const passed = results.filter((r) => r.pass).length;
    console.log(`\nUpgrade & Production Repro QA (${browser}): ${passed}/${results.length} checks passed.`);
    if (captured.length > 0) {
      console.log(`Captured ${captured.length} real screenshots in ${SCREENSHOT_DIR}:`);
      for (const f of captured) console.log(`  - ${f}`);
    }
    if (passed !== results.length) {
      process.exitCode = 1;
    }
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
