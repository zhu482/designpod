import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import {
  type PosterConceptCard,
  type PosterReferenceEssence,
  type PosterTrack,
  type PosterTrackHint,
  primingCasesForPrompt,
  runPosterIdeation,
} from "./poster-ideation.js";
import {
  collectPosterCopy,
  composePosterEditPrompt,
  composePosterImagePrompt,
  composeReferenceAdaptationPrompt,
} from "./poster-prompt.js";
import { extractQuotedCopy, type PosterQaMode } from "./poster-qa.js";
import { type PosterReference, searchPosterReferences } from "./poster-references.js";

export type PosterFastLane = "bypass" | "fast-director" | "layered-pure" | "none";
export type PosterArchetype =
  | "object-hero"
  | "typography-editorial"
  | "cinematic-scene"
  | "concept-art";
export type PosterEditMode = "refine" | "extend";
export type PosterMode = "auto" | "direct" | "bypass" | "layered";

export interface PosterClassificationOptions {
  readonly posterMode?: PosterMode | undefined;
  readonly editMode?: PosterEditMode | undefined;
  readonly forWebpage?: boolean | undefined;
  readonly hasAnchorImage?: boolean | undefined;
}

export interface PosterVisualPlan {
  readonly archetype: PosterArchetype;
  readonly aspectRatio: string;
}

/** What the post-generation QA should check for this request (`null` = nothing worth checking). */
export interface PosterQaPlan {
  readonly mode: PosterQaMode;
  readonly track?: PosterTrack | undefined;
  readonly expectedCopy: readonly string[];
  readonly concept?: PosterConceptCard | undefined;
  readonly referenceImage?: AgentInputImage | undefined;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
}

export interface DirectPosterPromptInput {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly explicitAspectRatio?: string | undefined;
  readonly posterMode?: PosterMode | undefined;
  readonly posterTrack?: PosterTrackHint | undefined;
  readonly editMode?: PosterEditMode | undefined;
  readonly wantsCutout?: boolean | undefined;
  readonly designSystemMarkdown?: string | undefined;
  /** Number of user-supplied real assets already staged; they are sent first to the image model. */
  readonly userAssetCount?: number | undefined;
  /** Preloaded candidate posters (bypassing gallery search, useful for user-supplied refs & tests). */
  readonly preloadedCandidates?: readonly PosterReference[] | undefined;
  readonly anchorImage?: AgentInputImage | undefined;
  readonly inspirationService?: LoomInspirationService | undefined;
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId?: string | undefined;
  readonly spaceId?: string | undefined;
  readonly userId?: string | undefined;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly enableInTests?: boolean | undefined;
}

export interface DirectPosterPromptResult {
  readonly lane: PosterFastLane;
  readonly track?: PosterTrack | undefined;
  readonly prompt: string;
  readonly aspectRatio?: string | undefined;
  readonly archetype?: PosterArchetype | undefined;
  /** Concept card from the ideation/routing stage (absent on bypass / edit / fallback). */
  readonly concept?: PosterConceptCard | undefined;
  /** Number of candidate posters screened by ideation before selecting 1 (or 0). */
  readonly candidateRefCount?: number | undefined;
  /** Single chosen reference poster (0 or 1), to be appended after user assets in the image list. */
  readonly references: readonly PosterReference[];
  readonly pureNoText: boolean;
  readonly qaPlan: PosterQaPlan | null;
  readonly usedIdeation: boolean;
  readonly latencyMs: number;
}

const EXPLICIT_BYPASS_RE =
  /(?:按我写的直接生|原样生成|不要改提示词|别改我的提示词|直接按原文|literal\s*prompt|verbatim\s*prompt|do\s*not\s*rewrite)/i;

const LAYERED_PURE_RE =
  /(?:纯图模式|只要纯图|无字底图|不要文字|不要字|无文字海报|纯背景图|透明抠图|抠图底图|可编辑文字|分层海报|留白自己加字|no\s*text|text-?free|clean\s*plate|layered\s*poster|cutout\s*only)/i;

const POSTER_INTENT_RE =
  /(?:海报|poster|主视觉|key\s*visual|\bkv\b|宣传图|封面|banner|战报|喜报|里程碑图|小红书|公众号头图|展板|易拉宝|电影海报|音乐节|新品发布|广告大片|社媒图|开屏图|邀请函)/i;

