// Data Foundry page shell: head, architectural sticky header, mobile menu, search dialog, asymmetric footer.

import { escapeHtml } from "./html.mjs";
import { ROUTES } from "./routes.mjs";

export const REPO_URL = "https://github.com/AlleyNawaz/RustDB";
export const ORIGIN = "https://rustdb.vercel.app";

const NAV = [
  { id: "docs", label: "Docs", href: "/docs/" },
  { id: "playground", label: "Playground", href: "/playground/" },
  { id: "benchmarks", label: "Benchmarks", href: "/benchmarks/" },
  { id: "roadmap", label: "Roadmap", href: "/roadmap/" },
  { id: "support", label: "Support", href: "/support/" },
];

const ICONS = {
  search: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12.6 12.6 17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  theme: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="6.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 3.2a6.8 6.8 0 0 1 0 13.6Z" fill="currentColor"/></svg>`,
  menu: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
};

/** Original three-layer record/page foundry mark, distinct at 16px, theme-aware. */
export function brandMark() {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <rect x="2" y="2" width="28" height="28" rx="6" class="bm-frame"/>
  <path d="M7.5 9.5h17l-2.2 3.5H7.5z" class="bm-top"/>
  <path d="M7.5 14.8h12.2l-1.9 3.3H7.5z" class="bm-copper"/>
  <rect x="21.4" y="14.8" width="3.1" height="3.3" rx="0.7" class="bm-signal"/>
  <path d="M7.5 20h17v3.4h-17z" class="bm-base"/>
</svg>`;
}

function navLinks(activeNav) {
  return NAV.map(
    (item) =>
      `<a href="${item.href}"${activeNav === item.id ? ' aria-current="page"' : ""}>${item.label}</a>`
  ).join("");
}

/**
 * @param {object} o
 * @param {string} o.title         page title without the site suffix
 * @param {string} o.description   meta description
 * @param {string} o.path          canonical path, e.g. "/docs/"
 * @param {string} [o.activeNav]   nav id to mark as current
 * @param {string} o.content       main HTML
 * @param {object} o.site          build facts
 * @param {string[]} [o.scripts]   extra deferred page scripts
 * @param {boolean} [o.noindex]
 * @param {string} [o.bodyClass]
 */
