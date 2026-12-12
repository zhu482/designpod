import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  LoomBotHabitsOverview,
  LoomHabitAnchorAsset,
  LoomHabitCertifiedImage,
  LoomHabitDecisionInput,
  LoomHabitRuleType,
  LoomHabitStyleRule,
  LoomHabitStyleRuleUpsertInput,
  LoomHabitSynthesizeInput,
  LoomHabitSynthesizeResult,
  LoomHabitToolboxActionInput,
  LoomHabitToolItem,
  LoomHabitVisualBoard,
  LoomHabitVisualBoardUpsertInput,
} from "@designpod/canvas-contracts/habits";
import { isLoomHabitRuleType, DESIGNPOD_HABIT_LIMITS, DESIGNPOD_HABIT_TYPES } from "@designpod/canvas-contracts/habits";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import { writeFileAtomicSync } from "./atomic-fs.js";
import { readLoomBotDisabledSkillsSync } from "./lifecycle-cleanup.js";
import { isLoomZhLocale, pickLoomText } from "./locale-utils.js";

export class LoomBotHabitsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface LoomBotHabitSkillSignal {
  readonly id: string;
  readonly label: string;
  readonly useCount?: number;
  readonly lastUsedAt?: number | null;
}

export interface LoomBotHabitUserMessage {
  readonly id: string;
  readonly content: string;
  readonly createdAt: number;
}

export interface LoomHabitVisualProposal {
  readonly scene: string;
  readonly summary: string;
  readonly avoid?: string | undefined;
  readonly anchorAssetIds: readonly string[];
}

export interface LoomHabitRuleProposal {
  readonly type: LoomHabitRuleType;
  readonly scene?: string | undefined;
  readonly text: string;
  readonly messageId?: string | null | undefined;
  readonly quote?: string | null | undefined;
  readonly at?: number | null | undefined;
}

export interface LoomHabitSynthesisProposals {
  readonly visualBoards?: readonly LoomHabitVisualProposal[] | undefined;
  readonly styleRules?: readonly LoomHabitRuleProposal[] | undefined;
}

export interface LoomBotHabitsContext {
  readonly assets: readonly LoomPersonalAsset[];
  readonly skillSignals?: readonly LoomBotHabitSkillSignal[];
  readonly assetUseCounts?: ReadonlyMap<string, { count: number; lastUsedAt: number | null }>;
  readonly recentMessages?: readonly LoomBotHabitUserMessage[];
  readonly inferredExportFormat?: string | null;
}

interface StoredObservedSkill {
  id: string;
  label: string;
  useCount: number;
}

interface StoredToolboxState {
  pinnedSkills: string[];
  mutedSkills: string[];
  pinnedTemplates: string[];
  mutedTemplates: string[];
  skillLabels: Record<string, string>;
  templateLabels: Record<string, string>;
  defaults: {
    imageRatio: string | null;
    exportFormat: string | null;
  };
  observedFrequentSkills?: StoredObservedSkill[];
  observedDefaults?: {
    imageRatio: string | null;
    exportFormat: string | null;
  };
}

interface StoredBotHabitsFile {
  revision: number;
  updatedAt: number;
  toolbox: StoredToolboxState;
  visualBoards: LoomHabitVisualBoard[];
  styleRules: LoomHabitStyleRule[];
  deprecatedFingerprints: string[];
  lastSynthesizedAt: number | null;
}

const DECAY_HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000;

const PREFERENCE_SIGNAL_RE =
  /(以后|下次|以后都|默认用|默认按|记住|我偏好|我喜欢|我更喜欢|偏向|不要|别用|别太|别加|别放|避免|禁用|忌|少用|不要超过|不超过|太满|太挤|太乱|太花|结论先行|prefer|avoid|never use|always use|keep it|too crowded)/i;

const ONE_OFF_TASK_OPENER_RE =
  /^(?:请|帮我|请帮我|麻烦)?(?:写一段|写一篇|生成一个|生成一张|画一张|画一个|做一张|做一个|把.{1,20}改成|帮我打开|再生成)/;

const STRONG_DURABLE_CUE_RE =
  /(以后|下次|默认|记住|每次|所有|不要超过|不超过|结论先行|忌|偏好|别用|别加|别放|避免|少用|不要用|不要堆|不要写)/i;

const INSPIRATION_REF_RE = /参考灵感「([^」]{4,100})」/;

const SOFT_STYLE_ADJUST_RE =
  /(?:要|更|偏向|换成|做成|希望)(?:精致|精品|极简|高级|复古|手绘|漫画|电影感|日系|国风|留白|清爽|简洁|简单一点)/;

const DEFAULT_HABIT_SCENE_EN: Readonly<Record<string, string>> = {
  "灵感参考偏好": "Visual Inspiration",
  "常用视觉参考": "General Visual References",
  "图像创作": "Image Creation",
  "演示汇报": "Presentations",
  "网页与界面": "Web & UI",
  "文案与表达": "Copy & Writing",
  "网页视觉品质": "Web Visual Quality",
  "网页结构": "Web Structure",
  "风格尝试偏好": "Style Exploration",
};

export function localizeHabitScene(scene: string, locale?: string | null): string {
  if (isLoomZhLocale(locale)) return scene;
  return DEFAULT_HABIT_SCENE_EN[scene] ?? scene;
}

function extractImplicitPreferenceRule(
  msg: LoomBotHabitUserMessage,
  locale?: string | null,
): LoomHabitRuleProposal | null {
  const text = msg.content.trim();
  // 1. Explicit "参考灵感「...」做同款" signal
  const inspMatch = text.match(INSPIRATION_REF_RE);
  if (inspMatch?.[1]) {
    const rawStyle = inspMatch[1]
      .replace(/^MidJourney\s+SREF\s+\d+\s*[–—-]\s*/i, "")
      .replace(/--sref\s+\d+/gi, "")
      .trim();
    if (rawStyle.length >= 4) {
      return {
        type: "image",
        scene: pickLoomText(locale, "灵感参考偏好", "Visual Inspiration"),
        text: pickLoomText(
          locale,
          `生图时偏爱「${rawStyle.slice(0, 60)}」这类视觉质感与氛围`,
          `Prefers "${rawStyle.slice(0, 60)}" visual texture and atmosphere for image generation`,
        ),
        messageId: msg.id,
        quote: text.slice(0, 180),
        at: msg.createdAt,
      };
    }
  }

  // 2. Soft style / aesthetic adjustment cues (e.g. "要精致一些，精品一些" / "换成漫画风格" / "简单一点就行")
  if (SOFT_STYLE_ADJUST_RE.test(text)) {
    const type = classifyRuleType(text);
    if (/精致|精品/.test(text) && type === "webpage") {
      return {
        type: "webpage",
        scene: pickLoomText(locale, "网页视觉品质", "Web Visual Quality"),
        text: pickLoomText(
          locale,
          "网页设计偏精致精品路线，注重版式细节与高完成度呈现",
          "Web design favors refined craftsmanship, layout detail, and polished execution",
        ),
        messageId: msg.id,
        quote: text.slice(0, 180),
        at: msg.createdAt,
      };
    }
    if (/简单一点/.test(text) && type === "webpage") {
      return {
        type: "webpage",
        scene: pickLoomText(locale, "网页结构", "Web Structure"),
        text: pickLoomText(
          locale,
          "网页整体保持轻量简洁，图文清晰不堆砌复杂装饰",
          "Keep webpages lightweight and clean with clear typography and imagery without clutter",
        ),
        messageId: msg.id,
        quote: text.slice(0, 180),
        at: msg.createdAt,
      };
    }
    const styleSwap = text.match(/(?:换成|做成|偏向)([\u4e00-\u9fffA-Za-z0-9]{2,10}风格)/);
    if (styleSwap?.[1]) {
      return {
        type,
        scene: pickLoomText(locale, "风格尝试偏好", "Style Exploration"),
        text: pickLoomText(
          locale,
          `创作时偏好尝试${styleSwap[1]}的视觉表现`,
          `Prefers exploring ${styleSwap[1]} visual expression during creation`,
        ),
        messageId: msg.id,
        quote: text.slice(0, 180),
        at: msg.createdAt,
      };
    }
  }

  return null;
}

