import path from "node:path";
import type {
  LoomMediaModelSpec,
  LoomMediaProviderId,
  LoomMediaReferenceMediaItem,
  LoomMediaTestResult,
  LoomMediaVideoMode,
} from "@loom/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "../fs-utils.js";
import type { ResolvedProviderCredentials } from "./config-store.js";
import { findLoomMediaProvider, resolveImageDimensions } from "./models.js";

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
  readonly fetchImpl?: FetchLike | undefined;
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
  readonly referenceImages?: readonly ReferenceImageInput[] | undefined;
  readonly imageUrls?: readonly string[] | undefined;
  readonly referenceMedia?: readonly LoomMediaReferenceMediaItem[] | undefined;
  readonly onProgress?: ((message: string) => void) | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly maxPollMs?: number | undefined;
  readonly fetchImpl?: FetchLike | undefined;
}

const IMAGE_REQUEST_TIMEOUT_MS = 300_000;
const VIDEO_REQUEST_TIMEOUT_MS = 180_000;
const DEFAULT_VIDEO_POLL_INTERVAL_MS = 4_000;
const TEST_REQUEST_TIMEOUT_MS = 15_000;

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export function sniffImageExt(bytes: Buffer): ".jpg" | ".png" | ".webp" {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return ".png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return ".webp";
  }
  return ".png";
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function fetchWithRetry(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
      });
      if (!isTransientStatus(response.status) || attempt === maxAttempts) {
        return response;
      }
      await response.arrayBuffer().catch(() => undefined);
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
  }
  throw lastError instanceof Error ? lastError : new Error("请求失败");
}

function detectAzureEndpoint(baseUrl: string): boolean {
  return /\.azure\.com\b/i.test(baseUrl) || /\/openai\/deployments\//i.test(baseUrl);
}

function normalizeOpenAIPath(pathname: string, mode: "generations" | "edits"): string {
  const stripped = pathname.replace(/\/+$/, "");
  if (stripped.endsWith("/images/generations")) {
    return mode === "generations" ? stripped : `${stripped.slice(0, -"/images/generations".length)}/images/edits`;
  }
  if (stripped.endsWith("/images/edits")) {
    return mode === "edits" ? stripped : `${stripped.slice(0, -"/images/edits".length)}/images/generations`;
  }
  return `${stripped}/images/${mode}`;
}

