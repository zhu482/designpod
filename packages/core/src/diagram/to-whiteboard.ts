import { measureTextWidth } from "./measure.js";
import { renderDiagramSvg } from "./render-svg.js";
import type { DiagramLayout, DiagramSpec, DiagramTreeNodeSpec } from "./types.js";

interface PlaitTextLeaf {
  text: string;
  bold?: boolean;
  color?: string;
}

interface PlaitTextParagraph {
  type?: "paragraph";
  align?: "left" | "center" | "right";
  children: PlaitTextLeaf[];
}

function makeParagraph(
  text: string,
  options?: { align?: "left" | "center" | "right"; bold?: boolean; color?: string },
): PlaitTextParagraph {
  return {
    type: "paragraph",
    ...(options?.align ? { align: options.align } : {}),
    children: [
      {
        text,
        ...(options?.bold ? { bold: true } : {}),
        ...(options?.color ? { color: options.color } : {}),
      },
    ],
  };
}

function makeCardText(
  title: string,
  subtitle: string | undefined,
  isMuted: boolean,
): {
  text: PlaitTextParagraph;
  textHeight: number;
} {
  if (!subtitle) {
    return {
      text: makeParagraph(title, {
        align: "center",
        bold: !isMuted,
        color: isMuted ? "#57534e" : "#1c1917",
      }),
      textHeight: 22,
    };
  }
  return {
    text: {
      type: "paragraph",
      align: "center",
      children: [
        { text: `${title}\n`, bold: !isMuted, color: "#1c1917" },
        { text: subtitle, color: "#78716c" },
      ],
    },
    textHeight: 42,
  };
}

function makePlaitId(prefix: string, idx: number): string {
  return `${prefix}_${idx.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

interface PlaitMindElementLike {
  id: string;
  type: "mind" | "mind_child";
  isRoot?: boolean;
  layout?: "right" | "downward";
  rightNodeCount?: number;
  points?: Array<[number, number]>;
  data: { topic: PlaitTextParagraph };
  children: PlaitMindElementLike[];
}

function buildMindNode(
  node: DiagramTreeNodeSpec,
  isRoot: boolean,
  layout: "right" | "downward",
  seq: { n: number },
): PlaitMindElementLike {
  const topicText = node.subtitle ? `${node.title} · ${node.subtitle}` : node.title;
  const children = node.children.map((child) => buildMindNode(child, false, layout, seq));
  return {
    id: makePlaitId(isRoot ? "mind" : "mnode", ++seq.n),
    type: isRoot ? "mind" : "mind_child",
    data: { topic: makeParagraph(topicText) },
    children,
    ...(isRoot
      ? {
          isRoot: true,
          layout,
          rightNodeCount: children.length,
          points: [[160, 220]],
        }
      : {}),
  };
}

function buildMarkdownSummary(spec: DiagramSpec): string {
  const heading = spec.title?.trim() || (spec.type === "tree" ? "思维导图" : "架构图");
  const lines: string[] = [`# ${heading}`, ""];

  if (spec.type === "tree" && spec.root) {
    const walk = (node: DiagramTreeNodeSpec, depth: number) => {
      const indent = "  ".repeat(depth);
      const sub = node.subtitle ? `（${node.subtitle}）` : "";
      lines.push(`${indent}- ${node.title}${sub}`);
      for (const child of node.children) walk(child, depth + 1);
    };
    walk(spec.root, 0);
    return lines.join("\n");
  }

  if (spec.groups.length > 0) {
    for (const g of spec.groups) {
      lines.push(`## ${g.title}`);
      for (const n of spec.nodes.filter((item) => item.group === g.id)) {
        lines.push(`- ${n.title}${n.subtitle ? `：${n.subtitle}` : ""}`);
      }
      lines.push("");
    }
  } else {
    for (const n of spec.nodes) {
      lines.push(`- ${n.title}${n.subtitle ? `：${n.subtitle}` : ""}`);
    }
    lines.push("");
  }

  if (spec.edges.length > 0) {
    lines.push("## 流程关系");
    const byId = new Map(spec.nodes.map((n) => [n.id, n.title]));
    for (const e of spec.edges) {
      const fromTitle = byId.get(e.from) ?? e.from;
      const toTitle = byId.get(e.to) ?? e.to;
      lines.push(`- ${fromTitle} → ${toTitle}${e.label ? `（${e.label}）` : ""}`);
    }
  }
  return lines.join("\n");
}

