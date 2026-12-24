import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { bestEffort, getLogger } from "@designpod/logging";
import {
  listArtifactVersions,
  recordArtifactVersion,
  toCanvasVersionSnapshot,
} from "@designpod/studio-engine/artifact-versions";
import { readConfirmedLoomBotHabitsPrompt } from "@designpod/studio-engine/bot-habits";
import { resolveUpstreamDesignSystemFromCanvasState } from "@designpod/studio-engine/canvas-context";
import { isPostGenQaEnabled } from "@designpod/studio-engine/post-gen-qa-gates";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type {
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  ResolvedArtifactVideoAsset,
} from "@designpod/studio-engine/web-design";
import {
  auditAiSlopSignals,
  auditReferenceFidelity,
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  buildEmergencyGoldenSkeletonHtml,
  extractVideoPosterAndFrames,
  hydrateInspirationReferences,
  injectResolvedVideoSlotsIntoHtml,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  routeL1PresentationEntry,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import { createIdleWatchdog } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import { publishMessage } from "../assembly/run-messages.js";
import type {
  ArtifactImageSpec,
  LoomArtifactFormat,
  ProcessMilestonePayload,
  ResolvedL1DesignSystemPayload,
} from "./loom-design/artifact-generation-engine.js";
import {
  buildLoomArtifactPrompt,
  buildStreamingPreviewHtml,
  detectLoomMediaCapabilities,
  encodeWorkspaceFileUrl,
  ensureDesignSystemCardLinkedOnCanvas,
  extractGeneratedArtifactHtml,
  extractGeneratedDocumentMarkdown,
  hydrateDeclaredVideoSlotsForL4,
  injectResolvedImageSlotsIntoHtml,
  inspectTargetUpstreamProcessState,
  orchestrateWebpageProcessMilestones,
  previewFastL1WebsiteDesignSystemMatch,
  resolveL1WebpageEntry,
  runStreamingHtmlArtifactGeneration,
  stampTargetLastGeneratedInputsHash,
  syncProcessMilestoneOnCanvas,
  toPersonalVisualAssetCandidates,
} from "./loom-design/artifact-generation-engine.js";
import {
  auditAndPolishRenderedArtifact,
  buildReferenceFidelityContext,
  runSurgicalArtifactPatch,
} from "./loom-design/artifact-visual-loop.js";
import {
  collectBrandImageReferencePaths,
  extractDesignSystemMediaDna,
  planBrandCoherentImageSpecs,
} from "./loom-design/brand-media-director.js";
import { resolveDesignPacketForArtifact } from "./loom-design/design-packet.js";
import type { PresentationPipelineResult } from "./loom-design/presentation-pipeline.js";
import { preparePresentationDeckContext } from "./loom-design/presentation-pipeline.js";
import {
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
} from "./loom-design/project-constitution.js";
import type { SlideOutline } from "./loom-design/slide-outline.js";
import {
  composeMediaReferencePaths,
  finalizeDeclaredImageSlotsInHtml,
  stageStyleReferenceImageForMedia,
} from "./loom-design/streaming-image-slots.js";
import type { ArtifactEditMode } from "./loom-design/surgical-patch.js";
import {
  extractPreservedImageUrlsFromHtml,
  parseArtifactEditMode,
  shouldUseSurgicalPatch,
} from "./loom-design/surgical-patch.js";
import type { VisualEvaluationResult } from "./loom-design/visual-evaluator.js";
import { prepareDesignSystemReferenceImages } from "./loom-design/visual-tool-results.js";
import {
  runNativeLoomDocumentGeneration,
  scheduleNativeDocLightQaRepair,
} from "./loom-doc/loom-doc-ops.js";
import type { ToolCall } from "./run-tool-gate.js";
import { resolveDesignSystemFromCanvasState } from "./run-tools-loom-canvas-query.js";
import {
  claimPrecreatedCanvasCard,
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  getLoomServices,
  getRunLocale,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

class SurgicalPatchPreservedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SurgicalPatchPreservedError";
  }
}

const ARTIFACT_IDLE_TIMEOUT_MS = 0;
const MAX_BACKGROUND_ARTIFACT_IMAGES = 3;
const MAX_BACKGROUND_ARTIFACT_VIDEOS = 2;

export {
  buildLoomArtifactPrompt,
  buildStreamingPreviewHtml,
  extractGeneratedArtifactHtml,
  extractGeneratedDocumentMarkdown,
  hydrateDeclaredVideoSlotsForL4,
  injectResolvedImageSlotsIntoHtml,
  type LoomArtifactFormat,
};

function parseArtifactImageSpecs(raw: unknown): ArtifactImageSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: ArtifactImageSpec[] = [];
  for (let i = 0; i < raw.length && specs.length < MAX_BACKGROUND_ARTIFACT_IMAGES; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
    if (!prompt) continue;
    const slot =
      typeof obj.slot === "string" && obj.slot.trim()
        ? obj.slot.trim()
        : `image-${specs.length + 1}`;
    const aspectRatio =
      typeof obj.aspect_ratio === "string" && obj.aspect_ratio.trim()
        ? obj.aspect_ratio.trim()
        : typeof obj.aspectRatio === "string" && obj.aspectRatio.trim()
          ? obj.aspectRatio.trim()
          : undefined;
    const rawRole = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
    const role = rawRole === "atmosphere" || rawRole === "subject" ? rawRole : undefined;
    specs.push({
      slot,
      prompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(role ? { role } : {}),
    });
  }
  return specs;
}

export function parseArtifactMediaTier(raw: unknown): LoomMediaTierPreference {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (
    value === "code-only" ||
    value === "image-only" ||
    value === "full-media" ||
    value === "auto"
  ) {
    return value;
  }
  return "auto";
}

export function parseArtifactVideoSpecs(raw: unknown): LoomVideoSlotSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: LoomVideoSlotSpec[] = [];
  for (let i = 0; i < raw.length && specs.length < MAX_BACKGROUND_ARTIFACT_VIDEOS; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
    if (!prompt) continue;
    const slot =
      typeof obj.slot === "string" && obj.slot.trim()
        ? obj.slot.trim()
        : `video-${specs.length + 1}`;
    const aspectRatio =
      typeof obj.aspect_ratio === "string" && obj.aspect_ratio.trim()
        ? obj.aspect_ratio.trim()
        : typeof obj.aspectRatio === "string" && obj.aspectRatio.trim()
          ? obj.aspectRatio.trim()
          : undefined;
    const rawDuration =
      typeof obj.duration === "number" && Number.isFinite(obj.duration)
        ? Math.max(3, Math.min(15, Math.round(obj.duration)))
        : typeof obj.length === "number" && Number.isFinite(obj.length)
          ? Math.max(3, Math.min(15, Math.round(obj.length)))
          : undefined;
    const rawRole = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
    const role = rawRole === "scroll-scrub" || rawRole === "ambient-loop" ? rawRole : undefined;
    specs.push({
      slot,
      prompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(rawDuration ? { duration: rawDuration } : {}),
      ...(role ? { role } : {}),
    });
  }
  return specs;
}

function deriveWorkspaceRootFromSafePath(absPath: string, relPath: string): string | null {
  const cleanRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const relSegments = cleanRel.split("/").filter(Boolean);
  if (relSegments.length === 0) return null;
  let cursor = path.resolve(absPath);
  for (let i = relSegments.length - 1; i >= 0; i--) {
    if (path.basename(cursor) !== relSegments[i]) {
      return null;
    }
    cursor = path.dirname(cursor);
  }
  return cursor;
}

const activeBackgroundArtifactJobs = new Set<Promise<void>>();
const activeCardAbortControllers = new Map<string, AbortController>();

const STYLE_PIVOT_BRANCH_PROMPT_RE =
  /换[一个种套]?.*?(风格|设计系统|视觉|配色|主题|色调|样式|版式)|换成.*?(风格|设计系统|样式|主题)|切换.*?(风格|设计系统|主题)|重[新做]?(设计|做|生成|排)[一个套版]|再[做出生成]+一[个版套]|另[外做起]一[个版套]|switch\s+(?:to\s+)?(?:a\s+)?(?:new|another|different)?\s*(?:style|theme|design\s*system)|redesign\s+(?:in|with)\s+(?:a\s+)?(?:new|different)|new\s+style\s+variant/i;

/**
 * Decide whether a revision call targeting an already-completed card should branch a brand-new
 * side-by-side derived card (style pivot, design-system switch, or full rewrite) rather than
 * overwriting the original card in place.
 */
export function shouldBranchDerivedArtifactCard(input: {
  readonly format: LoomArtifactFormat;
  readonly existingPath?: string;
  readonly requestedOutputPath?: string;
  readonly requestedDesignSystemId?: string;
  readonly existingDesignSystemId?: string;
  readonly editMode: ArtifactEditMode;
  readonly targetSelector?: string;
  readonly prompt: string;
}): boolean {
  if (input.format === "document") return false;
  if (!input.existingPath) return false;
  if (input.targetSelector) return false;
  if (input.editMode === "patch") return false;
  const targetsSameOutputFile =
    Boolean(input.requestedOutputPath) && input.requestedOutputPath === input.existingPath;
  if (targetsSameOutputFile) return false;
  if (
    input.requestedDesignSystemId &&
    input.requestedDesignSystemId !== input.existingDesignSystemId
  ) {
    return true;
  }
  if (input.editMode === "rewrite") return true;
  return STYLE_PIVOT_BRANCH_PROMPT_RE.test(input.prompt);
}

/** Wait for all in-flight background artifact generation jobs to settle (used by tests & shutdown). */
export async function waitForBackgroundArtifactJobs(): Promise<void> {
  while (activeBackgroundArtifactJobs.size > 0) {
    await Promise.allSettled([...activeBackgroundArtifactJobs]);
  }
}

export function normalizeLoomArtifactFormat(raw: unknown): LoomArtifactFormat {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "presentation" || value === "ppt" || value === "slides" || value === "deck") {
    return "presentation";
  }
  if (
    value === "document" ||
    value === "doc" ||
    value === "story" ||
    value === "markdown" ||
    value === "md" ||
    value === "text" ||
    value === "note" ||
    value === "article"
  ) {
    return "document";
  }
  return "webpage";
}

function slugifyFilePart(raw: string, fallback: string): string {
  const clean = raw
    .normalize("NFKC")
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || fallback;
}

function normalizeArtifactPath(
  rawPath: string | undefined,
  format: LoomArtifactFormat,
): string | undefined {
  if (!rawPath) return undefined;
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || /[\0\r\n]/.test(normalized)) return undefined;
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return undefined;
  if (format === "document") {
    return /\.(?:md|markdown|txt)$/i.test(normalized) ? normalized : `${normalized}.md`;
  }
  return /\.html?$/i.test(normalized) ? normalized : `${normalized}.html`;
}

function findExistingCardLayout(
  state: LoomCanvasRecord,
  cardId: string | undefined,
): {
  readonly path?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
} {
  if (!cardId) return {};
  const nodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as LoomCanvasRecord[])
    : [];
  const hit = nodes.find((node) => node && typeof node === "object" && node.id === cardId);
  if (!hit) return {};
  const artifactRec =
    hit.artifact && typeof hit.artifact === "object" && !Array.isArray(hit.artifact)
      ? (hit.artifact as LoomCanvasRecord)
      : undefined;
  const resourceRec =
    artifactRec?.resource &&
    typeof artifactRec.resource === "object" &&
    !Array.isArray(artifactRec.resource)
      ? (artifactRec.resource as LoomCanvasRecord)
      : undefined;
  const filePath =
    (typeof hit.projectFilePath === "string" && hit.projectFilePath.trim()) ||
    (typeof resourceRec?.path === "string" && resourceRec.path.trim()) ||
    (typeof hit.file === "string" && hit.file.trim()) ||
    "";
  return {
    ...(filePath ? { path: filePath } : {}),
    ...(typeof hit.x === "number" && Number.isFinite(hit.x) ? { x: hit.x } : {}),
    ...(typeof hit.y === "number" && Number.isFinite(hit.y) ? { y: hit.y } : {}),
    ...(typeof hit.width === "number" && Number.isFinite(hit.width) ? { width: hit.width } : {}),
    ...(typeof hit.height === "number" && Number.isFinite(hit.height)
      ? { height: hit.height }
      : {}),
  };
}

