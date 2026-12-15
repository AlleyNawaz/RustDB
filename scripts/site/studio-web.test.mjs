import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PROTOCOL_VERSION,
  StudioError,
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
} from "../../site/studio-web/protocol.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("UTF-8 byte span converts accurately with ASCII, CRLF, and multibyte characters", () => {
  const sql = "SELECT 'café 🚀'\r\nFROM bad_table;";
  // Locate 'FROM' in UTF-8 bytes
  const enc = new TextEncoder();
  const prefix = "SELECT 'café 🚀'\r\n";
  const fromStartByte = enc.encode(prefix).length;
  const fromEndByte = fromStartByte + 4;
  const loc = utf8SpanToLocation(sql, { start: fromStartByte, end: fromEndByte });
  assert.equal(loc.line, 2);
  assert.equal(loc.column, 1);
  assert.equal(sql.slice(loc.start, loc.end), "FROM");
});

test("identifier validation and sanitization enforce strict RustDB identifier grammar", () => {
  assert.equal(isValidIdentifier("notes"), true);
  assert.equal(isValidIdentifier("_user_2026"), true);
  assert.equal(isValidIdentifier("2bad"), false);
  assert.equal(isValidIdentifier("a; DROP TABLE x"), false);
  assert.equal(isValidIdentifier("select"), false);
  assert.equal(isValidIdentifier("TABLE"), false);
  assert.equal(isValidIdentifier("order"), false);
  assert.equal(sanitizeIdentifier("My Sheet (2026)!", "t"), "my_sheet_2026");
  assert.equal(sanitizeIdentifier("123", "tbl"), "tbl_123");
  assert.equal(sanitizeIdentifier("select", "col"), "col_select");
  assert.equal(sanitizeIdentifier("ORDER", "col"), "col_order");
});

test("SQL literal formatting escapes quotes safely, rejects NUL bytes, and preserves exact integers", () => {
  assert.equal(formatWireLiteral({ type: "null" }), "NULL");
  assert.equal(sqlQuoteText("O'Reilly"), "'O''Reilly'");
  assert.throws(() => sqlQuoteText("bad\0text"), /NUL/);
  assert.equal(formatWireLiteral({ type: "text", value: "O'Reilly" }), "'O''Reilly'");
  assert.equal(formatWireLiteral({ type: "boolean", value: true }), "TRUE");
  assert.equal(formatWireLiteral({ type: "boolean", value: false }), "FALSE");
  assert.equal(formatWireLiteral({ type: "integer", value: "9007199254740993" }), "9007199254740993");
});

test("RFC 4180 CSV parser handles BOM, quoted commas, doubled quotes, and multiline values", () => {
  const raw = '\uFEFFid,title,notes\r\n1,"Alpha, Beta","Line 1\n""Quoted"" Line 2"\r\n2,Gamma,\r\n';
  const parsed = parseCsv(raw);
  assert.equal(parsed.truncated, false);
  assert.deepEqual(parsed.rows[0], ["id", "title", "notes"]);
  assert.equal(parsed.rows.length, 3);
  assert.deepEqual(parsed.rows[1], ["1", "Alpha, Beta", 'Line 1\n"Quoted" Line 2']);
  assert.deepEqual(parsed.rows[2], ["2", "Gamma", ""]);
});

