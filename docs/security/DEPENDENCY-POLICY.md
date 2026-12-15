# Dependency and Supply-Chain Policy

RustDB minimizes third-party dependencies across both its Rust engine and its static web toolchain. Every external package is locked in version control (`Cargo.lock` and `package-lock.json`) and audited automatically in CI.

## Rust Dependency Controls

- **Zero unnecessary runtime crates.** `rustdb-engine` depends only on `serde`, `serde_json`, `fs2`, and `thiserror`. `rustdb-wasm` adds `wasm-bindgen` and `js-sys`.
- **Locked builds.** CI and release workflows always build with `cargo ... --locked` so builds cannot silently resolve unreviewed crate versions.
- **Policy enforcement via `deny.toml` (`cargo-deny`).**
  - `yanked = "deny"`: yanked crates fail CI immediately (for example, `serde 1.0.229` was upgraded to `1.0.230` during the security audit).
  - Strict license allowlist matching only the four encountered permissive licenses: `MIT`, `Apache-2.0`, `BSD-3-Clause`, and `Unicode-3.0`.
  - `wildcards = "deny"`: wildcard version requirements are prohibited.
  - `unknown-registry = "deny"` and `unknown-git = "deny"`: only official crates.io packages are allowed.
- **Advisory scanning.** `.github/workflows/security.yml` runs `cargo-audit audit --deny warnings`, `cargo-deny check`, and `osv-scanner scan source --lockfile Cargo.lock --lockfile package-lock.json` on every push, pull request, and weekly schedule.

## JavaScript and Browser Asset Controls

- **Zero third-party runtime CDN scripts.** Every script, stylesheet, SVG logo, and WebAssembly binary is built locally and served same-origin from `dist/`.
- **Minimal npm footprint.** `package.json` contains only build/verification tools (`esbuild`, `qrcode`, `jsqr`, `pngjs`, `three`, `markdown-it`, `highlight.js`) locked in `package-lock.json` and installed with `npm ci --include=dev`.
- **Automated vulnerability checks.** CI runs `npm audit --audit-level=moderate` and `npm audit --omit=dev --audit-level=low`, plus `osv-scanner` against `package-lock.json`.

## Software Bill of Materials (SBOM)

RustDB includes a zero-dependency deterministic CycloneDX 1.5 JSON generator at `scripts/security/generate-sbom.mjs`:

```bash
node scripts/security/generate-sbom.mjs --out /tmp/rustdb-sbom.cdx.json --check
```

It inventories all locked Rust crates from `Cargo.lock` (with SHA-256 digests where published) and all locked npm packages from `package-lock.json` (with SHA-512 integrity digests and SPDX licenses). `.github/workflows/security.yml` generates, validates, and uploads the SBOM artifact on every run.

## GitHub Actions Supply-Chain Rules

- Every external GitHub Action across `.github/workflows/` (`ci.yml`, `security.yml`, `macos-package.yml`, `release.yml`) is pinned to an immutable 40-character commit SHA.
- Checkout steps set `persist-credentials: false`.
- Default workflow token permissions are restricted to `contents: read`; write permissions are granted only inside release jobs that create draft GitHub Releases or attestations.
- Security scanner binaries downloaded in `.github/workflows/security.yml` (`cargo-audit`, `cargo-deny`, `osv-scanner`, `gitleaks`) are verified against pinned SHA-256 checksums before execution.
