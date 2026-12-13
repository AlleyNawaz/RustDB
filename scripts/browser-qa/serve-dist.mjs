#!/usr/bin/env node
// Local static server for dist/ that mirrors the parts of vercel.json that affect
// behaviour in a browser: trailing-slash redirects, clean URLs, 404.html, and the
// configured response headers (including the Content-Security-Policy).
//
// Usage: node scripts/browser-qa/serve-dist.mjs [--port 4173] [--dir dist]

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const PORT = Number(opt("port", "4173"));
const DIR = path.resolve(ROOT, opt("dir", "dist"));
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

function headerRules() {
  return (vercel.headers || []).map((rule) => ({
    re: new RegExp(`^${rule.source.replace(/\(\.\*\)/g, "(.*)")}$`),
    headers: rule.headers,
  }));
}
const RULES = headerRules();

function applyHeaders(res, urlPath) {
  for (const rule of RULES) {
    if (rule.re.test(urlPath)) {
      for (const h of rule.headers) res.setHeader(h.key, h.value);
    }
  }
}

function redirectTarget(urlPath) {
  return (vercel.redirects || []).find((rule) => rule.source === urlPath);
}

function send(res, status, file, urlPath) {
  applyHeaders(res, urlPath);
  res.statusCode = status;
  res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  let urlPath = decodeURIComponent(url.pathname);

  // Vercel canonicalizes a slashless legacy route before its configured redirect.
  if (vercel.trailingSlash && !urlPath.endsWith("/") && redirectTarget(`${urlPath}/`)) {
    res.statusCode = 308;
    res.setHeader("Location", `${url.pathname}/${url.search}`);
    return res.end();
  }

  const redirect = redirectTarget(urlPath);
  if (redirect) {
    res.statusCode = redirect.statusCode ?? (redirect.permanent ? 308 : 307);
    const target = new URL(redirect.destination, url);
    for (const [key, value] of url.searchParams) target.searchParams.append(key, value);
    res.setHeader("Location", target.origin === url.origin ? `${target.pathname}${target.search}${target.hash}` : target.href);
    return res.end();
  }

  const full = path.join(DIR, urlPath);
  if (!full.startsWith(DIR)) {
    res.statusCode = 400;
    return res.end();
  }

  if (fs.existsSync(full) && fs.statSync(full).isFile()) {
    // cleanUrls: /page.html redirects to /page/
    if (urlPath.endsWith(".html") && vercel.cleanUrls) {
      const clean = urlPath.replace(/(index)?\.html$/, "");
      res.statusCode = 308;
      res.setHeader("Location", clean.endsWith("/") ? clean : `${clean}/`);
      return res.end();
    }
    return send(res, 200, full, urlPath);
  }

  const indexFile = path.join(full, "index.html");
  if (fs.existsSync(indexFile)) {
    if (!urlPath.endsWith("/") && vercel.trailingSlash) {
      res.statusCode = 308;
      res.setHeader("Location", `${urlPath}/${url.search}`);
      return res.end();
    }
    return send(res, 200, indexFile, urlPath);
  }

  const notFound = path.join(DIR, "404.html");
  if (fs.existsSync(notFound)) return send(res, 404, notFound, urlPath);
  res.statusCode = 404;
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Serving ${path.relative(ROOT, DIR)}/ at http://127.0.0.1:${PORT}/`);
});
