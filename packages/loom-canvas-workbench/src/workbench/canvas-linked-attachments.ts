import type { CanvasTableData, CanvasVisualBriefData } from "@designpod/canvas-contracts";
import {
  canvasTextPath,
  PROJECT_LAYOUT,
  parseVisualBriefData,
  projectLayoutPath,
  serializeVisualBriefSummary,
} from "@designpod/canvas-contracts";
import { cr } from "../locales/canvas-remainder";
import { getCanvasActiveLocale } from "../platform/canvas-locale";
import { resolveCanvasEdgeKind } from "./canvas-edge-rules";
import { clipCompositionKey } from "./clip-editor-session";
import type { CanvasClipTimeline } from "./clip-timeline";
import type { CanvasFigmaSource } from "./figma-canvas-card";
import { resolveNodeFigmaSource } from "./figma-canvas-card";
import type { StoryboardPlan } from "./storyboard-card";
import { storyboardPlanToText } from "./storyboard-card";

export type CanvasLinkedAttachment = {
  validationError?: string;
  name: string;
  path: string;
  size: number;
  mimeType: string;
  /** The edge source that contributed this attachment. */
  sourceNodeId: string;
  /** Individual member node id when resolved from a multi-item group. */
  sourceMemberId?: string;
  /** Zero-based row index when resolved from an Ordered Table Group (`layoutMode === "table"`). */
  sourceRowIndex?: number;
  /** Row identifier when resolved from an Ordered Table Group. */
  sourceRowId?: string;
  /** Upstream card revision timestamp when known (used to trigger live re-sync / HTML re-bake). */
  sourceUpdatedAt?: string | number;
  /** 1-hop upstream canvas node IDs that fed into `sourceNodeId` (e.g. still image -> derived video). */
  derivedFromNodeIds?: string[];
  /** Original image dimensions, used by downstream media nodes to follow the source ratio. */
  naturalWidth?: number;
  naturalHeight?: number;
  /** Canvas-native text that has not been materialized as a project file yet. */
  content?: string;
};

type BasicArtifactSource = {
  id: string;
  kind:
    | "text"
    | "sketch"
    | "page"
    | "image"
    | "artifact"
    | "storyboard"
    | "video"
    | "clip"
    | "browser"
    | "design-system"
    | "brief"
    | "table"
    | "chart"
    | "audio";
  title?: string;
  text?: string;
  designSystemId?: string;
  figmaSource?: CanvasFigmaSource;
  browserUrl?: string;
  browserTitle?: string;
  storyboard?: StoryboardPlan;
  projectFilePath?: string;
  clipTimeline?: CanvasClipTimeline;
  clipExportKey?: string;
  generation?: {
    previewPath?: string;
  };
  sourceMime?: string;
  tableData?: CanvasTableData;
  briefData?: CanvasVisualBriefData;
  artifactFormat?: "html" | "presentation";
  updatedAt?: string | number;
};

type ImageArtifactSource = {
  id: string;
  path?: string;
  name?: string;
  groupId?: string;
  sourceInstanceId?: string;
  embeddedInSource?: boolean;
  naturalWidth?: number;
  naturalHeight?: number;
};

export type CanvasAttachmentMediaKind = "image" | "video" | "audio" | "text" | "file";

const IMAGE_PATH_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_PATH_RE = /\.(mp4|mov|webm|mkv|m4v|avi)$/i;
const AUDIO_PATH_RE = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const TEXT_PATH_RE = /\.(md|markdown|txt|html?|json|csv|xml|ya?ml|css|js|ts|tsx|jsx)$/i;

