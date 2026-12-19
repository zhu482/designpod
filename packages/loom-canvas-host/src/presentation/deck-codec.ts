import { isZhLocale, pickLocaleText } from "../locale-utils";
import { DEFAULT_BLANK_SLIDE_BODY, getDefaultBlankSlideBody } from "./runtime";

export type LoomPresentationAspectRatioId = "16:9" | "4:3" | "16:10" | "1:1" | "3:4" | "9:16";

export interface LoomPresentationAspectRatioOption {
  id: LoomPresentationAspectRatioId;
  label: string;
  labelEn: string;
  width: number;
  height: number;
}

export const PRESENTATION_ASPECT_RATIOS: readonly LoomPresentationAspectRatioOption[] = [
  { id: "16:9", label: "宽屏演示", labelEn: "Widescreen", width: 1280, height: 720 },
  { id: "4:3", label: "经典标准", labelEn: "Standard", width: 1024, height: 768 },
  { id: "16:10", label: "宽屏笔记", labelEn: "MacBook", width: 1280, height: 800 },
  { id: "1:1", label: "方形图文", labelEn: "Square", width: 960, height: 960 },
  { id: "3:4", label: "竖版图文", labelEn: "Portrait", width: 768, height: 1024 },
  { id: "9:16", label: "竖屏演示", labelEn: "Vertical", width: 720, height: 1280 },
];

export function getPresentationAspectRatio(id?: string | null): LoomPresentationAspectRatioOption {
  return (
    PRESENTATION_ASPECT_RATIOS.find((item) => item.id === id) ?? PRESENTATION_ASPECT_RATIOS[0]!
  );
}

export function resizeSlideBodyHtml(bodyHtml: string, width: number, height: number): string {
  if (typeof DOMParser === "undefined") return bodyHtml;
  const doc = new DOMParser().parseFromString(`<body>${bodyHtml}</body>`, "text/html");
  const root = doc.body.querySelector<HTMLElement>("[data-loom-slide-root]");
  if (!root) return bodyHtml;
  root.style.width = `${width}px`;
  root.style.height = `${height}px`;
  return doc.body.innerHTML;
}

export interface LoomPresentationSlide {
  id: string;
  title: string;
  bodyHtml: string;
  styleAttr: string;
  classAttr: string;
  notes: string;
  /** Preserved `data-loom-slide` key (e.g. `"2"`, `"3"`) so `[data-loom-slide="N"]` scoped CSS matches in single-slide editor, print, PPTX, and serialized outputs. */
  loomSlideAttr?: string | undefined;
}

export interface LoomPresentationDeck {
  title: string;
  headMarkup: string;
  aspectRatio?: LoomPresentationAspectRatioId | undefined;
  /** Preserved non-framing classes from `<html>` (e.g. `dark`, theme selectors). */
  htmlClassAttr?: string | undefined;
  /** Preserved non-framing inline styles from `<html>` (e.g. CSS custom properties / theme vars). */
  htmlStyleAttr?: string | undefined;
  /** Preserved `data-theme` attribute from `<html>` so `html[data-theme="..."]` rules match in detail view. */
  htmlThemeAttr?: string | undefined;
  /** Preserved non-framing classes from the deck's `<body>` (e.g. Tailwind theme/bg/text/font tokens). */
  bodyClassAttr?: string | undefined;
  /** Preserved non-framing inline styles from the deck's `<body>` (e.g. background/color/font/CSS vars). */
  bodyStyleAttr?: string | undefined;
  stageClassAttr?: string | undefined;
  stageStyleAttr?: string | undefined;
  /** True when the source deck's `<main class="loom-deck-stage">` carries authored `.loom-deck-stage` CSS rules (such as slide canvas background/tokens). */
  hasDeckStage?: boolean | undefined;
  /** Non-navigation authored `<script>` tags from `<body>` preserved for Present mode and save round-trips. */
  bodyScripts?: readonly string[] | undefined;
  slides: LoomPresentationSlide[];
}

