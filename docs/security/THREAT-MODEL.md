# RustDB System Architecture & STRIDE Threat Model

## 1. System Architecture & Trust Boundaries

```mermaid
flowchart TB
  subgraph Browser["Untrusted Client Browser (https://rustdb.vercel.app)"]
    UI["Main Thread UI\n/playground/ (app.mjs, editor.mjs)\nPublic Site (site.js, home.js, support.js)"]
    IDB["Origin Storage\nIndexedDB (rustdb_studio_v2)\nlocalStorage (UI prefs only)\nWeb Locks + BroadcastChannel"]
    Worker["Dedicated ES-Module Web Worker\n(worker.mjs + storage.mjs)"]
    Wasm["Compiled Pure-Rust Wasm\n(rustdb-wasm -> rustdb-engine)\nLexer, Parser, Planner, Executor, Codec"]
    Files["User-Supplied Local Files\n(.rdb snapshots, .csv, .sql)"]

    Files -- "TB-1: Untrusted File Input" --> UI
    UI -- "TB-2: postMessage Schema" --> Worker
    Worker -- "TB-3: Wasm Linear Memory / JSON Bridge" --> Wasm
    Worker -- "TB-4: Atomic CAS Snapshot Tx" --> IDB
  end

  subgraph Edge["Vercel Static CDN (dist/)"]
    Assets["Static HTML/CSS/JS\nmanifest.json + hashed /playground/assets/*\nStrict CSP + Security Headers"]
  end

  subgraph Native["Local User Machine (Optional Native Install)"]
    CLI["rustdb-cli\n(crates/cli)"]
    Server["rustdb-server\n127.0.0.1 HTTP + Host/Origin/CSRF Guard"]
    Launcher["RustDB.app (macOS Swift Launcher)"]
    Disk["NativeFileStore (.rdb + .lock)\nOwner-only 0600 files + atomic rename"]

    Launcher -- "TB-5: Subprocess argv" --> Server
    Launcher -- "TB-5: Subprocess argv" --> CLI
    UI -. "Never called by public /playground/" .- Server
    Server -- "TB-6: Loopback HTTP + X-RustDB-Token" --> Disk
    CLI -- "TB-7: Local FS Paths" --> Disk
  end

  subgraph SupplyChain["GitHub + Build Pipeline"]
    GH["GitHub Actions\n(ci.yml, security.yml, macos-package.yml, release.yml)"]
    Deps["Pinned Cargo.lock + package-lock.json"]
    GH --> Assets
    Deps --> GH
  end

  Assets -- "TB-0: HTTPS + Manifest SHA-256 Check" --> UI
  Assets -- "TB-0: HTTPS + MIME/Magic/SHA-256 Check" --> Worker
```

### Trust Boundaries Defined

- **TB-0 (CDN / Deployment to Browser):** Static HTML, JS, CSS, `manifest.json`, and `.wasm` served over HTTPS. Browser verifies HTTP status, HTML-fallback absence, `00 61 73 6d` Wasm magic, byte length, SHA-256 digest against manifest, MIME type, same-origin `/playground/` asset paths, and ABI protocol v2. Note: a manifest hash detects accidental corruption or CDN skew, not a fully compromised origin that replaces both manifest and binary.
- **TB-1 (Untrusted User Files to Application):** `.rdb` snapshots, `.csv` imports, and `.sql` scripts are treated as adversarial untrusted input. Pre-read byte limits, full binary validation before replacing committed state, formula-injection neutralization on export, and explicit user action before running imported SQL apply here.
- **TB-2 (Main Thread to Web Worker):** Strict typed message envelope (`requestId`, `protocol`, `op`, typed `params` with byte caps). Worker termination isolates runaway queries from freezing the main UI thread.
- **TB-3 (JS Glue to Rust/Wasm Engine):** Bounded SQL length (`MAX_SQL_BYTES`), bounded script size/count, lossless 64-bit integer string transport (`WireValue`), bounded binary snapshot decode (`MAX_SNAPSHOT_BYTES`), and zero `unsafe` Rust code in workspace crates.
- **TB-4 (Worker to Browser Storage):** IndexedDB single-transaction compare-and-swap (CAS) on monotonically increasing database generations, paired with per-database `navigator.locks` and `BroadcastChannel` notifications.
- **TB-5 / TB-6 (Browser / Local Processes to Loopback `rustdb-server`):** Any malicious website opened in the user's browser can attempt cross-origin requests or DNS rebinding against `127.0.0.1:3030`. Protected by strict loopback `Host` + `Origin` + `Sec-Fetch-Site` enforcement, CSPRNG per-session `X-RustDB-Token`, and loopback-only socket binding.
- **TB-7 (Local OS User / Untrusted `.rdb` to Native Storage):** Symlink refusal, regular-file checks, `0600` Unix permissions on `.rdb`/`.lock`/temp/backup files, exclusive advisory `.lock`, and temp-write + `sync_all` + atomic rename.

