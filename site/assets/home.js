/* Home page: recorded example tabs. Without JavaScript all three examples stay visible. */
(() => {
  "use strict";
  const demo = document.querySelector("[data-demo]");
  if (!demo) return;
  const tabs = [...demo.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
  panels.forEach((p) => {
    if (p.hasAttribute("data-demo-hidden")) p.hidden = true;
  });
  demo.classList.add("is-enhanced");

  function select(i, focus) {
    tabs.forEach((t, n) => {
      const on = n === i;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      panels[n].hidden = !on;
    });
    if (focus) tabs[i].focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(i, false));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        select((i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length, true);
      } else if (e.key === "Home") {
        e.preventDefault();
        select(0, true);
      } else if (e.key === "End") {
        e.preventDefault();
        select(tabs.length - 1, true);
      }
    });
  });
})();
