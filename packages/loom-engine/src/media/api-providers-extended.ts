import { createHmac } from "node:crypto";
import type {
  LoomMediaModelSpec,
  LoomMediaReferenceMediaItem,
  LoomMediaVideoMode,
} from "@designpod/canvas-contracts/ipc";
import {
  getBaseCustomMediaProviderId,
  isCustomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import type { DynamicRecord } from "../fs-utils.js";
import { isDynamicRecord } from "../fs-utils.js";
import { pickLoomText } from "../locale-utils.js";
import type { ResolvedProviderCredentials } from "./config-store.js";
import { sniffImageExt } from "./media-sniff.js";
import {
  assertSafeMediaDownloadUrl,
  headersForSameOrigin,
  readBoundedResponseBytes,
  safeFetchMedia,
} from "./media-url-guard.js";
import { resolveImageDimensions } from "./models.js";

export interface ReferenceImageInput {
  readonly path: string;
  readonly mime: string;
  readonly bytes: Buffer;
  readonly dataUrl: string;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ApiImageRenderRequest {
  readonly model: LoomMediaModelSpec;
  readonly credentials: ResolvedProviderCredentials;
  readonly prompt: string;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly quality?: string | undefined;
  readonly operation?: "cutout" | undefined;
  readonly referenceImages: readonly ReferenceImageInput[];
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly locale?: string | null | undefined;
}

export interface ApiImageRenderResult {
  readonly bytes: Buffer;
  readonly suggestedExt: string;
  readonly providerNote: string;
}

export interface ApiVideoRenderRequest {
  readonly model: LoomMediaModelSpec;
  readonly credentials: ResolvedProviderCredentials;
  readonly prompt: string;
  readonly videoMode?: LoomMediaVideoMode | undefined;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly length?: number | undefined;
  readonly generateAudio?: boolean | undefined;
  readonly referenceImages?: readonly ReferenceImageInput[] | undefined;
  readonly imageUrls?: readonly string[] | undefined;
  readonly referenceMedia?: readonly LoomMediaReferenceMediaItem[] | undefined;
  readonly onProgress?: ((message: string) => void) | undefined;
  readonly onProviderTaskId?: ((providerTaskId: string) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly maxPollMs?: number | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly locale?: string | null | undefined;
}

export interface ApiMusicRenderRequest {
  readonly model: LoomMediaModelSpec;
  readonly credentials: ResolvedProviderCredentials;
  readonly prompt: string;
  readonly length?: number | undefined;
  readonly onProgress?: ((message: string) => void) | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly maxPollMs?: number | undefined;
  readonly fetchImpl?: FetchLike | undefined;
  readonly locale?: string | null | undefined;
}

export const IMAGE_REQUEST_TIMEOUT_MS = 300_000;
export const VIDEO_REQUEST_TIMEOUT_MS = 300_000;
export const MUSIC_REQUEST_TIMEOUT_MS = 300_000;
export const DEFAULT_POLL_INTERVAL_MS = 4_000;
export const TEST_REQUEST_TIMEOUT_MS = 15_000;

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export { sniffImageExt };

export function sniffAudioExt(bytes: Buffer): ".mp3" | ".wav" | ".flac" | ".ogg" {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return ".wav";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  ) {
    return ".flac";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return ".ogg";
  }
  return ".mp3";
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export async function fetchWithRetry(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  maxAttempts = 3,
  locale?: string | null,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    init.signal?.throwIfAborted();
    try {
      const timeoutSignal = AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS);
      const response = await fetchImpl(url, {
        ...init,
        signal: init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal,
      });
      if (!isTransientStatus(response.status) || attempt === maxAttempts) {
        return response;
      }
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore stream cancellation errors when discarding retryable responses.
      }
    } catch (error) {
      lastError = error;
      if (
        attempt === maxAttempts ||
        init.signal?.aborted ||
        (error instanceof Error && error.name === "AbortError")
      )
        throw error;
    }
    await sleep(attempt * 1000, init.signal ?? undefined);
    init.signal?.throwIfAborted();
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(pickLoomText(locale, "请求失败", "Request failed"));
}

export function asRecordList(value: unknown): DynamicRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

export function asDynamicRecordField(
  record: DynamicRecord | undefined,
  key: string,
): DynamicRecord | undefined {
  if (!record) return undefined;
  const val = record[key];
  return isDynamicRecord(val) ? val : undefined;
}

export async function parseJsonResponse(
  resp: Response,
  tag: string,
  locale?: string | null,
): Promise<DynamicRecord> {
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`${tag} HTTP ${resp.status}: ${truncate(text, 240)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      pickLoomText(
        locale,
        `${tag} 返回非 JSON 内容：${truncate(text, 200)}`,
        `${tag} returned non-JSON content: ${truncate(text, 200)}`,
      ),
    );
  }
  if (!isDynamicRecord(parsed)) {
    throw new Error(
      pickLoomText(
        locale,
        `${tag} 返回非对象 JSON：${truncate(text, 200)}`,
        `${tag} returned non-object JSON: ${truncate(text, 200)}`,
      ),
    );
  }
  return parsed;
}

export async function downloadBinary(
  fetchImpl: FetchLike,
  url: string,
  tag: string,
  headers?: Record<string, string>,
  timeoutMs = VIDEO_REQUEST_TIMEOUT_MS,
  locale?: string | null,
  trustedCredentialOrigin?: string,
): Promise<Buffer> {
  if (url.startsWith("data:")) {
    const commaIdx = url.indexOf(",");
    if (commaIdx > 0) {
      const bytes = Buffer.from(url.slice(commaIdx + 1), "base64");
      if (bytes.length > 0) return bytes;
    }
  }
  const resp = await safeFetchMedia(fetchImpl, url, {
    headers,
    trustedCredentialOrigin,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    throw new Error(
      pickLoomText(
        locale,
        `${tag} 下载文件失败 (${resp.status})`,
        `${tag} file download failed (${resp.status})`,
      ),
    );
  }
  const bytes = await readBoundedResponseBytes(resp, tag);
  if (bytes.length === 0) {
    throw new Error(pickLoomText(locale, `${tag} 返回了空文件`, `${tag} returned an empty file`));
  }
  return bytes;
}

export function resolveVideoFrameSources(
  req: Pick<ApiVideoRenderRequest, "referenceImages" | "imageUrls">,
  maxCount = 2,
): string[] {
  const refUrls = (req.referenceImages ?? []).map((ref) => ref.dataUrl).filter(Boolean);
  if (refUrls.length > 0) return refUrls.slice(0, maxCount);
  return (req.imageUrls ?? [])
    .map((url) => url.trim())
    .filter(Boolean)
    .slice(0, maxCount);
}

export function usesGoogleKeyHeader(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

export function normalizeStandardAspect(aspect?: string, fallback = "16:9"): string {
  const allowed = new Set([
    "1:1",
    "2:3",
    "3:2",
    "3:4",
    "4:3",
    "4:5",
    "5:4",
    "9:16",
    "16:9",
    "21:9",
  ]);
  return aspect && allowed.has(aspect) ? aspect : fallback;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=+$/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/**
 * Signs an HS256 JWT token for Kling official API (`iss = AccessKey`, signed with `SecretKey`).
 */
export function signKlingJwt(
  accessKey: string,
  secretKey: string,
  nowSec = Math.floor(Date.now() / 1000),
  locale?: string | null,
): string {
  const ak = accessKey.trim();
  const sk = secretKey.trim();
  if (!ak || !sk) {
    throw new Error(
      pickLoomText(
        locale,
        "请同时填写可灵 Kling Access Key 与 Secret Key。",
        "Please provide both Kling Access Key and Secret Key.",
      ),
    );
  }
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      iss: ak,
      exp: nowSec + 1800,
      nbf: nowSec - 5,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const sig = toBase64Url(createHmac("sha256", sk).update(signingInput).digest());
  return `${signingInput}.${sig}`;
}

const GENERIC_CUSTOM_MODEL_IDS = new Set([
  "custom-image",
  "custom-video",
  "custom-music",
  "midjourney",
  "suno",
]);

/**
 * Keeps explicit catalog model selections (e.g. `fal/nano-banana-2`) intact instead of letting
 * a provider's optional custom-model override replace them. Only generic custom gateway
 * placeholders defer to `credentials.model`.
 */
export function resolveProviderWireModel(
  catalogModelId: string | undefined,
  customModel: string | undefined,
  fallbackModel: string,
): string {
  const catalogTrimmed = catalogModelId?.trim() ?? "";
  const customTrimmed = customModel?.trim() ?? "";
  if (
    catalogTrimmed &&
    !GENERIC_CUSTOM_MODEL_IDS.has(catalogTrimmed) &&
    !isCustomMediaProviderId(catalogTrimmed)
  ) {
    return catalogTrimmed;
  }
  return customTrimmed || fallbackModel;
}

export function normalizeSiliconFlowBaseUrl(baseUrl?: string): string {
  const clean = (baseUrl || "https://api.siliconflow.cn/v1").trim().replace(/\/+$/, "");
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
}

function stripVersionPathSuffix(baseUrl: string, suffix = "/v1"): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  return clean.endsWith(suffix) ? clean.slice(0, -suffix.length) : clean;
}

function firstStringUrl(val: unknown): string {
  if (typeof val === "string" && val.trim()) return val.trim();
  if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === "string" && item.trim()) return item.trim();
      if (isDynamicRecord(item) && typeof item.url === "string" && item.url.trim()) {
        return item.url.trim();
      }
    }
  }
  if (isDynamicRecord(val) && typeof val.url === "string" && val.url.trim()) {
    return val.url.trim();
  }
  return "";
}

async function pollLoop<T>(opts: {
  maxMs: number;
  pollIntervalMs: number;
  check: (elapsedSec: number) => Promise<T | null>;
  timeoutMessage: string;
  signal?: AbortSignal | undefined;
}): Promise<T> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < opts.maxMs) {
    if (opts.signal?.aborted) {
      throw new Error("Media generation cancelled.");
    }
    await sleep(opts.pollIntervalMs, opts.signal);
    if (opts.signal?.aborted) {
      throw new Error("Media generation cancelled.");
    }
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    const done = await opts.check(elapsedSec);
    if (done !== null) return done;
  }
  throw new Error(opts.timeoutMessage);
}

// --- FAL.ai (Image + Video + Music) ---

const FAL_MODEL_ENDPOINT_MAP: Readonly<Record<string, string>> = {
  "fal/flux-2-pro": "fal-ai/flux-2-pro",
  "fal/nano-banana-2": "fal-ai/nano-banana-2",
  "fal/gpt-image-2": "fal-ai/gpt-image-2",
  "fal/recraft-v3": "fal-ai/recraft-v3",
  "fal/ideogram-v3": "fal-ai/ideogram/v3",
  "fal/veo3.1": "fal-ai/veo3.1",
  "fal/kling-v3-pro": "fal-ai/kling-video/v3/pro/text-to-video",
  "fal/seedance-v1.5-pro": "fal-ai/bytedance/seedance/v1.5/pro/text-to-video",
  "fal/wan-2.6": "fal-ai/wan/v2.6/text-to-video",
  "fal/minimax-music": "fal-ai/minimax-music",
  "fal/ace-step": "fal-ai/ace-step",
  "fal/stable-audio": "fal-ai/stable-audio",
};

function resolveFalEndpoint(rawModel: string, hasImageInput: boolean): string {
  const trimmed = rawModel.trim();
  const mapped = FAL_MODEL_ENDPOINT_MAP[trimmed];
  if (mapped) {
    if (hasImageInput && mapped.endsWith("/text-to-video")) {
      return mapped.replace(/\/text-to-video$/, "/image-to-video");
    }
    return mapped;
  }
  return trimmed.startsWith("fal/") ? `fal-ai/${trimmed.slice("fal/".length)}` : trimmed;
}

async function runFalQueueTask(opts: {
  fetchImpl: FetchLike;
  apiKey: string;
  baseUrl: string;
  endpoint: string;
  input: Record<string, unknown>;
  pollIntervalMs: number;
  maxMs: number;
  onProgress?: ((message: string) => void) | undefined;
  locale?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<DynamicRecord> {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const headers = {
    authorization: `Key ${opts.apiKey}`,
    "content-type": "application/json",
  };
  const submitResp = await fetchWithRetry(
    fetchImplSafe(opts.fetchImpl),
    `${base}/${opts.endpoint.replace(/^\/+/, "")}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(opts.input),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    opts.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "fal", opts.locale);
  if (
    firstStringUrl(submitData.images) ||
    firstStringUrl(submitData.video) ||
    firstStringUrl(submitData.audio_file) ||
    firstStringUrl(submitData.audio)
  ) {
    return submitData;
  }
  const statusUrl = typeof submitData.status_url === "string" ? submitData.status_url : "";
  const responseUrl = typeof submitData.response_url === "string" ? submitData.response_url : "";
  const requestId = typeof submitData.request_id === "string" ? submitData.request_id : "";
  const resolvedStatusUrl =
    statusUrl ||
    (requestId ? `${base}/${opts.endpoint}/requests/${encodeURIComponent(requestId)}/status` : "");
  const resolvedResponseUrl =
    responseUrl ||
    (requestId ? `${base}/${opts.endpoint}/requests/${encodeURIComponent(requestId)}` : "");
  if (!resolvedStatusUrl || !resolvedResponseUrl) {
    throw new Error(
      pickLoomText(
        opts.locale,
        `FAL.ai 未返回队列查询地址 (${opts.endpoint})`,
        `FAL.ai did not return queue polling URLs (${opts.endpoint})`,
      ),
    );
  }

  const safeStatusUrl = assertSafeMediaDownloadUrl(resolvedStatusUrl).toString();
  const safeResponseUrl = assertSafeMediaDownloadUrl(resolvedResponseUrl).toString();
  const statusHeaders = headersForSameOrigin(safeStatusUrl, base, {
    authorization: `Key ${opts.apiKey}`,
  });
  const responseHeaders = headersForSameOrigin(safeResponseUrl, base, {
    authorization: `Key ${opts.apiKey}`,
  });

  opts.onProgress?.(
    pickLoomText(
      opts.locale,
      `FAL.ai 已接收任务 (${opts.endpoint})，排队生成中…`,
      `FAL.ai accepted job (${opts.endpoint}), queued…`,
    ),
  );
  return pollLoop({
    maxMs: opts.maxMs,
    pollIntervalMs: opts.pollIntervalMs,
    signal: opts.signal,
    timeoutMessage: pickLoomText(
      opts.locale,
      `FAL.ai 任务超时 (${opts.endpoint})`,
      `FAL.ai job timed out (${opts.endpoint})`,
    ),
    check: async (elapsedSec) => {
      const statusResp = await fetchWithRetry(
        opts.fetchImpl,
        safeStatusUrl,
        {
          method: "GET",
          ...(statusHeaders ? { headers: statusHeaders } : {}),
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        opts.locale,
      );
      const statusData = await parseJsonResponse(statusResp, "fal-status", opts.locale);
      const status = typeof statusData.status === "string" ? statusData.status.toUpperCase() : "";
      opts.onProgress?.(
        pickLoomText(
          opts.locale,
          `FAL.ai 生成状态：${status || "IN_QUEUE"} (${elapsedSec}s)`,
          `FAL.ai status: ${status || "IN_QUEUE"} (${elapsedSec}s)`,
        ),
      );
      if (status === "COMPLETED") {
        const resResp = await fetchWithRetry(
          opts.fetchImpl,
          safeResponseUrl,
          {
            method: "GET",
            ...(responseHeaders ? { headers: responseHeaders } : {}),
            signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
          },
          3,
          opts.locale,
        );
        return parseJsonResponse(resResp, "fal-result", opts.locale);
      }
      if (status === "FAILED" || status === "CANCELLED") {
        throw new Error(
          pickLoomText(
            opts.locale,
            `FAL.ai 任务失败 (${status}): ${truncate(JSON.stringify(statusData), 180)}`,
            `FAL.ai job failed (${status}): ${truncate(JSON.stringify(statusData), 180)}`,
          ),
        );
      }
      return null;
    },
  });
}

function fetchImplSafe(fetchImpl?: FetchLike): FetchLike {
  return fetchImpl ?? fetch;
}

export async function renderFalImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 FAL.ai API Key，请在「服务商 → 生图 / 视频 / 音乐」中配置后重试。",
        "FAL.ai API Key is not configured. Please add it in Providers → Image / Video / Music and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://queue.fal.run";
  const rawModel = resolveProviderWireModel(req.model.id, req.credentials.model, "fal/flux-2-pro");
  const endpoint = resolveFalEndpoint(rawModel, req.referenceImages.length > 0);
  const input: Record<string, unknown> = {
    prompt: req.prompt || "A high-quality visual design image.",
    aspect_ratio: normalizeStandardAspect(req.aspect, "1:1"),
  };
  if (req.referenceImages[0]) {
    input.image_url = req.referenceImages[0].dataUrl;
    input.image_urls = req.referenceImages.map((img) => img.dataUrl);
  }
  const result = await runFalQueueTask({
    fetchImpl,
    apiKey,
    baseUrl,
    endpoint,
    input,
    pollIntervalMs: 1_500,
    maxMs: IMAGE_REQUEST_TIMEOUT_MS,
    locale: req.locale,
    signal: req.signal,
  });
  const url =
    firstStringUrl(result.images) || firstStringUrl(result.image) || firstStringUrl(result.output);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "FAL.ai 响应中缺少生成图片地址",
        "FAL.ai response is missing the generated image URL",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "fal-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `fal/${endpoint} · ${bytes.length} bytes`,
  };
}

