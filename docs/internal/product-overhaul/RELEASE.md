# macOS packaging and release

Status as of 2026-12-13. This file covers the macOS DMG packaging and the GitHub release automation. Every result below comes from a command that was actually run. No Developer ID identity exists on the build machine, so **no signed or notarized artifact has been produced yet**.

## Decision

**RustDB.app is a small native launcher around the existing local web Studio.** A single-file Swift/AppKit program ([main.swift](../../../packaging/macos/launcher/main.swift), compiled with `swiftc`, no Xcode project, no third-party frameworks) supervises the bundled `rustdb-server` and opens the real workbench UI in the default browser.

Why: the web workbench and loopback server already exist and are tested (Host/Origin guard, anti-CSRF token, single-writer lock, atomic persistence). A native rewrite of the UI would duplicate all of that. A webview wrapper would add a second rendering surface to test. The launcher adds only what a Mac user needs: no Terminal, a stable data location, a free port, visible process state, and a clean shutdown.

## Bundle layout

```
RustDB.app/Contents/
  Info.plist            io.github.alleynawaz.rustdb, version from [workspace.package], LSMinimumSystemVersion 12.0
  MacOS/RustDB          Swift launcher
  Helpers/rustdb-server Rust, signed as nested code (identifier ...rustdb.server)
  Helpers/rustdb-cli    Rust (identifier ...rustdb.cli)
  Resources/web/        index.html, app.js, styles.css, transport.js (the only files native mode serves; web/wasm is not bundled)
  Resources/LICENSE, THIRD_PARTY_NOTICES.md
```

The launcher finds everything through `Bundle.main` and never uses the working directory. The bundle and the mounted DMG are never written to: the install test checks the signature again after every run.

## Runtime behaviour

| Item | Behaviour |
|---|---|
| Data | `~/Library/Application Support/RustDB/studio.rdb`. If the file is missing, first launch creates it **empty** with `rustdb-cli create`. Existing files are never moved, replaced or deleted. |
| Sample data | Only when the user clicks "Use Sample University Database" and confirms. It is written to a separate `sample-university.rdb` with `rustdb-cli seed`. |
| Logs | `~/Library/Logs/RustDB/launcher.log` and `server.log`, kept apart from data. |
| Port | Prefers 127.0.0.1:3030, then probes 3031–3049, then asks the OS for a free port. If the bind races, it retries up to 5 times. |
| Window | Status (Starting / Running at URL / Stopped / Failed + stderr excerpt), database path, Open Studio, Stop/Start (Restart after a failure), Reveal Database in Finder, sample database toggle, CLI path + Copy Path, "Install Link in ~/.local/bin…" (explicit, confirmed, no sudo, no PATH or shell edits, never overwrites a non-symlink), Open Logs Folder. Warns when the app runs from the DMG or an App Translocation path. |
| Quit | SIGINT to the child, SIGTERM after 5 s, SIGKILL after 3 more s. Only the child the launcher started is ever signalled. SIGTERM/SIGINT/SIGHUP sent to the launcher go through the same quit path. |
| Failures | Lock conflict: a clear "already open in another RustDB process" message. Crash: Failed state, stderr excerpt, Restart button. |
| Orphans | The launcher records the child pid and helper path in `launcher-server.json`. If the launcher is SIGKILLed, the server keeps running. On the next launch the old process gets SIGINT, but only if that pid is still running the exact recorded helper executable (checked with `proc_pidpath` + `realpath`). |
| Not included | No login items, daemons, privileged helpers, telemetry or auto-update. |
| Test hooks | `RUSTDB_STUDIO_DATA_DIR`, `RUSTDB_STUDIO_LOG_DIR`, `RUSTDB_STUDIO_NO_BROWSER=1`, used by `install-test.sh` through `open --env` so tests do not touch real user data. |

