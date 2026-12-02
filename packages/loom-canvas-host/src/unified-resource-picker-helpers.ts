import type { ProjectFileKind } from "@loom/contracts";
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

export interface DesignSystemCatalogItem {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly summary: string;
  readonly swatches: readonly string[];
  readonly visualStyle: string;
  readonly source: "builtin" | "personal" | "library";
  readonly assetId?: string;
  readonly previewUrl?: string | null;
}

export const BUILT_IN_DESIGN_SYSTEMS: readonly DesignSystemCatalogItem[] = [
  {
    id: "editorial-minimal",
    title: "极简编辑风",
    category: "内容与杂志",
    summary: "大留白、清晰字号对比与克制线条，适合专题报道、深度产品页与品牌故事。",
    swatches: ["#FAFAF8", "#F1EFEA", "#171717", "#B45309"],
    visualStyle: "高对比衬线标题搭配干净无衬线正文，暖白底色与细线分区，强调阅读呼吸感。",
    source: "builtin",
  },
  {
    id: "linear-dark",
    title: "现代科技深色",
    category: "SaaS 与工具",
    summary: "深炭黑层次、微弱描边与冷色强调，适合开发者工具、AI 产品与数据平台。",
    swatches: ["#0B0C10", "#16181F", "#F4F5F7", "#5E6AD2"],
    visualStyle: "深色玻璃层级与 1px 低不透明度描边，信息密度紧凑且聚焦核心功能演示。",
    source: "builtin",
  },
  {
    id: "warm-paper",
    title: "温暖叙事纸感",
    category: "人文与品牌",
    summary: "柔和米纸底色与自然大地色点缀，亲和力强，适合独立品牌、播客与创意工作室。",
    swatches: ["#F7F3EB", "#ECE4D6", "#2B241D", "#C86B3C"],
    visualStyle: "温润纸张色调配柔和圆角与松弛网格，削弱工具冰冷感，突出温度与质感。",
    source: "builtin",
  },
  {
    id: "swiss-grid",
    title: "瑞士精密网格",
    category: "效率与企业",
    summary: "强对齐栅格、冷静黑白与高纯度强调色，信息架构一目了然，适合官网与报告页。",
    swatches: ["#FFFFFF", "#F3F4F6", "#111827", "#E11D48"],
    visualStyle: "严格模块化网格系统与利落字重层次，强调数据可视化与结构化叙事。",
    source: "builtin",
  },
  {
    id: "soft-glass",
    title: "清透现代轻量",
    category: "消费与生活",
    summary: "清透浅底、大圆角卡片与柔和阴影，轻盈明快，适合移动端落地页与活动专题。",
    swatches: ["#F8FAFC", "#EFF6FF", "#0F172A", "#2563EB"],
    visualStyle: "轻盈渐变底衬与通透卡片容器，交互反馈柔和直观，适合面向大众的消费产品。",
    source: "builtin",
  },
  {
    id: "neo-brutal",
    title: "高对比潮流风",
    category: "活动与创意",
    summary: "粗描边、鲜明色块与硬朗阴影，视觉冲击力强，适合快闪活动、潮牌与创意作品集。",
    swatches: ["#FFFDF5", "#FEF08A", "#111111", "#FF5A36"],
    visualStyle: "粗黑边框与高饱和点缀色碰撞，版式大胆直接，第一眼抓住注意力。",
    source: "builtin",
  },
];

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

export function formatTemplateCategoryLabel(category: string, isChinese = true): string {
  const trimmed = category.trim();
  if (!trimmed) return isChinese ? "通用" : "General";
  if (!isChinese) return trimmed;
  return TEMPLATE_CATEGORY_ZH[trimmed.toLowerCase()] ?? trimmed;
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

export function classifyWorkspaceFileKind(filePath: string, mimeType = ""): UnifiedResourceKind {
  const lower = filePath.toLowerCase();
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(lower)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv)$/i.test(lower)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(lower)) return "audio";
  if (isReasoningOrSketchName(lower)) return "whiteboard";
  if (isPresentationName(lower)) return "slides";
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

export function isDesignSystemAssetOrFile(
  name: string,
  tags?: readonly string[],
  sourceFilename?: string,
): boolean {
  const hay = `${name} ${sourceFilename ?? ""} ${(tags ?? []).join(" ")}`.toLowerCase();
  return (
    /(?:^|[/\\_-])design\.md$/i.test(name.trim()) ||
    /(?:^|[/\\_-])design\.md$/i.test((sourceFilename ?? "").trim()) ||
    hay.includes("design-system") ||
    hay.includes("design system") ||
    hay.includes("设计规范") ||
    hay.includes("品牌规范") ||
    hay.includes("设计系统")
  );
}

export function mergeDesignSystems(
  customItems: readonly DesignSystemCatalogItem[],
  builtIns: readonly DesignSystemCatalogItem[] = BUILT_IN_DESIGN_SYSTEMS,
): DesignSystemCatalogItem[] {
  const seen = new Set<string>();
  const merged: DesignSystemCatalogItem[] = [];
  for (const item of [...customItems, ...builtIns]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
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

export function unifiedResourceKindLabel(kind: UnifiedResourceKind, isChinese = true): string {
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
