/**
 * Background AI summary & reverse-prompt queue for Loom Personal Assets.
 *
 * Token-optimized visual pipeline:
 * - Auto-summary focuses on the 3 visual deliverable kinds (`image`, `webpage`, `slides`).
 * - L0 local pre-pass: hash deduplication (0-token reuse) + local dominant color extraction.
 * - L1 visual pass: downscales single images (<= 768px) or batches up to 4 visual assets
 *   into a single labeled 2x2 contact sheet to amortize prompt and vision tokens.
 * - Distinguishes auto-summary (fill empty fields only) from manual re-analyze (overwrite old AI fields).
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { PersonalAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import {
  buildTaxonomyPromptSpec,
  normalizePersonalAssetTaxonomy,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetKind,
  LoomPersonalAssetPreviewAnalyzeResult,
} from "@designpod/canvas-contracts/ipc";
import {
  AUTO_SUMMARIZABLE_ASSET_KINDS,
  isAutoSummarizableAssetKind,
} from "@designpod/canvas-contracts/library";
import { pickLoomText } from "./locale-utils.js";
import type { LoomPersonalAssetStore } from "./personal-assets-store.js";

const MAX_VISION_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_SNIPPET_CHARS = 12_000;
const MAX_BATCH_VISUAL_SLOTS = 4;
const DEFAULT_BATCH_WINDOW_MS = 1_500;

export { AUTO_SUMMARIZABLE_ASSET_KINDS, isAutoSummarizableAssetKind };

function isFatalModelConfigError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "vision_unsupported" || code === "model_not_configured";
}

const SUPPORTED_VISION_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

const TEXT_MIME_PREFIXES = ["text/"];
const TEXT_MIMES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/typescript",
  "application/x-yaml",
  "application/yaml",
  "application/sql",
  "image/svg+xml",
]);

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
  ".svg",
  ".json",
  ".yaml",
  ".yml",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".sh",
  ".sql",
  ".css",
  ".scss",
  ".toml",
  ".log",
]);

export interface ParsedAnalysisMetadata {
  description?: string;
  style?: string;
  usage?: string;
  aiTags?: string[];
  ocrText?: string;
  taxonomy?: PersonalAssetTaxonomy;
}

export interface ContactSheetTileForAnalysis {
  readonly slot: number;
  readonly label: string;
  readonly bytes: Buffer;
}

export interface ContactSheetResultForAnalysis {
  readonly bytes: Buffer;
  readonly mime: string;
  readonly slots: readonly number[];
}

export interface ExtractedPaletteForAnalysis {
  readonly colors: ReadonlyArray<{ readonly hex: string; readonly weight: number }>;
  readonly tone: "light" | "dark";
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function parseMetadataRecord(
  parsed: Record<string, unknown>,
  dimensions?: { readonly width?: number | null; readonly height?: number | null },
): ParsedAnalysisMetadata {
  const description =
    typeof parsed.description === "string" ? parsed.description.trim() : undefined;
  const style = typeof parsed.style === "string" ? parsed.style.trim() : undefined;
  const usage = typeof parsed.usage === "string" ? parsed.usage.trim() : undefined;
  const ocrText = typeof parsed.ocrText === "string" ? parsed.ocrText.trim() : undefined;
  const aiTags = Array.isArray(parsed.aiTags)
    ? parsed.aiTags
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 8)
    : undefined;
  const rawTaxonomy =
    parsed.taxonomy && typeof parsed.taxonomy === "object" && !Array.isArray(parsed.taxonomy)
      ? (parsed.taxonomy as Record<string, unknown>)
      : null;
  const taxonomy = rawTaxonomy ? normalizePersonalAssetTaxonomy(rawTaxonomy, dimensions) : null;

  return {
    ...(description ? { description } : {}),
    ...(style ? { style } : {}),
    ...(usage ? { usage } : {}),
    ...(aiTags && aiTags.length > 0 ? { aiTags } : {}),
    ...(ocrText ? { ocrText } : {}),
    ...(taxonomy ? { taxonomy } : {}),
  };
}

/** Extracts structured metadata fields from a model's JSON response. */
export function parseAnalysisMetadataJson(
  raw: string,
  locale?: string | null,
  dimensions?: { readonly width?: number | null; readonly height?: number | null },
): ParsedAnalysisMetadata {
  const cleaned = stripCodeFences(raw);
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(
      pickLoomText(
        locale,
        "AI 返回结果中未包含有效 JSON。",
        "AI response did not contain valid JSON.",
      ),
    );
  }
  const jsonText = cleaned.slice(firstBrace, lastBrace + 1);
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  return parseMetadataRecord(parsed, dimensions);
}

/** Extracts per-slot metadata records from a 2x2 contact-sheet batch JSON response. */
export function parseBatchAnalysisMetadataJson(
  raw: string,
  dimensionsBySlot?: ReadonlyMap<
    number,
    { readonly width?: number | null; readonly height?: number | null }
  >,
): Map<number, ParsedAnalysisMetadata> {
  const out = new Map<number, ParsedAnalysisMetadata>();
  const cleaned = stripCodeFences(raw);
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return out;
  try {
    const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const rawSlot =
        typeof rec.slot === "number"
          ? rec.slot
          : typeof rec.slot === "string"
            ? Number.parseInt(rec.slot.replace(/[^0-9]/g, ""), 10)
            : Number.NaN;
      if (!Number.isInteger(rawSlot) || rawSlot < 1 || rawSlot > MAX_BATCH_VISUAL_SLOTS) continue;
      const meta = parseMetadataRecord(rec, dimensionsBySlot?.get(rawSlot));
      if (
        meta.description ||
        meta.style ||
        (meta.aiTags && meta.aiTags.length > 0) ||
        meta.taxonomy
      ) {
        out.set(rawSlot, meta);
      }
    }
  } catch {
    return out;
  }
  return out;
}

