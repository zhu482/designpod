import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { extractJsonObject, runPosterLlm } from "./poster-llm.js";
import {
  loadPosterCaseLibrary,
  type PosterCase,
  type PosterCaseDevice,
  POSTER_SKILL_FILES,
  readPosterSkillText,
} from "./poster-skill-assets.js";

/** Poster languages A–F, see `skills/dp-poster-design/references/poster-craft-core.md`. */
export type PosterLanguage = "A" | "B" | "C" | "D" | "E" | "F";

export type PosterTrack = "adapt_reference" | "original_concept";
export type PosterTrackHint = "auto" | "commercial" | "concept";

export interface PosterReferenceEssence {
  readonly cameraAndScale: string;
  readonly mediumAndTexture: string;
  readonly colorDiscipline: string;
  readonly typeSystem: string;
  readonly tensionHook: string;
}

export const POSTER_LANGUAGE_LABEL: Readonly<Record<PosterLanguage, string>> = {
  A: "巨字裁切",
  B: "拼贴",
  C: "瑞士网格",
  D: "摄影封面",
  E: "插画图形",
  F: "版画媒介",
};

export interface PosterConceptCard {
  readonly track: PosterTrack;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
  /** For adapt_reference: concrete replacement staying inside the reference's visual world. */
  readonly subjectTranslation: string;
  /** For adapt_reference: exact mapping of copy onto the reference's zones and scale restraint. */
  readonly copyPlacement: string;
  readonly brief: { readonly insight: string; readonly tension: string; readonly message: string };
  /** 8–12 divergent one-liners for original_concept; empty array for adapt_reference. */
  readonly ideas: readonly string[];
  readonly idea: string;
  readonly device: PosterCaseDevice | "none";
  readonly rejectedWhy: string;
  readonly scene: string;
  readonly objects: readonly string[];
  readonly titleInterlock: string;
  readonly headline: string;
  readonly subhead: string;
  readonly microText: readonly string[];
  readonly language: PosterLanguage;
  readonly palette: string;
  readonly material: string;
  readonly refQuery: readonly string[];
  /** 1-based index of the single chosen candidate reference poster, or 0 for original_concept. */
  readonly selectedRefIndex: number;
  readonly selectedRefReason: string;
  readonly graphicDevices: readonly string[];
}

const KNOWN_DEVICES: ReadonlySet<string> = new Set([
  "replacement",
  "figure_ground",
  "visual_pun",
  "scale_distortion",
  "literalization",
  "partial_reveal",
  "extreme_situation",
  "consequence",
  "juxtaposition",
  "subtraction",
  "medium_interaction",
  "material_swap",
  "none",
]);

