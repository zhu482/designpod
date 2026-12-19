import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { LibraryGraphCanvasLineage } from "@designpod/canvas-contracts/library";
import { listProjectSummaries } from "@designpod/studio-engine/canvas-context";

interface ExtractedCanvasNodeHint {
  readonly nodeId: string;
  readonly explicitAssetId?: string | undefined;
  readonly nameCandidates: readonly string[];
}

interface ExtractedCanvasEdgeHint {
  readonly srcNodeId: string;
  readonly dstNodeId: string;
  readonly label?: string | undefined;
}

interface CachedCanvasLineageSnapshot {
  readonly revision: number;
  readonly nodes: readonly ExtractedCanvasNodeHint[];
  readonly edges: readonly ExtractedCanvasEdgeHint[];
}

export interface CanvasLineageStoreReader {
  getCanvasRevision(agentId: string, projectId?: string): Promise<number>;
  getCanvasState(
    agentId: string,
    projectId?: string,
  ): Promise<{ readonly state: Record<string, unknown>; readonly revision: number }>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSegment(raw: string): string | null {
  const clean = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "");
  if (!clean || clean === "." || clean === "..") return null;
  return clean;
}

function extractCanvasHints(state: Record<string, unknown> | null): {
  readonly nodes: readonly ExtractedCanvasNodeHint[];
  readonly edges: readonly ExtractedCanvasEdgeHint[];
} {
  if (!state) return { nodes: [], edges: [] };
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

  const nodes: ExtractedCanvasNodeHint[] = [];
  for (const rawNode of rawNodes) {
    if (!isPlainObject(rawNode) || typeof rawNode.id !== "string") continue;
    const data = isPlainObject(rawNode.data) ? rawNode.data : rawNode;
    const explicitAssetId =
      typeof data.assetId === "string"
        ? data.assetId
        : typeof data.libraryAssetId === "string"
          ? data.libraryAssetId
          : undefined;
    const rawCandidates = [
      typeof data.path === "string" ? basename(data.path) : "",
      typeof data.filePath === "string" ? basename(data.filePath) : "",
      typeof data.src === "string" ? basename(data.src.split("?")[0] ?? "") : "",
      typeof data.title === "string" ? data.title : "",
      typeof data.label === "string" ? data.label : "",
      typeof data.name === "string" ? data.name : "",
    ];
    const seen = new Set<string>();
    const nameCandidates: string[] = [];
    for (const rawName of rawCandidates) {
      const key = rawName.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        nameCandidates.push(key);
      }
    }
    if (explicitAssetId || nameCandidates.length > 0) {
      nodes.push({
        nodeId: rawNode.id,
        ...(explicitAssetId ? { explicitAssetId } : {}),
        nameCandidates,
      });
    }
  }

  const edges: ExtractedCanvasEdgeHint[] = [];
  for (const rawEdge of rawEdges) {
    if (!isPlainObject(rawEdge)) continue;
    const srcNodeId =
      typeof rawEdge.source === "string"
        ? rawEdge.source
        : typeof rawEdge.from === "string"
          ? rawEdge.from
          : typeof rawEdge.sourceId === "string"
            ? rawEdge.sourceId
            : undefined;
    const dstNodeId =
      typeof rawEdge.target === "string"
        ? rawEdge.target
        : typeof rawEdge.to === "string"
          ? rawEdge.to
          : typeof rawEdge.targetId === "string"
            ? rawEdge.targetId
            : undefined;
    if (!srcNodeId || !dstNodeId || srcNodeId === dstNodeId) continue;
    const label =
      typeof rawEdge.label === "string" && rawEdge.label.trim()
        ? rawEdge.label.trim()
        : isPlainObject(rawEdge.data) &&
            typeof rawEdge.data.label === "string" &&
            rawEdge.data.label.trim()
          ? rawEdge.data.label.trim()
          : undefined;
    edges.push({ srcNodeId, dstNodeId, ...(label ? { label } : {}) });
  }

  return { nodes, edges };
}

/**
 * Revision-keyed incremental cache for canvas lineage extraction.
 * Unchanged canvas snapshots are never re-read or re-parsed from disk.
 */
export class PersonalAssetLineageCache {
  readonly #cache = new Map<string, CachedCanvasLineageSnapshot>();

