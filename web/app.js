import { createTransport, TransportError } from "./transport.js";

/**
 * RustDB Workbench Application Controller
 *
 * Security & correctness invariants:
 * - Never renders untrusted database strings or error messages with innerHTML (textContent only).
 * - Preserves exact 64-bit integer precision from lossless WireValue strings.
 * - Requires confirmation dialog before DELETE statements or record deletions; Escape cancels
 *   and restores focus cleanly.
 * - Guards against duplicate clicks and stale out-of-order responses with busy state + request IDs.
 */

const state = {
  transport: null,
  status: null,
  tables: [],
  selectedTable: null,
  activeView: "sql",
  activeEntity: "linked",
  role: "admin",
  university: null,
  history: [],
  busy: false,
  queryReqId: 0,
  confirmAction: null,
  confirmTrigger: null,
};

const el = {};

function bindElements() {
  const ids = [
    "workbench-shell",
    "explorer-toggle",
    "explorer-sidebar",
    "mode-indicator",
    "db-name-label",
    "db-size-label",
    "role-select",
    "role-scope-hint",
    "backup-btn",
    "import-btn",
    "import-file-input",
    "inspector-toggle",
    "inspector-panel",
    "theme-toggle",
    "refresh-tables-btn",
    "explorer-status",
    "table-list",
    "empty-catalog-actions",
    "seed-university-btn",
    "schema-heading",
    "browse-selected-btn",
    "schema-container",
    "global-alert",
    "run-query-btn",
    "clear-editor-btn",
    "sample-query-select",
    "sql-editor",
    "result-meta",
    "query-feedback",
    "results-grid-wrap",
    "clear-history-btn",
    "history-list",
    "uni-unseeded-banner",
    "uni-seed-btn",
    "uni-content",
    "uni-feedback",
    "linked-filter",
    "linked-table-wrap",
    "dept-form",
    "dept-form-title",
    "dept-original-id",
    "dept-id",
    "dept-name",
    "dept-submit-btn",
    "dept-cancel-btn",
    "dept-table-wrap",
    "student-form",
    "student-form-title",
    "student-original-id",
    "student-id",
    "student-name",
    "student-email",
    "student-dept",
    "student-submit-btn",
    "student-cancel-btn",
    "student-table-wrap",
    "course-form",
    "course-form-title",
    "course-original-id",
    "course-id",
    "course-title",
    "course-credits",
    "course-dept",
    "course-submit-btn",
    "course-cancel-btn",
    "course-table-wrap",
    "enrollment-form",
    "enrollment-form-title",
    "enrollment-original-id",
    "enrollment-id",
    "enrollment-student",
    "enrollment-course",
    "enrollment-semester",
    "enrollment-status",
    "enrollment-submit-btn",
    "enrollment-cancel-btn",
    "enrollment-table-wrap",
    "refresh-catalog-btn",
    "catalog-cards",
    "limits-dl",
    "refresh-inspect-btn",
    "trace-view",
    "storage-inspect-view",
    "footer-storage-note",
    "confirm-dialog",
    "confirm-title",
    "confirm-message",
    "confirm-detail",
    "confirm-cancel-btn",
    "confirm-ok-btn",
  ];
  for (const id of ids) {
    el[id] = document.getElementById(id);
  }
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

function showGlobalAlert(message, tone = "error") {
  el["global-alert"].textContent = message;
  el["global-alert"].className = `alert-banner alert-${tone}`;
}

function hideGlobalAlert() {
  el["global-alert"].className = "alert-banner hidden";
  el["global-alert"].textContent = "";
}

function showFeedback(target, message, tone) {
  target.textContent = message;
  target.className = `query-feedback feedback-${tone}`;
}

function hideFeedback(target) {
  target.className = "query-feedback hidden";
  target.textContent = "";
}

function setBusy(isBusy) {
  state.busy = isBusy;
  el["run-query-btn"].disabled = isBusy;
  el["run-query-btn"].textContent = isBusy ? "Running..." : "Run Query";
}

/* Confirmation Modal with Accessible Focus Restore and Escape Cancellation */
function openConfirmDialog({ title, message, detail = "", confirmLabel = "Confirm Delete", trigger = null, onConfirm }) {
  state.confirmAction = onConfirm;
  state.confirmTrigger = trigger || document.activeElement;
  el["confirm-title"].textContent = title;
  el["confirm-message"].textContent = message;
  if (detail) {
    el["confirm-detail"].textContent = detail;
    el["confirm-detail"].classList.remove("hidden");
  } else {
    el["confirm-detail"].textContent = "";
    el["confirm-detail"].classList.add("hidden");
  }
  el["confirm-ok-btn"].textContent = confirmLabel;
  el["confirm-dialog"].showModal();
  el["confirm-cancel-btn"].focus();
}

function closeConfirmDialog() {
  const trigger = state.confirmTrigger;
  state.confirmAction = null;
  state.confirmTrigger = null;
  if (el["confirm-dialog"].open) {
    el["confirm-dialog"].close();
  }
  if (trigger && typeof trigger.focus === "function") {
    trigger.focus();
  }
}

/* Theme Handling (verified Dark & Light parity, synced with Data Foundry site) */
function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem("rustdb-theme") || localStorage.getItem("rustdb_theme");
  } catch {
    saved = null;
  }
  const attr = document.documentElement.getAttribute("data-theme");
  let initial = "dark";
  if (saved === "light" || saved === "dark") {
    initial = saved;
  } else if (attr === "light" || attr === "dark") {
    initial = attr;
  } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
    initial = "light";
  }
  applyTheme(initial, saved === "light" || saved === "dark");
}