export async function renderFalVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 FAL.ai API Key，请在「服务商 → 视频」中配置后重试。",
        "FAL.ai API Key is not configured. Please add it in Providers → Video and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://queue.fal.run";
  const frames = resolveVideoFrameSources(req, 2);
  const rawModel = resolveProviderWireModel(req.model.id, req.credentials.model, "fal/veo3.1");
  const endpoint = resolveFalEndpoint(rawModel, frames.length > 0);
  const durationSec = Math.max(1, Math.round(req.length || 5));
  const input: Record<string, unknown> = {
    prompt: req.prompt.trim() || "A short cinematic clip.",
    aspect_ratio: normalizeStandardAspect(req.aspect, "16:9"),
    duration: String(durationSec),
  };
  if (frames[0]) input.image_url = frames[0];
  if (frames[1]) input.tail_image_url = frames[1];
  const result = await runFalQueueTask({
    fetchImpl,
    apiKey,
    baseUrl,
    endpoint,
    input,
    signal: req.signal,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    onProgress: req.onProgress,
    locale: req.locale,
  });
  const url =
    firstStringUrl(result.video) || firstStringUrl(result.videos) || firstStringUrl(result.output);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "FAL.ai 响应中缺少生成视频地址",
        "FAL.ai response is missing the generated video URL",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "fal-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `fal/${endpoint} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

