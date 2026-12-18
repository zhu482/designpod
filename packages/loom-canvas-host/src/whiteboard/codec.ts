import type { PlaitElement, PlaitTheme, Point, Viewport } from "@plait/core";
import { ThemeColorMode } from "@plait/core";
import type {
  ArrowLineMarkerType,
  ArrowLineShape,
  BasicShapes,
  FlowchartSymbols,
  GeometryShapes,
  PlaitArrowLine,
  PlaitGeometry,
  PlaitVectorLine,
} from "@plait/draw";
import type { MindLayoutType } from "@plait/layouts";
import type { BaseData, MindElement, PlaitMind } from "@plait/mind";
import { isZhLocale } from "../locale-utils";
import type { LoomReasoningStats } from "./paths";
import { reasoningDisplayName } from "./paths";

export type WhiteboardElement = PlaitElement;

export interface LoomPlaitWhiteboardEnvelope {
  format: "loom-whiteboard-v3";
  title: string;
  updatedAt: string;
  children: PlaitElement[];
  viewport?: Viewport;
  theme?: PlaitTheme;
  aiContextMarkdown: string;
  previewPngPath?: string;
  previewVersion?: number;
  previewSvg?: string;
  aiContextPath?: string;
  stats: LoomReasoningStats;
}

export interface LegacyExcalidrawEnvelope {
  format: "loom-whiteboard-v2";
  title: string;
  updatedAt: string;
  elements: readonly Record<string, unknown>[];
  appState?: Record<string, unknown>;
  files?: Record<string, { mimeType?: string; dataURL?: string }>;
  aiContextMarkdown: string;
  previewPngPath?: string;
  previewVersion?: number;
  previewSvg?: string;
  aiContextPath?: string;
  stats: LoomReasoningStats;
}

export interface LegacyLoomReasoningEnvelope {
  format: "loom-reasoning-v1";
  title: string;
  updatedAt: string;
  snapshot: unknown;
  assets?: Record<string, { mimeType: string; base64: string }>;
  aiContextMarkdown: string;
  previewPngPath?: string;
  previewVersion?: number;
  previewSvg?: string;
  aiContextPath?: string;
  stats: LoomReasoningStats;
}

export type LoomAnyWhiteboardEnvelope =
  | LoomPlaitWhiteboardEnvelope
  | LegacyExcalidrawEnvelope
  | LegacyLoomReasoningEnvelope;

export interface ExtractedWhiteboardContext {
  title: string;
  markdown: string;
  stats: LoomReasoningStats;
  hasContent: boolean;
}

export interface LoadedWhiteboardScene {
  title: string;
  children: PlaitElement[];
  viewport?: Viewport;
  theme?: PlaitTheme;
  previewPngPath?: string;
  previewVersion?: number;
  migratedFromLegacy: boolean;
}

const EMPTY_STATS: LoomReasoningStats = {
  notes: 0,
  mindmaps: 0,
  shapes: 0,
  connectors: 0,
  frames: 0,
  links: 0,
  attachments: 0,
  drawings: 0,
};

let fallbackIdCounter = 0;

export function createWhiteboardId(prefix = "wb"): string {
  fallbackIdCounter = (fallbackIdCounter + 1) % 100_000;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${fallbackIdCounter.toString(36)}`;
}

export function extractSlatePlainText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const rec = node as { text?: unknown; children?: unknown[] };
  if (typeof rec.text === "string") return rec.text;
  if (Array.isArray(rec.children)) {
    return rec.children.map((child) => extractSlatePlainText(child)).join("");
  }
  return "";
}

export function makeParagraphElement(text: string): { children: Array<{ text: string }> } {
  return { children: [{ text }] };
}

export function isMindRootElement(el: PlaitElement | null | undefined): el is PlaitMind {
  return Boolean(el && (el.type === "mind" || el.type === "mindmap"));
}

function isDrawGeometry(el: PlaitElement): el is PlaitGeometry {
  return el.type === "geometry";
}

function isArrowLineElement(el: PlaitElement): el is PlaitArrowLine {
  return el.type === "arrow-line";
}

function isVectorLineElement(el: PlaitElement): el is PlaitVectorLine {
  return el.type === "vector-line";
}

function isImageElement(el: PlaitElement): boolean {
  return el.type === "image";
}

function isStickyNoteElement(el: PlaitGeometry): boolean {
  const shape = el.shape as string;
  if (shape === "noteSquare" || shape === "noteCurlyRight" || shape === "noteCurlyLeft") {
    return true;
  }
  const fill = typeof el.fill === "string" ? el.fill.toLowerCase() : "";
  return (
    fill === "#fef9eb" ||
    fill === "#fff8eb" ||
    fill === "#fef9e7" ||
    fill === "#fdf4ee" ||
    fill === "#fff3eb" ||
    fill === "#eff8f3" ||
    fill === "#f6f3fb"
  );
}

function countMindNodes(node: MindElement): number {
  let count = 1;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      count += countMindNodes(child);
    }
  }
  return count;
}

export function computeWhiteboardStats(children: readonly PlaitElement[]): LoomReasoningStats {
  const stats: LoomReasoningStats = { ...EMPTY_STATS };

  for (const el of children) {
    if (!el || typeof el !== "object") continue;
    if (isMindRootElement(el)) {
      stats.mindmaps += 1;
      stats.shapes += countMindNodes(el);
      continue;
    }
    if (isDrawGeometry(el)) {
      if ((el.shape as string) === "text") {
        const text = extractSlatePlainText(el.text);
        if (text.trim()) stats.notes += 1;
      } else if (isStickyNoteElement(el)) {
        stats.notes += 1;
      } else {
        stats.shapes += 1;
      }
      continue;
    }
    if (isArrowLineElement(el)) {
      stats.connectors += 1;
      continue;
    }
    if (isVectorLineElement(el)) {
      stats.drawings += 1;
      continue;
    }
    if (isImageElement(el)) {
      stats.attachments += 1;
    }
  }

  return stats;
}

export function extractWhiteboardAiContext(
  children: readonly PlaitElement[],
  options?: {
    title?: string;
    locale?: string | null;
    selectedIds?: ReadonlySet<string>;
  },
): ExtractedWhiteboardContext {
  const isZh = isZhLocale(options?.locale);
  const title = options?.title?.trim() || (isZh ? "推演白板" : "Whiteboard");
  const selectedIds = options?.selectedIds;
  const scoped: PlaitElement[] = [];
  if (selectedIds && selectedIds.size > 0) {
    const collectSelectedMindSubtrees = (node: MindElement) => {
      if (selectedIds.has(node.id)) {
        scoped.push(node as PlaitElement);
        return;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          collectSelectedMindSubtrees(child);
        }
      }
    };
    for (const el of children) {
      if (selectedIds.has(el.id)) {
        scoped.push(el);
      } else if (isMindRootElement(el)) {
        collectSelectedMindSubtrees(el);
      }
    }
  } else {
    scoped.push(...children);
  }

  const stats = computeWhiteboardStats(scoped);
  const labelById = new Map<string, string>();
  const mindTrees: string[] = [];
  const noteLines: string[] = [];
  const shapeLines: string[] = [];
  const relationLines: string[] = [];

  const collectMindTreeLines = (node: MindElement, depth: number, lines: string[]) => {
    const label = extractSlatePlainText(node.data?.topic).trim() || (isZh ? "未命名节点" : "Topic");
    labelById.set(node.id, label);
    lines.push(`${"  ".repeat(depth)}- ${label}`);
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        collectMindTreeLines(child, depth + 1, lines);
      }
    }
  };

  for (const el of scoped) {
    const isMindNode =
      isMindRootElement(el) ||
      el.type === "mind_child" ||
      Boolean(
        (el as MindElement).data &&
          typeof (el as MindElement).data === "object" &&
          "topic" in (el as MindElement).data,
      );
    if (isMindNode) {
      const lines: string[] = [];
      collectMindTreeLines(el as MindElement, 0, lines);
      if (lines.length > 0) mindTrees.push(lines.join("\n"));
    } else if (isDrawGeometry(el)) {
      const text = extractSlatePlainText(el.text).trim();
      if (text) labelById.set(el.id, text);
      if ((el.shape as string) === "text") {
        if (text) noteLines.push(`- ${text}`);
      } else if (isStickyNoteElement(el)) {
        noteLines.push(`- ${text || (isZh ? "(空便签)" : "(Empty note)")}`);
      } else {
        const shapeTag =
          (el.shape as string) === "diamond"
            ? isZh
              ? "判断"
              : "Decision"
            : (el.shape as string) === "terminal"
              ? isZh
                ? "起止"
                : "Terminal"
              : isZh
                ? "节点"
                : "Node";
        shapeLines.push(`- [${shapeTag}] ${text || el.id}`);
      }
    }
  }

  for (const el of scoped) {
    if (!isArrowLineElement(el)) continue;
    const src = el.source?.boundId ? (labelById.get(el.source.boundId) ?? el.source.boundId) : "";
    const dst = el.target?.boundId ? (labelById.get(el.target.boundId) ?? el.target.boundId) : "";
    const edgeText = Array.isArray(el.texts)
      ? el.texts
          .map((t) => extractSlatePlainText(t?.text).trim())
          .filter(Boolean)
          .join(" / ")
      : "";
    if (src && dst) {
      relationLines.push(edgeText ? `- ${src} --(${edgeText})--> ${dst}` : `- ${src} --> ${dst}`);
    } else if (edgeText) {
      relationLines.push(`- (${edgeText})`);
    }
  }

  const sections: string[] = [
    selectedIds && selectedIds.size > 0
      ? isZh
        ? `# ${title}（已选区域）`
        : `# ${title} (Selected Scope)`
      : `# ${title}`,
  ];
  if (mindTrees.length > 0) {
    sections.push(isZh ? "## 思维导图" : "## Mind Maps", mindTrees.join("\n\n"));
  }
  if (shapeLines.length > 0) {
    sections.push(isZh ? "## 流程节点" : "## Flowchart Nodes", shapeLines.join("\n"));
  }
  if (noteLines.length > 0) {
    sections.push(isZh ? "## 便签与标注" : "## Notes & Labels", noteLines.join("\n"));
  }
  if (relationLines.length > 0) {
    sections.push(isZh ? "## 连接关系" : "## Connections", relationLines.join("\n"));
  }

  const hasContent =
    mindTrees.length > 0 ||
    shapeLines.length > 0 ||
    noteLines.length > 0 ||
    relationLines.length > 0 ||
    stats.attachments > 0 ||
    stats.drawings > 0;

  if (!hasContent) {
    sections.push(isZh ? "（当前白板暂无内容）" : "(This whiteboard is currently empty)");
  }

  return {
    title,
    markdown: sections.join("\n\n"),
    stats,
    hasContent,
  };
}

