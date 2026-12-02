import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import path, { dirname, join } from "node:path";
import type {
  LoomCanvasJsonValue,
  LoomCanvasRecord,
  LoomMediaCliStatus,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaGenerateInput,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaTaskRecord,
  LoomMediaTasksQueryInput,
  LoomMediaTasksResult,
  LoomMediaTestInput,
  LoomMediaTestResult,
} from "@loom/contracts/ipc";
import { type LoomCanvasStore, sanitizeWorkspaceRelativePath } from "../canvas-store.js";
import { isDynamicRecord, isMissingFileError, writeFileAtomically } from "../fs-utils.js";
import type { LoomEngineHost } from "../host.js";
import { imageSizeOfBytes } from "../image-size.js";
import {
  type ApiImageRenderRequest,
  type ApiImageRenderResult,
  type ApiVideoRenderRequest,
  type ReferenceImageInput,
  renderApiImage,
  renderApiVideo,
  testApiProviderConnection,
} from "./api-providers.js";
import type {
  LoomMediaCliAdapter,
  LoomMediaCliRenderInput,
  LoomMediaCliRenderResult,
  LoomMediaCliVideoRenderInput,
} from "./cli-adapter.js";
import { LoomMediaConfigStore, type LoomMediaSecretCipher, type ResolvedProviderCredentials } from "./config-store.js";
import { loomMediaRuntimeDefaults } from "./runtime.js";
import {
  canonicalizeLoomMediaModelId,
  cutoutCapabilityError,
  findLoomImageModel,
  findLoomMediaProvider,
  findLoomVideoModel,
  getLoomMediaModelsCatalog,
  LOOM_VIDEO_MODELS,
} from "./models.js";

const MAX_PERSISTED_TASKS = 200;
const BRIDGE_GENERATE_TIMEOUT_MS = 300_000;
const BRIDGE_VIDEO_TIMEOUT_MS = 12 * 60 * 1000;
const IMAGE_RECONCILE_STALE_MS = 330_000;
const VIDEO_RECONCILE_STALE_MS = BRIDGE_VIDEO_TIMEOUT_MS + 30_000;

const unavailableCliAdapter: LoomMediaCliAdapter = {
  probe: async () => ({
    codex: { available: false, message: "CLI adapter is not configured." },
    grok: { available: false, message: "CLI adapter is not configured." },
  }),
  renderCodexImage: async () => {
    throw new Error("Loom media CLI adapter is not configured (codex image).");
  },
  renderGrokImage: async () => {
    throw new Error("Loom media CLI adapter is not configured (grok image).");
  },
  renderGrokVideo: async () => {
    throw new Error("Loom media CLI adapter is not configured (grok video).");
  },
};

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const MEDIA_TOOL_SCRIPT = `#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");
const BRIDGE_PATH = join(WORKSPACE_ROOT, ".loom", "media-bridge.json");

function parseArgs(argv) {
  const [command = "models", ...rest] = argv;
  const flags = {};
  const multiImages = [];
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token && token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (key === "image") multiImages.push(next);
        else flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    }
  }
  if (multiImages.length > 0) flags.images = multiImages;
  return { command, flags };
}

async function readBridge() {
  let raw;
  try {
    raw = await readFile(BRIDGE_PATH, "utf8");
  } catch {
    throw new Error("Loom desktop image bridge is not running. Launch Loom desktop first.");
  }
  const info = JSON.parse(raw);
  if (!info || typeof info.port !== "number" || typeof info.token !== "string" || typeof info.agentId !== "string") {
    throw new Error("Invalid .loom/media-bridge.json");
  }
  return info;
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const bridge = await readBridge();
  const baseUrl = \`http://127.0.0.1:\${bridge.port}\`;
  const headers = {
    authorization: \`Bearer \${bridge.token}\`,
    "content-type": "application/json",
  };

  if (command === "models") {
    const resp = await fetch(\`\${baseUrl}/models\`, { headers });
    const data = await resp.json();
    if (!resp.ok || data.ok === false) throw new Error(data.error || \`HTTP \${resp.status}\`);
    process.stdout.write(\`\${JSON.stringify(data, null, 2)}\\n\`);
    return;
  }

  if (command === "generate") {
    if (!flags.prompt && !flags.operation) {
      throw new Error("--prompt is required");
    }
    const payload = {
      agentId: bridge.agentId,
      ...(flags.project ? { projectId: flags.project } : {}),
      ...(flags.surface ? { surface: flags.surface } : {}),
      ...(flags.mode ? { videoMode: flags.mode } : {}),
      ...(flags.model ? { model: flags.model } : {}),
      ...(flags.prompt ? { prompt: flags.prompt } : {}),
      ...(flags.aspect ? { aspect: flags.aspect } : {}),
      ...(flags.resolution ? { resolution: flags.resolution } : {}),
      ...(flags.length ? { length: Number(flags.length) } : {}),
      ...(flags["image-url"] ? { imageUrl: flags["image-url"] } : {}),
      ...(flags.operation === "cutout" ? { operation: "cutout" } : {}),
      ...(Array.isArray(flags.images) ? { images: flags.images } : {}),
      ...(flags.output ? { output: flags.output } : {}),
      ...(flags.title ? { title: flags.title } : {}),
      placeOnCanvas: flags["no-canvas"] !== "true",
    };
    const resp = await fetch(\`\${baseUrl}/generate\`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok || data.ok === false) throw new Error(data.error || \`HTTP \${resp.status}\`);
    process.stdout.write(\`\${JSON.stringify(data, null, 2)}\\n\`);
    return;
  }

  throw new Error(\`Unknown media-tool command: \${command}\`);
}

main().catch((error) => {
  process.stderr.write(\`\${error instanceof Error ? error.message : String(error)}\\n\`);
  process.exitCode = 1;
});
`;

export interface LoomMediaServiceDependencies {
  /** Host callback that marks API keys as secrets. Falls back to the runtime default. */
  readonly host?: Pick<LoomEngineHost, "registerSecretValue">;
  /** OpenBot (or another host) supplies Codex and Grok CLI calls through this plug. */
  readonly cliAdapter?: LoomMediaCliAdapter;
  readonly probeCli?: (force?: boolean) => Promise<{ codex: LoomMediaCliStatus; grok: LoomMediaCliStatus }>;
  readonly renderCodexCli?: (input: LoomMediaCliRenderInput) => Promise<LoomMediaCliRenderResult>;
  readonly renderGrokCli?: (input: LoomMediaCliRenderInput) => Promise<LoomMediaCliRenderResult>;
  readonly renderGrokCliVideo?: (input: LoomMediaCliVideoRenderInput) => Promise<LoomMediaCliRenderResult>;
  readonly renderApi?: (req: ApiImageRenderRequest) => Promise<ApiImageRenderResult>;
  readonly renderApiVideo?: (req: ApiVideoRenderRequest) => Promise<ApiImageRenderResult>;
  readonly testApi?: (
    provider: LoomMediaProviderId,
    credentials: ResolvedProviderCredentials,
  ) => Promise<LoomMediaTestResult>;
}

interface PersistedTasksFile {
  version: 1;
  tasks: LoomMediaTaskRecord[];
}

