import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadRoadmap, validateRoadmap, renderRoadmapMarkdown } from "../../site/lib/roadmap.mjs";

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

describe("roadmap data and rules", () => {
  const { data } = loadRoadmap();

  it("committed site/data/roadmap.json validates cleanly", () => {
    const res = validateRoadmap(data);
    assert.equal(res.ok, true, res.errors.join("\n"));
  });

  it("rejects Released status without a real release URL", () => {
    const d = clone(data);
    d.items[0].status = "released";
    d.items[0].release_url = null;
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /Released status requires a real release_url/);
  });

  it("rejects In progress status without evidence links", () => {
    const d = clone(data);
    d.items[0].status = "in-progress";
    d.items[0].evidence = [];
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /In progress status requires/);
  });

  it("rejects Next status without priority or acceptance criteria", () => {
    const d = clone(data);
    const nextItem = d.items.find((x) => x.status === "next");
    delete nextItem.priority;
    nextItem.acceptance = [];
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /integer priority/);
    assert.match(res.errors.join("\n"), /acceptance/);
  });

  it("rejects Blocked status without blocker, affected, or next_action", () => {
    const d = clone(data);
    const blocked = d.items.find((x) => x.status === "blocked");
    blocked.blocker = "";
    blocked.next_action = "";
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /named blocker/);
    assert.match(res.errors.join("\n"), /next_action/);
  });

  it("rejects Research status without an open question", () => {
    const d = clone(data);
    const research = d.items.find((x) => x.status === "research");
    research.question = "";
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /Research status requires a question/);
  });

  it("rejects subjective percent-complete fields and unknown dependencies", () => {
    const d = clone(data);
    d.items[0].percent_complete = 80;
    d.items[1].dependencies = ["nonexistent-item"];
    const res = validateRoadmap(d);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /percent-complete/);
    assert.match(res.errors.join("\n"), /unknown id/);
  });

  it("renders ROADMAP.md without em dashes", () => {
    const md = renderRoadmapMarkdown(data);
    assert.ok(md.includes("# RustDB Roadmap"));
    assert.equal(md.includes("\u2014"), false);
  });
});
