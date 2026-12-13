// Render recorded, executed examples (see site/examples/sessions.mjs).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeBlock, escapeHtml } from "./html.mjs";
import { SESSIONS } from "../examples/sessions.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RECORDED = JSON.parse(fs.readFileSync(path.join(ROOT, "site/examples/recorded.json"), "utf8"));

// Fail the build if the recording does not match the session definitions.
for (const [id, session] of Object.entries(SESSIONS)) {
  const rec = RECORDED.sessions[id];
  if (!rec || rec.length !== session.steps.length) {
    throw new Error(`Recorded examples are stale for session "${id}". Run: node scripts/docs/examples.mjs --record`);
  }
}

export const RECORDING = {
  version: RECORDED.recorded_with,
  commit: RECORDED.recorded_at_commit,
  platform: RECORDED.recorded_on,
};

export function step(sessionId, keyOrIndex) {
  const steps = RECORDED.sessions[sessionId];
  if (!steps) throw new Error(`Unknown example session ${sessionId}`);
  const s = typeof keyOrIndex === "number" ? steps[keyOrIndex] : steps.find((x) => x.key === keyOrIndex);
  if (!s) throw new Error(`Unknown step ${sessionId}#${keyOrIndex}`);
  return s;
}

export function steps(sessionId) {
  return RECORDED.sessions[sessionId];
}

/** Command block for one or more steps (copyable), without output. */
export function commandBlock(list, { label = "Terminal" } = {}) {
  const code = list
    .map((s) => (s.stdin ? `${s.command} <<'EOF'\n${s.stdin.replace(/\n$/, "")}\nEOF` : s.command))
    .join("\n");
  return codeBlock({ code, lang: "bash", label });
}

export function outputBlock(s, { label } = {}) {
  const exitNote = s.exit === 0 ? "" : ` (exit code ${s.exit})`;
  return codeBlock({ code: s.output, lang: "text", output: true, label: (label || "Output") + exitNote });
}

/** Command followed by its recorded output. */
export function stepWithOutput(sessionId, key, opts = {}) {
  const s = step(sessionId, key);
  return `${commandBlock([s], opts)}${outputBlock(s)}`;
}

export function recordingNote() {
  return `<p class="example-note">Output recorded by running these commands with <code>${escapeHtml(
    RECORDING.version
  )}</code> at commit <a href="https://github.com/AlleyNawaz/RustDB/commit/${escapeHtml(RECORDING.commit)}"><code>${escapeHtml(
    RECORDING.commit.slice(0, 7)
  )}</code></a>. CI re-runs them and fails if the output changes.</p>`;
}