function applyTheme(theme, persist = true) {
  document.documentElement.setAttribute("data-theme", theme);
  if (persist) {
    try {
      localStorage.setItem("rustdb-theme", theme);
      localStorage.setItem("rustdb_theme", theme);
    } catch {
      // Storage may be disabled in private contexts.
    }
  }
  const nextLabel = theme === "dark" ? "Light Theme" : "Dark Theme";
  el["theme-toggle"].textContent = nextLabel;
  el["theme-toggle"].setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} theme`);
}

/* View & Subtab Switching */
function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  ["sql", "university", "schema"].forEach((name) => {
    document.getElementById(`view-${name}`).classList.toggle("hidden", name !== viewName);
  });
  if (viewName === "university") {
    refreshUniversity().catch(handleUnexpectedError);
  } else if (viewName === "schema") {
    renderCatalogOverview();
  }
}

function switchEntity(entityName) {
  state.activeEntity = entityName;
  document.querySelectorAll(".subtab-btn").forEach((btn) => {
    const active = btn.dataset.entity === entityName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  ["linked", "departments", "students", "courses", "enrollments"].forEach((name) => {
    document.getElementById(`entity-panel-${name}`).classList.toggle("hidden", name !== entityName);
  });
}

/* Refresh Status, Catalog, and Inspector */
async function refreshAll() {
  const [status, tablesData, inspectData] = await Promise.all([
    state.transport.getStatus(),
    state.transport.getTables(),
    state.transport.getInspect(),
  ]);
  state.status = status;
  state.tables = tablesData.tables || [];

  renderStatusBar(status);
  renderExplorer();
  renderCatalogOverview();
  renderStorageInspector(inspectData.inspection);
  if (inspectData.last_trace) {
    renderQueryTrace(inspectData.last_trace);
  }
  if (state.activeView === "university") {
    await refreshUniversity();
  }
}

function renderStatusBar(status) {
  const isWasm = status.mode === "wasm";
  el["mode-indicator"].textContent = isWasm ? "Browser WASM (IndexedDB)" : "Native Local File";
  el["db-name-label"].textContent = status.db_name || "rustdb.rdb";
  el["db-size-label"].textContent = formatBytes(status.file_bytes || 0);
  el["footer-storage-note"].textContent = isWasm
    ? "Storage: Browser-local IndexedDB (RUSTDB01 bytes, isolated to this browser profile, not a shared server)."
    : `Storage: ${status.storage_kind} (${formatBytes(status.file_bytes || 0)}, ${status.table_count} table(s)).`;

  el["import-btn"].classList.toggle("hidden", !isWasm);
  if (status.unsaved_warning) {
    showGlobalAlert(status.unsaved_warning, "warning");
  }
}

function renderExplorer() {
  clearNode(el["table-list"]);
  const count = state.tables.length;
  el["explorer-status"].textContent = `${count} table(s) in catalog`;
  el["empty-catalog-actions"].classList.toggle("hidden", count > 0);

  if (count === 0) {
    state.selectedTable = null;
    renderSelectedSchema(null);
    return;
  }

  if (!state.selectedTable || !state.tables.some((t) => t.name === state.selectedTable)) {
    state.selectedTable = state.tables[0].name;
  }

  for (const tbl of state.tables) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `table-item-btn${tbl.name === state.selectedTable ? " active" : ""}`;
    btn.dataset.table = tbl.name;

    const nameSpan = document.createElement("span");
    nameSpan.textContent = tbl.name;
    const countSpan = document.createElement("span");
    countSpan.className = "row-count-pill";
    countSpan.textContent = String(tbl.row_count);

    btn.append(nameSpan, countSpan);
    btn.addEventListener("click", () => {
      state.selectedTable = tbl.name;
      renderExplorer();
      renderSelectedSchema(tbl);
    });
    li.appendChild(btn);
    el["table-list"].appendChild(li);
  }

  const current = state.tables.find((t) => t.name === state.selectedTable) || null;
  renderSelectedSchema(current);
}

function renderSelectedSchema(tableSummary) {
  clearNode(el["schema-container"]);
  if (!tableSummary) {
    el["schema-heading"].textContent = "Schema";
    el["browse-selected-btn"].disabled = true;
    const p = document.createElement("p");
    p.className = "muted-text";
    p.textContent = "Select a table above to inspect its columns and constraints.";
    el["schema-container"].appendChild(p);
    return;
  }

  el["schema-heading"].textContent = `Schema: ${tableSummary.name}`;
  el["browse-selected-btn"].disabled = false;

  const table = document.createElement("table");
  table.className = "schema-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of ["Column", "Type", "Flags"]) {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const col of tableSummary.schema.columns) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.className = "mono";
    tdName.textContent = col.name;

    const tdType = document.createElement("td");
    tdType.className = "mono";
    tdType.textContent = col.data_type;

    const tdFlags = document.createElement("td");
    if (col.primary_key) {
      const pk = document.createElement("span");
      pk.className = "col-tag col-tag-pk";
      pk.textContent = "PK";
      tdFlags.appendChild(pk);
    }
    const nn = document.createElement("span");
    nn.className = "col-tag";
    nn.textContent = col.nullable ? "NULL" : "NN";
    tdFlags.appendChild(nn);

    tr.append(tdName, tdType, tdFlags);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  el["schema-container"].appendChild(table);
}

/* SQL Query Execution */
function isDestructiveSql(sql) {
  const stripped = sql.replace(/^\s*(--[^\n]*\n\s*)*/g, "");
  return /^delete\b/i.test(stripped);
}

async function handleRunQueryClick(triggerBtn) {
  if (state.busy) return;
  const sql = el["sql-editor"].value;
  if (isDestructiveSql(sql)) {
    openConfirmDialog({
      title: "Confirm DELETE Statement",
      message: "You are about to execute a DELETE statement against the database. Confirm to persist this change.",
      detail: sql.trim(),
      confirmLabel: "Execute DELETE",
      trigger: triggerBtn,
      onConfirm: () => executeSqlStatement(sql),
    });
    return;
  }
  await executeSqlStatement(sql);
}

async function executeSqlStatement(sql) {
  if (state.busy) return;
  hideGlobalAlert();
  hideFeedback(el["query-feedback"]);
  setBusy(true);
  const reqId = ++state.queryReqId;
  el["result-meta"].textContent = "Executing...";

  try {
    const response = await state.transport.executeQuery(sql, state.role);
    if (reqId !== state.queryReqId) return;

    const res = response.result;
    const elapsed = typeof response.elapsed_ms === "number" ? `${response.elapsed_ms.toFixed(2)} ms` : "";

    if (res.result_type === "select") {
      el["result-meta"].textContent = `${res.row_count} row(s) returned, ${res.rows_scanned} scanned${elapsed ? `, ${elapsed}` : ""}`;
      renderWireResultGrid(res);
      const okMsg =
        res.table === "explain"
          ? `EXPLAIN plan generated (${res.row_count} step(s)).`
          : `SELECT on '${res.table}' succeeded (${res.row_count} row(s)).`;
      showFeedback(el["query-feedback"], okMsg, "success");
    } else {
      el["result-meta"].textContent = `${res.command}: ${res.affected_rows} row(s) affected${elapsed ? `, ${elapsed}` : ""}`;
      renderCommandResult(res);
      showFeedback(el["query-feedback"], res.message, "success");
    }

    if (response.trace) {
      renderQueryTrace(response.trace);
    }
    pushHistory(sql.trim(), true, res.result_type === "select" ? `${res.row_count} rows` : res.command);
    await refreshAll();
  } catch (err) {
    if (reqId !== state.queryReqId) return;
    const code = err instanceof TransportError ? err.code : "error";
    const spanText = err && err.span ? ` (bytes ${err.span.start}..${err.span.end})` : "";
    const msg = `[${code}] ${err.message}${spanText}`;
    el["result-meta"].textContent = `Error (${code})`;
    showFeedback(el["query-feedback"], msg, err.uncertain ? "warning" : "error");
    pushHistory(sql.trim(), false, code);

    if (err instanceof TransportError && err.uncertain) {
      showGlobalAlert(err.message, "warning");
      if (state.transport.mode === "wasm" && typeof state.transport.reloadFromIndexedDb === "function") {
        await state.transport.reloadFromIndexedDb().catch(() => {});
      }
      await refreshAll().catch(() => {});
    }
  } finally {
    if (reqId === state.queryReqId) {
      setBusy(false);
    }
  }
}

function renderWireResultGrid(res) {
  clearNode(el["results-grid-wrap"]);
  const table = document.createElement("table");
  table.className = "data-table";

  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  res.columns.forEach((colName, idx) => {
    const th = document.createElement("th");
    const typeLabel = res.column_types && res.column_types[idx] ? ` (${res.column_types[idx]})` : "";
    th.textContent = `${colName}${typeLabel}`;
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  if (res.rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = Math.max(1, res.columns.length);
    td.className = "empty-state";
    td.textContent = "Query returned 0 matching rows.";
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    for (const row of res.rows) {
      const tr = document.createElement("tr");
      for (const cell of row) {
        const td = document.createElement("td");
        renderWireCell(td, cell);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }

  table.appendChild(tbody);
  el["results-grid-wrap"].appendChild(table);
}

function renderWireCell(td, cell) {
  if (!cell || cell.type === "null") {
    const span = document.createElement("span");
    span.className = "cell-null-tag";
    span.textContent = "NULL";
    td.appendChild(span);
    return;
  }
  if (cell.type === "integer") {
    td.className = "cell-int";
    td.textContent = String(cell.value);
    return;
  }
  if (cell.type === "boolean") {
    td.className = "cell-bool";
    td.textContent = cell.value ? "true" : "false";
    return;
  }
  td.className = "cell-text";
  if (cell.value === "") {
    const empty = document.createElement("span");
    empty.className = "cell-empty-str";
    empty.textContent = '"" (empty text)';
    td.appendChild(empty);
  } else {
    td.textContent = String(cell.value);
  }
}

function renderCommandResult(res) {
  clearNode(el["results-grid-wrap"]);
  const box = document.createElement("div");
  box.className = "empty-state";
  box.textContent = `${res.message} (affected rows: ${res.affected_rows}).`;
  el["results-grid-wrap"].appendChild(box);
}

function pushHistory(sql, ok, badge) {
  if (!sql) return;
  state.history.unshift({ sql, ok, badge });
  if (state.history.length > 25) {
    state.history.length = 25;
  }
  renderHistory();
}

function renderHistory() {
  clearNode(el["history-list"]);
  if (state.history.length === 0) {
    const li = document.createElement("li");
    li.className = "muted-text";
    li.textContent = "No queries run in this session yet.";
    el["history-list"].appendChild(li);
    return;
  }
  for (const item of state.history) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-btn";

    const sqlSpan = document.createElement("span");
    sqlSpan.textContent = item.sql.length > 90 ? `${item.sql.slice(0, 90)}...` : item.sql;
    const statusSpan = document.createElement("span");
    statusSpan.className = item.ok ? "history-status-ok" : "history-status-err";
    statusSpan.textContent = item.badge;

    btn.append(sqlSpan, statusSpan);
    btn.addEventListener("click", () => {
      el["sql-editor"].value = item.sql;
      el["sql-editor"].focus();
    });
    li.appendChild(btn);
    el["history-list"].appendChild(li);
  }
}

/* University Records Management */
async function refreshUniversity() {
  const data = await state.transport.getUniversityOverview();
  state.university = data;
  el["uni-unseeded-banner"].classList.toggle("hidden", data.seeded);
  el["uni-content"].classList.toggle("hidden", !data.seeded);

  if (!data.seeded) return;
  populateParentSelects(data);
  renderLinkedTable(data.linked_enrollments);
  renderDepartmentsTable(data.departments);
  renderStudentsTable(data.students, data.departments);
  renderCoursesTable(data.courses, data.departments);
  renderEnrollmentsTable(data.enrollments);
  updateRoleFormStates();
}

function updateRoleFormStates() {
  const readOnly = state.role === "viewer";
  const formButtons = [
    el["dept-submit-btn"],
    el["student-submit-btn"],
    el["course-submit-btn"],
    el["enrollment-submit-btn"],
  ];
  for (const btn of formButtons) {
    btn.disabled = readOnly;
  }
  if (readOnly) {
    showFeedback(
      el["uni-feedback"],
      "Viewer demo role active: management writes are read-only. You can also test a write in the SQL Workbench to observe server-side AST rejection.",
      "warning"
    );
  }
}

function populateParentSelects(data) {
  const populate = (selectEl, items, getVal, getLabel) => {
    const prev = selectEl.value;
    clearNode(selectEl);
    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = String(getVal(item));
      opt.textContent = getLabel(item);
      selectEl.appendChild(opt);
    }
    if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
      selectEl.value = prev;
    }
  };

  populate(el["student-dept"], data.departments, (d) => d.department_id, (d) => `${d.department_id}: ${d.department_name}`);
  populate(el["course-dept"], data.departments, (d) => d.department_id, (d) => `${d.department_id}: ${d.department_name}`);
  populate(el["enrollment-student"], data.students, (s) => s.student_id, (s) => `${s.student_id}: ${s.full_name}`);
  populate(el["enrollment-course"], data.courses, (c) => c.course_id, (c) => `${c.course_id}: ${c.course_title}`);
}

function renderLinkedTable(rows) {
  clearNode(el["linked-table-wrap"]);
  const filter = (el["linked-filter"].value || "").trim().toLowerCase();
  const filtered = filter
    ? rows.filter((r) =>
        `${r.enrollment_id} ${r.student_name} ${r.student_department} ${r.course_title} ${r.course_department} ${r.semester} ${r.status}`
          .toLowerCase()
          .includes(filter)
      )
    : rows;

  const headers = [
    "Enroll ID",
    "Student",
    "Student Dept",
    "Course",
    "Credits",
    "Course Dept",
    "Semester",
    "Status",
    "Integrity",
  ];
  const table = document.createElement("table");
  table.className = "data-table";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const h of headers) {
    const th = document.createElement("th");
    th.textContent = h;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  if (filtered.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = headers.length;
    td.className = "empty-state";
    td.textContent = rows.length === 0 ? "No enrollments stored." : "No enrollments match your filter.";
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    for (const r of filtered) {
      const tr = document.createElement("tr");
      if (r.has_missing_reference) tr.className = "row-missing-ref";
      const vals = [
        { v: String(r.enrollment_id), cls: "cell-int" },
        { v: `${r.student_name} (#${r.student_id})`, cls: "cell-text" },
        { v: r.student_department, cls: "cell-text" },
        { v: `${r.course_title} (#${r.course_id})`, cls: "cell-text" },
        { v: r.credit_hours !== null && r.credit_hours !== undefined ? String(r.credit_hours) : "NULL", cls: "cell-int" },
        { v: r.course_department, cls: "cell-text" },
        { v: r.semester, cls: "" },
        { v: r.status, cls: "" },
        { v: r.has_missing_reference ? "Missing parent ref (raw SQL)" : "Linked", cls: "" },
      ];
      for (const cell of vals) {
        const td = document.createElement("td");
        if (cell.cls) td.className = cell.cls;
        td.textContent = cell.v;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }
  table.appendChild(tbody);
  el["linked-table-wrap"].appendChild(table);
}

