import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { LoomCanvasRecord, LoomJsonValue } from "@designpod/canvas-contracts/ipc";
import { isBackgroundRunTrigger, redactSecrets } from "@designpod/core";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { pickLoomText, resolveLoomLocale } from "@designpod/studio-engine";
import { getSharedLoomBrowserService } from "@designpod/studio-engine/browser/agent-browser-service";
import {
  applyQueuedOp,
  cleanDisplayFileName,
  extractFileTitleAndExcerpt,
  isGenericOrInternalTitle,
  LoomCanvasStore,
} from "@designpod/studio-engine/canvas-store";
import { LoomCliRuntimeManager } from "@designpod/studio-engine/cli-runtime-manager";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type {
  ExternalMediaProviderCredential,
  LoomMediaSecretCipher,
} from "@designpod/studio-engine/media/config-store";
import { createLocalCliMediaAdapter } from "@designpod/studio-engine/media/local-cli-adapter";
import type { LoomMediaSpeechBridge } from "@designpod/studio-engine/media/media-service";
import { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { readWorkspaceMediaOverrides } from "@designpod/studio-engine/workspace-settings-reader";
import type { PrecreatedCanvasCard, RunContext } from "../assembly/run-context.js";
import { isStreamingDiagramBackendEnabled } from "../chat-visual-features.js";
import type { StreamableLoomCardPreview } from "./loom-card-stream-preview.js";
import { defaultGeneratingStatusText, inferArtifactKind } from "./loom-card-stream-preview.js";
import { UPSTREAM_PROCESS_RESERVE_WIDTH } from "./loom-design/canvas-process-artifacts.js";

export { defaultGeneratingStatusText, inferArtifactKind };

const runLocaleCache = new WeakMap<object, string>();

/**
 * Synchronously read an explicitly attached or cached locale from `RunContext`,
 * returning `undefined` when omitted (defaulting to Chinese in `pickLoomText`).
 */
export function getRunLocale(ctx: RunContext | undefined | null): string | undefined {
  if (!ctx || typeof ctx !== "object") return undefined;
  const direct =
    (ctx as { locale?: string | null }).locale ??
    (ctx.run as { locale?: string | null } | undefined)?.locale ??
    (ctx.context as { locale?: string | null } | undefined)?.locale;
  if (typeof direct === "string" && direct.trim()) {
    return resolveLoomLocale(direct);
  }
  return runLocaleCache.get(ctx);
}

/**
 * Resolve the user UI locale for a `RunContext` (explicit override first, then `user.locale`
 * via Prisma when available), caching the result on `ctx` for synchronous helpers.
 */
export async function resolveRunLocale(
  ctx: RunContext | undefined | null,
): Promise<string | undefined> {
  if (!ctx || typeof ctx !== "object") return undefined;
  const direct =
    (ctx as { locale?: string | null }).locale ??
    (ctx.run as { locale?: string | null } | undefined)?.locale ??
    (ctx.context as { locale?: string | null } | undefined)?.locale;
  if (typeof direct === "string" && direct.trim()) {
    return resolveLoomLocale(direct);
  }
  const cached = runLocaleCache.get(ctx);
  if (cached) return cached;
  const userId = ctx.run?.userId;
  const findUnique = (
    ctx.deps as unknown as
      | {
          prisma?: {
            user?: {
              findUnique?: (args: {
                where: { id: string };
                select: { locale: true };
              }) => Promise<{ locale?: string | null } | null>;
            };
          };
        }
      | undefined
  )?.prisma?.user?.findUnique;
  if (userId && typeof findUnique === "function") {
    try {
      const user = await findUnique({ where: { id: userId }, select: { locale: true } });
      const resolved = resolveLoomLocale(user?.locale);
      runLocaleCache.set(ctx, resolved);
      return resolved;
    } catch {
      // Best-effort lookup; fall back to default locale.
    }
  }
  return undefined;
}

export function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Pure, side-effect-free resolution of the Loom workspace root directory for a run.
 * Does not create any directories on disk so read-only prompt assembly stays clean.
 */
export function resolveLoomWorkspacePathForRun(
  dataDir: string | undefined,
  spaceId: string,
  botId: string,
  groupId?: string | null,
): string | null {
  if (!dataDir?.trim()) return null;
  const rawAgent = groupId ? `group-${groupId}` : botId;
  const cleanSpace = sanitizeSegment(spaceId);
  const cleanAgent = sanitizeSegment(rawAgent);
  if (!cleanSpace || !cleanAgent) return null;
  return join(resolve(dataDir), "loom-workspaces", cleanSpace, cleanAgent);
}

export function createAesSecretCipher(encryptionKey: string): LoomMediaSecretCipher {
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

export interface LoomToolServices {
  readonly canvasStore: LoomCanvasStore;
  readonly mediaService: LoomMediaService;
  readonly mediaReady: Promise<void>;
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  readonly getWorkflowStore: (spaceId: string) => LoomWorkflowStore;
  readonly getDesignSystemStore: (spaceId: string) => LoomDesignSystemStore;
  readonly getInspirationService: () => LoomInspirationService;
  readonly engineDataRoot: string;
  readonly dispose: () => Promise<void>;
}

type ExternalMediaCredResolver = () => Promise<
  Partial<
    Record<
      import("@designpod/canvas-contracts/ipc").LoomMediaProviderId,
      ExternalMediaProviderCredential
    >
  >
>;

export const LOOM_CANVAS_REVISION_TOPIC = "loom-canvas:revision";

export interface LoomCanvasRevisionBroadcast {
  readonly agentId: string;
  readonly projectId: string;
  readonly revision: number;
  readonly sourceClientId?: string | undefined;
}

const servicesByDataDir = new Map<string, LoomToolServices>();
const externalCredResolvers = new Map<string, ExternalMediaCredResolver>();
const speechBridges = new Map<string, LoomMediaSpeechBridge>();
const canvasChangePublishers = new Map<string, (event: LoomCanvasRevisionBroadcast) => void>();

/**
 * Registers a process-level fallback credential resolver (e.g. from Prisma `UserModelCredential`)
 * for the shared `LoomMediaService` keyed by `dataDir`.
 */
export function registerLoomMediaCredentialResolver(
  dataDir: string,
  resolver: ExternalMediaCredResolver,
): void {
  externalCredResolvers.set(resolve(dataDir), resolver);
}

/**
 * Registers a process-level speech synthesis bridge (dedicated Voice + account LLM fallback)
 * for the shared `LoomMediaService` keyed by `dataDir`.
 */
export function registerLoomSpeechBridge(dataDir: string, bridge: LoomMediaSpeechBridge): void {
  speechBridges.set(resolve(dataDir), bridge);
}

/**
 * Registers a cross-process canvas revision publisher (e.g. `worker` → `PostgresRealtimeFanout`)
 * so out-of-process Bot tool writes wake connected Canvas WebSocket peers immediately.
 */
export function registerLoomCanvasChangePublisher(
  dataDir: string,
  publisher: (event: LoomCanvasRevisionBroadcast) => void,
): void {
  canvasChangePublishers.set(resolve(dataDir), publisher);
}

export function getLoomServices(dataDir: string): LoomToolServices {
  const root = resolve(dataDir);
  const existing = servicesByDataDir.get(root);
  if (existing) return existing;

  const workspacesRoot = resolve(root, "loom-workspaces");
  const engineDataRoot = resolve(root, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const resolveCompositeWorkspace = (compositeKey: string): string | null => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const spaceKey = sanitizeSegment(compositeKey.slice(0, sep));
    const agentKey = sanitizeSegment(compositeKey.slice(sep + 2));
    if (!spaceKey || !agentKey) return null;
    const dir = join(workspacesRoot, spaceKey, agentKey);
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  const canvasStore = new LoomCanvasStore(resolveCompositeWorkspace);
  canvasStore.onChanged((event) => {
    if (typeof event.revision !== "number") return;
    canvasChangePublishers.get(root)?.({
      agentId: event.agentId,
      projectId: event.projectId ?? "default",
      revision: event.revision,
      ...(event.sourceClientId ? { sourceClientId: event.sourceClientId } : {}),
    });
  });
  const encryptionKey = resolveEncryptionKey(process.env);
  const cipher = createAesSecretCipher(encryptionKey);
  const cliManager = new LoomCliRuntimeManager({
    configFilePath: join(engineDataRoot, "loom-cli-config.json"),
    cipher,
  });
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore, {
    cliAdapter: createLocalCliMediaAdapter({
      dataDir: root,
      resolveProviderEnv: async (providerId) =>
        providerId === "codex"
          ? cliManager.getResolvedEnvForProvider("codex")
          : providerId === "grok-cli"
            ? cliManager.getResolvedEnvForProvider("grok")
            : cliManager.getResolvedEnvForProvider(providerId),
    }),
    resolveSpaceMediaOverrides: (spaceId) => readWorkspaceMediaOverrides(root, spaceId),
    resolveExternalCredentials: () => externalCredResolvers.get(root)?.() ?? Promise.resolve({}),
    speechBridge: {
      inspectCapabilities: () =>
        speechBridges.get(root)?.inspectCapabilities() ??
        Promise.resolve({
          ready: false,
          provider: null,
          source: "none" as const,
          voices: [],
          availableProviders: [],
        }),
      synthesize: (req) => {
        const bridge = speechBridges.get(root);
        if (!bridge) {
          throw new Error("Speech synthesis bridge is not configured in this process.");
        }
        return bridge.synthesize(req);
      },
    },
  });
  const mediaReady = mediaService.init().catch(() => undefined);

  const personalAssetStores = new Map<string, LoomPersonalAssetStore>();
  const getPersonalAssetStore = (spaceId: string): LoomPersonalAssetStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = personalAssetStores.get(key);
    if (!store) {
      store = new LoomPersonalAssetStore(join(engineDataRoot, "personal-assets", key));
      personalAssetStores.set(key, store);
    }
    return store;
  };

  const workflowStores = new Map<string, LoomWorkflowStore>();
  const getWorkflowStore = (spaceId: string): LoomWorkflowStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = workflowStores.get(key);
    if (!store) {
      store = new LoomWorkflowStore(join(engineDataRoot, "workflows", key), { cipher });
      workflowStores.set(key, store);
    }
    return store;
  };

  const designSystemStores = new Map<string, LoomDesignSystemStore>();
  const getDesignSystemStore = (spaceId: string): LoomDesignSystemStore => {
    const key = sanitizeSegment(spaceId) ?? "default";
    let store = designSystemStores.get(key);
    if (!store) {
      store = new LoomDesignSystemStore(join(engineDataRoot, "design-systems", key));
      designSystemStores.set(key, store);
    }
    return store;
  };

  let inspirationService: LoomInspirationService | null = null;
  const getInspirationService = (): LoomInspirationService => {
    if (!inspirationService) {
      const repoResourcesDir = resolve(import.meta.dirname, "../../../../../resources");
      const cwdResourcesDir = resolve(process.cwd(), "resources");
      const resourcesDir = existsSync(join(repoResourcesDir, "inspiration"))
        ? repoResourcesDir
        : existsSync(join(cwdResourcesDir, "inspiration"))
          ? cwdResourcesDir
          : repoResourcesDir;
      inspirationService = new LoomInspirationService(engineDataRoot, { resourcesDir });
    }
    return inspirationService;
  };

  const dispose = async () => {
    for (const store of personalAssetStores.values()) {
      try {
        store.close();
      } catch {
        /* ignore */
      }
    }
    personalAssetStores.clear();
    for (const wfStore of workflowStores.values()) {
      try {
        wfStore.close();
      } catch {
        /* ignore */
      }
    }
    workflowStores.clear();
    designSystemStores.clear();
    try {
      await getSharedLoomBrowserService(engineDataRoot).closeAll();
    } catch {
      /* ignore */
    }
    try {
      await mediaService.stopBridge();
    } catch {
      /* ignore */
    }
  };

  const created: LoomToolServices = {
    canvasStore,
    mediaService,
    mediaReady,
    getPersonalAssetStore,
    getWorkflowStore,
    getDesignSystemStore,
    getInspirationService,
    engineDataRoot,
    dispose,
  };
  servicesByDataDir.set(root, created);
  return created;
}

