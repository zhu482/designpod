import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { VisualSubjectMode } from "@designpod/canvas-contracts/inspiration";
import type { ReferenceSearchLaneSpec } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import { inferNeedsHuman } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type { PosterBrief } from "./poster-brief.prompt.js";
import {
  attachmentRoles,
  creativeIntent,
  judgeDirectionInstructions,
  referenceInputs,
  selectiveDesignInstructions,
  selectiveDesignSchema,
} from "./poster-brief.prompt.js";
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

// Creative direction stays attached to its search results through evaluation
// and authoring. Only explicit replication inherits an entire composition.
export type PosterTrack = "adapt_reference" | "original_concept";
export type PosterTrackHint = "auto" | "commercial" | "concept";

export interface CreativeDirection {
  readonly idea: string;
  readonly feelingQuery: string;
  readonly toneHint?: "light" | "dark" | undefined;
  readonly category?: VisualAestheticCategory | undefined;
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

export const REFERENCE_JUDGE_PASS_SCORE = 70;

export interface ScoredReferenceItem {
  readonly index: number;
  readonly feature?: "layout" | "lighting" | "typography" | "palette" | undefined;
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
  /** Concise art-director decision on visual hook preservation, vibe alignment & typography approach. */
  readonly designNote?: string | undefined;
  /** Case-by-case typographic craft & layout hierarchy instruction tailored to the chosen reference. */
  readonly typographyLayout?: string | undefined;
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
  "你是顶级商业创意与字体排版总监。拿到用户需求后，先做扎实的商业氛围与视觉推理，再给出 3 个氛围对路、排版有巧思且彼此拉开视觉表达的搜图方向。",
  "",
  "按这 5 步认真推理：",
  "",
  "1. 定准目的、同频氛围与反向排斥（goal / tone / negQuery）：",
  "   - 明确这张图面向谁、要达成什么转化或传播目的；格调温度必须与目标严丝合缝——亲民热闹的半价促销就要有食欲、鲜活明快、有购买冲动，绝不找阴冷寡淡的高冷化妆品风；高端克制的礼赠或展览就不做廉价喧闹风。",
  "   - 顺手写出 negQuery（15–30 字）：点名与本次氛围背道而驰的气场词（如亲民饮品促销排斥“冷淡高奢护肤 阴暗沉闷 严肃学术密麻长文”），帮向量检索直接推开串味图。",
  "",
  "2. 卖点感官推理与核心主体（visualProof / subjects）：",
  "   - 把核心卖点推演成看得见的感官细节（如清凉靠冷凝水珠、冰块透光折射；食欲靠通透茶汤与多汁鲜果切面）。",
  "   - subjects 只列核心商品/主题本体（1–2 个名词，如“冰镇青柠冷萃乌龙茶”、“鲜切青柠”），严禁在没看到参考图构图前就提前写死“两杯并排碰杯”等固定器型数量，留给后面顺着参考图构图灵活适配。",
  "",
  "3. 撕掉最俗模板（clicheToAvoid）：一句话点破这道题最土的常规 AI 摆拍套路并避开。",
  "",
  "4. 给出 3 个氛围对路、自带好字形排版的创意方向（directions）：",
  "   - 三个方向在视觉切入点上拉开多样性，但整体商业温度要接得住本次主题。",
  "   - 每个方向包含：",
  "     • idea：一句话讲清这个方向的视觉巧思与卖点表达；",
  "     • feelingQuery（30–55 字）：同时写清「同频的色彩光影情绪氛围」+「期望参考图具备的文字排版与字形巧思」（有字需求时必写，如灵动手写大字配贴纸徽章、修长高对比衬线/宋体高低错落、膨胀美术字与主体前后穿插遮挡等；不含具体商品名，不堆空话）；",
  "     • toneHint：light / dark / all。",
  "",
  "5. 防换皮扩词与分类（excludeWords / domain / category / wantsText）：",
  '   - excludeWords：除原商品词外，顺带列出 2–4 个易撞衫的同品类近亲词（如做果茶列出 ["乌龙", "青柠", "奶茶", "咖啡", "啤酒", "汽水"]），逼检索在同氛围跨品类好设计里借版式，不找同业换皮图。',
  "   - domain（4 选 1）：editorial_poster | object_space | portrait_char | illus_graphic；category 精准匹配商业海报（commercial_poster）、文化海报（cultural_poster）等细分项。",
  "   - wantsText：海报/封面/促销/活动为 true；纯静物/潮玩/3D图标/纯插画/无字底图为 false。",
  "",
  "只输出唯一合法 JSON，简体中文，不要 markdown 代码块或额外解释。",
].join("\n");

const CREATIVE_SPARK_SCHEMA = `{
  "goal": "一句话：这张图面向谁、要让观众产生什么感觉或动作",
  "tone": "一句话：与目标同频的商业氛围与情绪温度",
  "negQuery": "15-30字：与本次氛围相悖、需要向量检索避开的违和气场词",
  "subjects": ["1-2个核心商品或主题本体名词（不预设固定杯数/件数）"],
  "visualProof": ["卖点1的真实感官细节体现", "卖点2的视觉细节体现"],
  "clicheToAvoid": "一句话：这道题最俗套的普通AI模板",
  "excludeWords": ["原商品及2-4个同品类近亲名词（防同业换皮），禁写氛围词"],
  "domain": "editorial_poster | object_space | portrait_char | illus_graphic",
  "category": "commercial_poster | cultural_poster | media_cover | typography_art | product_still | packaging | scene_space | portrait_fashion | character_ip | illustration_art | brand_vi_logo | elements_bg | any",
  "wantsText": true,
  "aspectHint": "3:4 | 2:3 | 9:16 | 16:9 | 1:1 | 4:3",
  "directions": [
    { "idea": "方向1视觉与排版巧思", "feelingQuery": "30-55字：同频光影色彩氛围 + 具体的字形气质与版式排法特征（不含商品名）", "toneHint": "light | dark | all" },
    { "idea": "方向2视觉与排版巧思（拉开表达方式）", "feelingQuery": "30-55字：同频光影色彩氛围 + 另一套好字形与版式穿插特征（不含商品名）", "toneHint": "light | dark | all" },
    { "idea": "方向3视觉与排版巧思（兼顾风格多样性）", "feelingQuery": "30-55字：可承接本主题的特色视觉氛围 + 鲜明字体排版结构特征（不含商品名）", "toneHint": "light | dark | all" }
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
    const category = normalizeVisualCategory(str(rec.category, 32));
    out.push({
      idea: idea || feelingQuery,
      feelingQuery: feelingQuery || idea,
      ...(toneHint ? { toneHint } : {}),
      ...(category ? { category } : {}),
    });
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : undefined;
}

export function buildLanesFromDirections(
  directions: readonly CreativeDirection[] | undefined,
  domain: VisualAestheticDomain,
  userPrompt: string,
  defaultCategory?: VisualAestheticCategory,
): ReferenceSearchLaneSpec[] | undefined {
  if (!directions || directions.length < 2 || domain !== "editorial_poster") return undefined;
  const subjectMode: VisualSubjectMode = inferNeedsHuman(userPrompt) ? "human" : "no_human";
  return directions.slice(0, 3).map((d) => {
    const cat = d.category ?? defaultCategory;
    return {
      query: d.feelingQuery,
      idea: d.idea,
      subjectMode,
      ...(cat ? { category: cat } : {}),
      ...(d.toneHint ? { tone: d.toneHint } : {}),
    };
  });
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
  const negQuery = str(obj.negQuery, 80) || undefined;
  const aspectRaw = str(obj.aspectHint, 10);
  const visualProof = strList(obj.visualProof, 5, 180);
  const clicheToAvoid = str(obj.clicheToAvoid, 180) || undefined;
  const referenceLanes = buildLanesFromDirections(directions, domain, userPrompt, category);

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
  readonly products?: PosterBrief["products"];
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
    images: input.products?.map((p) => p.image),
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
  "你是资深视觉与字体排版总监。你会看到本次需求、商业目标与氛围格调、核心主体与卖点细节、画幅与文案体量，以及一张编号 1～N 的候选参考图拼图。",
  "请逐张客观分析优缺点与最佳借用方案，综合打分（0–100 分）并从高到低排序。",
  "",
  "评审与打分原则：",
  "1. 商业氛围匹配或可顺畅转化：看候选图的情绪温度能不能自然接住本次主题。例如热闹清爽的半价促销，优先选鲜活有食欲、有活力的商业视觉；阴冷寡淡、毫无购买欲的高冷护肤/严肃展讯图必须压低分。",
  "2. 文字排版与字形巧思（有字海报的核心加分项）：重点审视候选图原本的文字设计水准！优先高分录取字形有美感（灵动手写/书法、高对比衬线/宋、圆润复古美术字、立体膨胀字）且排版有巧思（主次大小强反差、高低错落、斜切/竖排穿插、主体遮挡、印章贴纸角标组合）的图；若原图只在角落死板平铺一行毫无设计感的默认小黑体，必须明显扣分。",
  "3. 骨架可迁移性（三条硬淘汰红线，直接判为不可用）：",
  "   - 同品类同器型换皮图（如卖饮品选双手碰酒瓶/饮料罐，极易像抄图换皮）；",
  "   - 绑死在不可迁移单一双关梗上的文化招贴或书封（如电影节胶片变鱼尾，换商品创意即塌）；",
  "   - 非真人需求却有大面积人物躯干或脸部占满画面抢戏。",
  judgeDirectionInstructions,
  "",
  "按 4 档拉开分差（严禁全打 70～80 分）：",
  "- 85–95（首选级）：氛围契合、构图骨架可跨界借用，且原图文字排版自带鲜明设计感。",
  "- 70–84（优质可用）：构图光影或版式有明显亮点，顺着原图风格微调氛围与文案即可出彩。",
  "- 50–69（勉强/不推荐）：同业易显换皮、人物抢戏、氛围拧巴或文字仅死板平铺无设计。",
  "- 0–49（不可用）：语境严重割裂、单一双关死胡同或杂乱无骨架。",
  "",
  "字数约束：覆盖 1～N 全部编号并按 score 降序；pros ≤ 22 字，cons ≤ 22 字，howToUse ≤ 55 字，summary ≤ 35 字。",
  "只输出唯一合法 JSON，简体中文，无 markdown 围栏或多余解释。",
].join("\n");

const REFERENCE_JUDGE_SCHEMA = `{
  "items": [
    { "index": 1, "score": 88, "feature": "lighting", "pros": "≤22字构图与字形排版优点", "cons": "≤22字缺点或注意点", "howToUse": "≤55字：保住哪处核心骨架 + 氛围与文字排版怎么顺势改造" }
  ],
  "summary": "≤35字总结优先选用哪几张（全低于${REFERENCE_JUDGE_PASS_SCORE}分则写建议原创）"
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
  readonly brief?: PosterBrief | undefined;
  readonly contactSheet: AgentInputImage;
  readonly candidateMeta: ReadonlyArray<{
    readonly title?: string | undefined;
    readonly origin?: ReferenceOrigin | undefined;
    readonly directionIdea?: string | undefined;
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
    const direction = m.directionIdea || input.brief?.idea;
    if (direction) return `- 编号 ${idx + 1}（${origin} ${attrs}）创意方向：${direction}`;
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
    input.brief?.avoid ? creativeIntent({ avoid: input.brief.avoid }) : "",
    input.brief?.products?.length ? "第一张是候选拼图，之后为用户产品图，只对拼图编号打分。" : "",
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
        typeof rec.score === "number" && Number.isFinite(rec.score) ? Math.floor(rec.score) : 0;
      const score = Math.max(0, Math.min(100, rawScore));
      const feature = rec.feature;
      byIndex.set(index, {
        index,
        ...(feature === "layout" ||
        feature === "lighting" ||
        feature === "typography" ||
        feature === "palette"
          ? { feature }
          : {}),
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
    images: [input.contactSheet, ...(input.brief?.products ?? []).map((p) => p.image)],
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
  "你是顶级视觉与字体艺术总监。生图模型会直接看着这张高清参考图出图。请先看懂这张参考图真正的设计巧思、情绪氛围与文字排版逻辑，再因图制宜给出一份精炼、高品味的改造执行单。",
  "",
  "核心设计准则：",
  "1. 保住原图核心视觉巧思，顺着构图自然换入主角：",
  "   - 分清「视觉装置/构图载体」与「被替换的旧商品」：若原图靠透明冰砖、特殊光影切面、几何色块或巨字前后遮挡出彩，必须保留这套核心装置与大构图比例，只把里面的旧商品替换为有真实食欲/质感的新主角；",
  "   - 主体器型与数量必须服从参考图构图美感与产品真实感（原图是单主体特写就做精致单品，是成双互动就做成双，绝不硬塞破坏构图，也别把好喝的饮品画成冷冰冰的药水瓶）；若用户提供了真实素材图，忠实保留其外观与标识。",
  "2. 氛围双向顺畅对齐（toneAdjust）：",
  '   - 若原图色调氛围已与本次目标同频，toneAdjust 留空字符串 ""，100% 沿用原图影调、底色与质感，不写会破坏原图白平衡的高对比词；',
  "   - 若为风格多样性选入的参考图偏冷或偏静，而本次需求需要鲜活食欲或热闹感，可在保留原图大色彩秩序的前提下，在 toneAdjust 写一句克制的冷暖/鲜活度微调，并让文案组织贴合这张图的气质，做到浑然一体不割裂。",
  "3. 因图制宜做真正的文字与排版设计（彻底杜绝死板平铺大方块黑体）：",
  "   - 语种实事求是（不机械一刀切纯中文，也不强行中英混排）：核心品名、关键卖点与优惠必须用简体中文让读者一眼看懂；至于原图中的装饰角标、圆形印章绕排、折扣/编号数字、或充当背景几何色块的窄高大字母——若整张图是纯粹中式/东方/纯中文文艺语境就保持纯粹中文；若该位置靠的是英文字母廓形、花体连笔或印章数字图形撑版式（强换汉字会堵成方块或蚂蚁字），就顺势用贴合主题的简短英文或醒目数字（如 50% OFF、COLD BREW、02）承接；",
  "   - 字形与排版巧思（typographyLayout）：",
  "     ① 若原图本身有出色的字体造型（连笔衬线、潇洒手写、高对比宋、圆润复古美术字、斜向穿插、遮挡或贴纸徽章），明确指出将原图这套具体笔画韵味、高低错落与字图穿插关系迁移到新标题上；",
  "     ② 若原图局部原本只是平淡的西文直排无衬线（直译中文会退化成毫无设计感的系统黑体大方块），必须顺应整张海报调性，主动为中文主副标题设计有造型性格与大小反差的排版组合（如灵动手写/修长高对比宋/复古美术字 + 两行错落或醒目数字角标），绝不平铺一行等大死板的默认黑体；",
  "   - 做减法留呼吸：全图只保留 2～4 处真正有设计作用的文字位（textSlots 第 1 项固定写核心中文主标题，各槽内容互不重复），原图凑版面的多行碎小英文段落与无关列表一律删净留白，严禁逐行硬翻成传单，严禁编造用户未给的废话卖点或年份。无字模式 textSlots 输出 []，typographyLayout 留空。",
  "4. 零残影纪律：changes、typographyLayout 和 textSlots 中严禁出现原图旧品牌名、旧文案或 #xxx 色号；原图旧物与旧字只列进 qaBanWords 供后台质检。",
  "",
  "只输出唯一合法 JSON，简体中文，精炼准确，无 markdown 围栏或多余解释。",
].join("\n");

const HIRES_ADAPTATION_SCHEMA = `{
  "designNote": "≤60字内部设计判断：保住原图哪处视觉灵魂、氛围如何衔接、文字用纯中文还是局部英文/数字配合什么字形排法",
  "toneAdjust": "氛围已同频时留空字符串；需微调冷暖或鲜活度贴合主题时写一句克制调整",
  "changes": [
    "2-3条精炼画面替换指令（保住原图核心装置/构图与光影，顺构图比例换入有真实吸引力的新主体）"
  ],
  "typographyLayout": "≤55字：定清全图主副文字的字形气质、高低错落与字图穿插/角标关系，杜绝死板平铺大方块黑体（无字模式留空）",
  "textSlots": [
    { "slot": "原图对应版位与排法简述（不含旧品牌旧文案）", "text": "精确落位文案（第1项固定放核心中文主标题；装饰/图形/折扣位按设计需要可用中文、简短英文或醒目数字；全图限2-4处）" }
  ],
  "qaBanWords": ["2-6个原图旧商品或旧文字名词，仅供后台质检不进生图提示词"]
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

  const designNote = str(obj.designNote, 200) || undefined;
  const toneAdjust = str(obj.toneAdjust, 160);
  const typographyLayout = ctx.wantsTextDefault ? str(obj.typographyLayout, 180) : "";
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
    idea: designNote || ctx.defaultIdea || ctx.selectedRefReason,
    selectedRefIndex: ctx.selectedRefIndex,
    selectedRefReason: ctx.selectedRefReason,
    ...(referenceEssence ? { referenceEssence } : {}),
    ...(designNote ? { designNote } : {}),
    ...(toneAdjust ? { toneAdjust } : {}),
    ...(wantsText && typographyLayout ? { typographyLayout } : {}),
    ...(visualChanges.length > 0 ? { visualChanges } : {}),
    ...(wantsText ? { textSlots: parsedSlots } : {}),
    subjectScene: visualChanges.join(" "),
    materialAndLight: toneAdjust,
    copyPlacement: typographyLayout,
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
  readonly brief?: PosterBrief | undefined;
  readonly chosenRef: PosterReference;
}): Promise<PosterConceptCard | null> {
  const brief = input.brief ?? { references: [input.chosenRef] };
  const replicate = input.chosenRef.role === "replicate";
  const judgeLines = [
    input.judgePros ? `可借特征：${input.judgePros}` : "",
    input.judgeCons ? `规避风险：${input.judgeCons}` : "",
    input.howToUse ? `改造方向：${input.howToUse}` : "",
  ].filter(Boolean);

  const prompt = [
    `用户原需求：${input.userPrompt.trim()}`,
    input.goal ? `目标：${input.goal}` : "",
    input.toneAlignment ? `格调定位：${input.toneAlignment}` : "",
    input.subjects.length > 0 ? `本次主角：${input.subjects.join("、")}` : "",
    input.visualProof && input.visualProof.length > 0
      ? `卖点细节：\n${input.visualProof.map((v) => `- ${v}`).join("\n")}`
      : "",
    creativeIntent(brief),
    attachmentRoles(brief),
    judgeLines.length > 0 ? `块 2 诊断交接：\n${judgeLines.join("\n")}` : "",
    `画幅与文字模式：${input.aspectRatio} / ${input.pureNoText || !input.wantsText ? "纯画面无字（textSlots 必须为空数组 []）" : "图字一体直出"}`,
    input.brandPaletteHint ? `品牌色硬约束：${input.brandPaletteHint.trim()}` : "",
    `严格按此 JSON 输出：\n${replicate ? HIRES_ADAPTATION_SCHEMA : selectiveDesignSchema}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-ref-adapt",
    instructions: replicate ? HIRES_ADAPTATION_SYSTEM : selectiveDesignInstructions,
    prompt,
    images: referenceInputs(brief),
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
    defaultIdea: brief.idea || input.howToUse || input.goal || "",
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
  readonly products?: PosterBrief["products"];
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
    images: input.products?.map((p) => p.image),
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
