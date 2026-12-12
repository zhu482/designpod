import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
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
import { applyWebFineFiltersWithSoftFallback } from "@designpod/studio-engine/inspiration/web-grounding-core";
import {
  classifyDesignSystemFont,
  classifyDesignSystemHue,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  isItemDarkTone,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import { pickLoomText } from "@designpod/studio-engine";
import {
  getSharedLoomBrowserService,
  sanitizeBrowserSessionId,
} from "@designpod/studio-engine/browser/agent-browser-service";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "@designpod/studio-engine/design-query-engine";
import type { WebEvalPayload } from "@designpod/studio-engine/design-system";
import {
  auditDesignSystemMarkdown,
  buildDesignTokensJson,
  evidenceFromWebPayload,
  extractImageEvidence,
  extractVideoEvidence,
  extractWebViaAgentBrowser,
  renderDesignSystemV3Markdown,
  renderDesignSystemV4Markdown,
  WEB_EXTRACTION_DOM_SCRIPT,
} from "@designpod/studio-engine/design-system";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import type { MultiToolImageInput } from "../../media/tool-result-image.js";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  loadDesignSystemCoverBytes,
  prepareDesignSystemReferenceImages,
} from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { getLoomServices, resolveRunLocale, scopedKeyForRun } from "./run-tools-loom-shared.js";

const execFileAsync = promisify(execFile);

async function resolveInputMediaFile(
  ctx: RunContext,
  services: ReturnType<typeof getLoomServices>,
  scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>,
  rawPath: string,
): Promise<{ absPath: string; relPath: string }> {
  const trimmed = rawPath.trim();
  let relPath = trimmed;
  if (trimmed.startsWith("personal-asset:")) {
    const assetId = trimmed.slice("personal-asset:".length).trim();
    if (!assetId) {
      throw new Error(`Invalid personal asset reference: "${rawPath}"`);
    }
    const personalStore = services.getPersonalAssetStore(ctx.run.spaceId);
    const { file } = await personalStore.useInWorkspace(services.canvasStore, {
      agentId: scoped.key,
      assetId,
    });
    relPath = file.path;
  }
  const absPath = await services.canvasStore.resolveSafeFilePath(scoped.key, relPath);
  if (!existsSync(absPath)) {
    throw new Error(`File not found in workspace: "${rawPath}"`);
  }
  return { absPath, relPath };
}

function copyImageToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absImagePath: string,
): string | undefined {
  try {
    const mediaDir = join(engineDataRoot, "design-systems", spaceKey, "media");
    mkdirSync(mediaDir, { recursive: true });
    const rawExt = extname(absImagePath).toLowerCase();
    const ext = rawExt && [".png", ".jpg", ".jpeg", ".webp"].includes(rawExt) ? rawExt : ".png";
    const filename = `ds-cover-${randomUUID().slice(0, 10)}${ext}`;
    copyFileSync(absImagePath, join(mediaDir, filename));
    return `/api/loom/design-systems/media/${filename}`;
  } catch {
    return undefined;
  }
}

async function extractVideoCoverToDesignSystemMedia(
  engineDataRoot: string,
  spaceKey: string,
  absVideoPath: string,
): Promise<string | undefined> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const mediaDir = join(engineDataRoot, "design-systems", spaceKey, "media");
    mkdirSync(mediaDir, { recursive: true });
    const filename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
    const outPath = join(mediaDir, filename);
    await execFileAsync(
      ffmpegBin,
      ["-v", "error", "-y", "-i", absVideoPath, "-frames:v", "1", outPath],
      { timeout: 15_000 },
    );
    return existsSync(outPath) ? `/api/loom/design-systems/media/${filename}` : undefined;
  } catch {
    return undefined;
  }
}

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

