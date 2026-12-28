import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { VisualSubjectMode } from "@designpod/canvas-contracts/inspiration";
import type { ReferenceSearchLaneSpec } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import { inferNeedsHuman } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { extractJsonObject, runPosterLlm } from "./poster-llm.js";
import type {
  PosterReference,
  VisualAestheticCategory,
  VisualAestheticDomain,
  VisualDensity,
  VisualHue,
  VisualMedium,
  VisualSkeleton,
} from "./poster-references.js";
import { normalizeVisualCategory } from "./poster-references.js";

/**
 * Clean 3-Block Creative Visual Director:
 * - Block 1 (`runCreativeSpark`): Pure-text commercial & visual logic reasoning — defines goal &
 *   aligned tone, derives concrete `visualProof` from selling points, tears up clichés, and
 *   proposes 3 distinct creative directions with pure aesthetic feeling queries (no engineering jargon).
 * - Block 2 (`runReferenceJudge`): Fast multimodal scored evaluator viewing ONE numbered 2×3
 *   contact sheet — outputs concise pros/cons/howToUse + 0..100 score sorted high-to-low so
 *   single-image runs pick the top passing winner (`score >= 65`, or `0` to fall back to original)
 *   and future multi-image runs reuse the full ranked list without re-judging.
 * - Block 3 (`runHiResReferenceAdaptation` / `runOriginalConceptAuthoring`): Views the single
 *   hydrated 1024px winner image to emit a minimal, zero-patch edit spec (`toneAdjust`, `changes`,
 *   `textSlots`, `qaBanWords`) — letting the image model inherit pixel-accurate global color grade,
 *   paper/film texture, typography craft, and text-image integration straight from the reference.
 */

export type PosterTrack = "adapt_reference" | "original_concept";
export type PosterTrackHint = "auto" | "commercial" | "concept";

export interface CreativeDirection {
  readonly idea: string;
  readonly feelingQuery: string;
  readonly toneHint?: "light" | "dark" | undefined;
}

export interface CreativeSparkResult {
  /** Who this visual serves and what reaction/conversion goal it needs to achieve. */
  readonly goal?: string | undefined;
  /** Emotional temperature & brand distance aligned with `goal` (never needlessly cold/luxury). */
  readonly toneAlignment?: string | undefined;
  /** Concrete physical subjects that MUST appear visibly and recognizably in the final image. */
  readonly subjects: readonly string[];
  /** Concrete visual cues & sensory details logically derived from the brief's selling points. */
  readonly visualProof?: readonly string[] | undefined;
  /** The cliché AI template explicitly named and avoided. */
  readonly clicheToAvoid?: string | undefined;
  /** Up to 3 distinct creative directions derived from `visualProof`. */
  readonly directions?: readonly CreativeDirection[] | undefined;
  /** Summary creative idea (derived from top direction / goal) for telemetry & fallbacks. */
  readonly creativeIdea: string;
  /** Primary pure-aesthetic search query (derived from top direction) for single-lane fallback. */
  readonly aestheticQuery: string;
  /** Target aesthetic transfer domain (4 canonical domains). */
  readonly domain: VisualAestheticDomain;
  readonly category?: VisualAestheticCategory | undefined;
  readonly density?: VisualDensity | undefined;
  readonly medium?: VisualMedium | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly hue?: VisualHue | undefined;
  readonly skeleton?: VisualSkeleton | undefined;
  readonly negQuery?: string | undefined;
  /** Concrete replaceable single-object nouns to exclude from reference search (anti-copy). */
  readonly excludeWords: readonly string[];
  /** Whether this visual naturally carries on-image typography. */
  readonly wantsText: boolean;
  /** Parallel multi-lane search specs built silently from `directions` in code. */
  readonly referenceLanes?: readonly ReferenceSearchLaneSpec[] | undefined;
  readonly aspectHint?: string | undefined;
}

export const REFERENCE_JUDGE_PASS_SCORE = 65;

export interface ScoredReferenceItem {
  readonly index: number;
  readonly score: number;
  readonly pros: string;
  readonly cons: string;
  readonly howToUse: string;
}

export interface ReferenceJudgeResult {
  /** All evaluated candidates sorted descending by score (ready for multi-image reuse). */
  readonly ranked: readonly ScoredReferenceItem[];
  readonly summary: string;
  /** Top-ranked index when `selectedScore >= REFERENCE_JUDGE_PASS_SCORE`, else 0 (abandon). */
  readonly selectedIndex: number;
  readonly selectedScore: number;
  readonly reason: string;
  readonly howToUse: string;
}

export interface TextSlotReplacement {
  /** Minimal spatial pointer to the text slot on the reference image (no second-hand style invention). */
  readonly slot: string;
  /** Exact simplified Chinese / numeric text to place verbatim into that slot. */
  readonly text: string;
}

export interface PosterReferenceEssence {
  /** Optional restrained tone adjustment ONLY when Block 2 flagged a real tonal defect. */
  readonly borrowFromRef: string;
  /** Deprecated legacy field retained empty for QA contract stability. */
  readonly banFromRef: string;
  /** Concrete original objects/brands kept strictly for post-gen P0 QA leakage checks (NEVER sent to image prompt). */
  readonly forbiddenFromRef: readonly string[];
}