function buildActionTable(container, headers, rows, onEdit, onDelete) {
  clearNode(container);
  const table = document.createElement("table");
  table.className = "data-table";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const h of [...headers, "Actions"]) {
    const th = document.createElement("th");
    th.textContent = h;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  if (rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = headers.length + 1;
    td.className = "empty-state";
    td.textContent = "No records found.";
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    for (const row of rows) {
      const tr = document.createElement("tr");
      for (const cell of row.cells) {
        const td = document.createElement("td");
        if (cell.cls) td.className = cell.cls;
        td.textContent = cell.v;
        tr.appendChild(td);
      }
      const tdAct = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "row-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-small btn-secondary";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => onEdit(row.raw));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-small btn-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => onDelete(row.raw, delBtn));

      wrap.append(editBtn, delBtn);
      tdAct.appendChild(wrap);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    }
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

function renderDepartmentsTable(departments) {
  buildActionTable(
    el["dept-table-wrap"],
    ["ID", "Department Name"],
    departments.map((d) => ({
      raw: d,
      cells: [
        { v: String(d.department_id), cls: "cell-int" },
        { v: d.department_name, cls: "cell-text" },
      ],
    })),
    (d) => {
      el["dept-original-id"].value = String(d.department_id);
      el["dept-id"].value = String(d.department_id);
      el["dept-name"].value = d.department_name;
      el["dept-form-title"].textContent = `Edit Department #${d.department_id}`;
      el["dept-cancel-btn"].classList.remove("hidden");
      el["dept-name"].focus();
    },
    (d, trigger) => {
      openConfirmDialog({
        title: "Delete Department",
        message: `Delete department '${d.department_name}' (ID ${d.department_id})? Departments referenced by students or courses are protected.`,
        trigger,
        onConfirm: () => runUniversityMutation(() => state.transport.deleteEntity("departments", d.department_id, state.role)),
      });
    }
  );
}