export function formatReasoningStatsBadge(
  stats: LoomReasoningStats | null | undefined,
  locale?: string | null,
): string {
  if (!stats) return "";
  const isZh = isZhLocale(locale);
  const parts: string[] = [];
  if (stats.mindmaps > 0) {
    parts.push(isZh ? `${stats.mindmaps} 导图` : `${stats.mindmaps} map`);
  }
  if (stats.notes > 0) {
    parts.push(isZh ? `${stats.notes} 便签` : `${stats.notes} note`);
  }
  if (stats.shapes > 0) {
    parts.push(isZh ? `${stats.shapes} 节点` : `${stats.shapes} node`);
  }
  if (stats.connectors > 0) {
    parts.push(isZh ? `${stats.connectors} 连线` : `${stats.connectors} edge`);
  }
  if (parts.length === 0) {
    const otherTotal = stats.frames + stats.links + stats.attachments + stats.drawings;
    if (otherTotal > 0) {
      parts.push(isZh ? `${otherTotal} 元素` : `${otherTotal} items`);
    }
  }
  return parts.join(" · ");
}

function toDataUrlFromAssets(
  assets: Record<string, { mimeType: string; base64: string }> | undefined,
  sourceId: string | undefined,
): string | null {
  if (!assets || !sourceId) return null;
  const hit = assets[sourceId];
  if (!hit?.base64) return null;
  return `data:${hit.mimeType || "image/png"};base64,${hit.base64}`;
}

function readSnapshotDeltaText(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (!Array.isArray(raw)) return "";
  return raw
    .map((item) => {
      if (item && typeof item === "object" && "insert" in item) {
        const val = (item as { insert?: unknown }).insert;
        return typeof val === "string" ? val : "";
      }
      return "";
    })
    .join("")
    .trim();
}

function parseSnapshotXywh(xywh: unknown, fallbackIndex: number): [number, number, number, number] {
  if (typeof xywh === "string") {
    try {
      const arr = JSON.parse(xywh) as unknown;
      if (Array.isArray(arr) && arr.length >= 4 && arr.every((n) => typeof n === "number")) {
        return [arr[0] as number, arr[1] as number, arr[2] as number, arr[3] as number];
      }
    } catch {
      // ignore
    }
  } else if (Array.isArray(xywh) && xywh.length >= 4 && xywh.every((n) => typeof n === "number")) {
    return [xywh[0] as number, xywh[1] as number, xywh[2] as number, xywh[3] as number];
  }
  return [120 + (fallbackIndex % 4) * 220, 120 + Math.floor(fallbackIndex / 4) * 140, 180, 96];
}

/**
 * Migrates legacy v2 Excalidraw elements into native Plait elements (mindmaps become real
 * nested PlaitMind trees; shapes and arrows become PlaitGeometry and bound PlaitArrowLine).
 */
