import { randomUUID } from "node:crypto";
import type { DailyReportKind } from "@designpod/canvas-contracts/inspiration";
import { isDailyReportKind } from "@designpod/canvas-contracts/inspiration";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { isLoomVisualGalleryEnabled, pickLoomText } from "@designpod/studio-engine";
import { readConfirmedLoomBotTasteProfile } from "@designpod/studio-engine/bot-habits";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "@designpod/studio-engine/design-query-engine";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import { cleanReferenceSearchQuery } from "@designpod/studio-engine/inspiration/unified-reference-search";
import { formatCompactWebSearchCandidate } from "@designpod/studio-engine/inspiration/web-grounding-core";
import type { MultiToolImageInput } from "../../media/tool-result-image.js";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  adoptOfficialDesignSystemToLibrary,
  getScopedDesignSystem,
  queryScopedDesignSystems,
} from "./loom-design/design-system-ops.js";
import {
  handleGetMotion,
  handleGetMotionFacets,
  handlePlanMotionCast,
  handleSearchMotion,
} from "./loom-design/motion-library-ops.js";
import { recommendStyleCandidates } from "./loom-design/style-recommendation-ops.js";
import { loadInspirationItemImageBytes } from "./loom-design/visual-tool-results.js";
import { inferWebSearchTrackDefaults } from "./loom-design/web-track-routing.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
  withCanvasProjectLock,
} from "./run-tools-loom-shared.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());
  return out.length > 0 ? out : undefined;
}

function extFromContentType(contentType: string): string {
  const lower = contentType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  return "jpg";
}

