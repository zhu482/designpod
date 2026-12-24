import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  ArtifactImageSpec,
  PersonalVisualAssetCandidate,
  PresentationPipelineResult,
  ProcessMilestonePayload,
  SlideOutline,
} from "@designpod/adapters/loom-artifact-engine";
import {
  buildLoomArtifactPrompt,
  detectLoomMediaCapabilities,
  encodeWorkspaceFileUrl,
  ensureDesignSystemCardLinkedOnCanvas,
  extractGeneratedArtifactHtml,
  hydrateDeclaredVideoSlotsForL4,
  injectResolvedImageSlotsIntoHtml,
  inspectTargetUpstreamProcessState,
  orchestrateWebpageProcessMilestones,
  preparePresentationDeckContext,
  resolveDesignSystemFromCanvasState,
  resolveL1WebpageEntry,
  runStreamingHtmlArtifactGeneration,
  stampTargetLastGeneratedInputsHash,
  stripAppendedCanvasAttachmentBlocks,
  syncProcessMilestoneOnCanvas,
  upsertNodeOnCanvas,
} from "@designpod/adapters/loom-artifact-engine";
import {
  auditAndPolishRenderedArtifact,
  buildReferenceFidelityContext,
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
  runSurgicalArtifactPatch,
  shouldUseSurgicalPatch,
} from "@designpod/adapters/loom-design-loop";
import type { DesignSystemAsset } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type { Actor } from "@designpod/contracts";
import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import {
  recordArtifactVersion,
  toCanvasVersionSnapshot,
} from "@designpod/studio-engine/artifact-versions";
import { readConfirmedLoomBotHabitsPrompt } from "@designpod/studio-engine/bot-habits";
import { resolveUpstreamDesignSystemFromCanvasState } from "@designpod/studio-engine/canvas-context";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { isPostGenQaEnabled } from "@designpod/studio-engine/post-gen-qa-gates";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type {
  DeckReadingMode,
  HydratedInspirationReference,
  LoomMediaCapabilities,
  WebDesignReferenceResolution,
} from "@designpod/studio-engine/web-design";
import {
  auditAiSlopSignals,
  hydrateInspirationReferences,
  injectResolvedVideoSlotsIntoHtml,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import type { Hono } from "hono";
import { isOfficialFigmaSvgHtml, resolveUpstreamFigmaContext } from "./loom-figma-context.js";

const RESTART_ERROR_ZH = "后台服务已重启，请点击重新生成";
const RESTART_ERROR_EN = "Background service restarted; please click to regenerate";

export type LoomCanvasArtifactFormat = "html" | "presentation";
export type LoomCanvasArtifactJobStatus = "running" | "succeeded" | "failed";
export type LoomCanvasArtifactJobPhase =
  | "planning"
  | "awaiting_confirmation"
  | "generating"
  | "saving"
  | "done"
  | "failed";
export type LoomCanvasArtifactPolishPhase = "working" | "done" | "clear";

export interface LoomCanvasArtifactJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly projectId?: string;
  readonly cardId?: string;
  readonly format: LoomCanvasArtifactFormat;
  readonly outputPath: string;
  readonly userPrompt?: string;
  readonly status: LoomCanvasArtifactJobStatus;
  readonly phase: LoomCanvasArtifactJobPhase;
  readonly locale?: LoomLocale;
  readonly detail?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasArtifactJobPublic {
  readonly id: string;
  readonly agentId: string;
  readonly projectId?: string;
  readonly cardId?: string;
  readonly format: LoomCanvasArtifactFormat;
  readonly outputPath: string;
  readonly status: LoomCanvasArtifactJobStatus;
  readonly phase: LoomCanvasArtifactJobPhase;
  readonly locale?: LoomLocale;
  readonly detail?: string;
  readonly error?: string;
  /** Monotonic counter bumped on every live stream HTML, image-slot, or async polish update. */
  readonly streamRevision?: number;
  /** Latest style-complete progressive HTML snapshot for Idiomorph live preview (ephemeral). */
  readonly streamHtml?: string;
  /** Resolved art-directed image slot URLs emitted mid-stream (ephemeral). */
  readonly streamImageSlots?: Readonly<Record<string, string>>;
  /** Non-blocking background visual QA & surgical polish status after v1 delivery. */
  readonly polishPhase?: LoomCanvasArtifactPolishPhase;
  readonly polishDetail?: string;
  readonly polishRevised?: boolean;
  /** Bumped when the backend placed/linked a Design System card onto the canvas so UI refreshes immediately. */
  readonly canvasSyncRevision?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LiveArtifactStreamState {
  revision: number;
  streamHtml?: string;
  streamImageSlots: Record<string, string>;
  polishPhase?: LoomCanvasArtifactPolishPhase;
  polishDetail?: string;
  polishRevised?: boolean;
  canvasSyncRevision?: number;
  stopAfterPlan?: boolean;
  streamingStarted?: boolean;
}

export interface MountLoomCanvasArtifactJobRoutesDeps {
  readonly dataDir: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  /** Shared canvas store so background artifact writes wake Canvas WebSocket peers immediately. */
  readonly canvasStore?: LoomCanvasStore;
  readonly runPersonalAssetPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "low" | "medium" | "high" | undefined;
      maxTokens?: number | undefined;
      timeoutMs?: number | undefined;
    },
  ) => Promise<string>;
  readonly runtime?: AgentRuntime;
  readonly resolveModel?: (scope: {
    userId: string;
    spaceId: string;
    botId?: string;
  }) => Promise<AgentRunModel>;
  readonly mediaService?: Pick<LoomMediaService, "generate" | "waitForTask" | "getConfig">;
  readonly mediaReady?: Promise<unknown>;
  /** Shared inspiration service for PPT slides style anchors & dataviz structure references. */
  readonly inspirationService?: LoomInspirationService;
  /** Test-only hook to exercise stream-driven image slots under Vitest. */
  readonly enableStreamSlotsInTests?: boolean;
  /** Test-only hook to exercise the presentation outline planner under Vitest. */
  readonly enableSlideOutlineInTests?: boolean;
  /** Test-only hook to exercise full 4-stage PPT pipeline LLM steps under Vitest. */
  readonly enablePresentationPipelineInTests?: boolean;
  /** Test-only hook to exercise dynamic process-artifact milestone emission under Vitest. */
  readonly enableProcessMilestonesInTests?: boolean;
  /** Test-only hook to exercise non-blocking background visual polish under Vitest. */
  readonly runAsyncPolishOverride?: (input: {
    html: string;
    onPhase: (phase: "auditing" | "polishing") => void;
  }) => Promise<{ repaired: boolean; html: string; defectCount: number }>;
}

const MAX_STORED_JOBS = 120;
const JOB_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const LIVE_STREAM_CLEANUP_DELAY_MS = 120_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

export function normalizeHtmlOutputPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || normalized.startsWith("/") || /[\0\r\n]/.test(normalized)) {
    return null;
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  if (!/\.html?$/i.test(normalized)) {
    return null;
  }
  return normalized;
}

/**
 * Single source of truth for HTML extraction shared with chat-triggered `loom_generate_artifact`.
 */
export const extractGeneratedHtml = extractGeneratedArtifactHtml;

/**
 * Thin adapter delegating directly to the single shared `buildLoomArtifactPrompt` kernel so
 * canvas-card generation and chat-triggered generation share identical craft, SVG, design-system,
 * and streaming image-slot instructions with zero drift.
 */
export function buildBackgroundArtifactPrompt(input: {
  prompt: string;
  format: LoomCanvasArtifactFormat;
  outputPath: string;
  title?: string;
  dataDir?: string;
  spaceId?: string;
  existingHtml?: string;
  designSystem?: {
    readonly name: string;
    readonly markdown: string;
    readonly tokensCss?: string;
    readonly hasCoverReference?: boolean;
    readonly schemaVersion?: string;
    readonly depth?: "full" | "visual";
    readonly granularity?: "site" | "section";
  };
  preResolvedRef?: WebDesignReferenceResolution;
  hydratedRefs?: readonly HydratedInspirationReference[];
  appViewport?: Parameters<typeof buildLoomArtifactPrompt>[0]["appViewport"];
  autoMatchedAppRef?: Parameters<typeof buildLoomArtifactPrompt>[0]["autoMatchedAppRef"];
  projectConstitutionBlock?: string;
  designPacketBlock?: string;
  habitsPrompt?: string;
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
  generatedImages?: Parameters<typeof buildLoomArtifactPrompt>[0]["generatedImages"];
  pendingImageSlots?: readonly ArtifactImageSpec[];
  slideOutlineBlock?: string;
  deckMode?: DeckReadingMode;
}): string {
  return buildLoomArtifactPrompt({
    format: input.format === "presentation" ? "presentation" : "webpage",
    title: input.title || (input.format === "presentation" ? "演示文稿" : "网页"),
    prompt: input.prompt,
    dataDir: input.dataDir,
    ...(input.spaceId ? { spaceId: input.spaceId } : {}),
    ...(input.projectConstitutionBlock
      ? { projectConstitutionBlock: input.projectConstitutionBlock }
      : {}),
    ...(input.designPacketBlock ? { designPacketBlock: input.designPacketBlock } : {}),
    ...(input.habitsPrompt ? { habitsPrompt: input.habitsPrompt } : {}),
    ...(input.designSystem
      ? {
          designSystem: {
            name: input.designSystem.name,
            markdown: input.designSystem.markdown,
            ...(input.designSystem.schemaVersion
              ? { schemaVersion: input.designSystem.schemaVersion }
              : {}),
            ...(input.designSystem.depth ? { depth: input.designSystem.depth } : {}),
            ...(input.designSystem.granularity
              ? { granularity: input.designSystem.granularity }
              : {}),
          },
          ...(input.designSystem.hasCoverReference && input.designSystem.depth !== "full"
            ? { designSystemHasCoverImage: true }
            : {}),
        }
      : {}),
    ...(input.preResolvedRef ? { preResolvedRef: input.preResolvedRef } : {}),
    ...(input.hydratedRefs ? { hydratedRefs: input.hydratedRefs } : {}),
    ...(input.appViewport ? { appViewport: input.appViewport } : {}),
    ...(input.autoMatchedAppRef ? { autoMatchedAppRef: input.autoMatchedAppRef } : {}),
    ...(input.existingHtml ? { existingContent: input.existingHtml } : {}),
    ...(input.mediaCapabilities ? { mediaCapabilities: input.mediaCapabilities } : {}),
    ...(input.generatedImages?.length ? { generatedImages: input.generatedImages } : {}),
    ...(input.pendingImageSlots?.length ? { pendingImageSlots: input.pendingImageSlots } : {}),
    ...(input.slideOutlineBlock ? { slideOutlineBlock: input.slideOutlineBlock } : {}),
    ...(input.deckMode ? { deckMode: input.deckMode } : {}),
  });
}