const preDisposeHooks = new Set<() => void>();

export function registerLoomServicesDisposeHook(hook: () => void): void {
  preDisposeHooks.add(hook);
}

/** Disposes cached Loom tool services (SQLite handles, browser sessions, media bridge) on shutdown. */
export async function disposeLoomServices(): Promise<void> {
  for (const hook of preDisposeHooks) {
    try {
      hook();
    } catch {
      // Best-effort cleanup before closing stores
    }
  }
  const active = [...servicesByDataDir.values()];
  servicesByDataDir.clear();
  await Promise.allSettled(active.map((svc) => svc.dispose()));
}

export function scopedKeyForRun(
  ctx: RunContext,
): { key: string; agentId: string; spaceKey: string } | null {
  const agentId = ctx.thread.groupId ? `group-${ctx.thread.groupId}` : ctx.bot.id;
  const cleanSpace = sanitizeSegment(ctx.run.spaceId);
  const cleanAgent = sanitizeSegment(agentId);
  if (!cleanSpace || !cleanAgent) return null;
  return { key: `${cleanSpace}::${cleanAgent}`, agentId: cleanAgent, spaceKey: cleanSpace };
}

export async function resolveTargetProjectId(
  canvasStore: LoomCanvasStore,
  key: string,
  requestedProjectId?: string,
): Promise<string> {
  const trimmed = requestedProjectId?.trim();
  if (trimmed && trimmed !== "active") return trimmed;
  const listed = await canvasStore.listProjects(key);
  return listed.activeProjectId || "default";
}

