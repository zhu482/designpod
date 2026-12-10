import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { DesignSystemAsset } from "@loom/contracts/design-system";
import type { LoomLocale } from "@loom/engine";
import { pickLoomText, resolveRequestLocale } from "@loom/engine";
import { readConfirmedLoomBotHabitsPrompt } from "@loom/engine/bot-habits";
import { resolveUpstreamDesignSystemFromCanvasState } from "@loom/engine/canvas-context";
import { LoomCanvasStore } from "@loom/engine/canvas-store";
import { LoomDesignSystemStore } from "@loom/engine/design-system";
import type { LoomMediaService } from "@loom/engine/media/media-service";
import type {
  HydratedInspirationReference,
  LoomMediaCapabilities,
  WebDesignReferenceResolution,
} from "@loom/engine/web-design";
import {
  auditAiSlopSignals,
  hydrateInspirationReferences,
  postProcessGeneratedWebpageHtml,
  retrieveWebDesignReference,
} from "@loom/engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@opendesignbot/adapter-kit";
import {
  buildLoomArtifactPrompt,
  detectLoomMediaCapabilities,
  encodeWorkspaceFileUrl,
  ensureDesignSystemCardLinkedOnCanvas,
  extractGeneratedArtifactHtml,
  runStreamingHtmlArtifactGeneration,
  selectAutoDesignSystemForArtifact,
} from "@opendesignbot/adapters/loom-artifact-engine";
import {
  auditAndPolishRenderedArtifact,
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
} from "@opendesignbot/adapters/loom-design-loop";
import type { Actor } from "@opendesignbot/contracts";
import type { Hono } from "hono";

const RESTART_ERROR_ZH = "后台服务已重启，请点击重新生成";
const RESTART_ERROR_EN = "Background service restarted; please click to regenerate";

export type LoomCanvasArtifactFormat = "html" | "presentation";
export type LoomCanvasArtifactJobStatus = "running" | "succeeded" | "failed";
export type LoomCanvasArtifactJobPhase = "planning" | "generating" | "saving" | "done" | "failed";
export type LoomCanvasArtifactPolishPhase = "working" | "done" | "clear";

export interface LoomCanvasArtifactJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly format: LoomCanvasArtifactFormat;
  readonly outputPath: string;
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
}

export interface MountLoomCanvasArtifactJobRoutesDeps {
  readonly dataDir: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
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
  /** Test-only hook to exercise stream-driven image slots under Vitest. */
  readonly enableStreamSlotsInTests?: boolean;
  /** Test-only hook to exercise non-blocking background visual polish under Vitest. */
  readonly runAsyncPolishOverride?: (input: {
    html: string;
    onPhase: (phase: "auditing" | "polishing") => void;
  }) => Promise<{ repaired: boolean; html: string; defectCount: number }>;
}