/** Cleans up model prose/fences into a reusable prompt string. */
export function extractPromptText(raw: string, locale?: string | null): string {
  const cleaned = stripCodeFences(raw)
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (!cleaned) {
    throw new Error(
      pickLoomText(locale, "AI 未能生成有效 Prompt。", "AI failed to generate a valid prompt."),
    );
  }
  return cleaned;
}

function isSupportedVisionImage(mime: string, size: number): boolean {
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  return size > 0 && size <= MAX_VISION_IMAGE_BYTES && SUPPORTED_VISION_MIMES.has(baseMime);
}

function isLikelyBinaryBytes(bytes: Buffer): boolean {
  if (bytes.byteLength >= 4) {
    // ZIP (PPTX/DOCX/XLSX), PDF, PNG, JPEG, GIF, WebP magic headers
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return true;
    }
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return true;
    }
  }
  const sampleLen = Math.min(bytes.byteLength, 512);
  let nullBytes = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    if (bytes[i] === 0x00) nullBytes += 1;
  }
  return nullBytes > 2;
}

function isTextReadableAsset(mime: string, filename: string, bytes?: Buffer): boolean {
  if (bytes && isLikelyBinaryBytes(bytes)) return false;
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (TEXT_MIME_PREFIXES.some((prefix) => baseMime.startsWith(prefix))) return true;
  if (TEXT_MIMES.has(baseMime)) return true;
  const ext = extname(filename).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

function extFromImageMime(mime: string, filename: string): string {
  const existing = extname(filename);
  if (existing && /^\.(png|jpe?g|webp|gif)$/i.test(existing)) return existing;
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (baseMime === "image/png") return ".png";
  if (baseMime === "image/jpeg" || baseMime === "image/jpg") return ".jpg";
  if (baseMime === "image/webp") return ".webp";
  if (baseMime === "image/gif") return ".gif";
  return ".jpg";
}

type AnalysisModality = "visual" | "whiteboard" | "storyboard" | "web-deck" | "document";

function resolveAnalysisModality(
  asset: LoomPersonalAsset,
  mime: string,
  filename: string,
): AnalysisModality {
  const lower = filename.toLowerCase();
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "whiteboard";
  if (/\.storyboard\.json$/i.test(lower) || asset.kind === "script") return "storyboard";
  if (asset.kind === "image" || asset.kind === "video" || asset.kind === "motion") return "visual";
  if (
    asset.kind === "webpage" ||
    asset.kind === "slides" ||
    /\.html?$/i.test(lower) ||
    baseMime === "text/html"
  ) {
    return "web-deck";
  }
  return "document";
}

function summarizeWhiteboardJson(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.format !== "loom-reasoning-v1" && typeof parsed.aiContextMarkdown !== "string") {
      return null;
    }
    const lines: string[] = [];
    if (typeof parsed.title === "string" && parsed.title.trim()) {
      lines.push(`白板标题：${parsed.title.trim()}`);
    }
    if (parsed.stats && typeof parsed.stats === "object") {
      const s = parsed.stats as Record<string, unknown>;
      const parts = [
        typeof s.notes === "number" && s.notes > 0 ? `便签 ${s.notes}` : "",
        typeof s.mindmaps === "number" && s.mindmaps > 0 ? `导图 ${s.mindmaps}` : "",
        typeof s.shapes === "number" && s.shapes > 0 ? `图形 ${s.shapes}` : "",
        typeof s.connectors === "number" && s.connectors > 0 ? `连线 ${s.connectors}` : "",
      ].filter(Boolean);
      if (parts.length > 0) lines.push(`元素统计：${parts.join("、")}`);
    }
    if (typeof parsed.aiContextMarkdown === "string" && parsed.aiContextMarkdown.trim()) {
      lines.push("内容大纲：", parsed.aiContextMarkdown.trim());
    }
    return lines.join("\n").slice(0, MAX_TEXT_SNIPPET_CHARS);
  } catch {
    return null;
  }
}

function summarizeStoryboardJson(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(parsed.shots)) return null;
    const lines: string[] = [];
    if (typeof parsed.aspectRatio === "string") lines.push(`画面比例：${parsed.aspectRatio}`);
    const assets = Array.isArray(parsed.assets)
      ? parsed.assets.filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
        )
      : [];
    if (assets.length > 0) {
      lines.push(
        `涉及角色与场景：${assets
          .slice(0, 12)
          .map((item) => (typeof item.name === "string" ? item.name : ""))
          .filter(Boolean)
          .join("、")}`,
      );
    }
    parsed.shots
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .slice(0, 24)
      .forEach((shot, index) => {
        const desc = typeof shot.description === "string" ? shot.description.trim() : "";
        const dialogue =
          typeof shot.dialogue === "string" && shot.dialogue.trim()
            ? `（台词：${shot.dialogue.trim()}）`
            : "";
        if (desc || dialogue) {
          lines.push(`镜头 ${index + 1}：${desc}${dialogue}`);
        }
      });
    return lines.join("\n").slice(0, MAX_TEXT_SNIPPET_CHARS);
  } catch {
    return null;
  }
}

