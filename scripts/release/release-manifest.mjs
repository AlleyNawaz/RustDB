#!/usr/bin/env node
// RustDB release manifest generator and validator (zero dependencies).
//
//   node scripts/release/release-manifest.mjs validate <manifest.json>
//   node scripts/release/release-manifest.mjs generate \
//     --version 0.1.0 --channel stable --source-commit <40-hex sha> \
//     --release-url https://github.com/AlleyNawaz/RustDB/releases/tag/v0.1.0 \
//     --notes "Short release summary" [--date YYYY-MM-DD] [--base existing.json] \
//     --out release-manifest.json \
//     dist-release/macos/RustDB-0.1.0-macos-arm64.dmg [more .dmg ...]
//
// `generate` must run AFTER final signing, notarization and stapling: it hashes the
// exact DMG bytes that will be uploaded. Each DMG needs its verify.sh record at
// <dmg>.verification.json (result "pass"); signing, notarization and min_os are
// taken from that record rather than from flags, so they cannot be guessed.
//
// The site build can import the validator:
//   import { validateManifest } from "../scripts/release/release-manifest.mjs";

import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

export const REPO_URL = "https://github.com/AlleyNawaz/RustDB";
export const CHANNELS = ["stable", "prerelease", "unsigned-preview"];
export const ARCHITECTURES = ["arm64", "x86_64"];
export const SIGNING = ["unsigned", "ad-hoc", "developer-id"];
export const NOTARIZATION = ["not-submitted", "accepted"];

