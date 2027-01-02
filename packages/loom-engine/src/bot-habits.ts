import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  LoomBotHabitsOverview,
  LoomHabitAnchorAsset,
  LoomHabitCertifiedImage,
  LoomHabitDecisionInput,
  LoomHabitRuleType,
  LoomHabitSettingsInput,
  LoomHabitStyleRule,
  LoomHabitStyleRuleUpsertInput,
  LoomHabitSynthesizeInput,
  LoomHabitSynthesizeResult,
  LoomHabitToolboxActionInput,
  LoomHabitToolItem,
  LoomHabitVisualBoard,
  LoomHabitVisualBoardUpsertInput,
} from "@designpod/canvas-contracts/habits";
import {
  DESIGNPOD_HABIT_LIMITS,
  DESIGNPOD_HABIT_TYPES,
  isLoomHabitRuleType,
} from "@designpod/canvas-contracts/habits";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import { matchesLoomBotId, writeFileAtomicSync } from "./atomic-fs.js";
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
  readonly evidenceSummary?: string | null | undefined;
}

export interface LoomHabitRuleProposal {
  readonly type: LoomHabitRuleType;
  readonly scene?: string | undefined;
  readonly text: string;
  readonly messageId?: string | null | undefined;
  readonly quote?: string | null | undefined;
  readonly at?: number | null | undefined;
  readonly sourceSummary?: string | null | undefined;
  readonly assetIds?: readonly string[] | undefined;
  readonly replacesRuleId?: string | null | undefined;
}

export interface LoomHabitSynthesisProposals {
  readonly visualBoards?: readonly LoomHabitVisualProposal[] | undefined;
  readonly styleRules?: readonly LoomHabitRuleProposal[] | undefined;
}

export interface LoomBotHabitDesignSystemSignal {
  readonly id: string;
  readonly title: string;
  readonly count: number;
}

export interface LoomBotHabitsContext {
  readonly assets: readonly LoomPersonalAsset[];
  readonly skillSignals?: readonly LoomBotHabitSkillSignal[];
  readonly assetUseCounts?: ReadonlyMap<string, { count: number; lastUsedAt: number | null }>;
  readonly recentMessages?: readonly LoomBotHabitUserMessage[];
  readonly inferredExportFormat?: string | null;
  readonly inferredImageRatio?: string | null;
  readonly canvasDesignSystems?: readonly LoomBotHabitDesignSystemSignal[];
}

export interface ScoredHabitVisualAsset {
  readonly asset: LoomPersonalAsset;
  readonly score: number;
  readonly useCount: number;
  readonly belongsToBot: boolean;
}

