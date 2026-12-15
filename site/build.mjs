#!/usr/bin/env node
// Static site builder & verifier for RustDB Developer Preview.
// Assembles editorial pages, searchable documentation portal, benchmark artifacts, and
// the compiled WebAssembly Playground into dist/.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { validateManifest } from "../scripts/release/release-manifest.mjs";
import { DOC_GROUPS, DOC_PAGES } from "./docs-data.mjs";
import { stripHtml } from "./lib/html.mjs";
import { ORIGIN } from "./lib/layout.mjs";
import { renderDocPage, renderDocsIndex } from "./pages/docs.mjs";
import { renderHome } from "./pages/home.mjs";
import { renderRoadmap } from "./pages/roadmap.mjs";
import { renderBenchmarks } from "./pages/benchmarks.mjs";
import { renderDownloads } from "./pages/downloads.mjs";
import { renderChangelog } from "./pages/changelog.mjs";
import { renderStudio } from "./pages/studio.mjs";
import { renderSupport } from "./pages/support.mjs";
import { loadBenchmarks } from "./lib/bench.mjs";
import { loadRoadmap } from "./lib/roadmap.mjs";
import { renderNotFound } from "./pages/not-found.mjs";
import { renderWebStudioPage } from "./studio-web/page.mjs";
import { ROUTES } from "./lib/routes.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeOut(relPath, content) {
  const full = path.join(DIST, relPath);
  ensureDir(path.dirname(full));
  fs.writeFileSync(full, content, "utf8");
}

function copyFileSafe(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), "utf8"));
}

function copyDir(src, dest) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else copyFileSafe(from, to);
  }
}

function sha256Hex(bufferOrString) {
  return crypto.createHash("sha256").update(bufferOrString).digest("hex");
}

function shortHash(bufferOrString) {
  return sha256Hex(bufferOrString).slice(0, 10);
}

