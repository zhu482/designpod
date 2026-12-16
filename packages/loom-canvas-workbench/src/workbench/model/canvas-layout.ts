import type { CanvasArtifactGroup } from "@designpod/canvas-contracts/canvas-layout";
import {
  ALL_CANVAS_MODALITIES,
  CANVAS_GAP_X,
  CANVAS_GAP_Y,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  DESIGN_SYSTEM_SHELF_BOTTOM_Y,
  DESIGN_SYSTEM_SHELF_GAP_X,
  DESIGN_SYSTEM_SHELF_GAP_Y,
  FLOW_BAND_GAP_Y,
  FLOW_STANDALONE_GAP_X,
  FLOW_STANDALONE_GAP_Y,
  FLOW_STANDALONE_MAX_PER_ROW,
  layoutDesignSystemShelfNodes,
  MODALITY_LANE_GAP_X,
  MODALITY_LANE_WIDTHS,
  MOODBOARD_COL_GAP,
  MOODBOARD_COLS,
  MOODBOARD_LABEL_CLEARANCE,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
  MOODBOARD_ROW_GAP,
  packWidescreenBlocks,
  TALL_MONOLITH_HEIGHT,
  WIDESCREEN_BLOCK_GAP_X,
} from "@designpod/canvas-contracts/canvas-layout";
import type { Edge, Node } from "@xyflow/react";
import type { BasicCanvasNodeData } from "../BasicCanvasNode";
import { computeFlowTopologyPositions, layoutNodeSize, layoutUnits } from "../canvas-flow-layout";
import type { ImageAssetData } from "../ImageAssetNode";
import type { CanvasLayoutPosition, InstanceKind, WorkbenchCardData } from "./canvas-domain";

const MODALITY_ORDER: readonly CanvasArtifactGroup[] = ALL_CANVAS_MODALITIES;

const WORKFLOW_LANE_GAP = FLOW_BAND_GAP_Y;
const CROSS_WORKFLOW_TOP_GAP = FLOW_BAND_GAP_Y;

export function tidyNodeSize(node: Node): { w: number; h: number } {
  const size = layoutNodeSize(node);
  return {
    w: size.width,
    h: size.height,
  };
}

function stableCompare(a: Node, b: Node): number {
  return a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);
}

function workbenchKind(node: Node | undefined): InstanceKind | "" {
  if (!node || node.type !== "workbenchCard") return "";
  return (node.data as WorkbenchCardData | undefined)?.instance?.kind || "";
}

function isDesignSystemNode(node: Node): boolean {
  if (node.type !== "basicCanvas") return false;
  const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
  if (basic?.kind !== "design-system") return false;
  if (basic.processRole === "design-spec" || basic.processForCardId) return false;
  return true;
}

function buildLinkedDesignSystemMap(
  unitNodes: readonly Node[],
  edges: readonly Edge[],
): Map<string, string> {
  const dsIds = new Set(unitNodes.filter(isDesignSystemNode).map((node) => node.id));
  const map = new Map<string, string>();
  if (dsIds.size === 0) return map;
  for (const edge of edges) {
    if (dsIds.has(edge.source) && !dsIds.has(edge.target) && !map.has(edge.target)) {
      map.set(edge.target, edge.source);
    } else if (dsIds.has(edge.target) && !dsIds.has(edge.source) && !map.has(edge.source)) {
      map.set(edge.source, edge.target);
    }
  }
  return map;
}

function placeDesignSystemShelfFromPositions(
  designSystemUnits: readonly Node[],
  placedPositions: readonly CanvasLayoutPosition[],
  unitById: ReadonlyMap<string, Node>,
  edges: readonly Edge[],
  options?: { readonly originX?: number; readonly shelfBottomY?: number },
): CanvasLayoutPosition[] {
  if (designSystemUnits.length === 0) return [];
  const placedTargetsById = new Map<
    string,
    { x: number; y: number; width: number; height: number }
  >();
  for (const pos of placedPositions) {
    const node = unitById.get(pos.id);
    if (!node) continue;
    const size = tidyNodeSize(node);
    placedTargetsById.set(pos.id, {
      x: pos.x,
      y: pos.y,
      width: size.w,
      height: size.h,
    });
  }
  const dsBoxes = designSystemUnits.map((node) => {
    const size = tidyNodeSize(node);
    return {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: size.w,
      height: size.h,
    };
  });
  return layoutDesignSystemShelfNodes(dsBoxes, placedTargetsById, edges, {
    originX: options?.originX ?? CREATION_ORIGIN_X,
    shelfBottomY: options?.shelfBottomY ?? DESIGN_SYSTEM_SHELF_BOTTOM_Y,
    gapX: DESIGN_SYSTEM_SHELF_GAP_X,
  });
}