export function renderLayout({
  title,
  exactTitle = false,
  description,
  path,
  activeNav = "",
  content,
  site,
  scripts = [],
  noindex = false,
  bodyClass = "",
}) {
  const fullTitle = exactTitle
    ? title
    : title
      ? `${title} | RustDB`
      : "RustDB: a single-file SQL database built in Rust";
  const canonical = `${ORIGIN}${path}`;
  const mobileLinks = [
    ...NAV,
    { id: "downloads", label: "Downloads & Install", href: "/downloads/" },
    { id: "studio", label: "Local Studio", href: "/studio/" },
    { id: "changelog", label: "Changelog", href: "/changelog/" },
  ]
    .map(
      (item) =>
        `<a href="${item.href}"${activeNav === item.id ? ' aria-current="page"' : ""}>${item.label}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${canonical}">
  ${noindex ? '<meta name="robots" content="noindex">' : ""}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="RustDB">
  <meta property="og:title" content="${escapeHtml(fullTitle)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${ORIGIN}/assets/screenshots/workbench_sql_dark.png">
  <meta property="og:image:alt" content="RustDB Studio executing SQL and inspecting the RUSTDB01 database file">
  <meta name="color-scheme" content="dark light">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="/assets/site.css">
  <script src="/assets/site.js" defer></script>
${scripts.map((s) => `  <script src="${s}" defer></script>`).join("\n")}
</head>
<body${bodyClass ? ` class="${escapeHtml(bodyClass)}"` : ""}>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header" data-site-header>
    <div class="container header-inner">
      <a class="wordmark" href="/" aria-label="RustDB home">${brandMark()}<span class="wordmark-text">RustDB</span></a>
      <nav class="primary-nav" aria-label="Primary">
        ${navLinks(activeNav)}
      </nav>
      <div class="header-actions">
        <button type="button" class="ctl ctl-search" data-search-open aria-haspopup="dialog" aria-controls="search-dialog">
          ${ICONS.search}<span class="hide-narrow">Search</span><kbd class="hide-narrow" aria-hidden="true">/</kbd><span class="sr-only">documentation</span>
        </button>
        <button type="button" class="ctl ctl-theme" data-theme-toggle aria-pressed="true">
          ${ICONS.theme}<span class="hide-narrow" data-theme-label>Theme</span><span class="sr-only">Toggle color theme</span>
        </button>
        <a class="btn btn-primary btn-sm hide-narrow" href="/downloads/"${activeNav === "downloads" ? ' aria-current="page"' : ""}>Install</a>
        <button type="button" class="ctl menu-btn" data-menu-toggle aria-expanded="false" aria-controls="mobile-menu">
          ${ICONS.menu}<span>Menu</span>
        </button>
      </div>
    </div>
    <div class="mobile-menu" id="mobile-menu" hidden>
      <nav aria-label="Mobile">
        ${mobileLinks}
        <a href="${REPO_URL}">GitHub repository</a>
      </nav>
    </div>
  </header>

  <main id="main" tabindex="-1">
${content}
  </main>

  <footer class="site-footer">
    <div class="container">
      <div class="footer-shell">
        <div class="footer-brand">
          <a class="wordmark" href="/">${brandMark()}<span class="wordmark-text">RustDB</span></a>
          <p class="footer-desc">Original single-file relational SQL database written in Rust. Built for systems study and local experiments, not production workloads.</p>
          <dl class="footer-specs mono">
            <div><dt>Engine</dt><dd>${escapeHtml(site.engineVersion)}${site.engineReleased ? "" : " preview"}</dd></div>
            <div><dt>Format</dt><dd>${escapeHtml(site.formatLabel)}</dd></div>
            <div><dt>License</dt><dd>MIT</dd></div>
            <div><dt>Build</dt><dd><a href="${REPO_URL}/commit/${escapeHtml(site.commit)}">${escapeHtml(site.commitShort)}</a></dd></div>
          </dl>
        </div>
        <div class="footer-columns">
          <div>
            <h2>Start</h2>
            <ul>
              <li><a href="/downloads/">Downloads &amp; macOS App</a></li>
              <li><a href="${ROUTES.install}">Installation guide</a></li>
              <li><a href="${ROUTES.quickstart}">First query quickstart</a></li>
              <li><a href="/playground/">Browser playground</a></li>
              <li><a href="/studio/">Local Studio</a></li>
            </ul>
          </div>
          <div>
            <h2>Documentation</h2>
            <ul>
              <li><a href="/docs/">Documentation portal</a></li>
              <li><a href="${ROUTES.compatibility}">Supported SQL &amp; limits</a></li>
              <li><a href="${ROUTES.fileFormat}">RUSTDB01 file format</a></li>
              <li><a href="${ROUTES.cli}">CLI reference</a></li>
              <li><a href="${ROUTES.troubleshooting}">Troubleshooting</a></li>
            </ul>
          </div>
          <div>
            <h2>Engineering</h2>
            <ul>
              <li><a href="/benchmarks/">Performance lab</a></li>
              <li><a href="/roadmap/">Roadmap</a></li>
              <li><a href="/changelog/">Changelog</a></li>
              <li><a href="/support/">Support RustDB</a></li>
              <li><a href="${REPO_URL}/blob/main/SECURITY.md">Security policy</a></li>
              <li><a href="${REPO_URL}">GitHub repository</a></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </footer>

  <dialog class="search-dialog" id="search-dialog" aria-label="Search documentation">
    <form class="search-form" method="dialog" role="search">
      <label class="sr-only" for="search-input">Search documentation</label>
      <input id="search-input" type="search" autocomplete="off" spellcheck="false" placeholder="Search docs, SQL statements, CLI, error codes..." role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list">
      <button type="submit" class="ctl" value="close">Esc<span class="sr-only"> Close search</span></button>
    </form>
    <p class="search-status" id="search-status" role="status">Type at least two characters. Use arrow keys to choose and Enter to open.</p>
    <ul class="search-results" id="search-results" role="listbox" aria-label="Search results"></ul>
    <p class="search-fallback">Prefer browsing? <a href="/docs/">Open full documentation index</a>.</p>
  </dialog>
</body>
</html>
`;
}
