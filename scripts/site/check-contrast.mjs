#!/usr/bin/env node
// Measures WCAG 2 contrast ratios for every color token pair in site/assets/site.css
// across both dark (default) and light themes. Exits non-zero if any pair fails
// its minimum requirement (4.5:1 text, 3:1 large text, boundaries, focus, and chart marks).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const css = fs.readFileSync(path.join(ROOT, "site/assets/site.css"), "utf8");

function block(selector) {
  const idx = css.indexOf(`${selector} {`);
  if (idx < 0) throw new Error(`token block "${selector}" not found in site/assets/site.css`);
  const body = css.slice(idx, css.indexOf("}", idx));
  const tokens = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    tokens[m[1]] = m[2];
  }
  return tokens;
}

const dark = block(':root,\n[data-theme="dark"]');
const light = { ...dark, ...block('[data-theme="light"]') };

function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const PAIRS = [
  ["ink", "bg", 4.5, "primary text on page background"],
  ["ink", "surface", 4.5, "primary text on panels and tables"],
  ["ink", "surface-2", 4.5, "primary text on secondary surfaces"],
  ["muted", "bg", 4.5, "secondary copy on page background"],
  ["muted", "surface", 4.5, "secondary copy on panels"],
  ["muted", "surface-2", 4.5, "secondary copy on elevated surfaces"],
  ["subtle", "bg", 4.5, "metadata on page background"],
  ["subtle", "surface", 4.5, "metadata on panels"],
  ["subtle", "surface-2", 4.5, "metadata on secondary surfaces"],
  ["accent", "bg", 4.5, "links and copper accents on page"],
  ["accent", "surface", 4.5, "links on panels"],
  ["accent-ink", "accent", 4.5, "primary CTA button label"],
  ["accent-ink", "accent-hover", 4.5, "primary CTA button label on hover"],
  ["ink", "accent-wash", 4.5, "selected item or search match"],
  ["signal", "bg", 4.5, "cyan telemetry label on page"],
  ["signal", "surface", 4.5, "cyan telemetry label on panel"],
  ["signal", "surface-2", 4.5, "cyan step badge on secondary surface"],
  ["st-released", "bg", 4.5, "confirmation text on page background"],
  ["st-blocked", "bg", 4.5, "error feedback text on page background"],
  ["st-blocked", "surface", 4.5, "field validation error on panel"],
  ["code-keyword", "surface", 4.5, "SQL keywords"],
  ["code-string", "surface", 4.5, "string literals"],
  ["code-number", "surface", 4.5, "numbers"],
  ["code-comment", "surface", 4.5, "comments in code"],
  ["code-comment", "surface-2", 4.5, "comments in output"],
  ["st-released", "st-released-wash", 4.5, "Released / supported badge"],
  ["st-progress", "st-progress-wash", 4.5, "In progress badge"],
  ["st-next", "st-next-wash", 4.5, "Next / preview badge"],
  ["st-research", "st-research-wash", 4.5, "Research badge"],
  ["st-blocked", "st-blocked-wash", 4.5, "Blocked / unsupported badge"],
  ["line-strong", "bg", 3.0, "control and input boundary on page"],
  ["line-strong", "surface", 3.0, "control boundary on panels"],
  ["focus", "bg", 3.0, "focus ring on page"],
  ["focus", "surface", 3.0, "focus ring on panels"],
  ["chart-primary", "surface", 3.0, "RustDB primary chart bar"],
  ["chart-secondary", "surface", 3.0, "RustDB secondary chart bar"],
  ["chart-neutral", "surface", 3.0, "comparison / scan bar"],
  ["chart-range", "surface", 3.0, "range whisker & median mark"],
];

let failed = 0;
const rows = [];
for (const [themeName, tokens] of [
  ["dark", dark],
  ["light", light],
]) {
  for (const [fg, bg, min, purpose] of PAIRS) {
    if (!tokens[fg] || !tokens[bg]) throw new Error(`missing token --${fg} or --${bg} in ${themeName}`);
    const r = ratio(tokens[fg], tokens[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    rows.push(`${ok ? "PASS" : "FAIL"}  ${themeName.padEnd(5)}  ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${fg} on ${bg}  ${purpose}`);
  }
}
console.log(rows.join("\n"));
console.log(`\n${rows.length - failed}/${rows.length} pairs meet their requirement.`);
process.exit(failed ? 1 : 0);