Upgrade: replace RustDB.app. Data and logs live outside the bundle and stay untouched. Uninstall: quit, then drag RustDB.app to the Trash. Removing data is a separate manual step (delete `~/Library/Application Support/RustDB`, `~/Library/Logs/RustDB`, and `~/.local/bin/rustdb-cli` if it was created). The DMG README.txt says this.

## Min OS and architectures

- `MACOSX_DEPLOYMENT_TARGET=12.0` is used for both Rust and swiftc. `minos 12.0` is checked on every Mach-O. **12.0 is the build target. The app has only been run on macOS 27.2.1 (arm64).**
- One DMG per architecture, no universal binary.
- **arm64**: built, verified and install-tested locally.
- **x86_64**: the Rust helpers build (`rustup target add x86_64-apple-darwin` succeeded) and passed a CLI + server smoke test under **Rosetta** (create/exec/select, HTML served, lock, clean SIGINT exit). The **app/DMG is BLOCKED locally**: the installed Swift 6.4.2 Command Line Tools ship `libswiftCompatibility*.a` for arm64/arm64e only, so an x86_64 launcher for macOS 12 cannot be linked. `build-app.sh` now fails early and says so. The x86_64 DMG is built on the `macos-15-intel` runner in CI, which has not run yet.

## Artifact states

| Artifact | Built | Developer ID signed | Notarization accepted | Install-tested |
|---|---|---|---|---|
| `RustDB-0.1.0-macos-arm64-unsigned.dmg` (1,396,662 bytes, sha256 `aa980266b76723babbe8c4022339c11c2cce94982b1975ac5680b8f1bdbc1954`) | yes (local) | **no**: ad-hoc + hardened runtime, labelled unsigned developer preview | no (not submitted) | yes, local, not quarantined (see below) |
| x86_64 DMG | no (local toolchain blocked; CI pending) | no | no | no |
| Signed release DMGs | no (no identity or secrets) | no | no | no |

The local arm64 DMG is a dev artifact under `dist-release/` (gitignored). Do not publish it.

## Signing and notarization

- [sign.sh](../../../scripts/macos/sign.sh) signs inside out: helpers, then launcher, then app. Each gets an explicit identifier, `--options runtime`, and `--timestamp` with Developer ID. **No `--deep`. No entitlements**, because none is justified: no JIT, no unsigned executable memory, no library-validation exception, no sandbox, and loopback listening needs no entitlement outside the sandbox. With no identity it signs ad hoc (`-s -`) and records `SIGNING=ad-hoc`; the DMG then gets the `-unsigned` suffix. `--require-developer-id` turns a missing or invalid identity into a hard failure. The identity must be a single valid "Developer ID Application" match.
- [build-dmg.sh](../../../scripts/macos/build-dmg.sh): RustDB.app, an Applications symlink and README.txt, UDZO/HFS+. The DMG is codesigned when the app was Developer ID signed.
- [notarize.sh](../../../scripts/macos/notarize.sh): `xcrun notarytool submit --wait` with an App Store Connect API key (or `NOTARY_KEYCHAIN_PROFILE`). It saves the submit JSON, submission id and notary log under `dist-release/macos/notarization/`, fails on anything other than `Accepted`, then runs `stapler staple` + `stapler validate`. It refuses ad-hoc input. No altool.
- In a release, the app is notarized and stapled first, then the DMG is built, signed, notarized and stapled. The copied app therefore carries its own ticket for offline first launch.

### Release secrets (GitHub environment `release`; names only)

`MACOS_CERT_P12_BASE64`, `MACOS_CERT_PASSWORD`, `MACOS_SIGNING_IDENTITY`, `MACOS_KEYCHAIN_PASSWORD`, `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`. The .p12 should contain the Developer ID Application certificate and its private key. Protect the `release` environment with required reviewers and restrict it to `v*` tags.

## CI workflows

