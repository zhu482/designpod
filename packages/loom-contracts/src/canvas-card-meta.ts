/**
 * Single source of truth for canonical Loom canvas card kinds and display labels
 * shared across backend context builders, chat inline previews, asset pickers,
 * and the canvas workbench.
 */

export type CanonicalCanvasCardKind =
  | "image"
  | "video"
  | "clip"
  | "webpage"
  | "presentation"
  | "storyboard"
  | "sketch"
  | "text"
  | "brief"
  | "table"
  | "chart"
  | "audio"
  | "browser"
  | "design-system"
  | "other";

export function normalizeCanvasCardKind(
  rawKind?: unknown,
  rawFormat?: unknown,
): CanonicalCanvasCardKind {
  const kind = typeof rawKind === "string" ? rawKind.trim().toLowerCase() : "";
  const format = typeof rawFormat === "string" ? rawFormat.trim().toLowerCase() : "";

  if (kind === "video") return "video";
  if (kind === "clip" || kind === "timeline") return "clip";
  if (kind === "image" || kind === "imageasset") return "image";
  if (
    kind === "presentation" ||
    kind === "ppt" ||
    kind === "slides" ||
    (kind === "page" && format === "presentation")
  ) {
    return "presentation";
  }
  if (kind === "webpage" || kind === "page" || kind === "html") return "webpage";
  if (kind === "storyboard") return "storyboard";
  if (kind === "sketch" || kind === "reasoning" || kind === "whiteboard") return "sketch";
  if (kind === "brief" || kind === "visual-brief" || kind === "visual_brief") return "brief";
  if (kind === "table" || kind === "spreadsheet") return "table";
  if (kind === "chart") return "chart";
  if (kind === "audio") return "audio";
  if (kind === "browser") return "browser";
  if (kind === "design-system" || kind === "design_system" || kind === "designsystem") {
    return "design-system";
  }
  if (kind === "text" || kind === "document" || kind === "note" || kind === "markdown") {
    return "text";
  }
  return "other";
}

const LABELS_ZH: Record<CanonicalCanvasCardKind, string> = {
  image: "图片",
  video: "视频",
  clip: "剪辑",
  webpage: "网页",
  presentation: "演示文稿",
  storyboard: "分镜",
  sketch: "白板",
  text: "文本",
  brief: "视觉简报",
  table: "表格",
  chart: "图表",
  audio: "音频",
  browser: "浏览器",
  "design-system": "设计规范",
  other: "画布卡片",
};

const LABELS_EN: Record<CanonicalCanvasCardKind, string> = {
  image: "Image",
  video: "Video",
  clip: "Timeline",
  webpage: "Webpage",
  presentation: "Slides",
  storyboard: "Storyboard",
  sketch: "Whiteboard",
  text: "Text",
  brief: "Visual Brief",
  table: "Table",
  chart: "Chart",
  audio: "Audio",
  browser: "Browser",
  "design-system": "Design System",
  other: "Canvas Card",
};

export function resolveCanvasCardKindLabel(
  kind: CanonicalCanvasCardKind,
  locale?: string | null,
): string {
  const isEn = typeof locale === "string" && locale.toLowerCase().startsWith("en");
  return isEn ? LABELS_EN[kind] : LABELS_ZH[kind];
}
