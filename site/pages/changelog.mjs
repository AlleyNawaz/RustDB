// Changelog (/changelog/), rendered directly from repository CHANGELOG.md.

import { escapeHtml } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";

export function renderChangelog({ site, changelog }) {
  const entries = changelog
    .trim()
    .split(/^## /m)
    .slice(1)
    .map((entry) => {
      const [heading, ...body] = entry.trim().split("\n");
      const match = heading.match(/^\[([a-z0-9.-]+)\] - (\d{4}-\d{2}-\d{2}) \(([^)]+)\)$/);
      if (!match) throw new Error(`Invalid CHANGELOG.md entry: ${heading}`);
      const [, version, date, summary] = match;
      const id = version === "unreleased" ? version : `v${version.replaceAll(".", "-")}`;
      const items = body
        .filter((line) => line.trim())
        .map((line) => {
          const item = line.match(/^- (.+) \[([0-9a-f]{7,40})\]\((https:\/\/github\.com\/AlleyNawaz\/RustDB\/commit\/\2)\)$/);
          if (!item) throw new Error(`Invalid CHANGELOG.md bullet: ${line}`);
          const [, message, sha, url] = item;
          const html = escapeHtml(message).replace(/`([^`]+)`/g, "<code>$1</code>");
          return `<li>${html} <a href="${url}" aria-label="Commit ${sha}"><code>${sha}</code></a></li>`;
        });
      if (!items.length) throw new Error(`Empty CHANGELOG.md entry: ${heading}`);
      const label = version === "unreleased" ? "Unreleased" : `v${version}`;
      return `<section class="history-entry" id="${id}" aria-labelledby="${id}-title">
      <div class="history-entry-head">
        <h2 id="${id}-title">${label}</h2>
        <p class="meta mono"><time datetime="${date}">${date}</time> · ${escapeHtml(summary)}</p>
      </div>
      <ul>${items.join("\n")}</ul>
    </section>`;
    });
  if (!entries.length) throw new Error("CHANGELOG.md contains no entries");

  return renderLayout({
    title: "Changelog",
    description: "RustDB development milestones and changes linked directly to source commits.",
    path: "/changelog/",
    activeNav: "changelog",
    site,
    content: `<section class="page-head">
  <div class="container">
    <span class="kicker">Release History</span>
    <h1>Changelog</h1>
    <p class="lead">Commit-verified changes across the RustDB engine, CLI, Studio, benchmarks, and website. See <a href="/downloads/">Downloads</a> for published installer status.</p>
    <p class="meta page-meta">Source: <a href="${REPO_URL}/blob/${site.commit}/CHANGELOG.md"><code>CHANGELOG.md</code></a></p>
  </div>
</section>
<div class="container page-body">
  <div class="history-list">${entries.join("\n")}</div>
</div>`,
  });
}