export interface PosterConceptCard {
  readonly track: PosterTrack;
  /** Concrete subjects passed straight to the image generator so real objects are never lost. */
  readonly subjects: readonly string[];
  /** Concrete sensory proof details logically derived in Block 1. */
  readonly visualProof?: readonly string[] | undefined;
  /** Goal-aligned tone carried into the final image prompt. */
  readonly toneAlignment?: string | undefined;
  readonly idea: string;
  readonly selectedRefIndex: number;
  readonly selectedRefReason: string;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
  /** Optional restrained global tone correction (empty string = lock 100% to reference pixels). */
  readonly toneAdjust?: string | undefined;
  /** Minimal entity-replacement instructions executed inside the reference's big composition & lighting. */
  readonly visualChanges?: readonly string[] | undefined;
  /** 1-to-1 spatial text-slot replacements preserving the reference's native typography & mask craft. */
  readonly textSlots?: readonly TextSlotReplacement[] | undefined;
  readonly subjectScene: string;
  readonly materialAndLight: string;
  readonly copyPlacement: string;
  readonly headline: string;
  readonly subhead: string;
  readonly microText: readonly string[];
  readonly palette: string;
  readonly wantsText: boolean;
  readonly device: string;
}

const VALID_DOMAINS: ReadonlySet<VisualAestheticDomain> = new Set([
  "editorial_poster",
  "object_space",
  "portrait_char",
  "illus_graphic",
]);

const VALID_DENSITIES: ReadonlySet<VisualDensity> = new Set(["minimal", "moderate", "rich"]);

const VALID_MEDIUMS: ReadonlySet<VisualMedium> = new Set([
  "摄影",
  "3D渲染",
  "平面排版",
  "插画绘画",
  "综合媒介",
  "超现实数字",
]);

const VALID_HUES: ReadonlySet<VisualHue> = new Set([
  "neutral",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
]);

const VALID_SKELETONS: ReadonlySet<VisualSkeleton> = new Set([
  "symmetrical",
  "centered",
  "asymmetrical",
  "grid",
  "framed",
  "fullbleed",
  "collage",
]);

const VALID_ASPECTS: ReadonlySet<string> = new Set([
  "3:4",
  "9:16",
  "16:9",
  "1:1",
  "4:3",
  "3:2",
  "2:3",
  "21:9",
]);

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

