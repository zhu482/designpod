import type {
  DesignSystemColorHue,
  DesignSystemFontStyle,
  DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  EMPTY_DESIGN_SYSTEM_FILTERS,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import { isLoomVisualGalleryEnabled, pickLoomText } from "@designpod/studio-engine";
import type { SearchableLibraryAssetKind } from "@designpod/studio-engine/agent-tools/library-assets";
import {
  openLibraryAsset,
  searchLibraryAssets,
} from "@designpod/studio-engine/agent-tools/library-assets";
import { cleanReferenceSearchQuery } from "@designpod/studio-engine/inspiration/unified-reference-search";
import type { DesignHandlerContext } from "./mcp-canvas-handlers.js";
import type { McpToolResult } from "./mcp-helpers.js";
import {
  cleanStr,
  errResult,
  isRecord,
  okResult,
  readLibraryImagePreview,
  resolveMcpScope,
} from "./mcp-helpers.js";

export async function handleInspirationTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const inspiration = ctx.runtime.inspirationService;

  if (action === "get_schema") {
    const schema = await inspiration.getInspirationSchemaAsync();
    const cloudDsChannel = schema.channels.find((ch) => ch.id === "design_systems");
    const officialDsCount =
      cloudDsChannel?.total ??
      ctx.runtime
        .getDesignSystemStore("default")
        .list()
        .assets.filter((item) => item.isPreset).length;
    return okResult({
      ok: true,
      action,
      ...schema,
      design_systems: { officialCount: officialDsCount },
    });
  }

  if (action === "search_motion") {
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.round(args.limit)))
        : 12;
    const res = inspiration.searchMotion({
      ...(cleanStr(args.q) || cleanStr(args.query)
        ? { q: cleanStr(args.q) || cleanStr(args.query) }
        : {}),
      ...(cleanStr(args.medium) ? { medium: cleanStr(args.medium) } : {}),
      ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
      ...(cleanStr(args.driver) ? { driver: cleanStr(args.driver) } : {}),
      limit,
    });
    return okResult({ ok: true, action, ...res });
  }

  if (action === "get_motion") {
    const itemId = cleanStr(args.item_id) || cleanStr(args.asset_id);
    if (!itemId) {
      return errResult(
        "item_id is required for action='get_motion'.",
        "Call designpod_inspiration(action='search_motion') first to find motion block IDs.",
      );
    }
    const item = inspiration.getMotionItem(itemId, {
      ...(cleanStr(args.target) ? { target: cleanStr(args.target) } : {}),
    });
    if (!item) return errResult(`Motion block not found: ${itemId}`);
    return okResult({ ok: true, action, item });
  }

  if (action === "get_motion_facets") {
    return okResult({ ok: true, action, facets: inspiration.getMotionFacets() });
  }

  if (action === "search_design_systems") {
    const query = cleanStr(args.query) || cleanStr(args.q);
    const toneRaw = cleanStr(args.tone);
    const tone: DesignSystemTone = toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
    const hueRaw = cleanStr(args.color_hue);
    const colorHue: DesignSystemColorHue =
      hueRaw === "neutral" ||
      hueRaw === "blue" ||
      hueRaw === "purple" ||
      hueRaw === "green" ||
      hueRaw === "red" ||
      hueRaw === "orange" ||
      hueRaw === "yellow"
        ? hueRaw
        : "";
    const fontRaw = cleanStr(args.font_style);
    const fontStyle: DesignSystemFontStyle =
      fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.round(args.limit)))
        : 12;
    const marketRes = await ctx.runtime.getDesignSystemStore("default").searchMarket({
      ...(query ? { q: query } : {}),
      tone,
      ...(colorHue ? { colorHue } : {}),
      ...(cleanStr(args.domain) ? { domain: cleanStr(args.domain) } : {}),
      ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
      ...(cleanStr(args.layout) ? { layout: cleanStr(args.layout) } : {}),
      ...(fontStyle ? { fontStyle } : {}),
      limit,
      includeCounts: false,
    });
    return okResult({
      ok: true,
      action,
      total: marketRes.catalogTotal,
      matched: marketRes.total,
      assets: marketRes.items,
    });
  }

  if (action === "get_design_system") {
    const assetId = cleanStr(args.asset_id) || cleanStr(args.item_id);
    if (!assetId) return errResult("asset_id is required.");
    const asset = await ctx.runtime.getDesignSystemStore("default").getWithMirror(assetId);
    if (!asset) return errResult(`Official design system not found: ${assetId}`);
    if (!asset.isPreset) {
      return errResult(
        `Design system '${assetId}' is user-owned.`,
        `Call designpod_design_system(action="get", asset_id="${assetId}") instead.`,
      );
    }
    return okResult({ ok: true, action, asset });
  }

  if (action === "search_gallery") {
    if (!isLoomVisualGalleryEnabled()) {
      return errResult(
        "Visual gallery is disabled in this environment.",
        "Use search_web, search_motion, or search_design_systems instead.",
      );
    }
    const modeRaw = cleanStr(args.mode);
    const hasTextRaw = cleanStr(args.has_text);
    const excludeWords = Array.isArray(args.exclude_words)
      ? args.exclude_words.filter((w): w is string => typeof w === "string" && w.trim().length > 0)
      : undefined;
    const colors = Array.isArray(args.colors)
      ? args.colors
          .filter(
            (c): c is { hex: string; pct?: number } => isRecord(c) && typeof c.hex === "string",
          )
          .map((c) => ({ hex: c.hex, ...(typeof c.pct === "number" ? { pct: c.pct } : {}) }))
      : undefined;
    const res = await inspiration.searchGallery({
      mode: modeRaw === "gallery" ? "gallery" : "ai_reference",
      ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
      ...(cleanStr(args.domain) ? { domain: cleanStr(args.domain) } : {}),
      ...(cleanStr(args.purpose) ? { purpose: cleanStr(args.purpose) } : {}),
      ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
      ...(cleanStr(args.aspect) ? { aspect: cleanStr(args.aspect) } : {}),
      ...(cleanStr(args.tone) ? { tone: cleanStr(args.tone) } : {}),
      ...(cleanStr(args.hue) ? { hue: cleanStr(args.hue) } : {}),
      ...(cleanStr(args.density) ? { density: cleanStr(args.density) } : {}),
      ...(cleanStr(args.skeleton) ? { skeleton: cleanStr(args.skeleton) } : {}),
      ...(hasTextRaw === "all" || hasTextRaw === "yes" || hasTextRaw === "no"
        ? { hasText: hasTextRaw }
        : {}),
      ...(cleanStr(args.angle) ? { angle: cleanStr(args.angle) } : {}),
      ...(excludeWords?.length ? { excludeWords } : {}),
      ...(colors?.length ? { colors } : {}),
      ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
    });
    return okResult({ ok: true, action, ...res });
  }

  if (action === "similar_gallery") {
    if (!isLoomVisualGalleryEnabled()) {
      return errResult("Visual gallery is disabled in this environment.");
    }
    const seedId = cleanStr(args.seed_id) || cleanStr(args.item_id);
    if (!seedId) return errResult("seed_id is required.");
    const excludeWords = Array.isArray(args.exclude_words)
      ? args.exclude_words.filter((w): w is string => typeof w === "string" && w.trim().length > 0)
      : undefined;
    const res = await inspiration.getSimilarGallery({
      seedId,
      ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
      ...(typeof args.mix_alpha === "number" ? { mixAlpha: args.mix_alpha } : {}),
      ...(typeof args.same_domain === "boolean" ? { sameDomain: args.same_domain } : {}),
      ...(excludeWords?.length ? { excludeWords } : {}),
      ...(cleanStr(args.search_id) ? { searchId: cleanStr(args.search_id) } : {}),
      ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
    });
    return okResult({ ok: true, action, ...res });
  }

  if (action === "get_gallery_item") {
    if (!isLoomVisualGalleryEnabled()) {
      return errResult("Visual gallery is disabled in this environment.");
    }
    const itemId = cleanStr(args.item_id);
    if (!itemId) return errResult("item_id is required.");
    const item = await inspiration.getGalleryItemAsync(
      itemId,
      cleanStr(args.search_id) || undefined,
    );
    if (!item) return errResult(`Visual inspiration item not found: ${itemId}`);
    return okResult({ ok: true, action, item });
  }

  if (action === "search_web") {
    const platformRaw = cleanStr(args.platform);
    const webScopeRaw = cleanStr(args.web_scope);
    const toneRaw = cleanStr(args.tone);
    const scopeRaw = cleanStr(args.scope);
    const carrierRaw = cleanStr(args.carrier);
    const sortRaw = cleanStr(args.sort);
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.round(args.limit)))
        : 12;
    const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)) : "";
    const res = await inspiration.searchWebInspirationAsync({
      ...(cleanedQ ? { q: cleanedQ } : {}),
      ...(platformRaw === "web" || platformRaw === "mobile" || platformRaw === "all"
        ? { platform: platformRaw }
        : {}),
      ...(webScopeRaw === "full-site" ||
      webScopeRaw === "section" ||
      webScopeRaw === "b-end" ||
      webScopeRaw === "all"
        ? { webScope: webScopeRaw }
        : {}),
      ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? { tone: toneRaw } : {}),
      ...(cleanStr(args.industry) ? { industry: cleanStr(args.industry) } : {}),
      ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
      ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
      ...(scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
        ? { scope: scopeRaw }
        : {}),
      ...(carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
        ? { carrier: carrierRaw }
        : {}),
      ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
      limit,
    });
    return okResult({ ok: true, action, ...res });
  }

  if (action === "search_dataviz") {
    const sortRaw = cleanStr(args.sort);
    const toneRaw = cleanStr(args.tone);
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.round(args.limit)))
        : 12;
    const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)) : "";
    const res = await inspiration.searchDatavizInspirationAsync({
      ...(cleanedQ ? { q: cleanedQ } : {}),
      ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? { tone: toneRaw } : {}),
      ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
      ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
      ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
      limit,
    });
    return okResult({ ok: true, action, ...res });
  }

  if (action === "search_slides") {
    const mode = cleanStr(args.mode);
    const toneRaw = cleanStr(args.tone);
    const tone =
      toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
    if (mode === "anchor_set") {
      const anchor = await inspiration.pickSlidesAnchorSetAsync({
        ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
        ...(tone ? { tone } : {}),
        ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
      });
      return okResult({ ok: true, action, mode: "anchor_set", ...anchor });
    }
    const sortRaw = cleanStr(args.sort);
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(40, Math.round(args.limit)))
        : 12;
    const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)) : "";
    const res = await inspiration.searchSlidesInspirationAsync({
      ...(cleanedQ ? { q: cleanedQ } : {}),
      ...(tone ? { tone } : {}),
      ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
      ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
      ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
      limit,
    });
    return okResult({ ok: true, action, ...res });
  }

  return errResult(`Unsupported designpod_inspiration action: ${action}`);
}

