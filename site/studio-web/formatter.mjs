// Pure, quote/comment/semantics-preserving SQL formatter for RustDB Web Studio.
// Supports keyword capitalization, multi-line CREATE TABLE, JOIN/WHERE/GROUP BY/ORDER BY
// clause alignment, transactions, KV commands, and selection or whole-script formatting.
// Zero dependencies.

const UPPERCASE_KEYWORDS = new Set([
  "SELECT",
  "DISTINCT",
  "FROM",
  "WHERE",
  "AND",
  "OR",
  "NOT",
  "IS",
  "NULL",
  "TRUE",
  "FALSE",
  "IN",
  "BETWEEN",
  "LIKE",
  "ESCAPE",
  "AS",
  "INNER",
  "LEFT",
  "OUTER",
  "JOIN",
  "ON",
  "GROUP",
  "BY",
  "HAVING",
  "ORDER",
  "ASC",
  "DESC",
  "LIMIT",
  "OFFSET",
  "CREATE",
  "TABLE",
  "IF",
  "EXISTS",
  "DROP",
  "ALTER",
  "ADD",
  "COLUMN",
  "RENAME",
  "TO",
  "INDEX",
  "UNIQUE",
  "PRIMARY",
  "KEY",
  "DEFAULT",
  "CHECK",
  "FOREIGN",
  "REFERENCES",
  "DELETE",
  "RESTRICT",
  "CASCADE",
  "INSERT",
  "INTO",
  "VALUES",
  "UPDATE",
  "SET",
  "EXPLAIN",
  "BEGIN",
  "TRANSACTION",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "INTEGER",
  "TEXT",
  "BOOLEAN",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "KV",
  "GET",
  "DEL",
  "EX",
  "TTL",
  "KEYS",
]);

