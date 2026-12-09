import type { Edge, Node } from '@xyflow/react';
import {
  ALL_CANVAS_MODALITIES,
  CANVAS_GAP_X,
  CANVAS_GAP_Y,
  CREATION_MAX_ROW_WIDTH,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  FLOW_BAND_GAP_Y,
  FLOW_STANDALONE_GAP_X,
  FLOW_STANDALONE_MAX_PER_ROW,
  MODALITY_LANE_GAP_X,
  MODALITY_LANE_WIDTHS,
  MOODBOARD_COLS,
  MOODBOARD_LABEL_CLEARANCE,
  MOODBOARD_ORIGIN_X,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
  MOODBOARD_ROW_GAP,
  MOODBOARD_STRIDE_X,
  type CanvasArtifactGroup,
} from '@loom/contracts/canvas-layout';
import type { BasicCanvasNodeData } from '../BasicCanvasNode';
import type { ImageAssetData } from '../ImageAssetNode';
import { computeFlowTopologyPositions, layoutNodeSize, layoutUnits } from '../canvas-flow-layout';
import type {
  CanvasLayoutPosition,
  InstanceKind,
  WorkbenchCardData,
} from './canvas-domain';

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
  return (
    a.position.y - b.position.y
    || a.position.x - b.position.x
    || a.id.localeCompare(b.id)
  );
}

function workbenchKind(node: Node | undefined): InstanceKind | '' {
  if (!node || node.type !== 'workbenchCard') return '';
  return (node.data as WorkbenchCardData | undefined)?.instance?.kind || '';
}

function isMoodboardNode(node: Node): boolean {
  if (node.type === 'imageAsset') {
    const image = (node.data as ImageAssetData | undefined)?.image;
    if (image?.chatSyncZone === 'moodboard') return true;
    if (image?.chatSyncZone === 'creation') return false;
    if (
      image?.sourceInstanceId
      || image?.parentImageId
      || image?.parentGroupId
      || image?.taskId
      || image?.assetKind
      || image?.model
    ) {
      return false;
    }
    if (
      node.id.startsWith('insp-')
      || node.id.startsWith('lib-')
      || node.id.startsWith('chat-mb-')
      || node.id.startsWith('img-')
      || image?.source === 'inspiration'
      || image?.path?.startsWith('assets/inspiration-')
      || image?.path?.startsWith('assets/library-')
      || image?.path?.startsWith('chat-sync/moodboard/')
      || node.position.x < MOODBOARD_RIGHT_EDGE
    ) {
      return true;
    }
    return false;
  }

  if (node.type === 'basicCanvas') {
    const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
    if (basic?.chatSyncZone === 'moodboard') return true;
    if (basic?.chatSyncZone === 'creation') return false;
    const firstVideoModel = basic?.videoResults?.[0]?.model;
    if (
      node.id.startsWith('insp-prompt-')
      || node.id.startsWith('lib-')
      || basic?.projectFilePath?.startsWith('chat-sync/moodboard/')
      || firstVideoModel === 'upload'
      || firstVideoModel === 'library'
      || node.position.x < MOODBOARD_RIGHT_EDGE
    ) {
      return true;
    }
    return false;
  }

  return false;
}

function classifyNodeArtifactGroup(node: Node): CanvasArtifactGroup {
  if (node.type === 'workbenchCard') {
    const kind = String(workbenchKind(node));
    if (kind === 'visual') return 'image';
    if (kind === 'video') return 'video';
    if (kind === 'web' || kind === 'presentation') return 'page';
    return 'text';
  }
  if (
    node.type === 'imageAsset'
    || node.type === 'imageGroup'
    || node.type === 'storyboardImageStack'
  ) {
    return 'image';
  }
  if (node.type === 'video' || node.type === 'videoCanvas' || node.type === 'clip') {
    return 'video';
  }
  if (node.type === 'storyboardGallery' || node.type === 'storyboardAssetGroup') {
    return 'storyboard';
  }
  if (node.type === 'basicCanvas') {
    const basic = (node.data as BasicCanvasNodeData | undefined)?.node;
    if (basic?.kind === 'image') return 'image';
    if (basic?.kind === 'video' || basic?.kind === 'clip') return 'video';
    if (basic?.kind === 'page') return 'page';
    if (basic?.kind === 'storyboard') return 'storyboard';
    if (basic?.kind === 'sketch') return 'sketch';
    if (basic?.kind === 'table') return 'table';
    if (basic?.kind === 'chart') return 'chart';
    if (basic?.kind === 'audio') return 'audio';
    return 'text';
  }
  return 'text';
}