function cleanCopy(value: unknown, max: number): string {
  return str(value, max * 3)
    .replace(/^[“”"「」『』'‘’]+|[“”"「」『』'‘’]+$/g, "")
    .trim()
    .slice(0, max);
}

function parseTone(value: unknown): "light" | "dark" | undefined {
  const raw = str(value, 12).toLowerCase();
  return raw === "light" || raw === "dark" ? raw : undefined;
}

// ---------------------------------------------------------------------------------------------
// Block 1: Commercial & Visual Logic Reasoning -> 3 Distinct Creative Directions (~2s, pure text)
// ---------------------------------------------------------------------------------------------

const CREATIVE_SPARK_SYSTEM = [
  "你是顶级商业创意总监。拿到用户需求后，你不要急着拼凑花哨脑洞，也不要默认套用高冷大牌套路，而是先做清晰的商业与视觉逻辑推理，再想出 3 个真正服务于目标、彼此感觉不同的创意方向，用来去我们的美学库里找对味的好参考图。",
  "",
  "按这 5 步认真推理：",
  "",
  "1. 想清目的与格调（goal & tone）：",
  "   - 先明确这张图面向谁、最终要达成什么目的（卖货转化、邀人参与、传递功能还是建立品牌认知）。",
  "   - 定准格调：格调必须与上述目标同频、不割裂。好设计不等于一律高冷奢华——除非需求本身定位高端或用户明确要求，否则不要把亲民、促销或热闹的目标强行拔高成冷峻大牌风，也不要把克制高端的目标做散做俗。",
  "",
  "2. 卖点视觉推理（visualProof）：",
  "   - 把用户的核心卖点，逐个推演成看得见的「相关元素与感官细节」。",
  "   - 例如：要让人觉得“清凉”，靠哪些真实细节体现（冷凝水珠、阳光穿透冰块的透亮折射、刚挤出的果香微雾、爽利冷暖对比）？要让人觉得“好喝”，靠哪些细节体现（清澈茶汤色泽、饱满多汁的鲜果肌理、欲滴的汁水或畅饮动作）？",
  "   - 顺手列出画面里绝不能丢的核心主角（subjects，1–3 个具体物体）。",
  "",
  "3. 撕掉最俗的平庸模板（clicheToAvoid）：",
  "   - 一句话点破这道题最土、最千篇一律的普通 AI 套路长什么样，下面 3 个方向避开这种平庸摆拍。",
  "",
  "4. 顺着上面的视觉推理，自由想出 3 个有巧思的创意方向（directions）：",
  "   - 三个方向不限制固定风格，但切入点、情绪节奏或表达方式要明显拉开差距，并且每一个都必须经得起逻辑检验——围绕真实卖点和相关元素展开，不随意硬拼无关怪东西。",
  "   - 至少留 1 个方向的情绪明暗贴合用户原本氛围、能自然展示商品主角与核心卖点。",
  "   - 每个方向只写两句话：",
  "     • idea：一句话讲清这个方向的创意巧思，以及它如何用相关元素把卖点打透；",
  "     • feelingQuery（25–45 字）：用自然流畅的审美语言，描述这个方向想要的画面感觉、情绪温度与视觉气质（贴合第 1 步定好的格调；不要写具体构图参数和底色，不要把具体商品名写进去，也不要堆“高级感、好看”这类空话）。",
  "     • toneHint：该方向整体明暗倾向（light / dark / all）。",
  "",
  "5. 反抄图词与基础分类（excludeWords / domain / category / wantsText）：",
  '   - excludeWords：只列用户原商品的物体名词（如 ["乌龙", "青柠"]），用于跨行业找参考，不要写节日名或氛围词。',
  "   - domain（4 选 1）：editorial_poster（海报/KV/封面/促销/活动）| object_space（纯静物/包装/空间）| portrait_char（人像大片/潮玩IP）| illus_graphic（插画/3D图标/Logo/纹理）。",
  "   - wantsText：海报/封面/促销/活动为 true；纯静物产品图/潮玩手办/3D图标/纯插画/无字底图为 false。",
  "",
  "只输出唯一合法 JSON，简体中文，不要 markdown 代码块或额外解释。",
].join("\n");

const CREATIVE_SPARK_SCHEMA = `{
  "goal": "一句话：这张图面向谁、要让观众产生什么感觉或动作",
  "tone": "一句话：与上述目标同频的格调温度与距离感",
  "subjects": ["画面里必须清晰出现的1-3个具体主角"],
  "visualProof": ["卖点1如何通过看得见的相关元素与感官细节体现", "卖点2的视觉体现"],
  "clicheToAvoid": "一句话：这道题最俗、最千篇一律的常规AI套路",
  "excludeWords": ["原商品具体物体名词，0-4个，禁写节日名或氛围词"],
  "domain": "editorial_poster | object_space | portrait_char | illus_graphic",
  "category": "commercial_poster | cultural_poster | media_cover | typography_art | product_still | packaging | scene_space | portrait_fashion | character_ip | illustration_art | brand_vi_logo | elements_bg | any",
  "wantsText": true,
  "aspectHint": "3:4 | 2:3 | 9:16 | 16:9 | 1:1 | 4:3",
  "directions": [
    { "idea": "方向1创意巧思（围绕真实卖点与相关元素）", "feelingQuery": "25-45字画面感觉与情绪气质描述（不含商品名）", "toneHint": "light | dark | all" },
    { "idea": "方向2创意巧思（与方向1切入点不同）", "feelingQuery": "25-45字画面感觉与情绪气质描述（不含商品名）", "toneHint": "light | dark | all" },
    { "idea": "方向3创意巧思（与前两个感觉拉开差距）", "feelingQuery": "25-45字画面感觉与情绪气质描述（不含商品名）", "toneHint": "light | dark | all" }
  ]
}`;

function parseDirections(raw: unknown): CreativeDirection[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: CreativeDirection[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const idea = str(rec.idea, 200);
    const feelingQuery = str(rec.feelingQuery ?? rec.query, 180);
    if (!feelingQuery && !idea) continue;
    const toneHint = parseTone(rec.toneHint ?? rec.tone);
    out.push({
      idea: idea || feelingQuery,
      feelingQuery: feelingQuery || idea,
      ...(toneHint ? { toneHint } : {}),
    });
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : undefined;
}

export function buildLanesFromDirections(
  directions: readonly CreativeDirection[] | undefined,
  domain: VisualAestheticDomain,
  userPrompt: string,
): ReferenceSearchLaneSpec[] | undefined {
  if (!directions || directions.length < 2 || domain !== "editorial_poster") return undefined;
  const subjectMode: VisualSubjectMode = inferNeedsHuman(userPrompt) ? "human" : "no_human";
  return directions.slice(0, 3).map((d) => ({
    query: d.feelingQuery,
    idea: d.idea,
    subjectMode,
    ...(d.toneHint ? { tone: d.toneHint } : {}),
  }));
}

export function parseCreativeSpark(raw: string, userPrompt = ""): CreativeSparkResult | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const directions = parseDirections(obj.directions);
  const goal = str(obj.goal, 200) || undefined;
  const toneAlignment =
    str(
      obj.toneAlignment ??
        (typeof obj.tone === "string" && obj.tone.trim().length > 6 ? obj.tone : ""),
      200,
    ) || undefined;
  const creativeIdea = str(obj.creativeIdea, 200) || directions?.[0]?.idea || goal || "";
  const aestheticQuery = str(obj.aestheticQuery, 200) || directions?.[0]?.feelingQuery || "";
  if (!creativeIdea && !aestheticQuery) return null;

  const domRaw = str(obj.domain, 32) as VisualAestheticDomain;
  const domain: VisualAestheticDomain = VALID_DOMAINS.has(domRaw) ? domRaw : "editorial_poster";
  const category = normalizeVisualCategory(str(obj.category, 32));
  const densityRaw = str(obj.density, 16).toLowerCase() as VisualDensity;
  const density: VisualDensity | undefined = VALID_DENSITIES.has(densityRaw)
    ? densityRaw
    : undefined;
  const mediumRaw = str(obj.medium, 16) as VisualMedium;
  const medium: VisualMedium | undefined = VALID_MEDIUMS.has(mediumRaw) ? mediumRaw : undefined;
  const tone = parseTone(obj.tone) ?? directions?.[0]?.toneHint;
  const hueRaw = str(obj.hue, 16).toLowerCase() as VisualHue;
  const hue: VisualHue | undefined = VALID_HUES.has(hueRaw) ? hueRaw : undefined;
  const skeletonRaw = str(obj.skeleton, 20).toLowerCase() as VisualSkeleton;
  const skeleton: VisualSkeleton | undefined = VALID_SKELETONS.has(skeletonRaw)
    ? skeletonRaw
    : undefined;
  const negQuery = str(obj.negQuery, 60) || undefined;
  const aspectRaw = str(obj.aspectHint, 10);
  const visualProof = strList(obj.visualProof, 5, 180);
  const clicheToAvoid = str(obj.clicheToAvoid, 180) || undefined;
  const referenceLanes = buildLanesFromDirections(directions, domain, userPrompt);

  return {
    ...(goal ? { goal } : {}),
    ...(toneAlignment ? { toneAlignment } : {}),
    subjects: strList(obj.subjects, 4, 48),
    ...(visualProof.length > 0 ? { visualProof } : {}),
    ...(clicheToAvoid ? { clicheToAvoid } : {}),
    ...(directions ? { directions } : {}),
    creativeIdea: creativeIdea || aestheticQuery,
    aestheticQuery: aestheticQuery || creativeIdea,
    domain,
    ...(category ? { category } : {}),
    ...(density ? { density } : {}),
    ...(medium ? { medium } : {}),
    ...(tone ? { tone } : {}),
    ...(hue ? { hue } : {}),
    ...(skeleton ? { skeleton } : {}),
    ...(negQuery ? { negQuery } : {}),
    excludeWords: strList(obj.excludeWords, 6, 20),
    wantsText: typeof obj.wantsText === "boolean" ? obj.wantsText : domain === "editorial_poster",
    ...(referenceLanes ? { referenceLanes } : {}),
    ...(VALID_ASPECTS.has(aspectRaw) ? { aspectHint: aspectRaw } : {}),
  };
}

export const CREATIVE_SPARK_TIMEOUT_MS = 35_000;

export async function runCreativeSpark(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly userPrompt: string;
  readonly explicitAspectRatio?: string | undefined;
  readonly pureNoText: boolean;
  readonly brandPaletteHint?: string | undefined;
  readonly userAssetCount: number;
  readonly timeoutMs?: number | undefined;
}): Promise<CreativeSparkResult | null> {
  const prompt = [
    `用户需求：${input.userPrompt.trim()}`,
    input.explicitAspectRatio ? `已定画幅：${input.explicitAspectRatio}` : "",
    input.pureNoText ? "硬要求：无字纯图底版（wantsText 必须为 false）。" : "",
    input.brandPaletteHint ? `品牌色约束：${input.brandPaletteHint.trim()}` : "",
    input.userAssetCount > 0
      ? `用户已附带 ${input.userAssetCount} 张真实产品/品牌素材图，创意需让真实主体成为焦点。`
      : "",
    `严格输出 JSON：\n${CREATIVE_SPARK_SCHEMA}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-creative-spark",
    instructions: CREATIVE_SPARK_SYSTEM,
    prompt,
    timeoutMs: input.timeoutMs ?? CREATIVE_SPARK_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  return raw ? parseCreativeSpark(raw, input.userPrompt) : null;
}

// ---------------------------------------------------------------------------------------------
// Block 2: Fast Multimodal Scored Ranking on Numbered Contact Sheet (~3-4s, low thinking)
// ---------------------------------------------------------------------------------------------

const REFERENCE_JUDGE_SYSTEM = [
  "你是资深视觉设计总监。你会看到本次需求、商业目标与格调、参考主角与卖点细节、画幅与文案体量，以及一张编号 1～N 的候选参考图拼图。",
  "你的任务是逐张客观分析每张图的优点、缺点与针对本次需求怎么用最好，再综合打分（0–100 分）并从高到低排序，方便单图取第一名，或出多图方案时顺位选用前几名。",
  "",
  "评审与打分原则：",
  "1. 先看“怎么用能成立”，别死盯原图表面物体：构图、光影、字图关系和情绪氛围才是核心，先想把原主体换成我们的主角、微调色温后用在这个主题里顺不顺、出不出彩。",
  "2. 不要求把所有道具全塞进同一张图：全景讲氛围、近景聚焦萌宠/单品、大字排版抢眼球都成立，只要围绕核心主题立得住、不违和，绝不因为“塞不下全部配角道具”压低分数。",
  "3. 防抄图/防人物抢戏硬红线：如果本次核心主角不是真人/服装，但某张候选图里有大面积人物躯干、强人像姿态或特定肢体占满画面，改绘极易变成“原图换皮”或让人的身体抢掉主角重心，这类图分数必须压低（通常不超过 64 分）。",
  "4. 信息主次匹配：确认原图最显眼的文字位置，能不能自然放得下本次真正的主标题与核心信息，不会把活动名或卖点挤成角落蚂蚁字。",
  "5. 严守“贴主题、不违和”的诚实度：整体气场或生活语境怎么改都很拧巴、纯靠噱头无骨架、或画面杂乱无法借用的，如实指出并压低分；若用户传了实拍产品图，需看媒介能否自然承接真实产品。",
  "",
  "按 4 档拉开分差（严禁全打 70～80 分）：",
  "- 85–95（首选级）：主题语境、主角重心与构图版式高度契合，换上主角和文案几乎无缝衔接且绝不显换皮。",
  "- 70–84（优质可用）：构图/光影/版式有亮点，替换主体或微调色调后依然自然出彩，适合作为主打备选或多图不同方向。",
  "- 50–69（勉强能用）：大面积人物抢戏易显换皮、改造成本高、气场有明显偏差或装字装主角偏吃力。",
  "- 0–49（不建议用）：语境严重割裂、纯靠噱头无骨架或杂乱不可借。",
  "",
  "字数硬约束（极简干练以保证速度）：",
  "- 覆盖 1 到 N 全部编号，items 严格按 score 从高到低排序；",
  "- 每张 pros ≤ 20 字，cons ≤ 20 字，howToUse ≤ 30 字，summary ≤ 35 字。",
  "",
  "只输出唯一合法 JSON，简体中文，无 markdown 围栏或多余解释。",
].join("\n");

const REFERENCE_JUDGE_SCHEMA = `{
  "items": [
    { "index": 1, "score": 88, "pros": "≤20字具体优点", "cons": "≤20字缺点或注意点", "howToUse": "≤30字扬长避短用法" }
  ],
  "summary": "≤35字总结优先选用哪几张（全低于65分则写建议原创）"
}`;

export interface ReferenceJudgeInput {
  readonly userPrompt: string;
  readonly goal?: string | undefined;
  readonly toneAlignment?: string | undefined;
  readonly subjects?: readonly string[] | undefined;
  readonly visualProof?: readonly string[] | undefined;
  readonly aspectRatio: string;
  readonly wantsText: boolean;
  readonly userAssetCount?: number | undefined;
  readonly copyDensityHint?: string | undefined;
  readonly contactSheet: AgentInputImage;
  readonly candidateMeta: ReadonlyArray<{
    readonly title?: string | undefined;
    readonly origin?: ReferenceOrigin | undefined;
    readonly tone?: string | undefined;
    readonly style?: string | undefined;
    readonly paletteSummary?: string | undefined;
  }>;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
}

const DENSE_COPY_RE =
  /(?:促销|半价|满\d+减\d+|买一送一|折扣|特价|限时|预约|体验|活动|招募|时间|地点|周[一二三四五六日天]|上午|下午|\d+\s*[元块折%点号日月])/;

function describeCopyDensity(userPrompt: string, wantsText: boolean): string {
  if (!wantsText) return "纯画面无字（排除全靠硕大字体撑结构的排版图）";
  if (DENSE_COPY_RE.test(userPrompt)) {
    return "信息较密（含价格/折扣/时间/多卖点，需要干净醒目的放字区）";
  }
  return "克制少字（主副标题图字一体直出）";
}

export function buildReferenceJudgeUserPrompt(input: ReferenceJudgeInput): string {
  const count = input.candidateMeta.length;
  const preferPersonal =
    input.referenceStrategy === "library_first" || input.referenceStrategy === "library_only";
  const metaLines = input.candidateMeta.map((m, idx) => {
    const origin =
      m.origin === "personal-library"
        ? preferPersonal
          ? "【个人资产库优先】"
          : "个人资产库"
        : "公共灵感库";
    const attrs = [m.style, m.tone === "dark" ? "深底" : m.tone === "light" ? "浅底" : ""]
      .filter(Boolean)
      .join(" · ");
    return `- 编号 ${idx + 1}（${origin}${attrs ? ` · ${attrs}` : ""}）`;
  });

  const libNote =
    input.referenceStrategy === "library_only"
      ? "策略约束：用户要求只参考个人资产库，合格的个人库候选请优先给分。"
      : input.referenceStrategy === "library_first"
        ? "策略约束：同等质量下优先给【个人资产库优先】候选更高排序。"
        : "";

  const copyDensity =
    input.copyDensityHint ?? describeCopyDensity(input.userPrompt, input.wantsText);
  const assetNote =
    (input.userAssetCount ?? 0) > 0
      ? `实拍素材：用户已上传 ${input.userAssetCount} 张真实产品/品牌素材图，需评估媒介能否自然承接实拍主体。`
      : "实拍素材：无用户实拍图。";

  return [
    `用户原需求：${input.userPrompt.trim()}`,
    input.goal ? `目标：${input.goal}` : "",
    input.toneAlignment ? `格调定位：${input.toneAlignment}` : "",
    input.subjects && input.subjects.length > 0
      ? `参考主角（按构图取舍，不要求全塞）：${input.subjects.join("、")}`
      : "",
    input.visualProof && input.visualProof.length > 0
      ? `参考卖点细节（按构图取其精华）：\n${input.visualProof.map((v) => `- ${v}`).join("\n")}`
      : "",
    `画幅与文案体量：${input.aspectRatio} / ${copyDensity}`,
    assetNote,
    libNote,
    `候选拼图编号 1～${count}：\n${metaLines.join("\n")}`,
    `严格按此 JSON 输出：\n${REFERENCE_JUDGE_SCHEMA}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function parseReferenceJudgeResult(
  raw: string,
  candidateCount: number,
  passScore: number = REFERENCE_JUDGE_PASS_SCORE,
): ReferenceJudgeResult | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const summary = str(obj.summary ?? obj.reason, 180);
  const byIndex = new Map<number, ScoredReferenceItem>();
  if (Array.isArray(obj.items)) {
    for (const item of obj.items) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const index =
        typeof rec.index === "number" && Number.isFinite(rec.index) ? Math.trunc(rec.index) : 0;
      if (index < 1 || index > candidateCount || byIndex.has(index)) continue;
      const rawScore =
        typeof rec.score === "number" && Number.isFinite(rec.score) ? Math.round(rec.score) : 0;
      const score = Math.max(0, Math.min(100, rawScore));
      byIndex.set(index, {
        index,
        score,
        pros: str(rec.pros, 120),
        cons: str(rec.cons, 120),
        howToUse: str(rec.howToUse ?? rec.graftStrategy, 180),
      });
    }
  }

  const ranked = [...byIndex.values()].sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.length === 0) return null;

  const top = ranked[0]!;
  const passed = top.score >= passScore;
  const selectedIndex = passed ? top.index : 0;
  const reason = passed
    ? [top.pros, top.cons ? `注意：${top.cons}` : ""].filter(Boolean).join("；") || summary
    : summary || `最高分仅 ${top.score} 分（低于 ${passScore} 分门槛），弃选转原创`;

  return {
    ranked,
    summary,
    selectedIndex,
    selectedScore: top.score,
    reason,
    howToUse: passed ? top.howToUse : "",
  };
}