export interface BuildSingleSlideDocumentOptions {
  /**
   * - `"edit"` (default): static framed canvas for the Windcraft editor, thumbnails, canvas cards, and next-slide preview.
   * - `"present"`: live presentation playback preserving CSS transitions/keyframes, delayed active-class entry, and authored body scripts.
   */
  readonly mode?: "edit" | "present" | undefined;
  /** Optional `<base href>` so relative workspace asset URLs resolve identically inside `srcDoc` and offscreen captures. */
  readonly baseHref?: string | undefined;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inferSlideTitle(
  container: Element,
  index: number,
  explicit?: string | null,
  locale?: string | null,
): string {
  const trimmedExplicit = explicit?.trim();
  if (trimmedExplicit) return trimmedExplicit.slice(0, 48);
  const heading = container.querySelector("h1, h2, h3");
  const text = heading?.textContent?.replace(/\s+/g, " ").trim();
  if (text) return text.slice(0, 36);
  return pickLocaleText(locale, `第 ${index + 1} 页`, `Slide ${index + 1}`);
}

function collectHeadMarkup(doc: Document): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (markup: string) => {
    if (!markup || seen.has(markup)) return;
    seen.add(markup);
    parts.push(markup);
  };
  for (const child of Array.from(doc.head.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === "title" || tag === "base") continue;
    if (tag === "meta" && child.getAttribute("name")?.toLowerCase() === "loom-presentation-ratio")
      continue;
    if (
      child.hasAttribute("data-loom-deck-runtime") ||
      child.hasAttribute("data-loom-slide-canvas")
    )
      continue;
    if (tag === "meta" || tag === "link" || tag === "style" || tag === "script") {
      pushUnique(child.outerHTML);
    }
  }
  // Also preserve shared <style> / stylesheet <link> tags placed directly under <body> (outside slides)
  // so decks whose global theme CSS sits in <body> never lose styles inside the single-slide detail editor.
  for (const child of Array.from(doc.body.children)) {
    const tag = child.tagName.toLowerCase();
    if (
      child.hasAttribute("data-loom-deck-runtime") ||
      child.hasAttribute("data-loom-slide-canvas")
    ) {
      continue;
    }
    if (
      tag === "style" ||
      (tag === "link" && (child.getAttribute("rel") || "").toLowerCase() === "stylesheet")
    ) {
      pushUnique(child.outerHTML);
    }
  }
  const joined = parts.join("\n");
  if (!/tailwindcss/i.test(joined) && !/<style\b/i.test(joined)) {
    return ['<script src="/windcraft/editor/vendor/tailwindcss.js"></script>', joined]
      .filter(Boolean)
      .join("\n");
  }
  return joined;
}

const ANIMATION_OR_VISUAL_SCRIPT_RE =
  /\b(?:gsap|ScrollTrigger|Chart|echarts|THREE|lottie|anime|confetti|canvas|getContext|requestAnimationFrame|IntersectionObserver|animate|keyframe|counter|countUp|strokeDashoffset|setInterval|setTimeout)\b/i;

const DECK_NAV_ONLY_SCRIPT_RE =
  /(?:ArrowRight|ArrowLeft|PageDown|PageUp|data-deck-next|data-deck-prev|\.loom-slide)/;

/**
 * Collects authored `<script>` tags placed inside `<body>` (outside individual slide `<section>`s)
 * so animation, chart, counter, and canvas scripts survive parse -> edit -> save and play in Present mode,
 * while skipping Loom's own runtime nav script and pure keyboard-only slide switchers.
 */