const RELEASE_KEYS = ["version", "channel", "date", "source_commit", "release_url", "notes", "assets"];
const ASSET_KEYS = [
  "filename", "url", "os", "architecture", "min_os", "bytes", "sha256",
  "signing", "notarization", "verification",
];
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const PLACEHOLDER = /(example\.(com|org)|\bTODO\b|\bTBD\b|placeholder|\bxxx+\b|<[^>]*>|\{\{|\$\{|\/latest\/download\/|changeme|lorem ipsum)/i;
const LOCAL_URL = /(localhost|127\.0\.0\.1|\[::1\]|^http:)/i;
const URL_FIELDS = /\.(url|release_url|verification)$/;
const CREDENTIAL = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|AKIA[0-9A-Z]{16}|-----BEGIN|PRIVATE KEY|xox[abp]-|\b(password|passwd|secret|api[_-]?key|token)\s*[=:])/i;
const RUNNER_PATH = /(\/Users\/|\/home\/|\/private\/var\/|\/var\/folders\/|\/tmp\/|\/Volumes\/|\/opt\/hostedtoolcache|\/runner\/|[A-Za-z]:\\|\\\\)/;

function releaseTag(version, previewRevision) {
  return previewRevision ? `macos-preview-v${version}-${previewRevision}` : `v${version}`;
}

export function expectedReleaseUrl(version, previewRevision) {
  return `${REPO_URL}/releases/tag/${releaseTag(version, previewRevision)}`;
}

export function expectedAssetUrl(version, filename, previewRevision) {
  return `${REPO_URL}/releases/download/${releaseTag(version, previewRevision)}/${filename}`;
}

function previewRevisionFromUrl(version, url) {
  const prefix = `${REPO_URL}/releases/tag/macos-preview-v${version}-`;
  if (typeof url !== "string" || !url.startsWith(prefix)) return;
  const revision = url.slice(prefix.length);
  if (/^[1-9]\d*$/.test(revision)) return revision;
}

function collectStrings(value, path, out) {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => collectStrings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collectStrings(v, `${path}.${k}`, out);
  }
  return out;
}

function checkKeys(obj, allowed, path, errors) {
  for (const key of allowed) {
    if (!(key in obj)) errors.push(`${path}: missing field "${key}"`);
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`${path}: unexpected field "${key}"`);
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Validates a release manifest object. Returns { ok, errors }.
 * An empty `releases: []` is valid (no release has been published).
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return { ok: false, errors: ["manifest must be a JSON object"] };
  checkKeys(manifest, ["schema_version", "releases"], "manifest", errors);
  if (manifest.schema_version !== 1) errors.push("manifest.schema_version must be 1");
  if (!Array.isArray(manifest.releases)) {
    errors.push("manifest.releases must be an array");
    return { ok: false, errors };
  }

  for (const [path, s] of collectStrings(manifest, "manifest", [])) {
    if (CREDENTIAL.test(s)) errors.push(`${path}: looks like a credential`);
    if (RUNNER_PATH.test(s)) errors.push(`${path}: contains a local or CI runner path`);
    if (PLACEHOLDER.test(s)) errors.push(`${path}: contains placeholder or guessed text`);
    if (URL_FIELDS.test(path) && LOCAL_URL.test(s)) errors.push(`${path}: must not point to a local or non-HTTPS URL`);
  }

  const releaseUrls = new Set();
  manifest.releases.forEach((rel, ri) => {
    const rp = `releases[${ri}]`;
    if (!isPlainObject(rel)) {
      errors.push(`${rp}: must be an object`);
      return;
    }
    checkKeys(rel, RELEASE_KEYS, rp, errors);
    const { version } = rel;
    if (typeof version !== "string" || !SEMVER.test(version)) {
      errors.push(`${rp}.version: must be a semantic version like 0.1.0`);
      return;
    }
    if (!CHANNELS.includes(rel.channel)) errors.push(`${rp}.channel: must be one of ${CHANNELS.join(", ")}`);
    const preview = rel.channel === "unsigned-preview";
    const previewRevision = previewRevisionFromUrl(version, rel.release_url);
    if (releaseUrls.has(rel.release_url)) errors.push(`${rp}.release_url: duplicate release`);
    releaseUrls.add(rel.release_url);
    if (typeof rel.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rel.date) || Number.isNaN(Date.parse(rel.date))) {
      errors.push(`${rp}.date: must be YYYY-MM-DD`);
    }
    if (typeof rel.source_commit !== "string" || !/^[0-9a-f]{40}$/.test(rel.source_commit)) {
      errors.push(`${rp}.source_commit: must be a full 40-character lowercase commit SHA`);
    }
    if (preview && !previewRevision) {
      errors.push(`${rp}.release_url: must use the macos-preview-v${version}-<revision> tag`);
    } else if (!preview && rel.release_url !== expectedReleaseUrl(version)) {
      errors.push(`${rp}.release_url: must be ${expectedReleaseUrl(version)}`);
    }
    if (typeof rel.notes !== "string" || rel.notes.trim().length === 0) {
      errors.push(`${rp}.notes: must be a non-empty string`);
    }
    if (!Array.isArray(rel.assets) || rel.assets.length === 0) {
      errors.push(`${rp}.assets: must be a non-empty array`);
      return;
    }

    const architectures = new Set();
    rel.assets.forEach((asset, ai) => {
      const ap = `${rp}.assets[${ai}]`;
      if (!isPlainObject(asset)) {
        errors.push(`${ap}: must be an object`);
        return;
      }
      checkKeys(asset, ASSET_KEYS, ap, errors);
      const fileRe = new RegExp(
        `^RustDB-${version.replace(/[.]/g, "\\.")}-macos-(arm64|x86_64)(-unsigned)?\\.dmg$`,
      );
      const m = typeof asset.filename === "string" ? asset.filename.match(fileRe) : null;
      if (!m) {
        errors.push(`${ap}.filename: must be RustDB-${version}-macos-<arm64|x86_64>[-unsigned].dmg`);
        return;
      }
      if (architectures.has(m[1])) errors.push(`${ap}.filename: duplicate architecture`);
      architectures.add(m[1]);
      const unsignedName = Boolean(m[2]);
      const assetUrl = expectedAssetUrl(version, asset.filename, previewRevision);
      if (asset.url !== assetUrl) {
        errors.push(`${ap}.url: must be ${assetUrl}`);
      }
      if (asset.os !== "macos") errors.push(`${ap}.os: must be "macos"`);
      if (!ARCHITECTURES.includes(asset.architecture)) {
        errors.push(`${ap}.architecture: unsupported (allowed: ${ARCHITECTURES.join(", ")})`);
      } else if (asset.architecture !== m[1]) {
        errors.push(`${ap}.architecture: does not match filename (${m[1]})`);
      }
      if (typeof asset.min_os !== "string" || !/^\d{2}\.\d+(\.\d+)?$/.test(asset.min_os)) {
        errors.push(`${ap}.min_os: must be a macOS version like 12.0`);
      }
      if (!Number.isSafeInteger(asset.bytes) || asset.bytes <= 0) {
        errors.push(`${ap}.bytes: must be a positive integer`);
      }
      if (typeof asset.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(asset.sha256)) {
        errors.push(`${ap}.sha256: must be 64 lowercase hex characters`);
      } else if (/^(.)\1{15}/.test(asset.sha256) || new Set(asset.sha256).size < 8) {
        errors.push(`${ap}.sha256: looks like a placeholder, not a computed digest`);
      }
      if (!SIGNING.includes(asset.signing)) errors.push(`${ap}.signing: must be one of ${SIGNING.join(", ")}`);
      if (!NOTARIZATION.includes(asset.notarization)) {
        errors.push(`${ap}.notarization: must be one of ${NOTARIZATION.join(", ")}`);
      }
      if (asset.notarization === "accepted" && asset.signing !== "developer-id") {
        errors.push(`${ap}: notarization "accepted" requires signing "developer-id"`);
      }
      if (unsignedName !== (asset.signing !== "developer-id")) {
        errors.push(`${ap}.filename: "-unsigned" suffix must be used exactly when signing is not developer-id`);
      }
      if ((rel.channel === "stable" || rel.channel === "prerelease") &&
        !(asset.signing === "developer-id" && asset.notarization === "accepted")) {
        errors.push(`${ap}: ${rel.channel} releases require developer-id signing and accepted notarization`);
      }
      if (preview && !(asset.signing === "ad-hoc" && asset.notarization === "not-submitted")) {
        errors.push(`${ap}: developer previews require ad-hoc signing and no notarization submission`);
      }
      const verification = asset.verification;
      const verificationUrl = `${assetUrl}.verification.json`;
      const relRecord = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\.json$/;
      if (typeof verification !== "string" ||
        !(verification === verificationUrl || (relRecord.test(verification) && !verification.includes("..")))) {
        errors.push(`${ap}.verification: must be ${verificationUrl} or a repository-relative .json record path`);
      }
    });
  });

  return { ok: errors.length === 0, errors };
}

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (d) => hash.update(d))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function parseArgs(argv) {
  const opts = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1];
      if (val === undefined || val.startsWith("--")) throw new Error(`${a} requires a value`);
      opts[key] = val;
      i++;
    } else {
      opts.files.push(a);
    }
  }
  return opts;
}

