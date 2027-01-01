import { createHash } from "node:crypto";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type {
  LoomImageRole,
  LoomImageSafeZone,
  LoomImageShotRole,
  LoomImageTreatment,
} from "@designpod/studio-engine/web-design";
import { isLoomImageShotRole, isLoomImageTreatment } from "@designpod/studio-engine/web-design";

export interface StreamingHtmlImageSlot {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio: string;
  readonly safeZone?: LoomImageSafeZone | undefined;
  readonly role?: LoomImageRole | undefined;
  readonly shotRole?: LoomImageShotRole | undefined;
  readonly treatment?: LoomImageTreatment | undefined;
  readonly cutout: boolean;
  readonly bgHex?: string | undefined;
  readonly index: number;
}

const VALID_SAFE_ZONES = new Set<LoomImageSafeZone>([
  "left-50",
  "right-50",
  "center-clear",
  "top-40",
  "bottom-40",
  "edge-frame",
  "full-bleed-clean",
  "atmosphere-backdrop",
]);

const VALID_ASPECT_RATIOS = new Set([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
]);

/**
 * Matches completed `<img ... data-loom-image-prompt="..." ...>` or container tags
 * (`div|figure|aside|picture`) declaring `data-loom-image-prompt`. Only matches tags whose
 * opening `>` has already streamed in so partial tokens are never parsed prematurely.
 */
const STREAM_DECLARED_SLOT_TAG_RE =
  /<(img|div|figure|aside|picture)\b([^>]*?\bdata-loom-image-prompt\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)>/gi;

function readHtmlAttr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  const val = m ? (m[1] ?? m[2]) : undefined;
  return val?.trim() || undefined;
}

function escapeAttrValue(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Returns true when an `<img src="data:image/...">` is merely a tiny blank/transparent
 * placeholder (such as a 1×1 transparent GIF `R0lGODlh...` or tiny SVG stub emitted while
 * streaming) rather than a real embedded raster photograph.
 */
function isPlaceholderDataImageSrc(src: string): boolean {
  if (!/^data:image\//i.test(src)) return false;
  if (src.length < 512) return true;
  if (/^data:image\/gif;base64,R0lGOD/i.test(src)) return true;
  return false;
}

function hasRealHydratedImageSrc(attrs: string): boolean {
  const existingSrc = readHtmlAttr(attrs, "src");
  if (!existingSrc) return false;
  if (isPlaceholderDataImageSrc(existingSrc)) return false;
  return /^(?:https?:|\/api\/|data:image\/)/i.test(existingSrc);
}

export function normalizeImageAspectRatio(raw?: string): string {
  if (!raw) return "16:9";
  const normalized = raw.trim().replace("/", ":");
  if (VALID_ASPECT_RATIOS.has(normalized)) return normalized;
  const parts = normalized.split(":").map((n) => Number.parseFloat(n));
  if (
    parts.length === 2 &&
    Number.isFinite(parts[0]) &&
    Number.isFinite(parts[1]) &&
    parts[1]! > 0
  ) {
    const ratio = parts[0]! / parts[1]!;
    if (ratio >= 2.1) return "21:9";
    if (ratio >= 1.6) return "16:9";
    if (ratio >= 1.4) return "3:2";
    if (ratio >= 1.2) return "4:3";
    if (ratio >= 0.9) return "1:1";
    if (ratio >= 0.72) return "3:4";
    if (ratio >= 0.62) return "2:3";
    return "9:16";
  }
  return "16:9";
}

export const DEFAULT_MAX_STREAMING_IMAGE_SLOTS = Number.POSITIVE_INFINITY;

export interface PersonalVisualAssetCandidate {
  readonly id?: string | undefined;
  readonly name: string;
  readonly url: string;
  readonly role?: "logo" | "product" | "photo" | "reference" | undefined;
  readonly tags?: readonly string[] | undefined;
  /** Style-reference-only items must NEVER be embedded directly as webpage `<img>` slots. */
  readonly styleReferenceOnly?: boolean | undefined;
}

const SLOT_MATCH_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "image",
  "photo",
  "picture",
  "style",
  "minimal",
  "editorial",
  "studio",
  "background",
  "clean",
  "soft",
  "light",
  "dark",
  "high",
  "quality",
  "图片",
  "照片",
  "风格",
  "背景",
  "高清",
  "海报",
  "主视觉",
  "视觉",
  "物料",
  "封面",
  "配图",
  "主图",
  "首图",
  "品牌",
  "产品",
  "新品",
  "方案",
  "设计",
  "展示",
  "参考",
  "宣传",
  "系统",
  "页面",
  "网页",
  "官网",
  "模板",
  "poster",
  "banner",
  "cover",
  "visual",
  "brand",
  "product",
  "design",
  "hero",
  "key",
]);