function buildCompiledDiagramElements(
  spec: DiagramSpec,
  layout: DiagramLayout,
  originOffset: { x: number; y: number } = { x: 120, y: 100 },
): {
  children: Array<Record<string, unknown>>;
  addedIds: string[];
  stats: {
    mindmaps: number;
    shapes: number;
    connectors: number;
    frames: number;
  };
} {
  const seq = { n: 0 };
  const children: Array<Record<string, unknown>> = [];
  const addedIds: string[] = [];

  let mindmaps = 0;
  let shapes = 0;
  let connectors = 0;
  let frames = 0;

  if (spec.type === "tree" && spec.root) {
    const mindLayout = spec.direction === "TD" ? "downward" : "right";
    const rootMind = buildMindNode(spec.root, true, mindLayout, seq);
    rootMind.points = [[originOffset.x + 40, originOffset.y + 120]];
    children.push(rootMind as unknown as Record<string, unknown>);
    addedIds.push(rootMind.id);
    mindmaps = 1;
  } else {
    // Scale coordinates cleanly into generous Plait canvas space (Plait text renders at 14px)
    const offsetX = originOffset.x;
    const offsetY = originOffset.y;
    const scale = 1.24;
    const sx = (v: number) => Math.round(offsetX + v * scale);
    const sy = (v: number) => Math.round(offsetY + v * scale);
    const sw = (v: number) => Math.round(v * scale);

    // Group backdrops behind cards
    for (const g of layout.groups) {
      const frameId = makePlaitId("grp", ++seq.n);
      const isSupply = g.variant === "supply";
      children.push({
        id: frameId,
        type: "geometry",
        shape: "roundRectangle",
        points: [
          [sx(g.x), sy(g.y)],
          [sx(g.x + g.w), sy(g.y + g.h)],
        ],
        fill: isSupply ? "#fafaf9" : "#fcfcfb",
        strokeColor: "#e7e5e4",
        strokeWidth: 1.5,
        ...(isSupply ? { strokeStyle: "dashed" } : {}),
        text: makeParagraph("", { align: "left" }),
        textHeight: 20,
        opacity: 1,
      });
      addedIds.push(frameId);
      frames += 1;

      if (g.title) {
        const titleId = makePlaitId("gtxt", ++seq.n);
        const titleW = Math.max(96, measureTextWidth(g.title, 13, 600) + 28);
        children.push({
          id: titleId,
          type: "geometry",
          shape: "text",
          autoSize: true,
          points: [
            [sx(g.titleX), sy(g.titleY - 12)],
            [sx(g.titleX) + titleW, sy(g.titleY - 12) + 24],
          ],
          text: makeParagraph(g.title, { align: "left", bold: true, color: "#78716c" }),
          textHeight: 22,
          opacity: 1,
        });
        addedIds.push(titleId);
      }
    }

    // Native Plait geometry nodes
    const plaitIdByNodeId = new Map<string, string>();
    const rectByNodeId = new Map<string, { x: number; y: number; w: number; h: number }>();

    for (const n of layout.nodes) {
      const pid = makePlaitId("geo", ++seq.n);
      plaitIdByNodeId.set(n.id, pid);
      const x = sx(n.x);
      const y = sy(n.y);
      const w = sw(n.w);
      const h = sw(n.h);
      rectByNodeId.set(n.id, { x, y, w, h });

      const isFocus = n.kind === "focus";
      const isDecision = n.kind === "decision";
      const isMuted = n.kind === "muted";
      const formatted = makeCardText(n.title, isDecision ? undefined : n.subtitle, isMuted);

      children.push({
        id: pid,
        type: "geometry",
        shape: isDecision ? "diamond" : "roundRectangle",
        points: [
          [x, y],
          [x + w, y + h],
        ],
        fill: "#ffffff",
        strokeColor: isFocus ? "#18181b" : isMuted ? "#d6d3d1" : "#e5e5e4",
        strokeWidth: isFocus ? 2 : 1.5,
        ...(isMuted ? { strokeStyle: "dashed" } : {}),
        text: formatted.text,
        textHeight: formatted.textHeight,
        opacity: 1,
      });
      addedIds.push(pid);
      shapes += 1;
    }

    // Bound Plait arrow-line connectors (drag any card and arrows follow!)
    for (const e of layout.edges) {
      const srcId = plaitIdByNodeId.get(e.from);
      const dstId = plaitIdByNodeId.get(e.to);
      const srcR = rectByNodeId.get(e.from);
      const dstR = rectByNodeId.get(e.to);
      if (!srcId || !dstId || !srcR || !dstR) continue;

      const p1: [number, number] = [
        Math.round(srcR.x + srcR.w * e.srcConn[0]),
        Math.round(srcR.y + srcR.h * e.srcConn[1]),
      ];
      const p2: [number, number] = [
        Math.round(dstR.x + dstR.w * e.dstConn[0]),
        Math.round(dstR.y + dstR.h * e.dstConn[1]),
      ];
      const routedPoints: Array<[number, number]> =
        e.points.length > 2
          ? [p1, ...e.points.slice(1, -1).map(([px, py]): [number, number] => [sx(px), sy(py)]), p2]
          : [p1, p2];

      const aid = makePlaitId("arr", ++seq.n);
      const isSpine = e.emphasis === "spine" && e.style === "solid";
      let labelPos = 0.5;
      if (e.label && e.labelX !== undefined && e.labelY !== undefined && routedPoints.length >= 2) {
        const lx = sx(e.labelX);
        const ly = sy(e.labelY);
        let totalLen = 0;
        const segLens: number[] = [];
        for (let i = 0; i < routedPoints.length - 1; i += 1) {
          const [ax, ay] = routedPoints[i]!;
          const [bx, by] = routedPoints[i + 1]!;
          const len = Math.hypot(bx - ax, by - ay);
          segLens.push(len);
          totalLen += len;
        }
        if (totalLen > 1) {
          let bestDist = Infinity;
          let bestAlong = totalLen * 0.5;
          let accum = 0;
          for (let i = 0; i < routedPoints.length - 1; i += 1) {
            const [ax, ay] = routedPoints[i]!;
            const [bx, by] = routedPoints[i + 1]!;
            const len = segLens[i]!;
            if (len > 0.5) {
              const dx = bx - ax;
              const dy = by - ay;
              const proj = Math.max(
                0,
                Math.min(1, ((lx - ax) * dx + (ly - ay) * dy) / (len * len)),
              );
              const px = ax + dx * proj;
              const py = ay + dy * proj;
              const d = Math.hypot(lx - px, ly - py);
              if (d < bestDist) {
                bestDist = d;
                bestAlong = accum + proj * len;
              }
            }
            accum += len;
          }
          labelPos = Math.max(0.18, Math.min(0.82, Math.round((bestAlong / totalLen) * 100) / 100));
        }
      }
      children.push({
        id: aid,
        type: "arrow-line",
        shape: e.routeKind,
        points: routedPoints,
        source: {
          boundId: srcId,
          connection: e.srcConn,
          marker: "none",
        },
        target: {
          boundId: dstId,
          connection: e.dstConn,
          marker: "arrow",
        },
        texts: e.label
          ? [
              {
                text: makeParagraph(e.label, { align: "center", color: "#57534e" }),
                position: labelPos,
              },
            ]
          : [],
        strokeColor: isSpine ? "#18181b" : "#78716c",
        strokeWidth: isSpine ? 1.8 : 1.5,
        ...(e.style === "dashed" ? { strokeStyle: "dashed" } : {}),
        opacity: 1,
      });
      addedIds.push(aid);
      connectors += 1;
    }
  }

  return {
    children,
    addedIds,
    stats: { mindmaps, shapes, connectors, frames },
  };
}