export function migrateExcalidrawToPlait(
  elements: readonly Record<string, unknown>[],
  files?: Record<string, { mimeType?: string; dataURL?: string }>,
): PlaitElement[] {
  const active = elements.filter((el) => el && el.isDeleted !== true);
  const textByContainer = new Map<string, string>();
  for (const el of active) {
    if (el.type === "text" && typeof el.containerId === "string" && typeof el.text === "string") {
      textByContainer.set(el.containerId, el.text);
    }
  }

  const out: PlaitElement[] = [];
  const excalidrawIdToPlaitId = new Map<string, string>();
  const mindNodesByTree = new Map<
    string,
    Array<{ el: Record<string, unknown>; meta: Record<string, unknown>; text: string }>
  >();

  for (const el of active) {
    const custom = el.customData as
      | { loomMindmap?: Record<string, unknown>; loomMindmapEdge?: unknown }
      | undefined;
    if (custom?.loomMindmapEdge) continue;
    if (custom?.loomMindmap && typeof custom.loomMindmap.treeId === "string") {
      const list = mindNodesByTree.get(custom.loomMindmap.treeId) ?? [];
      const id = String(el.id || createWhiteboardId("mm"));
      list.push({
        el,
        meta: custom.loomMindmap,
        text: textByContainer.get(id) ?? (typeof el.text === "string" ? el.text : ""),
      });
      mindNodesByTree.set(custom.loomMindmap.treeId, list);
    }
  }

  // Reconstruct native PlaitMind trees
  for (const [, entries] of mindNodesByTree) {
    const rootEntry = entries.find((e) => e.meta.parentId === null) ?? entries[0];
    if (!rootEntry) continue;

    const childrenByParent = new Map<string, typeof entries>();
    for (const entry of entries) {
      const pid = typeof entry.meta.parentId === "string" ? entry.meta.parentId : null;
      if (!pid) continue;
      const list = childrenByParent.get(pid) ?? [];
      list.push(entry);
      childrenByParent.set(pid, list);
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => Number(a.meta.order ?? 0) - Number(b.meta.order ?? 0));
    }

    const buildMindNode = (
      entry: (typeof entries)[number],
      isRoot: boolean,
    ): MindElement<BaseData> => {
      const origId = String(entry.el.id || createWhiteboardId("mn"));
      const nextId = createWhiteboardId(isRoot ? "mind" : "mnode");
      excalidrawIdToPlaitId.set(origId, nextId);
      const kids = (childrenByParent.get(origId) ?? []).map((kid) => buildMindNode(kid, false));
      const node: MindElement<BaseData> = {
        id: nextId,
        type: isRoot ? "mind" : "mind_child",
        data: {
          topic: makeParagraphElement(entry.text || (isRoot ? "中心主题" : "分支")),
        },
        children: kids,
      };
      if (isRoot) {
        const x = Number(entry.el.x ?? 240);
        const y = Number(entry.el.y ?? 200);
        const layoutStr = entry.meta.layout === "both" ? "standard" : "right";
        (node as PlaitMind).isRoot = true;
        (node as PlaitMind).layout = layoutStr as MindLayoutType;
        (node as PlaitMind).rightNodeCount =
          layoutStr === "standard" ? Math.ceil(kids.length / 2) : kids.length;
        (node as PlaitMind).points = [[x, y]];
      }
      return node;
    };

    out.push(buildMindNode(rootEntry, true));
  }

  const shapeBoxByExId = new Map<string, { x: number; y: number; w: number; h: number }>();

  // Convert standalone shapes, notes, texts, freedraw, images
  for (const el of active) {
    const custom = el.customData as
      | { loomMindmap?: unknown; loomMindmapEdge?: unknown }
      | undefined;
    if (custom?.loomMindmap || custom?.loomMindmapEdge) continue;
    const type = String(el.type || "");
    const origId = String(el.id || createWhiteboardId("el"));
    const x = Number(el.x ?? 100);
    const y = Number(el.y ?? 100);
    const w = Math.max(24, Number(el.width ?? 160));
    const h = Math.max(24, Number(el.height ?? 60));

    if (type === "text" && typeof el.containerId === "string" && el.containerId) {
      continue;
    }

    if (type === "rectangle" || type === "diamond" || type === "ellipse" || type === "text") {
      const nextId = createWhiteboardId("geo");
      excalidrawIdToPlaitId.set(origId, nextId);
      shapeBoxByExId.set(origId, { x, y, w, h });
      const text = type === "text" ? String(el.text || "") : (textByContainer.get(origId) ?? "");
      const flowKind = (custom as { loomFlow?: { kind?: string } } | undefined)?.loomFlow?.kind;
      const shape: GeometryShapes =
        type === "text"
          ? ("text" as BasicShapes)
          : type === "diamond" || flowKind === "decision"
            ? ("diamond" as BasicShapes)
            : type === "ellipse"
              ? ("ellipse" as BasicShapes)
              : flowKind === "terminal"
                ? ("terminal" as FlowchartSymbols)
                : ("roundRectangle" as BasicShapes);

      const bg = typeof el.backgroundColor === "string" ? el.backgroundColor : "#ffffff";
      const stroke = typeof el.strokeColor === "string" ? el.strokeColor : "#d8dce4";
      const geom: PlaitGeometry = {
        id: nextId,
        type: "geometry",
        shape,
        angle: 0,
        opacity: 1,
        points: [
          [x, y],
          [x + w, y + h],
        ],
        strokeColor: stroke,
        fill: bg === "transparent" ? "#ffffff" : bg,
        strokeWidth: Number(el.strokeWidth ?? 1.5),
        text: makeParagraphElement(text),
      };
      out.push(geom);
      continue;
    }

    if (type === "freedraw" && Array.isArray(el.points) && el.points.length >= 2) {
      const pts: Point[] = (el.points as Array<[number, number]>)
        .filter((p) => Array.isArray(p) && p.length >= 2)
        .map(([px, py]) => [x + Number(px), y + Number(py)] as Point);
      if (pts.length >= 2) {
        const vec: PlaitVectorLine = {
          id: createWhiteboardId("vec"),
          type: "vector-line",
          shape: "curve" as PlaitVectorLine["shape"],
          points: pts,
          strokeColor: typeof el.strokeColor === "string" ? el.strokeColor : "#141518",
          strokeWidth: Number(el.strokeWidth ?? 2),
          opacity: 1,
        };
        out.push(vec);
      }
      continue;
    }

    if (type === "image" && typeof el.fileId === "string" && files?.[el.fileId]?.dataURL) {
      out.push({
        id: createWhiteboardId("img"),
        type: "image",
        angle: 0,
        points: [
          [x, y],
          [x + w, y + h],
        ],
        url: files[el.fileId]!.dataURL!,
      });
    }
  }

  // Convert bound/unbound arrows to PlaitArrowLine
  for (const el of active) {
    const custom = el.customData as { loomMindmapEdge?: unknown } | undefined;
    if (custom?.loomMindmapEdge || el.type !== "arrow") continue;
    const sb = el.startBinding as { elementId?: string; fixedPoint?: [number, number] } | null;
    const eb = el.endBinding as { elementId?: string; fixedPoint?: [number, number] } | null;
    const x = Number(el.x ?? 0);
    const y = Number(el.y ?? 0);
    const rawPts = Array.isArray(el.points)
      ? (el.points as Array<[number, number]>)
      : [
          [0, 0],
          [120, 0],
        ];
    const first = rawPts[0] ?? [0, 0];
    const last = rawPts[rawPts.length - 1] ?? [120, 0];
    const srcBound = sb?.elementId ? excalidrawIdToPlaitId.get(sb.elementId) : undefined;
    const dstBound = eb?.elementId ? excalidrawIdToPlaitId.get(eb.elementId) : undefined;
    const label = textByContainer.get(String(el.id || ""));

    const arrow: PlaitArrowLine = {
      id: createWhiteboardId("arr"),
      type: "arrow-line",
      shape: (el.elbowed ? "elbow" : "curve") as ArrowLineShape,
      points: [
        [x + Number(first[0]), y + Number(first[1])],
        [x + Number(last[0]), y + Number(last[1])],
      ],
      source: {
        ...(srcBound ? { boundId: srcBound } : {}),
        connection: sb?.fixedPoint ?? [1, 0.5],
        marker: "none" as ArrowLineMarkerType,
      },
      target: {
        ...(dstBound ? { boundId: dstBound } : {}),
        connection: eb?.fixedPoint ?? [0, 0.5],
        marker: "arrow" as ArrowLineMarkerType,
      },
      texts: label ? [{ text: makeParagraphElement(label), position: 0.5 }] : [],
      strokeColor: typeof el.strokeColor === "string" ? el.strokeColor : "#7c8394",
      strokeWidth: Number(el.strokeWidth ?? 1.5),
      opacity: 1,
    };
    out.push(arrow);
  }

  return out;
}

/**
 * Migrates legacy BlockSuite snapshots (`loom-reasoning-v1`) into native Plait elements.
 */
