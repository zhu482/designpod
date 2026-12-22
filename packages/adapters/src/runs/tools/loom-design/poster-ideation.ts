import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { extractJsonObject, runPosterLlm } from "./poster-llm.js";
import type {
  VisualAestheticCategory,
  VisualAestheticDomain,
  VisualDensity,
  VisualHue,
  VisualMedium,
  VisualSkeleton,
} from "./poster-references.js";
import { normalizeVisualCategory } from "./poster-references.js";

/**
 * Clean 2-Beat Creative Visual Director:
 * - Beat 1 (`runCreativeSpark`): Fast pure-text call focused 100% on creative idea & visual
 *   ingenuity, translating the spark into a pure-aesthetic query for our 2B vector engine.
 * - Beat 2 (`runReferenceSelectionAndPrompt`): Single multimodal call viewing ONE numbered 2×3
 *   contact sheet (up to 6 candidates) to pick the single best-fitting reference (or 0) and write
 *   crystal-clear "what to borrow / what to ban / how to render" instructions for the image model.
 */

export type PosterTrack = "adapt_reference" | "original_concept";
export type PosterTrackHint = "auto" | "commercial" | "concept";

export interface CreativeSparkResult {
  /** Concrete physical subjects that MUST appear visibly and recognizably in the final image. */
  readonly subjects: readonly string[];
  /** One crisp creative angle / visual twist / tension built around those real subjects. */
  readonly creativeIdea: string;
  /** 35–65 char pure-aesthetic search query (ONLY for 2B vector search; NO concrete objects). */
  readonly aestheticQuery: string;
  /** Target aesthetic transfer domain (4 canonical domains). */
  readonly domain: VisualAestheticDomain;
  /** Optional fine-grained category slug tried before relaxing to domain (e.g. `character_ip`). */
  readonly category?: VisualAestheticCategory | undefined;
  /** Preferred visual information density ("minimal" | "moderate" | "rich"). */
  readonly density?: VisualDensity | undefined;
  /** Optional explicit visual medium when the brief clearly favors or requests one. */
  readonly medium?: VisualMedium | undefined;
  /** Preferred tone polarity ("light" | "dark") or undefined for open. */
  readonly tone?: "light" | "dark" | undefined;
  /** Optional dominant color family when clearly implied by the brief. */
  readonly hue?: VisualHue | undefined;
  /** Optional preferred composition skeleton. */
  readonly skeleton?: VisualSkeleton | undefined;
  /** Optional pure opposing-trait query subtracted in vector space to avoid mismatched vibes. */
  readonly negQuery?: string | undefined;
  /** Concrete replaceable single-object nouns to exclude from reference search (anti-copy). */
  readonly excludeWords: readonly string[];
  /** Whether this visual naturally carries on-image typography (posters/covers=true; pure still-life/IP/icon=false). */
  readonly wantsText: boolean;
  /** Optional aspect ratio suggestion when user did not specify one. */
  readonly aspectHint?: string | undefined;
}

export interface PosterReferenceEssence {
  /** 【借鉴】必须继承的构图骨架、视觉能量、光影氛围、字阶反差或媒介质感 */
  readonly borrowFromRef: string;
  /** 【不借/换血】严禁带入的原图主体、道具、文字、人像、Logo 及配色/几何微调要求 */
  readonly banFromRef: string;
  /** 供 P0 硬伤哨兵排查参考图泄漏的关键词清单（自动合并云端 rawObject） */
  readonly forbiddenFromRef: readonly string[];
}

