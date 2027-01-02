import path from "node:path";
import type { LoomMediaProviderId, LoomMediaTestResult } from "@designpod/canvas-contracts/ipc";
import {
  getBaseCustomMediaProviderId,
  isCustomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import type { DynamicRecord } from "../fs-utils.js";
import { pickLoomText } from "../locale-utils.js";
import type {
  ApiImageRenderRequest,
  ApiImageRenderResult,
  ApiMusicRenderRequest,
  ApiVideoRenderRequest,
  FetchLike,
  ReferenceImageInput,
} from "./api-providers-extended.js";
import {
  asDynamicRecordField,
  asRecordList,
  fetchWithRetry,
  IMAGE_REQUEST_TIMEOUT_MS,
  normalizeSiliconFlowBaseUrl,
  parseJsonResponse,
  renderApiMusic,
  renderBflImage,
  renderCustomVideo,
  renderDashScopeImage,
  renderDashScopeVideo,
  renderFalImage,
  renderFalVideo,
  renderGeminiImagenImage,
  renderGeminiVideo,
  renderIdeogramImage,
  renderKlingImage,
  renderKlingVideo,
  renderLumaImage,
  renderLumaVideo,
  renderMiniMaxVideo,
  renderOpenAIVideo,
  renderRecraftImage,
  renderReplicateImage,
  renderReplicateVideo,
  renderRunwayImage,
  renderRunwayVideo,
  renderSiliconFlowImage,
  renderSiliconFlowVideo,
  renderViduVideo,
  resolveProviderWireModel,
  signKlingJwt,
  sleep,
  sniffAudioExt,
  sniffImageExt,
  TEST_REQUEST_TIMEOUT_MS,
  truncate,
  VIDEO_REQUEST_TIMEOUT_MS,
} from "./api-providers-extended.js";
import type { ResolvedProviderCredentials } from "./config-store.js";
import {
  assertSafeMediaDownloadUrl,
  bindFetchSignal,
  headersForSameOrigin,
  readBoundedResponseBytes,
  safeFetchMedia,
} from "./media-url-guard.js";
import { findLoomMediaProvider, resolveImageDimensions } from "./models.js";

export {
  assertSafeMediaDownloadUrl,
  readBoundedResponseBytes,
  safeFetchMedia,
} from "./media-url-guard.js";

export type {
  ApiImageRenderRequest,
  ApiImageRenderResult,
  ApiMusicRenderRequest,
  ApiVideoRenderRequest,
  FetchLike,
  ReferenceImageInput,
};
export {
  normalizeSiliconFlowBaseUrl,
  renderApiMusic,
  resolveProviderWireModel,
  signKlingJwt,
  sniffAudioExt,
  sniffImageExt,
};

const DEFAULT_VIDEO_POLL_INTERVAL_MS = 4_000;

/**
 * Normalizes a user-supplied provider Base URL by trimming trailing slashes and stripping
 * accidentally pasted endpoint suffixes (e.g. `/v1beta`, `/chat/completions`, `/images/generations`)
 * so relay gateways never end up with doubled paths like `/v1beta/v1beta/models/...`.
 */
export function normalizeMediaBaseUrl(
  rawBaseUrl: string | undefined,
  defaultBaseUrl: string,
  suffixPatterns: readonly RegExp[],
): string {
  let out = (rawBaseUrl || defaultBaseUrl).trim().replace(/\/+$/, "");
  for (const pattern of suffixPatterns) {
    const next = out.replace(pattern, "").replace(/\/+$/, "");
    if (next !== out) {
      out = next;
    }
  }
  return out || defaultBaseUrl.replace(/\/+$/, "");
}

const NANOBANANA_BASE_URL_SUFFIXES: readonly RegExp[] = [
  /\/v1beta\/models\/[^/?#]+$/i,
  /\/v1beta\/models$/i,
  /\/v1beta$/i,
];

function detectAzureEndpoint(baseUrl: string): boolean {
  return /\.azure\.com\b/i.test(baseUrl) || /\/openai\/deployments\//i.test(baseUrl);
}

function normalizeOpenAIPath(pathname: string, mode: "generations" | "edits"): string {
  const stripped = pathname.replace(/\/+$/, "");
  if (stripped.endsWith("/images/generations")) {
    return mode === "generations"
      ? stripped
      : `${stripped.slice(0, -"/images/generations".length)}/images/edits`;
  }
  if (stripped.endsWith("/images/edits")) {
    return mode === "edits"
      ? stripped
      : `${stripped.slice(0, -"/images/edits".length)}/images/generations`;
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

function openAISizeFor(modelId: string, aspect?: string) {
  if (
    modelId.startsWith("gpt-image-") ||
    isCustomMediaProviderId(modelId) ||
    modelId === "midjourney"
  ) {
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

async function extractOpenAIImageBytes(
  data: DynamicRecord,
  tag: string,
  fetchImpl: FetchLike,
  locale?: string | null,
): Promise<Buffer> {
  const entries = asRecordList(data.data);
  const entry = entries[0];
  if (!entry) {
    throw new Error(
      pickLoomText(locale, `${tag} 响应缺少 data[0]`, `${tag} response is missing data[0]`),
    );
  }
  if (typeof entry.b64_json === "string" && entry.b64_json) {
    const raw = entry.b64_json.includes(",")
      ? entry.b64_json.slice(entry.b64_json.indexOf(",") + 1)
      : entry.b64_json;
    return Buffer.from(raw, "base64");
  }
  if (typeof entry.url === "string" && entry.url) {
    const imgResp = await safeFetchMedia(fetchImpl, entry.url, {
      signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
    });
    if (!imgResp.ok) {
      throw new Error(
        pickLoomText(
          locale,
          `${tag} 下载图片失败 (${imgResp.status})`,
          `${tag} image download failed (${imgResp.status})`,
        ),
      );
    }
    return readBoundedResponseBytes(imgResp, `${tag}-image-download`);
  }
  throw new Error(
    pickLoomText(
      locale,
      `${tag} 响应中既无 b64_json 也无 url`,
      `${tag} response contains neither b64_json nor url`,
    ),
  );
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
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 OpenAI API Key，请在「服务商 → 图像创作」中配置后重试。",
        "OpenAI API Key is not configured. Please add it in Providers → Image Generation and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = (req.credentials.baseUrl || "https://api.openai.com/v1").trim();
  const isAzure = detectAzureEndpoint(baseUrl);
  const wireModel = resolveProviderWireModel(req.model.id, req.credentials.model, "gpt-image-2");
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
      form.append(
        "image[]",
        new Blob([new Uint8Array(ref.bytes)], { type: ref.mime }),
        path.basename(ref.path),
      );
    }
    delete headers["content-type"];
    requestBody = form;
  }

  const resp = await fetchWithRetry(
    fetchImpl,
    url,
    { method: "POST", headers, body: requestBody },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, isAzure ? "azure-openai" : "openai", req.locale);
  const bytes = await extractOpenAIImageBytes(data, "openai", fetchImpl, req.locale);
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
        ? pickLoomText(
            req.locale,
            "未配置 Midjourney 网关地址，请在「服务商 → 图像创作」中填写。",
            "Midjourney gateway URL is not configured. Please enter it in Providers → Image Generation.",
          )
        : pickLoomText(
            req.locale,
            "未配置自定义图像 API 地址，请在「服务商 → 图像创作」中填写。",
            "Custom Image API URL is not configured. Please enter it in Providers → Image Generation.",
          ),
    );
  }
  if (isMidjourney && !req.credentials.apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Midjourney 网关 API Key，请在「服务商 → 图像创作」中填写。",
        "Midjourney gateway API Key is not configured. Please enter it in Providers → Image Generation.",
      ),
    );
  }
  const wireModel = (req.credentials.model || (isMidjourney ? "midjourney" : "")).trim();
  if (!wireModel) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置自定义图像模型名称，请在「服务商 → 图像创作」中填写。",
        "Custom image model name is not configured. Please enter it in Providers → Image Generation.",
      ),
    );
  }
  const hasRef = req.referenceImages.length > 0;
  const url = buildOpenAIUrl(baseUrl, hasRef ? "edits" : "generations", false);
  const useOpenAIPresets =
    isMidjourney || wireModel.startsWith("gpt-image-") || wireModel.startsWith("dall-e-");
  const size = useOpenAIPresets
    ? openAISizeFor(wireModel.startsWith("dall-e-") ? wireModel : req.model.id, req.aspect)
    : (() => {
        const dims = resolveImageDimensions(req.aspect, req.resolution ?? "1K");
        return `${dims.width}x${dims.height}`;
      })();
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
  const resp = await fetchWithRetry(
    fetchImpl,
    url,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, tag, req.locale);
  const bytes = await extractOpenAIImageBytes(data, tag, fetchImpl, req.locale);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `${tag}/${wireModel} · ${size} · ${bytes.length} bytes`,
  };
}

