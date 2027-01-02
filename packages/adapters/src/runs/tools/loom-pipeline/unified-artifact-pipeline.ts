/**
 * Unified Artifact Production Pipeline shared identically across:
 *   - Chat tool creation & edits (`run-tools-loom-artifact.ts`)
 *   - Canvas new-card-from-0, regenerate & targeted edits (`loom-canvas-artifact-jobs.ts`)
 *   - Workflow artifact steps
 *
 * Enforces the "fill what's missing, relay what's supplied" contract and exposes 6 clean
 * replaceable strategy slots (`SpecResolverStrategy`, `DesignDirectorSkill`,
 * `MediumExtensionWorker`, `ArtifactAssembler`, `QualityRubric`, `SurgicalRepairStrategy`)
 * so future artifact categories plug in without duplicating state machines.
 */

import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { DesignSystemDepth } from "@designpod/canvas-contracts/design-system";
import { bestEffort } from "@designpod/logging";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import type {
  DeckReadingMode,
  L3QaProfile,
  LoomImageGeneratorCallback,
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  LoomVideoSlotSpec,
  ReferenceFidelityTarget,
  ResolvedArtifactVideoAsset,
  WebpageTrack,
} from "@designpod/studio-engine/web-design";
import {
  injectResolvedVideoSlotsIntoHtml,
  postProcessGeneratedWebpageHtml,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import type { CanvasThumbnailSeedStore } from "../loom-design/artifact-audit-runner.js";
import { seedCanvasThumbnailCacheFromAuditShot } from "../loom-design/artifact-audit-runner.js";
import type {
  ArtifactImageSpec,
  RunStreamingHtmlArtifactInput,
  RunStreamingHtmlArtifactResult,
} from "../loom-design/artifact-generation-engine.js";
import {
  encodeWorkspaceFileUrl,
  injectResolvedImageSlotsIntoHtml,
  runStreamingHtmlArtifactGeneration,
} from "../loom-design/artifact-generation-engine.js";
import type {
  AuditAndPolishArtifactInput,
  AuditAndPolishArtifactResult,
} from "../loom-design/artifact-visual-loop.js";
import {
  auditAndPolishRenderedArtifact,
  runSurgicalArtifactPatch,
  shouldUseSurgicalPatch,
} from "../loom-design/artifact-visual-loop.js";
import type { DesignSystemMediaDna } from "../loom-design/brand-media-director.js";
import type { StagedExistingAsset } from "../loom-design/design-packet.js";
import type { GeneratedImageSurfaceReport } from "../loom-design/image-surface-probe.js";
import { hydrateDeclaredVideoSlotsForL4 } from "../loom-design/l4-media-orchestrator.js";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import { buildAutoMotionCastPromptBlock } from "../loom-design/motion-library-ops.js";
import type { ComplexSlideStructureRef } from "../loom-design/presentation-pipeline.js";
import type { SlideOutline } from "../loom-design/slide-outline.js";
import type { PersonalVisualAssetCandidate } from "../loom-design/streaming-image-slots.js";
import type { ArtifactEditMode } from "../loom-design/surgical-patch.js";
import {
  buildEmbeddedSpecAndSlotsProtocol,
  upgradeImageSlotToVideoInHtml,
} from "./html-design-spec.js";
import type { MediaDirectorVideoUpgrade, Stage3DirectorTimings } from "./stage3-directors.js";
import { runStage3WebpageDirectors } from "./stage3-directors.js";

export {
  type AttachUnifiedLateImageBackfillInput,
  attachUnifiedLateImageBackfill,
  type UnifiedMediaWaitService,
} from "./unified-late-backfill.js";

export type UnifiedArtifactSource = "chat" | "canvas-new" | "canvas-edit" | "workflow";

export type UnifiedArtifactFormat = "webpage" | "presentation";

export interface UnifiedArtifactCanvasStore extends CanvasThumbnailSeedStore {
  readTextFile(agentId: string, relPath: string): Promise<{ readonly content: string }>;
  writeFile(args: {
    readonly agentId: string;
    readonly path: string;
    readonly text?: string | undefined;
    readonly base64?: string | undefined;
    readonly skipThumbnailPrewarm?: boolean | undefined;
  }): Promise<{ readonly path: string; readonly mtimeMs: number; readonly size: number }>;
}

/**
 * Thrown when a user-requested targeted/surgical edit on an existing webpage or presentation
 * cannot safely locate its target block. Callers MUST preserve the existing file untouched
 * rather than silently triggering a destructive full-page regeneration.
 */
export class UnifiedSurgicalPatchPreservedError extends Error {
  readonly failureReason?: string | undefined;

  constructor(message: string, failureReason?: string) {
    super(message);
    this.name = "UnifiedSurgicalPatchPreservedError";
    this.failureReason = failureReason;
  }
}

// ---------------------------------------------------------------------------
// 6 Replaceable Platform Strategy Slots
// ---------------------------------------------------------------------------

/** Slot 1: Resolves missing spec/design-system context when not already supplied by caller. */
export type SpecResolverStrategy<TResult = unknown> = () => Promise<TResult> | TResult;

/** Slot 2: Medium master design director prompt transformer (`dp-web-design` / `dp-slides-design` / `dp-app-design`). */
export type DesignDirectorSkill = (input: {
  readonly format: UnifiedArtifactFormat;
  readonly prompt: string;
  readonly builtPrompt: string;
}) => Promise<string> | string;

/** Slot 3: Optional medium-specific heavy pre-work (e.g., early slide assets, precision SVG pre-work). */
export type MediumExtensionWorker<TResult = void> = () => Promise<TResult> | TResult;

/** Slot 4: Streaming artifact assembler (defaults to `runStreamingHtmlArtifactGeneration`). */
export type ArtifactAssembler = (
  input: RunStreamingHtmlArtifactInput,
) => Promise<RunStreamingHtmlArtifactResult>;

/** Slot 5: Post-render quality evaluator & repair runner (defaults to `auditAndPolishRenderedArtifact`). */
export type QualityRubric = (
  input: AuditAndPolishArtifactInput,
) => Promise<AuditAndPolishArtifactResult>;

/** Slot 6: Targeted in-place surgical patcher (defaults to `runSurgicalArtifactPatch`). */
export type SurgicalRepairStrategy = typeof runSurgicalArtifactPatch;

export interface UnifiedArtifactStrategies {
  readonly specResolver?: SpecResolverStrategy | undefined;
  readonly designDirector?: DesignDirectorSkill | undefined;
  readonly extensionWorker?: MediumExtensionWorker | undefined;
  readonly assembler?: ArtifactAssembler | undefined;
  readonly qualityRubric?: QualityRubric | undefined;
  readonly surgicalRepair?: SurgicalRepairStrategy | undefined;
}

// ---------------------------------------------------------------------------
// Stage 1 & 2: Unified Production (Surgical Patch OR Streaming Assembly + Media)
// ---------------------------------------------------------------------------

export type UnifiedMediaGeneratorService = Pick<LoomMediaService, "generate" | "waitForTask">;

export interface UnifiedArtifactProductionRequest {
  readonly source: UnifiedArtifactSource;
  readonly format: UnifiedArtifactFormat;
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly cardId: string;
  readonly projectId?: string | undefined;
  readonly title: string;
  readonly prompt: string;
  readonly builtPrompt: string;
  readonly existingContent?: string | undefined;
  readonly editMode?: ArtifactEditMode | undefined;
  readonly targetSelector?: string | undefined;
  /** Caller-side opt-out for surgical patch (e.g. Figma snapshot or upstream process modification). */
  readonly allowSurgicalPatch?: boolean | undefined;
  readonly surgicalPatchErrorMessage?: ((failureReason?: string) => string) | undefined;
  readonly designBriefText?: string | undefined;
  readonly projectConstitutionBlock?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly designSystemDepth?: DesignSystemDepth | undefined;
  readonly referenceCraftBrief?: string | undefined;
  readonly referenceCraftChecklist?: string | undefined;
  readonly webpageTrack?: WebpageTrack | undefined;
  /** True when generating a Channel B software/app UI (skips webpage Motion Library auto-cast). */
  readonly isAppUi?: boolean | undefined;
  /** Optional shared inspiration service for 0ms-LLM engine-level 152-block Motion Library casting. */
  readonly inspirationService?: AutoMotionCastService | undefined;
  readonly referenceTurnImages?: readonly AgentInputImage[] | undefined;
  readonly allowVisionInput?: boolean | undefined;
  readonly styleReferenceCandidate?: AgentInputImage | undefined;
  readonly brandImageRefs?: readonly string[] | undefined;
  readonly existingAssets?: readonly StagedExistingAsset[] | undefined;
  readonly personalVisualAssets?: readonly PersonalVisualAssetCandidate[] | undefined;
  readonly preserveExistingImages?: boolean | undefined;
  readonly workspacePath?: string | undefined;
  readonly mediaCapabilities?: LoomMediaCapabilities | undefined;
  readonly effectiveMediaTier?: LoomMediaCapabilityTier | undefined;
  readonly mediaHost?: {
    readonly mediaService: UnifiedMediaGeneratorService;
    readonly mediaReady?: Promise<unknown> | undefined;
    readonly scopedKey: string;
    readonly agentId: string;
    readonly projectId?: string | undefined;
    readonly canvasStore: UnifiedArtifactCanvasStore;
    readonly outputPath: string;
  };
  readonly resolvedImages?: Map<string, string> | undefined;
  readonly resolvedVideos?: Map<string, ResolvedArtifactVideoAsset> | undefined;
  readonly pendingImageSpecs?: readonly ArtifactImageSpec[] | undefined;
  readonly prePlannedVideoSpecs?: readonly LoomVideoSlotSpec[] | undefined;
  /** Optional background media promises launched before streaming (e.g. early deck/chat slots). */
  readonly preLaunchedMediaPromises?: readonly Promise<unknown>[] | undefined;
  readonly slideOutline?: SlideOutline | undefined;
  readonly slideOutlineBlock?: string | undefined;
  readonly deckStructureBlueprints?: ReadonlyMap<number, string> | undefined;
  readonly deckStructureRefImagesBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly deckStructureRefsBySlide?: ReadonlyMap<number, ComplexSlideStructureRef> | undefined;
  readonly deckImageSlotBySlide?: ReadonlyMap<number, string> | undefined;
  readonly deckImagePromisesBySlide?: ReadonlyMap<number, Promise<void>> | undefined;
  readonly deckGeneratedImagesBySlide?: ReadonlyMap<number, AgentInputImage> | undefined;
  readonly deckImageInspectionsBySlide?:
    | ReadonlyMap<number, GeneratedImageSurfaceReport>
    | undefined;
  readonly enableStreamSlotsInTests?: boolean | undefined;
  /** Opt-in flag for heavy Stage 3 Motion Director per-section rewrites (default OFF). */
  readonly enableStage3Motion?: boolean | undefined;
  /** Allows unit tests to exercise Stage 3 parallel Visual/SVG (and opt-in Motion) directors. */
  readonly enableStage3DirectorsInTests?: boolean | undefined;
  readonly strategies?: UnifiedArtifactStrategies | undefined;
  readonly onActivity?: (() => void) | undefined;
  readonly onSurgicalPatchStart?: (() => Promise<void> | void) | undefined;
  readonly onStreamPreview?: (payload: {
    readonly html: string;
    readonly statusText: string;
  }) => Promise<void> | void;
  readonly onImageSlotReady?: (payload: {
    readonly slot: string;
    readonly url: string;
  }) => Promise<void> | void;
  readonly onLateVideoBackfillWritten?: (payload: {
    readonly slot: string;
    readonly path: string;
  }) => Promise<void> | void;
}

export interface UnifiedArtifactProductionResult {
  readonly html: string;
  readonly rawExtractedHtml: string | null;
  readonly usedSurgicalPatch: boolean;
  readonly surgicalPatchCount: number;
  readonly refinedMediaDna?: DesignSystemMediaDna | undefined;
  readonly effectiveMediaImageRefs: readonly string[];
  readonly resolvedImages: ReadonlyMap<string, string>;
  readonly resolvedVideos: ReadonlyMap<string, ResolvedArtifactVideoAsset>;
  readonly launchedImageTasks: readonly {
    readonly spec: ArtifactImageSpec;
    readonly taskId: string;
  }[];
  /** IDs of Motion Library blocks automatically cast into the webpage prompt (when applicable). */
  readonly autoMotionCastIds?: readonly string[] | undefined;
  /** Diagnostics from Stage 3 parallel specialist directors (Visual / Motion / Precision SVG). */
  readonly stage3Directors?:
    | {
        readonly visualDirectorUsed: boolean;
        readonly visualRefinedSlotCount: number;
        readonly motionUpgradedSections: readonly string[];
        readonly motionBlockIds: readonly string[];
        readonly svgHydratedSlots: readonly string[];
        readonly timings?: Stage3DirectorTimings | undefined;
      }
    | undefined;
  /** Exact wall-clock timing breakdown across Stage 2, Stage 3, post-process, and video hydration. */
  readonly timings?:
    | {
        readonly skeletonStreamMs: number;
        readonly stage3Ms: number;
        readonly postProcessMs: number;
        readonly videoHydrationMs: number;
        readonly totalMs: number;
      }
    | undefined;
  /**
   * Releases the v1-persistence barrier so any late-arriving media (slow images or video
   * scroll-scrub frames) can safely patch the saved file on disk without racing v1 write.
   */
  readonly notifyV1Persisted: (savedPath?: string) => void;
}

const REPAIR_IMAGE_WAIT_TIMEOUT_MS = 45_000;

/**
 * Unified Stage 1 + Stage 2 executor for webpages and 16:9 presentations across Chat, Canvas
 * (new card from 0 & edit/regenerate), and Workflows.
 */
export async function executeUnifiedArtifactProduction(
  request: UnifiedArtifactProductionRequest,
): Promise<UnifiedArtifactProductionResult> {
  const productionStartAt = Date.now();
  const strategies = request.strategies ?? {};
  if (strategies.specResolver) {
    await strategies.specResolver();
  }
  if (strategies.extensionWorker) {
    await strategies.extensionWorker();
  }

  const resolvedImages = request.resolvedImages ?? new Map<string, string>();
  // Planned slots are reserved even when ffmpeg or the video provider completes
  // after the first HTML pass. Unknown empty shells still get removed.
  const pendingVideoSlots = new Set(request.prePlannedVideoSpecs?.map((spec) => spec.slot));
  const resolvedVideos = request.resolvedVideos ?? new Map<string, ResolvedArtifactVideoAsset>();

  let persistedPath = request.mediaHost?.outputPath ?? "";
  let resolveV1Persisted: (() => void) | undefined;
  const v1PersistedPromise = new Promise<void>((resolve) => {
    resolveV1Persisted = resolve;
  });
  const notifyV1Persisted = (savedPath?: string) => {
    if (savedPath) persistedPath = savedPath;
    resolveV1Persisted?.();
  };

  // Stage 1: Targeted in-place surgical patch with strict safety barrier (never silently redraw).
  const canTrySurgicalPatch =
    request.allowSurgicalPatch !== false &&
    Boolean(request.existingContent?.trim()) &&
    shouldUseSurgicalPatch({
      existingContent: request.existingContent!,
      prompt: request.prompt,
      ...(request.editMode ? { editMode: request.editMode } : {}),
      ...(request.targetSelector ? { targetSelector: request.targetSelector } : {}),
      format: request.format,
    });

  if (canTrySurgicalPatch && request.existingContent) {
    await request.onSurgicalPatchStart?.();
    const surgicalRunner = strategies.surgicalRepair ?? runSurgicalArtifactPatch;
    const patchResult = await surgicalRunner({
      runtime: request.runtime,
      runModel: request.runModel,
      botId: request.botId,
      spaceId: request.spaceId,
      userId: request.userId,
      ...(request.traceId ? { traceId: request.traceId } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
      format: request.format,
      cardId: request.cardId,
      existingContent: request.existingContent,
      prompt: request.prompt,
      ...(request.editMode ? { editMode: request.editMode } : {}),
      ...(request.targetSelector ? { targetSelector: request.targetSelector } : {}),
      ...(request.designBriefText ? { designBriefText: request.designBriefText } : {}),
      ...(request.projectConstitutionBlock
        ? { projectConstitutionBlock: request.projectConstitutionBlock }
        : {}),
      ...(request.designSystemMarkdown
        ? { designSystemMarkdown: request.designSystemMarkdown }
        : {}),
      ...(request.referenceCraftChecklist
        ? { referenceCraftChecklist: request.referenceCraftChecklist }
        : {}),
      ...(request.workspacePath ? { workspacePath: request.workspacePath } : {}),
      modelSeesImages: request.allowVisionInput !== false,
      ...(request.referenceTurnImages ? { referenceImages: request.referenceTurnImages } : {}),
      ...(request.existingAssets ? { existingAssets: request.existingAssets } : {}),
      ...(request.preserveExistingImages !== undefined
        ? { preserveExistingImages: request.preserveExistingImages }
        : {}),
      ...(request.onActivity ? { onActivity: request.onActivity } : {}),
    }).catch((err) => ({
      content: null,
      usedSurgicalPatch: false,
      appliedCount: 0,
      preservedExistingImageUrls: [] as readonly string[],
      failureReason: err instanceof Error ? err.message : String(err),
    }));

    if (!patchResult.content) {
      const msg = request.surgicalPatchErrorMessage
        ? request.surgicalPatchErrorMessage(patchResult.failureReason)
        : `局部精准修改未能定位到目标代码块（${patchResult.failureReason ?? "未匹配目标片段"}），已保留原稿不做任何改动。请确认具体页码或重新选中元素后重试；若确实需要整份推倒重画，请明确说明「推倒重做」。`;
      throw new UnifiedSurgicalPatchPreservedError(msg, patchResult.failureReason);
    }

    if (request.preLaunchedMediaPromises && request.preLaunchedMediaPromises.length > 0) {
      await Promise.allSettled(request.preLaunchedMediaPromises);
    }
    let patchedHtml = patchResult.content;
    if (
      resolvedImages.size > 0 &&
      request.pendingImageSpecs &&
      request.pendingImageSpecs.length > 0
    ) {
      patchedHtml = injectResolvedImageSlotsIntoHtml(
        patchedHtml,
        resolvedImages,
        request.pendingImageSpecs,
      );
    }
    if (
      resolvedVideos.size > 0 &&
      request.prePlannedVideoSpecs &&
      request.prePlannedVideoSpecs.length > 0
    ) {
      patchedHtml = injectResolvedVideoSlotsIntoHtml(
        patchedHtml,
        resolvedVideos,
        request.prePlannedVideoSpecs,
      );
    }

    const postProcessedHtml =
      request.format === "webpage"
        ? (
            await postProcessGeneratedWebpageHtml(patchedHtml, {
              pendingVideoSlots,
              designSystemText: request.designSystemMarkdown,
              track: request.webpageTrack,
            }).catch(() => ({ html: patchedHtml }))
          ).html
        : patchedHtml;

    return {
      html: postProcessedHtml,
      rawExtractedHtml: patchResult.content,
      usedSurgicalPatch: patchResult.usedSurgicalPatch,
      surgicalPatchCount: patchResult.appliedCount,
      effectiveMediaImageRefs: [],
      resolvedImages,
      resolvedVideos,
      launchedImageTasks: [],
      notifyV1Persisted,
    };
  }

  // Stage 2: Unified streaming HTML/presentation assembly + concurrent media hydration.
  let effectiveBuiltPrompt = strategies.designDirector
    ? await strategies.designDirector({
        format: request.format,
        prompt: request.prompt,
        builtPrompt: request.builtPrompt,
      })
    : request.builtPrompt;

  // Inject the single-file embedded SPEC + 3-slot protocol for non-App webpages so the streaming
  // skeleton declares `<!-- DP_DESIGN_PLAN -->` and clean Visual / Motion / SVG handoff slots.
  const effectiveIsAppUi =
    Boolean(request.isAppUi) ||
    (request.format === "webpage" &&
      ((request.webpageTrack !== undefined && request.webpageTrack !== "c-side-showcase") ||
        shouldAttachAppUiCraft(request.prompt, request.title)));
  const stage3Enabled =
    request.format === "webpage" &&
    !effectiveIsAppUi &&
    (Boolean(request.enableStage3DirectorsInTests) || !process.env.VITEST);
  const stage3MotionEnabled = stage3Enabled && Boolean(request.enableStage3Motion);
  const isV7FullDesignSystem =
    request.designSystemDepth === "full" &&
    Boolean(
      request.designSystemMarkdown &&
        (/^schema:\s*["']?loom\.design-system\/v7["']?/im.test(request.designSystemMarkdown) ||
          /^schema_version:\s*["']?7\./im.test(request.designSystemMarkdown)),
    );

  if (request.format === "webpage" && !effectiveIsAppUi) {
    const specProtocol = buildEmbeddedSpecAndSlotsProtocol({
      isRouteAFull: request.designSystemDepth === "full",
      hasImageGen:
        Boolean(request.mediaCapabilities?.hasImage) && request.effectiveMediaTier !== "code-only",
      mediaCapabilities: request.mediaCapabilities,
      enableStage3Motion: stage3MotionEnabled,
      hasSvgDirector: stage3Enabled,
    });
    if (!effectiveBuiltPrompt.includes("DP_DESIGN_PLAN")) {
      effectiveBuiltPrompt = `${effectiveBuiltPrompt}\n\n${specProtocol}`;
    }
  }

  // Deterministic 0ms-LLM Motion Library auto-casting for non-V7 webpages when Stage 3 Motion
  // Director is inactive. V7 full DESIGN.md specs already own their native motion choreography.
  const autoMotionCast =
    request.format === "webpage" &&
    !effectiveIsAppUi &&
    !stage3MotionEnabled &&
    !isV7FullDesignSystem
      ? buildAutoMotionCastPromptBlock(request.inspirationService, {
          title: request.title,
          prompt: request.prompt,
          designBriefText: request.designBriefText,
          existingBuiltPrompt: effectiveBuiltPrompt,
          hasImages:
            Boolean(request.mediaCapabilities?.hasImage) &&
            request.effectiveMediaTier !== "code-only",
          isAppUi: effectiveIsAppUi,
        })
      : undefined;
  if (autoMotionCast?.promptBlock) {
    effectiveBuiltPrompt = `${effectiveBuiltPrompt}\n\n${autoMotionCast.promptBlock}`;
  }

  const assembler = strategies.assembler ?? runStreamingHtmlArtifactGeneration;
  const skeletonStartAt = Date.now();
  const streamResult = await assembler({
    pendingVideoSlots,
    runtime: request.runtime,
    runModel: request.runModel,
    botId: request.botId,
    spaceId: request.spaceId,
    userId: request.userId,
    ...(request.traceId ? { traceId: request.traceId } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
    format: request.format,
    title: request.title,
    prompt: request.prompt,
    builtPrompt: effectiveBuiltPrompt,
    ...(stage3Enabled ? { deferMultiSlotImagesForVisualDirector: true } : {}),
    ...(request.designSystemMarkdown ? { designSystemMarkdown: request.designSystemMarkdown } : {}),
    ...(request.designBriefText ? { designBriefText: request.designBriefText } : {}),
    ...(request.referenceCraftBrief ? { referenceCraftBrief: request.referenceCraftBrief } : {}),
    ...(request.webpageTrack ? { webpageTrack: request.webpageTrack } : {}),
    ...(request.referenceTurnImages ? { referenceTurnImages: request.referenceTurnImages } : {}),
    allowVisionInput: request.allowVisionInput !== false,
    ...(request.styleReferenceCandidate
      ? { styleReferenceCandidate: request.styleReferenceCandidate }
      : {}),
    ...(request.brandImageRefs ? { brandImageRefs: request.brandImageRefs } : {}),
    ...(request.personalVisualAssets && request.personalVisualAssets.length > 0
      ? { personalVisualAssets: request.personalVisualAssets }
      : {}),
    ...(request.mediaCapabilities ? { mediaCapabilities: request.mediaCapabilities } : {}),
    ...(request.effectiveMediaTier ? { effectiveMediaTier: request.effectiveMediaTier } : {}),
    resolvedImages,
    ...(request.pendingImageSpecs && request.pendingImageSpecs.length > 0
      ? { pendingImageSpecs: request.pendingImageSpecs }
      : {}),
    ...(request.slideOutline ? { slideOutline: request.slideOutline } : {}),
    ...(request.slideOutlineBlock ? { slideOutlineBlock: request.slideOutlineBlock } : {}),
    ...(request.deckStructureBlueprints
      ? { deckStructureBlueprints: request.deckStructureBlueprints }
      : {}),
    ...(request.deckStructureRefImagesBySlide
      ? { deckStructureRefImagesBySlide: request.deckStructureRefImagesBySlide }
      : {}),
    ...(request.deckStructureRefsBySlide
      ? { deckStructureRefsBySlide: request.deckStructureRefsBySlide }
      : {}),
    ...(request.deckImageSlotBySlide ? { deckImageSlotBySlide: request.deckImageSlotBySlide } : {}),
    ...(request.deckImagePromisesBySlide
      ? { deckImagePromisesBySlide: request.deckImagePromisesBySlide }
      : {}),
    ...(request.deckGeneratedImagesBySlide
      ? { deckGeneratedImagesBySlide: request.deckGeneratedImagesBySlide }
      : {}),
    ...(request.deckImageInspectionsBySlide
      ? { deckImageInspectionsBySlide: request.deckImageInspectionsBySlide }
      : {}),
    ...(request.enableStreamSlotsInTests !== undefined
      ? { enableStreamSlotsInTests: request.enableStreamSlotsInTests }
      : {}),
    ...(request.mediaHost
      ? {
          mediaHost: {
            mediaService: request.mediaHost.mediaService as LoomMediaService,
            mediaReady: request.mediaHost.mediaReady
              ? Promise.resolve(request.mediaHost.mediaReady).then(() => undefined)
              : Promise.resolve(),
            scopedKey: request.mediaHost.scopedKey,
            agentId: request.mediaHost.agentId,
            projectId: request.mediaHost.projectId,
            writeFile: (args) => request.mediaHost!.canvasStore.writeFile(args),
            resolveSafeFilePath: (rel) =>
              request.mediaHost!.canvasStore.resolveSafeFilePath(request.mediaHost!.scopedKey, rel),
          },
        }
      : {}),
    ...(request.onActivity ? { onActivity: request.onActivity } : {}),
    ...(request.onStreamPreview ? { onStreamPreview: request.onStreamPreview } : {}),
    ...(request.onImageSlotReady ? { onImageSlotReady: request.onImageSlotReady } : {}),
  });

  for (const [slot, url] of streamResult.resolvedImages) {
    resolvedImages.set(slot, url);
  }
  const skeletonStreamMs = Date.now() - skeletonStartAt;

  request.onActivity?.();
  if (request.preLaunchedMediaPromises && request.preLaunchedMediaPromises.length > 0) {
    await Promise.allSettled(request.preLaunchedMediaPromises);
  }
  request.onActivity?.();

  let html =
    resolvedImages.size > 0 && request.pendingImageSpecs && request.pendingImageSpecs.length > 0
      ? injectResolvedImageSlotsIntoHtml(
          streamResult.html,
          resolvedImages,
          request.pendingImageSpecs,
        )
      : streamResult.html;

  if (
    resolvedVideos.size > 0 &&
    request.prePlannedVideoSpecs &&
    request.prePlannedVideoSpecs.length > 0
  ) {
    html = injectResolvedVideoSlotsIntoHtml(html, resolvedVideos, request.prePlannedVideoSpecs);
  }

  // Stage 3: Parallel Specialist Directors (Visual / Motion / Precision SVG) operating directly
  // on the real streamed webpage HTML skeleton (single-file truth, zero-collision merge).
  const launchedImageTasks = [...streamResult.launchedImageTasks];
  let stage3Summary: UnifiedArtifactProductionResult["stage3Directors"];
  let stage3ResolvedImageFilePaths: ReadonlyMap<string, string> | undefined;
  let stage3PlannedVideoUpgrades: readonly MediaDirectorVideoUpgrade[] | undefined;
  let stage3Ms = 0;
  let postProcessMs = 0;
  if (stage3Enabled) {
    const stage3StartAt = Date.now();
    const stage3 = await runStage3WebpageDirectors({
      html,
      title: request.title,
      prompt: request.prompt,
      runtime: request.runtime,
      runModel: request.runModel,
      botId: request.botId,
      spaceId: request.spaceId,
      userId: request.userId,
      ...(request.traceId ? { traceId: request.traceId } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
      isAppUi: effectiveIsAppUi,
      isRouteAFull: request.designSystemDepth === "full",
      ...(request.designSystemMarkdown
        ? { designSystemMarkdown: request.designSystemMarkdown }
        : {}),
      ...(request.referenceTurnImages && request.referenceTurnImages.length > 0
        ? { referenceImages: request.referenceTurnImages }
        : {}),
      styleAnchor: streamResult.refinedMediaDna.styleAnchor,
      effectiveMediaImageRefs: streamResult.effectiveMediaImageRefs,
      ...(request.personalVisualAssets
        ? { personalVisualAssets: request.personalVisualAssets }
        : {}),
      resolvedImages,
      launchedImageTasks,
      ...(request.mediaCapabilities ? { mediaCapabilities: request.mediaCapabilities } : {}),
      ...(request.effectiveMediaTier ? { effectiveMediaTier: request.effectiveMediaTier } : {}),
      ...(request.mediaHost
        ? {
            mediaHost: {
              mediaService: request.mediaHost.mediaService,
              mediaReady: request.mediaHost.mediaReady,
              scopedKey: request.mediaHost.scopedKey,
              agentId: request.mediaHost.agentId,
              projectId: request.mediaHost.projectId,
              resolveSafeFilePath: (rel) =>
                request.mediaHost!.canvasStore.resolveSafeFilePath(
                  request.mediaHost!.scopedKey,
                  rel,
                ),
            },
          }
        : {}),
      ...(request.inspirationService ? { inspirationService: request.inspirationService } : {}),
      ...(request.onActivity ? { onActivity: request.onActivity } : {}),
      ...(request.onStreamPreview ? { onStreamPreview: request.onStreamPreview } : {}),
      ...(request.onImageSlotReady ? { onImageSlotReady: request.onImageSlotReady } : {}),
      enableMotionDirector: stage3MotionEnabled,
      enableInTests: Boolean(request.enableStage3DirectorsInTests),
    });
    stage3Ms = Date.now() - stage3StartAt;
    if (stage3.html !== html) {
      const ppStartAt = Date.now();
      html = (
        await postProcessGeneratedWebpageHtml(stage3.html, {
          pendingVideoSlots,
          designSystemText: request.designSystemMarkdown,
          track: request.webpageTrack,
        }).catch(() => ({ html: stage3.html }))
      ).html;
      postProcessMs = Date.now() - ppStartAt;
    }
    stage3ResolvedImageFilePaths = stage3.resolvedImageFilePaths;
    stage3PlannedVideoUpgrades = stage3.plannedVideoUpgrades;
    stage3Summary = {
      visualDirectorUsed: stage3.visualDirectorUsed,
      visualRefinedSlotCount: stage3.visualRefinedSlotCount,
      motionUpgradedSections: stage3.motionUpgradedSections,
      motionBlockIds: stage3.motionBlockIds,
      svgHydratedSlots: stage3.svgHydratedSlots,
      ...(stage3.timings ? { timings: stage3.timings } : {}),
    };
  }

  // L4 declared video hydration + late video backfill (only when full-media video is active and
  // caller did not already pre-plan explicit video slots).
  let videoHydrationMs = 0;
  if (
    request.format === "webpage" &&
    request.mediaHost &&
    request.mediaCapabilities &&
    request.effectiveMediaTier === "full-media" &&
    (!request.prePlannedVideoSpecs || request.prePlannedVideoSpecs.length === 0) &&
    !process.env.VITEST
  ) {
    const videoStartAt = Date.now();
    const host = request.mediaHost;
    let videoWriteChain: Promise<void> = Promise.resolve();
    const videoHydration = await hydrateDeclaredVideoSlotsForL4({
      html,
      mediaService: host.mediaService as LoomMediaService,
      mediaReady: host.mediaReady
        ? Promise.resolve(host.mediaReady).then(() => undefined)
        : Promise.resolve(),
      mediaCapabilities: request.mediaCapabilities,
      effectiveMediaTier: request.effectiveMediaTier,
      scopedKey: host.scopedKey,
      agentId: host.agentId,
      projectId: host.projectId,
      designSystemMarkdown: request.designSystemMarkdown,
      styleAnchor: streamResult.refinedMediaDna.styleAnchor,
      ...(stage3ResolvedImageFilePaths
        ? { resolvedImageFilePaths: stage3ResolvedImageFilePaths }
        : {}),
      ...(resolvedImages.size > 0 ? { resolvedImageUrls: resolvedImages } : {}),
      ...(stage3PlannedVideoUpgrades && stage3PlannedVideoUpgrades.length > 0
        ? {
            extraVideoSpecs: stage3PlannedVideoUpgrades.map((vu) => ({
              slot: vu.slot,
              prompt: vu.prompt,
              aspectRatio: vu.aspectRatio,
              role: vu.role,
              ...(vu.duration ? { duration: vu.duration } : {}),
              keyframeSlot: vu.slot,
              ...(vu.endframeSlot ? { endframeSlot: vu.endframeSlot } : {}),
            })),
          }
        : {}),
      encodeFileUrl: encodeWorkspaceFileUrl,
      resolveSafeFilePath: (rel) => host.canvasStore.resolveSafeFilePath(host.scopedKey, rel),
      initialWaitBudgetMs: 15_000,
      readyToBackfill: v1PersistedPromise,
      onLateVideoReady: async (lateVideo) => {
        if (request.signal?.aborted) return;
        videoWriteChain = bestEffort(
          "unified-late-video-backfill-write",
          videoWriteChain.then(async () => {
            if (request.signal?.aborted) return;
            const targetPath = persistedPath || host.outputPath;
            const current = await host.canvasStore.readTextFile(host.scopedKey, targetPath);
            if (!current.content.trim()) return;
            let updated = injectResolvedVideoSlotsIntoHtml(
              current.content,
              new Map([[lateVideo.slot, lateVideo]]),
              [{ slot: lateVideo.slot, prompt: lateVideo.prompt, role: lateVideo.role }],
            );
            updated = upgradeImageSlotToVideoInHtml({
              html: updated,
              slot: lateVideo.slot,
              videoUrl: lateVideo.url,
              posterUrl: lateVideo.posterUrl,
              role: lateVideo.role,
              frameUrls: lateVideo.frameUrls,
            });
            if (updated !== current.content) {
              await host.canvasStore.writeFile({
                agentId: host.scopedKey,
                path: targetPath,
                text: updated,
              });
              await request.onLateVideoBackfillWritten?.({
                slot: lateVideo.slot,
                path: targetPath,
              });
            }
          }),
        ).then(() => undefined);
        await videoWriteChain;
      },
    });
    html = videoHydration.html;
    for (const v of videoHydration.resolvedVideos) {
      resolvedVideos.set(v.slot, v);
    }
    videoHydrationMs = Date.now() - videoStartAt;
  }

  return {
    html,
    rawExtractedHtml: streamResult.rawExtractedHtml,
    usedSurgicalPatch: false,
    surgicalPatchCount: 0,
    refinedMediaDna: streamResult.refinedMediaDna,
    effectiveMediaImageRefs: streamResult.effectiveMediaImageRefs,
    resolvedImages,
    resolvedVideos,
    launchedImageTasks,
    ...(() => {
      const mergedMotionIds =
        stage3Summary && stage3Summary.motionBlockIds.length > 0
          ? stage3Summary.motionBlockIds
          : autoMotionCast?.assignedIds;
      return mergedMotionIds && mergedMotionIds.length > 0
        ? { autoMotionCastIds: mergedMotionIds }
        : {};
    })(),
    ...(stage3Summary ? { stage3Directors: stage3Summary } : {}),
    timings: {
      skeletonStreamMs,
      stage3Ms,
      postProcessMs,
      videoHydrationMs,
      totalMs: Date.now() - productionStartAt,
    },
    notifyV1Persisted,
  };
}

// ---------------------------------------------------------------------------
// Stage 4: Unified L5 Quality Gate + Repair Image Callback + Thumbnail Seeding
// ---------------------------------------------------------------------------

export interface RunUnifiedArtifactQualityAndSeedInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly format: UnifiedArtifactFormat;
  readonly html: string;
  readonly title: string;
  readonly userPrompt: string;
  readonly cardId: string;
  readonly projectId?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly outputPath: string;
  /** Exact `mtimeMs` from the v1 `canvasStore.writeFile` so thumbnail seeding never poisons a newer file. */
  readonly v1MtimeMs: number;
  readonly canvasStore: UnifiedArtifactCanvasStore;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly designBrief?: string | undefined;
  readonly designSystemName?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly designSystemDepth?: DesignSystemDepth | undefined;
  readonly qaProfile?: L3QaProfile | undefined;
  readonly webpageTrack?: WebpageTrack | undefined;
  readonly referenceFidelityTarget?: ReferenceFidelityTarget | undefined;
  readonly referenceCraftChecklist?: string | undefined;
  readonly referenceImages?: readonly AgentInputImage[] | undefined;
  readonly embeddedAssetUrls?: readonly string[] | undefined;
  readonly slideOutline?: SlideOutline | undefined;
  readonly deckMode?: DeckReadingMode | undefined;
  readonly enableSubjectiveVisualReview?: boolean | undefined;
  readonly repairImageMedia?: {
    readonly mediaService: UnifiedMediaGeneratorService;
    readonly mediaReady?: Promise<unknown> | undefined;
    readonly styleAnchor?: string | undefined;
    readonly referencePaths?: readonly string[] | undefined;
  };
  readonly qualityRubric?: QualityRubric | undefined;
  readonly onPhase?: (phase: "auditing" | "polishing") => Promise<void> | void;
  /**
   * Optional override for tests (e.g. `runAsyncPolishOverride` in canvas job route tests).
   */
  readonly overrideRunner?:
    | ((args: {
        readonly html: string;
        readonly onPhase: (phase: "auditing" | "polishing") => void;
      }) => Promise<{
        readonly html: string;
        readonly repaired: boolean;
        readonly defectCount: number;
        readonly anchorScreenshotPath?: string | undefined;
      }>)
    | undefined;
}

export interface RunUnifiedArtifactQualityAndSeedResult {
  readonly loopResult: AuditAndPolishArtifactResult;
  readonly persistedV2?: {
    readonly path: string;
    readonly mtimeMs: number;
    readonly size: number;
  };
  readonly thumbnailSeeded: boolean;
}

/**
 * Shared L5 post-render quality gate + 45s repair image callback + v2 write + single-capture
 * thumbnail cache seeding with `expectedMtimeMs` race protection.
 */
export async function runUnifiedArtifactQualityAndSeed(
  input: RunUnifiedArtifactQualityAndSeedInput,
): Promise<RunUnifiedArtifactQualityAndSeedResult> {
  const generateImage: LoomImageGeneratorCallback | undefined = input.repairImageMedia
    ? async (req) => {
        try {
          await input.repairImageMedia!.mediaReady;
          const task = await input.repairImageMedia!.mediaService.generate({
            agentId: input.scopedKey,
            surface: "image",
            prompt: req.prompt,
            aspect: req.aspectRatio,
            ...(input.repairImageMedia!.referencePaths &&
            input.repairImageMedia!.referencePaths.length > 0
              ? { images: [...input.repairImageMedia!.referencePaths] }
              : {}),
            projectId: input.projectId,
          });
          const done = await input.repairImageMedia!.mediaService.waitForTask(
            task.taskId,
            REPAIR_IMAGE_WAIT_TIMEOUT_MS,
          );
          if (done.status === "done" && done.file?.name) {
            return { url: encodeWorkspaceFileUrl(input.agentId, done.file.name) };
          }
        } catch {
          // Non-blocking: leave original markup intact if repair image gen fails.
        }
        return null;
      }
    : undefined;

  let loopResult: AuditAndPolishArtifactResult;
  if (input.overrideRunner) {
    const raw = await input.overrideRunner({
      html: input.html,
      onPhase: (phase) => {
        void input.onPhase?.(phase);
      },
    });
    loopResult = {
      html: raw.html,
      repaired: raw.repaired,
      passedWithoutRepair: !raw.repaired && raw.defectCount === 0,
      defectCount: raw.defectCount,
      blockingErrors: [],
      ...(raw.anchorScreenshotPath ? { anchorScreenshotPath: raw.anchorScreenshotPath } : {}),
    };
  } else {
    const rubric = input.qualityRubric ?? auditAndPolishRenderedArtifact;
    loopResult = await rubric({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      ...(input.traceId ? { traceId: input.traceId } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      format: input.format,
      html: input.html,
      title: input.title,
      userPrompt: input.userPrompt,
      ...(input.slideOutline ? { slideOutline: input.slideOutline } : {}),
      ...(input.deckMode ? { deckMode: input.deckMode } : {}),
      cardId: input.cardId,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
      ...(input.designBrief ? { designBrief: input.designBrief } : {}),
      ...(input.designSystemName ? { designSystemName: input.designSystemName } : {}),
      ...(input.designSystemMarkdown ? { designSystemMarkdown: input.designSystemMarkdown } : {}),
      ...(input.designSystemDepth ? { designSystemDepth: input.designSystemDepth } : {}),
      ...(input.qaProfile ? { qaProfile: input.qaProfile } : {}),
      ...(input.webpageTrack ? { webpageTrack: input.webpageTrack } : {}),
      ...(input.referenceFidelityTarget
        ? { referenceFidelityTarget: input.referenceFidelityTarget }
        : {}),
      ...(input.referenceCraftChecklist
        ? { referenceCraftChecklist: input.referenceCraftChecklist }
        : {}),
      ...(input.referenceImages && input.referenceImages.length > 0
        ? { referenceImages: input.referenceImages }
        : {}),
      ...(input.embeddedAssetUrls && input.embeddedAssetUrls.length > 0
        ? { embeddedAssetUrls: input.embeddedAssetUrls }
        : {}),
      ...(input.enableSubjectiveVisualReview !== undefined
        ? { enableSubjectiveVisualReview: input.enableSubjectiveVisualReview }
        : {}),
      ...(generateImage
        ? {
            generateImage,
            ...(input.repairImageMedia?.styleAnchor
              ? { imageStyleAnchor: input.repairImageMedia.styleAnchor }
              : {}),
          }
        : {}),
      ...(input.onPhase ? { onPhase: input.onPhase } : {}),
    });
  }

  let persistedV2:
    | { readonly path: string; readonly mtimeMs: number; readonly size: number }
    | undefined;
  let thumbnailSeeded = false;

  if (input.signal?.aborted) {
    return { loopResult, thumbnailSeeded: false };
  }

  if (loopResult.repaired && loopResult.html !== input.html) {
    persistedV2 = await input.canvasStore.writeFile({
      agentId: input.scopedKey,
      path: input.outputPath,
      text: loopResult.html,
      ...(loopResult.anchorScreenshotPath ? { skipThumbnailPrewarm: true } : {}),
    });
    if (loopResult.anchorScreenshotPath) {
      thumbnailSeeded = await seedCanvasThumbnailCacheFromAuditShot({
        canvasStore: input.canvasStore,
        agentId: input.scopedKey,
        relPath: persistedV2.path,
        format: input.format,
        anchorScreenshotPath: loopResult.anchorScreenshotPath,
        expectedMtimeMs: persistedV2.mtimeMs,
      });
    }
  } else if (loopResult.anchorScreenshotPath) {
    thumbnailSeeded = await seedCanvasThumbnailCacheFromAuditShot({
      canvasStore: input.canvasStore,
      agentId: input.scopedKey,
      relPath: input.outputPath,
      format: input.format,
      anchorScreenshotPath: loopResult.anchorScreenshotPath,
      expectedMtimeMs: input.v1MtimeMs,
    });
  }

  return {
    loopResult,
    ...(persistedV2 ? { persistedV2 } : {}),
    thumbnailSeeded,
  };
}
