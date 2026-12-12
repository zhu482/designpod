import { cr } from "../locales/canvas-remainder";
import type { CanvasBasicNode } from "../workbench/BasicCanvasNode";
import { resolveNodeFigmaSource } from "../workbench/figma-canvas-card";
import { getCanvasActiveLocale } from "./canvas-locale";

export type CanvasObjectReference = {
  projectId: string;
  nodeId: string;
  kind: "text" | "page" | "sketch" | "clip";
  label: string;
  text: string;
  path?: string;
  format?: "html" | "presentation";
  intent: "reference" | "modify";
  requestId?: string;
};
type Handler = (reference: CanvasObjectReference) => void;
/** Read-only, live object preview; never grants modification authority. */
export type CanvasObjectPreview = {
  label: string;
  text: string;
  path?: string;
  format?: "html" | "presentation";
  revision?: string;
  shots?: string[];
};
const previewListeners = new Map<string, Set<() => void>>();
export function subscribeCanvasObjectPreviews(projectId: string, listener: () => void) {
  const listeners = previewListeners.get(projectId) ?? new Set<() => void>();
  listeners.add(listener);
  previewListeners.set(projectId, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) previewListeners.delete(projectId);
  };
}
export function readCanvasObjectPreview(projectId: string, nodeId: string) {
  return canvases.get(projectId)?.preview?.(nodeId) ?? null;
}
let stager: Handler | null = null;
const navigators = new Map<string, (nodeId: string) => void>();
export function registerCanvasNavigator(projectId: string, navigate: (nodeId: string) => void) {
  navigators.set(projectId, navigate);
  return () => {
    if (navigators.get(projectId) === navigate) navigators.delete(projectId);
  };
}
export function revealCanvasObject(projectId: string, nodeId: string) {
  const navigate = navigators.get(projectId);
  if (!navigate) throw new Error(cr().targetCanvasClosed);
  navigate(nodeId);
}
const canvases = new Map<
  string,
  {
    preview?: (nodeId: string) => CanvasObjectPreview | null;
    read: (nodeId: string) => CanvasObjectReference | null;
    focus: (nodeId: string) => boolean;
    prepare: (reference: CanvasObjectReference, requestId: string) => Promise<void>;
    fail: (nodeId: string, requestId: string, error: string) => void;
  }
