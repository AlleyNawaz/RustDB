// Shared browser runtime protocol, safe quoting, UTF-8 span mapping,
// and lossless CSV/JSON/SQL interchange helpers for RustDB Web Studio.
// Zero dependencies; safe for both browser worker/UI and Node unit tests.

export const PROTOCOL_VERSION = 2;

export const STARTUP_STATES = Object.freeze({
  BOOT: "boot",
  LOADING_ASSETS: "loading_assets",
  INITIALIZING_ENGINE: "initializing_engine",
  INSPECTING_STORAGE: "inspecting_storage",
  OPENING_WORKSPACE: "opening_workspace",
  READY: "ready",
  TEMPORARY: "temporary",
  READONLY: "readonly",
  SAVING: "saving",
  BUSY: "busy",
  RECOVERY_REQUIRED: "recovery_required",
  ERROR: "error",
});

export const EXECUTION_STATUS = Object.freeze({
  READY: "ready",
  VALIDATING: "validating",
  RUNNING: "running",
  SAVING: "saving",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
  NOT_EXECUTED: "not_executed",
  TRANSACTION_PENDING: "transaction_pending",
});

export class StudioError extends Error {
  constructor(
    code,
    message,
    {
      category = "engine",
      span = null,
      uncertain = false,
      detail = null,
      httpStatus = 0,
      recoverable = true,
    } = {}
  ) {
    super(message);
    this.name = "StudioError";
    this.code = code || "studio_error";
    this.category = category;
    this.span = span;
    this.uncertain = Boolean(uncertain);
    this.detail = detail;
    this.httpStatus = httpStatus;
    this.recoverable = Boolean(recoverable);
  }

  toJSON() {
    return {
      code: this.code,
      category: this.category,
      message: this.message,
      span: this.span,
      uncertain: this.uncertain,
      detail: this.detail,
      httpStatus: this.httpStatus,
      recoverable: this.recoverable,
    };
  }
}

export function hydrateStudioError(raw) {
  if (raw instanceof StudioError) return raw;
  if (!raw || typeof raw !== "object") {
    return new StudioError("internal_error", String(raw || "Unknown error"));
  }
  return new StudioError(raw.code || "studio_error", raw.message || "Operation failed", {
    category: raw.category || "engine",
    span: raw.span || null,
    uncertain: Boolean(raw.uncertain),
    detail: raw.detail || null,
    httpStatus: raw.httpStatus || 0,
    recoverable: raw.recoverable !== false,
  });
}

/**
 * Convert a Rust UTF-8 byte span { start, end } into JS UTF-16 code unit offsets
 * plus 1-based line and column numbers (handles multibyte UTF-8 and CRLF accurately).
 */
export function utf8SpanToLocation(source, span) {
  if (!span || typeof source !== "string") return null;
  const encoder = new TextEncoder();
  let bytePos = 0;
  let startUtf16 = source.length;
  let endUtf16 = source.length;
  let foundStart = false;
  let foundEnd = false;

  let i = 0;
  while (i < source.length) {
    if (!foundStart && bytePos >= span.start) {
      startUtf16 = i;
      foundStart = true;
    }
    if (!foundEnd && bytePos >= span.end) {
      endUtf16 = i;
      foundEnd = true;
      break;
    }
    const cp = source.codePointAt(i);
    const charStr = String.fromCodePoint(cp);
    bytePos += encoder.encode(charStr).length;
    i += charStr.length;
  }
  if (!foundStart) startUtf16 = source.length;
  if (!foundEnd) endUtf16 = source.length;

  let line = 1;
  let col = 1;
  for (let idx = 0; idx < startUtf16; idx++) {
    if (source[idx] === "\r") {
      if (source[idx + 1] === "\n") idx++;
      line++;
      col = 1;
    } else if (source[idx] === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { start: startUtf16, end: Math.max(endUtf16, startUtf16), line, column: col };
}

/**
 * Reserved hard keywords in RustDB's SQL lexer (`TokenKind::is_keyword`).
 */
export const RESERVED_SQL_KEYWORDS = new Set([
  "create",
  "table",
  "insert",
  "into",
  "values",
  "select",
  "from",
  "where",
  "update",
  "set",
  "delete",
  "integer",
  "text",
  "boolean",
  "not",
  "null",
  "primary",
  "key",
  "true",
  "false",
  "is",
  "and",
  "or",
  "drop",
  "order",
  "by",
  "asc",
  "desc",
  "limit",
  "offset",
  "explain",
  "inner",
  "join",
  "on",
  "foreign",
  "references",
]);

/**
 * Validate a RustDB unquoted ASCII identifier (`[a-z_][a-z0-9_]*`, max 64 bytes, non-keyword).
 */
export const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function isValidIdentifier(name) {
  return (
    typeof name === "string" &&
    IDENTIFIER_RE.test(name) &&
    !RESERVED_SQL_KEYWORDS.has(name.toLowerCase())
  );
}

export function sanitizeIdentifier(raw, fallback = "col") {
  const safeFallback = isValidIdentifier(fallback) ? fallback.toLowerCase() : "col";
  let clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+/, "");
  if (!clean || /^[0-9]/.test(clean) || RESERVED_SQL_KEYWORDS.has(clean)) {
    clean = clean ? `${safeFallback}_${clean}` : safeFallback;
  }
  clean = clean.slice(0, 64).replace(/_+$/, "");
  if (!clean || RESERVED_SQL_KEYWORDS.has(clean)) return safeFallback;
  return clean;
}

export function sqlQuoteText(value) {
  const str = String(value);
  if (str.includes("\0")) {
    throw new StudioError("invalid_text_nul", "Text values cannot contain NUL (\\0) bytes.", {
      category: "validation",
    });
  }
  return `'${str.replaceAll("'", "''")}'`;
}

export function formatWireLiteral(wireVal) {
  if (!wireVal || wireVal.type === "null") return "NULL";
  if (wireVal.type === "integer") return String(wireVal.value);
  if (wireVal.type === "boolean") return wireVal.value ? "TRUE" : "FALSE";
  return sqlQuoteText(wireVal.value);
}

export function wireValueToPlainText(wireVal) {
  if (!wireVal || wireVal.type === "null") return "NULL";
  if (wireVal.type === "boolean") return wireVal.value ? "true" : "false";
  return String(wireVal.value);
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

/**
 * RFC 4180 compliant CSV parser supporting UTF-8 BOM, custom delimiters,
 * quoted commas, escaped quotes (""), and multiline quoted fields.
 */
export function parseCsv(input, { delimiter = ",", maxRows = 10005 } = {}) {
  let text = String(input || "");
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  if (!text.trim()) return { rows: [], truncated: false };

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        rows.push(row);
        if (rows.length > maxRows) {
          return { rows: rows.slice(0, maxRows), truncated: true };
        }
      }
      row = [];
      i++;
      continue;
    }
    field += ch;
    i++;
  }

  if (inQuotes) {
    throw new StudioError("csv_unterminated_quote", "CSV contains an unterminated quoted field.", {
      category: "import_invalid",
    });
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, truncated: false };
}