function isMoodboardNode(node: Node): boolean {
  if (node.type === "imageAsset") {
    const image = (node.data as ImageAssetData | undefined)?.image;
    if (image?.chatSyncZone === "moodboard") return true;
    if (image?.chatSyncZone === "creation") return false;
    if (
      image?.sourceInstanceId ||
      image?.parentImageId ||
      image?.parentGroupId ||
      image?.taskId ||
      image?.assetKind ||
      image?.model
    ) {
      return false;
    }
    if (
      node.id.startsWith("insp-") ||
      node.id.startsWith("lib-") ||
      node.id.startsWith("chat-mb-") ||
      node.id.startsWith("img-") ||
      image?.source === "inspiration" ||
      image?.path?.startsWith("assets/inspiration-") ||
      image?.path?.startsWith("assets/library-") ||
      image?.path?.startsWith("chat-sync/moodboard/") ||
      node.position.x < MOODBOARD_RIGHT_EDGE
    ) {
      return true;
    }
    return false;
  }

  if (node.type === "basicCanvas") {
    const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
    if (basic?.chatSyncZone === "moodboard") return true;
    if (basic?.chatSyncZone === "creation") return false;
    const firstVideoModel = basic?.videoResults?.[0]?.model;
    if (
      node.id.startsWith("insp-prompt-") ||
      node.id.startsWith("lib-") ||
      basic?.projectFilePath?.startsWith("chat-sync/moodboard/") ||
      firstVideoModel === "upload" ||
      firstVideoModel === "library" ||
      node.position.x < MOODBOARD_RIGHT_EDGE
    ) {
      return true;
    }
    return false;
  }

  return false;
}

function classifyNodeArtifactGroup(node: Node): CanvasArtifactGroup {
  if (node.type === "workbenchCard") {
    const kind = String(workbenchKind(node));
    if (kind === "visual") return "image";
    if (kind === "video") return "video";
    if (kind === "presentation") return "presentation";
    if (kind === "web") return "page";
    return "text";
  }
  if (
    node.type === "imageAsset" ||
    node.type === "imageGroup" ||
    node.type === "storyboardImageStack"
  ) {
    return "image";
  }
  if (node.type === "video" || node.type === "videoCanvas" || node.type === "clip") {
    return "video";
  }
  if (node.type === "storyboardGallery" || node.type === "storyboardAssetGroup") {
    return "storyboard";
  }
  if (node.type === "basicCanvas") {
    const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
    if (basic?.kind === "image") return "image";
    if (basic?.kind === "video" || basic?.kind === "clip") return "video";
    if (basic?.kind === "page")
      return basic.artifactFormat === "presentation" ? "presentation" : "page";
    if (basic?.kind === "storyboard") return "storyboard";
    if (basic?.kind === "sketch") return "sketch";
    if (basic?.kind === "table") return "table";
    if (basic?.kind === "chart") return "chart";
    if (basic?.kind === "audio") return "audio";
    return "text";
  }
  return "text";
}

/**
 * Tight actual-width right-aligned moodboard columns (48px horizontal & vertical gap,
 * 200px clean channel to Creation Zone) — eliminates wide dead holes between portrait cards.
 */
function layoutMoodboardPack(moodboardNodes: Node[]): CanvasLayoutPosition[] {
  if (!moodboardNodes.length) return [];
  const sorted = [...moodboardNodes].sort(stableCompare);
  const colCount = Math.min(MOODBOARD_COLS, sorted.length);
  const colItems: Node[][] = Array.from({ length: colCount }, () => []);
  const colHeights = new Array<number>(colCount).fill(0);

  // col 0 is rightmost (closest to the 200px channel), filling right-to-left evenly.
  for (const node of sorted) {
    let bestCol = 0;
    for (let c = 1; c < colCount; c += 1) {
      if (colHeights[c]! < colHeights[bestCol]!) bestCol = c;
    }
    colItems[bestCol]!.push(node);
    const size = tidyNodeSize(node);
    colHeights[bestCol] =
      colHeights[bestCol]! + size.h + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE;
  }

  const colWidths = colItems.map((list) =>
    Math.max(80, ...list.map((node) => Math.round(tidyNodeSize(node).w))),
  );
  const positions: CanvasLayoutPosition[] = [];
  let cursorRight = MOODBOARD_RIGHT_EDGE;

  for (let c = 0; c < colCount; c += 1) {
    const colWidth = colWidths[c]!;
    const colLeft = Math.round(cursorRight - colWidth);
    let y = MOODBOARD_ORIGIN_Y;
    for (const node of colItems[c]!) {
      const size = tidyNodeSize(node);
      positions.push({ id: node.id, x: colLeft + Math.max(0, colWidth - Math.round(size.w)), y });
      y += Math.round(size.h + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE);
    }
    cursorRight = colLeft - MOODBOARD_COL_GAP;
  }

  return positions;
}