export interface ConfirmedBotTasteProfile {
  readonly overallBoards: readonly LoomHabitVisualBoard[];
  readonly overallStyleTerms: readonly string[];
  readonly avoidTerms: readonly string[];
  readonly rulesByType: Readonly<Record<LoomHabitRuleType, readonly LoomHabitStyleRule[]>>;
  readonly preferredImageRatio: string | null;
  readonly preferredDesignSystemNames: readonly string[];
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
  autoSummarize: boolean;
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
  灵感参考偏好: "Visual Inspiration",
  常用视觉参考: "General Visual References",
  图像创作: "Image Creation",
  演示汇报: "Presentations",
  网页与界面: "Web & UI",
  文案与表达: "Copy & Writing",
  网页视觉品质: "Web Visual Quality",
  网页结构: "Web Structure",
  风格尝试偏好: "Style Exploration",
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

/**
 * Selects and scores visual deliverable assets (`image`, `webpage`, `slides`) scoped to a specific bot:
 * - Strictly excludes assets owned by OTHER bots (`source.projectId` belongs to another bot) so bots never bleed styles.
 * - Excludes negative-rated assets (`rating <= 2`).
 * - Weights explicit approval (`favorite`, `rating >= 4`), bot ownership, and capped reuse counts with 30-day decay.
 */
export function selectBotScopedVisualAssets(
  assets: readonly LoomPersonalAsset[],
  botId: string,
  assetUseCounts?: ReadonlyMap<string, { count: number; lastUsedAt: number | null }>,
  options?: {
    readonly now?: number;
    readonly pinnedAnchorIds?: ReadonlySet<string>;
    readonly includeUnmarkedSpaceGlobals?: boolean;
  },
): ScoredHabitVisualAsset[] {
  const currentNow = options?.now ?? Date.now();
  const scored: ScoredHabitVisualAsset[] = [];

  for (const asset of assets) {
    if (asset.deletedAt) continue;
    if (asset.kind !== "image" && asset.kind !== "webpage" && asset.kind !== "slides") continue;
    // Negative rating is an explicit rejection signal.
    if (typeof asset.rating === "number" && asset.rating > 0 && asset.rating <= 2) continue;

    const projectId = asset.source?.projectId?.trim() ?? "";
    const belongsToThisBot = Boolean(projectId && matchesLoomBotId(projectId, botId));
    const belongsToOtherBot = Boolean(projectId && !belongsToThisBot);
    const useInfo = assetUseCounts?.get(asset.id);
    const useCount = useInfo?.count ?? 0;
    const isPinnedAnchor = Boolean(options?.pinnedAnchorIds?.has(asset.id));

    // Never leak another bot's unreferenced assets into this bot's taste profile.
    if (belongsToOtherBot && useCount === 0 && !isPinnedAnchor) continue;

    const hasExplicitPositive = Boolean(
      asset.favorite || (typeof asset.rating === "number" && asset.rating >= 4),
    );
    const belongsToBot = belongsToThisBot || useCount > 0 || isPinnedAnchor;

    // For space-global assets (no projectId), require an explicit positive signal unless fallback is enabled.
    if (!belongsToBot && !hasExplicitPositive && !options?.includeUnmarkedSpaceGlobals) {
      continue;
    }

    let rawScore = 0;
    if (asset.favorite) rawScore += 3;
    if (typeof asset.rating === "number" && asset.rating >= 4) rawScore += 3;
    if (belongsToThisBot) rawScore += 2;
    if (useCount > 0) rawScore += Math.min(3, useCount) * 2;
    if (isPinnedAnchor) rawScore += 2;
    if (rawScore === 0) rawScore = 0.5;

    const lastTouch = Math.max(asset.updatedAt ?? 0, useInfo?.lastUsedAt ?? 0) || currentNow;
    const score = Number((rawScore * decayWeight(lastTouch, currentNow)).toFixed(2));
    scored.push({ asset, score, useCount, belongsToBot });
  }

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.asset.updatedAt ?? 0) - (a.asset.updatedAt ?? 0);
  });
}

