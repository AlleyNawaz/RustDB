/* RustDB Site Interactions: Theme Toggle, Mobile Menu, Copy Buttons, Hero Cutaway, Architecture Inspector, Docs Search */
(() => {
  const root = document.documentElement;
  const THEME_KEY = "rustdb_site_theme";

  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    const btns = document.querySelectorAll("[data-theme-toggle]");
    btns.forEach((btn) => {
      const next = theme === "dark" ? "Light" : "Dark";
      btn.textContent = next;
      btn.setAttribute("aria-label", `Switch to ${next.toLowerCase()} theme`);
      btn.setAttribute("aria-pressed", String(theme === "dark"));
    });
  }

  const saved = (() => {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch {
      return null;
    }
  })();
  const initialTheme =
    saved === "dark" || saved === "light"
      ? saved
      : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  applyTheme(initialTheme);

  document.addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-theme-toggle]");
    if (toggle) {
      const current = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
      const next = current === "dark" ? "light" : "dark";
      applyTheme(next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // Ignore storage restrictions in private browsing.
      }
      return;
    }

    const menuBtn = e.target.closest("[data-mobile-menu-toggle]");
    if (menuBtn) {
      const drawer = document.getElementById("mobile-drawer");
      if (drawer) {
        const open = drawer.classList.toggle("open");
        menuBtn.setAttribute("aria-expanded", String(open));
      }
      return;
    }

    const docsNavBtn = e.target.closest("[data-docs-nav-toggle]");
    if (docsNavBtn) {
      const sidebar = document.getElementById("docs-sidebar");
      if (sidebar) {
        const open = sidebar.classList.toggle("open");
        docsNavBtn.setAttribute("aria-expanded", String(open));
      }
      return;
    }

    const copyBtn = e.target.closest("[data-copy-code]");
    if (copyBtn) {
      const block = copyBtn.closest(".code-block");
      const code = block ? block.querySelector("pre") : null;
      if (code && navigator.clipboard) {
        navigator.clipboard.writeText(code.textContent || "").then(() => {
          const prev = copyBtn.textContent;
          copyBtn.textContent = "Copied";
          setTimeout(() => {
            copyBtn.textContent = prev;
          }, 1400);
        });
      }
      return;
    }

    const cutawayTab = e.target.closest("[data-cutaway-tab]");
    if (cutawayTab) {
      const target = cutawayTab.getAttribute("data-cutaway-tab");
      document.querySelectorAll("[data-cutaway-tab]").forEach((t) => {
        t.setAttribute("aria-selected", String(t === cutawayTab));
      });
      document.querySelectorAll("[data-cutaway-pane]").forEach((pane) => {
        pane.hidden = pane.getAttribute("data-cutaway-pane") !== target;
      });
      return;
    }

    const archBtn = e.target.closest("[data-arch-step]");
    if (archBtn) {
      const title = archBtn.getAttribute("data-arch-title") || "";
      const desc = archBtn.getAttribute("data-arch-desc") || "";
      const src = archBtn.getAttribute("data-arch-src") || "";
      document.querySelectorAll("[data-arch-step]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === archBtn));
      });
      const tEl = document.getElementById("arch-detail-title");
      const dEl = document.getElementById("arch-detail-desc");
      const sEl = document.getElementById("arch-detail-src");
      if (tEl) tEl.textContent = title;
      if (dEl) dEl.textContent = desc;
      if (sEl) sEl.textContent = src;
    }
  });

  // Client-side documentation search (indexes titles, headings, and body text)
  const searchInput = document.getElementById("docs-search-input");
  const searchResults = document.getElementById("docs-search-results");
  if (searchInput && searchResults) {
    let indexPromise = null;
    const loadIndex = () => {
      if (!indexPromise) {
        indexPromise = fetch("/search-index.json")
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []);
      }
      return indexPromise;
    };

    const renderMatches = (docs, rawQuery) => {
      const q = rawQuery.trim().toLowerCase();
      searchResults.replaceChildren();
      if (!q) {
        searchResults.hidden = true;
        return;
      }
      const terms = q.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const doc of docs) {
        const titleL = (doc.title || "").toLowerCase();
        const descL = (doc.description || "").toLowerCase();
        const bodyL = (doc.body || "").toLowerCase();
        const headingsL = (doc.headings || []).join(" ").toLowerCase();
        let score = 0;
        let matchedAll = true;
        for (const term of terms) {
          if (titleL.includes(term)) score += 10;
          else if (headingsL.includes(term)) score += 6;
          else if (descL.includes(term)) score += 4;
          else if (bodyL.includes(term)) score += 1;
          else {
            matchedAll = false;
            break;
          }
        }
        if (matchedAll && score > 0) {
          scored.push({ doc, score });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      searchResults.hidden = false;
      if (scored.length === 0) {
        const empty = document.createElement("div");
        empty.className = "docs-search-empty";
        empty.textContent = `No documentation pages match "${rawQuery.trim()}".`;
        searchResults.appendChild(empty);
        return;
      }
      for (const { doc } of scored.slice(0, 8)) {
        const link = document.createElement("a");
        link.className = "docs-search-item";
        link.href = doc.url;
        const strong = document.createElement("strong");
        strong.textContent = doc.title;
        const span = document.createElement("span");
        span.textContent = `${doc.section} · ${doc.description}`;
        link.appendChild(strong);
        link.appendChild(span);
        searchResults.appendChild(link);
      }
    };

    searchInput.addEventListener("input", async () => {
      const docs = await loadIndex();
      renderMatches(docs, searchInput.value);
    });

    document.addEventListener("keydown", (e) => {
      if (
        e.key === "/" &&
        document.activeElement &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
      ) {
        e.preventDefault();
        searchInput.focus();
      } else if (e.key === "Escape" && document.activeElement === searchInput) {
        searchInput.value = "";
        searchResults.hidden = true;
        searchInput.blur();
      }
    });
  }
})();
