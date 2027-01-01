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

export type LoomImageTreatment =
  | "seamless-bleed"
  | "cutout"
  | "layered-depth"
  | "editorial-shape"
  | "illustrated-plate";

export type LoomImageShotRole =
  | "establishing"
  | "macro"
  | "scene"
  | "angle"
  | "scale"
  | "atmosphere";

export function isLoomImageShotRole(value: unknown): value is LoomImageShotRole {
  return (
    value === "establishing" ||
    value === "macro" ||
    value === "scene" ||
    value === "angle" ||
    value === "scale" ||
    value === "atmosphere"
  );
}

export function isLoomImageTreatment(value: unknown): value is LoomImageTreatment {
  return (
    value === "seamless-bleed" ||
    value === "cutout" ||
    value === "layered-depth" ||
    value === "editorial-shape" ||
    value === "illustrated-plate"
  );
}

export interface LoomImageSlotRequest {
  readonly prompt: string;
  readonly aspectRatio: string;
  readonly safeZone?: LoomImageSafeZone;
  readonly role?: LoomImageRole;
  readonly shotRole?: LoomImageShotRole;
  readonly treatment?: LoomImageTreatment;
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

const SHOT_ROLE_GUIDANCE: Record<LoomImageShotRole, string> = {
  establishing:
    "Shot role (Hero Establishing): commanding editorial hero frame with dramatic sculpted key-to-fill contrast, architectural staging, and unmistakable focal presence that anchors the whole brand world (never a bland front-on catalog packshot).",
  macro:
    "Shot role (Extreme Macro Craft): tight 100mm macro detail shot focusing on tactile material micro-texture, chamfered seams, brushed grain, or weave with shallow f/2.0 depth of field and raking directional side light.",
  scene:
    "Shot role (Environmental Scene): authentic lived-in workspace or human-scale real-world environment with foreground depth layers, natural directional ambient light, and honest spatial story.",
  angle:
    "Shot role (Bold Perspective / Angle): deliberate low-angle architectural, dramatic three-quarter, or crisp top-down geometric composition that breaks repetitive eye-level catalog framing.",
  scale:
    "Shot role (Spatial Scale & Contrast): wide editorial frame emphasizing physical proportion against real companion objects and generous calm negative space.",
  atmosphere:
    "Shot role (Quiet Closing Atmosphere): restrained optical light study, subtle shadow falloff, and calm tonal breathability designed to close the narrative without visual noise.",
};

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

function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.35;
}

/**
 * Extracts the authoritative webpage ground hex & physical luminance polarity from either:
 * 1. Modern v6 `:root` CSS tokens (`--surface-base`, `--bg-canvas`, `--color-bg`, `--bg-primary`), or
 * 2. Legacy v4 YAML `dark:` / `light:` `background:` blocks.
 * Shared across both image and video art-direction so generated media seamlessly melts into the page.
 */
export function extractDesignSystemGroundHint(designSystemText?: string): {
  readonly hex?: string;
  readonly isDark?: boolean;
} {
  if (!designSystemText) return {};

  // 1. Modern v6 `:root` token extraction (physical luminance determines polarity accurately!)
  const v6CssMatch =
    /--(?:surface-base|bg-canvas|color-bg|bg-primary|canvas-bg)\s*:\s*(#[0-9a-fA-F]{6})\b/i.exec(
      designSystemText,
    );
  if (v6CssMatch?.[1]) {
    const hex = v6CssMatch[1].toUpperCase();
    return { hex, isDark: isDarkHexColor(hex) };
  }

  // 2. Legacy YAML fallback (`dark:` / `light:` `background: #XXXXXX`)
  const darkSection = /dark:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  );
  const lightSection = /light:\s*\n[\s\S]*?background:\s*["']?(#[0-9a-fA-F]{6})["']?/i.exec(
    designSystemText,
  );
  const mentionsDark =
    /measured dark polarity|matte-dark|dark mode|polarity:\s*["']?dark\b|background:\s*["']?#0[0-9a-f]{5}/i.test(
      designSystemText,
    );
  if (mentionsDark && darkSection?.[1]) {
    const hex = darkSection[1].toUpperCase();
    return { hex, isDark: isDarkHexColor(hex) };
  }
  if (lightSection?.[1]) {
    const hex = lightSection[1].toUpperCase();
    return { hex, isDark: isDarkHexColor(hex) };
  }
  if (darkSection?.[1]) {
    const hex = darkSection[1].toUpperCase();
    return { hex, isDark: isDarkHexColor(hex) };
  }
  return {};
}

