// Dedicated ES-module Web Worker hosting the compiled pure-Rust rustdb-engine (WASM)
// and crash-safe browser storage coordination.
//
// Security & correctness invariants:
// - Never probes any localhost or remote native HTTP service.
// - Validates manifest, HTTP status, Wasm magic (00 61 73 6d), MIME header, compile step,
//   and bridge ABI protocol version explicitly before advertising readiness.
// - Serializes all database operations and enforces expected-generation CAS commits.

import { PROTOCOL_VERSION, StudioError, hydrateStudioError } from "./protocol.mjs";
import { IndexedDbDatabaseStore, MemoryDatabaseStore } from "./storage.mjs";

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
const MAX_MESSAGE_SQL_CHARS = 4 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;
const ALLOWED_OPS = new Set([
  "HELLO",
  "ENABLE_TEMPORARY_MODE",
  "LIST_DATABASES",
  "CREATE_DATABASE",
  "OPEN_DATABASE",
  "RENAME_DATABASE",
  "DUPLICATE_DATABASE",
  "DELETE_DATABASE",
  "TAKE_WRITER_LOCK",
  "RELOAD_ACTIVE",
  "RECOVER_PREVIOUS",
  "EXECUTE",
  "EXECUTE_BATCH",
  "CANCEL_BATCH",
  "SPLIT_STATEMENTS",
  "SPLIT_SQL_SPANS",
  "VALIDATE_SQL",
  "GET_SCHEMA",
  "GET_INSPECT",
  "INSPECT_RDB",
  "IMPORT_RDB",
  "EXPORT_RDB",
  "EXPORT_CORRUPT_RAW",
  "GET_STORAGE_STATUS",
  "REQUEST_PERSIST",
  "SHUTDOWN",
]);

const MAX_BATCH_STATEMENTS = 20000;
const MAX_CACHED_RESULT_SETS = 20;
let cancelRequestedId = null;

function yieldMacrotask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function emitProgress(requestId, phase, detail = {}) {
  if (!requestId) return;
  self.postMessage({
    type: "progress",
    requestId,
    phase,
    ...detail,
  });
}

function isSafePlaygroundAssetPath(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith("/playground/")) return false;
  if (rawUrl.includes("..") || rawUrl.includes("\\") || /[\u0000-\u001f\s]/.test(rawUrl)) return false;
  try {
    const base = typeof self !== "undefined" && self.location ? self.location.origin : "https://rustdb.local";
    const resolved = new URL(rawUrl, base);
    return resolved.origin === base && resolved.pathname.startsWith("/playground/");
  } catch {
    return false;
  }
}

