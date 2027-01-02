import { AsyncLocalStorage } from "node:async_hooks";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { Readable } from "node:stream";
import type {
  AgentRunModel,
  AgentRuntime,
  JobPublisher,
  RealtimeFanout,
  SecretStore,
} from "@designpod/adapter-kit";
import type { McpStdioPolicy } from "@designpod/adapters";
import {
  agentCli,
  clearWarmAcpPool,
  createLoomSpeechBridge,
  LOOM_CANVAS_REVISION_TOPIC,
  prewarmAcpAgent,
  resolveInheritedMediaCredentials,
  WebSocketServer,
} from "@designpod/adapters";
import {
  createWorkflowCanonicalArtifactBridge,
  deliverWorkflowOriginEvent,
  loadChatTraceForDistillation,
} from "@designpod/adapters/loom-workflow-callback";
import {
  composeSlideDualPreview,
  composeVisualContactSheet,
  extractDominantColors,
} from "@designpod/adapters/visual-contact-sheet";
import { computeMoodboardPlacement } from "@designpod/canvas-contracts/canvas-layout";
import type { DailyReportKind } from "@designpod/canvas-contracts/inspiration";
import {
  isDailyReportKind,
  isVisualSubjectMode,
  parseGalleryColors,
} from "@designpod/canvas-contracts/inspiration";
import type {
  LoomCanvasRecord,
  LoomCliActionKind,
  LoomCliConfigSaveInput,
  LoomMediaConfigSaveInput,
  LoomMediaGenerateInput,
  LoomMediaTestInput,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetKind,
  LoomPersonalAssetPatchInput,
  LoomProjectMetaPatchInput,
} from "@designpod/canvas-contracts/ipc";
import type { LibraryGraphLineageData } from "@designpod/canvas-contracts/library";
import {
  inferPersonalAssetKind,
  isPersonalAssetPendingAutoSummary,
  personalAssetThumbnailCacheKey,
  personalAssetThumbnailFileName,
} from "@designpod/canvas-contracts/library";
import type {
  LoomNotificationChannelCreateInput,
  LoomNotificationChannelUpdateInput,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowCreateInput,
  LoomWorkflowRun,
  LoomWorkflowRunOrigin,
  LoomWorkflowRunStartInput,
  LoomWorkflowSummary,
  LoomWorkflowUpdateInput,
} from "@designpod/canvas-contracts/workflow-graph";
import type { Actor } from "@designpod/contracts";
import {
  SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX,
  WORKFLOW_COPILOT_SPAWN_KEY,
} from "@designpod/contracts";
import type { CuratedAppCatalogEntry } from "@designpod/core";
import { setRuntimeCuratedAppCatalog } from "@designpod/core";
import { compileMarkdownToWhiteboardJson } from "@designpod/core/diagram";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import { createRepos, runAsSystem, runAsTenant } from "@designpod/db";
import { bestEffort } from "@designpod/logging";
import type { LoomLocale } from "@designpod/studio-engine";
import {
  isLoomVisualGalleryEnabled,
  pickLoomText,
  resolveLoomGalleryMirrorUrl,
  resolveRequestLocale,
} from "@designpod/studio-engine";
import { LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import { exportHtmlOrMarkdownToPdf } from "@designpod/studio-engine/artifact-export";
import {
  listArtifactVersions,
  restoreArtifactVersion,
} from "@designpod/studio-engine/artifact-versions";
import {
  createAssistantsMirror,
  localizeAssistantItem,
} from "@designpod/studio-engine/assistants-mirror";
import { getSharedLoomBrowserService } from "@designpod/studio-engine/browser/agent-browser-service";
import { listProjectSummaries } from "@designpod/studio-engine/canvas-context";
import { LoomCanvasStore, LoomPathForbiddenError } from "@designpod/studio-engine/canvas-store";
import {
  isLoomCliProviderId,
  LoomCliRuntimeManager,
} from "@designpod/studio-engine/cli-runtime-manager";
import { createCuratedAppsMirror } from "@designpod/studio-engine/curated-apps-mirror";
import type {
  ExtractDesignSystemResult,
  LoomDesignSystemStore,
} from "@designpod/studio-engine/design-system";
import { extractDesignSystemAsset } from "@designpod/studio-engine/design-system";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import {
  CloudAestheticSearchClient,
  configureCloudSearchSwrDiskCache,
} from "@designpod/studio-engine/inspiration/cloud-search-client";
import { isValidReportDate } from "@designpod/studio-engine/inspiration/daily-report/report";
import {
  LoomInspirationImageNotFoundError,
  LoomInspirationService,
} from "@designpod/studio-engine/inspiration/inspiration-service";
import {
  cleanupLoomNotificationChannelReferences,
  cleanupLoomWorkflowReferences,
  readLoomBotDisabledSkillsSync,
  readLoomSpaceBotSkillsSync,
  writeLoomBotDisabledSkillsSync,
} from "@designpod/studio-engine/lifecycle-cleanup";
import { probeLocalModelServers } from "@designpod/studio-engine/local-model-probe";
import type { LoomMediaSecretCipher } from "@designpod/studio-engine/media/config-store";
import { createLocalCliMediaAdapter } from "@designpod/studio-engine/media/local-cli-adapter";
import { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetAnalysisService } from "@designpod/studio-engine/personal-asset-analysis";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import {
  ChromeUnavailableError,
  CodeVideoValidationError,
  collectHyperframesDependencyPaths,
  renderCodeAnimationToVideo,
} from "@designpod/studio-engine/video/code-video-renderer";
import type { StartVideoExportInput } from "@designpod/studio-engine/video-export";
import {
  FfmpegUnavailableError,
  LoomVideoExportManager,
  VideoExportBusyError,
  VideoExportValidationError,
} from "@designpod/studio-engine/video-export";
import { inlineLocalHtmlAssets } from "@designpod/studio-engine/web-design/inline-html-assets";
import type { ThumbnailRenderPriority } from "@designpod/studio-engine/web-design/render-html-thumbnail";
import {
  disposeThumbnailWorkers,
  renderHtmlThumbnailsToBuffers,
} from "@designpod/studio-engine/web-design/render-html-thumbnail";
import {
  createRemoteApprovalToken,
  renderRemoteApprovalHtml,
  verifyRemoteApprovalToken,
} from "@designpod/studio-engine/workflows/remote-approval-token";
import type { WorkflowDistillResult } from "@designpod/studio-engine/workflows/workflow-distiller";
import {
  distillWorkflowFromCanvas,
  distillWorkflowFromChatTrace,
} from "@designpod/studio-engine/workflows/workflow-distiller";
import { matchWorkflowsByIntent } from "@designpod/studio-engine/workflows/workflow-match";
import type {
  LoomWorkflowRunner,
  LoomWorkflowRunnerDeps,
} from "@designpod/studio-engine/workflows/workflow-runner";
import { collectWorkflowLineageFromStore } from "@designpod/studio-engine/workflows/workflow-runner";
import { createLoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner-factory";
import { LoomWorkflowScheduler } from "@designpod/studio-engine/workflows/workflow-scheduler";
import {
  LoomWorkflowError,
  LoomWorkflowStore,
} from "@designpod/studio-engine/workflows/workflow-store";
import { readWorkspaceMediaOverrides } from "@designpod/studio-engine/workspace-settings-reader";
import type { Context, Hono } from "hono";
import { requestBodyLimit } from "../http/request-body-limit.js";
import {
  ensurePreinstalledFigmaMcp,
  PREINSTALLED_FIGMA_MCP_ENDPOINT,
} from "../integrations/figma-mcp-preinstall.js";
import { createPluginMarketplaceMirror } from "../integrations/plugin-marketplace-mirror.js";
import { mountLoomAppCliRoutes } from "./loom-app-cli-routes.js";
import { mountLoomBotHabitsRoutes } from "./loom-bot-habits-routes.js";
import { mountLoomBrowserRoutes } from "./loom-browser-routes.js";
import {
  listRecentCanvasArtifactPrompts,
  reconcileStaleCanvasArtifactNodes,
} from "./loom-canvas-artifact-jobs.js";
import { LoomCanvasCollabHub } from "./loom-canvas-collab.js";
import { executeCanvasTextGeneration } from "./loom-canvas-text-jobs.js";
import { mountLoomDesignSystemRoutes } from "./loom-design-system-routes.js";
import { mountLoomExternalDocRoutes } from "./loom-external-doc-routes.js";
import { LoomFigmaTokenStore, mountLoomFigmaRoutes } from "./loom-figma-routes.js";
import type { LoomLocalShareManager } from "./loom-local-share.js";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "./loom-notification-channels.js";
import { createOfficialSkillsMirror } from "./loom-official-skills-mirror.js";
import { getPdfInfo, renderPdfPage } from "./loom-pdf-renderer.js";
import {
  collectWorkspaceStorageSnapshot,
  formatWorkspacePersonalityPrompt,
  invalidateWorkspaceStorageCache,
  LoomWorkspaceSettingsStore,
  mergePersonalityIntoInstructions,
} from "./loom-workspace-settings.js";
import { PersonalAssetLineageCache } from "./personal-asset-lineage-cache.js";

export interface MountLoomRoutesDeps {
  readonly dataDir: string;
  readonly encryptionKey: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  /** Authorizes local CLI / host-share mutations; defaults to deployment owners only. */
  readonly canManageLocalCli?: (actor: Actor) => boolean | Promise<boolean>;
  readonly prisma?: PrismaClient;
  readonly secrets?: Pick<SecretStore, "load"> & Partial<Pick<SecretStore, "put">>;
  readonly events?: ThreadEvents;
  readonly realtime?: Pick<RealtimeFanout, "publish" | "subscribe">;
  readonly jobs?: Pick<JobPublisher, "enqueue">;
  readonly mcpStdioPolicy?: McpStdioPolicy;
  readonly mcpAllowPrivateEndpoint?: boolean;
  readonly cliManager?: LoomCliRuntimeManager;
  readonly stopBotRun?: (
    scope: { userId: string; spaceId: string },
    input: { runId?: string; botId?: string },
  ) => Promise<boolean>;
  readonly isWorkflowModelAvailable?: (
    scope: { userId: string; spaceId: string },
    provider: string,
    modelId: string,
  ) => Promise<boolean>;
  readonly runPersonalAssetPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "off" | "low" | "medium" | "high" | undefined;
      maxTokens?: number | undefined;
      timeoutMs?: number | undefined;
      signal?: AbortSignal | undefined;
    },
  ) => Promise<string>;
  readonly runtime?: AgentRuntime;
  readonly resolveWorkflowModel?: (input: {
    userId: string;
    spaceId: string;
    botId?: string | undefined;
    requestedModel?: string | undefined;
  }) => Promise<AgentRunModel>;
  readonly generateWorkflowMedia?: LoomWorkflowRunnerDeps["generateMedia"];
  readonly deliverWorkflowChannelMessage?: LoomWorkflowRunnerDeps["deliverChannelMessage"];
  readonly sendWorkflowWebhook?: LoomWorkflowRunnerDeps["sendWebhook"];
  readonly notificationFetch?: typeof fetch;
  readonly localShare?: LoomLocalShareManager;
}

export interface MountedLoomHandles {
  readonly close: () => void;
  /** Shared engine data directory for workspace settings and derived artifacts. */
  readonly engineDataRoot: string;
  /** Shared canvas state store so background API jobs trigger live WebSocket revision pushes. */
  readonly canvasStore: LoomCanvasStore;
  /** Handles HTTP upgrade requests for real-time Loom canvas collaboration sockets. Returns true if claimed. */
  readonly handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
  /** Shared media generation service for canvas artifact streaming image slots. */
  readonly mediaService: LoomMediaService;
  /** Resolves once the shared media service has initialized its provider config. */
  readonly mediaReady: Promise<void>;
  /** Shared inspiration service for PPT slides anchors & dataviz structure references. */
  readonly inspirationService: LoomInspirationService;
  /** Shared per-space personal asset library store (reuses process SQLite handles). */
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  /** Shared per-space DESIGN.md store (reuses process store instances). */
  readonly getDesignSystemStore: (spaceId: string) => LoomDesignSystemStore;
  /** Shared per-space workflow definition & run store (reuses process SQLite handles). */
  readonly getWorkflowStore: (spaceId: string) => LoomWorkflowStore;
  /** Starts a workflow run using the full-capability API WorkflowRunner (shared by routines and MCP). */
  readonly startWorkflowRun: (input: {
    spaceId: string;
    userId: string;
    workflowId: string;
    triggerInput?: string;
    agentId?: string;
    origin?: LoomWorkflowRunOrigin;
    locale?: LoomLocale;
  }) => { id: string; workflowName: string } | null;
  /** Cancels an active workflow run through the shared API WorkflowRunner. */
  readonly cancelWorkflowRun: (spaceId: string, runId: string) => LoomWorkflowRun | null;
  /** Extracts a v4 DESIGN.md from a public URL using the shared multimodal prompt runner when available. */
  readonly extractDesignSystem: (input: {
    spaceId: string;
    userId: string;
    url: string;
    name?: string | undefined;
    captureMode?: "quick" | "deep" | undefined;
    locale?: LoomLocale | undefined;
  }) => Promise<ExtractDesignSystemResult>;
  /** Lists workflows with an active `schedule` trigger in the given space (reuses cached store). */
  readonly listScheduledWorkflows: (spaceId: string) => LoomWorkflowSummary[];
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
};

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function createAesSecretCipher(encryptionKey: string): LoomMediaSecretCipher {
  const key = createHash("sha256")
    .update(encryptionKey || "odb-loom-dev-key")
    .digest();
  return {
    canPersist: () => true,
    encrypt: (plaintext: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, encrypted]);
    },
    decrypt: (payload: Buffer) => {
      if (payload.length < 28) throw new Error("Invalid encrypted secret payload");
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const body = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    },
  };
}