function loadReferenceImagesFromPaths(
  imagePaths: readonly string[],
  maxCount = 4,
): AgentInputImage[] {
  const images: AgentInputImage[] = [];
  for (const refPath of imagePaths.slice(0, maxCount)) {
    if (!existsSync(refPath)) continue;
    try {
      const bytes = readFileSync(refPath);
      if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) continue;
      const lower = refPath.toLowerCase();
      const mimeType: AgentInputImage["mimeType"] =
        lower.endsWith(".jpg") || lower.endsWith(".jpeg")
          ? "image/jpeg"
          : lower.endsWith(".webp")
            ? "image/webp"
            : lower.endsWith(".gif")
              ? "image/gif"
              : "image/png";
      images.push({
        name: refPath.split("/").at(-1) || "ref.png",
        mimeType,
        data: new Uint8Array(bytes),
      });
    } catch {
      // Skip unreadable ref file
    }
  }
  return images;
}

function toPublicJob(
  record: LoomCanvasArtifactJobRecord,
  requestLocale?: LoomLocale,
  live?: LiveArtifactStreamState,
): LoomCanvasArtifactJobPublic {
  const effectiveLocale = requestLocale ?? record.locale;
  const error =
    record.error === RESTART_ERROR_ZH || record.error === RESTART_ERROR_EN
      ? pickLoomText(effectiveLocale, RESTART_ERROR_ZH, RESTART_ERROR_EN)
      : record.error;
  const hasSlots = live && Object.keys(live.streamImageSlots).length > 0;
  return {
    id: record.id,
    agentId: record.agentId,
    ...(record.projectId ? { projectId: record.projectId } : {}),
    ...(record.cardId ? { cardId: record.cardId } : {}),
    format: record.format,
    outputPath: record.outputPath,
    status: record.status,
    phase: record.phase,
    ...(record.detail !== undefined ? { detail: record.detail } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(live && live.revision > 0 ? { streamRevision: live.revision } : {}),
    ...(live?.streamHtml ? { streamHtml: live.streamHtml } : {}),
    ...(hasSlots ? { streamImageSlots: { ...live.streamImageSlots } } : {}),
    ...(live?.polishPhase ? { polishPhase: live.polishPhase } : {}),
    ...(live?.polishDetail ? { polishDetail: live.polishDetail } : {}),
    ...(live?.polishRevised ? { polishRevised: true } : {}),
    ...(live?.canvasSyncRevision !== undefined
      ? { canvasSyncRevision: live.canvasSyncRevision }
      : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function persistJobsToDisk(filePath: string, jobs: Map<string, LoomCanvasArtifactJobRecord>): void {
  const now = Date.now();
  const activeRunning = [...jobs.values()].filter((job) => job.status === "running");
  const inactiveKept = [...jobs.values()]
    .filter((job) => {
      if (job.status === "running") return false;
      const createdMs = Date.parse(job.createdAt);
      return !Number.isFinite(createdMs) || now - createdMs <= JOB_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, Math.max(0, MAX_STORED_JOBS - activeRunning.length));
  const kept = [...activeRunning, ...inactiveKept].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  if (kept.length !== jobs.size) {
    jobs.clear();
    for (const item of kept) {
      jobs.set(item.id, item);
    }
  }

  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(kept, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      /* ignore */
    }
  }
}

function loadJobsFromDisk(filePath: string): Map<string, LoomCanvasArtifactJobRecord> {
  const jobs = new Map<string, LoomCanvasArtifactJobRecord>();
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return jobs;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    let recoveredAny = false;
    for (const entry of parsed) {
      if (
        !isPlainObject(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.ownerKey !== "string" ||
        typeof entry.outputPath !== "string"
      ) {
        continue;
      }
      const createdMs = Date.parse(String(entry.createdAt ?? ""));
      if (Number.isFinite(createdMs) && now - createdMs > JOB_TTL_MS) continue;
      const status =
        entry.status === "succeeded" || entry.status === "failed" || entry.status === "running"
          ? entry.status
          : "failed";
      const normalizedStatus: LoomCanvasArtifactJobStatus =
        status === "running" ? "failed" : status;
      if (status === "running") recoveredAny = true;
      const format: LoomCanvasArtifactFormat =
        entry.format === "presentation" ? "presentation" : "html";
      const phase: LoomCanvasArtifactJobPhase =
        normalizedStatus === "succeeded"
          ? entry.phase === "awaiting_confirmation"
            ? "awaiting_confirmation"
            : "done"
          : "failed";
      jobs.set(entry.id, {
        id: entry.id,
        ownerKey: entry.ownerKey,
        agentId: typeof entry.agentId === "string" ? entry.agentId : "default",
        ...(typeof entry.projectId === "string" && entry.projectId.trim()
          ? { projectId: entry.projectId.trim() }
          : {}),
        ...(typeof entry.cardId === "string" && entry.cardId.trim()
          ? { cardId: entry.cardId.trim() }
          : {}),
        format,
        outputPath: entry.outputPath,
        ...(typeof entry.userPrompt === "string" && entry.userPrompt.trim()
          ? { userPrompt: entry.userPrompt.trim().slice(0, 500) }
          : {}),
        status: normalizedStatus,
        phase,
        ...(typeof entry.detail === "string" ? { detail: entry.detail } : {}),
        ...(status === "running"
          ? { error: RESTART_ERROR_ZH }
          : typeof entry.error === "string"
            ? { error: entry.error }
            : {}),
        createdAt: typeof entry.createdAt === "string" ? entry.createdAt : nowIso,
        updatedAt:
          status === "running"
            ? nowIso
            : typeof entry.updatedAt === "string"
              ? entry.updatedAt
              : nowIso,
      });
    }
    if (recoveredAny) {
      persistJobsToDisk(filePath, jobs);
    }
  } catch {
    // Missing or unreadable store starts empty.
  }
  return jobs;
}

/**
 * Read-only accessor for recent direct card-level prompts (webpage / slides cards)
 * owned by a specific bot within a space, used by per-Bot Creative Habits synthesis.
 */
export function listRecentCanvasArtifactPrompts(
  engineDataRoot: string,
  spaceId: string,
  botId: string,
  limit = 25,
): Array<{ id: string; format: LoomCanvasArtifactFormat; prompt: string; createdAt: number }> {
  const cleanSpace = sanitizeSegment(spaceId);
  const cleanBot = sanitizeSegment(botId);
  if (!cleanSpace || !cleanBot) return [];
  const storePath = join(engineDataRoot, "loom-canvas-artifact-jobs.json");
  if (!existsSync(storePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(storePath, "utf8")) as unknown;
    const entries = Array.isArray(raw) ? raw : [];
    const spacePrefix = `${cleanSpace}::`;
    const out: Array<{
      id: string;
      format: LoomCanvasArtifactFormat;
      prompt: string;
      createdAt: number;
    }> = [];
    for (const entry of entries) {
      if (!isPlainObject(entry)) continue;
      if (typeof entry.id !== "string" || typeof entry.ownerKey !== "string") continue;
      if (!entry.ownerKey.startsWith(spacePrefix)) continue;
      if (entry.agentId !== cleanBot) continue;
      const userPrompt = typeof entry.userPrompt === "string" ? entry.userPrompt.trim() : "";
      if (!userPrompt) continue;
      const format: LoomCanvasArtifactFormat =
        entry.format === "presentation" ? "presentation" : "html";
      const createdAt = Date.parse(String(entry.createdAt ?? ""));
      out.push({
        id: entry.id,
        format,
        prompt: userPrompt,
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
      });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, Math.max(1, limit));
  } catch {
    return [];
  }
}

type CanvasStateSnapshot = Awaited<ReturnType<LoomCanvasStore["getCanvasState"]>>;

function isStaleRunningGenStatus(status: unknown): boolean {
  return status === "running" || status === "generating";
}

function resolveGenerationStartedMs(gen: Record<string, unknown>): number {
  for (const key of ["startedAt", "updatedAt", "createdAt"]) {
    const raw = gen[key];
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    if (typeof raw === "string") {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

/**
 * Patches matching `running`/`generating` canvas artifact nodes to a terminal state
 * (`succeeded` or `failed`) with bounded optimistic-concurrency retries so concurrent
 * user drags/edits during background generation never leave a card permanently stuck.
 */
async function patchCanvasArtifactNodeTerminalState(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly compositeKey: string;
  readonly projectId: string;
  readonly outputPath: string;
  readonly cardId?: string | undefined;
  readonly status: "succeeded" | "failed";
  readonly error?: string | undefined;
  readonly versionSnapshot?: LoomCanvasRecord | undefined;
  readonly versionId?: string | undefined;
  readonly maxAttempts?: number | undefined;
}): Promise<{ readonly mutated: boolean; readonly revision?: number }> {
  const attempts = Math.max(1, input.maxAttempts ?? 3);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const snap = await input.canvasStore.getCanvasState(input.compositeKey, input.projectId);
    const state = snap.state ?? {};
    const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
    let mutated = false;
    const nextBasicNodes = basicNodes.map((node) => {
      if (!isPlainObject(node)) return node;
      const nodeId = typeof node.id === "string" ? node.id.trim() : "";
      const nodePath = typeof node.projectFilePath === "string" ? node.projectFilePath.trim() : "";
      const gen = isPlainObject(node.generation) ? node.generation : null;
      const genPreviewPath = typeof gen?.previewPath === "string" ? gen.previewPath.trim() : "";
      const matchesTarget =
        (input.cardId && nodeId === input.cardId) ||
        nodePath === input.outputPath ||
        genPreviewPath === input.outputPath;
      if (!matchesTarget || !gen || !isStaleRunningGenStatus(gen.status)) {
        return node;
      }
      mutated = true;
      if (input.status === "succeeded") {
        const prevArtifact = isPlainObject(node.artifact) ? node.artifact : {};
        const prevHistory = Array.isArray(node.resultHistory)
          ? node.resultHistory.filter((item) => isPlainObject(item))
          : [];
        const nextHistory = input.versionSnapshot
          ? [
              ...prevHistory.filter((item) => item.id !== input.versionId),
              input.versionSnapshot,
            ].slice(-20)
          : prevHistory;
        return {
          ...node,
          projectFilePath: input.outputPath,
          artifact: {
            ...prevArtifact,
            status: "ready",
          },
          ...(input.versionSnapshot
            ? { resultHistory: nextHistory, activeVersionId: input.versionId }
            : {}),
          generation: {
            ...gen,
            status: "succeeded",
            updatedAt: Date.now(),
          },
        };
      }
      return {
        ...node,
        generation: {
          ...gen,
          status: "failed",
          ...(input.error ? { error: input.error } : {}),
          updatedAt: Date.now(),
        },
      };
    });

    if (!mutated) {
      return { mutated: false, revision: snap.revision };
    }
    try {
      const patched = await input.canvasStore.patchCanvasState({
        agentId: input.compositeKey,
        projectId: input.projectId,
        changes: {
          workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
        },
        base: state,
        expectedRevision: snap.revision,
      });
      return { mutated: true, revision: patched.revision };
    } catch (error) {
      const isConflict =
        error instanceof Error &&
        (error.name === "RevisionConflictError" || /revision/i.test(error.message));
      if (!isConflict || attempt + 1 >= attempts) {
        return { mutated: false };
      }
    }
  }
  return { mutated: false };
}

/**
 * Authoritative server-side reconciliation invoked when loading canvas state (`GET /canvas/state`).
 * Fast-path O(N) scan (0 disk I/O) when no node is in `running`/`generating`.
 * When a node IS stuck in `running`/`generating` after a reload, disconnect, or server restart,
 * reconciles it against the persisted job ledger (`loom-canvas-artifact-jobs.json`) for both
 * webpages and presentations without ever interfering with genuinely active jobs.
 */
export async function reconcileStaleCanvasArtifactNodes(input: {
  readonly engineDataRoot: string;
  readonly canvasStore: LoomCanvasStore;
  readonly compositeKey: string;
  readonly spaceId: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly snapshot: CanvasStateSnapshot;
}): Promise<CanvasStateSnapshot> {
  const state = input.snapshot.state ?? {};
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  const hasRunningNode = basicNodes.some(
    (node) =>
      isPlainObject(node) &&
      isPlainObject(node.generation) &&
      isStaleRunningGenStatus(node.generation.status),
  );
  if (!hasRunningNode) {
    return input.snapshot;
  }

  const storePath = join(input.engineDataRoot, "loom-canvas-artifact-jobs.json");
  if (!existsSync(storePath)) {
    return input.snapshot;
  }

  const cleanSpace = sanitizeSegment(input.spaceId);
  const cleanAgent = sanitizeSegment(input.agentId);
  if (!cleanSpace || !cleanAgent) {
    return input.snapshot;
  }

  let parsedJobs: unknown;
  try {
    parsedJobs = JSON.parse(readFileSync(storePath, "utf8"));
  } catch {
    return input.snapshot;
  }
  if (!Array.isArray(parsedJobs) || parsedJobs.length === 0) {
    return input.snapshot;
  }

  const targetProjectId = input.projectId || "default";
  const spacePrefix = `${cleanSpace}::`;
  const relevantJobs: LoomCanvasArtifactJobRecord[] = [];
  for (const raw of parsedJobs) {
    if (
      !isPlainObject(raw) ||
      typeof raw.id !== "string" ||
      typeof raw.ownerKey !== "string" ||
      typeof raw.outputPath !== "string"
    ) {
      continue;
    }
    if (!raw.ownerKey.startsWith(spacePrefix)) continue;
    if (raw.agentId !== cleanAgent) continue;
    if (
      typeof raw.projectId === "string" &&
      raw.projectId.trim() &&
      raw.projectId.trim() !== targetProjectId
    ) {
      continue;
    }
    const status =
      raw.status === "succeeded" || raw.status === "failed" || raw.status === "running"
        ? raw.status
        : "failed";
    const phase: LoomCanvasArtifactJobPhase =
      raw.phase === "awaiting_confirmation" ||
      raw.phase === "planning" ||
      raw.phase === "generating" ||
      raw.phase === "saving" ||
      raw.phase === "done" ||
      raw.phase === "failed"
        ? raw.phase
        : status === "succeeded"
          ? "done"
          : "failed";
    relevantJobs.push({
      id: raw.id,
      ownerKey: raw.ownerKey,
      agentId: raw.agentId,
      ...(typeof raw.projectId === "string" && raw.projectId.trim()
        ? { projectId: raw.projectId.trim() }
        : {}),
      ...(typeof raw.cardId === "string" && raw.cardId.trim() ? { cardId: raw.cardId.trim() } : {}),
      format: raw.format === "presentation" ? "presentation" : "html",
      outputPath: raw.outputPath,
      status,
      phase,
      ...(typeof raw.error === "string" ? { error: raw.error } : {}),
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    });
  }
  if (relevantJobs.length === 0) {
    return input.snapshot;
  }

  // Sort newest first so the latest attempt for any card/outputPath wins deterministically.
  relevantJobs.sort((a, b) => {
    const bt = Date.parse(b.updatedAt || b.createdAt || "") || 0;
    const at = Date.parse(a.updatedAt || a.createdAt || "") || 0;
    return bt - at;
  });

  let mutated = false;
  const nextBasicNodes = basicNodes.map((node) => {
    if (!isPlainObject(node) || !isPlainObject(node.generation)) return node;
    const gen = node.generation;
    if (!isStaleRunningGenStatus(gen.status)) return node;

    const nodeId = typeof node.id === "string" ? node.id.trim() : "";
    const genPreviewPath = typeof gen.previewPath === "string" ? gen.previewPath.trim() : "";
    const nodeFilePath =
      typeof node.projectFilePath === "string" ? node.projectFilePath.trim() : "";
    const nodeStartedMs = resolveGenerationStartedMs(gen);

    const matchedJob = relevantJobs.find((job) => {
      const pathMatched =
        (genPreviewPath !== "" && job.outputPath === genPreviewPath) ||
        (genPreviewPath === "" && nodeFilePath !== "" && job.outputPath === nodeFilePath);
      if (pathMatched) return true;
      if (nodeId && job.cardId === nodeId) {
        const jobCreatedMs = Date.parse(job.createdAt || job.updatedAt || "") || 0;
        // Guard against an older settled job overwriting a newly started regeneration.
        if (nodeStartedMs > 0 && jobCreatedMs > 0 && jobCreatedMs < nodeStartedMs - 5_000) {
          return false;
        }
        return true;
      }
      return false;
    });

    if (!matchedJob) return node;
    if (matchedJob.status === "running") return node;
    if (matchedJob.phase === "awaiting_confirmation") return node;

    mutated = true;
    if (matchedJob.status === "succeeded") {
      const prevArtifact = isPlainObject(node.artifact) ? node.artifact : {};
      return {
        ...node,
        projectFilePath: matchedJob.outputPath,
        artifact: {
          ...prevArtifact,
          status: "ready",
        },
        generation: {
          ...gen,
          status: "succeeded",
          updatedAt: Date.now(),
        },
      };
    }

    return {
      ...node,
      generation: {
        ...gen,
        status: "failed",
        ...(matchedJob.error ? { error: matchedJob.error } : {}),
        updatedAt: Date.now(),
      },
    };
  });

  if (!mutated) {
    return input.snapshot;
  }

  try {
    const patched = await input.canvasStore.patchCanvasState({
      agentId: input.compositeKey,
      projectId: targetProjectId,
      changes: {
        workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
      },
      base: state,
      expectedRevision: input.snapshot.revision,
    });
    return patched;
  } catch {
    // Even if a concurrent write raced the persist, return the reconciled view for this read.
    return {
      ...input.snapshot,
      state: {
        ...state,
        workbenchBasicNodes: nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
      },
    };
  }
}

export function mountLoomCanvasArtifactJobRoutes(
  app: Hono,
  deps: MountLoomCanvasArtifactJobRoutesDeps,
): void {
  const workspacesRoot = resolve(deps.dataDir, "loom-workspaces");
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const canvasStore =
    deps.canvasStore ??
    new LoomCanvasStore((compositeKey: string): string | null => {
      const sep = compositeKey.indexOf("::");
      if (sep <= 0) return null;
      const spaceKey = sanitizeSegment(compositeKey.slice(0, sep));
      const agentKey = sanitizeSegment(compositeKey.slice(sep + 2));
      if (!spaceKey || !agentKey) return null;
      const dir = join(workspacesRoot, spaceKey, agentKey);
      mkdirSync(dir, { recursive: true });
      return dir;
    });

  const storePath = join(engineDataRoot, "loom-canvas-artifact-jobs.json");
  const jobs = loadJobsFromDisk(storePath);
  // Ephemeral in-memory live stream & async polish state (never persisted to disk JSON).
  const liveStreams = new Map<string, LiveArtifactStreamState>();

  const scheduleLiveStreamCleanup = (jobId: string): void => {
    const timer = setTimeout(() => {
      liveStreams.delete(jobId);
    }, LIVE_STREAM_CLEANUP_DELAY_MS);
    timer.unref?.();
  };

  const ownerKeyFor = (actor: Actor, cleanAgent: string): string =>
    `${actor.spaceId}::${actor.userId}::${cleanAgent}`;

  app.post("/api/loom/agents/:agentId/canvas/generate-artifact/jobs", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const canStream = Boolean(deps.runtime && deps.resolveModel);
    if (!canStream && !deps.runPersonalAssetPrompt) {
      return c.json(
        {
          error: pickLoomText(
            locale,
            "AI 后台生成能力暂不可用",
            "Background AI generation is unavailable",
          ),
        },
        503,
      );
    }

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return c.json({ error: "prompt is required" }, 400);
    }
    const outputPath =
      typeof body.outputPath === "string" ? normalizeHtmlOutputPath(body.outputPath) : null;
    if (!outputPath) {
      return c.json({ error: "Invalid outputPath" }, 400);
    }
    let sourcePath: string | undefined;
    if (body.sourcePath !== undefined) {
      const normalizedSource =
        typeof body.sourcePath === "string" ? normalizeHtmlOutputPath(body.sourcePath) : null;
      if (!normalizedSource) {
        return c.json({ error: "Invalid sourcePath" }, 400);
      }
      sourcePath = normalizedSource;
    }

    const format: LoomCanvasArtifactFormat =
      body.format === "presentation" ? "presentation" : "html";
    const prompt = body.prompt.trim();
    const explicitDesignSystemId =
      typeof body.designSystemId === "string" && body.designSystemId.trim()
        ? body.designSystemId.trim()
        : undefined;
    const requestedProjectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? (sanitizeSegment(body.projectId) ?? undefined)
        : undefined;
    const requestedCardId =
      typeof body.cardId === "string" && body.cardId.trim() ? body.cardId.trim() : undefined;
    const requestedTargetSelector =
      typeof body.targetSelector === "string" && body.targetSelector.trim()
        ? body.targetSelector.trim()
        : undefined;
    const requestedUpstreamCardIds = Array.isArray(body.upstreamCardIds)
      ? body.upstreamCardIds
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim())
          .slice(0, 12)
      : [];
    const requestedTitle =
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined;
    const requestedSlides =
      typeof body.slides === "number" &&
      Number.isFinite(body.slides) &&
      body.slides >= 2 &&
      body.slides <= 30
        ? Math.round(body.slides)
        : undefined;
    const requestedReferenceStrategy = parseReferenceStrategy(body.referenceStrategy, "auto");
    const stopAfterPlan = body.stopAfterPlan === true;
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const requestedPersonalAssetIds = Array.isArray(body.personalAssetIds)
      ? body.personalAssetIds
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim())
          .slice(0, 4)
      : [];
    const isBotAgent = cleanAgent !== "default" && !cleanAgent.startsWith("group-");
    const compositeKey = `${cleanSpace}::${cleanAgent}`;
    const workspacePath = join(deps.dataDir, "loom-workspaces", cleanSpace, cleanAgent);

    const jobId = randomUUID();
    const nowIso = new Date().toISOString();
    const ownerKey = ownerKeyFor(actor, cleanAgent);
    const planningDetail =
      format === "presentation"
        ? pickLoomText(
            locale,
            "正在规划演示结构与大纲…",
            "Planning presentation structure & outline…",
          )
        : pickLoomText(
            locale,
            "正在构思页面结构与视觉样式…",
            "Planning page structure & visual style…",
          );
    let tmpDir: string | null = null;
    const imagePaths: string[] = [];
    const canvasPersonalVisualAssets: PersonalVisualAssetCandidate[] = [];
    try {
      if (rawImages.length > 0 || requestedPersonalAssetIds.length > 0) {
        tmpDir = join(engineDataRoot, "tmp-canvas-artifact-gen", jobId);
        mkdirSync(tmpDir, { recursive: true });
        for (let idx = 0; idx < rawImages.length; idx += 1) {
          const entry = rawImages[idx];
          if (!isPlainObject(entry) || typeof entry.base64 !== "string" || !entry.base64.trim()) {
            continue;
          }
          const rawB64 = entry.base64.includes(",")
            ? (entry.base64.split(",").at(-1) ?? "")
            : entry.base64;
          const bytes = Buffer.from(rawB64, "base64");
          if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
          const mime = typeof entry.mimeType === "string" ? entry.mimeType.toLowerCase() : "";
          const nameExt = typeof entry.name === "string" ? extname(entry.name).toLowerCase() : "";
          const ext =
            mime.includes("jpeg") ||
            mime.includes("jpg") ||
            nameExt === ".jpg" ||
            nameExt === ".jpeg"
              ? ".jpg"
              : mime.includes("webp") || nameExt === ".webp"
                ? ".webp"
                : mime.includes("gif") || nameExt === ".gif"
                  ? ".gif"
                  : ".png";
          const imgPath = join(tmpDir, `img-${idx}${ext}`);
          writeFileSync(imgPath, bytes);
          imagePaths.push(imgPath);
        }
        if (requestedPersonalAssetIds.length > 0) {
          const personalStore = new LoomPersonalAssetStore(
            join(engineDataRoot, "personal-assets", cleanSpace),
          );
          try {
            for (let idx = 0; idx < requestedPersonalAssetIds.length; idx += 1) {
              const assetId = requestedPersonalAssetIds[idx]!;
              try {
                const asset = personalStore.read(assetId);
                if (asset.kind !== "image") continue;
                const latest = asset.versions[asset.versions.length - 1];
                const { version, bytes } = personalStore.content(asset.id, latest?.id);
                if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
                const lowerMime = (version.mime || "").toLowerCase();
                const ext =
                  lowerMime.includes("jpeg") || lowerMime.includes("jpg")
                    ? ".jpg"
                    : lowerMime.includes("webp")
                      ? ".webp"
                      : lowerMime.includes("gif")
                        ? ".gif"
                        : ".png";
                const imgPath = join(tmpDir, `brand-asset-${idx}${ext}`);
                writeFileSync(imgPath, bytes);
                imagePaths.push(imgPath);
                const stagedRel = `sources/personal-assets/${asset.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || `asset-${idx}`}${ext}`;
                try {
                  await canvasStore.writeFile({
                    agentId: compositeKey,
                    path: stagedRel,
                    base64: Buffer.from(bytes).toString("base64"),
                  });
                  const nameLower = `${asset.name} ${(asset.tags ?? []).join(" ")}`.toLowerCase();
                  const role: PersonalVisualAssetCandidate["role"] = /(?:logo|标志|徽标)/i.test(
                    nameLower,
                  )
                    ? "logo"
                    : /(?:product|产品|实物|单品)/i.test(nameLower)
                      ? "product"
                      : "photo";
                  canvasPersonalVisualAssets.push({
                    id: asset.id,
                    name: asset.name,
                    url: encodeWorkspaceFileUrl(cleanAgent, stagedRel),
                    role,
                    tags: asset.tags,
                  });
                } catch {
                  // Non-blocking: keep style reference imagePath even if workspace staging fails.
                }
              } catch {
                // Skip missing or non-readable personal asset without blocking generation.
              }
            }
          } finally {
            personalStore.close();
          }
        }
      }
    } catch (error) {
      if (tmpDir) {
        try {
          rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      return c.json(
        {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : pickLoomText(locale, "参考图片预处理失败", "Failed to preprocess reference images"),
        },
        500,
      );
    }

    let resolvedRequestedProjectId = requestedProjectId;
    let resolvedRequestedCardId = requestedCardId;
    const spawnCanvasCard = body.spawnCanvasCard === true;
    if (spawnCanvasCard && !resolvedRequestedCardId) {
      if (!resolvedRequestedProjectId) {
        try {
          const listed = await canvasStore.listProjects(compositeKey);
          resolvedRequestedProjectId = listed.activeProjectId || "default";
        } catch {
          resolvedRequestedProjectId = "default";
        }
      }
      const spawned = await upsertNodeOnCanvas(canvasStore, compositeKey, {
        projectId: resolvedRequestedProjectId,
        title:
          requestedTitle ||
          (format === "presentation"
            ? pickLoomText(locale, "演示文稿", "Presentation")
            : pickLoomText(locale, "网页", "Webpage")),
        kind: format === "presentation" ? "presentation" : "webpage",
        filePath: outputPath,
        status: "generating",
        statusText: planningDetail,
        phase: "creating",
      });
      resolvedRequestedProjectId = spawned.projectId;
      resolvedRequestedCardId = spawned.nodeId;
    }

    const cleanedUserPrompt = stripAppendedCanvasAttachmentBlocks(prompt)
      .cleanUserPrompt.trim()
      .slice(0, 500);
    const initial: LoomCanvasArtifactJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      ...(resolvedRequestedProjectId ? { projectId: resolvedRequestedProjectId } : {}),
      ...(resolvedRequestedCardId ? { cardId: resolvedRequestedCardId } : {}),
      format,
      outputPath,
      ...(cleanedUserPrompt ? { userPrompt: cleanedUserPrompt } : {}),
      status: "running",
      phase: "planning",
      locale,
      detail: planningDetail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const liveState: LiveArtifactStreamState = {
      revision: 0,
      streamImageSlots: {},
      ...(stopAfterPlan ? { stopAfterPlan: true } : {}),
    };
    jobs.set(jobId, initial);
    liveStreams.set(jobId, liveState);
    persistJobsToDisk(storePath, jobs);

    const updateProgress = (phase: LoomCanvasArtifactJobPhase, detail: string) => {
      const current = jobs.get(jobId);
      if (current?.status !== "running") return;
      jobs.set(jobId, {
        ...current,
        phase,
        detail,
        updatedAt: new Date().toISOString(),
      });
    };

    void (async () => {
      let receivedStreamFrame = false;
      let settledProjectId = resolvedRequestedProjectId || "default";
      let settledCardId = resolvedRequestedCardId || outputPath;
      const timer1 = setTimeout(() => {
        if (receivedStreamFrame || !liveState.streamingStarted) return;
        updateProgress(
          "generating",
          format === "presentation"
            ? pickLoomText(locale, "正在编写幻灯片页面与排版…", "Authoring slide pages & layout…")
            : pickLoomText(
                locale,
                "正在编写网页布局与交互代码…",
                "Authoring webpage layout & interactions…",
              ),
        );
      }, 4_000);
      const timer2 = setTimeout(() => {
        if (receivedStreamFrame || !liveState.streamingStarted) return;
        updateProgress(
          "generating",
          format === "presentation"
            ? pickLoomText(
                locale,
                "正在打磨演示视觉与翻页细节…",
                "Refining presentation visuals & transitions…",
              )
            : pickLoomText(locale, "正在完善页面细节与样式…", "Refining page details & styles…"),
        );
      }, 18_000);
      timer1.unref?.();
      timer2.unref?.();

      let preservedExistingFileOnFailure = false;
      try {
        let existingHtml: string | undefined;
        try {
          const existing = await canvasStore.readTextFile(compositeKey, sourcePath ?? outputPath);
          if (existing.content.trim()) {
            existingHtml = existing.content;
          }
        } catch {
          // Source or output file does not exist yet on first generation.
        }

        let resolvedProjectId = resolvedRequestedProjectId;
        if (!resolvedProjectId) {
          try {
            const listed = await canvasStore.listProjects(compositeKey);
            resolvedProjectId = listed.activeProjectId || "default";
          } catch {
            resolvedProjectId = "default";
          }
        }
        const effectiveCardId = resolvedRequestedCardId || outputPath;
        settledProjectId = resolvedProjectId || "default";
        settledCardId = effectiveCardId;
        const jobWithMeta = jobs.get(jobId);
        if (jobWithMeta && (!jobWithMeta.projectId || !jobWithMeta.cardId)) {
          jobs.set(jobId, {
            ...jobWithMeta,
            projectId: settledProjectId,
            cardId: settledCardId,
          });
          persistJobsToDisk(storePath, jobs);
        }
        const effectiveTitle =
          requestedTitle ||
          (format === "presentation"
            ? pickLoomText(locale, "演示文稿", "Presentation")
            : pickLoomText(locale, "网页", "Webpage"));

        // Load ONLY non-visual project context (brief & active decisions).
        // Design System binding & visual inheritance are strictly explicit via direct selection or
        // active canvas edges (`DS -> Card` or 2-hop `DS -> ParentPage -> Card`) — NEVER silently
        // inherited from unlinked cards in the same project.
        const projectConstitution = loadProjectConstitution(workspacePath, resolvedProjectId);
        const projectConstitutionBlock = formatProjectConstitutionPromptBlock(projectConstitution);
        let canvasStateSnapshot: unknown;
        if (effectiveCardId || requestedUpstreamCardIds.length > 0) {
          try {
            const canvasSnap = await canvasStore.getCanvasState(compositeKey, resolvedProjectId);
            canvasStateSnapshot = canvasSnap.state;
          } catch {
            // Non-fatal: fall through when canvas state cannot be read.
          }
        }
        let designSystemId = explicitDesignSystemId;
        if (!designSystemId && canvasStateSnapshot) {
          const inherited = resolveUpstreamDesignSystemFromCanvasState(canvasStateSnapshot, [
            effectiveCardId,
            ...requestedUpstreamCardIds,
          ]);
          if (inherited?.designSystemId) {
            designSystemId = inherited.designSystemId;
          }
        }
        const upstreamFigma = await resolveUpstreamFigmaContext({
          workspaceRoot: workspacePath,
          canvasState: canvasStateSnapshot,
          targetCardId: effectiveCardId,
          upstreamCardIds: requestedUpstreamCardIds,
          sourcePath,
        }).catch(() => null);
        if (upstreamFigma?.sourceIsFigmaSnapshot || isOfficialFigmaSvgHtml(existingHtml)) {
          // Never feed a massive raw SVG wrapper as editable HTML; feed Figma DESIGN.md + tree + screenshot instead.
          existingHtml = undefined;
        }
        if (upstreamFigma?.thumbnailPaths.length) {
          for (const thumbPath of [...upstreamFigma.thumbnailPaths].reverse()) {
            if (!imagePaths.includes(thumbPath)) {
              imagePaths.unshift(thumbPath);
            }
          }
        }

        let designSystem:
          | {
              readonly id?: string;
              readonly name: string;
              readonly markdown: string;
              readonly tokensCss?: string;
              readonly hasCoverReference?: boolean;
              readonly schemaVersion?: string;
              readonly depth?: "full" | "visual";
              readonly granularity?: "site" | "section";
            }
          | undefined;
        let designSystemAsset: DesignSystemAsset | undefined;
        let dsCoverPath: string | undefined;
        const dsStore = new LoomDesignSystemStore(
          join(engineDataRoot, "design-systems", cleanSpace),
        );
        const resolveDesignSystemCover = async (
          coverImageUrl: string | undefined,
        ): Promise<string | undefined> => {
          if (!coverImageUrl) return undefined;
          try {
            const coverFile = process.env.VITEST
              ? dsStore.resolveLocalMediaPath(coverImageUrl)
              : await dsStore.resolveOrFetchLocalMediaPath(coverImageUrl);
            if (coverFile && !imagePaths.includes(coverFile)) {
              imagePaths.push(coverFile);
            }
            return coverFile ?? undefined;
          } catch {
            return undefined;
          }
        };

        if (designSystemId) {
          try {
            // Canvas-first: honor live canvas design-system cards (including edited `proc-design-spec-*`)
            // before falling back to the global Design System Store, matching main-chat behavior.
            const liveSnap = await canvasStore
              .getCanvasState(compositeKey, resolvedProjectId)
              .catch(() => null);
            const fromCanvas = await resolveDesignSystemFromCanvasState({
              canvasStore,
              agentKey: compositeKey,
              canvasState: (liveSnap?.state as Record<string, unknown> | undefined) ?? null,
              designSystemId,
            }).catch(() => null);
            const asset = fromCanvas?.asset ?? (await dsStore.getWithMirror(designSystemId));
            if (asset?.markdown?.trim()) {
              designSystemAsset = asset;
              const assetDepth = asset.depth ?? asset.parsed?.v3?.depth;
              const assetGranularity = asset.granularity ?? asset.parsed?.v3?.granularity;
              // Route A (`depth: "full"`) is pure-text driven and skips source cover screenshots.
              dsCoverPath =
                assetDepth === "full"
                  ? undefined
                  : await resolveDesignSystemCover(asset.coverImageUrl);
              designSystem = {
                id: asset.id,
                name: asset.name,
                markdown: asset.markdown,
                tokensCss: asset.tokensCss,
                hasCoverReference: Boolean(dsCoverPath),
                ...(asset.schemaVersion ? { schemaVersion: asset.schemaVersion } : {}),
                ...(assetDepth ? { depth: assetDepth } : {}),
                ...(assetGranularity ? { granularity: assetGranularity } : {}),
              };
            }
          } catch {
            // Non-fatal: proceed without bound design system if store read fails.
          }
        }

        if (!designSystem && upstreamFigma?.primaryDesignSystem) {
          designSystem = upstreamFigma.primaryDesignSystem;
        }

        const habitsPrompt = isBotAgent
          ? readConfirmedLoomBotHabitsPrompt(deps.dataDir, cleanSpace, cleanAgent, {
              types: format === "presentation" ? ["slides"] : ["webpage", "image"],
              includeVisualBoards: true,
              includeToolbox: false,
            })
          : "";

        // Resolve run model early so semantic auto-selection can pick the right Design System
        // when the user did not explicitly bind or link one.
        let runModelForPolish: AgentRunModel | undefined;
        if (deps.runtime && deps.resolveModel) {
          runModelForPolish = await deps.resolveModel({
            userId: actor.userId,
            spaceId: actor.spaceId,
            ...(isBotAgent ? { botId: cleanAgent } : {}),
          });
        }

        // Inspect live upstream process nodes & user-edit locks BEFORE auto-matching a Design System
        // so user-edited `design-spec` / `moodboard` cards are honored instead of clobbered.
        const upstreamProcessState = await inspectTargetUpstreamProcessState({
          canvasStore,
          agentKey: compositeKey,
          projectId: resolvedProjectId,
          targetCardId: effectiveCardId,
        }).catch(() => undefined);
        const hasStructuredUpstream = Boolean(
          upstreamProcessState?.hasAnyProcessNodes ||
            upstreamProcessState?.hasBoundLibraryDesignSystem,
        );
        const effectivePrompt = hasStructuredUpstream
          ? stripAppendedCanvasAttachmentBlocks(prompt).cleanUserPrompt
          : prompt;
        if (
          format === "html" &&
          !designSystem &&
          upstreamProcessState?.designSpec?.lockedByUser &&
          upstreamProcessState.designSpec.markdown.trim()
        ) {
          designSystem = {
            name: upstreamProcessState.designSpec.title,
            markdown: upstreamProcessState.designSpec.markdown,
          };
        }

        // Unified L1 -> L2 entry resolution (identical to Chat: <5ms structured search, zero 2-6s LLM hop,
        // Case-3 user-reference-image anti-hijack guard, and full `depth`/`granularity` propagation).
        const hasCanvasUserRefImages = imagePaths.some((p) => p !== dsCoverPath);
        const l1HtmlEntry =
          format === "html"
            ? await resolveL1WebpageEntry({
                prompt: effectivePrompt,
                title: effectiveTitle,
                dataDir: deps.dataDir,
                spaceId: cleanSpace,
                dsStore,
                existingHtml,
                explicitDesignSystem: designSystem,
                explicitDesignSystemAsset: designSystemAsset,
                hasInheritedCanvasDesignSystem: Boolean(upstreamFigma?.primaryDesignSystem),
                hasUserLockedUpstreamDesignSpec: Boolean(
                  upstreamProcessState?.designSpec?.lockedByUser,
                ),
                hasUserReferenceImages: hasCanvasUserRefImages,
                requirePlanForPause: Boolean(liveState.stopAfterPlan),
                hasUserModifiedUpstreamProcess: Boolean(
                  upstreamProcessState?.hasAnyUserModification,
                ),
                hasActiveUpstreamProcessNodes: Boolean(upstreamProcessState?.hasAnyProcessNodes),
              })
            : undefined;
        const preResolvedRef = l1HtmlEntry?.preResolvedRef;
        if (l1HtmlEntry) {
          if (l1HtmlEntry.designSystemAsset && !designSystemAsset) {
            designSystemAsset = l1HtmlEntry.designSystemAsset;
            dsCoverPath = l1HtmlEntry.skipCoverReference
              ? undefined
              : await resolveDesignSystemCover(designSystemAsset.coverImageUrl);
          }
          if (l1HtmlEntry.designSystem) {
            designSystem = {
              ...l1HtmlEntry.designSystem,
              hasCoverReference: l1HtmlEntry.skipCoverReference ? false : Boolean(dsCoverPath),
            };
          }
          const appRefThumb = l1HtmlEntry.autoMatchedAppRef?.localImagePath;
          if (appRefThumb && imagePaths.length < 6 && !imagePaths.includes(appRefThumb)) {
            imagePaths.push(appRefThumb);
          }
        }

        // Materialize the applied Design System card onto the canvas ONLY when a real Design System
        // asset was explicitly bound (for presentations or webpages) or auto-matched for a webpage.
        if (designSystemAsset) {
          const linkedDs = await ensureDesignSystemCardLinkedOnCanvas({
            canvasStore,
            agentKey: compositeKey,
            projectId: resolvedProjectId,
            asset: designSystemAsset,
            targetCardId: effectiveCardId,
            replaceExistingDesignSystemEdges: true,
          });
          if (linkedDs) {
            liveState.canvasSyncRevision = linkedDs.revision;
            liveState.revision += 1;
          }
        }
        // Skip random web inspiration screenshots when an upstream Figma design is already the visual anchor.
        const hydratedRefs =
          format === "html" &&
          !upstreamFigma?.primaryDesignSystem &&
          preResolvedRef &&
          preResolvedRef.inspirationRefs.length > 0 &&
          !process.env.VITEST
            ? await hydrateInspirationReferences(preResolvedRef.inspirationRefs, {
                dataDir: deps.dataDir,
                maxRefs: designSystemAsset ? 1 : 3,
                fetchLiveUrl: false,
              }).catch(() => [])
            : [];
        for (const item of hydratedRefs) {
          if (
            item.screenshotPath &&
            imagePaths.length < 6 &&
            !imagePaths.includes(item.screenshotPath)
          ) {
            imagePaths.push(item.screenshotPath);
          }
        }

        const mediaCapabilities = await detectLoomMediaCapabilities(
          deps.mediaService,
          deps.mediaReady,
        );
        const effectiveMediaTier = resolveEffectiveMediaTier(mediaCapabilities);
        const htmlTrack = format === "html" ? preResolvedRef?.track : undefined;

        const shouldEmitProcessMilestones = Boolean(
          deps.enableProcessMilestonesInTests || !process.env.VITEST,
        );
        const processSlug =
          outputPath
            .replace(/^.*\//, "")
            .replace(/\.html?$/i, "")
            .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, "-") || "artifact";
        const emitProcessMilestoneOnJobCanvas = async (
          milestone: ProcessMilestonePayload,
        ): Promise<{ readonly nodeId?: string } | undefined> => {
          if (!shouldEmitProcessMilestones) return undefined;
          const synced = await syncProcessMilestoneOnCanvas({
            canvasStore,
            agentKey: compositeKey,
            projectId: resolvedProjectId,
            targetCardId: effectiveCardId,
            slug: processSlug,
            milestone,
          });
          if (!synced) return undefined;
          liveState.canvasSyncRevision = synced.revision;
          liveState.revision += 1;
          return { nodeId: synced.nodeId };
        };

        // Preload caller-provided / explicit-DS reference images into memory once.
        const baseReferenceImages = loadReferenceImagesFromPaths(imagePaths, 4);
        if (
          format === "html" &&
          upstreamProcessState?.moodboard?.lockedByUser &&
          upstreamProcessState.moodboard.images.length > 0
        ) {
          for (const img of upstreamProcessState.moodboard.images) {
            if (!baseReferenceImages.some((b) => b.name === img.name)) {
              baseReferenceImages.push(img);
            }
          }
        }

        // Unified L1-L3 PPT pipeline (shared with chat `loom_slides`):
        // Track A (Frozen Outline) || Track B (Semantic Anchor Recall + Vision Deck DESIGN.md)
        // -> L3 0ms per-slide structure/dataviz refs -> non-blocking per-slide background images.
        const earlyResolvedImages = new Map<string, string>();
        let deckContext: PresentationPipelineResult | undefined;
        let slideOutline: SlideOutline | undefined;
        if (format === "presentation") {
          const personalAssetStore = new LoomPersonalAssetStore(
            join(engineDataRoot, "personal-assets", cleanSpace),
          );
          deckContext = await preparePresentationDeckContext({
            runtime: deps.runtime,
            runModel: runModelForPolish,
            botId: isBotAgent ? cleanAgent : "canvas-card",
            spaceId: actor.spaceId,
            userId: actor.userId,
            title: effectiveTitle,
            prompt: effectivePrompt,
            ...(requestedSlides ? { slides: requestedSlides } : {}),
            existingContent: existingHtml,
            explicitDesignSystem: designSystem,
            explicitReferenceImages: baseReferenceImages,
            allowVisionInput: true,
            inspirationService: deps.inspirationService,
            personalAssetStore,
            ...(canvasPersonalVisualAssets.length > 0
              ? { personalVisualAssets: canvasPersonalVisualAssets }
              : {}),
            referenceStrategy: requestedReferenceStrategy,
            workspacePath,
            outputPath,
            mediaCapabilities,
            effectiveMediaTier,
            resolvedImages: earlyResolvedImages,
            upstreamProcessState,
            requirePlanForPause: Boolean(
              liveState.stopAfterPlan || deps.enableProcessMilestonesInTests,
            ),
            forceFullPipeline: Boolean(upstreamProcessState?.hasAnyUserModification),
            preserveUnchangedUpstream: Boolean(upstreamProcessState?.hasAnyProcessNodes),
            skipEarlyImages: Boolean(liveState.stopAfterPlan),
            onProcessMilestone: shouldEmitProcessMilestones
              ? emitProcessMilestoneOnJobCanvas
              : undefined,
            ...(deps.mediaService
              ? {
                  mediaHost: {
                    mediaService: deps.mediaService,
                    mediaReady: deps.mediaReady,
                    scopedKey: compositeKey,
                    agentId: cleanAgent,
                    projectId: resolvedProjectId,
                    writeFile: (args) => canvasStore.writeFile(args),
                    resolveSafeFilePath: (rel) =>
                      canvasStore.resolveSafeFilePath(compositeKey, rel),
                  },
                }
              : {}),
            onImageSlotReady: ({ slot, url }) => {
              liveState.streamImageSlots[slot] = url;
              liveState.revision += 1;
            },
            onProgress: (statusText) => {
              updateProgress("planning", statusText);
            },
            enableOutlineInTests: deps.enableSlideOutlineInTests,
            enablePipelineLlmInTests: deps.enablePresentationPipelineInTests,
          });
          slideOutline = deckContext.slideOutline;
          if (!designSystem && deckContext.deckDesignSystem) {
            designSystem = {
              name: deckContext.deckDesignSystem.name,
              markdown: deckContext.deckDesignSystem.markdown,
            };
          }
        }

        let webpageBlueprintBlock: string | undefined;
        const shouldRunCanvasProcessPlanner =
          format === "html" &&
          (Boolean(l1HtmlEntry?.route.shouldRunProcessPlanner) ||
            Boolean(deps.enableProcessMilestonesInTests));
        if (shouldRunCanvasProcessPlanner) {
          const hasBoundLibraryDs = Boolean(
            designSystemAsset ||
              upstreamProcessState?.hasBoundLibraryDesignSystem ||
              upstreamFigma?.primaryDesignSystem,
          );
          const hydratedImgObjs = hydratedRefs
            .filter((r) => Boolean(r.screenshotPath))
            .map((r) => {
              const loaded = r.screenshotPath
                ? loadReferenceImagesFromPaths([r.screenshotPath], 1)[0]
                : undefined;
              return loaded ? { image: loaded, label: r.ref.title || "灵感参考" } : undefined;
            })
            .filter((entry): entry is { image: AgentInputImage; label: string } => Boolean(entry));
          const webOrchestrated = await orchestrateWebpageProcessMilestones({
            runtime: deps.runtime,
            runModel: runModelForPolish,
            botId: isBotAgent ? cleanAgent : "canvas-card",
            spaceId: actor.spaceId,
            userId: actor.userId,
            title: effectiveTitle,
            prompt: effectivePrompt,
            requirePlanForPause: Boolean(liveState.stopAfterPlan),
            existingHtml,
            track: htmlTrack,
            hasBoundLibraryDesignSystem: hasBoundLibraryDs,
            designSystem,
            designSystemName: designSystem?.name,
            hydratedInspirationImages: hydratedImgObjs,
            referenceImages: baseReferenceImages,
            allowVisionInput: true,
            upstreamProcessState,
            preserveUnchangedUpstream: Boolean(upstreamProcessState?.hasAnyProcessNodes),
            shouldEmitProcessMilestones,
            emitMilestone: emitProcessMilestoneOnJobCanvas,
            enableInTests: deps.enableProcessMilestonesInTests,
          });
          webpageBlueprintBlock = webOrchestrated.promptBlock;
          if (webOrchestrated.designSystem) {
            designSystem = webOrchestrated.designSystem;
          }
        }

        if (liveState.stopAfterPlan) {
          const pausedDetail = pickLoomText(
            locale,
            "蓝图与规范已就绪，可直接编辑左侧卡片后点继续生成",
            "Blueprint & spec ready — review upstream cards and continue",
          );
          try {
            const snap = await canvasStore.getCanvasState(compositeKey, resolvedProjectId);
            const state = snap.state ?? {};
            const basicNodes = Array.isArray(state.workbenchBasicNodes)
              ? state.workbenchBasicNodes
              : [];
            let mutated = false;
            const nextBasicNodes = basicNodes.map((node) => {
              if (!isPlainObject(node)) return node;
              const nodeId = typeof node.id === "string" ? node.id : "";
              if (nodeId !== effectiveCardId) return node;
              mutated = true;
              const gen = isPlainObject(node.generation) ? node.generation : {};
              return {
                ...node,
                generation: {
                  ...gen,
                  status: "awaiting_confirmation",
                  detail: pausedDetail,
                  updatedAt: Date.now(),
                },
              };
            });
            if (mutated) {
              const patched = await canvasStore.patchCanvasState({
                agentId: compositeKey,
                projectId: resolvedProjectId,
                changes: { workbenchBasicNodes: nextBasicNodes },
                base: state,
                expectedRevision: snap.revision,
              });
              liveState.canvasSyncRevision = patched.revision;
              liveState.revision += 1;
            }
          } catch {
            // Non-fatal: job record still reports awaiting_confirmation.
          }
          const current = jobs.get(jobId);
          if (current) {
            jobs.set(jobId, {
              ...current,
              status: "succeeded",
              phase: "awaiting_confirmation",
              detail: pausedDetail,
              updatedAt: new Date().toISOString(),
            });
            persistJobsToDisk(storePath, jobs);
          }
          scheduleLiveStreamCleanup(jobId);
          return;
        }

        const { referenceCraftBrief, referenceCraftChecklist, referenceFidelityTarget } =
          buildReferenceFidelityContext({
            designSystemAsset,
            hydratedRefs,
            fallbackTitle: effectiveTitle,
          });

        const effectiveDesignPacketBlock = [
          upstreamFigma?.promptBlock,
          deckContext?.promptContextBlock,
          webpageBlueprintBlock,
        ]
          .filter((part): part is string => Boolean(part?.trim()))
          .join("\n\n")
          .trim();

        const wrappedPrompt = buildBackgroundArtifactPrompt({
          prompt: effectivePrompt,
          format,
          outputPath,
          title: effectiveTitle,
          dataDir: deps.dataDir,
          spaceId: cleanSpace,
          existingHtml,
          ...(format === "html"
            ? {
                preResolvedRef,
                hydratedRefs,
                ...(l1HtmlEntry?.route.appViewport
                  ? { appViewport: l1HtmlEntry.route.appViewport }
                  : {}),
                ...(l1HtmlEntry?.autoMatchedAppRef
                  ? { autoMatchedAppRef: l1HtmlEntry.autoMatchedAppRef }
                  : {}),
              }
            : {}),
          ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
          ...(effectiveDesignPacketBlock ? { designPacketBlock: effectiveDesignPacketBlock } : {}),
          ...(designSystem ? { designSystem } : {}),
          ...(habitsPrompt ? { habitsPrompt } : {}),
          mediaCapabilities,
          ...(deckContext?.earlyImageSpecs.length
            ? { pendingImageSlots: deckContext.earlyImageSpecs }
            : {}),
          ...(deckContext?.slideOutlineBlock
            ? {
                slideOutlineBlock: deckContext.slideOutlineBlock,
                deckMode: deckContext.deckMode,
              }
            : deckContext
              ? { deckMode: deckContext.deckMode }
              : {}),
        });

        const referenceImages =
          format === "presentation" && deckContext
            ? [...deckContext.referenceTurnImages]
            : baseReferenceImages;
        const isAppSurface =
          format === "html" &&
          (htmlTrack !== "c-side-showcase" ||
            shouldAttachAppUiCraft(effectivePrompt, effectiveTitle));
        const styleReferenceCandidate = isAppSurface
          ? undefined
          : ((dsCoverPath ? loadReferenceImagesFromPaths([dsCoverPath], 1)[0] : undefined) ??
            referenceImages[0]);

        liveState.streamingStarted = true;
        updateProgress(
          "generating",
          format === "presentation"
            ? pickLoomText(locale, "正在编写幻灯片页面与排版…", "Authoring slide pages & layout…")
            : pickLoomText(
                locale,
                "正在编写网页布局与交互代码…",
                "Authoring webpage layout & interactions…",
              ),
        );

        let html = "";
        let usedSurgicalPatch = false;
        let surgicalPatchCount = 0;
        let resolvedImageUrls: string[] = [];
        let resolvedVideoUrls: string[] = [];
        let styleAnchorForPolish: string | undefined;
        let effectiveMediaRefsForPolish: readonly string[] = [];
        let notifyCanvasV1Persisted: (() => void) | undefined;

        if (deps.runtime && runModelForPolish) {
          const artifactFormatForPatch = format === "presentation" ? "presentation" : "webpage";
          const trySurgicalPatchHere = Boolean(
            existingHtml?.trim() &&
              !process.env.VITEST &&
              !upstreamProcessState?.hasAnyUserModification &&
              !upstreamFigma?.sourceIsFigmaSnapshot &&
              shouldUseSurgicalPatch({
                existingContent: existingHtml,
                prompt: effectivePrompt,
                ...(requestedTargetSelector ? { targetSelector: requestedTargetSelector } : {}),
                format: artifactFormatForPatch,
              }),
          );
          if (trySurgicalPatchHere && existingHtml) {
            const patchResult = await runSurgicalArtifactPatch({
              runtime: deps.runtime,
              runModel: runModelForPolish,
              botId: isBotAgent ? cleanAgent : "canvas-card",
              spaceId: actor.spaceId,
              userId: actor.userId,
              format: artifactFormatForPatch,
              cardId: effectiveCardId || outputPath,
              existingContent: existingHtml,
              prompt: effectivePrompt,
              ...(requestedTargetSelector ? { targetSelector: requestedTargetSelector } : {}),
              projectConstitutionBlock,
              designSystemMarkdown: designSystem?.markdown,
              referenceCraftChecklist,
              workspacePath,
              modelSeesImages: true,
              referenceImages,
            }).catch((err) => ({
              content: null,
              usedSurgicalPatch: false,
              appliedCount: 0,
              preservedExistingImageUrls: [] as readonly string[],
              failureReason: err instanceof Error ? err.message : String(err),
            }));
            if (patchResult.content) {
              usedSurgicalPatch = patchResult.usedSurgicalPatch;
              surgicalPatchCount = patchResult.appliedCount;
              html =
                format === "html"
                  ? (
                      await postProcessGeneratedWebpageHtml(patchResult.content, {
                        designSystemText: designSystem?.markdown,
                        track: htmlTrack,
                      }).catch(() => ({ html: patchResult.content! }))
                    ).html
                  : patchResult.content;
            } else {
              // Hard safety barrier: NEVER silently redraw the whole webpage/PPT when a targeted edit fails.
              if (!sourcePath && existingHtml) {
                preservedExistingFileOnFailure = true;
              }
              throw new Error(
                pickLoomText(
                  locale,
                  `局部精准修改未能定位目标代码（${patchResult.failureReason ?? "未匹配目标片段"}），已保留原稿不做任何改动。请重新选中目标元素或说明具体页码后重试；若要整份重画请明确说「推倒重做」。`,
                  `Targeted edit could not match the target block (${patchResult.failureReason ?? "no match"}). Original file preserved untouched; please re-select the target element or explicitly ask to redesign from scratch.`,
                ),
              );
            }
          }
          if (!html) {
            const streamResult = await runStreamingHtmlArtifactGeneration({
              runtime: deps.runtime,
              runModel: runModelForPolish,
              botId: isBotAgent ? cleanAgent : "canvas-card",
              spaceId: actor.spaceId,
              userId: actor.userId,
              format: format === "presentation" ? "presentation" : "webpage",
              title: effectiveTitle,
              prompt: effectivePrompt,
              builtPrompt: wrappedPrompt,
              designSystemMarkdown: designSystem?.markdown,
              referenceCraftBrief,
              webpageTrack: htmlTrack,
              referenceTurnImages: referenceImages,
              allowVisionInput: true,
              styleReferenceCandidate,
              ...(canvasPersonalVisualAssets.length > 0
                ? { personalVisualAssets: canvasPersonalVisualAssets }
                : {}),
              mediaCapabilities,
              effectiveMediaTier,
              resolvedImages: earlyResolvedImages,
              ...(deckContext?.earlyImageSpecs.length
                ? { pendingImageSpecs: deckContext.earlyImageSpecs }
                : {}),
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
              enableStreamSlotsInTests: deps.enableStreamSlotsInTests,
              ...(deps.mediaService
                ? {
                    mediaHost: {
                      mediaService: deps.mediaService,
                      mediaReady: deps.mediaReady,
                      scopedKey: compositeKey,
                      agentId: cleanAgent,
                      projectId: resolvedProjectId,
                      writeFile: (args) => canvasStore.writeFile(args),
                      resolveSafeFilePath: (rel) =>
                        canvasStore.resolveSafeFilePath(compositeKey, rel),
                    },
                  }
                : {}),
              onStreamPreview: ({ html: previewHtml, statusText }) => {
                receivedStreamFrame = true;
                clearTimeout(timer1);
                clearTimeout(timer2);
                liveState.streamHtml = previewHtml;
                liveState.revision += 1;
                updateProgress("generating", statusText);
              },
              onImageSlotReady: ({ slot, url }) => {
                liveState.streamImageSlots[slot] = url;
                liveState.revision += 1;
              },
            });

            if (deckContext) {
              await deckContext.earlyImagePromise;
            }
            html =
              deckContext && earlyResolvedImages.size > 0 && deckContext.earlyImageSpecs.length > 0
                ? injectResolvedImageSlotsIntoHtml(
                    streamResult.html,
                    earlyResolvedImages,
                    deckContext.earlyImageSpecs,
                  )
                : streamResult.html;
            let resolveCanvasV1Persisted: (() => void) | undefined;
            const canvasV1PersistedPromise = new Promise<void>((resolve) => {
              resolveCanvasV1Persisted = resolve;
            });
            notifyCanvasV1Persisted = resolveCanvasV1Persisted;
            if (
              format === "html" &&
              deps.mediaService &&
              effectiveMediaTier === "full-media" &&
              !process.env.VITEST
            ) {
              const videoHydration = await hydrateDeclaredVideoSlotsForL4({
                html,
                mediaService: deps.mediaService,
                mediaReady: deps.mediaReady,
                mediaCapabilities,
                effectiveMediaTier,
                scopedKey: compositeKey,
                agentId: cleanAgent,
                projectId: resolvedProjectId,
                designSystemMarkdown: designSystem?.markdown,
                styleAnchor: streamResult.refinedMediaDna.styleAnchor,
                encodeFileUrl: encodeWorkspaceFileUrl,
                resolveSafeFilePath: (rel) => canvasStore.resolveSafeFilePath(compositeKey, rel),
                initialWaitBudgetMs: 0,
                readyToBackfill: canvasV1PersistedPromise,
                onLateVideoReady: async (lateVideo) => {
                  try {
                    const current = await canvasStore.readTextFile(compositeKey, outputPath);
                    if (!current.content.trim()) return;
                    const updated = injectResolvedVideoSlotsIntoHtml(
                      current.content,
                      new Map([[lateVideo.slot, lateVideo]]),
                      [{ slot: lateVideo.slot, prompt: lateVideo.prompt, role: lateVideo.role }],
                    );
                    if (updated !== current.content) {
                      await canvasStore.writeFile({
                        agentId: compositeKey,
                        path: outputPath,
                        text: updated,
                      });
                      liveState.revision += 1;
                    }
                  } catch {
                    // Non-blocking background backfill
                  }
                },
              });
              html = videoHydration.html;
              resolvedVideoUrls = videoHydration.resolvedVideos.flatMap((v) => [
                v.url,
                ...(v.posterUrl ? [v.posterUrl] : []),
              ]);
            }
            resolvedImageUrls = [
              ...new Set([
                ...earlyResolvedImages.values(),
                ...streamResult.resolvedImages.values(),
              ]),
            ];
            styleAnchorForPolish = streamResult.refinedMediaDna.styleAnchor;
            effectiveMediaRefsForPolish = streamResult.effectiveMediaImageRefs;
          }
        } else {
          // Compatibility fallback for isolated unit tests that only mock `runPersonalAssetPrompt`.
          const runner = deps.runPersonalAssetPrompt!;
          const rawOutput = await runner(
            { userId: actor.userId, spaceId: actor.spaceId },
            wrappedPrompt,
            imagePaths.length > 0 ? imagePaths : undefined,
            {
              agentId: isBotAgent ? cleanAgent : undefined,
              executionMode: isBotAgent ? "agent" : "model",
              maxTokens: format === "presentation" ? 16_000 : 12_000,
            },
          );

          const rawHtml = extractGeneratedHtml(rawOutput);
          if (!rawHtml) {
            throw new Error(
              pickLoomText(
                locale,
                "AI 未返回有效的 HTML 页面内容，请重试",
                "AI did not return valid HTML content; please retry",
              ),
            );
          }

          html =
            format === "html"
              ? (
                  await postProcessGeneratedWebpageHtml(rawHtml, {
                    designSystemText: designSystem?.markdown,
                    track: htmlTrack,
                  })
                ).html
              : rawHtml;
        }

        // Step A: Immediately write interactive v1 HTML, unlock the canvas card, and mark job succeeded
        // so the user sees the real rendered webpage in seconds (ZERO blocking on visual QA/polish!).
        updateProgress(
          "saving",
          pickLoomText(
            locale,
            "正在保存页面并刷新画布预览…",
            "Saving page and refreshing canvas preview…",
          ),
        );
        await canvasStore.writeFile({
          agentId: compositeKey,
          path: outputPath,
          text: html,
        });
        notifyCanvasV1Persisted?.();

        let v1VersionSnapshot: LoomCanvasRecord | undefined;
        let v1VersionId: string | undefined;
        if (effectiveCardId) {
          try {
            const v1Record = await recordArtifactVersion(canvasStore, compositeKey, {
              cardId: effectiveCardId,
              targetPath: outputPath,
              content: html,
              source: usedSurgicalPatch ? "surgical-patch" : existingHtml ? "rewrite" : "initial",
              label: usedSurgicalPatch
                ? `局部精修 (${surgicalPatchCount} 处)`
                : existingHtml
                  ? "重新生成"
                  : "初始生成",
            });
            v1VersionId = v1Record.id;
            v1VersionSnapshot = toCanvasVersionSnapshot(v1Record) as unknown as LoomCanvasRecord;
          } catch {
            // Non-blocking: version snapshot write never fails delivery.
          }
        }

        const slopWarnings =
          format === "html" && isPostGenQaEnabled("artifactVisual") ? auditAiSlopSignals(html) : [];

        // Authoritative sync of matching generating cards in canvas-state.json with optimistic-concurrency
        // retry so concurrent canvas drags/edits or tab reloads never leave a card stuck in "running".
        try {
          const targetProjectId = resolvedProjectId || "default";
          const stamped = await stampTargetLastGeneratedInputsHash({
            canvasStore,
            agentKey: compositeKey,
            projectId: targetProjectId,
            targetCardId: effectiveCardId,
          }).catch(() => null);
          const syncResult = await patchCanvasArtifactNodeTerminalState({
            canvasStore,
            compositeKey,
            projectId: targetProjectId,
            outputPath,
            cardId: effectiveCardId,
            status: "succeeded",
            versionSnapshot: v1VersionSnapshot,
            versionId: v1VersionId,
            maxAttempts: 3,
          });
          if (syncResult.mutated && syncResult.revision !== undefined) {
            liveState.canvasSyncRevision = syncResult.revision;
            liveState.revision += 1;
          } else if (stamped?.mutated) {
            liveState.canvasSyncRevision = stamped.revision;
            liveState.revision += 1;
          }
        } catch {
          // Non-fatal: GET /canvas/state also reconciles stale running nodes against the job ledger.
        }

        const shouldRunAsyncPolish = Boolean(
          !usedSurgicalPatch &&
            (deps.runAsyncPolishOverride ||
              (isPostGenQaEnabled("artifactVisual") &&
                deps.runtime &&
                runModelForPolish &&
                !process.env.VITEST)),
        );
        // Clear heavy streaming HTML buffer once v1 is on disk; keep polish state if async polish runs.
        liveState.streamHtml = undefined;
        if (shouldRunAsyncPolish) {
          liveState.polishPhase = "working";
          liveState.polishDetail = pickLoomText(
            locale,
            "正在视觉自检…",
            "Running visual quality check…",
          );
          liveState.revision += 1;
        }

        const current = jobs.get(jobId);
        if (current) {
          const auditDetail =
            slopWarnings.length > 0
              ? pickLoomText(
                  locale,
                  `（视觉质检提示 ${slopWarnings.length} 项：${slopWarnings
                    .slice(0, 3)
                    .map((w) => w.code)
                    .join("、")}）`,
                  ` (${slopWarnings.length} visual QA note(s): ${slopWarnings
                    .slice(0, 3)
                    .map((w) => w.code)
                    .join(", ")})`,
                )
              : "";
          jobs.set(jobId, {
            ...current,
            status: "succeeded",
            phase: "done",
            detail: `${pickLoomText(locale, "已生成并写入画布", "Generated and written to canvas")}${auditDetail}`,
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }

        // Step B: Truly Non-Blocking Background Visual QA & 1-Pass Surgical Polish.
        // The job is ALREADY "succeeded" and the user is interacting with v1; if polish finds defects,
        // it writes v2 seamlessly and flags `polishRevised = true` for hot-swap refresh.
        if (shouldRunAsyncPolish) {
          const initialHtml = html;
          const polishModel = runModelForPolish;
          const polishRuntime = deps.runtime;
          void (async () => {
            try {
              const onPolishPhase = (phase: "auditing" | "polishing") => {
                liveState.polishPhase = "working";
                liveState.polishDetail =
                  phase === "polishing"
                    ? pickLoomText(locale, "正在自动精修细节…", "Polishing visual details…")
                    : pickLoomText(locale, "正在视觉自检…", "Running visual quality check…");
                liveState.revision += 1;
              };
              const loopResult = deps.runAsyncPolishOverride
                ? await deps.runAsyncPolishOverride({
                    html: initialHtml,
                    onPhase: onPolishPhase,
                  })
                : await auditAndPolishRenderedArtifact({
                    runtime: polishRuntime!,
                    runModel: polishModel!,
                    botId: isBotAgent ? cleanAgent : "canvas-card",
                    spaceId: actor.spaceId,
                    userId: actor.userId,
                    format: format === "presentation" ? "presentation" : "webpage",
                    html: initialHtml,
                    title: effectiveTitle,
                    userPrompt: effectivePrompt,
                    ...(slideOutline ? { slideOutline } : {}),
                    ...(deckContext?.deckMode
                      ? { deckMode: slideOutline?.mode ?? deckContext.deckMode }
                      : {}),
                    cardId: effectiveCardId,
                    projectId: resolvedProjectId,
                    workspacePath,
                    designSystemName: designSystem?.name,
                    designSystemMarkdown: designSystem?.markdown,
                    ...(designSystem?.depth ? { designSystemDepth: designSystem.depth } : {}),
                    ...(l1HtmlEntry?.route.isAppUi
                      ? {
                          qaProfile: {
                            route: existingHtml?.trim()
                              ? ("app-edit-patch" as const)
                              : ("app-ui" as const),
                            preserveNativeMotion: false,
                            verifyReferenceFidelity: true,
                            sectionOnly: false,
                            isAppUi: true,
                            appViewport: l1HtmlEntry.route.appViewport,
                          },
                        }
                      : {}),
                    webpageTrack: htmlTrack,
                    ...(referenceFidelityTarget ? { referenceFidelityTarget } : {}),
                    ...(referenceCraftChecklist ? { referenceCraftChecklist } : {}),
                    ...(format === "presentation" &&
                    deckContext &&
                    deckContext.styleAnchorImages.length > 0
                      ? { referenceImages: deckContext.styleAnchorImages.slice(0, 2) }
                      : designSystem?.depth !== "full" && referenceImages.length > 0
                        ? { referenceImages: referenceImages.slice(0, 2) }
                        : {}),
                    ...(resolvedImageUrls.length > 0 || resolvedVideoUrls.length > 0
                      ? {
                          embeddedAssetUrls: [
                            ...new Set([...resolvedImageUrls, ...resolvedVideoUrls]),
                          ],
                        }
                      : {}),
                    ...((format === "html" || format === "presentation") &&
                    deps.mediaService &&
                    mediaCapabilities.hasImage
                      ? {
                          imageStyleAnchor: styleAnchorForPolish,
                          generateImage: async (req) => {
                            try {
                              await deps.mediaReady;
                              const task = await deps.mediaService!.generate({
                                agentId: compositeKey,
                                surface: "image",
                                prompt: req.prompt,
                                aspect: req.aspectRatio,
                                ...(effectiveMediaRefsForPolish.length > 0
                                  ? { images: effectiveMediaRefsForPolish }
                                  : {}),
                                projectId: resolvedProjectId,
                              });
                              const done = await deps.mediaService!.waitForTask(task.taskId, 0);
                              if (done.status === "done" && done.file?.name) {
                                return { url: encodeWorkspaceFileUrl(cleanAgent, done.file.name) };
                              }
                            } catch {
                              // Non-blocking
                            }
                            return null;
                          },
                        }
                      : {}),
                    onPhase: onPolishPhase,
                  });

              if (loopResult.repaired && loopResult.html !== initialHtml) {
                await canvasStore.writeFile({
                  agentId: compositeKey,
                  path: outputPath,
                  text: loopResult.html,
                });
                const fixCount = Math.max(1, loopResult.defectCount);
                if (effectiveCardId) {
                  try {
                    const v2Record = await recordArtifactVersion(canvasStore, compositeKey, {
                      cardId: effectiveCardId,
                      targetPath: outputPath,
                      content: loopResult.html,
                      source: "auto-polish",
                      label: "视觉自动精修",
                      summary: `自动优化 ${fixCount} 处视觉细节`,
                      fixedCount: fixCount,
                    });
                    const v2Snap = toCanvasVersionSnapshot(v2Record) as unknown as LoomCanvasRecord;
                    const targetProjectId = resolvedProjectId || "default";
                    const snap = await canvasStore.getCanvasState(compositeKey, targetProjectId);
                    const state = snap.state ?? {};
                    const basicNodes = Array.isArray(state.workbenchBasicNodes)
                      ? state.workbenchBasicNodes
                      : [];
                    let mutatedV2 = false;
                    const nextBasicNodes = basicNodes.map((node) => {
                      if (!isPlainObject(node) || node.id !== effectiveCardId) return node;
                      mutatedV2 = true;
                      const prevHistory = Array.isArray(node.resultHistory)
                        ? node.resultHistory.filter((item) => isPlainObject(item))
                        : [];
                      return {
                        ...node,
                        resultHistory: [
                          ...prevHistory.filter((item) => item.id !== v2Record.id),
                          v2Snap,
                        ].slice(-20),
                        activeVersionId: v2Record.id,
                      };
                    });
                    if (mutatedV2) {
                      const patched = await canvasStore.patchCanvasState({
                        agentId: compositeKey,
                        projectId: targetProjectId,
                        changes: {
                          workbenchBasicNodes:
                            nextBasicNodes as LoomCanvasRecord["workbenchBasicNodes"],
                        },
                        base: state,
                        expectedRevision: snap.revision,
                      });
                      liveState.canvasSyncRevision = patched.revision;
                    }
                  } catch {
                    // Non-blocking: polished HTML is already on disk.
                  }
                }
                liveState.polishPhase = "done";
                liveState.polishRevised = true;
                liveState.polishDetail = pickLoomText(
                  locale,
                  `已自动精修 ${fixCount} 处细节`,
                  `Auto-polished ${fixCount} visual detail(s)`,
                );
                liveState.revision += 1;
              } else {
                liveState.polishPhase = "clear";
                liveState.polishDetail = undefined;
                liveState.revision += 1;
              }
            } catch {
              liveState.polishPhase = "clear";
              liveState.polishDetail = undefined;
              liveState.revision += 1;
            } finally {
              scheduleLiveStreamCleanup(jobId);
            }
          })();
        } else {
          scheduleLiveStreamCleanup(jobId);
        }
      } catch (error) {
        liveState.streamHtml = undefined;
        liveState.polishPhase = "clear";
        liveState.revision += 1;
        scheduleLiveStreamCleanup(jobId);
        const failureMessage =
          error instanceof Error
            ? error.message
            : pickLoomText(
                locale,
                "后台生成失败，请重试",
                "Background generation failed; please retry",
              );
        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "failed",
            phase: "failed",
            error: failureMessage,
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
        try {
          const failSync = await patchCanvasArtifactNodeTerminalState({
            canvasStore,
            compositeKey,
            projectId: settledProjectId,
            outputPath,
            cardId: settledCardId,
            status: preservedExistingFileOnFailure ? "succeeded" : "failed",
            ...(preservedExistingFileOnFailure ? {} : { error: failureMessage }),
            maxAttempts: 3,
          });
          if (failSync.mutated && failSync.revision !== undefined) {
            liveState.canvasSyncRevision = failSync.revision;
            liveState.revision += 1;
          }
        } catch {
          // Non-fatal: GET /canvas/state also reconciles stale running nodes against the job ledger.
        }
      } finally {
        clearTimeout(timer1);
        clearTimeout(timer2);
        if (tmpDir) {
          try {
            rmSync(tmpDir, { recursive: true, force: true });
          } catch {
            // Ignore temp file cleanup failure.
          }
        }
      }
    })();

    return c.json({ job: toPublicJob(initial, locale, liveState) }, 202);
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-artifact/jobs/:jobId", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: pickLoomText(locale, "任务不存在", "Job not found") }, 404);
    }
    return c.json({ job: toPublicJob(record, locale, liveStreams.get(jobId)) });
  });

  app.post(
    "/api/loom/agents/:agentId/canvas/generate-artifact/jobs/:jobId/pause-after-plan",
    async (c) => {
      const actor = await deps.sessionActor(c.req.raw);
      if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
      const locale = resolveRequestLocale(c.req.raw.headers);
      const cleanAgent = sanitizeSegment(c.req.param("agentId"));
      if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const jobId = c.req.param("jobId");
      const record = jobs.get(jobId);
      if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
        return c.json({ error: pickLoomText(locale, "任务不存在", "Job not found") }, 404);
      }
      const live = liveStreams.get(jobId);
      if (
        record.status !== "running" ||
        record.phase !== "planning" ||
        !live ||
        live.streamingStarted
      ) {
        return c.json({ ok: false, reason: "already_generating" }, 409);
      }
      live.stopAfterPlan = true;
      live.revision += 1;
      jobs.set(jobId, {
        ...record,
        detail: pickLoomText(
          locale,
          "将在蓝图就绪后暂停等待你确认…",
          "Will pause once blueprint is ready…",
        ),
        updatedAt: new Date().toISOString(),
      });
      return c.json({ ok: true, stopAfterPlan: true });
    },
  );
}
