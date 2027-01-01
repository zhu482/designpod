/**
 * Single-File HTML Embedded SPEC & 3-Director Slot Contract.
 *
 * Keeps the entire webpage generation flow anchored on ONE HTML file (`page.html`):
 * - An invisible `<!-- DP_DESIGN_PLAN ... -->` header comment written at the start of the
 *   streaming pass captures overall tone, anti-goals, section rhythm, and director switches.
 * - Real `:root` CSS tokens, image slots, `data-loom-motion-tier="signature"` sections, and
 *   `data-loom-svg-slot` placeholders are extracted directly from the streamed HTML so Stage 3
 *   specialist directors (Visual / Motion / Precision SVG) work against the real layout with
 *   zero blind guessing and zero duplicate intermediate files.
 */

import type { LoomMediaCapabilities } from "@designpod/studio-engine/web-design";
import type { StreamingHtmlImageSlot } from "../loom-design/streaming-image-slots.js";
import {
  extractDeclaredImageSlotsFromHtml,
  normalizeImageAspectRatio,
} from "../loom-design/streaming-image-slots.js";

export interface EmbeddedDirectorSwitches {
  readonly visual?: boolean | undefined;
  readonly motion?: boolean | undefined;
  readonly svg?: boolean | undefined;
}

export interface EmbeddedHtmlDesignSpec {
  readonly rawComment: string;
  readonly tone: string;
  readonly antiGoals: string;
  readonly rhythmLines: readonly string[];
  readonly directors: EmbeddedDirectorSwitches;
}

export interface DeclaredWebpageSvgSlot {
  readonly slot: string;
  readonly aspectRatio: string;
  readonly brief: string;
  readonly sectionId?: string | undefined;
  readonly sectionHeading?: string | undefined;
  readonly sectionHtml?: string | undefined;
  readonly surfacePolarity?: "light" | "dark" | "auto" | undefined;
  readonly surfaceColorHint?: string | undefined;
  readonly outerStart: number;
  readonly outerEnd: number;
  readonly innerStart: number;
  readonly innerEnd: number;
}

export interface AuthoredSvgMotionManifest {
  readonly slot: string;
  readonly viewBox?: string | undefined;
  readonly partIds: readonly string[];
  readonly layerNames: readonly string[];
  readonly drawPathCount: number;
}

export interface PageSectionOverview {
  readonly index: number;
  readonly sectionId: string;
  readonly tag: "section" | "footer";
  readonly heading: string;
  readonly motionTier: "signature" | "static" | "unset";
  readonly mediaStage?: string | undefined;
  readonly imageSlotIds: readonly string[];
  readonly svgSlotIds: readonly string[];
  readonly videoSlotIds: readonly string[];
  readonly hasPairedRefSlot: boolean;
  readonly hasCutoutLayer: boolean;
  readonly textLength: number;
}

export interface SignatureMotionSectionSlice {
  readonly sectionId: string;
  readonly sectionLabel: string;
  readonly heading: string;
  readonly html: string;
  readonly start: number;
  readonly end: number;
  readonly requiredImageSlotIds: readonly string[];
  readonly requiredSvgSlotIds: readonly string[];
  readonly requiredVideoSlotIds: readonly string[];
  readonly mediaStage?: string | undefined;
  readonly hasPairedRefSlot: boolean;
  readonly hasCutoutLayer: boolean;
  readonly hasVideoSlot: boolean;
  readonly imageSlotCount: number;
  readonly svgSlotCount: number;
}

export interface EnrichedImageSlotContext {
  readonly slotSpec: StreamingHtmlImageSlot;
  readonly placement?: string | undefined;
  readonly fusion?: string | undefined;
  readonly intent?: string | undefined;
  readonly mediaStage?: string | undefined;
  readonly layerRole?: string | undefined;
  readonly refSlot?: string | undefined;
  readonly sectionHeading?: string | undefined;
}

const DP_DESIGN_PLAN_RE = /<!--\s*DP_DESIGN_PLAN\b([\s\S]*?)-->/i;

function parseBoolToken(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase();
  if (clean === "true" || clean === "yes" || clean === "1" || clean === "on") return true;
  if (clean === "false" || clean === "no" || clean === "0" || clean === "off") return false;
  return undefined;
}

function readAttr(attrs: string, ...names: readonly string[]): string | undefined {
  for (const name of names) {
    const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
    const val = m ? (m[1] ?? m[2]) : undefined;
    if (val?.trim()) return val.trim();
  }
  return undefined;
}

function stripTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findNearestSectionHeading(html: string, pos: number): string | undefined {
  const windowStart = Math.max(0, pos - 2400);
  const before = html.slice(windowStart, pos);
  const lastSectionIdx = before.lastIndexOf("<section");
  const scoped = lastSectionIdx >= 0 ? before.slice(lastSectionIdx) : before;
  const headingMatches = [...scoped.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)];
  const last = headingMatches[headingMatches.length - 1];
  const text = last?.[1] ? stripTags(last[1]) : "";
  return text ? text.slice(0, 80) : undefined;
}

/**
 * Parses the optional `<!-- DP_DESIGN_PLAN ... -->` embedded comment at the top of the HTML.
 * Tolerant of both Chinese and English field labels so minor phrasing drift never breaks routing.
 */
export function parseEmbeddedHtmlDesignSpec(html: string): EmbeddedHtmlDesignSpec | undefined {
  if (!html) return undefined;
  const match = DP_DESIGN_PLAN_RE.exec(html);
  if (!match?.[1]) return undefined;

  const body = match[1].trim();
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let tone = "";
  let antiGoals = "";
  const rhythmLines: string[] = [];
  let visual: boolean | undefined;
  let motion: boolean | undefined;
  let svg: boolean | undefined;
  let inRhythmBlock = false;

  for (const line of lines) {
    const toneMatch = /^(?:风格基调|格调与氛围|格调|tone)\s*[:：]\s*(.+)$/i.exec(line);
    if (toneMatch?.[1]) {
      tone = toneMatch[1].trim();
      inRhythmBlock = false;
      continue;
    }
    const antiMatch = /^(?:绝对忌讳|忌讳|禁区|anti[-_ ]?goals?)\s*[:：]\s*(.+)$/i.exec(line);
    if (antiMatch?.[1]) {
      antiGoals = antiMatch[1].trim();
      inRhythmBlock = false;
      continue;
    }
    const dirMatch = /^(?:派出导演|导演开关|directors?)\s*[:：]\s*(.+)$/i.exec(line);
    if (dirMatch?.[1]) {
      const val = dirMatch[1];
      visual = parseBoolToken(/\bvisual\s*[:=]\s*([a-z0-9]+)/i.exec(val)?.[1]) ?? visual;
      motion = parseBoolToken(/\bmotion\s*[:=]\s*([a-z0-9]+)/i.exec(val)?.[1]) ?? motion;
      svg = parseBoolToken(/\bsvg\s*[:=]\s*([a-z0-9]+)/i.exec(val)?.[1]) ?? svg;
      inRhythmBlock = false;
      continue;
    }
    if (/^(?:节奏分工|分块节奏|节奏|sections?|rhythm)\s*[:：]?$/i.test(line)) {
      inRhythmBlock = true;
      continue;
    }
    if (inRhythmBlock || /^[-*•]\s*/.test(line)) {
      rhythmLines.push(line.replace(/^[-*•]\s*/, "").trim());
    }
  }

  return {
    rawComment: match[0],
    tone,
    antiGoals,
    rhythmLines,
    directors: { visual, motion, svg },
  };
}

/**
 * Extracts the complete `:root { ... }` CSS custom properties block from `<style>` in the HTML
 * so Visual, Motion, and Precision SVG directors strictly inherit every exact token without truncation.
 */
