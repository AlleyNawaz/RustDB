/* Home page: recorded example tabs, section entrances, and an optional WebGL illustration. */
(() => {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const demo = document.querySelector("[data-demo]");
  if (!demo) return;
  const tabs = [...demo.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
  panels.forEach((p) => {
    if (p.hasAttribute("data-demo-hidden")) p.hidden = true;
  });
  demo.classList.add("is-enhanced");
  const setIllustration = initIllustration(demo.querySelector("[data-query-scene]"));

  function select(i, focus) {
    tabs.forEach((t, n) => {
      const on = n === i;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      panels[n].hidden = !on;
    });
    setIllustration(tabs[i].dataset.mode, tabs[i].dataset.illustration);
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

  if (!reduced.matches && "IntersectionObserver" in window) {
    const entrances = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-arriving");
        entrances.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -8%" });
    document.querySelectorAll("[data-enter]").forEach((section) => entrances.observe(section));
  }

  function initIllustration(stage) {
    const canvas = stage.querySelector("canvas");
    const pause = stage.querySelector("[data-scene-pause]");
    const caption = stage.querySelector("[data-scene-caption]");
    const pointer = { x: 0, y: 0 };
    let mode = stage.dataset.mode;
    let scene;
    let loading = false;
    let visible = false;
    let paused = false;
    let contextLost = false;
    let frame = 0;
    let lastFrame = 0;
    let seconds = 0.85;

    function available() {
      return Boolean(scene) && !contextLost && !reduced.matches;
    }

    function running() {
      return available() && visible && !paused && !document.hidden;
    }

    function render(timestamp) {
      frame = 0;
      if (!running()) {
        sync();
        return;
      }
      const step = lastFrame ? Math.min((timestamp - lastFrame) / 1000, 0.045) : 1 / 60;
      lastFrame = timestamp;
      seconds += step;
      scene.draw(seconds, 1 - Math.exp(-step * 6), mode, pointer);
      frame = requestAnimationFrame(render);
    }

    function sync() {
      stage.dataset.renderer = available() ? "webgl" : "static";
      pause.hidden = !available();
      if (running()) {
        if (!frame) frame = requestAnimationFrame(render);
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        lastFrame = 0;
      }
    }

    function resize() {
      if (!available()) return;
      const { clientWidth, clientHeight } = stage;
      if (!clientWidth || !clientHeight) return;
      scene.resize(clientWidth, clientHeight);
      scene.draw(seconds, 1, mode, pointer);
    }

    async function load() {
      if (loading || !visible || reduced.matches || !window.WebGL2RenderingContext) return;
      loading = true;
      try {
        const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
        if (!context) return;
        const { createQueryScene } = await import("./query-scene.js");
        scene = createQueryScene(canvas, context);
        new ResizeObserver(resize).observe(stage);
        resize();
        sync();
      } catch {
        // The recorded examples and still illustration work when graphics are unavailable.
        scene = undefined;
        sync();
      }
    }

    pause.addEventListener("click", () => {
      paused = !paused;
      pause.textContent = paused ? "Play motion" : "Pause motion";
      sync();
    });

    stage.addEventListener("pointermove", (event) => {
      if (!running() || event.pointerType === "touch") return;
      const bounds = stage.getBoundingClientRect();
      pointer.x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
      pointer.y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
    });
    stage.addEventListener("pointerleave", () => { pointer.x = pointer.y = 0; });

    canvas.addEventListener("webglcontextlost", () => {
      contextLost = true;
      sync();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      requestAnimationFrame(() => {
        contextLost = false;
        resize();
        sync();
      });
    });
    document.addEventListener("visibilitychange", sync);
    reduced.addEventListener("change", () => {
      if (reduced.matches && document.activeElement === pause) demo.querySelector('[aria-selected="true"]').focus();
      load();
      resize();
      sync();
    });

    if ("IntersectionObserver" in window && "ResizeObserver" in window) {
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        load();
        sync();
      });
      observer.observe(stage);
    }

    return (nextMode, text) => {
      mode = nextMode;
      stage.dataset.mode = mode;
      caption.textContent = text;
      if (available() && !running()) scene.draw(seconds, 1, mode, pointer);
    };
  }
})();
