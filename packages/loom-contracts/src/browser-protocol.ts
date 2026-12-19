export type BrowserViewportMode = "mobile" | "tablet" | "desktop";

export interface BrowserViewportSize {
  readonly width: number;
  readonly height: number;
}

export const BROWSER_VIEWPORT_PRESETS: Record<BrowserViewportMode, BrowserViewportSize> = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};

export const BROWSER_MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

export const BROWSER_TABLET_USER_AGENT =
  "Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

export const BROWSER_DESKTOP_CHROME_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

const LOCAL_FILE_EXT_RE =
  /\.(html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|json|md|markdown|txt|yaml|yml|toml|xml|svg|png|jpe?g|webp|gif|pdf|pptx?|docx?|xlsx?|csv|py|rb|go|rs|java|sh|zip|tar|gz)$/i;

export function normalizeBrowserViewportMode(
  raw: unknown,
  fallback: BrowserViewportMode = "desktop",
): BrowserViewportMode {
  if (raw === "mobile" || raw === "tablet" || raw === "desktop") return raw;
  return fallback;
}

export function sanitizeBrowserSessionId(raw: unknown, fallback = "default"): string {
  const value = typeof raw === "string" ? raw : "";
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

export function browserSessionIdForNode(nodeId: string): string {
  return sanitizeBrowserSessionId(`node-${nodeId}`, "node-browser");
}

export function spacePrefixForBrowserSessions(spaceId: string): string {
  return sanitizeBrowserSessionId(spaceId, "space").slice(0, 16);
}

/**
 * Idempotently namespaces a browser session ID with its owning Space prefix.
 * Safe to call on already-scoped session IDs without double-prefixing.
 */
export function scopedBrowserSessionId(spaceId: string, rawSessionId?: string | null): string {
  const prefix = spacePrefixForBrowserSessions(spaceId);
  const clean = sanitizeBrowserSessionId(rawSessionId ?? "", "collector");
  if (clean.startsWith(`${prefix}-`)) {
    return clean.slice(0, 64);
  }
  return sanitizeBrowserSessionId(`${prefix}-${clean}`, `${prefix}-collector`);
}

/**
 * Strips the Space prefix from a scoped session ID to recover the renderer/desktop session key.
 */
export function stripBrowserSessionSpacePrefix(sessionId: string, spaceId?: string | null): string {
  const clean = sanitizeBrowserSessionId(sessionId, "collector");
  if (spaceId) {
    const prefix = `${spacePrefixForBrowserSessions(spaceId)}-`;
    if (clean.startsWith(prefix) && clean.length > prefix.length) {
      return clean.slice(prefix.length);
    }
  }
  const match = /^[a-z0-9_]{8,16}-((?:node-|tab-|collector).*)$/.exec(clean);
  if (match?.[1]) return match[1];
  return clean;
}

function looksLikeHostSegment(segment: string): boolean {
  if (!segment || segment.includes(" ")) return false;
  if (/^localhost(?::\d+)?$/i.test(segment)) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(segment)) return true;
  if (LOCAL_FILE_EXT_RE.test(segment)) return false;
  if (!segment.includes(".")) return false;
  const hostOnly = segment.replace(/:\d+$/, "");
  const parts = hostOnly.split(".");
  if (parts.length < 2 || parts.some((p) => !p)) return false;
  const tld = parts[parts.length - 1] ?? "";
  return /^[a-z]{2,24}$/i.test(tld);
}

