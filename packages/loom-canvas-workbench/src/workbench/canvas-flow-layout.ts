import type { Edge, Node } from '@xyflow/react';
import {
  CANVAS_GAP_Y,
  CREATION_MAX_ROW_WIDTH,
  CREATION_ORIGIN_X,
  CREATION_ORIGIN_Y,
  FLOW_BAND_GAP_Y,
  FLOW_BRANCH_GAP_Y,
  FLOW_COLUMN_GAP_X,
  FLOW_STANDALONE_GAP_X,
  FLOW_STANDALONE_MAX_PER_ROW,
  packWidescreenBlocks,
  TALL_MONOLITH_HEIGHT,
} from '@designpod/canvas-contracts/canvas-layout';

export type FlowLayoutPosition = { id: string; x: number; y: number };

const ORIGIN_X = CREATION_ORIGIN_X;
const ORIGIN_Y = CREATION_ORIGIN_Y;
const COLUMN_GAP = FLOW_COLUMN_GAP_X;
const LANE_GAP = FLOW_BAND_GAP_Y;
const SIBLING_GAP = FLOW_BRANCH_GAP_Y;
const ORPHAN_GAP = FLOW_STANDALONE_GAP_X;
const FALLBACK_WIDTH = 420;
const FALLBACK_HEIGHT = 260;

export function layoutNodeSize(node: Node) {
  const dimension = (...values: unknown[]) => values.find(value => typeof value === 'number' && Number.isFinite(value) && value > 0) as number;
  return {
    width: dimension(node.measured?.width, node.width, node.style?.width, FALLBACK_WIDTH),
    height: dimension(node.measured?.height, node.height, node.style?.height, FALLBACK_HEIGHT),
  };
}
const sizeOf = layoutNodeSize;

/** Layout operates on containment roots, never on parent-relative children.
 * This contract covers future group types without maintaining a renderer allowlist.
 */
export function layoutUnits(nodes: Node[], edges: Edge[]): { nodes: Node[]; edges: Edge[] } {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootOf = (id: string): string => {
    const visited = new Set<string>();
    while (byId.get(id)?.parentId && byId.has(byId.get(id)!.parentId!)) {
      if (visited.has(id)) return [...visited].sort()[0]!;
      visited.add(id);
      id = byId.get(id)!.parentId!;
    }
    return id;
  };
  const visible = nodes.filter(node => !node.hidden && node.type !== 'promptCard' && rootOf(node.id) === node.id);
  const roots = new Set(visible.map(node => node.id));
  const projected: Edge[] = [];
  const seen = new Set<string>();
  const add = (source?: string | null, target?: string | null) => {
    if (!source || !target) return;
    source = rootOf(source); target = rootOf(target);
    const key = JSON.stringify([source, target]);
    if (source === target || !roots.has(source) || !roots.has(target) || seen.has(key)) return;
    seen.add(key);
    projected.push({ id: key, source, target });
  };
  for (const edge of edges) add(edge.source, edge.target);
  for (const node of nodes) {
    if (node.type === 'storyboardGallery') {
      const gallery = node.data as { storyboardId?: string; kind?: string };
      if (gallery.kind === 'shot' || gallery.kind === 'video') add(gallery.storyboardId, node.id);
      else add(node.id, gallery.storyboardId);
    }
    const data = node.data as {
      parentId?: string;
      node?: { storyboardVideoSource?: { storyboardId?: string } };
      image?: {
        parentImageId?: string;
        parentGroupId?: string;
        sourceInstanceId?: string;
        cutoutSourceImageId?: string;
      };
    };
    add(data?.parentId, node.id);
    add(data?.node?.storyboardVideoSource?.storyboardId, node.id);
    const image = data?.image;
    add(
      image?.parentImageId
      || image?.parentGroupId
      || image?.sourceInstanceId
      || image?.cutoutSourceImageId,
      node.id,
    );
  }
  // Account for unmeasured containers and members extending beyond their frame.
  const units = visible.map(root => {
    const size = sizeOf(root);
    let width = size.width, height = size.height;
    for (const child of nodes) {
      if (child.id === root.id || child.hidden || rootOf(child.id) !== root.id) continue;
      let x = 0, y = 0, current: Node | undefined = child;
      const visited = new Set<string>();
      while (current && current.id !== root.id && !visited.has(current.id)) {
        visited.add(current.id);
        x += current.position.x; y += current.position.y;
        current = byId.get(current.parentId!);
      }
      width = Math.max(width, x + sizeOf(child).width);
      height = Math.max(height, y + sizeOf(child).height);
    }
    return { ...root, measured: { width, height } };
  });
  return { nodes: units, edges: projected };
}

