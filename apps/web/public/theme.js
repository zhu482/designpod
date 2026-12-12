// Runs before first paint, as a file because the app's CSP blocks inline scripts.
(() => {
  const key = "odb.uiAppearance";
  let preference = "system";
  try {
    const stored = localStorage.getItem(key);
    if (stored === "system" || stored === "light" || stored === "dark") preference = stored;
  } catch {}
  const systemLight =
    typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;
  const theme = preference === "system" ? (systemLight ? "light" : "dark") : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.openbotColorScheme = theme;
  document.documentElement.classList?.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f5f5f7" : "#121316");
  // macOS draws regular text at 420 (see --font-weight-normal); iPads report a Mac platform too.
  if (typeof location === "object" && location.pathname === "/app/dock") {
    document.documentElement.dataset.loomDock = "true";
  }
  const nav = typeof navigator === "object" ? navigator : undefined;
  if (nav && /^Mac/.test(nav.platform || "") && !(nav.maxTouchPoints > 1)) {
    document.documentElement.dataset.os = "mac";
  }
})();
