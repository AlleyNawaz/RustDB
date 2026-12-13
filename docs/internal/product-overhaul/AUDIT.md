# Product overhaul audit

Recorded 2026-12-13 at the start of the overhaul. Branch `overhaul/product-experience`, created from `main` at `6a96184`.

## Baseline

| Item | Finding |
|---|---|
| Working tree | Clean at start. No uncommitted user work to preserve. |
| Remote | `origin https://github.com/AlleyNawaz/RustDB.git` (public, default branch `main`, no branch protection, no tags, no releases, no issues, no milestones). |
| Branch policy | None documented. History mixes direct `main` commits and one feature branch (`feat/developer-preview-v0.2`). Overhaul work goes to `overhaul/product-experience`; `main` is untouched because it is the Vercel production branch. |
| Rust workspace | `crates/engine`, `crates/cli` (`rustdb-cli`), `crates/server` (`rustdb-server`, Axum, loopback only), `crates/wasm`. Workspace version `0.1.0`. rustc 1.100.1. |
| Website | Zero-dependency static generator: `site/build.mjs`, `site/pages.mjs`, `site/docs-data.mjs`, `site/assets/`. Output `dist/`. Playground wraps `web/` + `web/wasm/`. No package manager or lockfile for the site (Node built-ins only). |
| Deployment | Vercel Git integration, project `ali-nawazs-projects/rustdb`, production `https://rustdb.vercel.app` (serves `main`; verified 200 on `/`, `/docs/`, `/roadmap/`, `/benchmarks/`, `/downloads/`, `/playground/`, 404 on unknown). `vercel.json`: `buildCommand bash scripts/build-web.sh --prebuilt-ok`, `outputDirectory dist`, clean URLs, trailing slash, strict CSP. Vercel CLI not installed locally. |
| CI | `.github/workflows/ci.yml` on push/PR to `main`: fmt, test, clippy (native + wasm32), rustdoc, release build, site build. Last 5 runs green. Actions not pinned to SHAs. |
| Release tooling | `scripts/package-release.sh` (tar.gz + SHA256SUMS, local only). No DMG, no app bundle, no signing, no release workflow. |
| Signing | 0 codesigning identities on this machine. No Apple credentials available. |
| Baseline checks | `cargo fmt --check` PASS; `cargo test --workspace` PASS (36 tests); `cargo clippy --workspace --all-targets -D warnings` PASS; `bash scripts/build-web.sh --prebuilt-ok` PASS (rebuilt WASM is byte-identical to the committed bundle). |

## Screenshots

The brief refers to three RustDB screenshots. They were not attached to the request and the brief's directory contains no images that this session can read. No screenshot audit was performed. The comparison below uses the running site built from `main` at `6a96184`, captured with headless Brave (Chromium) through `scripts/browser-qa/capture.mjs` at 390 px and 1440 px in both themes.

## Observed problems on the running site

| Route | Problem | User impact |
|---|---|---|
| All | Header badge says `v0.1.0 preview` while the changelog headlines `v0.2.0-dev` as if released. No tag or GitHub release exists for either. | Reader cannot tell what version they would get. |
| `/` | Headline "Data, without the complexity." says nothing about the product. Nine stacked sections, two card grids, a repeated "honest" framing. | Product category and install path are lost in volume. |
| `/` | The hero "runtime trace" mixes real `EXPLAIN` output with hand-written stage labels ("12 UTF-8 tokens") presented as verified. | Undermines trust in the parts that are real. |
| `/` | The workbench screenshot is lazy loaded inside a dark frame and renders as an empty black panel in a full-page capture. | Large dead area. |
| `/` | Primary action "Get started" leads only to a Cargo source build. | No path for a reader without Rust. |
| `/roadmap/` | Three bullet lists (Now / Next / Later) with no evidence links, owners, dependencies, review dates, or status definitions. "Now (Verified)" conflates merged code with released software. | Roadmap cannot be checked or used. |
| `/benchmarks/` | One linear bar chart mixes read lookups (467k ops/s) with durable disk inserts (112 ops/s); the disk bar is invisible. p99 column is a median of per-run p99 values without saying so. 19 px horizontal page overflow at 390 px from a code block. Table cells clip at 390 px. | The most important cost (durable writes) is unreadable; the percentile label is misleading. |
| `/downloads/` | Only a source build. No binaries, no release state, no checksums for a real artifact. | No installation path for macOS users. |
| `/docs/` | 32 pages grouped by implementation area. Install page is source-only. Examples are hand-copied output with no automated check. Search lives only in the docs sidebar. | Beginners have to know Rust; examples can drift from the engine. |

