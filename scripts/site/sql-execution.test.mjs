import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  EXECUTION_MODES,
  detectSqlStatements,
  mapStatementSpanToDocLocation,
  resolveExecutionTarget,
} from "../../site/studio-web/sql-statements.mjs";
import { formatSql } from "../../site/studio-web/formatter.mjs";
import { buildFriendlyDiagnostic } from "../../site/studio-web/diagnostics.mjs";
import {
  applyAutoParenEdit,
  computeSqlCompletions,
  extractStatementAliases,
  getVerifiedKeywords,
  matchesShortcut,
} from "../../site/studio-web/editor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("statement detector handles strings with semicolons, escaped quotes, comments, multi-line DDL, and optional semicolon", () => {
  const doc = [
    "-- Top comment; ignore this semicolon",
    "CREATE TABLE users (",
    "    id INTEGER PRIMARY KEY,",
    "    name TEXT -- inline; comment",
    ");",
    "",
    "INSERT INTO users VALUES (1, 'Ali; O''Brien'); SELECT * FROM users",
  ].join("\n");

  const { statements, error } = detectSqlStatements(doc);
  assert.equal(error, null);
  assert.equal(statements.length, 3);
  assert.equal(statements[0].command, "CREATE TABLE");
  assert.equal(statements[0].startLine, 2);
  assert.equal(statements[0].endLine, 5);
  assert.equal(statements[0].hasSemicolon, true);
  assert.equal(statements[0].parensBalanced, true);

  assert.equal(statements[1].command, "INSERT");
  assert.equal(statements[1].startLine, 7);
  assert.equal(statements[1].sql, "INSERT INTO users VALUES (1, 'Ali; O''Brien');");

  assert.equal(statements[2].command, "SELECT");
  assert.equal(statements[2].startLine, 7);
  assert.equal(statements[2].hasSemicolon, false);
  assert.equal(statements[2].sql, "SELECT * FROM users");
});

