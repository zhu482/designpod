import type { WebAssetTaxonomy } from "./asset-taxonomy.js";

export type DesignSystemModality = "web" | "image" | "video" | "markdown" | "preset";
export type DesignSystemDensity = "compact" | "comfortable" | "airy";
export type DesignSystemCaptureMode = "quick" | "deep";

export const DESIGN_SYSTEM_REQUIRED_THEME_KEYS = [
  "primary",
  "on-primary",
  "primary-container",
  "on-primary-container",
  "secondary",
  "on-secondary",
  "secondary-container",
  "on-secondary-container",
  "success",
  "on-success",
  "success-container",
  "on-success-container",
  "warning",
  "on-warning",
  "warning-container",
  "on-warning-container",
  "error",
  "on-error",
  "error-container",
  "on-error-container",
  "background",
  "on-background",
  "surface",
  "surface-container-lowest",
  "surface-container-low",
  "surface-container",
  "surface-container-high",
  "on-surface",
  "on-surface-variant",
  "outline",
  "outline-variant",
] as const;

export type DesignSystemThemeKey = (typeof DESIGN_SYSTEM_REQUIRED_THEME_KEYS)[number];
export type DesignSystemThemeColors = Record<DesignSystemThemeKey, string>;

export interface DesignSystemTypographyTier {
  readonly fontFamily: string;
  readonly substitute: string;
  readonly fallback: string;
  readonly fontSize: string;
  readonly fontWeight: number;
  readonly lineHeight: string;
  readonly letterSpacing: string;
}

export interface DesignSystemSurfaceLevel {
  readonly level: number;
  readonly name: string;
  readonly value: string;
  readonly purpose: string;
}

export interface DesignSystemMotionToken {
  readonly duration: string;
  readonly delay?: string;
  readonly timingFunction: string;
}

export interface DesignSystemPatternRecipe {
  readonly name: string;
  readonly role: string;
  readonly recipe: string;
}

export interface DesignSystemMaterialsCraft {
  readonly archetype: string;
  readonly "ground-texture": string;
  readonly "glass-optics": Readonly<Record<string, string>>;
  readonly "edge-specular": Readonly<Record<string, string>>;
  readonly "shadow-craft": Readonly<Record<string, string>>;
  readonly "asset-icon-finish": Readonly<Record<string, string>>;
}

export interface DesignSystemCraftRules {
  readonly "focal-hierarchy": Readonly<Record<string, string | number | boolean>>;
  readonly "proximity-rhythm": Readonly<Record<string, string | number | boolean>>;
  readonly "element-radii": Readonly<Record<string, string>>;
  readonly "icon-craft": Readonly<Record<string, string | boolean>>;
  readonly "asset-generation-boundary": Readonly<Record<string, string | boolean>>;
}

export interface DesignSystemCompositionSpec {
  readonly gridSystem:
    | "12-column"
    | "asymmetric-split"
    | "bento-modular"
    | "sidebar-workbench"
    | "editorial-column";
  readonly heroArchetype:
    | "editorial-left"
    | "centered-focus"
    | "split-media"
    | "full-bleed-immersive"
    | "workbench-preview";
  readonly heroAlignment: "left" | "center";
  readonly heroRestraint: "minimal-quiet" | "balanced" | "rich-showcase";
  readonly whitespaceRatio: "compact-dense" | "balanced-editorial" | "generous-gallery";
  readonly sectionRhythm: string;
  readonly maxContentWidth: string;
  readonly navPattern: "minimal-pill-cta" | "standard-links" | "sidebar-rail";
}