function collectBodyScripts(doc: Document, slideElements: readonly Element[]): string[] {
  const slideSet = new Set<Element>(slideElements);
  const insideSlide = (node: Element): boolean => {
    let cur: Element | null = node.parentElement;
    while (cur) {
      if (slideSet.has(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  };
  const out: string[] = [];
  const seen = new Set<string>();
  for (const script of Array.from(doc.body.querySelectorAll("script"))) {
    if (
      script.hasAttribute("data-loom-deck-runtime") ||
      script.hasAttribute("data-loom-slide-canvas") ||
      script.hasAttribute("data-loom-present-motion")
    ) {
      continue;
    }
    if (insideSlide(script)) continue;
    const src = script.getAttribute("src")?.trim() || "";
    const text = script.textContent || "";
    if (!src) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      // Drop pure deck-navigation-only scripts that would duplicate Loom's own runtime switcher
      if (DECK_NAV_ONLY_SCRIPT_RE.test(trimmed) && !ANIMATION_OR_VISUAL_SCRIPT_RE.test(trimmed)) {
        continue;
      }
    }
    const html = script.outerHTML;
    if (!seen.has(html)) {
      seen.add(html);
      out.push(html);
    }
  }
  return out;
}

function resolveAspectRatioId(doc: Document): LoomPresentationAspectRatioId {
  const meta = doc.querySelector('meta[name="loom-presentation-ratio"]');
  const metaRatio = meta?.getAttribute("content")?.trim();
  const direct = PRESENTATION_ASPECT_RATIOS.find((item) => item.id === metaRatio);
  if (direct) return direct.id;

  const sized = doc.querySelector<HTMLElement>("[data-loom-slide-root], .loom-slide");
  if (sized) {
    const widthMatch = sized.getAttribute("style")?.match(/\bwidth\s*:\s*(\d+(?:\.\d+)?)px/i);
    const heightMatch = sized.getAttribute("style")?.match(/\bheight\s*:\s*(\d+(?:\.\d+)?)px/i);
    if (widthMatch && heightMatch) {
      const w = Math.round(Number(widthMatch[1]));
      const h = Math.round(Number(heightMatch[1]));
      const bySize = PRESENTATION_ASPECT_RATIOS.find(
        (item) => item.width === w && item.height === h,
      );
      if (bySize) return bySize.id;
    }
  }
  return "16:9";
}

function detectSlideElements(doc: Document): Element[] {
  const explicit = Array.from(doc.querySelectorAll("[data-loom-slide]"));
  if (explicit.length > 0) return explicit;

  const keyed = Array.from(
    doc.querySelectorAll(
      "section.slide, article.slide, div.slide, [data-slide], .slides > section",
    ),
  );
  if (keyed.length > 0) return keyed;

  const root = doc.body.querySelector("main") ?? doc.body;
  const directSections = Array.from(root.children).filter(
    (el) => el.tagName.toLowerCase() === "section",
  );
  if (directSections.length >= 2) return directSections;

  return [];
}

function stripNavigationChrome(clone: Element): void {
  const navSelectors = [
    ".loom-deck-controls",
    ".loom-deck-nav",
    ".loom-hud",
    ".loom-slide-hud",
    "[data-loom-hud]",
    "[data-loom-deck-controls]",
    "[data-loom-speaker-notes]",
    '[aria-label="Page controls"]',
    '[aria-label="Slide controls"]',
    '[aria-label="翻页控制"]',
    '[aria-label="幻灯片控制"]',
  ];
  for (const sel of navSelectors) {
    for (const el of Array.from(clone.querySelectorAll(sel))) {
      el.remove();
    }
  }
  for (const script of Array.from(clone.querySelectorAll("script[data-loom-deck-runtime]"))) {
    script.remove();
  }
}

export function createSlideId(index: number): string {
  return `slide-${Date.now().toString(36)}-${index + 1}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createBlankSlide(
  index: number,
  bodyHtml?: string,
  notes = "",
  locale?: string | null,
): LoomPresentationSlide {
  return {
    id: createSlideId(index),
    title: pickLocaleText(locale, `第 ${index + 1} 页`, `Slide ${index + 1}`),
    bodyHtml: bodyHtml ?? getDefaultBlankSlideBody(locale),
    styleAttr: "",
    classAttr: "",
    notes,
  };
}

const TRANSIENT_SLIDE_STATE_CLASSES = new Set([
  "loom-slide",
  "is-active",
  "active",
  "current",
  "is-current",
  "is-visible",
  "previous",
  "prev",
  "is-previous",
  "next",
  "is-next",
]);

/**
 * Detects active-slide state classes referenced in the deck's `<style>` rules (including compound
 * selectors like `.loom-slide.active`, `.slide.current`, `section.is-visible`) so isolated single-slide
 * documents, thumbnails, print exports, and serialized decks always activate slide styling.
 */
function resolveDeckActiveClasses(headMarkup: string): string[] {
  const stylesOnly = headMarkup.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const classes = ["is-active"];
  if (/\.active(?![a-zA-Z0-9_-])/i.test(stylesOnly)) {
    classes.push("active");
  }
  if (/(?:slide|section)\.(?:is-current|current)(?![a-zA-Z0-9_-])/i.test(stylesOnly)) {
    if (/\.is-current(?![a-zA-Z0-9_-])/i.test(stylesOnly)) classes.push("is-current");
    if (/\.current(?![a-zA-Z0-9_-])/i.test(stylesOnly)) classes.push("current");
  }
  if (/(?:slide|section)\.is-visible(?![a-zA-Z0-9_-])/i.test(stylesOnly)) {
    classes.push("is-visible");
  }
  return classes;
}

function hasAuthoredDeckStageCss(headMarkup: string): boolean {
  const stylesOnly = headMarkup.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  return /\.loom-deck-stage(?![a-zA-Z0-9_-])/.test(stylesOnly);
}

function readSpeakerNotes(el: Element): string {
  const attr = el.getAttribute("data-speaker-notes");
  if (attr !== null) return attr;
  const aside = el.querySelector("[data-loom-speaker-notes]");
  return aside?.textContent?.trim() ?? "";
}

const BODY_FRAMING_STYLE_KEYS = new Set([
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "overflow",
  "overflow-x",
  "overflow-y",
  "display",
  "position",
]);

function extractPreservedBodyStyle(rawStyle: string | null): string {
  return (rawStyle || "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const colon = part.indexOf(":");
      if (colon < 0) return false;
      const prop = part.slice(0, colon).trim().toLowerCase();
      return !BODY_FRAMING_STYLE_KEYS.has(prop);
    })
    .join("; ");
}

function hasBodyBackgroundToken(classAttr?: string, styleAttr?: string): boolean {
  if (styleAttr && /\bbackground(?:-color|-image)?\s*:/i.test(styleAttr)) return true;
  if (
    classAttr &&
    /(?:^|\s)bg-(?!clip-|origin-|repeat|no-repeat|cover|contain|center|top|bottom|left|right|fixed|local|scroll)/i.test(
      classAttr,
    )
  ) {
    return true;
  }
  return false;
}

export function parsePresentationDeck(
  rawHtml: string,
  fallbackTitle?: string,
  locale?: string | null,
): LoomPresentationDeck {
  const resolvedFallbackTitle =
    fallbackTitle ?? pickLocaleText(locale, "未命名演示", "Untitled Presentation");
  const defaultBody = getDefaultBlankSlideBody(locale);
  if (typeof DOMParser === "undefined") {
    return {
      title: resolvedFallbackTitle,
      headMarkup: '<script src="/windcraft/editor/vendor/tailwindcss.js"></script>',
      aspectRatio: "16:9",
      slides: [createBlankSlide(0, rawHtml, "", locale)],
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml || "", "text/html");
  const title = doc.title?.trim() || resolvedFallbackTitle;
  const aspectRatio = resolveAspectRatioId(doc);
  const headMarkup = collectHeadMarkup(doc);
  const candidates = detectSlideElements(doc);
  const bodyScripts = collectBodyScripts(doc, candidates);

  const htmlClassAttr = (doc.documentElement.getAttribute("class") || "").trim();
  const htmlStyleAttr = extractPreservedBodyStyle(doc.documentElement.getAttribute("style"));
  const htmlThemeAttr = (doc.documentElement.getAttribute("data-theme") || "").trim();
  const bodyClassAttr = (doc.body.getAttribute("class") || "").trim();
  const bodyStyleAttr = extractPreservedBodyStyle(doc.body.getAttribute("style"));

  if (candidates.length > 0) {
    let stageClassAttr = "";
    let stageStyleAttr = "";
    let hasDeckStage = false;
    const commonParent = candidates[0]?.parentElement ?? null;
    if (
      commonParent &&
      commonParent !== doc.body &&
      candidates.every((el) => el.parentElement === commonParent)
    ) {
      const stageTokens = (commonParent.getAttribute("class") || "").split(/\s+/).filter(Boolean);
      hasDeckStage = stageTokens.includes("loom-deck-stage") && hasAuthoredDeckStageCss(headMarkup);
      stageClassAttr = stageTokens.filter((token) => token !== "loom-deck-stage").join(" ");
      stageStyleAttr = (commonParent.getAttribute("style") || "")
        .replace(/\b(?:width|height|transform)\s*:[^;]+;?/gi, "")
        .trim();
    }

    const rawSlideKeys = candidates.map((el) => el.getAttribute("data-loom-slide")?.trim() || "");
    const hasClobberedDuplicateOnes =
      candidates.length > 1 &&
      rawSlideKeys.every((k) => k === "1") &&
      (/\[data-loom-slide=["']?2["']?\]/i.test(headMarkup) ||
        /data-loom-slide-css=["']?2["']?/i.test(headMarkup));

    const slides = candidates.map((el, index) => {
      const explicitId = el.getAttribute("data-slide-id")?.trim();
      const explicitTitle =
        el.getAttribute("data-slide-title")?.trim() || el.getAttribute("aria-label")?.trim();
      const rawSlideKey = rawSlideKeys[index];
      const loomSlideAttr = hasClobberedDuplicateOnes
        ? String(index + 1)
        : rawSlideKey || el.getAttribute("data-slide")?.trim() || String(index + 1);
      const rawClass = (el.getAttribute("class") || "")
        .split(/\s+/)
        .filter((token) => token && !TRANSIENT_SLIDE_STATE_CLASSES.has(token))
        .join(" ");
      const rawStyle = (el.getAttribute("style") || "")
        .replace(/display\s*:\s*none\s*;?/gi, "")
        .replace(/transform\s*:[^;]+;?/gi, "")
        .trim();
      const notes = readSpeakerNotes(el);
      const clone = el.cloneNode(true);
      if (clone instanceof Element) {
        stripNavigationChrome(clone);
      }
      let bodyHtml = "";
      if (clone instanceof Element) {
        const onlyChild = clone.children.length === 1 ? clone.firstElementChild : null;
        const onlyChildClasses = onlyChild
          ? (onlyChild.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean)
          : [];
        const isSyntheticNeutralRoot =
          Boolean(onlyChild) &&
          onlyChild!.tagName.toLowerCase() === "div" &&
          onlyChild!.hasAttribute("data-loom-slide-root") &&
          !onlyChild!.getAttribute("style")?.trim() &&
          onlyChildClasses.every((token) => token === "h-full" || token === "w-full");
        bodyHtml = isSyntheticNeutralRoot ? onlyChild!.innerHTML.trim() : clone.innerHTML.trim();
      }
      return {
        id: explicitId || createSlideId(index),
        title: inferSlideTitle(el, index, explicitTitle, locale),
        bodyHtml: bodyHtml || defaultBody,
        styleAttr: rawStyle,
        classAttr: rawClass,
        notes,
        loomSlideAttr,
      };
    });
    return {
      title,
      headMarkup,
      aspectRatio,
      ...(htmlClassAttr ? { htmlClassAttr } : {}),
      ...(htmlStyleAttr ? { htmlStyleAttr } : {}),
      ...(htmlThemeAttr ? { htmlThemeAttr } : {}),
      ...(bodyClassAttr ? { bodyClassAttr } : {}),
      ...(bodyStyleAttr ? { bodyStyleAttr } : {}),
      ...(stageClassAttr ? { stageClassAttr } : {}),
      ...(stageStyleAttr ? { stageStyleAttr } : {}),
      ...(hasDeckStage ? { hasDeckStage: true } : {}),
      ...(bodyScripts.length > 0 ? { bodyScripts } : {}),
      slides,
    };
  }

  const bodyClone = doc.body.cloneNode(true);
  if (bodyClone instanceof Element) {
    const notes = readSpeakerNotes(doc.body);
    stripNavigationChrome(bodyClone);
    const bodyHtml = bodyClone.innerHTML.trim() || defaultBody;
    return {
      title,
      headMarkup,
      aspectRatio,
      slides: [
        {
          id: createSlideId(0),
          title: inferSlideTitle(bodyClone, 0, null, locale),
          bodyHtml,
          styleAttr: (doc.body.getAttribute("style") || "").trim(),
          classAttr: (doc.body.getAttribute("class") || "").trim(),
          notes,
        },
      ],
    };
  }

  return {
    title,
    headMarkup,
    aspectRatio,
    slides: [createBlankSlide(0, DEFAULT_BLANK_SLIDE_BODY, "", locale)],
  };
}

function formatPreservedHtmlAttrs(
  deck: Pick<LoomPresentationDeck, "htmlClassAttr" | "htmlStyleAttr" | "htmlThemeAttr">,
): string {
  const parts: string[] = [];
  if (deck.htmlClassAttr) parts.push(`class="${escapeAttr(deck.htmlClassAttr)}"`);
  if (deck.htmlThemeAttr) parts.push(`data-theme="${escapeAttr(deck.htmlThemeAttr)}"`);
  if (deck.htmlStyleAttr) parts.push(`style="${escapeAttr(deck.htmlStyleAttr)}"`);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function buildSingleSlideDocument(
  deck: Pick<
    LoomPresentationDeck,
    | "headMarkup"
    | "aspectRatio"
    | "htmlClassAttr"
    | "htmlStyleAttr"
    | "htmlThemeAttr"
    | "bodyClassAttr"
    | "bodyStyleAttr"
    | "stageClassAttr"
    | "stageStyleAttr"
    | "hasDeckStage"
    | "bodyScripts"
  >,
  slide: LoomPresentationSlide,
  options?: BuildSingleSlideDocumentOptions,
): string {
  const isPresent = options?.mode === "present";
  const { width, height } = getPresentationAspectRatio(deck.aspectRatio);
  const sizedBody = resizeSlideBodyHtml(slide.bodyHtml, width, height);
  const hasRootWrapper = /data-loom-slide-root\s*=/.test(sizedBody);
  const activeClasses = resolveDeckActiveClasses(deck.headMarkup);
  // In Present mode, defer adding active classes by one animation frame so CSS entry transitions
  // and `.loom-slide.is-active` / `.active` animations actually trigger on every slide change.
  const rootClass = isPresent
    ? ["loom-slide", slide.classAttr].filter(Boolean).join(" ")
    : ["loom-slide", ...activeClasses, slide.classAttr].filter(Boolean).join(" ");
  const extraStyle = slide.styleAttr ? `${escapeAttr(slide.styleAttr)};` : "";
  const slideKey = slide.loomSlideAttr?.trim() || "1";
  const slideContent = hasRootWrapper
    ? `<section data-loom-slide="${escapeAttr(slideKey)}" data-slide="${escapeAttr(slideKey)}" data-loom-slide-shell="1" class="${escapeAttr(rootClass)}" style="width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;position:relative;inset:auto;${extraStyle}">${sizedBody}</section>`
    : `<div data-loom-slide="${escapeAttr(slideKey)}" data-slide="${escapeAttr(slideKey)}" data-loom-slide-root="1" data-loom-slide-wrapper="1" class="${escapeAttr(rootClass)}" style="width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;position:relative;inset:auto;${extraStyle}">${sizedBody}</div>`;
  const includeDeckStage = Boolean(deck.hasDeckStage || hasAuthoredDeckStageCss(deck.headMarkup));
  const stageClasses = [includeDeckStage ? "loom-deck-stage" : "", deck.stageClassAttr]
    .filter(Boolean)
    .join(" ");
  const hasStage = Boolean(stageClasses || deck.stageStyleAttr);
  const stageClassAttr = stageClasses ? ` class="${escapeAttr(stageClasses)}"` : "";
  const stageStyle = deck.stageStyleAttr ? `${escapeAttr(deck.stageStyleAttr)};` : "";
  const inner = hasStage
    ? `<div data-loom-slide-stage="1"${stageClassAttr} style="width:${width}px;height:${height}px;position:relative;overflow:hidden;box-sizing:border-box;${stageStyle}">${slideContent}</div>`
    : slideContent;

  const htmlExtraAttrs = formatPreservedHtmlAttrs(deck);
  const bodyClass = deck.bodyClassAttr ? ` class="${escapeAttr(deck.bodyClassAttr)}"` : "";
  const bodyCustomStyle = deck.bodyStyleAttr ? `${escapeAttr(deck.bodyStyleAttr)};` : "";
  const canvasStyleRules = isPresent
    ? `
    :where(html, body) {
      background: #ffffff;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      display: block;
    }
    [data-loom-slide-stage],
    [data-loom-slide-shell],
    [data-loom-slide-root] {
      width: ${width}px;
      height: ${height}px;
      box-sizing: border-box;
    }
    [data-loom-slide-stage] {
      position: relative !important;
      display: block !important;
      margin: 0 !important;
      box-shadow: none !important;
    }
    @keyframes loomPresentSlideFade {
      from {
        opacity: 0.01;
        transform: translate3d(0, 6px, 0);
      }
      to {
        opacity: 1;
        transform: translate3d(0, 0, 0);
      }
    }
    :where([data-loom-slide-shell], [data-loom-slide-root]) {
      position: relative;
      inset: auto;
      display: block;
      animation: loomPresentSlideFade 260ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    :where([data-loom-present-entered="1"]) {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }
    @media (prefers-reduced-motion: reduce) {
      :where([data-loom-slide-shell], [data-loom-slide-root]) {
        animation: none;
      }
    }`
    : `
    :where(html, body) {
      background: #ffffff;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      display: block;
    }
    [data-loom-slide-stage],
    [data-loom-slide-shell],
    [data-loom-slide-root] {
      width: ${width}px;
      height: ${height}px;
      box-sizing: border-box;
    }
    [data-loom-slide-stage] {
      position: relative !important;
      display: block !important;
      margin: 0 !important;
      transform: none !important;
      transition: none !important;
      box-shadow: none !important;
    }
    [data-loom-slide-shell],
    [data-loom-slide-root] {
      position: relative !important;
      inset: auto !important;
      opacity: 1 !important;
      visibility: visible !important;
      clip-path: none !important;
      pointer-events: auto !important;
      transform: none !important;
      transition: none !important;
      box-shadow: none !important;
    }
    :where([data-loom-slide-shell], [data-loom-slide-root]) {
      display: block;
    }
    .loom-slide [data-loom-anim] {
      animation: none !important;
      opacity: 1 !important;
      transform: none !important;
    }
    .loom-hud,
    [data-loom-hud],
    .loom-deck-controls,
    .loom-deck-nav,
    .loom-slide-hud,
    [data-loom-deck-controls] {
      display: none !important;
    }`;

  const presentScripts = isPresent
    ? [
        `<script data-loom-present-motion="1">
(function () {
  var el = document.querySelector("[data-loom-slide-shell], [data-loom-slide-root]");
  if (!el) return;
  var activeClasses = ${JSON.stringify(activeClasses)};
  function activate() {
    for (var i = 0; i < activeClasses.length; i++) {
      el.classList.add(activeClasses[i]);
    }
    el.setAttribute("data-loom-present-entered", "1");
    try {
      window.dispatchEvent(new CustomEvent("loom:slide-enter", { detail: { slide: el } }));
    } catch (e) {}
  }
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    activate();
    return;
  }
  void el.offsetWidth;
  requestAnimationFrame(function () {
    requestAnimationFrame(activate);
  });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "PageDown" || e.key === "PageUp") {
      try {
        window.parent.postMessage({ type: "loom-slide-keydown", key: e.key }, "*");
      } catch (err) {}
    }
  });
})();
</script>`,
        ...(deck.bodyScripts ?? []),
      ].join("\n")
    : "";

  const baseTag = options?.baseHref?.trim()
    ? `\n  <base href="${escapeAttr(options.baseHref.trim())}" />`
    : "";

  return `<!DOCTYPE html>
