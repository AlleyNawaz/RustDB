# Product overhaul progress

Branch: `overhaul/product-experience` (upstream `origin/overhaul/product-experience`). Base: `main` @ `6a96184`.

Resume rule: read this file, `AUDIT.md`, and `git log --oneline main..HEAD` before continuing. Do not redo completed rows.

## Completed

| Work | Commit(s) | Push | Checks |
|---|---|---|---|
| Browser QA tools (Vercel-equivalent server, CDP capture) | `b18984e` | pushed | node --check; baseline captures of 8 routes x 2 widths x 2 themes |
| Audit record | `937bd54` | pushed | Note: an early `RELEASE.md` was swept into this commit by a directory-level `git add`; its content equals the later reviewed file. Explicit paths are staged from now on. |
| Benchmark schema, validator, summary, docs | `7db7272` `3977c4e` `190b22c` `ed43d63` | pushed | `node --test scripts/bench/` 49/49; fmt; clippy examples |
| macOS launcher app, DMG, manifest, CI, release workflow | `5b0111f` `a356241` `20ca9e5` `7ab02c8` `75666f6` | pushed | local verify.sh 42/42, install-test.sh 19/19 (arm64); GitHub run 49107616929: arm64 + x86_64 package jobs success |
| Clean benchmark baseline | `707584b` | pushed | run `20261213T120822Z-75666f63917d`, `source_dirty=false`, validator ok |
| Design system + page shell + fonts | `35ebf0d` | pushed | build ok; contrast 56/56; captures of docs at 390/1440 light/dark |
| Search Escape fix + interaction test | `6fe3a85` `efe6865` | pushed | interactions.mjs 29/29 |
| Homepage and product demo | `037032d` `bbdf37f` `9dfb7f9` | pushed | keyboard tabs, verified plan output, Vercel build inputs |
| Roadmap and filters | `bef78a0` `f377776` `6a99206` | pushed | 16 validated milestones, Markdown sync, URL state and filtering |
| Benchmark presentation and filters | `9ad2289` `3f11ee3` | pushed | throughput, latency, grouping, evidence, raw data and browser controls |

## Final site changes

- Reorganized 31 documentation pages around user tasks. All 57 executable example steps match the real CLI. Redirected the three moved documentation routes.
- Connected Downloads to the validated public release manifest, rendered the changelog from `CHANGELOG.md`, migrated Studio to the shared layout, and removed the superseded assets and templates.
- Added benchmark and release validation, docs example verification, Vercel build simulation and browser QA to GitHub Actions.

## Verification

- Rust workspace tests, formatting, and native and WebAssembly Clippy passed.
- Site and benchmark tests passed (59), as did contrast checks (56), docs example checks (57), roadmap sync, manifest validation, and the Vercel build simulation.
- Headless Chromium checks covered both themes, keyboard navigation, legacy redirects, benchmark and roadmap filters, and a browser SQL write that persisted across reload. The sitemap canonicals and fragment links were checked against the built pages.
- The overhaul went live on `main` at `6c031d9`. Production CI and both unsigned macOS packaging jobs passed. GitHub's `release` environment requires repository-owner review and accepts only `v*` tags.

## Blockers

| Blocker | Affects | Next action |
|---|---|---|
| The `release` environment awaits Apple Developer ID and notarization secrets | First signed and notarized macOS release | Owner adds the secrets listed in `RELEASE.md` directly to the GitHub environment |
| Screenshots referenced by the brief were not attached | Screenshot-by-screenshot comparison | Comparison uses the running site instead |
| Local x86_64 launcher link fails (Swift CLT ships arm64-only compatibility libs) | Local Intel app build only | CI builds x86_64 on macos-15-intel (passed) |