async function renderVolcengineImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置火山方舟 Ark API Key，请在「服务商 → 图像创作」中配置后重试。",
        "Volcengine Ark API Key is not configured. Please add it in Providers → Image Generation and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(
    req.credentials.baseUrl,
    "https://ark.cn-beijing.volces.com/api/v3",
    [/\/images\/(?:generations|edits)$/i],
  );
  const wireModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "doubao-seedream-4-5-251128",
  );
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
  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/images/generations`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "volcengine", req.locale);
  const bytes = await extractOpenAIImageBytes(data, "volcengine", fetchImpl, req.locale);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `volcengine/${wireModel} · ${size} · ${bytes.length} bytes`,
  };
}

function nanoBananaAspectFor(aspect?: string): string {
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
  const wireModel = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "gemini-3.1-flash-image-preview",
  );
  if (wireModel.startsWith("imagen-")) {
    return renderGeminiImagenImage(req);
  }
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 Nano Banana (Gemini) API Key，请在「服务商 → 生图」中配置后重试。",
        "Nano Banana (Gemini) API Key is not configured. Please add it in Providers → Image and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(
    req.credentials.baseUrl,
    "https://generativelanguage.googleapis.com",
    NANOBANANA_BASE_URL_SUFFIXES,
  );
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
  const resp = await fetchWithRetry(
    fetchImpl,
    url,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "nano-banana", req.locale);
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
  throw new Error(
    pickLoomText(
      req.locale,
      "Nano Banana 响应中未找到生成的图片数据",
      "Nano Banana response did not contain generated image data",
    ),
  );
}

async function renderOpenRouterImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 OpenRouter API Key，请在「服务商 → 图像创作」中配置后重试。",
        "OpenRouter API Key is not configured. Please add it in Providers → Image Generation and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(req.credentials.baseUrl, "https://openrouter.ai/api/v1", [
    /\/chat\/completions$/i,
  ]);
  const resolved = resolveProviderWireModel(
    req.model.id,
    req.credentials.model,
    "google/gemini-3.1-flash-image",
  );
  const wireModel = resolved.startsWith("openrouter/")
    ? resolved.slice("openrouter/".length)
    : resolved;
  const modalities = wireModel.includes("gemini") ? ["image", "text"] : ["image"];

  const promptText = req.prompt || "A high-quality visual design image.";
  const content:
    | string
    | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> =
    req.referenceImages.length > 0
      ? [
          { type: "text", text: promptText },
          ...req.referenceImages.map((ref) => ({
            type: "image_url" as const,
            image_url: { url: ref.dataUrl },
          })),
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

  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "X-Title": "DesignPod",
      },
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "openrouter", req.locale);
  const choices = asRecordList(data.choices);
  const message = asDynamicRecordField(choices[0], "message");
  const images = asRecordList(message?.images);
  const imageUrlObj = asDynamicRecordField(images[0], "image_url");
  const dataUrl = typeof imageUrlObj?.url === "string" ? imageUrlObj.url : undefined;
  if (!dataUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        `OpenRouter 未返回图片数据 (${wireModel})`,
        `OpenRouter did not return image data (${wireModel})`,
      ),
    );
  }

  let bytes: Buffer;
  const b64Match = dataUrl.match(/^data:image\/[^;]+;base64,(.+)$/s);
  if (b64Match?.[1]) {
    bytes = Buffer.from(b64Match[1], "base64");
  } else if (dataUrl.startsWith("http")) {
    const imgResp = await safeFetchMedia(fetchImpl, dataUrl, {
      signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
    });
    if (!imgResp.ok) {
      throw new Error(
        pickLoomText(
          req.locale,
          `OpenRouter 图片下载失败 (${imgResp.status})`,
          `OpenRouter image download failed (${imgResp.status})`,
        ),
      );
    }
    bytes = await readBoundedResponseBytes(imgResp, "openrouter-image-download");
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
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 xAI Grok API Key，请在「服务商 → 图像创作」中配置后重试。",
        "xAI Grok API Key is not configured. Please add it in Providers → Image Generation and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(req.credentials.baseUrl, "https://api.x.ai/v1", [
    /\/images\/(?:generations|edits)$/i,
  ]);
  const aspectRatio = nanoBananaAspectFor(req.aspect);
  const body = {
    model: resolveProviderWireModel(req.model.id, req.credentials.model, "grok-imagine-image"),
    prompt: req.prompt || "A high-quality visual design image.",
    n: 1,
    aspect_ratio: aspectRatio,
    response_format: "b64_json",
  };
  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/images/generations`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "grok-api", req.locale);
  const bytes = await extractOpenAIImageBytes(data, "grok-api", fetchImpl, req.locale);
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `grok/${body.model} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

async function renderMiniMaxImage(req: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 MiniMax API Key，请在「服务商 → 图像创作」中配置后重试。",
        "MiniMax API Key is not configured. Please add it in Providers → Image Generation and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(req.credentials.baseUrl, "https://api.minimax.io", [
    /\/v1\/image_generation$/i,
    /\/v1$/i,
  ]);
  const catalogWire = req.model.id === "minimax-image-01" ? "image-01" : req.model.id;
  const wireModel = resolveProviderWireModel(catalogWire, req.credentials.model, "image-01");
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
  const resp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/v1/image_generation`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
    3,
    req.locale,
  );
  const data = await parseJsonResponse(resp, "minimax", req.locale);
  const baseResp = asDynamicRecordField(data, "base_resp");
  if (baseResp && typeof baseResp.status_code === "number" && baseResp.status_code !== 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        `MiniMax API 错误 (${baseResp.status_code}): ${String(baseResp.status_msg || "unknown")}`,
        `MiniMax API error (${baseResp.status_code}): ${String(baseResp.status_msg || "unknown")}`,
      ),
    );
  }
  const dataObj = asDynamicRecordField(data, "data");
  const images = Array.isArray(dataObj?.image_base64) ? dataObj.image_base64 : [];
  const base64 = typeof images[0] === "string" ? images[0] : "";
  if (!base64) {
    throw new Error(
      pickLoomText(
        req.locale,
        "MiniMax 响应缺少 data.image_base64[0]",
        "MiniMax response is missing data.image_base64[0]",
      ),
    );
  }
  const bytes = Buffer.from(base64, "base64");
  return {
    bytes,
    suggestedExt: sniffImageExt(bytes),
    providerNote: `minimax/${wireModel} · ${aspectRatio} · ${bytes.length} bytes`,
  };
}