function renderStudentsTable(students, departments) {
  const deptMap = new Map(departments.map((d) => [d.department_id, d.department_name]));
  buildActionTable(
    el["student-table-wrap"],
    ["ID", "Full Name", "Email", "Department"],
    students.map((s) => ({
      raw: s,
      cells: [
        { v: String(s.student_id), cls: "cell-int" },
        { v: s.full_name, cls: "cell-text" },
        { v: s.email, cls: "cell-text mono" },
        { v: `${s.department_id}: ${deptMap.get(s.department_id) || "[Missing]"}`, cls: "cell-text" },
      ],
    })),
    (s) => {
      el["student-original-id"].value = String(s.student_id);
      el["student-id"].value = String(s.student_id);
      el["student-name"].value = s.full_name;
      el["student-email"].value = s.email;
      el["student-dept"].value = String(s.department_id);
      el["student-form-title"].textContent = `Edit Student #${s.student_id}`;
      el["student-cancel-btn"].classList.remove("hidden");
      el["student-name"].focus();
    },
    (s, trigger) => {
      openConfirmDialog({
        title: "Delete Student",
        message: `Delete student '${s.full_name}' (ID ${s.student_id})? Students with enrollments are protected.`,
        trigger,
        onConfirm: () => runUniversityMutation(() => state.transport.deleteEntity("students", s.student_id, state.role)),
      });
    }
  );
}