const INTERNAL_SYSTEM_NOISE_RE =
  /(?:<<<DESIGNPOD_HIDDEN_CONTEXT>>>|\[\[DESIGNPOD_TAG:|loom_[a-z_]+|web_search|web_fetch|add_to_canvas|outputs\/(?:pages|presentations)\/|\[当前演示文稿编辑指令|\[后台静默产物生成指令|作用域要求：请仅针对当前|请读取附件中的\s*brief|只返回完整的最终正文|不要调用工具|description\s*必须是单镜头)/i;

/**
 * Strips Loom internal hidden context, system prompt wrappers, and canvas focus markers
 * so Creative Habits only ever analyze genuine human-authored utterances.
 */
export function sanitizeUserMessageForHabits(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  let text = raw
    // Strip hidden context blocks injected by Loom frontend
    .replace(/<<<DESIGNPOD_HIDDEN_CONTEXT>>>[\s\S]*?(?:<<<END_LOOM_HIDDEN_CONTEXT>>>|$)/g, " ")
    .replace(/\[\[DESIGNPOD_TAG:[^\]]*\]\]/g, " ")
    .replace(/^\[当前(?:画布项目|聚焦项目|聚焦画布卡片)[^\]]*\]\s*/gm, "")
    .trim();

  if (!text) return "";

  // Extract only the genuine human request from text-card wrapper prompts
  if (/^请按用户要求撰写文本/.test(text)) {
    const marker = text.indexOf("用户要求：");
    if (marker < 0) return "";
    text = text.slice(marker + "用户要求：".length).trim();
  }

  // Drop pure system-generated prompts (storyboard brief, slide-edit wrapper, background artifact)
  if (
    /^\[(?:当前演示文稿编辑指令|后台静默产物生成指令)/.test(text) ||
    /^请读取附件中的\s*brief/i.test(text) ||
    INTERNAL_SYSTEM_NOISE_RE.test(text)
  ) {
    return "";
  }

  return text.replace(/\s+/g, " ").trim();
}

const GENERIC_ASSET_NAME_RE =
  /^(?:[0-9a-f]{12,}|img[_-]?\d+|image[_-]?\d+|screenshot[_-]?\d*|成品[_-]?reference|untitled|未命名|图片\d*)$/i;

function isMeaningfulAssetName(raw: string): boolean {
  const stem = raw.replace(/\.[a-z0-9]{2,5}$/i, "").trim();
  if (stem.length < 2) return false;
  return !GENERIC_ASSET_NAME_RE.test(stem);
}

function normalizeForSimilarity(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s，。！？、；：""''（）()【】[\].,!?;:'"_-]+/g, "")
    .trim();
}

function isNearDuplicateText(candidate: string, existingTexts: readonly string[]): boolean {
  const norm = normalizeForSimilarity(candidate);
  if (norm.length < 4) return false;
  for (const prev of existingTexts) {
    const prevNorm = normalizeForSimilarity(prev);
    if (!prevNorm) continue;
    if (norm === prevNorm) return true;
    if (norm.length >= 8 && prevNorm.length >= 8) {
      if (norm.includes(prevNorm) || prevNorm.includes(norm)) return true;
      // Character bigram Jaccard similarity >= 0.65 catches slight LLM rephrasing
      const bigrams = (s: string) => {
        const set = new Set<string>();
        for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
        return set;
      };
      const a = bigrams(norm);
      const b = bigrams(prevNorm);
      let inter = 0;
      for (const g of a) if (b.has(g)) inter += 1;
      const union = a.size + b.size - inter;
      if (union > 0 && inter / union >= 0.55) return true;
    }
  }
  return false;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json|[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = stripJsonCodeFences(raw);
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function buildVisualHabitsAiPrompt(input: {
  images: readonly LoomPersonalAsset[];
  existingScenes: readonly string[];
}): string {
  const catalog = input.images.map((img, idx) => {
    const meta = img.versions.at(-1)?.imageMetadata;
    const tags = [...new Set([...img.tags, ...(img.aiTags ?? [])])].slice(0, 8);
    return {
      index: idx + 1,
      assetId: img.id,
      name: isMeaningfulAssetName(img.name) ? img.name.slice(0, 80) : "(无命名参考图)",
      style: img.style || "",
      usage: img.usage || "",
      tags,
      description: (img.description || "").slice(0, 140),
      aspect: inferAspectRatio(meta?.width, meta?.height) ?? "",
      favorite: Boolean(img.favorite),
      rating: img.rating ?? null,
    };
  });

  return [
    "你是 DesignPod 创意工作室的资深视觉总监。请结合随附的参考图（若当前模型支持看图）以及下方每张图的元数据（name/style/usage/tags/description/aspect），归纳用户在特定创作场景下真正一致的视觉画风，生成 1~3 组「偏好的画风」建议。",
    "注意：即使当前模型无法直接查看图片像素，也请充分依据下方元数据中的风格、用途、标签与英文/中文描述做专业中文归纳，绝不要因为无法看图而拒答或返回空数组。",
    "",
    "严格要求：",
    "1. 只把视觉风格或用途真正一致的图片归为一组（每组 1~5 张）；风格完全无关的散图宁可各自成组（若极具代表性）或忽略，绝不把毫不相干的图硬凑成笼统的一组。",
    "2. 严禁输出空泛废话（如「好看」「有设计感」「参考原图」），也不要照抄单张图的人物/剧情描述；summary 必须写具体可复用的视觉特征（色彩倾向、材质/媒介、光影、构图与留白），控制在 1~2 句简练中文。",
    "3. avoid 写出该风格下应避开的视觉雷区（如「不要高饱和荧光色、不要杂乱背景」），没有明确雷区可留空字符串。",
    "4. anchorAssetIds 只能填写下方列表里真实存在的 assetId，严禁编造。",
    input.existingScenes.length > 0
      ? `5. 以下场景已存在或已被用户忽略，请勿重复生成：${input.existingScenes.join("、")}`
      : "5. 场景名（scene）用简短直白的中文（4~14 字），如「东方图形品牌海报」「暖色编辑插画」「极简产品界面」。",
    "",
    "参考图清单：",
    JSON.stringify(catalog, null, 2),
    "",
    '只输出合法 JSON，不要附带任何解释：{"boards":[{"scene":"...","summary":"...","avoid":"...","anchorAssetIds":["pa_..."]}]}',
  ].join("\n");
}

export function parseVisualHabitsAiJson(raw: string): LoomHabitVisualProposal[] {
  const obj = extractFirstJsonObject(raw);
  if (!obj || !Array.isArray(obj.boards)) return [];
  const out: LoomHabitVisualProposal[] = [];
  for (const item of obj.boards) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const scene = typeof rec.scene === "string" ? rec.scene.trim() : "";
    const summary = typeof rec.summary === "string" ? rec.summary.trim() : "";
    const avoid = typeof rec.avoid === "string" ? rec.avoid.trim() : "";
    const anchorAssetIds = Array.isArray(rec.anchorAssetIds)
      ? rec.anchorAssetIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        )
      : [];
    if (!scene || !summary) continue;
    out.push({ scene, summary, avoid, anchorAssetIds });
    if (out.length >= 4) break;
  }
  return out;
}

export function buildRulesHabitsAiPrompt(input: {
  messages: readonly LoomBotHabitUserMessage[];
  existingRules: readonly { type: LoomHabitRuleType; text: string }[];
}): string {
  const transcript = input.messages.slice(0, 40).map((m) => ({
    messageId: m.id,
    text: m.content.slice(0, 320),
  }));

  return [
    "你是 DesignPod 创意助手的偏好整理专家。请阅读用户最近的对话发言，提炼出**长期可复用的创作规矩与忌口**（用户明确表达的风格偏好、纠偏要求、排版/文案/出图禁区）。",
    "",
    "严格要求：",
    "1. 重点提炼两类有价值的偏好：① 明确的跨任务规矩与忌口（如「以后做 PPT 每页不超过 3 个要点」「海报别堆砌大段文字」「文案先说结论」）；② 对话中清晰流露的审美/形态倾向（如多次参考某类灵感风格做同款、明确要求「网页要精致精品」「偏简洁带图」「换成漫画风格」）。",
    "2. 严格忽略纯打招呼或纯单次具体题材指令（如「你好」「帮我画一只猫」「把日期改成周五」「打开百度搜海景图」），如果对话里完全没有风格或规矩信号再返回空数组。",
    "3. 每条必须归类到 4 个类型之一：image（图片/海报/插画）、slides（PPT/演示）、webpage（网页/界面/交互）、text（文案/文章/口吻）。",
    "4. text 写成简练明确的一句话指令（10~60 字），quote 必须摘自原对话里的真实原话，messageId 必须是下方列表中的真实 messageId。",
    input.existingRules.length > 0
      ? `5. 以下规矩已存在，请勿重复或换汤不换药地重复提炼：\n${input.existingRules.map((r) => `- [${r.type}] ${r.text}`).join("\n")}`
      : "5. 最多输出 6 条最高价值的规矩，宁缺毋滥。",
    "",
    "用户最近对话：",
    JSON.stringify(transcript, null, 2),
    "",
    '只输出合法 JSON，不要附带任何解释：{"rules":[{"type":"image|slides|webpage|text","scene":"简短场景名","text":"简练规矩","messageId":"...","quote":"用户原话摘录"}]}',
  ].join("\n");
}

export function parseRulesHabitsAiJson(raw: string): LoomHabitRuleProposal[] {
  const obj = extractFirstJsonObject(raw);
  if (!obj || !Array.isArray(obj.rules)) return [];
  const out: LoomHabitRuleProposal[] = [];
  for (const item of obj.rules) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (!isLoomHabitRuleType(rec.type)) continue;
    const text = typeof rec.text === "string" ? rec.text.trim() : "";
    const scene = typeof rec.scene === "string" ? rec.scene.trim() : undefined;
    const messageId = typeof rec.messageId === "string" ? rec.messageId.trim() : null;
    const quote = typeof rec.quote === "string" ? rec.quote.trim() : null;
    if (text.length < 5) continue;
    out.push({ type: rec.type, scene, text, messageId, quote });
    if (out.length >= 6) break;
  }
  return out;
}

function sanitizeSegment(raw: string): string {
  const clean = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 128);
  return clean && clean !== "." && clean !== ".." ? clean : "default";
}

function emptyStoredFile(): StoredBotHabitsFile {
  return {
    revision: 1,
    updatedAt: 0,
    toolbox: {
      pinnedSkills: [],
      mutedSkills: [],
      pinnedTemplates: [],
      mutedTemplates: [],
      skillLabels: {},
      templateLabels: {},
      defaults: { imageRatio: null, exportFormat: null },
    },
    visualBoards: [],
    styleRules: [],
    deprecatedFingerprints: [],
    lastSynthesizedAt: null,
  };
}

function cleanText(
  value: unknown,
  max: number,
  labelZh: string,
  labelEn: string,
  required = false,
  locale?: string | null,
): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (required && !text) {
    throw new LoomBotHabitsError(
      400,
      "INVALID_FIELD",
      pickLoomText(locale, `${labelZh}不能为空`, `${labelEn} cannot be empty`),
    );
  }
  return text.slice(0, max);
}