export interface DesignSystemSpecIR {
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly modality: DesignSystemModality;
  readonly captureMode: DesignSystemCaptureMode;
  readonly density: DesignSystemDensity;
  readonly confidence: number;
  readonly overview: string;
  readonly colorsSummary: string;
  readonly colors: {
    readonly accents?: Readonly<Record<string, string>>;
    readonly gradients?: Readonly<Record<string, string>>;
    readonly light: Partial<DesignSystemThemeColors>;
    readonly dark: Partial<DesignSystemThemeColors>;
  };
  readonly typographySummary: string;
  readonly typography: Readonly<Record<string, Partial<DesignSystemTypographyTier>>>;
  readonly layoutSummary: string;
  readonly spacing: Readonly<Record<string, string>>;
  readonly composition?: DesignSystemCompositionSpec;
  readonly elevationSummary: string;
  readonly surfaceLevels: readonly DesignSystemSurfaceLevel[];
  readonly elevation: Readonly<Record<string, string>>;
  readonly materialsSummary: string;
  readonly materials: DesignSystemMaterialsCraft;
  readonly shapesSummary: string;
  readonly rounded: Readonly<Record<string, string>>;
  readonly craftSummary: string;
  readonly craft: DesignSystemCraftRules;
  readonly signatureComponents: readonly DesignSystemPatternRecipe[];
  readonly motionSummary: string;
  readonly motion: Readonly<Record<string, DesignSystemMotionToken>>;
  readonly imagerySummary: string;
  readonly voiceSummary: string;
  readonly dos: readonly string[];
  readonly donts: readonly string[];
  readonly componentsIndex?: readonly string[];
  readonly provenanceNote: string;
  readonly preprocessMs?: number;
  readonly colorFidelityScore?: number;
}

export interface DesignSystemContrastAuditSummary {
  readonly total: number;
  readonly beforePass: number;
  readonly afterPass: number;
  readonly fixes: readonly string[];
}

export interface DesignSystemAuditGates {
  readonly yamlParsedOk: boolean;
  readonly yamlError: string | null;
  readonly frontmatterOk: boolean;
  readonly symmetryOk: boolean;
  readonly contrastOk: boolean;
  readonly typoCompleteOk: boolean;
  readonly motionCleanOk: boolean;
  readonly sigComponentsOk: boolean;
  readonly dosDontsOk: boolean;
  readonly elementRadiiOk: boolean;
  readonly proseYamlConsistentOk: boolean;
  readonly materialsCraftOk: boolean;
  readonly visualizerFlatCoreOk: boolean;
  readonly strayProseHexes: readonly string[];
  readonly allPassed: boolean;
}

export interface DesignSystemAuditReport {
  readonly gates: DesignSystemAuditGates;
  readonly lightAudit: DesignSystemContrastAuditSummary;
  readonly darkAudit: DesignSystemContrastAuditSummary;
  readonly scoreBreakdown: {
    readonly schemaAndYaml: number;
    readonly contrastAndSymmetry: number;
    readonly typographyAndFallback: number;
    readonly componentsAndMotion: number;
    readonly guardrailsAndProvenance: number;
    readonly colorFidelity: number;
  };
  readonly totalScore: number;
}

export interface DesignSystemPreviewFrame {
  readonly url: string;
  readonly label: string;
  readonly scrollRatio?: number;
}

export interface DesignSystemFacets {
  readonly domain?: readonly string[];
  readonly style?: readonly string[];
  readonly layout?: readonly string[];
  readonly mood?: readonly string[];
  readonly pageType?: readonly string[];
}

export type DesignSystemDepth = "full" | "visual";

export type DesignSystemGranularity = "site" | "section";

export type DesignSystemPageArchetype =
  | "product-flagship"
  | "saas-tool"
  | "brand-commerce"
  | "editorial-story"
  | "studio-portfolio";

