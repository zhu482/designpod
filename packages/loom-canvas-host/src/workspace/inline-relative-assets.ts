import { buildLoomFileUrl, isLoomFileUrl, scopeLoomHttpUrl } from "../loom-file-url";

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

const SHARED_DATA_URL_CACHE_LIMIT = 120;
const sharedDataUrlCache = new Map<string, string>();
const inFlightAssetFetches = new Map<string, Promise<string | null>>();

function getSharedCachedDataUrl(scopedKey: string): string | undefined {
  const hit = sharedDataUrlCache.get(scopedKey);
  if (hit === undefined) return undefined;
  sharedDataUrlCache.delete(scopedKey);
  sharedDataUrlCache.set(scopedKey, hit);
  return hit;
}

function setSharedCachedDataUrl(scopedKey: string, dataUrl: string): void {
  sharedDataUrlCache.delete(scopedKey);
  sharedDataUrlCache.set(scopedKey, dataUrl);
  while (sharedDataUrlCache.size > SHARED_DATA_URL_CACHE_LIMIT) {
    const oldest = sharedDataUrlCache.keys().next().value;
    if (oldest === undefined) break;
    sharedDataUrlCache.delete(oldest);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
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
  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/") ||
    /^%23/i.test(trimmed)
  ) {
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

export interface InlinableAssetTarget {
  cacheKey: string;
  fetchUrl: string;
}

/**
 * Resolves workspace-relative refs (`../images/hero.png`), same-origin Loom API file paths
 * (`/api/loom/files/...`), and `loom-file://` URLs into fetchable targets for inlining
 * inside sandboxed `srcdoc` iframes. Rejects external URLs, data/blob URLs, anchors, and `..` escapes.
 */
export function resolveInlinableAssetTarget(
  htmlFilePath: string,
  assetRef: string,
  agentId: string,
  serverId?: string,
): InlinableAssetTarget | null {
  const trimmed = assetRef.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return null;
  }

  if (isLoomFileUrl(trimmed)) {
    const cleanPath = trimmed.split(/[?#]/, 1)[0]?.replace(/\\/g, "/") ?? "";
    if (cleanPath.split("/").some((seg) => seg === "..")) {
      return null;
    }
    return { cacheKey: trimmed, fetchUrl: scopeLoomHttpUrl(trimmed) };
  }

  if (/^loom-file:\/\//i.test(trimmed)) {
    const withoutScheme = trimmed.slice("loom-file://".length);
    const cleanRest = withoutScheme.split(/[?#]/, 1)[0]?.replace(/\\/g, "/") ?? "";
    if (!cleanRest || cleanRest.split("/").some((seg) => seg === "..")) {
      return null;
    }
    const isHttp =
      typeof window !== "undefined" &&
      (window.location.protocol === "http:" || window.location.protocol === "https:");
    if (isHttp && (cleanRest.startsWith("agent/") || cleanRest.startsWith("personal-asset/"))) {
      return { cacheKey: trimmed, fetchUrl: scopeLoomHttpUrl(`/api/loom/files/${withoutScheme}`) };
    }
    return { cacheKey: trimmed, fetchUrl: trimmed };
  }

  const relPath = resolveWorkspaceRelativePath(htmlFilePath, trimmed);
  if (!relPath) return null;
  return {
    cacheKey: relPath,
    fetchUrl: buildLoomFileUrl(agentId, relPath, serverId),
  };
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
  /**
   * Asset rewrite strategy:
   * - `"auto"` (default): rewrite to direct same-origin HTTP URLs when running in an http/https
   *   browser context without a custom `fetcher`; otherwise fall back to `data:` URL inlining.
   * - `"url"`: always rewrite HTTP/root-relative targets directly to URLs without fetching.
   * - `"data-url"`: always fetch and inline assets as `data:` URLs.
   */
  mode?: "auto" | "url" | "data-url";
}

function shouldUseDirectHttpUrls(options: InlineRelativeAssetsOptions): boolean {
  if (options.mode === "url") return true;
  if (options.mode === "data-url") return false;
  if (options.fetcher) return false;
  return (
    typeof window !== "undefined" &&
    (window.location.protocol === "http:" || window.location.protocol === "https:")
  );
}

function isDirectHttpUrlTarget(url: string): boolean {
  return url.startsWith("/") || /^https?:\/\//i.test(url);
}

/**
 * Rewrites workspace-relative images and CSS URL assets referenced by `html` so embedded
 * preview iframes can render them reliably:
 * - In HTTP browser runtimes (`"auto"` / `"url"`), resolves directly to lightweight same-origin
 *   HTTP URLs (zero `fetch()`, zero Base64 bloat).
 * - In non-HTTP / offline runtimes (or `"data-url"` / custom `fetcher`), fetches and inlines
 *   assets as self-contained `data:` URLs.
 * Records original refs for lossless saving via `restoreRelativeAssetsInHtml`.
 */
export async function inlineRelativeAssetsInHtml(
  html: string,
  options: InlineRelativeAssetsOptions,
): Promise<string> {
  if (!html || typeof DOMParser === "undefined" || !hasRelativeAssetRefs(html)) {
    return html;
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  const pendingTargets = new Map<string, InlinableAssetTarget>();

  const registerRef = (rawRef: string | null): void => {
    if (!rawRef || pendingTargets.has(rawRef)) return;
    const target = resolveInlinableAssetTarget(
      options.filePath,
      rawRef,
      options.agentId,
      options.serverId,
    );
    if (target) {
      pendingTargets.set(rawRef, target);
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

  if (pendingTargets.size === 0) {
    return html;
  }

  const useDirectHttpUrls = shouldUseDirectHttpUrls(options);
  const resolvedByKey = new Map<string, string>();
  const uniqueTargets = new Map<string, InlinableAssetTarget>();
  for (const target of pendingTargets.values()) {
    if (!uniqueTargets.has(target.cacheKey)) {
      uniqueTargets.set(target.cacheKey, target);
    }
  }

  const fetchTargets: InlinableAssetTarget[] = [];
  for (const target of uniqueTargets.values()) {
    if (useDirectHttpUrls && isDirectHttpUrlTarget(target.fetchUrl)) {
      resolvedByKey.set(target.cacheKey, target.fetchUrl);
    } else {
      fetchTargets.push(target);
    }
  }

  if (fetchTargets.length > 0) {
    const fetchImpl = options.fetcher ?? globalThis.fetch;
    if (typeof fetchImpl === "function") {
      const cache = options.dataUrlCache ?? new Map<string, string>();
      const useSharedCache = !options.fetcher;

      const fetchOneDataUrl = async (
        cacheKey: string,
        fetchUrl: string,
      ): Promise<string | null> => {
        try {
          const res = await fetchImpl(fetchUrl, { credentials: "include" });
          if (!res.ok) return null;
          const pathWithoutQuery = fetchUrl.split(/[?#]/, 1)[0] ?? cacheKey;
          const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim() || "";
          const mime = headerMime || inferMimeFromPath(pathWithoutQuery);
          if (typeof FileReader !== "undefined" && typeof res.blob === "function") {
            const rawBlob = await res.blob();
            if (rawBlob.size === 0) return null;
            const typedBlob = rawBlob.type ? rawBlob : new Blob([rawBlob], { type: mime });
            const dataUrl = await blobToDataUrl(typedBlob);
            if (dataUrl.startsWith("data:")) {
              return dataUrl;
            }
          }
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.byteLength === 0) return null;
          return `data:${mime};base64,${bytesToBase64(bytes)}`;
        } catch {
          return null;
        }
      };

      await Promise.all(
        fetchTargets.map(async ({ cacheKey, fetchUrl }) => {
          const scopedKey = `${options.agentId}::${options.serverId ?? ""}::${cacheKey}`;
          const localCached = cache.get(cacheKey);
          if (localCached) {
            if (useSharedCache) setSharedCachedDataUrl(scopedKey, localCached);
            resolvedByKey.set(cacheKey, localCached);
            return;
          }
          if (useSharedCache) {
            const sharedCached = getSharedCachedDataUrl(scopedKey);
            if (sharedCached) {
              cache.set(cacheKey, sharedCached);
              resolvedByKey.set(cacheKey, sharedCached);
              return;
            }
          }
          let task = useSharedCache ? inFlightAssetFetches.get(scopedKey) : undefined;
          if (!task) {
            task = fetchOneDataUrl(cacheKey, fetchUrl);
            if (useSharedCache) {
              inFlightAssetFetches.set(scopedKey, task);
              void task.finally(() => {
                if (inFlightAssetFetches.get(scopedKey) === task) {
                  inFlightAssetFetches.delete(scopedKey);
                }
              });
            }
          }
          const dataUrl = await task;
          if (!dataUrl) return;
          cache.set(cacheKey, dataUrl);
          if (useSharedCache) setSharedCachedDataUrl(scopedKey, dataUrl);
          resolvedByKey.set(cacheKey, dataUrl);
        }),
      );
    }
  }

  if (resolvedByKey.size === 0) {
    return html;
  }

  let mutated = false;
  const resolveRefToReplacement = (rawRef: string): string | null => {
    const target = pendingTargets.get(rawRef);
    if (!target) return null;
    const replacement = resolvedByKey.get(target.cacheKey);
    if (!replacement || replacement === rawRef) return null;
    options.reverseMap?.set(replacement, rawRef);
    return replacement;
  };

  for (const el of Array.from(doc.querySelectorAll("img[src], source[src]"))) {
    const rawRef = el.getAttribute("src") ?? "";
    const replacement = resolveRefToReplacement(rawRef);
    if (!replacement) continue;
    if (!el.hasAttribute("data-loom-orig-src")) {
      el.setAttribute("data-loom-orig-src", rawRef);
    }
    el.setAttribute("src", replacement);
    mutated = true;
  }

  for (const el of Array.from(doc.querySelectorAll("video[poster]"))) {
    const rawRef = el.getAttribute("poster") ?? "";
    const replacement = resolveRefToReplacement(rawRef);
    if (!replacement) continue;
    if (!el.hasAttribute("data-loom-orig-poster")) {
      el.setAttribute("data-loom-orig-poster", rawRef);
    }
    el.setAttribute("poster", replacement);
    mutated = true;
  }

  const rewriteCssText = (css: string): { next: string; changed: boolean } => {
    let changed = false;
    const next = css.replace(CSS_URL_PATTERN, (full, quote: string, inner: string) => {
      const replacement = resolveRefToReplacement(inner);
      if (!replacement) return full;
      changed = true;
      const q = quote || '"';
      return `url(${q}${replacement}${q})`;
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
 * Restores any rewritten same-origin HTTP URLs or inlined `data:` assets back to their original
 * workspace-relative or scheme paths before saving edited HTML back to disk, while preserving
 * newly uploaded or replaced user images.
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

  const shouldRestoreAttr = (orig: string, current: string): boolean =>
    Boolean(orig) &&
    (current.startsWith("data:")
      ? !reverseMap || reverseMap.has(current)
      : reverseMap
        ? reverseMap.get(current) === orig
        : isLoomFileUrl(current));

  for (const el of Array.from(doc.querySelectorAll("[data-loom-orig-src]"))) {
    const orig = el.getAttribute("data-loom-orig-src") ?? "";
    const current = el.getAttribute("src") ?? "";
    if (shouldRestoreAttr(orig, current)) {
      el.setAttribute("src", orig);
    }
    el.removeAttribute("data-loom-orig-src");
    mutated = true;
  }

  for (const el of Array.from(doc.querySelectorAll("[data-loom-orig-poster]"))) {
    const orig = el.getAttribute("data-loom-orig-poster") ?? "";
    const current = el.getAttribute("poster") ?? "";
    if (shouldRestoreAttr(orig, current)) {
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