// Concrete craft dimensions that indicate the user ALREADY wrote a detailed art-directed prompt
const CRAFT_DIMENSION_PATTERNS: readonly RegExp[] = [
  // Lighting / atmosphere
  /(?:逆光|侧光|顶光|伦勃朗光|柔光箱|硬光|轮廓光|自然光|晨雾|黄昏光|霓虹光|影棚打光|rim\s*light|backlit|softbox|chiaroscuro|golden\s*hour|volumetric\s*light|studio\s*lighting)/i,
  // Camera / composition / framing
  /(?:广角|长焦|微距|俯拍|仰拍|特写|中景|景深|三分法|对称构图|居中构图|对角线构图|满幅|留白|负空间|35mm|50mm|85mm|105mm|macro|close-?up|low-?angle|bird'?s-?eye|symmetrical|negative\s*space|shallow\s*depth)/i,
  // Material / medium / surface texture
  /(?:阳极氧化|磨砂|拉丝金属|哑光|岩彩|水墨|丝网印刷|版画|半调网点|纸纹|和纸|玻璃折射|冷凝水珠|陶瓷|油画|黏土|折纸|胶片颗粒|risograph|screen\s*print|halftone|anodized|brushed\s*metal|matte\s*paper|film\s*grain|frosted\s*glass|porcelain)/i,
  // Explicit palette / hex colors
  /(?:#[0-9a-f]{6}\b|黑曜石|暖钛铜|松墨绿|克莱因蓝|朱红|陶土|暖米白|低饱和|撞色|双色调|三色印刷|duotone|monochrome|terracotta|obsidian|ivory|crimson|emerald|palette)/i,
  // Explicit typography / quoted copy craft
  /(?:[“"「][^”"」]{2,24}[”"」]|宋体|黑体|书法字|手写体|衬线体|无衬线|立体字|金属字|液态字|typography|serif|sans-?serif|lettering|calligraphy)/i,
];

function computeWeightedPromptLength(text: string): number {
  let score = 0;
  for (const ch of text.trim()) {
    if (/[\u4e00-\u9fff]/.test(ch)) score += 1.4;
    else if (/\S/.test(ch)) score += 0.55;
  }
  return Math.round(score);
}

/**
 * Millisecond local router deciding whether a media request should:
 * - `"bypass"` (0ms overhead, pass user's detailed prompt verbatim),
 * - `"layered-pure"` (text-free plate / cutout for editable typography),
 * - `"fast-director"` (short poster/KV brief -> 1 fast multimodal look-and-elevate pass),
 * - `"none"` (ordinary non-poster image; skip poster director).
 */
export function classifyPosterFastLane(
  prompt: string,
  options: PosterClassificationOptions = {},
): PosterFastLane {
  const clean = prompt.trim();
  if (!clean || options.forWebpage) return "none";

  if (options.posterMode === "bypass" || EXPLICIT_BYPASS_RE.test(clean)) {
    return "bypass";
  }
  if (options.posterMode === "layered" || LAYERED_PURE_RE.test(clean)) {
    return "layered-pure";
  }
  if (options.editMode === "refine" || options.editMode === "extend") {
    return "fast-director";
  }

  const isPosterLike = options.posterMode === "direct" || POSTER_INTENT_RE.test(clean);
  if (!isPosterLike) {
    return "none";
  }

  // Zero-friction bypass when the user already wrote a rich, detailed visual prompt
  const weightedLen = computeWeightedPromptLength(clean);
  let matchedDimensions = 0;
  for (const re of CRAFT_DIMENSION_PATTERNS) {
    if (re.test(clean)) matchedDimensions += 1;
  }
  if ((weightedLen >= 60 && matchedDimensions >= 2) || weightedLen >= 115) {
    return "bypass";
  }

  return "fast-director";
}
/**
 * Infers aspect ratio and the coarse archetype (the archetype is only used for the clean fallback
 * look when ideation is unavailable).
 */
export function inferPosterArchetypeAndPlan(
  prompt: string,
  explicitAspectRatio?: string,
): PosterVisualPlan {
  const text = prompt.trim();

  let aspectRatio = explicitAspectRatio?.trim() || "";
  if (!aspectRatio) {
    if (/(?:21\s*[:：]\s*9|超宽横幅|宽银幕)/i.test(text)) aspectRatio = "21:9";
    else if (/(?:16\s*[:：]\s*9|横版|公众号|头图|大屏|banner|横幅|发布会大屏)/i.test(text)) {
      aspectRatio = "16:9";
    } else if (/(?:9\s*[:：]\s*16|朋友圈|快拍|手机开屏|全屏竖版|手机壁纸)/i.test(text)) {
      aspectRatio = "9:16";
    } else if (/(?:1\s*[:：]\s*1|方图|专辑封面|九宫格|主图方)/i.test(text)) {
      aspectRatio = "1:1";
    } else {
      aspectRatio = "3:4";
    }
  }

  let archetype: PosterArchetype = "object-hero";
  if (
    /(?:国风|水墨|岩彩|敦煌|新中式|版画|丝网印刷|mondo|risograph|插画|漫画|潮玩|盲盒|ip|吉祥物|黏土|纸艺|折纸|超现实|视觉隐喻|手绘|节气|中秋|春节|端午)/i.test(
      text,
    )
  ) {
    archetype = "concept-art";
  } else if (
    /(?:展览|美术馆展|画展|论坛|峰会|音乐节|演出|讲座|招聘|宣言|战报|喜报|融资|里程碑|数据海报|瑞士网格|字体海报|大字海报|发布会邀请|倒计时)/i.test(
      text,
    )
  ) {
    archetype = "typography-editorial";
  } else if (
    // Explicit commercial products win over place names (e.g. "京都抹茶新品海报").
    !/(?:新品|包装|瓶身|铝罐|易拉罐|冷萃|汽水|茶饮|咖啡豆|香水|香氛|护肤|精华|口红|耳机|音箱|手机|相机|主机|硬件|汽车|电动车|手表|腕表|球鞋|礼盒|单品|电商主图|product|bottle|packaging)/i.test(
      text,
    ) &&
    /(?:电影|剧集|文旅|建筑|酒店|民宿|空间|森林|山谷|海边|京都|旅行|时尚大片|人像|模特|杂志封面|咖啡馆|餐厅|街头|氛围|城市夜景)/i.test(
      text,
    )
  ) {
    archetype = "cinematic-scene";
  }
  return { archetype, aspectRatio };
}

/** Clean, label-free look used only when ideation is unavailable or times out. */
const ARCHETYPE_FALLBACK_LOOK: Readonly<Record<PosterArchetype, string>> = {
  "object-hero":
    "100mm 中长焦商业棚拍，单一主体占画幅约一半，清晰呈现材质细节与真实接触影，一束侧逆光勾出轮廓",
  "typography-editorial":
    "以文字本身作为视觉主体，非对称网格构图，主标题字号远大于其它文字，哑光印刷质感",
  "cinematic-scene":
    "35mm 胶片纪实质感，真实自然光与薄雾形成纵深，借墙面或天空自然留出标题空间",
  "concept-art":
    "锁定单一手工艺术媒介，围绕一个清晰的视觉隐喻展开，纸张肌理可见，色块干净",
};

function buildFallbackPrompt(
  userPrompt: string,
  plan: PosterVisualPlan,
  pureNoText: boolean,
  brandPaletteHint: string,
  wantsCutout: boolean,
): string {
  const base = userPrompt.trim();
  const look = ARCHETYPE_FALLBACK_LOOK[plan.archetype];
  if (pureNoText) {
    const clause = wantsCutout
      ? "主体居中完整悬浮在纯净均匀单色影棚背景中，轮廓边缘清晰利落、无地面杂乱投影，便于透明抠图。"
      : "画面保留 35% 以上干净低纹理负空间作为标题安全区。";
    return `${base}。${look}${brandPaletteHint} ${clause} 画面内严格零文字、零字母、零数字、零水印。`;
  }
  return `${base}。${look}${brandPaletteHint} 只用 2–3 个克制颜色，保留约三分之一干净留白；画面文字只保留一个短主标题与至多一句极短副标，不加边框、徽章和水印。`;
}

function brandPaletteHintFor(markdown: string | undefined, prompt: string): string {
  if (!markdown?.trim()) return "";
  try {
    const dna = extractDesignSystemMediaDna(markdown, prompt);
    const parts = [
      dna.groundHex ? `主底色 ${dna.groundHex}` : "",
      dna.accentHexes.length > 0 ? `品牌强调色 ${dna.accentHexes.slice(0, 2).join("、")}` : "",
      dna.moodSummary ? `色盘气质：${dna.moodSummary}` : "",
    ].filter(Boolean);
    return parts.length > 0 ? ` 品牌视觉锁死：${parts.join("，")}。` : "";
  } catch {
    return "";
  }
}

function quotedCopyQaPlan(prompt: string): PosterQaPlan | null {
  const expectedCopy = extractQuotedCopy(prompt);
  return expectedCopy.length > 0 ? { mode: "text-only", expectedCopy } : null;
}

/**
 * Poster direct-generation router.
 * - bypass / none: prompt untouched (0 s). Bypass still gets a text-only QA when it quotes copy.
 * - refine / extend: deterministic edit instruction against the anchor image.
 * - fast-director / layered-pure: ideation → live reference search → deterministic prompt assembly.
 */
export async function directPosterPrompt(
  input: DirectPosterPromptInput,
): Promise<DirectPosterPromptResult> {
  const t0 = Date.now();
  const lane = classifyPosterFastLane(input.prompt, {
    posterMode: input.posterMode,
    editMode: input.editMode,
    hasAnchorImage: Boolean(input.anchorImage),
  });

  if (lane === "none" || lane === "bypass") {
    return {
      lane,
      prompt: input.prompt.trim(),
      ...(input.explicitAspectRatio ? { aspectRatio: input.explicitAspectRatio } : {}),
      references: [],
      pureNoText: false,
      qaPlan: lane === "bypass" ? quotedCopyQaPlan(input.prompt) : null,
      usedIdeation: false,
      latencyMs: Date.now() - t0,
    };
  }

  const plan = inferPosterArchetypeAndPlan(input.prompt, input.explicitAspectRatio);
  const brandPaletteHint = brandPaletteHintFor(input.designSystemMarkdown, input.prompt);

  if (input.editMode) {
    return {
      lane,
      prompt: composePosterEditPrompt({
        mode: input.editMode,
        userPrompt: input.prompt,
        aspectRatio: plan.aspectRatio,
        brandPaletteHint,
      }),
      aspectRatio: plan.aspectRatio,
      archetype: plan.archetype,
      references: [],
      pureNoText: false,
      qaPlan: quotedCopyQaPlan(input.prompt),
      usedIdeation: false,
      latencyMs: Date.now() - t0,
    };
  }

  const pureNoText = lane === "layered-pure";
  const userAssetCount = input.userAssetCount ?? 0;
  const canRunLlm =
    Boolean(input.runtime) &&
    Boolean(input.runModel) &&
    (!process.env.VITEST || Boolean(input.enableInTests)) &&
    !input.signal?.aborted;

  const candidates: readonly PosterReference[] = !canRunLlm
    ? []
    : input.posterTrack === "concept"
      ? []
      : input.preloadedCandidates
        ? input.preloadedCandidates.slice(0, 3)
        : await searchPosterReferences({
            inspirationService: input.inspirationService,
            aspectRatio: plan.aspectRatio,
            userPrompt: input.prompt,
            archetype: plan.archetype,
            maxRefs: 3,
          });

  const concept =
    canRunLlm && input.runtime && input.runModel
      ? await runPosterIdeation({
          runtime: input.runtime,
          runModel: input.runModel,
          botId: input.botId ?? "poster-director",
          spaceId: input.spaceId ?? "default",
          userId: input.userId ?? "default",
          traceId: input.traceId,
          signal: input.signal,
          userPrompt: input.prompt,
          aspectRatio: plan.aspectRatio,
          pureNoText,
          brandPaletteHint,
          userAssetCount,
          cases: primingCasesForPrompt(input.prompt),
          ...(input.posterTrack ? { trackHint: input.posterTrack } : {}),
          ...(candidates.length > 0
            ? {
                candidateImages: candidates.map((c, idx) => ({
                  ...c.image,
                  name: `candidate-ref-${idx + 1}.jpg`,
                })),
              }
            : {}),
        })
      : null;

  if (!concept) {
    return {
      lane,
      prompt: buildFallbackPrompt(
        input.prompt,
        plan,
        pureNoText,
        brandPaletteHint,
        Boolean(input.wantsCutout),
      ),
      aspectRatio: plan.aspectRatio,
      archetype: plan.archetype,
      candidateRefCount: candidates.length,
      references: [],
      pureNoText,
      qaPlan: { mode: pureNoText ? "plate" : "full", expectedCopy: [] },
      usedIdeation: false,
      latencyMs: Date.now() - t0,
    };
  }

  const chosenRef =
    concept.track === "adapt_reference" &&
    concept.selectedRefIndex >= 1 &&
    concept.selectedRefIndex <= candidates.length
      ? candidates[concept.selectedRefIndex - 1]
      : undefined;

  const track: PosterTrack = chosenRef ? "adapt_reference" : "original_concept";
  const references = chosenRef ? [chosenRef] : [];

  const promptCtx = {
    aspectRatio: plan.aspectRatio,
    pureNoText,
    wantsCutout: Boolean(input.wantsCutout),
    brandPaletteHint,
    userAssetCount,
    referenceCount: references.length,
  };

  const prompt =
    track === "adapt_reference"
      ? composeReferenceAdaptationPrompt(concept, promptCtx)
      : composePosterImagePrompt(concept, promptCtx);

  const expectedCopy = pureNoText ? [] : collectPosterCopy(concept).all;

  return {
    lane,
    track,
    prompt,
    aspectRatio: plan.aspectRatio,
    archetype: plan.archetype,
    concept,
    candidateRefCount: candidates.length,
    references,
    pureNoText,
    qaPlan: {
      mode: pureNoText ? "plate" : "full",
      track,
      expectedCopy,
      concept,
      ...(chosenRef ? { referenceImage: chosenRef.image } : {}),
      ...(track === "adapt_reference" && concept.referenceEssence
        ? { referenceEssence: concept.referenceEssence }
        : {}),
    },
    usedIdeation: true,
    latencyMs: Date.now() - t0,
  };
}
