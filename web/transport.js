/**
 * RustDB Workbench Transport Layer
 *
 * Supports two verified execution modes sharing the exact same RustDB engine:
 * 1. Native HTTP mode: talks to local 127.0.0.1 rustdb-server backed by NativeFileStore (.rdb).
 * 2. Browser WASM mode: loads the compiled RustDB engine (wasm32-unknown-unknown) and persists
 *    RUSTDB01 binary snapshots in browser IndexedDB with revision conflict checks.
 *
 * Neither mode implements SQL parsing or relational execution in JavaScript.
 */

const IDB_DB_NAME = "rustdb_wasm_storage";
const IDB_STORE_NAME = "snapshots";
const IDB_KEY = "university_main";

export class TransportError extends Error {
  constructor(code, message, { span = null, uncertain = false, httpStatus = 0 } = {}) {
    super(message);
    this.name = "TransportError";
    this.code = code || "transport_error";
    this.span = span;
    this.uncertain = uncertain;
    this.httpStatus = httpStatus;
  }
}

/**
 * Creates the appropriate transport (Native loopback server or Browser WASM + IndexedDB).
 */
export async function createTransport() {
  // Probe native local server only on loopback origins (rustdb-server binds 127.0.0.1 only).
  const isLoopback =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "[::1]";
  if (window.RUSTDB_FORCE_WASM !== true && isLoopback) {
    try {
      const resp = await fetch("/api/status", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      const contentType = resp.headers.get("content-type") || "";
      if (resp.ok && contentType.includes("application/json")) {
        const status = await resp.json();
        if (status && status.ok && status.mode === "native") {
          return new NativeHttpTransport(status);
        }
      }
    } catch {
      // Fall through to WASM detection when static site is hosted without native server.
    }
  }

  // Attempt loading compiled RustDB WASM module for static Vercel / browser playground mode.
  const wasmTransport = new WasmIndexedDbTransport();
  await wasmTransport.init();
  return wasmTransport;
}

class NativeHttpTransport {
  constructor(initialStatus) {
    this.mode = "native";
    this.csrfToken = initialStatus.csrf_token;
    this.initialStatus = initialStatus;
  }

  async _request(path, { method = "GET", body = null, role = "admin", isMutation = false } = {}) {
    const headers = { Accept: "application/json" };
    if (role) {
      headers["X-RustDB-Role"] = role;
    }
    if (method !== "GET" && method !== "HEAD") {
      headers["X-RustDB-Token"] = this.csrfToken;
      if (body !== null) {
        headers["Content-Type"] = "application/json";
      }
    }

    let resp;
    try {
      resp = await fetch(path, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
    } catch {
      throw new TransportError(
        "network_interrupted",
        isMutation
          ? "Connection to local RustDB server was lost after submitting a write. The change may have committed; state will be refreshed before any retry."
          : "Unable to reach the local RustDB server on 127.0.0.1.",
        { uncertain: isMutation }
      );
    }

    let data = null;
    try {
      data = await resp.json();
    } catch {
      throw new TransportError(
        "invalid_response",
        `Unexpected non-JSON response (HTTP ${resp.status}).`,
        { uncertain: isMutation, httpStatus: resp.status }
      );
    }

    if (!resp.ok || (data && data.ok === false)) {
      const err = (data && data.error) || {};
      throw new TransportError(
        err.code || `http_${resp.status}`,
        err.message || `Request failed with HTTP ${resp.status}`,
        { span: err.span || null, httpStatus: resp.status }
      );
    }
    return data;
  }

  async getStatus() {
    const data = await this._request("/api/status");
    this.csrfToken = data.csrf_token;
    return data;
  }

  async getTables() {
    return this._request("/api/tables");
  }

  async getTableSchema(name) {
    return this._request(`/api/tables/${encodeURIComponent(name)}/schema`);
  }

  async getInspect() {
    return this._request("/api/inspect");
  }

  async executeQuery(sql, role) {
    const isMutation = !/^\s*(--[^\n]*\n\s*)*(select|explain)\b/i.test(sql);
    return this._request("/api/query", {
      method: "POST",
      body: { sql, role },
      role,
      isMutation,
    });
  }

  async getUniversityOverview() {
    return this._request("/api/university/overview");
  }

  async createEntity(entity, payload, role) {
    return this._request(`/api/university/${entity}`, {
      method: "POST",
      body: payload,
      role,
      isMutation: true,
    });
  }

  async updateEntity(entity, originalId, payload, role) {
    return this._request(`/api/university/${entity}/${encodeURIComponent(String(originalId))}`, {
      method: "PUT",
      body: payload,
      role,
      isMutation: true,
    });
  }

  async deleteEntity(entity, id, role) {
    return this._request(`/api/university/${entity}/${encodeURIComponent(String(id))}`, {
      method: "DELETE",
      role,
      isMutation: true,
    });
  }

  async seedUniversity(role) {
    return this._request("/api/admin/seed", {
      method: "POST",
      role,
      isMutation: true,
    });
  }

  async downloadBackupBytes() {
    const resp = await fetch("/api/backup/download", { cache: "no-store" });
    if (!resp.ok) {
      throw new TransportError("backup_failed", `Backup download failed (HTTP ${resp.status}).`);
    }
    const buf = await resp.arrayBuffer();
    return {
      filename: `backup-${this.initialStatus.db_name || "rustdb.rdb"}`,
      bytes: new Uint8Array(buf),
    };
  }
}

/**
 * Browser WebAssembly + IndexedDB Transport
 * Uses the exact same compiled pure-Rust `rustdb-engine` via `./wasm/rustdb_wasm.js`.
 */
class WasmIndexedDbTransport {
  constructor() {
    this.mode = "wasm";
    this.engine = null;
    this.revision = 0;
    this.idbAvailable = true;
    this.unsavedWarning = null;
  }

  async init() {
    let mod;
    try {
      mod = await import("./wasm/rustdb_wasm.js");
      await mod.default();
    } catch (err) {
      throw new TransportError(
        "engine_unavailable",
        `Could not reach local native server (/api/status) and WebAssembly engine bundle is unavailable: ${err.message}`
      );
    }
    this.wasmMod = mod;

    // Load previously saved RUSTDB01 snapshot from IndexedDB, or seed fresh synthetic demo.
    let saved = null;
    try {
      saved = await idbGetRecord();
    } catch {
      this.idbAvailable = false;
      this.unsavedWarning = "IndexedDB is unavailable in this browser context; changes stay in memory for this tab only.";
    }

    if (saved && saved.bytes instanceof Uint8Array && saved.bytes.length > 0) {
      try {
        this.engine = mod.WasmRustDb.from_snapshot_bytes(saved.bytes);
        this.revision = saved.revision || 1;
        return;
      } catch {
        // Corrupt stored bytes are reported cleanly rather than silently hidden.
        throw new TransportError(
          "storage_corrupt",
          "Stored browser IndexedDB snapshot failed RUSTDB01 binary validation. Clear site data or import a valid .rdb backup."
        );
      }
    }

    this.engine = mod.WasmRustDb.new_seeded_university();
    const bytes = this.engine.export_snapshot_bytes();
    this.revision = 1;
    if (this.idbAvailable) {
      try {
        await idbPutRecordCas(bytes, 0, this.revision);
      } catch {
        this.idbAvailable = false;
        this.unsavedWarning = "IndexedDB write failed on initialization; running in volatile memory mode.";
      }
    }
  }

  _parseJsonResult(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (parsed && parsed.ok === false) {
      const err = parsed.error || {};
      throw new TransportError(err.code || "engine_error", err.message || "Engine error", {
        span: err.span || null,
      });
    }
    return parsed;
  }

  async _withTabLock(fn) {
    if (navigator.locks && typeof navigator.locks.request === "function") {
      return navigator.locks.request("rustdb_wasm_snapshot_lock", fn);
    }
    return fn();
  }

  async _commitIfMutated(prevBytes, fn) {
    return this._withTabLock(async () => {
      // Check for concurrent tab revision updates before mutating.
      if (this.idbAvailable) {
        try {
          const latest = await idbGetRecord();
          if (latest && latest.revision > this.revision) {
            throw new TransportError(
              "tab_conflict",
              "Another browser tab committed a newer snapshot. Refreshing to the latest IndexedDB state before retrying.",
              { uncertain: true }
            );
          }
        } catch (err) {
          if (err instanceof TransportError) throw err;
        }
      }

      const result = fn();
      const newBytes = this.engine.export_snapshot_bytes();

      // Persist new RUSTDB01 bytes to IndexedDB BEFORE declaring commit success.
      if (this.idbAvailable) {
        const nextRev = this.revision + 1;
        try {
          await idbPutRecordCas(newBytes, this.revision, nextRev);
          this.revision = nextRev;
          this.unsavedWarning = null;
        } catch (idbErr) {
          // Restore prior in-memory snapshot so displayed state never falsely claims persistence.
          this.engine = this.wasmMod.WasmRustDb.from_snapshot_bytes(prevBytes);
          throw new TransportError(
            "indexeddb_write_failed",
            `Browser IndexedDB storage rejected the commit (${idbErr.message || "quota/storage error"}). Prior committed state has been preserved.`,
            { uncertain: false }
          );
        }
      }
      return result;
    });
  }

  async getStatus() {
    const status = this._parseJsonResult(this.engine.status_json());
    status.unsaved_warning = this.unsavedWarning;
    status.revision = this.revision;
    return status;
  }

  async getTables() {
    return this._parseJsonResult(this.engine.tables_json());
  }

  async getTableSchema(name) {
    return this._parseJsonResult(this.engine.table_schema_json(name));
  }

  async getInspect() {
    return this._parseJsonResult(this.engine.inspect_json());
  }

  async executeQuery(sql, role) {
    const isReadOnly = /^\s*(--[^\n]*\n\s*)*(select|explain)\b/i.test(sql);
    if (isReadOnly) {
      return this._parseJsonResult(this.engine.execute_query_json(sql, role));
    }
    const prevBytes = this.engine.export_snapshot_bytes();
    return this._commitIfMutated(prevBytes, () =>
      this._parseJsonResult(this.engine.execute_query_json(sql, role))
    );
  }

  async getUniversityOverview() {
    return this._parseJsonResult(this.engine.university_overview_json());
  }

  async createEntity(entity, payload, role) {
    const prevBytes = this.engine.export_snapshot_bytes();
    return this._commitIfMutated(prevBytes, () =>
      this._parseJsonResult(this.engine.university_mutate_json("create", entity, "", JSON.stringify(payload), role))
    );
  }

  async updateEntity(entity, originalId, payload, role) {
    const prevBytes = this.engine.export_snapshot_bytes();
    return this._commitIfMutated(prevBytes, () =>
      this._parseJsonResult(
        this.engine.university_mutate_json("update", entity, String(originalId), JSON.stringify(payload), role)
      )
    );
  }

  async deleteEntity(entity, id, role) {
    const prevBytes = this.engine.export_snapshot_bytes();
    return this._commitIfMutated(prevBytes, () =>
      this._parseJsonResult(this.engine.university_mutate_json("delete", entity, String(id), "{}", role))
    );
  }

  async seedUniversity(role) {
    const prevBytes = this.engine.export_snapshot_bytes();
    return this._commitIfMutated(prevBytes, () =>
      this._parseJsonResult(this.engine.seed_university_json(role))
    );
  }

  async downloadBackupBytes() {
    const bytes = this.engine.export_snapshot_bytes();
    return { filename: "rustdb-browser-backup.rdb", bytes };
  }

  async importSnapshotBytes(bytes) {
    if (bytes.length > 32 * 1024 * 1024) {
      throw new TransportError("limit_exceeded", "Snapshot exceeds 32 MiB maximum limit.");
    }
    // Validate completely through Rust decoder BEFORE replacing browser state.
    const candidate = this.wasmMod.WasmRustDb.from_snapshot_bytes(bytes);
    const verifiedBytes = candidate.export_snapshot_bytes();
    return this._withTabLock(async () => {
      if (this.idbAvailable) {
        const latest = await idbGetRecord();
        const nextRev = ((latest && latest.revision) || this.revision) + 1;
        await idbPutRecordUnconditional(verifiedBytes, nextRev);
        this.revision = nextRev;
      }
      this.engine = candidate;
      return { ok: true, bytes: verifiedBytes.length };
    });
  }

  async reloadFromIndexedDb() {
    if (!this.idbAvailable) return;
    const latest = await idbGetRecord();
    if (latest && latest.bytes instanceof Uint8Array) {
      this.engine = this.wasmMod.WasmRustDb.from_snapshot_bytes(latest.bytes);
      this.revision = latest.revision || this.revision;
    }
  }
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not supported"));
      return;
    }
    const req = indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

async function idbGetRecord() {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, "readonly");
    const store = tx.objectStore(IDB_STORE_NAME);
    const req = store.get(IDB_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error("IndexedDB read failed"));
    tx.oncomplete = () => db.close();
  });
}

async function idbPutRecordCas(bytes, expectedRevision, nextRevision) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, "readwrite");
    const store = tx.objectStore(IDB_STORE_NAME);
    const getReq = store.get(IDB_KEY);
    getReq.onsuccess = () => {
      const current = getReq.result;
      const currentRev = current ? current.revision || 0 : 0;
      if (expectedRevision > 0 && currentRev !== expectedRevision) {
        tx.abort();
        reject(new Error("Concurrent tab revision conflict in IndexedDB"));
        return;
      }
      store.put({ bytes, revision: nextRevision, updatedAt: Date.now() }, IDB_KEY);
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("IndexedDB commit failed"));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error("IndexedDB transaction aborted"));
    };
  });
}

async function idbPutRecordUnconditional(bytes, nextRevision) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, "readwrite");
    const store = tx.objectStore(IDB_STORE_NAME);
    store.put({ bytes, revision: nextRevision, updatedAt: Date.now() }, IDB_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("IndexedDB import write failed"));
    };
  });
}