export function extractRootCssTokensBlock(html: string): string | undefined {
  if (!html) return undefined;
  const styleMatches = html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi);
  for (const match of styleMatches) {
    const css = match[1] ?? "";
    const rootMatch = /:root\s*\{[\s\S]*?\}/i.exec(css);
    if (rootMatch?.[0]) {
      return rootMatch[0].trim();
    }
  }
  return undefined;
}

/**
 * Finds the matching closing tag index for an opening element while respecting nested tags
 * of the same tag name. Returns `{ innerEnd, outerEnd }` or `null` if unbalanced.
 */
/** Matches any HTML attribute sequence safely even when quoted attribute values contain `>`. */
const HTML_ATTRS_PATTERN = `(?:[^>"']|"[^"]*"|'[^']*')*`;

function findBalancedClosingTag(
  html: string,
  tagName: string,
  contentStart: number,
): { readonly innerEnd: number; readonly outerEnd: number } | null {
  const tokenRe = new RegExp(`<(\\/)?${tagName}\\b${HTML_ATTRS_PATTERN}>`, "gi");
  tokenRe.lastIndex = contentStart;
  let depth = 1;
  while (true) {
    const m = tokenRe.exec(html);
    if (!m) return null;
    const isClosing = Boolean(m[1]);
    const isSelfClosing = !isClosing && /\/\s*>$/.test(m[0]);
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return { innerEnd: m.index, outerEnd: m.index + m[0].length };
      }
    } else if (!isSelfClosing) {
      depth += 1;
    }
  }
}

function hexToLuminance(hexRaw: string): number | undefined {
  const clean = hexRaw.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.length === 6
        ? clean
        : "";
  if (!/^[0-9a-f]{6}$/i.test(full)) return undefined;
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function parseRootCssVarMap(html: string): Map<string, string> {
  const map = new Map<string, string>();
  const rootBlock = extractRootCssTokensBlock(html);
  if (!rootBlock) return map;
  for (const m of rootBlock.matchAll(/(--[a-z0-9-_]+)\s*:\s*([^;}\n]+)/gi)) {
    const k = m[1]?.trim();
    const v = m[2]?.trim();
    if (k && v) map.set(k.toLowerCase(), v);
  }
  return map;
}

function resolveCssColorHex(
  rawValue: string,
  rootVars: ReadonlyMap<string, string>,
): string | undefined {
  const trimmed = rawValue.trim();
  const hexMatch = /#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(trimmed);
  if (hexMatch) return hexMatch[0];
  const varMatch = /var\(\s*(--[a-z0-9-_]+)/i.exec(trimmed);
  if (varMatch?.[1]) {
    const resolved = rootVars.get(varMatch[1].toLowerCase());
    if (resolved) {
      const resolvedHex = /#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(resolved);
      if (resolvedHex) return resolvedHex[0];
    }
  }
  if (/\b(?:white|ivory|snow|linen)\b/i.test(trimmed)) return "#FFFFFF";
  if (/\b(?:black)\b/i.test(trimmed)) return "#000000";
  return undefined;
}

function findCssBackgroundForSelectors(
  styleText: string,
  selectors: readonly string[],
  rootVars: ReadonlyMap<string, string>,
): string | undefined {
  if (!styleText || selectors.length === 0) return undefined;
  for (const sel of selectors) {
    const escaped = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ruleRe = new RegExp(`(?:^|[},\\s])${escaped}\\s*\\{([^}]*)\\}`, "gi");
    for (const m of styleText.matchAll(ruleRe)) {
      const body = m[1] ?? "";
      const bgMatch = /\bbackground(?:-color)?\s*:\s*([^;}\n]+)/i.exec(body);
      if (!bgMatch?.[1]) continue;
      const hex = resolveCssColorHex(bgMatch[1], rootVars);
      if (hex) return hex;
    }
  }
  return undefined;
}

function findEnclosingSectionForPos(
  html: string,
  pos: number,
): {
  readonly sectionId?: string | undefined;
  readonly sectionHtml?: string | undefined;
  readonly sectionStart?: number | undefined;
} {
  const openRe = new RegExp(`<(section|footer)\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  let best:
    | {
        readonly sectionId?: string | undefined;
        readonly sectionHtml: string;
        readonly sectionStart: number;
      }
    | undefined;
  for (const match of html.matchAll(openRe)) {
    if (match.index === undefined) continue;
    const start = match.index;
    if (start > pos) break;
    const tag = (match[1] ?? "section").toLowerCase();
    const attrs = match[2] ?? "";
    const balanced = findBalancedClosingTag(html, tag, start + match[0].length);
    if (!balanced || balanced.outerEnd < pos) continue;
    const sectionId = readAttr(attrs, "id", "data-loom-section");
    best = {
      ...(sectionId ? { sectionId } : {}),
      sectionHtml: html.slice(start, balanced.outerEnd),
      sectionStart: start,
    };
  }
  return best ?? {};
}

function detectSlotSurfacePolarity(
  html: string,
  slotOuterStart: number,
  slotOpenTagAttrs: string,
  sectionStart?: number,
): { readonly polarity: "light" | "dark" | "auto"; readonly hint?: string | undefined } {
  const rootVars = parseRootCssVarMap(html);
  const styleText = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n");

  // Inspect the slot wrapper itself and immediate ancestor open tags inside the same section.
  const scopeStart = sectionStart !== undefined ? sectionStart : Math.max(0, slotOuterStart - 1600);
  const beforeSlice = html.slice(scopeStart, slotOuterStart);
  const openTags = [...beforeSlice.matchAll(/<(section|div|figure|article|aside)\b([^>]*)>/gi)];
  const candidateAttrsList = [
    slotOpenTagAttrs,
    ...openTags
      .slice(-4)
      .reverse()
      .map((m) => m[2] ?? ""),
  ];

  for (const attrs of candidateAttrsList) {
    // 1. Explicit inline background color
    const styleAttr = readAttr(attrs, "style");
    if (styleAttr) {
      const bgMatch = /\bbackground(?:-color)?\s*:\s*([^;]+)/i.exec(styleAttr);
      if (bgMatch?.[1]) {
        const hex = resolveCssColorHex(bgMatch[1], rootVars);
        const lum = hex ? hexToLuminance(hex) : undefined;
        if (lum !== undefined) {
          return {
            polarity: lum >= 0.5 ? "light" : "dark",
            hint: `局部容器行内背景 ${hex}`,
          };
        }
      }
    }

    // 2. Explicit class / id CSS background rule lookup
    const idVal = readAttr(attrs, "id");
    const classAttr = readAttr(attrs, "class") ?? "";
    const classes = classAttr.split(/\s+/).filter(Boolean);
    const selectors = [...(idVal ? [`#${idVal}`] : []), ...classes.map((c) => `.${c}`)];
    const cssHex = findCssBackgroundForSelectors(styleText, selectors, rootVars);
    if (cssHex) {
      const lum = hexToLuminance(cssHex);
      if (lum !== undefined) {
        return {
          polarity: lum >= 0.5 ? "light" : "dark",
          hint: `局部容器样式背景 ${cssHex}`,
        };
      }
    }

    // 3. Explicit utility/semantic light or dark hints
    if (
      /\b(?:bg-white|bg-stone-50|bg-neutral-50|bg-slate-50|bg-zinc-50|blueprint-card|paper-card|light-surface|surface-light)\b/i.test(
        classAttr,
      ) ||
      readAttr(attrs, "data-theme", "data-surface")?.toLowerCase() === "light"
    ) {
      return { polarity: "light", hint: `局部浅色容器语义（${classAttr || "data-theme=light"}）` };
    }
    if (
      /\b(?:bg-black|bg-zinc-950|bg-neutral-950|bg-slate-950|dark-surface|surface-dark)\b/i.test(
        classAttr,
      ) ||
      readAttr(attrs, "data-theme", "data-surface")?.toLowerCase() === "dark"
    ) {
      return { polarity: "dark", hint: `局部暗色容器语义（${classAttr || "data-theme=dark"}）` };
    }
  }

  // 4. Fallback to page-level :root background token luminance
  for (const key of ["--bg", "--background", "--bg-primary", "--surface", "--canvas-bg"]) {
    const val = rootVars.get(key);
    if (!val) continue;
    const hex = resolveCssColorHex(val, rootVars);
    const lum = hex ? hexToLuminance(hex) : undefined;
    if (lum !== undefined) {
      return {
        polarity: lum >= 0.5 ? "light" : "dark",
        hint: `继承整页 ${key}: ${hex}`,
      };
    }
  }

  return { polarity: "auto" };
}

