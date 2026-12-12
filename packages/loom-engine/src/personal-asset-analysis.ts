/**
 * Background AI summary & reverse-prompt queue for Loom Personal Assets.
 * Supports vision models (image files up to 10 MB via temporary file path), text/code/document
 * extraction, and metadata-guided fallback for binary assets. Respects the persistent
 * `autoAnalyzeOnSave` toggle while allowing explicit manual runs anytime.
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
import type { LoomPersonalAssetStore } from "./personal-assets-store.js";
import { pickLoomText } from "./locale-utils.js";

const MAX_VISION_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_SNIPPET_CHARS = 12_000;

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

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/);
  return fenced ? fenced[1]!.trim() : trimmed;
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

  const description = typeof parsed.description === "string" ? parsed.description.trim() : undefined;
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

function isTextReadableAsset(mime: string, filename: string): boolean {
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (TEXT_MIME_PREFIXES.some((prefix) => baseMime.startsWith(prefix))) return true;
  if (TEXT_MIMES.has(baseMime)) return true;
  const ext = extname(filename).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

function extFromImageMime(mime: string, filename: string): string {
  const existing = extname(filename);
  if (existing) return existing;
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (baseMime === "image/png") return ".png";
  if (baseMime === "image/jpeg" || baseMime === "image/jpg") return ".jpg";
  if (baseMime === "image/webp") return ".webp";
  if (baseMime === "image/gif") return ".gif";
  return ".png";
}

type AnalysisModality = "visual" | "whiteboard" | "storyboard" | "web-deck" | "document";

function resolveAnalysisModality(asset: LoomPersonalAsset, mime: string, filename: string): AnalysisModality {
  const lower = filename.toLowerCase();
  const baseMime = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "whiteboard";
  if (/\.storyboard\.json$/i.test(lower) || asset.kind === "script") return "storyboard";
  if (asset.kind === "image" || asset.kind === "video" || asset.kind === "motion") return "visual";
  if (asset.kind === "webpage" || asset.kind === "slides" || /\.html?$/i.test(lower) || baseMime === "text/html") {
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
      ? parsed.assets.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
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
        const dialogue = typeof shot.dialogue === "string" && shot.dialogue.trim() ? `（台词：${shot.dialogue.trim()}）` : "";
        if (desc || dialogue) {
          lines.push(`镜头 ${index + 1}：${desc}${dialogue}`);
        }
      });
    return lines.join("\n").slice(0, MAX_TEXT_SNIPPET_CHARS);
  } catch {
    return null;
  }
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
  const body = stripped.slice(0, MAX_TEXT_SNIPPET_CHARS);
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

function buildMetadataInstruction(
  asset: LoomPersonalAsset,
  modality: AnalysisModality,
  textExcerpt?: string,
  hasImageInput?: boolean,
): string {
  const contextLines = [
    `资料名称：${asset.name}`,
    `资料类别：${asset.kind}`,
    `来源网址：${asset.source.url || "无"}`,
    `现有标签：${asset.tags.join(", ") || "无"}`,
  ];
  if (textExcerpt !== undefined) {
    contextLines.push("--- 资料正文节选 ---", textExcerpt);
  }

  let fieldSpec: string[];
  if (modality === "visual") {
    fieldSpec = [
      '- "description": 一到两句简洁中文概述（明确主体、内容、结构或视觉核心）',
      '- "style": 简短风格描述（例如“自然光写实摄影”、“极简棚拍静物”等，控制在 10 字以内）',
      '- "usage": 1句使用场景（适合放在什么项目、页面或环节中复用）',
      '- "aiTags": 3 到 5 个简短精准的实体与主题标签数组（每个 2~8 字，优先提取具体产品/物体、人物/动物、场景、材质或核心风格，如 ["咖啡杯", "胡桃木", "极简静物", "自然光"]；禁止输出“图片”“视觉”“素材”等泛泛大类词）',
      '- "ocrText": 若图中/素材中有明显可见文字则提取，否则返回空字符串 ""',
      '- "taxonomy": 结构化统一标签对象（严格按以下枚举值填写，供跨库检索与自动版位匹配使用）：',
      ...buildTaxonomyPromptSpec("personal")
        .split("\n")
        .map((line) => `  ${line}`),
      ...(hasImageInput ? [] : ["若未提供图像画面，请仅根据已知文本线索谨慎概括，不要臆造未见画面。"]),
    ];
  } else if (modality === "web-deck") {
    fieldSpec = [
      '- "description": 一到两句简洁中文概述（概括该网页或演示文稿的核心主题与内容，不分析视觉风格和版式）',
      '- "style": 固定返回空字符串 ""',
      '- "usage": 1句适用场景（适合放在什么汇报、落地页或参考场景中复用）',
      '- "aiTags": 3 到 5 个具体实体与主题关键词数组（每个 2~8 字，如产品名、项目名、核心议题，禁止输出“网页”“文档”等泛词）',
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
      '- "aiTags": 3 到 5 个具体实体、项目名或主题词数组（每个 2~8 字，如 ["OpenBot 发布", "财务账单", "留存指标"]；禁止输出“文档”“表格”“文件”“数据”等泛词）',
      '- "ocrText": 固定返回空字符串 ""',
    ];
  }

  return [
    "你是设计团队的资料归档专家，请为下面这份资料生成结构化元数据。",
    "请严格只输出一个合法 JSON 对象，不要附加解释文字或 Markdown 代码块以外的说明。",
    "JSON 字段定义：",
    ...fieldSpec,
    "",
    ...contextLines,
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
  tempRoot?: string;
  locale?: string | null;
}

export class LoomPersonalAssetAnalysisService {
  readonly #store: LoomPersonalAssetStore;
  readonly #runPrompt: (prompt: string, imagePaths?: readonly string[]) => Promise<string>;
  readonly #onChanged?: () => void;
  readonly #tempRoot: string;
  readonly #locale?: string | null;

  #started = false;
  #stopped = false;
  #pumping = false;
  #pumpAgain = false;

  constructor(options: LoomPersonalAssetAnalysisServiceOptions) {
    this.#store = options.store;
    this.#runPrompt = options.runPrompt;
    this.#onChanged = options.onChanged;
    this.#tempRoot = options.tempRoot ?? tmpdir();
    this.#locale = options.locale;
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#stopped = false;
    this.#store.requeueStaleRunningJobs();
    this.#schedulePump();
  }

  stop(): void {
    this.#stopped = true;
  }

  /** Automatically enqueues metadata analysis when auto-summary is turned on. */
  onAssetSaved(asset: LoomPersonalAsset): void {
    if (!this.#store.getSettings().autoAnalyzeOnSave) return;
    if (asset.deletedAt) return;
    this.enqueue(asset.id, "metadata");
  }

  enqueue(assetId: string, kind: LoomPersonalAssetAnalysisKind = "metadata"): LoomPersonalAssetAnalysisState {
    const asset = this.#store.read(assetId);
    const versionId = asset.versions.at(-1)?.id ?? "no-version";
    this.#store.enqueueAnalysisJob(asset.id, versionId, kind);
    this.#onChanged?.();
    this.#schedulePump();
    return this.#store.getAnalysisState(asset.id);
  }

  #schedulePump(): void {
    if (this.#stopped) return;
    if (this.#pumping) {
      this.#pumpAgain = true;
      return;
    }
    queueMicrotask(() => {
      void this.#pumpLoop();
    });
  }

  async #pumpLoop(): Promise<void> {
    if (this.#pumping || this.#stopped) return;
    this.#pumping = true;
    try {
      while (!this.#stopped) {
        this.#pumpAgain = false;
        const job = this.#store.claimNextAnalysisJob();
        if (!job) {
          if (this.#pumpAgain) continue;
          break;
        }
        this.#onChanged?.();
        await this.#executeJob(job);
        this.#onChanged?.();
      }
    } finally {
      this.#pumping = false;
      if (this.#pumpAgain && !this.#stopped) {
        this.#schedulePump();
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

  async #executePromptForAsset(
    asset: LoomPersonalAsset,
    analysisKind: LoomPersonalAssetAnalysisKind,
    payload: { mime: string; filename: string; bytes?: Buffer | undefined; text?: string | undefined } | null,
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

      if (payload?.text !== undefined) {
        textExcerpt = prepareStructuredTextExcerpt(modality, payload.text);
      } else if (payload?.bytes) {
        if (isSupportedVisionImage(payload.mime, payload.bytes.byteLength)) {
          tempDir = await mkdtemp(join(this.#tempRoot, "loom-asset-ai-"));
          const imgPath = join(tempDir, `asset${extFromImageMime(payload.mime, payload.filename)}`);
          await writeFile(imgPath, payload.bytes);
          imagePaths = [imgPath];
        } else if (
          isTextReadableAsset(payload.mime, payload.filename) ||
          modality === "web-deck" ||
          modality === "whiteboard" ||
          modality === "storyboard"
        ) {
          textExcerpt = prepareStructuredTextExcerpt(modality, payload.bytes.toString("utf8"));
        } else {
          fallbackBinaryContext = `文件名：${payload.filename}；MIME 类型：${payload.mime}；体积：${payload.bytes.byteLength} 字节。若缺少可读取正文，请仅根据文件名和补充说明谨慎概括，不要臆造具体细节。`;
        }
      } else {
        fallbackBinaryContext = asset.description ? `已有描述：${asset.description}` : "暂无文件内容版本。";
      }

      const contentNote = textExcerpt ?? fallbackBinaryContext;
      const prompt =
        analysisKind === "prompt"
          ? buildReversePromptInstruction(asset, contentNote)
          : buildMetadataInstruction(asset, modality, contentNote, Boolean(imagePaths?.length));

      return await this.#runPrompt(prompt, imagePaths);
    } finally {
      if (tempDir) {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async #executeJob(job: {
    id: string;
    assetId: string;
    versionId: string;
    kind: LoomPersonalAssetAnalysisKind;
  }): Promise<void> {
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
        payload = { mime: version.mime, filename: version.filename, bytes };
        if (version.imageMetadata?.width && version.imageMetadata?.height) {
          imageDimensions = {
            width: version.imageMetadata.width,
            height: version.imageMetadata.height,
          };
        }
      }

      const rawOutput = await this.#executePromptForAsset(asset, job.kind, payload);
      if (job.kind === "prompt") {
        const promptText = extractPromptText(rawOutput, this.#locale);
        this.#store.applyAnalysisPrompt(asset.id, job.versionId, promptText);
      } else {
        const parsed = parseAnalysisMetadataJson(rawOutput, this.#locale, imageDimensions);
        this.#store.applyAnalysisMetadata(asset.id, job.versionId, parsed);
      }
      this.#store.completeAnalysisJob(job.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#store.failAnalysisJob(
        job.id,
        message || pickLoomText(this.#locale, "AI 分析失败", "AI analysis failed"),
      );
    }
  }
}
