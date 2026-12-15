import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import {
  listArtifactVersions,
  recordArtifactVersion,
  toCanvasVersionSnapshot,
} from "@designpod/studio-engine/artifact-versions";
import { resolveUpstreamDesignSystemFromCanvasState } from "@designpod/studio-engine/canvas-context";
import {
  buildWebReferenceCraftBrief,
  deriveWebAntiPatternRedLines,
} from "@designpod/studio-engine/inspiration/web-grounding-core";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type {
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  ReferenceFidelityTarget,
  ResolvedArtifactVideoAsset,
} from "@designpod/studio-engine/web-design";
import {
  auditAiSlopSignals,
  auditReferenceFidelity,
  auditRenderedPresentationHtml,
  auditRenderedWebpageHtml,
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  buildEmergencyGoldenSkeletonHtml,
  classifyWebpageTrack,
  extractVideoPosterAndFrames,
  hydrateInspirationReferences,
  injectResolvedVideoSlotsIntoHtml,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  retrieveWebDesignReferenceAsync,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import { createIdleWatchdog } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import type {
  ArtifactImageSpec,
  GeneratedArtifactImageRef,
  LoomArtifactFormat,
  ProcessMilestonePayload,
} from "./loom-design/artifact-generation-engine.js";
import {
  buildLoomArtifactPrompt,
  buildStreamingPreviewHtml,
  DOCUMENT_GENERATOR_INSTRUCTIONS,
  detectLoomMediaCapabilities,
  encodeWorkspaceFileUrl,
  ensureDesignSystemCardLinkedOnCanvas,
  extractGeneratedArtifactHtml,
  extractGeneratedDocumentMarkdown,
  injectResolvedImageSlotsIntoHtml,
  inspectTargetUpstreamProcessState,
  orchestrateWebpageProcessMilestones,
  prepareEarlyWebpageHeroImage,
  runStreamingHtmlArtifactGeneration,
  selectAutoDesignSystemForArtifact,
  stampTargetLastGeneratedInputsHash,
  syncProcessMilestoneOnCanvas,
} from "./loom-design/artifact-generation-engine.js";
import { auditAndPolishRenderedArtifact } from "./loom-design/artifact-visual-loop.js";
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
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  parseArtifactEditMode,
  parseSurgicalPatchBlocks,
  SURGICAL_PATCH_INSTRUCTIONS,
  shouldUseSurgicalPatch,
} from "./loom-design/surgical-patch.js";
import type { VisualEvaluationResult } from "./loom-design/visual-evaluator.js";
import {
  loadLocalImageFileBytes,
  prepareDesignSystemReferenceImages,
} from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  claimPrecreatedCanvasCard,
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const ARTIFACT_IDLE_TIMEOUT_MS = 300_000;
const ARTIFACT_VIDEO_INITIAL_WAIT_MS = 15_000;
const MAX_BACKGROUND_ARTIFACT_IMAGES = 3;
const MAX_BACKGROUND_ARTIFACT_VIDEOS = 2;