function findMaxBottomY(elements: readonly Record<string, unknown>[]): number {
  let maxY = 0;
  for (const el of elements) {
    const pts = el.points;
    if (Array.isArray(pts)) {
      for (const p of pts) {
        if (Array.isArray(p) && typeof p[1] === "number" && Number.isFinite(p[1])) {
          maxY = Math.max(maxY, p[1]);
        }
      }
    }
  }
  return maxY;
}

/**
 * Compiles a structured diagram + its deterministic layout into a native editable
 * `loom-whiteboard-v3` (Plait / Drawnix) JSON envelope:
 * - `tree` -> native collapsible/editable `PlaitMind` mindmap
 * - `flow` / `architecture` -> native `PlaitGeometry` frames/cards/diamonds + bound `PlaitArrowLine`s
 */
export function compileDiagramToWhiteboardJson(spec: DiagramSpec, layout: DiagramLayout): string {
  const title =
    spec.title?.trim() ||
    spec.root?.title ||
    spec.groups[0]?.title ||
    (spec.type === "tree"
      ? "结构导图"
      : spec.type === "architecture"
        ? "系统架构图"
        : "逻辑流程图");
  const compiled = buildCompiledDiagramElements(spec, layout);

  const envelope = {
    format: "loom-whiteboard-v3",
    title,
    updatedAt: new Date().toISOString(),
    children: compiled.children,
    aiContextMarkdown: buildMarkdownSummary(spec),
    stats: {
      notes: 0,
      mindmaps: compiled.stats.mindmaps,
      shapes: compiled.stats.shapes,
      connectors: compiled.stats.connectors,
      frames: compiled.stats.frames,
      links: 0,
      attachments: 0,
      drawings: 0,
    },
  };

  return `${JSON.stringify(envelope, null, 2)}\n`;
}

