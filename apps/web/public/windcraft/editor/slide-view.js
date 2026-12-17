const stage = document.getElementById("stage");
const LOCAL_TAILWIND_URL = new URL("./vendor/tailwindcss.js", import.meta.url).href;
const TAILWIND_SRC_RE =
  /(<script\b[^>]*\bsrc\s*=\s*)(["'])(?:https?:\/\/cdn\.tailwindcss\.com[^"']*|\/?windcraft\/editor\/vendor\/tailwindcss\.js[^"']*)\2/gi;
const EXTERNAL_LINK_RE = /<link\b[^>]*\bhref\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*'|[^\s>]*\/\/[^\s>]*)[^>]*>/gi;
const EXTERNAL_CSS_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:"((?:https?:)?\/\/[^"]*)"|'((?:https?:)?\/\/[^']*)'|([^)\s]*\/\/[^)\s]*))\s*\)|"((?:https?:)?\/\/[^"]*)"|'((?:https?:)?\/\/[^']*)')[^;]*;?/gi;

function toNonBlockingExternalLink(tag) {
  if (!/\brel\s*=\s*(?:["']?stylesheet["']?)/i.test(tag)) return tag;
  if (/\bmedia\s*=/i.test(tag) || /\bonload\s*=/i.test(tag)) return tag;
  return tag.replace(
    /\s*\/?>\s*$/,
    (end) => ` media="print" onload="this.media='all'"${end.includes("/") ? " />" : ">"}`,
  );
}

function prepareSlideViewHtml(rawHtml) {
  const seen = new Set();
  const importLinks = [];
  const withoutBlockingImports = String(rawHtml || "").replace(
    EXTERNAL_CSS_IMPORT_RE,
    (_m, u1, u2, u3, u4, u5) => {
      const raw = String(u1 || u2 || u3 || u4 || u5 || "").trim();
      const href = raw.startsWith("//") ? `https:${raw}` : raw;
      if (href && /^https?:\/\//i.test(href) && !seen.has(href)) {
        seen.add(href);
        const escaped = href.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
        importLinks.push(
          `<link rel="stylesheet" href="${escaped}" media="print" onload="this.media='all'" />`,
        );
      }
      return "";
    },
  );
  let next = withoutBlockingImports
    .replace(EXTERNAL_LINK_RE, toNonBlockingExternalLink)
    .replace(TAILWIND_SRC_RE, `$1$2${LOCAL_TAILWIND_URL}$2`);
  if (importLinks.length > 0) {
    const joined = importLinks.join("\n");
    next = /<\/head>/i.test(next) ? next.replace(/<\/head>/i, `${joined}\n</head>`) : `${joined}\n${next}`;
  }
  return next;
}

let lastRenderedHtml = "";

window.addEventListener("message", (event) => {
  if (stage instanceof HTMLIFrameElement && event.source === stage.contentWindow) {
    const data = event.data;
    if (data && data.type === "loom-slide-keydown" && typeof data.key === "string") {
      window.parent?.postMessage({ type: "loom-slide-keydown", key: data.key }, "*");
    }
    return;
  }
  if (event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.type !== "loom-slide-render" || typeof data.html !== "string") return;
  if (data.html === lastRenderedHtml) return;
  lastRenderedHtml = data.html;
  if (stage instanceof HTMLIFrameElement) {
    stage.srcdoc = prepareSlideViewHtml(data.html);
  }
});

window.parent?.postMessage({ type: "loom-slide-view-ready" }, "*");