/** Canonical MIME + extension classifier so binary audio/video are never misread as text. */
export function classifyCanvasAttachmentMedia(
  attachment: Pick<CanvasLinkedAttachment, "mimeType" | "path">,
): CanvasAttachmentMediaKind {
  const mime = (attachment.mimeType || "").toLowerCase().trim();
  const path = (attachment.path || "").trim();
  if (mime.startsWith("image/") || (!mime && IMAGE_PATH_RE.test(path))) return "image";
  if (mime.startsWith("video/") || VIDEO_PATH_RE.test(path)) return "video";
  if (mime.startsWith("audio/") || AUDIO_PATH_RE.test(path)) return "audio";
  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    TEXT_PATH_RE.test(path)
  )
    return "text";
  return "file";
}

type CanvasEdgeLike = {
  id?: string;
  source: string;
  target: string;
  data?: {
    edgeKind?: "data" | "provenance" | "structural" | string;
    skipSourceContext?: boolean;
    paused?: boolean;
    generated?: boolean;
  };
};

function baseName(path: string): string {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || path;
}

function defaultBasicPath(source: BasicArtifactSource): string | undefined {
  if (
    source.kind === "clip" &&
    source.clipExportKey &&
    source.clipTimeline &&
    source.clipExportKey !== clipCompositionKey(source.clipTimeline)
  )
    return undefined;
  if (source.projectFilePath) return source.projectFilePath;
  // HTML/PPT generators know their durable output path before the run reaches
  // its terminal state. The live preview already reads this same file, so a
  // downstream edge must expose it as the source attachment as well; otherwise
  // the connection is visible on canvas but the target composer looks empty.
  if (source.generation?.previewPath) return source.generation.previewPath;
  if (source.kind === "text") return canvasTextPath(source.id);
  if (source.kind === "sketch") return `canvas-${source.id}.reasoning.json`;
  if (source.kind === "browser") return `inputs/collected/browser-${source.id}.md`;
  if (source.kind === "design-system")
    return `inputs/design-systems/${source.designSystemId || source.id}-DESIGN.md`;
  if (source.kind === "storyboard")
    return projectLayoutPath(PROJECT_LAYOUT.storyboards, `${source.id}.md`);
  return undefined;
}

function basicInlineContent(source: BasicArtifactSource): string | undefined {
  if (source.kind === "text" || source.kind === "design-system") return source.text;
  if (source.kind === "brief") {
    const parsed =
      parseVisualBriefData(source.briefData, source.title) ??
      parseVisualBriefData(source.text, source.title);
    return parsed ? serializeVisualBriefSummary(parsed, source.title) : source.text;
  }
  if (source.kind === "browser") {
    const isZh = getCanvasActiveLocale() === "zh-CN";
    const url = (source as { browserUrl?: string }).browserUrl;
    const title =
      (source as { browserTitle?: string; title?: string }).browserTitle || source.title;
    const parts = [
      title ? `# ${title}` : "",
      url ? (isZh ? `网址：${url}` : `URL: ${url}`) : "",
      source.text?.trim() || "",
    ].filter(Boolean);
    return parts.length > 0 ? parts.join("\n\n") : undefined;
  }
  if (source.kind === "storyboard" && source.storyboard)
    return storyboardPlanToText(source.storyboard);
  if (source.kind === "table" && !source.projectFilePath && source.tableData?.columns?.length) {
    const cols = source.tableData.columns;
    const rows = source.tableData.rows.slice(0, 40);
    const esc = (v: string) => v.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    const header = cols.map(esc).join(" | ");
    const sep = cols.map(() => "---").join(" | ");
    const body = rows.map((r) => cols.map((_, i) => esc(r[i] ?? "")).join(" | "));
    return [`| ${header} |`, `| ${sep} |`, ...body.map((line) => `| ${line} |`)].join("\n");
  }
  return undefined;
}

function imageMime(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase();
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "gif") return "image/gif";
  if (extension === "webp") return "image/webp";
  if (extension === "svg") return "image/svg+xml";
  return "image/png";
}

