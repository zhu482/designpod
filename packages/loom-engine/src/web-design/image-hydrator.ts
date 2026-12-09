/**
 * Art-directed HTML image slot hydrator (`<img data-loom-image-prompt="..." ... />`).
 *
 * Bridges webpage layout and AI image generation under a shared visual contract:
 * - Injects active DESIGN.md ground hex, lighting polarity, and cohesive style anchor.
 * - Translates layout `data-loom-safe-zone` into explicit negative-space framing instructions
 *   so headlines and buttons land on quiet, clean canvas rather than colliding with the subject.
 * - Supports transparent cutout overlays (`data-loom-cutout="true"`) for zero-seam integration.
 * - Runs up to 3 image slots in parallel; safely skips without leaving broken `src=""` if no
 *   image generator is configured.
 */

export type LoomImageSafeZone =
  | "left-50"
  | "right-50"
  | "center-clear"
  | "top-40"
  | "bottom-40"
  | "edge-frame"
  | "full-bleed-clean"
  | "atmosphere-backdrop";

export type LoomImageRole = "subject" | "atmosphere";

export interface LoomImageSlotRequest {
  readonly prompt: string;
  readonly aspectRatio: string;
  readonly safeZone?: LoomImageSafeZone;
  readonly role?: LoomImageRole;
  readonly cutout: boolean;
  readonly bgHex?: string;
  readonly index: number;
}

export type LoomImageGeneratorCallback = (
  req: LoomImageSlotRequest,
) => Promise<{ readonly url: string } | null>;

export interface HydrateImagesResult {
  readonly html: string;
  readonly totalSlots: number;
  readonly hydratedCount: number;
  readonly skippedCount: number;
}

const SAFE_ZONE_GUIDANCE: Record<LoomImageSafeZone, string> = {
  "left-50":
    "Composition rule: place the main visual subject strictly on the right third of the frame; keep the left 50% clean, quiet, low-texture negative space seamlessly matching the ground color for overlaid webpage typography.",
  "right-50":
    "Composition rule: place the main visual subject strictly on the left third of the frame; keep the right 50% clean, quiet, low-texture negative space seamlessly matching the ground color for overlaid webpage typography.",
  "center-clear":
    "Composition rule: frame visual elements gently around the outer edges and corners, keeping the central 55% completely clean uniform ground color so centered webpage headings remain unobstructed.",
  "top-40":
    "Composition rule: anchor the main visual subject in the lower half of the frame; keep the top 40% calm open negative space matching the ground tone for overlaid headings.",
  "bottom-40":
    "Composition rule: anchor the main visual subject in the upper half of the frame; keep the bottom 40% calm open negative space fading cleanly into the ground tone.",
  "edge-frame":
    "Composition rule: clean editorial studio object/illustration centered with generous breathing margins on all sides so it integrates seamlessly without harsh edge cropping.",
  "full-bleed-clean":
    "Composition rule: balanced gallery-grade full-bleed framing with restrained contrast and cohesive lighting.",
  "atmosphere-backdrop":
    "Composition rule (atmospheric backdrop): pure breathing ambient light field (optical bokeh, dappled sunlight, volumetric light shafts, or soft tactile 35mm film-grain studio light) engineered to sit behind translucent glass UI windows and oversized display typography; smooth natural edge falloff with zero sharp foreground objects, zero distracting clutter, and generous calm open breathing space.",
};

function extractAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function extractGroundColorHint(designSystemText?: string): { hex?: string; isDark?: boolean } {
  if (!designSystemText) return {};
  const darkSection = /dark:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  );
  const lightSection = /light:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  );
  const mentionsDark =
    /measured dark polarity|matte-dark|dark mode|background:\s*["']?#0[0-9a-f]{5}/i.test(
      designSystemText,
    );
  if (mentionsDark && darkSection?.[1]) {
    return { hex: darkSection[1].toUpperCase(), isDark: true };
  }
  if (lightSection?.[1]) {
    return { hex: lightSection[1].toUpperCase(), isDark: false };
  }
  return {};
}

export function buildArtDirectedImagePrompt(input: {
  rawPrompt: string;
  safeZone?: LoomImageSafeZone;
  role?: LoomImageRole;
  cutout?: boolean;
  bgHex?: string;
  designSystemText?: string;
  styleAnchor?: string;
  hasStyleReference?: boolean;
}): string {
  const ground = extractGroundColorHint(input.designSystemText);
  const explicitHex =
    input.bgHex && /^#[0-9a-fA-F]{6}$/.test(input.bgHex.trim())
      ? input.bgHex.trim().toUpperCase()
      : undefined;
  const effectiveGroundHex = explicitHex ?? ground.hex;
  const effectiveIsDark = explicitHex
    ? 0.2126 * (Number.parseInt(explicitHex.slice(1, 3), 16) / 255) +
        0.7152 * (Number.parseInt(explicitHex.slice(3, 5), 16) / 255) +
        0.0722 * (Number.parseInt(explicitHex.slice(5, 7), 16) / 255) <
      0.35
    : ground.isDark;
  const parts: string[] = [input.rawPrompt.trim()];
  const effectiveSafeZone =
    input.safeZone ?? (input.role === "atmosphere" ? "atmosphere-backdrop" : undefined);

  if (effectiveSafeZone && SAFE_ZONE_GUIDANCE[effectiveSafeZone]) {
    parts.push(SAFE_ZONE_GUIDANCE[effectiveSafeZone]);
  }
  if (input.cutout) {
    parts.push(
      "Isolated subject with clean silhouette on a pure solid background suitable for transparent cutout overlay; zero ground clutter or cut-off edges.",
    );
  } else if (effectiveGroundHex) {
    parts.push(
      `Color & lighting harmony: harmonize ambient background and shadow edges cleanly with webpage ground ${effectiveGroundHex} (${effectiveIsDark ? "refined dark studio lighting, no garish neon glow" : "clean natural diffused studio lighting"}).`,
    );
  }
  if (input.hasStyleReference) {
    parts.push(
      "Style reference alignment: match the visual medium, lighting mood, color temperature, and art direction of the attached style reference image while creating original brand-new subject matter (never copy reference logos, text, or UI chrome).",
    );
  }
  if (input.styleAnchor?.trim()) {
    parts.push(`Cohesive site art direction: ${input.styleAnchor.trim()}.`);
  }
  parts.push(
    "Hard constraint: strictly NO text, NO letters, NO numbers, NO watermarks, NO UI chrome inside the image.",
  );
  return parts.join(" ");
}

