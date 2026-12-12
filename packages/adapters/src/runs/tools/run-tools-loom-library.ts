import { pickLoomText } from "@designpod/studio-engine";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { LoomPersonalAsset, LoomPersonalAssetPatchInput } from "@designpod/canvas-contracts/ipc";
import { LoomPersonalAssetAnalysisService } from "@designpod/studio-engine/personal-asset-analysis";
import { collectWorkflowLineageFromStore } from "@designpod/studio-engine/workflows/workflow-runner";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveRunLocale,
  sanitizeSegment,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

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

async function loomManageLibrary(ctx: RunContext, call: ToolCall) {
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

  try {
    if (action === "list_folders") {
      const spaceFilter = cleanOptionalString(call.args.space_id);
      const spaces = store.listSpaces();
      const activeItems = store
        .list()
        .filter((item) => !item.deletedAt && (!spaceFilter || item.spaceId === spaceFilter));
      const childCounts = new Map<string, number>();
      for (const item of activeItems) {
        if (item.parentId) {
          childCounts.set(item.parentId, (childCounts.get(item.parentId) ?? 0) + 1);
        }
      }
      const folders = activeItems
        .filter((item) => item.kind === "folder")
        .map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          spaceId: folder.spaceId,
          description: folder.description,
          childCount: childCounts.get(folder.id) ?? 0,
        }));
      return call.finish({
        ok: true,
        spaces,
        folders,
        totalAssets: activeItems.filter((item) => item.kind !== "folder").length,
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
      return call.finish({
        ok: true,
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
      return call.finish({
        ok: true,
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
      return call.finish({
        ok: true,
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
      return call.finish({
        ok: true,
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
        runPrompt: (prompt, imagePaths) =>
          runOneShotModelPrompt(ctx.runModel!, {
            prompt,
            imagePaths,
            scope: {
              userId: ctx.run.userId,
              spaceId: ctx.run.spaceId,
              botId: ctx.bot.id,
            },
          }),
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
          updated = store.applyAnalysisMetadata(asset.id, latestVer.id, analyzed.metadata);
        }
      } else if ("metadata" in analyzed && analyzed.metadata) {
        updated = store.patch(asset.id, {
          ...(analyzed.metadata.description ? { description: analyzed.metadata.description } : {}),
          ...(analyzed.metadata.style ? { style: analyzed.metadata.style } : {}),
          ...(analyzed.metadata.usage ? { usage: analyzed.metadata.usage } : {}),
        });
      }

      const finalAsset = updated ?? store.read(asset.id);
      return call.finish({
        ok: true,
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
      const targetAssetId = cleanOptionalString(call.args.asset_id);
      if (targetAssetId) {
        store.read(targetAssetId);
      }

      const activeAssets = store
        .list()
        .filter((item) => !item.deletedAt && item.kind !== "folder");
      const assetIdSet = new Set(activeAssets.map((a) => a.id));
      const assetByKey = new Map<string, string>();
      for (const a of activeAssets) {
        const latestFilename = a.versions.at(-1)?.filename?.trim().toLowerCase();
        if (latestFilename && !assetByKey.has(latestFilename)) assetByKey.set(latestFilename, a.id);
        const sourceFilename = a.source.filename?.trim().toLowerCase();
        if (sourceFilename && !assetByKey.has(sourceFilename)) assetByKey.set(sourceFilename, a.id);
        const displayName = a.name.trim().toLowerCase();
        if (displayName && !assetByKey.has(displayName)) assetByKey.set(displayName, a.id);
      }

      // Scan canvas projects in this space (scoped agent + any sibling agents in workspace root)
      const compositeKeys = new Set<string>([scoped.key]);
      const spaceWorkspacesDir = join(resolve(ctx.deps.dataDir), "loom-workspaces", scoped.spaceKey);
      if (existsSync(spaceWorkspacesDir)) {
        const entries = await readdir(spaceWorkspacesDir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const cleanAgent = sanitizeSegment(entry.name);
          if (cleanAgent) compositeKeys.add(`${scoped.spaceKey}::${cleanAgent}`);
        }
      }

      const canvases: Array<{
        projectId: string;
        projectTitle: string;
        agentId: string;
        fileIds: string[];
        cards: Array<{ cardId: string; title: string; kind: string; assetId: string }>;
        edges: Array<{ fromFileId: string; toFileId: string; label: string }>;
      }> = [];

      for (const compositeKey of compositeKeys) {
        const agentId = compositeKey.split("::")[1] ?? scoped.agentId;
        const projList = await services.canvasStore.listProjects(compositeKey).catch(() => null);
        if (!projList) continue;
        for (const proj of projList.projects) {
          const snap = await services.canvasStore.getCanvasState(compositeKey, proj.id).catch(() => null);
          const state =
            snap?.state && typeof snap.state === "object" && !Array.isArray(snap.state)
              ? (snap.state as Record<string, unknown>)
              : null;
          if (!state) continue;

          const rawNodes = [
            ...(Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : []),
            ...(Array.isArray(state.workbenchImages) ? state.workbenchImages : []),
            ...(Array.isArray(state.workbenchInstances) ? state.workbenchInstances : []),
            ...(Array.isArray(state.nodes) ? state.nodes : []),
          ];
          const rawEdges = [
            ...(Array.isArray(state.workbenchEdges) ? state.workbenchEdges : []),
            ...(Array.isArray(state.edges) ? state.edges : []),
          ];

          const nodeToAssetId = new Map<string, string>();
          const fileIds = new Set<string>();
          const matchedCards: Array<{ cardId: string; title: string; kind: string; assetId: string }> = [];

          for (const rawNode of rawNodes) {
            if (!rawNode || typeof rawNode !== "object" || Array.isArray(rawNode)) continue;
            const rec = rawNode as Record<string, unknown>;
            if (typeof rec.id !== "string") continue;
            const data =
              rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
                ? (rec.data as Record<string, unknown>)
                : rec;

            let matchedId: string | undefined;
            const explicitAssetId =
              typeof rec.assetId === "string"
                ? rec.assetId
                : typeof rec.libraryAssetId === "string"
                  ? rec.libraryAssetId
                  : typeof data.assetId === "string"
                    ? data.assetId
                    : typeof data.libraryAssetId === "string"
                      ? data.libraryAssetId
                      : undefined;
            if (explicitAssetId && assetIdSet.has(explicitAssetId)) {
              matchedId = explicitAssetId;
            } else {
              const candidates = [
                typeof rec.projectFilePath === "string" ? basename(rec.projectFilePath) : "",
                typeof rec.path === "string" ? basename(rec.path) : "",
                typeof rec.filePath === "string" ? basename(rec.filePath) : "",
                typeof data.projectFilePath === "string" ? basename(data.projectFilePath) : "",
                typeof data.path === "string" ? basename(data.path) : "",
                typeof data.filePath === "string" ? basename(data.filePath) : "",
                typeof data.src === "string" ? basename(data.src.split("?")[0] ?? "") : "",
                typeof rec.title === "string" ? rec.title : "",
                typeof data.title === "string" ? data.title : "",
                typeof data.name === "string" ? data.name : "",
              ];
              for (const c of candidates) {
                const key = c.trim().toLowerCase();
                if (key && assetByKey.has(key)) {
                  matchedId = assetByKey.get(key);
                  break;
                }
              }
            }

            if (matchedId) {
              nodeToAssetId.set(rec.id, matchedId);
              fileIds.add(matchedId);
              matchedCards.push({
                cardId: rec.id,
                title:
                  (typeof rec.title === "string" && rec.title) ||
                  (typeof data.title === "string" && data.title) ||
                  rec.id,
                kind:
                  (typeof rec.kind === "string" && rec.kind) ||
                  (typeof data.kind === "string" && data.kind) ||
                  "card",
                assetId: matchedId,
              });
            }
          }

          const canvasEdges: Array<{ fromFileId: string; toFileId: string; label: string }> = [];
          for (const rawEdge of rawEdges) {
            if (!rawEdge || typeof rawEdge !== "object" || Array.isArray(rawEdge)) continue;
            const edge = rawEdge as Record<string, unknown>;
            const srcNodeId =
              typeof edge.source === "string"
                ? edge.source
                : typeof edge.from === "string"
                  ? edge.from
                  : undefined;
            const dstNodeId =
              typeof edge.target === "string"
                ? edge.target
                : typeof edge.to === "string"
                  ? edge.to
                  : undefined;
            const srcAsset = srcNodeId ? nodeToAssetId.get(srcNodeId) : undefined;
            const dstAsset = dstNodeId ? nodeToAssetId.get(dstNodeId) : undefined;
            if (srcAsset && dstAsset && srcAsset !== dstAsset) {
              canvasEdges.push({
                fromFileId: srcAsset,
                toFileId: dstAsset,
                label:
                  typeof edge.label === "string" && edge.label.trim()
                    ? edge.label.trim()
                    : pickLoomText(locale, "画布关联", "Canvas Link"),
              });
            }
          }

          if (fileIds.size > 0) {
            canvases.push({
              projectId: proj.id,
              projectTitle: proj.title || proj.id,
              agentId,
              fileIds: [...fileIds],
              cards: matchedCards,
              edges: canvasEdges,
            });
          }
        }
      }

      const workflowStore = services.getWorkflowStore(scoped.spaceKey);
      const runLineages = collectWorkflowLineageFromStore(workflowStore);
      const runLineageById = new Map(runLineages.map((w) => [w.workflowId, w]));
      const workflowEntries: Array<{
        workflowId: string;
        workflowTitle: string;
        fileIds: string[];
        referencedByNodes: Array<{ nodeId: string; nodeTitle: string; assetIds: string[] }>;
        derivations: Array<{ fromFileId: string; toFileId: string; label: string }>;
      }> = [];

      for (const wf of workflowStore.list()) {
        const fileIds = new Set<string>(runLineageById.get(wf.id)?.fileIds ?? []);
        const referencedByNodes: Array<{ nodeId: string; nodeTitle: string; assetIds: string[] }> = [];
        for (const node of wf.nodes) {
          const rawIds = Array.isArray(node.config.assetIds) ? node.config.assetIds : [];
          const validIds = rawIds.filter((id): id is string => typeof id === "string" && assetIdSet.has(id));
          if (validIds.length > 0) {
            referencedByNodes.push({ nodeId: node.id, nodeTitle: node.title, assetIds: validIds });
            for (const id of validIds) fileIds.add(id);
          }
        }
        const derivations = [...(runLineageById.get(wf.id)?.derivations ?? [])];
        if (fileIds.size > 0) {
          workflowEntries.push({
            workflowId: wf.id,
            workflowTitle: wf.name,
            fileIds: [...fileIds],
            referencedByNodes,
            derivations,
          });
        }
      }

      if (targetAssetId) {
        const canvasUsages = canvases
          .filter((c) => c.fileIds.includes(targetAssetId))
          .map((c) => ({
            projectId: c.projectId,
            projectTitle: c.projectTitle,
            agentId: c.agentId,
            cards: c.cards.filter((card) => card.assetId === targetAssetId),
            edges: c.edges.filter(
              (edge) => edge.fromFileId === targetAssetId || edge.toFileId === targetAssetId,
            ),
          }));
        const workflowUsages = workflowEntries
          .filter((w) => w.fileIds.includes(targetAssetId))
          .map((w) => ({
            workflowId: w.workflowId,
            workflowTitle: w.workflowTitle,
            nodes: w.referencedByNodes.filter((n) => n.assetIds.includes(targetAssetId)),
            derivations: w.derivations.filter(
              (d) => d.fromFileId === targetAssetId || d.toFileId === targetAssetId,
            ),
          }));
        return call.finish({
          ok: true,
          assetId: targetAssetId,
          canvasUsages,
          workflowUsages,
          totalUsages: canvasUsages.length + workflowUsages.length,
        });
      }

      const referencedAssets = new Set<string>();
      for (const c of canvases) for (const id of c.fileIds) referencedAssets.add(id);
      for (const w of workflowEntries) for (const id of w.fileIds) referencedAssets.add(id);

      return call.finish({
        ok: true,
        canvases,
        workflows: workflowEntries,
        referencedAssetCount: referencedAssets.size,
      });
    }

    if (action === "list_spaces") {
      const spaces = store.listSpaces();
      const items = store.list().filter((item) => !item.deletedAt);
      return call.finish({
        ok: true,
        spaces: spaces.map((sp) => {
          const scopedItems = items.filter((item) => item.spaceId === sp.id);
          return {
            ...sp,
            assetCount: scopedItems.filter((item) => item.kind !== "folder").length,
            folderCount: scopedItems.filter((item) => item.kind === "folder").length,
          };
        }),
      });
    }

    if (action === "create_space") {
      const name = cleanOptionalString(call.args.name);
      if (!name) return call.finish({ error: "name is required for create_space." });
      const spaceId = cleanOptionalString(call.args.space_id);
      const spaces = store.saveSpace({
        ...(spaceId ? { id: spaceId } : {}),
        name,
      });
      return call.finish({
        ok: true,
        spaces,
      });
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
            "Ask the user to confirm deleting this Personal Library space, then re-call loom_manage_library(action='delete_space', space_id, confirm=true).",
        });
      }
      const spaces = store.deleteSpace(spaceId);
      return call.finish({
        ok: true,
        deletedSpaceId: spaceId,
        spaces,
      });
    }

    return call.finish({ error: `Unsupported library action: ${action}` });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomLibraryToolHandlers: ToolHandlers = {
  loom_manage_library: loomManageLibrary,
};