/** Extracts compact heading skeleton (title + h1-h3) from HTML without dumping body bloat. */
export function extractCompactHtmlHeadingSkeleton(raw: string): string {
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, " ").trim() : "";
  const headings: string[] = [];
  const headingMatches = raw.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi);
  for (const m of headingMatches) {
    const clean = (m[1] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (clean && !headings.includes(clean)) {
      headings.push(clean.slice(0, 80));
      if (headings.length >= 8) break;
    }
  }
  const lines: string[] = [];
  if (title) lines.push(`标题：${title}`);
  if (headings.length > 0) lines.push(`核心标题骨架：${headings.join(" / ")}`);
  return lines.join("\n").slice(0, 600);
}

function extractReadableHtmlExcerpt(raw: string): string {
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, " ").trim() : "";
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const body = stripped.slice(0, 2_400);
  return title ? `页面标题：${title}\n页面正文节选：${body}` : body;
}

function prepareStructuredTextExcerpt(modality: AnalysisModality, raw: string): string {
  if (modality === "whiteboard") {
    return summarizeWhiteboardJson(raw) ?? raw.slice(0, MAX_TEXT_SNIPPET_CHARS);
  }
  if (modality === "storyboard") {
    return summarizeStoryboardJson(raw) ?? raw.slice(0, MAX_TEXT_SNIPPET_CHARS);
  }
  if (modality === "web-deck") {
    return extractReadableHtmlExcerpt(raw);
  }
  return raw.slice(0, MAX_TEXT_SNIPPET_CHARS);
}

function kindBadgeLabel(kind: LoomPersonalAssetKind): string {
  if (kind === "webpage") return "网页";
  if (kind === "slides") return "幻灯片";
  return "图片";
}

function resolveAssetOriginHint(asset: LoomPersonalAsset): string {
  const origin = asset.source?.origin;
  if (origin === "inspiration") return "灵感库收藏（默认倾向风格参考）";
  if (origin === "canvas-output") return "画布生成成品（若为海报/视觉大片，默认倾向风格参考）";
  if (origin === "browser-capture") return "浏览器采集参考（默认倾向风格参考）";
  if (asset.source?.url?.trim()) return "外部网址收藏（默认倾向风格参考）";
  return "用户本地上传";
}

function buildMetadataInstruction(
  asset: LoomPersonalAsset,
  modality: AnalysisModality,
  textExcerpt?: string,
  hasImageInput?: boolean,
  paletteHint?: ExtractedPaletteForAnalysis | null,
): string {
  const contextLines = [
    `资料名称：${asset.name}`,
    `资料类别：${asset.kind}`,
    `来源类型：${resolveAssetOriginHint(asset)}`,
    `来源网址：${asset.source.url || "无"}`,
    `现有标签：${asset.tags.join(", ") || "无"}`,
  ];
  if (paletteHint && paletteHint.colors.length > 0) {
    contextLines.push(
      `本地实测主色板：${paletteHint.colors.map((c) => c.hex).join(" / ")}（明暗倾向：${paletteHint.tone === "dark" ? "深色" : "浅色"}）`,
    );
  }
  if (textExcerpt !== undefined) {
    contextLines.push("--- 资料线索 ---", textExcerpt);
  }

  let fieldSpec: string[];
  if (modality === "visual" || (modality === "web-deck" && hasImageInput)) {
    const isWebOrDeck = asset.kind === "webpage" || asset.kind === "slides";
    fieldSpec = [
      isWebOrDeck
        ? '- "description": 1~2 句简洁中文概述（明确版式骨架、配色明暗、材质工艺、留白密度与核心内容主题）'
        : '- "description": 1~2 句简洁中文概述（明确主体、媒介形态、构图、光影材质与视觉核心）',
      isWebOrDeck
        ? '- "style": 简短设计风格与工艺（如“浅雾极细线极简”、“暗黑毛玻璃科技”，12 字以内）'
        : '- "style": 简短风格描述（例如“自然光写实摄影”、“极简棚拍静物”，10 字以内）',
      '- "usage": 1句使用场景（适合放在什么项目、页面或汇报环节中复用）',
      '- "aiTags": 3 到 5 个具体主体、项目、品牌或营销场景实体标签（每个 2~8 字，如“双11大促”“美妆礼盒”“咖啡品牌”；严禁填“图片/网页/幻灯片/素材/极简/红色/深色”等泛类或纯颜色词，视觉属性统一填在 taxonomy 里）',
      '- "ocrText": 若图中有明显可见标题/品牌字样则提取，否则返回空字符串 ""',
      '- "taxonomy": 结构化统一视觉指纹（严格按以下枚举值填写，供跨库检索与图谱关联复用）：',
      '  角色判定硬规则：若来源是「灵感收藏 / 画布生成成品 / 浏览器采集」且画面为完整海报、版式或视觉参考图，assetRole 必须优先填 "style-reference-only" 且 slotFit 填 "not-for-embed"；仅当画面是明确可直嵌的透明底 Logo、真实商品实拍、真实产品界面截图、人物头像或品牌文档时，才填 brand-logo / real-product / ui-screenshot / people-team / brand-document。',
      ...buildTaxonomyPromptSpec("personal")
        .split("\n")
        .map((line) => `  ${line}`),
      ...(hasImageInput
        ? []
        : ["若未提供图像画面，请仅根据已知文本线索谨慎概括，不要臆造未见画面。"]),
    ];
  } else if (modality === "web-deck") {
    fieldSpec = [
      '- "description": 一到两句简洁中文概述（概括该网页或演示文稿的核心主题与内容）',
      '- "style": 若可推断风格则简述，否则返回空字符串 ""',
      '- "usage": 1句适用场景（适合放在什么汇报、落地页或参考场景中复用）',
      '- "aiTags": 3 到 5 个具体实体与主题关键词数组（每个 2~8 字，禁止输出“网页”“文档”等泛词）',
      '- "ocrText": 固定返回空字符串 ""',
    ];
  } else if (modality === "whiteboard") {
    fieldSpec = [
      '- "description": 一到两句简洁中文总结（提炼推演白板的核心结论与逻辑主线）',
      '- "style": 固定返回空字符串 ""',
      '- "usage": 1句适用场景（适合在什么策划、汇报或方案讨论中复用）',
      '- "aiTags": 3 到 5 个具体概念与实体标签数组（每个 2~8 字，禁止泛词）',
      '- "ocrText": 固定返回空字符串 ""',
    ];
  } else if (modality === "storyboard") {
    fieldSpec = [
      '- "description": 一到两句简洁中文概述（概括分镜故事梗概、主要角色与节奏）',
      '- "style": 固定返回空字符串 ""',
      '- "usage": 1句适用场景（适合哪类视频制作、分镜参考或项目复用）',
      '- "aiTags": 3 到 5 个具体角色、场景或题材关键词数组（每个 2~8 字）',
      '- "ocrText": 固定返回空字符串 ""',
    ];
  } else {
    fieldSpec = [
      '- "description": 一到两句简洁中文总结（提炼该文档、数据或文件的核心要点）',
      '- "style": 固定返回空字符串 ""',
      '- "usage": 1句适用场景（适合在什么工作流、文案或调研中检索引用）',
      '- "aiTags": 3 到 5 个具体实体、项目名或主题词数组（每个 2~8 字，禁止输出“文档”“表格”“文件”“数据”等泛词）',
      '- "ocrText": 固定返回空字符串 ""',
    ];
  }

  return [
    "你是设计团队的视觉资料归档专家，请为下面这份资料生成结构化元数据。",
    "请严格只输出一个合法 JSON 对象，不要附加解释文字或 Markdown 代码块以外的说明。",
    "JSON 字段定义：",
    ...fieldSpec,
    "",
    ...contextLines,
  ].join("\n");
}

