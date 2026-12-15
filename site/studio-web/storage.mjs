// Multi-database crash-safe browser persistence layer for RustDB Web Studio.
//
// Guarantees & honest boundaries:
// - Uses IndexedDB (rustdb_studio_v2) with single-transaction atomic CAS snapshot commits.
// - Resolves commit promises ONLY on IDBTransaction.oncomplete (never request.onsuccess).
// - Retains the previous committed generation (previousBytes) for 1-step corruption recovery.
// - Migrates any legacy rustdb_wasm_storage/university_main snapshot non-destructively.
// - Uses Web Locks (navigator.locks) per database ID for single-writer cross-tab coordination,
//   backed by generation compare-and-swap inside IndexedDB so stale writers cannot overwrite
//   newer generations even after lease loss.
// - Never silently falls back to ephemeral memory for an existing database on storage failure.

import { StudioError } from "./protocol.mjs";

const STUDIO_IDB_NAME = "rustdb_studio_v2";
const STUDIO_IDB_VERSION = 1;
const STORE_DATABASES = "databases";

const LEGACY_IDB_NAME = "rustdb_wasm_storage";
const LEGACY_STORE = "snapshots";
const LEGACY_KEY = "university_main";

const BROADCAST_CHANNEL_NAME = "rustdb_studio_sync_v2";
export const MAX_LOCAL_DATABASES = 50;

function generateDbId() {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `db_${Date.now().toString(36)}_${rand}`;
}

function summarizeRecord(rec) {
  return {
    id: rec.id,
    name: rec.name,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    generation: rec.generation,
    sizeBytes: rec.sizeBytes ?? (rec.bytes ? rec.bytes.length : 0),
    tableCount: rec.tableCount ?? 0,
    lastBackupAt: rec.lastBackupAt ?? null,
    storageFormat: rec.storageFormat || "RUSTDB01 v1",
    hasPreviousGeneration: Boolean(rec.previousBytes && rec.previousBytes.length > 0),
    previousGeneration: rec.previousGeneration || 0,
    sourceKind: rec.sourceKind || "user",
  };
}

function isQuotaError(err) {
  if (!err) return false;
  const name = err.name || "";
  const msg = String(err.message || "");
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    /quota/i.test(msg)
  );
}

function openStudioIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(
        new StudioError(
          "storage_unavailable",
          "IndexedDB is not available in this browser context.",
          { category: "storage_unavailable" }
        )
      );
      return;
    }
    let req;
    try {
      req = indexedDB.open(STUDIO_IDB_NAME, STUDIO_IDB_VERSION);
    } catch (err) {
      reject(
        new StudioError(
          "storage_unavailable",
          `Browser blocked access to IndexedDB: ${err.message || err}`,
          { category: "storage_unavailable" }
        )
      );
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DATABASES)) {
        db.createObjectStore(STORE_DATABASES, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(
        new StudioError(
          "storage_unavailable",
          `Could not open browser IndexedDB (${req.error?.message || "access denied"}).`,
          { category: "storage_unavailable" }
        )
      );
  });
}