function renderCoursesTable(courses, departments) {
  const deptMap = new Map(departments.map((d) => [d.department_id, d.department_name]));
  buildActionTable(
    el["course-table-wrap"],
    ["ID", "Course Title", "Credits", "Department"],
    courses.map((c) => ({
      raw: c,
      cells: [
        { v: String(c.course_id), cls: "cell-int" },
        { v: c.course_title, cls: "cell-text" },
        { v: String(c.credit_hours), cls: "cell-int" },
        { v: `${c.department_id}: ${deptMap.get(c.department_id) || "[Missing]"}`, cls: "cell-text" },
      ],
    })),
    (c) => {
      el["course-original-id"].value = String(c.course_id);
      el["course-id"].value = String(c.course_id);
      el["course-title"].value = c.course_title;
      el["course-credits"].value = String(c.credit_hours);
      el["course-dept"].value = String(c.department_id);
      el["course-form-title"].textContent = `Edit Course #${c.course_id}`;
      el["course-cancel-btn"].classList.remove("hidden");
      el["course-title"].focus();
    },
    (c, trigger) => {
      openConfirmDialog({
        title: "Delete Course",
        message: `Delete course '${c.course_title}' (ID ${c.course_id})? Courses with enrollments are protected.`,
        trigger,
        onConfirm: () => runUniversityMutation(() => state.transport.deleteEntity("courses", c.course_id, state.role)),
      });
    }
  );
}

function renderEnrollmentsTable(enrollments) {
  buildActionTable(
    el["enrollment-table-wrap"],
    ["Enroll ID", "Student ID", "Course ID", "Semester", "Status"],
    enrollments.map((e) => ({
      raw: e,
      cells: [
        { v: String(e.enrollment_id), cls: "cell-int" },
        { v: String(e.student_id), cls: "cell-int" },
        { v: String(e.course_id), cls: "cell-int" },
        { v: e.semester, cls: "" },
        { v: e.status, cls: "" },
      ],
    })),
    (e) => {
      el["enrollment-original-id"].value = String(e.enrollment_id);
      el["enrollment-id"].value = String(e.enrollment_id);
      el["enrollment-student"].value = String(e.student_id);
      el["enrollment-course"].value = String(e.course_id);
      el["enrollment-semester"].value = e.semester;
      el["enrollment-status"].value = e.status;
      el["enrollment-form-title"].textContent = `Edit Enrollment #${e.enrollment_id}`;
      el["enrollment-cancel-btn"].classList.remove("hidden");
      el["enrollment-semester"].focus();
    },
    (e, trigger) => {
      openConfirmDialog({
        title: "Delete Enrollment",
        message: `Delete enrollment #${e.enrollment_id} (student ${e.student_id}, course ${e.course_id}, ${e.semester})?`,
        trigger,
        onConfirm: () => runUniversityMutation(() => state.transport.deleteEntity("enrollments", e.enrollment_id, state.role)),
      });
    }
  );
}

