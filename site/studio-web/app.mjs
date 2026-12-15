// RustDB Web Studio Application Controller (Browser-first SQL IDE)
//
// Invariants:
// - Zero dependency on any local native HTTP server.
// - All SQL execution and storage commits run inside the dedicated WebAssembly worker.
// - Never uses innerHTML for untrusted SQL, cell values, identifiers, filenames, or error text.
// - Preserves lossless 64-bit integer precision via string WireValues.

import { BrowserEngineClient } from "./client.mjs";
import { buildFriendlyDiagnostic } from "./diagnostics.mjs";
import { DEFAULT_SHORTCUTS, SqlCodeEditor, formatShortcutLabel, matchesShortcut } from "./editor.mjs";
import { formatSql } from "./formatter.mjs";
import {
  EXECUTION_STATUS,
  STARTUP_STATES,
  formatBytes,
  formatWireLiteral,
  isValidIdentifier,
  parseCsv,
  sanitizeIdentifier,
  serializeRowsToCsv,
  serializeRowsToTypedJson,
  serializeTableToSql,
  sqlQuoteText,
  utf8SpanToLocation,
  wireValueToPlainText,
} from "./protocol.mjs";
import {
  EXECUTION_MODES,
  SCRIPT_ERROR_POLICIES,
  detectSqlStatements,
  resolveExecutionTarget,
} from "./sql-statements.mjs";

const THEME_KEY = "rustdb_site_theme";
const PREFS_KEY = "rustdb_studio_prefs_v2";
const TABS_KEY = "rustdb_studio_tabs_v2";
const SAVED_KEY = "rustdb_studio_saved_v2";
const HISTORY_KEY = "rustdb_studio_history_v2";
const PAGE_SIZE = 50;

const VERIFIED_SAMPLES = [
  {
    label: "CREATE TABLE notes",
    cap: "sql.create_table",
    sql: "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN NOT NULL);",
  },
  {
    label: "INSERT a note row",
    cap: "sql.insert_single",
    sql: "INSERT INTO notes VALUES (1, 'First browser database note', false);",
  },
  {
    label: "SELECT with WHERE + ORDER BY + LIMIT",
    cap: "sql.select",
    sql: "SELECT id, title, done FROM notes WHERE done = false ORDER BY id DESC LIMIT 10;",
  },
  {
    label: "EXPLAIN primary-key hash lookup",
    cap: "sql.explain",
    sql: "EXPLAIN SELECT id, title FROM notes WHERE id = 1;",
  },
  {
    label: "UPDATE row by primary key",
    cap: "sql.update_where",
    sql: "UPDATE notes SET done = true WHERE id = 1;",
  },
  {
    label: "DELETE row by primary key",
    cap: "sql.delete_where",
    sql: "DELETE FROM notes WHERE id = 1;",
  },
  {
    label: "INNER JOIN notes with tags",
    cap: "sql.joins",
    sql: "SELECT n.id, n.title, t.priority FROM notes AS n INNER JOIN tags AS t ON n.category = t.label ORDER BY t.priority ASC;",
  },
  {
    label: "LEFT JOIN + GROUP BY + COUNT",
    cap: "sql.aggregates",
    sql: "SELECT category, COUNT(*) AS item_count FROM notes GROUP BY category HAVING COUNT(*) >= 1 ORDER BY item_count DESC;",
  },
  {
    label: "LIKE, IN, and BETWEEN filters",
    cap: "sql.predicates_extended",
    sql: "SELECT id, title, category FROM notes WHERE title LIKE '%table%' OR id BETWEEN 2 AND 3;",
  },
  {
    label: "BEGIN / SAVEPOINT / ROLLBACK transaction",
    cap: "sql.transactions",
    sql: "BEGIN;\nINSERT INTO notes VALUES (999, 'Rolled back row', 'test', false);\nROLLBACK;",
  },
  {
    label: "CREATE INDEX + EXPLAIN index scan",
    cap: "sql.secondary_indexes",
    sql: "CREATE INDEX IF NOT EXISTS idx_notes_category ON notes (category);\nEXPLAIN SELECT id, title FROM notes WHERE category = 'quickstart';",
  },
  {
    label: "KV SET & KV GET (with TTL)",
    cap: "kv.core",
    sql: "KV SET 'session_demo' 'hello_rustdb' EX 300;\nKV GET 'session_demo';",
  },
];

const $ = (id) => document.getElementById(id);

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

function downloadBlob(filename, data, mime = "application/octet-stream") {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.className = "sr-only";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.className = "sr-only";
  ta.setAttribute("readonly", "");
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("Clipboard permission denied");
}

function diagnosticHintForError(err) {
  const msg = String(err.message || "");
  if (err.code === "parse_error" && /CREATE TABLE/i.test(msg)) {
    return "Example: CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT NOT NULL);";
  }
  if (err.code === "primary_key_violation") {
    return "Use a distinct PRIMARY KEY value, or run SELECT to inspect existing primary keys first.";
  }
  if (err.code === "not_null_violation") {
    return "Provide a non-NULL value for every NOT NULL column.";
  }
  if (err.code === "type_mismatch") {
    return "Check literal types: INTEGER (42), TEXT ('hello'), BOOLEAN (true/false), or NULL.";
  }
  if (err.code === "table_not_found") {
    return "Check the Tables explorer on the left or create the table first with CREATE TABLE.";
  }
  if (err.code === "unsupported_syntax") {
    return "This syntax is not yet implemented in this RustDB build. Open Inspector > Limits or /docs/compatibility/ to view verified syntax.";
  }
  if (err.code === "multiple_statements") {
    return "Select a single statement before clicking Run, or click Run Script to run all statements atomically.";
  }
  return "";
}

/* ==========================================================================
   APPLICATION STATE
   ========================================================================== */
const loadedPrefs = loadJson(PREFS_KEY, {});
const state = {
  client: null,
  editor: null,
  manifest: null,
  bridgeInfo: null,
  databases: [],
  workspace: null, // { database, readOnly, lockMechanism, storageMode, adapterName, status, tables }
  selectedTable: null,
  expandedTables: new Set(),
  tabs: loadJson(TABS_KEY, [{ id: "tab_1", title: "Query 1", sql: "", dirty: false }]),
  activeTabId: null,
  savedQueries: loadJson(SAVED_KEY, []),
  history: loadJson(HISTORY_KEY, []),
  historySearch: "",
  historyFilter: "all", // "all" | "ok" | "err"
  prefs: {
    fontSize: 14,
    historyEnabled: true,
    csvSafe: true,
    scriptErrorPolicy: SCRIPT_ERROR_POLICIES.STOP_ON_ERROR,
    ...loadedPrefs,
    shortcuts: { ...DEFAULT_SHORTCUTS, ...(loadedPrefs.shortcuts || {}) },
  },
  running: false,
  runReqSeq: 0,
  execStatus: EXECUTION_STATUS.READY,
  lastDiagnostic: null,
  resultSets: [], // [{ label, statementNumber, sql, result, tableSchema, engineMs, storageMs, mutated, sortCol, sortDir, page }]
  previousResultSets: [], // Previous successful SELECT results preserved separately when a newer run fails
  viewingPreviousResults: false,
  activePreviousResultIndex: 0,
  activeResultSetIndex: 0,
  lastResult: null,
  lastPlan: null,
  lastMessages: [],
  lastInspect: null,
  activeResultTab: "results",
  activeInspectorTab: "schema",
  inspectorOpen: false,
  pendingRdbImport: null,
  pendingCsvImport: null,
  confirmContext: null,
  rowEditorContext: null,
  wizardReplaceRange: null,
  wizardColumns: [
    { name: "id", type: "INTEGER", primaryKey: true, notNull: true, unique: false, defaultValue: "", checkExpr: "" },
    { name: "title", type: "TEXT", primaryKey: false, notNull: true, unique: false, defaultValue: "", checkExpr: "" },
  ],
};

if (!Array.isArray(state.tabs) || state.tabs.length === 0) {
  state.tabs = [{ id: "tab_1", title: "Query 1", sql: "", dirty: false }];
}
state.activeTabId = state.tabs[0].id;

function getActiveTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];
}

function persistTabs() {
  saveJson(TABS_KEY, state.tabs.slice(0, 12));
}

function persistPrefs() {
  saveJson(PREFS_KEY, state.prefs);
}

/* ==========================================================================
   THEME & SETTINGS
   ========================================================================== */
function syncThemeButton() {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const btn = $("btn-theme-toggle");
  btn.textContent = dark ? "Dark" : "Light";
  btn.setAttribute("aria-pressed", String(dark));
  btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
}

function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* ignore */
  }
  syncThemeButton();
}

function applyEditorFontSize(size) {
  const clamped = Math.max(12, Math.min(22, Number(size) || 14));
  state.prefs.fontSize = clamped;
  document.documentElement.style.setProperty("--editor-font-size", `${clamped}px`);
  document.documentElement.style.setProperty("--editor-line-height", `${Math.round(clamped * 1.5)}px`);
  $("range-editor-font").value = String(clamped);
  $("label-editor-font").textContent = `${clamped}px`;
  persistPrefs();
}

/* ==========================================================================
   STATUS PILL, BANNER & STATUS BAR
   ========================================================================== */
function setStatePill(label, tone = "busy") {
  const pill = $("engine-state-pill");
  pill.textContent = label;
  pill.dataset.tone = tone;
}

function showWorkspaceBanner(text, tone = "warn", actions = []) {
  const banner = $("workspace-banner");
  const textEl = $("workspace-banner-text");
  const actEl = $("workspace-banner-actions");
  banner.className = `ws-banner ws-banner-${tone}`;
  textEl.textContent = text;
  actEl.textContent = "";
  for (const act of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ws-btn ws-btn-sm${act.primary ? " ws-btn-primary" : ""}`;
    btn.textContent = act.label;
    btn.addEventListener("click", act.onClick);
    actEl.appendChild(btn);
  }
  banner.hidden = false;
}

function hideWorkspaceBanner() {
  $("workspace-banner").hidden = true;
}

function setExecStatus(status, label = null) {
  state.execStatus = status;
  const badge = $("results-exec-badge");
  const LABELS = {
    [EXECUTION_STATUS.READY]: "Ready",
    [EXECUTION_STATUS.VALIDATING]: "Validating",
    [EXECUTION_STATUS.RUNNING]: "Running",
    [EXECUTION_STATUS.SAVING]: "Saving",
    [EXECUTION_STATUS.COMPLETED]: "Completed",
    [EXECUTION_STATUS.FAILED]: "Failed",
    [EXECUTION_STATUS.CANCELLED]: "Cancelled",
    [EXECUTION_STATUS.NOT_EXECUTED]: "Not executed",
    [EXECUTION_STATUS.TRANSACTION_PENDING]: "Transaction pending",
  };
  if (badge) {
    badge.dataset.status = status;
    badge.textContent = label || LABELS[status] || status;
  }
}

function updateChromeFromWorkspace() {
  const ws = state.workspace;
  const hasDb = Boolean(ws && ws.database);

  $("btn-db-picker").disabled = !state.bridgeInfo;
  $("btn-new-table").disabled = !hasDb || ws.readOnly;
  $("btn-sidebar-new-table").disabled = !hasDb || ws.readOnly;
  $("btn-refresh-catalog").disabled = !hasDb;
  $("btn-import-export").disabled = !state.bridgeInfo;
  if ($("btn-status-backup")) $("btn-status-backup").disabled = !hasDb;
  if ($("btn-dlg-backup-db")) $("btn-dlg-backup-db").disabled = !hasDb;
  if ($("build-info-storage")) {
    $("build-info-storage").textContent =
      ws?.storageMode === "temporary-memory" ? "Temporary Memory (unsaved on reload)" : "IndexedDB";
  }

  if (!hasDb) {
    $("active-db-label").textContent = "No database";
    $("status-generation").textContent = "gen -";
    $("status-save-state").textContent = "No active DB";
    return;
  }

  const db = ws.database;
  $("active-db-label").textContent = db.name;
  $("status-storage-mode").textContent =
    ws.storageMode === "temporary-memory"
      ? "Storage: Temporary Memory (unsaved on reload)"
      : "Storage: IndexedDB";
  $("status-generation").textContent = `gen ${db.generation} · ${formatBytes(db.sizeBytes)}`;
  const inTx = Boolean(ws.status?.in_transaction);
  $("status-save-state").textContent = ws.readOnly
    ? "Read-only"
    : inTx
      ? `Transaction pending (uncommitted${ws.status?.savepoint_depth ? ` · ${ws.status.savepoint_depth} sp` : ""})`
      : state.execStatus === EXECUTION_STATUS.FAILED
        ? "Last run failed"
        : state.execStatus === EXECUTION_STATUS.CANCELLED
          ? "Cancelled"
          : ws.storageMode === "temporary-memory"
            ? "Memory only"
            : "Saved";

  if (ws.storageMode === "temporary-memory") {
    setStatePill("Temporary", "warn");
    showWorkspaceBanner(
      "Temporary memory mode active: data will not survive a page reload. Export a .rdb backup to save your work.",
      "warn",
      [{ label: "Export .rdb", primary: true, onClick: () => exportActiveRdb() }]
    );
  } else if (ws.readOnly) {
    setStatePill("Read-only", "warn");
    showWorkspaceBanner(
      `Read-only mode: another browser tab holds the writer lock for "${db.name}". Reads work normally; close the other tab or take control to write.`,
      "warn",
      [
        { label: "Refresh Latest", onClick: () => reloadActiveDb() },
        { label: "Take Write Control", primary: true, onClick: () => takeWriteControl() },
      ]
    );
  } else if (inTx) {
    setStatePill("In Transaction (pending)", "warn");
    setExecStatus(EXECUTION_STATUS.TRANSACTION_PENDING, "Transaction pending");
  } else if (state.execStatus === EXECUTION_STATUS.FAILED) {
    setStatePill("Failed", "error");
  } else if (state.execStatus === EXECUTION_STATUS.CANCELLED) {
    setStatePill("Cancelled", "warn");
  } else {
    setStatePill("Ready", "ready");
    if (state.client?.helloPayload?.mimeWarning) {
      showWorkspaceBanner(state.client.helloPayload.mimeWarning, "info");
    } else {
      hideWorkspaceBanner();
    }
  }
}

/* ==========================================================================
   ONBOARDING, ERROR & RECOVERY STAGES
   ========================================================================== */
function showOnboardingView({ title, lead, renderBody }) {
  $("active-workbench").hidden = true;
  $("onboarding-stage").hidden = false;
  $("onboarding-title").textContent = title;
  $("onboarding-lead").textContent = lead;
  const body = $("onboarding-body");
  body.textContent = "";
  renderBody(body);
}

function showActiveWorkbenchView() {
  $("onboarding-stage").hidden = true;
  $("active-workbench").hidden = false;
}

function renderZeroInstallOnboarding() {
  setStatePill("Choose DB", "ready");
  $("status-storage-mode").textContent = state.client.isTemporaryMode
    ? "Storage: Temporary Memory"
    : "Storage: IndexedDB ready";
  showOnboardingView({
    title: "Create your first browser database",
    lead: "RustDB is running inside this browser tab via WebAssembly. No installer, local server, Docker container, or account is required.",
    renderBody(container) {
      const grid = document.createElement("div");
      grid.className = "onboarding-grid";

      // Option 1: Empty database (1 click)
      const emptyCard = document.createElement("div");
      emptyCard.className = "onboarding-option";
      const h2a = document.createElement("h2");
      h2a.textContent = "Start with an empty database";
      const pa = document.createElement("p");
      pa.textContent =
        "Create a clean local database with zero sample tables. Ideal for writing CREATE TABLE statements from scratch or importing CSV/.rdb files.";
      const form = document.createElement("form");
      form.className = "onboarding-form-row";
      const input = document.createElement("input");
      input.id = "input-onboard-db";
      input.className = "ws-input";
      input.type = "text";
      input.value = "sandbox";
      input.maxLength = 80;
      input.setAttribute("aria-label", "New empty database name");
      const btnA = document.createElement("button");
      btnA.type = "submit";
      btnA.className = "ws-btn ws-btn-primary";
      btnA.id = "btn-onboard-empty";
      btnA.textContent = "Create Empty DB";
      form.append(input, btnA);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        btnA.disabled = true;
        try {
          const name = input.value.trim() || "sandbox";
          const res = await state.client.createDatabase({ name, template: "empty" });
          await activateWorkspace(res, {
            initialSql:
              "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN NOT NULL);\n",
          });
        } catch (err) {
          btnA.disabled = false;
          showWorkspaceBanner(err.message, "error");
        }
      });
      emptyCard.append(h2a, pa, form);

      // Option 2: Starter sample database
      const sampleCard = document.createElement("div");
      sampleCard.className = "onboarding-option";
      const h2b = document.createElement("h2");
      h2b.textContent = "Start with sample data";
      const pb = document.createElement("p");
      pb.textContent =
        "Create an isolated synthetic sample database (notes and tags tables) so you can run SELECT, EXPLAIN, and edits immediately.";
      const rowB = document.createElement("div");
      rowB.className = "toolbar-group";
      const btnB = document.createElement("button");
      btnB.type = "button";
      btnB.className = "ws-btn";
      btnB.id = "btn-onboard-sample";
      btnB.textContent = "Create Sample DB";
      btnB.addEventListener("click", async () => {
        btnB.disabled = true;
        try {
          const res = await state.client.createDatabase({
            name: "starter_sample",
            template: "starter",
          });
          await activateWorkspace(res, {
            initialSql: "SELECT id, title, category, done FROM notes ORDER BY id ASC;",
          });
          await executeEditorSql({ mode: "single" });
        } catch (err) {
          btnB.disabled = false;
          showWorkspaceBanner(err.message, "error");
        }
      });
      const btnImport = document.createElement("button");
      btnImport.type = "button";
      btnImport.className = "ws-btn";
      btnImport.textContent = "Import .rdb File";
      btnImport.addEventListener("click", () => openDialog("dlg-io"));
      rowB.append(btnB, btnImport);
      sampleCard.append(h2b, pb, rowB);

      grid.append(emptyCard, sampleCard);
      container.appendChild(grid);
    },
  });
}

function renderBootError(err) {
  setStatePill("Engine Error", "error");
  $("status-storage-mode").textContent = "Engine initialization failed";
  showOnboardingView({
    title: "WebAssembly engine failed to initialize",
    lead: "RustDB Web runs entirely in your browser and never requires a local native server. Inspect the exact failure category below or retry loading the engine.",
    renderBody(container) {
      const diag = document.createElement("pre");
      diag.className = "onboarding-diag";
      diag.textContent = JSON.stringify(
        {
          category: err.category || "unknown",
          code: err.code || "init_error",
          httpStatus: err.httpStatus || 0,
          message: err.message,
          workerUrl: document.body.dataset.studioWorker,
          manifestUrl: document.body.dataset.studioManifest,
        },
        null,
        2
      );

      const actions = document.createElement("div");
      actions.className = "toolbar-group";

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "ws-btn ws-btn-primary";
      retryBtn.id = "btn-retry-engine";
      retryBtn.textContent = "Retry Engine";
      retryBtn.addEventListener("click", () => bootStudio({ forceRetry: true }));

      const reloadBtn = document.createElement("button");
      reloadBtn.type = "button";
      reloadBtn.className = "ws-btn";
      reloadBtn.textContent = "Reload Page";
      reloadBtn.addEventListener("click", () => window.location.reload());

      const dlLink = document.createElement("a");
      dlLink.className = "ws-btn ws-btn-ghost";
      dlLink.href = "/downloads/";
      dlLink.textContent = "Optional Native Downloads";

      actions.append(retryBtn, reloadBtn, dlLink);
      container.append(diag, actions);
    },
  });
}

function renderStorageUnavailable(storageErr) {
  setStatePill("Storage Blocked", "warn");
  $("status-storage-mode").textContent = "Storage: IndexedDB unavailable";
  showOnboardingView({
    title: "Browser persistent storage is unavailable",
    lead: "IndexedDB could not be opened in this browser context (for example, strict private browsing or blocked site storage). RustDB never pretends unsaved memory data is persisted.",
    renderBody(container) {
      const diag = document.createElement("pre");
      diag.className = "onboarding-diag";
      diag.textContent = storageErr?.message || "IndexedDB open denied.";

      const actions = document.createElement("div");
      actions.className = "toolbar-group";

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "ws-btn";
      retryBtn.textContent = "Retry IndexedDB";
      retryBtn.addEventListener("click", () => bootStudio({ forceRetry: true }));

      const tempBtn = document.createElement("button");
      tempBtn.type = "button";
      tempBtn.className = "ws-btn ws-btn-primary";
      tempBtn.id = "btn-enable-temp-mode";
      tempBtn.textContent = "Continue in Temporary Memory Mode";
      tempBtn.addEventListener("click", async () => {
        tempBtn.disabled = true;
        try {
          await state.client.enableTemporaryMode();
          state.databases = [];
          renderZeroInstallOnboarding();
        } catch (err) {
          tempBtn.disabled = false;
          showWorkspaceBanner(err.message, "error");
        }
      });

      actions.append(retryBtn, tempBtn);
      container.append(diag, actions);
    },
  });
}

function renderCorruptRecovery(err) {
  setStatePill("Recovery Needed", "error");
  const info = err.detail || {};
  showOnboardingView({
    title: `Database snapshot requires recovery`,
    lead: `The stored RUSTDB01 bytes for "${info.name || "database"}" failed validation. RustDB has NOT deleted or overwritten the stored bytes.`,
    renderBody(container) {
      const diag = document.createElement("pre");
      diag.className = "onboarding-diag";
      diag.textContent = err.message;

      const actions = document.createElement("div");
      actions.className = "toolbar-group";

      if (info.hasPreviousGeneration && info.dbId) {
        const recBtn = document.createElement("button");
        recBtn.type = "button";
        recBtn.className = "ws-btn ws-btn-primary";
        recBtn.textContent = `Recover Generation ${info.previousGeneration}`;
        recBtn.addEventListener("click", async () => {
          recBtn.disabled = true;
          try {
            const res = await state.client.recoverPrevious(info.dbId);
            state.databases = res.databases;
            await activateWorkspace(res.workspace);
          } catch (e) {
            recBtn.disabled = false;
            showWorkspaceBanner(e.message, "error");
          }
        });
        actions.appendChild(recBtn);
      }

      if (info.dbId) {
        const exportRawBtn = document.createElement("button");
        exportRawBtn.type = "button";
        exportRawBtn.className = "ws-btn";
        exportRawBtn.textContent = "Export Original Bytes (.rdb)";
        exportRawBtn.addEventListener("click", async () => {
          const raw = await state.client.exportCorruptRaw(info.dbId);
          downloadBlob(raw.filename, raw.bytes);
        });
        actions.appendChild(exportRawBtn);
      }

      const manageBtn = document.createElement("button");
      manageBtn.type = "button";
      manageBtn.className = "ws-btn ws-btn-ghost";
      manageBtn.textContent = "Open Database Manager";
      manageBtn.addEventListener("click", () => openDatabaseManager());
      actions.appendChild(manageBtn);

      container.append(diag, actions);
    },
  });
}

/* ==========================================================================
   WORKSPACE ACTIVATION & CATALOG TREE
   ========================================================================== */
async function activateWorkspace(ws, { initialSql = null } = {}) {
  const prevDbId = state.workspace?.database?.id || null;
  state.workspace = ws;
  if (ws.databases) state.databases = ws.databases;
  state.editor.setCatalog(ws.tables || []);
  state.editor.setCapabilities(state.bridgeInfo?.capabilities || []);

  if (prevDbId && ws.database?.id && prevDbId !== ws.database.id) {
    state.resultSets = [];
    state.previousResultSets = [];
    state.viewingPreviousResults = false;
    state.activePreviousResultIndex = 0;
    state.activeResultSetIndex = 0;
    state.lastResult = null;
    state.lastPlan = null;
    renderResultSetTabs();
    renderResultsGrid();
  }

  if (state.selectedTable && !(ws.tables || []).some((t) => t.name === state.selectedTable)) {
    state.selectedTable = null;
  }

  showActiveWorkbenchView();
  updateChromeFromWorkspace();
  renderQueryTabs();
  renderTableTree();
  populateSampleSelect();

  const tab = getActiveTab();
  if (initialSql !== null) {
    tab.sql = initialSql;
    tab.dirty = false;
    persistTabs();
  }
  state.editor.setValue(tab.sql);

  if (state.inspectorOpen) {
    await refreshInspector();
  }
}

function populateSampleSelect() {
  const sel = $("select-sample-sql");
  const caps = new Set(state.bridgeInfo?.capabilities || []);
  sel.textContent = "";
  const ph = document.createElement("option");
  ph.value = "";
  ph.textContent = "Insert verified SQL example...";
  sel.appendChild(ph);

  for (const sample of VERIFIED_SAMPLES) {
    if (!caps.has(sample.cap)) continue;
    const opt = document.createElement("option");
    opt.value = sample.sql;
    opt.textContent = sample.label;
    sel.appendChild(opt);
  }
}

function renderTableTree() {
  const ul = $("table-tree");
  const emptyEl = $("explorer-empty");
  const tables = state.workspace?.tables || [];
  ul.textContent = "";

  if (!state.workspace) {
    emptyEl.textContent = "Open or create a database to browse tables.";
    emptyEl.hidden = false;
    return;
  }
  if (tables.length === 0) {
    emptyEl.textContent = "No tables yet. Click + Table or run CREATE TABLE.";
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  for (const t of tables) {
    const li = document.createElement("li");
    li.setAttribute("role", "treeitem");
    const expanded = state.expandedTables.has(t.name);
    li.setAttribute("aria-expanded", String(expanded));

    const row = document.createElement("div");
    row.className = "tree-table-row";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tree-table-btn${state.selectedTable === t.name ? " is-active" : ""}`;
    btn.dataset.tableName = t.name;

    const nameSpan = document.createElement("span");
    nameSpan.className = "tree-table-name mono";
    nameSpan.textContent = `${expanded ? "▾" : "▸"} ${t.name}`;

    const countSpan = document.createElement("span");
    countSpan.className = "tree-count";
    countSpan.textContent = String(t.row_count);

    btn.append(nameSpan, countSpan);
    btn.addEventListener("click", () => {
      state.selectedTable = t.name;
      if (state.expandedTables.has(t.name)) state.expandedTables.delete(t.name);
      else state.expandedTables.add(t.name);
      renderTableTree();
      browseTable(t.name);
      if (state.inspectorOpen) renderInspectorContent();
    });

    row.appendChild(btn);
    li.appendChild(row);

    if (expanded && t.schema?.columns) {
      const colList = document.createElement("ul");
      colList.className = "tree-cols";
      colList.setAttribute("role", "group");
      for (const col of t.schema.columns) {
        const cli = document.createElement("li");
        cli.className = "tree-col-item";
        const left = document.createElement("span");
        left.className = "mono";
        left.textContent = col.name;

        const right = document.createElement("span");
        right.className = "toolbar-group";
        const typeEl = document.createElement("span");
        typeEl.className = "tree-col-type";
        typeEl.textContent = col.data_type;
        right.appendChild(typeEl);
        if (col.primary_key) {
          const pk = document.createElement("span");
          pk.className = "col-flag col-flag-pk";
          pk.textContent = "PK";
          right.appendChild(pk);
        } else if (!col.nullable) {
          const nn = document.createElement("span");
          nn.className = "col-flag";
          nn.textContent = "NN";
          right.appendChild(nn);
        }
        if (col.unique) {
          const uq = document.createElement("span");
          uq.className = "col-flag";
          uq.textContent = "UQ";
          right.appendChild(uq);
        }
        cli.append(left, right);
        colList.appendChild(cli);
      }
      li.appendChild(colList);
    }

    ul.appendChild(li);
  }
}