const NON_PHOTO_MEDIUM_RE =
  /\b(?:illustration|illustrated|lithograph|engraving|risograph|woodblock|watercolor|gouache|editorial\s+graphic|flat\s+graphic|3d\s+render|octane|blender|isometric\s+3d|clay\s+render|minimalist\s+3d)\b/i;

function sanitizeStyleAnchorForSlot(
  rawAnchor: string | undefined,
  options: {
    readonly rawPrompt: string;
    readonly isTransparentTreatment: boolean;
    readonly isIllustratedPlate: boolean;
  },
): string | undefined {
  const trimmed = rawAnchor?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length >= 40 && options.rawPrompt.includes(trimmed.slice(0, 48))) {
    return undefined;
  }
  let cleaned = trimmed
    .replace(/;\s*no\s+embedded\s+text,\s*no\s+letters,\s*no\s+watermarks[^;]*$/i, "")
    .replace(/[.;,\s]+$/, "")
    .trim();
  if (options.isTransparentTreatment) {
    cleaned = cleaned
      .replace(/\s*\(never\s+(?:force|fake)\s+flat[^)]*\)/gi, "")
      .replace(
        /\b(?:resting\s+|set\s+|placed\s+|photographed\s+)?on\s+(?:a\s+|an\s+|the\s+)?(?:dark|light|warm|cool|matte|chiseled|raw|polished|brushed|textured|natural|solid|wooden|stone|concrete|basalt|marble|linen|slate|ceramic|terrazzo|wood|tabletop|table|desk|counter|plinth|pedestal|surface|ground|backdrop|floor)\b[^;,.]*/gi,
        "",
      )
      .replace(/\s*([,;])\s*\1+/g, "$1 ")
      .replace(/^[,;\s]+|[,;\s]+$/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  if (
    options.isIllustratedPlate &&
    /\b(?:editorial\s+photography|medium-format\s+camera|35mm)\b/i.test(cleaned)
  ) {
    cleaned = cleaned
      .split(";")
      .map((seg) => seg.trim())
      .filter((seg) => seg && !/\b(?:photography|camera|35mm|lens|photoreal)\b/i.test(seg))
      .join("; ")
      .trim();
  }
  return cleaned || undefined;
}

