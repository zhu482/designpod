import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  computeCreationZonePlacement,
  estimateCanvasImageDisplaySize,
  extractCanvasViewportHint,
  isCanvasCardAspectMismatched,
  resolveCanonicalImageCardSize,
  resolveVideoAspectSize,
} from "@designpod/canvas-contracts/canvas-layout";
import type {
  LoomCanvasJsonValue,
  LoomCanvasRecord,
  LoomMediaAudioMode,
  LoomMediaAudioRouteReason,
  LoomMediaAudioRouteSource,
  LoomMediaCliProviderId,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaGenerateInput,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
  LoomMediaSpeechCapability,
  LoomMediaTaskRecord,
  LoomMediaTasksQueryInput,
  LoomMediaTasksResult,
  LoomMediaTestInput,
  LoomMediaTestResult,
  LoomMediaVideoMode,
} from "@designpod/canvas-contracts/ipc";
import {
  getCustomMediaProviderModality,
  isCustomMediaProviderId,
  isDynamicCustomMediaProviderId,
  isLoomMediaCliProviderId,
} from "@designpod/canvas-contracts/ipc";
import { isProcessAlive, withAdvisoryFileLock } from "../atomic-fs.js";
import type { LoomCanvasStore } from "../canvas-store.js";
import { sanitizeWorkspaceRelativePath } from "../canvas-store.js";
import { isDynamicRecord, isMissingFileError, writeFileAtomically } from "../fs-utils.js";
import type { LoomEngineHost } from "../host.js";
import { imageSizeOfBytes } from "../image-size.js";
import { pickLoomText, resolveRequestLocale } from "../locale-utils.js";
import type { LoomWorkspaceMediaOverridesView } from "../workspace-settings-reader.js";

const STARTUP_INTERRUPTED_ERROR_ZH = "应用重启，生图任务已中断";
const STARTUP_INTERRUPTED_ERROR_EN = "Image generation was interrupted because the app restarted";
const execFileAsync = promisify(execFile);

/** Hard upper bound enforced before sending a reference image to media APIs/CLIs. */
export const REFERENCE_IMAGE_MAX_BYTES = 16 * 1024 * 1024;
/** Threshold above which oversized reference images are transparently downscaled before upload. */
export const REFERENCE_IMAGE_COMPRESS_THRESHOLD_BYTES = 12 * 1024 * 1024;

type OptionalSharpFn = (input: string) => {
  resize: (opts: { width: number; height: number; fit: "inside"; withoutEnlargement: boolean }) => {
    jpeg: (opts: { quality: number; mozjpeg: boolean }) => {
      toBuffer: () => Promise<Buffer>;
    };
  };
};

async function loadOptionalSharp(): Promise<OptionalSharpFn | null> {
  try {
    const moduleName = "sharp";
    const mod = (await import(moduleName)) as { default?: unknown };
    return typeof mod?.default === "function" ? (mod.default as OptionalSharpFn) : null;
  } catch {
    return null;
  }
}

/**
 * Transparently downscales an oversized reference image (e.g. 4K/8K lossless PNG > 12 MB) into a
 * cached JPEG under the 16 MB API/CLI limit so image-to-image / edit flows succeed instead of hard-failing.
 * Uses optional `sharp` first, falling back to macOS native `sips` when `sharp` is not installed.
 */