const MAX_STORED_JOBS = 120;
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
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
  };
  preResolvedRef?: WebDesignReferenceResolution;
  hydratedRefs?: readonly HydratedInspirationReference[];
  projectConstitutionBlock?: string;
  habitsPrompt?: string;
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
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
    ...(input.habitsPrompt ? { habitsPrompt: input.habitsPrompt } : {}),
    ...(input.designSystem
      ? {
          designSystem: {
            name: input.designSystem.name,
            markdown: input.designSystem.markdown,
          },
          ...(input.designSystem.hasCoverReference ? { designSystemHasCoverImage: true } : {}),
        }
      : {}),
    ...(input.preResolvedRef ? { preResolvedRef: input.preResolvedRef } : {}),
    ...(input.hydratedRefs ? { hydratedRefs: input.hydratedRefs } : {}),
    ...(input.existingHtml ? { existingContent: input.existingHtml } : {}),
    ...(input.mediaCapabilities ? { mediaCapabilities: input.mediaCapabilities } : {}),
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
        normalizedStatus === "succeeded" ? "done" : "failed";
      jobs.set(entry.id, {
        id: entry.id,
        ownerKey: entry.ownerKey,
        agentId: typeof entry.agentId === "string" ? entry.agentId : "default",
        format,
        outputPath: entry.outputPath,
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

export function mountLoomCanvasArtifactJobRoutes(
  app: Hono,
  deps: MountLoomCanvasArtifactJobRoutesDeps,
): void {
  const workspacesRoot = resolve(deps.dataDir, "loom-workspaces");
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const canvasStore = new LoomCanvasStore((compositeKey: string): string | null => {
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
    const requestedUpstreamCardIds = Array.isArray(body.upstreamCardIds)
      ? body.upstreamCardIds
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .map((v) => v.trim())
          .slice(0, 12)
      : [];
    const requestedTitle =
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined;
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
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
    try {
      if (rawImages.length > 0) {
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

    const initial: LoomCanvasArtifactJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      format,
      outputPath,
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
    };
    jobs.set(jobId, initial);
    liveStreams.set(jobId, liveState);
    persistJobsToDisk(storePath, jobs);

    const updateProgress = (phase: LoomCanvasArtifactJobPhase, detail: string) => {
      const current = jobs.get(jobId);
      if (!current || current.status !== "running") return;
      jobs.set(jobId, {
        ...current,
        phase,
        detail,
        updatedAt: new Date().toISOString(),
      });
    };

    void (async () => {
      let receivedStreamFrame = false;
      const timer1 = setTimeout(() => {
        if (receivedStreamFrame) return;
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
        if (receivedStreamFrame) return;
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

        let resolvedProjectId = requestedProjectId;
        if (!resolvedProjectId) {
          try {
            const listed = await canvasStore.listProjects(compositeKey);
            resolvedProjectId = listed.activeProjectId || "default";
          } catch {
            resolvedProjectId = "default";
          }
        }
        const effectiveCardId = requestedCardId || outputPath;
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
        let designSystemId = explicitDesignSystemId;
        if (!designSystemId && (effectiveCardId || requestedUpstreamCardIds.length > 0)) {
          try {
            const canvasSnap = await canvasStore.getCanvasState(compositeKey, resolvedProjectId);
            const inherited = resolveUpstreamDesignSystemFromCanvasState(canvasSnap.state, [
              effectiveCardId,
              ...requestedUpstreamCardIds,
            ]);
            if (inherited?.designSystemId) {
              designSystemId = inherited.designSystemId;
            }
          } catch {
            // Non-fatal: fall through to semantic auto-match if canvas read fails.
          }
        }

        let designSystem:
          | {
              readonly id?: string;
              readonly name: string;
              readonly markdown: string;
              readonly tokensCss?: string;
              readonly hasCoverReference?: boolean;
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
            const asset = await dsStore.getWithMirror(designSystemId);
            if (asset?.markdown?.trim()) {
              designSystemAsset = asset;
              dsCoverPath = await resolveDesignSystemCover(asset.coverImageUrl);
              designSystem = {
                id: asset.id,
                name: asset.name,
                markdown: asset.markdown,
                tokensCss: asset.tokensCss,
                hasCoverReference: Boolean(dsCoverPath),
              };
            }
          } catch {
            // Non-fatal: proceed without bound design system if store read fails.
          }
        }

        const habitsPrompt = isBotAgent
          ? readConfirmedLoomBotHabitsPrompt(deps.dataDir, cleanSpace, cleanAgent, {
              types: format === "presentation" ? ["slides"] : ["webpage", "image"],
              includeVisualBoards: format === "html",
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

        // Auto-match DESIGN.md for webpage/presentation ONLY for this card (never locked project-wide)
        const preResolvedRef = retrieveWebDesignReference({
          prompt,
          title: effectiveTitle,
          dataDir: deps.dataDir,
          spaceId: cleanSpace,
          explicitDesignSystem: designSystem,
        });
        if (!designSystem) {
          try {
            const pickedDs = await selectAutoDesignSystemForArtifact({
              dataDir: deps.dataDir,
              spaceId: cleanSpace,
              prompt,
              title: effectiveTitle,
              track: preResolvedRef.track,
              format: format === "presentation" ? "presentation" : "webpage",
              preferredMatchedId: preResolvedRef.matchedDesignSystem?.id,
              runtime: deps.runtime,
              runModel: runModelForPolish,
              botId: isBotAgent ? cleanAgent : "canvas-card",
              userId: actor.userId,
            });
            if (pickedDs?.id) {
              const autoAsset = await dsStore.getWithMirror(pickedDs.id);
              if (autoAsset?.markdown?.trim()) {
                designSystemAsset = autoAsset;
                dsCoverPath = await resolveDesignSystemCover(autoAsset.coverImageUrl);
                designSystem = {
                  id: autoAsset.id,
                  name: autoAsset.name,
                  markdown: autoAsset.markdown,
                  tokensCss: autoAsset.tokensCss,
                  hasCoverReference: Boolean(dsCoverPath),
                };
              }
            }
          } catch {
            // Non-fatal: proceed cleanly with preset tokens + L1 refs
          }
        }

        // Materialize the applied Design System card onto the canvas FIRST (deduplicated by
        // designSystemId) and link an explicit edge `DesignSystem -> TargetCard`, replacing any
        // stale edge from another Design System card when the user switched systems.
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
        // Match chat engine: never block generation startup with live URL scraping unless cache is empty.
        const hydratedRefs =
          format === "html" &&
          preResolvedRef &&
          preResolvedRef.inspirationRefs.length > 0 &&
          !process.env.VITEST
            ? await hydrateInspirationReferences(preResolvedRef.inspirationRefs, {
                dataDir: deps.dataDir,
                maxRefs: 1,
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
        const htmlTrack = format === "html" ? preResolvedRef?.track : undefined;
        const wrappedPrompt = buildBackgroundArtifactPrompt({
          prompt,
          format,
          outputPath,
          title: effectiveTitle,
          dataDir: deps.dataDir,
          spaceId: cleanSpace,
          existingHtml,
          ...(format === "html" ? { preResolvedRef, hydratedRefs } : {}),
          ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
          ...(designSystem ? { designSystem } : {}),
          ...(habitsPrompt ? { habitsPrompt } : {}),
          mediaCapabilities,
        });

        // Preload reference images into memory once so both streaming & async polish can use them
        // even after `tmpDir` is cleaned up.
        const referenceImages = loadReferenceImagesFromPaths(imagePaths, 4);
        const styleReferenceCandidate =
          (dsCoverPath ? loadReferenceImagesFromPaths([dsCoverPath], 1)[0] : undefined) ??
          referenceImages[0];

        let html: string;
        let resolvedImageUrls: string[] = [];
        let styleAnchorForPolish: string | undefined;
        let effectiveMediaRefsForPolish: readonly string[] = [];

        if (deps.runtime && runModelForPolish) {

          const streamResult = await runStreamingHtmlArtifactGeneration({
            runtime: deps.runtime,
            runModel: runModelForPolish,
            botId: isBotAgent ? cleanAgent : "canvas-card",
            spaceId: actor.spaceId,
            userId: actor.userId,
            format: format === "presentation" ? "presentation" : "webpage",
            title: effectiveTitle,
            prompt,
            builtPrompt: wrappedPrompt,
            designSystemMarkdown: designSystem?.markdown,
            webpageTrack: htmlTrack,
            referenceTurnImages: referenceImages,
            allowVisionInput: true,
            styleReferenceCandidate,
            mediaCapabilities,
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

          html = streamResult.html;
          resolvedImageUrls = [...streamResult.resolvedImages.values()];
          styleAnchorForPolish = streamResult.refinedMediaDna.styleAnchor;
          effectiveMediaRefsForPolish = streamResult.effectiveMediaImageRefs;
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

        const slopWarnings = format === "html" ? auditAiSlopSignals(html) : [];

        // Best-effort sync of matching generating cards in canvas-state.json so closing/refreshing
        // the browser tab while generation is in flight never leaves the card stuck in "generating".
        try {
          const targetProjectId = resolvedProjectId || "default";
          const snap = await canvasStore.getCanvasState(compositeKey, targetProjectId);
          const state = snap.state ?? {};
          const basicNodes = Array.isArray(state.workbenchBasicNodes)
            ? state.workbenchBasicNodes
            : [];
          let mutated = false;
          const nextBasicNodes = basicNodes.map((node) => {
            if (!isPlainObject(node)) return node;
            const nodePath =
              typeof node.projectFilePath === "string" ? node.projectFilePath.trim() : "";
            const gen = isPlainObject(node.generation) ? node.generation : null;
            if (
              nodePath === outputPath &&
              (gen?.status === "generating" || gen?.status === "running")
            ) {
              mutated = true;
              return {
                ...node,
                generation: {
                  ...gen,
                  status: "ready",
                  updatedAt: Date.now(),
                },
              };
            }
            return node;
          });
          if (mutated) {
            await canvasStore.patchCanvasState({
              agentId: compositeKey,
              projectId: targetProjectId,
              changes: { workbenchBasicNodes: nextBasicNodes },
              base: state,
              expectedRevision: snap.revision,
            });
          }
        } catch {
          // Non-fatal: frontend polling also reconciles on next load.
        }

        const shouldRunAsyncPolish = Boolean(
          deps.runAsyncPolishOverride || (deps.runtime && runModelForPolish && !process.env.VITEST),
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
                    userPrompt: prompt,
                    cardId: effectiveCardId,
                    projectId: resolvedProjectId,
                    workspacePath,
                    designSystemName: designSystem?.name,
                    designSystemMarkdown: designSystem?.markdown,
                    webpageTrack: htmlTrack,
                    ...(referenceImages.length > 0
                      ? { referenceImages: referenceImages.slice(0, 2) }
                      : {}),
                    ...(resolvedImageUrls.length > 0
                      ? { embeddedAssetUrls: resolvedImageUrls }
                      : {}),
                    ...(format === "html" && deps.mediaService && mediaCapabilities.hasImage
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
        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "failed",
            phase: "failed",
            error:
              error instanceof Error
                ? error.message
                : pickLoomText(
                    locale,
                    "后台生成失败，请重试",
                    "Background generation failed; please retry",
                  ),
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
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
}
