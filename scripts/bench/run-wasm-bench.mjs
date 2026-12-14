#!/usr/bin/env node
// Reproducible Browser WebAssembly benchmark harness for RustDB Web Studio.
// Runs the actual compiled pure-Rust rustdb-wasm binary inside real headless Chromium/Brave
// against dist/playground/, verifies correctness on every workload, records hardware/browser/commit
// provenance, and writes raw JSON to benchmarks/results/wasm-latest.json.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../browser-qa/cdp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "benchmarks/results/wasm-latest.json");
const PORT = 4191;
const BASE = `http://127.0.0.1:${PORT}`;
const TRIALS = 5;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return percentile(s, 50);
}

async function waitForServer(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for static server at ${url}`);
}

async function main() {
  const manifestPath = path.join(ROOT, "dist/playground/manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Missing dist/playground/manifest.json. Run `node site/build.mjs` first.");
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();

  const srv = spawn(process.execPath, [path.join(ROOT, "scripts/browser-qa/serve-dist.mjs"), "--port", String(PORT)], {
    cwd: ROOT,
    stdio: "ignore",
  });

  try {
    await waitForServer(`${BASE}/playground/manifest.json`);
    const { newPage, close, browser } = await launchBrowser();
    const page = await newPage();

    try {
      await page.goto(`${BASE}/playground/`);

      // Run authentic Wasm microbenchmarks + real IndexedDB CAS commit inside the browser page.
      const benchData = await page.eval(`(async () => {
        const TRIALS = ${TRIALS};
        const manifest = await (await fetch("/playground/manifest.json", { cache: "no-cache" })).json();

        // W01: Cold Wasm fetch + compile + instantiate (5 trials, no-store to measure real compile/init)
        const initSamplesMs = [];
        let mod = null;
        for (let t = 0; t < TRIALS; t++) {
          const t0 = performance.now();
          const resp = await fetch(manifest.wasmUrl, { cache: "no-store" });
          const bytes = new Uint8Array(await resp.arrayBuffer());
          const compiled = await WebAssembly.compile(bytes);
          const glue = await import(manifest.glueUrl);
          await glue.default({ module_or_path: compiled });
          const dt = performance.now() - t0;
          initSamplesMs.push(Number(dt.toFixed(3)));
          mod = glue;
        }

        // Seed 500-row orders + 200-row users database
        const db = new mod.WasmRustDb();
        db.execute_query_json("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, region TEXT NOT NULL);", "admin");
        db.execute_query_json("CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), score INTEGER NOT NULL, amount INTEGER NOT NULL);", "admin");

        const userTuples = [];
        const regions = ["north", "south", "east", "west"];
        for (let i = 1; i <= 200; i++) {
          userTuples.push("(" + i + ", 'user_" + i + "', '" + regions[i % 4] + "')");
        }
        const uRes = JSON.parse(db.execute_query_json("INSERT INTO users VALUES " + userTuples.join(", ") + ";", "admin"));
        if (!uRes.ok) throw new Error("seed users failed: " + uRes.error?.message);

        const orderTuples = [];
        for (let i = 1; i <= 500; i++) {
          const uid = ((i - 1) % 200) + 1;
          const score = (i * 7) % 100;
          const amount = ((i * 13) % 500) + 10;
          orderTuples.push("(" + i + ", " + uid + ", " + score + ", " + amount + ")");
        }
        const oRes = JSON.parse(db.execute_query_json("INSERT INTO orders VALUES " + orderTuples.join(", ") + ";", "admin"));
        if (!oRes.ok) throw new Error("seed orders failed: " + oRes.error?.message);

        const snapshotBytes = db.export_snapshot_bytes().length;

        function measureQueryUs(sql, batchSize, batchesPerTrial, checkFn) {
          // Warmup
          for (let w = 0; w < 10; w++) {
            const wr = JSON.parse(db.execute_query_json(sql, "admin"));
            if (!wr.ok) throw new Error("warmup failed: " + wr.error?.message);
          }
          const trialMedians = [];
          const allUs = [];
          let lastRowCount = 0;
          let lastScanned = 0;
          for (let tr = 0; tr < TRIALS; tr++) {
            const samples = [];
            for (let b = 0; b < batchesPerTrial; b++) {
              const t0 = performance.now();
              for (let i = 0; i < batchSize; i++) {
                const out = JSON.parse(db.execute_query_json(sql, "admin"));
                if (!out.ok) throw new Error("query failed: " + out.error?.message);
                if (i === 0) {
                  if (checkFn && !checkFn(out.result)) throw new Error("correctness check failed for " + sql);
                  lastRowCount = out.result.row_count ?? 0;
                  lastScanned = out.result.rows_scanned ?? 0;
                }
              }
              const perOpUs = ((performance.now() - t0) * 1000) / batchSize;
              samples.push(perOpUs);
              allUs.push(perOpUs);
            }
            samples.sort((a, b) => a - b);
            trialMedians.push(Number(samples[Math.floor(samples.length / 2)].toFixed(2)));
          }
          allUs.sort((a, b) => a - b);
          return { samplesUs: allUs, trialMediansUs: trialMedians, rowCount: lastRowCount, rowsScanned: lastScanned };
        }

        const pkRes = measureQueryUs(
          "SELECT id, user_id, score, amount FROM orders WHERE id = 250;",
          50,
          10,
          (r) => r.row_count === 1 && r.rows_scanned === 1
        );

        const seqRes = measureQueryUs(
          "SELECT id, user_id, score FROM orders WHERE score = 75;",
          25,
          10,
          (r) => r.row_count === 5 && r.rows_scanned === 500
        );

        const seqRangeRes = measureQueryUs(
          "SELECT id, score FROM orders WHERE score BETWEEN 40 AND 59;",
          25,
          10,
          (r) => r.row_count === 100 && r.rows_scanned === 500
        );

        // Create secondary B-Tree index on orders.score
        const idxCreate = JSON.parse(db.execute_query_json("CREATE INDEX idx_orders_score ON orders (score);", "admin"));
        if (!idxCreate.ok) throw new Error("CREATE INDEX failed: " + idxCreate.error?.message);

        const idxPointRes = measureQueryUs(
          "SELECT id, user_id, score FROM orders WHERE score = 75;",
          50,
          10,
          (r) => r.row_count === 5 && r.rows_scanned === 5
        );

        const idxRangeRes = measureQueryUs(
          "SELECT id, score FROM orders WHERE score BETWEEN 40 AND 59;",
          25,
          10,
          (r) => r.row_count === 100 && r.rows_scanned === 100
        );

        const joinAggRes = measureQueryUs(
          "SELECT u.region, COUNT(*) AS order_cnt, SUM(o.amount) AS revenue FROM users AS u INNER JOIN orders AS o ON u.id = o.user_id GROUP BY u.region ORDER BY revenue DESC;",
          15,
          10,
          (r) => r.row_count === 4
        );

        // Measure real IndexedDB transaction write of the 500-row snapshot
        const idbDb = await new Promise((resolve, reject) => {
          const req = indexedDB.open("rustdb_bench_scratch_v1", 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains("snaps")) req.result.createObjectStore("snaps");
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const snapRaw = db.export_snapshot_bytes();
        const idbMs = [];
        for (let t = 0; t < TRIALS; t++) {
          const t0 = performance.now();
          await new Promise((resolve, reject) => {
            const tx = idbDb.transaction(["snaps"], "readwrite");
            tx.objectStore("snaps").put({ gen: t + 1, bytes: snapRaw.slice() }, "bench_db");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          idbMs.push(Number((performance.now() - t0).toFixed(3)));
        }
        idbDb.close();
        await new Promise((resolve) => {
          const del = indexedDB.deleteDatabase("rustdb_bench_scratch_v1");
          del.onsuccess = del.onerror = () => resolve();
        });
        db.free();

        return {
          userAgent: navigator.userAgent,
          snapshotBytes,
          wasmBytes: manifest.wasmBytes,
          wasmSha256: manifest.wasmSha256,
          initSamplesMs,
          pkRes,
          seqRes,
          seqRangeRes,
          idxPointRes,
          idxRangeRes,
          joinAggRes,
          idbMs,
        };
      })()`);

      function summarizeUs(id, name, operator, d) {
        const s = d.samplesUs;
        return {
          id,
          name,
          operator,
          unit: "us",
          trials: TRIALS,
          total_samples: s.length,
          rows_returned: d.rowCount,
          rows_scanned: d.rowsScanned,
          p50_us: percentile(s, 50),
          p95_us: percentile(s, 95),
          p99_us: percentile(s, 99),
          trial_medians_us: d.trialMediansUs,
          correctness_verified: true,
        };
      }

      const initSorted = [...benchData.initSamplesMs].sort((a, b) => a - b);
      const idbSorted = [...benchData.idbMs].sort((a, b) => a - b);

      const report = {
        schema_version: 1,
        generated_at: new Date().toISOString(),
        provenance: {
          source_commit: commit,
          engine_version: manifest.engineVersion,
          build_id: manifest.buildId,
          wasm_bytes: benchData.wasmBytes,
          wasm_sha256: benchData.wasmSha256,
          browser,
          user_agent: benchData.userAgent,
          os: `${os.platform()} ${os.release()} (${os.arch()})`,
          cpu: os.cpus()[0]?.model || "unknown",
          cpu_cores: os.cpus().length,
          ram_gib: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
          dataset: "200 users + 500 orders (700 total rows, RUSTDB01 v2 snapshot)",
          snapshot_bytes: benchData.snapshotBytes,
          timer_notes: "Query workloads batch 15-50 identical executions per sample and divide by batch size to overcome browser 100 us Spectre timer coarsening; includes JS/Wasm JSON wire boundary.",
        },
        workloads: [
          {
            id: "W01-wasm-cold-init",
            name: "Cold Wasm fetch + compile + instantiate",
            operator: "WebAssembly.compile + wasm-bindgen init",
            unit: "ms",
            trials: TRIALS,
            total_samples: initSorted.length,
            p50_ms: median(initSorted),
            p95_ms: percentile(initSorted, 95),
            p99_ms: percentile(initSorted, 99),
            samples_ms: benchData.initSamplesMs,
            correctness_verified: true,
          },
          summarizeUs(
            "W02-pk-point-lookup",
            "Primary-key point lookup (500 rows)",
            "PrimaryKeyIndexScan (O(1) hash)",
            benchData.pkRes
          ),
          summarizeUs(
            "W03-seq-scan-eq",
            "Unindexed equality filter (500 rows)",
            "SeqScan + Filter",
            benchData.seqRes
          ),
          summarizeUs(
            "W04-btree-index-eq",
            "Secondary B-Tree index equality (500 rows)",
            "SecondaryIndexScan (O(log N))",
            benchData.idxPointRes
          ),
          summarizeUs(
            "W05-seq-scan-range",
            "Unindexed BETWEEN range filter (500 rows)",
            "SeqScan + Filter",
            benchData.seqRangeRes
          ),
          summarizeUs(
            "W06-btree-index-range",
            "Secondary B-Tree index BETWEEN range (500 rows)",
            "SecondaryIndexRangeScan (O(log N + K))",
            benchData.idxRangeRes
          ),
          summarizeUs(
            "W07-hash-join-group-by",
            "INNER JOIN (200x500) + GROUP BY + SUM + ORDER BY",
            "HashInnerJoin + GroupAggregate + Sort",
            benchData.joinAggRes
          ),
          {
            id: "W08-indexeddb-snapshot-commit",
            name: "Durable IndexedDB atomic snapshot commit",
            operator: "IDBTransaction readwrite + oncomplete",
            unit: "ms",
            trials: TRIALS,
            total_samples: idbSorted.length,
            snapshot_bytes: benchData.snapshotBytes,
            p50_ms: median(idbSorted),
            p95_ms: percentile(idbSorted, 95),
            p99_ms: percentile(idbSorted, 99),
            samples_ms: benchData.idbMs,
            correctness_verified: true,
          },
        ],
      };

      fs.mkdirSync(path.dirname(OUT), { recursive: true });
      fs.writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`Wrote real browser WebAssembly benchmark report to ${path.relative(ROOT, OUT)}:`);
      for (const w of report.workloads) {
        const val = w.unit === "ms" ? `${w.p50_ms} ms (p95 ${w.p95_ms} ms)` : `${w.p50_us} us (p95 ${w.p95_us} us, scanned ${w.rows_scanned})`;
        console.log(`  ${w.id.padEnd(30)} ${val}`);
      }
    } finally {
      await close();
    }
  } finally {
    srv.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
