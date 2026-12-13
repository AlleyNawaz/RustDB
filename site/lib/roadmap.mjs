// Single-source roadmap loader, validator, and ROADMAP.md renderer.
// Both the website (/roadmap/) and repository summary (ROADMAP.md) consume site/data/roadmap.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const ROADMAP_PATH = path.join(ROOT, "site/data/roadmap.json");

export const STATUS_META = Object.freeze({
  released: {
    key: "released",
    label: "Released",
    meaning: "Available in a published GitHub release with tag and implementation or test links.",
  },
  "in-progress": {
    key: "in-progress",
    label: "In progress",
    meaning: "Active implementation on main or an active branch, with verifiable commit or test evidence. Merged-but-unreleased work lives here.",
  },
  next: {
    key: "next",
    label: "Next",
    meaning: "Selected near-term work with explicit priority and completion criteria.",
  },
  research: {
    key: "research",
    label: "Research",
    meaning: "Direction under investigation with an open design question.",
  },
  blocked: {
    key: "blocked",
    label: "Blocked",
    meaning: "A named dependency or external prerequisite prevents progress.",
  },
});

export const ALLOWED_STATUSES = Object.keys(STATUS_META);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STABLE_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

function isValidUrl(url) {
  return typeof url === "string" && (url.startsWith("https://") || url.startsWith("/"));
}

/**
 * Validate a parsed roadmap document against status and evidence rules.
 * Returns { ok: boolean, errors: string[] }.
 */
export function validateRoadmap(data) {
  const errors = [];
  if (!data || typeof data !== "object") {
    return { ok: false, errors: ["roadmap must be a JSON object"] };
  }
  if (data.schema_version !== 1) errors.push(`schema_version must be 1, got ${data.schema_version}`);
  if (!ISO_DATE_RE.test(String(data.reviewed || ""))) errors.push("top-level reviewed must be YYYY-MM-DD");
  if (typeof data.policy !== "string" || !data.policy.trim()) errors.push("policy text is required");

  if (!Array.isArray(data.items) || data.items.length === 0) {
    errors.push("items must be a non-empty array");
    return { ok: false, errors };
  }
  if (!Array.isArray(data.milestones) || data.milestones.length === 0) {
    errors.push("milestones must be a non-empty array");
  }

  const byId = new Map();
  for (const [i, item] of data.items.entries()) {
    const tag = `items[${i}] (${item?.id || "missing id"})`;
    if (!item || typeof item !== "object") {
      errors.push(`${tag}: must be an object`);
      continue;
    }
    if (!STABLE_ID_RE.test(String(item.id || ""))) errors.push(`${tag}: id must match ${STABLE_ID_RE}`);
    else if (byId.has(item.id)) errors.push(`${tag}: duplicate id "${item.id}"`);
    else byId.set(item.id, item);

    if (typeof item.title !== "string" || !item.title.trim()) errors.push(`${tag}: title required`);
    if (typeof item.description !== "string" || !item.description.trim()) errors.push(`${tag}: description required`);
    if (typeof item.category !== "string" || !item.category.trim()) errors.push(`${tag}: category required`);
    if (!ALLOWED_STATUSES.includes(item.status)) {
      errors.push(`${tag}: status "${item.status}" not in ${ALLOWED_STATUSES.join(", ")}`);
    }
    if (!ISO_DATE_RE.test(String(item.last_reviewed || ""))) {
      errors.push(`${tag}: last_reviewed must be YYYY-MM-DD`);
    }
    if (item.target_version !== null && (typeof item.target_version !== "string" || !item.target_version.trim())) {
      errors.push(`${tag}: target_version must be null or a non-empty string`);
    }
    if ("percent_complete" in item || "progress" in item) {
      errors.push(`${tag}: subjective percent-complete fields are disallowed`);
    }
    if (!Array.isArray(item.dependencies)) errors.push(`${tag}: dependencies must be an array`);
    if (!Array.isArray(item.evidence)) {
      errors.push(`${tag}: evidence must be an array`);
    } else {
      for (const ev of item.evidence) {
        if (!ev || typeof ev.label !== "string" || !ev.label.trim() || !isValidUrl(ev.url)) {
          errors.push(`${tag}: every evidence entry requires non-empty label and valid https:// or / URL`);
        }
      }
    }

    // Status-specific evidence requirements
    if (item.status === "released") {
      if (!isValidUrl(item.release_url) || !String(item.release_url).includes("/releases/")) {
        errors.push(`${tag}: Released status requires a real release_url pointing to a published release`);
      }
      if (!Array.isArray(item.evidence) || item.evidence.length === 0) {
        errors.push(`${tag}: Released status requires at least one implementation or test evidence link`);
      }
    } else if (item.status === "in-progress") {
      if (!Array.isArray(item.evidence) || item.evidence.length === 0) {
        errors.push(`${tag}: In progress status requires at least one commit, PR, branch, or test evidence link`);
      }
    } else if (item.status === "next") {
      if (!Number.isInteger(item.priority) || item.priority < 1) {
        errors.push(`${tag}: Next status requires an integer priority >= 1`);
      }
      if (!Array.isArray(item.acceptance) || item.acceptance.length === 0) {
        errors.push(`${tag}: Next status requires non-empty acceptance completion criteria`);
      }
    } else if (item.status === "research") {
      if (typeof item.question !== "string" || !item.question.trim()) {
        errors.push(`${tag}: Research status requires a question describing what is under investigation`);
      }
    } else if (item.status === "blocked") {
      if (typeof item.blocker !== "string" || !item.blocker.trim()) {
        errors.push(`${tag}: Blocked status requires a named blocker`);
      }
      if (typeof item.affected !== "string" || !item.affected.trim()) {
        errors.push(`${tag}: Blocked status requires affected work description`);
      }
      if (typeof item.next_action !== "string" || !item.next_action.trim()) {
        errors.push(`${tag}: Blocked status requires a next_action`);
      }
    }
  }

  // Dependency referential integrity
  for (const item of data.items) {
    if (!Array.isArray(item.dependencies)) continue;
    for (const dep of item.dependencies) {
      if (dep === item.id) errors.push(`item "${item.id}" cannot depend on itself`);
      else if (!byId.has(dep)) errors.push(`item "${item.id}" depends on unknown id "${dep}"`);
    }
  }

  // Milestone referential integrity and coverage
  const covered = new Set();
  if (Array.isArray(data.milestones)) {
    for (const ms of data.milestones) {
      if (!ms || typeof ms.id !== "string" || !ms.title) {
        errors.push("every milestone requires id and title");
        continue;
      }
      if (!Array.isArray(ms.items) || ms.items.length === 0) {
        errors.push(`milestone "${ms.id}" must reference at least one item`);
        continue;
      }
      for (const id of ms.items) {
        if (!byId.has(id)) errors.push(`milestone "${ms.id}" references unknown item "${id}"`);
        if (covered.has(id)) errors.push(`item "${id}" appears in more than one milestone`);
        covered.add(id);
      }
    }
    for (const id of byId.keys()) {
      if (!covered.has(id)) errors.push(`item "${id}" is not assigned to any milestone`);
    }
  }

  if (JSON.stringify(data).includes("\u2014")) {
    errors.push("roadmap.json must not contain decorative em dashes");
  }

  return { ok: errors.length === 0, errors };
}

