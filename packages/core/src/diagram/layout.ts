import { measureTextWidth, snapGrid, wrapLabelLines } from "./measure.js";
import type {
  DiagramEdgeSpec,
  DiagramGroupSpec,
  DiagramLayout,
  DiagramNodeSpec,
  DiagramSpec,
  DiagramTreeNodeSpec,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
} from "./types.js";

const CANVAS_PAD_X = 24;
const CANVAS_PAD_Y = 20;
const MAX_ROW_WIDTH = 1040;
const STAGE_GAP_X = 22;
const STAGE_ROW_GAP_Y = 54;
const SUPPLY_GAP_Y = 28;
const GROUP_PAD_X = 20;
const GROUP_PAD_TOP = 42;
const GROUP_PAD_BOTTOM = 20;
const NODE_GAP_X_DEFAULT = 38;
const NODE_GAP_Y_DEFAULT = 22;
const SUB_LANE_GAP_Y = 44;

interface MeasuredNodeBox {
  spec: DiagramNodeSpec;
  titleLines: string[];
  subtitleLines: string[];
  w: number;
  h: number;
}

function measureNodeBox(spec: DiagramNodeSpec): MeasuredNodeBox {
  const titleSize = 13;
  const titleWeight = spec.kind === "muted" ? 500 : 600;
  const subSize = 11;

  if (spec.kind === "decision") {
    const wrapped = wrapLabelLines(spec.title, titleSize, 600, 118, 2);
    const lines = wrapped.lines.length > 0 ? wrapped.lines : [spec.title];
    const textW = wrapped.width;
    const textH = lines.length * 16;
    // Inscribed rectangle math inside a diamond: chord width at ±(textH/2 + 6) is W * (1 - (textH + 12) / H)
    const h = snapGrid(Math.max(60, Math.ceil((textH + 16) * 2.05)), 4);
    const ratio = Math.max(0.42, 1 - (textH + 12) / h);
    const w = snapGrid(Math.max(114, Math.ceil((textW + 26) / ratio)), 4);
    return { spec, titleLines: lines, subtitleLines: [], w, h };
  }

  const maxTitleW = spec.kind === "muted" ? 236 : 196;
  const wrappedTitle = wrapLabelLines(spec.title, titleSize, titleWeight, maxTitleW, 2);
  const titleLines = wrappedTitle.lines.length > 0 ? wrappedTitle.lines : [spec.title];

  const wrappedSub = spec.subtitle
    ? wrapLabelLines(spec.subtitle, subSize, 400, maxTitleW + 14, 2)
    : { lines: [], width: 0 };
  const subtitleLines = wrappedSub.lines;

  const contentW = Math.max(wrappedTitle.width, wrappedSub.width);
  const padX = spec.kind === "muted" ? 14 : 20;
  const minW = spec.kind === "muted" ? 88 : 92;
  const w = snapGrid(Math.max(minW, contentW + padX * 2), 4);

  const titleH = titleLines.length * 17;
  const subH = subtitleLines.length > 0 ? 5 + subtitleLines.length * 15 : 0;
  const padY = subtitleLines.length > 0 ? 11 : spec.kind === "muted" ? 9 : 12;
  const h = snapGrid(Math.max(subtitleLines.length > 0 ? 54 : 38, titleH + subH + padY * 2), 4);

  return { spec, titleLines, subtitleLines, w, h };
}

/** Smooth rounded polyline path with quadratic corner fillets (radius r). */
function roundedPolylinePath(points: Array<[number, number]>, radius = 14): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0]![0]} ${points[0]![1]}`;
  if (points.length === 2) {
    return `M ${points[0]![0]} ${points[0]![1]} L ${points[1]![0]} ${points[1]![1]}`;
  }
  const parts: string[] = [`M ${round1(points[0]![0])} ${round1(points[0]![1])}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.5 || len2 < 0.5) continue;
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr[0] - (v1x / len1) * r;
    const p1y = curr[1] - (v1y / len1) * r;
    const p2x = curr[0] + (v2x / len2) * r;
    const p2y = curr[1] + (v2y / len2) * r;
    parts.push(`L ${round1(p1x)} ${round1(p1y)}`);
    parts.push(`Q ${round1(curr[0])} ${round1(curr[1])} ${round1(p2x)} ${round1(p2y)}`);
  }
  const last = points[points.length - 1]!;
  parts.push(`L ${round1(last[0])} ${round1(last[1])}`);
  return parts.join(" ");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Breaks cycles via DFS so longest-path layer assignment terminates cleanly on feedback loops.
 */