function basicMime(source: BasicArtifactSource, path: string): string {
  if (source.kind === "sketch") return "application/json";
  if (source.sourceMime) return source.sourceMime;
  if (
    source.kind === "text" ||
    source.kind === "brief" ||
    source.kind === "storyboard" ||
    source.kind === "browser" ||
    source.kind === "design-system"
  )
    return "text/markdown";
  if (source.kind === "page" || /\.html?$/i.test(path)) return "text/html";
  if (/\.csv$/i.test(path)) return "text/csv";
  if (/\.tsv$/i.test(path)) return "text/tab-separated-values";
  if (/\.xlsx$/i.test(path))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.xlsm$/i.test(path)) return "application/vnd.ms-excel.sheet.macroenabled.12";
  if (/\.xls$/i.test(path)) return "application/vnd.ms-excel";
  if (/\.docx$/i.test(path))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (/\.doc$/i.test(path)) return "application/msword";
  if (/\.rtf$/i.test(path)) return "application/rtf";
  if (/\.(mp4|mov|m4v|webm)$/i.test(path))
    return path.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4";
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(path))
    return path.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg";
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) return imageMime(path);
  return "application/octet-stream";
}

const READABLE_JSON_KEYS = new Set([
  "title",
  "text",
  "label",
  "content",
  "note",
  "summary",
  "markdown",
  "description",
  "name",
  "heading",
  "body",
]);

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function collectReadableJsonStrings(value: unknown, out: string[], depth = 0): void {
  if (depth > 8 || out.length >= 200 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectReadableJsonStrings(item, out, depth + 1);
    }
    return;
  }
  if (typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (
        trimmed &&
        trimmed.length <= 2000 &&
        READABLE_JSON_KEYS.has(key.toLowerCase()) &&
        !/^(#[0-9a-f]{3,8}|rgba?\(|https?:\/\/\S+$)/i.test(trimmed)
      ) {
        if (out[out.length - 1] !== trimmed) out.push(trimmed);
      }
    } else if (entry && typeof entry === "object") {
      collectReadableJsonStrings(entry, out, depth + 1);
    }
  }
}

/**
 * Extracts clean human-readable text from HTML pages/decks, whiteboard `.reasoning.json`,
 * or plain text/markdown so downstream AI prompts never receive raw CSS/JS/JSON noise
 * and large HTML files are distilled rather than silently dropped.
 */
export function extractReadableCanvasAttachmentText(
  raw: string,
  mimeType = "",
  path = "",
  maxChars = 24_000,
): string {
  const input = raw.trim();
  if (!input) return "";

  const lowerMime = mimeType.toLowerCase();
  const lowerPath = path.toLowerCase();
  let extracted = input;

  if (lowerMime.includes("html") || /\.html?$/i.test(lowerPath)) {
    const titleMatch = input.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? decodeBasicHtmlEntities(titleMatch[1] ?? "")
          .replace(/\s+/g, " ")
          .trim()
      : "";
    const stripped = decodeBasicHtmlEntities(
      input
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|svg|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(
          /<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/header|\/footer)[^>]*>/gi,
          "\n",
        )
        .replace(/<[^>]+>/g, " "),
    )
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    extracted = title && !stripped.startsWith(title) ? `# ${title}\n\n${stripped}` : stripped;
  } else if (
    lowerPath.endsWith(".reasoning.json") ||
    lowerMime.includes("json") ||
    lowerPath.endsWith(".json")
  ) {
    try {
      const parsed: unknown = JSON.parse(input);
      const lines: string[] = [];
      collectReadableJsonStrings(parsed, lines);
      const isZh = getCanvasActiveLocale() === "zh-CN";
      extracted =
        lines.length > 0
          ? lines.join("\n")
          : isZh
            ? "（白板暂无可提取的文字节点）"
            : "(No text nodes in whiteboard)";
    } catch {
      extracted = input;
    }
  }

  if (extracted.length <= maxChars) return extracted;
  const isZh = getCanvasActiveLocale() === "zh-CN";
  return `${extracted.slice(0, maxChars).trimEnd()}\n${isZh ? "…（内容较长，已截断保留核心部分）" : "…(truncated to keep core content)"}`;
}