function stableNodeCompare(a: Node, b: Node) {
  return a.position.y - b.position.y
    || a.position.x - b.position.x
    || a.id.localeCompare(b.id);
}

/** Place only a newly delivered branch; existing user positions are obstacles. */
export function placeNewStoryboardBranch(
  nodes: Node[],
  scriptId: string,
  edges: ReadonlyArray<{ source: string; target: string }> = [],
): FlowLayoutPosition[] {
  const units = layoutUnits(nodes, []).nodes;
  const script = units.find(node => node.id === scriptId);
  if (!script) return [];
  const branch = units.filter(node => node.id === scriptId
    || (node.type === 'storyboardGallery' && node.data.storyboardId === scriptId && (node.data.kind === 'character' || node.data.kind === 'scene'))
    || (node.type === 'storyboardAssetGroup' && node.id.startsWith(`storyboard-assets:${scriptId}:`)));
  const ids = new Set(branch.map(node => node.id));
  const planned = computeFlowTopologyPositions(branch, []);
  const anchor = planned.find(position => position.id === scriptId)!;
  const sizes = new Map(branch.map(node => [node.id, sizeOf(node)]));
  const left = Math.min(...planned.map(p => p.x));
  const top = Math.min(...planned.map(p => p.y));
  const width = Math.max(...planned.map(p => p.x + sizes.get(p.id)!.width)) - left;
  const height = Math.max(...planned.map(p => p.y + sizes.get(p.id)!.height)) - top;

  // Plan A: when the storyboard has upstream source nodes (e.g. Text script),
  // anchor Character/Scene directly to the right of the source, and Storyboard to the right of them.
  const upstreamIds = new Set(
    edges
      .filter(edge => (edge.target === scriptId || ids.has(edge.target)) && !ids.has(edge.source))
      .map(edge => edge.source),
  );
  const upstreams = units.filter(node => upstreamIds.has(node.id));
  const x = upstreams.length > 0
    ? Math.max(...upstreams.map(node => node.position.x + sizeOf(node).width)) + COLUMN_GAP
    : script.position.x - anchor.x + left;
  let y = upstreams.length > 0
    ? Math.min(...upstreams.map(node => node.position.y))
    : script.position.y - anchor.y + top;

  const obstacles = units.filter(node => !ids.has(node.id));
  for (let attempt = 0; attempt <= obstacles.length; attempt++) {
    const hits = obstacles.filter(node => {
      const size = sizeOf(node);
      return x < node.position.x + size.width + COLUMN_GAP && x + width + COLUMN_GAP > node.position.x
        && y < node.position.y + size.height + LANE_GAP && y + height + LANE_GAP > node.position.y;
    });
    if (!hits.length) break;
    y = Math.max(...hits.map(node => node.position.y + sizeOf(node).height + LANE_GAP));
  }
  return planned.map(p => ({ id: p.id, x: x + p.x - left, y: y + p.y - top }));
}

/**
 * 以画布真实 source → target 连线计算横向拓扑层级。
 *
 * 类型只负责补充没有显式边的父子关系，绝不再决定列。这样同一类型的连续
 * 工作流结果会依次向右，而分支才在同一列纵向展开。
 */