export interface DesignSystemV3Blueprint {
  readonly schema:
    | "loom.design-system/v3"
    | "loom.design-system/v4"
    | "loom.design-system/v6"
    | "loom.design-system/v7";
  /** L2 2x2 depth: `full` carries modular acts & native motion; `visual` carries visual tokens/skin only. */
  readonly depth?: DesignSystemDepth;
  /** L2 2x2 granularity: whole-site specification vs single reusable section module. */
  readonly granularity?: DesignSystemGranularity;
  /** Standardized 5-way page archetype for high-precision routing before vibe scoring. */
  readonly pageArchetype?: DesignSystemPageArchetype;
  /** Detected semantic section blocks (e.g. pricing, faq-accordion, comparison, marquee). */
  readonly sectionBlocks?: readonly string[];
  /** Live-measured motion primitives (e.g. scroll-tilt-parallax, scroll-blur-focus, sticky-chapter-stage). */
  readonly motionPrimitives?: readonly string[];
  /** Detected interactive UI patterns (e.g. billing-cycle-toggle, tab-content-switch). */
  readonly interactionPatterns?: readonly string[];
  /** Concise aesthetic & structural summary used for structured ranking and future vector embedding. */
  readonly aestheticSummary?: string;
  readonly tagline?: string;
  readonly liveUrl?: string;
  readonly polarity: "light" | "dark";
  readonly motionTier: 0 | 1 | 2 | 3;
  readonly facets: DesignSystemFacets;
  readonly tags: readonly string[];
  readonly firstImpression?: string;
  readonly aestheticDna: Readonly<Record<string, string>>;
  readonly visualSignatures: readonly string[];
  readonly colorRatio?: string;
  readonly heroGradient?: string;
  readonly typographyVoice?: string;
  readonly cjkGuidance?: string;
  readonly navPattern?: string;
  readonly heroArchetype?: string;
  readonly sectionCadence: readonly string[];
  readonly imageryMedium?: string;
  readonly imageryStyle?: string;
  readonly mediaPlacement: Readonly<Record<string, string>>;
  readonly imagePromptDna?: string;
  readonly motionCharacter?: string;
  readonly motionRules: Readonly<Record<string, string>>;
  readonly dos: readonly string[];
  readonly donts: readonly string[];
  readonly voiceRules?: string;
  readonly microCraft?: readonly string[];
  readonly responsiveSummary?: readonly string[];
  readonly knownGaps?: readonly string[];
  readonly tokenRefErrors?: readonly string[];
}

/**
 * Normalized visualizer-ready data parsed directly from a v3.0 (or legacy v2.4) DESIGN.md.
 * Drives both the Design Assets Library page and the Interactive Canvas Design Asset Card.
 */
export interface DesignSystemParsedView {
  readonly frontmatter: Readonly<Record<string, string | number | boolean>>;
  readonly overview: string;
  readonly colors: {
    readonly topLevel: Readonly<Record<string, string>>;
    readonly light: Readonly<Record<string, string>>;
    readonly dark: Readonly<Record<string, string>>;
  };
  readonly typography: Readonly<Record<string, DesignSystemTypographyTier>>;
  readonly spacing: Readonly<Record<string, string>>;
  readonly composition?: DesignSystemCompositionSpec;
  readonly elevation: Readonly<Record<string, string>>;
  readonly materials: Readonly<Record<string, unknown>>;
  readonly rounded: Readonly<Record<string, string>>;
  readonly craft: Readonly<Record<string, unknown>>;
  readonly motion: Readonly<Record<string, DesignSystemMotionToken>>;
  readonly components: readonly string[];
  readonly v3?: DesignSystemV3Blueprint;
}

export interface DesignSystemVersionSnapshot {
  readonly versionId: string;
  readonly createdAt: string;
  readonly note: string;
  readonly markdown: string;
  readonly tokensCss: string;
  readonly audit: DesignSystemAuditReport;
}