function pickNearestAspectRatio(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "1:1";
  const actual = width / height;
  const candidates: Array<[number, string]> = [
    [1, "1:1"],
    [2 / 3, "2:3"],
    [3 / 2, "3:2"],
    [3 / 4, "3:4"],
    [4 / 3, "4:3"],
    [4 / 5, "4:5"],
    [5 / 4, "5:4"],
    [9 / 16, "9:16"],
    [16 / 9, "16:9"],
    [21 / 9, "21:9"],
  ];
  let best = "1:1";
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const [ratio, label] of candidates) {
    const diff = Math.abs(actual - ratio);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

async function loomInspiration(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = optString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const services = getLoomServices(ctx.deps.dataDir);
  const inspirationService = services.getInspirationService();

  try {
    switch (action) {
      case "get_schema": {
        const schema = await inspirationService.getInspirationSchemaAsync();
        const cloudDsChannel = schema.channels.find((ch) => ch.id === "design_systems");
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const officialDsCount =
          cloudDsChannel?.total ?? dsStore.list().assets.filter((item) => item.isPreset).length;
        const motionFacets = inspirationService.getMotionFacets();
        return call.finish({
          ok: true,
          action,
          ...schema,
          design_systems: {
            officialCount: officialDsCount,
            actions: ["search_design_systems", "get_design_system", "adopt_design_system"],
            filters: ["tone", "color_hue", "domain", "style", "layout", "font_style", "page_type"],
          },
          motion: {
            total: motionFacets.total,
            actions: ["plan_motion_cast", "search_motion", "get_motion", "get_motion_facets"],
            filters: [
              "content_shape",
              "narrative_job",
              "energy_role",
              "feel",
              "footprint",
              "available_assets",
              "category",
              "driver",
              "supports_progress_t",
              "diversify",
            ],
          },
        });
      }

      case "search_motion":
        return call.finish(handleSearchMotion(inspirationService, call.args));

      case "get_motion":
        return call.finish(handleGetMotion(inspirationService, call.args));

      case "get_motion_facets":
        return call.finish(handleGetMotionFacets(inspirationService));

      case "plan_motion_cast":
        return call.finish(handlePlanMotionCast(inspirationService, call.args));

      case "recommend_styles": {
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const personalAssetStore = services.getPersonalAssetStore(scoped.spaceKey);
        const rawMergedQ = [
          optString(call.args.q) ?? optString(call.args.query),
          ...(stringList(call.args.queries) ?? []),
        ]
          .filter(Boolean)
          .join(" ")
          .trim();
        const rec = await recommendStyleCandidates({
          ctx,
          inspirationService,
          dsStore,
          personalAssetStore,
          channel: optString(call.args.channel),
          query: rawMergedQ,
          limit: optNumber(call.args.limit),
        });
        return call.finish(
          await multiImageToolResult(
            [...rec.previewImages],
            {
              ok: true,
              action,
              channel: rec.channel,
              candidates: rec.candidates,
              askUserOptions: rec.askUserOptions,
              usageInstruction: rec.usageInstruction,
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 3, maxEdge: 1024 },
          ),
        );
      }

      case "search_design_systems": {
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const res = await queryScopedDesignSystems({
          ctx,
          store: dsStore,
          args: call.args,
          scope: "all",
          defaultLimit: 20,
        });
        return call.finish(
          await multiImageToolResult(
            res.previewImages,
            {
              ok: true,
              action,
              total: res.total,
              matched: res.matched,
              assets: res.assets,
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 3, maxEdge: 1024 },
          ),
        );
      }

      case "get_design_system": {
        const targetId = optString(call.args.asset_id) ?? optString(call.args.item_id);
        if (!targetId) {
          return call.finish({ error: "asset_id is required for action='get_design_system'." });
        }
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        return call.finish(
          await getScopedDesignSystem({
            ctx,
            store: dsStore,
            assetId: targetId,
            scope: "official",
          }),
        );
      }

      case "adopt_design_system": {
        const targetId = optString(call.args.asset_id) ?? optString(call.args.item_id);
        if (!targetId) {
          return call.finish({ error: "asset_id is required for action='adopt_design_system'." });
        }
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const locale = await resolveRunLocale(ctx);
        return call.finish(
          await adoptOfficialDesignSystemToLibrary({
            store: dsStore,
            assetId: targetId,
            customName: optString(call.args.name) ?? optString(call.args.title),
            locale,
          }),
        );
      }

      case "search_gallery": {
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error:
              "Visual gallery is disabled in this environment. Use search_web or search_design_systems instead.",
          });
        }
        const sortRaw = optString(call.args.sort);
        const aiQueries = stringList(call.args.queries) ?? [];
        const rawQuery =
          optString(call.args.q) ?? (aiQueries.length > 0 ? aiQueries.join(" ") : undefined);
        const requestedLimit = Math.max(
          1,
          Math.min(40, Math.round(optNumber(call.args.limit) ?? 12)),
        );
        const excludeWords = stringList(call.args.exclude_words);
        const colorsRaw = Array.isArray(call.args.colors)
          ? call.args.colors
              .filter(
                (entry): entry is { hex: string; pct?: number } =>
                  typeof entry === "object" &&
                  entry !== null &&
                  typeof (entry as { hex?: unknown }).hex === "string",
              )
              .map((entry) => ({
                hex: entry.hex,
                ...(typeof entry.pct === "number" ? { pct: entry.pct } : {}),
              }))
          : undefined;
        const hasTextRaw = optString(call.args.has_text);
        const hasText: "all" | "yes" | "no" | undefined =
          hasTextRaw === "all" || hasTextRaw === "yes" || hasTextRaw === "no"
            ? hasTextRaw
            : undefined;
        const requestedMode = optString(call.args.mode);
        const skeletonArg = optString(call.args.skeleton);
        // Use gallery mode (BM25 + RRF + Vector) for normal topic/scenario browsing;
        // switch to ai_reference only when explicitly requested or anti-copy/skeleton params are set.
        const effectiveGalleryMode: "gallery" | "ai_reference" =
          requestedMode === "ai_reference" || requestedMode === "gallery"
            ? requestedMode
            : excludeWords?.length || (skeletonArg && skeletonArg !== "all")
              ? "ai_reference"
              : "gallery";
        const hueArg = optString(call.args.color_hue) ?? optString(call.args.hue);
        const negQueryArg = optString(call.args.neg_query);
        const baseFilters = {
          mode: effectiveGalleryMode,
          ...(negQueryArg ? { negQuery: negQueryArg } : {}),
          ...(optString(call.args.source) ? { source: optString(call.args.source) } : {}),
          ...(optString(call.args.model) ? { model: optString(call.args.model) } : {}),
          ...(optString(call.args.tag) ? { tag: optString(call.args.tag) } : {}),
          ...(optString(call.args.purpose) ? { purpose: optString(call.args.purpose) } : {}),
          ...(optString(call.args.domain) ? { domain: optString(call.args.domain) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.aspect) ? { aspect: optString(call.args.aspect) } : {}),
          ...(optString(call.args.tone) ? { tone: optString(call.args.tone) } : {}),
          ...(hueArg ? { hue: hueArg } : {}),
          ...(optString(call.args.density) ? { density: optString(call.args.density) } : {}),
          ...(skeletonArg ? { skeleton: skeletonArg } : {}),
          ...(hasText ? { hasText } : {}),
          ...(optString(call.args.angle) ? { angle: optString(call.args.angle) } : {}),
          ...(excludeWords?.length ? { excludeWords } : {}),
          ...(colorsRaw?.length ? { colors: colorsRaw } : {}),
          ...(optString(call.args.cursor) ? { cursor: optString(call.args.cursor) } : {}),
        };
        const fetchLimit = Math.max(requestedLimit * 2, 24);
        const effectiveSort =
          sortRaw === "random" || sortRaw === "latest"
            ? sortRaw
            : !rawQuery && !optString(call.args.cursor)
              ? ("random" as const)
              : undefined;
        const effectiveSeed =
          optNumber(call.args.seed) !== undefined
            ? Math.trunc(optNumber(call.args.seed)!)
            : effectiveSort === "random"
              ? Date.now()
              : undefined;

        const firstQuery = rawQuery ?? aiQueries[0];
        const isFreshPagedSearch = sortRaw !== "latest" && !optString(call.args.cursor);
        const recentVisualIds =
          !process.env.VITEST &&
          isFreshPagedSearch &&
          typeof inspirationService.getRecentVisualImpressions === "function"
            ? inspirationService.getRecentVisualImpressions(100)
            : [];
        const cloudPoolLimit = !isFreshPagedSearch
          ? requestedLimit
          : Math.min(48, Math.max(requestedLimit * 4, 48));
        const liveCloudSeed =
          effectiveSeed !== undefined
            ? effectiveSeed
            : !process.env.VITEST && isFreshPagedSearch
              ? Math.floor(Math.random() * 0x7ffffffe) + 1
              : undefined;
        const res = await inspirationService.searchGallery({
          ...baseFilters,
          ...(firstQuery ? { q: firstQuery } : {}),
          ...(effectiveSort ? { sort: effectiveSort } : {}),
          ...(liveCloudSeed !== undefined ? { seed: liveCloudSeed } : {}),
          ...(recentVisualIds.length > 0 ? { excludeIds: recentVisualIds } : {}),
          ...(isFreshPagedSearch ? { diversify: 0.35 } : {}),
          limit: inspirationService.cloudSearch.isConfigured() ? cloudPoolLimit : fetchLimit,
        });

        let candidateItems = [...res.items];
        const isCloudRanked = Boolean(res.searchId);
        // Legacy local SQLite fallback fan-out (skipped when unified cloud aesthetic vector API answered).
        const extraAiTerms = isCloudRanked
          ? []
          : aiQueries.filter((term) => term !== firstQuery).slice(0, 4);
        if (extraAiTerms.length > 0 && !optString(call.args.cursor)) {
          const extraResponses = await Promise.all(
            extraAiTerms.map((term) =>
              inspirationService
                .searchGallery({
                  ...baseFilters,
                  q: term,
                  limit: 16,
                })
                .catch(() => ({ items: [], nextCursor: null })),
            ),
          );
          const seenIds = new Set(candidateItems.map((it) => it.id));
          for (const extra of extraResponses) {
            for (const item of extra.items) {
              if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                candidateItems.push(item);
              }
            }
          }
        } else if (
          !isCloudRanked &&
          rawQuery &&
          candidateItems.length < 6 &&
          !optString(call.args.cursor)
        ) {
          const expanded = tokenizeAndExpandDesignQuery(rawQuery);
          const fallbackTerms: string[] = [];
          for (const group of expanded.groups.slice(0, 3)) {
            const englishTerm = group.terms.find((t) => /^[a-z0-9]{3,}$/i.test(t));
            if (englishTerm && !fallbackTerms.includes(englishTerm)) {
              fallbackTerms.push(englishTerm);
            } else if (!fallbackTerms.includes(group.primary)) {
              fallbackTerms.push(group.primary);
            }
          }
          if (fallbackTerms.length > 0) {
            const extraResponses = await Promise.all(
              fallbackTerms.slice(0, 3).map((term) =>
                inspirationService
                  .searchGallery({
                    ...baseFilters,
                    q: term,
                    limit: 16,
                  })
                  .catch(() => ({ items: [], nextCursor: null })),
              ),
            );
            const seenIds = new Set(candidateItems.map((it) => it.id));
            for (const extra of extraResponses) {
              for (const item of extra.items) {
                if (!seenIds.has(item.id)) {
                  seenIds.add(item.id);
                  candidateItems.push(item);
                }
              }
            }
          }
        }

        const tasteProfile = readConfirmedLoomBotTasteProfile(
          ctx.deps.dataDir,
          ctx.run.spaceId,
          ctx.bot.id,
        );
        const queryLower = (rawQuery ?? "").toLowerCase();
        const softTasteAdjustment = (item: (typeof candidateItems)[number]): number => {
          if (!tasteProfile || tasteProfile.overallStyleTerms.length === 0) return 0;
          const haystack = [item.title, item.style, item.purpose, ...item.tags, item.prompt]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          let delta = 0;
          for (const term of tasteProfile.overallStyleTerms) {
            const clean = term.toLowerCase();
            if (clean.length >= 2 && haystack.includes(clean)) {
              delta += 1.2;
              if (delta >= 3.0) break;
            }
          }
          for (const avoid of tasteProfile.avoidTerms) {
            const clean = avoid.toLowerCase();
            if (clean.length >= 2 && !queryLower.includes(clean) && haystack.includes(clean)) {
              delta -= 1.5;
              break;
            }
          }
          return delta;
        };

        if (candidateItems.length > 1 && sortRaw !== "latest" && !optString(call.args.cursor)) {
          const scored = isCloudRanked
            ? candidateItems.map((item, idx) => {
                // Trust cloud semantic rank & vecScore, then rotate safely inside the top high-relevance band.
                const vecComponent =
                  typeof item.vecScore === "number" && Number.isFinite(item.vecScore)
                    ? Math.max(0, item.vecScore) * 32
                    : 0;
                const rankComponent = Math.max(18, 40 - idx * 0.65);
                return {
                  item,
                  score: rankComponent + vecComponent + softTasteAdjustment(item),
                };
              })
            : (() => {
                const expanded = rawQuery ? tokenizeAndExpandDesignQuery(rawQuery) : null;
                return candidateItems.map((item, idx) => {
                  const baseScore = expanded
                    ? scoreDesignCandidate(expanded, [
                        { text: item.title ?? "", weight: 10 },
                        {
                          text: [item.style, item.purpose, ...item.tags].filter(Boolean).join(" "),
                          weight: 7,
                        },
                        { text: item.prompt ?? "", weight: 5 },
                      ]).score
                    : Math.max(1, 20 - idx * 0.2);
                  return {
                    item,
                    score: baseScore + (item.thumbnailUrl ? 1 : 0) + softTasteAdjustment(item),
                  };
                });
              })();
          scored.sort((a, b) => b.score - a.score);
          candidateItems = diversifyRankedCandidates(scored, {
            limit: requestedLimit,
            getId: (entry) => entry.item.id,
            getScore: (entry) => entry.score,
            getGroupKey: (entry) => entry.item.author || entry.item.source || entry.item.id,
            getStyleKey: (entry) =>
              `${entry.item.style ?? ""}:${entry.item.purpose ?? ""}:${entry.item.tone ?? ""}`,
            poolKey: "visual-reference",
            minScoreRatio: isCloudRanked ? 0.72 : 0.5,
            candidatePoolCap: isCloudRanked ? 48 : 64,
            recordRecent: !process.env.VITEST,
            ...(process.env.VITEST ? { seed: 1 } : {}),
          }).map((entry) => entry.item);
        } else {
          candidateItems = candidateItems.slice(0, requestedLimit);
        }
        if (
          !process.env.VITEST &&
          candidateItems.length > 0 &&
          typeof inspirationService.recordVisualImpressions === "function"
        ) {
          inspirationService.recordVisualImpressions(candidateItems.map((it) => it.id));
        }

        const itemsWithRef = candidateItems.map((item) => ({
          ...item,
          itemRef: `inspiration:gallery:${item.id}`,
        }));
        const overallStyleHint =
          tasteProfile && tasteProfile.overallBoards.length > 0
            ? tasteProfile.overallBoards.map((b) => `${b.scene}：${b.summary}`).join("；")
            : undefined;
        const previewImages: MultiToolImageInput[] = [];
        if (ctx.computer?.modelSeesImages) {
          const topBytes = await Promise.all(
            itemsWithRef.slice(0, 4).map(async (item) => ({
              item,
              bytes: await loadInspirationItemImageBytes(inspirationService, {
                kind: "gallery",
                id: item.id,
                thumbnailUrl: item.thumbnailUrl,
              }),
            })),
          );
          for (const entry of topBytes) {
            if (!entry.bytes) continue;
            previewImages.push({
              label: `${entry.item.title || entry.item.id} (${entry.item.itemRef})`,
              bytes: entry.bytes,
            });
          }
        }
        return call.finish(
          await multiImageToolResult(
            previewImages,
            {
              ok: true,
              action,
              ...res,
              items: itemsWithRef,
              ...(overallStyleHint ? { overallStyleReference: overallStyleHint } : {}),
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 4, maxEdge: 1024 },
          ),
        );
      }

      case "similar_gallery": {
        const chRaw = optString(call.args.channel)?.toLowerCase();
        const seedId = optString(call.args.item_id);
        if (!seedId) {
          return call.finish({ error: "item_id is required for action='similar_gallery'." });
        }
        if (chRaw === "web" || chRaw === "slides" || chRaw === "dataviz") {
          const simRes = await inspirationService.getSimilarChannelAsync(chRaw, {
            seedId,
            ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
            ...(optNumber(call.args.mix_alpha) !== undefined
              ? { mixAlpha: optNumber(call.args.mix_alpha) }
              : {}),
            ...(optString(call.args.search_id) ? { searchId: optString(call.args.search_id) } : {}),
            limit: Math.max(1, Math.min(20, Math.round(optNumber(call.args.limit) ?? 8))),
          });
          return call.finish({ ok: true, action, ...simRes });
        }
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error: "Visual gallery is disabled in this environment.",
          });
        }
        const limit = Math.max(1, Math.min(24, Math.round(optNumber(call.args.limit) ?? 8)));
        const excludeWords = stringList(call.args.exclude_words);
        const simRes = await inspirationService.getSimilarGallery({
          seedId,
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          ...(optNumber(call.args.mix_alpha) !== undefined
            ? { mixAlpha: optNumber(call.args.mix_alpha) }
            : {}),
          ...(optString(call.args.tone) ? { tone: optString(call.args.tone) } : {}),
          ...(excludeWords?.length ? { excludeWords } : {}),
          ...(optString(call.args.search_id) ? { searchId: optString(call.args.search_id) } : {}),
          limit,
        });
        const itemsWithRef = simRes.items.map((item) => ({
          ...item,
          itemRef: `inspiration:gallery:${item.id}`,
        }));
        const previewImages: MultiToolImageInput[] = [];
        if (ctx.computer?.modelSeesImages) {
          const topBytes = await Promise.all(
            itemsWithRef.slice(0, 4).map(async (item) => ({
              item,
              bytes: await loadInspirationItemImageBytes(inspirationService, {
                kind: "gallery",
                id: item.id,
                thumbnailUrl: item.thumbnailUrl,
              }),
            })),
          );
          for (const entry of topBytes) {
            if (!entry.bytes) continue;
            previewImages.push({
              label: `${entry.item.title || entry.item.id} (${entry.item.itemRef})`,
              bytes: entry.bytes,
            });
          }
        }
        return call.finish(
          await multiImageToolResult(
            previewImages,
            { ok: true, action, ...simRes, items: itemsWithRef },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 4, maxEdge: 1024 },
          ),
        );
      }

      case "get_gallery_facets": {
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error:
              "Visual gallery is disabled in this environment. Use get_web_facets, search_web, or search_design_systems instead.",
          });
        }
        const facets = await inspirationService.getGalleryFacetsAsync({
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          ...(optString(call.args.source) ? { source: optString(call.args.source) } : {}),
          ...(optString(call.args.model) ? { model: optString(call.args.model) } : {}),
          ...(optString(call.args.tag) ? { tag: optString(call.args.tag) } : {}),
          ...(optString(call.args.purpose) ? { purpose: optString(call.args.purpose) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.aspect) ? { aspect: optString(call.args.aspect) } : {}),
        });
        return call.finish({ ok: true, action, ...facets });
      }

      case "get_gallery_item": {
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error:
              "Visual gallery is disabled in this environment. Use search_web or search_design_systems instead.",
          });
        }
        const rawId = optString(call.args.item_id);
        if (!rawId) {
          return call.finish({ error: "item_id is required for action='get_gallery_item'." });
        }
        if (rawId.startsWith("jimeng:")) {
          const detail = await inspirationService.getJimengDetail(rawId.slice("jimeng:".length));
          const bytes = ctx.computer?.modelSeesImages
            ? await loadInspirationItemImageBytes(inspirationService, {
                kind: "gallery",
                id: rawId,
                thumbnailUrl: detail.item.thumbnailUrl,
                imageUrl: detail.item.images[0]?.url,
              })
            : undefined;
          return call.finish(
            await multiImageToolResult(
              bytes
                ? [{ label: `${detail.item.title || rawId} (inspiration:gallery:${rawId})`, bytes }]
                : [],
              {
                ok: true,
                action,
                origin: "jimeng",
                item: { ...detail.item, itemRef: `inspiration:gallery:${rawId}` },
              },
              Boolean(ctx.computer?.modelSeesImages),
              { maxImages: 1, maxEdge: 1280 },
            ),
          );
        }
        const item = await inspirationService.getGalleryItemAsync(
          rawId,
          optString(call.args.search_id),
        );
        if (!item) {
          return call.finish({ error: `Inspiration item '${rawId}' not found.` });
        }
        const bytes = ctx.computer?.modelSeesImages
          ? await loadInspirationItemImageBytes(inspirationService, {
              kind: "gallery",
              id: item.id,
              thumbnailUrl: item.thumbnailUrl,
              imageUrl: item.imageUrls[0],
            })
          : undefined;
        return call.finish(
          await multiImageToolResult(
            bytes
              ? [{ label: `${item.title || item.id} (inspiration:gallery:${item.id})`, bytes }]
              : [],
            {
              ok: true,
              action,
              origin: item.origin === "cloud" ? "cloud" : "local",
              item: { ...item, itemRef: `inspiration:gallery:${item.id}` },
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 1, maxEdge: 1280 },
          ),
        );
      }

      case "add_to_canvas": {
        const locale = await resolveRunLocale(ctx);
        const { canvasStore } = services;
        const projectId = await resolveTargetProjectId(
          canvasStore,
          scoped.key,
          optString(call.args.project_id),
        );
        const cardKind = optString(call.args.card_kind) === "browser" ? "browser" : "image";
        const browserUrl = optString(call.args.browser_url);
        const itemId = optString(call.args.item_id);
        const galleryItem =
          itemId && !itemId.startsWith("jimeng:")
            ? await inspirationService.getGalleryItemAsync(itemId)
            : null;
        const title =
          optString(call.args.title) ||
          galleryItem?.title?.trim() ||
          pickLoomText(
            locale,
            cardKind === "browser" ? "网页灵感参考" : "灵感参考图",
            cardKind === "browser" ? "Web Inspiration" : "Inspiration Reference",
          );
        const promptText = optString(call.args.prompt) ?? galleryItem?.prompt ?? "";

        if (cardKind === "browser") {
          if (!browserUrl || !/^https?:\/\//i.test(browserUrl)) {
            return call.finish({
              error: "A valid http(s) browser_url is required when card_kind='browser'.",
            });
          }
          const cardId = `insp-web-${randomUUID().slice(0, 8)}`;
          const cardW = 640;
          const cardH = 460;
          const revision = await withCanvasProjectLock(scoped.key, projectId, async () => {
            const snap = await canvasStore.getCanvasState(scoped.key, projectId);
            const state = (snap.state ?? {}) as LoomCanvasRecord;
            const existingImages = Array.isArray(state.workbenchImages)
              ? (state.workbenchImages as Array<Record<string, unknown>>)
              : [];
            const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
              ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
              : [];
            let maxX = 80;
            for (const item of [...existingImages, ...existingBasicNodes]) {
              const ix = typeof item.x === "number" ? item.x : 80;
              const iw = typeof item.width === "number" ? item.width : 320;
              if (ix + iw + 36 > maxX) maxX = ix + iw + 36;
            }
            const nextBasicNodes = [
              ...existingBasicNodes,
              {
                id: cardId,
                kind: "browser",
                x: existingImages.length === 0 && existingBasicNodes.length === 0 ? 80 : maxX,
                y: 80,
                width: cardW,
                height: cardH,
                title: title.slice(0, 64),
                browserUrl,
                browserTitle: title.slice(0, 64),
                browserMode: "desktop",
                ...(promptText ? { text: promptText } : {}),
                chatSyncZone: "moodboard",
              },
            ];
            const patched = await canvasStore.patchCanvasState({
              agentId: scoped.key,
              projectId,
              changes: {
                workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
              },
              base: {
                ...(state.workbenchBasicNodes !== undefined
                  ? { workbenchBasicNodes: state.workbenchBasicNodes }
                  : {}),
              },
              expectedRevision: snap.revision,
            });
            return patched.revision;
          });
          await notifyLoomCanvasUpdated(ctx, {
            projectId,
            revision,
            nodeIds: [cardId],
            phase: "creating",
            kind: "browser",
            title,
          });
          return call.finish({
            ok: true,
            action,
            cardId,
            cardKind: "browser",
            projectId,
            browserUrl,
            title,
            revision,
          });
        }

        const imageUrl = optString(call.args.url) || galleryItem?.imageUrls?.[0];
        const fallbackUrl =
          optString(call.args.fallback_url) || galleryItem?.thumbnailUrl || undefined;
        if (!imageUrl) {
          return call.finish({
            error: "url (or item_id from gallery) is required when card_kind='image'.",
          });
        }

        let resolvedBuf: { body: Buffer; contentType: string } | null = null;
        try {
          resolvedBuf = await inspirationService.getOriginalImageBuffer({
            url: imageUrl,
            ...(fallbackUrl ? { fallbackUrl } : {}),
            ...(itemId ? { itemId } : {}),
          });
        } catch (error) {
          if (error instanceof Error && error.name === "LoomInspirationImageNotFoundError") {
            resolvedBuf = null;
          } else {
            throw error;
          }
        }
        if (!resolvedBuf || resolvedBuf.body.length === 0) {
          return call.finish({ error: `Unable to download inspiration image from "${imageUrl}".` });
        }

        const ext = extFromContentType(resolvedBuf.contentType);
        const relPath = `assets/inspiration-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`;
        await canvasStore.writeFile({
          agentId: scoped.key,
          path: relPath,
          base64: resolvedBuf.body.toString("base64"),
        });
        const dims = imageSizeOfBytes(resolvedBuf.body) ?? { width: 1024, height: 1024 };
        const aspectRatio = pickNearestAspectRatio(dims.width, dims.height);

        const card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
          projectId,
          kind: "image",
          filePath: relPath,
          title: title.slice(0, 64),
          ...(promptText ? { prompt: promptText } : {}),
          aspectRatio,
          naturalWidth: dims.width,
          naturalHeight: dims.height,
          status: "done",
          phase: "creating",
        });
        await notifyLoomCanvasUpdated(ctx, {
          projectId: card.projectId,
          revision: card.revision,
          nodeIds: [card.nodeId],
          phase: "creating",
          kind: "image",
          title,
        });
        return call.finish({
          ok: true,
          action,
          cardId: card.nodeId,
          cardKind: "image",
          projectId: card.projectId,
          filePath: relPath,
          width: dims.width,
          height: dims.height,
          aspectRatio,
          revision: card.revision,
        });
      }

      case "get_web_facets": {
        const platformRaw = optString(call.args.platform);
        const webScopeRaw = optString(call.args.web_scope);
        const toneRaw = optString(call.args.tone);
        const scopeRaw = optString(call.args.scope);
        const carrierRaw = optString(call.args.carrier);
        const web = await inspirationService.searchWebInspirationAsync({
          ...(platformRaw === "web" || platformRaw === "mobile" || platformRaw === "all"
            ? { platform: platformRaw as "all" | "web" | "mobile" }
            : {}),
          ...(webScopeRaw === "full-site" ||
          webScopeRaw === "section" ||
          webScopeRaw === "b-end" ||
          webScopeRaw === "all"
            ? { webScope: webScopeRaw as "all" | "full-site" | "section" | "b-end" }
            : {}),
          ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
            ? { tone: toneRaw as "all" | "light" | "dark" }
            : {}),
          ...(scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
            ? { scope: scopeRaw as "full-site" | "module" | "all" }
            : {}),
          ...(carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
            ? { carrier: carrierRaw as "all" | "live-page" | "screenshot" }
            : {}),
          ...(optString(call.args.industry) ? { industry: optString(call.args.industry) } : {}),
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.app_style) ? { appStyle: optString(call.args.app_style) } : {}),
          ...(optString(call.args.view_type) ? { viewType: optString(call.args.view_type) } : {}),
          limit: 1,
        });
        return call.finish({
          ok: true,
          action,
          web: {
            total: web.total,
            scopeCounts: web.scopeCounts,
            platformCounts: web.platformCounts,
            webScopeCounts: web.webScopeCounts,
            toneCounts: web.toneCounts,
            carrierCounts: web.carrierCounts,
            categories: web.categories,
            fullSiteCategories: web.fullSiteCategories,
            moduleCategories: web.moduleCategories,
            styles: web.styles,
            industries: web.industries,
          },
        });
      }

      case "search_web": {
        const scopeRaw = optString(call.args.scope);
        const platformRaw = optString(call.args.platform);
        const webScopeRaw = optString(call.args.web_scope);
        const toneRaw = optString(call.args.tone);
        const carrierRaw = optString(call.args.carrier);
        const sortRaw = optString(call.args.sort);
        const appStyleRaw = optString(call.args.app_style);
        const viewTypeRaw = optString(call.args.view_type);
        const rawMergedQ = [optString(call.args.q), ...(stringList(call.args.queries) ?? [])]
          .filter(Boolean)
          .join(" ")
          .trim();
        const mergedQ = rawMergedQ ? cleanReferenceSearchQuery(rawMergedQ) : "";
        const resolvedTrack = inferWebSearchTrackDefaults({
          queryText: rawMergedQ,
          scope: scopeRaw,
          platform: platformRaw,
          webScope: webScopeRaw,
          appStyle: appStyleRaw,
          viewType: viewTypeRaw,
        });
        const query = {
          ...(resolvedTrack.scope ? { scope: resolvedTrack.scope } : {}),
          ...(resolvedTrack.platform ? { platform: resolvedTrack.platform } : {}),
          ...(resolvedTrack.webScope ? { webScope: resolvedTrack.webScope } : {}),
          ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
            ? { tone: toneRaw as "all" | "light" | "dark" }
            : {}),
          ...(optString(call.args.industry) ? { industry: optString(call.args.industry) } : {}),
          ...(optString(call.args.page_type) ? { pageType: optString(call.args.page_type) } : {}),
          ...(optString(call.args.hero_medium)
            ? { heroMedium: optString(call.args.hero_medium) }
            : {}),
          ...(optString(call.args.surface_craft)
            ? { surfaceCraft: optString(call.args.surface_craft) }
            : {}),
          ...(optString(call.args.layout) ? { layout: optString(call.args.layout) } : {}),
          ...(optString(call.args.font_style)
            ? { fontStyle: optString(call.args.font_style) }
            : {}),
          ...(optString(call.args.density) ? { density: optString(call.args.density) } : {}),
          ...(appStyleRaw ? { appStyle: appStyleRaw } : {}),
          ...(viewTypeRaw ? { viewType: viewTypeRaw } : {}),
          ...(optNumber(call.args.min_score) !== undefined
            ? { minScore: Math.round(optNumber(call.args.min_score)!) }
            : {}),
          ...(carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
            ? { carrier: carrierRaw as "all" | "live-page" | "screenshot" }
            : {}),
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(mergedQ ? { q: mergedQ } : {}),
          ...(sortRaw === "random" || sortRaw === "latest"
            ? { sort: sortRaw as "random" | "latest" }
            : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 8))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshWebInspiration(query)
            : await inspirationService.searchWebInspirationAsync(query, {
                diversify: sortRaw !== "latest",
              });

        // Unified Full-Site Bridge: All curated desktop full-sites live in the unified L2 Design
        // Systems catalog (`full` priority-weighted over `visual`). Delegate directly to
        // `queryScopedDesignSystems` (zero duplicated scoring code).
        const isFullSiteTarget =
          resolvedTrack.webScope === "full-site" || resolvedTrack.scope === "full-site";
        if (res.items.length === 0 && isFullSiteTarget) {
          const dsStore = services.getDesignSystemStore(scoped.spaceKey);
          const bridged = await queryScopedDesignSystems({
            ctx,
            store: dsStore,
            args: {
              ...call.args,
              ...(mergedQ ? { q: mergedQ } : {}),
              scope: "all",
              granularity: "site",
              limit: query.limit,
            },
            scope: "all",
            defaultLimit: query.limit,
          });

          if (bridged.assets.length > 0) {
            const bridgedItems = bridged.assets.slice(0, query.limit).map((a) => ({
              id: a.id,
              designSystemId: a.id,
              itemRef: `design-system:${a.id}`,
              title: a.name,
              description: a.aestheticSummary || a.craft?.visualSummary || a.description,
              origin: a.origin,
              owner: a.owner,
              depth: a.depth,
              granularity: a.granularity,
              ...(a.schemaVersion ? { schemaVersion: a.schemaVersion } : {}),
              ...(a.liveUrl ? { liveUrl: a.liveUrl } : {}),
              ...(a.coverImageUrl ? { thumbnailUrl: a.coverImageUrl } : {}),
              ...(a.aestheticScore !== undefined ? { aestheticScore: a.aestheticScore } : {}),
              ...(a.craft
                ? {
                    craft: {
                      tone: a.polarity,
                      pageType: a.craft.pageType,
                      heroMedium: a.craft.heroMedium,
                      layout: a.craft.layout,
                      surfaceCraft: a.craft.surfaceCraft,
                      fontStyle: a.craft.fontStyle,
                      density: a.craft.density,
                    },
                  }
                : {}),
              displayFont: a.displayFont,
              bodyFont: a.bodyFont,
              tags: [...a.tags],
            }));
            return call.finish(
              await multiImageToolResult(
                bridged.previewImages,
                {
                  ok: true,
                  action,
                  resolvedTrack,
                  bridgedTo: "design_systems",
                  bridgeNote:
                    "Full-site desktop references are unified inside L2 Design Systems (`depth: full` prioritized over `visual`). Pass design_system_id directly to loom_webpage / loom_slides or inspect full tokens via get_design_system.",
                  total: bridged.matched,
                  items: bridgedItems,
                },
                Boolean(ctx.computer?.modelSeesImages),
                { maxImages: 3, maxEdge: 768 },
              ),
            );
          }
        }

        // Unified L2 2x2 Section Merge: when targeting single sections (`webScope === "section"`),
        // prioritize `granularity: "section"` specs (`depth: "full"` ahead of `"visual"`) from the
        // unified L2 catalog, then backfill with legacy screenshot-only sections from web-inspiration.
        const isSectionTarget =
          resolvedTrack.webScope === "section" || resolvedTrack.scope === "module";
        let mergedSectionItems: Array<Record<string, unknown>> | undefined;
        let mergedSectionImages: MultiToolImageInput[] | undefined;
        let mergedSectionTotal = res.total;
        if (isSectionTarget) {
          const dsStore = services.getDesignSystemStore(scoped.spaceKey);
          const sectionSpecRes = await queryScopedDesignSystems({
            ctx,
            store: dsStore,
            args: {
              ...call.args,
              ...(mergedQ ? { q: mergedQ } : {}),
              scope: "all",
              granularity: "section",
              limit: query.limit,
            },
            scope: "all",
            defaultLimit: query.limit,
          });
          if (sectionSpecRes.assets.length > 0) {
            const specCards = sectionSpecRes.assets.map((a) => ({
              id: a.id,
              designSystemId: a.id,
              itemRef: `design-system:${a.id}`,
              title: a.name,
              description: a.aestheticSummary || a.craft?.visualSummary || a.description,
              origin: a.origin,
              owner: a.owner,
              depth: a.depth,
              granularity: "section" as const,
              ...(a.parentSpecId ? { parentSpecId: a.parentSpecId } : {}),
              ...(a.schemaVersion ? { schemaVersion: a.schemaVersion } : {}),
              ...(a.coverImageUrl ? { thumbnailUrl: a.coverImageUrl } : {}),
              ...(a.aestheticScore !== undefined ? { aestheticScore: a.aestheticScore } : {}),
              displayFont: a.displayFont,
              bodyFont: a.bodyFont,
              tags: [...a.tags],
            }));
            const legacyCards = res.items.map((item) => ({
              ...formatCompactWebSearchCandidate(item),
              depth: "visual" as const,
              granularity: "section" as const,
            }));
            mergedSectionItems = [...specCards, ...legacyCards].slice(0, query.limit);
            mergedSectionTotal = sectionSpecRes.matched + res.total;
            mergedSectionImages = [...sectionSpecRes.previewImages];
          }
        }

        const compactItems =
          mergedSectionItems ??
          res.items.map((item) => ({
            ...formatCompactWebSearchCandidate(item),
            ...(isSectionTarget
              ? { depth: "visual" as const, granularity: "section" as const }
              : {}),
          }));
        const previewImages: MultiToolImageInput[] = [...(mergedSectionImages ?? [])];
        if (ctx.computer?.modelSeesImages && previewImages.length < 4) {
          const legacySlice = res.items.slice(0, Math.max(0, 4 - previewImages.length));
          const topBytes = await Promise.all(
            legacySlice.map(async (item) => {
              const compact = formatCompactWebSearchCandidate(item);
              return {
                item: compact,
                bytes: await loadInspirationItemImageBytes(inspirationService, {
                  kind: "web",
                  id: compact.id,
                  thumbnailUrl: compact.thumbnailUrl,
                }),
              };
            }),
          );
          for (const entry of topBytes) {
            if (!entry.bytes) continue;
            const scoreBadge =
              entry.item.aestheticScore !== undefined ? ` · ${entry.item.aestheticScore}/9` : "";
            previewImages.push({
              label: `${entry.item.title} (${entry.item.itemRef}${scoreBadge})`,
              bytes: entry.bytes,
            });
          }
        }
        return call.finish(
          await multiImageToolResult(
            previewImages,
            {
              ok: true,
              action,
              resolvedTrack,
              total: mergedSectionTotal,
              ...(res.relaxedFilters?.length ? { relaxedFilters: res.relaxedFilters } : {}),
              ...(res.filterNote ? { filterNote: res.filterNote } : {}),
              items: compactItems,
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 4, maxEdge: 768 },
          ),
        );
      }

      case "search_dataviz": {
        const sortRaw = optString(call.args.sort);
        const toneRaw = optString(call.args.tone);
        const query = {
          ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
            ? { tone: toneRaw as "light" | "dark" | "all" }
            : {}),
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(() => {
            const mergedQ = [optString(call.args.q), ...(stringList(call.args.queries) ?? [])]
              .filter(Boolean)
              .join(" ")
              .trim();
            const cleanedQ = mergedQ ? cleanReferenceSearchQuery(mergedQ) : "";
            return cleanedQ ? { q: cleanedQ } : {};
          })(),
          ...(sortRaw === "random" || sortRaw === "latest"
            ? { sort: sortRaw as "random" | "latest" }
            : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 12))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshDatavizInspiration(query)
            : await inspirationService.searchDatavizInspirationAsync(query, {
                diversify: sortRaw !== "latest",
              });
        const itemsWithRef = res.items.map((item) => ({
          ...item,
          itemRef: `inspiration:dataviz:${item.id}`,
          detailUrl: item.detailUrl,
          thumbnailUrl: item.thumbnailUrl,
        }));
        const previewImages: MultiToolImageInput[] = [];
        if (ctx.computer?.modelSeesImages) {
          const topBytes = await Promise.all(
            itemsWithRef.slice(0, 3).map(async (item) => ({
              item,
              bytes: await loadInspirationItemImageBytes(inspirationService, {
                kind: "dataviz",
                id: item.id,
                thumbnailUrl: item.thumbnailUrl,
              }),
            })),
          );
          for (const entry of topBytes) {
            if (!entry.bytes) continue;
            previewImages.push({
              label: `${entry.item.title} (${entry.item.itemRef})`,
              bytes: entry.bytes,
            });
          }
        }
        return call.finish(
          await multiImageToolResult(
            previewImages,
            { ok: true, action, ...res, items: itemsWithRef },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 3, maxEdge: 1024 },
          ),
        );
      }

      case "search_slides": {
        const mode = optString(call.args.mode);
        const toneRaw = optString(call.args.tone);
        const tone =
          toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
            ? (toneRaw as "light" | "dark" | "all")
            : undefined;
        const rawMergedQ = [optString(call.args.q), ...(stringList(call.args.queries) ?? [])]
          .filter(Boolean)
          .join(" ")
          .trim();
        const mergedQ = rawMergedQ ? cleanReferenceSearchQuery(rawMergedQ) : "";

        if (mode === "anchor_set") {
          const anchorRes = await inspirationService.pickSlidesAnchorSetAsync({
            ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
            ...(tone ? { tone } : {}),
            ...(mergedQ ? { q: mergedQ } : {}),
            ...(optNumber(call.args.seed) !== undefined
              ? { seed: Math.trunc(optNumber(call.args.seed)!) }
              : {}),
          });
          const itemsWithRef = anchorRes.items.map((item, idx) => ({
            ...item,
            anchorSlot: idx === 0 ? "cover-tone" : idx === 1 ? "metrics-chart" : "arch-content",
            itemRef: `inspiration:slides:${item.id}`,
            detailUrl: item.detailUrl,
            thumbnailUrl: item.thumbnailUrl,
          }));
          const previewImages: MultiToolImageInput[] = [];
          if (ctx.computer?.modelSeesImages) {
            const topBytes = await Promise.all(
              itemsWithRef.slice(0, 3).map(async (item) => ({
                item,
                bytes: await loadInspirationItemImageBytes(inspirationService, {
                  kind: "slides",
                  id: item.id,
                  thumbnailUrl: item.thumbnailUrl,
                }),
              })),
            );
            for (const entry of topBytes) {
              if (!entry.bytes) continue;
              previewImages.push({
                label: `[Anchor:${entry.item.anchorSlot}] ${entry.item.category} · ${entry.item.title} (${entry.item.itemRef})`,
                bytes: entry.bytes,
              });
            }
          }
          return call.finish(
            await multiImageToolResult(
              previewImages,
              {
                ok: true,
                action,
                mode: "anchor_set",
                aesthetic: anchorRes.aesthetic,
                tone: anchorRes.tone,
                totalInAesthetic: anchorRes.totalInAesthetic,
                anchorInstruction:
                  "These 3 slides share the same deck aesthetic. Extract ONE unified Deck Design Spec (bg/surface/ink/accent palette, display+body typography feel, corner radius, spacing rhythm) from all 3 anchors, then pass their itemRefs in reference_images to loom_slides(action='generate').",
                items: itemsWithRef,
              },
              Boolean(ctx.computer?.modelSeesImages),
              { maxImages: 3, maxEdge: 1024 },
            ),
          );
        }

        const sortRaw = optString(call.args.sort);
        const query = {
          ...(tone ? { tone } : {}),
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(mergedQ ? { q: mergedQ } : {}),
          ...(sortRaw === "random" || sortRaw === "latest"
            ? { sort: sortRaw as "random" | "latest" }
            : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 12))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshSlidesInspiration(query)
            : await inspirationService.searchSlidesInspirationAsync(query, {
                diversify: sortRaw !== "latest",
              });
        const itemsWithRef = res.items.map((item) => ({
          ...item,
          itemRef: `inspiration:slides:${item.id}`,
          detailUrl: item.detailUrl,
          thumbnailUrl: item.thumbnailUrl,
        }));
        const previewImages: MultiToolImageInput[] = [];
        if (ctx.computer?.modelSeesImages) {
          const topBytes = await Promise.all(
            itemsWithRef.slice(0, 3).map(async (item) => ({
              item,
              bytes: await loadInspirationItemImageBytes(inspirationService, {
                kind: "slides",
                id: item.id,
                thumbnailUrl: item.thumbnailUrl,
              }),
            })),
          );
          for (const entry of topBytes) {
            if (!entry.bytes) continue;
            previewImages.push({
              label: `${entry.item.category} · ${entry.item.title} (${entry.item.itemRef})`,
              bytes: entry.bytes,
            });
          }
        }
        return call.finish(
          await multiImageToolResult(
            previewImages,
            { ok: true, action, ...res, items: itemsWithRef },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 3, maxEdge: 1024 },
          ),
        );
      }

      case "read_news": {
        const catRaw = optString(call.args.category);
        const query = {
          ...(catRaw === "design" || catRaw === "ai" || catRaw === "all"
            ? { category: catRaw as "design" | "ai" | "all" }
            : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          limit: Math.max(1, Math.min(50, Math.round(optNumber(call.args.limit) ?? 20))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshNewsFeed(query)
            : inspirationService.getNewsFeed(query);
        return call.finish({ ok: true, action, ...res });
      }

      case "read_ai_digest": {
        const date = optString(call.args.date);
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshNativeAiDigest(date)
            : inspirationService.getNativeAiDigest(date);
        return call.finish({ ok: true, action, ...res });
      }

      case "list_daily_reports": {
        const kindRaw = optString(call.args.kind);
        const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
        const limit = optNumber(call.args.limit);
        const res = inspirationService.listDailyReports({
          ...(kind ? { kind } : {}),
          ...(limit !== undefined ? { limit: Math.max(1, Math.min(30, Math.round(limit))) } : {}),
        });
        return call.finish({ ok: true, action, ...res });
      }

      case "get_daily_report": {
        const jobId = optString(call.args.job_id);
        if (jobId) {
          const job = inspirationService.getDailyReportJobStatus(jobId);
          if (!job) {
            return call.finish({ error: `Daily report job '${jobId}' not found.` });
          }
          return call.finish({ ok: true, action, job });
        }
        const kindRaw = optString(call.args.kind);
        const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
        const res = inspirationService.getDailyReport({
          ...(kind ? { kind } : {}),
          ...(optString(call.args.date) ? { date: optString(call.args.date) } : {}),
          ...(optString(call.args.version) ? { version: optString(call.args.version) } : {}),
        });
        return call.finish({ ok: true, action, ...res });
      }

      case "generate_daily_report": {
        const kindRaw = optString(call.args.kind);
        const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
        const job = inspirationService.generateDailyReport({
          ...(kind ? { kind } : {}),
          ...(optString(call.args.date) ? { date: optString(call.args.date) } : {}),
          force: call.args.force === true,
        });
        return call.finish({ ok: true, action, job });
      }

      case "manage_sources": {
        const explicitKindRaw = optString(call.args.kind);
        const explicitKind: DailyReportKind | undefined = isDailyReportKind(explicitKindRaw)
          ? explicitKindRaw
          : undefined;
        const kind: DailyReportKind = explicitKind ?? "design";
        const disabled = stringList(call.args.disabled);
        const optedIn = stringList(call.args.opted_in);
        const sourcesMap =
          call.args.sources &&
          typeof call.args.sources === "object" &&
          !Array.isArray(call.args.sources)
            ? (call.args.sources as Record<string, boolean>)
            : undefined;
        if (disabled || optedIn || sourcesMap) {
          inspirationService.setDailyReportSources({
            kind,
            ...(disabled ? { disabled } : {}),
            ...(optedIn ? { optedIn } : {}),
            ...(sourcesMap ? { sources: sourcesMap } : {}),
          });
        }
        if (typeof call.args.enabled === "boolean") {
          inspirationService.updateDailyReportSettings({
            ...(explicitKind ? { kind: explicitKind } : {}),
            enabled: call.args.enabled,
          });
        }
        return call.finish({
          ok: true,
          action,
          kind,
          sources: inspirationService.getDailyReportSources(kind),
          settings: inspirationService.getDailyReportSettings(),
        });
      }

      default:
        return call.finish({ error: `Unsupported loom_inspiration action: "${action}".` });
    }
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomInspirationToolHandlers: ToolHandlers = {
  loom_inspiration: loomInspiration,
};