export function computeFlowTopologyPositions(nodes: Node[], edges: Edge[]): FlowLayoutPosition[] {
  ({ nodes, edges } = layoutUnits(nodes, edges));
  // Layout 1 (T-shape): bundle each storyboard script with its left input groups (character/scene)
  // AND its bottom shot-image gallery so "按流程整理" preserves:
  //   Text ──→ [Character / Scene] ──→ Storyboard (Shot gallery directly below) ──→ Video group ──→ Clip
  const byId = new Map(nodes.map(node => [node.id, node]));
  const inputs = new Map<string, Node[]>();
  const shotGalleries = new Map<string, Node>();
  const scriptIds = new Set<string>();
  for (const node of nodes) {
    if (node.type === 'storyboardGallery') {
      const data = node.data as { storyboardId?: string; kind?: string };
      if (!data.storyboardId || !byId.has(data.storyboardId)) continue;
      if (data.kind === 'character' || data.kind === 'scene') {
        const list = inputs.get(data.storyboardId) || [];
        list.push(node); inputs.set(data.storyboardId, list);
        scriptIds.add(data.storyboardId);
      } else if (data.kind === 'shot') {
        shotGalleries.set(data.storyboardId, node);
        scriptIds.add(data.storyboardId);
      }
    } else if (node.type === 'storyboardAssetGroup') {
      const data = node.data as { kind?: string; library?: { storyboardId?: string } };
      const storyboardId = data.library?.storyboardId;
      if (!storyboardId || !byId.has(storyboardId) || (data.kind !== 'character' && data.kind !== 'scene')) continue;
      const list = inputs.get(storyboardId) || [];
      list.push(node); inputs.set(storyboardId, list);
      scriptIds.add(storyboardId);
    }
  }
  const owner = new Map<string, string>();
  const offsets = new Map<string, FlowLayoutPosition[]>();
  const bundles = new Map<string, Node>();
  // Reserve the same input column for sibling scripts, including image stacks.
  const inputColumnWidth = Math.max(0, ...[...inputs.values()].flatMap(groups => groups.map(group => sizeOf(group).width)));
  const SHOT_TRAY_GAP = 64;
  for (const id of scriptIds) {
    const script = byId.get(id)!;
    const groups = [...(inputs.get(id) || [])].sort((a, b) => String(a.data.kind).localeCompare(String(b.data.kind)));
    const shotGallery = shotGalleries.get(id);
    const scriptX = groups.length > 0 ? inputColumnWidth + COLUMN_GAP : 0;
    let y = 0;
    const placements: FlowLayoutPosition[] = groups.map(group => {
      owner.set(group.id, id);
      const placement = { id: group.id, x: 0, y };
      y += sizeOf(group).height + SIBLING_GAP;
      return placement;
    });
    placements.push({ id, x: scriptX, y: 0 });
    const scriptSize = sizeOf(script);
    let scriptColWidth = scriptSize.width;
    let scriptColHeight = scriptSize.height;
    if (shotGallery) {
      owner.set(shotGallery.id, id);
      const shotSize = sizeOf(shotGallery);
      placements.push({ id: shotGallery.id, x: scriptX, y: scriptSize.height + SHOT_TRAY_GAP });
      scriptColWidth = Math.max(scriptColWidth, shotSize.width);
      scriptColHeight = scriptSize.height + SHOT_TRAY_GAP + shotSize.height;
    }
    offsets.set(id, placements);
    bundles.set(id, { ...script, measured: {
      width: scriptX + scriptColWidth,
      height: Math.max(scriptColHeight, groups.length > 0 ? y - SIBLING_GAP : 0),
    } });
  }
  const projectedNodes = nodes.filter(node => !owner.has(node.id)).map(node => bundles.get(node.id) || node);
  const projectedEdges = edges.map(edge => ({ ...edge, source: owner.get(edge.source) || edge.source, target: owner.get(edge.target) || edge.target }));
  return computeUnitTopologyPositions(projectedNodes, projectedEdges).flatMap(position => {
    const members = offsets.get(position.id);
    return members ? members.map(member => ({ id: member.id, x: position.x + member.x, y: position.y + member.y })) : [position];
  });
}

