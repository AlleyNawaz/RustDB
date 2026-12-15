/* Shared site behaviour. Loaded deferred on every page; no dependencies.
   Every feature degrades to plain links and readable content without JavaScript. */
(() => {
  "use strict";

  const THEME_KEY = "rustdb_site_theme";
  const root = document.documentElement;

  /* ---------- Theme ---------- */
  const themeButtons = document.querySelectorAll("[data-theme-toggle]");
  function syncThemeButtons() {
    const dark = root.getAttribute("data-theme") === "dark";
    themeButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(dark));
      const lbl = btn.querySelector("[data-theme-label]");
      if (lbl) lbl.textContent = dark ? "Dark" : "Light";
    });
  }
  themeButtons.forEach((btn) =>
    btn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage unavailable: choice lasts for this page view only */
      }
      syncThemeButtons();
      window.dispatchEvent(new CustomEvent("rustdb:themechange", { detail: { theme: next } }));
    })
  );
  syncThemeButtons();

  /* ---------- Sticky header elevation on scroll ---------- */
  const header = document.querySelector("[data-site-header]");
  if (header) {
    let scrolled = false;
    const onScroll = () => {
      const next = window.scrollY > 12;
      if (next !== scrolled) {
        scrolled = next;
        header.classList.toggle("is-scrolled", scrolled);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* ---------- Mobile menu ---------- */
  const menuBtn = document.querySelector("[data-menu-toggle]");
  const menu = document.getElementById("mobile-menu");
  function setMenu(open, { restoreFocus = true } = {}) {
    if (!menuBtn || !menu) return;
    menu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      const first = menu.querySelector("a");
      if (first) first.focus();
    } else if (restoreFocus) {
      menuBtn.focus();
    }
  }
  if (menuBtn && menu) {
    menuBtn.addEventListener("click", () => setMenu(menu.hidden));
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(false);
      }
    });
    document.addEventListener("click", (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !menuBtn.contains(e.target)) {
        setMenu(false, { restoreFocus: false });
      }
    });
    window.matchMedia("(min-width: 1024px)").addEventListener("change", (e) => {
      if (e.matches && !menu.hidden) setMenu(false, { restoreFocus: false });
    });
  }

  /* ---------- Docs navigation drawer (narrow screens) ---------- */
  const docsToggle = document.querySelector("[data-docs-nav-toggle]");
  const docsNav = document.getElementById("docs-sidebar");
  if (docsToggle && docsNav) {
    docsToggle.addEventListener("click", () => {
      const open = !docsNav.classList.contains("is-open");
      docsNav.classList.toggle("is-open", open);
      docsToggle.setAttribute("aria-expanded", String(open));
      if (open) {
        const current = docsNav.querySelector('[aria-current="page"]') || docsNav.querySelector("a");
        if (current) current.focus();
      }
    });
    docsNav.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && docsNav.classList.contains("is-open")) {
        docsNav.classList.remove("is-open");
        docsToggle.setAttribute("aria-expanded", "false");
        docsToggle.focus();
      }
    });
  }

  /* ---------- Active TOC highlighting on docs pages ---------- */
  const tocLinks = [...document.querySelectorAll(".docs-toc a[href^='#']")];
  if (tocLinks.length > 1 && "IntersectionObserver" in window) {
    const byId = new Map(tocLinks.map((a) => [a.getAttribute("href").slice(1), a]));
    const headings = [...byId.keys()].map((id) => document.getElementById(id)).filter(Boolean);
    const setTocActive = (id) => {
      tocLinks.forEach((a) => a.classList.toggle("is-active", a.getAttribute("href") === `#${id}`));
    };
    const tocObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setTocActive(entry.target.id);
            break;
          }
        }
      },
      { rootMargin: "-84px 0px -70% 0px", threshold: 0 }
    );
    headings.forEach((h) => tocObserver.observe(h));
  }

  /* ---------- Copy buttons ---------- */
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("copy command rejected");
  }
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    const code = btn.closest(".code")?.querySelector("pre code, pre");
    if (!code) return;
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    try {
      await copyText(code.textContent.replace(/\n$/, ""));
      btn.dataset.state = "copied";
      btn.textContent = "Copied";
    } catch {
      btn.dataset.state = "failed";
      btn.textContent = "Copy failed, select the text";
    }
    clearTimeout(btn._t);
    btn._t = setTimeout(() => {
      delete btn.dataset.state;
      btn.textContent = btn.dataset.label;
    }, 2200);
  });

  /* ---------- Global Search ---------- */
  const dialog = document.getElementById("search-dialog");
  const input = document.getElementById("search-input");
  const list = document.getElementById("search-results");
  const status = document.getElementById("search-status");
  const openers = document.querySelectorAll("[data-search-open]");
  let index = null;
  let indexPromise = null;
  let lastOpener = null;
  let active = -1;

  function loadIndex() {
    if (!indexPromise) {
      indexPromise = fetch("/search-index.json", { cache: "force-cache" })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          index = data.map((d) => ({
            ...d,
            _title: d.title.toLowerCase(),
            _head: d.headings.join(" ").toLowerCase(),
            _body: d.body.toLowerCase(),
          }));
          return index;
        })
        .catch((err) => {
          indexPromise = null;
          throw err;
        });
    }
    return indexPromise;
  }

  function appendHighlightedExcerpt(parent, doc, terms) {
    const body = doc.body || "";
    const lower = doc._body || "";
    let pos = -1;
    for (const t of terms) {
      pos = lower.indexOf(t);
      if (pos >= 0) break;
    }
    if (pos < 0) {
      parent.textContent = doc.description || "";
      return;
    }
    const start = Math.max(0, pos - 60);
    const snippet = (start > 0 ? "..." : "") + body.slice(start, start + 170) + "...";
    const escapedTerms = terms
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .filter(Boolean);
    if (!escapedTerms.length) {
      parent.textContent = snippet;
      return;
    }
    const re = new RegExp(`(${escapedTerms.join("|")})`, "gi");
    let lastIndex = 0;
    let match;
    while ((match = re.exec(snippet)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(snippet.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.textContent = match[0];
      parent.appendChild(mark);
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) break;
    }
    if (lastIndex < snippet.length) {
      parent.appendChild(document.createTextNode(snippet.slice(lastIndex)));
    }
  }

  function search(q) {
    const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
    if (!terms.length) return [];
    const scored = [];
    for (const doc of index) {
      let score = 0;
      let all = true;
      for (const t of terms) {
        let s = 0;
        if (doc._title.includes(t)) s += 10;
        if (doc._head.includes(t)) s += 4;
        if (doc._body.includes(t)) s += 1;
        if (!s) all = false;
        score += s;
      }
      if (all && score) scored.push({ doc, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8).map((s) => ({ ...s.doc, _terms: terms }));
  }

  function setActive(i) {
    const items = list.querySelectorAll("a");
    items.forEach((a, n) => a.setAttribute("aria-selected", String(n === i)));
    active = i;
    if (items[i]) {
      input.setAttribute("aria-activedescendant", items[i].id);
      items[i].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function render(q) {
    list.textContent = "";
    active = -1;
    input.removeAttribute("aria-activedescendant");
    if (q.trim().length < 2) {
      status.textContent = "Type at least two characters. Use arrow keys to choose and Enter to open.";
      input.setAttribute("aria-expanded", "false");
      return;
    }
    const results = search(q);
    if (!results.length) {
      status.textContent = `No pages match "${q.trim()}". Try "CREATE TABLE", "duplicate primary key", "install", or "backup".`;
      input.setAttribute("aria-expanded", "false");
      return;
    }
    status.textContent = `${results.length} result${results.length === 1 ? "" : "s"}`;
    const frag = document.createDocumentFragment();
    results.forEach((r, i) => {
      const safeUrl =
        typeof r.url === "string" && r.url.startsWith("/") && !r.url.startsWith("//")
          ? r.url
          : "/";
      const li = document.createElement("li");
      li.setAttribute("role", "presentation");

      const a = document.createElement("a");
      a.id = `sr-${i}`;
      a.setAttribute("role", "option");
      a.setAttribute("aria-selected", "false");
      a.setAttribute("href", safeUrl);

      const sectionEl = document.createElement("span");
      sectionEl.className = "sr-section";
      sectionEl.textContent = r.section || "";

      const titleEl = document.createElement("span");
      titleEl.className = "sr-title";
      titleEl.textContent = r.title || "";

      const excerptEl = document.createElement("span");
      excerptEl.className = "sr-excerpt";
      appendHighlightedExcerpt(excerptEl, r, r._terms || []);

      a.append(sectionEl, titleEl, excerptEl);
      li.appendChild(a);
      frag.appendChild(li);
    });
    list.appendChild(frag);
    input.setAttribute("aria-expanded", "true");
  }

  function openSearch(opener, prefill = "") {
    if (!dialog || dialog.open) return;
    lastOpener = opener || document.activeElement;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    input.value = prefill;
    input.focus();
    loadIndex()
      .then(() => render(input.value))
      .catch(() => {
        status.textContent = "Search is unavailable right now. Browse the documentation index instead.";
      });
  }

  if (dialog && input) {
    openers.forEach((b) =>
      b.addEventListener("click", () => openSearch(b, b.dataset.searchQuery || ""))
    );
    dialog.addEventListener("close", () => {
      if (lastOpener && typeof lastOpener.focus === "function") lastOpener.focus();
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dialog.close();
      }
    });
    input.addEventListener("input", async () => {
      try {
        await loadIndex();
        render(input.value);
      } catch {
        status.textContent = "Search is unavailable right now. Browse the documentation index instead.";
      }
    });
    input.addEventListener("keydown", (e) => {
      const items = list.querySelectorAll("a");
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (items.length) setActive((active + 1) % items.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length) setActive((active - 1 + items.length) % items.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = items[active >= 0 ? active : 0];
        if (target) window.location.assign(target.href);
      }
    });
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable;
      if ((e.key === "/" && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        openSearch(document.activeElement);
      }
    });
  }
})();
