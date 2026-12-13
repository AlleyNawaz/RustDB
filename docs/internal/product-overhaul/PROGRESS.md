# Product overhaul progress

Branch: `overhaul/product-experience` (upstream `origin/overhaul/product-experience`). Base: `main` @ `6a96184`.

Resume rule: read this file, `AUDIT.md`, and `git log --oneline main..HEAD` before continuing. Do not redo completed rows.

## Completed

| Work | Commit | Push | Checks |
|---|---|---|---|

## Current task

Audit records and browser QA tooling.

## Next

Shared design system and layout (tokens, self-hosted fonts, header, mobile menu, theme, footer).

## Blockers

| Blocker | Affects | Next action |
|---|---|---|
| No Apple Developer ID identity or notarization credentials on this machine or in repo secrets | Signed and notarized DMG, production download | Owner provisions the secrets listed in `RELEASE.md` |
| Screenshots referenced by the brief were not attached | Screenshot-by-screenshot comparison | Comparison uses the running site instead |
| Releases, tags, and merging to `main` are not covered by the authorization given | Public release, production deploy of the overhaul | Owner merges the branch or authorizes a release |