function fingerprint(kind: string, key: string): string {
  return createHash("sha256")
    .update(`${kind}:${key.toLowerCase().replace(/\s+/g, " ").trim()}`)
    .digest("hex")
    .slice(0, 20);
}

function decayWeight(timestamp: number | null, currentNow: number): number {
  if (!timestamp || timestamp <= 0) return 0.5;
  const age = Math.max(0, currentNow - timestamp);
  return 0.5 ** (age / DECAY_HALF_LIFE_MS);
}

function inferAspectRatio(width?: number, height?: number): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const ratio = width / height;
  const candidates: Array<[string, number]> = [
    ["1:1", 1],
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["4:3", 4 / 3],
    ["3:4", 3 / 4],
    ["3:2", 3 / 2],
    ["2:3", 2 / 3],
    ["4:5", 4 / 5],
    ["21:9", 21 / 9],
  ];
  let best = candidates[0]!;
  let bestDiff = Math.abs(ratio - best[1]);
  for (const item of candidates.slice(1)) {
    const diff = Math.abs(ratio - item[1]);
    if (diff < bestDiff) {
      best = item;
      bestDiff = diff;
    }
  }
  return bestDiff <= 0.14 ? best[0] : null;
}

function personalAssetContentUrl(asset: Pick<LoomPersonalAsset, "id" | "thumbnailUrl">): string {
  return asset.thumbnailUrl || `/api/loom/files/personal-asset/${encodeURIComponent(asset.id)}`;
}

function classifyRuleType(text: string): LoomHabitRuleType {
  const lower = text.toLowerCase();
  if (/(ppt|幻灯片|演示|slide|deck|每页|汇报|大纲|图表)/i.test(lower)) return "slides";
  if (
    /(网页|页面|前端|按钮|组件|交互|弹窗|动效|卡片|响应式|布局|webpage|ui|layout|button)/i.test(
      lower,
    )
  )
    return "webpage";
  if (/(文案|标题|语气|口吻|字数|段落|文章|大白话|黑话|copywriting|tone|writing)/i.test(lower))
    return "text";
  return "image";
}

function defaultSceneForType(type: LoomHabitRuleType, locale?: string | null): string {
  switch (type) {
    case "image":
      return pickLoomText(locale, "图像创作", "Image Creation");
    case "slides":
      return pickLoomText(locale, "演示汇报", "Presentations");
    case "webpage":
      return pickLoomText(locale, "网页与界面", "Web & UI");
    case "text":
      return pickLoomText(locale, "文案与表达", "Copy & Writing");
  }
}