function normalizeCanvasCardPath(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/|\/)+/, "");
}

export function findExistingCardIdByPath(
  state: LoomCanvasRecord,
  filePath: string | undefined,
  excludeCardId?: string,
): string | undefined {
  const target = normalizeCanvasCardPath(filePath);
  if (!target) return undefined;
  const collections = [state.workbenchBasicNodes, state.workbenchImages];
  for (const list of collections) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as LoomCanvasRecord;
      const id = typeof rec.id === "string" ? rec.id : "";
      if (!id || (excludeCardId && id === excludeCardId)) continue;
      const artifact =
        rec.artifact && typeof rec.artifact === "object" && !Array.isArray(rec.artifact)
          ? (rec.artifact as LoomCanvasRecord)
          : undefined;
      const resource =
        artifact?.resource &&
        typeof artifact.resource === "object" &&
        !Array.isArray(artifact.resource)
          ? (artifact.resource as LoomCanvasRecord)
          : undefined;
      const candidates = [
        typeof resource?.path === "string" ? resource.path : undefined,
        typeof rec.projectFilePath === "string" ? rec.projectFilePath : undefined,
        typeof rec.timelineFilePath === "string" ? rec.timelineFilePath : undefined,
        typeof rec.file === "string" ? rec.file : undefined,
        typeof rec.filePath === "string" ? rec.filePath : undefined,
        typeof rec.sourcePath === "string" ? rec.sourcePath : undefined,
      ];
      if (candidates.some((candidate) => normalizeCanvasCardPath(candidate) === target)) {
        return id;
      }
    }
  }
  return undefined;
}

function hasCanvasCard(state: LoomCanvasRecord, cardId: string): boolean {
  const collections = [state.workbenchBasicNodes, state.workbenchImages, state.workbenchInstances];
  for (const list of collections) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (entry && typeof entry === "object" && (entry as { id?: unknown }).id === cardId) {
        return true;
      }
    }
  }
  return false;
}

function diffCanvasChanges(before: LoomCanvasRecord, after: LoomCanvasRecord): LoomCanvasRecord {
  const changes: LoomCanvasRecord = {};
  for (const [k, value] of Object.entries(after)) {
    if (value !== before[k] && value !== undefined) {
      changes[k] = value as LoomJsonValue;
    }
  }
  return changes;
}

const canvasProjectLocks = new Map<string, Promise<unknown>>();

export async function withCanvasProjectLock<T>(
  key: string,
  projectId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const lockKey = `${key}::${projectId}`;
  const prev = canvasProjectLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  canvasProjectLocks.set(lockKey, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (canvasProjectLocks.get(lockKey) === tail) {
      canvasProjectLocks.delete(lockKey);
    }
  }
}

export function mediaInvocationId(ctx: RunContext, executionId: string): string {
  return createHash("sha256")
    .update(JSON.stringify([ctx.runId, executionId]))
    .digest("hex");
}

