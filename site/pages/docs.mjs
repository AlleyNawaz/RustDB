// Documentation shell: sidebar, article, on-page outline, pager.

import { escapeHtml, slugify, stripHtml } from "../lib/html.mjs";
import { renderLayout } from "../lib/layout.mjs";

/** Add ids and anchor links to h2/h3, and return the outline. */
export function addHeadingAnchors(html) {
  const outline = [];
  const used = new Set();
  const out = html.replace(/<(h[23])(\s+id="([^"]+)")?([^>]*)>([\s\S]*?)<\/\1>/gi, (m, tag, _idAttr, id, rest, inner) => {
    let slug = id || slugify(stripHtml(inner));
    while (used.has(slug)) slug += "-x";
    used.add(slug);
    if (tag.toLowerCase() === "h2") outline.push({ id: slug, text: stripHtml(inner) });
    return `<${tag} id="${slug}"${rest}>${inner}<a class="anchor" href="#${slug}" aria-label="Link to this section">#</a></${tag}>`;
  });
  return { html: out, outline };
}

/** Temporary: convert markup written for the previous stylesheet. Removed once docs content is rewritten. */
export function upgradeLegacyDocMarkup(html) {
  let lastHeading = "Table";
  return html
    .replace(
      /<div class="code-block"><div class="code-block-head"><span>([^<]*)<\/span>(<button[^>]*>Copy<\/button>)?<\/div><pre>([\s\S]*?)<\/pre><\/div>/g,
      (m, lang, btn, code) => {
        const output = lang.trim().toLowerCase() === "output";
        return `<figure class="code${output ? " is-output" : ""}"><div class="code-head"><span>${lang}</span>${
          btn && !output ? '<button type="button" class="copy-btn" data-copy>Copy</button>' : ""
        }</div><pre tabindex="0"><code>${code}</code></pre></figure>`;
      }
    )
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>|<div class="table-wrap">\s*<table class="data-table">/g, (m, heading) => {
      if (heading !== undefined) {
        lastHeading = stripHtml(heading);
        return m;
      }
      return `<div class="table-scroll" role="region" aria-label="${escapeHtml(lastHeading)}" tabindex="0"><table class="data">`;
    })
    .replace(/class="callout"/g, 'class="notice is-info"');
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

export function renderDocPage({ page, body, prev, next, groups, pageMap, site }) {
  const { html, outline } = addHeadingAnchors(upgradeLegacyDocMarkup(body));
  const toc = outline.length
    ? `<aside class="docs-toc" aria-label="On this page"><h2>On this page</h2><ul>${outline
        .map((h) => `<li><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`)
        .join("")}</ul></aside>`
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
        <span>Applies to: <strong>engine ${escapeHtml(site.engineVersion)}</strong> (unreleased, built from source)</span>
        <span>Docs revision: <a href="https://github.com/AlleyNawaz/RustDB/commit/${escapeHtml(site.commit)}"><code>${escapeHtml(site.commitShort)}</code></a></span>
      </div>
      <div class="prose">${html}</div>
      ${pager}
    </article>
    ${toc}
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
      (g) => `<h2 id="${escapeHtml(g.id)}">${escapeHtml(g.label)}</h2>
      <ul class="docs-index-list">${g.slugs
        .map((slug) => {
          const p = pageMap.get(slug);
          return `<li><a href="/docs/${slug}/">${escapeHtml(p.title)}</a><span>${escapeHtml(p.description)}</span></li>`;
        })
        .join("")}</ul>`
    )
    .join("");

  const content = `<div class="container">
  <div class="docs-shell">
    ${renderDocsSidebar(groups, pageMap, "")}
    <article class="docs-main">
      ${docsToggle()}
      <h1>RustDB documentation</h1>
      <p class="lead">Install RustDB, run a first query, and look up exactly what the engine supports today.</p>
      <div class="doc-facts">
        <span>Applies to: <strong>engine ${escapeHtml(site.engineVersion)}</strong> (unreleased, built from source)</span>
        <span>Docs revision: <code>${escapeHtml(site.commitShort)}</code></span>
      </div>
      ${intro}
      <div class="prose docs-index">${sections}</div>
    </article>
  </div>
</div>`;

  return renderLayout({
    title: "Documentation",
    description: "Install RustDB, run a first query, and look up the supported SQL, CLI commands, storage format, and limits.",
    path: "/docs/",
    activeNav: "docs",
    content,
    site,
  });
}