/**
 * Extracts ALL declared `<div|figure|section|aside data-loom-svg-slot="...">` placeholders
 * from the webpage skeleton along with enclosing section HTML and local surface polarity
 * (zero arbitrary slot or brief character caps unless `maxSlots` is explicitly specified).
 */
export function extractDeclaredSvgSlotsFromHtml(
  html: string,
  maxSlots = Number.POSITIVE_INFINITY,
): DeclaredWebpageSvgSlot[] {
  if (!html?.includes("data-loom-svg-slot") || maxSlots <= 0) return [];
  const openRe = new RegExp(`<(div|figure|section|aside)\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  const slots: DeclaredWebpageSvgSlot[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(openRe)) {
    if (slots.length >= maxSlots) break;
    const tagName = (match[1] ?? "div").toLowerCase();
    const attrs = match[2] ?? "";
    const slotId = readAttr(attrs, "data-loom-svg-slot") ?? "";
    if (!slotId || seen.has(slotId)) continue;
    if (match.index === undefined) continue;

    const outerStart = match.index;
    const innerStart = outerStart + match[0].length;
    const balanced = findBalancedClosingTag(html, tagName, innerStart);
    if (!balanced) continue;

    // Skip slots that already hold a complex multi-primitive <svg> (e.g. already hydrated).
    const existingInner = html.slice(innerStart, balanced.innerEnd);
    const existingSvgPrimitives = (
      existingInner.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/gi) ?? []
    ).length;
    if (/<svg\b/i.test(existingInner) && existingSvgPrimitives >= 10) {
      continue;
    }

    seen.add(slotId);
    const aspectRatio = normalizeImageAspectRatio(
      readAttr(attrs, "data-loom-aspect", "data-aspect") ?? "16:9",
    );
    const brief =
      readAttr(attrs, "data-loom-svg-brief", "data-svg-brief", "aria-label", "title") ??
      stripTags(existingInner) ??
      slotId;
    const enclosing = findEnclosingSectionForPos(html, outerStart);
    const surface = detectSlotSurfacePolarity(html, outerStart, attrs, enclosing.sectionStart);
    slots.push({
      slot: slotId,
      aspectRatio,
      brief: brief || slotId,
      ...(enclosing.sectionId ? { sectionId: enclosing.sectionId } : {}),
      sectionHeading: findNearestSectionHeading(html, outerStart),
      ...(enclosing.sectionHtml ? { sectionHtml: enclosing.sectionHtml } : {}),
      surfacePolarity: surface.polarity,
      ...(surface.hint ? { surfaceColorHint: surface.hint } : {}),
      outerStart,
      outerEnd: balanced.outerEnd,
      innerStart,
      innerEnd: balanced.innerEnd,
    });
  }

  return slots;
}

/**
 * Extracts real animatable part IDs (`id="part-..."` / `data-part="..."`), semantic layers
 * (`data-layer="..."`), and `data-draw-path` stroke count from an authored `<svg>` so the
 * Motion Director binds CSS/JS directly to real SVG elements instead of guessing names.
 */
export function extractAuthoredSvgMotionManifest(
  slot: string,
  svg: string,
): AuthoredSvgMotionManifest {
  const vbMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(svg);
  const partIds = [
    ...new Set(
      [
        ...[...svg.matchAll(/\bid\s*=\s*["'](part-[^"']+)["']/gi)].map((m) => m[1]!.trim()),
        ...[...svg.matchAll(/\bdata-part\s*=\s*["']([^"']+)["']/gi)].map((m) => {
          const v = m[1]!.trim();
          return v.startsWith("part-") ? v : `part-${v}`;
        }),
      ].filter(Boolean),
    ),
  ];
  const layerNames = [
    ...new Set(
      [...svg.matchAll(/\bdata-layer\s*=\s*["']([^"']+)["']/gi)]
        .map((m) => m[1]!.trim())
        .filter(Boolean),
    ),
  ];
  const drawPathCount = (svg.match(/\bdata-draw-path\s*=\s*["'](?:1|true)["']/gi) ?? []).length;
  return {
    slot,
    ...(vbMatch?.[1] ? { viewBox: vbMatch[1].trim() } : {}),
    partIds,
    layerNames,
    drawPathCount,
  };
}

/**
 * Replaces the placeholder body of each resolved `data-loom-svg-slot` with its verified `<svg>`.
 * Preserves the outer slot wrapper and `data-loom-svg-slot` attribute intact so surrounding CSS
 * layout, aspect-ratio, and Motion Director hooks never break.
 */
export function injectResolvedSvgSlotsIntoHtml(
  html: string,
  resolvedSvgs: ReadonlyMap<string, string>,
): string {
  if (!html || resolvedSvgs.size === 0 || !html.includes("data-loom-svg-slot")) return html;
  const slots = extractDeclaredSvgSlotsFromHtml(html);
  if (slots.length === 0) return html;

  // Apply replacements from back to front so string indices remain valid.
  let out = html;
  for (let i = slots.length - 1; i >= 0; i -= 1) {
    const slot = slots[i]!;
    const svg = resolvedSvgs.get(slot.slot);
    if (!svg?.trim()) continue;
    const stampedSvg = /\bdata-loom-svg-slot\s*=/i.test(svg)
      ? svg
      : svg.replace(/^<svg\b/i, `<svg data-loom-svg-slot="${slot.slot}"`);
    let openTag = out.slice(slot.outerStart, slot.innerStart);
    openTag = openTag
      .replace(/\s*\bdata-slot-label\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-slot-placeholder\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    if (!/\bdata-loom-svg-hydrated\s*=/i.test(openTag)) {
      openTag = openTag.replace(/>$/, ' data-loom-svg-hydrated="true">');
    }
    out = `${out.slice(0, slot.outerStart)}${openTag}\n${stampedSvg}\n${out.slice(slot.innerEnd)}`;
  }

  // Prevent SVG slots inside flex containers from shrinking to browser-default 300px intrinsic width,
  // and suppress any placeholder ::before/::after labels once the real SVG has been injected.
  if (!out.includes('data-dp-svg-slot-layout="1"')) {
    const slotLayoutCss =
      '<style data-dp-svg-slot-layout="1">[data-loom-svg-slot]{width:100%;min-width:0;}[data-loom-svg-slot]>svg{display:block;width:100%;height:auto;max-width:100%;}[data-loom-svg-hydrated="true"]::before,[data-loom-svg-hydrated="true"]::after{content:none!important;display:none!important;}</style>';
    out = /<\/head>/i.test(out)
      ? out.replace(/<\/head>/i, `${slotLayoutCss}\n</head>`)
      : `${slotLayoutCss}\n${out}`;
  }
  return out;
}

/**
 * Scans EVERY top-level `<section>` and `<footer>` in the HTML (zero hard cap) so both
 * Media Director and Motion Director can perform genuine full-page narrative, media-modality,
 * and motion-rhythm breakdown before making any decision.
 */
export function extractFullPageSectionMap(html: string): PageSectionOverview[] {
  if (!html) return [];
  const results: PageSectionOverview[] = [];
  const ranges: Array<{ readonly start: number; readonly end: number }> = [];
  const openRe = new RegExp(`<(section|footer)\\b(${HTML_ATTRS_PATTERN})>`, "gi");

  for (const match of html.matchAll(openRe)) {
    if (match.index === undefined) continue;
    const tag = (match[1] ?? "section").toLowerCase() as "section" | "footer";
    const start = match.index;
    const openTag = match[0];
    const attrs = match[2] ?? "";
    if (ranges.some((r) => start > r.start && start < r.end)) continue;

    const balanced = findBalancedClosingTag(html, tag, start + openTag.length);
    if (!balanced) continue;
    ranges.push({ start, end: balanced.outerEnd });

    const blockHtml = html.slice(start, balanced.outerEnd);
    const sectionId = readAttr(attrs, "id", "data-loom-section") ?? `${tag}-${results.length + 1}`;
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(blockHtml);
    const heading = headingMatch?.[1] ? stripTags(headingMatch[1]).slice(0, 80) : sectionId;
    const rawTier = readAttr(attrs, "data-loom-motion-tier")?.toLowerCase();
    const motionTier: "signature" | "static" | "unset" =
      rawTier === "signature" ? "signature" : rawTier === "static" ? "static" : "unset";
    const innerStageMatch = /\bdata-loom-media-stage\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(
      blockHtml,
    );
    const mediaStage =
      readAttr(attrs, "data-loom-media-stage") ??
      (innerStageMatch ? (innerStageMatch[1] ?? innerStageMatch[2])?.trim() : undefined) ??
      undefined;
    const imageSlotIds = [
      ...new Set(
        [
          ...blockHtml.matchAll(
            /\bdata-loom-(?:img-slot|image-slot|slot)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
          ),
        ]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const svgSlotIds = [
      ...new Set(
        [...blockHtml.matchAll(/\bdata-loom-svg-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const videoSlotIds = [
      ...new Set(
        [...blockHtml.matchAll(/\bdata-loom-video-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const hasPairedRefSlot = /\bdata-loom-ref-slot\s*=/i.test(blockHtml);
    const hasCutoutLayer =
      /\bdata-loom-cutout\s*=\s*(?:"true"|'true')/i.test(blockHtml) ||
      /\bdata-loom-layer\s*=\s*(?:"fg"|'fg')/i.test(blockHtml);
    const textLength = stripTags(blockHtml).length;

    results.push({
      index: results.length + 1,
      sectionId,
      tag,
      heading,
      motionTier,
      ...(mediaStage ? { mediaStage } : {}),
      imageSlotIds,
      svgSlotIds,
      videoSlotIds,
      hasPairedRefSlot,
      hasCutoutLayer,
      textLength,
    });
  }
  return results;
}

export function formatFullPageSectionMap(sections: readonly PageSectionOverview[]): string {
  if (sections.length === 0) return "";
  return sections
    .map((s) => {
      const mediaParts: string[] = [];
      if (s.imageSlotIds.length > 0) mediaParts.push(`图槽[${s.imageSlotIds.join(", ")}]`);
      if (s.videoSlotIds.length > 0) mediaParts.push(`视频槽[${s.videoSlotIds.join(", ")}]`);
      if (s.svgSlotIds.length > 0) mediaParts.push(`矢量槽[${s.svgSlotIds.join(", ")}]`);
      if (s.mediaStage) mediaParts.push(`舞台=${s.mediaStage}`);
      if (s.hasPairedRefSlot) mediaParts.push("含同机位双态");
      if (s.hasCutoutLayer) mediaParts.push("含透明前景");
      const mediaSummary = mediaParts.length > 0 ? mediaParts.join(" · ") : "纯排版/无图";
      return `${s.index}. #${s.sectionId} (${s.tag} | tier=${s.motionTier} | 文字约${s.textLength}字) 「${s.heading}」 → ${mediaSummary}`;
    })
    .join("\n");
}