/**
 * Serialize typed WireQueryResult rows to RFC 4180 CSV.
 * When spreadsheetSafe is true, neutralizes leading = + - @ formula triggers
 * (including whitespace-prefixed variants and leading tab/CR/LF) with a leading single quote.
 */
export function serializeRowsToCsv(
  columns,
  rows,
  { spreadsheetSafe = true, nullToken = "" } = {}
) {
  const FORMULA_START = /^(?:[=+\-@\t\r\n]|[\s]+[=+\-@])/;
  const escapeCell = (raw, isNull) => {
    if (isNull) return nullToken;
    let s = String(raw);
    if (spreadsheetSafe && FORMULA_START.test(s)) {
      s = `'${s}`;
    }
    if (/[",\r\n]/.test(s)) {
      return `"${s.replaceAll('"', '""')}"`;
    }
    return s;
  };
  const lines = [columns.map((c) => escapeCell(c, false)).join(",")];
  for (const row of rows) {
    lines.push(
      row
        .map((cell) => {
          if (!cell || cell.type === "null") return escapeCell("", true);
          if (cell.type === "boolean") return cell.value ? "true" : "false";
          return escapeCell(cell.value, false);
        })
        .join(",")
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Serialize typed rows to lossless JSON (preserving 64-bit integers as exact strings + explicit column schema).
 */
export function serializeRowsToTypedJson(table, columns, columnTypes, rows) {
  const schema = columns.map((name, idx) => ({
    name,
    type: columnTypes?.[idx] || "TEXT",
    encoding: columnTypes?.[idx] === "INTEGER" ? "int64_string" : "json_native",
  }));
  const records = rows.map((row) => {
    const obj = {};
    for (let i = 0; i < columns.length; i++) {
      const cell = row[i];
      if (!cell || cell.type === "null") obj[columns[i]] = null;
      else if (cell.type === "integer") obj[columns[i]] = String(cell.value);
      else if (cell.type === "boolean") obj[columns[i]] = Boolean(cell.value);
      else obj[columns[i]] = String(cell.value);
    }
    return obj;
  });
  return JSON.stringify({ table, schema, row_count: records.length, rows: records }, null, 2);
}

/**
 * Export a table's DDL + INSERT statements using strictly verified RustDB SQL syntax.
 */
export function serializeTableToSql(schema, rows) {
  const colDefs = schema.columns.map((col) => {
    const parts = [col.name, col.data_type];
    if (col.primary_key) parts.push("PRIMARY KEY");
    else if (!col.nullable) parts.push("NOT NULL");
    if (col.unique && !col.primary_key) parts.push("UNIQUE");
    if (col.default_value) {
      const d = col.default_value;
      if (d.type === "null") parts.push("DEFAULT NULL");
      else if (d.type === "integer") parts.push(`DEFAULT ${d.value}`);
      else if (d.type === "boolean") parts.push(`DEFAULT ${d.value ? "TRUE" : "FALSE"}`);
      else if (d.type === "text") parts.push(`DEFAULT ${sqlQuoteText(d.value)}`);
    }
    if (col.check_sql) parts.push(`CHECK (${col.check_sql})`);
    if (col.foreign_key) {
      const fk = col.foreign_key;
      const act = fk.on_delete === "cascade" ? " ON DELETE CASCADE" : "";
      parts.push(`REFERENCES ${fk.ref_table}(${fk.ref_column})${act}`);
    }
    return parts.join(" ");
  });
  const lines = [`CREATE TABLE ${schema.name} (${colDefs.join(", ")});`];
  for (const row of rows) {
    const vals = row.map((cell) => formatWireLiteral(cell)).join(", ");
    lines.push(`INSERT INTO ${schema.name} VALUES (${vals});`);
  }
  return `${lines.join("\n")}\n`;
}