export const REFERENCE_JUDGE_TIMEOUT_MS = 35_000;

export async function runReferenceJudge(
  input: ReferenceJudgeInput & {
    readonly runtime: AgentRuntime;
    readonly runModel: AgentRunModel;
    readonly botId: string;
    readonly spaceId: string;
    readonly userId: string;
    readonly traceId?: string | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly timeoutMs?: number | undefined;
  },
): Promise<ReferenceJudgeResult | null> {
  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-ref-judge",
    instructions: REFERENCE_JUDGE_SYSTEM,
    prompt: buildReferenceJudgeUserPrompt(input),
    images: [input.contactSheet],
    timeoutMs: input.timeoutMs ?? REFERENCE_JUDGE_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  return raw ? parseReferenceJudgeResult(raw, input.candidateMeta.length) : null;
}

// ---------------------------------------------------------------------------------------------
// Block 3: Universal Zero-Patch Reference Adaptation & Standalone Original Authoring (~2-3s)
// ---------------------------------------------------------------------------------------------

const HIRES_ADAPTATION_SYSTEM = [
  "你是顶级视觉导演。生图模型会直接看着这张高清参考图出图——它自己看得见参考图的全部色调、纸张胶片质感、字体造型和字图融合方式。",
  "所以你的职责不是“重新用文字描述原图长什么样”，而是给出极简、无干扰的「实体替换单 + 原位文字替换单」，把像素级的视觉与排版继承权完整还给生图模型。",
  "",
  "必须遵守 4 条通用规则：",
  "1. 全局影调与大构图默认原样继承（严禁擅自改色调/拉反差）：",
  "   - 只要块 2 没指出原图色调有问题，禁止在提示词里写“暖白、纯白、深炭黑、高对比、清晰醒目”这类会覆盖原图白平衡、黑场和饱和度的词；",
  "   - 新替换进去的景物和道具必须服从参考图原本的受光方向、明暗反差和色系，严禁硬塞会炸毁原图统一影调的新光源或高饱和杂色；",
  '   - 仅当块 2 明确指出原图偏暗/偏冷等色调硬伤时，才在 toneAdjust 写一句克制的色调修正；否则 toneAdjust 留空字符串 ""。',
  "2. 大构图不变，只换主体实体（防抄图也防改散）：",
  "   - 保持参考图的大构图比例、边框留白和视角机位不动，只把原图的具体景物、商品、角色或标志物 100% 替换成符合本次主题的新实体（绝不留原图物体或旧姿态）；",
  "   - 若用户已提供真实产品/品牌素材图，明确说明将原图核心主体替换为用户的真实素材并忠实保留其外观与标识。",
  "3. 文字通用规则——「指位置 + 给中文」，禁止二手瞎翻译原图字体技法：",
  "   - 严禁自己编词去重新定义原图的字体材质、颜色渐变或字图融合手法；",
  "   - 只做两件事：",
  "     ① 按信息主次把本次主标题对准原图视觉权重最大的文字位，次要信息对准辅助文字位，字数尽量贴近原位置体量且各处严格互不重复；",
  "     ② 用极简位置描述标清原图哪一处文字（slot），配上精确简体中文/数字（text），样式、字号、色彩深浅和字图融合/蒙版方式全部直接由生图模型从参考图原位继承；",
  "   - 若要求无字纯图，textSlots 必须输出空数组 []。",
  "4. 零残影纪律：",
  "   - changes 和 textSlots 里严禁写出原图旧品牌名、旧英文文案或 #xxx 色号；原图旧物与旧文字只列进 qaBanWords 供后台质检用。严禁编造用户未给的年份日期。",
  "",
  "只输出唯一合法 JSON，简体中文，极简干练，无 markdown 围栏或多余解释。",
].join("\n");