Runner labels were checked against the actions/runner-images README on 2026-12-13: `macos-15` is arm64 and `macos-15-intel` is x64 (`macos-26` / `macos-26-intel` also exist). Actions are pinned to commit SHAs resolved with `gh api`: checkout v7.0.1 `3d3c42e5…`, upload-artifact v7.0.2 `cf430e03…`, download-artifact v8.0.2 `9000827c…`, attest-build-provenance v4.2.2 `4d101475…`. Rust is installed with the runner's preinstalled rustup instead of a third-party action.

- [macos-package.yml](../../../.github/workflows/macos-package.yml): runs on PRs and on pushes to `main` / `overhaul/**`, with path filters and workflow_dispatch. Arm64 + x86_64 matrix: tests, build, ad-hoc sign, DMG, verify, manifest validator self-check. Uploads `RustDB-macos-<arch>-UNSIGNED-developer-preview`. `contents: read`, no secrets, concurrency per ref.
- [release.yml](../../../.github/workflows/release.yml): runs on `v*` tags or workflow_dispatch(tag), and only in `AlleyNawaz/RustDB`. There is no PR trigger and no `pull_request_target`.
  - **preflight**: tag must be `v<semver>` and equal to `v<workspace version>`; the checked-out commit must be the tag commit.
  - **build** (environment `release`, `contents: read`): fails if any secret is missing; temporary keychain; sign `--require-developer-id`; notarize/staple the app; DMG; notarize/staple the DMG; `verify.sh --expect-notarized`. An `if: always()` step deletes the keychain and key files.
  - **attest** (`id-token: write`, `attestations: write`): writes SHA256SUMS after stapling, generates and validates the manifest, and attests DMGs + SHA256SUMS + manifest.
  - **publish** (`contents: write`): re-checks SHA256SUMS on the promoted bytes, refuses if the release already exists, and creates a **draft** with `--verify-tag`.
  - Bytes are built once and promoted, never rebuilt. No step can fall back to an unsigned success.

## Release procedure

1. Bump `[workspace.package] version` in Cargo.toml and update CHANGELOG. Merge to main.
2. `git tag -a vX.Y.Z -m "RustDB X.Y.Z" <commit> && git push origin vX.Y.Z`.
3. Approve the `release` environment. Wait for the draft release.
4. Download a DMG and check `shasum -a 256 -c SHA256SUMS`, `gh attestation verify RustDB-X.Y.Z-macos-arm64.dmg --repo AlleyNawaz/RustDB`, `spctl -a -t open --context context:primary-signature -vv <dmg>`, and `xcrun stapler validate <dmg>`. Install it on a clean Mac account from the downloaded (quarantined) file.
5. Publish the draft by hand. Merge the published release's entry into `site/data/release-manifest.json` only after publishing, because the entry links to the public `/releases/download/vX.Y.Z/...` assets. The site build validates this file before rendering Downloads and serving `/release-manifest.json`.

**Rollback**: never replace or delete published assets. Mark a bad release as such in its notes (or unpublish the draft), fix it, and ship a new version (X.Y.Z+1). The manifest generator refuses to overwrite an existing version (`--base`).

## Release manifest

[release-manifest.mjs](../../../scripts/release/release-manifest.mjs) uses Node with zero dependencies. It exports `validateManifest`, `expectedAssetUrl` and `expectedReleaseUrl`.

`generate` hashes the final DMG bytes. It takes signing, notarization and min_os from each DMG's `.verification.json`, which must be `pass` and must match the current bytes and size.

`validate` rejects:

- missing or unknown fields
- non-semver versions and non-40-hex commits
- release or asset URLs that are not exactly `https://github.com/AlleyNawaz/RustDB/releases/(tag|download)/v<version>/...`
- placeholder or guessed text, `latest/download`, local URLs
- malformed or placeholder sha256 values
- unsupported architectures, or an architecture that does not match the filename
- an `-unsigned` suffix that does not match the signing state
- stable/prerelease assets without developer-id + accepted
- credential-like strings and runner/local paths

`{"schema_version":1,"releases":[]}` is valid, and that is the current truthful state.

## Verification commands