function extractCompactRuleClause(raw: string): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  const sentences = normalized
    .split(/[。！？!?\n;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  const hit = sentences.find((s) => PREFERENCE_SIGNAL_RE.test(s)) ?? sentences[0] ?? normalized;
  return hit.slice(0, DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength);
}

export function habitsFilePathForBot(
  engineDataRoot: string,
  spaceId: string,
  botId: string,
): string {
  return join(
    resolve(engineDataRoot),
    "bot-habits",
    sanitizeSegment(spaceId),
    `${sanitizeSegment(botId)}.json`,
  );
}

export class LoomBotHabitsStore {
  private readonly now: () => number;

  constructor(
    private readonly engineDataRoot: string,
    options?: { now?: () => number },
  ) {
    this.now = options?.now ?? (() => Date.now());
  }

  private readFile(spaceId: string, botId: string): StoredBotHabitsFile {
    const filePath = habitsFilePathForBot(this.engineDataRoot, spaceId, botId);
    if (!existsSync(filePath)) return emptyStoredFile();
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<StoredBotHabitsFile>;
      return {
        revision: Number(parsed.revision) || 1,
        updatedAt: Number(parsed.updatedAt) || 0,
        toolbox: {
          pinnedSkills: Array.isArray(parsed.toolbox?.pinnedSkills)
            ? parsed.toolbox!.pinnedSkills
            : [],
          mutedSkills: Array.isArray(parsed.toolbox?.mutedSkills)
            ? parsed.toolbox!.mutedSkills
            : [],
          pinnedTemplates: Array.isArray(parsed.toolbox?.pinnedTemplates)
            ? parsed.toolbox!.pinnedTemplates
            : [],
          mutedTemplates: Array.isArray(parsed.toolbox?.mutedTemplates)
            ? parsed.toolbox!.mutedTemplates
            : [],
          skillLabels:
            parsed.toolbox?.skillLabels && typeof parsed.toolbox.skillLabels === "object"
              ? { ...parsed.toolbox.skillLabels }
              : {},
          templateLabels:
            parsed.toolbox?.templateLabels && typeof parsed.toolbox.templateLabels === "object"
              ? { ...parsed.toolbox.templateLabels }
              : {},
          defaults: {
            imageRatio:
              typeof parsed.toolbox?.defaults?.imageRatio === "string"
                ? parsed.toolbox.defaults.imageRatio
                : null,
            exportFormat:
              typeof parsed.toolbox?.defaults?.exportFormat === "string"
                ? parsed.toolbox.defaults.exportFormat
                : null,
          },
          observedFrequentSkills: Array.isArray(parsed.toolbox?.observedFrequentSkills)
            ? parsed
                .toolbox!.observedFrequentSkills.filter((item): item is StoredObservedSkill =>
                  Boolean(
                    item &&
                      typeof item === "object" &&
                      typeof item.id === "string" &&
                      typeof item.label === "string" &&
                      typeof item.useCount === "number",
                  ),
                )
                .slice(0, DESIGNPOD_HABIT_LIMITS.maxToolboxSkills)
            : [],
          observedDefaults: {
            imageRatio:
              typeof parsed.toolbox?.observedDefaults?.imageRatio === "string"
                ? parsed.toolbox.observedDefaults.imageRatio
                : null,
            exportFormat:
              typeof parsed.toolbox?.observedDefaults?.exportFormat === "string"
                ? parsed.toolbox.observedDefaults.exportFormat
                : null,
          },
        },
        visualBoards: Array.isArray(parsed.visualBoards) ? [...parsed.visualBoards] : [],
        styleRules: Array.isArray(parsed.styleRules) ? [...parsed.styleRules] : [],
        deprecatedFingerprints: Array.isArray(parsed.deprecatedFingerprints)
          ? [...parsed.deprecatedFingerprints]
          : [],
        lastSynthesizedAt:
          typeof parsed.lastSynthesizedAt === "number" ? parsed.lastSynthesizedAt : null,
      };
    } catch {
      return emptyStoredFile();
    }
  }

  private writeFile(
    spaceId: string,
    botId: string,
    state: StoredBotHabitsFile,
  ): StoredBotHabitsFile {
    const next: StoredBotHabitsFile = {
      ...state,
      revision: (state.revision || 1) + 1,
      updatedAt: this.now(),
    };
    const filePath = habitsFilePathForBot(this.engineDataRoot, spaceId, botId);
    writeFileAtomicSync(filePath, JSON.stringify(next, null, 2));
    return next;
  }

  private certifiedImagesOf(assets: readonly LoomPersonalAsset[]): LoomPersonalAsset[] {
    return assets
      .filter((asset) => asset.kind === "image" && !asset.deletedAt)
      .sort((a, b) => {
        if (Boolean(b.favorite) !== Boolean(a.favorite)) return b.favorite ? 1 : -1;
        const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
        if (ratingDiff !== 0) return ratingDiff;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });
  }

  listCertifiedImages(assets: readonly LoomPersonalAsset[]): LoomHabitCertifiedImage[] {
    return this.certifiedImagesOf(assets).map((asset) => ({
      assetId: asset.id,
      versionId: asset.versions.at(-1)?.id ?? null,
      name: asset.name,
      contentUrl: personalAssetContentUrl(asset),
      tags: [...asset.tags],
      style: asset.style ?? null,
      usage: asset.usage ?? null,
      favorite: Boolean(asset.favorite),
      rating: typeof asset.rating === "number" ? asset.rating : null,
      updatedAt: asset.updatedAt,
    }));
  }

  overview(
    spaceId: string,
    botId: string,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const stored = this.readFile(spaceId, botId);
    const currentNow = this.now();
    const activeAssets = ctx.assets.filter((a) => !a.deletedAt);
    const certifiedImages = this.certifiedImagesOf(activeAssets);
    const recentMessages = ctx.recentMessages ?? [];

    // 1. Toolbox stats (skills + templates + inferred defaults)
    const skillMap = new Map<string, LoomHabitToolItem>();
    const touchSkill = (id: string, label: string, useCount: number, lastUsedAt: number | null) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      const existing = skillMap.get(cleanId);
      const weight = decayWeight(lastUsedAt, currentNow);
      const nextUse = (existing?.useCount ?? 0) + useCount;
      const nextScore = Number(((existing?.score ?? 0) + useCount * weight).toFixed(2));
      skillMap.set(cleanId, {
        id: cleanId,
        label: stored.toolbox.skillLabels[cleanId] || label || cleanId,
        kind: "skill",
        score: nextScore,
        useCount: nextUse,
        savedCount: existing?.savedCount ?? 0,
        lastUsedAt:
          lastUsedAt && (!existing?.lastUsedAt || lastUsedAt > existing.lastUsedAt)
            ? lastUsedAt
            : (existing?.lastUsedAt ?? null),
        pinned: stored.toolbox.pinnedSkills.includes(cleanId),
        muted: stored.toolbox.mutedSkills.includes(cleanId),
      });
    };

    for (const sig of ctx.skillSignals ?? []) {
      touchSkill(sig.id, sig.label, sig.useCount ?? 1, sig.lastUsedAt ?? currentNow);
    }
    for (const id of stored.toolbox.pinnedSkills) {
      if (!skillMap.has(id)) touchSkill(id, stored.toolbox.skillLabels[id] || id, 0, currentNow);
    }
    for (const id of stored.toolbox.mutedSkills) {
      if (!skillMap.has(id)) touchSkill(id, stored.toolbox.skillLabels[id] || id, 0, null);
    }

    const templateMap = new Map<string, LoomHabitToolItem>();
    const touchTemplate = (
      id: string,
      label: string,
      assetKind: string | null,
      useCount: number,
      savedCount: number,
      lastUsedAt: number | null,
    ) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      const existing = templateMap.get(cleanId);
      const weight = decayWeight(lastUsedAt, currentNow);
      templateMap.set(cleanId, {
        id: cleanId,
        label: stored.toolbox.templateLabels[cleanId] || label || cleanId,
        kind: "template",
        assetKind: existing?.assetKind ?? assetKind,
        score: Number(
          ((existing?.score ?? 0) + (useCount * 1 + savedCount * 3) * weight).toFixed(2),
        ),
        useCount: (existing?.useCount ?? 0) + useCount,
        savedCount: (existing?.savedCount ?? 0) + savedCount,
        lastUsedAt:
          lastUsedAt && (!existing?.lastUsedAt || lastUsedAt > existing.lastUsedAt)
            ? lastUsedAt
            : (existing?.lastUsedAt ?? null),
        pinned: stored.toolbox.pinnedTemplates.includes(cleanId),
        muted: stored.toolbox.mutedTemplates.includes(cleanId),
      });
    };

    for (const asset of activeAssets) {
      const useInfo = ctx.assetUseCounts?.get(asset.id);
      const isTemplateLike =
        asset.kind === "slides" ||
        asset.kind === "webpage" ||
        asset.tags.some((t) => /模板|template/i.test(t));
      if (!isTemplateLike) continue;
      if ((useInfo?.count ?? 0) > 0 || asset.favorite || (asset.rating ?? 0) >= 4) {
        touchTemplate(
          asset.id,
          asset.name,
          asset.kind,
          useInfo?.count ?? 0,
          asset.favorite ? 1 : 0,
          useInfo?.lastUsedAt ?? asset.updatedAt,
        );
      }
    }
    for (const id of stored.toolbox.pinnedTemplates) {
      if (!templateMap.has(id))
        touchTemplate(id, stored.toolbox.templateLabels[id] || id, null, 0, 0, currentNow);
    }
    for (const id of stored.toolbox.mutedTemplates) {
      if (!templateMap.has(id))
        touchTemplate(id, stored.toolbox.templateLabels[id] || id, null, 0, 0, null);
    }

    const sortTools = (items: LoomHabitToolItem[]) =>
      items.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (b.score !== a.score) return b.score - a.score;
        return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
      });

    const allSkills = [...skillMap.values()];
    const allTemplates = [...templateMap.values()];
    const skills = sortTools(allSkills.filter((i) => !i.muted)).slice(
      0,
      DESIGNPOD_HABIT_LIMITS.maxToolboxSkills,
    );
    const mutedSkills = sortTools(allSkills.filter((i) => i.muted));
    const templates = sortTools(allTemplates.filter((i) => !i.muted)).slice(
      0,
      DESIGNPOD_HABIT_LIMITS.maxToolboxTemplates,
    );
    const mutedTemplates = sortTools(allTemplates.filter((i) => i.muted));

    // Infer aspect ratio from certified images
    const ratioCounts = new Map<string, number>();
    for (const img of certifiedImages) {
      const latest = img.versions.at(-1);
      const inferred = inferAspectRatio(
        latest?.imageMetadata?.width,
        latest?.imageMetadata?.height,
      );
      if (inferred)
        ratioCounts.set(inferred, (ratioCounts.get(inferred) ?? 0) + (img.favorite ? 2 : 1));
    }
    const inferredRatio = [...ratioCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const inferredExportFormat =
      ctx.inferredExportFormat ?? stored.toolbox.observedDefaults?.exportFormat ?? null;

    // 2. Hydrate visual boards with live asset thumbnails
    const certById = new Map(certifiedImages.map((img) => [img.id, img]));
    const visualBoards: LoomHabitVisualBoard[] = stored.visualBoards.map((board) => ({
      ...board,
      scene: localizeHabitScene(board.scene, locale),
      anchorAssets: board.anchorAssets
        .map((anchor) => {
          const live = certById.get(anchor.assetId);
          if (!live) return anchor;
          return {
            assetId: live.id,
            versionId: anchor.versionId ?? live.versions.at(-1)?.id ?? null,
            name: live.name,
            contentUrl: personalAssetContentUrl(live),
            tags: live.tags.slice(0, 4),
          };
        })
        .slice(0, DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard),
    }));

    const localizedRules: LoomHabitStyleRule[] = isLoomZhLocale(locale)
      ? stored.styleRules
      : stored.styleRules.map((rule) => ({
          ...rule,
          scene: localizeHabitScene(rule.scene, locale),
        }));

    const pendingBoards = visualBoards.filter((b) => b.status === "pending");
    const confirmedBoards = visualBoards.filter((b) => b.status === "confirmed");
    const pendingRules = stored.styleRules.filter((r) => r.status === "pending");
    const confirmedRules = stored.styleRules.filter((r) => r.status === "confirmed");

    const newImagesSinceSync = stored.lastSynthesizedAt
      ? certifiedImages.filter((img) => img.updatedAt > stored.lastSynthesizedAt!).length
      : certifiedImages.length;
    const newMessagesSinceSync = stored.lastSynthesizedAt
      ? recentMessages.filter((msg) => msg.createdAt > stored.lastSynthesizedAt!).length
      : recentMessages.length;

    const refreshSuggested =
      newImagesSinceSync >= DESIGNPOD_HABIT_LIMITS.minNewCertifiedImagesToSuggest ||
      newMessagesSinceSync >= DESIGNPOD_HABIT_LIMITS.minNewMessagesToSuggest;

    const previewThumbnails: string[] = [];
    for (const board of confirmedBoards) {
      for (const anchor of board.anchorAssets) {
        if (!previewThumbnails.includes(anchor.contentUrl))
          previewThumbnails.push(anchor.contentUrl);
        if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
      }
      if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
    }
    if (previewThumbnails.length < DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) {
      for (const img of certifiedImages) {
        const url = personalAssetContentUrl(img);
        if (!previewThumbnails.includes(url)) previewThumbnails.push(url);
        if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
      }
    }

    return {
      botId,
      spaceId,
      revision: stored.revision,
      updatedAt: stored.updatedAt,
      toolbox: {
        skills,
        templates,
        mutedSkills,
        mutedTemplates,
        defaults: {
          imageRatio:
            stored.toolbox.defaults.imageRatio ??
            inferredRatio ??
            stored.toolbox.observedDefaults?.imageRatio ??
            null,
          exportFormat: stored.toolbox.defaults.exportFormat ?? inferredExportFormat,
        },
      },
      visualBoards,
      styleRules: localizedRules,
      summary: {
        pendingCount: pendingBoards.length + pendingRules.length,
        pendingBoardsCount: pendingBoards.length,
        pendingRulesCount: pendingRules.length,
        confirmedBoardsCount: confirmedBoards.length,
        confirmedRulesCount: confirmedRules.length,
        topSkillsCount: skills.length,
        topTemplatesCount: templates.length,
        certifiedImageCount: certifiedImages.length,
        newCertifiedImagesSinceSync: newImagesSinceSync,
        newMessagesSinceSync,
        refreshSuggested,
        lastSynthesizedAt: stored.lastSynthesizedAt,
        previewThumbnails,
      },
    };
  }

  syncObservedToolbox(spaceId: string, botId: string, ctx: LoomBotHabitsContext): void {
    const state = this.readFile(spaceId, botId);
    const overview = this.overview(spaceId, botId, ctx);
    const nextFrequent: StoredObservedSkill[] = overview.toolbox.skills
      .filter((s) => !s.muted && s.useCount >= 2)
      .slice(0, 5)
      .map((s) => ({ id: s.id, label: s.label, useCount: s.useCount }));

    const nextObservedDefaults = {
      imageRatio: state.toolbox.defaults.imageRatio ?? overview.toolbox.defaults.imageRatio ?? null,
      exportFormat:
        state.toolbox.defaults.exportFormat ?? overview.toolbox.defaults.exportFormat ?? null,
    };

    const prevFrequentJson = JSON.stringify(state.toolbox.observedFrequentSkills ?? []);
    const nextFrequentJson = JSON.stringify(nextFrequent);
    const prevDefJson = JSON.stringify(
      state.toolbox.observedDefaults ?? { imageRatio: null, exportFormat: null },
    );
    const nextDefJson = JSON.stringify(nextObservedDefaults);

    if (prevFrequentJson === nextFrequentJson && prevDefJson === nextDefJson) {
      return;
    }

    state.toolbox.observedFrequentSkills = nextFrequent;
    state.toolbox.observedDefaults = nextObservedDefaults;
    const filePath = habitsFilePathForBot(this.engineDataRoot, spaceId, botId);
    writeFileAtomicSync(filePath, JSON.stringify(state, null, 2));
  }

  updateToolbox(
    spaceId: string,
    botId: string,
    input: LoomHabitToolboxActionInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const state = this.readFile(spaceId, botId);

    if (input.defaults) {
      if ("imageRatio" in input.defaults) {
        const val = input.defaults.imageRatio;
        state.toolbox.defaults.imageRatio =
          typeof val === "string" && val.trim() ? val.trim().slice(0, 20) : null;
      }
      if ("exportFormat" in input.defaults) {
        const val = input.defaults.exportFormat;
        state.toolbox.defaults.exportFormat =
          typeof val === "string" && val.trim() ? val.trim().toUpperCase().slice(0, 20) : null;
      }
    }

    if (input.action) {
      if (input.kind !== "skill" && input.kind !== "template") {
        throw new LoomBotHabitsError(
          400,
          "INVALID_TOOL_KIND",
          pickLoomText(locale, "工具类型必须为 skill 或 template", "Tool kind must be skill or template"),
        );
      }
      const id = cleanText(input.id, 128, "工具 ID", "Tool ID", true, locale);
      const pinnedList =
        input.kind === "skill" ? state.toolbox.pinnedSkills : state.toolbox.pinnedTemplates;
      const mutedList =
        input.kind === "skill" ? state.toolbox.mutedSkills : state.toolbox.mutedTemplates;
      const labels =
        input.kind === "skill" ? state.toolbox.skillLabels : state.toolbox.templateLabels;
      if (typeof input.label === "string" && input.label.trim()) {
        labels[id] = input.label.trim().slice(0, 80);
      }
      const removeFrom = (arr: string[]) => {
        const i = arr.indexOf(id);
        if (i >= 0) arr.splice(i, 1);
      };
      if (input.action === "pin") {
        removeFrom(mutedList);
        if (!pinnedList.includes(id)) pinnedList.unshift(id);
      } else if (input.action === "unpin") {
        removeFrom(pinnedList);
      } else if (input.action === "mute") {
        removeFrom(pinnedList);
        if (!mutedList.includes(id)) mutedList.push(id);
      } else if (input.action === "unmute") {
        removeFrom(mutedList);
      } else {
        throw new LoomBotHabitsError(
          400,
          "INVALID_ACTION",
          pickLoomText(locale, "不支持的工具箱操作", "Unsupported toolbox action"),
        );
      }
    }

    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
  }

  private resolveAnchors(
    assets: readonly LoomPersonalAsset[],
    ids: readonly string[],
    locale?: string | null,
  ): LoomHabitAnchorAsset[] {
    const byId = new Map(this.certifiedImagesOf(assets).map((img) => [img.id, img]));
    const unique = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))].slice(
      0,
      DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard,
    );
    const out: LoomHabitAnchorAsset[] = [];
    for (const id of unique) {
      const asset = byId.get(id);
      if (!asset) {
        throw new LoomBotHabitsError(
          400,
          "INVALID_ANCHOR_ASSET",
          pickLoomText(
            locale,
            `找不到资料库中已认证的图片：${id}`,
            `Certified image not found in library: ${id}`,
          ),
        );
      }
      out.push({
        assetId: asset.id,
        versionId: asset.versions.at(-1)?.id ?? null,
        name: asset.name,
        contentUrl: personalAssetContentUrl(asset),
        tags: asset.tags.slice(0, 4),
      });
    }
    return out;
  }

  upsertVisualBoard(
    spaceId: string,
    botId: string,
    input: LoomHabitVisualBoardUpsertInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const state = this.readFile(spaceId, botId);
    const scene = cleanText(
      input.scene,
      DESIGNPOD_HABIT_LIMITS.maxSceneLength,
      "场景名称",
      "Scene name",
      true,
      locale,
    );
    const summary = cleanText(
      input.summary,
      DESIGNPOD_HABIT_LIMITS.maxSummaryLength,
      "风格特点",
      "Style summary",
      true,
      locale,
    );
    const avoid = cleanText(
      input.avoid ?? "",
      DESIGNPOD_HABIT_LIMITS.maxAvoidLength,
      "明确忌口",
      "Avoid notes",
      false,
      locale,
    );
    const anchors = this.resolveAnchors(
      ctx.assets,
      Array.isArray(input.anchorAssetIds) ? input.anchorAssetIds : [],
      locale,
    );
    const t = this.now();

    const sceneFp = fingerprint("board-scene", scene.toLowerCase());
    const depIdx = state.deprecatedFingerprints.indexOf(sceneFp);
    if (depIdx >= 0) state.deprecatedFingerprints.splice(depIdx, 1);

    const idx = input.id ? state.visualBoards.findIndex((b) => b.id === input.id) : -1;
    if (idx >= 0) {
      const prev = state.visualBoards[idx]!;
      state.visualBoards[idx] = {
        ...prev,
        scene,
        summary,
        avoid,
        anchorAssets: anchors,
        status: "confirmed",
        source: "manual",
        updatedAt: t,
      };
    } else {
      const confirmedCount = state.visualBoards.filter((b) => b.status === "confirmed").length;
      if (confirmedCount >= DESIGNPOD_HABIT_LIMITS.maxVisualBoards) {
        throw new LoomBotHabitsError(
          400,
          "VISUAL_BOARD_LIMIT",
          pickLoomText(
            locale,
            `最多保留 ${DESIGNPOD_HABIT_LIMITS.maxVisualBoards} 组视觉样板`,
            `At most ${DESIGNPOD_HABIT_LIMITS.maxVisualBoards} visual boards can be saved`,
          ),
        );
      }
      state.visualBoards.unshift({
        id: `vb_${randomUUID().slice(0, 12)}`,
        scene,
        summary,
        avoid,
        anchorAssets: anchors,
        status: "confirmed",
        source: "manual",
        createdAt: t,
        updatedAt: t,
      });
    }

    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
  }

  decideVisualBoard(
    spaceId: string,
    botId: string,
    boardId: string,
    input: LoomHabitDecisionInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const state = this.readFile(spaceId, botId);
    const idx = state.visualBoards.findIndex((b) => b.id === boardId);
    if (idx < 0) {
      throw new LoomBotHabitsError(
        404,
        "VISUAL_BOARD_NOT_FOUND",
        pickLoomText(locale, "找不到这组视觉样板", "Visual board not found"),
      );
    }
    const board = state.visualBoards[idx]!;
    const t = this.now();

    if (input.action === "approve") {
      const nextScene =
        input.scene !== undefined
          ? cleanText(
              input.scene,
              DESIGNPOD_HABIT_LIMITS.maxSceneLength,
              "场景名称",
              "Scene name",
              true,
              locale,
            )
          : board.scene;
      const nextSummary =
        input.summary !== undefined
          ? cleanText(
              input.summary,
              DESIGNPOD_HABIT_LIMITS.maxSummaryLength,
              "风格特点",
              "Style summary",
              true,
              locale,
            )
          : board.summary;
      const nextAvoid =
        input.avoid !== undefined
          ? cleanText(
              input.avoid,
              DESIGNPOD_HABIT_LIMITS.maxAvoidLength,
              "明确忌口",
              "Avoid notes",
              false,
              locale,
            )
          : board.avoid;
      const nextAnchors = input.anchorAssetIds
        ? this.resolveAnchors(ctx.assets, input.anchorAssetIds, locale)
        : board.anchorAssets;
      const edited =
        input.scene !== undefined ||
        input.summary !== undefined ||
        input.avoid !== undefined ||
        input.anchorAssetIds !== undefined;
      state.visualBoards[idx] = {
        ...board,
        scene: nextScene,
        summary: nextSummary,
        avoid: nextAvoid,
        anchorAssets: nextAnchors,
        status: "confirmed",
        source: edited ? "manual" : board.source,
        updatedAt: t,
      };
    } else if (input.action === "ignore" || input.action === "deprecate") {
      const fp = fingerprint(
        "board",
        `${board.scene}:${board.anchorAssets
          .map((a) => a.assetId)
          .sort()
          .join(",")}`,
      );
      const sceneFp = fingerprint("board-scene", board.scene.toLowerCase());
      if (!state.deprecatedFingerprints.includes(fp)) state.deprecatedFingerprints.push(fp);
      if (!state.deprecatedFingerprints.includes(sceneFp))
        state.deprecatedFingerprints.push(sceneFp);
      state.visualBoards.splice(idx, 1);
    } else {
      throw new LoomBotHabitsError(
        400,
        "INVALID_ACTION",
        pickLoomText(locale, "不支持的审核动作", "Unsupported review action"),
      );
    }

    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
  }

  deleteVisualBoard(
    spaceId: string,
    botId: string,
    boardId: string,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    return this.decideVisualBoard(spaceId, botId, boardId, { action: "deprecate" }, ctx, locale);
  }

  private checkRuleBudget(
    rules: readonly LoomHabitStyleRule[],
    type: LoomHabitRuleType,
    textLen: number,
    excludeId?: string,
    locale?: string | null,
  ) {
    const confirmed = rules.filter(
      (r) => r.type === type && r.status === "confirmed" && r.id !== excludeId,
    );
    if (confirmed.length >= DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType) {
      throw new LoomBotHabitsError(
        400,
        "STYLE_RULE_LIMIT",
        pickLoomText(
          locale,
          `每个品类最多保留 ${DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType} 条创作规则`,
          `At most ${DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType} style rules per category`,
        ),
      );
    }
    const chars = confirmed.reduce((sum, r) => sum + r.text.length, 0);
    if (chars + textLen > DESIGNPOD_HABIT_LIMITS.maxStyleRuleBudgetChars) {
      throw new LoomBotHabitsError(
        400,
        "STYLE_RULE_BUDGET",
        pickLoomText(
          locale,
          `单品类规则总字数不能超过 ${DESIGNPOD_HABIT_LIMITS.maxStyleRuleBudgetChars} 字`,
          `Total characters for rules in a category cannot exceed ${DESIGNPOD_HABIT_LIMITS.maxStyleRuleBudgetChars}`,
        ),
      );
    }
  }

  upsertStyleRule(
    spaceId: string,
    botId: string,
    input: LoomHabitStyleRuleUpsertInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    if (!isLoomHabitRuleType(input.type)) {
      throw new LoomBotHabitsError(
        400,
        "INVALID_TYPE",
        pickLoomText(
          locale,
          "创作类型必须是 image、slides、webpage 或 text",
          "Rule type must be image, slides, webpage, or text",
        ),
      );
    }
    const state = this.readFile(spaceId, botId);
    const text = cleanText(
      input.text,
      DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength,
      "规则内容",
      "Rule text",
      true,
      locale,
    );
    const scene =
      cleanText(
        input.scene ?? defaultSceneForType(input.type, locale),
        DESIGNPOD_HABIT_LIMITS.maxSceneLength,
        "适用场景",
        "Scene",
        false,
        locale,
      ) || defaultSceneForType(input.type, locale);
    const t = this.now();

    const idx = input.id ? state.styleRules.findIndex((r) => r.id === input.id) : -1;
    this.checkRuleBudget(
      state.styleRules,
      input.type,
      text.length,
      idx >= 0 ? state.styleRules[idx]!.id : undefined,
      locale,
    );

    if (idx >= 0) {
      const prev = state.styleRules[idx]!;
      state.styleRules[idx] = {
        ...prev,
        type: input.type,
        scene,
        text,
        status: "confirmed",
        source: "manual",
        evidence: input.evidence !== undefined ? input.evidence : (prev.evidence ?? null),
        updatedAt: t,
      };
    } else {
      state.styleRules.unshift({
        id: `sr_${randomUUID().slice(0, 12)}`,
        type: input.type,
        scene,
        text,
        status: "confirmed",
        source: "manual",
        evidence: input.evidence ?? null,
        createdAt: t,
        updatedAt: t,
      });
    }

    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
  }

  decideStyleRule(
    spaceId: string,
    botId: string,
    ruleId: string,
    input: LoomHabitDecisionInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const state = this.readFile(spaceId, botId);
    const idx = state.styleRules.findIndex((r) => r.id === ruleId);
    if (idx < 0) {
      throw new LoomBotHabitsError(
        404,
        "STYLE_RULE_NOT_FOUND",
        pickLoomText(locale, "找不到这条创作规则", "Style rule not found"),
      );
    }
    const rule = state.styleRules[idx]!;
    const t = this.now();

    if (input.action === "approve") {
      const nextText =
        input.text !== undefined
          ? cleanText(
              input.text,
              DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength,
              "规则内容",
              "Rule text",
              true,
              locale,
            )
          : rule.text;
      const nextScene =
        input.scene !== undefined
          ? cleanText(
              input.scene,
              DESIGNPOD_HABIT_LIMITS.maxSceneLength,
              "适用场景",
              "Scene",
              false,
              locale,
            ) || rule.scene
          : rule.scene;
      this.checkRuleBudget(state.styleRules, rule.type, nextText.length, rule.id, locale);
      state.styleRules[idx] = {
        ...rule,
        scene: nextScene,
        text: nextText,
        status: "confirmed",
        source: input.text !== undefined || input.scene !== undefined ? "manual" : rule.source,
        updatedAt: t,
      };
    } else if (input.action === "ignore" || input.action === "deprecate") {
      const fp = fingerprint(`rule:${rule.type}`, rule.text);
      if (!state.deprecatedFingerprints.includes(fp)) state.deprecatedFingerprints.push(fp);
      if (rule.evidence?.messageId) {
        const msgFp = fingerprint(`rule-msg:${rule.type}`, rule.evidence.messageId);
        if (!state.deprecatedFingerprints.includes(msgFp)) state.deprecatedFingerprints.push(msgFp);
      }
      state.styleRules.splice(idx, 1);
    } else {
      throw new LoomBotHabitsError(
        400,
        "INVALID_ACTION",
        pickLoomText(locale, "不支持的审核动作", "Unsupported review action"),
      );
    }

    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
  }

  deleteStyleRule(
    spaceId: string,
    botId: string,
    ruleId: string,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    return this.decideStyleRule(spaceId, botId, ruleId, { action: "deprecate" }, ctx, locale);
  }

  getKnownScenesAndRules(
    spaceId: string,
    botId: string,
  ): {
    existingScenes: string[];
    existingRules: Array<{ type: LoomHabitRuleType; text: string }>;
  } {
    const state = this.readFile(spaceId, botId);
    return {
      existingScenes: state.visualBoards.map((b) => b.scene),
      existingRules: state.styleRules.map((r) => ({ type: r.type, text: r.text })),
    };
  }

  synthesize(
    spaceId: string,
    botId: string,
    input: LoomHabitSynthesizeInput,
    ctx: LoomBotHabitsContext,
    aiProposals?: LoomHabitSynthesisProposals,
    locale?: string | null,
  ): LoomHabitSynthesizeResult {
    const state = this.readFile(spaceId, botId);
    const includeVisual = input.includeVisual !== false;
    const includeRules = input.includeRules !== false;
    const certifiedImages = this.certifiedImagesOf(ctx.assets);
    const recentMessages = ctx.recentMessages ?? [];
    const deprecated = new Set(state.deprecatedFingerprints);
    const t = this.now();

    let createdBoards = 0;
    let createdRules = 0;

    if (includeVisual && certifiedImages.length > 0) {
      const byId = new Map(certifiedImages.map((img) => [img.id, img]));
      const protectedScenes = new Set(state.visualBoards.map((b) => b.scene.toLowerCase()));
      const existingKeys = new Set(
        state.visualBoards.map((b) =>
          fingerprint(
            "board",
            `${b.scene}:${b.anchorAssets
              .map((a) => a.assetId)
              .sort()
              .join(",")}`,
          ),
        ),
      );
      const existingAnchorSets = new Set(
        state.visualBoards
          .filter((b) => b.anchorAssets.length > 0)
          .map((b) =>
            b.anchorAssets
              .map((a) => a.assetId)
              .sort()
              .join(","),
          ),
      );

      const candidates: Array<{
        scene: string;
        summary: string;
        avoid: string;
        anchors: LoomHabitAnchorAsset[];
      }> = [];

      if (aiProposals?.visualBoards !== undefined) {
        for (const proposal of aiProposals.visualBoards) {
          const validImgs = proposal.anchorAssetIds
            .map((id) => byId.get(id))
            .filter((img): img is LoomPersonalAsset => Boolean(img))
            .slice(0, DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard);
          if (validImgs.length === 0) continue;
          candidates.push({
            scene: proposal.scene.slice(0, DESIGNPOD_HABIT_LIMITS.maxSceneLength),
            summary: proposal.summary.slice(0, DESIGNPOD_HABIT_LIMITS.maxSummaryLength),
            avoid: (proposal.avoid ?? "").slice(0, DESIGNPOD_HABIT_LIMITS.maxAvoidLength),
            anchors: validImgs.map((img) => ({
              assetId: img.id,
              versionId: img.versions.at(-1)?.id ?? null,
              name: img.name,
              contentUrl: personalAssetContentUrl(img),
              tags: [...new Set([...img.tags, ...(img.aiTags ?? [])])].slice(0, 4),
            })),
          });
        }
      } else {
        const clusters = new Map<string, LoomPersonalAsset[]>();
        const genericBucket = pickLoomText(locale, "常用视觉参考", "General Visual References");
        for (const img of certifiedImages.slice(0, 30)) {
          const mergedTags = [...new Set([...img.tags, ...(img.aiTags ?? [])])];
          const usage = img.usage?.trim() ?? "";
          const style = img.style?.trim() ?? "";
          const key =
            usage && style
              ? `${usage} · ${style}`
              : usage ||
                style ||
                mergedTags.find((tag) => tag.trim().length >= 2)?.trim() ||
                (isMeaningfulAssetName(img.name)
                  ? img.name.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 18)
                  : "") ||
                genericBucket;
          const list = clusters.get(key) ?? [];
          list.push(img);
          clusters.set(key, list);
        }

        const rankedClusters = [...clusters.entries()]
          .sort((a, b) => {
            // Prefer clusters with real metadata over the generic untagged bucket
            const aGeneric = a[0] === genericBucket ? 1 : 0;
            const bGeneric = b[0] === genericBucket ? 1 : 0;
            if (aGeneric !== bGeneric) return aGeneric - bGeneric;
            return b[1].length - a[1].length;
          })
          .slice(0, 3);

        for (const [sceneKey, imgs] of rankedClusters) {
          const styles = [
            ...new Set(imgs.map((i) => i.style?.trim()).filter(Boolean) as string[]),
          ].slice(0, 3);
          const topTags = [
            ...new Set(
              imgs
                .flatMap((i) => [...i.tags, ...(i.aiTags ?? [])])
                .map((tag) => tag.trim())
                .filter(Boolean),
            ),
          ].slice(0, 5);
          const summaryParts: string[] = [];
          if (styles.length) {
            summaryParts.push(
              pickLoomText(
                locale,
                `偏${styles.join("、")}风格`,
                `Favors ${styles.join(", ")} style`,
              ),
            );
          }
          if (topTags.length) {
            summaryParts.push(
              pickLoomText(
                locale,
                `核心视觉特征：${topTags.join("、")}`,
                `Core visual traits: ${topTags.join(", ")}`,
              ),
            );
          }
          if (!summaryParts.length) {
            summaryParts.push(
              pickLoomText(
                locale,
                `整理自资料库 ${imgs.length} 张参考图，出图时优先贴近这组色调与构图`,
                `Synthesized from ${imgs.length} library reference images; prioritize matching this palette and composition`,
              ),
            );
          }
          candidates.push({
            scene: sceneKey.slice(0, DESIGNPOD_HABIT_LIMITS.maxSceneLength),
            summary: summaryParts
              .join(pickLoomText(locale, "；", "; "))
              .slice(0, DESIGNPOD_HABIT_LIMITS.maxSummaryLength),
            avoid: "",
            anchors: imgs.slice(0, 3).map((img) => ({
              assetId: img.id,
              versionId: img.versions.at(-1)?.id ?? null,
              name: img.name,
              contentUrl: personalAssetContentUrl(img),
              tags: [...new Set([...img.tags, ...(img.aiTags ?? [])])].slice(0, 4),
            })),
          });
        }
      }

      for (const candidate of candidates) {
        if (state.visualBoards.length >= DESIGNPOD_HABIT_LIMITS.maxVisualBoards + 3) break;
        const scene = candidate.scene.trim();
        if (!scene || !candidate.summary.trim()) continue;
        if (protectedScenes.has(scene.toLowerCase())) continue;

        const anchorKey = candidate.anchors
          .map((a) => a.assetId)
          .sort()
          .join(",");
        const baseScene = scene.split(" · ")[0]?.trim().toLowerCase() ?? scene.toLowerCase();
        const fp = fingerprint("board", `${scene}:${anchorKey}`);
        const sceneFp = fingerprint("board-scene", scene.toLowerCase());
        const baseSceneFp = fingerprint("board-scene", baseScene);
        if (
          deprecated.has(fp) ||
          deprecated.has(sceneFp) ||
          deprecated.has(baseSceneFp) ||
          existingKeys.has(fp)
        ) {
          continue;
        }
        if (protectedScenes.has(baseScene)) {
          const candidateAssetIds = new Set(candidate.anchors.map((a) => a.assetId));
          const overlapsExisting = state.visualBoards.some(
            (b) =>
              b.scene.toLowerCase() === baseScene &&
              b.anchorAssets.some((a) => candidateAssetIds.has(a.assetId)),
          );
          if (overlapsExisting) continue;
        }
        if (anchorKey && existingAnchorSets.has(anchorKey)) continue;

        state.visualBoards.unshift({
          id: `vb_${randomUUID().slice(0, 12)}`,
          scene,
          summary: candidate.summary,
          avoid: candidate.avoid,
          anchorAssets: candidate.anchors,
          status: "pending",
          source: "auto",
          createdAt: t,
          updatedAt: t,
        });
        protectedScenes.add(scene.toLowerCase());
        existingKeys.add(fp);
        if (anchorKey) existingAnchorSets.add(anchorKey);
        createdBoards += 1;
      }
    }

    const sanitizedMessages = recentMessages
      .map((m) => ({ ...m, content: sanitizeUserMessageForHabits(m.content) }))
      .filter((m) => m.content.length >= 4);

    if (includeRules && sanitizedMessages.length > 0) {
      const msgById = new Map(sanitizedMessages.map((m) => [m.id, m]));
      const existingFps = new Set(
        state.styleRules.map((r) => fingerprint(`rule:${r.type}`, r.text)),
      );
      const existingMsgKeys = new Set(
        state.styleRules
          .filter((r) => r.evidence?.messageId)
          .map((r) => `${r.type}:${r.evidence!.messageId}`),
      );
      const existingTextsByType = new Map<LoomHabitRuleType, string[]>();
      const perTypeCount = new Map<LoomHabitRuleType, number>();
      for (const r of state.styleRules) {
        perTypeCount.set(r.type, (perTypeCount.get(r.type) ?? 0) + 1);
        const list = existingTextsByType.get(r.type) ?? [];
        list.push(r.text);
        existingTextsByType.set(r.type, list);
      }

      const ruleCandidates: LoomHabitRuleProposal[] = [];
      if (aiProposals?.styleRules !== undefined) {
        for (const proposal of aiProposals.styleRules) {
          if (INTERNAL_SYSTEM_NOISE_RE.test(proposal.text)) continue;
          const matchedMsg = proposal.messageId ? msgById.get(proposal.messageId) : undefined;
          const cleanQuote = sanitizeUserMessageForHabits(
            proposal.quote || matchedMsg?.content || "",
          );
          ruleCandidates.push({
            type: proposal.type,
            scene: proposal.scene || defaultSceneForType(proposal.type, locale),
            text: proposal.text.slice(0, DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength),
            messageId: matchedMsg?.id ?? proposal.messageId ?? null,
            quote: cleanQuote.slice(0, 180) || null,
            at: matchedMsg?.createdAt ?? proposal.at ?? t,
          });
        }
      } else {
        for (const msg of sanitizedMessages) {
          const explicitHit =
            PREFERENCE_SIGNAL_RE.test(msg.content) &&
            (!ONE_OFF_TASK_OPENER_RE.test(msg.content) || STRONG_DURABLE_CUE_RE.test(msg.content));
          if (explicitHit) {
            const type = classifyRuleType(msg.content);
            const clause = extractCompactRuleClause(msg.content);
            if (clause.length >= 6 && !INTERNAL_SYSTEM_NOISE_RE.test(clause)) {
              ruleCandidates.push({
                type,
                scene: defaultSceneForType(type, locale),
                text: clause,
                messageId: msg.id,
                quote: msg.content.slice(0, 180),
                at: msg.createdAt,
              });
              continue;
            }
          }
          const implicit = extractImplicitPreferenceRule(msg, locale);
          if (implicit) {
            ruleCandidates.push(implicit);
          }
        }
      }

      for (const candidate of ruleCandidates) {
        if (!isLoomHabitRuleType(candidate.type)) continue;
        if ((perTypeCount.get(candidate.type) ?? 0) >= DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType + 2) {
          continue;
        }
        const text = candidate.text.trim().slice(0, DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength);
        if (text.length < 5) continue;

        const fp = fingerprint(`rule:${candidate.type}`, text);
        const msgKey = candidate.messageId ? `${candidate.type}:${candidate.messageId}` : null;
        const msgFp = candidate.messageId
          ? fingerprint(`rule-msg:${candidate.type}`, candidate.messageId)
          : null;
        if (
          deprecated.has(fp) ||
          (msgFp && deprecated.has(msgFp)) ||
          (msgKey && existingMsgKeys.has(msgKey)) ||
          existingFps.has(fp)
        ) {
          continue;
        }

        const existingForType = existingTextsByType.get(candidate.type) ?? [];
        if (isNearDuplicateText(text, existingForType)) continue;

        state.styleRules.unshift({
          id: `sr_${randomUUID().slice(0, 12)}`,
          type: candidate.type,
          scene: (candidate.scene?.trim() || defaultSceneForType(candidate.type, locale)).slice(
            0,
            DESIGNPOD_HABIT_LIMITS.maxSceneLength,
          ),
          text,
          status: "pending",
          source: "auto",
          evidence:
            candidate.quote || candidate.messageId
              ? {
                  messageId: candidate.messageId ?? null,
                  quote: candidate.quote ?? null,
                  at: candidate.at ?? t,
                }
              : null,
          createdAt: t,
          updatedAt: t,
        });
        existingFps.add(fp);
        if (msgKey) existingMsgKeys.add(msgKey);
        existingForType.push(text);
        existingTextsByType.set(candidate.type, existingForType);
        perTypeCount.set(candidate.type, (perTypeCount.get(candidate.type) ?? 0) + 1);
        createdRules += 1;
        if (createdRules >= 6) break;
      }
    }

    state.lastSynthesizedAt = t;
    this.writeFile(spaceId, botId, state);
    this.syncObservedToolbox(spaceId, botId, ctx);

    const skippedReason =
      createdBoards === 0 && createdRules === 0
        ? certifiedImages.length === 0 && recentMessages.length === 0
          ? pickLoomText(
              locale,
              "资料库暂无已认证图片，且暂无创作纠偏对话记录",
              "No certified library images and no creative feedback messages found yet",
            )
          : pickLoomText(
              locale,
              "暂无新的候选习惯需要补充",
              "No new habit proposals to add",
            )
        : null;

    return {
      overview: this.overview(spaceId, botId, ctx, locale),
      createdBoards,
      createdRules,
      skippedReason,
    };
  }
}