export function buildVisualHabitsAiPrompt(input: {
  images: readonly LoomPersonalAsset[];
  existingScenes: readonly string[];
  assetUseCounts?: ReadonlyMap<string, { count: number; lastUsedAt: number | null }>;
  canvasDesignSystems?: readonly LoomBotHabitDesignSystemSignal[];
}): string {
  const catalog = input.images.map((img, idx) => {
    const meta = img.versions.at(-1)?.imageMetadata;
    const tags = [...new Set([...img.tags, ...(img.aiTags ?? [])])].slice(0, 8);
    const palette = (meta?.colors ?? []).slice(0, 4).map((c) => c.hex);
    const useCount = input.assetUseCounts?.get(img.id)?.count ?? 0;
    return {
      index: idx + 1,
      assetId: img.id,
      kind: img.kind,
      name: isMeaningfulAssetName(img.name) ? img.name.slice(0, 80) : "(无命名参考资料)",
      style: img.style || "",
      usage: img.usage || "",
      tags,
      description: (img.description || "").slice(0, 160),
      aspect: inferAspectRatio(meta?.width, meta?.height) ?? "",
      palette,
      ...(img.taxonomy
        ? {
            taxonomy: {
              tone: img.taxonomy.tone,
              colorHue: img.taxonomy.colorHue,
              style: img.taxonomy.style,
              density: img.taxonomy.density,
              mood: img.taxonomy.mood,
              composition: img.taxonomy.composition,
              cleanliness: img.taxonomy.cleanliness,
            },
          }
        : {}),
      favorite: Boolean(img.favorite),
      rating: img.rating ?? null,
      useCount,
    };
  });

  const dsLine =
    input.canvasDesignSystems && input.canvasDesignSystems.length > 0
      ? `该助手画布高频绑定的设计系统：${input.canvasDesignSystems
          .slice(0, 5)
          .map((d) => `${d.title}(${d.count}次)`)
          .join("、")}`
      : "";

  return [
    "你是 DesignPod 创意工作室的资深视觉总监。请基于下方已经提取好的结构化视觉指纹、主色板、风格描述与复用记录（如随附了补充拼图也可结合像素观察），为当前助手归纳 1~2 组真正稳定一致的「整体审美偏好」（主要用于影响 AI 默认找参考图与视觉探索方向，作为参考而非死规则）。",
    "注意：请优先信赖每份资料已有的 taxonomy/palette/style/description 摘要，绝不要因为没有原图像素而拒答或返回空数组。",
    "",
    "严格要求：",
    "1. 只把在色彩、明暗、留白密度或视觉质感上真正一致的高价值资料归为一组（优先高收藏/高复用资产）；风格完全无关的散图不要硬凑，宁缺毋滥。",
    "2. 严禁输出空泛废话（如「好看」「有设计感」「参考原图」）；summary 必须写具体可复用的整体视觉特征（明暗极性、主色倾向、核心流派、材质/光影、留白密度与情绪），控制在 1~2 句简练中文。",
    "3. avoid 写出应避开的视觉雷区（如「避免高饱和荧光色与拥挤装饰」），没有明确雷区可留空字符串。",
    "4. anchorAssetIds 只能填写下方列表里真实存在的 assetId，严禁编造；evidenceSummary 用极短一句话交代依据（如「来自 3 份收藏资产与 2 次跨项目引用」）。",
    input.existingScenes.length > 0
      ? `5. 以下整体风格已存在或已被用户忽略，请勿重复生成：${input.existingScenes.join("、")}`
      : "5. 风格名称（scene）用简短直白的中文（4~14 字），如「浅色极简 · 纸感有机」「东方图形品牌海报」「暗黑精密科技」。",
    ...(dsLine ? ["", dsLine] : []),
    "",
    "本助手高价值视觉资料清单：",
    JSON.stringify(catalog, null, 2),
    "",
    '只输出合法 JSON，不要附带任何解释：{"boards":[{"scene":"...","summary":"...","avoid":"...","anchorAssetIds":["pa_..."],"evidenceSummary":"..."}]}',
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
    const evidenceSummary =
      typeof rec.evidenceSummary === "string" && rec.evidenceSummary.trim()
        ? rec.evidenceSummary.trim().slice(0, 120)
        : null;
    const anchorAssetIds = Array.isArray(rec.anchorAssetIds)
      ? rec.anchorAssetIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        )
      : [];
    if (!scene || !summary) continue;
    out.push({ scene, summary, avoid, anchorAssetIds, evidenceSummary });
    if (out.length >= 4) break;
  }
  return out;
}

