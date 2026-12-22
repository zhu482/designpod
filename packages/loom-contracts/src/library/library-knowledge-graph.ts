import type { LoomPersonalAsset } from "../ipc.js";
import type { LibraryAssetCategory } from "./library-asset-cards.js";
import { classifyLibraryAsset } from "./library-asset-cards.js";
import type { LoomAgentProfileLike, LoomLibraryFolderLike, LoomStoredFileRow } from "./types.js";

export type KnowledgeNodeKind = "asset" | "concept" | "agent" | "folder" | "workflow";

export type KnowledgeEdgeKind = "owner" | "folder" | "concept" | "lineage" | "cooccur" | "manual";

export interface ManualGraphLink {
  id: string;
  source: string;
  target: string;
  label: string;
  createdAt: number;
}

export interface LibraryGraphWorkflowLineage {
  workflowId: string;
  workflowTitle: string;
  /** StoredFileRow IDs (attachment IDs) produced by this workflow. */
  fileIds: string[];
  /** Verified directed derivation edges from upstream output -> downstream output. */
  derivations: Array<{ fromFileId: string; toFileId: string; label: string }>;
}

export interface LibraryGraphCanvasLineage {
  projectId: string;
  projectName: string;
  fileIds: string[];
  edges: Array<{ fromFileId: string; toFileId: string; label: string }>;
}

export interface LibraryGraphLineageData {
  workflows: readonly LibraryGraphWorkflowLineage[];
  canvases: readonly LibraryGraphCanvasLineage[];
}

export interface LoomKnowledgeGraphNode<
  TFile extends LoomStoredFileRow = LoomStoredFileRow,
  TAgent extends LoomAgentProfileLike = LoomAgentProfileLike,
  TFolder extends LoomLibraryFolderLike = LoomLibraryFolderLike,
> {
  id: string;
  kind: KnowledgeNodeKind;
  label: string;
  subtitle: string;
  category?: LibraryAssetCategory | undefined;
  ext?: string | undefined;
  file?: TFile | undefined;
  personal?: LoomPersonalAsset | undefined;
  agent?: TAgent | undefined;
  folder?: TFolder | undefined;
  workflowId?: string | undefined;
  summary?: string | undefined;
  tags: string[];
  analyzed?: boolean | undefined;
  favorite?: boolean | undefined;
  degree: number;
  clusterId: string;
  clusterIndex: number;
  x: number;
  y: number;
  radius: number;
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: KnowledgeEdgeKind;
  label: string;
  strength: number;
  manualId?: string | undefined;
}

export interface LoomKnowledgeGraphModel<
  TFile extends LoomStoredFileRow = LoomStoredFileRow,
  TAgent extends LoomAgentProfileLike = LoomAgentProfileLike,
  TFolder extends LoomLibraryFolderLike = LoomLibraryFolderLike,
> {
  nodes: LoomKnowledgeGraphNode<TFile, TAgent, TFolder>[];
  edges: KnowledgeGraphEdge[];
  nodeById: Map<string, LoomKnowledgeGraphNode<TFile, TAgent, TFolder>>;
  neighborsById: Map<string, Set<string>>;
  stats: {
    assetCount: number;
    analyzedCount: number;
    unanalyzedCount: number;
    conceptCount: number;
    lineageCount: number;
    hubCount: number;
    edgeCount: number;
    manualCount: number;
  };
}

export interface LoomBuildLibraryGraphInput<
  TFile extends LoomStoredFileRow = LoomStoredFileRow,
  TAgent extends LoomAgentProfileLike = LoomAgentProfileLike,
  TFolder extends LoomLibraryFolderLike = LoomLibraryFolderLike,
> {
  files: readonly TFile[];
  personalByRowId: ReadonlyMap<string, LoomPersonalAsset>;
  agents: readonly TAgent[];
  folders: readonly TFolder[];
  folderOfFile: (file: TFile) => TFolder | undefined;
  lineage?: LibraryGraphLineageData | undefined;
  manualLinks: readonly ManualGraphLink[];
  showConcepts: boolean;
  showLineage: boolean;
  showAgents: boolean;
  showFolders: boolean;
  isZh: boolean;
}