export async function applyCanvasOpOnProject(
  canvasStore: LoomCanvasStore,
  key: string,
  requestedProjectId: string | undefined,
  op: LoomCanvasRecord,
): Promise<{
  projectId: string;
  revision: number;
  touchedNodeIds: string[];
}> {
  const projectId = await resolveTargetProjectId(canvasStore, key, requestedProjectId);
  return withCanvasProjectLock(key, projectId, async () => {
    const snapshot = await canvasStore.getCanvasState(key, projectId);
    const state = (snapshot.state ?? {}) as LoomCanvasRecord;
    const nextState = applyQueuedOp(state, op);
    if (!nextState) {
      throw new Error(`Canvas operation "${String(op.type)}" could not be applied.`);
    }
    const changes = diffCanvasChanges(state, nextState);
    const patched = await canvasStore.patchCanvasState({
      agentId: key,
      projectId,
      changes,
      base: state,
      imagePreconditions:
        op.installEdit && typeof op.id === "string" && typeof op.basePath === "string"
          ? [
              {
                id: op.id,
                path: op.basePath,
                taskIds: [String(op.baseTaskId ?? "")],
                version: String(op.baseVersion ?? ""),
              },
            ]
          : [],
      expectedRevision: snapshot.revision,
    });
    const lastAiEdit = nextState.loomLastAiEdit as { nodeIds?: unknown } | undefined;
    const touchedNodeIds = Array.isArray(lastAiEdit?.nodeIds)
      ? lastAiEdit.nodeIds.filter(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      : [];
    return {
      projectId,
      revision: patched.revision,
      touchedNodeIds,
    };
  });
}

export type LoomCanvasTouchPhase = "creating" | "updated" | "failed" | "streaming";

export interface LoomCanvasDeltaPayload {
  readonly basicNodes?: readonly LoomCanvasRecord[];
  readonly images?: readonly LoomCanvasRecord[];
  readonly edges?: readonly LoomCanvasRecord[];
  readonly removedNodeIds?: readonly string[];
  readonly loomLastAiEdit?: LoomCanvasRecord;
}

export interface LoomCanvasStreamPatch {
  readonly cardId: string;
  readonly statusText?: string;
  readonly polishPhase?: "working" | "done" | "clear";
  readonly text?: string;
  readonly html?: string;
  readonly imageSlot?: {
    readonly slot: string;
    readonly url: string;
  };
  readonly tableData?: {
    readonly columns: readonly string[];
    readonly rows: readonly (readonly string[])[];
  };
}

const MAX_SSE_DELTA_BYTES = 48 * 1024;

function trimDeltaForSse(
  delta: LoomCanvasDeltaPayload | undefined,
): LoomCanvasDeltaPayload | undefined {
  if (!delta) return undefined;
  try {
    const raw = JSON.stringify(delta);
    if (Buffer.byteLength(raw, "utf8") <= MAX_SSE_DELTA_BYTES) {
      return delta;
    }
  } catch {
    // Fall back to revision-based loadState on unserializable payload.
  }
  return undefined;
}

/**
 * Push a lightweight `thread.meta` SSE signal so the frontend canvas applies incremental deltas
 * or streaming patches immediately (<20ms, zero extra HTTP round-trips).
 */
export async function notifyLoomCanvasUpdated(
  ctx: RunContext,
  detail: {
    projectId: string;
    revision: number;
    nodeIds: string[];
    phase: LoomCanvasTouchPhase;
    kind?: string;
    title?: string;
    delta?: LoomCanvasDeltaPayload;
    streamPatch?: LoomCanvasStreamPatch;
    allowCancelledRun?: boolean;
  },
): Promise<void> {
  if (ctx.scripted || !ctx.deps?.events?.append) return;
  const safeDelta = trimDeltaForSse(detail.delta);
  const agentId = ctx.thread.groupId ? `group-${ctx.thread.groupId}` : ctx.bot.id;
  try {
    await ctx.deps.events.append({
      spaceId: ctx.run.spaceId,
      threadId: ctx.thread.id,
      botId: ctx.bot.id,
      runId: ctx.runId,
      type: "thread.meta",
      lease: { owner: ctx.workerId, fence: ctx.fence },
      ...(detail.allowCancelledRun ? { allowCancelledRun: true } : {}),
      payload: {
        loomCanvas: {
          agentId,
          projectId: detail.projectId,
          revision: detail.revision,
          nodeIds: detail.nodeIds,
          phase: detail.phase,
          ...(detail.kind ? { kind: detail.kind } : {}),
          ...(detail.title ? { title: detail.title } : {}),
          ...(safeDelta ? { delta: safeDelta } : {}),
          ...(detail.streamPatch ? { streamPatch: detail.streamPatch } : {}),
        },
      },
    });
  } catch {
    // Best-effort real-time push; polling remains as fallback.
  }
}

const RAW_FILENAME_EXT_RE =
  /\.(?:html?|md|markdown|txt|csv|tsv|xlsx?|json|mp3|wav|m4a|mp4|webm|png|jpe?g|webp|pdf)$/i;

function defaultTitleForKind(kind?: string, locale?: string | null): string {
  switch (kind) {
    case "webpage":
      return pickLoomText(locale, "网页成果", "Webpage Artifact");
    case "presentation":
      return pickLoomText(locale, "演示文稿", "Presentation");
    case "table":
      return pickLoomText(locale, "数据表格", "Data Table");
    case "brief":
      return pickLoomText(locale, "视觉简报", "Visual Brief");
    case "storyboard":
      return pickLoomText(locale, "分镜脚本", "Storyboard");
    case "reasoning":
      return pickLoomText(locale, "思考白板", "Whiteboard");
    case "audio":
      return pickLoomText(locale, "音频素材", "Audio Asset");
    case "clip":
      return pickLoomText(locale, "剪辑工程", "Video Timeline");
    case "image":
      return pickLoomText(locale, "生成图片", "Generated Image");
    case "video":
      return pickLoomText(locale, "生成视频", "Generated Video");
    default:
      return pickLoomText(locale, "文档", "Document");
  }
}

function syntheticPathForKind(kind?: string): string {
  switch (kind) {
    case "webpage":
      return "page.html";
    case "presentation":
      return "deck.html";
    case "reasoning":
      return "board.reasoning.json";
    case "storyboard":
      return "plan.storyboard.json";
    case "clip":
      return "edit.timeline.json";
    default:
      return "doc.md";
  }
}

function compactPromptTitle(prompt: string, maxLen = 22): string {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  // Prefer the first natural clause before major punctuation if concise.
  const firstClause = normalized.split(/[。！？!?\n；;]/, 1)[0]?.trim() || normalized;
  const base = firstClause.length >= 4 ? firstClause : normalized;
  if (base.length <= maxLen) return base;
  const sliced = base.slice(0, maxLen);
  const lastBreak = Math.max(
    sliced.lastIndexOf("，"),
    sliced.lastIndexOf(","),
    sliced.lastIndexOf(" "),
  );
  if (lastBreak >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastBreak).trim();
  }
  return sliced.trim();
}

function looksLikeRawFilename(candidate: string, filePath?: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return true;
  if (isGenericOrInternalTitle(trimmed)) return true;
  if (RAW_FILENAME_EXT_RE.test(trimmed)) return true;
  if (filePath) {
    const leaf = filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? "";
    if (leaf && (trimmed === filePath || trimmed === leaf)) return true;
  }
  return false;
}

/**
 * Instant (<0.1ms), non-blocking card title resolver.
 * Keeps explicit human-readable titles intact; when omitted or given a raw filename/slug,
 * extracts the real title from in-memory content (HTML <title>/<h1>, Markdown heading, JSON title),
 * falling back to a clean humanized filename or concise prompt clause.
 */
