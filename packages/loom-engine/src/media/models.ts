import type {
  LoomMediaImageCapabilities,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
} from "@loom/contracts/ipc";

export const LOOM_MEDIA_ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;

export const LOOM_MEDIA_RESOLUTIONS = ["1K", "2K", "4K"] as const;

export const LOOM_VIDEO_LENGTHS_SEC = [3, 5, 8, 10, 15] as const;

export type LoomMediaAspect = (typeof LOOM_MEDIA_ASPECTS)[number];
export type LoomMediaResolution = (typeof LOOM_MEDIA_RESOLUTIONS)[number];

const RESOLUTION_TABLE: Readonly<Record<string, Readonly<Record<string, readonly [number, number]>>>> = {
  "1:1": { "1K": [1024, 1024], "2K": [2048, 2048], "4K": [4096, 4096] },
  "2:3": { "1K": [848, 1264], "2K": [1696, 2528], "4K": [3392, 5056] },
  "3:2": { "1K": [1264, 848], "2K": [2528, 1696], "4K": [5056, 3392] },
  "3:4": { "1K": [896, 1200], "2K": [1792, 2400], "4K": [3584, 4800] },
  "4:3": { "1K": [1200, 896], "2K": [2400, 1792], "4K": [4800, 3584] },
  "4:5": { "1K": [928, 1152], "2K": [1856, 2304], "4K": [3712, 4608] },
  "5:4": { "1K": [1152, 928], "2K": [2304, 1856], "4K": [4608, 3712] },
  "9:16": { "1K": [768, 1376], "2K": [1536, 2752], "4K": [3072, 5504] },
  "16:9": { "1K": [1376, 768], "2K": [2752, 1536], "4K": [5504, 3072] },
  "21:9": { "1K": [1584, 672], "2K": [3168, 1344], "4K": [6336, 2688] },
};

export function resolveImageDimensions(
  aspect: string | undefined,
  resolution: string | undefined,
): { width: number; height: number } {
  const aspectKey = aspect && Object.hasOwn(RESOLUTION_TABLE, aspect) ? aspect : "1:1";
  const resKey = resolution && (resolution === "1K" || resolution === "2K" || resolution === "4K") ? resolution : "1K";
  const pair = RESOLUTION_TABLE[aspectKey]?.[resKey] ?? [1024, 1024];
  return { width: pair[0], height: pair[1] };
}

export const LOOM_MEDIA_PROVIDERS: readonly LoomMediaProviderSpec[] = [
  {
    id: "codex",
    label: "Codex CLI",
    hint: "通过本机已登录的 Codex CLI 原生生图（无需额外 API 密钥）",
    transport: "cli",
    integrated: true,
    capabilities: ["image"],
    credentialsRequired: false,
  },
  {
    id: "grok-cli",
    label: "Grok CLI",
    hint: "通过本机已登录的 Grok CLI 原生生图、改图与生视频（无需额外 API 密钥）",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    credentialsRequired: false,
  },
  {
    id: "volcengine",
    label: "火山方舟 Ark（豆包）",
    hint: "Seedream 图像生成与 Seedance 2.0 / 1.0 视频生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    docsUrl: "https://console.volcengine.com/ark",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "doubao-seedream-4-5-251128",
  },
  {
    id: "nanobanana",
    label: "Nano Banana（Gemini）",
    hint: "Google Gemini 图像生成（支持官方地址或自定义中转网关）",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    docsUrl: "https://ai.google.dev",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "gemini-3.1-flash-image-preview",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "统一聚合网关（生图 + Seedance / Veo 3.1 / Wan / Kling 视频生成）",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/settings/keys",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "google/gemini-3.1-flash-image",
  },
  {
    id: "openai",
    label: "OpenAI",
    hint: "gpt-image-2 / gpt-image-1.5 / dall-e-3（支持透明底抠图）",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    defaultBaseUrl: "https://api.openai.com/v1",
    docsUrl: "https://platform.openai.com/api-keys",
    credentialsRequired: true,
  },
  {
    id: "grok",
    label: "xAI Grok API",
    hint: "grok-imagine-image & grok-imagine-video（使用 XAI_API_KEY 直接调用）",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    defaultBaseUrl: "https://api.x.ai/v1",
    docsUrl: "https://console.x.ai",
    credentialsRequired: true,
  },
  {
    id: "minimax",
    label: "MiniMax",
    hint: "image-01 文生图与主体参考生图",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    defaultBaseUrl: "https://api.minimax.io",
    docsUrl: "https://platform.minimaxi.com",
    credentialsRequired: true,
  },
  {
    id: "custom-image",
    label: "自定义图像 API",
    hint: "OpenAI 兼容 /v1/images/generations 与 /edits 接口",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    credentialsRequired: false,
    supportsCustomModel: true,
    customModelPlaceholder: "my-image-model",
  },
  {
    id: "midjourney",
    label: "Midjourney 网关",
    hint: "填写第三方 Midjourney 兼容网关地址与密钥",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "midjourney",
  },
];