test("all 7 execution modes resolve exact target statements without executing unrelated SQL", () => {
  const doc = [
    "CREATE TABLE users (",
    "  id INTEGER PRIMARY KEY,",
    "  name TEXT",
    ");",
    "",
    "INSERT INTO users VALUES (1, 'Ali');",
    "",
    "SELECT * FROM users;",
  ].join("\n");

  // Mode 1: cursor inside multi-line CREATE TABLE (line 3: `  name TEXT`)
  const insideCreate = doc.indexOf("name TEXT") + 2;
  const r1 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.AUTO,
    selectionStart: insideCreate,
    selectionEnd: insideCreate,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.resolvedMode, EXECUTION_MODES.CURRENT_STATEMENT);
  assert.equal(r1.statements.length, 1);
  assert.equal(r1.statements[0].command, "CREATE TABLE");

  // Mode 1: cursor on empty line 5 -> refuses unexpected execution & highlights nearest
  const blankLinePos = doc.indexOf("\n\nINSERT") + 1;
  const rBlank = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.AUTO,
    selectionStart: blankLinePos,
    selectionEnd: blankLinePos,
  });
  assert.equal(rBlank.ok, false);
  assert.equal(rBlank.reason, "cursor_on_blank_line");
  assert.ok(rBlank.nearestStatement);

  // Mode 2: selected SQL (only INSERT statement)
  const insStart = doc.indexOf("INSERT INTO");
  const insEnd = doc.indexOf(");") + 2;
  // Wait: find end of INSERT specifically
  const insLineEnd = doc.indexOf("'Ali');") + "'Ali');".length;
  const r2 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.AUTO,
    selectionStart: insStart,
    selectionEnd: insLineEnd,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.resolvedMode, EXECUTION_MODES.SELECTION);
  assert.equal(r2.statements.length, 1);
  assert.equal(r2.statements[0].command, "INSERT");
  assert.equal(r2.statements[0].startLine, 6);
  assert.ok(insEnd > 0);

  // Mode 3: Run Current Line on a single-line statement succeeds
  const selPos = doc.indexOf("SELECT *");
  const r3Ok = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.CURRENT_LINE,
    selectionStart: selPos,
    selectionEnd: selPos,
  });
  assert.equal(r3Ok.ok, true);
  assert.equal(r3Ok.statements.length, 1);
  assert.equal(r3Ok.statements[0].command, "SELECT");

  // Mode 3: Run Current Line inside a multi-line CREATE TABLE explains incomplete line & offers enclosing statement
  const r3Inc = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.CURRENT_LINE,
    selectionStart: insideCreate,
    selectionEnd: insideCreate,
  });
  assert.equal(r3Inc.ok, false);
  assert.equal(r3Inc.reason, "incomplete_line");
  assert.equal(r3Inc.enclosingStatement.command, "CREATE TABLE");

  // Mode 4: Run Entire Script returns all 3 statements in order
  const r4 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.SCRIPT,
    selectionStart: 0,
    selectionEnd: 0,
  });
  assert.equal(r4.ok, true);
  assert.equal(r4.statements.length, 3);

  // Mode 5: Run From Cursor at INSERT returns INSERT + SELECT (not CREATE TABLE)
  const r5 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.FROM_CURSOR,
    selectionStart: insStart + 4,
    selectionEnd: insStart + 4,
  });
  assert.equal(r5.ok, true);
  assert.deepEqual(
    r5.statements.map((s) => s.command),
    ["INSERT", "SELECT"]
  );

  // Mode 6: Run Until Cursor at INSERT returns CREATE TABLE + INSERT (not SELECT)
  const r6 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.UNTIL_CURSOR,
    selectionStart: insStart + 4,
    selectionEnd: insStart + 4,
  });
  assert.equal(r6.ok, true);
  assert.deepEqual(
    r6.statements.map((s) => s.command),
    ["CREATE TABLE", "INSERT"]
  );
  assert.equal(r6.highlightRange.startLine, 1);
  assert.equal(r6.highlightRange.endLine, 6);

  // Mode 7: Run and Advance at INSERT returns INSERT and points nextCursorOffset to SELECT
  const r7 = resolveExecutionTarget(doc, {
    mode: EXECUTION_MODES.RUN_AND_ADVANCE,
    selectionStart: insStart + 4,
    selectionEnd: insStart + 4,
  });
  assert.equal(r7.ok, true);
  assert.equal(r7.statements.length, 1);
  assert.equal(r7.statements[0].command, "INSERT");
  assert.equal(r7.nextCursorOffset, selPos);
});

test("document error location mapping handles multi-line Unicode + CRLF accurately", () => {
  const doc = "-- 🚀 café header\r\nSELECT 'پاکستان';\r\nCREATE TABLE ali;";
  const { statements } = detectSqlStatements(doc);
  assert.equal(statements.length, 2);
  const badStmt = statements[1];
  assert.equal(badStmt.startLine, 3);
  // Parser reports ';' at local byte 16 within "CREATE TABLE ali;"
  const loc = mapStatementSpanToDocLocation(doc, badStmt.startByte, { start: 16, end: 17 });
  assert.equal(loc.line, 3);
  assert.equal(loc.column, 17);
  assert.equal(doc.slice(loc.start, loc.end), ";");
});

test("SQL formatter capitalizes keywords, formats CREATE TABLE/JOIN/WHERE, and preserves strings and comments", () => {
  const messy = [
    "-- seed query",
    "create table users (id integer primary key, name text not null, bio text);",
    "select u.id, u.name from users as u inner join orders o on u.id = o.user_id where u.name = 'select from where' group by u.id order by u.id desc limit 5;",
  ].join("\n");

  const formatted = formatSql(messy);
  assert.match(formatted, /^-- seed query\nCREATE TABLE users \(\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  bio TEXT\n\);/m);
  assert.match(formatted, /SELECT u\.id, u\.name\nFROM users AS u\nINNER JOIN orders o\n  ON u\.id = o\.user_id\nWHERE u\.name = 'select from where'\nGROUP BY u\.id\nORDER BY u\.id DESC\nLIMIT 5;/);
});