function layoutMoodboardPack(moodboardNodes: Node[]): CanvasLayoutPosition[] {
  if (!moodboardNodes.length) return [];
  const colBottoms = new Array<number>(MOODBOARD_COLS).fill(MOODBOARD_ORIGIN_Y);
  const sorted = [...moodboardNodes].sort(stableCompare);
  const positions: CanvasLayoutPosition[] = [];

  for (const node of sorted) {
    const size = tidyNodeSize(node);
    // Prefer rightmost column first (adjacent to the 420px separation channel).
    let bestCol = MOODBOARD_COLS - 1;
    for (let col = MOODBOARD_COLS - 2; col >= 0; col -= 1) {
      if (colBottoms[col]! < colBottoms[bestCol]!) {
        bestCol = col;
      }
    }
    const x = Math.min(
      MOODBOARD_ORIGIN_X + bestCol * MOODBOARD_STRIDE_X,
      MOODBOARD_RIGHT_EDGE - size.w,
    );
    const y = colBottoms[bestCol]!;
    positions.push({ id: node.id, x, y });
    colBottoms[bestCol] = Math.round(y + size.h + MOODBOARD_ROW_GAP + MOODBOARD_LABEL_CLEARANCE);
  }

  return positions;
}

function layoutModalityBlocks(
  aiNodes: Node[],
  startY: number,
  compareOverride?: (a: Node, b: Node) => number,
): { positions: CanvasLayoutPosition[]; maxBottom: number } {
  if (!aiNodes.length) return { positions: [], maxBottom: startY };

  const buckets = new Map<CanvasArtifactGroup, Node[]>(
    MODALITY_ORDER.map(group => [group, []]),
  );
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
    const widestItem = Math.max(...items.map(node => tidyNodeSize(node).w));
    const laneMaxWidth = Math.max(MODALITY_LANE_WIDTHS[group], widestItem);

    let x = laneX;
    let y = startY;
    let rowHeight = 0;
    let laneMaxRight = laneX;

    for (const node of items) {
      const size = tidyNodeSize(node);
      if (x > laneX && x + size.w > laneX + laneMaxWidth) {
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
  const byId = new Map(unitNodes.map(node => [node.id, node]));
  const outgoing = new Map<string, Set<string>>(unitNodes.map(node => [node.id, new Set()]));
  const incoming = new Map<string, Set<string>>(unitNodes.map(node => [node.id, new Set()]));
  const neighbours = new Map<string, Set<string>>(unitNodes.map(node => [node.id, new Set()]));

  const addArc = (src?: string | null, dst?: string | null) => {
    if (!src || !dst || src === dst || !byId.has(src) || !byId.has(dst)) return;
    outgoing.get(src)!.add(dst);
    incoming.get(dst)!.add(src);
    neighbours.get(src)!.add(dst);
    neighbours.get(dst)!.add(src);
  };

  for (const edge of projectedEdges) addArc(edge.source, edge.target);
  for (const node of unitNodes) {
    const data = node.data as {
      parentId?: string;
      image?: {
        sourceInstanceId?: string | null;
        parentImageId?: string | null;
        parentGroupId?: string | null;
      };
    } | undefined;
    addArc(data?.parentId, node.id);
    if (node.type === 'imageAsset') {
      addArc(data?.image?.parentImageId || data?.image?.parentGroupId || data?.image?.sourceInstanceId, node.id);
    }
  }

  // Merge storyboard galleries/asset-groups with their storyboard script so
  // storyboard T-shape bundles stay cohesive as one workflow component.
  for (const node of unitNodes) {
    if (node.type === 'storyboardGallery') {
      const sbId = (node.data as { storyboardId?: string }).storyboardId;
      if (sbId && byId.has(sbId)) addArc(sbId, node.id);
    } else if (node.type === 'storyboardAssetGroup') {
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
  const byId = new Map(allNodes.map(node => [node.id, node]));
  const rootOf = (id: string): string => {
    const visited = new Set<string>();
    while (byId.get(id)?.parentId && byId.has(byId.get(id)!.parentId!)) {
      if (visited.has(id)) break;
      visited.add(id);
      id = byId.get(id)!.parentId!;
    }
    return id;
  };
  return allNodes.filter(node => rootIds.has(node.id) || rootIds.has(rootOf(node.id)));
}

function layoutStandaloneRows(
  aiNodes: Node[],
  startY: number,
  originX: number = CREATION_ORIGIN_X,
): { positions: CanvasLayoutPosition[]; maxBottom: number } {
  if (!aiNodes.length) return { positions: [], maxBottom: startY };

  const sorted = [...aiNodes].sort(stableCompare);
  const positions: CanvasLayoutPosition[] = [];
  let x = Math.round(originX);
  let y = Math.round(startY);
  let rowHeight = 0;
  let countInRow = 0;
  let maxBottom = y;

  for (const node of sorted) {
    const size = tidyNodeSize(node);
    const exceedsWidth = x > originX && x + size.w > originX + CREATION_MAX_ROW_WIDTH;
    const exceedsCount = countInRow >= FLOW_STANDALONE_MAX_PER_ROW;
    if (countInRow > 0 && (exceedsWidth || exceedsCount)) {
      x = Math.round(originX);
      y += rowHeight + CANVAS_GAP_Y;
      rowHeight = 0;
      countInRow = 0;
    }
    positions.push({ id: node.id, x, y });
    maxBottom = Math.max(maxBottom, y + size.h);
    x += size.w + FLOW_STANDALONE_GAP_X;
    rowHeight = Math.max(rowHeight, size.h);
    countInRow += 1;
  }

  return { positions, maxBottom };
}

/**
 * 1. 统一单按钮「整理画布」（统一左基准线三段式流程带矩阵）：
 * - 上段：有上下游连线/派生关系的流程带，按左→右拓扑展开、上沿齐平、分支左齐、自动消交叉（含分镜 T 型结构）
 * - 中段：无连线的 AI 独立成品，对齐统一左基准线排成方正横排（上沿齐平、满 4 张或超宽自动折行）
 * - 下段：未连线的参考/灵感素材，留出清晰行道隔开，同样对齐左基准线排成方正横排（不再甩去左负坐标拉宽视野）
 */
export function computeTidyPositions(nodes: Node[], edges: Edge[]): CanvasLayoutPosition[] {
  const compact = compactStoryboardGroups(nodes);
  const compactNodes = compact.nodes;
  const { nodes: unitNodes, edges: projectedEdges } = layoutUnits(compactNodes, edges);
  const { components } = extractConnectedComponents(unitNodes, projectedEdges);

  const connectedRootIds = new Set<string>();
  const standaloneMoodboard: Node[] = [];
  const standaloneAi: Node[] = [];

  for (const comp of components) {
    if (comp.length > 1) {
      for (const n of comp) connectedRootIds.add(n.id);
    } else if (comp[0]) {
      const single = comp[0];
      if (isMoodboardNode(single)) standaloneMoodboard.push(single);
      else standaloneAi.push(single);
    }
  }

  let connectedPositions: CanvasLayoutPosition[] = [];
  let cursorY = CREATION_ORIGIN_Y;

  if (connectedRootIds.size > 0) {
    const subsetNodes = collectRawSubsetForUnitIds(compactNodes, connectedRootIds);
    const subsetById = new Map(subsetNodes.map(n => [n.id, n]));
    connectedPositions = computeFlowTopologyPositions(subsetNodes, edges);

    let maxFlowBottom = CREATION_ORIGIN_Y;
    for (const pos of connectedPositions) {
      const n = subsetById.get(pos.id);
      if (!n || n.parentId) continue;
      maxFlowBottom = Math.max(maxFlowBottom, pos.y + tidyNodeSize(n).h);
    }
    if (connectedPositions.length > 0) {
      cursorY = Math.round(maxFlowBottom + WORKFLOW_LANE_GAP);
    }
  }

  const aiRows = layoutStandaloneRows(standaloneAi, cursorY);
  if (standaloneAi.length > 0) {
    cursorY = Math.round(aiRows.maxBottom + WORKFLOW_LANE_GAP);
  }

  const referenceRows = layoutStandaloneRows(standaloneMoodboard, cursorY);

  return [
    ...connectedPositions,
    ...aiRows.positions,
    ...referenceRows.positions,
    ...compact.positions,
  ];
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
  const selectedUnits = unitNodes.filter(node => selectedIds.has(node.id));
  if (selectedUnits.length < 2) return [];

  const anchorX = Math.round(Math.min(...selectedUnits.map(node => node.position.x)));
  const anchorY = Math.round(Math.min(...selectedUnits.map(node => node.position.y)));
  const selectedUnitIds = new Set(selectedUnits.map(node => node.id));
  const internalEdges = projectedEdges.filter(
    edge => selectedUnitIds.has(edge.source) && selectedUnitIds.has(edge.target),
  );
  const { components } = extractConnectedComponents(selectedUnits, internalEdges);

  const connectedRootIds = new Set<string>();
  const standaloneSelected: Node[] = [];
  for (const comp of components) {
    if (comp.length > 1) {
      for (const n of comp) connectedRootIds.add(n.id);
    } else if (comp[0]) {
      standaloneSelected.push(comp[0]);
    }
  }

  const rawSubset = collectRawSubsetForUnitIds(compactNodes, selectedUnitIds);
  const rawSubsetIds = new Set(rawSubset.map(n => n.id));
  let connectedPositions: CanvasLayoutPosition[] = [];
  let cursorY = anchorY;

  if (connectedRootIds.size > 0) {
    const flowNodes = collectRawSubsetForUnitIds(compactNodes, connectedRootIds);
    const flowEdges = edges.filter(
      edge => rawSubsetIds.has(edge.source) && rawSubsetIds.has(edge.target),
    );
    const rawPositions = computeFlowTopologyPositions(flowNodes, flowEdges);
    const flowById = new Map(flowNodes.map(n => [n.id, n]));
    const shiftX = anchorX - CREATION_ORIGIN_X;
    const shiftY = anchorY - CREATION_ORIGIN_Y;
    connectedPositions = rawPositions.map(pos => ({
      id: pos.id,
      x: Math.round(pos.x + shiftX),
      y: Math.round(pos.y + shiftY),
    }));
    let maxFlowBottom = anchorY;
    for (const pos of connectedPositions) {
      const n = flowById.get(pos.id);
      if (!n || n.parentId) continue;
      maxFlowBottom = Math.max(maxFlowBottom, pos.y + tidyNodeSize(n).h);
    }
    if (connectedPositions.length > 0) {
      cursorY = Math.round(maxFlowBottom + WORKFLOW_LANE_GAP);
    }
  }

  const standaloneRows = layoutStandaloneRows(standaloneSelected, cursorY, anchorX);
  const selectedCompactPositions = compact.positions.filter(pos => rawSubsetIds.has(pos.id));

  return [
    ...connectedPositions,
    ...standaloneRows.positions,
    ...selectedCompactPositions,
  ];
}

/**
 * 2. 按类型分组整理：
 * - 左侧固定放用户情绪版（与右侧间隔 >=420px）
 * - 右侧上方把 AI 卡片按「图、视频、网页/PPT、文档、分镜、白板」各自成块排列（间距 >=220px）
 * - 跨品类的真实上下游工作流链（如情绪版→图、图→视频、文字→分镜→视频）保持连线一体排在下方，不被强行拆散
 */
export function computeTypePositions(nodes: Node[], edges: Edge[]): CanvasLayoutPosition[] {
  const compact = compactStoryboardGroups(nodes);
  const compactNodes = compact.nodes;
  const { nodes: unitNodes, edges: projectedEdges } = layoutUnits(compactNodes, edges);
  const unitById = new Map(unitNodes.map(node => [node.id, node]));
  const visible = unitNodes.filter(node => !(node.parentId && unitById.get(node.parentId)?.type === 'imageGroup'));

  const { components, incoming } = extractConnectedComponents(visible, projectedEdges);

  const crossWorkflowRootIds = new Set<string>();
  const moodboardUnits: Node[] = [];
  const aiTypeUnits: Node[] = [];

  for (const comp of components) {
    if (comp.length > 1) {
      const hasMoodboard = comp.some(isMoodboardNode);
      const hasAi = comp.some(node => !isMoodboardNode(node));
      const modalitySet = new Set(comp.map(classifyNodeArtifactGroup));
      const hasStoryboardBundle = comp.some(
        node => node.type === 'storyboardGallery' || node.type === 'storyboardAssetGroup',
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
      parentId => !crossWorkflowRootIds.has(parentId),
    );
    const depth = parents.length
      ? Math.max(...parents.map(parentId => flowDepth(parentId, nextAncestry) + 1))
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
    const offsetY = aiTypeUnits.length > 0
      ? Math.round(aiBlocks.maxBottom + CROSS_WORKFLOW_TOP_GAP) - CREATION_ORIGIN_Y
      : 0;
    crossWorkflowPositions = offsetY > 0
      ? rawFlowPositions.map(pos => ({ ...pos, y: pos.y + offsetY }))
      : rawFlowPositions;
  }

  return [
    ...moodboardPositions,
    ...aiBlocks.positions,
    ...crossWorkflowPositions,
    ...compact.positions,
  ];
}

/** Explicit tidy only: generated galleries have semantic order, unlike freeform groups. */
export function compactStoryboardGroups(nodes: Node[]) {
  const updates = new Map<string, Node>();
  const positions: CanvasLayoutPosition[] = [];
  for (const group of nodes.filter(node => node.type === 'storyboardGallery' && !node.parentId)) {
    const members = nodes.filter(node => node.parentId === group.id && !node.hidden);
    if (!members.length) continue;
    const order = (group.data as { members?: { id: string }[] }).members?.map(member => member.id) || [];
    members.sort((a, b) => {
      const ai = order.indexOf(a.id), bi = order.indexOf(b.id);
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi) || a.id.localeCompare(b.id);
    });
    const controls = members.filter(node => node.id.startsWith('storyboard-assets:'));
    const cards = members.filter(node => !controls.includes(node));
    let controlWidth = 0, controlHeight = 0;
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
    const maxCols = groupKind === 'shot' ? 3 : 2;
    const columns = Math.min(maxCols, cards.length);
    const cardHeight = (card: Node) => {
      const basic = card.type === 'basicCanvas' ? (card.data as { node?: { kind?: string; videoResults?: unknown[] } } | undefined)?.node : undefined;
      const extra = basic?.kind === 'video' && (basic.videoResults?.length || 0) > 1 ? 54 : 0;
      return tidyNodeSize(card).h + extra;
    };
    const widths = Array.from({ length: columns }, (_, col) => Math.max(...cards.filter((_, i) => i % columns === col).map(card => tidyNodeSize(card).w)));
    let y = 24;
    for (let row = 0; row * columns < cards.length; row++) {
      const batch = cards.slice(row * columns, (row + 1) * columns);
      let x = 24 + (controlWidth ? controlWidth + 32 : 0);
      for (const [col, card] of batch.entries()) {
        place(card, x, y); x += widths[col]! + 32;
      }
      y += Math.max(...batch.map(cardHeight)) + 64;
    }
    const width = 48 + controlWidth + (controlWidth && cards.length ? 32 : 0) + widths.reduce((a, b) => a + b, 0) + Math.max(0, columns - 1) * 32;
    const height = 48 + Math.max(Math.max(0, controlHeight - 32), cards.length ? y - 24 - 64 : 0);
    updates.set(group.id, { ...group, width, height, measured: { width, height }, style: { ...group.style, width, height } });
  }
  return { nodes: nodes.map(node => updates.get(node.id) || node), positions };
}
