import { isItemDarkTone } from "@designpod/canvas-contracts/design-system-filters";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetPatchInput,
} from "@designpod/canvas-contracts/ipc";
import { isPersonalAssetPendingAutoSummary } from "@designpod/canvas-contracts/library";
import { bestEffort } from "@designpod/logging";
import { pickLoomText } from "@designpod/studio-engine";
import type { SearchableLibraryAssetKind } from "@designpod/studio-engine/agent-tools/library-assets";
import {
  LIBRARY_ASSET_KINDS,
  openLibraryAsset,
  searchLibraryAssets,
} from "@designpod/studio-engine/agent-tools/library-assets";
import { readConfirmedLoomBotTasteProfile } from "@designpod/studio-engine/bot-habits";
import { LoomPersonalAssetAnalysisService } from "@designpod/studio-engine/personal-asset-analysis";
import type { MultiToolImageInput } from "../../media/tool-result-image.js";
import { multiImageToolResult } from "../../media/tool-result-image.js";
import {
  composeVisualContactSheet,
  extractDominantColors,
} from "../../media/visual-contact-sheet.js";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  auditDesignSystemSpec,
  deleteCustomDesignSystem,
  exportDesignSystemSpec,
  extractCustomDesignSystem,
  getScopedDesignSystem,
  importCustomDesignSystem,
  patchCustomDesignSystem,
  queryScopedDesignSystems,
  rollbackCustomDesignSystem,
} from "./loom-design/design-system-ops.js";
import { collectPersonalLibraryLineage } from "./loom-design/library-lineage.js";
import { loadPersonalAssetPreview } from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { getLoomServices, resolveRunLocale, scopedKeyForRun } from "./run-tools-loom-shared.js";

function notifyPersonalAssetsSpaceChanged(ctx: RunContext): void {
  const publish = ctx.deps.events?.publishSpaceChange;
  if (!publish) return;
  void bestEffort(
    "publish personal assets change from tool",
    publish(ctx.run.spaceId, "personalAssets"),
  );
}

function cleanOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function wouldCreateFolderCycle(
  assets: readonly LoomPersonalAsset[],
  movingId: string,
  targetParentId: string,
): boolean {
  if (movingId === targetParentId) return true;
  const byId = new Map(assets.map((item) => [item.id, item]));
  const seen = new Set<string>([movingId]);
  let cursor: string | null | undefined = targetParentId;
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

async function loomLibrary(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = cleanOptionalString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required." });
  }

  const locale = await resolveRunLocale(ctx);
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getPersonalAssetStore(scoped.spaceKey);
  const dsStore = services.getDesignSystemStore(scoped.spaceKey);

  try {
    if (action === "overview") {
      const spaceFilter = cleanOptionalString(call.args.space_id);
      const spaces = store.listSpaces();
      const allActive = store.list().filter((item) => !item.deletedAt);
      const scopedItems = spaceFilter
        ? allActive.filter((item) => item.spaceId === spaceFilter)
        : allActive;

      const childCounts = new Map<string, number>();
      const countsByKind: Record<string, number> = {};
      for (const item of scopedItems) {
        if (item.parentId) {
          childCounts.set(item.parentId, (childCounts.get(item.parentId) ?? 0) + 1);
        }
        if (item.kind !== "folder") {
          countsByKind[item.kind] = (countsByKind[item.kind] ?? 0) + 1;
        }
      }

      const folders = scopedItems
        .filter((item) => item.kind === "folder")
        .map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          spaceId: folder.spaceId,
          description: folder.description,
          childCount: childCounts.get(folder.id) ?? 0,
        }));

      const spacesSummary = spaces.map((sp) => {
        const itemsInSpace = allActive.filter((item) => item.spaceId === sp.id);
        return {
          ...sp,
          assetCount: itemsInSpace.filter((item) => item.kind !== "folder").length,
          folderCount: itemsInSpace.filter((item) => item.kind === "folder").length,
        };
      });

      const customSpecs = dsStore
        .list()
        .assets.filter((item) => !item.isPreset)
        .map((item) => ({
          id: item.id,
          name: item.name,
          polarity: isItemDarkTone(item) ? "dark" : "light",
          auditScore: item.auditScore,
          tags: [...item.tags],
        }));

      if (customSpecs.length > 0) {
        countsByKind.design_system = customSpecs.length;
      }

      return call.finish({
        ok: true,
        action,
        spaces: spacesSummary,
        folders,
        countsByKind,
        totalAssets: scopedItems.filter((item) => item.kind !== "folder").length,
        customDesignSystems: customSpecs,
      });
    }

    if (action === "search") {
      const rawKind = cleanOptionalString(call.args.kind);
      if (rawKind === "design_system") {
        const res = await queryScopedDesignSystems({
          ctx,
          store: dsStore,
          args: call.args,
          scope: "custom",
          defaultLimit: 20,
        });
        return call.finish(
          await multiImageToolResult(
            res.previewImages,
            {
              ok: true,
              action,
              kind: "design_system",
              total: res.total,
              matched: res.matched,
              designSystems: res.assets,
            },
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 3, maxEdge: 1024 },
          ),
        );
      }

      const workflowStore = services.getWorkflowStore(scoped.spaceKey);
      const kind =
        rawKind && LIBRARY_ASSET_KINDS.includes(rawKind as SearchableLibraryAssetKind)
          ? (rawKind as SearchableLibraryAssetKind)
          : undefined;
      const tags = Array.isArray(call.args.tags)
        ? call.args.tags
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .map((t) => t.trim())
        : undefined;
      const folderId = cleanOptionalString(call.args.folder_id);
      const spaceId = cleanOptionalString(call.args.space_id);
      const extraQueries = Array.isArray(call.args.queries)
        ? call.args.queries
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
        : [];
      const mergedLibraryQuery = [
        cleanOptionalString(call.args.query) ?? cleanOptionalString(call.args.q) ?? "",
        ...extraQueries,
      ]
        .filter(Boolean)
        .join(" ")
        .trim();

      const tasteProfile = readConfirmedLoomBotTasteProfile(
        ctx.deps.dataDir,
        ctx.run.spaceId,
        ctx.bot.id,
      );
      const result = await searchLibraryAssets(
        scoped.agentId,
        {
          ...(mergedLibraryQuery ? { query: mergedLibraryQuery } : {}),
          ...(tags && tags.length > 0 ? { tags } : {}),
          ...(kind ? { kind } : {}),
          ...(folderId ? { folder_id: folderId } : {}),
          ...(spaceId ? { space_id: spaceId } : {}),
          only_current_agent: call.args.only_current_agent === true,
          ...(tasteProfile?.overallStyleTerms.length
            ? { preference_terms: tasteProfile.overallStyleTerms }
            : {}),
          ...(tasteProfile?.avoidTerms.length ? { avoid_terms: tasteProfile.avoidTerms } : {}),
          ...(typeof call.args.limit === "number" ? { limit: call.args.limit } : {}),
        },
        {
          listAssets: () => store.list(),
          graphLinks: () => store.listGraphLinks(),
          useCounts: () => store.listUseCountsForAgent(scoped.agentId),
          workflows: () => ({
            list: () => workflowStore.list(),
            get: (workflowId: string) => workflowStore.get(workflowId),
            runs: (input: { workflowId: string; limit: number }) =>
              workflowStore.listRuns(input.workflowId, input.limit),
          }),
        },
      );

      const modelSeesImages = Boolean(ctx.computer?.modelSeesImages);
      const previewImages: MultiToolImageInput[] = [];
      const enrichedHits = result.hits.map((hit) => {
        const preview = loadPersonalAssetPreview(store, hit.assetId);
        if (preview.bytes && previewImages.length < 3) {
          previewImages.push({
            label: `${hit.name} (personal-asset:${hit.assetId})`,
            bytes: preview.bytes,
          });
        }
        return {
          ...hit,
          assetRef: `personal-asset:${hit.assetId}`,
          previewUrl: `/api/loom/files/personal-asset/${encodeURIComponent(hit.assetId)}`,
          ...(preview.textExcerpt ? { contentExcerpt: preview.textExcerpt } : {}),
        };
      });

      // When searching Personal Library without restricting to a non-spec kind/folder,
      // also surface matching user-owned design systems so custom brand specs stay discoverable.
      let matchedDesignSystems: unknown[] | undefined;
      if (!kind && !folderId && !spaceId) {
        const dsRes = await queryScopedDesignSystems({
          ctx,
          store: dsStore,
          args: {
            ...call.args,
            limit: Math.min(5, typeof call.args.limit === "number" ? call.args.limit : 5),
          },
          scope: "custom",
          defaultLimit: 5,
        });
        if (dsRes.assets.length > 0) {
          matchedDesignSystems = dsRes.assets;
        }
      }

      const payload = await multiImageToolResult(
        previewImages,
        {
          ok: true,
          action,
          ...result,
          hits: enrichedHits,
          ...(matchedDesignSystems ? { designSystems: matchedDesignSystems } : {}),
        },
        modelSeesImages,
        { maxImages: 3, maxEdge: 1024 },
      );
      return call.finish(payload);
    }

    if (action === "use") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for action='use'." });

      // Check if asset_id refers to a user-owned design system when not present in personal assets.
      let foundPersonalAsset = false;
      try {
        store.read(assetId);
        foundPersonalAsset = true;
      } catch {
        foundPersonalAsset = false;
      }
      if (!foundPersonalAsset) {
        const maybeDs = await dsStore.getWithMirror(assetId);
        if (maybeDs) {
          return call.finish(
            await getScopedDesignSystem({
              ctx,
              store: dsStore,
              assetId,
              scope: "custom",
            }),
          );
        }
      }

      const result = await openLibraryAsset(
        scoped.agentId,
        {
          asset_id: assetId,
          ...(typeof call.args.stage_to_workspace === "boolean"
            ? { stage_to_workspace: call.args.stage_to_workspace }
            : {}),
          ...(typeof call.args.include_prompt === "boolean"
            ? { include_prompt: call.args.include_prompt }
            : {}),
        },
        {
          readAsset: (id) => store.read(id),
          useInWorkspace: async ({ assetId: id }) => {
            const used = await store.useInWorkspace(services.canvasStore, {
              assetId: id,
              agentId: scoped.key,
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
      const preview = loadPersonalAssetPreview(store, assetId);
      const enrichedDetails: Record<string, unknown> = {
        ok: true,
        action,
        ...result,
        assetRef: `personal-asset:${assetId}`,
        previewUrl: `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`,
        ...(preview.textExcerpt ? { contentExcerpt: preview.textExcerpt } : {}),
      };
      const payload = preview.bytes
        ? await multiImageToolResult(
            [{ label: `${result.name} (personal-asset:${assetId})`, bytes: preview.bytes }],
            enrichedDetails,
            Boolean(ctx.computer?.modelSeesImages),
            { maxImages: 1, maxEdge: 1280 },
          )
        : enrichedDetails;
      return call.finish(payload);
    }

    if (action === "save") {
      const relPath = cleanOptionalString(call.args.path);
      if (!relPath) return call.finish({ error: "path is required for action='save'." });

      const parentId = cleanOptionalString(call.args.parent_id);
      const spaceId = cleanOptionalString(call.args.space_id);
      if (parentId) {
        const parent = store.read(parentId);
        if (parent.kind !== "folder") {
          return call.finish({ error: `Target parent_id '${parentId}' is not a folder.` });
        }
      }
      const saved = await store.saveFromWorkspaceFile(services.canvasStore, {
        agentId: scoped.key,
        path: relPath,
        ...(cleanOptionalString(call.args.name)
          ? { name: cleanOptionalString(call.args.name) }
          : {}),
        ...(spaceId ? { spaceId } : {}),
      });
      const description = cleanOptionalString(call.args.description);
      const tags = Array.isArray(call.args.tags)
        ? call.args.tags
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .map((t) => t.trim())
        : undefined;
      const finalAsset =
        description !== undefined ||
        (tags && tags.length > 0) ||
        parentId !== undefined ||
        spaceId !== undefined
          ? store.patch(saved.id, {
              ...(description !== undefined ? { description } : {}),
              ...(tags && tags.length > 0 ? { tags } : {}),
              ...(parentId !== undefined ? { parentId } : {}),
              ...(spaceId !== undefined ? { spaceId } : {}),
            })
          : saved;
      if (store.getSettings().autoAnalyzeOnSave && isPersonalAssetPendingAutoSummary(finalAsset)) {
        const latestVerId = finalAsset.versions.at(-1)?.id ?? "no-version";
        store.enqueueAnalysisJob(finalAsset.id, latestVerId, "metadata", {
          overwriteExisting: false,
        });
      }
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({
        ok: true,
        action,
        asset: {
          id: finalAsset.id,
          name: finalAsset.name,
          kind: finalAsset.kind,
          parentId: finalAsset.parentId,
          spaceId: finalAsset.spaceId,
          tags: [...finalAsset.tags],
          description: finalAsset.description,
        },
      });
    }

    if (action === "create_folder") {
      const name = cleanOptionalString(call.args.name);
      if (!name) return call.finish({ error: "name is required for create_folder." });
      const parentId = cleanOptionalString(call.args.parent_id) ?? null;
      let inheritedSpaceId: string | undefined;
      if (parentId) {
        const parent = store.read(parentId);
        if (parent.kind !== "folder") {
          return call.finish({ error: `Target parent_id '${parentId}' is not a folder.` });
        }
        inheritedSpaceId = parent.spaceId;
      }
      const spaceId = cleanOptionalString(call.args.space_id) ?? inheritedSpaceId;
      const description =
        typeof call.args.description === "string" ? call.args.description.trim() : undefined;
      const created = store.create({
        kind: "folder",
        name,
        parentId,
        ...(spaceId ? { spaceId } : {}),
        ...(description ? { description } : {}),
      });
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({
        ok: true,
        action,
        folder: {
          id: created.id,
          name: created.name,
          parentId: created.parentId,
          spaceId: created.spaceId,
          description: created.description,
        },
      });
    }

    if (action === "move_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for move_asset." });
      const target = store.read(assetId);
      const hasParentArg =
        Object.hasOwn(call.args, "parent_id") && call.args.parent_id !== undefined;
      const rawParent = call.args.parent_id;
      let nextParentId: string | null | undefined;
      if (hasParentArg) {
        if (rawParent === null || (typeof rawParent === "string" && !rawParent.trim())) {
          nextParentId = null;
        } else if (typeof rawParent === "string") {
          const cleanParent = rawParent.trim();
          const parentFolder = store.read(cleanParent);
          if (parentFolder.kind !== "folder") {
            return call.finish({ error: `Target parent_id '${cleanParent}' is not a folder.` });
          }
          if (
            target.kind === "folder" &&
            wouldCreateFolderCycle(store.list(), target.id, cleanParent)
          ) {
            return call.finish({
              error: "Cannot move a folder into itself or one of its descendants.",
            });
          }
          nextParentId = cleanParent;
        } else {
          return call.finish({ error: "parent_id must be a folder ID string or null." });
        }
      }
      const nextSpaceId = cleanOptionalString(call.args.space_id);
      if (nextParentId === undefined && nextSpaceId === undefined) {
        return call.finish({ error: "Provide parent_id and/or space_id for move_asset." });
      }
      const updated = store.patch(assetId, {
        ...(nextParentId !== undefined ? { parentId: nextParentId } : {}),
        ...(nextSpaceId !== undefined ? { spaceId: nextSpaceId } : {}),
      });
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({
        ok: true,
        action,
        asset: {
          id: updated.id,
          name: updated.name,
          kind: updated.kind,
          parentId: updated.parentId,
          spaceId: updated.spaceId,
        },
      });
    }

    if (action === "update_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for update_asset." });
      store.read(assetId);
      let name: string | undefined;
      if (call.args.name !== undefined) {
        name = cleanOptionalString(call.args.name);
        if (!name) return call.finish({ error: "name cannot be empty." });
      }
      const description =
        typeof call.args.description === "string" ? call.args.description.trim() : undefined;
      const style = typeof call.args.style === "string" ? call.args.style.trim() : undefined;
      const usage = typeof call.args.usage === "string" ? call.args.usage.trim() : undefined;
      const tags = Array.isArray(call.args.tags)
        ? call.args.tags
            .filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
            .map((tag) => tag.trim())
        : undefined;
      const favorite = typeof call.args.favorite === "boolean" ? call.args.favorite : undefined;
      const rating =
        typeof call.args.rating === "number" && Number.isFinite(call.args.rating)
          ? Math.max(0, Math.min(5, Math.round(call.args.rating)))
          : undefined;

      const patch: LoomPersonalAssetPatchInput = {
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(style !== undefined ? { style } : {}),
        ...(usage !== undefined ? { usage } : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(favorite !== undefined ? { favorite } : {}),
        ...(rating !== undefined ? { rating } : {}),
      };
      if (Object.keys(patch).length === 0) {
        return call.finish({
          error:
            "Provide at least one field to update (name, description, style, usage, tags, favorite, rating).",
        });
      }
      const updated = store.patch(assetId, patch);
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({
        ok: true,
        action,
        asset: {
          id: updated.id,
          name: updated.name,
          kind: updated.kind,
          parentId: updated.parentId,
          spaceId: updated.spaceId,
          description: updated.description,
          style: updated.style,
          usage: updated.usage,
          tags: [...updated.tags],
          favorite: updated.favorite,
          rating: updated.rating,
        },
      });
    }

    if (action === "delete_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for delete_asset." });
      store.read(assetId);
      const removedIds = store.remove([assetId]);
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({
        ok: true,
        action,
        deleted: true,
        removedIds,
      });
    }

    if (action === "analyze_asset") {
      const assetId = cleanOptionalString(call.args.asset_id);
      if (!assetId) return call.finish({ error: "asset_id is required for analyze_asset." });
      const asset = store.read(assetId);
      if (asset.deletedAt) {
        return call.finish({ error: `Asset has been deleted: ${assetId}` });
      }
      if (!ctx.runModel) {
        return call.finish({
          error: pickLoomText(
            locale,
            "当前运行未配置可用模型，无法执行 AI 资料分析。",
            "No model is configured for this run to analyze library assets.",
          ),
        });
      }
      const analysisKind = call.args.analysis_kind === "prompt" ? "prompt" : "metadata";
      const analyzer = new LoomPersonalAssetAnalysisService({
        store,
        composeContactSheet: composeVisualContactSheet,
        extractPalette: extractDominantColors,
        runPrompt: (prompt, imagePaths) =>
          runOneShotModelPrompt(
            { ...ctx.runModel!, thinkingLevel: "off" },
            {
              prompt,
              imagePaths,
              runtime: ctx.deps.runtime,
              scope: {
                userId: ctx.run.userId,
                spaceId: ctx.run.spaceId,
                botId: ctx.bot.id,
              },
            },
          ),
      });

      const latestVer = asset.versions.at(-1);
      let payload: { filename: string; mime: string; bytes?: Buffer } = {
        filename: latestVer?.filename ?? asset.source.filename ?? asset.name,
        mime: latestVer?.mime ?? (asset.kind === "image" ? "image/png" : "text/plain"),
      };
      if (latestVer) {
        try {
          const content = store.content(asset.id, latestVer.id);
          payload = {
            filename: content.version.filename,
            mime: content.version.mime,
            bytes: content.bytes,
          };
        } catch {
          // Proceed with metadata-only context if blob is absent
        }
      }

      if (analysisKind === "metadata" && latestVer && payload.bytes && asset.kind === "image") {
        const palette = await extractDominantColors(payload.bytes).catch(() => null);
        if (palette && palette.colors.length > 0) {
          store.updateImageColors(asset.id, latestVer.id, palette.colors);
        }
      }

      const analyzed = await analyzer.previewAnalyze({
        name: asset.name,
        kind: asset.kind,
        filename: payload.filename,
        mime: payload.mime,
        analysisKind,
        ...(payload.bytes ? { bytes: payload.bytes } : {}),
        ...(asset.source.url ? { url: asset.source.url } : {}),
        description: asset.description,
        ...(asset.style ? { style: asset.style } : {}),
        tags: asset.tags,
      });

      let updated: LoomPersonalAsset | null = null;
      if (latestVer) {
        if ("promptText" in analyzed && analyzed.promptText) {
          updated = store.applyAnalysisPrompt(asset.id, latestVer.id, analyzed.promptText);
        } else if ("metadata" in analyzed && analyzed.metadata) {
          updated = store.applyAnalysisMetadata(asset.id, latestVer.id, analyzed.metadata, {
            overwriteExisting: true,
          });
        }
      } else if ("metadata" in analyzed && analyzed.metadata) {
        updated = store.patch(asset.id, {
          ...(analyzed.metadata.description ? { description: analyzed.metadata.description } : {}),
          ...(analyzed.metadata.style ? { style: analyzed.metadata.style } : {}),
          ...(analyzed.metadata.usage ? { usage: analyzed.metadata.usage } : {}),
        });
      }

      notifyPersonalAssetsSpaceChanged(ctx);
      const finalAsset = updated ?? store.read(asset.id);
      return call.finish({
        ok: true,
        action,
        assetId: finalAsset.id,
        analysisKind,
        result: analyzed,
        asset: {
          id: finalAsset.id,
          name: finalAsset.name,
          description: finalAsset.description,
          style: finalAsset.style,
          usage: finalAsset.usage,
          tags: [...finalAsset.tags],
          aiTags: [...(finalAsset.aiTags ?? [])],
          promptText: finalAsset.prompt?.text,
          ocrText: finalAsset.ocrText,
        },
      });
    }

    if (action === "get_lineage") {
      return call.finish(
        await collectPersonalLibraryLineage({
          dataDir: ctx.deps.dataDir,
          services,
          scoped,
          store,
          targetAssetId: cleanOptionalString(call.args.asset_id),
          locale,
        }),
      );
    }

    if (action === "create_space") {
      const name = cleanOptionalString(call.args.name);
      if (!name) return call.finish({ error: "name is required for create_space." });
      const spaceId = cleanOptionalString(call.args.space_id);
      const spaces = store.saveSpace({
        ...(spaceId ? { id: spaceId } : {}),
        name,
      });
      notifyPersonalAssetsSpaceChanged(ctx);
      return call.finish({ ok: true, action, spaces });
    }

    if (action === "delete_space") {
      const spaceId = cleanOptionalString(call.args.space_id);
      if (!spaceId) return call.finish({ error: "space_id is required for delete_space." });
      if (call.args.confirm !== true) {
        return call.finish({
          ok: false,
          requiresConfirmation: true,
          spaceId,
          message:
            "Ask the user to confirm deleting this Personal Library space, then re-call loom_library(action='delete_space', space_id, confirm=true).",
        });
      }
      const spaces = store.deleteSpace(spaceId);
      return call.finish({ ok: true, action, deletedSpaceId: spaceId, spaces });
    }

    // ─── User-Owned Design Systems (Custom / Extracted / Adopted in Personal Library) ───
    if (action === "get_design_system") {
      const targetId = cleanOptionalString(call.args.asset_id);
      if (!targetId) {
        return call.finish({ error: "asset_id is required for action='get_design_system'." });
      }
      return call.finish(
        await getScopedDesignSystem({
          ctx,
          store: dsStore,
          assetId: targetId,
          scope: "custom",
        }),
      );
    }

    if (action === "extract_design_system") {
      return call.finish(
        await extractCustomDesignSystem({
          ctx,
          services,
          scoped,
          store: dsStore,
          locale,
          args: call.args,
        }),
      );
    }

    if (action === "import_design_system") {
      return call.finish(importCustomDesignSystem(dsStore, call.args, locale));
    }

    if (action === "patch_design_system") {
      return call.finish(await patchCustomDesignSystem(dsStore, call.args, locale));
    }

    if (action === "rollback_design_system") {
      return call.finish(rollbackCustomDesignSystem(dsStore, call.args));
    }

    if (action === "delete_design_system") {
      return call.finish(await deleteCustomDesignSystem(dsStore, call.args, locale));
    }

    if (action === "audit_design_system") {
      return call.finish(await auditDesignSystemSpec(dsStore, call.args, locale));
    }

    if (action === "export_design_system") {
      return call.finish(
        await exportDesignSystemSpec({
          services,
          scoped,
          store: dsStore,
          args: call.args,
        }),
      );
    }

    return call.finish({ error: `Unsupported loom_library action: "${action}".` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomLibraryToolHandlers: ToolHandlers = {
  loom_library: loomLibrary,
};
