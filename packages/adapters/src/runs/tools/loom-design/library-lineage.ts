import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pickLoomText } from "@designpod/studio-engine";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { collectWorkflowLineageFromStore } from "@designpod/studio-engine/workflows/workflow-runner";
import type { getLoomServices, scopedKeyForRun } from "../run-tools-loom-shared.js";
import { sanitizeSegment } from "../run-tools-loom-shared.js";

export async function collectPersonalLibraryLineage(input: {
  readonly dataDir: string;
  readonly services: ReturnType<typeof getLoomServices>;
  readonly scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>;
  readonly store: LoomPersonalAssetStore;
  readonly targetAssetId?: string;
  readonly locale?: string;
}) {
  const { dataDir, services, scoped, store, targetAssetId, locale } = input;
  if (targetAssetId) {
    store.read(targetAssetId);
  }

  const activeAssets = store.list().filter((item) => !item.deletedAt && item.kind !== "folder");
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

  const compositeKeys = new Set<string>([scoped.key]);
  const spaceWorkspacesDir = join(resolve(dataDir), "loom-workspaces", scoped.spaceKey);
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
      const snap = await services.canvasStore
        .getCanvasState(compositeKey, proj.id)
        .catch(() => null);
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
      const matchedCards: Array<{
        cardId: string;
        title: string;
        kind: string;
        assetId: string;
      }> = [];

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
      const validIds = rawIds.filter(
        (id): id is string => typeof id === "string" && assetIdSet.has(id),
      );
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
    return {
      ok: true,
      action: "get_lineage",
      assetId: targetAssetId,
      canvasUsages,
      workflowUsages,
      totalUsages: canvasUsages.length + workflowUsages.length,
    };
  }

  const referencedAssets = new Set<string>();
  for (const c of canvases) for (const id of c.fileIds) referencedAssets.add(id);
  for (const w of workflowEntries) for (const id of w.fileIds) referencedAssets.add(id);

  return {
    ok: true,
    action: "get_lineage",
    canvases,
    workflows: workflowEntries,
    referencedAssetCount: referencedAssets.size,
  };
}