/** Builds a single prompt that analyzes 2..4 assets stitched into a labeled 2x2 contact sheet. */
export function buildBatchVisualMetadataInstruction(
  slots: ReadonlyArray<{
    readonly slot: number;
    readonly asset: LoomPersonalAsset;
    readonly palette?: ExtractedPaletteForAnalysis | null;
    readonly headingHint?: string | undefined;
  }>,
): string {
  const slotLines = slots.map((entry) => {
    const parts = [
      `#${entry.slot} [${kindBadgeLabel(entry.asset.kind)}] 名称：${entry.asset.name}`,
      `来源：${resolveAssetOriginHint(entry.asset)}`,
    ];
    if (entry.palette && entry.palette.colors.length > 0) {
      parts.push(
        `实测色板：${entry.palette.colors.map((c) => c.hex).join("/")}（${entry.palette.tone === "dark" ? "深色" : "浅色"}）`,
      );
    }
    if (entry.headingHint) {
      parts.push(`标题线索：${entry.headingHint.replace(/\n+/g, "；").slice(0, 140)}`);
    }
    return `- ${parts.join(" | ")}`;
  });

  return [
    `你是设计团队的视觉资料归档专家。附带的图片是一张带有白边分隔与左上角编号（#1 ~ #${slots.length}）的拼图，请严格按编号逐格独立分析，绝不把相邻格子的元素混在一起。`,
    "请严格只输出一个合法 JSON 对象，格式为：",
    '{"items":[{"slot":1,"description":"...","style":"...","usage":"...","aiTags":["..."],"ocrText":"...","taxonomy":{...}}]}',
    "",
    "每个格子的字段要求：",
    '- "slot": 必须与图片左上角编号完全一致的整数（1 到 4）',
    '- "description": 1~2 句简洁中文视觉概述（图片写主体、媒介、光影材质与构图；网页写明暗、首屏布局、表面工艺与字体质感；幻灯片写配色、版式网格与信息密度）',
    '- "style": 简短风格描述（12 字以内，如“自然光极简摄影”“浅雾细线科技风”“暖纸汇报版式”）',
    '- "usage": 1 句适用复用场景',
    '- "aiTags": 3~5 个具体主体、项目、品牌或场景实体词（每个 2~8 字，禁“图片/网页/幻灯片/素材/极简/红色/深色”等泛词，视觉属性填到 taxonomy）',
    '- "ocrText": 若格内有清晰可见的主标题或品牌字样则提取，否则 ""',
    '- "taxonomy": 结构化统一视觉指纹（严格按以下枚举填写，供跨库检索与图谱关联）：',
    '  角色硬规则：来源为灵感收藏/画布成品/浏览器采集的完整海报或视觉参考图，assetRole 优先填 "style-reference-only"、slotFit 填 "not-for-embed"；仅真实 Logo/商品实拍/产品 UI/团队人像/品牌文档填对应可直嵌角色。',
    ...buildTaxonomyPromptSpec("personal")
      .split("\n")
      .map((line) => `  ${line}`),
    "",
    "各编号对应资料：",
    ...slotLines,
  ].join("\n");
}