export function readConfirmedLoomBotHabitDefaults(
  dataDir: string | undefined,
  spaceId: string,
  botId: string,
): { imageRatio: string | null; exportFormat: string | null } {
  if (!dataDir?.trim() || !spaceId.trim() || !botId.trim()) {
    return { imageRatio: null, exportFormat: null };
  }
  const engineDataRoot = join(resolve(dataDir), "loom-engine");
  const filePath = habitsFilePathForBot(engineDataRoot, spaceId, botId);
  if (!existsSync(filePath)) return { imageRatio: null, exportFormat: null };
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<StoredBotHabitsFile>;
    const explicitRatio =
      typeof parsed.toolbox?.defaults?.imageRatio === "string" &&
      parsed.toolbox.defaults.imageRatio.trim()
        ? parsed.toolbox.defaults.imageRatio.trim()
        : null;
    const observedRatio =
      typeof parsed.toolbox?.observedDefaults?.imageRatio === "string" &&
      parsed.toolbox.observedDefaults.imageRatio.trim()
        ? parsed.toolbox.observedDefaults.imageRatio.trim()
        : null;
    const explicitFormat =
      typeof parsed.toolbox?.defaults?.exportFormat === "string" &&
      parsed.toolbox.defaults.exportFormat.trim()
        ? parsed.toolbox.defaults.exportFormat.trim()
        : null;
    const observedFormat =
      typeof parsed.toolbox?.observedDefaults?.exportFormat === "string" &&
      parsed.toolbox.observedDefaults.exportFormat.trim()
        ? parsed.toolbox.observedDefaults.exportFormat.trim()
        : null;
    return {
      imageRatio: explicitRatio ?? observedRatio,
      exportFormat: explicitFormat ?? observedFormat,
    };
  } catch {
    return { imageRatio: null, exportFormat: null };
  }
}

