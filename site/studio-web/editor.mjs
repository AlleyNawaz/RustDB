// Lightweight, XSS-safe SQL code editor for RustDB Web Studio.
// Provides:
// - Synchronized line-number gutter + syntax highlighting overlay over a native <textarea>
//   (preserving native selection, clipboard, IME, screen readers, mobile virtual keyboards, and undo/redo).
// - Schema-based autocomplete driven strictly by active database catalog + verified capabilities.
// - Inline UTF-8 error span highlighting and keyboard navigation (Tab indent, Ctrl+Space completions).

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
  "sql.constraints_extended": ["UNIQUE", "DEFAULT", "CHECK", "REFERENCES", "FOREIGN", "ON", "RESTRICT", "CASCADE"],
  "sql.joins": ["INNER", "LEFT", "OUTER", "JOIN", "AS", "ON"],
  "sql.aggregates": ["COUNT", "SUM", "AVG", "MIN", "MAX", "GROUP", "HAVING", "DISTINCT"],
  "sql.predicates_extended": ["LIKE", "ESCAPE", "IN", "BETWEEN"],
  "sql.transactions": ["BEGIN", "TRANSACTION", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE", "TO"],
  "sql.secondary_indexes": ["INDEX"],
  "kv.core": ["KV", "GET", "DEL", "EXISTS", "EX", "TTL", "KEYS"],
};

const TYPES_SET = new Set(["INTEGER", "TEXT", "BOOLEAN"]);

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

export class SqlCodeEditor {
  constructor({
    textarea,
    highlightEl,
    gutterEl,
    autocompleteEl,
    onChange = null,
    onRunShortcut = null,
    onRunScriptShortcut = null,
  }) {
    this.textarea = textarea;
    this.highlightEl = highlightEl;
    this.gutterEl = gutterEl;
    this.autocompleteEl = autocompleteEl;
    this.onChange = onChange;
    this.onRunShortcut = onRunShortcut;
    this.onRunScriptShortcut = onRunScriptShortcut;

    this.capabilities = [];
    this.keywordSet = getVerifiedKeywords([]);
    this.tables = []; // [{ name, schema: { columns: [{ name, data_type, primary_key, nullable }] } }]
    this.errorLine = null;
    this.acItems = [];
    this.acIndex = 0;
    this.acOpen = false;
    this.acPrefixStart = 0;

    this._bind();
    this.render();
  }

  setCapabilities(caps) {
    this.capabilities = Array.isArray(caps) ? caps : [];
    this.keywordSet = getVerifiedKeywords(this.capabilities);
    this.render();
  }

  setCatalog(tables) {
    this.tables = Array.isArray(tables) ? tables : [];
  }

  setValue(text, { preserveCursor = false } = {}) {
    const start = this.textarea.selectionStart;
    const end = this.textarea.selectionEnd;
    this.textarea.value = String(text ?? "");
    if (preserveCursor) {
      this.textarea.selectionStart = Math.min(start, this.textarea.value.length);
      this.textarea.selectionEnd = Math.min(end, this.textarea.value.length);
    }
    this.errorLine = null;
    this.closeAutocomplete();
    this.render();
  }

  getValue() {
    return this.textarea.value;
  }

  getSelectionOrAll() {
    const start = this.textarea.selectionStart;
    const end = this.textarea.selectionEnd;
    if (end > start) {
      return { text: this.textarea.value.slice(start, end), isSelection: true };
    }
    return { text: this.textarea.value, isSelection: false };
  }

  setErrorLocation(loc) {
    this.errorLine = loc ? loc.line : null;
    this.render();
    if (loc && typeof this.textarea.setSelectionRange === "function") {
      this.textarea.focus();
      const s = Math.min(loc.start, this.textarea.value.length);
      const e = Math.min(Math.max(loc.end, s + 1), this.textarea.value.length);
      this.textarea.setSelectionRange(s, e);
    }
  }

  clearErrorLocation() {
    if (this.errorLine !== null) {
      this.errorLine = null;
      this.render();
    }
  }

  focus() {
    this.textarea.focus();
  }

  _bind() {
    this.textarea.addEventListener("input", () => {
      this.errorLine = null;
      this.render();
      if (typeof this.onChange === "function") this.onChange(this.textarea.value);
      this._maybeTriggerAutocomplete();
    });

    this.textarea.addEventListener("scroll", () => {
      this.highlightEl.scrollTop = this.textarea.scrollTop;
      this.highlightEl.scrollLeft = this.textarea.scrollLeft;
      this.gutterEl.scrollTop = this.textarea.scrollTop;
    });

    this.textarea.addEventListener("blur", () => {
      // Allow click on autocomplete item or toolbar Complete button before hiding.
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
      // Run shortcuts: Ctrl/Cmd+Enter (statement/selection) & Shift+Ctrl/Cmd+Enter (script)
      if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
        ev.preventDefault();
        this.closeAutocomplete();
        if (ev.shiftKey && typeof this.onRunScriptShortcut === "function") {
          this.onRunScriptShortcut();
        } else if (typeof this.onRunShortcut === "function") {
          this.onRunShortcut();
        }
        return;
      }

      // Explicit autocomplete trigger: Ctrl+Space
      if (ev.ctrlKey && ev.code === "Space") {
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

      // Tab inserts two spaces when autocomplete is closed
      if (ev.key === "Tab" && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        const start = this.textarea.selectionStart;
        const end = this.textarea.selectionEnd;
        const val = this.textarea.value;
        this.textarea.value = `${val.slice(0, start)}  ${val.slice(end)}`;
        this.textarea.selectionStart = this.textarea.selectionEnd = start + 2;
        this.render();
        if (typeof this.onChange === "function") this.onChange(this.textarea.value);
      }
    });
  }