function layoutModalityBlocks(
  aiNodes: Node[],
  startY: number,
  compareOverride?: (a: Node, b: Node) => number,
): { positions: CanvasLayoutPosition[]; maxBottom: number } {
  if (!aiNodes.length) return { positions: [], maxBottom: startY };

  const buckets = new Map<CanvasArtifactGroup, Node[]>(MODALITY_ORDER.map((group) => [group, []]));
  for (const node of aiNodes) {
    buckets.get(classifyNodeArtifactGroup(node))!.push(node);
  }

  const positions: CanvasLayoutPosition[] = [];
  let laneX = CREATION_ORIGIN_X;
  let maxBottom = startY;

  for (const group of MODALITY_ORDER) {
    const items = buckets.get(group)!;
    if (!items.length) continue;

    items.sort(compareOverride ?? stableCompare);
    const widestItem = Math.max(...items.map((node) => tidyNodeSize(node).w));
    const hasTallMonolith = items.some(
      (node) => Math.round(tidyNodeSize(node).h) >= TALL_MONOLITH_HEIGHT,
    );
    const laneMaxWidth = Math.max(MODALITY_LANE_WIDTHS[group], widestItem);

    let x = laneX;
    let y = startY;
    let rowHeight = 0;
    let laneMaxRight = laneX;

    for (const node of items) {
      const size = tidyNodeSize(node);
      if (!hasTallMonolith && x > laneX && x + size.w > laneX + laneMaxWidth) {
        x = laneX;
        y += rowHeight + CANVAS_GAP_Y;
        rowHeight = 0;
      }
      positions.push({ id: node.id, x, y });
      laneMaxRight = Math.max(laneMaxRight, x + size.w);
      maxBottom = Math.max(maxBottom, y + size.h);
      x += size.w + CANVAS_GAP_X;
      rowHeight = Math.max(rowHeight, size.h);
    }

    laneX = Math.max(laneMaxRight, laneX + MODALITY_LANE_WIDTHS[group]) + MODALITY_LANE_GAP_X;
  }

  return { positions, maxBottom };
}

