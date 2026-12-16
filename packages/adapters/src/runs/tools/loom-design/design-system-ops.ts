import {
  computeAestheticScoreBoost,
  countMatchedTaxonomyAxes,
  taxonomyToSearchTerms,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  DesignSystemColorHue,
  DesignSystemFontStyle,
  DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  classifyDesignSystemFont,
  classifyDesignSystemHue,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  isItemDarkTone,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import { pickLoomText } from "@designpod/studio-engine";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "@designpod/studio-engine/design-query-engine";
import type { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { buildDesignTokensJson } from "@designpod/studio-engine/design-system";
import { applyWebFineFiltersWithSoftFallback } from "@designpod/studio-engine/inspiration/web-grounding-core";
import type { MultiToolImageInput } from "../../../media/tool-result-image.js";
import { multiImageToolResult } from "../../../media/tool-result-image.js";
import type { RunContext } from "../../assembly/run-context.js";
import type { getLoomServices, scopedKeyForRun } from "../run-tools-loom-shared.js";
import {
  loadDesignSystemCoverBytes,
  prepareDesignSystemReferenceImages,
} from "./visual-tool-results.js";

export {
  auditDesignSystemSpec,
  extractCustomDesignSystem,
} from "./design-system-extract-audit.js";

export type DesignSystemOwnershipScope = "custom" | "official";

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export async function queryScopedDesignSystems(input: {
  readonly ctx: RunContext;
  readonly store: LoomDesignSystemStore;
  readonly args: Record<string, unknown>;
  readonly scope: DesignSystemOwnershipScope;
  readonly defaultLimit?: number;
}) {
  const { ctx, store, args, scope } = input;
  const listed = await store.listWithMirror();
  const extraQueries = Array.isArray(args.queries)
    ? args.queries
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
  const query = [cleanOptionalString(args.query) ?? cleanOptionalString(args.q), ...extraQueries]
    .filter(Boolean)
    .join(" ")
    .trim();

  const toneRaw = cleanOptionalString(args.tone);
  const tone: DesignSystemTone = toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
  const colorHueRaw = cleanOptionalString(args.color_hue);
  const colorHue: DesignSystemColorHue =
    colorHueRaw === "neutral" ||
    colorHueRaw === "blue" ||
    colorHueRaw === "purple" ||
    colorHueRaw === "green" ||
    colorHueRaw === "red" ||
    colorHueRaw === "orange" ||
    colorHueRaw === "yellow"
      ? colorHueRaw
      : "";
  const fontRaw = cleanOptionalString(args.font_style);
  const fontStyle: DesignSystemFontStyle =
    fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";

  const filters = {
    ...EMPTY_DESIGN_SYSTEM_FILTERS,
    tone,
    colorHue,
    domain: cleanOptionalString(args.domain) ?? "",
    style: cleanOptionalString(args.style) ?? "",
    layout: cleanOptionalString(args.layout) ?? "",
    fontStyle,
  };
  const limit =
    typeof args.limit === "number" && Number.isFinite(args.limit)
      ? Math.max(1, Math.min(50, Math.round(args.limit)))
      : (input.defaultLimit ?? 20);

  const scopedAssets = listed.assets.filter((item) =>
    scope === "official" ? item.isPreset : !item.isPreset,
  );
  const structurallyFiltered = scopedAssets.filter((item) =>
    matchesDesignSystemFilters(item, filters, ""),
  );

  let rankedItems = structurallyFiltered;
  if (query) {
    const expanded = tokenizeAndExpandDesignQuery(query);
    const scored = structurallyFiltered
      .map((item) => {
        const taxTerms = taxonomyToSearchTerms(item.taxonomy);
        const facetText = [
          ...(item.facets?.domain ?? []),
          ...(item.facets?.style ?? []),
          ...(item.facets?.layout ?? []),
          ...(item.facets?.mood ?? []),
          ...(item.facets?.pageType ?? []),
          ...taxTerms,
        ].join(" ");
        const hit = scoreDesignCandidate(expanded, [
          { text: item.name, weight: 10 },
          {
            text: `${item.tags.join(" ")} ${(item.tagsEn ?? []).join(" ")} ${facetText}`,
            weight: 8,
          },
          {
            text: `${item.taxonomy?.visualSummary ?? ""} ${item.description} ${item.descriptionEn ?? ""} ${item.materialArchetype}`,
            weight: 6,
          },
          { text: `${item.displayFont} ${item.bodyFont} ${item.liveUrl ?? ""}`, weight: 3 },
        ]);
        const axisHits = countMatchedTaxonomyAxes(query, item.taxonomy);
        if (hit.score <= 0 && axisHits <= 0) return null;
        let score = hit.score + axisHits * 6 + computeAestheticScoreBoost(item.taxonomy);
        const isDark = isItemDarkTone(item);
        if (expanded.wantsDark) score += isDark ? 6 : -4;
        if (expanded.wantsLight) score += !isDark ? 6 : -4;
        if (item.coverImageUrl) score += 1.5;
        if (item.schemaVersion === "4.0") score += 1;
        return { item, score };
      })
      .filter((entry): entry is { item: (typeof structurallyFiltered)[number]; score: number } =>
        Boolean(entry),
      )
      .sort((a, b) => b.score - a.score);

    const fineRes = applyWebFineFiltersWithSoftFallback(
      scored.map((e) => e.item),
      {
        pageType: cleanOptionalString(args.page_type),
        heroMedium: cleanOptionalString(args.hero_medium),
        surfaceCraft: cleanOptionalString(args.surface_craft),
        layout: cleanOptionalString(args.layout),
        fontStyle: cleanOptionalString(args.font_style),
        density: cleanOptionalString(args.density),
        minScore:
          typeof args.min_score === "number" && Number.isFinite(args.min_score)
            ? args.min_score
            : undefined,
      },
    );
    const allowedIds = new Set(fineRes.items.map((i) => i.id));
    const fineScored = scored.filter((e) => allowedIds.has(e.item.id));

    rankedItems = diversifyRankedCandidates(fineScored, {
      limit,
      getId: (entry) => entry.item.id,
      getScore: (entry) => entry.score,
      getGroupKey: (entry) => entry.item.name.split(/[·—–-]/)[0]?.trim() || entry.item.id,
      getStyleKey: (entry) =>
        entry.item.taxonomy
          ? `${entry.item.taxonomy.tone}:${entry.item.taxonomy.layout}:${entry.item.taxonomy.surfaceCraft}`
          : `${isItemDarkTone(entry.item) ? "dark" : "light"}:${classifyDesignSystemHue(entry.item)}`,
      poolKey: `design-systems-${scope}`,
      recordRecent: !process.env.VITEST,
      ...(process.env.VITEST ? { seed: 1 } : {}),
    }).map((entry) => entry.item);
  } else if (structurallyFiltered.length > 1) {
    const fineRes = applyWebFineFiltersWithSoftFallback(structurallyFiltered, {
      pageType: cleanOptionalString(args.page_type),
      heroMedium: cleanOptionalString(args.hero_medium),
      surfaceCraft: cleanOptionalString(args.surface_craft),
      layout: cleanOptionalString(args.layout),
      fontStyle: cleanOptionalString(args.font_style),
      density: cleanOptionalString(args.density),
      minScore:
        typeof args.min_score === "number" && Number.isFinite(args.min_score)
          ? args.min_score
          : undefined,
    });
    const pool = fineRes.items.map((item, idx) => ({
      item,
      score:
        (item.schemaVersion === "4.0" ? 12 : 8) +
        (item.coverImageUrl ? 3 : 0) +
        computeAestheticScoreBoost(item.taxonomy) -
        idx * 0.005,
    }));
    rankedItems = diversifyRankedCandidates(pool, {
      limit,
      getId: (entry) => entry.item.id,
      getScore: (entry) => entry.score,
      getGroupKey: (entry) => entry.item.name.split(/[·—–-]/)[0]?.trim() || entry.item.id,
      getStyleKey: (entry) =>
        entry.item.taxonomy
          ? `${entry.item.taxonomy.tone}:${entry.item.taxonomy.layout}:${entry.item.taxonomy.surfaceCraft}`
          : `${isItemDarkTone(entry.item) ? "dark" : "light"}:${classifyDesignSystemHue(entry.item)}`,
      poolKey: `design-systems-${scope}`,
      recordRecent: !process.env.VITEST,
      ...(process.env.VITEST ? { seed: 1 } : {}),
    }).map((entry) => entry.item);
  }

  const mappedAssets = rankedItems.slice(0, limit).map((a) => ({
    id: a.id,
    name: a.name,
    description: a.description,
    origin: scope === "official" ? ("public-inspiration" as const) : ("personal-library" as const),
    ...(a.liveUrl ? { liveUrl: a.liveUrl } : {}),
    ...(a.coverImageUrl ? { coverImageUrl: a.coverImageUrl } : {}),
    ...(a.schemaVersion ? { schemaVersion: a.schemaVersion } : {}),
    isPreset: a.isPreset,
    polarity: isItemDarkTone(a) ? "dark" : "light",
    colorHue: classifyDesignSystemHue(a),
    fontStyle: classifyDesignSystemFont(a.displayFont),
    ...(a.taxonomy?.aestheticScore !== undefined
      ? { aestheticScore: a.taxonomy.aestheticScore }
      : {}),
    ...(a.taxonomy
      ? {
          craft: {
            pageType: a.taxonomy.pageType,
            heroMedium: a.taxonomy.heroMedium,
            layout: a.taxonomy.layout,
            surfaceCraft: a.taxonomy.surfaceCraft,
            fontStyle: a.taxonomy.fontStyle,
            density: a.taxonomy.density,
            ...(a.taxonomy.visualSummary ? { visualSummary: a.taxonomy.visualSummary } : {}),
          },
        }
      : {}),
    displayFont: a.displayFont,
    bodyFont: a.bodyFont,
    auditScore: a.auditScore,
    tags: [...a.tags],
    ...(a.facets ? { facets: a.facets } : {}),
    swatches: a.previewSwatches,
  }));

  const previewImages: MultiToolImageInput[] = [];
  if (ctx.computer?.modelSeesImages) {
    const topCovers = await Promise.all(
      mappedAssets.slice(0, 3).map(async (item) => ({
        item,
        bytes: await loadDesignSystemCoverBytes(store, item.coverImageUrl),
      })),
    );
    for (const entry of topCovers) {
      if (!entry.bytes) continue;
      previewImages.push({
        label: `${entry.item.name} (${entry.item.id}${entry.item.liveUrl ? ` · ${entry.item.liveUrl}` : ""})`,
        bytes: entry.bytes,
      });
    }
  }

  return {
    total: scopedAssets.length,
    matched: query ? rankedItems.length : structurallyFiltered.length,
    assets: mappedAssets,
    previewImages,
  };
}

export async function getScopedDesignSystem(input: {
  readonly ctx: RunContext;
  readonly store: LoomDesignSystemStore;
  readonly assetId: string;
  readonly scope: DesignSystemOwnershipScope;
}) {
  const { ctx, store, assetId, scope } = input;
  const asset = await store.getWithMirror(assetId);
  if (!asset) {
    return { error: `Design system '${assetId}' not found.` };
  }
  if (scope === "custom" && asset.isPreset) {
    return {
      error: `Design system '${assetId}' is an official preset in Public Inspiration. Call loom_inspiration(action="get_design_system", asset_id="${assetId}") to read it, or loom_inspiration(action="adopt_design_system", asset_id="${assetId}") to save a copy into Personal Library.`,
    };
  }
  if (scope === "official" && !asset.isPreset) {
    return {
      error: `Design system '${assetId}' is a custom user-owned spec in Personal Library. Call loom_library(action="get_design_system", asset_id="${assetId}") instead.`,
    };
  }

  const previewImages: MultiToolImageInput[] = [];
  if (ctx.computer?.modelSeesImages) {
    const dsVisuals = await prepareDesignSystemReferenceImages(store, asset, { maxImages: 1 });
    for (let i = 0; i < dsVisuals.images.length; i += 1) {
      const img = dsVisuals.images[i]!;
      const label = dsVisuals.sliceLabels[i] ?? `${asset.name} (${img.name})`;
      previewImages.push({ label, bytes: img.data });
    }
  }

  return multiImageToolResult(
    previewImages,
    {
      ok: true,
      origin: scope === "official" ? "public-inspiration" : "personal-library",
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        source: asset.source,
        ...(asset.liveUrl ? { liveUrl: asset.liveUrl } : {}),
        ...(asset.coverImageUrl ? { coverImageUrl: asset.coverImageUrl } : {}),
        ...(asset.previewFrames?.length ? { previewFrames: asset.previewFrames } : {}),
        isPreset: asset.isPreset,
        auditScore: asset.audit.totalScore,
        allGatesPassed: asset.audit.gates.allPassed,
        versionCount: asset.versionCount,
        currentVersionId: asset.currentVersionId,
        versions: asset.versions.map((v) => ({
          versionId: v.versionId,
          createdAt: v.createdAt,
          ...(v.note ? { note: v.note } : {}),
        })),
        markdown: asset.markdown,
        tokensCss: asset.tokensCss,
      },
    },
    Boolean(ctx.computer?.modelSeesImages),
    { maxImages: 3, maxEdge: 1280 },
  );
}

export async function adoptOfficialDesignSystemToLibrary(input: {
  readonly store: LoomDesignSystemStore;
  readonly assetId: string;
  readonly customName?: string;
  readonly locale?: string;
}) {
  const { store, assetId, customName, locale } = input;
  const detail = await store.getWithMirror(assetId);
  if (!detail) {
    return { error: `Official design system '${assetId}' not found.` };
  }
  if (!detail.isPreset) {
    return {
      ok: true,
      alreadyInLibrary: true,
      asset: {
        id: detail.id,
        name: detail.name,
        isPreset: false,
      },
    };
  }
  const customTags = [
    ...detail.tags.filter(
      (tag) => !["官方精选", "官方预置", "Official Pick", "Official Preset"].includes(tag),
    ),
    pickLoomText(locale, "来自灵感库", "From Inspiration"),
  ];
  const adopted = store.importMarkdown({
    name: customName?.trim() || detail.name,
    markdown: detail.markdown,
    source: detail.source,
    ...(detail.liveUrl ? { liveUrl: detail.liveUrl } : {}),
    tags: [...new Set(customTags)],
    ...(detail.coverImageUrl ? { coverImageUrl: detail.coverImageUrl } : {}),
    ...(detail.brandIconUrl ? { brandIconUrl: detail.brandIconUrl } : {}),
    ...(detail.previewFrames?.length ? { previewFrames: detail.previewFrames } : {}),
  });
  return {
    ok: true,
    adoptedFromId: detail.id,
    savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
    asset: {
      id: adopted.id,
      name: adopted.name,
      description: adopted.description,
      isPreset: adopted.isPreset,
      ...(adopted.coverImageUrl ? { coverImageUrl: adopted.coverImageUrl } : {}),
      auditScore: adopted.audit.totalScore,
      allGatesPassed: adopted.audit.gates.allPassed,
    },
  };
}

export function importCustomDesignSystem(
  store: LoomDesignSystemStore,
  args: Record<string, unknown>,
  locale?: string,
) {
  const markdown = cleanOptionalString(args.markdown);
  if (!markdown) {
    return { error: "markdown is required for import_design_system." };
  }
  const name = cleanOptionalString(args.name);
  const asset = store.importMarkdown({
    markdown,
    ...(name ? { name } : {}),
    tags: [pickLoomText(locale, "对话导入", "Chat Import")],
  });
  return {
    ok: true,
    savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
    asset: {
      id: asset.id,
      name: asset.name,
      auditScore: asset.audit.totalScore,
      allGatesPassed: asset.audit.gates.allPassed,
    },
  };
}

export async function patchCustomDesignSystem(
  store: LoomDesignSystemStore,
  args: Record<string, unknown>,
  locale?: string,
) {
  const assetId = cleanOptionalString(args.asset_id);
  if (!assetId) {
    return { error: "asset_id is required for patch_design_system." };
  }
  const existing = await store.getWithMirror(assetId);
  if (!existing) {
    return { error: `Design system '${assetId}' not found.` };
  }
  if (existing.isPreset) {
    return {
      error: pickLoomText(
        locale,
        "官方设计规范在灵感库中为只读，请先调用 loom_inspiration(action='adopt_design_system') 收进个人资产库后再修改。",
        "Official preset design systems in Public Inspiration are read-only. Adopt it into Personal Library first with loom_inspiration(action='adopt_design_system').",
      ),
    };
  }
  const name = cleanOptionalString(args.name);
  const description = cleanOptionalString(args.description);
  const markdown = cleanOptionalString(args.markdown);
  const updated = store.patch(assetId, {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(markdown ? { markdown } : {}),
    note: pickLoomText(locale, "对话中 AI 更新", "Updated by AI in chat"),
  });
  if (!updated) {
    return { error: `Design system '${assetId}' not found.` };
  }
  return {
    ok: true,
    asset: {
      id: updated.id,
      name: updated.name,
      versionCount: updated.versionCount,
      auditScore: updated.audit.totalScore,
      allGatesPassed: updated.audit.gates.allPassed,
    },
  };
}

export function rollbackCustomDesignSystem(
  store: LoomDesignSystemStore,
  args: Record<string, unknown>,
) {
  const assetId = cleanOptionalString(args.asset_id);
  const versionId = cleanOptionalString(args.version_id);
  if (!assetId || !versionId) {
    return { error: "asset_id and version_id are required for rollback_design_system." };
  }
  const existing = store.get(assetId);
  if (!existing) {
    return { error: `Design system '${assetId}' not found.` };
  }
  if (existing.isPreset) {
    return { error: "Official preset design systems cannot be rolled back." };
  }
  const rolled = store.rollbackVersion(assetId, versionId);
  if (!rolled) {
    return { error: `Version '${versionId}' not found on design system '${assetId}'.` };
  }
  return {
    ok: true,
    action: "rollback_design_system",
    asset: {
      id: rolled.id,
      name: rolled.name,
      currentVersionId: rolled.currentVersionId,
      versionCount: rolled.versionCount,
      auditScore: rolled.audit.totalScore,
      allGatesPassed: rolled.audit.gates.allPassed,
    },
  };
}

export async function deleteCustomDesignSystem(
  store: LoomDesignSystemStore,
  args: Record<string, unknown>,
  locale?: string,
) {
  const assetId = cleanOptionalString(args.asset_id);
  if (!assetId) {
    return { error: "asset_id is required for delete_design_system." };
  }
  if (args.confirm !== true) {
    return {
      error: "Deleting a design system requires confirm=true after explicit user confirmation.",
    };
  }
  const res = store.remove(assetId);
  if (!res.deleted) {
    const presetProtectedError = pickLoomText(
      locale,
      "官方设计规范受保护，不可删除。",
      "Official preset design systems are protected and cannot be deleted.",
    );
    if (res.reason === "preset_protected") {
      return { error: presetProtectedError };
    }
    const mirrored = await store.getWithMirror(assetId);
    if (mirrored?.isPreset) {
      return { error: presetProtectedError };
    }
    return { error: `Design system '${assetId}' not found.` };
  }
  return { ok: true, action: "delete_design_system", assetId, deleted: true };
}

export async function exportDesignSystemSpec(input: {
  readonly services: ReturnType<typeof getLoomServices>;
  readonly scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>;
  readonly store: LoomDesignSystemStore;
  readonly args: Record<string, unknown>;
}) {
  const { services, scoped, store, args } = input;
  const assetId = cleanOptionalString(args.asset_id);
  if (!assetId) {
    return { error: "asset_id is required for action='export_design_system'." };
  }
  const asset = await store.getWithMirror(assetId);
  if (!asset) {
    return { error: `Design system '${assetId}' not found.` };
  }
  const formatRaw = cleanOptionalString(args.format)?.toLowerCase() ?? "all";
  const format =
    formatRaw === "css" || formatRaw === "json" || formatRaw === "markdown" ? formatRaw : "all";
  const files: Record<string, string> = {
    "DESIGN.md": asset.markdown,
    "tokens.css": asset.tokensCss,
    "design-tokens.json": buildDesignTokensJson(asset.parsed),
  };
  const singleContent =
    format === "css"
      ? files["tokens.css"]
      : format === "json"
        ? files["design-tokens.json"]
        : format === "markdown"
          ? files["DESIGN.md"]
          : undefined;

  const outputPathRaw = cleanOptionalString(args.output_path);
  if (outputPathRaw) {
    if (format === "all") {
      const dir = outputPathRaw.replace(/\/+$/, "");
      const writtenFiles: string[] = [];
      for (const [filename, content] of Object.entries(files)) {
        const targetPath = `${dir}/${filename}`;
        await services.canvasStore.writeFile({
          agentId: scoped.key,
          path: targetPath,
          text: content,
        });
        writtenFiles.push(targetPath);
      }
      return {
        ok: true,
        action: "export_design_system",
        assetId: asset.id,
        name: asset.name,
        versionId: asset.currentVersionId,
        format,
        writtenFiles,
        files,
      };
    }
    await services.canvasStore.writeFile({
      agentId: scoped.key,
      path: outputPathRaw,
      text: singleContent!,
    });
    return {
      ok: true,
      action: "export_design_system",
      assetId: asset.id,
      name: asset.name,
      versionId: asset.currentVersionId,
      format,
      outputPath: outputPathRaw,
      content: singleContent,
    };
  }

  return {
    ok: true,
    action: "export_design_system",
    assetId: asset.id,
    name: asset.name,
    versionId: asset.currentVersionId,
    format,
    ...(format === "all" ? { files } : { content: singleContent }),
  };
}
