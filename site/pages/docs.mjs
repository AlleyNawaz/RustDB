// Documentation shell: sidebar, article, desktop sticky outline, compact mobile outline, pager.

import { escapeHtml, slugify, stripHtml } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";

/** Add ids and anchor links to h2/h3, and return the h2 outline. */
export function addHeadingAnchors(html) {
  const outline = [];
  const used = new Set();
  const out = html.replace(
    /<(h[23])(\s+id="([^"]+)")?([^>]*)>([\s\S]*?)<\/\1>/gi,
    (_m, tag, _idAttr, id, rest, inner) => {
      let slug = id || slugify(stripHtml(inner));
      while (used.has(slug)) slug += "-x";
      used.add(slug);
      if (tag.toLowerCase() === "h2") outline.push({ id: slug, text: stripHtml(inner) });
      return `<${tag} id="${slug}"${rest}>${inner}<a class="anchor" href="#${slug}" aria-label="Link to this section">#</a></${tag}>`;
    }
  );
  return { html: out, outline };
}

export function renderDocsSidebar(groups, pageMap, currentSlug) {
  const html = groups
    .map((group) => {
      const items = group.slugs
        .map((slug) => {
          const page = pageMap.get(slug);
          const current = slug === currentSlug ? ' aria-current="page"' : "";
          return `<li><a href="/docs/${slug}/"${current}>${escapeHtml(page.title)}</a></li>`;
        })
        .join("");
      return `<h2>${escapeHtml(group.label)}</h2><ul>${items}</ul>`;
    })
    .join("");
  return `<nav class="docs-sidebar" id="docs-sidebar" aria-label="Documentation">${html}</nav>`;
}

function docsToggle() {
  return `<button type="button" class="btn btn-secondary btn-sm docs-nav-toggle" data-docs-nav-toggle aria-expanded="false" aria-controls="docs-sidebar">Documentation menu</button>`;
}

function docsFooter() {
  return `<footer class="docs-footer" aria-label="Documentation footer">
  <p>RustDB and its documentation are free and open source under the MIT license. Optional contributions help fund Apple-notarized macOS installers.</p>
  <div class="docs-footer-links">
    <a href="/support/">Support RustDB</a>
    <a href="${REPO_URL}">GitHub repository</a>
    <a href="${REPO_URL}/issues">Report an issue</a>
  </div>
</footer>`;
}

export function renderDocPage({ page, body, prev, next, groups, pageMap, site }) {
  const { html, outline } = addHeadingAnchors(body);
  const outlineItems = outline
    .map((h) => `<li><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`)
    .join("");

  const tocDesktop = outline.length
    ? `<aside class="docs-toc" aria-label="On this page"><h2>On this page</h2><ul>${outlineItems}</ul></aside>`
    : "";

  const tocMobile = outline.length > 1
    ? `<details class="disclosure docs-toc-mobile"><summary>On this page (${outline.length} sections)</summary><ul>${outlineItems}</ul></details>`
    : "";

  const pager = `<nav class="docs-pager" aria-label="Previous and next pages">${
    prev ? `<a href="/docs/${prev.slug}/"><span>Previous</span>${escapeHtml(prev.title)}</a>` : ""
  }${next ? `<a class="pager-next" href="/docs/${next.slug}/"><span>Next</span>${escapeHtml(next.title)}</a>` : ""}</nav>`;

  const content = `<div class="container">
  <div class="docs-shell">
    ${renderDocsSidebar(groups, pageMap, page.slug)}
    <article class="docs-main">
      ${docsToggle()}
      <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/docs/">Docs</a> / ${escapeHtml(page.section)}</nav>
      <h1>${escapeHtml(page.title)}</h1>
      <p class="lead">${escapeHtml(page.description)}</p>
      <div class="doc-facts">
        <span>Applies to <strong>engine ${escapeHtml(site.engineVersion)}</strong>${site.engineReleased ? "" : " (unreleased preview)"}</span>
        <span>Revision: <a href="${REPO_URL}/commit/${escapeHtml(site.commit)}"><code>${escapeHtml(site.commitShort)}</code></a></span>
      </div>
      ${tocMobile}
      <div class="prose">${html}</div>
      ${pager}
      ${docsFooter()}
    </article>
    ${tocDesktop}
  </div>
</div>`;

  return renderLayout({
    title: `${page.title} (Docs)`,
    description: page.description,
    path: `/docs/${page.slug}/`,
    activeNav: "docs",
    content,
    site,
  });
}

export function renderDocsIndex({ groups, pageMap, site, intro }) {
  const sections = groups
    .map(
      (g) => `<section class="docs-group-card" aria-labelledby="doc-group-${escapeHtml(g.id)}">
      <h2 id="doc-group-${escapeHtml(g.id)}">${escapeHtml(g.label)}</h2>
      <ul class="docs-index-list">${g.slugs
        .map((slug) => {
          const p = pageMap.get(slug);
          return `<li><a href="/docs/${slug}/">${escapeHtml(p.title)}</a><span>${escapeHtml(p.description)}</span></li>`;
        })
        .join("")}</ul>
    </section>`
    )
    .join("");

  const content = `<div class="container">
  <div class="docs-shell is-docs-index">
    ${renderDocsSidebar(groups, pageMap, "")}
    <article class="docs-main">
      ${docsToggle()}
      <h1>RustDB documentation</h1>
      <p class="lead">Install RustDB, run a first query, look up supported SQL, and fix common errors.</p>
      <div class="doc-facts">
        <span>Applies to <strong>engine ${escapeHtml(site.engineVersion)}</strong>${site.engineReleased ? "" : " (unreleased preview)"}</span>
        <span>Revision: <a href="${REPO_URL}/commit/${escapeHtml(site.commit)}"><code>${escapeHtml(site.commitShort)}</code></a></span>
      </div>
      <button type="button" class="docs-search-trigger" data-search-open aria-haspopup="dialog" aria-controls="search-dialog">
        <span>Search SQL reference, CLI commands, error codes...</span>
        <kbd>/</kbd>
      </button>
      <div class="docs-quick-queries" aria-label="Popular documentation searches">
        <button type="button" class="docs-query-chip" data-search-open data-search-query="CREATE TABLE">CREATE TABLE</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="duplicate primary key">duplicate primary key</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="install">install</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="backup">backup</button>
        <button type="button" class="docs-query-chip" data-search-open data-search-query="macOS">macOS</button>
      </div>
      ${intro}
      <div class="docs-group-grid">${sections}</div>
      ${docsFooter()}
    </article>
  </div>
</div>`;

  return renderLayout({
    title: "Documentation",
    description:
      "Install RustDB, run a first query, and look up the supported SQL, CLI commands, storage format, troubleshooting, and limits.",
    path: "/docs/",
    activeNav: "docs",
    content,
    site,
  });
}
