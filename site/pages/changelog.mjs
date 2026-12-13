import { escapeHtml } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";

export function renderChangelog({ site, changelog }) {
  // Keep the website and repository on the same dated Markdown entries.
  const entries = changelog.trim().split(/^## /m).slice(1).map((entry) => {
    const [heading, ...body] = entry.trim().split("\n");
    const match = heading.match(/^\[([a-z0-9.-]+)\] - (\d{4}-\d{2}-\d{2}) \(([^)]+)\)$/);
    if (!match) throw new Error(`Invalid CHANGELOG.md entry: ${heading}`);
    const [, version, date, summary] = match;
    const id = version === "unreleased" ? version : `v${version.replaceAll(".", "-")}`;
    const items = body.filter((line) => line.trim()).map((line) => {
      const item = line.match(/^- (.+) \[([0-9a-f]{7,40})\]\((https:\/\/github\.com\/AlleyNawaz\/RustDB\/commit\/\2)\)$/);
      if (!item) throw new Error(`Invalid CHANGELOG.md bullet: ${line}`);
      const [, message, sha, url] = item;
      const html = escapeHtml(message).replace(/`([^`]+)`/g, "<code>$1</code>");
      return `<li>${html} <a href="${url}" aria-label="Commit ${sha}"><code>${sha}</code></a></li>`;
    });
    if (!items.length) throw new Error(`Empty CHANGELOG.md entry: ${heading}`);
    const label = version === "unreleased" ? "Unreleased" : `v${version}`;
    return `<section class="history-entry" aria-labelledby="${id}">
      <h2 id="${id}">${label}</h2>
      <p class="meta"><time datetime="${date}">${date}</time> · ${escapeHtml(summary)}</p>
      <ul>${items.join("\n")}</ul>
    </section>`;
  });
  if (!entries.length) throw new Error("CHANGELOG.md contains no entries");

  return renderLayout({
    title: "Changelog",
    description: "RustDB development milestones and changes with links to their source commits.",
    path: "/changelog/",
    activeNav: "changelog",
    site,
    content: `<section class="page-head">
  <div class="container">
    <h1>Changelog</h1>
    <p class="lead">Development milestones and changes in RustDB. See <a href="/downloads/">Downloads</a> for published installers.</p>
    <p class="meta page-meta">Source <a href="${REPO_URL}/blob/${site.commit}/CHANGELOG.md"><code>CHANGELOG.md</code></a></p>
  </div>
</section>
<div class="container page-body">
  <div class="prose">${entries.join("\n")}</div>
</div>`,
  });
}