export interface PosterConceptCard {
  readonly track: PosterTrack;
  /** Concrete subjects passed straight to the image generator so real objects are never abstracted away. */
  readonly subjects: readonly string[];
  readonly idea: string;
  readonly selectedRefIndex: number;
  readonly selectedRefReason: string;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
  readonly subjectScene: string;
  readonly materialAndLight: string;
  readonly copyPlacement: string;
  readonly headline: string;
  readonly subhead: string;
  readonly microText: readonly string[];
  readonly palette: string;
  readonly wantsText: boolean;
  /** Kept for lightweight telemetry/summary compatibility. */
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

// ---------------------------------------------------------------------------------------------
// Beat 1: Creative Spark (pure text, ~2s)
// ---------------------------------------------------------------------------------------------

const CREATIVE_SPARK_SYSTEM = [
  "你是顶级视觉创意总监。你的任务是把用户需求拆成「两件正交的事」，互不混淆：",
  "",
  "A. **定主角与立意方向（不要在看参考图前把机位/背景色写死）**：",
  "   - `subjects`（1–4 个具体实体）：画面里必须真实、清晰、一眼可辨的核心主角（例如用户要游戏主机就写具体手柄/主机，要饮品就写茶杯与鲜果，要手办就写具体穿戴角色），绝不丢掉或偷换成抽象图形。",
  "   - `creativeIdea`（20–50 字）：围绕这些真实主角定一个有巧思的**创意立意与情绪破题方向**（如夏日爽烈反差、狂欢立体层次、微缩仪式感、冷峻收藏质感、幽默视觉双关），**先不要锁死具体机位角度或排版位置**——具体构图骨架与光影打法将在第 3 步顺着选中的高分参考图来落地。",
  "",
  "B. **输出通用视觉坐标（用于云端美学检索，严禁套用“极简留白”默认口癖！）**：",
  '   - **铁律**：先判断需求真实的视觉能量象限——**商业大促/电商狂欢/节庆热闹/波普潮牌/游戏活动**应主动给 `density: "rich"` 或 `"moderate"`、高饱和强冲击描述与对应主色系，**严禁默认写成「极简主义 / 大面积留白 / 瑞士构成」**；反之只有用户明确要极简/静奢/艺术展/禅意（或复合需求如“极简高级感大促”）时才给 `density: "minimal"`。',
  "   - `aestheticQuery`（40–65 字中文）：把你想要的构图气质、视觉张力、信息密度、明暗基调、色彩能量、光影氛围与媒介质感写成去具体商品名的美学词，但**保留场景与氛围词**（如商业促销张力、国潮节庆、潮流波普、东方意境）。",
  "   - `domain`（4 选 1）：`editorial_poster`（海报/KV/封面/战报/字效）| `object_space`（产品静物/包装/空间建筑）| `portrait_char`（时尚人像/潮玩盲盒/IP角色）| `illus_graphic`（插画/版画/3D图标/Logo/纹理）。",
  "   - `category`（可选，12 选 1 或 `any`）：题材明确时精准锁定细类——商业促销/电商活动/新品海报锁 `commercial_poster`，文化展览/音乐节锁 `cultural_poster`，杂志/专辑封面锁 `media_cover`，字效锁 `typography_art`，产品静物锁 `product_still`，包装礼盒锁 `packaging`，建筑空间锁 `scene_space`，时尚真人锁 `portrait_fashion`，潮玩/手办/盲盒/IP角色锁 `character_ip`，插画锁 `illustration_art`，Logo锁 `brand_vi_logo`，图标纹理锁 `elements_bg`；不确定填 `any`。",
  "   - `density`（3 选 1 或 `any`）：`rich`（丰富满幅、热闹高密度、强视觉冲击）| `moderate`（适中均衡、有层次也有呼吸）| `minimal`（极简高留白、克制冷淡）。",
  "   - `medium`（可选，6 选 1 或 `any`）：仅在需求明确指向或强烈适合某媒介时填 `摄影` / `3D渲染` / `平面排版` / `插画绘画` / `综合媒介` / `超现实数字`；开放海报题材优先填 `any` 让多媒介竞选。",
  "   - `hue`（可选）：`neutral` | `red` | `orange` | `yellow` | `green` | `blue` | `purple` | `any`。",
  "   - `skeleton`（可选）：`symmetrical` | `centered` | `asymmetrical` | `grid` | `framed` | `fullbleed` | `collage` | `any`。",
  "   - `negQuery`（可选，0–24 字纯反义特征词）：**仅当目标氛围容易被相反画风带偏且用户未要求该画风时填**（例如热闹大促可填 `大面积留白 冷淡黑白 细线构成`；极简艺术展可填 `高饱和杂乱 喧闹满版`）；**严禁写入「海报 / 排版 / 摄影 / 设计」等品类词，复合需求（如“极简高级大促”）留空！**",
  "   - `excludeWords`（0–4 个）：**仅列可替换的单一具体商品/物体名词**（如 `月饼`、`耳机`、`口红`），用于反抄图；**严禁写入节日名（中秋/圣诞/春节）、颜色词或场景氛围词！**",
  "   - `wantsText`：海报/封面/战报/活动宣传设为 `true`；纯产品静物/人像大片/手办角色/3D图标/无字底图设为 `false`。",
  "",
  "只输出严格 JSON，不要 markdown 代码块或额外解释。",
].join("\n");

const CREATIVE_SPARK_SCHEMA = `{
  "subjects": ["画面必须清晰呈现的真实核心主角，1-4个"],
  "creativeIdea": "一句话（20–50字）：围绕真实主角的创意立意与情绪破题方向（不提前锁死机位与背景色）",
  "aestheticQuery": "40–65字纯美学搜图词（构图气质/密度/明暗/色彩张力/材质/光影/氛围，不含具体商品名，保留场景氛围词）",
  "domain": "editorial_poster | object_space | portrait_char | illus_graphic",
  "category": "commercial_poster | cultural_poster | media_cover | typography_art | product_still | packaging | scene_space | portrait_fashion | character_ip | illustration_art | brand_vi_logo | elements_bg | any",
  "density": "minimal | moderate | rich | any",
  "medium": "摄影 | 3D渲染 | 平面排版 | 插画绘画 | 综合媒介 | 超现实数字 | any",
  "tone": "light | dark | any",
  "hue": "neutral | red | orange | yellow | green | blue | purple | any",
  "skeleton": "symmetrical | centered | asymmetrical | grid | framed | fullbleed | collage | any",
  "negQuery": "可选反义排斥词（≤24字纯反义特征，不含品类词；不需要则留空）",
  "excludeWords": ["仅可替换的具体单一商品物体名词，0-4个，严禁写节日名或场景词"],
  "wantsText": true,
  "aspectHint": "3:4 | 9:16 | 16:9 | 1:1 | 4:3 | 21:9"
}`;

export function parseCreativeSpark(raw: string): CreativeSparkResult | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;
  const creativeIdea = str(obj.creativeIdea, 180);
  const aestheticQuery = str(obj.aestheticQuery, 200);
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
  const toneRaw = str(obj.tone, 12).toLowerCase();
  const tone: "light" | "dark" | undefined =
    toneRaw === "light" || toneRaw === "dark" ? toneRaw : undefined;
  const hueRaw = str(obj.hue, 16).toLowerCase() as VisualHue;
  const hue: VisualHue | undefined = VALID_HUES.has(hueRaw) ? hueRaw : undefined;
  const skeletonRaw = str(obj.skeleton, 20).toLowerCase() as VisualSkeleton;
  const skeleton: VisualSkeleton | undefined = VALID_SKELETONS.has(skeletonRaw)
    ? skeletonRaw
    : undefined;
  const negQuery = str(obj.negQuery, 60) || undefined;
  const aspectRaw = str(obj.aspectHint, 10);
  return {
    subjects: strList(obj.subjects, 4, 48),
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
  return raw ? parseCreativeSpark(raw) : null;
}

// ---------------------------------------------------------------------------------------------
// Beat 3: Contact-Sheet 6-to-1 Selection + Targeted Reference Prompting (~5s, 1 image input)
// ---------------------------------------------------------------------------------------------

const SELECTION_SYSTEM = [
  "你是视觉执行导演。你会收到：用户需求、核心主角、创意情绪方向，以及一张带编号（1～N）的候选参考拼图。",
  "你的核心纪律是**「看图借骨、顺势落地、绝不挂羊头卖狗肉」**：",
  "",
  "1. **跨品类借骨 + 调性门禁（宁缺毋滥，绝不拿错调性母本带偏成图）**：",
  "   - 检索高分参考的核心目的是**借跨品类的构图骨架、光影能量、色彩张力或大胆字图关系，把画面拉出平庸常规模板**。不需要候选图题材与本次需求相同（例如护肤/鸡尾酒/潮牌海报的构图与大字关系完全可以拿来拍茶饮或活动海报）。",
  '   - 横向扫完编号 1～N，先核对候选的**视觉能量、信息密度与情绪氛围是否与用户需求同频**，再果断挑出最能抬升本次主角质感的那 **1 张**（`selectedRefIndex: 1..N`，`track: "adapt_reference"`）。',
  '   - **调性拒收闸门**：如果全部候选的氛围、密度或媒介与本次需求明显背道而驰（例如用户要热烈饱满的商业大促，但 6 张全是冷淡极简黑白几何构成；或画幅/媒介彻底冲突），**宁可弃选**——直接设 `selectedRefIndex: 0`（`track: "original_concept"`），绝不硬挑错图去绑死构图。',
  "",
  "2. **一旦选中某张图，必须顺着这张图的真实骨架长出新画面（严禁左右互搏）**：",
  "   - `adaptedIdea`（25–55 字）：一句话说明如何把我们的真实主角装进**这张选中图的构图骨架、光影能量或字图穿插关系**里。",
  "   - `borrowFromRef`：精准说出必须还原这张图的哪 3 样核心视觉资产（例如：具体机位视角、主体占画幅比例与留白方向、具体的打光方向/光束/硬影、背景色块分割与色彩反差能量、大字压主体还是角落退让的版式秩序）。",
  "   - `banFromRef`：**只谈换掉原图里的具体物体、人物、文字和商标**（可微调细节防撞图），**绝不要在这里要求生图 AI 推翻你刚借来的底色能量、机位视角、光影打法或字图位置！**",
  '   - `forbiddenFromRef`（2–5 个**简短名词**）：仅列原图里的具体物体/人物/品牌/原文词（如 `"网球"`, `"粉色冰沙"`, `"真人模特"`, `"原图英文文字"`）。**严禁把聚光灯、光束、阴影、俯拍、排版、色块等任何视觉技法词写进此数组！**',
  "   - `subjectScene`（120–220 字）、`materialAndLight`、`palette`、`copyPlacement`：**必须 100% 忠实执行你在 `borrowFromRef` 里选中的构图机位、光影打法、色彩张力和字图落位**，同时让全部真实核心主角以清晰、高质感形态登场！",
  "   - 文案原则：仅在需要画面文字（`wantsText=true`）时输出 `headline`（2–6 字，**中文需求默认用中文主标题**，英文仅作辅助小字点缀，除非用户明确指定英文主标）、可选 `subhead`（≤14 字）、最多 5 条 `microText`（完整保留用户给的价格/日期/地点/卖点；**用户未提供日期、年份、价格或地点时，严禁自行编造假日期、旧年份（如 2024）或虚假数字**）和 `copyPlacement`（还原参考图的字图关系与字号反差，同时确保网格/色块边不劈开汉字笔画）。**对外海报文案必须是自然地道的商业/展览用语，严禁把创意简报里的内部分析词（如「破题」「立意」「视觉张力」「质感」「骨架」「换血」）写进 `headline`/`subhead`/`microText`！**不需要文字时上述字段全部留空。",
  "",
  "只输出唯一合法 JSON，简体中文，无 markdown 围栏或多余说明。",
].join("\n");

const SELECTION_SCHEMA = `{
  "track": "adapt_reference | original_concept",
  "selectedRefIndex": 1,
  "selectedRefReason": "一句话：为什么这张编号图的构图/光影/版式最能放大本次主角（或为何弃选）",
  "adaptedIdea": "一句话（25–55字）：把本次真实主角装进选中参考图视觉骨架后的最终创意画面定位",
  "borrowFromRef": "（仅 adapt_reference）明确告诉生图 AI 必须还原这张图的哪 3 样精髓：机位构图、光影/阴影、色彩反差或字图关系",
  "banFromRef": "（仅 adapt_reference）只说明清除哪些原图具体物体/人物/原文字，不要推翻上面借来的构图与光影",
  "forbiddenFromRef": ["原图需清除的具体物体/人物/原文名词，2–5个短词，严禁包含光影或构图词"],
  "subjectScene": "120–220字全新原创画面：严格沿用选中参考图的构图机位、光影与留白节奏，把全部真实核心主角放入其中",
  "materialAndLight": "与参考图一致的镜头视角、打光方向/光束/投影与真实材质触感",
  "palette": "承接参考图明暗与色彩张力的 2–3 个主辅色与占比说明",
  "headline": "需要文字时填2–6字主标题；纯图留空",
  "subhead": "可选副标题≤14字；不需要留空",
  "microText": ["需要保留的用户商业信息/短英文，最多5条；纯图留空数组"],
  "copyPlacement": "需要文字时按参考图的字图关系与字阶反差写清落位，防劈字；纯图留空"
}`;

export interface SelectionPromptInput {
  readonly userPrompt: string;
  readonly aspectRatio: string;
  readonly pureNoText: boolean;
  readonly wantsText: boolean;
  readonly subjects?: readonly string[] | undefined;
  readonly creativeIdea: string;
  readonly brandPaletteHint?: string | undefined;
  readonly userAssetCount: number;
  readonly contactSheet?: AgentInputImage | undefined;
  readonly candidateMeta?:
    | ReadonlyArray<{
        readonly title?: string | undefined;
        readonly origin?: ReferenceOrigin | undefined;
        readonly tone?: string | undefined;
        readonly style?: string | undefined;
        readonly density?: string | undefined;
        readonly paletteSummary?: string | undefined;
      }>
    | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly trackHint?: PosterTrackHint | undefined;
}

export function parseSelectionResult(
  raw: string,
  candidateCount: number,
  defaultIdea: string,
  wantsTextDefault: boolean,
  defaultSubjects: readonly string[] = [],
): PosterConceptCard | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const subjectScene = str(obj.subjectScene ?? obj.subjectTranslation ?? obj.scene, 420);
  const headline = cleanCopy(obj.headline, 24);
  if (!subjectScene && !headline) return null;

