/* RustDB Data Foundry homepage controller:
   1. Interactive Three.js 3D Data Core (lazy-imported when visible & motion enabled;
      static SVG poster renders at t=0 and under prefers-reduced-motion: reduce).
   2. Real Browser WebAssembly SQL Lab (lazy-loads /playground/wasm/rustdb_wasm.js
      on user interaction; runs authentic pure-Rust crates/engine in memory).
   3. Accessible keyboard tabs for the local environment switcher. */
(() => {
  "use strict";

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ========================================================================
     1. 3D DATA CORE CONTROLLER
     ======================================================================== */
  const stage = document.querySelector("[data-core-stage]");
  if (stage) {
    const canvas = stage.querySelector("canvas");
    const anchorsEl = stage.querySelector("[data-core-anchors]");
    const modeButtons = [...document.querySelectorAll("[data-core-mode]")];
    const pauseBtn = document.querySelector("[data-core-pause]");
    const captionEl = document.querySelector("[data-core-caption]");

    const MOTION_KEY = "rustdb_core_paused";
    const pointer = { x: 0, y: 0 };
    const pinIndices = [4, 2, 0]; // L4 Parser, L2 PK Index, L0 Snapshot
    const pinNodes = [];

    let scene = null;
    let loading = false;
    let visible = false;
    let paused = false;
    let contextLost = false;
    let rafId = 0;
    let lastTs = 0;
    let seconds = 1.65;
    let settleElapsed = 0;
    let mode = stage.dataset.mode || "overview";

    try {
      paused = localStorage.getItem(MOTION_KEY) === "1";
    } catch {
      paused = false;
    }

    function buildPins() {
      if (!anchorsEl || pinNodes.length) return;
      for (const layerIdx of pinIndices) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "core-pin";
        btn.dataset.layerIndex = String(layerIdx);
        const code = document.createElement("span");
        code.className = "pin-code";
        const label = document.createElement("span");
        btn.append(code, label);
        btn.addEventListener("click", () => {
          if (!scene) return;
          const mappedMode = layerIdx === 0 ? "storage" : layerIdx === 2 ? "query" : "overview";
          selectMode(mappedMode, layerIdx);
        });
        anchorsEl.appendChild(btn);
        pinNodes.push({ btn, code, label, layerIdx });
      }
    }

    function updatePins() {
      if (!scene || !anchorsEl || !pinNodes.length) return;
      const anchors = scene.getProjectedAnchors();
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      for (const node of pinNodes) {
        const pt = anchors[node.layerIdx];
        if (!pt) continue;
        const cx = Math.max(96, Math.min(w - 96, pt.x));
        const cy = Math.max(24, Math.min(h - 24, pt.y));
        node.btn.classList.toggle("is-active", pt.active);
        node.btn.style.transform = `translate(${Math.round(cx)}px, ${Math.round(cy)}px) translate(-50%, -50%)`;
        node.code.textContent = pt.code;
        node.label.textContent = pt.label;
      }
    }

    function isAvailable() {
      return Boolean(scene) && !contextLost && !reduced.matches;
    }

    function shouldAnimate() {
      return isAvailable() && visible && !paused && !document.hidden;
    }

    function syncPauseUi() {
      if (!pauseBtn) return;
      pauseBtn.hidden = !isAvailable();
      pauseBtn.setAttribute("aria-pressed", String(paused));
      pauseBtn.textContent = paused ? "Resume motion" : "Pause motion";
    }

    function renderFrame(ts) {
      rafId = 0;
      if (!shouldAnimate()) {
        syncLifecycle();
        return;
      }
      const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.045) : 1 / 60;
      lastTs = ts;
      seconds += dt;
      settleElapsed = Math.min(0.65, settleElapsed + dt);
      const settleProgress = 1 - Math.pow(1 - settleElapsed / 0.65, 3);
      scene.draw(seconds, 1 - Math.exp(-dt * 6.5), pointer, { settleProgress });
      updatePins();
      rafId = requestAnimationFrame(renderFrame);
    }

    function syncLifecycle() {
      stage.dataset.renderer = isAvailable() ? "webgl" : "static";
      syncPauseUi();
      if (shouldAnimate()) {
        if (!rafId) rafId = requestAnimationFrame(renderFrame);
      } else {
        cancelAnimationFrame(rafId);
        rafId = 0;
        lastTs = 0;
      }
    }

    function resize() {
      if (!isAvailable()) return;
      const { clientWidth, clientHeight } = stage;
      if (!clientWidth || !clientHeight) return;
      scene.resize(clientWidth, clientHeight);
      scene.draw(seconds, 1, pointer, { settleProgress: 1 });
      updatePins();
    }

    function selectMode(nextMode, explicitLayer = -2) {
      mode = nextMode;
      stage.dataset.mode = mode;
      modeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.coreMode === mode)));
      if (scene) {
        scene.setMode(mode);
        if (explicitLayer >= -1) scene.setSelectedLayer(explicitLayer);
        if (captionEl) captionEl.textContent = scene.getCaption();
        if (isAvailable() && !shouldAnimate()) {
          scene.draw(seconds, 1, pointer, { settleProgress: 1 });
          updatePins();
        }
      } else if (captionEl) {
        const fallbacks = {
          overview: "Five actual RustDB stages from SQL parse to single-file snapshot.",
          query: "PrimaryKeyIndexScan routes id = 2 through the rebuilt PK hash map to the copper row.",
          storage: "RUSTDB01 v1 writes a complete synced temp file, then atomically renames under .lock.",
          integrity: "Duplicate PRIMARY KEY rejected at the constraint bridge; storage plinth stays untouched.",
        };
        captionEl.textContent = fallbacks[mode] || fallbacks.overview;
      }
    }

    async function loadScene() {
      if (loading || !visible || reduced.matches || !window.WebGL2RenderingContext) return;
      loading = true;
      try {
        const gl = canvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          powerPreference: "high-performance",
        });
        if (!gl) return;
        const { createDataCoreScene } = await import("./data-core-scene.js");
        const initialTheme = document.documentElement.getAttribute("data-theme") || "dark";
        scene = createDataCoreScene(canvas, gl, { theme: initialTheme });
        scene.setMode(mode);
        buildPins();
        const ro = new ResizeObserver(resize);
        ro.observe(stage);
        window.addEventListener("pagehide", () => {
          ro.disconnect();
          cancelAnimationFrame(rafId);
          if (scene) scene.dispose();
        }, { once: true });
        resize();
        syncLifecycle();
      } catch {
        scene = null;
        syncLifecycle();
      }
    }

    modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => selectMode(btn.dataset.coreMode));
    });

    if (pauseBtn) {
      pauseBtn.addEventListener("click", () => {
        paused = !paused;
        try {
          localStorage.setItem(MOTION_KEY, paused ? "1" : "0");
        } catch {
          /* ignore */
        }
        syncLifecycle();
      });
    }

    // Damped pointer parallax & layer picking without interfering with touch scroll
    stage.addEventListener("pointermove", (e) => {
      if (!isAvailable() || e.pointerType === "touch") return;
      if (e.target.closest("button")) {
        scene.setHoveredLayer(-1);
        return;
      }
      const r = stage.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
      const hit = scene.pickLayer(pointer.x, -pointer.y);
      scene.setHoveredLayer(hit);
      if (!shouldAnimate()) {
        scene.draw(seconds, 0.35, pointer, { settleProgress: 1 });
        updatePins();
      }
    });
    stage.addEventListener("pointerleave", () => {
      pointer.x = 0;
      pointer.y = 0;
      if (scene) scene.setHoveredLayer(-1);
    });
    stage.addEventListener("click", (e) => {
      if (!isAvailable() || e.target.closest("button")) return;
      const r = stage.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      const ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
      const hit = scene.pickLayer(nx, ny);
      if (hit >= 0) {
        const mapped = hit === 0 ? "storage" : hit === 2 ? "query" : hit === 3 ? "integrity" : "overview";
        selectMode(mapped, hit);
      }
    });

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      contextLost = true;
      syncLifecycle();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      contextLost = false;
      requestAnimationFrame(() => {
        resize();
        syncLifecycle();
      });
    });

    window.addEventListener("rustdb:themechange", (e) => {
      if (!scene) return;
      scene.applyTheme(e.detail?.theme || "dark");
      if (isAvailable()) {
        scene.draw(seconds, 1, pointer, { settleProgress: 1 });
      }
    });

    document.addEventListener("visibilitychange", syncLifecycle);
    reduced.addEventListener("change", () => {
      if (reduced.matches && document.activeElement === pauseBtn) {
        modeButtons[0]?.focus();
      }
      loadScene();
      resize();
      syncLifecycle();
    });

    if ("IntersectionObserver" in window && "ResizeObserver" in window) {
      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        loadScene();
        syncLifecycle();
      });
      io.observe(stage);
    }
  }

  /* ========================================================================
     2. REAL BROWSER WASM SQL LAB (Lazy-loaded on Run / Preset Interaction)
     ======================================================================== */
  const lab = document.querySelector("[data-sql-lab]");
  if (lab) {
    const presetButtons = [...document.querySelectorAll("[data-lab-preset]")];
    const inputEl = lab.querySelector("[data-lab-input]");
    const runBtn = lab.querySelector("[data-lab-run]");
    const resetBtn = lab.querySelector("[data-lab-reset]");
    const statusEl = lab.querySelector("[data-lab-status]");
    const metaEl = lab.querySelector("[data-lab-meta]");
    const timingEl = lab.querySelector("[data-lab-timing]");
    const outputEl = lab.querySelector("[data-lab-output]");
    const traceSteps = [...lab.querySelectorAll("[data-trace-stage]")];
    const traceTexts = [0, 1, 2, 3].map((n) => lab.querySelector(`[data-trace-${n}]`));

    const SEED_STATEMENTS = [
      "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done BOOLEAN);",
      "INSERT INTO notes VALUES (1, 'Read the storage format', false);",
      "INSERT INTO notes VALUES (2, 'Try EXPLAIN', true);",
      "INSERT INTO notes (id, title) VALUES (3, 'Back up the file');",
      "UPDATE notes SET done = true WHERE id = 1;",
    ];

    let wasmMod = null;
    let db = null;
    let reqId = 0;

    function createFreshDb(mod) {
      const instance = new mod.WasmRustDb();
      for (const stmt of SEED_STATEMENTS) {
        const res = JSON.parse(instance.execute_query_json(stmt, "admin"));
        if (!res.ok) throw new Error(res.error?.message || "Seed failed");
      }
      return instance;
    }

    async function ensureWasm() {
      if (db) return db;
      statusEl.textContent = "Loading pure-Rust WebAssembly engine...";
      if (!wasmMod) {
        wasmMod = await import("/playground/wasm/rustdb_wasm.js");
        await wasmMod.default();
      }
      db = createFreshDb(wasmMod);
      statusEl.textContent = "Pure-Rust rustdb-engine active in browser WebAssembly";
      return db;
    }

    function setTrace(states, details) {
      traceSteps.forEach((stepEl, i) => {
        stepEl.classList.toggle("is-active", states[i] === "ok");
        stepEl.classList.toggle("is-error", states[i] === "err");
        if (traceTexts[i] && details[i]) traceTexts[i].textContent = details[i];
      });
    }

    function renderWireTable(result) {
      outputEl.textContent = "";
      if (result.result_type === "select") {
        const wrap = document.createElement("div");
        wrap.className = "table-scroll";
        wrap.setAttribute("role", "region");
        wrap.setAttribute("aria-label", "SQL query output");
        wrap.tabIndex = 0;

        const table = document.createElement("table");
        table.className = "data is-compact";

        const thead = document.createElement("thead");
        const hr = document.createElement("tr");
        (result.columns || []).forEach((col) => {
          const th = document.createElement("th");
          th.scope = "col";
          th.textContent = col;
          hr.appendChild(th);
        });
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");
        if (!result.rows || result.rows.length === 0) {
          const tr = document.createElement("tr");
          const td = document.createElement("td");
          td.colSpan = Math.max(1, (result.columns || []).length);
          td.className = "meta";
          td.textContent = "Query returned 0 matching rows.";
          tr.appendChild(td);
          tbody.appendChild(tr);
        } else {
          for (const row of result.rows) {
            const tr = document.createElement("tr");
            for (const cell of row) {
              const td = document.createElement("td");
              if (!cell || cell.type === "null") {
                const code = document.createElement("code");
                code.textContent = "NULL";
                td.appendChild(code);
              } else if (cell.type === "integer") {
                td.className = "num";
                td.textContent = String(cell.value);
              } else if (cell.type === "boolean") {
                td.className = "mono";
                td.textContent = cell.value ? "true" : "false";
              } else {
                td.textContent = String(cell.value);
              }
              tr.appendChild(td);
            }
            tbody.appendChild(tr);
          }
        }
        table.appendChild(tbody);
        wrap.appendChild(table);
        outputEl.appendChild(wrap);
      } else {
        const notice = document.createElement("div");
        notice.className = "notice is-ok";
        const p = document.createElement("p");
        p.textContent = `${result.message} (${result.affected_rows} row(s) affected).`;
        notice.appendChild(p);
        outputEl.appendChild(notice);
      }
    }

    function renderError(code, message) {
      outputEl.textContent = "";
      const box = document.createElement("div");
      box.className = "notice is-warning";
      box.setAttribute("role", "alert");
      const title = document.createElement("p");
      title.className = "notice-title mono";
      title.textContent = `[${code}]`;
      const body = document.createElement("p");
      body.textContent = message;
      box.append(title, body);
      outputEl.appendChild(box);
    }

    async function runQuery() {
      const sql = (inputEl.value || "").trim();
      if (!sql) {
        renderError("empty_query", "Enter a SQL statement before clicking Run.");
        return;
      }
      const myReq = ++reqId;
      runBtn.disabled = true;
      metaEl.textContent = "Executing in WebAssembly...";
      try {
        const instance = await ensureWasm();
        if (myReq !== reqId) return;
        const t0 = performance.now();
        const payload = JSON.parse(instance.execute_query_json(sql, "admin"));
        const elapsedMs = performance.now() - t0;
        if (myReq !== reqId) return;

        timingEl.textContent = `${elapsedMs.toFixed(2)} ms (browser WASM)`;
        if (payload.ok) {
          const trace = payload.trace || {};
          const res = payload.result;
          setTrace(
            ["ok", "ok", "ok", "ok"],
            [
              `${trace.token_count ?? "?"} tokens`,
              res.result_type === "select" ? (res.table === "explain" ? "EXPLAIN AST" : "SELECT AST") : `${res.command} AST`,
              "Constraints passed",
              trace.persisted_write ? "Snapshot updated" : `${trace.rows_scanned ?? 0} row(s) scanned`,
            ]
          );
          metaEl.textContent =
            res.result_type === "select"
              ? `${res.row_count} row(s) returned, ${res.rows_scanned} scanned`
              : `${res.command}: ${res.affected_rows} row(s) affected`;
          renderWireTable(res);
        } else {
          const err = payload.error || {};
          const code = err.code || "engine_error";
          const isParse = code === "parse_error" || code === "unsupported_syntax";
          setTrace(
            isParse ? ["ok", "err", "idle", "idle"] : ["ok", "ok", "err", "idle"],
            [
              "Tokenized",
              isParse ? code : "AST valid",
              isParse ? "Skipped" : code,
              "Storage untouched",
            ]
          );
          metaEl.textContent = `Rejected cleanly (${code})`;
          renderError(code, err.message || "Query failed.");
        }
      } catch (err) {
        if (myReq !== reqId) return;
        statusEl.textContent = "WebAssembly execution unavailable";
        metaEl.textContent = "Error loading WASM module";
        renderError("wasm_load_error", err?.message || "Could not initialize rustdb_wasm_bg.wasm.");
      } finally {
        if (myReq === reqId) runBtn.disabled = false;
      }
    }

    function selectPreset(idx, focus) {
      presetButtons.forEach((b, n) => {
        const on = n === idx;
        b.setAttribute("aria-selected", String(on));
        b.tabIndex = on ? 0 : -1;
      });
      const chosen = presetButtons[idx];
      inputEl.value = chosen.dataset.labSql;
      if (focus) chosen.focus();
      if (db) {
        runQuery();
      } else {
        // Show verified recorded CLI output instantly before WASM is loaded
        const rec = chosen.dataset.labRecorded || "";
        const isErr = Number(chosen.dataset.labExit || "0") !== 0;
        outputEl.textContent = "";
        const fig = document.createElement("figure");
        fig.className = "code is-output";
        const head = document.createElement("div");
        head.className = "code-head";
        const span = document.createElement("span");
        span.textContent = "Recorded CLI output";
        head.appendChild(span);
        const pre = document.createElement("pre");
        pre.tabIndex = 0;
        const code = document.createElement("code");
        code.textContent = rec;
        pre.appendChild(code);
        fig.append(head, pre);
        outputEl.appendChild(fig);
        metaEl.textContent = isErr ? "Recorded constraint rejection (click Run SQL for live WASM)" : "Recorded CLI output (click Run SQL for live WASM)";
        timingEl.textContent = "Static baseline";
        setTrace(
          isErr ? ["ok", "ok", "err", "idle"] : ["ok", "ok", "ok", "ok"],
          isErr
            ? ["Tokenized", "INSERT AST", "primary_key_violation", "Storage untouched"]
            : ["Tokenized", chosen.dataset.labPreset === "explain" ? "EXPLAIN AST" : "SELECT AST", "Schema bound", "0 disk writes"]
        );
      }
    }

    presetButtons.forEach((btn, idx) => {
      btn.addEventListener("click", () => selectPreset(idx, false));
      btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowRight") {
          e.preventDefault();
          selectPreset((idx + 1) % presetButtons.length, true);
        } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
          e.preventDefault();
          selectPreset((idx + presetButtons.length - 1) % presetButtons.length, true);
        } else if (e.key === "Home") {
          e.preventDefault();
          selectPreset(0, true);
        } else if (e.key === "End") {
          e.preventDefault();
          selectPreset(presetButtons.length - 1, true);
        }
      });
    });

    runBtn.addEventListener("click", runQuery);
    inputEl.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        runQuery();
      }
    });
    resetBtn.addEventListener("click", async () => {
      try {
        await ensureWasm();
        db = createFreshDb(wasmMod);
        inputEl.value = presetButtons[0].dataset.labSql;
        selectPreset(0, false);
        metaEl.textContent = "Synthetic notes table reset to 3 initial rows.";
      } catch (err) {
        renderError("reset_failed", err?.message || "Could not reset table.");
      }
    });
  }

  /* ========================================================================
     3. ENVIRONMENT SWITCHER TABS (Cargo CLI / macOS App / Browser Sandbox)
     ======================================================================== */
  const envWrap = document.querySelector("[data-env-switcher]");
  if (envWrap) {
    const tabs = [...envWrap.querySelectorAll('[role="tab"]')];
    const panels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
    function selectEnv(i, focus) {
      tabs.forEach((t, n) => {
        const on = n === i;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        if (panels[n]) panels[n].hidden = !on;
      });
      if (focus) tabs[i].focus();
    }
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => selectEnv(i, false));
      t.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          selectEnv((i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length, true);
        } else if (e.key === "Home") {
          e.preventDefault();
          selectEnv(0, true);
        } else if (e.key === "End") {
          e.preventDefault();
          selectEnv(tabs.length - 1, true);
        }
      });
    });
  }
})();
