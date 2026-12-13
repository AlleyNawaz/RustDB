// Page shell: head, header, mobile menu, search dialog, and footer.

import { escapeHtml } from "./html.mjs";
import { ROUTES } from "./routes.mjs";

export const REPO_URL = "https://github.com/AlleyNawaz/RustDB";
export const ORIGIN = "https://rustdb.vercel.app";

const NAV = [
  { id: "docs", label: "Docs", href: "/docs/" },
  { id: "benchmarks", label: "Benchmarks", href: "/benchmarks/" },
  { id: "roadmap", label: "Roadmap", href: "/roadmap/" },
];

const ICONS = {
  search: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12.6 12.6 17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  theme: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 3a7 7 0 0 1 0 14Z" fill="currentColor"/></svg>`,
  menu: `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
};

export function brandMark() {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <rect x="2" y="2" width="28" height="28" rx="6" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <rect x="7" y="8" width="18" height="4" rx="1.2" fill="var(--accent)"/>
  <rect x="7" y="14.5" width="12" height="3.5" rx="1" fill="currentColor" opacity="0.85"/>
  <rect x="7" y="20.5" width="18" height="3.5" rx="1" fill="currentColor" opacity="0.5"/>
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
 */
export function renderLayout({ title, description, path, activeNav = "", content, site, scripts = [], noindex = false }) {
  const fullTitle = title ? `${title} | RustDB` : "RustDB: a small relational database engine written in Rust";
  const canonical = `${ORIGIN}${path}`;
  const mobileLinks = [
    ...NAV,
    { id: "downloads", label: "Downloads", href: "/downloads/" },
    { id: "playground", label: "Browser playground", href: "/playground/" },
    { id: "changelog", label: "Changelog", href: "/changelog/" },
  ]
    .map(
      (item) =>
        `<a href="${item.href}"${activeNav === item.id ? ' aria-current="page"' : ""}>${item.label}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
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
  <meta property="og:image" content="${ORIGIN}/assets/screenshots/workbench_sql_light.png">
  <meta property="og:image:alt" content="RustDB Studio running a SQL query against a local database file">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="/assets/site.css">
  <script src="/assets/site.js" defer></script>
${scripts.map((s) => `  <script src="${s}" defer></script>`).join("\n")}
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="container header-inner">
      <a class="wordmark" href="/">${brandMark()}<span>RustDB</span></a>
      <nav class="primary-nav" aria-label="Primary">
        ${navLinks(activeNav)}
        <a href="${REPO_URL}">GitHub</a>
      </nav>
      <div class="header-actions">
        <button type="button" class="ctl" data-search-open aria-haspopup="dialog" aria-controls="search-dialog">
          ${ICONS.search}<span class="hide-narrow">Search</span><kbd class="hide-narrow" aria-hidden="true">/</kbd><span class="sr-only">documentation</span>
        </button>
        <button type="button" class="ctl" data-theme-toggle aria-pressed="false">
          ${ICONS.theme}<span class="sr-only">Dark theme</span>
        </button>
        <a class="btn btn-primary btn-sm hide-narrow" href="/downloads/"${activeNav === "downloads" ? ' aria-current="page"' : ""}>Downloads</a>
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
      <div class="footer-grid">
        <div class="footer-about">
          <a class="wordmark" href="/">${brandMark()}<span>RustDB</span></a>
          <p>A small relational database engine written in Rust. Developer preview: useful for learning and local experiments, not for production data.</p>
        </div>
        <div>
          <h2>Use</h2>
          <ul>
            <li><a href="/downloads/">Downloads</a></li>
            <li><a href="${ROUTES.quickstart}">Quickstart</a></li>
            <li><a href="/playground/">Browser playground</a></li>
            <li><a href="${ROUTES.studio}">Local Studio</a></li>
          </ul>
        </div>
        <div>
          <h2>Reference</h2>
          <ul>
            <li><a href="${ROUTES.compatibility}">Supported SQL</a></li>
            <li><a href="${ROUTES.cli}">CLI reference</a></li>
            <li><a href="${ROUTES.troubleshooting}">Troubleshooting</a></li>
            <li><a href="/benchmarks/">Benchmarks</a></li>
          </ul>
        </div>
        <div>
          <h2>Project</h2>
          <ul>
            <li><a href="/roadmap/">Roadmap</a></li>
            <li><a href="/changelog/">Changelog</a></li>
            <li><a href="${REPO_URL}/blob/main/SECURITY.md">Security policy</a></li>
            <li><a href="${REPO_URL}/blob/main/CONTRIBUTING.md">Contributing</a></li>
            <li><a href="${REPO_URL}">Source on GitHub</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-base">
        <span>MIT License. Engine ${escapeHtml(site.engineVersion)}, storage format ${escapeHtml(site.formatLabel)}.</span>
        <span>Site built from <a href="${REPO_URL}/commit/${escapeHtml(site.commit)}"><code>${escapeHtml(site.commitShort)}</code></a></span>
      </div>
    </div>
  </footer>

  <dialog class="search-dialog" id="search-dialog" aria-label="Search documentation">
    <form class="search-form" method="dialog" role="search">
      <label class="sr-only" for="search-input">Search documentation</label>
      <input id="search-input" type="search" autocomplete="off" spellcheck="false" placeholder="Search docs, SQL, CLI" role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list">
      <button type="submit" class="ctl" value="close">Close<span class="sr-only"> search</span></button>
    </form>
    <p class="search-status" id="search-status" role="status">Type at least two characters. Use arrow keys to choose and Enter to open.</p>
    <ul class="search-results" id="search-results" role="listbox" aria-label="Search results"></ul>
  </dialog>
</body>
</html>
`;
}