const HIRES_ADAPTATION_SCHEMA = `{
  "toneAdjust": "仅当块2明确指出原图色调/光线有硬伤时写一句克制修正；否则留空字符串",
  "changes": [
    "2-4条极简实体替换指令（大构图与受光影调不变，不写破坏原图影调的高对比词与杂光源）"
  ],
  "textSlots": [
    { "slot": "原图极简位置描述（不解释字体技法，不含旧英文）", "text": "精确简体中文/数字（主标题放第1项，各槽严格去重；无字模式空数组）" }
  ],
  "qaBanWords": ["2-6个原图具体物体或旧文字名词，仅供后台质检不进生图提示词"]
}`;

const ORIGINAL_AUTHORING_SYSTEM = [
  "你是顶级视觉执行导演。本次不使用外部参考图，请你基于用户需求、目标格调、必画主角和视觉卖点细节，直接写出一份高水准的原创执行单。",
  "",
  "要求：",
  "1. 彻底避开平庸模板摆拍，用鲜活可信的构图、光影与感官细节打透卖点。",
  "2. 格调与目标同频：不端着装高奢，也不把克制高端做散做俗。",
  "3. 文案（如需要文字）：中文需求默认 2–6 字有力中文主标题，原样保留用户给的价格/折扣/日期/地点；关键转化/促销信息清晰醒目；严禁编造用户未给的年份日期价格，严禁写入内部分析词。若要求无字则文案字段全部留空。",
  "",
  "只输出唯一合法 JSON，简体中文，无 markdown 围栏或多余解释。",
].join("\n");