function findBackEdges(
  nodeIds: readonly string[],
  edges: readonly DiagramEdgeSpec[],
): Set<DiagramEdgeSpec> {
  const nodeSet = new Set(nodeIds);
  const backEdges = new Set<DiagramEdgeSpec>();
  const adj = new Map<string, DiagramEdgeSpec[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const edge of edges) {
    if (!nodeSet.has(edge.from) || !nodeSet.has(edge.to)) continue;
    if (edge.role === "loop") {
      backEdges.add(edge);
      continue;
    }
    adj.get(edge.from)!.push(edge);
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 visiting, 2 done
  for (const id of nodeIds) state.set(id, 0);

  const dfs = (u: string) => {
    state.set(u, 1);
    for (const e of adj.get(u) ?? []) {
      const s = state.get(e.to) ?? 0;
      if (s === 1) {
        backEdges.add(e);
      } else if (s === 0) {
        dfs(e.to);
      }
    }
    state.set(u, 2);
  };

  // Start DFS from roots (in-degree 0 among non-loop edges) first so natural flow order wins.
  const inDeg = new Map<string, number>();
  for (const id of nodeIds) inDeg.set(id, 0);
  for (const edge of edges) {
    if (backEdges.has(edge) || !nodeSet.has(edge.from) || !nodeSet.has(edge.to)) continue;
    inDeg.set(edge.to, (inDeg.get(edge.to) ?? 0) + 1);
  }
  for (const id of nodeIds) {
    if ((inDeg.get(id) ?? 0) === 0 && state.get(id) === 0) dfs(id);
  }
  for (const id of nodeIds) {
    if (state.get(id) === 0) dfs(id);
  }

  return backEdges;
}

interface SubgraphLayoutResult {
  nodes: Map<string, { x: number; y: number; w: number; h: number }>;
  subLaneNodeIds: Set<string>;
  width: number;
  height: number;
  spineCenterY: number;
}

/**
 * Layouts a group's nodes (or an entire ungrouped graph) using:
 * - Topological longest-path layering (ignoring back-edges)
 * - Barycenter ordering to reduce edge crossings
 * - Column width equalization for Swiss alignment
 * - Dynamic edge-label-aware column gaps
 * - Dedicated tucked sub-lane below the spine for dashed recovery / fallback / loop nodes
 */
function layoutSubgraph(
  nodeSpecs: readonly DiagramNodeSpec[],
  measured: ReadonlyMap<string, MeasuredNodeBox>,
  allEdges: readonly DiagramEdgeSpec[],
  direction: "LR" | "TD",
  isSupplyLane: boolean,
): SubgraphLayoutResult {
  const nodeMap = new Map<string, DiagramNodeSpec>();
  for (const n of nodeSpecs) nodeMap.set(n.id, n);
  const ids = nodeSpecs.map((n) => n.id);
  const idSet = new Set(ids);

  // Supply bar: crisp horizontal single-row strip of chips
  if (isSupplyLane) {
    const gap = 12;
    const maxH = nodeSpecs.reduce((acc, n) => Math.max(acc, measured.get(n.id)!.h), 36);
    let cursorX = 0;
    const placed = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const n of nodeSpecs) {
      const box = measured.get(n.id)!;
      placed.set(n.id, {
        x: cursorX,
        y: Math.round((maxH - box.h) / 2),
        w: box.w,
        h: box.h,
      });
      cursorX += box.w + gap;
    }
    const width = Math.max(0, cursorX - gap);
    return {
      nodes: placed,
      subLaneNodeIds: new Set(),
      width,
      height: maxH,
      spineCenterY: maxH / 2,
    };
  }

  const localEdges = allEdges.filter((e) => idSet.has(e.from) && idSet.has(e.to));
  const incomingByNode = new Map<string, DiagramEdgeSpec[]>();
  const outgoingByNode = new Map<string, DiagramEdgeSpec[]>();
  for (const id of ids) {
    incomingByNode.set(id, []);
    outgoingByNode.set(id, []);
  }
  for (const e of localEdges) {
    incomingByNode.get(e.to)!.push(e);
    outgoingByNode.get(e.from)!.push(e);
  }

  // Identify tucked sub-lane nodes (only in LR flow/architecture where a horizontal spine exists)
  const subLaneIds = new Set<string>();
  if (direction === "LR" && nodeSpecs.length >= 3) {
    for (const n of nodeSpecs) {
      if (n.lane === "sub") {
        subLaneIds.add(n.id);
        continue;
      }
      if (n.kind !== "muted") continue;
      const inc = incomingByNode.get(n.id) ?? [];
      const out = outgoingByNode.get(n.id) ?? [];
      if (inc.length === 0) continue;
      const allIncomingAux = inc.every((e) => {
        const src = nodeMap.get(e.from);
        return e.style === "dashed" || e.role === "loop" || src?.kind === "decision";
      });
      const outGoesBackOrSingle =
        out.length === 0 ||
        (out.length === 1 && (out[0]!.style === "dashed" || out[0]!.role === "loop"));
      if (allIncomingAux && outGoesBackOrSingle) {
        subLaneIds.add(n.id);
      }
    }
  }

  const mainIds = ids.filter((id) => !subLaneIds.has(id));
  const mainIdSet = new Set(mainIds);
  const mainEdges = localEdges.filter((e) => mainIdSet.has(e.from) && mainIdSet.has(e.to));
  const backEdges = findBackEdges(mainIds, mainEdges);
  const dagEdges = mainEdges.filter((e) => !backEdges.has(e));

  // Longest-path layer assignment on DAG
  const layerById = new Map<string, number>();
  for (const id of mainIds) layerById.set(id, 0);
  for (let pass = 0; pass < mainIds.length; pass += 1) {
    let changed = false;
    for (const e of dagEdges) {
      const nextLayer = (layerById.get(e.from) ?? 0) + 1;
      if (nextLayer > (layerById.get(e.to) ?? 0)) {
        layerById.set(e.to, nextLayer);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const maxLayer = mainIds.reduce((acc, id) => Math.max(acc, layerById.get(id) ?? 0), 0);
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of mainIds) {
    layers[layerById.get(id) ?? 0]!.push(id);
  }

  // Two-pass barycenter crossing reduction (preserving input order as tie-breaker)
  const indexInInput = new Map<string, number>();
  mainIds.forEach((id, idx) => indexInInput.set(id, idx));
  for (let iter = 0; iter < 2; iter += 1) {
    for (let l = 1; l < layers.length; l += 1) {
      const prevRank = new Map<string, number>();
      layers[l - 1]!.forEach((id, idx) => prevRank.set(id, idx));
      layers[l]!.sort((a, b) => {
        const aPreds = dagEdges.filter((e) => e.to === a && prevRank.has(e.from));
        const bPreds = dagEdges.filter((e) => e.to === b && prevRank.has(e.from));
        const aScore =
          aPreds.length > 0
            ? aPreds.reduce((s, e) => s + prevRank.get(e.from)!, 0) / aPreds.length
            : (indexInInput.get(a) ?? 0);
        const bScore =
          bPreds.length > 0
            ? bPreds.reduce((s, e) => s + prevRank.get(e.from)!, 0) / bPreds.length
            : (indexInInput.get(b) ?? 0);
        if (Math.abs(aScore - bScore) > 0.01) return aScore - bScore;
        return (indexInInput.get(a) ?? 0) - (indexInInput.get(b) ?? 0);
      });
    }
  }

  const placed = new Map<string, { x: number; y: number; w: number; h: number }>();

  if (direction === "TD") {
    // Top-down layered placement
    const rowHeights: number[] = [];
    const rowWidths: number[] = [];
    for (let l = 0; l < layers.length; l += 1) {
      const row = layers[l]!;
      const maxH = row.reduce((acc, id) => Math.max(acc, measured.get(id)!.h), 42);
      rowHeights.push(maxH);
      const totalW =
        row.reduce((acc, id) => acc + measured.get(id)!.w, 0) +
        Math.max(0, row.length - 1) * NODE_GAP_X_DEFAULT;
      rowWidths.push(totalW);
    }
    const maxW = Math.max(...rowWidths, 0);
    let cursorY = 0;
    for (let l = 0; l < layers.length; l += 1) {
      const row = layers[l]!;
      const rowH = rowHeights[l]!;
      let cursorX = Math.round((maxW - rowWidths[l]!) / 2);
      for (const id of row) {
        const box = measured.get(id)!;
        placed.set(id, {
          x: cursorX,
          y: cursorY + Math.round((rowH - box.h) / 2),
          w: box.w,
          h: box.h,
        });
        cursorX += box.w + NODE_GAP_X_DEFAULT;
      }
      // Dynamic vertical gap if edges between layer l and l+1 carry labels
      const hasLabeledEdge = dagEdges.some(
        (e) =>
          (layerById.get(e.from) ?? -1) === l && (layerById.get(e.to) ?? -1) === l + 1 && e.label,
      );
      cursorY += rowH + (hasLabeledEdge ? 54 : 38);
    }
    const height = Math.max(0, cursorY - (dagEdges.some((e) => e.label) ? 54 : 38));
    // Recompute exact bounding box
    let maxY = 0;
    for (const r of placed.values()) maxY = Math.max(maxY, r.y + r.h);
    return {
      nodes: placed,
      subLaneNodeIds: new Set(),
      width: maxW,
      height: Math.max(height, maxY),
      spineCenterY: maxY / 2,
    };
  }

  // LR placement: equalize widths within multi-node columns & compute dynamic label-aware column gaps
  const colWidths: number[] = [];
  const colHeights: number[] = [];
  for (let l = 0; l < layers.length; l += 1) {
    const col = layers[l]!;
    const maxW = col.reduce((acc, id) => Math.max(acc, measured.get(id)!.w), 92);
    colWidths.push(maxW);
    const totalH =
      col.reduce((acc, id) => acc + measured.get(id)!.h, 0) +
      Math.max(0, col.length - 1) * NODE_GAP_Y_DEFAULT;
    colHeights.push(totalH);
  }

  const maxMainH = Math.max(...colHeights, 44);
  const spineCenterY = Math.round(maxMainH / 2);

  let cursorX = 0;
  for (let l = 0; l < layers.length; l += 1) {
    const col = layers[l]!;
    const colW = colWidths[l]!;
    const colH = colHeights[l]!;
    const equalizeW = col.length > 1;
    let cursorY = Math.round((maxMainH - colH) / 2);

    for (const id of col) {
      const box = measured.get(id)!;
      const w = equalizeW && box.spec.kind !== "decision" ? colW : box.w;
      const x = cursorX + Math.round((colW - w) / 2);
      placed.set(id, { x, y: cursorY, w, h: box.h });
      cursorY += box.h + NODE_GAP_Y_DEFAULT;
    }

    // Dynamic gap to next layer based on edge labels crossing l -> l+1
    if (l < layers.length - 1) {
      let maxLabelW = 0;
      for (const e of dagEdges) {
        if (
          (layerById.get(e.from) ?? -1) === l &&
          (layerById.get(e.to) ?? -1) === l + 1 &&
          e.label
        ) {
          maxLabelW = Math.max(maxLabelW, measureTextWidth(e.label, 11, 400));
        }
      }
      const gapX =
        maxLabelW > 0
          ? Math.max(NODE_GAP_X_DEFAULT + 12, snapGrid(maxLabelW + 40, 4))
          : NODE_GAP_X_DEFAULT;
      cursorX += colW + gapX;
    } else {
      cursorX += colW;
    }
  }

  // Place tucked sub-lane nodes cleanly underneath the main spine
  if (subLaneIds.size > 0) {
    const subNodes = ids.filter((id) => subLaneIds.has(id));
    const desired: Array<{ id: string; desiredCx: number; w: number; h: number }> = [];
    for (const id of subNodes) {
      const box = measured.get(id)!;
      const inc = incomingByNode.get(id) ?? [];
      const out = outgoingByNode.get(id) ?? [];
      const incRects = inc
        .map((e) => placed.get(e.from))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      const outRects = out
        .map((e) => placed.get(e.to))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      const incCx =
        incRects.length > 0
          ? incRects.reduce((s, r) => s + r.x + r.w / 2, 0) / incRects.length
          : undefined;
      const outCx =
        outRects.length > 0
          ? outRects.reduce((s, r) => s + r.x + r.w / 2, 0) / outRects.length
          : undefined;

      // Forward bypass from a decision node (e.g. 场合明确? -> 最多追问一轮 -> 冻结大纲):
      // align directly underneath the decision so the downward dashed arrow drops straight & clean.
      const isForwardBypass =
        incCx !== undefined &&
        outCx !== undefined &&
        outCx > incCx + 12 &&
        inc.some((e) => nodeMap.get(e.from)?.kind === "decision") &&
        !inc.some((e) => e.role === "loop") &&
        !out.some((e) => e.role === "loop");

      let desiredCx: number;
      if (isForwardBypass && incCx !== undefined) {
        desiredCx = incCx;
      } else if (incCx !== undefined && outCx !== undefined) {
        desiredCx = (incCx + outCx) / 2;
      } else if (incCx !== undefined) {
        desiredCx = incCx;
      } else if (outCx !== undefined) {
        desiredCx = outCx;
      } else {
        desiredCx = cursorX / 2;
      }
      desired.push({ id, desiredCx, w: box.w, h: box.h });
    }
    desired.sort((a, b) => a.desiredCx - b.desiredCx);

    const subY = maxMainH + SUB_LANE_GAP_Y;
    let prevRight = -Infinity;
    for (const item of desired) {
      let x = Math.round(item.desiredCx - item.w / 2);
      if (x < prevRight + 24) x = prevRight + 24;
      placed.set(item.id, { x, y: subY, w: item.w, h: item.h });
      prevRight = x + item.w;
    }

    // Normalize if any sub-lane node extended left of x=0
    let minX = 0;
    for (const r of placed.values()) minX = Math.min(minX, r.x);
    if (minX < 0) {
      for (const r of placed.values()) r.x -= minX;
    }
  }

  let totalW = 0;
  let totalH = 0;
  for (const r of placed.values()) {
    totalW = Math.max(totalW, r.x + r.w);
    totalH = Math.max(totalH, r.y + r.h);
  }

  return {
    nodes: placed,
    subLaneNodeIds: subLaneIds,
    width: totalW,
    height: totalH,
    spineCenterY,
  };
}

function measureTreeNodeBox(node: DiagramTreeNodeSpec, depth: number): MeasuredNodeBox {
  if (depth === 0) {
    // Obsidian root anchor: bold, spacious, unmistakable hierarchy
    const wrappedTitle = wrapLabelLines(node.title, 13.5, 600, 184, 2);
    const titleLines = wrappedTitle.lines.length > 0 ? wrappedTitle.lines : [node.title];
    const wrappedSub = node.subtitle
      ? wrapLabelLines(node.subtitle, 11, 400, 192, 2)
      : { lines: [], width: 0 };
    const contentW = Math.max(wrappedTitle.width, wrappedSub.width);
    const w = snapGrid(Math.max(112, contentW + 40), 4);
    const titleH = titleLines.length * 18;
    const subH = wrappedSub.lines.length > 0 ? 4 + wrappedSub.lines.length * 15 : 0;
    const h = snapGrid(Math.max(wrappedSub.lines.length > 0 ? 56 : 42, titleH + subH + 22), 4);
    return {
      spec: { id: node.id, title: node.title, subtitle: node.subtitle, kind: node.kind ?? "focus" },
      titleLines,
      subtitleLines: wrappedSub.lines,
      w,
      h,
    };
  }

  if (depth === 1) {
    // Elevated floating white branch card
    const wrappedTitle = wrapLabelLines(node.title, 13, 600, 176, 2);
    const titleLines = wrappedTitle.lines.length > 0 ? wrappedTitle.lines : [node.title];
    const wrappedSub = node.subtitle
      ? wrapLabelLines(node.subtitle, 11, 400, 184, 2)
      : { lines: [], width: 0 };
    const contentW = Math.max(wrappedTitle.width, wrappedSub.width);
    const w = snapGrid(Math.max(100, contentW + 36), 4);
    const titleH = titleLines.length * 17;
    const subH = wrappedSub.lines.length > 0 ? 4 + wrappedSub.lines.length * 14 : 0;
    const h = snapGrid(Math.max(wrappedSub.lines.length > 0 ? 50 : 38, titleH + subH + 18), 4);
    return {
      spec: {
        id: node.id,
        title: node.title,
        subtitle: node.subtitle,
        kind: node.kind ?? "default",
      },
      titleLines,
      subtitleLines: wrappedSub.lines,
      w,
      h,
    };
  }

  // Depth 2+: airy, compact left-aligned typographic leaf pill
  const wrappedTitle = wrapLabelLines(node.title, 12.5, 450, 224, 2);
  const titleLines = wrappedTitle.lines.length > 0 ? wrappedTitle.lines : [node.title];
  const wrappedSub = node.subtitle
    ? wrapLabelLines(node.subtitle, 10.5, 400, 224, 1)
    : { lines: [], width: 0 };
  const contentW = Math.max(wrappedTitle.width, wrappedSub.width);
  // Extra 10px on left for the delicate leading dot
  const w = snapGrid(Math.max(76, contentW + 34), 4);
  const titleH = titleLines.length * 16;
  const subH = wrappedSub.lines.length > 0 ? 3 + wrappedSub.lines.length * 14 : 0;
  const h = snapGrid(Math.max(wrappedSub.lines.length > 0 ? 44 : 32, titleH + subH + 14), 4);
  return {
    spec: { id: node.id, title: node.title, subtitle: node.subtitle, kind: node.kind ?? "muted" },
    titleLines,
    subtitleLines: wrappedSub.lines,
    w,
    h,
  };
}

/** Layouts a balanced horizontal or top-down editorial tidy tree (`type: "tree"`). */
function layoutTreeDiagram(spec: DiagramSpec): DiagramLayout {
  const root = spec.root!;
  const isTD = spec.direction === "TD";
  const measuredNodes = new Map<
    string,
    { node: DiagramTreeNodeSpec; box: MeasuredNodeBox; depth: number }
  >();

  const measureRec = (node: DiagramTreeNodeSpec, depth: number) => {
    const box = measureTreeNodeBox(node, depth);
    measuredNodes.set(node.id, { node, box, depth });
    for (const child of node.children) measureRec(child, depth + 1);
  };
  measureRec(root, 0);

  const nodes: PositionedNode[] = [];
  const edges: PositionedEdge[] = [];
  const posById = new Map<string, PositionedNode>();

  if (!isTD) {
    // Gestalt proximity: tight inside leaf clusters (9px), generous breathing room between branch clusters (26px)
    const leafGapY = 9;
    const branchClusterGapY = 26;
    const gapForDepth = (parentDepth: number) => (parentDepth === 0 ? branchClusterGapY : leafGapY);
    const colGapX = (depth: number) => (depth === 0 ? 54 : 44);

    const colMaxW = new Map<number, number>();
    for (const { box, depth } of measuredNodes.values()) {
      colMaxW.set(depth, Math.max(colMaxW.get(depth) ?? 0, box.w));
    }
    const colX = new Map<number, number>();
    let xAcc = CANVAS_PAD_X;
    const maxDepth = Math.max(...Array.from(colMaxW.keys()), 0);
    for (let d = 0; d <= maxDepth; d += 1) {
      colX.set(d, xAcc);
      xAcc += (colMaxW.get(d) ?? 116) + colGapX(d);
    }

    const subtreeH = new Map<string, number>();
    const calcHeight = (node: DiagramTreeNodeSpec, depth: number): number => {
      const box = measuredNodes.get(node.id)!.box;
      if (node.children.length === 0) {
        subtreeH.set(node.id, box.h);
        return box.h;
      }
      const gap = gapForDepth(depth);
      const childrenTotal =
        node.children.reduce((acc, c) => acc + calcHeight(c, depth + 1), 0) +
        (node.children.length - 1) * gap;
      const h = Math.max(box.h, childrenTotal);
      subtreeH.set(node.id, h);
      return h;
    };
    const totalH = calcHeight(root, 0);

    const placeRec = (node: DiagramTreeNodeSpec, topY: number) => {
      const { box, depth } = measuredNodes.get(node.id)!;
      const subH = subtreeH.get(node.id)!;
      const x = colX.get(depth)!;
      // Equalize widths for internal branch columns (depths 1..maxDepth-1) so outgoing Bezier stems align cleanly
      const w = depth > 0 && depth < maxDepth ? (colMaxW.get(depth) ?? box.w) : box.w;
      const y = Math.round(topY + (subH - box.h) / 2);
      const placedNode: PositionedNode = {
        id: node.id,
        title: node.title,
        ...(node.subtitle ? { subtitle: node.subtitle } : {}),
        titleLines: box.titleLines,
        subtitleLines: box.subtitleLines,
        kind: box.spec.kind,
        depth,
        x,
        y,
        w,
        h: box.h,
        cx: x + w / 2,
        cy: y + box.h / 2,
      };
      nodes.push(placedNode);
      posById.set(node.id, placedNode);

      if (node.children.length > 0) {
        const gap = gapForDepth(depth);
        const childrenTotal =
          node.children.reduce((acc, c) => acc + subtreeH.get(c.id)!, 0) +
          (node.children.length - 1) * gap;
        let childY = topY + (subH - childrenTotal) / 2;
        for (const child of node.children) {
          placeRec(child, childY);
          const childPos = posById.get(child.id)!;
          const x1 = placedNode.x + placedNode.w;
          const y1 = placedNode.cy;
          const x2 = childPos.x;
          const y2 = childPos.cy;
          const span = x2 - x1;
          const c1x = round1(x1 + span * 0.48);
          const c2x = round1(x2 - span * 0.52);
          edges.push({
            id: `te-${node.id}-${child.id}`,
            from: node.id,
            to: child.id,
            style: "solid",
            emphasis: depth === 0 ? "spine" : "normal",
            role: "flow",
            path: `M ${round1(x1)} ${round1(y1)} C ${c1x} ${round1(y1)}, ${c2x} ${round1(y2)}, ${round1(x2)} ${round1(y2)}`,
            points: [
              [x1, y1],
              [x2, y2],
            ],
            routeKind: "curve",
            srcConn: [1, 0.5],
            dstConn: [0, 0.5],
          });
          childY += subtreeH.get(child.id)! + gap;
        }
      }
    };

    placeRec(root, CANVAS_PAD_Y);

    let maxX = 0;
    let maxY = totalH + CANVAS_PAD_Y;
    for (const n of nodes) {
      maxX = Math.max(maxX, n.x + n.w);
      maxY = Math.max(maxY, n.y + n.h);
    }

    return {
      type: "tree",
      ...(spec.title ? { title: spec.title } : {}),
      direction: "LR",
      width: Math.ceil(maxX + CANVAS_PAD_X),
      height: Math.ceil(maxY + CANVAS_PAD_Y),
      groups: [],
      nodes,
      edges,
      root,
    };
  }

  // Top-down TD org-chart tidy tree
  const gapX = 20;
  const gapY = 48;
  const rowMaxH = new Map<number, number>();
  for (const { box, depth } of measuredNodes.values()) {
    rowMaxH.set(depth, Math.max(rowMaxH.get(depth) ?? 0, box.h));
  }
  const rowY = new Map<number, number>();
  let yAcc = CANVAS_PAD_Y;
  const maxDepth = Math.max(...Array.from(rowMaxH.keys()), 0);
  for (let d = 0; d <= maxDepth; d += 1) {
    rowY.set(d, yAcc);
    yAcc += (rowMaxH.get(d) ?? 46) + gapY;
  }

  const subtreeW = new Map<string, number>();
  const calcWidth = (node: DiagramTreeNodeSpec): number => {
    const box = measuredNodes.get(node.id)!.box;
    if (node.children.length === 0) {
      subtreeW.set(node.id, box.w);
      return box.w;
    }
    const childrenTotal =
      node.children.reduce((acc, c) => acc + calcWidth(c), 0) + (node.children.length - 1) * gapX;
    const w = Math.max(box.w, childrenTotal);
    subtreeW.set(node.id, w);
    return w;
  };
  calcWidth(root);

  const placeRecTD = (node: DiagramTreeNodeSpec, leftX: number) => {
    const { box, depth } = measuredNodes.get(node.id)!;
    const subW = subtreeW.get(node.id)!;
    const x = Math.round(leftX + (subW - box.w) / 2);
    const y = rowY.get(depth)!;
    const placedNode: PositionedNode = {
      id: node.id,
      title: node.title,
      ...(node.subtitle ? { subtitle: node.subtitle } : {}),
      titleLines: box.titleLines,
      subtitleLines: box.subtitleLines,
      kind: box.spec.kind,
      depth,
      x,
      y,
      w: box.w,
      h: box.h,
      cx: x + box.w / 2,
      cy: y + box.h / 2,
    };
    nodes.push(placedNode);
    posById.set(node.id, placedNode);

    if (node.children.length > 0) {
      const childrenTotal =
        node.children.reduce((acc, c) => acc + subtreeW.get(c.id)!, 0) +
        (node.children.length - 1) * gapX;
      let childX = leftX + (subW - childrenTotal) / 2;
      for (const child of node.children) {
        placeRecTD(child, childX);
        const childPos = posById.get(child.id)!;
        const x1 = placedNode.cx;
        const y1 = placedNode.y + placedNode.h;
        const x2 = childPos.cx;
        const y2 = childPos.y;
        const my = round1((y1 + y2) / 2);
        edges.push({
          id: `te-${node.id}-${child.id}`,
          from: node.id,
          to: child.id,
          style: "solid",
          emphasis: depth === 0 ? "spine" : "normal",
          role: "flow",
          path: `M ${round1(x1)} ${round1(y1)} C ${round1(x1)} ${my}, ${round1(x2)} ${my}, ${round1(x2)} ${round1(y2)}`,
          points: [
            [x1, y1],
            [x2, y2],
          ],
          routeKind: "curve",
          srcConn: [0.5, 1],
          dstConn: [0.5, 0],
        });
        childX += subtreeW.get(child.id)! + gapX;
      }
    }
  };

  placeRecTD(root, CANVAS_PAD_X);

  let maxX = 0;
  let maxY = 0;
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }

  return {
    type: "tree",
    ...(spec.title ? { title: spec.title } : {}),
    direction: "TD",
    width: Math.ceil(maxX + CANVAS_PAD_X),
    height: Math.ceil(maxY + CANVAS_PAD_Y),
    groups: [],
    nodes,
    edges,
    root,
  };
}

/**
 * Layouts flow and multi-stage architecture diagrams with:
 * - Top supply bands docked above their target stage(s)
 * - Auto-wrapped multi-row stage containers with row-level height equalization
 * - Tucked feedback/exception sub-lanes below horizontal spines
 * - Obstacle-free rounded corridor buses, multi-feeder port spreading, and white-halo edge labels
 */
function layoutGraphDiagram(spec: DiagramSpec): DiagramLayout {
  const measured = new Map<string, MeasuredNodeBox>();
  for (const n of spec.nodes) measured.set(n.id, measureNodeBox(n));

  const positionedGroups: PositionedGroup[] = [];
  const positionedNodesMap = new Map<string, PositionedNode>();
  const allSubLaneIds = new Set<string>();
  const groupRowIndex = new Map<string, number>();
  const rowBounds = new Map<number, { top: number; bottom: number; left: number; right: number }>();

  const hasGroups = spec.groups.length > 0;

  if (!hasGroups) {
    const sub = layoutSubgraph(spec.nodes, measured, spec.edges, spec.direction, false);
    for (const id of sub.subLaneNodeIds) allSubLaneIds.add(id);

    // Auto-wrap overly wide ungrouped LR flows (> 880px, e.g. 5+ sequential steps) into 2 crisp
    // balanced rows so typography stays 1:1 readable inside a ~660px chat bubble.
    const canWrapUngrouped =
      spec.direction === "LR" &&
      sub.width > 880 &&
      spec.nodes.length >= 4 &&
      sub.subLaneNodeIds.size === 0;

    if (canWrapUngrouped) {
      const sortedNodes = [...spec.nodes].sort((a, b) => {
        const ra = sub.nodes.get(a.id)!;
        const rb = sub.nodes.get(b.id)!;
        return ra.x - rb.x || ra.y - rb.y;
      });
      const splitIdx = Math.ceil(sortedNodes.length / 2);
      const row1Specs = sortedNodes.slice(0, splitIdx);
      const row2Specs = sortedNodes.slice(splitIdx);
      const sub1 = layoutSubgraph(row1Specs, measured, spec.edges, "LR", false);
      const sub2 = layoutSubgraph(row2Specs, measured, spec.edges, "LR", false);
      const row2Y = CANVAS_PAD_Y + sub1.height + STAGE_ROW_GAP_Y;

      for (const n of row1Specs) {
        const r = sub1.nodes.get(n.id)!;
        const box = measured.get(n.id)!;
        const x = CANVAS_PAD_X + r.x;
        const y = CANVAS_PAD_Y + r.y;
        positionedNodesMap.set(n.id, {
          id: n.id,
          title: n.title,
          ...(n.subtitle ? { subtitle: n.subtitle } : {}),
          titleLines: box.titleLines,
          subtitleLines: box.subtitleLines,
          group: "__row0",
          kind: n.kind,
          x,
          y,
          w: r.w,
          h: r.h,
          cx: x + r.w / 2,
          cy: y + r.h / 2,
        });
      }
      for (const n of row2Specs) {
        const r = sub2.nodes.get(n.id)!;
        const box = measured.get(n.id)!;
        const x = CANVAS_PAD_X + r.x;
        const y = row2Y + r.y;
        positionedNodesMap.set(n.id, {
          id: n.id,
          title: n.title,
          ...(n.subtitle ? { subtitle: n.subtitle } : {}),
          titleLines: box.titleLines,
          subtitleLines: box.subtitleLines,
          group: "__row1",
          kind: n.kind,
          x,
          y,
          w: r.w,
          h: r.h,
          cx: x + r.w / 2,
          cy: y + r.h / 2,
        });
      }
      groupRowIndex.set("__row0", 0);
      groupRowIndex.set("__row1", 1);
      rowBounds.set(0, {
        top: CANVAS_PAD_Y,
        bottom: CANVAS_PAD_Y + sub1.height,
        left: CANVAS_PAD_X,
        right: CANVAS_PAD_X + sub1.width,
      });
      rowBounds.set(1, {
        top: row2Y,
        bottom: row2Y + sub2.height,
        left: CANVAS_PAD_X,
        right: CANVAS_PAD_X + sub2.width,
      });
    } else {
      for (const n of spec.nodes) {
        const r = sub.nodes.get(n.id)!;
        const box = measured.get(n.id)!;
        const x = CANVAS_PAD_X + r.x;
        const y = CANVAS_PAD_Y + r.y;
        positionedNodesMap.set(n.id, {
          id: n.id,
          title: n.title,
          ...(n.subtitle ? { subtitle: n.subtitle } : {}),
          titleLines: box.titleLines,
          subtitleLines: box.subtitleLines,
          kind: n.kind,
          x,
          y,
          w: r.w,
          h: r.h,
          cx: x + r.w / 2,
          cy: y + r.h / 2,
        });
      }
      rowBounds.set(0, {
        top: CANVAS_PAD_Y,
        bottom: CANVAS_PAD_Y + sub.height,
        left: CANVAS_PAD_X,
        right: CANVAS_PAD_X + sub.width,
      });
    }
  } else {
    // Partition nodes by group
    const nodesByGroup = new Map<string, DiagramNodeSpec[]>();
    for (const g of spec.groups) nodesByGroup.set(g.id, []);
    const ungroupedNodes: DiagramNodeSpec[] = [];
    for (const n of spec.nodes) {
      if (n.group && nodesByGroup.has(n.group)) {
        nodesByGroup.get(n.group)!.push(n);
      } else {
        ungroupedNodes.push(n);
      }
    }

    // If there are stray ungrouped nodes alongside groups, create an implicit stage for them
    const workingGroups: DiagramGroupSpec[] = [...spec.groups];
    if (ungroupedNodes.length > 0) {
      const implicitId = "__ungrouped";
      workingGroups.push({ id: implicitId, title: "", variant: "stage" });
      nodesByGroup.set(implicitId, ungroupedNodes);
    }

    const supplyGroups = workingGroups.filter(
      (g) => g.variant === "supply" && (nodesByGroup.get(g.id)?.length ?? 0) > 0,
    );
    const stageGroups = workingGroups.filter(
      (g) => g.variant !== "supply" && (nodesByGroup.get(g.id)?.length ?? 0) > 0,
    );

    // Pre-layout every group locally
    const localLayouts = new Map<
      string,
      { group: DiagramGroupSpec; sub: SubgraphLayoutResult; w: number; h: number }
    >();
    for (const g of [...supplyGroups, ...stageGroups]) {
      const gNodes = nodesByGroup.get(g.id) ?? [];
      const isSupply = g.variant === "supply";
      const sub = layoutSubgraph(gNodes, measured, spec.edges, spec.direction, isSupply);
      const titleW = g.title ? measureTextWidth(g.title, 12, 500) + GROUP_PAD_X * 2 : 0;
      const padTop = g.title ? GROUP_PAD_TOP : GROUP_PAD_BOTTOM;
      const w = snapGrid(Math.max(sub.width + GROUP_PAD_X * 2, titleW), 4);
      const h = snapGrid(sub.height + padTop + GROUP_PAD_BOTTOM, 4);
      for (const id of sub.subLaneNodeIds) allSubLaneIds.add(id);
      localLayouts.set(g.id, { group: g, sub, w, h });
    }

    // Pack stage groups into visual rows
    const stageRows: DiagramGroupSpec[][] = [];
    const hasExplicitRows = stageGroups.some((g) => g.row !== undefined);
    if (hasExplicitRows) {
      const byRow = new Map<number, DiagramGroupSpec[]>();
      for (const g of stageGroups) {
        const r = g.row ?? 1;
        const arr = byRow.get(r) ?? [];
        arr.push(g);
        byRow.set(r, arr);
      }
      const sortedKeys = Array.from(byRow.keys()).sort((a, b) => a - b);
      for (const key of sortedKeys) stageRows.push(byRow.get(key)!);
    } else if (spec.direction === "TD") {
      for (const g of stageGroups) stageRows.push([g]);
    } else {
      let currentRow: DiagramGroupSpec[] = [];
      let currentW = 0;
      for (const g of stageGroups) {
        const gw = localLayouts.get(g.id)!.w;
        const projected = currentRow.length === 0 ? gw : currentW + STAGE_GAP_X + gw;
        if (currentRow.length > 0 && projected > MAX_ROW_WIDTH) {
          stageRows.push(currentRow);
          currentRow = [g];
          currentW = gw;
        } else {
          currentRow.push(g);
          currentW = projected;
        }
      }
      if (currentRow.length > 0) stageRows.push(currentRow);
    }

    // Determine supply lane height (placed at the top if any supply groups exist)
    const supplyLaneH =
      supplyGroups.length > 0 ? Math.max(...supplyGroups.map((g) => localLayouts.get(g.id)!.h)) : 0;
    const stagesStartY = CANVAS_PAD_Y + (supplyLaneH > 0 ? supplyLaneH + SUPPLY_GAP_Y : 0);

    // Measure max row width (also accounting for supply lane anchored to the last stage of row 0)
    const rowNaturalWidths = stageRows.map((row) =>
      row.reduce((acc, g, idx) => acc + localLayouts.get(g.id)!.w + (idx > 0 ? STAGE_GAP_X : 0), 0),
    );
    const maxStageRowW = Math.max(...rowNaturalWidths, 0);

    // Place stage rows with aligned right edges and aligned horizontal spine baselines
    const placedGroupMap = new Map<string, PositionedGroup>();
    let cursorY = stagesStartY;

    stageRows.forEach((row, rowIdx) => {
      // Align main spines vertically across stages in the same row!
      const maxAboveSpine = Math.max(
        ...row.map((g) => {
          const info = localLayouts.get(g.id)!;
          const padTop = g.title ? GROUP_PAD_TOP : GROUP_PAD_BOTTOM;
          return padTop + info.sub.spineCenterY;
        }),
      );
      const maxBelowSpine = Math.max(
        ...row.map((g) => {
          const info = localLayouts.get(g.id)!;
          return info.sub.height - info.sub.spineCenterY + GROUP_PAD_BOTTOM;
        }),
      );
      const rowH = snapGrid(maxAboveSpine + maxBelowSpine, 4);

      const rowNaturalW = rowNaturalWidths[rowIdx] ?? 0;
      const extraRowW =
        maxStageRowW > rowNaturalW && maxStageRowW - rowNaturalW <= 300
          ? maxStageRowW - rowNaturalW
          : 0;
      let cursorX = CANVAS_PAD_X;

      row.forEach((g, idxInRow) => {
        const info = localLayouts.get(g.id)!;
        groupRowIndex.set(g.id, rowIdx);

        // Gently absorb remaining row width into the last stage so multi-row right edges align
        const bonusW = idxInRow === row.length - 1 ? extraRowW : 0;
        const containerW = info.w + bonusW;
        const innerOffsetX = Math.round((containerW - info.sub.width) / 2);
        const padTop = g.title ? GROUP_PAD_TOP : GROUP_PAD_BOTTOM;
        const targetSpineOffset = maxAboveSpine - info.sub.spineCenterY;
        const innerOffsetY = Math.max(
          padTop,
          Math.min(rowH - GROUP_PAD_BOTTOM - info.sub.height, Math.round(targetSpineOffset)),
        );

        const pg: PositionedGroup = {
          id: g.id,
          title: g.title,
          variant: g.variant,
          x: cursorX,
          y: cursorY,
          w: containerW,
          h: rowH,
          titleX: cursorX + GROUP_PAD_X,
          titleY: cursorY + 24,
        };
        positionedGroups.push(pg);
        placedGroupMap.set(g.id, pg);

        for (const n of nodesByGroup.get(g.id) ?? []) {
          const r = info.sub.nodes.get(n.id)!;
          const box = measured.get(n.id)!;
          const nx = cursorX + innerOffsetX + r.x;
          const ny = cursorY + innerOffsetY + r.y;
          positionedNodesMap.set(n.id, {
            id: n.id,
            title: n.title,
            ...(n.subtitle ? { subtitle: n.subtitle } : {}),
            titleLines: box.titleLines,
            subtitleLines: box.subtitleLines,
            group: g.id === "__ungrouped" ? undefined : g.id,
            kind: n.kind,
            x: nx,
            y: ny,
            w: r.w,
            h: r.h,
            cx: nx + r.w / 2,
            cy: ny + r.h / 2,
          });
        }

        cursorX += containerW + STAGE_GAP_X;
      });

      const rowRight = Math.max(CANVAS_PAD_X, cursorX - STAGE_GAP_X);
      rowBounds.set(rowIdx, {
        top: cursorY,
        bottom: cursorY + rowH,
        left: CANVAS_PAD_X,
        right: rowRight,
      });
      cursorY += rowH + STAGE_ROW_GAP_Y;
    });

    // Place supply groups cleanly above their downstream target stage(s)
    if (supplyGroups.length > 0) {
      const supplyDesired = supplyGroups.map((sg) => {
        const info = localLayouts.get(sg.id)!;
        const sgNodeIds = new Set((nodesByGroup.get(sg.id) ?? []).map((n) => n.id));
        const targetGroups = new Set<string>();
        const targetNodeXs: number[] = [];
        for (const e of spec.edges) {
          if (sgNodeIds.has(e.from)) {
            const dst = positionedNodesMap.get(e.to);
            if (dst) {
              targetNodeXs.push(dst.cx);
              if (dst.group) targetGroups.add(dst.group);
            }
          }
        }
        let targetLeft = CANVAS_PAD_X;
        let targetRight = CANVAS_PAD_X + info.w;
        if (targetGroups.size === 1) {
          const tg = placedGroupMap.get(Array.from(targetGroups)[0]!);
          if (tg) {
            targetLeft = tg.x;
            targetRight = tg.x + tg.w;
          }
        } else if (targetNodeXs.length > 0) {
          const minT = Math.min(...targetNodeXs);
          const maxT = Math.max(...targetNodeXs);
          const midT = (minT + maxT) / 2;
          targetLeft = Math.max(CANVAS_PAD_X, Math.round(midT - info.w / 2));
          targetRight = targetLeft + info.w;
        }
        // Align flush with target stage right edge if supply is slightly wider than target stage
        let desiredX = targetLeft;
        let containerW = info.w;
        if (targetGroups.size === 1) {
          if (targetRight - targetLeft >= info.w) {
            containerW = targetRight - targetLeft;
          } else {
            // Keep right edge flush with targetRight so canvas silhouette stays crisp
            desiredX = Math.max(CANVAS_PAD_X, targetRight - info.w);
          }
        }
        return { sg, info, desiredX, containerW };
      });

      supplyDesired.sort((a, b) => a.desiredX - b.desiredX);
      let prevSupplyRight = CANVAS_PAD_X - STAGE_GAP_X;

      for (const item of supplyDesired) {
        const { sg, info, containerW } = item;
        const x = Math.max(CANVAS_PAD_X, Math.max(item.desiredX, prevSupplyRight + STAGE_GAP_X));
        const y = CANVAS_PAD_Y;
        const padTop = sg.title ? GROUP_PAD_TOP : GROUP_PAD_BOTTOM;
        const innerOffsetY =
          padTop + Math.round((supplyLaneH - padTop - GROUP_PAD_BOTTOM - info.sub.height) / 2);

        // Spread supply nodes across container width neatly if container was widened to match target stage
        const sgNodes = nodesByGroup.get(sg.id) ?? [];
        const extraSpace = Math.max(0, containerW - GROUP_PAD_X * 2 - info.sub.width);
        const distributedGap =
          sgNodes.length > 1 ? Math.min(36, Math.floor(extraSpace / (sgNodes.length - 1))) : 0;
        const usedW = info.sub.width + distributedGap * Math.max(0, sgNodes.length - 1);
        const startInnerX = Math.round((containerW - usedW) / 2);

        const pg: PositionedGroup = {
          id: sg.id,
          title: sg.title,
          variant: "supply",
          x,
          y,
          w: containerW,
          h: supplyLaneH,
          titleX: x + GROUP_PAD_X,
          titleY: y + 24,
        };
        positionedGroups.push(pg);
        placedGroupMap.set(sg.id, pg);
        groupRowIndex.set(sg.id, -1);

        let localOffset = 0;
        sgNodes.forEach((n, idx) => {
          const r = info.sub.nodes.get(n.id)!;
          const box = measured.get(n.id)!;
          const nx = x + startInnerX + r.x + localOffset;
          const ny = y + innerOffsetY + r.y;
          positionedNodesMap.set(n.id, {
            id: n.id,
            title: n.title,
            ...(n.subtitle ? { subtitle: n.subtitle } : {}),
            titleLines: box.titleLines,
            subtitleLines: box.subtitleLines,
            group: sg.id,
            kind: n.kind,
            x: nx,
            y: ny,
            w: r.w,
            h: r.h,
            cx: nx + r.w / 2,
            cy: ny + r.h / 2,
          });
          if (idx < sgNodes.length - 1) localOffset += distributedGap;
        });

        prevSupplyRight = x + containerW;
      }
    }
  }

  // ---- Route Edges with Obstacle-Aware Craft ----
  const positionedNodes = Array.from(positionedNodesMap.values());
  const positionedEdges: PositionedEdge[] = [];

  const getNodeRow = (n: PositionedNode): number => {
    if (n.group && groupRowIndex.has(n.group)) return groupRowIndex.get(n.group)!;
    return 0;
  };

  // Pre-compute supply-feeder landing slot offsets when multiple supply edges hit the same target node
  const topFeedersByTarget = new Map<string, DiagramEdgeSpec[]>();
  for (const e of spec.edges) {
    const src = positionedNodesMap.get(e.from);
    const dst = positionedNodesMap.get(e.to);
    if (!src || !dst) continue;
    const isSupplyFeeder = e.role === "supply" || getNodeRow(src) === -1;
    if (isSupplyFeeder) {
      const list = topFeedersByTarget.get(e.to) ?? [];
      list.push(e);
      topFeedersByTarget.set(e.to, list);
    }
  }
  for (const list of topFeedersByTarget.values()) {
    list.sort(
      (a, b) =>
        (positionedNodesMap.get(a.from)?.cx ?? 0) - (positionedNodesMap.get(b.from)?.cx ?? 0),
    );
  }

  // Track right-edge corridor bus usage so multi-output wrap edges share a clean rail
  let rightCorridorRailMax = 0;
  for (const rb of rowBounds.values()) {
    rightCorridorRailMax = Math.max(rightCorridorRailMax, rb.right);
  }
  for (const n of positionedNodes) {
    rightCorridorRailMax = Math.max(rightCorridorRailMax, n.x + n.w);
  }

  // Compute stage-level bottom for clean back-edge clearances
  const groupById = new Map<string, PositionedGroup>();
  for (const g of positionedGroups) groupById.set(g.id, g);

  spec.edges.forEach((edge, idx) => {
    const src = positionedNodesMap.get(edge.from);
    const dst = positionedNodesMap.get(edge.to);
    if (!src || !dst) return;

    const srcRow = getNodeRow(src);
    const dstRow = getNodeRow(dst);
    const isSupplyFeeder = edge.role === "supply" || srcRow === -1;
    const srcIsSub = allSubLaneIds.has(src.id);
    const dstIsSub = allSubLaneIds.has(dst.id);

    let path = "";
    let points: Array<[number, number]> = [];
    let labelX: number | undefined;
    let labelY: number | undefined;
    let routeKind: "straight" | "curve" | "elbow" = "curve";
    let srcConn: [number, number] = [1, 0.5];
    let dstConn: [number, number] = [0, 0.5];

    if (isSupplyFeeder) {
      // Top supply card -> target card (spread landing ports if multiple feeders share dst)
      const siblings = topFeedersByTarget.get(edge.to) ?? [edge];
      const slotIdx = Math.max(0, siblings.indexOf(edge));
      const slotFrac = siblings.length === 1 ? 0.5 : (slotIdx + 1) / (siblings.length + 1);
      const x1 = src.cx;
      const y1 = src.y + src.h;
      const naturalLandX =
        siblings.length === 1 && src.cx >= dst.x + 22 && src.cx <= dst.x + dst.w - 22
          ? src.cx
          : dst.x + dst.w * slotFrac;
      const x2 = Math.max(dst.x + 18, Math.min(dst.x + dst.w - 18, naturalLandX));
      const y2 = dst.y;
      const dstGroup = dst.group ? groupById.get(dst.group) : undefined;
      const cleanGapY = dstGroup ? Math.round((y1 + dstGroup.y) / 2) : Math.round((y1 + y2) / 2);

      // Check if an upper stacked card sits vertically between supply card and dst
      const blockingNodes = positionedNodes.filter(
        (other) =>
          other.id !== src.id &&
          other.id !== dst.id &&
          other.y + other.h > y1 + 4 &&
          other.y < y2 - 4 &&
          other.x < Math.max(x1, x2) + 8 &&
          other.x + other.w > Math.min(x1, x2) - 8,
      );

      if (blockingNodes.length > 0) {
        const obsLeft = Math.min(...blockingNodes.map((o) => o.x));
        const obsRight = Math.max(...blockingNodes.map((o) => o.x + o.w));
        const rightRailX = obsRight + 16;
        const leftRailX = obsLeft - 16;
        const rightClear = !positionedNodes.some(
          (o) =>
            o.id !== src.id &&
            o.id !== dst.id &&
            o.y < dst.cy + 10 &&
            o.y + o.h > cleanGapY &&
            o.x < rightRailX + 10 &&
            o.x + o.w > rightRailX - 10,
        );
        const useRight = rightClear && Math.abs(x1 - rightRailX) <= Math.abs(x1 - leftRailX) + 40;
        const railX = useRight ? rightRailX : leftRailX;
        const entryX = useRight ? dst.x + dst.w : dst.x;
        srcConn = [0.5, 1];
        dstConn = useRight ? [1, 0.5] : [0, 0.5];
        points = [
          [x1, y1],
          [x1, cleanGapY],
          [railX, cleanGapY],
          [railX, dst.cy],
          [entryX, dst.cy],
        ];
        path = roundedPolylinePath(points, 12);
        routeKind = "elbow";
        labelX = (x1 + railX) / 2;
        labelY = cleanGapY;
      } else {
        srcConn = [0.5, 1];
        dstConn = [round1((x2 - dst.x) / dst.w), 0];
        if (Math.abs(x1 - x2) < 8) {
          const alignX = round1((x1 + x2) / 2);
          path = `M ${alignX} ${round1(y1)} L ${alignX} ${round1(y2)}`;
          points = [
            [alignX, y1],
            [alignX, y2],
          ];
          routeKind = "straight";
          labelX = alignX;
          labelY = dstGroup ? Math.min((y1 + y2) / 2, dstGroup.y - 10) : (y1 + y2) / 2;
        } else {
          const dy = Math.max(26, (y2 - y1) * 0.48);
          path = `M ${round1(x1)} ${round1(y1)} C ${round1(x1)} ${round1(y1 + dy)}, ${round1(x2)} ${round1(y2 - dy)}, ${round1(x2)} ${round1(y2)}`;
          points = [
            [x1, y1],
            [x2, y2],
          ];
          routeKind = "curve";
          labelX = x1 + (x2 - x1) * 0.38;
          labelY = dstGroup ? Math.min((y1 + y2) / 2, dstGroup.y - 10) : (y1 + y2) / 2;
        }
      }
    } else if (srcRow !== dstRow && dstRow < srcRow) {
      // Cross-row upward return / rework edge (e.g. Row 2 repair -> Row 1 intake)
      const rbDst = rowBounds.get(dstRow);
      const rbSrc = rowBounds.get(srcRow);
      const corridorY =
        rbDst && rbSrc
          ? Math.round((rbDst.bottom + rbSrc.top) / 2)
          : Math.round((dst.y + dst.h + src.y) / 2);
      const srcGroup = src.group ? groupById.get(src.group) : undefined;
      const dstGroup = dst.group ? groupById.get(dst.group) : undefined;
      const blockedAbove = positionedNodes.some(
        (other) =>
          other.id !== src.id &&
          other.id !== dst.id &&
          other.y + other.h > dst.y + dst.h + 4 &&
          other.y < src.y - 4 &&
          other.x < Math.max(src.cx, dst.cx) + 12 &&
          other.x + other.w > Math.min(src.cx, dst.cx) - 12,
      );

      if (blockedAbove) {
        // Sweep cleanly along the outer left gutter so it never slices through stacked cards
        const outerLeftX = Math.min(srcGroup?.x ?? src.x, dstGroup?.x ?? dst.x) - 18;
        const x1 = src.x;
        const y1 = src.cy;
        const x2 = dst.x;
        const y2 = dst.cy;
        points = [
          [x1, y1],
          [outerLeftX, y1],
          [outerLeftX, y2],
          [x2, y2],
        ];
        path = roundedPolylinePath(points, 14);
        srcConn = [0, 0.5];
        dstConn = [0, 0.5];
        routeKind = "elbow";
        labelX = outerLeftX;
        labelY = corridorY;
      } else {
        const x1 = src.cx;
        const y1 = src.y;
        const x2 = dst.cx;
        const y2 = dst.y + dst.h;
        srcConn = [0.5, 0];
        dstConn = [0.5, 1];
        if (Math.abs(x1 - x2) < 8) {
          const ax = round1((x1 + x2) / 2);
          path = `M ${ax} ${round1(y1)} L ${ax} ${round1(y2)}`;
          points = [
            [ax, y1],
            [ax, y2],
          ];
          routeKind = "straight";
          labelX = ax;
          labelY = corridorY;
        } else {
          points = [
            [x1, y1],
            [x1, corridorY],
            [x2, corridorY],
            [x2, y2],
          ];
          path = roundedPolylinePath(points, 14);
          routeKind = "elbow";
          labelX = (x1 + x2) / 2;
          labelY = corridorY;
        }
      }
    } else if (dstIsSub && !srcIsSub) {
      // Main spine / decision node -> tucked sub-lane node below
      const x1 = src.cx;
      const y1 = src.y + src.h;
      const enteringRightSide = src.cx > dst.x + dst.w + 12;
      const enteringLeftSide = src.cx < dst.x - 12;
      if (enteringRightSide) {
        // Decision on right looping down-left into sub-lane node's right edge (e.g. 零阻断? -> 合并手术修补)
        const x2 = dst.x + dst.w;
        const y2 = dst.cy;
        path = `M ${round1(x1)} ${round1(y1)} Q ${round1(x1)} ${round1(y2)}, ${round1(x2)} ${round1(y2)}`;
        points = [
          [x1, y1],
          [x1, y2],
          [x2, y2],
        ];
        srcConn = [0.5, 1];
        dstConn = [1, 0.5];
        routeKind = "curve";
        labelX = x1 - 4;
        labelY = y1 + (y2 - y1) * 0.55;
      } else if (enteringLeftSide) {
        const x2 = dst.x;
        const y2 = dst.cy;
        path = `M ${round1(x1)} ${round1(y1)} Q ${round1(x1)} ${round1(y2)}, ${round1(x2)} ${round1(y2)}`;
        points = [
          [x1, y1],
          [x1, y2],
          [x2, y2],
        ];
        srcConn = [0.5, 1];
        dstConn = [0, 0.5];
        routeKind = "curve";
        labelX = x1 + 4;
        labelY = y1 + (y2 - y1) * 0.55;
      } else {
        // Straight drop into top of sub-lane node (e.g. 场合明确? -> 最多追问一轮)
        const x2 = Math.max(dst.x + 18, Math.min(dst.x + dst.w - 18, x1));
        const y2 = dst.y;
        path = `M ${round1(x1)} ${round1(y1)} L ${round1(x2)} ${round1(y2)}`;
        points = [
          [x1, y1],
          [x2, y2],
        ];
        srcConn = [0.5, 1];
        dstConn = [0.5, 0];
        routeKind = "straight";
        labelX = x1 + (edge.label ? Math.round(measureTextWidth(edge.label, 11, 400) / 2) + 12 : 0);
        labelY = (y1 + y2) / 2;
      }
    } else if (srcIsSub && !dstIsSub) {
      // Sub-lane recovery/loop node curving cleanly back up into a main-spine node
      const goingRight = dst.cx > src.cx;
      const x1 = goingRight ? src.x + src.w : src.x;
      const y1 = src.cy;
      const x2 = dst.cx;
      const y2 = dst.y + dst.h;
      path = `M ${round1(x1)} ${round1(y1)} Q ${round1(x2)} ${round1(y1)}, ${round1(x2)} ${round1(y2)}`;
      points = [
        [x1, y1],
        [x2, y1],
        [x2, y2],
      ];
      srcConn = goingRight ? [1, 0.5] : [0, 0.5];
      dstConn = [0.5, 1];
      routeKind = "curve";
      labelX = (x1 + x2) / 2;
      labelY = y1;
    } else if (srcRow !== dstRow && dstRow > srcRow) {
      // Cross-row transition (e.g. Row 1 Stage 2 -> Row 2 Stage 3)
      const rbSrc = rowBounds.get(srcRow);
      const rbDst = rowBounds.get(dstRow);
      const baseCorridorY =
        rbSrc && rbDst
          ? Math.round((rbSrc.bottom + rbDst.top) / 2)
          : Math.round((src.y + src.h + dst.y) / 2);
      const isRejectOrLoop = edge.style === "dashed" || edge.role === "loop";
      const corridorY = isRejectOrLoop ? baseCorridorY + 9 : baseCorridorY - 5;

      // Dashed reject/loop branches exit cleanly from the bottom port on their own lane so they
      // never share or collide with the solid forward right-rail bus.
      if (!isRejectOrLoop && dst.cx < src.x) {
        const srcGroup = src.group ? groupById.get(src.group) : undefined;
        const railX = Math.max(
          (srcGroup ? srcGroup.x + srcGroup.w : src.x + src.w) + 16,
          src.x + src.w + 22,
        );
        const x1 = src.x + src.w;
        const y1 = src.cy;
        const x2 = dst.cx;
        const y2 = dst.y;
        points = [
          [x1, y1],
          [railX, y1],
          [railX, corridorY],
          [x2, corridorY],
          [x2, y2],
        ];
        path = roundedPolylinePath(points, 14);
        srcConn = [1, 0.5];
        dstConn = [0.5, 0];
        routeKind = "elbow";
        labelX = (railX + x2) / 2;
        labelY = corridorY;
      } else {
        // Clean top-to-bottom elbow through the corridor
        const x1 = src.cx;
        const y1 = src.y + src.h;
        const x2 = dst.cx;
        const y2 = dst.y;
        if (Math.abs(x1 - x2) < 8) {
          path = `M ${round1(x1)} ${round1(y1)} L ${round1(x1)} ${round1(y2)}`;
          points = [
            [x1, y1],
            [x1, y2],
          ];
          routeKind = "straight";
        } else {
          points = [
            [x1, y1],
            [x1, corridorY],
            [x2, corridorY],
            [x2, y2],
          ];
          path = roundedPolylinePath(points, 14);
          routeKind = "elbow";
        }
        srcConn = [0.5, 1];
        dstConn = [0.5, 0];
        labelX = (x1 + x2) / 2;
        labelY = corridorY;
      }
    } else if (spec.direction === "TD" && dst.y >= src.y + src.h - 4) {
      // Standard TD forward edge
      const x1 = src.cx;
      const y1 = src.y + src.h;
      const x2 = dst.cx;
      const y2 = dst.y;
      srcConn = [0.5, 1];
      dstConn = [0.5, 0];
      if (Math.abs(x1 - x2) < 8) {
        const ax = round1((x1 + x2) / 2);
        path = `M ${ax} ${round1(y1)} L ${ax} ${round1(y2)}`;
        points = [
          [ax, y1],
          [ax, y2],
        ];
        routeKind = "straight";
      } else {
        const my = round1((y1 + y2) / 2);
        path = `M ${round1(x1)} ${round1(y1)} C ${round1(x1)} ${my}, ${round1(x2)} ${my}, ${round1(x2)} ${round1(y2)}`;
        points = [
          [x1, y1],
          [x2, y2],
        ];
        routeKind = "curve";
      }
      labelX = (x1 + x2) / 2;
      labelY = (y1 + y2) / 2;
    } else if (dst.x >= src.x + src.w - 4) {
      // Same-row LR forward edge
      const x1 = src.x + src.w;
      const y1 = src.cy;
      const x2 = dst.x;
      const y2 = dst.cy;
      srcConn = [1, 0.5];
      dstConn = [0, 0.5];

      // Check if any intermediate node sits directly on the horizontal line between src and dst
      const blocked = positionedNodes.some(
        (other) =>
          other.id !== src.id &&
          other.id !== dst.id &&
          other.x < x2 - 4 &&
          other.x + other.w > x1 + 4 &&
          Math.min(y1, y2) - 8 < other.y + other.h &&
          Math.max(y1, y2) + 8 > other.y,
      );

      if (blocked) {
        const sameRowSpan = positionedNodes.filter(
          (other) =>
            other.id !== src.id &&
            other.id !== dst.id &&
            getNodeRow(other) === srcRow &&
            other.x < x2 &&
            other.x + other.w > x1,
        );
        const hasSupplyAbove = srcRow === 0 && positionedGroups.some((g) => g.variant === "supply");
        if (hasSupplyAbove) {
          // Route cleanly underneath same-row cards so skip edges never slice through top supply feeders or group titles
          const maxBottom = sameRowSpan.reduce(
            (acc, o) => Math.max(acc, o.y + o.h),
            Math.max(src.y + src.h, dst.y + dst.h),
          );
          const underY = maxBottom + 20;
          points = [
            [src.cx, src.y + src.h],
            [src.cx, underY],
            [dst.cx, underY],
            [dst.cx, dst.y + dst.h],
          ];
          path = roundedPolylinePath(points, 12);
          srcConn = [0.5, 1];
          dstConn = [0.5, 1];
          routeKind = "elbow";
          labelX = (src.cx + dst.cx) / 2;
          labelY = underY;
        } else {
          // Arch cleanly above same-row obstacle(s) only (never jump into upper rows/supply lanes)
          const minTop = sameRowSpan.reduce((acc, o) => Math.min(acc, o.y), Math.min(src.y, dst.y));
          const archY = minTop - 20;
          points = [
            [src.cx, src.y],
            [src.cx, archY],
            [dst.cx, archY],
            [dst.cx, dst.y],
          ];
          path = roundedPolylinePath(points, 12);
          srcConn = [0.5, 0];
          dstConn = [0.5, 0];
          routeKind = "elbow";
          labelX = (src.cx + dst.cx) / 2;
          labelY = archY;
        }
      } else if (Math.abs(y1 - y2) < 6) {
        const ay = round1((y1 + y2) / 2);
        path = `M ${round1(x1)} ${ay} L ${round1(x2)} ${ay}`;
        points = [
          [x1, ay],
          [x2, ay],
        ];
        routeKind = "straight";
        labelX = (x1 + x2) / 2;
        labelY = ay - 11;
      } else {
        const dx = Math.max(24, (x2 - x1) * 0.46);
        path = `M ${round1(x1)} ${round1(y1)} C ${round1(x1 + dx)} ${round1(y1)}, ${round1(x2 - dx)} ${round1(y2)}, ${round1(x2)} ${round1(y2)}`;
        points = [
          [x1, y1],
          [x2, y2],
        ];
        routeKind = "curve";
        labelX = x1 + (x2 - x1) * 0.5;
        labelY = (y1 + y2) / 2 + (y2 < y1 ? -8 : 8);
      }
    } else {
      // Direct back-edge / feedback loop without an intermediate sub-lane node: route cleanly underneath
      const x1 = src.cx;
      const y1 = src.y + src.h;
      const x2 = dst.cx;
      const y2 = dst.y + dst.h;
      const spanMinX = Math.min(x1, x2) - 10;
      const spanMaxX = Math.max(x1, x2) + 10;
      const maxBottom = positionedNodes
        .filter((o) => o.x + o.w > spanMinX && o.x < spanMaxX && getNodeRow(o) === srcRow)
        .reduce((acc, o) => Math.max(acc, o.y + o.h), Math.max(y1, y2));
      const loopY = maxBottom + 32;
      points = [
        [x1, y1],
        [x1, loopY],
        [x2, loopY],
        [x2, y2],
      ];
      path = roundedPolylinePath(points, 14);
      srcConn = [0.5, 1];
      dstConn = [0.5, 1];
      routeKind = "elbow";
      labelX = (x1 + x2) / 2;
      labelY = loopY;
    }

    const labelW = edge.label ? measureTextWidth(edge.label, 11, 400) + 14 : undefined;
    const labelH = edge.label ? 18 : undefined;

    positionedEdges.push({
      id: `e-${idx}-${edge.from}-${edge.to}`,
      from: edge.from,
      to: edge.to,
      ...(edge.label ? { label: edge.label } : {}),
      style: edge.style,
      emphasis: edge.emphasis,
      role: edge.role,
      path,
      points,
      ...(labelX !== undefined ? { labelX: round1(labelX) } : {}),
      ...(labelY !== undefined ? { labelY: round1(labelY) } : {}),
      ...(labelW !== undefined ? { labelW } : {}),
      ...(labelH !== undefined ? { labelH } : {}),
      routeKind,
      srcConn,
      dstConn,
    });
  });

  // Merge labels that ride on the exact same shared horizontal corridor bus into one clean
  // inline pill (e.g. "文案入版 · 素材入版 · 区块入版") so the bus line breaks cleanly once.
  const busGroups = new Map<string, PositionedEdge[]>();
  for (const e of positionedEdges) {
    if (
      e.routeKind === "elbow" &&
      e.label &&
      e.labelX !== undefined &&
      e.labelY !== undefined &&
      e.points.length >= 4
    ) {
      const key = `${e.to}::${Math.round(e.labelY)}`;
      const list = busGroups.get(key) ?? [];
      list.push(e);
      busGroups.set(key, list);
    }
  }
  for (const list of busGroups.values()) {
    if (list.length < 2) continue;
    const uniqueLabels: string[] = [];
    for (const e of list) {
      if (e.label && !uniqueLabels.includes(e.label)) uniqueLabels.push(e.label);
    }
    const combined = uniqueLabels.join(" · ");
    const primary = list[0]!;
    primary.label = combined;
    primary.labelW = measureTextWidth(combined, 11, 400) + 18;
    primary.labelX = round1(list.reduce((s, e) => s + (e.labelX ?? 0), 0) / list.length);
    for (let i = 1; i < list.length; i += 1) {
      delete list[i]!.label;
      delete list[i]!.labelW;
    }
  }

  // De-collide any remaining overlapping edge labels
  const labeledEdges = positionedEdges.filter(
    (e) => e.label && e.labelX !== undefined && e.labelY !== undefined && e.labelW !== undefined,
  );
  for (let i = 0; i < labeledEdges.length; i += 1) {
    for (let j = i + 1; j < labeledEdges.length; j += 1) {
      const a = labeledEdges[i]!;
      const b = labeledEdges[j]!;
      const overlapX = Math.abs(a.labelX! - b.labelX!) < (a.labelW! + b.labelW!) / 2 + 4;
      const overlapY = Math.abs(a.labelY! - b.labelY!) < 18;
      if (overlapX && overlapY) {
        a.labelY = round1(a.labelY! - 10);
        b.labelY = round1(b.labelY! + 10);
      }
    }
  }

  // Compute exact canvas extents (including corridor rails, loop curves, and labels)
  let minX = CANVAS_PAD_X;
  let minY = CANVAS_PAD_Y;
  let maxX = 0;
  let maxY = 0;
  for (const g of positionedGroups) {
    minX = Math.min(minX, g.x);
    minY = Math.min(minY, g.y);
    maxX = Math.max(maxX, g.x + g.w);
    maxY = Math.max(maxY, g.y + g.h);
  }
  for (const n of positionedNodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  for (const e of positionedEdges) {
    for (const [px, py] of e.points) {
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    if (e.labelX !== undefined && e.labelY !== undefined && e.labelW !== undefined) {
      maxX = Math.max(maxX, e.labelX + e.labelW / 2);
      maxY = Math.max(maxY, e.labelY + 12);
    }
  }

  // Shift everything cleanly if an upward arch went above CANVAS_PAD_Y
  const shiftX = minX < CANVAS_PAD_X ? CANVAS_PAD_X - minX : 0;
  const shiftY = minY < CANVAS_PAD_Y ? CANVAS_PAD_Y - minY : 0;
  if (shiftX > 0 || shiftY > 0) {
    for (const g of positionedGroups) {
      g.x += shiftX;
      g.y += shiftY;
      g.titleX += shiftX;
      g.titleY += shiftY;
    }
    for (const n of positionedNodes) {
      n.x += shiftX;
      n.y += shiftY;
      n.cx += shiftX;
      n.cy += shiftY;
    }
    for (const e of positionedEdges) {
      e.points = e.points.map(([px, py]) => [px + shiftX, py + shiftY]);
      if (e.labelX !== undefined) e.labelX = round1(e.labelX + shiftX);
      if (e.labelY !== undefined) e.labelY = round1(e.labelY + shiftY);
      // Re-translate SVG path using shifted points if elbow/straight, or wrap in group translate?
      // Better: rebuild path cleanly via translate offset in render-svg or shift path coordinates directly.
      e.path = shiftSvgPath(e.path, shiftX, shiftY);
    }
    maxX += shiftX;
    maxY += shiftY;
  }

  return {
    type: spec.type,
    ...(spec.title ? { title: spec.title } : {}),
    direction: spec.direction,
    width: Math.ceil(maxX + CANVAS_PAD_X),
    height: Math.ceil(maxY + CANVAS_PAD_Y),
    groups: positionedGroups,
    nodes: positionedNodes,
    edges: positionedEdges,
  };
}

function shiftSvgPath(d: string, dx: number, dy: number): string {
  if (dx === 0 && dy === 0) return d;
  return d.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_m, xStr: string, yStr: string) => {
    const x = round1(Number(xStr) + dx);
    const y = round1(Number(yStr) + dy);
    return `${x} ${y}`;
  });
}

export function layoutDiagram(spec: DiagramSpec): DiagramLayout {
  if (spec.type === "tree" && spec.root) {
    return layoutTreeDiagram(spec);
  }
  return layoutGraphDiagram(spec);
}
