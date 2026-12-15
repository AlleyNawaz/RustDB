// Lightweight, XSS-safe SQL code editor for RustDB Web Studio.
// Provides:
// - Synchronized line-number gutter with per-statement Run buttons on executable first lines.
// - Pure DOM syntax highlighting (zero innerHTML), active/executing statement highlighting,
//   and exact error line + token highlighting.
// - Context-aware autocomplete driven strictly by active database catalog, aliases, FKs,
//   and verified Wasm capabilities.
// - Customizable keyboard shortcuts (macOS, Windows, Linux).

import { detectSqlStatements, findStatementAtCursor } from "./sql-statements.mjs";

const BASE_SQL_KEYWORDS = [
  "SELECT",
  "FROM",
  "WHERE",
  "AND",
  "OR",
  "NOT",
  "IS",
  "NULL",
  "TRUE",
  "FALSE",
  "ORDER",
  "BY",
  "ASC",
  "DESC",
  "LIMIT",
  "OFFSET",
  "CREATE",
  "TABLE",
  "INSERT",
  "INTO",
  "VALUES",
  "UPDATE",
  "SET",
  "DELETE",
  "EXPLAIN",
  "PRIMARY",
  "KEY",
  "INTEGER",
  "TEXT",
  "BOOLEAN",
];

const CAPABILITY_KEYWORDS = {
  "sql.drop_table": ["DROP", "IF", "EXISTS"],
  "sql.alter_table": ["ALTER", "ADD", "COLUMN", "RENAME", "TO"],
  "sql.constraints_extended": [
    "UNIQUE",
    "DEFAULT",
    "CHECK",
    "REFERENCES",
    "FOREIGN",
    "ON",
    "RESTRICT",
    "CASCADE",
  ],
  "sql.joins": ["INNER", "LEFT", "OUTER", "JOIN", "AS", "ON"],
  "sql.aggregates": ["COUNT", "SUM", "AVG", "MIN", "MAX", "GROUP", "HAVING", "DISTINCT"],
  "sql.predicates_extended": ["LIKE", "ESCAPE", "IN", "BETWEEN"],
  "sql.transactions": ["BEGIN", "TRANSACTION", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE", "TO"],
  "sql.secondary_indexes": ["INDEX"],
  "kv.core": ["KV", "GET", "DEL", "EXISTS", "EX", "TTL", "KEYS"],
};

const TYPES_SET = new Set(["INTEGER", "TEXT", "BOOLEAN"]);
const AGGREGATE_SET = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);

export const DEFAULT_SHORTCUTS = Object.freeze({
  run: "Mod+Enter",
  runScript: "Mod+Shift+Enter",
  runLine: "Alt+Enter",
  runAndAdvance: "Mod+Alt+Enter",
  save: "Mod+S",
  autocomplete: "Mod+Space",
  format: "Mod+Shift+F",
  commandPalette: "Mod+K",
});

export function getVerifiedKeywords(capabilities = []) {
  const set = new Set(BASE_SQL_KEYWORDS);
  for (const cap of capabilities) {
    const extra = CAPABILITY_KEYWORDS[cap];
    if (extra) {
      for (const kw of extra) set.add(kw);
    }
  }
  return set;
}

/**
 * Parse a normalized shortcut descriptor like `Mod+Shift+Enter`, `Alt+Enter`, `Ctrl+Space`
 * and match it cleanly across macOS (`metaKey`), Windows, and Linux (`ctrlKey`).
 */
export function matchesShortcut(ev, combo) {
  if (!combo || typeof combo !== "string") return false;
  const parts = combo
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.length) return false;

  const keyToken = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));

  const wantMod = mods.has("mod");
  const wantCtrl = mods.has("ctrl");
  const wantMeta = mods.has("cmd") || mods.has("meta");
  const wantShift = mods.has("shift");
  const wantAlt = mods.has("alt") || mods.has("option");

  const hasMod = Boolean(ev.metaKey || ev.ctrlKey);
  if (wantMod) {
    if (!hasMod) return false;
  } else {
    if (wantCtrl !== Boolean(ev.ctrlKey)) return false;
    if (wantMeta !== Boolean(ev.metaKey)) return false;
  }
  if (wantShift !== Boolean(ev.shiftKey)) return false;
  if (wantAlt !== Boolean(ev.altKey)) return false;

  const evKey = String(ev.key || "").toLowerCase();
  const evCode = String(ev.code || "").toLowerCase();
  if (keyToken === "enter") return evKey === "enter";
  if (keyToken === "space") return evCode === "space" || evKey === " ";
  if (keyToken === "escape" || keyToken === "esc") return evKey === "escape";
  return evKey === keyToken || evCode === `key${keyToken}`;
}

export function formatShortcutLabel(combo) {
  if (!combo) return "";
  return combo.replace(/\bMod\b/g, "Ctrl/Cmd").replace(/\bAlt\b/g, "Alt/Option");
}

/**
 * Determine whether `offset` sits inside a SQL single-quoted string literal or `--` comment.
 */
