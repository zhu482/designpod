import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemDensity,
  DesignSystemExportBundle,
  DesignSystemImportInput,
  DesignSystemModality,
  DesignSystemPatchInput,
  DesignSystemSpecIR,
  DesignSystemVersionSnapshot,
} from "@designpod/canvas-contracts/design-system";
import type {
  DesignSystemColorHue,
  DesignSystemFilterState,
  DesignSystemFontStyle,
  DesignSystemTone,
  DesignSystemWebsiteCategoryId,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  computeDesignSystemFilterCounts,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import { writeFileAtomicSync } from "../atomic-fs.js";
import { resolveDesignSystemsMirrorBase } from "../cloud-mirror.js";
import type {
  CloudDesignSystemSearchInput,
  CloudDesignSystemSearchResponse,
} from "../inspiration/cloud-search-client.js";
import {
  CloudAestheticSearchClient,
  CloudSearchHttpError,
} from "../inspiration/cloud-search-client.js";
import { isLoomZhLocale } from "../locale-utils.js";
import {
  auditDesignSystemMarkdown,
  buildDesignTokensJson,
  buildTokensCss,
  compileDesignSystemSpec,
  resolveDesignSystemDepth,
} from "./compiler.js";
import { findSimilarDesignSystems } from "./l2-asset-retrieval.js";
import { BUILT_IN_DESIGN_SYSTEM_PRESETS } from "./presets.js";

const PRESET_TAG_ZH_TO_EN: Readonly<Record<string, string>> = {
  官方精选: "Official Pick",
  官方预置: "Official Preset",
  浅色风格: "Light",
  暗黑风格: "Dark",
  来自灵感: "From Inspiration",
  我的提取: "My Extracts",
  网页提取: "Web Extract",
  视频提取: "Video Extract",
  图片提取: "Image Extract",
  导入规范: "Imported Spec",
};

const BUILT_IN_PRESET_BY_ID = new Map(
  BUILT_IN_DESIGN_SYSTEM_PRESETS.map((preset) => [preset.presetId, preset] as const),
);

function translatePresetTags(tags: readonly string[]): readonly string[] {
  return tags.map((tag) => PRESET_TAG_ZH_TO_EN[tag] ?? tag);
}

export function localizeDesignSystemSummary(
  summary: DesignSystemAssetSummary,
  locale?: string | null,
): DesignSystemAssetSummary {
  if (isLoomZhLocale(locale)) return summary;
  return {
    ...summary,
    description: summary.descriptionEn?.trim() || summary.description,
    tags:
      summary.tagsEn && summary.tagsEn.length > 0
        ? summary.tagsEn
        : translatePresetTags(summary.tags),
  };
}

export function localizeDesignSystemAsset(
  asset: DesignSystemAsset,
  locale?: string | null,
): DesignSystemAsset {
  if (isLoomZhLocale(locale)) return asset;
  return {
    ...asset,
    description: asset.descriptionEn?.trim() || asset.description,
    tags: asset.tagsEn && asset.tagsEn.length > 0 ? asset.tagsEn : translatePresetTags(asset.tags),
  };
}

interface PersistedDesignSystemLegacyState {
  readonly schemaVersion: 1;
  readonly seededPresets: readonly string[];
  readonly assets: readonly DesignSystemAsset[];
}

interface PersistedDesignSystemIndex {
  readonly schemaVersion: 2;
  readonly seededPresets: readonly string[];
  readonly summaries: readonly DesignSystemAssetSummary[];
}

export class DesignSystemReferencedError extends Error {
  readonly referencedBy: readonly string[];
  constructor(id: string, referencedBy: readonly string[]) {
    super(
      `Design system "${id}" is currently referenced by ${referencedBy.length} canvas card(s).`,
    );
    this.name = "DesignSystemReferencedError";
    this.referencedBy = referencedBy;
  }
}

function safeItemFilename(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  return `${clean || "asset"}.json`;
}

export function summarizeAsset(asset: DesignSystemAsset): DesignSystemAssetSummary {
  const light = asset.parsed.colors.light;
  const dark = asset.parsed.colors.dark;
  const top = asset.parsed.colors.topLevel;
  const hexTopAccents = Object.entries(top).filter(([, v]) => /^#[0-9A-Fa-f]{6}$/.test(v));
  const firstAccentEntry = hexTopAccents[0];
  const materialArchetype = String(asset.parsed.materials.archetype || "custom");
  const isDarkPrimary =
    asset.parsed.v3?.polarity !== undefined
      ? asset.parsed.v3.polarity === "dark"
      : /dark|obsidian-beam|metal-beams/i.test(materialArchetype) ||
        /dark|暗黑/i.test(`${asset.name} ${asset.tags.join(" ")}`);
  const active = isDarkPrimary ? dark : light;

  const previewSwatches = [
    { key: "primary", label: "Primary", value: active.primary || "#141518" },
    { key: "secondary", label: "Secondary", value: active.secondary || "#6C727B" },
    firstAccentEntry
      ? { key: firstAccentEntry[0], label: firstAccentEntry[0], value: firstAccentEntry[1] }
      : { key: "background", label: "Background", value: active.background || "#F5F5F7" },
    { key: "surface", label: "Surface", value: active.surface || "#FFFFFF" },
  ];

  const dotCandidates = [
    active.primary,
    ...hexTopAccents.map(([, v]) => v),
    active.secondary,
    active.surface,
    active.background,
  ].filter((v): v is string => Boolean(v && /^#[0-9A-Fa-f]{6}$/.test(v)));
  const uniqueDots = Array.from(new Set(dotCandidates.map((c) => c.toUpperCase()))).slice(0, 5);

  const previewTheme = {
    isDark: isDarkPrimary,
    background: active.background || (isDarkPrimary ? "#07080A" : "#F5F5F7"),
    surface: active.surface || (isDarkPrimary ? "#131419" : "#FFFFFF"),
    ink: active["on-background"] || active["on-surface"] || (isDarkPrimary ? "#F5F5F7" : "#141518"),
    mutedInk: active["on-surface-variant"] || (isDarkPrimary ? "#9EA3B0" : "#6C727B"),
    primary: active.primary || (isDarkPrimary ? "#FFFFFF" : "#141518"),
    onPrimary: active["on-primary"] || (isDarkPrimary ? "#07080A" : "#FFFFFF"),
    border: active["outline-variant"] || (isDarkPrimary ? "#262832" : "#E7E8EC"),
    dots: uniqueDots,
  };

  const typoValues = Object.values(asset.parsed.typography);
  const primaryFace = (raw: string | undefined, fallback: string): string => {
    const first = (raw || "").split(",")[0]?.replace(/["']/g, "").trim();
    return first || fallback;
  };
  const displayFont = primaryFace(
    asset.parsed.typography["display-xl"]?.fontFamily ||
      asset.parsed.typography["display-md"]?.fontFamily ||
      asset.parsed.typography["headline-lg"]?.fontFamily ||
      typoValues[0]?.fontFamily,
    "Inter",
  );
  const bodyFont = primaryFace(
    asset.parsed.typography["body-md"]?.fontFamily ||
      asset.parsed.typography["body-lg"]?.fontFamily ||
      typoValues[1]?.fontFamily,
    "Inter",
  );

  const resolvedLiveUrl = asset.liveUrl || asset.parsed.v3?.liveUrl;
  const resolvedFacets = asset.facets || asset.parsed.v3?.facets;
  const resolvedMotionTier = asset.motionTier ?? asset.parsed.v3?.motionTier;
  const resolvedSchemaVersion =
    asset.schemaVersion ||
    (asset.parsed.v3?.schema === "loom.design-system/v7"
      ? "7.0"
      : asset.parsed.v3?.schema === "loom.design-system/v6"
        ? "6.0"
        : asset.parsed.v3?.schema === "loom.design-system/v4"
          ? "4.0"
          : asset.parsed.v3
            ? "3.0"
            : undefined);
  const resolvedPageArchetype = asset.pageArchetype || asset.parsed.v3?.pageArchetype;
  const resolvedSectionBlocks = asset.sectionBlocks || asset.parsed.v3?.sectionBlocks;
  const resolvedMotionPrimitives = asset.motionPrimitives || asset.parsed.v3?.motionPrimitives;
  const resolvedInteractionPatterns =
    asset.interactionPatterns || asset.parsed.v3?.interactionPatterns;
  const resolvedDepth =
    asset.depth ||
    asset.parsed.v3?.depth ||
    resolveDesignSystemDepth({
      schema: asset.parsed.v3?.schema,
      schemaVersion: resolvedSchemaVersion,
      markdown: asset.markdown,
    });
  const resolvedGranularity = asset.granularity || asset.parsed.v3?.granularity || "site";
  const resolvedAestheticSummary =
    asset.aestheticSummary || asset.parsed.v3?.aestheticSummary || asset.taxonomy?.visualSummary;

  return {
    id: asset.id,
    name: asset.name,
    description: asset.description,
    ...(asset.descriptionEn ? { descriptionEn: asset.descriptionEn } : {}),
    source: asset.source,
    ...(resolvedLiveUrl ? { liveUrl: resolvedLiveUrl } : {}),
    ...(resolvedSchemaVersion ? { schemaVersion: resolvedSchemaVersion } : {}),
    depth: resolvedDepth,
    granularity: resolvedGranularity,
    ...(resolvedPageArchetype ? { pageArchetype: resolvedPageArchetype } : {}),
    ...(resolvedSectionBlocks && resolvedSectionBlocks.length > 0
      ? { sectionBlocks: resolvedSectionBlocks }
      : {}),
    ...(resolvedMotionPrimitives && resolvedMotionPrimitives.length > 0
      ? { motionPrimitives: resolvedMotionPrimitives }
      : {}),
    ...(resolvedInteractionPatterns && resolvedInteractionPatterns.length > 0
      ? { interactionPatterns: resolvedInteractionPatterns }
      : {}),
    ...(asset.parentSpecId ? { parentSpecId: asset.parentSpecId } : {}),
    ...(resolvedAestheticSummary ? { aestheticSummary: resolvedAestheticSummary } : {}),
    modality: asset.modality,
    density: asset.density,
    confidence: asset.confidence,
    tags: asset.tags,
    ...(asset.tagsEn && asset.tagsEn.length > 0 ? { tagsEn: asset.tagsEn } : {}),
    ...(resolvedFacets ? { facets: resolvedFacets } : {}),
    ...(asset.taxonomy ? { taxonomy: asset.taxonomy } : {}),
    ...(resolvedMotionTier !== undefined ? { motionTier: resolvedMotionTier } : {}),
    isPreset: asset.isPreset,
    currentVersionId: asset.currentVersionId,
    versionCount: asset.versionCount,
    ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
    ...(asset.brandIconUrl ? { brandIconUrl: asset.brandIconUrl } : {}),
    ...(asset.previewFrames && asset.previewFrames.length > 0
      ? { previewFrames: asset.previewFrames }
      : {}),
    previewSwatches,
    previewTheme,
    displayFont,
    bodyFont,
    materialArchetype,
    auditScore: asset.audit.totalScore,
    auditPassed: asset.audit.gates.allPassed,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  };
}

function normalizeDensity(raw: unknown): DesignSystemDensity {
  if (raw === "compact" || raw === "comfortable" || raw === "airy") return raw;
  return "comfortable";
}

function normalizeModality(raw: unknown): DesignSystemModality {
  if (
    raw === "web" ||
    raw === "image" ||
    raw === "video" ||
    raw === "markdown" ||
    raw === "preset"
  ) {
    return raw;
  }
  return "markdown";
}

// Cloud mirror resolution is centralized in ../cloud-mirror.js (resolveDesignSystemsMirrorBase).

const CLOUD_ITEM_CACHE_MAX = 64;

/**
 * Split-storage Design System Store (v2):
 * - Local disk (`index.json` + `items/<id>.json`) stores user-owned Personal Library systems
 *   plus built-in offline presets for local/offline fallback.
 * - Official market catalog search and full DESIGN.md retrieval go exclusively through the
 *   authenticated, rate-limited `CloudAestheticSearchClient` (`search.bezier.top`), never
 *   downloading bulk public R2 manifests.
 */
export class LoomDesignSystemStore {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private readonly itemsDir: string;
  private readonly legacyStatePath: string;
  private readonly cloudClient: CloudAestheticSearchClient;
  private index: PersistedDesignSystemIndex;
  private readonly itemCache = new Map<string, DesignSystemAsset>();
  private readonly cloudItemCache = new Map<string, DesignSystemAsset>();
  private readonly inflightItems = new Map<string, Promise<DesignSystemAsset | null>>();
  private lastIndexMtimeMs = 0;

  constructor(rootDir: string, cloudClient?: CloudAestheticSearchClient) {
    this.rootDir = rootDir;
    this.cloudClient = cloudClient ?? new CloudAestheticSearchClient();
    this.indexPath = join(rootDir, "index.json");
    this.itemsDir = join(rootDir, "items");
    this.legacyStatePath = join(rootDir, "design-systems.json");
    if (!existsSync(this.rootDir)) mkdirSync(this.rootDir, { recursive: true });
    if (!existsSync(this.itemsDir)) mkdirSync(this.itemsDir, { recursive: true });
    this.index = this.loadAndSeed();
    this.syncMtime();
  }

  private rememberCloudItem(asset: DesignSystemAsset): void {
    this.cloudItemCache.delete(asset.id);
    this.cloudItemCache.set(asset.id, asset);
    while (this.cloudItemCache.size > CLOUD_ITEM_CACHE_MAX) {
      const oldest = this.cloudItemCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cloudItemCache.delete(oldest);
    }
  }

  private itemPath(id: string): string {
    return join(this.itemsDir, safeItemFilename(id));
  }

  private writeItemFile(asset: DesignSystemAsset): void {
    if (!existsSync(this.itemsDir)) mkdirSync(this.itemsDir, { recursive: true });
    writeFileSync(this.itemPath(asset.id), JSON.stringify(asset), "utf8");
    this.itemCache.set(asset.id, asset);
  }

  private removeItemFile(id: string): void {
    this.itemCache.delete(id);
    const p = this.itemPath(id);
    try {
      if (existsSync(p)) rmSync(p, { force: true });
    } catch {
      // ignore
    }
  }

  private lastIndexSize = 0;

  private syncMtime(): void {
    try {
      if (existsSync(this.indexPath)) {
        const info = statSync(this.indexPath);
        this.lastIndexMtimeMs = info.mtimeMs;
        this.lastIndexSize = info.size;
      }
    } catch {
      // ignore
    }
  }

  private refreshIfChangedOnDisk(): void {
    try {
      if (!existsSync(this.indexPath)) return;
      const info = statSync(this.indexPath);
      if (info.mtimeMs !== this.lastIndexMtimeMs || info.size !== this.lastIndexSize) {
        const raw = JSON.parse(readFileSync(this.indexPath, "utf8")) as PersistedDesignSystemIndex;
        if (raw && Array.isArray(raw.summaries)) {
          this.index = raw;
          this.lastIndexMtimeMs = info.mtimeMs;
          this.lastIndexSize = info.size;
          this.itemCache.clear();
        }
      }
    } catch {
      // ignore transient read error
    }
  }

  private persistIndex(next: PersistedDesignSystemIndex): void {
    this.index = next;
    writeFileAtomicSync(this.indexPath, JSON.stringify(next));
    this.syncMtime();
  }

  private loadAndSeed(): PersistedDesignSystemIndex {
    // 1. Prefer v2 split index
    if (existsSync(this.indexPath)) {
      try {
        const raw = JSON.parse(readFileSync(this.indexPath, "utf8")) as PersistedDesignSystemIndex;
        if (raw && Array.isArray(raw.summaries)) {
          return this.ensurePresetsSeeded(raw);
        }
      } catch {
        // fall through
      }
    }

    // 2. Migrate legacy v1 design-systems.json cleanly if present
    if (existsSync(this.legacyStatePath)) {
      try {
        const legacy = JSON.parse(
          readFileSync(this.legacyStatePath, "utf8"),
        ) as PersistedDesignSystemLegacyState;
        if (legacy && Array.isArray(legacy.assets)) {
          const summaries: DesignSystemAssetSummary[] = [];
          for (const asset of legacy.assets) {
            this.writeItemFile(asset);
            summaries.push(summarizeAsset(asset));
          }
          const migrated: PersistedDesignSystemIndex = {
            schemaVersion: 2,
            seededPresets: legacy.seededPresets ?? [],
            summaries,
          };
          const seeded = this.ensurePresetsSeeded(migrated);
          this.persistIndex(seeded);
          return seeded;
        }
      } catch {
        // fall through to fresh init
      }
    }

    // 3. Fresh space initialization
    const empty: PersistedDesignSystemIndex = {
      schemaVersion: 2,
      seededPresets: [],
      summaries: [],
    };
    const seeded = this.ensurePresetsSeeded(empty);
    this.persistIndex(seeded);
    return seeded;
  }

  private ensurePresetsSeeded(current: PersistedDesignSystemIndex): PersistedDesignSystemIndex {
    const seeded = new Set(current.seededPresets ?? []);
    const existingIds = new Set(current.summaries.map((a) => a.id));
    const nextSummaries = [...current.summaries];
    let mutated = false;

    // Backfill tagsEn / descriptionEn for already-seeded built-in presets on disk
    for (let i = 0; i < nextSummaries.length; i++) {
      const summary = nextSummaries[i]!;
      if (!summary.isPreset) continue;
      const preset = BUILT_IN_PRESET_BY_ID.get(summary.id);
      if (!preset) continue;
      const missingTagsEn =
        (!summary.tagsEn || summary.tagsEn.length === 0) && Boolean(preset.tagsEn?.length);
      const missingDescEn = !summary.descriptionEn && Boolean(preset.descriptionEn);
      if (!missingTagsEn && !missingDescEn) continue;
      nextSummaries[i] = {
        ...summary,
        ...(missingDescEn && preset.descriptionEn ? { descriptionEn: preset.descriptionEn } : {}),
        ...(missingTagsEn && preset.tagsEn ? { tagsEn: preset.tagsEn } : {}),
      };
      const itemPath = this.itemPath(summary.id);
      if (existsSync(itemPath)) {
        try {
          const item = JSON.parse(readFileSync(itemPath, "utf8")) as DesignSystemAsset;
          if (item && item.id === summary.id) {
            this.writeItemFile({
              ...item,
              ...(missingDescEn && preset.descriptionEn
                ? { descriptionEn: preset.descriptionEn }
                : {}),
              ...(missingTagsEn && preset.tagsEn ? { tagsEn: preset.tagsEn } : {}),
            });
          }
        } catch {
          // ignore corrupted item file during backfill
        }
      }
      mutated = true;
    }

    for (const preset of BUILT_IN_DESIGN_SYSTEM_PRESETS) {
      if (seeded.has(preset.presetId) || existingIds.has(preset.presetId)) continue;
      const compiled = compileDesignSystemSpec(preset.ir);
      const now = new Date().toISOString();
      const versionId = `v1-${preset.presetId.slice(-6)}`;
      const snap: DesignSystemVersionSnapshot = {
        versionId,
        createdAt: now,
        note: "官方精选样板初始版本",
        markdown: compiled.markdown,
        tokensCss: compiled.tokensCss,
        audit: compiled.audit,
      };

      const asset: DesignSystemAsset = {
        id: preset.presetId,
        name: preset.ir.name,
        description: preset.ir.description,
        ...(preset.descriptionEn ? { descriptionEn: preset.descriptionEn } : {}),
        source: preset.ir.source,
        modality: "preset",
        density: preset.ir.density,
        confidence: preset.ir.confidence,
        tags: preset.tags,
        ...(preset.tagsEn && preset.tagsEn.length > 0 ? { tagsEn: preset.tagsEn } : {}),
        isPreset: true,
        currentVersionId: versionId,
        versionCount: 1,
        versions: [snap],
        markdown: compiled.markdown,
        tokensCss: compiled.tokensCss,
        parsed: compiled.parsed,
        audit: compiled.audit,
        createdAt: now,
        updatedAt: now,
      };
      this.writeItemFile(asset);
      nextSummaries.push(summarizeAsset(asset));
      seeded.add(preset.presetId);
      mutated = true;
    }

    const finalIndex: PersistedDesignSystemIndex = {
      schemaVersion: 2,
      seededPresets: Array.from(seeded),
      summaries: nextSummaries,
    };
    if (mutated) {
      this.persistIndex(finalIndex);
    }
    return finalIndex;
  }

  list(): { assets: readonly DesignSystemAssetSummary[] } {
    this.refreshIfChangedOnDisk();
    return {
      assets: this.index.summaries,
    };
  }

  /** Returns strictly user-owned (non-preset) Personal Library design systems from local disk. */
  listPersonal(
    granularity: "site" | "section" | "all" = "all",
  ): readonly DesignSystemAssetSummary[] {
    this.refreshIfChangedOnDisk();
    return this.index.summaries.filter((item) => {
      if (item.isPreset) return false;
      if (granularity === "section") return item.granularity === "section";
      if (granularity === "site") return item.granularity !== "section";
      return true;
    });
  }

  /**
   * Paginated official market search backed by the authenticated cloud search API,
   * with automatic local-preset fallback when cloud search is disabled or offline.
   */
  async searchMarket(
    input: CloudDesignSystemSearchInput = {},
  ): Promise<CloudDesignSystemSearchResponse> {
    if (this.cloudClient.isConfigured()) {
      try {
        return await this.cloudClient.searchDesignSystems(input);
      } catch {
        // Non-fatal: fall back cleanly to local presets when cloud is unreachable
      }
    }
    return this.searchLocalPool(
      this.list().assets.filter((item) => item.isPreset),
      input,
    );
  }

  /**
   * Filters & paginates a local summary list with the exact same contract as cloud `searchMarket`.
   */
  searchLocalPool(
    pool: readonly DesignSystemAssetSummary[],
    input: CloudDesignSystemSearchInput = {},
  ): CloudDesignSystemSearchResponse {
    const granularity = input.granularity ?? "site";
    const scoped =
      granularity === "all"
        ? pool
        : granularity === "section"
          ? pool.filter((item) => item.granularity === "section")
          : pool.filter((item) => item.granularity !== "section");

    const tone: DesignSystemTone =
      input.tone === "light" || input.tone === "dark" ? input.tone : "all";
    const filters: DesignSystemFilterState = {
      ...EMPTY_DESIGN_SYSTEM_FILTERS,
      tone,
      colorHue: (input.colorHue ?? "") as DesignSystemColorHue,
      domain: input.domain ?? "",
      websiteCategory: (input.websiteCategory ?? "") as DesignSystemWebsiteCategoryId | "",
      style: input.style ?? "",
      layout: input.layout ?? "",
      fontStyle: (input.fontStyle ?? "") as DesignSystemFontStyle,
    };
    const q = input.q?.trim() ?? "";
    const tag = input.tag?.trim() ?? "";
    const matched = scoped.filter((item) => matchesDesignSystemFilters(item, filters, q, tag));
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    const limit = Math.max(1, Math.min(60, Math.floor(input.limit ?? 36)));
    const page = matched.slice(offset, offset + limit);
    const counts =
      input.includeCounts === false
        ? undefined
        : computeDesignSystemFilterCounts(scoped, filters, q);

    return {
      items: page,
      total: matched.length,
      browsableTotal: matched.length,
      catalogTotal: scoped.length,
      offset,
      limit,
      hasMore: offset + page.length < matched.length,
      ...(counts ? { counts } : {}),
    };
  }

  /**
   * Kept for callers that enumerate local space systems; no longer downloads bulk public R2 manifests.
   */
  async listWithMirror(_options?: { readonly force?: boolean }): Promise<{
    assets: readonly DesignSystemAssetSummary[];
  }> {
    return this.list();
  }

  /**
   * Similar design system lookup: queries cloud search first for official catalog coverage,
   * falling back cleanly to local similarity scoring when offline or for custom personal systems.
   */
  async getSimilarWithCloud(id: string, limit = 12): Promise<readonly DesignSystemAssetSummary[]> {
    const cleanLimit = Math.max(1, Math.min(24, Math.round(limit)));
    if (this.cloudClient.isConfigured()) {
      const cloudItems = await this.cloudClient.similarDesignSystems(id, cleanLimit);
      if (cloudItems.length > 0) return cloudItems;
    }
    return findSimilarDesignSystems(this.list().assets, { seedId: id, limit: cleanLimit });
  }

  get(id: string): DesignSystemAsset | null {
    this.refreshIfChangedOnDisk();
    const cached = this.itemCache.get(id);
    if (cached) {
      return cached;
    }
    const p = this.itemPath(id);
    if (!existsSync(p)) return null;
    try {
      let parsed = JSON.parse(readFileSync(p, "utf8")) as DesignSystemAsset;
      if (parsed?.isPreset) {
        const preset = BUILT_IN_PRESET_BY_ID.get(parsed.id);
        if (preset) {
          const needsTagsEn =
            (!parsed.tagsEn || parsed.tagsEn.length === 0) && Boolean(preset.tagsEn?.length);
          const needsDescEn = !parsed.descriptionEn && Boolean(preset.descriptionEn);
          if (needsTagsEn || needsDescEn) {
            parsed = {
              ...parsed,
              ...(needsDescEn && preset.descriptionEn
                ? { descriptionEn: preset.descriptionEn }
                : {}),
              ...(needsTagsEn && preset.tagsEn ? { tagsEn: preset.tagsEn } : {}),
            };
          }
        }
      }
      this.itemCache.set(id, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * On-demand item getter: reads local personal store -> in-memory cloud LRU -> authenticated cloud API.
   * Never dumps official market assets into the local index; propagates 429 quota errors cleanly.
   */
  async getWithMirror(id: string): Promise<DesignSystemAsset | null> {
    const local = this.get(id);
    if (local) return local;
    const memHit = this.cloudItemCache.get(id);
    if (memHit) {
      this.rememberCloudItem(memHit);
      return memHit;
    }
    if (!this.cloudClient.isConfigured()) return null;
    const existing = this.inflightItems.get(id);
    if (existing) return existing;

    const task = (async (): Promise<DesignSystemAsset | null> => {
      try {
        const remote = await this.cloudClient.getDesignSystem(id);
        if (!remote || remote.id !== id) return null;
        this.rememberCloudItem(remote);
        return remote;
      } catch (err) {
        if (err instanceof CloudSearchHttpError && err.status === 429) {
          throw err;
        }
        return null;
      }
    })().finally(() => {
      this.inflightItems.delete(id);
    });
    this.inflightItems.set(id, task);
    return task;
  }

  upsertBatchFromSpecIrs(
    entries: readonly {
      readonly ir: DesignSystemSpecIR;
      readonly customId?: string;
      readonly isPreset?: boolean;
      readonly descriptionEn?: string;
      readonly tags?: readonly string[];
      readonly tagsEn?: readonly string[];
      readonly note?: string;
      readonly coverImageUrl?: string;
      readonly brandIconUrl?: string;
      readonly previewImages?: readonly string[];
    }[],
    options?: {
      readonly markSeededPresets?: readonly string[];
      readonly replaceAllPresets?: boolean;
    },
  ): readonly DesignSystemAsset[] {
    this.refreshIfChangedOnDisk();
    const now = new Date().toISOString();
    const batchAssets: DesignSystemAsset[] = [];
    const batchSummaries: DesignSystemAssetSummary[] = [];
    const batchIds = new Set<string>();

    for (const entry of entries) {
      const compiled = compileDesignSystemSpec(entry.ir);
      const id = entry.customId || `ds-${randomUUID().slice(0, 10)}`;
      const isPreset = Boolean(entry.isPreset);
      const versionId = `v1-${randomUUID().slice(0, 6)}`;
      const snap: DesignSystemVersionSnapshot = {
        versionId,
        createdAt: now,
        note:
          entry.note || (isPreset ? "官方精选初始版本" : `由 ${entry.ir.modality} 批量导入创建`),
        markdown: compiled.markdown,
        tokensCss: compiled.tokensCss,
        audit: compiled.audit,
      };
      const created: DesignSystemAsset = {
        id,
        name: entry.ir.name,
        description: entry.ir.description,
        ...(entry.descriptionEn ? { descriptionEn: entry.descriptionEn } : {}),
        source: entry.ir.source,
        modality: isPreset ? "preset" : entry.ir.modality,
        density: entry.ir.density,
        confidence: entry.ir.confidence,
        tags: entry.tags ?? (isPreset ? ["官方精选"] : ["我的提取"]),
        ...(entry.tagsEn && entry.tagsEn.length > 0 ? { tagsEn: entry.tagsEn } : {}),
        isPreset,
        currentVersionId: versionId,
        versionCount: 1,
        versions: [snap],
        ...(entry.coverImageUrl ? { coverImageUrl: entry.coverImageUrl } : {}),
        ...(entry.brandIconUrl ? { brandIconUrl: entry.brandIconUrl } : {}),
        ...(entry.previewImages && entry.previewImages.length > 0
          ? { previewImages: entry.previewImages }
          : {}),
        markdown: compiled.markdown,
        tokensCss: compiled.tokensCss,
        parsed: compiled.parsed,
        audit: compiled.audit,
        createdAt: now,
        updatedAt: now,
      };
      this.writeItemFile(created);
      batchIds.add(id);
      batchAssets.push(created);
      batchSummaries.push(summarizeAsset(created));
    }

    if (options?.replaceAllPresets) {
      for (const old of this.index.summaries) {
        if (old.isPreset && !batchIds.has(old.id)) {
          this.removeItemFile(old.id);
        }
      }
    }

    const existingKept = this.index.summaries.filter((s) => {
      if (batchIds.has(s.id)) return false;
      if (options?.replaceAllPresets && s.isPreset) return false;
      return true;
    });
    const userSummaries = [
      ...existingKept.filter((s) => !s.isPreset),
      ...batchSummaries.filter((s) => !s.isPreset),
    ];
    const presetSummaries = [
      ...batchSummaries.filter((s) => s.isPreset),
      ...existingKept.filter((s) => s.isPreset),
    ];
    const nextSummaries = [...userSummaries, ...presetSummaries];

    const seededPresets = Array.from(
      new Set([...(this.index.seededPresets ?? []), ...(options?.markSeededPresets ?? [])]),
    );

    this.persistIndex({
      schemaVersion: 2,
      seededPresets,
      summaries: nextSummaries,
    });
    return batchAssets;
  }

  createFromSpecIr(
    ir: DesignSystemSpecIR,
    options?: {
      descriptionEn?: string;
      tags?: readonly string[];
      tagsEn?: readonly string[];
      note?: string;
      coverImageUrl?: string;
      brandIconUrl?: string;
      previewImages?: readonly string[];
      customId?: string;
    },
  ): DesignSystemAsset {
    this.refreshIfChangedOnDisk();
    const compiled = compileDesignSystemSpec(ir);
    const now = new Date().toISOString();
    const id = options?.customId || `ds-${randomUUID().slice(0, 10)}`;
    const versionId = `v1-${randomUUID().slice(0, 6)}`;
    const snap: DesignSystemVersionSnapshot = {
      versionId,
      createdAt: now,
      note: options?.note || `由 ${ir.modality} 提取创建`,
      markdown: compiled.markdown,
      tokensCss: compiled.tokensCss,
      audit: compiled.audit,
    };
    const created: DesignSystemAsset = {
      id,
      name: ir.name,
      description: ir.description,
      ...(options?.descriptionEn ? { descriptionEn: options.descriptionEn } : {}),
      source: ir.source,
      modality: ir.modality,
      density: ir.density,
      confidence: ir.confidence,
      tags: options?.tags ?? [
        ir.modality === "web" ? "网页提取" : ir.modality === "video" ? "视频提取" : "图片提取",
      ],
      ...(options?.tagsEn && options.tagsEn.length > 0 ? { tagsEn: options.tagsEn } : {}),
      isPreset: false,
      currentVersionId: versionId,
      versionCount: 1,
      versions: [snap],
      ...(options?.coverImageUrl ? { coverImageUrl: options.coverImageUrl } : {}),
      ...(options?.brandIconUrl ? { brandIconUrl: options.brandIconUrl } : {}),
      ...(options?.previewImages && options.previewImages.length > 0
        ? { previewImages: options.previewImages }
        : {}),
      markdown: compiled.markdown,
      tokensCss: compiled.tokensCss,
      parsed: compiled.parsed,
      audit: compiled.audit,
      createdAt: now,
      updatedAt: now,
    };

    this.writeItemFile(created);
    const existingWithoutSameId = this.index.summaries.filter((a) => a.id !== id);
    const nextSummaries = [summarizeAsset(created), ...existingWithoutSameId];
    this.persistIndex({
      ...this.index,
      summaries: nextSummaries,
    });
    return created;
  }

  importMarkdown(input: DesignSystemImportInput): DesignSystemAsset {
    this.refreshIfChangedOnDisk();
    const markdown = input.markdown.trim();
    if (!markdown) throw new Error("DESIGN.md content is required.");
    const { parsed, audit } = auditDesignSystemMarkdown(markdown);
    const tokensCss = buildTokensCss(parsed);
    const now = new Date().toISOString();
    const id = `ds-${randomUUID().slice(0, 10)}`;
    const versionId = `v1-${randomUUID().slice(0, 6)}`;
    const name = input.name?.trim() || String(parsed.frontmatter.name || "Imported Design System");
    const description = String(
      parsed.frontmatter.description ||
        parsed.overview.slice(0, 140) ||
        "Imported DESIGN.md specification",
    );
    const source = input.source?.trim() || String(parsed.frontmatter.source || "DESIGN.md import");
    const snap: DesignSystemVersionSnapshot = {
      versionId,
      createdAt: now,
      note: "导入 DESIGN.md",
      markdown,
      tokensCss,
      audit,
    };
    const resolvedLiveUrl = input.liveUrl?.trim() || parsed.v3?.liveUrl;
    const resolvedFacets = input.facets ?? parsed.v3?.facets;
    const resolvedTags =
      input.tags && input.tags.length > 0
        ? input.tags
        : parsed.v3 && parsed.v3.tags.length > 0
          ? parsed.v3.tags
          : ["导入规范"];
    const frontmatterDescriptionEn =
      typeof parsed.frontmatter.descriptionEn === "string" &&
      parsed.frontmatter.descriptionEn.trim()
        ? parsed.frontmatter.descriptionEn.trim()
        : undefined;
    const resolvedSchemaVersion = parsed.v3
      ? ((parsed.v3.schema === "loom.design-system/v7"
          ? "7.0"
          : parsed.v3.schema === "loom.design-system/v6"
            ? "6.0"
            : parsed.v3.schema === "loom.design-system/v4"
              ? "4.0"
              : "3.0") as "3.0" | "4.0" | "6.0" | "7.0")
      : undefined;
    const resolvedDepth =
      parsed.v3?.depth ||
      resolveDesignSystemDepth({
        schema: parsed.v3?.schema,
        schemaVersion: resolvedSchemaVersion,
        markdown,
      });
    const resolvedGranularity = parsed.v3?.granularity || "site";
    const resolvedAestheticSummary =
      parsed.v3?.aestheticSummary ||
      (description && description.length >= 10 ? description : undefined);
    const created: DesignSystemAsset = {
      id,
      name,
      description,
      ...(frontmatterDescriptionEn ? { descriptionEn: frontmatterDescriptionEn } : {}),
      source,
      ...(resolvedLiveUrl ? { liveUrl: resolvedLiveUrl } : {}),
      ...(resolvedSchemaVersion ? { schemaVersion: resolvedSchemaVersion } : {}),
      depth: resolvedDepth,
      granularity: resolvedGranularity,
      ...(parsed.v3?.pageArchetype ? { pageArchetype: parsed.v3.pageArchetype } : {}),
      ...(parsed.v3?.sectionBlocks?.length ? { sectionBlocks: parsed.v3.sectionBlocks } : {}),
      ...(parsed.v3?.motionPrimitives?.length
        ? { motionPrimitives: parsed.v3.motionPrimitives }
        : {}),
      ...(parsed.v3?.interactionPatterns?.length
        ? { interactionPatterns: parsed.v3.interactionPatterns }
        : {}),
      ...(resolvedAestheticSummary ? { aestheticSummary: resolvedAestheticSummary } : {}),
      modality: normalizeModality(parsed.frontmatter.modality || "markdown"),
      density: normalizeDensity(parsed.frontmatter.density),
      confidence: Number(parsed.frontmatter.confidence ?? 0.9),
      tags: resolvedTags,
      ...(resolvedFacets ? { facets: resolvedFacets } : {}),
      ...(parsed.v3 ? { motionTier: parsed.v3.motionTier } : {}),
      isPreset: false,
      ...(input.coverImageUrl?.trim() ? { coverImageUrl: input.coverImageUrl.trim() } : {}),
      ...(input.brandIconUrl?.trim() ? { brandIconUrl: input.brandIconUrl.trim() } : {}),
      ...(input.previewFrames && input.previewFrames.length > 0
        ? {
            previewFrames: input.previewFrames,
            previewImages: input.previewFrames.map((f) => f.url),
          }
        : {}),
      currentVersionId: versionId,
      versionCount: 1,
      versions: [snap],
      markdown,
      tokensCss,
      parsed,
      audit,
      createdAt: now,
      updatedAt: now,
    };
    this.writeItemFile(created);
    this.persistIndex({
      ...this.index,
      summaries: [summarizeAsset(created), ...this.index.summaries],
    });
    return created;
  }

  patch(id: string, input: DesignSystemPatchInput): DesignSystemAsset | null {
    const existing = this.get(id);
    if (!existing) return null;

    let nextMarkdown = input.markdown !== undefined ? input.markdown : existing.markdown;
    if (input.name && input.name.trim()) {
      nextMarkdown = nextMarkdown.replace(
        /^name:\s*.*$/m,
        `name: ${JSON.stringify(input.name.trim())}`,
      );
    }
    if (input.description && input.description.trim()) {
      nextMarkdown = nextMarkdown.replace(
        /^description:\s*.*$/m,
        `description: ${JSON.stringify(input.description.trim())}`,
      );
    }

    const { parsed, audit } = auditDesignSystemMarkdown(nextMarkdown);
    const tokensCss = buildTokensCss(parsed);
    const now = new Date().toISOString();
    const changedContent = nextMarkdown !== existing.markdown;
    const versionId = changedContent
      ? `v${existing.versions.length + 1}-${randomUUID().slice(0, 6)}`
      : existing.currentVersionId;
    const versions = changedContent
      ? [
          ...existing.versions,
          {
            versionId,
            createdAt: now,
            note: input.note || "更新规范内容",
            markdown: nextMarkdown,
            tokensCss,
            audit,
          },
        ]
      : existing.versions;

    const nextSchemaVersion = parsed.v3
      ? ((parsed.v3.schema === "loom.design-system/v7"
          ? "7.0"
          : parsed.v3.schema === "loom.design-system/v6"
            ? "6.0"
            : parsed.v3.schema === "loom.design-system/v4"
              ? "4.0"
              : "3.0") as "3.0" | "4.0" | "6.0" | "7.0")
      : existing.schemaVersion;
    const nextDepth =
      parsed.v3?.depth ||
      resolveDesignSystemDepth({
        schema: parsed.v3?.schema,
        schemaVersion: nextSchemaVersion,
        markdown: nextMarkdown,
      });
    const nextGranularity = parsed.v3?.granularity || existing.granularity || "site";
    const nextAestheticSummary = parsed.v3?.aestheticSummary ?? existing.aestheticSummary;

    const updated: DesignSystemAsset = {
      ...existing,
      name: input.name?.trim() || String(parsed.frontmatter.name || existing.name),
      description:
        input.description?.trim() || String(parsed.frontmatter.description || existing.description),
      ...(nextSchemaVersion ? { schemaVersion: nextSchemaVersion } : {}),
      depth: nextDepth,
      granularity: nextGranularity,
      ...(parsed.v3?.pageArchetype
        ? { pageArchetype: parsed.v3.pageArchetype }
        : existing.pageArchetype
          ? { pageArchetype: existing.pageArchetype }
          : {}),
      ...(parsed.v3?.sectionBlocks?.length
        ? { sectionBlocks: parsed.v3.sectionBlocks }
        : existing.sectionBlocks?.length
          ? { sectionBlocks: existing.sectionBlocks }
          : {}),
      ...(parsed.v3?.motionPrimitives?.length
        ? { motionPrimitives: parsed.v3.motionPrimitives }
        : existing.motionPrimitives?.length
          ? { motionPrimitives: existing.motionPrimitives }
          : {}),
      ...(parsed.v3?.interactionPatterns?.length
        ? { interactionPatterns: parsed.v3.interactionPatterns }
        : existing.interactionPatterns?.length
          ? { interactionPatterns: existing.interactionPatterns }
          : {}),
      ...(nextAestheticSummary ? { aestheticSummary: nextAestheticSummary } : {}),
      tags: input.tags ?? existing.tags,
      currentVersionId: versionId,
      versionCount: versions.length,
      versions,
      markdown: nextMarkdown,
      tokensCss,
      parsed,
      audit,
      updatedAt: now,
    };

    this.writeItemFile(updated);
    const updatedSummary = summarizeAsset(updated);
    const nextSummaries = this.index.summaries.map((s) => (s.id === id ? updatedSummary : s));
    this.persistIndex({ ...this.index, summaries: nextSummaries });
    return updated;
  }

  rollbackVersion(id: string, targetVersionId: string): DesignSystemAsset | null {
    const existing = this.get(id);
    if (!existing) return null;
    const target = existing.versions.find((v) => v.versionId === targetVersionId);
    if (!target) return null;
    return this.patch(id, {
      markdown: target.markdown,
      note: `回退至版本 ${targetVersionId}`,
    });
  }

  remove(
    id: string,
    options?: { referencedBy?: readonly string[]; force?: boolean },
  ): { deleted: boolean; reason?: string } {
    this.refreshIfChangedOnDisk();
    const existing = this.index.summaries.find((s) => s.id === id);
    if (!existing) return { deleted: false, reason: "not_found" };
    if (existing.isPreset && !options?.force) {
      return { deleted: false, reason: "preset_protected" };
    }
    const refs = options?.referencedBy ?? [];
    if (refs.length > 0 && !options?.force) {
      throw new DesignSystemReferencedError(id, refs);
    }
    this.removeItemFile(id);
    const remaining = this.index.summaries.filter((s) => s.id !== id);
    const nextSeeded = existing.isPreset
      ? [...new Set([...(this.index.seededPresets ?? []), id])]
      : this.index.seededPresets;
    this.persistIndex({
      ...this.index,
      ...(nextSeeded ? { seededPresets: nextSeeded } : {}),
      summaries: remaining,
    });
    if (existing.isPreset && options?.force) {
      this.recordDeletedMarketPreset(existing);
    }
    return { deleted: true };
  }

  private recordDeletedMarketPreset(item: DesignSystemAssetSummary): void {
    try {
      const ledgerPath = join(this.rootDir, "..", "deleted-market-ids.json");
      let entries: Array<{
        id: string;
        name: string;
        source?: string;
        coverImageUrl?: string;
        brandIconUrl?: string;
        deletedAt: string;
      }> = [];
      if (existsSync(ledgerPath)) {
        const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
        if (Array.isArray(parsed)) entries = parsed;
      }
      if (!entries.some((e) => e.id === item.id)) {
        entries.push({
          id: item.id,
          name: item.name,
          ...(item.source ? { source: item.source } : {}),
          ...(item.coverImageUrl ? { coverImageUrl: item.coverImageUrl } : {}),
          ...(item.brandIconUrl ? { brandIconUrl: item.brandIconUrl } : {}),
          deletedAt: new Date().toISOString(),
        });
        const tmp = `${ledgerPath}.tmp`;
        writeFileSync(tmp, JSON.stringify(entries, null, 2), "utf8");
        renameSync(tmp, ledgerPath);
      }
    } catch {
      // Non-fatal: deletion in index.json already succeeded
    }
  }

  resolveLocalMediaPath(urlOrFilename: string | undefined): string | null {
    if (!urlOrFilename?.trim()) return null;
    const raw = urlOrFilename.trim();
    const cleaned = raw.replace(/^\/api\/loom\/design-systems\/media\//, "").replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..") || cleaned.includes("/")) return null;
    const candidates = [
      join(this.rootDir, "media", cleaned),
      join(this.rootDir, "..", "shared-media", cleaned),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  /**
   * Resolves a design-system media asset locally or downloads it from the cloud mirror into `shared-media/`.
   */
  async resolveOrFetchLocalMediaPath(urlOrFilename: string | undefined): Promise<string | null> {
    const existing = this.resolveLocalMediaPath(urlOrFilename);
    if (existing) return existing;
    if (!urlOrFilename?.trim()) return null;
    const cleaned = urlOrFilename
      .trim()
      .replace(/^\/api\/loom\/design-systems\/media\//, "")
      .replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..") || cleaned.includes("/")) return null;
    const mirrorBase = resolveDesignSystemsMirrorBase();
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/media/${encodeURIComponent(cleaned)}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return null;
      const len = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(len) && len > 6 * 1024 * 1024) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > 6 * 1024 * 1024) return null;
      const sharedDir = join(this.rootDir, "..", "shared-media");
      if (!existsSync(sharedDir)) mkdirSync(sharedDir, { recursive: true });
      const destPath = join(sharedDir, cleaned);
      writeFileAtomicSync(destPath, buf);
      return destPath;
    } catch {
      return null;
    }
  }

  exportBundleForAsset(asset: DesignSystemAsset): DesignSystemExportBundle {
    return {
      id: asset.id,
      name: asset.name,
      versionId: asset.currentVersionId,
      files: {
        "DESIGN.md": asset.markdown,
        "tokens.css": asset.tokensCss,
        "design-tokens.json": buildDesignTokensJson(asset.parsed),
      },
    };
  }

  exportBundle(id: string): DesignSystemExportBundle | null {
    const asset = this.get(id) ?? this.cloudItemCache.get(id);
    if (!asset) return null;
    return this.exportBundleForAsset(asset);
  }
}