function inferMimeType(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function mapLoomErrorStatus(error: unknown): 400 | 403 | 404 | 500 {
  if (error instanceof LoomPathForbiddenError) return 403;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return 404;
  if (error instanceof Error) {
    if (/找不到|不存在|not found|does not exist/i.test(error.message)) return 404;
    if (
      /不能为空|无效|不能删除|至少需要保留|cannot be empty|invalid|cannot delete|at least one/i.test(
        error.message,
      )
    ) {
      return 400;
    }
  }
  return 500;
}

function jsonError(c: Context, error: unknown, fallbackStatus?: 400 | 401 | 403 | 404 | 409 | 500) {
  const status = fallbackStatus ?? mapLoomErrorStatus(error);
  const message = error instanceof Error ? error.message : String(error);
  return c.json({ ok: false, error: message }, status);
}

export function createLoomCliRuntimeManager(options: {
  dataDir: string;
  encryptionKey: string;
}): LoomCliRuntimeManager {
  const engineDataRoot = resolve(options.dataDir, "loom-engine");
  mkdirSync(engineDataRoot, { recursive: true });
  return new LoomCliRuntimeManager({
    configFilePath: join(engineDataRoot, "loom-cli-config.json"),
    cipher: createAesSecretCipher(options.encryptionKey),
  });
}

export function mountLoomRoutes(app: Hono, deps: MountLoomRoutesDeps): MountedLoomHandles {
  const workspacesRoot = resolve(deps.dataDir, "loom-workspaces");
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const ensuredWorkspaceDirs = new Set<string>();
  const resolveCompositeWorkspace = (compositeKey: string): string | null => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const spaceKey = sanitizeSegment(compositeKey.slice(0, sep));
    const agentKey = sanitizeSegment(compositeKey.slice(sep + 2));
    if (!spaceKey || !agentKey) return null;
    const dir = join(workspacesRoot, spaceKey, agentKey);
    if (!ensuredWorkspaceDirs.has(dir)) {
      mkdirSync(dir, { recursive: true });
      ensuredWorkspaceDirs.add(dir);
    }
    return dir;
  };

  // Lightweight slow-request telemetry for /api/loom/* (dev & non-test) so regressions surface immediately.
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    const SLOW_LOOM_REQUEST_MS = 200;
    app.use("/api/loom/*", async (c, next) => {
      const start = performance.now();
      await next();
      const ct = c.res.headers.get("content-type") ?? "";
      if (ct.includes("text/event-stream")) return;
      const elapsed = performance.now() - start;
      if (elapsed >= SLOW_LOOM_REQUEST_MS) {
        console.warn(
          `[loom-slow] ${c.req.method} ${c.req.path} -> ${c.res.status} (${elapsed.toFixed(0)}ms)`,
        );
      }
    });
  }

  const canvasStore = new LoomCanvasStore(resolveCompositeWorkspace);
  const videoExportManager = new LoomVideoExportManager({ canvasStore });
  const cipher = createAesSecretCipher(deps.encryptionKey);
  const figmaTokens = new LoomFigmaTokenStore(engineDataRoot, cipher, undefined, {
    resolveSpaceOwnerUserIds: async (spaceId) => {
      if (!deps.prisma) return [];
      const owners = await runAsSystem("resolve space figma owners", () =>
        deps.prisma!.spaceMember.findMany({
          where: { spaceId, role: "owner" },
          orderBy: { createdAt: "asc" },
          select: { userId: true },
        }),
      );
      return owners.map((row) => row.userId);
    },
  });
  const appCliManager = new LoomAppCliManager({ dataDir: deps.dataDir });
  const notificationChannelStore = new LoomNotificationChannelStore(engineDataRoot, cipher);
  const cliManager =
    deps.cliManager ??
    new LoomCliRuntimeManager({
      configFilePath: join(engineDataRoot, "loom-cli-config.json"),
      cipher,
    });
  const mediaActorUserIdStorage = new AsyncLocalStorage<string>();
  const speechBridge = createLoomSpeechBridge({
    prisma: deps.prisma,
    secrets: deps.secrets,
    dataDir: deps.dataDir,
    allowPrivateEndpoint: deps.mcpAllowPrivateEndpoint,
    resolveUserId: () => mediaActorUserIdStorage.getStore(),
  });
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore, {
    // The canvas write can precede the final task receipt. Wake readers after both commits.
    onImageSettled: (agentId, projectId) => {
      bestEffort(
        "loom.media.onImageSettled",
        canvasStore
          .getCanvasRevision(agentId, projectId)
          .then((revision) => broadcastCanvasRevision({ agentId, projectId, revision })),
      );
    },
    cliAdapter: createLocalCliMediaAdapter({
      dataDir: deps.dataDir,
      resolveProviderEnv: async (providerId) =>
        providerId === "codex"
          ? cliManager.getResolvedEnvForProvider("codex")
          : providerId === "grok-cli"
            ? cliManager.getResolvedEnvForProvider("grok")
            : cliManager.getResolvedEnvForProvider(providerId),
    }),
    speechBridge,
    resolveSpaceMediaOverrides: (spaceId) => readWorkspaceMediaOverrides(deps.dataDir, spaceId),
    resolveExternalCredentials: () =>
      resolveInheritedMediaCredentials(
        deps.prisma,
        deps.secrets,
        deps.dataDir,
        mediaActorUserIdStorage.getStore(),
      ),
  });
  const mediaReady = mediaService.init().catch(() => undefined);

  const repoResourcesDir = resolve(import.meta.dirname, "../../../../resources");
  const cwdResourcesDir = resolve(process.cwd(), "resources");
  const resourcesDir = existsSync(join(repoResourcesDir, "inspiration"))
    ? repoResourcesDir
    : existsSync(join(cwdResourcesDir, "inspiration"))
      ? cwdResourcesDir
      : repoResourcesDir;
  const inspirationService = new LoomInspirationService(engineDataRoot, { resourcesDir });
  const pluginMarketplaceMirror = createPluginMarketplaceMirror({ dataDir: deps.dataDir });
  const officialSkillsMirror = createOfficialSkillsMirror({ dataDir: deps.dataDir });
  const assistantsMirror = createAssistantsMirror({ dataDir: deps.dataDir });
  const curatedAppsMirror = createCuratedAppsMirror({ dataDir: deps.dataDir });
  bestEffort(
    "loom.curatedApps.warm",
    curatedAppsMirror.loadCatalog().then((snapshot) => {
      if (snapshot?.items.length) {
        setRuntimeCuratedAppCatalog(snapshot.items as readonly CuratedAppCatalogEntry[]);
      }
    }),
  );
  const dailyReportActorStorage = new AsyncLocalStorage<{ userId: string; spaceId: string }>();
  if (deps.runPersonalAssetPrompt) {
    inspirationService.setLlmPrompt(async (prompt) => {
      const actorCtx = dailyReportActorStorage.getStore();
      if (!actorCtx) {
        throw new Error("Missing actor context for daily report LLM synthesis");
      }
      return deps.runPersonalAssetPrompt!(actorCtx, prompt, undefined, {
        maxTokens: 2048,
      });
    });
  }
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    inspirationService.startDailyReportScheduler();
  }

  const personalAssetStores = new Map<string, LoomPersonalAssetStore>();
  const personalAssetAnalyzers = new Map<string, LoomPersonalAssetAnalysisService>();
  const personalAssetLineageCache = new PersonalAssetLineageCache();
  const latestSpaceActorUserId = new Map<string, string>();
  let onPersonalAssetAnalyzedHook: ((spaceId: string, projectId?: string) => void) | null = null;
  const getPersonalAssetStore = (spaceId: string): LoomPersonalAssetStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = personalAssetStores.get(key);
    if (!store) {
      store = new LoomPersonalAssetStore(join(engineDataRoot, "personal-assets", key));
      personalAssetStores.set(key, store);
    }
    return store;
  };
  const notifyPersonalAssetsChanged = (spaceId: string) => {
    const publish = deps.events?.publishSpaceChange;
    if (!publish) return;
    void bestEffort("publish personal assets space change", publish(spaceId, "personalAssets"));
  };
  const getPersonalAssetAnalyzer = (spaceId: string): LoomPersonalAssetAnalysisService | null => {
    if (!deps.runPersonalAssetPrompt) return null;
    const key = sanitizeSegment(spaceId) ?? "default";
    let analyzer = personalAssetAnalyzers.get(key);
    if (!analyzer) {
      const store = getPersonalAssetStore(spaceId);
      analyzer = new LoomPersonalAssetAnalysisService({
        store,
        onChanged: () => notifyPersonalAssetsChanged(spaceId),
        onAssetAnalyzed: (asset) => {
          onPersonalAssetAnalyzedHook?.(spaceId, asset.source?.projectId);
        },
        composeContactSheet: composeVisualContactSheet,
        extractPalette: extractDominantColors,
        renderVisualPreview: async (asset, payload) => {
          // 1. Reuse existing rendered thumbnail on disk if already captured.
          const thumbDir = personalAssetThumbDir(spaceId);
          for (const candidate of personalAssetThumbCandidates(asset)) {
            const existing = await readFile(join(thumbDir, candidate)).catch(() => null);
            if (existing && existing.byteLength > 0) {
              return { bytes: existing, mime: "image/jpeg" };
            }
          }
          // 2. Render HTML webpage hero or PPT cover+slide2 dual preview in headless browser.
          if (process.env.VITEST || process.env.NODE_ENV === "test") return null;
          const isHtml =
            payload.mime.toLowerCase().includes("html") || /\.html?$/i.test(payload.filename);
          if (!isHtml) return null;
          const html = payload.bytes.toString("utf8");
          const isPresentation = asset.kind === "slides";
          const rendered = await renderHtmlThumbnailsToBuffers(html, {
            absPath: join(engineDataRoot, "personal-assets", key, payload.filename),
            workspaceDir: join(engineDataRoot, "personal-assets", key),
            isPresentation,
            captureSecondSlide: isPresentation,
            priority: "low",
          });
          if (isPresentation && rendered.hero && rendered.secondSlide) {
            const dual = await composeSlideDualPreview(rendered.hero, rendered.secondSlide);
            if (dual) return { bytes: dual, mime: "image/jpeg" };
          }
          if (rendered.hero && rendered.hero.byteLength > 0) {
            return { bytes: rendered.hero, mime: "image/jpeg" };
          }
          return null;
        },
        runPrompt: async (prompt, imagePaths) => {
          const userId = await resolveActorUserIdForSpace(spaceId);
          if (!userId) throw new Error("Missing actor userId for personal asset analysis");
          return deps.runPersonalAssetPrompt!({ userId, spaceId }, prompt, imagePaths, {
            reasoning: "off",
          });
        },
      });
      analyzer.start();
      personalAssetAnalyzers.set(key, analyzer);
    }
    return analyzer;
  };

  const LOOM_WORKFLOW_CANCEL_TOPIC = "loom:workflow-cancel";
  const MAX_WORKFLOW_WEBHOOK_BODY_BYTES = 1024 * 1024;
  const workflowStores = new Map<string, LoomWorkflowStore>();
  const workflowRunners = new Map<string, LoomWorkflowRunner>();
  const workflowWebhookSpaceCache = new Map<string, { spaceKey: string; workflowId: string }>();
  const workflowLocaleStorage = new AsyncLocalStorage<LoomLocale>();
  const getWorkflowLocale = (): LoomLocale => workflowLocaleStorage.getStore() ?? "zh-CN";
  const notifyWorkflowsChanged = (spaceId: string) => {
    const publish = deps.events?.publishSpaceChange;
    if (!publish) return;
    void bestEffort("publish loom workflows space change", publish(spaceId, "loomWorkflows"));
  };
  const getWorkflowStore = (spaceId: string): LoomWorkflowStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = workflowStores.get(key);
    if (!store) {
      store = new LoomWorkflowStore(join(engineDataRoot, "workflows", key), {
        cipher,
        onChanged: () => notifyWorkflowsChanged(spaceId),
      });
      workflowStores.set(key, store);
    }
    return store;
  };
  const workflowErrorStatus = (
    error: unknown,
    fallback: 400 | 404 | 500 = 400,
  ): 400 | 404 | 409 | 500 => {
    if (error instanceof LoomWorkflowError) {
      if (error.kind === "NOT_FOUND") return 404;
      if (error.kind === "CONFLICT") return 409;
      return 400;
    }
    return fallback;
  };
  const timingSafeStringEqual = (a: string, b: string): boolean => {
    const digestA = createHash("sha256").update(a, "utf8").digest();
    const digestB = createHash("sha256").update(b, "utf8").digest();
    return timingSafeEqual(digestA, digestB);
  };
  const verifyWorkflowWebhookSecret = (
    c: Context,
    rawBody: string,
    expectedSecret: string,
    parsedBody: unknown,
    allowBodySecret: boolean,
  ): "ok" | "missing" | "invalid" => {
    const sigHeader =
      c.req.header("x-loom-webhook-signature")?.trim() ||
      c.req.header("x-hub-signature-256")?.trim();
    if (sigHeader) {
      const normalized = sigHeader.startsWith("sha256=") ? sigHeader.slice(7).trim() : sigHeader;
      const expectedHex = createHmac("sha256", expectedSecret)
        .update(rawBody, "utf8")
        .digest("hex");
      return timingSafeStringEqual(normalized.toLowerCase(), expectedHex.toLowerCase())
        ? "ok"
        : "invalid";
    }
    const authHeader = c.req.header("authorization")?.trim();
    const bearer =
      authHeader && /^bearer\s+/i.test(authHeader)
        ? authHeader.replace(/^bearer\s+/i, "").trim()
        : "";
    const headerSecret = c.req.header("x-loom-webhook-secret")?.trim() || "";
    const bodySecret =
      allowBodySecret && isPlainObject(parsedBody) && typeof parsedBody.secret === "string"
        ? parsedBody.secret.trim()
        : "";
    const provided = bearer || headerSecret || bodySecret;
    if (!provided) return "missing";
    return timingSafeStringEqual(provided, expectedSecret) ? "ok" : "invalid";
  };
  const resolveWebhookTarget = (
    webhookId: string,
  ): { spaceKey: string; workflowId: string; store: LoomWorkflowStore } | null => {
    const cached = workflowWebhookSpaceCache.get(webhookId);
    if (cached) {
      const store = getWorkflowStore(cached.spaceKey);
      const found = store.findWorkflowByWebhookId(webhookId);
      if (found) {
        return { spaceKey: cached.spaceKey, workflowId: found.workflowId, store };
      }
      workflowWebhookSpaceCache.delete(webhookId);
    }
    for (const [spaceKey, store] of workflowStores.entries()) {
      const found = store.findWorkflowByWebhookId(webhookId);
      if (found) {
        workflowWebhookSpaceCache.set(webhookId, { spaceKey, workflowId: found.workflowId });
        return { spaceKey, workflowId: found.workflowId, store };
      }
    }
    const workflowsRoot = join(engineDataRoot, "workflows");
    if (existsSync(workflowsRoot)) {
      for (const entry of readdirSync(workflowsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const spaceKey = entry.name;
        if (workflowStores.has(spaceKey)) continue;
        try {
          const store = getWorkflowStore(spaceKey);
          const found = store.findWorkflowByWebhookId(webhookId);
          if (found) {
            workflowWebhookSpaceCache.set(webhookId, { spaceKey, workflowId: found.workflowId });
            return { spaceKey, workflowId: found.workflowId, store };
          }
        } catch {
          // Skip unreadable space directory.
        }
      }
    }
    return null;
  };
  const resolveActorUserIdForSpace = async (spaceId: string): Promise<string | undefined> => {
    const key = sanitizeSegment(spaceId) ?? "default";
    const cached = latestSpaceActorUserId.get(key);
    if (cached) return cached;
    if (!deps.prisma) return undefined;
    try {
      const member = await runAsSystem("resolve space actor for scheduled workflow", () =>
        deps.prisma!.spaceMember.findFirst({
          where: { spaceId },
          orderBy: [{ createdAt: "asc" }],
          select: { userId: true },
        }),
      );
      if (member?.userId) {
        latestSpaceActorUserId.set(key, member.userId);
        return member.userId;
      }
    } catch {
      // Non-fatal fallback.
    }
    return undefined;
  };

  const getWorkflowRunner = (spaceId: string): LoomWorkflowRunner => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let runner = workflowRunners.get(key);
    if (!runner) {
      const store = getWorkflowStore(spaceId);
      const assetStore = getPersonalAssetStore(spaceId);
      runner = createLoomWorkflowRunner({
        dataDir: deps.dataDir,
        engineDataRoot,
        spaceId,
        spaceKey: key,
        store,
        assetStore,
        canvasStore,
        notificationChannelStore,
        mediaService,
        mediaReady,
        getLocale: getWorkflowLocale,
        compileWhiteboardJson: compileMarkdownToWhiteboardJson,
        runLlmPrompt: async (prompt, imagePaths, options) => {
          const userId = await resolveActorUserIdForSpace(spaceId);
          if (!userId || !deps.runPersonalAssetPrompt) {
            throw new Error(
              pickLoomText(
                getWorkflowLocale(),
                "未找到可用对话模型，请先在设置中连接模型。",
                "No available chat model found. Please connect a model in Settings first.",
              ),
            );
          }
          return deps.runPersonalAssetPrompt({ userId, spaceId }, prompt, imagePaths, options);
        },
        onAssetSaved: (savedLib) => {
          getPersonalAssetAnalyzer(spaceId)?.onAssetSaved(savedLib as never);
          notifyPersonalAssetsChanged(spaceId);
        },
        notificationFetch: deps.notificationFetch,
        onRunCancelled: (runId) => {
          if (!deps.realtime) return;
          void bestEffort(
            "publish loom workflow cancel",
            deps.realtime.publish(
              LOOM_WORKFLOW_CANCEL_TOPIC,
              JSON.stringify({ spaceKey: key, runId }),
            ),
          );
        },
        onRunEvent: (event) => {
          void deliverWorkflowOriginEvent(
            {
              spaceId,
              store,
              prisma: deps.prisma,
              events: deps.events,
              dataDir: deps.dataDir,
              encryptionKey: deps.encryptionKey,
              actorUserId: latestSpaceActorUserId.get(key),
              locale: getWorkflowLocale(),
            },
            event,
          );
        },
        ...(deps.generateWorkflowMedia
          ? { generateMediaOverride: deps.generateWorkflowMedia }
          : {}),
        ...(deps.runtime && deps.resolveWorkflowModel && !deps.generateWorkflowMedia
          ? {
              generateCanonicalArtifact: createWorkflowCanonicalArtifactBridge({
                dataDir: deps.dataDir,
                spaceId,
                runtime: deps.runtime,
                resolveUserId: () => resolveActorUserIdForSpace(spaceId),
                resolveRunModel: deps.resolveWorkflowModel,
                getLocale: getWorkflowLocale,
              }),
            }
          : {}),
        ...(deps.deliverWorkflowChannelMessage
          ? { deliverChannelMessageOverride: deps.deliverWorkflowChannelMessage }
          : {}),
        ...(deps.sendWorkflowWebhook ? { sendWebhookOverride: deps.sendWorkflowWebhook } : {}),
      });
      workflowRunners.set(key, runner);
    }
    return runner;
  };

  const collabHub = new LoomCanvasCollabHub();
  const collabProfileCache = new Map<
    string,
    { name: string; email?: string; image?: string | null; cachedAt: number }
  >();
  const resolveCollabProfile = async (
    actor: Actor,
  ): Promise<{ name: string; email?: string; image?: string | null }> => {
    const cached = collabProfileCache.get(actor.userId);
    if (cached && Date.now() - cached.cachedAt < 5 * 60_000) {
      return cached;
    }
    if (deps.prisma) {
      try {
        const user = await runAsSystem("resolve canvas collaborator profile", () =>
          deps.prisma!.user.findUnique({
            where: { id: actor.userId },
            select: { name: true, email: true, image: true },
          }),
        );
        if (user) {
          const name =
            user.name?.trim() || user.email?.split("@")[0]?.trim() || actor.userId.slice(0, 8);
          const resolved = {
            name,
            ...(user.email ? { email: user.email } : {}),
            image: user.image ?? null,
            cachedAt: Date.now(),
          };
          if (collabProfileCache.size >= 500) {
            const oldestKey = collabProfileCache.keys().next().value;
            if (oldestKey) collabProfileCache.delete(oldestKey);
          }
          collabProfileCache.set(actor.userId, resolved);
          return resolved;
        }
      } catch {
        // Fallback gracefully when DB is unavailable in isolated tests.
      }
    }
    return { name: actor.userId.slice(0, 8) || "Member" };
  };

  const collabRoomKey = (scopedKey: string, projectId?: string | null): string =>
    `${scopedKey}::${projectId?.trim() || "default"}`;

  const broadcastCanvasRevision = (event: {
    agentId: string;
    projectId?: string;
    revision?: number;
    sourceClientId?: string;
  }) => {
    if (typeof event.revision !== "number" || !event.agentId) return;
    const roomKey = collabRoomKey(event.agentId, event.projectId);
    if (collabHub.getRoomMembers(roomKey).length === 0) return;
    const sepIdx = event.agentId.indexOf("::");
    const publicAgentId = sepIdx >= 0 ? event.agentId.slice(sepIdx + 2) : event.agentId;
    collabHub.broadcastRevision(roomKey, {
      agentId: publicAgentId,
      projectId: event.projectId ?? "default",
      revision: event.revision,
      ...(event.sourceClientId ? { sourceClientId: event.sourceClientId } : {}),
    });
  };

  // Unified L1 revision push: every canvas mutation (manual PATCH, AI image/video
  // completion, API artifact jobs, workflow updates, and cross-process Worker writes)
  // notifies online room peers in <100ms.
  canvasStore.onChanged(broadcastCanvasRevision);

  let collabClosed = false;
  let unsubscribeRealtimeCanvas: (() => Promise<void>) | undefined;
  let unsubscribeRealtimeWorkflowCancel: (() => Promise<void>) | undefined;
  if (deps.realtime) {
    void deps.realtime
      .subscribe(LOOM_CANVAS_REVISION_TOPIC, (payload) => {
        if (!payload || collabClosed) return;
        try {
          const parsed = JSON.parse(payload) as {
            agentId?: unknown;
            projectId?: unknown;
            revision?: unknown;
            sourceClientId?: unknown;
          };
          if (typeof parsed?.agentId !== "string" || typeof parsed.revision !== "number") return;
          broadcastCanvasRevision({
            agentId: parsed.agentId,
            ...(typeof parsed.projectId === "string" ? { projectId: parsed.projectId } : {}),
            revision: parsed.revision,
            ...(typeof parsed.sourceClientId === "string"
              ? { sourceClientId: parsed.sourceClientId }
              : {}),
          });
        } catch {
          // Ignore malformed cross-process revision payloads.
        }
      })
      .then((unsub) => {
        if (collabClosed) {
          void unsub().catch(() => undefined);
          return;
        }
        unsubscribeRealtimeCanvas = unsub;
      })
      .catch(() => undefined);

    void deps.realtime
      .subscribe(LOOM_WORKFLOW_CANCEL_TOPIC, (payload) => {
        if (!payload || collabClosed) return;
        try {
          const parsed = JSON.parse(payload) as { spaceKey?: unknown; runId?: unknown };
          if (typeof parsed?.runId !== "string") return;
          if (typeof parsed.spaceKey === "string") {
            workflowRunners.get(parsed.spaceKey)?.handleExternalCancel(parsed.runId);
          } else {
            for (const runner of workflowRunners.values()) {
              runner.handleExternalCancel(parsed.runId);
            }
          }
        } catch {
          // Ignore malformed cross-process workflow cancel payloads.
        }
      })
      .then((unsub) => {
        if (collabClosed) {
          void unsub().catch(() => undefined);
          return;
        }
        unsubscribeRealtimeWorkflowCancel = unsub;
      })
      .catch(() => undefined);
  }

  const requireActor = async (c: Context, spaceIdOverride?: string): Promise<Actor | null> => {
    const actor = await deps.sessionActor(c.req.raw, spaceIdOverride);
    return actor;
  };

  // Browser-initiated asset loads (<img>, <iframe>, <video>, <a>) cannot attach custom headers.
  // Accept an explicit space in the URL path or query string, then verify session membership.
  const requireBrowserSpaceActor = async (c: Context): Promise<Actor | null> => {
    const requestedSpaceId =
      c.req.param("spaceId")?.trim() ||
      c.req.header("x-odb-space-id")?.trim() ||
      c.req.query("spaceId")?.trim() ||
      undefined;
    return requireActor(c, requestedSpaceId);
  };

  const spaceScopedLoomPath = (c: Context, actor: Actor, tailPath: string): string => {
    if (c.req.header("x-odb-space-id")?.trim()) {
      return `/api/loom/spaces/${encodeURIComponent(actor.spaceId)}${tailPath}`;
    }
    return `/api/loom${tailPath}`;
  };

  const rewriteSpaceScopedHtmlRefs = (html: string, spaceId: string): string => {
    const prefix = `/api/loom/spaces/${encodeURIComponent(spaceId)}/files/`;
    return html
      .replaceAll("/api/loom/files/agent/", `${prefix}agent/`)
      .replaceAll("/api/loom/files/personal-asset/", `${prefix}personal-asset/`);
  };

  const canManageLocalCli = async (actor: Actor): Promise<boolean> =>
    deps.canManageLocalCli
      ? Boolean(await deps.canManageLocalCli(actor))
      : actor.isDeploymentOwner === true;

  const scopedAgentKey = (actor: Actor, rawAgentId: string): string | null => {
    const cleanAgent = sanitizeSegment(rawAgentId);
    const cleanSpace = sanitizeSegment(actor.spaceId);
    if (!cleanAgent || !cleanSpace) return null;
    return `${cleanSpace}::${cleanAgent}`;
  };

  // --- Projects ---
  const publishLoomProjectsChanged = (spaceId: string) => {
    void bestEffort(
      "loom.publishProjectsChange",
      deps.events?.publishSpaceChange?.(spaceId, "loomProjects"),
    );
  };

  app.get("/api/loom/agents/:agentId/projects", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const result = await canvasStore.listProjects(key, locale);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/projects", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const title = isPlainObject(body) && typeof body.title === "string" ? body.title : undefined;
      const project = await canvasStore.createProject(key, title, locale);
      publishLoomProjectsChanged(actor.spaceId);
      return c.json(project, 201);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/projects/select", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      const projectId =
        isPlainObject(body) && typeof body.projectId === "string" ? body.projectId : "";
      if (!projectId) return c.json({ ok: false, error: "projectId is required" }, 400);
      const result = await canvasStore.selectProject(key, projectId, locale);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/agents/:agentId/projects/:projectId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      const title = isPlainObject(body) && typeof body.title === "string" ? body.title : "";
      const project = await canvasStore.renameProject(key, c.req.param("projectId"), title, locale);
      publishLoomProjectsChanged(actor.spaceId);
      return c.json(project);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/agents/:agentId/projects/:projectId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const result = await canvasStore.deleteProject(key, c.req.param("projectId"), locale);
      publishLoomProjectsChanged(actor.spaceId);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Project Meta ---
  app.get("/api/loom/agents/:agentId/project-meta", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const meta = await canvasStore.getProjectMeta(key, projectId, locale);
      return c.json(meta);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/agents/:agentId/project-meta", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const { projectId, ...rest } = body;
      const patch = rest as Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">;
      const meta = await canvasStore.updateProjectMeta(
        key,
        typeof projectId === "string" && projectId ? projectId : undefined,
        patch,
        locale,
      );
      publishLoomProjectsChanged(actor.spaceId);
      return c.json(meta);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Canvas State ---
  app.get("/api/loom/agents/:agentId/canvas/state", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const agentId = c.req.param("agentId");
    const key = scopedAgentKey(actor, agentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const rawSnapshot = await canvasStore.getCanvasState(key, projectId);
      const snapshot = await reconcileStaleCanvasArtifactNodes({
        engineDataRoot,
        canvasStore,
        compositeKey: key,
        spaceId: actor.spaceId,
        agentId,
        projectId,
        snapshot: rawSnapshot,
      });
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/canvas/revision", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const projectId = c.req.query("projectId") || undefined;
      const revision = await canvasStore.getCanvasRevision(key, projectId);
      return c.json({ revision });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/canvas/generate-text", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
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

    const prompt = body.prompt.trim();
    const outputKind = body.outputKind === "storyboard" ? "storyboard" : "text";
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const cleanAgent = sanitizeSegment(c.req.param("agentId")) ?? "default";
    try {
      const content = await executeCanvasTextGeneration({
        engineDataRoot,
        actor,
        cleanAgent,
        locale,
        prompt,
        outputKind,
        rawImages,
        runPersonalAssetPrompt: deps.runPersonalAssetPrompt,
      });
      return c.json({ content });
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : pickLoomText(locale, "生成失败", "Generation failed"),
        },
        500,
      );
    }
  });

  app.patch("/api/loom/agents/:agentId/canvas/state", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const changes = (isPlainObject(body.changes) ? body.changes : {}) as LoomCanvasRecord;
      const base = (isPlainObject(body.base) ? body.base : {}) as LoomCanvasRecord;
      const expectedRevision =
        typeof body.expectedRevision === "number" ? body.expectedRevision : 0;
      const projectId =
        typeof body.projectId === "string" && body.projectId ? body.projectId : undefined;
      const sourceClientId =
        c.req.header("x-loom-client-id")?.trim() ||
        (typeof body.clientId === "string" ? body.clientId.trim() : "") ||
        undefined;
      const result = await canvasStore.patchCanvasState({
        agentId: key,
        projectId,
        changes,
        base,
        expectedRevision,
        sourceClientId,
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  const collabWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const rejectUpgrade = (socket: Duplex, status: number, text: string) => {
    try {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
    } catch {
      socket.destroy();
    }
  };

  const handleCollabUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const rawUrl = request.url ?? "";
    const parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    if (parsedUrl.pathname !== "/api/loom/canvas/collab/ws") return false;

    const rawAgentId = parsedUrl.searchParams.get("agentId")?.trim() || "";
    const projectId = parsedUrl.searchParams.get("projectId")?.trim() || "default";
    const rawClientId = parsedUrl.searchParams.get("clientId")?.trim() || "";
    const clientId = rawClientId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || randomUUID();
    const querySpaceId = parsedUrl.searchParams.get("spaceId")?.trim() || undefined;
    if (!rawAgentId) {
      rejectUpgrade(socket, 400, "Bad Request");
      return true;
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(request.headers)) {
      if (typeof v === "string") headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(", "));
    }
    const authReq = new Request(`http://127.0.0.1${rawUrl}`, { method: "GET", headers });

    void deps
      .sessionActor(authReq, querySpaceId)
      .then(async (actor) => {
        if (!actor) {
          rejectUpgrade(socket, 401, "Unauthorized");
          return;
        }
        const key = scopedAgentKey(actor, rawAgentId);
        if (!key) {
          rejectUpgrade(socket, 400, "Bad Request");
          return;
        }
        const profile = await resolveCollabProfile(actor);
        const roomKey = collabRoomKey(key, projectId);
        if (socket.destroyed) return;

        collabWss.handleUpgrade(request, socket, head, (ws) => {
          const leave = collabHub.join(
            roomKey,
            {
              clientId,
              userId: actor.userId,
              name: profile.name,
              ...(profile.email ? { email: profile.email } : {}),
              image: profile.image ?? null,
            },
            (event) => {
              if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify(event));
              }
            },
          );

          let alive = true;
          ws.on("pong", () => {
            alive = true;
          });
          const heartbeat = setInterval(() => {
            if (ws.readyState !== ws.OPEN) return;
            if (!alive) {
              ws.terminate();
              return;
            }
            alive = false;
            ws.ping();
          }, 20_000);

          ws.on("message", (raw) => {
            try {
              const text = typeof raw === "string" ? raw : raw.toString("utf8");
              const msg = JSON.parse(text) as {
                type?: unknown;
                selectedNodeIds?: unknown;
                editingNodeId?: unknown;
                x?: unknown;
                y?: unknown;
                visible?: unknown;
                active?: unknown;
                nodes?: unknown;
              };
              if (msg?.type === "presence") {
                const selectedNodeIds = Array.isArray(msg.selectedNodeIds)
                  ? msg.selectedNodeIds.filter((id): id is string => typeof id === "string")
                  : undefined;
                const editingNodeId =
                  typeof msg.editingNodeId === "string"
                    ? msg.editingNodeId
                    : msg.editingNodeId === null
                      ? null
                      : undefined;
                collabHub.updatePresence(
                  roomKey,
                  clientId,
                  {
                    selectedNodeIds,
                    editingNodeId,
                  },
                  actor.userId,
                );
              } else if (msg?.type === "cursor") {
                const visible = msg.visible !== false;
                collabHub.broadcastCursor(
                  roomKey,
                  clientId,
                  {
                    visible,
                    x: typeof msg.x === "number" ? msg.x : undefined,
                    y: typeof msg.y === "number" ? msg.y : undefined,
                  },
                  actor.userId,
                );
              } else if (msg?.type === "drag") {
                const active = Boolean(msg.active);
                const nodes = Array.isArray(msg.nodes)
                  ? msg.nodes.filter(
                      (item): item is { id: string; x: number; y: number } =>
                        Boolean(item) &&
                        typeof (item as { id?: unknown }).id === "string" &&
                        typeof (item as { x?: unknown }).x === "number" &&
                        typeof (item as { y?: unknown }).y === "number",
                    )
                  : undefined;
                collabHub.broadcastDrag(roomKey, clientId, { active, nodes }, actor.userId);
              }
            } catch {
              // Ignore malformed client frames.
            }
          });

          const cleanup = () => {
            clearInterval(heartbeat);
            leave();
          };
          ws.on("close", cleanup);
          ws.on("error", cleanup);
        });
      })
      .catch(() => {
        rejectUpgrade(socket, 500, "Internal Server Error");
      });

    return true;
  };

  // --- Real-Time Canvas Collaboration (L1 + L2 WebSocket channel) ---
  app.get("/api/loom/canvas/collab/ws", (c) => c.json({ error: "Upgrade required" }, 426));

  // --- Local-Only Share Mode (LAN IPv4 / Cloudflare Quick Tunnel) ---
  app.get("/api/loom/local-share/status", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const status = deps.localShare?.getStatus() ?? {
      enabled: false,
      mode: "lan" as const,
      activeOrigin: "",
      lanOrigin: null,
      tunnelOrigin: null,
      tunnelStatus: "idle" as const,
      tunnelAvailable: false,
      tunnelError: null,
    };
    return c.json({ ok: true, ...status });
  });

  app.post("/api/loom/local-share/mode", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only space or organization admins can change local share mode" },
        403,
      );
    }
    if (!deps.localShare || !deps.localShare.isEnabled()) {
      return c.json({ ok: false, error: "Local share mode is only available on localhost" }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const mode = isPlainObject(body) ? body.mode : null;
    if (mode !== "lan" && mode !== "tunnel") {
      return c.json({ ok: false, error: "Invalid mode; expected 'lan' or 'tunnel'" }, 400);
    }
    const status = await deps.localShare.setMode(mode);
    return c.json({ ok: true, ...status });
  });

  // --- Workspace Files API ---
  const decodeJpegDataUrl = (raw: unknown): Buffer | null => {
    if (typeof raw !== "string") return null;
    const match = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(raw.trim());
    if (!match?.[1]) return null;
    const buf = Buffer.from(match[1], "base64");
    if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) return null;
    return buf;
  };
  const inferThumbnailMime = (bytes: Uint8Array): string =>
    bytes.byteLength >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
      ? "image/png"
      : "image/jpeg";
  const inFlightThumbnailRenders = new Map<string, Promise<Buffer | null>>();
  const thumbnailPrewarmTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const isPresentationRelPath = (relPath: string): boolean => {
    const lower = relPath.toLowerCase();
    return (
      lower.startsWith("outputs/presentations/") ||
      /(?:^|\/)canvas-ppt-/i.test(lower) ||
      /\.(?:deck|slides)\.html?$/i.test(lower)
    );
  };

  const canonicalThumbVariantsForFile = (
    relPath: string,
    isPresentation?: boolean,
  ): readonly (string | undefined)[] => {
    if (isPresentation || isPresentationRelPath(relPath)) {
      return ["presentation", undefined];
    }
    return [undefined, "canvas-1440"];
  };

  const findCachedThumbnailFile = (
    relPath: string,
    mtimeMs: number,
    thumbNames: ReadonlySet<string>,
    isPresentation?: boolean,
  ): string | null => {
    for (const variant of canonicalThumbVariantsForFile(relPath, isPresentation)) {
      const candidate = canvasStore.getThumbnailFileName(relPath, mtimeMs, variant);
      if (thumbNames.has(candidate)) return candidate;
    }
    return null;
  };

  const renderAndCacheHtmlThumbnail = async (params: {
    key: string;
    relPath: string;
    absPath: string;
    mtimeMs: number;
    mode: "canvas" | "presentation" | "hero";
    viewportWidth: number;
    variant: string | undefined;
    priority?: ThumbnailRenderPriority;
    signal?: AbortSignal;
  }): Promise<Buffer | null> => {
    const fileName = canvasStore.getThumbnailFileName(
      params.relPath,
      params.mtimeMs,
      params.variant,
    );
    const existing = await canvasStore.readThumbnail(params.key, fileName);
    if (existing) return existing;

    const isPresentation = params.mode === "presentation" || isPresentationRelPath(params.relPath);
    const effectiveCanvasWidth =
      !isPresentation && params.mode === "hero" ? 1440 : params.viewportWidth;
    const canvasVariant = isPresentation ? "presentation" : `canvas-${effectiveCanvasWidth}`;
    const dedupeKey = `${params.key}::${params.relPath}::${Math.floor(params.mtimeMs)}::${
      isPresentation ? "presentation" : effectiveCanvasWidth
    }`;

    let pending = inFlightThumbnailRenders.get(dedupeKey);
    if (!pending) {
      pending = (async () => {
        const html = await readFile(params.absPath, "utf8");
        const rendered = await renderHtmlThumbnailsToBuffers(html, {
          absPath: params.absPath,
          workspaceDir: canvasStore.getAgentWorkspaceRoot(params.key),
          viewportWidth: isPresentation ? 1280 : effectiveCanvasWidth,
          fullPage: params.mode === "canvas",
          alsoFullPage: !isPresentation,
          isPresentation,
          priority: params.priority ?? "high",
          signal: params.signal,
        });

        if (isPresentation) {
          if (rendered.hero) {
            await canvasStore.writeThumbnail(
              params.key,
              params.relPath,
              params.mtimeMs,
              rendered.hero,
              "presentation",
            );
          }
          return rendered.hero;
        }

        await Promise.all([
          rendered.hero
            ? canvasStore.writeThumbnail(
                params.key,
                params.relPath,
                params.mtimeMs,
                rendered.hero,
                undefined,
              )
            : Promise.resolve(),
          rendered.canvas
            ? canvasStore.writeThumbnail(
                params.key,
                params.relPath,
                params.mtimeMs,
                rendered.canvas,
                canvasVariant,
              )
            : Promise.resolve(),
        ]);

        return params.mode === "canvas"
          ? (rendered.canvas ?? rendered.hero)
          : (rendered.hero ?? rendered.canvas);
      })().finally(() => {
        inFlightThumbnailRenders.delete(dedupeKey);
      });
      inFlightThumbnailRenders.set(dedupeKey, pending);
    }
    return pending;
  };

  const stopFilePrewarm =
    !process.env.VITEST && process.env.NODE_ENV !== "test"
      ? canvasStore.onFileWritten(
          ({ agentId: key, path: relPath, mtimeMs, skipThumbnailPrewarm }) => {
            if (
              skipThumbnailPrewarm ||
              !/\.html?$/i.test(relPath) ||
              relPath.startsWith(".loom/")
            ) {
              return;
            }
            const timerKey = `${key}::${relPath}`;
            const prev = thumbnailPrewarmTimers.get(timerKey);
            if (prev) clearTimeout(prev);
            const timer = setTimeout(() => {
              thumbnailPrewarmTimers.delete(timerKey);
              void (async () => {
                try {
                  const absPath = await canvasStore.resolveSafeFilePath(key, relPath);
                  const info = await stat(absPath);
                  if (!info.isFile()) return;
                  const latestMtime = info.mtimeMs || mtimeMs;
                  const isPresentation = isPresentationRelPath(relPath);
                  const mode = isPresentation ? "presentation" : "canvas";
                  const viewportWidth = isPresentation ? 1280 : 1440;
                  const variant = isPresentation ? "presentation" : "canvas-1440";
                  await renderAndCacheHtmlThumbnail({
                    key,
                    relPath,
                    absPath,
                    mtimeMs: latestMtime,
                    mode,
                    viewportWidth,
                    variant,
                    priority: "low",
                  });
                } catch {
                  // Best-effort background prewarm; on-demand request handles retries cleanly.
                }
              })();
            }, 300);
            thumbnailPrewarmTimers.set(timerKey, timer);
          },
        )
      : () => undefined;

  app.get("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawAgentId = c.req.param("agentId");
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const [files, thumbNames] = await Promise.all([
        canvasStore.listFiles(key),
        canvasStore.listThumbnailFileNames(key),
      ]);
      const encodedAgent = encodeURIComponent(rawAgentId);
      const enriched =
        thumbNames.size > 0
          ? files.map((file) => {
              const thumbFile = findCachedThumbnailFile(
                file.path,
                file.mtimeMs,
                thumbNames,
                file.isPresentation,
              );
              if (!thumbFile) return file;
              return {
                ...file,
                thumbnailUrl: spaceScopedLoomPath(
                  c,
                  actor,
                  `/agents/${encodedAgent}/thumbnails/${thumbFile}`,
                ),
              };
            })
          : files;
      return c.json({ files: enriched });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/thumbnails/prewarm", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawAgentId = c.req.param("agentId") ?? "";
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json().catch(() => null);
      const rawPaths =
        isPlainObject(body) && Array.isArray(body.paths)
          ? body.paths.filter(
              (entry): entry is string =>
                typeof entry === "string" && /\.html?$/i.test(entry.trim()),
            )
          : [];
      const checkOnly = isPlainObject(body) && body.checkOnly === true;
      const uniquePaths = Array.from(new Set(rawPaths.map((p) => p.trim()))).slice(0, 32);
      if (uniquePaths.length === 0) {
        return c.json({ ok: true, ready: {}, queued: [] });
      }
      const thumbNames = await canvasStore.listThumbnailFileNames(key);
      const encodedAgent = encodeURIComponent(rawAgentId);
      const ready: Record<string, string> = {};
      const queued: string[] = [];

      for (const relPath of uniquePaths) {
        try {
          const absPath = await canvasStore.resolveSafeFilePath(key, relPath);
          const info = await stat(absPath);
          if (!info.isFile()) continue;
          const cachedFile = findCachedThumbnailFile(relPath, info.mtimeMs, thumbNames);
          if (cachedFile) {
            ready[relPath] = spaceScopedLoomPath(
              c,
              actor,
              `/agents/${encodedAgent}/thumbnails/${cachedFile}`,
            );
            continue;
          }
          queued.push(relPath);
          if (!checkOnly) {
            const isPresentation = isPresentationRelPath(relPath);
            void renderAndCacheHtmlThumbnail({
              key,
              relPath,
              absPath,
              mtimeMs: info.mtimeMs,
              mode: isPresentation ? "presentation" : "canvas",
              viewportWidth: isPresentation ? 1280 : 1440,
              variant: isPresentation ? "presentation" : "canvas-1440",
              priority: "low",
            }).catch(() => undefined);
          }
        } catch {
          // Ignore invalid/missing paths in batch prewarm.
        }
      }
      return c.json({ ok: true, ready, queued });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  const serveRenderedThumbnail = async (c: Context) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const rawAgentId = c.req.param("agentId") ?? "";
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.text("Invalid agentId", 400);
    const relPath = (c.req.query("path") ?? "").trim();
    if (!relPath || !/\.html?$/i.test(relPath)) return c.text("Invalid HTML path", 400);
    const mode =
      c.req.query("mode") === "presentation"
        ? "presentation"
        : c.req.query("mode") === "hero"
          ? "hero"
          : "canvas";
    const parsedWidth = Number.parseInt(c.req.query("w") ?? "1280", 10);
    const viewportWidth = Number.isFinite(parsedWidth)
      ? Math.max(360, Math.min(4096, parsedWidth))
      : 1280;
    const priority: ThumbnailRenderPriority = c.req.query("priority") === "low" ? "low" : "high";
    const variant =
      mode === "canvas"
        ? `canvas-${viewportWidth}`
        : mode === "presentation"
          ? "presentation"
          : undefined;
    try {
      const absPath = await canvasStore.resolveSafeFilePath(key, relPath);
      const info = await stat(absPath);
      if (!info.isFile()) return c.text("Not Found", 404);
      const primaryFileName = canvasStore.getThumbnailFileName(relPath, info.mtimeMs, variant);
      const fallbackFileName =
        mode === "hero"
          ? canvasStore.getThumbnailFileName(relPath, info.mtimeMs, "canvas-1440")
          : null;
      let fileName = primaryFileName;
      let cached = await canvasStore.readThumbnail(key, primaryFileName);
      if (!cached && fallbackFileName) {
        const fallbackBytes = await canvasStore.readThumbnail(key, fallbackFileName);
        if (fallbackBytes) {
          cached = fallbackBytes;
          fileName = fallbackFileName;
        }
      }
      const etag = `"${fileName}"`;
      if (cached && c.req.header("if-none-match") === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            etag,
            "cache-control": "no-cache",
          },
        });
      }
      if (cached) {
        return new Response(new Uint8Array(cached), {
          status: 200,
          headers: {
            "content-type": inferThumbnailMime(cached),
            "content-length": String(cached.byteLength),
            etag,
            "cache-control": "no-cache",
          },
        });
      }
      if (c.req.query("cacheOnly") === "1") {
        return c.text("Not Found", 404);
      }
      const renderedBytes = await renderAndCacheHtmlThumbnail({
        key,
        relPath,
        absPath,
        mtimeMs: info.mtimeMs,
        mode,
        viewportWidth,
        variant,
        priority,
        signal: c.req.raw.signal,
      });
      if (!renderedBytes) {
        return c.text("Thumbnail render unavailable", 503, {
          "retry-after": "2",
          "cache-control": "no-store",
        });
      }
      return new Response(new Uint8Array(renderedBytes), {
        status: 200,
        headers: {
          "content-type": inferThumbnailMime(renderedBytes),
          "content-length": String(renderedBytes.byteLength),
          etag,
          "cache-control": "no-cache",
        },
      });
    } catch (error) {
      return c.text(error instanceof Error ? error.message : "Error", mapLoomErrorStatus(error));
    }
  };
  app.get("/api/loom/agents/:agentId/thumbnails/render", serveRenderedThumbnail);
  app.get("/api/loom/spaces/:spaceId/agents/:agentId/thumbnails/render", serveRenderedThumbnail);

  const exportHtmlToPdfHandler = async (c: Context) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    let body: { html?: unknown; title?: unknown; landscape?: unknown };
    try {
      body = (await c.req.json()) as { html?: unknown; title?: unknown; landscape?: unknown };
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const html = typeof body.html === "string" ? body.html.trim() : "";
    if (!html) {
      return c.json({ ok: false, error: "html is required" }, 400);
    }
    if (html.length > 30 * 1024 * 1024) {
      return c.json({ ok: false, error: "HTML payload exceeds 30MB export limit" }, 413);
    }
    const title = typeof body.title === "string" ? body.title.trim() : undefined;
    const landscape = typeof body.landscape === "boolean" ? body.landscape : undefined;
    const tempDir = mkdtempSync(join(tmpdir(), "loom-api-pdf-"));
    const outPdf = join(tempDir, "export.pdf");
    try {
      await exportHtmlOrMarkdownToPdf(html, {
        format: "html",
        outputPath: outPdf,
        ...(title ? { title } : {}),
        ...(landscape !== undefined ? { landscape } : {}),
      });
      const bytes = readFileSync(outPdf);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(bytes.byteLength),
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return c.json(
        {
          ok: false,
          error: error instanceof Error ? error.message : "PDF export failed",
        },
        500,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  };
  app.post("/api/loom/export/pdf", exportHtmlToPdfHandler);
  app.post("/api/loom/spaces/:spaceId/export/pdf", exportHtmlToPdfHandler);

  const serveCachedThumbnail = async (c: Context) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const key = scopedAgentKey(actor, c.req.param("agentId") ?? "");
    if (!key) return c.text("Invalid agentId", 400);
    const filename = c.req.param("filename") ?? "";
    try {
      const bytes = await canvasStore.readThumbnail(key, filename);
      if (!bytes) return c.text("Not Found", 404);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": inferThumbnailMime(bytes),
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return c.text(error instanceof Error ? error.message : "Error", mapLoomErrorStatus(error));
    }
  };
  app.get("/api/loom/agents/:agentId/thumbnails/:filename", serveCachedThumbnail);
  app.get("/api/loom/spaces/:spaceId/agents/:agentId/thumbnails/:filename", serveCachedThumbnail);

  app.put("/api/loom/agents/:agentId/thumbnails", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawAgentId = c.req.param("agentId");
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.path !== "string") {
        return c.json({ ok: false, error: "path is required" }, 400);
      }
      const bytes = decodeJpegDataUrl(body.dataUrl);
      if (!bytes) return c.json({ ok: false, error: "Invalid thumbnail dataUrl" }, 400);
      let mtimeMs =
        typeof body.mtimeMs === "number" && Number.isFinite(body.mtimeMs) ? body.mtimeMs : 0;
      if (mtimeMs <= 0) {
        const info = await canvasStore.statFile(key, body.path);
        if (!info.exists) return c.json({ ok: false, error: "File not found" }, 404);
        mtimeMs = info.mtimeMs;
      }
      const variant =
        typeof body.variant === "string" && /^[a-zA-Z0-9._-]{1,48}$/.test(body.variant.trim())
          ? body.variant.trim()
          : undefined;
      const fileName = await canvasStore.writeThumbnail(key, body.path, mtimeMs, bytes, variant);
      const thumbnailUrl = spaceScopedLoomPath(
        c,
        actor,
        `/agents/${encodeURIComponent(rawAgentId)}/thumbnails/${fileName}`,
      );
      return c.json({ ok: true, thumbnailUrl });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/files/stat", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      const info = await canvasStore.statFile(key, relPath);
      return c.json(info);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/files/text", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      const result = await canvasStore.readTextFile(key, relPath);
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.path !== "string") {
        return c.json({ ok: false, error: "path is required" }, 400);
      }
      const saved = await canvasStore.writeFile({
        agentId: key,
        path: body.path,
        ...(typeof body.base64 === "string" ? { base64: body.base64 } : {}),
        ...(typeof body.text === "string" ? { text: body.text } : {}),
      });
      return c.json(saved);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/agents/:agentId/files", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const relPath = c.req.query("path") || "";
    try {
      await canvasStore.deleteFile(key, relPath);
      return c.json({ ok: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/artifact-versions", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const cardId = (c.req.query("cardId") || "").trim();
    if (!cardId) return c.json({ ok: false, error: "cardId is required" }, 400);
    try {
      const manifest = await listArtifactVersions(canvasStore, key, cardId);
      return c.json({
        ok: true,
        cardId: manifest.cardId,
        activeVersionId: manifest.activeVersionId,
        versions: manifest.versions,
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/artifact-versions/restore", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.cardId !== "string" ||
        !body.cardId.trim() ||
        typeof body.versionId !== "string" ||
        !body.versionId.trim()
      ) {
        return c.json({ ok: false, error: "cardId and versionId are required" }, 400);
      }
      const restored = await restoreArtifactVersion(canvasStore, key, {
        cardId: body.cardId.trim(),
        versionId: body.versionId.trim(),
        ...(typeof body.targetPath === "string" && body.targetPath.trim()
          ? { targetPath: body.targetPath.trim() }
          : {}),
      });
      return c.json({
        ok: true,
        version: restored.version,
        savedPath: restored.savedPath,
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/agents/:agentId/video/export-jobs", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = (await c.req.json()) as Partial<StartVideoExportInput> | null;
      if (
        !body ||
        !isPlainObject(body.project) ||
        !isPlainObject(body.project.settings) ||
        !Array.isArray(body.project.tracks) ||
        !Array.isArray(body.project.clips) ||
        typeof body.outputPath !== "string" ||
        !body.outputPath.trim() ||
        !isPlainObject(body.options)
      ) {
        return c.json({ ok: false, error: "Invalid video export payload" }, 400);
      }
      const snapshot = await videoExportManager.startJob(key, body as StartVideoExportInput);
      return c.json(snapshot, 202);
    } catch (error) {
      if (error instanceof FfmpegUnavailableError) {
        return c.json({ ok: false, code: error.code, error: error.message }, 503);
      }
      if (error instanceof VideoExportValidationError) {
        return c.json({ ok: false, code: error.code, error: error.message }, 400);
      }
      if (error instanceof VideoExportBusyError) {
        return c.json({ ok: false, code: error.code, error: error.message }, 429);
      }
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/agents/:agentId/video/export-jobs/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId") ?? "";
    const job = videoExportManager.getJob(key, jobId);
    if (!job) return c.json({ ok: false, error: "Export job not found" }, 404);
    return c.json(job);
  });

  app.get("/api/loom/agents/:agentId/video/export-jobs/:jobId/events", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId") ?? "";
    const existing = videoExportManager.getJob(key, jobId);
    if (!existing) return c.json({ ok: false, error: "Export job not found" }, 404);

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    let closed = false;
    let onAbort: (() => void) | null = null;
    const cleanup = () => {
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      if (onAbort) {
        c.req.raw.signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
      unsubscribe?.();
      unsubscribe = null;
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const finish = () => {
          if (closed) return;
          closed = true;
          cleanup();
          try {
            controller.close();
          } catch {
            // Stream already closed by client.
          }
        };
        const unsub = videoExportManager.subscribeJob(key, jobId, (snap) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(snap)}\n\n`));
          } catch {
            finish();
            return;
          }
          if (
            snap.status === "complete" ||
            snap.status === "failed" ||
            snap.status === "cancelled"
          ) {
            finish();
          }
        });
        if (!unsub) {
          finish();
          return;
        }
        if (closed) {
          unsub();
          return;
        }
        unsubscribe = unsub;
        onAbort = finish;
        c.req.raw.signal.addEventListener("abort", finish, { once: true });
        keepaliveTimer = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            finish();
          }
        }, 15_000);
      },
      cancel() {
        closed = true;
        cleanup();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  });

  app.delete("/api/loom/agents/:agentId/video/export-jobs/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId") ?? "";
    const job = await videoExportManager.cancelJob(key, jobId);
    if (!job) return c.json({ ok: false, error: "Export job not found" }, 404);
    return c.json(job);
  });

  // In-process dedupe for concurrent HTML-to-video bakes of the same content hash.
  const inflightHtmlBakes = new Map<
    string,
    Promise<{
      ok: true;
      outputPath: string;
      mimeType: string;
      durationSec: number;
      width: number;
      height: number;
      fps: number;
      cached: boolean;
      hash: string;
    }>
  >();

  app.post("/api/loom/agents/:agentId/video/bake-html", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const key = scopedAgentKey(actor, c.req.param("agentId"));
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    try {
      const body = (await c.req.json()) as {
        htmlPath?: unknown;
        durationSec?: unknown;
        fps?: unknown;
        width?: unknown;
        height?: unknown;
        transparent?: unknown;
        variables?: unknown;
      } | null;
      const htmlPath = typeof body?.htmlPath === "string" ? body.htmlPath.trim() : "";
      if (!htmlPath || !/\.html?$/i.test(htmlPath)) {
        return c.json(
          { ok: false, error: "Invalid htmlPath: expected a workspace .html file" },
          400,
        );
      }
      const absHtml = await canvasStore.resolveSafeFilePath(key, htmlPath);
      if (!existsSync(absHtml)) {
        return c.json({ ok: false, error: `HTML file not found: ${htmlPath}` }, 404);
      }

      const durationSec =
        typeof body?.durationSec === "number" && Number.isFinite(body.durationSec)
          ? Math.max(0.5, Math.min(30, body.durationSec))
          : 4;
      const fps =
        typeof body?.fps === "number" && Number.isFinite(body.fps)
          ? Math.max(12, Math.min(60, Math.round(body.fps)))
          : 30;
      const rawWidth =
        typeof body?.width === "number" && Number.isFinite(body.width)
          ? Math.max(320, Math.min(3840, Math.round(body.width)))
          : 1280;
      const rawHeight =
        typeof body?.height === "number" && Number.isFinite(body.height)
          ? Math.max(240, Math.min(2160, Math.round(body.height)))
          : 720;
      const width = rawWidth - (rawWidth % 2);
      const height = rawHeight - (rawHeight % 2);
      const transparent = body?.transparent === true;
      const variables =
        body?.variables && typeof body.variables === "object" && !Array.isArray(body.variables)
          ? (body.variables as Record<string, unknown>)
          : undefined;
      const ext = transparent ? "webm" : "mp4";
      const mimeType = transparent ? "video/webm" : "video/mp4";

      const htmlBytes = await readFile(absHtml);
      const depPaths = await collectHyperframesDependencyPaths(absHtml);
      const hasher = createHash("sha256");
      hasher.update(htmlBytes);
      for (const depPath of depPaths) {
        hasher.update(`|dep:${depPath}:`);
        try {
          hasher.update(await readFile(depPath));
        } catch {
          hasher.update("MISSING");
        }
      }
      hasher.update(
        `|${durationSec}|${fps}|${width}x${height}|${transparent ? "alpha" : "opaque"}|${variables ? JSON.stringify(variables) : ""}`,
      );
      const hash = hasher.digest("hex").slice(0, 16);

      const relOutput = `.loom/video-baked/html-${hash}.${ext}`;
      const absOutput = await canvasStore.resolveSafeFilePath(key, relOutput);
      const absMeta = `${absOutput}.meta.json`;
      const workspaceRoot = canvasStore.getAgentWorkspaceRoot(key);

      if (existsSync(absOutput)) {
        let cachedMeta: {
          durationSec?: number;
          width?: number;
          height?: number;
          fps?: number;
        } | null = null;
        if (existsSync(absMeta)) {
          try {
            cachedMeta = JSON.parse(await readFile(absMeta, "utf8")) as {
              durationSec?: number;
              width?: number;
              height?: number;
              fps?: number;
            };
          } catch {
            cachedMeta = null;
          }
        }
        return c.json({
          ok: true,
          outputPath: relOutput,
          mimeType,
          durationSec:
            typeof cachedMeta?.durationSec === "number" ? cachedMeta.durationSec : durationSec,
          width: typeof cachedMeta?.width === "number" ? cachedMeta.width : width,
          height: typeof cachedMeta?.height === "number" ? cachedMeta.height : height,
          fps: typeof cachedMeta?.fps === "number" ? cachedMeta.fps : fps,
          cached: true,
          hash,
        });
      }

      const dedupeKey = `${key}::${relOutput}`;
      let pending = inflightHtmlBakes.get(dedupeKey);
      if (!pending) {
        pending = (async () => {
          const rendered = await renderCodeAnimationToVideo({
            htmlPath: absHtml,
            workspaceRoot,
            outputPath: absOutput,
            durationSec,
            fps,
            width,
            height,
            format: ext,
            transparent,
            quality: "high",
            lint: true,
            ...(variables ? { variables } : {}),
          });
          try {
            const { writeFile } = await import("node:fs/promises");
            await writeFile(
              absMeta,
              JSON.stringify({
                durationSec: rendered.durationSec,
                width: rendered.width,
                height: rendered.height,
                fps: rendered.fps,
                driveMode: rendered.driveMode,
              }),
              "utf8",
            );
          } catch {
            // Sidecar metadata write failure must not fail a completed render.
          }
          return {
            ok: true as const,
            outputPath: relOutput,
            mimeType,
            durationSec: rendered.durationSec,
            width: rendered.width,
            height: rendered.height,
            fps: rendered.fps,
            cached: false,
            hash,
          };
        })();
        inflightHtmlBakes.set(dedupeKey, pending);
        pending.then(
          () => {
            inflightHtmlBakes.delete(dedupeKey);
          },
          () => {
            inflightHtmlBakes.delete(dedupeKey);
          },
        );
      }

      const result = await pending;
      return c.json(result);
    } catch (error) {
      if (error instanceof ChromeUnavailableError) {
        return c.json({ ok: false, code: "CHROME_UNAVAILABLE", error: error.message }, 503);
      }
      if (error instanceof FfmpegUnavailableError) {
        return c.json({ ok: false, code: error.code, error: error.message }, 503);
      }
      if (error instanceof CodeVideoValidationError) {
        return c.json(
          {
            ok: false,
            code: "INVALID_CODE_VIDEO",
            error: error.message,
            ...(error.lintErrors ? { lintErrors: error.lintErrors } : {}),
          },
          400,
        );
      }
      return jsonError(c, error);
    }
  });

  // --- Raw File Serving (GET & HEAD, replaces loom-file://agent/...) ---
  const serveAgentFile = async (c: Context, headOnly: boolean) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const spaceIdParam = c.req.param("spaceId")?.trim() || undefined;
    const agentId = c.req.param("agentId") ?? "";
    const key = scopedAgentKey(actor, agentId);
    if (!key) return c.text("Invalid agentId", 400);
    const prefix = spaceIdParam
      ? `/api/loom/spaces/${encodeURIComponent(spaceIdParam)}/files/agent/${encodeURIComponent(agentId)}/`
      : `/api/loom/files/agent/${encodeURIComponent(agentId)}/`;
    const urlPath = new URL(c.req.url).pathname;
    let rawRel = "";
    if (urlPath.startsWith(prefix)) {
      try {
        rawRel = urlPath
          .slice(prefix.length)
          .split("/")
          .map((seg) => decodeURIComponent(seg))
          .join("/");
      } catch {
        return c.text("Invalid file path encoding", 400);
      }
    }
    if (!rawRel) return c.text("Not Found", 404);
    try {
      const absPath = await canvasStore.resolveSafeFilePath(key, rawRel);
      const info = await stat(absPath);
      if (!info.isFile()) return c.text("Not Found", 404);
      const pdfMode =
        !headOnly && absPath.toLowerCase().endsWith(".pdf") ? c.req.query("pdf") : undefined;
      if (pdfMode === "info") {
        const pdfInfo = await getPdfInfo(absPath, info, engineDataRoot);
        if (!pdfInfo) return c.json({ ok: false, error: "PDF rasterization unavailable" }, 501);
        return c.json({ ok: true, ...pdfInfo }, 200, {
          "cache-control": "private, max-age=3600",
        });
      }
      if (pdfMode === "page") {
        const page = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
        const width = Number.parseInt(c.req.query("width") ?? "900", 10) || 900;
        const jpg = await renderPdfPage(absPath, info, engineDataRoot, page, width);
        if (!jpg) return c.text("PDF page render unavailable", 501);
        return new Response(new Uint8Array(jpg), {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(jpg.byteLength),
            "cache-control": "private, max-age=86400, immutable",
          },
        });
      }
      const mimeType = inferMimeType(absPath);
      const isHtml = mimeType.startsWith("text/html");
      const etag =
        spaceIdParam && isHtml
          ? `W/"${info.size}-${Math.trunc(info.mtimeMs)}-${actor.spaceId}"`
          : `W/"${info.size}-${Math.trunc(info.mtimeMs)}"`;
      const wantDownload = !headOnly && c.req.query("download") === "1";
      const wantStandalone =
        !headOnly && isHtml && (c.req.query("standalone") === "1" || wantDownload);
      const headers = new Headers({
        "content-type": mimeType,
        "content-length": String(info.size),
        "last-modified": info.mtime.toUTCString(),
        etag,
        "x-content-type-options": "nosniff",
        "cache-control": wantStandalone
          ? "no-store"
          : c.req.query("v")
            ? "private, max-age=3600"
            : "no-cache",
      });
      if (wantDownload) {
        const leaf = rawRel.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || "download";
        const asciiFallback = leaf.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
        headers.set(
          "content-disposition",
          `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(leaf)}`,
        );
      }
      if (isHtml) {
        headers.set(
          "content-security-policy",
          "sandbox allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads; frame-ancestors 'self'",
        );
      } else if (mimeType === "image/svg+xml") {
        headers.set("content-security-policy", "sandbox");
      }
      if (headOnly) {
        return new Response(null, { status: 200, headers });
      }
      if (!wantStandalone) {
        const ifNoneMatch = c.req.header("if-none-match");
        if (
          ifNoneMatch &&
          (ifNoneMatch === "*" || ifNoneMatch.split(",").some((t) => t.trim() === etag))
        ) {
          headers.delete("content-length");
          return new Response(null, { status: 304, headers });
        }
      }
      const rawBytes = await readFile(absPath);
      if (wantStandalone) {
        const inlined = await inlineLocalHtmlAssets(rawBytes.toString("utf8"), {
          htmlRelPath: rawRel,
          defaultAgentId: agentId,
          resolveFile: async ({ agentId: refAgentId, relPath }) => {
            const refKey = scopedAgentKey(actor, refAgentId);
            if (!refKey) return null;
            return canvasStore.resolveSafeFilePath(refKey, relPath);
          },
        });
        const outBytes = Buffer.from(inlined.html, "utf8");
        headers.set("content-length", String(outBytes.byteLength));
        headers.delete("etag");
        return new Response(outBytes, { status: 200, headers });
      }
      if (spaceIdParam && isHtml) {
        const htmlText = rawBytes.toString("utf8");
        if (
          htmlText.includes("/api/loom/files/agent/") ||
          htmlText.includes("/api/loom/files/personal-asset/")
        ) {
          const scopedBytes = Buffer.from(
            rewriteSpaceScopedHtmlRefs(htmlText, actor.spaceId),
            "utf8",
          );
          headers.set("content-length", String(scopedBytes.byteLength));
          return new Response(scopedBytes, { status: 200, headers });
        }
      }
      return new Response(rawBytes, { status: 200, headers });
    } catch (error) {
      const status = mapLoomErrorStatus(error);
      return c.text(error instanceof Error ? error.message : "Error", status);
    }
  };

  app.get("/api/loom/files/agent/:agentId/*", (c) => serveAgentFile(c, false));
  app.on("HEAD", "/api/loom/files/agent/:agentId/*", (c) => serveAgentFile(c, true));
  app.get("/api/loom/spaces/:spaceId/files/agent/:agentId/*", (c) => serveAgentFile(c, false));
  app.on("HEAD", "/api/loom/spaces/:spaceId/files/agent/:agentId/*", (c) =>
    serveAgentFile(c, true),
  );

  // --- Personal Asset File Serving (replaces loom-file://personal-asset/...) ---
  const servePersonalAssetFile = async (c: Context) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const spaceIdParam = c.req.param("spaceId")?.trim() || undefined;
    const locale = resolveRequestLocale(c.req.raw.headers);
    const assetId = c.req.param("assetId") ?? "";
    const versionId = c.req.param("versionId");
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const { version, bytes: storedBytes } = store.content(assetId, versionId, locale);
      const assetMime = version.mime || "application/octet-stream";
      const isHtmlAsset = assetMime.startsWith("text/html");
      const wantDownload = c.req.query("download") === "1";
      const wantStandalone = isHtmlAsset && (c.req.query("standalone") === "1" || wantDownload);
      let outBytes: Uint8Array = storedBytes;
      if (wantStandalone) {
        const htmlText = Buffer.from(storedBytes).toString("utf8");
        if (htmlText.includes("/api/loom/files/agent/") || htmlText.includes("/api/loom/spaces/")) {
          const inlined = await inlineLocalHtmlAssets(htmlText, {
            resolveFile: async ({ agentId: refAgentId, relPath }) => {
              const refKey = scopedAgentKey(actor, refAgentId);
              if (!refKey) return null;
              return canvasStore.resolveSafeFilePath(refKey, relPath);
            },
          });
          if (inlined.inlinedCount > 0) {
            outBytes = Buffer.from(inlined.html, "utf8");
          }
        }
      } else if (spaceIdParam && isHtmlAsset) {
        const htmlText = Buffer.from(storedBytes).toString("utf8");
        if (
          htmlText.includes("/api/loom/files/agent/") ||
          htmlText.includes("/api/loom/files/personal-asset/")
        ) {
          outBytes = Buffer.from(rewriteSpaceScopedHtmlRefs(htmlText, actor.spaceId), "utf8");
        }
      }
      const assetHeaders: Record<string, string> = {
        "content-type": assetMime,
        "content-length": String(outBytes.byteLength),
        "x-content-type-options": "nosniff",
        "cache-control": wantStandalone ? "no-store" : "private, max-age=60",
      };
      if (wantDownload) {
        const leaf =
          version.filename.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || "download";
        const asciiFallback = leaf.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
        assetHeaders["content-disposition"] =
          `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(leaf)}`;
      }
      if (isHtmlAsset) {
        assetHeaders["content-security-policy"] =
          "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";
      } else if (assetMime === "image/svg+xml") {
        assetHeaders["content-security-policy"] = "sandbox";
      }
      return new Response(new Uint8Array(outBytes), {
        status: 200,
        headers: assetHeaders,
      });
    } catch (error) {
      return c.text(
        error instanceof Error ? error.message : "Not Found",
        mapLoomErrorStatus(error),
      );
    }
  };

  app.get("/api/loom/files/personal-asset/:assetId", servePersonalAssetFile);
  app.get("/api/loom/files/personal-asset/:assetId/:versionId", servePersonalAssetFile);
  app.get("/api/loom/spaces/:spaceId/files/personal-asset/:assetId", servePersonalAssetFile);
  app.get(
    "/api/loom/spaces/:spaceId/files/personal-asset/:assetId/:versionId",
    servePersonalAssetFile,
  );

  // --- Media Generation & Config ---
  app.get("/api/loom/media/models", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    await mediaService.ensureConfigLoaded();
    const locale = resolveRequestLocale(c.req.raw.headers);
    const catalog = mediaService.getModels(locale);
    const speech = await runAsTenant(actor, () =>
      mediaActorUserIdStorage.run(actor.userId, () => mediaService.getSpeechCapabilities()),
    );
    return c.json({ ...catalog, speech });
  });

  app.get("/api/loom/media/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const snapshot = await runAsTenant(actor, () =>
        mediaActorUserIdStorage.run(actor.userId, () =>
          mediaService.getConfig(c.req.query("refresh") === "1"),
        ),
      );
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/media/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can modify global media config" },
        403,
      );
    }
    await mediaReady;
    try {
      const body = (await c.req.json()) as LoomMediaConfigSaveInput;
      const snapshot = await runAsTenant(actor, () =>
        mediaActorUserIdStorage.run(actor.userId, () => mediaService.saveConfig(body)),
      );
      return c.json(snapshot);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/media/test", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    await mediaReady;
    try {
      const body = (await c.req.json()) as LoomMediaTestInput;
      if (!body?.provider) {
        return c.json({ ok: false, message: "provider is required" }, 400);
      }
      if (typeof body.baseUrl === "string" && body.baseUrl.trim()) {
        if (!(await canManageLocalCli(actor))) {
          return c.json(
            { ok: false, message: "Only deployment owner can test a custom media endpoint URL" },
            403,
          );
        }
      }
      const result = await runAsTenant(actor, () =>
        mediaActorUserIdStorage.run(actor.userId, () => mediaService.testProvider(body, locale)),
      );
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/local-models/probe", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const result = await probeLocalModelServers();
    return c.json(result);
  });

  // --- CLI Provider Lifecycle Management ---
  const validCliActions = new Set<LoomCliActionKind>(["install", "update", "uninstall", "login"]);

  app.get("/api/loom/cli-providers", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const checkUpdates = c.req.query("checkUpdates") === "1";
    const locale = resolveRequestLocale(c.req.raw.headers);
    const snapshot = await cliManager.listSnapshot({ checkUpdates, locale });
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ...snapshot, activeJobs: [] });
    }
    return c.json(snapshot);
  });

  app.post("/api/loom/cli-providers/:providerId/action", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const providerId = c.req.param("providerId");
    if (!isLoomCliProviderId(providerId)) {
      return c.json({ ok: false, error: `Unknown CLI provider: ${providerId}` }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const action = isPlainObject(body) && typeof body.action === "string" ? body.action.trim() : "";
    if (!validCliActions.has(action as LoomCliActionKind)) {
      return c.json(
        { ok: false, error: "action must be install, update, uninstall, or login" },
        400,
      );
    }
    try {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const job = await cliManager.startAction(providerId, action as LoomCliActionKind, locale);
      if (action === "login") {
        clearWarmAcpPool();
      }
      return c.json(job, 202);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/cli-providers/jobs/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Only deployment owner can inspect local CLI jobs" }, 403);
    }
    const job = cliManager.getJob(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "CLI job not found" }, 404);
    return c.json(job);
  });

  app.post("/api/loom/cli-providers/jobs/:jobId/input", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const body = await c.req.json().catch(() => null);
    const input = isPlainObject(body) && typeof body.input === "string" ? body.input : "";
    try {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const job = cliManager.submitJobInput(c.req.param("jobId"), input, locale);
      if (!job) return c.json({ ok: false, error: "CLI job not found" }, 404);
      clearWarmAcpPool();
      return c.json(job);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/cli-providers/jobs/:jobId/cancel", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const job = cliManager.cancelJob(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "CLI job not found" }, 404);
    return c.json(job);
  });

  app.post("/api/loom/cli-providers/:providerId/config", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can manage local CLI runtimes" },
        403,
      );
    }
    const providerId = c.req.param("providerId");
    if (!isLoomCliProviderId(providerId)) {
      return c.json({ ok: false, error: `Unknown CLI provider: ${providerId}` }, 400);
    }
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid CLI config payload" }, 400);
    }
    try {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const updated = await cliManager.saveConfig(
        providerId,
        body as LoomCliConfigSaveInput,
        locale,
      );
      if (body.envVars !== undefined) {
        clearWarmAcpPool();
      }
      return c.json(updated);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/cli-providers/credentials/:credentialId/enabled", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json(
        { ok: false, error: "Only deployment owner can toggle local CLI credentials" },
        403,
      );
    }
    const credentialId = c.req.param("credentialId");
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.enabled !== "boolean") {
      return c.json({ ok: false, error: "enabled boolean is required" }, 400);
    }
    try {
      const result = await cliManager.setCredentialEnabled(credentialId, body.enabled);
      return c.json({ ok: true, ...result });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/cli-providers/prewarm", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    const provider =
      isPlainObject(body) && typeof body.provider === "string" ? body.provider.trim() : "";
    const botId = isPlainObject(body) && typeof body.botId === "string" ? body.botId.trim() : "";
    const threadId =
      isPlainObject(body) && typeof body.threadId === "string" && body.threadId.trim()
        ? body.threadId.trim()
        : undefined;
    const thinkingLevel =
      isPlainObject(body) && typeof body.thinkingLevel === "string" && body.thinkingLevel.trim()
        ? body.thinkingLevel.trim()
        : undefined;
    if (!provider || !botId) {
      return c.json({ ok: false, error: "provider and botId are required" }, 400);
    }
    if (deps.prisma && botId !== "default") {
      const ownedBot = await runAsTenant(actor, () =>
        deps.prisma!.bot.findFirst({
          where: { id: botId, spaceId: actor.spaceId },
          select: { id: true },
        }),
      );
      if (!ownedBot) {
        return c.json({ ok: false, error: "Bot not found in current space" }, 404);
      }
    }
    const descriptor = agentCli(provider);
    if (!descriptor) {
      return c.json({ ok: true, status: "not_acp" });
    }
    try {
      const extraEnv = await cliManager.getResolvedEnvForAdapterProvider(provider);
      const result = await prewarmAcpAgent(descriptor, {
        botId,
        ...(Object.keys(extraEnv).length > 0 ? { extraEnv } : {}),
        ...(threadId ? { threadId } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
      });
      return c.json({ ok: true, ...result });
    } catch {
      return c.json({ ok: true, status: "skipped" });
    }
  });

  app.post("/api/loom/media/generate", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    try {
      const rawBody = await c.req.json();
      if (!isPlainObject(rawBody)) {
        return c.json({ ok: false, error: "Invalid media generate payload" }, 400);
      }
      const body = rawBody as unknown as LoomMediaGenerateInput;
      const validVideoModes = new Set(["t2v", "i2v", "firstlast", "omni"]);
      const isStringArray = (val: unknown): boolean =>
        val === undefined || (Array.isArray(val) && val.every((item) => typeof item === "string"));
      const isValidReferenceMedia = (val: unknown): boolean =>
        val === undefined ||
        (Array.isArray(val) &&
          val.every(
            (item) =>
              isPlainObject(item) &&
              (item.kind === "video" || item.kind === "audio") &&
              typeof item.url === "string" &&
              item.url.trim().length > 0,
          ));
      if (
        typeof body.agentId !== "string" ||
        !body.agentId.trim() ||
        (body.surface !== undefined &&
          body.surface !== "image" &&
          body.surface !== "video" &&
          body.surface !== "music") ||
        (body.audioMode !== undefined &&
          body.audioMode !== "music" &&
          body.audioMode !== "sfx" &&
          body.audioMode !== "speech") ||
        (body.voiceId !== undefined && typeof body.voiceId !== "string") ||
        (body.voiceInstruction !== undefined && typeof body.voiceInstruction !== "string") ||
        (body.prompt !== undefined && typeof body.prompt !== "string") ||
        (body.clientRequestId !== undefined && typeof body.clientRequestId !== "string") ||
        (body.videoMode !== undefined &&
          (typeof body.videoMode !== "string" || !validVideoModes.has(body.videoMode))) ||
        (body.canvasDelivery !== undefined &&
          (!isPlainObject(body.canvasDelivery) ||
            typeof body.canvasDelivery.nodeId !== "string" ||
            (body.canvasDelivery.kind !== "image" &&
              body.canvasDelivery.kind !== "video" &&
              body.canvasDelivery.kind !== "audio"))) ||
        !isStringArray(body.images) ||
        !isStringArray(body.imageUrls) ||
        !isStringArray(body.fallbackModels) ||
        !isValidReferenceMedia(body.referenceMedia)
      ) {
        return c.json({ ok: false, error: "Invalid media generate payload" }, 400);
      }
      const maxLengthSec = body.surface === "music" ? 180 : 120;
      if (
        body.length !== undefined &&
        (!Number.isFinite(body.length) || body.length <= 0 || body.length > maxLengthSec)
      ) {
        return c.json({ ok: false, error: "Invalid media length" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId || "");
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const locale = resolveRequestLocale(c.req.raw.headers);
      const task = await runAsTenant(actor, () =>
        mediaActorUserIdStorage.run(actor.userId, () =>
          mediaService.generate({ ...body, agentId: key }, locale),
        ),
      );
      return c.json({ ...task, agentId: body.agentId }, 202);
    } catch (error) {
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      if (
        status === 408 ||
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504
      ) {
        return c.json(
          { ok: false, error: String(error instanceof Error ? error.message : error) },
          status,
        );
      }
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/media/tasks", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    const rawAgentId = c.req.query("agentId") || "";
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const rawIds = c.req.query("taskIds") || "";
    const taskIds = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const includeDone = c.req.query("includeDone") !== "0";
    try {
      const result = await mediaService.listTasks({
        agentId: key,
        ...(taskIds.length > 0 ? { taskIds } : {}),
        includeDone,
      });
      return c.json({
        tasks: result.tasks.map((task) => ({ ...task, agentId: rawAgentId })),
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/media/tasks/:taskId/cancel", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    await mediaReady;
    const taskId = c.req.param("taskId")?.trim() || "";
    const body = await c.req.json().catch(() => ({}));
    const rawAgentId =
      (isPlainObject(body) && typeof body.agentId === "string" ? body.agentId : "") ||
      c.req.query("agentId") ||
      "";
    const key = scopedAgentKey(actor, rawAgentId);
    if (!key || !taskId) return c.json({ ok: false, error: "Invalid agentId or taskId" }, 400);
    try {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const cancelled = await mediaService.cancelTask(key, taskId, locale);
      if (!cancelled) return c.json({ ok: false, error: "Task not found" }, 404);
      return c.json({ ok: true, task: { ...cancelled, agentId: rawAgentId } });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Personal Assets ---
  const personalAssetThumbDir = (spaceId: string): string => {
    const safeSpace = sanitizeSegment(spaceId) ?? "default";
    return join(engineDataRoot, "personal-asset-thumbs", safeSpace);
  };
  const personalAssetThumbCandidates = (asset: {
    readonly id: string;
    readonly versions: readonly { readonly id: string }[];
    readonly revision: number;
  }): string[] => {
    const out: string[] = [];
    const contentFile = personalAssetThumbnailFileName(
      asset.id,
      personalAssetThumbnailCacheKey(asset),
    );
    if (contentFile) out.push(contentFile);
    const legacyRevFile = personalAssetThumbnailFileName(asset.id, asset.revision);
    if (legacyRevFile && !out.includes(legacyRevFile)) out.push(legacyRevFile);
    return out;
  };
  const resolveExistingPersonalAssetThumb = (
    asset: {
      readonly id: string;
      readonly versions: readonly { readonly id: string }[];
      readonly revision: number;
    },
    existingThumbs: ReadonlySet<string>,
  ): string | null => {
    for (const candidate of personalAssetThumbCandidates(asset)) {
      if (existingThumbs.has(candidate)) return candidate;
    }
    return null;
  };

  app.get("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const store = getPersonalAssetStore(actor.spaceId);
      // Resume any jobs left queued/running before a server restart.
      if (store.hasUnfinishedAnalysisJobs()) {
        getPersonalAssetAnalyzer(actor.spaceId);
      }
      const analysisStates = store.listAnalysisStates();
      const thumbDir = personalAssetThumbDir(actor.spaceId);
      const thumbNames = await readdir(thumbDir).catch(() => [] as string[]);
      const existingThumbs = new Set<string>(thumbNames.filter((n) => n.endsWith(".jpg")));
      const rawAssets = store.list();
      const assets =
        existingThumbs.size > 0
          ? rawAssets.map((asset) => {
              const fileName = resolveExistingPersonalAssetThumb(asset, existingThumbs);
              if (!fileName) return asset;
              return {
                ...asset,
                thumbnailUrl: spaceScopedLoomPath(
                  c,
                  actor,
                  `/personal-assets/${encodeURIComponent(asset.id)}/thumbnail/${encodeURIComponent(fileName)}`,
                ),
              };
            })
          : rawAssets;
      return c.json({
        assets,
        spaces: store.listSpaces(locale),
        tags: store.listTags(rawAssets),
        settings: store.getSettings(),
        analysisStates,
        analysisByAssetId: analysisStates,
      });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  const servePersonalAssetThumbnail = async (c: Context) => {
    const actor = await requireBrowserSpaceActor(c);
    if (!actor) return c.text("Unauthorized", 401);
    const filename = c.req.param("filename") ?? "";
    if (
      filename.includes("..") ||
      !/^[a-zA-Z0-9._-]+-(?:ver-[a-zA-Z0-9._-]+|r\d+)\.jpg$/.test(filename)
    ) {
      return c.text("Not Found", 404);
    }
    const target = join(personalAssetThumbDir(actor.spaceId), filename);
    try {
      const bytes = await readFile(target);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    } catch {
      return c.text("Not Found", 404);
    }
  };
  app.get("/api/loom/personal-assets/:id/thumbnail/:filename", servePersonalAssetThumbnail);
  app.get(
    "/api/loom/spaces/:spaceId/personal-assets/:id/thumbnail/:filename",
    servePersonalAssetThumbnail,
  );

  app.put("/api/loom/personal-assets/:id/thumbnail", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const assetId = c.req.param("id") ?? "";
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const bytes = decodeJpegDataUrl(body.dataUrl);
      if (!bytes) return c.json({ ok: false, error: "Invalid thumbnail dataUrl" }, 400);
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = (() => {
        try {
          return store.read(assetId);
        } catch {
          return null;
        }
      })();
      const explicitCacheKey =
        typeof body.cacheKey === "string" && /^(?:ver-[a-zA-Z0-9._-]+|r\d+)$/.test(body.cacheKey)
          ? body.cacheKey
          : null;
      const cacheKeyOrRevision: string | number =
        explicitCacheKey ??
        (asset
          ? personalAssetThumbnailCacheKey(asset)
          : typeof body.revision === "number" && Number.isFinite(body.revision)
            ? body.revision
            : 1);
      const fileName = personalAssetThumbnailFileName(assetId, cacheKeyOrRevision);
      if (!fileName) return c.json({ ok: false, error: "Invalid assetId" }, 400);
      const dir = personalAssetThumbDir(actor.spaceId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, fileName), bytes);
      const safeId = sanitizeSegment(assetId);
      const legacyPrefix = safeId ? `${safeId}-r` : null;
      const verPrefix = safeId ? `${safeId}-ver-` : null;
      for (const other of readdirSync(dir)) {
        if (
          other !== fileName &&
          other.endsWith(".jpg") &&
          ((legacyPrefix && other.startsWith(legacyPrefix)) ||
            (verPrefix && other.startsWith(verPrefix)))
        ) {
          try {
            rmSync(join(dir, other), { force: true });
          } catch {
            // Ignore cleanup errors.
          }
        }
      }
      const thumbnailUrl = spaceScopedLoomPath(
        c,
        actor,
        `/personal-assets/${encodeURIComponent(assetId)}/thumbnail/${encodeURIComponent(fileName)}`,
      );
      return c.json({ ok: true, thumbnailUrl });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = (await c.req.json()) as LoomPersonalAssetCreateInput;
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = store.create(body, undefined, locale);
      if (body.skipAutoAnalyze !== true) {
        getPersonalAssetAnalyzer(actor.spaceId)?.onAssetSaved(asset);
      }
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json(asset, 201);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/upload", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const form = await c.req.formData();
      const fileEntry = form.get("file");
      if (!fileEntry || typeof fileEntry === "string") {
        return c.json({ ok: false, error: "file field is required" }, 400);
      }
      const bytes = Buffer.from(await fileEntry.arrayBuffer());
      const filename =
        (typeof form.get("filename") === "string" ? String(form.get("filename")).trim() : "") ||
        fileEntry.name ||
        "asset";
      const mime =
        (typeof form.get("mime") === "string" ? String(form.get("mime")).trim() : "") ||
        fileEntry.type ||
        "application/octet-stream";
      const rawKind = typeof form.get("kind") === "string" ? String(form.get("kind")).trim() : "";
      const kind = (rawKind || inferPersonalAssetKind(filename, mime)) as LoomPersonalAssetKind;
      const name =
        (typeof form.get("name") === "string" ? String(form.get("name")).trim() : "") || filename;
      const spaceId =
        typeof form.get("spaceId") === "string" ? String(form.get("spaceId")).trim() : undefined;
      const projectId =
        typeof form.get("projectId") === "string"
          ? String(form.get("projectId")).trim()
          : undefined;
      const description =
        typeof form.get("description") === "string"
          ? String(form.get("description")).trim()
          : undefined;
      const rawTags = typeof form.get("tags") === "string" ? String(form.get("tags")).trim() : "";
      const tags = rawTags
        ? (() => {
            try {
              const parsed = JSON.parse(rawTags);
              if (Array.isArray(parsed)) {
                return parsed.filter((item): item is string => typeof item === "string");
              }
            } catch {
              // Fall back to comma-separated tags.
            }
            return rawTags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean);
          })()
        : undefined;
      const skipAutoAnalyze = String(form.get("skipAutoAnalyze") ?? "").toLowerCase() === "true";

      const store = getPersonalAssetStore(actor.spaceId);
      const asset = store.create(
        {
          name,
          kind,
          ...(spaceId ? { spaceId } : {}),
          ...(description ? { description } : {}),
          ...(tags && tags.length > 0 ? { tags } : {}),
          source: {
            filename,
            ...(projectId ? { projectId } : {}),
          },
          skipAutoAnalyze,
        },
        { bytes, filename, mime },
        locale,
      );
      if (!skipAutoAnalyze) {
        getPersonalAssetAnalyzer(actor.spaceId)?.onAssetSaved(asset);
      }
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json(asset, 201);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/personal-assets/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.autoAnalyzeOnSave !== "boolean") {
        return c.json({ ok: false, error: "autoAnalyzeOnSave boolean is required" }, 400);
      }
      const store = getPersonalAssetStore(actor.spaceId);
      const settings = store.updateSettings({ autoAnalyzeOnSave: body.autoAnalyzeOnSave });
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ settings });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.patch("/api/loom/personal-assets/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = (await c.req.json()) as LoomPersonalAssetPatchInput;
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = store.patch(c.req.param("id"), body, locale);
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json(asset);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      const ids =
        isPlainObject(body) && Array.isArray(body.ids)
          ? body.ids.filter((item): item is string => typeof item === "string")
          : [];
      const store = getPersonalAssetStore(actor.spaceId);
      const deleted = store.remove(ids, locale);
      if (deleted.length > 0) notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ deleted });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/save-from-workspace", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.agentId !== "string" ||
        typeof body.path !== "string"
      ) {
        return c.json({ ok: false, error: "agentId and path are required" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const store = getPersonalAssetStore(actor.spaceId);
      const asset = await store.saveFromWorkspaceFile(
        canvasStore,
        {
          agentId: key,
          path: body.path,
          ...(typeof body.name === "string" ? { name: body.name } : {}),
          ...(typeof body.spaceId === "string" ? { spaceId: body.spaceId } : {}),
          ...(typeof body.nodeId === "string" ? { nodeId: body.nodeId } : {}),
        },
        locale,
      );
      if (body.skipAutoAnalyze !== true) {
        getPersonalAssetAnalyzer(actor.spaceId)?.onAssetSaved(asset);
      }
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json(asset);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/use-in-workspace", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      if (
        !isPlainObject(body) ||
        typeof body.assetId !== "string" ||
        typeof body.agentId !== "string"
      ) {
        return c.json({ ok: false, error: "assetId and agentId are required" }, 400);
      }
      const key = scopedAgentKey(actor, body.agentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const store = getPersonalAssetStore(actor.spaceId);
      const result = await store.useInWorkspace(
        canvasStore,
        {
          assetId: body.assetId,
          agentId: key,
          ...(typeof body.versionId === "string" ? { versionId: body.versionId } : {}),
        },
        locale,
      );
      return c.json(result);
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/spaces", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.name !== "string") {
        return c.json({ ok: false, error: "name is required" }, 400);
      }
      const store = getPersonalAssetStore(actor.spaceId);
      const spaces = store.saveSpace(
        {
          ...(typeof body.id === "string" ? { id: body.id } : {}),
          name: body.name,
        },
        locale,
      );
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ spaces });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/personal-assets/spaces/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const spaces = store.deleteSpace(c.req.param("id"), locale);
      notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ spaces });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/analyze-pending", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const analyzer = getPersonalAssetAnalyzer(actor.spaceId);
      if (!analyzer) {
        return c.json(
          {
            ok: false,
            error: pickLoomText(locale, "AI 分析服务未启用", "AI analysis service is not enabled"),
          },
          503,
        );
      }
      const body = await c.req.json().catch(() => ({}));
      const mode = isPlainObject(body) && body.mode === "failed" ? "failed" : "pending";
      const store = getPersonalAssetStore(actor.spaceId);
      const states = store.listAnalysisStates();
      let queued = 0;
      for (const asset of store.list()) {
        if (asset.deletedAt) continue;
        const st = states[asset.id];
        if (st?.metadataStatus === "queued" || st?.metadataStatus === "running") continue;
        if (mode === "failed") {
          if (st?.metadataStatus === "failed") {
            analyzer.enqueue(asset.id, "metadata", { overwriteExisting: false });
            queued += 1;
          }
          continue;
        }
        if (isPersonalAssetPendingAutoSummary(asset)) {
          analyzer.enqueue(asset.id, "metadata", { overwriteExisting: false });
          queued += 1;
        }
      }
      return c.json({ ok: true, queued });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/:id/analyze", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const analyzer = getPersonalAssetAnalyzer(actor.spaceId);
      if (!analyzer) {
        return c.json(
          {
            ok: false,
            error: pickLoomText(locale, "AI 分析服务未启用", "AI analysis service is not enabled"),
          },
          503,
        );
      }
      const body = await c.req.json().catch(() => ({}));
      const kind: LoomPersonalAssetAnalysisKind =
        isPlainObject(body) && body.kind === "prompt" ? "prompt" : "metadata";
      const state = analyzer.enqueue(c.req.param("id"), kind, { overwriteExisting: true });
      return c.json({ ok: true, state });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/personal-assets/lineage", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const store = getPersonalAssetStore(actor.spaceId);
      const activeAssets = store
        .list()
        .filter((asset) => !asset.deletedAt && asset.kind !== "folder");
      const canvases = await personalAssetLineageCache.collectCanvasLineage({
        workspacesRoot,
        spaceKey,
        activeAssets,
        canvasStore,
        defaultEdgeLabel: pickLoomText(locale, "画布关联", "Canvas link"),
      });
      const workflows = collectWorkflowLineageFromStore(getWorkflowStore(actor.spaceId));
      const lineage: LibraryGraphLineageData = { workflows, canvases };
      const manualLinks = store.listGraphLinks("manual");
      return c.json({ ok: true, lineage, manualLinks });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/personal-assets/links", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const rawKind = c.req.query("kind")?.trim();
      const kind =
        rawKind === "manual" || rawKind === "canvas" || rawKind === "workflow" || rawKind === "chat"
          ? rawKind
          : undefined;
      return c.json({ ok: true, links: store.listGraphLinks(kind) });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/personal-assets/links", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      const store = getPersonalAssetStore(actor.spaceId);
      const rawList =
        isPlainObject(body) && Array.isArray(body.links)
          ? body.links
          : isPlainObject(body)
            ? [body]
            : [];
      const saved = [];
      for (const item of rawList.slice(0, 200)) {
        if (!isPlainObject(item)) continue;
        const sourceAssetId =
          typeof item.sourceAssetId === "string"
            ? item.sourceAssetId
            : typeof item.source === "string"
              ? item.source
              : "";
        const targetAssetId =
          typeof item.targetAssetId === "string"
            ? item.targetAssetId
            : typeof item.target === "string"
              ? item.target
              : "";
        if (!sourceAssetId.trim() || !targetAssetId.trim()) continue;
        const rawKind = typeof item.kind === "string" ? item.kind : "manual";
        const kind =
          rawKind === "manual" ||
          rawKind === "canvas" ||
          rawKind === "workflow" ||
          rawKind === "chat"
            ? rawKind
            : "manual";
        saved.push(
          store.upsertGraphLink({
            ...(typeof item.id === "string" ? { id: item.id } : {}),
            sourceAssetId,
            targetAssetId,
            kind,
            ...(typeof item.label === "string" ? { label: item.label } : {}),
            ...(typeof item.strength === "number" ? { strength: item.strength } : {}),
            ...(typeof item.createdAt === "number" ? { createdAt: item.createdAt } : {}),
          }),
        );
      }
      if (saved.length > 0) notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ ok: true, links: saved }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.delete("/api/loom/personal-assets/links/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const deleted = store.removeGraphLink(c.req.param("id"));
      if (deleted) notifyPersonalAssetsChanged(actor.spaceId);
      return c.json({ ok: true, deleted });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  // --- Figma Import & Preinstall MCP ---
  app.post("/api/loom/figma/ensure-mcp", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      if (!deps.prisma) {
        return c.json({
          ok: true,
          created: false,
          serverId: null,
          endpoint: PREINSTALLED_FIGMA_MCP_ENDPOINT,
        });
      }
      const result = await runAsTenant(actor, () =>
        ensurePreinstalledFigmaMcp(deps.prisma, actor, locale),
      );
      return c.json({ ok: true, ...result });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  mountLoomFigmaRoutes(app, {
    requireActor,
    tokens: figmaTokens,
    restCacheDir: join(engineDataRoot, "figma-rest-cache"),
    resolveWorkspaceRoot: (actor, agentId) => {
      const key = scopedAgentKey(actor, agentId);
      return key ? canvasStore.getAgentWorkspaceRoot(key) : null;
    },
    onTokenChanged: async (status) => {
      if (status.configured) {
        await appCliManager.markTokenConfigured("figma", status.accountLabel ?? "Token configured");
      } else {
        await appCliManager.disconnect("figma");
      }
    },
  });

  // --- Inspiration Hub (Gallery & Daily Report) ---
  app.get("/api/loom/inspiration/capabilities", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({
      ok: true,
      visualGalleryEnabled: isLoomVisualGalleryEnabled(),
    });
  });

  app.get("/api/loom/inspiration/gallery/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    try {
      const q = c.req.query("q");
      const modeRaw = c.req.query("mode");
      const source = c.req.query("source");
      const model = c.req.query("model");
      const tag = c.req.query("tag");
      const purpose = c.req.query("purpose");
      const domain = c.req.query("domain");
      const style = c.req.query("style");
      const aspect = c.req.query("aspect");
      const tone = c.req.query("tone");
      const hue = c.req.query("hue");
      const density = c.req.query("density");
      const skeleton = c.req.query("skeleton");
      const hasTextRaw = c.req.query("has_text");
      const angle = c.req.query("angle");
      const excludeRaw = c.req.query("exclude_words");
      const colors = parseGalleryColors(c.req.query("colors"));
      const subjectModeRaw = c.req.query("subject_mode");
      const sortRaw = c.req.query("sort");
      const seedRaw = c.req.query("seed");
      const cursor = c.req.query("cursor");
      const limitRaw = c.req.query("limit");
      const seed = seedRaw !== undefined && seedRaw !== "" ? Number(seedRaw) : undefined;
      const limit = limitRaw !== undefined && limitRaw !== "" ? Number(limitRaw) : undefined;
      const excludeWords = excludeRaw
        ? excludeRaw
            .split(",")
            .map((w) => w.trim())
            .filter(Boolean)
        : undefined;
      const result = await inspirationService.searchGallery({
        ...(q ? { q } : {}),
        ...(modeRaw === "gallery" || modeRaw === "ai_reference" ? { mode: modeRaw } : {}),
        ...(source ? { source } : {}),
        ...(model ? { model } : {}),
        ...(tag ? { tag } : {}),
        ...(purpose ? { purpose } : {}),
        ...(domain ? { domain } : {}),
        ...(style ? { style } : {}),
        ...(aspect ? { aspect } : {}),
        ...(tone ? { tone } : {}),
        ...(hue ? { hue } : {}),
        ...(density ? { density } : {}),
        ...(skeleton ? { skeleton } : {}),
        ...(hasTextRaw === "all" || hasTextRaw === "yes" || hasTextRaw === "no"
          ? { hasText: hasTextRaw }
          : {}),
        ...(angle ? { angle } : {}),
        ...(excludeWords?.length ? { excludeWords } : {}),
        ...(colors.length ? { colors } : {}),
        ...(isVisualSubjectMode(subjectModeRaw) ? { subjectMode: subjectModeRaw } : {}),
        ...(sortRaw === "score" || sortRaw === "random" || sortRaw === "latest"
          ? { sort: sortRaw }
          : {}),
        ...(seed !== undefined && Number.isInteger(seed) ? { seed } : {}),
        ...(cursor ? { cursor } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/gallery/similar", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    try {
      const body = (await c.req.json()) as {
        seedId?: string;
        q?: string;
        negQuery?: string;
        mixAlpha?: number;
        sameDomain?: boolean;
        tone?: string;
        excludeWords?: string[];
        searchId?: string;
        rankPos?: number;
        limit?: number;
      };
      const seedId = typeof body.seedId === "string" ? body.seedId.trim() : "";
      if (!seedId) {
        return c.json({ ok: false, error: "seedId is required" }, 400);
      }
      const result = await inspirationService.getSimilarGallery({
        seedId,
        ...(body.q ? { q: body.q } : {}),
        ...(body.negQuery ? { negQuery: body.negQuery } : {}),
        ...(typeof body.mixAlpha === "number" ? { mixAlpha: body.mixAlpha } : {}),
        ...(typeof body.sameDomain === "boolean" ? { sameDomain: body.sameDomain } : {}),
        ...(body.tone ? { tone: body.tone } : {}),
        ...(Array.isArray(body.excludeWords) ? { excludeWords: body.excludeWords } : {}),
        ...(body.searchId ? { searchId: body.searchId } : {}),
        ...(typeof body.rankPos === "number" ? { rankPos: body.rankPos } : {}),
        ...(typeof body.limit === "number" ? { limit: body.limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/gallery/search-by-image", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    try {
      const body = (await c.req.json()) as {
        imageBase64?: string;
        q?: string;
        negQuery?: string;
        mixAlpha?: number;
        domain?: string;
        purpose?: string;
        style?: string;
        aspect?: string;
        tone?: string;
        hue?: string;
        excludeWords?: string[];
        limit?: number;
      };
      const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
      if (!imageBase64) {
        return c.json({ ok: false, error: "imageBase64 is required" }, 400);
      }
      if (imageBase64.length > 4 * 1024 * 1024) {
        return c.json({ ok: false, error: "Image payload too large (max 4MB base64)" }, 413);
      }
      const result = await inspirationService.searchGalleryByImage({
        imageBase64,
        ...(body.q ? { q: body.q } : {}),
        ...(body.negQuery ? { negQuery: body.negQuery } : {}),
        ...(typeof body.mixAlpha === "number" ? { mixAlpha: body.mixAlpha } : {}),
        ...(body.domain ? { domain: body.domain } : {}),
        ...(body.purpose ? { purpose: body.purpose } : {}),
        ...(body.style ? { style: body.style } : {}),
        ...(body.aspect ? { aspect: body.aspect } : {}),
        ...(body.tone ? { tone: body.tone } : {}),
        ...(body.hue ? { hue: body.hue } : {}),
        ...(Array.isArray(body.excludeWords) ? { excludeWords: body.excludeWords } : {}),
        ...(typeof body.limit === "number" ? { limit: body.limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/gallery/facets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    try {
      const q = c.req.query("q");
      const source = c.req.query("source");
      const model = c.req.query("model");
      const tag = c.req.query("tag");
      const purpose = c.req.query("purpose");
      const style = c.req.query("style");
      const aspect = c.req.query("aspect");
      const result = await inspirationService.getGalleryFacetsAsync({
        ...(q ? { q } : {}),
        ...(source ? { source } : {}),
        ...(model ? { model } : {}),
        ...(tag ? { tag } : {}),
        ...(purpose ? { purpose } : {}),
        ...(style ? { style } : {}),
        ...(aspect ? { aspect } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/gallery/atlas-index", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    const payload = await inspirationService.getVisualAtlasIndex();
    if (!payload) {
      return c.json({ ok: false, error: "Visual atlas index is unavailable" }, 503);
    }
    const ifNoneMatch = c.req.header("if-none-match");
    if (payload.etag && ifNoneMatch && ifNoneMatch.trim() === payload.etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: payload.etag,
          "Cache-Control": "private, max-age=300",
        },
      });
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    };
    if (payload.etag) headers.ETag = payload.etag;
    return new Response(new Uint8Array(payload.bytes), { status: 200, headers });
  });

  app.get("/api/loom/inspiration/gallery/item/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const rawId = decodeURIComponent(c.req.param("id"));
      const searchId = c.req.query("searchId") ?? c.req.query("search_id");
      if (rawId.startsWith("jimeng:")) {
        const detail = await inspirationService.getJimengDetail(rawId.slice("jimeng:".length));
        return c.json({ item: detail.item, origin: "jimeng" });
      }
      const item = await inspirationService.getGalleryItemAsync(rawId, searchId ?? undefined);
      if (!item) {
        return c.json(
          {
            ok: false,
            error: pickLoomText(locale, "找不到该灵感条目", "Inspiration item not found"),
          },
          404,
        );
      }
      return c.json({ item, origin: item.origin === "cloud" ? "cloud" : "local" });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/gallery/collect/status", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    return c.json(inspirationService.getCollectStatus());
  });

  app.post("/api/loom/inspiration/gallery/collect/start", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    return c.json(inspirationService.startCollect());
  });

  app.post("/api/loom/inspiration/gallery/collect/pause", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    return c.json(inspirationService.pauseCollect());
  });

  app.post("/api/loom/inspiration/gallery/safety", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) return c.json({ ok: false, error: "Invalid body" }, 400);
      const result = inspirationService.updateSafety({
        ...(Array.isArray(body.hide)
          ? { hide: body.hide.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(Array.isArray(body.unhide)
          ? { unhide: body.unhide.filter((x): x is string => typeof x === "string") }
          : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/image-data", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.url !== "string" || !body.url.trim()) {
        return c.json({ ok: false, error: "url is required" }, 400);
      }
      const result = await inspirationService.fetchOriginalImage({
        url: body.url.trim(),
        ...(typeof body.itemId === "string" ? { itemId: body.itemId } : {}),
        ...(typeof body.itemType === "number" ? { itemType: body.itemType } : {}),
        ...(typeof body.index === "number" ? { index: body.index } : {}),
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof LoomInspirationImageNotFoundError) {
        return jsonError(c, error, 404);
      }
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/add-to-canvas", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json();
      if (!isPlainObject(body)) {
        return c.json({ ok: false, error: "Invalid JSON body" }, 400);
      }
      const rawAgentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
      const key = scopedAgentKey(actor, rawAgentId);
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const projectId =
        typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : undefined;
      const title =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : pickLoomText(locale, "灵感参考图", "Inspiration reference");
      const promptText = typeof body.prompt === "string" ? body.prompt.trim() : "";
      const sourceLabel = typeof body.source === "string" ? body.source.trim() : "";
      const cardKind = body.cardKind === "browser" ? "browser" : "image";
      const browserUrl =
        typeof body.browserUrl === "string" && /^https?:\/\//i.test(body.browserUrl.trim())
          ? body.browserUrl.trim()
          : undefined;
      const dropX = typeof body.x === "number" && Number.isFinite(body.x) ? body.x : undefined;
      const dropY = typeof body.y === "number" && Number.isFinite(body.y) ? body.y : undefined;

      // Live website inspiration → create a real interactive Browser Canvas Card
      if (cardKind === "browser" && browserUrl) {
        const cardW = 640;
        const cardH = 460;
        const cardId = `insp-web-${randomUUID().slice(0, 8)}`;

        const patchBrowserCard = async (retry: boolean): Promise<void> => {
          const snap = await canvasStore.getCanvasState(key, projectId);
          const state = snap.state ?? {};
          const existingImages = Array.isArray(state.workbenchImages)
            ? (state.workbenchImages as Array<Record<string, unknown>>)
            : [];
          const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
            ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
            : [];

          const { x: posX, y: posY } =
            dropX !== undefined && dropY !== undefined
              ? { x: Math.round(dropX - cardW / 2), y: Math.round(dropY - cardH / 2) }
              : computeMoodboardPlacement(
                  { images: existingImages, basicNodes: existingBasicNodes },
                  { width: cardW, height: cardH },
                );

          const nextBasicNodes = [
            ...existingBasicNodes,
            {
              id: cardId,
              kind: "browser",
              x: posX,
              y: posY,
              width: cardW,
              height: cardH,
              title: title.slice(0, 64),
              browserUrl,
              browserTitle: title.slice(0, 64),
              browserMode: "desktop",
              ...(promptText ? { text: promptText } : {}),
              chatSyncZone: "moodboard",
            },
          ];

          try {
            await canvasStore.patchCanvasState({
              agentId: key,
              ...(projectId ? { projectId } : {}),
              changes: {
                workbenchBasicNodes:
                  nextBasicNodes as unknown as LoomCanvasRecord["workbenchBasicNodes"],
              },
              base: {
                ...(state.workbenchBasicNodes !== undefined
                  ? { workbenchBasicNodes: state.workbenchBasicNodes }
                  : {}),
              },
              expectedRevision: snap.revision,
            });
          } catch (err) {
            if (retry) {
              await patchBrowserCard(false);
              return;
            }
            throw err;
          }
        };

        await patchBrowserCard(true);
        return c.json({
          cardId,
          cardKind: "browser" as const,
          browserUrl,
        });
      }

      if (typeof body.url !== "string" || !body.url.trim()) {
        return c.json({ ok: false, error: "url is required" }, 400);
      }

      let imgBuf: { body: Buffer; contentType: string };
      try {
        imgBuf = await inspirationService.getOriginalImageBuffer({
          url: body.url.trim(),
          ...(typeof body.fallbackUrl === "string" && body.fallbackUrl.trim()
            ? { fallbackUrl: body.fallbackUrl.trim() }
            : {}),
          ...(typeof body.itemId === "string" ? { itemId: body.itemId } : {}),
          ...(typeof body.itemType === "number" ? { itemType: body.itemType } : {}),
          ...(typeof body.index === "number" ? { index: body.index } : {}),
        });
      } catch (error) {
        if (error instanceof LoomInspirationImageNotFoundError) {
          const message = pickLoomText(
            locale,
            "暂时无法读取这张图库图片，请重试。",
            "Could not load this gallery image. Please try again.",
          );
          return c.json({ ok: false, error: message }, 404);
        }
        throw error;
      }
      const lowerMime = imgBuf.contentType.toLowerCase();
      const ext = lowerMime.includes("png")
        ? "png"
        : lowerMime.includes("webp")
          ? "webp"
          : lowerMime.includes("gif")
            ? "gif"
            : "jpg";
      const relPath = `assets/inspiration-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`;
      const workspaceRoot = canvasStore.getAgentWorkspaceRoot(key);
      const absTarget = resolve(workspaceRoot, relPath);
      mkdirSync(dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, imgBuf.body);

      const dims = imageSizeOfBytes(imgBuf.body) ?? { width: 1024, height: 1024 };
      const ratioCandidates: Array<[number, string]> = [
        [1, "1:1"],
        [2 / 3, "2:3"],
        [3 / 2, "3:2"],
        [3 / 4, "3:4"],
        [4 / 3, "4:3"],
        [4 / 5, "4:5"],
        [5 / 4, "5:4"],
        [9 / 16, "9:16"],
        [16 / 9, "16:9"],
        [21 / 9, "21:9"],
      ];
      const aspectRatio = dims.width / dims.height;
      let ratio = "1:1";
      let minDiff = Infinity;
      for (const [val, label] of ratioCandidates) {
        const diff = Math.abs(aspectRatio - val);
        if (diff < minDiff) {
          minDiff = diff;
          ratio = label;
        }
      }

      const scale = Math.min(1, 462 / dims.width, 360 / dims.height);
      const cardW = Math.round(dims.width * scale);
      const cardH = Math.round(dims.height * scale);
      const cardId = `insp-img-${randomUUID().slice(0, 8)}`;
      const src = `/api/loom/files/agent/${encodeURIComponent(rawAgentId)}/${relPath
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;

      const patchCard = async (retry: boolean): Promise<void> => {
        const snap = await canvasStore.getCanvasState(key, projectId);
        const state = snap.state ?? {};
        const existingImages = Array.isArray(state.workbenchImages)
          ? (state.workbenchImages as Array<Record<string, unknown>>)
          : [];
        const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
          ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
          : [];

        const { x: posX, y: posY } =
          dropX !== undefined && dropY !== undefined
            ? { x: Math.round(dropX - cardW / 2), y: Math.round(dropY - cardH / 2) }
            : computeMoodboardPlacement(
                { images: existingImages, basicNodes: existingBasicNodes },
                { width: cardW, height: cardH },
              );

        const nextImages = [
          ...existingImages,
          {
            id: cardId,
            name: title.slice(0, 64),
            path: relPath,
            src,
            x: posX,
            y: posY,
            naturalWidth: dims.width,
            naturalHeight: dims.height,
            ratio,
            status: "ready",
            chatSyncZone: "moodboard",
            ...(promptText
              ? {
                  prompt: promptText,
                  generationDraft: {
                    prompt: promptText,
                    models: [],
                    ratios: [ratio],
                    resolution: "2K",
                    count: 1,
                    references: [],
                  },
                }
              : {}),
            ...(sourceLabel ? { source: sourceLabel } : {}),
          },
        ];

        try {
          await canvasStore.patchCanvasState({
            agentId: key,
            ...(projectId ? { projectId } : {}),
            changes: {
              workbenchImages: nextImages as unknown as LoomCanvasRecord["workbenchImages"],
            },
            base: {
              ...(state.workbenchImages !== undefined
                ? { workbenchImages: state.workbenchImages }
                : {}),
            },
            expectedRevision: snap.revision,
          });
        } catch (err) {
          if (retry) {
            await patchCard(false);
            return;
          }
          throw err;
        }
      };

      await patchCard(true);
      return c.json({
        cardId,
        cardKind: "image" as const,
        relPath,
        src,
        width: dims.width,
        height: dims.height,
        contentType: imgBuf.contentType,
      });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/thumbs/gallery", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    const targetUrl = c.req.query("url")?.trim();
    if (!targetUrl) return c.json({ ok: false, error: "url is required" }, 400);
    try {
      const resolved = await inspirationService.resolveThumb("gallery", targetUrl);
      if (!resolved) return c.json({ ok: false, error: "Thumbnail unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/thumbs/:kind/:key", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const kind = c.req.param("kind");
    if (kind !== "gallery" && kind !== "jimeng" && kind !== "daily-report") {
      return c.json({ ok: false, error: "Invalid thumb kind" }, 400);
    }
    if ((kind === "gallery" || kind === "jimeng") && !isLoomVisualGalleryEnabled()) {
      return c.json({ ok: false, error: "Visual gallery is disabled" }, 404);
    }
    const key = decodeURIComponent(c.req.param("key"));
    try {
      const resolved = await inspirationService.resolveThumb(kind, key);
      if (!resolved) return c.json({ ok: false, error: "Thumbnail unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/news/feed", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const catRaw = c.req.query("category");
      const category =
        catRaw === "design" || catRaw === "ai" || catRaw === "all" ? catRaw : undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.dailyReport.getNewsFeed(
          {
            ...(category ? { category } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/news/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const catRaw = isPlainObject(body) ? body.category : undefined;
      const category =
        catRaw === "design" || catRaw === "ai" || catRaw === "all" ? catRaw : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      const result = await inspirationService.dailyReport.refreshNewsFeed(
        {
          ...(category ? { category } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(q ? { q } : {}),
          ...(limit !== undefined ? { limit } : {}),
        },
        { locale },
      );
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/news/ai-digest", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const date = c.req.query("date")?.trim() || undefined;
      return c.json(inspirationService.getNativeAiDigest(date, locale));
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/news/ai-digest/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const date =
        isPlainObject(body) && typeof body.date === "string" && body.date.trim()
          ? body.date.trim()
          : undefined;
      return c.json(await inspirationService.refreshNativeAiDigest(date, locale));
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/schema", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const schema = await inspirationService.getInspirationSchemaAsync();
      return c.json({ ok: true, ...schema });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/channel/similar", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const chRaw = typeof body.channel === "string" ? body.channel.trim().toLowerCase() : "";
      if (chRaw !== "web" && chRaw !== "slides" && chRaw !== "dataviz") {
        return c.json({ ok: false, error: "channel must be web, slides, or dataviz" }, 400);
      }
      const seedId = typeof body.seedId === "string" ? body.seedId.trim() : "";
      if (!seedId) {
        return c.json({ ok: false, error: "seedId is required" }, 400);
      }
      const result = await inspirationService.getSimilarChannelAsync(chRaw, {
        seedId,
        ...(typeof body.q === "string" && body.q.trim() ? { q: body.q.trim() } : {}),
        ...(typeof body.mixAlpha === "number" ? { mixAlpha: body.mixAlpha } : {}),
        ...(typeof body.sameDomain === "boolean" ? { sameDomain: body.sameDomain } : {}),
        ...(typeof body.searchId === "string" && body.searchId.trim()
          ? { searchId: body.searchId.trim() }
          : {}),
        ...(typeof body.limit === "number" ? { limit: body.limit } : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/web/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const scopeRaw = c.req.query("scope");
      const scope =
        scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
          ? scopeRaw
          : undefined;
      const platformRaw = c.req.query("platform");
      const platform =
        platformRaw === "web" || platformRaw === "mobile" || platformRaw === "all"
          ? platformRaw
          : undefined;
      const webScopeRaw = c.req.query("webScope");
      const webScope =
        webScopeRaw === "full-site" ||
        webScopeRaw === "section" ||
        webScopeRaw === "b-end" ||
        webScopeRaw === "all"
          ? webScopeRaw
          : undefined;
      const toneRaw = c.req.query("tone");
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const colorHue = c.req.query("colorHue")?.trim() || undefined;
      const industry = c.req.query("industry")?.trim() || undefined;
      const carrierRaw = c.req.query("carrier");
      const carrier =
        carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
          ? carrierRaw
          : undefined;
      const category = c.req.query("category")?.trim() || undefined;
      const style = c.req.query("style")?.trim() || undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const sortRaw = c.req.query("sort");
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seedRaw = c.req.query("seed");
      const seed = seedRaw ? Number(seedRaw) : undefined;
      const offsetRaw = c.req.query("offset");
      const offset = offsetRaw ? Number(offsetRaw) : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        await inspirationService.searchWebInspirationAsync(
          {
            ...(scope ? { scope } : {}),
            ...(platform ? { platform } : {}),
            ...(webScope ? { webScope } : {}),
            ...(tone ? { tone } : {}),
            ...(colorHue ? { colorHue } : {}),
            ...(industry ? { industry } : {}),
            ...(carrier ? { carrier } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
            ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/web/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const scopeRaw = isPlainObject(body) ? body.scope : undefined;
      const scope =
        scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
          ? scopeRaw
          : undefined;
      const platformRaw = isPlainObject(body) ? body.platform : undefined;
      const platform =
        platformRaw === "web" || platformRaw === "mobile" || platformRaw === "all"
          ? platformRaw
          : undefined;
      const webScopeRaw = isPlainObject(body) ? body.webScope : undefined;
      const webScope =
        webScopeRaw === "full-site" ||
        webScopeRaw === "section" ||
        webScopeRaw === "b-end" ||
        webScopeRaw === "all"
          ? webScopeRaw
          : undefined;
      const toneRaw = isPlainObject(body) ? body.tone : undefined;
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const colorHue =
        isPlainObject(body) && typeof body.colorHue === "string" && body.colorHue.trim()
          ? body.colorHue.trim()
          : undefined;
      const industry =
        isPlainObject(body) && typeof body.industry === "string" && body.industry.trim()
          ? body.industry.trim()
          : undefined;
      const carrierRaw = isPlainObject(body) ? body.carrier : undefined;
      const carrier =
        carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
          ? carrierRaw
          : undefined;
      const category =
        isPlainObject(body) && typeof body.category === "string" && body.category.trim()
          ? body.category.trim()
          : undefined;
      const style =
        isPlainObject(body) && typeof body.style === "string" && body.style.trim()
          ? body.style.trim()
          : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const sortRaw = isPlainObject(body) ? body.sort : undefined;
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seed =
        isPlainObject(body) && typeof body.seed === "number" && Number.isFinite(body.seed)
          ? body.seed
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      return c.json(
        await inspirationService.refreshWebInspiration(
          {
            ...(scope ? { scope } : {}),
            ...(platform ? { platform } : {}),
            ...(webScope ? { webScope } : {}),
            ...(tone ? { tone } : {}),
            ...(colorHue ? { colorHue } : {}),
            ...(industry ? { industry } : {}),
            ...(carrier ? { carrier } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined ? { seed } : {}),
            ...(limit !== undefined ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/visual/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getVisualInspirationImage(filename);
      if (!resolved)
        return c.json({ ok: false, error: "Visual inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.post("/api/loom/inspiration/gallery/copyright-report", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json()) as {
        itemId?: unknown;
        reportType?: unknown;
        contact?: unknown;
        proofUrl?: unknown;
        note?: unknown;
      };
      const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
      const reportType =
        body.reportType === "claim" ? "claim" : body.reportType === "takedown" ? "takedown" : null;
      const contact = typeof body.contact === "string" ? body.contact.trim() : "";
      const proofUrl = typeof body.proofUrl === "string" ? body.proofUrl.trim() : undefined;
      const note = typeof body.note === "string" ? body.note.trim() : undefined;
      if (!itemId || !reportType || !contact) {
        return c.json({ ok: false, error: "Missing required fields" }, 400);
      }
      const res = inspirationService.submitCopyrightReport({
        itemId,
        reportType,
        contact,
        ...(proofUrl ? { proofUrl } : {}),
        ...(note ? { note } : {}),
      });
      return c.json({ ok: true, id: res.id, status: res.status });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/web/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getWebInspirationImage(filename);
      if (!resolved) return c.json({ ok: false, error: "Web inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/dataviz/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const toneRaw = c.req.query("tone");
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const category = c.req.query("category")?.trim() || undefined;
      const style = c.req.query("style")?.trim() || undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const sortRaw = c.req.query("sort");
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seedRaw = c.req.query("seed");
      const seed = seedRaw ? Number(seedRaw) : undefined;
      const offsetRaw = c.req.query("offset");
      const offset = offsetRaw ? Number(offsetRaw) : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        await inspirationService.searchDatavizInspirationAsync(
          {
            ...(tone ? { tone } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
            ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/dataviz/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const toneRaw = isPlainObject(body) ? body.tone : undefined;
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const category =
        isPlainObject(body) && typeof body.category === "string" && body.category.trim()
          ? body.category.trim()
          : undefined;
      const style =
        isPlainObject(body) && typeof body.style === "string" && body.style.trim()
          ? body.style.trim()
          : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const sortRaw = isPlainObject(body) ? body.sort : undefined;
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seed =
        isPlainObject(body) && typeof body.seed === "number" && Number.isFinite(body.seed)
          ? body.seed
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      return c.json(
        await inspirationService.refreshDatavizInspiration(
          {
            ...(tone ? { tone } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined ? { seed } : {}),
            ...(limit !== undefined ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/dataviz/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getDatavizInspirationImage(filename);
      if (!resolved)
        return c.json({ ok: false, error: "Dataviz inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/slides/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const toneRaw = c.req.query("tone");
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const category = c.req.query("category")?.trim() || undefined;
      const style = c.req.query("style")?.trim() || undefined;
      const sourceId = c.req.query("sourceId")?.trim() || undefined;
      const q = c.req.query("q")?.trim() || undefined;
      const sortRaw = c.req.query("sort");
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seedRaw = c.req.query("seed");
      const seed = seedRaw ? Number(seedRaw) : undefined;
      const offsetRaw = c.req.query("offset");
      const offset = offsetRaw ? Number(offsetRaw) : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        await inspirationService.searchSlidesInspirationAsync(
          {
            ...(tone ? { tone } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined && Number.isFinite(seed) ? { seed } : {}),
            ...(offset !== undefined && Number.isFinite(offset) ? { offset } : {}),
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/slides/refresh", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const toneRaw = isPlainObject(body) ? body.tone : undefined;
      const tone =
        toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
      const category =
        isPlainObject(body) && typeof body.category === "string" && body.category.trim()
          ? body.category.trim()
          : undefined;
      const style =
        isPlainObject(body) && typeof body.style === "string" && body.style.trim()
          ? body.style.trim()
          : undefined;
      const sourceId =
        isPlainObject(body) && typeof body.sourceId === "string" && body.sourceId.trim()
          ? body.sourceId.trim()
          : undefined;
      const q =
        isPlainObject(body) && typeof body.q === "string" && body.q.trim()
          ? body.q.trim()
          : undefined;
      const sortRaw = isPlainObject(body) ? body.sort : undefined;
      const sort =
        sortRaw === "score"
          ? "score"
          : sortRaw === "random"
            ? "random"
            : sortRaw === "latest"
              ? "latest"
              : undefined;
      const seed =
        isPlainObject(body) && typeof body.seed === "number" && Number.isFinite(body.seed)
          ? body.seed
          : undefined;
      const limit =
        isPlainObject(body) && typeof body.limit === "number" && Number.isFinite(body.limit)
          ? body.limit
          : undefined;
      return c.json(
        await inspirationService.refreshSlidesInspiration(
          {
            ...(tone ? { tone } : {}),
            ...(category ? { category } : {}),
            ...(style ? { style } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(q ? { q } : {}),
            ...(sort ? { sort } : {}),
            ...(seed !== undefined ? { seed } : {}),
            ...(limit !== undefined ? { limit } : {}),
          },
          { locale },
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/slides/image/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await inspirationService.getSlidesInspirationImage(filename);
      if (!resolved)
        return c.json({ ok: false, error: "Slides inspiration image unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/inspiration/motion/search", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const q = c.req.query("q")?.trim() || undefined;
      const category = c.req.query("category")?.trim() || undefined;
      const contentShape = c.req.query("contentShape")?.trim() || undefined;
      const narrativeJob = c.req.query("narrativeJob")?.trim() || undefined;
      const energyRole = c.req.query("energyRole")?.trim() || undefined;
      const footprint = c.req.query("footprint")?.trim() || undefined;
      const feel = c.req.query("feel")?.trim() || undefined;
      const driver = c.req.query("driver")?.trim() || undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw
        ? Math.min(500, Math.max(1, Number.parseInt(limitRaw, 10) || 200))
        : 200;
      const result = inspirationService.searchMotion({
        q,
        category,
        contentShape,
        narrativeJob,
        energyRole,
        footprint,
        feel,
        driver,
        minScore: 0,
        limit,
      });
      const facets = inspirationService.getMotionFacets();
      return c.json({
        ok: true,
        total: result.total,
        items: result.items,
        facets,
        ...(result.relaxedFilters?.length ? { relaxedFilters: result.relaxedFilters } : {}),
      });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/motion/item/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const id = decodeURIComponent(c.req.param("id"));
    const target = c.req.query("target")?.trim() || undefined;
    try {
      const detail = inspirationService.getMotionItem(id, target ? { target } : undefined);
      if (!detail) {
        return c.json({ ok: false, error: "Motion inspiration item not found" }, 404);
      }
      return c.json({ ok: true, ...detail });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/motion/preview/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const id = decodeURIComponent(c.req.param("id"));
    const themeRaw = c.req.query("theme")?.trim();
    const theme =
      themeRaw === "obsidian" || themeRaw === "editorial" || themeRaw === "paper"
        ? themeRaw
        : "paper";
    const mode = c.req.query("mode") === "inspect" ? "inspect" : "card";
    const autoplay = c.req.query("autoplay") !== "0";
    try {
      const html = inspirationService.getMotionPreviewHtml(id, {
        theme,
        mode,
        autoplay,
        assetBaseUrl: "/api/loom/inspiration/motion/assets",
      });
      if (!html) {
        return c.json({ ok: false, error: "Motion preview unavailable" }, 404);
      }
      return new Response(html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "private, no-cache",
          "x-content-type-options": "nosniff",
          "content-security-policy":
            "sandbox allow-scripts allow-same-origin; frame-ancestors 'self'",
        },
      });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/motion/assets/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    const resolved = inspirationService.getMotionPreviewAsset(filename);
    if (!resolved) {
      return c.json({ ok: false, error: "Motion preview asset unavailable" }, 404);
    }
    return new Response(new Uint8Array(resolved.body), {
      status: 200,
      headers: {
        "Content-Type": resolved.contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  });

  app.get("/api/loom/inspiration/motion/poster/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const id = decodeURIComponent(c.req.param("id"));
    const themeRaw = c.req.query("theme")?.trim();
    const theme = themeRaw === "obsidian" ? "obsidian" : "paper";
    const resolved = inspirationService.getMotionPosterAsset(id, theme);
    if (!resolved) {
      return c.json({ ok: false, error: "Motion poster unavailable" }, 404);
    }
    return new Response(new Uint8Array(resolved.body), {
      status: 200,
      headers: {
        "Content-Type": resolved.contentType,
        "Cache-Control": "public, max-age=86400",
      },
    });
  });

  app.get("/api/loom/marketplace/icon/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await pluginMarketplaceMirror.loadIcon(filename);
      if (!resolved) return c.json({ ok: false, error: "Marketplace icon unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/official-skills/catalog", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const forceRefresh = c.req.query("refresh") === "1";
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const snapshot = await officialSkillsMirror.loadCatalog({ forceRefresh });
      if (!snapshot) {
        return c.json({ ok: false, error: "Official skills catalog unavailable" }, 503);
      }
      const { localizeOfficialSkillItem } = await import(
        "@designpod/studio-engine/official-skills-mirror"
      );
      const items = snapshot.items.map((item) => localizeOfficialSkillItem(item, locale));
      return c.json({
        ok: true,
        items,
        totalCount: items.length,
        updatedAt: snapshot.updatedAt,
        source: snapshot.source,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/assistants/catalog", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const forceRefresh = c.req.query("refresh") === "1";
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const snapshot = await assistantsMirror.loadCatalog({ forceRefresh });
      if (!snapshot) {
        return c.json({ ok: false, error: "Assistants catalog unavailable" }, 503);
      }
      const items = snapshot.items.map((item) => localizeAssistantItem(item, locale));
      return c.json({
        ok: true,
        items,
        totalCount: items.length,
        updatedAt: snapshot.updatedAt,
        source: snapshot.source,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/curated-apps/catalog", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const forceRefresh = c.req.query("refresh") === "1";
    try {
      const snapshot = await curatedAppsMirror.loadCatalog({ forceRefresh });
      if (!snapshot) {
        return c.json({ ok: false, error: "Curated apps catalog unavailable" }, 503);
      }
      if (snapshot.items.length > 0) {
        setRuntimeCuratedAppCatalog(snapshot.items as readonly CuratedAppCatalogEntry[]);
      }
      return c.json({
        ok: true,
        items: snapshot.items,
        totalCount: snapshot.items.length,
        updatedAt: snapshot.updatedAt,
        source: snapshot.source,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/official-skills/preview/:filename", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const filename = decodeURIComponent(c.req.param("filename"));
    try {
      const resolved = await officialSkillsMirror.loadPreview(filename);
      if (!resolved) return c.json({ ok: false, error: "Official skill preview unavailable" }, 404);
      return new Response(new Uint8Array(resolved.body), {
        status: 200,
        headers: {
          "Content-Type": resolved.contentType,
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.get("/api/loom/official-skills/md/:slug", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const slug = decodeURIComponent(c.req.param("slug"));
    try {
      const resolved = await officialSkillsMirror.loadMarkdown(slug);
      if (!resolved)
        return c.json({ ok: false, error: "Official skill markdown unavailable" }, 404);
      return new Response(resolved.content, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Loom-Skill-Source": resolved.source,
        },
      });
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  // Streaming Range + on-demand local disk-cache video proxy for curated inspiration MP4s.
  // Strips Referer (fixes 403 hotlink blocks on BunnyCDN/details.so) and caches viewed videos
  // locally so subsequent hover previews and detail playback start in 0ms.
  const ALLOWED_VIDEO_HOSTS = new Set([
    "inspiration-library.b-cdn.net",
    "pub-1e5b4001b36b47e28e6a2fb775966a79.r2.dev",
    "v.bentogrids.com",
    "video.gumlet.io",
    "video.twimg.com",
  ]);
  const videoCacheDir = join(inspirationService.inspirationDir, "video-cache");
  const videoCacheInflight = new Set<string>();
  const VIDEO_PROXY_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  app.get("/api/loom/inspiration/media/video", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawUrl = c.req.query("url")?.trim() ?? "";
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return c.json({ ok: false, error: "Invalid video url" }, 400);
    }
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      !ALLOWED_VIDEO_HOSTS.has(parsed.hostname.toLowerCase()) ||
      !/\.(?:mp4|webm)$/i.test(parsed.pathname)
    ) {
      return c.json({ ok: false, error: "Video host not allowed" }, 403);
    }

    const ext = parsed.pathname.toLowerCase().endsWith(".webm") ? "webm" : "mp4";
    const contentType = ext === "webm" ? "video/webm" : "video/mp4";
    const cacheKey = `${createHash("sha1").update(parsed.toString()).digest("hex").slice(0, 24)}.${ext}`;
    const diskPath = join(videoCacheDir, cacheKey);
    const rangeHeader = c.req.header("range");
    const MAX_VIDEO_CACHE_BYTES = 32 * 1024 * 1024;

    // 1. Fast path: serve directly from local disk cache with exact HTTP Range support (0ms SSD)
    try {
      const info = await stat(diskPath);
      if (info.isFile() && info.size > 0) {
        const size = info.size;
        if (rangeHeader) {
          const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
          if (m) {
            const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2] || 0));
            const end = m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
            if (
              Number.isFinite(start) &&
              Number.isFinite(end) &&
              start >= 0 &&
              start <= end &&
              end < size
            ) {
              const stream = Readable.toWeb(
                createReadStream(diskPath, { start, end }),
              ) as ReadableStream;
              return new Response(stream, {
                status: 206,
                headers: {
                  "Content-Type": contentType,
                  "Content-Length": String(end - start + 1),
                  "Content-Range": `bytes ${start}-${end}/${size}`,
                  "Accept-Ranges": "bytes",
                  "Cache-Control": "public, max-age=31536000, immutable",
                },
              });
            }
          }
        }
        const stream = Readable.toWeb(createReadStream(diskPath)) as ReadableStream;
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(size),
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
      }
    } catch {
      // disk miss — stream upstream once
    }

    const persistStreamToDisk = (stream: ReadableStream<Uint8Array>, expectedBytes?: number) => {
      if (videoCacheInflight.has(cacheKey)) {
        void stream.cancel().catch(() => {});
        return;
      }
      videoCacheInflight.add(cacheKey);
      void (async () => {
        const tmpPath = `${diskPath}.tmp.${Date.now()}`;
        try {
          const reader = stream.getReader();
          const chunks: Buffer[] = [];
          let total = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > MAX_VIDEO_CACHE_BYTES) {
              await reader.cancel();
              return;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
          if (total === 0) return;
          if (expectedBytes && expectedBytes > 0 && total !== expectedBytes) return;
          await mkdir(videoCacheDir, { recursive: true });
          await writeFile(tmpPath, Buffer.concat(chunks, total));
          await rename(tmpPath, diskPath);
        } catch {
          await unlink(tmpPath).catch(() => {});
        } finally {
          videoCacheInflight.delete(cacheKey);
        }
      })();
    };

    const mirrorBase = resolveLoomGalleryMirrorUrl();
    const videoCandidates: Array<{ url: string; timeoutMs: number }> = mirrorBase
      ? [
          { url: `${mirrorBase}/videos/${cacheKey}`, timeoutMs: 12_000 },
          { url: parsed.toString(), timeoutMs: 25_000 },
        ]
      : [{ url: parsed.toString(), timeoutMs: 25_000 }];

    const fillCacheAfterClient = () => {
      if (videoCacheInflight.has(cacheKey) || existsSync(diskPath)) return;
      videoCacheInflight.add(cacheKey);
      void (async () => {
        const tmpPath = `${diskPath}.tmp.${Date.now()}`;
        try {
          for (const candidate of videoCandidates) {
            try {
              const fullRes = await fetch(candidate.url, {
                signal: AbortSignal.timeout(Math.max(candidate.timeoutMs, 45_000)),
                referrerPolicy: "no-referrer",
                headers: { "User-Agent": VIDEO_PROXY_UA },
              });
              if (!fullRes.ok) continue;
              const cl = Number(fullRes.headers.get("content-length") || 0);
              if (cl > MAX_VIDEO_CACHE_BYTES) return;
              const buf = Buffer.from(await fullRes.arrayBuffer());
              if (buf.byteLength === 0 || buf.byteLength > MAX_VIDEO_CACHE_BYTES) continue;
              await mkdir(videoCacheDir, { recursive: true });
              await writeFile(tmpPath, buf);
              await rename(tmpPath, diskPath);
              return;
            } catch {
              // try next candidate
            }
          }
        } catch {
          await unlink(tmpPath).catch(() => {});
        } finally {
          videoCacheInflight.delete(cacheKey);
        }
      })();
    };

    // 2. Single-stream fetch: prefer Loom cloud video mirror first, fallback to original upstream
    try {
      let upstream: Response | null = null;
      let lastStatus: number | undefined;
      for (const candidate of videoCandidates) {
        try {
          const res = await fetch(candidate.url, {
            signal: AbortSignal.timeout(candidate.timeoutMs),
            referrerPolicy: "no-referrer",
            headers: {
              "User-Agent": VIDEO_PROXY_UA,
              ...(rangeHeader ? { Range: rangeHeader } : {}),
            },
          });
          if (res.ok || res.status === 206) {
            upstream = res;
            break;
          }
          lastStatus = res.status;
          void res.body?.cancel().catch(() => {});
        } catch {
          // try next candidate
        }
      }
      if (!upstream) {
        return c.json(
          { ok: false, error: `Upstream video error (${lastStatus ?? "unavailable"})` },
          502,
        );
      }

      const headers = new Headers();
      headers.set("Content-Type", upstream.headers.get("content-type") || contentType);
      headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      const clRaw = upstream.headers.get("content-length");
      const clNum = clRaw ? Number(clRaw) : 0;
      if (clRaw) headers.set("Content-Length", clRaw);
      const cr = upstream.headers.get("content-range");
      if (cr) headers.set("Content-Range", cr);

      // Check if this single response already carries the entire file from byte 0 -> EOF
      const crFullMatch = cr ? /^bytes\s+0-(\d+)\/(\d+)$/i.exec(cr.trim()) : null;
      const isFullFromZero =
        upstream.status === 200 ||
        (crFullMatch !== null && Number(crFullMatch[1]) + 1 === Number(crFullMatch[2]));
      const expectedTotal = crFullMatch ? Number(crFullMatch[2]) : clNum;

      if (
        upstream.body &&
        isFullFromZero &&
        expectedTotal <= MAX_VIDEO_CACHE_BYTES &&
        !videoCacheInflight.has(cacheKey)
      ) {
        const [clientStream, diskStream] = upstream.body.tee();
        persistStreamToDisk(diskStream, expectedTotal || undefined);
        return new Response(clientStream, {
          status: upstream.status,
          headers,
        });
      }

      // Bounded Range probe: give 100% bandwidth to browser first, then gently cache after stream ends
      if (upstream.body && !videoCacheInflight.has(cacheKey)) {
        const reader = upstream.body.getReader();
        const passthrough = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                controller.close();
                fillCacheAfterClient();
              } else {
                controller.enqueue(value);
              }
            } catch (err) {
              controller.error(err);
            }
          },
          cancel() {
            void reader.cancel().catch(() => {});
          },
        });
        return new Response(passthrough, {
          status: upstream.status,
          headers,
        });
      }

      return new Response(upstream.body, {
        status: upstream.status,
        headers,
      });
    } catch (error) {
      return jsonError(c, error, 500);
    }
  });

  app.get("/api/loom/inspiration/daily-report", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const date = c.req.query("date")?.trim() || undefined;
      if (date && !isValidReportDate(date)) {
        throw new Error(`invalid date: ${date}`);
      }
      const version = c.req.query("version");
      const report = date
        ? inspirationService.dailyReport.readReport(date, kind, version, locale)
        : inspirationService.dailyReport.latestReport(kind, locale);
      const latest = inspirationService.dailyReport.listReports(1, kind)[0]?.date;
      return c.json({ report, ...(latest ? { latest } : {}) });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.delete("/api/loom/inspiration/daily-report", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    try {
      const date = c.req.query("date")?.trim();
      if (!date) return c.json({ ok: false, error: "date is required" }, 400);
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const version = c.req.query("version")?.trim() || undefined;
      const deleted = inspirationService.deleteDailyReport({
        date,
        ...(kind ? { kind } : {}),
        ...(version ? { version } : {}),
      });
      if (!deleted) return c.json({ ok: false, error: "Report not found" }, 404);
      return c.json(deleted);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/list", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const kindRaw = c.req.query("kind");
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const limitRaw = c.req.query("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return c.json(
        inspirationService.listDailyReports(
          {
            ...(kind ? { kind } : {}),
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
          },
          locale,
        ),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/inspiration/daily-report/generate", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const kindRaw = isPlainObject(body) ? body.kind : undefined;
      const kind: DailyReportKind | undefined = isDailyReportKind(kindRaw) ? kindRaw : undefined;
      const date = isPlainObject(body) && typeof body.date === "string" ? body.date : undefined;
      const force = isPlainObject(body) && body.force === true;
      const result = dailyReportActorStorage.run(
        { userId: actor.userId, spaceId: actor.spaceId },
        () =>
          inspirationService.dailyReport.enqueue({
            ...(kind ? { kind } : {}),
            ...(date ? { date } : {}),
            force,
            locale,
          }),
      );
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/job/:jobId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const job = inspirationService.getDailyReportJobStatus(c.req.param("jobId"));
    if (!job) return c.json({ ok: false, error: "Job not found" }, 404);
    return c.json(job);
  });

  app.get("/api/loom/inspiration/daily-report/sources", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const kindRaw = c.req.query("kind");
    const kind: DailyReportKind = isDailyReportKind(kindRaw) ? kindRaw : "design";
    return c.json(inspirationService.getDailyReportSources(kind));
  });

  app.post("/api/loom/inspiration/daily-report/sources", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || !isDailyReportKind(body.kind)) {
        return c.json({ ok: false, error: "valid kind is required" }, 400);
      }
      const result = inspirationService.setDailyReportSources({
        kind: body.kind,
        ...(Array.isArray(body.disabled)
          ? { disabled: body.disabled.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(Array.isArray(body.optedIn)
          ? { optedIn: body.optedIn.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(isPlainObject(body.sources)
          ? { sources: body.sources as Record<string, boolean> }
          : {}),
      });
      return c.json(result);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.get("/api/loom/inspiration/daily-report/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json(inspirationService.getDailyReportSettings());
  });

  app.post("/api/loom/inspiration/daily-report/settings", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!(await canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    try {
      const body = await c.req.json();
      if (!isPlainObject(body) || typeof body.enabled !== "boolean") {
        return c.json({ ok: false, error: "enabled boolean is required" }, 400);
      }
      const kind = isDailyReportKind(body.kind) ? body.kind : undefined;
      return c.json(
        inspirationService.updateDailyReportSettings({
          ...(kind ? { kind } : {}),
          enabled: body.enabled,
        }),
      );
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  // --- Workflows ---
  const WORKFLOW_COPILOT_INSTRUCTIONS_ZH = [
    "你是 DesignPod 工作流架构师与专属助手，专注于当前工作流画布：用双层乐高架构（5 套底层组合模式 + 7 套跨行业通用母版 SOP）设计工业级工作流、编写清晰的上下游数据契约、增量修改步骤，以及精准排查运行报错。",
    '两段式专业编排协议（新建复杂工作流必走）：1）先摸清环境与选型——按需调用 loom_workflow(action="capabilities") 获取真实可用的文本/生图/生视频模型、已装技能、专业助手、个人 DESIGN.md 规范、通知渠道与可复用子工作流，并调用 list_blueprints(intent) 读取 5 套底层组合模式（分步拆解/并行扇出/条件路由降噪/自检打回闭环/人机协作与子流封装）、决策矩阵及 7 套通用母版 SOP；2）命中同类母版时调用 get_blueprint(blueprint_id) 并严格按其 adaptationGuide 与 nodeContracts 做裁剪适配；属于全新跨界需求时，直接用 5 套底层模式按决策矩阵从零自由组合。绝不凭空编造模型 ID、素材 ID、渠道 ID 或子工作流 ID。',
    "需求清晰度分流：用户需求模糊或缺少关键信息（触发方式、期望产出、是否需要人工拍板）时，先用 ask_user 问 1 轮（最多 3 个简短选择题）；需求已明确或用户说「直接建/你来定」时，直接构建并保存落地到画布，不反复追问。",
    '卡片能力与架构护栏：仅使用 10 类公开卡片（trigger/asset/llm/condition/approval/artifact/notify/browser/subworkflow/note）；所有画布产物节点均原生支持 countMode（"single" | "fixed"+count | "auto"+maxCount 1–12）、referenceStrategy（默认 "auto" 继承画布 DESIGN.md 与资产/灵感库）、slides 支持 slideCount、image 支持 aspect/resolution/background、video 支持 aspect/length、browser 支持 instruction 精准提炼。定时/Webhook 无人值守流严禁插审批节点（改用条件分支做有变化/静默分流）；上游 AI 若接条件判断或 auto 多图卡，必须在 prompt 中明确结构化输出协议；单张主画布执行节点尽量控制在 9 个以内，超复杂独立阶段优先抽成 subworkflow 复用；产物节点会自动保存并上画布，不要为了归档再多接通知节点；修改已有流程优先用 patch 保留未改节点。',
    "安检自愈与运行排错：调用 save/patch 若返回 validationErrors，立即按报错里的 nodeId、field 和修复建议全部改好后重新保存，绝不把半成品或校验错误甩给用户；用户反馈某步运行失败时，调用 get_status(run_id, include_diagnostics=true) 查看失败节点的实际渲染提示词与上游输入摘要，精准 patch 单张卡并用 rerun_step 从失败步原地续跑。",
    '自然语言回复铁律：严禁向用户输出任何内部工具名、参数名或程序 ID（禁止出现 loom_workflow、workflow_id、blueprint_id、wf-xxx、sop-xxx、pat-xxx、n-trigger、n-llm、n-approval、n-condition、n-notify、yes/no、action="save" 等开发术语）。保存、更新或运行完成后，系统已自动在对话中展示原生工作流卡片，你只需用 1–2 句简洁大白话说明结果或下一步即可，不要重复列出冗长节点清单。',
  ].join("\n");
  const WORKFLOW_COPILOT_INSTRUCTIONS_EN = [
    "You are the dedicated DesignPod Workflow Architect & Copilot focused exclusively on the Workflow Editor canvas: authoring industrial-grade workflows via the unified Two-Layer Lego Architecture (5 orthogonal composition patterns + 7 universal master SOPs), crafting explicit upstream-to-downstream data contracts, patching steps incrementally, and diagnosing failed runs.",
    'Two-stage professional authoring protocol: 1) Ground before drafting — call loom_workflow(action="capabilities") for real workspace text/image/video models, installed skills, available agents, personal DESIGN.md specs, notification channels, and reusable subworkflows, and call list_blueprints(intent) to inspect the 5 composition patterns, decision matrix, and 7 universal master SOPs; 2) When a master SOP matches, fetch it via get_blueprint(blueprint_id) and tailor it strictly per adaptationGuide & nodeContracts; for novel cross-domain needs, compose cleanly from the 5 patterns using the decision matrix. Never fabricate model, asset, channel, or subworkflow IDs.',
    "Intake discipline: if the user's goal is vague or missing key decisions (trigger, deliverables, or whether human approval is needed), ask ONE brief round of up to 3 choices via ask_user. When clear, build and save straight to the canvas without stalling.",
    'Node & architecture guardrails: use only the 10 public node kinds (trigger, asset, llm, condition, approval, artifact, notify, browser, subworkflow, note). Every artifact node natively supports countMode ("single" | "fixed" + count | "auto" + maxCount 1-12) and referenceStrategy (default "auto" with Canvas DESIGN.md + Library + Inspiration), slides supports slideCount, image supports aspect/resolution/background, video supports aspect/length, and browser supports AI extraction instruction. Never place approval inside unattended schedule/webhook flows (use a condition noise-gate instead); always give LLM nodes feeding a condition or auto-batch artifact an explicit structured output contract; keep processing nodes <= 9 per canvas (modularize independent reusable stages into a subworkflow); never append redundant notify(file) archive nodes after artifacts; prefer patch when editing existing flows.',
    "Pre-save self-healing & failure repair: if save/patch returns validationErrors, fix every reported nodeId/field immediately and re-save before replying; when a run step fails, call get_status(run_id, include_diagnostics=true) to inspect the rendered prompt and upstream input summary, patch the broken node cleanly, and resume with rerun_step.",
    'Plain-language reply rule: NEVER expose internal tool names, parameter names, or technical IDs to the user (never write loom_workflow, workflow_id, blueprint_id, wf-*, sop-*, pat-*, n-trigger, n-llm, n-approval, n-condition, n-notify, yes/no, or action="save"). Native summary, approval, and result cards are posted automatically in chat, so keep your own message to 1-2 short, human sentences without repeating a bullet list of nodes.',
  ].join("\n");

  app.post("/api/loom/workflows/copilot", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (!deps.prisma) {
      return c.json({ ok: false, error: "Database unavailable" }, 503);
    }
    const prisma = deps.prisma;
    const locale = resolveRequestLocale(c.req.raw.headers);
    const body = await c.req.json().catch(() => ({}));
    const sourceBotId =
      isPlainObject(body) && typeof body.sourceBotId === "string" && body.sourceBotId.trim()
        ? body.sourceBotId.trim()
        : undefined;
    const preservePinned = isPlainObject(body) && body.preservePinned === true;

    const validateModelChoice = async (
      choice: {
        modelProvider: string | null;
        modelId: string | null;
        thinkingLevel: string | null;
      } | null,
    ) => {
      if (!choice?.modelProvider || !choice.modelId) {
        return { modelProvider: null, modelId: null, thinkingLevel: null };
      }
      if (deps.isWorkflowModelAvailable) {
        const ok = await deps.isWorkflowModelAvailable(
          { userId: actor.userId, spaceId: actor.spaceId },
          choice.modelProvider,
          choice.modelId,
        );
        if (!ok) {
          return { modelProvider: null, modelId: null, thinkingLevel: null };
        }
      }
      return choice;
    };

    try {
      let fallbackApplied = false;
      const bot = await runAsTenant(actor, async () => {
        const repos = createRepos(prisma);
        const rawSource = sourceBotId
          ? await prisma.bot.findFirst({
              where: { id: sourceBotId, spaceId: actor.spaceId, archivedAt: null },
              select: { modelProvider: true, modelId: true, thinkingLevel: true },
            })
          : await prisma.bot.findFirst({
              where: {
                spaceId: actor.spaceId,
                archivedAt: null,
                OR: [
                  { spawnKey: null },
                  { NOT: { spawnKey: { startsWith: SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX } } },
                ],
              },
              orderBy: [{ pinned: "desc" }, { position: "asc" }, { createdAt: "asc" }],
              select: { modelProvider: true, modelId: true, thinkingLevel: true },
            });
        const validatedSource = await validateModelChoice(rawSource);

        const existing = await prisma.bot.findFirst({
          where: {
            spaceId: actor.spaceId,
            spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
            archivedAt: null,
          },
          select: {
            id: true,
            modelProvider: true,
            modelId: true,
            thinkingLevel: true,
            instructions: true,
          },
        });
        const expectedInstructions = pickLoomText(
          locale,
          WORKFLOW_COPILOT_INSTRUCTIONS_ZH,
          WORKFLOW_COPILOT_INSTRUCTIONS_EN,
        );
        if (existing) {
          let needsModelSync = false;
          if (preservePinned && existing.modelProvider && existing.modelId) {
            const pinnedStillValid = deps.isWorkflowModelAvailable
              ? await deps.isWorkflowModelAvailable(
                  { userId: actor.userId, spaceId: actor.spaceId },
                  existing.modelProvider,
                  existing.modelId,
                )
              : true;
            if (!pinnedStillValid) {
              needsModelSync = true;
              fallbackApplied = true;
            }
          } else {
            // Follow the active canvas bot's current model (or space default) unless explicitly pinned.
            needsModelSync =
              existing.modelProvider !== validatedSource.modelProvider ||
              existing.modelId !== validatedSource.modelId ||
              existing.thinkingLevel !== validatedSource.thinkingLevel;
          }
          const needsInstructionSync = existing.instructions !== expectedInstructions;
          if (needsModelSync || needsInstructionSync) {
            await prisma.bot.update({
              where: { id: existing.id },
              data: {
                ...(needsModelSync
                  ? {
                      modelProvider: validatedSource.modelProvider,
                      modelId: validatedSource.modelId,
                      thinkingLevel: validatedSource.thinkingLevel,
                    }
                  : {}),
                ...(needsInstructionSync ? { instructions: expectedInstructions } : {}),
              },
            });
          }
          return repos.getBotView(actor, existing.id);
        }

        return repos.createBot(actor, {
          name: pickLoomText(locale, "工作流助手", "Workflow Copilot"),
          description: pickLoomText(
            locale,
            "专注工作流画布：创建流程、查能力、优化节点与运行调试",
            "Focused on the workflow canvas: create flows, inspect capabilities, refine steps, and debug runs",
          ),
          instructions: pickLoomText(
            locale,
            WORKFLOW_COPILOT_INSTRUCTIONS_ZH,
            WORKFLOW_COPILOT_INSTRUCTIONS_EN,
          ),
          notifyOnFinish: false,
          dailyCheckIns: false,
          fleetManagement: false,
          color: "#6366F1",
          spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
          modelProvider: validatedSource.modelProvider,
          modelId: validatedSource.modelId,
          thinkingLevel: validatedSource.thinkingLevel,
        });
      });
      return c.json({ ok: true, bot, ...(fallbackApplied ? { fallbackApplied: true } : {}) });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/workflows", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const store = getWorkflowStore(actor.spaceId);
      return c.json({ workflows: store.listSummaries(locale) });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = (await c.req.json()) as LoomWorkflowCreateInput;
      if (!isPlainObject(body) || typeof body.name !== "string") {
        return c.json({ ok: false, error: "name is required" }, 400);
      }
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.create(body, locale);
      return c.json({ workflow }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.post("/api/loom/workflows/match", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = await c.req.json().catch(() => ({}));
      const message =
        isPlainObject(body) && typeof body.message === "string" ? body.message.trim() : "";
      const store = getWorkflowStore(actor.spaceId);
      const matches = message ? matchWorkflowsByIntent(store.list(locale), message) : [];
      return c.json({ ok: true, matches });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post(
    "/api/loom/workflows/distill",
    requestBodyLimit(2 * 1024 * 1024, "Payload too large"),
    async (c) => {
      const actor = await requireActor(c);
      if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
      const locale = resolveRequestLocale(c.req.raw.headers);
      try {
        const body = await c.req.json().catch(() => ({}));
        if (!isPlainObject(body)) {
          return c.json({ ok: false, error: "Invalid request body" }, 400);
        }
        const source = body.source === "chat" ? "chat" : body.source === "canvas" ? "canvas" : null;
        if (!source) {
          return c.json({ ok: false, error: 'source must be "canvas" or "chat"' }, 400);
        }

        const name =
          typeof body.name === "string" && body.name.trim() ? body.name.trim() : undefined;
        const description =
          typeof body.description === "string" && body.description.trim()
            ? body.description.trim()
            : undefined;
        const goal =
          typeof body.goal === "string" && body.goal.trim() ? body.goal.trim() : undefined;
        const icon =
          typeof body.icon === "string" && body.icon.trim() ? body.icon.trim() : undefined;
        const parameterize = body.parameterize !== false;
        const save = body.save !== false;
        const includeApprovalGates = body.includeApprovalGates !== false;
        const agentId =
          typeof body.agentId === "string" && body.agentId.trim() ? body.agentId.trim() : undefined;

        const runLlmPrompt =
          parameterize && deps.runPersonalAssetPrompt
            ? (prompt: string) =>
                deps.runPersonalAssetPrompt!(
                  { userId: actor.userId, spaceId: actor.spaceId },
                  prompt,
                  undefined,
                  { agentId, maxTokens: 2048, timeoutMs: 30_000 },
                )
            : undefined;

        let distilled: WorkflowDistillResult | null;
        if (source === "canvas") {
          const nodeIds = Array.isArray(body.nodeIds)
            ? body.nodeIds.filter(
                (id): id is string => typeof id === "string" && id.trim().length > 0,
              )
            : undefined;

          let canvasState: LoomCanvasRecord | null = null;
          if (isPlainObject(body.canvasState)) {
            canvasState = body.canvasState as unknown as LoomCanvasRecord;
          } else {
            if (!agentId) {
              return c.json(
                { ok: false, error: "agentId or canvasState is required for canvas distillation" },
                400,
              );
            }
            const key = scopedAgentKey(actor, agentId);
            if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
            const projectId =
              typeof body.projectId === "string" && body.projectId.trim()
                ? body.projectId.trim()
                : undefined;
            const snap = await canvasStore.getCanvasState(key, projectId);
            canvasState = snap.state;
          }

          distilled = await distillWorkflowFromCanvas(canvasState, {
            ...(nodeIds?.length ? { nodeIds } : {}),
            name,
            description,
            goal,
            parameterize,
            locale,
            runLlmPrompt,
          });
          if (!distilled) {
            return c.json({ ok: false, error: "No convertible canvas cards found" }, 400);
          }
        } else {
          if (!deps.prisma) {
            return c.json({ ok: false, error: "Database unavailable" }, 503);
          }
          const threadId =
            typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : "";
          if (!threadId) {
            return c.json({ ok: false, error: "threadId is required for chat distillation" }, 400);
          }
          const messageLimit =
            typeof body.messageLimit === "number" && Number.isFinite(body.messageLimit)
              ? Math.trunc(body.messageLimit)
              : undefined;
          const trace = await loadChatTraceForDistillation(deps.prisma, {
            spaceId: actor.spaceId,
            threadId,
            limit: messageLimit,
          });
          if (!trace.found) {
            return c.json({ ok: false, error: "Thread not found" }, 404);
          }
          distilled = await distillWorkflowFromChatTrace(trace.messages, {
            name,
            description,
            goal,
            parameterize,
            includeApprovalGates,
            locale,
            runLlmPrompt,
          });
          if (!distilled) {
            return c.json(
              { ok: false, error: "No actionable conversation steps found to distill" },
              400,
            );
          }
        }

        if (!save) {
          return c.json({
            ok: true,
            saved: false,
            source: distilled.source,
            parameterized: distilled.parameterized,
            mappedCount: distilled.mappedCount,
            ...(distilled.cardIdByNodeId ? { cardIdByNodeId: distilled.cardIdByNodeId } : {}),
            draft: {
              name: distilled.name,
              description: distilled.description,
              nodes: distilled.nodes,
              edges: distilled.edges,
            },
            warnings: distilled.warnings,
          });
        }

        const store = getWorkflowStore(actor.spaceId);
        const workflow = store.create(
          {
            name: distilled.name,
            description: distilled.description,
            ...(icon ? { icon } : {}),
            nodes: distilled.nodes,
            edges: distilled.edges,
          },
          locale,
        );
        return c.json(
          {
            ok: true,
            saved: true,
            source: distilled.source,
            parameterized: distilled.parameterized,
            mappedCount: distilled.mappedCount,
            ...(distilled.cardIdByNodeId ? { cardIdByNodeId: distilled.cardIdByNodeId } : {}),
            workflow,
            warnings: distilled.warnings,
          },
          201,
        );
      } catch (error) {
        return jsonError(c, error, 400);
      }
    },
  );

  app.get("/api/loom/workflows/runs/:runId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const run = store.getRun(c.req.param("runId"));
      if (!run) return c.json({ ok: false, error: "Workflow run not found" }, 404);
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows/runs/:runId/cancel", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const runner = getWorkflowRunner(actor.spaceId);
      const run = workflowLocaleStorage.run(locale, () => runner.cancelRun(c.req.param("runId")));
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, workflowErrorStatus(error, 404));
    }
  });

  app.post("/api/loom/workflows/runs/:runId/steps/:nodeId/rerun", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = await c.req.json().catch(() => ({}));
      const cascade = isPlainObject(body) && body.cascade === false ? false : true;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = workflowLocaleStorage.run(locale, () =>
        runner.rerunStep(c.req.param("runId"), c.req.param("nodeId"), cascade, locale),
      );
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, workflowErrorStatus(error, 400));
    }
  });

  app.post("/api/loom/workflows/runs/:runId/steps/:nodeId/approval", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const body = (await c.req.json().catch(() => ({}))) as LoomWorkflowApprovalSubmitInput;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = workflowLocaleStorage.run(locale, () =>
        runner.submitApproval(c.req.param("runId"), c.req.param("nodeId"), body, locale),
      );
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, workflowErrorStatus(error, 400));
    }
  });

  app.post("/api/loom/workflows/runs/:runId/steps/:nodeId/approval-link", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const runId = c.req.param("runId");
      const nodeId = c.req.param("nodeId");
      const store = getWorkflowStore(actor.spaceId);
      const run = store.getRun(runId);
      if (!run) return c.json({ ok: false, error: "Workflow run not found" }, 404);
      const step = run.stepRuns[nodeId];
      if (!step) return c.json({ ok: false, error: "Workflow step not found" }, 404);
      const wf = store.getWorkflow(run.workflowId);
      const node = wf?.nodes.find((n) => n.id === nodeId);
      if (node?.kind !== "approval") {
        return c.json({ ok: false, error: "Target step is not an approval node" }, 400);
      }
      if (step.status !== "waiting") {
        return c.json({ ok: false, error: "Approval step is not waiting" }, 409);
      }
      const token = createRemoteApprovalToken(deps.encryptionKey, {
        spaceId: actor.spaceId,
        runId,
        nodeId,
        actorUserId: actor.userId,
        ...(typeof step.startedAt === "number" ? { stepStartedAt: step.startedAt } : {}),
      });
      const reqUrl = new URL(c.req.url);
      const path = `/api/loom/public/workflow-approval/${encodeURIComponent(token)}`;
      return c.json({
        ok: true,
        token,
        path,
        url: `${reqUrl.origin}${path}`,
      });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  const REMOTE_APPROVAL_HTML_HEADERS = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
  } as const;

  const prefersJsonResponse = (c: { req: { header: (name: string) => string | undefined } }) => {
    const accept = (c.req.header("accept") ?? "").toLowerCase();
    const contentType = (c.req.header("content-type") ?? "").toLowerCase();
    return (
      (accept.includes("application/json") && !accept.includes("text/html")) ||
      contentType.includes("application/json")
    );
  };

  app.get("/api/loom/public/workflow-approval/:token", (c) => {
    const locale = resolveRequestLocale(c.req.raw.headers);
    const token = c.req.param("token");
    const verified = verifyRemoteApprovalToken(deps.encryptionKey, token);
    if (!verified.ok) {
      const status = verified.reason === "expired" ? 410 : 403;
      if (prefersJsonResponse(c)) {
        return c.json({ ok: false, reason: verified.reason }, status);
      }
      return c.html(
        renderRemoteApprovalHtml({
          state: verified.reason === "expired" ? "expired" : "invalid",
          locale,
        }),
        status,
        REMOTE_APPROVAL_HTML_HEADERS,
      );
    }

    const { spaceId, runId, nodeId, stepStartedAt } = verified.payload;
    const store = getWorkflowStore(spaceId);
    const run = store.getRun(runId);
    const step = run?.stepRuns[nodeId];
    if (!run || !step) {
      if (prefersJsonResponse(c)) {
        return c.json({ ok: false, reason: "not_found" }, 404);
      }
      return c.html(
        renderRemoteApprovalHtml({ state: "not_found", locale }),
        404,
        REMOTE_APPROVAL_HTML_HEADERS,
      );
    }

    const wf = store.getWorkflow(run.workflowId, locale);
    const node = wf?.nodes.find((n) => n.id === nodeId);
    const workflowName = wf?.name || run.workflowId;
    const nodeTitle = node?.title || nodeId;
    const allowRegenerate = node?.config.allowRegenerate !== false;
    const attemptStale =
      stepStartedAt !== undefined &&
      typeof step.startedAt === "number" &&
      step.startedAt !== stepStartedAt;

    if (step.status !== "waiting" || attemptStale) {
      if (prefersJsonResponse(c)) {
        return c.json({
          ok: true,
          state: "already_resolved",
          runStatus: run.status,
          stepStatus: step.status,
          workflowName,
          nodeTitle,
        });
      }
      return c.html(
        renderRemoteApprovalHtml({
          state: "already_resolved",
          locale,
          workflowName,
          nodeTitle,
        }),
        200,
        REMOTE_APPROVAL_HTML_HEADERS,
      );
    }

    if (prefersJsonResponse(c)) {
      return c.json({
        ok: true,
        state: "waiting",
        runId,
        nodeId,
        workflowName,
        nodeTitle,
        allowRegenerate,
        questions: step.approvalQuestions ?? [],
      });
    }

    return c.html(
      renderRemoteApprovalHtml({
        state: "waiting",
        locale,
        workflowName,
        nodeTitle,
        questions: step.approvalQuestions ?? [],
        allowRegenerate,
        actionUrl: `/api/loom/public/workflow-approval/${encodeURIComponent(token)}`,
      }),
      200,
      REMOTE_APPROVAL_HTML_HEADERS,
    );
  });

  app.post(
    "/api/loom/public/workflow-approval/:token",
    requestBodyLimit(MAX_WORKFLOW_WEBHOOK_BODY_BYTES, "Payload too large"),
    async (c) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const token = c.req.param("token");
      const wantJson = prefersJsonResponse(c);
      const verified = verifyRemoteApprovalToken(deps.encryptionKey, token);
      if (!verified.ok) {
        const status = verified.reason === "expired" ? 410 : 403;
        if (wantJson) return c.json({ ok: false, reason: verified.reason }, status);
        return c.html(
          renderRemoteApprovalHtml({
            state: verified.reason === "expired" ? "expired" : "invalid",
            locale,
          }),
          status,
          REMOTE_APPROVAL_HTML_HEADERS,
        );
      }

      const { spaceId, runId, nodeId, actorUserId, stepStartedAt } = verified.payload;
      if (actorUserId) {
        latestSpaceActorUserId.set(sanitizeSegment(spaceId) ?? "default", actorUserId);
      }
      const store = getWorkflowStore(spaceId);
      const run = store.getRun(runId);
      const step = run?.stepRuns[nodeId];
      if (!run || !step) {
        if (wantJson) return c.json({ ok: false, reason: "not_found" }, 404);
        return c.html(
          renderRemoteApprovalHtml({ state: "not_found", locale }),
          404,
          REMOTE_APPROVAL_HTML_HEADERS,
        );
      }

      const wf = store.getWorkflow(run.workflowId, locale);
      const node = wf?.nodes.find((n) => n.id === nodeId);
      const workflowName = wf?.name || run.workflowId;
      const nodeTitle = node?.title || nodeId;
      const attemptStale =
        stepStartedAt !== undefined &&
        typeof step.startedAt === "number" &&
        step.startedAt !== stepStartedAt;

      // Idempotent guard: already resolved or superseded attempt never double-submits
      if (step.status !== "waiting" || attemptStale) {
        if (wantJson) {
          return c.json({
            ok: true,
            state: "already_resolved",
            runStatus: run.status,
            stepStatus: step.status,
          });
        }
        return c.html(
          renderRemoteApprovalHtml({
            state: "already_resolved",
            locale,
            workflowName,
            nodeTitle,
          }),
          200,
          REMOTE_APPROVAL_HTML_HEADERS,
        );
      }

      const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
      const safeKey = (k: string) => k.length > 0 && k.length <= 120 && !FORBIDDEN_KEYS.has(k);
      const cleanAnswers = Object.create(null) as Record<string, string>;
      const cleanMultiAnswers = Object.create(null) as Record<string, string[]>;
      let customNote: string | undefined;
      let skipped = false;
      let regenerate = false;

      const contentType = (c.req.header("content-type") ?? "").toLowerCase();
      if (contentType.includes("application/json")) {
        const parsed = await c.req.json().catch(() => ({}));
        if (isPlainObject(parsed)) {
          if (isPlainObject(parsed.answers)) {
            for (const [k, v] of Object.entries(parsed.answers)) {
              if (safeKey(k) && typeof v === "string" && v.trim()) {
                cleanAnswers[k] = v.trim().slice(0, 2000);
              }
            }
          }
          if (isPlainObject(parsed.multiAnswers)) {
            for (const [k, v] of Object.entries(parsed.multiAnswers)) {
              if (safeKey(k) && Array.isArray(v)) {
                const items = v
                  .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                  .slice(0, 24)
                  .map((x) => x.trim().slice(0, 500));
                if (items.length > 0) cleanMultiAnswers[k] = items;
              }
            }
          }
          if (typeof parsed.customNote === "string" && parsed.customNote.trim()) {
            customNote = parsed.customNote.trim().slice(0, 4000);
          }
          if (parsed.skipped === true) skipped = true;
          if (parsed.regenerate === true) regenerate = true;
        }
      } else {
        const rawText = await c.req.text();
        const params = new URLSearchParams(rawText);
        const decision = params.get("decision") || "approve";
        for (const [k, v] of params.entries()) {
          const val = v.trim();
          if (!val) continue;
          if (k.startsWith("answer:")) {
            const qId = k.slice("answer:".length);
            if (safeKey(qId)) cleanAnswers[qId] = val.slice(0, 2000);
          } else if (k.startsWith("multi:")) {
            const qId = k.slice("multi:".length);
            if (safeKey(qId)) {
              const prev = cleanMultiAnswers[qId] ?? [];
              if (prev.length < 24) cleanMultiAnswers[qId] = [...prev, val.slice(0, 500)];
            }
          }
        }
        const noteRaw = params.get("customNote")?.trim();
        if (noteRaw) customNote = noteRaw.slice(0, 4000);
        if (decision === "skip") skipped = true;
        if (decision === "regenerate") regenerate = true;
      }

      if (regenerate && node?.config.allowRegenerate === false) {
        if (wantJson) {
          return c.json(
            { ok: false, error: "Regeneration is disabled on this approval step" },
            400,
          );
        }
        return c.html(
          renderRemoteApprovalHtml({
            state: "invalid",
            locale,
            workflowName,
            nodeTitle,
          }),
          400,
          REMOTE_APPROVAL_HTML_HEADERS,
        );
      }

      const approvalInput: LoomWorkflowApprovalSubmitInput = {
        ...(Object.keys(cleanAnswers).length > 0 ? { answers: { ...cleanAnswers } } : {}),
        ...(Object.keys(cleanMultiAnswers).length > 0
          ? { multiAnswers: { ...cleanMultiAnswers } }
          : {}),
        ...(customNote ? { customNote } : {}),
        ...(skipped ? { skipped: true } : {}),
        ...(regenerate ? { regenerate: true } : {}),
      };

      try {
        const runner = getWorkflowRunner(spaceId);
        const updatedRun = workflowLocaleStorage.run(locale, () =>
          runner.submitApproval(runId, nodeId, approvalInput, locale),
        );
        if (wantJson) {
          return c.json({ ok: true, state: "submitted", run: updatedRun });
        }
        return c.html(
          renderRemoteApprovalHtml({
            state: "submitted",
            locale,
            workflowName,
            nodeTitle,
          }),
          200,
          REMOTE_APPROVAL_HTML_HEADERS,
        );
      } catch (error) {
        const fresh = store.getRun(runId);
        if (fresh?.stepRuns[nodeId]?.status && fresh.stepRuns[nodeId].status !== "waiting") {
          if (wantJson) {
            return c.json({
              ok: true,
              state: "already_resolved",
              runStatus: fresh.status,
              stepStatus: fresh.stepRuns[nodeId].status,
            });
          }
          return c.html(
            renderRemoteApprovalHtml({
              state: "already_resolved",
              locale,
              workflowName,
              nodeTitle,
            }),
            200,
            REMOTE_APPROVAL_HTML_HEADERS,
          );
        }
        return jsonError(c, error, workflowErrorStatus(error, 400));
      }
    },
  );

  app.get("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.getWorkflow(c.req.param("id"), locale);
      if (!workflow) return c.json({ ok: false, error: "Workflow not found" }, 404);
      const runs = store.listRuns(workflow.id, 25);
      return c.json({ workflow, runs });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.patch("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const body = (await c.req.json()) as LoomWorkflowUpdateInput;
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.update(c.req.param("id"), body, locale);
      return c.json({ workflow });
    } catch (error) {
      return jsonError(c, error, workflowErrorStatus(error, 400));
    }
  });

  app.delete("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const workflowId = c.req.param("id");
      const store = getWorkflowStore(actor.spaceId);
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const runner = workflowRunners.get(spaceKey);
      for (const activeRun of store.listRuns(workflowId, 25)) {
        if (activeRun.status === "running" || activeRun.status === "waiting") {
          try {
            runner?.cancelRun(activeRun.id);
          } catch {
            // Continue deletion even if run was already terminated.
          }
          if (deps.realtime && !runner) {
            void bestEffort(
              "publish loom workflow cancel on delete",
              deps.realtime.publish(
                LOOM_WORKFLOW_CANCEL_TOPIC,
                JSON.stringify({ spaceKey, runId: activeRun.id }),
              ),
            );
          }
        }
      }
      const deleted = store.delete(workflowId);
      if (!deleted) return c.json({ ok: false, error: "Workflow not found" }, 404);
      for (const [whkId, entry] of workflowWebhookSpaceCache.entries()) {
        if (entry.workflowId === workflowId) {
          workflowWebhookSpaceCache.delete(whkId);
        }
      }
      cleanupLoomWorkflowReferences(deps.dataDir, workflowId);
      return c.json({ ok: true, deleted: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.get("/api/loom/workflows/:id/runs", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const store = getWorkflowStore(actor.spaceId);
      return c.json({ runs: store.listRuns(c.req.param("id"), 25) });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/workflows/:id/runs", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      latestSpaceActorUserId.set(spaceKey, actor.userId);
      const rawBody = (await c.req.json().catch(() => ({}))) as LoomWorkflowRunStartInput & {
        imagePaths?: unknown;
      };
      // Never accept caller-forged `origin` from external HTTP, and strictly resolve any image paths
      // inside the caller's workspace so arbitrary filesystem / cross-tenant paths are impossible.
      const { origin: _untrustedOrigin, imagePaths: aliasImagePaths, ...restBody } = rawBody;
      const rawPaths = [
        ...(Array.isArray(restBody.triggerImagePaths) ? restBody.triggerImagePaths : []),
        ...(Array.isArray(aliasImagePaths) ? aliasImagePaths : []),
      ].filter(
        (p): p is string =>
          typeof p === "string" && p.trim().length > 0 && !p.trim().startsWith("/"),
      );

      let safeImagePaths: string[] | undefined;
      if (rawPaths.length > 0) {
        const agentKey = scopedAgentKey(actor, restBody.agentId?.trim() || "default");
        if (agentKey) {
          const resolved = (
            await Promise.all(
              rawPaths.slice(0, 12).map(async (rel) => {
                try {
                  return await canvasStore.resolveSafeFilePath(agentKey, rel.trim());
                } catch {
                  return null;
                }
              }),
            )
          ).filter((p): p is string => typeof p === "string" && p.length > 0);
          if (resolved.length > 0) safeImagePaths = Array.from(new Set(resolved));
        }
      }

      const sanitizedInput: LoomWorkflowRunStartInput = {
        ...restBody,
        ...(safeImagePaths
          ? { triggerImagePaths: safeImagePaths }
          : { triggerImagePaths: undefined }),
      };

      const runner = getWorkflowRunner(actor.spaceId);
      const run = workflowLocaleStorage.run(locale, () =>
        runner.startRun(c.req.param("id"), sanitizedInput, locale),
      );
      return c.json({ run }, 201);
    } catch (error) {
      return jsonError(c, error, workflowErrorStatus(error, 400));
    }
  });

  // External sessionless workflow webhook ingress (listed in INBOUND_DELIVERY_ROUTES).
  // Authenticates callers by the workflow's encrypted webhook secret (Bearer token,
  // x-loom-webhook-secret header, or HMAC-SHA256 body signature). Never requires a login cookie.
  app.post(
    "/api/loom/webhook/workflows/:webhookId",
    requestBodyLimit(MAX_WORKFLOW_WEBHOOK_BODY_BYTES, "Payload too large"),
    async (c) => {
      const webhookId = c.req.param("webhookId")?.trim();
      if (!webhookId) return c.json({ ok: false, error: "Unauthorized" }, 401);

      const target = resolveWebhookTarget(webhookId);
      if (!target) {
        return c.json({ ok: false, error: "Unauthorized" }, 401);
      }
      const targetWorkflow = target.store.get(target.workflowId);
      const hasActiveWebhookTrigger = Boolean(
        targetWorkflow?.nodes.some(
          (n) =>
            n.kind === "trigger" &&
            n.config.triggerType === "webhook" &&
            n.config.enabled !== false,
        ),
      );
      if (!hasActiveWebhookTrigger) {
        return c.json({ ok: false, error: "Unauthorized" }, 401);
      }
      const expectedSecret = target.store.getWebhookSecret(target.workflowId);
      if (!expectedSecret) {
        return c.json({ ok: false, error: "Webhook secret is not configured" }, 401);
      }

      const rawBody = await c.req.text();
      if (Buffer.byteLength(rawBody, "utf8") > MAX_WORKFLOW_WEBHOOK_BODY_BYTES) {
        return c.json({ ok: false, error: "Payload too large" }, 413);
      }

      let body: unknown = {};
      if (rawBody.trim()) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = { text: rawBody };
        }
      }

      const authResult = verifyWorkflowWebhookSecret(c, rawBody, expectedSecret, body, false);
      if (authResult === "missing") {
        return c.json({ ok: false, error: "Missing webhook credentials" }, 401);
      }
      if (authResult === "invalid") {
        return c.json({ ok: false, error: "Invalid webhook secret" }, 403);
      }

      const locale = resolveRequestLocale(c.req.raw.headers);
      try {
        const triggerInput =
          isPlainObject(body) && typeof body.input === "string"
            ? body.input
            : isPlainObject(body) && typeof body.message === "string"
              ? body.message
              : isPlainObject(body) && typeof body.text === "string"
                ? body.text
                : isPlainObject(body) && Object.keys(body).length > 0
                  ? JSON.stringify(body)
                  : undefined;

        const runner = getWorkflowRunner(target.spaceKey);
        const run = workflowLocaleStorage.run(locale, () =>
          runner.startRun(
            target.workflowId,
            {
              ...(triggerInput ? { triggerInput } : {}),
              agentId:
                isPlainObject(body) && typeof body.agentId === "string" ? body.agentId : "default",
              ...(isPlainObject(body) && typeof body.projectId === "string"
                ? { projectId: body.projectId }
                : {}),
            },
            locale,
          ),
        );
        return c.json({ ok: true, run }, 201);
      } catch (error) {
        return jsonError(c, error, workflowErrorStatus(error, 400));
      }
    },
  );

  app.post(
    "/api/loom/workflows/:id/webhook",
    requestBodyLimit(MAX_WORKFLOW_WEBHOOK_BODY_BYTES, "Payload too large"),
    async (c) => {
      const actor = await requireActor(c);
      if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
      const locale = resolveRequestLocale(c.req.raw.headers);
      try {
        const store = getWorkflowStore(actor.spaceId);
        const workflow = store.get(c.req.param("id"));
        if (!workflow) return c.json({ ok: false, error: "Workflow not found" }, 404);

        const rawBody = await c.req.text();
        if (Buffer.byteLength(rawBody, "utf8") > MAX_WORKFLOW_WEBHOOK_BODY_BYTES) {
          return c.json({ ok: false, error: "Payload too large" }, 413);
        }
        let body: unknown = {};
        if (rawBody.trim()) {
          try {
            body = JSON.parse(rawBody);
          } catch {
            body = {};
          }
        }
        const expectedSecret = store.getWebhookSecret(workflow.id) ?? "";
        if (expectedSecret) {
          const authResult = verifyWorkflowWebhookSecret(c, rawBody, expectedSecret, body, true);
          if (authResult !== "ok") {
            return c.json({ ok: false, error: "Invalid webhook secret" }, 403);
          }
        }

        const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
        latestSpaceActorUserId.set(spaceKey, actor.userId);
        const triggerInput =
          isPlainObject(body) && typeof body.input === "string"
            ? body.input
            : isPlainObject(body) && typeof body.message === "string"
              ? body.message
              : isPlainObject(body) && typeof body.text === "string"
                ? body.text
                : isPlainObject(body) && Object.keys(body).length > 0
                  ? JSON.stringify(body)
                  : undefined;

        const runner = getWorkflowRunner(actor.spaceId);
        const run = workflowLocaleStorage.run(locale, () =>
          runner.startRun(
            workflow.id,
            {
              ...(triggerInput ? { triggerInput } : {}),
              agentId:
                isPlainObject(body) && typeof body.agentId === "string" ? body.agentId : "default",
              ...(isPlainObject(body) && typeof body.projectId === "string"
                ? { projectId: body.projectId }
                : {}),
            },
            locale,
          ),
        );
        return c.json({ ok: true, run }, 201);
      } catch (error) {
        return jsonError(c, error, workflowErrorStatus(error, 400));
      }
    },
  );

  // --- Notification & Messaging Channels ---
  app.get("/api/loom/notification-channels", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    return c.json({ channels: notificationChannelStore.list(spaceKey, locale) });
  });

  app.post("/api/loom/notification-channels", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const body = (await c.req.json()) as LoomNotificationChannelCreateInput;
      const channel = notificationChannelStore.create(spaceKey, body, locale);
      return c.json({ channel }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

  app.patch("/api/loom/notification-channels/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const body = (await c.req.json()) as LoomNotificationChannelUpdateInput;
      const channel = notificationChannelStore.update(spaceKey, c.req.param("id"), body, locale);
      return c.json({ channel });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.delete("/api/loom/notification-channels/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
      const channelId = c.req.param("id");
      notificationChannelStore.remove(spaceKey, channelId, locale);
      cleanupLoomNotificationChannelReferences(deps.dataDir, channelId);
      return c.json({ ok: true });
    } catch (error) {
      return jsonError(c, error);
    }
  });

  app.post("/api/loom/notification-channels/:id/test", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const spaceKey = sanitizeSegment(actor.spaceId) ?? "default";
    const id = c.req.param("id");
    const decrypted = notificationChannelStore.getDecrypted(spaceKey, id);
    if (!decrypted) {
      return c.json(
        {
          ok: false,
          error: pickLoomText(locale, "找不到该消息渠道", "Notification channel not found"),
        },
        404,
      );
    }
    try {
      const result = await deliverToNotificationChannel(
        decrypted,
        {
          title: pickLoomText(locale, "DesignPod 连通性测试", "DesignPod Connectivity Test"),
          message: pickLoomText(
            locale,
            `你好！渠道「${decrypted.name}」已成功连接到 DesignPod 工作流，现在可以直接在通知节点中选择使用。`,
            `Hello! Channel "${decrypted.name}" is connected to DesignPod workflows and ready to use in notification nodes.`,
          ),
        },
        deps.notificationFetch,
        locale,
      );
      const updated = notificationChannelStore.recordTestResult(
        spaceKey,
        id,
        "ok",
        undefined,
        locale,
      );
      return c.json({
        ok: true,
        summary: result.summary,
        channel: updated,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const updated = notificationChannelStore.recordTestResult(
        spaceKey,
        id,
        "error",
        message,
        locale,
      );
      return c.json({
        ok: false,
        error: message,
        channel: updated,
      });
    }
  });

  // --- Per-bot skill enable/disable map (delegates to locked atomic helpers in lifecycle-cleanup) ---
  const sanitizeSkillNames = (names: unknown): string[] => {
    if (!Array.isArray(names)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of names) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  };

  app.get("/api/loom/bot-skills", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({
      ok: true,
      disabledByBot: readLoomSpaceBotSkillsSync(deps.dataDir, actor.spaceId),
    });
  });

  app.put("/api/loom/bot-skills/:botId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const botId = sanitizeSegment(c.req.param("botId"));
    if (!botId) return c.json({ ok: false, error: "Invalid botId" }, 400);
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || !Array.isArray(body.disabledSkillNames)) {
      return c.json({ ok: false, error: "disabledSkillNames must be an array" }, 400);
    }
    const disabledSkillNames = writeLoomBotDisabledSkillsSync(
      deps.dataDir,
      actor.spaceId,
      botId,
      sanitizeSkillNames(body.disabledSkillNames),
    );
    return c.json({ ok: true, botId, disabledSkillNames });
  });

  app.post("/api/loom/bot-skills/assign", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (
      !isPlainObject(body) ||
      typeof body.skillName !== "string" ||
      !body.skillName.trim() ||
      !Array.isArray(body.enabledBotIds) ||
      !Array.isArray(body.allBotIds)
    ) {
      return c.json({ ok: false, error: "Invalid skill assignment payload" }, 400);
    }
    const skillName = body.skillName.trim();
    const enabledSet = new Set(
      body.enabledBotIds
        .map((id) => (typeof id === "string" ? sanitizeSegment(id) : null))
        .filter(Boolean),
    );
    const allBotIds = [
      ...new Set(
        body.allBotIds
          .map((id) => (typeof id === "string" ? sanitizeSegment(id) : null))
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    for (const botId of allBotIds) {
      const current = new Set(readLoomBotDisabledSkillsSync(deps.dataDir, actor.spaceId, botId));
      if (enabledSet.has(botId)) {
        current.delete(skillName);
      } else {
        current.add(skillName);
      }
      writeLoomBotDisabledSkillsSync(deps.dataDir, actor.spaceId, botId, [...current]);
    }

    return c.json({
      ok: true,
      disabledByBot: readLoomSpaceBotSkillsSync(deps.dataDir, actor.spaceId),
    });
  });

  const workspaceSettingsStore = new LoomWorkspaceSettingsStore(deps.dataDir);

  app.get("/api/loom/settings/workspace", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({ ok: true, settings: workspaceSettingsStore.get(actor.spaceId) });
  });

  app.put("/api/loom/settings/workspace", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid workspace settings payload" }, 400);
    }
    const settings = workspaceSettingsStore.update(actor.spaceId, {
      personality: isPlainObject(body.personality) ? body.personality : undefined,
      botDefaults: isPlainObject(body.botDefaults) ? body.botDefaults : undefined,
      browserProfiles: isPlainObject(body.browserProfiles) ? body.browserProfiles : undefined,
      mediaOverrides: isPlainObject(body.mediaOverrides) ? body.mediaOverrides : undefined,
    });
    if (isPlainObject(body.browserProfiles)) {
      await getSharedLoomBrowserService(engineDataRoot).applySpacePolicy(
        actor.spaceId,
        settings.browserProfiles,
      );
    }
    return c.json({ ok: true, settings });
  });

  app.post("/api/loom/settings/workspace/apply-personality", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const settings = workspaceSettingsStore.get(actor.spaceId);
    const personalityPrompt = formatWorkspacePersonalityPrompt(settings.personality);
    if (!deps.prisma) {
      return c.json({ ok: true, updatedCount: 0 });
    }
    const prisma = deps.prisma;
    const updatedCount = await runAsTenant(
      { userId: actor.userId, spaceId: actor.spaceId },
      async () => {
        const spaceBots = await prisma.bot.findMany({
          where: {
            spaceId: actor.spaceId,
            archivedAt: null,
            OR: [
              { spawnKey: null },
              { NOT: { spawnKey: { startsWith: SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX } } },
            ],
          },
          select: { id: true, instructions: true },
        });
        let count = 0;
        for (const bot of spaceBots) {
          const merged = mergePersonalityIntoInstructions(
            bot.instructions ?? "",
            personalityPrompt,
          );
          if (merged !== (bot.instructions ?? "")) {
            await prisma.bot.update({
              where: { id: bot.id },
              data: { instructions: merged },
            });
            count += 1;
          }
        }
        return count;
      },
    );
    return c.json({ ok: true, updatedCount });
  });

  app.get("/api/loom/settings/storage", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const snapshot = await collectWorkspaceStorageSnapshot({
      dataDir: deps.dataDir,
      prisma: deps.prisma,
      userId: actor.userId,
      spaceId: actor.spaceId,
      forceRefresh: c.req.query("refresh") === "1",
      locale,
    });
    return c.json({ ok: true, snapshot });
  });

  app.post("/api/loom/settings/storage/stop-run", async (c) => {
    const actor = await deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    const runId = isPlainObject(body) && typeof body.runId === "string" ? body.runId : undefined;
    const botId = isPlainObject(body) && typeof body.botId === "string" ? body.botId : undefined;
    if (!runId && !botId) {
      return c.json({ ok: false, error: "runId or botId is required" }, 400);
    }
    if (deps.stopBotRun) {
      const stopped = await deps.stopBotRun(
        { userId: actor.userId, spaceId: actor.spaceId },
        { runId, botId },
      );
      invalidateWorkspaceStorageCache(deps.dataDir, actor.spaceId);
      return c.json({ ok: true, stopped });
    }
    if (deps.prisma) {
      await deps.prisma.run.updateMany({
        where: {
          spaceId: actor.spaceId,
          ...(runId ? { id: runId } : {}),
          ...(botId ? { botId } : {}),
          status: { in: ["queued", "leased", "running", "waiting_input", "waiting_takeover"] },
        },
        data: { status: "cancelled", completedAt: new Date() },
      });
      invalidateWorkspaceStorageCache(deps.dataDir, actor.spaceId);
      return c.json({ ok: true, stopped: true });
    }
    return c.json({ ok: true, stopped: false });
  });

  const browserHandles = mountLoomBrowserRoutes(app, {
    engineDataRoot,
    canvasStore,
    getPersonalAssetStore,
    onPersonalAssetSaved: (spaceId, asset) => {
      getPersonalAssetAnalyzer(spaceId)?.onAssetSaved(asset);
      notifyPersonalAssetsChanged(spaceId);
    },
    requireActor,
    scopedAgentKey,
    getBrowserPolicy: (spaceId) => workspaceSettingsStore.get(spaceId).browserProfiles,
  });

  const findDesignSystemCanvasReferences = (spaceId: string, designSystemId: string): string[] => {
    const spaceKey = sanitizeSegment(spaceId);
    if (!spaceKey || !designSystemId) return [];
    const spaceDir = join(workspacesRoot, spaceKey);
    if (!existsSync(spaceDir)) return [];
    const refs: string[] = [];
    const scanCanvasStateFile = (stateFile: string, prefix: string) => {
      if (!existsSync(stateFile)) return;
      try {
        type DesignSystemRefNode = {
          id?: string;
          kind?: string;
          title?: string;
          designSystemId?: string;
          webpageOptions?: { designSystemId?: string };
          presentationOptions?: { designSystemId?: string };
        };
        const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as {
          state?: { workbenchBasicNodes?: DesignSystemRefNode[] };
          workbenchBasicNodes?: DesignSystemRefNode[];
        };
        const nodes = Array.isArray(parsed?.state?.workbenchBasicNodes)
          ? parsed.state.workbenchBasicNodes
          : Array.isArray(parsed?.workbenchBasicNodes)
            ? parsed.workbenchBasicNodes
            : [];
        for (const node of nodes) {
          if (!node || typeof node !== "object") continue;
          const matches =
            node.designSystemId === designSystemId ||
            node.webpageOptions?.designSystemId === designSystemId ||
            node.presentationOptions?.designSystemId === designSystemId;
          if (matches) {
            refs.push(`${prefix}:${node.title || node.id || "card"}`);
          }
        }
      } catch {
        // Ignore malformed or unread canvas state file
      }
    };
    try {
      for (const agentEntry of readdirSync(spaceDir, { withFileTypes: true })) {
        if (!agentEntry.isDirectory()) continue;
        const agentDir = join(spaceDir, agentEntry.name);
        scanCanvasStateFile(join(agentDir, ".loom", "canvas-state.json"), agentEntry.name);
        const projectsDir = join(agentDir, ".loom", "projects");
        if (!existsSync(projectsDir)) continue;
        for (const projEntry of readdirSync(projectsDir, { withFileTypes: true })) {
          if (!projEntry.isDirectory()) continue;
          scanCanvasStateFile(
            join(projectsDir, projEntry.name, "canvas-state.json"),
            `${agentEntry.name}/${projEntry.name}`,
          );
        }
      }
    } catch {
      // Non-fatal
    }
    return refs;
  };

  const designSystemRoutes = mountLoomDesignSystemRoutes(app, {
    engineDataRoot,
    requireActor,
    findCanvasReferences: findDesignSystemCanvasReferences,
    ...(deps.runPersonalAssetPrompt ? { runPersonalAssetPrompt: deps.runPersonalAssetPrompt } : {}),
  });

  if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
    configureCloudSearchSwrDiskCache(
      join(engineDataRoot, "loom-inspiration", "cache", "cloud-swr-v1.json"),
    );
    void bestEffort(
      "cloud-search.startup-warmup",
      Promise.allSettled([
        new CloudAestheticSearchClient().warmCatalogDefaults(),
        ...(isLoomVisualGalleryEnabled() ? [inspirationService.getVisualAtlasIndex()] : []),
      ]),
    );
  }

  const getCanvasDesignSystemsForBot = async (spaceId: string, botId: string) => {
    const cleanSpace = sanitizeSegment(spaceId) ?? "default";
    const cleanBot = sanitizeSegment(botId);
    if (!cleanBot) return [];
    const agentDir = join(workspacesRoot, cleanSpace, cleanBot);
    if (!existsSync(agentDir)) return [];
    const counts = new Map<string, { title: string; count: number }>();
    const scanFile = (stateFile: string) => {
      if (!existsSync(stateFile)) return;
      try {
        type NodeShape = {
          designSystemId?: string;
          designSystemSnapshot?: { name?: string };
          title?: string;
          webpageOptions?: { designSystemId?: string; designSystemTitle?: string };
          presentationOptions?: { designSystemId?: string; designSystemTitle?: string };
        };
        const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as {
          state?: { workbenchBasicNodes?: NodeShape[] };
          workbenchBasicNodes?: NodeShape[];
        };
        const nodes = Array.isArray(parsed?.state?.workbenchBasicNodes)
          ? parsed.state.workbenchBasicNodes
          : Array.isArray(parsed?.workbenchBasicNodes)
            ? parsed.workbenchBasicNodes
            : [];
        for (const node of nodes) {
          if (!node || typeof node !== "object") continue;
          const dsId =
            node.designSystemId?.trim() ||
            node.webpageOptions?.designSystemId?.trim() ||
            node.presentationOptions?.designSystemId?.trim() ||
            "";
          if (!dsId) continue;
          const title =
            node.designSystemSnapshot?.name?.trim() ||
            node.webpageOptions?.designSystemTitle?.trim() ||
            node.presentationOptions?.designSystemTitle?.trim() ||
            node.title?.trim() ||
            dsId;
          const prev = counts.get(dsId);
          counts.set(dsId, { title: prev?.title || title, count: (prev?.count ?? 0) + 1 });
        }
      } catch {
        // Ignore unreadable canvas state file
      }
    };
    try {
      scanFile(join(agentDir, ".loom", "canvas-state.json"));
      const projectsDir = join(agentDir, ".loom", "projects");
      if (existsSync(projectsDir)) {
        for (const projEntry of readdirSync(projectsDir, { withFileTypes: true })) {
          if (!projEntry.isDirectory()) continue;
          scanFile(join(projectsDir, projEntry.name, "canvas-state.json"));
        }
      }
    } catch {
      // Non-fatal
    }
    return [...counts.entries()]
      .map(([id, info]) => ({ id, title: info.title, count: info.count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  };

  const botHabitsHandles = mountLoomBotHabitsRoutes(app, {
    engineDataRoot,
    requireActor,
    getPersonalAssetStore,
    getDisabledSkillsForBot: (spaceId, botId) => {
      const cleanBot = sanitizeSegment(botId);
      if (!cleanBot) return [];
      return [...readLoomBotDisabledSkillsSync(deps.dataDir, spaceId, cleanBot)];
    },
    getCanvasDesignSystemsForBot,
    getRecentMediaTasksForBot: async (spaceId, botId) => {
      const cleanSpace = sanitizeSegment(spaceId);
      const cleanBot = sanitizeSegment(botId);
      if (!cleanSpace || !cleanBot) return [];
      await mediaReady;
      const res = await mediaService.listTasks({
        agentId: `${cleanSpace}::${cleanBot}`,
        includeDone: true,
      });
      return res.tasks
        .filter((t) => t.surface === "image" || !t.surface)
        .slice(0, 30)
        .map((t) => ({
          id: t.taskId,
          prompt: t.prompt,
          aspect: t.aspect,
          surface: t.surface,
          createdAt: Date.parse(t.createdAt) || Date.now(),
        }));
    },
    getRecentCanvasArtifactPromptsForBot: async (spaceId, botId) =>
      listRecentCanvasArtifactPrompts(engineDataRoot, spaceId, botId, 25),
    prisma: deps.prisma,
    runPrompt: deps.runPersonalAssetPrompt,
  });

  onPersonalAssetAnalyzedHook = (spaceId, projectId) => {
    if (process.env.VITEST || process.env.NODE_ENV === "test") return;
    if (!projectId) return;
    const rawBot = projectId.includes("::")
      ? projectId.slice(projectId.lastIndexOf("::") + 2)
      : projectId;
    const cleanBot = sanitizeSegment(rawBot);
    if (!cleanBot || cleanBot === "default") return;
    void resolveActorUserIdForSpace(spaceId).then((userId) => {
      if (!userId) return;
      void botHabitsHandles.maybeAutoSynthesize({ userId, spaceId }, cleanBot);
    });
  };

  mountLoomAppCliRoutes(app, {
    dataDir: deps.dataDir,
    appCliManager,
    figmaTokens,
    requireActor,
    canManageLocalCli,
    prisma: deps.prisma,
    secrets:
      deps.secrets && typeof deps.secrets.put === "function"
        ? { load: deps.secrets.load, put: deps.secrets.put }
        : undefined,
    events: deps.events,
    jobs: deps.jobs,
    mcpStdioPolicy: deps.mcpStdioPolicy,
    mcpAllowPrivateEndpoint: deps.mcpAllowPrivateEndpoint,
  });

  mountLoomExternalDocRoutes(app, {
    dataDir: deps.dataDir,
    canvasStore,
    appCliManager,
    requireActor,
  });

  const workflowScheduler = new LoomWorkflowScheduler({
    workflowsRootDir: join(engineDataRoot, "workflows"),
    getWorkflowStore,
    getWorkflowRunner,
  });
  if (process.env.NODE_ENV !== "test") {
    workflowScheduler.start();
  }

  return {
    handleUpgrade: handleCollabUpgrade,
    engineDataRoot,
    mediaService,
    mediaReady,
    inspirationService,
    canvasStore,
    getPersonalAssetStore,
    getDesignSystemStore: designSystemRoutes.getStore,
    getWorkflowStore,
    startWorkflowRun: (input) => {
      const spaceKey = sanitizeSegment(input.spaceId) ?? "default";
      const store = getWorkflowStore(input.spaceId);
      const wf = store.get(input.workflowId);
      if (!wf) return null;
      latestSpaceActorUserId.set(spaceKey, input.userId);
      const runner = getWorkflowRunner(input.spaceId);
      const runLocale = input.locale ?? "zh-CN";
      const wfRun = workflowLocaleStorage.run(runLocale, () =>
        runner.startRun(
          input.workflowId,
          {
            ...(input.triggerInput ? { triggerInput: input.triggerInput } : {}),
            ...(input.agentId ? { agentId: input.agentId } : {}),
            ...(input.origin ? { origin: input.origin } : {}),
          },
          runLocale,
        ),
      );
      return { id: wfRun.id, workflowName: wf.name };
    },
    cancelWorkflowRun: (spaceId, runId) => {
      const store = getWorkflowStore(spaceId);
      if (!store.getRun(runId)) return null;
      return getWorkflowRunner(spaceId).cancelRun(runId);
    },
    extractDesignSystem: async (input) => {
      const spaceKey = sanitizeSegment(input.spaceId) ?? "default";
      const store = designSystemRoutes.getStore(input.spaceId);
      return extractDesignSystemAsset({
        store,
        engineDataRoot,
        spaceKey,
        input: {
          mode: "url",
          url: input.url,
          ...(input.name ? { name: input.name } : {}),
          ...(input.captureMode ? { captureMode: input.captureMode } : {}),
        },
        locale: input.locale ?? "en",
        browserActor: "user",
        ...(deps.runPersonalAssetPrompt
          ? {
              runMultimodalPrompt: (prompt, imagePaths, options) =>
                deps.runPersonalAssetPrompt!(
                  { userId: input.userId, spaceId: input.spaceId },
                  prompt,
                  imagePaths,
                  options,
                ),
            }
          : {}),
      });
    },
    listScheduledWorkflows: (spaceId) => {
      const store = getWorkflowStore(spaceId);
      return store
        .listSummaries()
        .filter((summary) =>
          summary.workflow.nodes.some(
            (node) => node.kind === "trigger" && node.config.triggerType === "schedule",
          ),
        );
    },
    close: () => {
      collabClosed = true;
      if (unsubscribeRealtimeCanvas) {
        const unsub = unsubscribeRealtimeCanvas;
        unsubscribeRealtimeCanvas = undefined;
        void unsub().catch(() => undefined);
      }
      if (unsubscribeRealtimeWorkflowCancel) {
        const unsub = unsubscribeRealtimeWorkflowCancel;
        unsubscribeRealtimeWorkflowCancel = undefined;
        void unsub().catch(() => undefined);
      }
      stopFilePrewarm();
      for (const timer of thumbnailPrewarmTimers.values()) {
        clearTimeout(timer);
      }
      thumbnailPrewarmTimers.clear();
      void disposeThumbnailWorkers().catch(() => undefined);
      for (const client of collabWss.clients) {
        client.terminate();
      }
      collabWss.close();
      workflowScheduler.stop();
      cliManager.dispose();
      appCliManager.dispose();
      videoExportManager.dispose();
      browserHandles.close();
      inspirationService.close();
      for (const analyzer of personalAssetAnalyzers.values()) {
        analyzer.stop();
      }
      personalAssetAnalyzers.clear();
      for (const store of personalAssetStores.values()) {
        store.close();
      }
      personalAssetStores.clear();
      for (const wfRunner of workflowRunners.values()) {
        wfRunner.dispose();
      }
      workflowRunners.clear();
      for (const wfStore of workflowStores.values()) {
        wfStore.close();
      }
      workflowStores.clear();
      workflowWebhookSpaceCache.clear();
    },
  };
}
