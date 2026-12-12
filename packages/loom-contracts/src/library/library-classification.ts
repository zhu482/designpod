import type { LoomPersonalAssetKind } from "../ipc.js";

export type LoomLibraryModality =
  | "image"
  | "video"
  | "webpage"
  | "presentation"
  | "whiteboard"
  | "doc"
  | "audio"
  | "table"
  | "code";

export type LoomLibraryModalityFilter = "all" | LoomLibraryModality | "design-systems";

export const DESIGNPOD_LIBRARY_MODALITY_LABELS: Readonly<Record<LoomLibraryModality, string>> = {
  image: "图片",
  video: "视频",
  webpage: "网页",
  presentation: "演示文稿",
  whiteboard: "白板",
  doc: "文档",
  audio: "音频",
  table: "表格",
  code: "代码",
};

export const DESIGNPOD_LIBRARY_MODALITY_FILTERS: ReadonlyArray<{
  readonly id: LoomLibraryModalityFilter;
  readonly label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
  { id: "webpage", label: "网页" },
  { id: "presentation", label: "演示文稿" },
  { id: "whiteboard", label: "白板" },
  { id: "doc", label: "文档" },
  { id: "audio", label: "音频" },
  { id: "table", label: "表格" },
  { id: "code", label: "代码" },
  { id: "design-systems", label: "设计规范" },
];

export function classifyLibraryModality(
  name: string,
  mime: string,
  kind?: LoomPersonalAssetKind,
): LoomLibraryModality {
  const lower = (name || "").toLowerCase();
  const lowerMime = (mime || "").toLowerCase();
  if (
    kind === "image" ||
    lowerMime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower)
  ) {
    return "image";
  }
  if (
    kind === "audio" ||
    lowerMime.startsWith("audio/") ||
    /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower)
  ) {
    return "audio";
  }
  if (
    kind === "video" ||
    kind === "motion" ||
    kind === "script" ||
    lowerMime.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|mkv)$/i.test(lower) ||
    /\.(timeline|video-edit|storyboard)\.json$/i.test(lower)
  ) {
    return "video";
  }
  if (/\.(reasoning|sketch)\.json$/i.test(lower) || /\.excalidraw$/i.test(lower)) {
    return "whiteboard";
  }
  if (
    kind === "slides" ||
    /\.(pptx?|key|odp|ppt\.html)$/i.test(lower) ||
    /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower) ||
    /canvas-ppt-/i.test(lower)
  ) {
    return "presentation";
  }
  if (kind === "webpage" || lowerMime === "text/html" || /\.html?$/i.test(lower)) {
    return "webpage";
  }
  if (
    lowerMime.includes("csv") ||
    lowerMime.includes("spreadsheet") ||
    lowerMime.includes("excel") ||
    /\.(csv|tsv|xlsx|xls)$/i.test(lower)
  ) {
    return "table";
  }
  if (
    lowerMime.includes("json") ||
    lowerMime.includes("javascript") ||
    lowerMime.includes("typescript") ||
    /\.(log|ts|tsx|js|jsx|py|json|yaml|yml|css|sh|sql|go|rs)$/i.test(lower)
  ) {
    return "code";
  }
  return "doc";
}

export function classifyLibrarySubkind(
  name: string,
  kind?: LoomPersonalAssetKind,
): "clip" | "storyboard" | undefined {
  const lower = (name || "").toLowerCase();
  if (/\.(timeline|video-edit)\.json$/i.test(lower)) return "clip";
  if (/\.storyboard\.json$/i.test(lower) || kind === "script") return "storyboard";
  return undefined;
}

export function formatLibraryModalityLabel(
  modality: LoomLibraryModality,
  subkind?: "clip" | "storyboard",
): string {
  if (modality === "video") {
    if (subkind === "clip") return "剪辑";
    if (subkind === "storyboard") return "分镜";
  }
  return DESIGNPOD_LIBRARY_MODALITY_LABELS[modality];
}

/**
 * Matches a personal asset's `source.projectId` (which may be scoped as
 * `spaceId__botId`, `spaceId:botId`, or `spaceId/botId`) against a bot id.
 */
export function matchesPersonalAssetBotId(
  projectId: string | null | undefined,
  botId: string,
): boolean {
  const raw = projectId?.trim();
  const cleanBotId = botId.trim();
  if (!raw || !cleanBotId) return false;
  return (
    raw === cleanBotId ||
    raw.endsWith(`:${cleanBotId}`) ||
    raw.endsWith(`/${cleanBotId}`) ||
    raw.endsWith(`__${cleanBotId}`)
  );
}

export function resolvePersonalAssetBotId(
  projectId: string | null | undefined,
  botIds: readonly string[],
): string | null {
  const raw = projectId?.trim();
  if (!raw) return null;
  for (const id of botIds) {
    if (matchesPersonalAssetBotId(raw, id)) {
      return id;
    }
  }
  return null;
}
