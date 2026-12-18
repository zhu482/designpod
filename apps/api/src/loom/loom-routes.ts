import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { Readable } from "node:stream";
import type { JobPublisher, RealtimeFanout, SecretStore } from "@designpod/adapter-kit";
import type { McpStdioPolicy } from "@designpod/adapters";
import {
  agentCli,
  clearWarmAcpPool,
  LOOM_CANVAS_REVISION_TOPIC,
  prewarmAcpAgent,
  resolveInheritedMediaCredentials,
  WebSocketServer,
} from "@designpod/adapters";
import {
  composeSlideDualPreview,
  composeVisualContactSheet,
  extractDominantColors,
} from "@designpod/adapters/visual-contact-sheet";
import { computeMoodboardPlacement } from "@designpod/canvas-contracts/canvas-layout";
import type { DailyReportKind } from "@designpod/canvas-contracts/inspiration";
import { isDailyReportKind } from "@designpod/canvas-contracts/inspiration";
import type {
  LoomCanvasRecord,
  LoomCliActionKind,
  LoomCliConfigSaveInput,
  LoomMediaConfigSaveInput,
  LoomMediaGenerateInput,
  LoomMediaTestInput,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetPatchInput,
  LoomProjectMetaPatchInput,
} from "@designpod/canvas-contracts/ipc";
import type {
  LibraryGraphCanvasLineage,
  LibraryGraphLineageData,
} from "@designpod/canvas-contracts/library";
import type {
  LoomNotificationChannelCreateInput,
  LoomNotificationChannelUpdateInput,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowCreateInput,
  LoomWorkflowRunStartInput,
  LoomWorkflowUpdateInput,
} from "@designpod/canvas-contracts/workflow-graph";
import type { Actor } from "@designpod/contracts";
import {
  SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX,
  WORKFLOW_COPILOT_SPAWN_KEY,
} from "@designpod/contracts";
import type { CuratedAppCatalogEntry } from "@designpod/core";
import { setRuntimeCuratedAppCatalog } from "@designpod/core";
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
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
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
import { createLoomMcpServer } from "@designpod/studio-engine/mcp-server";
import type { LoomMediaSecretCipher } from "@designpod/studio-engine/media/config-store";
import { createLocalCliMediaAdapter } from "@designpod/studio-engine/media/local-cli-adapter";
import { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import {
  isAutoSummarizableAssetKind,
  LoomPersonalAssetAnalysisService,
} from "@designpod/studio-engine/personal-asset-analysis";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { StartVideoExportInput } from "@designpod/studio-engine/video-export";
import {
  FfmpegUnavailableError,
  LoomVideoExportManager,
} from "@designpod/studio-engine/video-export";
import { inlineLocalHtmlAssets } from "@designpod/studio-engine/web-design/inline-html-assets";
import type { ThumbnailRenderPriority } from "@designpod/studio-engine/web-design/render-html-thumbnail";
import {
  disposeThumbnailWorkers,
  renderHtmlThumbnailsToBuffers,
} from "@designpod/studio-engine/web-design/render-html-thumbnail";
import type { LoomWorkflowRunnerDeps } from "@designpod/studio-engine/workflows/workflow-runner";
import {
  collectWorkflowLineageFromStore,
  LoomWorkflowRunner,
} from "@designpod/studio-engine/workflows/workflow-runner";
import { LoomWorkflowScheduler } from "@designpod/studio-engine/workflows/workflow-scheduler";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { readWorkspaceMediaOverrides } from "@designpod/studio-engine/workspace-settings-reader";
import type { Context, Hono } from "hono";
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
import { LoomFigmaTokenStore, mountLoomFigmaRoutes } from "./loom-figma-routes.js";
import type { LoomLocalShareManager } from "./loom-local-share.js";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "./loom-notification-channels.js";
import { createOfficialSkillsMirror } from "./loom-official-skills-mirror.js";
import { getPdfInfo, renderPdfPage } from "./loom-pdf-renderer.js";
import { mountLoomPreflightRoutes } from "./loom-preflight-routes.js";
import {
  collectWorkspaceStorageSnapshot,
  formatWorkspacePersonalityPrompt,
  invalidateWorkspaceStorageCache,
  LoomWorkspaceSettingsStore,
  mergePersonalityIntoInstructions,
} from "./loom-workspace-settings.js";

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
    },
  ) => Promise<string>;
  readonly generateWorkflowMedia?: LoomWorkflowRunnerDeps["generateMedia"];
  readonly deliverWorkflowChannelMessage?: LoomWorkflowRunnerDeps["deliverChannelMessage"];
  readonly sendWorkflowWebhook?: LoomWorkflowRunnerDeps["sendWebhook"];
  readonly notificationFetch?: typeof fetch;
  readonly localShare?: LoomLocalShareManager;
}