/** Generic filler words that should never become standalone concept hubs. */
const GENERIC_ENTITY_STOPWORDS = new Set([
  "图片",
  "图像",
  "文档",
  "文件",
  "表格",
  "素材",
  "资料",
  "数据",
  "内容",
  "视觉",
  "设计",
  "image",
  "file",
  "document",
  "asset",
  "data",
  "photo",
  "picture",
]);

function normalizeEntityTag(raw: string): string | null {
  const clean = raw.replace(/^#+/, "").trim();
  if (!clean || clean.length < 2 || clean.length > 12) return null;
  if (GENERIC_ENTITY_STOPWORDS.has(clean.toLowerCase())) return null;
  return clean;
}

function fileExtension(name: string, mimeType: string): string {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    const ext = name.slice(dot + 1).toUpperCase();
    if (ext.length <= 5) return ext;
  }
  const slash = mimeType.indexOf("/");
  if (slash > 0) {
    return mimeType
      .slice(slash + 1)
      .replace(/^x-/, "")
      .slice(0, 5)
      .toUpperCase();
  }
  return "FILE";
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function assetNodeId(fileId: string): string {
  return `asset:${fileId}`;
}

export function agentNodeId(agentId: string): string {
  return `agent:${agentId}`;
}

export function folderNodeId(folderId: string): string {
  return `folder:${folderId}`;
}

export function conceptNodeId(key: string): string {
  return `concept:${key}`;
}

export function workflowNodeId(workflowId: string): string {
  return `workflow:${workflowId}`;
}

export function isAssetAnalyzed(personal: LoomPersonalAsset | undefined): boolean {
  if (!personal) return false;
  return Boolean(
    (personal.aiTags && personal.aiTags.length > 0) ||
      (personal.tags && personal.tags.length > 0) ||
      personal.description?.trim(),
  );
}

/**
 * Builds the global Library Knowledge Graph from ONLY two trustworthy sources:
 * 1. Verified factual lineage (workflow runs/derivations, canvas wires, same conversation, folders, agents).
 * 2. Real AI-extracted content entities & user tags (zero hardcoded buckets, zero filename guessing).
 */
export function buildLibraryKnowledgeGraph<
  TFile extends LoomStoredFileRow = LoomStoredFileRow,
  TAgent extends LoomAgentProfileLike = LoomAgentProfileLike,
  TFolder extends LoomLibraryFolderLike = LoomLibraryFolderLike,
>(
  input: LoomBuildLibraryGraphInput<TFile, TAgent, TFolder>,
): LoomKnowledgeGraphModel<TFile, TAgent, TFolder> {
  const {
    files,
    personalByRowId,
    agents,
    folderOfFile,
    lineage,
    manualLinks,
    showConcepts,
    showLineage,
    showAgents,
    showFolders,
    isZh,
  } = input;

  type GraphNode = LoomKnowledgeGraphNode<TFile, TAgent, TFolder>;
  const agentById = new Map(agents.map((a) => [a.id, a]));
  const nodes: GraphNode[] = [];
  const edges: KnowledgeGraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const fileIdSet = new Set(files.map((f) => f.id));

  const pushEdge = (
    source: string,
    target: string,
    kind: KnowledgeEdgeKind,
    label: string,
    strength: number,
    manualId?: string,
  ) => {
    if (source === target) return;
    const key =
      kind === "manual"
        ? `m:${manualId ?? `${source}->${target}`}`
        : kind === "lineage"
          ? `l:${source}->${target}:${label}`
          : `${kind}:${[source, target].sort().join("<>")}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      id: `edge-${edges.length + 1}-${key}`,
      source,
      target,
      kind,
      label,
      strength,
      ...(manualId !== undefined ? { manualId } : {}),
    });
  };

  const entityMap = new Map<string, { label: string; edgeLabel: string; assetIds: Set<string> }>();
  const addEntity = (rawLabel: string, edgeLabel: string, aid: string) => {
    const clean = normalizeEntityTag(rawLabel);
    if (!clean) return;
    const key = clean.toLowerCase();
    let entry = entityMap.get(key);
    if (!entry) {
      entry = { label: clean, edgeLabel, assetIds: new Set() };
      entityMap.set(key, entry);
    }
    entry.assetIds.add(aid);
  };

  const usedAgents = new Map<string, { agent: TAgent; count: number }>();
  const usedFolders = new Map<string, { folder: TFolder; count: number }>();
  const assetEntityTags = new Map<string, Set<string>>();
  const convGroups = new Map<string, { title: string; assetIds: string[] }>();

  let analyzedCount = 0;

  // 1. Asset nodes + real metadata.
  for (const file of files) {
    const personal = personalByRowId.get(file.id);
    const id = assetNodeId(file.id);
    const category = classifyLibraryAsset(file);
    const ext = fileExtension(file.name, file.mimeType);
    const analyzed = isAssetAnalyzed(personal);
    if (analyzed) analyzedCount += 1;

    const rawTags = [...(personal?.tags ?? []), ...(personal?.aiTags ?? [])];
    const cleanTags = [
      ...new Set(rawTags.map(normalizeEntityTag).filter((x): x is string => Boolean(x))),
    ];
    const promptExtra = personal?.prompt as { text?: string; zh?: string; en?: string } | undefined;
    const summary = (
      personal?.description ||
      promptExtra?.zh ||
      promptExtra?.en ||
      promptExtra?.text ||
      personal?.ocrText ||
      ""
    ).trim();

    const agent = file.agentId ? agentById.get(file.agentId) : undefined;
    const folder = folderOfFile(file);

    let clusterId = "general";
    if (folder) clusterId = folderNodeId(folder.id);
    else if (agent) clusterId = agentNodeId(agent.id);

    const rawLabel = personal?.name?.trim() || file.name;
    const isGenericGeneratedName =
      /^(generated[-_]?image|visual-[a-z0-9-]+|image[-_]?\d*)(\.[a-z0-9]+)?$/i.test(rawLabel);
    const displayLabel =
      isGenericGeneratedName && cleanTags.length >= 2
        ? `${cleanTags[0]}·${cleanTags[1]}`
        : isGenericGeneratedName && cleanTags.length === 1
          ? cleanTags[0]!
          : rawLabel;

    nodes.push({
      id,
      kind: "asset",
      label: displayLabel,
      subtitle: `${ext}${agent ? ` · ${agent.name}` : ""}`,
      category,
      ext,
      file,
      personal,
      summary: summary || undefined,
      tags: cleanTags,
      analyzed,
      favorite: personal?.favorite,
      degree: 0,
      clusterId,
      clusterIndex: 0,
      x: 0,
      y: 0,
      radius: category === "images" ? 34 : 28,
    });

    if (showAgents && agent) {
      const aid = agentNodeId(agent.id);
      const entry = usedAgents.get(aid) ?? { agent, count: 0 };
      entry.count += 1;
      usedAgents.set(aid, entry);
      pushEdge(id, aid, "owner", isZh ? "归属智能体" : "From agent", 0.45);
    }

    if (showFolders && folder) {
      const fid = folderNodeId(folder.id);
      const entry = usedFolders.get(fid) ?? { folder, count: 0 };
      entry.count += 1;
      usedFolders.set(fid, entry);
      pushEdge(id, fid, "folder", isZh ? "所在文件夹" : "In folder", 0.72);
    }

    if (showConcepts) {
      const tagSet = new Set<string>();
      const subjectEntity = personal?.taxonomy?.subjectEntity?.trim();
      if (subjectEntity) {
        const normSubj = normalizeEntityTag(subjectEntity);
        if (normSubj) {
          addEntity(normSubj, isZh ? "核心主体" : "Subject", id);
          tagSet.add(normSubj);
        }
      }
      for (const tag of personal?.tags ?? []) {
        const norm = normalizeEntityTag(tag);
        if (norm) {
          addEntity(norm, isZh ? "用户标签" : "Tag", id);
          tagSet.add(norm);
        }
      }
      for (const aiTag of personal?.aiTags ?? []) {
        const norm = normalizeEntityTag(aiTag);
        if (norm) {
          addEntity(norm, isZh ? "AI 实体" : "AI Entity", id);
          tagSet.add(norm);
        }
      }
      if (personal?.style?.trim()) {
        const normStyle = normalizeEntityTag(personal.style);
        if (normStyle) {
          addEntity(normStyle, isZh ? "风格" : "Style", id);
          // Style forms a concept hub node, but stays out of cross-asset `cooccur` hairballs.
        }
      }
      assetEntityTags.set(id, tagSet);
    }

    if (file.conversation?.id) {
      const g = convGroups.get(file.conversation.id) ?? {
        title: file.conversation.title || (isZh ? "同场对话" : "Same chat"),
        assetIds: [],
      };
      g.assetIds.push(id);
      convGroups.set(file.conversation.id, g);
    }
  }

  // 2. Agent & Folder Hubs.
  for (const [aid, { agent, count }] of usedAgents.entries()) {
    nodes.push({
      id: aid,
      kind: "agent",
      label: agent.name,
      subtitle: isZh ? `智能体 · ${count} 项资料` : `Bot · ${count} items`,
      agent,
      tags: [],
      degree: count,
      clusterId: aid,
      clusterIndex: 0,
      x: 0,
      y: 0,
      radius: clamp(28 + Math.sqrt(count) * 3.2, 30, 44),
    });
  }

  for (const [fid, { folder, count }] of usedFolders.entries()) {
    nodes.push({
      id: fid,
      kind: "folder",
      label: folder.name,
      subtitle: isZh ? `文件夹 · ${count} 项` : `Folder · ${count} items`,
      folder,
      tags: [],
      degree: count,
      clusterId: fid,
      clusterIndex: 0,
      x: 0,
      y: 0,
      radius: clamp(26 + Math.sqrt(count) * 3, 28, 40),
    });
  }

  // 3. Verified Factual Lineage: Workflows + Canvas wires + Same conversation.
  let lineageCount = 0;
  if (showLineage) {
    for (const wf of lineage?.workflows ?? []) {
      const matchingIds = [...new Set(wf.fileIds.filter((fid) => fileIdSet.has(fid)))];
      if (matchingIds.length === 0) continue;
      const wid = workflowNodeId(wf.workflowId);
      nodes.push({
        id: wid,
        kind: "workflow",
        label: wf.workflowTitle,
        subtitle: isZh
          ? `工作流 · 产出 ${matchingIds.length} 项`
          : `Workflow · ${matchingIds.length} outputs`,
        workflowId: wf.workflowId,
        tags: [],
        degree: matchingIds.length,
        clusterId: wid,
        clusterIndex: 0,
        x: 0,
        y: 0,
        radius: clamp(28 + Math.sqrt(matchingIds.length) * 3.5, 30, 42),
      });
      for (const fid of matchingIds) {
        pushEdge(wid, assetNodeId(fid), "lineage", isZh ? "工作流产出" : "Workflow output", 0.9);
        lineageCount += 1;
      }
      for (const deriv of wf.derivations) {
        if (fileIdSet.has(deriv.fromFileId) && fileIdSet.has(deriv.toFileId)) {
          pushEdge(
            assetNodeId(deriv.fromFileId),
            assetNodeId(deriv.toFileId),
            "lineage",
            deriv.label,
            1.05,
          );
          lineageCount += 1;
        }
      }
    }

    for (const canvas of lineage?.canvases ?? []) {
      for (const edge of canvas.edges) {
        if (fileIdSet.has(edge.fromFileId) && fileIdSet.has(edge.toFileId)) {
          pushEdge(
            assetNodeId(edge.fromFileId),
            assetNodeId(edge.toFileId),
            "lineage",
            edge.label,
            0.95,
          );
          lineageCount += 1;
        }
      }
    }

    for (const [, group] of convGroups.entries()) {
      if (group.assetIds.length < 2) continue;
      const capped = group.assetIds.slice(0, 8);
      for (let i = 0; i < capped.length - 1; i++) {
        pushEdge(capped[i]!, capped[i + 1]!, "cooccur", isZh ? "同对话产出" : "Same chat", 0.65);
        lineageCount += 1;
      }
    }
  }

  // 4. Real AI & User Entity Hubs.
  const multiEntities = [...entityMap.entries()]
    .filter(([, meta]) => meta.assetIds.size >= 2)
    .sort((a, b) => b[1].assetIds.size - a[1].assetIds.size);

  const keptEntities =
    multiEntities.length >= 3
      ? multiEntities.slice(0, 20)
      : [
          ...multiEntities,
          ...[...entityMap.entries()]
            .filter(([, meta]) => meta.assetIds.size === 1)
            .slice(0, Math.max(0, 8 - multiEntities.length)),
        ];

  for (const [key, meta] of keptEntities) {
    const cid = conceptNodeId(key);
    nodes.push({
      id: cid,
      kind: "concept",
      label: meta.label,
      subtitle: isZh
        ? `实体 · 关联 ${meta.assetIds.size} 项`
        : `Entity · ${meta.assetIds.size} items`,
      tags: [],
      degree: meta.assetIds.size,
      clusterId: cid,
      clusterIndex: 0,
      x: 0,
      y: 0,
      radius: clamp(22 + Math.sqrt(meta.assetIds.size) * 3.5, 24, 38),
    });
    for (const aid of meta.assetIds) {
      pushEdge(aid, cid, "concept", meta.edgeLabel, 0.85);
    }
  }

  // 5. Direct cross-asset semantic edge ONLY when two assets share >= 2 SPECIFIC entity tags.
  // Excludes generic visual buckets and ubiquitous tags (>40% DF on >=10 assets) to prevent hairballs.
  if (showConcepts) {
    const GENERIC_COOCCUR_BLOCKLIST = new Set([
      "极简",
      "极简主义",
      "极简克制",
      "商业",
      "现代",
      "科技",
      "高级",
      "简约",
      "深色",
      "暗黑",
      "浅色",
      "明亮",
      "红色",
      "蓝色",
      "绿色",
      "黄色",
      "白色",
      "黑色",
      "minimal",
      "minimalist",
      "modern",
      "clean",
      "dark",
      "light",
      "commercial",
      "tech",
    ]);
    const assetList = nodes.filter((n) => n.kind === "asset");
    const dfCap =
      assetList.length >= 10
        ? Math.max(4, Math.floor(assetList.length * 0.4))
        : Number.POSITIVE_INFINITY;
    const postings = new Map<string, string[]>();
    for (const a of assetList) {
      const tagsA = assetEntityTags.get(a.id);
      if (!tagsA) continue;
      for (const t of tagsA) {
        if (GENERIC_COOCCUR_BLOCKLIST.has(t.toLowerCase())) continue;
        const list = postings.get(t);
        if (list) list.push(a.id);
        else postings.set(t, [a.id]);
      }
    }
    const pairShared = new Map<string, string[]>();
    for (const [tag, ids] of postings.entries()) {
      if (ids.length < 2 || ids.length > dfCap) continue;
      for (let i = 0; i < ids.length; i += 1) {
        const left = ids[i]!;
        for (let j = i + 1; j < ids.length; j += 1) {
          const right = ids[j]!;
          const pairKey = left < right ? `${left}<>${right}` : `${right}<>${left}`;
          const arr = pairShared.get(pairKey);
          if (arr) arr.push(tag);
          else pairShared.set(pairKey, [tag]);
        }
      }
    }
    const rankedPairs = [...pairShared.entries()]
      .filter(([, shared]) => shared.length >= 2)
      .sort((a, b) => b[1].length - a[1].length);
    const linkBudget = new Map<string, number>();
    for (const [pairKey, shared] of rankedPairs) {
      const [aId, bId] = pairKey.split("<>") as [string, string];
      if ((linkBudget.get(aId) ?? 0) >= 2 || (linkBudget.get(bId) ?? 0) >= 2) continue;
      pushEdge(
        aId,
        bId,
        "cooccur",
        isZh
          ? `共现：${shared.slice(0, 2).join("·")}`
          : `Shared: ${shared.slice(0, 2).join(" · ")}`,
        0.7,
      );
      linkBudget.set(aId, (linkBudget.get(aId) ?? 0) + 1);
      linkBudget.set(bId, (linkBudget.get(bId) ?? 0) + 1);
    }
  }

  // 6. Persisted user manual links.
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  let manualCount = 0;
  for (const link of manualLinks) {
    if (nodeById.has(link.source) && nodeById.has(link.target)) {
      pushEdge(
        link.source,
        link.target,
        "manual",
        link.label || (isZh ? "手动关联" : "Linked"),
        0.95,
        link.id,
      );
      manualCount += 1;
    }
  }

  // 7. Compute degrees, neighborhoods, and cluster indices.
  const neighborsById = new Map<string, Set<string>>();
  for (const n of nodes) neighborsById.set(n.id, new Set());
  for (const e of edges) {
    neighborsById.get(e.source)?.add(e.target);
    neighborsById.get(e.target)?.add(e.source);
  }
  const clusterIds = [...new Set(nodes.map((n) => n.clusterId))];
  const clusterIndexMap = new Map(clusterIds.map((cid, idx) => [cid, idx]));
  for (const n of nodes) {
    n.degree = neighborsById.get(n.id)?.size ?? 0;
    n.clusterIndex = clusterIndexMap.get(n.clusterId) ?? 0;
  }

  // 8. Deterministic cluster-seeded force layout.
  runDeterministicLayout(nodes, edges, nodeById);

  const assetCount = files.length;
  return {
    nodes,
    edges,
    nodeById,
    neighborsById,
    stats: {
      assetCount,
      analyzedCount,
      unanalyzedCount: Math.max(0, assetCount - analyzedCount),
      conceptCount: keptEntities.length,
      lineageCount,
      hubCount: usedAgents.size + usedFolders.size,
      edgeCount: edges.length,
      manualCount,
    },
  };
}

function runDeterministicLayout<
  TFile extends LoomStoredFileRow,
  TAgent extends LoomAgentProfileLike,
  TFolder extends LoomLibraryFolderLike,
>(
  nodes: LoomKnowledgeGraphNode<TFile, TAgent, TFolder>[],
  edges: KnowledgeGraphEdge[],
  nodeById: Map<string, LoomKnowledgeGraphNode<TFile, TAgent, TFolder>>,
): void {
  if (nodes.length === 0) return;
  type GraphNode = LoomKnowledgeGraphNode<TFile, TAgent, TFolder>;

  const hubs = nodes
    .filter((n) => n.kind !== "asset")
    .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
  const assets = nodes.filter((n) => n.kind === "asset");

  const ringRadius = Math.max(195, Math.sqrt(nodes.length) * 58);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  hubs.forEach((hub, idx) => {
    const angle = (idx / Math.max(1, hubs.length)) * Math.PI * 2 - Math.PI / 2;
    const dist =
      hubs.length === 1
        ? 0
        : ringRadius * (hub.kind === "workflow" ? 0.56 : hub.kind === "concept" ? 0.72 : 0.94);
    hub.x = Math.cos(angle) * dist * 1.18;
    hub.y = Math.sin(angle) * dist * 0.86;
  });

  const hubNeighbors = new Map<string, GraphNode[]>();
  for (const e of edges) {
    const a = nodeById.get(e.source);
    const b = nodeById.get(e.target);
    if (!a || !b) continue;
    if (a.kind === "asset" && b.kind !== "asset") {
      const list = hubNeighbors.get(a.id) ?? [];
      list.push(b);
      hubNeighbors.set(a.id, list);
    } else if (b.kind === "asset" && a.kind !== "asset") {
      const list = hubNeighbors.get(b.id) ?? [];
      list.push(a);
      hubNeighbors.set(b.id, list);
    }
  }

  assets.forEach((asset, idx) => {
    const parents = hubNeighbors.get(asset.id);
    const jitterAngle = hashSeed(asset.id) * Math.PI * 2 + idx * goldenAngle;
    if (parents && parents.length > 0) {
      const cx = parents.reduce((sum, p) => sum + p.x, 0) / parents.length;
      const cy = parents.reduce((sum, p) => sum + p.y, 0) / parents.length;
      const orbit = 108 + (idx % 3) * 34;
      asset.x = cx + Math.cos(jitterAngle) * orbit;
      asset.y = cy + Math.sin(jitterAngle) * orbit;
    } else {
      const r = ringRadius * 1.15 + Math.sqrt(idx + 1) * 40;
      asset.x = Math.cos(jitterAngle) * r * 1.18;
      asset.y = Math.sin(jitterAngle) * r * 0.84;
    }
  });

  const vx = new Float64Array(nodes.length);
  const vy = new Float64Array(nodes.length);
  const indexById = new Map(nodes.map((n, idx) => [n.id, idx]));
  const useSpatialGrid = nodes.length > 240;
  const iterations =
    nodes.length > 800 ? 26 : nodes.length > 240 ? 42 : nodes.length > 140 ? 85 : 130;
  const CELL_SIZE = 180;

  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / (iterations + 15);

    if (useSpatialGrid) {
      // O(N) spatial hash grid repulsion prevents O(N^2) freezes on 500..2000+ node libraries.
      const grid = new Map<string, number[]>();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!;
        const gx = Math.floor(n.x / CELL_SIZE);
        const gy = Math.floor(n.y / CELL_SIZE);
        const key = `${gx},${gy}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(i);
        else grid.set(key, [i]);
      }
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        const gx = Math.floor(a.x / CELL_SIZE);
        const gy = Math.floor(a.y / CELL_SIZE);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = grid.get(`${gx + ox},${gy + oy}`);
            if (!bucket) continue;
            for (const j of bucket) {
              if (j <= i) continue;
              const b = nodes[j]!;
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              let distSq = dx * dx + dy * dy;
              if (distSq > CELL_SIZE * CELL_SIZE) continue;
              if (distSq < 1) {
                dx = (hashSeed(a.id + b.id) - 0.5) * 4 || 1;
                dy = (hashSeed(b.id + a.id) - 0.5) * 4 || 1;
                distSq = dx * dx + dy * dy;
              }
              const dist = Math.sqrt(distSq);
              const minGap = a.radius + b.radius + 54;
              let force = 12500 / (distSq + 450);
              if (dist < minGap) {
                force += (minGap - dist) * 0.42;
              }
              const fx = (dx / dist) * force;
              const fy = (dy / dist) * force;
              vx[i] = (vx[i] ?? 0) - fx;
              vy[i] = (vy[i] ?? 0) - fy;
              vx[j] = (vx[j] ?? 0) + fx;
              vy[j] = (vy[j] ?? 0) + fy;
            }
          }
        }
      }
    } else {
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]!;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = (hashSeed(a.id + b.id) - 0.5) * 4 || 1;
            dy = (hashSeed(b.id + a.id) - 0.5) * 4 || 1;
            distSq = dx * dx + dy * dy;
          }
          const dist = Math.sqrt(distSq);
          const minGap = a.radius + b.radius + 54;
          const repulse = 12500 / (distSq + 450);
          let force = repulse;
          if (dist < minGap) {
            force += (minGap - dist) * 0.42;
          }
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          vx[i] = (vx[i] ?? 0) - fx;
          vy[i] = (vy[i] ?? 0) - fy;
          vx[j] = (vx[j] ?? 0) + fx;
          vy[j] = (vy[j] ?? 0) + fy;
        }
      }
    }

    for (const edge of edges) {
      const ia = indexById.get(edge.source);
      const ib = indexById.get(edge.target);
      if (ia === undefined || ib === undefined) continue;
      const a = nodes[ia]!;
      const b = nodes[ib]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal =
        edge.kind === "lineage"
          ? 142
          : edge.kind === "cooccur"
            ? 135
            : edge.kind === "manual"
              ? 148
              : edge.kind === "concept"
                ? 152
                : 180;
      const pull = (dist - ideal) * 0.036 * edge.strength;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      vx[ia] = (vx[ia] ?? 0) + fx;
      vy[ia] = (vy[ia] ?? 0) + fy;
      vx[ib] = (vx[ib] ?? 0) - fx;
      vy[ib] = (vy[ib] ?? 0) - fy;
    }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      const grav = n.kind === "asset" ? 0.0085 : 0.014;
      let nextVx = ((vx[i] ?? 0) - n.x * grav * 0.78) * 0.82;
      let nextVy = ((vy[i] ?? 0) - n.y * grav * 1.15) * 0.82;

      const maxStep = 24 * cooling + 2;
      const speed = Math.sqrt(nextVx * nextVx + nextVy * nextVy);
      if (speed > maxStep) {
        nextVx = (nextVx / speed) * maxStep;
        nextVy = (nextVy / speed) * maxStep;
      }
      vx[i] = nextVx;
      vy[i] = nextVy;
      n.x += nextVx;
      n.y += nextVy;
    }
  }

  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.5;
        const minGap = a.radius + b.radius + 42;
        if (dist < minGap) {
          const push = (minGap - dist) * 0.52;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
  }
}

export function collectNeighborhood(
  startIds: ReadonlySet<string>,
  neighborsById: ReadonlyMap<string, Set<string>>,
  depth: 1 | 2,
): Set<string> {
  const visited = new Set<string>(startIds);
  let frontier = new Set<string>(startIds);
  for (let hop = 0; hop < depth; hop++) {
    const next = new Set<string>();
    for (const id of frontier) {
      const adj = neighborsById.get(id);
      if (!adj) continue;
      for (const nb of adj) {
        if (!visited.has(nb)) {
          visited.add(nb);
          next.add(nb);
        }
      }
    }
    frontier = next;
    if (frontier.size === 0) break;
  }
  return visited;
}