export async function compressOversizedReferenceImage(
  absPath: string,
  sizeBytes: number,
  mtimeMs: number,
  maxBytes = REFERENCE_IMAGE_MAX_BYTES,
): Promise<{ path: string; bytes: Buffer; mime: string } | null> {
  const cacheDir = join(tmpdir(), "designpod-ref-cache");
  await mkdir(cacheDir, { recursive: true }).catch(() => undefined);
  const cacheKey = createHash("sha1")
    .update(`${absPath}|${sizeBytes}|${Math.trunc(mtimeMs)}|${maxBytes}`)
    .digest("hex");
  const cachePath = join(cacheDir, `${cacheKey}.jpg`);

  const cachedStat = await stat(cachePath).catch(() => null);
  if (cachedStat?.isFile() && cachedStat.size > 0 && cachedStat.size <= maxBytes) {
    const bytes = await readFile(cachePath).catch(() => null);
    if (bytes && bytes.length > 0 && bytes.length <= maxBytes) {
      return { path: cachePath, bytes, mime: "image/jpeg" };
    }
  }

  const attempts: ReadonlyArray<{ maxDim: number; quality: number }> = [
    { maxDim: 2048, quality: 90 },
    { maxDim: 1600, quality: 82 },
  ];

  const sharpFn = await loadOptionalSharp();
  if (sharpFn) {
    for (const { maxDim, quality } of attempts) {
      try {
        const bytes = await sharpFn(absPath)
          .resize({ width: maxDim, height: maxDim, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality, mozjpeg: true })
          .toBuffer();
        if (bytes.length > 0 && bytes.length <= maxBytes) {
          const tmpPath = `${cachePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
          await writeFile(tmpPath, bytes);
          await rename(tmpPath, cachePath).catch(async () => {
            await unlink(tmpPath).catch(() => undefined);
          });
          return { path: cachePath, bytes, mime: "image/jpeg" };
        }
      } catch {
        // Try next quality tier or fall back to platform tool.
      }
    }
  }

  if (process.platform === "darwin") {
    for (const { maxDim, quality } of attempts) {
      const tmpPath = `${cachePath}.${process.pid}.${randomBytes(4).toString("hex")}.jpg`;
      try {
        await execFileAsync(
          "sips",
          [
            "-Z",
            String(maxDim),
            "-s",
            "format",
            "jpeg",
            "-s",
            "formatOptions",
            String(quality),
            absPath,
            "--out",
            tmpPath,
          ],
          { timeout: 30_000 },
        );
        const outStat = await stat(tmpPath).catch(() => null);
        if (outStat?.isFile() && outStat.size > 0 && outStat.size <= maxBytes) {
          const bytes = await readFile(tmpPath);
          await rename(tmpPath, cachePath).catch(() => undefined);
          if ((await stat(cachePath).catch(() => null))?.isFile()) {
            return { path: cachePath, bytes, mime: "image/jpeg" };
          }
        }
      } catch {
        // Try next quality tier.
      } finally {
        await unlink(tmpPath).catch(() => undefined);
      }
    }
  }

  return null;
}

import type {
  ApiImageRenderRequest,
  ApiImageRenderResult,
  ApiMusicRenderRequest,
  ApiVideoRenderRequest,
  ReferenceImageInput,
} from "./api-providers.js";
import {
  renderApiImage,
  renderApiMusic,
  renderApiVideo,
  testApiProviderConnection,
} from "./api-providers.js";
import {
  inferLoomAudioModeFromPrompt,
  isExplicitAudioModelId,
  normalizeLoomAudioMode,
  rankMusicOrSfxModels,
  resolveSpeechRoute,
} from "./audio-router.js";
import type {
  LoomMediaCliAdapter,
  LoomMediaCliProbeResult,
  LoomMediaCliRenderInput,
  LoomMediaCliRenderResult,
  LoomMediaCliVideoRenderInput,
} from "./cli-adapter.js";
import { resolveCliStatusFromProbe } from "./cli-adapter.js";
import type {
  ExternalMediaProviderCredential,
  LoomMediaSecretCipher,
  ResolvedProviderCredentials,
} from "./config-store.js";
import { LoomMediaConfigStore } from "./config-store.js";
import {
  buildCustomMediaModelSpec,
  buildCustomMediaProviderSpec,
  canonicalizeLoomMediaModelId,
  cutoutCapabilityError,
  DESIGNPOD_MEDIA_PROVIDERS,
  DESIGNPOD_MUSIC_LENGTHS_SEC,
  DESIGNPOD_MUSIC_MODELS,
  DESIGNPOD_VIDEO_MODELS,
  findLoomImageModel,
  findLoomMediaProvider,
  findLoomMusicModel,
  findLoomVideoModel,
  getLoomMediaModelsCatalog,
  localizeMediaModel,
  localizeMediaProvider,
} from "./models.js";
import {
  classifyMediaErrorKind,
  LoomMediaProviderHealthTracker,
  shouldFallbackOnMediaError,
} from "./provider-health.js";
import { loomMediaRuntimeDefaults } from "./runtime.js";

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
    throw new Error("ODB media CLI adapter is not configured (codex image).");
  },
  renderGrokImage: async () => {
    throw new Error("ODB media CLI adapter is not configured (grok image).");
  },
  renderGrokVideo: async () => {
    throw new Error("ODB media CLI adapter is not configured (grok video).");
  },
  renderCliImage: async (providerId) => {
    throw new Error(`ODB media CLI adapter is not configured (${providerId} image).`);
  },
  renderCliVideo: async (providerId) => {
    throw new Error(`ODB media CLI adapter is not configured (${providerId} video).`);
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
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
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
    throw new Error("DesignPod desktop image bridge is not running. Launch DesignPod desktop first.");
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

export interface LoomMediaSpeechBridgeOptions {
  readonly resolveMediaApiKey?: (voiceProviderId: string) => Promise<string | null>;
}

export interface LoomMediaSpeechSynthesisRequest {
  readonly text: string;
  readonly voiceId?: string | undefined;
  readonly requestedModel?: string | undefined;
  readonly instruction?: string | undefined;
  readonly locale?: string | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly resolveMediaApiKey?: ((voiceProviderId: string) => Promise<string | null>) | undefined;
}

export interface LoomMediaSpeechSynthesisResult {
  readonly bytes: Buffer;
  readonly suggestedExt: string;
  readonly mime: string;
  readonly model: string;
  readonly provider: string;
  readonly voiceId?: string | undefined;
  readonly routeReason: LoomMediaAudioRouteReason;
  readonly routeSource: "voice" | "llm";
  readonly providerNote: string;
}

export interface LoomMediaSpeechBridge {
  readonly inspectCapabilities: (
    options?: LoomMediaSpeechBridgeOptions,
  ) => Promise<LoomMediaSpeechCapability>;
  readonly synthesize: (
    req: LoomMediaSpeechSynthesisRequest,
  ) => Promise<LoomMediaSpeechSynthesisResult>;
}

const EMPTY_SPEECH_CAPABILITY: LoomMediaSpeechCapability = {
  ready: false,
  provider: null,
  source: "none",
  voices: [],
  availableProviders: [],
};

export interface LoomMediaServiceDependencies {
  /** Host callback that marks API keys as secrets. Falls back to the runtime default. */
  readonly host?: Pick<LoomEngineHost, "registerSecretValue">;
  /** OpenBot (or another host) supplies Codex and Grok CLI calls through this plug. */
  readonly cliAdapter?: LoomMediaCliAdapter;
  readonly speechBridge?: LoomMediaSpeechBridge;
  readonly probeCli?: (force?: boolean) => Promise<LoomMediaCliProbeResult>;
  readonly renderCodexCli?: (input: LoomMediaCliRenderInput) => Promise<LoomMediaCliRenderResult>;
  readonly renderGrokCli?: (input: LoomMediaCliRenderInput) => Promise<LoomMediaCliRenderResult>;
  readonly renderGrokCliVideo?: (
    input: LoomMediaCliVideoRenderInput,
  ) => Promise<LoomMediaCliRenderResult>;
  readonly renderCliImage?: (
    providerId: LoomMediaCliProviderId,
    input: LoomMediaCliRenderInput,
  ) => Promise<LoomMediaCliRenderResult>;
  readonly renderCliVideo?: (
    providerId: LoomMediaCliProviderId,
    input: LoomMediaCliVideoRenderInput,
  ) => Promise<LoomMediaCliRenderResult>;
  readonly renderApi?: (req: ApiImageRenderRequest) => Promise<ApiImageRenderResult>;
  readonly renderApiVideo?: (req: ApiVideoRenderRequest) => Promise<ApiImageRenderResult>;
  readonly renderApiMusic?: (req: ApiMusicRenderRequest) => Promise<ApiImageRenderResult>;
  readonly testApi?: (
    provider: LoomMediaProviderId,
    credentials: ResolvedProviderCredentials,
    fetchImpl?: typeof fetch,
    locale?: string | null,
  ) => Promise<LoomMediaTestResult>;
  /** Optional per-space default/fallback media model overrides (shared across API & Worker). */
  readonly resolveSpaceMediaOverrides?: (
    spaceId: string,
  ) => LoomWorkspaceMediaOverridesView | null | undefined;
  /** Optional inherited API credentials (e.g. from Chat Providers DB) used as fallback when no media-specific key is saved. */
  readonly resolveExternalCredentials?: () => Promise<
    Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>>
  >;
}

interface PersistedTasksFile {
  version: 1;
  tasks: Array<LoomMediaTaskRecord & { ownerPid?: number }>;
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

const CANVAS_IMAGE_HISTORY_KEYS = [
  "path",
  "src",
  "name",
  "naturalWidth",
  "naturalHeight",
  "sourceAsset",
] as const;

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
  if (typeof raw !== "string") return undefined;
  return findLoomMediaProvider(raw)?.id;
}

function parseTaskStatus(raw: unknown): LoomMediaTaskRecord["status"] | undefined {
  switch (raw) {
    case "queued":
    case "running":
    case "done":
    case "failed":
    case "interrupted":
    case "cancelled":
      return raw;
    default:
      return undefined;
  }
}

function parsePersistedTaskRecord(value: unknown): LoomMediaTaskRecord | null {
  if (!isDynamicRecord(value)) return null;
  if (
    typeof value.taskId !== "string" ||
    typeof value.agentId !== "string" ||
    typeof value.model !== "string"
  ) {
    return null;
  }
  const rawAudioMode: LoomMediaAudioMode | undefined =
    value.audioMode === "music" || value.audioMode === "sfx" || value.audioMode === "speech"
      ? value.audioMode
      : undefined;
  const provider =
    parseMediaProviderIdOrUndefined(value.provider) ??
    (rawAudioMode === "speech" && typeof value.provider === "string" && value.provider.trim()
      ? (value.provider.trim() as LoomMediaProviderId)
      : undefined);
  const status = parseTaskStatus(value.status);
  if (!provider || !status) return null;
  if (typeof value.createdAt !== "string" || typeof value.updatedAt !== "string") return null;
  const surface =
    value.surface === "video" || value.surface === "image" || value.surface === "music"
      ? value.surface
      : undefined;
  const routeReason: LoomMediaAudioRouteReason | undefined =
    value.routeReason === "user_specified" ||
    value.routeReason === "dedicated_music" ||
    value.routeReason === "dedicated_voice" ||
    value.routeReason === "llm_fallback" ||
    value.routeReason === "fallback_chain"
      ? value.routeReason
      : undefined;
  const routeSource: LoomMediaAudioRouteSource | undefined =
    value.routeSource === "music" || value.routeSource === "voice" || value.routeSource === "llm"
      ? value.routeSource
      : undefined;
  const progress = Array.isArray(value.progress)
    ? value.progress.filter((item): item is string => typeof item === "string")
    : undefined;
  const file = (() => {
    if (!isDynamicRecord(value.file)) return undefined;
    if (typeof value.file.name !== "string" || typeof value.file.mime !== "string") {
      return undefined;
    }
    return {
      name: value.file.name,
      ...(typeof value.file.path === "string" ? { path: value.file.path } : {}),
      mime: value.file.mime,
      ...(typeof value.file.width === "number" ? { width: value.file.width } : {}),
      ...(typeof value.file.height === "number" ? { height: value.file.height } : {}),
      ...(typeof value.file.bytes === "number" ? { bytes: value.file.bytes } : {}),
    };
  })();
  const canvasDelivery = (() => {
    if (!isDynamicRecord(value.canvasDelivery)) return undefined;
    const rawDeliveryStatus = value.canvasDelivery.status;
    if (
      typeof value.canvasDelivery.nodeId !== "string" ||
      (rawDeliveryStatus !== "pending" &&
        rawDeliveryStatus !== "done" &&
        rawDeliveryStatus !== "failed")
    ) {
      return undefined;
    }
    const deliveryStatus: "pending" | "done" | "failed" = rawDeliveryStatus;
    return {
      nodeId: value.canvasDelivery.nodeId,
      status: deliveryStatus,
      ...(typeof value.canvasDelivery.error === "string"
        ? { error: value.canvasDelivery.error }
        : {}),
    };
  })();
  return {
    taskId: value.taskId,
    agentId: value.agentId,
    ...(typeof value.projectId === "string" ? { projectId: value.projectId } : {}),
    ...(typeof value.clientRequestId === "string"
      ? { clientRequestId: value.clientRequestId }
      : {}),
    ...(surface ? { surface } : {}),
    ...(rawAudioMode ? { audioMode: rawAudioMode } : {}),
    ...(typeof value.voiceId === "string" ? { voiceId: value.voiceId } : {}),
    ...(routeReason ? { routeReason } : {}),
    ...(routeSource ? { routeSource } : {}),
    status,
    model: value.model,
    provider,
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(typeof value.aspect === "string" ? { aspect: value.aspect } : {}),
    ...(typeof value.resolution === "string" ? { resolution: value.resolution } : {}),
    ...(typeof value.length === "number" ? { length: value.length } : {}),
    ...(value.operation === "generate" || value.operation === "cutout"
      ? { operation: value.operation }
      : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(progress ? { progress } : {}),
    ...(file ? { file } : {}),
    ...(typeof value.providerNote === "string" ? { providerNote: value.providerNote } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
    ...(value.canvasDeliveryOwned === true ? { canvasDeliveryOwned: true } : {}),
    ...(canvasDelivery ? { canvasDelivery } : {}),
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
  readonly #deps: Required<
    Omit<
      LoomMediaServiceDependencies,
      | "host"
      | "cliAdapter"
      | "speechBridge"
      | "resolveSpaceMediaOverrides"
      | "resolveExternalCredentials"
    >
  >;
  readonly #speechBridge?: LoomMediaSpeechBridge;
  readonly #resolveSpaceMediaOverrides?: LoomMediaServiceDependencies["resolveSpaceMediaOverrides"];
  readonly #resolveExternalCredentials?: LoomMediaServiceDependencies["resolveExternalCredentials"];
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
  #taskOwnerPids = new Map<string, number>();
  #tasksFileMtimeMs: number | null = null;
  #tasksLoaded = false;
  #inflightJobs = new Map<string, Promise<LoomMediaTaskRecord>>();
  #inflightControllers = new Map<string, AbortController>();
  #health = new LoomMediaProviderHealthTracker();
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
    this.#configStore = new LoomMediaConfigStore(
      join(userDataDir, "loom-media-config.json"),
      cipher,
      host,
    );
    this.#tasksPath = join(userDataDir, "loom-media-tasks.json");
    const cli = deps.cliAdapter ?? runtime.cliAdapter ?? unavailableCliAdapter;
    this.#deps = {
      probeCli: deps.probeCli ?? ((force) => cli.probe(force)),
      renderCodexCli: deps.renderCodexCli ?? ((input) => cli.renderCodexImage(input)),
      renderGrokCli: deps.renderGrokCli ?? ((input) => cli.renderGrokImage(input)),
      renderGrokCliVideo: deps.renderGrokCliVideo ?? ((input) => cli.renderGrokVideo(input)),
      renderCliImage:
        deps.renderCliImage ??
        ((providerId, input) => {
          if (providerId === "codex") {
            return (deps.renderCodexCli ?? ((i) => cli.renderCodexImage(i)))(input);
          }
          if (providerId === "grok-cli") {
            return (deps.renderGrokCli ?? ((i) => cli.renderGrokImage(i)))(input);
          }
          if (cli.renderCliImage) {
            return cli.renderCliImage(providerId, input);
          }
          return Promise.reject(
            new Error(`Local CLI image adapter is not configured for ${providerId}.`),
          );
        }),
      renderCliVideo:
        deps.renderCliVideo ??
        ((providerId, input) => {
          if (providerId === "grok-cli") {
            return (deps.renderGrokCliVideo ?? ((i) => cli.renderGrokVideo(i)))(input);
          }
          if (cli.renderCliVideo) {
            return cli.renderCliVideo(providerId, input);
          }
          return Promise.reject(
            new Error(`Local CLI video adapter is not configured for ${providerId}.`),
          );
        }),
      renderApi: deps.renderApi ?? renderApiImage,
      renderApiVideo: deps.renderApiVideo ?? renderApiVideo,
      renderApiMusic: deps.renderApiMusic ?? renderApiMusic,
      testApi: deps.testApi ?? testApiProviderConnection,
    };
    this.#speechBridge = deps.speechBridge;
    this.#resolveSpaceMediaOverrides = deps.resolveSpaceMediaOverrides;
    this.#resolveExternalCredentials = deps.resolveExternalCredentials;
  }

  async #resolveSpeechMediaApiKey(voiceProviderId: string): Promise<string | null> {
    const map: Readonly<Record<string, LoomMediaProviderId>> = {
      google: "nanobanana",
      openai: "openai",
      openrouter: "openrouter",
      xai: "grok",
      minimax: "minimax",
      elevenlabs: "elevenlabs",
    };
    const mediaProvider = map[voiceProviderId.trim().toLowerCase()];
    if (!mediaProvider) return null;
    try {
      await this.#configStore.ensureLoaded();
      return await this.#withExternalCredentials(async () => {
        const creds = this.#configStore.resolveCredentials(mediaProvider);
        return creds.apiKey?.trim() || null;
      });
    } catch {
      return null;
    }
  }

  async getSpeechCapabilities(): Promise<LoomMediaSpeechCapability> {
    if (!this.#speechBridge) return EMPTY_SPEECH_CAPABILITY;
    try {
      return await this.#speechBridge.inspectCapabilities({
        resolveMediaApiKey: (id) => this.#resolveSpeechMediaApiKey(id),
      });
    } catch {
      return EMPTY_SPEECH_CAPABILITY;
    }
  }

  async #resolveExternalCredSnapshot(): Promise<
    Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>> | undefined
  > {
    if (!this.#resolveExternalCredentials) return undefined;
    try {
      return (await this.#resolveExternalCredentials()) ?? {};
    } catch {
      return undefined;
    }
  }

  async #withExternalCredentials<T>(fn: () => Promise<T>): Promise<T> {
    const inherited = await this.#resolveExternalCredSnapshot();
    if (inherited === undefined) return fn();
    return this.#configStore.runWithExternalCredentials(inherited, fn);
  }

  async init(): Promise<void> {
    await Promise.all([this.#configStore.load(), this.#loadTasks()]);
  }

  async ensureConfigLoaded(): Promise<void> {
    await this.#configStore.ensureLoaded();
  }

  getModels(locale?: string | null): LoomMediaModelsResult {
    const base = getLoomMediaModelsCatalog(locale);
    const dynamicEntries = this.#configStore.listDynamicCustomProviders();

    const providers: LoomMediaProviderSpec[] = base.providers.map((provider) => {
      if (!isCustomMediaProviderId(provider.id)) return provider;
      const customLabel = this.#configStore.getProviderLabel(provider.id);
      return customLabel ? { ...provider, label: customLabel } : provider;
    });

    const patchBuiltInCustomModel = (model: LoomMediaModelSpec): LoomMediaModelSpec => {
      if (!isCustomMediaProviderId(model.provider)) return model;
      const creds = this.#configStore.resolveCredentials(model.provider);
      const customLabel = this.#configStore.getProviderLabel(model.provider);
      const built = buildCustomMediaModelSpec(model.provider, {
        ...(creds.model ? { modelName: creds.model } : {}),
        ...(customLabel ? { providerLabel: customLabel } : {}),
        locale,
      });
      return built ?? model;
    };

    const image: LoomMediaModelSpec[] = base.image.map(patchBuiltInCustomModel);
    const video: LoomMediaModelSpec[] = base.video.map(patchBuiltInCustomModel);
    const music: LoomMediaModelSpec[] = (base.music ?? []).map(patchBuiltInCustomModel);

    for (const entry of dynamicEntries) {
      const providerSpec = buildCustomMediaProviderSpec(entry.id, entry.label, locale);
      if (!providerSpec) continue;
      providers.push(providerSpec);
      const modelSpec = buildCustomMediaModelSpec(entry.id, {
        ...(entry.model ? { modelName: entry.model } : {}),
        providerLabel: providerSpec.label,
        locale,
      });
      if (!modelSpec) continue;
      const modality = getCustomMediaProviderModality(entry.id);
      if (modality === "image") image.push(modelSpec);
      else if (modality === "video") video.push(modelSpec);
      else if (modality === "music") music.push(modelSpec);
    }

    return {
      ...base,
      image,
      video,
      music,
      providers,
    };
  }

  async getConfig(forceCliRefresh = false): Promise<LoomMediaConfigSnapshot> {
    await Promise.all([
      this.#configStore.ensureLoaded(),
      this.#tasksLoaded ? Promise.resolve() : this.#loadTasks(),
    ]);
    return this.#withExternalCredentials(async () => {
      const cliStatus = await this.#deps.probeCli(forceCliRefresh);
      return this.#configStore.getSnapshot(cliStatus, process.env, (provider) =>
        this.#health.getHealth(provider),
      );
    });
  }

  async saveConfig(input: LoomMediaConfigSaveInput): Promise<LoomMediaConfigSnapshot> {
    if (input.providers) {
      for (const providerId of Object.keys(input.providers)) {
        this.#health.clear(providerId);
      }
    }
    return this.#withExternalCredentials(async () => {
      const cliStatus = await this.#deps.probeCli(false);
      return this.#configStore.save(input, cliStatus, (provider) =>
        this.#health.getHealth(provider),
      );
    });
  }

  async testProvider(
    input: LoomMediaTestInput & { readonly locale?: string | null },
    locale?: string | null,
  ): Promise<LoomMediaTestResult> {
    const resolvedLocale = locale ?? input.locale;
    await this.#configStore.ensureLoaded();
    return this.#withExternalCredentials(async () => {
      if (isLoomMediaCliProviderId(input.provider)) {
        const cliStatus = await this.#deps.probeCli(true);
        const status = resolveCliStatusFromProbe(cliStatus, input.provider);
        const providerSpec = findLoomMediaProvider(input.provider);
        const cliLabel = providerSpec
          ? localizeMediaProvider(providerSpec, resolvedLocale).label
          : input.provider;
        if (status.available) {
          this.#health.recordSuccess(input.provider);
          return {
            ok: true,
            message: pickLoomText(
              resolvedLocale,
              `${cliLabel} 已就绪 (${status.version ?? "installed"})`,
              `${cliLabel} is ready (${status.version ?? "installed"})`,
            ),
          };
        }
        return {
          ok: false,
          message:
            status.message ||
            pickLoomText(
              resolvedLocale,
              `未检测到可用的 ${cliLabel}`,
              `No usable ${cliLabel} detected`,
            ),
        };
      }

      const saved = this.#configStore.resolveCredentials(input.provider);
      const spec = findLoomMediaProvider(input.provider);
      const normalizeUrl = (raw?: string): string => (raw ?? "").trim().replace(/\/+$/, "");
      const requestedBaseUrl = normalizeUrl(input.baseUrl);
      const allowedSavedUrls = new Set(
        [normalizeUrl(saved.baseUrl), normalizeUrl(spec?.defaultBaseUrl)].filter(Boolean),
      );
      const explicitKey = input.apiKey?.trim();
      const explicitSecret = input.secretKey?.trim();
      const isCustomUntrustedBaseUrl =
        Boolean(requestedBaseUrl) && !allowedSavedUrls.has(requestedBaseUrl);
      const isOptionalKeyCustom = isCustomMediaProviderId(input.provider);
      if (
        isCustomUntrustedBaseUrl &&
        !explicitKey &&
        (!isOptionalKeyCustom || Boolean(saved.apiKey))
      ) {
        return {
          ok: false,
          message: pickLoomText(
            resolvedLocale,
            "自定义接口地址需要显式填写对应 API Key 后再测试",
            "Custom endpoint URL requires an explicit API Key before testing",
          ),
        };
      }
      const merged: ResolvedProviderCredentials = {
        provider: input.provider,
        apiKey: explicitKey || (isCustomUntrustedBaseUrl ? undefined : saved.apiKey),
        ...(explicitSecret || (!isCustomUntrustedBaseUrl && saved.secretKey)
          ? { secretKey: explicitSecret || saved.secretKey }
          : {}),
        baseUrl: input.baseUrl?.trim() || saved.baseUrl,
        model: input.model?.trim() || saved.model,
        source: explicitKey || explicitSecret ? "vault" : saved.source,
      };
      const isAdHocTest = Boolean(explicitKey || explicitSecret) || isCustomUntrustedBaseUrl;
      const result = await (resolvedLocale != null
        ? this.#deps.testApi(input.provider, merged, undefined, resolvedLocale)
        : this.#deps.testApi(input.provider, merged));
      if (!isAdHocTest) {
        if (result.ok) {
          this.#health.recordSuccess(input.provider);
        } else {
          this.#health.recordFailure(input.provider, result.message, Date.now(), resolvedLocale);
        }
      }
      return result;
    });
  }

  #taskIdForClientRequest(agentId: string, clientRequestId: string): string {
    return `canvas-${createHash("sha1").update(agentId).digest("hex").slice(0, 10)}-${clientRequestId}`;
  }

  #resolveTaskForAgent(agentId: string, rawTaskId: string): LoomMediaTaskRecord | undefined {
    if (!rawTaskId) return undefined;
    const direct = this.#tasks.get(rawTaskId);
    if (direct && direct.agentId === agentId) return direct;
    if (rawTaskId.startsWith("canvas-")) {
      const scopedId = this.#taskIdForClientRequest(agentId, rawTaskId.slice("canvas-".length));
      const scoped = this.#tasks.get(scopedId);
      if (scoped && scoped.agentId === agentId) return scoped;
    }
    return undefined;
  }

  async listTasks(query: LoomMediaTasksQueryInput): Promise<LoomMediaTasksResult> {
    await this.#loadTasks();
    const filterIds = query.taskIds?.length ? new Set<string>() : null;
    if (filterIds && query.taskIds) {
      for (const id of query.taskIds) {
        filterIds.add(id);
        if (id.startsWith("canvas-")) {
          filterIds.add(this.#taskIdForClientRequest(query.agentId, id.slice("canvas-".length)));
        }
      }
    }
    const includeDone = query.includeDone !== false;
    const tasks = [...this.#tasks.values()].filter((task) => {
      if (task.agentId !== query.agentId) return false;
      if (filterIds && !filterIds.has(task.taskId)) return false;
      if (
        !includeDone &&
        (task.status === "done" ||
          task.status === "failed" ||
          task.status === "interrupted" ||
          task.status === "cancelled")
      ) {
        return false;
      }
      return true;
    });
    return { tasks };
  }

  async generate(
    input: LoomMediaGenerateInput & { readonly locale?: string | null },
    locale?: string | null,
  ): Promise<LoomMediaTaskRecord> {
    const resolvedLocale = locale ?? input.locale;
    await this.#configStore.ensureLoaded();
    const inheritedCreds = await this.#resolveExternalCredSnapshot();
    const runWithCreds = <T>(fn: () => Promise<T>): Promise<T> =>
      inheritedCreds !== undefined
        ? this.#configStore.runWithExternalCredentials(inheritedCreds, fn)
        : fn();

    return runWithCreds(async () => {
      await this.#loadTasks();

      const taskId = input.clientRequestId
        ? this.#taskIdForClientRequest(input.agentId, input.clientRequestId)
        : randomUUID();
      const existing = this.#tasks.get(taskId);
      if (existing && existing.agentId === input.agentId) {
        return existing;
      }

      const rawInputModel =
        typeof input.model === "string" && input.model.trim().toLowerCase() === "auto"
          ? undefined
          : input.model;
      const canonicalRequested = canonicalizeLoomMediaModelId(rawInputModel);
      const requestedCustomModality = canonicalRequested
        ? getCustomMediaProviderModality(canonicalRequested)
        : null;
      const surface: "image" | "video" | "music" =
        input.surface === "music" ||
        input.audioMode !== undefined ||
        input.canvasDelivery?.kind === "audio" ||
        requestedCustomModality === "music" ||
        (canonicalRequested ? Boolean(findLoomMusicModel(canonicalRequested)) : false) ||
        (canonicalRequested?.toLowerCase().startsWith("speech:") ?? false)
          ? "music"
          : input.surface === "video" ||
              input.canvasDelivery?.kind === "video" ||
              requestedCustomModality === "video" ||
              (canonicalRequested ? Boolean(findLoomVideoModel(canonicalRequested)) : false)
            ? "video"
            : "image";

      const requestedMusicSpec =
        surface === "music" && canonicalRequested
          ? findLoomMusicModel(canonicalRequested)
          : undefined;
      const preloadedSpeechCap =
        surface === "music" && !input.audioMode && !rawInputModel && this.#speechBridge
          ? await this.getSpeechCapabilities()
          : undefined;
      const configuredMusicCatalog: LoomMediaModelSpec[] = [];
      if (surface === "music" && !input.audioMode && !rawInputModel) {
        const musicCatalog = this.getModels(resolvedLocale).music ?? DESIGNPOD_MUSIC_MODELS;
        for (const model of musicCatalog) {
          if (await this.#isModelReady(model)) configuredMusicCatalog.push(model);
        }
      }
      const audioMode: LoomMediaAudioMode | undefined =
        surface === "music"
          ? !input.audioMode && !rawInputModel
            ? inferLoomAudioModeFromPrompt({
                prompt: input.prompt,
                hasMusicModels: configuredMusicCatalog.length > 0,
                hasSfxModels: configuredMusicCatalog.some((model) => model.caps.includes("sfx")),
                hasSpeechProviders: Boolean(
                  preloadedSpeechCap?.ready ||
                    (preloadedSpeechCap?.availableProviders?.length ?? 0) > 0,
                ),
              })
            : normalizeLoomAudioMode({
                audioMode: input.audioMode,
                model: canonicalRequested,
                modelCaps: requestedMusicSpec?.caps,
              })
          : undefined;

      if (surface === "music" && audioMode === "speech") {
        if (!this.#speechBridge) {
          throw new Error(
            pickLoomText(
              resolvedLocale,
              "当前环境未接入语音合成服务，无法生成人声配音。",
              "Speech synthesis bridge is not configured in this environment.",
            ),
          );
        }
        const speechCap =
          preloadedSpeechCap ??
          (await this.#speechBridge.inspectCapabilities({
            resolveMediaApiKey: (id) => this.#resolveSpeechMediaApiKey(id),
          }));
        const route = resolveSpeechRoute({
          requestedModel: rawInputModel,
          capability: speechCap,
        });
        if (!route.ok) {
          throw new Error(pickLoomText(resolvedLocale, route.errorZh, route.errorEn));
        }
        const resolvedVoiceId = input.voiceId?.trim() || route.provider.defaultVoiceId || undefined;
        const resolvedSpeechModel =
          route.modelOverride || route.provider.model || route.provider.id;
        const uniqueStamp = `${Date.now()}-${taskId.replace(/[^a-zA-Z0-9]/g, "").slice(-8) || randomUUID().slice(0, 8)}`;
        const requestedOutput = input.output
          ? sanitizeWorkspaceRelativePath(input.output)
          : `outputs/audio/${uniqueStamp}-${slugPrompt(input.prompt, "speech")}.mp3`;
        if (!requestedOutput) {
          throw new Error(
            pickLoomText(
              resolvedLocale,
              "无效的输出文件路径，必须位于当前助手工作区内。",
              "Invalid output file path; it must stay inside the current assistant workspace.",
            ),
          );
        }
        await this.#canvas.resolveSafeFilePath(input.agentId, requestedOutput);

        const now = new Date().toISOString();
        const initialProgress = [
          pickLoomText(resolvedLocale, "已提交人声配音任务", "Speech synthesis task submitted"),
        ];
        const record: LoomMediaTaskRecord = {
          taskId,
          agentId: input.agentId,
          ...(input.projectId ? { projectId: input.projectId } : {}),
          ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
          surface: "music",
          audioMode: "speech",
          ...(resolvedVoiceId ? { voiceId: resolvedVoiceId } : {}),
          routeReason: route.routeReason,
          routeSource: route.routeSource,
          status: "running",
          model: resolvedSpeechModel,
          provider: route.provider.id,
          ...(input.prompt ? { prompt: input.prompt } : {}),
          createdAt: now,
          updatedAt: now,
          progress: initialProgress,
          ...(input.canvasDelivery
            ? {
                canvasDeliveryOwned: true,
                canvasDelivery: { nodeId: input.canvasDelivery.nodeId, status: "pending" as const },
              }
            : {}),
        };
        await this.#putTask(record);
        if (input.canvasDelivery?.kind === "audio") {
          await this.#markCanvasAudioNodeRunning(
            input.agentId,
            input.projectId,
            taskId,
            input.canvasDelivery.nodeId,
            {
              mode: "speech",
              model: resolvedSpeechModel,
              provider: route.provider.id,
              voiceId: resolvedVoiceId,
              routeReason: route.routeReason,
              routeSource: route.routeSource,
              progress: initialProgress,
            },
          );
        }
        const abortController = new AbortController();
        this.#inflightControllers.set(taskId, abortController);
        const jobPromise = this.#executeSpeechJob(
          record,
          requestedOutput,
          input,
          resolvedVoiceId,
          rawInputModel,
          resolvedLocale,
          abortController.signal,
        ).catch((err) => {
          if (abortController.signal.aborted) {
            const existingTask = this.#tasks.get(record.taskId);
            if (existingTask?.status === "cancelled") return existingTask;
          }
          const message = err instanceof Error ? err.message : String(err);
          return this.#finishTaskFailed(record.taskId, input, message);
        });
        this.#inflightJobs.set(taskId, jobPromise);
        void jobPromise.finally(() => {
          this.#inflightJobs.delete(taskId);
          this.#inflightControllers.delete(taskId);
        });
        return record;
      }

      let effectiveModel = rawInputModel;
      let effectiveFallbacks = input.fallbackModels;
      let isSpaceOverrideDefault = false;
      const isUserSpecifiedMusicModel =
        surface === "music" && isExplicitAudioModelId(rawInputModel);
      if (!effectiveModel && this.#resolveSpaceMediaOverrides) {
        const sepIdx = input.agentId.indexOf("::");
        const spaceId = sepIdx > 0 ? input.agentId.slice(0, sepIdx) : undefined;
        if (spaceId) {
          const spaceOverrides = this.#resolveSpaceMediaOverrides(spaceId);
          if (spaceOverrides?.enabled) {
            const overrideDefault =
              surface === "music"
                ? spaceOverrides.defaultMusicModel
                : surface === "video"
                  ? spaceOverrides.defaultVideoModel
                  : spaceOverrides.defaultImageModel;
            const overrideFallbacks =
              surface === "music"
                ? spaceOverrides.fallbackMusicModels
                : surface === "video"
                  ? spaceOverrides.fallbackVideoModels
                  : spaceOverrides.fallbackImageModels;
            if (overrideDefault) {
              effectiveModel = overrideDefault;
              isSpaceOverrideDefault = true;
            }
            if (!effectiveFallbacks?.length && overrideFallbacks?.length) {
              effectiveFallbacks = [...overrideFallbacks];
            }
          }
        }
      }

      const refImageCount =
        (input.image?.trim() ? 1 : 0) +
        (Array.isArray(input.images) ? input.images.filter((item) => item?.trim()).length : 0) +
        (input.imageUrl?.trim() ? 1 : 0) +
        (Array.isArray(input.imageUrls)
          ? input.imageUrls.filter((item) => item?.trim()).length
          : 0);
      const hasReferenceImages = refImageCount > 0;
      const hasReferenceMedia =
        Array.isArray(input.referenceMedia) &&
        input.referenceMedia.some((item) => typeof item?.url === "string" && item.url.trim());
      const inferredVideoMode: LoomMediaVideoMode = hasReferenceMedia
        ? "omni"
        : refImageCount >= 2
          ? "firstlast"
          : hasReferenceImages
            ? "i2v"
            : "t2v";
      const effectiveVideoMode =
        surface === "video" ? (input.videoMode ?? inferredVideoMode) : undefined;
      const candidateChain = await this.#resolveModelChainForRequest(
        effectiveModel,
        surface,
        input.operation,
        effectiveFallbacks,
        isSpaceOverrideDefault,
        resolvedLocale,
        hasReferenceImages,
        effectiveVideoMode,
        audioMode,
      );
      const modelSpec = candidateChain[0]!;

      const uniqueStamp = `${Date.now()}-${taskId.replace(/[^a-zA-Z0-9]/g, "").slice(-8) || randomUUID().slice(0, 8)}`;
      const requestedOutput = input.output
        ? sanitizeWorkspaceRelativePath(input.output)
        : surface === "music"
          ? `outputs/music/${uniqueStamp}-${slugPrompt(input.prompt, "music")}.mp3`
          : surface === "video"
            ? `outputs/videos/${uniqueStamp}-${slugPrompt(input.prompt, "video")}.mp4`
            : `outputs/images/${uniqueStamp}-${slugPrompt(input.prompt, "image")}.png`;
      if (!requestedOutput) {
        throw new Error(
          pickLoomText(
            resolvedLocale,
            "无效的输出文件路径，必须位于当前助手工作区内。",
            "Invalid output file path; it must stay inside the current assistant workspace.",
          ),
        );
      }
      // Validate workspace containment upfront.
      await this.#canvas.resolveSafeFilePath(input.agentId, requestedOutput);

      const now = new Date().toISOString();
      const initialProgress =
        surface === "video"
          ? [pickLoomText(resolvedLocale, "已提交视频生成任务", "Video generation task submitted")]
          : surface === "music"
            ? [
                audioMode === "sfx"
                  ? pickLoomText(
                      resolvedLocale,
                      "已提交音效生成任务",
                      "SFX generation task submitted",
                    )
                  : pickLoomText(
                      resolvedLocale,
                      "已提交配乐生成任务",
                      "Music generation task submitted",
                    ),
              ]
            : [];
      const initialRouteReason: LoomMediaAudioRouteReason | undefined =
        surface === "music"
          ? isUserSpecifiedMusicModel
            ? "user_specified"
            : "dedicated_music"
          : undefined;
      const record: LoomMediaTaskRecord = {
        taskId,
        agentId: input.agentId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
        surface,
        ...(audioMode ? { audioMode } : {}),
        ...(initialRouteReason ? { routeReason: initialRouteReason } : {}),
        ...(surface === "music" ? { routeSource: "music" as const } : {}),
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
        ...(surface === "video" || surface === "music" ? { progress: initialProgress } : {}),
        ...(input.canvasDelivery
          ? {
              canvasDeliveryOwned: true,
              canvasDelivery: { nodeId: input.canvasDelivery.nodeId, status: "pending" as const },
            }
          : {}),
      };

      await this.#putTask(record);

      if (surface === "video" && input.canvasDelivery?.kind === "video") {
        await this.#markCanvasVideoNodeRunning(
          input.agentId,
          input.projectId,
          taskId,
          input.canvasDelivery.nodeId,
          {
            model: modelSpec.id,
            aspect: input.aspect ?? "16:9",
            length: input.length ?? 5,
            resolution: input.resolution ?? "720p",
            progress: initialProgress,
          },
        );
      } else if (surface === "music" && input.canvasDelivery?.kind === "audio") {
        await this.#markCanvasAudioNodeRunning(
          input.agentId,
          input.projectId,
          taskId,
          input.canvasDelivery.nodeId,
          {
            mode: audioMode ?? "music",
            model: modelSpec.id,
            provider: modelSpec.provider,
            length: input.length,
            routeReason: initialRouteReason,
            routeSource: "music",
            progress: initialProgress,
          },
        );
      }

      const abortController = new AbortController();
      this.#inflightControllers.set(taskId, abortController);
      const jobPromise = runWithCreds(() =>
        this.#executeGenerationJob(
          record,
          candidateChain,
          requestedOutput,
          input,
          surface,
          resolvedLocale,
          abortController.signal,
        ),
      ).catch((err) => {
        if (abortController.signal.aborted) {
          const existing = this.#tasks.get(record.taskId);
          if (existing?.status === "cancelled") return existing;
        }
        const message = err instanceof Error ? err.message : String(err);
        return this.#finishTaskFailed(record.taskId, input, message);
      });
      this.#inflightJobs.set(taskId, jobPromise);
      void jobPromise.finally(() => {
        this.#inflightJobs.delete(taskId);
        this.#inflightControllers.delete(taskId);
      });

      return record;
    });
  }

  async cancelTask(
    agentId: string,
    taskId: string,
    locale?: string | null,
  ): Promise<LoomMediaTaskRecord | null> {
    await this.#loadTasks();
    const existing = this.#tasks.get(taskId);
    if (!existing || existing.agentId !== agentId) return null;
    if (
      existing.status === "done" ||
      existing.status === "failed" ||
      existing.status === "cancelled"
    ) {
      return existing;
    }
    const controller = this.#inflightControllers.get(taskId);
    controller?.abort();
    const cancelReason = pickLoomText(locale, "已取消生成", "Generation cancelled");
    const cancelled: LoomMediaTaskRecord = {
      ...existing,
      status: "cancelled",
      updatedAt: new Date().toISOString(),
      error: cancelReason,
      ...(existing.canvasDelivery
        ? {
            canvasDelivery: {
              ...existing.canvasDelivery,
              status: "failed",
              error: cancelReason,
            },
          }
        : {}),
    };
    await this.#putTask(cancelled);
    if (existing.surface === "video" && existing.canvasDelivery?.nodeId) {
      await this.#markCanvasVideoNodeFailed(
        existing.agentId,
        existing.projectId,
        taskId,
        existing.canvasDelivery.nodeId,
        cancelReason,
      );
    } else if (existing.surface === "music" && existing.canvasDelivery?.nodeId) {
      await this.#markCanvasAudioNodeFailed(
        existing.agentId,
        existing.projectId,
        taskId,
        existing.canvasDelivery.nodeId,
        cancelReason,
        true,
      );
    }
    return cancelled;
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
      locale?: string | null;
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
    const settledCutoutTaskIds = new Set<string>();
    const removedGhostIds = new Set<string>();
    const firstPassImages: LoomCanvasRecord[] = [];
    for (const img of images) {
      const id = typeof img.id === "string" ? img.id : "";
      if (img.status !== "generating" || (id && activeCardIds?.has(id))) {
        firstPassImages.push(img);
        continue;
      }

      const taskId = typeof img.taskId === "string" ? img.taskId : "";
      const imgCutoutTaskId = typeof img.cutoutTaskId === "string" ? img.cutoutTaskId : "";
      const task = taskId ? this.#resolveTaskForAgent(agentId, taskId) : undefined;
      if (
        (taskId && this.#inflightJobs.has(taskId)) ||
        (task && this.#inflightJobs.has(task.taskId))
      ) {
        firstPassImages.push(img);
        continue;
      }
      const recordSettledTask = () => {
        if (taskId) settledCutoutTaskIds.add(taskId);
        if (imgCutoutTaskId) settledCutoutTaskIds.add(imgCutoutTaskId);
        if (task?.taskId) settledCutoutTaskIds.add(task.taskId);
        if (task?.clientRequestId) settledCutoutTaskIds.add(`canvas-${task.clientRequestId}`);
      };
      if (task) {
        if (task.status === "queued" || task.status === "running") {
          if (
            this.#inflightJobs.has(task.taskId) ||
            isProcessAlive(this.#taskOwnerPids.get(task.taskId))
          ) {
            firstPassImages.push(img);
            continue;
          }
        }
        if (task.status === "done" && task.file?.name) {
          imagesChanged = true;
          recordSettledTask();
          const nextImg: LoomCanvasRecord = {
            ...img,
            path: task.file.name,
            src: buildLoomFileUrl(agentId, task.file.name),
            status: "ready",
          };
          delete nextImg.error;
          delete nextImg.generatingStartedAt;
          delete nextImg.cutoutTaskId;
          firstPassImages.push(nextImg);
          continue;
        }
        if (
          task.status === "failed" ||
          task.status === "interrupted" ||
          task.status === "cancelled"
        ) {
          imagesChanged = true;
          recordSettledTask();
          const nextImg: LoomCanvasRecord = {
            ...img,
            status: "failed",
            error:
              task.error && task.error !== STARTUP_INTERRUPTED_ERROR_ZH
                ? task.error
                : pickLoomText(
                    options?.locale,
                    task.error === STARTUP_INTERRUPTED_ERROR_ZH
                      ? STARTUP_INTERRUPTED_ERROR_ZH
                      : "上次生图任务已中断，请重新生成",
                    task.error === STARTUP_INTERRUPTED_ERROR_ZH
                      ? STARTUP_INTERRUPTED_ERROR_EN
                      : "Previous image generation task was interrupted; please regenerate",
                  ),
          };
          delete nextImg.generatingStartedAt;
          delete nextImg.cutoutTaskId;
          firstPassImages.push(nextImg);
          continue;
        }
      }

      const startedAt = typeof img.generatingStartedAt === "number" ? img.generatingStartedAt : 0;
      if (options?.isStartupRecovery || !startedAt || now - startedAt >= imageStaleAfterMs) {
        imagesChanged = true;
        recordSettledTask();
        const hasPath = typeof img.path === "string" && img.path.trim().length > 0;
        if (!taskId && !imgCutoutTaskId && !hasPath) {
          if (id) removedGhostIds.add(id);
          continue;
        }
        const nextImg: LoomCanvasRecord = {
          ...img,
          status: "failed",
          error: pickLoomText(
            options?.locale,
            "上次生图任务已中断，请重新生成",
            "Previous image generation task was interrupted; please regenerate",
          ),
        };
        delete nextImg.generatingStartedAt;
        delete nextImg.cutoutTaskId;
        firstPassImages.push(nextImg);
        continue;
      }

      firstPassImages.push(img);
    }

    // Pass 2: heal stale or orphaned `cutoutTaskId` markers on source images and settled derivatives.
    // A `status: "ready"` source image is skipped by Pass 1 above; without this sweep, any server
    // restart, interrupted task, or deleted cutout derivative permanently locks the source's Cutout button.
    const activeCutoutSourceIds = new Set<string>();
    const activeCutoutTaskIds = new Set<string>();
    for (const img of firstPassImages) {
      if (img.status !== "generating") continue;
      if (
        img.assetKind === "cutout" &&
        typeof img.cutoutSourceImageId === "string" &&
        img.cutoutSourceImageId
      ) {
        activeCutoutSourceIds.add(img.cutoutSourceImageId);
      }
      if (typeof img.taskId === "string" && img.taskId) activeCutoutTaskIds.add(img.taskId);
      if (typeof img.cutoutTaskId === "string" && img.cutoutTaskId) {
        activeCutoutTaskIds.add(img.cutoutTaskId);
      }
    }

    const nextImages = firstPassImages.map((img) => {
      const cutoutTaskId = typeof img.cutoutTaskId === "string" ? img.cutoutTaskId.trim() : "";
      if (!cutoutTaskId || img.status === "generating") {
        return img;
      }
      const id = typeof img.id === "string" ? img.id : "";
      if (img.assetKind === "cutout") {
        imagesChanged = true;
        const nextImg = { ...img };
        delete nextImg.cutoutTaskId;
        return nextImg;
      }
      const cutoutTask = this.#resolveTaskForAgent(agentId, cutoutTaskId);
      const isTaskLive = Boolean(
        this.#inflightJobs.has(cutoutTaskId) ||
          (cutoutTask && this.#inflightJobs.has(cutoutTask.taskId)) ||
          (cutoutTask &&
            (cutoutTask.status === "queued" || cutoutTask.status === "running") &&
            isProcessAlive(this.#taskOwnerPids.get(cutoutTask.taskId))),
      );
      const isTaskTerminal = Boolean(
        cutoutTask &&
          (cutoutTask.status === "done" ||
            cutoutTask.status === "failed" ||
            cutoutTask.status === "interrupted" ||
            cutoutTask.status === "cancelled"),
      );
      const hasActiveDerivative = Boolean(
        (id && activeCutoutSourceIds.has(id)) ||
          activeCutoutTaskIds.has(cutoutTaskId) ||
          (cutoutTask && activeCutoutTaskIds.has(cutoutTask.taskId)),
      );
      const shouldClear =
        isTaskTerminal ||
        settledCutoutTaskIds.has(cutoutTaskId) ||
        (!isTaskLive && !hasActiveDerivative) ||
        Boolean(options?.isStartupRecovery && !isTaskLive);
      if (!shouldClear) {
        return img;
      }
      imagesChanged = true;
      const nextImg = { ...img };
      delete nextImg.cutoutTaskId;
      return nextImg;
    });

    let basicChanged = false;
    const nextBasicNodes = basicNodes.map((node) => {
      if (node.kind !== "video") return node;
      const id = typeof node.id === "string" ? node.id : "";
      if (id && activeCardIds?.has(id)) return node;

      const prevVideoTask = isDynamicRecord(node.videoTask)
        ? (node.videoTask as LoomCanvasRecord)
        : null;
      const isGenerating = node.status === "generating" || prevVideoTask?.status === "running";
      if (!isGenerating) return node;

      const vidTaskId = typeof prevVideoTask?.id === "string" ? prevVideoTask.id : "";
      const task = vidTaskId ? this.#resolveTaskForAgent(agentId, vidTaskId) : undefined;
      if (
        (vidTaskId && this.#inflightJobs.has(vidTaskId)) ||
        (task && this.#inflightJobs.has(task.taskId))
      ) {
        return node;
      }
      if (task) {
        if (
          (task.status === "queued" || task.status === "running") &&
          (this.#inflightJobs.has(task.taskId) ||
            isProcessAlive(this.#taskOwnerPids.get(task.taskId)))
        ) {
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
        if (task.status === "cancelled") {
          basicChanged = true;
          const hasExistingResult =
            (Array.isArray(node.videoResults) && node.videoResults.length > 0) ||
            (typeof node.projectFilePath === "string" && node.projectFilePath.trim().length > 0);
          return {
            ...node,
            status: hasExistingResult ? "done" : "idle",
            ...(prevVideoTask
              ? {
                  videoTask: {
                    ...prevVideoTask,
                    status: "cancelled",
                    error:
                      task.error ||
                      pickLoomText(options?.locale, "视频生成已取消", "Video generation cancelled"),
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
                    error:
                      task.error ||
                      pickLoomText(
                        options?.locale,
                        "上次视频生成任务已中断，请重新生成",
                        "Previous video generation task was interrupted; please regenerate",
                      ),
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
            error: pickLoomText(
              options?.locale,
              "上次视频生成任务已中断，请重新生成",
              "Previous video generation task was interrupted; please regenerate",
            ),
          },
        };
      }

      return node;
    });

    if (!imagesChanged && !basicChanged) return false;

    const existingEdges = asLoomList(state.workbenchEdges);
    const nextEdges =
      removedGhostIds.size > 0
        ? existingEdges.filter((edge) => {
            const src = typeof edge.source === "string" ? edge.source : "";
            const dst = typeof edge.target === "string" ? edge.target : "";
            return !removedGhostIds.has(src) && !removedGhostIds.has(dst);
          })
        : existingEdges;
    const edgesChanged = removedGhostIds.size > 0 && nextEdges.length !== existingEdges.length;

    const changes: LoomCanvasRecord = {
      ...(imagesChanged ? { workbenchImages: nextImages } : {}),
      ...(basicChanged ? { workbenchBasicNodes: nextBasicNodes } : {}),
      ...(edgesChanged ? { workbenchEdges: nextEdges } : {}),
    };
    const base: LoomCanvasRecord = {
      ...(imagesChanged && state.workbenchImages !== undefined
        ? { workbenchImages: state.workbenchImages }
        : {}),
      ...(basicChanged && state.workbenchBasicNodes !== undefined
        ? { workbenchBasicNodes: state.workbenchBasicNodes }
        : {}),
      ...(edgesChanged && state.workbenchEdges !== undefined
        ? { workbenchEdges: state.workbenchEdges }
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

  async waitForTask(
    taskId: string,
    timeoutMs?: number,
    locale?: string | null,
  ): Promise<LoomMediaTaskRecord> {
    const existing = this.#tasks.get(taskId);
    if (existing?.status === "cancelled") {
      return existing;
    }
    const resolvedTimeout =
      timeoutMs ??
      (existing?.surface === "video" ? BRIDGE_VIDEO_TIMEOUT_MS : BRIDGE_GENERATE_TIMEOUT_MS);
    const inflight = this.#inflightJobs.get(taskId);
    if (inflight) {
      if (timeoutMs === 0 || timeoutMs === Number.POSITIVE_INFINITY) {
        return await inflight;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          inflight,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    existing?.surface === "video"
                      ? pickLoomText(locale, "视频生成等待超时", "Video generation timed out")
                      : existing?.surface === "music"
                        ? pickLoomText(locale, "音乐生成等待超时", "Music generation timed out")
                        : pickLoomText(locale, "图像生成等待超时", "Image generation timed out"),
                  ),
                ),
              resolvedTimeout,
            );
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    if (!existing) {
      throw new Error(pickLoomText(locale, `找不到任务 ${taskId}`, `Task not found: ${taskId}`));
    }
    return existing;
  }

  #defaultModelIdForSurface(surface: "image" | "video" | "music"): string | undefined {
    if (surface === "music") return this.#configStore.getDefaultMusicModel();
    if (surface === "video") return this.#configStore.getDefaultVideoModel();
    return this.#configStore.getDefaultImageModel();
  }

  #fallbackModelIdsForSurface(surface: "image" | "video" | "music"): readonly string[] {
    if (surface === "music") return this.#configStore.getFallbackMusicModels();
    if (surface === "video") return this.#configStore.getFallbackVideoModels();
    return this.#configStore.getFallbackImageModels();
  }

  #lookupModelSpec(
    explicitId: string,
    surface: "image" | "video" | "music",
  ): LoomMediaModelSpec | null {
    const canonical = canonicalizeLoomMediaModelId(explicitId);
    if (!canonical) return null;
    const found =
      surface === "music"
        ? findLoomMusicModel(canonical)
        : surface === "video"
          ? findLoomVideoModel(canonical)
          : findLoomImageModel(canonical);
    if (found) return found;

    if (
      isDynamicCustomMediaProviderId(canonical) &&
      getCustomMediaProviderModality(canonical) === surface
    ) {
      const creds = this.#configStore.resolveCredentials(canonical);
      const customLabel = this.#configStore.getProviderLabel(canonical);
      const dynamicModel = buildCustomMediaModelSpec(canonical, {
        ...(creds.model ? { modelName: creds.model } : {}),
        ...(customLabel ? { providerLabel: customLabel } : {}),
      });
      if (dynamicModel) return dynamicModel;
    }

    const defaultCaps =
      surface === "music"
        ? ["t2m", "vocal", "instrumental"]
        : surface === "video"
          ? ["t2v", "i2v"]
          : ["t2i", "i2i"];
    const allProviderSpecs: LoomMediaProviderSpec[] = [
      ...DESIGNPOD_MEDIA_PROVIDERS,
      ...this.#configStore
        .listDynamicCustomProviders()
        .map((entry) => buildCustomMediaProviderSpec(entry.id, entry.label))
        .filter((spec): spec is LoomMediaProviderSpec => Boolean(spec)),
    ];
    for (const spec of allProviderSpecs) {
      if (spec.transport !== "api" || !spec.capabilities.includes(surface)) continue;
      const creds = this.#configStore.resolveCredentials(spec.id);
      if (creds.model === canonical) {
        return {
          id: canonical,
          label: canonical,
          hint: canonical,
          provider: spec.id,
          transport: "api",
          caps: defaultCaps,
        };
      }
    }
    return null;
  }

  #modelSupportsRequest(
    spec: LoomMediaModelSpec,
    surface: "image" | "video" | "music",
    operation: "generate" | "edit" | "cutout" | undefined,
    hasReferenceImages: boolean,
    locale?: string | null,
    videoMode?: LoomMediaVideoMode,
  ): boolean {
    if (surface === "video") {
      const requiredMode = videoMode ?? (hasReferenceImages ? "i2v" : "t2v");
      if (requiredMode === "omni") return spec.caps.includes("omni");
      if (requiredMode === "firstlast") {
        return spec.caps.includes("firstlast") || spec.caps.includes("omni");
      }
      if (requiredMode === "i2v") {
        return (
          spec.caps.includes("i2v") || spec.caps.includes("firstlast") || spec.caps.includes("omni")
        );
      }
      return spec.caps.includes("t2v");
    }
    if (surface !== "image") return true;
    if (operation === "cutout") {
      return !cutoutCapabilityError(spec, locale);
    }
    if (hasReferenceImages) {
      return spec.imageCapabilities?.imageEdit === true || spec.caps.includes("i2i");
    }
    return true;
  }

  async #resolveModelChainForRequest(
    requestedModel?: string,
    surface: "image" | "video" | "music" = "image",
    operation?: "generate" | "edit" | "cutout",
    overrideFallbacks?: readonly string[],
    isSpaceOverrideDefault = false,
    locale?: string | null,
    hasReferenceImages = false,
    videoMode?: LoomMediaVideoMode,
    audioMode?: LoomMediaAudioMode,
  ): Promise<LoomMediaModelSpec[]> {
    const fallbackPool = [
      ...(overrideFallbacks ?? []),
      ...(isSpaceOverrideDefault || overrideFallbacks === undefined
        ? this.#fallbackModelIdsForSurface(surface)
        : []),
    ];

    let primary: LoomMediaModelSpec;
    if (isSpaceOverrideDefault && requestedModel) {
      const overrideSpec = this.#lookupModelSpec(
        canonicalizeLoomMediaModelId(requestedModel) ?? requestedModel,
        surface,
      );
      if (
        overrideSpec &&
        this.#modelSupportsRequest(
          overrideSpec,
          surface,
          operation,
          hasReferenceImages,
          locale,
          videoMode,
        ) &&
        (await this.#isModelReady(overrideSpec)) &&
        !this.#health.isDegraded(overrideSpec.provider)
      ) {
        primary = overrideSpec;
      } else {
        let readyFallback: LoomMediaModelSpec | null = null;
        for (const fbId of fallbackPool) {
          const spec = this.#lookupModelSpec(fbId, surface);
          if (!spec) continue;
          if (
            !this.#modelSupportsRequest(
              spec,
              surface,
              operation,
              hasReferenceImages,
              locale,
              videoMode,
            )
          ) {
            continue;
          }
          if (this.#health.isDegraded(spec.provider)) continue;
          if (await this.#isModelReady(spec)) {
            readyFallback = spec;
            break;
          }
        }
        primary =
          readyFallback ??
          (await this.#resolveModelForRequest(
            undefined,
            surface,
            locale,
            operation,
            hasReferenceImages,
            videoMode,
            audioMode,
          ));
      }
    } else {
      primary = await this.#resolveModelForRequest(
        requestedModel,
        surface,
        locale,
        operation,
        hasReferenceImages,
        videoMode,
        audioMode,
      );
    }

    if (surface === "image" && operation === "cutout") {
      const denial = cutoutCapabilityError(primary, locale);
      if (denial) {
        throw new Error(denial);
      }
    }
    await this.#assertProviderReady(primary, locale);

    const canonicalRequested = canonicalizeLoomMediaModelId(requestedModel);
    const defaultCanonical = canonicalizeLoomMediaModelId(this.#defaultModelIdForSurface(surface));
    const allowConfiguredFallbacks = !(
      !isSpaceOverrideDefault &&
      overrideFallbacks === undefined &&
      canonicalRequested &&
      canonicalRequested !== defaultCanonical
    );

    const chain: LoomMediaModelSpec[] = [primary];
    const seen = new Set<string>([primary.id]);

    if (allowConfiguredFallbacks) {
      for (const fbId of fallbackPool) {
        const spec = this.#lookupModelSpec(fbId, surface);
        if (!spec || seen.has(spec.id)) continue;
        if (
          !this.#modelSupportsRequest(
            spec,
            surface,
            operation,
            hasReferenceImages,
            locale,
            videoMode,
          )
        ) {
          continue;
        }
        if (this.#health.isDegraded(spec.provider)) continue;
        if (!(await this.#isModelReady(spec))) continue;
        seen.add(spec.id);
        chain.push(spec);
      }
    }

    // Zero-extra-cost same-capability CLI safety net: when an image model fails due to a
    // transient CLI/API error (auth, timeout, network, rate limit), automatically fall back to
    // any other healthy & ready local subscription CLI that supports the exact same capability.
    // Never silently incur paid API billing from a free CLI unless explicitly configured above.
    if (surface === "image") {
      const cliCatalog = getLoomMediaModelsCatalog().image.filter(
        (spec) => spec.transport === "cli",
      );
      for (const spec of cliCatalog) {
        if (seen.has(spec.id)) continue;
        if (!this.#modelSupportsRequest(spec, surface, operation, hasReferenceImages, locale)) {
          continue;
        }
        if (this.#health.isDegraded(spec.provider)) continue;
        if (!(await this.#isModelReady(spec))) continue;
        seen.add(spec.id);
        chain.push(spec);
      }
    }

    // Automatic multi-provider safety net for video requests when the caller did not pin one
    // specific model: append other healthy, ready video providers (1 per distinct provider,
    // prioritizing dedicated video providers before dual-use image proxies) so an HTTP 404 or
    // upstream outage on one provider seamlessly falls back to the next configured video provider.
    if (surface === "video" && allowConfiguredFallbacks) {
      const cliStatus = await this.#deps.probeCli(false);
      const seenProviders = new Set<string>(chain.map((s) => s.provider));
      const videoCatalog = this.#prioritizeVideoCandidates(
        this.getModels(locale).video ?? DESIGNPOD_VIDEO_MODELS,
      );
      for (const spec of videoCatalog) {
        if (seen.has(spec.id) || seenProviders.has(spec.provider)) continue;
        if (
          !this.#modelSupportsRequest(
            spec,
            surface,
            operation,
            hasReferenceImages,
            locale,
            videoMode,
          )
        ) {
          continue;
        }
        if (this.#health.isDegraded(spec.provider)) continue;
        const ready =
          (isLoomMediaCliProviderId(spec.provider) &&
            resolveCliStatusFromProbe(cliStatus, spec.provider).available) ||
          (spec.transport === "api" && (await this.#isModelReady(spec)));
        if (!ready) continue;
        seen.add(spec.id);
        seenProviders.add(spec.provider);
        chain.push(spec);
      }
    }

    return chain;
  }

  #prioritizeVideoCandidates(catalog: readonly LoomMediaModelSpec[]): LoomMediaModelSpec[] {
    // Dedicated video providers (including user-configured custom-video) rank ahead of dual-use
    // image-first providers (nanobanana/openai) during auto-selection so image-only proxies do
    // not hijack video tasks when a dedicated video endpoint is configured.
    const dualUseImageFirst = new Set(["nanobanana", "openai"]);
    const rank = (spec: LoomMediaModelSpec): number => {
      if (spec.transport === "cli") return 0;
      if (spec.provider === "custom-video" || spec.provider.startsWith("custom-video-")) return 1;
      if (!dualUseImageFirst.has(spec.provider)) return 2;
      return 3;
    };
    return [...catalog].sort((a, b) => rank(a) - rank(b));
  }

  async #resolveModelForRequest(
    requestedModel?: string,
    surface: "image" | "video" | "music" = "image",
    locale?: string | null,
    operation?: "generate" | "edit" | "cutout",
    hasReferenceImages = false,
    videoMode?: LoomMediaVideoMode,
    audioMode?: LoomMediaAudioMode,
  ): Promise<LoomMediaModelSpec> {
    const explicitId = canonicalizeLoomMediaModelId(requestedModel);
    if (explicitId) {
      const found = this.#lookupModelSpec(explicitId, surface);
      if (found) return found;
      throw new Error(
        surface === "music"
          ? pickLoomText(
              locale,
              `未知音乐模型：${requestedModel}`,
              `Unknown music model: ${requestedModel}`,
            )
          : surface === "video"
            ? pickLoomText(
                locale,
                `未知视频模型：${requestedModel}`,
                `Unknown video model: ${requestedModel}`,
              )
            : pickLoomText(
                locale,
                `未知生图模型：${requestedModel}`,
                `Unknown image model: ${requestedModel}`,
              ),
      );
    }

    const defaultId = canonicalizeLoomMediaModelId(this.#defaultModelIdForSurface(surface));
    if (defaultId) {
      const foundDefault = this.#lookupModelSpec(defaultId, surface);
      if (
        foundDefault &&
        this.#modelSupportsRequest(
          foundDefault,
          surface,
          operation,
          hasReferenceImages,
          locale,
          videoMode,
        ) &&
        !this.#health.isDegraded(foundDefault.provider) &&
        (await this.#isModelReady(foundDefault))
      ) {
        return foundDefault;
      }
    }

    for (const fallbackId of this.#fallbackModelIdsForSurface(surface)) {
      const foundFallback = this.#lookupModelSpec(fallbackId, surface);
      if (
        foundFallback &&
        this.#modelSupportsRequest(
          foundFallback,
          surface,
          operation,
          hasReferenceImages,
          locale,
          videoMode,
        ) &&
        !this.#health.isDegraded(foundFallback.provider) &&
        (await this.#isModelReady(foundFallback))
      ) {
        return foundFallback;
      }
    }

    if (surface === "music") {
      let degradedCandidate: LoomMediaModelSpec | null = null;
      const baseCatalog = this.getModels(locale).music ?? DESIGNPOD_MUSIC_MODELS;
      const musicCatalog =
        audioMode === "sfx" || audioMode === "music"
          ? rankMusicOrSfxModels(baseCatalog, audioMode)
          : baseCatalog;
      for (const candidate of musicCatalog) {
        if (!(await this.#isModelReady(candidate))) continue;
        if (!this.#health.isDegraded(candidate.provider)) return candidate;
        degradedCandidate ??= candidate;
      }
      if (degradedCandidate) return degradedCandidate;
      throw new Error(
        pickLoomText(
          locale,
          "当前没有可用的音乐生成渠道。请先在「服务商 → 音乐」配置 API Key。",
          "No music generation provider is available. Configure an API Key under Providers -> Music first.",
        ),
      );
    }

    if (surface === "video") {
      const cliStatus = await this.#deps.probeCli(false);
      let degradedCandidate: LoomMediaModelSpec | null = null;
      const videoCatalog = this.#prioritizeVideoCandidates(
        this.getModels(locale).video ?? DESIGNPOD_VIDEO_MODELS,
      );
      for (const candidate of videoCatalog) {
        if (
          !this.#modelSupportsRequest(
            candidate,
            surface,
            operation,
            hasReferenceImages,
            locale,
            videoMode,
          )
        ) {
          continue;
        }
        const ready =
          (isLoomMediaCliProviderId(candidate.provider) &&
            resolveCliStatusFromProbe(cliStatus, candidate.provider).available) ||
          (candidate.transport === "api" && (await this.#isModelReady(candidate)));
        if (!ready) continue;
        if (!this.#health.isDegraded(candidate.provider)) return candidate;
        degradedCandidate ??= candidate;
      }
      if (degradedCandidate) return degradedCandidate;
      throw new Error(
        pickLoomText(
          locale,
          "当前没有可用的视频生成渠道。请先在「服务商 → 视频」配置 API Key，或登录本机免密钥视频 CLI。",
          "No video generation provider is available. Configure an API Key under Providers -> Video or sign in to a local media CLI first.",
        ),
      );
    }

    const cliStatus = await this.#deps.probeCli(false);
    const catalog = this.getModels(locale).image;
    let degradedCandidate: LoomMediaModelSpec | null = null;
    for (const candidate of catalog) {
      if (!this.#modelSupportsRequest(candidate, surface, operation, hasReferenceImages, locale)) {
        continue;
      }
      const ready =
        (isLoomMediaCliProviderId(candidate.provider) &&
          resolveCliStatusFromProbe(cliStatus, candidate.provider).available) ||
        (candidate.transport === "api" && (await this.#isModelReady(candidate)));
      if (!ready) continue;
      if (!this.#health.isDegraded(candidate.provider)) return candidate;
      degradedCandidate ??= candidate;
    }
    if (degradedCandidate) return degradedCandidate;
    throw new Error(
      pickLoomText(
        locale,
        "当前没有可用的生图渠道。请先在「服务商 → 生图」配置 API Key，或登录本机免密钥生图 CLI。",
        "No image generation provider is available. Configure an API Key under Providers -> Image or sign in to a local media CLI first.",
      ),
    );
  }

  async #isModelReady(model: LoomMediaModelSpec): Promise<boolean> {
    if (isLoomMediaCliProviderId(model.provider)) {
      return resolveCliStatusFromProbe(await this.#deps.probeCli(false), model.provider).available;
    }
    const creds = this.#configStore.resolveCredentials(model.provider);
    const providerSpec = findLoomMediaProvider(model.provider);
    if (providerSpec?.authMode === "ak_sk") {
      return Boolean(creds.apiKey && creds.secretKey);
    }
    if (isCustomMediaProviderId(model.provider)) {
      return Boolean(creds.baseUrl && creds.model);
    }
    return Boolean(creds.apiKey);
  }

  async #assertProviderReady(model: LoomMediaModelSpec, locale?: string | null): Promise<void> {
    if (isLoomMediaCliProviderId(model.provider)) {
      const status = resolveCliStatusFromProbe(await this.#deps.probeCli(false), model.provider);
      if (!status.available) {
        const providerSpec = findLoomMediaProvider(model.provider);
        const label = providerSpec
          ? localizeMediaProvider(providerSpec, locale).label
          : model.provider;
        throw new Error(
          status.message ||
            pickLoomText(locale, `未检测到已就绪的 ${label}。`, `${label} is not ready.`),
        );
      }
      return;
    }
    const creds = this.#configStore.resolveCredentials(model.provider);
    const providerSpec = findLoomMediaProvider(model.provider);
    if (isCustomMediaProviderId(model.provider)) {
      if (!creds.baseUrl || !creds.model) {
        throw new Error(
          pickLoomText(
            locale,
            "请先在对应服务商设置页填写自定义 API 地址与模型名。",
            "Please enter a custom API Base URL and model name in provider settings first.",
          ),
        );
      }
      return;
    }
    const providerLabel = providerSpec
      ? localizeMediaProvider(providerSpec, locale).label
      : model.provider;
    if (providerSpec?.authMode === "ak_sk") {
      if (!creds.apiKey || !creds.secretKey) {
        throw new Error(
          pickLoomText(
            locale,
            `未完整配置 ${providerLabel} Access Key 与 Secret Key，请先在设置中补全后重试。`,
            `${providerLabel} Access Key and Secret Key are incomplete. Please complete them in settings and retry.`,
          ),
        );
      }
      return;
    }
    if (providerSpec?.credentialsRequired && !creds.apiKey) {
      throw new Error(
        pickLoomText(
          locale,
          `未配置 ${providerLabel} API Key，请先在对应服务商设置中填写后重试。`,
          `${providerLabel} API Key is not configured. Please enter it in provider settings and retry.`,
        ),
      );
    }
  }

  async #resolveReferenceImages(
    agentId: string,
    input: LoomMediaGenerateInput,
    locale?: string | null,
  ): Promise<{ files: ReferenceImageInput[]; paths: string[] }> {
    const rawPaths = [
      ...(input.image ? [input.image] : []),
      ...(Array.isArray(input.images) ? input.images : []),
    ].filter(
      (value, index, list) =>
        typeof value === "string" && value.trim() && list.indexOf(value) === index,
    );

    const files: ReferenceImageInput[] = [];
    const paths: string[] = [];
    for (const rawPath of rawPaths) {
      const cleanRel = sanitizeWorkspaceRelativePath(rawPath);
      if (!cleanRel) {
        throw new Error(
          pickLoomText(
            locale,
            `参考图路径越界或无效：${rawPath}`,
            `Reference image path is out of bounds or invalid: ${rawPath}`,
          ),
        );
      }
      const absPath = await this.#canvas.resolveSafeFilePath(agentId, cleanRel);
      const info = await stat(absPath).catch(() => null);
      if (!info?.isFile()) {
        throw new Error(
          pickLoomText(
            locale,
            `参考图文件不存在：${cleanRel}`,
            `Reference image file not found: ${cleanRel}`,
          ),
        );
      }
      let resolvedPath = absPath;
      let bytes: Buffer | null = null;
      let mime = MIME_BY_EXT[path.extname(cleanRel).toLowerCase()] ?? "image/png";

      if (info.size > REFERENCE_IMAGE_COMPRESS_THRESHOLD_BYTES) {
        const compressed = await compressOversizedReferenceImage(
          absPath,
          info.size,
          info.mtimeMs,
          REFERENCE_IMAGE_MAX_BYTES,
        );
        if (compressed) {
          resolvedPath = compressed.path;
          bytes = compressed.bytes;
          mime = compressed.mime;
        }
      }

      if (!bytes) {
        if (info.size > REFERENCE_IMAGE_MAX_BYTES) {
          throw new Error(
            pickLoomText(
              locale,
              `参考图超过 16 MB 限制且自动压缩失败：${cleanRel}`,
              `Reference image exceeds the 16 MB limit and could not be compressed: ${cleanRel}`,
            ),
          );
        }
        bytes = await readFile(absPath);
      }

      files.push({
        path: resolvedPath,
        mime,
        bytes,
        dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
      });
      paths.push(resolvedPath);
    }
    return { files, paths };
  }

  async #appendTaskProgress(
    taskId: string,
    input: LoomMediaGenerateInput,
    message: string,
  ): Promise<void> {
    const clean = message.trim();
    if (!clean) return;
    const current = this.#tasks.get(taskId);
    if (!current || (current.status !== "queued" && current.status !== "running")) return;
    const prevList = current.progress ?? [];
    if (prevList.at(-1) === clean) return;
    const nextProgress = [...prevList, clean].slice(-24);
    await this.#putTask({
      ...current,
      updatedAt: new Date().toISOString(),
      progress: nextProgress,
    });
    const afterPut = this.#tasks.get(taskId);
    if (!afterPut || (afterPut.status !== "queued" && afterPut.status !== "running")) return;
    if (input.canvasDelivery?.kind === "video") {
      await this.#patchCanvasVideoNodeProgress(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        nextProgress,
      );
    } else if (input.canvasDelivery?.kind === "audio") {
      await this.#patchCanvasAudioNodeProgress(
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
    candidateChain: readonly LoomMediaModelSpec[],
    requestedOutput: string,
    input: LoomMediaGenerateInput,
    surface: "image" | "video" | "music",
    locale?: string | null,
    signal?: AbortSignal,
  ): Promise<LoomMediaTaskRecord> {
    const { files: referenceImages, paths: referencePaths } = await this.#resolveReferenceImages(
      input.agentId,
      input,
      locale,
    );
    const imageUrls = [
      ...(input.imageUrl ? [input.imageUrl] : []),
      ...(Array.isArray(input.imageUrls) ? input.imageUrls : []),
    ].filter(
      (value, index, list) =>
        typeof value === "string" && value.trim() && list.indexOf(value) === index,
    );
    const prompt =
      input.prompt?.trim() ||
      (surface === "music"
        ? "A clean modern instrumental studio track."
        : surface === "video"
          ? "A short cinematic clip."
          : input.operation === "cutout"
            ? "Remove background cleanly"
            : "A high-quality visual design image.");

    const onProgress = (msg: string) => {
      if (signal?.aborted) return;
      void this.#appendTaskProgress(initial.taskId, input, msg);
    };
    const onProviderTaskId = (providerTaskId: string) => {
      if (signal?.aborted) return;
      const trimmed = providerTaskId.trim();
      if (!trimmed) return;
      const cur = this.#tasks.get(initial.taskId);
      if (
        !cur ||
        cur.providerTaskId === trimmed ||
        (cur.status !== "queued" && cur.status !== "running")
      ) {
        return;
      }
      void this.#putTask({
        ...cur,
        providerTaskId: trimmed,
        updatedAt: new Date().toISOString(),
      });
    };

    const renderWithModel = async (
      spec: LoomMediaModelSpec,
    ): Promise<{ bytes: Buffer; suggestedExt: string; providerNote: string }> => {
      if (surface === "music") {
        const credentials = this.#configStore.resolveCredentials(spec.provider);
        return await this.#deps.renderApiMusic({
          model: spec,
          credentials,
          prompt,
          length: input.length,
          onProgress,
          ...(locale != null ? { locale } : {}),
        });
      }
      if (surface === "video") {
        if (isLoomMediaCliProviderId(spec.provider)) {
          return await this.#deps.renderCliVideo(spec.provider, {
            prompt,
            videoMode: input.videoMode,
            aspect: input.aspect,
            resolution: input.resolution,
            length: input.length,
            referencePaths,
            onProgress,
          });
        }
        const credentials = this.#configStore.resolveCredentials(spec.provider);
        return await this.#deps.renderApiVideo({
          model: spec,
          credentials,
          prompt,
          videoMode: input.videoMode,
          aspect: input.aspect,
          resolution: input.resolution,
          length: input.length,
          ...(typeof input.generateAudio === "boolean"
            ? { generateAudio: input.generateAudio }
            : {}),
          referenceImages,
          imageUrls,
          referenceMedia: input.referenceMedia,
          onProgress,
          onProviderTaskId,
          ...(signal ? { signal } : {}),
          ...(locale != null ? { locale } : {}),
        });
      }
      if (isLoomMediaCliProviderId(spec.provider)) {
        return await this.#deps.renderCliImage(spec.provider, {
          prompt,
          aspect: input.aspect,
          resolution: input.resolution,
          operation: input.operation,
          referencePaths,
        });
      }
      const credentials = this.#configStore.resolveCredentials(spec.provider);
      return await this.#deps.renderApi({
        model: spec,
        credentials,
        prompt,
        aspect: input.aspect,
        resolution: input.resolution,
        quality: input.quality,
        operation: input.operation,
        referenceImages,
        ...(locale != null ? { locale } : {}),
      });
    };

    let activeModelSpec = candidateChain[0]!;
    let rendered: { bytes: Buffer; suggestedExt: string; providerNote: string } | null = null;
    let lastError: unknown;
    const primarySpec = candidateChain[0]!;

    for (let idx = 0; idx < candidateChain.length; idx += 1) {
      activeModelSpec = candidateChain[idx]!;
      if (idx > 0) {
        const current = this.#tasks.get(initial.taskId) ?? initial;
        await this.#putTask({
          ...current,
          model: activeModelSpec.id,
          provider: activeModelSpec.provider,
          updatedAt: new Date().toISOString(),
        });
      }
      if (signal?.aborted) {
        const existing = this.#tasks.get(initial.taskId);
        if (existing?.status === "cancelled") return existing;
        throw new Error(pickLoomText(locale, "已取消生成", "Generation cancelled"));
      }
      try {
        rendered = await renderWithModel(activeModelSpec);
        this.#health.recordSuccess(activeModelSpec.provider);
        break;
      } catch (err) {
        if (signal?.aborted) {
          const existing = this.#tasks.get(initial.taskId);
          if (existing?.status === "cancelled") return existing;
          throw err;
        }
        let finalErr: unknown = err;
        const firstErrMsg = err instanceof Error ? err.message : String(err);
        const firstErrKind = classifyMediaErrorKind(firstErrMsg);
        // When a user only has a single local CLI provider configured (no fallback chain),
        // retry once after a short backoff on transient network drops or 429 rate limits.
        // API providers already retry internally via `fetchWithRetry`.
        if (
          candidateChain.length === 1 &&
          isLoomMediaCliProviderId(activeModelSpec.provider) &&
          (firstErrKind === "network" || firstErrKind === "rate_limit")
        ) {
          await this.#appendTaskProgress(
            initial.taskId,
            input,
            pickLoomText(
              locale,
              "遇到临时网络或限流波动，正在自动重试一次…",
              "Temporary network or rate-limit hiccup, retrying once automatically…",
            ),
          );
          await new Promise((resolve) => setTimeout(resolve, process.env.VITEST ? 20 : 1_500));
          try {
            rendered = await renderWithModel(activeModelSpec);
            this.#health.recordSuccess(activeModelSpec.provider);
            break;
          } catch (retryErr) {
            finalErr = retryErr;
          }
        }
        lastError = finalErr;
        if (signal?.aborted || this.#tasks.get(initial.taskId)?.status === "cancelled") {
          break;
        }
        const errMsg = finalErr instanceof Error ? finalErr.message : String(finalErr);
        this.#health.recordFailure(activeModelSpec.provider, errMsg, Date.now(), locale);
        if (!shouldFallbackOnMediaError(errMsg)) {
          break;
        }
        if (idx + 1 < candidateChain.length) {
          const nextSpec = candidateChain[idx + 1]!;
          const activeLabel = localizeMediaModel(activeModelSpec, locale).label;
          const nextLabel = localizeMediaModel(nextSpec, locale).label;
          await this.#appendTaskProgress(
            initial.taskId,
            input,
            pickLoomText(
              locale,
              `${activeModelSpec.label} 执行失败，已切换至备选模型 ${nextSpec.label}（${errMsg}）`,
              `${activeLabel} failed, falling back to ${nextLabel} (${errMsg})`,
            ),
          );
        }
      }
    }

    if (signal?.aborted || this.#tasks.get(initial.taskId)?.status === "cancelled") {
      return (
        this.#tasks.get(initial.taskId) ?? {
          ...initial,
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }
      );
    }

    if (!rendered) {
      if (candidateChain.length > 1) {
        const tailMsg = lastError instanceof Error ? lastError.message : String(lastError);
        throw new Error(
          pickLoomText(
            locale,
            `${tailMsg}（已依次尝试 ${candidateChain.length} 个模型均失败）`,
            `${tailMsg} (tried ${candidateChain.length} models and all failed)`,
          ),
        );
      }
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    }

    const primaryLabel = localizeMediaModel(primarySpec, locale).label;
    const resolvedProviderNote =
      activeModelSpec.id !== primarySpec.id
        ? pickLoomText(
            locale,
            `${rendered.providerNote} · 自动回退自 ${primarySpec.label}`,
            `${rendered.providerNote} · auto-fallback from ${primaryLabel}`,
          )
        : rendered.providerNote;

    const finalPath = this.#applySuggestedExtension(requestedOutput, rendered.suggestedExt);
    const saved = await this.#canvas.writeFile({
      agentId: input.agentId,
      path: finalPath,
      base64: rendered.bytes.toString("base64"),
    });
    const size = surface === "image" ? imageSizeOfBytes(rendered.bytes) : null;
    const defaultMime =
      surface === "music" ? "audio/mpeg" : surface === "video" ? "video/mp4" : "image/png";
    const mime = MIME_BY_EXT[path.extname(saved.path).toLowerCase()] ?? defaultMime;

    if (signal?.aborted || this.#tasks.get(initial.taskId)?.status === "cancelled") {
      return (
        this.#tasks.get(initial.taskId) ?? {
          ...initial,
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }
      );
    }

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
          model: activeModelSpec.id,
          aspect: input.aspect ?? "16:9",
          length: input.length ?? 5,
          resolution: input.resolution ?? "720p",
          progress: latestProgress,
        },
        locale,
      );
    } else if (input.canvasDelivery?.kind === "audio") {
      const latestProgress = this.#tasks.get(initial.taskId)?.progress ?? initial.progress ?? [];
      const finalRouteReason: LoomMediaAudioRouteReason =
        activeModelSpec.id !== primarySpec.id
          ? "fallback_chain"
          : (initial.routeReason ?? "dedicated_music");
      deliveryError = await this.#deliverToCanvasAudioNode(
        input.agentId,
        input.projectId,
        initial.taskId,
        input.canvasDelivery.nodeId,
        saved.path,
        mime,
        {
          mode: initial.audioMode ?? "music",
          model: activeModelSpec.id,
          provider: activeModelSpec.provider,
          prompt: input.prompt,
          ...(typeof input.length === "number" && input.length > 0 ? { length: input.length } : {}),
          routeReason: finalRouteReason,
          routeSource: "music",
          progress: latestProgress,
        },
        locale,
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
        input.clientRequestId,
        locale,
      );
    }

    const latest = this.#tasks.get(initial.taskId) ?? initial;
    if (signal?.aborted || latest.status === "cancelled") {
      return latest;
    }
    const finalRouteReason: LoomMediaAudioRouteReason | undefined =
      surface === "music"
        ? activeModelSpec.id !== primarySpec.id
          ? "fallback_chain"
          : initial.routeReason
        : initial.routeReason;
    const completed: LoomMediaTaskRecord = {
      ...latest,
      model: activeModelSpec.id,
      provider: activeModelSpec.provider,
      ...(finalRouteReason ? { routeReason: finalRouteReason } : {}),
      status: deliveryError ? "failed" : "done",
      updatedAt: new Date().toISOString(),
      file: {
        name: saved.path,
        path: saved.path,
        mime,
        ...(size ? { width: size.width, height: size.height } : {}),
        bytes: rendered.bytes.length,
      },
      providerNote: resolvedProviderNote,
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
    clientRequestId?: string,
    locale?: string | null,
  ): Promise<string | undefined> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const baseImages = asLoomList(current.state.workbenchImages);
      const legacyTaskId = clientRequestId ? `canvas-${clientRequestId}` : null;
      const matchesTaskId = (value: unknown): boolean =>
        value === taskId || (legacyTaskId !== null && value === legacyTaskId);
      const target = baseImages.find((item) => item.id === nodeId);
      if (!target) {
        if (baseImages.some((item) => matchesTaskId(item.cutoutTaskId))) {
          const cleanedImages = baseImages.map((item) => {
            if (!matchesTaskId(item.cutoutTaskId)) return item;
            const rest = { ...item };
            delete rest.cutoutTaskId;
            return rest;
          });
          await this.#canvas
            .patchCanvasState({
              agentId,
              projectId,
              changes: { workbenchImages: cleanedImages },
              base: { workbenchImages: baseImages },
              expectedRevision: current.revision,
            })
            .catch(() => undefined);
        }
        return pickLoomText(
          locale,
          "画布目标卡片已被删除，生成图片已保存在项目文件中",
          "Target canvas card was deleted; the generated image was saved in project files",
        );
      }
      const fileUrl = buildLoomFileUrl(agentId, outputPath);
      const displaySize = resolveCanonicalImageCardSize({ naturalWidth, naturalHeight });
      const targetW = typeof target.width === "number" ? target.width : undefined;
      const targetH = typeof target.height === "number" ? target.height : undefined;
      const wasGeneratingOrEmpty =
        target.status === "generating" || typeof target.path !== "string" || !target.path;
      const shouldSyncSize =
        displaySize !== undefined &&
        (wasGeneratingOrEmpty ||
          isCanvasCardAspectMismatched(targetW, targetH, displaySize.width, displaySize.height));
      const nextPatch: LoomCanvasRecord = {
        path: outputPath,
        src: fileUrl,
        name: outputPath.split("/").at(-1) ?? outputPath,
        status: "ready",
        taskId,
        ...(naturalWidth ? { naturalWidth } : {}),
        ...(naturalHeight ? { naturalHeight } : {}),
        ...(shouldSyncSize ? { width: displaySize.width, height: displaySize.height } : {}),
      };
      const cleanTarget = buildUpdatedCanvasTarget(target, nextPatch, [
        "error",
        "sourceAsset",
        "cutoutTaskId",
        "replacementRequestId",
        "generatingStartedAt",
      ]);
      const nextImages = baseImages.map((item) => {
        if (item.id === nodeId) return cleanTarget;
        if (matchesTaskId(item.cutoutTaskId)) {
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
      return error instanceof Error
        ? error.message
        : pickLoomText(locale, "写入画布卡片失败", "Failed to write canvas card");
    }
  }

  async #markCanvasVideoNodeRunning(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    meta: {
      model: string;
      aspect: string;
      length: number;
      resolution: string;
      progress: readonly string[];
    },
  ): Promise<void> {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        if (!basicNodes.some((item) => item.id === nodeId)) return;
        const targetVideoSize = meta.aspect ? resolveVideoAspectSize(meta.aspect) : undefined;
        const nextNodes = basicNodes.map((item) => {
          if (item.id !== nodeId) return item;
          const prevW = typeof item.width === "number" ? item.width : undefined;
          const prevH = typeof item.height === "number" ? item.height : undefined;
          const shouldSyncSize =
            targetVideoSize !== undefined &&
            (item.status === "generating" ||
              typeof item.projectFilePath !== "string" ||
              !item.projectFilePath ||
              isCanvasCardAspectMismatched(
                prevW,
                prevH,
                targetVideoSize.width,
                targetVideoSize.height,
              ));
          return {
            ...item,
            ...(meta.aspect ? { videoAspect: meta.aspect } : {}),
            ...(shouldSyncSize
              ? { width: targetVideoSize.width, height: targetVideoSize.height }
              : {}),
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
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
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
    meta: {
      model: string;
      aspect: string;
      length: number;
      resolution: string;
      progress: readonly string[];
    },
    locale?: string | null,
  ): Promise<string | undefined> {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        const targetNode = basicNodes.find((item) => item.id === nodeId);
        if (!targetNode) {
          return pickLoomText(
            locale,
            "画布视频卡片已被删除，生成视频已保存在项目文件中",
            "Target canvas video card was deleted; the generated video was saved in project files",
          );
        }
        const rawExistingTask = targetNode.videoTask ?? null;
        const existingTask = isLoomCanvasRecord(rawExistingTask) ? rawExistingTask : undefined;
        if (
          typeof existingTask?.id === "string" &&
          existingTask.id.length > 0 &&
          existingTask.id !== taskId
        ) {
          // A newer task has taken ownership of this video card; do not clobber it.
          return undefined;
        }
        if (existingTask?.status === "cancelled") {
          return undefined;
        }
        const createdAt =
          typeof existingTask?.createdAt === "number" ? existingTask.createdAt : Date.now();
        const existingResults = asLoomList(targetNode.videoResults).filter(
          (entry) => entry.id !== taskId,
        );
        const newResult: LoomCanvasRecord = {
          id: taskId,
          path: outputPath,
          createdAt,
          model: meta.model,
          aspect: meta.aspect,
          length: meta.length,
          resolution: meta.resolution,
        };
        const targetVideoSize = meta.aspect ? resolveVideoAspectSize(meta.aspect) : undefined;
        const nextNodes = basicNodes.map((item) => {
          if (item.id !== nodeId) return item;
          const prevW = typeof item.width === "number" ? item.width : undefined;
          const prevH = typeof item.height === "number" ? item.height : undefined;
          const shouldSyncSize =
            targetVideoSize !== undefined &&
            (item.status === "generating" ||
              typeof item.projectFilePath !== "string" ||
              !item.projectFilePath ||
              isCanvasCardAspectMismatched(
                prevW,
                prevH,
                targetVideoSize.width,
                targetVideoSize.height,
              ));
          return {
            ...item,
            ...(meta.aspect ? { videoAspect: meta.aspect } : {}),
            ...(shouldSyncSize
              ? { width: targetVideoSize.width, height: targetVideoSize.height }
              : {}),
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
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return undefined;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
      return undefined;
    } catch (error) {
      return error instanceof Error
        ? error.message
        : pickLoomText(locale, "写入视频画布卡片失败", "Failed to write video canvas card");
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
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        const target = basicNodes.find((item) => item.id === nodeId);
        if (!target) return;
        const rawTargetTask = target.videoTask ?? null;
        const targetTask = isLoomCanvasRecord(rawTargetTask) ? rawTargetTask : undefined;
        if (
          typeof targetTask?.id === "string" &&
          targetTask.id.length > 0 &&
          targetTask.id !== taskId
        ) {
          return;
        }
        if (targetTask?.status === "cancelled") return;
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
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
    } catch {
      // Best-effort canvas state update on failure.
    }
  }

  async #executeSpeechJob(
    initial: LoomMediaTaskRecord,
    requestedOutput: string,
    input: LoomMediaGenerateInput,
    voiceId: string | undefined,
    requestedModel: string | undefined,
    locale: string | null | undefined,
    signal: AbortSignal,
  ): Promise<LoomMediaTaskRecord> {
    if (!this.#speechBridge) {
      throw new Error(
        pickLoomText(
          locale,
          "当前环境未接入语音合成服务。",
          "Speech synthesis bridge is not configured.",
        ),
      );
    }
    const text = input.prompt?.trim() ?? "";
    if (!text) {
      throw new Error(
        pickLoomText(locale, "请输入要合成的配音文案。", "Text is required for speech."),
      );
    }
    const synthesized = await this.#speechBridge.synthesize({
      text,
      ...(voiceId ? { voiceId } : {}),
      ...(requestedModel ? { requestedModel } : {}),
      ...(input.voiceInstruction ? { instruction: input.voiceInstruction } : {}),
      ...(locale != null ? { locale } : {}),
      signal,
      resolveMediaApiKey: (id) => this.#resolveSpeechMediaApiKey(id),
    });
    if (signal.aborted || this.#tasks.get(initial.taskId)?.status === "cancelled") {
      return (
        this.#tasks.get(initial.taskId) ?? {
          ...initial,
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }
      );
    }
    const finalPath = this.#applySuggestedExtension(requestedOutput, synthesized.suggestedExt);
    const saved = await this.#canvas.writeFile({
      agentId: input.agentId,
      path: finalPath,
      base64: synthesized.bytes.toString("base64"),
    });
    const mime =
      synthesized.mime || MIME_BY_EXT[path.extname(saved.path).toLowerCase()] || "audio/mpeg";
    if (signal.aborted || this.#tasks.get(initial.taskId)?.status === "cancelled") {
      return (
        this.#tasks.get(initial.taskId) ?? {
          ...initial,
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }
      );
    }

    let deliveryError: string | undefined;
    if (input.canvasDelivery?.kind === "audio") {
      const latestProgress = this.#tasks.get(initial.taskId)?.progress ?? initial.progress ?? [];
      deliveryError = await this.#deliverToCanvasAudioNode(
        input.agentId,
        input.projectId,
        initial.taskId,
        input.canvasDelivery.nodeId,
        saved.path,
        mime,
        {
          mode: "speech",
          model: synthesized.model,
          provider: synthesized.provider,
          prompt: input.prompt,
          voiceId: synthesized.voiceId ?? voiceId,
          routeReason: synthesized.routeReason,
          routeSource: synthesized.routeSource,
          progress: latestProgress,
        },
        locale,
      );
    }

    const latest = this.#tasks.get(initial.taskId) ?? initial;
    if (signal.aborted || latest.status === "cancelled") {
      return latest;
    }
    const completed: LoomMediaTaskRecord = {
      ...latest,
      model: synthesized.model,
      provider: synthesized.provider,
      ...(synthesized.voiceId || voiceId ? { voiceId: synthesized.voiceId ?? voiceId } : {}),
      routeReason: synthesized.routeReason,
      routeSource: synthesized.routeSource,
      status: deliveryError ? "failed" : "done",
      updatedAt: new Date().toISOString(),
      file: {
        name: saved.path,
        path: saved.path,
        mime,
        bytes: synthesized.bytes.length,
      },
      providerNote: synthesized.providerNote,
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

  async #markCanvasAudioNodeRunning(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    meta: {
      mode: LoomMediaAudioMode;
      model: string;
      provider: string;
      voiceId?: string | undefined;
      length?: number | undefined;
      routeReason?: LoomMediaAudioRouteReason | undefined;
      routeSource?: LoomMediaAudioRouteSource | undefined;
      progress: readonly string[];
    },
  ): Promise<void> {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        if (!basicNodes.some((item) => item.id === nodeId)) return;
        const nextNodes = basicNodes.map((item) => {
          if (item.id !== nodeId) return item;
          return {
            ...item,
            audioMode: meta.mode,
            ...(typeof meta.length === "number" ? { audioLength: meta.length } : {}),
            ...(meta.voiceId ? { audioVoiceId: meta.voiceId } : {}),
            audioTask: {
              id: taskId,
              status: "running",
              backendOwned: true,
              mode: meta.mode,
              model: meta.model,
              provider: meta.provider,
              ...(meta.voiceId ? { voiceId: meta.voiceId } : {}),
              ...(typeof meta.length === "number" ? { length: meta.length } : {}),
              ...(meta.routeReason ? { routeReason: meta.routeReason } : {}),
              ...(meta.routeSource ? { routeSource: meta.routeSource } : {}),
              createdAt: Date.now(),
              progress: [...meta.progress],
            },
          };
        });
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
    } catch {
      // Best-effort initial running status write.
    }
  }

  async #patchCanvasAudioNodeProgress(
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
      const targetTask = target?.audioTask ?? null;
      if (!target || !isLoomCanvasRecord(targetTask) || targetTask.id !== taskId) return;
      if (targetTask.status !== "running") return;
      const nextNodes = basicNodes.map((item) => {
        const itemTask = item.audioTask ?? null;
        if (item.id !== nodeId || !isLoomCanvasRecord(itemTask)) return item;
        return {
          ...item,
          audioTask: {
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

  async #deliverToCanvasAudioNode(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    outputPath: string,
    mime: string,
    meta: {
      mode: LoomMediaAudioMode;
      model: string;
      provider: string;
      prompt?: string | undefined;
      voiceId?: string | undefined;
      length?: number | undefined;
      routeReason?: LoomMediaAudioRouteReason | undefined;
      routeSource?: LoomMediaAudioRouteSource | undefined;
      progress: readonly string[];
    },
    locale?: string | null,
  ): Promise<string | undefined> {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        const targetNode = basicNodes.find((item) => item.id === nodeId);
        if (!targetNode) {
          return pickLoomText(
            locale,
            "画布音频卡片已被删除，生成音频已保存在项目文件中",
            "Target canvas audio card was deleted; the generated audio was saved in project files",
          );
        }
        const rawExistingTask = targetNode.audioTask ?? null;
        const existingTask = isLoomCanvasRecord(rawExistingTask) ? rawExistingTask : undefined;
        if (
          typeof existingTask?.id === "string" &&
          existingTask.id.length > 0 &&
          existingTask.id !== taskId
        ) {
          return undefined;
        }
        if (existingTask?.status === "cancelled") {
          return undefined;
        }
        const createdAt =
          typeof existingTask?.createdAt === "number" ? existingTask.createdAt : Date.now();
        const existingResults = asLoomList(targetNode.audioResults).filter(
          (entry) => entry.id !== taskId,
        );
        const trimmedPrompt = meta.prompt?.trim() ?? "";
        const newResult: LoomCanvasRecord = {
          id: taskId,
          path: outputPath,
          mime,
          createdAt,
          mode: meta.mode,
          model: meta.model,
          provider: meta.provider,
          ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
          ...(meta.voiceId ? { voiceId: meta.voiceId } : {}),
          ...(typeof meta.length === "number" ? { length: meta.length } : {}),
          ...(meta.routeReason ? { routeReason: meta.routeReason } : {}),
          ...(meta.routeSource ? { routeSource: meta.routeSource } : {}),
        };
        const nextNodes = basicNodes.map((item) => {
          if (item.id !== nodeId) return item;
          const rest = { ...item };
          delete rest.generation;
          return {
            ...rest,
            audioMode: meta.mode,
            projectFilePath: outputPath,
            sourceMime: mime,
            activeAudioResultId: taskId,
            audioResults: [...existingResults, newResult],
            audioTask: {
              id: taskId,
              status: "done",
              backendOwned: true,
              mode: meta.mode,
              path: outputPath,
              model: meta.model,
              provider: meta.provider,
              ...(meta.voiceId ? { voiceId: meta.voiceId } : {}),
              ...(typeof meta.length === "number" ? { length: meta.length } : {}),
              ...(meta.routeReason ? { routeReason: meta.routeReason } : {}),
              ...(meta.routeSource ? { routeSource: meta.routeSource } : {}),
              createdAt,
              progress: [...meta.progress],
            },
          };
        });
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return undefined;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
      return undefined;
    } catch (error) {
      return error instanceof Error
        ? error.message
        : pickLoomText(locale, "写入音频画布卡片失败", "Failed to write audio canvas card");
    }
  }

  async #markCanvasAudioNodeFailed(
    agentId: string,
    projectId: string | undefined,
    taskId: string,
    nodeId: string,
    message: string,
    cancelled = false,
  ): Promise<void> {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await this.#canvas.getCanvasState(agentId, projectId);
        const basicNodes = asLoomList(current.state.workbenchBasicNodes);
        const target = basicNodes.find((item) => item.id === nodeId);
        if (!target) return;
        const rawTargetTask = target.audioTask ?? null;
        const targetTask = isLoomCanvasRecord(rawTargetTask) ? rawTargetTask : undefined;
        if (
          typeof targetTask?.id === "string" &&
          targetTask.id.length > 0 &&
          targetTask.id !== taskId
        ) {
          return;
        }
        if (!cancelled && targetTask?.status === "cancelled") return;
        const nextNodes = basicNodes.map((item) => {
          if (item.id !== nodeId) return item;
          const rawPrevTask = item.audioTask ?? null;
          const prevTask = isLoomCanvasRecord(rawPrevTask) ? rawPrevTask : {};
          return {
            ...item,
            audioTask: {
              ...prevTask,
              id: taskId,
              status: cancelled ? "cancelled" : "failed",
              backendOwned: true,
              error: message,
            },
          };
        });
        try {
          await this.#canvas.patchCanvasState({
            agentId,
            projectId,
            changes: { workbenchBasicNodes: nextNodes },
            base: { workbenchBasicNodes: basicNodes },
            expectedRevision: current.revision,
          });
          return;
        } catch (patchErr) {
          const isRevisionConflict =
            patchErr instanceof Error && /revision|conflict|409/i.test(patchErr.message);
          if (!isRevisionConflict || attempt === 2) throw patchErr;
        }
      }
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
    if (existing?.status === "cancelled") {
      return existing;
    }
    if (input.canvasDelivery?.kind === "video") {
      await this.#markCanvasVideoNodeFailed(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        message,
      );
    } else if (input.canvasDelivery?.kind === "audio") {
      await this.#markCanvasAudioNodeFailed(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        message,
      );
    } else if (input.canvasDelivery) {
      await this.#markCanvasNodeFailed(
        input.agentId,
        input.projectId,
        taskId,
        input.canvasDelivery.nodeId,
        message,
        input.clientRequestId,
      );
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
    clientRequestId?: string,
  ): Promise<void> {
    try {
      const current = await this.#canvas.getCanvasState(agentId, projectId);
      const baseImages = asLoomList(current.state.workbenchImages);
      const legacyTaskId = clientRequestId ? `canvas-${clientRequestId}` : null;
      const matchesTaskId = (value: unknown): boolean =>
        value === taskId || (legacyTaskId !== null && value === legacyTaskId);
      const hasTarget = baseImages.some((item) => item.id === nodeId);
      const hasMatchingCutoutSource = baseImages.some((item) => matchesTaskId(item.cutoutTaskId));
      if (!hasTarget && !hasMatchingCutoutSource) return;
      const nextImages = baseImages.map((item) => {
        if (item.id === nodeId) {
          const next: LoomCanvasRecord = {
            ...item,
            taskId,
            status: item.path ? (item.status ?? "ready") : "failed",
            error: message,
          };
          delete next.cutoutTaskId;
          delete next.generatingStartedAt;
          return next;
        }
        if (matchesTaskId(item.cutoutTaskId)) {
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
    const instances = asLoomList(current.state.workbenchInstances);
    const organizationGroups = asLoomList(current.state.workbenchOrganizationGroups);
    const imageGroups = asLoomList(current.state.workbenchImageGroups);
    const edges = asLoomList(current.state.workbenchEdges);
    const displaySize = estimateCanvasImageDisplaySize(naturalWidth, naturalHeight);
    const { x, y } = computeCreationZonePlacement(
      { basicNodes, images: baseImages, instances, organizationGroups, imageGroups, edges },
      displaySize,
      {
        artifactGroup: "image",
        viewport: extractCanvasViewportHint(current.state.workbenchViewport),
      },
    );
    const cardId = `image-${randomUUID().slice(0, 8)}`;
    const width = displaySize.width;
    const height = displaySize.height;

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
    const instances = asLoomList(current.state.workbenchInstances);
    const organizationGroups = asLoomList(current.state.workbenchOrganizationGroups);
    const imageGroups = asLoomList(current.state.workbenchImageGroups);
    const edges = asLoomList(current.state.workbenchEdges);
    const aspect = task.aspect ?? "16:9";
    const { width, height } = resolveVideoAspectSize(aspect);
    const { x, y } = computeCreationZonePlacement(
      { basicNodes, images: baseImages, instances, organizationGroups, imageGroups, edges },
      { width, height },
      {
        artifactGroup: "video",
        viewport: extractCanvasViewportHint(current.state.workbenchViewport),
      },
    );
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

  async #mergeTasksFromDiskLocked(recoverOrphans: boolean): Promise<{
    dirty: boolean;
    affectedTargets: Map<string, { agentId: string; projectId?: string }>;
  }> {
    const affectedTargets = new Map<string, { agentId: string; projectId?: string }>();
    let dirty = false;
    try {
      const fileStat = await stat(this.#tasksPath).catch(() => null);
      if (!fileStat) {
        this.#tasksFileMtimeMs = null;
        return { dirty: false, affectedTargets };
      }
      if (this.#tasksLoaded && !recoverOrphans && fileStat.mtimeMs === this.#tasksFileMtimeMs) {
        return { dirty: false, affectedTargets };
      }
      const raw = await readFile(this.#tasksPath, "utf8");
      const parsed = JSON.parse(raw);
      if (isDynamicRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.tasks)) {
        for (const rawTask of parsed.tasks) {
          const task = parsePersistedTaskRecord(rawTask);
          if (!task) continue;
          const ownerPid =
            isDynamicRecord(rawTask) && typeof rawTask.ownerPid === "number"
              ? rawTask.ownerPid
              : undefined;
          // Never overwrite an active task currently running inside THIS process with stale disk state.
          if (this.#inflightJobs.has(task.taskId)) continue;
          const existing = this.#tasks.get(task.taskId);
          if (existing && Date.parse(existing.updatedAt) > Date.parse(task.updatedAt)) {
            continue;
          }
          if (ownerPid) this.#taskOwnerPids.set(task.taskId, ownerPid);
          if (
            recoverOrphans &&
            (task.status === "queued" || task.status === "running") &&
            (!ownerPid || !isProcessAlive(ownerPid))
          ) {
            dirty = true;
            const interruptedError = task.error ?? STARTUP_INTERRUPTED_ERROR_ZH;
            this.#tasks.set(task.taskId, {
              ...task,
              status: "interrupted",
              updatedAt: new Date().toISOString(),
              error: interruptedError,
              ...(task.canvasDelivery
                ? {
                    canvasDelivery: {
                      ...task.canvasDelivery,
                      status: "failed" as const,
                      error: interruptedError,
                    },
                  }
                : {}),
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
      }
      this.#tasksFileMtimeMs = fileStat.mtimeMs;
    } catch (error) {
      if (!isMissingFileError(error) && !this.#tasksLoaded) {
        this.#tasks.clear();
      }
    }
    return { dirty, affectedTargets };
  }

  async #loadTasks(): Promise<void> {
    const initialLoad = !this.#tasksLoaded;
    let affectedTargets = new Map<string, { agentId: string; projectId?: string }>();
    await this.#withTasksLock(async () => {
      await withAdvisoryFileLock(`${this.#tasksPath}.lock`, async () => {
        const res = await this.#mergeTasksFromDiskLocked(initialLoad);
        affectedTargets = res.affectedTargets;
        if (res.dirty) await this.#persistTasksUnlocked();
        if (initialLoad) {
          this.#health.seedFromTasks(this.#tasks.values());
        }
        this.#tasksLoaded = true;
      });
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
      await withAdvisoryFileLock(`${this.#tasksPath}.lock`, async () => {
        await this.#mergeTasksFromDiskLocked(false);
        this.#tasks.set(task.taskId, task);
        this.#taskOwnerPids.set(task.taskId, process.pid);
        while (this.#tasks.size > MAX_PERSISTED_TASKS) {
          const oldestKey = this.#tasks.keys().next().value;
          if (!oldestKey) break;
          this.#tasks.delete(oldestKey);
          this.#taskOwnerPids.delete(oldestKey);
        }
        await this.#persistTasksUnlocked();
      });
    });
  }

  async #persistTasksUnlocked(): Promise<void> {
    await mkdir(dirname(this.#tasksPath), { recursive: true });
    const payload: PersistedTasksFile = {
      version: 1,
      tasks: [...this.#tasks.values()].map((t) => {
        const pid = this.#taskOwnerPids.get(t.taskId);
        return pid ? { ...t, ownerPid: pid } : t;
      }),
    };
    await writeFileAtomically(this.#tasksPath, `${JSON.stringify(payload, null, 2)}\n`, {
      createDirectory: true,
    });
    const st = await stat(this.#tasksPath).catch(() => null);
    this.#tasksFileMtimeMs = st?.mtimeMs ?? null;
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
      throw new Error("Could not bind ODB media loopback bridge");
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

  async ensureAgentTools(
    agents: ReadonlyArray<{ id: string; workspacePath: string }>,
  ): Promise<void> {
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
      const locale = resolveRequestLocale(req.headers);

      if (method === "GET" && urlPath === "/models") {
        const catalog = this.getModels(locale);
        const config = await this.getConfig(false);
        const availableModels = catalog.image.filter(
          (model) => config.providers[model.provider]?.configured === true,
        );
        const availableVideoModels = catalog.video.filter(
          (model) => config.providers[model.provider]?.configured === true,
        );
        const availableMusicModels = (catalog.music ?? []).filter(
          (model) => config.providers[model.provider]?.configured === true,
        );
        sendJson(200, {
          ok: true,
          defaultImageModel: config.defaultImageModel ?? availableModels[0]?.id ?? null,
          fallbackImageModels: config.fallbackImageModels ?? [],
          availableModels,
          defaultVideoModel: config.defaultVideoModel ?? availableVideoModels[0]?.id ?? null,
          fallbackVideoModels: config.fallbackVideoModels ?? [],
          availableVideoModels,
          defaultMusicModel: config.defaultMusicModel ?? availableMusicModels[0]?.id ?? null,
          fallbackMusicModels: config.fallbackMusicModels ?? [],
          availableMusicModels,
          videoLengthsSec: catalog.videoLengthsSec ?? [3, 5, 8, 10, 15],
          musicLengthsSec: catalog.musicLengthsSec ?? [...DESIGNPOD_MUSIC_LENGTHS_SEC],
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
        const projectId =
          typeof parsed.projectId === "string" ? parsed.projectId.trim() : undefined;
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

        const resolveProjectIdByIdOrTitle = async (
          idHint: string,
          titleHint: string,
        ): Promise<string> => {
          if (idHint) return idHint;
          if (titleHint) {
            const listed = await this.#canvas.listProjects(agentId);
            const hit = listed.projects.find((item) => item.title.trim() === titleHint);
            if (hit) return hit.id;
          }
          return "";
        };

        if (action === "list") {
          const listed = await this.#canvas.listProjects(agentId, locale);
          sendJson(200, { ok: true, ...listed });
          return;
        }
        if (action === "create") {
          const project = await this.#canvas.createProject(agentId, rawTitle || undefined, locale);
          sendJson(200, { ok: true, project, activeProjectId: project.id });
          return;
        }
        if (action === "select") {
          const targetId = await resolveProjectIdByIdOrTitle(rawProjectId, rawTitle);
          if (!targetId) {
            sendJson(400, {
              ok: false,
              error: pickLoomText(
                locale,
                "找不到要切换的项目，请提供有效的 --project 或 --title",
                "Project to select was not found; provide a valid --project or --title",
              ),
            });
            return;
          }
          const listed = await this.#canvas.selectProject(agentId, targetId, locale);
          sendJson(200, { ok: true, ...listed });
          return;
        }
        if (action === "rename") {
          let targetId = rawProjectId;
          if (!targetId) {
            const listed = await this.#canvas.listProjects(agentId, locale);
            targetId = listed.activeProjectId;
          }
          if (!targetId || !rawTitle) {
            sendJson(400, {
              ok: false,
              error: pickLoomText(
                locale,
                "重命名项目需要提供 --title",
                "Renaming a project requires --title",
              ),
            });
            return;
          }
          const project = await this.#canvas.renameProject(agentId, targetId, rawTitle, locale);
          sendJson(200, { ok: true, project });
          return;
        }
        if (action === "delete") {
          const targetId = await resolveProjectIdByIdOrTitle(rawProjectId, rawTitle);
          if (!targetId) {
            sendJson(400, {
              ok: false,
              error: pickLoomText(
                locale,
                "找不到要删除的项目，请提供有效的 --project 或 --title",
                "Project to delete was not found; provide a valid --project or --title",
              ),
            });
            return;
          }
          const listed = await this.#canvas.deleteProject(agentId, targetId, locale);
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
        const surface =
          parsed.surface === "video"
            ? "video"
            : parsed.surface === "music"
              ? "music"
              : parsed.surface === "image"
                ? "image"
                : undefined;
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
                ...(typeof item.label === "string" && item.label.trim()
                  ? { label: item.label.trim() }
                  : {}),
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

        const accepted = await this.generate(genInput, locale);
        const finalTask = await this.waitForTask(accepted.taskId, undefined, locale);
        if (finalTask.status !== "done" || !finalTask.file) {
          sendJson(500, {
            ok: false,
            error:
              finalTask.error ||
              (finalTask.surface === "video"
                ? "Video generation failed"
                : "Image generation failed"),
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
                : (genInput.prompt ?? pickLoomText(locale, "生成视频", "Generated Video"));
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
                : (genInput.prompt ?? pickLoomText(locale, "生成图片", "Generated Image"));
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