export function resolveSmartCardTitle(options: {
  explicitTitle?: string | undefined;
  filePath?: string | undefined;
  content?: string | undefined;
  kind?: string | undefined;
  prompt?: string | undefined;
  locale?: string | null | undefined;
}): string {
  const explicit = options.explicitTitle?.trim() ?? "";
  if (explicit && !looksLikeRawFilename(explicit, options.filePath)) {
    return explicit.slice(0, 64);
  }

  if (options.content && options.content.trim()) {
    const extracted = extractFileTitleAndExcerpt(
      options.filePath || syntheticPathForKind(options.kind),
      options.content.slice(0, 12 * 1024),
    );
    if (extracted.title && !isGenericOrInternalTitle(extracted.title)) {
      return extracted.title.slice(0, 64);
    }
  }

  if (explicit && !isGenericOrInternalTitle(explicit)) {
    const cleanedExplicit = cleanDisplayFileName(explicit, {
      isPresentation: options.kind === "presentation",
    });
    if (cleanedExplicit && !isGenericOrInternalTitle(cleanedExplicit)) {
      return cleanedExplicit.slice(0, 64);
    }
  }

  if (options.prompt && options.prompt.trim()) {
    const fromPrompt = compactPromptTitle(options.prompt);
    if (fromPrompt) return fromPrompt;
  }

  if (options.filePath && options.filePath.trim()) {
    const cleanedPath = cleanDisplayFileName(options.filePath, {
      isPresentation: options.kind === "presentation",
    });
    if (cleanedPath) return cleanedPath.slice(0, 64);
  }

  return defaultTitleForKind(options.kind, options.locale);
}

function tryParseStoryboardPlan(content: string | undefined): LoomJsonValue | undefined {
  if (!content || !content.trim()) return undefined;
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (rec.storyboard && typeof rec.storyboard === "object" && !Array.isArray(rec.storyboard)) {
        return rec.storyboard as LoomJsonValue;
      }
      return rec as LoomJsonValue;
    }
  } catch {
    // Non-blocking fallback when storyboard JSON is incomplete/invalid.
  }
  return undefined;
}

function buildUpsertCanvasOp(
  state: LoomCanvasRecord,
  options: {
    cardId?: string;
    title: string;
    kind: string;
    content?: string;
    briefData?: LoomCanvasRecord;
    filePath?: string;
    status?: "generating" | "done" | "failed";
    statusText?: string;
    error?: string;
    aspectRatio?: string;
    prompt?: string;
    taskId?: string;
    upstreamNodeId?: string;
    reserveUpstreamCorridor?: boolean;
    phase?: LoomCanvasTouchPhase;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    versionEntry?: LoomCanvasRecord;
    activeVersionId?: string;
  },
): LoomCanvasRecord {
  const explicitId = options.cardId?.trim();
  const statusFields: LoomCanvasRecord = {
    ...(options.status ? { status: options.status } : {}),
    ...(options.statusText ? { statusText: options.statusText } : {}),
    ...(options.error ? { error: options.error } : {}),
    ...(options.aspectRatio ? { aspectRatio: options.aspectRatio } : {}),
    ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
    ...(options.taskId ? { taskId: options.taskId } : {}),
    ...(options.phase ? { phase: options.phase } : {}),
    ...(options.versionEntry ? { versionEntry: options.versionEntry } : {}),
    ...(options.activeVersionId ? { activeVersionId: options.activeVersionId } : {}),
  };
  const parsedStoryboardPlan =
    options.kind === "storyboard" ? tryParseStoryboardPlan(options.content) : undefined;

  if (explicitId && hasCanvasCard(state, explicitId)) {
    return {
      type: "update-card",
      id: explicitId,
      title: options.title,
      ...(options.kind === "brief" ? { kind: "brief" } : {}),
      ...(options.content !== undefined ? { text: options.content } : {}),
      ...(options.briefData !== undefined ? { briefData: options.briefData } : {}),
      ...(parsedStoryboardPlan !== undefined ? { plan: parsedStoryboardPlan } : {}),
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(typeof options.naturalWidth === "number" && options.naturalWidth > 0
        ? { naturalWidth: options.naturalWidth }
        : {}),
      ...(typeof options.naturalHeight === "number" && options.naturalHeight > 0
        ? { naturalHeight: options.naturalHeight }
        : {}),
      ...(typeof options.x === "number" ? { x: options.x } : {}),
      ...(typeof options.y === "number" ? { y: options.y } : {}),
      ...(typeof options.width === "number" ? { width: options.width } : {}),
      ...(typeof options.height === "number" ? { height: options.height } : {}),
      ...statusFields,
    };
  }

  const coords: LoomCanvasRecord = {
    ...(explicitId ? { id: explicitId } : {}),
    title: options.title,
    ...(typeof options.x === "number" ? { x: options.x } : {}),
    ...(typeof options.y === "number" ? { y: options.y } : {}),
    ...(typeof options.width === "number" ? { width: options.width } : {}),
    ...(typeof options.height === "number" ? { height: options.height } : {}),
    ...(options.upstreamNodeId ? { upstreamNodeId: options.upstreamNodeId } : {}),
    ...statusFields,
  };

  if (options.kind === "image") {
    return {
      type: "add-image",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(typeof options.naturalWidth === "number" && options.naturalWidth > 0
        ? { naturalWidth: options.naturalWidth }
        : {}),
      ...(typeof options.naturalHeight === "number" && options.naturalHeight > 0
        ? { naturalHeight: options.naturalHeight }
        : {}),
      ...coords,
    };
  }
  if (options.kind === "video") {
    return {
      type: "add-video",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...coords,
    };
  }
  if (options.kind === "storyboard") {
    return {
      type: "add-storyboard",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(parsedStoryboardPlan !== undefined ? { plan: parsedStoryboardPlan } : {}),
      ...coords,
    };
  }
  if (options.kind === "reasoning" || options.kind === "sketch" || options.kind === "whiteboard") {
    return {
      type: "add-sketch",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...coords,
    };
  }
  if (options.kind === "brief") {
    return {
      type: "add-brief",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(options.briefData !== undefined ? { briefData: options.briefData } : {}),
      ...(options.content !== undefined ? { text: options.content } : {}),
      ...coords,
    };
  }
  if (options.kind === "table") {
    return {
      type: "add-table",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(options.content !== undefined ? { text: options.content } : {}),
      ...coords,
    };
  }
  if (options.kind === "audio") {
    return {
      type: "add-audio",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...coords,
    };
  }
  if (options.kind === "clip") {
    return {
      type: "add-clip",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(options.content !== undefined ? { text: options.content } : {}),
      ...coords,
    };
  }
  if (options.kind === "webpage" || options.kind === "presentation") {
    const shouldReserveUpstreamCorridor =
      options.reserveUpstreamCorridor === true &&
      options.status === "generating" &&
      !options.upstreamNodeId &&
      typeof options.x !== "number";
    return {
      type: "add-page",
      format: options.kind === "presentation" ? "presentation" : "html",
      ...(options.filePath ? { file: options.filePath } : {}),
      ...(options.content !== undefined ? { text: options.content } : {}),
      ...(shouldReserveUpstreamCorridor
        ? { reserveLeftWidth: UPSTREAM_PROCESS_RESERVE_WIDTH }
        : {}),
      ...coords,
    };
  }

  return {
    type: "add-text",
    text: options.content ?? "",
    ...(options.filePath ? { file: options.filePath } : {}),
    ...coords,
  };
}