export function normalizeBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^localhost(?::\d+)?(?:\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }
  const hasSpaces = /\s/.test(trimmed);
  if (!hasSpaces) {
    const firstSlash = trimmed.indexOf("/");
    const hostPart = firstSlash === -1 ? trimmed : trimmed.slice(0, firstSlash);
    if (looksLikeHostSegment(hostPart)) {
      if (/^localhost(?::\d+)?$/i.test(hostPart) || /^\d{1,3}(?:\.\d{1,3}){3}/.test(hostPart)) {
        return `http://${trimmed}`;
      }
      return `https://${trimmed}`;
    }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function assertSafeBrowserHttpUrl(raw: string, locale?: string | null): string {
  const isZh = typeof locale === "string" && locale.toLowerCase().startsWith("zh");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(isZh ? `无效的网页地址: ${raw}` : `Invalid web URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      isZh
        ? `仅允许访问 http/https 网页地址（已拦截 ${parsed.protocol}）`
        : `Only http/https web URLs are allowed (blocked ${parsed.protocol})`,
    );
  }
  return parsed.toString();
}

export function formatCompactBrowserUrl(raw: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./, "");
    const pathPart = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${host}${pathPart}${parsed.search}`;
  } catch {
    return raw;
  }
}

export function slugifyBrowserTitle(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return cleaned || fallback;
}

export interface BrowserInteractiveElementRef {
  readonly ref: string;
  readonly role: string;
  readonly tag: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly href?: string;
  readonly value?: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
}

export interface BrowserSectionLandmark {
  readonly ref?: string;
  readonly selector: string;
  readonly tag: string;
  readonly label: string;
  readonly x?: number;
  readonly y: number;
  readonly width?: number;
  readonly height: number;
  readonly background?: string;
}

export interface BrowserDesignTokenSummary {
  readonly radii: readonly string[];
  readonly spacings: readonly string[];
  readonly gridCols?: number;
  readonly containerMaxWidth?: number;
  readonly hasBackdropBlur?: boolean;
  readonly hasShadows?: boolean;
}

export interface BrowserDesignSnapshot {
  readonly url: string;
  readonly title: string;
  readonly viewport: BrowserViewportSize;
  readonly scrollY: number;
  readonly scrollHeight: number;
  readonly elements: readonly BrowserInteractiveElementRef[];
  readonly sections: readonly BrowserSectionLandmark[];
  readonly colors: readonly {
    readonly hex: string;
    readonly count: number;
    readonly role: "background" | "surface" | "text" | "accent";
  }[];
  readonly fonts: readonly {
    readonly family: string;
    readonly role: "display" | "body" | "mono";
    readonly sizePx: number;
    readonly weight: string;
  }[];
  readonly designTokens?: BrowserDesignTokenSummary;
  readonly imageCount: number;
  readonly textPreview: string;
}

export type BrowserBatchStep =
  | { readonly action: "click"; readonly target: string }
  | { readonly action: "hover"; readonly target: string }
  | {
      readonly action: "fill";
      readonly target: string;
      readonly value: string;
      readonly clear?: boolean;
    }
  | { readonly action: "select"; readonly target: string; readonly value: string }
  | { readonly action: "press"; readonly key: string; readonly target?: string }
  | {
      readonly action: "scroll";
      readonly direction?: "down" | "up" | "left" | "right";
      readonly amount?: number;
      readonly target?: string;
    }
  | { readonly action: "wait"; readonly ms?: number };

export interface BrowserCaptureClip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
}

