/**
 * Unified L2+L3 Presentation (PPT) Preparation Pipeline shared by Chat (`run-tools-loom-artifact.ts`)
 * and Canvas Jobs (`loom-canvas-artifact-jobs.ts`):
 *
 *   L1: Deterministic routing (`routeL1PresentationEntry`) locks polarity, semantic query & milestone gate.
 *   L2 (PARALLEL):
 *     - Track A: Single frozen titles-first `planSlideOutline` LLM call
 *     - Track B: Real semantic recall of 2–3 topic-matched style anchors (personal -> 1,079 slides)
 *                -> live vision synthesis of bespoke `Deck DESIGN.md`
 *   L3 (0ms LLM-free):
 *     - Direct per-slide layout/dataviz reference matching (1,079 slides + 966 dataviz)
 *     - Tier-1 0ms personal real-photo/logo direct-fill + non-blocking per-slide AI image promises
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import {
  buildSlideSemanticQuery,
  searchUnifiedReferences,
} from "@designpod/studio-engine/inspiration/unified-reference-search";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import type {
  inferDeckReadingMode,
  L1PresentationRouteDecision,
  LoomMediaCapabilities,
  LoomMediaTierPreference,
} from "@designpod/studio-engine/web-design";
import {
  buildArtDirectedImagePrompt,
  routeL1PresentationEntry,
} from "@designpod/studio-engine/web-design";
import { detectImageMimeType } from "../../../media/image-mime-type.js";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type {
  ArtifactImageSpec,
  StreamingHtmlArtifactMediaHost,
} from "./artifact-generation-engine.js";
import { encodeWorkspaceFileUrl } from "./artifact-generation-engine.js";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import type {
  ProcessArtifactRole,
  ProcessMilestonePayload,
  TargetUpstreamProcessState,
} from "./canvas-process-artifacts.js";
import {
  buildFallbackDeckDesignMarkdown,
  deckSpecPathFor,
  inferDeckAestheticAndTone,
  loadNormalizedLibraryImage,
  MAX_STYLE_ANCHOR_IMAGES,
  recallDeckStyleAnchors,
  synthesizeDeckDesignMarkdown,
  tryPersistDeckDesign,
  tryReadPersistedDeckDesign,
} from "./deck-design-synthesis.js";
import { buildSlideDatavizSearchQuery } from "./deck-svg-precision.js";
import type { GeneratedImageSurfaceReport } from "./image-surface-probe.js";
import { extractVerifiedCutoutPng, inspectGeneratedImageSurface } from "./image-surface-probe.js";
import type { CanonicalDeckAesthetic, SlideOutline, SlideOutlineSlide } from "./slide-outline.js";
import {
  formatDeckBlueprintMarkdown,
  formatSlideOutlineBlock,
  parseDeckBlueprintMarkdown,
  planSlideOutline,
  resolveMaxImageSlidesForDeck,
} from "./slide-outline.js";
import type { PersonalVisualAssetCandidate } from "./streaming-image-slots.js";
import { matchPersonalAssetForImageSlot } from "./streaming-image-slots.js";

export { buildFallbackDeckDesignMarkdown, inferDeckAestheticAndTone };

const MAX_STRUCTURE_REF_IMAGES = 16;

export interface ComplexSlideStructureRef {
  readonly slideNumber: number;
  readonly role: SlideOutlineSlide["role"];
  readonly title: string;
  readonly sourceKind: "dataviz" | "slides";
  readonly item: WebInspirationItem;
}

export interface PresentationPipelineResult {
  readonly l1Route?: L1PresentationRouteDecision | undefined;
  readonly deckMode: ReturnType<typeof inferDeckReadingMode>;
  readonly deckAesthetic: CanonicalDeckAesthetic;
  readonly deckTone: "light" | "dark";
  readonly slideOutline?: SlideOutline | undefined;
  readonly slideOutlineBlock?: string | undefined;
  readonly deckDesignSystem?:
    | {
        readonly name: string;
        readonly markdown: string;
        readonly persistedPath?: string | undefined;
      }
    | undefined;
  readonly styleAnchorImages: readonly AgentInputImage[];
  readonly structureRefImages: readonly AgentInputImage[];
  readonly structureBlueprints?: ReadonlyMap<number, string> | undefined;
  readonly structureRefImageBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly structureRefMetaBySlide?: ReadonlyMap<number, ComplexSlideStructureRef> | undefined;
  readonly imageSlotBySlide?: ReadonlyMap<number, string> | undefined;
  /** Non-blocking per-slide image readiness promises so Slide 1 & non-image slides never wait globally. */
  readonly imagePromiseBySlide?: ReadonlyMap<number, Promise<void>> | undefined;
  readonly resolvedImageVisualsBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly resolvedImageInspectionsBySlide?:
    | ReadonlyMap<number, GeneratedImageSurfaceReport>
    | undefined;
  readonly referenceTurnImages: readonly AgentInputImage[];
  readonly promptContextBlock?: string | undefined;
  readonly earlyImageSpecs: readonly ArtifactImageSpec[];
  readonly earlyImagePromise: Promise<void>;
  readonly earlyLaunchedTasks: ReadonlyArray<{
    readonly spec: ArtifactImageSpec;
    readonly taskId: string;
  }>;
  readonly personalDirectFilledCount?: number | undefined;
  readonly styleAnchorCount: number;
  readonly styleAnchorOrigins?: readonly ReferenceOrigin[] | undefined;
  readonly structureRefCount: number;
}

export interface PreparePresentationDeckInput {
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly slides?: number | undefined;
  readonly existingContent?: string | undefined;
  readonly editMode?: string | undefined;
  readonly designBrief?: string | undefined;
  readonly explicitDesignSystem?: { readonly name: string; readonly markdown: string } | undefined;
  readonly explicitReferenceImages?: readonly AgentInputImage[] | undefined;
  readonly allowVisionInput?: boolean | undefined;
  readonly inspirationService?: LoomInspirationService | undefined;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  /** Tier-1 personal library real photos / brand logos eligible for 0ms direct slot fill. */
  readonly personalVisualAssets?: readonly PersonalVisualAssetCandidate[] | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly workspacePath?: string | undefined;
  readonly outputPath?: string | undefined;
  readonly mediaHost?: StreamingHtmlArtifactMediaHost | undefined;
  readonly mediaCapabilities?: Partial<LoomMediaCapabilities> | undefined;
  readonly effectiveMediaTier?: LoomMediaTierPreference | undefined;
  readonly resolvedImages?: Map<string, string> | undefined;
  readonly onImageSlotReady?: (slot: {
    readonly slot: string;
    readonly url: string;
  }) => void | Promise<void>;
  readonly onProgress?: (statusText: string) => void | Promise<void>;
  /** Live upstream process-artifact inspection result (user edits / locked inputs). */
  readonly upstreamProcessState?: TargetUpstreamProcessState | undefined;
  /** Emits incremental process milestones (insight, moodboard, design-spec, blueprint) onto canvas. */
  readonly onProcessMilestone?:
    | ((milestone: ProcessMilestonePayload) => Promise<{ readonly nodeId?: string } | undefined>)
    | undefined;
  /** When true, surfaces process milestones for plan-only checkpoint review. */
  readonly requirePlanForPause?: boolean | undefined;
  /** When true, skips the existingContent fast-return so upstream user modifications drive full replan/regeneration. */
  readonly forceFullPipeline?: boolean | undefined;
  /** When true, preserves unchanged sibling upstream cards cleanly during causal partial regeneration or checkpoint resume. */
  readonly preserveUnchangedUpstream?: boolean | undefined;
  /** When true, skips launching background image generation (used for plan-only checkpoint stops). */
  readonly skipEarlyImages?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Keep unit tests fast unless explicitly enabled. */
  readonly enableOutlineInTests?: boolean | undefined;
  /** Enable Track B vision synthesis LLM calls under Vitest when testing the full pipeline. */
  readonly enablePipelineLlmInTests?: boolean | undefined;
}