async function loomDesignSystem(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = cleanOptionalString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getDesignSystemStore(scoped.spaceKey);
  const locale = await resolveRunLocale(ctx);

  try {
    if (action === "list") {
      const listed = await store.listWithMirror();
      const extraQueries = Array.isArray(call.args.queries)
        ? call.args.queries
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
        : [];
      const query = [cleanOptionalString(call.args.query), ...extraQueries]
        .filter(Boolean)
        .join(" ")
        .trim();
      const source = cleanOptionalString(call.args.source) ?? "all";
      const toneRaw = cleanOptionalString(call.args.tone);
      const tone: DesignSystemTone = toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
      const colorHueRaw = cleanOptionalString(call.args.color_hue);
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
      const fontRaw = cleanOptionalString(call.args.font_style);
      const fontStyle: DesignSystemFontStyle =
        fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";
      const filters = {
        ...EMPTY_DESIGN_SYSTEM_FILTERS,
        tone,
        colorHue,
        domain: cleanOptionalString(call.args.domain) ?? "",
        style: cleanOptionalString(call.args.style) ?? "",
        layout: cleanOptionalString(call.args.layout) ?? "",
        fontStyle,
      };
      const limit =
        typeof call.args.limit === "number" && Number.isFinite(call.args.limit)
          ? Math.max(1, Math.min(50, Math.round(call.args.limit)))
          : 20;

      const structurallyFiltered = listed.assets.filter((item) => {
        if (source === "preset" && !item.isPreset) return false;
        if (source === "custom" && item.isPreset) return false;
        return matchesDesignSystemFilters(item, filters, "");
      });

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
          .filter(
            (entry): entry is { item: (typeof structurallyFiltered)[number]; score: number } =>
              Boolean(entry),
          )
          .sort((a, b) => b.score - a.score);

        const fineRes = applyWebFineFiltersWithSoftFallback(
          scored.map((e) => e.item),
          {
            pageType: cleanOptionalString(call.args.page_type),
            heroMedium: cleanOptionalString(call.args.hero_medium),
            surfaceCraft: cleanOptionalString(call.args.surface_craft),
            layout: cleanOptionalString(call.args.layout),
            fontStyle: cleanOptionalString(call.args.font_style),
            density: cleanOptionalString(call.args.density),
            minScore:
              typeof call.args.min_score === "number" && Number.isFinite(call.args.min_score)
                ? call.args.min_score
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
          poolKey: "design-systems-list",
          recordRecent: !process.env.VITEST,
          ...(process.env.VITEST ? { seed: 1 } : {}),
        }).map((entry) => entry.item);
      } else if (structurallyFiltered.length > 1) {
        const fineRes = applyWebFineFiltersWithSoftFallback(structurallyFiltered, {
          pageType: cleanOptionalString(call.args.page_type),
          heroMedium: cleanOptionalString(call.args.hero_medium),
          surfaceCraft: cleanOptionalString(call.args.surface_craft),
          layout: cleanOptionalString(call.args.layout),
          fontStyle: cleanOptionalString(call.args.font_style),
          density: cleanOptionalString(call.args.density),
          minScore:
            typeof call.args.min_score === "number" && Number.isFinite(call.args.min_score)
              ? call.args.min_score
              : undefined,
        });
        const pool = fineRes.items.map((item, idx) => ({
          item,
          score:
            (item.schemaVersion === "4.0" ? 12 : 8) +
            (item.coverImageUrl ? 3 : 0) +
            (item.isPreset ? 0 : 4) +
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
          poolKey: "design-systems-list",
          recordRecent: !process.env.VITEST,
          ...(process.env.VITEST ? { seed: 1 } : {}),
        }).map((entry) => entry.item);
      }

      const mappedAssets = rankedItems.slice(0, limit).map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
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

      return call.finish(
        await multiImageToolResult(
          previewImages,
          {
            ok: true,
            total: listed.assets.length,
            matched: query ? rankedItems.length : structurallyFiltered.length,
            assets: mappedAssets,
          },
          Boolean(ctx.computer?.modelSeesImages),
          { maxImages: 3, maxEdge: 1024 },
        ),
      );
    }

    if (action === "get") {
      const targetId = cleanOptionalString(call.args.asset_id);
      if (!targetId) {
        return call.finish({ error: "asset_id is required for action='get'." });
      }
      const asset = await store.getWithMirror(targetId);
      if (!asset) {
        return call.finish({ error: `Design system '${targetId}' not found.` });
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
      return call.finish(
        await multiImageToolResult(
          previewImages,
          {
            ok: true,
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
        ),
      );
    }

    if (action === "extract_url") {
      const url = cleanOptionalString(call.args.url);
      if (!url || !/^https?:\/\//i.test(url)) {
        return call.finish({ error: "A valid http(s) url is required for extract_url." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const mediaDir = join(services.engineDataRoot, "design-systems", scoped.spaceKey, "media");
      mkdirSync(mediaDir, { recursive: true });
      const shotFilename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
      const shotPath = join(mediaDir, shotFilename);
      const evidence = await extractWebViaAgentBrowser(url, {
        captureMode,
        screenshotPath: shotPath,
      });
      const coverImageUrl = existsSync(shotPath)
        ? `/api/loom/design-systems/media/${shotFilename}`
        : undefined;
      const webTags = [
        pickLoomText(locale, "对话提取", "Chat Extract"),
        pickLoomText(locale, "网页提取", "Web Extract"),
      ];
      const v4Markdown = renderDesignSystemV4Markdown(evidence, {
        ...(name ? { name } : {}),
        liveUrl: url,
        tags: webTags,
      });
      const asset = store.importMarkdown({
        markdown: v4Markdown,
        ...(name ? { name } : {}),
        source: url,
        liveUrl: url,
        tags: webTags,
        ...(coverImageUrl
          ? {
              coverImageUrl,
              previewFrames: [
                {
                  url: coverImageUrl,
                  label: pickLoomText(locale, "网页首屏视觉", "Webpage Hero Visual"),
                  scrollRatio: 0,
                },
              ],
            }
          : {}),
      });
      return call.finish({
        ok: true,
        savedTo: pickLoomText(locale, "我的提取", "My Extractions"),
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          schemaVersion: asset.schemaVersion,
          liveUrl: asset.liveUrl,
          coverImageUrl: asset.coverImageUrl,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          polarity: evidence.polarity,
          palette: evidence.palette.slice(0, 6),
          markdown: asset.markdown,
        },
      });
    }

    if (action === "extract_browser") {
      const rawSessionId = cleanOptionalString(call.args.session_id);
      if (!rawSessionId) {
        return call.finish({ error: "session_id is required for extract_browser." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const start = Date.now();
      const browserService = getSharedLoomBrowserService(services.engineDataRoot);
      const scopedSessionId = `${sanitizeBrowserSessionId(scoped.spaceKey).slice(0, 16)}-${sanitizeBrowserSessionId(rawSessionId)}`;
      const evaluated = await browserService.evaluateReadOnly<WebEvalPayload>(
        scopedSessionId,
        `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`,
        locale,
      );
      let coverImageUrl: string | undefined;
      try {
        const shot = await browserService.captureScreenshot(scopedSessionId, {
          fullPage: false,
          actor: "ai",
          locale,
        });
        const mediaDir = join(services.engineDataRoot, "design-systems", scoped.spaceKey, "media");
        mkdirSync(mediaDir, { recursive: true });
        const filename = `ds-cover-${randomUUID().slice(0, 10)}.png`;
        writeFileSync(join(mediaDir, filename), shot.bytes);
        coverImageUrl = `/api/loom/design-systems/media/${filename}`;
      } catch {
        // Optional cover screenshot
      }
      const evidence = evidenceFromWebPayload(
        { ...evaluated.result, url: evaluated.url, title: evaluated.title },
        Date.now() - start,
        { captureMode },
      );
      const browserTags = [
        pickLoomText(locale, "对话提取", "Chat Extract"),
        pickLoomText(locale, "浏览器提取", "Browser Extract"),
      ];
      const v4Markdown = renderDesignSystemV4Markdown(evidence, {
        ...(name ? { name } : {}),
        ...(evaluated.url ? { liveUrl: evaluated.url } : {}),
        tags: browserTags,
      });
      const asset = store.importMarkdown({
        markdown: v4Markdown,
        ...(name ? { name } : {}),
        ...(evaluated.url ? { source: evaluated.url, liveUrl: evaluated.url } : {}),
        tags: browserTags,
        ...(coverImageUrl
          ? {
              coverImageUrl,
              previewFrames: [
                {
                  url: coverImageUrl,
                  label: pickLoomText(locale, "浏览器视觉", "Browser Visual"),
                  scrollRatio: 0,
                },
              ],
            }
          : {}),
      });
      return call.finish({
        ok: true,
        savedTo: pickLoomText(locale, "我的提取", "My Extractions"),
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          schemaVersion: asset.schemaVersion,
          liveUrl: asset.liveUrl,
          coverImageUrl: asset.coverImageUrl,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          polarity: evidence.polarity,
          palette: evidence.palette.slice(0, 6),
          markdown: asset.markdown,
        },
      });
    }

    if (action === "extract_image") {
      const filePathRaw = cleanOptionalString(call.args.file_path);
      if (!filePathRaw) {
        return call.finish({ error: "file_path is required for extract_image." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const { absPath, relPath } = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
      const evidence = await extractImageEvidence(absPath, {
        sourceLabel: basename(absPath),
        captureMode,
      });
      const imageTags = [
        pickLoomText(locale, "对话提取", "Chat Extract"),
        pickLoomText(locale, "图片提取", "Image Extract"),
      ];
      const v3Markdown = renderDesignSystemV3Markdown(evidence, {
        ...(name ? { name } : {}),
        tags: imageTags,
      });
      const coverImageUrl = copyImageToDesignSystemMedia(
        services.engineDataRoot,
        scoped.spaceKey,
        absPath,
      );
      const asset = store.importMarkdown({
        markdown: v3Markdown,
        ...(name ? { name } : {}),
        source: relPath,
        tags: imageTags,
        ...(coverImageUrl
          ? {
              coverImageUrl,
              previewFrames: [
                {
                  url: coverImageUrl,
                  label: pickLoomText(locale, "参考视觉", "Reference Visual"),
                  scrollRatio: 0,
                },
              ],
            }
          : {}),
      });
      return call.finish({
        ok: true,
        savedTo: pickLoomText(locale, "我的提取", "My Extractions"),
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          coverImageUrl: asset.coverImageUrl,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          polarity: evidence.polarity,
          palette: evidence.palette.slice(0, 6),
          provenanceNote: evidence.provenanceNote,
          markdown: asset.markdown,
        },
      });
    }

    if (action === "extract_video") {
      const filePathRaw = cleanOptionalString(call.args.file_path);
      if (!filePathRaw) {
        return call.finish({ error: "file_path is required for extract_video." });
      }
      const captureMode = call.args.capture_mode === "deep" ? "deep" : "quick";
      const name = cleanOptionalString(call.args.name);
      const { absPath, relPath } = await resolveInputMediaFile(ctx, services, scoped, filePathRaw);
      const evidence = await extractVideoEvidence(absPath, {
        sourceLabel: basename(absPath),
        captureMode,
      });
      const videoTags = [
        pickLoomText(locale, "对话提取", "Chat Extract"),
        pickLoomText(locale, "视频提取", "Video Extract"),
      ];
      const v3Markdown = renderDesignSystemV3Markdown(evidence, {
        ...(name ? { name } : {}),
        tags: videoTags,
      });
      const coverImageUrl = await extractVideoCoverToDesignSystemMedia(
        services.engineDataRoot,
        scoped.spaceKey,
        absPath,
      );
      const asset = store.importMarkdown({
        markdown: v3Markdown,
        ...(name ? { name } : {}),
        source: relPath,
        tags: videoTags,
        ...(coverImageUrl
          ? {
              coverImageUrl,
              previewFrames: [
                {
                  url: coverImageUrl,
                  label: pickLoomText(locale, "关键帧视觉", "Keyframe Visual"),
                  scrollRatio: 0,
                },
              ],
            }
          : {}),
      });
      return call.finish({
        ok: true,
        savedTo: pickLoomText(locale, "我的提取", "My Extractions"),
        asset: {
          id: asset.id,
          name: asset.name,
          description: asset.description,
          coverImageUrl: asset.coverImageUrl,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
          polarity: evidence.polarity,
          palette: evidence.palette.slice(0, 6),
          provenanceNote: evidence.provenanceNote,
          markdown: asset.markdown,
        },
      });
    }

    if (action === "import_markdown") {
      const markdown = cleanOptionalString(call.args.markdown);
      if (!markdown) {
        return call.finish({ error: "markdown is required for import_markdown." });
      }
      const name = cleanOptionalString(call.args.name);
      const asset = store.importMarkdown({
        markdown,
        ...(name ? { name } : {}),
        tags: [pickLoomText(locale, "对话导入", "Chat Import")],
      });
      return call.finish({
        ok: true,
        savedTo: pickLoomText(locale, "我的提取", "My Extractions"),
        asset: {
          id: asset.id,
          name: asset.name,
          auditScore: asset.audit.totalScore,
          allGatesPassed: asset.audit.gates.allPassed,
        },
      });
    }

    if (action === "patch") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) {
        return call.finish({ error: "asset_id is required for patch." });
      }
      const name = cleanOptionalString(call.args.name);
      const description = cleanOptionalString(call.args.description);
      const markdown = cleanOptionalString(call.args.markdown);
      const updated = store.patch(assetId, {
        ...(name ? { name } : {}),
        ...(description ? { description } : {}),
        ...(markdown ? { markdown } : {}),
        note: pickLoomText(locale, "对话中 AI 更新", "Updated by AI in chat"),
      });
      if (!updated) {
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      return call.finish({
        ok: true,
        asset: {
          id: updated.id,
          name: updated.name,
          versionCount: updated.versionCount,
          auditScore: updated.audit.totalScore,
          allGatesPassed: updated.audit.gates.allPassed,
        },
      });
    }

    if (action === "rollback") {
      const assetId = cleanOptionalString(call.args.asset_id);
      const versionId = cleanOptionalString(call.args.version_id);
      if (!assetId || !versionId) {
        return call.finish({ error: "asset_id and version_id are required for rollback." });
      }
      const existing = store.get(assetId);
      if (!existing) {
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      const rolled = store.rollbackVersion(assetId, versionId);
      if (!rolled) {
        return call.finish({
          error: `Version '${versionId}' not found on design system '${assetId}'.`,
        });
      }
      return call.finish({
        ok: true,
        action: "rollback",
        asset: {
          id: rolled.id,
          name: rolled.name,
          currentVersionId: rolled.currentVersionId,
          versionCount: rolled.versionCount,
          auditScore: rolled.audit.totalScore,
          allGatesPassed: rolled.audit.gates.allPassed,
        },
      });
    }

    if (action === "delete") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) {
        return call.finish({ error: "asset_id is required for delete." });
      }
      if (call.args.confirm !== true) {
        return call.finish({
          error: "Deleting a design system requires confirm=true after explicit user confirmation.",
        });
      }
      const res = store.remove(assetId);
      if (!res.deleted) {
        const presetProtectedError = pickLoomText(
          locale,
          "官方精选样板受保护，不可删除。",
          "Official preset design systems are protected and cannot be deleted.",
        );
        if (res.reason === "preset_protected") {
          return call.finish({ error: presetProtectedError });
        }
        const mirrored = await store.getWithMirror(assetId);
        if (mirrored?.isPreset) {
          return call.finish({ error: presetProtectedError });
        }
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      return call.finish({ ok: true, action: "delete", assetId, deleted: true });
    }

    if (action === "audit") {
      const assetId = cleanOptionalString(call.args.asset_id);
      const rawMarkdown = cleanOptionalString(call.args.markdown);
      if (!assetId && !rawMarkdown) {
        return call.finish({ error: "Provide asset_id or markdown for action='audit'." });
      }
      const asset = assetId ? await store.getWithMirror(assetId) : null;
      if (assetId && !asset) {
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      const targetMarkdown = rawMarkdown ?? asset!.markdown;
      const { audit } = auditDesignSystemMarkdown(targetMarkdown);
      const g = audit.gates;
      const recommendations: string[] = [];
      if (!g.yamlParsedOk) {
        recommendations.push(
          g.yamlError ||
            pickLoomText(
              locale,
              "补充完整规范化的 YAML token 区块",
              "Add a complete, valid YAML token block",
            ),
        );
      }
      if (!g.frontmatterOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补充 YAML frontmatter 中的 name 与 description 字段",
            "Add name and description fields in YAML frontmatter",
          ),
        );
      }
      if (!g.symmetryOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "确保 light/dark 双极色彩 token 键集合对称完整（>=20 个键）",
            "Ensure symmetric and complete light/dark color token key sets (>=20 keys)",
          ),
        );
      }
      if (!g.contrastOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "提升前景 ink 与背景/主色之间的 WCAG AA 对比度（>=4.5:1）",
            "Improve WCAG AA contrast between foreground ink and background/primary colors (>=4.5:1)",
          ),
        );
      }
      if (!g.typoCompleteOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补齐字体族、替代字体与中文回退链（如 PingFang SC）",
            "Complete font families, fallbacks, and CJK/system fallback stacks",
          ),
        );
      }
      if (!g.motionCleanOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补充动效时长、缓动曲线与动效性格描述",
            "Add motion durations, easing curves, and motion personality notes",
          ),
        );
      }
      if (!g.sigComponentsOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补充圆角层级定义（>=3 类组件）或生图美学 DNA",
            "Add radius scale definitions (>=3 component types) or visual generation DNA",
          ),
        );
      }
      if (!g.dosDontsOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补充至少 2 条 Do 与 2 条 Don't 设计禁忌清单",
            "Add at least 2 Do and 2 Don't design guidelines",
          ),
        );
      }
      if (!g.elementRadiiOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "补齐卡片、按钮、输入框等元素的圆角约束",
            "Complete corner radius rules for cards, buttons, inputs, and other elements",
          ),
        );
      }
      if (!g.proseYamlConsistentOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "保持正文陈述的颜色十六进制值与 YAML token 定义一致",
            "Keep hex color values referenced in prose consistent with YAML token definitions",
          ),
        );
      }
      if (!g.materialsCraftOk) {
        recommendations.push(
          pickLoomText(
            locale,
            "完善材质质感、表面光影与美学签名要素",
            "Refine surface materials, lighting cues, and signature aesthetic details",
          ),
        );
      }
      if (g.strayProseHexes.length > 0) {
        const hexPreview = g.strayProseHexes.slice(0, 5).join(", ");
        recommendations.push(
          pickLoomText(
            locale,
            `将正文中游离色值 (${hexPreview}) 收敛到正式色彩 token`,
            `Consolidate stray hex values (${hexPreview}) in prose into formal color tokens`,
          ),
        );
      }
      for (const fix of audit.lightAudit.fixes.slice(0, 4)) {
        recommendations.push(
          pickLoomText(locale, `Light 模式修复建议：${fix}`, `Light mode fix: ${fix}`),
        );
      }
      for (const fix of audit.darkAudit.fixes.slice(0, 4)) {
        recommendations.push(
          pickLoomText(locale, `Dark 模式修复建议：${fix}`, `Dark mode fix: ${fix}`),
        );
      }

      return call.finish({
        ok: true,
        action: "audit",
        ...(asset ? { assetId: asset.id, name: asset.name } : {}),
        totalScore: audit.totalScore,
        allGatesPassed: g.allPassed,
        scoreBreakdown: audit.scoreBreakdown,
        gates: g,
        contrastAudit: { light: audit.lightAudit, dark: audit.darkAudit },
        recommendations,
      });
    }

    if (action === "export") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) {
        return call.finish({ error: "asset_id is required for action='export'." });
      }
      const asset = await store.getWithMirror(assetId);
      if (!asset) {
        return call.finish({ error: `Design system '${assetId}' not found.` });
      }
      const formatRaw = cleanOptionalString(call.args.format)?.toLowerCase() ?? "all";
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

      const outputPathRaw = cleanOptionalString(call.args.output_path);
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
          return call.finish({
            ok: true,
            action: "export",
            assetId: asset.id,
            name: asset.name,
            versionId: asset.currentVersionId,
            format,
            writtenFiles,
            files,
          });
        }
        await services.canvasStore.writeFile({
          agentId: scoped.key,
          path: outputPathRaw,
          text: singleContent!,
        });
        return call.finish({
          ok: true,
          action: "export",
          assetId: asset.id,
          name: asset.name,
          versionId: asset.currentVersionId,
          format,
          outputPath: outputPathRaw,
          content: singleContent,
        });
      }

      return call.finish({
        ok: true,
        action: "export",
        assetId: asset.id,
        name: asset.name,
        versionId: asset.currentVersionId,
        format,
        ...(format === "all" ? { files } : { content: singleContent }),
      });
    }

    return call.finish({ error: `Unsupported loom_design_system action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomDesignSystemToolHandlers: ToolHandlers = {
  loom_design_system: loomDesignSystem,
};
