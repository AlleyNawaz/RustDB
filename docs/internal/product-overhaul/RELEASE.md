# macOS packaging and release

RustDB.app is a native Swift/AppKit launcher for the bundled Rust server and CLI. It runs the real database engine, starts Studio on loopback, and opens the workbench in the default browser. Both channels use the same application and storage format.

The launcher finds bundled executables and Studio assets through the app bundle. On first launch it creates an empty database at `~/Library/Application Support/RustDB/studio.rdb` using the bundled CLI. Logs go in `~/Library/Logs/RustDB/`. Replacing or removing the app leaves the database in place. Quit Studio before using the CLI on that same database because the server holds its single-writer lock.

## Developer Preview

[The developer preview workflow](../../../.github/workflows/macos-package.yml) runs on relevant pushes and pull requests. Its two native jobs use `macos-15` for Apple Silicon and `macos-15-intel` for Intel. Each job builds from the locked workspace, ad-hoc signs the app and its helpers, builds the DMG, verifies the signature and bundled components, then mounts the image and tests the installed app. The install test launches the app, checks that it creates an empty database, writes SQL through the Studio API, exercises the bundled CLI, and verifies the data after a full quit and relaunch. It also checks port and database lock conflicts. The macOS 12.0 deployment target is checked in the binaries. The test reports record the actual macOS versions used.

To publish from `main`, dispatch the workflow with an unused positive revision. It publishes only after both architecture jobs pass and the install reports match the final disk image hashes. Leave the revision blank to produce CI artifacts only.

```bash
gh workflow run macos-package.yml --ref main -f preview_revision=1
```

The workflow creates a GitHub prerelease tagged `macos-preview-v<workspace-version>-<revision>`. For each architecture it attaches the DMG, JSON verification record, and install test report, plus one shared `SHA256SUMS` and `release-manifest.json`. The `-unsigned.dmg` filename distinguishes the preview. The app inside carries an ad-hoc signature and has not been submitted to Apple for notarization.

### Verify and install the preview