export function migrateBlocksuiteSnapshotToPlait(
  snapshot: unknown,
  assets?: Record<string, { mimeType: string; base64: string }>,
): PlaitElement[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const blocks = (snapshot as { blocks?: unknown }).blocks as
    | {
        children?: Array<{
          "prop:elements"?: { value?: Record<string, Record<string, unknown>> };
          children?: Array<Record<string, unknown>>;
        }>;
      }
    | undefined;
  const surface = blocks?.children?.find((child) => child && "prop:elements" in child);
  const rawMap = surface?.["prop:elements"]?.value;
  const out: PlaitElement[] = [];
  const idMap = new Map<string, string>();

  if (rawMap && typeof rawMap === "object") {
    let idx = 0;
    for (const el of Object.values(rawMap)) {
      if (!el || typeof el !== "object") continue;
      const origId = String(el.id || `bs_${idx}`);
      const [x, y, w, h] = parseSnapshotXywh(el.xywh, idx);
      idx += 1;

      if (el.type === "mindmap") {
        const treeJson = (
          el.children as { json?: Record<string, { text?: string; parent?: string }> } | undefined
        )?.json;
        if (treeJson && typeof treeJson === "object") {
          const entries = Object.entries(treeJson);
          const rootId = entries.find(([, v]) => !v?.parent)?.[0] ?? entries[0]?.[0];
          if (rootId) {
            const kidsByParent = new Map<string, Array<[string, string]>>();
            for (const [nid, meta] of entries) {
              if (meta?.parent) {
                const list = kidsByParent.get(meta.parent) ?? [];
                list.push([nid, readSnapshotDeltaText(meta.text) || "分支"]);
                kidsByParent.set(meta.parent, list);
              }
            }
            const build = (nid: string, label: string, isRoot: boolean): MindElement<BaseData> => ({
              id: createWhiteboardId(isRoot ? "mind" : "mnode"),
              type: isRoot ? "mind" : "mind_child",
              data: { topic: makeParagraphElement(label) },
              children: (kidsByParent.get(nid) ?? []).map(([cid, clabel]) =>
                build(cid, clabel, false),
              ),
              ...(isRoot
                ? {
                    isRoot: true,
                    layout: "right" as MindLayoutType,
                    rightNodeCount: (kidsByParent.get(nid) ?? []).length,
                    points: [[x, y]],
                  }
                : {}),
            });
            out.push(
              build(rootId, readSnapshotDeltaText(treeJson[rootId]?.text) || "中心主题", true),
            );
          }
        }
      } else if (el.type === "shape" || el.type === "text") {
        const nextId = createWhiteboardId("geo");
        idMap.set(origId, nextId);
        const text = readSnapshotDeltaText(el.text);
        const shapeType =
          el.shapeType === "diamond"
            ? "diamond"
            : el.shapeType === "ellipse"
              ? "ellipse"
              : "roundRectangle";
        out.push({
          id: nextId,
          type: "geometry",
          shape: (el.type === "text" ? "text" : shapeType) as GeometryShapes,
          angle: 0,
          opacity: 1,
          points: [
            [x, y],
            [x + Math.max(40, w), y + Math.max(32, h)],
          ],
          fill: "#ffffff",
          strokeColor: "#d8dce4",
          strokeWidth: 1.5,
          text: makeParagraphElement(text),
        } as PlaitGeometry);
      } else if (el.type === "connector") {
        const src = (el.source as { id?: string } | undefined)?.id;
        const dst = (el.target as { id?: string } | undefined)?.id;
        out.push({
          id: createWhiteboardId("arr"),
          type: "arrow-line",
          shape: "elbow" as ArrowLineShape,
          points: [
            [x, y],
            [x + 120, y],
          ],
          source: {
            ...(src && idMap.has(src) ? { boundId: idMap.get(src) } : {}),
            connection: [1, 0.5],
            marker: "none" as ArrowLineMarkerType,
          },
          target: {
            ...(dst && idMap.has(dst) ? { boundId: idMap.get(dst) } : {}),
            connection: [0, 0.5],
            marker: "arrow" as ArrowLineMarkerType,
          },
          texts: [],
          strokeColor: "#7c8394",
          strokeWidth: 1.5,
          opacity: 1,
        } as PlaitArrowLine);
      }
    }
  }

  // Note & image blocks directly under root surface children
  const pageBlocks =
    (blocks as { children?: Array<Record<string, unknown>> } | undefined)?.children ?? [];
  for (let i = 0; i < pageBlocks.length; i += 1) {
    const block = pageBlocks[i];
    if (!block || block["sys:flavour"] === "affine:surface") continue;
    if (block["sys:flavour"] === "affine:note") {
      const [nx, ny, nw, nh] = parseSnapshotXywh(block["prop:xywh"], i);
      const childrenArr = Array.isArray(block.children) ? block.children : [];
      const text = childrenArr
        .map((c) => readSnapshotDeltaText((c as Record<string, unknown>)["prop:text"]))
        .filter(Boolean)
        .join("\n");
      if (text) {
        out.push({
          id: createWhiteboardId("note"),
          type: "geometry",
          shape: "roundRectangle" as GeometryShapes,
          angle: 0,
          opacity: 1,
          points: [
            [nx, ny],
            [nx + Math.max(160, nw), ny + Math.max(88, nh)],
          ],
          fill: "#fef9eb",
          strokeColor: "#e5c879",
          strokeWidth: 1.25,
          text: makeParagraphElement(text),
        } as PlaitGeometry);
      }
    } else if (block["sys:flavour"] === "affine:image") {
      const [ix, iy, iw, ih] = parseSnapshotXywh(block["prop:xywh"], i);
      const dataUrl = toDataUrlFromAssets(assets, String(block["prop:sourceId"] || ""));
      if (dataUrl) {
        out.push({
          id: createWhiteboardId("img"),
          type: "image",
          angle: 0,
          points: [
            [ix, iy],
            [ix + Math.max(120, iw), iy + Math.max(80, ih)],
          ],
          url: dataUrl,
        });
      }
    }
  }

  return out;
}

export function parseReasoningFileEnvelope(
  rawText: string,
  filePath?: string,
  locale?: string | null,
): LoomAnyWhiteboardEnvelope | null {
  if (!rawText?.trim()) return null;
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;

    if (parsed.format === "loom-whiteboard-v3" && Array.isArray(parsed.children)) {
      const children = parsed.children as PlaitElement[];
      return {
        format: "loom-whiteboard-v3",
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title
            : reasoningDisplayName(filePath ?? "", locale),
        updatedAt:
          typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
        children,
        ...(parsed.viewport && typeof parsed.viewport === "object"
          ? { viewport: parsed.viewport as Viewport }
          : {}),
        ...(parsed.theme && typeof parsed.theme === "object"
          ? { theme: parsed.theme as PlaitTheme }
          : {}),
        aiContextMarkdown:
          typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "",
        ...(typeof parsed.previewPngPath === "string"
          ? { previewPngPath: parsed.previewPngPath }
          : {}),
        ...(typeof parsed.previewVersion === "number"
          ? { previewVersion: parsed.previewVersion }
          : {}),
        ...(typeof parsed.previewSvg === "string" && parsed.previewSvg.trim().startsWith("<svg")
          ? { previewSvg: parsed.previewSvg }
          : {}),
        ...(typeof parsed.aiContextPath === "string"
          ? { aiContextPath: parsed.aiContextPath }
          : {}),
        stats: (parsed.stats as LoomReasoningStats | undefined) ?? computeWhiteboardStats(children),
      };
    }

    if (parsed.format === "loom-whiteboard-v2" && Array.isArray(parsed.elements)) {
      const elements = parsed.elements as readonly Record<string, unknown>[];
      return {
        format: "loom-whiteboard-v2",
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title
            : reasoningDisplayName(filePath ?? "", locale),
        updatedAt:
          typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
        elements,
        ...(parsed.appState && typeof parsed.appState === "object"
          ? { appState: parsed.appState as Record<string, unknown> }
          : {}),
        ...(parsed.files && typeof parsed.files === "object"
          ? { files: parsed.files as LegacyExcalidrawEnvelope["files"] }
          : {}),
        aiContextMarkdown:
          typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "",
        ...(typeof parsed.previewPngPath === "string"
          ? { previewPngPath: parsed.previewPngPath }
          : {}),
        ...(typeof parsed.previewVersion === "number"
          ? { previewVersion: parsed.previewVersion }
          : {}),
        ...(typeof parsed.previewSvg === "string" && parsed.previewSvg.trim().startsWith("<svg")
          ? { previewSvg: parsed.previewSvg }
          : {}),
        ...(typeof parsed.aiContextPath === "string"
          ? { aiContextPath: parsed.aiContextPath }
          : {}),
        stats: (parsed.stats as LoomReasoningStats | undefined) ?? { ...EMPTY_STATS },
      };
    }

    if (parsed.type === "excalidraw" && Array.isArray(parsed.elements)) {
      const elements = parsed.elements as readonly Record<string, unknown>[];
      const title = reasoningDisplayName(filePath ?? "", locale);
      return {
        format: "loom-whiteboard-v2",
        title,
        updatedAt: new Date().toISOString(),
        elements,
        ...(parsed.files && typeof parsed.files === "object"
          ? { files: parsed.files as LegacyExcalidrawEnvelope["files"] }
          : {}),
        aiContextMarkdown: "",
        stats: { ...EMPTY_STATS },
      };
    }

    if (
      parsed.format === "loom-reasoning-v1" &&
      parsed.snapshot &&
      typeof parsed.snapshot === "object"
    ) {
      return {
        format: "loom-reasoning-v1",
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title
            : reasoningDisplayName(filePath ?? "", locale),
        updatedAt:
          typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
        snapshot: parsed.snapshot,
        ...(parsed.assets && typeof parsed.assets === "object"
          ? { assets: parsed.assets as Record<string, { mimeType: string; base64: string }> }
          : {}),
        aiContextMarkdown:
          typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "",
        ...(typeof parsed.previewPngPath === "string"
          ? { previewPngPath: parsed.previewPngPath }
          : {}),
        ...(typeof parsed.previewVersion === "number"
          ? { previewVersion: parsed.previewVersion }
          : {}),
        ...(typeof parsed.previewSvg === "string" && parsed.previewSvg.trim().startsWith("<svg")
          ? { previewSvg: parsed.previewSvg }
          : {}),
        ...(typeof parsed.aiContextPath === "string"
          ? { aiContextPath: parsed.aiContextPath }
          : {}),
        stats: (parsed.stats as LoomReasoningStats | undefined) ?? { ...EMPTY_STATS },
      };
    }
  } catch {
    // Malformed / empty JSON initializes a fresh whiteboard
  }
  return null;
}