export function buildArtDirectedImagePrompt(input: {
  rawPrompt: string;
  safeZone?: LoomImageSafeZone;
  role?: LoomImageRole;
  shotRole?: LoomImageShotRole;
  treatment?: LoomImageTreatment;
  cutout?: boolean;
  nativeTransparent?: boolean;
  bgHex?: string;
  designSystemText?: string;
  styleAnchor?: string;
  hasStyleReference?: boolean;
}): string {
  const ground = extractDesignSystemGroundHint(input.designSystemText);
  const explicitHex =
    input.bgHex && /^#[0-9a-fA-F]{6}$/.test(input.bgHex.trim())
      ? input.bgHex.trim().toUpperCase()
      : undefined;
  const effectiveGroundHex = explicitHex ?? ground.hex;
  const effectiveIsDark = explicitHex ? isDarkHexColor(explicitHex) : ground.isDark;
  const rawPrompt = input.rawPrompt.trim();
  const parts: string[] = [rawPrompt];
  const isTransparentTreatment =
    input.cutout || input.treatment === "cutout" || input.treatment === "layered-depth";
  const isIllustratedPlate = input.treatment === "illustrated-plate";
  const isNonPhotoMedium =
    isIllustratedPlate || NON_PHOTO_MEDIUM_RE.test(`${rawPrompt}\n${input.styleAnchor ?? ""}`);
  const effectiveSafeZone =
    input.safeZone ?? (input.role === "atmosphere" ? "atmosphere-backdrop" : undefined);

  if (input.shotRole && SHOT_ROLE_GUIDANCE[input.shotRole] && !isTransparentTreatment) {
    parts.push(SHOT_ROLE_GUIDANCE[input.shotRole]);
  }
  if (effectiveSafeZone && SAFE_ZONE_GUIDANCE[effectiveSafeZone] && !isTransparentTreatment) {
    parts.push(SAFE_ZONE_GUIDANCE[effectiveSafeZone]);
  }
  if (isTransparentTreatment && input.nativeTransparent) {
    parts.push(
      "Transparent background PNG (true RGBA alpha=0 transparent background): museum-grade commercial studio object with tactile material micro-texture, crisp rim separation, and complete silhouette floating freely with generous breathing margin — zero backdrop box, zero ground rectangle, zero checkerboard pattern, zero baked-in drop shadow, zero glossy plastic CGI sheen, and zero cut-off edges so it overlays cleanly above typography and graphic layers.",
    );
  } else if (isTransparentTreatment) {
    // Opaque image models (e.g. Grok/Flux/Qwen) hallucinate ugly grey-and-white Photoshop
    // checkerboards if prompted for "transparent PNG"! Instead, lock a 100% uniform solid studio
    // backdrop matching the exact slide ground hex so CSS blend/feather masks melt it invisibly.
    const solidHex = effectiveGroundHex || (effectiveIsDark ? "#090D16" : "#FAF8F4");
    parts.push(
      `Isolated museum-grade commercial studio object with tactile real-world material texture and clean directional rim light, photographed against a 100% pure uniform flat solid background (${solidHex} seamless studio sweep — strictly NO checkerboard pattern, NO transparency grid, NO borders, NO floor horizon line, NO background props, NO plastic CGI sheen, generous clean margin around the complete silhouette).`,
    );
  } else if (input.treatment === "seamless-bleed") {
    const hexNote = effectiveGroundHex
      ? ` exact hex ${effectiveGroundHex}`
      : " the page ground tone";
    const mediumCue = isNonPhotoMedium
      ? "deliberate tactile craft texture and single cohesive directional light"
      : "authentic optical lens depth, single directional key light with tactile surface micro-texture";
    parts.push(
      `Seamless background-melted framing: ${mediumCue}; subject emerges organically out of solid${hexNote} studio ground with smooth edge vignette falloff fading invisibly into${hexNote} toward the typography zone — zero rectangular frame, zero border, zero harsh horizon cut.`,
    );
  } else if (isIllustratedPlate) {
    const hexNote = effectiveGroundHex
      ? ` exact ground hex ${effectiveGroundHex}`
      : " the slide background tone";
    parts.push(
      `Editorial lithograph / fine museum-catalog graphic plate harmonized directly onto${hexNote} (${effectiveIsDark ? "delicate warm metallic/chalk linework and muted tonal washes on deep matte ground" : "refined monochrome ink engraving and restrained accent wash on warm archival paper"}): deliberate printmaking texture, clean edge falloff, zero rectangular borders, zero embedded labels, captions, or letters inside the artwork (crisp editable labels will be overlaid in HTML).`,
    );
  } else if (input.treatment === "editorial-shape") {
    const mediumCue = isNonPhotoMedium
      ? "Cohesive gallery artwork with deliberate tactile surface texture, single directional key light"
      : "Editorial gallery photography with authentic optical lens rendering, single directional key light, tactile surface micro-texture";
    parts.push(
      `${mediumCue}, and balanced negative-space breathing room around the focal subject so architectural non-rectangular crops showcase the subject cleanly without clipping.${effectiveGroundHex ? ` Harmonize ambient shadow tones with ${effectiveGroundHex}.` : ""}`,
    );
  } else if (effectiveSafeZone === "atmosphere-backdrop") {
    parts.push(
      `Studio atmosphere: soft directional light falloff and subtle tactile grain harmonized with ${effectiveGroundHex ?? (effectiveIsDark ? "deep matte dark ground" : "calm neutral light ground")} — strictly NO generic neon fog, NO floating abstract glowing spheres.`,
    );
  } else if (effectiveGroundHex) {
    const mediumCue = isNonPhotoMedium
      ? "Cohesive art direction & color harmony: deliberate tactile surface texture and single directional key light"
      : "Editorial photography craft & color harmony: authentic optical lens depth, single cohesive directional key light with natural shadow roll-off, rich tactile material micro-texture";
    parts.push(
      `${mediumCue}, harmonized cleanly with ground ${effectiveGroundHex} (${effectiveIsDark ? "refined dark studio key light, zero garish neon glow" : "natural diffused architectural light, restrained contrast"}).`,
    );
  } else {
    parts.push(
      isNonPhotoMedium
        ? "Cohesive art direction: single directional key light, deliberate tactile texture, and restrained tonal hierarchy."
        : "Editorial photography craft: authentic optical lens depth, single cohesive directional key light with natural shadow roll-off, and rich tactile real-world material texture.",
    );
  }
  if (input.hasStyleReference) {
    parts.push(
      "Style reference alignment: match the visual medium, lighting mood, color temperature, and art direction of the attached style reference image while creating original brand-new subject matter (never copy reference logos, text, or UI chrome).",
    );
  }
  const cleanAnchor = sanitizeStyleAnchorForSlot(input.styleAnchor, {
    rawPrompt,
    isTransparentTreatment,
    isIllustratedPlate,
  });
  if (cleanAnchor) {
    parts.push(`Cohesive site art direction: ${cleanAnchor}.`);
  }
  parts.push(
    "Quality & purity redlines: strictly NO text, NO letters, NO numbers, NO watermarks, NO UI chrome, NO glossy plastic AI CGI sheen, NO oversaturated HDR, NO generic purple-blue neon mist, and NO stiff stock-photo poses.",
  );
  return parts.join(" ");
}