export function classifyDatavizCategory(slide: SlideOutlineSlide): string {
  const hint = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""} ${slide.items.map((i) => `${i.label} ${i.detail}`).join(" ")}`;
  if (/桑基|漏斗|转化|流失|sankey|funnel/i.test(hint)) return "桑基 / 漏斗图";
  if (/雷达|极坐标|多维能力|radar|polar/i.test(hint)) return "雷达 / 极坐标";
  if (/环形|饼图|预算结构|营收结构|占比|份额|分配|donut|pie|share/i.test(hint)) {
    return "环形 / 饼图";
  }
  if (/仪表盘|复购|达成|进度|里程碑进度|gauge|progress|roi/i.test(hint)) {
    return "进度条 / 仪表盘";
  }
  if (
    slide.archetype === "matrix-2x2" ||
    /象限|二维坐标|风味坐标|定位矩阵|散点|气泡|scatter|quadrant|positioning/i.test(hint)
  ) {
    return "散点 / 气泡图";
  }
  if (/热力|矩阵对照|风险矩阵|heatmap|matrix/i.test(hint)) return "热力 / 矩阵图";
  if (
    slide.archetype === "layered-stack" ||
    slide.archetype === "hub-spoke" ||
    /架构|拓扑|零拷贝|内存池|分层|系统链路|泳道|流程图|工作流|architecture|topology|flow/i.test(
      hint,
    )
  ) {
    return "架构与流程图";
  }
  if (
    slide.role === "trend" ||
    /折线|趋势|曲线|面积|增长轨迹|七季度|季度变化|line|area|trend/i.test(hint)
  ) {
    return "折线 / 面积图";
  }
  if (
    /哑铃|延迟|吞吐|降本|实测对比|柱状|条形|对比图|benchmark|latency|throughput|bar|dumbbell|vs/i.test(
      hint,
    )
  ) {
    return "柱状 / 条形图";
  }
  return "柱状 / 条形图";
}

/**
 * Maps every slide onto the matching category of our 1,079-item slides library or 966-item
 * dataviz library so L4 per-slide authors get direct high-craft visual references with 0 LLM cost.
 */
export function classifySlideLayoutReference(slide: SlideOutlineSlide): {
  readonly sourceKind: "dataviz" | "slides";
  readonly category?: string;
  readonly query: string;
} {
  const hint = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
  if (slide.role === "cover" || slide.role === "section") {
    return {
      sourceKind: "slides",
      category: "封面 / 章节过渡",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.archetype === "timeline-rail" ||
    /时间轴|路线图|演进|里程碑|阶段推进|十年|灭六国|统一进程|覆亡|崩塌|崩解|前\d{3}|timeline|roadmap/i.test(
      hint,
    )
  ) {
    return {
      sourceKind: "slides",
      category: "路线图 / 时间轴",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "trend" ||
    slide.archetype === "chart-focus" ||
    /折线|柱状|面积|桑基|漏斗|瀑布|雷达|分布|占比|预算结构|营收结构|图表|实测|延迟|吞吐|降本|哑铃|chart|data|benchmark/i.test(
      hint,
    )
  ) {
    return {
      sourceKind: "dataviz",
      category: classifyDatavizCategory(slide),
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    (slide.archetype === "matrix-2x2" || /象限|风味坐标|二维坐标|定位矩阵/i.test(hint)) &&
    !slide.image?.trim()
  ) {
    return {
      sourceKind: "dataviz",
      category: "散点 / 气泡图",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.archetype === "layered-stack" ||
    slide.archetype === "hub-spoke" ||
    (slide.role === "process" && !slide.image?.trim()) ||
    /架构|拓扑|零拷贝|层级|治理|郡县|系统|链路|architecture|topology/i.test(hint)
  ) {
    return {
      sourceKind: "dataviz",
      category: "架构与流程图",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "metrics" ||
    slide.archetype === "kpi-band" ||
    slide.archetype === "big-number"
  ) {
    if (slide.rhythm === "breathing" || slide.archetype === "big-number") {
      return {
        sourceKind: "slides",
        category: "核心指标 / KPI",
        query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
      };
    }
    return {
      sourceKind: "dataviz",
      category: classifyDatavizCategory(slide),
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "comparison" ||
    slide.archetype === "compare-columns" ||
    slide.archetype === "matrix-2x2" ||
    /对比|对照|矩阵|边界|vs|比较|matrix|compare/i.test(hint)
  ) {
    return {
      sourceKind: "slides",
      category: "对比 / 矩阵",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "closing" ||
    slide.role === "statement" ||
    slide.archetype === "closing-action"
  ) {
    return {
      sourceKind: "slides",
      category: "观点宣言 / 结尾",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  if (
    slide.role === "case" ||
    slide.archetype === "quote-case" ||
    slide.archetype === "gallery" ||
    slide.archetype === "poster-bleed" ||
    slide.image?.trim()
  ) {
    return {
      sourceKind: "slides",
      category: "产品 / 案例展示",
      query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
    };
  }
  return {
    sourceKind: "slides",
    category: "要点 / Bento 卡片",
    query: `${slide.title} ${slide.visualAnchor ?? ""}`.trim(),
  };
}

/** Deterministic 0ms per-slide structure hints replacing the legacy 10-image serial Stage 3A LLM. */
function buildDirectSlideStructureHints(
  outline: SlideOutline,
  structureRefs: readonly ComplexSlideStructureRef[],
): Map<number, string> {
  const bySlide = new Map<number, ComplexSlideStructureRef>();
  for (const ref of structureRefs) {
    bySlide.set(ref.slideNumber, ref);
  }
  const map = new Map<number, string>();
  outline.slides.forEach((slide, idx) => {
    const num = idx + 1;
    const ref = bySlide.get(num);
    if (ref) {
      const refHint = ref.item.description?.trim() || ref.item.title;
      map.set(
        num,
        `借鉴「${ref.item.title}」的${ref.sourceKind === "dataviz" ? "图表几何与标注结构" : "版式分区骨架"}（${refHint.slice(0, 80)}）；严格剥离参考原色，全部元素按 Deck DESIGN.md 重上色。`,
      );
    } else if (slide.visualAnchor) {
      map.set(num, `按 ${slide.archetype} 原型落地：${slide.visualAnchor}。`);
    }
  });
  return map;
}

export async function preparePresentationDeckContext(
  input: PreparePresentationDeckInput,
): Promise<PresentationPipelineResult> {
  const refStrategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const upstream = input.upstreamProcessState;
  const hasExplicitImgs = (input.explicitReferenceImages?.length ?? 0) > 0;
  const hasLibraryOrCustomExplicitDs = Boolean(
    input.explicitDesignSystem || upstream?.hasBoundLibraryDesignSystem,
  );
  const l1Route = routeL1PresentationEntry({
    title: input.title,
    prompt: input.prompt,
    designBrief: input.designBrief,
    slides: input.slides,
    hasExistingHtml: Boolean(input.existingContent?.trim()),
    editMode: input.editMode,
    hasExplicitDesignSystem: hasLibraryOrCustomExplicitDs,
    hasUserLockedUpstreamDesignSpec: Boolean(upstream?.designSpec?.lockedByUser),
    hasUserReferenceImages: hasExplicitImgs,
    referenceStrategy: refStrategy,
    requirePlanForPause: input.requirePlanForPause || input.skipEarlyImages,
    hasUserModifiedUpstreamProcess: Boolean(upstream?.hasAnyUserModification),
    hasActiveUpstreamProcessNodes: Boolean(upstream?.hasAnyProcessNodes),
    forceFullPipeline: input.forceFullPipeline,
  });

  const deckMode = l1Route.deckMode;
  const allowVision = input.allowVisionInput ?? true;
  const specPath = deckSpecPathFor(input.workspacePath, input.outputPath, input.title);

  // Fast path: existing deck revisions without upstream edits reuse persisted Deck DESIGN.md in 0ms.
  if (l1Route.inputCase === "edit-existing") {
    const persisted = !input.explicitDesignSystem
      ? tryReadPersistedDeckDesign(specPath)
      : undefined;
    const { aesthetic, tone } = inferDeckAestheticAndTone({
      title: input.title,
      prompt: input.prompt,
      designBrief: input.designBrief,
      lockedTone: l1Route.toneExplicit ? l1Route.tone : undefined,
    });
    const effectiveDs =
      input.explicitDesignSystem ??
      (persisted
        ? {
            name: `${input.title} · Deck DESIGN.md`,
            markdown: persisted,
            persistedPath: specPath,
          }
        : undefined);
    return {
      l1Route,
      deckMode,
      deckAesthetic: aesthetic,
      deckTone: tone,
      ...(effectiveDs ? { deckDesignSystem: effectiveDs } : {}),
      styleAnchorImages: [],
      structureRefImages: [],
      referenceTurnImages: [...(input.explicitReferenceImages ?? [])],
      earlyImageSpecs: [],
      earlyImagePromise: Promise.resolve(),
      earlyLaunchedTasks: [],
      styleAnchorCount: 0,
      structureRefCount: 0,
    };
  }

  const dismissedRoles = new Set<ProcessArtifactRole>(upstream?.dismissedRoles ?? []);
  const hasUpstreamInsightEdit = Boolean(upstream?.insight?.lockedByUser);
  const hasUpstreamMoodboardEdit = Boolean(upstream?.moodboard?.lockedByUser);
  const keepUnchangedSiblings = Boolean(
    upstream?.hasAnyUserModification || input.preserveUnchangedUpstream,
  );

  // Resolve initial aesthetic & locked tone upfront so parallel Track A & Track B never conflict.
  const initialDirection = inferDeckAestheticAndTone({
    title: input.title,
    prompt: input.prompt,
    designBrief: input.designBrief,
    lockedTone: l1Route.toneExplicit ? l1Route.tone : undefined,
  });
  const lockedTone = l1Route.toneExplicit ? l1Route.tone : initialDirection.tone;

  // Determine whether Track A (Outline) or Track B (Anchor Recall + Vision DESIGN.md) can reuse upstream.
  let userLockedStructureBlueprints: Map<number, string> | undefined;
  let reusedOutline: SlideOutline | undefined;
  let blueprintPreserved = false;
  const canReuseUpstreamBlueprint = Boolean(
    upstream?.blueprint?.markdown.trim() &&
      (upstream.blueprint.lockedByUser || (keepUnchangedSiblings && !hasUpstreamInsightEdit)),
  );
  if (canReuseUpstreamBlueprint && upstream?.blueprint?.markdown.trim()) {
    const parsedUserBp = parseDeckBlueprintMarkdown(upstream.blueprint.markdown, {
      mode: deckMode,
      slides: input.slides,
    });
    if (parsedUserBp) {
      reusedOutline = parsedUserBp.outline;
      userLockedStructureBlueprints = parsedUserBp.structureBlueprints;
      blueprintPreserved = true;
    }
  }

  const canReuseUpstreamDesignSpec = Boolean(
    !input.explicitDesignSystem &&
      upstream?.designSpec?.markdown.trim() &&
      (upstream.designSpec.lockedByUser || (!hasUpstreamMoodboardEdit && keepUnchangedSiblings)),
  );
  const canReuseUpstreamMoodboard = Boolean(
    !hasLibraryOrCustomExplicitDs &&
      upstream?.moodboard?.images.length &&
      (hasUpstreamMoodboardEdit || keepUnchangedSiblings),
  );
  const explicitImgs = [...(input.explicitReferenceImages ?? [])];

  await input.onProgress?.("正在并行规划大纲与检索同主题风格锚点…");

  // =========================================================================
  // PARALLEL TRACK A (Outline) || TRACK B (Real Semantic Anchors + Vision Deck DESIGN.md)
  // =========================================================================
  const trackAPromise: Promise<SlideOutline | undefined> = reusedOutline
    ? Promise.resolve(reusedOutline)
    : input.runtime && input.runModel
      ? planSlideOutline({
          runtime: input.runtime,
          runModel: input.runModel,
          botId: input.botId,
          spaceId: input.spaceId,
          userId: input.userId,
          traceId: input.traceId,
          title: input.title,
          prompt: input.prompt,
          mode: deckMode,
          slides: input.slides,
          designBrief: input.designBrief,
          ...(upstream?.insight?.markdown.trim()
            ? { insightMarkdown: upstream.insight.markdown }
            : {}),
          designSystemName: input.explicitDesignSystem?.name,
          signal: input.signal,
          enableInTests: input.enableOutlineInTests,
        })
      : Promise.resolve(undefined);

  interface TrackBResult {
    readonly styleAnchorItems: readonly WebInspirationItem[];
    readonly styleAnchorImages: readonly AgentInputImage[];
    readonly styleAnchorLabels: readonly string[];
    readonly styleAnchorOrigins: readonly ReferenceOrigin[];
    readonly resolvedAesthetic?: string | undefined;
    readonly deckDesignSystem?: {
      readonly name: string;
      readonly markdown: string;
      readonly persistedPath?: string | undefined;
    };
  }

  const trackBPromise: Promise<TrackBResult> = (async () => {
    if (input.explicitDesignSystem) {
      return {
        styleAnchorItems: [],
        styleAnchorImages: [],
        styleAnchorLabels: [],
        styleAnchorOrigins: [],
        deckDesignSystem: {
          name: input.explicitDesignSystem.name,
          markdown: input.explicitDesignSystem.markdown,
        },
      };
    }
    if (canReuseUpstreamDesignSpec && upstream?.designSpec) {
      return {
        styleAnchorItems: [],
        styleAnchorImages:
          canReuseUpstreamMoodboard && upstream.moodboard
            ? upstream.moodboard.images.slice(0, MAX_STYLE_ANCHOR_IMAGES)
            : [],
        styleAnchorLabels: [],
        styleAnchorOrigins: [],
        deckDesignSystem: {
          name: upstream.designSpec.title || `${initialDirection.aesthetic} · 视觉规范`,
          markdown: upstream.designSpec.markdown,
          ...(specPath ? { persistedPath: specPath } : {}),
        },
      };
    }

    let styleAnchorItems: WebInspirationItem[] = [];
    let styleAnchorImages: AgentInputImage[] = [];
    let styleAnchorLabels: string[] = [];
    let styleAnchorOrigins: ReferenceOrigin[] = [];
    let resolvedAesthetic: string | undefined;

    if (canReuseUpstreamMoodboard && upstream?.moodboard) {
      styleAnchorImages = upstream.moodboard.images.slice(0, MAX_STYLE_ANCHOR_IMAGES);
      styleAnchorLabels = styleAnchorImages.map((_, idx) => `风格锚点 ${idx + 1}`);
    } else if (!hasLibraryOrCustomExplicitDs && explicitImgs.length === 0) {
      const recalled = await recallDeckStyleAnchors({
        title: input.title,
        prompt: input.prompt,
        visualSearchQuery: l1Route.visualSearchQuery,
        tone: lockedTone,
        referenceStrategy: refStrategy,
        personalAssetStore: input.personalAssetStore,
        inspirationService: input.inspirationService,
      });
      styleAnchorItems = [...recalled.items];
      styleAnchorImages = [...recalled.images];
      styleAnchorLabels = [...recalled.labels];
      styleAnchorOrigins = [...recalled.origins];
      resolvedAesthetic = recalled.resolvedAesthetic;
    }

    const synthesisImages =
      styleAnchorImages.length > 0
        ? styleAnchorImages
        : explicitImgs.slice(0, MAX_STYLE_ANCHOR_IMAGES);
    const synthesizedMd = await synthesizeDeckDesignMarkdown({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      traceId: input.traceId,
      title: input.title,
      prompt: input.prompt,
      aesthetic: initialDirection.aesthetic,
      tone: lockedTone,
      anchorItems: styleAnchorItems,
      anchorImages: synthesisImages,
      allowVisionInput: allowVision,
      signal: input.signal,
      enableInTests: input.enablePipelineLlmInTests,
    });
    const persistedPath = tryPersistDeckDesign(specPath, synthesizedMd);
    return {
      styleAnchorItems,
      styleAnchorImages,
      styleAnchorLabels,
      styleAnchorOrigins,
      resolvedAesthetic,
      deckDesignSystem: {
        name: `${resolvedAesthetic ?? initialDirection.aesthetic} · Deck DESIGN.md`,
        markdown: synthesizedMd,
        ...(persistedPath ? { persistedPath } : {}),
      },
    };
  })();

  const [slideOutline, trackB] = await Promise.all([trackAPromise, trackBPromise]);

  const finalDirection = inferDeckAestheticAndTone({
    title: input.title,
    prompt: input.prompt,
    designBrief: input.designBrief,
    outline: slideOutline,
    lockedTone,
  });
  const deckAesthetic = finalDirection.aesthetic;
  const deckTone = lockedTone;
  const {
    styleAnchorItems,
    styleAnchorImages,
    styleAnchorLabels,
    styleAnchorOrigins,
    deckDesignSystem,
  } = trackB;

  // =========================================================================
  // L3 (0ms LLM-FREE): Direct Per-Slide Structure & Dataviz Reference Matching
  // =========================================================================
  const structureRefs: ComplexSlideStructureRef[] = [];
  const structureRefImages: AgentInputImage[] = [];
  const structureRefImageBySlide = new Map<number, AgentInputImage>();
  const structureRefMetaBySlide = new Map<number, ComplexSlideStructureRef>();
  const structPlan = planLayeredReferenceCounts(refStrategy, MAX_STRUCTURE_REF_IMAGES, 0);

  if (slideOutline && (structPlan.allowPersonal || structPlan.allowPublic)) {
    const usedIds = new Set<string>(styleAnchorItems.map((i) => i.id));
    const personalStructImagesById = new Map<string, AgentInputImage>();
    const personalDatavizQueue: WebInspirationItem[] = [];
    const personalSlidesQueue: WebInspirationItem[] = [];

    if (structPlan.allowPersonal && structPlan.personalCap > 0 && input.personalAssetStore) {
      const loadPersonalQueue = async (
        modality: "dataviz" | "slides",
        targetQueue: WebInspirationItem[],
      ) => {
        try {
          const hits = await recallPersonalStyleReferences({
            store: input.personalAssetStore,
            modality,
            query: `${input.title} ${input.prompt}`.slice(0, 240),
            maxRefs: structPlan.personalCap,
            strategy: refStrategy,
          });
          for (const hit of hits) {
            if (usedIds.has(hit.id)) continue;
            const bytes = hit.readBytes();
            if (!bytes) continue;
            const mime = detectImageMimeType(bytes);
            if (!mime) continue;
            const normalized = await normalizeReferenceImageForModel(bytes, mime, 1024).catch(
              () => null,
            );
            if (!normalized) continue;
            const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
            personalStructImagesById.set(hit.id, {
              name: `personal-struct-${modality}-${hit.assetId.slice(0, 12)}.${ext}`,
              mimeType: normalized.mimeType,
              data: normalized.data,
            });
            targetQueue.push({
              id: hit.id,
              sourceId: "personal-library",
              sourceName: "personal-library",
              title: hit.title,
              category: modality === "dataviz" ? "个人资产库图表参考" : "个人资产库版式参考",
              scope: "module",
              carrier: "screenshot",
              styles: hit.style ? [hit.style] : [],
              tags: [],
              description: hit.usage ?? "",
              thumbnailUrl: "",
              fetchedAt: Date.now(),
            });
          }
        } catch {
          // Non-blocking
        }
      };
      await Promise.all([
        loadPersonalQueue("dataviz", personalDatavizQueue),
        loadPersonalQueue("slides", personalSlidesQueue),
      ]);
    }

    const isOppositeTonePersonalRef = (item: WebInspirationItem): boolean => {
      if (refStrategy === "library_only") return false;
      const hint = `${item.title} ${item.description} ${item.styles.join(" ")}`;
      if (deckTone === "light") {
        return /\b(?:dark|obsidian|noir|black|midnight)\b|暗黑|纯黑|黑底|暗底|深黑|曜石|暗调/i.test(
          hint,
        );
      }
      return /\b(?:light|bright|white|ivory|pastel)\b|浅色|纯白|白底|纸白|暖白|明快|高调浅/i.test(
        hint,
      );
    };

    const searchDataviz = (
      q: Parameters<LoomInspirationService["searchDatavizInspiration"]>[0],
      timeoutMs?: number,
    ) =>
      typeof input.inspirationService?.searchDatavizInspirationAsync === "function"
        ? input.inspirationService.searchDatavizInspirationAsync(q, { timeoutMs })
        : Promise.resolve(input.inspirationService!.searchDatavizInspiration(q));
    const searchSlides = (
      q: Parameters<LoomInspirationService["searchSlidesInspiration"]>[0],
      timeoutMs?: number,
    ) =>
      typeof input.inspirationService?.searchSlidesInspirationAsync === "function"
        ? input.inspirationService.searchSlidesInspirationAsync(q, { timeoutMs })
        : Promise.resolve(input.inspirationService!.searchSlidesInspiration(q));

    // Phase 1: Resolve personal-library matches synchronously in slide order and collect slides
    // needing public reference lookup (capped to MAX_STRUCTURE_REF_IMAGES + 2 buffer slots).
    interface SlideLookupSlot {
      readonly slideIndex: number;
      readonly slide: (typeof slideOutline.slides)[number];
      readonly spec: ReturnType<typeof classifySlideLayoutReference>;
      readonly personalPicked?: WebInspirationItem | undefined;
    }
    const candidateSlots: SlideLookupSlot[] = [];
    const reservedPersonalIds = new Set<string>(usedIds);
    const maxSlotsToQuery = Math.min(slideOutline.slides.length, MAX_STRUCTURE_REF_IMAGES + 2);

    for (let i = 0; i < maxSlotsToQuery; i += 1) {
      const slide = slideOutline.slides[i];
      if (!slide) continue;
      const spec = classifySlideLayoutReference(slide);
      const personalQueue =
        spec.sourceKind === "dataviz" ? personalDatavizQueue : personalSlidesQueue;
      // When user already attached explicit cover/poster references, do not let an unrelated
      // personal-library slide hijack Slide 1 cover layout (unless library_only is forced).
      const allowPersonalForSlide = !(
        slide.role === "cover" &&
        explicitImgs.length > 0 &&
        refStrategy !== "library_only"
      );
      const personalMatch = allowPersonalForSlide
        ? personalQueue.find(
            (it) => !reservedPersonalIds.has(it.id) && !isOppositeTonePersonalRef(it),
          )
        : undefined;
      if (personalMatch) {
        reservedPersonalIds.add(personalMatch.id);
      }
      candidateSlots.push({
        slideIndex: i,
        slide,
        spec,
        ...(personalMatch ? { personalPicked: personalMatch } : {}),
      });
    }

    // Phase 2: Parallel unified semantic search across all non-personal slides (replaces up to
    // 7 sequential HTTP retries per slide with a single parallel wave + in-memory soft fallback).
    const resolvedStyle = trackB.resolvedAesthetic ?? deckAesthetic;
    const publicCandidatesBySlot = await Promise.all(
      candidateSlots.map(async (slot): Promise<readonly WebInspirationItem[]> => {
        if (slot.personalPicked || !structPlan.allowPublic || !input.inspirationService) {
          return [];
        }
        const morphologyQuery = buildSlideDatavizSearchQuery(slot.slide);
        const slideQuery = buildSlideSemanticQuery(slot.slide, slot.spec.category);
        try {
          if (slot.spec.sourceKind === "dataviz") {
            const unified = await searchUnifiedReferences({
              profile: "dataviz",
              rawQuery: [morphologyQuery, slot.slide.coreMessage, slot.spec.category],
              softFilters: {
                ...(slot.spec.category ? { category: slot.spec.category } : {}),
                tone: deckTone,
                minScore: 8,
              },
              limit: 8,
              minDesired: 2,
              fetchCloud: async ({ q, timeoutMs, broad }) => {
                const res = await searchDataviz(
                  {
                    ...(q ? { q } : {}),
                    ...(!broad && slot.spec.category ? { category: slot.spec.category } : {}),
                    tone: deckTone,
                    limit: 20,
                  },
                  timeoutMs,
                );
                return res.items;
              },
              fetchLocal: async ({ q }) => {
                const res = await searchDataviz({
                  ...(q ? { q } : {}),
                  ...(slot.spec.category ? { category: slot.spec.category } : {}),
                  limit: 20,
                });
                return res.items;
              },
            });
            return unified.items;
          }

          const unified = await searchUnifiedReferences({
            profile: "slides-layout",
            rawQuery: [morphologyQuery, slideQuery],
            softFilters: {
              ...(slot.spec.category ? { category: slot.spec.category } : {}),
              style: resolvedStyle,
              tone: deckTone,
            },
            limit: 8,
            minDesired: 2,
            fetchCloud: async ({ q, timeoutMs, broad }) => {
              const res = await searchSlides(
                {
                  ...(q ? { q } : {}),
                  ...(slot.spec.category ? { category: slot.spec.category } : {}),
                  ...(!broad ? { tone: deckTone } : {}),
                  limit: 20,
                },
                timeoutMs,
              );
              return res.items;
            },
            fetchLocal: async ({ q }) => {
              const res = await searchSlides({
                ...(q ? { q } : {}),
                ...(slot.spec.category ? { category: slot.spec.category } : {}),
                limit: 20,
              });
              return res.items;
            },
          });
          return unified.items;
        } catch {
          return [];
        }
      }),
    );

    // Phase 3: Deterministic ascending-order deduplication across parallel slide results.
    for (let idx = 0; idx < candidateSlots.length; idx += 1) {
      if (structureRefs.length >= MAX_STRUCTURE_REF_IMAGES) break;
      const slot = candidateSlots[idx]!;
      const candidates = publicCandidatesBySlot[idx] ?? [];
      const picked =
        slot.personalPicked ?? candidates.find((it) => !usedIds.has(it.id)) ?? candidates[0];
      if (picked) {
        usedIds.add(picked.id);
        const ref: ComplexSlideStructureRef = {
          slideNumber: slot.slideIndex + 1,
          role: slot.slide.role,
          title: slot.slide.title,
          sourceKind: slot.spec.sourceKind,
          item: picked,
        };
        structureRefs.push(ref);
        structureRefMetaBySlide.set(ref.slideNumber, ref);
      }
    }

    const visualCandidates = structureRefs.slice(0, MAX_STRUCTURE_REF_IMAGES);
    const loadedStruct = await Promise.all(
      visualCandidates.map(async (ref) => {
        const preloadedPersonal = personalStructImagesById.get(ref.item.id);
        if (preloadedPersonal) return { slideNumber: ref.slideNumber, img: preloadedPersonal };
        if (!input.inspirationService) return { slideNumber: ref.slideNumber, img: null };
        return {
          slideNumber: ref.slideNumber,
          img: await loadNormalizedLibraryImage(
            input.inspirationService,
            ref.sourceKind,
            ref.item,
            `structure-ref-p${ref.slideNumber}-${ref.sourceKind}`,
          ),
        };
      }),
    );
    for (const entry of loadedStruct) {
      if (entry.img) {
        structureRefImages.push(entry.img);
        structureRefImageBySlide.set(entry.slideNumber, entry.img);
      }
    }
  }

  // Deterministic 0ms structure hints (replaces legacy 10-image Stage 3A serial LLM).
  const structureBlueprints =
    userLockedStructureBlueprints && userLockedStructureBlueprints.size > 0
      ? userLockedStructureBlueprints
      : slideOutline
        ? buildDirectSlideStructureHints(slideOutline, structureRefs)
        : undefined;

  // =========================================================================
  // ON-DEMAND CANVAS PROCESS MILESTONES (gated by L1 whitelist!)
  // =========================================================================
  if (input.onProcessMilestone && l1Route.shouldEmitProcessMilestones) {
    const rawPlannedRoles: ProcessArtifactRole[] = slideOutline?.canvasMilestones
      ? [...slideOutline.canvasMilestones]
      : slideOutline && slideOutline.slides.length >= 4
        ? ["moodboard", "design-spec", "blueprint"]
        : [];
    const plannedRoles = rawPlannedRoles.filter(
      (role) =>
        !dismissedRoles.has(role) &&
        !(hasLibraryOrCustomExplicitDs && (role === "moodboard" || role === "design-spec")),
    );
    if (
      plannedRoles.includes("design-spec") &&
      !plannedRoles.includes("moodboard") &&
      !hasLibraryOrCustomExplicitDs &&
      !dismissedRoles.has("moodboard")
    ) {
      plannedRoles.splice(plannedRoles.indexOf("design-spec"), 0, "moodboard");
    }

    let insightNodeId = upstream?.insight?.nodeId;
    if (
      plannedRoles.includes("insight") &&
      slideOutline?.insightSummary?.trim() &&
      !upstream?.insight?.lockedByUser &&
      !dismissedRoles.has("insight")
    ) {
      const res = await input.onProcessMilestone({
        role: "insight",
        title: `${input.title} · 核心洞察`,
        markdown: slideOutline.insightSummary.trim(),
        plannedRoles,
      });
      if (res?.nodeId) insightNodeId = res.nodeId;
    }

    let moodboardNodeId = upstream?.moodboard?.nodeId;
    if (
      plannedRoles.includes("moodboard") &&
      !hasLibraryOrCustomExplicitDs &&
      !canReuseUpstreamMoodboard &&
      !upstream?.moodboard?.lockedByUser &&
      !dismissedRoles.has("moodboard") &&
      styleAnchorImages.length > 0
    ) {
      const res = await input.onProcessMilestone({
        role: "moodboard",
        title: `风格参考 · ${trackB.resolvedAesthetic ?? deckAesthetic}`,
        images: styleAnchorImages.slice(0, MAX_STYLE_ANCHOR_IMAGES).map((image, idx) => ({
          image,
          label: styleAnchorLabels[idx] || styleAnchorItems[idx]?.title || `风格锚点 ${idx + 1}`,
        })),
        plannedRoles,
      });
      if (res?.nodeId) moodboardNodeId = res.nodeId;
    }

    if (
      plannedRoles.includes("design-spec") &&
      !hasLibraryOrCustomExplicitDs &&
      !canReuseUpstreamDesignSpec &&
      !upstream?.designSpec?.lockedByUser &&
      !dismissedRoles.has("design-spec") &&
      deckDesignSystem
    ) {
      await input.onProcessMilestone({
        role: "design-spec",
        title: `${trackB.resolvedAesthetic ?? deckAesthetic} · 视觉规范`,
        markdown: deckDesignSystem.markdown,
        ...(moodboardNodeId ? { derivedFromNodeId: moodboardNodeId } : {}),
        plannedRoles,
      });
    }

    if (
      plannedRoles.includes("blueprint") &&
      !blueprintPreserved &&
      slideOutline &&
      !upstream?.blueprint?.lockedByUser &&
      !dismissedRoles.has("blueprint")
    ) {
      const bpMd = formatDeckBlueprintMarkdown({
        title: input.title,
        aesthetic: trackB.resolvedAesthetic ?? deckAesthetic,
        tone: deckTone,
        outline: slideOutline,
        structureBlueprints,
        structureRefs: structureRefs.map((r) => ({
          slideNumber: r.slideNumber,
          title: r.title,
          sourceKind: r.sourceKind,
          refTitle: r.item.title,
        })),
      });
      await input.onProcessMilestone({
        role: "blueprint",
        title: `${input.title} · 演示架构蓝图`,
        markdown: bpMd,
        ...(insightNodeId ? { derivedFromNodeId: insightNodeId } : {}),
        plannedRoles,
      });
    }
  }

  // =========================================================================
  // L4 IMAGE ORCHESTRATION: Tier-1 0ms Personal Direct-Fill + Per-Slide Non-Blocking Promises
  // =========================================================================
  const earlyImageSpecs: ArtifactImageSpec[] = [];
  const imageSlotBySlide = new Map<number, string>();
  const imagePromiseBySlide = new Map<number, Promise<void>>();
  const earlyLaunchedTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
    [];
  const personalAssets = input.personalVisualAssets ?? [];
  const usedPersonalUrls = new Set<string>();
  let personalDirectFilledCount = 0;

  const canLaunchAiImages =
    !input.skipEarlyImages &&
    Boolean(slideOutline) &&
    Boolean(input.mediaHost) &&
    Boolean(input.mediaCapabilities?.hasImage) &&
    input.effectiveMediaTier !== "code-only" &&
    (!process.env.VITEST || Boolean(input.enablePipelineLlmInTests));

  const deckBgHexMatch = /--bg\s*:\s*(#[0-9A-Fa-f]{6})/i.exec(deckDesignSystem?.markdown ?? "");
  const deckBgHex =
    deckBgHexMatch?.[1]?.toUpperCase() ?? (deckTone === "dark" ? "#0A0A0B" : "#FAF8F4");

  const aiSpecsToLaunch: ArtifactImageSpec[] = [];
  const maxEarlyDeckImages = slideOutline
    ? resolveMaxImageSlidesForDeck(slideOutline.slides.length)
    : 5;
  if (!input.skipEarlyImages && slideOutline && (canLaunchAiImages || personalAssets.length > 0)) {
    for (let i = 0; i < slideOutline.slides.length; i += 1) {
      if (earlyImageSpecs.length >= maxEarlyDeckImages) break;
      const slide = slideOutline.slides[i];
      if (!slide?.image?.trim()) continue;
      const slideNum = i + 1;
      const slot = `deck-slide-${slideNum}`;
      const treatment =
        slide.imageTreatment ?? (slide.role === "cover" ? "seamless-bleed" : "editorial-shape");
      const isTransparent = treatment === "cutout" || treatment === "layered-depth";
      const nativeTransparent = Boolean(input.mediaCapabilities?.hasNativeTransparent);
      const safeZone =
        treatment === "seamless-bleed"
          ? slide.role === "cover"
            ? "left-50"
            : "edge-frame"
          : treatment === "illustrated-plate"
            ? "edge-frame"
            : undefined;
      const aspectRatio =
        treatment === "cutout" || treatment === "layered-depth"
          ? "1:1"
          : slide.role === "cover"
            ? "16:9"
            : "4:3";
      const spec: ArtifactImageSpec = {
        slot,
        prompt: slide.image.trim(),
        role: treatment === "seamless-bleed" && slide.role === "cover" ? "atmosphere" : "subject",
        treatment,
        cutout: isTransparent,
        nativeTransparent,
        bgHex: deckBgHex,
        ...(safeZone ? { safeZone } : {}),
        aspectRatio,
      };

      // Tier-1 L4 Priority: 0ms direct-fill from user's real product photos / brand logos
      const matchedPersonal =
        personalAssets.length > 0
          ? matchPersonalAssetForImageSlot(
              {
                slot,
                prompt: `${slide.title} ${slide.image.trim()}`,
                aspectRatio,
                role: spec.role,
                cutout: isTransparent,
                index: i,
              },
              personalAssets,
              usedPersonalUrls,
            )
          : undefined;
      if (matchedPersonal) {
        usedPersonalUrls.add(matchedPersonal.url);
        personalDirectFilledCount += 1;
        imageSlotBySlide.set(slideNum, slot);
        earlyImageSpecs.push(spec);
        input.resolvedImages?.set(slot, matchedPersonal.url);
        const notifyP = Promise.resolve(
          input.onImageSlotReady?.({ slot, url: matchedPersonal.url }),
        ).catch(() => undefined);
        imagePromiseBySlide.set(slideNum, notifyP);
        continue;
      }

      if (!canLaunchAiImages) continue;
      imageSlotBySlide.set(slideNum, slot);
      earlyImageSpecs.push(spec);
      aiSpecsToLaunch.push(spec);
    }
  }

  const mediaDna = extractDesignSystemMediaDna(deckDesignSystem?.markdown, input.designBrief);
  const resolvedImageVisualsBySlide = new Map<number, AgentInputImage>();
  const resolvedImageInspectionsBySlide = new Map<number, GeneratedImageSurfaceReport>();
  const slideNumBySlot = new Map<string, number>();
  const followsHeroBySlot = new Map<string, boolean>();
  for (const [sNum, sSlot] of imageSlotBySlide) {
    slideNumBySlot.set(sSlot, sNum);
    const slideItem = slideOutline?.slides[sNum - 1];
    if (sNum > 1 && slideItem?.followsHeroSubject === true) {
      followsHeroBySlot.set(sSlot, true);
    }
  }

  // Launch per-slide non-blocking AI image tasks (wave1 immediately; wave2 awaits ONLY the hero subject slide).
  if (aiSpecsToLaunch.length > 0 && input.mediaHost) {
    const host = input.mediaHost;
    const supportsRefImg = Boolean(input.mediaCapabilities?.supportsReferenceImages);
    const heroSpec =
      aiSpecsToLaunch.find(
        (s) => slideNumBySlot.get(s.slot) === 1 && !followsHeroBySlot.get(s.slot),
      ) ?? aiSpecsToLaunch.find((s) => !followsHeroBySlot.get(s.slot));
    const heroSlideNum = heroSpec ? slideNumBySlot.get(heroSpec.slot) : undefined;
    const heroAnchorPrompt = heroSpec?.prompt?.trim().slice(0, 140) ?? "";
    let heroGeneratedRelPath: string | undefined;

    const runOneAiSpec = async (
      spec: ArtifactImageSpec,
      waitHero?: Promise<void>,
    ): Promise<void> => {
      try {
        if (waitHero) await waitHero;
        if (input.signal?.aborted) return;
        await host.mediaReady;
        const slideNum = slideNumBySlot.get(spec.slot);
        const isSeriesFollowup = Boolean(followsHeroBySlot.get(spec.slot));
        const useHeroI2i = Boolean(isSeriesFollowup && supportsRefImg && heroGeneratedRelPath);
        const effectiveRawPrompt =
          isSeriesFollowup && heroAnchorPrompt
            ? useHeroI2i
              ? `Same exact physical product/architecture from the reference image (matching geometry, material finish, seam accents, and colorway), photographed from a new camera angle: ${spec.prompt}`
              : `${spec.prompt} (Must depict the EXACT same physical product/architecture design as the hero slide: ${heroAnchorPrompt} — keep identical geometry, material finish, and accent colorway from this new camera angle.)`
            : spec.prompt;

        const task = await host.mediaService.generate({
          agentId: host.scopedKey,
          surface: "image",
          prompt: buildArtDirectedImagePrompt({
            rawPrompt: effectiveRawPrompt,
            role: spec.role,
            treatment: spec.treatment,
            cutout: spec.cutout,
            nativeTransparent: spec.nativeTransparent,
            bgHex: spec.bgHex,
            safeZone: spec.safeZone,
            designSystemText: deckDesignSystem?.markdown,
            styleAnchor: mediaDna.styleAnchor,
          }),
          ...(useHeroI2i && heroGeneratedRelPath ? { image: heroGeneratedRelPath } : {}),
          aspect: spec.aspectRatio ?? "16:9",
          projectId: host.projectId,
        });
        earlyLaunchedTasks.push({ spec, taskId: task.taskId });
        const done = await host.mediaService.waitForTask(task.taskId, 0);
        if (done.status !== "done" || !done.file?.name) return;

        let activeRelPath = done.file.name;
        let url = encodeWorkspaceFileUrl(host.agentId, activeRelPath);
        if (heroSlideNum !== undefined && slideNum === heroSlideNum) {
          heroGeneratedRelPath = activeRelPath;
        }

        if (slideNum && input.workspacePath) {
          try {
            const imgFile = path.join(input.workspacePath, activeRelPath);
            if (existsSync(imgFile)) {
              let activeBytes: Buffer = readFileSync(imgFile);
              let report = await inspectGeneratedImageSurface(activeBytes, spec.bgHex);
              const wantsCutout = spec.treatment === "cutout" || spec.treatment === "layered-depth";
              if (wantsCutout && !report.hasRealAlpha && !report.hasCheckerboardArtifact) {
                const mattedPng = await extractVerifiedCutoutPng(activeBytes, report).catch(
                  () => null,
                );
                if (mattedPng) {
                  const ext = path.extname(activeRelPath);
                  const cutoutRelPath = `${activeRelPath.slice(0, activeRelPath.length - ext.length)}-cutout.png`;
                  writeFileSync(path.join(input.workspacePath, cutoutRelPath), mattedPng);
                  activeRelPath = cutoutRelPath;
                  activeBytes = mattedPng;
                  url = encodeWorkspaceFileUrl(host.agentId, activeRelPath);
                  report = await inspectGeneratedImageSurface(activeBytes, spec.bgHex);
                }
              }
              resolvedImageInspectionsBySlide.set(slideNum, report);
              if (allowVision) {
                const detectedMime = detectImageMimeType(activeBytes) ?? "image/png";
                const normalized = await normalizeReferenceImageForModel(
                  activeBytes,
                  detectedMime,
                  768,
                ).catch(() => null);
                if (normalized) {
                  const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
                  resolvedImageVisualsBySlide.set(slideNum, {
                    name: `generated-slide-${slideNum}.${ext}`,
                    mimeType: normalized.mimeType,
                    data: normalized.data,
                  });
                }
              }
            }
          } catch {
            // Non-blocking pixel probe
          }
        }

        input.resolvedImages?.set(spec.slot, url);
        await input.onImageSlotReady?.({ slot: spec.slot, url });
      } catch {
        // Non-blocking: slide authoring continues cleanly if a single image fails
      }
    };

    const wave1 = aiSpecsToLaunch.filter((s) => !followsHeroBySlot.get(s.slot));
    const wave2 = aiSpecsToLaunch.filter((s) => Boolean(followsHeroBySlot.get(s.slot)));
    for (const spec of wave1) {
      const sNum = slideNumBySlot.get(spec.slot);
      const p = runOneAiSpec(spec);
      if (sNum) imagePromiseBySlide.set(sNum, p);
    }
    const heroPromise =
      heroSlideNum !== undefined ? imagePromiseBySlide.get(heroSlideNum) : undefined;
    for (const spec of wave2) {
      const sNum = slideNumBySlot.get(spec.slot);
      const p = runOneAiSpec(spec, heroPromise);
      if (sNum) imagePromiseBySlide.set(sNum, p);
    }
  }

  const earlyImagePromise: Promise<void> =
    imagePromiseBySlide.size > 0
      ? Promise.allSettled([...imagePromiseBySlide.values()]).then(() => undefined)
      : Promise.resolve();

  const slideOutlineBlock = slideOutline
    ? formatSlideOutlineBlock(slideOutline, {
        structureBlueprints,
        imageSlotBySlide: imageSlotBySlide.size > 0 ? imageSlotBySlide : undefined,
        allowImageGeneration: canLaunchAiImages || personalDirectFilledCount > 0,
      })
    : undefined;

  // Compose focused reference turn images: explicit user refs + up to 3 style anchors + up to 2 structure refs.
  const referenceTurnImages: AgentInputImage[] = [];
  const pushUnique = (img: AgentInputImage): void => {
    if (referenceTurnImages.length >= 5) return;
    if (
      referenceTurnImages.some(
        (existing) =>
          existing.name === img.name && existing.data.byteLength === img.data.byteLength,
      )
    ) {
      return;
    }
    referenceTurnImages.push(img);
  };
  for (const img of explicitImgs) pushUnique(img);
  for (const img of styleAnchorImages) pushUnique(img);
  for (const img of structureRefImages) pushUnique(img);

  const contextLines: string[] = [];
  const activeInsightMd =
    upstream?.insight?.markdown.trim() ||
    (!dismissedRoles.has("insight") ? slideOutline?.insightSummary?.trim() : "") ||
    "";
  if (activeInsightMd) {
    contextLines.push(
      "[核心洞察提炼（整套幻灯片的叙事与论点必须紧扣以下洞察）]",
      activeInsightMd.slice(0, 1600),
    );
  }
  if (styleAnchorItems.length > 0) {
    contextLines.push(
      `[PPT 同主题风格锚点（基调：${deckTone === "dark" ? "暗色" : "浅色"}，已提炼为上方 Deck DESIGN.md）]`,
      ...styleAnchorItems.map(
        (item, idx) =>
          `- 锚点 ${idx + 1}（${item.category}）：${item.title}${item.description ? ` — ${item.description.slice(0, 120)}` : ""}`,
      ),
    );
  }
  if (structureRefs.length > 0) {
    contextLines.push(
      "[单页结构与图表参考（仅借几何结构与图表画法，严禁抄原色，颜色 100% 收回 Deck DESIGN.md）]",
      ...structureRefs.map(
        (r) =>
          `- 第 ${r.slideNumber} 页「${r.title}」→ 参考 ${r.sourceKind === "dataviz" ? "可视化图表" : "同页型骨架"}「${r.item.title}」`,
      ),
    );
  }

  const provenanceLines: string[] = [];
  if (styleAnchorItems.length > 0) {
    provenanceLines.push(
      "### 风格锚点（2–3 张同主题实景图）",
      ...styleAnchorItems.map(
        (item, idx) =>
          `- Anchor ${idx + 1}: \`${item.id}\` | ${item.category} | ${item.title} | \`${item.imagePath ?? item.thumbnailUrl ?? ""}\``,
      ),
    );
  }
  if (structureRefs.length > 0) {
    provenanceLines.push(
      "### 单页结构与图表参考（剥色仅借骨架）",
      ...structureRefs.map(
        (r) =>
          `- P${r.slideNumber}「${r.title}」→ \`${r.item.id}\` (${r.sourceKind}) | ${r.item.category} | ${r.item.title} | \`${r.item.imagePath ?? r.item.thumbnailUrl ?? ""}\``,
      ),
    );
  }
  if (provenanceLines.length > 0 && deckDesignSystem?.persistedPath) {
    const withProvenance = [
      deckDesignSystem.markdown.trim(),
      "",
      "## 参考溯源",
      ...provenanceLines,
    ].join("\n");
    tryPersistDeckDesign(deckDesignSystem.persistedPath, withProvenance);
  }

  // NOTE: Zero global 45s wait here! L4 `deck-slide-authoring.ts` awaits `imagePromiseBySlide.get(1)`
  // for Slide 1 and `imagePromiseBySlide.get(n)` per slide so non-image slides start immediately!
  return {
    l1Route,
    deckMode: slideOutline?.mode ?? deckMode,
    deckAesthetic,
    deckTone,
    ...(slideOutline ? { slideOutline } : {}),
    ...(slideOutlineBlock ? { slideOutlineBlock } : {}),
    deckDesignSystem,
    styleAnchorImages,
    structureRefImages,
    ...(structureBlueprints ? { structureBlueprints } : {}),
    ...(structureRefImageBySlide.size > 0 ? { structureRefImageBySlide } : {}),
    ...(structureRefMetaBySlide.size > 0 ? { structureRefMetaBySlide } : {}),
    ...(imageSlotBySlide.size > 0 ? { imageSlotBySlide } : {}),
    ...(imagePromiseBySlide.size > 0 ? { imagePromiseBySlide } : {}),
    ...(resolvedImageVisualsBySlide.size > 0 ? { resolvedImageVisualsBySlide } : {}),
    ...(resolvedImageInspectionsBySlide.size > 0 ? { resolvedImageInspectionsBySlide } : {}),
    referenceTurnImages,
    ...(contextLines.length > 0 ? { promptContextBlock: contextLines.join("\n") } : {}),
    earlyImageSpecs,
    earlyImagePromise,
    earlyLaunchedTasks,
    ...(personalDirectFilledCount > 0 ? { personalDirectFilledCount } : {}),
    styleAnchorCount: styleAnchorItems.length,
    ...(styleAnchorOrigins.length > 0 ? { styleAnchorOrigins } : {}),
    structureRefCount: structureRefs.length,
  };
}
