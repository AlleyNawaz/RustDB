// Install & Downloads Hub (/downloads/).

import { codeBlock, escapeHtml, fmtBytes, notice, statusLabel } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";

const architectureNames = { arm64: "Apple Silicon", x86_64: "Intel" };
const channelNames = { stable: "Stable", prerelease: "Official prerelease", "unsigned-preview": "Developer preview" };
const signingNames = { unsigned: "Unsigned", "ad-hoc": "Ad hoc", "developer-id": "Apple Developer ID" };

function renderAsset(release, asset) {
  const architecture = `${architectureNames[asset.architecture]} (${asset.architecture})`;
  const verification = asset.verification.startsWith("https://")
    ? asset.verification
    : `${REPO_URL}/blob/${release.source_commit}/${asset.verification}`;
  return `<article class="download-asset">
    <h4>${architecture}</h4>
    <p class="meta">Targets macOS ${escapeHtml(asset.min_os)}+ · ${fmtBytes(asset.bytes)} · ${signingNames[asset.signing]} · ${
      asset.notarization === "accepted" ? "Notarized" : "Not Apple-notarized"
    }</p>
    <p><a class="btn btn-primary btn-sm" href="${escapeHtml(asset.url)}">Download for ${architectureNames[asset.architecture]}</a></p>
    ${codeBlock({ code: asset.sha256, label: "SHA-256" })}
    <p class="meta"><a href="${escapeHtml(verification)}">DMG verification</a>${release.channel === "unsigned-preview"
      ? ` · <a href="${escapeHtml(asset.url)}.install-test.txt">Install and launch tests</a>` : ""}</p>
  </article>`;
}

function renderRelease(release) {
  const tag = release.release_url.split("/").at(-1);
  const preview = release.channel === "unsigned-preview";
  return `<section class="download-release" aria-labelledby="release-${tag}">
    <h3 id="release-${tag}">RustDB ${release.version}${preview ? ` Preview ${tag.split("-").at(-1)}` : ""}</h3>
    <p class="meta">${channelNames[release.channel]} · <time datetime="${release.date}">${release.date}</time> · <a href="${
      release.release_url
    }">GitHub release</a> · <a href="${release.assets[0].url.replace(/[^/]+$/, "SHA256SUMS")}">SHA256SUMS</a> · <a href="${REPO_URL}/commit/${release.source_commit}">Source commit</a></p>
    <p>${escapeHtml(release.notes)}</p>
    <div class="dl-arch-grid">
      ${release.assets.map((asset) => renderAsset(release, asset)).join("\n")}
    </div>
  </section>`;
}