## 2. STRIDE Threat Model by Component

| Component | Data Processed | Untrusted Inputs | Privileges | Key STRIDE Threats | Existing & Hardened Controls | Residual Risk / Required Tests |
|---|---|---|---|---|---|---|
| **SQL Lexer, Parser & AST** (`crates/engine`) | SQL text, identifiers, literals | Arbitrary SQL strings from editor, CLI, HTTP, imported `.sql` | Pure computation inside engine process / Wasm linear memory | **DoS:** deeply nested parens, giant `IN` lists, unbounded script splits, NUL bytes. **Tampering:** stacked queries bypassing single-statement boundary. | `MAX_SQL_BYTES = 64 KiB`, `MAX_PREDICATE_DEPTH = 32`, `MAX_IN_LIST_ITEMS = 1024`, `MAX_SCRIPT_BYTES = 4 MiB`, `MAX_SCRIPT_STATEMENTS = 20_000`, NUL rejection, single-statement parser rejecting trailing tokens. | Adversarial parser fuzz/property tests + negative-case suite. |
| **Query Planner, Executor & KV** (`crates/engine`) | Table rows, secondary B-Trees, KV entries, transaction snapshots | Bound ASTs, arbitrary data shapes, extreme `i64` values | Mutates candidate in-memory `Database`; commits through `StorageBackend` | **DoS:** Cartesian/non-equi JOIN explosion (`10k x 10k`). **Tampering/Integrity:** `i64` overflow in `SUM` or KV TTL, stale secondary indexes, FK bypass on `UPDATE`/`DELETE`. | `MAX_JOIN_PROBES` budget, `max_intermediate` cap (including `LEFT JOIN`), `i128` overflow-checked `SUM` and KV TTL math, candidate-clone validation + FK/index rebuild before commit. | SQLite differential tests, randomized index-vs-seqscan oracle, KV clock boundary tests. |
| **Binary Codec (`RUSTDB01` v1/v2)** (`crates/engine/src/codec.rs`) | Serialized schemas, rows, CHECK SQL, FKs, indexes, KV | Untrusted `.rdb` files from disk, IndexedDB, or file upload | Allocates memory for decoded `Database` | **DoS:** huge declared counts/lengths causing OOM. **Tampering:** bit-flips, NUL injection in strings, negative KV expiry, invalid `CHECK`/FK metadata. | Bounded `MAX_SNAPSHOT_BYTES` (32 MiB) check before allocation, `Vec::with_capacity` clamped to remaining bytes, IEEE CRC32 check on v2 (corruption detection, not authenticity), NUL rejection, canonical identifier check, full `validate_all()` on decode. | Byte-truncation tests, malformed v1/v2 fuzz tests, CRC32 bit-flip tests. |
| **WebAssembly Runtime & Worker** (`crates/wasm`, `site/studio-web/worker.mjs`) | Wasm binary, manifest, SQL requests, `.rdb` snapshots | `manifest.json`, `.wasm`, main-thread messages, imported files | Runs in origin Worker; holds IndexedDB & Web Locks handles | **Tampering:** mixed deploy assets, corrupted `.wasm`, rogue manifest URLs. **DoS:** worker freeze or oversized `postMessage`. | Same-origin `/playground/` manifest URL check, byte-length + SHA-256 verification before `WebAssembly.compile`, strict message schema & size caps, worker termination + generation reload on cancel. | Worker protocol unit tests + browser fault-injection / cancel tests. |
| **IndexedDB Persistence** (`site/studio-web/storage.mjs`) | Multi-DB snapshots, generation counters, previous generation backup | Concurrent tabs, browser quota limits, corrupt stored records | Origin IndexedDB (`rustdb_studio_v2`) | **Tampering/Data Loss:** stale-tab lost updates, partial writes, silent ephemeral fallback, runaway DB count. | Single-tx CAS on `generation`, `tx.oncomplete`-only commit resolution, `navigator.locks` + `BroadcastChannel`, 1-gen rollback without overwriting corrupt bytes, explicit opt-in Temporary Memory Mode, `MAX_LOCAL_DATABASES = 50`. | Multi-tab CAS conflict tests, corruption recovery tests, reload persistence tests. |
| **Web UI & Static Site** (`site/studio-web/app.mjs`, `site/assets/*`) | SQL results, schemas, docs search index, URL params | Database cell contents, CSV/RDB filenames, URL query/hash | DOM manipulation, Clipboard API, Downloads | **Spoofing/Tampering (XSS):** cell values or search results injected into DOM; **CSV Formula Injection** (`=`, `+`, `-`, `@`, whitespace-prefixed). **Info Disclosure:** leaking queries to network or URL. | Zero `innerHTML` across entire public site & Studio (`textContent` / DOM nodes only), strict CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), formula neutralization on CSV export, zero network telemetry during SQL execution. | Synthetic XSS cell tests, CSV formula tests, CSP violation assertions. |
| **Native CLI & `NativeFileStore`** (`crates/cli`, `crates/engine/src/storage.rs`) | Local `.rdb` files, `.rsql` scripts, backups | CLI arguments, local filesystem paths, untrusted `.rdb`/`.rsql` | Local OS user filesystem permissions | **Elevation/Tampering:** symlink following on `.rdb`/`.lock`/doctor/script; world-readable DB files (`0644`); unbounded reads on FIFO/huge files. | Symlink refusal (`symlink_metadata`), regular-file checks, `0600` Unix mode on `.rdb`/`.lock`/temp/backup files, exclusive advisory lock, bounded reads, atomic temp + `sync_all` + rename. | Native symlink, permission-mode, fault-injection, and bounded-read tests. |
| **Local Studio Server** (`crates/server`) | HTTP JSON requests, SQL, `.rdb` download | Loopback HTTP requests (including cross-site browser requests / DNS rebinding) | Local user filesystem via `NativeFileStore` | **Spoofing/CSRF/DNS Rebinding:** malicious web page probing `127.0.0.1:3030`, malformed `Host`/`Origin` bypass (`localhost:80@evil.com`), predictable CSRF token, header injection in backup filename. | Strict loopback `Host` + `Origin` + `Sec-Fetch-Site` validation (supporting `[::1]` and rejecting userinfo/suffix spoofing), CSPRNG 128-bit `X-RustDB-Token` with constant-time compare, sanitized `Content-Disposition`, `127.0.0.1` bind only. | Server security regression tests covering spoofed Host/Origin, IPv6, Sec-Fetch-Site, CSRF, and filename sanitization. |
| **USDT Donation System** (`/support/`, `site/data/donations.json`) | Public USDT receiving addresses (5 networks) | URL query/hash parameters, DOM tampering attempts, PR edits | Public static page | **Tampering (Address Substitution):** URL override, accidental config edit, stale/unapproved address in build, QR mismatch. | Single deep-frozen config (`donations.json`), canonical `Map` lookup ignoring URL/hash, zero wallet-connect/external payment scripts, automated `jsQR` decode tests + build allowlist check, `.github/CODEOWNERS` review requirement. | Automated 5-network address, clipboard, URL-override, and `jsQR` PNG/SVG tests. |
| **CI/CD & Vercel Hosting** (`.github/workflows/*`, `vercel.json`) | Source code, release DMGs, Apple signing secrets (in gated `release` env) | Pull requests, third-party GitHub Actions, dependencies | Repository read/write, release publishing, static deployment | **Tampering/Supply Chain:** unpinned actions, compromised dependency, accidental secret commit, deploying private files. | SHA-pinned Actions with `persist-credentials: false`, least-privilege `permissions`, `--locked` builds, `.vercelignore` + `verifyDist` allowlist, `security.yml` (`cargo-audit`, `cargo-deny`, `npm audit`, `gitleaks`, SBOM). | `vercel-sim.sh`, `gitleaks`, `cargo-audit`, `cargo-deny`, `osv-scanner`. |