export function loadRoadmap(filePath = ROADMAP_PATH) {
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const check = validateRoadmap(data);
  if (!check.ok) {
    throw new Error(`Invalid roadmap data (${filePath}):\n  ${check.errors.join("\n  ")}`);
  }
  const byId = new Map(data.items.map((item) => [item.id, item]));
  const categories = [...new Set(data.items.map((i) => i.category))];
  const counts = Object.fromEntries(ALLOWED_STATUSES.map((s) => [s, 0]));
  for (const item of data.items) counts[item.status]++;
  return { data, byId, categories, counts };
}

/** Generate repository ROADMAP.md from site/data/roadmap.json so both stay identical. */
export function renderRoadmapMarkdown(data) {
  const byId = new Map(data.items.map((item) => [item.id, item]));
  const lines = [
    "<!-- Generated from site/data/roadmap.json by scripts/site/sync-roadmap.mjs. Do not edit directly. -->",
    "",
    "# RustDB Roadmap",
    "",
    data.policy,
    "",
    `Last reviewed: \`${data.reviewed}\`. Web view with filters and evidence details: [https://rustdb.vercel.app/roadmap/](https://rustdb.vercel.app/roadmap/).`,
    "",
    "## Status definitions",
    "",
    "| Status | Meaning |",
    "|---|---|",
    ...ALLOWED_STATUSES.map((k) => `| **${STATUS_META[k].label}** | ${STATUS_META[k].meaning} |`),
    "",
  ];

  const countReleased = data.items.filter((i) => i.status === "released").length;
  if (countReleased === 0) {
    lines.push(
      "> No GitHub release has been published yet, so zero items are currently marked **Released**. Work that is already merged on `main` is listed as **In progress** with commit and test links until the first tagged release ships.",
      ""
    );
  }

  for (const ms of data.milestones) {
    lines.push(`## Stage ${ms.order}: ${ms.title}`, "", ms.summary, "");
    for (const id of ms.items) {
      const item = byId.get(id);
      const st = STATUS_META[item.status].label;
      const note = item.stage_note ? ` (${item.stage_note})` : "";
      lines.push(`### ${item.title} [\`${st}\`${note}]`, "");
      lines.push(item.description, "");
      lines.push(`- **ID:** \`${item.id}\` | **Category:** ${item.category} | **Last reviewed:** ${item.last_reviewed}`);
      if (item.dependencies.length) {
        lines.push(`- **Dependencies:** ${item.dependencies.map((d) => `\`${d}\``).join(", ")}`);
      }
      if (item.blocker) {
        lines.push(`- **Blocker:** ${item.blocker}`);
        lines.push(`- **Affected:** ${item.affected}`);
        lines.push(`- **Next action:** ${item.next_action}`);
      }
      if (item.question) {
        lines.push(`- **Open question:** ${item.question}`);
      }
      if (item.acceptance && item.acceptance.length) {
        lines.push(`- **Completion criteria:** ${item.acceptance.join("; ")}`);
      }
      if (item.evidence.length) {
        const links = item.evidence.map((e) => {
          const url = e.url.startsWith("/") ? `https://rustdb.vercel.app${e.url}` : e.url;
          return `[${e.label}](${url})`;
        });
        lines.push(`- **Evidence:** ${links.join(", ")}`);
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