function extractMatchTokens(raw: string): string[] {
  const tokens = new Set<string>();
  const lower = raw.toLowerCase();
  for (const m of lower.matchAll(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g)) {
    const t = m[0];
    if (SLOT_MATCH_STOP_WORDS.has(t)) continue;
    tokens.add(t);
    // Chinese phrases lack spaces: emit 2-char sliding bigrams so "手冲陶瓷滤杯实拍图" matches "手冲陶瓷滤杯特写产品图".
    if (/^[\u4e00-\u9fff]{3,}$/.test(t)) {
      for (let i = 0; i <= t.length - 2; i += 1) {
        const bg = t.slice(i, i + 2);
        if (!SLOT_MATCH_STOP_WORDS.has(bg)) tokens.add(bg);
      }
    }
  }
  return [...tokens];
}

/**
 * Tier-1 L4 Media Priority: matches a user's real personal library asset (product photo or
 * brand logo) directly to a declared HTML image slot in 0ms before invoking AI image generation.
 * Never returns `styleReferenceOnly` assets, and never reuses an already-claimed asset URL.
 */
export function matchPersonalAssetForImageSlot(
  slot: StreamingHtmlImageSlot,
  candidates: readonly PersonalVisualAssetCandidate[],
  alreadyUsedUrls: ReadonlySet<string>,
): PersonalVisualAssetCandidate | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  const usable = candidates.filter(
    (c) => !c.styleReferenceOnly && Boolean(c.url?.trim()) && !alreadyUsedUrls.has(c.url),
  );
  if (usable.length === 0) return undefined;

  const slotText = `${slot.slot} ${slot.prompt}`.toLowerCase();
  const slotTokens = extractMatchTokens(slotText);
  const slotWantsLogo = /(?:logo|标志|徽标|品牌标|wordmark|emblem)/i.test(slotText);

  let best: { candidate: PersonalVisualAssetCandidate; score: number } | undefined;
  for (const cand of usable) {
    const candText = `${cand.name} ${(cand.tags ?? []).join(" ")}`.toLowerCase();
    const isLogoCand = cand.role === "logo" || /(?:logo|标志|徽标)/i.test(candText);
    if (slotWantsLogo && isLogoCand) {
      return cand;
    }
    if (isLogoCand && !slotWantsLogo) continue;

    let score = 0;
    const candTokens = extractMatchTokens(candText);
    for (const ct of candTokens) {
      if (slotText.includes(ct)) score += ct.length >= 3 ? 4 : 2;
    }
    for (const st of slotTokens) {
      if (candText.includes(st)) score += st.length >= 3 ? 3 : 1;
    }
    if (cand.role === "product" && slot.role !== "atmosphere") {
      score += 2;
    }
    if (score >= 4 && (!best || score > best.score)) {
      best = { candidate: cand, score };
    }
  }
  return best?.candidate;
}

/**
 * Deterministically scans completed HTML tags (safe on partial streaming HTML) and extracts
 * up to `maxSlots` layout-authored image slots (`data-loom-image-prompt="..."`).
 */