async function computeSha256Hex(bytes) {
  if (typeof crypto === "undefined" || !crypto.subtle || typeof crypto.subtle.digest !== "function") {
    return null;
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function validateWorkerRequest(data) {
  if (!data || typeof data !== "object") return null;
  const { requestId, op, params, protocol } = data;
  if (typeof requestId !== "string" || requestId.length === 0 || requestId.length > 64) {
    return null;
  }
  if (protocol !== PROTOCOL_VERSION) {
    return {
      requestId,
      error: new StudioError(
        "protocol_mismatch",
        `Worker message protocol v${String(protocol)} does not match expected v${PROTOCOL_VERSION}.`,
        { category: "abi_mismatch" }
      ),
    };
  }
  if (typeof op !== "string" || !ALLOWED_OPS.has(op)) {
    return {
      requestId,
      error: new StudioError("unsupported_operation", `Unsupported worker operation "${String(op)}".`, {
        category: "unsupported",
      }),
    };
  }
  const safeParams = params === undefined || params === null ? {} : params;
  if (typeof safeParams !== "object" || Array.isArray(safeParams)) {
    return {
      requestId,
      error: new StudioError("invalid_params", "Worker message params must be a plain object.", {
        category: "validation",
      }),
    };
  }
  if (typeof safeParams.sql === "string" && safeParams.sql.length > MAX_MESSAGE_SQL_CHARS) {
    return {
      requestId,
      error: new StudioError(
        "limit_exceeded",
        `SQL request exceeds maximum worker transfer limit of ${MAX_MESSAGE_SQL_CHARS} characters.`,
        { category: "sql_error" }
      ),
    };
  }
  if (safeParams.bytes && safeParams.bytes.byteLength > MAX_MESSAGE_BYTES) {
    return {
      requestId,
      error: new StudioError(
        "limit_exceeded",
        `Binary payload exceeds maximum snapshot limit of ${MAX_MESSAGE_BYTES} bytes.`,
        { category: "import_invalid" }
      ),
    };
  }
  return { requestId, op, params: safeParams, error: null };
}

let wasmMod = null;
let bridgeInfo = null;
let manifest = null;
let store = new IndexedDbDatabaseStore();
let storageAvailable = false;
let storageError = null;
let activeDbId = null;
let activeDbMeta = null;
let activeEngine = null;
let activeReadOnly = false;
let lockMechanism = "none";
let mimeWarning = null;

// Strict sequential promise chain inside the worker so mutations never interleave.
let workQueue = Promise.resolve();

function hasWasmMagic(bytes) {
  return (
    bytes &&
    bytes.length >= 4 &&
    bytes[0] === WASM_MAGIC[0] &&
    bytes[1] === WASM_MAGIC[1] &&
    bytes[2] === WASM_MAGIC[2] &&
    bytes[3] === WASM_MAGIC[3]
  );
}

function looksLikeHtml(bytes) {
  if (!bytes || bytes.length < 5) return false;
  const prefix = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().toLowerCase();
  return prefix.startsWith("<!doctype") || prefix.startsWith("<html") || prefix.startsWith("<head");
}

function parseBridgeJson(rawJson) {
  const parsed = JSON.parse(rawJson);
  if (parsed && parsed.ok === false) {
    const err = parsed.error || {};
    throw new StudioError(err.code || "engine_error", err.message || "Engine error", {
      category: "sql_error",
      span: err.span || null,
      detail: parsed,
    });
  }
  return parsed;
}

function ensureWasmReady() {
  if (!wasmMod || !bridgeInfo) {
    throw new StudioError("engine_not_ready", "WebAssembly engine is not initialized yet.", {
      category: "engine",
    });
  }
}

function ensureActiveDatabase() {
  ensureWasmReady();
  if (!activeEngine || !activeDbId || !activeDbMeta) {
    throw new StudioError("no_active_database", "Open or create a database first.", {
      category: "workspace",
    });
  }
}

function releaseActiveEngine() {
  if (activeEngine && typeof activeEngine.free === "function") {
    try {
      activeEngine.free();
    } catch {
      /* ignore double-free */
    }
  }
  activeEngine = null;
  activeDbId = null;
  activeDbMeta = null;
  activeReadOnly = false;
}

function buildActiveSnapshotSummary() {
  if (!activeEngine || !activeDbMeta) return null;
  const status = parseBridgeJson(activeEngine.status_json());
  const tables = parseBridgeJson(activeEngine.tables_json()).tables || [];
  return {
    database: {
      ...activeDbMeta,
      sizeBytes: status.file_bytes ?? activeDbMeta.sizeBytes,
      tableCount: tables.length,
    },
    readOnly: activeReadOnly,
    lockMechanism,
    storageMode: store.persistent ? "indexeddb" : "temporary-memory",
    adapterName: store.adapterName,
    status,
    tables,
  };
}

async function handleHello({ manifestUrl, expectedBuildId = null, pinnedAssets = null, clientId = null }) {
  if (typeof WebAssembly === "undefined" || typeof WebAssembly.compile !== "function") {
    throw new StudioError(
      "wasm_unavailable",
      "This browser does not support WebAssembly. Use a modern browser or install the native RustDB CLI/App.",
      { category: "wasm_unavailable", recoverable: false }
    );
  }

  const t0 = performance.now();

  // 1. Load coherent build manifest (strictly same-origin /playground/ path)
  if (!isSafePlaygroundAssetPath(manifestUrl)) {
    throw new StudioError(
      "manifest_invalid_url",
      "Manifest URL must be a same-origin /playground/ path.",
      { category: "abi_mismatch" }
    );
  }
  let manifestResp;
  try {
    manifestResp = await fetch(manifestUrl, { cache: "no-store" });
  } catch (err) {
    throw new StudioError(
      "manifest_fetch_failed",
      `Failed to fetch RustDB Web manifest (${manifestUrl}): ${err.message || err}`,
      { category: "network" }
    );
  }
  if (!manifestResp.ok) {
    throw new StudioError(
      "manifest_http_error",
      `Build manifest returned HTTP ${manifestResp.status} for ${manifestUrl}.`,
      { category: "http", httpStatus: manifestResp.status }
    );
  }
  try {
    manifest = await manifestResp.json();
  } catch {
    throw new StudioError(
      "manifest_invalid_json",
      "Build manifest response is not valid JSON (server may have returned an HTML fallback).",
      { category: "html_fallback" }
    );
  }
  if (!manifest || !isSafePlaygroundAssetPath(manifest.wasmUrl) || !isSafePlaygroundAssetPath(manifest.glueUrl)) {
    throw new StudioError(
      "manifest_incomplete",
      "Build manifest is missing valid same-origin /playground/ wasmUrl or glueUrl entries.",
      { category: "abi_mismatch" }
    );
  }
  if (manifest.protocolVersion !== PROTOCOL_VERSION) {
    throw new StudioError(
      "abi_mismatch",
      `Manifest protocol v${manifest.protocolVersion} does not match Studio worker protocol v${PROTOCOL_VERSION}. Reload the page.`,
      { category: "abi_mismatch" }
    );
  }

  // Protection against mixed assets from different deployments:
  // If a newer deployment went live after this HTML shell loaded, boot coherently with
  // the page's pinned Wasm/glue assets and report `updateAvailable` so the user can reload safely.
  let updateAvailable = null;
  let effectiveWasmUrl = manifest.wasmUrl;
  let effectiveGlueUrl = manifest.glueUrl;
  let effectiveWasmBytes = manifest.wasmBytes;
  let effectiveWasmSha256 = manifest.wasmSha256;
  if (expectedBuildId && manifest.buildId && manifest.buildId !== expectedBuildId) {
    updateAvailable = {
      currentBuildId: expectedBuildId,
      latestBuildId: manifest.buildId,
      latestCommit: manifest.shortCommit || String(manifest.commit || "").slice(0, 7),
    };
    if (
      pinnedAssets &&
      isSafePlaygroundAssetPath(pinnedAssets.wasmUrl) &&
      isSafePlaygroundAssetPath(pinnedAssets.glueUrl)
    ) {
      effectiveWasmUrl = pinnedAssets.wasmUrl;
      effectiveGlueUrl = pinnedAssets.glueUrl;
      effectiveWasmBytes = Number(pinnedAssets.wasmBytes) || manifest.wasmBytes;
      effectiveWasmSha256 = pinnedAssets.wasmSha256 || manifest.wasmSha256;
    }
  }

  // 2. Fetch and validate the compiled .wasm binary explicitly
  let wasmResp;
  try {
    wasmResp = await fetch(effectiveWasmUrl, { cache: "force-cache" });
  } catch (err) {
    throw new StudioError(
      "wasm_fetch_failed",
      `Failed to fetch WebAssembly binary (${effectiveWasmUrl}): ${err.message || err}`,
      { category: "network" }
    );
  }
  if (!wasmResp.ok) {
    throw new StudioError(
      "wasm_http_error",
      `WebAssembly binary request returned HTTP ${wasmResp.status} (${effectiveWasmUrl}).`,
      { category: "http", httpStatus: wasmResp.status }
    );
  }

  const contentType = (wasmResp.headers.get("content-type") || "").toLowerCase();
  const wasmBuf = await wasmResp.arrayBuffer();
  const wasmBytes = new Uint8Array(wasmBuf);

  if (looksLikeHtml(wasmBytes)) {
    throw new StudioError(
      "wasm_html_fallback",
      `Server returned HTML instead of a WebAssembly binary at ${effectiveWasmUrl} (Content-Type: ${contentType || "missing"}). Check static routing and asset allowlist.`,
      { category: "html_fallback", httpStatus: wasmResp.status }
    );
  }

  if (!hasWasmMagic(wasmBytes)) {
    throw new StudioError(
      "wasm_invalid_magic",
      `File at ${effectiveWasmUrl} does not begin with WebAssembly magic bytes (00 61 73 6d).`,
      { category: "wasm_magic" }
    );
  }

  if (typeof effectiveWasmBytes === "number" && wasmBytes.length !== effectiveWasmBytes) {
    throw new StudioError(
      "wasm_size_mismatch",
      `WebAssembly binary size (${wasmBytes.length} bytes) does not match manifest (${effectiveWasmBytes} bytes). Reload the page to fetch a coherent build.`,
      { category: "abi_mismatch" }
    );
  }

  if (typeof effectiveWasmSha256 === "string" && /^[0-9a-f]{64}$/i.test(effectiveWasmSha256)) {
    const actualSha = await computeSha256Hex(wasmBytes);
    if (actualSha && actualSha !== effectiveWasmSha256.toLowerCase()) {
      throw new StudioError(
        "wasm_hash_mismatch",
        `WebAssembly binary SHA-256 digest does not match build manifest. Reload the page to fetch a coherent build.`,
        { category: "abi_mismatch" }
      );
    }
  }

  mimeWarning = null;
  if (!contentType.includes("application/wasm")) {
    mimeWarning = `Wasm served with Content-Type "${contentType || "unset"}" instead of "application/wasm"; initialized via verified byte compilation fallback.`;
  }

  // 3. Compile Wasm bytes explicitly so corruption is separated from glue errors
  let compiledModule;
  try {
    compiledModule = await WebAssembly.compile(wasmBytes);
  } catch (err) {
    throw new StudioError(
      "wasm_compile_failed",
      `WebAssembly binary compilation failed: ${err.message || err}`,
      { category: "wasm_compile" }
    );
  }

  // 4. Import exact wasm-bindgen glue module and instantiate via generated contract
  let importedGlue;
  try {
    importedGlue = await import(/* @vite-ignore */ effectiveGlueUrl);
  } catch (err) {
    throw new StudioError(
      "glue_import_failed",
      `Failed to load WebAssembly JS bindings (${effectiveGlueUrl}): ${err.message || err}`,
      { category: "network" }
    );
  }

  try {
    await importedGlue.default({ module_or_path: compiledModule });
  } catch (err) {
    throw new StudioError(
      "wasm_link_failed",
      `WebAssembly module linking failed (possible glue/binary mismatch): ${err.message || err}`,
      { category: "abi_mismatch" }
    );
  }

  if (typeof importedGlue.bridge_info_json !== "function") {
    throw new StudioError(
      "abi_mismatch",
      "Loaded WebAssembly bindings do not export bridge_info_json (stale or mismatched bundle). Reload the page to fetch the latest build.",
      { category: "abi_mismatch" }
    );
  }

  const info = parseBridgeJson(importedGlue.bridge_info_json());
  if (info.bridge_protocol !== PROTOCOL_VERSION) {
    throw new StudioError(
      "abi_mismatch",
      `WebAssembly bridge protocol v${info.bridge_protocol} does not match Studio worker protocol v${PROTOCOL_VERSION}. Reload the page.`,
      { category: "abi_mismatch" }
    );
  }

  wasmMod = importedGlue;
  bridgeInfo = info;
  const initMs = Number((performance.now() - t0).toFixed(2));

  // 5. Inspect IndexedDB availability without silently dropping to temporary memory
  store = new IndexedDbDatabaseStore({ senderId: clientId });
  storageAvailable = false;
  storageError = null;
  let databases = [];
  let estimate = await store.getStorageEstimate();

  try {
    const storageInfo = await store.inspectAvailability({
      migrateLegacy: true,
      inspectSnapshotFn: (bytes) => parseBridgeJson(wasmMod.inspect_snapshot_bytes_json(bytes)).inspection,
    });
    storageAvailable = storageInfo.available;
    databases = storageInfo.databases;
    estimate = storageInfo.estimate;
  } catch (err) {
    storageAvailable = false;
    storageError = hydrateStudioError(err).toJSON();
  }

  return {
    manifest,
    bridgeInfo,
    initMs,
    wasmBytes: wasmBytes.length,
    mimeWarning,
    updateAvailable,
    storageAvailable,
    storageError,
    storageMode: storageAvailable ? "indexeddb" : "unavailable",
    adapterName: storageAvailable ? store.adapterName : "Unavailable",
    databases,
    estimate,
  };
}

async function handleEnableTemporaryMode() {
  ensureWasmReady();
  await store.releaseWriterLock();
  releaseActiveEngine();
  store = new MemoryDatabaseStore();
  storageAvailable = true;
  storageError = null;
  return {
    storageMode: "temporary-memory",
    adapterName: store.adapterName,
    databases: await store.listDatabases(),
    estimate: await store.getStorageEstimate(),
  };
}

async function handleOpenDatabase({ dbId, forceReadOnly = false }) {
  ensureWasmReady();
  const record = await store.getDatabaseRecord(dbId);
  if (!record) {
    throw new StudioError("db_not_found", "Requested database was not found in browser storage.", {
      category: "workspace",
    });
  }

  let candidateEngine;
  try {
    candidateEngine = wasmMod.WasmRustDb.from_snapshot_bytes(record.bytes);
  } catch (err) {
    throw new StudioError(
      "storage_corrupt",
      `Stored RUSTDB01 snapshot for "${record.name}" failed validation: ${err}`,
      {
        category: "storage_corrupt",
        detail: {
          dbId: record.id,
          name: record.name,
          generation: record.generation,
          hasPreviousGeneration: Boolean(record.previousBytes && record.previousBytes.length > 0),
          previousGeneration: record.previousGeneration || 0,
        },
      }
    );
  }

  let granted = false;
  let mechanism = "readonly";
  if (forceReadOnly) {
    await store.releaseWriterLock();
  } else {
    const lockRes = await store.acquireWriterLock(dbId);
    granted = lockRes.granted;
    mechanism = lockRes.mechanism;
  }

  releaseActiveEngine();
  activeEngine = candidateEngine;
  activeDbId = record.id;
  activeDbMeta = {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    generation: record.generation,
    sizeBytes: record.bytes.length,
    tableCount: record.tableCount,
    lastBackupAt: record.lastBackupAt,
    storageFormat: record.storageFormat,
    hasPreviousGeneration: Boolean(record.previousBytes && record.previousBytes.length > 0),
    previousGeneration: record.previousGeneration || 0,
  };
  activeReadOnly = !granted;
  lockMechanism = mechanism;

  return buildActiveSnapshotSummary();
}

async function handleCreateDatabase({ name, template = "empty" }) {
  ensureWasmReady();
  let engine;
  if (template === "starter") {
    engine = wasmMod.WasmRustDb.new_seeded_starter();
  } else if (template === "university") {
    engine = wasmMod.WasmRustDb.new_seeded_university();
  } else {
    engine = new wasmMod.WasmRustDb();
  }

  try {
    const bytes = engine.export_snapshot_bytes();
    const tables = parseBridgeJson(engine.tables_json()).tables || [];
    const summary = await store.createDatabase({
      name,
      bytes,
      tableCount: tables.length,
      sourceKind: template,
      storageFormat: `${bridgeInfo.format_magic} v${bridgeInfo.format_version}`,
    });
    engine.free();
    const opened = await handleOpenDatabase({ dbId: summary.id });
    return {
      ...opened,
      databases: await store.listDatabases(),
    };
  } catch (err) {
    engine.free();
    throw err;
  }
}

async function handleExecute({ sql, role = "admin", mode = "single", dbId = null }) {
  ensureActiveDatabase();
  if (dbId && dbId !== activeDbId) {
    throw new StudioError("stale_database_target", "Active database changed before query started.", {
      category: "generation_conflict",
    });
  }

  const trimmed = String(sql || "").trim();
  if (!trimmed) {
    throw new StudioError("empty_statement", "Enter a SQL statement before running.", {
      category: "sql_error",
    });
  }

  // Enforce read-only mode before running mutations
  const splitRes = parseBridgeJson(wasmMod.split_sql_statements_json(trimmed));
  const statements = splitRes.statements || [];
  if (mode === "single" && statements.length > 1) {
    throw new StudioError(
      "multiple_statements",
      `Editor contains ${statements.length} SQL statements. Select one statement or use "Run Script (Atomic)" to run all statements together.`,
      { category: "sql_error" }
    );
  }

  const prevBytes = activeEngine.export_snapshot_bytes();
  const prevWriteCount = parseBridgeJson(activeEngine.status_json()).write_count || 0;
  if (typeof activeEngine.set_clock_ms === "function") {
    activeEngine.set_clock_ms(Date.now());
  }

  const tEngine0 = performance.now();
  let rawOutput;
  if (mode === "script") {
    rawOutput = activeEngine.execute_script_atomic_json(trimmed, role);
  } else {
    rawOutput = activeEngine.execute_query_json(trimmed, role);
  }
  const engineMs = Number((performance.now() - tEngine0).toFixed(2));

  const parsed = JSON.parse(rawOutput);
  if (!parsed || parsed.ok === false) {
    const err = parsed?.error || {};
    throw new StudioError(err.code || "sql_error", err.message || "SQL execution failed.", {
      category: "sql_error",
      span: err.span || null,
      detail: {
        failedIndex: parsed?.failed_index ?? null,
        failedSql: parsed?.failed_sql ?? null,
        rolledBack: Boolean(parsed?.rolled_back),
      },
    });
  }

  const newStatus = parseBridgeJson(activeEngine.status_json());
  const mutated = (newStatus.write_count || 0) > prevWriteCount || Boolean(parsed.mutated);

  let storageMs = 0;
  if (mutated) {
    if (activeReadOnly) {
      // Revert in-memory mutation immediately and reject cleanly.
      activeEngine.free();
      activeEngine = wasmMod.WasmRustDb.from_snapshot_bytes(prevBytes);
      throw new StudioError(
        "readonly_locked",
        "This database is open in Read-Only mode because another tab holds the writer lock. Close the other tab or click Take Control to write.",
        { category: "readonly_locked" }
      );
    }

    const newBytes = activeEngine.export_snapshot_bytes();
    const tables = parseBridgeJson(activeEngine.tables_json()).tables || [];
    const formatVer = newBytes.length >= 10 ? newBytes[8] | (newBytes[9] << 8) : bridgeInfo.format_version;
    const tStore0 = performance.now();
    try {
      const committed = await store.commitSnapshotCas(activeDbId, activeDbMeta.generation, newBytes, {
        tableCount: tables.length,
        storageFormat: formatVer === 2 ? `${bridgeInfo.format_magic} v2 (CRC32)` : `${bridgeInfo.format_magic} v${formatVer}`,
      });
      storageMs = Number((performance.now() - tStore0).toFixed(2));
      activeDbMeta = committed;
    } catch (commitErr) {
      // Restore prior committed snapshot in worker memory so displayed state is always truthful.
      activeEngine.free();
      activeEngine = wasmMod.WasmRustDb.from_snapshot_bytes(prevBytes);
      throw commitErr;
    }
  }

  return {
    mode,
    mutated,
    engineMs,
    storageMs,
    result: parsed.result || null,
    results: parsed.results || null,
    statementCount: parsed.statement_count || 1,
    trace: parsed.trace || null,
    workspace: buildActiveSnapshotSummary(),
  };
}

function formatStorageVersionLabel(bytes) {
  const formatVer =
    bytes.length >= 10 ? bytes[8] | (bytes[9] << 8) : bridgeInfo.format_version;
  return formatVer === 2
    ? `${bridgeInfo.format_magic} v2 (CRC32)`
    : `${bridgeInfo.format_magic} v${formatVer}`;
}

async function persistCommittedSnapshot(prevBytes, requestId, index, totalCount) {
  if (activeReadOnly) {
    activeEngine.free();
    activeEngine = wasmMod.WasmRustDb.from_snapshot_bytes(prevBytes);
    throw new StudioError(
      "readonly_locked",
      "This database is open in Read-Only mode because another tab holds the writer lock. Close the other tab or click Take Control to write.",
      { category: "readonly_locked" }
    );
  }
  emitProgress(requestId, "saving", { currentIndex: index, totalCount });
  const newBytes = activeEngine.export_snapshot_bytes();
  const tables = parseBridgeJson(activeEngine.tables_json()).tables || [];
  const tStore0 = performance.now();
  try {
    const committed = await store.commitSnapshotCas(
      activeDbId,
      activeDbMeta.generation,
      newBytes,
      {
        tableCount: tables.length,
        storageFormat: formatStorageVersionLabel(newBytes),
      }
    );
    activeDbMeta = committed;
    return Number((performance.now() - tStore0).toFixed(2));
  } catch (commitErr) {
    activeEngine.free();
    activeEngine = wasmMod.WasmRustDb.from_snapshot_bytes(prevBytes);
    throw commitErr;
  }
}

async function handleExecuteBatch(
  { statements, errorPolicy = "stop_on_error", role = "admin", dbId = null, mode = "script" },
  requestId
) {
  ensureActiveDatabase();
  if (dbId && dbId !== activeDbId) {
    throw new StudioError("stale_database_target", "Active database changed before query started.", {
      category: "generation_conflict",
    });
  }
  if (!Array.isArray(statements) || statements.length === 0) {
    throw new StudioError("empty_statement", "No executable SQL statements to run.", {
      category: "sql_error",
    });
  }
  if (statements.length > MAX_BATCH_STATEMENTS) {
    throw new StudioError(
      "limit_exceeded",
      `Batch exceeds maximum limit of ${MAX_BATCH_STATEMENTS} statements.`,
      { category: "sql_error" }
    );
  }

  let totalChars = 0;
  for (const s of statements) {
    if (!s || typeof s.sql !== "string" || !s.sql.trim()) {
      throw new StudioError("empty_statement", "Batch contains an empty SQL statement.", {
        category: "sql_error",
      });
    }
    totalChars += s.sql.length;
    if (totalChars > MAX_MESSAGE_SQL_CHARS) {
      throw new StudioError(
        "limit_exceeded",
        `SQL batch exceeds maximum transfer limit of ${MAX_MESSAGE_SQL_CHARS} characters.`,
        { category: "sql_error" }
      );
    }
  }

  const allowedPolicies = new Set(["stop_on_error", "continue_on_error", "transactional"]);
  const policy = allowedPolicies.has(errorPolicy) ? errorPolicy : "stop_on_error";
  const totalCount = statements.length;

  emitProgress(requestId, "validating", { currentIndex: 0, totalCount });

  const initialStatus = parseBridgeJson(activeEngine.status_json());
  const initiallyInTx = Boolean(initialStatus.in_transaction);

  // Authoritative check via real Rust lexer for explicit transaction commands when transactional mode requested
  let hasExplicitTxControl = false;
  for (const s of statements) {
    if (s.isTxControl) {
      hasExplicitTxControl = true;
      break;
    }
    if (typeof wasmMod.split_sql_spans_json === "function") {
      const spanCheck = JSON.parse(wasmMod.split_sql_spans_json(s.sql));
      if (spanCheck?.ok && Array.isArray(spanCheck.statements)) {
        if (spanCheck.statements.some((st) => st.is_tx_control)) {
          hasExplicitTxControl = true;
          break;
        }
      }
    }
  }

  if (policy === "transactional") {
    if (initiallyInTx) {
      throw new StudioError(
        "transaction_error",
        "An explicit transaction is already active. COMMIT or ROLLBACK it before using Run Script in Transaction.",
        { category: "sql_error" }
      );
    }
    if (hasExplicitTxControl) {
      throw new StudioError(
        "transaction_error",
        "This script already contains explicit transaction commands (BEGIN, COMMIT, ROLLBACK, or SAVEPOINT). RustDB will not silently wrap it in another transaction; use Stop on First Error instead.",
        { category: "sql_error" }
      );
    }
  }

  const batchRecords = [];
  let cachedResultSets = 0;
  let totalEngineMs = 0;
  let totalStorageMs = 0;
  let anyMutated = false;
  let batchStatus = "completed";
  let rolledBack = false;
  let stoppedReason = null;
  let lastTrace = null;

  const markNotExecutedFrom = (startIdx, firstStatus = "not_executed") => {
    for (let k = startIdx; k < totalCount; k++) {
      const st = statements[k];
      batchRecords.push({
        index: k,
        statementNumber: k + 1,
        sql: st.sql,
        command: st.command || "SQL",
        startByte: st.startByte ?? 0,
        endByte: st.endByte ?? st.sql.length,
        startOffset: st.startOffset ?? null,
        endOffset: st.endOffset ?? null,
        startLine: st.startLine ?? 1,
        endLine: st.endLine ?? st.startLine ?? 1,
        status: k === startIdx ? firstStatus : "not_executed",
        durationMs: 0,
        affectedRows: 0,
        returnedRows: 0,
        persistence: "not_saved",
        result: null,
        error: null,
      });
    }
  };

  // --- TRANSACTIONAL SCRIPT MODE (uses real RustDB BEGIN / COMMIT / ROLLBACK) ---
  if (policy === "transactional") {
    const batchPrevBytes = activeEngine.export_snapshot_bytes();
    const beginRaw = JSON.parse(activeEngine.execute_query_json("BEGIN;", role));
    if (!beginRaw || beginRaw.ok === false) {
      const err = beginRaw?.error || {};
      throw new StudioError(err.code || "transaction_error", err.message || "Failed to start transaction.", {
        category: "sql_error",
      });
    }

    for (let i = 0; i < totalCount; i++) {
      if (i > 0) await yieldMacrotask();
      if (cancelRequestedId === requestId) {
        cancelRequestedId = null;
        activeEngine.execute_query_json("ROLLBACK;", role);
        for (const rec of batchRecords) {
          rec.persistence = "rolled_back";
          rec.rolledBack = true;
        }
        markNotExecutedFrom(i, "cancelled");
        batchStatus = "cancelled";
        rolledBack = true;
        return {
          mode,
          errorPolicy: policy,
          status: batchStatus,
          rolledBack,
          stoppedReason: "cancelled",
          mutated: false,
          engineMs: Number(totalEngineMs.toFixed(2)),
          storageMs: 0,
          statementCount: totalCount,
          statements: batchRecords,
          trace: lastTrace,
          workspace: buildActiveSnapshotSummary(),
        };
      }

      const st = statements[i];
      emitProgress(requestId, "running", { currentIndex: i, totalCount, command: st.command });
      if (typeof activeEngine.set_clock_ms === "function") {
        activeEngine.set_clock_ms(Date.now());
      }
      const t0 = performance.now();
      const parsed = JSON.parse(activeEngine.execute_query_json(st.sql, role));
      const dur = Number((performance.now() - t0).toFixed(2));
      totalEngineMs += dur;

      if (!parsed || parsed.ok === false) {
        activeEngine.execute_query_json("ROLLBACK;", role);
        for (const rec of batchRecords) {
          rec.persistence = "rolled_back";
          rec.rolledBack = true;
        }
        const err = parsed?.error || {};
        batchRecords.push({
          index: i,
          statementNumber: i + 1,
          sql: st.sql,
          command: st.command || "SQL",
          startByte: st.startByte ?? 0,
          endByte: st.endByte ?? st.sql.length,
          startOffset: st.startOffset ?? null,
          endOffset: st.endOffset ?? null,
          startLine: st.startLine ?? 1,
          endLine: st.endLine ?? st.startLine ?? 1,
          status: "failed",
          durationMs: dur,
          affectedRows: 0,
          returnedRows: 0,
          persistence: "not_saved",
          result: null,
          error: {
            code: err.code || "sql_error",
            message: err.message || "SQL execution failed.",
            span: err.span || null,
          },
        });
        markNotExecutedFrom(i + 1, "not_executed");
        batchStatus = "failed";
        rolledBack = true;
        stoppedReason = "error_rolled_back";
        return {
          mode,
          errorPolicy: policy,
          status: batchStatus,
          rolledBack,
          stoppedReason,
          mutated: false,
          engineMs: Number(totalEngineMs.toFixed(2)),
          storageMs: 0,
          statementCount: totalCount,
          statements: batchRecords,
          trace: lastTrace,
          workspace: buildActiveSnapshotSummary(),
        };
      }

      lastTrace = parsed.trace || lastTrace;
      const resObj = parsed.result || null;
      const isSelect = resObj?.result_type === "select";
      let keptResult = resObj;
      let resultTruncated = false;
      if (isSelect) {
        if (cachedResultSets >= MAX_CACHED_RESULT_SETS) {
          keptResult = null;
          resultTruncated = true;
        } else {
          cachedResultSets += 1;
        }
      }
      batchRecords.push({
        index: i,
        statementNumber: i + 1,
        sql: st.sql,
        command: resObj?.command || st.command || "SQL",
        startByte: st.startByte ?? 0,
        endByte: st.endByte ?? st.sql.length,
        startOffset: st.startOffset ?? null,
        endOffset: st.endOffset ?? null,
        startLine: st.startLine ?? 1,
        endLine: st.endLine ?? st.startLine ?? 1,
        status: "completed",
        durationMs: dur,
        affectedRows: isSelect ? 0 : resObj?.affected_rows ?? 0,
        returnedRows: isSelect ? resObj?.row_count ?? 0 : 0,
        persistence: "transaction_pending",
        result: keptResult,
        resultTruncated,
        error: null,
      });
    }

    // All statements succeeded inside the real transaction -> COMMIT & persist atomically
    const beforeCommitWrites = parseBridgeJson(activeEngine.status_json()).write_count || 0;
    const commitRaw = JSON.parse(activeEngine.execute_query_json("COMMIT;", role));
    if (!commitRaw || commitRaw.ok === false) {
      activeEngine.execute_query_json("ROLLBACK;", role);
      const err = commitRaw?.error || {};
      throw new StudioError(err.code || "transaction_error", err.message || "Transaction commit failed.", {
        category: "sql_error",
      });
    }
    const afterCommitWrites = parseBridgeJson(activeEngine.status_json()).write_count || 0;
    anyMutated = afterCommitWrites > beforeCommitWrites || Boolean(commitRaw.mutated);
    if (anyMutated) {
      totalStorageMs += await persistCommittedSnapshot(batchPrevBytes, requestId, totalCount - 1, totalCount);
    }
    for (const rec of batchRecords) {
      rec.persistence = anyMutated
        ? rec.result?.result_type === "select"
          ? "read_only"
          : "saved"
        : "read_only";
    }
    return {
      mode,
      errorPolicy: policy,
      status: "completed",
      rolledBack: false,
      stoppedReason: null,
      mutated: anyMutated,
      engineMs: Number(totalEngineMs.toFixed(2)),
      storageMs: Number(totalStorageMs.toFixed(2)),
      statementCount: totalCount,
      statements: batchRecords,
      trace: lastTrace,
      workspace: buildActiveSnapshotSummary(),
    };
  }

  // --- STOP ON FIRST ERROR (default) & CONTINUE ON ERROR ---
  for (let i = 0; i < totalCount; i++) {
    if (i > 0) await yieldMacrotask();
    if (cancelRequestedId === requestId) {
      cancelRequestedId = null;
      markNotExecutedFrom(i, "cancelled");
      batchStatus = "cancelled";
      stoppedReason = "cancelled";
      break;
    }

    const st = statements[i];
    emitProgress(requestId, "running", { currentIndex: i, totalCount, command: st.command });
    const stmtPrevBytes = activeEngine.export_snapshot_bytes();
    const prevWriteCount = parseBridgeJson(activeEngine.status_json()).write_count || 0;
    if (typeof activeEngine.set_clock_ms === "function") {
      activeEngine.set_clock_ms(Date.now());
    }

    const t0 = performance.now();
    const parsed = JSON.parse(activeEngine.execute_query_json(st.sql, role));
    const dur = Number((performance.now() - t0).toFixed(2));
    totalEngineMs += dur;

    if (!parsed || parsed.ok === false) {
      const err = parsed?.error || {};
      const nowInTx = Boolean(parseBridgeJson(activeEngine.status_json()).in_transaction);
      batchRecords.push({
        index: i,
        statementNumber: i + 1,
        sql: st.sql,
        command: st.command || "SQL",
        startByte: st.startByte ?? 0,
        endByte: st.endByte ?? st.sql.length,
        startOffset: st.startOffset ?? null,
        endOffset: st.endOffset ?? null,
        startLine: st.startLine ?? 1,
        endLine: st.endLine ?? st.startLine ?? 1,
        status: "failed",
        durationMs: dur,
        affectedRows: 0,
        returnedRows: 0,
        persistence: "not_saved",
        result: null,
        error: {
          code: err.code || "sql_error",
          message: err.message || "SQL execution failed.",
          span: err.span || null,
        },
      });
      batchStatus = "failed";

      // Respect real transaction failure semantics: NEVER continue inside an open transaction!
      if (policy === "stop_on_error" || nowInTx) {
        stoppedReason = nowInTx && policy === "continue_on_error" ? "active_transaction" : "error";
        markNotExecutedFrom(i + 1, "not_executed");
        break;
      }
      continue;
    }

    lastTrace = parsed.trace || lastTrace;
    const afterStatus = parseBridgeJson(activeEngine.status_json());
    const stmtMutated = (afterStatus.write_count || 0) > prevWriteCount || Boolean(parsed.mutated);
    let persistence = "read_only";

    if (stmtMutated) {
      try {
        totalStorageMs += await persistCommittedSnapshot(stmtPrevBytes, requestId, i, totalCount);
        anyMutated = true;
        persistence = "saved";
      } catch (commitErr) {
        batchRecords.push({
          index: i,
          statementNumber: i + 1,
          sql: st.sql,
          command: parsed.result?.command || st.command || "SQL",
          startByte: st.startByte ?? 0,
          endByte: st.endByte ?? st.sql.length,
          startOffset: st.startOffset ?? null,
          endOffset: st.endOffset ?? null,
          startLine: st.startLine ?? 1,
          endLine: st.endLine ?? st.startLine ?? 1,
          status: "failed",
          durationMs: dur,
          affectedRows: 0,
          returnedRows: 0,
          persistence: "not_saved",
          result: null,
          error: {
            code: commitErr.code || "storage_write_failed",
            message: commitErr.message || "Failed to save database commit.",
            category: commitErr.category || "storage_error",
            span: null,
          },
        });
        batchStatus = "failed";
        stoppedReason = commitErr.category || "storage_error";
        markNotExecutedFrom(i + 1, "not_executed");
        break;
      }
    } else if (afterStatus.in_transaction) {
      persistence = "transaction_pending";
    } else if ((parsed.result?.command || "").toUpperCase() === "ROLLBACK") {
      persistence = "rolled_back";
    }

    const resObj = parsed.result || null;
    const isSelect = resObj?.result_type === "select";
    let keptResult = resObj;
    let resultTruncated = false;
    if (isSelect) {
      if (cachedResultSets >= MAX_CACHED_RESULT_SETS) {
        keptResult = null;
        resultTruncated = true;
      } else {
        cachedResultSets += 1;
      }
    }

    batchRecords.push({
      index: i,
      statementNumber: i + 1,
      sql: st.sql,
      command: resObj?.command || st.command || "SQL",
      startByte: st.startByte ?? 0,
      endByte: st.endByte ?? st.sql.length,
      startOffset: st.startOffset ?? null,
      endOffset: st.endOffset ?? null,
      startLine: st.startLine ?? 1,
      endLine: st.endLine ?? st.startLine ?? 1,
      status: "completed",
      durationMs: dur,
      affectedRows: isSelect ? 0 : resObj?.affected_rows ?? 0,
      returnedRows: isSelect ? resObj?.row_count ?? 0 : 0,
      persistence,
      result: keptResult,
      resultTruncated,
      error: null,
    });
  }

  return {
    mode,
    errorPolicy: policy,
    status: batchStatus,
    rolledBack,
    stoppedReason,
    mutated: anyMutated,
    engineMs: Number(totalEngineMs.toFixed(2)),
    storageMs: Number(totalStorageMs.toFixed(2)),
    statementCount: totalCount,
    statements: batchRecords,
    trace: lastTrace,
    workspace: buildActiveSnapshotSummary(),
  };
}

async function handleInspectRdb({ bytes }) {
  ensureWasmReady();
  const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const res = parseBridgeJson(wasmMod.inspect_snapshot_bytes_json(payload));
  // Also validate full decode cleanly via WasmRustDb.from_snapshot_bytes
  let temp;
  try {
    temp = wasmMod.WasmRustDb.from_snapshot_bytes(payload);
    const tables = parseBridgeJson(temp.tables_json()).tables || [];
    return {
      inspection: res.inspection,
      tables,
      byteLength: payload.length,
    };
  } catch (err) {
    throw new StudioError(
      "import_invalid",
      `Snapshot validation failed: ${err}`,
      { category: "import_invalid" }
    );
  } finally {
    if (temp) temp.free();
  }
}

async function handleImportRdb({ bytes, mode = "new", name = "Imported DB", targetDbId = null }) {
  ensureWasmReady();
  const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let candidate;
  try {
    candidate = wasmMod.WasmRustDb.from_snapshot_bytes(payload);
  } catch (err) {
    throw new StudioError("import_invalid", `Invalid .rdb snapshot: ${err}`, {
      category: "import_invalid",
    });
  }

  try {
    const verifiedBytes = candidate.export_snapshot_bytes();
    const tables = parseBridgeJson(candidate.tables_json()).tables || [];
    const formatVer =
      verifiedBytes.length >= 10 ? verifiedBytes[8] | (verifiedBytes[9] << 8) : bridgeInfo.format_version;
    const storageFormat =
      formatVer === 2
        ? `${bridgeInfo.format_magic} v2 (CRC32)`
        : `${bridgeInfo.format_magic} v${formatVer}`;
    if (mode === "replace" && targetDbId) {
      if (targetDbId !== activeDbId) {
        throw new StudioError("generation_conflict", "Open the target database before replacing it.", {
          category: "generation_conflict",
        });
      }
      if (activeReadOnly) {
        throw new StudioError("readonly_locked", "Cannot replace a read-only database.", {
          category: "readonly_locked",
        });
      }
      const committed = await store.commitSnapshotCas(activeDbId, activeDbMeta.generation, verifiedBytes, {
        tableCount: tables.length,
        storageFormat,
      });
      activeEngine.free();
      activeEngine = candidate;
      candidate = null;
      activeDbMeta = committed;
      return {
        workspace: buildActiveSnapshotSummary(),
        databases: await store.listDatabases(),
      };
    }

    const summary = await store.createDatabase({
      name,
      bytes: verifiedBytes,
      tableCount: tables.length,
      sourceKind: "imported_rdb",
      storageFormat,
    });
    candidate.free();
    candidate = null;
    const opened = await handleOpenDatabase({ dbId: summary.id });
    return {
      workspace: opened,
      databases: await store.listDatabases(),
    };
  } finally {
    if (candidate) candidate.free();
  }
}

async function handleExportRdb({ dbId = null }) {
  ensureWasmReady();
  let bytes;
  let name;
  let targetId = dbId || activeDbId;
  if (targetId === activeDbId && activeEngine) {
    bytes = activeEngine.export_snapshot_bytes();
    name = activeDbMeta.name;
  } else {
    const record = await store.getDatabaseRecord(targetId);
    if (!record) {
      throw new StudioError("db_not_found", "Database not found for export.", { category: "workspace" });
    }
    bytes = new Uint8Array(record.bytes);
    name = record.name;
  }

  const updated = await store.markBackupCompleted(targetId).catch(() => null);
  if (updated && targetId === activeDbId) {
    activeDbMeta = updated;
  }

  const safeSlug = String(name || "rustdb")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "rustdb";
  return {
    filename: `${safeSlug}.rdb`,
    bytes,
    sizeBytes: bytes.length,
    database: updated || activeDbMeta,
  };
}

async function handleExportCorruptRaw({ dbId }) {
  const record = await store.getDatabaseRecord(dbId);
  if (!record) {
    throw new StudioError("db_not_found", "Database record not found.", { category: "workspace" });
  }
  const safeSlug = String(record.name || "corrupt")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-") || "corrupt";
  return {
    filename: `${safeSlug}-raw-gen${record.generation}.rdb`,
    bytes: new Uint8Array(record.bytes),
    sizeBytes: record.bytes.length,
  };
}

async function dispatch(op, params = {}, requestId = null) {
  switch (op) {
    case "HELLO":
      return handleHello(params);
    case "ENABLE_TEMPORARY_MODE":
      return handleEnableTemporaryMode();
    case "LIST_DATABASES":
      return { databases: await store.listDatabases() };
    case "CREATE_DATABASE":
      return handleCreateDatabase(params);
    case "OPEN_DATABASE":
      return handleOpenDatabase(params);
    case "RENAME_DATABASE": {
      const updated = await store.renameDatabase(params.dbId, params.name);
      if (params.dbId === activeDbId && updated) activeDbMeta = updated;
      return { database: updated, databases: await store.listDatabases() };
    }
    case "DUPLICATE_DATABASE": {
      const created = await store.duplicateDatabase(params.dbId, params.name);
      return { database: created, databases: await store.listDatabases() };
    }
    case "DELETE_DATABASE": {
      if (params.dbId === activeDbId) {
        await store.releaseWriterLock();
        releaseActiveEngine();
      }
      await store.deleteDatabase(params.dbId);
      return { deletedId: params.dbId, databases: await store.listDatabases() };
    }
    case "TAKE_WRITER_LOCK": {
      if (!activeDbId) throw new StudioError("no_active_database", "No database is open.");
      return handleOpenDatabase({ dbId: activeDbId, forceReadOnly: false });
    }
    case "RELOAD_ACTIVE": {
      if (!activeDbId) throw new StudioError("no_active_database", "No database is open.");
      return handleOpenDatabase({ dbId: activeDbId, forceReadOnly: activeReadOnly });
    }
    case "RECOVER_PREVIOUS": {
      const restored = await store.recoverPreviousGeneration(params.dbId);
      const opened = await handleOpenDatabase({ dbId: restored.id });
      return { workspace: opened, databases: await store.listDatabases() };
    }
    case "EXECUTE":
      return handleExecute(params);
    case "EXECUTE_BATCH":
      return handleExecuteBatch(params, requestId);
    case "SPLIT_STATEMENTS":
      ensureWasmReady();
      return parseBridgeJson(wasmMod.split_sql_statements_json(params.sql || ""));
    case "SPLIT_SQL_SPANS":
      ensureWasmReady();
      return parseBridgeJson(wasmMod.split_sql_spans_json(params.sql || ""));
    case "VALIDATE_SQL":
      ensureWasmReady();
      return JSON.parse(wasmMod.validate_sql_json(params.sql || ""));
    case "GET_SCHEMA":
      ensureActiveDatabase();
      return buildActiveSnapshotSummary();
    case "GET_INSPECT":
      ensureActiveDatabase();
      return {
        ...parseBridgeJson(activeEngine.inspect_json()),
        workspace: buildActiveSnapshotSummary(),
      };
    case "INSPECT_RDB":
      return handleInspectRdb(params);
    case "IMPORT_RDB":
      return handleImportRdb(params);
    case "EXPORT_RDB":
      return handleExportRdb(params);
    case "EXPORT_CORRUPT_RAW":
      return handleExportCorruptRaw(params);
    case "GET_STORAGE_STATUS":
      return {
        storageMode: store.persistent ? "indexeddb" : "temporary-memory",
        adapterName: store.adapterName,
        estimate: await store.getStorageEstimate(),
        database: activeDbMeta,
        readOnly: activeReadOnly,
        lockMechanism,
        mimeWarning,
      };
    case "REQUEST_PERSIST":
      return store.requestPersistentStorage();
    case "SHUTDOWN":
      await store.releaseWriterLock();
      releaseActiveEngine();
      return { shutdown: true };
    default:
      throw new StudioError("unsupported_operation", `Unsupported worker operation "${op}".`, {
        category: "unsupported",
      });
  }
}

self.addEventListener("message", (event) => {
  const validated = validateWorkerRequest(event.data);
  if (!validated) return;
  if (validated.error) {
    self.postMessage({ requestId: validated.requestId, ok: false, error: validated.error.toJSON() });
    return;
  }
  const { requestId, op, params } = validated;

  // Cooperative cancel bypasses workQueue immediately so running batch loops abort cleanly.
  if (op === "CANCEL_BATCH") {
    cancelRequestedId = typeof params.targetRequestId === "string" ? params.targetRequestId : null;
    self.postMessage({ requestId, ok: true, payload: { cancelSignalled: true } });
    return;
  }

  workQueue = workQueue
    .then(() => dispatch(op, params, requestId))
    .then((payload) => {
      const transfers = [];
      if (payload?.bytes instanceof Uint8Array) {
        transfers.push(payload.bytes.buffer);
      }
      self.postMessage({ requestId, ok: true, payload }, transfers);
    })
    .catch((err) => {
      const studioErr = hydrateStudioError(err);
      self.postMessage({ requestId, ok: false, error: studioErr.toJSON() });
    });
});