async function browseTable(tableName) {
  if (!isValidIdentifier(tableName)) return;
  if (window.innerWidth <= 820) {
    $("ide-sidebar").classList.add("is-collapsed");
    $("btn-toggle-sidebar").setAttribute("aria-expanded", "false");
  }
  const sql = `SELECT * FROM ${tableName} LIMIT 500;`;
  const tab = getActiveTab();
  tab.sql = sql;
  tab.dirty = false;
  persistTabs();
  state.editor.setValue(sql);
  await executeEditorSql({ mode: "single", explicitSql: sql });
}

/* ==========================================================================
   QUERY TABS, SAVED QUERIES & HISTORY
   ========================================================================== */
function renderQueryTabs() {
  const bar = $("query-tabbar");
  bar.textContent = "";

  for (const tab of state.tabs) {
    const active = tab.id === state.activeTabId;
    const wrap = document.createElement("div");
    wrap.className = `qtab${active ? " is-active" : ""}`;
    wrap.setAttribute("role", "presentation");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(active));
    btn.textContent = tab.title;
    btn.addEventListener("click", () => {
      state.activeTabId = tab.id;
      state.editor.setValue(tab.sql);
      hideSqlDiagnostic();
      renderQueryTabs();
    });
    btn.addEventListener("dblclick", () => {
      const next = window.prompt("Rename query tab:", tab.title);
      if (next && next.trim()) {
        tab.title = next.trim().slice(0, 32);
        persistTabs();
        renderQueryTabs();
      }
    });
    wrap.appendChild(btn);

    if (tab.dirty) {
      const dot = document.createElement("span");
      dot.className = "qtab-dirty";
      dot.title = "Unsaved draft";
      wrap.appendChild(dot);
    }

    if (state.tabs.length > 1) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "qtab-close";
      close.setAttribute("aria-label", `Close ${tab.title}`);
      close.textContent = "×";
      close.addEventListener("click", () => {
        if (tab.dirty && tab.sql.trim()) {
          openConfirm({
            title: `Close "${tab.title}"?`,
            message: "This tab has unsaved SQL text. Closing it will discard the draft text without changing any database rows.",
            confirmLabel: "Close Tab",
            onConfirm: () => closeQueryTab(tab.id),
          });
        } else {
          closeQueryTab(tab.id);
        }
      });
      wrap.appendChild(close);
    }

    bar.appendChild(wrap);
  }

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
  addBtn.id = "btn-add-tab";
  addBtn.textContent = "+ New Tab";
  addBtn.addEventListener("click", () => {
    const id = `tab_${Date.now().toString(36)}`;
    const next = { id, title: `Query ${state.tabs.length + 1}`, sql: "", dirty: false };
    state.tabs.push(next);
    state.activeTabId = id;
    persistTabs();
    state.editor.setValue("");
    renderQueryTabs();
    state.editor.focus();
  });
  bar.appendChild(addBtn);
}

function closeQueryTab(tabId) {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0 || state.tabs.length <= 1) return;
  state.tabs.splice(idx, 1);
  if (state.activeTabId === tabId) {
    state.activeTabId = state.tabs[Math.max(0, idx - 1)].id;
    state.editor.setValue(getActiveTab().sql);
  }
  persistTabs();
  renderQueryTabs();
}

