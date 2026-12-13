import { codeBlock, escapeHtml, fmtBytes, notice } from "../lib/html.mjs";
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
  return `<article class="download-asset prose">
    <h3>${architecture}</h3>
    <p class="meta">macOS ${escapeHtml(asset.min_os)} or later · ${fmtBytes(asset.bytes)} · ${signingNames[asset.signing]} · ${asset.notarization === "accepted" ? "Notarized" : "Not submitted for notarization"}</p>
    <p><a class="btn btn-secondary" href="${escapeHtml(asset.url)}">Download ${escapeHtml(asset.filename)}</a></p>
    ${codeBlock({ code: asset.sha256, label: "SHA-256" })}
    <p><a href="${escapeHtml(verification)}">View verification record</a></p>
  </article>`;
}

function renderRelease(release) {
  return `<section class="download-release" aria-labelledby="release-${release.version}">
    <h2 id="release-${release.version}">RustDB ${release.version}</h2>
    <p class="meta">${channelNames[release.channel]} · <time datetime="${release.date}">${release.date}</time> · <a href="${release.release_url}">GitHub release</a> · <a href="${REPO_URL}/commit/${release.source_commit}">Source commit</a></p>
    <p>${escapeHtml(release.notes)}</p>
    ${release.assets.map((asset) => renderAsset(release, asset)).join("\n")}
  </section>`;
}

export function renderDownloads({ site, releases }) {
  const hasSignedRelease = releases.some((release) => release.channel !== "unsigned-preview");
  const content = `<section class="page-head">
  <div class="container">
    <h1>Downloads</h1>
    <p class="lead">${hasSignedRelease ? "Download RustDB for macOS, build the CLI and Studio server from source, or try SQL in your browser." : "Build the RustDB CLI and Studio server from source or try SQL in your browser."}</p>
    <div class="btn-row page-meta">
      <a class="btn btn-primary" href="#${hasSignedRelease ? "macos" : "source-build"}">${hasSignedRelease ? "Find a macOS download" : "Build from source"}</a>
      <a class="btn btn-secondary" href="/playground/">Open browser playground</a>
    </div>
  </div>
</section>

<div class="container page-body">
  <div class="prose">
    <h2 id="macos">macOS installer</h2>
    ${hasSignedRelease ? `<p>The DMG contains <code>RustDB.app</code>, which opens Studio in your browser, and the RustDB CLI. Choose Apple Silicon or Intel using <strong>Apple menu &gt; About This Mac</strong>.</p>` : notice({
      title: "Signed and notarized DMG pending",
      html: `<p>Apple Silicon and Intel preview packages build in GitHub Actions. A public signed installer requires Apple Developer ID signing and notarization.</p>`,
    })}
    <p><a href="/release-manifest.json">Release manifest (JSON)</a> · <a href="${REPO_URL}/releases">GitHub Releases</a></p>
  </div>
  ${releases.map(renderRelease).join("\n")}
  ${releases.length ? `<div class="prose"><p>To verify a downloaded DMG, run <code>shasum -a 256</code> with its filename and compare the result with the SHA-256 above.</p></div>` : ""}

  <div class="prose">
    <h2 id="source-build">Build from source</h2>
    <p>With Git and a stable Rust toolchain installed, build and verify the native CLI and Studio server.</p>
    ${codeBlock({ lang: "bash", label: "macOS or Linux", code: `git clone ${REPO_URL}.git
cd RustDB
cargo build --release --workspace --locked
./target/release/rustdb-cli --version
./target/release/rustdb-cli doctor
./target/release/rustdb-server --version` })}
    <p><a href="${ROUTES.install}">Installation guide</a> · <a href="${ROUTES.quickstart}">Run your first query</a> · <a href="${ROUTES.localServer}">Start the Studio server</a></p>

    <h2 id="package-archive">Build a local archive</h2>
    <p>Package the CLI and Studio server with license notices and a SHA-256 checksum file. The script writes to <code>dist-release/</code>.</p>
    ${codeBlock({ lang: "bash", code: "./scripts/package-release.sh" })}
    <p>For a locally built macOS app or DMG, see the <a href="${REPO_URL}/blob/${site.commit}/docs/internal/product-overhaul/RELEASE.md">macOS packaging instructions</a>.</p>
  </div>
</div>`;

  return renderLayout({
    title: "Downloads",
    description: "Find RustDB macOS release artifacts, build RustDB from source with Cargo, or try the browser playground.",
    path: "/downloads/",
    activeNav: "downloads",
    content,
    site,
  });
}