export function renderDownloads({ site, releases, wasmSizeKb = "396 KB" }) {
  const previews = releases.filter((release) => release.channel === "unsigned-preview");
  const official = releases.filter((release) => release.channel !== "unsigned-preview");

  const content = `<section class="page-head">
  <div class="container">
    <span class="kicker">Distribution · Engine ${escapeHtml(site.engineVersion)}</span>
    <h1>Install RustDB</h1>
    <p class="lead">Get RustDB for macOS, build the CLI and Studio server from source, or run SQL in your browser.</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="#${official.length ? "official" : "developer-preview"}">Choose macOS architecture</a>
      <a class="btn btn-secondary" href="/playground/">Open browser playground</a>
    </div>
  </div>
</section>

<div class="container page-body">
  <div class="dl-grid">
    <section class="dl-panel" aria-labelledby="macos">
      <h2 id="macos">RustDB for macOS</h2>
      <p>RustDB.app runs the bundled native Rust database server on <code>127.0.0.1</code> and opens Studio in your browser. The app also includes <code>rustdb-cli</code> and stores databases in <code>~/Library/Application Support/RustDB/</code>.</p>
      <p>Check <strong>Apple menu &gt; About This Mac</strong>. Choose Apple Silicon (<code>arm64</code>) if you see an Apple chip, or Intel (<code>x86_64</code>) if you see an Intel processor.</p>

      <h2 id="developer-preview">Developer Preview</h2>
      ${notice({
        kind: "warning",
        title: "Not Apple-notarized",
        html: `<p>RustDB.app carries an ad-hoc signature. macOS may warn about or block the app on first launch.</p>`,
      })}
      ${previews.length ? previews.map(renderRelease).join("\n") : `<p>No developer preview DMG has been published yet. See the <a href="${ROUTES.install}#local-dmg">local packaging instructions</a>.</p>`}
      <ol>
        <li>Download from this page or the linked GitHub release. Before opening the DMG, run <code>shasum -a 256 &lt;filename.dmg&gt;</code> and compare its digest with the published SHA-256.</li>
        <li>Open the DMG, drag <strong>RustDB.app</strong> to <strong>Applications</strong>, eject the disk image, then open the installed app.</li>
        <li>If macOS cannot verify the developer and you trust the verified download, follow <a href="https://support.apple.com/en-us/102445">Apple’s per-app Open Anyway instructions</a> in <strong>System Settings &gt; Privacy &amp; Security</strong> if offered. Keep Gatekeeper enabled. Stop if macOS reports damage or malware.</li>
      </ol>

      <h2 id="official">Official Notarized Release</h2>
      ${official.length ? official.map(renderRelease).join("\n") : `<p>The official channel awaits Apple Developer ID signing and notarization credentials. Optional contributions toward the $99 Apple Developer Program fee are accepted on the <a href="/support/">Support RustDB</a> page.</p>`}
      <p class="meta"><a href="/release-manifest.json">Release manifest (JSON)</a> · <a href="${REPO_URL}/releases">GitHub Releases</a> · <a href="${REPO_URL}/actions/workflows/macos-package.yml">CI preview builds</a> · <a href="${REPO_URL}/blob/${escapeHtml(
        site.commit
      )}/docs/internal/product-overhaul/RELEASE.md">Packaging &amp; signing workflow</a></p>
    </section>

    <div class="stack">
      <section class="dl-panel" aria-labelledby="source-build">
        <div class="rm-item-top">
          ${statusLabel("supported", "Available today")}
          <span class="meta mono">Rust 1.85+ · Edition 2024</span>
        </div>
        <h2 id="source-build">Build from source</h2>
        <p>With Git and a stable Rust toolchain installed, build and verify the native CLI and loopback Studio server using the locked dependency graph.</p>
        ${codeBlock({
          lang: "bash",
          label: "macOS or Linux",
          code: `git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked
./target/release/rustdb-cli --version
./target/release/rustdb-cli doctor
./target/release/rustdb-server --version`,
        })}
        <p class="meta"><a href="${ROUTES.install}">Installation guide</a> · <a href="${ROUTES.quickstart}">First query quickstart</a> · <a href="${ROUTES.localServer}">Start Studio server</a></p>
      </section>

      <section class="dl-panel" aria-labelledby="browser-sandbox">
        <div class="rm-item-top">
          ${statusLabel("supported", "Zero install")}
          <span class="meta mono">${escapeHtml(wasmSizeKb)} pure-Rust WASM</span>
        </div>
        <h2 id="browser-sandbox">Browser playground</h2>
        <p>Run the compiled pure-Rust engine directly inside your browser tab with IndexedDB persistence and <code>.rdb</code> export/import.</p>
        <p><a class="btn btn-secondary btn-sm" href="/playground/">Launch browser playground</a></p>
      </section>

      <section class="dl-panel" aria-labelledby="package-archive">
        <h2 id="package-archive">Local binary archive</h2>
        <p>Package <code>rustdb-cli</code>, <code>rustdb-server</code>, licenses, and a <code>SHA256SUMS</code> file into <code>dist-release/</code>:</p>
        ${codeBlock({ lang: "bash", label: "Archive script", code: "./scripts/package-release.sh" })}
      </section>
    </div>
  </div>

  <section class="section" aria-labelledby="support-notarization">
    <div class="support-callout">
      <div>
        <span class="kicker">Independent Funding · 150 USDT Initial Target</span>
        <h2 id="support-notarization">Why the official Apple-notarized macOS release needs funding</h2>
        <p>The macOS signing and notarization scripts are already written, but publishing Developer ID signed and Apple-notarized disk images requires an annual $99 Apple Developer Program membership. Contributions toward our 150 USDT goal ($99 membership plus up to $51 for a dedicated domain and project expenses) help remove this release blocker. RustDB source builds, Developer Preview DMGs, documentation, and the Browser Playground remain free and unrestricted.</p>
      </div>
      <div class="support-callout-actions">
        <a class="btn btn-primary btn-sm" href="/support/">Support RustDB</a>
      </div>
    </div>
  </section>
</div>`;

  return renderLayout({
    title: "Downloads",
    description:
      "Install RustDB via macOS native app builds, build the CLI and Studio server from source with Cargo, or launch the browser WebAssembly playground.",
    path: "/downloads/",
    activeNav: "downloads",
    content,
    site,
  });
}