export async function handleDesignSystemTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);
  const dsStore = ctx.runtime.getDesignSystemStore(scope.spaceKey);

  if (action === "list") {
    const filterScope = cleanStr(args.scope, "all");
    const query = cleanStr(args.query);
    const toneRaw = cleanStr(args.tone);
    const tone: DesignSystemTone = toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
    const hueRaw = cleanStr(args.color_hue);
    const colorHue: DesignSystemColorHue =
      hueRaw === "neutral" ||
      hueRaw === "blue" ||
      hueRaw === "purple" ||
      hueRaw === "green" ||
      hueRaw === "red" ||
      hueRaw === "orange" ||
      hueRaw === "yellow"
        ? hueRaw
        : "";
    const fontRaw = cleanStr(args.font_style);
    const fontStyle: DesignSystemFontStyle =
      fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(50, Math.round(args.limit)))
        : 20;

    if (filterScope === "official") {
      const market = await dsStore.searchMarket({
        ...(query ? { q: query } : {}),
        tone,
        ...(colorHue ? { colorHue } : {}),
        ...(cleanStr(args.domain) ? { domain: cleanStr(args.domain) } : {}),
        ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
        ...(cleanStr(args.layout) ? { layout: cleanStr(args.layout) } : {}),
        ...(fontStyle ? { fontStyle } : {}),
        limit,
        includeCounts: false,
      });
      return okResult({
        ok: true,
        action,
        spaceId: scope.spaceId,
        scope: "official",
        total: market.catalogTotal,
        matched: market.total,
        designSystems: market.items,
      });
    }

    const filters = {
      ...EMPTY_DESIGN_SYSTEM_FILTERS,
      tone,
      colorHue,
      domain: cleanStr(args.domain),
      style: cleanStr(args.style),
      layout: cleanStr(args.layout),
      fontStyle,
    };
    const listAll =
      filterScope === "personal"
        ? dsStore.listPersonal("all").filter((item) => !item.isPreset)
        : dsStore.list().assets;
    const filtered = listAll.filter((item) => matchesDesignSystemFilters(item, filters, query));
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      scope: filterScope,
      total: listAll.length,
      matched: filtered.length,
      designSystems: filtered.slice(0, limit),
    });
  }

  if (action === "get") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) {
      return errResult(
        "asset_id is required for action='get'.",
        "Call designpod_design_system(action='list') first to get valid IDs.",
      );
    }
    const asset = await dsStore.getWithMirror(assetId);
    if (!asset) return errResult(`Design system not found: ${assetId}`);
    return okResult({ ok: true, action, spaceId: scope.spaceId, asset });
  }

  if (action === "adopt") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='adopt'.");
    const detail = await dsStore.getWithMirror(assetId);
    if (!detail) return errResult(`Official design system not found: ${assetId}`);
    if (!detail.isPreset) {
      return okResult({
        ok: true,
        action,
        spaceId: scope.spaceId,
        alreadyInLibrary: true,
        asset: detail,
      });
    }
    const adopted = dsStore.importMarkdown({
      name: cleanStr(args.name) || detail.name,
      markdown: detail.markdown,
      source: detail.source,
      ...(detail.liveUrl ? { liveUrl: detail.liveUrl } : {}),
      tags: [
        ...new Set([
          ...detail.tags.filter(
            (tag) => !["官方精选", "官方预置", "Official Pick", "Official Preset"].includes(tag),
          ),
          pickLoomText(ctx.locale, "来自灵感库", "From Inspiration"),
        ]),
      ],
      ...(detail.coverImageUrl ? { coverImageUrl: detail.coverImageUrl } : {}),
      ...(detail.brandIconUrl ? { brandIconUrl: detail.brandIconUrl } : {}),
    });
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      adoptedFromId: detail.id,
      asset: adopted,
    });
  }

  if (action === "save") {
    const name = cleanStr(args.name);
    const markdown = typeof args.markdown === "string" ? args.markdown.trim() : "";
    if (!name || !markdown) {
      return errResult("Both name and markdown are required for action='save'.");
    }
    const saved = dsStore.importMarkdown({
      name,
      markdown,
      ...(cleanStr(args.source) ? { source: cleanStr(args.source) } : {}),
      ...(Array.isArray(args.tags)
        ? { tags: args.tags.filter((t): t is string => typeof t === "string") }
        : {}),
    });
    return okResult({ ok: true, action, spaceId: scope.spaceId, asset: saved });
  }

  if (action === "extract_from_url") {
    const url = cleanStr(args.url);
    if (!url || !/^https?:\/\//i.test(url)) {
      return errResult("A valid http(s) url is required for action='extract_from_url'.");
    }
    const rawCaptureMode = cleanStr(args.capture_mode);
    const extracted = await ctx.runtime.extractDesignSystem({
      spaceId: scope.spaceId,
      userId: ctx.caller.userId,
      url,
      name: cleanStr(args.name) || undefined,
      ...(rawCaptureMode === "quick" || rawCaptureMode === "deep"
        ? { captureMode: rawCaptureMode }
        : {}),
      locale: ctx.locale,
    });
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      asset: extracted.asset,
      extractedDepth: extracted.extractedDepth,
      ...(extracted.fallbackReason ? { fallbackReason: extracted.fallbackReason } : {}),
    });
  }

  return errResult(`Unsupported designpod_design_system action: ${action}`);
}