/** Facts about this build, derived from the repository rather than typed by hand. */
function siteFacts() {
  const cargo = fs.readFileSync(path.join(ROOT, "Cargo.toml"), "utf8");
  const ws = cargo.split("[workspace.package]")[1] || "";
  const engineVersion = (ws.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
  if (!engineVersion) throw new Error("Could not read [workspace.package] version from Cargo.toml");
  const types = fs.readFileSync(path.join(ROOT, "crates/engine/src/codec.rs"), "utf8");
  const formatVersion = (types.match(/pub const SNAPSHOT_VERSION:\s*u16\s*=\s*(\d+)/) || [])[1];
  if (!formatVersion) throw new Error("Could not read SNAPSHOT_VERSION from crates/engine/src/codec.rs");
  let commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "";
  if (!commit) {
    try {
      commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    } catch {
      commit = "unknown";
    }
  }
  return {
    engineVersion,
    formatVersion: Number(formatVersion),
    formatLabel: `RUSTDB01 v${formatVersion}`,
    commit,
    commitShort: commit.slice(0, 7),
  };
}

function main() {
  const wasmBinaryPath = path.join(ROOT, "web/wasm/rustdb_wasm_bg.wasm");
  const wasmJsPath = path.join(ROOT, "web/wasm/rustdb_wasm.js");
  if (!fs.existsSync(wasmBinaryPath) || !fs.existsSync(wasmJsPath)) {
    throw new Error(
      "Missing compiled WebAssembly bundle in web/wasm/. Run ./scripts/build-web.sh first."
    );
  }

  const wasmBuffer = fs.readFileSync(wasmBinaryPath);
  if (
    wasmBuffer.length < 8 ||
    wasmBuffer[0] !== 0x00 ||
    wasmBuffer[1] !== 0x61 ||
    wasmBuffer[2] !== 0x73 ||
    wasmBuffer[3] !== 0x6d
  ) {
    throw new Error(
      `Invalid WebAssembly binary at ${wasmBinaryPath}: missing 00 61 73 6d Wasm magic header.`
    );
  }
  const wasmBytes = wasmBuffer.length;
  const wasmSha256 = sha256Hex(wasmBuffer);
  const wasmSizeKb = `${Math.round(wasmBytes / 1024)} KB`;

  const legacyManifest = readJson("benchmarks/results/latest/manifest.json");
  if (!readJson("benchmarks/results/latest/correctness.json").all_passed) {
    throw new Error("Refusing to publish legacy benchmark results that failed correctness checks.");
  }
  const releaseManifest = readJson("site/data/release-manifest.json");
  const manifestCheck = validateManifest(releaseManifest);
  if (!manifestCheck.ok) throw new Error(`Invalid release manifest:\n${manifestCheck.errors.join("\n")}`);

  const releases = [...releaseManifest.releases].sort((a, b) => b.date.localeCompare(a.date));
  const site = siteFacts();
  site.engineReleased = releases.some((release) => release.version === site.engineVersion);
  const bench = loadBenchmarks();
  const roadmap = loadRoadmap();
  const ctx = { wasmSizeKb, site, bench, roadmap, releases };

  fs.rmSync(DIST, { recursive: true, force: true });
  ensureDir(DIST);

  // 1. Copy static site assets (including fonts and their licenses)
  copyDir(path.join(ROOT, "site/assets"), path.join(DIST, "assets"));
  buildSync({
    entryPoints: [path.join(ROOT, "site/graphics/data-core-scene.mjs")],
    outfile: path.join(DIST, "assets/data-core-scene.js"),
    bundle: true,
    format: "esm",
    minify: true,
    legalComments: "eof",
  });
  buildSync({
    entryPoints: [path.join(ROOT, "site/scripts/support-client.mjs")],
    outfile: path.join(DIST, "assets/support.js"),
    bundle: true,
    format: "iife",
    minify: true,
    legalComments: "eof",
  });
  copyFileSafe(path.join(ROOT, "node_modules/three/LICENSE"), path.join(DIST, "assets/licenses/LICENSE-Three.js.txt"));

  // 2. Copy verified screenshots
  const screenshotNames = [
    "workbench_sql_dark.png",
    "workbench_sql_light.png",
    "workbench_wasm_playground.png",
  ];
  for (const name of screenshotNames) {
    const src = path.join(ROOT, "site/screenshots", name);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required verified screenshot: ${src}`);
    }
    copyFileSafe(src, path.join(DIST, "assets/screenshots", name));
  }

  // 3. Copy validated benchmark v1 artifacts (+ preserved legacy run clearly separated)
  if (bench.state === "ok") {
    copyFileSafe(
      path.join(ROOT, "benchmarks/results/summary.json"),
      path.join(DIST, "benchmarks/raw/summary.json")
    );
    copyFileSafe(
      path.join(ROOT, bench.resultsRel),
      path.join(DIST, "benchmarks/raw/results.json")
    );
  }
  const wasmBenchPath = path.join(ROOT, "benchmarks/results/wasm-latest.json");
  const wasmBench = fs.existsSync(wasmBenchPath) ? readJson("benchmarks/results/wasm-latest.json") : null;
  if (wasmBench) {
    copyFileSafe(wasmBenchPath, path.join(DIST, "benchmarks/raw/wasm-latest.json"));
  }
  for (const file of ["manifest.json", "metrics.json", "correctness.json"]) {
    const legacySrc = path.join(ROOT, "benchmarks/results/latest", file);
    if (fs.existsSync(legacySrc)) {
      copyFileSafe(legacySrc, path.join(DIST, "benchmarks/raw/legacy", file));
    }
  }

  // 4. Render primary editorial pages
  writeOut("index.html", renderHome(ctx));
  writeOut("benchmarks/index.html", renderBenchmarks({ bench, site, legacyManifest, wasmBench }));
  writeOut("downloads/index.html", renderDownloads(ctx));
  writeOut("release-manifest.json", `${JSON.stringify(releaseManifest, null, 2)}\n`);
  writeOut("studio/index.html", renderStudio(ctx));
  writeOut("support/index.html", renderSupport({ site, includeClientScript: true }));
  writeOut("roadmap/index.html", renderRoadmap(ctx));
  writeOut("changelog/index.html", renderChangelog({ site, changelog: fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8") }));
  writeOut("404.html", renderNotFound({ site }));

  // 5. Render all documentation portal pages in canonical sidebar order
  const pageMap = new Map(DOC_PAGES.map((p) => [p.slug, p]));
  const orderedSlugs = DOC_GROUPS.flatMap((g) => g.slugs);
  const orderedPages = orderedSlugs.map((slug) => {
    const p = pageMap.get(slug);
    if (!p) throw new Error(`DOC_GROUPS references missing page slug: ${slug}`);
    return p;
  });
  if (orderedPages.length !== DOC_PAGES.length) {
    throw new Error("DOC_GROUPS slug count does not match DOC_PAGES count.");
  }

  const searchIndex = [];
  for (let i = 0; i < orderedPages.length; i++) {
    const page = orderedPages[i];
    const prev = i > 0 ? orderedPages[i - 1] : null;
    const next = i + 1 < orderedPages.length ? orderedPages[i + 1] : null;
    const renderedBody = page.body.replaceAll("{{WASM_SIZE_KB}}", wasmSizeKb);
    writeOut(
      `docs/${page.slug}/index.html`,
      renderDocPage({ page, body: renderedBody, prev, next, groups: DOC_GROUPS, pageMap, site })
    );

    const headings = [];
    const h2Re = /<h2[^>]*>([\s\S]*?)<\/h2>/gi;
    let m;
    while ((m = h2Re.exec(renderedBody)) !== null) {
      headings.push(stripHtml(m[1]));
    }
    searchIndex.push({
      title: page.title,
      section: page.section,
      description: page.description,
      url: `/docs/${page.slug}/`,
      headings,
      body: stripHtml(renderedBody).slice(0, 3200),
    });
  }

  writeOut(
    "docs/index.html",
    renderDocsIndex({ groups: DOC_GROUPS, pageMap, site, intro: docsIntro(releases.length > 0) })
  );

  // Add top-level product pages to docs search so users searching for benchmarks/downloads/playground find them
  searchIndex.push(
    {
      title: "Browser Playground (WebAssembly)",
      section: "Product",
      description: `Interactive SQL workbench powered by compiled pure-Rust rustdb-engine (${wasmSizeKb}) + IndexedDB.`,
      url: "/playground/",
      headings: ["SQL Workbench", "University Records", "Live Engine Inspector"],
      body: "Try SQL in your browser with EXPLAIN, PrimaryKeyIndexScan, ORDER BY, LIMIT, compound WHERE, and .rdb backup/import.",
    },
    {
      title: "Benchmarks & Raw JSON Results",
      section: "Product",
      description: "Reproducible benchmark measurements, hardware, and whole-snapshot write costs.",
      url: "/benchmarks/",
      headings: ["Throughput Overview", "Full Workload Metrics", "Hardware Manifest", "Reproduce Locally"],
      body: "PrimaryKeyIndexScan SeqScan ORDER BY LIMIT MemoryStore NativeFileStore reopen benchmark harness.",
    },
    {
      title: "Downloads & Source Build",
      section: "Product",
      description: "Check macOS installer availability, build the CLI and Studio server, or package a local archive.",
      url: "/downloads/",
      headings: ["macOS installer", "Build from source", "Build a local archive"],
      body: "DMG SHA-256 notarization cargo build release workspace locked macOS arm64 x86_64 Linux Ubuntu package-release.sh.",
    },
    {
      title: "Roadmap",
      section: "Project",
      description: "Engineering milestones with status, dependencies, and implementation evidence.",
      url: "/roadmap/",
      headings: ["Now", "Next", "Later"],
      body: "WAL write-ahead logging foreign keys transactions JOIN aggregates B+ tree.",
    },
    {
      title: "Support RustDB",
      section: "Project",
      description: "Support independent development of RustDB with direct multi-network USDT contributions.",
      url: "/support/",
      headings: ["Three steps to send USDT", "Initial fundraising goal: 150 USDT", "Honest tracking and direct-transfer security"],
      body: "Support RustDB USDT Tether BNB Smart Chain BEP20 Plasma XPL TRON TRC20 Solana SPL Optimism OP Apple Developer Program macOS notarization QR code.",
    },
    {
      title: "Changelog",
      section: "Project",
      description: "Development milestones and changes in RustDB, with source commits.",
      url: "/changelog/",
      headings: ["Unreleased", "v0.2.0-dev", "v0.1.0"],
      body: "Developer preview release notes commits EXPLAIN doctor primary key index.",
    }
  );

  writeOut("search-index.json", JSON.stringify(searchIndex));

  // 6. Assemble /playground/ as the dedicated browser-first RustDB Web Studio IDE
  // Keep stable /playground/wasm/* paths for the homepage lazy SQL lab while serving
  // content-hashed immutable assets + build manifest for the dedicated Web Studio Worker.
  copyFileSafe(wasmJsPath, path.join(DIST, "playground/wasm/rustdb_wasm.js"));
  copyFileSafe(wasmBinaryPath, path.join(DIST, "playground/wasm/rustdb_wasm_bg.wasm"));

  const wasmJsBuffer = fs.readFileSync(wasmJsPath);
  const wasmHash = wasmSha256.slice(0, 10);
  const glueHash = shortHash(wasmJsBuffer);
  const wasmAssetFile = `rustdb_wasm_bg.${wasmHash}.wasm`;
  const glueAssetFile = `rustdb_wasm.${glueHash}.js`;
  copyFileSafe(wasmBinaryPath, path.join(DIST, "playground/assets", wasmAssetFile));
  copyFileSafe(wasmJsPath, path.join(DIST, "playground/assets", glueAssetFile));

  const studioCssBuf = fs.readFileSync(path.join(ROOT, "site/studio-web/studio.css"));
  const cssHash = shortHash(studioCssBuf);
  const studioCssFile = `studio.${cssHash}.css`;
  copyFileSafe(
    path.join(ROOT, "site/studio-web/studio.css"),
    path.join(DIST, "playground/assets", studioCssFile)
  );

  const workerBuild = buildSync({
    entryPoints: [path.join(ROOT, "site/studio-web/worker.mjs")],
    bundle: true,
    format: "esm",
    minify: true,
    write: false,
    legalComments: "eof",
  });
  const workerCode = workerBuild.outputFiles[0].contents;
  const workerHash = shortHash(workerCode);
  const workerAssetFile = `worker.${workerHash}.js`;
  writeOut(`playground/assets/${workerAssetFile}`, Buffer.from(workerCode));

  const appBuild = buildSync({
    entryPoints: [path.join(ROOT, "site/studio-web/app.mjs")],
    bundle: true,
    format: "esm",
    minify: true,
    write: false,
    legalComments: "eof",
  });
  const appCode = appBuild.outputFiles[0].contents;
  const appHash = shortHash(appCode);
  const appAssetFile = `studio.${appHash}.js`;
  writeOut(`playground/assets/${appAssetFile}`, Buffer.from(appCode));

  const studioManifest = {
    buildId: `${site.commitShort}-${appHash.slice(0, 6)}-${wasmHash.slice(0, 6)}`,
    engineVersion: site.engineVersion,
    commit: site.commit,
    shortCommit: site.commitShort,
    protocolVersion: 2,
    formatMagic: "RUSTDB01",
    formatVersion: site.formatVersion,
    wasmUrl: `/playground/assets/${wasmAssetFile}`,
    glueUrl: `/playground/assets/${glueAssetFile}`,
    workerUrl: `/playground/assets/${workerAssetFile}`,
    appUrl: `/playground/assets/${appAssetFile}`,
    cssUrl: `/playground/assets/${studioCssFile}`,
    appHash,
    workerHash,
    cssHash,
    wasmHash,
    wasmBytes,
    wasmSha256,
  };
  writeOut("playground/manifest.json", `${JSON.stringify(studioManifest, null, 2)}\n`);

  const playgroundHtml = renderWebStudioPage({
    manifest: studioManifest,
    cssUrl: studioManifest.cssUrl,
    appUrl: studioManifest.appUrl,
    workerUrl: studioManifest.workerUrl,
    manifestUrl: "/playground/manifest.json",
  });
  writeOut("playground/index.html", playgroundHtml);

  // 7. Sitemap & robots.txt
  const canonicalUrls = [
    "/",
    "/docs/",
    "/playground/",
    "/benchmarks/",
    "/downloads/",
    "/studio/",
    "/support/",
    "/roadmap/",
    "/changelog/",
    ...orderedPages.map((p) => `/docs/${p.slug}/`),
  ];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${canonicalUrls.map((u) => `  <url><loc>${ORIGIN}${u}</loc></url>`).join("\n")}
</urlset>
`;
  writeOut("sitemap.xml", sitemapXml);
  writeOut("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);

  // 8. Build-time Automated Integrity, Link, CSP, Em-Dash & Privacy Audits
  verifyDist(DIST);

  console.log(
    `Built RustDB site + ${orderedPages.length}-page docs portal + /playground/ (${wasmSizeKb} WASM) into dist/.`
  );
}

function docsIntro(hasDownloads) {
  return `<ol class="task-list" aria-label="Start with a task">
  <li><a href="/playground/">Run SQL in your browser</a><span>Zero install: create local databases, run SQL, inspect visual EXPLAIN plans, and export portable .rdb backups in WebAssembly.</span></li>
  <li><a href="${ROUTES.quickstart}">Quickstart (Browser &amp; CLI)</a><span>Run your first query in the browser or create a native .rdb file and verify persistence across restarts.</span></li>
  <li><a href="${ROUTES.install}">Install native RustDB</a><span>${hasDownloads ? "Download the macOS installer or build the CLI and Studio server from source." : "Build the CLI and Studio server from source."}</span></li>
  <li><a href="${ROUTES.compatibility}">Read supported SQL &amp; limits</a><span>Exact DDL, JOIN, aggregate, transaction, index, KV, and storage capabilities verified at this commit.</span></li>
</ol>`;
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function verifyDist(distDir) {
  const files = walkFiles(distDir);
  const htmlFiles = files.filter((f) => f.endsWith(".html"));
  const textFiles = files.filter(
    (f) => f.endsWith(".html") || f.endsWith(".json") || f.endsWith(".css") || f.endsWith(".js")
  );

  // Privacy & forbidden file check
  const forbiddenNames = /\.(rdb|env|pdf|zip|rs)$/i;
  const privatePattern =
    /CMS\s*ID|DBMS Project Proposal|@nust\.edu\.pk|RustDB_Master_Prompt|RustDB_Enterprise/i;

  for (const f of files) {
    if (forbiddenNames.test(f)) {
      throw new Error(`Disallowed artifact file in dist/: ${path.relative(distDir, f)}`);
    }
  }

  for (const f of textFiles) {
    // Skip generated wasm-bindgen glue from em-dash/style checks
    if (/rustdb_wasm(\.[a-f0-9]+)?\.js$/.test(f)) continue;
    const text = fs.readFileSync(f, "utf8");
    const rel = path.relative(distDir, f);
    if (privatePattern.test(text)) {
      throw new Error(`Private or academic identifier leaked into dist/${rel}`);
    }
    if (text.includes("\u2014")) {
      throw new Error(`Forbidden em dash found in dist/${rel}`);
    }
  }

  // Strict CSP & internal link/asset verification for all HTML files
  const attrRe = /\s(?:href|src)="([^"]+)"/g;
  const inlineStyleRe = /\sstyle="/i;
  const inlineScriptRe = /<script(?![^>]*\bsrc=)[^>]*>/i;

  for (const htmlFile of htmlFiles) {
    const html = fs.readFileSync(htmlFile, "utf8");
    const rel = path.relative(distDir, htmlFile);

    if (inlineStyleRe.test(html)) {
      throw new Error(`Inline style attribute violates strict CSP in dist/${rel}`);
    }
    if (inlineScriptRe.test(html)) {
      throw new Error(`Inline <script> tag violates strict CSP in dist/${rel}`);
    }

    let m;
    while ((m = attrRe.exec(html)) !== null) {
      const target = m[1];
      if (
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("#") ||
        target.startsWith("mailto:")
      ) {
        continue;
      }
      const clean = target.split("#")[0].split("?")[0];
      if (!clean) continue;

      let resolved;
      if (clean.startsWith("/")) {
        resolved = path.join(distDir, clean.slice(1));
      } else {
        resolved = path.resolve(path.dirname(htmlFile), clean);
      }

      const exists =
        (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) ||
        fs.existsSync(path.join(resolved, "index.html"));
      if (!exists) {
        throw new Error(`Broken internal link/asset "${target}" referenced in dist/${rel}`);
      }
    }
  }
}

main();