function buildReversePromptInstruction(asset: LoomPersonalAsset, textExcerpt?: string): string {
  const contextLines = [
    `资料名称：${asset.name}`,
    `资料类别：${asset.kind}`,
    asset.style ? `参考风格：${asset.style}` : "",
    asset.description ? `补充说明：${asset.description}` : "",
  ].filter(Boolean);
  if (textExcerpt !== undefined) {
    contextLines.push("--- 资料正文节选 ---", textExcerpt);
  }
  const taskLine =
    asset.kind === "image"
      ? "请反推一段可直接用于 AI 生图/复刻的详细提示词（涵盖主体、动作表情、构图景别、光线色调、材质细节与画面风格）。"
      : "请总结一段可直接复用的生成提示词/结构化模板（涵盖目标受众、核心章节、风格基调与输出格式约束）。";
  return [
    taskLine,
    "严格只输出最终 Prompt 文本本身，不要添加“好的”“如下：”等客套前缀。",
    "",
    ...contextLines,
  ].join("\n");
}

export interface LoomPersonalAssetAnalysisServiceOptions {
  store: LoomPersonalAssetStore;
  runPrompt: (prompt: string, imagePaths?: readonly string[]) => Promise<string>;
  onChanged?: () => void;
  onAssetAnalyzed?: (asset: LoomPersonalAsset) => void;
  composeContactSheet?: (
    tiles: readonly ContactSheetTileForAnalysis[],
  ) => Promise<ContactSheetResultForAnalysis | null>;
  extractPalette?: (bytes: Buffer) => Promise<ExtractedPaletteForAnalysis | null>;
  renderVisualPreview?: (
    asset: LoomPersonalAsset,
    payload: { mime: string; filename: string; bytes: Buffer },
  ) => Promise<{ bytes: Buffer; mime: string } | null>;
  batchWindowMs?: number;
  tempRoot?: string;
  locale?: string | null;
}

interface ClaimedAnalysisJob {
  id: string;
  assetId: string;
  versionId: string;
  kind: LoomPersonalAssetAnalysisKind;
  overwriteExisting: boolean;
}

export class LoomPersonalAssetAnalysisService {
  readonly #store: LoomPersonalAssetStore;
  readonly #runPrompt: (prompt: string, imagePaths?: readonly string[]) => Promise<string>;
  readonly #onChanged?: () => void;
  readonly #onAssetAnalyzed?: (asset: LoomPersonalAsset) => void;
  readonly #composeContactSheet?: LoomPersonalAssetAnalysisServiceOptions["composeContactSheet"];
  readonly #extractPalette?: LoomPersonalAssetAnalysisServiceOptions["extractPalette"];
  readonly #renderVisualPreview?: LoomPersonalAssetAnalysisServiceOptions["renderVisualPreview"];
  readonly #batchWindowMs: number;
  readonly #tempRoot: string;
  readonly #locale?: string | null;

