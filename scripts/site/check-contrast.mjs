#!/usr/bin/env node
// Measures WCAG 2 contrast ratios for the colour token pairs the site actually uses,
// reading the values from site/assets/site.css for both themes. Exits non-zero when a
// pair falls below its requirement (4.5:1 text, 3:1 large text and UI boundaries).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const css = fs.readFileSync(path.join(ROOT, "site/assets/site.css"), "utf8");

function block(selector) {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`token block ${selector} not found`);
  const body = css.slice(start, css.indexOf("}", start));
  const tokens = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) tokens[m[1]] = m[2];
  return tokens;
}

const light = block(":root");
const dark = { ...light, ...block('[data-theme="dark"]') };

function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// [foreground, background, minimum, purpose]
const PAIRS = [
  ["text", "canvas", 4.5, "body text"],
  ["text", "surface", 4.5, "text on panels and tables"],
  ["text", "surface-sunk", 4.5, "text in output blocks and table headers"],
  ["text-2", "canvas", 4.5, "secondary text and metadata"],
  ["text-2", "surface", 4.5, "secondary text on panels"],
  ["text-2", "surface-sunk", 4.5, "secondary text on sunk surfaces"],
  ["accent", "canvas", 4.5, "links and selected nav"],
  ["accent", "surface", 4.5, "links on panels"],
  ["accent-ink", "accent", 4.5, "primary button label"],
  ["accent-ink", "accent-hover", 4.5, "primary button label on hover"],
  ["text", "accent-wash", 4.5, "selected search result"],
  ["code-keyword", "surface", 4.5, "SQL keywords"],
  ["code-string", "surface", 4.5, "string literals"],
  ["code-number", "surface", 4.5, "numbers"],
  ["code-comment", "surface", 4.5, "comments"],
  ["code-comment", "surface-sunk", 4.5, "comments in output"],
  ["st-released", "st-released-wash", 4.5, "Released label"],
  ["st-progress", "st-progress-wash", 4.5, "In progress label"],
  ["st-next", "st-next-wash", 4.5, "Next label"],
  ["st-research", "st-research-wash", 4.5, "Research label"],
  ["st-blocked", "st-blocked-wash", 4.5, "Blocked label"],
  ["border-strong", "canvas", 3, "secondary button and input boundary"],
  ["border-strong", "surface", 3, "boundary on panels"],
  ["focus", "canvas", 3, "focus ring"],
  ["focus", "surface", 3, "focus ring on panels"],
  ["chart-primary", "surface", 3, "RustDB chart bars"],
  ["chart-neutral", "surface", 3, "comparison chart bars"],
  ["chart-range", "surface", 3, "range whiskers"],
];

let failed = 0;
const rows = [];
for (const [themeName, tokens] of [
  ["light", light],
  ["dark", dark],
]) {
  for (const [fg, bg, min, purpose] of PAIRS) {
    if (!tokens[fg] || !tokens[bg]) throw new Error(`missing token ${fg} or ${bg} in ${themeName}`);
    const r = ratio(tokens[fg], tokens[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    rows.push(`${ok ? "PASS" : "FAIL"}  ${themeName.padEnd(5)}  ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${fg} on ${bg}  ${purpose}`);
  }
}
console.log(rows.join("\n"));
console.log(`\n${rows.length - failed}/${rows.length} pairs meet their requirement.`);
process.exit(failed ? 1 : 0);