async function runUniversityMutation(actionFn, onSuccessReset = null) {
  hideFeedback(el["uni-feedback"]);
  try {
    const resp = await actionFn();
    const msg = (resp && resp.result && resp.result.message) || "Saved successfully.";
    showFeedback(el["uni-feedback"], msg, "success");
    if (onSuccessReset) onSuccessReset();
    await refreshAll();
  } catch (err) {
    const code = err instanceof TransportError ? err.code : "error";
    showFeedback(el["uni-feedback"], `[${code}] ${err.message}`, "error");
    if (err instanceof TransportError && err.uncertain) {
      await refreshAll().catch(() => {});
    }
  }
}

function resetDeptForm() {
  el["dept-form"].reset();
  el["dept-original-id"].value = "";
  el["dept-form-title"].textContent = "Add Department";
  el["dept-cancel-btn"].classList.add("hidden");
}

function resetStudentForm() {
  el["student-form"].reset();
  el["student-original-id"].value = "";
  el["student-form-title"].textContent = "Add Student (Synthetic Demo Data Only)";
  el["student-cancel-btn"].classList.add("hidden");
}

function resetCourseForm() {
  el["course-form"].reset();
  el["course-credits"].value = "3";
  el["course-original-id"].value = "";
  el["course-form-title"].textContent = "Add Course";
  el["course-cancel-btn"].classList.add("hidden");
}

function resetEnrollmentForm() {
  el["enrollment-form"].reset();
  el["enrollment-semester"].value = "Fall 2026";
  el["enrollment-status"].value = "Enrolled";
  el["enrollment-original-id"].value = "";
  el["enrollment-form-title"].textContent = "Add Enrollment";
  el["enrollment-cancel-btn"].classList.add("hidden");
}

/* Catalog Overview & Limits */
function renderCatalogOverview() {
  clearNode(el["catalog-cards"]);
  if (state.tables.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No tables exist in the catalog yet.";
    el["catalog-cards"].appendChild(empty);
  } else {
    for (const t of state.tables) {
      const card = document.createElement("article");
      card.className = "catalog-card";

      const head = document.createElement("div");
      head.className = "catalog-card-head";
      const title = document.createElement("h3");
      title.className = "mono";
      title.textContent = t.name;
      const meta = document.createElement("span");
      meta.className = "row-count-pill";
      meta.textContent = `${t.row_count} row(s)`;
      head.append(title, meta);
      card.appendChild(head);

      const tbl = document.createElement("table");
      tbl.className = "schema-table";
      const tbody = document.createElement("tbody");
      for (const col of t.schema.columns) {
        const tr = document.createElement("tr");
        const c1 = document.createElement("td");
        c1.className = "mono";
        c1.textContent = col.name;
        const c2 = document.createElement("td");
        c2.className = "mono";
        c2.textContent = col.data_type;
        const c3 = document.createElement("td");
        c3.textContent = [col.primary_key ? "PK" : "", col.nullable ? "NULL" : "NOT NULL"].filter(Boolean).join(", ");
        tr.append(c1, c2, c3);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      card.appendChild(tbl);
      el["catalog-cards"].appendChild(card);
    }
  }

  clearNode(el["limits-dl"]);
  if (state.status && state.status.limits) {
    const lim = state.status.limits;
    const entries = [
      ["Engine", state.status.engine],
      ["Storage Mode", state.status.storage_kind],
      ["Max SQL Input", formatBytes(lim.max_sql_bytes)],
      ["Max Tables", String(lim.max_tables)],
      ["Max Columns / Table", String(lim.max_columns_per_table)],
      ["Max Rows / Table", String(lim.max_rows_per_table)],
      ["Max Snapshot File", formatBytes(lim.max_snapshot_bytes)],
    ];
    for (const [k, v] of entries) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      el["limits-dl"].append(dt, dd);
    }
  }
}

/* Inspector: Real Tokens, AST, Execution Steps, and RUSTDB01 Binary Metadata */
function renderQueryTrace(trace) {
  clearNode(el["trace-view"]);
  const kv = document.createElement("dl");
  kv.className = "inspector-kv";
  const rows = [
    ["Tokens", String(trace.token_count)],
    ["Rows Scanned", String(trace.rows_scanned)],
    ["Disk Write", trace.persisted_write ? "Yes (atomic snapshot)" : "No (read-only / 0 matched)"],
  ];
  for (const [k, v] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    kv.append(dt, dd);
  }
  el["trace-view"].appendChild(kv);

  const stepsHeading = document.createElement("div");
  stepsHeading.className = "control-label";
  stepsHeading.textContent = "Execution Steps";
  el["trace-view"].appendChild(stepsHeading);

  const ol = document.createElement("ol");
  ol.className = "step-list";
  for (const s of trace.steps || []) {
    const li = document.createElement("li");
    li.textContent = s;
    ol.appendChild(li);
  }
  el["trace-view"].appendChild(ol);

  const astHeading = document.createElement("div");
  astHeading.className = "control-label";
  astHeading.textContent = "Parsed AST";
  el["trace-view"].appendChild(astHeading);

  const astPre = document.createElement("pre");
  astPre.className = "code-block";
  astPre.textContent = JSON.stringify(trace.ast, null, 2);
  el["trace-view"].appendChild(astPre);
}

