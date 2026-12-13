// Load benchmark evidence for the website. The build fails unless the summary points
// at a run that validates in production mode and whose bytes match the recorded hash.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateFile } from "../../scripts/bench/validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Link to a repository file at the exact commit the site was built from. */
export function sourceLink(site, relPath) {
  return `https://github.com/AlleyNawaz/RustDB/blob/${site.commit}/${relPath}`;
}

export function loadBenchmarks() {
  const summaryPath = path.join(ROOT, "benchmarks/results/summary.json");
  if (!fs.existsSync(summaryPath)) return { state: "absent", reason: "No benchmark summary has been generated." };
  let summary;
  try {
    summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
  } catch (e) {
    throw new Error(`benchmarks/results/summary.json is not valid JSON: ${e.message}`);
  }
  const resultsRel = summary.generated_from?.results_path;
  const resultsPath = resultsRel && path.join(ROOT, resultsRel);
  if (!resultsPath || !fs.existsSync(resultsPath)) {
    throw new Error(`Benchmark summary references a missing results file: ${resultsRel}`);
  }
  const sha = crypto.createHash("sha256").update(fs.readFileSync(resultsPath)).digest("hex");
  if (sha !== summary.generated_from.results_sha256) {
    throw new Error("Benchmark summary is stale: results.json hash differs. Re-run scripts/bench/summarize.mjs.");
  }
  const v = validateFile(resultsPath);
  if (!v.ok) {
    throw new Error(`Refusing to publish benchmark results that fail validation:\n  ${v.errors.join("\n  ")}`);
  }
  for (const w of summary.workloads) {
    for (const m of w.metrics || []) {
      for (const x of [m.median, m.min, m.max, ...m.per_repetition]) {
        if (!Number.isFinite(x)) throw new Error(`Non-finite benchmark value in ${w.id}.${m.key}`);
      }
    }
  }
  const byId = Object.fromEntries(summary.workloads.map((w) => [w.id, w]));
  const metric = (id, key) => {
    const m = byId[id]?.metrics?.find((x) => x.key === key);
    if (!m) throw new Error(`Benchmark metric ${id}.${key} not found`);
    return m;
  };
  return { state: "ok", summary, byId, metric, resultsRel, warnings: v.warnings };
}