export function buildRulesHabitsAiPrompt(input: {
  messages: readonly LoomBotHabitUserMessage[];
  existingRules: readonly { id?: string; type: LoomHabitRuleType; scene?: string; text: string }[];
  usageSignals?: {
    readonly imageRatio?: string | null;
    readonly exportFormat?: string | null;
    readonly designSystems?: readonly LoomBotHabitDesignSystemSignal[];
    readonly visualAssetsSummary?: ReadonlyArray<{
      readonly id: string;
      readonly kind: string;
      readonly style?: string;
      readonly usage?: string;
      readonly description?: string;
      readonly useCount: number;
    }>;
  };
}): string {
  const transcript = input.messages.slice(0, 40).map((m) => ({
    messageId: m.id,
    text: m.content.slice(0, 320),
  }));

  const usageLines: string[] = [];
  if (input.usageSignals?.imageRatio) {
    usageLines.push(`- 近期高频图片画幅比例：${input.usageSignals.imageRatio}`);
  }
  if (input.usageSignals?.exportFormat) {
    usageLines.push(`- 近期高频导出格式：${input.usageSignals.exportFormat}`);
  }
  if (input.usageSignals?.designSystems && input.usageSignals.designSystems.length > 0) {
    usageLines.push(
      `- 画布高频绑定设计系统：${input.usageSignals.designSystems
        .slice(0, 5)
        .map((d) => `${d.title}（${d.count} 次）`)
        .join("、")}`,
    );
  }
  if (
    input.usageSignals?.visualAssetsSummary &&
    input.usageSignals.visualAssetsSummary.length > 0
  ) {
    usageLines.push(
      `- 本助手高价值资产摘要：\n${input.usageSignals.visualAssetsSummary
        .slice(0, 8)
        .map(
          (a) =>
            `  - [${a.kind}] ${a.style || "未标注风格"} | ${a.description?.slice(0, 80) || a.usage || ""}（引用 ${a.useCount} 次）`,
        )
        .join("\n")}`,
    );
  }

  return [
    "你是 DesignPod 创意助手的偏好整理专家。请综合该助手的【用户对话与改稿纠偏】、【基础调用与设计系统绑定数据】以及【高价值资产摘要】，提炼出**灵活、可执行、长期有价值的产物偏好大点**（供用户审核后作为生成默认倾向参考，不要求写死枚举）。",
    "",
    "严格要求：",
    "1. 聚焦 3 类视觉产物：image（图片：包含构图、比例倾向、媒介质感、纯净度与视觉忌口）、slides（幻灯片：包含配色版式骨架、图表倾向、单页信息密度、汇报叙事规矩与常用导出格式）、webpage（网页：包含常绑设计系统、版式骨架、表面工艺、字体与交互规矩）。若对话中存在极明确的通用文案规矩也可标为 text。",
    "2. 严格忽略纯打招呼或纯单次具体题材指令（如「你好」「帮我画一只猫」「把日期改成周五」）；单次偶发操作不要过度归纳，宁缺毋滥。",
    "3. text 写成简练自然的一句话大点（12~80 字），例如「常规配图优先 3:4 竖版，四周留白不堆文字」「优先沿用浅雾黑曜石设计系统与 1px 极细线网格」。scene 写简短大类主题（如「画幅与构图习惯」「版式与密度」「设计与表面工艺」）。",
    "4. 如果某条新建议明显与下方某条【已有偏好】冲突（例如画幅从 16:9 改成 3:4，或配色从高饱和改成低饱和克制），请把被冲突的旧偏好 id 填入 replacesRuleId，让用户审核决定是否替换旧的；不冲突则 replacesRuleId 留 null。",
    "5. sourceSummary 用简短中文说明证据来源（如「来自 3 次对话纠偏」「来自近期高频 3:4 调用与 2 张收藏图」）；若来自某句对话请同时填 messageId 与真实 quote。",
    input.existingRules.length > 0
      ? `6. 以下偏好已存在，请勿换汤不换药重复提炼（若发生口味转变请用 replacesRuleId 标出冲突对象）：\n${input.existingRules
          .map((r) => `- id=${r.id ?? "existing"} [${r.type}] ${r.text}`)
          .join("\n")}`
      : "6. 最多输出 6 条最高价值的偏好，宁缺毋滥。",
    ...(usageLines.length > 0 ? ["", "基础调用与资产数据：", ...usageLines] : []),
    "",
    "用户最近对话：",
    JSON.stringify(transcript, null, 2),
    "",
    '只输出合法 JSON，不要附带任何解释：{"rules":[{"type":"image|slides|webpage|text","scene":"大类主题","text":"灵活偏好大点","replacesRuleId":null,"sourceSummary":"简短证据来源","messageId":null,"quote":null}]}',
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
    const sourceSummary =
      typeof rec.sourceSummary === "string" && rec.sourceSummary.trim()
        ? rec.sourceSummary.trim().slice(0, 120)
        : null;
    const replacesRuleId =
      typeof rec.replacesRuleId === "string" && rec.replacesRuleId.trim()
        ? rec.replacesRuleId.trim()
        : null;
    if (text.length < 5) continue;
    out.push({
      type: rec.type,
      scene,
      text,
      messageId,
      quote,
      sourceSummary,
      replacesRuleId,
    });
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
    autoSummarize: true,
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

function personalAssetContentUrl(
  asset: Pick<LoomPersonalAsset, "id" | "kind" | "thumbnailUrl">,
): string {
  if (asset.thumbnailUrl) return asset.thumbnailUrl;
  if (asset.kind === "image") {
    return `/api/loom/files/personal-asset/${encodeURIComponent(asset.id)}`;
  }
  return "";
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
        autoSummarize: parsed.autoSummarize !== false,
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

  getAutoSummarize(spaceId: string, botId: string): boolean {
    return this.readFile(spaceId, botId).autoSummarize;
  }

  updateSettings(
    spaceId: string,
    botId: string,
    input: LoomHabitSettingsInput,
    ctx: LoomBotHabitsContext,
    locale?: string | null,
  ): LoomBotHabitsOverview {
    const state = this.readFile(spaceId, botId);
    state.autoSummarize = Boolean(input.autoSummarize);
    this.writeFile(spaceId, botId, state);
    return this.overview(spaceId, botId, ctx, locale);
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

  private botScopedVisualAssetsOf(
    botId: string,
    state: StoredBotHabitsFile,
    ctx: LoomBotHabitsContext,
    includeUnmarkedSpaceGlobals = false,
  ): ScoredHabitVisualAsset[] {
    const pinnedAnchorIds = new Set<string>();
    for (const b of state.visualBoards) {
      for (const a of b.anchorAssets) pinnedAnchorIds.add(a.assetId);
    }
    for (const r of state.styleRules) {
      for (const a of r.anchorAssets ?? []) pinnedAnchorIds.add(a.assetId);
    }
    return selectBotScopedVisualAssets(ctx.assets, botId, ctx.assetUseCounts, {
      now: this.now(),
      pinnedAnchorIds,
      includeUnmarkedSpaceGlobals,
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
    const botVisualScored = this.botScopedVisualAssetsOf(botId, stored, ctx, false);
    const botVisualAssets = botVisualScored.map((s) => s.asset);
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

    // Infer aspect ratio from bot-scoped visual assets (or toolHistory signal)
    const ratioCounts = new Map<string, number>();
    const ratioPool = botVisualAssets.length > 0 ? botVisualAssets : certifiedImages;
    for (const img of ratioPool) {
      if (img.kind !== "image") continue;
      const latest = img.versions.at(-1);
      const inferred = inferAspectRatio(
        latest?.imageMetadata?.width,
        latest?.imageMetadata?.height,
      );
      if (inferred)
        ratioCounts.set(inferred, (ratioCounts.get(inferred) ?? 0) + (img.favorite ? 2 : 1));
    }
    const inferredRatio =
      ctx.inferredImageRatio ??
      [...ratioCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
      null;
    const inferredExportFormat =
      ctx.inferredExportFormat ?? stored.toolbox.observedDefaults?.exportFormat ?? null;

    // 2. Hydrate visual boards with live asset thumbnails & palettes
    const assetById = new Map(activeAssets.map((asset) => [asset.id, asset]));
    const visualBoards: LoomHabitVisualBoard[] = stored.visualBoards.map((board) => {
      const hydratedAnchors = board.anchorAssets
        .map((anchor) => {
          const live = assetById.get(anchor.assetId);
          if (!live) return anchor;
          return {
            assetId: live.id,
            versionId: anchor.versionId ?? live.versions.at(-1)?.id ?? null,
            name: live.name,
            contentUrl: personalAssetContentUrl(live),
            tags: live.tags.slice(0, 4),
          };
        })
        .slice(0, DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard);
      const livePalette =
        board.palette && board.palette.length > 0
          ? board.palette
          : [
              ...new Set(
                hydratedAnchors.flatMap(
                  (a) =>
                    assetById
                      .get(a.assetId)
                      ?.versions.at(-1)
                      ?.imageMetadata?.colors.slice(0, 2)
                      .map((c) => c.hex) ?? [],
                ),
              ),
            ].slice(0, 4);
      return {
        ...board,
        scene: localizeHabitScene(board.scene, locale),
        anchorAssets: hydratedAnchors,
        ...(livePalette.length > 0 ? { palette: livePalette } : {}),
      };
    });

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

    const syncPool = botVisualAssets.length > 0 ? botVisualAssets : certifiedImages;
    const newImagesSinceSync = stored.lastSynthesizedAt
      ? syncPool.filter((img) => img.updatedAt > stored.lastSynthesizedAt!).length
      : syncPool.length;
    const newMessagesSinceSync = stored.lastSynthesizedAt
      ? recentMessages.filter((msg) => msg.createdAt > stored.lastSynthesizedAt!).length
      : recentMessages.length;

    const refreshSuggested =
      newImagesSinceSync >= DESIGNPOD_HABIT_LIMITS.minNewCertifiedImagesToSuggest ||
      newMessagesSinceSync >= DESIGNPOD_HABIT_LIMITS.minNewMessagesToSuggest;

    const previewThumbnails: string[] = [];
    for (const board of confirmedBoards) {
      for (const anchor of board.anchorAssets) {
        if (anchor.contentUrl && !previewThumbnails.includes(anchor.contentUrl))
          previewThumbnails.push(anchor.contentUrl);
        if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
      }
      if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
    }
    if (previewThumbnails.length < DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) {
      for (const img of [...syncPool, ...certifiedImages]) {
        const url = personalAssetContentUrl(img);
        if (url && !previewThumbnails.includes(url)) previewThumbnails.push(url);
        if (previewThumbnails.length >= DESIGNPOD_HABIT_LIMITS.maxPreviewThumbnails) break;
      }
    }

    return {
      botId,
      spaceId,
      revision: stored.revision,
      updatedAt: stored.updatedAt,
      autoSummarize: stored.autoSummarize,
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
          pickLoomText(
            locale,
            "工具类型必须为 skill 或 template",
            "Tool kind must be skill or template",
          ),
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

    if (input.action === "approve" || input.action === "replace") {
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
      const replaceTargetId = input.action === "replace" ? (rule.replacesRuleId ?? null) : null;
      const remainingForBudget = replaceTargetId
        ? state.styleRules.filter((r) => r.id !== replaceTargetId)
        : state.styleRules;
      this.checkRuleBudget(remainingForBudget, rule.type, nextText.length, rule.id, locale);
      const { replacesRuleId: _oldReplaceId, replacesText: _oldReplaceText, ...cleanRule } = rule;
      state.styleRules[idx] = {
        ...cleanRule,
        scene: nextScene,
        text: nextText,
        status: "confirmed",
        source: input.text !== undefined || input.scene !== undefined ? "manual" : rule.source,
        updatedAt: t,
      };
      if (replaceTargetId) {
        const oldIdx = state.styleRules.findIndex((r) => r.id === replaceTargetId);
        if (oldIdx >= 0 && state.styleRules[oldIdx]!.id !== rule.id) {
          state.styleRules.splice(oldIdx, 1);
        }
      }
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
    existingRules: Array<{ id: string; type: LoomHabitRuleType; scene: string; text: string }>;
  } {
    const state = this.readFile(spaceId, botId);
    return {
      existingScenes: state.visualBoards.map((b) => b.scene),
      existingRules: state.styleRules.map((r) => ({
        id: r.id,
        type: r.type,
        scene: r.scene,
        text: r.text,
      })),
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
    const strictScoped = this.botScopedVisualAssetsOf(botId, state, ctx, false);
    const botVisualScored =
      strictScoped.length > 0
        ? strictScoped
        : this.botScopedVisualAssetsOf(botId, state, ctx, true);
    const certifiedImages = botVisualScored.map((item) => item.asset);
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
        palette?: readonly string[];
        evidenceSummary?: string | null;
      }> = [];

      if (aiProposals?.visualBoards !== undefined) {
        for (const proposal of aiProposals.visualBoards) {
          const validImgs = proposal.anchorAssetIds
            .map((id) => byId.get(id))
            .filter((img): img is LoomPersonalAsset => Boolean(img))
            .slice(0, DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard);
          if (validImgs.length === 0) continue;
          const palette = [
            ...new Set(
              validImgs.flatMap(
                (img) =>
                  img.versions
                    .at(-1)
                    ?.imageMetadata?.colors.slice(0, 2)
                    .map((c) => c.hex) ?? [],
              ),
            ),
          ].slice(0, 4);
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
            ...(palette.length > 0 ? { palette } : {}),
            ...(proposal.evidenceSummary ? { evidenceSummary: proposal.evidenceSummary } : {}),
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
          ...(candidate.palette && candidate.palette.length > 0
            ? { palette: candidate.palette }
            : {}),
          ...(candidate.evidenceSummary ? { evidenceSummary: candidate.evidenceSummary } : {}),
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

    const hasUsageRuleSignals = Boolean(
      (aiProposals?.styleRules && aiProposals.styleRules.length > 0) ||
        ctx.canvasDesignSystems?.some((d) => d.count >= 2) ||
        ctx.inferredImageRatio,
    );

    if (includeRules && (sanitizedMessages.length > 0 || hasUsageRuleSignals)) {
      const msgById = new Map(sanitizedMessages.map((m) => [m.id, m]));
      const confirmedById = new Map(
        state.styleRules.filter((r) => r.status === "confirmed").map((r) => [r.id, r]),
      );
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
            sourceSummary: proposal.sourceSummary ?? null,
            replacesRuleId: proposal.replacesRuleId ?? null,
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
        // Deterministic fallback from strong repeated canvas design system bindings (0 token).
        const topDs = (ctx.canvasDesignSystems ?? []).find((d) => d.count >= 2);
        if (topDs) {
          ruleCandidates.push({
            type: "webpage",
            scene: pickLoomText(locale, "常用设计系统", "Design System"),
            text: pickLoomText(
              locale,
              `网页创作默认优先参考「${topDs.title}」设计系统的配色与表面工艺`,
              `Prefer referencing the "${topDs.title}" design system palette and surface craft for webpages`,
            ),
            sourceSummary: pickLoomText(
              locale,
              `画布绑定 ${topDs.count} 次`,
              `Bound on canvas ${topDs.count} times`,
            ),
          });
        }
      }

      for (const candidate of ruleCandidates) {
        if (!isLoomHabitRuleType(candidate.type)) continue;
        if (
          (perTypeCount.get(candidate.type) ?? 0) >=
          DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType + 2
        ) {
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

        const targetReplace =
          candidate.replacesRuleId &&
          confirmedById.get(candidate.replacesRuleId)?.type === candidate.type
            ? confirmedById.get(candidate.replacesRuleId)!
            : null;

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
            candidate.quote || candidate.messageId || candidate.sourceSummary
              ? {
                  messageId: candidate.messageId ?? null,
                  quote: candidate.quote ?? null,
                  at: candidate.at ?? t,
                  ...(candidate.sourceSummary ? { sourceSummary: candidate.sourceSummary } : {}),
                }
              : null,
          ...(targetReplace
            ? { replacesRuleId: targetReplace.id, replacesText: targetReplace.text }
            : {}),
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
          : pickLoomText(locale, "暂无新的候选习惯需要补充", "No new habit proposals to add")
        : null;

    return {
      overview: this.overview(spaceId, botId, ctx, locale),
      createdBoards,
      createdRules,
      skippedReason,
    };
  }
}

const RATIO_IN_RULE_RE = /\b(1:1|3:4|4:3|16:9|9:16|3:2|2:3|4:5|21:9)\b/;
const EXPORT_IN_RULE_RE = /\b(PPTX|PDF|PNG|HTML)\b/i;

function extractRatioFromConfirmedImageRules(
  rules: readonly LoomHabitStyleRule[] | undefined,
): string | null {
  if (!Array.isArray(rules)) return null;
  for (const rule of rules) {
    if (rule.status !== "confirmed" || rule.type !== "image") continue;
    const match = rule.text.match(RATIO_IN_RULE_RE);
    if (match?.[1]) return match[1];
  }
  return null;
}

function extractExportFromConfirmedRules(
  rules: readonly LoomHabitStyleRule[] | undefined,
): string | null {
  if (!Array.isArray(rules)) return null;
  for (const rule of rules) {
    if (rule.status !== "confirmed") continue;
    const match = rule.text.match(EXPORT_IN_RULE_RE);
    if (match?.[1]) return match[1].toUpperCase();
  }
  return null;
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
    // Explicit toolbox choices take priority over confirmed prose. Inferred
    // usage (observedDefaults) must never be promoted to a user preference.
    const defaults = parsed.toolbox?.defaults;
    const ratio = typeof defaults?.imageRatio === "string" ? defaults.imageRatio.trim() : "";
    const format = typeof defaults?.exportFormat === "string" ? defaults.exportFormat.trim() : "";
    return {
      imageRatio: ratio || extractRatioFromConfirmedImageRules(parsed.styleRules),
      exportFormat: format.toUpperCase() || extractExportFromConfirmedRules(parsed.styleRules),
    };
  } catch {
    return { imageRatio: null, exportFormat: null };
  }
}

/**
 * Pure, read-only structured taste profile for a bot.
 * Used as a soft reference boost for inspiration search, local asset recall, and generation defaults.
 */
export function readConfirmedLoomBotTasteProfile(
  dataDir: string | undefined,
  spaceId: string,
  botId: string,
): ConfirmedBotTasteProfile | null {
  if (!dataDir?.trim() || !spaceId.trim() || !botId.trim()) return null;
  const engineDataRoot = join(resolve(dataDir), "loom-engine");
  const filePath = habitsFilePathForBot(engineDataRoot, spaceId, botId);
  if (!existsSync(filePath)) return null;
  let parsed: Partial<StoredBotHabitsFile>;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<StoredBotHabitsFile>;
  } catch {
    return null;
  }

  const confirmedBoards = (Array.isArray(parsed.visualBoards) ? parsed.visualBoards : []).filter(
    (b) => b.status === "confirmed",
  );
  const confirmedRules = (Array.isArray(parsed.styleRules) ? parsed.styleRules : []).filter(
    (r) => r.status === "confirmed",
  );
  if (confirmedBoards.length === 0 && confirmedRules.length === 0) return null;

  const styleTerms = new Set<string>();
  const avoidTerms = new Set<string>();
  const wordSegmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
  const collectTasteTerms = (raw: string, target: Set<string>) => {
    for (const part of raw.split(/[\s，。、；：·/|,!！?？()（）【】「」]+/)) {
      const clean = part.replace(/^(不要|避免|别用|禁用|忌)/, "").trim();
      if (clean.length >= 2 && clean.length <= 16) target.add(clean);
      for (const seg of wordSegmenter.segment(clean)) {
        if (seg.isWordLike === false) continue;
        const word = seg.segment.trim();
        if (word.length >= 2 && word.length <= 12) target.add(word);
      }
    }
  };
  for (const board of confirmedBoards) {
    collectTasteTerms(`${board.scene} ${board.summary}`, styleTerms);
    for (const anchor of board.anchorAssets) {
      for (const tag of anchor.tags ?? []) {
        const clean = tag.trim();
        if (clean.length >= 2) styleTerms.add(clean);
      }
    }
    if (board.avoid) {
      collectTasteTerms(board.avoid, avoidTerms);
    }
  }

  const rulesByType: Record<LoomHabitRuleType, LoomHabitStyleRule[]> = {
    image: [],
    slides: [],
    webpage: [],
    text: [],
  };
  const preferredDesignSystemNames: string[] = [];
  for (const rule of confirmedRules) {
    if (!isLoomHabitRuleType(rule.type)) continue;
    rulesByType[rule.type].push(rule);
    if (rule.type === "webpage") {
      const quoted = rule.text.match(/[「《"']([^」》"']{2,32})[」》"']/);
      if (quoted?.[1] && !preferredDesignSystemNames.includes(quoted[1])) {
        preferredDesignSystemNames.push(quoted[1]);
      }
    }
  }

  const defaults = readConfirmedLoomBotHabitDefaults(dataDir, spaceId, botId);
  return {
    overallBoards: confirmedBoards,
    overallStyleTerms: [...styleTerms].slice(0, 24),
    avoidTerms: [...avoidTerms].slice(0, 12),
    rulesByType,
    preferredImageRatio: defaults.imageRatio,
    preferredDesignSystemNames,
  };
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

  if (
    !confirmedBoards.length &&
    !confirmedRules.length &&
    !pinnedSkills.length &&
    !frequentSkills.length &&
    !pinnedTemplates.length
  ) {
    return "";
  }

  const lines: string[] = [
    "## 当前助手创作习惯（已确认）",
    "优先级：用户本次明确要求 ＞ 品牌设计规范 ＞ 助手指令 ＞ 本创作习惯 ＞ 零散记忆。以下偏好仅作为默认倾向与找参考图方向，绝不死板套用，请始终结合本次具体题材灵活发挥。",
  ];

  if (pinnedSkills.length || frequentSkills.length || pinnedTemplates.length) {
    lines.push("", "### 常用技能与模板");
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
  }

  if (confirmedBoards.length) {
    lines.push(
      "",
      "### 整体偏好（找参考图、检索灵感与视觉定调时优先参考的方向，但不作为唯一死限制；若场景匹配且用户未指定其他参考图，可在 loom_media(action='generate') 的 reference_images 中灵活参考对应的 personal-asset:<id>）",
    );
    for (const board of confirmedBoards) {
      const avoid = board.avoid ? `；尽量避开：${board.avoid}` : "";
      lines.push(`- 【${board.scene}】${board.summary}${avoid}`);
      if (board.anchorAssets.length) {
        lines.push(
          `  - 参考图：${board.anchorAssets.map((a) => `${a.name} (personal-asset:${a.assetId})`).join("、")}`,
        );
      }
    }
  }

  if (confirmedRules.length) {
    lines.push("", "### 产物偏好（生成对应品类时的默认倾向参考，按题材灵活调整）");
    const labels: Record<LoomHabitRuleType, string> = {
      image: "图片",
      slides: "幻灯片",
      webpage: "网页",
      text: "文案",
    };
    for (const type of DESIGNPOD_HABIT_TYPES) {
      const typed = confirmedRules.filter((r) => r.type === type);
      if (!typed.length) continue;
      lines.push(`- ${labels[type]}：`);
      for (const rule of typed.slice(0, DESIGNPOD_HABIT_LIMITS.maxStyleRulesPerType)) {
        const scenePrefix = rule.scene ? `【${rule.scene}】` : "";
        lines.push(`  - ${scenePrefix}${rule.text}`);
      }
    }
  }

  return lines.join("\n");
}