/**
 * Resolve one canvas output into project-backed attachments.
 *
 * This is intentionally source-oriented: every future output node only needs
 * to expose a durable project path here. Every connection mode then consumes
 * the same attachment contract instead of implementing its own copy logic.
 */
export type GroupAttachmentSource = {
  id: string;
  memberIds: string[];
  layoutMode?: "free" | "table";
  rows?: readonly { id: string; memberIds: string[] }[];
};

export function resolveCanvasSourceAttachments(args: {
  sourceNodeId: string;
  basicNodes: readonly BasicArtifactSource[];
  images: readonly ImageArtifactSource[];
  groups?: readonly GroupAttachmentSource[];
}): CanvasLinkedAttachment[] {
  const { sourceNodeId, basicNodes, images } = args;
  const group = args.groups?.find((item) => item.id === sourceNodeId);
  if (group) {
    const orderedEntries: Array<{ id: string; rowIndex?: number; rowId?: string }> = [];
    const seenMemberIds = new Set<string>();
    if (group.layoutMode === "table" && group.rows && group.rows.length > 0) {
      group.rows.forEach((row, rowIndex) => {
        for (const id of row.memberIds) {
          if (seenMemberIds.has(id)) continue;
          seenMemberIds.add(id);
          orderedEntries.push({ id, rowIndex, rowId: row.id });
        }
      });
    }
    for (const id of group.memberIds) {
      if (seenMemberIds.has(id)) continue;
      seenMemberIds.add(id);
      orderedEntries.push({ id });
    }

    if (orderedEntries.length === 0) {
      return [
        {
          name: cr().groupRefUnavailable,
          path: "",
          size: 0,
          mimeType: "application/x-canvas-reference-error",
          sourceNodeId,
          validationError: cr().linkedGroupEmpty,
        },
      ];
    }

    const resolved: CanvasLinkedAttachment[] = [];
    for (const entry of orderedEntries) {
      const memberItems = resolveCanvasSourceAttachments({
        sourceNodeId: entry.id,
        basicNodes,
        images,
      });
      for (const item of memberItems) {
        if (item.validationError) continue;
        resolved.push({
          ...item,
          sourceMemberId: item.sourceMemberId ?? item.sourceNodeId,
          sourceNodeId,
          ...(entry.rowIndex !== undefined ? { sourceRowIndex: entry.rowIndex } : {}),
          ...(entry.rowId ? { sourceRowId: entry.rowId } : {}),
        });
      }
    }

    if (resolved.length === 0) {
      return [
        {
          name: cr().groupRefUnavailable,
          path: "",
          size: 0,
          mimeType: "application/x-canvas-reference-error",
          sourceNodeId,
          validationError: cr().linkedMissing,
        },
      ];
    }

    const deduped = new Map<string, CanvasLinkedAttachment>();
    for (const item of resolved) {
      const key = `${item.sourceRowId ?? ""}::${item.sourceMemberId ?? ""}::${item.path}`;
      if (!deduped.has(key)) deduped.set(key, item);
    }
    return [...deduped.values()];
  }
  const basic = basicNodes.find((node) => node.id === sourceNodeId);
  if (basic) {
    if (
      basic.kind === "clip" &&
      basic.clipExportKey &&
      basic.clipTimeline &&
      basic.clipExportKey !== clipCompositionKey(basic.clipTimeline)
    ) {
      const isZh = getCanvasActiveLocale() === "zh-CN";
      return [
        {
          name: basic.title?.trim() || (isZh ? "剪辑时间线" : "Timeline"),
          path: "",
          size: 0,
          mimeType: "application/x-canvas-reference-error",
          sourceNodeId,
          validationError: isZh
            ? "剪辑时间线已修改，请先重新导出视频"
            : "Timeline changed — please re-export the video first",
        },
      ];
    }
    const figmaSource = resolveNodeFigmaSource(basic);
    if (figmaSource) {
      const label = basic.title?.trim() || "Figma";
      const isZh = getCanvasActiveLocale() === "zh-CN";
      const dsPath = figmaSource.designSystemPath || `${figmaSource.snapshotDir}/DESIGN.md`;
      const out: CanvasLinkedAttachment[] = [
        {
          name: `${label} · DESIGN.md`,
          path: dsPath,
          size: 0,
          mimeType: "text/markdown",
          sourceNodeId,
        },
        {
          name: `${label} · ${isZh ? "设计上下文" : "Figma Context"}`,
          path: figmaSource.contextPath || `${figmaSource.snapshotDir}/DESIGN-context.md`,
          size: 0,
          mimeType: "text/markdown",
          sourceNodeId,
        },
      ];
      if (figmaSource.thumbnailPath) {
        out.push({
          name: `${label} · ${isZh ? "原稿预览" : "Preview"}`,
          path: figmaSource.thumbnailPath,
          size: 0,
          mimeType: imageMime(figmaSource.thumbnailPath),
          sourceNodeId,
        });
      }
      return out;
    }
    const path = defaultBasicPath(basic);
    if (!path) return [];
    const content = basicInlineContent(basic);
    return [
      {
        name: basic.title?.trim() || baseName(path) || cr().referenceTextMd,
        path,
        size: 0,
        mimeType: basicMime(basic, path),
        sourceNodeId,
        ...(basic.updatedAt !== undefined ? { sourceUpdatedAt: basic.updatedAt } : {}),
        ...(content ? { content } : {}),
      },
    ];
  }

  const sourceImages = images.filter(
    (image) =>
      image.id === sourceNodeId ||
      image.groupId === sourceNodeId ||
      (image.sourceInstanceId === sourceNodeId && image.embeddedInSource),
  );
  const byPath = new Map<string, CanvasLinkedAttachment>();
  for (const image of sourceImages) {
    if (!image.path || byPath.has(image.path)) continue;
    byPath.set(image.path, {
      name: image.name || baseName(image.path) || "reference.png",
      path: image.path,
      size: 0,
      mimeType: imageMime(image.path),
      sourceNodeId,
      ...(image.id !== sourceNodeId ? { sourceMemberId: image.id } : {}),
      ...(image.naturalWidth ? { naturalWidth: image.naturalWidth } : {}),
      ...(image.naturalHeight ? { naturalHeight: image.naturalHeight } : {}),
    });
  }
  return [...byPath.values()];
}