const CONTENT_HYDRATED_CARD_KINDS = new Set([
  "document",
  "note",
  "text",
  "brief",
  "table",
  "storyboard",
  "clip",
]);
const BINARY_NON_HYDRATABLE_EXT_RE =
  /\.(?:pdf|docx?|rtf|xlsx?|xlsm|zip|png|jpe?g|webp|gif|mp4|mov|webm|mp3|wav|m4a)$/i;
const MAX_HYDRATED_CARD_BYTES = 2 * 1024 * 1024;

export async function upsertNodeOnCanvas(
  canvasStore: LoomCanvasStore,
  key: string,
  options: {
    expectedImageTaskId?: string;
    expectedImageBase?: { path: string; version: string };
    projectId?: string;
    cardId?: string;
    title: string;
    kind: string;
    content?: string;
    briefData?: LoomCanvasRecord;
    filePath?: string;
    status?: "generating" | "done" | "failed";
    statusText?: string;
    error?: string;
    aspectRatio?: string;
    prompt?: string;
    taskId?: string;
    upstreamNodeId?: string;
    reserveUpstreamCorridor?: boolean;
    phase?: LoomCanvasTouchPhase;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    versionEntry?: LoomCanvasRecord;
    activeVersionId?: string;
  },
) {
  let effectiveOptions = options;
  if (
    CONTENT_HYDRATED_CARD_KINDS.has(options.kind) &&
    options.status !== "generating" &&
    !options.content?.trim() &&
    options.filePath &&
    !BINARY_NON_HYDRATABLE_EXT_RE.test(options.filePath)
  ) {
    try {
      const absPath = await canvasStore.resolveSafeFilePath(key, options.filePath);
      const bytes = await readFile(absPath);
      if (bytes.length > 0 && bytes.length <= MAX_HYDRATED_CARD_BYTES && !bytes.includes(0)) {
        const hydrated = bytes.toString("utf8");
        if (hydrated.trim()) {
          effectiveOptions = {
            ...effectiveOptions,
            content: hydrated,
          };
        }
      }
    } catch {
      // Best-effort disk hydration; keep card creation non-blocking if file does not exist yet.
    }
  }
  if (
    options.kind === "image" &&
    options.filePath &&
    (options.naturalWidth === undefined || options.naturalHeight === undefined)
  ) {
    try {
      const absPath = await canvasStore.resolveSafeFilePath(key, options.filePath);
      const bytes = await readFile(absPath);
      const dims = imageSizeOfBytes(bytes);
      if (dims) {
        effectiveOptions = {
          ...effectiveOptions,
          naturalWidth: options.naturalWidth ?? dims.width,
          naturalHeight: options.naturalHeight ?? dims.height,
        };
      }
    } catch {
      // Best-effort header inspection; fall back to default card size if unreadable.
    }
  }
  const resolvedProjectId = await resolveTargetProjectId(
    canvasStore,
    key,
    effectiveOptions.projectId,
  );
  return withCanvasProjectLock(key, resolvedProjectId, async () => {
    const snapshot = await canvasStore.getCanvasState(key, resolvedProjectId);
    const state = (snapshot.state ?? {}) as LoomCanvasRecord;
    const explicitId =
      effectiveOptions.cardId?.trim() || findExistingCardIdByPath(state, effectiveOptions.filePath);
    const existedBefore = Boolean(explicitId && hasCanvasCard(state, explicitId));
    const optionsWithResolvedId =
      explicitId && explicitId !== effectiveOptions.cardId
        ? { ...effectiveOptions, cardId: explicitId }
        : effectiveOptions;
    const finalOptions =
      !existedBefore && optionsWithResolvedId.phase === "updated"
        ? {
            ...optionsWithResolvedId,
            phase: (optionsWithResolvedId.status === "failed"
              ? "failed"
              : "creating") as LoomCanvasTouchPhase,
          }
        : optionsWithResolvedId;
    const op = buildUpsertCanvasOp(state, finalOptions);
    const nextState = applyQueuedOp(state, op);
    if (!nextState) {
      throw new Error(`Unable to apply canvas card operation "${String(op.type)}".`);
    }

    const changes = diffCanvasChanges(state, nextState);
    const patched = await canvasStore.patchCanvasState({
      agentId: key,
      projectId: resolvedProjectId,
      changes,
      imagePreconditions:
        finalOptions.kind === "image" && explicitId && finalOptions.expectedImageTaskId
          ? [
              {
                id: explicitId,
                taskIds: [finalOptions.expectedImageTaskId],
                ...finalOptions.expectedImageBase,
              },
            ]
          : [],
      base: state,
      expectedRevision: snapshot.revision,
    });

    const mergedState = (patched.state ?? nextState) as LoomCanvasRecord;
    const lastAiEdit = (mergedState.loomLastAiEdit ?? nextState.loomLastAiEdit) as
      | LoomCanvasRecord
      | undefined;
    const touchedId =
      Array.isArray(lastAiEdit?.nodeIds) && typeof lastAiEdit.nodeIds[0] === "string"
        ? lastAiEdit.nodeIds[0]
        : (explicitId ?? "");

    const patchedBasicNodes = Array.isArray(mergedState.workbenchBasicNodes)
      ? (mergedState.workbenchBasicNodes as LoomCanvasRecord[])
      : [];
    const patchedImages = Array.isArray(mergedState.workbenchImages)
      ? (mergedState.workbenchImages as LoomCanvasRecord[])
      : [];
    const prevEdges = Array.isArray(state.workbenchEdges)
      ? (state.workbenchEdges as LoomCanvasRecord[])
      : [];
    const patchedEdges = Array.isArray(mergedState.workbenchEdges)
      ? (mergedState.workbenchEdges as LoomCanvasRecord[])
      : [];
    const prevEdgeIds = new Set(
      prevEdges
        .map((item) =>
          item && typeof item === "object" && typeof item.id === "string" ? item.id : "",
        )
        .filter(Boolean),
    );
    const addedEdges = patchedEdges.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        item.id.length > 0 &&
        !prevEdgeIds.has(item.id),
    );
    const touchedBasic = touchedId
      ? patchedBasicNodes.find((item) => item && typeof item === "object" && item.id === touchedId)
      : undefined;
    const touchedImage = touchedId
      ? patchedImages.find((item) => item && typeof item === "object" && item.id === touchedId)
      : undefined;
    const delta: LoomCanvasDeltaPayload | undefined =
      touchedBasic || touchedImage || addedEdges.length > 0
        ? {
            ...(touchedBasic ? { basicNodes: [touchedBasic] } : {}),
            ...(touchedImage ? { images: [touchedImage] } : {}),
            ...(addedEdges.length > 0 ? { edges: addedEdges } : {}),
            ...(lastAiEdit ? { loomLastAiEdit: lastAiEdit } : {}),
          }
        : undefined;

    return {
      nodeId: touchedId,
      revision: patched.revision,
      projectId: resolvedProjectId,
      existedBefore,
      ...(delta ? { delta } : {}),
    };
  });
}