const LANGUAGE_RE = /[A-F]/;

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function strList(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => str(v, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

/** Strips wrapping quote marks the model likes to add around on-poster copy. */
function cleanCopy(value: unknown, max: number): string {
  return str(value, max * 3)
    .replace(/^[“”"「」『』'‘’]+|[“”"「」『』'‘’]+$/g, "")
    .trim()
    .slice(0, max);
}

function parseReferenceEssence(raw: unknown): PosterReferenceEssence | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const essence: PosterReferenceEssence = {
    cameraAndScale: str(o.cameraAndScale, 140),
    mediumAndTexture: str(o.mediumAndTexture, 140),
    colorDiscipline: str(o.colorDiscipline, 140),
    typeSystem: str(o.typeSystem, 140),
    tensionHook: str(o.tensionHook, 140),
  };
  if (
    !essence.cameraAndScale &&
    !essence.mediumAndTexture &&
    !essence.colorDiscipline &&
    !essence.typeSystem &&
    !essence.tensionHook
  ) {
    return undefined;
  }
  return essence;
}

/**
 * Validates the ideation / routing JSON. Returns `null` when essential drawable fields are
 * missing so the caller can fall back cleanly.
 */
export function parsePosterConceptCard(raw: string): PosterConceptCard | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const headline = cleanCopy(obj.headline, 16);
  if (!headline) return null;

  const rawRefIndex = obj.selectedRefIndex;
  const parsedRefIndex =
    typeof rawRefIndex === "number" && Number.isFinite(rawRefIndex) && rawRefIndex >= 0
      ? Math.floor(rawRefIndex)
      : 0;

  const track: PosterTrack =
    obj.track === "adapt_reference" && parsedRefIndex >= 1
      ? "adapt_reference"
      : "original_concept";
  const selectedRefIndex = track === "adapt_reference" ? parsedRefIndex : 0;

  const subjectTranslation = str(obj.subjectTranslation, 400);
  const copyPlacement = str(obj.copyPlacement, 300);

  const chosen = obj.chosen;
  const rawIdea =
    typeof chosen === "string"
      ? str(chosen, 160)
      : chosen && typeof chosen === "object"
        ? str((chosen as Record<string, unknown>).idea, 160)
        : str(obj.idea, 160);
  const rawScene = str(obj.scene, 700);

  if (track === "adapt_reference") {
    if (!subjectTranslation && !rawScene) return null;
  } else {
    if (!rawIdea || !rawScene) return null;
  }

  const idea = rawIdea || subjectTranslation.slice(0, 160);
  const scene = rawScene || subjectTranslation;
  const referenceEssence =
    track === "adapt_reference" ? parseReferenceEssence(obj.referenceEssence) : undefined;

  const briefObj =
    obj.brief && typeof obj.brief === "object" ? (obj.brief as Record<string, unknown>) : {};
  const deviceRaw = str(obj.device, 40);
  const langRaw = str(obj.language, 4).toUpperCase().match(LANGUAGE_RE)?.[0] ?? "A";

  return {
    track,
    ...(referenceEssence ? { referenceEssence } : {}),
    subjectTranslation: track === "adapt_reference" ? subjectTranslation : "",
    copyPlacement: track === "adapt_reference" ? copyPlacement : "",
    brief: {
      insight: str(briefObj.insight, 200),
      tension: str(briefObj.tension, 160),
      message: str(briefObj.message, 80),
    },
    ideas: track === "adapt_reference" ? [] : strList(obj.ideas, 12, 60),
    idea,
    device: (KNOWN_DEVICES.has(deviceRaw) ? deviceRaw : "none") as PosterCaseDevice | "none",
    rejectedWhy: str(obj.rejectedWhy, 200),
    scene,
    objects: strList(obj.objects, 5, 40),
    titleInterlock: str(obj.titleInterlock, 240),
    headline,
    subhead: cleanCopy(obj.subhead, 28),
    microText: strList(obj.microText, 5, 36).map((t) => cleanCopy(t, 36)).filter(Boolean),
    language: langRaw as PosterLanguage,
    palette: str(obj.palette, 120),
    material: str(obj.material, 160),
    refQuery: strList(obj.refQuery, 3, 12),
    selectedRefIndex,
    selectedRefReason: str(obj.selectedRefReason, 160),
    graphicDevices: strList(obj.graphicDevices, 5, 24),
  };
}

// ---------------------------------------------------------------------------------------------
// Case priming
// ---------------------------------------------------------------------------------------------

export interface PrimingCaseOptions {
  readonly limit?: number | undefined;
  /** Injectable for deterministic tests. */
  readonly rng?: (() => number) | undefined;
}

/** Cheap Chinese relevance: whole-theme hit weighs 3, shared bigram weighs 1. */
function themeRelevance(promptText: string, kase: PosterCase): number {
  let score = 0;
  for (const theme of kase.themes) {
    if (theme.length >= 2 && promptText.includes(theme)) {
      score += 3;
      continue;
    }
    for (let i = 0; i + 2 <= theme.length; i += 1) {
      if (promptText.includes(theme.slice(i, i + 2))) {
        score += 1;
        break;
      }
    }
  }
  return score;
}

/**
 * Builds a "device menu": the best tier-A case of each distinct visual device, preferring the ones
 * most related to the brief.
 */
export function selectPosterPrimingCases(
  cases: readonly PosterCase[],
  promptText: string,
  options: PrimingCaseOptions = {},
): PosterCase[] {
  const limit = options.limit ?? 6;
  const rng = options.rng ?? Math.random;
  const pool = cases.filter((c) => c.tier === "A" && c.device !== "none");
  const source = pool.length >= limit ? pool : cases.filter((c) => c.tier !== "C" && c.device !== "none");

  const bestByDevice = new Map<string, { readonly kase: PosterCase; readonly score: number }>();
  for (const kase of source) {
    const score =
      themeRelevance(promptText, kase) * 10 + kase.quality + kase.posterTransfer + rng() * 3;
    const prev = bestByDevice.get(kase.device);
    if (!prev || score > prev.score) bestByDevice.set(kase.device, { kase, score });
  }
  return [...bestByDevice.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.kase);
}

export function formatPrimingCases(cases: readonly PosterCase[]): string {
  return cases.map((c) => `- [${c.device}] ${c.stealVisual}`).join("\n");
}

// ---------------------------------------------------------------------------------------------
// Prompting
// ---------------------------------------------------------------------------------------------

/** Used only when the skill folder is not shipped next to the code. */
const FALLBACK_PROTOCOL = [
  "仅在走 original_concept 时执行：先写 Brief（洞察 / 张力 / 唯一信息），再发散 8–10 个想法（前 3 个是热身陈词，不许选），",
  "用「把品牌换成竞品想法仍成立则淘汰」过滤，选 1 个，落成画面里真实出现的物体清单，",
  "并说明标题如何与画面咬合（穿插 / 遮挡 / 被切开 / 成为物体的一部分）。",
].join("");

const IDEATION_SYSTEM_BASE = [
  "You are the Executive Creative Director of a world-class poster studio. You have NO tools.",
  "A poster has ONE visual boss: either a high-craft reference poster OR a sharp original concept — NEVER both fighting each other.",
  "Your job happens in ONE strict JSON response:",
  "",
  "STEP 1 — TRACK DECISION (your first job):",
  "- Read the user's true intent AND inspect all attached candidate reference posters (图1..图N) if any.",
  '- Choose track="adapt_reference" when: the user wants a commercial / product / promo / event / editorial poster (or supplied a reference), AND at least one candidate poster has genuine high-craft graphic design that fits the brief (and trackHint is not "concept").',
  '- Choose track="original_concept" when: the user wants emotional storytelling, conceptual metaphor, cultural/festival art, or a memorable creative twist (e.g. "让人看完鼻子一酸", "要有记忆点", "岩彩/水墨/版画"), OR trackHint="concept", OR NONE of the attached candidates are high-craft/fitting.',
  "",
  'IF track="adapt_reference" (DO NOT INVENT COMPETING GAGS):',
  "- Pick ONLY the single best candidate (selectedRefIndex = 1..N).",
  "- Deconstruct its 5 visual essences in `referenceEssence` (`cameraAndScale`, `mediumAndTexture`, `colorDiscipline`, `typeSystem`, `tensionHook`) with brutal precision: note negative-space ratio, exact camera angle (overhead / macro / grid crop), flat ink vs photography, absence of metallic gradients/3D bevels, and micro-typography zones (edge vertical text, tables, Swiss lists).",
  "- Write `subjectTranslation`: translate the user's product/event into the EXACT same visual medium, camera angle, scale ratio, and lighting world as that reference. If the reference has one surreal hook (e.g. cup pouring into slope), make one clean equivalent swap; if it relies on minimal photography, monochrome grid, or extreme negative space (e.g. small bottle on crimson plinth, overhead flat color-block court), OBEY that restraint 100% — NEVER add competing props (no vinyl records, night skylines, paper-cut vines, glowing gold bevel letters, or tacky promo badges).",
  "- Write `copyPlacement`: map EVERY user-given commercial fact (prices, discounts, dates, venues, selling points — never drop them, never duplicate headline in subhead) onto the reference's EXACT typography zones and scale restraint (e.g. tiny bottom title + edge vertical micro-text if restrained; grid-aligned type + two-column table if grid-based).",
  "- Leave `ideas` as `[]`.",
  "",
  'IF track="original_concept":',
  "- Set selectedRefIndex = 0 (ignore external candidates completely).",
  "- Run full divergent ideation using <ideation-protocol> and <case-menu> below to create ONE drawable, concrete visual metaphor + `scene` + `titleInterlock` + `language` A–F + `palette` + `material`.",
  "",
  "UNIVERSAL HARD RULES:",
  "1. Output ONLY one JSON object. No markdown fences, no commentary.",
  "2. Write Chinese fields in simplified Chinese.",
  "3. Preserve EVERY concrete commercial fact the user gave (prices, discounts, dates, venues, selling points) — never drop them, never invent fake facts they did not give. Headline 2–6 Chinese chars (or 1–3 English words), optional subhead (<=14 chars, distinct from headline), up to 5 microText items.",
  "4. NEVER copy reference people, faces, logos, brands, or text.",
  "5. Avoid glyphs image models often corrupt in headlines when an equivalent exists (e.g. prefer words without 白, 圆, 鬱 when optional).",
].join("\n");

export function buildPosterIdeationInstructions(): string {
  const protocol = readPosterSkillText(POSTER_SKILL_FILES.ideation) ?? FALLBACK_PROTOCOL;
  const craft = readPosterSkillText(POSTER_SKILL_FILES.craftCore);
  return [
    IDEATION_SYSTEM_BASE,
    "",
    "<ideation-protocol note=\"Apply ONLY when track=original_concept\">",
    protocol.slice(0, 3800),
    "</ideation-protocol>",
    ...(craft
      ? [
          "",
          '<poster-craft-core note="Apply ONLY when track=original_concept; NEVER override adapt_reference scale/restraint">',
          craft.slice(0, 3200),
          "</poster-craft-core>",
        ]
      : []),
  ].join("\n");
}

export interface IdeationPromptInput {
  readonly userPrompt: string;
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly brandPaletteHint?: string | undefined;
  readonly userAssetCount: number;
  readonly cases: readonly PosterCase[];
  readonly candidateImages?: readonly AgentInputImage[] | undefined;
  readonly trackHint?: PosterTrackHint | undefined;
}

const JSON_SCHEMA_HINT = `{
  "track": "adapt_reference | original_concept",
  "selectedRefIndex": 1,
  "selectedRefReason": "一句话：为什么选这张（或为什么全退回走原创概念）",
  "referenceEssence": {
    "cameraAndScale": "（仅 adapt_reference）机位视角 + 主体/留白占比（如俯拍、小瓶占15%、留白70%）",
    "mediumAndTexture": "（仅 adapt_reference）视觉媒介与印刷/摄影质感，新主体必须同媒介",
    "colorDiscipline": "（仅 adapt_reference）色数、纯平或影调规律、禁用的廉价效果",
    "typeSystem": "（仅 adapt_reference）字号克制度、字体气质、网格/沿边竖排/底部栏位置",
    "tensionHook": "（仅 adapt_reference）原图核心视觉张力点"
  },
  "subjectTranslation": "（仅 adapt_reference）严格留在参考图同媒介、同机位、同比例世界观下的主体与场景替换",
  "copyPlacement": "（仅 adapt_reference）把所有文案按参考图原有的字阶克制度与文字区精准落位",
  "headline": "2–6 字主标题",
  "subhead": "可为空，≤14字，不与headline完全重复",
  "microText": ["最多 5 条（价格/买赠/日期/地点/卖点/短英文），可为空数组"],
  "graphicDevices": ["0–5 个与选定路线一致的平面细节"],
  "brief": {"insight": "（仅 original_concept）", "tension": "", "message": ""},
  "ideas": ["（仅 original_concept）8–10 条，前3条热身；adapt_reference 留空数组 []"],
  "chosen": "（仅 original_concept）一句话立意",
  "device": "replacement|figure_ground|visual_pun|scale_distortion|literalization|partial_reveal|extreme_situation|consequence|juxtaposition|subtraction|medium_interaction|material_swap|none",
  "rejectedWhy": "（仅 original_concept）淘汰原因",
  "scene": "（仅 original_concept）具体可画画面 100–180 字",
  "objects": ["（仅 original_concept）≤5 个物体"],
  "titleInterlock": "（仅 original_concept）标题如何与画面咬合",
  "language": "A|B|C|D|E|F",
  "palette": "2–3 色",
  "material": "材质与光线一句话",
  "refQuery": ["2–3 个版面关键词"]
}`;

export function buildPosterIdeationUserPrompt(input: IdeationPromptInput): string {
  const candidateCount = input.candidateImages?.length ?? 0;
  const trackHintLine =
    input.trackHint === "concept"
      ? "路线倾向提示：用户要求走「原创概念路线」（track=original_concept，selectedRefIndex=0）。"
      : input.trackHint === "commercial"
        ? "路线倾向提示：优先走「参考图精髓转译」（track=adapt_reference），除非候选参考全部劣质或不搭。"
        : "";
  return [
    `用户需求：${input.userPrompt.trim()}`,
    `画幅：${input.aspectRatio}（已定）`,
    input.pureNoText
      ? "模式：纯图底版——最终画面不含任何文字，但仍需给出标题/文案，用来规划留白位置。"
      : "模式：图字一体直出——文字将直接渲染进画面。",
    trackHintLine,
    input.brandPaletteHint ? `品牌配色硬约束：${input.brandPaletteHint.trim()}` : "",
    input.userAssetCount > 0
      ? `用户提供了 ${input.userAssetCount} 张真实产品/品牌资产图，会同时交给生图模型；主体替换或画面设计必须让这个真实主体自然融入。`
      : "",
    candidateCount > 0
      ? `附带 ${candidateCount} 张候选参考海报（图1～图${candidateCount}）：请先决定走「adapt_reference」还是「original_concept」。选 adapt_reference 就只挑最好且最搭的那 1 张（selectedRefIndex=1..${candidateCount}），拆出 referenceEssence 五项精髓并写 subjectTranslation + copyPlacement，绝不另编违和脑洞；若用户需求明显重情绪/脑洞，或候选全不够格，选 original_concept（selectedRefIndex=0）并忽略全部候选图。`
      : "未附带候选参考海报：请走 original_concept（selectedRefIndex=0）。",
    input.cases.length > 0
      ? `<case-menu note="仅在 track=original_concept 时借用机制">\n${formatPrimingCases(input.cases)}\n</case-menu>`
      : "",
    `严格按此 JSON 结构输出：\n${JSON_SCHEMA_HINT}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface RunPosterIdeationInput extends IdeationPromptInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Ideation budget: protocol output is ~900 tokens; stays well inside one fast LLM call. */
export const POSTER_IDEATION_TIMEOUT_MS = 45_000;

export async function runPosterIdeation(
  input: RunPosterIdeationInput,
): Promise<PosterConceptCard | null> {
  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "poster-ideation",
    instructions: buildPosterIdeationInstructions(),
    prompt: buildPosterIdeationUserPrompt(input),
    images: input.candidateImages,
    timeoutMs: input.timeoutMs ?? POSTER_IDEATION_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  return raw ? parsePosterConceptCard(raw) : null;
}

export function primingCasesForPrompt(promptText: string, options?: PrimingCaseOptions): PosterCase[] {
  return selectPosterPrimingCases(loadPosterCaseLibrary(), promptText, options);
}