function renderSavedQueries() {
  const list = $("saved-list");
  const empty = $("saved-empty");
  list.textContent = "";
  empty.hidden = state.savedQueries.length > 0;

  for (const item of state.savedQueries) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-item-btn";
    const title = document.createElement("span");
    title.className = "sidebar-item-sql";
    title.textContent = item.name;
    const sqlPreview = document.createElement("span");
    sqlPreview.className = "sidebar-item-meta mono";
    sqlPreview.textContent = item.sql.replace(/\s+/g, " ").slice(0, 48);
    btn.append(title, sqlPreview);
    btn.addEventListener("click", () => {
      const tab = getActiveTab();
      tab.sql = item.sql;
      tab.dirty = false;
      persistTabs();
      state.editor.setValue(item.sql);
      state.editor.focus();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
}

function recordStatementHistory({
  sql,
  ok,
  status = null,
  summary = "",
  durationMs = null,
  mode = "current_statement",
  affectedRows = 0,
  returnedRows = 0,
}) {
  if (!state.prefs.historyEnabled) return;
  const trimmed = String(sql || "").trim().slice(0, 2000);
  if (!trimmed) return;
  const now = new Date();
  state.history.unshift({
    id: `h_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    sql: trimmed,
    ok: Boolean(ok),
    status: status || (ok ? "completed" : "failed"),
    summary,
    engineMs: durationMs,
    durationMs,
    databaseName: state.workspace?.database?.name || "workspace",
    mode,
    affectedRows: Number(affectedRows) || 0,
    returnedRows: Number(returnedRows) || 0,
    executedAt: now.toISOString(),
    dateLabel: now.toLocaleDateString(),
    ts: now.toLocaleTimeString(),
  });
  if (state.history.length > 80) state.history.length = 80;
  saveJson(HISTORY_KEY, state.history);
  renderHistory();
}

function renderHistory() {
  const list = $("history-list");
  const empty = $("history-empty");
  list.textContent = "";

  const q = state.historySearch.trim().toLowerCase();
  const filtered = state.history.filter((entry) => {
    if (state.historyFilter === "ok" && !entry.ok) return false;
    if (state.historyFilter === "err" && entry.ok) return false;
    if (q) {
      const hay = `${entry.sql} ${entry.databaseName || ""} ${entry.mode || ""} ${entry.summary || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  empty.hidden = filtered.length > 0;
  empty.textContent =
    state.history.length === 0
      ? "No queries executed yet."
      : "No history entries match your filter.";

  for (const entry of filtered) {
    const li = document.createElement("li");
    li.className = "history-entry";

    const sqlEl = document.createElement("div");
    sqlEl.className = "sidebar-item-sql mono";
    sqlEl.textContent = entry.sql.replace(/\s+/g, " ");
    sqlEl.title = entry.sql;

    const rowsNote =
      entry.returnedRows > 0
        ? `${entry.returnedRows} returned`
        : entry.affectedRows > 0
          ? `${entry.affectedRows} affected`
          : "";
    const durMs = entry.durationMs ?? entry.engineMs;
    const metaParts = [
      entry.ok ? "OK" : (entry.status || "ERR").toUpperCase(),
      entry.databaseName || null,
      entry.mode ? entry.mode.replaceAll("_", " ") : null,
      entry.ts,
      durMs != null ? `${durMs} ms` : null,
      rowsNote || null,
    ].filter(Boolean);
    const metaEl = document.createElement("div");
    metaEl.className = "sidebar-item-meta";
    metaEl.textContent = metaParts.join(" · ");

    const actions = document.createElement("div");
    actions.className = "history-entry-actions";

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    restoreBtn.textContent = "Restore";
    restoreBtn.addEventListener("click", () => {
      // Restores into editor tab without auto-executing
      const tab = getActiveTab();
      tab.sql = entry.sql;
      tab.dirty = true;
      persistTabs();
      state.editor.setValue(entry.sql);
      state.editor.focus();
    });

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      try {
        await copyToClipboard(entry.sql);
        copyBtn.textContent = "Copied";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
      } catch {
        $("results-summary").textContent = "Clipboard copy denied by browser.";
      }
    });

    const rerunBtn = document.createElement("button");
    rerunBtn.type = "button";
    rerunBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    rerunBtn.textContent = "Run";
    rerunBtn.addEventListener("click", () => {
      executeEditorSql({ mode: "single", explicitSql: entry.sql, historyMode: "history_rerun" });
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    delBtn.setAttribute("aria-label", "Delete history entry");
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      state.history = state.history.filter((h) => h.id !== entry.id);
      saveJson(HISTORY_KEY, state.history);
      renderHistory();
    });

    actions.append(restoreBtn, copyBtn, rerunBtn, delBtn);
    li.append(sqlEl, metaEl, actions);
    list.appendChild(li);
  }
}

/* ==========================================================================
   SQL EXECUTION, DIAGNOSTICS, MULTI-RESULT SETS & VISUAL PLAN
   ========================================================================== */
function showFriendlyDiagnostic({
  err,
  statementSql = "",
  fullDocument = null,
  stmtStartByte = 0,
  stmtStartOffset = null,
  stmtEndOffset = null,
  context = null,
  focusError = true,
}) {
  const doc = fullDocument !== null ? fullDocument : state.editor.getValue();
  const diag = buildFriendlyDiagnostic({
    err,
    statementSql,
    fullDocument: doc,
    stmtStartByte,
    stmtStartOffset,
    stmtEndOffset,
    tables: state.workspace?.tables || [],
    context,
  });
  state.lastDiagnostic = diag;

  $("sql-diag-title").textContent = diag.title;
  $("sql-diag-explanation").textContent = diag.explanation;

  const jumpBtn = $("btn-diag-jump");
  if (diag.location) {
    jumpBtn.textContent = `Line ${diag.location.line}, Col ${diag.location.column}`;
    jumpBtn.hidden = false;
  } else {
    jumpBtn.hidden = true;
  }

  const suggWrap = $("sql-diag-suggestion-wrap");
  const suggPre = $("sql-diag-suggestion");
  const applyBtn = $("btn-diag-apply-fix");
  const copyBtn = $("btn-diag-copy-fix");
  if (diag.suggestedSql) {
    suggPre.textContent = diag.suggestedSql;
    suggWrap.hidden = false;
    copyBtn.hidden = false;
    applyBtn.hidden = !diag.applyFix;
  } else {
    suggWrap.hidden = true;
    copyBtn.hidden = true;
    applyBtn.hidden = true;
  }

  const extraBtn = $("btn-diag-extra-action");
  if (diag.action) {
    extraBtn.textContent = diag.action.label;
    extraBtn.hidden = false;
  } else {
    extraBtn.hidden = true;
  }

  const docLink = $("link-diag-docs");
  docLink.href = diag.docUrl || "/docs/sql/overview/";
  docLink.textContent = `View Documentation (${diag.docLabel || "SQL"})`;

  const locStr = diag.location ? ` (line ${diag.location.line}, col ${diag.location.column})` : "";
  $("sql-diag-code").textContent = `[${diag.code}]${locStr}`;
  $("sql-diag-msg").textContent = diag.rawMessage;
  $("sql-diag-hint").textContent = diagnosticHintForError(err);
  $("sql-diag-tech").open = false;

  $("sql-diag-bar").hidden = false;
  if (diag.location) {
    state.editor.setErrorLocation(diag.location, { focus: focusError });
    requestAnimationFrame(() => {
      if (state.lastDiagnostic?.location?.line === diag.location.line) {
        state.editor._scrollLineIntoView(diag.location.line);
      }
    });
  }
}

function hideSqlDiagnostic() {
  state.lastDiagnostic = null;
  $("sql-diag-bar").hidden = true;
  state.editor.clearErrorLocation();
}

function setRunningUi(isRunning, phaseLabel = "Running...") {
  state.running = isRunning;
  $("btn-run-sql").disabled = isRunning;
  $("btn-run-mode-menu").disabled = isRunning;
  $("btn-run-script").disabled = isRunning;
  $("btn-explain-sql").disabled = isRunning;
  $("btn-format-sql").disabled = isRunning;
  $("btn-stop-sql").hidden = !isRunning;
  if (isRunning) {
    setStatePill(phaseLabel, "busy");
    $("status-save-state").textContent = phaseLabel;
  } else {
    state.editor.clearExecutionHighlight();
    updateChromeFromWorkspace();
  }
}

function closeRunModeMenu() {
  const menu = $("run-mode-menu");
  const trigger = $("btn-run-mode-menu");
  if (menu) menu.hidden = true;
  if (trigger) trigger.setAttribute("aria-expanded", "false");
}

function syncToolbarForSelection({ hasSelection = false, statements = [], activeStatement = null } = {}) {
  const runBtn = $("btn-run-sql");
  const selItem = $("menu-exec-selection");
  if (selItem) selItem.disabled = !hasSelection;
  const hasAnyStmt = statements.length > 0;
  document.querySelectorAll("[data-exec-mode]").forEach((btn) => {
    const mode = btn.dataset.execMode;
    if (mode === "selection") btn.disabled = !hasSelection;
    else if (mode === "script" || mode === "from_cursor" || mode === "until_cursor") {
      btn.disabled = !hasAnyStmt;
    } else {
      btn.disabled = false;
    }
  });
  if (runBtn) {
    const shortcutText = formatShortcutLabel(state.prefs.shortcuts.run);
    if (hasSelection) {
      runBtn.textContent = "Run Selection";
      runBtn.title = `Run selected SQL (${shortcutText})`;
    } else if (activeStatement) {
      runBtn.textContent = "Run";
      runBtn.title = `Run ${activeStatement.command} on line ${activeStatement.startLine} (${shortcutText})`;
    } else {
      runBtn.textContent = "Run";
      runBtn.title = `Run selected SQL or current statement (${shortcutText})`;
    }
  }
}

function syncShortcutHintsUi() {
  const hint = $("toolbar-shortcut-hint");
  if (hint) hint.textContent = formatShortcutLabel(state.prefs.shortcuts.run);
  document.querySelectorAll("[data-kbd-action]").forEach((el) => {
    const action = el.dataset.kbdAction;
    if (state.prefs.shortcuts[action]) {
      el.textContent = formatShortcutLabel(state.prefs.shortcuts[action]);
    }
  });
}

function applyBatchResultsToUi(batchRes, { fullDoc, modeLabel, wallMs, nextCursorOffset = null }) {
  if (batchRes.workspace) {
    state.workspace = batchRes.workspace;
    state.editor.setCatalog(batchRes.workspace.tables || []);
    renderTableTree();
  }

  const stmts = batchRes.statements || [];
  const completedCount = stmts.filter((s) => s.status === "completed").length;
  const failedStmt = stmts.find((s) => s.status === "failed") || null;
  const cancelledStmt = stmts.find((s) => s.status === "cancelled") || null;
  const notExecCount = stmts.filter((s) => s.status === "not_executed").length;
  const isSingle = stmts.length === 1;

  // Record each executed statement independently in local history (Section 18)
  for (const st of stmts) {
    if (st.status === "not_executed") continue;
    recordStatementHistory({
      sql: st.sql,
      ok: st.status === "completed",
      status: st.rolledBack ? "rolled_back" : st.status,
      summary: st.error
        ? `[${st.error.code}] ${st.error.message}`
        : st.result?.result_type === "select"
          ? `${st.returnedRows} row(s) returned`
          : `${st.command}: ${st.affectedRows} row(s) affected`,
      durationMs: st.durationMs,
      mode: modeLabel,
      affectedRows: st.affectedRows,
      returnedRows: st.returnedRows,
    });
  }

  // Build individual result sets for every SELECT statement (Section 12)
  const nextResultSets = [];
  let explainCandidate = null;
  for (const st of stmts) {
    if (st.status !== "completed" || !st.result) continue;
    const resObj = st.result;
    if (resObj.result_type === "select") {
      const isExplain =
        (resObj.table || "").toLowerCase().startsWith("explain") ||
        (resObj.command || "").toUpperCase() === "EXPLAIN";
      if (isExplain) {
        explainCandidate = { sql: st.sql, result: resObj, engineMs: st.durationMs };
      }
      const tblLabel = resObj.table && resObj.table !== "query" ? resObj.table : `statement_${st.statementNumber}`;
      const tableSchema = (state.workspace?.tables || []).find((t) => t.name === resObj.table)?.schema || null;
      nextResultSets.push({
        label: `Result ${nextResultSets.length + 1}: ${tblLabel}`,
        statementNumber: st.statementNumber,
        command: st.command,
        sql: st.sql,
        result: resObj,
        tableSchema,
        engineMs: st.durationMs,
        storageMs: batchRes.storageMs,
        mutated: false,
        sortCol: -1,
        sortDir: "asc",
        page: 0,
      });
    }
  }

  const runTs = new Date().toLocaleTimeString();

  // Build human summary & truthful status badge
  const inTx = Boolean(state.workspace?.status?.in_transaction);
  let summaryText = "";
  if (batchRes.status === "cancelled") {
    setExecStatus(EXECUTION_STATUS.CANCELLED, "Cancelled");
    summaryText = `Cancelled after ${completedCount}/${stmts.length} statement(s)${batchRes.rolledBack ? " (rolled back)" : " (earlier commits preserved)"}`;
  } else if (failedStmt) {
    setExecStatus(EXECUTION_STATUS.FAILED, "Failed");
    summaryText = isSingle
      ? `Failed: ${failedStmt.error.code} (line ${failedStmt.startLine})`
      : `Failed at statement ${failedStmt.statementNumber}/${stmts.length} (${completedCount} succeeded, ${notExecCount} not executed${batchRes.rolledBack ? ", transaction rolled back" : ""})`;
  } else if (inTx) {
    setExecStatus(EXECUTION_STATUS.TRANSACTION_PENDING, "Transaction pending");
    const last = stmts[stmts.length - 1];
    summaryText = isSingle
      ? `${last.command}: ${last.affectedRows} row(s) affected (transaction pending) · engine ${last.durationMs} ms`
      : `Executed ${stmts.length} statement(s) (transaction pending) · engine ${batchRes.engineMs} ms`;
  } else {
    setExecStatus(EXECUTION_STATUS.COMPLETED, "Completed");
    if (isSingle) {
      const only = stmts[0];
      summaryText =
        only.result?.result_type === "select"
          ? `${only.result.row_count} row(s) · ${only.result.rows_scanned} scanned · engine ${only.durationMs} ms (wall ${wallMs} ms)`
          : `${only.result?.command || only.command}: ${only.affectedRows} row(s) affected · engine ${only.durationMs} ms${batchRes.mutated ? ` · saved in ${batchRes.storageMs} ms` : ""}`;
    } else {
      summaryText = `Completed ${completedCount}/${stmts.length} statement(s) · engine ${batchRes.engineMs} ms${batchRes.mutated ? ` · saved in ${batchRes.storageMs} ms` : ""}`;
    }
  }
  $("results-summary").textContent = summaryText;

  // Show beginner-friendly diagnostic mapped accurately to original document line/col if any statement failed!
  if (failedStmt) {
    showFriendlyDiagnostic({
      err: failedStmt.error,
      statementSql: failedStmt.sql,
      fullDocument: fullDoc,
      stmtStartByte: failedStmt.startByte,
      stmtStartOffset: failedStmt.startOffset,
      stmtEndOffset: failedStmt.endOffset,
    });
    if (
      failedStmt.error?.category === "quota_exceeded" ||
      failedStmt.error?.category === "generation_conflict" ||
      failedStmt.error?.category === "readonly_locked"
    ) {
      showWorkspaceBanner(failedStmt.error.message, "error", [
        { label: "Export .rdb Backup", onClick: () => exportActiveRdb() },
        { label: "Reload Latest", onClick: () => reloadActiveDb() },
      ]);
    }
  }

  // Strictly separate current execution output from previous successful results (Section 7):
  // Never display earlier SELECT rows as the current output of a failed or cancelled run.
  state.viewingPreviousResults = false;
  state.activePreviousResultIndex = 0;

  if (failedStmt) {
    if (nextResultSets.length > 0) {
      state.previousResultSets = nextResultSets.map((rs) => ({
        ...rs,
        isPrevious: true,
        originLabel: `Statement ${rs.statementNumber} (${rs.command}) before failure at ${runTs}`,
      }));
    }
    state.resultSets = [];
    state.activeResultSetIndex = 0;
    const mappedLoc = state.lastDiagnostic?.location;
    state.lastResult = {
      failed: true,
      error: failedStmt.error,
      statement: failedStmt,
      summary: summaryText,
      line: mappedLoc?.line ?? failedStmt.startLine,
      column: mappedLoc?.column ?? 1,
      title: state.lastDiagnostic?.title || "SQL execution failed",
      explanation: state.lastDiagnostic?.explanation || failedStmt.error?.message || summaryText,
    };
  } else if (batchRes.status === "cancelled" || cancelledStmt) {
    if (nextResultSets.length > 0) {
      state.previousResultSets = nextResultSets.map((rs) => ({
        ...rs,
        isPrevious: true,
        originLabel: `Statement ${rs.statementNumber} (${rs.command}) before cancellation at ${runTs}`,
      }));
    }
    state.resultSets = [];
    state.activeResultSetIndex = 0;
    state.lastResult = { cancelled: true, summary: summaryText };
  } else {
    state.resultSets = nextResultSets;
    state.activeResultSetIndex = nextResultSets.length > 0 ? nextResultSets.length - 1 : 0;
    if (nextResultSets.length > 0) {
      state.previousResultSets = nextResultSets.map((rs) => ({
        ...rs,
        isPrevious: true,
        originLabel: `${rs.label} at ${runTs}`,
      }));
      state.lastResult = nextResultSets[state.activeResultSetIndex];
    } else {
      const lastCompleted = [...stmts].reverse().find((s) => s.status === "completed");
      state.lastResult = lastCompleted
        ? {
            result: lastCompleted.result,
            tableSchema: null,
            engineMs: batchRes.engineMs,
            storageMs: batchRes.storageMs,
            mutated: batchRes.mutated,
            sortCol: -1,
            sortDir: "asc",
            page: 0,
          }
        : null;
    }
  }

  // Store full run in Statement Results panel (Section 11)
  state.lastMessages.unshift({
    id: `run_${Date.now().toString(36)}`,
    ts: runTs,
    ok: batchRes.status === "completed",
    status: batchRes.status,
    mode: modeLabel,
    errorPolicy: batchRes.errorPolicy,
    rolledBack: Boolean(batchRes.rolledBack),
    stoppedReason: batchRes.stoppedReason || null,
    summary: summaryText,
    statements: stmts,
    resultSetMap: new Map(nextResultSets.map((rs, i) => [rs.statementNumber, i])),
    resultSetsArePrevious: Boolean(failedStmt || batchRes.status === "cancelled"),
  });
  if (state.lastMessages.length > 20) state.lastMessages.length = 20;

  // Update visual plan / results grid / statement cards
  if (explainCandidate) {
    state.lastPlan = explainCandidate;
    renderVisualPlan();
  }

  renderResultSetTabs();
  renderResultsGrid();
  renderMessagesPanel();

  if (explainCandidate && isSingle) {
    switchResultTab("plan");
  } else if (failedStmt || batchRes.status === "cancelled" || nextResultSets.length > 0) {
    switchResultTab("results");
  } else {
    switchResultTab("messages");
  }

  // Run and Advance: advance cursor cleanly to next statement WITHOUT auto-executing it (Mode 7)
  if (batchRes.status === "completed" && typeof nextCursorOffset === "number") {
    state.editor.setCursorOffset(nextCursorOffset, { focus: true, scrollIntoView: true });
  }

  const activeTab = getActiveTab();
  if (batchRes.status === "completed") {
    activeTab.dirty = false;
    persistTabs();
    renderQueryTabs();
  }
}

async function executeSqlMode({
  mode = EXECUTION_MODES.AUTO,
  explicitSql = null,
  explicitStatement = null,
  explainWrap = false,
  errorPolicyOverride = null,
  historyMode = null,
} = {}) {
  if (state.running || !state.workspace) return;
  closeRunModeMenu();

  const fullDoc = state.editor.getValue();
  let statementsToRun = [];
  let highlightRange = null;
  let resolvedMode = historyMode || mode;
  let nextCursorOffset = null;

  if (explicitStatement) {
    statementsToRun = [explicitStatement];
    highlightRange = {
      startOffset: explicitStatement.startOffset,
      endOffset: explicitStatement.endOffset,
      startLine: explicitStatement.startLine,
      endLine: explicitStatement.endLine,
    };
    resolvedMode = historyMode || "gutter";
  } else if (explicitSql !== null) {
    const detected = detectSqlStatements(explicitSql);
    if (detected.error) {
      setExecStatus(EXECUTION_STATUS.FAILED, "Failed");
      showFriendlyDiagnostic({
        err: detected.error,
        statementSql: explicitSql,
        fullDocument: explicitSql,
        stmtStartByte: 0,
        stmtStartOffset: 0,
        stmtEndOffset: explicitSql.length,
      });
      updateChromeFromWorkspace();
      return;
    }
    statementsToRun = detected.statements;
    resolvedMode = historyMode || (mode === "script" ? EXECUTION_MODES.SCRIPT : EXECUTION_MODES.CURRENT_STATEMENT);
  } else {
    const sel = state.editor.getSelection();
    const target = resolveExecutionTarget(fullDoc, {
      mode,
      selectionStart: sel.selectionStart,
      selectionEnd: sel.selectionEnd,
    });
    if (!target.ok) {
      if (target.highlightRange) {
        state.editor.setExecutionHighlight(target.highlightRange, "preview");
      }
      setExecStatus(EXECUTION_STATUS.FAILED, "Failed");
      $("results-summary").textContent = target.message || target.error?.message || "Cannot execute SQL.";
      showFriendlyDiagnostic({
        err: target.error || { code: target.reason, message: target.message || "Cannot execute SQL." },
        statementSql: target.lineText || "",
        fullDocument: fullDoc,
        stmtStartByte: 0,
        context: target,
        focusError: false,
      });
      state.resultSets = [];
      state.viewingPreviousResults = false;
      state.activePreviousResultIndex = 0;
      state.lastResult = {
        failed: true,
        summary: target.message || "Nothing executed.",
        title: state.lastDiagnostic?.title || "SQL execution failed",
        explanation: state.lastDiagnostic?.explanation || target.message || "Nothing executed.",
        line: state.lastDiagnostic?.location?.line || null,
        column: state.lastDiagnostic?.location?.column || null,
      };
      renderResultSetTabs();
      renderResultsGrid();
      switchResultTab("results");
      updateChromeFromWorkspace();
      return;
    }
    statementsToRun = target.statements;
    highlightRange = target.highlightRange;
    resolvedMode = historyMode || target.resolvedMode;
    nextCursorOffset = target.nextCursorOffset ?? null;
  }

  if (!statementsToRun.length) {
    showFriendlyDiagnostic({
      err: { code: "empty_editor", message: "Editor contains no executable SQL statements." },
      statementSql: "",
      fullDocument: fullDoc,
      focusError: false,
    });
    return;
  }

  // Handle EXPLAIN wrap cleanly on the single target statement
  if (explainWrap) {
    const st = statementsToRun[0];
    const wrappedSql = /^\s*explain\b/i.test(st.sql) ? st.sql : `EXPLAIN ${st.sql}`;
    statementsToRun = [{ ...st, sql: wrappedSql, command: "EXPLAIN" }];
    resolvedMode = "explain";
  }

  hideSqlDiagnostic();
  const reqSeq = ++state.runReqSeq;
  const targetDbId = state.workspace.database.id;

  // Highlight exact statement or range BEFORE running (Section 8)
  if (highlightRange) {
    state.editor.setExecutionHighlight(highlightRange, "executing");
  }

  setExecStatus(EXECUTION_STATUS.VALIDATING, "Validating");
  setRunningUi(true, "Validating...");

  const tWall0 = performance.now();
  try {
    // Fast bulk path for CSV imports (`mode === "script_atomic"`)
    if (mode === "script_atomic" && explicitSql !== null) {
      setExecStatus(EXECUTION_STATUS.RUNNING, "Running");
      setRunningUi(true, "Running...");
      const res = await state.client.execute({ sql: explicitSql, mode: "script", role: "admin" });
      if (reqSeq !== state.runReqSeq || state.workspace?.database?.id !== targetDbId) return;
      if (res.workspace) {
        state.workspace = res.workspace;
        state.editor.setCatalog(res.workspace.tables || []);
        renderTableTree();
      }
      setExecStatus(EXECUTION_STATUS.COMPLETED, "Completed");
      $("results-summary").textContent = `Imported ${res.statementCount} statement(s) atomically · engine ${res.engineMs} ms · saved in ${res.storageMs} ms`;
      if (state.inspectorOpen) await refreshInspector();
      return;
    }

    // For Selection mode, validate first statement with real Rust parser if parens unbalanced so incomplete selections explain clearly
    if (resolvedMode === EXECUTION_MODES.SELECTION && statementsToRun.some((s) => !s.parensBalanced)) {
      const badSel = statementsToRun.find((s) => !s.parensBalanced);
      const valCheck = await state.client.validateSql(badSel.sql);
      if (valCheck && valCheck.ok === false) {
        setExecStatus(EXECUTION_STATUS.FAILED, "Failed");
        $("results-summary").textContent = "Selected SQL is incomplete.";
        showFriendlyDiagnostic({
          err: {
            code: "incomplete_selection",
            message: valCheck.error?.message || "Selected SQL is incomplete.",
            span: valCheck.error?.span || null,
          },
          statementSql: badSel.sql,
          fullDocument: fullDoc,
          stmtStartByte: badSel.startByte,
          stmtStartOffset: badSel.startOffset,
          stmtEndOffset: badSel.endOffset,
        });
        state.resultSets = [];
        state.viewingPreviousResults = false;
        state.activePreviousResultIndex = 0;
        state.lastResult = {
          failed: true,
          summary: "Selected SQL is incomplete.",
          title: state.lastDiagnostic?.title || "Selected SQL is incomplete",
          explanation: state.lastDiagnostic?.explanation || valCheck.error?.message || "Selected SQL is incomplete.",
          line: state.lastDiagnostic?.location?.line ?? badSel.startLine,
          column: state.lastDiagnostic?.location?.column ?? 1,
          statement: badSel,
        };
        renderResultSetTabs();
        renderResultsGrid();
        switchResultTab("results");
        return;
      }
    }

    const errorPolicy =
      errorPolicyOverride ||
      (statementsToRun.length > 1
        ? state.prefs.scriptErrorPolicy || SCRIPT_ERROR_POLICIES.STOP_ON_ERROR
        : SCRIPT_ERROR_POLICIES.STOP_ON_ERROR);

    const batchRes = await state.client.executeBatch({
      statements: statementsToRun,
      errorPolicy,
      role: "admin",
      mode: resolvedMode,
      onProgress(msg) {
        if (reqSeq !== state.runReqSeq) return;
        if (msg.phase === "validating") {
          setExecStatus(EXECUTION_STATUS.VALIDATING, "Validating");
          setStatePill("Validating...", "busy");
        } else if (msg.phase === "running") {
          const label =
            msg.totalCount > 1
              ? `Running (${msg.currentIndex + 1}/${msg.totalCount})...`
              : "Running...";
          setExecStatus(EXECUTION_STATUS.RUNNING, "Running");
          setStatePill(label, "busy");
          $("status-save-state").textContent = label;
        } else if (msg.phase === "saving") {
          setExecStatus(EXECUTION_STATUS.SAVING, "Saving");
          setStatePill("Saving...", "busy");
          $("status-save-state").textContent = "Saving to IndexedDB...";
        }
      },
    });
    const wallMs = Number((performance.now() - tWall0).toFixed(2));

    if (reqSeq !== state.runReqSeq || state.workspace?.database?.id !== targetDbId) {
      return;
    }

    applyBatchResultsToUi(batchRes, {
      fullDoc: explicitSql !== null ? explicitSql : fullDoc,
      modeLabel: resolvedMode,
      wallMs,
      nextCursorOffset,
    });

    if (state.inspectorOpen) {
      await refreshInspector();
    }
  } catch (err) {
    if (reqSeq !== state.runReqSeq) return;
    if (err.category === "cancelled") {
      setExecStatus(EXECUTION_STATUS.CANCELLED, "Cancelled");
      $("results-summary").textContent = err.message;
      state.resultSets = [];
      state.viewingPreviousResults = false;
      state.activePreviousResultIndex = 0;
      state.lastResult = { cancelled: true, summary: err.message };
      renderResultSetTabs();
      renderResultsGrid();
      switchResultTab("results");
      return;
    }
    setExecStatus(EXECUTION_STATUS.FAILED, "Failed");
    const firstStmt = statementsToRun[0];
    showFriendlyDiagnostic({
      err,
      statementSql: firstStmt?.sql || "",
      fullDocument: explicitSql !== null ? explicitSql : fullDoc,
      stmtStartByte: firstStmt?.startByte ?? 0,
      stmtStartOffset: firstStmt?.startOffset ?? null,
      stmtEndOffset: firstStmt?.endOffset ?? null,
    });
    $("results-summary").textContent = `Failed: ${err.code || "sql_error"}`;
    recordStatementHistory({
      sql: firstStmt?.sql || fullDoc,
      ok: false,
      status: "failed",
      summary: err.message,
      durationMs: null,
      mode: resolvedMode,
    });
    state.resultSets = [];
    state.viewingPreviousResults = false;
    state.activePreviousResultIndex = 0;
    state.lastResult = {
      failed: true,
      error: err,
      statement: firstStmt || null,
      summary: err.message,
      title: state.lastDiagnostic?.title || "SQL execution failed",
      explanation: state.lastDiagnostic?.explanation || err.message,
      line: state.lastDiagnostic?.location?.line ?? firstStmt?.startLine ?? null,
      column: state.lastDiagnostic?.location?.column ?? 1,
    };
    renderResultSetTabs();
    renderResultsGrid();
    renderMessagesPanel();
    switchResultTab("results");
    if (
      err.category === "quota_exceeded" ||
      err.category === "generation_conflict" ||
      err.category === "readonly_locked"
    ) {
      showWorkspaceBanner(err.message, "error", [
        { label: "Export .rdb Backup", onClick: () => exportActiveRdb() },
        { label: "Reload Latest", onClick: () => reloadActiveDb() },
      ]);
    }
  } finally {
    if (reqSeq === state.runReqSeq) {
      setRunningUi(false);
    }
  }
}

// Backward-compatible wrapper used by browseTable, Create Table Wizard, Row Editor, and CSV Import
async function executeEditorSql({ mode = "single", explicitSql = null, explainWrap = false, historyMode = null } = {}) {
  const mappedMode =
    mode === "script_atomic"
      ? "script_atomic"
      : mode === "script"
        ? EXECUTION_MODES.SCRIPT
        : mode === "single" && explicitSql === null
          ? EXECUTION_MODES.AUTO
          : EXECUTION_MODES.CURRENT_STATEMENT;
  return executeSqlMode({ mode: mappedMode, explicitSql, explainWrap, historyMode });
}

async function stopRunningQuery() {
  if (!state.running) return;
  $("btn-stop-sql").disabled = true;
  $("btn-stop-sql").textContent = "Stopping...";
  try {
    // 1. Attempt cooperative between-statement cancellation first (preserves earlier commits without restarting worker!)
    const coopSent = await state.client.requestCooperativeCancel();
    if (coopSent) {
      await new Promise((r) => setTimeout(r, 320));
      if (!state.running) {
        return;
      }
    }
    // 2. Fallback to hard worker termination + last committed generation reload for long single Wasm statements
    const recovery = await state.client.cancelAndRecover();
    if (recovery.workspace) {
      state.workspace = recovery.workspace;
      state.editor.setCatalog(recovery.workspace.tables || []);
      renderTableTree();
    }
    setExecStatus(EXECUTION_STATUS.CANCELLED, "Cancelled");
    $("results-summary").textContent = recovery.message;
    state.resultSets = [];
    state.viewingPreviousResults = false;
    state.activePreviousResultIndex = 0;
    state.lastResult = { cancelled: true, summary: recovery.message };
    renderResultSetTabs();
    renderResultsGrid();
    switchResultTab("results");
    showWorkspaceBanner(recovery.message, recovery.committedBeforeCancel ? "info" : "warn");
  } catch (err) {
    showWorkspaceBanner(`Worker recovery error: ${err.message}`, "error");
  } finally {
    $("btn-stop-sql").disabled = false;
    $("btn-stop-sql").textContent = "Stop";
    setRunningUi(false);
  }
}

function formatEditorSql() {
  const sel = state.editor.getSelection();
  if (sel.hasSelection) {
    const formatted = formatSql(sel.selectedText);
    state.editor.replaceRange(sel.selectionStart, sel.selectionEnd, formatted);
    $("results-summary").textContent = "Formatted selected SQL.";
  } else {
    const current = state.editor.getValue();
    if (!current.trim()) return;
    const formatted = formatSql(current);
    state.editor.setValue(formatted, { preserveCursor: true });
    const tab = getActiveTab();
    tab.sql = formatted;
    tab.dirty = true;
    persistTabs();
    renderQueryTabs();
    $("results-summary").textContent = "Formatted SQL script.";
  }
}

function getDisplayedResultRecord() {
  if (state.viewingPreviousResults && state.previousResultSets.length > 0) {
    const idx = Math.max(
      0,
      Math.min(state.activePreviousResultIndex, state.previousResultSets.length - 1)
    );
    return state.previousResultSets[idx];
  }
  return state.lastResult;
}

function shouldShowResultSetStrip() {
  if (state.resultSets.length > 1) return true;
  if (
    (state.lastResult?.failed || state.lastResult?.cancelled) &&
    state.previousResultSets.length > 0
  ) {
    return true;
  }
  return false;
}

function switchResultTab(name) {
  state.activeResultTab = name;
  document.querySelectorAll("[data-rtab]").forEach((btn) => {
    const active = btn.dataset.rtab === name;
    btn.setAttribute("aria-selected", String(active));
  });
  $("rpanel-results").hidden = name !== "results";
  $("rpanel-messages").hidden = name !== "messages";
  $("rpanel-plan").hidden = name !== "plan";
  $("result-set-tabs").hidden = name !== "results" || !shouldShowResultSetStrip();
}

function renderResultSetTabs() {
  const strip = $("result-set-tabs");
  strip.textContent = "";

  const isFailedOrCancelled = Boolean(state.lastResult?.failed || state.lastResult?.cancelled);
  if (isFailedOrCancelled && state.previousResultSets.length > 0) {
    const curBtn = document.createElement("button");
    curBtn.type = "button";
    curBtn.className = "rset-tab";
    curBtn.setAttribute("role", "tab");
    curBtn.setAttribute("aria-selected", String(!state.viewingPreviousResults));
    curBtn.dataset.resultKind = "current-status";
    const linePart = state.lastResult?.line ? ` (line ${state.lastResult.line})` : "";
    curBtn.textContent = state.lastResult?.cancelled
      ? "Current: Cancelled"
      : `Current: Failed${linePart}`;
    curBtn.addEventListener("click", () => {
      state.viewingPreviousResults = false;
      renderResultSetTabs();
      renderResultsGrid();
    });
    strip.appendChild(curBtn);

    state.previousResultSets.forEach((rs, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rset-tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute(
        "aria-selected",
        String(state.viewingPreviousResults && state.activePreviousResultIndex === idx)
      );
      btn.dataset.previousResultIndex = String(idx);
      btn.textContent = `Previous: ${rs.label} (${rs.result.row_count})`;
      btn.title = `Previous successful result (${rs.originLabel}): ${rs.sql}`;
      btn.addEventListener("click", () => {
        state.viewingPreviousResults = true;
        state.activePreviousResultIndex = idx;
        renderResultSetTabs();
        renderResultsGrid();
      });
      strip.appendChild(btn);
    });

    strip.hidden = state.activeResultTab !== "results";
    return;
  }

  if (state.resultSets.length <= 1) {
    strip.hidden = true;
    return;
  }
  state.resultSets.forEach((rs, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rset-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === state.activeResultSetIndex));
    btn.dataset.resultSetIndex = String(idx);
    btn.textContent = `${rs.label} (${rs.result.row_count})`;
    btn.title = rs.sql;
    btn.addEventListener("click", () => {
      state.viewingPreviousResults = false;
      state.activeResultSetIndex = idx;
      state.lastResult = state.resultSets[idx];
      renderResultSetTabs();
      renderResultsGrid();
    });
    strip.appendChild(btn);
  });
  strip.hidden = state.activeResultTab !== "results";
}

function renderResultsGrid() {
  const wrap = $("rpanel-results");
  wrap.textContent = "";

  const rec = getDisplayedResultRecord();
  const isPrevious = Boolean(state.viewingPreviousResults && rec?.isPrevious);
  const res = rec?.result;
  const isSelect = Boolean(res && res.result_type === "select");

  $("btn-copy-results").hidden = !isSelect;
  $("btn-export-results-csv").hidden = !isSelect;
  $("btn-export-results-json").hidden = !isSelect;

  const canEditRows =
    isSelect &&
    !isPrevious &&
    Boolean(rec.tableSchema) &&
    rec.tableSchema.columns.some((c) => c.primary_key) &&
    !state.workspace?.readOnly;
  $("btn-add-row").hidden = !canEditRows;

  if (!isSelect) {
    if (rec?.failed) {
      const box = document.createElement("div");
      box.className = "results-failed-box";
      box.id = "current-failed-result";

      const h3 = document.createElement("h3");
      const locText = rec.line ? ` (Line ${rec.line}, Col ${rec.column || 1})` : "";
      h3.textContent = `Current execution failed${locText}`;

      const msg = document.createElement("p");
      msg.textContent = rec.title && rec.title !== "SQL execution failed"
        ? `${rec.title} ${rec.explanation || ""}`.trim()
        : rec.explanation || rec.summary || "Review the error details above or inspect the Statements tab.";

      box.append(h3, msg);

      if (rec.statement?.sql) {
        const pre = document.createElement("pre");
        pre.className = "insp-pre";
        pre.textContent = rec.statement.sql;
        box.appendChild(pre);
      }

      const actions = document.createElement("div");
      actions.className = "toolbar-group";
      if (state.previousResultSets.length > 0) {
        const prevBtn = document.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "ws-btn ws-btn-sm";
        prevBtn.id = "btn-view-prev-results";
        prevBtn.textContent = `View Previous Results (${state.previousResultSets.length})`;
        prevBtn.addEventListener("click", () => {
          state.viewingPreviousResults = true;
          state.activePreviousResultIndex = 0;
          renderResultSetTabs();
          renderResultsGrid();
        });
        actions.appendChild(prevBtn);
      }
      const stmtsBtn = document.createElement("button");
      stmtsBtn.type = "button";
      stmtsBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
      stmtsBtn.textContent = "Inspect Statements";
      stmtsBtn.addEventListener("click", () => switchResultTab("messages"));
      actions.appendChild(stmtsBtn);
      box.appendChild(actions);

      if (state.previousResultSets.length > 0) {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent =
          "Previous successful results are preserved separately above and do not come from this failed query.";
        box.appendChild(note);
      }

      wrap.appendChild(box);
      return;
    }

    const empty = document.createElement("div");
    empty.className = "results-empty";
    const h3 = document.createElement("h3");
    const p = document.createElement("p");
    if (rec?.cancelled) {
      h3.textContent = "Execution cancelled";
      p.textContent = rec.summary || "Previously committed statements remain safely saved.";
    } else if (res) {
      h3.textContent = `${res.command} completed`;
      p.textContent = `${res.message} (${res.affected_rows} row(s) affected).`;
    } else {
      h3.textContent = "Ready to execute SQL";
      p.textContent = "Run a statement in the editor above or pick a table in the left explorer.";
    }
    empty.append(h3, p);
    wrap.appendChild(empty);
    return;
  }

  if (isPrevious) {
    const stale = document.createElement("div");
    stale.className = "results-stale-banner";
    stale.id = "previous-results-banner";
    const textWrap = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = "Previous Result (read-only): ";
    const detail = document.createTextNode(
      `Showing rows from ${rec.originLabel || "an earlier successful query"}. Your latest execution ${state.lastResult?.cancelled ? "was cancelled" : "failed"} and returned no new rows.`
    );
    textWrap.append(strong, detail);
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "ws-btn ws-btn-sm";
    backBtn.id = "btn-back-to-failure";
    backBtn.textContent = state.lastResult?.cancelled ? "Back to Cancelled Status" : "Back to Current Failure";
    backBtn.addEventListener("click", () => {
      state.viewingPreviousResults = false;
      renderResultSetTabs();
      renderResultsGrid();
    });
    stale.append(textWrap, backBtn);
    wrap.appendChild(stale);
  }

  const allRows = res.rows || [];
  if (allRows.length === 0) {
    const empty = document.createElement("div");
    empty.className = "results-empty";
    const h3 = document.createElement("h3");
    h3.textContent = `0 matching rows (${res.columns.join(", ")})`;
    const p = document.createElement("p");
    p.textContent = "Query executed cleanly and returned an empty result set.";
    empty.append(h3, p);
    wrap.appendChild(empty);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(allRows.length / PAGE_SIZE));
  rec.page = Math.max(0, Math.min(rec.page, totalPages - 1));
  const startIdx = rec.page * PAGE_SIZE;
  let pageRows = allRows.slice(startIdx, startIdx + PAGE_SIZE);

  // Page-local sort (explicitly labeled so users never mistake it for a full-table ORDER BY)
  if (rec.sortCol >= 0 && rec.sortCol < res.columns.length) {
    const colIdx = rec.sortCol;
    const dir = rec.sortDir === "desc" ? -1 : 1;
    pageRows = [...pageRows].sort((a, b) => {
      const va = a[colIdx];
      const vb = b[colIdx];
      if (!va || va.type === "null") return 1;
      if (!vb || vb.type === "null") return -1;
      if (va.type === "integer" && vb.type === "integer") {
        const ba = BigInt(va.value);
        const bb = BigInt(vb.value);
        return ba < bb ? -dir : ba > bb ? dir : 0;
      }
      return String(va.value).localeCompare(String(vb.value)) * dir;
    });
  }

  const table = document.createElement("table");
  table.className = "grid-table";

  const thead = document.createElement("thead");
  const htr = document.createElement("tr");
  const numTh = document.createElement("th");
  numTh.scope = "col";
  numTh.className = "grid-rownum";
  numTh.textContent = "#";
  htr.appendChild(numTh);

  res.columns.forEach((col, idx) => {
    const th = document.createElement("th");
    th.scope = "col";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "grid-th-btn";
    const arrow = rec.sortCol === idx ? (rec.sortDir === "asc" ? " ↑" : " ↓") : "";
    btn.textContent = `${col}${arrow}`;
    const typeSpan = document.createElement("span");
    typeSpan.className = "grid-th-type";
    typeSpan.textContent = res.column_types?.[idx] || "";
    btn.appendChild(typeSpan);
    btn.title = "Sort currently loaded page (client-side)";
    btn.addEventListener("click", () => {
      if (rec.sortCol === idx) rec.sortDir = rec.sortDir === "asc" ? "desc" : "asc";
      else {
        rec.sortCol = idx;
        rec.sortDir = "asc";
      }
      renderResultsGrid();
    });
    th.appendChild(btn);
    htr.appendChild(th);
  });

  if (canEditRows) {
    const actTh = document.createElement("th");
    actTh.scope = "col";
    actTh.textContent = "Row";
    htr.appendChild(actTh);
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const pkIdx = canEditRows ? rec.tableSchema.columns.findIndex((c) => c.primary_key) : -1;
  const fullTableColumnsMatch =
    canEditRows &&
    res.columns.length === rec.tableSchema.columns.length &&
    res.columns.every((c, i) => c === rec.tableSchema.columns[i].name);

  pageRows.forEach((row, rOffset) => {
    const tr = document.createElement("tr");
    const rn = document.createElement("td");
    rn.className = "grid-rownum";
    rn.textContent = String(startIdx + rOffset + 1);
    tr.appendChild(rn);

    row.forEach((cell) => {
      const td = document.createElement("td");
      if (!cell || cell.type === "null") {
        const badge = document.createElement("span");
        badge.className = "cell-null";
        badge.textContent = "NULL";
        td.appendChild(badge);
      } else if (cell.type === "integer") {
        td.className = "cell-num";
        td.textContent = String(cell.value);
      } else if (cell.type === "boolean") {
        td.className = "cell-bool";
        td.textContent = cell.value ? "true" : "false";
      } else if (cell.value === "") {
        const emptySpan = document.createElement("span");
        emptySpan.className = "cell-empty";
        emptySpan.textContent = "(empty string)";
        td.appendChild(emptySpan);
      } else {
        td.textContent = String(cell.value);
        td.title = String(cell.value);
      }
      td.addEventListener("dblclick", async () => {
        try {
          await copyToClipboard(wireValueToPlainText(cell));
          $("results-summary").textContent = "Copied cell value to clipboard.";
        } catch {
          $("results-summary").textContent = "Clipboard copy unavailable; select text directly.";
        }
      });
      tr.appendChild(td);
    });

    if (canEditRows) {
      const actTd = document.createElement("td");
      if (fullTableColumnsMatch && pkIdx >= 0 && row[pkIdx] && row[pkIdx].type !== "null") {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
        editBtn.textContent = "Edit";
        editBtn.addEventListener("click", () => openRowEditor("edit", rec.tableSchema, row));

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", () => {
          const pkCol = rec.tableSchema.columns[pkIdx].name;
          const delSql = `DELETE FROM ${rec.tableSchema.name} WHERE ${pkCol} = ${formatWireLiteral(row[pkIdx])};`;
          openConfirm({
            title: `Delete row from ${rec.tableSchema.name}?`,
            message: "This executes a verified DELETE statement against the database.",
            detail: delSql,
            confirmLabel: "Delete Row",
            onConfirm: async () => {
              await executeEditorSql({ mode: "single", explicitSql: delSql });
              await browseTable(rec.tableSchema.name);
            },
          });
        });
        actTd.append(editBtn, delBtn);
      } else {
        actTd.textContent = "-";
      }
      tr.appendChild(actTd);
    }

    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);

  if (totalPages > 1 || rec.sortCol >= 0) {
    const pager = document.createElement("div");
    pager.className = "grid-pager";
    const info = document.createElement("span");
    const sortLabel =
      rec.sortCol >= 0
        ? ` · Page-local sort on ${res.columns[rec.sortCol]} (${rec.sortDir.toUpperCase()})`
        : "";
    info.textContent = `Showing rows ${startIdx + 1}..${Math.min(startIdx + PAGE_SIZE, allRows.length)} of ${allRows.length}${sortLabel}`;

    const btns = document.createElement("div");
    btns.className = "toolbar-group";
    if (totalPages > 1) {
      const prev = document.createElement("button");
      prev.type = "button";
      prev.className = "ws-btn ws-btn-sm";
      prev.textContent = "Previous";
      prev.disabled = rec.page === 0;
      prev.addEventListener("click", () => {
        rec.page--;
        renderResultsGrid();
      });

      const next = document.createElement("button");
      next.type = "button";
      next.className = "ws-btn ws-btn-sm";
      next.textContent = "Next";
      next.disabled = rec.page >= totalPages - 1;
      next.addEventListener("click", () => {
        rec.page++;
        renderResultsGrid();
      });
      btns.append(prev, next);
    }
    pager.append(info, btns);
    wrap.appendChild(pager);
  }
}

function persistenceLabel(code) {
  switch (code) {
    case "saved":
      return "Saved to IndexedDB";
    case "transaction_pending":
      return "Transaction pending";
    case "rolled_back":
      return "Rolled back";
    case "read_only":
      return "Read-only";
    default:
      return "Not saved";
  }
}

function renderMessagesPanel() {
  const panel = $("rpanel-messages");
  panel.textContent = "";
  if (state.lastMessages.length === 0) {
    const empty = document.createElement("div");
    empty.className = "results-empty";
    empty.textContent = "Individual statement results and execution logs appear here.";
    panel.appendChild(empty);
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "plan-view";
  state.lastMessages.forEach((run, runIdx) => {
    const card = document.createElement("div");
    card.className = "insp-card";
    const head = document.createElement("div");
    head.className = "panel-head";
    const title = document.createElement("span");
    title.className = "mono";
    title.textContent = `${runIdx === 0 ? "Latest Run" : "Previous Run"} · ${run.ts} · ${(run.mode || "run").replaceAll("_", " ")}`;
    const badge = document.createElement("span");
    badge.className = "exec-badge";
    badge.dataset.status = run.status || (run.ok ? "completed" : "failed");
    badge.textContent = run.rolledBack ? "Rolled back" : (run.status || (run.ok ? "Completed" : "Failed"));
    head.append(title, badge);

    const summary = document.createElement("div");
    summary.textContent = run.summary;
    card.append(head, summary);

    if (run.stoppedReason === "active_transaction") {
      const txNote = document.createElement("p");
      txNote.className = "field-hint";
      txNote.textContent =
        "Execution paused because an explicit transaction is active. RustDB does not continue running statements inside a failed transaction state; run ROLLBACK or COMMIT first.";
      card.appendChild(txNote);
    }

    const stmts = run.statements || [];
    if (stmts.length > 0) {
      const list = document.createElement("div");
      list.className = "stmt-run-list";
      for (const st of stmts) {
        const row = document.createElement("div");
        row.className = `stmt-run-card${st.status === "failed" ? " is-failed" : ""}`;
        row.dataset.stmtNumber = String(st.statementNumber);
        row.dataset.stmtStatus = st.status;

        const rHead = document.createElement("div");
        rHead.className = "stmt-run-head";

        const label = document.createElement("strong");
        label.className = "mono";
        label.textContent = `Statement ${st.statementNumber}: ${st.command} (line ${st.startLine})`;

        const stBadge = document.createElement("span");
        stBadge.className = "exec-badge";
        stBadge.dataset.status = st.rolledBack ? "rolled_back" : st.status;
        stBadge.textContent = st.rolledBack
          ? "Rolled back"
          : st.status === "not_executed"
            ? "Not executed"
            : st.status === "completed"
              ? "Success"
              : st.status === "failed"
                ? "Failed"
                : st.status === "cancelled"
                  ? "Cancelled"
                  : st.status;
        rHead.append(label, stBadge);

        const meta = document.createElement("div");
        meta.className = "stmt-run-meta";
        const parts = [];
        if (st.status === "completed") {
          if (st.result?.result_type === "select") parts.push(`${st.returnedRows} row(s) returned`);
          else parts.push(`${st.affectedRows} row(s) affected`);
          parts.push(`${st.durationMs} ms`);
          parts.push(persistenceLabel(st.persistence));
        } else if (st.status === "failed") {
          parts.push(`${st.durationMs} ms`);
          parts.push(persistenceLabel(st.persistence));
        } else if (st.status === "not_executed") {
          parts.push("Not executed");
        } else if (st.status === "cancelled") {
          parts.push("Cancelled before execution");
        }
        meta.textContent = parts.join(" · ");

        const sqlPre = document.createElement("pre");
        sqlPre.className = "insp-pre";
        sqlPre.textContent = st.sql;

        row.append(rHead, meta, sqlPre);

        if (st.error) {
          const errEl = document.createElement("div");
          errEl.className = "sql-diag-code";
          errEl.textContent = `[${st.error.code}] ${st.error.message}`;
          row.appendChild(errEl);
        }

        // Action row: view result set tab (for SELECT in latest run) or jump to statement in editor
        const actRow = document.createElement("div");
        actRow.className = "toolbar-group";
        if (runIdx === 0 && run.resultSetMap?.has(st.statementNumber)) {
          const rsIdx = run.resultSetMap.get(st.statementNumber);
          const viewBtn = document.createElement("button");
          viewBtn.type = "button";
          viewBtn.className = "ws-btn ws-btn-sm";
          viewBtn.textContent = run.resultSetsArePrevious
            ? `Open Previous Result ${rsIdx + 1}`
            : `Open Result ${rsIdx + 1}`;
          viewBtn.addEventListener("click", () => {
            if (run.resultSetsArePrevious) {
              state.viewingPreviousResults = true;
              state.activePreviousResultIndex = rsIdx;
            } else {
              state.viewingPreviousResults = false;
              state.activeResultSetIndex = rsIdx;
              state.lastResult = state.resultSets[rsIdx];
            }
            renderResultSetTabs();
            renderResultsGrid();
            switchResultTab("results");
          });
          actRow.appendChild(viewBtn);
        }
        if (typeof st.startOffset === "number") {
          const jumpBtn = document.createElement("button");
          jumpBtn.type = "button";
          jumpBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
          jumpBtn.textContent = `Highlight Line ${st.startLine}`;
          jumpBtn.addEventListener("click", () => {
            state.editor.setExecutionHighlight({ startLine: st.startLine, endLine: st.endLine }, "preview");
            state.editor.setCursorOffset(st.startOffset, { focus: true, scrollIntoView: true });
          });
          actRow.appendChild(jumpBtn);
        }
        if (actRow.childNodes.length) row.appendChild(actRow);

        list.appendChild(row);
      }
      card.appendChild(list);
    }

    wrap.appendChild(card);
  });
  panel.appendChild(wrap);
}

function renderVisualPlan() {
  const panel = $("rpanel-plan");
  panel.textContent = "";
  if (!state.lastPlan?.result) {
    const empty = document.createElement("div");
    empty.className = "results-empty";
    const h3 = document.createElement("h3");
    h3.textContent = "No execution plan captured yet";
    const p = document.createElement("p");
    p.textContent = "Click Explain in the toolbar or run EXPLAIN SELECT ... to inspect the real operator pipeline chosen by RustDB.";
    empty.append(h3, p);
    panel.appendChild(empty);
    return;
  }

  const { sql, result, engineMs } = state.lastPlan;
  const view = document.createElement("div");
  view.className = "plan-view";

  const header = document.createElement("div");
  header.className = "field-hint mono";
  header.textContent = `Actual RustDB EXPLAIN plan (${engineMs} ms, read-only) for: ${sql}`;
  view.appendChild(header);

  const pipeline = document.createElement("div");
  pipeline.className = "plan-pipeline";
  for (const row of result.rows || []) {
    const stepNo = wireValueToPlainText(row[0]);
    const op = wireValueToPlainText(row[1]);
    const detail = wireValueToPlainText(row[2]);
    const node = document.createElement("div");
    const isIndexed = /index/i.test(op);
    node.className = `plan-node${isIndexed ? " plan-node-index" : ""}`;

    const opEl = document.createElement("div");
    opEl.className = "plan-node-op";
    opEl.textContent = `${stepNo}. ${op}`;

    const detEl = document.createElement("div");
    detEl.className = "plan-node-detail";
    detEl.textContent = detail;

    node.append(opEl, detEl);
    pipeline.appendChild(node);
  }
  view.appendChild(pipeline);
  panel.appendChild(view);
}

/* ==========================================================================
   INSPECTOR (SCHEMA, TRACE, STORAGE, LIMITS)
   ========================================================================== */
async function refreshInspector() {
  if (!state.workspace) {
    renderInspectorContent();
    return;
  }
  try {
    const [inspectRes, storageStatus] = await Promise.all([
      state.client.getInspect(),
      state.client.getStorageStatus(),
    ]);
    state.lastInspect = { ...inspectRes, storageStatus };
  } catch (err) {
    state.lastInspect = { error: err.message };
  }
  renderInspectorContent();
}

function renderInspectorContent() {
  const box = $("inspector-content");
  box.textContent = "";

  const tab = state.activeInspectorTab;
  if (tab === "schema") {
    const tables = state.workspace?.tables || [];
    const target =
      tables.find((t) => t.name === state.selectedTable) || tables[0] || null;
    if (!target) {
      box.textContent = "No table schema available yet.";
      return;
    }
    const card = document.createElement("div");
    card.className = "insp-card";
    const h3 = document.createElement("h3");
    h3.textContent = `Table: ${target.name} (${target.row_count} rows)`;
    card.appendChild(h3);

    const dl = document.createElement("dl");
    dl.className = "insp-kv mono";
    for (const col of target.schema.columns) {
      const dt = document.createElement("dt");
      dt.textContent = col.name;
      const dd = document.createElement("dd");
      const flags = [col.data_type];
      if (col.primary_key) flags.push("PRIMARY KEY");
      if (!col.nullable && !col.primary_key) flags.push("NOT NULL");
      if (col.unique) flags.push("UNIQUE");
      if (col.default_value) flags.push(`DEFAULT ${col.default_value.value ?? "NULL"}`);
      if (col.check_sql) flags.push(`CHECK (${col.check_sql})`);
      if (col.foreign_key) {
        flags.push(`FK -> ${col.foreign_key.ref_table}.${col.foreign_key.ref_column}`);
      }
      dd.textContent = flags.join(" · ");
      dl.append(dt, dd);
    }
    card.appendChild(dl);

    const tableIndexes = (state.workspace?.status?.indexes || []).filter(
      (i) => i.table_name === target.name
    );
    if (tableIndexes.length > 0) {
      const idxHeading = document.createElement("h3");
      idxHeading.textContent = `Secondary Indexes (${tableIndexes.length})`;
      const idxDl = document.createElement("dl");
      idxDl.className = "insp-kv mono";
      for (const idx of tableIndexes) {
        idxDl.appendChild(
          kvPair(idx.name, `${idx.column_name}${idx.unique ? " · UNIQUE B-Tree" : " · B-Tree"}`)
        );
      }
      card.append(idxHeading, idxDl);
    }

    const ddl = serializeTableToSql(target.schema, []).trim();
    const copyDdl = document.createElement("button");
    copyDdl.type = "button";
    copyDdl.className = "ws-btn ws-btn-sm";
    copyDdl.textContent = "Copy CREATE TABLE DDL";
    copyDdl.addEventListener("click", async () => {
      await copyToClipboard(ddl);
      copyDdl.textContent = "Copied DDL";
      setTimeout(() => (copyDdl.textContent = "Copy CREATE TABLE DDL"), 1600);
    });
    card.appendChild(copyDdl);
    box.appendChild(card);
    return;
  }

  if (tab === "trace") {
    const trace = state.lastInspect?.last_trace;
    if (!trace) {
      box.textContent = "Run any SQL query to inspect its real lexer tokens, AST, and execution steps.";
      return;
    }
    const card = document.createElement("div");
    card.className = "insp-card";
    const h3 = document.createElement("h3");
    h3.textContent = "Execution Pipeline";
    const dl = document.createElement("dl");
    dl.className = "insp-kv mono";
    dl.append(
      kvPair("Tokens", String(trace.token_count)),
      kvPair("Rows scanned", String(trace.rows_scanned)),
      kvPair("Persisted write", trace.persisted_write ? "Yes (atomic)" : "No (read-only)")
    );
    const ol = document.createElement("ol");
    for (const step of trace.steps || []) {
      const li = document.createElement("li");
      li.textContent = step;
      ol.appendChild(li);
    }
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = "Raw AST JSON (advanced)";
    const pre = document.createElement("pre");
    pre.className = "insp-pre";
    pre.textContent = JSON.stringify(trace.ast, null, 2);
    det.append(sum, pre);

    card.append(h3, dl, ol, det);
    box.appendChild(card);
    return;
  }

  if (tab === "storage") {
    const insp = state.lastInspect?.inspection;
    const st = state.lastInspect?.storageStatus;
    const db = state.workspace?.database;

    const card = document.createElement("div");
    card.className = "insp-card";
    const h3 = document.createElement("h3");
    h3.textContent = "Browser Persistence & Quotas";
    const dl = document.createElement("dl");
    dl.className = "insp-kv mono";
    const est = st?.estimate;
    dl.append(
      kvPair("Adapter", st?.adapterName || "Unknown"),
      kvPair("Generation", db ? String(db.generation) : "-"),
      kvPair("Writer lock", st?.readOnly ? "Read-only" : st?.lockMechanism || "-"),
      kvPair("Origin usage", est?.usageBytes != null ? formatBytes(est.usageBytes) : "Not measured"),
      kvPair("Origin quota", est?.quotaBytes != null ? formatBytes(est.quotaBytes) : "Not measured"),
      kvPair("Browser persist()", est?.persisted === null ? "Not measured" : est.persisted ? "Granted" : "Best-effort")
    );
    const note = document.createElement("p");
    note.className = "field-hint";
    note.textContent =
      "Browser storage is origin-local and may be cleared by private browsing or site-data eviction. Requesting persistent storage is a browser hint, not a guarantee. Export .rdb backups regularly.";
    const actions = document.createElement("div");
    actions.className = "toolbar-group";
    const persistBtn = document.createElement("button");
    persistBtn.type = "button";
    persistBtn.className = "ws-btn ws-btn-sm";
    persistBtn.textContent = "Request Persist";
    persistBtn.addEventListener("click", async () => {
      const r = await state.client.requestPersist();
      persistBtn.textContent = r.granted ? "Persist Granted" : "Best-Effort Only";
      await refreshInspector();
    });
    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ws-btn ws-btn-primary ws-btn-sm";
    exportBtn.textContent = "Backup .rdb";
    exportBtn.addEventListener("click", () => exportActiveRdb());
    actions.append(persistBtn, exportBtn);
    card.append(h3, dl, note, actions);
    box.appendChild(card);

    if (insp) {
      const binCard = document.createElement("div");
      binCard.className = "insp-card";
      const bh = document.createElement("h3");
      bh.textContent = `Binary Snapshot (${insp.magic} v${insp.version})`;
      const bdl = document.createElement("dl");
      bdl.className = "insp-kv mono";
      bdl.append(
        kvPair("Total bytes", `${insp.total_bytes} B`),
        kvPair("Payload bytes", `${insp.payload_len} B`),
        kvPair("Tables", String(insp.table_count))
      );
      const hex = document.createElement("pre");
      hex.className = "insp-pre";
      hex.textContent = insp.header_hex;
      binCard.append(bh, bdl, hex);
      box.appendChild(binCard);
    }
    return;
  }

  if (tab === "limits") {
    const info = state.bridgeInfo;
    if (!info) return;
    const card = document.createElement("div");
    card.className = "insp-card";
    const h3 = document.createElement("h3");
    h3.textContent = `Engine v${info.engine_version} · Protocol v${info.bridge_protocol}`;
    const dl = document.createElement("dl");
    dl.className = "insp-kv mono";
    const lim = info.limits || {};
    dl.append(
      kvPair("Max SQL", formatBytes(lim.max_sql_bytes)),
      kvPair("Max tables", String(lim.max_tables)),
      kvPair("Max columns", String(lim.max_columns_per_table)),
      kvPair("Max rows/table", String(lim.max_rows_per_table)),
      kvPair("Max snapshot", formatBytes(lim.max_snapshot_bytes)),
      kvPair("WASM size", state.manifest ? formatBytes(state.manifest.wasmBytes) : "Not measured")
    );
    const capsTitle = document.createElement("h3");
    capsTitle.textContent = "Verified Capabilities";
    const capsPre = document.createElement("pre");
    capsPre.className = "insp-pre";
    capsPre.textContent = (info.capabilities || []).join("\n");
    card.append(h3, dl, capsTitle, capsPre);
    box.appendChild(card);
  }
}

function kvPair(label, val) {
  const frag = document.createDocumentFragment();
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = val;
  frag.append(dt, dd);
  return frag;
}

/* ==========================================================================
   DATABASE MANAGER, CREATE TABLE WIZARD, ROW EDITOR, IMPORT/EXPORT
   ========================================================================== */
function openDialog(id) {
  const dlg = $(id);
  if (!dlg || dlg.open) return;
  dlg._returnFocus = document.activeElement;
  dlg.showModal();
}

function closeDialog(id) {
  const dlg = $(id);
  if (!dlg) return;
  if (dlg.open) dlg.close();
  if (dlg._returnFocus && typeof dlg._returnFocus.focus === "function") {
    dlg._returnFocus.focus();
  }
}

async function openDatabaseManager() {
  state.databases = await state.client.listDatabases();
  renderDatabaseManagerList();
  openDialog("dlg-databases");
}

function renderDatabaseManagerList() {
  const ul = $("db-manager-list");
  ul.textContent = "";
  const activeId = state.workspace?.database?.id || null;

  if (state.databases.length === 0) {
    const li = document.createElement("li");
    li.className = "field-hint";
    li.textContent = "No databases stored yet. Create one above.";
    ul.appendChild(li);
    return;
  }

  for (const db of state.databases) {
    const li = document.createElement("li");
    li.className = `db-manager-item${db.id === activeId ? " is-active" : ""}`;

    const info = document.createElement("div");
    info.className = "db-manager-info";
    const strong = document.createElement("strong");
    strong.textContent = db.name;
    const meta = document.createElement("span");
    meta.className = "field-hint mono";
    meta.textContent = `${db.tableCount} table(s) · ${formatBytes(db.sizeBytes)} · gen ${db.generation} · ${db.storageFormat}`;
    info.append(strong, meta);

    const actions = document.createElement("div");
    actions.className = "db-manager-actions";

    if (db.id !== activeId) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "ws-btn ws-btn-primary ws-btn-sm";
      openBtn.textContent = "Open";
      openBtn.addEventListener("click", async () => {
        try {
          const ws = await state.client.openDatabase(db.id);
          await activateWorkspace(ws);
          closeDialog("dlg-databases");
        } catch (err) {
          if (err.category === "storage_corrupt") {
            closeDialog("dlg-databases");
            renderCorruptRecovery(err);
          } else {
            $("dlg-db-feedback").textContent = err.message;
          }
        }
      });
      actions.appendChild(openBtn);
    }

    const renBtn = document.createElement("button");
    renBtn.type = "button";
    renBtn.className = "ws-btn ws-btn-sm";
    renBtn.textContent = "Rename";
    renBtn.addEventListener("click", async () => {
      const next = window.prompt(`Rename database "${db.name}":`, db.name);
      if (!next || !next.trim() || next.trim() === db.name) return;
      try {
        const res = await state.client.renameDatabase(db.id, next.trim());
        state.databases = res.databases;
        if (db.id === activeId && state.workspace) {
          state.workspace.database = res.database;
          updateChromeFromWorkspace();
        }
        renderDatabaseManagerList();
        $("dlg-db-feedback").textContent = `Renamed to "${next.trim()}".`;
      } catch (err) {
        $("dlg-db-feedback").textContent = err.message;
      }
    });

    const dupBtn = document.createElement("button");
    dupBtn.type = "button";
    dupBtn.className = "ws-btn ws-btn-sm";
    dupBtn.textContent = "Duplicate";
    dupBtn.addEventListener("click", async () => {
      const next = window.prompt(`Name for duplicate of "${db.name}":`, `${db.name}_copy`);
      if (!next || !next.trim()) return;
      try {
        const res = await state.client.duplicateDatabase(db.id, next.trim());
        state.databases = res.databases;
        renderDatabaseManagerList();
        $("dlg-db-feedback").textContent = `Created independent copy "${next.trim()}".`;
      } catch (err) {
        $("dlg-db-feedback").textContent = err.message;
      }
    });

    const expBtn = document.createElement("button");
    expBtn.type = "button";
    expBtn.className = "ws-btn ws-btn-sm";
    expBtn.textContent = "Export";
    expBtn.addEventListener("click", async () => {
      const out = await state.client.exportRdb(db.id);
      downloadBlob(out.filename, out.bytes);
      $("dlg-db-feedback").textContent = `Exported ${out.filename} (${formatBytes(out.sizeBytes)}).`;
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "ws-btn ws-btn-danger ws-btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      openConfirm({
        title: `Delete database "${db.name}"?`,
        message:
          "This permanently removes this local database snapshot from browser IndexedDB. Type the exact database name below to confirm.",
        requireTypedMatch: db.name,
        exportBeforeDeleteDbId: db.id,
        confirmLabel: "Delete Database",
        onConfirm: async () => {
          const res = await state.client.deleteDatabase(db.id);
          state.databases = res.databases;
          if (db.id === activeId) {
            state.workspace = null;
            if (state.databases.length > 0) {
              const opened = await state.client.openDatabase(state.databases[0].id);
              await activateWorkspace(opened);
            } else {
              updateChromeFromWorkspace();
              renderTableTree();
              renderZeroInstallOnboarding();
            }
          }
          renderDatabaseManagerList();
        },
      });
    });

    actions.append(renBtn, dupBtn, expBtn, delBtn);
    li.append(info, actions);
    ul.appendChild(li);
  }
}

