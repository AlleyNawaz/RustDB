#!/usr/bin/env node
// Capture real browser renders of the built site and run automated layout checks.
//
// Usage:
//   node scripts/browser-qa/capture.mjs --base http://127.0.0.1:4173 --out <dir> \
//     [--routes /,/docs/] [--widths 390,1440] [--themes light,dark] [--reduced-motion]
//
// For every route x width x theme it records a full-page PNG and checks for
// whole-page horizontal overflow, console errors, CSP violations, failed requests,
// images without alt text, skipped heading levels, duplicate ids, and controls
// without an accessible name. Results are written to <out>/report.json.

import fs from "node:fs";
import path from "node:path";
import { launchBrowser } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const BASE = opt("base", "http://127.0.0.1:4173");
const OUT = path.resolve(opt("out", "qa-captures"));
const ROUTES = opt(
  "routes",
  "/,/docs/,/docs/quickstart/,/docs/getting-started/install/,/docs/sql/select/,/docs/compatibility/,/docs/operations/troubleshooting/,/benchmarks/,/roadmap/,/downloads/,/support/,/changelog/,/studio/,/playground/"
).split(",");
const WIDTHS = opt("widths", "390,1440").split(",").map(Number);
const THEMES = opt("themes", "light").split(",");
const REDUCED = flag("reduced-motion");
const VIEWPORT_ONLY = flag("viewport");

const AUDIT = `(() => {
  const doc = document.documentElement;
  const overflowX = doc.scrollWidth - doc.clientWidth;
  const offenders = [];
  if (overflowX > 1) {
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.right > doc.clientWidth + 1 && r.width > 0) {
        let p = el.parentElement, scrolls = false;
        while (p && p !== document.body) {
          const s = getComputedStyle(p);
          if (/(auto|scroll|hidden)/.test(s.overflowX)) { scrolls = true; break; }
          p = p.parentElement;
        }
        if (!scrolls) offenders.push(el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ")[0] : ""));
      }
      if (offenders.length > 8) break;
    }
  }
  const imgsNoAlt = [...document.images].filter((i) => !i.hasAttribute("alt")).map((i) => i.src);
  const levels = [...document.querySelectorAll("main h1, main h2, main h3, main h4")].map((h) => Number(h.tagName[1]));
  const skips = [];
  for (let i = 1; i < levels.length; i++) if (levels[i] - levels[i - 1] > 1) skips.push(levels[i - 1] + "->" + levels[i]);
  const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
  const dupIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  const unnamed = [...document.querySelectorAll("a[href], button, input, select, textarea")]
    .filter((el) => el.offsetParent !== null)
    .filter((el) => {
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim();
      const labelled = el.id && document.querySelector('label[for="' + el.id + '"]');
      return !name && !labelled && !el.getAttribute("aria-labelledby");
    })
    .map((el) => el.outerHTML.slice(0, 80));
  const h1 = document.querySelectorAll("h1").length;
  return {
    title: document.title,
    lang: doc.lang,
    theme: doc.dataset.theme || null,
    overflowX,
    overflowOffenders: [...new Set(offenders)],
    imgsNoAlt,
    headingSkips: skips,
    h1Count: h1,
    dupIds,
    unnamedControls: unnamed.slice(0, 5),
    height: doc.scrollHeight,
  };
})()`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const { newPage, close, browser } = await launchBrowser();
  const page = await newPage();
  const report = { base: BASE, browser, capturedAt: new Date().toISOString(), results: [] };

  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const mobile = width < 768;
        await page.viewport(width, mobile ? 844 : 900, { mobile });
        await page.media({ colorScheme: theme, reducedMotion: REDUCED ? "reduce" : "no-preference" });
        for (const route of ROUTES) {
          page.resetLogs();
          await page.goto(BASE + route);
          const audit = await page.eval(AUDIT);
          const slug = route.replace(/^\/|\/$/g, "").replace(/[/?=&]+/g, "_") || "home";
          const file = path.join(OUT, `${slug}-${width}-${theme}${VIEWPORT_ONLY ? "-fold" : ""}.png`);
          await page.screenshot(file, { fullPage: !VIEWPORT_ONLY });
          const issues = [];
          if (audit.overflowX > 1) issues.push(`horizontal overflow ${audit.overflowX}px (${audit.overflowOffenders.join(", ")})`);
          if (audit.imgsNoAlt.length) issues.push(`images without alt: ${audit.imgsNoAlt.length}`);
          if (audit.headingSkips.length) issues.push(`heading skips: ${audit.headingSkips.join(" ")}`);
          if (audit.h1Count !== 1) issues.push(`h1 count ${audit.h1Count}`);
          if (audit.dupIds.length) issues.push(`duplicate ids: ${audit.dupIds.join(", ")}`);
          if (audit.unnamedControls.length) issues.push(`unnamed controls: ${audit.unnamedControls.length}`);
          if (page.consoleErrors.length) issues.push(`console: ${page.consoleErrors.slice(0, 3).join(" | ")}`);
          if (page.failedRequests.length) issues.push(`requests: ${page.failedRequests.slice(0, 3).join(" | ")}`);
          report.results.push({
            route,
            width,
            theme,
            screenshot: path.relative(process.cwd(), file),
            ...audit,
            consoleErrors: page.consoleErrors,
            gpuWarnings: page.gpuWarnings,
            cspViolations: page.cspViolations,
            failedRequests: page.failedRequests,
            issues,
          });
          console.log(`${issues.length ? "ISSUE" : "ok   "} ${theme} ${width} ${route}${issues.length ? "  " + issues.join("; ") : ""}`);
        }
      }
    }
  } finally {
    await close();
  }

  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const failing = report.results.filter((r) => r.issues.length).length;
  console.log(`\n${report.results.length} renders, ${failing} with issues. Report: ${path.join(OUT, "report.json")}`);
  process.exitCode = failing && flag("strict") ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