export interface BrowserExtractedPageData {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly text: string;
  readonly images: readonly {
    readonly src: string;
    readonly alt: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly designSpecs: {
    readonly colors: readonly {
      readonly hex: string;
      readonly count: number;
      readonly role: "background" | "surface" | "text" | "accent";
    }[];
    readonly fonts: readonly {
      readonly family: string;
      readonly role: "display" | "body" | "mono";
      readonly sizePx: number;
      readonly weight: string;
    }[];
    readonly layoutSummary: string;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
  };
}

export type DesignBrowserTargetKind = "electron" | "managed" | "user-chrome";

export interface DesignBrowserTarget {
  readonly kind: DesignBrowserTargetKind;
  readonly sessionId: string;
  navigate(url: string, options?: { timeoutMs?: number }): Promise<{ url: string; title: string }>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  setViewport(
    mode: BrowserViewportMode,
    customSize?: BrowserViewportSize,
  ): Promise<BrowserViewportSize>;
  snapshot(options?: { maxElements?: number }): Promise<BrowserDesignSnapshot>;
  act(
    steps: readonly BrowserBatchStep[],
    options?: { readonly includeSnapshot?: boolean; readonly returnErrorReport?: boolean },
  ): Promise<{
    readonly completed: number;
    readonly total?: number;
    readonly failedStepIndex?: number;
    readonly error?: string;
    readonly url: string;
    readonly title: string;
    readonly snapshot?: BrowserDesignSnapshot;
  }>;
  capture(options?: {
    readonly fullPage?: boolean;
    readonly target?: string;
    readonly padding?: number;
    readonly clip?: BrowserCaptureClip;
    readonly format?: "png" | "jpeg" | "webp";
    readonly quality?: number;
  }): Promise<{
    readonly base64: string;
    readonly mime: string;
    readonly url: string;
    readonly title: string;
  }>;
  extractPage(options?: { isZh?: boolean }): Promise<BrowserExtractedPageData>;
  close(): Promise<void>;
}

/**
 * Single shared page-extraction script evaluated inside Electron WebContentsView,
 * persistent CDP sessions, and agent-browser CLI sessions.
 * Resolves relative image URLs cleanly against location.href and never uses innerHTML.
 */
export function buildExtractPageScript(isZh: boolean): string {
  return `(() => {
  const isZh = ${JSON.stringify(isZh)};
  const seen = new Set();
  const images = [];
  const resolveHttpUrl = (raw) => {
    if (!raw || typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("data:image/svg") || trimmed.startsWith("blob:")) return "";
    if (trimmed.startsWith("data:image/")) {
      return trimmed.length >= 256 ? trimmed : "";
    }
    try {
      const resolved = new URL(trimmed, location.href);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        return resolved.href;
      }
    } catch {}
    return "";
  };
  const addImg = (rawSrc, alt, w, h) => {
    const clean = resolveHttpUrl(rawSrc);
    if (!clean || seen.has(clean)) return;
    if ((w > 0 && w < 64) || (h > 0 && h < 64)) return;
    seen.add(clean);
    images.push({ src: clean, alt: (alt || "").trim().slice(0, 120), width: Math.round(w || 0), height: Math.round(h || 0) });
  };
  const pickFromSrcset = (srcset) => {
    if (!srcset || srcset.trim().startsWith("data:")) return "";
    const parts = srcset.split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return "";
    const last = parts[parts.length - 1] || "";
    return last.split(/\\s+/)[0] || "";
  };
  document.querySelectorAll("img").forEach((img) => {
    const rect = img.getBoundingClientRect();
    const w = Math.max(img.naturalWidth || 0, rect.width || 0);
    const h = Math.max(img.naturalHeight || 0, rect.height || 0);
    const picture = img.closest("picture");
    const pictureSrc = picture
      ? pickFromSrcset(picture.querySelector("source[srcset]")?.getAttribute("srcset") || "")
      : "";
    const src =
      resolveHttpUrl(img.currentSrc) ||
      resolveHttpUrl(pictureSrc) ||
      resolveHttpUrl(pickFromSrcset(img.getAttribute("srcset") || "")) ||
      resolveHttpUrl(img.getAttribute("data-src") || "") ||
      resolveHttpUrl(img.getAttribute("data-original") || "") ||
      resolveHttpUrl(img.getAttribute("data-lazy-src") || "") ||
      resolveHttpUrl(img.src || "");
    addImg(src, img.alt || img.title || "", w, h);
  });
  const bgNodes = Array.from(document.querySelectorAll("div,section,article,figure,a,span,header,main")).slice(0, 600);
  for (const el of bgNodes) {
    if (images.length >= 60) break;
    const style = window.getComputedStyle(el);
    const bg = style.backgroundImage;
    if (!bg || bg === "none") continue;
    const match = bg.match(/url\\(["']?([^"')]+)["']?\\)/i);
    if (!match || !match[1]) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 80 || rect.height < 80) continue;
    addImg(match[1], el.getAttribute("aria-label") || "", rect.width, rect.height);
  }
  images.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  const title = (document.title || "").trim();
  const desc = (document.querySelector('meta[name="description"]')?.getAttribute("content") || "").trim();
  const root = document.querySelector("main, article, [role='main']") || document.body;
  const rawText = (root?.innerText || document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").trim();

  const rgbToHex = (raw) => {
    if (!raw || raw === "transparent") return null;
    const m = raw.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i);
    if (!m) return null;
    const alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (alpha < 0.15) return null;
    const r = Math.min(255, Math.max(0, parseInt(m[1], 10)));
    const g = Math.min(255, Math.max(0, parseInt(m[2], 10)));
    const b = Math.min(255, Math.max(0, parseInt(m[3], 10)));
    return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  };
  const hexSat = (hex) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    return max === 0 ? 0 : (max - min) / max;
  };
  const colorCounts = new Map();
  const bumpColor = (hex, role, weight) => {
    if (!hex) return;
    const prev = colorCounts.get(hex) || { count: 0, bg: 0, text: 0, accent: 0 };
    prev.count += weight;
    if (role === "bg") prev.bg += weight;
    else if (role === "text") prev.text += weight;
    else prev.accent += weight;
    colorCounts.set(hex, prev);
  };
  const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
  const htmlStyle = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
  const pageBg = rgbToHex(bodyStyle?.backgroundColor) || rgbToHex(htmlStyle?.backgroundColor);
  if (pageBg) bumpColor(pageBg, "bg", 120);

  const sampleNodes = Array.from(document.querySelectorAll("header,nav,main,section,article,aside,footer,h1,h2,h3,p,a,button,div,span")).slice(0, 320);
  for (const el of sampleNodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 10) continue;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") continue;
    const areaWeight = Math.max(1, Math.min(40, Math.round((rect.width * rect.height) / 18000)));
    const bgHex = rgbToHex(st.backgroundColor);
    if (bgHex) {
      const sat = hexSat(bgHex);
      const isInteractive = el.tagName === "BUTTON" || el.tagName === "A" || st.cursor === "pointer";
      bumpColor(bgHex, isInteractive || sat > 0.28 ? "accent" : "bg", areaWeight);
    }
    const fgHex = rgbToHex(st.color);
    if (fgHex) {
      const sat = hexSat(fgHex);
      bumpColor(fgHex, sat > 0.35 ? "accent" : "text", 2);
    }
  }
  const colors = Array.from(colorCounts.entries())
    .map(([hex, stat]) => {
      const sat = hexSat(hex);
      let role = "surface";
      if (hex === pageBg) role = "background";
      else if (sat > 0.25 && stat.accent >= stat.text * 0.5) role = "accent";
      else if (stat.text > stat.bg && stat.text > stat.accent) role = "text";
      else if (stat.bg > 0) role = "surface";
      return { hex, count: stat.count, role };
    })
    .sort((a, b) => {
      const score = (c) => c.count * (c.role === "accent" ? 1.8 : 1);
      return score(b) - score(a);
    })
    .slice(0, 12);

  const fontMap = new Map();
  const pickFont = (el, role) => {
    if (!el) return;
    const st = window.getComputedStyle(el);
    const family = (st.fontFamily || "").split(",")[0]?.replace(/["']/g, "").trim();
    if (!family) return;
    const sizePx = Math.round(parseFloat(st.fontSize || "14") || 14);
    const weight = st.fontWeight || "400";
    const key = role + ":" + family;
    if (!fontMap.has(key)) {
      fontMap.set(key, { family, role, sizePx, weight });
    }
  };
  pickFont(document.querySelector("h1") || document.querySelector("h2"), "display");
  pickFont(document.querySelector("main p, article p, p") || document.body, "body");
  pickFont(document.querySelector("code, pre, kbd"), "mono");
  const fonts = Array.from(fontMap.values()).slice(0, 6);

  const vw = window.innerWidth || 0;
  const vh = window.innerHeight || 0;
  const totalH = Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0);
  const screens = vh > 0 ? Math.max(1, Math.round((totalH / vh) * 10) / 10) : 1;
  const headerEl = document.querySelector("header, nav");
  const headerH = headerEl ? Math.round(headerEl.getBoundingClientRect().height) : 0;
  const mainEl = document.querySelector("main, article, [role='main']");
  const mainW = mainEl ? Math.round(mainEl.getBoundingClientRect().width) : 0;
  let gridCols = 0;
  for (const el of sampleNodes.slice(0, 120)) {
    const st = window.getComputedStyle(el);
    if (st.display === "grid" && st.gridTemplateColumns && st.gridTemplateColumns !== "none") {
      const cols = st.gridTemplateColumns.trim().split(/\\s+/).length;
      if (cols >= 2 && cols <= 12) {
        gridCols = Math.max(gridCols, cols);
      }
    }
  }
  const summaryParts = [];
  summaryParts.push((isZh ? "视口 " : "Viewport ") + vw + "×" + vh + (isZh ? "（约 " : " (~") + screens + (isZh ? " 屏）" : " screens)"));
  if (headerH > 0) summaryParts.push((isZh ? "顶栏 " : "Header ") + headerH + "px");
  if (mainW > 0 && mainW < vw) summaryParts.push((isZh ? "主内容宽 " : "Main width ") + mainW + "px");
  if (gridCols > 0) summaryParts.push((isZh ? "网格 " : "Grid ") + gridCols + (isZh ? " 列" : " cols"));

  return {
    url: location.href,
    title,
    description: desc,
    text: rawText.slice(0, 12000),
    images: images.slice(0, 48),
    designSpecs: {
      colors,
      fonts,
      layoutSummary: summaryParts.join(" · "),
      viewportWidth: vw,
      viewportHeight: vh,
    },
  };
})()`;
}

/**
 * Single-round-trip AI-Native Design + Interactive Snapshot script.
 * Stamps stable `data-dp-ref="e1"..` attributes on visible interactive elements
 * while simultaneously gathering layout sections, palette, typography, and image counts.
 */
export function buildDesignSnapshotScript(options?: { maxElements?: number }): string {
  const maxElements = Math.max(20, Math.min(250, options?.maxElements ?? 120));
  return `(() => {
  const MAX_ELEMENTS = ${maxElements};
  document.querySelectorAll("[data-dp-ref]").forEach((el) => el.removeAttribute("data-dp-ref"));
  document.querySelectorAll("[data-dp-section]").forEach((el) => el.removeAttribute("data-dp-section"));

  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.05) return false;
    return true;
  };

  const interactiveSelector = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "textarea",
    "select",
    "[role='button']",
    "[role='link']",
    "[role='tab']",
    "[role='menuitem']",
    "[role='checkbox']",
    "[role='switch']",
    "[role='textbox']",
    "[contenteditable='true']",
    "[tabindex]:not([tabindex='-1'])"
  ].join(",");

  const candidates = Array.from(document.querySelectorAll(interactiveSelector));
  const elements = [];
  let refCounter = 0;

  for (const el of candidates) {
    if (elements.length >= MAX_ELEMENTS) break;
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < -200 || rect.top > window.innerHeight + 800) continue;
    refCounter += 1;
    const ref = "e" + refCounter;
    el.setAttribute("data-dp-ref", ref);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" ? "button" : tag === "input" ? (el.getAttribute("type") || "textbox") : tag);
    const rawName =
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      (tag === "input" || tag === "textarea" ? el.getAttribute("placeholder") : "") ||
      (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() ||
      el.getAttribute("alt") ||
      "";
    const entry = {
      ref,
      role,
      tag,
      name: rawName.trim().slice(0, 96),
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    if (tag === "a") {
      const href = el.getAttribute("href");
      if (href) entry.href = href.slice(0, 200);
    }
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const val = typeof el.value === "string" ? el.value : "";
      if (val && el.getAttribute("type") !== "password") entry.value = val.slice(0, 120);
      const ph = el.getAttribute("placeholder");
      if (ph) entry.placeholder = ph.slice(0, 80);
    }
    if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") {
      entry.disabled = true;
    }
    elements.push(entry);
  }

  const rgbToHex = (raw) => {
    if (!raw || raw === "transparent") return null;
    const m = raw.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i);
    if (!m) return null;
    const alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (alpha < 0.15) return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Math.min(255, Math.max(0, parseInt(v, 10))).toString(16).padStart(2, "0")).join("").toUpperCase();
  };

  const sectionNodes = Array.from(document.querySelectorAll("header, nav, main, section, article, aside, footer, [role='region']")).slice(0, 48);
  const sections = [];
  let sectionCounter = 0;
  for (const sec of sectionNodes) {
    if (!isVisible(sec)) continue;
    const rect = sec.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 40) continue;
    const tag = sec.tagName.toLowerCase();
    // Skip generic <main> wrapper when it already contains multiple concrete <section>/<article> children
    if (tag === "main" && sec.querySelectorAll(":scope > section, :scope > article").length >= 2) {
      continue;
    }
    sectionCounter += 1;
    const ref = "s" + sectionCounter;
    sec.setAttribute("data-dp-section", ref);
    const heading = sec.querySelector("h1, h2, h3");
    const label = (
      sec.getAttribute("aria-label") ||
      heading?.textContent ||
      sec.id ||
      tag
    ).replace(/\\s+/g, " ").trim().slice(0, 64);
    const idSel = sec.id ? "#" + CSS.escape(sec.id) : "[data-dp-section='" + ref + "']";
    const bgHex = rgbToHex(window.getComputedStyle(sec).backgroundColor);
    const entry = {
      ref,
      selector: idSel,
      tag,
      label,
      x: Math.round(rect.left + window.scrollX),
      y: Math.round(rect.top + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    if (bgHex) entry.background = bgHex;
    sections.push(entry);
    if (sections.length >= 16) break;
  }

  const colorMap = new Map();
  const radiusMap = new Map();
  const spacingMap = new Map();
  let gridCols = 0;
  let containerMaxWidth = 0;
  let hasBackdropBlur = false;
  let hasShadows = false;
  const bodyBg = rgbToHex(document.body ? window.getComputedStyle(document.body).backgroundColor : null);
  if (bodyBg) colorMap.set(bodyBg, { count: 100, role: "background" });
  const designSample = Array.from(document.querySelectorAll("header,main,section,article,aside,footer,h1,h2,p,a,button,div")).slice(0, 160);
  for (const el of designSample) {
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") continue;
    const bg = rgbToHex(st.backgroundColor);
    if (bg) {
      const prev = colorMap.get(bg) || { count: 0, role: el.tagName === "BUTTON" || el.tagName === "A" ? "accent" : "surface" };
      prev.count += 4;
      colorMap.set(bg, prev);
    }
    const fg = rgbToHex(st.color);
    if (fg) {
      const prev = colorMap.get(fg) || { count: 0, role: "text" };
      prev.count += 1;
      colorMap.set(fg, prev);
    }
    const br = parseFloat(st.borderRadius || "0");
    if (br >= 2 && Number.isFinite(br)) {
      const key = br >= 99 ? "999px" : Math.round(br) + "px";
      radiusMap.set(key, (radiusMap.get(key) || 0) + 1);
    }
    for (const prop of [st.gap, st.paddingTop, st.paddingLeft]) {
      const val = parseFloat(prop || "0");
      if (val >= 4 && val <= 160 && Number.isFinite(val)) {
        const key = Math.round(val) + "px";
        spacingMap.set(key, (spacingMap.get(key) || 0) + 1);
      }
    }
    if (st.display === "grid" && st.gridTemplateColumns && st.gridTemplateColumns !== "none") {
      const cols = st.gridTemplateColumns.trim().split(/\\s+/).length;
      if (cols >= 2 && cols <= 12) gridCols = Math.max(gridCols, cols);
    }
    const mw = parseFloat(st.maxWidth || "0");
    if (mw >= 600 && mw <= 1800 && Number.isFinite(mw)) {
      containerMaxWidth = Math.max(containerMaxWidth, Math.round(mw));
    }
    if (st.boxShadow && st.boxShadow !== "none") hasShadows = true;
    const bf = st.backdropFilter || st.webkitBackdropFilter || "";
    if (bf && bf !== "none" && bf.includes("blur")) hasBackdropBlur = true;
  }
  const colors = Array.from(colorMap.entries())
    .map(([hex, info]) => ({ hex, count: info.count, role: info.role }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const radii = Array.from(radiusMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k]) => k);
  const spacings = Array.from(spacingMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k]) => k);
  const designTokens = {
    radii,
    spacings,
    ...(gridCols > 0 ? { gridCols } : {}),
    ...(containerMaxWidth > 0 ? { containerMaxWidth } : {}),
    ...(hasBackdropBlur ? { hasBackdropBlur: true } : {}),
    ...(hasShadows ? { hasShadows: true } : {}),
  };

  const fontMap = new Map();
  const sampleFont = (el, role) => {
    if (!el) return;
    const st = window.getComputedStyle(el);
    const family = (st.fontFamily || "").split(",")[0]?.replace(/["']/g, "").trim();
    if (!family || fontMap.has(role + ":" + family)) return;
    fontMap.set(role + ":" + family, {
      family,
      role,
      sizePx: Math.round(parseFloat(st.fontSize || "14") || 14),
      weight: st.fontWeight || "400",
    });
  };
  sampleFont(document.querySelector("h1, h2"), "display");
  sampleFont(document.querySelector("main p, p") || document.body, "body");
  sampleFont(document.querySelector("code, pre"), "mono");

  const imageCount = Array.from(document.images).filter((img) => Math.max(img.naturalWidth, img.clientWidth) >= 80).length;
  const root = document.querySelector("main, article, [role='main']") || document.body;
  const textPreview = (root?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 1200);

  return {
    url: location.href,
    title: (document.title || "").trim(),
    viewport: { width: window.innerWidth || 0, height: window.innerHeight || 0 },
    scrollY: Math.round(window.scrollY || 0),
    scrollHeight: Math.round(Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0)),
    elements,
    sections,
    colors,
    fonts: Array.from(fontMap.values()),
    designTokens,
    imageCount,
    textPreview,
  };
})()`;
}