test("beginner-friendly diagnostics generate targeted non-executing fixes and real docs URLs", () => {
  const doc = "SELECT 1;\n\nCREATE TABLE ali;";
  const { statements } = detectSqlStatements(doc);
  const bad = statements[1];
  const diag = buildFriendlyDiagnostic({
    err: { code: "parse_error", message: "Expected '(', found ';'", span: { start: 16, end: 17 } },
    statementSql: bad.sql,
    fullDocument: doc,
    stmtStartByte: bad.startByte,
    stmtStartOffset: bad.startOffset,
    stmtEndOffset: bad.endOffset,
    tables: [{ name: "students", schema: { columns: [{ name: "id", data_type: "INTEGER" }] } }],
  });

  assert.equal(diag.location.line, 3);
  assert.equal(diag.title, "Your table needs column definitions.");
  assert.equal(diag.suggestedSql, "CREATE TABLE ali (\n    id INTEGER PRIMARY KEY\n);");
  assert.equal(diag.action?.kind, "define_columns");
  assert.equal(diag.action?.label, "Define Columns");
  assert.equal(diag.action?.tableName, "ali");
  assert.equal(diag.applyFix.startOffset, bad.startOffset);
  assert.equal(diag.applyFix.endOffset, bad.endOffset);
  assert.equal(diag.title.includes("\u2014"), false);
  assert.equal(diag.explanation.includes("\u2014"), false);

  // Closest table name suggestion on typo
  const typoDiag = buildFriendlyDiagnostic({
    err: { code: "table_not_found", message: "Table 'studnts' does not exist" },
    statementSql: "SELECT * FROM studnts;",
    fullDocument: "SELECT * FROM studnts;",
    stmtStartByte: 0,
    stmtStartOffset: 0,
    stmtEndOffset: 22,
    tables: [{ name: "students", schema: { columns: [{ name: "id", data_type: "INTEGER" }] } }],
  });
  assert.match(typoDiag.explanation, /students/);
  assert.equal(typoDiag.suggestedSql, "SELECT * FROM students;");

  // Verify every docUrl emitted points to a real page in dist/docs/
  if (fs.existsSync(path.join(ROOT, "dist/docs"))) {
    const urls = [diag.docUrl, typoDiag.docUrl];
    for (const u of urls) {
      const target = path.join(ROOT, "dist", u.slice(1), "index.html");
      assert.equal(fs.existsSync(target), true, `Doc link ${u} must exist in dist/`);
    }
  }
});

test("context-aware autocomplete resolves aliases, FK joins, CREATE TABLE templates, and verified capabilities only", () => {
  const tables = [
    {
      name: "departments",
      row_count: 3,
      schema: {
        columns: [
          { name: "id", data_type: "INTEGER", primary_key: true },
          { name: "name", data_type: "TEXT", primary_key: false },
        ],
      },
    },
    {
      name: "students",
      row_count: 10,
      schema: {
        columns: [
          { name: "id", data_type: "INTEGER", primary_key: true },
          { name: "full_name", data_type: "TEXT", primary_key: false },
          {
            name: "department_id",
            data_type: "INTEGER",
            primary_key: false,
            foreign_key: { ref_table: "departments", ref_column: "id" },
          },
        ],
      },
    },
  ];
  const caps = ["sql.joins", "sql.aggregates", "sql.constraints_extended", "sql.transactions", "kv.core"];
  const kw = getVerifiedKeywords(caps);

  // 1. CREATE TABLE ali  -> suggests column definition template
  const rCreate = computeSqlCompletions({
    value: "CREATE TABLE ali ",
    cursor: 17,
    tables,
    keywordSet: kw,
    capabilities: caps,
  });
  assert.ok(rCreate.items.some((i) => i.kind === "template" && i.insertText.includes("INTEGER PRIMARY KEY")));

  // 2. SELECT * FROM  -> suggests existing tables first
  const rFrom = computeSqlCompletions({
    value: "SELECT * FROM ",
    cursor: 14,
    tables,
    keywordSet: kw,
    capabilities: caps,
  });
  assert.equal(rFrom.items[0].kind, "table");
  assert.ok(rFrom.items.some((i) => i.label === "students"));

  // 3. Alias qualification: `SELECT s.` resolves to `students` columns
  const aliasSql = "SELECT s. FROM students AS s;";
  const aliases = extractStatementAliases(aliasSql, tables);
  assert.equal(aliases.get("s"), "students");
  const rAlias = computeSqlCompletions({
    value: aliasSql,
    cursor: 9,
    tables,
    keywordSet: kw,
    capabilities: caps,
  });
  assert.ok(rAlias.items.some((i) => i.label === "full_name"));
  assert.ok(rAlias.items.some((i) => i.label === "department_id"));

  // 4. JOIN ON suggests real foreign key join pair
  const joinSql = "SELECT * FROM students AS s INNER JOIN departments AS d ON ";
  const rJoin = computeSqlCompletions({
    value: joinSql,
    cursor: joinSql.length,
    tables,
    keywordSet: kw,
    capabilities: caps,
  });
  assert.ok(rJoin.items.some((i) => i.insertText === "s.department_id = d.id"));

  // 5. Never suggests unsupported capabilities (e.g., when kv.core is absent, no KV templates)
  const rNoKv = computeSqlCompletions({
    value: "KV",
    cursor: 2,
    tables,
    keywordSet: getVerifiedKeywords([]),
    capabilities: [],
  });
  assert.equal(rNoKv.items.some((i) => i.label.startsWith("KV")), false);
});