>();
export function setCanvasObjectStager(next: Handler | null) {
  stager = next;
}
export function stageCanvasObject(reference: CanvasObjectReference) {
  if (!stager) throw new Error(cr().canvasNoChat);
  stager(reference);
}
export function registerCanvasObjects(
  projectId: string,
  handlers: NonNullable<ReturnType<typeof canvases.get>>,
) {
  canvases.set(projectId, handlers);
  previewListeners.get(projectId)?.forEach((listener) => listener());
  return () => {
    if (canvases.get(projectId) !== handlers) return;
    canvases.delete(projectId);
    previewListeners.get(projectId)?.forEach((listener) => listener());
  };
}
export function focusCanvasObject(projectId: string, nodeId: string): boolean {
  return canvases.get(projectId)?.focus(nodeId) ?? false;
}
export function readCanvasObject(projectId: string, nodeId: string) {
  return canvases.get(projectId)?.read(nodeId) ?? null;
}
export function continueCanvasObject(projectId: string, nodeId: string) {
  const reference = readCanvasObject(projectId, nodeId);
  if (!reference) throw new Error(cr().openTargetCanvas);
  stageCanvasObject({ ...reference, intent: "modify" });
}
export function prepareCanvasObject(reference: CanvasObjectReference, requestId: string) {
  const handlers = canvases.get(reference.projectId);
  if (!handlers) throw new Error(cr().openTargetCanvas2);
  return handlers.prepare(reference, requestId);
}
export function failCanvasObject(
  reference: CanvasObjectReference,
  requestId: string,
  error: string,
) {
  canvases.get(reference.projectId)?.fail(reference.nodeId, requestId, error);
}
export function canvasObjectReference(
  projectId: string,
  node: CanvasBasicNode,
  intent: CanvasObjectReference["intent"],
): CanvasObjectReference {
  if (node.kind === "clip") {
    const clips = node.clipTimeline?.clips || [];
    const total = clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
    const summary = clips.length
      ? `${clips.length} clips · ${total.toFixed(1)}s: ${clips.map((c) => `${c.name} (${c.duration.toFixed(1)}s)`).join(", ")}`
      : "Empty timeline";
    return {
      projectId,
      nodeId: node.id,
      kind: "clip",
      label: node.title || cr().canvasObject,
      text: summary,
      path: node.projectFilePath,
      intent,
    };
  }
  if (node.kind === "browser") {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const sessionId = `node-${node.id.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 48)}`;
    const urlLine = node.browserUrl
      ? isZh
        ? `当前网址：${node.browserUrl}`
        : `Current URL: ${node.browserUrl}`
      : isZh
        ? "当前尚未打开网址"
        : "No page loaded yet";
    const summary = [
      isZh
        ? `画布浏览器节点（node_id: ${node.id}，session_id: ${sessionId}）`
        : `Canvas browser node (node_id: ${node.id}, session_id: ${sessionId})`,
      urlLine,
      node.text?.trim()
        ? `${isZh ? "页面摘要：" : "Page summary:"}\n${node.text.trim().slice(0, 1200)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    return {
      projectId,
      nodeId: node.id,
      kind: "page",
      label: node.browserTitle || node.title || (isZh ? "浏览器" : "Browser"),
      text: summary,
      intent,
    };
  }
  if (node.kind === "design-system") {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const dsTitle =
      node.designSystemSnapshot?.name || node.title || (isZh ? "设计规范" : "Design System");
    const summary = [
      isZh
        ? `设计规范卡片（${dsTitle}${node.designSystemId ? ` · id: ${node.designSystemId}` : ""}）`
        : `Design system card (${dsTitle}${node.designSystemId ? ` · id: ${node.designSystemId}` : ""})`,
      node.text?.trim() ? node.text.trim() : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      projectId,
      nodeId: node.id,
      kind: "text",
      label: dsTitle,
      text: summary,
      intent,
    };
  }
  if (node.kind === "video") {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const activeVideo =
      node.videoResults?.find((r) => r.id === node.activeVideoResultId) ||
      node.videoResults?.[node.videoResults.length - 1];
    return {
      projectId,
      nodeId: node.id,
      kind: "clip",
      label: node.title || (isZh ? "视频" : "Video"),
      text: node.text?.trim() || "",
      path: activeVideo?.path || node.projectFilePath,
      intent,
    };
  }
  if (node.kind === "storyboard") {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const shots = node.storyboard?.shots || [];
    const summary = shots.length
      ? `${shots.length} ${isZh ? "个镜头" : "shots"}: ${shots
          .slice(0, 6)
          .map((s, i) => `${String(i + 1).padStart(2, "0")} ${s.description || ""}`)
          .join(" / ")
          .slice(0, 400)}`
      : node.storyboardPrompt || "";
    return {
      projectId,
      nodeId: node.id,
      kind: "text",
      label: node.title || (isZh ? "镜头脚本" : "Storyboard"),
      text: summary,
      path: node.projectFilePath,
      intent,
    };
  }
  if (
    node.kind === "table" ||
    node.kind === "chart" ||
    node.kind === "audio" ||
    node.kind === "artifact"
  ) {
    const fallbackLabels: Record<"table" | "chart" | "audio" | "artifact", [string, string]> = {
      table: ["表格", "Table"],
      chart: ["图表", "Chart"],
      audio: ["音频", "Audio"],
      artifact: ["产物", "Artifact"],
    };
    const isZh = getCanvasActiveLocale() === "zh-CN";
    return {
      projectId,
      nodeId: node.id,
      kind: node.kind === "audio" ? "clip" : "text",
      label: node.title || (isZh ? fallbackLabels[node.kind][0] : fallbackLabels[node.kind][1]),
      text: node.text || "",
      path: node.projectFilePath,
      intent,
    };
  }
  if (node.kind !== "text" && node.kind !== "page" && node.kind !== "sketch")
    throw new Error(cr().objectNoChatEdit);
  const figmaSource = resolveNodeFigmaSource(node);
  if (figmaSource) {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const dsPath = figmaSource.designSystemPath || `${figmaSource.snapshotDir}/DESIGN.md`;
    const ctxPath = figmaSource.contextPath || `${figmaSource.snapshotDir}/DESIGN-context.md`;
    const summary = isZh
      ? `Figma 设计稿（${node.title || "Figma"}）：请优先读取 ${dsPath}、${ctxPath} 与 ${figmaSource.snapshotDir}/tree.json、tokens.json 还原或扩展该设计，不要直接读取 preview.html 里的原始 SVG 代码。`
      : `Figma design (${node.title || "Figma"}): Read ${dsPath}, ${ctxPath}, ${figmaSource.snapshotDir}/tree.json, and tokens.json to modify or extend this design. Do not dump raw SVG markup from preview.html.`;
    return {
      projectId,
      nodeId: node.id,
      kind: "page",
      label: node.title || "Figma",
      text: summary,
      path: ctxPath,
      format: node.artifactFormat,
      intent,
      requestId: node.generation?.requestId,
    };
  }
  return {
    projectId,
    nodeId: node.id,
    kind: node.kind,
    label: node.title || cr().canvasObject,
    text: node.text || "",
    path: node.projectFilePath,
    format: node.artifactFormat,
    intent,
    requestId: node.generation?.requestId,
  };
}