export function isInsideStringOrComment(source, offset) {
  const limit = Math.max(0, Math.min(offset, source.length));
  let inString = false;
  let inComment = false;
  for (let i = 0; i < limit; i++) {
    const ch = source[i];
    if (inComment) {
      if (ch === "\n") inComment = false;
      continue;
    }
    if (inString) {
      if (ch === "'") {
        if (i + 1 < limit && source[i + 1] === "'") {
          i++;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
    } else if (ch === "-" && i + 1 < limit && source[i + 1] === "-") {
      inComment = true;
      i++;
    }
  }
  return inString || inComment;
}

/**
 * Automatic parentheses completion helper for the SQL editor.
 * - Typing `(` outside strings/comments inserts `()` with cursor centered, or wraps selected text.
 * - Typing `)` directly before an existing `)` advances past it instead of duplicating.
 * - Pressing Backspace between empty `()` deletes both parentheses cleanly.
 */
export function applyAutoParenEdit({ value, selectionStart, selectionEnd, key }) {
  if (typeof value !== "string") return null;
  if (isInsideStringOrComment(value, selectionStart)) return null;

  if (key === "(") {
    if (selectionStart !== selectionEnd) {
      const selected = value.slice(selectionStart, selectionEnd);
      return {
        value: `${value.slice(0, selectionStart)}(${selected})${value.slice(selectionEnd)}`,
        selectionStart: selectionStart + 1,
        selectionEnd: selectionEnd + 1,
      };
    }
    const nextCh = value[selectionStart] || "";
    if (!nextCh || /[\s;,)]/.test(nextCh)) {
      return {
        value: `${value.slice(0, selectionStart)}()${value.slice(selectionEnd)}`,
        selectionStart: selectionStart + 1,
        selectionEnd: selectionStart + 1,
      };
    }
    return null;
  }

  if (key === ")" && selectionStart === selectionEnd && value[selectionStart] === ")") {
    return {
      value,
      selectionStart: selectionStart + 1,
      selectionEnd: selectionStart + 1,
    };
  }

  if (
    key === "Backspace" &&
    selectionStart === selectionEnd &&
    selectionStart > 0 &&
    value[selectionStart - 1] === "(" &&
    value[selectionStart] === ")"
  ) {
    return {
      value: `${value.slice(0, selectionStart - 1)}${value.slice(selectionStart + 1)}`,
      selectionStart: selectionStart - 1,
      selectionEnd: selectionStart - 1,
    };
  }

  return null;
}

/**
 * Pure tokenizer for syntax highlighting (renders exclusively via DOM text nodes; zero innerHTML).
 */
export function tokenizeForHighlight(source, keywordSet) {
  const tokens = [];
  const re =
    /(--[^\n]*)|('(?:''|[^'])*'?)|(\b-?\d+\b)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|<>|!=|[=<>(),;.*+])|(\s+)|(.)/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    if (m[1]) tokens.push({ cls: "hl-comment", text: m[1] });
    else if (m[2]) tokens.push({ cls: "hl-string", text: m[2] });
    else if (m[3]) tokens.push({ cls: "hl-number", text: m[3] });
    else if (m[4]) {
      const upper = m[4].toUpperCase();
      if (TYPES_SET.has(upper)) tokens.push({ cls: "hl-type", text: m[4] });
      else if (keywordSet.has(upper)) tokens.push({ cls: "hl-keyword", text: m[4] });
      else tokens.push({ cls: "hl-ident", text: m[4] });
    } else if (m[5]) tokens.push({ cls: "hl-op", text: m[5] });
    else tokens.push({ cls: "", text: m[0] });
  }
  return tokens;
}

/**
 * Extract table references and aliases inside the current SQL statement:
 * e.g. `FROM students AS s INNER JOIN enrollments e ON ...` -> Map { 's' => 'students', 'students' => 'students', 'e' => 'enrollments' }.
 */
export function extractStatementAliases(stmtSql, tables = []) {
  const known = new Set(tables.map((t) => t.name.toLowerCase()));
  const map = new Map();
  const re = /\b(?:FROM|JOIN|UPDATE|INTO)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/gi;
  const clauseStop = new Set([
    "WHERE",
    "ON",
    "INNER",
    "LEFT",
    "OUTER",
    "JOIN",
    "GROUP",
    "ORDER",
    "HAVING",
    "LIMIT",
    "OFFSET",
    "SET",
    "VALUES",
    "AS",
  ]);
  let m;
  while ((m = re.exec(stmtSql)) !== null) {
    const tbl = m[1].toLowerCase();
    if (known.has(tbl)) {
      map.set(tbl, tbl);
      const maybeAlias = m[2];
      if (maybeAlias && !clauseStop.has(maybeAlias.toUpperCase())) {
        map.set(maybeAlias.toLowerCase(), tbl);
      }
    }
  }
  return map;
}

/**
 * Pure context-aware SQL completion engine driven strictly by active schema + verified capabilities.
 */