export interface MountedLoomHandles {
  readonly close: () => void;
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
  /** Starts a workflow run using the full-capability API WorkflowRunner (shared by routine handoffs). */
  readonly startWorkflowRun: (input: {
    spaceId: string;
    userId: string;
    workflowId: string;
    triggerInput?: string;
    agentId?: string;
    locale?: LoomLocale;
  }) => { id: string } | null;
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

function jsonError(c: Context, error: unknown, fallbackStatus?: 400 | 401 | 403 | 404 | 500) {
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
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore, {
    cliAdapter: createLocalCliMediaAdapter({
      dataDir: deps.dataDir,
      resolveProviderEnv: async (providerId) =>
        providerId === "codex"
          ? cliManager.getResolvedEnvForProvider("codex")
          : providerId === "grok-cli"
            ? cliManager.getResolvedEnvForProvider("grok")
            : cliManager.getResolvedEnvForProvider(providerId),
    }),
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
  const getPersonalAssetAnalyzer = (spaceId: string): LoomPersonalAssetAnalysisService | null => {
    if (!deps.runPersonalAssetPrompt) return null;
    const key = sanitizeSegment(spaceId) ?? "default";
    let analyzer = personalAssetAnalyzers.get(key);
    if (!analyzer) {
      const store = getPersonalAssetStore(spaceId);
      analyzer = new LoomPersonalAssetAnalysisService({
        store,
        onAssetAnalyzed: (asset) => {
          onPersonalAssetAnalyzedHook?.(spaceId, asset.source?.projectId);
        },
        composeContactSheet: composeVisualContactSheet,
        extractPalette: extractDominantColors,
        renderVisualPreview: async (asset, payload) => {
          // 1. Reuse existing rendered thumbnail on disk if already captured.
          const thumbFile = personalAssetThumbFileName(asset.id, asset.revision);
          if (thumbFile) {
            const existing = await readFile(join(personalAssetThumbDir(spaceId), thumbFile)).catch(
              () => null,
            );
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

  const workflowStores = new Map<string, LoomWorkflowStore>();
  const workflowRunners = new Map<string, LoomWorkflowRunner>();
  const workflowLocaleStorage = new AsyncLocalStorage<LoomLocale>();
  const getWorkflowLocale = (): LoomLocale => workflowLocaleStorage.getStore() ?? "zh-CN";
  const getWorkflowStore = (spaceId: string): LoomWorkflowStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = workflowStores.get(key);
    if (!store) {
      store = new LoomWorkflowStore(join(engineDataRoot, "workflows", key));
      workflowStores.set(key, store);
    }
    return store;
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
      runner = new LoomWorkflowRunner({
        store,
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
        readCanvasContext: async (ctxInput) => {
          const cleanAgent = sanitizeSegment(ctxInput.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          const snap = await canvasStore
            .getCanvasState(compositeKey, ctxInput.projectId)
            .catch(() => null);
          const state = snap?.state ?? {};
          const lines: string[] = [];

          const basicNodes = Array.isArray(state.workbenchBasicNodes)
            ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
            : [];
          for (const node of basicNodes.slice(0, 12)) {
            if (!isPlainObject(node)) continue;
            const kindLabel = typeof node.kind === "string" && node.kind ? node.kind : "card";
            const label =
              (typeof node.title === "string" && node.title.trim()) ||
              pickLoomText(getWorkflowLocale(), `画布${kindLabel}卡`, `Canvas ${kindLabel} card`);
            const snippet =
              typeof node.text === "string" && node.text.trim()
                ? node.text.trim().slice(0, 160)
                : typeof node.projectFilePath === "string" && node.projectFilePath.trim()
                  ? pickLoomText(
                      getWorkflowLocale(),
                      `文件：${node.projectFilePath.trim()}`,
                      `File: ${node.projectFilePath.trim()}`,
                    )
                  : "";
            lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
          }

          const wbImages = Array.isArray(state.workbenchImages)
            ? (state.workbenchImages as Array<Record<string, unknown>>)
            : [];
          for (const img of wbImages.slice(0, 8)) {
            if (!isPlainObject(img)) continue;
            const name =
              (typeof img.name === "string" && img.name.trim()) ||
              pickLoomText(getWorkflowLocale(), "画布图片", "Canvas image");
            const prompt = typeof img.prompt === "string" ? img.prompt.trim().slice(0, 120) : "";
            const filePath = typeof img.path === "string" ? img.path.trim() : "";
            const detail = [
              prompt,
              filePath
                ? pickLoomText(getWorkflowLocale(), `文件：${filePath}`, `File: ${filePath}`)
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            lines.push(`- [image] ${name}${detail ? `: ${detail}` : ""}`);
          }

          const rawNodes = lines.length === 0 && Array.isArray(state.nodes) ? state.nodes : [];
          for (const rawNode of rawNodes.slice(0, 15)) {
            if (!isPlainObject(rawNode)) continue;
            const data = isPlainObject(rawNode.data) ? rawNode.data : null;
            const label =
              (typeof data?.title === "string" && data.title.trim()) ||
              (typeof data?.label === "string" && data.label.trim()) ||
              (typeof rawNode.type === "string"
                ? rawNode.type
                : pickLoomText(getWorkflowLocale(), "画布卡片", "Canvas card"));
            const kindLabel =
              (typeof data?.kind === "string" && data.kind) ||
              (typeof rawNode.type === "string" && rawNode.type) ||
              "card";
            const snippet =
              typeof data?.text === "string" && data.text.trim()
                ? data.text.trim().slice(0, 140)
                : typeof data?.content === "string" && data.content.trim()
                  ? data.content.trim().slice(0, 140)
                  : typeof data?.path === "string" && data.path.trim()
                    ? pickLoomText(
                        getWorkflowLocale(),
                        `文件：${data.path.trim()}`,
                        `File: ${data.path.trim()}`,
                      )
                    : "";
            lines.push(`- [${kindLabel}] ${label}${snippet ? `: ${snippet}` : ""}`);
          }
          return lines.length > 0 ? lines.join("\n") : null;
        },
        readAsset: (assetId) => {
          try {
            const a = assetStore.read(assetId);
            if (a.deletedAt) return null;
            const latestVer = a.versions.at(-1);
            let textContent: string | undefined;
            let imagePath: string | undefined;
            const mime = (latestVer?.mime || "").toLowerCase();

            if (
              a.kind === "text" ||
              a.kind === "webpage" ||
              mime.startsWith("text/") ||
              mime === "application/json"
            ) {
              try {
                const { bytes } = assetStore.content(a.id, latestVer?.id);
                textContent = bytes.toString("utf8").slice(0, 4000);
              } catch {
                // Non-fatal if blob missing
              }
            } else if (a.kind === "image" && latestVer) {
              try {
                const cacheDir = join(engineDataRoot, "workflow-asset-cache", key);
                mkdirSync(cacheDir, { recursive: true });
                const ext =
                  extname(latestVer.filename || "") ||
                  (mime.includes("png")
                    ? ".png"
                    : mime.includes("webp")
                      ? ".webp"
                      : mime.includes("gif")
                        ? ".gif"
                        : ".jpg");
                const targetPath = join(cacheDir, `${a.id}-${latestVer.hash}${ext}`);
                if (!existsSync(targetPath)) {
                  const { bytes } = assetStore.content(a.id, latestVer.id);
                  writeFileSync(targetPath, bytes);
                }
                imagePath = targetPath;
              } catch {
                // Non-fatal if image blob missing
              }
            }

            return {
              id: a.id,
              name: a.name,
              kind: a.kind,
              description: a.description,
              ...(textContent ? { textContent } : {}),
              style: a.style,
              tags: [...a.tags, ...(a.aiTags ?? [])],
              ...(imagePath ? { imagePath } : {}),
            };
          } catch {
            return null;
          }
        },
        generateMedia:
          deps.generateWorkflowMedia ??
          (async (input) => {
            await mediaReady;
            const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
            const compositeKey = `${key}::${cleanAgent}`;
            const task = await mediaService.generate({
              agentId: compositeKey,
              surface: input.surface,
              prompt: input.prompt,
              ...(input.aspect ? { aspect: input.aspect } : {}),
              ...(input.model ? { model: input.model } : {}),
              ...(input.resolution ? { resolution: input.resolution } : {}),
              ...(input.length ? { length: input.length } : {}),
              ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
              ...(input.projectId ? { projectId: input.projectId } : {}),
            });
            const deadline = Date.now() + 240_000;
            let finalTask = task;
            while (
              (finalTask.status === "queued" || finalTask.status === "running") &&
              Date.now() < deadline
            ) {
              await new Promise((r) => setTimeout(r, 800));
              const listed = await mediaService.listTasks({
                agentId: compositeKey,
                taskIds: [task.taskId],
                includeDone: true,
              });
              if (listed.tasks[0]) finalTask = listed.tasks[0];
            }
            if (finalTask.status === "failed" || finalTask.status === "interrupted") {
              throw new Error(
                finalTask.error ||
                  pickLoomText(getWorkflowLocale(), "媒体生成失败", "Media generation failed"),
              );
            }
            if (finalTask.status !== "done") {
              throw new Error(
                finalTask.error ||
                  pickLoomText(
                    getWorkflowLocale(),
                    "媒体生成超时，请重试或切换更快的模型",
                    "Media generation timed out. Please retry or switch to a faster model.",
                  ),
              );
            }
            const outPath = finalTask.file?.path;
            if (!outPath) {
              throw new Error(
                pickLoomText(
                  getWorkflowLocale(),
                  "媒体生成完成但未返回有效文件路径",
                  "Media generation completed without returning a valid file path",
                ),
              );
            }
            return {
              id: finalTask.taskId,
              ...(outPath ? { outputPath: outPath } : {}),
              ...(outPath
                ? {
                    previewUrl: `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${outPath
                      .split("/")
                      .map(encodeURIComponent)
                      .join("/")}`,
                  }
                : {}),
            };
          }),
        saveArtifactToCanvas: async (input) => {
          const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          const safeSlug =
            input.title.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") ||
            "workflow-output";
          const ext = input.kind === "webpage" ? ".html" : ".md";
          const relPath =
            input.imagePath || `workflows/${safeSlug}-${Date.now().toString(36)}${ext}`;
          if (!input.imagePath && input.content !== undefined) {
            await canvasStore.writeFile({
              agentId: compositeKey,
              path: relPath,
              text: input.content,
            });
          }
          const savedLib = await assetStore
            .saveFromWorkspaceFile(canvasStore, {
              agentId: compositeKey,
              path: relPath,
              name: input.title,
            })
            .catch(() => null);
          if (savedLib) {
            getPersonalAssetAnalyzer(spaceId)?.onAssetSaved(savedLib);
          }

          let cardId: string | undefined;
          if (input.deliverToCanvas !== false) {
            cardId = `wf-card-${randomUUID().slice(0, 8)}`;
            const fileUrl = `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${relPath
              .split("/")
              .map(encodeURIComponent)
              .join("/")}`;

            let imgWidth = 1024;
            let imgHeight = 1024;
            if (input.kind === "image") {
              try {
                const absImgPath = await canvasStore.resolveSafeFilePath(compositeKey, relPath);
                const imgBytes = await readFile(absImgPath);
                const probed = imageSizeOfBytes(imgBytes);
                if (probed && probed.width > 0 && probed.height > 0) {
                  imgWidth = probed.width;
                  imgHeight = probed.height;
                }
              } catch {
                // Keep 1024x1024 fallback dimensions.
              }
            }

            const patchRealCanvasCard = async (retry: boolean): Promise<void> => {
              const snap = await canvasStore.getCanvasState(compositeKey, input.projectId);
              const state = snap.state ?? {};
              const existingImages = Array.isArray(state.workbenchImages)
                ? (state.workbenchImages as Array<Record<string, unknown>>)
                : [];
              const existingBasicNodes = Array.isArray(state.workbenchBasicNodes)
                ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
                : [];
              const existingFlows = Array.isArray(state.workbenchWorkflowFlows)
                ? (state.workbenchWorkflowFlows as Array<Record<string, unknown>>)
                : [];
              const existingForms = Array.isArray(state.workbenchFormNodes)
                ? (state.workbenchFormNodes as Array<Record<string, unknown>>)
                : [];
              const placementObstacles: Array<Record<string, unknown>> = [
                ...existingBasicNodes,
                ...existingFlows.map((flow) => ({
                  x: typeof flow.x === "number" ? flow.x : 0,
                  y: typeof flow.y === "number" ? flow.y : 0,
                  width:
                    typeof flow.w === "number"
                      ? flow.w
                      : typeof flow.width === "number"
                        ? flow.width
                        : 1200,
                  height:
                    typeof flow.h === "number"
                      ? flow.h
                      : typeof flow.height === "number"
                        ? flow.height
                        : 620,
                })),
                ...existingForms.map((form) => ({
                  x: typeof form.x === "number" ? form.x : 0,
                  y: typeof form.y === "number" ? form.y : 0,
                  width: typeof form.width === "number" ? form.width : 340,
                  height: typeof form.height === "number" ? form.height : 260,
                })),
              ];

              let changes: Record<string, unknown>;
              if (input.kind === "image") {
                const scale = Math.min(1, 462 / imgWidth, 360 / imgHeight);
                const cardW = Math.round(imgWidth * scale);
                const cardH = Math.round(imgHeight * scale);
                const { x: posX, y: posY } = computeMoodboardPlacement(
                  { images: existingImages, basicNodes: placementObstacles },
                  { width: cardW, height: cardH },
                );
                const nextImages = [
                  ...existingImages,
                  {
                    id: cardId,
                    name: input.title.slice(0, 64),
                    path: relPath,
                    src: fileUrl,
                    x: posX,
                    y: posY,
                    naturalWidth: imgWidth,
                    naturalHeight: imgHeight,
                    status: "ready",
                    assetKind: "generated",
                  },
                ];
                changes = { workbenchImages: nextImages };
              } else {
                const isVideo = input.kind === "video";
                const isWebpage = input.kind === "webpage";
                const isSlides = input.kind === "slides";
                const isWhiteboard = input.kind === "whiteboard";
                const width = isVideo ? 384 : isWebpage || isSlides ? 480 : 420;
                const height = isVideo ? 260 : isWebpage || isSlides ? 340 : 320;
                const { x: posX, y: posY } = computeMoodboardPlacement(
                  { images: existingImages, basicNodes: placementObstacles },
                  { width, height },
                );
                const basicCard: Record<string, unknown> = isVideo
                  ? {
                      id: cardId,
                      kind: "video",
                      title: input.title.slice(0, 64),
                      x: posX,
                      y: posY,
                      width,
                      height,
                      projectFilePath: relPath,
                      sourceMime: "video/mp4",
                      activeVideoResultId: cardId,
                      videoTask: {
                        id: cardId,
                        status: "done",
                        path: fileUrl,
                        createdAt: Date.now(),
                      },
                      videoResults: [
                        {
                          id: cardId,
                          path: fileUrl,
                          createdAt: Date.now(),
                          model: "workflow",
                          aspect: "16:9",
                          length: 5,
                          resolution: "720p",
                        },
                      ],
                    }
                  : isWebpage || isSlides
                    ? {
                        id: cardId,
                        kind: "page",
                        artifactFormat: isSlides ? "presentation" : "html",
                        title: input.title.slice(0, 64),
                        x: posX,
                        y: posY,
                        width,
                        height,
                        projectFilePath: relPath,
                        text: input.content ?? "",
                      }
                    : isWhiteboard
                      ? {
                          id: cardId,
                          kind: "sketch",
                          title: input.title.slice(0, 64),
                          x: posX,
                          y: posY,
                          width,
                          height,
                          projectFilePath: relPath,
                          text: input.content ?? "",
                        }
                      : {
                          id: cardId,
                          kind: "text",
                          title: input.title.slice(0, 64),
                          x: posX,
                          y: posY,
                          width,
                          height,
                          projectFilePath: relPath,
                          text: input.content ?? "",
                          textEntryMode: "edit",
                        };
                changes = { workbenchBasicNodes: [...existingBasicNodes, basicCard] };
              }

              try {
                await canvasStore.patchCanvasState({
                  agentId: compositeKey,
                  ...(input.projectId ? { projectId: input.projectId } : {}),
                  changes: changes as never,
                  base: state,
                  expectedRevision: snap.revision,
                });
              } catch (err) {
                if (retry) {
                  await patchRealCanvasCard(false);
                } else {
                  throw err;
                }
              }
            };

            await patchRealCanvasCard(true);
          }
          return {
            path: relPath,
            ...(savedLib?.id ? { assetId: savedLib.id } : {}),
            ...(cardId ? { cardId } : {}),
          };
        },
        writeWorkspaceFile: async (input) => {
          const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          await canvasStore.writeFile({
            agentId: compositeKey,
            path: input.path,
            text: input.content,
          });
          const savedLib = await assetStore
            .saveFromWorkspaceFile(canvasStore, {
              agentId: compositeKey,
              path: input.path,
              name: input.title || basename(input.path),
            })
            .catch(() => null);
          if (savedLib) {
            getPersonalAssetAnalyzer(spaceId)?.onAssetSaved(savedLib);
          }
          return { path: input.path, ...(savedLib?.id ? { assetId: savedLib.id } : {}) };
        },
        deliverChannelMessage:
          deps.deliverWorkflowChannelMessage ??
          (async (input) => {
            const locale = getWorkflowLocale();
            const cleanAgent = sanitizeSegment(input.targetBotId) ?? "default";
            const compositeKey = `${key}::${cleanAgent}`;
            const logRel = `workflows/channel-inbox-${Date.now().toString(36)}.md`;
            await canvasStore.writeFile({
              agentId: compositeKey,
              path: logRel,
              text: pickLoomText(
                locale,
                `# 来自工作流「${input.workflowName}」的同步消息\n\n${input.message}`,
                `# Synced message from workflow "${input.workflowName}"\n\n${input.message}`,
              ),
            });
            return {
              delivered: true,
              summary: pickLoomText(
                locale,
                `已同步发送给助手「${cleanAgent}」（留档：${logRel}）`,
                `Synced message sent to assistant "${cleanAgent}" (saved to ${logRel})`,
              ),
            };
          }),
        deliverNotificationChannels: async (input) => {
          const locale = getWorkflowLocale();
          const summaries: string[] = [];
          const errors: string[] = [];
          for (const channelId of input.channelIds) {
            const channel = notificationChannelStore.getDecrypted(key, channelId);
            if (!channel) {
              errors.push(
                pickLoomText(locale, `找不到渠道 ${channelId}`, `Channel ${channelId} not found`),
              );
              continue;
            }
            if (!channel.enabled) {
              errors.push(
                pickLoomText(
                  locale,
                  `渠道「${channel.name}」已停用`,
                  `Channel "${channel.name}" is disabled`,
                ),
              );
              continue;
            }
            try {
              const res = await deliverToNotificationChannel(
                channel,
                {
                  title: input.title,
                  message: input.message,
                  workflowName: input.workflowName,
                  runId: input.runId,
                },
                deps.notificationFetch,
                locale,
              );
              summaries.push(res.summary);
            } catch (err) {
              const sep = pickLoomText(locale, "：", ": ");
              errors.push(
                `${channel.name}${sep}${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }
          const sep = pickLoomText(locale, "；", "; ");
          const summaryParts = [...summaries];
          if (errors.length > 0 && summaries.length > 0) {
            summaryParts.push(
              pickLoomText(
                locale,
                `部分失败（${errors.join(sep)}）`,
                `Partial failure (${errors.join(sep)})`,
              ),
            );
          }
          return {
            deliveredCount: summaries.length,
            summary:
              summaryParts.join(sep) ||
              errors.join(sep) ||
              pickLoomText(locale, "未发送任何消息", "No messages sent"),
            ...(errors.length > 0 ? { errors } : {}),
          };
        },
        getDisabledSkillsForAgent: (agentId) =>
          readLoomBotDisabledSkillsSync(deps.dataDir, spaceId, agentId),
        runBrowserAction: async (input) => {
          const browserService = getSharedLoomBrowserService(engineDataRoot);
          const sessionId = `wf-browser-${randomUUID().slice(0, 8)}`;
          try {
            const locale = getWorkflowLocale();
            if (input.url) {
              await browserService.navigate(
                sessionId,
                { action: "load", url: input.url },
                "desktop",
                spaceId,
                { actor: "ai", locale },
              );
            }
            const action = input.action ?? "extract";
            if (action === "snapshot") {
              const snap = await browserService.snapshot(sessionId, { actor: "ai", locale });
              return {
                text:
                  snap.snapshot ||
                  pickLoomText(
                    locale,
                    `已打开 ${snap.url} (${Object.keys(snap.refs).length} 个交互元素)`,
                    `Opened ${snap.url} (${Object.keys(snap.refs).length} interactive elements)`,
                  ),
                url: snap.url,
              };
            }
            if (action === "screenshot") {
              const shot = await browserService.captureScreenshot(sessionId, {
                actor: "ai",
                locale,
              });
              const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
              const compositeKey = `${key}::${cleanAgent}`;
              const relPath = `workflows/screenshots/wf-shot-${Date.now().toString(36)}.png`;
              await canvasStore.writeFile({
                agentId: compositeKey,
                path: relPath,
                base64: shot.bytes.toString("base64"),
              });
              return {
                text: pickLoomText(
                  locale,
                  `已截取网页画面：${shot.title} (${shot.url})`,
                  `Captured webpage screenshot: ${shot.title} (${shot.url})`,
                ),
                url: shot.url,
                screenshotPath: relPath,
              };
            }
            if (action === "open") {
              return {
                text: input.url
                  ? pickLoomText(locale, `已打开网页：${input.url}`, `Opened webpage: ${input.url}`)
                  : pickLoomText(locale, "浏览器会话已就绪", "Browser session ready"),
                ...(input.url ? { url: input.url } : {}),
              };
            }
            const page = await browserService.extractPageContent(sessionId, {
              actor: "ai",
              locale,
            });
            return {
              text: `# ${page.title}\nURL: ${page.url}\n\n${page.text.slice(0, 4000)}`,
              url: page.url,
            };
          } finally {
            await browserService.closeSession(sessionId).catch(() => undefined);
          }
        },
        invokeTool: async (input) => {
          const locale = getWorkflowLocale();
          if (input.toolName === "loom_workflow") {
            throw new Error(
              pickLoomText(
                locale,
                "工作流 tool 节点禁止调用 loom_workflow，请改用 subworkflow 节点。",
                "Workflow tool nodes cannot invoke loom_workflow; use a subworkflow node instead.",
              ),
            );
          }
          const mcp = createLoomMcpServer({
            dataDir: deps.dataDir,
            spaceId,
            agentId: sanitizeSegment(input.agentId) ?? "default",
          });
          const res = await mcp.callTool(input.toolName, input.args);
          const text = res.content
            .map((c) => c.text)
            .join("\n")
            .trim();
          if (res.isError) {
            throw new Error(
              text ||
                pickLoomText(
                  locale,
                  `工具 ${input.toolName} 执行失败`,
                  `Tool ${input.toolName} failed`,
                ),
            );
          }
          return {
            text:
              text ||
              pickLoomText(
                locale,
                `工具 ${input.toolName} 执行完成`,
                `Tool ${input.toolName} completed`,
              ),
            data: res.structuredContent,
          };
        },
        executeCanvasOp: async (input) => {
          const locale = getWorkflowLocale();
          const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
          const compositeKey = `${key}::${cleanAgent}`;
          const snap = await canvasStore.getCanvasState(compositeKey, input.projectId);
          const state = snap.state ?? {};
          const existingBasic = Array.isArray(state.workbenchBasicNodes)
            ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
            : [];
          const targetId =
            (typeof input.args.cardId === "string" && input.args.cardId.trim()) ||
            `wf-card-${randomUUID().slice(0, 8)}`;
          const title =
            (typeof input.args.title === "string" && input.args.title.trim()) ||
            pickLoomText(locale, "工作流画布卡片", "Workflow canvas card");
          const content = typeof input.args.content === "string" ? input.args.content : "";
          const relPath =
            typeof input.args.filePath === "string" && input.args.filePath.trim()
              ? input.args.filePath.trim()
              : undefined;
          if (relPath && content) {
            await canvasStore.writeFile({ agentId: compositeKey, path: relPath, text: content });
          }
          const idx = existingBasic.findIndex((n) => isPlainObject(n) && n.id === targetId);
          const nextCard: Record<string, unknown> =
            idx >= 0
              ? {
                  ...existingBasic[idx],
                  title: title.slice(0, 64),
                  ...(content ? { text: content } : {}),
                  ...(relPath ? { projectFilePath: relPath } : {}),
                  updatedAt: Date.now(),
                }
              : {
                  id: targetId,
                  kind: typeof input.args.kind === "string" ? input.args.kind : "text",
                  title: title.slice(0, 64),
                  x: 160,
                  y: 160,
                  width: 420,
                  height: 300,
                  text: content,
                  ...(relPath ? { projectFilePath: relPath } : {}),
                };
          const nextNodes =
            idx >= 0
              ? existingBasic.map((n, i) => (i === idx ? nextCard : n))
              : [...existingBasic, nextCard];
          await canvasStore.patchCanvasState({
            agentId: compositeKey,
            ...(input.projectId ? { projectId: input.projectId } : {}),
            changes: { workbenchBasicNodes: nextNodes } as never,
            base: state,
            expectedRevision: snap.revision,
          });
          return {
            text: pickLoomText(
              locale,
              `已写入画布卡片「${title}」(${targetId})`,
              `Wrote canvas card "${title}" (${targetId})`,
            ),
            cardId: targetId,
          };
        },
        ...(deps.sendWorkflowWebhook ? { sendWebhook: deps.sendWorkflowWebhook } : {}),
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
      ? canvasStore.onFileWritten(({ agentId: key, path: relPath, mtimeMs }) => {
          if (!/\.html?$/i.test(relPath) || relPath.startsWith(".loom/")) return;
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
        })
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
    return c.json(mediaService.getModels(resolveRequestLocale(c.req.raw.headers)));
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
      const body = (await c.req.json()) as LoomMediaGenerateInput;
      const key = scopedAgentKey(actor, body.agentId || "");
      if (!key) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const task = await runAsTenant(actor, () =>
        mediaActorUserIdStorage.run(actor.userId, () =>
          mediaService.generate({ ...body, agentId: key }),
        ),
      );
      return c.json({ ...task, agentId: body.agentId }, 202);
    } catch (error) {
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

  // --- Personal Assets ---
  const personalAssetThumbDir = (spaceId: string): string => {
    const safeSpace = sanitizeSegment(spaceId) ?? "default";
    return join(engineDataRoot, "personal-asset-thumbs", safeSpace);
  };
  const personalAssetThumbFileName = (assetId: string, revision: number): string | null => {
    const safeId = sanitizeSegment(assetId);
    if (!safeId) return null;
    const rev = Math.max(0, Math.floor(Number.isFinite(revision) ? revision : 0));
    return `${safeId}-r${rev}.jpg`;
  };

  app.get("/api/loom/personal-assets", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const store = getPersonalAssetStore(actor.spaceId);
      const analysisStates = store.listAnalysisStates();
      const thumbDir = personalAssetThumbDir(actor.spaceId);
      const thumbNames = await readdir(thumbDir).catch(() => [] as string[]);
      const existingThumbs = new Set<string>(thumbNames.filter((n) => n.endsWith(".jpg")));
      const rawAssets = store.list();
      const assets =
        existingThumbs.size > 0
          ? rawAssets.map((asset) => {
              const fileName = personalAssetThumbFileName(asset.id, asset.revision);
              if (!fileName || !existingThumbs.has(fileName)) return asset;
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
    if (!/^[a-zA-Z0-9._-]+-r\d+\.jpg$/.test(filename)) return c.text("Not Found", 404);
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
      const revision =
        typeof body.revision === "number" && Number.isFinite(body.revision) ? body.revision : 1;
      const fileName = personalAssetThumbFileName(assetId, revision);
      if (!fileName) return c.json({ ok: false, error: "Invalid assetId" }, 400);
      const dir = personalAssetThumbDir(actor.spaceId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, fileName), bytes);
      const prefix = `${sanitizeSegment(assetId)}-r`;
      for (const other of readdirSync(dir)) {
        if (other !== fileName && other.startsWith(prefix) && other.endsWith(".jpg")) {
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
      const store = getPersonalAssetStore(actor.spaceId);
      let queued = 0;
      for (const asset of store.list()) {
        if (asset.deletedAt) continue;
        if (!isAutoSummarizableAssetKind(asset.kind)) continue;
        const hasSummary = Boolean(asset.description?.trim());
        const hasAiTags = Boolean(asset.aiTags && asset.aiTags.length > 0);
        if (!hasSummary && !hasAiTags) {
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
      const assetIdSet = new Set(activeAssets.map((a) => a.id));
      const assetByFilename = new Map<string, string>();
      for (const asset of activeAssets) {
        const latestName = asset.versions.at(-1)?.filename?.trim().toLowerCase();
        if (latestName && !assetByFilename.has(latestName)) {
          assetByFilename.set(latestName, asset.id);
        }
        const displayName = asset.name.trim().toLowerCase();
        if (displayName && !assetByFilename.has(displayName)) {
          assetByFilename.set(displayName, asset.id);
        }
      }

      const canvases: LibraryGraphCanvasLineage[] = [];
      const spaceDir = join(workspacesRoot, spaceKey);
      const entries = await readdir(spaceDir, { withFileTypes: true }).catch(() => []);
      const projectJobs: Array<{
        agentKey: string;
        compositeKey: string;
        projId: string;
        projTitle: string;
      }> = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const agentKey = sanitizeSegment(entry.name);
        if (!agentKey) continue;
        const compositeKey = `${spaceKey}::${agentKey}`;
        const summaries = listProjectSummaries(join(spaceDir, agentKey));
        for (const proj of summaries) {
          projectJobs.push({
            agentKey,
            compositeKey,
            projId: proj.id,
            projTitle: proj.title || proj.id,
          });
        }
      }

      const snapshots = await Promise.all(
        projectJobs.map(async (job) => ({
          job,
          snap: await canvasStore.getCanvasState(job.compositeKey, job.projId).catch(() => null),
        })),
      );

      for (const { job, snap } of snapshots) {
        const state = isPlainObject(snap?.state) ? snap.state : null;
        const basicNodes = Array.isArray(state?.workbenchBasicNodes)
          ? state.workbenchBasicNodes
          : [];
        const imageNodes = Array.isArray(state?.workbenchImages) ? state.workbenchImages : [];
        const instanceNodes = Array.isArray(state?.workbenchInstances)
          ? state.workbenchInstances
          : [];
        const legacyNodes = Array.isArray(state?.nodes) ? state.nodes : [];
        const rawNodes = [...basicNodes, ...imageNodes, ...instanceNodes, ...legacyNodes];
        const rawEdges = [
          ...(Array.isArray(state?.workbenchEdges) ? state.workbenchEdges : []),
          ...(Array.isArray(state?.edges) ? state.edges : []),
        ];
        const nodeToAssetId = new Map<string, string>();
        const fileIds = new Set<string>();

        for (const rawNode of rawNodes) {
          if (!isPlainObject(rawNode) || typeof rawNode.id !== "string") continue;
          const data = isPlainObject(rawNode.data) ? rawNode.data : rawNode;
          let matchedId: string | undefined;
          const explicitAssetId =
            typeof data.assetId === "string"
              ? data.assetId
              : typeof data.libraryAssetId === "string"
                ? data.libraryAssetId
                : undefined;
          if (explicitAssetId && assetIdSet.has(explicitAssetId)) {
            matchedId = explicitAssetId;
          } else {
            const candidates = [
              typeof data.path === "string" ? basename(data.path) : "",
              typeof data.filePath === "string" ? basename(data.filePath) : "",
              typeof data.src === "string" ? basename(data.src.split("?")[0] ?? "") : "",
              typeof data.title === "string" ? data.title : "",
              typeof data.label === "string" ? data.label : "",
              typeof data.name === "string" ? data.name : "",
            ];
            for (const rawName of candidates) {
              const key = rawName.trim().toLowerCase();
              if (key && assetByFilename.has(key)) {
                matchedId = assetByFilename.get(key);
                break;
              }
            }
          }
          if (matchedId) {
            nodeToAssetId.set(rawNode.id, matchedId);
            fileIds.add(matchedId);
          }
        }

        const edges: Array<{ fromFileId: string; toFileId: string; label: string }> = [];
        for (const rawEdge of rawEdges) {
          if (!isPlainObject(rawEdge)) continue;
          const srcNodeId =
            typeof rawEdge.source === "string"
              ? rawEdge.source
              : typeof rawEdge.from === "string"
                ? rawEdge.from
                : typeof rawEdge.sourceId === "string"
                  ? rawEdge.sourceId
                  : undefined;
          const dstNodeId =
            typeof rawEdge.target === "string"
              ? rawEdge.target
              : typeof rawEdge.to === "string"
                ? rawEdge.to
                : typeof rawEdge.targetId === "string"
                  ? rawEdge.targetId
                  : undefined;
          const src = srcNodeId ? nodeToAssetId.get(srcNodeId) : undefined;
          const dst = dstNodeId ? nodeToAssetId.get(dstNodeId) : undefined;
          if (!src || !dst || src === dst) continue;
          const label =
            typeof rawEdge.label === "string" && rawEdge.label.trim()
              ? rawEdge.label.trim()
              : isPlainObject(rawEdge.data) &&
                  typeof rawEdge.data.label === "string" &&
                  rawEdge.data.label.trim()
                ? rawEdge.data.label.trim()
                : pickLoomText(locale, "画布关联", "Canvas link");
          edges.push({ fromFileId: src, toFileId: dst, label });
        }

        if (fileIds.size >= 2 || edges.length > 0) {
          canvases.push({
            projectId: `${job.agentKey}:${job.projId}`,
            projectName: job.projTitle,
            fileIds: [...fileIds],
            edges,
          });
        }
      }

      const workflows = collectWorkflowLineageFromStore(getWorkflowStore(actor.spaceId));
      const lineage: LibraryGraphLineageData = { workflows, canvases };
      return c.json({ ok: true, lineage });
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
        await inspirationService.webInspiration.refresh(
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
        await inspirationService.datavizInspiration.refresh(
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
        await inspirationService.slidesInspiration.refresh(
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
    "你是工作流专属助手，专注于当前工作流画布：设计新工作流、讲解完整节点与模型能力、优化现有步骤提示词与连线、增量增删改节点以及运行/排查工作流。",
    '所有操作优先使用原生工作流工具：loom_workflow（action="capabilities" 查全部节点/模型/通知渠道能力、action="list_presets" 查预设、action="list"/"get" 查看、修改已有工作流优先用 action="patch" 避免覆盖其他节点，新建用 action="save" 省略 workflow_id，支持 duplicate/delete 及 start/status/approve_step/rerun_step/cancel 运行控制）。',
    "绝不要在普通创意画布上乱建无关卡片，除非用户明确要求。回答简洁直白，给明确方案后再执行。",
  ].join("\n");
  const WORKFLOW_COPILOT_INSTRUCTIONS_EN = [
    "You are the dedicated Workflow Copilot focused exclusively on the Workflow Editor canvas: designing new workflows, explaining full node/model capabilities, optimizing prompts and edges, patching individual steps, and running/debugging workflows.",
    'Always prefer native workflow tools: loom_workflow (action="capabilities" and action="list_presets" to query, action="patch" when editing an existing workflow so untouched nodes stay intact, action="save" omitting workflow_id to create, duplicate/delete for lifecycle, and start/status/approve_step/rerun_step/cancel to run).',
    "Do not create unrelated cards on the regular creative canvas unless the user explicitly asks. Keep answers concise and direct.",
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

    try {
      const bot = await runAsTenant(actor, async () => {
        const repos = createRepos(prisma);
        const existing = await prisma.bot.findFirst({
          where: {
            spaceId: actor.spaceId,
            spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
            archivedAt: null,
          },
          select: { id: true },
        });
        if (existing) {
          return repos.getBotView(actor, existing.id);
        }

        // Inherit model selection from the active visible bot (or first visible bot in space)
        // when first created so the copilot works immediately without extra model setup.
        const modelSource = sourceBotId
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
          modelProvider: modelSource?.modelProvider ?? null,
          modelId: modelSource?.modelId ?? null,
          thinkingLevel: modelSource?.thinkingLevel ?? null,
        });
      });
      return c.json({ ok: true, bot });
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
        isPlainObject(body) && typeof body.message === "string"
          ? body.message.trim().toLowerCase()
          : "";
      const store = getWorkflowStore(actor.spaceId);
      const matches: Array<{ workflowId: string; name: string; scenario: string; score: number }> =
        [];

      const tokenizeMatchTerms = (raw: string): Set<string> => {
        const lower = raw.toLowerCase();
        const terms = new Set<string>();
        for (const word of lower.split(/[\s,，。！？、；;:/()（）【】]+/)) {
          const w = word.trim();
          if (w.length >= 2) terms.add(w);
          // Generate 2-char shingles for CJK-heavy Chinese phrases without whitespace.
          if (w.length >= 2) {
            for (let i = 0; i <= w.length - 2; i++) {
              terms.add(w.slice(i, i + 2));
            }
          }
        }
        return terms;
      };

      if (message) {
        const msgTerms = tokenizeMatchTerms(message);
        for (const wf of store.list(locale)) {
          const trigger = wf.nodes.find((n) => n.kind === "trigger");
          if (!trigger || trigger.config.triggerType !== "chat") continue;
          const scenario =
            typeof trigger.config.scenario === "string" ? trigger.config.scenario.trim() : "";
          if (!scenario) continue;
          const haystack = `${scenario} ${wf.name} ${wf.description}`.toLowerCase();
          let score = 0;
          if (haystack.includes(message)) score += 10;
          if (message.includes(wf.name.toLowerCase())) score += 8;
          const scenarioTerms = tokenizeMatchTerms(`${scenario} ${wf.name}`);
          let overlapCount = 0;
          for (const term of msgTerms) {
            if (scenarioTerms.has(term) || haystack.includes(term)) {
              overlapCount += 1;
            }
          }
          if (overlapCount >= 2) {
            score += overlapCount;
          }
          if (score > 0) {
            matches.push({ workflowId: wf.id, name: wf.name, scenario, score });
          }
        }
        matches.sort((a, b) => b.score - a.score);
      }
      return c.json({ ok: true, matches });
    } catch (error) {
      return jsonError(c, error);
    }
  });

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
      return jsonError(c, error, 404);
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
        runner.rerunStep(c.req.param("runId"), c.req.param("nodeId"), cascade),
      );
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, 400);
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
        runner.submitApproval(c.req.param("runId"), c.req.param("nodeId"), body),
      );
      return c.json({ run });
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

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
      return jsonError(c, error, 404);
    }
  });

  app.delete("/api/loom/workflows/:id", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const workflowId = c.req.param("id");
      const store = getWorkflowStore(actor.spaceId);
      const deleted = store.delete(workflowId);
      if (!deleted) return c.json({ ok: false, error: "Workflow not found" }, 404);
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
      const body = (await c.req.json().catch(() => ({}))) as LoomWorkflowRunStartInput;
      const runner = getWorkflowRunner(actor.spaceId);
      const run = workflowLocaleStorage.run(locale, () => runner.startRun(c.req.param("id"), body));
      return c.json({ run }, 201);
    } catch (error) {
      return jsonError(c, error, 404);
    }
  });

  app.post("/api/loom/workflows/:id/webhook", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    try {
      const store = getWorkflowStore(actor.spaceId);
      const workflow = store.get(c.req.param("id"));
      if (!workflow) return c.json({ ok: false, error: "Workflow not found" }, 404);

      const body = await c.req.json().catch(() => ({}));
      const triggerNode = workflow.nodes.find((n) => n.kind === "trigger");
      const expectedSecret =
        typeof triggerNode?.config.webhookSecret === "string"
          ? triggerNode.config.webhookSecret.trim()
          : "";
      if (expectedSecret) {
        const providedSecret =
          c.req.header("x-loom-webhook-secret")?.trim() ||
          (isPlainObject(body) && typeof body.secret === "string" ? body.secret.trim() : "");
        if (providedSecret !== expectedSecret) {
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
        runner.startRun(workflow.id, {
          ...(triggerInput ? { triggerInput } : {}),
          agentId:
            isPlainObject(body) && typeof body.agentId === "string" ? body.agentId : "default",
          ...(isPlainObject(body) && typeof body.projectId === "string"
            ? { projectId: body.projectId }
            : {}),
        }),
      );
      return c.json({ ok: true, run }, 201);
    } catch (error) {
      return jsonError(c, error, 400);
    }
  });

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

  mountLoomDesignSystemRoutes(app, {
    engineDataRoot,
    requireActor,
    findCanvasReferences: findDesignSystemCanvasReferences,
    ...(deps.runPersonalAssetPrompt ? { runPersonalAssetPrompt: deps.runPersonalAssetPrompt } : {}),
  });

  mountLoomPreflightRoutes(app, {
    engineDataRoot,
    canvasStore,
    requireActor,
    prisma: deps.prisma,
    events: deps.events,
  });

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
    mediaService,
    mediaReady,
    inspirationService,
    canvasStore,
    startWorkflowRun: (input) => {
      const spaceKey = sanitizeSegment(input.spaceId) ?? "default";
      const store = getWorkflowStore(input.spaceId);
      if (!store.get(input.workflowId)) return null;
      latestSpaceActorUserId.set(spaceKey, input.userId);
      const runner = getWorkflowRunner(input.spaceId);
      const wfRun = workflowLocaleStorage.run(input.locale ?? "zh-CN", () =>
        runner.startRun(input.workflowId, {
          ...(input.triggerInput ? { triggerInput: input.triggerInput } : {}),
          ...(input.agentId ? { agentId: input.agentId } : {}),
        }),
      );
      return { id: wfRun.id };
    },
    close: () => {
      collabClosed = true;
      if (unsubscribeRealtimeCanvas) {
        const unsub = unsubscribeRealtimeCanvas;
        unsubscribeRealtimeCanvas = undefined;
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
      for (const wfStore of workflowStores.values()) {
        wfStore.close();
      }
      workflowStores.clear();
      workflowRunners.clear();
    },
  };
}