async function readLegacySnapshotIfPresent() {
  if (typeof indexedDB === "undefined") return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(LEGACY_IDB_NAME, 1);
      let createdFresh = false;
      req.onupgradeneeded = () => {
        // Legacy DB did not exist; do not create an empty legacy database.
        createdFresh = true;
        if (!req.result.objectStoreNames.contains(LEGACY_STORE)) {
          req.result.createObjectStore(LEGACY_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (createdFresh || !db.objectStoreNames.contains(LEGACY_STORE)) {
          db.close();
          resolve(null);
          return;
        }
        try {
          const tx = db.transaction(LEGACY_STORE, "readonly");
          const getReq = tx.objectStore(LEGACY_STORE).get(LEGACY_KEY);
          getReq.onsuccess = () => {
            const val = getReq.result;
            if (val && val.bytes instanceof Uint8Array && val.bytes.length > 0) {
              resolve({
                bytes: val.bytes,
                revision: val.revision || 1,
                updatedAt: val.updatedAt || Date.now(),
              });
            } else {
              resolve(null);
            }
          };
          getReq.onerror = () => resolve(null);
          tx.oncomplete = () => db.close();
          tx.onerror = () => db.close();
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export class IndexedDbDatabaseStore {
  constructor({ senderId = null } = {}) {
    this.adapterName = "IndexedDB (RUSTDB01 snapshots)";
    this.persistent = true;
    this._senderId = senderId;
    this._channel =
      typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(BROADCAST_CHANNEL_NAME) : null;
    this._activeLock = null; // { dbId, release }
  }

  broadcast(event) {
    if (!this._channel) return;
    try {
      this._channel.postMessage({ ...event, senderId: this._senderId, ts: Date.now() });
    } catch {
      /* ignore closed channel */
    }
  }

  async inspectAvailability({ migrateLegacy = true, inspectSnapshotFn = null } = {}) {
    const db = await openStudioIdb();
    db.close();

    let list = await this.listDatabases();
    if (migrateLegacy && list.length === 0) {
      const legacy = await readLegacySnapshotIfPresent();
      if (legacy) {
        let tableCount = 0;
        let valid = true;
        if (typeof inspectSnapshotFn === "function") {
          try {
            const info = inspectSnapshotFn(legacy.bytes);
            tableCount = info.table_count ?? 0;
          } catch {
            valid = false;
          }
        }
        if (valid) {
          await this.createDatabase({
            name: "Imported Playground DB",
            bytes: legacy.bytes,
            tableCount,
            sourceKind: "migrated_v1",
            initialGeneration: Math.max(1, legacy.revision || 1),
          });
          list = await this.listDatabases();
        }
      }
    }

    const estimate = await this.getStorageEstimate();
    return {
      available: true,
      adapterName: this.adapterName,
      persistent: true,
      databases: list,
      estimate,
    };
  }

  async getStorageEstimate() {
    const out = {
      quotaBytes: null,
      usageBytes: null,
      persisted: null,
      estimateSupported: false,
      persistSupported: false,
    };
    if (typeof navigator !== "undefined" && navigator.storage) {
      if (typeof navigator.storage.estimate === "function") {
        try {
          const est = await navigator.storage.estimate();
          out.estimateSupported = true;
          out.quotaBytes = typeof est.quota === "number" ? est.quota : null;
          out.usageBytes = typeof est.usage === "number" ? est.usage : null;
        } catch {
          /* report unknown honestly */
        }
      }
      if (typeof navigator.storage.persisted === "function") {
        try {
          out.persistSupported = true;
          out.persisted = Boolean(await navigator.storage.persisted());
        } catch {
          /* report unknown honestly */
        }
      }
    }
    return out;
  }

  async requestPersistentStorage() {
    if (
      typeof navigator !== "undefined" &&
      navigator.storage &&
      typeof navigator.storage.persist === "function"
    ) {
      try {
        const granted = Boolean(await navigator.storage.persist());
        const estimate = await this.getStorageEstimate();
        return { supported: true, granted, estimate };
      } catch {
        return { supported: true, granted: false, estimate: await this.getStorageEstimate() };
      }
    }
    return { supported: false, granted: false, estimate: await this.getStorageEstimate() };
  }

  async acquireWriterLock(dbId) {
    await this.releaseWriterLock();
    if (typeof navigator === "undefined" || !navigator.locks || typeof navigator.locks.request !== "function") {
      // Without Web Locks, rely on IndexedDB CAS fencing per commit.
      return { granted: true, mechanism: "idb_cas_only" };
    }

    const lockName = `rustdb_studio_writer_${dbId}`;
    return new Promise((resolve) => {
      let settled = false;
      navigator.locks
        .request(lockName, { mode: "exclusive", ifAvailable: true }, (lock) => {
          if (!lock) {
            settled = true;
            resolve({ granted: false, mechanism: "web_locks" });
            return;
          }
          return new Promise((releaseLock) => {
            this._activeLock = { dbId, release: releaseLock };
            settled = true;
            resolve({ granted: true, mechanism: "web_locks" });
          });
        })
        .catch(() => {
          if (!settled) resolve({ granted: true, mechanism: "idb_cas_only" });
        });
    });
  }

  async releaseWriterLock() {
    if (this._activeLock) {
      const release = this._activeLock.release;
      this._activeLock = null;
      try {
        release();
      } catch {
        /* already released */
      }
    }
  }

  async listDatabases() {
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATABASES, "readonly");
      const req = tx.objectStore(STORE_DATABASES).getAll();
      let records = [];
      req.onsuccess = () => {
        records = (req.result || [])
          .map(summarizeRecord)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      };
      req.onerror = () => reject(new StudioError("storage_read_failed", "Failed to list databases.", { category: "storage_error" }));
      tx.oncomplete = () => {
        db.close();
        resolve(records);
      };
      tx.onerror = () => {
        db.close();
        reject(new StudioError("storage_read_failed", tx.error?.message || "Failed to read database list.", { category: "storage_error" }));
      };
    });
  }

  async getDatabaseRecord(id) {
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATABASES, "readonly");
      const req = tx.objectStore(STORE_DATABASES).get(id);
      let record = null;
      req.onsuccess = () => {
        record = req.result || null;
      };
      req.onerror = () =>
        reject(new StudioError("storage_read_failed", "Failed to read database snapshot.", { category: "storage_error" }));
      tx.oncomplete = () => {
        db.close();
        resolve(record);
      };
      tx.onerror = () => {
        db.close();
        reject(new StudioError("storage_read_failed", tx.error?.message || "Failed to open database record.", { category: "storage_error" }));
      };
    });
  }

  async createDatabase({
    name,
    bytes,
    tableCount = 0,
    sourceKind = "user",
    storageFormat = "RUSTDB01 v1",
    initialGeneration = 1,
  }) {
    const cleanName = String(name || "").trim();
    if (!cleanName || cleanName.length > 80) {
      throw new StudioError("invalid_db_name", "Database name must be between 1 and 80 characters.", {
        category: "validation",
      });
    }

    const now = Date.now();
    const record = {
      id: generateDbId(),
      name: cleanName,
      createdAt: now,
      updatedAt: now,
      generation: initialGeneration,
      bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      previousBytes: null,
      previousGeneration: 0,
      sizeBytes: bytes.length,
      tableCount,
      lastBackupAt: null,
      storageFormat,
      sourceKind,
    };

    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      let validationErr = null;
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      const objectStore = tx.objectStore(STORE_DATABASES);
      const getAllReq = objectStore.getAll();
      getAllReq.onsuccess = () => {
        const existing = getAllReq.result || [];
        if (existing.length >= MAX_LOCAL_DATABASES) {
          validationErr = new StudioError(
            "limit_exceeded",
            `Browser workspace limit reached (${MAX_LOCAL_DATABASES} local databases). Export and delete unused databases first.`,
            { category: "validation" }
          );
          tx.abort();
          return;
        }
        if (existing.some((d) => String(d.name || "").toLowerCase() === cleanName.toLowerCase())) {
          validationErr = new StudioError(
            "duplicate_db_name",
            `A database named "${cleanName}" already exists. Choose a distinct name.`,
            { category: "validation" }
          );
          tx.abort();
          return;
        }
        objectStore.add(record);
      };
      getAllReq.onerror = () => {
        validationErr = new StudioError("storage_read_failed", "Failed to verify existing databases.", {
          category: "storage_error",
        });
        tx.abort();
      };
      tx.oncomplete = () => {
        db.close();
        this.broadcast({ type: "db_created", dbId: record.id });
        resolve(summarizeRecord(record));
      };
      tx.onerror = () => {
        db.close();
        if (validationErr) {
          reject(validationErr);
          return;
        }
        const err = tx.error;
        reject(
          new StudioError(
            isQuotaError(err) ? "quota_exceeded" : "storage_write_failed",
            isQuotaError(err)
              ? "Browser storage quota exceeded while creating database. Export existing databases or free site storage."
              : `Failed to save new database: ${err?.message || "IndexedDB write error"}`,
            { category: isQuotaError(err) ? "quota_exceeded" : "storage_error" }
          )
        );
      };
      tx.onabort = () => {
        db.close();
        if (validationErr) {
          reject(validationErr);
          return;
        }
        const err = tx.error;
        reject(
          new StudioError(
            isQuotaError(err) ? "quota_exceeded" : "storage_aborted",
            isQuotaError(err)
              ? "Browser storage quota exceeded; creation aborted."
              : `Database creation transaction aborted: ${err?.message || "unknown error"}`,
            { category: isQuotaError(err) ? "quota_exceeded" : "storage_error" }
          )
        );
      };
    });
  }

  async commitSnapshotCas(id, expectedGeneration, newBytes, { tableCount = 0, storageFormat = "RUSTDB01 v1" } = {}) {
    const payload = newBytes instanceof Uint8Array ? newBytes : new Uint8Array(newBytes);
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      let conflictErr = null;
      let updatedSummary = null;
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      const store = tx.objectStore(STORE_DATABASES);
      const getReq = store.get(id);

      getReq.onsuccess = () => {
        const current = getReq.result;
        if (!current) {
          conflictErr = new StudioError(
            "db_not_found",
            "Database record no longer exists in browser storage (it may have been deleted in another tab).",
            { category: "generation_conflict" }
          );
          tx.abort();
          return;
        }
        if (current.generation !== expectedGeneration) {
          conflictErr = new StudioError(
            "generation_conflict",
            `Another tab committed generation ${current.generation} (expected ${expectedGeneration}). Reload the latest snapshot before retrying.`,
            { category: "generation_conflict", uncertain: false }
          );
          tx.abort();
          return;
        }
        const nextRecord = {
          ...current,
          previousBytes: current.bytes,
          previousGeneration: current.generation,
          bytes: payload,
          generation: current.generation + 1,
          updatedAt: Date.now(),
          sizeBytes: payload.length,
          tableCount,
          storageFormat,
        };
        updatedSummary = summarizeRecord(nextRecord);
        store.put(nextRecord);
      };

      getReq.onerror = () => {
        conflictErr = new StudioError("storage_read_failed", "Could not verify committed generation before save.", {
          category: "storage_error",
        });
        tx.abort();
      };

      tx.oncomplete = () => {
        db.close();
        this.broadcast({ type: "db_committed", dbId: id, generation: updatedSummary.generation });
        resolve(updatedSummary);
      };

      tx.onerror = () => {
        db.close();
        if (conflictErr) {
          reject(conflictErr);
          return;
        }
        const err = tx.error;
        reject(
          new StudioError(
            isQuotaError(err) ? "quota_exceeded" : "storage_write_failed",
            isQuotaError(err)
              ? "Browser storage quota exceeded. Prior committed generation is preserved; export a .rdb backup or free browser storage."
              : `Storage commit failed (${err?.message || "IndexedDB error"}). Prior committed generation is preserved.`,
            { category: isQuotaError(err) ? "quota_exceeded" : "storage_error" }
          )
        );
      };

      tx.onabort = () => {
        db.close();
        if (conflictErr) {
          reject(conflictErr);
          return;
        }
        const err = tx.error;
        reject(
          new StudioError(
            isQuotaError(err) ? "quota_exceeded" : "storage_aborted",
            isQuotaError(err)
              ? "Browser storage quota exceeded; transaction aborted and prior committed generation is preserved."
              : `IndexedDB transaction aborted (${err?.message || "storage error"}). Prior committed generation is preserved.`,
            { category: isQuotaError(err) ? "quota_exceeded" : "storage_error" }
          )
        );
      };
    });
  }

  async renameDatabase(id, newName) {
    const cleanName = String(newName || "").trim();
    if (!cleanName || cleanName.length > 80) {
      throw new StudioError("invalid_db_name", "Database name must be between 1 and 80 characters.", {
        category: "validation",
      });
    }

    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      let summary = null;
      let validationErr = null;
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      const store = tx.objectStore(STORE_DATABASES);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = getAllReq.result || [];
        const current = all.find((d) => d.id === id);
        if (!current) {
          validationErr = new StudioError("db_not_found", "Database not found for rename.", {
            category: "storage_error",
          });
          tx.abort();
          return;
        }
        if (all.some((d) => d.id !== id && String(d.name || "").toLowerCase() === cleanName.toLowerCase())) {
          validationErr = new StudioError(
            "duplicate_db_name",
            `A database named "${cleanName}" already exists.`,
            { category: "validation" }
          );
          tx.abort();
          return;
        }
        const updated = { ...current, name: cleanName, updatedAt: Date.now() };
        summary = summarizeRecord(updated);
        store.put(updated);
      };
      tx.oncomplete = () => {
        db.close();
        this.broadcast({ type: "db_renamed", dbId: id, name: cleanName });
        resolve(summary);
      };
      tx.onerror = () => {
        db.close();
        reject(
          validationErr ||
            new StudioError("storage_write_failed", tx.error?.message || "Failed to rename database.", {
              category: "storage_error",
            })
        );
      };
      tx.onabort = () => {
        db.close();
        reject(
          validationErr ||
            new StudioError("db_not_found", "Database rename transaction aborted.", {
              category: "storage_error",
            })
        );
      };
    });
  }

  async duplicateDatabase(sourceId, newName) {
    const source = await this.getDatabaseRecord(sourceId);
    if (!source) {
      throw new StudioError("db_not_found", "Source database not found.", { category: "storage_error" });
    }
    return this.createDatabase({
      name: newName,
      bytes: new Uint8Array(source.bytes),
      tableCount: source.tableCount,
      sourceKind: "duplicate",
      storageFormat: source.storageFormat,
    });
  }

  async deleteDatabase(id) {
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      tx.objectStore(STORE_DATABASES).delete(id);
      tx.oncomplete = () => {
        db.close();
        this.broadcast({ type: "db_deleted", dbId: id });
        resolve({ deletedId: id });
      };
      tx.onerror = () => {
        db.close();
        reject(new StudioError("storage_write_failed", tx.error?.message || "Failed to delete database.", { category: "storage_error" }));
      };
      tx.onabort = () => {
        db.close();
        reject(new StudioError("storage_aborted", tx.error?.message || "Database delete transaction aborted.", { category: "storage_error" }));
      };
    });
  }

  async markBackupCompleted(id) {
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      let summary = null;
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      const store = tx.objectStore(STORE_DATABASES);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const current = getReq.result;
        if (!current) return;
        const updated = { ...current, lastBackupAt: Date.now() };
        summary = summarizeRecord(updated);
        store.put(updated);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(summary);
      };
      tx.onerror = () => {
        db.close();
        reject(new StudioError("storage_write_failed", "Failed to record backup timestamp.", { category: "storage_error" }));
      };
    });
  }

  async recoverPreviousGeneration(id) {
    const db = await openStudioIdb();
    return new Promise((resolve, reject) => {
      let err = null;
      let summary = null;
      const tx = db.transaction(STORE_DATABASES, "readwrite");
      const store = tx.objectStore(STORE_DATABASES);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const current = getReq.result;
        if (!current || !current.previousBytes) {
          err = new StudioError(
            "no_previous_generation",
            "No previous valid snapshot generation is available for this database.",
            { category: "storage_corrupt" }
          );
          tx.abort();
          return;
        }
        const restored = {
          ...current,
          bytes: current.previousBytes,
          generation: current.generation + 1,
          sizeBytes: current.previousBytes.length,
          previousBytes: null,
          previousGeneration: 0,
          updatedAt: Date.now(),
        };
        summary = summarizeRecord(restored);
        store.put(restored);
      };
      tx.oncomplete = () => {
        db.close();
        this.broadcast({ type: "db_recovered", dbId: id });
        resolve(summary);
      };
      tx.onerror = () => {
        db.close();
        reject(err || new StudioError("storage_write_failed", "Failed to recover previous generation.", { category: "storage_error" }));
      };
      tx.onabort = () => {
        db.close();
        reject(err || new StudioError("storage_aborted", "Recovery aborted.", { category: "storage_error" }));
      };
    });
  }
}

