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
  text?: string;
  textColor?: string;
  points?: Point[];
}

function flattenChildrenToPreviewBoxes(
  children: readonly PlaitElement[],
  isDark: boolean,
): PreviewBox[] {
  const out: PreviewBox[] = [];
  const defaultStroke = isDark ? "#7c8394" : "#cbd5e1";

  const collectMindBoxes = (node: MindElement, x: number, y: number, depth: number): number => {
    const label = extractSlatePlainText(node.data?.topic).trim() || "Topic";
    const w = depth === 0 ? 156 : 128;
    const h = depth === 0 ? 44 : 36;
    const branchColors = ["#b8acd6", "#e3a688", "#88bea4", "#8cb0d9"];
    const fill = depth === 0 ? (isDark ? "#f5f5f7" : "#141518") : isDark ? "#23252c" : "#ffffff";
    const stroke = depth === 0 ? fill : branchColors[Math.max(0, depth - 1) % branchColors.length]!;
    const textColor =
      depth === 0 ? (isDark ? "#141518" : "#ffffff") : isDark ? "#f5f5f7" : "#141518";
    const kids = Array.isArray(node.children) ? node.children : [];
    const totalKidsH = kids.length > 0 ? kids.length * 50 - 14 : h;
    const selfY = y + Math.max(0, (totalKidsH - h) / 2);

    out.push({
      kind: "rect",
      x,
      y: selfY,
      w,
      h,
      fill,
      stroke,
      strokeWidth: 1.5,
      text: label,
      textColor,
    });

    let cursorY = y;
    for (let i = 0; i < kids.length; i += 1) {
      const child = kids[i]!;
      const childX = x + w + 56;
      const usedH = collectMindBoxes(child, childX, cursorY, depth + 1);
      const childMidY = cursorY + Math.min(usedH, 36) / 2;
      out.push({
        kind: "line",
        x: x + w,
        y: selfY + h / 2,
        w: 56,
        h: Math.abs(childMidY - (selfY + h / 2)),
        stroke: branchColors[i % branchColors.length]!,
        points: [
          [x + w, selfY + h / 2],
          [childX, childMidY],
        ],
      });
      cursorY += Math.max(50, usedH + 14);
    }
    return Math.max(h, cursorY - y);
  };

  for (const el of children) {
    if (isMindRootElement(el)) {
      const rootPt = Array.isArray(el.points) && el.points[0] ? el.points[0] : [200, 180];
      collectMindBoxes(el, rootPt[0] ?? 200, rootPt[1] ?? 180, 0);
    } else if (isDrawGeometry(el) && Array.isArray(el.points) && el.points.length >= 2) {
      const [p1, p2] = el.points;
      const x = Math.min(p1[0], p2[0]);
      const y = Math.min(p1[1], p2[1]);
      const w = Math.max(12, Math.abs(p2[0] - p1[0]));
      const h = Math.max(12, Math.abs(p2[1] - p1[1]));
      const shape = el.shape as string;
      const text = extractSlatePlainText(el.text).trim();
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
        fill: typeof el.fill === "string" ? el.fill : isDark ? "#1e2025" : "#ffffff",
        stroke: typeof el.strokeColor === "string" ? el.strokeColor : defaultStroke,
        strokeWidth: Number(el.strokeWidth ?? 1.5),
        dashed: (el as { strokeStyle?: string }).strokeStyle === "dashed",
        text,
        textColor: el.fill === "#141518" ? "#ffffff" : isDark ? "#f5f5f7" : "#141518",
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
      out.push({
        kind: "line",
        x: minX,
        y: minY,
        w: Math.max(4, Math.max(...xs) - minX),
        h: Math.max(4, Math.max(...ys) - minY),
        stroke: typeof el.strokeColor === "string" ? el.strokeColor : defaultStroke,
        strokeWidth: Number(el.strokeWidth ?? 1.5),
        dashed: (el as { strokeStyle?: string }).strokeStyle === "dashed",
        hasArrow: isArrowLineElement(el),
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
  const outW = 640;
  const outH = 400;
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

export function renderWhiteboardEnvelopeFallbackDataUrl(
  envelope: LoomAnyWhiteboardEnvelope | null | undefined,
  isDark = false,
): string | null {
  if (!envelope) return null;
  if (envelope.format === "loom-whiteboard-v3") {
    return renderWhiteboardFallbackDataUrl(envelope.children, isDark);
  }
  if (envelope.format === "loom-whiteboard-v2") {
    return renderWhiteboardFallbackDataUrl(
      migrateExcalidrawToPlait(envelope.elements, envelope.files),
      isDark,
    );
  }
  return renderWhiteboardFallbackDataUrl(
    migrateBlocksuiteSnapshotToPlait(envelope.snapshot, envelope.assets),
    isDark,
  );
}

export function resolvePlaitThemeForScheme(isDark: boolean): PlaitTheme {
  return {
    themeColorMode: isDark ? ThemeColorMode.dark : ThemeColorMode.default,
  };
}
