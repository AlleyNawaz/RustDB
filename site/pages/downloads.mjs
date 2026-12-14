// Install & Downloads Hub (/downloads/).
// Separates verified published macOS DMGs (driven strictly by release-manifest.json),
// local unsigned developer-preview macOS app assembly, Cargo source build, and Browser WASM.

import { codeBlock, escapeHtml, fmtBytes, notice, statusLabel } from "../lib/html.mjs";
import { renderLayout, REPO_URL } from "../lib/layout.mjs";
import { ROUTES } from "../lib/routes.mjs";

const architectureNames = { arm64: "Apple Silicon", x86_64: "Intel" };
const channelNames = { stable: "Stable", prerelease: "Prerelease", "unsigned-preview": "Unsigned preview" };
const signingNames = { unsigned: "Unsigned", "ad-hoc": "Ad hoc", "developer-id": "Apple Developer ID" };

function renderAsset(release, asset) {
  const architecture = `${architectureNames[asset.architecture]} (${asset.architecture})`;
  const verification = asset.verification.startsWith("https://")
    ? asset.verification
    : `${REPO_URL}/blob/${release.source_commit}/${asset.verification}`;
  return `<article class="download-asset">
    <h3>${architecture}</h3>
    <p class="meta">macOS ${escapeHtml(asset.min_os)} or later · ${fmtBytes(asset.bytes)} · ${signingNames[asset.signing]} · ${
      asset.notarization === "accepted" ? "Notarized" : "Not submitted for notarization"
    }</p>
    <p><a class="btn btn-primary btn-sm" href="${escapeHtml(asset.url)}">Download ${escapeHtml(asset.filename)}</a></p>
    ${codeBlock({ code: asset.sha256, label: "SHA-256" })}
    <p class="meta"><a href="${escapeHtml(verification)}">View verification record</a></p>
  </article>`;
}

function renderRelease(release) {
  return `<section class="download-release" aria-labelledby="release-${release.version}">
    <h2 id="release-${release.version}">RustDB ${release.version}</h2>
    <p class="meta">${channelNames[release.channel]} · <time datetime="${release.date}">${release.date}</time> · <a href="${
      release.release_url
    }">GitHub release</a> · <a href="${REPO_URL}/commit/${release.source_commit}">Source commit</a></p>
    <p>${escapeHtml(release.notes)}</p>
    <div class="dl-arch-grid">
      ${release.assets.map((asset) => renderAsset(release, asset)).join("\n")}
    </div>
  </section>`;
}

export function renderDownloads({ site, releases, wasmSizeKb = "396 KB" }) {
  const hasSignedRelease = releases.some((release) => release.channel !== "unsigned-preview");

  const content = `<section class="page-head">
  <div class="container">
    <span class="kicker">Distribution · Engine ${escapeHtml(site.engineVersion)}</span>
    <h1>Install RustDB</h1>
    <p class="lead">${
      hasSignedRelease
        ? "Download the verified RustDB macOS app, compile the CLI and Studio server from source with Cargo, or evaluate SQL immediately in WebAssembly."
        : "Build the native RustDB CLI and Studio server from source, assemble the local macOS preview DMG, or try SQL immediately in your browser."
    }</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="#${hasSignedRelease ? "macos" : "source-build"}">${
        hasSignedRelease ? "Choose macOS architecture" : "Build from source"
      }</a>
      <a class="btn btn-secondary" href="/playground/">Open browser playground</a>
    </div>
  </div>
</section>

<div class="container page-body">
  <div class="dl-grid">
    <section class="dl-panel" aria-labelledby="macos">
      <div class="rm-item-top">
        ${hasSignedRelease ? statusLabel("released", "Signed & Notarized") : statusLabel("blocked", "Unsigned preview only")}
        <span class="meta mono">macOS 12.0+ · arm64 &amp; x86_64</span>
      </div>
      <h2 id="macos">macOS Native Application (RustDB.app)</h2>
      <p>The native Swift/AppKit launcher supervises the bundled <code>rustdb-server</code> on loopback <code>127.0.0.1</code>, opens RustDB Studio, and includes <code>rustdb-cli</code>. User databases live in <code>~/Library/Application Support/RustDB/</code> and are never overwritten on upgrade or uninstall.</p>

      ${
        hasSignedRelease
          ? `<p>Choose Apple Silicon or Intel using <strong>Apple menu &gt; About This Mac</strong> or <code>uname -m</code> in Terminal.</p>`
          : notice({
              kind: "warning",
              title: "Signed and notarized DMG pending",
              html: `<p>Apple Silicon (<code>arm64</code>) and Intel (<code>x86_64</code>) unsigned developer-preview DMGs build and pass 44 verification checks in CI. Public signed distribution requires Apple Developer ID signing and notarization credentials, so no unsigned DMG download is hosted here.</p>`,
            })
      }

      <div class="dl-arch-grid">
        <div class="dl-arch-box">
          <h3>Apple Silicon (<code>arm64</code>)</h3>
          <p>Native <code>aarch64-apple-darwin</code> build verified locally on Apple M1 and on GitHub's <code>macos-15</code> runner. Local install, launch, lock, and persistence smoke tests pass.</p>
        </div>
        <div class="dl-arch-box">
          <h3>Intel (<code>x86_64</code>)</h3>
          <p>Native <code>x86_64-apple-darwin</code> build compiled and verified in GitHub Actions on the <code>macos-15-intel</code> runner (no Rosetta emulation claim).</p>
        </div>
      </div>

      ${releases.map(renderRelease).join("\n")}
      ${
        releases.length
          ? `<p class="meta">Verify a downloaded DMG with <code>shasum -a 256 &lt;file.dmg&gt;</code> and compare against the SHA-256 above.</p>`
          : `<details class="disclosure">
        <summary>Build and verify an unsigned developer-preview DMG locally on macOS</summary>
        <div class="stack">
          <p class="meta">Requires macOS with Xcode Command Line Tools and Rust. Output lands in <code>dist-release/macos/</code> with a full JSON verification record.</p>
          ${codeBlock({
            lang: "bash",
            label: "macOS local preview DMG",
            code: `scripts/macos/build-app.sh arm64
scripts/macos/sign.sh arm64
scripts/macos/build-dmg.sh arm64
scripts/macos/verify.sh arm64`,
          })}
        </div>
      </details>`
      }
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
