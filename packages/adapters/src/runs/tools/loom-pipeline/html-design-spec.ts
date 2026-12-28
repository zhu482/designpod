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
  readonly sectionHeading?: string | undefined;
  readonly outerStart: number;
  readonly outerEnd: number;
  readonly innerStart: number;
  readonly innerEnd: number;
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
}

export interface EnrichedImageSlotContext {
  readonly slotSpec: StreamingHtmlImageSlot;
  readonly placement?: string | undefined;
  readonly fusion?: string | undefined;
  readonly intent?: string | undefined;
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
 * Extracts the real `:root { ... }` CSS custom properties block from `<style>` in the HTML
 * so Visual, Motion, and Precision SVG directors strictly inherit the page's exact tokens.
 */
export function extractRootCssTokensBlock(html: string, maxChars = 1600): string | undefined {
  if (!html) return undefined;
  const styleMatches = html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi);
  for (const match of styleMatches) {
    const css = match[1] ?? "";
    const rootMatch = /:root\s*\{[\s\S]*?\}/i.exec(css);
    if (rootMatch?.[0]) {
      return rootMatch[0].slice(0, maxChars).trim();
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

/**
 * Extracts declared `<div|figure|section|aside data-loom-svg-slot="...">` placeholders from
 * the webpage skeleton so the Precision SVG Director can author 4-layer SVGs directly for them.
 */
export function extractDeclaredSvgSlotsFromHtml(
  html: string,
  maxSlots = 2,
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
      stripTags(existingInner).slice(0, 180) ??
      slotId;
    slots.push({
      slot: slotId,
      aspectRatio,
      brief,
      sectionHeading: findNearestSectionHeading(html, outerStart),
      outerStart,
      outerEnd: balanced.outerEnd,
      innerStart,
      innerEnd: balanced.innerEnd,
    });
  }

  return slots;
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
  const slots = extractDeclaredSvgSlotsFromHtml(html, 8);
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
    out = `${out.slice(0, slot.innerStart)}\n${stampedSvg}\n${out.slice(slot.innerEnd)}`;
  }
  return out;
}

/**
 * Extracts up to `maxSections` (default 2) `<section data-loom-motion-tier="signature">` slices
 * from the real HTML skeleton so the Motion Director upgrades ONLY designated climax sections
 * while keeping breathing/static sections untouched.
 */
export function extractSignatureMotionSectionsFromHtml(
  html: string,
  maxSections = 2,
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

    slices.push({
      sectionId,
      sectionLabel,
      heading,
      html: sectionHtml,
      start,
      end: balanced.outerEnd,
      requiredImageSlotIds,
      requiredSvgSlotIds,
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
  const slices = extractSignatureMotionSectionsFromHtml(input.html, 6);
  const target = slices.find((s) => s.sectionId === input.sectionId);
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

  const cleanJs = input.js?.trim();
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
  const maxSections = options?.maxSections ?? 2;
  if (spec?.directors.motion === false) {
    return { html, slices: [] };
  }

  const explicit = extractSignatureMotionSectionsFromHtml(html, maxSections);
  if (explicit.length > 0) {
    return { html, slices: explicit };
  }

  // Fallback only for multi-section webpages where explicit tags were forgotten.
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

  const secRe = new RegExp(`<section\\b(${HTML_ATTRS_PATTERN})>`, "gi");
  for (const match of html.matchAll(secRe)) {
    if (match.index === undefined) continue;
    const start = match.index;
    const openTag = match[0];
    const attrs = match[1] ?? "";
    const balanced = findBalancedClosingTag(html, "section", start + openTag.length);
    if (!balanced) continue;
    // Skip nested <section> elements
    if (allSections.some((prev) => start > prev.start && start < prev.end)) continue;

    const sectionHtml = html.slice(start, balanced.outerEnd);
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

  if (allSections.length < 4) {
    return { html, slices: [] };
  }

  // Score middle sections (exclude index 0 hero and last closing/footer/order section).
  let best: (typeof allSections)[number] | undefined;
  let bestScore = -1;
  for (let i = 1; i < allSections.length - 1; i += 1) {
    const sec = allSections[i]!;
    if (/\bdata-loom-motion-tier\s*=\s*(?:"static"|'static')/i.test(sec.attrs)) continue;
    if (SKIP_CLIMAX_SECTION_RE.test(`${sec.sectionId} ${sec.heading}`)) continue;
    // Do not overwrite an already-elaborate custom inline SVG stage (>=20 primitives) or pinned scroll track.
    const svgPrims = (
      sec.html.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/gi) ?? []
    ).length;
    if (svgPrims >= 20) continue;
    if (/(?:sticky|pinned|eng-track|scroll-track)/i.test(sec.attrs)) continue;

    let score = 1;
    if (PREFERRED_CLIMAX_SECTION_RE.test(`${sec.sectionId} ${sec.heading}`)) score += 4;
    if (/\bdata-loom-svg-slot\s*=/i.test(sec.html)) score += 3;
    if (/\bdata-loom-image-prompt\s*=/i.test(sec.html)) score += 1;
    if (sec.html.length >= 400 && sec.html.length <= 5000) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = sec;
    }
  }

  if (!best) {
    return { html, slices: [] };
  }

  // Stamp stable id + data-loom-motion-tier="signature" onto the chosen fallback section cleanly.
  let stampedOpenTag = best.openTag;
  if (!/\bid\s*=/i.test(best.attrs)) {
    stampedOpenTag = stampedOpenTag.replace(/^<section\b/i, `<section id="${best.sectionId}"`);
  }
  stampedOpenTag = stampedOpenTag.replace(
    /^<section\b/i,
    '<section data-loom-motion-tier="signature"',
  );
  const stampedHtml =
    html.slice(0, best.start) + stampedOpenTag + html.slice(best.start + best.openTag.length);

  return {
    html: stampedHtml,
    slices: extractSignatureMotionSectionsFromHtml(stampedHtml, 1),
  };
}

/**
 * Extracts enriched image-slot context (layout placement, fusion mode, intent, nearest section
 * heading) alongside the standard `StreamingHtmlImageSlot` for Stage 3 Visual Director shoot planning.
 */
export function extractEnrichedImageSlotsFromHtml(
  html: string,
  maxSlots = 6,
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
      sectionHeading: findNearestSectionHeading(html, pos),
    };
  });
}