function normalizeAttachmentPath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

function attachmentDedupeKey(
  attachment: Pick<CanvasLinkedAttachment, "path" | "sourceNodeId" | "content" | "validationError">,
): string {
  const normalizedPath = normalizeAttachmentPath(attachment.path);
  if (normalizedPath) return `path:${normalizedPath}`;
  if (attachment.validationError)
    return `err:${attachment.sourceNodeId}:${attachment.validationError}`;
  return `inline:${attachment.sourceNodeId}:${attachment.content || ""}`;
}

export function applyAttachmentOrder<T extends { path: string }>(
  items: readonly T[],
  order?: readonly string[],
): T[] {
  if (!order?.length || items.length <= 1) return [...items];
  const rank = new Map<string, number>();
  order.forEach((path, index) => {
    const key = normalizeAttachmentPath(path);
    if (key && !rank.has(key)) rank.set(key, index);
  });
  return items
    .map((item, index) => ({
      item,
      index,
      orderIndex: rank.get(normalizeAttachmentPath(item.path)) ?? order.length + index,
    }))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.index - b.index)
    .map((entry) => entry.item);
}

export function reorderAttachmentPaths(
  paths: readonly string[],
  draggedPath: string,
  targetPath: string,
): string[] {
  const list = [...paths];
  const from = list.indexOf(draggedPath);
  const to = list.indexOf(targetPath);
  if (from < 0 || to < 0 || from === to) return list;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved!);
  return list;
}