function openConfirm({
  title,
  message,
  detail = "",
  confirmLabel = "Confirm",
  requireTypedMatch = null,
  exportBeforeDeleteDbId = null,
  onConfirm,
}) {
  state.confirmContext = { onConfirm, requireTypedMatch, exportBeforeDeleteDbId };
  $("dlg-confirm-title").textContent = title;
  $("dlg-confirm-msg").textContent = message;
  $("dlg-confirm-detail").textContent = detail;
  $("dlg-confirm-detail").hidden = !detail;
  $("btn-confirm-ok").textContent = confirmLabel;

  const typeWrap = $("dlg-confirm-type-wrap");
  const typeInput = $("input-confirm-name");
  if (requireTypedMatch) {
    typeWrap.hidden = false;
    $("label-confirm-name").textContent = `Type "${requireTypedMatch}" to confirm deletion`;
    typeInput.value = "";
    $("btn-confirm-ok").disabled = true;
  } else {
    typeWrap.hidden = true;
    $("btn-confirm-ok").disabled = false;
  }

  $("btn-confirm-export-first").hidden = !exportBeforeDeleteDbId;
  openDialog("dlg-confirm");
}

function buildWizardDdl() {
  const tableName = $("wizard-table-name").value.trim();
  if (!isValidIdentifier(tableName)) {
    return { error: "Table name must start with a letter or underscore and use ASCII letters, digits, or _." };
  }
  if (state.wizardColumns.length === 0) {
    return { error: "Add at least one column." };
  }
  const seen = new Set();
  let pkCount = 0;
  const defs = [];
  for (const col of state.wizardColumns) {
    const cname = col.name.trim();
    if (!isValidIdentifier(cname)) {
      return { error: `Invalid column identifier "${col.name}".` };
    }
    const lowerKey = cname.toLowerCase();
    if (seen.has(lowerKey)) {
      return { error: `Duplicate column name "${cname}".` };
    }
    seen.add(lowerKey);
    if (col.primaryKey) pkCount++;
    if (pkCount > 1) {
      return { error: "RustDB supports at most one PRIMARY KEY column per table." };
    }
    const parts = [cname, col.type];
    if (col.primaryKey) parts.push("PRIMARY KEY");
    else {
      if (col.notNull) parts.push("NOT NULL");
      if (col.unique) parts.push("UNIQUE");
    }
    const defVal = String(col.defaultValue || "").trim();
    if (defVal) {
      if (col.type === "INTEGER") {
        if (!/^-?\d+$/.test(defVal)) {
          return { error: `DEFAULT value for INTEGER column "${cname}" must be a whole number.` };
        }
        parts.push(`DEFAULT ${defVal}`);
      } else if (col.type === "BOOLEAN") {
        const low = defVal.toLowerCase();
        if (low !== "true" && low !== "false") {
          return { error: `DEFAULT value for BOOLEAN column "${cname}" must be true or false.` };
        }
        parts.push(`DEFAULT ${low}`);
      } else {
        parts.push(`DEFAULT ${sqlQuoteText(defVal)}`);
      }
    }
    const checkExpr = String(col.checkExpr || "").trim();
    if (checkExpr) {
      if (checkExpr.includes(";")) {
        return { error: `CHECK expression on "${cname}" cannot contain semicolons.` };
      }
      parts.push(`CHECK (${checkExpr})`);
    }
    defs.push(parts.join(" "));
  }
  return { sql: `CREATE TABLE ${tableName} (\n    ${defs.join(",\n    ")}\n);`, error: null };
}