<html lang="zh-CN"${htmlExtraAttrs}>
<head>
  <meta charset="utf-8" />${baseTag}
  ${deck.headMarkup}
  <style data-loom-slide-canvas="1">${canvasStyleRules}
  </style>
</head>
<body${bodyClass} style="${bodyCustomStyle}margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;display:block;">
${inner}${presentScripts ? `\n${presentScripts}` : ""}
</body>
</html>`;
}

const WRAPPER_STYLE_KEYS = new Set([
  "width",
  "height",
  "box-sizing",
  "overflow",
  "position",
  "inset",
]);

export function extractSlideFromSingleDocument(
  slideDocHtml: string,
  previous: LoomPresentationSlide,
  index: number,
  locale?: string | null,
): LoomPresentationSlide {
  if (typeof DOMParser === "undefined") {
    return { ...previous, bodyHtml: slideDocHtml };
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(slideDocHtml, "text/html");
  for (const el of Array.from(doc.querySelectorAll("[data-loom-slide-canvas]"))) {
    el.remove();
  }
  const stageEl =
    doc.body.children.length === 1 &&
    doc.body.firstElementChild?.hasAttribute("data-loom-slide-stage")
      ? doc.body.firstElementChild
      : null;
  const containerEl = stageEl ?? doc.body;
  const rootEl = containerEl.firstElementChild;
  let bodyHtml = containerEl.innerHTML.trim();
  let classAttr = previous.classAttr;
  let styleAttr = previous.styleAttr;
  let loomSlideAttr = previous.loomSlideAttr;

  const extractCleanWrapperClass = (el: Element): string =>
    (el.getAttribute("class") || "")
      .split(/\s+/)
      .filter((token) => token && !TRANSIENT_SLIDE_STATE_CLASSES.has(token))
      .join(" ");

  const extractCleanWrapperStyle = (el: Element): string =>
    (el.getAttribute("style") || "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => {
        if (!part) return false;
        const colon = part.indexOf(":");
        if (colon < 0) return false;
        const prop = part.slice(0, colon).trim().toLowerCase();
        return !WRAPPER_STYLE_KEYS.has(prop);
      })
      .join("; ");

  if (rootEl && containerEl.children.length === 1 && rootEl.hasAttribute("data-loom-slide-shell")) {
    bodyHtml = rootEl.innerHTML.trim();
    classAttr = extractCleanWrapperClass(rootEl);
    styleAttr = extractCleanWrapperStyle(rootEl);
    loomSlideAttr = rootEl.getAttribute("data-loom-slide")?.trim() || previous.loomSlideAttr;
  } else if (
    rootEl &&
    containerEl.children.length === 1 &&
    rootEl.hasAttribute("data-loom-slide-root")
  ) {
    if (rootEl.hasAttribute("data-loom-slide-wrapper")) {
      bodyHtml = rootEl.innerHTML.trim();
      classAttr = extractCleanWrapperClass(rootEl);
      styleAttr = extractCleanWrapperStyle(rootEl);
      loomSlideAttr = rootEl.getAttribute("data-loom-slide")?.trim() || previous.loomSlideAttr;
    } else {
      bodyHtml = rootEl.outerHTML.trim();
      classAttr = "";
      styleAttr = "";
    }
  }

  return {
    id: previous.id,
    title: inferSlideTitle(containerEl, index, null, locale),
    bodyHtml: bodyHtml || getDefaultBlankSlideBody(locale),
    classAttr,
    styleAttr,
    notes: previous.notes,
    ...(loomSlideAttr ? { loomSlideAttr } : {}),
  };
}

export function buildPrintableDeckHtml(deck: LoomPresentationDeck, locale?: string | null): string {
  const safeSlides =
    deck.slides.length > 0 ? deck.slides : [createBlankSlide(0, undefined, "", locale)];
  const { width, height } = getPresentationAspectRatio(deck.aspectRatio);
  const includeDeckStage = Boolean(deck.hasDeckStage || hasAuthoredDeckStageCss(deck.headMarkup));
  const pages = safeSlides
    .map((slide, index) => {
      const sizedBody = resizeSlideBodyHtml(slide.bodyHtml, width, height);
      const hasRootWrapper = /data-loom-slide-root\s*=/.test(sizedBody);
      const cls = [
        "loom-print-slide",
        includeDeckStage ? "loom-deck-stage" : "",
        deck.stageClassAttr,
        slide.classAttr,
      ]
        .filter(Boolean)
        .join(" ");
      const inner = hasRootWrapper
        ? sizedBody
        : `<div data-loom-slide-root="1" class="h-full w-full">${sizedBody}</div>`;
      const combinedStyle = [deck.stageStyleAttr, slide.styleAttr].filter(Boolean).join("; ");
      const styleAttr = combinedStyle ? ` style="${escapeAttr(combinedStyle)}"` : "";
      const slideKey = slide.loomSlideAttr?.trim() || String(index + 1);
      return `<section class="${escapeAttr(cls)}" data-loom-slide="${escapeAttr(slideKey)}" data-slide="${escapeAttr(slideKey)}"${styleAttr}>${inner}</section>`;
    })
    .join("\n");

  const hasBodyBg = hasBodyBackgroundToken(deck.bodyClassAttr, deck.bodyStyleAttr);
  const htmlExtraAttrs = formatPreservedHtmlAttrs(deck);
  const bodyClass = deck.bodyClassAttr ? ` class="${escapeAttr(deck.bodyClassAttr)}"` : "";
  const bodyStyleAttr = deck.bodyStyleAttr ? ` style="${escapeAttr(deck.bodyStyleAttr)}"` : "";
  const docLang = isZhLocale(locale) ? "zh-CN" : "en";
  return `<!DOCTYPE html>