/**
 * Safely injects the Motion Director's unified page-wide media kinetics layer (`pageMediaMotion`)
 * after syntax-validating its JS. Never alters DOM slots or section layout axes.
 */
export function injectPageMediaMotionLayerSafely(input: {
  readonly html: string;
  readonly css?: string | undefined;
  readonly js?: string | undefined;
}): { readonly html: string; readonly applied: boolean; readonly reason?: string | undefined } {
  const cleanCss = input.css?.trim();
  const cleanJs = input.js?.trim();
  if (!cleanCss && !cleanJs) {
    return { html: input.html, applied: false, reason: "empty_page_media_motion" };
  }
  if (cleanJs) {
    try {
      new Function(cleanJs);
    } catch (error) {
      return {
        html: input.html,
        applied: false,
        reason: `invalid_page_media_motion_js: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  let out = input.html;
  if (cleanCss) {
    const styleBlock = `<style data-dp-motion-layer="page-media">\n${cleanCss}\n</style>`;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${styleBlock}\n</head>`);
    } else {
      out = `${styleBlock}\n${out}`;
    }
  }
  if (cleanJs) {
    const safeJs = cleanJs.replace(/<\/script>/gi, "<\\/script>");
    const scriptBlock = `<script data-dp-motion-layer="page-media">\n(function(){\ntry {\n${safeJs}\n} catch (e) {}\n})();\n</script>`;
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `${scriptBlock}\n</body>`);
    } else {
      out = `${out}\n${scriptBlock}`;
    }
  }
  return { html: out, applied: true };
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Seamlessly upgrades a resolved `<img data-loom-img-slot="...">` into a zero-black-frame
 * `<video>` (preserving `id`, `class`, `style`, and slot markers, setting `poster` to the
 * keyframe image URL) when Media Director promotes a shot to keyframe-driven `i2v`/`firstlast`.
 */
export function upgradeImageSlotToVideoInHtml(input: {
  readonly html: string;
  readonly slot: string;
  readonly videoUrl: string;
  readonly posterUrl?: string | undefined;
  readonly role: "ambient-loop" | "scroll-scrub";
  readonly frameUrls?: readonly string[] | undefined;
}): string {
  if (!input.html || !input.slot || !input.videoUrl) return input.html;
  const escapedSlot = escapeRegexLiteral(input.slot);
  const imgTagRe = new RegExp(
    `<img\\b(${HTML_ATTRS_PATTERN}\\bdata-loom-(?:img-slot|image-slot|slot)\\s*=\\s*(?:"${escapedSlot}"|'${escapedSlot}')${HTML_ATTRS_PATTERN})\\/?>`,
    "i",
  );
  const match = imgTagRe.exec(input.html);
  if (!match) return input.html;

  const rawAttrs = match[1] ?? "";
  const idAttr = readAttr(rawAttrs, "id");
  const classAttr = readAttr(rawAttrs, "class");
  const styleAttr = readAttr(rawAttrs, "style");
  const altAttr = readAttr(rawAttrs, "alt");
  const srcAttr = readAttr(rawAttrs, "src");
  const poster =
    input.posterUrl || (srcAttr && !srcAttr.startsWith("data:image/gif") ? srcAttr : "");

  const attrs: string[] = [];
  if (idAttr) attrs.push(`id="${escapeHtmlAttr(idAttr)}"`);
  if (classAttr) attrs.push(`class="${escapeHtmlAttr(classAttr)}"`);
  if (styleAttr) attrs.push(`style="${escapeHtmlAttr(styleAttr)}"`);
  attrs.push(`data-loom-img-slot="${escapeHtmlAttr(input.slot)}"`);
  attrs.push(`data-loom-video-slot="${escapeHtmlAttr(input.slot)}"`);
  attrs.push(`data-loom-video-role="${escapeHtmlAttr(input.role)}"`);
  attrs.push(`src="${escapeHtmlAttr(input.videoUrl)}"`);
  if (poster) attrs.push(`poster="${escapeHtmlAttr(poster)}"`);
  if (altAttr) attrs.push(`aria-label="${escapeHtmlAttr(altAttr)}"`);
  if (input.frameUrls && input.frameUrls.length > 0) {
    attrs.push(`data-loom-video-frames="${escapeHtmlAttr(JSON.stringify(input.frameUrls))}"`);
  }
  attrs.push("muted", "playsinline", 'preload="metadata"');
  if (input.role === "ambient-loop") {
    attrs.push("autoplay", "loop");
  }

  const replacement = `<video ${attrs.join(" ")}></video>`;
  return (
    input.html.slice(0, match.index) + replacement + input.html.slice(match.index + match[0].length)
  );
}