function renderWizardColumns() {
  const list = $("wizard-columns-list");
  list.textContent = "";

  state.wizardColumns.forEach((col, idx) => {
    const card = document.createElement("div");
    card.className = "wizard-col-card";

    const row = document.createElement("div");
    row.className = "wizard-col-row";

    const nameIn = document.createElement("input");
    nameIn.className = "ws-input mono";
    nameIn.type = "text";
    nameIn.value = col.name;
    nameIn.placeholder = "column_name";
    nameIn.setAttribute("aria-label", `Column ${idx + 1} name`);
    nameIn.addEventListener("input", () => {
      col.name = nameIn.value;
      updateWizardPreview();
    });

    const typeSel = document.createElement("select");
    typeSel.className = "ws-select";
    typeSel.setAttribute("aria-label", `Column ${idx + 1} type`);
    for (const t of ["INTEGER", "TEXT", "BOOLEAN"]) {
      const opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t;
      opt.selected = col.type === t;
      typeSel.appendChild(opt);
    }
    typeSel.addEventListener("change", () => {
      col.type = typeSel.value;
      updateWizardPreview();
    });

    const pkLbl = document.createElement("label");
    pkLbl.className = "check-inline";
    const pkCb = document.createElement("input");
    pkCb.type = "checkbox";
    pkCb.checked = col.primaryKey;
    pkCb.addEventListener("change", () => {
      if (pkCb.checked) {
        state.wizardColumns.forEach((c, i) => {
          c.primaryKey = i === idx;
        });
        col.notNull = true;
      } else {
        col.primaryKey = false;
      }
      renderWizardColumns();
    });
    pkLbl.append(pkCb, document.createTextNode("PK"));

    const nnLbl = document.createElement("label");
    nnLbl.className = "check-inline";
    const nnCb = document.createElement("input");
    nnCb.type = "checkbox";
    nnCb.checked = col.notNull || col.primaryKey;
    nnCb.disabled = col.primaryKey;
    nnCb.addEventListener("change", () => {
      col.notNull = nnCb.checked;
      updateWizardPreview();
    });
    nnLbl.append(nnCb, document.createTextNode("NOT NULL"));

    const uqLbl = document.createElement("label");
    uqLbl.className = "check-inline";
    const uqCb = document.createElement("input");
    uqCb.type = "checkbox";
    uqCb.checked = Boolean(col.unique) || col.primaryKey;
    uqCb.disabled = col.primaryKey;
    uqCb.addEventListener("change", () => {
      col.unique = uqCb.checked;
      updateWizardPreview();
    });
    uqLbl.append(uqCb, document.createTextNode("UNIQUE"));

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "ws-btn ws-btn-ghost ws-btn-sm";
    rmBtn.textContent = "Remove";
    rmBtn.disabled = state.wizardColumns.length <= 1;
    rmBtn.addEventListener("click", () => {
      state.wizardColumns.splice(idx, 1);
      renderWizardColumns();
    });

    row.append(nameIn, typeSel, pkLbl, nnLbl, uqLbl, rmBtn);

    const extra = document.createElement("div");
    extra.className = "wizard-col-extra";

    const defIn = document.createElement("input");
    defIn.className = "ws-input mono";
    defIn.type = "text";
    defIn.value = col.defaultValue || "";
    defIn.placeholder = "DEFAULT (optional, e.g. 0 or active)";
    defIn.setAttribute("aria-label", `Column ${idx + 1} default value`);
    defIn.addEventListener("input", () => {
      col.defaultValue = defIn.value;
      updateWizardPreview();
    });

    const chkIn = document.createElement("input");
    chkIn.className = "ws-input mono";
    chkIn.type = "text";
    chkIn.value = col.checkExpr || "";
    chkIn.placeholder = "CHECK (optional, e.g. age >= 0)";
    chkIn.setAttribute("aria-label", `Column ${idx + 1} CHECK constraint`);
    chkIn.addEventListener("input", () => {
      col.checkExpr = chkIn.value;
      updateWizardPreview();
    });

    extra.append(defIn, chkIn);
    card.append(row, extra);
    list.appendChild(card);
  });
  updateWizardPreview();
}