<html lang="${docLang}"${htmlExtraAttrs}>
<head>
  <meta charset="UTF-8" />
  <title>${escapeText(deck.title || pickLocaleText(locale, "未命名演示", "Untitled Presentation"))}</title>
  ${deck.headMarkup}
  <style data-loom-print-runtime="1">
    @page {
      size: ${(width / 96).toFixed(4)}in ${(height / 96).toFixed(4)}in;
      margin: 0;
    }
    :where(html, body) {
      background: #ffffff;
    }
    html, body {
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .loom-print-slide {
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
      box-sizing: border-box;
      position: relative;
      display: block !important;
      margin: 0 !important;
      transform: none !important;
      box-shadow: none !important;
      ${includeDeckStage || deck.stageClassAttr || deck.stageStyleAttr || hasBodyBg ? "" : "background: #ffffff;"}
    }
    .loom-print-slide:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    [data-loom-slide-root] {
      width: ${width}px;
      height: ${height}px;
      box-sizing: border-box;
      position: relative !important;
      inset: auto !important;
      opacity: 1 !important;
      visibility: visible !important;
      clip-path: none !important;
      transform: none !important;
      transition: none !important;
    }
  </style>
</head>
<body${bodyClass}${bodyStyleAttr}>
${pages}
</body>
</html>`;
}

export function serializePresentationDeck(
  deck: LoomPresentationDeck,
  locale?: string | null,
): string {
  const safeSlides =
    deck.slides.length > 0 ? deck.slides : [createBlankSlide(0, undefined, "", locale)];
  const total = safeSlides.length;
  const ratio = getPresentationAspectRatio(deck.aspectRatio);
  const { width, height } = ratio;
  const docLang = isZhLocale(locale) ? "zh-CN" : "en";
  const controlsAria = pickLocaleText(locale, "幻灯片控制", "Slide controls");
  const prevLabel = pickLocaleText(locale, "上一页", "Previous");
  const nextLabel = pickLocaleText(locale, "下一页", "Next");

  const activeClasses = resolveDeckActiveClasses(deck.headMarkup);
  const hasBodyBg = hasBodyBackgroundToken(deck.bodyClassAttr, deck.bodyStyleAttr);
  const bodyClass = deck.bodyClassAttr ? ` class="${escapeAttr(deck.bodyClassAttr)}"` : "";
  const bodyStyleAttr = deck.bodyStyleAttr ? ` style="${escapeAttr(deck.bodyStyleAttr)}"` : "";
  const hasStageBackground = Boolean(
    deck.stageClassAttr ||
      deck.stageStyleAttr ||
      deck.hasDeckStage ||
      hasAuthoredDeckStageCss(deck.headMarkup) ||
      hasBodyBg,
  );
  const slideSections = safeSlides
    .map((slide, index) => {
      const sizedBody = resizeSlideBodyHtml(slide.bodyHtml, width, height);
      const hasRootWrapper = /data-loom-slide-root\s*=/.test(sizedBody);
      const cls = [
        deck.stageClassAttr,
        "loom-slide",
        ...(index === 0 ? activeClasses : []),
        slide.classAttr,
      ]
        .filter(Boolean)
        .join(" ");
      const content = hasRootWrapper
        ? sizedBody
        : `<div data-loom-slide-root="1" class="h-full w-full">${sizedBody}</div>`;
      const combinedStyle = [deck.stageStyleAttr, slide.styleAttr].filter(Boolean).join("; ");
      const styleAttr = combinedStyle ? ` style="${escapeAttr(combinedStyle)}"` : "";
      const notesAttr = slide.notes ? ` data-speaker-notes="${escapeAttr(slide.notes)}"` : "";
      const slideKey = slide.loomSlideAttr?.trim() || String(index + 1);
      return `    <section class="${escapeAttr(cls)}" data-loom-slide="${escapeAttr(slideKey)}" data-slide="${escapeAttr(slideKey)}" data-slide-id="${escapeAttr(slide.id)}" data-slide-title="${escapeAttr(slide.title)}"${notesAttr}${styleAttr}>
      ${content}
    </section>`;
    })
    .join("\n\n");

  const htmlExtraAttrs = formatPreservedHtmlAttrs(deck);
  return `<!DOCTYPE html>
<html lang="${docLang}"${htmlExtraAttrs}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="loom-presentation-ratio" content="${ratio.id}" />
  <title>${escapeText(deck.title || pickLocaleText(locale, "未命名演示", "Untitled Presentation"))}</title>
  ${deck.headMarkup}
  <style data-loom-deck-runtime="1">
    :where(html, body) {
      background: #141414;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    .loom-deck-stage {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .loom-slide {
      display: none;
      width: ${width}px;
      height: ${height}px;
      flex: none;
      overflow: hidden;
      ${hasStageBackground ? "" : "background: #ffffff;"}
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.36);
      transform-origin: center center;
    }
    .loom-slide.is-active {
      display: block;
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      clip-path: none;
    }
    .loom-deck-controls {
      position: fixed;
      right: 20px;
      bottom: 18px;
      z-index: 40;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 9999px;
      background: rgba(24, 24, 27, 0.78);
      color: #ffffff;
      font-size: 12px;
      backdrop-filter: blur(10px);
    }
    .loom-deck-controls button {
      border: 0;
      background: transparent;
      color: #ffffff;
      cursor: pointer;
      padding: 4px 10px;
      border-radius: 9999px;
      font: inherit;
    }
    .loom-deck-controls button:hover {
      background: rgba(255, 255, 255, 0.14);
    }
  </style>