/**
 * Pure, read-only prompt block for confirmed Creative Habits.
 * Called during assistant runs after `bot.instructions` and before ad-hoc memory.
 * Never injects `pending` proposals and never throws on missing/corrupt files.
 */
export function readConfirmedLoomBotHabitsPrompt(
  dataDir: string | undefined,
  spaceId: string,
  botId: string,
  options?: {
    readonly types?: readonly LoomHabitRuleType[];
    readonly includeVisualBoards?: boolean;
    readonly includeToolbox?: boolean;
  },
): string {
  if (!dataDir?.trim() || !spaceId.trim() || !botId.trim()) return "";
  const engineDataRoot = join(resolve(dataDir), "loom-engine");
  const filePath = habitsFilePathForBot(engineDataRoot, spaceId, botId);
  if (!existsSync(filePath)) return "";

  let parsed: Partial<StoredBotHabitsFile>;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<StoredBotHabitsFile>;
  } catch {
    return "";
  }

  const allowVisual = options?.includeVisualBoards !== false;
  const allowToolbox = options?.includeToolbox !== false;
  const allowedTypes = options?.types ? new Set(options.types) : null;

  const confirmedBoards = allowVisual
    ? (Array.isArray(parsed.visualBoards) ? parsed.visualBoards : []).filter(
        (b) => b.status === "confirmed",
      )
    : [];
  const confirmedRules = (Array.isArray(parsed.styleRules) ? parsed.styleRules : []).filter(
    (r) => r.status === "confirmed" && (!allowedTypes || allowedTypes.has(r.type)),
  );
  const disabledSkillSet = readLoomBotDisabledSkillsSync(dataDir, spaceId, botId);
  const pinnedSkills =
    allowToolbox && Array.isArray(parsed.toolbox?.pinnedSkills)
      ? parsed.toolbox!.pinnedSkills.filter((id) => !disabledSkillSet.has(id))
      : [];
  const mutedSkillSet = new Set(
    Array.isArray(parsed.toolbox?.mutedSkills) ? parsed.toolbox!.mutedSkills : [],
  );
  const pinnedSkillSet = new Set(pinnedSkills);
  const frequentSkills =
    allowToolbox && Array.isArray(parsed.toolbox?.observedFrequentSkills)
      ? parsed.toolbox!.observedFrequentSkills.filter(
          (s) =>
            s &&
            typeof s.id === "string" &&
            !disabledSkillSet.has(s.id) &&
            !mutedSkillSet.has(s.id) &&
            !pinnedSkillSet.has(s.id) &&
            s.useCount >= 2,
        )
      : [];
  const pinnedTemplates =
    allowToolbox && Array.isArray(parsed.toolbox?.pinnedTemplates)
      ? parsed.toolbox!.pinnedTemplates
      : [];
  const effectiveImageRatio = allowToolbox
    ? parsed.toolbox?.defaults?.imageRatio || parsed.toolbox?.observedDefaults?.imageRatio || null
    : null;
  const effectiveExportFormat = allowToolbox
    ? parsed.toolbox?.defaults?.exportFormat ||
      parsed.toolbox?.observedDefaults?.exportFormat ||
      null
    : null;
  const hasDefaults = Boolean(effectiveImageRatio || effectiveExportFormat);

  if (
    !confirmedBoards.length &&
    !confirmedRules.length &&
    !pinnedSkills.length &&
    !frequentSkills.length &&
    !pinnedTemplates.length &&
    !hasDefaults
  ) {
    return "";
  }

  const lines: string[] = [
    "## 当前助手创作习惯（已确认）",
    "优先级：用户本次明确要求 ＞ 品牌设计规范 ＞ 助手指令 ＞ 本创作习惯 ＞ 零散记忆。仅作为默认偏好参考，不得覆盖本次指令或硬性规范。",
  ];

  if (pinnedSkills.length || frequentSkills.length || pinnedTemplates.length || hasDefaults) {
    lines.push("", "### 常用技能与默认偏好");
    if (pinnedSkills.length) {
      const labels = parsed.toolbox?.skillLabels ?? {};
      lines.push(`- 置顶优先技能：${pinnedSkills.map((id) => labels[id] || id).join("、")}`);
    }
    if (frequentSkills.length) {
      lines.push(
        `- 近期高频顺手技能：${frequentSkills.map((s) => `${s.label}（近期 ${s.useCount} 次）`).join("、")}`,
      );
    }
    if (pinnedTemplates.length) {
      const labels = parsed.toolbox?.templateLabels ?? {};
      lines.push(`- 常用置顶模板：${pinnedTemplates.map((id) => labels[id] || id).join("、")}`);
    }
    const defParts: string[] = [];
    if (effectiveImageRatio) defParts.push(`默认生图比例 ${effectiveImageRatio}`);
    if (effectiveExportFormat) defParts.push(`常用导出 ${effectiveExportFormat}`);
    if (defParts.length) lines.push(`- 默认参数：${defParts.join(" · ")}`);
  }

  if (confirmedBoards.length) {
    lines.push(
      "",
      "### 偏好的画风（作图或页面视觉探索时优先贴近对应风格；若本次场景匹配且用户未指定其他参考图，可在 loom_generate_media 的 reference_images 中传入对应的 personal-asset:<id>）",
    );
    for (const board of confirmedBoards) {
      const avoid = board.avoid ? `；避开：${board.avoid}` : "";
      lines.push(`- 【${board.scene}】${board.summary}${avoid}`);
      if (board.anchorAssets.length) {
        lines.push(
          `  - 参考图：${board.anchorAssets.map((a) => `${a.name} (personal-asset:${a.assetId})`).join("、")}`,
        );
      }
    }
  }

  if (confirmedRules.length) {
    lines.push("", "### 创作规矩与忌口（按品类生效）");
    const labels: Record<LoomHabitRuleType, string> = {
      image: "图片",
      slides: "演示 PPT",
      webpage: "网页与界面",
      text: "文案与表达",
    };
    for (const type of DESIGNPOD_HABIT_TYPES) {
      const typed = confirmedRules.filter((r) => r.type === type);
      if (!typed.length) continue;
      lines.push(`- ${labels[type]}：`);
      for (const rule of typed.slice(0, DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType)) {
        lines.push(`  - ${rule.text}`);
      }
    }
  }

  return lines.join("\n");
}