export function extractDeclaredImageSlotsFromHtml(
  html: string,
  maxSlots = DEFAULT_MAX_STREAMING_IMAGE_SLOTS,
): readonly StreamingHtmlImageSlot[] {
  if (!html?.includes("data-loom-image-prompt")) return [];
  const cap = Number.isFinite(maxSlots)
    ? Math.max(1, Math.round(maxSlots))
    : Number.POSITIVE_INFINITY;
  const slots: StreamingHtmlImageSlot[] = [];
  const seenIds = new Set<string>();

  for (const match of html.matchAll(STREAM_DECLARED_SLOT_TAG_RE)) {
    if (slots.length >= cap) break;
    const attrs = match[2] ?? "";
    const prompt = (match[3] ?? match[4] ?? "").trim();
    if (!prompt) continue;

    // Skip slots that already have a real non-placeholder http/api/data src
    if (hasRealHydratedImageSrc(attrs)) continue;

    const existingSlotId = readHtmlAttr(attrs, "data-loom-img-slot");
    let slotId = existingSlotId || `stream-slot-${slots.length + 1}`;
    while (seenIds.has(slotId)) {
      slotId = `stream-slot-${slots.length + 1}-${seenIds.size + 1}`;
    }
    seenIds.add(slotId);

    const aspectRatio = normalizeImageAspectRatio(readHtmlAttr(attrs, "data-loom-aspect"));
    const rawSafe = readHtmlAttr(attrs, "data-loom-safe-zone") as LoomImageSafeZone | undefined;
    const safeZone = rawSafe && VALID_SAFE_ZONES.has(rawSafe) ? rawSafe : undefined;
    const rawRole = readHtmlAttr(attrs, "data-loom-image-role");
    const role: LoomImageRole | undefined =
      rawRole === "atmosphere" || rawRole === "subject" ? rawRole : undefined;
    const rawShotRole = readHtmlAttr(attrs, "data-loom-shot-role");
    const shotRole: LoomImageShotRole | undefined = isLoomImageShotRole(rawShotRole)
      ? rawShotRole
      : undefined;
    const rawTreatment = readHtmlAttr(attrs, "data-loom-treatment");
    const treatment: LoomImageTreatment | undefined = isLoomImageTreatment(rawTreatment)
      ? rawTreatment
      : undefined;
    const cutout =
      readHtmlAttr(attrs, "data-loom-cutout") === "true" ||
      treatment === "cutout" ||
      treatment === "layered-depth";
    const rawBg = readHtmlAttr(attrs, "data-loom-bg-hex");
    const bgHex = rawBg && /^#[0-9a-fA-F]{6}$/.test(rawBg) ? rawBg.toUpperCase() : undefined;

    slots.push({
      slot: slotId,
      prompt,
      aspectRatio,
      ...(safeZone ? { safeZone } : {}),
      ...(role ? { role } : {}),
      ...(shotRole ? { shotRole } : {}),
      ...(treatment ? { treatment } : {}),
      cutout,
      ...(bgHex ? { bgHex } : {}),
      index: slots.length,
    });
  }

  return slots;
}

/**
 * Stamps deterministic `data-loom-img-slot="stream-slot-N"` (and an aspect-ratio fallback style)
 * onto declared `data-loom-image-prompt` tags so the live progressive preview iframe and late
 * image-backfill pipeline can target each slot without DOM reloads.
 */
export function stampStreamingImageSlotIds(
  html: string,
  maxSlots = DEFAULT_MAX_STREAMING_IMAGE_SLOTS,
): string {
  if (!html?.includes("data-loom-image-prompt")) return html;
  const cap = Number.isFinite(maxSlots)
    ? Math.max(1, Math.round(maxSlots))
    : Number.POSITIVE_INFINITY;
  let cursor = 0;
  const seenIds = new Set<string>();

  return html.replace(
    STREAM_DECLARED_SLOT_TAG_RE,
    (full, tag: string, attrs: string, dqPrompt?: string, sqPrompt?: string) => {
      const prompt = (dqPrompt ?? sqPrompt ?? "").trim();
      if (!prompt || cursor >= cap) return full;
      if (hasRealHydratedImageSrc(attrs)) return full;

      cursor += 1;
      const existingSlotId = readHtmlAttr(attrs, "data-loom-img-slot");
      let slotId = existingSlotId || `stream-slot-${cursor}`;
      while (seenIds.has(slotId)) {
        slotId = `stream-slot-${cursor}-${seenIds.size + 1}`;
      }
      seenIds.add(slotId);

      const isSelfClosing = /\/\s*>$/.test(full);
      const rawAttrs = isSelfClosing ? attrs.replace(/\/\s*$/, "") : attrs;
      let nextAttrs = rawAttrs;
      if (!existingSlotId) {
        nextAttrs = `${nextAttrs} data-loom-img-slot="${escapeAttrValue(slotId)}"`;
      }
      const aspectRatio = normalizeImageAspectRatio(readHtmlAttr(rawAttrs, "data-loom-aspect"));
      const ratioCss = aspectRatio.replace(":", "/");
      const rawTreatment = readHtmlAttr(rawAttrs, "data-loom-treatment");
      const isCutoutLike =
        readHtmlAttr(rawAttrs, "data-loom-cutout") === "true" ||
        rawTreatment === "cutout" ||
        rawTreatment === "layered-depth";
      const hasFullBleedFill =
        /\bheight\s*:\s*100%/i.test(nextAttrs) || /\binset\s*:\s*0/i.test(nextAttrs);
      if (!/\baspect-ratio\s*:/i.test(nextAttrs) && !hasFullBleedFill) {
        if (/\bstyle\s*=\s*"([^"]*)"/i.test(nextAttrs)) {
          nextAttrs = nextAttrs.replace(
            /\bstyle\s*=\s*"([^"]*)"/i,
            (_m, s: string) => `style="${s.trim().replace(/;?$/, ";")}aspect-ratio:${ratioCss};"`,
          );
        } else {
          const fit = isCutoutLike ? "contain" : "cover";
          nextAttrs = `${nextAttrs} style="aspect-ratio:${ratioCss};width:100%;object-fit:${fit};display:block;"`;
        }
      }
      return `<${tag}${nextAttrs}${isSelfClosing ? " />" : ">"}`;
    },
  );
}