export async function renderApiImage(rawReq: ApiImageRenderRequest): Promise<ApiImageRenderResult> {
  const req: ApiImageRenderRequest = rawReq.signal
    ? {
        ...rawReq,
        fetchImpl: bindFetchSignal((rawReq.fetchImpl ?? fetch) as typeof fetch, rawReq.signal),
      }
    : rawReq;
  const dispatchProvider = getBaseCustomMediaProviderId(req.model.provider) ?? req.model.provider;
  switch (dispatchProvider) {
    case "fal":
      return renderFalImage(req);
    case "replicate":
      return renderReplicateImage(req);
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
    case "kling":
      return renderKlingImage(req);
    case "dashscope":
      return renderDashScopeImage(req);
    case "siliconflow":
      return renderSiliconFlowImage(req);
    case "bfl":
      return renderBflImage(req);
    case "ideogram":
      return renderIdeogramImage(req);
    case "recraft":
      return renderRecraftImage(req);
    case "runway":
      return renderRunwayImage(req);
    case "luma":
      return renderLumaImage(req);
    case "custom-image":
      return renderCustomOpenAIImage(req, false);
    case "midjourney":
      return renderCustomOpenAIImage(req, true);
    default:
      throw new Error(
        pickLoomText(
          req.locale,
          `不支持的 API 生图渠道：${req.model.provider}`,
          `Unsupported API image provider: ${req.model.provider}`,
        ),
      );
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
  if (
    aspect === "1:1" ||
    aspect === "16:9" ||
    aspect === "9:16" ||
    aspect === "4:3" ||
    aspect === "3:4"
  ) {
    return aspect;
  }
  return "16:9";
}

function openRouterVideoAspectFor(aspect?: string): string {
  if (
    aspect === "1:1" ||
    aspect === "16:9" ||
    aspect === "9:16" ||
    aspect === "4:3" ||
    aspect === "3:4"
  ) {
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
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置火山方舟 Ark API Key，请在「服务商 → 图像与视频创作」中配置后重试。",
        "Volcengine Ark API Key is not configured. Please add it in Providers → Image & Video and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(
    req.credentials.baseUrl,
    "https://ark.cn-beijing.volces.com/api/v3",
    [/\/contents\/generations\/tasks$/i],
  );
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

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/contents/generations/tasks`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: wireModel,
        content,
        ...(typeof req.generateAudio === "boolean" ? { generate_audio: req.generateAudio } : {}),
      }),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "volcengine-video", req.locale);
  const taskId = typeof submitData.id === "string" ? submitData.id : "";
  if (!taskId) {
    throw new Error(
      pickLoomText(
        req.locale,
        "火山方舟视频接口响应缺少任务 ID",
        "Volcengine Ark video response is missing task ID",
      ),
    );
  }
  req.onProviderTaskId?.(taskId);

  const mode = isOmni
    ? "omni"
    : frames.length > 1
      ? "firstlast"
      : frames.length === 1
        ? "i2v"
        : "t2v";
  req.onProgress?.(
    pickLoomText(
      req.locale,
      `火山方舟已接收视频任务 (${mode}, ${taskId})，等待云端生成…`,
      `Volcengine Ark accepted video job (${mode}, ${taskId}), waiting for cloud generation…`,
    ),
  );

  const startedAt = Date.now();
  const maxMs = req.maxPollMs ?? 12 * 60 * 1000;
  const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;
  let videoUrl = "";
  let lastStatus = "";

  while (Date.now() - startedAt < maxMs) {
    if (req.signal?.aborted) {
      throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
    }
    await sleep(pollIntervalMs);
    if (req.signal?.aborted) {
      throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
    }
    const pollResp = await fetchWithRetry(
      fetchImpl,
      `${baseUrl}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
      },
      3,
      req.locale,
    );
    const pollData = await parseJsonResponse(pollResp, "volcengine-video-poll", req.locale);
    lastStatus = typeof pollData.status === "string" ? pollData.status : "";
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    req.onProgress?.(
      pickLoomText(
        req.locale,
        `火山方舟视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`,
        `Volcengine Ark video status: ${lastStatus || "pending"} (${elapsedSec}s)`,
      ),
    );
    if (lastStatus === "succeeded") {
      const contentObj = asDynamicRecordField(pollData, "content");
      videoUrl = typeof contentObj?.video_url === "string" ? contentObj.video_url : "";
      break;
    }
    if (lastStatus === "failed" || lastStatus === "cancelled") {
      const errObj = asDynamicRecordField(pollData, "error");
      const reason = typeof errObj?.message === "string" ? errObj.message : lastStatus;
      throw new Error(
        pickLoomText(
          req.locale,
          `火山方舟视频生成失败 (${lastStatus}): ${reason}`,
          `Volcengine Ark video generation failed (${lastStatus}): ${reason}`,
        ),
      );
    }
  }

  if (!videoUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        `火山方舟视频生成超时（最后状态：${lastStatus || "unknown"}）`,
        `Volcengine Ark video generation timed out (last status: ${lastStatus || "unknown"})`,
      ),
    );
  }

  const dlSignal = req.signal
    ? AbortSignal.any([req.signal, AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS);
  const dlResp = await safeFetchMedia(fetchImpl, videoUrl, {
    signal: dlSignal,
  });
  if (!dlResp.ok) {
    throw new Error(
      pickLoomText(
        req.locale,
        `下载火山方舟生成视频失败 (${dlResp.status})`,
        `Failed to download Volcengine Ark video (${dlResp.status})`,
      ),
    );
  }
  const bytes = await readBoundedResponseBytes(dlResp, "volcengine-video-download");
  if (bytes.length === 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        "火山方舟返回了空视频文件",
        "Volcengine Ark returned an empty video file",
      ),
    );
  }

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `volcengine/${wireModel} · ${ratio} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

async function renderOpenRouterVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 OpenRouter API Key，请在「服务商 → 图像与视频创作」中配置后重试。",
        "OpenRouter API Key is not configured. Please add it in Providers → Image & Video and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(req.credentials.baseUrl, "https://openrouter.ai/api/v1", [
    /\/videos$/i,
  ]);

  const resolved = resolveCatalogVideoWireModel(req, /(seedance|veo|wan|kling|sora|video)/i);
  const afterPrefix = resolved.startsWith("openrouter/")
    ? resolved.slice("openrouter/".length)
    : resolved;
  const resSuffixMatch = afterPrefix.match(/:(\d+p)$/);
  const wireModel = resSuffixMatch ? afterPrefix.slice(0, -resSuffixMatch[0].length) : afterPrefix;
  const resolution =
    resSuffixMatch?.[1] ??
    (req.resolution === "1080p" || req.resolution === "480p" ? req.resolution : "720p");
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
    generate_audio?: boolean;
    frame_images?: Array<{
      type: "image_url";
      image_url: { url: string };
      frame_type: "first_frame" | "last_frame";
    }>;
    input_references?: OpenRouterInputRef[];
  }

  const body: OpenRouterVideoBody = {
    model: wireModel,
    prompt: req.prompt.trim() || "A short cinematic clip.",
    aspect_ratio: aspectRatio,
    resolution,
    duration: durationSec,
    ...(typeof req.generateAudio === "boolean" ? { generate_audio: req.generateAudio } : {}),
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

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/videos`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "HTTP-Referer": "https://github.com/zhu482/designpod",
        "X-Title": "DesignPod",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "openrouter-video", req.locale);
  const jobId = typeof submitData.id === "string" ? submitData.id : "";
  const pollingUrl = typeof submitData.polling_url === "string" ? submitData.polling_url : "";
  if (!jobId || !pollingUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        "OpenRouter 视频接口未返回任务 id 或 polling_url",
        "OpenRouter video response is missing job id or polling_url",
      ),
    );
  }
  req.onProviderTaskId?.(jobId);

  req.onProgress?.(
    pickLoomText(
      req.locale,
      `OpenRouter 已接收视频任务 (${wireModel})，正在轮询生成状态…`,
      `OpenRouter accepted video job (${wireModel}), polling status…`,
    ),
  );

  const startedAt = Date.now();
  const maxMs = req.maxPollMs ?? 30 * 60 * 1000;
  const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;
  let lastStatus = typeof submitData.status === "string" ? submitData.status : "pending";
  let videoUrls: string[] = [];

  const safePollingUrl = assertSafeMediaDownloadUrl(pollingUrl);
  const pollHeaders = headersForSameOrigin(safePollingUrl.toString(), baseUrl, {
    authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": "https://github.com/zhu482/designpod",
    "X-Title": "DesignPod",
  });

  while (Date.now() - startedAt < maxMs) {
    if (req.signal?.aborted) {
      throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
    }
    await sleep(pollIntervalMs);
    if (req.signal?.aborted) {
      throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
    }
    const pollResp = await fetchWithRetry(
      fetchImpl,
      safePollingUrl.toString(),
      {
        method: "GET",
        ...(pollHeaders ? { headers: pollHeaders } : {}),
        signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
      },
      3,
      req.locale,
    );
    const pollData = await parseJsonResponse(pollResp, "openrouter-video-poll", req.locale);
    lastStatus = typeof pollData.status === "string" ? pollData.status : "";
    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    req.onProgress?.(
      pickLoomText(
        req.locale,
        `OpenRouter 视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`,
        `OpenRouter video status: ${lastStatus || "pending"} (${elapsedSec}s)`,
      ),
    );
    if (lastStatus === "completed") {
      const urls = Array.isArray(pollData.unsigned_urls)
        ? pollData.unsigned_urls.filter(
            (item): item is string => typeof item === "string" && item.trim().length > 0,
          )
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
      throw new Error(
        pickLoomText(
          req.locale,
          `OpenRouter 视频生成失败 (${lastStatus}): ${reason}`,
          `OpenRouter video generation failed (${lastStatus}): ${reason}`,
        ),
      );
    }
  }

  const contentUrl = videoUrls[0];
  if (!contentUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        `OpenRouter 视频生成超时或未返回下载地址（最后状态：${lastStatus || "unknown"}）`,
        `OpenRouter video generation timed out or returned no download URL (last status: ${lastStatus || "unknown"})`,
      ),
    );
  }

  const dlSignal = req.signal
    ? AbortSignal.any([req.signal, AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS);
  const dlResp = await safeFetchMedia(fetchImpl, contentUrl, {
    headers: { authorization: `Bearer ${apiKey}` },
    trustedCredentialOrigin: baseUrl,
    signal: dlSignal,
  });
  if (!dlResp.ok) {
    throw new Error(
      pickLoomText(
        req.locale,
        `下载 OpenRouter 视频失败 (${dlResp.status})`,
        `Failed to download OpenRouter video (${dlResp.status})`,
      ),
    );
  }
  const bytes = await readBoundedResponseBytes(dlResp, "openrouter-video-download");
  if (bytes.length === 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        "OpenRouter 返回了空视频文件",
        "OpenRouter returned an empty video file",
      ),
    );
  }

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `openrouter/${wireModel} · ${aspectRatio} · ${resolution} · ${bytes.length} bytes`,
  };
}