function slugPrompt(prompt: string | undefined, fallback = "image"): string {
  const clean = (prompt ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return clean || fallback;
}

function buildLoomFileUrl(agentId: string, relativePath: string): string {
  const encodedPath = relativePath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `loom-file://agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

const CANVAS_IMAGE_HISTORY_KEYS = ["path", "src", "name", "naturalWidth", "naturalHeight", "sourceAsset"] as const;

function isLoomCanvasRecord(value: LoomCanvasJsonValue): value is LoomCanvasRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asLoomList(value: LoomCanvasJsonValue | undefined): LoomCanvasRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isLoomCanvasRecord);
}

function buildUpdatedCanvasTarget(
  target: LoomCanvasRecord,
  nextPatch: LoomCanvasRecord,
  removedKeys: readonly string[],
): LoomCanvasRecord {
  const before: Record<string, LoomCanvasJsonValue> = target.path
    ? { ...target }
    : { ...target, src: "", naturalWidth: 0, naturalHeight: 0 };
  const merged: Record<string, LoomCanvasJsonValue> = { ...target, ...nextPatch };
  for (const key of removedKeys) {
    delete merged[key];
  }
  const existingHistory = Array.isArray(target.resultHistory)
    ? target.resultHistory.filter(isLoomCanvasRecord).map((entry) => ({ ...entry }))
    : [];
  for (const source of [before, merged]) {
    const snapshot: Record<string, LoomCanvasJsonValue> = {};
    for (const key of CANVAS_IMAGE_HISTORY_KEYS) {
      const val = source[key];
      if (val !== undefined && val !== "" && val !== null) {
        snapshot[key] = val;
      }
    }
    if (Object.keys(snapshot).length === 0) continue;
    const serialized = JSON.stringify(snapshot);
    if (!existingHistory.some((item) => JSON.stringify(item) === serialized)) {
      existingHistory.push(snapshot);
    }
  }
  merged.resultHistory = existingHistory;
  return merged;
}

function parseMediaProviderIdOrUndefined(raw: unknown): LoomMediaProviderId | undefined {
  switch (raw) {
    case "codex":
    case "grok-cli":
    case "openai":
    case "volcengine":
    case "nanobanana":
    case "openrouter":
    case "grok":
    case "minimax":
    case "custom-image":
    case "midjourney":
      return raw;
    default:
      return undefined;
  }
}

function parseTaskStatus(raw: unknown): LoomMediaTaskRecord["status"] | undefined {
  switch (raw) {
    case "queued":
    case "running":
    case "done":
    case "failed":
    case "interrupted":
      return raw;
    default:
      return undefined;
  }
}

function parsePersistedTaskRecord(value: unknown): LoomMediaTaskRecord | null {
  if (!isDynamicRecord(value)) return null;
  if (typeof value.taskId !== "string" || typeof value.agentId !== "string" || typeof value.model !== "string") {
    return null;
  }
  const provider = parseMediaProviderIdOrUndefined(value.provider);
  const status = parseTaskStatus(value.status);
  if (!provider || !status) return null;
  if (typeof value.createdAt !== "string" || typeof value.updatedAt !== "string") return null;
  const surface = value.surface === "video" || value.surface === "image" ? value.surface : undefined;
  const progress = Array.isArray(value.progress)
    ? value.progress.filter((item): item is string => typeof item === "string")
    : undefined;
  return {
    taskId: value.taskId,
    agentId: value.agentId,
    ...(typeof value.projectId === "string" ? { projectId: value.projectId } : {}),
    ...(typeof value.clientRequestId === "string" ? { clientRequestId: value.clientRequestId } : {}),
    ...(surface ? { surface } : {}),
    status,
    model: value.model,
    provider,
    ...(typeof value.aspect === "string" ? { aspect: value.aspect } : {}),
    ...(typeof value.resolution === "string" ? { resolution: value.resolution } : {}),
    ...(typeof value.length === "number" ? { length: value.length } : {}),
    ...(value.operation === "generate" || value.operation === "cutout" ? { operation: value.operation } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(progress ? { progress } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
  };
}

function readBearerToken(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return "";
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? "";
}

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class LoomMediaService {
  readonly #canvas: LoomCanvasStore;
  readonly #configStore: LoomMediaConfigStore;
  readonly #tasksPath: string;
  #tasksLockQueue: Promise<void> = Promise.resolve();
  readonly #deps: Required<Omit<LoomMediaServiceDependencies, "host" | "cliAdapter">>;
  readonly #bridgeToken = randomBytes(32).toString("hex");

  #withTasksLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tasksLockQueue.then(fn, fn);
    this.#tasksLockQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #tasks = new Map<string, LoomMediaTaskRecord>();
  #tasksLoaded = false;
  #inflightJobs = new Map<string, Promise<LoomMediaTaskRecord>>();
  #bridgeServer: http.Server | null = null;
  #bridgePort: number | null = null;

  constructor(
    userDataDir: string,
    cipher: LoomMediaSecretCipher,
    canvas: LoomCanvasStore,
    deps: LoomMediaServiceDependencies = {},
  ) {
    this.#canvas = canvas;
    const runtime = loomMediaRuntimeDefaults();
    const host = deps.host ?? runtime.host;
    this.#configStore = new LoomMediaConfigStore(join(userDataDir, "loom-media-config.json"), cipher, host);
    this.#tasksPath = join(userDataDir, "loom-media-tasks.json");
    const cli = deps.cliAdapter ?? runtime.cliAdapter ?? unavailableCliAdapter;
    this.#deps = {
      probeCli: deps.probeCli ?? ((force) => cli.probe(force)),
      renderCodexCli: deps.renderCodexCli ?? ((input) => cli.renderCodexImage(input)),
      renderGrokCli: deps.renderGrokCli ?? ((input) => cli.renderGrokImage(input)),
      renderGrokCliVideo: deps.renderGrokCliVideo ?? ((input) => cli.renderGrokVideo(input)),
      renderApi: deps.renderApi ?? renderApiImage,
      renderApiVideo: deps.renderApiVideo ?? renderApiVideo,
      testApi: deps.testApi ?? testApiProviderConnection,
    };
  }

  async init(): Promise<void> {
    await Promise.all([this.#configStore.load(), this.#loadTasks()]);
  }

  getModels(): LoomMediaModelsResult {
    return getLoomMediaModelsCatalog();
  }

  async getConfig(forceCliRefresh = false): Promise<LoomMediaConfigSnapshot> {
    await this.#configStore.ensureLoaded();
    const cliStatus = await this.#deps.probeCli(forceCliRefresh);
    return this.#configStore.getSnapshot(cliStatus);
  }

  async saveConfig(input: LoomMediaConfigSaveInput): Promise<LoomMediaConfigSnapshot> {
    const cliStatus = await this.#deps.probeCli(false);
    return this.#configStore.save(input, cliStatus);
  }

  async testProvider(input: LoomMediaTestInput): Promise<LoomMediaTestResult> {
    await this.#configStore.ensureLoaded();
    if (input.provider === "codex" || input.provider === "grok-cli") {
      const cliStatus = await this.#deps.probeCli(true);
      const status = input.provider === "codex" ? cliStatus.codex : cliStatus.grok;
      if (status.available) {
        return {
          ok: true,
          message: `${input.provider === "codex" ? "Codex" : "Grok"} CLI 已就绪 (${status.version ?? "installed"})`,
        };
      }
      return {
        ok: false,
        message: status.message || `未检测到可用的 ${input.provider === "codex" ? "Codex" : "Grok"} CLI`,
      };
    }

    const saved = this.#configStore.resolveCredentials(input.provider);
    const merged: ResolvedProviderCredentials = {
      provider: input.provider,
      apiKey: input.apiKey?.trim() || saved.apiKey,
      baseUrl: input.baseUrl?.trim() || saved.baseUrl,
      model: input.model?.trim() || saved.model,
      source: input.apiKey?.trim() ? "vault" : saved.source,
    };
    return this.#deps.testApi(input.provider, merged);
  }

  async listTasks(query: LoomMediaTasksQueryInput): Promise<LoomMediaTasksResult> {
    await this.#loadTasks();
    const filterIds = query.taskIds?.length ? new Set(query.taskIds) : null;
    const includeDone = query.includeDone !== false;
    const tasks = [...this.#tasks.values()].filter((task) => {
      if (task.agentId !== query.agentId) return false;
      if (filterIds && !filterIds.has(task.taskId)) return false;
      if (!includeDone && (task.status === "done" || task.status === "failed" || task.status === "interrupted")) {
        return false;
      }
      return true;
    });
    return { tasks };
  }

  async generate(input: LoomMediaGenerateInput): Promise<LoomMediaTaskRecord> {
    await this.#configStore.ensureLoaded();
    await this.#loadTasks();

    const taskId = input.clientRequestId ? `canvas-${input.clientRequestId}` : randomUUID();
    const existing = this.#tasks.get(taskId);
    if (existing) {
      return existing;
    }

    const canonicalRequested = canonicalizeLoomMediaModelId(input.model);
    const surface: "image" | "video" =
      input.surface === "video" ||
      input.canvasDelivery?.kind === "video" ||
      (canonicalRequested ? Boolean(findLoomVideoModel(canonicalRequested)) : false)
        ? "video"
        : "image";

    const modelSpec = await this.#resolveModelForRequest(input.model, surface);
    if (surface === "image" && input.operation === "cutout") {
      const denial = cutoutCapabilityError(modelSpec);
      if (denial) {
        throw new Error(denial);
      }
    }

    await this.#assertProviderReady(modelSpec);

    const requestedOutput = input.output
      ? sanitizeWorkspaceRelativePath(input.output)
      : surface === "video"
        ? `outputs/videos/${Date.now()}-${slugPrompt(input.prompt, "video")}.mp4`
        : `outputs/images/${Date.now()}-${slugPrompt(input.prompt, "image")}.png`;
    if (!requestedOutput) {
      throw new Error("无效的输出文件路径，必须位于当前助手工作区内。");
    }
    // Validate workspace containment upfront.
    await this.#canvas.resolveSafeFilePath(input.agentId, requestedOutput);

    const now = new Date().toISOString();
    const initialProgress = surface === "video" ? ["已提交视频生成任务"] : [];
    const record: LoomMediaTaskRecord = {
      taskId,
      agentId: input.agentId,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      surface,
      status: "running",
      model: modelSpec.id,
      provider: modelSpec.provider,
      ...(input.prompt ? { prompt: input.prompt } : {}),
      ...(input.aspect ? { aspect: input.aspect } : {}),
      ...(input.resolution ? { resolution: input.resolution } : {}),
      ...(typeof input.length === "number" && input.length > 0 ? { length: input.length } : {}),
      ...(input.operation ? { operation: input.operation } : {}),
      createdAt: now,
      updatedAt: now,
      ...(surface === "video" ? { progress: initialProgress } : {}),
      ...(input.canvasDelivery
        ? {
            canvasDeliveryOwned: true,
            canvasDelivery: { nodeId: input.canvasDelivery.nodeId, status: "pending" as const },
          }
        : {}),
    };

    await this.#putTask(record);

    if (surface === "video" && input.canvasDelivery?.kind === "video") {
      await this.#markCanvasVideoNodeRunning(input.agentId, input.projectId, taskId, input.canvasDelivery.nodeId, {
        model: modelSpec.id,
        aspect: input.aspect ?? "16:9",
        length: input.length ?? 5,
        resolution: input.resolution ?? "720p",
        progress: initialProgress,
      });
    }

    const jobPromise = this.#executeGenerationJob(record, modelSpec, requestedOutput, input, surface).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      return this.#finishTaskFailed(record.taskId, input, message);
    });
    this.#inflightJobs.set(taskId, jobPromise);
    void jobPromise.finally(() => {
      this.#inflightJobs.delete(taskId);
    });

    return record;
  }

  getTaskSnapshot(taskId: string): LoomMediaTaskRecord | undefined {
    return this.#tasks.get(taskId);
  }

  /**
   * Heal stale or already-settled `generating` canvas cards (from completed background tasks,
   * interrupted worker restarts, or legacy stream-precreated zombie placeholders) so the UI and
   * AI prompt context reflect ground truth.
   */
  async reconcileCanvasGeneratingCards(
    agentId: string,
    projectId?: string,
    options?: {
      activeCardIds?: ReadonlySet<string>;
      isStartupRecovery?: boolean;
      staleAfterMs?: number;
    },
  ): Promise<boolean> {
    await this.#loadTasks();
    const current = await this.#canvas.getCanvasState(agentId, projectId).catch(() => null);
    if (!current) return false;
    const state = current.state ?? {};
    const images = asLoomList(state.workbenchImages);
    const basicNodes = asLoomList(state.workbenchBasicNodes);
    const activeCardIds = options?.activeCardIds;
    const imageStaleAfterMs = options?.staleAfterMs ?? IMAGE_RECONCILE_STALE_MS;
    const videoStaleAfterMs = options?.staleAfterMs ?? VIDEO_RECONCILE_STALE_MS;
    const now = Date.now();

    let imagesChanged = false;
    const nextImages = images.map((img) => {
      const id = typeof img.id === "string" ? img.id : "";
      if (img.status !== "generating" || (id && activeCardIds?.has(id))) {
        return img;
      }

      const taskId = typeof img.taskId === "string" ? img.taskId : "";
      if (taskId && this.#inflightJobs.has(taskId)) {
        return img;
      }

      const task = taskId ? this.#tasks.get(taskId) : undefined;
      if (task) {
        if (task.status === "queued" || task.status === "running") {
          if (this.#inflightJobs.has(task.taskId)) return img;
        }
        if (task.status === "done" && task.file?.name) {
          imagesChanged = true;
          const nextImg: LoomCanvasRecord = {
            ...img,
            path: task.file.name,
            src: buildLoomFileUrl(agentId, task.file.name),
            status: "ready",
          };
          delete nextImg.error;
          delete nextImg.generatingStartedAt;
          return nextImg;
        }
        if (task.status === "failed" || task.status === "interrupted") {
          imagesChanged = true;
          const nextImg: LoomCanvasRecord = {
            ...img,
            status: "failed",
            error: task.error || "上次生图任务已中断，请重新生成",
          };
          delete nextImg.generatingStartedAt;
          return nextImg;
        }
      }

      const startedAt = typeof img.generatingStartedAt === "number" ? img.generatingStartedAt : 0;
      if (options?.isStartupRecovery || !startedAt || now - startedAt >= imageStaleAfterMs) {
        imagesChanged = true;
        const nextImg: LoomCanvasRecord = {
          ...img,
          status: "failed",
          error: "上次生图任务已中断，请重新生成",
        };
        delete nextImg.generatingStartedAt;
        return nextImg;
      }

      return img;
    });

    let basicChanged = false;
    const nextBasicNodes = basicNodes.map((node) => {
      if (node.kind !== "video") return node;
      const id = typeof node.id === "string" ? node.id : "";
      if (id && activeCardIds?.has(id)) return node;

      const prevVideoTask = isDynamicRecord(node.videoTask) ? (node.videoTask as LoomCanvasRecord) : null;
      const isGenerating = node.status === "generating" || prevVideoTask?.status === "running";
      if (!isGenerating) return node;

      const vidTaskId = typeof prevVideoTask?.id === "string" ? prevVideoTask.id : "";
      if (vidTaskId && this.#inflightJobs.has(vidTaskId)) {
        return node;
      }

      const task = vidTaskId ? this.#tasks.get(vidTaskId) : undefined;
      if (task) {
        if ((task.status === "queued" || task.status === "running") && this.#inflightJobs.has(task.taskId)) {
          return node;
        }
        if (task.status === "done" && task.file?.name) {
          basicChanged = true;
          const filePath = task.file.name;
          const prevResults = Array.isArray(node.videoResults)
            ? node.videoResults.filter((r): r is LoomCanvasRecord => isDynamicRecord(r))
            : [];
          const hasResult = prevResults.some((r) => r.path === filePath);
          const nextResults = hasResult
            ? prevResults
            : [
                {
                  id: `vid-${randomUUID().slice(0, 8)}`,
                  path: filePath,
                  createdAt: Date.now(),
                  aspect: typeof node.videoAspect === "string" ? node.videoAspect : "16:9",
                  model: task.model,
                },
                ...prevResults,
              ];
          return {
            ...node,
            status: "done",
            projectFilePath: filePath,
            videoResults: nextResults,
            ...(prevVideoTask
              ? {
                  videoTask: {
                    ...prevVideoTask,
                    status: "done",
                  },
                }
              : {}),
          };
        }
        if (task.status === "failed" || task.status === "interrupted") {
          basicChanged = true;
          return {
            ...node,
            status: "failed",
            ...(prevVideoTask
              ? {
                  videoTask: {
                    ...prevVideoTask,
                    status: "failed",
                    error: task.error || "上次视频生成任务已中断，请重新生成",
                  },
                }
              : {}),
          };
        }
      }

      const createdAt = typeof prevVideoTask?.createdAt === "number" ? prevVideoTask.createdAt : 0;
      if (options?.isStartupRecovery || !createdAt || now - createdAt >= videoStaleAfterMs) {
        basicChanged = true;
        return {
          ...node,
          status: "failed",
          videoTask: {
            ...(prevVideoTask ?? { id: vidTaskId || `ai-vid-${id}`, createdAt: now }),
            status: "failed",
            error: "上次视频生成任务已中断，请重新生成",
          },
        };
      }

      return node;
    });

    if (!imagesChanged && !basicChanged) return false;

    const changes: LoomCanvasRecord = {
      ...(imagesChanged ? { workbenchImages: nextImages } : {}),
      ...(basicChanged ? { workbenchBasicNodes: nextBasicNodes } : {}),
    };
    const base: LoomCanvasRecord = {
      ...(imagesChanged && state.workbenchImages !== undefined
        ? { workbenchImages: state.workbenchImages }
        : {}),
      ...(basicChanged && state.workbenchBasicNodes !== undefined
        ? { workbenchBasicNodes: state.workbenchBasicNodes }
        : {}),
    };

    try {
      await this.#canvas.patchCanvasState({
        agentId,
        ...(projectId ? { projectId } : {}),
        changes,
        base,
        expectedRevision: current.revision,
      });
      return true;
    } catch {
      return false;
    }
  }

  async waitForTask(taskId: string, timeoutMs?: number): Promise<LoomMediaTaskRecord> {
    const existing = this.#tasks.get(taskId);
    const resolvedTimeout =
      timeoutMs ?? (existing?.surface === "video" ? BRIDGE_VIDEO_TIMEOUT_MS : BRIDGE_GENERATE_TIMEOUT_MS);
    const inflight = this.#inflightJobs.get(taskId);
    if (inflight) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          inflight,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(existing?.surface === "video" ? "视频生成等待超时" : "图像生成等待超时")),
              resolvedTimeout,
            );
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    if (!existing) throw new Error(`找不到任务 ${taskId}`);
    return existing;
  }

  async #resolveModelForRequest(
    requestedModel?: string,
    surface: "image" | "video" = "image",
  ): Promise<LoomMediaModelSpec> {
    const explicitId = canonicalizeLoomMediaModelId(requestedModel);
    if (explicitId) {
      const found = surface === "video" ? findLoomVideoModel(explicitId) : findLoomImageModel(explicitId);
      if (found) return found;
      if (surface === "video") {
        for (const provider of ["volcengine", "openrouter", "grok"] as const) {
          const creds = this.#configStore.resolveCredentials(provider);
          if (creds.model === explicitId) {
            return {
              id: explicitId,
              label: explicitId,
              hint: explicitId,
              provider,
              transport: "api",
              caps: ["t2v", "i2v"],
            };
          }
        }
        throw new Error(`未知视频模型：${requestedModel}`);
      }
      // Allow custom configured model ID if it matches a provider's configured model.
      for (const provider of [
        "volcengine",
        "nanobanana",
        "openrouter",
        "openai",
        "custom-image",
        "midjourney",
      ] as const) {
        const creds = this.#configStore.resolveCredentials(provider);
        if (creds.model === explicitId) {
          return {
            id: explicitId,
            label: explicitId,
            hint: explicitId,
            provider,
            transport: "api",
            caps: ["t2i", "i2i"],
          };
        }
      }
      throw new Error(`未知生图模型：${requestedModel}`);
    }

    if (surface === "video") {
      const defaultVideoId = canonicalizeLoomMediaModelId(this.#configStore.getDefaultVideoModel());
      if (defaultVideoId) {
        const foundDefault = findLoomVideoModel(defaultVideoId);
        if (foundDefault && (await this.#isModelReady(foundDefault))) {
          return foundDefault;
        }
      }

      const cliStatus = await this.#deps.probeCli(false);
      for (const candidate of LOOM_VIDEO_MODELS) {
        if (candidate.provider === "grok-cli" && cliStatus.grok.available) return candidate;
        if (candidate.transport === "api") {
          const creds = this.#configStore.resolveCredentials(candidate.provider);
          if (creds.apiKey) return candidate;
        }
      }
      throw new Error(
        "当前没有可用的视频生成渠道。请先在「服务商 → 图像与视频创作」配置 API Key，或登录本机 Grok CLI。",
      );
    }

    const defaultId = canonicalizeLoomMediaModelId(this.#configStore.getDefaultImageModel());
    if (defaultId) {
      const foundDefault = findLoomImageModel(defaultId);
      if (foundDefault && (await this.#isModelReady(foundDefault))) {
        return foundDefault;
      }
    }

    const cliStatus = await this.#deps.probeCli(false);
    const catalog = getLoomMediaModelsCatalog().image;
    for (const candidate of catalog) {
      if (candidate.provider === "codex" && cliStatus.codex.available) return candidate;
      if (candidate.provider === "grok-cli" && cliStatus.grok.available) return candidate;
      if (candidate.transport === "api") {
        const creds = this.#configStore.resolveCredentials(candidate.provider);
        const ready =
          candidate.provider === "custom-image" ? Boolean(creds.baseUrl && creds.model) : Boolean(creds.apiKey);
        if (ready) return candidate;
      }
    }
    throw new Error(
      "当前没有可用的生图渠道。请先在「服务商 → 图像与视频创作」配置 API Key，或登录本机 Codex / Grok CLI。",
    );
  }

  async #isModelReady(model: LoomMediaModelSpec): Promise<boolean> {
    if (model.provider === "codex") return (await this.#deps.probeCli(false)).codex.available;
    if (model.provider === "grok-cli") return (await this.#deps.probeCli(false)).grok.available;
    const creds = this.#configStore.resolveCredentials(model.provider);
    if (model.provider === "custom-image") return Boolean(creds.baseUrl && creds.model);
    return Boolean(creds.apiKey);
  }

  async #assertProviderReady(model: LoomMediaModelSpec): Promise<void> {
    if (model.provider === "codex") {
      const status = (await this.#deps.probeCli(false)).codex;
      if (!status.available) {
        throw new Error(status.message || "未检测到已就绪的 Codex CLI。");
      }
      return;
    }
    if (model.provider === "grok-cli") {
      const status = (await this.#deps.probeCli(false)).grok;
      if (!status.available) {
        throw new Error(status.message || "未检测到已就绪的 Grok CLI。");
      }
      return;
    }
    const creds = this.#configStore.resolveCredentials(model.provider);
    if (model.provider === "custom-image") {
      if (!creds.baseUrl || !creds.model) {
        throw new Error("请先在「服务商 → 图像创作」填写自定义图像 API 地址与模型名。");
      }
      return;
    }
    const providerSpec = findLoomMediaProvider(model.provider);
    if (providerSpec?.credentialsRequired && !creds.apiKey) {
      throw new Error(`未配置 ${providerSpec.label} API Key，请先在「服务商 → 图像创作」中填写后重试。`);
    }
  }

  async #resolveReferenceImages(
    agentId: string,
    input: LoomMediaGenerateInput,
  ): Promise<{ files: ReferenceImageInput[]; paths: string[] }> {
    const rawPaths = [
      ...(input.image ? [input.image] : []),
      ...(Array.isArray(input.images) ? input.images : []),
    ].filter((value, index, list) => typeof value === "string" && value.trim() && list.indexOf(value) === index);

    const files: ReferenceImageInput[] = [];
    const paths: string[] = [];
    for (const rawPath of rawPaths) {
      const cleanRel = sanitizeWorkspaceRelativePath(rawPath);
      if (!cleanRel) throw new Error(`参考图路径越界或无效：${rawPath}`);
      const absPath = await this.#canvas.resolveSafeFilePath(agentId, cleanRel);
      const info = await stat(absPath).catch(() => null);
      if (!info?.isFile()) {
        throw new Error(`参考图文件不存在：${cleanRel}`);
      }
      if (info.size > 16 * 1024 * 1024) {
        throw new Error(`参考图超过 16 MB 限制：${cleanRel}`);
      }
      const bytes = await readFile(absPath);
      const ext = path.extname(cleanRel).toLowerCase();
      const mime = MIME_BY_EXT[ext] ?? "image/png";
      files.push({
        path: absPath,
        mime,
        bytes,
        dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
      });
      paths.push(absPath);
    }
    return { files, paths };
  }

  async #appendTaskProgress(taskId: string, input: LoomMediaGenerateInput, message: string): Promise<void> {
    const clean = message.trim();
    if (!clean) return;
    const current = this.#tasks.get(taskId);
    if (!current) return;
    const prevList = current.progress ?? [];
    if (prevList.at(-1) === clean) return;
    const nextProgress = [...prevList, clean].slice(-24);
    await this.#putTask({
      ...current,
      updatedAt: new Date().toISOString(),
      progress: nextProgress,
    });
    if (input.canvasDelivery?.kind === "video") {
      await this.#patchCanvasVideoNodeProgress(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        nextProgress,
      );
    }
  }

  async #executeGenerationJob(
    initial: LoomMediaTaskRecord,
    modelSpec: LoomMediaModelSpec,
    requestedOutput: string,
    input: LoomMediaGenerateInput,
    surface: "image" | "video",
  ): Promise<LoomMediaTaskRecord> {
    const { files: referenceImages, paths: referencePaths } = await this.#resolveReferenceImages(input.agentId, input);
    const imageUrls = [
      ...(input.imageUrl ? [input.imageUrl] : []),
      ...(Array.isArray(input.imageUrls) ? input.imageUrls : []),
    ].filter((value, index, list) => typeof value === "string" && value.trim() && list.indexOf(value) === index);
    const prompt =
      input.prompt?.trim() ||
      (surface === "video"
        ? "A short cinematic clip."
        : input.operation === "cutout"
          ? "Remove background cleanly"
          : "A high-quality visual design image.");

    const onProgress = (msg: string) => {
      void this.#appendTaskProgress(initial.taskId, input, msg);
    };

    let rendered: { bytes: Buffer; suggestedExt: string; providerNote: string };
    if (surface === "video") {
      if (modelSpec.provider === "grok-cli") {
        rendered = await this.#deps.renderGrokCliVideo({
          prompt,
          videoMode: input.videoMode,
          aspect: input.aspect,
          resolution: input.resolution,
          length: input.length,
          referencePaths,
          onProgress,
        });
      } else {
        const credentials = this.#configStore.resolveCredentials(modelSpec.provider);
        rendered = await this.#deps.renderApiVideo({
          model: modelSpec,
          credentials,
          prompt,
          videoMode: input.videoMode,
          aspect: input.aspect,
          resolution: input.resolution,
          length: input.length,
          referenceImages,
          imageUrls,
          referenceMedia: input.referenceMedia,
          onProgress,
        });
      }
    } else if (modelSpec.provider === "codex") {
      rendered = await this.#deps.renderCodexCli({
        prompt,
        aspect: input.aspect,
        resolution: input.resolution,
        operation: input.operation,
        referencePaths,
      });
    } else if (modelSpec.provider === "grok-cli") {
      rendered = await this.#deps.renderGrokCli({
        prompt,
        aspect: input.aspect,
        resolution: input.resolution,
        operation: input.operation,
        referencePaths,
      });
    } else {
      const credentials = this.#configStore.resolveCredentials(modelSpec.provider);
      rendered = await this.#deps.renderApi({
        model: modelSpec,
        credentials,
        prompt,
        aspect: input.aspect,
        resolution: input.resolution,
        quality: input.quality,
        operation: input.operation,
        referenceImages,
      });
    }

    const finalPath = this.#applySuggestedExtension(requestedOutput, rendered.suggestedExt);
    const saved = await this.#canvas.writeFile({
      agentId: input.agentId,
      path: finalPath,
      base64: rendered.bytes.toString("base64"),
    });
    const size = surface === "image" ? imageSizeOfBytes(rendered.bytes) : null;
    const defaultMime = surface === "video" ? "video/mp4" : "image/png";
    const mime = MIME_BY_EXT[path.extname(saved.path).toLowerCase()] ?? defaultMime;

    let deliveryError: string | undefined;
    if (input.canvasDelivery?.kind === "video") {
      const latestProgress = this.#tasks.get(initial.taskId)?.progress ?? initial.progress ?? [];
      deliveryError = await this.#deliverToCanvasVideoNode(
        input.agentId,
        input.projectId,
        initial.taskId,
        input.canvasDelivery.nodeId,
        saved.path,
        mime,
        {
          model: modelSpec.id,
          aspect: input.aspect ?? "16:9",
          length: input.length ?? 5,
          resolution: input.resolution ?? "720p",
          progress: latestProgress,
        },
      );
    } else if (input.canvasDelivery) {
      deliveryError = await this.#deliverToCanvasImageNode(
        input.agentId,
        input.projectId,
        initial.taskId,
        input.canvasDelivery.nodeId,
        saved.path,
        size?.width,
        size?.height,
      );
    }

    const latest = this.#tasks.get(initial.taskId) ?? initial;
    const completed: LoomMediaTaskRecord = {
      ...latest,
      status: deliveryError ? "failed" : "done",
      updatedAt: new Date().toISOString(),
      file: {
        name: saved.path,
        path: saved.path,
        mime,
        ...(size ? { width: size.width, height: size.height } : {}),
        bytes: rendered.bytes.length,
      },
      providerNote: rendered.providerNote,
      ...(deliveryError ? { error: deliveryError } : {}),
      ...(input.canvasDelivery
        ? {
            canvasDelivery: {
              nodeId: input.canvasDelivery.nodeId,
              status: deliveryError ? "failed" : "done",
              ...(deliveryError ? { error: deliveryError } : {}),
            },
          }
        : {}),
    };
    await this.#putTask(completed);
    return completed;
  }

  #applySuggestedExtension(requestedOutput: string, suggestedExt: string): string {
    if (!suggestedExt) return requestedOutput;
    const currentExt = path.extname(requestedOutput).toLowerCase();
    if (!currentExt || currentExt === suggestedExt) return requestedOutput;
    // Keep explicit .png when caller requested transparent cutout.
    if (currentExt === ".png" && suggestedExt === ".png") return requestedOutput;
    return `${requestedOutput.slice(0, -currentExt.length)}${suggestedExt}`;
  }

  async #deliverToCanvasImageNode(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    outputPath: string,
    naturalWidth?: number,
    naturalHeight?: number,
  ): Promise<string | undefined> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const baseImages = asLoomList(current.state.workbenchImages);
      const target = baseImages.find((item) => item.id === nodeId);
      if (!target) {
        return "画布目标卡片已被删除，生成图片已保存在项目文件中";
      }
      const fileUrl = buildLoomFileUrl(agentId, outputPath);
      const nextPatch: LoomCanvasRecord = {
        path: outputPath,
        src: fileUrl,
        name: outputPath.split("/").at(-1) ?? outputPath,
        status: "ready",
        ...(naturalWidth ? { naturalWidth } : {}),
        ...(naturalHeight ? { naturalHeight } : {}),
      };
      const cleanTarget = buildUpdatedCanvasTarget(target, nextPatch, [
        "error",
        "sourceAsset",
        "cutoutTaskId",
        "replacementRequestId",
      ]);
      const cutoutSourceId = typeof target.cutoutSourceImageId === "string" ? target.cutoutSourceImageId : null;
      const nextImages = baseImages.map((item) => {
        if (item.id === nodeId) return cleanTarget;
        if (cutoutSourceId && item.id === cutoutSourceId && item.cutoutTaskId === taskId) {
          const rest = { ...item };
          delete rest.cutoutTaskId;
          return rest;
        }
        return item;
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchImages: nextImages },
        base: { workbenchImages: asLoomList(current.state.workbenchImages) },
        expectedRevision: current.revision,
      });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : "写入画布卡片失败";
    }
  }

  async #markCanvasVideoNodeRunning(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    meta: { model: string; aspect: string; length: number; resolution: string; progress: readonly string[] },
  ): Promise<void> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const basicNodes = asLoomList(current.state.workbenchBasicNodes);
      if (!basicNodes.some((item) => item.id === nodeId)) return;
      const nextNodes = basicNodes.map((item) => {
        if (item.id !== nodeId) return item;
        return {
          ...item,
          videoTask: {
            id: taskId,
            status: "running",
            backendOwned: true,
            model: meta.model,
            aspect: meta.aspect,
            length: meta.length,
            resolution: meta.resolution,
            createdAt: Date.now(),
            progress: [...meta.progress],
          },
        };
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchBasicNodes: nextNodes },
        base: { workbenchBasicNodes: basicNodes },
        expectedRevision: current.revision,
      });
    } catch {
      // Best-effort initial running status write.
    }
  }

  async #patchCanvasVideoNodeProgress(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    progress: readonly string[],
  ): Promise<void> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const basicNodes = asLoomList(current.state.workbenchBasicNodes);
      const target = basicNodes.find((item) => item.id === nodeId);
      const targetTask = target?.videoTask ?? null;
      if (!target || !isLoomCanvasRecord(targetTask) || targetTask.id !== taskId) return;
      if (targetTask.status !== "running") return;
      const nextNodes = basicNodes.map((item) => {
        const itemTask = item.videoTask ?? null;
        if (item.id !== nodeId || !isLoomCanvasRecord(itemTask)) return item;
        return {
          ...item,
          videoTask: {
            ...itemTask,
            progress: [...progress],
          },
        };
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchBasicNodes: nextNodes },
        base: { workbenchBasicNodes: basicNodes },
        expectedRevision: current.revision,
      });
    } catch {
      // Best-effort progress write.
    }
  }

  async #deliverToCanvasVideoNode(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    outputPath: string,
    mime: string,
    meta: { model: string; aspect: string; length: number; resolution: string; progress: readonly string[] },
  ): Promise<string | undefined> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const basicNodes = asLoomList(current.state.workbenchBasicNodes);
      const target = basicNodes.find((item) => item.id === nodeId);
      if (!target) {
        return "画布视频卡片已被删除，生成视频已保存在项目文件中";
      }
      const rawExistingTask = target.videoTask ?? null;
      const existingTask = isLoomCanvasRecord(rawExistingTask) ? rawExistingTask : undefined;
      const createdAt = typeof existingTask?.createdAt === "number" ? existingTask.createdAt : Date.now();
      const existingResults = asLoomList(target.videoResults).filter((entry) => entry.id !== taskId);
      const newResult: LoomCanvasRecord = {
        id: taskId,
        path: outputPath,
        createdAt,
        model: meta.model,
        aspect: meta.aspect,
        length: meta.length,
        resolution: meta.resolution,
      };
      const nextNodes = basicNodes.map((item) => {
        if (item.id !== nodeId) return item;
        return {
          ...item,
          projectFilePath: outputPath,
          sourceMime: mime,
          activeVideoResultId: taskId,
          videoResults: [...existingResults, newResult],
          videoTask: {
            id: taskId,
            status: "done",
            backendOwned: true,
            path: outputPath,
            model: meta.model,
            aspect: meta.aspect,
            length: meta.length,
            resolution: meta.resolution,
            createdAt,
            progress: [...meta.progress],
          },
        };
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchBasicNodes: nextNodes },
        base: { workbenchBasicNodes: basicNodes },
        expectedRevision: current.revision,
      });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : "写入视频画布卡片失败";
    }
  }

  async #markCanvasVideoNodeFailed(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    message: string,
  ): Promise<void> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const basicNodes = asLoomList(current.state.workbenchBasicNodes);
      if (!basicNodes.some((item) => item.id === nodeId)) return;
      const nextNodes = basicNodes.map((item) => {
        if (item.id !== nodeId) return item;
        const rawPrevTask = item.videoTask ?? null;
        const prevTask = isLoomCanvasRecord(rawPrevTask) ? rawPrevTask : {};
        return {
          ...item,
          videoTask: {
            ...prevTask,
            id: taskId,
            status: "failed",
            backendOwned: true,
            error: message,
          },
        };
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchBasicNodes: nextNodes },
        base: { workbenchBasicNodes: basicNodes },
        expectedRevision: current.revision,
      });
    } catch {
      // Best-effort canvas state update on failure.
    }
  }

  async #finishTaskFailed(
    taskId: string,
    input: LoomMediaGenerateInput,
    message: string,
  ): Promise<LoomMediaTaskRecord> {
    const existing = this.#tasks.get(taskId);
    if (input.canvasDelivery?.kind === "video") {
      await this.#markCanvasVideoNodeFailed(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        message,
      );
    } else if (input.canvasDelivery) {
      await this.#markCanvasNodeFailed(input.agentId, input.projectId, taskId, input.canvasDelivery.nodeId, message);
    }
    const failed: LoomMediaTaskRecord = {
      ...(existing ?? {
        taskId,
        agentId: input.agentId,
        createdAt: new Date().toISOString(),
        model: input.model ?? "unknown",
        provider: "unknown",
      }),
      status: "failed",
      updatedAt: new Date().toISOString(),
      error: message,
      ...(input.canvasDelivery
        ? {
            canvasDelivery: {
              nodeId: input.canvasDelivery.nodeId,
              status: "failed",
              error: message,
            },
          }
        : {}),
    };
    await this.#putTask(failed);
    return failed;
  }

  async #markCanvasNodeFailed(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    message: string,
  ): Promise<void> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const baseImages = asLoomList(current.state.workbenchImages);
      if (!baseImages.some((item) => item.id === nodeId)) return;
      const nextImages = baseImages.map((item) => {
        if (item.id === nodeId) {
          const next: LoomCanvasRecord = {
            ...item,
            status: item.path ? (item.status ?? "ready") : "failed",
            error: message,
          };
          delete next.cutoutTaskId;
          return next;
        }
        if (item.cutoutTaskId === taskId) {
          const next = { ...item };
          delete next.cutoutTaskId;
          return next;
        }
        return item;
      });
      await this.#canvas.patchCanvasState({
        agentId,
        projectId,
        changes: { workbenchImages: nextImages },
        base: { workbenchImages: asLoomList(current.state.workbenchImages) },
        expectedRevision: current.revision,
      });
    } catch {
      // Best-effort canvas state update on failure.
    }
  }

  async #placeNewImageOnCanvas(
    agentId: string,
    projectId: string | undefined,
    outputPath: string,
    title: string,
    naturalWidth?: number,
    naturalHeight?: number,
  ): Promise<string | undefined> {
    const current = await this.#canvas.getCanvasState(agentId, projectId);
    const basicNodes = asLoomList(current.state.workbenchBasicNodes);
    const baseImages = asLoomList(current.state.workbenchImages);
    const count = basicNodes.length + baseImages.length;
    const x = 120 + (count % 3) * 480;
    const y = 120 + Math.floor(count / 3) * 400;
    const cardId = `image-${randomUUID().slice(0, 8)}`;
    const width = 320;
    const height =
      naturalWidth && naturalHeight
        ? Math.max(180, Math.min(480, Math.round((width * naturalHeight) / naturalWidth)))
        : 240;

    const imageNode: LoomCanvasRecord = {
      id: cardId,
      path: outputPath,
      src: buildLoomFileUrl(agentId, outputPath),
      name: outputPath.split("/").at(-1) ?? outputPath,
      prompt: title,
      status: "ready",
      x,
      y,
      width,
      height,
      ...(naturalWidth ? { naturalWidth } : {}),
      ...(naturalHeight ? { naturalHeight } : {}),
    };
    await this.#canvas.patchCanvasState({
      agentId,
      projectId,
      changes: { workbenchImages: [...baseImages, imageNode] },
      base: { workbenchImages: baseImages },
      expectedRevision: current.revision,
    });
    return cardId;
  }

  async #placeNewVideoOnCanvas(
    agentId: string,
    projectId: string | undefined,
    task: LoomMediaTaskRecord,
    outputPath: string,
    mime: string,
    title: string,
  ): Promise<string | undefined> {
    const current = await this.#canvas.getCanvasState(agentId, projectId);
    const basicNodes = asLoomList(current.state.workbenchBasicNodes);
    const baseImages = asLoomList(current.state.workbenchImages);
    const count = basicNodes.length + baseImages.length;
    const x = 120 + (count % 3) * 500;
    const y = 120 + Math.floor(count / 3) * 420;
    const aspect = task.aspect ?? "16:9";
    const width = aspect === "9:16" ? 270 : aspect === "1:1" ? 360 : 480;
    const height = aspect === "9:16" ? 480 : aspect === "1:1" ? 360 : 270;
    const cardId = `video-${randomUUID().slice(0, 8)}`;
    const createdAt = Date.now();
    const length = task.length ?? 5;
    const resolution = task.resolution ?? "720p";

    const videoNode: LoomCanvasRecord = {
      id: cardId,
      kind: "video",
      x,
      y,
      width,
      height,
      title,
      text: task.prompt ?? title,
      videoModel: task.model,
      videoAspect: aspect,
      videoLength: length,
      videoResolution: resolution,
      projectFilePath: outputPath,
      sourceMime: mime,
      activeVideoResultId: task.taskId,
      videoResults: [
        {
          id: task.taskId,
          path: outputPath,
          createdAt,
          model: task.model,
          aspect,
          length,
          resolution,
        },
      ],
      videoTask: {
        id: task.taskId,
        status: "done",
        backendOwned: true,
        path: outputPath,
        model: task.model,
        aspect,
        length,
        resolution,
        createdAt,
        progress: [...(task.progress ?? [])],
      },
    };
    await this.#canvas.patchCanvasState({
      agentId,
      projectId,
      changes: { workbenchBasicNodes: [...basicNodes, videoNode] },
      base: { workbenchBasicNodes: basicNodes },
      expectedRevision: current.revision,
    });
    return cardId;
  }

  async #loadTasks(): Promise<void> {
    if (this.#tasksLoaded) return;
    const affectedTargets = new Map<string, { agentId: string; projectId?: string }>();
    await this.#withTasksLock(async () => {
      if (this.#tasksLoaded) return;
      try {
        const raw = await readFile(this.#tasksPath, "utf8");
        const parsed = JSON.parse(raw);
        if (isDynamicRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.tasks)) {
          let dirty = false;
          for (const rawTask of parsed.tasks) {
            const task = parsePersistedTaskRecord(rawTask);
            if (!task) continue;
            if (task.status === "queued" || task.status === "running") {
              dirty = true;
              this.#tasks.set(task.taskId, {
                ...task,
                status: "interrupted",
                updatedAt: new Date().toISOString(),
                error: task.error ?? "应用重启，生图任务已中断",
              });
              const targetKey = `${task.agentId}::${task.projectId ?? ""}`;
              if (!affectedTargets.has(targetKey)) {
                affectedTargets.set(targetKey, {
                  agentId: task.agentId,
                  ...(task.projectId ? { projectId: task.projectId } : {}),
                });
              }
            } else {
              this.#tasks.set(task.taskId, task);
            }
          }
          if (dirty) await this.#persistTasksUnlocked();
        }
      } catch (error) {
        if (!isMissingFileError(error)) {
          this.#tasks.clear();
        }
      }
      this.#tasksLoaded = true;
    });
    if (affectedTargets.size > 0) {
      void Promise.allSettled(
        [...affectedTargets.values()].map((target) =>
          this.reconcileCanvasGeneratingCards(target.agentId, target.projectId, {
            isStartupRecovery: true,
          }),
        ),
      );
    }
  }

  async #putTask(task: LoomMediaTaskRecord): Promise<void> {
    await this.#withTasksLock(async () => {
      this.#tasks.set(task.taskId, task);
      while (this.#tasks.size > MAX_PERSISTED_TASKS) {
        const oldestKey = this.#tasks.keys().next().value;
        if (!oldestKey) break;
        this.#tasks.delete(oldestKey);
      }
      await this.#persistTasksUnlocked();
    });
  }

  async #persistTasksUnlocked(): Promise<void> {
    await mkdir(dirname(this.#tasksPath), { recursive: true });
    const payload: PersistedTasksFile = {
      version: 1,
      tasks: [...this.#tasks.values()],
    };
    await writeFileAtomically(this.#tasksPath, `${JSON.stringify(payload, null, 2)}\n`, { createDirectory: true });
  }

  async startBridge(): Promise<number> {
    if (this.#bridgeServer && this.#bridgePort !== null) return this.#bridgePort;
    const server = http.createServer((req, res) => {
      void this.#handleBridgeRequest(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Could not bind Loom media loopback bridge");
    }
    this.#bridgeServer = server;
    this.#bridgePort = address.port;
    return address.port;
  }

  async stopBridge(): Promise<void> {
    const server = this.#bridgeServer;
    this.#bridgeServer = null;
    this.#bridgePort = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  async ensureAgentTools(agents: ReadonlyArray<{ id: string; workspacePath: string }>): Promise<void> {
    const port = this.#bridgePort ?? (await this.startBridge());
    await Promise.all(
      agents.map(async (agent) => {
        const root = agent.workspacePath?.trim();
        if (!root) return;
        const loomDir = join(root, ".loom");
        await mkdir(loomDir, { recursive: true });

        const toolPath = join(loomDir, "media-tool.mjs");
        const existingTool = await readFile(toolPath, "utf8").catch(() => null);
        if (existingTool !== MEDIA_TOOL_SCRIPT) {
          const tmpTool = join(loomDir, `.media-tool-${randomUUID().slice(0, 8)}.tmp`);
          await writeFile(tmpTool, MEDIA_TOOL_SCRIPT, { encoding: "utf8", mode: 0o700 });
          await rename(tmpTool, toolPath);
          await chmod(toolPath, 0o700);
        }

        const bridgePath = join(loomDir, "media-bridge.json");
        const bridgeJson = `${JSON.stringify({ port, token: this.#bridgeToken, agentId: agent.id, pid: process.pid }, null, 2)}\n`;
        const tmpBridge = join(loomDir, `.media-bridge-${randomUUID().slice(0, 8)}.tmp`);
        await writeFile(tmpBridge, bridgeJson, { encoding: "utf8", mode: 0o600 });
        await rename(tmpBridge, bridgePath);
        await chmod(bridgePath, 0o600);
      }),
    );
  }

  async #handleBridgeRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const sendJson = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };

    try {
      const token = readBearerToken(req.headers.authorization);
      if (!safeTokenEquals(token, this.#bridgeToken)) {
        sendJson(401, { ok: false, error: "Unauthorized" });
        return;
      }

      const method = (req.method ?? "GET").toUpperCase();
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";

      if (method === "GET" && urlPath === "/models") {
        const catalog = this.getModels();
        const config = await this.getConfig(false);
        const availableModels = catalog.image.filter((model) => config.providers[model.provider]?.configured === true);
        const availableVideoModels = catalog.video.filter(
          (model) => config.providers[model.provider]?.configured === true,
        );
        sendJson(200, {
          ok: true,
          defaultImageModel: config.defaultImageModel ?? availableModels[0]?.id ?? null,
          availableModels,
          defaultVideoModel: config.defaultVideoModel ?? availableVideoModels[0]?.id ?? null,
          availableVideoModels,
          videoLengthsSec: catalog.videoLengthsSec ?? [3, 5, 8, 10, 15],
          cliStatus: config.cliStatus,
          aspects: catalog.aspects,
          resolutions: catalog.resolutions,
        });
        return;
      }

      if (method === "POST" && urlPath === "/project-meta") {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > 256 * 1024) {
            sendJson(413, { ok: false, error: "Payload too large" });
            return;
          }
          chunks.push(buf);
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!isDynamicRecord(parsed)) {
          sendJson(400, { ok: false, error: "JSON object body is required" });
          return;
        }
        const agentId = typeof parsed.agentId === "string" ? parsed.agentId : "";
        const projectId = typeof parsed.projectId === "string" ? parsed.projectId.trim() : undefined;
        const action = typeof parsed.action === "string" ? parsed.action : "get";
        if (!agentId) {
          sendJson(400, { ok: false, error: "agentId is required" });
          return;
        }
        if (action === "get") {
          const meta = await this.#canvas.getProjectMeta(agentId, projectId);
          sendJson(200, { ok: true, meta });
          return;
        }
        if (action === "update") {
          const rawPatch = isDynamicRecord(parsed.patch) ? parsed.patch : {};
          const meta = await this.#canvas.updateProjectMeta(agentId, projectId, rawPatch);
          sendJson(200, { ok: true, meta });
          return;
        }
        sendJson(400, { ok: false, error: `Unknown project-meta action: ${action}` });
        return;
      }

      if (method === "POST" && urlPath === "/projects") {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > 256 * 1024) {
            sendJson(413, { ok: false, error: "Payload too large" });
            return;
          }
          chunks.push(buf);
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!isDynamicRecord(parsed)) {
          sendJson(400, { ok: false, error: "JSON object body is required" });
          return;
        }
        const agentId = typeof parsed.agentId === "string" ? parsed.agentId : "";
        const action = typeof parsed.action === "string" ? parsed.action : "";
        const rawProjectId = typeof parsed.projectId === "string" ? parsed.projectId.trim() : "";
        const rawTitle = typeof parsed.title === "string" ? parsed.title.trim() : "";
        if (!agentId) {
          sendJson(400, { ok: false, error: "agentId is required" });
          return;
        }

        const resolveProjectIdByIdOrTitle = async (idHint: string, titleHint: string): Promise<string> => {
          if (idHint) return idHint;
          if (titleHint) {
            const listed = await this.#canvas.listProjects(agentId);
            const hit = listed.projects.find((item) => item.title.trim() === titleHint);
            if (hit) return hit.id;
          }
          return "";
        };

        if (action === "list") {
          const listed = await this.#canvas.listProjects(agentId);
          sendJson(200, { ok: true, ...listed });
          return;
        }
        if (action === "create") {
          const project = await this.#canvas.createProject(agentId, rawTitle || undefined);
          sendJson(200, { ok: true, project, activeProjectId: project.id });
          return;
        }
        if (action === "select") {
          const targetId = await resolveProjectIdByIdOrTitle(rawProjectId, rawTitle);
          if (!targetId) {
            sendJson(400, { ok: false, error: "找不到要切换的项目，请提供有效的 --project 或 --title" });
            return;
          }
          const listed = await this.#canvas.selectProject(agentId, targetId);
          sendJson(200, { ok: true, ...listed });
          return;
        }
        if (action === "rename") {
          let targetId = rawProjectId;
          if (!targetId) {
            const listed = await this.#canvas.listProjects(agentId);
            targetId = listed.activeProjectId;
          }
          if (!targetId || !rawTitle) {
            sendJson(400, { ok: false, error: "重命名项目需要提供 --title" });
            return;
          }
          const project = await this.#canvas.renameProject(agentId, targetId, rawTitle);
          sendJson(200, { ok: true, project });
          return;
        }
        if (action === "delete") {
          const targetId = await resolveProjectIdByIdOrTitle(rawProjectId, rawTitle);
          if (!targetId) {
            sendJson(400, { ok: false, error: "找不到要删除的项目，请提供有效的 --project 或 --title" });
            return;
          }
          const listed = await this.#canvas.deleteProject(agentId, targetId);
          sendJson(200, { ok: true, ...listed });
          return;
        }
        sendJson(400, { ok: false, error: `Unknown project action: ${action}` });
        return;
      }

      if (method === "POST" && urlPath === "/generate") {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > 1024 * 1024) {
            sendJson(413, { ok: false, error: "Payload too large" });
            return;
          }
          chunks.push(buf);
        }
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const parsed = JSON.parse(rawBody);
        if (!isDynamicRecord(parsed)) {
          sendJson(400, { ok: false, error: "JSON object body is required" });
          return;
        }
        const agentId = typeof parsed.agentId === "string" ? parsed.agentId : "";
        if (!agentId) {
          sendJson(400, { ok: false, error: "agentId is required" });
          return;
        }
        const surface = parsed.surface === "video" ? "video" : parsed.surface === "image" ? "image" : undefined;
        const videoMode =
          parsed.videoMode === "t2v" ||
          parsed.videoMode === "i2v" ||
          parsed.videoMode === "firstlast" ||
          parsed.videoMode === "omni"
            ? parsed.videoMode
            : undefined;
        const length =
          typeof parsed.length === "number" && Number.isFinite(parsed.length) && parsed.length > 0
            ? parsed.length
            : undefined;
        const imageUrls = Array.isArray(parsed.imageUrls)
          ? parsed.imageUrls.filter((item): item is string => typeof item === "string")
          : undefined;
        const referenceMedia = Array.isArray(parsed.referenceMedia)
          ? parsed.referenceMedia
              .filter(
                (item): item is { kind: "video" | "audio"; url: string; label?: string } =>
                  isDynamicRecord(item) &&
                  (item.kind === "video" || item.kind === "audio") &&
                  typeof item.url === "string" &&
                  item.url.trim().length > 0,
              )
              .map((item) => ({
                kind: item.kind,
                url: item.url.trim(),
                ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim() } : {}),
              }))
          : undefined;
        const genInput: LoomMediaGenerateInput = {
          agentId,
          ...(typeof parsed.projectId === "string" ? { projectId: parsed.projectId } : {}),
          ...(surface ? { surface } : {}),
          ...(videoMode ? { videoMode } : {}),
          ...(typeof parsed.model === "string" ? { model: parsed.model } : {}),
          ...(typeof parsed.prompt === "string" ? { prompt: parsed.prompt } : {}),
          ...(typeof parsed.aspect === "string" ? { aspect: parsed.aspect } : {}),
          ...(typeof parsed.resolution === "string" ? { resolution: parsed.resolution } : {}),
          ...(length !== undefined ? { length } : {}),
          ...(parsed.operation === "cutout" ? { operation: "cutout" } : {}),
          ...(typeof parsed.image === "string" ? { image: parsed.image } : {}),
          ...(Array.isArray(parsed.images)
            ? { images: parsed.images.filter((item): item is string => typeof item === "string") }
            : {}),
          ...(typeof parsed.imageUrl === "string" ? { imageUrl: parsed.imageUrl } : {}),
          ...(imageUrls ? { imageUrls } : {}),
          ...(referenceMedia?.length ? { referenceMedia } : {}),
          ...(typeof parsed.output === "string" ? { output: parsed.output } : {}),
        };

        const accepted = await this.generate(genInput);
        const finalTask = await this.waitForTask(accepted.taskId);
        if (finalTask.status !== "done" || !finalTask.file) {
          sendJson(500, {
            ok: false,
            error:
              finalTask.error ||
              (finalTask.surface === "video" ? "Video generation failed" : "Image generation failed"),
            task: finalTask,
          });
          return;
        }

        let cardId: string | undefined;
        if (parsed.placeOnCanvas !== false) {
          if (finalTask.surface === "video") {
            const title =
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim()
                : (genInput.prompt ?? "生成视频");
            cardId = await this.#placeNewVideoOnCanvas(
              agentId,
              genInput.projectId,
              finalTask,
              finalTask.file.name,
              finalTask.file.mime,
              title,
            );
          } else {
            const title =
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim()
                : (genInput.prompt ?? "生成图片");
            cardId = await this.#placeNewImageOnCanvas(
              agentId,
              genInput.projectId,
              finalTask.file.name,
              title,
              finalTask.file.width,
              finalTask.file.height,
            );
          }
        }

        sendJson(200, {
          ok: true,
          task: finalTask,
          path: finalTask.file.name,
          ...(finalTask.file.width ? { width: finalTask.file.width } : {}),
          ...(finalTask.file.height ? { height: finalTask.file.height } : {}),
          ...(cardId ? { cardId } : {}),
        });
        return;
      }

      sendJson(404, { ok: false, error: "Not found" });
    } catch (error) {
      sendJson(500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