</head>
<body${bodyClass}${bodyStyleAttr}>
  <main class="loom-deck-stage">
${slideSections}
  </main>

  <nav class="loom-deck-controls" aria-label="${controlsAria}">
    <button type="button" data-deck-prev aria-label="${prevLabel}">${prevLabel}</button>
    <span data-deck-counter>1 / ${total}</span>
    <button type="button" data-deck-next aria-label="${nextLabel}">${nextLabel}</button>
  </nav>

  <script data-loom-deck-runtime="1">
    (function () {
      var slides = Array.prototype.slice.call(document.querySelectorAll(".loom-slide"));
      if (!slides.length) return;
      var index = Math.max(0, slides.findIndex(function (s) { return s.classList.contains("is-active"); }));
      var counter = document.querySelector("[data-deck-counter]");
      function fitSlides() {
        var vw = window.innerWidth || ${width};
        var vh = window.innerHeight || ${height};
        var scale = Math.min(vw / ${width}, vh / ${height});
        slides.forEach(function (s) { s.style.transform = "scale(" + scale + ")"; });
      }
      var activeClasses = ${JSON.stringify(activeClasses)};
      function show(next) {
        index = Math.max(0, Math.min(slides.length - 1, next));
        slides.forEach(function (s, i) {
          var on = i === index;
          activeClasses.forEach(function (cls) { s.classList.toggle(cls, on); });
        });
        if (counter) counter.textContent = (index + 1) + " / " + slides.length;
      }
      var prevBtn = document.querySelector("[data-deck-prev]");
      var nextBtn = document.querySelector("[data-deck-next]");
      if (prevBtn) prevBtn.addEventListener("click", function () { show(index - 1); });
      if (nextBtn) nextBtn.addEventListener("click", function () { show(index + 1); });
      window.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") show(index + 1);
        else if (e.key === "ArrowLeft" || e.key === "PageUp") show(index - 1);
      });
      window.addEventListener("resize", fitSlides);
      fitSlides();
      show(index);
    })();
  </script>${deck.bodyScripts && deck.bodyScripts.length > 0 ? `\n${deck.bodyScripts.join("\n")}` : ""}
</body>
</html>
`;
}