## Capability inventory

Derived from source, tests, and commands executed against `target/release/rustdb-cli` built from `6a96184`.

| Capability | State | Source or test | Public wording | Docs target |
|---|---|---|---|---|
| `CREATE TABLE` with `INTEGER`, `TEXT`, `BOOLEAN`, single-column `PRIMARY KEY`, `NOT NULL` | verified | `parser.rs`, `validate.rs`; `core_and_disk_matrix.rs` | Create tables with three column types, a single-column primary key, and NOT NULL. | `/docs/sql/create-table/` |
| `INSERT` single row, optional column list | verified | `parser.rs::parse_insert`; exercised. Multi-row `VALUES` rejected (`parse_error`). | One row per statement. | `/docs/sql/insert/` |
| `SELECT` projection, `WHERE` (`= != <> < <= > >=`, `AND`/`OR`/`NOT`, parentheses, `IS [NOT] NULL`), `ORDER BY` (NULLS LAST), `LIMIT`, `OFFSET` | verified | `index_sql_and_explain.rs`; exercised | Single-table queries with compound filters, sorting, and paging. | `/docs/sql/select/` |
| `UPDATE ... WHERE`, `DELETE ... WHERE` | verified | exercised; missing `WHERE` rejected (`unsupported_syntax`) | WHERE is required. | `/docs/sql/update-delete/` |
| `EXPLAIN` with `PrimaryKeyIndexScan` / `SeqScan` | verified | `executor.rs`; exercised | Shows the real plan. | `/docs/sql/explain/` |
| `JOIN`, aggregates, `GROUP BY`, `LIKE`, `DROP`, `ALTER`, `FOREIGN KEY`, `UNIQUE`, transactions | unsupported | parser rejects with `unsupported_syntax` / `parse_error` (exercised `JOIN`, `COUNT`, `LIKE`, `DROP`) | Not supported. | `/docs/compatibility/` |
| Limits | verified | `types.rs`: 128 tables, 64 columns, 10,000 rows/table, 64 KiB text, 64 KiB SQL, 32 MiB snapshot, predicate depth 32 | Exact limits. | `/docs/sql/limits/` |
| `RUSTDB01` v1 single-file snapshot storage; atomic temp file + `sync_all` + rename; advisory `.lock` | verified | `codec.rs`, `storage.rs`; truncation and failpoint tests | Whole-file rewrite per write. Not a WAL; not power-loss tested. | `/docs/concepts/storage/` |
| In-memory PK hash index rebuilt on open | verified | `catalog.rs`; `index_sql_and_explain.rs` | Equality lookups on the primary key. | `/docs/concepts/indexing/` |
| CLI: `create seed open exec script tables schema inspect doctor backup restore --version`; exit codes 0/2/3/4 | verified | `crates/cli/src/main.rs`; `cli_and_restart.rs`; exercised | As listed by `--help`. | `/docs/reference/cli/` |
| Loopback Studio server (`rustdb-server`) with Host/Origin guard and token header | verified | `crates/server`; `server_api.rs` | Local only, not for network exposure. | `/docs/guides/studio/` |
| Browser playground (same engine compiled to WASM, IndexedDB) | verified | `crates/wasm`; live at `/playground/` | Browser-local data only. | `/docs/guides/playground/` |
| Embedded Rust API (`rustdb-engine` path dependency) | partial | `crates/engine/src/lib.rs`; not published to crates.io | Use as a path or git dependency. | `/docs/reference/rust-api/` |
| Benchmarks | partial | `bench_harness.rs`, `benchmarks/results/latest` (commit `5c46859`, Apple M1) | Internal workloads only; no cross-engine comparison run. | `/benchmarks/` |
| Prebuilt binaries, DMG, Homebrew, crates.io, Docker | unavailable | no releases | Not published. | `/downloads/` |
| WAL, page storage, B+ tree, JOIN, aggregates, transactions, auth, KV mode | planned | `ROADMAP.md` | Future work. | `/roadmap/` |

## Implementation path chosen

- Keep the zero-dependency static generator and strict CSP. Split templates into modules, add a shared design system, self-host one licensed sans and mono family.
- Roadmap from one checked-in JSON file with status rules enforced at build time.
- Benchmarks from a validated versioned schema produced by the existing harness.
- Docs regrouped by task; first-use examples generated from data that a test runs against the real CLI.
- macOS: a small native launcher app that supervises the existing `rustdb-server` and opens the existing Studio UI, plus the CLI in the bundle. Unsigned developer-preview DMG locally; signed + notarized path in CI gated on secrets.
- No engine, storage-format, SQL, or API changes are planned.