export {
  buildLoomArtifactPrompt,
  buildStreamingPreviewHtml,
  extractGeneratedArtifactHtml,
  extractGeneratedDocumentMarkdown,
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
      error: "Dedicated artifact generator runtime is unavailable; use loom_write_file instead.",
    });
  }

  const format = normalizeLoomArtifactFormat(call.args.format);
  const shouldWait = call.args.wait === true;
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

  // Resolve existing card ID (explicit card_id > existing card owning source_path/output_path > pre-created card)
  // and existing file path when revising an existing card.
  let requestedCardId = explicitCardId;
  let sourcePath = requestedSourcePath;
  const canvasSnap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
  if (canvasSnap?.state) {
    const stateRec = canvasSnap.state as LoomCanvasRecord;
    if (!requestedCardId && (requestedSourcePath || requestedOutputPath)) {
      requestedCardId = findExistingCardIdByPath(
        stateRec,
        requestedSourcePath ?? requestedOutputPath,
        pre?.existedBefore ? undefined : pre?.cardId,
      );
    }
    if (!sourcePath && requestedCardId) {
      sourcePath = findExistingCardLayout(stateRec, requestedCardId).path;
    }
  }
  if (!requestedCardId) {
    requestedCardId = pre?.cardId;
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
    (requestedCardId ? sourcePath : undefined) ??
    pre?.filePath ??
    `${defaultDir}/${slugifyFilePart(initialTitle, format)}-${randomUUID().slice(0, 6)}.${defaultExt}`;

  const placementX =
    typeof call.args._placementX === "number" && Number.isFinite(call.args._placementX)
      ? call.args._placementX
      : undefined;
  const placementY =
    typeof call.args._placementY === "number" && Number.isFinite(call.args._placementY)
      ? call.args._placementY
      : undefined;
  const upstreamCardId =
    typeof call.args._upstreamCardId === "string" && call.args._upstreamCardId.trim()
      ? call.args._upstreamCardId.trim()
      : undefined;

  // Step 1: Immediately spawn or reuse the pure light-wave generating card (<20ms + SSE delta).
  let activeCardId = requestedCardId;
  try {
    const spawned = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      cardId: activeCardId,
      title: initialTitle,
      kind: format,
      filePath: activeCardId ? sourcePath : undefined,
      ...(typeof placementX === "number" ? { x: placementX } : {}),
      ...(typeof placementY === "number" ? { y: placementY } : {}),
      ...(upstreamCardId ? { upstreamNodeId: upstreamCardId } : {}),
      status: "generating",
      statusText: "正在设计生成…",
      phase: pre || activeCardId ? "updated" : "creating",
    });
    activeCardId = spawned.nodeId;
    await notifyLoomCanvasUpdated(ctx, {
      projectId: spawned.projectId,
      revision: spawned.revision,
      nodeIds: [spawned.nodeId],
      phase: pre || requestedCardId ? "updated" : "creating",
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
  // never silently lock unrelated standalone cards to a project-wide Design System.
  const inheritedUpstreamDs =
    !requestedDesignSystemId && format !== "document" && canvasSnap?.state
      ? resolveUpstreamDesignSystemFromCanvasState(canvasSnap.state, [activeCardId, upstreamCardId])
      : null;
  const effectiveRequestedDsId = requestedDesignSystemId ?? inheritedUpstreamDs?.designSystemId;
  const hasExplicitInspirationIds =
    Array.isArray(rawCallArgs.inspiration_ids) &&
    rawCallArgs.inspiration_ids.some((v) => typeof v === "string" && v.trim().length > 0);
  const referenceStrategy = parseReferenceStrategy(rawCallArgs.reference_strategy, "library_first");
  const initialPreResolvedRef =
    format === "webpage" &&
    !effectiveRequestedDsId &&
    !hasExplicitInspirationIds &&
    referenceStrategy !== "off"
      ? await retrieveWebDesignReferenceAsync({
          prompt,
          title: initialTitle,
          dataDir,
          spaceId: scoped.spaceKey,
          referenceStrategy,
        })
      : undefined;
  const initialAutoMatchedDs = initialPreResolvedRef?.matchedDesignSystem
    ? {
        id: initialPreResolvedRef.matchedDesignSystem.id,
        name: initialPreResolvedRef.matchedDesignSystem.name,
      }
    : undefined;

  const executeGeneration = async (): Promise<CompletedArtifactPayload> => {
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

    let designSystem: { readonly name: string; readonly markdown: string } | undefined;
    let designSystemAsset: DesignSystemAsset | undefined;
    let autoMatchedDesignSystem: { readonly id: string; readonly name: string } | undefined;
    const dsStore =
      format !== "document" ? services.getDesignSystemStore(scoped.spaceKey) : undefined;
    if (dsStore && effectiveDesignSystemId) {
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

    let existingContent: string | undefined;
    if (sourcePath) {
      try {
        const read = await canvasStore.readTextFile(scoped.key, sourcePath);
        if (read.content.trim()) {
          existingContent = read.content;
        }
      } catch {
        // Non-blocking: generate fresh if source file does not exist yet.
      }
    }

    // Preserve a pre-edit baseline snapshot (v1) on the first revision of an existing card
    // so users can always roll back to the original version.
    if (existingContent && sourcePath) {
      try {
        const existingManifest = await listArtifactVersions(canvasStore, scoped.key, cardIdForJob);
        if (existingManifest.versions.length === 0) {
          const baseline = await recordArtifactVersion(canvasStore, scoped.key, {
            cardId: cardIdForJob,
            targetPath: sourcePath,
            content: existingContent,
            source: "initial",
            label: "修改前快照",
          });
          await upsertNodeOnCanvas(canvasStore, scoped.key, {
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
      const probed = await detectLoomMediaCapabilities(services.mediaService, services.mediaReady);
      mediaCapabilities = {
        hasImage: probed.hasImage || imageSpecs.length > 0,
        hasCutout: probed.hasCutout,
        hasVideo: probed.hasVideo || videoSpecs.length > 0,
      };
    }
    const effectiveMediaTier =
      format === "document"
        ? undefined
        : resolveEffectiveMediaTier(mediaCapabilities, preferredTier);

    const preResolvedRef =
      format === "webpage"
        ? !designSystem && initialPreResolvedRef
          ? initialPreResolvedRef
          : await retrieveWebDesignReferenceAsync({
              prompt,
              title: initialTitle,
              dataDir,
              spaceId: scoped.spaceKey,
              explicitDesignSystem: designSystem,
              referenceStrategy,
            })
        : undefined;
    // Respect explicit inspiration choices, `off` strategy, and native PPT 3-anchor grounding:
    if (
      !designSystemAsset &&
      !hasExplicitInspirationIds &&
      referenceStrategy !== "off" &&
      dsStore &&
      format === "webpage"
    ) {
      try {
        const track = preResolvedRef?.track ?? classifyWebpageTrack(`${initialTitle}\n${prompt}`);
        const pickedDs = await selectAutoDesignSystemForArtifact({
          dataDir,
          spaceId: scoped.spaceKey,
          prompt,
          title: initialTitle,
          track,
          format: "webpage",
          preferredMatchedId: preResolvedRef?.matchedDesignSystem?.id,
          referenceStrategy,
          runtime,
          runModel,
          botId,
          userId,
          signal: turnSignal,
        });
        if (pickedDs?.id) {
          const autoAsset = await dsStore.getWithMirror(pickedDs.id);
          if (autoAsset?.markdown?.trim()) {
            designSystemAsset = autoAsset;
            designSystem = { name: autoAsset.name, markdown: autoAsset.markdown };
            autoMatchedDesignSystem = { id: autoAsset.id, name: autoAsset.name };
          }
        }
      } catch {
        // Non-blocking: fallback cleanly to compact preset tokens + L1 refs
      }
    }

    // Any Design System actually used to style this card MUST be materialized on the canvas first
    // (reusing an existing card of the same system) and wired with an explicit edge to this card.
    if (designSystemAsset && format !== "document") {
      const linkedDs = await ensureDesignSystemCardLinkedOnCanvas({
        canvasStore,
        agentKey: scoped.key,
        projectId,
        asset: designSystemAsset,
        targetCardId: cardIdForJob,
        replaceExistingDesignSystemEdges: true,
      });
      if (linkedDs) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: linkedDs.projectId,
          revision: linkedDs.revision,
          nodeIds: [linkedDs.nodeId, cardIdForJob],
          phase: "creating",
        }).catch(() => undefined);
      }
    }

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
    const launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
      [];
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
    const launchedVideoTasks: Array<{ readonly spec: LoomVideoSlotSpec; readonly taskId: string }> =
      [];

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

    const videoWaitBudgetMs = shouldWait ? 0 : ARTIFACT_VIDEO_INITIAL_WAIT_MS;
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
    // Use an activity-based idle watchdog (no fixed total-duration kill switch):
    // as long as the model or media pipeline is actively streaming progress, the
    // generation stays alive; only complete silence for ARTIFACT_IDLE_TIMEOUT_MS
    // (or explicit user/shutdown cancellation) aborts it.
    const genRunId = `loom-artifact-${randomUUID()}`;
    const externalSignals: AbortSignal[] = [];
    if (shutdownSignal) externalSignals.push(shutdownSignal);
    // CRITICAL: Only bind to the chat turn's signal when synchronously waiting;
    // background parallel jobs MUST survive after the chat AI finishes writing its reply!
    if (shouldWait && turnSignal) externalSignals.push(turnSignal);
    const watchdog = createIdleWatchdog(ARTIFACT_IDLE_TIMEOUT_MS, externalSignals);
    const linkedSignal = watchdog.signal;
    const webpageTrack = preResolvedRef?.track;
    // Only skip auto web-inspiration hydration when the caller explicitly passed layout inspiration refs
    // (attaching a personal logo/product photo must NOT block layout inspiration grounding!).
    const hasExplicitLayoutRefs = designPacket.hydratedInspirationRefs.length > 0;
    const hydratedRefs =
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

    // Priority 1: Bound Design System intact full-page screenshot (NEVER crowded out by other assets)
    let hasDesignSystemCoverImage = false;
    let hasDesignSystemFullPageSlices = false;
    let designSystemReferenceLabels: readonly string[] = [];
    const dsRefImages: AgentInputImage[] = [];
    if (designSystemAsset && dsStore) {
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
    }

    // Priority 2: All user uploads, explicit reference_images, inspiration_ids & staged personal assets
    // (Never silently inject an unrelated previous card's screenshot as a hidden project anchor.)
    for (const img of designPacket.referenceImages) {
      appendUniqueTurnImage(img);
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

    const rawPrimaryTax =
      designSystemAsset?.taxonomy ??
      designPacket.hydratedInspirationRefs[0]?.ref.taxonomy ??
      hydratedRefs[0]?.ref.taxonomy;
    const primaryRefTaxonomy =
      rawPrimaryTax && (rawPrimaryTax.kind === "web" || rawPrimaryTax.kind === "design-system")
        ? rawPrimaryTax
        : undefined;
    const primaryRefTitle =
      designSystemAsset?.name ??
      designPacket.hydratedInspirationRefs[0]?.ref.title ??
      hydratedRefs[0]?.ref.title ??
      initialTitle;
    const referenceCraftBrief = primaryRefTaxonomy
      ? buildWebReferenceCraftBrief(
          {
            title: primaryRefTitle,
            scope: primaryRefTaxonomy.surfaceScope === "section-module" ? "module" : "full-site",
            category: primaryRefTaxonomy.pageType ?? "",
            styles: [...primaryRefTaxonomy.style],
            description: primaryRefTaxonomy.visualSummary ?? designSystemAsset?.description ?? "",
            ...(designSystemAsset?.liveUrl ? { liveUrl: designSystemAsset.liveUrl } : {}),
            taxonomy: primaryRefTaxonomy,
          },
          {
            hasBoundDesignSystem: Boolean(designSystemAsset),
          },
        )
      : undefined;
    const referenceRedLines = primaryRefTaxonomy
      ? deriveWebAntiPatternRedLines(primaryRefTaxonomy)
      : [];
    const referenceCraftChecklist =
      [
        referenceCraftBrief,
        referenceRedLines.length > 0 ? `反模式红线：${referenceRedLines.join("；")}` : undefined,
      ]
        .filter(Boolean)
        .join("\n")
        .trim() || undefined;
    const referenceFidelityTarget: ReferenceFidelityTarget | undefined = (() => {
      const tone =
        primaryRefTaxonomy?.tone === "light" || primaryRefTaxonomy?.tone === "dark"
          ? primaryRefTaxonomy.tone
          : undefined;
      const fontStyle = primaryRefTaxonomy?.fontStyle;
      const surfaceCraft = primaryRefTaxonomy?.surfaceCraft;
      const surfaceScope = primaryRefTaxonomy?.surfaceScope;
      if (!tone && !fontStyle && !surfaceCraft && !surfaceScope) return undefined;
      return {
        referenceName: primaryRefTitle,
        ...(tone ? { tone } : {}),
        ...(fontStyle ? { fontStyle } : {}),
        ...(surfaceCraft ? { surfaceCraft } : {}),
        ...(surfaceScope ? { surfaceScope } : {}),
      };
    })();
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
    const upstreamProcessState =
      format === "presentation" || format === "webpage"
        ? await inspectTargetUpstreamProcessState({
            canvasStore,
            agentKey: scoped.key,
            projectId,
            targetCardId: cardIdForJob,
          }).catch(() => undefined)
        : undefined;
    const shouldEmitProcessMilestones = !process.env.VITEST;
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
      !designSystem &&
      upstreamProcessState?.designSpec?.lockedByUser &&
      upstreamProcessState.designSpec.markdown.trim()
    ) {
      designSystem = {
        name: upstreamProcessState.designSpec.title,
        markdown: upstreamProcessState.designSpec.markdown,
      };
    }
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
        designBrief: designPacket.designBriefText,
        explicitDesignSystem: designSystem,
        explicitReferenceImages: referenceTurnImages,
        allowVisionInput: modelSeesImages,
        inspirationService: !process.env.VITEST ? services.getInspirationService() : undefined,
        personalAssetStore,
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

    let webpageBlueprintBlock: string | undefined;
    let earlyWebHeroAuditBlock: string | undefined;
    const earlyWebGeneratedImages: GeneratedArtifactImageRef[] = [];
    if (format === "webpage") {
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
      const webOrchestrated = await orchestrateWebpageProcessMilestones({
        runtime,
        runModel,
        botId,
        spaceId,
        userId,
        traceId,
        title: initialTitle,
        prompt,
        existingHtml: existingContent,
        editMode,
        track: webpageTrack,
        hasBoundLibraryDesignSystem: hasBoundLibraryDs,
        designSystem,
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
      watchdog.touch();
      webpageBlueprintBlock = webOrchestrated.promptBlock;
      if (webOrchestrated.designSystem) {
        designSystem = webOrchestrated.designSystem;
      }
      if (webOrchestrated.heroImageSlot) {
        const earlyHero = await prepareEarlyWebpageHeroImage({
          heroImageSlot: webOrchestrated.heroImageSlot,
          mediaHost: {
            mediaService: services.mediaService,
            mediaReady: services.mediaReady,
            scopedKey: scoped.key,
            agentId: scoped.agentId,
            projectId,
            writeFile: (args) => canvasStore.writeFile(args),
          },
          mediaCapabilities,
          effectiveMediaTier,
          workspacePath: workspacePath ?? undefined,
          designSystemMarkdown: designSystem?.markdown,
          resolvedImages,
          onActivity: () => watchdog.touch(),
          signal: linkedSignal,
        });
        if (earlyHero) {
          earlyWebGeneratedImages.push(earlyHero.generatedImageRef);
          earlyWebHeroAuditBlock = earlyHero.surfaceAuditBlock;
          if (earlyHero.visualImage) {
            referenceTurnImages.unshift(earlyHero.visualImage);
          }
        }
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
      earlyWebHeroAuditBlock,
    ]
      .filter((part): part is string => Boolean(part?.trim()))
      .join("\n\n")
      .trim();
    const builtPrompt = buildLoomArtifactPrompt({
      format,
      title: initialTitle,
      prompt,
      slides,
      ...(deckContext?.slideOutlineBlock
        ? { slideOutlineBlock: deckContext.slideOutlineBlock, deckMode: deckContext.deckMode }
        : deckContext
          ? { deckMode: deckContext.deckMode }
          : {}),
      dataDir,
      spaceId: scoped.spaceKey,
      ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
      ...(effectiveDesignPacketBlock ? { designPacketBlock: effectiveDesignPacketBlock } : {}),
      designSystem,
      ...(hasDesignSystemCoverImage ? { designSystemHasCoverImage: true } : {}),
      ...(hasDesignSystemFullPageSlices ? { designSystemHasFullPageSlices: true } : {}),
      ...(designSystemReferenceLabels.length > 0 ? { designSystemReferenceLabels } : {}),
      ...(referenceCraftBrief ? { designSystemCraftBrief: referenceCraftBrief } : {}),
      preResolvedRef,
      hydratedRefs,
      existingContent,
      mediaCapabilities,
      preferredTier,
      ...(earlyWebGeneratedImages.length > 0 ? { generatedImages: earlyWebGeneratedImages } : {}),
      ...(allPendingImageSpecs.length > 0 ? { pendingImageSlots: allPendingImageSpecs } : {}),
      ...(videoSpecs.length > 0 ? { pendingVideoSlots: videoSpecs } : {}),
    });

    try {
      let extractedBody: string | null = null;
      let usedSurgicalPatch = false;
      let surgicalPatchCount = 0;

      const trySurgicalPatch = shouldUseSurgicalPatch({
        existingContent,
        editMode,
        prompt,
        targetSelector,
        format,
      });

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
            statusText: "正在局部精修…",
          },
        }).catch(() => undefined);

        // Load or quickly capture the current card's rendered screenshot so surgical edits
        // inspect real visual state instead of editing HTML/CSS blind.
        const patchTurnImages: AgentInputImage[] = [];
        let hasCurrentPreviewImage = false;
        if (format !== "document" && modelSeesImages && workspacePath) {
          const previewDir = path.join(workspacePath, ".loom", "previews");
          const currentShotPath = path.join(
            previewDir,
            format === "presentation"
              ? `${cardIdForJob}-slide1.png`
              : `${cardIdForJob}-desktop.png`,
          );
          let currentBytes = loadLocalImageFileBytes(currentShotPath);
          if (!currentBytes && !process.env.VITEST) {
            try {
              mkdirSync(previewDir, { recursive: true });
              if (format === "presentation") {
                await auditRenderedPresentationHtml(existingContent, {
                  coverScreenshotPath: currentShotPath,
                  baseDir: workspacePath,
                });
              } else {
                await auditRenderedWebpageHtml(existingContent, {
                  desktopScreenshotPath: currentShotPath,
                  checkMobile: false,
                  checkTablet: false,
                  baseDir: workspacePath,
                });
              }
              currentBytes = loadLocalImageFileBytes(currentShotPath);
            } catch {
              // Non-blocking: proceed with source + reference images if headless capture fails.
            }
          }
          if (currentBytes) {
            hasCurrentPreviewImage = true;
            patchTurnImages.push({
              name: "current-card-rendered.png",
              mimeType: "image/png",
              data: currentBytes,
            });
          }
        }
        for (const refImg of referenceTurnImages) {
          patchTurnImages.push(refImg);
        }

        const patchPrompt = buildSurgicalPatchPrompt({
          format,
          existingContent,
          prompt,
          targetSelector,
          designBriefText: designPacket.designBriefText,
          projectConstitutionBlock,
          designSystemMarkdown: designSystem?.markdown,
          referenceCraftChecklist,
          hasCurrentPreviewImage,
          hasReferenceImages: referenceTurnImages.length > 0,
          existingAssets: designPacket.existingAssets,
          ...(preservedExistingImageUrls.length > 0
            ? { preservedImageUrls: preservedExistingImageUrls }
            : {}),
        });
        const patchRunId = `loom-artifact-patch-${randomUUID()}`;
        const patchChunks: string[] = [];
        let patchDone: string | undefined;
        for await (const event of runtime.run(
          {
            botId,
            threadId: patchRunId,
            runId: patchRunId,
            model: runModel,
            instructions: SURGICAL_PATCH_INSTRUCTIONS,
            prompt: patchPrompt,
            ...(modelSeesImages && patchTurnImages.length > 0
              ? { currentTurnImages: patchTurnImages }
              : {}),
            history: [],
            tools: [],
            allowSilentEmpty: true,
            usageOperationKind: "answer",
          },
          {
            operationId: patchRunId,
            traceId: traceId ?? patchRunId,
            spaceId,
            userId,
            botId,
            runId: patchRunId,
            signal: linkedSignal,
          },
        )) {
          watchdog.touch();
          if (event.type === "text" && event.text) {
            patchChunks.push(event.text);
          } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
            patchDone = event.text;
          }
        }

        const patchRaw = patchChunks.join("").trim() ? patchChunks.join("") : (patchDone ?? "");
        const parsedBlocks = parseSurgicalPatchBlocks(patchRaw);
        if (parsedBlocks.length > 0) {
          const applied = applySurgicalPatches(existingContent, parsedBlocks, format);
          const droppedPreservedImage =
            shouldPreserveExistingImages &&
            preservedExistingImageUrls.some(
              (url) => existingContent.includes(url) && !applied.content.includes(url),
            );
          if (applied.appliedCount > 0 && !droppedPreservedImage) {
            extractedBody = applied.content;
            usedSurgicalPatch = true;
            surgicalPatchCount = applied.appliedCount;
          }
        }
        if (!extractedBody && patchRaw) {
          const fallbackFull =
            format === "document"
              ? extractGeneratedDocumentMarkdown(patchRaw)
              : extractGeneratedArtifactHtml(patchRaw);
          const droppedPreservedImage =
            Boolean(fallbackFull) &&
            shouldPreserveExistingImages &&
            preservedExistingImageUrls.some(
              (url) => existingContent.includes(url) && !fallbackFull!.includes(url),
            );
          if (fallbackFull && !droppedPreservedImage) {
            extractedBody = fallbackFull;
          }
        }
      }

      let generatedBody: string;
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
          mediaCapabilities,
          effectiveMediaTier,
          mediaHost: {
            mediaService: services.mediaService,
            mediaReady: services.mediaReady,
            scopedKey: scoped.key,
            agentId: scoped.agentId,
            projectId,
            writeFile: (args) => canvasStore.writeFile(args),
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
          ...(deckContext?.resolvedImageVisualsBySlide
            ? { deckGeneratedImagesBySlide: deckContext.resolvedImageVisualsBySlide }
            : {}),
          ...(deckContext?.resolvedImageInspectionsBySlide
            ? { deckImageInspectionsBySlide: deckContext.resolvedImageInspectionsBySlide }
            : {}),
          signal: linkedSignal,
          onActivity: () => watchdog.touch(),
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
        generatedBody =
          resolvedVideos.size > 0
            ? injectResolvedVideoSlotsIntoHtml(withExtraImages, resolvedVideos, videoSpecs)
            : withExtraImages;
      } else {
        if (!extractedBody) {
          const chunks: string[] = [];
          let doneText: string | undefined;
          for await (const event of runtime.run(
            {
              botId,
              threadId: genRunId,
              runId: genRunId,
              model: runModel,
              instructions: DOCUMENT_GENERATOR_INSTRUCTIONS,
              prompt: builtPrompt,
              ...(modelSeesImages && referenceTurnImages.length > 0
                ? { currentTurnImages: referenceTurnImages }
                : {}),
              history: [],
              tools: [],
              allowSilentEmpty: true,
              usageOperationKind: "answer",
            },
            {
              operationId: genRunId,
              traceId: traceId ?? genRunId,
              spaceId,
              userId,
              botId,
              runId: genRunId,
              signal: linkedSignal,
            },
          )) {
            watchdog.touch();
            if (event.type === "text" && event.text) {
              chunks.push(event.text);
            } else if (
              event.type === "done" &&
              typeof event.text === "string" &&
              event.text.trim()
            ) {
              doneText = event.text;
            }
          }
          const rawOutput = chunks.join("").trim() ? chunks.join("") : (doneText ?? "");
          extractedBody = extractGeneratedDocumentMarkdown(rawOutput);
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
      let finished = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: finalTitle,
        kind: format,
        ...(format === "document" ? { content: generatedBody } : {}),
        filePath: saved.path,
        status: "done",
        ...(initialVersionEntry ? { versionEntry: initialVersionEntry } : {}),
        ...(activeVersionId ? { activeVersionId } : {}),
        phase: "updated",
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: finished.projectId,
        revision: finished.revision,
        nodeIds: [finished.nodeId],
        phase: "updated",
        kind: format,
        title: finalTitle,
        ...(finished.delta ? { delta: finished.delta } : {}),
      });
      if (format === "presentation" || format === "webpage") {
        const stamped = await stampTargetLastGeneratedInputsHash({
          canvasStore,
          agentKey: scoped.key,
          projectId: finished.projectId,
          targetCardId: finished.nodeId,
        }).catch(() => null);
        if (stamped) {
          await notifyLoomCanvasUpdated(ctx, {
            projectId: finished.projectId,
            revision: stamped.revision,
            nodeIds: [finished.nodeId],
            phase: "updated",
          }).catch(() => undefined);
        }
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
        ]),
      ];
      if (
        (format === "webpage" || format === "presentation") &&
        extractedBody &&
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
            finished = await upsertNodeOnCanvas(canvasStore, scoped.key, {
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
            await notifyLoomCanvasUpdated(ctx, {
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
        ? "STOP_AND_DELIVER: Built-in rendered DOM audit, visual screenshot review, and auto-polish already completed on this card. Deliver the canvas link directly to the user — do NOT call loom_generate_artifact again or run a duplicate loom_web_design_kit(audit_webpage)."
        : visualQaCompleted
          ? `SURGICAL_FIX_ONLY: Built-in visual QA completed with ${remainingBlockingErrors} remaining blocking error(s). Apply at most ONE targeted loom_edit_canvas(action: "patch_webpage") fix if needed — do NOT call loom_generate_artifact a second time.`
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
                  ? `${visualReview.summary}（已自动完成 1 轮视觉精修并复检通过）`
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
      const message = error instanceof Error ? error.message : String(error);
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: initialTitle,
        kind: format,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: format,
            title: initialTitle,
            ...(failedCard.delta ? { delta: failedCard.delta } : {}),
          }),
        )
        .catch(() => undefined);
      throw error;
    } finally {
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
    .catch(() => undefined)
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

export const loomArtifactToolHandlers: ToolHandlers = {
  loom_generate_artifact: loomGenerateArtifact,
};