export interface DesignSystemAsset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly source: string;
  readonly liveUrl?: string;
  readonly schemaVersion?: "2.4" | "3.0" | "4.0" | "6.0" | "7.0";
  /** L2 2x2 depth: `full` (complete modular skeleton & motion) vs `visual` (skin/tokens only, default for legacy). */
  readonly depth?: DesignSystemDepth;
  /** L2 2x2 granularity: `site` (whole website) vs `section` (single reusable section block). */
  readonly granularity?: DesignSystemGranularity;
  readonly pageArchetype?: DesignSystemPageArchetype;
  readonly sectionBlocks?: readonly string[];
  readonly motionPrimitives?: readonly string[];
  readonly interactionPatterns?: readonly string[];
  /** For `granularity: "section"` blocks sliced from a full-site parent spec. */
  readonly parentSpecId?: string;
  /** Concise aesthetic & structural summary persisted for structured retrieval and future vector slot. */
  readonly aestheticSummary?: string;
  readonly modality: DesignSystemModality;
  readonly density: DesignSystemDensity;
  readonly confidence: number;
  readonly tags: readonly string[];
  readonly tagsEn?: readonly string[];
  readonly facets?: DesignSystemFacets;
  /** Unified Asset Taxonomy v1 structured 13-dim facets + 1-9 aestheticScore. */
  readonly taxonomy?: WebAssetTaxonomy | undefined;
  readonly motionTier?: 0 | 1 | 2 | 3;
  readonly isPreset: boolean;
  readonly currentVersionId: string;
  readonly versionCount: number;
  readonly versions: readonly DesignSystemVersionSnapshot[];
  readonly coverImageUrl?: string;
  readonly brandIconUrl?: string;
  readonly previewImages?: readonly string[];
  readonly previewFrames?: readonly DesignSystemPreviewFrame[];
  readonly markdown: string;
  readonly tokensCss: string;
  readonly parsed: DesignSystemParsedView;
  readonly audit: DesignSystemAuditReport;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DesignSystemAssetSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly source: string;
  readonly liveUrl?: string;
  readonly schemaVersion?: "2.4" | "3.0" | "4.0" | "6.0" | "7.0";
  /** L2 2x2 depth: `full` (complete modular skeleton & motion) vs `visual` (skin/tokens only, default for legacy). */
  readonly depth?: DesignSystemDepth;
  /** L2 2x2 granularity: `site` (whole website) vs `section` (single reusable section block). */
  readonly granularity?: DesignSystemGranularity;
  readonly pageArchetype?: DesignSystemPageArchetype;
  readonly sectionBlocks?: readonly string[];
  readonly motionPrimitives?: readonly string[];
  readonly interactionPatterns?: readonly string[];
  /** For `granularity: "section"` blocks sliced from a full-site parent spec. */
  readonly parentSpecId?: string;
  /** Concise aesthetic & structural summary persisted for structured retrieval and future vector slot. */
  readonly aestheticSummary?: string;
  readonly modality: DesignSystemModality;
  readonly density: DesignSystemDensity;
  readonly confidence: number;
  readonly tags: readonly string[];
  readonly tagsEn?: readonly string[];
  readonly facets?: DesignSystemFacets;
  /** Unified Asset Taxonomy v1 structured 13-dim facets + 1-9 aestheticScore. */
  readonly taxonomy?: WebAssetTaxonomy | undefined;
  readonly motionTier?: 0 | 1 | 2 | 3;
  readonly isPreset: boolean;
  readonly currentVersionId: string;
  readonly versionCount: number;
  readonly coverImageUrl?: string;
  readonly brandIconUrl?: string;
  readonly previewFrames?: readonly DesignSystemPreviewFrame[];
  readonly previewSwatches: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: string;
  }[];
  readonly previewTheme?: {
    readonly isDark: boolean;
    readonly background: string;
    readonly surface: string;
    readonly ink: string;
    readonly mutedInk: string;
    readonly primary: string;
    readonly onPrimary: string;
    readonly border: string;
    readonly dots: readonly string[];
  };
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly materialArchetype: string;
  readonly auditScore: number;
  readonly auditPassed: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DesignSystemListResponse {
  readonly ok: true;
  readonly assets: readonly DesignSystemAssetSummary[];
}

export interface DesignSystemBrowserSnapshotInput {
  readonly url: string;
  readonly title?: string;
  readonly viewportWidth?: number;
  readonly colors?: readonly {
    readonly hex: string;
    readonly role: string;
    readonly count: number;
  }[];
  readonly fonts?: readonly {
    readonly role: string;
    readonly family: string;
    readonly sizePx: number;
    readonly weight: string;
  }[];
  readonly layoutSummary?: string;
}

export interface DesignSystemExtractInput {
  readonly mode: "url" | "browser-session" | "browser-snapshot" | "image" | "video" | "html";
  readonly url?: string;
  /** Optional remote image URL (for image extraction without base64 upload or fallback cover). */
  readonly imageUrl?: string;
  /** Inline HTML source for extracting a design system directly from a generated webpage. */
  readonly html?: string;
  /** Optional label/path describing the extraction source (e.g., workspace HTML path). */
  readonly sourceLabel?: string;
  readonly sessionId?: string;
  readonly snapshot?: DesignSystemBrowserSnapshotInput;
  readonly coverBase64?: string;
  readonly base64?: string;
  readonly mime?: string;
  readonly filename?: string;
  readonly name?: string;
  readonly captureMode?: DesignSystemCaptureMode;
  readonly tags?: readonly string[];
}

export interface DesignSystemCanvasCardSnapshot {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly schemaVersion?: "2.4" | "3.0" | "4.0" | "6.0" | "7.0";
  readonly depth?: DesignSystemDepth;
  readonly granularity?: DesignSystemGranularity;
  readonly coverImageUrl?: string;
  readonly brandIconUrl?: string;
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly auditScore: number;
  readonly previewTheme: {
    readonly isDark: boolean;
    readonly background: string;
    readonly surface: string;
    readonly ink: string;
    readonly mutedInk: string;
    readonly primary: string;
    readonly onPrimary: string;
    readonly border: string;
    readonly dots: readonly string[];
  };
}

