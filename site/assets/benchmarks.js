/* Interactive metric and group switcher for /benchmarks/.
   Static charts and semantic tables are pre-rendered in HTML and stay usable if
   JavaScript is disabled or if fetching summary.json fails. Invalid data is never
   coerced to zero. */
(() => {
  "use strict";

  const controls = document.querySelector("[data-bench-controls]");
  if (!controls) return;

  const metricButtons = [...controls.querySelectorAll("[data-bench-metric]")];
  const groupSelect = controls.querySelector("[data-bench-group]");
  const csvBtn = controls.querySelector("[data-bench-csv]");
  const statusEl = controls.querySelector("[data-bench-status]");
  const errorEl = document.querySelector("[data-bench-error]");
  const errorMsgEl = document.querySelector("[data-bench-error-msg]");
  const panels = [...document.querySelectorAll("[data-bench-panel]")];

  const METRICS = {
    throughput: { label: "Throughput", unit: "ops/s", dir: "Higher is better", status: "verified" },
    latency_p50: { label: "Median latency (p50)", unit: "us", dir: "Lower is better", status: "in-progress" },
    latency_p95: { label: "p95 latency", unit: "us", dir: "Lower is better", status: "in-progress" },
    latency_p99: { label: "p99 latency", unit: "us", dir: "Lower is better", status: "in-progress" },
  };

  let summary = null;
  let byId = null;
  let state = { metric: "throughput", group: "all" };

  function fmtSig(n, sig = 3) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "N/A";
    if (v === 0) return "0";
    const digits = Math.floor(Math.log10(Math.abs(v))) + 1;
    const decimals = Math.max(0, sig - digits);
    return Number(v.toPrecision(sig)).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function fmtTick(v, unit) {
    if (v === 0) return "0";
    if (unit === "ops/s" && v >= 1000) return `${fmtSig(v / 1000, 2)}k`;
    return fmtSig(v, 2);
  }

  function validateClientSummary(doc) {
    if (!doc || doc.schema_version !== "rustdb-bench-summary/v1") {
      throw new Error("Unexpected benchmark summary schema version.");
    }
    if (doc.synthetic === true || doc.smoke === true) {
      throw new Error("Refused non-production benchmark summary.");
    }
    if (!Array.isArray(doc.workloads) || doc.workloads.length === 0) {
      throw new Error("Benchmark summary contains no workloads.");
    }
    for (const w of doc.workloads) {
      if (!w || !w.id || !Array.isArray(w.metrics)) throw new Error("Malformed workload entry.");
      for (const m of w.metrics) {
        if (!Number.isFinite(m.median) || !Number.isFinite(m.min) || !Number.isFinite(m.max)) {
          throw new Error(`Invalid non-finite value in ${w.id}.${m.key}.`);
        }
      }
    }
    return doc;
  }

  function showError(msg) {
    if (!errorEl) return;
    errorEl.hidden = false;
    if (errorMsgEl) {
      errorMsgEl.textContent = `${msg} The statically rendered charts and semantic data table below remain valid from the build.`;
    }
  }

  function updateBar(rowEl, metricObj, scaleMax, info, workload) {
    const svg = rowEl.querySelector("[data-bench-svg]");
    const bar = rowEl.querySelector("[data-svg-bar]");
    const whisker = rowEl.querySelector("[data-svg-whisker]");
    const minCap = rowEl.querySelector("[data-svg-min]");
    const maxCap = rowEl.querySelector("[data-svg-max]");
    const medTick = rowEl.querySelector("[data-svg-med]");
    const medText = rowEl.querySelector("[data-row-median]");
    const rangeText = rowEl.querySelector("[data-row-range]");
    const hvBadge = rowEl.querySelector("[data-row-hv]");

    const pad = 2;
    const usable = 396;
    const toX = (v) => pad + Math.max(0, Math.min(usable, (v / scaleMax) * usable));
    const medW = Math.max(2, toX(metricObj.median) - pad);
    const minX = toX(metricObj.min);
    const maxX = toX(metricObj.max);
    const medX = toX(metricObj.median);

    if (bar) bar.setAttribute("width", medW.toFixed(1));
    if (whisker) {
      whisker.setAttribute("x1", minX.toFixed(1));
      whisker.setAttribute("x2", maxX.toFixed(1));
    }
    if (minCap) {
      minCap.setAttribute("x1", minX.toFixed(1));
      minCap.setAttribute("x2", minX.toFixed(1));
    }
    if (maxCap) {
      maxCap.setAttribute("x1", maxX.toFixed(1));
      maxCap.setAttribute("x2", maxX.toFixed(1));
    }
    if (medTick) {
      medTick.setAttribute("x1", medX.toFixed(1));
      medTick.setAttribute("x2", medX.toFixed(1));
    }
    if (svg) {
      svg.setAttribute(
        "aria-label",
        `${workload.id} ${workload.title}: median ${fmtSig(metricObj.median, 3)} ${info.unit}, range ${fmtSig(
          metricObj.min,
          3
        )} to ${fmtSig(metricObj.max, 3)} ${info.unit} (${info.dir})`
      );
    }
    if (medText) medText.textContent = `${fmtSig(metricObj.median, 3)} ${info.unit}`;
    if (rangeText) rangeText.textContent = `range ${fmtSig(metricObj.min, 3)} to ${fmtSig(metricObj.max, 3)}`;
    if (hvBadge) {
      hvBadge.hidden = !metricObj.high_variance;
      hvBadge.textContent = `Spread ${Math.round(metricObj.spread_pct_of_median)}%`;
    }
  }

  function updateScale(scaleEl, scaleMax, unit) {
    if (!scaleEl) return;
    const mid = scaleEl.querySelector("[data-scale-mid]");
    const max = scaleEl.querySelector("[data-scale-max]");
    if (mid) mid.textContent = fmtTick(scaleMax / 2, unit);
    if (max) max.textContent = `${fmtTick(scaleMax, unit)} ${unit}`;
  }

  function applyGroup() {
    groupSelect.value = state.group;
    for (const panel of panels) {
      panel.hidden = state.group !== "all" && panel.dataset.benchPanel !== state.group;
    }
  }

  function applyMetric() {
    const info = METRICS[state.metric];
    metricButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.benchMetric === state.metric)));
    if (statusEl) {
      statusEl.textContent = `Showing ${info.label} (${info.unit}). ${info.dir}. All axes start at 0.`;
    }
    if (!byId) return;

    for (const panel of panels) {
      const dirEl = panel.querySelector("[data-panel-dir]");
      const unitEl = panel.querySelector("[data-panel-unit]");
      if (dirEl) {
        dirEl.textContent = info.dir;
        dirEl.setAttribute("data-status", info.status);
      }
      if (unitEl) unitEl.textContent = `Unit: ${info.unit} · 0 baseline`;

      const barsWrap = panel.querySelector("[data-bench-bars]");
      const separated = barsWrap?.dataset.separated === "true";
      const rows = [...panel.querySelectorAll("[data-bench-row]")];
      const items = rows
        .map((rowEl) => {
          const w = byId.get(rowEl.dataset.benchRow);
          const m = w?.metrics.find((x) => x.key === state.metric);
          return w && m ? { rowEl, w, m } : null;
        })
        .filter(Boolean);

      if (!items.length) continue;

      if (separated) {
        for (const { rowEl, w, m } of items) {
          const sMax = Math.max(m.max * 1.12, 1e-6);
          updateBar(rowEl, m, sMax, info, w);
          updateScale(panel.querySelector(`[data-bench-scale="${w.id}"]`), sMax, info.unit);
        }
      } else {
        const sMax = Math.max(...items.map((x) => x.m.max)) * 1.08;
        for (const { rowEl, w, m } of items) {
          updateBar(rowEl, m, sMax, info, w);
        }
        updateScale(panel.querySelector(`[data-bench-scale="${panel.dataset.benchPanel}"]`), sMax, info.unit);
      }
    }
  }

  function syncUrl() {
    const url = new URL(window.location.href);
    if (state.metric === "throughput") url.searchParams.delete("metric");
    else url.searchParams.set("metric", state.metric);
    if (state.group === "all") url.searchParams.delete("group");
    else url.searchParams.set("group", state.group);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function readQuery() {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("metric");
    const g = params.get("group");
    if (m && METRICS[m]) state.metric = m;
    if (g && [...groupSelect.options].some((o) => o.value === g)) state.group = g;
  }

  async function ensureLoaded() {
    if (summary) return true;
    try {
      const res = await fetch("/benchmarks/raw/summary.json", { cache: "force-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status} loading summary.json.`);
      const doc = validateClientSummary(await res.json());
      summary = doc;
      byId = new Map(doc.workloads.map((w) => [w.id, w]));
      return true;
    } catch (err) {
      showError(err.message || "Unable to load benchmark summary.");
      return false;
    }
  }

  metricButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.metric = btn.dataset.benchMetric;
      const ok = await ensureLoaded();
      if (ok) applyMetric();
      syncUrl();
    });
  });

  groupSelect.addEventListener("change", () => {
    state.group = groupSelect.value;
    applyGroup();
    syncUrl();
  });

  if (csvBtn) {
    const csvSafe = (val) => {
      const s = String(val ?? "");
      const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${guarded.replaceAll('"', '""')}"`;
    };
    csvBtn.addEventListener("click", async () => {
      const ok = await ensureLoaded();
      if (!ok || !summary) return;
      const visibleIds = new Set(
        panels
          .filter((p) => !p.hidden)
          .flatMap((p) => [...p.querySelectorAll("[data-bench-row]")].map((r) => r.dataset.benchRow))
      );
      const header = ["id", "title", "durability", "samples", "throughput_median_ops_s", "p50_us", "p95_us", "p99_us", "failed_ops"];
      const lines = [header.join(",")];
      for (const w of summary.workloads) {
        if (!visibleIds.has(w.id)) continue;
        const m = (k) => w.metrics.find((x) => x.key === k)?.median ?? "";
        lines.push([
          w.id,
          w.title,
          w.durability,
          w.sample_counts?.total ?? "",
          m("throughput"),
          m("latency_p50"),
          m("latency_p95"),
          m("latency_p99"),
          w.failed_ops_total ?? 0,
        ].map(csvSafe).join(","));
      }
      const blob = new Blob([`${lines.join("\n")}\n`], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `rustdb-benchmarks-${state.group}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  readQuery();
  applyGroup();
  if (state.metric !== "throughput") {
    ensureLoaded().then((ok) => {
      if (ok) applyMetric();
    });
  }
})();
