// Executable documentation examples.
//
// Every session runs, in order, in a fresh empty directory with the built
// rustdb-cli on PATH. `node scripts/docs/examples.mjs --record` executes them and
// stores the exact output in site/examples/recorded.json; `--check` re-runs them and
// fails if any output or exit code differs. Pages render only recorded output, so a
// published example is always one that ran.
//
// Step fields:
//   args      argv passed to rustdb-cli (no shell involved)
//   stdin     optional text piped to the process
//   exit      expected exit code (default 0)
//   note      optional sentence shown above the command

export const SESSIONS = {
  "first-session": {
    title: "First session",
    steps: [
      { key: "create", args: ["create", "notes.rdb"] },
      { key: "create-table", args: ["exec", "notes.rdb", "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN);"] },
      { key: "insert-1", args: ["exec", "notes.rdb", "INSERT INTO notes VALUES (1, 'Read the storage format', false);"] },
      { args: ["exec", "notes.rdb", "INSERT INTO notes VALUES (2, 'Try EXPLAIN', true);"] },
      { args: ["exec", "notes.rdb", "INSERT INTO notes (id, title) VALUES (3, 'Back up the file');"] },
      { key: "select-all", args: ["exec", "notes.rdb", "SELECT id, title, done FROM notes ORDER BY id;"] },
      { key: "update", args: ["exec", "notes.rdb", "UPDATE notes SET done = true WHERE id = 1;"] },
      { key: "select-done", args: ["exec", "notes.rdb", "SELECT id, title FROM notes WHERE done = true ORDER BY id;"] },
      { key: "select-null", args: ["exec", "notes.rdb", "SELECT id, title FROM notes WHERE done IS NULL;"] },
      { key: "explain", args: ["exec", "notes.rdb", "EXPLAIN SELECT title FROM notes WHERE id = 2;"] },
      { key: "tables", args: ["tables", "notes.rdb"] },
      { args: ["schema", "notes.rdb", "notes"] },
      { key: "doctor", args: ["doctor", "notes.rdb"] },
      { key: "inspect", args: ["inspect", "notes.rdb"] },
      { key: "duplicate", args: ["exec", "notes.rdb", "INSERT INTO notes VALUES (1, 'Duplicate id', false);"], exit: 3 },
      { key: "unsupported", args: ["exec", "notes.rdb", "SELECT COUNT(*) FROM notes;"], exit: 3 },
      { key: "reopen", args: ["open", "notes.rdb"], stdin: "SELECT id, title FROM notes WHERE id = 3;\n.exit\n" },
    ],
  },

  install: {
    title: "Check the installed CLI",
    steps: [{ args: ["--version"] }, { args: ["doctor"] }],
  },

  "sql-select": {
    title: "SELECT, WHERE, ORDER BY, LIMIT",
    steps: [
      { args: ["create", "shop.rdb"] },
      { args: ["exec", "shop.rdb", "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, in_stock BOOLEAN);"] },
      { args: ["exec", "shop.rdb", "INSERT INTO items VALUES (1, 'Notebook', 450, true);"] },
      { args: ["exec", "shop.rdb", "INSERT INTO items VALUES (2, 'Pencil', 90, true);"] },
      { args: ["exec", "shop.rdb", "INSERT INTO items VALUES (3, 'Desk lamp', 3200, false);"] },
      { args: ["exec", "shop.rdb", "INSERT INTO items VALUES (4, 'Eraser', 60, NULL);"] },
      { args: ["exec", "shop.rdb", "SELECT name, price FROM items WHERE in_stock = true AND price < 500 ORDER BY price DESC;"] },
      { args: ["exec", "shop.rdb", "SELECT id, name FROM items WHERE NOT (price >= 100) OR in_stock IS NULL ORDER BY id;"] },
      { args: ["exec", "shop.rdb", "SELECT name FROM items ORDER BY price ASC LIMIT 2 OFFSET 1;"] },
      { args: ["exec", "shop.rdb", "SELECT * FROM items WHERE in_stock = false;"] },
      { args: ["exec", "shop.rdb", "DELETE FROM items WHERE id = 4;"] },
      { args: ["exec", "shop.rdb", "EXPLAIN SELECT name FROM items WHERE price = 90;"] },
    ],
  },

  "sql-errors": {
    title: "Rejected statements and exit codes",
    steps: [
      { args: ["create", "errors.rdb"] },
      { args: ["exec", "errors.rdb", "CREATE TABLE t (id INTEGER PRIMARY KEY, label TEXT NOT NULL, flag BOOLEAN);"] },
      { args: ["exec", "errors.rdb", "INSERT INTO t VALUES (1, 'one', true);"] },
      { args: ["exec", "errors.rdb", "INSERT INTO t VALUES (2, NULL, false);"], exit: 3 },
      { args: ["exec", "errors.rdb", "INSERT INTO t VALUES (2, 'two', 'yes');"], exit: 3 },
      { args: ["exec", "errors.rdb", "INSERT INTO t VALUES (2, 'two', true), (3, 'three', false);"], exit: 3 },
      { args: ["exec", "errors.rdb", "UPDATE t SET flag = false;"], exit: 3 },
      { args: ["exec", "errors.rdb", "SELECT * FROM t JOIN u;"], exit: 3 },
      { args: ["exec", "errors.rdb", "SELECT * FROM t WHERE label LIKE 'o%';"], exit: 3 },
      { args: ["exec", "errors.rdb", "DROP TABLE t;"], exit: 3 },
      { args: ["exec", "errors.rdb", "SELECT * FROM t; SELECT * FROM t;"], exit: 3 },
      { args: ["exec", "errors.rdb", "SELECT * FROM missing_table;"], exit: 3 },
      { args: ["create", "errors.rdb"], exit: 4 },
      { args: ["exec", "nowhere.rdb", "SELECT * FROM t;"], exit: 4 },
      { args: ["exec", "errors.rdb"], exit: 2 },
    ],
  },

  "backup-restore": {
    title: "Back up and restore",
    steps: [
      { args: ["create", "app.rdb"] },
      { args: ["exec", "app.rdb", "CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);"] },
      { args: ["exec", "app.rdb", "INSERT INTO kv VALUES ('greeting', 'hello');"] },
      { args: ["backup", "app.rdb", "app-backup.rdb"] },
      { args: ["backup", "app.rdb", "app-backup.rdb"], exit: 4 },
      { args: ["exec", "app.rdb", "UPDATE kv SET v = 'changed' WHERE k = 'greeting';"] },
      { args: ["restore", "app-backup.rdb", "app.rdb"], exit: 2 },
      { args: ["restore", "app-backup.rdb", "app.rdb", "--safety-backup", "before-restore.rdb", "--confirm"] },
      { args: ["exec", "app.rdb", "SELECT k, v FROM kv;"] },
    ],
  },
};

/** Lines whose content depends on the machine that recorded them. */
export const NORMALIZE = [
  [/^(\s*Platform:\s+).*$/gm, "$1<os>/<arch>"],
  [/^(\s*Working dir:\s+).*$/gm, "$1<working directory>"],
  [/(\(format RUSTDB01 v\d+, )[a-z0-9_]+\/[a-z0-9_]+\)/g, "$1<os>/<arch>)"],
];

export function normalize(text) {
  let out = text;
  for (const [re, rep] of NORMALIZE) out = out.replace(re, rep);
  return out;
}

/** Render argv as a shell command a reader can paste. */
export function displayCommand(args) {
  const quote = (a) => (/^[A-Za-z0-9_./=-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, "\\$1")}"`);
  return ["rustdb-cli", ...args.map(quote)].join(" ");
}