function lexForFormat(source) {
  const tokens = [];
  const s = String(source || "");
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      const start = i;
      let hasNewline = false;
      while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === "\r" || s[i] === "\n")) {
        if (s[i] === "\n" || s[i] === "\r") hasNewline = true;
        i++;
      }
      tokens.push({ kind: "ws", text: s.slice(start, i), hasNewline });
      continue;
    }
    if (ch === "-" && s[i + 1] === "-") {
      const start = i;
      i += 2;
      while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
      tokens.push({ kind: "comment", text: s.slice(start, i) });
      continue;
    }
    if (ch === "'") {
      const start = i;
      i++;
      while (i < s.length) {
        if (s[i] === "'") {
          if (s[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push({ kind: "string", text: s.slice(start, i) });
      continue;
    }
    if (ch === '"') {
      const start = i;
      i++;
      while (i < s.length) {
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push({ kind: "quoted", text: s.slice(start, i) });
      continue;
    }
    if (ch === "-" && /[0-9]/.test(s[i + 1] || "")) {
      const start = i;
      i++;
      while (i < s.length && /[0-9]/.test(s[i])) i++;
      tokens.push({ kind: "number", text: s.slice(start, i) });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < s.length && /[0-9]/.test(s[i])) i++;
      tokens.push({ kind: "number", text: s.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < s.length && /[A-Za-z0-9_]/.test(s[i])) i++;
      const raw = s.slice(start, i);
      const upper = raw.toUpperCase();
      tokens.push({
        kind: UPPERCASE_KEYWORDS.has(upper) ? "kw" : "ident",
        text: UPPERCASE_KEYWORDS.has(upper) ? upper : raw,
        upper,
      });
      continue;
    }
    if (
      (ch === "<" && (s[i + 1] === "=" || s[i + 1] === ">")) ||
      (ch === ">" && s[i + 1] === "=") ||
      (ch === "!" && s[i + 1] === "=")
    ) {
      tokens.push({ kind: "op", text: s.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if (ch === ";") {
      tokens.push({ kind: "semi", text: ";" });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === "." || ch === "*" || ch === "=" || ch === "<" || ch === ">") {
      tokens.push({ kind: "punct", text: ch });
      i++;
      continue;
    }
    tokens.push({ kind: "other", text: ch });
    i++;
  }
  return tokens;
}

function splitTokenUnits(tokens) {
  const units = [];
  let current = [];
  for (const tok of tokens) {
    if (tok.kind === "ws") {
      if (current.length > 0) current.push(tok);
      continue;
    }
    if (tok.kind === "comment") {
      const hasCode = current.some((t) => t.kind !== "ws" && t.kind !== "comment");
      if (!hasCode) {
        // Standalone leading comment line preserved before statement
        units.push({ type: "comment", text: tok.text });
      } else {
        current.push(tok);
      }
      continue;
    }
    if (tok.kind === "semi") {
      current.push(tok);
      units.push({ type: "stmt", tokens: current });
      current = [];
      continue;
    }
    current.push(tok);
  }
  if (current.some((t) => t.kind !== "ws")) {
    units.push({ type: "stmt", tokens: current });
  }
  return units;
}

function joinInline(codeTokens) {
  let out = "";
  let prev = null;
  for (const tok of codeTokens) {
    if (tok.kind === "ws") continue;
    if (tok.kind === "comment") {
      out = `${out.trimEnd()} ${tok.text}\n  `;
      prev = { kind: "newline" };
      continue;
    }
    const noSpaceBefore =
      !prev ||
      prev.kind === "newline" ||
      tok.text === "," ||
      tok.text === ";" ||
      tok.text === ")" ||
      tok.text === "." ||
      prev.text === "(" ||
      prev.text === "." ||
      (tok.text === "(" &&
        prev.kind === "kw" &&
        ["COUNT", "SUM", "AVG", "MIN", "MAX"].includes(prev.text));
    if (!noSpaceBefore) out += " ";
    out += tok.text;
    prev = tok;
  }
  return out.trim();
}

function formatCreateTable(codeTokens) {
  const lpIdx = codeTokens.findIndex((t) => t.text === "(");
  const lastRpIdx = (() => {
    for (let k = codeTokens.length - 1; k >= 0; k--) {
      if (codeTokens[k].text === ")") return k;
    }
    return -1;
  })();
  if (lpIdx < 0 || lastRpIdx <= lpIdx) {
    return joinInline(codeTokens);
  }
  const hasSemi = codeTokens[codeTokens.length - 1]?.kind === "semi";
  const header = joinInline(codeTokens.slice(0, lpIdx));
  const inner = codeTokens.slice(lpIdx + 1, lastRpIdx);
  const tail = codeTokens.slice(lastRpIdx + 1, hasSemi ? codeTokens.length - 1 : codeTokens.length);

  // Split column definitions by top-level commas
  const defs = [];
  let cur = [];
  let depth = 0;
  for (const tok of inner) {
    if (tok.text === "(") depth++;
    else if (tok.text === ")") depth = Math.max(0, depth - 1);
    if (tok.text === "," && depth === 0) {
      defs.push(joinInline(cur));
      cur = [];
    } else {
      cur.push(tok);
    }
  }
  if (cur.length) defs.push(joinInline(cur));
  const nonEmptyDefs = defs.filter(Boolean);
  const tailStr = tail.length ? ` ${joinInline(tail)}` : "";
  return `${header} (\n${nonEmptyDefs.map((d) => `  ${d}`).join(",\n")}\n)${tailStr}${hasSemi ? ";" : ""}`;
}

function formatStatementTokens(rawTokens) {
  const code = rawTokens.filter((t) => t.kind !== "ws");
  if (!code.length) return "";

  const first = code[0]?.text;
  const second = code[1]?.text;
  if (first === "CREATE" && second === "TABLE") {
    return formatCreateTable(code);
  }

  // Multi-clause formatter for SELECT / UPDATE / DELETE / INSERT / EXPLAIN
  let out = "";
  let prev = null;
  let depth = 0;
  let i = 0;
  while (i < code.length) {
    const tok = code[i];
    const next = code[i + 1];
    const next2 = code[i + 2];

    if (tok.kind === "comment") {
      out = `${out.trimEnd()} ${tok.text}\n`;
      prev = { kind: "newline" };
      i++;
      continue;
    }

    if (tok.text === "(") depth++;
    if (tok.text === ")") depth = Math.max(0, depth - 1);

    if (depth === 0 && prev && prev.kind !== "newline") {
      // Major clauses start on a new line
      if (
        (tok.text === "FROM" && first !== "DELETE") ||
        tok.text === "WHERE" ||
        tok.text === "HAVING" ||
        tok.text === "LIMIT" ||
        tok.text === "OFFSET" ||
        tok.text === "SET" ||
        (tok.text === "VALUES" && code.length > 10)
      ) {
        out = `${out.trimEnd()}\n${tok.text}`;
        prev = tok;
        i++;
        continue;
      }
      if (tok.text === "GROUP" && next?.text === "BY") {
        out = `${out.trimEnd()}\nGROUP BY`;
        prev = next;
        i += 2;
        continue;
      }
      if (tok.text === "ORDER" && next?.text === "BY") {
        out = `${out.trimEnd()}\nORDER BY`;
        prev = next;
        i += 2;
        continue;
      }
      if (
        (tok.text === "INNER" && next?.text === "JOIN") ||
        (tok.text === "LEFT" && next?.text === "JOIN")
      ) {
        out = `${out.trimEnd()}\n${tok.text} JOIN`;
        prev = next;
        i += 2;
        continue;
      }
      if (tok.text === "LEFT" && next?.text === "OUTER" && next2?.text === "JOIN") {
        out = `${out.trimEnd()}\nLEFT OUTER JOIN`;
        prev = next2;
        i += 3;
        continue;
      }
      if (tok.text === "JOIN") {
        out = `${out.trimEnd()}\nJOIN`;
        prev = tok;
        i++;
        continue;
      }
      if (tok.text === "ON" && first === "SELECT") {
        out = `${out.trimEnd()}\n  ON`;
        prev = tok;
        i++;
        continue;
      }
    }

    const noSpaceBefore =
      !prev ||
      prev.kind === "newline" ||
      tok.text === "," ||
      tok.text === ";" ||
      tok.text === ")" ||
      tok.text === "." ||
      prev.text === "(" ||
      prev.text === "." ||
      (tok.text === "(" &&
        prev.kind === "kw" &&
        ["COUNT", "SUM", "AVG", "MIN", "MAX"].includes(prev.text));
    if (!noSpaceBefore) out += " ";
    out += tok.text;
    prev = tok;
    i++;
  }

  return out.trim();
}

/**
 * Format SQL text (single statement, selection, or multi-statement script).
 * Preserves string literals, identifier casing, comments, and semantics.
 */
export function formatSql(source) {
  const raw = String(source || "");
  if (!raw.trim()) return raw;
  const tokens = lexForFormat(raw);
  const units = splitTokenUnits(tokens);
  const parts = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.type === "comment") {
      parts.push(u.text);
    } else {
      const formatted = formatStatementTokens(u.tokens);
      if (formatted) parts.push(formatted);
    }
  }

  // Group leading comments tightly with the statement that follows them; separate statements with a blank line
  let result = "";
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const text = u.type === "comment" ? u.text : formatStatementTokens(u.tokens);
    if (!text) continue;
    if (!result) {
      result = text;
    } else if (units[i - 1]?.type === "comment") {
      result += `\n${text}`;
    } else {
      result += `\n\n${text}`;
    }
  }
  return result;
}