export async function renderFalMusic(req: ApiMusicRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 FAL.ai API Key，请在「服务商 → 音乐」中配置后重试。",
        "FAL.ai API Key is not configured. Please add it in Providers → Music and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://queue.fal.run";
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "fal/minimax-music",
  );
  const endpoint = resolveFalEndpoint(rawModel, false);
  const durationSec = Math.max(10, Math.round(req.length || 30));
  const input: Record<string, unknown> = {
    prompt: req.prompt.trim() || "Upbeat modern studio instrumental background music",
    duration: durationSec,
    seconds_total: durationSec,
  };
  const result = await runFalQueueTask({
    fetchImpl,
    apiKey,
    baseUrl,
    endpoint,
    input,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    maxMs: req.maxPollMs ?? 8 * 60 * 1000,
    onProgress: req.onProgress,
    locale: req.locale,
  });
  const url =
    firstStringUrl(result.audio_file) ||
    firstStringUrl(result.audio) ||
    firstStringUrl(result.output);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "FAL.ai 响应中缺少生成音乐文件地址",
        "FAL.ai response is missing the generated audio URL",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "fal-music",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `fal/${endpoint} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

// --- Replicate (Image + Video + Music) ---

function resolveReplicateSlug(modelId: string, custom?: string): string {
  const candidate = resolveProviderWireModel(modelId, custom, "");
  return candidate.startsWith("replicate/") ? candidate.slice("replicate/".length) : candidate;
}

async function runReplicatePrediction(opts: {
  fetchImpl: FetchLike;
  apiKey: string;
  baseUrl: string;
  slug: string;
  input: Record<string, unknown>;
  pollIntervalMs: number;
  maxMs: number;
  onProgress?: ((message: string) => void) | undefined;
  locale?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const parts = opts.slug.split("/").filter(Boolean);
  const submitUrl =
    parts.length === 2
      ? `${base}/models/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}/predictions`
      : `${base}/predictions`;
  const payload =
    parts.length === 2 ? { input: opts.input } : { version: opts.slug, input: opts.input };

  const submitResp = await fetchWithRetry(
    opts.fetchImpl,
    submitUrl,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.apiKey}`,
        "content-type": "application/json",
        prefer: "wait=60",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    opts.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "replicate", opts.locale);
  const initialStatus = typeof submitData.status === "string" ? submitData.status : "";
  if (initialStatus === "succeeded" && submitData.output !== undefined) {
    return submitData.output;
  }
  if (initialStatus === "failed" || initialStatus === "canceled") {
    throw new Error(
      pickLoomText(
        opts.locale,
        `Replicate 生成失败 (${initialStatus}): ${String(submitData.error || "unknown")}`,
        `Replicate generation failed (${initialStatus}): ${String(submitData.error || "unknown")}`,
      ),
    );
  }
  const urlsObj = asDynamicRecordField(submitData, "urls");
  const pollUrl =
    (typeof urlsObj?.get === "string" && urlsObj.get) ||
    (typeof submitData.id === "string"
      ? `${base}/predictions/${encodeURIComponent(submitData.id)}`
      : "");
  if (!pollUrl) {
    throw new Error(
      pickLoomText(
        opts.locale,
        "Replicate 未返回任务查询地址",
        "Replicate did not return a prediction polling URL",
      ),
    );
  }

  const safePollUrl = assertSafeMediaDownloadUrl(pollUrl).toString();
  const pollHeaders = headersForSameOrigin(safePollUrl, base, {
    authorization: `Bearer ${opts.apiKey}`,
  });

  opts.onProgress?.(
    pickLoomText(
      opts.locale,
      `Replicate 已接收任务 (${opts.slug})，正在生成…`,
      `Replicate accepted job (${opts.slug}), generating…`,
    ),
  );
  return pollLoop({
    maxMs: opts.maxMs,
    pollIntervalMs: opts.pollIntervalMs,
    signal: opts.signal,
    timeoutMessage: pickLoomText(
      opts.locale,
      `Replicate 任务超时 (${opts.slug})`,
      `Replicate job timed out (${opts.slug})`,
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        opts.fetchImpl,
        safePollUrl,
        {
          method: "GET",
          ...(pollHeaders ? { headers: pollHeaders } : {}),
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        opts.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "replicate-poll", opts.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      opts.onProgress?.(
        pickLoomText(
          opts.locale,
          `Replicate 生成状态：${status || "processing"} (${elapsedSec}s)`,
          `Replicate status: ${status || "processing"} (${elapsedSec}s)`,
        ),
      );
      if (status === "succeeded") return pollData.output ?? null;
      if (status === "failed" || status === "canceled") {
        throw new Error(
          pickLoomText(
            opts.locale,
            `Replicate 生成失败 (${status}): ${String(pollData.error || "unknown")}`,
            `Replicate generation failed (${status}): ${String(pollData.error || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });
}

export async function renderReplicateImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Replicate API Token，请在「服务商 → 生图」中配置后重试。",
        "Replicate API Token is not configured. Please add it in Providers → Image and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://api.replicate.com/v1";
  const slug = resolveReplicateSlug(req.model.id, req.credentials.model);
  const input: Record<string, unknown> = {
    prompt: req.prompt || "A high-quality visual design image.",
    aspect_ratio: normalizeStandardAspect(req.aspect, "1:1"),
  };
  if (req.referenceImages[0]) input.image = req.referenceImages[0].dataUrl;
  const output = await runReplicatePrediction({
    fetchImpl,
    apiKey,
    baseUrl,
    slug,
    input,
    pollIntervalMs: 1_500,
    maxMs: IMAGE_REQUEST_TIMEOUT_MS,
    locale: req.locale,
    signal: req.signal,
  });
  const url = firstStringUrl(output);
  if (!url) {
    throw new Error(
      pickLoomText(req.locale, "Replicate 未返回图片地址", "Replicate did not return an image URL"),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "replicate-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `replicate/${slug} · ${bytes.length} bytes`,
  };
}

export async function renderReplicateVideo(
  req: ApiVideoRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Replicate API Token，请在「服务商 → 视频」中配置后重试。",
        "Replicate API Token is not configured. Please add it in Providers → Video and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://api.replicate.com/v1";
  const slug = resolveReplicateSlug(req.model.id, req.credentials.model);
  const frames = resolveVideoFrameSources(req, 2);
  const durationSec = Math.max(1, Math.round(req.length || 5));
  const input: Record<string, unknown> = {
    prompt: req.prompt.trim() || "A short cinematic clip.",
    aspect_ratio: normalizeStandardAspect(req.aspect, "16:9"),
    duration: durationSec,
  };
  if (frames[0]) input.image = frames[0];
  if (frames[1]) input.last_image = frames[1];
  const output = await runReplicatePrediction({
    fetchImpl,
    apiKey,
    baseUrl,
    slug,
    input,
    signal: req.signal,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    onProgress: req.onProgress,
    locale: req.locale,
  });
  const url = firstStringUrl(output);
  if (!url) {
    throw new Error(
      pickLoomText(req.locale, "Replicate 未返回视频地址", "Replicate did not return a video URL"),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "replicate-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `replicate/${slug} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

export async function renderReplicateMusic(
  req: ApiMusicRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Replicate API Token，请在「服务商 → 音乐」中配置后重试。",
        "Replicate API Token is not configured. Please add it in Providers → Music and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = req.credentials.baseUrl || "https://api.replicate.com/v1";
  const slug = resolveReplicateSlug(req.model.id, req.credentials.model);
  const durationSec = Math.max(5, Math.round(req.length || 30));
  const output = await runReplicatePrediction({
    fetchImpl,
    apiKey,
    baseUrl,
    slug,
    input: { prompt: req.prompt.trim() || "Clean ambient studio track", duration: durationSec },
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    maxMs: req.maxPollMs ?? 8 * 60 * 1000,
    onProgress: req.onProgress,
    locale: req.locale,
  });
  const url = firstStringUrl(output);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "Replicate 未返回音乐文件地址",
        "Replicate did not return an audio URL",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "replicate-music",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `replicate/${slug} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

// --- Kling Official (AK + SK JWT, Image + Video) ---

export async function renderKlingImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const ak = req.credentials.apiKey;
  const sk = req.credentials.secretKey;
  if (!ak || !sk) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未完整配置可灵 Kling Access Key 与 Secret Key，请在设置页补全后重试。",
        "Kling Access Key and Secret Key are incomplete. Please complete them in Settings and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api-beijing.klingai.com").replace(
    /\/+$/,
    "",
  );
  const wireModel = resolveProviderWireModel(req.model.id, req.credentials.model, "kling-v2-1");
  const aspectRatio = normalizeStandardAspect(req.aspect, "1:1");
  const jwt = signKlingJwt(ak, sk, undefined, req.locale);

  const body: Record<string, unknown> = {
    model_name: wireModel,
    prompt: req.prompt || "A high-quality visual design image.",
    aspect_ratio: aspectRatio,
    n: 1,
  };
  if (req.referenceImages[0]) {
    body.image = req.referenceImages[0].bytes.toString("base64");
  }

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/images/generations`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "kling-image", req.locale);
  const dataObj = asDynamicRecordField(submitData, "data");
  const taskId = typeof dataObj?.task_id === "string" ? dataObj.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "可灵图像接口响应缺少 task_id",
        "Kling image response is missing task_id",
      ),
    );
  }

  const imageUrl = await pollLoop({
    maxMs: IMAGE_REQUEST_TIMEOUT_MS,
    pollIntervalMs: 1_500,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "可灵图像生成超时",
      "Kling image generation timed out",
    ),
    check: async () => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/v1/images/generations/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${signKlingJwt(ak, sk, undefined, req.locale)}` },
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "kling-image-poll", req.locale);
      const pollBody = asDynamicRecordField(pollData, "data");
      const status = typeof pollBody?.task_status === "string" ? pollBody.task_status : "";
      if (status === "succeed") {
        const resultObj = asDynamicRecordField(pollBody, "task_result");
        return firstStringUrl(resultObj?.images) || null;
      }
      if (status === "failed") {
        throw new Error(
          pickLoomText(
            req.locale,
            `可灵图像生成失败：${String(pollBody?.task_status_msg || "unknown")}`,
            `Kling image generation failed: ${String(pollBody?.task_status_msg || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    imageUrl,
    "kling-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `kling/${wireModel} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

export async function renderKlingVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const ak = req.credentials.apiKey;
  const sk = req.credentials.secretKey;
  if (!ak || !sk) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未完整配置可灵 Kling Access Key 与 Secret Key，请在设置页补全后重试。",
        "Kling Access Key and Secret Key are incomplete. Please complete them in Settings and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api-beijing.klingai.com").replace(
    /\/+$/,
    "",
  );
  const wireModel = req.model.id || "kling-v2-6";
  const frames = resolveVideoFrameSources(req, 2);
  const isI2V = frames.length > 0;
  const endpointPath = isI2V ? "/v1/videos/image2video" : "/v1/videos/text2video";
  const duration = Math.round(req.length || 5) >= 8 ? "10" : "5";
  const aspectRatio = normalizeStandardAspect(req.aspect, "16:9");

  const stripDataUrlPrefix = (raw: string): string => {
    const match = /^data:image\/[^;]+;base64,(.+)$/i.exec(raw);
    return match?.[1] ?? raw;
  };
  const body: Record<string, unknown> = {
    model_name: wireModel,
    prompt: req.prompt.trim() || "A short cinematic clip.",
    duration,
    aspect_ratio: aspectRatio,
    mode: req.resolution === "1080p" ? "pro" : "std",
    ...(typeof req.generateAudio === "boolean" && wireModel.startsWith("kling-v2-6")
      ? { sound: req.generateAudio ? "on" : "off" }
      : {}),
  };
  if (frames[0]) body.image = stripDataUrlPrefix(frames[0]);
  if (frames[1]) body.image_tail = stripDataUrlPrefix(frames[1]);

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}${endpointPath}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${signKlingJwt(ak, sk, undefined, req.locale)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "kling-video", req.locale);
  const dataObj = asDynamicRecordField(submitData, "data");
  const taskId = typeof dataObj?.task_id === "string" ? dataObj.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "可灵视频接口响应缺少 task_id",
        "Kling video response is missing task_id",
      ),
    );
  }

  req.onProgress?.(
    pickLoomText(
      req.locale,
      `可灵 Kling 已接收视频任务 (${taskId})，正在生成…`,
      `Kling accepted video job (${taskId}), generating…`,
    ),
  );
  const videoUrl = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "可灵视频生成超时",
      "Kling video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}${endpointPath}/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${signKlingJwt(ak, sk, undefined, req.locale)}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "kling-video-poll", req.locale);
      const pollBody = asDynamicRecordField(pollData, "data");
      const status = typeof pollBody?.task_status === "string" ? pollBody.task_status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `可灵 Kling 视频状态：${status || "processing"} (${elapsedSec}s)`,
          `Kling video status: ${status || "processing"} (${elapsedSec}s)`,
        ),
      );
      if (status === "succeed") {
        const resultObj = asDynamicRecordField(pollBody, "task_result");
        return firstStringUrl(resultObj?.videos) || null;
      }
      if (status === "failed") {
        throw new Error(
          pickLoomText(
            req.locale,
            `可灵视频生成失败：${String(pollBody?.task_status_msg || "unknown")}`,
            `Kling video generation failed: ${String(pollBody?.task_status_msg || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    videoUrl,
    "kling-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `kling/${wireModel} · ${aspectRatio} · ${duration}s · ${bytes.length} bytes`,
  };
}

// --- DashScope / 阿里云百炼 (Image + Video) ---

async function pollDashScopeTask(
  fetchImpl: FetchLike,
  apiKey: string,
  baseUrl: string,
  taskId: string,
  maxMs: number,
  pollIntervalMs: number,
  onProgress?: (msg: string) => void,
  locale?: string | null,
  signal?: AbortSignal,
): Promise<DynamicRecord> {
  return pollLoop({
    maxMs,
    pollIntervalMs,
    signal,
    timeoutMessage: pickLoomText(
      locale,
      `百炼异步任务超时 (${taskId})`,
      `Bailian async task timed out (${taskId})`,
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/api/v1/tasks/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        locale,
      );
      const pollData = await parseJsonResponse(pollResp, "dashscope-poll", locale);
      const output = asDynamicRecordField(pollData, "output");
      const status = typeof output?.task_status === "string" ? output.task_status : "";
      onProgress?.(
        pickLoomText(
          locale,
          `阿里云百炼状态：${status || "RUNNING"} (${elapsedSec}s)`,
          `Alibaba Cloud Bailian status: ${status || "RUNNING"} (${elapsedSec}s)`,
        ),
      );
      if (status === "SUCCEEDED" && output) return output;
      if (status === "FAILED" || status === "CANCELED") {
        throw new Error(
          pickLoomText(
            locale,
            `阿里云百炼任务失败 (${status}): ${String(output?.message || "unknown")}`,
            `Alibaba Cloud Bailian task failed (${status}): ${String(output?.message || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });
}

export async function renderDashScopeImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置阿里云百炼 API Key，请在「服务商 → 生图」中配置后重试。",
        "Alibaba Cloud Bailian API Key is not configured. Please add it in Providers → Image and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://dashscope.aliyuncs.com").replace(/\/+$/, "");
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "dashscope/wan2.6-t2i",
  );
  const wireModel = rawModel.startsWith("dashscope/")
    ? rawModel.slice("dashscope/".length)
    : rawModel;
  const { width, height } = resolveImageDimensions(req.aspect, req.resolution ?? "1K");

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/api/v1/services/aigc/text2image/image-synthesis`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "X-DashScope-Async": "enable",
      },
      body: JSON.stringify({
        model: wireModel,
        input: { prompt: req.prompt || "A high-quality visual design image." },
        parameters: { size: `${width}*${height}`, n: 1 },
      }),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "dashscope-image", req.locale);
  const outputObj = asDynamicRecordField(submitData, "output");
  const taskId = typeof outputObj?.task_id === "string" ? outputObj.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "阿里云百炼图像响应缺少 output.task_id",
        "Alibaba Cloud Bailian image response is missing output.task_id",
      ),
    );
  }
  const output = await pollDashScopeTask(
    fetchImpl,
    apiKey,
    baseUrl,
    taskId,
    IMAGE_REQUEST_TIMEOUT_MS,
    1_500,
    undefined,
    req.locale,
    req.signal,
  );
  const url = firstStringUrl(output.results);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "阿里云百炼图像响应缺少 results[0].url",
        "Alibaba Cloud Bailian image response is missing results[0].url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "dashscope-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `dashscope/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderDashScopeVideo(
  req: ApiVideoRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置阿里云百炼 API Key，请在「服务商 → 视频」中配置后重试。",
        "Alibaba Cloud Bailian API Key is not configured. Please add it in Providers → Video and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://dashscope.aliyuncs.com").replace(/\/+$/, "");
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "dashscope/wan2.6-t2v",
  );
  const wireModel = rawModel.startsWith("dashscope/")
    ? rawModel.slice("dashscope/".length)
    : rawModel;
  const frames = resolveVideoFrameSources(req, 1);

  const input: Record<string, unknown> = { prompt: req.prompt.trim() || "A short cinematic clip." };
  if (frames[0]) input.img_url = frames[0];

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/api/v1/services/aigc/video-generation/video-synthesis`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "X-DashScope-Async": "enable",
      },
      body: JSON.stringify({
        model: wireModel,
        input,
        parameters: {
          duration: Math.max(3, Math.round(req.length || 5)),
          resolution: req.resolution === "1080p" ? "1080P" : "720P",
        },
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "dashscope-video", req.locale);
  const outputObj = asDynamicRecordField(submitData, "output");
  const taskId = typeof outputObj?.task_id === "string" ? outputObj.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "阿里云百炼视频响应缺少 output.task_id",
        "Alibaba Cloud Bailian video response is missing output.task_id",
      ),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `阿里云百炼已接收视频任务 (${taskId})，正在生成…`,
      `Alibaba Cloud Bailian accepted video task (${taskId}), generating…`,
    ),
  );
  const output = await pollDashScopeTask(
    fetchImpl,
    apiKey,
    baseUrl,
    taskId,
    req.maxPollMs ?? 12 * 60 * 1000,
    req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    req.onProgress,
    req.locale,
    req.signal,
  );
  const videoUrl = firstStringUrl(output.video_url) || firstStringUrl(output.results);
  if (!videoUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "阿里云百炼视频响应缺少 video_url",
        "Alibaba Cloud Bailian video response is missing video_url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    videoUrl,
    "dashscope-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `dashscope/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- SiliconFlow (Image + Video) ---

