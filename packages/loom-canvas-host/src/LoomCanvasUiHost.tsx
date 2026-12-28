import { useAnchoredFloatingPosition } from "@designpod/canvas-components";
import type {
  CanvasDialogRenderProps,
  CanvasHoverCardRenderProps,
  CanvasMenuRenderProps,
  CanvasPopoverRenderProps,
  CanvasTabsRenderProps,
  CanvasUiHost,
} from "@designpod/canvas-workbench";
import { measureDocumentContentHeight } from "@designpod/canvas-workbench";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import { Check, FilePenLine } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { copyWebpageToFigmaClipboard } from "./figma-export";
import {
  getCachedStaticHtmlThumbnail,
  hasDesktopThumbnailBridge,
  prewarmWorkspaceHtmlThumbnail,
  requestStaticHtmlThumbnail,
  setCachedStaticHtmlThumbnail,
} from "./html-thumbnail";
import { buildLoomFileUrl } from "./ipc-transport";
import { LoomInlineTextEditor } from "./LoomInlineTextEditor";
import { renderLoomAssetPicker } from "./LoomUnifiedResourcePicker";
import { isZhLocale, pickLocaleText } from "./locale-utils";
import { extractLoomAgentRelPath, scopeLoomHttpUrl } from "./loom-file-url";
import { OPENBOT_COLOR_SCHEME_ATTRIBUTE, readOpenbotColorScheme } from "./openbot-color-scheme";
import { PdfCardSurface } from "./pdf";
import type { LoomPresentationDeck } from "./presentation";
import {
  buildSingleSlideDocument,
  DESIGNPOD_PRESENTATION_SAVED_EVENT,
  exportPresentationToPptxBase64,
  getDefaultNewPresentationHtml,
  getPresentationAspectRatio,
  inlineDeckImagesForPrint,
  parsePresentationDeck,
} from "./presentation";
import type { LoomArtifactResource, LoomCanvasBackend, LoomPersonalAssetKind } from "./types";
import { formatTemplateCategoryLabel } from "./unified-resource-picker-helpers";
import {
  DESIGNPOD_WEB_SAVED_EVENT,
  dispatchWebPageSaved,
  getDefaultNewWebpageHtml,
} from "./webpage";
import {
  formatReasoningStatsBadge,
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard/codec";
import type { LoomReasoningSavedDetail, LoomReasoningStats } from "./whiteboard/paths";
import {
  DESIGNPOD_REASONING_SAVED_EVENT,
  REASONING_PREVIEW_VERSION,
  reasoningDisplayName,
} from "./whiteboard/paths";

const WEB_VIEWPORT = { designWidth: 1440, designHeight: 900 };
const DECK_VIEWPORT = { designWidth: 1280, designHeight: 720 };
const MAX_WEB_DOC_HEIGHT = 16000;
const MAX_WEB_DOC_WIDTH = 8000;
const CANVAS_STABILIZER_STYLE_ATTR = "data-loom-canvas-stabilizer";
const VIEWPORT_WIDTH_META_RE = /(?:^|[\s,;])width\s*=\s*(\d{3,4})(?:\.\d+)?(?=$|[\s,;])/i;
const INLINE_WIDTH_PX_RE = /(?:^|;)\s*width\s*:\s*(\d{3,4}(?:\.\d+)?)\s*px\b/i;
const VH_UNIT_RE = /(-?\d+(?:\.\d+)?)[sdl]?vh\b/i;
const VH_UNIT_GLOBAL_RE = /(-?\d+(?:\.\d+)?)[sdl]?vh\b/gi;
const SCREEN_SIZED_CLASSES = [
  "h-screen",
  "min-h-screen",
  "max-h-screen",
  "h-dvh",
  "min-h-dvh",
  "max-h-dvh",
  "h-svh",
  "min-h-svh",
  "max-h-svh",
  "h-lvh",
  "min-h-lvh",
  "max-h-lvh",
  "h-[100vh]",
  "min-h-[100vh]",
  "h-[100dvh]",
  "min-h-[100dvh]",
] as const;

function buildScreenHeightOverrideCss(foldHeight: number): string {
  return SCREEN_SIZED_CLASSES.map((cls) => {
    const escaped = cls.replace(/[[\]]/g, "\\$&");
    const prop = cls.startsWith("min-")
      ? "min-height"
      : cls.startsWith("max-")
        ? "max-height"
        : "height";
    return `.${escaped}{${prop}:${foldHeight}px !important;}`;
  }).join("");
}

function replaceVhUnits(value: string, foldHeight: number): string {
  return value.replace(VH_UNIT_GLOBAL_RE, (_m, num: string) => {
    const px = Math.round(Number(num) * foldHeight) / 100;
    return `${px}px`;
  });
}

function splitCssDeclarations(rawStyle: string): Array<{ prop: string; value: string }> {
  const out: Array<{ prop: string; value: string }> = [];
  let start = 0;
  let parenDepth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i <= rawStyle.length; i += 1) {
    const ch = i < rawStyle.length ? rawStyle[i]! : ";";
    if (quote) {
      if (ch === quote && rawStyle[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      continue;
    }
    if (ch === ";" && parenDepth === 0) {
      const segment = rawStyle.slice(start, i).trim();
      start = i + 1;
      if (!segment) continue;
      const colonIdx = segment.indexOf(":");
      if (colonIdx <= 0) continue;
      const prop = segment.slice(0, colonIdx).trim();
      const value = segment.slice(colonIdx + 1).trim();
      if (prop && value) out.push({ prop, value });
    }
  }
  return out;
}

const stylesheetVhCache = new WeakMap<
  CSSStyleSheet,
  { foldHeight: number; ruleCount: number; overrides: string[] }
>();

function collectStylesheetVhOverrides(
  rules: CSSRuleList | undefined,
  foldHeight: number,
  out: string[],
): void {
  if (!rules) return;
  for (let r = 0; r < rules.length; r += 1) {
    const rule = rules[r];
    if (!rule || rule.type === 5) continue; // Skip CSSFontFaceRule (@font-face)
    // CSSStyleRule (type === 1)
    if ("selectorText" in rule && "style" in rule) {
      const styleRule = rule as CSSStyleRule;
      const overrides: string[] = [];
      for (let i = 0; i < styleRule.style.length; i += 1) {
        const prop = styleRule.style.item(i);
        if (!prop) continue;
        const val = styleRule.style.getPropertyValue(prop);
        if (!VH_UNIT_RE.test(val)) continue;
        const converted = replaceVhUnits(val, foldHeight);
        // Always mark pinned `vh` declarations `!important` so late-injected styles (e.g.
        // Tailwind CDN) or higher-specificity selectors cannot re-expand `100vh` to the tall
        // full-page iframe height and double the card height with blank space.
        overrides.push(`${prop}:${converted} !important;`);
      }
      if (overrides.length > 0 && styleRule.selectorText) {
        out.push(`${styleRule.selectorText}{${overrides.join("")}}`);
      }
      continue;
    }
    // CSSMediaRule / CSSGroupingRule (has cssRules)
    if ("cssRules" in rule) {
      const grouping = rule as CSSGroupingRule;
      const inner: string[] = [];
      collectStylesheetVhOverrides(grouping.cssRules, foldHeight, inner);
      if (inner.length > 0) {
        if ("conditionText" in grouping && grouping.conditionText) {
          const atName = grouping.type === 12 ? "@supports" : "@media";
          out.push(`${atName} ${grouping.conditionText}{${inner.join("")}}`);
        } else {
          out.push(...inner);
        }
      }
    }
  }
}

const CANVAS_SCROLL_REVEAL_CSS = [
  "[data-reveal]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  "[data-aos]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  "[data-scroll]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal-up:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal-item:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".fade-up:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".fade-in:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".scroll-reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".animate-on-scroll:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".stagger-item:not([aria-hidden='true']):not([hidden]):not(.is-hidden){",
  "opacity:1!important;transform:none!important;visibility:visible!important;",
  "}",
].join("");

const UNPREMULTIPLIED_GLSL_OUTPUT_RE =
  /\b(?:gl_FragColor|outColor|fragColor|color)\s*=\s*vec4\(\s*([^,()]+(?:\([^)]*\)[^,()]*)*),\s*(0?\.\d+)\s*\)/gi;

/**
 * Returns true when a WebGL fragment shader writes a non-premultiplied semi-transparent color
 * (e.g. `outColor = vec4(col, 0.55)`) that overflows to solid white under WebGL's default
 * `premultipliedAlpha: true` compositing mode.
 */
export function hasUnpremultipliedWebglShader(source: string): boolean {
  if (!source) return false;
  UNPREMULTIPLIED_GLSL_OUTPUT_RE.lastIndex = 0;
  let match: RegExpExecArray | null = UNPREMULTIPLIED_GLSL_OUTPUT_RE.exec(source);
  while (match !== null) {
    const rgbExpr = (match[1] ?? "").trim();
    const alphaVal = Number.parseFloat(match[2] ?? "");
    if (Number.isFinite(alphaVal) && alphaVal > 0.01 && alphaVal < 0.98 && !/\*/.test(rgbExpr)) {
      return true;
    }
    match = UNPREMULTIPLIED_GLSL_OUTPUT_RE.exec(source);
  }
  return false;
}

function isCanvasOverexposedPremultipliedWebgl(doc: Document, canvas: HTMLCanvasElement): boolean {
  try {
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return false;
    const attrs = gl.getContextAttributes();
    if (!attrs?.alpha || !attrs.premultipliedAlpha) return false;

    const currentProg = gl.getParameter(gl.CURRENT_PROGRAM);
    if (currentProg) {
      const shaders = gl.getAttachedShaders(currentProg) ?? [];
      for (const shader of shaders) {
        const src = gl.getShaderSource(shader);
        if (src && hasUnpremultipliedWebglShader(src)) return true;
      }
    }
    // Fallback: inspect inline scripts if the program is unbound between animation frames.
    for (const script of Array.from(doc.scripts ?? [])) {
      if (script.src) continue;
      const text = script.textContent ?? "";
      if (
        /getContext\(\s*['"]webgl2?['"]/i.test(text) &&
        !/premultipliedAlpha\s*:\s*false/i.test(text) &&
        hasUnpremultipliedWebglShader(text)
      ) {
        return true;
      }
    }
  } catch {
    // Ignore unsupported WebGL inspection environments (e.g. jsdom).
  }
  return false;
}

/**
 * Stabilizes a live scaled canvas preview iframe so it renders identically to a static thumbnail:
 * - hides scrollbars (`scrollbar-width: none` / `::-webkit-scrollbar`)
 * - reveals scroll-triggered blocks (`[data-reveal]`, `.reveal`, `.fade-up`, etc.)
 * - pins Tailwind `.h-screen` / `.min-h-screen` / `*vh` rules and inline `vh` declarations to
 *   the desktop/tablet/mobile fold height instead of expanding to the tall full-page iframe height
 * - promotes full-viewport `position: fixed` background layers (`z-index <= 0`) to span the full
 *   page height so tall canvas cards never exhibit a horizontal cut seam at the 900px fold line
 * - neutralizes legacy WebGL canvases whose unpremultiplied alpha blows out to solid white
 * Never mutates original stylesheets or inline `style` attributes; all overrides live inside a
 * single `<style data-loom-canvas-stabilizer>` tag and transient `data-loom-*` markers that
 * `serializeDocumentHtml` strips automatically on save.
 */
export function stabilizeLiveCanvasIframeDocument(doc: Document, foldHeight: number): void {
  const safeFold = Math.max(320, Math.round(foldHeight));
  const chunks: string[] = [
    "::-webkit-scrollbar{display:none!important}html,body{scrollbar-width:none!important;text-rendering:optimizeSpeed!important}p,li{text-wrap:auto!important}*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}",
    CANVAS_SCROLL_REVEAL_CSS,
    buildScreenHeightOverrideCss(safeFold),
  ];

  const styleSheets = doc.styleSheets;
  if (styleSheets) {
    for (let s = 0; s < styleSheets.length; s += 1) {
      const sheet = styleSheets[s];
      if (!sheet) continue;
      const owner = sheet.ownerNode;
      if (owner instanceof Element && owner.hasAttribute(CANVAS_STABILIZER_STYLE_ATTR)) continue;
      try {
        const rules = sheet.cssRules;
        const ruleCount = rules?.length ?? 0;
        if (ruleCount === 0) continue;
        const cached = stylesheetVhCache.get(sheet);
        if (cached && cached.foldHeight === safeFold && cached.ruleCount === ruleCount) {
          if (cached.overrides.length > 0) chunks.push(...cached.overrides);
          continue;
        }
        const overrides: string[] = [];
        collectStylesheetVhOverrides(rules, safeFold, overrides);
        stylesheetVhCache.set(sheet, { foldHeight: safeFold, ruleCount, overrides });
        if (overrides.length > 0) chunks.push(...overrides);
      } catch {
        /* Ignore cross-origin stylesheet restrictions. */
      }
    }
  }

  for (const prev of Array.from(doc.querySelectorAll("[data-loom-vh-id]"))) {
    const rawStyle = prev.getAttribute("style") || "";
    if (!VH_UNIT_RE.test(rawStyle)) {
      prev.removeAttribute("data-loom-vh-id");
    }
  }

  let vhIdx = 0;
  for (const el of Array.from(doc.querySelectorAll('[style*="vh" i]'))) {
    const rawStyle = el.getAttribute("style") || "";
    if (!VH_UNIT_RE.test(rawStyle)) continue;
    const decls = splitCssDeclarations(rawStyle);
    const overrides: string[] = [];
    for (const { prop, value } of decls) {
      if (!VH_UNIT_RE.test(value)) continue;
      const cleanVal = value.replace(/\s*!important\s*$/i, "").trim();
      overrides.push(`${prop}:${replaceVhUnits(cleanVal, safeFold)} !important;`);
    }
    if (overrides.length > 0) {
      vhIdx += 1;
      const token = `v${vhIdx}`;
      el.setAttribute("data-loom-vh-id", token);
      chunks.push(`[data-loom-vh-id="${token}"]{${overrides.join("")}}`);
    }
  }

  const win = doc.defaultView;
  const nextBackdrops = new Set<Element>();
  const nextStickyTracks = new Set<Element>();
  const nextOverexposedWebgl = new Set<Element>();
  if (win && doc.body) {
    const vw = win.innerWidth || WEB_VIEWPORT.designWidth;
    for (const el of Array.from(doc.body.querySelectorAll("*"))) {
      if (
        el.tagName === "CANVAS" &&
        (el.getAttribute("data-loom-webgl-overexposed") === "1" ||
          isCanvasOverexposedPremultipliedWebgl(doc, el as HTMLCanvasElement))
      ) {
        nextOverexposedWebgl.add(el);
        continue;
      }
      if (el.getAttribute("data-loom-canvas-backdrop") === "1") {
        nextBackdrops.add(el);
        continue;
      }
      if (el.getAttribute("data-loom-canvas-sticky-track") === "1") {
        nextStickyTracks.add(el);
        continue;
      }
      try {
        const cs = win.getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const opacity = Number.parseFloat(cs.opacity || "1");
        if (!Number.isFinite(opacity) || opacity <= 0.01) continue;
        const rect = el.getBoundingClientRect();

        if (cs.position === "fixed") {
          const z = Number.parseInt(cs.zIndex || "0", 10);
          if (
            Number.isFinite(z) &&
            z <= 0 &&
            rect.width >= vw * 0.9 &&
            (rect.height >= safeFold * 0.85 || rect.height >= (win.innerHeight || safeFold) * 0.85)
          ) {
            nextBackdrops.add(el);
          }
          continue;
        }

        // Collapse scroll-driven sticky spacer tracks (e.g. a 300vh outer wrapper whose only
        // visible content is a 100vh `position: sticky` stage) in static canvas preview so
        // un-scrolled full-page cards do not display 2x blank whitespace underneath.
        if (rect.height >= safeFold * 1.55 && el.children.length > 0) {
          let hasStickyChild = false;
          let visibleChildrenHeight = 0;
          let hasDeepAbsoluteChild = false;
          for (const child of Array.from(el.children)) {
            const childCs = win.getComputedStyle(child);
            if (childCs.display === "none" || childCs.visibility === "hidden") continue;
            const childRect = child.getBoundingClientRect();
            if (childCs.position === "sticky") {
              hasStickyChild = true;
              visibleChildrenHeight += Math.max(0, childRect.height);
            } else if (childCs.position === "absolute") {
              const relBottom = childRect.bottom - rect.top;
              if (relBottom > safeFold * 1.25) hasDeepAbsoluteChild = true;
            } else if (childCs.position !== "fixed") {
              visibleChildrenHeight += Math.max(0, childRect.height);
            }
          }
          if (
            hasStickyChild &&
            !hasDeepAbsoluteChild &&
            visibleChildrenHeight > 0 &&
            rect.height >= visibleChildrenHeight * 1.45
          ) {
            nextStickyTracks.add(el);
          }
        }
      } catch {
        // Ignore elements without computed layout.
      }
    }
  }
  for (const prev of Array.from(doc.querySelectorAll("[data-loom-canvas-backdrop]"))) {
    if (!nextBackdrops.has(prev)) prev.removeAttribute("data-loom-canvas-backdrop");
  }
  for (const el of nextBackdrops) {
    if (el.getAttribute("data-loom-canvas-backdrop") !== "1") {
      el.setAttribute("data-loom-canvas-backdrop", "1");
    }
  }
  for (const prev of Array.from(doc.querySelectorAll("[data-loom-canvas-sticky-track]"))) {
    if (!nextStickyTracks.has(prev)) prev.removeAttribute("data-loom-canvas-sticky-track");
  }
  for (const el of nextStickyTracks) {
    if (el.getAttribute("data-loom-canvas-sticky-track") !== "1") {
      el.setAttribute("data-loom-canvas-sticky-track", "1");
    }
  }
  for (const prev of Array.from(doc.querySelectorAll("[data-loom-webgl-overexposed]"))) {
    if (!nextOverexposedWebgl.has(prev)) prev.removeAttribute("data-loom-webgl-overexposed");
  }
  for (const el of nextOverexposedWebgl) {
    if (el.getAttribute("data-loom-webgl-overexposed") !== "1") {
      el.setAttribute("data-loom-webgl-overexposed", "1");
    }
  }
  chunks.push(
    "[data-loom-canvas-backdrop='1']{position:absolute!important;top:0!important;left:0!important;right:0!important;bottom:0!important;width:100%!important;height:100%!important;}",
    "[data-loom-canvas-sticky-track='1']{height:auto!important;min-height:0!important;}",
    "[data-loom-webgl-overexposed='1']{opacity:0!important;}",
  );

  const nextCss = chunks.join("\n");
  const container = doc.head || doc.documentElement;
  if (!container) return;
  let styleEl = doc.querySelector<HTMLStyleElement>(`style[${CANVAS_STABILIZER_STYLE_ATTR}]`);
  if (!styleEl) {
    styleEl = doc.createElement("style");
    styleEl.setAttribute(CANVAS_STABILIZER_STYLE_ATTR, "true");
    container.appendChild(styleEl);
  } else if (container.lastElementChild !== styleEl) {
    // Keep the stabilizer last in `<head>` so late-injected styles (e.g. Tailwind CDN) never win.
    container.appendChild(styleEl);
  }
  if (styleEl.textContent !== nextCss) {
    styleEl.textContent = nextCss;
  }
}

function defaultWebViewportHeight(viewportWidth: number): number {
  if (viewportWidth <= 420) return 844;
  if (viewportWidth <= 900) return 1024;
  return WEB_VIEWPORT.designHeight;
}

function computePreviewFit(
  canvas: { width: number; height: number } | null,
  design: { designWidth: number; designHeight: number },
) {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
  const scale = Math.min(canvas.width / design.designWidth, canvas.height / design.designHeight);
  return {
    left: Math.max(0, (canvas.width - design.designWidth * scale) / 2),
    top: Math.max(0, (canvas.height - design.designHeight * scale) / 2),
    scale,
  };
}

function handlePortalOverlayWheel(event: React.WheelEvent<HTMLDivElement>) {
  event.stopPropagation();
}

function useToggleOnAnchorClick(
  anchorRef: React.RefObject<HTMLSpanElement | null>,
  open: boolean,
  onOpenChange: (next: boolean) => void,
) {
  const openRef = React.useRef(open);
  openRef.current = open;
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useEffect(() => {
    const node = anchorRef.current;
    if (!node) return;
    const handleClick = (event: MouseEvent) => {
      event.stopPropagation();
      onOpenChangeRef.current(!openRef.current);
    };
    node.addEventListener("click", handleClick);
    return () => node.removeEventListener("click", handleClick);
  }, [anchorRef]);
}

function LoomPopover({
  open,
  onOpenChange,
  trigger,
  children,
  contentClassName,
  ariaLabel,
  wrapDomainMenu = true,
  role = "listbox",
  side = "top",
  align = "start",
  sideOffset = 10,
  portalContainer,
}: CanvasPopoverRenderProps) {
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  useToggleOnAnchorClick(anchorRef, open, onOpenChange);

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: contentRef,
    side,
    align,
    sideOffset,
    margin: 12,
  });

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || contentRef.current?.contains(target)) return;
      // Keep parent popover open while user interacts with child menus or modal dialogs (e.g. resource picker / history menu).
      if (
        target instanceof Element &&
        target.closest('[data-loom-portal-layer="dialog"], [data-loom-portal-layer="menu"]')
      ) {
        return;
      }
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  // Always portal fixed-position popovers to document.body so CSS transforms on the
  // React Flow viewport never rescale them, while useAnchoredFloatingPosition locks
  // their coordinates to the anchor in real time on every pan/zoom/drag frame.
  const portalTarget = typeof document !== "undefined" ? document.body : null;
  const _ignoredPortalContainer = portalContainer;
  void _ignoredPortalContainer;

  const surfaceStyle: React.CSSProperties = wrapDomainMenu
    ? {
        position: "fixed",
        zIndex: 9990,
        width: "auto",
        height: "auto",
        overflow: "visible",
        background: "transparent",
      }
    : {
        position: "fixed",
        zIndex: 9990,
        height: "auto",
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "min(82vh, calc(100vh - 24px))",
        overflowX: "hidden",
        overflowY: "auto",
        scrollbarWidth: "none",
        overscrollBehavior: "contain",
        borderRadius: 14,
        background: "var(--openbot-bg-sheet, var(--bg-panel, #ffffff))",
        border: "1px solid var(--openbot-border-strong, var(--border-default, #e5e5e5))",
        boxShadow: "0 14px 38px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.06)",
      };

  const body = wrapDomainMenu ? (
    <div className={`minimax-image-menu ${contentClassName}`}>{children}</div>
  ) : (
    children
  );
  const content =
    open && portalTarget
      ? createPortal(
          <div
            ref={contentRef}
            data-loom-portal-layer="popover"
            className={`canvas-workbench canvas-workbench-portal ${contentClassName ?? ""}`}
            role={role === "dialog" ? "dialog" : "listbox"}
            aria-label={ariaLabel}
            onWheel={handlePortalOverlayWheel}
            style={surfaceStyle}
          >
            {body}
          </div>,
          portalTarget,
        )
      : null;

  return (
    <span ref={anchorRef} className="loom-popover-anchor">
      {trigger}
      {content}
    </span>
  );
}

function LoomHoverCard({
  trigger,
  children,
  contentClassName,
  ariaLabel,
  side = "top",
  align = "start",
}: CanvasHoverCardRenderProps) {
  const [open, setOpen] = React.useState(false);
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const portalTarget = typeof document !== "undefined" ? document.body : null;

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: cardRef,
    side,
    align,
    sideOffset: 8,
    margin: 12,
  });

  React.useEffect(() => {
    const node = anchorRef.current;
    if (!node) return;
    const enter = () => setOpen(true);
    const leave = () => setOpen(false);
    node.addEventListener("mouseenter", enter);
    node.addEventListener("mouseleave", leave);
    return () => {
      node.removeEventListener("mouseenter", enter);
      node.removeEventListener("mouseleave", leave);
    };
  }, []);

  return (
    <span ref={anchorRef} className="loom-hover-anchor">
      {trigger}
      {open && portalTarget
        ? createPortal(
            <div
              ref={cardRef}
              className={`canvas-workbench ${contentClassName ?? ""}`}
              role="tooltip"
              aria-label={ariaLabel}
              style={{
                position: "fixed",
                zIndex: 9999,
                width: "auto",
                height: "auto",
                padding: 8,
                borderRadius: 12,
                color: "var(--text-primary)",
                background: "var(--openbot-bg-sheet, var(--bg-surface, #fff))",
                border: "1px solid var(--openbot-border-strong, var(--border-default, #e5e5e5))",
                boxShadow: "var(--shadow-lg)",
              }}
            >
              {children}
            </div>,
            portalTarget,
          )
        : null}
    </span>
  );
}