interface CompletedArtifactPayload {
  readonly ok: true;
  readonly nodeId: string;
  readonly projectId: string;
  readonly filePath: string;
  readonly title: string;
  readonly format: LoomArtifactFormat;
  readonly mediaTier?: LoomMediaCapabilityTier;
  readonly existingAssetsCount?: number;
  readonly editModeUsed?: "surgical-patch" | "full";
  readonly activeVersionId?: string;
  readonly visualQaCompleted?: boolean;
  readonly autoPolished?: boolean;
  readonly remainingBlockingErrors?: number;
  readonly nextAction?: string;
  readonly visualReview?: {
    readonly score: number;
    readonly passed: boolean;
    readonly repaired?: boolean;
    readonly summary: string;
  };
  readonly bytes: number;
  readonly elapsedMs: number;
}

/**
 * One-stop fast webpage / 16:9 presentation / document generator for Loom Canvas:
 * 1. Immediately spawns/reuses a pure light-wave generating card on the canvas (<20ms + SSE delta).
 * 2. By default (`wait: false`), runs generation independently in the background and returns
 *    immediately so the main chat AI can stream copy/explanation in parallel while the card loads.
 * 3. When background generation finishes (even after the chat turn completes), writes the file
 *    and upgrades the exact same card in-place with a smart real title and incremental SSE delta.
 */
