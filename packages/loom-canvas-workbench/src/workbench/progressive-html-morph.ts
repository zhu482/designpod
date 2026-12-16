import { Idiomorph } from "idiomorph";
import type { LoomCanvasRefreshEventDetail } from "../platform/canvas-compat";
import { onLoomCanvasEvent } from "../platform/canvas-event-bus";

export interface ProgressiveHtmlStreamEntry {
  readonly html: string;
  readonly imageSlots: Readonly<Record<string, string>>;
  readonly statusText?: string;
  readonly updatedAt: number;
}

export interface CardPolishingStatus {
  readonly text: string;
  readonly phase: "working" | "done";
  readonly updatedAt: number;
}

const PROGRESSIVE_STYLE_ID = "__loom_progressive_stream_css";
const ANIMATED_TAGS = new Set([
  "HEADER",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "FOOTER",
  "ASIDE",
  "NAV",
  "FIGURE",
  "DIV",
  "H1",
  "H2",
  "H3",
  "UL",
  "OL",
  "TABLE",
]);

export const PROGRESSIVE_IFRAME_SHELL_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style id="${PROGRESSIVE_STYLE_ID}">
    :root {
      --loom-font-display: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
      --loom-font-body: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
      --loom-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    }
    @keyframes __loomGrowIn {
      from { opacity: 0; transform: translateY(10px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes __loomSlotShimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    [data-loom-grow="1"] {
      animation: __loomGrowIn 340ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    /* Streaming-only visibility guard: scripts are stripped mid-stream, so keep scroll-reveal
       blocks visible immediately instead of leaving below-the-fold sections stuck at opacity: 0. */
    [data-reveal]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    [data-aos]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    [data-scroll]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .fade-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .fade-in:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .scroll-reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .animate-on-scroll:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .stagger-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden) {
      opacity: 1 !important;
      transform: none !important;
      visibility: visible !important;
    }
    .h-screen,.h-dvh,.h-svh,.h-lvh,.h-\\[100vh\\],.h-\\[100dvh\\] { height: var(--loom-fold-height, 900px) !important; }
    .min-h-screen,.min-h-dvh,.min-h-svh,.min-h-lvh,.min-h-\\[100vh\\],.min-h-\\[100dvh\\] { min-height: var(--loom-fold-height, 900px) !important; }
    .max-h-screen,.max-h-dvh,.max-h-svh,.max-h-lvh { max-height: var(--loom-fold-height, 900px) !important; }
    [data-loom-img-slot]:empty:not([data-loom-img-loaded="true"]),
    img[data-loom-img-slot]:not([src]),
    img[data-loom-img-slot][src=""],
    img[data-loom-image-prompt]:not([src]),
    img[data-loom-image-prompt][src=""] {
      position: relative;
      display: block;
      min-height: 180px;
      overflow: hidden;
      color: transparent;
      background: linear-gradient(110deg, rgba(148, 163, 184, 0.16) 25%, rgba(148, 163, 184, 0.34) 50%, rgba(148, 163, 184, 0.16) 75%) !important;
      background-size: 220% 100% !important;
      animation: __loomSlotShimmer 1.65s ease-in-out infinite !important;
    }
    [data-loom-img-loaded="true"] > img[data-loom-slot-img="1"],
    img[data-loom-img-loaded="true"] {
      animation: __loomGrowIn 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-loom-grow="1"],
      [data-loom-img-slot]:not([data-loom-img-loaded="true"]),
      img[data-loom-image-prompt]:not([src]),
      [data-loom-img-loaded="true"] > img[data-loom-slot-img="1"],
      img[data-loom-img-loaded="true"] {
        animation: none !important;
      }
    }
  </style>
</head>
<body></body>
</html>`;

function ensureProgressiveBaseStyle(doc: Document): void {
  if (!doc.head) return;
  if (doc.getElementById(PROGRESSIVE_STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = PROGRESSIVE_STYLE_ID;
  style.textContent = `
    @keyframes __loomGrowIn {
      from { opacity: 0; transform: translateY(10px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes __loomSlotShimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    [data-loom-grow="1"] { animation: __loomGrowIn 340ms cubic-bezier(0.22, 1, 0.36, 1) both; }
    [data-reveal]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    [data-aos]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    [data-scroll]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .reveal-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .fade-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .fade-in:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .scroll-reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .animate-on-scroll:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
    .stagger-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden) {
      opacity: 1 !important;
      transform: none !important;
      visibility: visible !important;
    }
    .h-screen,.h-dvh,.h-svh,.h-lvh,.h-\\[100vh\\],.h-\\[100dvh\\] { height: var(--loom-fold-height, 900px) !important; }
    .min-h-screen,.min-h-dvh,.min-h-svh,.min-h-lvh,.min-h-\\[100vh\\],.min-h-\\[100dvh\\] { min-height: var(--loom-fold-height, 900px) !important; }
    .max-h-screen,.max-h-dvh,.max-h-svh,.max-h-lvh { max-height: var(--loom-fold-height, 900px) !important; }
    [data-loom-img-slot]:empty:not([data-loom-img-loaded="true"]),
    img[data-loom-img-slot]:not([src]),
    img[data-loom-img-slot][src=""],
    img[data-loom-image-prompt]:not([src]),
    img[data-loom-image-prompt][src=""] {
      position: relative;
      display: block;
      min-height: 180px;
      overflow: hidden;
      color: transparent;
      background: linear-gradient(110deg, rgba(148, 163, 184, 0.16) 25%, rgba(148, 163, 184, 0.34) 50%, rgba(148, 163, 184, 0.16) 75%) !important;
      background-size: 220% 100% !important;
      animation: __loomSlotShimmer 1.65s ease-in-out infinite !important;
    }
    [data-loom-img-loaded="true"] > img[data-loom-slot-img="1"],
    img[data-loom-img-loaded="true"] {
      animation: __loomGrowIn 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
  `;
  doc.head.prepend(style);
}

/**
 * Applies resolved background image URLs into matching `[data-loom-img-slot="<slot>"]` containers
 * inside the live progressive iframe without disturbing surrounding DOM nodes.
 */
export function applyProgressiveImageSlots(
  doc: Document,
  imageSlots: Readonly<Record<string, string>>,
): number {
  let applied = 0;
  for (const [slot, url] of Object.entries(imageSlots)) {
    if (!slot || !url) continue;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(slot)
        : slot.replace(/["\\]/g, "\\$&");
    const targets = doc.querySelectorAll(`[data-loom-img-slot="${escaped}"]`);
    for (const el of targets) {
      if (el.tagName === "IMG") {
        const img = el as HTMLImageElement;
        if (img.getAttribute("src") !== url) {
          img.setAttribute("src", url);
          img.setAttribute("data-loom-img-loaded", "true");
          applied += 1;
        }
        continue;
      }
      const existing = el.querySelector('img[data-loom-slot-img="1"]') as HTMLImageElement | null;
      if (existing) {
        if (existing.getAttribute("src") !== url) {
          existing.setAttribute("src", url);
          applied += 1;
        }
        el.setAttribute("data-loom-img-loaded", "true");
        continue;
      }
      const img = doc.createElement("img");
      img.setAttribute("data-loom-slot-img", "1");
      img.setAttribute("src", url);
      img.setAttribute("alt", slot);
      img.style.width = "100%";
      img.style.height = "100%";
      img.style.objectFit = "cover";
      img.style.display = "block";
      img.style.borderRadius = "inherit";
      el.replaceChildren(img);
      el.setAttribute("data-loom-img-loaded", "true");
      applied += 1;
    }
  }
  return applied;
}

export interface ProgressiveMorphResult {
  readonly addedElements: number;
  readonly appliedImages: number;
}

const STREAM_VH_UNIT_RE = /(-?\d+(?:\.\d+)?)[sdl]?vh\b/gi;
const NON_CONTENT_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "LINK",
  "META",
  "TITLE",
  "NOSCRIPT",
  "TEMPLATE",
]);

function stabilizeStreamCssVh(css: string, foldHeight: number): string {
  if (!STREAM_VH_UNIT_RE.test(css)) return css;
  STREAM_VH_UNIT_RE.lastIndex = 0;
  return css.replace(STREAM_VH_UNIT_RE, (_m, num: string) => {
    const px = Math.round(Number(num) * foldHeight) / 100;
    return `${px}px`;
  });
}

function measureElementContentBottom(
  el: Element,
  win: Window | null,
  scrollY: number,
  viewportH: number,
  depth: number,
): number {
  if (NON_CONTENT_TAGS.has(el.tagName)) return 0;
  if (el.hasAttribute("hidden")) return 0;
  if (el.getAttribute("data-loom-canvas-backdrop") === "1") return 0;

  let cs: CSSStyleDeclaration | null = null;
  if (win && typeof win.getComputedStyle === "function") {
    try {
      cs = win.getComputedStyle(el);
    } catch {
      cs = null;
    }
  }
  if (cs) {
    if (cs.display === "none") return 0;
    // Fixed overlays/backdrops/toasts float relative to the viewport and do not define document length.
    if (cs.position === "fixed") return 0;
  }

  const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
  const rectBottom = rect && Number.isFinite(rect.bottom) ? rect.bottom + scrollY : 0;
  const rectHeight = rect && Number.isFinite(rect.height) ? rect.height : 0;
  const marginBottom = cs ? Math.max(0, Number.parseFloat(cs.marginBottom) || 0) : 0;

  // If a top-level wrapper stretches to match the iframe viewport height (e.g. `min-height: 100%`
  // or `height: 100vh` when the iframe was previously tall), inspect its children instead so
  // a stale viewport height never ratchets document height upward.
  const looksViewportStretched =
    viewportH > 0 &&
    depth < 3 &&
    el.children.length > 0 &&
    rectHeight >= viewportH - 4 &&
    rectBottom >= viewportH - 4;
  if (looksViewportStretched) {
    let innerMax = 0;
    for (const child of Array.from(el.children)) {
      const childBottom = measureElementContentBottom(child, win, scrollY, viewportH, depth + 1);
      if (childBottom > innerMax) innerMax = childBottom;
    }
    const paddingBottom = cs ? Math.max(0, Number.parseFloat(cs.paddingBottom) || 0) : 0;
    if (innerMax > 0) return innerMax + paddingBottom + marginBottom;
  }

  if (rectHeight <= 0 && el.children.length > 0 && depth < 3) {
    let innerMax = 0;
    for (const child of Array.from(el.children)) {
      const childBottom = measureElementContentBottom(child, win, scrollY, viewportH, depth + 1);
      if (childBottom > innerMax) innerMax = childBottom;
    }
    if (innerMax > 0) return innerMax + marginBottom;
  }

  return rectBottom > 0 ? rectBottom + marginBottom : 0;
}

/**
 * Side-effect-free measurement of a webpage document's true rendered content height.
 * Measures visible in-flow children in `doc.body` without ever resizing the host `<iframe>`,
 * eliminating viewport-height ratcheting (`documentElement.scrollHeight >= innerHeight`)
 * and `ResizeObserver` shrink/stretch feedback loops.
 */
export function measureDocumentContentHeight(
  doc: Document | null | undefined,
  fallbackHeight: number,
  maxHeight = 16000,
): number {
  const safeFallback = Math.max(240, Math.min(maxHeight, Math.ceil(fallbackHeight || 900)));
  if (!doc) return safeFallback;

  const win = doc.defaultView ?? null;
  const scrollY = win && Number.isFinite(win.scrollY) ? win.scrollY : 0;
  const viewportH = win && Number.isFinite(win.innerHeight) ? win.innerHeight : 0;
  const body = doc.body;

  let contentBottom = 0;
  if (body && body.children && body.children.length > 0) {
    for (const child of Array.from(body.children)) {
      const childBottom = measureElementContentBottom(child, win, scrollY, viewportH, 0);
      if (childBottom > contentBottom) contentBottom = childBottom;
    }
    if (contentBottom > 0 && win && typeof win.getComputedStyle === "function") {
      try {
        const bodyPaddingBottom = Math.max(
          0,
          Number.parseFloat(win.getComputedStyle(body).paddingBottom) || 0,
        );
        contentBottom += bodyPaddingBottom;
      } catch {
        // Ignore computed-style errors on detached documents.
      }
    }
  }

  if (contentBottom > 0 && Number.isFinite(contentBottom)) {
    return Math.max(safeFallback, Math.min(maxHeight, Math.ceil(contentBottom)));
  }

  // Fallback for environments without layout geometry (e.g. jsdom unit tests or text-only bodies).
  const htmlHeight = doc.documentElement?.scrollHeight ?? 0;
  const bodyHeight = body?.scrollHeight ?? 0;
  const effectiveHtmlHeight =
    bodyHeight > 0 && viewportH > 0 && htmlHeight <= viewportH + 2 && bodyHeight < htmlHeight - 4
      ? bodyHeight
      : htmlHeight;
  const rawH = Math.max(effectiveHtmlHeight, bodyHeight, safeFallback);
  return Number.isFinite(rawH) && rawH > 0
    ? Math.max(safeFallback, Math.min(maxHeight, Math.ceil(rawH)))
    : safeFallback;
}

export interface MorphProgressiveDocumentOptions {
  /** Fold height (px) used to pin `100vh` / `.min-h-screen` rules during streaming (defaults to 900). */
  readonly foldHeight?: number;
}

/**
 * Flicker-free Idiomorph DOM patch of an in-flight HTML stream into a live iframe `Document`.
 * Preserves existing DOM node identity (zero white flash, zero scroll reset, zero re-animation)
 * while smoothly revealing newly appended sections and fading in resolved background images.
 */
export function morphProgressiveDocument(
  doc: Document,
  incomingHtml: string,
  imageSlots: Readonly<Record<string, string>> = {},
  options?: MorphProgressiveDocumentOptions,
): ProgressiveMorphResult {
  if (!doc.head || !doc.body || !incomingHtml.trim()) {
    return { addedElements: 0, appliedImages: 0 };
  }

  ensureProgressiveBaseStyle(doc);
  const safeFoldHeight = Math.max(320, Math.round(options?.foldHeight ?? 900));
  doc.documentElement?.style.setProperty("--loom-fold-height", `${safeFoldHeight}px`);

  const sanitized = incomingHtml.replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, "");
  const parser = new DOMParser();
  const parsed = parser.parseFromString(sanitized, "text/html");

  // 1. Sync <head> styles & title without dropping our progressive base stylesheet or re-fetching identical tags.
  if (parsed.head) {
    const incomingStyles = Array.from(parsed.head.querySelectorAll("style"));
    const existingAiStyles = Array.from(
      doc.head.querySelectorAll('style[data-loom-stream-style="1"]'),
    );
    incomingStyles.forEach((styleNode, index) => {
      const nextCss = stabilizeStreamCssVh(styleNode.textContent ?? "", safeFoldHeight);
      const existing = existingAiStyles[index];
      if (existing) {
        if (existing.textContent !== nextCss) {
          existing.textContent = nextCss;
        }
      } else {
        const clone = doc.createElement("style");
        clone.setAttribute("data-loom-stream-style", "1");
        clone.textContent = nextCss;
        doc.head.appendChild(clone);
      }
    });
    for (let i = incomingStyles.length; i < existingAiStyles.length; i += 1) {
      existingAiStyles[i]?.remove();
    }

    // Sync body/html attributes (e.g. class, data-theme, style) cleanly
    if (parsed.documentElement && doc.documentElement) {
      for (const attr of Array.from(parsed.documentElement.attributes)) {
        if (doc.documentElement.getAttribute(attr.name) !== attr.value) {
          doc.documentElement.setAttribute(attr.name, attr.value);
        }
      }
    }
    if (parsed.body) {
      for (const attr of Array.from(parsed.body.attributes)) {
        if (doc.body.getAttribute(attr.name) !== attr.value) {
          doc.body.setAttribute(attr.name, attr.value);
        }
      }
    }
  }

  // 2. Morph <body> via Idiomorph so existing elements stay alive (zero flicker) while new sections grow in.
  let addedElements = 0;
  if (parsed.body) {
    // Pin inline `vh` styles in streamed markup so hero/full-screen blocks never stretch with iframe height.
    for (const el of Array.from(parsed.body.querySelectorAll('[style*="vh" i]'))) {
      const rawStyle = el.getAttribute("style");
      if (!rawStyle) continue;
      const pinned = stabilizeStreamCssVh(rawStyle, safeFoldHeight);
      if (pinned !== rawStyle) {
        el.setAttribute("style", pinned);
      }
    }
    const importedBody = doc.importNode(parsed.body, true);
    const incomingChildren = Array.from(importedBody.childNodes).filter((node) => {
      if (node.nodeType === 1 && (node as Element).tagName === "SCRIPT") return false;
      return true;
    });
    Idiomorph.morph(doc.body, incomingChildren, {
      morphStyle: "innerHTML",
      callbacks: {
        beforeNodeAdded(node: Node) {
          if (node.nodeType === 1) {
            const el = node as Element;
            if (el.tagName === "SCRIPT") return false;
          }
          return true;
        },
        afterNodeAdded(node: Node) {
          if (node.nodeType === 1) {
            const el = node as Element;
            addedElements += 1;
            if (
              ANIMATED_TAGS.has(el.tagName) &&
              !el.parentElement?.closest('[data-loom-grow="1"]')
            ) {
              el.setAttribute("data-loom-grow", "1");
            }
          }
        },
        beforeNodeMorphed(oldNode: Element, newNode: Node) {
          // Preserve already-hydrated live image slots so subsequent HTML ticks never flash them back to empty!
          if (
            oldNode.nodeType === 1 &&
            oldNode.getAttribute("data-loom-img-loaded") === "true" &&
            newNode.nodeType === 1 &&
            (newNode as Element).hasAttribute("data-loom-img-slot") &&
            !(newNode as Element).getAttribute("src") &&
            !(newNode as Element).querySelector("img[src]")
          ) {
            return false;
          }
          return true;
        },
      },
    });
  }

  const appliedImages = applyProgressiveImageSlots(doc, imageSlots);
  return { addedElements, appliedImages };
}

/**
 * Lightweight per-card external store for ephemeral streaming HTML & background image slots.
 * Keeps high-frequency streaming frames completely outside React Flow / CanvasState so unrelated
 * canvas nodes never re-render and undo history stays spotless.
 */
class ProgressiveHtmlStreamStore {
  private entries = new Map<string, ProgressiveHtmlStreamEntry>();
  private listenersByCard = new Map<string, Set<() => void>>();
  private polishingByCard = new Map<string, CardPolishingStatus>();
  private polishingListenersByCard = new Map<string, Set<() => void>>();
  private polishingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private busBound = false;

  private ensureBusBound(): void {
    if (this.busBound || typeof window === "undefined") return;
    this.busBound = true;
    onLoomCanvasEvent("loom:canvas-refresh-now", (raw) => {
      const detail = raw as LoomCanvasRefreshEventDetail | undefined;
      if (!detail || typeof detail !== "object") return;
      if (detail.phase === "streaming" && detail.streamPatch) {
        const patch = detail.streamPatch;
        if (typeof patch.cardId === "string" && patch.cardId) {
          if (typeof patch.html === "string" && patch.html.trim()) {
            this.pushHtml(patch.cardId, patch.html);
          }
          if (
            patch.imageSlot &&
            typeof patch.imageSlot.slot === "string" &&
            typeof patch.imageSlot.url === "string"
          ) {
            this.pushImageSlot(patch.cardId, patch.imageSlot.slot, patch.imageSlot.url);
          }
          if (patch.polishPhase === "clear") {
            this.clearPolishingStatus(patch.cardId);
          } else if (
            (patch.polishPhase === "working" || patch.polishPhase === "done") &&
            typeof patch.statusText === "string" &&
            patch.statusText.trim()
          ) {
            this.pushPolishingStatus(patch.cardId, patch.statusText.trim(), patch.polishPhase);
          } else if (typeof patch.statusText === "string" && patch.statusText.trim()) {
            this.pushStatusText(patch.cardId, patch.statusText.trim());
          }
        }
        return;
      }
      if (
        (detail.phase === "updated" || detail.phase === "failed") &&
        Array.isArray(detail.nodeIds)
      ) {
        for (const id of detail.nodeIds) {
          if (typeof id === "string" && this.entries.has(id)) {
            this.clear(id);
          }
          if (detail.phase === "failed" && typeof id === "string" && this.polishingByCard.has(id)) {
            this.clearPolishingStatus(id);
          }
        }
      }
    });
  }

  private notify(cardId: string): void {
    const subs = this.listenersByCard.get(cardId);
    if (!subs) return;
    for (const listener of subs) {
      listener();
    }
  }

  private notifyPolishing(cardId: string): void {
    const subs = this.polishingListenersByCard.get(cardId);
    if (!subs) return;
    for (const listener of subs) {
      listener();
    }
  }

  pushHtml(cardId: string, html: string): void {
    const prev = this.entries.get(cardId);
    if (prev && prev.html === html) return;
    this.entries.set(cardId, {
      html,
      imageSlots: prev?.imageSlots ?? {},
      ...(prev?.statusText ? { statusText: prev.statusText } : {}),
      updatedAt: Date.now(),
    });
    this.notify(cardId);
  }

  pushStatusText(cardId: string, statusText: string): void {
    const prev = this.entries.get(cardId);
    if (prev && prev.statusText === statusText) return;
    this.entries.set(cardId, {
      html: prev?.html ?? "",
      imageSlots: prev?.imageSlots ?? {},
      statusText,
      updatedAt: Date.now(),
    });
    this.notify(cardId);
  }

  pushImageSlot(cardId: string, slot: string, url: string): void {
    const prev = this.entries.get(cardId);
    if (prev?.imageSlots[slot] === url) return;
    this.entries.set(cardId, {
      html: prev?.html ?? "",
      imageSlots: { ...(prev?.imageSlots ?? {}), [slot]: url },
      ...(prev?.statusText ? { statusText: prev.statusText } : {}),
      updatedAt: Date.now(),
    });
    this.notify(cardId);
  }

  pushPolishingStatus(cardId: string, text: string, phase: "working" | "done"): void {
    const existingTimer = this.polishingTimers.get(cardId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.polishingTimers.delete(cardId);
    }
    this.polishingByCard.set(cardId, {
      text,
      phase,
      updatedAt: Date.now(),
    });
    this.notifyPolishing(cardId);
    if (phase === "done") {
      const timer = setTimeout(() => {
        this.polishingTimers.delete(cardId);
        this.clearPolishingStatus(cardId);
      }, 4000);
      this.polishingTimers.set(cardId, timer);
    }
  }

  clearPolishingStatus(cardId: string): void {
    const existingTimer = this.polishingTimers.get(cardId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.polishingTimers.delete(cardId);
    }
    if (!this.polishingByCard.has(cardId)) return;
    this.polishingByCard.delete(cardId);
    this.notifyPolishing(cardId);
  }

  getPolishingStatus(cardId: string): CardPolishingStatus | undefined {
    this.ensureBusBound();
    return this.polishingByCard.get(cardId);
  }

  subscribePolishingStatus(cardId: string, listener: () => void): () => void {
    this.ensureBusBound();
    let set = this.polishingListenersByCard.get(cardId);
    if (!set) {
      set = new Set();
      this.polishingListenersByCard.set(cardId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.polishingListenersByCard.delete(cardId);
      }
    };
  }

  clear(cardId: string): void {
    if (!this.entries.has(cardId)) return;
    this.entries.delete(cardId);
    this.notify(cardId);
  }

  get(cardId: string): ProgressiveHtmlStreamEntry | undefined {
    this.ensureBusBound();
    return this.entries.get(cardId);
  }

  subscribe(cardId: string, listener: () => void): () => void {
    this.ensureBusBound();
    let set = this.listenersByCard.get(cardId);
    if (!set) {
      set = new Set();
      this.listenersByCard.set(cardId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listenersByCard.delete(cardId);
      }
    };
  }
}

export const progressiveHtmlStreamStore = new ProgressiveHtmlStreamStore();
