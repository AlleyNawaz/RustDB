#!/usr/bin/env node
// Deterministic zero-dependency CycloneDX 1.5 JSON SBOM generator for RustDB.
// Parses Cargo.lock and package-lock.json to produce a verifiable component inventory.
//
// Usage:
//   node scripts/security/generate-sbom.mjs --out /tmp/rustdb-sbom.cdx.json [--check]

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const outPath = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : null;
const checkMode = args.includes("--check");

function readGitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function parseCargoLock(content) {
  const packages = [];
  const blocks = content.split(/\n(?=\[\[package\]\])/);
  for (const block of blocks) {
    if (!block.trimStart().startsWith("[[package]]")) continue;
    const getStr = (key) => {
      const m = block.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
      return m ? m[1] : null;
    };
    const name = getStr("name");
    const version = getStr("version");
    const source = getStr("source");
    const checksum = getStr("checksum");
    if (!name || !version) continue;
    const isWorkspace = !source;
    const purl = `pkg:cargo/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
    const component = {
      type: isWorkspace ? "application" : "library",
      "bom-ref": purl,
      name,
      version,
      purl,
      scope: "required",
    };
    if (checksum && /^[0-9a-f]{64}$/i.test(checksum)) {
      component.hashes = [{ alg: "SHA-256", content: checksum.toLowerCase() }];
    }
    if (source) {
      component.externalReferences = [{ type: "distribution", url: source }];
    }
    packages.push(component);
  }
  return packages;
}

function parsePackageLock(jsonText) {
  const lock = JSON.parse(jsonText);
  const components = [];
  const seen = new Set();
  const pkgs = lock.packages || {};
  for (const [pkgPath, meta] of Object.entries(pkgs)) {
    if (!pkgPath) continue; // root project
    const name = meta.name || pkgPath.replace(/^node_modules\//, "").replace(/^.*node_modules\//, "");
    const version = meta.version;
    if (!name || !version) continue;
    const purl = `pkg:npm/${name.startsWith("@") ? name.replace("@", "%40") : encodeURIComponent(name)}@${encodeURIComponent(version)}`;
    if (seen.has(purl)) continue;
    seen.add(purl);
    const component = {
      type: "library",
      "bom-ref": purl,
      name,
      version,
      purl,
      scope: meta.dev ? "optional" : "required",
    };
    if (typeof meta.integrity === "string" && meta.integrity.startsWith("sha512-")) {
      const hex = Buffer.from(meta.integrity.slice("sha512-".length), "base64").toString("hex");
      component.hashes = [{ alg: "SHA-512", content: hex }];
    }
    if (meta.license) {
      component.licenses = [{ license: { id: meta.license } }];
    }
    components.push(component);
  }
  return components;
}

const cargoLockPath = path.join(ROOT, "Cargo.lock");
const packageLockPath = path.join(ROOT, "package-lock.json");
const cargoTomlPath = path.join(ROOT, "Cargo.toml");

const cargoLock = fs.readFileSync(cargoLockPath, "utf8");
const packageLock = fs.readFileSync(packageLockPath, "utf8");
const cargoToml = fs.readFileSync(cargoTomlPath, "utf8");
const versionMatch = cargoToml.match(/\[workspace\.package\][\s\S]*?version\s*=\s*"([^"]+)"/);
const projectVersion = versionMatch ? versionMatch[1] : "0.1.0";

const rustComponents = parseCargoLock(cargoLock);
const npmComponents = parsePackageLock(packageLock);
const allComponents = [...rustComponents, ...npmComponents].sort((a, b) =>
  a.purl.localeCompare(b.purl)
);

const commit = readGitCommit();
const deterministicSerial = crypto
  .createHash("sha256")
  .update(JSON.stringify({ projectVersion, commit, count: allComponents.length, first: allComponents[0]?.purl }))
  .digest("hex");
const uuid = [
  deterministicSerial.slice(0, 8),
  deterministicSerial.slice(8, 12),
  "4" + deterministicSerial.slice(13, 16),
  "8" + deterministicSerial.slice(17, 20),
  deterministicSerial.slice(20, 32),
].join("-");

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  serialNumber: `urn:uuid:${uuid}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [
      {
        vendor: "RustDB",
        name: "rustdb-sbom-generator",
        version: "1.0.0",
      },
    ],
    component: {
      type: "application",
      "bom-ref": `pkg:github/AlleyNawaz/RustDB@${commit}`,
      name: "RustDB",
      version: projectVersion,
      purl: `pkg:github/AlleyNawaz/RustDB@${commit}`,
      licenses: [{ license: { id: "MIT" } }],
    },
  },
  components: allComponents,
};

if (checkMode) {
  if (rustComponents.length < 10) {
    console.error(`SBOM check failed: expected >= 10 Rust packages, found ${rustComponents.length}`);
    process.exit(1);
  }
  if (npmComponents.length < 1) {
    console.error(`SBOM check failed: expected >= 1 npm packages, found ${npmComponents.length}`);
    process.exit(1);
  }
  const serialized = JSON.stringify(sbom, null, 2);
  const parsed = JSON.parse(serialized);
  if (parsed.bomFormat !== "CycloneDX" || parsed.specVersion !== "1.5") {
    console.error("SBOM check failed: invalid CycloneDX header");
    process.exit(1);
  }
}

const json = `${JSON.stringify(sbom, null, 2)}\n`;
if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, json, "utf8");
  console.log(
    `Generated CycloneDX 1.5 SBOM (${rustComponents.length} Rust + ${npmComponents.length} npm = ${allComponents.length} components) -> ${outPath}`
  );
} else {
  process.stdout.write(json);
}