async function renderGrokApiVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const apiKey = req.credentials.apiKey;
  if (!apiKey) {
    throw new Error(
      pickLoomText(
        req.locale,
        "未配置 xAI Grok API Key，请在「服务商 → 图像与视频创作」中配置后重试。",
        "xAI Grok API Key is not configured. Please add it in Providers → Image & Video and try again.",
      ),
    );
  }
  const fetchImpl = req.fetchImpl ?? fetch;
  const baseUrl = normalizeMediaBaseUrl(req.credentials.baseUrl, "https://api.x.ai/v1", [
    /\/videos\/generations$/i,
  ]);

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

  const submitResp = await fetchWithRetry(
    fetchImpl,
    `${baseUrl}/videos/generations`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
    },
    3,
    req.locale,
  );
  const submitData = await parseJsonResponse(submitResp, "grok-video", req.locale);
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
    req.onProviderTaskId?.(requestId);
    req.onProgress?.(
      pickLoomText(
        req.locale,
        `xAI Grok 已接收视频任务 (${requestId})，正在生成…`,
        `xAI Grok accepted video job (${requestId}), generating…`,
      ),
    );
    const startedAt = Date.now();
    const maxMs = req.maxPollMs ?? 8 * 60 * 1000;
    const pollIntervalMs = req.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;

    while (Date.now() - startedAt < maxMs) {
      if (req.signal?.aborted) {
        throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
      }
      await sleep(pollIntervalMs);
      if (req.signal?.aborted) {
        throw new Error(pickLoomText(req.locale, "视频生成已取消", "Video generation cancelled"));
      }
      const pollResp = await fetchWithRetry(
        fetchImpl,
        `${baseUrl}/videos/${encodeURIComponent(requestId)}`,
        {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS),
        },
        3,
        req.locale,
      );
      const pollData = await parseJsonResponse(pollResp, "grok-video-poll", req.locale);
      lastStatus = typeof pollData.status === "string" ? pollData.status : "";
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      req.onProgress?.(
        pickLoomText(
          req.locale,
          `xAI Grok 视频生成状态：${lastStatus || "pending"} (${elapsedSec}s)`,
          `xAI Grok video status: ${lastStatus || "pending"} (${elapsedSec}s)`,
        ),
      );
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
        throw new Error(
          pickLoomText(
            req.locale,
            `xAI Grok 视频生成失败 (${lastStatus}): ${reason}`,
            `xAI Grok video generation failed (${lastStatus}): ${reason}`,
          ),
        );
      }
    }
  }

  if (!videoUrl) {
    throw new Error(
      pickLoomText(
        req.locale,
        `xAI Grok 视频生成超时或未返回地址（最后状态：${lastStatus || "unknown"}）`,
        `xAI Grok video generation timed out or returned no URL (last status: ${lastStatus || "unknown"})`,
      ),
    );
  }

  const dlSignal = req.signal
    ? AbortSignal.any([req.signal, AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(VIDEO_REQUEST_TIMEOUT_MS);
  const dlResp = await safeFetchMedia(fetchImpl, videoUrl, {
    signal: dlSignal,
  });
  if (!dlResp.ok) {
    throw new Error(
      pickLoomText(
        req.locale,
        `下载 xAI Grok 视频失败 (${dlResp.status})`,
        `Failed to download xAI Grok video (${dlResp.status})`,
      ),
    );
  }
  const bytes = await readBoundedResponseBytes(dlResp, "grok-video-download");
  if (bytes.length === 0) {
    throw new Error(
      pickLoomText(
        req.locale,
        "xAI Grok 返回了空视频文件",
        "xAI Grok returned an empty video file",
      ),
    );
  }

  return {
    bytes,
    suggestedExt: ".mp4",
    providerNote: `grok/${wireModel} · ${aspectRatio} · ${durationSec}s · ${bytes.length} bytes`,
  };
}

export async function renderApiVideo(req: ApiVideoRenderRequest): Promise<ApiImageRenderResult> {
  const dispatchProvider = getBaseCustomMediaProviderId(req.model.provider) ?? req.model.provider;
  switch (dispatchProvider) {
    case "fal":
      return renderFalVideo(req);
    case "replicate":
      return renderReplicateVideo(req);
    case "volcengine":
      return renderVolcengineVideo(req);
    case "openrouter":
      return renderOpenRouterVideo(req);
    case "nanobanana":
      return renderGeminiVideo(req);
    case "openai":
      return renderOpenAIVideo(req);
    case "grok":
      return renderGrokApiVideo(req);
    case "minimax":
      return renderMiniMaxVideo(req);
    case "kling":
      return renderKlingVideo(req);
    case "dashscope":
      return renderDashScopeVideo(req);
    case "siliconflow":
      return renderSiliconFlowVideo(req);
    case "runway":
      return renderRunwayVideo(req);
    case "luma":
      return renderLumaVideo(req);
    case "vidu":
      return renderViduVideo(req);
    case "custom-video":
      return renderCustomVideo(req);
    default:
      throw new Error(
        pickLoomText(
          req.locale,
          `不支持的 API 视频生成渠道：${req.model.provider}`,
          `Unsupported API video provider: ${req.model.provider}`,
        ),
      );
  }
}

export async function testApiProviderConnection(
  provider: LoomMediaProviderId,
  credentials: ResolvedProviderCredentials,
  fetchImpl: FetchLike = fetch,
  locale?: string | null,
): Promise<LoomMediaTestResult> {
  const startedAt = Date.now();
  const spec = findLoomMediaProvider(provider);
  const apiKey = credentials.apiKey?.trim();
  const secretKey = credentials.secretKey?.trim();
  const baseUrl = (credentials.baseUrl || spec?.defaultBaseUrl || "").trim().replace(/\/+$/, "");

  const isOptionalKeyGateway = isCustomMediaProviderId(provider);

  if (spec?.authMode === "ak_sk") {
    if (!apiKey || !secretKey) {
      return {
        ok: false,
        message: pickLoomText(
          locale,
          "请同时填写 Access Key 与 Secret Key",
          "Please enter both Access Key and Secret Key",
        ),
      };
    }
  } else if (!isOptionalKeyGateway && !apiKey) {
    return {
      ok: false,
      message: pickLoomText(
        locale,
        "请先输入并填写该渠道的 API Key",
        "Please enter the API Key for this provider first",
      ),
    };
  }
  if (!baseUrl) {
    return {
      ok: false,
      message: pickLoomText(locale, "请先填写接口 Base URL", "Please enter the API Base URL first"),
    };
  }

  try {
    let url = `${baseUrl}/models`;
    const headers: Record<string, string> = {};
    let accept404AsReachable = isOptionalKeyGateway;

    if (provider === "nanobanana") {
      const normalizedNanoBase = normalizeMediaBaseUrl(
        baseUrl,
        "https://generativelanguage.googleapis.com",
        NANOBANANA_BASE_URL_SUFFIXES,
      );
      url = `${normalizedNanoBase}/v1beta/models`;
      if (apiKey) {
        if (usesGoogleKeyHeader(normalizedNanoBase)) headers["x-goog-api-key"] = apiKey;
        else headers.authorization = `Bearer ${apiKey}`;
      }
    } else if (provider === "fal") {
      const falDefault = /^https:\/\/queue\.fal\.run$/i.test(baseUrl);
      url = falDefault ? "https://api.fal.ai/v1/models?limit=1" : `${baseUrl}/models`;
      if (apiKey) headers.authorization = `Key ${apiKey}`;
    } else if (provider === "replicate") {
      url = `${baseUrl}/account`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (provider === "kling") {
      url = `${baseUrl}/v1/images/generations?pageNum=1&pageSize=1`;
      headers.authorization = `Bearer ${signKlingJwt(apiKey!, secretKey!, undefined, locale)}`;
      accept404AsReachable = true;
    } else if (provider === "dashscope") {
      url = `${baseUrl}/compatible-mode/v1/models`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (provider === "siliconflow") {
      url = `${normalizeSiliconFlowBaseUrl(baseUrl)}/models`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (provider === "bfl") {
      url = `${baseUrl}/v1/get_result?id=00000000-0000-0000-0000-000000000000`;
      if (apiKey) headers["x-key"] = apiKey;
      accept404AsReachable = true;
    } else if (provider === "ideogram") {
      url = `${baseUrl}/v1/models`;
      if (apiKey) headers["Api-Key"] = apiKey;
      accept404AsReachable = true;
    } else if (provider === "recraft") {
      url = `${baseUrl}/v1/users/me`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (provider === "runway") {
      url = `${baseUrl}/v1/organization`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      headers["X-Runway-Version"] = "2024-11-06";
    } else if (provider === "luma") {
      url = `${baseUrl}/dream-machine/v1/generations?limit=1`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (provider === "vidu") {
      url = `${baseUrl}/ent/v2/credits`;
      if (apiKey) headers.authorization = `Token ${apiKey}`;
      accept404AsReachable = true;
    } else if (provider === "elevenlabs") {
      url = `${baseUrl}/v1/user`;
      if (apiKey) headers["xi-api-key"] = apiKey;
    } else if (provider === "minimax") {
      url = `${baseUrl.replace(/\/v1$/, "")}/v1/models`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      accept404AsReachable = true;
    } else if (provider === "midjourney" || provider === "suno") {
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      accept404AsReachable = true;
    } else {
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      if (detectAzureEndpoint(baseUrl) && apiKey) headers["api-key"] = apiKey;
    }

    const resp = await safeFetchMedia(fetchImpl, url, {
      method: "GET",
      headers,
      trustedCredentialOrigin: url,
      signal: AbortSignal.timeout(TEST_REQUEST_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - startedAt;

    if (resp.ok) {
      return {
        ok: true,
        message: pickLoomText(locale, `连接成功 (${resp.status})`, `Connected (${resp.status})`),
        latencyMs,
      };
    }
    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        message: pickLoomText(
          locale,
          `鉴权失败 (${resp.status})，请检查密钥是否有效`,
          `Authentication failed (${resp.status}). Please verify your credentials`,
        ),
        latencyMs,
      };
    }
    if (provider === "bfl" && resp.status === 400) {
      return {
        ok: true,
        message: pickLoomText(
          locale,
          `连接成功 · 密钥已通过验证 (${resp.status})`,
          `Connected · API key verified (${resp.status})`,
        ),
        latencyMs,
      };
    }
    if (accept404AsReachable && (resp.status === 404 || resp.status === 405)) {
      return {
        ok: true,
        message: pickLoomText(
          locale,
          `网关可达 (${resp.status}，该接口未开放目录列表，将在实际生成时校验凭证)`,
          `Gateway reachable (${resp.status}; listing is disabled, credentials will be verified during generation)`,
        ),
        latencyMs,
      };
    }
    const statusText = truncate(resp.statusText?.trim() || "", 80);
    return {
      ok: false,
      message: pickLoomText(
        locale,
        `接口返回 ${resp.status}${statusText ? ` (${statusText})` : ""}`,
        `Endpoint returned ${resp.status}${statusText ? ` (${statusText})` : ""}`,
      ),
      latencyMs,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : pickLoomText(locale, "网络连接失败", "Network connection failed"),
      latencyMs: Date.now() - startedAt,
    };
  }
}
