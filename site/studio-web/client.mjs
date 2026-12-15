// Typed BrowserEngineClient managing the dedicated Web Worker lifecycle,
// startup state machine, bounded retry, duplicate-init guard, stale-response drop,
// and real query cancellation (worker terminate + committed generation reload).

import { PROTOCOL_VERSION, STARTUP_STATES, StudioError, hydrateStudioError } from "./protocol.mjs";

export class BrowserEngineClient {
  constructor({
    workerUrl,
    manifestUrl,
    expectedBuildId = null,
    pinnedAssets = null,
    onStateChange = null,
    onExternalSync = null,
  }) {
    this.workerUrl = workerUrl;
    this.manifestUrl = manifestUrl;
    this.expectedBuildId = expectedBuildId;
    this.pinnedAssets = pinnedAssets;
    this.onStateChange = onStateChange;
    this.onExternalSync = onExternalSync;

    this.worker = null;
    this.pending = new Map();
    this.reqSeq = 0;
    this.sessionEpoch = 0;
    this.initPromise = null;
    this.startupState = STARTUP_STATES.BOOT;
    this.helloPayload = null;
    this.activeDbId = null;
    this.activeGeneration = 0;
    this.isTemporaryMode = false;
    this.clientId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    this._channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("rustdb_studio_sync_v2")
        : null;
    if (this._channel) {
      this._channel.addEventListener("message", (ev) => {
        if (ev.data?.senderId && ev.data.senderId === this.clientId) return;
        if (typeof this.onExternalSync === "function") {
          this.onExternalSync(ev.data);
        }
      });
    }
  }

  setState(next, detail = null) {
    this.startupState = next;
    if (typeof this.onStateChange === "function") {
      this.onStateChange(next, detail);
    }
  }