function buildOpenAIUrl(baseUrl: string, mode: "generations" | "edits", isAzure: boolean): string {
  try {
    const parsed = new URL(baseUrl);
    parsed.pathname = normalizeOpenAIPath(parsed.pathname, mode);
    if (isAzure && !parsed.searchParams.has("api-version")) {
      parsed.searchParams.set("api-version", "2025-04-01-preview");
    }
    return parsed.toString();
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/images/${mode}`;
  }
}

function asRecordList(value: unknown): DynamicRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

function asDynamicRecordField(record: DynamicRecord | undefined, key: string): DynamicRecord | undefined {
  if (!record) return undefined;
  const val = record[key];
  return isDynamicRecord(val) ? val : undefined;
}

function openAISizeFor(modelId: string, aspect?: string) {
  if (modelId.startsWith("gpt-image-") || modelId === "custom-image" || modelId === "midjourney") {
    if (aspect === "16:9" || aspect === "3:2" || aspect === "21:9") return "1536x1024";
    if (aspect === "9:16" || aspect === "2:3") return "1024x1536";
    if (aspect === "4:3" || aspect === "5:4") return "1408x1056";
    if (aspect === "3:4" || aspect === "4:5") return "1056x1408";
    return "1024x1024";
  }
  if (modelId === "dall-e-3") {
    if (aspect === "16:9" || aspect === "3:2" || aspect === "21:9") return "1792x1024";
    if (aspect === "9:16" || aspect === "2:3") return "1024x1792";
    return "1024x1024";
  }
  return "1024x1024";
}

function volcengineSizeFor(modelId: string, aspect?: string, resolution?: string): string {
  if (modelId.includes("seedream-4") || modelId.includes("seedream-5")) {
    const { width, height } = resolveImageDimensions(aspect, resolution ?? "2K");
    return `${width}x${height}`;
  }
  if (aspect === "16:9") return "1280x720";
  if (aspect === "9:16") return "720x1280";
  if (aspect === "4:3") return "1152x864";
  if (aspect === "3:4") return "864x1152";
  if (aspect === "3:2") return "1248x832";
  if (aspect === "2:3") return "832x1248";
  return "1024x1024";
}

async function parseJsonResponse(resp: Response, tag: string): Promise<DynamicRecord> {
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`${tag} HTTP ${resp.status}: ${truncate(text, 240)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${tag} 返回非 JSON 内容：${truncate(text, 200)}`);
  }
  if (!isDynamicRecord(parsed)) {
    throw new Error(`${tag} 返回非对象 JSON：${truncate(text, 200)}`);
  }
  return parsed;
}

async function extractOpenAIImageBytes(data: DynamicRecord, tag: string, fetchImpl: FetchLike): Promise<Buffer> {
  const entries = asRecordList(data.data);
  const entry = entries[0];
  if (!entry) throw new Error(`${tag} 响应缺少 data[0]`);
  if (typeof entry.b64_json === "string" && entry.b64_json) {
    const raw = entry.b64_json.includes(",") ? entry.b64_json.slice(entry.b64_json.indexOf(",") + 1) : entry.b64_json;
    return Buffer.from(raw, "base64");
  }
  if (typeof entry.url === "string" && entry.url) {
    const imgResp = await fetchImpl(entry.url, { signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS) });
    if (!imgResp.ok) throw new Error(`${tag} 下载图片失败 (${imgResp.status})`);
    return Buffer.from(await imgResp.arrayBuffer());
  }
  throw new Error(`${tag} 响应中既无 b64_json 也无 url`);
}

interface OpenAIImageBody {
  prompt: string;
  n: number;
  size: string;
  model?: string;
  response_format?: string;
  output_format?: string;
  quality?: string;
  background?: string;
  images?: Array<{ image_url: string }>;
}

async function renderOpenAIImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 OpenAI API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://api.openai.com/v1").trim();
  const isAzure = detectAzureEndpoint(baseUrl);
  const wireModel = (req.credentials.model || req.model.id).trim();
  const edits = req.referenceImages.length > 0 && req.model.imageCapabilities?.imageEdit === true;
  const url = buildOpenAIUrl(baseUrl, edits ? "edits" : "generations", isAzure);

  const promptText =
    req.operation === "cutout"
      ? [
          "Edit the attached source image into a clean cutout. Preserve the foreground subject, composition and natural edges; remove the background.",
          "Return a PNG with genuinely transparent background pixels (alpha 0), not a painted checkerboard, matte or white background.",
          req.prompt,
        ]
          .filter(Boolean)
          .join("\n")
      : req.prompt || "A high-quality visual design image.";

  const body: OpenAIImageBody = {
    prompt: promptText,
    n: 1,
    size: openAISizeFor(req.model.id, req.aspect),
  };
  if (!isAzure) body.model = wireModel;
  if (req.model.id.startsWith("dall-e-")) {
    body.response_format = "b64_json";
    body.quality = req.model.id === "dall-e-3" ? "hd" : "standard";
  } else {
    body.quality = req.quality === "medium" || req.quality === "low" ? req.quality : "high";
  }
  if (req.operation === "cutout") {
    body.background = "transparent";
    body.output_format = "png";
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
  };
  if (isAzure) headers["api-key"] = apiKey;

  let requestBody: string | FormData = JSON.stringify(body);
  if (edits) {
    const form = new FormData();
    for (const [key, value] of Object.entries(body)) form.set(key, String(value));
    for (const ref of req.referenceImages) {
      form.append("image[]", new Blob([new Uint8Array(ref.bytes)], { type: ref.mime }), path.basename(ref.path));
    }
    delete headers["content-type"];
    requestBody = form;
  }

  const resp = await fetchWithRetry(fetchImpl, url, { method: "POST", headers, body: requestBody });
  const data = await parseJsonResponse(resp, isAzure ? "azure-openai" : "openai");
  const bytes = await extractOpenAIImageBytes(data, "openai", fetchImpl);
  return {
    bytes,
    suggestedExt: req.operation === "cutout" ? ".png" : sniffImageExt(bytes),
    providerNote: `openai/${wireModel} · ${body.size} · ${bytes.length} bytes`,
  };
}

async function renderCustomOpenAIImage(
  req: ApiImageRenderRequest,
  isMidjourney = false,
): Promise<ApiImageRenderResult> {
  const fetchImpl = req.fetchImpl ?? fetch;
  const tag = isMidjourney ? "midjourney" : "custom-image";
  const baseUrl = (req.credentials.baseUrl || "").trim();
  if (!baseUrl) {
    throw new Error(
      isMidjourney
        ? "未配置 Midjourney 网关地址，请在「服务商 → 图像创作」中填写。"
        : "未配置自定义图像 API 地址，请在「服务商 → 图像创作」中填写。",
    );
  }
  if (isMidjourney && !req.credentials.apiKey) {
    throw new Error("未配置 Midjourney 网关 API Key，请在「服务商 → 图像创作」中填写。");
  }
  const wireModel = (req.credentials.model || (isMidjourney ? "midjourney" : "")).trim();
  if (!wireModel) {
    throw new Error("未配置自定义图像模型名称，请在「服务商 → 图像创作」中填写。");
  }
  const hasRef = req.referenceImages.length > 0;
  const url = buildOpenAIUrl(baseUrl, hasRef ? "edits" : "generations", false);
  const size = openAISizeFor(req.model.id, req.aspect);
  const body: OpenAIImageBody = {
    model: wireModel,
    prompt: req.prompt || "A high-quality visual design image.",
    n: 1,
    size,
  };
  if (!hasRef || !wireModel.startsWith("gpt-image-")) {
    body.response_format = "b64_json";
  }
  if (hasRef) {
    body.images = req.referenceImages.map((ref) => ({ image_url: ref.dataUrl }));
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (req.credentials.apiKey) headers.authorization = `Bearer ${req.credentials.apiKey}`;
  const resp = await fetchWithRetry(fetchImpl, url, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await parseJsonResponse(resp, tag);
  const bytes = await extractOpenAIImageBytes(data, tag, fetchImpl);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `${tag}/${wireModel} · ${size} · ${bytes.length} bytes`,
  };
}

async function renderVolcengineImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置火山方舟 Ark API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, "");
  const wireModel = (req.credentials.model || req.model.id).trim();
  const size = volcengineSizeFor(wireModel, req.aspect, req.resolution);
  const body: {
    model: string;
    prompt: string;
    response_format: string;
    size: string;
    image?: string | string[];
  } = {
    model: wireModel,
    prompt: req.prompt || "A high-quality visual design image.",
    response_format: "b64_json",
    size,
  };
  if (req.referenceImages.length === 1 && req.referenceImages[0]) {
    body.image = req.referenceImages[0].dataUrl;
  } else if (req.referenceImages.length > 1) {
    body.image = req.referenceImages.map((ref) => ref.dataUrl);
  }
  const resp = await fetchWithRetry(fetchImpl, `${baseUrl}/images/generations`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonResponse(resp, "volcengine");
  const bytes = await extractOpenAIImageBytes(data, "volcengine", fetchImpl);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `volcengine/${wireModel} · ${size} · ${bytes.length} bytes`,
  };
}

function nanoBananaAspectFor(aspect?: string): string {
  const allowed = new Set(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);
  return aspect && allowed.has(aspect) ? aspect : "1:1";
}

function usesGoogleKeyHeader(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

async function renderNanoBananaImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 Nano Banana (Gemini) API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const wireModel = (req.credentials.model || req.model.id || "gemini-3.1-flash-image-preview").trim();
  const aspectRatio = nanoBananaAspectFor(req.aspect);
  const imageSize = req.resolution === "2K" || req.resolution === "4K" ? req.resolution : "1K";

  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    { text: req.prompt || "A high-quality visual design image." },
  ];
  for (const ref of req.referenceImages) {
    parts.push({
      inlineData: {
        mimeType: ref.mime,
        data: ref.bytes.toString("base64"),
      },
    });
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (usesGoogleKeyHeader(baseUrl)) headers["x-goog-api-key"] = apiKey;
  else headers.authorization = `Bearer ${apiKey}`;

  const body = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio, imageSize },
    },
  };

  const url = `${baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:generateContent`;
  const resp = await fetchWithRetry(fetchImpl, url, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await parseJsonResponse(resp, "nano-banana");
  const candidates = asRecordList(data.candidates);
  for (const candidate of candidates) {
    const content = asDynamicRecordField(candidate, "content");
    const responseParts = asRecordList(content?.parts);
    for (const part of responseParts) {
      const inline = asDynamicRecordField(part, "inlineData");
      if (typeof inline?.data === "string" && inline.data) {
        const bytes = Buffer.from(inline.data, "base64");
        return {
          bytes,
          suggestedExt: sniffImageExt(bytes),
          providerNote: `nano-banana/${wireModel} · ${aspectRatio} · ${imageSize} · ${bytes.length} bytes`,
        };
      }
    }
  }
  throw new Error("Nano Banana 响应中未找到生成的图片数据");
}

async function renderOpenRouterImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 OpenRouter API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const resolved = (req.credentials.model || req.model.id).trim();
  const wireModel = resolved.startsWith("openrouter/") ? resolved.slice("openrouter/".length) : resolved;
  const modalities = wireModel.includes("gemini") ? ["image", "text"] : ["image"];

  const promptText = req.prompt || "A high-quality visual design image.";
  const content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> =
    req.referenceImages.length > 0
      ? [
          { type: "text", text: promptText },
          ...req.referenceImages.map((ref) => ({ type: "image_url" as const, image_url: { url: ref.dataUrl } })),
        ]
      : promptText;

  const aspectRatio = nanoBananaAspectFor(req.aspect);
  const imageSize = req.resolution === "2K" || req.resolution === "4K" ? req.resolution : "1K";
  const body = {
    model: wireModel,
    messages: [{ role: "user", content }],
    modalities,
    stream: false,
    image_config: { aspect_ratio: aspectRatio, image_size: imageSize },
  };

  const resp = await fetchWithRetry(fetchImpl, `${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "X-Title": "Loom",
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonResponse(resp, "openrouter");
  const choices = asRecordList(data.choices);
  const message = asDynamicRecordField(choices[0], "message");
  const images = asRecordList(message?.images);
  const imageUrlObj = asDynamicRecordField(images[0], "image_url");
  const dataUrl = typeof imageUrlObj?.url === "string" ? imageUrlObj.url : undefined;
  if (!dataUrl) {
    throw new Error(`OpenRouter 未返回图片数据 (${wireModel})`);
  }

  let bytes: Buffer;
  const b64Match = dataUrl.match(/^data:image\/[^;]+;base64,(.+)$/s);
  if (b64Match?.[1]) {
    bytes = Buffer.from(b64Match[1], "base64");
  } else if (dataUrl.startsWith("http")) {
    const imgResp = await fetchImpl(dataUrl, { signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS) });
    if (!imgResp.ok) throw new Error(`OpenRouter 图片下载失败 (${imgResp.status})`);
    bytes = Buffer.from(await imgResp.arrayBuffer());
  } else {
    bytes = Buffer.from(dataUrl, "base64");
  }

  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `openrouter/${wireModel} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

async function renderGrokApiImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 xAI Grok API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://api.x.ai/v1").replace(/\/+$/, "");
  const aspectRatio = nanoBananaAspectFor(req.aspect);
  const body = {
    model: req.credentials.model || req.model.id,
    prompt: req.prompt || "A high-quality visual design image.",
    n: 1,
    aspect_ratio: aspectRatio,
    response_format: "b64_json",
  };
  const resp = await fetchWithRetry(fetchImpl, `${baseUrl}/images/generations`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonResponse(resp, "grok-api");
  const bytes = await extractOpenAIImageBytes(data, "grok-api", fetchImpl);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `grok/${body.model} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

async function renderMiniMaxImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 MiniMax API Key，请在「服务商 → 图像创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://api.minimax.io").replace(/\/+$/, "").replace(/\/v1$/, "");
  const wireModel = (req.credentials.model || (req.model.id === "minimax-image-01" ? "image-01" : req.model.id)).trim();
  const allowedAspects = new Set(["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"]);
  const aspectRatio = req.aspect && allowedAspects.has(req.aspect) ? req.aspect : "1:1";
  const body: {
    model: string;
    prompt: string;
    response_format: string;
    n: number;
    aspect_ratio: string;
    subject_reference?: Array<{ type: string; image_file: string }>;
  } = {
    model: wireModel,
    prompt: req.prompt || "A high-quality visual design image.",
    response_format: "base64",
    n: 1,
    aspect_ratio: aspectRatio,
  };
  if (req.referenceImages[0]) {
    body.subject_reference = [{ type: "character", image_file: req.referenceImages[0].dataUrl }];
  }
  const resp = await fetchWithRetry(fetchImpl, `${baseUrl}/v1/image_generation`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonResponse(resp, "minimax");
  const baseResp = asDynamicRecordField(data, "base_resp");
  if (baseResp && typeof baseResp.status_code === "number" && baseResp.status_code !== 0) {
    throw new Error(`MiniMax API 错误 (${baseResp.status_code}): ${String(baseResp.status_msg || "unknown")}`);
  }
  const dataObj = asDynamicRecordField(data, "data");
  const images = Array.isArray(dataObj?.image_base64) ? dataObj.image_base64 : [];
  const base64 = typeof images[0] === "string" ? images[0] : "";
  if (!base64) throw new Error("MiniMax 响应缺少 data.image_base64[0]");
  const bytes = Buffer.from(base64, "base64");
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `minimax/${wireModel} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

export async function renderApiImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  switch (req.model.provider) {
    case "openai":
      return renderOpenAIImage(req);
    case "volcengine":
      return renderVolcengineImage(req);
    case "nanobanana":
      return renderNanoBananaImage(req);
    case "openrouter":
      return renderOpenRouterImage(req);
    case "grok":
      return renderGrokApiImage(req);
    case "minimax":
      return renderMiniMaxImage(req);
    case "custom-image":
      return renderCustomOpenAIImage(req, false);
    case "midjourney":
      return renderCustomOpenAIImage(req, true);
    default:
      throw new Error(`不支持的 API 生图渠道：${req.model.provider}`);
  }
}

function resolveVideoFrameSources(req: ApiVideoRenderRequest, maxCount = 2): string[] {
  const refUrls = (req.referenceImages ?? []).map((ref) => ref.dataUrl).filter(Boolean);
  if (refUrls.length > 0) return refUrls.slice(0, maxCount);
  return (req.imageUrls ?? [])
    .map((url) => url.trim())
    .filter(Boolean)
    .slice(0, maxCount);
}

function volcengineVideoRatioFor(aspect?: string): string {
  if (aspect === "1:1" || aspect === "16:9" || aspect === "9:16" || aspect === "4:3" || aspect === "3:4") {
    return aspect;
  }
  return "16:9";
}

function openRouterVideoAspectFor(aspect?: string): string {
  if (aspect === "1:1" || aspect === "16:9" || aspect === "9:16" || aspect === "4:3" || aspect === "3:4") {
    return aspect;
  }
  return "16:9";
}

function grokVideoAspectFor(aspect?: string): string {
  const allowed = new Set(["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"]);
  return aspect && allowed.has(aspect) ? aspect : "16:9";
}

function resolveCatalogVideoWireModel(req: ApiVideoRenderRequest, defaultHint?: RegExp): string {
  const custom = req.credentials.model?.trim();
  if (!req.model.id) return custom || "";
  // Do not let an image custom model (e.g. doubao-seedream / gemini-image) overwrite a chosen catalog video model.
  if (custom && defaultHint?.test(custom)) {
    return custom;
  }
  return req.model.id;
}

async function renderVolcengineVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置火山方舟 Ark API Key，请在「服务商 → 图像与视频创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, "");
  const wireModel = resolveCatalogVideoWireModel(req, /seedance/i);
  const ratio = volcengineVideoRatioFor(req.aspect);
  const durationSec = Math.max(1, Math.round(req.length || 5));
  const resolution = req.resolution === "1080p" ? "1080p" : "720p";

  const promptText = req.prompt.trim() || "A short cinematic clip.";
  const suffixFlags: string[] = [];
  if (!/--resolution\b/.test(promptText)) suffixFlags.push(`--resolution ${resolution}`);
  if (!/--duration\b/.test(promptText)) suffixFlags.push(`--duration ${durationSec}`);
  if (!/--ratio\b/.test(promptText)) suffixFlags.push(`--ratio ${ratio}`);
  const fullText = suffixFlags.length > 0 ? `${promptText} ${suffixFlags.join(" ")}` : promptText;

  const extraMedia = req.referenceMedia ?? [];
  const allImages = resolveVideoFrameSources(req, 9);
  const isOmni = req.videoMode === "omni" || allImages.length > 2 || extraMedia.length > 0;
  const frames = isOmni ? allImages : allImages.slice(0, 2);
  type VolcengineVideoContentItem =
    | { type: "text"; text: string }
    | {
        type: "image_url";
        image_url: { url: string };
        role: "first_frame" | "last_frame" | "reference_image";
      }
    | { type: "video_url"; video_url: { url: string }; role: "reference_video" }
    | { type: "audio_url"; audio_url: { url: string }; role: "reference_audio" };
  const content: VolcengineVideoContentItem[] = [{ type: "text", text: fullText }];
  if (isOmni) {
    for (const url of frames) {
      content.push({ type: "image_url", image_url: { url }, role: "reference_image" });
    }
    for (const media of extraMedia) {
      if (media.kind === "video") {
        content.push({ type: "video_url", video_url: { url: media.url }, role: "reference_video" });
      } else {
        content.push({ type: "audio_url", audio_url: { url: media.url }, role: "reference_audio" });
      }
    }
  } else {
    if (frames[0]) {
      content.push({ type: "image_url", image_url: { url: frames[0] }, role: "first_frame" });
    }
    if (frames[1]) {
      content.push({ type: "image_url", image_url: { url: frames[1] }, role: "last_frame" });
    }
  }

  const submitResp = await fetchWithRetry(fetchImpl, `${baseUrl}/contents/generations/tasks`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: wireModel, content }),
    signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
  });
  const submitData = await parseJsonResponse(submitResp, "volcengine-video");
  const taskId = typeof submitData.id === "string" ? submitData.id : "";
  if (!taskId) throw new Error("火山方舟视频接口响应缺少任务 ID");

  const mode = isOmni ? "omni" : frames.length > 1 ? "firstlast" : frames.length === 1 ? "i2v" : "t2v";
  req.onProgress?.(`火山方舟已接收视频任务 (${mode}, ${taskId})，等待云端生成…`);

  const startedAt = Date.now();
  const maxMs = req.maxPollMs ?? 12 * 60 * 1000;
  const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;
  let videoUrl = "";
  let lastStatus = "";

  while (Date.now() - startedAt < maxMs) {
    await sleep(pollIntervalMs);
    const pollResp = await fetchWithRetry(
      fetchImpl,
      `${baseUrl}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
      },
    );
    const pollData = await parseJsonResponse(pollResp, "volcengine-video-poll");
    lastStatus = typeof pollData.status === "string" ? pollData.status : "";
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    req.onProgress?.(`火山方舟视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`);
    if (lastStatus === "succeeded") {
      const contentObj = asDynamicRecordField(pollData, "content");
      videoUrl = typeof contentObj?.video_url === "string" ? contentObj.video_url : "";
      break;
    }
    if (lastStatus === "failed" || lastStatus === "cancelled") {
      const errObj = asDynamicRecordField(pollData, "error");
      const reason = typeof errObj?.message === "string" ? errObj.message : lastStatus;
      throw new Error(`火山方舟视频生成失败 (${lastStatus}): ${reason}`);
    }
  }

  if (!videoUrl) {
    throw new Error(`火山方舟视频生成超时（最后状态：${lastStatus || "unknown"}）`);
  }

  const dlResp = await fetchImpl(videoUrl, { signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS) });
  if (!dlResp.ok) throw new Error(`下载火山方舟生成视频失败 (${dlResp.status})`);
  const bytes = Buffer.from(await dlResp.arrayBuffer());
  if (bytes.length === 0) throw new Error("火山方舟返回了空视频文件");

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `volcengine/${wireModel} · ${ratio} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

async function renderOpenRouterVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 OpenRouter API Key，请在「服务商 → 图像与视频创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://openrouter.ai/api/v1").replace(/\/+$/, "");

  const resolved = resolveCatalogVideoWireModel(req, /(seedance|veo|wan|kling|sora|video)/i);
  const afterPrefix = resolved.startsWith("openrouter/") ? resolved.slice("openrouter/".length) : resolved;
  const resSuffixMatch = afterPrefix.match(/:(\d+p)$/);
  const wireModel = resSuffixMatch ? afterPrefix.slice(0, -resSuffixMatch[0].length) : afterPrefix;
  const resolution =
    resSuffixMatch?.[1] ?? (req.resolution === "1080p" || req.resolution === "480p" ? req.resolution : "720p");
  const aspectRatio = openRouterVideoAspectFor(req.aspect);
  const durationSec = Math.max(1, Math.round(req.length || 5));

  type OpenRouterInputRef =
    | { type: "image_url"; image_url: { url: string } }
    | { type: "video_url"; video_url: { url: string } }
    | { type: "audio_url"; audio_url: { url: string } };

  interface OpenRouterVideoBody {
    model: string;
    prompt: string;
    aspect_ratio: string;
    resolution: string;
    duration: number;
    frame_images?: Array<{ type: "image_url"; image_url: { url: string }; frame_type: "first_frame" | "last_frame" }>;
    input_references?: OpenRouterInputRef[];
  }

  const body: OpenRouterVideoBody = {
    model: wireModel,
    prompt: req.prompt.trim() || "A short cinematic clip.",
    aspect_ratio: aspectRatio,
    resolution,
    duration: durationSec,
  };
  const extraMedia = req.referenceMedia ?? [];
  const allImages = resolveVideoFrameSources(req, 9);
  const isOmni = req.videoMode === "omni" || allImages.length > 2 || extraMedia.length > 0;
  if (isOmni) {
    const refs: OpenRouterInputRef[] = [
      ...allImages.map((url): OpenRouterInputRef => ({ type: "image_url", image_url: { url } })),
      ...extraMedia.map(
        (item): OpenRouterInputRef =>
          item.kind === "video"
            ? { type: "video_url", video_url: { url: item.url } }
            : { type: "audio_url", audio_url: { url: item.url } },
      ),
    ];
    if (refs.length > 0) {
      body.input_references = refs;
    }
  } else {
    const frames = allImages.slice(0, 2);
    if (frames.length > 0) {
      body.frame_images = frames.map((url, index) => ({
        type: "image_url",
        image_url: { url },
        frame_type: index === 0 ? "first_frame" : "last_frame",
      }));
    }
  }

  const submitResp = await fetchWithRetry(fetchImpl, `${baseUrl}/videos`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://bezier.dev",
      "X-Title": "Loom",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
  });
  const submitData = await parseJsonResponse(submitResp, "openrouter-video");
  const jobId = typeof submitData.id === "string" ? submitData.id : "";
  const pollingUrl = typeof submitData.polling_url === "string" ? submitData.polling_url : "";
  if (!jobId || !pollingUrl) {
    throw new Error("OpenRouter 视频接口未返回任务 id 或 polling_url");
  }

  req.onProgress?.(`OpenRouter 已接收视频任务 (${wireModel})，正在轮询生成状态…`);

  const startedAt = Date.now();
  const maxMs = req.maxPollMs ?? 30 * 60 * 1000;
  const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;
  let lastStatus = typeof submitData.status === "string" ? submitData.status : "pending";
  let videoUrls: string[] = [];

  while (Date.now() - startedAt < maxMs) {
    await sleep(pollIntervalMs);
    const pollResp = await fetchWithRetry(fetchImpl, pollingUrl, {
      method: "GET",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://bezier.dev",
        "X-Title": "Loom",
      },
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    });
    const pollData = await parseJsonResponse(pollResp, "openrouter-video-poll");
    lastStatus = typeof pollData.status === "string" ? pollData.status : "";
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    req.onProgress?.(`OpenRouter 视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`);
    if (lastStatus === "completed") {
      const urls = Array.isArray(pollData.unsigned_urls)
        ? pollData.unsigned_urls.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        : [];
      videoUrls = urls;
      break;
    }
    if (lastStatus === "failed" || lastStatus === "expired" || lastStatus === "cancelled") {
      const errObj = asDynamicRecordField(pollData, "error");
      const reason =
        typeof errObj?.message === "string"
          ? errObj.message
          : typeof pollData.error === "string"
            ? pollData.error
            : lastStatus;
      throw new Error(`OpenRouter 视频生成失败 (${lastStatus}): ${reason}`);
    }
  }

  const contentUrl = videoUrls[0];
  if (!contentUrl) {
    throw new Error(`OpenRouter 视频生成超时或未返回下载地址（最后状态：${lastStatus || "unknown"}）`);
  }

  const parsedUrl = new URL(contentUrl);
  const dlHeaders: Record<string, string> = {};
  if (parsedUrl.hostname === "openrouter.ai" || parsedUrl.hostname.endsWith(".openrouter.ai")) {
    dlHeaders.authorization = `Bearer ${apiKey}`;
  }
  const dlResp = await fetchImpl(contentUrl, {
    headers: dlHeaders,
    signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
  });
  if (!dlResp.ok) throw new Error(`下载 OpenRouter 视频失败 (${dlResp.status})`);
  const bytes = Buffer.from(await dlResp.arrayBuffer());
  if (bytes.length === 0) throw new Error("OpenRouter 返回了空视频文件");

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `openrouter/${wireModel} · ${aspectRatio} · ${resolution} · ${bytes.length} bytes`,
  };
}

async function renderGrokApiVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) throw new Error("未配置 xAI Grok API Key，请在「服务商 → 图像与视频创作」中配置后重试。");
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://api.x.ai/v1").replace(/\/+$/, "");

  const wireModel = resolveCatalogVideoWireModel(req, /video/i) || "grok-imagine-video";
  const durationSec = Math.min(Math.max(Math.round(req.length || 5), 1), 15);
  const aspectRatio = grokVideoAspectFor(req.aspect);
  const frames = resolveVideoFrameSources(req);

  interface GrokVideoBody {
    model: string;
    prompt: string;
    duration: number;
    aspect_ratio: string;
    resolution: string;
    image?: string;
  }

  const body: GrokVideoBody = {
    model: wireModel,
    prompt: req.prompt.trim() || "A short cinematic clip.",
    duration: durationSec,
    aspect_ratio: aspectRatio,
    resolution: "720p",
  };
  if (frames[0]) {
    body.image = frames[0];
  }

  const submitResp = await fetchWithRetry(fetchImpl, `${baseUrl}/videos/generations`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
  });
  const submitData = await parseJsonResponse(submitResp, "grok-video");
  const inlineVideoObj = asDynamicRecordField(submitData, "video");
  let videoUrl = typeof inlineVideoObj?.url === "string" ? inlineVideoObj.url : "";
  let lastStatus = typeof submitData.status === "string" ? submitData.status : "";
  const requestId =
    typeof submitData.id === "string"
      ? submitData.id
      : typeof submitData.request_id === "string"
        ? submitData.request_id
        : "";

  if (!videoUrl && requestId) {
    req.onProgress?.(`xAI Grok 已接收视频任务 (${requestId})，正在生成…`);
    const startedAt = Date.now();
    const maxMs = req.maxPollMs ?? 8 * 60 * 1000;
    const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;

    while (Date.now() - startedAt < maxMs) {
      await sleep(pollIntervalMs);
      const pollResp = await fetchWithRetry(fetchImpl, `${baseUrl}/videos/${encodeURIComponent(requestId)}`, {
        method: "GET",
        headers: { authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
      });
      const pollData = await parseJsonResponse(pollResp, "grok-video-poll");
      lastStatus = typeof pollData.status === "string" ? pollData.status : "";
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      req.onProgress?.(`xAI Grok 视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`);
      if (lastStatus === "done" || lastStatus === "succeeded") {
        const videoObj = asDynamicRecordField(pollData, "video");
        videoUrl = typeof videoObj?.url === "string" ? videoObj.url : "";
        break;
      }
      if (lastStatus === "failed" || lastStatus === "expired") {
        const errObj = asDynamicRecordField(pollData, "error");
        const reason =
          typeof errObj?.message === "string"
            ? errObj.message
            : typeof pollData.error === "string"
              ? pollData.error
              : lastStatus;
        throw new Error(`xAI Grok 视频生成失败 (${lastStatus}): ${reason}`);
      }
    }
  }

  if (!videoUrl) {
    throw new Error(`xAI Grok 视频生成超时或未返回地址（最后状态：${lastStatus || "unknown"}）`);
  }

  const dlResp = await fetchImpl(videoUrl, { signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS) });
  if (!dlResp.ok) throw new Error(`下载 xAI Grok 视频失败 (${dlResp.status})`);
  const bytes = Buffer.from(await dlResp.arrayBuffer());
  if (bytes.length === 0) throw new Error("xAI Grok 返回了空视频文件");

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `grok/${wireModel} · ${aspectRatio} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

export async function renderApiVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  switch (req.model.provider) {
    case "volcengine":
      return renderVolcengineVideo(req);
    case "openrouter":
      return renderOpenRouterVideo(req);
    case "grok":
      return renderGrokApiVideo(req);
    default:
      throw new Error(`不支持的 API 视频生成渠道：${req.model.provider}`);
  }
}

