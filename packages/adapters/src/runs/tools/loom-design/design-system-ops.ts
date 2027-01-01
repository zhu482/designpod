import type {
  DesignSystemDepth,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import type {
  DesignSystemColorHue,
  DesignSystemFontStyle,
  DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  classifyDesignSystemFont,
  classifyDesignSystemHue,
  isItemDarkTone,
} from "@designpod/canvas-contracts/design-system-filters";
import { pickLoomText } from "@designpod/studio-engine";
import type {
  L2OwnershipScope,
  LoomDesignSystemStore,
} from "@designpod/studio-engine/design-system";
import {
  buildDesignTokensJson,
  resolveDesignSystemDepth,
  resolveSummaryDepth,
  resolveSummaryGranularity,
  searchDesignSystemCatalog,
} from "@designpod/studio-engine/design-system";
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

export type DesignSystemOwnershipScope = L2OwnershipScope;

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
  const { ctx, store, args } = input;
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

  const scopeOverrideRaw = cleanOptionalString(args.scope);
  const scope: DesignSystemOwnershipScope =
    scopeOverrideRaw === "all" || scopeOverrideRaw === "official" || scopeOverrideRaw === "custom"
      ? scopeOverrideRaw
      : input.scope;
  const granularityRaw = cleanOptionalString(args.granularity);
  const granularity: DesignSystemGranularity | "all" =
    granularityRaw === "site" || granularityRaw === "section" || granularityRaw === "all"
      ? granularityRaw
      : "site";
  const depthRaw = cleanOptionalString(args.depth);
  const depthFilter: DesignSystemDepth | "all" =
    depthRaw === "full" || depthRaw === "visual" || depthRaw === "all" ? depthRaw : "all";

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

  const limit =
    typeof args.limit === "number" && Number.isFinite(args.limit)
      ? Math.max(1, Math.min(50, Math.round(args.limit)))
      : (input.defaultLimit ?? 20);

  let catalogPool = listed.assets;
  if (scope !== "custom") {
    try {
      const marketRes = await store.searchMarket({
        ...(query ? { q: query } : {}),
        granularity,
        tone,
        ...(colorHue ? { colorHue } : {}),
        ...(cleanOptionalString(args.domain) ? { domain: cleanOptionalString(args.domain) } : {}),
        ...(cleanOptionalString(args.style) ? { style: cleanOptionalString(args.style) } : {}),
        ...(cleanOptionalString(args.layout) ? { layout: cleanOptionalString(args.layout) } : {}),
        ...(fontStyle ? { fontStyle } : {}),
        limit: Math.min(60, Math.max(limit * 2, 36)),
        includeCounts: false,
      });
      if (marketRes.items.length > 0) {
        const personal = listed.assets.filter((item) => !item.isPreset);
        const seen = new Set(personal.map((item) => item.id));
        catalogPool = [...personal, ...marketRes.items.filter((item) => !seen.has(item.id))];
      }
    } catch {
      // Fall back to local pool cleanly when cloud is offline
    }
  }

  const searchRes = searchDesignSystemCatalog(catalogPool, {
    query,
    scope,
    granularity,
    depth: depthFilter,
    tone,
    colorHue,
    domain: cleanOptionalString(args.domain),
    style: cleanOptionalString(args.style),
    layout: cleanOptionalString(args.layout),
    fontStyle,
    pageType: cleanOptionalString(args.page_type),
    heroMedium: cleanOptionalString(args.hero_medium),
    surfaceCraft: cleanOptionalString(args.surface_craft),
    density: cleanOptionalString(args.density),
    minScore:
      typeof args.min_score === "number" && Number.isFinite(args.min_score)
        ? args.min_score
        : undefined,
    limit,
  });

  const mappedAssets = searchRes.items.slice(0, limit).map((a) => {
    const itemDepth = resolveSummaryDepth(a);
    const itemGranularity = resolveSummaryGranularity(a);
    return {
      id: a.id,
      name: a.name,
      description: a.description,
      origin: a.isPreset ? ("public-inspiration" as const) : ("personal-library" as const),
      owner: a.isPreset ? ("official" as const) : ("personal" as const),
      depth: itemDepth,
      granularity: itemGranularity,
      ...(a.parentSpecId ? { parentSpecId: a.parentSpecId } : {}),
      ...(a.aestheticSummary ? { aestheticSummary: a.aestheticSummary } : {}),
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
    };
  });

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
    total: searchRes.total,
    matched: searchRes.matched,
    assets: mappedAssets,
    previewImages,
  };
}