export function loadWhiteboardScene(
  rawText: string,
  filePath: string,
  locale?: string | null,
): LoadedWhiteboardScene {
  const fallbackTitle = reasoningDisplayName(filePath, locale);
  const envelope = parseReasoningFileEnvelope(rawText, filePath, locale);
  if (!envelope) {
    return {
      title: fallbackTitle,
      children: [],
      migratedFromLegacy: false,
    };
  }
  if (envelope.format === "loom-whiteboard-v3") {
    return {
      title: envelope.title || fallbackTitle,
      children: envelope.children,
      ...(envelope.viewport ? { viewport: envelope.viewport } : {}),
      ...(envelope.theme ? { theme: envelope.theme } : {}),
      ...(envelope.previewPngPath ? { previewPngPath: envelope.previewPngPath } : {}),
      ...(envelope.previewVersion !== undefined ? { previewVersion: envelope.previewVersion } : {}),
      migratedFromLegacy: false,
    };
  }
  if (envelope.format === "loom-whiteboard-v2") {
    return {
      title: envelope.title || fallbackTitle,
      children: migrateExcalidrawToPlait(envelope.elements, envelope.files),
      ...(envelope.previewPngPath ? { previewPngPath: envelope.previewPngPath } : {}),
      ...(envelope.previewVersion !== undefined ? { previewVersion: envelope.previewVersion } : {}),
      migratedFromLegacy: true,
    };
  }
  return {
    title: envelope.title || fallbackTitle,
    children: migrateBlocksuiteSnapshotToPlait(envelope.snapshot, envelope.assets),
    ...(envelope.previewPngPath ? { previewPngPath: envelope.previewPngPath } : {}),
    ...(envelope.previewVersion !== undefined ? { previewVersion: envelope.previewVersion } : {}),
    migratedFromLegacy: true,
  };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = typeof reader.result === "string" ? reader.result : "";
        const comma = str.indexOf(",");
        resolve(comma >= 0 ? str.slice(comma + 1) : str);
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buf.length; i += 1) {
    binary += String.fromCharCode(buf[i]!);
  }
  return typeof btoa === "function" ? btoa(binary) : "";
}

