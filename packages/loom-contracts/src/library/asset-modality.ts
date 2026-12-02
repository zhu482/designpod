import type { LoomPersonalAsset } from "../ipc.js";
import { classifyLibraryAsset } from "./library-asset-cards.js";

export type InspectorModalityGroup = "visual" | "board-script" | "web-deck" | "document";

export type InspectorModalitySubtype =
  | "image"
  | "video"
  | "audio"
  | "web"
  | "slides"
  | "whiteboard"
  | "storyboard"
  | "markdown"
  | "pdf"
  | "code"
  | "spreadsheet"
  | "file";

export interface InspectorModalityProfile {
  readonly group: InspectorModalityGroup;
  readonly subtype: InspectorModalitySubtype;
  readonly badgeZh: string;
  readonly badgeEn: string;
  readonly showPromptTab: boolean;
  readonly showStyleField: boolean;
  readonly showOcrField: boolean;
  readonly descriptionLabelZh: string;
  readonly descriptionLabelEn: string;
  readonly descriptionPlaceholderZh: string;
  readonly descriptionPlaceholderEn: string;
  readonly usageLabelZh: string;
  readonly usageLabelEn: string;
  readonly usagePlaceholderZh: string;
  readonly usagePlaceholderEn: string;
}

export interface WhiteboardPreviewData {
  readonly title: string;
  readonly aiContextMarkdown: string;
  readonly previewPngPath?: string | undefined;
  readonly previewVersion?: number | undefined;
  readonly snapshot?: unknown;
  readonly isEmpty?: boolean | undefined;
  readonly stats?:
    | {
        notes?: number;
        mindmaps?: number;
        shapes?: number;
        connectors?: number;
        frames?: number;
        links?: number;
        attachments?: number;
        drawings?: number;
      }
    | undefined;
}

export interface StoryboardPreviewShot {
  readonly id: string;
  readonly description: string;
  readonly shotSize?: string | undefined;
  readonly cameraMovement?: string | undefined;
  readonly durationSec?: number | undefined;
  readonly dialogue?: string | undefined;
  readonly selectedImagePath?: string | undefined;
  readonly sceneName?: string | undefined;
  readonly characterNames?: readonly string[] | undefined;
}

export interface StoryboardPreviewData {
  readonly aspectRatio?: string | undefined;
  readonly visualStyle?: string | undefined;
  readonly totalDurationSec: number;
  readonly assets: readonly { id: string; name: string; kind?: string | undefined; description?: string | undefined }[];
  readonly shots: readonly StoryboardPreviewShot[];
}

export interface DelimitedTablePreviewData {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly totalRows: number;
  readonly truncated: boolean;
}

const WHITEBOARD_FILE_RE = /\.(?:reasoning|sketch)\.json$/i;
const STORYBOARD_FILE_RE = /\.storyboard\.json$/i;
const MARKDOWN_FILE_RE = /\.(?:md|markdown)$/i;
const PDF_FILE_RE = /\.pdf$/i;