  const rawIdx =
    typeof obj.selectedRefIndex === "number" && Number.isFinite(obj.selectedRefIndex)
      ? Math.trunc(obj.selectedRefIndex)
      : 0;
  const clampedIdx = rawIdx >= 1 && rawIdx <= candidateCount ? rawIdx : 0;
  const rawTrack = str(obj.track, 32);
  const track: PosterTrack =
    clampedIdx >= 1 && rawTrack !== "original_concept" ? "adapt_reference" : "original_concept";

  const borrowFromRef = str(obj.borrowFromRef, 360);
  const banFromRef = str(obj.banFromRef, 320);
  const forbiddenFromRef = strList(obj.forbiddenFromRef, 6, 80);

  const referenceEssence: PosterReferenceEssence | undefined =
    track === "adapt_reference" && (borrowFromRef || banFromRef || forbiddenFromRef.length > 0)
      ? { borrowFromRef, banFromRef, forbiddenFromRef }
      : undefined;

  const wantsText = wantsTextDefault && Boolean(headline || str(obj.copyPlacement, 10));

  const parsedSubjects = strList(obj.subjects, 4, 48);
  const subjects = parsedSubjects.length > 0 ? parsedSubjects : [...defaultSubjects];
  const adaptedIdea = str(obj.adaptedIdea, 180);