const ORIGINAL_AUTHORING_SCHEMA = `{
  "idea": "一句话原创视觉核心点子",
  "scene": "120-220字完整原创画面描述，把主角与关键感官细节画透",
  "light": "镜头角度、打光方向与真实材质触感",
  "palette": "2-3个主辅色及大致占比",
  "headline": "需要文字时填2-6字中文主标题；无字模式留空",
  "subhead": "可选副标题≤14字；不需要或无字模式留空",
  "microText": ["原样保留的用户价格/折扣/日期/地点/卖点，最多5条；无字模式空数组"],
  "copyPlacement": "排版落位、字重反差与防劈字要求；无字模式留空"
}`;

function parseTextSlots(raw: unknown): TextSlotReplacement[] {
  if (!Array.isArray(raw)) return [];
  const out: TextSlotReplacement[] = [];
  const seenText = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const slot = str(rec.slot, 90);
    const rawText = str(rec.text, 80)
      .replace(/\r?\n+/g, " / ")
      .replace(/^[“”"「」『』'‘’]+|[“”"「」『』'‘’]+$/g, "")
      .trim();
    if (!slot || !rawText) continue;
    const dedupeKey = rawText.replace(/[\s/·•・,.，。、:：!！?？]+/g, "").toLowerCase();
    if (!dedupeKey || seenText.has(dedupeKey)) continue;
    seenText.add(dedupeKey);
    out.push({ slot, text: rawText });
    if (out.length >= 12) break;
  }
  return out;
}

export function parseHiResAdaptationResult(
  raw: string,
  ctx: {
    readonly selectedRefIndex: number;
    readonly selectedRefReason: string;
    readonly defaultIdea: string;
    readonly wantsTextDefault: boolean;
    readonly subjects: readonly string[];
    readonly visualProof?: readonly string[] | undefined;
    readonly toneAlignment?: string | undefined;
  },
): PosterConceptCard | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const toneAdjust = str(obj.toneAdjust, 160);
  const visualChanges = strList(obj.changes, 5, 220);
  const parsedSlots = ctx.wantsTextDefault ? parseTextSlots(obj.textSlots) : [];
  if (visualChanges.length === 0 && parsedSlots.length === 0) return null;

  const forbiddenFromRef = strList(obj.qaBanWords ?? obj.banWords, 6, 80);
  const referenceEssence: PosterReferenceEssence | undefined =
    toneAdjust || forbiddenFromRef.length > 0
      ? { borrowFromRef: toneAdjust, banFromRef: "", forbiddenFromRef }
      : undefined;

  const wantsText = ctx.wantsTextDefault && parsedSlots.length > 0;
  const headline = wantsText ? cleanCopy(parsedSlots[0]?.text, 32) : "";
  const subhead = wantsText ? cleanCopy(parsedSlots[1]?.text, 36) : "";
  const microText = wantsText
    ? parsedSlots
        .slice(2)
        .map((s) => cleanCopy(s.text, 48))
        .filter(Boolean)
    : [];

  return {
    track: "adapt_reference",
    subjects: [...ctx.subjects],
    ...(ctx.visualProof?.length ? { visualProof: [...ctx.visualProof] } : {}),
    ...(ctx.toneAlignment ? { toneAlignment: ctx.toneAlignment } : {}),
    idea: ctx.defaultIdea || ctx.selectedRefReason,
    selectedRefIndex: ctx.selectedRefIndex,
    selectedRefReason: ctx.selectedRefReason,
    ...(referenceEssence ? { referenceEssence } : {}),
    ...(toneAdjust ? { toneAdjust } : {}),
    ...(visualChanges.length > 0 ? { visualChanges } : {}),
    ...(wantsText ? { textSlots: parsedSlots } : {}),
    subjectScene: visualChanges.join(" "),
    materialAndLight: toneAdjust,
    copyPlacement: "",
    headline,
    subhead,
    microText,
    palette: "",
    wantsText,
    device: "reference_craft",
  };
}