/**
 * Concise Step ② embedded SPEC + 3-slot authoring protocol injected into webpage generation.
 * Keeps everything in ONE single HTML file with zero extra LLM round-trip before streaming.
 */
export function buildEmbeddedSpecAndSlotsProtocol(options?: {
  readonly isRouteAFull?: boolean | undefined;
  readonly hasImageGen?: boolean | undefined;
}): string {
  const motionHint = options?.isRouteAFull
    ? '- 若当前完整版 `DESIGN.md` 或你设计的整页交互本身已足够惊艳，请在 `派出导演` 设 `motion=false`；否则给最值得用 169 动效模板库拔高的核心区块加 `id` 与 `data-loom-motion-tier="signature"`，其余留白呼吸幕标 `static`。'
    : "- 给顶级 `<section>` 加稳定 `id` 与 `data-loom-motion-tier`：按页面节奏把真正需要招牌动效演出的核心区块标 `signature` 交给下游动效导演挑 169 动效库单块升级，其余留白呼吸幕标 `static`；简单页把 `派出导演` 标 `false`。";

  const visualHint = options?.hasImageGen
    ? "- 图片槽位使用 `data-loom-image-prompt` / `data-loom-aspect` / `data-loom-safe-zone` / `data-loom-bg-hex` / `data-loom-treatment`，并顺手标清 `data-loom-placement` 与 `data-loom-intent`，让视觉导演顺着你的构图统筹整组大片；占位容器配与底色融为一体的柔和背景（禁裂图图标）。"
    : "- 当前未配置生图时保持 `visual=false`，用大胆排版、真实交互与精密矢量表现。";

  return [
    "[单文件内嵌总调性 SPEC 与三类精装空位协议（底线极少 · 架构创意松绑）]",
    "1. **流首简短总调性注释（零额外等待）**：在 `<head>` 顶部、`<style>` 之前先写 `<!-- DP_DESIGN_PLAN ... -->` 定清整页创意主张、格调氛围、节奏与派工开关：",
    "```html",
    "<!-- DP_DESIGN_PLAN",
    "风格基调: <一句话讲清整页创意构想、格调氛围与光影极性，尊重当前 DESIGN.md>",
    "绝对忌讳: <本页绝不碰的俗套>",
    "节奏分工:",
    "  - sec-01 <开场创意骨架与主导表达>",
    "  - sec-02 <节奏起伏与留白>",
    "  - sec-03 <高潮或核心体验>",
    "派出导演: visual=true|false, motion=true|false, svg=true|false",
    "-->",
    "```",
    "2. **整体大架构先立创意（绝不做无聊模板）**：尊重 `DESIGN.md` 视觉基因，但敢按产品灵魂选择或发明有记忆点的整页结构（如三层 Z 轴夹字雕塑舞台、杂志跨页破格排版、首屏活体交互控制台、左钉右滚叙事长廊、巨字反差海报流或精密网格画册——不写死边框、按钮或块数）；仅守真底线：零假数据、首屏立即可见、禁 `scale(0)` 蹦出、交互 `<300ms` 可打断、手机端零溢框。",
    "3. **按需留好 3 类下游精装空位（不写死数量）**：",
    visualHint,
    motionHint,
    '- 硬件剖面、架构拓扑或复杂数据图表不画简陋草图，按需留 `<div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="简明说清结构/原理/数据与需预留的动效分组"></div>`，由精密矢量导演四层精雕原位替换。',
  ].join("\n");
}
