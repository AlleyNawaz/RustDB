/* Roadmap filtering and URL query synchronization.
   All roadmap items and native <details> panels work without JavaScript. */
(() => {
  "use strict";

  const controls = document.querySelector("[data-roadmap-controls]");
  if (!controls) return;

  const statusButtons = [...controls.querySelectorAll("[data-filter-status]")];
  const categorySelect = controls.querySelector("[data-filter-category]");
  const resetButtons = [...document.querySelectorAll("[data-roadmap-reset]")];
  const countEl = controls.querySelector("[data-roadmap-count]");
  const emptyEl = document.querySelector("[data-roadmap-empty]");
  const emptyTitle = document.querySelector("[data-roadmap-empty-title]");
  const emptyDesc = document.querySelector("[data-roadmap-empty-desc]");
  const stagesWrap = document.querySelector("[data-roadmap-stages]");
  const viewButtons = [...controls.querySelectorAll("[data-roadmap-view]")];
  const stages = [...document.querySelectorAll("[data-roadmap-stage]")];
  const items = [...document.querySelectorAll("[data-roadmap-item]")];

  const validStatuses = new Set(statusButtons.map((b) => b.dataset.filterStatus));
  const validCategories = new Set([...categorySelect.options].map((o) => o.value));

  let state = { status: "all", category: "all" };

  function readQuery() {
    const params = new URLSearchParams(window.location.search);
    const s = params.get("status");
    const c = params.get("category");
    state.status = s && validStatuses.has(s) ? s : "all";
    state.category = c && validCategories.has(c) ? c : "all";
  }

  function writeQuery() {
    const url = new URL(window.location.href);
    if (state.status === "all") url.searchParams.delete("status");
    else url.searchParams.set("status", state.status);
    if (state.category === "all") url.searchParams.delete("category");
    else url.searchParams.set("category", state.category);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function apply({ syncUrl = true } = {}) {
    statusButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.filterStatus === state.status));
    });
    categorySelect.value = state.category;

    let visible = 0;
    for (const item of items) {
      const okStatus = state.status === "all" || item.dataset.status === state.status;
      const okCat = state.category === "all" || item.dataset.category === state.category;
      const show = okStatus && okCat;
      item.hidden = !show;
      if (show) visible++;
    }

    for (const stage of stages) {
      const hasVisible = stage.querySelector("[data-roadmap-item]:not([hidden])") !== null;
      stage.hidden = !hasVisible;
    }

    const filtered = state.status !== "all" || state.category !== "all";
    resetButtons.forEach((btn) => {
      btn.hidden = !filtered;
    });

    if (countEl) {
      countEl.textContent = `Showing ${visible} of ${items.length} items`;
    }

    if (emptyEl) {
      emptyEl.hidden = visible > 0;
      if (visible === 0) {
        if (state.status === "released" && state.category === "all") {
          emptyTitle.textContent = "Zero items are marked Released yet.";
          emptyDesc.textContent =
            "No version tag has been published yet. Merged engine and tooling work is currently listed under In progress.";
        } else {
          emptyTitle.textContent = "No roadmap items match these filters.";
          emptyDesc.textContent = `No items match status "${state.status}" and category "${state.category}". Reset filters to view all ${items.length} items.`;
        }
      }
    }

    if (syncUrl) writeQuery();
  }

  statusButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.status = btn.dataset.filterStatus;
      apply();
    });
  });

  categorySelect.addEventListener("change", () => {
    state.category = categorySelect.value;
    apply();
  });

  resetButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state = { status: "all", category: "all" };
      apply();
      statusButtons[0]?.focus();
    });
  });

  // If a hash link targets an item hidden by an active filter, clear filters so it is visible.
  window.addEventListener("hashchange", () => {
    const id = window.location.hash.slice(1);
    const target = id && document.getElementById(id);
    if (target && target.hidden) {
      state = { status: "all", category: "all" };
      apply();
      target.scrollIntoView();
    }
  });

  viewButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.roadmapView === "list" ? "list" : "grid";
      if (stagesWrap) stagesWrap.dataset.view = next;
      viewButtons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    });
  });

  readQuery();
  apply({ syncUrl: false });
})();
