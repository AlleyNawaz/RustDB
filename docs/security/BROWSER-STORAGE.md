# Browser Storage Security

RustDB Web Studio (`/playground/`) stores user databases locally in the browser using IndexedDB (`rustdb_web_studio_v1`), with an in-memory fallback (`MemoryDatabaseStore`) when IndexedDB is blocked (for example, strict private browsing modes).

## What Is Stored Locally

Each database record in IndexedDB stores:

- Metadata: generated UUID `id`, display `name` (1 to 80 characters), timestamps (`createdAt`, `updatedAt`, `lastBackupAt`), monotonic integer `generation`, `sizeBytes`, `tableCount`, `storageFormat` (`RUSTDB01 v1` or `RUSTDB01 v2`), and `sourceKind`.
- Snapshot payload: raw `Uint8Array` of the active `RUSTDB01` snapshot (`bytes`) plus the immediately preceding generation (`previousBytes`, `previousGeneration`) to support one-step rollback recovery if a snapshot fails validation.

Zero database contents, SQL queries, table names, or cell values are uploaded to any RustDB server or third-party analytics endpoint.

## Integrity and Concurrency Protections

1. **Atomic workspace bounds and uniqueness.** Database creation and rename operations inspect existing records and apply changes inside a single IndexedDB `readwrite` transaction, enforcing both case-insensitive name uniqueness and a workspace ceiling of 50 local databases (`MAX_LOCAL_DATABASES = 50`).
2. **Expected-generation Compare-And-Swap (CAS).** Every mutation serializes a new verified `RUSTDB01` snapshot from Wasm and commits it to IndexedDB only if the stored `generation` matches the generation opened by that tab. If another tab committed in between, the transaction aborts with `generation_conflict` rather than silently overwriting the newer commit.
3. **Cross-tab writer locking.** When supported by the browser, Studio acquires a per-database exclusive lock via the Web Locks API (`navigator.locks`) and broadcasts lifecycle events over `BroadcastChannel` (`rustdb_studio_events_v1`). A second tab opening the same database starts in Read-Only mode until it explicitly takes the writer lock or reloads.
4. **Validated snapshot round-trip.** On reopen, every stored `Uint8Array` passes through the pure-Rust `RUSTDB01` decoder, which validates magic bytes, version, payload length, CRC32 checksum (v2), identifiers, constraints, and row integrity before entering `Ready` state. Corrupted records enter `Recovery Required` state so users can roll back to `previousBytes` or export the raw bytes for inspection.
5. **Quota handling.** `QuotaExceededError` aborts the current transaction while leaving the prior committed snapshot intact, and surfaces an explicit recovery prompt to export `.rdb` backups or delete unused databases.

## Security and Durability Limitations

Users and integrators should understand the inherent limits of browser-local storage:

- **Not encrypted at rest.** IndexedDB records are stored as cleartext `RUSTDB01` bytes inside the browser profile. Do not store unencrypted secrets, credentials, or regulated personal data on shared or untrusted devices.
- **Same-origin trust boundary.** Any JavaScript running on the same origin can read or modify IndexedDB. RustDB mitigates XSS through strict CSP (`script-src 'self' 'wasm-unsafe-eval'`, zero `'unsafe-inline'`) and zero `innerHTML` usage across runtime scripts.
- **Browser eviction and profile clearing.** Unless granted persistent storage (`navigator.storage.persist()`), browsers may evict site data under disk pressure, and users clearing site data or closing private/incognito windows will erase local databases.
- **Portable backups.** Always use **Export `.rdb`** (verified binary snapshot) or **Export SQL** to save durable copies outside the browser.