export function parseOriginalConceptResult(
  raw: string,
  ctx: {
    readonly defaultIdea: string;
    readonly wantsTextDefault: boolean;
    readonly subjects: readonly string[];
    readonly visualProof?: readonly string[] | undefined;
    readonly toneAlignment?: string | undefined;
    readonly judgeReason?: string | undefined;
  },
): PosterConceptCard | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const subjectScene = str(obj.scene ?? obj.subjectScene, 460);
  const headline = cleanCopy(obj.headline, 24);
  if (!subjectScene && !headline) return null;
  const wantsText = ctx.wantsTextDefault && Boolean(headline || str(obj.copyPlacement, 10));

  return {
    track: "original_concept",
    subjects: [...ctx.subjects],
    ...(ctx.visualProof?.length ? { visualProof: [...ctx.visualProof] } : {}),
    ...(ctx.toneAlignment ? { toneAlignment: ctx.toneAlignment } : {}),
    idea: str(obj.idea, 180) || ctx.defaultIdea,
    selectedRefIndex: 0,
    selectedRefReason: ctx.judgeReason ?? "",
    subjectScene,
    materialAndLight: str(obj.light ?? obj.materialAndLight, 360),
    copyPlacement: wantsText ? str(obj.copyPlacement, 320) : "",
    headline: wantsText ? headline : "",
    subhead: wantsText ? cleanCopy(obj.subhead, 28) : "",
    microText: wantsText
      ? strList(obj.microText, 5, 36)
          .map((t) => cleanCopy(t, 36))
          .filter(Boolean)
      : [],
    palette: str(obj.palette, 160),
    wantsText,
    device: "creative_concept",
  };
}