function extractConnectedComponents(
  unitNodes: Node[],
  projectedEdges: Edge[],
): {
  components: Node[][];
  neighbours: Map<string, Set<string>>;
  incoming: Map<string, Set<string>>;
  outgoing: Map<string, Set<string>>;
} {
  const byId = new Map(unitNodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, Set<string>>(unitNodes.map((node) => [node.id, new Set()]));
  const incoming = new Map<string, Set<string>>(unitNodes.map((node) => [node.id, new Set()]));
  const neighbours = new Map<string, Set<string>>(unitNodes.map((node) => [node.id, new Set()]));

  const addArc = (src?: string | null, dst?: string | null) => {
    if (!src || !dst || src === dst || !byId.has(src) || !byId.has(dst)) return;
    outgoing.get(src)!.add(dst);
    incoming.get(dst)!.add(src);
    neighbours.get(src)!.add(dst);
    neighbours.get(dst)!.add(src);
  };

  for (const edge of projectedEdges) addArc(edge.source, edge.target);
  for (const node of unitNodes) {
    const data = node.data as
      | {
          parentId?: string;
          node?: { storyboardVideoSource?: { storyboardId?: string } };
          image?: {
            sourceInstanceId?: string | null;
            parentImageId?: string | null;
            parentGroupId?: string | null;
            cutoutSourceImageId?: string | null;
          };
        }
      | undefined;
    addArc(data?.parentId, node.id);
    addArc(data?.node?.storyboardVideoSource?.storyboardId, node.id);
    if (node.type === "imageAsset") {
      addArc(
        data?.image?.parentImageId ||
          data?.image?.parentGroupId ||
          data?.image?.sourceInstanceId ||
          data?.image?.cutoutSourceImageId,
        node.id,
      );
    }
  }

  // Merge storyboard galleries/asset-groups with their storyboard script so
  // storyboard T-shape bundles stay cohesive as one workflow component.
  for (const node of unitNodes) {
    if (node.type === "storyboardGallery") {
      const sbId = (node.data as { storyboardId?: string }).storyboardId;
      if (sbId && byId.has(sbId)) addArc(sbId, node.id);
    } else if (node.type === "storyboardAssetGroup") {
      const sbId = (node.data as { library?: { storyboardId?: string } }).library?.storyboardId;
      if (sbId && byId.has(sbId)) addArc(sbId, node.id);
    }
  }

  const components: Node[][] = [];
  const seen = new Set<string>();
  for (const start of [...unitNodes].sort(stableCompare)) {
    if (seen.has(start.id)) continue;
    const stack = [start.id];
    const comp: Node[] = [];
    seen.add(start.id);
    while (stack.length) {
      const id = stack.pop()!;
      const node = byId.get(id);
      if (node) comp.push(node);
      for (const neighbour of neighbours.get(id) || []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        stack.push(neighbour);
      }
    }
    components.push(comp.sort(stableCompare));
  }

  return { components, neighbours, incoming, outgoing };
}

function collectRawSubsetForUnitIds(allNodes: Node[], rootIds: ReadonlySet<string>): Node[] {
  const byId = new Map(allNodes.map((node) => [node.id, node]));
  const rootOf = (id: string): string => {
    const visited = new Set<string>();
    while (byId.get(id)?.parentId && byId.has(byId.get(id)!.parentId!)) {
      if (visited.has(id)) break;
      visited.add(id);
      id = byId.get(id)!.parentId!;
    }
    return id;
  };
  return allNodes.filter((node) => rootIds.has(node.id) || rootIds.has(rootOf(node.id)));
}

function extractTopicAffinityKey(node: Node): string | null {
  if (node.type === "imageAsset") {
    const img = (node.data as ImageAssetData | undefined)?.image;
    if (img?.taskId) return `task:${img.taskId}`;
    if (img?.lastGeneratedInputsHash) return `hash:${img.lastGeneratedInputsHash}`;
    const rawName = (img?.name || "").trim();
    const prefix = rawName.split(/[·—|：:]|\s+-\s+/)[0]?.trim();
    if (prefix && prefix.length >= 2 && prefix.length < rawName.length) {
      return `topic:${prefix.toLowerCase()}`;
    }
    return null;
  }
  if (node.type === "basicCanvas") {
    const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
    if (basic?.designSystemId) return `ds:${basic.designSystemId}`;
    const rawTitle = (basic?.title || "").trim();
    const prefix = rawTitle.split(/[·—|：:]|\s+-\s+/)[0]?.trim();
    if (prefix && prefix.length >= 2 && prefix.length < rawTitle.length) {
      return `topic:${prefix.toLowerCase()}`;
    }
    return null;
  }
  return null;
}

/**
 * Keep related cards (same batch/design-system/topic prefix) contiguous inside their modality block
 * while preserving natural top-left reading order between clusters.
 */
function orderByTopicCohesion(
  items: readonly Node[],
  linkedDesignSystemByNodeId?: ReadonlyMap<string, string>,
): Node[] {
  const baseSorted = [...items].sort(stableCompare);
  const keyCounts = new Map<string, number>();
  const keyOf = new Map<string, string>();
  for (const node of baseSorted) {
    const key =
      extractTopicAffinityKey(node) ??
      (linkedDesignSystemByNodeId?.has(node.id)
        ? `ds-edge:${linkedDesignSystemByNodeId.get(node.id)}`
        : null);
    if (key) {
      keyOf.set(node.id, key);
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    }
  }

  const emitted = new Set<string>();
  const ordered: Node[] = [];
  for (const node of baseSorted) {
    if (emitted.has(node.id)) continue;
    const key = keyOf.get(node.id);
    if (key && (keyCounts.get(key) ?? 0) >= 2) {
      for (const peer of baseSorted) {
        if (!emitted.has(peer.id) && keyOf.get(peer.id) === key) {
          emitted.add(peer.id);
          ordered.push(peer);
        }
      }
    } else {
      emitted.add(node.id);
      ordered.push(node);
    }
  }
  return ordered;
}

/**
 * Column-aligned boxy grid for a standalone modality block:
 * - Uniform column widths so vertical seams between Row 1 and Row 2 stay laser-straight.
 * - Strict 48px horizontal & vertical intra-group spacing.
 */
function layoutColumnAlignedGridLocal(
  items: Node[],
  linkedDesignSystemByNodeId?: ReadonlyMap<string, string>,
): { positions: CanvasLayoutPosition[]; width: number; height: number } {
  if (!items.length) return { positions: [], width: 0, height: 0 };

  const sorted = orderByTopicCohesion(items, linkedDesignSystemByNodeId);
  const maxItemWidth = Math.max(...sorted.map((node) => Math.round(tidyNodeSize(node).w)));
  const hasTallMonolith = sorted.some(
    (node) => Math.round(tidyNodeSize(node).h) >= TALL_MONOLITH_HEIGHT,
  );
  const allPresentations = sorted.every(
    (node) => classifyNodeArtifactGroup(node) === "presentation",
  );
  const cols = hasTallMonolith
    ? sorted.length
    : maxItemWidth >= 900 || allPresentations
      ? Math.min(2, sorted.length)
      : sorted.length <= 3
        ? sorted.length
        : sorted.length <= 6
          ? 3
          : Math.min(FLOW_STANDALONE_MAX_PER_ROW, 4);

  const rowCount = Math.ceil(sorted.length / cols);
  const colWidths = new Array<number>(cols).fill(0);
  const rowHeights = new Array<number>(rowCount).fill(0);

  for (let idx = 0; idx < sorted.length; idx += 1) {
    const size = tidyNodeSize(sorted[idx]!);
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    colWidths[col] = Math.max(colWidths[col]!, Math.round(size.w));
    rowHeights[row] = Math.max(rowHeights[row]!, Math.round(size.h));
  }

  const colXs: number[] = [];
  let curX = 0;
  for (let col = 0; col < cols; col += 1) {
    colXs.push(curX);
    curX += colWidths[col]! + FLOW_STANDALONE_GAP_X;
  }

  const rowYs: number[] = [];
  let curY = 0;
  for (let row = 0; row < rowCount; row += 1) {
    rowYs.push(curY);
    curY += rowHeights[row]! + FLOW_STANDALONE_GAP_Y;
  }

  const positions: CanvasLayoutPosition[] = [];
  for (let idx = 0; idx < sorted.length; idx += 1) {
    const node = sorted[idx]!;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    positions.push({ id: node.id, x: colXs[col]!, y: rowYs[row]! });
  }

  return {
    positions,
    width: cols > 0 ? curX - FLOW_STANDALONE_GAP_X : 0,
    height: rowCount > 0 ? curY - FLOW_STANDALONE_GAP_Y : 0,
  };
}

/**
 * 1. 统一单按钮「整理画布」（三区分离 + 48 / 96 / 200 间距节奏 + 按产物分类 + 同项目聚拢）：
 * - 左独立参考区：未连线参考/灵感图按实际列宽紧排（48px 列距、360px 通道隔离），顶对齐 y=80
 * - 顶部设计规范带：设计规范卡统一收口到创作区正上方，横向对齐其关联成品，不与高长网页争空间
 * - 主创作区：
 *   - 有连线的每个流程链各成独立展板（96px 列距、48px 分支距、超长网页并排顶对齐、自动消交叉）
 *   - 无连线（或仅连设计规范）的成品按产物类型（图片/网页/视频/文档等）各自成整齐列对齐方阵（48px 均匀网格、同设计规范/同主题聚拢），HTML 不再混进图片堆
 *   - 各大区块之间统一 200px 横向隔离，横屏均衡排布、全员顶对齐
 */
export function computeTidyPositions(nodes: Node[], edges: Edge[]): CanvasLayoutPosition[] {
  const compact = compactStoryboardGroups(nodes);
  const compactNodes = compact.nodes;
  const { nodes: unitNodes, edges: projectedEdges } = layoutUnits(compactNodes, edges);
  const unitById = new Map(unitNodes.map((node) => [node.id, node]));
  const designSystemUnits = unitNodes.filter(isDesignSystemNode);
  const dsUnitIds = new Set(designSystemUnits.map((node) => node.id));
  const otherUnits = unitNodes.filter((node) => !dsUnitIds.has(node.id));
  const otherEdges = projectedEdges.filter(
    (edge) => !dsUnitIds.has(edge.source) && !dsUnitIds.has(edge.target),
  );
  const linkedDesignSystemByNodeId = buildLinkedDesignSystemMap(unitNodes, projectedEdges);
  const { components } = extractConnectedComponents(otherUnits, otherEdges);

  const connectedComponents: Node[][] = [];
  const standaloneMoodboard: Node[] = [];
  const standaloneAi: Node[] = [];

  for (const comp of components) {
    if (comp.length > 1) {
      connectedComponents.push(comp);
    } else if (comp[0]) {
      const single = comp[0];
      if (isMoodboardNode(single)) standaloneMoodboard.push(single);
      else standaloneAi.push(single);
    }
  }

  type LocalBlock = {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly allowStack?: boolean | undefined;
    readonly positions: CanvasLayoutPosition[];
  };
  const blocks: LocalBlock[] = [];

  for (let i = 0; i < connectedComponents.length; i += 1) {
    const comp = connectedComponents[i]!;
    const compRootIds = new Set(comp.map((n) => n.id));
    const subsetNodes = collectRawSubsetForUnitIds(compactNodes, compRootIds);
    const subsetById = new Map(subsetNodes.map((n) => [n.id, n]));
    const raw = computeFlowTopologyPositions(subsetNodes, edges);
    if (!raw.length) continue;

    const minX = Math.min(...raw.map((p) => p.x));
    const minY = Math.min(...raw.map((p) => p.y));
    const localPos = raw.map((p) => ({ id: p.id, x: p.x - minX, y: p.y - minY }));
    let width = 0;
    let height = 0;
    for (const pos of localPos) {
      const n = subsetById.get(pos.id);
      if (!n || n.parentId) continue;
      const size = tidyNodeSize(n);
      width = Math.max(width, pos.x + size.w);
      height = Math.max(height, pos.y + size.h);
    }
    blocks.push({
      id: `flow-${i}`,
      width,
      height,
      allowStack: height < TALL_MONOLITH_HEIGHT,
      positions: localPos,
    });
  }

  if (standaloneAi.length > 0) {
    const byModality = new Map<CanvasArtifactGroup, Node[]>();
    for (const node of standaloneAi) {
      const group = classifyNodeArtifactGroup(node);
      const list = byModality.get(group) ?? [];
      list.push(node);
      byModality.set(group, list);
    }
    for (const group of MODALITY_ORDER) {
      const groupItems = byModality.get(group);
      if (!groupItems || !groupItems.length) continue;
      const aiBlock = layoutColumnAlignedGridLocal(groupItems, linkedDesignSystemByNodeId);
      blocks.push({
        id: `standalone-ai-${group}`,
        width: aiBlock.width,
        height: aiBlock.height,
        positions: aiBlock.positions,
      });
    }
  }

  const moodboardPositions = layoutMoodboardPack(standaloneMoodboard);

  const blockOffsets = new Map(
    packWidescreenBlocks(blocks, {
      originX: CREATION_ORIGIN_X,
      originY: CREATION_ORIGIN_Y,
      gapX: WIDESCREEN_BLOCK_GAP_X,
      gapY: WORKFLOW_LANE_GAP,
    }).map((entry) => [entry.id, entry]),
  );

  const arranged: CanvasLayoutPosition[] = [];
  for (const block of blocks) {
    const offset = blockOffsets.get(block.id);
    if (!offset) continue;
    for (const pos of block.positions) {
      arranged.push({
        id: pos.id,
        x: Math.round(offset.x + pos.x),
        y: Math.round(offset.y + pos.y),
      });
    }
  }

  const designSystemPositions = placeDesignSystemShelfFromPositions(
    designSystemUnits,
    [...moodboardPositions, ...arranged],
    unitById,
    projectedEdges,
  );

  return [...moodboardPositions, ...arranged, ...designSystemPositions, ...compact.positions];
}

/**
 * 局部框选整理：当用户框选 2 张及以上卡片时，只原地整理选中的这几张（以最左上角为锚点），
 * 画布上其余卡片保持纹丝不动。
 */
export function computeSelectionTidyPositions(
  nodes: Node[],
  edges: Edge[],
  selectedIds: ReadonlySet<string>,
): CanvasLayoutPosition[] {
  if (selectedIds.size < 2) return [];
  const compact = compactStoryboardGroups(nodes);
  const compactNodes = compact.nodes;
  const { nodes: unitNodes, edges: projectedEdges } = layoutUnits(compactNodes, edges);
  const unitById = new Map(unitNodes.map((node) => [node.id, node]));
  const selectedUnits = unitNodes.filter((node) => selectedIds.has(node.id));
  if (selectedUnits.length < 2) return [];

  const anchorX = Math.round(Math.min(...selectedUnits.map((node) => node.position.x)));
  const anchorY = Math.round(Math.min(...selectedUnits.map((node) => node.position.y)));
  const selectedDsUnits = selectedUnits.filter(isDesignSystemNode);
  const selectedDsIds = new Set(selectedDsUnits.map((node) => node.id));
  const selectedOtherUnits = selectedUnits.filter((node) => !selectedDsIds.has(node.id));

  if (selectedOtherUnits.length === 0) {
    const maxDsHeight = Math.max(
      ...selectedDsUnits.map((node) => Math.round(tidyNodeSize(node).h)),
    );
    return placeDesignSystemShelfFromPositions(selectedDsUnits, [], unitById, [], {
      originX: anchorX,
      shelfBottomY: Math.round(anchorY + maxDsHeight),
    });
  }

  const maxDsHeight =
    selectedDsUnits.length > 0
      ? Math.max(...selectedDsUnits.map((node) => Math.round(tidyNodeSize(node).h)))
      : 0;
  const minNonDsY = Math.round(Math.min(...selectedOtherUnits.map((node) => node.position.y)));
  const nonDsAnchorY =
    selectedDsUnits.length > 0
      ? minNonDsY >= anchorY + maxDsHeight + DESIGN_SYSTEM_SHELF_GAP_Y
        ? minNonDsY
        : Math.round(anchorY + maxDsHeight + DESIGN_SYSTEM_SHELF_GAP_Y)
      : anchorY;

  const selectedOtherIds = new Set(selectedOtherUnits.map((node) => node.id));
  const selectedUnitIds = new Set(selectedUnits.map((node) => node.id));
  const internalOtherEdges = projectedEdges.filter(
    (edge) => selectedOtherIds.has(edge.source) && selectedOtherIds.has(edge.target),
  );
  const linkedDesignSystemByNodeId = buildLinkedDesignSystemMap(selectedUnits, projectedEdges);
  const { components } = extractConnectedComponents(selectedOtherUnits, internalOtherEdges);

  const connectedComponents: Node[][] = [];
  const standaloneSelected: Node[] = [];
  for (const comp of components) {
    if (comp.length > 1) connectedComponents.push(comp);
    else if (comp[0]) standaloneSelected.push(comp[0]);
  }

  const rawSubset = collectRawSubsetForUnitIds(compactNodes, selectedOtherIds);
  const rawSubsetIds = new Set(rawSubset.map((n) => n.id));
  type LocalBlock = {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly allowStack?: boolean | undefined;
    readonly positions: CanvasLayoutPosition[];
  };
  const blocks: LocalBlock[] = [];

  for (let i = 0; i < connectedComponents.length; i += 1) {
    const comp = connectedComponents[i]!;
    const compRootIds = new Set(comp.map((n) => n.id));
    const flowNodes = collectRawSubsetForUnitIds(compactNodes, compRootIds);
    const flowById = new Map(flowNodes.map((n) => [n.id, n]));
    const flowEdges = edges.filter(
      (edge) => rawSubsetIds.has(edge.source) && rawSubsetIds.has(edge.target),
    );
    const raw = computeFlowTopologyPositions(flowNodes, flowEdges);
    if (!raw.length) continue;
    const minX = Math.min(...raw.map((p) => p.x));
    const minY = Math.min(...raw.map((p) => p.y));
    const localPos = raw.map((p) => ({ id: p.id, x: p.x - minX, y: p.y - minY }));
    let width = 0;
    let height = 0;
    for (const pos of localPos) {
      const n = flowById.get(pos.id);
      if (!n || n.parentId) continue;
      const size = tidyNodeSize(n);
      width = Math.max(width, pos.x + size.w);
      height = Math.max(height, pos.y + size.h);
    }
    blocks.push({
      id: `sel-flow-${i}`,
      width,
      height,
      allowStack: height < TALL_MONOLITH_HEIGHT,
      positions: localPos,
    });
  }

  if (standaloneSelected.length > 0) {
    const standaloneBlock = layoutColumnAlignedGridLocal(
      standaloneSelected,
      linkedDesignSystemByNodeId,
    );
    blocks.push({
      id: "sel-standalone",
      width: standaloneBlock.width,
      height: standaloneBlock.height,
      positions: standaloneBlock.positions,
    });
  }

  const blockOffsets = new Map(
    packWidescreenBlocks(blocks, {
      originX: anchorX,
      originY: nonDsAnchorY,
      gapX: WIDESCREEN_BLOCK_GAP_X,
      gapY: WORKFLOW_LANE_GAP,
    }).map((entry) => [entry.id, entry]),
  );

  const arranged: CanvasLayoutPosition[] = [];
  for (const block of blocks) {
    const offset = blockOffsets.get(block.id);
    if (!offset) continue;
    for (const pos of block.positions) {
      arranged.push({
        id: pos.id,
        x: Math.round(offset.x + pos.x),
        y: Math.round(offset.y + pos.y),
      });
    }
  }

  const selectedDsPositions = placeDesignSystemShelfFromPositions(
    selectedDsUnits,
    arranged,
    unitById,
    projectedEdges.filter(
      (edge) => selectedUnitIds.has(edge.source) && selectedUnitIds.has(edge.target),
    ),
    { originX: anchorX, shelfBottomY: Math.round(nonDsAnchorY - DESIGN_SYSTEM_SHELF_GAP_Y) },
  );

  const selectedCompactPositions = compact.positions.filter((pos) => rawSubsetIds.has(pos.id));
  return [...arranged, ...selectedDsPositions, ...selectedCompactPositions];
}

/**
 * 2. 按类型分组整理：
 * - 左侧固定放用户情绪版（与右侧间隔 >=420px）
 * - 顶部设计规范带：设计规范卡放创作区正上方对齐关联产物
 * - 右侧上方把 AI 卡片按「图、视频、网页/PPT、文档、分镜、白板」各自成块排列（间距 >=220px）
 * - 跨品类的真实上下游工作流链（如情绪版→图、图→视频、文字→分镜→视频）保持连线一体排在下方，不被强行拆散
 */
export function computeTypePositions(nodes: Node[], edges: Edge[]): CanvasLayoutPosition[] {
  const compact = compactStoryboardGroups(nodes);
  const compactNodes = compact.nodes;
  const { nodes: unitNodes, edges: projectedEdges } = layoutUnits(compactNodes, edges);
  const unitById = new Map(unitNodes.map((node) => [node.id, node]));
  const visible = unitNodes.filter(
    (node) => !(node.parentId && unitById.get(node.parentId)?.type === "imageGroup"),
  );
  const designSystemUnits = visible.filter(isDesignSystemNode);
  const dsUnitIds = new Set(designSystemUnits.map((node) => node.id));
  const otherVisible = visible.filter((node) => !dsUnitIds.has(node.id));
  const otherEdges = projectedEdges.filter(
    (edge) => !dsUnitIds.has(edge.source) && !dsUnitIds.has(edge.target),
  );

  const { components, incoming } = extractConnectedComponents(otherVisible, otherEdges);

  const crossWorkflowRootIds = new Set<string>();
  const moodboardUnits: Node[] = [];
  const aiTypeUnits: Node[] = [];

  for (const comp of components) {
    if (comp.length > 1) {
      const hasMoodboard = comp.some(isMoodboardNode);
      const hasAi = comp.some((node) => !isMoodboardNode(node));
      const modalitySet = new Set(comp.map(classifyNodeArtifactGroup));
      const hasStoryboardBundle = comp.some(
        (node) => node.type === "storyboardGallery" || node.type === "storyboardAssetGroup",
      );
      if ((hasMoodboard && hasAi) || modalitySet.size > 1 || hasStoryboardBundle) {
        for (const node of comp) crossWorkflowRootIds.add(node.id);
        continue;
      }
    }
    for (const node of comp) {
      if (isMoodboardNode(node)) moodboardUnits.push(node);
      else aiTypeUnits.push(node);
    }
  }

  // Within each single-modality AI block, sort by topological flow depth so
  // same-modality derivatives always follow directly after their source card.
  const depthMemo = new Map<string, number>();
  const flowDepth = (id: string, ancestry = new Set<string>()): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (ancestry.has(id)) return 0;
    const nextAncestry = new Set(ancestry).add(id);
    const parents = [...(incoming.get(id) ?? [])].filter(
      (parentId) => !crossWorkflowRootIds.has(parentId),
    );
    const depth = parents.length
      ? Math.max(...parents.map((parentId) => flowDepth(parentId, nextAncestry) + 1))
      : 0;
    depthMemo.set(id, depth);
    return depth;
  };

  const moodboardPositions = layoutMoodboardPack(moodboardUnits);
  const aiBlocks = layoutModalityBlocks(
    aiTypeUnits,
    CREATION_ORIGIN_Y,
    (a, b) => flowDepth(a.id) - flowDepth(b.id) || stableCompare(a, b),
  );

  let crossWorkflowPositions: CanvasLayoutPosition[] = [];
  if (crossWorkflowRootIds.size > 0) {
    const subsetNodes = collectRawSubsetForUnitIds(compactNodes, crossWorkflowRootIds);
    const rawFlowPositions = computeFlowTopologyPositions(subsetNodes, edges);
    const offsetY =
      aiTypeUnits.length > 0
        ? Math.round(aiBlocks.maxBottom + CROSS_WORKFLOW_TOP_GAP) - CREATION_ORIGIN_Y
        : 0;
    crossWorkflowPositions =
      offsetY > 0
        ? rawFlowPositions.map((pos) => ({ ...pos, y: pos.y + offsetY }))
        : rawFlowPositions;
  }

  const nonDsPositions = [...moodboardPositions, ...aiBlocks.positions, ...crossWorkflowPositions];
  const designSystemPositions = placeDesignSystemShelfFromPositions(
    designSystemUnits,
    nonDsPositions,
    unitById,
    projectedEdges,
  );

  return [...nonDsPositions, ...designSystemPositions, ...compact.positions];
}