function computeUnitTopologyPositions(nodes: Node[], edges: Edge[]): FlowLayoutPosition[] {
  const allById = new Map(nodes.map(node => [node.id, node]));
  const visible = nodes.filter(node => (
    node.type !== 'promptCard'
    && !(node.parentId && allById.get(node.parentId)?.type === 'imageGroup')
  ));
  const byId = new Map(visible.map(node => [node.id, node]));
  const outgoing = new Map<string, Set<string>>(visible.map(node => [node.id, new Set()]));
  const incoming = new Map<string, Set<string>>(visible.map(node => [node.id, new Set()]));
  const neighbours = new Map<string, Set<string>>(visible.map(node => [node.id, new Set()]));

  const addArc = (sourceId: string | undefined | null, targetId: string | undefined | null) => {
    if (!sourceId || !targetId || sourceId === targetId || !byId.has(sourceId) || !byId.has(targetId)) return;
    outgoing.get(sourceId)!.add(targetId);
    incoming.get(targetId)!.add(sourceId);
    neighbours.get(sourceId)!.add(targetId);
    neighbours.get(targetId)!.add(sourceId);
  };

  for (const edge of edges) addArc(edge.source, edge.target);
  for (const node of visible) {
    const data = node.data as {
      parentId?: string;
      node?: { storyboardVideoSource?: { storyboardId?: string } };
      image?: {
        sourceInstanceId?: string | null;
        parentImageId?: string | null;
        parentGroupId?: string | null;
        cutoutSourceImageId?: string | null;
      };
    } | undefined;
    addArc(data?.parentId, node.id);
    addArc(data?.node?.storyboardVideoSource?.storyboardId, node.id);
    if (node.type === 'imageAsset') {
      addArc(
        data?.image?.parentImageId
        || data?.image?.parentGroupId
        || data?.image?.sourceInstanceId
        || data?.image?.cutoutSourceImageId,
        node.id,
      );
    }
  }

  const components: Node[][] = [];
  const seen = new Set<string>();
  for (const start of [...visible].sort(stableNodeCompare)) {
    if (seen.has(start.id)) continue;
    const stack = [start.id];
    const component: Node[] = [];
    seen.add(start.id);
    while (stack.length) {
      const id = stack.pop()!;
      const node = byId.get(id);
      if (node) component.push(node);
      for (const neighbour of neighbours.get(id) || []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        stack.push(neighbour);
      }
    }
    components.push(component.sort(stableNodeCompare));
  }

  const componentAnchor = (component: Node[]) => {
    const ids = new Set(component.map(node => node.id));
    return component
      .filter(node => ![...(incoming.get(node.id) || [])].some(id => ids.has(id)))
      .sort(stableNodeCompare)[0] || [...component].sort(stableNodeCompare)[0]!;
  };
  const connected = components
    .filter(component => component.length > 1)
    .sort((a, b) => stableNodeCompare(componentAnchor(a), componentAnchor(b)));
  const orphans = components.flatMap(component => component.length === 1 ? component : []);

  type LocalFlowBlock = {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly positions: FlowLayoutPosition[];
  };
  const blocks: LocalFlowBlock[] = [];

  for (let compIdx = 0; compIdx < connected.length; compIdx += 1) {
    const component = connected[compIdx]!;
    const ids = new Set(component.map(node => node.id));
    const indegree = new Map(component.map(node => [
      node.id,
      [...(incoming.get(node.id) || [])].filter(id => ids.has(id)).length,
    ]));
    const rank = new Map(component.map(node => [node.id, 0]));
    const ready = component.filter(node => indegree.get(node.id) === 0).sort(stableNodeCompare);
    const processed = new Set<string>();

    while (ready.length) {
      const current = ready.shift()!;
      processed.add(current.id);
      for (const targetId of outgoing.get(current.id) || []) {
        if (!ids.has(targetId)) continue;
        rank.set(targetId, Math.max(rank.get(targetId) || 0, (rank.get(current.id) || 0) + 1));
        const nextIndegree = (indegree.get(targetId) || 0) - 1;
        indegree.set(targetId, nextIndegree);
        if (nextIndegree === 0) {
          ready.push(byId.get(targetId)!);
          ready.sort(stableNodeCompare);
        }
      }
    }

    // 用户手工反接形成环时，不让整个整理失效；环内节点按当前水平顺序展开。
    const cyclic = component
      .filter(node => !processed.has(node.id))
      .sort((a, b) => a.position.x - b.position.x || stableNodeCompare(a, b));
    let cycleRank = Math.max(0, ...rank.values());
    for (const node of cyclic) {
      cycleRank += 1;
      rank.set(node.id, cycleRank);
    }

    const layers = new Map<number, Node[]>();
    for (const node of component) {
      const layer = rank.get(node.id) || 0;
      const group = layers.get(layer) || [];
      group.push(node);
      layers.set(layer, group);
    }
    const orderedLayers = [...layers.keys()].sort((a, b) => a - b);
    const placedCenterY = new Map<string, number>();
    const localPositions: FlowLayoutPosition[] = [];
    let x = 0;
    let laneHeight = 0;

    for (const layer of orderedLayers) {
      const group = layers.get(layer)!;
      const isFirstLayer = layer === orderedLayers[0];
      const monoliths = group.filter(node => sizeOf(node).height >= TALL_MONOLITH_HEIGHT);
      const compacts = group.filter(node => sizeOf(node).height < TALL_MONOLITH_HEIGHT);

      const sortSubset = (subset: Node[]) => {
        if (isFirstLayer) {
          subset.sort(stableNodeCompare);
        } else {
          const barycenter = (node: Node): number => {
            const parentYs: number[] = [];
            for (const srcId of incoming.get(node.id) || []) {
              const py = placedCenterY.get(srcId);
              if (py !== undefined) parentYs.push(py);
            }
            if (!parentYs.length) return Number.POSITIVE_INFINITY;
            return parentYs.reduce((acc, v) => acc + v, 0) / parentYs.length;
          };
          subset.sort((a, b) => barycenter(a) - barycenter(b) || stableNodeCompare(a, b));
        }
      };

      sortSubset(monoliths);
      sortSubset(compacts);

      // When a layer mixes tall monoliths (e.g. 10,000px webpages) and compact cards,
      // split them into side-by-side TOP-ALIGNED sub-columns so the webpage stays top-aligned
      // at y=0 and every tall monolith expands strictly horizontally.
      const monolithCols = monoliths.map(node => [node]);
      const subColumns: Node[][] =
        monolithCols.length > 0 && compacts.length > 0
          ? isFirstLayer
            ? [...monolithCols, compacts]
            : [compacts, ...monolithCols]
          : monolithCols.length > 0
            ? monolithCols
            : [compacts];

      for (const subCol of subColumns) {
        const colWidth = Math.max(...subCol.map(node => sizeOf(node).width));
        let y = 0;
        for (const node of subCol) {
          const size = sizeOf(node);
          localPositions.push({ id: node.id, x, y });
          placedCenterY.set(node.id, y + size.height / 2);
          y += size.height + SIBLING_GAP;
        }
        const colHeight = subCol.length > 0 ? y - SIBLING_GAP : 0;
        laneHeight = Math.max(laneHeight, colHeight);
        x += colWidth + COLUMN_GAP;
      }
    }

    blocks.push({
      id: `flow-${compIdx}`,
      width: Math.max(FALLBACK_WIDTH, x - COLUMN_GAP),
      height: Math.max(FALLBACK_HEIGHT, laneHeight),
      positions: localPositions,
    });
  }

  if (orphans.length) {
    const localOrphans: FlowLayoutPosition[] = [];
    const sortedOrphans = orphans.sort(stableNodeCompare);
    const maxItemWidth = Math.max(...sortedOrphans.map(node => sizeOf(node).width));
    const hasTallMonolith = sortedOrphans.some(
      node => sizeOf(node).height >= TALL_MONOLITH_HEIGHT,
    );
    const maxRowWidth =
      maxItemWidth >= 900
        ? Math.max(CREATION_MAX_ROW_WIDTH, maxItemWidth * 2 + ORPHAN_GAP)
        : CREATION_MAX_ROW_WIDTH;
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let countInRow = 0;
    let maxRight = 0;
    let maxBottom = 0;
    for (const node of sortedOrphans) {
      const size = sizeOf(node);
      if (
        !hasTallMonolith
        && countInRow > 0
        && (countInRow >= FLOW_STANDALONE_MAX_PER_ROW || x + size.width > maxRowWidth)
      ) {
        x = 0;
        y += rowHeight + CANVAS_GAP_Y;
        rowHeight = 0;
        countInRow = 0;
      }
      localOrphans.push({ id: node.id, x, y });
      maxRight = Math.max(maxRight, x + size.width);
      maxBottom = Math.max(maxBottom, y + size.height);
      x += size.width + ORPHAN_GAP;
      rowHeight = Math.max(rowHeight, size.height);
      countInRow += 1;
    }
    blocks.push({
      id: 'orphans',
      width: maxRight,
      height: maxBottom,
      positions: localOrphans,
    });
  }

  const blockOffsets = new Map(
    packWidescreenBlocks(blocks, {
      originX: ORIGIN_X,
      originY: ORIGIN_Y,
      gapY: LANE_GAP,
    }).map(entry => [entry.id, entry]),
  );

  const positions: FlowLayoutPosition[] = [];
  for (const block of blocks) {
    const offset = blockOffsets.get(block.id);
    if (!offset) continue;
    for (const pos of block.positions) {
      positions.push({
        id: pos.id,
        x: Math.round(offset.x + pos.x),
        y: Math.round(offset.y + pos.y),
      });
    }
  }

  return positions;
}