  #started = false;
  #stopped = false;
  #pumping = false;
  #pumpAgain = false;
  #batchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: LoomPersonalAssetAnalysisServiceOptions) {
    this.#store = options.store;
    this.#runPrompt = options.runPrompt;
    this.#onChanged = options.onChanged;
    this.#onAssetAnalyzed = options.onAssetAnalyzed;
    this.#composeContactSheet = options.composeContactSheet;
    this.#extractPalette = options.extractPalette;
    this.#renderVisualPreview = options.renderVisualPreview;
    this.#batchWindowMs =
      typeof options.batchWindowMs === "number"
        ? Math.max(0, options.batchWindowMs)
        : process.env.VITEST
          ? 0
          : DEFAULT_BATCH_WINDOW_MS;
    this.#tempRoot = options.tempRoot ?? tmpdir();
    this.#locale = options.locale;
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#stopped = false;
    this.#store.requeueStaleRunningJobs();
    this.#schedulePump(true);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#batchTimer) {
      clearTimeout(this.#batchTimer);
      this.#batchTimer = null;
    }
  }

  /**
   * Automatically enqueues visual metadata analysis when auto-summary is enabled.
   * Only the 3 visual deliverable kinds (`image`, `webpage`, `slides`) are auto-analyzed.
   */
  onAssetSaved(asset: LoomPersonalAsset): void {
    if (!this.#store.getSettings().autoAnalyzeOnSave) return;
    if (asset.deletedAt) return;
    if (!isAutoSummarizableAssetKind(asset.kind)) return;
    this.enqueue(asset.id, "metadata", { overwriteExisting: false });
  }

  enqueue(
    assetId: string,
    kind: LoomPersonalAssetAnalysisKind = "metadata",
    options?: { readonly overwriteExisting?: boolean | undefined },
  ): LoomPersonalAssetAnalysisState {
    const asset = this.#store.read(assetId);
    const versionId = asset.versions.at(-1)?.id ?? "no-version";
    this.#store.enqueueAnalysisJob(asset.id, versionId, kind, options);
    this.#onChanged?.();
    const flushNow =
      kind === "prompt" ||
      this.#batchWindowMs === 0 ||
      this.#store.countQueuedAnalysisJobs("metadata") >= MAX_BATCH_VISUAL_SLOTS;
    this.#schedulePump(flushNow);
    return this.#store.getAnalysisState(asset.id);
  }

  #schedulePump(immediate = false): void {
    if (this.#stopped) return;
    if (this.#pumping) {
      this.#pumpAgain = true;
      return;
    }
    if (immediate || this.#batchWindowMs === 0) {
      if (this.#batchTimer) {
        clearTimeout(this.#batchTimer);
        this.#batchTimer = null;
      }
      queueMicrotask(() => {
        void this.#pumpLoop();
      });
      return;
    }
    if (this.#batchTimer) return;
    this.#batchTimer = setTimeout(() => {
      this.#batchTimer = null;
      void this.#pumpLoop();
    }, this.#batchWindowMs);
    this.#batchTimer.unref?.();
  }

  async #pumpLoop(): Promise<void> {
    if (this.#pumping || this.#stopped) return;
    this.#pumping = true;
    try {
      while (!this.#stopped) {
        this.#pumpAgain = false;
        const jobs = this.#store.claimAnalysisJobs(MAX_BATCH_VISUAL_SLOTS);
        if (jobs.length === 0) {
          if (this.#pumpAgain) continue;
          break;
        }
        this.#onChanged?.();
        if (jobs.length === 1) {
          await this.#executeSingleJob(jobs[0]!);
        } else {
          await this.#executeMetadataBatch(jobs);
        }
        this.#onChanged?.();
      }
    } finally {
      this.#pumping = false;
      if (this.#pumpAgain && !this.#stopped) {
        this.#schedulePump(true);
      }
    }
  }

  /** Runs stateless metadata or prompt analysis without mutating the persistent asset store. */
  async previewAnalyze(input: {
    name: string;
    kind: LoomPersonalAssetKind;
    filename: string;
    mime: string;
    analysisKind: LoomPersonalAssetAnalysisKind;
    bytes?: Buffer | undefined;
    text?: string | undefined;
    url?: string | undefined;
    description?: string | undefined;
    style?: string | undefined;
    tags?: readonly string[] | undefined;
    locale?: string | null | undefined;
  }): Promise<LoomPersonalAssetPreviewAnalyzeResult> {
    const draftAsset: LoomPersonalAsset = {
      id: "draft-preview",
      owner: "local-personal",
      kind: input.kind,
      name: input.name,
      parentId: null,
      spaceId: "default",
      description: input.description ?? "",
      ...(input.style ? { style: input.style } : {}),
      tags: [...(input.tags ?? [])],
      favorite: false,
      source: {
        ...(input.url ? { url: input.url } : {}),
        filename: input.filename,
      },
      versions: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deletedAt: null,
      revision: 1,
    };
    const inlineText = input.text;
    const inlineBytes =
      input.bytes ?? (inlineText !== undefined ? Buffer.from(inlineText, "utf8") : undefined);
    const result = await this.#executePromptForAsset(draftAsset, input.analysisKind, {
      mime: input.mime,
      filename: input.filename,
      bytes: inlineBytes,
      text: inlineText,
    });
    const effectiveLocale = input.locale ?? this.#locale;
    if (input.analysisKind === "prompt") {
      return { promptText: extractPromptText(result, effectiveLocale) };
    }
    return { metadata: parseAnalysisMetadataJson(result, effectiveLocale) };
  }

  async #resolveVisualBytesForAsset(
    asset: LoomPersonalAsset,
    payload: {
      mime: string;
      filename: string;
      bytes?: Buffer | undefined;
      text?: string | undefined;
    } | null,
  ): Promise<{ bytes: Buffer; mime: string } | null> {
    if (!payload?.bytes || payload.bytes.byteLength === 0) return null;
    if (isSupportedVisionImage(payload.mime, payload.bytes.byteLength)) {
      return { bytes: payload.bytes, mime: payload.mime };
    }
    if ((asset.kind === "webpage" || asset.kind === "slides") && this.#renderVisualPreview) {
      try {
        const rendered = await this.#renderVisualPreview(asset, {
          mime: payload.mime,
          filename: payload.filename,
          bytes: payload.bytes,
        });
        if (rendered && rendered.bytes.byteLength > 0) {
          return rendered;
        }
      } catch {
        // Fall back cleanly to text/heading extraction when headless preview is unavailable.
      }
    }
    return null;
  }

  async #executeMetadataBatch(jobs: readonly ClaimedAnalysisJob[]): Promise<void> {
    interface VisualBatchEntry {
      job: ClaimedAnalysisJob;
      asset: LoomPersonalAsset;
      payload: { mime: string; filename: string; bytes: Buffer };
      visual: { bytes: Buffer; mime: string };
      palette: ExtractedPaletteForAnalysis | null;
      dimensions?: { readonly width?: number; readonly height?: number };
      headingHint?: string;
    }

    const visualEntries: VisualBatchEntry[] = [];
    const fallbackJobs: ClaimedAnalysisJob[] = [];

    for (const job of jobs) {
      try {
        const asset = this.#store.read(job.assetId);
        if (asset.deletedAt) {
          this.#store.completeAnalysisJob(job.id);
          continue;
        }

        // L0 hash deduplication: reuse existing metadata with zero LLM tokens.
        const activeVer =
          asset.versions.find((v) => v.id === job.versionId) ?? asset.versions.at(-1);
        if (!job.overwriteExisting && activeVer?.hash) {
          const duplicate = this.#store.findAnalyzedByHash(activeVer.hash, asset.id);
          if (duplicate) {
            const updated = this.#store.applyAnalysisMetadata(
              asset.id,
              job.versionId,
              {
                description: duplicate.description,
                style: duplicate.style,
                usage: duplicate.usage,
                aiTags: duplicate.aiTags,
                ocrText: duplicate.ocrText,
                taxonomy: duplicate.taxonomy,
              },
              { overwriteExisting: false },
            );
            this.#store.completeAnalysisJob(job.id);
            if (updated) this.#onAssetAnalyzed?.(updated);
            continue;
          }
        }

        if (asset.versions.length === 0) {
          fallbackJobs.push(job);
          continue;
        }

        const { version, bytes } = this.#store.content(asset.id, job.versionId);
        const payload = { mime: version.mime, filename: version.filename, bytes };
        const visual = await this.#resolveVisualBytesForAsset(asset, payload);
        if (!visual) {
          fallbackJobs.push(job);
          continue;
        }

        const palette = this.#extractPalette
          ? await this.#extractPalette(visual.bytes).catch(() => null)
          : null;
        if (palette && palette.colors.length > 0) {
          this.#store.updateImageColors(asset.id, job.versionId, palette.colors);
        }

        const headingHint =
          (asset.kind === "webpage" || asset.kind === "slides") && !isLikelyBinaryBytes(bytes)
            ? extractCompactHtmlHeadingSkeleton(bytes.toString("utf8"))
            : undefined;

        visualEntries.push({
          job,
          asset,
          payload,
          visual,
          palette,
          ...(version.imageMetadata?.width && version.imageMetadata?.height
            ? {
                dimensions: {
                  width: version.imageMetadata.width,
                  height: version.imageMetadata.height,
                },
              }
            : {}),
          ...(headingHint ? { headingHint } : {}),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.#store.failAnalysisJob(
          job.id,
          message || pickLoomText(this.#locale, "AI 分析失败", "AI analysis failed"),
        );
      }
    }

    // Run 2x2 contact sheet when 2..4 visual assets are ready and a composer is wired.
    if (visualEntries.length >= 2 && this.#composeContactSheet) {
      let tempDir: string | null = null;
      try {
        const tiles: ContactSheetTileForAnalysis[] = visualEntries.map((entry, idx) => ({
          slot: idx + 1,
          label: kindBadgeLabel(entry.asset.kind),
          bytes: entry.visual.bytes,
        }));
        const sheet = await this.#composeContactSheet(tiles);
        if (sheet && sheet.slots.length >= 2) {
          tempDir = await mkdtemp(join(this.#tempRoot, "loom-asset-grid-"));
          const sheetPath = join(tempDir, "contact-sheet.jpg");
          await writeFile(sheetPath, sheet.bytes);

          const slotSet = new Set(sheet.slots);
          const included = visualEntries
            .map((entry, idx) => ({ slot: idx + 1, entry }))
            .filter((item) => slotSet.has(item.slot));
          const dimsBySlot = new Map<
            number,
            { readonly width?: number; readonly height?: number }
          >();
          for (const item of included) {
            if (item.entry.dimensions) dimsBySlot.set(item.slot, item.entry.dimensions);
          }

          const batchPrompt = buildBatchVisualMetadataInstruction(
            included.map((item) => ({
              slot: item.slot,
              asset: item.entry.asset,
              palette: item.entry.palette,
              headingHint: item.entry.headingHint,
            })),
          );
          const rawOutput = await this.#runPrompt(batchPrompt, [sheetPath]);
          const parsedBySlot = parseBatchAnalysisMetadataJson(rawOutput, dimsBySlot);

          for (let i = 0; i < visualEntries.length; i += 1) {
            const slot = i + 1;
            const entry = visualEntries[i]!;
            const parsed = parsedBySlot.get(slot);
            if (parsed) {
              const updated = this.#store.applyAnalysisMetadata(
                entry.asset.id,
                entry.job.versionId,
                parsed,
                { overwriteExisting: entry.job.overwriteExisting },
              );
              this.#store.completeAnalysisJob(entry.job.id);
              if (updated) this.#onAssetAnalyzed?.(updated);
            } else {
              // Missing or misaligned slot falls back to single-asset analysis.
              fallbackJobs.push(entry.job);
            }
          }
        } else {
          for (const entry of visualEntries) fallbackJobs.push(entry.job);
        }
      } catch (error) {
        if (isFatalModelConfigError(error)) {
          const message =
            error instanceof Error && error.message
              ? error.message
              : pickLoomText(this.#locale, "AI 分析失败", "AI analysis failed");
          for (const entry of visualEntries) {
            this.#store.failAnalysisJob(entry.job.id, message);
          }
        } else {
          for (const entry of visualEntries) fallbackJobs.push(entry.job);
        }
      } finally {
        if (tempDir) {
          await rm(tempDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    } else {
      for (const entry of visualEntries) fallbackJobs.push(entry.job);
    }

    for (const job of fallbackJobs) {
      if (this.#stopped) break;
      await this.#executeSingleJob(job);
    }
  }

  async #executePromptForAsset(
    asset: LoomPersonalAsset,
    analysisKind: LoomPersonalAssetAnalysisKind,
    payload: {
      mime: string;
      filename: string;
      bytes?: Buffer | undefined;
      text?: string | undefined;
    } | null,
    preResolved?: {
      visual?: { bytes: Buffer; mime: string } | null;
      palette?: ExtractedPaletteForAnalysis | null;
    },
  ): Promise<string> {
    let tempDir: string | null = null;
    try {
      const modality = resolveAnalysisModality(
        asset,
        payload?.mime ?? "",
        payload?.filename ?? asset.source.filename ?? asset.name,
      );
      let imagePaths: string[] | undefined;
      let textExcerpt: string | undefined;
      let fallbackBinaryContext: string | undefined;
      let paletteHint: ExtractedPaletteForAnalysis | null = preResolved?.palette ?? null;

      const resolvedVisual =
        preResolved?.visual !== undefined
          ? preResolved.visual
          : payload?.bytes
            ? await this.#resolveVisualBytesForAsset(asset, payload)
            : null;

      if (resolvedVisual) {
        let sendBytes = resolvedVisual.bytes;
        let sendMime = resolvedVisual.mime;
        if (this.#composeContactSheet) {
          const shrunk = await this.#composeContactSheet([
            { slot: 1, label: kindBadgeLabel(asset.kind), bytes: resolvedVisual.bytes },
          ]).catch(() => null);
          if (shrunk) {
            sendBytes = shrunk.bytes;
            sendMime = shrunk.mime;
          }
        }
        if (!paletteHint && this.#extractPalette) {
          paletteHint = await this.#extractPalette(resolvedVisual.bytes).catch(() => null);
        }
        tempDir = await mkdtemp(join(this.#tempRoot, "loom-asset-ai-"));
        const imgPath = join(
          tempDir,
          `asset${extFromImageMime(sendMime, payload?.filename ?? asset.name)}`,
        );
        await writeFile(imgPath, sendBytes);
        imagePaths = [imgPath];

        if (
          (asset.kind === "webpage" || asset.kind === "slides") &&
          payload?.bytes &&
          !isLikelyBinaryBytes(payload.bytes)
        ) {
          const skeleton = extractCompactHtmlHeadingSkeleton(payload.bytes.toString("utf8"));
          if (skeleton) textExcerpt = skeleton;
        }
      } else if (payload?.text !== undefined) {
        textExcerpt = prepareStructuredTextExcerpt(modality, payload.text);
      } else if (payload?.bytes) {
        if (
          isTextReadableAsset(payload.mime, payload.filename, payload.bytes) ||
          ((modality === "web-deck" || modality === "whiteboard" || modality === "storyboard") &&
            !isLikelyBinaryBytes(payload.bytes))
        ) {
          textExcerpt = prepareStructuredTextExcerpt(modality, payload.bytes.toString("utf8"));
        } else {
          fallbackBinaryContext = `文件名：${payload.filename}；MIME 类型：${payload.mime}；体积：${payload.bytes.byteLength} 字节。若缺少可读取正文，请仅根据文件名和补充说明谨慎概括，不要臆造具体细节。`;
        }
      } else {
        fallbackBinaryContext = asset.description
          ? `已有描述：${asset.description}`
          : "暂无文件内容版本。";
      }

      const contentNote = textExcerpt ?? fallbackBinaryContext;
      const prompt =
        analysisKind === "prompt"
          ? buildReversePromptInstruction(asset, contentNote)
          : buildMetadataInstruction(
              asset,
              modality,
              contentNote,
              Boolean(imagePaths?.length),
              paletteHint,
            );

      return await this.#runPrompt(prompt, imagePaths);
    } finally {
      if (tempDir) {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async #executeSingleJob(job: ClaimedAnalysisJob): Promise<void> {
    try {
      const asset = this.#store.read(job.assetId);
      if (asset.deletedAt) {
        this.#store.completeAnalysisJob(job.id);
        return;
      }

      let payload: { mime: string; filename: string; bytes: Buffer } | null = null;
      let imageDimensions: { readonly width?: number; readonly height?: number } | undefined;
      if (asset.versions.length > 0) {
        const { version, bytes } = this.#store.content(asset.id, job.versionId);
        // L0 hash deduplication for single metadata jobs as well.
        if (job.kind === "metadata" && !job.overwriteExisting && version.hash) {
          const duplicate = this.#store.findAnalyzedByHash(version.hash, asset.id);
          if (duplicate) {
            const updated = this.#store.applyAnalysisMetadata(
              asset.id,
              job.versionId,
              {
                description: duplicate.description,
                style: duplicate.style,
                usage: duplicate.usage,
                aiTags: duplicate.aiTags,
                ocrText: duplicate.ocrText,
                taxonomy: duplicate.taxonomy,
              },
              { overwriteExisting: false },
            );
            this.#store.completeAnalysisJob(job.id);
            if (updated) this.#onAssetAnalyzed?.(updated);
            return;
          }
        }
        payload = { mime: version.mime, filename: version.filename, bytes };
        if (version.imageMetadata?.width && version.imageMetadata?.height) {
          imageDimensions = {
            width: version.imageMetadata.width,
            height: version.imageMetadata.height,
          };
        }
      }

      const visual = payload ? await this.#resolveVisualBytesForAsset(asset, payload) : null;
      const palette =
        visual && this.#extractPalette
          ? await this.#extractPalette(visual.bytes).catch(() => null)
          : null;
      if (palette && palette.colors.length > 0 && job.kind === "metadata") {
        this.#store.updateImageColors(asset.id, job.versionId, palette.colors);
      }

      const rawOutput = await this.#executePromptForAsset(asset, job.kind, payload, {
        visual,
        palette,
      });
      if (job.kind === "prompt") {
        const promptText = extractPromptText(rawOutput, this.#locale);
        const updated = this.#store.applyAnalysisPrompt(asset.id, job.versionId, promptText);
        this.#store.completeAnalysisJob(job.id);
        if (updated) this.#onAssetAnalyzed?.(updated);
      } else {
        const parsed = parseAnalysisMetadataJson(rawOutput, this.#locale, imageDimensions);
        const updated = this.#store.applyAnalysisMetadata(asset.id, job.versionId, parsed, {
          overwriteExisting: job.overwriteExisting,
        });
        this.#store.completeAnalysisJob(job.id);
        if (updated) this.#onAssetAnalyzed?.(updated);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#store.failAnalysisJob(
        job.id,
        message || pickLoomText(this.#locale, "AI 分析失败", "AI analysis failed"),
      );
    }
  }
}