/** Summarize what a directed edge currently delivers to its downstream node. */
export function summarizeEdgePayload(
  attachments: readonly CanvasLinkedAttachment[],
  paused = false,
): string {
  const copy = cr();
  if (paused) return copy.linkPaused;
  const valid = attachments.filter((item) => !item.validationError);
  if (valid.length === 0) return copy.linkEmptyPayload;
  let images = 0,
    videos = 0,
    audios = 0,
    texts = 0,
    files = 0;
  for (const item of valid) {
    if (item.mimeType.startsWith("image/")) images += 1;
    else if (item.mimeType.startsWith("video/")) videos += 1;
    else if (item.mimeType.startsWith("audio/")) audios += 1;
    else if (item.mimeType.startsWith("text/")) texts += 1;
    else files += 1;
  }
  const parts: string[] = [];
  if (images) parts.push(copy.payloadImages(images));
  if (videos) parts.push(copy.payloadVideos(videos));
  if (audios) parts.push(copy.payloadAudios(audios));
  if (texts) parts.push(copy.payloadTexts(texts));
  if (files) parts.push(copy.payloadFiles(files));
  return `${copy.linkSendingPrefix}${parts.join(" · ")}`;
}

/** Deterministic fingerprint of current linked inputs for universal "upstream updated" detection. */
export function linkedAttachmentsFingerprint(
  attachments:
    | readonly Pick<CanvasLinkedAttachment, "path" | "content" | "validationError">[]
    | undefined,
): string {
  if (!attachments?.length) return "";
  return JSON.stringify(
    attachments
      .filter((item) => !item.validationError)
      .map((item) => [normalizeAttachmentPath(item.path), item.content ?? ""]),
  );
}