function updateWizardPreview() {
  const res = buildWizardDdl();
  $("wizard-ddl-preview").textContent = res.sql || "-- Fix schema validation errors above";
  $("wizard-error").textContent = res.error || "";
  $("wizard-error").hidden = !res.error;
}

function openRowEditor(mode, schema, existingRow = null) {
  const pkIdx = schema.columns.findIndex((c) => c.primary_key);
  if (mode === "edit" && pkIdx < 0) return;

  const fields = schema.columns.map((col, idx) => {
    const cell = existingRow ? existingRow[idx] : null;
    return {
      col,
      isNull: cell ? cell.type === "null" : col.nullable && !col.primary_key,
      value: cell && cell.type !== "null" ? String(cell.value) : col.data_type === "BOOLEAN" ? "false" : "",
    };
  });

  state.rowEditorContext = {
    mode,
    schema,
    pkIdx,
    originalPk: existingRow && pkIdx >= 0 ? existingRow[pkIdx] : null,
    fields,
  };
  $("dlg-row-title").textContent =
    mode === "add" ? `Add Row to ${schema.name}` : `Edit Row in ${schema.name}`;
  $("btn-row-editor-submit").textContent = mode === "add" ? "Insert Row" : "Update Row";
  renderRowEditorFields();
  openDialog("dlg-row-editor");
}

function buildRowEditorSql() {
  const ctx = state.rowEditorContext;
  if (!ctx) return { error: "No row context." };
  const literals = [];
  for (const f of ctx.fields) {
    if (f.isNull) {
      if (!f.col.nullable || f.col.primary_key) {
        return { error: `Column "${f.col.name}" cannot be NULL.` };
      }
      literals.push("NULL");
    } else if (f.col.data_type === "INTEGER") {
      if (!/^-?\d+$/.test(f.value.trim())) {
        return { error: `Column "${f.col.name}" requires an exact 64-bit integer.` };
      }
      literals.push(f.value.trim());
    } else if (f.col.data_type === "BOOLEAN") {
      literals.push(f.value === "true" ? "TRUE" : "FALSE");
    } else {
      if (String(f.value).includes("\0")) {
        return { error: `Column "${f.col.name}" cannot contain NUL (\\0) bytes.` };
      }
      literals.push(sqlQuoteText(f.value));
    }
  }
  if (ctx.mode === "add") {
    return { sql: `INSERT INTO ${ctx.schema.name} VALUES (${literals.join(", ")});`, error: null };
  }
  const sets = ctx.fields.map((f, i) => `${f.col.name} = ${literals[i]}`);
  const pkCol = ctx.schema.columns[ctx.pkIdx].name;
  return {
    sql: `UPDATE ${ctx.schema.name} SET ${sets.join(", ")} WHERE ${pkCol} = ${formatWireLiteral(ctx.originalPk)};`,
    error: null,
  };
}

function renderRowEditorFields() {
  const ctx = state.rowEditorContext;
  const wrap = $("row-editor-fields");
  wrap.textContent = "";

  ctx.fields.forEach((f, idx) => {
    const group = document.createElement("div");
    group.className = "field-group";
    const rowTop = document.createElement("div");
    rowTop.className = "panel-head";

    const lbl = document.createElement("label");
    lbl.setAttribute("for", `row-field-${idx}`);
    lbl.textContent = `${f.col.name} (${f.col.data_type}${f.col.primary_key ? " · PK" : ""})`;
    rowTop.appendChild(lbl);

    if (f.col.nullable && !f.col.primary_key) {
      const nullLbl = document.createElement("label");
      nullLbl.className = "check-inline";
      const nullCb = document.createElement("input");
      nullCb.type = "checkbox";
      nullCb.checked = f.isNull;
      nullCb.addEventListener("change", () => {
        f.isNull = nullCb.checked;
        renderRowEditorFields();
      });
      nullLbl.append(nullCb, document.createTextNode("Set NULL"));
      rowTop.appendChild(nullLbl);
    }

    let control;
    if (f.col.data_type === "BOOLEAN") {
      control = document.createElement("select");
      control.className = "ws-select";
      for (const optVal of ["true", "false"]) {
        const o = document.createElement("option");
        o.value = optVal;
        o.textContent = optVal;
        o.selected = f.value === optVal;
        control.appendChild(o);
      }
      control.addEventListener("change", () => {
        f.value = control.value;
        updateRowEditorPreview();
      });
    } else {
      control = document.createElement("input");
      control.className = "ws-input mono";
      control.type = "text";
      control.value = f.value;
      control.addEventListener("input", () => {
        f.value = control.value;
        updateRowEditorPreview();
      });
    }
    control.id = `row-field-${idx}`;
    control.disabled = f.isNull;

    group.append(rowTop, control);
    wrap.appendChild(group);
  });
  updateRowEditorPreview();
}

function updateRowEditorPreview() {
  const res = buildRowEditorSql();
  $("row-editor-sql-preview").textContent = res.sql || "-- Fix field validation above";
  $("row-editor-error").textContent = res.error || "";
  $("row-editor-error").hidden = !res.error;
}

/* ==========================================================================
   EXPORT / IMPORT (.rdb & CSV)
   ========================================================================== */
async function exportActiveRdb() {
  if (!state.workspace) return;
  const out = await state.client.exportRdb(state.workspace.database.id);
  downloadBlob(out.filename, out.bytes);
  $("results-summary").textContent = `Downloaded verified RUSTDB01 backup ${out.filename} (${formatBytes(out.sizeBytes)}).`;
}

async function exportDatabaseSql() {
  if (!state.workspace) return;
  const chunks = [];
  for (const t of state.workspace.tables || []) {
    const res = await state.client.execute({ sql: `SELECT * FROM ${t.name};`, mode: "single" });
    chunks.push(serializeTableToSql(t.schema, res.result?.rows || []));
  }
  const slug = sanitizeIdentifier(state.workspace.database.name, "rustdb");
  downloadBlob(`${slug}.sql`, chunks.join("\n"), "text/sql;charset=utf-8");
  $("io-feedback").textContent = `Exported ${slug}.sql (${chunks.length} table(s)).`;
}

async function handleRdbFileSelect(file) {
  $("io-feedback").textContent = "";
  $("rdb-preview-box").hidden = true;
  state.pendingRdbImport = null;
  if (!file) return;

  const MAX_RDB_IMPORT_BYTES = 32 * 1024 * 1024;
  if (file.size > MAX_RDB_IMPORT_BYTES) {
    $("io-feedback").textContent = `Snapshot rejected: file size (${formatBytes(file.size)}) exceeds the 32 MiB RustDB snapshot limit.`;
    return;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const inspected = await state.client.inspectRdb(bytes);
    state.pendingRdbImport = { bytes, filename: file.name, inspected };
    const info = inspected.inspection;
    $("rdb-preview-text").textContent =
      `File: ${file.name} (${formatBytes(bytes.length)})\n` +
      `Format: ${info.magic} v${info.version} · ${info.table_count} table(s)\n` +
      `Tables: ${(inspected.tables || []).map((t) => `${t.name} (${t.row_count} rows)`).join(", ") || "(empty)"}`;
    const suggested = file.name.replace(/\.rdb$/i, "") || "imported_db";
    $("input-rdb-import-name").value = `${suggested}_${Date.now().toString(36).slice(-3)}`;
    $("btn-rdb-import-replace").disabled = !state.workspace || state.workspace.readOnly;
    $("rdb-preview-box").hidden = false;
  } catch (err) {
    $("io-feedback").textContent = `Snapshot rejected: ${err.message}`;
  }
}

function inferColumnType(values, nullToken) {
  let sawInt = false;
  let sawBool = false;
  for (const raw of values) {
    if (raw === "" || raw === nullToken) continue;
    if (/^-?\d+$/.test(raw.trim())) {
      sawInt = true;
    } else if (/^(true|false)$/i.test(raw.trim())) {
      sawBool = true;
    } else {
      return "TEXT";
    }
  }
  if (sawInt && !sawBool) return "INTEGER";
  if (sawBool && !sawInt) return "BOOLEAN";
  return "TEXT";
}

function parseAndPreviewCsv(rawText, filename = "imported.csv") {
  $("io-feedback").textContent = "";
  if (typeof rawText === "string" && rawText.length > 8 * 1024 * 1024) {
    $("io-feedback").textContent = "CSV exceeds the 8 MiB browser import safety cap. Split the file into smaller imports.";
    $("csv-preview-box").hidden = true;
    return;
  }
  if (typeof rawText === "string" && rawText.includes("\0")) {
    $("io-feedback").textContent = "CSV contains NUL (\\0) bytes, which RustDB rejects in TEXT values.";
    $("csv-preview-box").hidden = true;
    return;
  }
  const delimRaw = $("select-csv-delim").value;
  const delimiter = delimRaw === "\\t" ? "\t" : delimRaw;
  const hasHeader = $("chk-csv-header").checked;
  const nullToken = $("input-csv-null").value;

  try {
    const { rows, truncated } = parseCsv(rawText, { delimiter, maxRows: 10001 });
    if (rows.length === 0) {
      $("io-feedback").textContent = "CSV file contains no rows.";
      $("csv-preview-box").hidden = true;
      return;
    }
    const headers = hasHeader
      ? rows[0].map((h, i) => sanitizeIdentifier(h, `col_${i + 1}`))
      : rows[0].map((_, i) => `col_${i + 1}`);
    // Ensure unique sanitized column names
    const used = new Set();
    const uniqueHeaders = headers.map((h, i) => {
      let cand = h;
      while (used.has(cand)) cand = `${h}_${i + 1}`;
      used.add(cand);
      return cand;
    });
    const dataRows = hasHeader ? rows.slice(1) : rows;
    if (dataRows.length > 10000) {
      $("io-feedback").textContent =
        "CSV exceeds the 10,000-row table cap enforced by RustDB. Split the file into smaller imports.";
      $("csv-preview-box").hidden = true;
      return;
    }

    const columns = uniqueHeaders.map((name, idx) => ({
      name,
      type: inferColumnType(
        dataRows.slice(0, 50).map((r) => r[idx] ?? ""),
        nullToken
      ),
      primaryKey: idx === 0,
    }));

    state.pendingCsvImport = { rawText, filename, columns, dataRows, nullToken };
    $("input-csv-table").value = sanitizeIdentifier(filename.replace(/\.(csv|tsv|txt)$/i, ""), "csv_import");

    const mapWrap = $("csv-columns-map");
    mapWrap.textContent = "";
    columns.forEach((c, idx) => {
      const row = document.createElement("div");
      row.className = "onboarding-form-row";
      const lbl = document.createElement("span");
      lbl.className = "mono";
      lbl.textContent = c.name;
      const sel = document.createElement("select");
      sel.className = "ws-select ws-select-sm";
      sel.setAttribute("aria-label", `Column ${c.name} type`);
      for (const t of ["INTEGER", "TEXT", "BOOLEAN"]) {
        const o = document.createElement("option");
        o.value = t;
        o.textContent = t;
        o.selected = c.type === t;
        sel.appendChild(o);
      }
      sel.addEventListener("change", () => {
        c.type = sel.value;
      });
      const pk = document.createElement("label");
      pk.className = "check-inline";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = c.primaryKey;
      cb.addEventListener("change", () => {
        columns.forEach((x, j) => (x.primaryKey = cb.checked && j === idx));
        parseAndPreviewCsv(rawText, filename);
      });
      pk.append(cb, document.createTextNode("PK"));
      row.append(lbl, sel, pk);
      mapWrap.appendChild(row);
    });

    const previewLines = [
      `Detected ${dataRows.length} data row(s) x ${columns.length} column(s)${truncated ? " (capped)" : ""}`,
      ...dataRows.slice(0, 5).map((r, i) => `Row ${i + 1}: ${r.join(" | ")}`),
    ];
    $("csv-preview-text").textContent = previewLines.join("\n");
    $("csv-preview-box").hidden = false;
  } catch (err) {
    $("io-feedback").textContent = err.message;
    $("csv-preview-box").hidden = true;
  }
}