export function resolveInspectorModalityProfile(asset: LoomPersonalAsset): InspectorModalityProfile {
  const ver = asset.versions.at(-1);
  const filename = (ver?.filename || asset.source.filename || asset.name || "").trim();
  const mime = (ver?.mime || "").toLowerCase();

  if (WHITEBOARD_FILE_RE.test(filename)) {
    return {
      group: "board-script",
      subtype: "whiteboard",
      badgeZh: "推演白板",
      badgeEn: "Whiteboard",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "核心结论",
      descriptionLabelEn: "Key takeaway",
      descriptionPlaceholderZh: "概括这张推演白板的核心结论与逻辑脉络…",
      descriptionPlaceholderEn: "Summarize the key takeaways from this board…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合在哪些方案讨论、汇报或后续推演中复用…",
      usagePlaceholderEn: "Where this board should be reused…",
    };
  }

  if (STORYBOARD_FILE_RE.test(filename) || asset.kind === "script") {
    return {
      group: "board-script",
      subtype: "storyboard",
      badgeZh: "分镜脚本",
      badgeEn: "Storyboard",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "故事梗概",
      descriptionLabelEn: "Synopsis",
      descriptionPlaceholderZh: "概括分镜故事主线、核心角色和镜头节奏…",
      descriptionPlaceholderEn: "Summarize the storyline and pacing…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合哪类视频制作、分镜复拍或项目引用…",
      usagePlaceholderEn: "Where this script fits…",
    };
  }

  const category = classifyLibraryAsset({
    name: filename || asset.name,
    kind: asset.kind === "image" ? "image" : "file",
    mimeType: mime,
    previewKind: asset.kind === "image" ? "image" : "none",
  });

  if (asset.kind === "image" || category === "images") {
    return {
      group: "visual",
      subtype: "image",
      badgeZh: "图片",
      badgeEn: "Image",
      showPromptTab: true,
      showStyleField: true,
      showOcrField: true,
      descriptionLabelZh: "描述",
      descriptionLabelEn: "Description",
      descriptionPlaceholderZh: "添加资料内容概述…",
      descriptionPlaceholderEn: "Describe this image…",
      usageLabelZh: "使用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合放在哪类页面或项目中复用…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (asset.kind === "video" || asset.kind === "motion" || category === "videos") {
    return {
      group: "visual",
      subtype: "video",
      badgeZh: asset.kind === "motion" ? "动效" : "视频",
      badgeEn: asset.kind === "motion" ? "Motion" : "Video",
      showPromptTab: true,
      showStyleField: true,
      showOcrField: false,
      descriptionLabelZh: "画面描述",
      descriptionLabelEn: "Description",
      descriptionPlaceholderZh: "概括视频画面内容、节奏或镜头运动…",
      descriptionPlaceholderEn: "Describe the video visual and pacing…",
      usageLabelZh: "使用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类片头、空镜、展示或混剪…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (asset.kind === "slides" || category === "presentations") {
    return {
      group: "web-deck",
      subtype: "slides",
      badgeZh: "演示文稿",
      badgeEn: "Slides",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "演示概述",
      descriptionLabelEn: "Summary",
      descriptionPlaceholderZh: "记录这份演示文稿的主题、受众或备注…",
      descriptionPlaceholderEn: "Add summary notes for these slides…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合放在哪类汇报、路演或培训中复用…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (asset.kind === "webpage" || category === "web" || mime === "text/html") {
    return {
      group: "web-deck",
      subtype: "web",
      badgeZh: "网页",
      badgeEn: "Webpage",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "页面概述",
      descriptionLabelEn: "Summary",
      descriptionPlaceholderZh: "记录这个页面的内容主题或参考说明…",
      descriptionPlaceholderEn: "Add summary notes for this webpage…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类落地页、专题或原型参考…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (asset.kind === "audio" || category === "audio") {
    return {
      group: "document",
      subtype: "audio",
      badgeZh: "音频",
      badgeEn: "Audio",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "声音与内容概述",
      descriptionLabelEn: "Summary",
      descriptionPlaceholderZh: "记录人声/配乐/音效类型、情绪和主要内容…",
      descriptionPlaceholderEn: "Describe tone and audio content…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类视频配音、背景音或提示音…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (category === "spreadsheets") {
    return {
      group: "document",
      subtype: "spreadsheet",
      badgeZh: "表格数据",
      badgeEn: "Spreadsheet",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "数据要点",
      descriptionLabelEn: "Key notes",
      descriptionPlaceholderZh: "概括表格涵盖的指标、口径或关键发现…",
      descriptionPlaceholderEn: "Summarize the table metrics and insights…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类分析、汇报或决策参考…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (PDF_FILE_RE.test(filename) || mime === "application/pdf") {
    return {
      group: "document",
      subtype: "pdf",
      badgeZh: "PDF 文档",
      badgeEn: "PDF",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "核心要点",
      descriptionLabelEn: "Key points",
      descriptionPlaceholderZh: "提炼这份文档的核心结论与关键信息…",
      descriptionPlaceholderEn: "Summarize key takeaways from this PDF…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类调研、策划或知识引用…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  if (MARKDOWN_FILE_RE.test(filename) || mime === "text/markdown" || category === "documents" || asset.kind === "text") {
    return {
      group: "document",
      subtype: "markdown",
      badgeZh: "文档",
      badgeEn: "Document",
      showPromptTab: false,
      showStyleField: false,
      showOcrField: false,
      descriptionLabelZh: "核心要点",
      descriptionLabelEn: "Key points",
      descriptionPlaceholderZh: "提炼这篇文本的核心观点、结构或结论…",
      descriptionPlaceholderEn: "Summarize the document key points…",
      usageLabelZh: "适用场景",
      usageLabelEn: "Usage",
      usagePlaceholderZh: "适合用于哪类文案、方案或上下文引用…",
      usagePlaceholderEn: "Usage scenario…",
    };
  }

  return {
    group: "document",
    subtype: category === "code" ? "code" : "file",
    badgeZh: category === "code" ? "代码配置" : "文件",
    badgeEn: category === "code" ? "Code" : "File",
    showPromptTab: false,
    showStyleField: false,
    showOcrField: false,
    descriptionLabelZh: "内容摘要",
    descriptionLabelEn: "Summary",
    descriptionPlaceholderZh: "概括这份资料的作用或核心内容…",
    descriptionPlaceholderEn: "Summarize this file…",
    usageLabelZh: "适用场景",
    usageLabelEn: "Usage",
    usagePlaceholderZh: "适合在哪些项目或工作流中引用…",
    usagePlaceholderEn: "Usage scenario…",
  };
}

export function parseWhiteboardPreview(raw: string): WhiteboardPreviewData | null {
  if (!raw.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const keys = Object.keys(parsed);
    if (
      parsed.format !== "loom-reasoning-v1" &&
      typeof parsed.aiContextMarkdown !== "string" &&
      parsed.snapshot === undefined &&
      keys.length > 0
    ) {
      return null;
    }
    const statsObj =
      parsed.stats && typeof parsed.stats === "object"
        ? (parsed.stats as WhiteboardPreviewData["stats"])
        : undefined;
    const md = typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "";
    const isEmpty = keys.length === 0 || (!md.trim() && !parsed.snapshot && !parsed.previewPngPath);
    return {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "推演白板",
      aiContextMarkdown: md,
      ...(typeof parsed.previewPngPath === "string" && parsed.previewPngPath.trim()
        ? { previewPngPath: parsed.previewPngPath.trim() }
        : {}),
      ...(typeof parsed.previewVersion === "number" ? { previewVersion: parsed.previewVersion } : {}),
      ...(parsed.snapshot !== undefined ? { snapshot: parsed.snapshot } : {}),
      ...(isEmpty ? { isEmpty: true } : {}),
      ...(statsObj ? { stats: statsObj } : {}),
    };
  } catch {
    return null;
  }
}

export function parseStoryboardPreview(raw: string): StoryboardPreviewData | null {
  if (!raw.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(parsed.shots)) return null;
    const assetsRaw = Array.isArray(parsed.assets) ? parsed.assets : [];
    const assets = assetsRaw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item, idx) => ({
        id: typeof item.id === "string" ? item.id : `asset-${idx + 1}`,
        name: typeof item.name === "string" ? item.name : `主体 ${idx + 1}`,
        ...(typeof item.kind === "string" ? { kind: item.kind } : {}),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
      }));
    const shots = parsed.shots
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((shot, idx) => {
        const sceneObj =
          shot.scene && typeof shot.scene === "object" ? (shot.scene as Record<string, unknown>) : null;
        const sceneName = sceneObj && typeof sceneObj.name === "string" ? sceneObj.name : undefined;
        const charNames = Array.isArray(shot.characters)
          ? shot.characters
              .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
              .map((c) => (typeof c.name === "string" ? c.name : ""))
              .filter(Boolean)
          : undefined;
        return {
          id: typeof shot.id === "string" ? shot.id : `shot-${idx + 1}`,
          description: typeof shot.description === "string" ? shot.description : "",
          ...(typeof shot.shotSize === "string" ? { shotSize: shot.shotSize } : {}),
          ...(typeof shot.cameraMovement === "string" ? { cameraMovement: shot.cameraMovement } : {}),
          ...(typeof shot.durationSec === "number" ? { durationSec: shot.durationSec } : {}),
          ...(typeof shot.dialogue === "string" ? { dialogue: shot.dialogue } : {}),
          ...(typeof shot.selectedImagePath === "string" && shot.selectedImagePath.trim()
            ? { selectedImagePath: shot.selectedImagePath.trim() }
            : {}),
          ...(sceneName ? { sceneName } : {}),
          ...(charNames && charNames.length > 0 ? { characterNames: charNames } : {}),
        };
      });
    const totalDurationSec = shots.reduce(
      (sum, shot) =>
        sum +
        (typeof shot.durationSec === "number" && Number.isFinite(shot.durationSec) && shot.durationSec > 0
          ? shot.durationSec
          : 0),
      0,
    );
    return {
      ...(typeof parsed.aspectRatio === "string" ? { aspectRatio: parsed.aspectRatio } : {}),
      ...(typeof parsed.visualStyle === "string" ? { visualStyle: parsed.visualStyle } : {}),
      totalDurationSec,
      assets,
      shots,
    };
  } catch {
    return null;
  }
}

function splitDelimitedLine(line: string, delimiter: "," | "\t"): string[] {
  if (delimiter === "\t") return line.split("\t").map((cell) => cell.trim());
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (ch === "," && !quoted) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseDelimitedTablePreview(raw: string, filename: string): DelimitedTablePreviewData | null {
  const lower = filename.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".tsv")) return null;
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return null;
  const delimiter: "," | "\t" = lower.endsWith(".tsv") ? "\t" : ",";
  const headers = splitDelimitedLine(lines[0]!, delimiter);
  if (headers.length === 0) return null;
  const maxRows = 30;
  const rows = lines.slice(1, 1 + maxRows).map((line) => {
    const parsed = splitDelimitedLine(line, delimiter);
    return headers.map((_, colIdx) => parsed[colIdx] ?? "");
  });
  return {
    headers,
    rows,
    totalRows: Math.max(0, lines.length - 1),
    truncated: lines.length - 1 > maxRows,
  };
}
