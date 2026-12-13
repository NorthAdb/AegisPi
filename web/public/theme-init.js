(() => {
  const key = "aegispi:theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const read = () => {
    try {
      const saved = localStorage.getItem(key);
      return saved === "light" || saved === "dark" ? saved : "system";
    } catch {
      return "system";
    }
  };
  let preference = read();
  const apply = () => {
    const scheme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
    const canvas = scheme === "dark" ? "#0f1218" : "#f7f9fc";
    const root = document.documentElement;
    root.dataset.themeSwitching = "true";
    root.dataset.theme = root.dataset.colorScheme = scheme;
    root.style.backgroundColor = canvas;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", canvas);
    void root.offsetHeight;
    requestAnimationFrame(() => { delete root.dataset.themeSwitching; });
  };
  const update = (next) => {
    preference = next;
    apply();
    window.dispatchEvent(new Event("aegispi-theme"));
  };
  window.aegisTheme = {
    get: () => preference,
    set(next) {
      try {
        localStorage.setItem(key, next);
      } catch {
        // The in-memory choice still applies when storage is unavailable.
      }
      update(next);
    },
  };
  system.addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) update(read());
  });
  apply();
})();