export async function testApiProviderConnection(
  provider: LoomMediaProviderId,
  credentials: ResolvedProviderCredentials,
  fetchImpl: FetchLike = fetch,
): Promise<LoomMediaTestResult> {
  const startedAt = Date.now();
  const spec = findLoomMediaProvider(provider);
  const apiKey = credentials.apiKey?.trim();
  const baseUrl = (credentials.baseUrl || spec?.defaultBaseUrl || "").trim().replace(/\/+$/, "");

  if (provider !== "custom-image" && !apiKey) {
    return { ok: false, message: "请先输入并填写该渠道的 API Key" };
  }
  if (!baseUrl) {
    return { ok: false, message: "请先填写接口 Base URL" };
  }

  try {
    let url = `${baseUrl}/models`;
    const headers: Record<string, string> = {};
    if (provider === "nanobanana") {
      url = `${baseUrl}/v1beta/models`;
      if (apiKey) {
        if (usesGoogleKeyHeader(baseUrl)) headers["x-goog-api-key"] = apiKey;
        else headers.authorization = `Bearer ${apiKey}`;
      }
    } else if (provider === "minimax") {
      // MiniMax has no public GET /models probe; validate URL & auth key format cleanly, or probe v1/models if custom.
      url = `${baseUrl.replace(/\/v1$/, "")}/v1/models`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else {
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      if (detectAzureEndpoint(baseUrl) && apiKey) headers["api-key"] = apiKey;
    }

    const resp = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(TEST_REQUEST_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - startedAt;

    if (resp.ok) {
      return { ok: true, message: `连接成功 (${resp.status})`, latencyMs };
    }
    // Some relays or MiniMax/Midjourney gateways don't implement GET /models (404/405), while 401/403 means bad auth.
    if (resp.status === 401 || resp.status === 403) {
      return { ok: false, message: `鉴权失败 (${resp.status})，请检查 API Key 是否有效`, latencyMs };
    }
    if (
      (provider === "minimax" || provider === "midjourney" || provider === "custom-image") &&
      (resp.status === 404 || resp.status === 405)
    ) {
      return {
        ok: true,
        message: `网关可达 (${resp.status}，该网关未开放模型列表接口，生图时将直接校验凭证)`,
        latencyMs,
      };
    }
    const text = truncate(await resp.text().catch(() => ""), 140);
    return { ok: false, message: `接口返回 ${resp.status}${text ? `: ${text}` : ""}`, latencyMs };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "网络连接失败",
      latencyMs: Date.now() - startedAt,
    };
  }
}
