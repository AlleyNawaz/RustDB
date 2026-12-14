// Evidence-linked roadmap page (/roadmap/), rendered from site/data/roadmap.json.
// Core milestone stages, items, and disclosures work with zero JavaScript;
// roadmap.js adds live filtering, URL query state, and empty-state handling.

import { escapeHtml, statusLabel } from "../lib/html.mjs";
import { renderLayout } from "../lib/layout.mjs";
import { ALLOWED_STATUSES, STATUS_META } from "../lib/roadmap.mjs";

function renderItem(item, byId) {
  const meta = STATUS_META[item.status];
  const deps = item.dependencies.length
    ? item.dependencies
        .map((depId) => {
          const dep = byId.get(depId);
          return `<a href="#item-${escapeHtml(depId)}">${escapeHtml(dep ? dep.title : depId)}</a>`;
        })
        .join(", ")
    : "None";

  const evidenceList = item.evidence.length
    ? `<ul class="rm-evidence">${item.evidence
        .map((e) => `<li><a href="${escapeHtml(e.url)}">${escapeHtml(e.label)}</a></li>`)
        .join("")}</ul>`
    : `<p class="meta">No evidence links recorded.</p>`;

  const detailBlocks = [];
  if (item.blocker) {
    detailBlocks.push(`<div class="notice is-warning">
      <p class="notice-title">Blocker</p>
      <p>${escapeHtml(item.blocker)}</p>
      <p><strong>Affected work:</strong> ${escapeHtml(item.affected)}</p>
      <p><strong>Next action:</strong> ${escapeHtml(item.next_action)}</p>
    </div>`);
  }
  if (item.question) {
    detailBlocks.push(`<div>
      <h4>Open research question</h4>
      <p>${escapeHtml(item.question)}</p>
    </div>`);
  }
  if (item.acceptance && item.acceptance.length) {
    detailBlocks.push(`<div>
      <h4>Completion criteria</h4>
      <ul>${item.acceptance.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>
    </div>`);
  }
  if (item.release_url) {
    detailBlocks.push(`<div>
      <h4>Published release</h4>
      <p><a href="${escapeHtml(item.release_url)}">${escapeHtml(item.target_version || item.release_url)}</a></p>
    </div>`);
  }

  return `<li id="item-${escapeHtml(item.id)}" class="rm-item" data-roadmap-item data-status="${escapeHtml(
    item.status
  )}" data-category="${escapeHtml(item.category)}">
  <div class="rm-item-top">
    ${statusLabel(item.status, meta.label)}
    <span class="rm-cat">${escapeHtml(item.category)}</span>
    ${item.stage_note ? `<span class="meta">${escapeHtml(item.stage_note)}</span>` : ""}
  </div>
  <h3>${escapeHtml(item.title)}</h3>
  <p class="rm-desc">${escapeHtml(item.description)}</p>
  ${
    item.blocker
      ? `<p class="rm-blocker-line"><strong>Blocked by:</strong> ${escapeHtml(item.blocker)}</p>`
      : ""
  }
  <details class="disclosure rm-details">
    <summary>Scope, dependencies, and evidence (${item.evidence.length} link${item.evidence.length === 1 ? "" : "s"})</summary>
    <div class="rm-details-body">
      ${detailBlocks.join("\n")}
      <div class="rm-detail-grid">
        <div>
          <h4>Evidence</h4>
          ${evidenceList}
        </div>
        <dl class="rm-facts">
          <div><dt>ID</dt><dd class="mono">${escapeHtml(item.id)}</dd></div>
          <div><dt>Dependencies</dt><dd>${deps}</dd></div>
          <div><dt>Target version</dt><dd>${escapeHtml(item.target_version || "Unassigned (no date committed)")}</dd></div>
          <div><dt>Last reviewed</dt><dd class="mono">${escapeHtml(item.last_reviewed)}</dd></div>
        </dl>
      </div>
    </div>
  </details>
</li>`;
}

