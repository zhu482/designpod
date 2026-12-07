import { randomUUID } from "node:crypto";
import { isLoomVisualGalleryEnabled, pickLoomText } from "@loom/engine";
import { type DailyReportKind, isDailyReportKind } from "@loom/contracts/inspiration";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import { imageSizeOfBytes } from "@loom/engine/image-size";
import type { RunContext } from "../assembly/run-context.js";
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
      case "search_gallery": {
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error:
              "Visual gallery is disabled in this environment. Use search_web, search_brand, or loom_design_system instead.",
          });
        }
        const sortRaw = optString(call.args.sort);
        const res = await inspirationService.searchGallery({
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          ...(optString(call.args.source) ? { source: optString(call.args.source) } : {}),
          ...(optString(call.args.model) ? { model: optString(call.args.model) } : {}),
          ...(optString(call.args.tag) ? { tag: optString(call.args.tag) } : {}),
          ...(optString(call.args.purpose) ? { purpose: optString(call.args.purpose) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.aspect) ? { aspect: optString(call.args.aspect) } : {}),
          ...(sortRaw === "random" || sortRaw === "latest" ? { sort: sortRaw } : {}),
          ...(optNumber(call.args.seed) !== undefined
            ? { seed: Math.trunc(optNumber(call.args.seed)!) }
            : {}),
          ...(optString(call.args.cursor) ? { cursor: optString(call.args.cursor) } : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 12))),
        });
        return call.finish({ ok: true, action, ...res });
      }

      case "get_gallery_facets": {
        if (!isLoomVisualGalleryEnabled()) {
          return call.finish({
            ok: false,
            error:
              "Visual gallery is disabled in this environment. Use get_web_facets, search_web, or loom_design_system instead.",
          });
        }
        const facets = inspirationService.getGalleryFacets({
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
              "Visual gallery is disabled in this environment. Use search_web, search_brand, or loom_design_system instead.",
          });
        }
        const rawId = optString(call.args.item_id);
        if (!rawId) {
          return call.finish({ error: "item_id is required for action='get_gallery_item'." });
        }
        if (rawId.startsWith("jimeng:")) {
          const detail = await inspirationService.getJimengDetail(rawId.slice("jimeng:".length));
          return call.finish({ ok: true, action, origin: "jimeng", item: detail.item });
        }
        const item = inspirationService.getGalleryItem(rawId);
        if (!item) {
          return call.finish({ error: `Inspiration item '${rawId}' not found.` });
        }
        return call.finish({ ok: true, action, origin: "local", item });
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
          itemId && !itemId.startsWith("jimeng:") ? inspirationService.getGalleryItem(itemId) : null;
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
        if (imageUrl.startsWith("/api/loom/inspiration/web/image/")) {
          const filename = decodeURIComponent(
            imageUrl.slice("/api/loom/inspiration/web/image/".length),
          );
          resolvedBuf = await inspirationService.getWebInspirationImage(filename);
        } else if (imageUrl.startsWith("/api/loom/inspiration/brand/image/")) {
          const filename = decodeURIComponent(
            imageUrl.slice("/api/loom/inspiration/brand/image/".length),
          );
          resolvedBuf = await inspirationService.getBrandInspirationImage(filename);
        } else {
          resolvedBuf = await inspirationService.getOriginalImageBuffer({
            url: imageUrl,
            ...(fallbackUrl ? { fallbackUrl } : {}),
            ...(itemId ? { itemId } : {}),
          });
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
        const web = inspirationService.searchWebInspiration({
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
          limit: 1,
        });
        const brand = inspirationService.searchBrandInspiration({ limit: 1 });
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
          brand: {
            total: brand.total,
            categories: brand.categories ?? [],
            styles: brand.styles,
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
        const query = {
          ...(scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
            ? { scope: scopeRaw as "full-site" | "module" | "all" }
            : {}),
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
          ...(optString(call.args.industry) ? { industry: optString(call.args.industry) } : {}),
          ...(carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
            ? { carrier: carrierRaw as "all" | "live-page" | "screenshot" }
            : {}),
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          ...(sortRaw === "random" || sortRaw === "latest"
            ? { sort: sortRaw as "random" | "latest" }
            : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 12))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshWebInspiration(query)
            : inspirationService.searchWebInspiration(query);
        return call.finish({ ok: true, action, ...res });
      }

      case "search_brand": {
        const sortRaw = optString(call.args.sort);
        const query = {
          ...(optString(call.args.category) ? { category: optString(call.args.category) } : {}),
          ...(optString(call.args.style) ? { style: optString(call.args.style) } : {}),
          ...(optString(call.args.source_id) ? { sourceId: optString(call.args.source_id) } : {}),
          ...(optString(call.args.q) ? { q: optString(call.args.q) } : {}),
          ...(sortRaw === "random" || sortRaw === "latest"
            ? { sort: sortRaw as "random" | "latest" }
            : {}),
          limit: Math.max(1, Math.min(40, Math.round(optNumber(call.args.limit) ?? 12))),
        };
        const res =
          call.args.refresh === true
            ? await inspirationService.refreshBrandInspiration(query)
            : inspirationService.searchBrandInspiration(query);
        return call.finish({ ok: true, action, ...res });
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