test("shortcut matcher handles macOS Cmd, Windows/Linux Ctrl, Alt/Option, and Shift chords cleanly", () => {
  assert.equal(matchesShortcut({ metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, key: "Enter" }, "Mod+Enter"), true);
  assert.equal(matchesShortcut({ metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, key: "Enter" }, "Mod+Enter"), true);
  assert.equal(matchesShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, key: "Enter" }, "Mod+Enter"), false);
  assert.equal(matchesShortcut({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: true, key: "Enter" }, "Alt+Enter"), true);
  assert.equal(matchesShortcut({ metaKey: true, ctrlKey: false, shiftKey: false, altKey: true, key: "Enter" }, "Mod+Alt+Enter"), true);
  assert.equal(matchesShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, key: "f" }, "Mod+Shift+F"), true);
});

test("automatic parentheses completion inserts, skips, wraps, deletes empty pairs, and ignores strings/comments", () => {
  // Insert matching ()
  const r1 = applyAutoParenEdit({
    value: "CREATE TABLE t ",
    selectionStart: 15,
    selectionEnd: 15,
    key: "(",
  });
  assert.deepEqual(r1, { value: "CREATE TABLE t ()", selectionStart: 16, selectionEnd: 16 });

  // Skip over existing )
  const r2 = applyAutoParenEdit({
    value: "CREATE TABLE t (id INTEGER)",
    selectionStart: 26,
    selectionEnd: 26,
    key: ")",
  });
  assert.deepEqual(r2, { value: "CREATE TABLE t (id INTEGER)", selectionStart: 27, selectionEnd: 27 });

  // Backspace deletes empty pair ()
  const r3 = applyAutoParenEdit({
    value: "CREATE TABLE t ()",
    selectionStart: 16,
    selectionEnd: 16,
    key: "Backspace",
  });
  assert.deepEqual(r3, { value: "CREATE TABLE t ", selectionStart: 15, selectionEnd: 15 });

  // Wrap selection
  const r4 = applyAutoParenEdit({
    value: "SELECT a + b FROM t;",
    selectionStart: 7,
    selectionEnd: 12,
    key: "(",
  });
  assert.deepEqual(r4, { value: "SELECT (a + b) FROM t;", selectionStart: 8, selectionEnd: 13 });

  // Ignore inside string literal and -- comment
  assert.equal(
    applyAutoParenEdit({ value: "SELECT 'hello ", selectionStart: 14, selectionEnd: 14, key: "(" }),
    null
  );
  assert.equal(
    applyAutoParenEdit({ value: "-- note ", selectionStart: 8, selectionEnd: 8, key: "(" }),
    null
  );
});
