#!/usr/bin/env node
// Differential SQL equivalence test harness: runs identical SQL setup and queries
// against both the compiled pure-Rust `rustdb-cli` and host `sqlite3` (PRAGMA foreign_keys=ON),
// comparing normalized tabular outputs and documenting intentional semantic differences.
//
// Usage: node scripts/security/sql-differential.mjs [--bin target/release/rustdb-cli]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const binIdx = args.indexOf("--bin");
const RUSTDB_BIN = path.resolve(ROOT, binIdx >= 0 ? args[binIdx + 1] : "target/release/rustdb-cli");

function checkTool(bin, flag = "--version") {
  const r = spawnSync(bin, [flag], { encoding: "utf8" });
  return r.status === 0 ? (r.stdout || r.stderr).trim().split("\n")[0] : null;
}

function parseRustDbTable(stdout) {
  const lines = stdout.split(/\r?\n/).filter((l) => l.startsWith("| "));
  if (lines.length === 0) return [];
  // First line starting with "| " is the column header; subsequent lines are rows
  return lines.slice(1).map((line) =>
    line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim())
  );
}

function runRustDb(dbPath, sql) {
  const r = spawnSync(RUSTDB_BIN, ["exec", dbPath, sql], { encoding: "utf8", timeout: 10000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, rows: parseRustDbTable(r.stdout) };
}

function runSqlite(dbPath, sql) {
  // Use ASCII unit-separator (0x1f) and explicit NULL token for unambiguous comparison
  const script = `PRAGMA foreign_keys = ON;\n.mode list\n.separator |\n.nullvalue NULL\n${sql}\n`;
  const r = spawnSync("sqlite3", [dbPath], { input: script, encoding: "utf8", timeout: 10000 });
  const rows = r.stdout
    .split(/\r?\n/)
    .filter((l) => l.length > 0)
    .map((line) => line.split("|"));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, rows };
}

function normalizeCell(val) {
  if (val === "true") return "1";
  if (val === "false") return "0";
  return val;
}

function normalizeRows(rows) {
  return rows.map((r) => r.map(normalizeCell));
}