export async function handleLibraryTool(
  ctx: DesignHandlerContext,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const action = cleanStr(args.action);
  const scope = await resolveMcpScope(ctx.access, ctx.caller, {
    spaceId: cleanStr(args.space_id) || undefined,
    agentId: cleanStr(args.agent_id) || undefined,
  });
  if ("error" in scope) return errResult(scope.error);
  const store = ctx.runtime.getPersonalAssetStore(scope.spaceKey);
  const dsStore = ctx.runtime.getDesignSystemStore(scope.spaceKey);
  const subSpaceId = cleanStr(args.library_space_id);

  if (action === "overview") {
    const spaces = store.listSpaces();
    const active = store.list().filter((item) => !item.deletedAt);
    const scoped = subSpaceId ? active.filter((i) => i.spaceId === subSpaceId) : active;
    const countsByKind: Record<string, number> = {};
    for (const item of scoped) {
      if (item.kind !== "folder") {
        countsByKind[item.kind] = (countsByKind[item.kind] ?? 0) + 1;
      }
    }
    const customSpecs = dsStore
      .list()
      .assets.filter((item) => !item.isPreset)
      .map((item) => ({ id: item.id, name: item.name, tags: [...item.tags] }));
    if (customSpecs.length > 0) countsByKind.design_system = customSpecs.length;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      spaces,
      folders: scoped
        .filter((i) => i.kind === "folder")
        .map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, spaceId: f.spaceId })),
      countsByKind,
      totalAssets: scoped.filter((i) => i.kind !== "folder").length,
      customDesignSystems: customSpecs,
    });
  }

  if (action === "search") {
    const result = await searchLibraryAssets(
      scope.compositeKey,
      {
        ...(typeof args.query === "string" ? { query: args.query } : {}),
        ...(Array.isArray(args.tags)
          ? { tags: args.tags.filter((t): t is string => typeof t === "string") }
          : {}),
        ...(typeof args.kind === "string" ? { kind: args.kind as SearchableLibraryAssetKind } : {}),
        ...(cleanStr(args.folder_id) ? { folder_id: cleanStr(args.folder_id) } : {}),
        ...(subSpaceId ? { space_id: subSpaceId } : {}),
        ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
      },
      {
        listAssets: () => store.list(),
        workflows: () => null,
      },
    );
    return okResult({ ok: true, action, spaceId: scope.spaceId, ...result });
  }

  if (action === "get") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='get'.");
    const asset = store.read(assetId, ctx.locale);
    const preview =
      args.include_preview_image === true ? readLibraryImagePreview(store, assetId) : {};
    return okResult(
      {
        ok: true,
        action,
        spaceId: scope.spaceId,
        asset,
        ...(preview.omittedReason ? { previewOmittedReason: preview.omittedReason } : {}),
      },
      preview.block ? [preview.block] : undefined,
    );
  }

  if (action === "use") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='use'.");
    const opened = await openLibraryAsset(
      scope.compositeKey,
      {
        asset_id: assetId,
        ...(typeof args.stage_to_workspace === "boolean"
          ? { stage_to_workspace: args.stage_to_workspace }
          : {}),
        ...(typeof args.include_prompt === "boolean"
          ? { include_prompt: args.include_prompt }
          : {}),
      },
      {
        readAsset: (id) => store.read(id),
        useInWorkspace: async ({ assetId: id }) => {
          const used = await store.useInWorkspace(ctx.runtime.canvasStore, {
            assetId: id,
            agentId: scope.compositeKey,
          });
          const asset = store.read(id);
          const latest = asset.versions.at(-1);
          return {
            stagedPath: used.file.path,
            mime: latest?.mime ?? "application/octet-stream",
            filename: latest?.filename ?? asset.name,
          };
        },
      },
    );
    const preview =
      args.include_preview_image === true ? readLibraryImagePreview(store, assetId) : {};
    return okResult(
      {
        ok: true,
        action,
        spaceId: scope.spaceId,
        ...opened,
        ...(preview.omittedReason ? { previewOmittedReason: preview.omittedReason } : {}),
      },
      preview.block ? [preview.block] : undefined,
    );
  }

  if (action === "save") {
    const path = cleanStr(args.path);
    if (!path) return errResult("path is required for action='save'.");
    const saved = await store.saveFromWorkspaceFile(
      ctx.runtime.canvasStore,
      {
        agentId: scope.compositeKey,
        path,
        ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
        ...(subSpaceId ? { spaceId: subSpaceId } : {}),
      },
      ctx.locale,
    );
    const desc = typeof args.description === "string" ? args.description : undefined;
    const tags = Array.isArray(args.tags)
      ? args.tags.filter((t): t is string => typeof t === "string")
      : undefined;
    const parentId = typeof args.parent_id === "string" ? args.parent_id.trim() : undefined;
    const finalAsset =
      desc !== undefined || (tags && tags.length > 0) || parentId
        ? store.patch(
            saved.id,
            {
              ...(desc !== undefined ? { description: desc } : {}),
              ...(tags && tags.length > 0 ? { tags } : {}),
              ...(parentId ? { parentId } : {}),
            },
            ctx.locale,
          )
        : saved;
    return okResult({
      ok: true,
      action,
      spaceId: scope.spaceId,
      asset: { id: finalAsset.id, name: finalAsset.name, kind: finalAsset.kind },
    });
  }

  if (action === "create_folder") {
    const name = cleanStr(args.name);
    if (!name) return errResult("name is required for action='create_folder'.");
    const created = store.create({
      kind: "folder",
      name,
      parentId:
        typeof args.parent_id === "string" && args.parent_id.trim() ? args.parent_id.trim() : null,
      ...(subSpaceId ? { spaceId: subSpaceId } : {}),
      ...(cleanStr(args.description) ? { description: cleanStr(args.description) } : {}),
    });
    return okResult({ ok: true, action, spaceId: scope.spaceId, folder: created });
  }

  if (action === "move_asset") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='move_asset'.");
    const updated = store.patch(assetId, {
      ...(Object.hasOwn(args, "parent_id")
        ? {
            parentId:
              typeof args.parent_id === "string" && args.parent_id.trim()
                ? args.parent_id.trim()
                : null,
          }
        : {}),
      ...(subSpaceId ? { spaceId: subSpaceId } : {}),
    });
    return okResult({ ok: true, action, spaceId: scope.spaceId, asset: updated });
  }

  if (action === "update_asset") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='update_asset'.");
    const updated = store.patch(assetId, {
      ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
      ...(typeof args.description === "string" ? { description: args.description } : {}),
      ...(Array.isArray(args.tags)
        ? { tags: args.tags.filter((t): t is string => typeof t === "string") }
        : {}),
    });
    return okResult({ ok: true, action, spaceId: scope.spaceId, asset: updated });
  }

  if (action === "delete_asset") {
    const assetId = cleanStr(args.asset_id);
    if (!assetId) return errResult("asset_id is required for action='delete_asset'.");
    const removedIds = store.remove([assetId]);
    return okResult({ ok: true, action, spaceId: scope.spaceId, deleted: true, removedIds });
  }

  return errResult(`Unsupported designpod_library action: ${action}`);
}