export async function renderSiliconFlowImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置硅基流动 SiliconFlow API Key。",
        "SiliconFlow API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = normalizeSiliconFlowBaseUrl(req.credentials.baseUrl);
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "siliconflow/black-forest-labs/FLUX.1-pro",
  );
  const wireModel = rawModel.startsWith("siliconflow/")
    ? rawModel.slice("siliconflow/".length)
    : rawModel;
  const { width, height } = resolveImageDimensions(req.aspect, "1K");

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/images/generations`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt || "A high-quality visual design image.",
        image_size: `${width}x${height}`,
        batch_size: 1,
      }),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "siliconflow-image", req.locale);
  const url = firstStringUrl(data.images) || firstStringUrl(data.data);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "硅基流动响应缺少 images[0].url",
        "SiliconFlow response is missing images[0].url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "siliconflow-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `siliconflow/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderSiliconFlowVideo(
  req: ApiVideoRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置硅基流动 SiliconFlow API Key。",
        "SiliconFlow API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = normalizeSiliconFlowBaseUrl(req.credentials.baseUrl);
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "Wan-AI/Wan2.2-T2V-A14B",
  );
  const wireModel = rawModel.startsWith("siliconflow/")
    ? rawModel.slice("siliconflow/".length)
    : rawModel;
  const frames = resolveVideoFrameSources(req, 1);

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/video/submit`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "A short cinematic clip.",
        image_size:
          req.aspect === "9:16" ? "720x1280" : req.aspect === "1:1" ? "960x960" : "1280x720",
        ...(frames[0] ? { image: frames[0] } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "siliconflow-video", req.locale);
  const requestId = typeof submitData.requestId === "string" ? submitData.requestId : "";
  if (!requestId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "硅基流动视频响应缺少 requestId",
        "SiliconFlow video response is missing requestId",
      ),
    );
  }

  req.onProgress?.(
    pickLoomText(
      req.locale,
      `硅基流动已接收视频任务 (${requestId})，正在生成…`,
      `SiliconFlow accepted video job (${requestId}), generating…`,
    ),
  );
  const videoUrl = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "硅基流动视频生成超时",
      "SiliconFlow video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/video/status`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ requestId }),
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "siliconflow-video-poll", req.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `硅基流动视频状态：${status || "InProgress"} (${elapsedSec}s)`,
          `SiliconFlow video status: ${status || "InProgress"} (${elapsedSec}s)`,
        ),
      );
      if (status === "Succeed") {
        const results = asDynamicRecordField(pollData, "results");
        return firstStringUrl(results?.videos) || null;
      }
      if (status === "Failed") {
        throw new Error(
          pickLoomText(
            req.locale,
            `硅基流动视频生成失败：${String(pollData.reason || "unknown")}`,
            `SiliconFlow video generation failed: ${String(pollData.reason || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    videoUrl,
    "siliconflow-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `siliconflow/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- BFL (Black Forest Labs) / Ideogram / Recraft ---

export async function renderBflImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Black Forest Labs API Key。",
        "Black Forest Labs API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.bfl.ai").replace(/\/+$/, "");
  const rawModel = resolveProviderWireModel(req.model.id, req.credentials.model, "flux-2-pro");
  const wireModel = rawModel.startsWith("bfl/") ? rawModel.slice("bfl/".length) : rawModel;

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/${encodeURIComponent(wireModel)}`,
    {
      method: "POST",
      headers: { "x-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        prompt: req.prompt || "A high-quality visual design image.",
        aspect_ratio: normalizeStandardAspect(req.aspect, "1:1"),
        ...(req.referenceImages[0]
          ? { input_image: req.referenceImages[0].bytes.toString("base64") }
          : {}),
      }),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "bfl", req.locale);
  const pollingUrl =
    (typeof submitData.polling_url === "string" && submitData.polling_url) ||
    (typeof submitData.id === "string"
      ? `${baseUrl}/v1/get_result?id=${encodeURIComponent(submitData.id)}`
      : "");
  if (!pollingUrl) {
    throw new Error(
      pickLoomText(req.locale, "BFL 响应缺少 polling_url", "BFL response is missing polling_url"),
    );
  }

  const safePollingUrl = assertSafeMediaDownloadUrl(pollingUrl).toString();
  const bflPollHeaders = headersForSameOrigin(safePollingUrl, baseUrl, { "x-key": apiKey });
  const sampleUrl = await pollLoop({
    maxMs: IMAGE_REQUEST_TIMEOUT_MS,
    pollIntervalMs: 1_200,
    signal: req.signal,
    timeoutMessage: pickLoomText(req.locale, "BFL 图像生成超时", "BFL image generation timed out"),
    check: async () => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        safePollingUrl,
        {
          method: "GET",
          ...(bflPollHeaders ? { headers: bflPollHeaders } : {}),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "bfl-poll", req.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      if (status === "Ready") {
        const res = asDynamicRecordField(pollData, "result");
        return firstStringUrl(res?.sample) || null;
      }
      if (status === "Error" || status === "Content Moderated" || status === "Request Moderated") {
        throw new Error(
          pickLoomText(
            req.locale,
            `BFL 生图失败 (${status})`,
            `BFL image generation failed (${status})`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    sampleUrl,
    "bfl-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `bfl/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderIdeogramImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Ideogram API Key。", "Ideogram API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.ideogram.ai").replace(/\/+$/, "");
  const rawModel = resolveProviderWireModel(req.model.id, req.credentials.model, "ideogram/v3");
  const renderingSpeed = rawModel.includes("turbo") ? "TURBO" : "DEFAULT";
  const aspectRatio = normalizeStandardAspect(req.aspect, "1:1").replace(":", "x");

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/ideogram-v3/generate`,
    {
      method: "POST",
      headers: { "Api-Key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        prompt: req.prompt || "A high-quality visual design image.",
        aspect_ratio: aspectRatio,
        rendering_speed: renderingSpeed,
      }),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "ideogram", req.locale);
  const url = firstStringUrl(data.data);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "Ideogram 响应缺少 data[0].url",
        "Ideogram response is missing data[0].url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "ideogram-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `ideogram/${rawModel} · ${bytes.length} bytes`,
  };
}

export async function renderRecraftImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Recraft API Key。", "Recraft API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://external.api.recraft.ai").replace(
    /\/+$/,
    "",
  );
  const rawModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "recraft/recraftv3",
  );
  const wireModel = rawModel.startsWith("recraft/") ? rawModel.slice("recraft/".length) : rawModel;
  const isSvg = wireModel.endsWith("-svg");
  const baseModel = isSvg ? wireModel.slice(0, -"-svg".length) : wireModel;

  const resp = await fetchWithRetry(
    fetchImpl,
    `${stripVersionPathSuffix(baseUrl)}/v1/images/generations`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: baseModel,
        prompt: req.prompt || "A clean vector studio graphic.",
        ...(isSvg ? { style: "vector_illustration" } : {}),
        response_format: "b64_json",
      }),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "recraft", req.locale);
  const entries = asRecordList(data.data);
  const entry = entries[0];
  if (typeof entry?.b64_json === "string" && entry.b64_json) {
    const bytes = Buffer.from(entry.b64_json, "base64");
    return {
      bytes,
      suggestedExt: sniffImageExt(bytes),
      providerNote: `recraft/${wireModel} · ${bytes.length} bytes`,
    };
  }
  const url = firstStringUrl(data.data);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "Recraft 响应缺少图像数据",
        "Recraft response is missing image data",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "recraft-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `recraft/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- Runway (Image + Video) ---

async function pollRunwayTask(
  fetchImpl: FetchLike,
  apiKey: string,
  baseUrl: string,
  taskId: string,
  maxMs: number,
  pollIntervalMs: number,
  onProgress?: (msg: string) => void,
  locale?: string | null,
  signal?: AbortSignal,
): Promise<string> {
  return pollLoop({
    maxMs,
    pollIntervalMs,
    signal,
    timeoutMessage: pickLoomText(
      locale,
      `Runway 任务超时 (${taskId})`,
      `Runway task timed out (${taskId})`,
    ),
    check: async (elapsedSec) => {
      const resp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "X-Runway-Version": "2024-11-06",
          },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        locale,
      );
      const data = await parseJsonResponse(resp, "runway-poll", locale);
      const status = typeof data.status === "string" ? data.status : "";
      onProgress?.(
        pickLoomText(
          locale,
          `Runway 生成状态：${status || "RUNNING"} (${elapsedSec}s)`,
          `Runway status: ${status || "RUNNING"} (${elapsedSec}s)`,
        ),
      );
      if (status === "SUCCEEDED") {
        return firstStringUrl(data.output) || null;
      }
      if (status === "FAILED" || status === "CANCELLED") {
        throw new Error(
          pickLoomText(
            locale,
            `Runway 任务失败 (${status}): ${String(data.failure || "unknown")}`,
            `Runway task failed (${status}): ${String(data.failure || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });
}

export async function renderRunwayImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Runway API Key。", "Runway API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = stripVersionPathSuffix(req.credentials.baseUrl || "https://api.dev.runwayml.com");

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/text_to_image`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "X-Runway-Version": "2024-11-06",
      },
      body: JSON.stringify({
        model: "gen4_image",
        promptText: req.prompt || "A cinematic film still.",
        ratio: req.aspect === "9:16" ? "720:1280" : req.aspect === "1:1" ? "1024:1024" : "1280:720",
        ...(req.referenceImages[0]
          ? { referenceImages: [{ uri: req.referenceImages[0].dataUrl }] }
          : {}),
      }),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "runway-image", req.locale);
  const taskId = typeof submitData.id === "string" ? submitData.id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(req.locale, "Runway 图像接口缺少 id", "Runway image response is missing id"),
    );
  }
  const url = await pollRunwayTask(
    fetchImpl,
    apiKey,
    baseUrl,
    taskId,
    IMAGE_REQUEST_TIMEOUT_MS,
    1_500,
    undefined,
    req.locale,
    req.signal,
  );
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "runway-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `runway/gen4_image · ${bytes.length} bytes`,
  };
}

export async function renderRunwayVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Runway API Key。", "Runway API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = stripVersionPathSuffix(req.credentials.baseUrl || "https://api.dev.runwayml.com");
  const wireModel = req.model.id.includes("aleph") ? "gen4_aleph" : "gen4_turbo";
  const frames = resolveVideoFrameSources(req, 1);
  const endpointPath = frames[0] ? "/v1/image_to_video" : "/v1/text_to_video";

  const body: Record<string, unknown> = {
    model: wireModel,
    promptText: req.prompt.trim() || "A short cinematic clip.",
    duration: Math.round(req.length || 5) >= 8 ? 10 : 5,
    ratio: req.aspect === "9:16" ? "720:1280" : req.aspect === "1:1" ? "960:960" : "1280:720",
  };
  if (frames[0]) body.promptImage = frames[0];

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}${endpointPath}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "X-Runway-Version": "2024-11-06",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "runway-video", req.locale);
  const taskId = typeof submitData.id === "string" ? submitData.id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(req.locale, "Runway 视频接口缺少 id", "Runway video response is missing id"),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `Runway 已接收视频任务 (${taskId})，正在生成…`,
      `Runway accepted video job (${taskId}), generating…`,
    ),
  );
  const url = await pollRunwayTask(
    fetchImpl,
    apiKey,
    baseUrl,
    taskId,
    req.maxPollMs ?? 12 * 60 * 1000,
    req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    req.onProgress,
    req.locale,
  );
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "runway-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `runway/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- Luma Dream Machine (Image + Video) ---