  async collectCanvasLineage(input: {
    readonly workspacesRoot: string;
    readonly spaceKey: string;
    readonly activeAssets: readonly LoomPersonalAsset[];
    readonly canvasStore: CanvasLineageStoreReader;
    readonly defaultEdgeLabel?: string | undefined;
  }): Promise<LibraryGraphCanvasLineage[]> {
    const assetIdSet = new Set(input.activeAssets.map((a) => a.id));
    const assetByFilename = new Map<string, string>();
    for (const asset of input.activeAssets) {
      const latestName = asset.versions.at(-1)?.filename?.trim().toLowerCase();
      if (latestName && !assetByFilename.has(latestName)) {
        assetByFilename.set(latestName, asset.id);
      }
      const displayName = asset.name.trim().toLowerCase();
      if (displayName && !assetByFilename.has(displayName)) {
        assetByFilename.set(displayName, asset.id);
      }
    }

    const spaceDir = join(input.workspacesRoot, input.spaceKey);
    const entries = await readdir(spaceDir, { withFileTypes: true }).catch(() => []);
    const projectJobs: Array<{
      readonly agentKey: string;
      readonly compositeKey: string;
      readonly projId: string;
      readonly projTitle: string;
      readonly cacheKey: string;
    }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const agentKey = sanitizeSegment(entry.name);
      if (!agentKey) continue;
      const compositeKey = `${input.spaceKey}::${agentKey}`;
      const summaries = listProjectSummaries(join(spaceDir, agentKey));
      for (const proj of summaries) {
        projectJobs.push({
          agentKey,
          compositeKey,
          projId: proj.id,
          projTitle: proj.title || proj.id,
          cacheKey: `${compositeKey}::${proj.id}`,
        });
      }
    }

    const liveKeys = new Set(projectJobs.map((j) => j.cacheKey));
    const spacePrefix = `${input.spaceKey}::`;
    for (const key of this.#cache.keys()) {
      if (key.startsWith(spacePrefix) && !liveKeys.has(key)) {
        this.#cache.delete(key);
      }
    }

    const resolvedSnapshots = await Promise.all(
      projectJobs.map(async (job) => {
        const cached = this.#cache.get(job.cacheKey);
        const revision = await input.canvasStore
          .getCanvasRevision(job.compositeKey, job.projId)
          .catch(() => -1);
        if (cached && revision >= 0 && cached.revision === revision) {
          return { job, hints: cached };
        }
        const snap = await input.canvasStore
          .getCanvasState(job.compositeKey, job.projId)
          .catch(() => null);
        if (!snap) return { job, hints: null };
        const extracted = extractCanvasHints(isPlainObject(snap.state) ? snap.state : null);
        const nextCached: CachedCanvasLineageSnapshot = {
          revision: snap.revision,
          nodes: extracted.nodes,
          edges: extracted.edges,
        };
        this.#cache.set(job.cacheKey, nextCached);
        return { job, hints: nextCached };
      }),
    );

    const defaultEdgeLabel = input.defaultEdgeLabel ?? "画布关联";
    const canvases: LibraryGraphCanvasLineage[] = [];
    for (const { job, hints } of resolvedSnapshots) {
      if (!hints) continue;
      const nodeToAssetId = new Map<string, string>();
      const fileIds = new Set<string>();
      for (const node of hints.nodes) {
        let matchedId: string | undefined;
        if (node.explicitAssetId && assetIdSet.has(node.explicitAssetId)) {
          matchedId = node.explicitAssetId;
        } else {
          for (const key of node.nameCandidates) {
            const candidate = assetByFilename.get(key);
            if (candidate) {
              matchedId = candidate;
              break;
            }
          }
        }
        if (matchedId) {
          nodeToAssetId.set(node.nodeId, matchedId);
          fileIds.add(matchedId);
        }
      }

      const edges: Array<{ fromFileId: string; toFileId: string; label: string }> = [];
      for (const edge of hints.edges) {
        const src = nodeToAssetId.get(edge.srcNodeId);
        const dst = nodeToAssetId.get(edge.dstNodeId);
        if (!src || !dst || src === dst) continue;
        edges.push({ fromFileId: src, toFileId: dst, label: edge.label ?? defaultEdgeLabel });
      }

      if (fileIds.size >= 2 || edges.length > 0) {
        canvases.push({
          projectId: `${job.agentKey}:${job.projId}`,
          projectName: job.projTitle,
          fileIds: [...fileIds],
          edges,
        });
      }
    }

    return canvases;
  }
}