const IMAGE_SLOT_RE =
  /<img\b([^>]*?\bdata-loom-image-prompt\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)\/?>/gi;

/**
 * Resolves `<img data-loom-image-prompt="..." data-loom-aspect="16:9" data-loom-safe-zone="left-50" />`
 * slots in parallel via the provided generator callback (capped at maxSlots=3).
 */
export async function hydrateLoomImagesInHtml(
  html: string,
  options?: {
    generateImage?: LoomImageGeneratorCallback;
    designSystemText?: string;
    styleAnchor?: string;
    maxSlots?: number;
  },
): Promise<HydrateImagesResult> {
  if (!html || !/data-loom-image-prompt=/i.test(html)) {
    return { html, totalSlots: 0, hydratedCount: 0, skippedCount: 0 };
  }

  const slots: Array<{
    full: string;
    attrs: string;
    req: LoomImageSlotRequest;
  }> = [];

  const maxSlots = Math.max(1, Math.min(6, options?.maxSlots ?? 3));
  for (const m of html.matchAll(IMAGE_SLOT_RE)) {
    const attrs = m[1] || "";
    const rawPrompt = (m[2] || m[3] || "").trim();
    if (!rawPrompt) continue;
    const aspectRatio = extractAttr(attrs, "data-loom-aspect") || "16:9";
    const rawSafe = extractAttr(attrs, "data-loom-safe-zone") as LoomImageSafeZone | null;
    const rawRole = extractAttr(attrs, "data-loom-image-role");
    const role: LoomImageRole | undefined =
      rawRole === "atmosphere" || rawRole === "subject" ? rawRole : undefined;
    const safeZone = rawSafe && rawSafe in SAFE_ZONE_GUIDANCE ? rawSafe : undefined;
    const cutout = extractAttr(attrs, "data-loom-cutout") === "true";
    const bgHex = extractAttr(attrs, "data-loom-bg-hex") ?? undefined;

    const enrichedPrompt = buildArtDirectedImagePrompt({
      rawPrompt,
      safeZone,
      role,
      cutout,
      bgHex,
      designSystemText: options?.designSystemText,
      styleAnchor: options?.styleAnchor,
    });

    slots.push({
      full: m[0],
      attrs,
      req: {
        prompt: enrichedPrompt,
        aspectRatio,
        safeZone,
        role,
        cutout,
        ...(bgHex ? { bgHex } : {}),
        index: slots.length,
      },
    });
  }

  if (slots.length === 0) {
    return { html, totalSlots: 0, hydratedCount: 0, skippedCount: 0 };
  }

  if (!options?.generateImage) {
    return { html, totalSlots: slots.length, hydratedCount: 0, skippedCount: slots.length };
  }

  const activeSlots = slots.slice(0, maxSlots);
  const results = await Promise.all(
    activeSlots.map(async (slot) => {
      try {
        return await options.generateImage!(slot.req);
      } catch {
        return null;
      }
    }),
  );

  let hydratedCount = 0;
  let skippedCount = 0;
  let slotCursor = 0;

  const escapeAttr = (value: string): string =>
    value
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const nextHtml = html.replace(
    IMAGE_SLOT_RE,
    (full, attrs: string, dqPrompt?: string, sqPrompt?: string) => {
      const rawPrompt = (dqPrompt || sqPrompt || "").trim();
      if (!rawPrompt) {
        return full;
      }
      const idx = slotCursor++;
      const resolved = idx < results.length ? results[idx] : null;
      if (!resolved?.url) {
        skippedCount++;
        return full;
      }
      hydratedCount++;
      const cleanedAttrs = attrs
        .replace(/\s*\bdata-loom-image-prompt\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-aspect\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-safe-zone\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-image-role\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-cutout\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bdata-loom-bg-hex\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
        .trim();
      return `<img src="${escapeAttr(resolved.url)}" data-loom-image-hydrated="true"${cleanedAttrs ? ` ${cleanedAttrs}` : ""} />`;
    },
  );

  return {
    html: nextHtml,
    totalSlots: slots.length,
    hydratedCount,
    skippedCount,
  };
}
