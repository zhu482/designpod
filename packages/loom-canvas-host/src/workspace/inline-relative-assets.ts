import { buildLoomFileUrl } from "../loom-file-url";

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};

const CSS_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;

function inferMimeFromPath(filePath: string): string {
  const ext = filePath.split(".").at(-1)?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Resolves a workspace-relative asset reference (e.g. `../images/hero.png`, `./bg.jpg`)
 * against the directory containing `htmlFilePath`. Returns `null` for absolute URLs,
 * data/blob URLs, anchor links, or references that traverse above the workspace root.
 */
export function resolveWorkspaceRelativePath(
  htmlFilePath: string,
  assetRef: string,
): string | null {
  const trimmed = assetRef.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#") || trimmed.startsWith("//") || trimmed.startsWith("/")) {
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }

  const cleanRef = trimmed.split(/[?#]/, 1)[0]?.replace(/\\/g, "/").trim() ?? "";
  if (!cleanRef) return null;

  const baseParts = htmlFilePath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (baseParts.length > 0) {
    baseParts.pop();
  }

  for (const rawSeg of cleanRef.split("/")) {
    if (!rawSeg || rawSeg === ".") continue;
    if (rawSeg === "..") {
      if (baseParts.length === 0) return null;
      baseParts.pop();
      continue;
    }
    try {
      baseParts.push(decodeURIComponent(rawSeg));
    } catch {
      baseParts.push(rawSeg);
    }
  }

  return baseParts.length > 0 ? baseParts.join("/") : null;
}

export function hasRelativeAssetRefs(html: string): boolean {
  if (!html) return false;
  return /(?:<(?:img|source|video)\b[^>]*(?:src|poster)\s*=|url\(\s*['"]?)/i.test(html);
}

function serializeParsedHtml(doc: Document, originalHtml: string): string {
  const isFullDocument = /^\s*<!doctype\b|<html[\s>]/i.test(originalHtml);
  if (isFullDocument) {
    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
  }
  const headHtml = doc.head.innerHTML.trim();
  const bodyHtml = doc.body.innerHTML.trim();
  return headHtml ? `${headHtml}\n${bodyHtml}`.trim() : bodyHtml;
}

export interface InlineRelativeAssetsOptions {
  agentId: string;
  filePath: string;
  serverId?: string | undefined;
  dataUrlCache?: Map<string, string>;
  reverseMap?: Map<string, string>;
  fetcher?: typeof fetch;
}

/**
 * Fetches workspace-relative images and CSS URL assets referenced by `html` and replaces
 * them with self-contained `data:` URLs so sandboxed `srcdoc` iframes can render them
 * without cross-origin cookie/file failures. Records original refs for lossless saving.
 */
export async function inlineRelativeAssetsInHtml(
  html: string,
  options: InlineRelativeAssetsOptions,
): Promise<string> {
  if (!html || typeof DOMParser === "undefined" || !hasRelativeAssetRefs(html)) {
    return html;
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  const pendingPaths = new Map<string, string>();

  const registerRef = (rawRef: string | null): void => {
    if (!rawRef) return;
    const rel = resolveWorkspaceRelativePath(options.filePath, rawRef);
    if (rel && !pendingPaths.has(rawRef)) {
      pendingPaths.set(rawRef, rel);
    }
  };

  for (const el of Array.from(doc.querySelectorAll("img[src], source[src]"))) {
    registerRef(el.getAttribute("src"));
  }
  for (const el of Array.from(doc.querySelectorAll("video[poster]"))) {
    registerRef(el.getAttribute("poster"));
  }
  for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
    const cssText = styleEl.textContent ?? "";
    for (const match of cssText.matchAll(CSS_URL_PATTERN)) {
      registerRef(match[2] ?? "");
    }
  }
  for (const styledEl of Array.from(doc.querySelectorAll("[style]"))) {
    const inlineCss = styledEl.getAttribute("style") ?? "";
    for (const match of inlineCss.matchAll(CSS_URL_PATTERN)) {
      registerRef(match[2] ?? "");
    }
  }

  if (pendingPaths.size === 0) {
    return html;
  }

  const fetchImpl = options.fetcher ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return html;
  }

  const cache = options.dataUrlCache ?? new Map<string, string>();
  const resolvedByRel = new Map<string, string>();

  await Promise.all(
    Array.from(new Set(pendingPaths.values())).map(async (relPath) => {
      const cached = cache.get(relPath);
      if (cached) {
        resolvedByRel.set(relPath, cached);
        return;
      }
      try {
        const url = buildLoomFileUrl(options.agentId, relPath, options.serverId);
        const res = await fetchImpl(url, { credentials: "include" });
        if (!res.ok) return;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength === 0) return;
        const mime =
          res.headers.get("content-type")?.split(";")[0]?.trim() || inferMimeFromPath(relPath);
        const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
        cache.set(relPath, dataUrl);
        resolvedByRel.set(relPath, dataUrl);
      } catch {
        // Ignore individual asset fetch failures so the rest of the document still renders.
      }
    }),
  );

  if (resolvedByRel.size === 0) {
    return html;
  }

  let mutated = false;
  const resolveRefToDataUrl = (rawRef: string): string | null => {
    const rel = pendingPaths.get(rawRef);
    if (!rel) return null;
    const dataUrl = resolvedByRel.get(rel);
    if (!dataUrl) return null;
    options.reverseMap?.set(dataUrl, rawRef);
    return dataUrl;
  };

  for (const el of Array.from(doc.querySelectorAll("img[src], source[src]"))) {
    const rawRef = el.getAttribute("src") ?? "";
    const dataUrl = resolveRefToDataUrl(rawRef);
    if (!dataUrl) continue;
    if (!el.hasAttribute("data-loom-orig-src")) {
      el.setAttribute("data-loom-orig-src", rawRef);
    }
    el.setAttribute("src", dataUrl);
    mutated = true;
  }

  for (const el of Array.from(doc.querySelectorAll("video[poster]"))) {
    const rawRef = el.getAttribute("poster") ?? "";
    const dataUrl = resolveRefToDataUrl(rawRef);
    if (!dataUrl) continue;
    if (!el.hasAttribute("data-loom-orig-poster")) {
      el.setAttribute("data-loom-orig-poster", rawRef);
    }
    el.setAttribute("poster", dataUrl);
    mutated = true;
  }

  const rewriteCssText = (css: string): { next: string; changed: boolean } => {
    let changed = false;
    const next = css.replace(CSS_URL_PATTERN, (full, quote: string, inner: string) => {
      const dataUrl = resolveRefToDataUrl(inner);
      if (!dataUrl) return full;
      changed = true;
      const q = quote || '"';
      return `url(${q}${dataUrl}${q})`;
    });
    return { next, changed };
  };

  for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
    const { next, changed } = rewriteCssText(styleEl.textContent ?? "");
    if (changed) {
      styleEl.textContent = next;
      mutated = true;
    }
  }

  for (const styledEl of Array.from(doc.querySelectorAll("[style]"))) {
    const { next, changed } = rewriteCssText(styledEl.getAttribute("style") ?? "");
    if (changed) {
      styledEl.setAttribute("style", next);
      mutated = true;
    }
  }

  return mutated ? serializeParsedHtml(doc, html) : html;
}

/**
 * Restores any inlined `data:` assets back to their original workspace-relative paths
 * before saving edited HTML back to disk, while preserving newly uploaded user images.
 */
export function restoreRelativeAssetsInHtml(
  html: string,
  reverseMap?: ReadonlyMap<string, string>,
): string {
  if (
    !html ||
    typeof DOMParser === "undefined" ||
    (!html.includes("data-loom-orig-") && (!reverseMap || reverseMap.size === 0))
  ) {
    return html;
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  let mutated = false;

  for (const el of Array.from(doc.querySelectorAll("[data-loom-orig-src]"))) {
    const orig = el.getAttribute("data-loom-orig-src") ?? "";
    const current = el.getAttribute("src") ?? "";
    if (orig && current.startsWith("data:") && (!reverseMap || reverseMap.has(current))) {
      el.setAttribute("src", orig);
    }
    el.removeAttribute("data-loom-orig-src");
    mutated = true;
  }

  for (const el of Array.from(doc.querySelectorAll("[data-loom-orig-poster]"))) {
    const orig = el.getAttribute("data-loom-orig-poster") ?? "";
    const current = el.getAttribute("poster") ?? "";
    if (orig && current.startsWith("data:") && (!reverseMap || reverseMap.has(current))) {
      el.setAttribute("poster", orig);
    }
    el.removeAttribute("data-loom-orig-poster");
    mutated = true;
  }

  if (reverseMap && reverseMap.size > 0) {
    const restoreCss = (css: string): { next: string; changed: boolean } => {
      let changed = false;
      const next = css.replace(CSS_URL_PATTERN, (full, quote: string, inner: string) => {
        const orig = reverseMap.get(inner.trim());
        if (!orig) return full;
        changed = true;
        const q = quote || '"';
        return `url(${q}${orig}${q})`;
      });
      return { next, changed };
    };

    for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
      const { next, changed } = restoreCss(styleEl.textContent ?? "");
      if (changed) {
        styleEl.textContent = next;
        mutated = true;
      }
    }

    for (const styledEl of Array.from(doc.querySelectorAll("[style]"))) {
      const { next, changed } = restoreCss(styledEl.getAttribute("style") ?? "");
      if (changed) {
        styledEl.setAttribute("style", next);
        mutated = true;
      }
    }
  }

  return mutated ? serializeParsedHtml(doc, html) : html;
}
