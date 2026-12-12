/* Runs synchronously before first paint to prevent theme flash without inline scripts (strict CSP safe). */
(() => {
  try {
    const saved = localStorage.getItem("rustdb_site_theme");
    const theme =
      saved === "dark" || saved === "light"
        ? saved
        : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    document.documentElement.setAttribute("data-theme", theme);
  } catch {
    document.documentElement.setAttribute("data-theme", "light");
  }
})();