async function commitPendingCsvImport() {
  const pending = state.pendingCsvImport;
  if (!pending || !state.workspace) return;
  const tableName = $("input-csv-table").value.trim().toLowerCase();
  if (!isValidIdentifier(tableName)) {
    $("io-feedback").textContent = "Enter a valid ASCII table name (letters, digits, underscores).";
    return;
  }

  const colDefs = pending.columns.map((c) => `${c.name} ${c.type}${c.primaryKey ? " PRIMARY KEY" : ""}`);
  const stmts = [`CREATE TABLE ${tableName} (${colDefs.join(", ")});`];

  for (let rIdx = 0; rIdx < pending.dataRows.length; rIdx++) {
    const row = pending.dataRows[rIdx];
    const vals = [];
    for (let cIdx = 0; cIdx < pending.columns.length; cIdx++) {
      const col = pending.columns[cIdx];
      const raw = row[cIdx] ?? "";
      const isNull = raw === pending.nullToken || (raw === "" && col.type !== "TEXT");
      if (isNull) {
        vals.push("NULL");
      } else if (col.type === "INTEGER") {
        if (!/^-?\d+$/.test(raw.trim())) {
          $("io-feedback").textContent = `Row ${rIdx + 1}, column "${col.name}": expected INTEGER, got "${raw}". No rows imported.`;
          return;
        }
        vals.push(raw.trim());
      } else if (col.type === "BOOLEAN") {
        if (!/^(true|false)$/i.test(raw.trim())) {
          $("io-feedback").textContent = `Row ${rIdx + 1}, column "${col.name}": expected BOOLEAN (true/false), got "${raw}". No rows imported.`;
          return;
        }
        vals.push(raw.trim().toUpperCase());
      } else {
        if (String(raw).includes("\0")) {
          $("io-feedback").textContent = `Row ${rIdx + 1}, column "${col.name}": NUL (\\0) bytes are not allowed in TEXT values. No rows imported.`;
          return;
        }
        vals.push(sqlQuoteText(raw));
      }
    }
    stmts.push(`INSERT INTO ${tableName} VALUES (${vals.join(", ")});`);
  }

  const fullSql = stmts.join("\n");
  if (stmts.length > 20000 || new TextEncoder().encode(fullSql).length > 4 * 1024 * 1024) {
    $("io-feedback").textContent =
      "Generated CSV import script exceeds RustDB's 4 MiB / 20,000-statement atomic script limit. Split the file into smaller batches.";
    return;
  }

  $("btn-csv-commit").disabled = true;
  try {
    await executeEditorSql({ mode: "script_atomic", explicitSql: fullSql });
    closeDialog("dlg-io");
    await browseTable(tableName);
  } catch (err) {
    $("io-feedback").textContent = `CSV import rolled back: ${err.message}`;
  } finally {
    $("btn-csv-commit").disabled = false;
  }
}

/* ==========================================================================
   COMMAND PALETTE, SHORTCUTS EDITOR, RESIZERS & WORKSPACE SYNC
   ========================================================================== */
function saveCurrentQuery() {
  const sql = state.editor.getValue().trim();
  if (!sql) return;
  const name = window.prompt("Save query as:", getActiveTab().title);
  if (!name || !name.trim()) return;
  state.savedQueries.unshift({ id: `sq_${Date.now().toString(36)}`, name: name.trim(), sql });
  if (state.savedQueries.length > 30) state.savedQueries.length = 30;
  saveJson(SAVED_KEY, state.savedQueries);
  renderSavedQueries();
  $("results-summary").textContent = `Saved query "${name.trim()}" locally.`;
}

function handleEditorShortcut(action) {
  switch (action) {
    case "run":
      executeSqlMode({ mode: EXECUTION_MODES.AUTO });
      break;
    case "runScript":
      executeSqlMode({ mode: EXECUTION_MODES.SCRIPT });
      break;
    case "runLine":
      executeSqlMode({ mode: EXECUTION_MODES.CURRENT_LINE });
      break;
    case "runAndAdvance":
      executeSqlMode({ mode: EXECUTION_MODES.RUN_AND_ADVANCE });
      break;
    case "format":
      formatEditorSql();
      break;
    case "save":
      saveCurrentQuery();
      break;
    default:
      break;
  }
}

function getCommands() {
  const s = state.prefs.shortcuts;
  return [
    { label: `Run Current Statement / Selection (${formatShortcutLabel(s.run)})`, action: () => executeSqlMode({ mode: EXECUTION_MODES.AUTO }) },
    { label: "Run Selected SQL", action: () => executeSqlMode({ mode: EXECUTION_MODES.SELECTION }) },
    { label: `Run Current Line (${formatShortcutLabel(s.runLine)})`, action: () => executeSqlMode({ mode: EXECUTION_MODES.CURRENT_LINE }) },
    { label: `Run Entire Script (${formatShortcutLabel(s.runScript)})`, action: () => executeSqlMode({ mode: EXECUTION_MODES.SCRIPT }) },
    { label: "Run From Cursor", action: () => executeSqlMode({ mode: EXECUTION_MODES.FROM_CURSOR }) },
    { label: "Run Until Cursor", action: () => executeSqlMode({ mode: EXECUTION_MODES.UNTIL_CURSOR }) },
    { label: `Run and Advance (${formatShortcutLabel(s.runAndAdvance)})`, action: () => executeSqlMode({ mode: EXECUTION_MODES.RUN_AND_ADVANCE }) },
    { label: "Run Entire Script in Transaction (all-or-nothing)", action: () => executeSqlMode({ mode: EXECUTION_MODES.SCRIPT, errorPolicyOverride: SCRIPT_ERROR_POLICIES.TRANSACTIONAL }) },
    { label: `Format SQL (${formatShortcutLabel(s.format)})`, action: () => formatEditorSql() },
    { label: `Save Query (${formatShortcutLabel(s.save)})`, action: () => saveCurrentQuery() },
    { label: "Explain Current SQL Statement", action: () => executeSqlMode({ mode: EXECUTION_MODES.AUTO, explainWrap: true }) },
    { label: "Open Database Manager (create, rename, switch, delete)", action: () => openDatabaseManager() },
    { label: "Create Table Wizard", action: () => openCreateTableWizard() },
    { label: "Import / Export (.rdb backup & CSV import)", action: () => openDialog("dlg-io") },
    { label: "Export Active Database (.rdb backup)", action: () => exportActiveRdb() },
    { label: "Toggle Engine & Storage Inspector", action: () => toggleInspector() },
    { label: "Toggle Light / Dark Theme", action: () => toggleTheme() },
    { label: "Open Workbench Settings & Shortcuts", action: () => openDialog("dlg-settings") },
  ];
}

const SHORTCUT_FIELDS = [
  { key: "run", label: "Run selection or current statement" },
  { key: "runScript", label: "Run entire script" },
  { key: "runLine", label: "Run current line" },
  { key: "runAndAdvance", label: "Run statement and advance" },
  { key: "save", label: "Save query" },
  { key: "autocomplete", label: "Show autocomplete" },
  { key: "format", label: "Format SQL" },
  { key: "commandPalette", label: "Command palette" },
];

function renderShortcutsEditor() {
  const wrap = $("shortcuts-editor");
  if (!wrap) return;
  wrap.textContent = "";
  const feedback = $("shortcuts-feedback");

  for (const field of SHORTCUT_FIELDS) {
    const row = document.createElement("div");
    row.className = "shortcut-row";
    const lbl = document.createElement("label");
    lbl.setAttribute("for", `shortcut-input-${field.key}`);
    lbl.textContent = field.label;

    const inp = document.createElement("input");
    inp.id = `shortcut-input-${field.key}`;
    inp.className = "ws-input ws-input-sm mono";
    inp.type = "text";
    inp.maxLength = 32;
    inp.value = state.prefs.shortcuts[field.key] || DEFAULT_SHORTCUTS[field.key];
    inp.addEventListener("change", () => {
      const next = inp.value.trim();
      if (!next || !/^(?:(?:Mod|Ctrl|Cmd|Meta|Shift|Alt|Option)\+)+[A-Za-z0-9]+$/i.test(next)) {
        feedback.textContent = `Invalid shortcut "${next}". Use formats like Mod+Enter, Alt+Enter, or Mod+Shift+F.`;
        inp.value = state.prefs.shortcuts[field.key];
        return;
      }
      const conflict = SHORTCUT_FIELDS.find(
        (f) => f.key !== field.key && (state.prefs.shortcuts[f.key] || "").toLowerCase() === next.toLowerCase()
      );
      if (conflict) {
        feedback.textContent = `Shortcut "${next}" conflicts with "${conflict.label}". Choose a distinct shortcut.`;
        inp.value = state.prefs.shortcuts[field.key];
        return;
      }
      state.prefs.shortcuts[field.key] = next;
      persistPrefs();
      state.editor.setShortcuts(state.prefs.shortcuts);
      syncShortcutHintsUi();
      feedback.textContent = `Updated "${field.label}" to ${formatShortcutLabel(next)}.`;
    });

    row.append(lbl, inp);
    wrap.appendChild(row);
  }
}

function renderCommandPalette(filter = "") {
  const list = $("palette-list");
  list.textContent = "";
  const q = filter.trim().toLowerCase();
  const matches = getCommands().filter((c) => !q || c.label.toLowerCase().includes(q));
  if (!matches.length) {
    const li = document.createElement("li");
    li.className = "field-hint";
    li.textContent = "No matching commands.";
    list.appendChild(li);
    return;
  }
  for (const cmd of matches) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-item-btn";
    btn.textContent = cmd.label;
    btn.addEventListener("click", () => {
      closeDialog("dlg-palette");
      cmd.action();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
}

function openCreateTableWizard({ prefillTableName = "", replaceRange = null, minimal = false } = {}) {
  if (!state.workspace || state.workspace.readOnly) return;
  state.wizardReplaceRange = replaceRange;
  $("wizard-table-name").value = prefillTableName || "";
  state.wizardColumns = minimal
    ? [{ name: "id", type: "INTEGER", primaryKey: true, notNull: true, unique: false, defaultValue: "", checkExpr: "" }]
    : [
        { name: "id", type: "INTEGER", primaryKey: true, notNull: true, unique: false, defaultValue: "", checkExpr: "" },
        { name: "title", type: "TEXT", primaryKey: false, notNull: true, unique: false, defaultValue: "", checkExpr: "" },
      ];
  renderWizardColumns();
  openDialog("dlg-create-table");
  if (prefillTableName) {
    $("btn-wizard-add-col").focus();
  } else {
    $("wizard-table-name").focus();
  }
}

function toggleInspector(forceState = null) {
  state.inspectorOpen = forceState !== null ? forceState : !state.inspectorOpen;
  $("ide-inspector").classList.toggle("is-collapsed", !state.inspectorOpen);
  $("inspector-resizer").hidden = !state.inspectorOpen;
  $("btn-toggle-inspector").setAttribute("aria-expanded", String(state.inspectorOpen));
  if (state.inspectorOpen) {
    refreshInspector();
  }
}

async function reloadActiveDb() {
  if (!state.workspace) return;
  try {
    const ws = await state.client.reloadActive();
    await activateWorkspace(ws);
  } catch (err) {
    if (err.category === "storage_corrupt") renderCorruptRecovery(err);
    else showWorkspaceBanner(err.message, "error");
  }
}

async function takeWriteControl() {
  if (!state.workspace) return;
  try {
    const ws = await state.client.takeWriterLock();
    await activateWorkspace(ws);
    if (ws.readOnly) {
      showWorkspaceBanner(
        "Another tab still holds the exclusive writer lock for this database. Close that tab first, then click Take Write Control again.",
        "warn",
        [{ label: "Try Again", primary: true, onClick: () => takeWriteControl() }]
      );
    }
  } catch (err) {
    showWorkspaceBanner(err.message, "error");
  }
}

function wireResizers() {
  // Left Sidebar horizontal resize (mouse + ArrowLeft/ArrowRight)
  const sbResizer = $("sidebar-resizer");
  let sbWidth = 248;
  const applySb = (w) => {
    sbWidth = Math.max(200, Math.min(360, w));
    document.documentElement.style.setProperty("--sidebar-w", `${sbWidth}px`);
    sbResizer.setAttribute("aria-valuenow", String(sbWidth));
  };
  sbResizer.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = sbWidth;
    const onMove = (e) => applySb(startW + (e.clientX - startX));
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  sbResizer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      applySb(sbWidth + 16);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      applySb(sbWidth - 16);
    }
  });

  // Editor / Results vertical split resize (mouse + ArrowUp/ArrowDown)
  const spResizer = $("split-resizer");
  let splitPct = 45;
  const applySplit = (pct) => {
    splitPct = Math.max(20, Math.min(80, pct));
    document.documentElement.style.setProperty("--editor-split", `${splitPct}%`);
    spResizer.setAttribute("aria-valuenow", String(Math.round(splitPct)));
  };
  spResizer.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    const rect = $("active-workbench").getBoundingClientRect();
    const onMove = (e) => applySplit(((e.clientY - rect.top - 40) / Math.max(200, rect.height - 40)) * 100);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  spResizer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      applySplit(splitPct + 5);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      applySplit(splitPct - 5);
    }
  });

  // Right Inspector resize
  const inResizer = $("inspector-resizer");
  let inWidth = 320;
  const applyIn = (w) => {
    inWidth = Math.max(260, Math.min(440, w));
    document.documentElement.style.setProperty("--inspector-w", `${inWidth}px`);
    inResizer.setAttribute("aria-valuenow", String(inWidth));
  };
  inResizer.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = inWidth;
    const onMove = (e) => applyIn(startW - (e.clientX - startX));
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  inResizer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      applyIn(inWidth + 16);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      applyIn(inWidth - 16);
    }
  });
}

/* ==========================================================================
   EVENT WIRING & BOOT SEQUENCE
   ========================================================================== */