function asPreviewPayload(
  args: Record<string, unknown>,
  locale?: string | null,
): StreamableLoomCardPreview | null {
  const kind = typeof args.kind === "string" ? args.kind : "";
  const title = typeof args.title === "string" ? args.title.trim() : "";
  if (!kind || !title) return null;
  return {
    kind: kind as StreamableLoomCardPreview["kind"],
    title,
    ...(typeof args.cardId === "string" && args.cardId ? { cardId: args.cardId } : {}),
    ...(typeof args.projectId === "string" && args.projectId ? { projectId: args.projectId } : {}),
    ...(typeof args.filePath === "string" && args.filePath ? { filePath: args.filePath } : {}),
    ...(typeof args.aspectRatio === "string" && args.aspectRatio
      ? { aspectRatio: args.aspectRatio }
      : {}),
    ...(typeof args.prompt === "string" && args.prompt ? { prompt: args.prompt } : {}),
    statusText:
      typeof args.statusText === "string" && args.statusText
        ? args.statusText
        : defaultGeneratingStatusText(kind, locale),
  };
}

/**
 * Spawn a live `generating` placeholder card on the Loom canvas as soon as streaming tool-call
 * metadata closes, so users see the card appear immediately while content or media generates.
 */
export async function precreateLoomCanvasCardForStream(
  ctx: RunContext,
  event: { executionId: string; name: string; args: Record<string, unknown> },
): Promise<void> {
  if (!ctx.state) return;
  if (ctx.state.claimedPrecreateExecutionIds?.has(event.executionId)) return;
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) return;
  const locale = await resolveRunLocale(ctx);
  // Re-check after awaiting locale: the actual tool handler may already have started and claimed
  // this executionId while `tool_preview` was queued behind earlier stream events.
  if (ctx.state.claimedPrecreateExecutionIds?.has(event.executionId)) return;
  const preview = asPreviewPayload(event.args, locale);
  if (!preview) return;

  if (!ctx.state.precreatedCanvasCards) {
    ctx.state.precreatedCanvasCards = new Map();
  }
  if (!ctx.state.pendingPrecreatePromises) {
    ctx.state.pendingPrecreatePromises = new Map();
  }
  const cards = ctx.state.precreatedCanvasCards;
  const pendingMap = ctx.state.pendingPrecreatePromises;
  if (cards.has(event.executionId) || pendingMap.has(event.executionId)) return;

  const promise = (async (): Promise<PrecreatedCanvasCard | undefined> => {
    try {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
      const res = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: preview.projectId,
        cardId: preview.cardId,
        title: preview.title,
        kind: preview.kind,
        filePath: preview.filePath,
        status: "generating",
        statusText: preview.statusText,
        aspectRatio: preview.aspectRatio,
        prompt: preview.prompt,
        phase: "creating",
      });
      const entry: PrecreatedCanvasCard = {
        cardId: res.nodeId,
        projectId: res.projectId,
        kind: preview.kind,
        title: preview.title,
        ...(preview.filePath ? { filePath: preview.filePath } : {}),
        existedBefore: res.existedBefore,
      };
      cards.set(event.executionId, entry);
      await notifyLoomCanvasUpdated(ctx, {
        projectId: res.projectId,
        revision: res.revision,
        nodeIds: [res.nodeId],
        phase: "creating",
        kind: preview.kind,
        title: preview.title,
        ...(res.delta ? { delta: res.delta } : {}),
      });
      return entry;
    } catch {
      return undefined;
    } finally {
      pendingMap.delete(event.executionId);
    }
  })();

  pendingMap.set(event.executionId, promise);
  await promise;
}

/**
 * Push an ephemeral in-memory streaming update (live status text, partial markdown, or partial
 * table rows) straight to a pre-created canvas card via SSE without writing canvas-state.json.
 */