export async function generateManifest(opts) {
  for (const key of ["version", "channel", "source-commit", "release-url", "notes"]) {
    if (!opts[key]) throw new Error(`--${key} is required`);
  }
  if (opts.files.length === 0) throw new Error("at least one staged .dmg path is required");
  const version = opts.version;
  const previewRevision = previewRevisionFromUrl(version, opts["release-url"]);
  const assets = [];
  for (const file of opts.files) {
    const filename = basename(file);
    let record;
    try {
      record = JSON.parse(readFileSync(`${file}.verification.json`, "utf8"));
    } catch (err) {
      throw new Error(`${filename}: missing or unreadable verification record ${file}.verification.json (${err.message})`);
    }
    if (record.result !== "pass") throw new Error(`${filename}: verification record result is "${record.result}", not "pass"`);
    if (record.dmg !== filename) throw new Error(`${filename}: verification record is for ${record.dmg}`);
    const bytes = statSync(file).size;
    const sha256 = await sha256File(file);
    if (record.sha256 !== sha256 || record.bytes !== bytes) {
      throw new Error(`${filename}: bytes changed since verification (re-run verify.sh on the final DMG)`);
    }
    const url = expectedAssetUrl(version, filename, previewRevision);
    assets.push({
      filename,
      url,
      os: "macos",
      architecture: record.architecture,
      min_os: record.min_os,
      bytes,
      sha256,
      signing: record.signing,
      notarization: record.notarization,
      verification: `${url}.verification.json`,
    });
  }
  assets.sort((a, b) => a.filename.localeCompare(b.filename));
  const release = {
    version,
    channel: opts.channel,
    date: opts.date || new Date().toISOString().slice(0, 10),
    source_commit: opts["source-commit"],
    release_url: opts["release-url"],
    notes: opts.notes,
    assets,
  };
  let base = { schema_version: 1, releases: [] };
  if (opts.base) {
    base = JSON.parse(readFileSync(opts.base, "utf8"));
    const baseCheck = validateManifest(base);
    if (!baseCheck.ok) throw new Error(`--base manifest is invalid:\n  ${baseCheck.errors.join("\n  ")}`);
  }
  const manifest = { schema_version: 1, releases: [release, ...base.releases] };
  const result = validateManifest(manifest);
  if (!result.ok) throw new Error(`generated manifest is invalid:\n  ${result.errors.join("\n  ")}`);
  return manifest;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "validate") {
    if (rest.length !== 1) throw new Error("usage: release-manifest.mjs validate <manifest.json>");
    const manifest = JSON.parse(readFileSync(rest[0], "utf8"));
    const { ok, errors } = validateManifest(manifest);
    if (!ok) {
      console.error(`invalid manifest ${rest[0]}:\n  ${errors.join("\n  ")}`);
      return 1;
    }
    console.log(`valid manifest ${rest[0]} (${manifest.releases.length} release(s))`);
    return 0;
  }
  if (command === "generate") {
    const opts = parseArgs(rest);
    const manifest = await generateManifest(opts);
    const json = `${JSON.stringify(manifest, null, 2)}\n`;
    if (opts.out) writeFileSync(opts.out, json);
    else process.stdout.write(json);
    return 0;
  }
  console.error("usage: release-manifest.mjs <validate <file> | generate [options] <dmg...>>");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err.message}`);
      process.exit(1);
    },
  );
}