/**
 * Extracts ONE `<section>` slice by `sectionId` (regardless of `data-loom-motion-tier`) so the
 * Motion Planner can freely promote ANY non-static section into a dedicated per-block worker.
 */
export function extractMotionSectionSliceById(
  html: string,
  sectionId: string,
): SignatureMotionSectionSlice | undefined {
  if (!html || !sectionId) return undefined;
  const openRe = new RegExp(`<section\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  for (const match of html.matchAll(openRe)) {
    if (match.index === undefined) continue;
    const attrs = match[1] ?? "";
    const candidateId = readAttr(attrs, "id", "data-loom-section");
    if (candidateId !== sectionId) continue;
    const start = match.index;
    const contentStart = start + match[0].length;
    const balanced = findBalancedClosingTag(html, "section", contentStart);
    if (!balanced) continue;
    const sectionHtml = html.slice(start, balanced.outerEnd);
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(sectionHtml);
    const heading = headingMatch?.[1] ? stripTags(headingMatch[1]).slice(0, 80) : sectionId;
    const sectionLabel = readAttr(attrs, "data-loom-section", "aria-label") ?? heading;
    const requiredImageSlotIds = [
      ...new Set(
        [
          ...sectionHtml.matchAll(
            /\bdata-loom-(?:img-slot|image-slot|slot)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
          ),
        ]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const requiredSvgSlotIds = [
      ...new Set(
        [...sectionHtml.matchAll(/\bdata-loom-svg-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const requiredVideoSlotIds = [
      ...new Set(
        [...sectionHtml.matchAll(/\bdata-loom-video-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const innerStageMatch = /\bdata-loom-media-stage\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(
      sectionHtml,
    );
    const mediaStage =
      readAttr(attrs, "data-loom-media-stage") ??
      (innerStageMatch ? (innerStageMatch[1] ?? innerStageMatch[2])?.trim() : undefined) ??
      undefined;
    const imgTagCount = (sectionHtml.match(/<img\b/gi) ?? []).length;
    const svgTagCount = (sectionHtml.match(/<svg\b/gi) ?? []).length;

    return {
      sectionId,
      sectionLabel,
      heading,
      html: sectionHtml,
      start,
      end: balanced.outerEnd,
      requiredImageSlotIds,
      requiredSvgSlotIds,
      requiredVideoSlotIds,
      ...(mediaStage ? { mediaStage } : {}),
      hasPairedRefSlot: /\bdata-loom-ref-slot\s*=/i.test(sectionHtml),
      hasCutoutLayer:
        /\bdata-loom-cutout\s*=\s*(?:"true"|'true')/i.test(sectionHtml) ||
        /\bdata-loom-layer\s*=\s*(?:"fg"|'fg')/i.test(sectionHtml),
      hasVideoSlot:
        requiredVideoSlotIds.length > 0 || /\bdata-loom-video-prompt\s*=/i.test(sectionHtml),
      imageSlotCount: Math.max(requiredImageSlotIds.length, imgTagCount),
      svgSlotCount: Math.max(requiredSvgSlotIds.length, svgTagCount),
    };
  }
  return undefined;
}

/**
 * Extracts `<section data-loom-motion-tier="signature">` slices from the real HTML skeleton.
 * Supports unlimited sections when `maxSections` is omitted (`Infinity`) so the Motion Director
 * decides full-page rhythm organically rather than being truncated by an arbitrary numeric cap.
 */
export function extractSignatureMotionSectionsFromHtml(
  html: string,
  maxSections = Number.POSITIVE_INFINITY,
): SignatureMotionSectionSlice[] {
  if (!html?.includes("data-loom-motion-tier") || maxSections <= 0) return [];
  const openRe = new RegExp(`<section\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  const slices: SignatureMotionSectionSlice[] = [];
  const seenIds = new Set<string>();

  for (const match of html.matchAll(openRe)) {
    if (slices.length >= maxSections) break;
    if (match.index === undefined) continue;
    const attrs = match[1] ?? "";
    if (readAttr(attrs, "data-loom-motion-tier")?.toLowerCase() !== "signature") continue;
    const start = match.index;
    const contentStart = start + match[0].length;
    const balanced = findBalancedClosingTag(html, "section", contentStart);
    if (!balanced) continue;

    const sectionHtml = html.slice(start, balanced.outerEnd);
    const sectionId =
      readAttr(attrs, "id", "data-loom-section") ?? `signature-section-${slices.length + 1}`;
    if (seenIds.has(sectionId)) continue;
    seenIds.add(sectionId);

    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(sectionHtml);
    const heading = headingMatch?.[1] ? stripTags(headingMatch[1]).slice(0, 80) : sectionId;
    const sectionLabel = readAttr(attrs, "data-loom-section", "aria-label") ?? heading;

    const requiredImageSlotIds = [
      ...new Set(
        [
          ...sectionHtml.matchAll(
            /\bdata-loom-(?:img-slot|image-slot|slot)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
          ),
        ]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const requiredSvgSlotIds = [
      ...new Set(
        [...sectionHtml.matchAll(/\bdata-loom-svg-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const requiredVideoSlotIds = [
      ...new Set(
        [...sectionHtml.matchAll(/\bdata-loom-video-slot\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
          .map((m) => (m[1] ?? m[2] ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const innerStageMatch = /\bdata-loom-media-stage\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(
      sectionHtml,
    );
    const mediaStage =
      readAttr(attrs, "data-loom-media-stage") ??
      (innerStageMatch ? (innerStageMatch[1] ?? innerStageMatch[2])?.trim() : undefined) ??
      undefined;
    const imgTagCount = (sectionHtml.match(/<img\b/gi) ?? []).length;
    const imageSlotCount = Math.max(requiredImageSlotIds.length, imgTagCount);
    const svgTagCount = (sectionHtml.match(/<svg\b/gi) ?? []).length;
    const svgSlotCount = Math.max(requiredSvgSlotIds.length, svgTagCount);
    const hasPairedRefSlot = /\bdata-loom-ref-slot\s*=/i.test(sectionHtml);
    const hasCutoutLayer =
      /\bdata-loom-cutout\s*=\s*(?:"true"|'true')/i.test(sectionHtml) ||
      /\bdata-loom-layer\s*=\s*(?:"fg"|'fg')/i.test(sectionHtml);
    const hasVideoSlot =
      requiredVideoSlotIds.length > 0 || /\bdata-loom-video-prompt\s*=/i.test(sectionHtml);

    slices.push({
      sectionId,
      sectionLabel,
      heading,
      html: sectionHtml,
      start,
      end: balanced.outerEnd,
      requiredImageSlotIds,
      requiredSvgSlotIds,
      requiredVideoSlotIds,
      ...(mediaStage ? { mediaStage } : {}),
      hasPairedRefSlot,
      hasCutoutLayer,
      hasVideoSlot,
      imageSlotCount,
      svgSlotCount,
    });
  }

  return slices;
}

export interface ReplaceMotionSectionResult {
  readonly html: string;
  readonly applied: boolean;
  readonly reason?: string | undefined;
}

function escapeRegexLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Safely replaces ONE designated `<section>` with its Motion-Director-upgraded version while
 * enforcing strict regression guards:
 * 1. Balanced `<section>...</section>` root element,
 * 2. Exact attribute/container preservation for every child `data-loom-img-slot` (plus
 *    `data-loom-image-prompt` when unresolved) and `<div|figure|section|aside data-loom-svg-slot>`,
 * 3. Preserves `data-loom-motion-tier="signature"` on the upgraded root so multi-section upgrades
 *    never shift fallback indices,
 * 4. Scoped CSS injected before `</head>` and IIFE-guarded JS injected before `</body>`.
 * If any guard fails, returns the original HTML untouched.
 */
export function replaceMotionSectionSafely(input: {
  readonly html: string;
  readonly sectionId: string;
  readonly upgradedSectionHtml: string;
  readonly css?: string | undefined;
  readonly js?: string | undefined;
}): ReplaceMotionSectionResult {
  const slices = extractSignatureMotionSectionsFromHtml(input.html);
  const target =
    slices.find((s) => s.sectionId === input.sectionId) ??
    extractMotionSectionSliceById(input.html, input.sectionId);
  if (!target) {
    return {
      html: input.html,
      applied: false,
      reason: `target section '${input.sectionId}' not found`,
    };
  }

  let candidate = input.upgradedSectionHtml.trim();
  if (!/^<section\b/i.test(candidate) || !/<\/section>$/i.test(candidate)) {
    return {
      html: input.html,
      applied: false,
      reason: "upgraded snippet is not a balanced <section>",
    };
  }
  const opens = (candidate.match(/<section\b/gi) ?? []).length;
  const closes = (candidate.match(/<\/section>/gi) ?? []).length;
  if (opens !== closes || opens === 0) {
    return { html: input.html, applied: false, reason: "unbalanced nested <section> tags" };
  }

  // Guard: strictly validate exact slot attribute/container preservation (never bare substrings).
  const targetHasImagePrompt = /\bdata-loom-image-prompt\s*=/i.test(target.html);
  for (const imgSlot of target.requiredImageSlotIds) {
    const escaped = escapeRegexLiteral(imgSlot);
    const imgAttrRe = new RegExp(
      `\\bdata-loom-(?:img-slot|image-slot|slot)\\s*=\\s*(?:"${escaped}"|'${escaped}')`,
      "i",
    );
    if (!imgAttrRe.test(candidate)) {
      return {
        html: input.html,
        applied: false,
        reason: `dropped or renamed required image slot attribute '${imgSlot}'`,
      };
    }
  }
  if (targetHasImagePrompt && !/\bdata-loom-image-prompt\s*=/i.test(candidate)) {
    return {
      html: input.html,
      applied: false,
      reason: "dropped required data-loom-image-prompt on unresolved image slot",
    };
  }
  for (const svgSlot of target.requiredSvgSlotIds) {
    const escaped = escapeRegexLiteral(svgSlot);
    const svgSlotContainerRe = new RegExp(
      `<(?:div|figure|section|aside)\\b[^>]*\\bdata-loom-svg-slot\\s*=\\s*(?:"${escaped}"|'${escaped}')`,
      "i",
    );
    if (!svgSlotContainerRe.test(candidate)) {
      return {
        html: input.html,
        applied: false,
        reason: `dropped or mutated required SVG slot container '${svgSlot}'`,
      };
    }
  }
  const targetHasVideoPrompt = /\bdata-loom-video-prompt\s*=/i.test(target.html);
  for (const videoSlot of target.requiredVideoSlotIds) {
    const escaped = escapeRegexLiteral(videoSlot);
    const videoAttrRe = new RegExp(
      `\\bdata-loom-video-slot\\s*=\\s*(?:"${escaped}"|'${escaped}')`,
      "i",
    );
    if (!videoAttrRe.test(candidate)) {
      return {
        html: input.html,
        applied: false,
        reason: `dropped or renamed required video slot attribute '${videoSlot}'`,
      };
    }
  }
  if (targetHasVideoPrompt && !/\bdata-loom-video-prompt\s*=/i.test(candidate)) {
    return {
      html: input.html,
      applied: false,
      reason: "dropped required data-loom-video-prompt on video slot",
    };
  }

  // Deterministic JS syntax pre-check so broken motion scripts never land in the webpage.
  const cleanJs = input.js?.trim();
  if (cleanJs) {
    try {
      // Compile-only syntax validation without executing untrusted code.
      new Function(cleanJs);
    } catch (error) {
      return {
        html: input.html,
        applied: false,
        reason: `invalid_motion_js_syntax: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  // Ensure root <section> keeps data-loom-motion-tier="signature" so subsequent upgrades never shift indices.
  const openTagMatch = /^<section\b([^>]*)>/i.exec(candidate);
  if (openTagMatch && !/\bdata-loom-motion-tier\s*=/i.test(openTagMatch[1] ?? "")) {
    candidate = candidate.replace(/^<section\b/i, '<section data-loom-motion-tier="signature"');
  }

  // Guard: prevent raw unescaped script/html injection inside section markup when js belongs in scoped script.
  let out = `${input.html.slice(0, target.start)}${candidate}${input.html.slice(target.end)}`;

  const cleanCss = input.css?.trim();
  if (cleanCss) {
    const styleBlock = `<style data-dp-motion-section="${input.sectionId}">\n${cleanCss}\n</style>`;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${styleBlock}\n</head>`);
    } else {
      out = `${styleBlock}\n${out}`;
    }
  }

  if (cleanJs) {
    const safeJs = cleanJs.replace(/<\/script>/gi, "<\\/script>");
    const scriptBlock = `<script data-dp-motion-section="${input.sectionId}">\n(function(){\ntry {\n${safeJs}\n} catch (e) {}\n})();\n</script>`;
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `${scriptBlock}\n</body>`);
    } else {
      out = `${out}\n${scriptBlock}`;
    }
  }

  return { html: out, applied: true };
}

export interface ResolveStage3MotionTargetsOptions {
  readonly maxSections?: number | undefined;
  readonly isRouteAFull?: boolean | undefined;
}

const SKIP_CLIMAX_SECTION_RE =
  /(?:footer|order|reserve|pricing|checkout|contact|faq|cta|subscribe|预约|订购|发售|联系|页脚)/i;
const PREFERRED_CLIMAX_SECTION_RE =
  /(?:acoustic|engineering|cutaway|craft|feature|showcase|highlight|architecture|mechanism|detail|studio|story|声学|剖面|工艺|结构|核心|亮点|架构|拆解|特性|体验)/i;

/**
 * Resolves Stage 3 Motion Director target sections:
 * 1. Always honors explicit `<section data-loom-motion-tier="signature">` tags first (up to 2).
 * 2. When `spec?.directors.motion !== false` and the model omitted explicit `signature` tags on a
 *    multi-section webpage (`>= 4` sections), deterministically selects ONE high-value middle
 *    section (excluding hero, footer/order, and sections already wired to bespoke sticky/heavy-SVG
 *    scroll choreography) so Stage 3 169-block Motion Director still reliably elevates the page.
 */
export function resolveStage3MotionTargets(
  html: string,
  spec: EmbeddedHtmlDesignSpec | undefined,
  options?: ResolveStage3MotionTargetsOptions,
): { readonly html: string; readonly slices: readonly SignatureMotionSectionSlice[] } {
  const maxSections = options?.maxSections ?? Number.POSITIVE_INFINITY;
  if (spec?.directors.motion === false) {
    return { html, slices: [] };
  }

  // Also promote any non-static section carrying `data-loom-media-stage` or `data-loom-ref-slot`
  // into eligible motion targets so the Motion Director never misses a paired-state / 2.5D stage
  // just because Stage 2 didn't also stamp `data-loom-motion-tier="signature"`.
  let workingHtml = html;
  const secRe = new RegExp(`<section\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  const allSections: Array<{
    readonly index: number;
    readonly start: number;
    readonly end: number;
    readonly openTag: string;
    readonly attrs: string;
    readonly html: string;
    readonly sectionId: string;
    readonly heading: string;
  }> = [];

  for (const match of workingHtml.matchAll(secRe)) {
    if (match.index === undefined) continue;
    const start = match.index;
    const openTag = match[0];
    const attrs = match[1] ?? "";
    const balanced = findBalancedClosingTag(workingHtml, "section", start + openTag.length);
    if (!balanced) continue;
    if (allSections.some((prev) => start > prev.start && start < prev.end)) continue;

    const sectionHtml = workingHtml.slice(start, balanced.outerEnd);
    const sectionId =
      readAttr(attrs, "id", "data-loom-section") ?? `dp-sec-${allSections.length + 1}`;
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(sectionHtml);
    const heading = headingMatch?.[1] ? stripTags(headingMatch[1]).slice(0, 80) : sectionId;
    allSections.push({
      index: allSections.length,
      start,
      end: balanced.outerEnd,
      openTag,
      attrs,
      html: sectionHtml,
      sectionId,
      heading,
    });
  }

  // Auto-stamp `data-loom-motion-tier="signature"` onto any non-static section that explicitly
  // declares a modern media stage or paired ref-slot so it enters Stage 3 Motion Director cleanly.
  const toStampBackToFront = allSections.filter((sec) => {
    const tier = readAttr(sec.attrs, "data-loom-motion-tier")?.toLowerCase();
    if (tier === "signature" || tier === "static") return false;
    return (
      /\bdata-loom-media-stage\s*=/i.test(sec.html) || /\bdata-loom-ref-slot\s*=/i.test(sec.html)
    );
  });
  for (let i = toStampBackToFront.length - 1; i >= 0; i -= 1) {
    const sec = toStampBackToFront[i]!;
    let stampedOpenTag = sec.openTag;
    if (!/\bid\s*=/i.test(sec.attrs)) {
      stampedOpenTag = stampedOpenTag.replace(/^<section\b/i, `<section id="${sec.sectionId}"`);
    }
    stampedOpenTag = stampedOpenTag.replace(
      /^<section\b/i,
      '<section data-loom-motion-tier="signature"',
    );
    workingHtml =
      workingHtml.slice(0, sec.start) +
      stampedOpenTag +
      workingHtml.slice(sec.start + sec.openTag.length);
  }

  const explicit = extractSignatureMotionSectionsFromHtml(workingHtml, maxSections);
  if (explicit.length > 0) {
    return { html: workingHtml, slices: explicit };
  }

  if (allSections.length < 4) {
    return { html: workingHtml, slices: [] };
  }

  // Fallback only for multi-section webpages where explicit tags & stages were both omitted.
  let best: (typeof allSections)[number] | undefined;
  let bestScore = -1;
  for (let i = 1; i < allSections.length - 1; i += 1) {
    const sec = allSections[i]!;
    if (/\bdata-loom-motion-tier\s*=\s*(?:"static"|'static')/i.test(sec.attrs)) continue;
    if (SKIP_CLIMAX_SECTION_RE.test(`${sec.sectionId} ${sec.heading}`)) continue;
    const svgPrims = (
      sec.html.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/gi) ?? []
    ).length;
    if (svgPrims >= 20) continue;
    if (/(?:sticky|pinned|eng-track|scroll-track)/i.test(sec.attrs)) continue;

    let score = 1;
    if (/\bdata-loom-media-stage\s*=/i.test(sec.html)) score += 6;
    if (PREFERRED_CLIMAX_SECTION_RE.test(`${sec.sectionId} ${sec.heading}`)) score += 4;
    if (/\bdata-loom-svg-slot\s*=/i.test(sec.html)) score += 3;
    if (/\bdata-loom-image-prompt\s*=/i.test(sec.html)) score += 1;
    if (sec.html.length >= 400) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = sec;
    }
  }

  if (!best) {
    return { html: workingHtml, slices: [] };
  }

  let stampedOpenTag = best.openTag;
  if (!/\bid\s*=/i.test(best.attrs)) {
    stampedOpenTag = stampedOpenTag.replace(/^<section\b/i, `<section id="${best.sectionId}"`);
  }
  stampedOpenTag = stampedOpenTag.replace(
    /^<section\b/i,
    '<section data-loom-motion-tier="signature"',
  );
  const stampedHtml =
    workingHtml.slice(0, best.start) +
    stampedOpenTag +
    workingHtml.slice(best.start + best.openTag.length);

  return {
    html: stampedHtml,
    slices: extractSignatureMotionSectionsFromHtml(stampedHtml, 1),
  };
}

function findNearestMediaStage(html: string, pos: number): string | undefined {
  const windowStart = Math.max(0, pos - 2400);
  const before = html.slice(windowStart, pos);
  const lastSectionIdx = before.lastIndexOf("<section");
  const scoped = lastSectionIdx >= 0 ? before.slice(lastSectionIdx) : before;
  const stageMatches = [
    ...scoped.matchAll(/\bdata-loom-media-stage\s*=\s*(?:"([^"]*)"|'([^']*)')/gi),
  ];
  const last = stageMatches[stageMatches.length - 1];
  const val = last ? (last[1] ?? last[2])?.trim() : undefined;
  return val || undefined;
}

/**
 * Extracts enriched image-slot context (layout placement, fusion mode, intent, media stage,
 * layer role, ref-slot dependency, and nearest section heading) alongside the standard
 * `StreamingHtmlImageSlot` for Stage 3 Visual & Media Director shoot planning.
 */
export function extractEnrichedImageSlotsFromHtml(
  html: string,
  maxSlots = Number.POSITIVE_INFINITY,
): EnrichedImageSlotContext[] {
  const baseSlots = extractDeclaredImageSlotsFromHtml(html, maxSlots);
  if (baseSlots.length === 0) return [];

  const tagRe = new RegExp(`<(img|div|figure|aside|picture)\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  const tagMatches = [...html.matchAll(tagRe)].filter((m) =>
    Boolean(readAttr(m[2] ?? "", "data-loom-image-prompt")),
  );

  return baseSlots.map((slotSpec, idx) => {
    const matchedTag =
      tagMatches.find((m) => {
        const attrs = m[2] ?? "";
        const id = readAttr(attrs, "data-loom-img-slot", "data-loom-image-slot", "data-loom-slot");
        return id === slotSpec.slot;
      }) ?? tagMatches[idx];
    const attrs = matchedTag?.[2] ?? "";
    const pos = matchedTag?.index ?? 0;

    return {
      slotSpec,
      placement: readAttr(attrs, "data-loom-placement", "data-placement"),
      fusion: readAttr(attrs, "data-loom-fusion", "data-fusion"),
      intent: readAttr(attrs, "data-loom-intent", "data-intent"),
      mediaStage: readAttr(attrs, "data-loom-media-stage") ?? findNearestMediaStage(html, pos),
      layerRole: readAttr(attrs, "data-loom-layer"),
      refSlot: readAttr(attrs, "data-loom-ref-slot"),
      sectionHeading: findNearestSectionHeading(html, pos),
    };
  });
}

function buildActiveMediaCapabilitiesLine(caps: LoomMediaCapabilities | undefined): string {
  if (!caps?.hasImage) return "";
  const imgLabel = caps.activeImageModelLabel || caps.activeImageModelId || "默认生图模型";
  const imgTraits = [
    caps.hasNativeTransparent ? "支持原生透明前景" : "普通不透明出图（透明位自动走同底融边）",
    caps.supportsReferenceImages ? "支持参考图同机位/同源一致性" : "单图独立生成",
  ].join(" · ");
  const videoPart = caps.hasVideo
    ? ` | 视频模型：${caps.activeVideoModelLabel || caps.activeVideoModelId || "已就绪"}（${
        caps.supportsFirstLastFrameVideo
          ? "支持首尾帧图生视频"
          : caps.supportsImageToVideo
            ? "支持首帧图生视频"
            : "文生视频"
      }）`
    : " | 视频模型：未启用（高潮幕优先用双态/2.5D 静图）";
  return `  - 当前实时媒体能力：生图模型 ${imgLabel}（${imgTraits}）${videoPart}`;
}

/**
 * Concise Step ② embedded SPEC + 3-slot authoring protocol injected into webpage generation.
 * Keeps everything in ONE single HTML file with zero extra LLM round-trip before streaming.
 */
export function buildEmbeddedSpecAndSlotsProtocol(options?: {
  readonly isRouteAFull?: boolean | undefined;
  readonly hasImageGen?: boolean | undefined;
  readonly mediaCapabilities?: LoomMediaCapabilities | undefined;
  readonly enableStage3Motion?: boolean | undefined;
  readonly hasSvgDirector?: boolean | undefined;
}): string {
  const stage3MotionEnabled = Boolean(options?.enableStage3Motion);
  const hasSvgDirector = options?.hasSvgDirector !== false;
  const hasVideo = Boolean(options?.mediaCapabilities?.hasVideo);

  const motionHint = stage3MotionEnabled
    ? options?.isRouteAFull
      ? '- 保持 `motion=true`：把 `DESIGN.md` 里最具灵魂的 2~3 个标志性动效/交互幕标上稳定 `id` 与 `data-loom-motion-tier="signature"`，交给下游动效导演精雕升级；纯文字/FAQ/页脚留白幕标 `static`。'
      : "- 给顶级 `<section>` 加稳定 `id` 与 `data-loom-motion-tier`：把真正需要招牌动效演出的核心区块标 `signature` 交给下游动效导演单块升级，其余留白呼吸幕标 `static`。"
    : "- **动效一次落地（`motion=false`）**：下游重型动效导演默认关闭，请直接在本次单轮代码中完整实现 `DESIGN.md` 的全部原生滚屏编排、`@keyframes`、`cubic-bezier`、`mask-image`、吸顶轨道、数字滚动与微交互（严禁半途而废把动效留给下游，也严禁滥用会卡死主线程的 `ResizeObserver` 死循环或把正文糊成斜角 3D 残影）。";

  const capsLine = buildActiveMediaCapabilitiesLine(options?.mediaCapabilities);
  const noVideoGuard = hasVideo
    ? ""
    : '- **当前无视频能力（严禁空 `<video>` 标签）**：不要输出没有真实视频源的 `<video data-loom-video-slot="...">` 空壳！若 `DESIGN.md` 中包含 `video-stage` 或氛围视频幕，请直接改用 `<img data-loom-image-prompt="..." data-loom-treatment="seamless-bleed" />` 搭配克制 CSS 呼吸运镜，或用轻量实时 `<canvas>` 声波/光影渲染替代。';
  const visualHint = options?.hasImageGen
    ? [
        "- **完全按模板与内容需求配足实图（不设任何张数上限）**：严格遵守 `DESIGN.md` 的 `hero_medium` 与每一幕的 `Media & Visual Slots`。若原规范是多幕摄影/硬件大片、多卡画廊或 2.5D 轨道卡片，该配多少张图就如实声明多少个 `<img data-loom-image-prompt>` 槽位（绝不偷工减料把多图退化成空文字框）；若当前是原生软件/工具 UI 主导页，则克制留白、绝不硬凑无关咖啡杯/办公桌摆拍。",
        "- 需要实拍的槽位使用 `data-loom-image-prompt` / `data-loom-aspect` / `data-loom-safe-zone` / `data-loom-bg-hex` / `data-loom-treatment`，并标清 `data-loom-placement` 与 `data-loom-intent`，让视觉导演顺着构图统一整组大片的光影与产品外观；占位容器配与底色融为一体的柔和背景（禁裂图图标）。",
        capsLine,
        noVideoGuard,
        '- **现代媒体舞台暗号（按 `DESIGN.md` 真实结构全部忠实声明，不人为限死数量）**：`scroll-scrub`（仅当已开启视频能力时使用首帧+尾帧 `<video data-loom-video-role="scroll-scrub">`）/ `layered-25d`（多图层景深夹字：`data-loom-layer="bg"` + 夹层标题 + `data-loom-layer="fg"` 透明前景或融底主体）/ `aperture-expand`（光圈展开）/ `paired-state`（同机位双态：图 B 标 `data-loom-ref-slot="图A槽位ID"` 锁死机位）/ `louver-curtain`（建筑百叶）/ `velocity-gallery`（惯性拉焦画廊）。',
      ]
        .filter(Boolean)
        .join("\n")
    : ["- 当前未配置生图时保持 `visual=false`，用大胆排版、真实交互与精密矢量表现。", noVideoGuard]
        .filter(Boolean)
        .join("\n");

  const svgHint = hasSvgDirector
    ? '- **严格遵守 `DESIGN.md` 的 `svg_policy` 与反廉价图标铁律**：若参考规范标明无架构图/原理图（`svg_policy: none`），**绝不硬开 `data-loom-svg-slot` 并在 `派出导演` 设 `svg=false`**；仅当产品真需要精密工程剖面、架构拓扑或复杂数据图表时，才按需留 `<div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="简明说清结构/原理/数据与需预留的动效分组"></div>` 交由精密矢量导演四层精雕原位替换（不要在槽位外侧额外挂常驻占位胶囊文案）。**绝对禁止手写粗糙 UI 功能小图标的 `<svg><path>`**（统一用 Lucide 图标库 `<i data-lucide="..."></i>` 或 `<i data-loom-icon="lucide:..."></i>`），**严禁画 2D 黑色剪纸人脸 SVG、彩虹渐变单字圆球头像、糖果色方块假图标或多余窗口顶栏/副标题**；暗色叠层面板用 `mask-image` 柔边融底与列表逐行淡出（`opacity: 1 → 0.55 → 0.25`），杜绝四边硬白线死框。'
    : '- **当前未启用下游矢量导演（`svg=false`，严禁留空 `data-loom-svg-slot` 占位框）**：若页面确实需要精密图表或结构示意，请直接内联编写完整的出版级 `<svg>`（完整 `viewBox`、对齐坐标与品牌色板），切勿留下空的 `data-loom-svg-slot` 容器；UI 功能小图标统一使用 `<i data-loom-icon="lucide:..."></i>`。';

  return [
    "[单文件内嵌总调性 SPEC 与精装空位协议（底线极少 · 架构创意松绑）]",
    "1. **流首简短总调性注释（零额外等待）**：在 `<head>` 顶部、`<style>` 之前先写 `<!-- DP_DESIGN_PLAN ... -->` 定清整页创意主张、格调氛围、节奏与派工开关：",
    "```html",
    "<!-- DP_DESIGN_PLAN",
    "风格基调: <一句话讲清整页创意构想、格调氛围与光影极性，尊重当前 DESIGN.md>",
    "绝对忌讳: <本页绝不碰的俗套>",
    "节奏分工:",
    "  - sec-01 <开场创意骨架与主导表达>",
    "  - sec-02 <节奏起伏与留白>",
    "  - sec-03 <高潮或核心体验>",
    `派出导演: visual=true|false, motion=${stage3MotionEnabled ? "true|false" : "false"}, svg=${hasSvgDirector ? "true|false" : "false"}`,
    "-->",
    "```",
    "2. **整体大架构先立创意（绝不做无聊模板）**：尊重 `DESIGN.md` 视觉基因，但敢按产品灵魂选择或发明有记忆点的整页结构（如三层 Z 轴夹字雕塑舞台、杂志跨页破格排版、首屏活体交互控制台、左钉右滚叙事长廊、巨字反差海报流或精密网格画册——不写死边框、按钮或块数）；仅守真底线：零假数据、首屏立即可见、禁 `scale(0)` 蹦出、交互 `<300ms` 可打断、手机端零溢框。",
    "3. **按需留好下游精装空位（不设数量上限）**：",
    visualHint,
    motionHint,
    svgHint,
  ].join("\n");
}