function isHexDarkLuminance(hex: string | undefined): boolean | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum < 0.36;
}

/**
 * Single source of truth for building a Canvas Design System Card snapshot & preview theme
 * from a compiled `DesignSystemAsset` (shared by BrowserCanvasNode & BrowserDetailWorkspace).
 */
export function buildDesignSystemPreviewSnapshot(
  asset: DesignSystemAsset,
): DesignSystemCanvasCardSnapshot {
  const light = asset.parsed.colors.light;
  const dark = asset.parsed.colors.dark;
  const topAccents = Object.values(asset.parsed.colors.topLevel).filter((v) =>
    /^#[0-9A-Fa-f]{6}$/.test(v),
  );
  const explicitPolarity = asset.parsed.v3?.polarity;
  const bgLumDark = isHexDarkLuminance(light.background || dark.background);
  const isDark =
    explicitPolarity === "dark"
      ? true
      : explicitPolarity === "light"
        ? false
        : bgLumDark !== null
          ? bgLumDark
          : /dark|obsidian-beam|metal-beams/i.test(
              String(asset.parsed.materials.archetype || ""),
            ) || /dark|暗黑/i.test(`${asset.name} ${asset.tags.join(" ")}`);
  const active = isDark ? dark : light;
  const dots = Array.from(
    new Set(
      [active.primary, ...topAccents, active.secondary, active.surface, active.background].filter(
        (v): v is string => Boolean(v && /^#[0-9A-Fa-f]{6}$/.test(v)),
      ),
    ),
  ).slice(0, 5);

  const typo = asset.parsed.typography;
  const displayFont =
    typo["display-xl"]?.fontFamily ||
    typo["display-md"]?.fontFamily ||
    typo["headline-lg"]?.fontFamily ||
    Object.values(typo)[0]?.fontFamily ||
    "Inter";
  const bodyFont = typo["body-md"]?.fontFamily || typo["body-lg"]?.fontFamily || "Inter";

  return {
    id: asset.id,
    name: asset.name,
    description: asset.description,
    source: asset.source,
    ...(asset.schemaVersion ? { schemaVersion: asset.schemaVersion } : {}),
    ...(asset.depth ? { depth: asset.depth } : {}),
    ...(asset.granularity ? { granularity: asset.granularity } : {}),
    ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
    ...(asset.brandIconUrl ? { brandIconUrl: asset.brandIconUrl } : {}),
    displayFont,
    bodyFont,
    auditScore: asset.audit.totalScore,
    previewTheme: {
      isDark,
      background: active.background || (isDark ? "#0C0D10" : "#F5F5F7"),
      surface: active.surface || (isDark ? "#17181E" : "#FFFFFF"),
      ink: active["on-background"] || (isDark ? "#F5F5F7" : "#141518"),
      mutedInk: active["on-surface-variant"] || (isDark ? "#9EA3B0" : "#6C727B"),
      primary: active.primary || (isDark ? "#FFFFFF" : "#141518"),
      onPrimary: active["on-primary"] || (isDark ? "#0C0D10" : "#FFFFFF"),
      border:
        active["outline-variant"] || (isDark ? "rgba(255,255,255,0.14)" : "rgba(12,18,24,0.10)"),
      dots,
    },
  };
}

export interface DesignSystemImportInput {
  readonly markdown: string;
  readonly name?: string;
  readonly source?: string;
  readonly liveUrl?: string;
  readonly tags?: readonly string[];
  readonly facets?: DesignSystemFacets;
  readonly coverImageUrl?: string;
  readonly brandIconUrl?: string;
  readonly previewFrames?: readonly DesignSystemPreviewFrame[];
}

export interface DesignSystemPatchInput {
  readonly name?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly markdown?: string;
  readonly note?: string;
}

export interface DesignSystemExportBundle {
  readonly id: string;
  readonly name: string;
  readonly versionId: string;
  readonly files: {
    readonly "DESIGN.md": string;
    readonly "tokens.css": string;
    readonly "design-tokens.json": string;
  };
}