async function pollLumaGeneration(
  fetchImpl: FetchLike,
  apiKey: string,
  baseUrl: string,
  genId: string,
  assetKey: "image" | "video",
  maxMs: number,
  pollIntervalMs: number,
  onProgress?: (msg: string) => void,
  locale?: string | null,
  signal?: AbortSignal,
): Promise<string> {
  return pollLoop({
    maxMs,
    pollIntervalMs,
    signal,
    timeoutMessage: pickLoomText(
      locale,
      `Luma 生成超时 (${genId})`,
      `Luma generation timed out (${genId})`,
    ),
    check: async (elapsedSec) => {
      const resp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/dream-machine/v1/generations/${encodeURIComponent(genId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        locale,
      );
      const data = await parseJsonResponse(resp, "luma-poll", locale);
      const state = typeof data.state === "string" ? data.state : "";
      onProgress?.(
        pickLoomText(
          locale,
          `Luma 生成状态：${state || "dreaming"} (${elapsedSec}s)`,
          `Luma status: ${state || "dreaming"} (${elapsedSec}s)`,
        ),
      );
      if (state === "completed") {
        const assets = asDynamicRecordField(data, "assets");
        return firstStringUrl(assets?.[assetKey]) || null;
      }
      if (state === "failed") {
        throw new Error(
          pickLoomText(
            locale,
            `Luma 生成失败：${String(data.failure_reason || "unknown")}`,
            `Luma generation failed: ${String(data.failure_reason || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });
}

export async function renderLumaImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Luma API Key。", "Luma API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.lumalabs.ai").replace(/\/+$/, "");

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/dream-machine/v1/generations/image`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        prompt: req.prompt || "A cinematic photograph.",
        model: "photon-1",
        aspect_ratio: normalizeStandardAspect(req.aspect, "1:1"),
      }),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "luma-image", req.locale);
  const id = typeof submitData.id === "string" ? submitData.id : "";
  if (!id) {
    throw new Error(
      pickLoomText(req.locale, "Luma 图像接口缺少 id", "Luma image response is missing id"),
    );
  }
  const url = await pollLumaGeneration(
    fetchImpl,
    apiKey,
    baseUrl,
    id,
    "image",
    IMAGE_REQUEST_TIMEOUT_MS,
    1_500,
    undefined,
    req.locale,
    req.signal,
  );
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "luma-image",
    undefined,
    IMAGE_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `luma/photon-1 · ${bytes.length} bytes`,
  };
}

export async function renderLumaVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Luma API Key。", "Luma API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.lumalabs.ai").replace(/\/+$/, "");
  const wireModel = req.model.id === "luma/ray-flash-2" ? "ray-flash-2" : "ray-2";
  const frames = resolveVideoFrameSources(req, 2);
  const keyframes: Record<string, { type: string; url: string }> = {};
  if (frames[0]) keyframes.frame0 = { type: "image", url: frames[0] };
  if (frames[1]) keyframes.frame1 = { type: "image", url: frames[1] };

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/dream-machine/v1/generations`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        prompt: req.prompt.trim() || "A short cinematic clip.",
        model: wireModel,
        aspect_ratio: normalizeStandardAspect(req.aspect, "16:9"),
        duration: `${Math.round(req.length || 5) >= 8 ? 9 : 5}s`,
        ...(Object.keys(keyframes).length > 0 ? { keyframes } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "luma-video", req.locale);
  const id = typeof submitData.id === "string" ? submitData.id : "";
  if (!id) {
    throw new Error(
      pickLoomText(req.locale, "Luma 视频接口缺少 id", "Luma video response is missing id"),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `Luma 已接收视频任务 (${id})，正在生成…`,
      `Luma accepted video job (${id}), generating…`,
    ),
  );
  const url = await pollLumaGeneration(
    fetchImpl,
    apiKey,
    baseUrl,
    id,
    "video",
    req.maxPollMs ?? 12 * 60 * 1000,
    req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    req.onProgress,
    req.locale,
  );
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "luma-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return { bytes, suggestedExt: ".mp4", providerNote: `luma/${wireModel} · ${bytes.length} bytes` };
}

// --- Vidu Video ---

export async function renderViduVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 Vidu API Key。", "Vidu API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.vidu.cn").replace(/\/+$/, "");
  const wireModel =
    req.model.id === "vidu/q2-turbo"
      ? "viduq2-turbo"
      : req.model.id === "vidu/2.0"
        ? "vidu2.0"
        : "viduq2-pro";
  const frames = resolveVideoFrameSources(req, 2);
  const endpoint =
    frames.length >= 2
      ? "/ent/v2/start-end2video"
      : frames.length === 1
        ? "/ent/v2/img2video"
        : "/ent/v2/text2video";

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}${endpoint}`,
    {
      method: "POST",
      headers: { authorization: `Token ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "A short cinematic clip.",
        duration: Math.max(4, Math.min(8, Math.round(req.length || 5))),
        aspect_ratio: normalizeStandardAspect(req.aspect, "16:9"),
        ...(frames.length > 0 ? { images: frames } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "vidu-video", req.locale);
  const taskId = typeof submitData.task_id === "string" ? submitData.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(req.locale, "Vidu 响应缺少 task_id", "Vidu response is missing task_id"),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `Vidu 已接收视频任务 (${taskId})，正在生成…`,
      `Vidu accepted video job (${taskId}), generating…`,
    ),
  );

  const videoUrl = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "Vidu 视频生成超时",
      "Vidu video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/ent/v2/tasks/${encodeURIComponent(taskId)}/creations`,
        {
          method: "GET",
          headers: { authorization: `Token ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "vidu-poll", req.locale);
      const state = typeof pollData.state === "string" ? pollData.state : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `Vidu 视频状态：${state || "processing"} (${elapsedSec}s)`,
          `Vidu video status: ${state || "processing"} (${elapsedSec}s)`,
        ),
      );
      if (state === "success") {
        return firstStringUrl(pollData.creations) || null;
      }
      if (state === "failed") {
        throw new Error(
          pickLoomText(
            req.locale,
            `Vidu 视频生成失败：${String(pollData.err_code || "unknown")}`,
            `Vidu video generation failed: ${String(pollData.err_code || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    videoUrl,
    "vidu-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return { bytes, suggestedExt: ".mp4", providerNote: `vidu/${wireModel} · ${bytes.length} bytes` };
}

// --- OpenAI Sora Video ---

export async function renderOpenAIVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 OpenAI API Key，请在「服务商 → 视频」中配置后重试。",
        "OpenAI API Key is not configured. Please add it in Providers → Video and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const wireModel = req.model.id || "sora-2";
  const seconds = Math.round(req.length || 5) >= 8 ? "8" : "4";
  const size = req.aspect === "9:16" ? "720x1280" : "1280x720";

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/videos`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "A short cinematic clip.",
        seconds,
        size,
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "openai-video", req.locale);
  const videoId = typeof submitData.id === "string" ? submitData.id : "";
  if (!videoId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "OpenAI Sora 响应缺少任务 id",
        "OpenAI Sora response is missing task id",
      ),
    );
  }

  req.onProgress?.(
    pickLoomText(
      req.locale,
      `OpenAI Sora 已接收视频任务 (${videoId})，正在生成…`,
      `OpenAI Sora accepted video job (${videoId}), generating…`,
    ),
  );
  await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "OpenAI Sora 视频生成超时",
      "OpenAI Sora video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/videos/${encodeURIComponent(videoId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "openai-video-poll", req.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `OpenAI Sora 状态：${status || "queued"} (${elapsedSec}s)`,
          `OpenAI Sora status: ${status || "queued"} (${elapsedSec}s)`,
        ),
      );
      if (status === "completed") return true;
      if (status === "failed") {
        const err = asDynamicRecordField(pollData, "error");
        throw new Error(
          pickLoomText(
            req.locale,
            `OpenAI Sora 生成失败：${String(err?.message || "unknown")}`,
            `OpenAI Sora generation failed: ${String(err?.message || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    `${baseUrl}/videos/${encodeURIComponent(videoId)}/content`,
    "openai-video-download",
    { authorization: `Bearer ${apiKey}` },
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `openai/${wireModel} · ${seconds}s · ${bytes.length} bytes`,
  };
}

// --- Google Gemini Imagen / Veo / Lyria ---

export async function renderGeminiImagenImage(
  req: ApiImageRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Google Gemini API Key。",
        "Google Gemini API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://generativelanguage.googleapis.com").replace(
    /\/+$/,
    "",
  );
  const wireModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "imagen-4.0-generate-001",
  );
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (usesGoogleKeyHeader(baseUrl)) headers["x-goog-api-key"] = apiKey;
  else headers.authorization = `Bearer ${apiKey}`;

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:predict`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        instances: [{ prompt: req.prompt || "A high-quality studio photograph." }],
        parameters: {
          sampleCount: 1,
          aspectRatio: normalizeStandardAspect(req.aspect, "1:1"),
        },
      }),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "gemini-imagen", req.locale);
  const predictions = asRecordList(data.predictions);
  const b64 =
    typeof predictions[0]?.bytesBase64Encoded === "string" ? predictions[0].bytesBase64Encoded : "";
  if (!b64) {
    throw new Error(
      pickLoomText(
        req.locale,
        "Gemini Imagen 响应缺少 bytesBase64Encoded",
        "Gemini Imagen response is missing bytesBase64Encoded",
      ),
    );
  }
  const bytes = Buffer.from(b64, "base64");
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `gemini/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderGeminiVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Google Gemini API Key。",
        "Google Gemini API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = (req.credentials.baseUrl || "https://generativelanguage.googleapis.com")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1beta(?:\/models(?:\/[^/?#]+)?)?$/i, "");
  const wireModel = (req.model.id || "veo-3.1-generate-preview").trim();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (usesGoogleKeyHeader(baseUrl)) headers["x-goog-api-key"] = apiKey;
  else headers.authorization = `Bearer ${apiKey}`;

  const frames = resolveVideoFrameSources(req, 1);
  const instance: Record<string, unknown> = {
    prompt: req.prompt.trim() || "A short cinematic clip.",
  };
  if (frames[0]) {
    const dataUrlMatch = /^data:([^;,]+);base64,(.+)$/i.exec(frames[0]);
    if (dataUrlMatch) {
      instance.image = {
        bytesBase64Encoded: dataUrlMatch[2],
        mimeType: dataUrlMatch[1],
      };
    } else {
      instance.image = { imageUrl: frames[0] };
    }
  }

  const rawLength = Math.round(req.length || 8);
  const veoDuration = rawLength <= 4 ? 4 : rawLength <= 6 ? 6 : 8;
  const veoAspect = req.aspect === "9:16" ? "9:16" : "16:9";
  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:predictLongRunning`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        instances: [instance],
        parameters: {
          aspectRatio: veoAspect,
          durationSeconds: veoDuration,
          ...(req.resolution === "720p" || req.resolution === "1080p"
            ? { resolution: req.resolution }
            : {}),
          ...(typeof req.generateAudio === "boolean" ? { generateAudio: req.generateAudio } : {}),
        },
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "gemini-veo", req.locale);
  const opName = typeof submitData.name === "string" ? submitData.name : "";
  if (!opName) {
    throw new Error(
      pickLoomText(
        req.locale,
        "Google Veo 响应缺少 operation name",
        "Google Veo response is missing operation name",
      ),
    );
  }

  req.onProgress?.(
    pickLoomText(
      req.locale,
      `Google Veo 已接收视频任务，正在生成…`,
      `Google Veo accepted video job, generating…`,
    ),
  );
  const videoUri = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "Google Veo 视频生成超时",
      "Google Veo video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollHeaders: Record<string, string> = {};
      if (usesGoogleKeyHeader(baseUrl)) pollHeaders["x-goog-api-key"] = apiKey;
      else pollHeaders.authorization = `Bearer ${apiKey}`;
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/v1beta/${opName.replace(/^\/+/, "")}`,
        {
          method: "GET",
          headers: pollHeaders,
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "gemini-veo-poll", req.locale);
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `Google Veo 生成中 (${elapsedSec}s)`,
          `Google Veo generating (${elapsedSec}s)`,
        ),
      );
      if (pollData.done === true) {
        if (pollData.error) {
          throw new Error(
            pickLoomText(
              req.locale,
              `Google Veo 失败：${truncate(JSON.stringify(pollData.error), 180)}`,
              `Google Veo failed: ${truncate(JSON.stringify(pollData.error), 180)}`,
            ),
          );
        }
        const respObj = asDynamicRecordField(pollData, "response");
        const vidResp = asDynamicRecordField(respObj, "generateVideoResponse");
        const samples = asRecordList(vidResp?.generatedSamples);
        const video = asDynamicRecordField(samples[0], "video");
        return typeof video?.uri === "string" ? video.uri : null;
      }
      return null;
    },
  });

  const dlHeaders: Record<string, string> = {};
  if (usesGoogleKeyHeader(baseUrl)) dlHeaders["x-goog-api-key"] = apiKey;
  else dlHeaders.authorization = `Bearer ${apiKey}`;
  const bytes = await downloadBinary(
    fetchImpl,
    videoUri,
    "gemini-veo-download",
    dlHeaders,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
    baseUrl,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `gemini/${wireModel} · ${bytes.length} bytes`,
  };
}

function normalizeGeminiApiBaseUrl(raw?: string): string {
  const suffixes = [/\/v1beta\/models\/[^/?#]+$/i, /\/v1beta\/models$/i, /\/v1beta$/i];
  let base = (raw || "https://generativelanguage.googleapis.com").trim().replace(/\/+$/, "");
  for (const suffix of suffixes) {
    const stripped = base.replace(suffix, "").replace(/\/+$/, "");
    if (stripped !== base) base = stripped;
  }
  return base || "https://generativelanguage.googleapis.com";
}

function wrapPcm16LeAsWav(pcm: Buffer, sampleRate: number, channels: number): Buffer {
  const blockAlign = channels * 2;
  const dataBytes = pcm.length - (pcm.length % blockAlign);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, pcm.subarray(0, dataBytes)]);
}

function extFromAudioMime(mimeType: string, bytes: Buffer): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/mpeg" || base === "audio/mp3") return ".mp3";
  if (base === "audio/wav" || base === "audio/x-wav") return ".wav";
  if (base === "audio/ogg") return ".ogg";
  if (base === "audio/flac") return ".flac";
  return sniffAudioExt(bytes);
}

