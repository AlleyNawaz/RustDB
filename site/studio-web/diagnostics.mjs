// Beginner-friendly SQL diagnostic translator and non-executing safe fix builder.
// Maps raw RustDB engine errors and editor execution states into plain-English explanations,
// targeted Apply Fix patches, documentation links, and collapsible Technical Details.

import { mapStatementSpanToDocLocation } from "./sql-statements.mjs";

function levenshtein(a, b) {
  const s = String(a || "").toLowerCase();
  const t = String(b || "").toLowerCase();
  const dp = Array.from({ length: s.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= t.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

function closestName(target, candidates) {
  if (!target || !Array.isArray(candidates) || !candidates.length) return null;
  let best = null;
  let bestDist = Infinity;
  for (const cand of candidates) {
    const d = levenshtein(target, cand);
    if (d < bestDist && d <= Math.max(2, Math.floor(cand.length / 2))) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

/**
 * Build a beginner-friendly, actionable diagnostic object for any RustDB SQL error or editor guard.
 * Apply Fix always modifies ONLY the targeted SQL text and never auto-executes.
 */
export function buildFriendlyDiagnostic({
  err,
  statementSql = "",
  fullDocument = "",
  stmtStartByte = 0,
  stmtStartOffset = null,
  stmtEndOffset = null,
  tables = [],
  context = null,
}) {
  const code = String(err?.code || "sql_error");
  const rawMessage = String(err?.message || "SQL execution failed.");
  const loc = err?.span
    ? mapStatementSpanToDocLocation(fullDocument || statementSql, stmtStartByte, err.span)
    : stmtStartOffset !== null
      ? mapStatementSpanToDocLocation(fullDocument || statementSql, stmtStartByte, { start: 0, end: 1 })
      : null;

  const canPatchStmt =
    typeof stmtStartOffset === "number" &&
    typeof stmtEndOffset === "number" &&
    stmtEndOffset >= stmtStartOffset;

  const mkFix = (suggestedSql) =>
    canPatchStmt && suggestedSql
      ? { startOffset: stmtStartOffset, endOffset: stmtEndOffset, replacement: suggestedSql }
      : null;

  const base = {
    code,
    rawMessage,
    location: loc,
    title: "SQL statement could not be executed",
    explanation: rawMessage,
    suggestedSql: null,
    applyFix: null,
    docUrl: "/docs/sql/overview/",
    docLabel: "SQL Reference",
    action: null,
    technical: {
      code,
      message: rawMessage,
      line: loc?.line ?? null,
      column: loc?.column ?? null,
      span: err?.span || null,
    },
  };

  // 1. Incomplete physical line (Run Current Line on part of a multi-line statement)
  if (code === "incomplete_line") {
    const enc = context?.enclosingStatement || null;
    return {
      ...base,
      title: `Line ${context?.lineNumber || ""} is an incomplete SQL fragment`,
      explanation: enc
        ? `This line belongs to a multi-line ${enc.command} statement spanning lines ${enc.startLine} to ${enc.endLine}. A single line of a multi-line statement cannot execute on its own.`
        : "This line does not form a complete RustDB SQL statement on its own.",
      suggestedSql: enc ? enc.sql : null,
      docUrl: "/docs/getting-started/playground/",
      docLabel: "Execution Modes Guide",
      action: enc
        ? {
            kind: "run_enclosing_statement",
            label: `Run Complete ${enc.command} Statement (lines ${enc.startLine}-${enc.endLine})`,
            statement: enc,
          }
        : null,
    };
  }

  // 2. Cursor on blank or comment-only line
  if (code === "cursor_on_blank_line") {
    const near = context?.nearestStatement || null;
    return {
      ...base,
      title: "Cursor is not inside an executable SQL statement",
      explanation: near
        ? `Your cursor is on an empty or comment-only line. RustDB will not guess or run the whole script automatically. The nearest statement is ${near.command} on line ${near.startLine}.`
        : "Place your cursor inside a SQL statement or select SQL text before clicking Run.",
      docUrl: "/docs/quickstart/",
      docLabel: "Quickstart",
      action: near
        ? {
            kind: "jump_to_statement",
            label: `Jump to ${near.command} (line ${near.startLine})`,
            statement: near,
          }
        : null,
    };
  }

  // 3. Incomplete selection
  if (code === "incomplete_selection") {
    return {
      ...base,
      title: "Selected SQL is incomplete",
      explanation:
        "The highlighted text is missing part of the statement (for example an opening or closing parenthesis, a closing quote, or the rest of a clause). RustDB will not silently expand your selection.",
      docUrl: "/docs/sql/overview/",
      docLabel: "SQL Reference",
    };
  }

  // 4. Incomplete CREATE TABLE (e.g. `CREATE TABLE aleYYYuuu;` or `CREATE TABLE aleYYYuuu`)
  const createMatch = statementSql.match(/^\s*create\s+table\s+(?:if\s+not\s+exists\s+)?([A-Za-z_][A-Za-z0-9_]*)?\s*;?\s*$/i);
  if (
    code === "parse_error" &&
    (createMatch || (/create\s+table/i.test(statementSql) && /expected '\('/i.test(rawMessage)))
  ) {
    const tblName =
      createMatch?.[1] ||
      statementSql.match(/create\s+table\s+(?:if\s+not\s+exists\s+)?([A-Za-z_][A-Za-z0-9_]*)/i)?.[1] ||
      "items";
    const example = `CREATE TABLE ${tblName} (\n    id INTEGER PRIMARY KEY\n);`;
    return {
      ...base,
      title: "Your table needs column definitions.",
      explanation:
        "SQL CREATE TABLE statements require at least one column definition inside parentheses with a name and data type (INTEGER, TEXT, or BOOLEAN). Click Define Columns to build the table visually, or Apply Fix to insert a minimal template without executing it.",
      suggestedSql: example,
      applyFix: mkFix(example),
      action: {
        kind: "define_columns",
        label: "Define Columns",
        tableName: tblName,
        replaceRange: canPatchStmt ? { startOffset: stmtStartOffset, endOffset: stmtEndOffset } : null,
      },
      docUrl: "/docs/sql/create-table/",
      docLabel: "CREATE TABLE Docs",
    };
  }

  // 5. Incomplete INSERT INTO (missing VALUES)
  const insertMatch = statementSql.match(/^\s*insert\s+into\s+([A-Za-z_][A-Za-z0-9_]*)/i);
  if (code === "parse_error" && insertMatch && /VALUES|expected/i.test(rawMessage)) {
    const tblName = insertMatch[1].toLowerCase();
    const existing = tables.find((t) => t.name.toLowerCase() === tblName);
    const sampleVals = existing?.schema?.columns
      ? existing.schema.columns
          .map((c) => (c.data_type === "INTEGER" ? "1" : c.data_type === "BOOLEAN" ? "true" : `'sample_${c.name}'`))
          .join(", ")
      : "1, 'Example'";
    const example = `INSERT INTO ${tblName} VALUES (${sampleVals});`;
    return {
      ...base,
      title: "Your INSERT statement needs a VALUES clause",
      explanation: existing
        ? `Table "${tblName}" has ${existing.schema.columns.length} column(s): ${existing.schema.columns.map((c) => `${c.name} (${c.data_type})`).join(", ")}. Provide one matching value per column.`
        : "Include VALUES (...) with one value for each column in the target table.",
      suggestedSql: example,
      applyFix: mkFix(example),
      docUrl: "/docs/sql/insert/",
      docLabel: "INSERT Docs",
    };
  }

  // 6. Table not found (with closest table suggestion)
  if (code === "table_not_found") {
    const missing = rawMessage.match(/Table '([^']+)'/i)?.[1] || "";
    const existingNames = tables.map((t) => t.name);
    const closest = closestName(missing, existingNames);
    const fixedSql =
      closest && missing && statementSql
        ? statementSql.replace(new RegExp(`\\b${missing}\\b`, "gi"), closest)
        : missing
          ? `CREATE TABLE ${missing} (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);`
          : null;
    return {
      ...base,
      title: missing ? `Table "${missing}" does not exist` : "Table does not exist",
      explanation: closest
        ? `No table named "${missing}" exists in the active database. Did you mean "${closest}"?`
        : existingNames.length
          ? `No table named "${missing}" exists yet. Available tables: ${existingNames.join(", ")}.`
          : `No tables exist in this database yet. Create "${missing || "a table"}" with CREATE TABLE first.`,
      suggestedSql: fixedSql,
      applyFix: closest ? mkFix(fixedSql) : null,
      docUrl: "/docs/sql/create-table/",
      docLabel: "Create Tables",
    };
  }

  // 7. Column not found
  if (code === "column_not_found") {
    const missingCol = rawMessage.match(/Column '([^']+)'/i)?.[1] || "";
    const tableRef = rawMessage.match(/table '([^']+)'/i)?.[1] || "";
    const tbl = tables.find((t) => t.name.toLowerCase() === tableRef.toLowerCase());
    const colNames = tbl?.schema?.columns?.map((c) => c.name) || [];
    const closest = closestName(missingCol, colNames);
    const fixedSql =
      closest && missingCol && statementSql
        ? statementSql.replace(new RegExp(`\\b${missingCol}\\b`, "gi"), closest)
        : null;
    return {
      ...base,
      title: missingCol ? `Column "${missingCol}" was not found` : "Unknown column name",
      explanation: closest
        ? `Column "${missingCol}" does not exist${tableRef ? ` on table "${tableRef}"` : ""}. Did you mean "${closest}"?`
        : colNames.length
          ? `Available columns on "${tableRef}": ${colNames.join(", ")}.`
          : "Check the spelling of the column name against the Tables explorer on the left.",
      suggestedSql: fixedSql,
      applyFix: closest ? mkFix(fixedSql) : null,
      docUrl: "/docs/sql/select/",
      docLabel: "SELECT Docs",
    };
  }

  // 8. Constraint violations
  if (code === "primary_key_violation") {
    return {
      ...base,
      title: "Duplicate primary key value",
      explanation:
        "A row with that primary key already exists. Primary key values must be unique in a table. Choose a different key value or use UPDATE to modify the existing row.",
      docUrl: "/docs/sql/create-table/",
      docLabel: "Primary Keys",
    };
  }
  if (code === "unique_violation") {
    return {
      ...base,
      title: "Duplicate value in a UNIQUE column",
      explanation: "Another row already uses this value in a column marked UNIQUE. Use a distinct value.",
      docUrl: "/docs/sql/create-table/",
      docLabel: "Constraints",
    };
  }
  if (code === "not_null_violation") {
    return {
      ...base,
      title: "Missing required (NOT NULL) column value",
      explanation: "One of the columns in this table does not allow NULL. Provide a concrete value for it.",
      docUrl: "/docs/sql/insert/",
      docLabel: "INSERT Docs",
    };
  }
  if (code === "check_violation") {
    return {
      ...base,
      title: "Row failed a table CHECK constraint",
      explanation:
        "The value you tried to write violates a CHECK condition defined on the table. Open Inspector > Schema to inspect the exact CHECK expression.",
      docUrl: "/docs/sql/create-table/",
      docLabel: "CHECK Constraints",
    };
  }
  if (code === "foreign_key_violation") {
    return {
      ...base,
      title: "Foreign key constraint prevented this change",
      explanation:
        "Either the referenced parent key does not exist yet, or child rows still reference the row you are trying to delete (ON DELETE RESTRICT).",
      docUrl: "/docs/sql/create-table/",
      docLabel: "Foreign Keys",
    };
  }
  if (code === "type_mismatch") {
    return {
      ...base,
      title: "Column data type mismatch",
      explanation:
        "Check that each value matches its column type: INTEGER uses plain whole numbers (42), TEXT uses single quotes ('Ali'), BOOLEAN uses true or false, and missing values use NULL.",
      docUrl: "/docs/sql/types/",
      docLabel: "Data Types",
    };
  }

  // 9. Lexer / syntax / unsupported features
  if (code === "lex_error" && /unterminated/i.test(rawMessage)) {
    return {
      ...base,
      title: "Unclosed text string",
      explanation:
        "A single-quoted string literal ('...') is missing its closing single quote. To include an apostrophe inside a string, double it like 'O''Reilly'.",
      docUrl: "/docs/sql/errors/",
      docLabel: "SQL Errors Reference",
    };
  }
  if (code === "unsupported_syntax" && /block comments/i.test(rawMessage)) {
    const converted = statementSql.replace(/\/\*([\s\S]*?)\*\//g, (_, body) =>
      body
        .split(/\r?\n/)
        .map((line) => `-- ${line.trim()}`)
        .join("\n")
    );
    return {
      ...base,
      title: "Block comments (/* ... */) are not supported",
      explanation: "RustDB supports single-line SQL comments starting with -- instead of /* ... */.",
      suggestedSql: converted !== statementSql ? converted : null,
      applyFix: converted !== statementSql ? mkFix(converted) : null,
      docUrl: "/docs/compatibility/",
      docLabel: "SQL Compatibility",
    };
  }
  if (code === "unsupported_syntax") {
    return {
      ...base,
      title: "SQL syntax not supported in this RustDB version",
      explanation: `${rawMessage}. Open Inspector > Limits or the SQL Compatibility docs to check verified RustDB syntax.`,
      docUrl: "/docs/compatibility/",
      docLabel: "SQL Compatibility",
    };
  }
  if (code === "transaction_error") {
    return {
      ...base,
      title: "Transaction state conflict",
      explanation: `${rawMessage}. Run COMMIT to save pending transaction writes or ROLLBACK to discard them.`,
      docUrl: "/docs/compatibility/",
      docLabel: "Transactions & SQL Compatibility",
    };
  }
  if (code === "parse_error") {
    return {
      ...base,
      title: "SQL syntax error",
      explanation: `${rawMessage}. Check for missing parentheses, commas, quotes, or misspelled SQL keywords near the highlighted location.`,
      docUrl: "/docs/sql/overview/",
      docLabel: "SQL Reference",
    };
  }

  return base;
}
