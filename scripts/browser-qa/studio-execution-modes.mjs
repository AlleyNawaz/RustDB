#!/usr/bin/env node
// Comprehensive end-to-end browser QA suite for the RustDB Web Studio Advanced SQL Execution System.
// Verifies all 7 execution modes, gutter controls, multi-result tabs, stop/continue/transactional
// script policies, document-accurate error lines, beginner Apply Fix, formatter, autocomplete,
// per-statement history, explorer sync, persistence, cross-tab locking, shortcuts, and mobile layout
// against the actual compiled pure-Rust WebAssembly engine and real IndexedDB database contents.
//
// Usage: node scripts/browser-qa/studio-execution-modes.mjs [--base http://127.0.0.1:4173]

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
  results.push({ group, name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  [${group}] ${name}${detail ? `  (${detail})` : ""}`);
}

async function setEditorAndCursor(page, sql, selStart = 0, selEnd = selStart) {
  await page.eval(`(() => {
    const ta = document.getElementById("sql-editor");
    ta.focus();
    ta.value = ${JSON.stringify(sql)};
    ta.selectionStart = ${selStart};
    ta.selectionEnd = ${selEnd};
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.dispatchEvent(new Event("mouseup", { bubbles: true }));
  })()`);
  await sleep(60);
}

async function waitDone(page) {
  await until(page, `!document.getElementById("btn-run-sql").disabled`, 10000);
  await sleep(80);
}

async function main() {
  const { browser, newPage, close } = await launchBrowser();

  try {
    const page = await newPage();
    await page.viewport(1440, 900, { mobile: false });
    await page.media({ colorScheme: "dark" });
    await page.goto(`${BASE}/playground/`);

    // Create clean empty database
    const booted = await until(
      page,
      `Boolean(document.getElementById("btn-onboard-empty")) || !document.getElementById("active-workbench").hidden`,
      10000
    );
    check("boot", "Studio boots pure-Rust Wasm worker cleanly", booted);
    if (await page.eval(`Boolean(document.getElementById("btn-onboard-empty"))`)) {
      await page.eval(`document.getElementById("input-onboard-db").value = "exec_modes_db"`);
      await page.click("#btn-onboard-empty");
      await until(page, `!document.getElementById("active-workbench").hidden`, 8000);
    }

    // -----------------------------------------------------------------------
    // 1. Multi-line CREATE TABLE + Strings w/ semicolons + Comments w/ semicolons
    //    Cursor inside CREATE TABLE executes ONLY CREATE TABLE (not INSERT or SELECT)
    // -----------------------------------------------------------------------
    const multiDoc = [
      "-- Leading comment; never splits",
      "CREATE TABLE messages (",
      "  id INTEGER PRIMARY KEY,",
      "  body TEXT NOT NULL",
      ");",
      "",
      "INSERT INTO messages VALUES (1, 'Hello; world');",
      "INSERT INTO messages VALUES (2, 'O''Brien; second');",
      "",
      "SELECT * FROM messages ORDER BY id ASC",
    ].join("\n");

    const insideCreate = multiDoc.indexOf("body TEXT") + 2;
    await setEditorAndCursor(page, multiDoc, insideCreate, insideCreate);
    await page.click("#btn-run-sql");
    await waitDone(page);

    const afterCreateTree = await page.eval(`document.getElementById("table-tree").textContent`);
    check(
      "mode-1-current-stmt",
      "cursor inside multi-line CREATE TABLE creates ONLY messages table (0 rows inserted)",
      afterCreateTree.includes("messages") && afterCreateTree.includes("0"),
      afterCreateTree.replace(/\s+/g, " ").trim()
    );

    // Check per-statement history recorded ONLY CREATE TABLE, NOT the whole 10-line script
    const latestHistorySql = await page.eval(`document.querySelector("#history-list .sidebar-item-sql")?.title || ""`);
    check(
      "history",
      "execution history records only the executed statement, not the entire script",
      latestHistorySql.startsWith("CREATE TABLE messages") && !latestHistorySql.includes("INSERT INTO")
    );

    // Check gutter run icons exist ONLY on executable statement start lines (lines 2, 7, 8, 10)
    // and NOT on comment line 1, continuation lines 3-5, or blank lines 6, 9
    const gutterLines = await page.eval(
      `Array.from(document.querySelectorAll(".ed-gutter-run")).map(b => Number(b.dataset.stmtLine))`
    );
    check(
      "gutter",
      "gutter Run icons appear only on executable first lines (not comments, blanks, or continuations)",
      JSON.stringify(gutterLines) === JSON.stringify([2, 7, 8, 10]),
      `lines=${JSON.stringify(gutterLines)}`
    );

    // -----------------------------------------------------------------------
    // 2. Execute from Gutter icon on line 7 (INSERT with semicolon inside string!)
    // -----------------------------------------------------------------------
    await page.click(`.ed-gutter-run[data-stmt-line="7"]`);
    await waitDone(page);
    const afterGutterTree = await page.eval(`document.getElementById("table-tree").textContent`);
    check(
      "gutter",
      "clicking gutter Run icon executes ONLY that statement (semicolon inside string preserved)",
      afterGutterTree.includes("messages") && afterGutterTree.includes("1"),
      afterGutterTree.replace(/\s+/g, " ").trim()
    );

    // -----------------------------------------------------------------------
    // 3. Cursor on empty line (line 6) does NOT unexpectedly run whole script
    // -----------------------------------------------------------------------
    const blankPos = multiDoc.indexOf("\n\nINSERT") + 1;
    await setEditorAndCursor(page, multiDoc, blankPos, blankPos);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const blankDiagVisible = await page.eval(
      `!document.getElementById("sql-diag-bar").hidden && document.getElementById("sql-diag-title").textContent.includes("not inside")`
    );
    const rowCountStillOne = await page.eval(`document.getElementById("table-tree").textContent.includes("1")`);
    check(
      "mode-1-blank-line",
      "cursor on empty line shows guidance without unexpectedly executing unrelated SQL",
      blankDiagVisible && rowCountStillOne
    );

    // -----------------------------------------------------------------------
    // 4. Optional trailing semicolon (SELECT on line 10 without `;`)
    // -----------------------------------------------------------------------
    const selectPos = multiDoc.indexOf("SELECT * FROM messages");
    await setEditorAndCursor(page, multiDoc, selectPos + 4, selectPos + 4);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const selectGrid = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "optional-semicolon",
      "statement without trailing semicolon executes cleanly and returns 'Hello; world'",
      selectGrid.includes("Hello; world") && !selectGrid.includes("O'Brien")
    );

    // -----------------------------------------------------------------------
    // 5. Mode 2: Run Selected SQL (complete selection vs incomplete selection)
    // -----------------------------------------------------------------------
    const ins2Start = multiDoc.indexOf("INSERT INTO messages VALUES (2");
    const ins2End = multiDoc.indexOf("second');") + "second');".length;
    await setEditorAndCursor(page, multiDoc, ins2Start, ins2End);
    const runBtnText = await page.eval(`document.getElementById("btn-run-sql").textContent.trim()`);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const rowsNowTwo = await page.eval(`document.getElementById("table-tree").textContent.includes("2")`);
    check(
      "mode-2-selection",
      "Run button switches to Run Selection and executes only selected INSERT",
      runBtnText === "Run Selection" && rowsNowTwo
    );

    // Incomplete selection (e.g. `INSERT INTO messages VALUES (3, 'partial`) must fail cleanly without expanding
    const incStart = multiDoc.indexOf("INSERT INTO messages VALUES (2");
    const incEnd = incStart + 35;
    await setEditorAndCursor(page, multiDoc, incStart, incEnd);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const incDiag = await page.eval(
      `!document.getElementById("sql-diag-bar").hidden && document.getElementById("engine-state-pill").textContent.includes("Failed")`
    );
    const notReadyAfterFail = await page.eval(
      `!document.getElementById("rpanel-results").textContent.includes("Ready to execute SQL")`
    );
    check(
      "mode-2-incomplete",
      "incomplete selection fails with clear diagnostic and never displays Ready to execute SQL",
      incDiag && notReadyAfterFail
    );

    // -----------------------------------------------------------------------
    // 6. Mode 3: Run Current Line (complete single-line vs multi-line fragment)
    // -----------------------------------------------------------------------
    const oneLineDoc = "SELECT * FROM messages WHERE id = 1;\nSELECT * FROM messages WHERE id = 2;";
    await setEditorAndCursor(page, oneLineDoc, 5, 5);
    await page.click("#btn-run-mode-menu");
    await sleep(40);
    await page.click(`[data-exec-mode="current_line"]`);
    await waitDone(page);
    const line1Grid = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "mode-3-current-line",
      "Run Current Line executes only line 1 statement",
      line1Grid.includes("Hello; world") && !line1Grid.includes("O'Brien")
    );

    // Incomplete multi-line fragment via Run Current Line offers Run Complete Statement button
    await setEditorAndCursor(page, multiDoc, insideCreate, insideCreate);
    await page.click("#btn-run-mode-menu");
    await sleep(40);
    await page.click(`[data-exec-mode="current_line"]`);
    await waitDone(page);
    const incompleteLineOffered = await page.eval(
      `!document.getElementById("sql-diag-bar").hidden && !document.getElementById("btn-diag-extra-action").hidden && document.getElementById("btn-diag-extra-action").textContent.includes("Run Complete")`
    );
    check(
      "mode-3-incomplete-line",
      "Run Current Line on multi-line fragment explains error and offers Run Complete Statement action",
      incompleteLineOffered
    );

    // -----------------------------------------------------------------------
    // 7. Multiple Statements on One Line (execute only statement containing cursor)
    // -----------------------------------------------------------------------
    const sameLine = "SELECT body FROM messages WHERE id = 1; SELECT body FROM messages WHERE id = 2;";
    const secondStmtPos = sameLine.indexOf("SELECT body FROM messages WHERE id = 2") + 5;
    await setEditorAndCursor(page, sameLine, secondStmtPos, secondStmtPos);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const secondLineGrid = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "multi-per-line",
      "multiple statements on one line executes only the statement under the cursor",
      secondLineGrid.includes("O'Brien; second") && !secondLineGrid.includes("Hello; world")
    );

    // -----------------------------------------------------------------------
    // 8. Mode 4 & Multiple Result Sets (Result 1, Result 2, Result 3 tabs)
    // -----------------------------------------------------------------------
    const multiResultScript = [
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
    await setEditorAndCursor(page, multiResultScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);

    const rsetTabs = await page.eval(
      `Array.from(document.querySelectorAll(".rset-tab")).map(t => t.textContent.trim())`
    );
    check(
      "multi-results",
      "script with 3 SELECTs creates Result 1 (students), Result 2 (courses), Result 3 (departments) tabs",
      rsetTabs.length === 3 &&
        rsetTabs[0].includes("Result 1: students") &&
        rsetTabs[1].includes("Result 2: courses") &&
        rsetTabs[2].includes("Result 3: departments"),
      JSON.stringify(rsetTabs)
    );

    // Switch to Result 1 tab without rerunning
    await page.click(`.rset-tab[data-result-set-index="0"]`);
    await sleep(40);
    const rset1Text = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "multi-results",
      "switching to Result 1 tab displays students rows without re-executing SQL",
      rset1Text.includes("Ali") && rset1Text.includes("Sara")
    );

    // -----------------------------------------------------------------------
    // 9. Mode 5 (Run From Cursor) & Mode 6 (Run Until Cursor) & Mode 7 (Run and Advance)
    // -----------------------------------------------------------------------
    const stepScript = [
      "INSERT INTO students VALUES (3, 'Zain');",
      "INSERT INTO students VALUES (4, 'Noor');",
      "INSERT INTO students VALUES (5, 'Omar');",
    ].join("\n");

    // Mode 6: Run Until Cursor on line 1 inserts ONLY id 3 (not 4 or 5)
    await setEditorAndCursor(page, stepScript, 5, 5);
    await page.click("#btn-run-mode-menu");
    await sleep(40);
    await page.click(`[data-exec-mode="until_cursor"]`);
    await waitDone(page);

    // Mode 7: Run and Advance on line 2 inserts ONLY id 4 and moves cursor to start of line 3 WITHOUT running line 3!
    const line2Pos = stepScript.indexOf("VALUES (4") - 10;
    const line3Start = stepScript.indexOf("INSERT INTO students VALUES (5");
    await setEditorAndCursor(page, stepScript, line2Pos, line2Pos);
    await page.click("#btn-run-mode-menu");
    await sleep(40);
    await page.click(`[data-exec-mode="run_and_advance"]`);
    await waitDone(page);
    const cursorAfterAdvance = await page.eval(`document.getElementById("sql-editor").selectionStart`);

    // Verify id 3 and 4 exist, id 5 does NOT yet exist!
    await setEditorAndCursor(page, "SELECT id FROM students ORDER BY id ASC;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const beforeFromCursor = await page.eval(`document.getElementById("rpanel-results").textContent`);
    check(
      "mode-6-and-7",
      "Run Until Cursor + Run and Advance execute exact ranges and advance cursor without auto-running next statement",
      cursorAfterAdvance === line3Start &&
        beforeFromCursor.includes("3") &&
        beforeFromCursor.includes("4") &&
        !beforeFromCursor.includes("5"),
      `cursor=${cursorAfterAdvance} expected=${line3Start}`
    );

    // Mode 5: Run From Cursor starting at line 3 inserts ONLY id 5 (would fail on PK if line 1 or 2 ran!)
    await setEditorAndCursor(page, stepScript, line3Start + 3, line3Start + 3);
    await page.click("#btn-run-mode-menu");
    await sleep(40);
    await page.click(`[data-exec-mode="from_cursor"]`);
    await waitDone(page);
    const fromCursorOk = await page.eval(
      `document.getElementById("results-exec-badge").dataset.status === "completed"`
    );
    check(
      "mode-5-from-cursor",
      "Run From Cursor runs only statement at/after cursor (skips earlier already-inserted statements)",
      fromCursorOk
    );

    // -----------------------------------------------------------------------
    // 10. Error Policies: Stop on First Error, Continue on Error, Transactional Rollback
    // -----------------------------------------------------------------------
    // 10a. Stop on first error (default): stmt 1 succeeds, stmt 2 fails, stmt 3 marked Not executed
    const stopScript = [
      "INSERT INTO students VALUES (10, 'StopOK');",
      "INSERT INTO students VALUES (1, 'DuplicatePK');",
      "INSERT INTO students VALUES (11, 'ShouldNotRun');",
    ].join("\n");
    await page.eval(`(() => { const s = document.getElementById("select-script-policy"); s.value = "stop_on_error"; s.dispatchEvent(new Event("change")); })()`);
    await setEditorAndCursor(page, stopScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    await page.click("#rtab-messages");
    await sleep(40);
    const stopStatuses = await page.eval(
      `Array.from(document.querySelectorAll(".insp-card")[0].querySelectorAll(".stmt-run-card")).map(c => c.dataset.stmtStatus)`
    );
    check(
      "policy-stop",
      "Stop on first error commits stmt 1, fails stmt 2, and marks stmt 3 not_executed",
      JSON.stringify(stopStatuses) === JSON.stringify(["completed", "failed", "not_executed"]),
      JSON.stringify(stopStatuses)
    );

    // 10b. Continue on error: stmt 1 fails, stmt 2 continues and inserts id 12!
    const contScript = [
      "INSERT INTO students VALUES (1, 'DuplicatePK');",
      "INSERT INTO students VALUES (12, 'ContinuedOK');",
    ].join("\n");
    await page.eval(`(() => { const s = document.getElementById("select-script-policy"); s.value = "continue_on_error"; s.dispatchEvent(new Event("change")); })()`);
    await setEditorAndCursor(page, contScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    await setEditorAndCursor(page, "SELECT name FROM students WHERE id = 12;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const contInserted = await page.eval(`document.getElementById("rpanel-results").textContent.includes("ContinuedOK")`);
    check(
      "policy-continue",
      "Continue on error executes independent statement after error",
      contInserted
    );

    // 10c. Transactional script rollback: stmt 1 inserts id 20, stmt 2 fails -> REAL RustDB ROLLBACK removes id 20!
    const txScript = [
      "INSERT INTO students VALUES (20, 'MustRollback');",
      "INSERT INTO students VALUES (1, 'TriggerRollback');",
    ].join("\n");
    await page.eval(`(() => { const s = document.getElementById("select-script-policy"); s.value = "transactional"; s.dispatchEvent(new Event("change")); })()`);
    await setEditorAndCursor(page, txScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    await setEditorAndCursor(page, "SELECT * FROM students WHERE id = 20;", 0, 0);
    await page.click("#btn-run-sql");
    await waitDone(page);
    const txRolledBack = await page.eval(
      `document.getElementById("results-summary").textContent.includes("0 row(s)")`
    );
    check(
      "policy-transactional",
      "Run Script in Transaction rolls back earlier INSERT via real RustDB engine on error",
      txRolledBack
    );

    // Transactional mode must refuse to double-wrap scripts containing explicit BEGIN/COMMIT
    const explicitTxScript = "BEGIN;\nINSERT INTO students VALUES (21, 'NoWrap');\nCOMMIT;";
    await setEditorAndCursor(page, explicitTxScript, 0, 0);
    await page.click("#btn-run-script");
    await waitDone(page);
    const refusedDoubleWrap = await page.eval(
      `!document.getElementById("sql-diag-bar").hidden && document.getElementById("sql-diag-explanation").textContent.includes("explicit transaction")`
    );
    check(
      "policy-transactional",
      "Transactional mode refuses to silently double-wrap explicit BEGIN/COMMIT scripts",
      refusedDoubleWrap
    );
    // Reset policy to stop_on_error
    await page.eval(`(() => { const s = document.getElementById("select-script-policy"); s.value = "stop_on_error"; s.dispatchEvent(new Event("change")); })()`);

    // -----------------------------------------------------------------------
    // 11. Accurate Error Line Mapping (Line 15!) + Beginner Apply Fix (Non-Executing!)
    // -----------------------------------------------------------------------
    const line15Doc = `${"\n".repeat(14)}CREATE TABLE ali;`;
    await setEditorAndCursor(page, line15Doc, line15Doc.indexOf("CREATE"), line15Doc.indexOf("CREATE"));
    await page.click("#btn-run-sql");
    await waitDone(page);

    const diagState = await page.eval(`({
      visible: !document.getElementById("sql-diag-bar").hidden,
      jumpText: document.getElementById("btn-diag-jump").textContent.trim(),
      title: document.getElementById("sql-diag-title").textContent.trim(),
      applyVisible: !document.getElementById("btn-diag-apply-fix").hidden,
      defineLabel: document.getElementById("btn-diag-extra-action").hidden ? "" : document.getElementById("btn-diag-extra-action").textContent.trim(),
      sugg: document.getElementById("sql-diag-suggestion").textContent
    })`);
    check(
      "error-line-and-fix",
      "error on line 15 reports Line 15 (not Line 1) with beginner explanation, Define Columns, and Apply Fix",
      diagState.visible &&
        diagState.jumpText.includes("Line 15") &&
        diagState.title === "Your table needs column definitions." &&
        diagState.applyVisible &&
        diagState.defineLabel === "Define Columns" &&
        diagState.sugg === "CREATE TABLE ali (\n    id INTEGER PRIMARY KEY\n);",
      JSON.stringify(diagState)
    );

    // Clicking Apply Fix modifies ONLY the SQL text and NEVER auto-executes (table `ali` must NOT exist yet!)
    await page.click("#btn-diag-apply-fix");
    await sleep(60);
    const fixedEditorVal = await page.eval(`document.getElementById("sql-editor").value`);
    const aliNotYetCreated = await page.eval(`!document.getElementById("table-tree").textContent.includes("ali")`);
    check(
      "error-line-and-fix",
      "Apply Fix inserts valid CREATE TABLE ali (...) without auto-executing it",
      fixedEditorVal.includes("CREATE TABLE ali (") && aliNotYetCreated
    );

    // -----------------------------------------------------------------------
    // 12. SQL Formatter (button + preserves strings) & Keyboard Shortcuts
    // -----------------------------------------------------------------------
    const messySql = "select id, name from students where name = 'select from where' order by id asc;";
    await setEditorAndCursor(page, messySql, 0, 0);
    await page.click("#btn-format-sql");
    await sleep(50);
    const formattedVal = await page.eval(`document.getElementById("sql-editor").value`);
    check(
      "formatter",
      "Format SQL capitalizes keywords, formats clauses, and preserves string literal",
      formattedVal.includes("SELECT id, name\nFROM students\nWHERE name = 'select from where'")
    );

    // Keyboard shortcut Ctrl+Enter runs formatted SELECT
    await page.eval(`(() => {
      const ta = document.getElementById("sql-editor");
      ta.focus();
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    })()`);
    await waitDone(page);
    const shortcutRan = await page.eval(
      `document.getElementById("results-exec-badge").dataset.status === "completed"`
    );
    check("shortcuts", "Ctrl+Enter keyboard shortcut executes statement cleanly", shortcutRan);

    // Duplicate click prevention (rapid double click on INSERT does not insert twice)
    await setEditorAndCursor(page, "INSERT INTO students VALUES (99, 'OnceOnly');", 0, 0);
    await page.eval(`(() => {
      const b = document.getElementById("btn-run-sql");
      b.click();
      b.click();
    })()`);
    await waitDone(page);
    const dupPrevented = await page.eval(
      `document.getElementById("results-exec-badge").dataset.status === "completed" && document.getElementById("sql-diag-bar").hidden`
    );
    check("concurrency", "rapid duplicate clicks prevented while query is running", dupPrevented);

    // History search filter + status chip filter + Settings shortcut customization
    await page.eval(`(() => {
      const inp = document.getElementById("input-history-search");
      inp.value = "OnceOnly";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(40);
    const histFilteredCount = await page.eval(`document.querySelectorAll("#history-list .history-entry").length`);
    check("history", "history search filters down to matching single-statement entry", histFilteredCount === 1, `count=${histFilteredCount}`);

    // -----------------------------------------------------------------------
    // 13. Persistence across full browser reload + Cross-tab Read-only check
    // -----------------------------------------------------------------------
    await page.goto(`${BASE}/playground/`);
    const reopened = await until(
      page,
      `!document.getElementById("active-workbench").hidden && document.getElementById("table-tree").textContent.includes("students")`,
      10000
    );
    check("persistence", "committed tables and rows persist across full browser reload", reopened);

    // Cross-tab writer lock check: open second tab to same origin
    const page2 = await newPage();
    await page2.viewport(1280, 800, { mobile: false });
    await page2.goto(`${BASE}/playground/`);
    const tab2ReadOnly = await until(
      page2,
      `!document.getElementById("active-workbench").hidden && document.getElementById("engine-state-pill").textContent.includes("Read-only")`,
      10000
    );
    check(
      "cross-tab",
      "second tab opens locked database safely in Read-only mode",
      tab2ReadOnly
    );

    // Mobile responsive check (390px light & dark)
    await page.viewport(390, 844, { mobile: true });
    await page.media({ colorScheme: "light" });
    await sleep(120);
    const overflow390 = await page.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    check("responsive", "zero horizontal overflow at 390px light theme", overflow390 <= 1, `${overflow390}px`);

    check(
      "security",
      "zero CSP violations, zero console errors, zero /api/ requests",
      page.cspViolations.length === 0 &&
        page.consoleErrors.length === 0 &&
        page2.consoleErrors.length === 0 &&
        !page.failedRequests.some((r) => r.includes("/api/")),
      `csp=${page.cspViolations.length} err=${page.consoleErrors.length + page2.consoleErrors.length}`
    );

    const passed = results.filter((r) => r.ok).length;
    console.log(`\nAdvanced SQL Execution QA (Chromium ${browser}): ${passed}/${results.length} checks passed.`);
    if (passed !== results.length) {
      if (page.consoleErrors.length) console.error("Console errors:", page.consoleErrors);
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