export function base64ToBlob(base64: string, mimeType = "image/png"): Blob {
  const binary = typeof atob === "function" ? atob(base64) : "";
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

interface PreviewBox {
  kind: "rect" | "ellipse" | "diamond" | "line" | "text";
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  stroke: string;
  strokeWidth?: number;
  dashed?: boolean;
  hasArrow?: boolean;
  isBackdrop?: boolean;
  curveMode?: "straight" | "elbow" | "curve" | "mind";
  srcConn?: [number, number];
  dstConn?: [number, number];
  text?: string;
  textColor?: string;
  textAlign?: "left" | "center" | "right";
  bold?: boolean;
  edgeLabel?: string;
  edgeLabelPoint?: [number, number];
  points?: Point[];
}

function adaptPreviewFill(rawFill: string | undefined, isDark: boolean): string {
  if (!rawFill) return isDark ? "#1e2025" : "#ffffff";
  if (!isDark) return rawFill;
  const lower = rawFill.toLowerCase();
  if (lower === "#ffffff" || lower === "#fff") return "#202228";
  if (lower === "#fcfcfb" || lower === "#fafaf9" || lower === "#f8fafc") return "#181a1f";
  return rawFill;
}

function adaptPreviewStroke(
  rawStroke: string | undefined,
  isDark: boolean,
  fallback: string,
): string {
  if (!rawStroke) return fallback;
  if (!isDark) return rawStroke;
  const lower = rawStroke.toLowerCase();
  if (lower === "#18181b" || lower === "#141518") return "#e4e4e7";
  if (lower === "#e7e5e4" || lower === "#e5e5e4" || lower === "#d6d3d1") return "#3a3d46";
  return rawStroke;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function pointAlongPolyline(points: readonly Point[], ratio: number): [number, number] {
  if (points.length === 0) return [0, 0];
  if (points.length === 1) return [points[0]![0], points[0]![1]];
  const clamped = Math.max(0.05, Math.min(0.95, ratio));
  let total = 0;
  const segs: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
    segs.push(len);
    total += len;
  }
  if (total <= 0.5) {
    const last = points[points.length - 1]!;
    return [(points[0]![0] + last[0]) / 2, (points[0]![1] + last[1]) / 2];
  }
  let target = total * clamped;
  for (let i = 0; i < segs.length; i += 1) {
    const len = segs[i]!;
    if (target <= len || i === segs.length - 1) {
      const t = len > 0.5 ? target / len : 0.5;
      const a = points[i]!;
      const b = points[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    target -= len;
  }
  const mid = points[Math.floor(points.length / 2)]!;
  return [mid[0], mid[1]];
}

function extractArrowLabel(
  el: PlaitArrowLine | PlaitVectorLine,
): { text: string; position: number } | null {
  const texts = (el as { texts?: Array<{ text?: unknown; position?: number }> }).texts;
  if (!Array.isArray(texts) || texts.length === 0) return null;
  for (const item of texts) {
    const label = extractSlatePlainText(item?.text).trim();
    if (label) {
      return {
        text: label,
        position:
          typeof item.position === "number" && Number.isFinite(item.position) ? item.position : 0.5,
      };
    }
  }
  return null;
}

function extractTextAlignAndBold(node: unknown): {
  align?: "left" | "center" | "right";
  bold?: boolean;
} {
  if (!node || typeof node !== "object") return {};
  const rec = node as { align?: unknown; children?: Array<{ bold?: unknown }> };
  const align =
    rec.align === "left" || rec.align === "center" || rec.align === "right" ? rec.align : undefined;
  const bold = Array.isArray(rec.children) ? rec.children[0]?.bold === true : undefined;
  return { ...(align ? { align } : {}), ...(bold ? { bold } : {}) };
}

function estimatePreviewLabelWidth(text: string, fontSize = 13.5): number {
  let width = 0;
  for (const ch of text) {
    width += /[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/.test(ch)
      ? fontSize * 1.02
      : fontSize * 0.58;
  }
  return Math.ceil(width);
}

function flattenChildrenToPreviewBoxes(
  children: readonly PlaitElement[],
  isDark: boolean,
): PreviewBox[] {
  const out: PreviewBox[] = [];
  const defaultStroke = isDark ? "#7c8394" : "#cbd5e1";

  interface MeasuredMindTree {
    label: string;
    depth: number;
    w: number;
    h: number;
    subtreeH: number;
    children: MeasuredMindTree[];
  }

  const MIND_GAP_X = 54;
  const MIND_GAP_Y = 14;
  const MIND_BRANCH_GAP_Y = 22;
  const branchColors = ["#b8acd6", "#e3a688", "#88bea4", "#8cb0d9"];

  const measureMindTree = (node: MindElement, depth: number): MeasuredMindTree => {
    const raw = extractSlatePlainText(node.data?.topic).trim() || "Topic";
    const label = raw.length > 26 ? `${raw.slice(0, 25)}…` : raw;
    const fontSize = depth === 0 ? 14 : depth === 1 ? 13.5 : 12.5;
    const textW = estimatePreviewLabelWidth(label, fontSize);
    const padX = depth === 0 ? 34 : depth === 1 ? 28 : 24;
    const w = Math.max(depth === 0 ? 132 : 96, Math.min(340, textW + padX));
    const h = depth === 0 ? 44 : depth === 1 ? 38 : 34;
    const kids = Array.isArray(node.children) ? node.children : [];
    const measuredKids = kids.map((child) => measureMindTree(child, depth + 1));
    const gapY = depth === 0 ? MIND_BRANCH_GAP_Y : MIND_GAP_Y;
    const kidsTotalH =
      measuredKids.length > 0
        ? measuredKids.reduce((sum, k) => sum + k.subtreeH, 0) +
          gapY * Math.max(0, measuredKids.length - 1)
        : 0;
    return {
      label,
      depth,
      w,
      h,
      subtreeH: Math.max(h, kidsTotalH),
      children: measuredKids,
    };
  };

  const placeMindTree = (
    node: MeasuredMindTree,
    x: number,
    topY: number,
    branchIndex: number,
  ): number => {
    const selfY = topY + (node.subtreeH - node.h) / 2;
    const centerY = selfY + node.h / 2;
    const fill =
      node.depth === 0
        ? isDark
          ? "#f5f5f7"
          : "#18181b"
        : node.depth === 1
          ? isDark
            ? "#23252c"
            : "#ffffff"
          : isDark
            ? "#1e2026"
            : "#fafaf9";
    const stroke =
      node.depth === 0
        ? fill
        : node.depth === 1
          ? branchColors[branchIndex % branchColors.length]!
          : isDark
            ? "#3a3d46"
            : "#e7e5e4";
    const textColor =
      node.depth === 0 ? (isDark ? "#141518" : "#ffffff") : isDark ? "#f5f5f7" : "#18181b";

    out.push({
      kind: "rect",
      x,
      y: selfY,
      w: node.w,
      h: node.h,
      fill,
      stroke,
      strokeWidth: node.depth <= 1 ? 1.5 : 1.1,
      text: node.label,
      textColor,
      bold: node.depth <= 1,
    });

    if (node.children.length > 0) {
      const gapY = node.depth === 0 ? MIND_BRANCH_GAP_Y : MIND_GAP_Y;
      const kidsTotalH =
        node.children.reduce((sum, k) => sum + k.subtreeH, 0) +
        gapY * Math.max(0, node.children.length - 1);
      let cursorY = topY + (node.subtreeH - kidsTotalH) / 2;
      const childX = x + node.w + MIND_GAP_X;
      for (let i = 0; i < node.children.length; i += 1) {
        const child = node.children[i]!;
        const childBranchIdx = node.depth === 0 ? i : branchIndex;
        const childCenterY = placeMindTree(child, childX, cursorY, childBranchIdx);
        out.push({
          kind: "line",
          x: x + node.w,
          y: Math.min(centerY, childCenterY),
          w: MIND_GAP_X,
          h: Math.max(2, Math.abs(childCenterY - centerY)),
          stroke: branchColors[childBranchIdx % branchColors.length]!,
          strokeWidth: node.depth === 0 ? 1.6 : 1.25,
          curveMode: "mind",
          points: [
            [x + node.w, centerY],
            [childX, childCenterY],
          ],
        });
        cursorY += child.subtreeH + gapY;
      }
    }

    return centerY;
  };

  for (const el of children) {
    if (isMindRootElement(el)) {
      const rootPt = Array.isArray(el.points) && el.points[0] ? el.points[0] : [200, 180];
      const measured = measureMindTree(el, 0);
      placeMindTree(measured, rootPt[0] ?? 200, rootPt[1] ?? 180, 0);
    } else if (isDrawGeometry(el) && Array.isArray(el.points) && el.points.length >= 2) {
      const [p1, p2] = el.points;
      const x = Math.min(p1[0], p2[0]);
      const y = Math.min(p1[1], p2[1]);
      const w = Math.max(12, Math.abs(p2[0] - p1[0]));
      const h = Math.max(12, Math.abs(p2[1] - p1[1]));
      const shape = el.shape as string;
      const text = extractSlatePlainText(el.text).trim();
      const rawFill = typeof el.fill === "string" ? el.fill : undefined;
      const rawStroke = typeof el.strokeColor === "string" ? el.strokeColor : undefined;
      const textMeta = extractTextAlignAndBold(el.text);
      const isBackdrop = shape !== "text" && shape !== "diamond" && shape !== "ellipse" && !text;
      out.push({
        kind:
          shape === "diamond"
            ? "diamond"
            : shape === "ellipse"
              ? "ellipse"
              : shape === "text"
                ? "text"
                : "rect",
        x,
        y,
        w,
        h,
        fill: adaptPreviewFill(rawFill, isDark),
        stroke: adaptPreviewStroke(rawStroke, isDark, defaultStroke),
        strokeWidth: Number(el.strokeWidth ?? 1.5),
        dashed: (el as { strokeStyle?: string }).strokeStyle === "dashed",
        ...(isBackdrop ? { isBackdrop: true } : {}),
        text,
        textColor:
          rawFill === "#141518" || rawFill === "#18181b"
            ? "#ffffff"
            : shape === "text"
              ? isDark
                ? "#a1a1aa"
                : "#78716c"
              : isDark
                ? "#f5f5f7"
                : "#141518",
        ...(textMeta.align ? { textAlign: textMeta.align } : {}),
        ...(textMeta.bold ? { bold: textMeta.bold } : {}),
      });
    } else if (
      (isArrowLineElement(el) || isVectorLineElement(el)) &&
      Array.isArray(el.points) &&
      el.points.length >= 2
    ) {
      const xs = el.points.map((p) => p[0]);
      const ys = el.points.map((p) => p[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const arrowLabel = extractArrowLabel(el);
      const rawShape =
        typeof (el as { shape?: unknown }).shape === "string"
          ? ((el as { shape: string }).shape as string).toLowerCase()
          : "";
      const curveMode: PreviewBox["curveMode"] =
        rawShape === "curve"
          ? "curve"
          : rawShape === "elbow"
            ? "elbow"
            : rawShape === "straight"
              ? "straight"
              : el.points.length > 2
                ? "elbow"
                : "straight";
      const srcConnRaw = (el as { source?: { connection?: unknown } }).source?.connection;
      const dstConnRaw = (el as { target?: { connection?: unknown } }).target?.connection;
      const toConn = (raw: unknown): [number, number] | undefined =>
        Array.isArray(raw) &&
        raw.length >= 2 &&
        typeof raw[0] === "number" &&
        typeof raw[1] === "number"
          ? [raw[0], raw[1]]
          : undefined;
      const srcConn = toConn(srcConnRaw);
      const dstConn = toConn(dstConnRaw);
      out.push({
        kind: "line",
        x: minX,
        y: minY,
        w: Math.max(4, Math.max(...xs) - minX),
        h: Math.max(4, Math.max(...ys) - minY),
        stroke: adaptPreviewStroke(
          typeof el.strokeColor === "string" ? el.strokeColor : undefined,
          isDark,
          defaultStroke,
        ),
        strokeWidth: Number(el.strokeWidth ?? 1.5),
        dashed: (el as { strokeStyle?: string }).strokeStyle === "dashed",
        hasArrow: isArrowLineElement(el),
        curveMode,
        ...(srcConn ? { srcConn } : {}),
        ...(dstConn ? { dstConn } : {}),
        ...(arrowLabel
          ? {
              edgeLabel: arrowLabel.text,
              edgeLabelPoint: pointAlongPolyline(el.points, arrowLabel.position),
            }
          : {}),
        points: el.points,
      });
    }
  }
  return out;
}

export function renderWhiteboardFallbackDataUrl(
  children: readonly PlaitElement[],
  isDark = false,
): string | null {
  if (typeof document === "undefined" || children.length === 0) return null;
  const boxes = flattenChildrenToPreviewBoxes(children, isDark);
  if (boxes.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const pad = 28;
  const bw = Math.max(40, maxX - minX + pad * 2);
  const bh = Math.max(40, maxY - minY + pad * 2);
  const outW = 1280;
  const outH = 800;
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = isDark ? "#18191d" : "#f5f5f7";
  ctx.fillRect(0, 0, outW, outH);

  const scale = Math.min(outW / bw, outH / bh);
  const offsetX = (outW - bw * scale) / 2 - (minX - pad) * scale;
  const offsetY = (outH - bh * scale) / 2 - (minY - pad) * scale;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  for (const b of boxes) {
    ctx.strokeStyle = b.stroke;
    ctx.lineWidth = b.strokeWidth ?? 1.5;
    ctx.setLineDash(b.dashed ? [6, 4] : []);
    if (b.kind === "line" && b.points && b.points.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(b.points[0]![0], b.points[0]![1]);
      for (let i = 1; i < b.points.length; i += 1) {
        ctx.lineTo(b.points[i]![0], b.points[i]![1]);
      }
      ctx.stroke();
      if (b.hasArrow) {
        const last = b.points[b.points.length - 1]!;
        const prev = b.points[b.points.length - 2]!;
        const angle = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
        const headLen = 9;
        ctx.setLineDash([]);
        ctx.fillStyle = b.stroke;
        ctx.beginPath();
        ctx.moveTo(last[0], last[1]);
        ctx.lineTo(
          last[0] - headLen * Math.cos(angle - Math.PI / 6),
          last[1] - headLen * Math.sin(angle - Math.PI / 6),
        );
        ctx.lineTo(
          last[0] - headLen * Math.cos(angle + Math.PI / 6),
          last[1] - headLen * Math.sin(angle + Math.PI / 6),
        );
        ctx.closePath();
        ctx.fill();
      }
    } else if (b.kind === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
      if (b.fill) {
        ctx.fillStyle = b.fill;
        ctx.fill();
      }
      ctx.stroke();
    } else if (b.kind === "diamond") {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      ctx.beginPath();
      ctx.moveTo(cx, b.y);
      ctx.lineTo(b.x + b.w, cy);
      ctx.lineTo(cx, b.y + b.h);
      ctx.lineTo(b.x, cy);
      ctx.closePath();
      if (b.fill) {
        ctx.fillStyle = b.fill;
        ctx.fill();
      }
      ctx.stroke();
    } else if (b.kind === "rect") {
      drawRoundedRectPath(ctx, b.x, b.y, b.w, b.h, 10);
      if (b.fill) {
        ctx.fillStyle = b.fill;
        ctx.fill();
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    if (b.text && b.kind !== "line") {
      const lines = b.text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const primary = lines[0]?.slice(0, 24) ?? "";
      const secondary = lines[1]?.slice(0, 28) ?? "";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (secondary && b.h >= 52) {
        ctx.fillStyle = b.textColor ?? b.stroke;
        ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(primary, b.x + b.w / 2, b.y + b.h / 2 - 9, b.w - 16);
        ctx.fillStyle = isDark ? "#a1a1aa" : "#78716c";
        ctx.font = '400 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(secondary, b.x + b.w / 2, b.y + b.h / 2 + 10, b.w - 16);
      } else {
        ctx.fillStyle = b.textColor ?? b.stroke;
        ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(primary, b.x + b.w / 2, b.y + b.h / 2, b.w - 14);
      }
    }
  }

  ctx.restore();
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function connNormalVector(conn: [number, number] | undefined): [number, number] | null {
  if (!conn) return null;
  const [cx, cy] = conn;
  if (cy <= 0.15) return [0, -1];
  if (cy >= 0.85) return [0, 1];
  if (cx <= 0.15) return [-1, 0];
  if (cx >= 0.85) return [1, 0];
  return null;
}

function buildRoundedElbowSvgPath(points: readonly Point[], radius = 12): string {
  if (points.length < 2) return "";
  const r1 = (n: number) => Math.round(n * 10) / 10;
  if (points.length === 2) {
    return `M ${r1(points[0]![0])} ${r1(points[0]![1])} L ${r1(points[1]![0])} ${r1(points[1]![1])}`;
  }
  const segs: string[] = [`M ${r1(points[0]![0])} ${r1(points[0]![1])}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 2 || len2 < 2) {
      segs.push(`L ${r1(curr[0])} ${r1(curr[1])}`);
      continue;
    }
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    const ax = curr[0] + (v1x / len1) * r;
    const ay = curr[1] + (v1y / len1) * r;
    const bx = curr[0] + (v2x / len2) * r;
    const by = curr[1] + (v2y / len2) * r;
    segs.push(`L ${r1(ax)} ${r1(ay)} Q ${r1(curr[0])} ${r1(curr[1])} ${r1(bx)} ${r1(by)}`);
  }
  const last = points[points.length - 1]!;
  segs.push(`L ${r1(last[0])} ${r1(last[1])}`);
  return segs.join(" ");
}

function buildConnectorSvgPath(b: PreviewBox): {
  d: string;
  arrowAngle: number;
  labelPoint?: [number, number];
} {
  const pts = b.points ?? [];
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;

  if (b.curveMode === "mind" && pts.length === 2) {
    const [x1, y1] = first;
    const [x2, y2] = last;
    const dx = x2 - x1;
    const c1x = x1 + dx * 0.52;
    const c2x = x2 - dx * 0.48;
    return {
      d: `M ${r1(x1)} ${r1(y1)} C ${r1(c1x)} ${r1(y1)}, ${r1(c2x)} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`,
      arrowAngle: Math.atan2(0, dx || 1),
    };
  }

  if (b.curveMode === "curve") {
    if (pts.length === 2) {
      const [x1, y1] = first;
      const [x2, y2] = last;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy);
      const handle = Math.max(24, Math.min(110, dist * 0.42));
      const srcN = connNormalVector(b.srcConn);
      const dstN = connNormalVector(b.dstConn);
      let c1x: number;
      let c1y: number;
      let c2x: number;
      let c2y: number;
      if (srcN && dstN) {
        c1x = x1 + srcN[0] * handle;
        c1y = y1 + srcN[1] * handle;
        c2x = x2 + dstN[0] * handle;
        c2y = y2 + dstN[1] * handle;
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        c1x = x1 + dx * 0.5;
        c1y = y1;
        c2x = x2 - dx * 0.5;
        c2y = y2;
      } else {
        c1x = x1;
        c1y = y1 + dy * 0.5;
        c2x = x2;
        c2y = y2 - dy * 0.5;
      }
      const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
      const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
      return {
        d: `M ${r1(x1)} ${r1(y1)} C ${r1(c1x)} ${r1(c1y)}, ${r1(c2x)} ${r1(c2y)}, ${r1(x2)} ${r1(y2)}`,
        arrowAngle: Math.atan2(y2 - c2y, x2 - c2x),
        labelPoint: [midX, midY],
      };
    }
    const segs: string[] = [`M ${r1(first[0])} ${r1(first[1])}`];
    for (let i = 1; i < pts.length - 1; i += 1) {
      const curr = pts[i]!;
      const next = pts[i + 1]!;
      const mx = i === pts.length - 2 ? next[0] : (curr[0] + next[0]) / 2;
      const my = i === pts.length - 2 ? next[1] : (curr[1] + next[1]) / 2;
      segs.push(`Q ${r1(curr[0])} ${r1(curr[1])} ${r1(mx)} ${r1(my)}`);
    }
    const prev = pts[pts.length - 2]!;
    return {
      d: segs.join(" "),
      arrowAngle: Math.atan2(last[1] - prev[1], last[0] - prev[0]),
    };
  }

  if (b.curveMode === "elbow" || pts.length > 2) {
    const prev = pts[pts.length - 2]!;
    return {
      d: buildRoundedElbowSvgPath(pts, 12),
      arrowAngle: Math.atan2(last[1] - prev[1], last[0] - prev[0]),
    };
  }

  const prev = pts[pts.length - 2]!;
  return {
    d: `M ${r1(first[0])} ${r1(first[1])} L ${r1(last[0])} ${r1(last[1])}`,
    arrowAngle: Math.atan2(last[1] - prev[1], last[0] - prev[0]),
  };
}

export function renderWhiteboardSvgDataUrl(
  children: readonly PlaitElement[],
  isDark = false,
): string | null {
  if (children.length === 0) return null;
  const boxes = flattenChildrenToPreviewBoxes(children, isDark);
  if (boxes.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const pad = 32;
  const vx = Math.round(minX - pad);
  const vy = Math.round(minY - pad);
  const vw = Math.max(120, Math.round(maxX - minX + pad * 2));
  const vh = Math.max(80, Math.round(maxY - minY + pad * 2));
  const knockoutBg = isDark ? "#18191d" : "#ffffff";
  const subColor = isDark ? "#a1a1aa" : "#78716c";
  const fontFamily =
    "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

  const backdrops: PreviewBox[] = [];
  const connectors: PreviewBox[] = [];
  const headerTexts: PreviewBox[] = [];
  const foregroundNodes: PreviewBox[] = [];
  for (const b of boxes) {
    if (b.kind === "line") connectors.push(b);
    else if (b.kind === "text") headerTexts.push(b);
    else if (b.isBackdrop) backdrops.push(b);
    else foregroundNodes.push(b);
  }

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">`,
    `<defs><filter id="wb-card-shadow" x="-8%" y="-12%" width="116%" height="132%"><feDropShadow dx="0" dy="1" stdDeviation="2" flood-color="#18181b" flood-opacity="${isDark ? "0.22" : "0.05"}"/></filter></defs>`,
  ];
  if (isDark) {
    parts.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#18191d" />`);
  }

  const renderShapeBox = (b: PreviewBox, withShadow: boolean) => {
    const strokeW = b.strokeWidth ?? 1.5;
    const dashAttr = b.dashed ? ' stroke-dasharray="5 4"' : "";
    const filterAttr = withShadow && !b.dashed ? ' filter="url(#wb-card-shadow)"' : "";

    if (b.kind === "ellipse") {
      parts.push(
        `<ellipse cx="${(b.x + b.w / 2).toFixed(1)}" cy="${(b.y + b.h / 2).toFixed(1)}" rx="${(b.w / 2).toFixed(1)}" ry="${(b.h / 2).toFixed(1)}" fill="${escapeXmlAttr(b.fill ?? "none")}" stroke="${escapeXmlAttr(b.stroke)}" stroke-width="${strokeW}"${dashAttr}${filterAttr} />`,
      );
    } else if (b.kind === "diamond") {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      parts.push(
        `<polygon points="${cx.toFixed(1)},${b.y.toFixed(1)} ${(b.x + b.w).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(b.y + b.h).toFixed(1)} ${b.x.toFixed(1)},${cy.toFixed(1)}" fill="${escapeXmlAttr(b.fill ?? "none")}" stroke="${escapeXmlAttr(b.stroke)}" stroke-width="${strokeW}" stroke-linejoin="round"${dashAttr}${filterAttr} />`,
      );
    } else if (b.kind === "rect") {
      const r = Math.min(b.isBackdrop ? 16 : 12, b.w / 2, b.h / 2);
      parts.push(
        `<rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="${r.toFixed(1)}" fill="${escapeXmlAttr(b.fill ?? "none")}" stroke="${escapeXmlAttr(b.stroke)}" stroke-width="${strokeW}"${dashAttr}${filterAttr} />`,
      );
    }

    if (b.text) {
      const lines = b.text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const primary = lines[0]?.slice(0, 28) ?? "";
      const secondary = lines[1]?.slice(0, 32) ?? "";
      const color = escapeXmlAttr(b.textColor ?? b.stroke);
      if (b.kind === "text") {
        const anchor =
          b.textAlign === "left" ? "start" : b.textAlign === "right" ? "end" : "middle";
        const tx =
          b.textAlign === "left"
            ? b.x + 2
            : b.textAlign === "right"
              ? b.x + b.w - 2
              : b.x + b.w / 2;
        const ty = b.y + b.h / 2 + 4.5;
        parts.push(
          `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" fill="${color}" font-size="13" font-weight="${b.bold ? "600" : "500"}" stroke="${knockoutBg}" stroke-width="4" stroke-linejoin="round" paint-order="stroke" font-family="${fontFamily}">${escapeXmlAttr(primary)}</text>`,
        );
      } else if (secondary && b.h >= 48) {
        const cx = (b.x + b.w / 2).toFixed(1);
        const cy = b.y + b.h / 2;
        parts.push(
          `<text x="${cx}" y="${(cy - 6).toFixed(1)}" text-anchor="middle" fill="${color}" font-size="13.5" font-weight="600" font-family="${fontFamily}">${escapeXmlAttr(primary)}</text>`,
          `<text x="${cx}" y="${(cy + 13).toFixed(1)}" text-anchor="middle" fill="${subColor}" font-size="11.5" font-weight="400" font-family="${fontFamily}">${escapeXmlAttr(secondary)}</text>`,
        );
      } else if (primary) {
        const cx = (b.x + b.w / 2).toFixed(1);
        const cy = (b.y + b.h / 2 + 4.5).toFixed(1);
        parts.push(
          `<text x="${cx}" y="${cy}" text-anchor="middle" fill="${color}" font-size="13.5" font-weight="${b.bold ? "600" : "500"}" font-family="${fontFamily}">${escapeXmlAttr(primary)}</text>`,
        );
      }
    }
  };

  for (const b of backdrops) renderShapeBox(b, false);

  const labelDraws: Array<{ x: number; y: number; text: string }> = [];
  for (const b of connectors) {
    if (!b.points || b.points.length < 2) continue;
    const strokeW = b.strokeWidth ?? 1.5;
    const dashAttr = b.dashed ? ' stroke-dasharray="5 4"' : "";
    const { d, arrowAngle, labelPoint } = buildConnectorSvgPath(b);
    parts.push(
      `<path d="${d}" fill="none" stroke="${escapeXmlAttr(b.stroke)}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`,
    );
    if (b.hasArrow) {
      const last = b.points[b.points.length - 1]!;
      const headLen = 8.5;
      const p1x = (last[0] - headLen * Math.cos(arrowAngle - Math.PI / 6)).toFixed(1);
      const p1y = (last[1] - headLen * Math.sin(arrowAngle - Math.PI / 6)).toFixed(1);
      const p2x = (last[0] - headLen * Math.cos(arrowAngle + Math.PI / 6)).toFixed(1);
      const p2y = (last[1] - headLen * Math.sin(arrowAngle + Math.PI / 6)).toFixed(1);
      parts.push(
        `<polygon points="${last[0].toFixed(1)},${last[1].toFixed(1)} ${p1x},${p1y} ${p2x},${p2y}" fill="${escapeXmlAttr(b.stroke)}" />`,
      );
    }
    if (b.edgeLabel) {
      const pt = labelPoint ?? b.edgeLabelPoint;
      if (pt) labelDraws.push({ x: pt[0], y: pt[1], text: b.edgeLabel });
    }
  }

  for (const lbl of labelDraws) {
    const clipped = lbl.text.slice(0, 14);
    const pillW = Math.max(36, clipped.length * 11 + 14);
    parts.push(
      `<rect x="${(lbl.x - pillW / 2).toFixed(1)}" y="${(lbl.y - 10).toFixed(1)}" width="${pillW}" height="20" rx="6" fill="${knockoutBg}" />`,
      `<text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 4).toFixed(1)}" text-anchor="middle" fill="${subColor}" font-size="11.5" font-family="${fontFamily}">${escapeXmlAttr(clipped)}</text>`,
    );
  }

  for (const b of headerTexts) renderShapeBox(b, false);
  for (const b of foregroundNodes) renderShapeBox(b, true);

  parts.push("</svg>");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(parts.join(""))}`;
}

export function renderWhiteboardEnvelopeFallbackDataUrl(
  envelope: LoomAnyWhiteboardEnvelope | null | undefined,
  isDark = false,
): string | null {
  if (!envelope) return null;
  if (envelope.format === "loom-whiteboard-v3") {
    if (!isDark && envelope.previewSvg?.trim().startsWith("<svg")) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(envelope.previewSvg)}`;
    }
    return renderWhiteboardSvgDataUrl(envelope.children, isDark);
  }
  if (envelope.format === "loom-whiteboard-v2") {
    return renderWhiteboardSvgDataUrl(
      migrateExcalidrawToPlait(envelope.elements, envelope.files),
      isDark,
    );
  }
  return renderWhiteboardSvgDataUrl(
    migrateBlocksuiteSnapshotToPlait(envelope.snapshot, envelope.assets),
    isDark,
  );
}

export function resolvePlaitThemeForScheme(isDark: boolean): PlaitTheme {
  return {
    themeColorMode: isDark ? ThemeColorMode.dark : ThemeColorMode.default,
  };
}