```
scripts/macos/build-app.sh arm64 && scripts/macos/sign.sh arm64
scripts/macos/build-dmg.sh arm64        # hdiutil may need to run outside a sandbox
scripts/macos/verify.sh arm64 [--expect-notarized]   # -> dist-release/macos/<arch>/verification.json (+ <dmg>.verification.json)
scripts/macos/install-test.sh arm64     # GUI session; results in dist-release/macos/arm64/install-test.txt
node scripts/release/release-manifest.mjs validate <file>
```

## Checks executed (2026-12-13, macOS 27.2.1 arm64, rustc 1.100.1, Swift 6.4.2 CLT)

| Check | Result |
|---|---|
| build-app.sh arm64 (lipo arm64 only, system-only linkage, minos 12.0 on all 3 Mach-O) | PASS |
| sign.sh arm64 ad-hoc; codesign --verify --strict app + helpers; flags `adhoc,runtime` | PASS |
| build-dmg.sh arm64; hdiutil verify | PASS (only outside the tool sandbox; `hdiutil create/attach` print deprecation warnings on macOS 27) |
| verify.sh arm64: 42 required checks (plist, assets, arch, linkage, minos, codesign, CLI create/exec, server HTML/status/HTTP write, no-token 403, foreign Host 403, second-server lock, CLI lock, SIGINT exit 0, persistence, doctor) | PASS |
| spctl app / dmg (unsigned) | REJECTED as expected ("no usable signature"), recorded |
| stapler validate | NOT APPLICABLE (not notarized) |
| Install test: DMG → copy to path with spaces, launch with `open` | PASS |
| First launch creates empty studio.rdb, port 3030, one child server, Studio HTML on loopback, `tables: []` | PASS |
| Write via Studio HTTP API; bundled CLI create/exec/select on a scratch DB | PASS |
| Quit via osascript → launcher and child exit; server exit code 0 (SIGINT) | PASS |
| Relaunch → data persisted, DB not recreated | PASS |
| Port conflict (python http.server on 127.0.0.1:3030) → fell back to 3031, UI served | PASS |
| Lock conflict (separate rustdb-server on studio.rdb) → clear failure; other process untouched | PASS |
| SIGKILL launcher → server orphaned; relaunch stops orphan and starts fresh | PASS |
| Bundle signature still valid after all runs; no RustDB processes left | PASS |
| Default-path launch (no test hooks): creates `~/Library/Application Support/RustDB/studio.rdb`, logs in `~/Library/Logs/RustDB`, opens the browser, quit stops the server (exit 0) | PASS |
| Negative: `--require-developer-id` without identity / with unknown identity; notarize.sh without key / on ad-hoc DMG; arch `universal` | PASS (all fail hard) |
| x86_64 helpers built (minos 12.0) and smoke-tested under Rosetta | PASS (Rosetta-translated) |
| x86_64 app/DMG | BLOCKED (local Swift toolchain has no x86_64 back-deploy libs) |
| Developer ID signing, notarization, stapling, Gatekeeper accept | BLOCKED (no identity or credentials) |
| Downloaded/quarantined first launch through Gatekeeper | NOT RUN (local build is not quarantined) |
| Workflow YAML parse (`ruby -ryaml`) both files | PASS. actionlint not installed, not run. Workflows have not run on GitHub yet. |
| Manifest: empty validates; bad sample rejected (8 errors); generate from the real DMG + validate; stable channel with an unsigned DMG rejected | PASS |

## Known limitations

- No app icon (no artwork was supplied).
- If the launcher is force-killed, the server keeps running until the next launch reaps it. This is mitigated, not eliminated.
- The Studio database cannot be used from the CLI while the server holds it (single-writer lock). The window explains this.
- Only tested on macOS 27.2.1 arm64. macOS 12–26 and Intel hardware have not been tested.
- The server's anti-CSRF token is derived from pid + clock (`crates/server/src/lib.rs`, `generate_session_token`), not a CSPRNG. The live token looked like `00000000000122d186c7…`. This is out of scope for packaging and is listed as an open issue for the server owner.
