import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
} from "@loom/contracts/design-system";
import { resolveDesignSystemsMirrorBase } from "../cloud-mirror.js";
import {
  auditDesignSystemMarkdown,
  buildDesignTokensJson,
  buildTokensCss,
  compileDesignSystemSpec,
} from "./compiler.js";
import { BUILT_IN_DESIGN_SYSTEM_PRESETS } from "./presets.js";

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
    super(`Design system "${id}" is currently referenced by ${referencedBy.length} canvas card(s).`);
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
    /dark|obsidian-beam|metal-beams/i.test(materialArchetype) ||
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

  const displayFont = asset.parsed.typography["display-md"]?.fontFamily || "Inter";
  const bodyFont = asset.parsed.typography["body-md"]?.fontFamily || "Inter";

  return {
    id: asset.id,
    name: asset.name,
    description: asset.description,
    source: asset.source,
    modality: asset.modality,
    density: asset.density,
    confidence: asset.confidence,
    tags: asset.tags,
    isPreset: asset.isPreset,
    currentVersionId: asset.currentVersionId,
    versionCount: asset.versionCount,
    ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
    ...(asset.brandIconUrl ? { brandIconUrl: asset.brandIconUrl } : {}),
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
  if (raw === "web" || raw === "image" || raw === "video" || raw === "markdown" || raw === "preset") {
    return raw;
  }
  return "markdown";
}

// Cloud mirror resolution is centralized in ../cloud-mirror.js (resolveDesignSystemsMirrorBase).

/**
 * Split-storage Design System Store (v2):
 * - `index.json`: lightweight summary list (~1.4MB for 1,196 assets, loads in <15ms)
 * - `items/<id>.json`: full DESIGN.md / tokens.css / versions loaded lazily on `get(id)`
 * - Read-through cloud mirror via `LOOM_GALLERY_MIRROR_URL` (shared with Inspiration)
 *   or `LOOM_DESIGN_SYSTEMS_CDN_BASE`: reads local disk first, fetches from cloud mirror on miss,
 *   and writes through to local disk for offline / instant repeat access.
 */
export class LoomDesignSystemStore {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private readonly itemsDir: string;
  private readonly legacyStatePath: string;
  private index: PersistedDesignSystemIndex;
  private readonly itemCache = new Map<string, DesignSystemAsset>();
  private readonly inflightItems = new Map<string, Promise<DesignSystemAsset | null>>();
  private cloudIndexSynced = false;
  private lastIndexMtimeMs = 0;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.indexPath = join(rootDir, "index.json");
    this.itemsDir = join(rootDir, "items");
    this.legacyStatePath = join(rootDir, "design-systems.json");
    if (!existsSync(this.rootDir)) mkdirSync(this.rootDir, { recursive: true });
    if (!existsSync(this.itemsDir)) mkdirSync(this.itemsDir, { recursive: true });
    this.index = this.loadAndSeed();
    this.syncMtime();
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

  private syncMtime(): void {
    try {
      if (existsSync(this.indexPath)) {
        this.lastIndexMtimeMs = statSync(this.indexPath).mtimeMs;
      }
    } catch {
      // ignore
    }
  }

  private refreshIfChangedOnDisk(): void {
    try {
      if (!existsSync(this.indexPath)) return;
      const mtime = statSync(this.indexPath).mtimeMs;
      if (mtime > this.lastIndexMtimeMs) {
        const raw = JSON.parse(readFileSync(this.indexPath, "utf8")) as PersistedDesignSystemIndex;
        if (raw && Array.isArray(raw.summaries)) {
          this.index = raw;
          this.lastIndexMtimeMs = mtime;
          this.itemCache.clear();
        }
      }
    } catch {
      // ignore transient read error
    }
  }

