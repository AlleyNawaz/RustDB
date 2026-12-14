#!/usr/bin/env node
// Measures WCAG 2 contrast ratios for every color token pair in site/assets/site.css
// across both dark (default) and light themes. Exits non-zero if any pair fails
// its minimum requirement (4.5:1 text, 3:1 large text, boundaries, focus, and chart marks).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const css = fs.readFileSync(path.join(ROOT, "site/assets/site.css"), "utf8");

const STUDIO_CSS = fs.readFileSync(path.join(ROOT, "site/studio-web/studio.css"), "utf8");

function blockFrom(source, selector, label) {
  const idx = source.indexOf(`${selector} {`);
  if (idx < 0) throw new Error(`token block "${selector}" not found in ${label}`);
  const body = source.slice(idx, source.indexOf("}", idx));
  const tokens = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    tokens[m[1]] = m[2];
  }
  return tokens;
}

const dark = blockFrom(css, ':root,\n[data-theme="dark"]', "site/assets/site.css");
const light = { ...dark, ...blockFrom(css, '[data-theme="light"]', "site/assets/site.css") };
const studioDark = blockFrom(STUDIO_CSS, ':root,\n[data-theme="dark"]', "site/studio-web/studio.css");
const studioLight = {
  ...studioDark,
  ...blockFrom(STUDIO_CSS, '[data-theme="light"]', "site/studio-web/studio.css"),
};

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

const STUDIO_PAIRS = [
  ["ws-text", "ws-canvas", 4.5, "Studio primary text on editor canvas"],
  ["ws-text", "ws-sidebar", 4.5, "Studio primary text on explorer sidebar"],
  ["ws-text", "ws-surface", 4.5, "Studio primary text on cards/dialogs"],
  ["ws-text", "ws-elevated", 4.5, "Studio primary text on elevated controls"],
  ["ws-secondary", "ws-canvas", 4.5, "Studio secondary text on canvas"],
  ["ws-secondary", "ws-sidebar", 4.5, "Studio secondary text on sidebar"],
  ["ws-secondary", "ws-surface", 4.5, "Studio secondary text on panels"],
  ["ws-muted", "ws-canvas", 4.5, "Studio metadata on canvas"],
  ["ws-muted", "ws-sidebar", 4.5, "Studio metadata on sidebar"],
  ["ws-muted", "ws-surface", 4.5, "Studio metadata on surface"],
  ["ws-accent", "ws-canvas", 4.5, "Studio accent on canvas"],
  ["ws-accent", "ws-surface", 4.5, "Studio accent on panel"],
  ["ws-accent-ink", "ws-accent", 4.5, "Studio primary CTA text"],
  ["ws-accent-ink", "ws-accent-hover", 4.5, "Studio primary CTA text on hover"],
  ["ws-text", "ws-accent-wash", 4.5, "Studio active selection text"],
  ["ws-success", "ws-success-wash", 4.5, "Studio Ready pill"],
  ["ws-warning", "ws-warning-wash", 4.5, "Studio warning pill/banner"],
  ["ws-danger", "ws-danger-wash", 4.5, "Studio error pill/banner"],
  ["ws-signal", "ws-signal-wash", 4.5, "Studio signal/index badge"],
  ["ws-signal", "ws-canvas", 4.5, "Studio boolean cell on canvas"],
  ["hl-kw", "ws-canvas", 4.5, "SQL keyword token"],
  ["hl-type", "ws-canvas", 4.5, "SQL type token"],
  ["hl-str", "ws-canvas", 4.5, "SQL string token"],
  ["hl-num", "ws-canvas", 4.5, "SQL number token"],
  ["hl-cmt", "ws-canvas", 4.5, "SQL comment token"],
  ["hl-op", "ws-canvas", 4.5, "SQL operator token"],
  ["ws-border-strong", "ws-canvas", 3.0, "Studio input boundary on canvas"],
  ["ws-border-strong", "ws-surface", 3.0, "Studio control boundary on panel"],
  ["ws-focus", "ws-canvas", 3.0, "Studio focus ring on canvas"],
  ["ws-focus", "ws-surface", 3.0, "Studio focus ring on panel"],
];

let failed = 0;
const rows = [];
for (const [suite, pairs, darkTokens, lightTokens] of [
  ["site", PAIRS, dark, light],
  ["studio", STUDIO_PAIRS, studioDark, studioLight],
]) {
  for (const [themeName, tokens] of [
    ["dark", darkTokens],
    ["light", lightTokens],
  ]) {
    for (const [fg, bg, min, purpose] of pairs) {
      if (!tokens[fg] || !tokens[bg]) throw new Error(`missing token --${fg} or --${bg} in ${suite}/${themeName}`);
      const r = ratio(tokens[fg], tokens[bg]);
      const ok = r >= min;
      if (!ok) failed++;
      rows.push(`${ok ? "PASS" : "FAIL"}  ${suite.padEnd(6)} ${themeName.padEnd(5)}  ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${fg} on ${bg}  ${purpose}`);
    }
  }
}
console.log(rows.join("\n"));
console.log(`\n${rows.length - failed}/${rows.length} pairs meet their requirement.`);
process.exit(failed ? 1 : 0);