export interface MergeDiagramWhiteboardResult {
  json: string;
  title: string;
  nodeCount: number;
  edgeCount: number;
  elementCount: number;
  addedIds: string[];
}

/**
 * Compiles a structured diagram into an existing (or fresh) `loom-whiteboard-v3` JSON document.
 * When `replaceBoard` is false and existing elements are present, places the new diagram cleanly
 * below existing content with zero overlap.
 */
export function mergeDiagramIntoWhiteboardJson(
  existingRawJson: string,
  spec: DiagramSpec,
  layout: DiagramLayout,
  options?: {
    replaceBoard?: boolean | undefined;
    title?: string | undefined;
    markdown?: string | undefined;
  },
): MergeDiagramWhiteboardResult {
  let existingDoc: Record<string, unknown> = {};
  if (existingRawJson.trim()) {
    try {
      const parsed: unknown = JSON.parse(existingRawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existingDoc = parsed as Record<string, unknown>;
      }
    } catch {
      existingDoc = {};
    }
  }

  const replaceBoard = options?.replaceBoard === true;
  const existingChildren =
    !replaceBoard && Array.isArray(existingDoc.children)
      ? (existingDoc.children as Array<Record<string, unknown>>)
      : [];

  const originY =
    existingChildren.length > 0
      ? Math.max(100, Math.round(findMaxBottomY(existingChildren) + 120))
      : 100;
  const compiled = buildCompiledDiagramElements(spec, layout, { x: 120, y: originY });
  const mergedChildren = [...existingChildren, ...compiled.children];

  const title =
    options?.title?.trim() ||
    spec.title?.trim() ||
    (typeof existingDoc.title === "string" && existingDoc.title.trim()) ||
    spec.root?.title ||
    spec.groups[0]?.title ||
    (spec.type === "tree"
      ? "结构导图"
      : spec.type === "architecture"
        ? "系统架构图"
        : "逻辑流程图");

  const prevStats =
    !replaceBoard && existingDoc.stats && typeof existingDoc.stats === "object"
      ? (existingDoc.stats as Record<string, number>)
      : {};

  const nextSummary = options?.markdown?.trim() || buildMarkdownSummary(spec);
  const prevMarkdown =
    !replaceBoard && typeof existingDoc.aiContextMarkdown === "string"
      ? existingDoc.aiContextMarkdown.trim()
      : "";
  const aiContextMarkdown = prevMarkdown ? `${prevMarkdown}\n\n---\n\n${nextSummary}` : nextSummary;

  const previewSvg = existingChildren.length === 0 ? renderDiagramSvg(layout) : undefined;

  const envelope = {
    format: "loom-whiteboard-v3",
    title,
    updatedAt: new Date().toISOString(),
    children: mergedChildren,
    aiContextMarkdown,
    ...(previewSvg ? { previewSvg } : {}),
    stats: {
      notes: Number(prevStats.notes ?? 0),
      mindmaps: Number(prevStats.mindmaps ?? 0) + compiled.stats.mindmaps,
      shapes: Number(prevStats.shapes ?? 0) + compiled.stats.shapes,
      connectors: Number(prevStats.connectors ?? 0) + compiled.stats.connectors,
      frames: Number(prevStats.frames ?? 0) + compiled.stats.frames,
      links: Number(prevStats.links ?? 0),
      attachments: Number(prevStats.attachments ?? 0),
      drawings: Number(prevStats.drawings ?? 0),
    },
  };

  return {
    json: `${JSON.stringify(envelope, null, 2)}\n`,
    title,
    nodeCount: layout.nodes.length,
    edgeCount: layout.edges.length,
    elementCount: mergedChildren.length,
    addedIds: compiled.addedIds,
  };
}