const IMAGE_SLOT_RE =
  /<img\b([^>]*?\bdata-loom-image-prompt\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)\/?>/gi;

/**
 * Resolves `<img data-loom-image-prompt="..." data-loom-aspect="16:9" data-loom-safe-zone="left-50" />`
 * slots in parallel via the provided generator callback (defaults to maxSlots=6 to match the
 * streaming image-slot protocol).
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

  const maxSlots =
    options?.maxSlots !== undefined && Number.isFinite(options.maxSlots)
      ? Math.max(1, Math.round(options.maxSlots))
      : Number.POSITIVE_INFINITY;
  for (const m of html.matchAll(IMAGE_SLOT_RE)) {
    const attrs = m[1] || "";
    const rawPrompt = (m[2] || m[3] || "").trim();
    if (!rawPrompt) continue;
    const aspectRatio = extractAttr(attrs, "data-loom-aspect") || "16:9";
    const rawSafe = extractAttr(attrs, "data-loom-safe-zone") as LoomImageSafeZone | null;
    const rawRole = extractAttr(attrs, "data-loom-image-role");
    const role: LoomImageRole | undefined =
      rawRole === "atmosphere" || rawRole === "subject" ? rawRole : undefined;
    const rawShotRole = extractAttr(attrs, "data-loom-shot-role");
    const shotRole: LoomImageShotRole | undefined = isLoomImageShotRole(rawShotRole)
      ? rawShotRole
      : undefined;
    const safeZone = rawSafe && rawSafe in SAFE_ZONE_GUIDANCE ? rawSafe : undefined;
    const rawTreatment = extractAttr(attrs, "data-loom-treatment");
    const treatment: LoomImageTreatment | undefined = isLoomImageTreatment(rawTreatment)
      ? rawTreatment
      : undefined;
    const cutout =
      extractAttr(attrs, "data-loom-cutout") === "true" ||
      treatment === "cutout" ||
      treatment === "layered-depth";
    const bgHex = extractAttr(attrs, "data-loom-bg-hex") ?? undefined;

    const enrichedPrompt = buildArtDirectedImagePrompt({
      rawPrompt,
      safeZone,
      role,
      ...(shotRole ? { shotRole } : {}),
      treatment,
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
        ...(shotRole ? { shotRole } : {}),
        ...(treatment ? { treatment } : {}),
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
        .replace(/\s*\bdata-loom-shot-role\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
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