export const HIRES_ADAPTATION_TIMEOUT_MS = 45_000;

export async function runHiResReferenceAdaptation(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly userPrompt: string;
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsText: boolean;
  readonly goal?: string | undefined;
  readonly toneAlignment?: string | undefined;
  readonly subjects: readonly string[];
  readonly visualProof?: readonly string[] | undefined;
  readonly brandPaletteHint?: string | undefined;
  readonly userAssetCount: number;
  readonly selectedRefIndex: number;
  readonly selectedRefReason: string;
  readonly judgePros?: string | undefined;
  readonly judgeCons?: string | undefined;
  readonly howToUse: string;
  readonly chosenRef: PosterReference;
}): Promise<PosterConceptCard | null> {
  const judgeLines = [
    input.judgePros ? `优点（默认原样保住）：${input.judgePros}` : "",
    input.judgeCons ? `缺点（按需在实体替换或 toneAdjust 中修掉）：${input.judgeCons}` : "",
    input.howToUse ? `改造方向：${input.howToUse}` : "",
  ].filter(Boolean);

  const prompt = [
    `用户原需求：${input.userPrompt.trim()}`,
    input.goal ? `目标：${input.goal}` : "",
    input.toneAlignment ? `格调定位：${input.toneAlignment}` : "",
    input.subjects.length > 0
      ? `参考主角（顺着原图景别自然融入，不硬塞）：${input.subjects.join("、")}`
      : "",
    input.visualProof && input.visualProof.length > 0
      ? `参考感官细节（按原图受光影调自然融入）：\n${input.visualProof.map((v) => `- ${v}`).join("\n")}`
      : "",
    judgeLines.length > 0 ? `块 2 诊断交接：\n${judgeLines.join("\n")}` : "",
    `画幅与文字模式：${input.aspectRatio} / ${input.pureNoText || !input.wantsText ? "纯画面无字（textSlots 必须为空数组 []）" : "图字一体直出"}`,
    input.brandPaletteHint ? `品牌色硬约束：${input.brandPaletteHint.trim()}` : "",
    input.userAssetCount > 0
      ? `用户已附带 ${input.userAssetCount} 张真实产品/品牌素材图（生图时为图1..图${input.userAssetCount}），替换主体时必须忠实保留其外观与标识。`
      : "",
    `严格按此 JSON 输出：\n${HIRES_ADAPTATION_SCHEMA}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-ref-adapt",
    instructions: HIRES_ADAPTATION_SYSTEM,
    prompt,
    images: [input.chosenRef.image],
    timeoutMs: input.timeoutMs ?? HIRES_ADAPTATION_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  if (!raw) return null;
  return parseHiResAdaptationResult(raw, {
    selectedRefIndex: input.selectedRefIndex,
    selectedRefReason: input.selectedRefReason,
    defaultIdea: input.howToUse || input.goal || "",
    wantsTextDefault: !input.pureNoText && input.wantsText,
    subjects: input.subjects,
    visualProof: input.visualProof,
    toneAlignment: input.toneAlignment,
  });
}

export async function runOriginalConceptAuthoring(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly userPrompt: string;
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsText: boolean;
  readonly goal?: string | undefined;
  readonly toneAlignment?: string | undefined;
  readonly subjects: readonly string[];
  readonly visualProof?: readonly string[] | undefined;
  readonly clicheToAvoid?: string | undefined;
  readonly creativeIdea: string;
  readonly brandPaletteHint?: string | undefined;
  readonly userAssetCount: number;
  readonly judgeReason?: string | undefined;
}): Promise<PosterConceptCard | null> {
  const prompt = [
    `用户原需求：${input.userPrompt.trim()}`,
    input.goal ? `目标：${input.goal}` : "",
    input.toneAlignment ? `格调定位：${input.toneAlignment}` : "",
    input.subjects.length > 0 ? `必画主角：${input.subjects.join("、")}` : "",
    input.visualProof && input.visualProof.length > 0
      ? `需要体现的核心感官细节：\n${input.visualProof.map((v) => `- ${v}`).join("\n")}`
      : "",
    input.clicheToAvoid ? `务必避开的平庸套路：${input.clicheToAvoid}` : "",
    `创意方向：${input.creativeIdea}`,
    `画幅与文字模式：${input.aspectRatio} / ${input.pureNoText || !input.wantsText ? "纯画面无字（文案字段全留空）" : "图字一体直出"}`,
    input.brandPaletteHint ? `品牌色约束：${input.brandPaletteHint.trim()}` : "",
    input.userAssetCount > 0
      ? `用户已附带 ${input.userAssetCount} 张真实产品/品牌素材图，必须忠实保留其外观与标识。`
      : "",
    `严格按此 JSON 输出：\n${ORIGINAL_AUTHORING_SCHEMA}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-original-author",
    instructions: ORIGINAL_AUTHORING_SYSTEM,
    prompt,
    timeoutMs: input.timeoutMs ?? HIRES_ADAPTATION_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  if (!raw) return null;
  return parseOriginalConceptResult(raw, {
    defaultIdea: input.creativeIdea,
    wantsTextDefault: !input.pureNoText && input.wantsText,
    subjects: input.subjects,
    visualProof: input.visualProof,
    toneAlignment: input.toneAlignment,
    judgeReason: input.judgeReason,
  });
}
