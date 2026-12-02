/**
 * Palette of the OpenBot shell. `tokens.css` is dark unless the root element
 * has `data-openbot-color-scheme="light"`. System appearance is already resolved
 * into that attribute by the shell, so Loom must not consult `prefers-color-scheme`.
 */
export const OPENBOT_COLOR_SCHEME_ATTRIBUTE = "data-openbot-color-scheme";

export function readOpenbotColorScheme(): "light" | "dark" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.openbotColorScheme === "light" ? "light" : "dark";
}