export function computeSqlCompletions({
  value = "",
  cursor = 0,
  tables = [],
  keywordSet = getVerifiedKeywords([]),
  capabilities = [],
  force = false,
}) {
  const capSet = new Set(capabilities);
  const pos = Math.max(0, Math.min(cursor, value.length));
  const { statements } = detectSqlStatements(value);
  const found = findStatementAtCursor(value, pos, statements);
  const activeStmtSql = found.statement ? found.statement.sql : value.slice(0, pos);
  const before = value.slice(0, pos);
  const stmtBefore = found.statement
    ? value.slice(found.statement.startOffset, pos)
    : before.slice(Math.max(0, before.lastIndexOf(";") + 1));

  const aliasMap = extractStatementAliases(activeStmtSql, tables);
  const dotMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]*)$/);
  const wordMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)$/);

  let prefix = "";
  let prefixStart = pos;
  let qualifier = null;

  if (dotMatch) {
    qualifier = dotMatch[1].toLowerCase();
    prefix = dotMatch[2].toLowerCase();
    prefixStart = pos - dotMatch[2].length;
  } else if (wordMatch) {
    prefix = wordMatch[1].toLowerCase();
    prefixStart = pos - wordMatch[1].length;
  } else if (!force) {
    // Allow automatic suggestion right after `CREATE TABLE <name> `, `FROM `, `JOIN `, `ON `
    const endsTrigger =
      /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[A-Za-z_][A-Za-z0-9_]*\s+$/i.test(stmtBefore) ||
      /\b(?:FROM|JOIN|INTO|UPDATE|ON)\s+$/i.test(stmtBefore);
    if (!endsTrigger) {
      return { items: [], prefixStart: pos };
    }
  }

  const items = [];
  const seen = new Set();
  const pushItem = (item) => {
    const key = `${item.kind}:${item.label}:${item.insertText}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  // 1. Qualified `table.` or `alias.` column completions
  if (qualifier) {
    const resolvedName = aliasMap.get(qualifier) || qualifier;
    const targetTable = tables.find((t) => t.name.toLowerCase() === resolvedName);
    if (targetTable?.schema?.columns) {
      for (const col of targetTable.schema.columns) {
        if (!prefix || col.name.toLowerCase().startsWith(prefix)) {
          pushItem({
            label: col.name,
            kind: "column",
            detail: `${targetTable.name} · ${col.data_type}${col.primary_key ? " PK" : ""}`,
            insertText: col.name,
            priority: 0,
          });
        }
      }
    }
    return { items: items.slice(0, 14), prefixStart };
  }

  // 2. CREATE TABLE <name> template completion (Section 16)
  const createTableReady = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*$/i.exec(
    stmtBefore.slice(0, Math.max(0, stmtBefore.length - prefix.length))
  );
  if (createTableReady && !prefix) {
    pushItem({
      label: "(id INTEGER PRIMARY KEY, name TEXT);",
      kind: "template",
      detail: `Columns template for ${createTableReady[1]}`,
      insertText: "(\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL\n);",
      priority: 0,
    });
  }

  const prevSlice = stmtBefore.slice(0, Math.max(0, stmtBefore.length - prefix.length)).trimEnd();
  const prevWordMatch = prevSlice.match(/([A-Za-z_]+)$/);
  const prevWord = prevWordMatch ? prevWordMatch[1].toUpperCase() : "";
  const inCreateParens =
    /^\s*CREATE\s+TABLE\b/i.test(stmtBefore) &&
    (stmtBefore.match(/\(/g) || []).length > (stmtBefore.match(/\)/g) || []).length;

  // 3. JOIN ON smart foreign-key & matching-column pair suggestions
  if (prevWord === "ON" && capSet.has("sql.joins") && aliasMap.size >= 2) {
    const entries = [];
    for (const [qual, tblName] of aliasMap.entries()) {
      // Prefer explicit short alias over full table name when both map to same table
      const existing = entries.find((e) => e.tblName === tblName);
      if (!existing) entries.push({ qual, tblName });
      else if (qual !== tblName) existing.qual = qual;
    }
    if (entries.length >= 2) {
      const [left, right] = entries;
      const lt = tables.find((t) => t.name.toLowerCase() === left.tblName);
      const rt = tables.find((t) => t.name.toLowerCase() === right.tblName);
      if (lt?.schema?.columns && rt?.schema?.columns) {
        // Check foreign keys in either direction
        for (const col of lt.schema.columns) {
          if (col.foreign_key && col.foreign_key.ref_table === rt.name) {
            const expr = `${left.qual}.${col.name} = ${right.qual}.${col.foreign_key.ref_column}`;
            pushItem({ label: expr, kind: "template", detail: "FK join", insertText: expr, priority: 0 });
          }
        }
        for (const col of rt.schema.columns) {
          if (col.foreign_key && col.foreign_key.ref_table === lt.name) {
            const expr = `${right.qual}.${col.name} = ${left.qual}.${col.foreign_key.ref_column}`;
            pushItem({ label: expr, kind: "template", detail: "FK join", insertText: expr, priority: 0 });
          }
        }
        // Matching column names
        for (const lcol of lt.schema.columns) {
          for (const rcol of rt.schema.columns) {
            if (lcol.name === rcol.name) {
              const expr = `${left.qual}.${lcol.name} = ${right.qual}.${rcol.name}`;
              pushItem({ label: expr, kind: "template", detail: "Join condition", insertText: expr, priority: 0 });
            }
          }
        }
      }
    }
  }

  // 4. Inside CREATE TABLE (...) -> data types & verified constraints
  if (inCreateParens) {
    const colTypes = ["INTEGER", "TEXT", "BOOLEAN"];
    const constraints = ["PRIMARY KEY", "NOT NULL"];
    if (capSet.has("sql.constraints_extended")) {
      constraints.push("UNIQUE", "DEFAULT ", "CHECK ()", "REFERENCES ", "ON DELETE CASCADE", "ON DELETE RESTRICT");
    }
    for (const t of colTypes) {
      if (!prefix || t.toLowerCase().startsWith(prefix)) {
        pushItem({ label: t, kind: "type", detail: "Data type", insertText: t, priority: 0 });
      }
    }
    for (const c of constraints) {
      if (!prefix || c.toLowerCase().startsWith(prefix)) {
        pushItem({ label: c.trim(), kind: "keyword", detail: "Constraint", insertText: c, priority: 1 });
      }
    }
  }

  // 5. Statement-start templates when cursor is at the start of a statement
  const atStatementStart = !prevSlice || /^(--[^\n]*\n?)*$/.test(prevSlice);
  if (atStatementStart) {
    const firstTbl = tables[0]?.name || "items";
    const templates = [
      { label: "SELECT * FROM ...", detail: "Query template", insertText: `SELECT * FROM ${firstTbl};` },
      {
        label: "CREATE TABLE ... (...)",
        detail: "Table template",
        insertText: "CREATE TABLE new_table (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL\n);",
      },
      { label: "INSERT INTO ... VALUES (...)", detail: "Insert template", insertText: `INSERT INTO ${firstTbl} VALUES (1, 'value');` },
      { label: "UPDATE ... SET ... WHERE ...", detail: "Update template", insertText: `UPDATE ${firstTbl} SET name = 'updated' WHERE id = 1;` },
      { label: "DELETE FROM ... WHERE ...", detail: "Delete template", insertText: `DELETE FROM ${firstTbl} WHERE id = 1;` },
    ];
    if (capSet.has("sql.transactions")) {
      templates.push({ label: "BEGIN; ... COMMIT;", detail: "Transaction block", insertText: "BEGIN;\n\nCOMMIT;" });
    }
    if (capSet.has("kv.core")) {
      templates.push({ label: "KV SET 'key' 'value' EX 300;", detail: "Key-value set with TTL", insertText: "KV SET 'key' 'value' EX 300;" });
      templates.push({ label: "KV GET 'key';", detail: "Key-value lookup", insertText: "KV GET 'key';" });
    }
    for (const tpl of templates) {
      if (!prefix || tpl.label.toLowerCase().startsWith(prefix) || tpl.insertText.toLowerCase().startsWith(prefix)) {
        pushItem({ ...tpl, kind: "template", priority: 2 });
      }
    }
  }

  // 6. Active catalog tables (prioritized after FROM/JOIN/INTO/UPDATE/TABLE)
  const expectsTable = ["FROM", "JOIN", "INTO", "UPDATE", "TABLE", "REFERENCES"].includes(prevWord);
  for (const t of tables) {
    if (!prefix || t.name.toLowerCase().startsWith(prefix)) {
      pushItem({
        label: t.name,
        kind: "table",
        detail: `${t.row_count ?? 0} rows`,
        insertText: t.name,
        priority: expectsTable ? 0 : 1,
      });
    }
  }

  // 7. Table aliases defined in the active statement
  if (!expectsTable) {
    for (const [alias, tblName] of aliasMap.entries()) {
      if (alias !== tblName && (!prefix || alias.startsWith(prefix))) {
        pushItem({
          label: alias,
          kind: "alias",
          detail: `alias -> ${tblName}`,
          insertText: `${alias}.`,
          priority: 0,
        });
      }
    }
  }

  // 8. Columns (prioritize columns from tables referenced in the current statement!)
  if (!expectsTable && !inCreateParens) {
    const referencedTables = new Set(aliasMap.values());
    for (const t of tables) {
      const isReferenced = referencedTables.size === 0 || referencedTables.has(t.name.toLowerCase());
      for (const col of t.schema?.columns || []) {
        if (!prefix || col.name.toLowerCase().startsWith(prefix)) {
          pushItem({
            label: col.name,
            kind: "column",
            detail: `${t.name} (${col.data_type})`,
            insertText: col.name,
            priority: isReferenced ? 0 : 1,
          });
        }
      }
    }
  }

  // 9. Aggregate functions when supported
  if (capSet.has("sql.aggregates") && !expectsTable && !inCreateParens) {
    for (const fn of AGGREGATE_SET) {
      if (!prefix || fn.toLowerCase().startsWith(prefix)) {
        pushItem({
          label: fn === "COUNT" ? "COUNT(*)" : `${fn}()`,
          kind: "function",
          detail: "Aggregate",
          insertText: fn === "COUNT" ? "COUNT(*)" : `${fn}(`,
          priority: 1,
        });
      }
    }
  }

  // 10. Verified SQL keywords from active Wasm capability registry
  if (!expectsTable || prefix.length >= 2) {
    for (const kw of keywordSet) {
      if (!prefix || kw.toLowerCase().startsWith(prefix)) {
        pushItem({
          label: kw,
          kind: TYPES_SET.has(kw) ? "type" : "keyword",
          detail: TYPES_SET.has(kw) ? "Data type" : "SQL",
          insertText: kw,
          priority: 2,
        });
      }
    }
  }

  items.sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2) || a.label.localeCompare(b.label));
  return { items: items.slice(0, 12), prefixStart };
}

export class SqlCodeEditor {
  constructor({
    textarea,
    highlightEl,
    gutterEl,
    autocompleteEl,
    onChange = null,
    onSelectionChange = null,
    onRunStatement = null,
    onShortcut = null,
    shortcuts = DEFAULT_SHORTCUTS,
  }) {
    this.textarea = textarea;
    this.highlightEl = highlightEl;
    this.gutterEl = gutterEl;
    this.autocompleteEl = autocompleteEl;
    this.onChange = onChange;
    this.onSelectionChange = onSelectionChange;
    this.onRunStatement = onRunStatement;
    this.onShortcut = onShortcut;
    this.shortcuts = { ...DEFAULT_SHORTCUTS, ...(shortcuts || {}) };

    this.capabilities = [];
    this.keywordSet = getVerifiedKeywords([]);
    this.tables = [];
    this.statements = [];
    this.errorLocation = null; // { start, end, line, column }
    this.highlightRange = null; // { startLine, endLine, kind: "executing" | "preview" }
    this.activeStatement = null;

    this.acItems = [];
    this.acIndex = 0;
    this.acOpen = false;
    this.acPrefixStart = 0;

    this._bind();
    this.render();
  }

  setShortcuts(nextShortcuts) {
    this.shortcuts = { ...DEFAULT_SHORTCUTS, ...(nextShortcuts || {}) };
  }

  setCapabilities(caps) {
    this.capabilities = Array.isArray(caps) ? caps : [];
    this.keywordSet = getVerifiedKeywords(this.capabilities);
    this.render();
  }

  setCatalog(tables) {
    this.tables = Array.isArray(tables) ? tables : [];
  }

  setValue(text, { preserveCursor = false, cursorOffset = null } = {}) {
    const start = this.textarea.selectionStart;
    const end = this.textarea.selectionEnd;
    this.textarea.value = String(text ?? "");
    if (typeof cursorOffset === "number") {
      const clamped = Math.max(0, Math.min(cursorOffset, this.textarea.value.length));
      this.textarea.selectionStart = clamped;
      this.textarea.selectionEnd = clamped;
    } else if (preserveCursor) {
      this.textarea.selectionStart = Math.min(start, this.textarea.value.length);
      this.textarea.selectionEnd = Math.min(end, this.textarea.value.length);
    }
    this.errorLocation = null;
    this.highlightRange = null;
    this.closeAutocomplete();
    this.render();
    this._emitSelectionState();
  }

  getValue() {
    return this.textarea.value;
  }

  getSelection() {
    const start = this.textarea.selectionStart;
    const end = this.textarea.selectionEnd;
    return {
      selectionStart: start,
      selectionEnd: end,
      hasSelection: end > start,
      selectedText: end > start ? this.textarea.value.slice(start, end) : "",
    };
  }

  getSelectionOrAll() {
    const { selectionStart, selectionEnd, hasSelection, selectedText } = this.getSelection();
    if (hasSelection) {
      return { text: selectedText, isSelection: true, selectionStart, selectionEnd };
    }
    return { text: this.textarea.value, isSelection: false, selectionStart, selectionEnd };
  }

  getStatements() {
    return this.statements;
  }

  setCursorOffset(offset, { focus = true, scrollIntoView = true } = {}) {
    const clamped = Math.max(0, Math.min(Number(offset) || 0, this.textarea.value.length));
    if (focus) this.textarea.focus();
    if (typeof this.textarea.setSelectionRange === "function") {
      this.textarea.setSelectionRange(clamped, clamped);
    }
    this._syncCursorVisuals();
    if (scrollIntoView) this._scrollLineIntoView(this._lineForOffset(clamped));
    this._emitSelectionState();
  }

  replaceRange(startOffset, endOffset, replacement) {
    const val = this.textarea.value;
    const s = Math.max(0, Math.min(startOffset, val.length));
    const e = Math.max(s, Math.min(endOffset, val.length));
    const nextVal = `${val.slice(0, s)}${replacement}${val.slice(e)}`;
    this.textarea.value = nextVal;
    this.textarea.selectionStart = s;
    this.textarea.selectionEnd = s + replacement.length;
    this.errorLocation = null;
    this.highlightRange = null;
    this.closeAutocomplete();
    this.render();
    this.textarea.focus();
    if (typeof this.onChange === "function") this.onChange(nextVal);
    this._emitSelectionState();
  }

  setExecutionHighlight(range, kind = "executing") {
    if (!range) {
      this.highlightRange = null;
    } else {
      this.highlightRange = {
        startLine: range.startLine,
        endLine: range.endLine ?? range.startLine,
        kind,
      };
    }
    this.render();
  }

  clearExecutionHighlight() {
    if (this.highlightRange) {
      this.highlightRange = null;
      this.render();
    }
  }

  setErrorLocation(loc, { focus = true } = {}) {
    this.errorLocation = loc || null;
    this.render();
    if (loc && typeof this.textarea.setSelectionRange === "function") {
      if (focus) this.textarea.focus();
      const s = Math.max(0, Math.min(loc.start, this.textarea.value.length));
      const e = Math.min(Math.max(loc.end, s + 1), this.textarea.value.length);
      this.textarea.setSelectionRange(s, e);
      this._scrollLineIntoView(loc.line);
    }
  }

  clearErrorLocation() {
    if (this.errorLocation !== null) {
      this.errorLocation = null;
      this.render();
    }
  }

  focus() {
    this.textarea.focus();
  }

  _lineForOffset(offset) {
    const before = this.textarea.value.slice(0, Math.max(0, offset));
    return before.split("\n").length;
  }

  _scrollLineIntoView(lineNum) {
    const lineHeight = parseFloat(getComputedStyle(this.textarea).lineHeight) || 21;
    const targetY = Math.max(0, (lineNum - 2) * lineHeight);
    if (
      targetY < this.textarea.scrollTop ||
      targetY > this.textarea.scrollTop + this.textarea.clientHeight - lineHeight * 2
    ) {
      this.textarea.scrollTop = targetY;
      this.highlightEl.scrollTop = targetY;
      this.gutterEl.scrollTop = targetY;
    }
  }

  _syncCursorVisuals() {
    const sel = this.getSelection();
    const found = findStatementAtCursor(this.textarea.value, sel.selectionStart, this.statements);
    const nextActive = found.statement || null;
    const prevKey = this.activeStatement
      ? `${this.activeStatement.startLine}:${this.activeStatement.endLine}`
      : "";
    const nextKey = nextActive ? `${nextActive.startLine}:${nextActive.endLine}` : "";
    this.activeStatement = nextActive;
    if (prevKey !== nextKey) {
      this.render();
    }
  }

  _emitSelectionState() {
    if (typeof this.onSelectionChange !== "function") return;
    const sel = this.getSelection();
    this.onSelectionChange({
      ...sel,
      statements: this.statements,
      activeStatement: this.activeStatement,
    });
  }

  _bind() {
    this.textarea.addEventListener("input", () => {
      this.errorLocation = null;
      this.highlightRange = null;
      this.render();
      this._emitSelectionState();
      if (typeof this.onChange === "function") this.onChange(this.textarea.value);
      this._maybeTriggerAutocomplete();
    });

    const onCursorMove = () => {
      this._syncCursorVisuals();
      this._emitSelectionState();
    };
    this.textarea.addEventListener("keyup", onCursorMove);
    this.textarea.addEventListener("mouseup", onCursorMove);
    this.textarea.addEventListener("click", onCursorMove);
    this.textarea.addEventListener("select", onCursorMove);

    this.textarea.addEventListener("scroll", () => {
      this.highlightEl.scrollTop = this.textarea.scrollTop;
      this.highlightEl.scrollLeft = this.textarea.scrollLeft;
      this.gutterEl.scrollTop = this.textarea.scrollTop;
    });

    this.textarea.addEventListener("blur", () => {
      setTimeout(() => {
        if (
          document.activeElement !== this.textarea &&
          !this.autocompleteEl.contains(document.activeElement)
        ) {
          this.closeAutocomplete();
        }
      }, 120);
    });

    this.textarea.addEventListener("keydown", (ev) => {
      // Check customizable execution / editor shortcuts first (order: most-specific modifiers first!)
      const checkOrder = [
        "runAndAdvance",
        "runScript",
        "runLine",
        "run",
        "format",
        "save",
      ];
      for (const action of checkOrder) {
        if (matchesShortcut(ev, this.shortcuts[action])) {
          ev.preventDefault();
          this.closeAutocomplete();
          if (typeof this.onShortcut === "function") {
            this.onShortcut(action);
          }
          return;
        }
      }

      // Explicit autocomplete trigger (Ctrl+Space or Cmd+Space or custom)
      if (
        matchesShortcut(ev, this.shortcuts.autocomplete) ||
        ((ev.ctrlKey || ev.metaKey) && ev.code === "Space")
      ) {
        ev.preventDefault();
        this.openAutocomplete(true);
        return;
      }

      if (this.acOpen) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          this.acIndex = (this.acIndex + 1) % this.acItems.length;
          this._renderAutocomplete();
          return;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          this.acIndex = (this.acIndex - 1 + this.acItems.length) % this.acItems.length;
          this._renderAutocomplete();
          return;
        }
        if (ev.key === "Enter" || ev.key === "Tab") {
          ev.preventDefault();
          this._acceptAutocomplete(this.acItems[this.acIndex]);
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          this.closeAutocomplete();
          return;
        }
      }

      // Automatic parentheses completion outside strings and comments
      if (
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.altKey &&
        (ev.key === "(" || ev.key === ")" || ev.key === "Backspace")
      ) {
        const edit = applyAutoParenEdit({
          value: this.textarea.value,
          selectionStart: this.textarea.selectionStart,
          selectionEnd: this.textarea.selectionEnd,
          key: ev.key,
        });
        if (edit) {
          ev.preventDefault();
          this.textarea.value = edit.value;
          this.textarea.selectionStart = edit.selectionStart;
          this.textarea.selectionEnd = edit.selectionEnd;
          this.render();
          this._emitSelectionState();
          if (typeof this.onChange === "function") this.onChange(this.textarea.value);
          return;
        }
      }

      // Tab inserts two spaces when autocomplete is closed
      if (ev.key === "Tab" && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        const start = this.textarea.selectionStart;
        const end = this.textarea.selectionEnd;
        const val = this.textarea.value;
        this.textarea.value = `${val.slice(0, start)}  ${val.slice(end)}`;
        this.textarea.selectionStart = this.textarea.selectionEnd = start + 2;
        this.render();
        this._emitSelectionState();
        if (typeof this.onChange === "function") this.onChange(this.textarea.value);
      }
    });
  }

  _maybeTriggerAutocomplete() {
    const cursor = this.textarea.selectionStart;
    const before = this.textarea.value.slice(0, cursor);
    if (
      /[A-Za-z_][A-Za-z0-9_]*\.$/.test(before) ||
      /[A-Za-z_][A-Za-z0-9_]{1,}$/.test(before) ||
      /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[A-Za-z_][A-Za-z0-9_]*\s+$/.test(before) ||
      /\b(?:FROM|JOIN|ON)\s+$/i.test(before)
    ) {
      this.openAutocomplete(false);
    } else {
      this.closeAutocomplete();
    }
  }

  openAutocomplete(force = false) {
    const { items, prefixStart } = computeSqlCompletions({
      value: this.textarea.value,
      cursor: this.textarea.selectionStart,
      tables: this.tables,
      keywordSet: this.keywordSet,
      capabilities: this.capabilities,
      force,
    });
    if (!items.length) {
      this.closeAutocomplete();
      return;
    }
    this.acItems = items;
    this.acIndex = 0;
    this.acPrefixStart = prefixStart;
    this.acOpen = true;
    this._renderAutocomplete();
  }

  closeAutocomplete() {
    this.acOpen = false;
    this.acItems = [];
    this.autocompleteEl.hidden = true;
    this.autocompleteEl.textContent = "";
  }

  _acceptAutocomplete(item) {
    if (!item) return;
    const val = this.textarea.value;
    const cursor = this.textarea.selectionStart;
    const nextVal = `${val.slice(0, this.acPrefixStart)}${item.insertText}${val.slice(cursor)}`;
    const nextPos = this.acPrefixStart + item.insertText.length;
    this.textarea.value = nextVal;
    this.textarea.selectionStart = this.textarea.selectionEnd = nextPos;
    this.closeAutocomplete();
    this.render();
    this.textarea.focus();
    this._emitSelectionState();
    if (typeof this.onChange === "function") this.onChange(nextVal);
  }

  _renderAutocomplete() {
    this.autocompleteEl.textContent = "";
    const list = document.createElement("ul");
    list.className = "ac-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "SQL completions");

    this.acItems.forEach((item, idx) => {
      const li = document.createElement("li");
      li.setAttribute("role", "presentation");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ac-item${idx === this.acIndex ? " is-active" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === this.acIndex));

      const kind = document.createElement("span");
      kind.className = `ac-kind ac-kind-${item.kind}`;
      kind.textContent =
        item.kind === "template"
          ? "TPL"
          : item.kind === "function"
            ? "FN"
            : item.kind.slice(0, 3).toUpperCase();

      const label = document.createElement("span");
      label.className = "ac-label mono";
      label.textContent = item.label;

      const detail = document.createElement("span");
      detail.className = "ac-detail";
      detail.textContent = item.detail;

      btn.append(kind, label, detail);
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this._acceptAutocomplete(item);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });

    this.autocompleteEl.appendChild(list);
    this.autocompleteEl.hidden = false;
  }

  _appendTokensForLine(container, lineText, lineStartOffset, errLoc) {
    if (!lineText) {
      container.appendChild(document.createTextNode("\u200B"));
      return;
    }
    const tokens = tokenizeForHighlight(lineText, this.keywordSet);
    let cursor = lineStartOffset;
    for (const tok of tokens) {
      const tokEnd = cursor + tok.text.length;
      const overlapsErr =
        errLoc && tokEnd > errLoc.start && cursor < Math.max(errLoc.end, errLoc.start + 1);
      if (overlapsErr) {
        const mark = document.createElement("mark");
        mark.className = `hl-error-token${tok.cls ? ` ${tok.cls}` : ""}`;
        mark.textContent = tok.text;
        container.appendChild(mark);
      } else if (!tok.cls) {
        container.appendChild(document.createTextNode(tok.text));
      } else {
        const span = document.createElement("span");
        span.className = tok.cls;
        span.textContent = tok.text;
        container.appendChild(span);
      }
      cursor = tokEnd;
    }
  }

  render() {
    const source = this.textarea.value;
    const lines = source.split("\n");
    const detected = detectSqlStatements(source);
    this.statements = detected.statements || [];

    const sel = this.getSelection();
    const found = findStatementAtCursor(source, sel.selectionStart, this.statements);
    this.activeStatement = found.statement || null;

    // Map first line of each complete/balanced executable statement to its gutter Run control
    const stmtByStartLine = new Map();
    for (const st of this.statements) {
      if (!st.parensBalanced) continue;
      if (!stmtByStartLine.has(st.startLine)) {
        stmtByStartLine.set(st.startLine, st);
      }
    }

    const activeRange = this.highlightRange
      ? this.highlightRange
      : this.activeStatement
        ? {
            startLine: this.activeStatement.startLine,
            endLine: this.activeStatement.endLine,
            kind: "cursor",
          }
        : null;

    // 1. Gutter with line numbers and per-statement executable Run buttons
    const gutterFrag = document.createDocumentFragment();
    for (let i = 1; i <= lines.length; i++) {
      const row = document.createElement("div");
      const inRange = activeRange && i >= activeRange.startLine && i <= activeRange.endLine;
      const isErr = this.errorLocation?.line === i;
      row.className = [
        "ed-gutter-row",
        inRange ? `is-range-${activeRange.kind}` : "",
        isErr ? "is-error" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const stmtOnLine = stmtByStartLine.get(i);
      if (stmtOnLine) {
        const runBtn = document.createElement("button");
        runBtn.type = "button";
        runBtn.className = "ed-gutter-run";
        runBtn.dataset.stmtIndex = String(stmtOnLine.index);
        runBtn.dataset.stmtLine = String(i);
        runBtn.setAttribute(
          "aria-label",
          `Run statement ${stmtOnLine.index + 1} (${stmtOnLine.command}, line ${i})`
        );
        runBtn.title = `Run ${stmtOnLine.command} (statement ${stmtOnLine.index + 1}, line ${i})`;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 12 12");
        svg.setAttribute("aria-hidden", "true");
        const poly = document.createElementNS("http://www.w3.org/2000/svg", "path");
        poly.setAttribute("d", "M3 2.2L10 6L3 9.8Z");
        poly.setAttribute("fill", "currentColor");
        svg.appendChild(poly);
        runBtn.appendChild(svg);
        runBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof this.onRunStatement === "function") {
            this.onRunStatement(stmtOnLine);
          }
        });
        row.appendChild(runBtn);
      } else {
        const spacer = document.createElement("span");
        spacer.className = "ed-gutter-spacer";
        spacer.setAttribute("aria-hidden", "true");
        row.appendChild(spacer);
      }

      const num = document.createElement("span");
      num.className = `ed-line-num${isErr ? " is-error" : ""}`;
      num.textContent = String(i);
      row.appendChild(num);
      gutterFrag.appendChild(row);
    }
    this.gutterEl.textContent = "";
    this.gutterEl.appendChild(gutterFrag);

    // 2. Per-line syntax highlighted code layer with statement/error backgrounds
    const codeFrag = document.createDocumentFragment();
    let offset = 0;
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const lineText = lines[i];
      const div = document.createElement("div");
      const inRange = activeRange && lineNum >= activeRange.startLine && lineNum <= activeRange.endLine;
      const isErr = this.errorLocation?.line === lineNum;
      div.className = [
        "ed-code-line",
        inRange ? `is-range-${activeRange.kind}` : "",
        isErr ? "is-error-line" : "",
      ]
        .filter(Boolean)
        .join(" ");
      this._appendTokensForLine(div, lineText, offset, isErr ? this.errorLocation : null);
      codeFrag.appendChild(div);
      offset += lineText.length + 1;
    }

    this.highlightEl.textContent = "";
    this.highlightEl.appendChild(codeFrag);

    this.highlightEl.scrollTop = this.textarea.scrollTop;
    this.highlightEl.scrollLeft = this.textarea.scrollLeft;
    this.gutterEl.scrollTop = this.textarea.scrollTop;
  }
}
