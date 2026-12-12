import type { LoomFigmaImportResult } from "@designpod/canvas-contracts";
import type { CanvasLinkedAttachment } from "./canvas-linked-attachments";

export type CanvasFigmaSource = {
  fileKey?: string;
  nodeId?: string;
  sourceUrl?: string;
  snapshotDir: string;
  contextPath: string;
  designSystemPath?: string;
  thumbnailPath?: string;
  renderMode?: "official-rest-svg" | "offline-kiwi";
  frameSize?: { readonly width: number; readonly height: number };
  lastModified?: string;
  syncedAt?: string;
};

const FIGMA_PREVIEW_PATH_RE = /^figma\/([^/]+)\/preview\.html$/i;

export function extractFigmaSnapshotDirFromPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const clean = path.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const match = FIGMA_PREVIEW_PATH_RE.exec(clean);
  return match?.[1] ? `figma/${match[1]}` : undefined;
}

/**
 * Resolves Figma source metadata from either explicit `node.figmaSource` or legacy cards whose
 * `projectFilePath` points at `figma/<slug>/preview.html`.
 */
export function resolveNodeFigmaSource(node: {
  figmaSource?: CanvasFigmaSource;
  projectFilePath?: string;
}): CanvasFigmaSource | undefined {
  if (node.figmaSource?.snapshotDir) return node.figmaSource;
  const dir = extractFigmaSnapshotDirFromPath(node.projectFilePath);
  if (!dir) return undefined;
  return {
    snapshotDir: dir,
    contextPath: `${dir}/DESIGN-context.md`,
    designSystemPath: `${dir}/DESIGN.md`,
  };
}

export function buildFigmaSourceFromResult(result: LoomFigmaImportResult): CanvasFigmaSource {
  const snapshotDir = result.snapshotDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return {
    snapshotDir,
    contextPath: result.contextPath,
    designSystemPath: result.designSystemPath || `${snapshotDir}/DESIGN.md`,
    ...(result.thumbnailPath ? { thumbnailPath: result.thumbnailPath } : {}),
    ...(result.renderMode ? { renderMode: result.renderMode } : {}),
    ...(result.frameSize && result.frameSize.width > 0 && result.frameSize.height > 0
      ? {
          frameSize: {
            width: Math.round(result.frameSize.width),
            height: Math.round(result.frameSize.height),
          },
        }
      : {}),
    ...(result.figmaFileKey ? { fileKey: result.figmaFileKey } : {}),
    ...(result.figmaNodeId ? { nodeId: result.figmaNodeId } : {}),
    ...(result.figmaLastModified ? { lastModified: result.figmaLastModified } : {}),
    ...(result.figmaUrl ? { sourceUrl: result.figmaUrl } : {}),
    syncedAt: new Date().toISOString(),
  };
}

export function buildFigmaSyncUrl(source: CanvasFigmaSource | undefined): string | null {
  if (!source) return null;
  if (source.sourceUrl?.trim()) return source.sourceUrl.trim();
  if (!source.fileKey?.trim()) return null;
  const nodeParam = source.nodeId?.trim()
    ? `?node-id=${encodeURIComponent(source.nodeId.trim().replace(":", "-"))}`
    : "";
  return `https://www.figma.com/design/${encodeURIComponent(source.fileKey.trim())}/design${nodeParam}`;
}

export function computeFigmaCardSize(
  frameSize: { readonly width: number; readonly height: number } | undefined,
  fallback: { readonly width: number; readonly height: number } = { width: 560, height: 380 },
): { width: number; height: number } {
  const rawW = frameSize?.width ?? fallback.width;
  const rawH = frameSize?.height ?? fallback.height;
  const width = Math.max(380, Math.min(720, Math.round(rawW <= 720 ? rawW : (rawW / 1440) * 640)));
  const height = Math.max(260, Math.min(960, Math.round((width * rawH) / Math.max(1, rawW))));
  return { width, height };
}

export function buildFigmaCardLocalAttachments(
  result: LoomFigmaImportResult,
  isZh: boolean,
): CanvasLinkedAttachment[] {
  const snapshotDir = result.snapshotDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const designSystemPath = result.designSystemPath || `${snapshotDir}/DESIGN.md`;
  return [
    {
      name: `${result.label} · DESIGN.md`,
      path: designSystemPath,
      size: 0,
      mimeType: "text/markdown",
      sourceNodeId: "",
    },
    {
      name: `${result.label} · ${isZh ? "设计上下文" : "Figma Context"}`,
      path: result.contextPath,
      size: 0,
      mimeType: "text/markdown",
      sourceNodeId: "",
    },
    {
      name: `${result.label} · Tokens`,
      path: `${snapshotDir}/tokens.json`,
      size: 0,
      mimeType: "application/json",
      sourceNodeId: "",
    },
  ];
}