function renderStorageInspector(info) {
  clearNode(el["storage-inspect-view"]);
  if (!info) return;

  const kv = document.createElement("dl");
  kv.className = "inspector-kv";
  const entries = [
    ["Magic", info.magic],
    ["Version", String(info.version)],
    ["Flags", `0x${info.flags.toString(16).padStart(4, "0")}`],
    ["Total Bytes", String(info.total_bytes)],
    ["Payload Bytes", String(info.payload_len)],
    ["Tables", String(info.table_count)],
  ];
  for (const [k, v] of entries) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    kv.append(dt, dd);
  }
  el["storage-inspect-view"].appendChild(kv);

  const hexLabel = document.createElement("div");
  hexLabel.className = "control-label";
  hexLabel.textContent = "Actual Snapshot Header & Prefix Hex";
  el["storage-inspect-view"].appendChild(hexLabel);

  const pre = document.createElement("pre");
  pre.className = "code-block";
  pre.textContent = info.sample_hex;
  el["storage-inspect-view"].appendChild(pre);
}

function handleUnexpectedError(err) {
  showGlobalAlert(err.message || "Unexpected error communicating with RustDB.", "error");
}

function wireEvents() {
  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.querySelectorAll(".subtab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchEntity(btn.dataset.entity));
  });

  // Theme toggle
  el["theme-toggle"].addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
  });

  // Inspector toggle
  el["inspector-toggle"].addEventListener("click", () => {
    const collapsed = el["workbench-shell"].classList.toggle("inspector-collapsed");
    el["inspector-toggle"].setAttribute("aria-expanded", collapsed ? "false" : "true");
  });

  // Mobile explorer drawer toggle
  el["explorer-toggle"].addEventListener("click", () => {
    const open = el["explorer-sidebar"].classList.toggle("mobile-open");
    el["explorer-toggle"].setAttribute("aria-expanded", open ? "true" : "false");
  });

  // Role selector
  el["role-select"].addEventListener("change", () => {
    state.role = el["role-select"].value;
    hideFeedback(el["uni-feedback"]);
    updateRoleFormStates();
  });

  // SQL workbench controls
  el["run-query-btn"].addEventListener("click", () => handleRunQueryClick(el["run-query-btn"]));
  el["clear-editor-btn"].addEventListener("click", () => {
    el["sql-editor"].value = "";
    el["sql-editor"].focus();
  });
  el["sql-editor"].addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      handleRunQueryClick(el["run-query-btn"]);
    }
  });
  el["sample-query-select"].addEventListener("change", () => {
    const sql = el["sample-query-select"].value;
    if (sql) {
      el["sql-editor"].value = sql;
      el["sql-editor"].focus();
      el["sample-query-select"].value = "";
    }
  });
  el["clear-history-btn"].addEventListener("click", () => {
    state.history = [];
    renderHistory();
  });

  // Explorer & Browse controls
  el["refresh-tables-btn"].addEventListener("click", () => refreshAll().catch(handleUnexpectedError));
  el["refresh-catalog-btn"].addEventListener("click", () => refreshAll().catch(handleUnexpectedError));
  el["refresh-inspect-btn"].addEventListener("click", () => refreshAll().catch(handleUnexpectedError));
  el["browse-selected-btn"].addEventListener("click", () => {
    if (!state.selectedTable) return;
    const sql = `SELECT * FROM ${state.selectedTable};`;
    el["sql-editor"].value = sql;
    switchView("sql");
    executeSqlStatement(sql);
  });

  // Seed buttons
  const runSeed = async () => {
    hideGlobalAlert();
    try {
      const resp = await state.transport.seedUniversity(state.role);
      showFeedback(el["query-feedback"], resp.message || "Seeded university dataset.", "success");
      await refreshAll();
    } catch (err) {
      showGlobalAlert(`[${err.code || "error"}] ${err.message}`, "error");
    }
  };
  el["seed-university-btn"].addEventListener("click", runSeed);
  el["uni-seed-btn"].addEventListener("click", runSeed);

  // Backup download
  el["backup-btn"].addEventListener("click", async () => {
    hideGlobalAlert();
    try {
      const { filename, bytes } = await state.transport.downloadBackupBytes();
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showFeedback(
        el["query-feedback"],
        `Downloaded verified RUSTDB01 backup '${filename}' (${formatBytes(bytes.length)}).`,
        "success"
      );
    } catch (err) {
      showGlobalAlert(`Backup failed: ${err.message}`, "error");
    }
  });

  // WASM Snapshot Import (explicitly validates and confirms before replacing IndexedDB)
  el["import-btn"].addEventListener("click", () => el["import-file-input"].click());
  el["import-file-input"].addEventListener("change", async () => {
    const file = el["import-file-input"].files && el["import-file-input"].files[0];
    el["import-file-input"].value = "";
    if (!file || typeof state.transport.importSnapshotBytes !== "function") return;
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    openConfirmDialog({
      title: "Import Binary Snapshot (.rdb)",
      message: `Validate '${file.name}' (${formatBytes(bytes.length)}) and replace the current browser IndexedDB snapshot?`,
      confirmLabel: "Validate and Import",
      trigger: el["import-btn"],
      onConfirm: async () => {
        try {
          await state.transport.importSnapshotBytes(bytes);
          showFeedback(el["query-feedback"], `Imported verified snapshot '${file.name}'.`, "success");
          await refreshAll();
        } catch (err) {
          showGlobalAlert(`Snapshot import rejected: ${err.message}`, "error");
        }
      },
    });
  });

  // Linked filter
  el["linked-filter"].addEventListener("input", () => {
    if (state.university && state.university.seeded) {
      renderLinkedTable(state.university.linked_enrollments);
    }
  });

  // University Forms
  el["dept-form"].addEventListener("submit", (ev) => {
    ev.preventDefault();
    const payload = {
      department_id: parseInt(el["dept-id"].value, 10),
      department_name: el["dept-name"].value,
    };
    const orig = el["dept-original-id"].value;
    if (!Number.isInteger(payload.department_id)) {
      showFeedback(el["uni-feedback"], "Enter a valid positive integer for Department ID.", "error");
      return;
    }
    runUniversityMutation(
      () =>
        orig
          ? state.transport.updateEntity("departments", orig, payload, state.role)
          : state.transport.createEntity("departments", payload, state.role),
      resetDeptForm
    );
  });
  el["dept-cancel-btn"].addEventListener("click", resetDeptForm);

  el["student-form"].addEventListener("submit", (ev) => {
    ev.preventDefault();
    const payload = {
      student_id: parseInt(el["student-id"].value, 10),
      full_name: el["student-name"].value,
      email: el["student-email"].value,
      department_id: parseInt(el["student-dept"].value, 10),
    };
    const orig = el["student-original-id"].value;
    if (!Number.isInteger(payload.student_id) || !Number.isInteger(payload.department_id)) {
      showFeedback(el["uni-feedback"], "Enter valid positive integers for Student ID and Department.", "error");
      return;
    }
    runUniversityMutation(
      () =>
        orig
          ? state.transport.updateEntity("students", orig, payload, state.role)
          : state.transport.createEntity("students", payload, state.role),
      resetStudentForm
    );
  });
  el["student-cancel-btn"].addEventListener("click", resetStudentForm);

  el["course-form"].addEventListener("submit", (ev) => {
    ev.preventDefault();
    const payload = {
      course_id: parseInt(el["course-id"].value, 10),
      course_title: el["course-title"].value,
      credit_hours: parseInt(el["course-credits"].value, 10),
      department_id: parseInt(el["course-dept"].value, 10),
    };
    const orig = el["course-original-id"].value;
    if (
      !Number.isInteger(payload.course_id) ||
      !Number.isInteger(payload.credit_hours) ||
      !Number.isInteger(payload.department_id)
    ) {
      showFeedback(el["uni-feedback"], "Enter valid integers for Course ID, Credit Hours, and Department.", "error");
      return;
    }
    runUniversityMutation(
      () =>
        orig
          ? state.transport.updateEntity("courses", orig, payload, state.role)
          : state.transport.createEntity("courses", payload, state.role),
      resetCourseForm
    );
  });
  el["course-cancel-btn"].addEventListener("click", resetCourseForm);

  el["enrollment-form"].addEventListener("submit", (ev) => {
    ev.preventDefault();
    const payload = {
      enrollment_id: parseInt(el["enrollment-id"].value, 10),
      student_id: parseInt(el["enrollment-student"].value, 10),
      course_id: parseInt(el["enrollment-course"].value, 10),
      semester: el["enrollment-semester"].value,
      status: el["enrollment-status"].value,
    };
    const orig = el["enrollment-original-id"].value;
    if (
      !Number.isInteger(payload.enrollment_id) ||
      !Number.isInteger(payload.student_id) ||
      !Number.isInteger(payload.course_id)
    ) {
      showFeedback(el["uni-feedback"], "Enter valid integers for Enrollment, Student, and Course.", "error");
      return;
    }
    runUniversityMutation(
      () =>
        orig
          ? state.transport.updateEntity("enrollments", orig, payload, state.role)
          : state.transport.createEntity("enrollments", payload, state.role),
      resetEnrollmentForm
    );
  });
  el["enrollment-cancel-btn"].addEventListener("click", resetEnrollmentForm);

  // Confirmation dialog handlers (Escape cancels via native cancel event)
  el["confirm-cancel-btn"].addEventListener("click", closeConfirmDialog);
  el["confirm-dialog"].addEventListener("cancel", (ev) => {
    ev.preventDefault();
    closeConfirmDialog();
  });
  el["confirm-ok-btn"].addEventListener("click", async () => {
    const fn = state.confirmAction;
    closeConfirmDialog();
    if (typeof fn === "function") {
      await fn();
    }
  });
}

async function bootstrap() {
  bindElements();
  initTheme();
  wireEvents();

  try {
    state.transport = await createTransport();
    await refreshAll();
  } catch (err) {
    el["mode-indicator"].textContent = "Disconnected";
    el["explorer-status"].textContent = "Unavailable";
    showGlobalAlert(err.message || "Failed to initialize RustDB workbench.", "error");
  }
}

bootstrap();
