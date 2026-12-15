# Release and Deployment Security

## Protected Files and Code Ownership

`.github/CODEOWNERS` requires explicit maintainer review (`@AlleyNawaz`) on security-sensitive and financial paths:

- Donation configuration and client code (`site/data/donations.json`, `site/lib/donations.mjs`, `site/scripts/support-client.mjs`, `site/pages/support.mjs`)
- CI/CD workflows and dependency policy (`.github/`, `vercel.json`, `deny.toml`)
- Storage format, filesystem locking, and loopback server (`crates/engine/src/codec.rs`, `crates/engine/src/storage.rs`, `crates/server/src/lib.rs`)
- Browser Wasm worker and storage layer (`site/studio-web/worker.mjs`, `site/studio-web/storage.mjs`)
- Security policy and documentation (`SECURITY.md`, `docs/security/`)

## Web Deployment (`https://rustdb.vercel.app`)

1. **Allowlisted build output.** `scripts/build-web.sh` builds only the static website, documentation portal, and `/playground/` Wasm bundle into `dist/`, and audits `dist/` to reject `.rdb`, `.env`, private files, and Cargo build artifacts. `.vercelignore` excludes `crates/` (other than what build needs), `docs/`, `.github/`, `scripts/security/`, `deny.toml`, and local runtime/backup files from Vercel uploads.
2. **Coherent hashed Wasm manifest.** `site/build.mjs` content-hashes `worker.*.js`, `app.*.js`, `rustdb_wasm.*.js`, and `rustdb_wasm_bg.*.wasm` under `/playground/assets/` and emits `/playground/manifest.json` (`Cache-Control: no-cache`) containing `protocolVersion`, `wasmBytes`, and `wasmSha256`. The browser worker verifies all three before compiling Wasm.
3. **Strict HTTP headers.** `vercel.json` enforces global and worker-scoped CSP (`object-src 'none'`, `frame-ancestors 'none'`, zero `'unsafe-inline'`, zero `'unsafe-eval'`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`.
4. **Donation integrity.** `scripts/site/donations.test.mjs` and `scripts/browser-qa/interactions.mjs` verify that all five supported USDT networks display the exact receiving addresses from `site/data/donations.json`, reject URL/hash overrides, and generate local QR codes whose PNG exports decode independently via `jsQR` back to the exact expected addresses.

## Native macOS Releases

- **Developer preview artifacts** (`.github/workflows/macos-package.yml`): ad-hoc signed previews for `arm64` and `x86_64`, clearly labeled as Developer Preview (unsigned/unnotarized) in `site/data/release-manifest.json` and `/downloads/`.
- **Signed and notarized releases** (`.github/workflows/release.yml`): gated by repository variable `ENABLE_NOTARIZED_MACOS_RELEASE=true`, protected `release` environment secrets, strict tag-to-workspace-version matching, Developer ID signing, Apple notarization, stapling, SHA-256 checksums, and GitHub artifact provenance attestation (`actions/attest-build-provenance`). Official notarized DMGs remain blocked pending funding for Apple Developer Program membership ($99/year).

## Secret Hygiene

- Zero secrets, signing certificates, or API tokens are committed to Git.
- `.github/workflows/security.yml` runs `gitleaks git --redact --no-banner .` across full repository history on every run.
- Production verification on `https://rustdb.vercel.app` is strictly limited to non-destructive, low-volume smoke checks (never fuzzing or stress testing against live infrastructure).