export function renderRoadmap({ roadmap, site }) {
  const { data, byId, categories, counts } = roadmap;

  const statusButtons = [
    `<button type="button" class="filter-chip" data-filter-status="all" aria-pressed="true">All <span class="mono">${data.items.length}</span></button>`,
    ...ALLOWED_STATUSES.map(
      (s) =>
        `<button type="button" class="filter-chip" data-filter-status="${s}" aria-pressed="false">${escapeHtml(
          STATUS_META[s].label
        )} <span class="mono">${counts[s]}</span></button>`
    ),
  ].join("");

  const stageNav = data.milestones
    .map(
      (ms) => `<li class="rm-timeline-step">
      <a href="#stage-${escapeHtml(ms.id)}">
        <span class="rm-stage-num">Stage 0${ms.order}</span>
        <strong>${escapeHtml(ms.title)}</strong>
        <span class="meta">${ms.items.length} items</span>
      </a>
    </li>`
    )
    .join("");

  const stagesHtml = data.milestones
    .map((ms) => {
      const itemsHtml = ms.items.map((id) => renderItem(byId.get(id), byId)).join("\n");
      return `<section class="rm-stage" id="stage-${escapeHtml(ms.id)}" data-roadmap-stage aria-labelledby="heading-${escapeHtml(
        ms.id
      )}">
      <header class="rm-stage-head">
        <span class="kicker">Stage 0${ms.order} · ${escapeHtml(ms.id)}</span>
        <h2 id="heading-${escapeHtml(ms.id)}">${escapeHtml(ms.title)}</h2>
        <p>${escapeHtml(ms.summary)}</p>
      </header>
      <ol class="rm-list">
        ${itemsHtml}
      </ol>
    </section>`;
    })
    .join("\n");

  const statusLegend = ALLOWED_STATUSES.map(
    (s) => `<tr>
      <td>${statusLabel(s, STATUS_META[s].label)}</td>
      <td class="num">${counts[s]}</td>
      <td>${escapeHtml(STATUS_META[s].meaning)}</td>
    </tr>`
  ).join("");

  const content = `
<section class="page-head">
  <div class="container">
    <span class="kicker">Roadmap</span>
    <h1>Evidence-linked milestones, without invented dates.</h1>
    <p class="lead">${escapeHtml(data.policy)}</p>
    <p class="meta page-meta">
      Last reviewed <time datetime="${escapeHtml(data.reviewed)}">${escapeHtml(data.reviewed)}</time>.
      Source: <a href="https://github.com/AlleyNawaz/RustDB/blob/${escapeHtml(site.commit)}/site/data/roadmap.json"><code>site/data/roadmap.json</code></a> (shared with <code>ROADMAP.md</code>).
      Inspect shipped commits in the <a href="/changelog/">changelog</a>.
    </p>
  </div>
</section>

<div class="container page-body">
  <nav class="rm-timeline" aria-label="Milestone stages">
    <ol>${stageNav}</ol>
  </nav>

  ${
    counts.released === 0
      ? `<div class="notice is-info rm-release-note">
    <p class="notice-title">Current release state: 0 items marked Released</p>
    <p>Engine and tooling work may appear as <strong>In progress</strong> with commit and test evidence until it is included in a verified public release. See <a href="/downloads/">Downloads</a> for installer availability.</p>
  </div>`
      : ""
  }

  <section class="rm-controls" aria-label="Filter roadmap items" data-roadmap-controls>
    <div class="rm-filter-group" role="group" aria-label="Filter by status">
      <span class="rm-filter-label">Status</span>
      <div class="rm-chip-row">${statusButtons}</div>
    </div>
    <div class="rm-filter-row">
      <label class="rm-select-wrap" for="rm-category-select">
        <span class="rm-filter-label">Category</span>
        <select id="rm-category-select" data-filter-category>
          <option value="all">All categories (${data.items.length})</option>
          ${categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("")}
        </select>
      </label>
      <div class="rm-view-toggle" role="group" aria-label="Roadmap layout view">
        <button type="button" data-roadmap-view="grid" aria-pressed="true">Grid</button>
        <button type="button" data-roadmap-view="list" aria-pressed="false">List</button>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-roadmap-reset hidden>Reset filters</button>
      <p class="meta rm-count" role="status" aria-live="polite" data-roadmap-count>Showing ${data.items.length} of ${data.items.length} items</p>
    </div>
  </section>

  <div class="notice is-info rm-empty" data-roadmap-empty hidden>
    <p class="notice-title" data-roadmap-empty-title>No roadmap items match these filters.</p>
    <p data-roadmap-empty-desc>Clear the current status or category filter to view all ${data.items.length} items.</p>
    <p><button type="button" class="btn btn-secondary btn-sm" data-roadmap-reset>Show all items</button></p>
  </div>

  <div class="rm-stages" data-roadmap-stages data-view="grid">
    ${stagesHtml}
  </div>

  <section class="section" aria-labelledby="roadmap-support">
    <div class="support-callout">
      <div>
        <span class="kicker">Unblock Signed Distribution · 150 USDT Goal</span>
        <h2 id="roadmap-support">Help fund the Official Notarized Release milestone</h2>
        <p>The <a href="#item-signed-release">Official Notarized Release</a> item is currently blocked on Apple Developer Program credentials ($99/year). Optional direct USDT contributions toward RustDB's 150 USDT initial target help fund Apple Developer membership and a dedicated domain while keeping RustDB free and open source.</p>
      </div>
      <div class="support-callout-actions">
        <a class="btn btn-secondary btn-sm" href="/support/">Support RustDB</a>
      </div>
    </div>
  </section>

  <section class="section" aria-labelledby="status-definitions">
    <div class="section-head">
      <h2 id="status-definitions">How statuses are assigned</h2>
      <p>Every item must carry the evidence required for its status. Targets can change as storage and SQL work progresses; no calendar dates are committed.</p>
    </div>
    <div class="table-scroll" role="region" aria-label="Status definitions" tabindex="0">
      <table class="data">
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col" class="num">Items</th>
            <th scope="col">Required evidence and meaning</th>
          </tr>
        </thead>
        <tbody>${statusLegend}</tbody>
      </table>
    </div>
  </section>
</div>`;

  return renderLayout({
    title: "Roadmap",
    description:
      "Evidence-linked RustDB roadmap separating merged-but-unreleased work, blocked release prerequisites, prioritized next milestones, and open research.",
    path: "/roadmap/",
    activeNav: "roadmap",
    content,
    site,
    scripts: ["/assets/roadmap.js"],
  });
}