  private persistIndex(next: PersistedDesignSystemIndex): void {
    this.index = next;
    if (!existsSync(this.rootDir)) mkdirSync(this.rootDir, { recursive: true });
    writeFileSync(this.indexPath, JSON.stringify(next), "utf8");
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
        source: preset.ir.source,
        modality: "preset",
        density: preset.ir.density,
        confidence: preset.ir.confidence,
        tags: preset.tags,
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

  /**
   * Read-through cloud catalog bootstrap (matches Inspiration's LOOM_GALLERY_MIRROR_URL pattern).
   * If local space has no cloud official catalog yet and mirror is configured, fetches `index.json`
   * from cloud, caches locally, while preserving any user-extracted assets ("我的提取").
   */
  async listWithMirror(): Promise<{
    assets: readonly DesignSystemAssetSummary[];
  }> {
    this.refreshIfChangedOnDisk();
    const mirrorBase = resolveDesignSystemsMirrorBase();
    const hasCloudPresets = this.index.summaries.some((s) => s.isPreset && s.id.startsWith("ref-"));
    if (mirrorBase && !hasCloudPresets && !this.cloudIndexSynced) {
      this.cloudIndexSynced = true;
      try {
        const res = await fetch(`${mirrorBase}/index.json`, {
          signal: AbortSignal.timeout(8_000),
        });
        if (res.ok) {
          const remote = (await res.json()) as Partial<PersistedDesignSystemIndex>;
          if (remote && Array.isArray(remote.summaries) && remote.summaries.length > 0) {
            const userAssets = this.index.summaries.filter((s) => !s.isPreset);
            const mergedSummaries = [...userAssets, ...remote.summaries];
            const seededPresets = Array.from(
              new Set([...(this.index.seededPresets ?? []), ...(remote.seededPresets ?? [])]),
            );
            this.persistIndex({
              schemaVersion: 2,
              seededPresets,
              summaries: mergedSummaries,
            });
          }
        }
      } catch {
        // Non-fatal: keep local index gracefully when mirror is unreachable
      }
    }
    return this.list();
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
      const parsed = JSON.parse(readFileSync(p, "utf8")) as DesignSystemAsset;
      this.itemCache.set(id, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Read-through item getter: reads memory -> local disk -> cloud mirror,
   * writing fetched cloud items to local disk so subsequent opens are instant & offline-ready.
   */
  async getWithMirror(id: string): Promise<DesignSystemAsset | null> {
    const local = this.get(id);
    if (local) return local;
    const mirrorBase = resolveDesignSystemsMirrorBase();
    if (!mirrorBase) return null;
    const existing = this.inflightItems.get(id);
    if (existing) return existing;

    const task = (async (): Promise<DesignSystemAsset | null> => {
      try {
        const res = await fetch(`${mirrorBase}/items/${encodeURIComponent(safeItemFilename(id))}`, {
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) return null;
        const parsed = (await res.json()) as DesignSystemAsset;
        if (!parsed || parsed.id !== id) return null;
        this.writeItemFile(parsed);
        return parsed;
      } catch {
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
      readonly tags?: readonly string[];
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
        note: entry.note || (isPreset ? "官方精选初始版本" : `由 ${entry.ir.modality} 批量导入创建`),
        markdown: compiled.markdown,
        tokensCss: compiled.tokensCss,
        audit: compiled.audit,
      };
      const created: DesignSystemAsset = {
        id,
        name: entry.ir.name,
        description: entry.ir.description,
        source: entry.ir.source,
        modality: isPreset ? "preset" : entry.ir.modality,
        density: entry.ir.density,
        confidence: entry.ir.confidence,
        tags: entry.tags ?? (isPreset ? ["官方精选"] : ["我的提取"]),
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
      tags?: readonly string[];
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
      source: ir.source,
      modality: ir.modality,
      density: ir.density,
      confidence: ir.confidence,
      tags: options?.tags ?? [
        ir.modality === "web" ? "网页提取" : ir.modality === "video" ? "视频提取" : "图片提取",
      ],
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
      parsed.frontmatter.description || parsed.overview.slice(0, 140) || "Imported DESIGN.md specification",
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
    const created: DesignSystemAsset = {
      id,
      name,
      description,
      source,
      modality: normalizeModality(parsed.frontmatter.modality || "markdown"),
      density: normalizeDensity(parsed.frontmatter.density),
      confidence: Number(parsed.frontmatter.confidence ?? 0.9),
      tags: input.tags ?? ["导入规范"],
      isPreset: false,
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

    const updated: DesignSystemAsset = {
      ...existing,
      name: input.name?.trim() || String(parsed.frontmatter.name || existing.name),
      description:
        input.description?.trim() || String(parsed.frontmatter.description || existing.description),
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
    this.persistIndex({
      ...this.index,
      summaries: remaining,
    });
    return { deleted: true };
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

  exportBundle(id: string): DesignSystemExportBundle | null {
    const asset = this.get(id);
    if (!asset) return null;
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
}