test("CSV serializer neutralizes spreadsheet formula injection when enabled", () => {
  const columns = ["id", "formula"];
  const rows = [
    [{ type: "integer", value: 1 }, { type: "text", value: "=SUM(A1:A2)" }],
    [{ type: "integer", value: 2 }, { type: "text", value: "@cmd" }],
    [{ type: "integer", value: 3 }, { type: "text", value: "  +1+1" }],
    [{ type: "integer", value: 4 }, { type: "text", value: "\t-2" }],
    [{ type: "integer", value: 5 }, { type: "text", value: "\n=HYPERLINK(\"https://example.com\")" }],
    [{ type: "integer", value: 6 }, { type: "text", value: "safe, value" }],
  ];
  const safeCsv = serializeRowsToCsv(columns, rows, { spreadsheetSafe: true });
  assert.match(safeCsv, /"'=SUM\(A1:A2\)"|'=SUM\(A1:A2\)/);
  assert.match(safeCsv, /'@cmd/);
  assert.match(safeCsv, /'  \+1\+1/);
  assert.match(safeCsv, /'\t-2/);
  assert.match(safeCsv, /"'\n=HYPERLINK/);
  assert.match(safeCsv, /"safe, value"/);
});

test("typed JSON export preserves 64-bit integers beyond Number.MAX_SAFE_INTEGER losslessly", () => {
  const json = serializeRowsToTypedJson(
    "ledger",
    ["id", "title", "ok", "empty"],
    ["INTEGER", "TEXT", "BOOLEAN", "TEXT"],
    [[
      { type: "integer", value: "9007199254740993" },
      { type: "text", value: "big" },
      { type: "boolean", value: true },
      { type: "null" },
    ]]
  );
  const parsed = JSON.parse(json);
  assert.equal(parsed.table, "ledger");
  assert.equal(parsed.rows[0].id, "9007199254740993");
  assert.equal(parsed.rows[0].title, "big");
  assert.equal(parsed.rows[0].ok, true);
  assert.equal(parsed.rows[0].empty, null);
});

test("SQL table dump produces valid deterministic CREATE TABLE + INSERT statements", () => {
  const ddl = serializeTableToSql(
    {
      name: "notes",
      columns: [
        { name: "id", data_type: "INTEGER", primary_key: true, nullable: false },
        { name: "title", data_type: "TEXT", primary_key: false, nullable: false },
      ],
    },
    [[{ type: "integer", value: 1 }, { type: "text", value: "It's working" }]]
  );
  assert.match(ddl, /^CREATE TABLE notes \(id INTEGER PRIMARY KEY, title TEXT NOT NULL\);/m);
  assert.match(ddl, /INSERT INTO notes VALUES \(1, 'It''s working'\);/);
});

test("wireValueToPlainText, formatBytes, and StudioError work reliably", () => {
  assert.equal(wireValueToPlainText({ type: "null" }), "NULL");
  assert.equal(wireValueToPlainText({ type: "integer", value: 42 }), "42");
  assert.equal(wireValueToPlainText({ type: "boolean", value: false }), "false");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(426984), "417.0 KiB");
  const err = new StudioError("test_err", "boom", { category: "http", httpStatus: 404 });
  assert.equal(err.code, "test_err");
  assert.equal(err.httpStatus, 404);
});

test("built dist/playground/ manifest, Wasm magic, and native-server isolation invariants hold", () => {
  const distPg = path.join(ROOT, "dist/playground");
  assert.equal(fs.existsSync(distPg), true, "dist/playground/ must exist (run node site/build.mjs)");
  const manifestPath = path.join(distPg, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.protocolVersion, PROTOCOL_VERSION);
  assert.equal(manifest.formatMagic, "RUSTDB01");

  for (const key of ["wasmUrl", "glueUrl", "workerUrl", "appUrl", "cssUrl"]) {
    assert.ok(manifest[key]?.startsWith("/playground/assets/"), `${key} must be hashed under /playground/assets/`);
    const filePath = path.join(ROOT, "dist", manifest[key].slice(1));
    assert.equal(fs.existsSync(filePath), true, `manifest asset missing on disk: ${manifest[key]}`);
  }

  const wasmBuf = fs.readFileSync(path.join(ROOT, "dist", manifest.wasmUrl.slice(1)));
  assert.equal(wasmBuf.length, manifest.wasmBytes);
  assert.equal(wasmBuf[0], 0x00);
  assert.equal(wasmBuf[1], 0x61);
  assert.equal(wasmBuf[2], 0x73);
  assert.equal(wasmBuf[3], 0x6d);
  assert.equal(crypto.createHash("sha256").update(wasmBuf).digest("hex"), manifest.wasmSha256);

  // Homepage SQL lab compatibility bundle preserved
  assert.equal(fs.existsSync(path.join(distPg, "wasm/rustdb_wasm.js")), true);
  assert.equal(fs.existsSync(path.join(distPg, "wasm/rustdb_wasm_bg.wasm")), true);

  // Zero native server /api/status references in public /playground/ output
  for (const rel of ["index.html", manifest.appUrl.replace("/playground/", ""), manifest.workerUrl.replace("/playground/", "")]) {
    const content = fs.readFileSync(path.join(distPg, rel), "utf8");
    assert.equal(content.includes("/api/status"), false, `${rel} must never reference /api/status`);
    assert.equal(content.includes("127.0.0.1:7878"), false, `${rel} must never reference localhost native server`);
  }

  // Zero innerHTML sinks across client-side runtime JavaScript bundles
  const jsToCheck = [
    path.join(ROOT, "site/assets/site.js"),
    path.join(ROOT, "dist", manifest.appUrl.slice(1)),
    path.join(ROOT, "dist", manifest.workerUrl.slice(1)),
  ];
  for (const jsPath of jsToCheck) {
    const src = fs.readFileSync(jsPath, "utf8");
    assert.equal(/\binnerHTML\b/.test(src), false, `${path.relative(ROOT, jsPath)} must not use innerHTML`);
  }

  // Worker manifest SHA-256 verification and strict message allowlist are built into worker bundle
  const workerSrc = fs.readFileSync(path.join(ROOT, "dist", manifest.workerUrl.slice(1)), "utf8");
  assert.match(workerSrc, /wasmSha256/);
  assert.match(workerSrc, /wasm_hash_mismatch/);
  assert.match(workerSrc, /protocol_mismatch/);
  assert.match(workerSrc, /unsupported_operation/);
  assert.match(workerSrc, /limit_exceeded/);
});

test("vercel.json enforces complete security headers and worker-scoped CSP", () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const globalRule = (vercel.headers || []).find((h) => h.source === "/(.*)");
  assert.ok(globalRule, "vercel.json must contain a global /(.*) header rule");
  const hdrs = Object.fromEntries(globalRule.headers.map((h) => [h.key.toLowerCase(), h.value]));

  assert.equal(hdrs["x-content-type-options"], "nosniff");
  assert.equal(hdrs["x-frame-options"], "DENY");
  assert.equal(hdrs["referrer-policy"], "no-referrer");
  assert.match(hdrs["strict-transport-security"] || "", /max-age=63072000/);
  assert.match(hdrs["permissions-policy"] || "", /camera=\(\)/);
  assert.equal(hdrs["cross-origin-opener-policy"], "same-origin");
  assert.equal(hdrs["cross-origin-resource-policy"], "same-origin");
  assert.match(hdrs["content-security-policy"] || "", /object-src 'none'/);
  assert.match(hdrs["content-security-policy"] || "", /frame-ancestors 'none'/);
  assert.match(hdrs["content-security-policy"] || "", /'wasm-unsafe-eval'/);
  assert.equal((hdrs["content-security-policy"] || "").includes("'unsafe-inline'"), false);
  assert.equal((hdrs["content-security-policy"] || "").includes("'unsafe-eval'"), false);

  const workerRule = (vercel.headers || []).find((h) => h.source.includes("worker"));
  assert.ok(workerRule, "vercel.json must configure an explicit CSP rule for the Wasm worker script");
  const workerCsp = Object.fromEntries(workerRule.headers.map((h) => [h.key.toLowerCase(), h.value]))[
    "content-security-policy"
  ];
  assert.match(workerCsp || "", /default-src 'self'/);
  assert.match(workerCsp || "", /'wasm-unsafe-eval'/);
  assert.match(workerCsp || "", /object-src 'none'/);

  // Explicit no-store caching on /playground/ HTML and manifest.json prevents stale shell retention
  for (const src of ["/playground/", "/playground/manifest\\.json"]) {
    const rule = (vercel.headers || []).find((h) => h.source === src);
    assert.ok(rule, `vercel.json must configure explicit no-store headers for ${src}`);
    const cc = Object.fromEntries(rule.headers.map((h) => [h.key.toLowerCase(), h.value]))["cache-control"];
    assert.match(cc || "", /no-store/);
  }
});