  _computeCompletions(force = false) {
    const cursor = this.textarea.selectionStart;
    const before = this.textarea.value.slice(0, cursor);
    const wordMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    const dotMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]*)$/);

    let prefix = "";
    let prefixStart = cursor;
    let tableFilter = null;

    if (dotMatch) {
      tableFilter = dotMatch[1].toLowerCase();
      prefix = dotMatch[2].toLowerCase();
      prefixStart = cursor - dotMatch[2].length;
    } else if (wordMatch) {
      prefix = wordMatch[1].toLowerCase();
      prefixStart = cursor - wordMatch[1].length;
    } else if (!force) {
      return { items: [], prefixStart: cursor };
    }

    const prevTokenMatch = before.slice(0, prefixStart).trimEnd().match(/([A-Za-z_]+)$/);
    const prevWord = prevTokenMatch ? prevTokenMatch[1].toUpperCase() : "";
    const expectsTable = ["FROM", "JOIN", "INTO", "UPDATE", "TABLE", "ON"].includes(prevWord);

    const items = [];
    const seen = new Set();

    // 1. Qualified table.column completions
    if (tableFilter) {
      const targetTable = this.tables.find((t) => t.name.toLowerCase() === tableFilter);
      if (targetTable?.schema?.columns) {
        for (const col of targetTable.schema.columns) {
          if (!prefix || col.name.toLowerCase().startsWith(prefix)) {
            items.push({
              label: col.name,
              kind: "column",
              detail: `${targetTable.name}.${col.data_type}${col.primary_key ? " PK" : ""}`,
              insertText: col.name,
            });
          }
        }
      }
      return { items: items.slice(0, 12), prefixStart };
    }

    // 2. Active catalog tables
    for (const t of this.tables) {
      if (!prefix || t.name.toLowerCase().startsWith(prefix)) {
        const key = `t:${t.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({
            label: t.name,
            kind: "table",
            detail: `${t.row_count ?? 0} rows`,
            insertText: t.name,
            priority: expectsTable ? 0 : 1,
          });
        }
      }
    }

    // 3. Active catalog columns
    if (!expectsTable) {
      for (const t of this.tables) {
        for (const col of t.schema?.columns || []) {
          if (!prefix || col.name.toLowerCase().startsWith(prefix)) {
            const key = `c:${col.name}:${t.name}`;
            if (!seen.has(key)) {
              seen.add(key);
              items.push({
                label: col.name,
                kind: "column",
                detail: `${t.name} (${col.data_type})`,
                insertText: col.name,
                priority: 1,
              });
            }
          }
        }
      }
    }

    // 4. Verified SQL keywords from active capability registry
    if (!expectsTable || prefix.length >= 2) {
      for (const kw of this.keywordSet) {
        if (!prefix || kw.toLowerCase().startsWith(prefix)) {
          const key = `k:${kw}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({
              label: kw,
              kind: "keyword",
              detail: "SQL",
              insertText: kw,
              priority: 2,
            });
          }
        }
      }
    }

    items.sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2) || a.label.localeCompare(b.label));
    return { items: items.slice(0, 10), prefixStart };
  }

  _maybeTriggerAutocomplete() {
    const cursor = this.textarea.selectionStart;
    const before = this.textarea.value.slice(0, cursor);
    if (/[A-Za-z_][A-Za-z0-9_]*\.$/.test(before) || /[A-Za-z_][A-Za-z0-9_]{1,}$/.test(before)) {
      this.openAutocomplete(false);
    } else {
      this.closeAutocomplete();
    }
  }

  openAutocomplete(force = false) {
    const { items, prefixStart } = this._computeCompletions(force);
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
      kind.textContent = item.kind.slice(0, 3).toUpperCase();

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

  render() {
    const source = this.textarea.value;
    const lines = source.split("\n");

    // 1. Line numbers gutter
    const gutterFrag = document.createDocumentFragment();
    for (let i = 1; i <= lines.length; i++) {
      const div = document.createElement("div");
      div.className = `ed-line-num${this.errorLine === i ? " is-error" : ""}`;
      div.textContent = String(i);
      gutterFrag.appendChild(div);
    }
    this.gutterEl.textContent = "";
    this.gutterEl.appendChild(gutterFrag);

    // 2. Highlighted code layer (text nodes only, strict XSS safety)
    const frag = document.createDocumentFragment();
    const tokens = tokenizeForHighlight(source, this.keywordSet);
    for (const tok of tokens) {
      if (!tok.cls) {
        frag.appendChild(document.createTextNode(tok.text));
      } else {
        const span = document.createElement("span");
        span.className = tok.cls;
        span.textContent = tok.text;
        frag.appendChild(span);
      }
    }
    // Preserve trailing newline scroll alignment with <textarea>
    frag.appendChild(document.createTextNode("\n"));
    this.highlightEl.textContent = "";
    this.highlightEl.appendChild(frag);

    this.highlightEl.scrollTop = this.textarea.scrollTop;
    this.highlightEl.scrollLeft = this.textarea.scrollLeft;
    this.gutterEl.scrollTop = this.textarea.scrollTop;
  }
}
