const stage = document.getElementById("stage");
const LOCAL_TAILWIND_URL = new URL("./vendor/tailwindcss.js", import.meta.url).href;
const TAILWIND_SRC_RE =
  /(<script\b[^>]*\bsrc\s*=\s*)(["'])(?:https?:\/\/cdn\.tailwindcss\.com[^"']*|\/?windcraft\/editor\/vendor\/tailwindcss\.js[^"']*)\2/gi;
const EXTERNAL_LINK_RE = /<link\b[^>]*\bhref\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*'|[^\s>]*\/\/[^\s>]*)[^>]*>/gi;

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.type !== "loom-slide-render" || typeof data.html !== "string") return;
  if (stage instanceof HTMLIFrameElement) {
    stage.srcdoc = data.html
      .replace(EXTERNAL_LINK_RE, "")
      .replace(TAILWIND_SRC_RE, `$1$2${LOCAL_TAILWIND_URL}$2`);
  }
});

window.parent?.postMessage({ type: "loom-slide-view-ready" }, "*");