/**
 * Explicit temporary memory-only database store.
 * Activated ONLY when the user explicitly selects Temporary Mode after IndexedDB is unavailable.
 */
export class MemoryDatabaseStore {
  constructor() {
    this.adapterName = "Temporary Memory (unsaved across reload)";
    this.persistent = false;
    this.records = new Map();
  }

  broadcast() {}
  async acquireWriterLock() {
    return { granted: true, mechanism: "memory_tab_only" };
  }
  async releaseWriterLock() {}

  async getStorageEstimate() {
    return {
      quotaBytes: null,
      usageBytes: null,
      persisted: false,
      estimateSupported: false,
      persistSupported: false,
    };
  }

  async requestPersistentStorage() {
    return { supported: false, granted: false, estimate: await this.getStorageEstimate() };
  }

  async listDatabases() {
    return [...this.records.values()]
      .map(summarizeRecord)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async getDatabaseRecord(id) {
    return this.records.get(id) || null;
  }

  async createDatabase({ name, bytes, tableCount = 0, sourceKind = "temporary", storageFormat = "RUSTDB01 v1" }) {
    const cleanName = String(name || "").trim();
    if (!cleanName || cleanName.length > 80) {
      throw new StudioError("invalid_db_name", "Database name must be between 1 and 80 characters.", { category: "validation" });
    }
    for (const r of this.records.values()) {
      if (r.name.toLowerCase() === cleanName.toLowerCase()) {
        throw new StudioError("duplicate_db_name", `A database named "${cleanName}" already exists.`, { category: "validation" });
      }
    }
    const now = Date.now();
    const record = {
      id: generateDbId(),
      name: cleanName,
      createdAt: now,
      updatedAt: now,
      generation: 1,
      bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      previousBytes: null,
      previousGeneration: 0,
      sizeBytes: bytes.length,
      tableCount,
      lastBackupAt: null,
      storageFormat,
      sourceKind,
    };
    this.records.set(record.id, record);
    return summarizeRecord(record);
  }

  async commitSnapshotCas(id, expectedGeneration, newBytes, { tableCount = 0, storageFormat = "RUSTDB01 v1" } = {}) {
    const current = this.records.get(id);
    if (!current || current.generation !== expectedGeneration) {
      throw new StudioError("generation_conflict", "Generation mismatch in temporary store.", { category: "generation_conflict" });
    }
    const payload = newBytes instanceof Uint8Array ? newBytes : new Uint8Array(newBytes);
    const updated = {
      ...current,
      previousBytes: current.bytes,
      previousGeneration: current.generation,
      bytes: payload,
      generation: current.generation + 1,
      updatedAt: Date.now(),
      sizeBytes: payload.length,
      tableCount,
      storageFormat,
    };
    this.records.set(id, updated);
    return summarizeRecord(updated);
  }

  async renameDatabase(id, newName) {
    const current = this.records.get(id);
    if (!current) throw new StudioError("db_not_found", "Database not found.", { category: "storage_error" });
    const cleanName = String(newName || "").trim();
    for (const r of this.records.values()) {
      if (r.id !== id && r.name.toLowerCase() === cleanName.toLowerCase()) {
        throw new StudioError("duplicate_db_name", `A database named "${cleanName}" already exists.`, { category: "validation" });
      }
    }
    current.name = cleanName;
    current.updatedAt = Date.now();
    return summarizeRecord(current);
  }

  async duplicateDatabase(sourceId, newName) {
    const src = this.records.get(sourceId);
    if (!src) throw new StudioError("db_not_found", "Source database not found.", { category: "storage_error" });
    return this.createDatabase({
      name: newName,
      bytes: new Uint8Array(src.bytes),
      tableCount: src.tableCount,
      sourceKind: "duplicate",
      storageFormat: src.storageFormat,
    });
  }

  async deleteDatabase(id) {
    this.records.delete(id);
    return { deletedId: id };
  }

  async markBackupCompleted(id) {
    const current = this.records.get(id);
    if (!current) return null;
    current.lastBackupAt = Date.now();
    return summarizeRecord(current);
  }

  async recoverPreviousGeneration(id) {
    const current = this.records.get(id);
    if (!current || !current.previousBytes) {
      throw new StudioError("no_previous_generation", "No previous snapshot generation exists.", { category: "storage_corrupt" });
    }
    current.bytes = current.previousBytes;
    current.previousBytes = null;
    current.generation += 1;
    current.sizeBytes = current.bytes.length;
    return summarizeRecord(current);
  }
}