/** Build the attachment inputs for every target from the canonical edge list. */
export function linkedAttachmentsByTarget(args: {
  edges: readonly CanvasEdgeLike[];
  basicNodes: readonly BasicArtifactSource[];
  images: readonly ImageArtifactSource[];
  groups?: readonly GroupAttachmentSource[];
  orderByTarget?: ReadonlyMap<string, readonly string[]>;
}): Map<string, CanvasLinkedAttachment[]> {
  const result = new Map<string, CanvasLinkedAttachment[]>();
  const upstreamByNode = new Map<string, string[]>();
  const basicById = new Map<string, BasicArtifactSource>();
  for (const node of args.basicNodes) basicById.set(node.id, node);

  for (const edge of args.edges) {
    const edgeKind = resolveCanvasEdgeKind({ id: edge.id ?? "", data: edge.data });
    if (edgeKind !== "data" || edge.data?.paused) continue;
    const parents = upstreamByNode.get(edge.target) ?? [];
    if (!parents.includes(edge.source)) {
      parents.push(edge.source);
      upstreamByNode.set(edge.target, parents);
    }
  }

  for (const edge of args.edges) {
    const edgeKind = resolveCanvasEdgeKind({ id: edge.id ?? "", data: edge.data });
    if (edgeKind !== "data" || edge.data?.paused) continue;
    const resolved = resolveCanvasSourceAttachments({
      sourceNodeId: edge.source,
      basicNodes: args.basicNodes,
      images: args.images,
      groups: args.groups,
    });
    if (resolved.length === 0) continue;
    const derivedParents = upstreamByNode.get(edge.source);
    const current = result.get(edge.target) || [];
    const byFile = new Map(current.map((item) => [attachmentDedupeKey(item), item]));
    for (const rawAttachment of resolved) {
      const memberParents = rawAttachment.sourceMemberId
        ? upstreamByNode.get(rawAttachment.sourceMemberId)
        : undefined;
      const effectiveParents =
        memberParents && memberParents.length > 0 ? memberParents : derivedParents;
      const attachment: CanvasLinkedAttachment =
        effectiveParents && effectiveParents.length > 0
          ? { ...rawAttachment, derivedFromNodeIds: [...effectiveParents] }
          : rawAttachment;
      const key = attachmentDedupeKey(attachment);
      if (!byFile.has(key)) byFile.set(key, attachment);
    }
    result.set(edge.target, [...byFile.values()]);
  }

  // For timeline (`clip`) targets without a directly wired script text card, inherit 1-hop upstream
  // script text cards connected to its visual shot sources (`Script -> Shots -> Timeline`).
  for (const [targetId, items] of result.entries()) {
    const targetBasic = basicById.get(targetId);
    if (targetBasic?.kind !== "clip") continue;
    const hasDirectText = items.some((item) => {
      const src = basicById.get(item.sourceNodeId);
      return src?.kind === "text" && Boolean(item.content?.trim());
    });
    if (hasDirectText) continue;
    const byFile = new Map(items.map((item) => [attachmentDedupeKey(item), item]));
    for (const item of items) {
      for (const parentId of item.derivedFromNodeIds ?? []) {
        const parentBasic = basicById.get(parentId);
        if (parentBasic?.kind !== "text") continue;
        const parentAttachments = resolveCanvasSourceAttachments({
          sourceNodeId: parentId,
          basicNodes: args.basicNodes,
          images: args.images,
          groups: args.groups,
        });
        for (const textAttachment of parentAttachments) {
          const key = attachmentDedupeKey(textAttachment);
          if (!byFile.has(key)) byFile.set(key, textAttachment);
        }
      }
    }
    if (byFile.size !== items.length) {
      result.set(targetId, [...byFile.values()]);
    }
  }

  if (args.orderByTarget) {
    for (const [targetId, items] of result.entries()) {
      const order = args.orderByTarget.get(targetId);
      if (order?.length) result.set(targetId, applyAttachmentOrder(items, order));
    }
  }
  return result;
}

export function mergeCanvasAttachments(
  linked: readonly CanvasLinkedAttachment[] | undefined,
  local: readonly CanvasLinkedAttachment[] | undefined,
  order?: readonly string[],
): CanvasLinkedAttachment[] {
  const byKey = new Map<string, CanvasLinkedAttachment>();
  for (const attachment of linked ?? []) {
    const key = attachmentDedupeKey(attachment);
    if (!byKey.has(key)) byKey.set(key, attachment);
  }
  for (const attachment of local ?? []) {
    const key = attachmentDedupeKey(attachment);
    if (!byKey.has(key)) byKey.set(key, attachment);
  }
  const merged = [...byKey.values()];
  return order?.length ? applyAttachmentOrder(merged, order) : merged;
}

export function sameLinkedAttachments(
  current: readonly CanvasLinkedAttachment[] | undefined,
  next: readonly CanvasLinkedAttachment[],
): boolean {
  if ((current?.length || 0) !== next.length) return false;
  return next.every((attachment, index) => {
    const existing = current?.[index];
    return (
      existing?.name === attachment.name &&
      existing.path === attachment.path &&
      existing.size === attachment.size &&
      existing.mimeType === attachment.mimeType &&
      existing.sourceNodeId === attachment.sourceNodeId &&
      existing.sourceMemberId === attachment.sourceMemberId &&
      existing.sourceRowIndex === attachment.sourceRowIndex &&
      existing.sourceRowId === attachment.sourceRowId &&
      existing.naturalWidth === attachment.naturalWidth &&
      existing.naturalHeight === attachment.naturalHeight &&
      existing.validationError === attachment.validationError &&
      existing.content === attachment.content &&
      (existing.derivedFromNodeIds?.join(",") ?? "") ===
        (attachment.derivedFromNodeIds?.join(",") ?? "")
    );
  });
}