export async function renderGeminiMusic(req: ApiMusicRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Google Gemini API Key。",
        "Google Gemini API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = normalizeGeminiApiBaseUrl(req.credentials.baseUrl);
  const wireModel = (req.model.id || "lyria-3-clip-preview").trim();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (usesGoogleKeyHeader(baseUrl)) headers["x-goog-api-key"] = apiKey;
  else headers.authorization = `Bearer ${apiKey}`;

  // Legacy Vertex/gateway compatibility for lyria-002 (:predict)
  if (wireModel === "lyria-002") {
    const resp = await fetchWithRetry(
      fetchImpl,
      `${baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:predict`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          instances: [{ prompt: req.prompt.trim() || "Warm acoustic studio theme" }],
        }),
        signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
      },
      3,
      req.locale,
    );
    const data = await parseJsonResponse(resp, "gemini-lyria", req.locale);
    const predictions = asRecordList(data.predictions);
    const b64 =
      typeof predictions[0]?.bytesBase64Encoded === "string"
        ? predictions[0].bytesBase64Encoded
        : "";
    if (!b64) {
      throw new Error(
        pickLoomText(
          req.locale,
          "Google Lyria 响应缺少音频数据 bytesBase64Encoded",
          "Google Lyria response is missing audio bytesBase64Encoded",
        ),
      );
    }
    const bytes = Buffer.from(b64, "base64");
    return {
      bytes,
      suggestedExt: sniffAudioExt(bytes),
      providerNote: `gemini/${wireModel} · ${bytes.length} bytes`,
    };
  }

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:generateContent`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: req.prompt.trim() || "Warm acoustic studio theme" }],
          },
        ],
        generationConfig: {
          responseModalities: ["AUDIO", "TEXT"],
        },
      }),
      signal: AbortSignal.timeout(Math.max(MUSIC_REQUEST_TIMEOUT_MS, 180_000)),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "gemini-lyria", req.locale);
  const candidates = asRecordList(data.candidates);
  let fallbackInline: { b64: string; mimeType: string } | null = null;
  let audioInline: { b64: string; mimeType: string } | null = null;

  for (const candidate of candidates) {
    const content = isDynamicRecord(candidate.content) ? candidate.content : undefined;
    const parts = asRecordList(content?.parts);
    for (const part of parts) {
      const inline = isDynamicRecord(part.inlineData)
        ? part.inlineData
        : isDynamicRecord(part.inline_data)
          ? part.inline_data
          : undefined;
      if (!inline || typeof inline.data !== "string" || !inline.data.trim()) continue;
      const mimeType =
        typeof inline.mimeType === "string"
          ? inline.mimeType
          : typeof inline.mime_type === "string"
            ? inline.mime_type
            : "";
      if (mimeType.trim().toLowerCase().startsWith("audio/")) {
        audioInline = { b64: inline.data, mimeType };
        break;
      }
      if (!fallbackInline) fallbackInline = { b64: inline.data, mimeType };
    }
    if (audioInline) break;
  }

  const chosen = audioInline ?? fallbackInline;
  if (!chosen) {
    throw new Error(
      pickLoomText(
        req.locale,
        `Google Lyria (${wireModel}) 响应缺少音频数据 inlineData`,
        `Google Lyria (${wireModel}) response is missing audio inlineData`,
      ),
    );
  }
  const rawBytes = Buffer.from(chosen.b64, "base64");
  const lowerMime = chosen.mimeType.trim().toLowerCase();
  const baseMime = lowerMime.split(";")[0]?.trim() ?? "";
  if (baseMime === "audio/pcm" || baseMime === "audio/l16") {
    const rateMatch = /rate=(\d+)/i.exec(lowerMime);
    const chMatch = /channels=(\d+)/i.exec(lowerMime);
    const sampleRate = rateMatch
      ? Math.max(8_000, Math.min(192_000, Number(rateMatch[1])))
      : 24_000;
    const channels = chMatch ? Math.max(1, Math.min(8, Number(chMatch[1]))) : 1;
    const wav = wrapPcm16LeAsWav(rawBytes, sampleRate, channels);
    return {
      bytes: wav,
      suggestedExt: ".wav",
      providerNote: `gemini/${wireModel} · ${wav.length} bytes`,
    };
  }
  return {
    bytes: rawBytes,
    suggestedExt: extFromAudioMime(lowerMime, rawBytes),
    providerNote: `gemini/${wireModel} · ${rawBytes.length} bytes`,
  };
}

// --- MiniMax Video & Music ---

export async function renderMiniMaxVideo(
  req: ApiVideoRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 MiniMax API Key。", "MiniMax API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = stripVersionPathSuffix(req.credentials.baseUrl || "https://api.minimax.io");
  const rawModel = req.model.id || "minimax-hailuo-2.3";
  const wireModel =
    rawModel === "minimax-hailuo-2.3"
      ? "MiniMax-Hailuo-2.3"
      : rawModel === "minimax-hailuo-02"
        ? "MiniMax-Hailuo-02"
        : rawModel;
  const frames = resolveVideoFrameSources(req, 2);

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/video_generation`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "A short cinematic clip.",
        duration: Math.round(req.length || 6) >= 8 ? 10 : 6,
        resolution: req.resolution === "1080p" ? "1080P" : "768P",
        ...(frames[0] ? { first_frame_image: frames[0] } : {}),
        ...(frames[1] ? { last_frame_image: frames[1] } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "minimax-video", req.locale);
  const taskId = typeof submitData.task_id === "string" ? submitData.task_id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "MiniMax 视频响应缺少 task_id",
        "MiniMax video response is missing task_id",
      ),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `MiniMax 海螺已接收视频任务 (${taskId})，正在生成…`,
      `MiniMax Hailuo accepted video job (${taskId}), generating…`,
    ),
  );

  const fileId = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "MiniMax 视频生成超时",
      "MiniMax video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "minimax-video-poll", req.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `MiniMax 海螺状态：${status || "Processing"} (${elapsedSec}s)`,
          `MiniMax Hailuo status: ${status || "Processing"} (${elapsedSec}s)`,
        ),
      );
      if (status === "Success" && typeof pollData.file_id === "string" && pollData.file_id) {
        return pollData.file_id;
      }
      if (status === "Fail") {
        throw new Error(
          pickLoomText(req.locale, "MiniMax 视频生成失败", "MiniMax video generation failed"),
        );
      }
      return null;
    },
  });

  const fileResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
    { method: "GET", headers: { authorization: `Bearer ${apiKey}` } },
    3,
    req.locale,
  );
  const fileData = await parseJsonResponse(fileResp, "minimax-file", req.locale);
  const fileObj = asDynamicRecordField(fileData, "file");
  const downloadUrl = typeof fileObj?.download_url === "string" ? fileObj.download_url : "";
  if (!downloadUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "MiniMax 文件接口缺少 download_url",
        "MiniMax file response is missing download_url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    downloadUrl,
    "minimax-video",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `minimax/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderMiniMaxMusic(
  req: ApiMusicRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(req.locale, "未配置 MiniMax API Key。", "MiniMax API Key is not configured."),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = stripVersionPathSuffix(req.credentials.baseUrl || "https://api.minimax.io");
  const wireModel = req.model.id === "minimax-music-1.5" ? "music-1.5" : "music-2.0";

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/music_generation`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "Modern melodic pop instrumental",
        audio_setting: { sample_rate: 44100, bitrate: 256000, format: "mp3" },
      }),
      signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "minimax-music", req.locale);
  const baseResp = asDynamicRecordField(data, "base_resp");
  if (baseResp && typeof baseResp.status_code === "number" && baseResp.status_code !== 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        `MiniMax 音乐 API 错误 (${baseResp.status_code}): ${String(baseResp.status_msg || "unknown")}`,
        `MiniMax Music API error (${baseResp.status_code}): ${String(baseResp.status_msg || "unknown")}`,
      ),
    );
  }
  const dataObj = asDynamicRecordField(data, "data");
  const audioUrl = typeof dataObj?.audio_url === "string" ? dataObj.audio_url : "";
  if (audioUrl) {
    const bytes = await downloadBinary(
      fetchImpl,
      audioUrl,
      "minimax-music",
      undefined,
      VIDEO_REQUEST_TIMEOUT_MS,
      req.locale,
    );
    return {
      bytes,
      suggestedExt: sniffAudioExt(bytes),
      providerNote: `minimax/${wireModel} · ${bytes.length} bytes`,
    };
  }
  const rawAudio = typeof dataObj?.audio === "string" ? dataObj.audio.trim() : "";
  if (!rawAudio) {
    throw new Error(
      pickLoomText(
        req.locale,
        "MiniMax 音乐响应缺少 data.audio",
        "MiniMax music response is missing data.audio",
      ),
    );
  }
  const isHex = /^[0-9a-fA-F]+$/.test(rawAudio) && rawAudio.length % 2 === 0;
  const bytes = Buffer.from(rawAudio, isHex ? "hex" : "base64");
  if (bytes.length === 0) {
    throw new Error(
      pickLoomText(req.locale, "MiniMax 音乐返回空音频", "MiniMax music returned empty audio"),
    );
  }
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `minimax/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- ElevenLabs Music & SFX ---

export async function renderElevenLabsMusic(
  req: ApiMusicRenderRequest,
): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 ElevenLabs API Key。",
        "ElevenLabs API Key is not configured.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const baseUrl = stripVersionPathSuffix(req.credentials.baseUrl || "https://api.elevenlabs.io");
  const isSfx = req.model.id === "elevenlabs/sound-effects-v2";
  const url = isSfx ? `${baseUrl}/v1/sound-generation` : `${baseUrl}/v1/music`;
  const durationSec = Math.max(3, Math.round(req.length || (isSfx ? 5 : 30)));
  const body = isSfx
    ? {
        text: req.prompt.trim() || "Cinematic ambient transition swoosh",
        duration_seconds: Math.min(22, durationSec),
      }
    : {
        prompt: req.prompt.trim() || "Warm acoustic studio background music",
        music_length_ms: durationSec * 1000,
      };

  const resp = await fetchWithRetry(
    fetchImpl,
    url,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  if (!resp.ok) {
    const errText = truncate(await resp.text().catch(() => ""), 220);
    throw new Error(`elevenlabs HTTP ${resp.status}: ${errText}`);
  }
  const bytes = await readBoundedResponseBytes(resp, "elevenlabs-music");
  if (bytes.length === 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        "ElevenLabs 返回了空音频文件",
        "ElevenLabs returned an empty audio file",
      ),
    );
  }
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `${req.model.id} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