function wireEvents() {
  // Collapse sidebar by default on narrow viewports (< 820px) so editor gets full width
  const narrowMq = window.matchMedia("(max-width: 820px)");
  const syncSidebarForViewport = () => {
    if (narrowMq.matches) {
      $("ide-sidebar").classList.add("is-collapsed");
      $("btn-toggle-sidebar").setAttribute("aria-expanded", "false");
    }
  };
  syncSidebarForViewport();
  narrowMq.addEventListener("change", syncSidebarForViewport);

  $("btn-toggle-sidebar").addEventListener("click", () => {
    const collapsed = $("ide-sidebar").classList.toggle("is-collapsed");
    $("btn-toggle-sidebar").setAttribute("aria-expanded", String(!collapsed));
  });

  $("btn-db-picker").addEventListener("click", () => openDatabaseManager());
  $("btn-new-table").addEventListener("click", () => openCreateTableWizard());
  $("btn-sidebar-new-table").addEventListener("click", () => openCreateTableWizard());
  $("btn-refresh-catalog").addEventListener("click", () => reloadActiveDb());
  $("btn-import-export").addEventListener("click", () => openDialog("dlg-io"));
  $("btn-toggle-inspector").addEventListener("click", () => toggleInspector());
  $("btn-close-inspector").addEventListener("click", () => toggleInspector(false));
  $("btn-settings").addEventListener("click", () => openDialog("dlg-settings"));
  $("btn-theme-toggle").addEventListener("click", () => toggleTheme());

  $("btn-command-palette").addEventListener("click", () => {
    $("input-palette").value = "";
    renderCommandPalette("");
    openDialog("dlg-palette");
    $("input-palette").focus();
  });
  $("input-palette").addEventListener("input", () => renderCommandPalette($("input-palette").value));

  // Editor toolbar & execution mode dropdown
  $("btn-run-sql").addEventListener("click", () => executeSqlMode({ mode: EXECUTION_MODES.AUTO }));
  $("btn-run-script").addEventListener("click", () => executeSqlMode({ mode: EXECUTION_MODES.SCRIPT }));
  $("btn-stop-sql").addEventListener("click", () => stopRunningQuery());
  $("btn-explain-sql").addEventListener("click", () =>
    executeSqlMode({ mode: EXECUTION_MODES.AUTO, explainWrap: true })
  );
  $("btn-format-sql").addEventListener("click", () => formatEditorSql());
  $("btn-autocomplete").addEventListener("click", () => {
    state.editor.focus();
    state.editor.openAutocomplete(true);
  });

  const runModeBtn = $("btn-run-mode-menu");
  const runModeMenu = $("run-mode-menu");
  runModeBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const opening = runModeMenu.hidden;
    if (opening) {
      syncToolbarForSelection({
        ...state.editor.getSelection(),
        statements: state.editor.getStatements(),
        activeStatement: state.editor.activeStatement,
      });
      runModeMenu.hidden = false;
      runModeBtn.setAttribute("aria-expanded", "true");
      const firstEnabled = runModeMenu.querySelector("button:not(:disabled)");
      if (firstEnabled) firstEnabled.focus();
    } else {
      closeRunModeMenu();
    }
  });
  runModeMenu.addEventListener("keydown", (ev) => {
    const items = Array.from(runModeMenu.querySelectorAll("button:not(:disabled)"));
    const cur = items.indexOf(document.activeElement);
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeRunModeMenu();
      runModeBtn.focus();
    } else if (ev.key === "ArrowDown" && items.length) {
      ev.preventDefault();
      items[(cur + 1) % items.length].focus();
    } else if (ev.key === "ArrowUp" && items.length) {
      ev.preventDefault();
      items[(cur - 1 + items.length) % items.length].focus();
    }
  });
  document.querySelectorAll("[data-exec-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.execMode;
      closeRunModeMenu();
      executeSqlMode({ mode });
    });
  });
  document.addEventListener("click", (ev) => {
    if (!runModeMenu.hidden && !$("split-run-group").contains(ev.target)) {
      closeRunModeMenu();
    }
  });

  // Script error handling policy sync (toolbar + Settings)
  const syncPolicy = (val) => {
    state.prefs.scriptErrorPolicy = val;
    $("select-script-policy").value = val;
    $("select-settings-script-policy").value = val;
    persistPrefs();
  };
  syncPolicy(state.prefs.scriptErrorPolicy || SCRIPT_ERROR_POLICIES.STOP_ON_ERROR);
  $("select-script-policy").addEventListener("change", () => syncPolicy($("select-script-policy").value));
  $("select-settings-script-policy").addEventListener("change", () =>
    syncPolicy($("select-settings-script-policy").value)
  );

  // Beginner-friendly diagnostic actions (never auto-execute on Apply Fix!)
  $("btn-dismiss-diag").addEventListener("click", () => hideSqlDiagnostic());
  $("btn-diag-jump").addEventListener("click", () => {
    if (state.lastDiagnostic?.location) {
      state.editor.setErrorLocation(state.lastDiagnostic.location, { focus: true });
    }
  });
  $("btn-diag-apply-fix").addEventListener("click", () => {
    const fix = state.lastDiagnostic?.applyFix;
    if (!fix) return;
    state.editor.replaceRange(fix.startOffset, fix.endOffset, fix.replacement);
    hideSqlDiagnostic();
    $("results-summary").textContent = "Applied suggested fix to editor (not executed automatically). Review and click Run.";
  });
  $("btn-diag-copy-fix").addEventListener("click", async () => {
    const sql = state.lastDiagnostic?.suggestedSql;
    if (!sql) return;
    try {
      await copyToClipboard(sql);
      $("btn-diag-copy-fix").textContent = "Copied";
      setTimeout(() => ($("btn-diag-copy-fix").textContent = "Copy Example"), 1400);
    } catch {
      $("results-summary").textContent = "Clipboard copy denied by browser.";
    }
  });
  $("btn-diag-extra-action").addEventListener("click", () => {
    const act = state.lastDiagnostic?.action;
    if (!act) return;
    if (act.kind === "define_columns") {
      openCreateTableWizard({
        prefillTableName: act.tableName || "",
        replaceRange: act.replaceRange || null,
        minimal: true,
      });
    } else if (act.kind === "run_enclosing_statement" && act.statement) {
      hideSqlDiagnostic();
      executeSqlMode({ explicitStatement: act.statement, historyMode: EXECUTION_MODES.CURRENT_STATEMENT });
    } else if (act.kind === "jump_to_statement" && act.statement) {
      hideSqlDiagnostic();
      state.editor.setExecutionHighlight(
        { startLine: act.statement.startLine, endLine: act.statement.endLine },
        "preview"
      );
      state.editor.setCursorOffset(act.statement.startOffset, { focus: true, scrollIntoView: true });
    }
  });

  $("select-sample-sql").addEventListener("change", () => {
    const sql = $("select-sample-sql").value;
    $("select-sample-sql").value = "";
    if (!sql) return;
    const tab = getActiveTab();
    tab.sql = sql;
    tab.dirty = true;
    persistTabs();
    state.editor.setValue(sql);
    state.editor.focus();
  });

  $("btn-save-query").addEventListener("click", () => saveCurrentQuery());

  // History search, filter chips & clear
  $("input-history-search").addEventListener("input", () => {
    state.historySearch = $("input-history-search").value;
    renderHistory();
  });
  document.querySelectorAll("[data-history-filter]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.historyFilter = chip.dataset.historyFilter;
      document.querySelectorAll("[data-history-filter]").forEach((c) => {
        const active = c === chip;
        c.classList.toggle("is-active", active);
        c.setAttribute("aria-pressed", String(active));
      });
      renderHistory();
    });
  });
  $("btn-clear-history").addEventListener("click", () => {
    state.history = [];
    saveJson(HISTORY_KEY, []);
    renderHistory();
  });

  // Result tabs & export buttons
  document.querySelectorAll("[data-rtab]").forEach((btn) => {
    btn.addEventListener("click", () => switchResultTab(btn.dataset.rtab));
  });
  document.querySelectorAll("[data-itab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeInspectorTab = btn.dataset.itab;
      document.querySelectorAll("[data-itab]").forEach((b) =>
        b.setAttribute("aria-selected", String(b === btn))
      );
      refreshInspector();
    });
  });

  $("btn-add-row").addEventListener("click", () => {
    if (state.viewingPreviousResults) return;
    const rec = getDisplayedResultRecord();
    if (rec?.tableSchema) {
      openRowEditor("add", rec.tableSchema);
    }
  });
  $("btn-copy-results").addEventListener("click", async () => {
    const res = getDisplayedResultRecord()?.result;
    if (!res || res.result_type !== "select") return;
    const tsv = [
      res.columns.join("\t"),
      ...(res.rows || []).map((r) => r.map(wireValueToPlainText).join("\t")),
    ].join("\n");
    try {
      await copyToClipboard(tsv);
      $("results-summary").textContent = `Copied ${res.row_count} row(s) as TSV.`;
    } catch {
      $("results-summary").textContent = "Clipboard copy denied by browser.";
    }
  });
  $("btn-export-results-csv").addEventListener("click", () => {
    const res = getDisplayedResultRecord()?.result;
    if (!res || res.result_type !== "select") return;
    const csv = serializeRowsToCsv(res.columns, res.rows || [], {
      spreadsheetSafe: state.prefs.csvSafe,
    });
    downloadBlob(`${sanitizeIdentifier(res.table, "results")}.csv`, csv, "text/csv;charset=utf-8");
  });
  $("btn-export-results-json").addEventListener("click", () => {
    const res = getDisplayedResultRecord()?.result;
    if (!res || res.result_type !== "select") return;
    const json = serializeRowsToTypedJson(res.table, res.columns, res.column_types, res.rows || []);
    downloadBlob(`${sanitizeIdentifier(res.table, "results")}.json`, json, "application/json;charset=utf-8");
  });

  // Dialog close buttons
  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => closeDialog(btn.dataset.closeDialog));
  });

  // Create Database form
  $("form-create-db").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("input-new-db-name").value.trim();
    const template = $("select-new-db-template").value;
    $("dlg-db-feedback").textContent = "";
    try {
      const res = await state.client.createDatabase({ name, template });
      $("input-new-db-name").value = "";
      await activateWorkspace(res);
      closeDialog("dlg-databases");
    } catch (err) {
      $("dlg-db-feedback").textContent = err.message;
    }
  });

  // Create Table Wizard
  $("wizard-table-name").addEventListener("input", () => updateWizardPreview());
  $("btn-wizard-add-col").addEventListener("click", () => {
    state.wizardColumns.push({
      name: `col_${state.wizardColumns.length + 1}`,
      type: "TEXT",
      primaryKey: false,
      notNull: false,
      unique: false,
      defaultValue: "",
      checkExpr: "",
    });
    renderWizardColumns();
  });
  $("btn-wizard-insert-sql").addEventListener("click", () => {
    const res = buildWizardDdl();
    if (res.error) {
      $("wizard-error").textContent = res.error;
      $("wizard-error").hidden = false;
      return;
    }
    const rng = state.wizardReplaceRange;
    state.wizardReplaceRange = null;
    closeDialog("dlg-create-table");
    if (rng && typeof rng.startOffset === "number" && typeof rng.endOffset === "number") {
      state.editor.replaceRange(rng.startOffset, rng.endOffset, res.sql);
    } else {
      const sel = state.editor.getSelection();
      state.editor.replaceRange(sel.selectionStart, sel.selectionEnd, res.sql);
    }
    hideSqlDiagnostic();
    $("results-summary").textContent = "Inserted generated CREATE TABLE SQL into editor (not executed automatically).";
  });
  $("form-create-table").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = buildWizardDdl();
    if (res.error) {
      $("wizard-error").textContent = res.error;
      $("wizard-error").hidden = false;
      return;
    }
    state.wizardReplaceRange = null;
    closeDialog("dlg-create-table");
    hideSqlDiagnostic();
    await executeEditorSql({ mode: "single", explicitSql: res.sql });
  });

  // Row Editor submit
  $("form-row-editor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = buildRowEditorSql();
    if (res.error) {
      $("row-editor-error").textContent = res.error;
      $("row-editor-error").hidden = false;
      return;
    }
    const tableName = state.rowEditorContext.schema.name;
    closeDialog("dlg-row-editor");
    await executeEditorSql({ mode: "single", explicitSql: res.sql });
    await browseTable(tableName);
  });

  // Import / Export actions
  $("btn-export-rdb").addEventListener("click", () => exportActiveRdb());
  $("btn-export-sql").addEventListener("click", () => exportDatabaseSql());
  $("input-rdb-file").addEventListener("change", () => {
    const file = $("input-rdb-file").files?.[0];
    $("input-rdb-file").value = "";
    handleRdbFileSelect(file);
  });
  $("btn-rdb-import-new").addEventListener("click", async () => {
    if (!state.pendingRdbImport) return;
    const name = $("input-rdb-import-name").value.trim() || "imported_db";
    try {
      const res = await state.client.importRdb({
        bytes: state.pendingRdbImport.bytes,
        mode: "new",
        name,
      });
      state.databases = res.databases;
      await activateWorkspace(res.workspace);
      closeDialog("dlg-io");
    } catch (err) {
      $("io-feedback").textContent = err.message;
    }
  });
  $("btn-rdb-import-replace").addEventListener("click", () => {
    if (!state.pendingRdbImport || !state.workspace) return;
    const targetName = state.workspace.database.name;
    openConfirm({
      title: `Replace "${targetName}" with imported snapshot?`,
      message: "The current database generation will be saved as previous generation for 1-step recovery.",
      confirmLabel: "Replace Database",
      onConfirm: async () => {
        const res = await state.client.importRdb({
          bytes: state.pendingRdbImport.bytes,
          mode: "replace",
          targetDbId: state.workspace.database.id,
        });
        state.databases = res.databases;
        await activateWorkspace(res.workspace);
        closeDialog("dlg-io");
      },
    });
  });

  $("input-csv-file").addEventListener("change", async () => {
    const file = $("input-csv-file").files?.[0];
    $("input-csv-file").value = "";
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      $("io-feedback").textContent = "CSV file exceeds the 12 MiB browser import cap.";
      return;
    }
    const text = await file.text();
    parseAndPreviewCsv(text, file.name);
  });
  ["select-csv-delim", "chk-csv-header", "input-csv-null"].forEach((id) => {
    $(id).addEventListener("change", () => {
      if (state.pendingCsvImport) {
        parseAndPreviewCsv(state.pendingCsvImport.rawText, state.pendingCsvImport.filename);
      }
    });
  });
  $("btn-csv-commit").addEventListener("click", () => commitPendingCsvImport());

  // Confirm dialog
  $("input-confirm-name").addEventListener("input", () => {
    if (state.confirmContext?.requireTypedMatch) {
      $("btn-confirm-ok").disabled =
        $("input-confirm-name").value !== state.confirmContext.requireTypedMatch;
    }
  });
  $("btn-confirm-export-first").addEventListener("click", async () => {
    if (state.confirmContext?.exportBeforeDeleteDbId) {
      const out = await state.client.exportRdb(state.confirmContext.exportBeforeDeleteDbId);
      downloadBlob(out.filename, out.bytes);
    }
  });
  $("form-confirm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fn = state.confirmContext?.onConfirm;
    closeDialog("dlg-confirm");
    if (typeof fn === "function") await fn();
  });

  // Settings & shortcut customizer
  $("range-editor-font").addEventListener("input", () => applyEditorFontSize($("range-editor-font").value));
  $("btn-reset-font").addEventListener("click", () => applyEditorFontSize(14));
  $("chk-enable-history").checked = state.prefs.historyEnabled;
  $("chk-enable-history").addEventListener("change", () => {
    state.prefs.historyEnabled = $("chk-enable-history").checked;
    persistPrefs();
  });
  $("chk-csv-safe").checked = state.prefs.csvSafe;
  $("chk-csv-safe").addEventListener("change", () => {
    state.prefs.csvSafe = $("chk-csv-safe").checked;
    persistPrefs();
  });
  $("btn-reset-shortcuts").addEventListener("click", () => {
    state.prefs.shortcuts = { ...DEFAULT_SHORTCUTS };
    persistPrefs();
    state.editor.setShortcuts(state.prefs.shortcuts);
    syncShortcutHintsUi();
    renderShortcutsEditor();
    $("shortcuts-feedback").textContent = "Restored default keyboard shortcuts.";
  });
  renderShortcutsEditor();
  syncShortcutHintsUi();

  // Global keyboard shortcuts (Command Palette + Save interception outside editor)
  document.addEventListener("keydown", (ev) => {
    if (matchesShortcut(ev, state.prefs.shortcuts.commandPalette)) {
      ev.preventDefault();
      $("input-palette").value = "";
      renderCommandPalette("");
      openDialog("dlg-palette");
      $("input-palette").focus();
      return;
    }
    if (matchesShortcut(ev, state.prefs.shortcuts.save) && document.activeElement !== $("sql-editor")) {
      ev.preventDefault();
      saveCurrentQuery();
    }
  });

  // Build info, Check for updates, and bottom-bar Backup DB controls
  $("btn-build-info").addEventListener("click", () => openDialog("dlg-build-info"));
  $("btn-check-updates").addEventListener("click", () => checkForStudioUpdates({ silent: false }));
  $("btn-dlg-check-updates").addEventListener("click", () => checkForStudioUpdates({ silent: false }));
  $("btn-status-backup").addEventListener("click", () => exportActiveRdb());
  $("btn-dlg-backup-db").addEventListener("click", () => exportActiveRdb());

  let lastVisCheck = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastVisCheck > 60000) {
      lastVisCheck = Date.now();
      checkForStudioUpdates({ silent: true });
    }
  });

  wireResizers();
}

function performSafeUpdateReload() {
  if (state.running) {
    showWorkspaceBanner(
      "Cannot reload while a SQL query is running. Wait for completion or click Stop first.",
      "warn"
    );
    return;
  }
  if (state.workspace?.status?.in_transaction) {
    showWorkspaceBanner(
      "An uncommitted transaction is open. Run COMMIT or ROLLBACK before reloading so you do not lose pending changes.",
      "warn"
    );
    return;
  }
  // Persist any unsaved SQL editor tabs before reloading; never touch IndexedDB databases.
  const tab = getActiveTab();
  if (tab && state.editor) {
    tab.sql = state.editor.getValue();
    persistTabs();
  }
  window.location.reload();
}

function showUpdateAvailableNotice({ currentBuildId, latestBuildId, latestCommit }) {
  const shortLatest = latestCommit || String(latestBuildId || "").slice(0, 7);
  if ($("status-update-feedback")) {
    $("status-update-feedback").textContent = `Update available (${shortLatest})`;
  }
  if ($("build-info-update-state")) {
    $("build-info-update-state").textContent = `Update available: ${latestBuildId} (running ${currentBuildId})`;
  }
  showWorkspaceBanner(
    `A newer RustDB Web Studio build (${shortLatest}) is deployed. Your IndexedDB databases and unsaved SQL tabs stay intact on reload.`,
    "info",
    [
      ...(state.workspace ? [{ label: "Backup DB (.rdb)", onClick: () => exportActiveRdb() }] : []),
      { label: "Reload to Update", primary: true, onClick: () => performSafeUpdateReload() },
    ]
  );
}

async function checkForStudioUpdates({ silent = false } = {}) {
  const currentBuild = document.body.dataset.studioBuild || "";
  const currentCommit = document.body.dataset.studioCommit || "";
  const manifestUrl = document.body.dataset.studioManifest || "/playground/manifest.json";
  const feedbackEl = $("status-update-feedback");
  const dlgStateEl = $("build-info-update-state");

  if (!silent && feedbackEl) feedbackEl.textContent = "Checking...";
  if (!silent && dlgStateEl) dlgStateEl.textContent = "Checking latest deployment manifest...";

  try {
    const resp = await fetch(`${manifestUrl}?check=${Date.now()}`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const latest = await resp.json();
    if (!latest || typeof latest.buildId !== "string") {
      throw new Error("Invalid deployment manifest");
    }
    if (latest.buildId !== currentBuild) {
      showUpdateAvailableNotice({
        currentBuildId: currentBuild,
        latestBuildId: latest.buildId,
        latestCommit: latest.shortCommit || String(latest.commit || "").slice(0, 7),
      });
      return { updateAvailable: true, latest };
    }
    const msg = `Up to date (${currentCommit || currentBuild})`;
    if (!silent && feedbackEl) {
      feedbackEl.textContent = msg;
      setTimeout(() => {
        if (feedbackEl.textContent === msg) feedbackEl.textContent = "";
      }, 4000);
    }
    if (dlgStateEl) dlgStateEl.textContent = `${msg} · checked ${new Date().toLocaleTimeString()}`;
    return { updateAvailable: false, latest };
  } catch (err) {
    if (!silent) {
      const msg = `Update check failed (${err.message || "offline"})`;
      if (feedbackEl) feedbackEl.textContent = msg;
      if (dlgStateEl) dlgStateEl.textContent = msg;
    }
    return { updateAvailable: false, error: err };
  }
}

async function cleanupLegacyServiceWorkers() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      await reg.unregister();
    }
  } catch {
    /* ignore restricted contexts */
  }
}

async function bootStudio({ forceRetry = false } = {}) {
  setStatePill("Starting...", "busy");
  cleanupLegacyServiceWorkers();
  try {
    const hello = await state.client.init({ forceRetry });
    state.manifest = hello.manifest;
    state.bridgeInfo = hello.bridgeInfo;
    $("status-engine-version").textContent = `Engine v${hello.bridgeInfo.engine_version}`;
    if ($("build-info-engine")) $("build-info-engine").textContent = hello.bridgeInfo.engine_version;
    if ($("build-info-runtime")) {
      $("build-info-runtime").textContent = `WebAssembly (${formatBytes(hello.wasmBytes)}, ${hello.initMs} ms init)`;
    }
    state.editor.setCapabilities(hello.bridgeInfo.capabilities || []);

    if (hello.updateAvailable) {
      showUpdateAvailableNotice(hello.updateAvailable);
    } else if ($("build-info-update-state")) {
      $("build-info-update-state").textContent = `Up to date (${document.body.dataset.studioCommit || hello.manifest.buildId})`;
    }

    if (!hello.storageAvailable) {
      renderStorageUnavailable(hello.storageError);
      return;
    }

    state.databases = hello.databases || [];
    if (state.databases.length === 0) {
      renderZeroInstallOnboarding();
      return;
    }

    // Automatically reopen most recently active persisted database on reload.
    try {
      const opened = await state.client.openDatabase(state.databases[0].id);
      await activateWorkspace(opened);
    } catch (openErr) {
      if (openErr.category === "storage_corrupt") {
        renderCorruptRecovery(openErr);
      } else {
        throw openErr;
      }
    }
  } catch (err) {
    renderBootError(err);
  }
}

function main() {
  syncThemeButton();
  applyEditorFontSize(state.prefs.fontSize);

  state.editor = new SqlCodeEditor({
    textarea: $("sql-editor"),
    highlightEl: $("editor-highlight"),
    gutterEl: $("editor-gutter"),
    autocompleteEl: $("editor-autocomplete"),
    shortcuts: state.prefs.shortcuts,
    onChange(val) {
      const tab = getActiveTab();
      tab.sql = val;
      tab.dirty = true;
      persistTabs();
      renderQueryTabs();
    },
    onSelectionChange(info) {
      syncToolbarForSelection(info);
    },
    onRunStatement(stmt) {
      executeSqlMode({ explicitStatement: stmt, historyMode: "gutter" });
    },
    onShortcut(action) {
      handleEditorShortcut(action);
    },
  });

  state.client = new BrowserEngineClient({
    workerUrl: document.body.dataset.studioWorker,
    manifestUrl: document.body.dataset.studioManifest,
    expectedBuildId: document.body.dataset.studioBuild || null,
    pinnedAssets: {
      wasmUrl: document.body.dataset.studioWasm || null,
      glueUrl: document.body.dataset.studioGlue || null,
      wasmBytes: Number(document.body.dataset.studioWasmBytes) || null,
      wasmSha256: document.body.dataset.studioWasmSha || null,
    },
    onStateChange(next) {
      if (next === STARTUP_STATES.LOADING_ASSETS) setStatePill("Loading Wasm...", "busy");
      else if (next === STARTUP_STATES.INITIALIZING_ENGINE) setStatePill("Initializing...", "busy");
      else if (next === STARTUP_STATES.INSPECTING_STORAGE) setStatePill("Checking Storage...", "busy");
      else if (next === STARTUP_STATES.OPENING_WORKSPACE) setStatePill("Opening DB...", "busy");
    },
    onExternalSync(ev) {
      if (!ev || !state.workspace) return;
      if (ev.dbId === state.workspace.database.id && ev.type === "db_committed") {
        if (ev.generation > state.workspace.database.generation) {
          showWorkspaceBanner(
            `Another tab committed generation ${ev.generation} for "${state.workspace.database.name}".`,
            "info",
            [{ label: "Reload Latest", primary: true, onClick: () => reloadActiveDb() }]
          );
        }
      }
    },
  });

  renderSavedQueries();
  renderHistory();
  wireEvents();
  bootStudio();
}

main();
