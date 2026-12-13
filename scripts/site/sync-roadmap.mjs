#!/usr/bin/env node
// Synchronize repository ROADMAP.md from site/data/roadmap.json.
// Usage:
//   node scripts/site/sync-roadmap.mjs --write   update ROADMAP.md from site/data/roadmap.json
//   node scripts/site/sync-roadmap.mjs --check   fail if ROADMAP.md is out of date or roadmap.json is invalid

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadRoadmap, renderRoadmapMarkdown } from "../../site/lib/roadmap.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "ROADMAP.md");
const mode = process.argv.includes("--write") ? "write" : "check";

const { data } = loadRoadmap();
const expected = renderRoadmapMarkdown(data);

if (mode === "write") {
  fs.writeFileSync(OUT, expected, "utf8");
  console.log(`Wrote ${path.relative(ROOT, OUT)} from site/data/roadmap.json (${data.items.length} items).`);
  process.exit(0);
}

const actual = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
if (actual !== expected) {
  console.error("ROADMAP.md is out of sync with site/data/roadmap.json. Run: node scripts/site/sync-roadmap.mjs --write");
  process.exit(1);
}
console.log(`ROADMAP.md matches site/data/roadmap.json (${data.items.length} validated items).`);
