import type { LoomMediaCapabilityTier } from "@loom/engine/web-design";
import type { StagedExistingAsset } from "./design-packet.js";

export interface DesignSystemMediaDna {
  readonly surfaceMode: "light" | "dark";
  readonly groundHex?: string | undefined;
  readonly accentHexes: readonly string[];
  readonly moodSummary?: string | undefined;
  readonly styleAnchor: string;
}

export interface PlannedArtifactImageSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string | undefined;
  readonly role?: "subject" | "atmosphere" | undefined;
  readonly autoPlanned?: boolean | undefined;
}

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|avif)$/i;
const LOGO_ONLY_SLOT_RE = /\b(?:logo|brand-mark|wordmark|favicon|avatar|badge|icon)\b/i;
const DATA_ONLY_DASHBOARD_RE =
  /(?:后台管理系统|数据看板|控制台|仪表盘|admin dashboard|analytics console|crm table|erp)/i;

function normalizeHex6(raw: string): string | undefined {
  const clean = raw.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(clean)) return clean;
  if (/^#[0-9A-F]{3}$/.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return undefined;
}

function relativeLuminance(hex6: string): number {
  const r = Number.parseInt(hex6.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex6.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex6.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Deterministically extracts visual palette, surface polarity, and material mood from DESIGN.md
 * so generated webpage/PPT photos melt seamlessly into the page's exact aesthetic.
 */
export function extractDesignSystemMediaDna(
  designSystemText?: string,
  designBriefText?: string,
): DesignSystemMediaDna {
  const text = `${designSystemText ?? ""}\n${designBriefText ?? ""}`.trim();
  const bgLineMatch =
    /(?:background|surface|canvas|ground|背景|底色)[^\n#]{0,40}(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))/i.exec(
      text,
    );
  const accentMatches = [
    ...text.matchAll(
      /(?:primary|accent|brand|highlight|主色|强调色)[^\n#]{0,40}(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))/gi,
    ),
  ];

  const allHexes: string[] = [];
  for (const m of text.matchAll(HEX_COLOR_RE)) {
    const hex6 = normalizeHex6(m[0]);
    if (hex6 && !allHexes.includes(hex6)) {
      allHexes.push(hex6);
    }
  }

  const groundHex = (bgLineMatch?.[1] ? normalizeHex6(bgLineMatch[1]) : undefined) ?? allHexes[0];
  const accentHexes: string[] = [];
  for (const m of accentMatches) {
    const hex6 = m[1] ? normalizeHex6(m[1]) : undefined;
    if (hex6 && hex6 !== groundHex && !accentHexes.includes(hex6)) {
      accentHexes.push(hex6);
    }
    if (accentHexes.length >= 2) break;
  }
  if (accentHexes.length === 0) {
    for (const hex of allHexes) {
      if (hex !== groundHex && !accentHexes.includes(hex)) {
        accentHexes.push(hex);
        if (accentHexes.length >= 2) break;
      }
    }
  }

  const explicitDark = /\b(?:dark\s*mode|obsidian|noir|深色模式|暗黑|黑曜石)\b/i.test(text);
  const explicitLight = /\b(?:light\s*mode|editorial\s*paper|浅色模式|雾感浅色|极简白)\b/i.test(
    text,
  );
  const surfaceMode: "light" | "dark" = groundHex
    ? relativeLuminance(groundHex) < 0.35
      ? "dark"
      : "light"
    : explicitDark && !explicitLight
      ? "dark"
      : "light";

  const moodTokens: string[] = [];
  if (/(?:editorial|杂志|画册|期刊|minimal|极简)/i.test(text)) moodTokens.push("editorial minimal");
  if (/(?:warm|organic|paper|ceramic|咖啡|温润|自然|木质)/i.test(text)) {
    moodTokens.push("warm tactile organic lighting");
  }
  if (/(?:luxury|flagship|obsidian|studio|奢华|旗舰|黑曜石|金属)/i.test(text)) {
    moodTokens.push("refined flagship studio craft");
  }
  if (/(?:swiss|grid|precision|technical|工业|精密|现代几何)/i.test(text)) {
    moodTokens.push("clean architectural precision");
  }
  const moodSummary =
    moodTokens.length > 0
      ? moodTokens.slice(0, 2).join(", ")
      : surfaceMode === "dark"
        ? "refined moody studio photography"
        : "clean natural architectural daylight photography";

  const anchorParts: string[] = [moodSummary];
  anchorParts.push(
    surfaceMode === "dark"
      ? "authentic moody low-key spatial environment with natural directional lighting and deep tonal depth (preserve real environment depth, never fake flat cutout backdrop)"
      : "authentic natural daylight physical environment with calm tonal harmony and generous negative space (preserve real spatial depth, never force flat solid hex cutout background)",
  );
  if (accentHexes.length > 0) {
    anchorParts.push(`subtle restrained brand accent echo (${accentHexes.join(", ")})`);
  }
  anchorParts.push(
    "shot on medium-format editorial camera with natural lens falloff and subtle physical material grain, authentic editorial photography craft, realistic textures, zero CGI/3D render look, zero plastic AI sheen, no embedded text, no generic 3D glass spheres, no glowing neon brains, no floating purple-blue particles",
  );

  return {
    surfaceMode,
    ...(groundHex ? { groundHex } : {}),
    accentHexes,
    moodSummary,
    styleAnchor: anchorParts.join("; "),
  };
}

/**
 * Collects up to 2 workspace-relative image paths from staged user/brand assets so generated
 * webpage/PPT visuals inherit real product look & brand palette.
 */
export function collectBrandImageReferencePaths(
  existingAssets: readonly StagedExistingAsset[],
  extraStagedPaths: readonly string[] = [],
): string[] {
  const prioritized: string[] = [];
  const fallbackLogos: string[] = [];
  const seen = new Set<string>();

  for (const asset of existingAssets) {
    const rel = asset.relPath.trim();
    if (!rel || !IMAGE_FILE_EXT_RE.test(rel) || seen.has(rel)) continue;
    seen.add(rel);
    if (LOGO_ONLY_SLOT_RE.test(asset.slot) || LOGO_ONLY_SLOT_RE.test(asset.label)) {
      fallbackLogos.push(rel);
    } else {
      prioritized.push(rel);
    }
  }

  for (const raw of extraStagedPaths) {
    const rel = raw.trim();
    if (!rel || !IMAGE_FILE_EXT_RE.test(rel) || seen.has(rel)) continue;
    seen.add(rel);
    prioritized.push(rel);
  }

  return [...prioritized, ...fallbackLogos].slice(0, 2);
}

/**
 * Auto-plans 1–2 brand-coherent bespoke image slots when a new visual webpage or presentation
 * has image generation enabled, no explicit `images` passed, and no non-logo hero photos staged.
 */
export function planBrandCoherentImageSpecs(input: {
  readonly format: "webpage" | "presentation" | "document";
  readonly prompt: string;
  readonly title: string;
  readonly explicitSpecs: readonly PlannedArtifactImageSpec[];
  readonly existingAssets: readonly StagedExistingAsset[];
  readonly hasImageProvider: boolean;
  readonly effectiveMediaTier?: LoomMediaCapabilityTier | undefined;
  readonly isRevision: boolean;
  readonly dna: DesignSystemMediaDna;
}): readonly PlannedArtifactImageSpec[] {
  if (input.format === "document" || input.effectiveMediaTier === "code-only") {
    return [];
  }
  if (input.explicitSpecs.length > 0) {
    return input.explicitSpecs;
  }
  if (!input.hasImageProvider || input.isRevision) {
    return [];
  }

  // Only suppress auto-planned bespoke hero photos when the user EXPLICITLY attached real
  // non-logo photos/visuals (never let background auto-recalled library items cancel bespoke photos).
  const hasRealVisualAsset = input.existingAssets.some(
    (asset) =>
      !asset.autoRecalled &&
      IMAGE_FILE_EXT_RE.test(asset.relPath) &&
      !LOGO_ONLY_SLOT_RE.test(asset.slot) &&
      !LOGO_ONLY_SLOT_RE.test(asset.label),
  );
  if (hasRealVisualAsset) {
    return [];
  }

  const subject = `${input.title.trim() ? `${input.title.trim()} — ` : ""}${input.prompt.trim().slice(0, 180)}`;
  const isDataDashboard = DATA_ONLY_DASHBOARD_RE.test(subject);
  if (isDataDashboard) {
    return [];
  }

  const heroSpec: PlannedArtifactImageSpec = {
    slot: "hero-visual",
    role: "atmosphere",
    aspectRatio: "16:9",
    autoPlanned: true,
    prompt: `Editorial hero visual photography for: ${subject}. Clean focal composition with generous calm breathing space, ${input.dna.styleAnchor}.`,
  };

  if (input.format === "presentation") {
    return [heroSpec];
  }

  const featureSpec: PlannedArtifactImageSpec = {
    slot: "feature-visual",
    role: "subject",
    aspectRatio: "4:3",
    autoPlanned: true,
    prompt: `Close-up material & craft detail photography supporting: ${subject}. Cohesive palette and lighting matching the hero scene, ${input.dna.styleAnchor}.`,
  };

  return [heroSpec, featureSpec];
}

/**
 * Enriches a standalone webpage image prompt with the bound Design System's photographic DNA
 * (authentic spatial lighting, medium-format editorial grain, anti-CGI/anti-plastic guardrails)
 * without overriding the subject or forcing a flat cutout backdrop.
 */
export function enrichWebpageMediaPrompt(rawPrompt: string, dna: DesignSystemMediaDna): string {
  const clean = rawPrompt.trim();
  if (!clean) return clean;
  if (/medium-format editorial camera|editorial photography craft/i.test(clean)) {
    return clean;
  }
  return `${clean}. Art direction & lighting: ${dna.styleAnchor}.`;
}