const TRANSPARENT_IMAGE_EDIT: LoomMediaImageCapabilities = {
  imageEdit: true,
  transparentBackground: true,
};

const BASIC_IMAGE_EDIT: LoomMediaImageCapabilities = {
  imageEdit: true,
  transparentBackground: false,
};

export const LOOM_IMAGE_MODELS: readonly LoomMediaModelSpec[] = [
  {
    id: "codex-gpt-image-2",
    label: "gpt-image-2 (Codex CLI)",
    hint: "Codex CLI · 本机订阅免密钥生图与透明抠图",
    provider: "codex",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: TRANSPARENT_IMAGE_EDIT,
  },
  {
    id: "grok-cli-imagine",
    label: "Grok Imagine (Grok CLI)",
    hint: "Grok CLI · 本机订阅免密钥生图与改图",
    provider: "grok-cli",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "doubao-seedream-4-5-251128",
    label: "Seedream 4.5 (豆包)",
    hint: "火山方舟 · 高清文生图与参考图生图",
    provider: "volcengine",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
    default: true,
  },
  {
    id: "doubao-seedream-3-0-t2i-250415",
    label: "Seedream 3.0 (豆包)",
    hint: "火山方舟 · 文生图",
    provider: "volcengine",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "doubao-seededit-3-0-i2i-250628",
    label: "SeedEdit 3.0 (豆包)",
    hint: "火山方舟 · 图像编辑",
    provider: "volcengine",
    transport: "api",
    caps: ["i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "gemini-3.1-flash-image-preview",
    label: "Nano Banana 2 (Gemini 3.1 Flash)",
    hint: "Google Gemini · 高速生图与参考改图",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "gemini-3-pro-image-preview",
    label: "Nano Banana Pro (Gemini 3 Pro)",
    hint: "Google Gemini · 高精生图与文字渲染",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "openrouter/google/gemini-3.1-flash-image",
    label: "Nano Banana 2 (OpenRouter)",
    hint: "OpenRouter · Gemini 3.1 Flash Image",
    provider: "openrouter",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "openrouter/google/gemini-3-pro-image",
    label: "Nano Banana Pro (OpenRouter)",
    hint: "OpenRouter · Gemini 3 Pro Image",
    provider: "openrouter",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "openrouter/black-forest-labs/flux.2-pro",
    label: "FLUX.2 Pro (OpenRouter)",
    hint: "OpenRouter · Black Forest Labs",
    provider: "openrouter",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "openrouter/bytedance-seed/seedream-4.5",
    label: "Seedream 4.5 (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedream",
    provider: "openrouter",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "openrouter/recraft/recraft-v4.1",
    label: "Recraft v4.1 (OpenRouter)",
    hint: "OpenRouter · 品牌设计与矢量感生图",
    provider: "openrouter",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "gpt-image-2",
    label: "gpt-image-2 (OpenAI)",
    hint: "OpenAI · 4K 原生多模态生图与透明底抠图",
    provider: "openai",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: TRANSPARENT_IMAGE_EDIT,
  },
  {
    id: "gpt-image-1.5",
    label: "gpt-image-1.5 (OpenAI)",
    hint: "OpenAI · 高速生图与透明底抠图",
    provider: "openai",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: TRANSPARENT_IMAGE_EDIT,
  },
  {
    id: "gpt-image-1",
    label: "gpt-image-1 (OpenAI)",
    hint: "OpenAI · 标准图像生成与编辑",
    provider: "openai",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: TRANSPARENT_IMAGE_EDIT,
  },
  {
    id: "dall-e-3",
    label: "dall-e-3 (OpenAI)",
    hint: "OpenAI · 经典文生图",
    provider: "openai",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "grok-imagine-image",
    label: "grok-imagine-image (xAI API)",
    hint: "xAI Grok API · 文生图",
    provider: "grok",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "minimax-image-01",
    label: "image-01 (MiniMax)",
    hint: "MiniMax · 文生图与主体参考",
    provider: "minimax",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "custom-image",
    label: "自定义图像模型",
    hint: "OpenAI 兼容接口",
    provider: "custom-image",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "midjourney",
    label: "Midjourney",
    hint: "Midjourney 网关",
    provider: "midjourney",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
];

export const LOOM_VIDEO_MODELS: readonly LoomMediaModelSpec[] = [
  {
    id: "grok-cli-imagine-video",
    label: "Grok Imagine Video (Grok CLI)",
    hint: "Grok CLI · 本机订阅免密钥文生视频 / 图生视频 / 多图全能参考",
    provider: "grok-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "omni", "audio"],
    default: true,
  },
  {
    id: "doubao-seedance-2-0-260128",
    label: "Seedance 2.0 (火山方舟)",
    hint: "火山方舟 · 首尾帧与多模态全能参考视频生成",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "doubao-seedance-2-0-fast-260128",
    label: "Seedance 2.0 Fast (火山方舟)",
    hint: "火山方舟 · 高速首尾帧与多模态全能参考",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "doubao-seedance-1-0-pro-250528",
    label: "Seedance 1.0 Pro (火山方舟)",
    hint: "火山方舟 · 稳定旗舰视频生成",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
  },
  {
    id: "doubao-seedance-1-0-lite-i2v-250428",
    label: "Seedance 1.0 Lite I2V (火山方舟)",
    hint: "火山方舟 · 轻量图生视频 / 首尾帧",
    provider: "volcengine",
    transport: "api",
    caps: ["i2v", "firstlast"],
  },
  {
    id: "doubao-seedance-1-0-lite-t2v-250428",
    label: "Seedance 1.0 Lite T2V (火山方舟)",
    hint: "火山方舟 · 轻量文生视频",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v"],
  },
  {
    id: "openrouter/bytedance/seedance-2.0:1080p",
    label: "Seedance 2.0 1080p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 1080p（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "openrouter/bytedance/seedance-2.0",
    label: "Seedance 2.0 720p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 720p（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "openrouter/bytedance/seedance-2.0:480p",
    label: "Seedance 2.0 480p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 480p 快速预览",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "openrouter/google/veo-3.1",
    label: "Veo 3.1 (OpenRouter)",
    hint: "OpenRouter · Google Veo 3.1 原生音画同步",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "openrouter/alibaba/wan-2.7",
    label: "Wan 2.7 (OpenRouter)",
    hint: "OpenRouter · 通义万相 Wan 2.7",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
  },
  {
    id: "openrouter/kwaivgi/kling-v3.0-pro",
    label: "Kling v3.0 Pro (OpenRouter)",
    hint: "OpenRouter · 可灵 v3.0 Pro（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
  },
  {
    id: "grok-imagine-video",
    label: "Grok Imagine Video (xAI API)",
    hint: "xAI Grok API · 720p 带音频视频生成（最长 15s）",
    provider: "grok",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
  },
];

const MODEL_ALIASES: Readonly<Record<string, string>> = {
  "codex-gpt2": "codex-gpt-image-2",
};

export function canonicalizeLoomMediaModelId(rawId: string | undefined): string | undefined {
  if (!rawId) return undefined;
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  return MODEL_ALIASES[trimmed] ?? trimmed;
}

export function findLoomImageModel(rawId: string | undefined): LoomMediaModelSpec | undefined {
  const canonical = canonicalizeLoomMediaModelId(rawId);
  if (!canonical) return undefined;
  return LOOM_IMAGE_MODELS.find((model) => model.id === canonical);
}

export function findLoomVideoModel(rawId: string | undefined): LoomMediaModelSpec | undefined {
  const canonical = canonicalizeLoomMediaModelId(rawId);
  if (!canonical) return undefined;
  return LOOM_VIDEO_MODELS.find((model) => model.id === canonical);
}

export function findLoomMediaProvider(id: LoomMediaProviderId | string): LoomMediaProviderSpec | undefined {
  return LOOM_MEDIA_PROVIDERS.find((provider) => provider.id === id);
}

export function cutoutCapabilityError(model: LoomMediaModelSpec): string | null {
  const caps = model.imageCapabilities;
  if (caps?.imageEdit === true && caps?.transparentBackground === true) return null;
  return `模型“${model.label}”不支持透明底抠图，请改用 Codex CLI (gpt-image-2) 或 OpenAI gpt-image 系列模型。`;
}

export function getLoomMediaModelsCatalog(): LoomMediaModelsResult {
  return {
    aspects: LOOM_MEDIA_ASPECTS,
    resolutions: LOOM_MEDIA_RESOLUTIONS,
    videoLengthsSec: LOOM_VIDEO_LENGTHS_SEC,
    image: LOOM_IMAGE_MODELS,
    video: LOOM_VIDEO_MODELS,
    providers: LOOM_MEDIA_PROVIDERS,
  };
}