export async function getScopedDesignSystem(input: {
  readonly ctx: RunContext;
  readonly store: LoomDesignSystemStore;
  readonly assetId: string;
  readonly scope?: DesignSystemOwnershipScope;
}) {
  const { ctx, store, assetId } = input;
  const asset = await store.getWithMirror(assetId);
  if (!asset) {
    return { error: `Design system '${assetId}' not found.` };
  }

  // L2 Unified Read: any valid Design System ID (official or personal) can be read cleanly
  // without artificial cross-tool errors. Write mutations remain protected by `isPreset`.
  const resolvedOrigin = asset.isPreset ? "public-inspiration" : "personal-library";
  const resolvedDepth =
    asset.depth ||
    asset.parsed.v3?.depth ||
    resolveDesignSystemDepth({
      schema: asset.parsed.v3?.schema,
      schemaVersion: asset.schemaVersion,
      markdown: asset.markdown,
    });
  const resolvedGranularity = asset.granularity || asset.parsed.v3?.granularity || "site";

  const previewImages: MultiToolImageInput[] = [];
  // Attach crisp real preview frames whenever the model supports vision (up to 2 frames for full
  // specs so template selection sees the real medium/UI density instead of guessing from prose).
  if (ctx.computer?.modelSeesImages) {
    const dsVisuals = await prepareDesignSystemReferenceImages(store, asset, {
      maxImages: resolvedDepth === "full" ? 2 : 1,
    });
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
      origin: resolvedOrigin,
      owner: asset.isPreset ? "official" : "personal",
      asset: {
        id: asset.id,
        name: asset.name,
        description: asset.description,
        source: asset.source,
        ...(asset.schemaVersion ? { schemaVersion: asset.schemaVersion } : {}),
        depth: resolvedDepth,
        granularity: resolvedGranularity,
        ...(asset.parentSpecId ? { parentSpecId: asset.parentSpecId } : {}),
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
  const importTag = pickLoomText(locale, "对话导入", "Chat Import");
  const imported = store.importMarkdown({
    markdown,
    ...(name ? { name } : {}),
  });
  const mergedTags = Array.from(new Set([...imported.tags, importTag]));
  const asset =
    mergedTags.length !== imported.tags.length
      ? (store.patch(imported.id, { tags: mergedTags }) ?? imported)
      : imported;
  return {
    ok: true,
    savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
    asset: {
      id: asset.id,
      name: asset.name,
      ...(asset.depth ? { depth: asset.depth } : {}),
      ...(asset.granularity ? { granularity: asset.granularity } : {}),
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
  const name = cleanOptionalString(args.name);
  const description = cleanOptionalString(args.description);
  const markdown = cleanOptionalString(args.markdown);

  // L2 Auto-Clone-on-Write: official presets stay immutable; patching one clones it into
  // Personal Library first and applies the patch to the new user-owned copy in a single call.
  if (existing.isPreset) {
    const adoptedTags = Array.from(
      new Set([
        ...existing.tags.filter((t) => t !== "官方精选" && t !== "官方预置"),
        pickLoomText(locale, "来自灵感", "From Inspiration"),
      ]),
    );
    const cloned = store.importMarkdown({
      markdown: existing.markdown,
      name: existing.name,
      source: existing.source,
      ...(existing.liveUrl ? { liveUrl: existing.liveUrl } : {}),
      tags: adoptedTags,
      ...(existing.facets ? { facets: existing.facets } : {}),
      ...(existing.coverImageUrl ? { coverImageUrl: existing.coverImageUrl } : {}),
      ...(existing.brandIconUrl ? { brandIconUrl: existing.brandIconUrl } : {}),
      ...(existing.previewFrames?.length ? { previewFrames: existing.previewFrames } : {}),
    });
    const updated =
      store.patch(cloned.id, {
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(markdown ? { markdown } : {}),
        note: pickLoomText(
          locale,
          "基于官方规范克隆并修改",
          "Cloned from official preset and updated",
        ),
      }) ?? cloned;
    return {
      ok: true,
      clonedFromOfficialId: existing.id,
      savedTo: pickLoomText(locale, "个人资产库 · 设计规范", "Personal Library · Design Specs"),
      asset: {
        id: updated.id,
        name: updated.name,
        isPreset: updated.isPreset,
        ...(updated.depth ? { depth: updated.depth } : {}),
        versionCount: updated.versionCount,
        auditScore: updated.audit.totalScore,
        allGatesPassed: updated.audit.gates.allPassed,
      },
    };
  }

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
      isPreset: updated.isPreset,
      ...(updated.depth ? { depth: updated.depth } : {}),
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