export async function streamLoomCanvasCardProgress(
  ctx: RunContext,
  event: { executionId: string; name: string; args: Record<string, unknown> },
): Promise<void> {
  if (!ctx.state) return;
  const chatDiagramMarkdown =
    typeof event.args.chatDiagramMarkdown === "string" && event.args.chatDiagramMarkdown.trim()
      ? event.args.chatDiagramMarkdown
      : undefined;
  const suppressesTransientProgress =
    ctx.run.trigger === "routine" ||
    ctx.run.trigger === "webhook" ||
    isBackgroundRunTrigger(ctx.run.trigger) ||
    (ctx.allowSilentEmptyRun && ctx.run.trigger === "follow_up");
  if (
    chatDiagramMarkdown &&
    isStreamingDiagramBackendEnabled() &&
    !ctx.scripted &&
    !suppressesTransientProgress
  ) {
    const prior = ctx.state.reply.assembled.trimEnd();
    const combinedText = prior ? `${prior}\n\n${chatDiagramMarkdown}` : chatDiagramMarkdown;
    const safeCombined = redactSecrets(combinedText, ctx.secrets);
    try {
      await ctx.deps.events.append({
        spaceId: ctx.run.spaceId,
        threadId: ctx.thread.id,
        botId: ctx.bot.id,
        type: "thread.progress",
        runId: ctx.runId,
        payload: {
          text: safeCombined,
        },
      });
    } catch {
      // Ephemeral preview write: ignore transient or superseded run-history write errors.
    }
  }
  const entry = ctx.state.precreatedCanvasCards?.get(event.executionId);
  if (!entry) return;
  const statusText =
    typeof event.args.statusText === "string" && event.args.statusText.trim()
      ? event.args.statusText.trim()
      : undefined;
  const partialText =
    typeof event.args.partialText === "string" ? event.args.partialText : undefined;
  const partialTableData =
    event.args.partialTableData &&
    typeof event.args.partialTableData === "object" &&
    Array.isArray((event.args.partialTableData as { columns?: unknown }).columns) &&
    Array.isArray((event.args.partialTableData as { rows?: unknown }).rows)
      ? (event.args.partialTableData as {
          columns: readonly string[];
          rows: readonly (readonly string[])[];
        })
      : undefined;
  if (!statusText && partialText === undefined && !partialTableData) return;

  await notifyLoomCanvasUpdated(ctx, {
    projectId: entry.projectId,
    revision: 0,
    nodeIds: [entry.cardId],
    phase: "streaming",
    kind: entry.kind,
    title: entry.title,
    streamPatch: {
      cardId: entry.cardId,
      ...(statusText ? { statusText } : {}),
      ...(partialText !== undefined ? { text: partialText } : {}),
      ...(partialTableData ? { tableData: partialTableData } : {}),
    },
  });
}

/**
 * Claim (and wait if still in flight) any pre-created placeholder card for a tool executionId.
 */
export async function claimPrecreatedCanvasCard(
  ctx: RunContext,
  executionId: string,
): Promise<PrecreatedCanvasCard | undefined> {
  if (!ctx.state) return undefined;
  if (!ctx.state.claimedPrecreateExecutionIds) {
    ctx.state.claimedPrecreateExecutionIds = new Set();
  }
  // Record claim BEFORE awaiting so any late `tool_preview` arriving from the async stream queue
  // cannot spawn a duplicate orphan placeholder card after the tool handler has already started.
  ctx.state.claimedPrecreateExecutionIds.add(executionId);
  const pending = ctx.state.pendingPrecreatePromises?.get(executionId);
  if (pending) {
    await pending.catch(() => undefined);
  }
  const entry = ctx.state.precreatedCanvasCards?.get(executionId);
  if (entry) {
    ctx.state.precreatedCanvasCards?.delete(executionId);
  }
  return entry;
}

/**
 * Remove a speculative streaming placeholder card when tool execution resolves to a different
 * existing card (e.g. `card_id` or `source_path`/`path` arrived after `title`/`prompt` during
 * JSON streaming), so no orphan loading card stays stuck on the canvas.
 */
export async function discardSupersededPrecreatedCard(
  ctx: RunContext,
  canvasStore: LoomCanvasStore,
  scopedKey: string,
  pre: PrecreatedCanvasCard | undefined,
  resolvedCardId: string | undefined,
): Promise<void> {
  if (!pre?.cardId) return;
  if (resolvedCardId && pre.cardId === resolvedCardId) return;
  if (pre.existedBefore) {
    // Stream pre-creation temporarily marked the existing source card as "generating" before
    // execution branched a new derived card — restore the source card cleanly to "done".
    const restored = await applyCanvasOpOnProject(canvasStore, scopedKey, pre.projectId, {
      type: "update-card",
      id: pre.cardId,
      status: "done",
      phase: "updated",
    }).catch(() => null);
    if (restored) {
      await notifyLoomCanvasUpdated(ctx, {
        projectId: restored.projectId,
        revision: restored.revision,
        nodeIds: [pre.cardId],
        phase: "updated",
        ...(restored.delta ? { delta: restored.delta } : {}),
      }).catch(() => undefined);
    }
    return;
  }
  const removed = await applyCanvasOpOnProject(canvasStore, scopedKey, pre.projectId, {
    type: "delete",
    id: pre.cardId,
  }).catch(() => null);
  if (removed) {
    await notifyLoomCanvasUpdated(ctx, {
      projectId: removed.projectId,
      revision: removed.revision,
      nodeIds: [],
      phase: "updated",
      delta: { removedNodeIds: [pre.cardId] },
    }).catch(() => undefined);
  }
}

/**
 * Remove unclaimed newly pre-created placeholder cards (or restore pre-existing ones) when a
 * streaming tool call never executed, instead of stamping them with a false "interrupted" error.
 */
export async function cleanupUnresolvedPrecreatedCanvasCards(
  ctx: RunContext,
  _reason?: string,
): Promise<void> {
  if (!ctx.state) return;
  const pendingValues = ctx.state.pendingPrecreatePromises
    ? [...ctx.state.pendingPrecreatePromises.values()]
    : [];
  if (pendingValues.length > 0) {
    await Promise.allSettled(pendingValues);
  }
  const cards = ctx.state.precreatedCanvasCards;
  if (!cards || cards.size === 0) return;

  const entries = [...cards.values()];
  cards.clear();
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) return;
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);

  for (const entry of entries) {
    try {
      if (entry.existedBefore) {
        const restored = await applyCanvasOpOnProject(canvasStore, scoped.key, entry.projectId, {
          type: "update-card",
          id: entry.cardId,
          status: "done",
          phase: "updated",
        });
        await notifyLoomCanvasUpdated(ctx, {
          projectId: restored.projectId,
          revision: restored.revision,
          nodeIds: [entry.cardId],
          phase: "updated",
          kind: entry.kind,
          title: entry.title,
          allowCancelledRun: true,
        });
        continue;
      }
      const removed = await applyCanvasOpOnProject(canvasStore, scoped.key, entry.projectId, {
        type: "delete",
        id: entry.cardId,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: removed.projectId,
        revision: removed.revision,
        nodeIds: [],
        phase: "updated",
        allowCancelledRun: true,
        delta: { removedNodeIds: [entry.cardId] },
      });
    } catch {
      // Best-effort cleanup on abort/disconnect/retry.
    }
  }
}