1. Download the DMG and `SHA256SUMS` from the [RustDB GitHub release](https://github.com/AlleyNawaz/RustDB/releases) or follow the links on the [downloads page](https://rustdb.vercel.app/downloads/#developer-preview). Check **Apple menu > About This Mac** for Apple Silicon (`arm64`) or Intel (`x86_64`).
2. Run `shasum -a 256 <filename.dmg>` and compare the result to the matching entry in `SHA256SUMS`. Open the verified DMG, drag RustDB.app into Applications, eject the DMG, then open the installed app.
3. macOS may warn that it cannot verify the developer. If you trust the verified download, follow [Apple’s instructions](https://support.apple.com/en-us/102445) for the per-app **Open Anyway** button in **System Settings > Privacy & Security**, if offered. Keep Gatekeeper enabled. Stop if macOS reports damage or malware.

### Build and test the preview locally

Requires Rust, a macOS toolchain that supports the selected architecture, and a GUI session for the install test.

```bash
arch="$(uname -m)"
scripts/macos/build-app.sh "$arch"
scripts/macos/sign.sh "$arch" --ad-hoc
scripts/macos/build-dmg.sh "$arch"
scripts/macos/verify.sh "$arch"
scripts/macos/install-test.sh "$arch"
```

The DMG and its verification record are under `dist-release/macos/`. The install test writes `dist-release/macos/<arch>/install-test.txt` and uses temporary data and logs. Some Apple Silicon Command Line Tools installations lack the Intel Swift compatibility libraries for macOS 12.0. Use the native Intel workflow for the Intel build in that case.

## Official Notarized Release

[The official release workflow](../../../.github/workflows/release.yml) is opt-in. It uses official `v<workspace-version>` tags. Once enabled, it checks all seven environment secrets, imports the signing identity into a temporary keychain, and signs the helpers and app with Developer ID Application, hardened runtime, and an Apple timestamp. It notarizes and staples the app before packaging it, then signs, notarizes and staples the DMG. Apple must return `Accepted` for both submissions. The workflow verifies both architectures, hashes the stapled bytes, generates provenance attestations, and creates a draft GitHub release for review.

### Configure the seven GitHub secrets

In the repository, open **Settings > Environments > release**. Keep the required reviewer and restrict allowed deployments to tags matching `v*`. Add all seven values under **Environment secrets** using **Add environment secret**. Enter multiline files as single-line base64, and enter passwords and identifiers as their original text. Keep credential files and values outside the repository.

Create a [Developer ID Application certificate](https://developer.apple.com/help/account/certificates/create-developer-id-certificates) with the Apple Developer account. On the Mac that holds the private key, [export the identity as a password-protected PKCS#12 file](https://developer.apple.com/documentation/xcode/sharing-your-teams-signing-certificates). In App Store Connect, go to **Users and Access > Integrations > App Store Connect API** and create a [team API key](https://developer.apple.com/documentation/AppStoreConnectAPI/creating-api-keys-for-app-store-connect-api) with permission to submit notarizations. Download the private `.p8` file and record its Key ID and Issuer ID. Individual API keys cannot be used with `notarytool`.

| Environment secret | Value and setup |
|---|---|
| `MACOS_CERT_P12_BASE64` | Base64 of the exported `.p12` containing the Developer ID Application certificate and its private key. Use the command below. |
| `MACOS_CERT_PASSWORD` | The password you chose when exporting the `.p12`. Enter that password directly. |
| `MACOS_SIGNING_IDENTITY` | The exact Developer ID Application name, including the Team ID, or the SHA-1 fingerprint listed by `security find-identity -v -p codesigning` on the exporting Mac. Use the matching Developer ID Application entry. |
| `MACOS_KEYCHAIN_PASSWORD` | A dedicated random password for the temporary CI keychain. Use the command below. |
| `APPLE_API_KEY_P8_BASE64` | Base64 of the App Store Connect team private key. Use the command below. |
| `APPLE_API_KEY_ID` | Copy the Key ID shown for the team key in App Store Connect. |
| `APPLE_API_ISSUER_ID` | Copy the Issuer ID shown on the App Store Connect API page for the same team. |

Run these commands from the RustDB checkout with the actual paths to the credential files. To enter any of the text values via a masked prompt, run `gh secret set NAME --env release` with the corresponding name.

```bash
openssl base64 -A -in /path/to/DeveloperID.p12 | gh secret set MACOS_CERT_P12_BASE64 --env release
openssl rand -hex 32 | gh secret set MACOS_KEYCHAIN_PASSWORD --env release
openssl base64 -A -in /path/to/AuthKey.p8 | gh secret set APPLE_API_KEY_P8_BASE64 --env release
```

### Enable and publish an official release

1. After the seven environment secrets are present, set the **repository Actions variable** `ENABLE_NOTARIZED_MACOS_RELEASE` to `true` in **Settings > Secrets and variables > Actions > Variables**. Leave the variable unset until the credentials are ready.
2. Create and push the official version tag from the intended commit on `main`. It must equal the version in `Cargo.toml` prefixed with `v`. For an existing tag, re-run from that ref with `gh workflow run release.yml --ref vX.Y.Z` so GitHub applies the tag’s environment policy.
3. Approve the protected `release` environment and wait for the draft. Download the two DMGs and check `shasum -a 256 -c SHA256SUMS`, `gh attestation verify <filename.dmg> --repo AlleyNawaz/RustDB`, and `xcrun stapler validate <filename.dmg>`. Install the browser-downloaded app on clean macOS systems and verify first launch with Gatekeeper enabled before publishing the draft.
4. Publish the draft and update the site manifest with the checks below.

## Add published downloads to the website

Download the release manifest, checksums, and DMGs from the published GitHub release. Verify the downloaded bytes with `shasum -a 256 -c SHA256SUMS`. Confirm the tag and architecture-specific downloads are public, then copy the verified release entry into `site/data/release-manifest.json`. Run `node scripts/release/release-manifest.mjs validate site/data/release-manifest.json` and commit the updated manifest to `main` for Vercel. The site renders only entries from that manifest.

The generator uses each DMG's passing verification record for architecture, minimum OS, signing and notarization. It recomputes the DMG hash and byte size. The validator binds download URLs to the exact GitHub release tag and requires Developer ID signing and accepted notarization for official downloads. Preview and official entries can reference the same engine version because the tags differ. Publish fixes under a new preview revision or official version so existing checksums continue to identify their original files.
