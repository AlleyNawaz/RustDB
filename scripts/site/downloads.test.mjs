import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { expectedAssetUrl, expectedReleaseUrl, validateManifest } from "../release/release-manifest.mjs";
import { renderDownloads } from "../../site/pages/downloads.mjs";

const site = { engineVersion: "0.1.0", formatLabel: "RUSTDB01 v1", commit: "a".repeat(40), commitShort: "aaaaaaa" };

test("empty manifest renders source installation and no DMG link", () => {
  const html = renderDownloads({ site, releases: [] });
  assert.match(html, /No developer preview DMG has been published yet/);
  assert.match(html, /official channel awaits Apple Developer ID signing and notarization credentials/);
  assert.match(html, /cargo build --release --workspace --locked/);
  assert.doesNotMatch(html, /href="[^"]+\.dmg"/);
});

test("published macOS assets render the manifest's architecture, checksum, and verification record", () => {
  const version = "1.2.3";
  const filename = `RustDB-${version}-macos-arm64.dmg`;
  const url = expectedAssetUrl(version, filename);
  const sha256 = createHash("sha256").update("test fixture").digest("hex");
  const manifest = {
    schema_version: 1,
    releases: [{
      version,
      channel: "stable",
      date: "2026-12-13",
      source_commit: site.commit,
      release_url: expectedReleaseUrl(version),
      notes: "Test fixture for published download rendering.",
      assets: [{
        filename,
        url,
        os: "macos",
        architecture: "arm64",
        min_os: "12.0",
        bytes: 2048,
        sha256,
        signing: "developer-id",
        notarization: "accepted",
        verification: expectedAssetUrl(version, `${filename}.verification.json`),
      }],
    }],
  };
  const validation = validateManifest(manifest);
  assert.equal(validation.ok, true, validation.errors.join("\n"));
  const html = renderDownloads({ site, releases: manifest.releases });
  assert.ok(html.includes(`href="${url}"`));
  assert.ok(html.includes(sha256));
  assert.ok(html.includes(`${filename}.verification.json`));
  assert.match(html, /Apple Silicon \(arm64\)/);
  assert.match(html, /Targets macOS 12\.0\+ · 2 KB · Apple Developer ID · Notarized/);
  assert.doesNotMatch(html, /official channel awaits/);

  const previewFilename = `RustDB-${version}-macos-arm64-unsigned.dmg`;
  const previewUrl = expectedAssetUrl(version, previewFilename, 1);
  const official = manifest.releases[0];
  const preview = {
    ...official,
    channel: "unsigned-preview",
    release_url: expectedReleaseUrl(version, 1),
    assets: [{
      ...official.assets[0],
      filename: previewFilename,
      url: previewUrl,
      signing: "ad-hoc",
      notarization: "not-submitted",
      verification: `${previewUrl}.verification.json`,
    }],
  };
  const previewHtml = renderDownloads({ site, releases: [preview] });
  assert.match(previewHtml, /Not Apple-notarized/);
  assert.match(previewHtml, /official channel awaits/);
  assert.match(previewHtml, /Keep Gatekeeper enabled/);
  assert.ok(previewHtml.includes(`href="${previewUrl}"`));

  const combined = validateManifest({ schema_version: 1, releases: [preview, official] });
  assert.equal(combined.ok, true, combined.errors.join("\n"));
  const combinedHtml = renderDownloads({ site, releases: [preview, official] });
  assert.ok(combinedHtml.includes(`href="${previewUrl}.install-test.txt"`));
  assert.ok(combinedHtml.includes(`href="${url}"`));
  assert.doesNotMatch(combinedHtml, /official channel awaits/);

  const mislabeled = { ...preview, release_url: official.release_url };
  assert.equal(validateManifest({ schema_version: 1, releases: [mislabeled] }).ok, false);
});