  return {
    track,
    subjects,
    idea:
      (track === "adapt_reference" && adaptedIdea) ||
      defaultIdea ||
      adaptedIdea ||
      str(obj.selectedRefReason, 160),
    selectedRefIndex: track === "adapt_reference" ? clampedIdx : 0,
    selectedRefReason: str(obj.selectedRefReason, 180),
    ...(referenceEssence ? { referenceEssence } : {}),
    subjectScene,
    materialAndLight: str(obj.materialAndLight ?? obj.material, 320),
    copyPlacement: wantsText ? str(obj.copyPlacement, 280) : "",
    headline: wantsText ? headline : "",
    subhead: wantsText ? cleanCopy(obj.subhead, 28) : "",
    microText: wantsText
      ? strList(obj.microText, 5, 36)
          .map((t) => cleanCopy(t, 36))
          .filter(Boolean)
      : [],
    palette: str(obj.palette, 140),
    wantsText,
    device: track === "adapt_reference" ? "reference_craft" : "creative_concept",
  };
}

export function buildSelectionUserPrompt(input: SelectionPromptInput): string {
  const count = input.candidateMeta?.length ?? 0;
  const preferPersonal =
    input.referenceStrategy === "library_first" || input.referenceStrategy === "library_only";
  const metaLines = (input.candidateMeta ?? []).map((m, idx) => {
    const origin =
      m.origin === "personal-library"
        ? preferPersonal
          ? "【个人资产库优先】"
          : "个人资产库"
        : "公共灵感库";
    const densityLabel =
      m.density === "rich"
        ? "满幅丰富"
        : m.density === "moderate"
          ? "适中均衡"
          : m.density === "minimal"
            ? "极简留白"
            : "";
    const attrs = [
      m.style,
      densityLabel,
      m.tone === "dark" ? "深底" : m.tone === "light" ? "浅底" : "",
      m.paletteSummary,
    ]
      .filter(Boolean)
      .join(" · ");
    return `- 编号 ${idx + 1}（${origin}）：${m.title ? `《${m.title.slice(0, 26)}》` : "参考图"}${attrs ? ` [${attrs}]` : ""}`;
  });

  const libOnlyNote =
    input.referenceStrategy === "library_only"
      ? "策略约束：用户要求只参考个人资产库，只要候选可用就优先选入编号 1..N。"
      : "";
  const trackNote =
    input.trackHint === "concept"
      ? "路线提示：用户要求原创概念，请设 track=original_concept 且 selectedRefIndex=0。"
      : "";

  return [
    `用户原需求：${input.userPrompt.trim()}`,
    input.subjects && input.subjects.length > 0
      ? `必画真实核心主角（必须清晰可辨地出现在画面中）：${input.subjects.join("、")}`
      : "",
    `第 1 步创意方向：${input.creativeIdea.trim()}`,
    `画幅：${input.aspectRatio}`,
    input.pureNoText || !input.wantsText
      ? "文字模式：纯画面无字（headline/subhead/microText/copyPlacement 必须全部留空）。"
      : "文字模式：图字一体直出（必须准确保留用户要求的商业文案，字体层级清晰）。",
    input.brandPaletteHint ? `品牌色硬约束：${input.brandPaletteHint.trim()}` : "",
    input.userAssetCount > 0
      ? `用户已附带 ${input.userAssetCount} 张真实产品/品牌素材图（后续将作为图1..图${input.userAssetCount}传给生图模型），画面必须忠实呈现该真实主体。`
      : "",
    trackNote,
    count > 0 && input.contactSheet
      ? `已附带 1 张编号 1～${count} 的候选参考拼图：\n${metaLines.join("\n")}\n请善用跨品类借骨：先核对候选的视觉密度与氛围是否契合需求，再从编号 1..${count} 里挑出构图、光影、色彩能量或字图关系最契合的 1 张，并**严格顺着这张选中图的构图机位、光影打法、色彩张力和字图关系**落地新画面；如果全部候选的氛围密度与本次需求明显背道而驰，宁可设 selectedRefIndex=0 走原创，绝不硬选错图。${libOnlyNote ? `\n${libOnlyNote}` : ""}`
      : "本次无候选参考图，请走 original_concept（selectedRefIndex=0），直接基于创意方向写出完整高质感画面。",
    `严格按此 JSON 输出：\n${SELECTION_SCHEMA}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const SELECTION_TIMEOUT_MS = 55_000;

export async function runReferenceSelectionAndPrompt(
  input: SelectionPromptInput & {
    readonly runtime: AgentRuntime;
    readonly runModel: AgentRunModel;
    readonly botId: string;
    readonly spaceId: string;
    readonly userId: string;
    readonly traceId?: string | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly timeoutMs?: number | undefined;
  },
): Promise<PosterConceptCard | null> {
  const candidateCount = input.candidateMeta?.length ?? 0;
  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "visual-ref-select",
    instructions: SELECTION_SYSTEM,
    prompt: buildSelectionUserPrompt(input),
    ...(input.contactSheet ? { images: [input.contactSheet] } : {}),
    timeoutMs: input.timeoutMs ?? SELECTION_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  if (!raw) return null;
  return parseSelectionResult(
    raw,
    candidateCount,
    input.creativeIdea,
    !input.pureNoText && input.wantsText,
    input.subjects ?? [],
  );
}