  _spawnWorker() {
    this._destroyWorker();
    if (typeof Worker === "undefined") {
      throw new StudioError(
        "worker_unavailable",
        "Dedicated Web Workers are not supported in this browser.",
        { category: "worker_failed", recoverable: false }
      );
    }

    const epoch = ++this.sessionEpoch;
    let worker;
    try {
      worker = new Worker(this.workerUrl, { type: "module" });
    } catch (err) {
      throw new StudioError(
        "worker_spawn_failed",
        `Failed to start dedicated WebAssembly worker (${this.workerUrl}): ${err.message || err}`,
        { category: "worker_failed" }
      );
    }

    worker.addEventListener("message", (ev) => {
      if (epoch !== this.sessionEpoch) return;
      const msg = ev.data || {};
      if (msg.type === "progress") {
        const entry = this.pending.get(msg.requestId);
        if (entry && typeof entry.onProgress === "function") {
          entry.onProgress(msg);
        }
        return;
      }
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      this.pending.delete(msg.requestId);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.payload);
      } else {
        entry.reject(hydrateStudioError(msg.error));
      }
    });

    worker.addEventListener("error", (ev) => {
      if (epoch !== this.sessionEpoch) return;
      const err = new StudioError(
        "worker_crashed",
        `Engine worker failed to load or crashed: ${ev.message || "module load error"}`,
        { category: "worker_failed" }
      );
      this._rejectAllPending(err);
    });

    this.worker = worker;
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  _destroyWorker() {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        /* already terminated */
      }
      this.worker = null;
    }
    this._rejectAllPending(
      new StudioError("worker_terminated", "Worker was terminated.", { category: "cancelled" })
    );
  }

  call(op, params = {}, { timeoutMs = 30000, transfer = [], onProgress = null, onRequestId = null } = {}) {
    if (!this.worker) {
      return Promise.reject(
        new StudioError("worker_not_started", "Engine worker is not running.", {
          category: "worker_failed",
        })
      );
    }
    const requestId = `req_${this.sessionEpoch}_${++this.reqSeq}`;
    if (typeof onRequestId === "function") onRequestId(requestId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(
          new StudioError(
            "query_timeout",
            `Operation ${op} exceeded the ${Math.round(timeoutMs / 1000)}s time budget. You can cancel and recover cleanly from the last committed snapshot.`,
            { category: "timeout" }
          )
        );
      }, timeoutMs);

      this.pending.set(requestId, { resolve, reject, timer, op, onProgress });
      this.worker.postMessage({ requestId, op, params, protocol: PROTOCOL_VERSION }, transfer);
    });
  }

  /**
   * Initialize the browser engine once (deduplicating concurrent startup clicks).
   */
  async init({ forceRetry = false } = {}) {
    if (this.initPromise && !forceRetry) {
      return this.initPromise;
    }
    this.initPromise = this._doInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  async _doInit() {
    this.setState(STARTUP_STATES.LOADING_ASSETS, "Loading WebAssembly worker and build manifest...");
    this._spawnWorker();
    this.setState(STARTUP_STATES.INITIALIZING_ENGINE, "Compiling RustDB WebAssembly engine...");
    try {
      const hello = await this.call(
        "HELLO",
        {
          manifestUrl: this.manifestUrl,
          expectedBuildId: this.expectedBuildId,
          pinnedAssets: this.pinnedAssets,
          clientId: this.clientId,
        },
        { timeoutMs: 25000 }
      );
      this.helloPayload = hello;
      this.setState(STARTUP_STATES.INSPECTING_STORAGE, "Inspecting browser storage...");
      return hello;
    } catch (err) {
      const studioErr = hydrateStudioError(err);
      this.setState(STARTUP_STATES.ERROR, studioErr.message);
      throw studioErr;
    }
  }

  async enableTemporaryMode() {
    const res = await this.call("ENABLE_TEMPORARY_MODE");
    this.isTemporaryMode = true;
    this.activeDbId = null;
    this.activeGeneration = 0;
    this.setState(STARTUP_STATES.TEMPORARY, "Running in temporary memory mode (export .rdb to save).");
    return res;
  }

  async listDatabases() {
    const res = await this.call("LIST_DATABASES");
    return res.databases || [];
  }

  async createDatabase({ name, template = "empty" }) {
    this.setState(STARTUP_STATES.OPENING_WORKSPACE, `Creating database "${name}"...`);
    const res = await this.call("CREATE_DATABASE", { name, template });
    this._syncActiveFromWorkspace(res);
    return res;
  }

  async openDatabase(dbId, { forceReadOnly = false } = {}) {
    this.setState(STARTUP_STATES.OPENING_WORKSPACE, "Opening database...");
    const res = await this.call("OPEN_DATABASE", { dbId, forceReadOnly });
    this._syncActiveFromWorkspace(res);
    return res;
  }

  async renameDatabase(dbId, name) {
    return this.call("RENAME_DATABASE", { dbId, name });
  }

  async duplicateDatabase(dbId, name) {
    return this.call("DUPLICATE_DATABASE", { dbId, name });
  }

  async deleteDatabase(dbId) {
    const res = await this.call("DELETE_DATABASE", { dbId });
    if (dbId === this.activeDbId) {
      this.activeDbId = null;
      this.activeGeneration = 0;
    }
    return res;
  }

  async takeWriterLock() {
    const res = await this.call("TAKE_WRITER_LOCK");
    this._syncActiveFromWorkspace(res);
    return res;
  }

  async reloadActive() {
    const res = await this.call("RELOAD_ACTIVE");
    this._syncActiveFromWorkspace(res);
    return res;
  }

  async recoverPrevious(dbId) {
    const res = await this.call("RECOVER_PREVIOUS", { dbId });
    this._syncActiveFromWorkspace(res.workspace);
    return res;
  }

  async execute({ sql, role = "admin", mode = "single", timeoutMs = 15000 }) {
    const targetDbId = this.activeDbId;
    const res = await this.call("EXECUTE", { sql, role, mode, dbId: targetDbId }, { timeoutMs });
    if (res.workspace) {
      this._syncActiveFromWorkspace(res.workspace);
    }
    return res;
  }

  async executeBatch({
    statements,
    errorPolicy = "stop_on_error",
    role = "admin",
    mode = "script",
    timeoutMs = 30000,
    onProgress = null,
  }) {
    const targetDbId = this.activeDbId;
    let activeReqId = null;
    this._activeBatchReqId = null;
    try {
      const res = await this.call(
        "EXECUTE_BATCH",
        { statements, errorPolicy, role, mode, dbId: targetDbId },
        {
          timeoutMs,
          onProgress,
          onRequestId: (id) => {
            activeReqId = id;
            this._activeBatchReqId = id;
          },
        }
      );
      if (res.workspace) {
        this._syncActiveFromWorkspace(res.workspace);
      }
      return res;
    } finally {
      if (this._activeBatchReqId === activeReqId) {
        this._activeBatchReqId = null;
      }
    }
  }

  async requestCooperativeCancel() {
    if (!this.worker || !this._activeBatchReqId) return false;
    try {
      await this.call(
        "CANCEL_BATCH",
        { targetRequestId: this._activeBatchReqId },
        { timeoutMs: 300 }
      );
      return true;
    } catch {
      return false;
    }
  }

  async splitStatements(sql) {
    return this.call("SPLIT_STATEMENTS", { sql });
  }

  async splitSqlSpans(sql) {
    return this.call("SPLIT_SQL_SPANS", { sql });
  }

  async validateSql(sql) {
    return this.call("VALIDATE_SQL", { sql });
  }

  async getInspect() {
    return this.call("GET_INSPECT");
  }

  async inspectRdb(bytes) {
    const copy = new Uint8Array(bytes);
    return this.call("INSPECT_RDB", { bytes: copy }, { transfer: [copy.buffer] });
  }

  async importRdb({ bytes, mode = "new", name = "Imported DB", targetDbId = null }) {
    const copy = new Uint8Array(bytes);
    const res = await this.call(
      "IMPORT_RDB",
      { bytes: copy, mode, name, targetDbId },
      { transfer: [copy.buffer] }
    );
    if (res.workspace) this._syncActiveFromWorkspace(res.workspace);
    return res;
  }

  async exportRdb(dbId = null) {
    return this.call("EXPORT_RDB", { dbId: dbId || this.activeDbId });
  }

  async exportCorruptRaw(dbId) {
    return this.call("EXPORT_CORRUPT_RAW", { dbId });
  }

  async getStorageStatus() {
    return this.call("GET_STORAGE_STATUS");
  }

  async requestPersist() {
    return this.call("REQUEST_PERSIST");
  }

  /**
   * Real query cancellation: terminates the running Web Worker, restarts a clean worker,
   * and reloads the active database from the last committed IndexedDB generation.
   * Honestly reports whether the interrupted operation had already committed before stop.
   */
  async cancelAndRecover() {
    const priorDbId = this.activeDbId;
    const priorGen = this.activeGeneration;
    const wasTemporary = this.isTemporaryMode;

    this._destroyWorker();
    this.initPromise = null;

    await this.init({ forceRetry: true });
    if (wasTemporary) {
      await this.enableTemporaryMode();
      return {
        recovered: true,
        committedBeforeCancel: false,
        workspace: null,
        message: "Stopped running query. Temporary memory database was reset on worker restart.",
      };
    }

    if (!priorDbId) {
      return {
        recovered: true,
        committedBeforeCancel: false,
        workspace: null,
        message: "Stopped running query and restarted WebAssembly worker.",
      };
    }

    const reopened = await this.openDatabase(priorDbId);
    const committedBeforeCancel = reopened.database.generation > priorGen;
    return {
      recovered: true,
      committedBeforeCancel,
      workspace: reopened,
      message: committedBeforeCancel
        ? `Operation had already committed generation ${reopened.database.generation} before cancellation took effect; showing committed state.`
        : `Query cancelled. Reopened last committed generation ${reopened.database.generation}.`,
    };
  }

  _syncActiveFromWorkspace(ws) {
    if (!ws || !ws.database) return;
    this.activeDbId = ws.database.id;
    this.activeGeneration = ws.database.generation;
    if (ws.storageMode === "temporary-memory") {
      this.setState(STARTUP_STATES.TEMPORARY, "Temporary memory mode");
    } else if (ws.readOnly) {
      this.setState(STARTUP_STATES.READONLY, "Read-only (writer lock held by another tab)");
    } else {
      this.setState(STARTUP_STATES.READY, "Ready");
    }
  }
}