export async function loomGenerateArtifact(ctx: RunContext, call: ToolCall) {
  const startedAt = Date.now();
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const prompt = typeof call.args.prompt === "string" ? call.args.prompt.trim() : "";
  if (!prompt) {
    return call.finish({ error: "prompt is required." });
  }
  if (!ctx.deps.runtime || !ctx.runModel) {
    return call.finish({
      error:
        "Dedicated artifact generator runtime is unavailable; use loom_canvas(action='write_file') instead.",
    });
  }

  const format = normalizeLoomArtifactFormat(call.args.format);
  const locale = getRunLocale(ctx);
  const shouldWait = call.args.wait === true;
  const placeOnCanvas = call.args.place_on_canvas !== false;
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const requestedProjectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : pre?.projectId;
  const explicitCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : undefined;
  const explicitTitle =
    typeof call.args.title === "string" && call.args.title.trim()
      ? call.args.title.trim()
      : undefined;
  const requestedOutputPath = normalizeArtifactPath(
    typeof call.args.output_path === "string" ? call.args.output_path : undefined,
    format,
  );
  const requestedSourcePath = normalizeArtifactPath(
    typeof call.args.source_path === "string" ? call.args.source_path : undefined,
    format,
  );
  const requestedDesignSystemId =
    typeof call.args.design_system_id === "string" && call.args.design_system_id.trim()
      ? call.args.design_system_id.trim()
      : undefined;
  const slides =
    typeof call.args.slides === "number" && Number.isFinite(call.args.slides)
      ? Math.round(call.args.slides)
      : undefined;
  const rawPreferredTier = parseArtifactMediaTier(call.args.media_tier);
  // Presentation guardrail: Chat LLM occasionally passes `media_tier: "code-only"` on simple
  // deck prompts (e.g. "自我介绍 PPT"), silently disabling Stage 3B AI cover/editorial imagery
  // and causing slide authors to hallucinate broken stock URLs. Only honor `code-only` on decks
  // when the user prompt explicitly requests text-only / no images.
  const rawDesignBriefText =
    typeof call.args.design_brief === "string" ? call.args.design_brief : "";
  const userExplicitlyForbidsImages =
    /不要配图|不配图|不用配图|别配图|不需要配图|纯文字|无图|\bno\s+images?\b|\btext[- ]?only\b/i.test(
      `${prompt}\n${rawDesignBriefText}`,
    );
  const preferredTier =
    format === "presentation" && rawPreferredTier === "code-only" && !userExplicitlyForbidsImages
      ? "auto"
      : rawPreferredTier;
  const editMode = parseArtifactEditMode(call.args.edit_mode);
  const targetSelector =
    typeof call.args.target_selector === "string" && call.args.target_selector.trim()
      ? call.args.target_selector.trim()
      : undefined;
  const rawImageSpecs = format === "document" ? [] : parseArtifactImageSpecs(call.args.images);
  const rawVideoSpecs = format === "document" ? [] : parseArtifactVideoSpecs(call.args.videos);
  const imageSpecs = preferredTier === "code-only" ? [] : rawImageSpecs;
  const videoSpecs =
    preferredTier === "code-only" || preferredTier === "image-only" ? [] : rawVideoSpecs;

  const services = getLoomServices(ctx.deps.dataDir);
  const { canvasStore } = services;
  let projectId: string;
  try {
    projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
  } catch (error) {
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: pre.title,
        kind: pre.kind,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        phase: "failed",
      }).catch(() => undefined);
    }
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }

  const initialTitle = resolveSmartCardTitle({
    explicitTitle,
    filePath: requestedOutputPath ?? requestedSourcePath,
    prompt,
    kind: format,
  });

  // Resolve target card ID & read-only reference path.
  // - `source_path` is strictly a read-only reference and NEVER hijacks an existing card ID.
  // - Style pivots, design-system switches, and full rewrites on an already-completed card branch
  //   a fresh side-by-side card linked to the original, matching the in-card derived-node model.
  let requestedCardId = explicitCardId;
  let sourcePath = requestedSourcePath;
  let derivedUpstreamCardId: string | undefined;
  let branchedFromCardId: string | undefined;
  const canvasSnap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
  if (canvasSnap?.state) {
    const stateRec = canvasSnap.state as LoomCanvasRecord;
    if (!requestedCardId && requestedOutputPath) {
      requestedCardId = findExistingCardIdByPath(
        stateRec,
        requestedOutputPath,
        pre?.existedBefore ? undefined : pre?.cardId,
      );
    }
    if (!requestedCardId && requestedSourcePath) {
      derivedUpstreamCardId = findExistingCardIdByPath(
        stateRec,
        requestedSourcePath,
        pre?.existedBefore ? undefined : pre?.cardId,
      );
    }
    if (requestedCardId) {
      const existingLayout = findExistingCardLayout(stateRec, requestedCardId);
      const existingPath = existingLayout.path;
      const existingDs = resolveUpstreamDesignSystemFromCanvasState(stateRec, [requestedCardId]);
      if (
        shouldBranchDerivedArtifactCard({
          format,
          existingPath,
          requestedOutputPath,
          requestedDesignSystemId,
          existingDesignSystemId: existingDs?.designSystemId,
          editMode,
          targetSelector,
          prompt,
        })
      ) {
        branchedFromCardId = requestedCardId;
        derivedUpstreamCardId = requestedCardId;
        if (!sourcePath && existingPath) {
          sourcePath = existingPath;
        }
        requestedCardId = pre && !pre.existedBefore ? pre.cardId : undefined;
      } else if (!sourcePath && existingPath) {
        sourcePath = existingPath;
      }
    }
  }
  if (!requestedCardId && pre && !pre.existedBefore) {
    requestedCardId = pre.cardId;
  }

  const defaultDir =
    format === "presentation"
      ? "outputs/presentations"
      : format === "document"
        ? "outputs/docs"
        : "outputs/pages";
  const defaultExt = format === "document" ? "md" : "html";
  const outputPath =
    requestedOutputPath ??
    (requestedCardId && !branchedFromCardId ? sourcePath : undefined) ??
    (pre && !pre.existedBefore ? pre.filePath : undefined) ??
    `${defaultDir}/${slugifyFilePart(initialTitle, format)}-${randomUUID().slice(0, 6)}.${defaultExt}`;

  const placementX =
    typeof call.args._placementX === "number" && Number.isFinite(call.args._placementX)
      ? call.args._placementX
      : undefined;
  const placementY =
    typeof call.args._placementY === "number" && Number.isFinite(call.args._placementY)
      ? call.args._placementY
      : undefined;
  const explicitUpstreamCardId =
    typeof call.args._upstreamCardId === "string" && call.args._upstreamCardId.trim()
      ? call.args._upstreamCardId.trim()
      : undefined;
  const upstreamCardId = explicitUpstreamCardId ?? derivedUpstreamCardId;

  // Step 1: Immediately spawn or reuse the pure light-wave generating card (<20ms + SSE delta).
  let activeCardId = requestedCardId;
  const headlessCardId = `headless-${randomUUID().slice(0, 8)}`;
  const upsertArtifactCard: typeof upsertNodeOnCanvas = placeOnCanvas
    ? upsertNodeOnCanvas
    : async (_store, _key, opts) => ({
        nodeId: opts.cardId || activeCardId || headlessCardId,
        projectId,
        revision: 0,
        existedBefore: false,
      });
  const notifyArtifactCanvas: typeof notifyLoomCanvasUpdated = placeOnCanvas
    ? notifyLoomCanvasUpdated
    : async () => undefined;
  const reserveDeckCorridor =
    format === "presentation"
      ? routeL1PresentationEntry({
          prompt,
          title: initialTitle,
          hasExistingHtml: Boolean(sourcePath),
          editMode,
        }).shouldEmitProcessMilestones
      : undefined;
  try {
    const spawned = await upsertArtifactCard(canvasStore, scoped.key, {
      projectId,
      cardId: activeCardId,
      title: initialTitle,
      kind: format,
      ...(prompt?.trim() ? { prompt: prompt.trim().slice(0, 2000) } : {}),
      filePath: activeCardId && !branchedFromCardId ? sourcePath : undefined,
      ...(typeof placementX === "number" ? { x: placementX } : {}),
      ...(typeof placementY === "number" ? { y: placementY } : {}),
      ...(upstreamCardId ? { upstreamNodeId: upstreamCardId } : {}),
      ...(reserveDeckCorridor !== undefined
        ? { reserveUpstreamCorridor: reserveDeckCorridor }
        : {}),
      status: "generating",
      statusText: "正在设计生成…",
      phase: (pre && !pre.existedBefore) || activeCardId ? "updated" : "creating",
    });
    activeCardId = spawned.nodeId;
    await notifyArtifactCanvas(ctx, {
      projectId: spawned.projectId,
      revision: spawned.revision,
      nodeIds: [spawned.nodeId],
      phase: (pre && !pre.existedBefore) || requestedCardId ? "updated" : "creating",
      kind: format,
      title: initialTitle,
      ...(spawned.delta ? { delta: spawned.delta } : {}),
    });
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, spawned.nodeId);
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }

  // Snapshot immutable references so background execution remains completely isolated after turn exit.
  const runtime = ctx.deps.runtime;
  const runModel = ctx.runModel;
  const botId = ctx.bot.id;
  const spaceId = ctx.run.spaceId;
  const userId = ctx.context?.userId ?? ctx.run.userId ?? "system";
  const traceId = ctx.context?.traceId;
  const shutdownSignal = ctx.deps.shutdownSignal;
  const turnSignal = ctx.context?.signal;
  const dataDir = ctx.deps.dataDir;
  const workspacePath = resolveLoomWorkspacePathForRun(
    dataDir,
    spaceId,
    botId,
    ctx.thread?.groupId ?? null,
  );
  const projectConstitution = loadProjectConstitution(workspacePath, projectId);
  const turnReferenceImages = ctx.state?.turnReferenceImages;
  const modelSeesImages = Boolean(ctx.computer?.modelSeesImages);
  const rawCallArgs = { ...call.args };
  const cardIdForJob = activeCardId!;
  // Strictly explicit or graph-inherited (Hop 1 direct DS edge, or Hop 2 `DS -> Parent -> Card`):
  // never silently lock unrelated standalone cards — or style-pivot branches — to an old Design System.
  const inheritedUpstreamDs =
    !requestedDesignSystemId && !branchedFromCardId && format !== "document" && canvasSnap?.state
      ? resolveUpstreamDesignSystemFromCanvasState(canvasSnap.state, [activeCardId, upstreamCardId])
      : null;
  const effectiveRequestedDsId = requestedDesignSystemId ?? inheritedUpstreamDs?.designSystemId;
  const hasExplicitInspirationIds =
    Array.isArray(rawCallArgs.inspiration_ids) &&
    rawCallArgs.inspiration_ids.some((v) => typeof v === "string" && v.trim().length > 0);
  const hasExplicitRefImagesArg =
    Array.isArray(rawCallArgs.reference_images) &&
    rawCallArgs.reference_images.some((v) => typeof v === "string" && v.trim().length > 0);
  const hasTurnRefImages = Boolean(turnReferenceImages && turnReferenceImages.length > 0);
  const referenceStrategy = parseReferenceStrategy(rawCallArgs.reference_strategy, "auto");
  const initialL1Preview =
    format === "webpage"
      ? previewFastL1WebsiteDesignSystemMatch({
          prompt,
          title: initialTitle,
          dsStore: services.getDesignSystemStore(scoped.spaceKey),
          hasExistingHtml: Boolean(sourcePath),
          editMode,
          hasExplicitDesignSystem: Boolean(effectiveRequestedDsId),
          hasInheritedCanvasDesignSystem: Boolean(inheritedUpstreamDs?.designSystemId),
          hasExplicitInspirationIds,
          hasUserReferenceImages: hasExplicitRefImagesArg || hasTurnRefImages,
          referenceStrategy,
        })
      : undefined;
  const initialAutoMatchedDs = initialL1Preview?.matched
    ? {
        id: initialL1Preview.matched.id,
        name: initialL1Preview.matched.name,
      }
    : undefined;

  const cardJobKey = `${scoped.key}:${projectId}:${cardIdForJob}`;

  const executeGeneration = async (): Promise<CompletedArtifactPayload> => {
    // If an earlier in-place edit or trailing auto-polish is still running on this exact same card,
    // cancel it cleanly via standard AbortSignal so it never overwrites the new pass.
    const previousController = activeCardAbortControllers.get(cardJobKey);
    if (previousController) {
      previousController.abort(new Error("Superseded by newer generation on this card"));
    }
    const cardController = new AbortController();
    activeCardAbortControllers.set(cardJobKey, cardController);

    const externalSignals: AbortSignal[] = [cardController.signal];
    if (shutdownSignal) externalSignals.push(shutdownSignal);
    // CRITICAL: Only bind to the chat turn's signal when synchronously waiting;
    // background parallel jobs MUST survive after the chat AI finishes writing its reply!
    if (shouldWait && turnSignal) externalSignals.push(turnSignal);
    const watchdog = createIdleWatchdog(ARTIFACT_IDLE_TIMEOUT_MS, externalSignals);
    const linkedSignal = watchdog.signal;
    const releaseActiveCard = canvasStore.trackActiveAiGeneration(
      scoped.key,
      projectId,
      cardIdForJob,
    );
    let lastHeartbeatAt = Date.now();
    const touchProgress = (forceHeartbeat = false): void => {
      watchdog.touch();
      const now = Date.now();
      if (forceHeartbeat || now - lastHeartbeatAt >= 30_000) {
        lastHeartbeatAt = now;
        void bestEffort(
          "loom-artifact-heartbeat",
          canvasStore.touchAiGenerationHeartbeat(scoped.key, projectId, cardIdForJob),
        );
      }
    };

    try {
      // Step 2: Resolve Project Constitution, full Design Packet (assets + refs + brief) & DESIGN.md.
      const personalAssetStore = services.getPersonalAssetStore(scoped.spaceKey);
      const designPacket = await resolveDesignPacketForArtifact({
        callArgs: rawCallArgs,
        scopedKey: scoped.key,
        agentId: scoped.agentId,
        dataDir,
        canvasStore,
        personalAssetStore,
        inspirationService: services.getInspirationService(),
        projectConstitution,
        turnReferenceImages,
        queryText: `${initialTitle} ${prompt}`,
        referenceStrategy,
        modality: format === "presentation" ? "presentation" : "webpage",
      });
      const effectiveDesignSystemId = designPacket.designSystemId ?? effectiveRequestedDsId;
      const projectConstitutionBlock = formatProjectConstitutionPromptBlock(projectConstitution);

      let designSystem: ResolvedL1DesignSystemPayload | undefined;
      let designSystemAsset: DesignSystemAsset | undefined;
      let canvasDesignSystemSnapshot: LoomCanvasRecord | undefined;
      let autoMatchedDesignSystem: { readonly id: string; readonly name: string } | undefined;
      const dsStore =
        format !== "document" ? services.getDesignSystemStore(scoped.spaceKey) : undefined;
      if (format !== "document" && effectiveDesignSystemId) {
        // Canvas-first: reuse live canvas design-system cards (including PPT/webpage-generated
        // `proc-design-spec-*` cards and user-edited canvas specs) before checking the global library.
        try {
          const liveCanvasSnap = canvasSnap?.state
            ? canvasSnap
            : await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
          const fromCanvas = await resolveDesignSystemFromCanvasState({
            canvasStore,
            agentKey: scoped.key,
            canvasState: (liveCanvasSnap?.state as Record<string, unknown> | undefined) ?? null,
            designSystemId: effectiveDesignSystemId,
          });
          if (fromCanvas) {
            designSystemAsset = fromCanvas.asset;
            designSystem = { name: fromCanvas.asset.name, markdown: fromCanvas.asset.markdown };
            canvasDesignSystemSnapshot = fromCanvas.existingSnapshot;
          }
        } catch {
          // Non-blocking: fall back to global Design System Store below.
        }
        if (!designSystemAsset && dsStore) {
          try {
            const asset = await dsStore.getWithMirror(effectiveDesignSystemId);
            if (asset?.markdown?.trim()) {
              designSystemAsset = asset;
              designSystem = { name: asset.name, markdown: asset.markdown };
            }
          } catch {
            // Non-blocking: continue without design system if missing.
          }
        }
      }

      let existingContent: string | undefined;
      const existingReadPath =
        sourcePath ??
        (requestedOutputPath && editMode !== "rewrite" ? requestedOutputPath : undefined);
      if (existingReadPath) {
        try {
          const read = await canvasStore.readTextFile(scoped.key, existingReadPath);
          if (read.content.trim()) {
            existingContent = read.content;
            if (!sourcePath) sourcePath = existingReadPath;
          }
        } catch {
          // Non-blocking: generate fresh if source file does not exist yet.
        }
      }

      // Preserve a pre-edit baseline snapshot (v1) on the first revision of an existing card
      // so users can always roll back to the original version.
      if (existingContent && sourcePath) {
        try {
          const existingManifest = await listArtifactVersions(
            canvasStore,
            scoped.key,
            cardIdForJob,
          );
          if (existingManifest.versions.length === 0) {
            const baseline = await recordArtifactVersion(canvasStore, scoped.key, {
              cardId: cardIdForJob,
              targetPath: sourcePath,
              content: existingContent,
              source: "initial",
              label: "修改前快照",
            });
            await upsertArtifactCard(canvasStore, scoped.key, {
              projectId,
              cardId: cardIdForJob,
              title: initialTitle,
              kind: format,
              filePath: sourcePath,
              status: "generating",
              statusText: "正在准备局部精修…",
              versionEntry: toCanvasVersionSnapshot(baseline) as unknown as LoomCanvasRecord,
              activeVersionId: baseline.id,
              phase: "updated",
            }).catch(() => undefined);
          }
        } catch {
          // Non-blocking: version snapshotting never blocks artifact editing.
        }
      }

      // Step 2b: Probe real-time media capabilities & resolve DESIGN.md BEFORE launching
      // parallel brand-coherent image/video generation so auto-planned and explicit images inherit
      // the exact palette, lighting mood, and staged personal brand/product reference photos.
      let mediaCapabilities: LoomMediaCapabilities = {
        hasImage: imageSpecs.length > 0,
        hasVideo: videoSpecs.length > 0,
      };
      if (format !== "document") {
        const probed = await detectLoomMediaCapabilities(
          services.mediaService,
          services.mediaReady,
        );
        mediaCapabilities = {
          ...probed,
          hasImage: probed.hasImage || imageSpecs.length > 0,
          hasCutout: probed.hasCutout,
          hasVideo: probed.hasVideo || videoSpecs.length > 0,
        };
      }
      const effectiveMediaTier =
        format === "document"
          ? undefined
          : resolveEffectiveMediaTier(mediaCapabilities, preferredTier);

      // Inspect live upstream process nodes & user-edit locks BEFORE auto-matching a Design System
      // so user-edited `design-spec` / `moodboard` cards are honored instead of clobbered.
      const upstreamProcessState =
        format === "presentation" || format === "webpage"
          ? await inspectTargetUpstreamProcessState({
              canvasStore,
              agentKey: scoped.key,
              projectId,
              targetCardId: cardIdForJob,
            }).catch(() => undefined)
          : undefined;
      if (
        format === "webpage" &&
        !designSystem &&
        upstreamProcessState?.designSpec?.lockedByUser &&
        upstreamProcessState.designSpec.markdown.trim()
      ) {
        designSystem = {
          name: upstreamProcessState.designSpec.title,
          markdown: upstreamProcessState.designSpec.markdown,
        };
      }

      const l1WebpageEntry =
        format === "webpage"
          ? await resolveL1WebpageEntry({
              prompt,
              title: initialTitle,
              dataDir,
              spaceId: scoped.spaceKey,
              dsStore,
              existingHtml: existingContent,
              editMode,
              explicitDesignSystem: designSystem,
              explicitDesignSystemAsset: designSystemAsset,
              hasInheritedCanvasDesignSystem: Boolean(inheritedUpstreamDs?.designSystemId),
              hasUserLockedUpstreamDesignSpec: Boolean(
                upstreamProcessState?.designSpec?.lockedByUser,
              ),
              hasExplicitInspirationIds,
              hasUserReferenceImages: designPacket.referenceImages.length > 0,
              referenceStrategy,
              preferredAutoMatchedId: initialAutoMatchedDs?.id,
              hasUserModifiedUpstreamProcess: Boolean(upstreamProcessState?.hasAnyUserModification),
              hasActiveUpstreamProcessNodes: Boolean(upstreamProcessState?.hasAnyProcessNodes),
            })
          : undefined;
      const preResolvedRef = l1WebpageEntry?.preResolvedRef;
      if (l1WebpageEntry) {
        if (l1WebpageEntry.designSystem) designSystem = l1WebpageEntry.designSystem;
        if (l1WebpageEntry.designSystemAsset) designSystemAsset = l1WebpageEntry.designSystemAsset;
        if (l1WebpageEntry.autoMatchedDesignSystem) {
          autoMatchedDesignSystem = l1WebpageEntry.autoMatchedDesignSystem;
        }
      }

      // Any Design System actually used to style this card MUST be materialized on the canvas first
      // (reusing an existing card of the same system) and wired with an explicit edge to this card.
      if (placeOnCanvas && designSystemAsset && format !== "document") {
        try {
          const linkedDs = await ensureDesignSystemCardLinkedOnCanvas({
            canvasStore,
            agentKey: scoped.key,
            projectId,
            asset: designSystemAsset,
            targetCardId: cardIdForJob,
            replaceExistingDesignSystemEdges: true,
            ...(canvasDesignSystemSnapshot ? { existingSnapshot: canvasDesignSystemSnapshot } : {}),
          });
          if (linkedDs) {
            await bestEffort(
              "loom-artifact-ds-link-notify",
              notifyLoomCanvasUpdated(ctx, {
                projectId: linkedDs.projectId,
                revision: linkedDs.revision,
                nodeIds: [linkedDs.nodeId, cardIdForJob],
                phase: "creating",
              }),
            );
          }
        } catch (err) {
          getLogger().warn("loom_artifact.ds_link_failed", {
            cardId: cardIdForJob,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      touchProgress();

      const mediaDna = extractDesignSystemMediaDna(
        designSystem?.markdown,
        designPacket.designBriefText,
      );
      const brandImageRefs = collectBrandImageReferencePaths(designPacket.existingAssets);
      const effectiveImageSpecs: readonly ArtifactImageSpec[] = process.env.VITEST
        ? imageSpecs
        : planBrandCoherentImageSpecs({
            format,
            prompt,
            title: initialTitle,
            explicitSpecs: imageSpecs,
            existingAssets: designPacket.existingAssets,
            hasImageProvider: Boolean(mediaCapabilities.hasImage),
            effectiveMediaTier,
            isRevision: Boolean(existingContent) && editMode !== "rewrite",
            preferHtmlDeclaredSlots: format !== "document",
            dna: mediaDna,
          });

      // Step 2c: Kick off bespoke / auto-planned images IN PARALLEL WITH HTML streaming (zero 40s wait
      // before the webpage starts growing!). Each image inherits DESIGN.md palette & product reference
      // photos, streams live into `[data-loom-img-slot]`, and splices cleanly into final HTML.
      const resolvedImages = new Map<string, string>();
      const launchedImageTasks: Array<{
        readonly spec: ArtifactImageSpec;
        readonly taskId: string;
      }> = [];
      const imageJobsPromise =
        effectiveImageSpecs.length > 0 && format !== "document"
          ? (async () => {
              try {
                await services.mediaReady;
                await Promise.allSettled(
                  effectiveImageSpecs.map(async (spec) => {
                    const task = await services.mediaService.generate({
                      agentId: scoped.key,
                      surface: "image",
                      prompt: buildArtDirectedImagePrompt({
                        rawPrompt: spec.prompt,
                        role: spec.role,
                        designSystemText: designSystem?.markdown,
                        styleAnchor: mediaDna.styleAnchor,
                      }),
                      aspect: spec.aspectRatio ?? "16:9",
                      ...(brandImageRefs.length > 0 ? { images: brandImageRefs } : {}),
                      projectId,
                    });
                    launchedImageTasks.push({ spec, taskId: task.taskId });
                    const done = await services.mediaService.waitForTask(task.taskId, 0);
                    if (done.status === "done" && done.file?.name) {
                      const url = encodeWorkspaceFileUrl(scoped.agentId, done.file.name);
                      resolvedImages.set(spec.slot, url);
                      await notifyLoomCanvasUpdated(ctx, {
                        projectId,
                        revision: 0,
                        nodeIds: [cardIdForJob],
                        phase: "streaming",
                        kind: format,
                        title: initialTitle,
                        streamPatch: {
                          cardId: cardIdForJob,
                          imageSlot: { slot: spec.slot, url },
                        },
                      }).catch(() => undefined);
                    }
                  }),
                );
              } catch {
                // Non-blocking: if media provider is unconfigured or fails, keep HTML intact.
              }
            })()
          : Promise.resolve();

      const resolvedVideos = new Map<string, ResolvedArtifactVideoAsset>();
      const launchedVideoTasks: Array<{
        readonly spec: LoomVideoSlotSpec;
        readonly taskId: string;
      }> = [];

      const materializeResolvedVideo = async (
        spec: LoomVideoSlotSpec,
        relFileName: string,
      ): Promise<ResolvedArtifactVideoAsset> => {
        const role = spec.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
        const videoUrl = encodeWorkspaceFileUrl(scoped.agentId, relFileName);
        let posterUrl: string | undefined;
        let frameUrls: string[] = [];
        try {
          const videoAbsPath = await canvasStore.resolveSafeFilePath(scoped.key, relFileName);
          const workspaceRootAbs = deriveWorkspaceRootFromSafePath(videoAbsPath, relFileName);
          if (workspaceRootAbs) {
            const extracted = await extractVideoPosterAndFrames({
              videoAbsPath,
              workspaceRootAbs,
              videoRelPath: relFileName,
              role,
            });
            if (extracted.posterRelPath) {
              posterUrl = encodeWorkspaceFileUrl(scoped.agentId, extracted.posterRelPath);
            }
            frameUrls = extracted.frameRelPaths.map((rel) =>
              encodeWorkspaceFileUrl(scoped.agentId, rel),
            );
          }
        } catch {
          // Non-blocking: raw MP4 URL remains valid even if ffmpeg poster/frame extraction fails.
        }
        return {
          slot: spec.slot,
          url: videoUrl,
          ...(posterUrl ? { posterUrl } : {}),
          ...(frameUrls.length > 0 ? { frameUrls } : {}),
          role,
          prompt: spec.prompt,
        };
      };

      const videoWaitBudgetMs = 0;
      const videoJobsPromise =
        videoSpecs.length > 0 && format !== "document"
          ? (async () => {
              try {
                await services.mediaReady;
                await Promise.allSettled(
                  videoSpecs.map(async (spec) => {
                    const task = await services.mediaService.generate({
                      agentId: scoped.key,
                      surface: "video",
                      prompt: buildArtDirectedVideoPrompt({
                        rawPrompt: spec.prompt,
                        role: spec.role,
                        designSystemText: designSystem?.markdown,
                      }),
                      aspect: spec.aspectRatio ?? "16:9",
                      length: spec.duration ?? 6,
                      projectId,
                    });
                    launchedVideoTasks.push({ spec, taskId: task.taskId });
                    const done = await services.mediaService.waitForTask(
                      task.taskId,
                      videoWaitBudgetMs,
                    );
                    if (done.status === "done" && done.file?.name) {
                      const asset = await materializeResolvedVideo(spec, done.file.name);
                      resolvedVideos.set(spec.slot, asset);
                    }
                  }),
                );
              } catch {
                // Non-blocking: if video provider is unconfigured or fails, keep HTML intact.
              }
            })()
          : Promise.resolve();

      // Step 3: Dedicated zero-tool, zero-history streaming single-shot generation.
      // Watchdog & linkedSignal are initialized at the start of `executeGeneration` so
      // background jobs survive after the chat turn completes and never stall silently.
      const genRunId = `loom-artifact-${randomUUID()}`;
      const webpageTrack = preResolvedRef?.track;
      // Only skip auto web-inspiration hydration when the caller explicitly passed layout inspiration refs
      // (attaching a personal logo/product photo must NOT block layout inspiration grounding!).
      const isFullDepthDesignSystem =
        format === "webpage" && Boolean(l1WebpageEntry?.skipCoverReference);

      const hasExplicitLayoutRefs = designPacket.hydratedInspirationRefs.length > 0;
      const hydratedRefs =
        !isFullDepthDesignSystem &&
        !hasExplicitLayoutRefs &&
        preResolvedRef &&
        preResolvedRef.inspirationRefs.length > 0 &&
        !process.env.VITEST
          ? await hydrateInspirationReferences(preResolvedRef.inspirationRefs, {
              dataDir,
              maxRefs: designSystemAsset ? 1 : 3,
              fetchLiveUrl: false,
            }).catch(() => [])
          : [];
      const referenceTurnImages: AgentInputImage[] = [];
      const appendUniqueTurnImage = (img: AgentInputImage): void => {
        if (img.data.byteLength === 0) return;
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

      // Priority 1: Route B (`depth: "visual"`) attaches DS visual reference; Route A (`depth: "full"`)
      // is pure-text driven and deliberately skips source website screenshots & live-URL crawl.
      let hasDesignSystemCoverImage = false;
      let hasDesignSystemFullPageSlices = false;
      let designSystemReferenceLabels: readonly string[] = [];
      const dsRefImages: AgentInputImage[] = [];
      if (designSystemAsset && dsStore && !isFullDepthDesignSystem) {
        try {
          const dsVisuals = await prepareDesignSystemReferenceImages(dsStore, designSystemAsset, {
            maxImages: 1,
          });
          hasDesignSystemCoverImage = dsVisuals.hasHeroCover;
          hasDesignSystemFullPageSlices = dsVisuals.hasFullPageSlices;
          designSystemReferenceLabels = dsVisuals.sliceLabels;
          for (const img of dsVisuals.images) {
            appendUniqueTurnImage(img);
            dsRefImages.push(img);
          }
          // Automatic live-site fallback: if BOTH cover and fullpage images failed to load for a
          // bound Design System that has a liveUrl, fall back to live URL hydration automatically
          // (normal runs with healthy cover/fullpage slices never pay live-fetch latency).
          if (!process.env.VITEST && dsVisuals.images.length === 0 && designSystemAsset.liveUrl) {
            const liveFallback = await hydrateInspirationReferences(
              [
                {
                  id: designSystemAsset.id,
                  title: designSystemAsset.name,
                  scope: "full-site",
                  category: designSystemAsset.taxonomy?.pageType ?? "官网品牌",
                  styles: [...(designSystemAsset.taxonomy?.style ?? [])],
                  description: designSystemAsset.description,
                  liveUrl: designSystemAsset.liveUrl,
                  ...(designSystemAsset.taxonomy ? { taxonomy: designSystemAsset.taxonomy } : {}),
                },
              ],
              { dataDir, maxRefs: 1, fetchLiveUrl: true },
            ).catch(() => []);
            const fallbackShot = liveFallback[0];
            if (fallbackShot?.screenshotPath && fallbackShot.screenshotMimeType) {
              try {
                const bytes = readFileSync(fallbackShot.screenshotPath);
                if (bytes.byteLength > 0) {
                  const fallbackImg: AgentInputImage = {
                    name: "ds-ref-live-fallback.png",
                    mimeType: fallbackShot.screenshotMimeType,
                    data: new Uint8Array(bytes),
                  };
                  appendUniqueTurnImage(fallbackImg);
                  dsRefImages.push(fallbackImg);
                  hasDesignSystemCoverImage = true;
                  designSystemReferenceLabels = [
                    "`ds-ref-live-fallback.png`：原站实时兜底截图（缓存图不可用时自动回源抓取）",
                  ];
                }
              } catch {
                // Non-blocking fallback
              }
            }
          }
        } catch (err) {
          getLogger().warn("loom_artifact.ds_reference_images_failed", {
            cardId: cardIdForJob,
            designSystemId: designSystemAsset.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Priority 2: All user uploads, explicit reference_images, inspiration_ids & staged personal assets
      // (Never silently inject an unrelated previous card's screenshot as a hidden project anchor.)
      for (const img of designPacket.referenceImages) {
        appendUniqueTurnImage(img);
      }

      // Priority 3 (Channel B · App UI): Attach L2 auto-matched Top-1 curated 8-9pt App reference image.
      const autoAppRef = l1WebpageEntry?.autoMatchedAppRef;
      if (autoAppRef?.localImagePath) {
        try {
          const bytes = readFileSync(autoAppRef.localImagePath);
          if (bytes.byteLength > 0) {
            appendUniqueTurnImage({
              name: path.basename(autoAppRef.localImagePath),
              mimeType: autoAppRef.localImagePath.endsWith(".png")
                ? "image/png"
                : autoAppRef.localImagePath.endsWith(".webp")
                  ? "image/webp"
                  : "image/jpeg",
              data: new Uint8Array(bytes),
            });
          }
        } catch {
          // Non-blocking: proceed with craft brief if local thumb unreadable
        }
      }

      // Priority 4: Auto-hydrated layout inspiration refs (with liveUrl fallback if thumbnail missing)
      if (
        !process.env.VITEST &&
        hydratedRefs.length > 0 &&
        hydratedRefs.every((item) => !item.screenshotPath && Boolean(item.ref.liveUrl))
      ) {
        const liveRefRetry = await hydrateInspirationReferences(
          hydratedRefs.map((h) => h.ref),
          { dataDir, maxRefs: 1, fetchLiveUrl: true },
        ).catch(() => []);
        if (liveRefRetry.length > 0) {
          hydratedRefs.splice(0, hydratedRefs.length, ...liveRefRetry);
        }
      }
      for (const item of hydratedRefs) {
        if (!item.screenshotPath || !item.screenshotMimeType) continue;
        const base = path.basename(item.screenshotPath);
        try {
          const bytes = readFileSync(item.screenshotPath);
          if (bytes.length > 0) {
            appendUniqueTurnImage({
              name: base,
              mimeType: item.screenshotMimeType,
              data: new Uint8Array(bytes),
            });
          }
        } catch {
          // Non-blocking: proceed without image bytes if cache unreadable
        }
      }

      const { referenceCraftBrief, referenceCraftChecklist, referenceFidelityTarget } =
        buildReferenceFidelityContext({
          designSystemAsset,
          explicitInspirationRefs: designPacket.hydratedInspirationRefs,
          hydratedRefs,
          fallbackTitle: initialTitle,
        });
      const referenceCompareImages: AgentInputImage[] =
        dsRefImages.length > 0 ? dsRefImages.slice(0, 2) : referenceTurnImages.slice(0, 2);

      // Refine visual DNA with the reference website's craft notes (real visual medium, tone, palette)
      // and stage the reference website cover screenshot so image generation sees the reference style.
      let refinedMediaDna = extractDesignSystemMediaDna(
        designSystem?.markdown,
        designPacket.designBriefText,
        referenceCraftBrief,
      );
      const primaryStyleRefCandidate =
        dsRefImages[0] ?? (hydratedRefs.length > 0 ? referenceCompareImages[0] : undefined);
      let effectiveMediaImageRefs: readonly string[] = brandImageRefs;

      // Unified independent PPT 4-stage pipeline + Webpage adaptive process-artifact milestones
      // (shared with Canvas Card generation).
      const shouldEmitProcessMilestones = placeOnCanvas && !process.env.VITEST;
      const processSlug = slugifyFilePart(initialTitle, format);
      const emitProcessMilestoneOnChatCanvas = async (
        milestone: ProcessMilestonePayload,
      ): Promise<{ readonly nodeId?: string } | undefined> => {
        if (!shouldEmitProcessMilestones) return undefined;
        const synced = await syncProcessMilestoneOnCanvas({
          canvasStore,
          agentKey: scoped.key,
          projectId,
          targetCardId: cardIdForJob,
          slug: processSlug,
          milestone,
        });
        if (!synced) return undefined;
        await notifyLoomCanvasUpdated(ctx, {
          projectId,
          revision: synced.revision,
          nodeIds: [synced.nodeId, cardIdForJob],
          phase: "creating",
        }).catch(() => undefined);
        return { nodeId: synced.nodeId };
      };

      if (
        format === "webpage" &&
        upstreamProcessState?.moodboard?.lockedByUser &&
        upstreamProcessState.moodboard.images.length > 0
      ) {
        for (const img of upstreamProcessState.moodboard.images) {
          appendUniqueTurnImage(img);
        }
      }

      let deckContext: PresentationPipelineResult | undefined;
      let slideOutline: SlideOutline | undefined;
      if (format === "presentation") {
        deckContext = await preparePresentationDeckContext({
          runtime,
          runModel,
          botId,
          spaceId,
          userId,
          traceId,
          title: initialTitle,
          prompt,
          slides,
          existingContent,
          editMode,
          designBrief: designPacket.designBriefText,
          explicitDesignSystem: designSystem,
          explicitReferenceImages: referenceTurnImages,
          allowVisionInput: modelSeesImages,
          inspirationService: !process.env.VITEST ? services.getInspirationService() : undefined,
          personalAssetStore,
          personalVisualAssets: toPersonalVisualAssetCandidates(designPacket.existingAssets),
          referenceStrategy,
          workspacePath: workspacePath ?? undefined,
          outputPath,
          mediaCapabilities,
          effectiveMediaTier,
          resolvedImages,
          upstreamProcessState,
          forceFullPipeline:
            editMode === "rewrite" || Boolean(upstreamProcessState?.hasAnyUserModification),
          preserveUnchangedUpstream: Boolean(upstreamProcessState?.hasAnyProcessNodes),
          onProcessMilestone: shouldEmitProcessMilestones
            ? emitProcessMilestoneOnChatCanvas
            : undefined,
          mediaHost: {
            mediaService: services.mediaService,
            mediaReady: services.mediaReady,
            scopedKey: scoped.key,
            agentId: scoped.agentId,
            projectId,
            writeFile: (args) => canvasStore.writeFile(args),
            resolveSafeFilePath: (rel) => canvasStore.resolveSafeFilePath(scoped.key, rel),
          },
          onImageSlotReady: async ({ slot, url }) => {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: initialTitle,
              streamPatch: {
                cardId: cardIdForJob,
                imageSlot: { slot, url },
              },
            }).catch(() => undefined);
          },
          onProgress: async (statusText) => {
            watchdog.touch();
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: initialTitle,
              streamPatch: { cardId: cardIdForJob, statusText },
            }).catch(() => undefined);
          },
          signal: linkedSignal,
        });
        watchdog.touch();
        slideOutline = deckContext.slideOutline;
        if (!designSystem && deckContext.deckDesignSystem) {
          designSystem = {
            name: deckContext.deckDesignSystem.name,
            markdown: deckContext.deckDesignSystem.markdown,
          };
        }
        for (const img of deckContext.styleAnchorImages) {
          appendUniqueTurnImage(img);
        }
        for (const img of deckContext.structureRefImages) {
          appendUniqueTurnImage(img);
        }
      }

      const trySurgicalPatch =
        !upstreamProcessState?.hasAnyUserModification &&
        shouldUseSurgicalPatch({
          existingContent,
          editMode,
          prompt,
          targetSelector,
          format,
        });

      let webpageBlueprintBlock: string | undefined;
      const shouldRunPlannerHere =
        format === "webpage" &&
        !trySurgicalPatch &&
        Boolean(l1WebpageEntry?.route.shouldRunProcessPlanner);
      if (shouldRunPlannerHere) {
        const hydratedInspirationImages: Array<{
          readonly image: AgentInputImage;
          readonly label: string;
        }> = [];
        for (const item of hydratedRefs) {
          if (!item.screenshotPath || !item.screenshotMimeType) continue;
          try {
            const bytes = readFileSync(item.screenshotPath);
            if (bytes.length > 0) {
              hydratedInspirationImages.push({
                image: {
                  name: path.basename(item.screenshotPath),
                  mimeType: item.screenshotMimeType,
                  data: new Uint8Array(bytes),
                },
                label: item.ref.title || `灵感参考 ${hydratedInspirationImages.length + 1}`,
              });
            }
          } catch {
            // Non-blocking
          }
        }
        const hasBoundLibraryDs = Boolean(
          designSystemAsset || upstreamProcessState?.hasBoundLibraryDesignSystem,
        );
        let webOrchestrated:
          | Awaited<ReturnType<typeof orchestrateWebpageProcessMilestones>>
          | undefined;
        try {
          webOrchestrated = await orchestrateWebpageProcessMilestones({
            runtime,
            runModel,
            botId,
            spaceId,
            userId,
            traceId,
            title: initialTitle,
            prompt,
            designBrief: designPacket.designBriefText,
            existingHtml: existingContent,
            editMode,
            track: webpageTrack,
            hasBoundLibraryDesignSystem: hasBoundLibraryDs,
            designSystem: designSystem
              ? {
                  ...designSystem,
                  ...(designSystemAsset?.schemaVersion
                    ? { schemaVersion: designSystemAsset.schemaVersion }
                    : {}),
                  ...(designSystemAsset?.depth
                    ? { depth: designSystemAsset.depth }
                    : designSystemAsset?.parsed?.v3?.depth
                      ? { depth: designSystemAsset.parsed.v3.depth }
                      : {}),
                  ...(designSystemAsset?.granularity
                    ? { granularity: designSystemAsset.granularity }
                    : designSystemAsset?.parsed?.v3?.granularity
                      ? { granularity: designSystemAsset.parsed.v3.granularity }
                      : {}),
                }
              : undefined,
            ...(designPacket.referenceImages.length > 0 ? { hasUserReferenceImages: true } : {}),
            designSystemName: designSystem?.name,
            hydratedInspirationImages,
            referenceImages: referenceTurnImages,
            allowVisionInput: modelSeesImages,
            upstreamProcessState,
            preserveUnchangedUpstream: Boolean(upstreamProcessState?.hasAnyProcessNodes),
            shouldEmitProcessMilestones,
            emitMilestone: emitProcessMilestoneOnChatCanvas,
            signal: linkedSignal,
          });
        } catch (err) {
          getLogger().warn("loom_artifact.webpage_process_milestones_failed", {
            cardId: cardIdForJob,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        touchProgress(true);
        webpageBlueprintBlock = webOrchestrated?.promptBlock;
        if (webOrchestrated?.designSystem) {
          designSystem = webOrchestrated.designSystem;
        }
      }

      const effectiveReferenceCompareImages: readonly AgentInputImage[] =
        format === "presentation" && deckContext && deckContext.styleAnchorImages.length > 0
          ? deckContext.styleAnchorImages.slice(0, 2)
          : referenceCompareImages;
      const isAppSurface =
        format === "webpage" &&
        (webpageTrack !== "c-side-showcase" || shouldAttachAppUiCraft(prompt, initialTitle));
      const effectiveStyleRefCandidate = isAppSurface
        ? undefined
        : (primaryStyleRefCandidate ??
          (format === "presentation" ? deckContext?.styleAnchorImages[0] : undefined));

      const allPendingImageSpecs: readonly ArtifactImageSpec[] = [
        ...effectiveImageSpecs,
        ...(deckContext?.earlyImageSpecs ?? []),
      ];

      const effectiveDesignPacketBlock = [
        designPacket.promptBlock,
        deckContext?.promptContextBlock,
        webpageBlueprintBlock,
      ]
        .filter((part): part is string => Boolean(part?.trim()))
        .join("\n\n")
        .trim();
      const habitsPrompt = readConfirmedLoomBotHabitsPrompt(dataDir, ctx.run.spaceId, ctx.bot.id, {
        types:
          format === "presentation"
            ? ["slides"]
            : format === "webpage"
              ? ["webpage", "image"]
              : ["text"],
        includeVisualBoards: format !== "document",
        includeToolbox: false,
      });
      const builtPrompt = buildLoomArtifactPrompt({
        format,
        title: initialTitle,
        prompt,
        slides,
        ...(l1WebpageEntry?.route.appViewport
          ? { appViewport: l1WebpageEntry.route.appViewport }
          : {}),
        ...(l1WebpageEntry?.autoMatchedAppRef
          ? { autoMatchedAppRef: l1WebpageEntry.autoMatchedAppRef }
          : {}),
        ...(habitsPrompt.trim() ? { habitsPrompt: habitsPrompt.trim() } : {}),
        ...(deckContext?.slideOutlineBlock
          ? { slideOutlineBlock: deckContext.slideOutlineBlock, deckMode: deckContext.deckMode }
          : deckContext
            ? { deckMode: deckContext.deckMode }
            : {}),
        dataDir,
        spaceId: scoped.spaceKey,
        ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
        ...(effectiveDesignPacketBlock ? { designPacketBlock: effectiveDesignPacketBlock } : {}),
        designSystem: designSystem
          ? {
              ...designSystem,
              ...(designSystemAsset?.schemaVersion
                ? { schemaVersion: designSystemAsset.schemaVersion }
                : {}),
              ...(designSystemAsset?.depth
                ? { depth: designSystemAsset.depth }
                : designSystemAsset?.parsed?.v3?.depth
                  ? { depth: designSystemAsset.parsed.v3.depth }
                  : {}),
              ...(designSystemAsset?.granularity
                ? { granularity: designSystemAsset.granularity }
                : designSystemAsset?.parsed?.v3?.granularity
                  ? { granularity: designSystemAsset.parsed.v3.granularity }
                  : {}),
            }
          : undefined,
        ...(designPacket.referenceImages.length > 0 ? { hasUserReferenceImages: true } : {}),
        ...(hasDesignSystemCoverImage ? { designSystemHasCoverImage: true } : {}),
        ...(hasDesignSystemFullPageSlices ? { designSystemHasFullPageSlices: true } : {}),
        ...(designSystemReferenceLabels.length > 0 ? { designSystemReferenceLabels } : {}),
        ...(referenceCraftBrief ? { designSystemCraftBrief: referenceCraftBrief } : {}),
        preResolvedRef,
        hydratedRefs,
        existingContent,
        mediaCapabilities,
        preferredTier,
        ...(allPendingImageSpecs.length > 0 ? { pendingImageSlots: allPendingImageSpecs } : {}),
        ...(videoSpecs.length > 0 ? { pendingVideoSlots: videoSpecs } : {}),
      });

      let extractedBody: string | null = null;
      let usedSurgicalPatch = false;
      let surgicalPatchCount = 0;
      let surgicalFailureReason: string | undefined;

      const preservedExistingImageUrls =
        format !== "document" && existingContent
          ? extractPreservedImageUrlsFromHtml(existingContent)
          : [];
      const shouldPreserveExistingImages =
        preservedExistingImageUrls.length > 0 &&
        designPacket.existingAssets.length === 0 &&
        imageSpecs.length === 0;

      if (trySurgicalPatch && existingContent) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId,
          revision: 0,
          nodeIds: [cardIdForJob],
          phase: "streaming",
          kind: format,
          title: initialTitle,
          streamPatch: {
            cardId: cardIdForJob,
            statusText: "正在精准局部修改…",
          },
        }).catch(() => undefined);

        const patchResult = await runSurgicalArtifactPatch({
          runtime,
          runModel,
          botId,
          spaceId,
          userId,
          traceId,
          signal: linkedSignal,
          format,
          cardId: cardIdForJob,
          existingContent,
          prompt,
          editMode,
          targetSelector,
          designBriefText: designPacket.designBriefText,
          projectConstitutionBlock,
          designSystemMarkdown: designSystem?.markdown,
          referenceCraftChecklist,
          workspacePath: workspacePath ?? undefined,
          modelSeesImages,
          referenceImages: referenceTurnImages,
          existingAssets: designPacket.existingAssets,
          preserveExistingImages: shouldPreserveExistingImages,
          onActivity: () => watchdog.touch(),
        });
        extractedBody = patchResult.content;
        usedSurgicalPatch = patchResult.usedSurgicalPatch;
        surgicalPatchCount = patchResult.appliedCount;
        surgicalFailureReason = patchResult.failureReason;

        // Hard safety barrier: when the user requested a targeted edit on an existing webpage/PPT,
        // NEVER silently fall back to full regeneration (which destroys untouched slides/sections).
        if (!extractedBody && format !== "document") {
          throw new SurgicalPatchPreservedError(
            `局部精准修改未能定位到目标代码块（${surgicalFailureReason ?? "未匹配目标片段"}），已保留原稿不做任何改动。请确认具体页码或重新选中元素后重试；若确实需要整份推倒重画，请明确说明「推倒重做」。`,
          );
        }
      }

      let generatedBody: string;
      let notifyV1Persisted: ((savedPath: string) => void) | undefined;
      if (!extractedBody && format !== "document") {
        // Unified streaming HTML/presentation kernel shared with canvas-card generation
        const streamResult = await runStreamingHtmlArtifactGeneration({
          runtime,
          runModel,
          botId,
          spaceId,
          userId,
          traceId,
          format,
          title: initialTitle,
          prompt,
          builtPrompt,
          designSystemMarkdown: designSystem?.markdown,
          designBriefText: designPacket.designBriefText,
          referenceCraftBrief,
          webpageTrack,
          referenceTurnImages,
          allowVisionInput: modelSeesImages,
          styleReferenceCandidate: effectiveStyleRefCandidate,
          brandImageRefs,
          personalVisualAssets: toPersonalVisualAssetCandidates(designPacket.existingAssets),
          mediaCapabilities,
          effectiveMediaTier,
          mediaHost: {
            mediaService: services.mediaService,
            mediaReady: services.mediaReady,
            scopedKey: scoped.key,
            agentId: scoped.agentId,
            projectId,
            writeFile: (args) => canvasStore.writeFile(args),
            resolveSafeFilePath: (rel) => canvasStore.resolveSafeFilePath(scoped.key, rel),
          },
          resolvedImages,
          pendingImageSpecs: allPendingImageSpecs,
          ...(slideOutline ? { slideOutline } : {}),
          ...(deckContext?.slideOutlineBlock
            ? { slideOutlineBlock: deckContext.slideOutlineBlock }
            : {}),
          ...(deckContext?.structureBlueprints
            ? { deckStructureBlueprints: deckContext.structureBlueprints }
            : {}),
          ...(deckContext?.structureRefImageBySlide
            ? { deckStructureRefImagesBySlide: deckContext.structureRefImageBySlide }
            : {}),
          ...(deckContext?.structureRefMetaBySlide
            ? { deckStructureRefsBySlide: deckContext.structureRefMetaBySlide }
            : {}),
          ...(deckContext?.imageSlotBySlide
            ? { deckImageSlotBySlide: deckContext.imageSlotBySlide }
            : {}),
          ...(deckContext?.imagePromiseBySlide
            ? { deckImagePromisesBySlide: deckContext.imagePromiseBySlide }
            : {}),
          ...(deckContext?.resolvedImageVisualsBySlide
            ? { deckGeneratedImagesBySlide: deckContext.resolvedImageVisualsBySlide }
            : {}),
          ...(deckContext?.resolvedImageInspectionsBySlide
            ? { deckImageInspectionsBySlide: deckContext.resolvedImageInspectionsBySlide }
            : {}),
          signal: linkedSignal,
          onActivity: () => touchProgress(),
          onStreamPreview: async ({ html: previewHtml, statusText }) => {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: initialTitle,
              streamPatch: {
                cardId: cardIdForJob,
                html: previewHtml,
                statusText,
              },
            }).catch(() => undefined);
          },
          onImageSlotReady: async ({ slot, url }) => {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: initialTitle,
              streamPatch: {
                cardId: cardIdForJob,
                imageSlot: { slot, url },
              },
            }).catch(() => undefined);
          },
        });
        extractedBody = streamResult.rawExtractedHtml;
        refinedMediaDna = streamResult.refinedMediaDna;
        effectiveMediaImageRefs = streamResult.effectiveMediaImageRefs;
        launchedImageTasks.push(...streamResult.launchedImageTasks);

        watchdog.touch();
        await Promise.allSettled([
          imageJobsPromise,
          videoJobsPromise,
          deckContext?.earlyImagePromise ?? Promise.resolve(),
        ]);
        if (deckContext?.earlyLaunchedTasks.length) {
          launchedImageTasks.push(...deckContext.earlyLaunchedTasks);
        }
        watchdog.touch();

        const withExtraImages =
          resolvedImages.size > 0
            ? injectResolvedImageSlotsIntoHtml(
                streamResult.html,
                resolvedImages,
                allPendingImageSpecs,
              )
            : streamResult.html;
        let resolveV1Persisted: (() => void) | undefined;
        let persistedOutputPath = outputPath;
        const v1PersistedPromise = new Promise<void>((resolve) => {
          resolveV1Persisted = resolve;
        });
        let htmlWithVideos =
          resolvedVideos.size > 0
            ? injectResolvedVideoSlotsIntoHtml(withExtraImages, resolvedVideos, videoSpecs)
            : withExtraImages;
        if (
          format === "webpage" &&
          effectiveMediaTier === "full-media" &&
          videoSpecs.length === 0 &&
          !process.env.VITEST
        ) {
          const declaredVideoHydration = await hydrateDeclaredVideoSlotsForL4({
            html: htmlWithVideos,
            mediaService: services.mediaService,
            mediaReady: services.mediaReady,
            mediaCapabilities,
            effectiveMediaTier,
            scopedKey: scoped.key,
            agentId: scoped.agentId,
            projectId,
            designSystemMarkdown: designSystem?.markdown,
            styleAnchor: refinedMediaDna.styleAnchor,
            encodeFileUrl: encodeWorkspaceFileUrl,
            resolveSafeFilePath: (rel) => canvasStore.resolveSafeFilePath(scoped.key, rel),
            initialWaitBudgetMs: 0,
            readyToBackfill: v1PersistedPromise,
            onLateVideoReady: async (lateVideo) => {
              try {
                const current = await canvasStore.readTextFile(scoped.key, persistedOutputPath);
                if (!current.content.trim()) return;
                const updated = injectResolvedVideoSlotsIntoHtml(
                  current.content,
                  new Map([[lateVideo.slot, lateVideo]]),
                  [{ slot: lateVideo.slot, prompt: lateVideo.prompt, role: lateVideo.role }],
                );
                if (updated !== current.content) {
                  await canvasStore.writeFile({
                    agentId: scoped.key,
                    path: persistedOutputPath,
                    text: updated,
                  });
                  await bestEffort(
                    "loom-artifact-late-video-notify",
                    notifyLoomCanvasUpdated(ctx, {
                      projectId,
                      revision: 0,
                      nodeIds: [cardIdForJob],
                      phase: "updated",
                      kind: format,
                      title: initialTitle,
                    }),
                  );
                }
              } catch {
                // Non-blocking background backfill
              }
            },
          });
          htmlWithVideos = declaredVideoHydration.html;
          for (const v of declaredVideoHydration.resolvedVideos) {
            resolvedVideos.set(v.slot, v);
          }
        }
        generatedBody = htmlWithVideos;
        notifyV1Persisted = (savedPath: string) => {
          persistedOutputPath = savedPath;
          resolveV1Persisted?.();
        };
      } else {
        if (!extractedBody) {
          const rawOutput = await runNativeLoomDocumentGeneration({
            runtime,
            runModel,
            ctx,
            botId,
            spaceId,
            userId,
            traceId: traceId ?? genRunId,
            signal: linkedSignal,
            touchWatchdog: () => watchdog.touch(),
            ...(modelSeesImages && referenceTurnImages.length > 0 ? { referenceTurnImages } : {}),
            locale,
            instruction: prompt,
            builtPrompt,
            existingContent: existingContent ?? undefined,
            projectId,
            cardId: cardIdForJob,
            revision: 0,
            title: initialTitle,
          });
          extractedBody = extractGeneratedDocumentMarkdown(rawOutput) ?? (rawOutput.trim() || null);
        }

        if (
          format !== "document" &&
          mediaCapabilities.hasImage &&
          effectiveMediaTier !== "code-only" &&
          !process.env.VITEST
        ) {
          const stagedStyleRefPath = await stageStyleReferenceImageForMedia({
            image: primaryStyleRefCandidate,
            scopedKey: scoped.key,
            writeFile: (args) => canvasStore.writeFile(args),
          });
          effectiveMediaImageRefs = composeMediaReferencePaths(brandImageRefs, stagedStyleRefPath);
        }

        watchdog.touch();
        await Promise.allSettled([imageJobsPromise, videoJobsPromise]);
        watchdog.touch();

        const safeExtractedBody =
          extractedBody ||
          (format === "webpage"
            ? buildEmergencyGoldenSkeletonHtml({
                title: initialTitle,
                prompt,
                track: webpageTrack ?? "c-side-showcase",
              })
            : null);
        if (!safeExtractedBody) {
          throw new Error(
            format === "document"
              ? "未能生成有效的文档内容，请重试或补充需求描述。"
              : "未能生成有效的 HTML 页面代码，请重试或补充需求描述。",
          );
        }
        const finalizedStreamBody =
          format !== "document"
            ? finalizeDeclaredImageSlotsInHtml(safeExtractedBody, resolvedImages, 4)
            : safeExtractedBody;
        const withImagesBody =
          format !== "document" && resolvedImages.size > 0
            ? injectResolvedImageSlotsIntoHtml(
                finalizedStreamBody,
                resolvedImages,
                effectiveImageSpecs,
              )
            : finalizedStreamBody;
        const withMediaBody =
          format !== "document" && resolvedVideos.size > 0
            ? injectResolvedVideoSlotsIntoHtml(withImagesBody, resolvedVideos, videoSpecs)
            : withImagesBody;
        generatedBody =
          format === "webpage"
            ? (
                await postProcessGeneratedWebpageHtml(withMediaBody, {
                  designSystemText: designSystem?.markdown,
                  track: webpageTrack,
                }).catch(() => ({ html: withMediaBody }))
              ).html
            : withMediaBody;
      }

      // Step 4a: Immediately publish interactive draft & record immutable version snapshot
      // so the user can scroll/click/inspect right away while visual QA & polish run non-blockingly.
      if (cardController.signal.aborted) {
        throw cardController.signal.reason instanceof Error
          ? cardController.signal.reason
          : new Error("Superseded by newer generation on this card");
      }
      const finalTitle = resolveSmartCardTitle({
        explicitTitle,
        filePath: outputPath,
        content: generatedBody,
        prompt,
        kind: format,
      });
      let saved = await canvasStore.writeFile({
        agentId: scoped.key,
        path: outputPath,
        text: generatedBody,
      });
      notifyV1Persisted?.(saved.path);
      let activeVersionId: string | undefined;
      let initialVersionEntry: LoomCanvasRecord | undefined;
      try {
        const initialRecord = await recordArtifactVersion(canvasStore, scoped.key, {
          cardId: cardIdForJob,
          targetPath: saved.path,
          content: generatedBody,
          source: usedSurgicalPatch ? "surgical-patch" : existingContent ? "rewrite" : "initial",
          label: usedSurgicalPatch
            ? `局部精修 (${surgicalPatchCount} 处)`
            : existingContent
              ? "重新生成"
              : "初始生成",
        });
        activeVersionId = initialRecord.id;
        initialVersionEntry = toCanvasVersionSnapshot(initialRecord) as unknown as LoomCanvasRecord;
      } catch {
        // Non-blocking: proceed even if version snapshot write fails.
      }
      if (placeOnCanvas && (format === "presentation" || format === "webpage")) {
        await stampTargetLastGeneratedInputsHash({
          canvasStore,
          agentKey: scoped.key,
          projectId,
          targetCardId: cardIdForJob,
        }).catch(() => null);
      }
      let finished = await upsertArtifactCard(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: finalTitle,
        kind: format,
        ...(prompt?.trim() ? { prompt: prompt.trim().slice(0, 2000) } : {}),
        ...(format === "document" ? { content: generatedBody } : {}),
        filePath: saved.path,
        status: "done",
        ...(initialVersionEntry ? { versionEntry: initialVersionEntry } : {}),
        ...(activeVersionId ? { activeVersionId } : {}),
        phase: "updated",
      });
      await notifyArtifactCanvas(ctx, {
        projectId: finished.projectId,
        revision: finished.revision,
        nodeIds: [finished.nodeId],
        phase: "updated",
        kind: format,
        title: finalTitle,
        ...(finished.delta ? { delta: finished.delta } : {}),
      });

      if (placeOnCanvas && format === "document" && !process.env.VITEST) {
        scheduleNativeDocLightQaRepair({
          runtime,
          runModel,
          ctx,
          botId,
          spaceId,
          userId,
          traceId: traceId ?? genRunId,
          canvasStore,
          scopedKey: scoped.key,
          locale,
          instruction: prompt,
          generatedBody,
          outputPath: saved.path,
          projectId: finished.projectId,
          cardId: finished.nodeId,
          title: finalTitle,
        });
      }

      // Step 4b: Non-Blocking Progressive Visual QA & 1-Pass Surgical Polish.
      // The card is already unlocked & interactive; a subtle bottom pill shows live polish progress
      // and seamlessly hot-swaps v2 (keeping v1 in version history for 1-click before/after toggle).
      let visualReview: VisualEvaluationResult | undefined;
      let visualQaCompleted = false;
      let visualAutoPolished = false;
      let visualPassedWithoutRepair = false;
      let remainingBlockingErrors = 0;
      const protectedAssetUrls = [
        ...new Set([
          ...designPacket.existingAssets.map((a) => a.url),
          ...preservedExistingImageUrls,
          ...resolvedImages.values(),
          ...Array.from(resolvedVideos.values()).flatMap((v) => [
            v.url,
            ...(v.posterUrl ? [v.posterUrl] : []),
          ]),
        ]),
      ];
      if (
        isPostGenQaEnabled("artifactVisual") &&
        (format === "webpage" || format === "presentation") &&
        extractedBody &&
        !usedSurgicalPatch &&
        !linkedSignal.aborted &&
        !process.env.VITEST
      ) {
        try {
          const loopResult = await auditAndPolishRenderedArtifact({
            runtime,
            runModel,
            botId,
            spaceId,
            userId,
            traceId,
            signal: linkedSignal,
            format,
            html: generatedBody,
            title: finalTitle,
            userPrompt: prompt,
            ...(slideOutline ? { slideOutline } : {}),
            ...(deckContext?.deckMode
              ? { deckMode: slideOutline?.mode ?? deckContext.deckMode }
              : {}),
            cardId: cardIdForJob,
            projectId,
            workspacePath: workspacePath ?? undefined,
            designBrief: designPacket.designBriefText,
            designSystemName: designSystem?.name,
            designSystemMarkdown: designSystem?.markdown,
            ...(designSystem?.depth ? { designSystemDepth: designSystem.depth } : {}),
            ...(l1WebpageEntry?.route.isAppUi
              ? {
                  qaProfile: {
                    route: existingContent?.trim()
                      ? ("app-edit-patch" as const)
                      : ("app-ui" as const),
                    preserveNativeMotion: false,
                    verifyReferenceFidelity: true,
                    sectionOnly: false,
                    isAppUi: true,
                    appViewport: l1WebpageEntry.route.appViewport,
                  },
                }
              : {}),
            webpageTrack,
            ...(referenceFidelityTarget ? { referenceFidelityTarget } : {}),
            ...(referenceCraftChecklist ? { referenceCraftChecklist } : {}),
            ...(effectiveReferenceCompareImages.length > 0
              ? { referenceImages: effectiveReferenceCompareImages }
              : {}),
            embeddedAssetUrls: protectedAssetUrls,
            ...(mediaCapabilities.hasImage && effectiveMediaTier !== "code-only"
              ? {
                  imageStyleAnchor: refinedMediaDna.styleAnchor,
                  generateImage: async (req) => {
                    try {
                      await services.mediaReady;
                      const task = await services.mediaService.generate({
                        agentId: scoped.key,
                        surface: "image",
                        prompt: req.prompt,
                        aspect: req.aspectRatio,
                        ...(effectiveMediaImageRefs.length > 0
                          ? { images: effectiveMediaImageRefs }
                          : {}),
                        projectId,
                      });
                      const done = await services.mediaService.waitForTask(task.taskId, 0);
                      if (done.status === "done" && done.file?.name) {
                        return { url: encodeWorkspaceFileUrl(scoped.agentId, done.file.name) };
                      }
                    } catch {
                      // Non-blocking: leave original markup intact if repair image gen fails.
                    }
                    return null;
                  },
                }
              : {}),
            onPhase: async (phase) => {
              if (cardController.signal.aborted) return;
              watchdog.touch();
              await notifyLoomCanvasUpdated(ctx, {
                projectId,
                revision: 0,
                nodeIds: [cardIdForJob],
                phase: "streaming",
                kind: format,
                title: finalTitle,
                streamPatch: {
                  cardId: cardIdForJob,
                  statusText: phase === "polishing" ? "正在自动精修细节…" : "正在视觉体检…",
                  polishPhase: "working",
                },
              }).catch(() => undefined);
            },
          });

          if (cardController.signal.aborted) {
            return {
              ok: true,
              nodeId: finished.nodeId,
              projectId: finished.projectId,
              filePath: saved.path,
              title: finalTitle,
              format,
              bytes: saved.size,
              elapsedMs: Date.now() - startedAt,
            };
          }
          visualReview = loopResult.visualReview;
          visualQaCompleted = true;
          visualAutoPolished = loopResult.repaired;
          visualPassedWithoutRepair = loopResult.passedWithoutRepair;
          remainingBlockingErrors = loopResult.blockingErrors.length;
          if (loopResult.repaired) {
            generatedBody = loopResult.html;
            saved = await canvasStore.writeFile({
              agentId: scoped.key,
              path: outputPath,
              text: generatedBody,
            });
            let polishedVersionEntry: LoomCanvasRecord | undefined;
            let polishedVersionNum: number | undefined;
            try {
              const fixCount = Math.max(1, loopResult.defectCount);
              const polishedRecord = await recordArtifactVersion(canvasStore, scoped.key, {
                cardId: cardIdForJob,
                targetPath: saved.path,
                content: generatedBody,
                source: "auto-polish",
                label: "视觉自动精修",
                summary: `自动优化 ${fixCount} 处视觉细节`,
                ...(visualReview && !visualReview.skipped
                  ? { visualScore: visualReview.score }
                  : {}),
                fixedCount: fixCount,
              });
              activeVersionId = polishedRecord.id;
              polishedVersionNum = polishedRecord.version;
              polishedVersionEntry = toCanvasVersionSnapshot(
                polishedRecord,
              ) as unknown as LoomCanvasRecord;
            } catch {
              // Non-blocking snapshot recording.
            }
            finished = await upsertArtifactCard(canvasStore, scoped.key, {
              projectId,
              cardId: cardIdForJob,
              title: finalTitle,
              kind: format,
              filePath: saved.path,
              status: "done",
              ...(polishedVersionEntry ? { versionEntry: polishedVersionEntry } : {}),
              ...(activeVersionId ? { activeVersionId } : {}),
              phase: "updated",
            });
            await notifyArtifactCanvas(ctx, {
              projectId: finished.projectId,
              revision: finished.revision,
              nodeIds: [finished.nodeId],
              phase: "updated",
              kind: format,
              title: finalTitle,
              ...(finished.delta ? { delta: finished.delta } : {}),
            });
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: {
                cardId: cardIdForJob,
                statusText: polishedVersionNum
                  ? `已自动精修 ${Math.max(1, loopResult.defectCount)} 处细节 · v${polishedVersionNum}`
                  : `已自动精修 ${Math.max(1, loopResult.defectCount)} 处细节`,
                polishPhase: "done",
              },
            }).catch(() => undefined);
          } else if (loopResult.passedWithoutRepair) {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: {
                cardId: cardIdForJob,
                statusText: "视觉自检通过",
                polishPhase: "done",
              },
            }).catch(() => undefined);
          } else {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: { cardId: cardIdForJob, polishPhase: "clear" },
            }).catch(() => undefined);
          }
        } catch {
          // Non-blocking: never break artifact delivery if headless Chromium is unavailable.
          if (!cardController.signal.aborted) {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: { cardId: cardIdForJob, polishPhase: "clear" },
            }).catch(() => undefined);
          }
        }
      }

      // Step 5: If any slow image or video task still hasn't finished past initial wait budget,
      // attach a non-blocking late-backfill watcher that splices each completed asset (and extracted
      // video poster / scroll-scrub frames) straight into the saved HTML file and refreshes the card.
      const remainingImageTasks =
        format !== "document"
          ? launchedImageTasks.filter((entry) => !resolvedImages.has(entry.spec.slot))
          : [];
      const remainingVideoTasks =
        format !== "document"
          ? launchedVideoTasks.filter((entry) => !resolvedVideos.has(entry.spec.slot))
          : [];
      if (remainingImageTasks.length > 0 || remainingVideoTasks.length > 0) {
        let writeChain: Promise<void> = Promise.resolve();
        const savedFilePath = saved.path;
        for (const entry of remainingImageTasks) {
          void services.mediaService
            .waitForTask(entry.taskId, 0)
            .then((lateDone) => {
              if (lateDone.status !== "done" || !lateDone.file?.name) return;
              const lateUrl = encodeWorkspaceFileUrl(scoped.agentId, lateDone.file.name);
              writeChain = writeChain
                .then(async () => {
                  const current = await canvasStore.readTextFile(scoped.key, savedFilePath);
                  if (!current.content) return;
                  const lateMap = new Map([[entry.spec.slot, lateUrl]]);
                  const patched = injectResolvedImageSlotsIntoHtml(
                    finalizeDeclaredImageSlotsInHtml(current.content, lateMap, 4),
                    lateMap,
                    imageSpecs,
                  );
                  if (patched === current.content) return;
                  await canvasStore.writeFile({
                    agentId: scoped.key,
                    path: savedFilePath,
                    text: patched,
                  });
                  await notifyLoomCanvasUpdated(ctx, {
                    projectId: finished.projectId,
                    revision: finished.revision,
                    nodeIds: [finished.nodeId],
                    phase: "updated",
                    kind: format,
                    title: finalTitle,
                  });
                })
                .catch(() => undefined);
            })
            .catch(() => undefined);
        }
        for (const entry of remainingVideoTasks) {
          void services.mediaService
            .waitForTask(entry.taskId, 0)
            .then(async (lateDone) => {
              if (lateDone.status !== "done" || !lateDone.file?.name) return;
              const lateAsset = await materializeResolvedVideo(entry.spec, lateDone.file.name);
              resolvedVideos.set(entry.spec.slot, lateAsset);
              writeChain = writeChain
                .then(async () => {
                  const current = await canvasStore.readTextFile(scoped.key, savedFilePath);
                  if (!current.content) return;
                  const patched = injectResolvedVideoSlotsIntoHtml(
                    current.content,
                    new Map(resolvedVideos),
                    videoSpecs,
                  );
                  if (patched === current.content) return;
                  await canvasStore.writeFile({
                    agentId: scoped.key,
                    path: savedFilePath,
                    text: patched,
                  });
                  await notifyLoomCanvasUpdated(ctx, {
                    projectId: finished.projectId,
                    revision: finished.revision,
                    nodeIds: [finished.nodeId],
                    phase: "updated",
                    kind: format,
                    title: finalTitle,
                  });
                })
                .catch(() => undefined);
            })
            .catch(() => undefined);
        }
      }

      const staticSlopWarnings =
        format === "webpage"
          ? [
              ...auditAiSlopSignals(generatedBody),
              ...auditReferenceFidelity(generatedBody, referenceFidelityTarget),
            ]
          : [];

      const visualEffectivelyPassed =
        visualQaCompleted &&
        remainingBlockingErrors === 0 &&
        (visualPassedWithoutRepair ||
          visualAutoPolished ||
          Boolean(visualReview && !visualReview.skipped && visualReview.passed));
      const nextAction = visualEffectivelyPassed
        ? 'STOP_AND_DELIVER: Built-in rendered DOM audit, visual screenshot review, and auto-polish already completed on this card. Deliver the canvas link directly to the user — do NOT call generate again or run a duplicate loom_webpage(action: "audit").'
        : visualQaCompleted
          ? `SURGICAL_FIX_ONLY: Built-in visual QA completed with ${remainingBlockingErrors} remaining blocking error(s). Apply at most ONE targeted loom_webpage(action: "patch") fix if needed — do NOT call loom_webpage(action: "generate") a second time.`
          : format === "webpage" || format === "presentation"
            ? 'STOP_AND_DELIVER: Card generated and saved to canvas. Deliver the canvas link directly to the user — do NOT call generate again or run loom_webpage(action: "audit") unless the user explicitly asks for an audit.'
            : undefined;

      return {
        ok: true,
        nodeId: finished.nodeId,
        projectId: finished.projectId,
        filePath: saved.path,
        title: finalTitle,
        format,
        ...(autoMatchedDesignSystem ? { matchedDesignSystem: autoMatchedDesignSystem } : {}),
        ...(effectiveMediaTier ? { mediaTier: effectiveMediaTier } : {}),
        ...(designPacket.existingAssets.length > 0
          ? { existingAssetsCount: designPacket.existingAssets.length }
          : {}),
        editModeUsed: usedSurgicalPatch ? "surgical-patch" : "full",
        ...(activeVersionId ? { activeVersionId } : {}),
        ...(visualQaCompleted
          ? {
              visualQaCompleted: true,
              autoPolished: visualAutoPolished,
              remainingBlockingErrors,
            }
          : {}),
        ...(nextAction ? { nextAction } : {}),
        ...(visualReview && !visualReview.skipped
          ? {
              visualReview: {
                score: visualReview.score,
                passed: visualEffectivelyPassed || visualReview.passed,
                ...(visualAutoPolished ? { repaired: true } : {}),
                summary: visualAutoPolished
                  ? `${visualReview.summary}（已完成 1 轮局部视觉修补并通过 DOM 体检）`
                  : visualReview.summary,
              },
            }
          : {}),
        ...(staticSlopWarnings.length > 0
          ? {
              auditWarnings: staticSlopWarnings.map((issue) => ({
                code: issue.code,
                severity: issue.severity,
                message: issue.message,
              })),
            }
          : {}),
        bytes: saved.size,
        elapsedMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (cardController.signal.aborted) {
        // Superseded by a newer in-place edit on the same card: exit quietly without
        // clobbering the newer job's generating state or files.
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof SurgicalPatchPreservedError) {
        // Keep the existing canvas card intact in `done` state (original file untouched).
        await bestEffort(
          "loom-artifact-restore-done",
          upsertArtifactCard(canvasStore, scoped.key, {
            projectId,
            cardId: cardIdForJob,
            title: initialTitle,
            kind: format,
            filePath: sourcePath ?? outputPath,
            status: "done",
            phase: "updated",
          }).then((restoredCard) =>
            notifyArtifactCanvas(ctx, {
              projectId: restoredCard.projectId,
              revision: restoredCard.revision,
              nodeIds: [restoredCard.nodeId],
              phase: "updated",
              kind: format,
              title: initialTitle,
              ...(restoredCard.delta ? { delta: restoredCard.delta } : {}),
            }),
          ),
        );
        throw error;
      }
      getLogger().warn("loom_artifact.generation_failed", {
        cardId: cardIdForJob,
        format,
        projectId,
        aborted: linkedSignal.aborted,
        elapsedMs: Date.now() - startedAt,
        error: message,
      });
      await bestEffort(
        "loom-artifact-mark-failed",
        upsertArtifactCard(canvasStore, scoped.key, {
          projectId,
          cardId: cardIdForJob,
          title: initialTitle,
          kind: format,
          status: "failed",
          error: message,
          phase: "failed",
        }).then((failedCard) =>
          notifyArtifactCanvas(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: format,
            title: initialTitle,
            ...(failedCard.delta ? { delta: failedCard.delta } : {}),
          }),
        ),
      );
      throw error;
    } finally {
      if (activeCardAbortControllers.get(cardJobKey) === cardController) {
        activeCardAbortControllers.delete(cardJobKey);
      }
      releaseActiveCard();
      watchdog.stop();
    }
  };

  if (shouldWait) {
    try {
      const completed = await executeGeneration();
      return call.finish(completed);
    } catch (error) {
      return call.finish({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  // Non-blocking parallel path (default): detach generation into an independent tracked job
  // and immediately hand control back to the main chat AI so it can write copy simultaneously!
  const bgPromise = executeGeneration()
    .then(() => undefined)
    .catch((err) => {
      getLogger().warn("loom_artifact.background_job_rejected", {
        cardId: cardIdForJob,
        format,
        projectId,
        error: err instanceof Error ? err.message : String(err),
      });
    })
    .finally(() => {
      activeBackgroundArtifactJobs.delete(bgPromise);
    });
  activeBackgroundArtifactJobs.add(bgPromise);

  const autoMatchNote = initialAutoMatchedDs
    ? ` 本次已为你自动匹配 v4.0 设计系统《${initialAutoMatchedDs.name}》（${initialAutoMatchedDs.id}）作为视觉基调与封面参考——请在回复中用一句自然的话告知用户参考了《${initialAutoMatchedDs.name}》风格，不满意可直接指定换风重出。`
    : "";

  return call.finish({
    ok: true,
    pending: true,
    status: "generating",
    nodeId: cardIdForJob,
    projectId,
    filePath: outputPath,
    title: initialTitle,
    format,
    ...(initialAutoMatchedDs ? { matchedDesignSystem: initialAutoMatchedDs } : {}),
    elapsedMs: Date.now() - startedAt,
    note: `状态为 pending（后台生成中）：加载中的卡片已经立刻出现在画布上，后台正在独立完成配图与内容生成，完成后会自动翻面填入这张卡片。${autoMatchNote}重要：严禁在回复中声称「已生成完成 / 已做好」，请如实告诉用户「已在画布上创建加载中的卡片，后台正在生成，稍后会自动翻面显示」，然后立刻同步写出配套文案、结构说明和卡片链接，不要等待也不要重复调用。`,
  });
}