function main() {
  const rustVer = checkTool(RUSTDB_BIN, "--version");
  if (!rustVer) {
    console.error(`rustdb-cli not found at ${RUSTDB_BIN}. Build with: cargo build --release -p rustdb-cli --locked`);
    process.exit(2);
  }
  const sqliteVer = checkTool("sqlite3", "--version");
  if (!sqliteVer) {
    console.error("sqlite3 not installed on host; differential test skipped.");
    process.exit(0);
  }

  console.log(`Differential SQL test: ${rustVer}  vs  SQLite ${sqliteVer}`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rustdb-diff-"));
  const rdb = path.join(dir, "diff.rdb");
  const sdb = path.join(dir, "diff.sqlite");

  try {
    const createRes = spawnSync(RUSTDB_BIN, ["create", rdb], { encoding: "utf8" });
    if (createRes.status !== 0) throw new Error(createRes.stderr);

    const setupStmts = [
      "CREATE TABLE depts (dept_id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);",
      "CREATE TABLE staff (id INTEGER PRIMARY KEY, dept_id INTEGER REFERENCES depts(dept_id) ON DELETE CASCADE, title TEXT NOT NULL DEFAULT 'member', salary INTEGER CHECK (salary >= 0));",
      "INSERT INTO depts VALUES (1, 'eng'), (2, 'ops'), (3, 'empty_dept');",
      "INSERT INTO staff VALUES (1, 1, 'alice', 120), (2, 1, 'bob', 90), (3, 2, 'carol', 110), (4, 2, 'dave', NULL);",
      "INSERT INTO staff (id, dept_id, salary) VALUES (5, 1, 150);",
      "CREATE INDEX idx_staff_salary ON staff (salary);",
    ];

    for (const stmt of setupStmts) {
      const r = runRustDb(rdb, stmt);
      const s = runSqlite(sdb, stmt);
      if (r.status !== 0 || s.status !== 0) {
        throw new Error(`Setup failed on "${stmt}"\nRustDB(${r.status}): ${r.stderr}\nSQLite(${s.status}): ${s.stderr}`);
      }
    }

    const queries = [
      ["basic projection + ORDER BY ASC", "SELECT id, title, salary FROM staff ORDER BY id ASC;"],
      ["NULL comparison yields UNKNOWN (= NULL returns 0 rows)", "SELECT id FROM staff WHERE salary = NULL;"],
      ["IS NULL matches NULL rows", "SELECT id FROM staff WHERE salary IS NULL ORDER BY id ASC;"],
      ["IS NOT NULL excludes NULL rows", "SELECT id FROM staff WHERE salary IS NOT NULL ORDER BY id ASC;"],
      ["3-valued NOT UNKNOWN stays UNKNOWN", "SELECT id FROM staff WHERE NOT (salary = 120) ORDER BY id ASC;"],
      ["3-valued OR with TRUE overrides UNKNOWN", "SELECT id FROM staff WHERE salary = 120 OR id = 4 ORDER BY id ASC;"],
      ["BETWEEN inclusive bounds (indexed)", "SELECT id, salary FROM staff WHERE salary BETWEEN 90 AND 120 ORDER BY id ASC;"],
      ["NOT BETWEEN excludes NULL", "SELECT id FROM staff WHERE salary NOT BETWEEN 90 AND 120 ORDER BY id ASC;"],
      ["IN list with NULL matches present values", "SELECT id FROM staff WHERE salary IN (90, 150, NULL) ORDER BY id ASC;"],
      ["NOT IN list containing NULL yields 0 rows (SQL 3VL)", "SELECT id FROM staff WHERE salary NOT IN (90, NULL) ORDER BY id ASC;"],
      ["NOT IN list without NULL excludes NULL rows", "SELECT id FROM staff WHERE salary NOT IN (90, 150) ORDER BY id ASC;"],
      ["LIKE prefix + wildcard", "SELECT id, title FROM staff WHERE title LIKE 'a%' ORDER BY id ASC;"],
      ["LIKE single-char underscore", "SELECT id, title FROM staff WHERE title LIKE '___' ORDER BY id ASC;"],
      ["NOT LIKE excludes matching rows", "SELECT id FROM staff WHERE title NOT LIKE '%a%' ORDER BY id ASC;"],
      ["INNER JOIN with bare table aliases", "SELECT d.name, s.title FROM depts d INNER JOIN staff s ON d.dept_id = s.dept_id ORDER BY s.id ASC;"],
      ["LEFT JOIN retains unmatched parent rows with NULL", "SELECT d.name, s.title FROM depts d LEFT JOIN staff s ON d.dept_id = s.dept_id ORDER BY d.dept_id ASC, s.id ASC;"],
      ["ungrouped COUNT(*) vs COUNT(col) skips NULLs", "SELECT COUNT(*), COUNT(salary), SUM(salary), MIN(salary), MAX(salary) FROM staff;"],
      ["GROUP BY + HAVING + ORDER BY alias DESC", "SELECT d.name, COUNT(s.id) AS cnt, SUM(s.salary) AS total FROM depts d LEFT JOIN staff s ON d.dept_id = s.dept_id GROUP BY d.name HAVING COUNT(s.id) >= 2 ORDER BY total DESC;"],
      ["DISTINCT projection with ORDER BY", "SELECT DISTINCT dept_id FROM staff ORDER BY dept_id DESC;"],
      ["LIMIT + OFFSET pagination", "SELECT id, title FROM staff ORDER BY id ASC LIMIT 2 OFFSET 2;"],
      ["DEFAULT value populated on omitted column", "SELECT id, title FROM staff WHERE id = 5;"],
    ];

    let passed = 0;
    let failed = 0;
    for (const [label, sql] of queries) {
      const r = runRustDb(rdb, sql);
      const s = runSqlite(sdb, sql);
      const rNorm = JSON.stringify(normalizeRows(r.rows));
      const sNorm = JSON.stringify(normalizeRows(s.rows));
      if (r.status === 0 && s.status === 0 && rNorm === sNorm) {
        passed++;
        console.log(`PASS  ${label}`);
      } else {
        failed++;
        console.error(`FAIL  ${label}\n  SQL:    ${sql}\n  RustDB: (exit ${r.status}) ${rNorm} ${r.stderr.trim()}\n  SQLite: (exit ${s.status}) ${sNorm} ${s.stderr.trim()}`);
      }
    }

    // Constraint & CASCADE equivalence checks
    const rejectTests = [
      ["FK violation rejected by both engines", "INSERT INTO staff VALUES (99, 999, 'orphan', 10);"],
      ["CHECK constraint rejected by both engines", "INSERT INTO staff VALUES (99, 1, 'neg', -1);"],
      ["UNIQUE constraint rejected by both engines", "INSERT INTO depts VALUES (99, 'eng');"],
    ];
    for (const [label, sql] of rejectTests) {
      const r = runRustDb(rdb, sql);
      const s = runSqlite(sdb, sql);
      if (r.status !== 0 && s.status !== 0) {
        passed++;
        console.log(`PASS  ${label}`);
      } else {
        failed++;
        console.error(`FAIL  ${label} (RustDB exit=${r.status}, SQLite exit=${s.status})`);
      }
    }

    // ON DELETE CASCADE equivalence
    runRustDb(rdb, "DELETE FROM depts WHERE dept_id = 2;");
    runSqlite(sdb, "DELETE FROM depts WHERE dept_id = 2;");
    const rAfter = JSON.stringify(normalizeRows(runRustDb(rdb, "SELECT id FROM staff ORDER BY id ASC;").rows));
    const sAfter = JSON.stringify(normalizeRows(runSqlite(sdb, "SELECT id FROM staff ORDER BY id ASC;").rows));
    if (rAfter === sAfter) {
      passed++;
      console.log("PASS  ON DELETE CASCADE removes identical child rows in both engines");
    } else {
      failed++;
      console.error(`FAIL  ON DELETE CASCADE mismatch: RustDB=${rAfter} vs SQLite=${sAfter}`);
    }

    console.log(`\nDifferential SQL equivalence: ${passed}/${passed + failed} checks matched SQLite identically.`);
    console.log("Documented intentional differences (excluded from direct comparison):");
    console.log("  - Strict typing: RustDB rejects '1' = 1 with [type_mismatch]; SQLite coerces via type affinity.");
    console.log("  - ORDER BY NULLS: RustDB uses explicit NULLS LAST on ASC & DESC; SQLite defaults NULLS FIRST on ASC.");
    console.log("  - LIKE case sensitivity: RustDB LIKE is case-sensitive (PostgreSQL-like); SQLite ASCII LIKE is case-insensitive by default.");
    console.log("  - AVG format: RustDB returns exact 4-decimal TEXT string; SQLite returns IEEE-754 REAL.");
    process.exit(failed ? 1 : 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main();