/** Explicit tidy only: generated galleries have semantic order, unlike freeform groups. */
export function compactStoryboardGroups(nodes: Node[]) {
  const updates = new Map<string, Node>();
  const positions: CanvasLayoutPosition[] = [];
  for (const group of nodes.filter((node) => node.type === "storyboardGallery" && !node.parentId)) {
    const members = nodes.filter((node) => node.parentId === group.id && !node.hidden);
    if (!members.length) continue;
    const order =
      (group.data as { members?: { id: string }[] }).members?.map((member) => member.id) || [];
    members.sort((a, b) => {
      const ai = order.indexOf(a.id),
        bi = order.indexOf(b.id);
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi) || a.id.localeCompare(b.id);
    });
    const controls = members.filter((node) => node.id.startsWith("storyboard-assets:"));
    const cards = members.filter((node) => !controls.includes(node));
    let controlWidth = 0,
      controlHeight = 0;
    const place = (node: Node, x: number, y: number) => {
      positions.push({ id: node.id, x, y });
      updates.set(node.id, { ...node, position: { x, y } });
    };
    for (const control of controls) {
      place(control, 24, 24 + controlHeight);
      controlWidth = Math.max(controlWidth, tidyNodeSize(control).w);
      controlHeight += tidyNodeSize(control).h + 32;
    }
    const groupKind = (group.data as { kind?: string }).kind;
    const maxCols = groupKind === "shot" ? 3 : 2;
    const columns = Math.min(maxCols, cards.length);
    const cardHeight = (card: Node) => {
      const basic =
        card.type === "basicCanvas"
          ? (card.data as { node?: { kind?: string; videoResults?: unknown[] } } | undefined)?.node
          : undefined;
      const extra = basic?.kind === "video" && (basic.videoResults?.length || 0) > 1 ? 54 : 0;
      return tidyNodeSize(card).h + extra;
    };
    const widths = Array.from({ length: columns }, (_, col) =>
      Math.max(...cards.filter((_, i) => i % columns === col).map((card) => tidyNodeSize(card).w)),
    );
    let y = 24;
    for (let row = 0; row * columns < cards.length; row++) {
      const batch = cards.slice(row * columns, (row + 1) * columns);
      let x = 24 + (controlWidth ? controlWidth + 32 : 0);
      for (const [col, card] of batch.entries()) {
        place(card, x, y);
        x += widths[col]! + 32;
      }
      y += Math.max(...batch.map(cardHeight)) + 64;
    }
    const width =
      48 +
      controlWidth +
      (controlWidth && cards.length ? 32 : 0) +
      widths.reduce((a, b) => a + b, 0) +
      Math.max(0, columns - 1) * 32;
    const height = 48 + Math.max(Math.max(0, controlHeight - 32), cards.length ? y - 24 - 64 : 0);
    updates.set(group.id, {
      ...group,
      width,
      height,
      measured: { width, height },
      style: { ...group.style, width, height },
    });
  }
  return { nodes: nodes.map((node) => updates.get(node.id) || node), positions };
}
