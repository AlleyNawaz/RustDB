# File Format Security (`RUSTDB01`)

RustDB persists databases as self-contained binary snapshot files (`.rdb`) using the `RUSTDB01` format. Both the native Rust binary and the browser WebAssembly build share the exact same encoder and decoder in `crates/engine/src/codec.rs`.

## Format Versions

| Version | Header Size | Integrity Check | Supported Features |
|---|---|---|---|
| `RUSTDB01` v1 | 16 bytes (`magic[8]`, `version: u16`, `flags: u16`, `payload_len: u32`) | Exact payload byte length match; strict structural validation | Tables, `INTEGER`/`TEXT`/`BOOLEAN` columns, `PRIMARY KEY`, `NOT NULL`, rows |
| `RUSTDB01` v2 | 20 bytes (`magic[8]`, `version: u16`, `flags: u16`, `payload_len: u32`, `crc32: u32`) | IEEE CRC32 over the entire payload verified **before** decoding any payload structures, plus exact payload length match | Everything in v1 plus `UNIQUE`, `DEFAULT`, `CHECK` expressions, `FOREIGN KEY` (`ON DELETE RESTRICT`/`CASCADE`), secondary B-Tree indexes, and key-value entries with optional TTL |

The encoder automatically emits v1 when a database uses only v1-compatible features (preserving backward compatibility with older snapshots) and upgrades transparently to v2 when v2 features are present.

## Parsing Safety Invariants

Every `.rdb` file from disk, CLI import, HTTP upload, IndexedDB, or browser file picker is treated as untrusted input:

1. **Pre-allocation size cap.** Snapshots exceeding `MAX_SNAPSHOT_BYTES` (32 MiB) are rejected before allocation or copy, including at the Wasm JS boundary (`crates/wasm/src/lib.rs`) and browser file input handler (`site/studio-web/app.mjs`).
2. **Header and trailing-byte checks.** Unknown magic bytes, unsupported versions (`!= 1` and `!= 2`), non-zero reserved flags, truncated payloads, or trailing garbage bytes after the payload are rejected with `ErrorKind::StorageCorrupt`.
3. **Pre-decode checksum verification (v2).** `decode_snapshot` computes IEEE CRC32 over the payload slice and rejects any mismatch before reading table counts, strings, or rows.
4. **Zero unchecked pre-allocations.** Counts for tables (`MAX_TABLES = 256`), columns (`MAX_COLUMNS_PER_TABLE = 64`), rows (`MAX_ROWS_PER_TABLE = 10,000`), text strings (`MAX_TEXT_BYTES = 64 KiB`), KV keys (`MAX_KV_KEY_BYTES = 256`), KV values (`MAX_KV_VALUE_BYTES = 64 KiB`), KV entries (`MAX_KV_ENTRIES = 10,000`), and secondary indexes (`MAX_INDEXES = 128`) are validated against remaining input bytes before allocating containers.
5. **Canonical string and semantic validation.**
   - `ByteReader::read_string` rejects invalid UTF-8 and embedded NUL (`\0`) bytes.
   - All table names, column names, index names, and v2 foreign-key target table/column names must pass canonical identifier validation.
   - `CHECK` SQL expressions are re-parsed and bound against the table schema during decode.
   - KV expiration timestamps reject negative values (`expires_at_ms < 0`).
   - All `PRIMARY KEY`, `NOT NULL`, `UNIQUE`, `CHECK`, and `FOREIGN KEY` invariants are re-verified across loaded rows before returning a `Database`.

## Known Boundaries

- **CRC32 is not cryptographic authentication.** CRC32 detects bit flips, partial writes, and accidental corruption, but an attacker with write access to an `.rdb` file can recompute the CRC32 after modifying the payload. Do not rely on `.rdb` files as tamper-proof signatures.
- **No encryption at rest.** `.rdb` files store schema, cell values, and KV entries unencrypted. On Unix native hosts, `crates/engine/src/storage.rs` restricts created `.rdb`, `.rdb.lock`, temp, and backup files to mode `0600` (owner read/write only).
- **Atomic native writes.** Native writes flush to a same-directory temporary file, call `sync_all()`, and atomically rename over the target file while holding an advisory file lock (`.rdb.lock`).

## Automated Fuzz and Corruption Testing

`crates/engine/tests/security_and_fuzz.rs` verifies:

- Every-byte truncation across a full v2 snapshot (zero panics, every truncated prefix rejected cleanly).
- Every-byte bit flip across the entire v2 snapshot (100% caught by header/CRC32/decoder checks).
- Embedded NUL bytes, negative KV timestamps, `i64::MAX` TTL inputs, and 1,000 deterministic malformed binary payloads (zero panics).