function LoomMenu({
  open,
  onOpenChange,
  trigger,
  items,
  contentClassName,
  ariaLabel,
  label,
  selectedValue,
  onSelectedValueChange,
  side = "top",
  align = "start",
}: CanvasMenuRenderProps) {
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  useToggleOnAnchorClick(anchorRef, open, onOpenChange);

  useAnchoredFloatingPosition({
    open,
    anchorRef,
    floatingRef: menuRef,
    side,
    align,
    sideOffset: 10,
    margin: 12,
    horizontalNudge: align === "start" ? -4 : 0,
  });

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  const portalTarget = typeof document !== "undefined" ? document.body : null;
  return (
    <span ref={anchorRef} className="loom-menu-anchor">
      {trigger}
      {open && portalTarget
        ? createPortal(
            <div
              ref={menuRef}
              data-loom-portal-layer="menu"
              className={`canvas-workbench loom-canvas-menu ${contentClassName ?? ""}`}
              role="menu"
              aria-label={ariaLabel}
              onWheel={handlePortalOverlayWheel}
              style={{
                position: "fixed",
                zIndex: 9995,
                overscrollBehavior: "contain",
              }}
            >
              {label ? <div className="loom-canvas-menu-label">{label}</div> : null}
              {items.map((item) => {
                if (item.kind === "separator") {
                  return <div key={item.id} className="loom-canvas-menu-separator" />;
                }
                const selected = selectedValue !== undefined && item.value === selectedValue;
                const itemClassName = `loom-canvas-menu-item${selected ? " is-selected" : ""}${item.className ? ` ${item.className}` : ""}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    className={itemClassName}
                    onClick={() => {
                      if (item.value !== undefined && onSelectedValueChange) {
                        onSelectedValueChange(item.value);
                      } else {
                        item.onSelect?.();
                      }
                      onOpenChange(false);
                    }}
                  >
                    {item.content}
                    {selected ? (
                      <Check
                        className="loom-canvas-menu-check"
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            portalTarget,
          )
        : null}
    </span>
  );
}

export function LoomDialog({
  open,
  onOpenChange,
  children,
  className,
  ariaLabelledBy,
  ariaLabel,
  backdrop = "dimmed",
}: CanvasDialogRenderProps) {
  React.useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-loom-portal-layer="dialog"
      className="canvas-workbench canvas-workbench-portal"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10010,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={() => onOpenChange(false)}
        style={{
          position: "absolute",
          inset: 0,
          border: 0,
          background: backdrop === "transparent" ? "transparent" : "rgba(0, 0, 0, 0.42)",
          cursor: "default",
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-label={ariaLabel}
        className={className}
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: "90vw",
          maxHeight: "88vh",
          overflow: "auto",
          borderRadius: 16,
          background: "var(--bg-surface, #ffffff)",
          color: "var(--text-primary, #171717)",
          boxShadow: "0 16px 48px rgba(0, 0, 0, 0.22)",
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function LoomTabs({
  value,
  onValueChange,
  items,
  ariaLabel,
  className,
}: CanvasTabsRenderProps) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={className}
      style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
    >
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={item.disabled}
            onClick={() => onValueChange(item.value)}
            style={{
              padding: "5px 12px",
              borderRadius: 999,
              fontSize: 12.5,
              fontWeight: selected ? 600 : 450,
              background: selected ? "#1c1c1e" : "rgba(0, 0, 0, 0.06)",
              color: selected ? "#ffffff" : "inherit",
              cursor: item.disabled ? "default" : "pointer",
              transition: "background 140ms ease, color 140ms ease",
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function clampCanvasDocDimension(value: unknown, min: number, max: number): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

export function measureLiveWebDocumentSize(
  doc: Document | null | undefined,
  requestedWidth: number,
  fallbackHeight: number,
  allowIntrinsicWidth = false,
): { width: number; height: number } {
  const safeReqW = Math.max(320, Math.round(requestedWidth));
  const safeFallbackH = Math.max(
    480,
    Math.min(MAX_WEB_DOC_HEIGHT, Math.ceil(fallbackHeight || 900)),
  );
  if (!doc) return { width: safeReqW, height: safeFallbackH };

  let width = safeReqW;
  if (allowIntrinsicWidth) {
    let detected: number | null = null;
    const vpMeta = doc.querySelector('meta[name="viewport" i]');
    if (vpMeta) {
      const m = VIEWPORT_WIDTH_META_RE.exec(vpMeta.getAttribute("content") || "");
      detected = m ? clampCanvasDocDimension(m[1], 320, MAX_WEB_DOC_WIDTH) : null;
    }
    if (!detected && doc.body) {
      const bodyInline = doc.body.getAttribute("style") || "";
      const bm = INLINE_WIDTH_PX_RE.exec(bodyInline);
      detected = bm ? clampCanvasDocDimension(bm[1], 320, MAX_WEB_DOC_WIDTH) : null;
    }
    if (!detected) {
      const figEl = doc.querySelector(".figma-canvas, .figma-official");
      const figWin = doc.defaultView;
      if (figEl instanceof HTMLElement) {
        const inlineMatch = INLINE_WIDTH_PX_RE.exec(figEl.getAttribute("style") || "");
        detected = inlineMatch
          ? clampCanvasDocDimension(inlineMatch[1], 320, MAX_WEB_DOC_WIDTH)
          : null;
        if (!detected && figWin) {
          detected = clampCanvasDocDimension(
            Number.parseFloat(figWin.getComputedStyle(figEl).width),
            320,
            MAX_WEB_DOC_WIDTH,
          );
        }
      }
      if (!detected && doc.body?.hasAttribute("data-figma-render") && figWin) {
        detected = clampCanvasDocDimension(
          Number.parseFloat(figWin.getComputedStyle(doc.body).width),
          320,
          MAX_WEB_DOC_WIDTH,
        );
      }
    }
    if (!detected && doc.body?.hasAttribute("data-figma-render")) {
      const sw = Math.max(doc.documentElement?.scrollWidth ?? 0, doc.body?.scrollWidth ?? 0);
      if (sw > safeReqW + 2) {
        detected = clampCanvasDocDimension(sw, 320, MAX_WEB_DOC_WIDTH);
      }
    }
    if (detected && detected > 0) {
      width = detected;
    }
  }

  const height = Math.max(
    480,
    measureDocumentContentHeight(doc, safeFallbackH, MAX_WEB_DOC_HEIGHT),
  );
  return { width, height };
}

function resolveCanvasBaseHref(src: string): string {
  if (typeof window === "undefined") return src;
  try {
    return new URL(src, window.location.href).toString();
  } catch {
    return src;
  }
}

const THUMB_RETRY_DELAYS_MS = [1500, 4000, 10_000] as const;

function LoomArtifactPreview({
  src,
  title,
  presentation,
  detail,
  nearby,
  active = false,
  viewportWidth,
  intrinsicSize,
  allowPointerEvents = false,
  onContentSizeChange,
  onContentHeightChange,
  onVisualReady,
  agentId,
  backend,
  serverId,
  locale,
  onFrameReady,
}: {
  src: string;
  title: string;
  presentation: boolean;
  detail: boolean;
  nearby: boolean;
  active?: boolean;
  viewportWidth?: number;
  intrinsicSize?: { readonly width: number; readonly height: number };
  allowPointerEvents?: boolean;
  onContentSizeChange?: (size: { width: number; height: number }) => void;
  onContentHeightChange?: (naturalHeight: number) => void;
  onVisualReady?: () => void;
  agentId: string;
  backend: Pick<LoomCanvasBackend, "saveWorkspaceThumbnail">;
  serverId?: string | undefined;
  locale?: string | null | undefined;
  onFrameReady: (frame: HTMLIFrameElement) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const bodyObserverRef = React.useRef<ResizeObserver | null>(null);
  const lastSyncedWebSizeRef = React.useRef<{ width: number; height: number } | null>(null);
  const lastStabilizedSheetCountRef = React.useRef(-1);
  const heightDebounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReportedThumbRef = React.useRef<string>("");
  const baseSrc = src.split("?")[0] ?? src;
  const relPath = React.useMemo(() => extractLoomAgentRelPath(baseSrc), [baseSrc]);
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  const [iframeRevision, setIframeRevision] = React.useState(0);
  const [thumbRevision, setThumbRevision] = React.useState(0);
  const [savedMtimeMs, setSavedMtimeMs] = React.useState(0);
  const [retryAttempt, setRetryAttempt] = React.useState(0);
  const [presentationDeck, setPresentationDeck] = React.useState<LoomPresentationDeck | null>(null);
  const [presentationSlideIndex, setPresentationSlideIndex] = React.useState(0);
  const [presentationDeckReady, setPresentationDeckReady] = React.useState(false);
  const requestedWebWidth = viewportWidth ?? WEB_VIEWPORT.designWidth;
  const allowIntrinsicWidth = !presentation && requestedWebWidth >= 1280;
  const defaultWebHeight = defaultWebViewportHeight(requestedWebWidth);
  const initialIntrinsicW =
    allowIntrinsicWidth && intrinsicSize?.width && intrinsicSize.width >= 320
      ? Math.min(MAX_WEB_DOC_WIDTH, Math.round(intrinsicSize.width))
      : requestedWebWidth;
  const initialIntrinsicH =
    allowIntrinsicWidth && intrinsicSize?.height && intrinsicSize.height >= 240
      ? Math.min(MAX_WEB_DOC_HEIGHT, Math.max(480, Math.round(intrinsicSize.height)))
      : defaultWebHeight;
  const [webWidth, setWebWidth] = React.useState<number>(() => initialIntrinsicW);
  const [webHeight, setWebHeight] = React.useState<number>(() => initialIntrinsicH);
  // IMPORTANT: Keep thumbnail variant & query width keyed by requestedWebWidth (e.g. canvas-1440)
  // so discovering a wide artboard width (e.g. 1728px) from the loaded image never triggers a cache miss.
  const thumbVariant = presentation ? "presentation" : `canvas-${requestedWebWidth}`;
  const srcQueryKey = src.includes("?") ? src.slice(src.indexOf("?") + 1) : "";
  const thumbIdentityKey = `canvas:v4:${agentId}:${baseSrc}:${thumbVariant}`;
  const thumbCacheKey = `${thumbIdentityKey}:${srcQueryKey}:r${thumbRevision}:m${Math.floor(savedMtimeMs)}`;
  const [requestedThumbSrc, setRequestedThumbSrc] = React.useState<string | null>(
    () => getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null,
  );
  const [displayedThumbSrc, setDisplayedThumbSrc] = React.useState<string | null>(
    () => getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null,
  );
  const displayedThumbSrcRef = React.useRef<string | null>(displayedThumbSrc);
  displayedThumbSrcRef.current = displayedThumbSrc;
  const [thumbLoaded, setThumbLoaded] = React.useState(false);
  const [thumbFailed, setThumbFailed] = React.useState(false);
  const [thumbCapturing, setThumbCapturing] = React.useState(false);
  const [frameLoaded, setFrameLoaded] = React.useState(false);
  const [hideFrameBehindThumb, setHideFrameBehindThumb] = React.useState(false);
  const [settledActive, setSettledActive] = React.useState(Boolean(active || allowPointerEvents));
  const readyRef = React.useRef(onFrameReady);
  readyRef.current = onFrameReady;
  const visualReadyRef = React.useRef(onVisualReady);
  visualReadyRef.current = onVisualReady;
  const lastVisualReadyKeyRef = React.useRef<string>("");
  const iframeLoadSeqRef = React.useRef(0);
  const liveMeasuredRef = React.useRef(false);
  const heightRef = React.useRef(onContentHeightChange);
  heightRef.current = onContentHeightChange;
  const sizeCbRef = React.useRef(onContentSizeChange);
  sizeCbRef.current = onContentSizeChange;
  const webWidthRef = React.useRef(webWidth);
  webWidthRef.current = webWidth;
  const intrinsicWidthRef = React.useRef<number | null>(
    allowIntrinsicWidth && intrinsicSize?.width ? Math.round(intrinsicSize.width) : null,
  );
  intrinsicWidthRef.current =
    allowIntrinsicWidth && intrinsicSize?.width && intrinsicSize.width >= 320
      ? Math.min(MAX_WEB_DOC_WIDTH, Math.round(intrinsicSize.width))
      : null;
  const deckDimensions = React.useMemo(() => {
    if (!presentation) return null;
    if (!presentationDeck?.aspectRatio) return DECK_VIEWPORT;
    const ratio = getPresentationAspectRatio(presentationDeck.aspectRatio);
    return { designWidth: ratio.width, designHeight: ratio.height };
  }, [presentation, presentationDeck?.aspectRatio]);
  const design = presentation
    ? (deckDimensions ?? DECK_VIEWPORT)
    : { designWidth: webWidth, designHeight: webHeight };

  const clearRetryTimer = React.useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const scheduleThumbRetry = React.useCallback(
    (attempt: number, resetInitialFailed: boolean) => {
      if (attempt >= THUMB_RETRY_DELAYS_MS.length) return;
      clearRetryTimer();
      const delay = THUMB_RETRY_DELAYS_MS[attempt]!;
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (resetInitialFailed) {
          setThumbFailed(false);
        }
        setRetryAttempt(attempt + 1);
      }, delay);
    },
    [clearRetryTimer],
  );

  const intrinsicWVal = intrinsicSize?.width;
  const intrinsicHVal = intrinsicSize?.height;
  React.useEffect(() => {
    if (!presentation) {
      const nextW =
        allowIntrinsicWidth && intrinsicWVal && intrinsicWVal >= 320
          ? Math.min(MAX_WEB_DOC_WIDTH, Math.round(intrinsicWVal))
          : requestedWebWidth;
      const nextH =
        allowIntrinsicWidth && intrinsicHVal && intrinsicHVal >= 240
          ? Math.min(MAX_WEB_DOC_HEIGHT, Math.max(480, Math.round(intrinsicHVal)))
          : defaultWebHeight;
      setWebWidth(nextW);
      setWebHeight(nextH);
      lastReportedThumbRef.current = "";
      liveMeasuredRef.current = false;
    }
  }, [
    presentation,
    requestedWebWidth,
    allowIntrinsicWidth,
    intrinsicWVal,
    intrinsicHVal,
    defaultWebHeight,
    baseSrc,
  ]);

  React.useEffect(
    () => () => {
      bodyObserverRef.current?.disconnect();
      bodyObserverRef.current = null;
      if (heightDebounceRef.current) clearTimeout(heightDebounceRef.current);
      clearRetryTimer();
    },
    [clearRetryTimer],
  );

  React.useEffect(() => {
    const handleSaved = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const raw = event.detail;
      if (!raw || typeof raw !== "object") return;
      const evAgentId = Object.getOwnPropertyDescriptor(raw, "agentId")?.value;
      const evPath = Object.getOwnPropertyDescriptor(raw, "path")?.value;
      if (typeof evAgentId !== "string" || typeof evPath !== "string") return;
      const expectedBase = buildLoomFileUrl(evAgentId, evPath, serverId);
      if (expectedBase !== baseSrc) return;
      const evMtime = Object.getOwnPropertyDescriptor(raw, "mtimeMs")?.value;
      const evReload = Object.getOwnPropertyDescriptor(raw, "reloadIframe")?.value;
      setThumbRevision((prev) => prev + 1);
      if (typeof evMtime === "number" && Number.isFinite(evMtime) && evMtime > 0) {
        setSavedMtimeMs(evMtime);
      }
      if (evReload !== false) {
        setIframeRevision((prev) => prev + 1);
      }
    };
    window.addEventListener(DESIGNPOD_WEB_SAVED_EVENT, handleSaved);
    window.addEventListener(DESIGNPOD_PRESENTATION_SAVED_EVENT, handleSaved);
    return () => {
      window.removeEventListener(DESIGNPOD_WEB_SAVED_EVENT, handleSaved);
      window.removeEventListener(DESIGNPOD_PRESENTATION_SAVED_EVENT, handleSaved);
    };
  }, [serverId, baseSrc]);

  React.useLayoutEffect(() => {
    const target = containerRef.current;
    if (!target) return;
    const measure = (width: number, height: number) => {
      const nextW = Math.round(width);
      const nextH = Math.round(height);
      if (nextW <= 0 || nextH <= 0) return;
      setSize((prev) =>
        prev && Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1
          ? prev
          : { width: nextW, height: nextH },
      );
    };
    measure(target.clientWidth, target.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries.find((item) => item.target === target);
      if (entry) measure(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const syncWebSize = React.useCallback(
    (target: HTMLIFrameElement | null, options?: { restabilize?: boolean }) => {
      if (presentation || !target || !target.isConnected) return;
      try {
        const doc = target.contentDocument;
        if (!doc) return;
        if (options?.restabilize) {
          stabilizeLiveCanvasIframeDocument(doc, defaultWebHeight);
          lastStabilizedSheetCountRef.current = doc.styleSheets?.length ?? 0;
        }
        let measured = measureLiveWebDocumentSize(
          doc,
          requestedWebWidth,
          defaultWebHeight,
          allowIntrinsicWidth,
        );
        // Preserve already-detected wide artboard width (e.g. from static thumbnail or intrinsicSize)
        // when the document itself relies on CSS layout rather than explicit body width attributes.
        const currentKnownW = allowIntrinsicWidth
          ? Math.max(webWidthRef.current, intrinsicWidthRef.current ?? 0)
          : requestedWebWidth;
        if (measured.width === requestedWebWidth && currentKnownW > requestedWebWidth + 16) {
          measured = { width: currentKnownW, height: measured.height };
        }
        if (measured.width !== target.clientWidth && measured.width > 0) {
          target.style.width = `${measured.width}px`;
          measured = {
            width: measured.width,
            height: measureLiveWebDocumentSize(doc, measured.width, defaultWebHeight, false).height,
          };
        }
        const prevSynced = lastSyncedWebSizeRef.current;
        const sizeChanged =
          !prevSynced ||
          prevSynced.width !== measured.width ||
          Math.abs(prevSynced.height - measured.height) > 4;
        if (!sizeChanged) return;
        lastSyncedWebSizeRef.current = measured;
        target.style.width = `${measured.width}px`;
        target.style.height = `${measured.height}px`;
        const cw = containerRef.current?.clientWidth ?? 0;
        if (cw > 0 && measured.width > 0) {
          target.style.transform = `translate3d(0px, 0px, 0) scale(${cw / measured.width})`;
        }
        setWebWidth((prev) => (prev === measured.width ? prev : measured.width));
        setWebHeight((prev) => (Math.abs(prev - measured.height) <= 4 ? prev : measured.height));
        liveMeasuredRef.current = true;
        if (sizeCbRef.current) {
          sizeCbRef.current({ width: measured.width, height: measured.height });
        } else {
          heightRef.current?.(measured.height);
        }
      } catch {
        /* cross-origin fallback */
      }
    },
    [presentation, requestedWebWidth, defaultWebHeight, allowIntrinsicWidth],
  );

  const scheduleSyncWebSize = React.useCallback(
    (target: HTMLIFrameElement | null) => {
      if (heightDebounceRef.current) clearTimeout(heightDebounceRef.current);
      // Only re-run `restabilize` when stylesheet count changes (e.g. Tailwind CDN or late webfont
      // CSS arriving); ordinary layout ticks re-measure height without walking every DOM node.
      heightDebounceRef.current = setTimeout(() => {
        let restabilize = false;
        try {
          const sheetCount = target?.contentDocument?.styleSheets?.length ?? 0;
          restabilize = sheetCount !== lastStabilizedSheetCountRef.current;
        } catch {
          restabilize = false;
        }
        syncWebSize(target, { restabilize });
      }, 250);
    },
    [syncWebSize],
  );

  const reportStaticThumbDimensions = React.useCallback(
    (el: HTMLImageElement, srcForDedupe: string) => {
      if (presentation || el.naturalWidth <= 0 || el.naturalHeight <= 0) return;
      if (liveMeasuredRef.current) return;
      const sig = `${srcForDedupe}:${el.naturalWidth}x${el.naturalHeight}`;
      if (lastReportedThumbRef.current === sig) return;
      lastReportedThumbRef.current = sig;
      const docW =
        !hasDesktopThumbnailBridge() && allowIntrinsicWidth && el.naturalWidth >= 320
          ? Math.min(MAX_WEB_DOC_WIDTH, Math.round(el.naturalWidth))
          : allowIntrinsicWidth && intrinsicWidthRef.current
            ? intrinsicWidthRef.current
            : requestedWebWidth;
      const docH = Math.min(
        MAX_WEB_DOC_HEIGHT,
        Math.round((el.naturalHeight / el.naturalWidth) * docW),
      );
      setWebWidth(docW);
      if (docH >= 400) {
        setWebHeight(docH);
        if (sizeCbRef.current) {
          sizeCbRef.current({ width: docW, height: docH });
        } else {
          heightRef.current?.(docH);
        }
      }
    },
    [presentation, allowIntrinsicWidth, requestedWebWidth],
  );

  const fit = React.useMemo(() => {
    if (!size || size.width <= 0 || size.height <= 0) return null;
    if (presentation) return computePreviewFit(size, design);
    // Webpages fill card width top-aligned so tall pages read naturally without letterboxing.
    const scale = size.width / Math.max(1, design.designWidth);
    return { scale, left: 0, top: 0 };
  }, [size, design, presentation]);
  const resolvedSrc =
    iframeRevision > 0 ? `${src}${src.includes("?") ? "&" : "?"}rev=${iframeRevision}` : src;
  const resolvedSrcRef = React.useRef(resolvedSrc);
  resolvedSrcRef.current = resolvedSrc;
  const notifyVisualReadyOnce = React.useCallback((readyKey: string) => {
    if (!readyKey || lastVisualReadyKeyRef.current === readyKey) return;
    lastVisualReadyKeyRef.current = readyKey;
    visualReadyRef.current?.();
  }, []);

  // Reset visible thumbnail only when the file identity or viewport preset changes;
  // content revisions keep the previous screenshot visible while preloading the new one.
  const prevIdentityRef = React.useRef(thumbIdentityKey);
  React.useEffect(() => {
    if (prevIdentityRef.current === thumbIdentityKey) return;
    prevIdentityRef.current = thumbIdentityKey;
    clearRetryTimer();
    const initialCached = getCachedStaticHtmlThumbnail(thumbCacheKey) ?? null;
    setDisplayedThumbSrc(initialCached);
    setRequestedThumbSrc(initialCached);
    setThumbLoaded(false);
    setThumbFailed(false);
    setRetryAttempt(0);
  }, [thumbIdentityKey, thumbCacheKey, clearRetryTimer]);

  React.useEffect(() => {
    clearRetryTimer();
    setRetryAttempt(0);
    setThumbFailed(false);
  }, [thumbCacheKey, clearRetryTimer]);

  // If a card re-enters viewport after retries were exhausted, allow a fresh recovery cycle.
  const prevNearbyRef = React.useRef(nearby);
  React.useEffect(() => {
    const wasNearby = prevNearbyRef.current;
    prevNearbyRef.current = nearby;
    if (!wasNearby && nearby && thumbFailed) {
      clearRetryTimer();
      setThumbFailed(false);
      setRetryAttempt(0);
    }
  }, [nearby, thumbFailed, clearRetryTimer]);

  React.useEffect(() => {
    if (!nearby) return;
    if (!relPath) {
      setRequestedThumbSrc(null);
      return;
    }
    let cancelled = false;
    const renderMode = presentation ? "presentation" : "canvas";
    const retrySuffix = retryAttempt > 0 ? `&try=${retryAttempt}` : "";
    const mtimeSuffix = savedMtimeMs > 0 ? `&m=${Math.floor(savedMtimeMs)}` : "";
    const renderUrl = scopeLoomHttpUrl(
      `/api/loom/agents/${encodeURIComponent(agentId)}/thumbnails/render?path=${encodeURIComponent(relPath)}&mode=${renderMode}&w=${requestedWebWidth}&v=4&rev=${thumbRevision}${mtimeSuffix}${srcQueryKey ? `&q=${encodeURIComponent(srcQueryKey)}` : ""}${retrySuffix}`,
    );

    if (hasDesktopThumbnailBridge()) {
      const attemptCacheKey =
        retryAttempt > 0 ? `${thumbCacheKey}:try${retryAttempt}` : thumbCacheKey;
      const cached = getCachedStaticHtmlThumbnail(attemptCacheKey);
      if (typeof cached === "string" && cached) {
        setRequestedThumbSrc(cached);
        return;
      }
      const controller = new AbortController();
      setThumbCapturing(true);
      void (async () => {
        try {
          const check = await fetch(`${renderUrl}&cacheOnly=1`, {
            method: "GET",
            credentials: "include",
            signal: controller.signal,
          });
          if (!cancelled && check.ok) {
            setCachedStaticHtmlThumbnail(attemptCacheKey, renderUrl);
            setRequestedThumbSrc(renderUrl);
            setThumbCapturing(false);
            return;
          }
        } catch {
          // Proceed to live desktop offscreen capture.
        }
        if (cancelled) return;
        let singleSlideHtmlForCapture: string | undefined;
        let captureW = presentation ? DECK_VIEWPORT.designWidth : requestedWebWidth;
        if (presentation) {
          try {
            const rawRes = await fetch(resolvedSrc, {
              method: "GET",
              credentials: "include",
              cache: "no-store",
              signal: controller.signal,
            });
            if (rawRes.ok) {
              const rawHtml = await rawRes.text();
              if (!cancelled && rawHtml.trim()) {
                const parsed = parsePresentationDeck(rawHtml, title, locale);
                const firstSlide = parsed.slides[0];
                if (firstSlide) {
                  captureW = getPresentationAspectRatio(parsed.aspectRatio).width;
                  singleSlideHtmlForCapture = buildSingleSlideDocument(parsed, firstSlide, {
                    mode: "edit",
                    baseHref: resolveCanvasBaseHref(baseSrc),
                  });
                }
              }
            }
          } catch {
            // Fall back to URL capture if inline compilation fails.
          }
        }
        if (cancelled) return;
        const captured = await requestStaticHtmlThumbnail({
          cacheKey: attemptCacheKey,
          sourceUrl: resolvedSrc,
          ...(singleSlideHtmlForCapture
            ? {
                html: singleSlideHtmlForCapture,
                baseUrl: resolveCanvasBaseHref(baseSrc),
              }
            : {}),
          isPresentation: presentation,
          fullPage: !presentation,
          viewportWidth: captureW,
          outputWidth: presentation ? 800 : Math.min(1920, Math.max(1080, captureW)),
          maxHeight: MAX_WEB_DOC_HEIGHT,
          priority: "high",
          signal: controller.signal,
          onPersist: backend.saveWorkspaceThumbnail
            ? (dataUrl) =>
                backend.saveWorkspaceThumbnail!({
                  agentId,
                  path: relPath,
                  mtimeMs: savedMtimeMs,
                  dataUrl,
                  variant: thumbVariant,
                })
            : undefined,
        });
        if (!cancelled) {
          setThumbCapturing(false);
          if (captured) {
            setRequestedThumbSrc(captured);
          } else {
            // Fall back to server Playwright full-page renderer instead of leaving card blank.
            setCachedStaticHtmlThumbnail(attemptCacheKey, renderUrl);
            setRequestedThumbSrc(renderUrl);
          }
        }
      })();
      return () => {
        cancelled = true;
        setThumbCapturing(false);
        controller.abort();
      };
    }
    setCachedStaticHtmlThumbnail(thumbCacheKey, renderUrl);
    setRequestedThumbSrc(renderUrl);
    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    backend,
    baseSrc,
    locale,
    requestedWebWidth,
    nearby,
    presentation,
    relPath,
    resolvedSrc,
    retryAttempt,
    savedMtimeMs,
    scheduleThumbRetry,
    srcQueryKey,
    thumbCacheKey,
    thumbRevision,
    thumbVariant,
    title,
  ]);

  const activePrimarySrc = displayedThumbSrc ?? (!thumbFailed ? requestedThumbSrc : null);
  const showStaticThumb = Boolean(activePrimarySrc);
  const hasLoadedStaticThumb = Boolean(displayedThumbSrc || (showStaticThumb && thumbLoaded));
  const preloadThumbSrc =
    displayedThumbSrc && requestedThumbSrc && requestedThumbSrc !== displayedThumbSrc
      ? requestedThumbSrc
      : null;
  const hasLoadedStaticThumbRef = React.useRef(hasLoadedStaticThumb);
  hasLoadedStaticThumbRef.current = hasLoadedStaticThumb;

  // Keep canvas pan/zoom at 120fps: unselected webpage cards stay on crisp static screenshots
  // (0 live iframes). Only wake a single live iframe when this card is actively selected/focused
  // (after a brief settle delay so quick drags don't spawn an iframe) or explicitly interactive,
  // or as a fallback when static thumbnail capture is unavailable.
  React.useEffect(() => {
    if (allowPointerEvents) {
      setSettledActive(true);
      return;
    }
    if (!active) {
      setSettledActive(false);
      return;
    }
    const delayMs = showStaticThumb ? 160 : 0;
    if (delayMs === 0) {
      setSettledActive(true);
      return;
    }
    const timer = setTimeout(() => setSettledActive(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, allowPointerEvents, showStaticThumb]);

  const live =
    allowPointerEvents ||
    (nearby && settledActive) ||
    (nearby && detail && (!relPath || thumbFailed));

  // Unify active canvas presentation previews onto the exact same single-slide compiler
  // (`parsePresentationDeck` + `buildSingleSlideDocument`) used by PresentationDetailWorkspace.
  React.useEffect(() => {
    if (!presentation || !live) return;
    let cancelled = false;
    const controller = new AbortController();
    setPresentationDeckReady(false);
    void (async () => {
      try {
        const res = await fetch(resolvedSrc, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          if (!cancelled) {
            setPresentationDeck(null);
            setPresentationDeckReady(true);
          }
          return;
        }
        const rawHtml = await res.text();
        if (cancelled) return;
        if (rawHtml.trim()) {
          const parsed = parsePresentationDeck(rawHtml, title, locale);
          if (parsed.slides.length > 0) {
            setPresentationDeck(parsed);
            setPresentationSlideIndex((prev) =>
              Math.max(0, Math.min(parsed.slides.length - 1, prev)),
            );
            setPresentationDeckReady(true);
            return;
          }
        }
        setPresentationDeck(null);
        setPresentationDeckReady(true);
      } catch {
        if (!cancelled) {
          setPresentationDeck(null);
          setPresentationDeckReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [presentation, live, resolvedSrc, title, locale, thumbRevision, savedMtimeMs]);

  const activePresentationSlideDoc = React.useMemo(() => {
    if (!presentation || !presentationDeck?.slides.length) return null;
    const clampedIdx = Math.max(
      0,
      Math.min(presentationDeck.slides.length - 1, presentationSlideIndex),
    );
    const slide = presentationDeck.slides[clampedIdx];
    if (!slide) return null;
    return buildSingleSlideDocument(presentationDeck, slide, {
      mode: "edit",
      baseHref: resolveCanvasBaseHref(baseSrc),
    });
  }, [presentation, presentationDeck, presentationSlideIndex, baseSrc]);

  const presentationKeyListenerCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(
    () => () => {
      presentationKeyListenerCleanupRef.current?.();
      presentationKeyListenerCleanupRef.current = null;
    },
    [],
  );

  React.useEffect(() => {
    lastSyncedWebSizeRef.current = null;
    lastStabilizedSheetCountRef.current = -1;
    iframeLoadSeqRef.current += 1;
    if (live) {
      setFrameLoaded(false);
      // Only mask the waking iframe behind the static screenshot if that screenshot has
      // ACTUALLY finished decoding. If the server thumbnail is still rendering (brand-new
      // artifact), reveal the iframe immediately so it paints progressively with zero white screen.
      setHideFrameBehindThumb(hasLoadedStaticThumbRef.current);
      return;
    }
    setFrameLoaded(false);
    setHideFrameBehindThumb(false);
    bodyObserverRef.current?.disconnect();
    bodyObserverRef.current = null;
    if (heightDebounceRef.current) {
      clearTimeout(heightDebounceRef.current);
      heightDebounceRef.current = null;
    }
  }, [live, resolvedSrc]);

  const iframeOpaque = Boolean(fit && (frameLoaded || !hideFrameBehindThumb));
  const hideStaticUnderLiveFrame = live && frameLoaded;

  const [documentHidden, setDocumentHidden] = React.useState(
    () => typeof document !== "undefined" && document.hidden,
  );
  React.useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => setDocumentHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // Freeze rAF loops and `<video>` inside any mounted fallback/background iframe via `dp:lifecycle`
  // while keeping active/interactive cards at full 60fps.
  const shouldSuspendLiveIframe = !live || documentHidden || (!active && !allowPointerEvents);
  React.useEffect(() => {
    if (!live || !frameLoaded) return;
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: shouldSuspendLiveIframe ? "dp:suspend" : "dp:resume" }, "*");
    } catch {
      /* ignore cross-origin or detached iframe */
    }
  }, [live, frameLoaded, shouldSuspendLiveIframe]);

  React.useEffect(
    () => () => {
      const win = frameRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage({ type: "dp:suspend" }, "*");
      } catch {
        /* ignore detached iframe */
      }
    },
    [],
  );

  return (
    <div
      ref={containerRef}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: "#ffffff",
        contain: "layout paint",
      }}
    >
      {!live && !hasLoadedStaticThumb && !thumbFailed && (requestedThumbSrc || thumbCapturing) ? (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background: "linear-gradient(135deg, #f8fafc 0%, #f1f5f9 50%, #f8fafc 100%)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: 24,
            pointerEvents: "none",
          }}
        >
          <div style={{ width: "42%", height: 14, borderRadius: 7, background: "#e2e8f0" }} />
          <div style={{ width: "100%", height: "38%", borderRadius: 12, background: "#e8edf3" }} />
          <div style={{ width: "78%", height: 10, borderRadius: 5, background: "#e2e8f0" }} />
          <div style={{ width: "60%", height: 10, borderRadius: 5, background: "#eaf0f6" }} />
        </div>
      ) : null}
      {showStaticThumb ? (
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0) {
              if (!thumbLoaded || !displayedThumbSrc) {
                setThumbLoaded(true);
                if (activePrimarySrc) setDisplayedThumbSrc(activePrimarySrc);
              }
              if (activePrimarySrc) {
                reportStaticThumbDimensions(el, activePrimarySrc);
                notifyVisualReadyOnce(`img:${activePrimarySrc}`);
              }
            }
          }}
          src={activePrimarySrc!}
          alt={title}
          draggable={false}
          decoding="async"
          style={
            presentation
              ? {
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  objectPosition: "center",
                  display: "block",
                  pointerEvents: "none",
                  opacity: hasLoadedStaticThumb && !hideStaticUnderLiveFrame ? 1 : 0,
                  visibility: hideStaticUnderLiveFrame ? "hidden" : "visible",
                }
              : {
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "auto",
                  display: "block",
                  pointerEvents: "none",
                  opacity: hasLoadedStaticThumb && !hideStaticUnderLiveFrame ? 1 : 0,
                  visibility: hideStaticUnderLiveFrame ? "hidden" : "visible",
                }
          }
          onLoad={(event) => {
            clearRetryTimer();
            setThumbLoaded(true);
            setThumbFailed(false);
            setRetryAttempt(0);
            if (activePrimarySrc) {
              setDisplayedThumbSrc(activePrimarySrc);
            }
            reportStaticThumbDimensions(event.currentTarget, activePrimarySrc ?? "");
            if (activePrimarySrc) notifyVisualReadyOnce(`img:${activePrimarySrc}`);
          }}
          onError={() => {
            setThumbLoaded(false);
            if (!displayedThumbSrc) {
              setThumbFailed(true);
              scheduleThumbRetry(retryAttempt, true);
            } else {
              scheduleThumbRetry(retryAttempt, false);
            }
          }}
        />
      ) : null}
      {preloadThumbSrc ? (
        <img
          key={preloadThumbSrc}
          data-thumb-preload="true"
          aria-hidden="true"
          alt=""
          src={preloadThumbSrc}
          style={{ display: "none" }}
          onLoad={(event) => {
            clearRetryTimer();
            setCachedStaticHtmlThumbnail(thumbCacheKey, preloadThumbSrc);
            setDisplayedThumbSrc(preloadThumbSrc);
            setThumbLoaded(true);
            setThumbFailed(false);
            setRetryAttempt(0);
            reportStaticThumbDimensions(event.currentTarget, preloadThumbSrc);
          }}
          onError={() => {
            scheduleThumbRetry(retryAttempt, false);
          }}
        />
      ) : null}
      {live && (!presentation || presentationDeckReady || !hasLoadedStaticThumb) ? (
        <iframe
          key={presentation && activePresentationSlideDoc ? "srcdoc" : "src"}
          ref={frameRef}
          {...(presentation && activePresentationSlideDoc
            ? { srcDoc: activePresentationSlideDoc }
            : { src: resolvedSrc })}
          title={title}
          className="basic-output-live-preview nodrag nopan"
          sandbox="allow-scripts allow-same-origin"
          style={{
            position: "absolute",
            width: design.designWidth,
            height: design.designHeight,
            maxWidth: "none",
            maxHeight: "none",
            border: 0,
            left: 0,
            top: 0,
            zIndex: 1,
            background: "#ffffff",
            transform: `translate3d(${fit?.left ?? 0}px, ${fit?.top ?? 0}px, 0) scale(${fit?.scale ?? 1})`,
            transformOrigin: "top left",
            opacity: iframeOpaque ? 1 : 0,
            pointerEvents: allowPointerEvents ? "auto" : "none",
          }}
          onLoad={async (event) => {
            const target = event.currentTarget;
            if (!target || !target.isConnected) return;
            const loadSeq = ++iframeLoadSeqRef.current;
            const loadSrc = resolvedSrcRef.current;
            presentationKeyListenerCleanupRef.current?.();
            presentationKeyListenerCleanupRef.current = null;
            if (presentation && activePresentationSlideDoc) {
              try {
                const win = target.contentWindow;
                if (win) {
                  const onKeyDown = (ev: KeyboardEvent) => {
                    if (ev.key === "ArrowRight" || ev.key === "PageDown") {
                      setPresentationSlideIndex((prev) =>
                        presentationDeck
                          ? Math.min(presentationDeck.slides.length - 1, prev + 1)
                          : prev,
                      );
                    } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
                      setPresentationSlideIndex((prev) => Math.max(0, prev - 1));
                    }
                  };
                  win.addEventListener("keydown", onKeyDown);
                  presentationKeyListenerCleanupRef.current = () => {
                    try {
                      win.removeEventListener("keydown", onKeyDown);
                    } catch {
                      /* ignore detached frame */
                    }
                  };
                }
              } catch {
                /* ignore */
              }
            }
            if (!presentation) {
              syncWebSize(target, { restabilize: true });
              bodyObserverRef.current?.disconnect();
              bodyObserverRef.current = null;
              try {
                const body = target.contentDocument?.body;
                if (body && typeof ResizeObserver !== "undefined") {
                  const ro = new ResizeObserver(() => scheduleSyncWebSize(target));
                  ro.observe(body);
                  bodyObserverRef.current = ro;
                }
              } catch {
                /* ignore */
              }
            }
            try {
              const fontsReady = target.isConnected
                ? target.contentDocument?.fonts?.ready
                : undefined;
              if (fontsReady) {
                await Promise.race([
                  fontsReady,
                  new Promise((resolve) => setTimeout(resolve, 600)),
                ]);
                if (
                  !target.isConnected ||
                  iframeLoadSeqRef.current !== loadSeq ||
                  resolvedSrcRef.current !== loadSrc
                ) {
                  return;
                }
                if (!presentation) {
                  syncWebSize(target, { restabilize: true });
                }
              }
            } catch {
              /* ignore */
            }
            if (
              !target.isConnected ||
              iframeLoadSeqRef.current !== loadSeq ||
              resolvedSrcRef.current !== loadSrc
            ) {
              return;
            }
            setFrameLoaded(true);
            readyRef.current(target);
            notifyVisualReadyOnce(`iframe:${loadSrc}`);
          }}
        />
      ) : !showStaticThumb && !thumbCapturing ? (
        <div className="canvas-artifact-cover">
          <small>
            {presentation
              ? pickLocaleText(locale, "演示文稿", "Presentation")
              : pickLocaleText(locale, "交互网页", "Webpage")}
          </small>
          <strong>{title}</strong>
        </div>
      ) : null}
    </div>
  );
}

function LoomReasoningCardCover({
  agentId,
  serverId,
  nodeId,
  path,
  updatedAt,
  pending,
  onCreated,
  onStatsChange,
  backend,
  onOpenArtifact,
  locale,
}: {
  agentId: string;
  serverId?: string | undefined;
  nodeId?: string | undefined;
  path: string;
  updatedAt?: string | undefined;
  pending: boolean;
  onCreated: () => Promise<void>;
  onStatsChange?: ((statsText: string) => void) | undefined;
  backend: LoomCanvasBackend;
  onOpenArtifact?: ((resource: LoomArtifactResource) => void | Promise<void>) | undefined;
  locale?: string | null | undefined;
}) {
  const isChinese = !locale || locale.toLowerCase().startsWith("zh");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);
  const [fallbackDataUrl, setFallbackDataUrl] = React.useState<string | null>(null);
  const [stats, setStats] = React.useState<LoomReasoningStats | null>(null);
  const [revision, setRevision] = React.useState(0);
  const [opening, setOpening] = React.useState(false);
  const loadSeqRef = React.useRef(0);
  const [scheme, setScheme] = React.useState<"light" | "dark">(() =>
    typeof document === "undefined" ? "dark" : readOpenbotColorScheme(),
  );

  React.useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const sync = () => setScheme(readOpenbotColorScheme());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [OPENBOT_COLOR_SCHEME_ATTRIBUTE],
    });
    return () => observer.disconnect();
  }, []);

  const loadMeta = React.useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const stat = await backend.statFile(agentId, path);
      if (seq !== loadSeqRef.current) return;
      if (!stat.exists) {
        setPreviewPath(null);
        setFallbackDataUrl(null);
        setStats(null);
        return;
      }
      const raw = await backend.readTextFile(agentId, path);
      if (seq !== loadSeqRef.current) return;
      const envelope = parseReasoningFileEnvelope(raw.content, path);
      setStats(envelope?.stats ?? null);
      const hasFreshPreview =
        Boolean(envelope?.previewPngPath) &&
        (envelope?.previewVersion ?? 0) >= REASONING_PREVIEW_VERSION;
      if (hasFreshPreview && envelope?.previewPngPath) {
        const pngStat = await backend
          .statFile(agentId, envelope.previewPngPath)
          .catch(() => ({ exists: false }));
        if (seq !== loadSeqRef.current) return;
        if (pngStat.exists) {
          setPreviewPath(envelope.previewPngPath);
          setFallbackDataUrl(null);
          setRevision((prev) => prev + 1);
          return;
        }
      }
      setPreviewPath(null);
      const generated = envelope
        ? renderWhiteboardEnvelopeFallbackDataUrl(envelope, scheme === "dark")
        : null;
      setFallbackDataUrl(generated);
    } catch {
      if (seq !== loadSeqRef.current) return;
      setPreviewPath(null);
      setFallbackDataUrl(null);
      setStats(null);
    }
  }, [agentId, backend, path, scheme]);

  React.useEffect(() => {
    void loadMeta();
  }, [loadMeta, updatedAt]);

  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-refresh-now", (rawDetail) => {
      const detail = rawDetail as { phase?: string; nodeIds?: unknown } | undefined;
      if (detail?.phase === "streaming") return;
      const nodeIds = Array.isArray(detail?.nodeIds)
        ? detail.nodeIds.filter((id): id is string => typeof id === "string")
        : null;
      if (nodeIds && nodeId && !nodeIds.includes(nodeId)) return;
      void loadMeta();
    });
  }, [loadMeta, nodeId]);

  React.useEffect(() => {
    const normalizedPath = path.replace(/\\/g, "/").replace(/^\/+/, "");
    const handleSaved = (event: Event) => {
      const detail = (event as CustomEvent<LoomReasoningSavedDetail>).detail;
      if (!detail || detail.agentId !== agentId) return;
      const savedPath = detail.path.replace(/\\/g, "/").replace(/^\/+/, "");
      if (savedPath !== normalizedPath) return;
      setStats(detail.stats);
      if (detail.isEmpty) {
        setPreviewPath(null);
        setFallbackDataUrl(null);
      } else if (detail.previewUpdated && detail.previewPngPath) {
        setFallbackDataUrl(null);
        setPreviewPath(detail.previewPngPath);
        setRevision((prev) => prev + 1);
      } else if (detail.previewCleared) {
        void loadMeta();
      }
    };
    window.addEventListener(DESIGNPOD_REASONING_SAVED_EVENT, handleSaved);
    return () => window.removeEventListener(DESIGNPOD_REASONING_SAVED_EVENT, handleSaved);
  }, [agentId, loadMeta, path]);

  const openReasoningBoard = React.useCallback(async () => {
    if (opening) return;
    setOpening(true);
    try {
      const stat = await backend.statFile(agentId, path).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId, path, text: "{}\n" });
      }
      if (pending) {
        await onCreated();
      }
      await onOpenArtifact?.({ kind: "project-file", path, mimeType: "application/json" });
    } finally {
      setOpening(false);
    }
  }, [agentId, backend, onCreated, onOpenArtifact, opening, path, pending]);

  const statsText = stats ? formatReasoningStatsBadge(stats, locale) : "";
  React.useEffect(() => {
    onStatsChange?.(statsText);
  }, [onStatsChange, statsText]);
  const thumbUrl = previewPath
    ? `${buildLoomFileUrl(agentId, previewPath, serverId)}?rev=${revision}`
    : fallbackDataUrl;
  const displayName = reasoningDisplayName(path);

  return (
    <div
      className="loom-reasoning-card-cover"
      data-empty={!thumbUrl ? "true" : "false"}
      onDoubleClick={(event) => {
        event.stopPropagation();
        void openReasoningBoard();
      }}
    >
      {thumbUrl ? (
        <img
          className="loom-reasoning-card-thumb"
          src={thumbUrl}
          alt={displayName}
          draggable={false}
        />
      ) : (
        <div className="loom-empty-card-wrap">
          <div className="loom-empty-card-frame is-interactive loom-reasoning-card-empty">
            <div className="loom-card-icon-badge" aria-hidden="true">
              <FilePenLine size={22} strokeWidth={1.75} />
            </div>
            <span className="loom-empty-card-hint">
              {isChinese
                ? "双击进入白板 · 支持导图、便签、流程图与手绘"
                : "Double-click to open · Mindmaps, sticky notes, flows & sketches"}
            </span>
          </div>
        </div>
      )}
      {statsText && !onStatsChange ? (
        <div className="loom-reasoning-card-footer">
          <span className="loom-reasoning-card-stats">{statsText}</span>
        </div>
      ) : null}
    </div>
  );
}

export interface LoomCanvasUiHostOptions {
  agentId: string;
  serverId?: string | undefined;
  locale?: string | null;
  selectTextReference?: CanvasUiHost["selectTextReference"];
  renderModelIcon?: CanvasUiHost["renderModelIcon"];
  onOpenArtifact?: (resource: LoomArtifactResource) => void | Promise<void>;
  onFilesMutated?: () => void;
}

function inferSavedAssetKind(
  filename: string,
  mime: string,
  explicitKind?: "text" | "script" | "slides" | "webpage" | "motion",
): import("./types").LoomPersonalAssetKind {
  if (explicitKind) return explicitKind;
  const lowerName = filename.toLowerCase();
  const lowerMime = mime.toLowerCase();
  if (lowerMime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lowerName))
    return "image";
  if (
    lowerMime.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v)$/i.test(lowerName) ||
    /\.(timeline|video-edit)\.json$/i.test(lowerName)
  )
    return "video";
  if (lowerMime.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(lowerName))
    return "audio";
  if (/\.storyboard\.json$/i.test(lowerName)) return "script";
  if (
    /\.(pptx?|key|odp|ppt\.html)$/i.test(lowerName) ||
    (/\.html?$/i.test(lowerName) && /(ppt|deck|slide|presentation)/i.test(lowerName))
  )
    return "slides";
  if (lowerMime === "text/html" || /\.html?$/i.test(lowerName)) return "webpage";
  if (lowerMime.startsWith("text/") || /\.(md|txt|markdown|csv|tsv)$/i.test(lowerName))
    return "text";
  return "file";
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function createLoomCanvasUiHost(
  backend: LoomCanvasBackend,
  options: LoomCanvasUiHostOptions,
): CanvasUiHost {
  const isChinese = isZhLocale(options.locale);
  const pickerContext = {
    agentId: options.agentId,
    serverId: options.serverId,
    locale: options.locale,
    backend,
    renderDialog: (props: CanvasDialogRenderProps) => <LoomDialog {...props} />,
    renderTabs: (props: CanvasTabsRenderProps) => <LoomTabs {...props} />,
    onFilesMutated: options.onFilesMutated,
  };
  return {
    renderPopover: (props) => <LoomPopover {...props} />,
    renderHoverCard: (props) => <LoomHoverCard {...props} />,
    renderDialog: (props) => <LoomDialog {...props} />,
    renderMenu: (props) => <LoomMenu {...props} />,
    renderTabs: (props) => <LoomTabs {...props} />,
    ...(options.renderModelIcon ? { renderModelIcon: options.renderModelIcon } : {}),
    renderTemplateCategories: (props) => <LoomTabs {...props} />,
    renderAssetPicker: (props) => renderLoomAssetPicker(props, pickerContext),
    imageTemplatesEnabled: true,
    formatTemplateCategory: (category) => formatTemplateCategoryLabel(category, isChinese),
    renderTextEditor: (props) => (
      <LoomInlineTextEditor
        markdown={props.markdown}
        onChange={props.onChange}
        onOpenDetail={props.onOpenDetail}
        renderToolbar={props.renderToolbar}
        locale={options.locale}
        resolveAssetUrl={(relPath) => buildLoomFileUrl(options.agentId, relPath, options.serverId)}
      />
    ),
    renderPdfPreview: (props) => (
      <PdfCardSurface
        sourceUrl={buildLoomFileUrl(options.agentId, props.filePath, options.serverId)}
        title={props.title}
        selected={props.selected}
        nearby={props.nearby}
        locale={options.locale}
        onPageCount={props.onPageCount}
      />
    ),
    renderArtifactPreview: (props) => (
      <LoomArtifactPreview
        key={props.src.split("?")[0] ?? props.src}
        agentId={options.agentId}
        backend={backend}
        serverId={options.serverId}
        locale={options.locale}
        {...props}
      />
    ),
    renderArtifactThumbnail: ({ title, presentation }) => (
      <div className="canvas-artifact-cover">
        <small>
          {presentation
            ? pickLocaleText(options.locale, "演示文稿", "Presentation")
            : pickLocaleText(options.locale, "交互网页", "Webpage")}
        </small>
        <strong>{title}</strong>
      </div>
    ),
    renderSketch: (sketchProps) => (
      <LoomReasoningCardCover
        agentId={options.agentId}
        serverId={options.serverId}
        nodeId={sketchProps.nodeId}
        path={sketchProps.path}
        updatedAt={sketchProps.updatedAt}
        pending={sketchProps.pending}
        onCreated={sketchProps.onCreated}
        onStatsChange={sketchProps.onStatsChange}
        backend={backend}
        onOpenArtifact={options.onOpenArtifact}
        locale={options.locale}
      />
    ),
    openSketch: async ({ path, pending, onCreated }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId: options.agentId, path, text: "{}\n" });
      }
      if (pending) {
        await onCreated();
      }
      await options.onOpenArtifact?.({ kind: "project-file", path, mimeType: "application/json" });
    },
    duplicateSketch: async (source, destination, pending) => {
      if (pending) {
        await backend.writeFile({ agentId: options.agentId, path: destination, text: "{}\n" });
        return;
      }
      const stat = await backend.statFile(options.agentId, source).catch(() => ({ exists: false }));
      if (!stat.exists) {
        await backend.writeFile({ agentId: options.agentId, path: destination, text: "{}\n" });
        return;
      }
      const existing = await backend.readTextFile(options.agentId, source);
      await backend.writeFile({
        agentId: options.agentId,
        path: destination,
        text: existing.content,
      });
    },
    createWebPageFile: async ({ path, title }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (stat.exists) return;
      const fallbackTitle = isChinese ? "未命名网页" : "Untitled Webpage";
      const safeTitle = (title || fallbackTitle).replace(/[<>&"]/g, "");
      const html = getDefaultNewWebpageHtml(options.locale).replace(
        /<title>[^<]*<\/title>/,
        `<title>${safeTitle}</title>`,
      );
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: false,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
    },
    writeWebPageFile: async ({ path, html, notify = false }) => {
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      const isPpt =
        /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(html) ||
        /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(path) ||
        /canvas-ppt-/i.test(path);
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: isPpt,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
      dispatchWebPageSaved({
        agentId: options.agentId,
        path,
        savedAt: Date.now(),
        mtimeMs: written.mtimeMs,
        reloadIframe: Boolean(notify),
      });
    },
    createPresentationFile: async ({ path, title }) => {
      const stat = await backend.statFile(options.agentId, path).catch(() => ({ exists: false }));
      if (stat.exists) return;
      const fallbackTitle = isChinese ? "未命名演示" : "Untitled Presentation";
      const safeTitle = (title || fallbackTitle).replace(/[<>&"]/g, "");
      const html = getDefaultNewPresentationHtml(options.locale).replace(
        /<title>[^<]*<\/title>/,
        `<title>${safeTitle}</title>`,
      );
      const written = await backend.writeFile({ agentId: options.agentId, path, text: html });
      prewarmWorkspaceHtmlThumbnail({
        agentId: options.agentId,
        path,
        html,
        mtimeMs: written.mtimeMs,
        isPresentation: true,
        backend,
        baseUrl: buildLoomFileUrl(options.agentId, path, options.serverId),
      });
    },
    ...(options?.selectTextReference ? { selectTextReference: options.selectTextReference } : {}),
    ...(backend.createPersonalAsset || backend.saveWorkspaceFileToPersonalAssets
      ? {
          saveResource: async (input) => {
            const normalizedPath = input.sourcePath
              ? input.sourcePath.trim().replace(/\\/g, "/").replace(/^\/+/, "")
              : "";
            const displayName = (
              input.name ||
              input.filename ||
              (isChinese ? "未命名资料" : "Untitled Asset")
            ).trim();
            const nodeId = input.nodeId?.trim() || undefined;
            const inferredKind = inferSavedAssetKind(input.filename, input.mime, input.kind);
            const previewUrl = normalizedPath
              ? buildLoomFileUrl(options.agentId, normalizedPath, options.serverId)
              : input.url;

            const draftDetail: {
              agentId: string;
              handled: boolean;
              draft: {
                name: string;
                filename: string;
                kind: LoomPersonalAssetKind;
                mime: string;
                sourcePath?: string | undefined;
                nodeId?: string | undefined;
                text?: string | undefined;
                url?: string | undefined;
                previewUrl?: string | undefined;
              };
              resolve?: (saved: boolean) => void;
              reject?: (error: Error) => void;
            } = {
              agentId: options.agentId,
              handled: false,
              draft: {
                name: displayName,
                filename: input.filename || normalizedPath.split("/").pop() || `${displayName}.md`,
                kind: inferredKind,
                mime: input.mime || "application/octet-stream",
                ...(normalizedPath ? { sourcePath: normalizedPath } : {}),
                ...(nodeId ? { nodeId } : {}),
                ...(input.text !== undefined ? { text: input.text } : {}),
                ...(input.url ? { url: input.url } : {}),
                ...(previewUrl ? { previewUrl } : {}),
              },
            };

            const draftPromise = new Promise<boolean>((resolve, reject) => {
              draftDetail.resolve = resolve;
              draftDetail.reject = reject;
            });
            window.dispatchEvent(
              new CustomEvent("loom:open-library-save-draft", { detail: draftDetail }),
            );
            if (draftDetail.handled) {
              return draftPromise;
            }

            try {
              let savedName = displayName;
              let savedAssetId = "";
              // 1. Inline text / script payloads (e.g. text cards & storyboard scripts)
              if (input.text !== undefined) {
                if (!backend.createPersonalAsset) {
                  throw new Error(
                    isChinese
                      ? "当前环境不支持保存到资料库"
                      : "Saving to the library is not supported in this environment",
                  );
                }
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: inferredKind,
                  content: input.text,
                  filename: input.filename || `${displayName}.md`,
                  mime: input.mime || "text/markdown",
                  source: {
                    projectId: options.agentId,
                    filename: normalizedPath || input.filename,
                    ...(nodeId ? { nodeId } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else if (input.kind === "slides" && normalizedPath && backend.createPersonalAsset) {
                // 2. Presentation HTML decks: preserve explicit `slides` category instead of generic `webpage`
                const { content } = await backend.readTextFile(options.agentId, normalizedPath);
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: "slides",
                  content,
                  filename:
                    input.filename || normalizedPath.split("/").pop() || "presentation.html",
                  mime: "text/html",
                  source: {
                    projectId: options.agentId,
                    filename: normalizedPath,
                    ...(nodeId ? { nodeId } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else if (normalizedPath && backend.saveWorkspaceFileToPersonalAssets) {
                // 3. Workspace-backed files (images, videos, webpages, artifacts, exported clips)
                const saved = await backend.saveWorkspaceFileToPersonalAssets({
                  agentId: options.agentId,
                  path: normalizedPath,
                  name: displayName,
                  ...(nodeId ? { nodeId } : {}),
                });
                savedAssetId = saved.id;
                savedName = saved.name || displayName;
              } else if (input.url && backend.createPersonalAsset) {
                // 4. Fallback for blob/data/external URLs without a workspace path
                const response = await fetch(input.url);
                if (!response.ok) {
                  throw new Error(
                    isChinese
                      ? `读取资源失败 (${response.status})`
                      : `Failed to read asset (${response.status})`,
                  );
                }
                const blob = await response.blob();
                const mime =
                  input.mime && input.mime !== "application/octet-stream"
                    ? input.mime
                    : blob.type || "application/octet-stream";
                const base64 = arrayBufferToBase64(await blob.arrayBuffer());
                const created = await backend.createPersonalAsset({
                  name: displayName,
                  kind: inferSavedAssetKind(input.filename, mime, input.kind),
                  base64,
                  filename: input.filename || "asset",
                  mime,
                  source: {
                    projectId: options.agentId,
                    ...(normalizedPath ? { filename: normalizedPath } : {}),
                    ...(nodeId ? { nodeId } : {}),
                    ...(/^https?:\/\//i.test(input.url) ? { url: input.url } : {}),
                  },
                });
                savedAssetId = created.id;
                savedName = created.name || displayName;
              } else {
                throw new Error(
                  isChinese ? "当前卡片暂无可保存的内容" : "This card has no content to save",
                );
              }
              window.dispatchEvent(
                new CustomEvent("loom:personal-asset-saved", {
                  detail: {
                    ok: true,
                    assetId: savedAssetId,
                    name: savedName,
                    agentId: options.agentId,
                    openInspector: true,
                  },
                }),
              );
              return true;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              window.dispatchEvent(
                new CustomEvent("loom:personal-asset-saved", {
                  detail: { ok: false, error: message },
                }),
              );
              throw error;
            }
          },
        }
      : {}),
    downloadResource: async ({ url, fileName }) => {
      if (backend.downloadFile) {
        await backend.downloadFile({ url, fileName });
        return;
      }
      if (/^(loom-file:|blob:|data:)/i.test(url)) {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(
            isChinese ? `下载失败 (${response.status})` : `Download failed (${response.status})`,
          );
        }
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = fileName.split("/").pop() || "image";
          anchor.click();
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
        return;
      }
      await backend.openExternalUrl(url);
    },
    exportPresentation: async ({ path, title, format }) => {
      const safeStem =
        (title || path.split("/").pop() || "presentation")
          .trim()
          .replace(/\.[^./\\]+$/, "")
          .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
          .slice(0, 80) || "presentation";
      if (format === "html") {
        const url = buildLoomFileUrl(options.agentId, path, options.serverId);
        if (backend.downloadFile) {
          await backend.downloadFile({ url, fileName: `${safeStem}.html` });
          return;
        }
        const textRes = await backend.readTextFile(options.agentId, path);
        const blob = new Blob([textRes?.content ?? ""], { type: "text/html;charset=utf-8" });
        const objectUrl = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = objectUrl;
          a.download = `${safeStem}.html`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        }
        return;
      }
      const textRes = await backend.readTextFile(options.agentId, path);
      const html = textRes?.content ?? "";
      if (!html.trim()) {
        throw new Error(isChinese ? "演示文稿内容为空" : "Presentation is empty");
      }
      const deck = parsePresentationDeck(html);
      if (format === "pptx") {
        const base64 = await exportPresentationToPptxBase64(deck);
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        });
        const objectUrl = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = objectUrl;
          a.download = `${safeStem}.pptx`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        }
        return;
      }
      const printableHtml = await inlineDeckImagesForPrint(deck);
      try {
        const res = await fetch(scopeLoomHttpUrl("/api/loom/export/pdf"), {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ html: printableHtml, title: safeStem, landscape: true }),
        });
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0) {
            const objectUrl = URL.createObjectURL(blob);
            try {
              const a = document.createElement("a");
              a.href = objectUrl;
              a.download = `${safeStem}.pdf`;
              a.style.display = "none";
              document.body.appendChild(a);
              a.click();
              a.remove();
            } finally {
              window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
            }
            return;
          }
        }
      } catch {
        // Fall back to hidden iframe print below.
      }
      const iframe = document.createElement("iframe");
      iframe.style.cssText =
        "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;pointer-events:none;";
      document.body.appendChild(iframe);
      const doc = iframe.contentDocument;
      if (!doc) {
        iframe.remove();
        throw new Error(isChinese ? "无法打开 PDF 打印窗口" : "Failed to open print dialog");
      }
      doc.open();
      doc.write(printableHtml);
      doc.close();
      window.setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          window.setTimeout(() => iframe.remove(), 1500);
        }
      }, 250);
    },
    exportSketch: async ({ path, title, format }) => {
      const safeStem =
        (title || path.split("/").pop() || "whiteboard")
          .trim()
          .replace(/\.[^./\\]+$/, "")
          .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
          .slice(0, 80) || "whiteboard";
      const textRes = await backend.readTextFile(options.agentId, path);
      const raw = textRes?.content ?? "";
      const envelope = parseReasoningFileEnvelope(raw);
      const svgDataUrl = renderWhiteboardEnvelopeFallbackDataUrl(envelope, false);
      if (!svgDataUrl) {
        throw new Error(isChinese ? "白板内容为空" : "Whiteboard is empty");
      }
      const prefix = "data:image/svg+xml;charset=utf-8,";
      const svgXml = svgDataUrl.startsWith(prefix)
        ? decodeURIComponent(svgDataUrl.slice(prefix.length))
        : svgDataUrl;
      if (format === "svg") {
        const blob = new Blob([svgXml], { type: "image/svg+xml;charset=utf-8" });
        const objectUrl = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = objectUrl;
          a.download = `${safeStem}.svg`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        }
        return;
      }
      const img = new Image();
      const loaded = await new Promise<HTMLImageElement>((resolve, reject) => {
        img.onload = () => resolve(img);
        img.onerror = () =>
          reject(new Error(isChinese ? "白板 PNG 渲染失败" : "Failed to render whiteboard PNG"));
        img.src = svgDataUrl;
      });
      const width = Math.max(1, Math.round(loaded.naturalWidth || 1200));
      const height = Math.max(1, Math.round(loaded.naturalHeight || 800));
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error(isChinese ? "无法创建画布上下文" : "Canvas context unavailable");
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(loaded, 0, 0, width, height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error(isChinese ? "白板 PNG 导出失败" : "Failed to encode PNG"));
        }, "image/png");
      });
      const objectUrl = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = objectUrl;
        a.download = `${safeStem}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      }
    },
    ...(backend.importFigmaFile
      ? {
          importFigmaPayload: async (input) => {
            const result = await backend.importFigmaFile!({
              agentId: options.agentId,
              filename: input.filename,
              base64: input.base64,
              ...(input.source ? { source: input.source } : {}),
              ...(input.clipboardMeta ? { clipboardMeta: input.clipboardMeta } : {}),
              ...(input.fallbackThumbnailBase64
                ? { fallbackThumbnailBase64: input.fallbackThumbnailBase64 }
                : {}),
              ...(input.notes ? { notes: input.notes } : {}),
            });
            if (result.previewHtmlPath) {
              try {
                const htmlRes = await backend.readTextFile(options.agentId, result.previewHtmlPath);
                if (htmlRes?.content) {
                  prewarmWorkspaceHtmlThumbnail({
                    agentId: options.agentId,
                    path: result.previewHtmlPath,
                    html: htmlRes.content,
                    isPresentation: false,
                    backend,
                    baseUrl: buildLoomFileUrl(
                      options.agentId,
                      result.previewHtmlPath,
                      options.serverId,
                    ),
                  });
                }
              } catch {
                // Best-effort thumbnail prewarm; live iframe still renders immediately.
              }
            }
            return result;
          },
        }
      : {}),
    ...(backend.importFigmaUrl
      ? {
          importFigmaUrl: async (input) => {
            const result = await backend.importFigmaUrl!({
              agentId: options.agentId,
              url: input.url,
              ...(input.notes ? { notes: input.notes } : {}),
              ...(input.bypassCache ? { bypassCache: true } : {}),
            });
            if (!("tokenRequired" in result) && result.previewHtmlPath) {
              try {
                const htmlRes = await backend.readTextFile(options.agentId, result.previewHtmlPath);
                if (htmlRes?.content) {
                  prewarmWorkspaceHtmlThumbnail({
                    agentId: options.agentId,
                    path: result.previewHtmlPath,
                    html: htmlRes.content,
                    isPresentation: false,
                    backend,
                    baseUrl: buildLoomFileUrl(
                      options.agentId,
                      result.previewHtmlPath,
                      options.serverId,
                    ),
                  });
                }
              } catch {
                // Best-effort thumbnail prewarm; live iframe still renders immediately.
              }
            }
            return result;
          },
        }
      : {}),
    ...(backend.importDesignSystemMarkdown
      ? {
          importDesignSystemMarkdown: async (input) => backend.importDesignSystemMarkdown!(input),
        }
      : {}),
    copyWebpageToFigma: (input) => {
      const resolvedUrl =
        input.previewUrl ||
        (input.path ? buildLoomFileUrl(options.agentId, input.path, options.serverId) : undefined);
      return copyWebpageToFigmaClipboard({
        title: input.title,
        viewportWidth: input.viewportWidth,
        frame: input.frame,
        ...(resolvedUrl ? { previewUrl: resolvedUrl } : {}),
        ...(input.path
          ? {
              loadHtml: async () => {
                try {
                  const textRes = await backend.readTextFile(options.agentId, input.path!);
                  return textRes?.content || undefined;
                } catch {
                  return undefined;
                }
              },
            }
          : {}),
        ...(input.plainTextMarker !== undefined ? { plainText: input.plainTextMarker } : {}),
      });
    },
  };
}