/**
 * Strips `data-loom-image-prompt` art-direction attributes once a slot's real image URL has been
 * resolved, turning it into a clean hydrated `<img>`. Unresolved in-flight slots keep their
 * `data-loom-img-slot` ID so late-backfill watchers can splice them in seamlessly.
 */
export function finalizeDeclaredImageSlotsInHtml(
  html: string,
  resolvedImages: ReadonlyMap<string, string>,
  maxSlots = DEFAULT_MAX_STREAMING_IMAGE_SLOTS,
): string {
  const stamped = stampStreamingImageSlotIds(html, maxSlots);
  if (resolvedImages.size === 0) return stamped;

  return stamped.replace(STREAM_DECLARED_SLOT_TAG_RE, (full, tag: string, attrs: string) => {
    const slotId = readHtmlAttr(attrs, "data-loom-img-slot");
    if (!slotId) return full;
    const url = resolvedImages.get(slotId);
    if (!url) return full;
    const safeUrl = escapeAttrValue(url);
    const isSelfClosing = /\/\s*>$/.test(full);
    const cleanedAttrs = (isSelfClosing ? attrs.replace(/\/\s*$/, "") : attrs)
      .replace(/\s*\bdata-loom-image-prompt\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-aspect\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-safe-zone\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-image-role\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-shot-role\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-placement\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-fusion\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-intent\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-cutout\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bdata-loom-bg-hex\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
      .trim();

    if (tag.toLowerCase() === "img") {
      return `<img src="${safeUrl}" data-loom-image-hydrated="true"${cleanedAttrs ? ` ${cleanedAttrs}` : ""} />`;
    }
    return `<${tag}${cleanedAttrs ? ` ${cleanedAttrs}` : ""}>`;
  });
}

/**
 * Combines user brand/product photos (highest priority) with the bound reference website's
 * visual style cover (up to 2 total reference paths) so generated webpage images inherit both
 * real brand products AND the reference website's exact art direction.
 */
export function composeMediaReferencePaths(
  brandImageRefs: readonly string[],
  styleReferencePath?: string,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const primaryBrand = brandImageRefs[0]?.trim();
  if (primaryBrand) {
    out.push(primaryBrand);
    seen.add(primaryBrand);
  }
  const cleanStyle = styleReferencePath?.trim();
  if (cleanStyle && !seen.has(cleanStyle)) {
    out.push(cleanStyle);
    seen.add(cleanStyle);
  }
  for (const extra of brandImageRefs.slice(1)) {
    if (out.length >= 2) break;
    const clean = extra.trim();
    if (clean && !seen.has(clean)) {
      out.push(clean);
      seen.add(clean);
    }
  }
  return out.slice(0, 2);
}

/**
 * Stages a reference website screenshot (`AgentInputImage`) into the agent's workspace under
 * `inputs/references/style-ref-<hash>.<ext>` so `mediaService.generate({ images })` can pass it
 * as a real visual style reference.
 */
export async function stageStyleReferenceImageForMedia(input: {
  readonly image: AgentInputImage | undefined;
  readonly scopedKey: string;
  readonly writeFile: (args: {
    readonly agentId: string;
    readonly path: string;
    readonly base64: string;
  }) => Promise<unknown>;
}): Promise<string | undefined> {
  const img = input.image;
  if (!img || img.data.byteLength === 0 || img.data.byteLength > 10 * 1024 * 1024) {
    return undefined;
  }
  const ext =
    img.mimeType === "image/jpeg"
      ? "jpg"
      : img.mimeType === "image/webp"
        ? "webp"
        : img.mimeType === "image/gif"
          ? "gif"
          : "png";
  const hash = createHash("sha256").update(img.data).digest("hex").slice(0, 12);
  const relPath = `inputs/references/style-ref-${hash}.${ext}`;
  try {
    await input.writeFile({
      agentId: input.scopedKey,
      path: relPath,
      base64: Buffer.from(img.data).toString("base64"),
    });
    return relPath;
  } catch {
    return undefined;
  }
}
