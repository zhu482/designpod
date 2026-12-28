import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import { inferNeedsHuman } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import type {
  CreativeSparkResult,
  PosterConceptCard,
  PosterReferenceEssence,
  PosterTrack,
  PosterTrackHint,
  ScoredReferenceItem,
} from "./poster-ideation.js";
import {
  runCreativeSpark,
  runHiResReferenceAdaptation,
  runOriginalConceptAuthoring,
  runReferenceJudge,
} from "./poster-ideation.js";
import {
  buildMergedBanList,
  collectPosterCopy,
  composePosterEditPrompt,
  composePosterImagePrompt,
  composeReferenceAdaptationPrompt,
} from "./poster-prompt.js";
import type { PosterQaMode } from "./poster-qa.js";
import { extractQuotedCopy } from "./poster-qa.js";
import type { PosterReference } from "./poster-references.js";
import {
  buildReferenceContactSheet,
  hydrateChosenReference,
  searchPosterReferences,
} from "./poster-references.js";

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
  readonly userTurnPrompt?: string | undefined;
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
  readonly allowedCopy?: readonly string[] | undefined;
  readonly concept?: PosterConceptCard | undefined;
  readonly referenceImage?: AgentInputImage | undefined;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
}

export interface DirectPosterPromptInput {
  readonly prompt: string;
  readonly userTurnPrompt?: string | undefined;
  readonly title?: string | undefined;
  readonly explicitAspectRatio?: string | undefined;
  readonly posterMode?: PosterMode | undefined;
  readonly posterTrack?: PosterTrackHint | undefined;
  readonly editMode?: PosterEditMode | undefined;
  readonly wantsCutout?: boolean | undefined;
  readonly designSystemMarkdown?: string | undefined;
  /** Number of user-supplied real assets already staged; they are sent first to the image model. */
  readonly userAssetCount?: number | undefined;
  /** Preloaded candidate images (bypassing gallery search, useful for user-supplied refs & tests). */
  readonly preloadedCandidates?: readonly PosterReference[] | undefined;
  readonly anchorImage?: AgentInputImage | undefined;
  readonly inspirationService?: LoomInspirationService | undefined;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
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
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly brief?: string | undefined;
  readonly spark?: CreativeSparkResult | undefined;
  readonly prompt: string;
  readonly aspectRatio?: string | undefined;
  readonly archetype?: PosterArchetype | undefined;
  readonly concept?: PosterConceptCard | undefined;
  /** Number of candidate references screened in the 2×3 contact sheet (up to 6). */
  readonly candidateRefCount?: number | undefined;
  /** Full 0–100 scored & ranked candidate diagnostics from Block 2 (reusable for multi-image output). */
  readonly rankedReferences?: readonly ScoredReferenceItem[] | undefined;
  /** Single chosen & hydrated reference image (0 or 1), appended after user assets. */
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

/**
 * Covers ALL 4 visual aesthetic domains (editorial posters/covers, product still-life/packaging/spaces,
 * fashion portraits/character IP, and illustrations/3D icons/textures) — not only posters!
 */
const VISUAL_CREATIVE_INTENT_RE =
  /(?:海报|poster|主视觉|key\s*visual|\bkv\b|宣传图|封面|banner|战报|喜报|里程碑图|小红书|公众号头图|展板|易拉宝|电影海报|音乐节|新品发布|广告大片|社媒图|开屏图|邀请函|产品图|产品摄影|静物|包装|礼盒|3d\s*图标|立体图标|图标|字效|艺术字|创意字体|盲盒|潮玩|吉祥物|ip\s*(?:形象|角色|公仔)|手办|插画|版画|时尚大片|人像大片|背景纹理|纹理图|画一[张只个幅]|生成一[张只个幅].*图|做一[张个幅].*图|设计一[张个只幅].*(?:图|图标|角色|海报|封面|包装))/i;

const CRAFT_DIMENSION_PATTERNS: readonly RegExp[] = [
  /(?:逆光|侧光|顶光|伦勃朗光|柔光箱|硬光|轮廓光|自然光|晨雾|黄昏光|霓虹光|影棚打光|rim\s*light|backlit|softbox|chiaroscuro|golden\s*hour|volumetric\s*light|studio\s*lighting)/i,
  /(?:广角|长焦|微距|俯拍|仰拍|特写|中景|景深|三分法|对称构图|居中构图|对角线构图|满幅|留白|负空间|35mm|50mm|85mm|105mm|macro|close-?up|low-?angle|bird'?s-?eye|symmetrical|negative\s*space|shallow\s*depth)/i,
  /(?:阳极氧化|磨砂|拉丝金属|哑光|岩彩|水墨|丝网印刷|版画|半调网点|纸纹|和纸|玻璃折射|冷凝水珠|陶瓷|油画|黏土|折纸|胶片颗粒|risograph|screen\s*print|halftone|anodized|brushed\s*metal|matte\s*paper|film\s*grain|frosted\s*glass|porcelain)/i,
  /(?:#[0-9a-f]{6}\b|黑曜石|暖钛铜|松墨绿|克莱因蓝|朱红|陶土|暖米白|低饱和|撞色|双色调|三色印刷|duotone|monochrome|terracotta|obsidian|ivory|crimson|emerald|palette)/i,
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

const ANAPHORIC_BRIEF_RE =
  /(?:刚才|上面|前面|上一步|方案\s*[1-9一二三四]|第[1-9一二三四]个|按这个|照这个|用这个|继续|再来一[张个幅]|换一[张个幅]|重来|重新生成)/i;

const CHOICE_OR_WORKFLOW_ACK_RE =
  /^(?:Selected choice\s+[^:\n]+:|(?:好的|可以|行|同意|确认|通过|开始|继续|按推荐|直接做|就这样|启动\s*Stage\s*\d|新建(?:独立)?项目))/i;

export function stripLoomTurnPrefixes(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(
      /^(?:\[(?:当前聚焦项目|聚焦项目|当前画布项目|当前聚焦画布卡片|聚焦画布卡片|旁问|画布上下文)[^\]]*\]\s*)+/g,
      "",
    )
    .trim();
}

function isDetailedVisualPrompt(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  const weightedLen = computeWeightedPromptLength(clean);
  let matchedDimensions = 0;
  for (const re of CRAFT_DIMENSION_PATTERNS) {
    if (re.test(clean)) matchedDimensions += 1;
  }
  return (
    (weightedLen >= 60 && matchedDimensions >= 2) || (weightedLen >= 140 && matchedDimensions >= 1)
  );
}

export function resolvePosterDirectorBrief(
  toolPrompt: string,
  userTurnPrompt?: string,
  title?: string,
): string {
  const cleanTool = toolPrompt.trim();
  const cleanUser = stripLoomTurnPrefixes(userTurnPrompt);
  if (!cleanUser) return cleanTool;
  // Interactive choice-button clicks and workflow confirmations are never visual briefs;
  // keep the agent's full detailed visual prompt intact without prepending or truncating it.
  if (CHOICE_OR_WORKFLOW_ACK_RE.test(cleanUser)) {
    return cleanTool;
  }

  if (isDetailedVisualPrompt(cleanTool) && !isDetailedVisualPrompt(cleanUser)) {
    if (
      !ANAPHORIC_BRIEF_RE.test(cleanUser) &&
      cleanUser.length >= 5 &&
      VISUAL_CREATIVE_INTENT_RE.test(cleanUser)
    ) {
      return cleanUser;
    }
    return title?.trim()
      ? `${cleanUser}（主题：${title.trim()}）\n补充上下文：${cleanTool.slice(0, 240)}`
      : `${cleanUser}\n补充上下文：${cleanTool.slice(0, 240)}`;
  }
  return cleanTool;
}

export function classifyPosterFastLane(
  prompt: string,
  options: PosterClassificationOptions = {},
): PosterFastLane {
  const cleanTool = prompt.trim();
  const cleanUser = stripLoomTurnPrefixes(options.userTurnPrompt);
  if (!cleanTool || options.forWebpage) return "none";

  if (
    options.posterMode === "bypass" ||
    EXPLICIT_BYPASS_RE.test(cleanTool) ||
    (cleanUser && EXPLICIT_BYPASS_RE.test(cleanUser))
  ) {
    return "bypass";
  }
  if (
    options.posterMode === "layered" ||
    LAYERED_PURE_RE.test(cleanTool) ||
    (cleanUser && LAYERED_PURE_RE.test(cleanUser))
  ) {
    return "layered-pure";
  }
  if (options.editMode === "refine" || options.editMode === "extend") {
    return "fast-director";
  }

  const isVisualCreative =
    options.posterMode === "direct" ||
    VISUAL_CREATIVE_INTENT_RE.test(cleanTool) ||
    (Boolean(cleanUser) && VISUAL_CREATIVE_INTENT_RE.test(cleanUser));
  if (!isVisualCreative) {
    return "none";
  }

  if (isDetailedVisualPrompt(cleanUser || cleanTool)) {
    return "bypass";
  }

  return "fast-director";
}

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
    } else if (/2\s*[:：]\s*3/i.test(text)) {
      aspectRatio = "2:3";
    } else if (/3\s*[:：]\s*2/i.test(text)) {
      aspectRatio = "3:2";
    } else if (/(?:1\s*[:：]\s*1|方图|专辑封面|九宫格|主图方|3d\s*图标|图标)/i.test(text)) {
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

const ARCHETYPE_FALLBACK_LOOK: Readonly<Record<PosterArchetype, string>> = {
  "object-hero": "100mm 中长焦商业棚拍，单一主体清晰呈现材质细节与真实接触影，一束侧逆光勾出轮廓",
  "typography-editorial":
    "以文字本身作为视觉主体，非对称网格构图，主标题字号远大于其它文字，哑光印刷质感",
  "cinematic-scene": "35mm 胶片纪实质感，真实自然光与薄雾形成纵深，借墙面或天空自然留出呼吸感",
  "concept-art": "锁定单一手工艺术媒介，围绕一个清晰的视觉隐喻展开，纸张肌理可见，色块干净",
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
  return `${base}。${look}${brandPaletteHint} 只用 2–3 个克制颜色，保留约三分之一干净留白，不加边框、徽章和水印。`;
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
 * Clean 3-Block Creative Visual Generation Director:
 *   Node 1: 0ms fast-lane classifier (bypass / refine / extend -> immediate exit)
 *   Block 1: Creative Spark (~2s pure text, low thinking) -> commercial & visual logic + 3 directions
 *            -> parallel 3×2 aesthetic search + composite into ONE numbered 2×3 contact sheet
 *   Block 2: Fast Multimodal Scored Evaluator (~3s, 1 contact sheet) -> concise pros/cons/howToUse
 *            + 0..100 ranking (top passing winner >= 65 hydrated via Step-2 `/v1/items/{id}/payload`)
 *   Block 3: Hi-res (1024px) Reference Adaptation (or Standalone Original when top < 65)
 *            -> deterministic prompt + single hi-res reference + `qaPlan` for P0 Sentinel.
 */
export async function directPosterPrompt(
  input: DirectPosterPromptInput,
): Promise<DirectPosterPromptResult> {
  const t0 = Date.now();
  const lane = classifyPosterFastLane(input.prompt, {
    posterMode: input.posterMode,
    editMode: input.editMode,
    hasAnchorImage: Boolean(input.anchorImage),
    userTurnPrompt: input.userTurnPrompt,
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

  const directorBrief = resolvePosterDirectorBrief(input.prompt, input.userTurnPrompt, input.title);
  const plan = inferPosterArchetypeAndPlan(directorBrief, input.explicitAspectRatio);
  const brandPaletteHint = brandPaletteHintFor(input.designSystemMarkdown, directorBrief);

  if (input.editMode) {
    return {
      lane,
      brief: directorBrief,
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
  const referenceStrategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const canRunLlm =
    Boolean(input.runtime) &&
    Boolean(input.runModel) &&
    (!process.env.VITEST || Boolean(input.enableInTests)) &&
    !input.signal?.aborted;

  if (!canRunLlm || !input.runtime || !input.runModel) {
    return {
      lane,
      referenceStrategy,
      brief: directorBrief,
      prompt: buildFallbackPrompt(
        directorBrief,
        plan,
        pureNoText,
        brandPaletteHint,
        Boolean(input.wantsCutout),
      ),
      aspectRatio: plan.aspectRatio,
      archetype: plan.archetype,
      candidateRefCount: 0,
      references: [],
      pureNoText,
      qaPlan: { mode: pureNoText ? "plate" : "full", expectedCopy: [] },
      usedIdeation: false,
      latencyMs: Date.now() - t0,
    };
  }

  // Beat 1: Pure-text Creative Spark (focused 100% on ingenuity & pure aesthetic search direction)
  const spark = await runCreativeSpark({
    runtime: input.runtime,
    runModel: input.runModel,
    botId: input.botId ?? "visual-director",
    spaceId: input.spaceId ?? "default",
    userId: input.userId ?? "default",
    traceId: input.traceId,
    signal: input.signal,
    userPrompt: directorBrief,
    explicitAspectRatio: input.explicitAspectRatio,
    pureNoText,
    brandPaletteHint,
    userAssetCount,
  });

  const resolvedAspect = input.explicitAspectRatio?.trim() || spark?.aspectHint || plan.aspectRatio;
  const wantsText = !pureNoText && (spark ? spark.wantsText : true);
  const creativeIdea = spark?.creativeIdea || directorBrief;

  // Beat 2: Search up to 6 pure-aesthetic candidates + composite ONE numbered 2×3 contact sheet
  const candidates: readonly PosterReference[] =
    input.posterTrack === "concept" || referenceStrategy === "off"
      ? []
      : input.preloadedCandidates
        ? input.preloadedCandidates.slice(0, 6)
        : await searchPosterReferences({
            inspirationService: input.inspirationService,
            personalAssetStore: input.personalAssetStore,
            referenceStrategy,
            aspectRatio: resolvedAspect,
            userPrompt: directorBrief,
            aestheticQuery: spark?.aestheticQuery,
            domain: spark?.domain,
            category: spark?.category,
            density: spark?.density,
            medium: spark?.medium,
            tone: spark?.tone,
            hue: spark?.hue,
            skeleton: spark?.skeleton,
            hasText: wantsText ? "yes" : "no",
            subjectMode:
              (spark?.domain ?? "editorial_poster") === "editorial_poster"
                ? inferNeedsHuman(directorBrief)
                  ? "human"
                  : "no_human"
                : undefined,
            referenceLanes: spark?.referenceLanes,
            negQuery: spark?.negQuery,
            excludeWords: spark?.excludeWords,
            archetype: plan.archetype,
            maxRefs: 6,
          });

  const contactSheet = candidates.length > 0 ? await buildReferenceContactSheet(candidates) : null;

  // Block 2: Fast Multimodal Scored Evaluator on the 2×3 contact sheet (ranked 0..100, pass >= 65)
  const judge =
    contactSheet && input.posterTrack !== "concept"
      ? await runReferenceJudge({
          runtime: input.runtime,
          runModel: input.runModel,
          botId: input.botId ?? "visual-director",
          spaceId: input.spaceId ?? "default",
          userId: input.userId ?? "default",
          traceId: input.traceId,
          signal: input.signal,
          userPrompt: directorBrief,
          goal: spark?.goal,
          toneAlignment: spark?.toneAlignment,
          subjects: spark?.subjects ?? [],
          visualProof: spark?.visualProof,
          aspectRatio: resolvedAspect,
          wantsText,
          userAssetCount,
          contactSheet,
          candidateMeta: candidates.map((c) => ({
            origin: c.origin,
            tone: c.tone,
            style: c.style,
          })),
          referenceStrategy,
        })
      : null;

  const rawChosen =
    judge && judge.selectedIndex >= 1 && judge.selectedIndex <= candidates.length
      ? candidates[judge.selectedIndex - 1]
      : undefined;

  // Hydrate ONLY the single chosen winner BEFORE Block 3 so Block 3 sees the crisp 1024px original
  // + 9B pre-extracted skeleton (`dnaZh`, `rawObject`, palette) and logs clean DPO pick telemetry.
  const chosenRef = rawChosen
    ? await hydrateChosenReference(input.inspirationService, rawChosen)
    : undefined;

  // Block 3: Universal Zero-Patch Reference Adaptation OR Standalone Original Authoring
  const winningRank =
    judge && judge.selectedIndex >= 1
      ? judge.ranked.find((r) => r.index === judge.selectedIndex)
      : undefined;

  const concept: PosterConceptCard | null = chosenRef
    ? await runHiResReferenceAdaptation({
        runtime: input.runtime,
        runModel: input.runModel,
        botId: input.botId ?? "visual-director",
        spaceId: input.spaceId ?? "default",
        userId: input.userId ?? "default",
        traceId: input.traceId,
        signal: input.signal,
        userPrompt: directorBrief,
        aspectRatio: resolvedAspect,
        pureNoText,
        wantsText,
        goal: spark?.goal,
        toneAlignment: spark?.toneAlignment,
        subjects: spark?.subjects ?? [],
        visualProof: spark?.visualProof,
        brandPaletteHint,
        userAssetCount,
        selectedRefIndex: judge!.selectedIndex,
        selectedRefReason: judge!.reason,
        judgePros: winningRank?.pros,
        judgeCons: winningRank?.cons,
        howToUse: judge!.howToUse,
        chosenRef,
      })
    : await runOriginalConceptAuthoring({
        runtime: input.runtime,
        runModel: input.runModel,
        botId: input.botId ?? "visual-director",
        spaceId: input.spaceId ?? "default",
        userId: input.userId ?? "default",
        traceId: input.traceId,
        signal: input.signal,
        userPrompt: directorBrief,
        aspectRatio: resolvedAspect,
        pureNoText,
        wantsText,
        goal: spark?.goal,
        toneAlignment: spark?.toneAlignment,
        subjects: spark?.subjects ?? [],
        visualProof: spark?.visualProof,
        clicheToAvoid: spark?.clicheToAvoid,
        creativeIdea,
        brandPaletteHint,
        userAssetCount,
        judgeReason: judge?.reason,
      });

  if (!concept) {
    return {
      lane,
      referenceStrategy,
      brief: directorBrief,
      ...(spark ? { spark } : {}),
      prompt: buildFallbackPrompt(
        directorBrief,
        { ...plan, aspectRatio: resolvedAspect },
        pureNoText,
        brandPaletteHint,
        Boolean(input.wantsCutout),
      ),
      aspectRatio: resolvedAspect,
      archetype: plan.archetype,
      candidateRefCount: candidates.length,
      references: [],
      pureNoText,
      qaPlan: { mode: pureNoText ? "plate" : "full", expectedCopy: [] },
      usedIdeation: false,
      latencyMs: Date.now() - t0,
    };
  }

  const track: PosterTrack = chosenRef ? "adapt_reference" : "original_concept";
  const references = chosenRef ? [chosenRef] : [];

  const promptCtx = {
    aspectRatio: resolvedAspect,
    pureNoText,
    wantsCutout: Boolean(input.wantsCutout),
    brandPaletteHint,
    userAssetCount,
    referenceCount: references.length,
    ...(chosenRef ? { chosenRef } : {}),
  };

  const prompt =
    track === "adapt_reference"
      ? composeReferenceAdaptationPrompt(concept, promptCtx)
      : composePosterImagePrompt(concept, promptCtx);

  const effectiveNoText = pureNoText || !concept.wantsText;
  const plannedCopy = effectiveNoText
    ? { headline: "", subhead: "", micro: [], all: [] }
    : collectPosterCopy(concept);
  const commercialFactMicro = plannedCopy.micro.filter(
    (m) => /[\d¥￥$%折元]/.test(m) || directorBrief.includes(m),
  );
  const expectedCopy = effectiveNoText
    ? []
    : [
        ...new Set(
          [
            ...extractQuotedCopy(directorBrief),
            plannedCopy.headline,
            plannedCopy.subhead,
            ...commercialFactMicro,
          ].filter(Boolean),
        ),
      ];
  const allowedCopy = effectiveNoText ? [] : [...new Set([...expectedCopy, ...plannedCopy.all])];

  // Merge cloud `rawObject` into QA forbidden list so P0 Sentinel catches any leaked source objects!
  const mergedForbidden = chosenRef ? buildMergedBanList(concept, chosenRef) : [];
  const qaReferenceEssence: PosterReferenceEssence | undefined =
    track === "adapt_reference"
      ? {
          borrowFromRef: concept.referenceEssence?.borrowFromRef ?? "",
          banFromRef: concept.referenceEssence?.banFromRef ?? "",
          forbiddenFromRef: mergedForbidden,
        }
      : undefined;

  return {
    lane,
    track,
    referenceStrategy,
    brief: directorBrief,
    ...(spark ? { spark } : {}),
    prompt,
    aspectRatio: resolvedAspect,
    archetype: plan.archetype,
    concept,
    candidateRefCount: candidates.length,
    ...(judge?.ranked.length ? { rankedReferences: judge.ranked } : {}),
    references,
    pureNoText: effectiveNoText,
    qaPlan: {
      mode: effectiveNoText ? "plate" : "full",
      track,
      expectedCopy,
      ...(allowedCopy.length > 0 ? { allowedCopy } : {}),
      concept,
      ...(chosenRef ? { referenceImage: chosenRef.image } : {}),
      ...(qaReferenceEssence ? { referenceEssence: qaReferenceEssence } : {}),
    },
    usedIdeation: true,
    latencyMs: Date.now() - t0,
  };
}