// --- Suno Gateway ---

export async function renderSunoMusic(req: ApiMusicRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  const baseUrl = (req.credentials.baseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Suno 网关地址，请在「服务商 → 音乐」中填写 Base URL。",
        "Suno gateway Base URL is not configured. Please add it in Providers → Music.",
      ),
    );
  }
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Suno 网关 API Key，请在设置页填写后重试。",
        "Suno gateway API Key is not configured. Please add it in Settings and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const wireModel = (req.credentials.model || req.model.id || "chirp-v4.5")
    .replace(/^suno\//, "")
    .trim();

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/suno/submit/music`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        gpt_description_prompt: req.prompt.trim() || "Indie electronic studio music",
        mv: wireModel,
        make_instrumental: false,
      }),
      signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "suno", req.locale);
  const taskId =
    typeof submitData.data === "string"
      ? submitData.data
      : typeof submitData.id === "string"
        ? submitData.id
        : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(req.locale, "Suno 网关未返回任务 ID", "Suno gateway did not return a task ID"),
    );
  }
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `Suno 音乐网关已接收任务 (${taskId})，正在生成…`,
      `Suno gateway accepted music job (${taskId}), generating…`,
    ),
  );

  const audioUrl = await pollLoop({
    maxMs: req.maxPollMs ?? 8 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    timeoutMessage: pickLoomText(
      req.locale,
      "Suno 音乐生成超时",
      "Suno music generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/suno/fetch/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "suno-poll", req.locale);
      const inner = asDynamicRecordField(pollData, "data") ?? pollData;
      const status = typeof inner.status === "string" ? inner.status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `Suno 生成状态：${status || "IN_PROGRESS"} (${elapsedSec}s)`,
          `Suno status: ${status || "IN_PROGRESS"} (${elapsedSec}s)`,
        ),
      );
      if (status === "SUCCESS" || status === "complete" || status === "SUCCEEDED") {
        const items = Array.isArray(inner.data) ? asRecordList(inner.data) : [];
        return firstStringUrl(items[0]?.audio_url) || firstStringUrl(inner.audio_url) || null;
      }
      if (status === "FAILURE" || status === "FAILED" || status === "error") {
        throw new Error(
          pickLoomText(
            req.locale,
            `Suno 生成失败：${String(inner.fail_reason || "unknown")}`,
            `Suno generation failed: ${String(inner.fail_reason || "unknown")}`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    audioUrl,
    "suno-music",
    undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
  );
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `suno/${wireModel} · ${bytes.length} bytes`,
  };
}

// --- Custom Video & Custom Music Gateways ---

export async function renderCustomVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const baseUrl = (req.credentials.baseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置自定义视频 API 地址，请在「服务商 → 视频」中填写 Base URL。",
        "Custom Video API Base URL is not configured. Please add it in Providers → Video.",
      ),
    );
  }
  const wireModel = (req.credentials.model || req.model.id).trim();
  if (!wireModel) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置自定义视频模型名称，请在设置页填写后重试。",
        "Custom video model name is not configured. Please enter it in Settings and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (req.credentials.apiKey) headers.authorization = `Bearer ${req.credentials.apiKey}`;
  const frames = resolveVideoFrameSources(req, 1);

  const submitUrl = `${baseUrl}/videos`;
  const submitResp = await fetchWithRetry(
    fetchImpl,
    submitUrl,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "A short cinematic clip.",
        aspect_ratio: normalizeStandardAspect(req.aspect, "16:9"),
        ...(req.resolution ? { resolution: req.resolution } : {}),
        duration: Math.max(1, Math.round(req.length || 5)),
        ...(frames[0] ? { image: frames[0] } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "custom-video", req.locale);
  const directUrl =
    firstStringUrl(submitData.video) ||
    firstStringUrl(submitData.url) ||
    firstStringUrl(submitData.data);
  if (directUrl) {
    const bytes = await downloadBinary(
      fetchImpl,
      directUrl,
      "custom-video",
      headers,
      VIDEO_REQUEST_TIMEOUT_MS,
      req.locale,
      baseUrl,
    );
    return {
      bytes,
      suggestedExt: ".mp4",
      providerNote: `custom-video/${wireModel} · ${bytes.length} bytes`,
    };
  }
  const jobId = typeof submitData.id === "string" ? submitData.id : "";
  if (!jobId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "自定义视频网关响应既无视频地址也无任务 id",
        "Custom video gateway response returned neither a video URL nor a job id",
      ),
    );
  }
  const rawPollUrl =
    typeof submitData.polling_url === "string" && submitData.polling_url
      ? submitData.polling_url
      : `${baseUrl}/videos/${encodeURIComponent(jobId)}`;
  const pollUrl = assertSafeMediaDownloadUrl(rawPollUrl).toString();
  const pollHeaders = headersForSameOrigin(
    pollUrl,
    baseUrl,
    req.credentials.apiKey ? { authorization: `Bearer ${req.credentials.apiKey}` } : undefined,
  );

  const videoUrl = await pollLoop({
    maxMs: req.maxPollMs ?? 12 * 60 * 1000,
    pollIntervalMs: req.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: req.signal,
    timeoutMessage: pickLoomText(
      req.locale,
      "自定义视频生成超时",
      "Custom video generation timed out",
    ),
    check: async (elapsedSec) => {
      const pollResp = await fetchWithRetry(
        fetchImpl,
        pollUrl,
        {
          method: "GET",
          headers: pollHeaders ?? {},
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "custom-video-poll", req.locale);
      const status = typeof pollData.status === "string" ? pollData.status : "";
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `自定义视频状态：${status || "running"} (${elapsedSec}s)`,
          `Custom video status: ${status || "running"} (${elapsedSec}s)`,
        ),
      );
      if (status === "completed" || status === "succeeded" || status === "done") {
        return (
          firstStringUrl(pollData.video) ||
          firstStringUrl(pollData.url) ||
          firstStringUrl(pollData.unsigned_urls) ||
          `${baseUrl}/videos/${encodeURIComponent(jobId)}/content`
        );
      }
      if (status === "failed" || status === "cancelled") {
        throw new Error(
          pickLoomText(
            req.locale,
            `自定义视频生成失败 (${status})`,
            `Custom video generation failed (${status})`,
          ),
        );
      }
      return null;
    },
  });

  const bytes = await downloadBinary(
    fetchImpl,
    videoUrl,
    "custom-video-download",
    req.credentials.apiKey ? { authorization: `Bearer ${req.credentials.apiKey}` } : undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
    baseUrl,
  );
  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `custom-video/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderCustomMusic(req: ApiMusicRenderRequest): Promise<ApiImageRenderResult> {
  const baseUrl = (req.credentials.baseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置自定义音乐 API 地址，请在「服务商 → 音乐」中填写 Base URL。",
        "Custom Music API Base URL is not configured. Please add it in Providers → Music.",
      ),
    );
  }
  const wireModel = (req.credentials.model || req.model.id).trim();
  if (!wireModel) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置自定义音乐模型名称，请在设置页填写后重试。",
        "Custom music model name is not configured. Please enter it in Settings and try again.",
      ),
    );
  }
  const fetchImpl = fetchImplSafe(req.fetchImpl);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (req.credentials.apiKey) headers.authorization = `Bearer ${req.credentials.apiKey}`;

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/audio/generations`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: wireModel,
        prompt: req.prompt.trim() || "Modern melodic studio instrumental",
        duration: Math.max(5, Math.round(req.length || 30)),
      }),
      signal: AbortSignal.timeout(MUSIC_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  if (!resp.ok) {
    throw new Error(
      `custom-music HTTP ${resp.status}: ${truncate(await resp.text().catch(() => ""), 220)}`,
    );
  }
  const ct = (resp.headers.get("content-type") ?? "").toLowerCase();
  if (ct.startsWith("audio/") || ct === "application/octet-stream") {
    const bytes = await readBoundedResponseBytes(resp, "custom-music");
    if (bytes.length === 0) {
      throw new Error(
        pickLoomText(
          req.locale,
          "自定义音乐网关返回空音频",
          "Custom music gateway returned empty audio",
        ),
      );
    }
    return {
      bytes,
      suggestedExt: sniffAudioExt(bytes),
      providerNote: `custom-music/${wireModel} · ${bytes.length} bytes`,
    };
  }
  const data = await parseJsonResponse(resp, "custom-music", req.locale);
  const dataObj = asDynamicRecordField(data, "data");
  const b64 =
    typeof data.audio === "string"
      ? data.audio
      : typeof dataObj?.audio === "string"
        ? dataObj.audio
        : "";
  if (b64) {
    const bytes = Buffer.from(b64, "base64");
    return {
      bytes,
      suggestedExt: sniffAudioExt(bytes),
      providerNote: `custom-music/${wireModel} · ${bytes.length} bytes`,
    };
  }
  const url =
    firstStringUrl(data.url) || firstStringUrl(data.audio_url) || firstStringUrl(data.data);
  if (!url) {
    throw new Error(
      pickLoomText(
        req.locale,
        "自定义音乐网关响应缺少音频数据或 url",
        "Custom music gateway response is missing audio data or url",
      ),
    );
  }
  const bytes = await downloadBinary(
    fetchImpl,
    url,
    "custom-music",
    req.credentials.apiKey ? { authorization: `Bearer ${req.credentials.apiKey}` } : undefined,
    VIDEO_REQUEST_TIMEOUT_MS,
    req.locale,
    baseUrl,
  );
  return {
    bytes,
    suggestedExt: sniffAudioExt(bytes),
    providerNote: `custom-music/${wireModel} · ${bytes.length} bytes`,
  };
}

export async function renderApiMusic(req: ApiMusicRenderRequest): Promise<ApiImageRenderResult> {
  const dispatchProvider = getBaseCustomMediaProviderId(req.model.provider) ?? req.model.provider;
  switch (dispatchProvider) {
    case "fal":
      return renderFalMusic(req);
    case "replicate":
      return renderReplicateMusic(req);
    case "minimax":
      return renderMiniMaxMusic(req);
    case "elevenlabs":
      return renderElevenLabsMusic(req);
    case "nanobanana":
      return renderGeminiMusic(req);
    case "suno":
      return renderSunoMusic(req);
    case "custom-music":
      return renderCustomMusic(req);
    default:
      throw new Error(
        pickLoomText(
          req.locale,
          `不支持的 API 音乐生成渠道：${req.model.provider}`,
          `Unsupported API music provider: ${req.model.provider}`,
        ),
      );
  }
}
