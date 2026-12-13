import type { ProjectFileKind } from "@designpod/canvas-contracts";
import { getRuntimeHostLocale, isZhLocale } from "./locale-utils";
import type { LoomLibraryFileItem, LoomPersonalAssetItem } from "./types";

export type UnifiedResourceKind =
  | "image"
  | "video"
  | "audio"
  | "text"
  | "webpage"
  | "slides"
  | "whiteboard"
  | "file";

const TEMPLATE_CATEGORY_ZH: Readonly<Record<string, string>> = {
  all: "全部",
  general: "通用",
  "landing-page": "落地页",
  landing: "落地页",
  dashboard: "数据看板",
  saas: "SaaS 产品",
  portfolio: "作品集",
  blog: "博客资讯",
  ecommerce: "电商零售",
  marketing: "营销推广",
  pitch: "路演汇报",
  deck: "演示文稿",
  presentation: "演示文稿",
  report: "研究报告",
  doc: "文档",
  document: "文档",
  script: "脚本",
  storyboard: "分镜",
  article: "长文",
  social: "社媒图文",
  poster: "海报视觉",
};

const TEMPLATE_CATEGORY_EN: Readonly<Record<string, string>> = {
  all: "All",
  general: "General",
  "landing-page": "Landing Page",
  landing: "Landing Page",
  dashboard: "Dashboard",
  saas: "SaaS",
  portfolio: "Portfolio",
  blog: "Blog",
  ecommerce: "E-commerce",
  marketing: "Marketing",
  pitch: "Pitch",
  deck: "Presentation",
  presentation: "Presentation",
  report: "Report",
  doc: "Document",
  document: "Document",
  script: "Script",
  storyboard: "Storyboard",
  article: "Article",
  social: "Social",
  poster: "Poster",
};

export function formatTemplateCategoryLabel(
  category: string,
  isChinese = isZhLocale(getRuntimeHostLocale()),
): string {
  const trimmed = category.trim();
  if (!trimmed) return isChinese ? "通用" : "General";
  const key = trimmed.toLowerCase();
  if (!isChinese) return TEMPLATE_CATEGORY_EN[key] ?? trimmed;
  return TEMPLATE_CATEGORY_ZH[key] ?? trimmed;
}

export function isReasoningOrSketchName(name: string): boolean {
  return /\.(?:reasoning|sketch)(?:\.json)?$/i.test(name.trim());
}

export function isPresentationName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (/\.(pptx?|key|odp)$/i.test(lower)) return true;
  if (/\.html?$/i.test(lower) && /(?:^|[/_-])(?:ppt|deck|slide|slides|presentation)(?:[/_.-]|$)/i.test(lower)) {
    return true;
  }
  return false;
}

export function classifyWorkspaceFileKind(
  filePath: string,
  mimeType = "",
  isPresentation = false,
): UnifiedResourceKind {
  const lower = filePath.toLowerCase();
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(lower)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv)$/i.test(lower)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(lower)) return "audio";
  if (isReasoningOrSketchName(lower)) return "whiteboard";
  if (isPresentation || isPresentationName(lower)) return "slides";
  if (mime === "text/html" || /\.html?$/i.test(lower)) return "webpage";
  if (
    mime.startsWith("text/") ||
    /\.(md|markdown|txt|csv|tsv|json|yaml|yml|xml|storyboard\.json)$/i.test(lower)
  ) {
    return "text";
  }
  return "file";
}

export function classifyLibraryFileKind(
  file: Pick<LoomLibraryFileItem, "name" | "kind" | "mimeType">,
): UnifiedResourceKind {
  if (file.kind === "image") return "image";
  return classifyWorkspaceFileKind(file.name, file.mimeType);
}

export function classifyPersonalAssetKind(
  asset: Pick<LoomPersonalAssetItem, "kind" | "versions" | "source">,
): UnifiedResourceKind {
  const latestName = asset.versions.at(-1)?.filename ?? "";
  const sourceName = asset.source?.filename ?? "";
  if (isReasoningOrSketchName(latestName) || isReasoningOrSketchName(sourceName)) {
    return "whiteboard";
  }
  switch (asset.kind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "slides":
      return "slides";
    case "webpage":
    case "motion":
      return "webpage";
    case "text":
    case "script":
      return "text";
    default:
      return classifyWorkspaceFileKind(latestName || sourceName, asset.versions.at(-1)?.mime ?? "");
  }
}

export function matchesAcceptedKinds(
  kind: UnifiedResourceKind,
  acceptedKinds: readonly UnifiedResourceKind[] | "all",
): boolean {
  if (acceptedKinds === "all") return true;
  return acceptedKinds.includes(kind);
}

export function matchesTemplateMode(kind: UnifiedResourceKind, mode: "deck" | "prototype" | "text"): boolean {
  if (mode === "deck") return kind === "slides";
  if (mode === "prototype") return kind === "webpage";
  return kind === "text";
}

export function toProjectFileKindForCanvas(kind: UnifiedResourceKind): ProjectFileKind {
  switch (kind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "webpage":
      return "html";
    case "slides":
      return "presentation";
    case "whiteboard":
      return "sketch";
    case "text":
      return "text";
    default:
      return "document";
  }
}

export function unifiedResourceKindLabel(
  kind: UnifiedResourceKind,
  isChinese = isZhLocale(getRuntimeHostLocale()),
): string {
  if (!isChinese) {
    switch (kind) {
      case "image":
        return "Image";
      case "video":
        return "Video";
      case "audio":
        return "Audio";
      case "text":
        return "Document";
      case "webpage":
        return "Webpage";
      case "slides":
        return "Slides";
      case "whiteboard":
        return "Whiteboard";
      default:
        return "File";
    }
  }
  switch (kind) {
    case "image":
      return "图片";
    case "video":
      return "视频";
    case "audio":
      return "音频";
    case "text":
      return "文档";
    case "webpage":
      return "网页";
    case "slides":
      return "PPT";
    case "whiteboard":
      return "推演";
    default:
      return "文件";
  }
}

export function toSafeWorkspaceImportPath(dir: string, filename: string, uniqueSuffix?: string): string {
  const cleanDir = dir.replace(/^\/+|\/+$/g, "");
  const baseName = filename.split("/").pop()?.trim() || "resource";
  const lastDot = baseName.lastIndexOf(".");
  const rawStem = lastDot > 0 ? baseName.slice(0, lastDot) : baseName;
  const rawExt = lastDot > 0 ? baseName.slice(lastDot) : "";
  const safeStem = rawStem.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_").slice(0, 60) || "resource";
  const safeExt = rawExt.replace(/[^A-Za-z0-9.]/g, "").slice(0, 16);
  const suffix = uniqueSuffix ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `${cleanDir}/${safeStem}-${suffix}${safeExt}`;
}
