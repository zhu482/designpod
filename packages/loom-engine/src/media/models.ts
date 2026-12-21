import type {
  LoomBuiltInMediaProviderId,
  LoomMediaImageCapabilities,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
} from "@designpod/canvas-contracts/ipc";
import {
  getBaseCustomMediaProviderId,
  isDynamicCustomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import { isLoomZhLocale, pickLoomText } from "../locale-utils.js";

export const DESIGNPOD_MEDIA_ASPECTS = [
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
] as const;

export const DESIGNPOD_MEDIA_RESOLUTIONS = ["1K", "2K", "4K"] as const;

export const DESIGNPOD_VIDEO_LENGTHS_SEC = [3, 5, 8, 10, 15] as const;

export const DESIGNPOD_MUSIC_LENGTHS_SEC = [15, 30, 60, 120, 180] as const;

export type LoomMediaAspect = (typeof DESIGNPOD_MEDIA_ASPECTS)[number];
export type LoomMediaResolution = (typeof DESIGNPOD_MEDIA_RESOLUTIONS)[number];

const RESOLUTION_TABLE: Readonly<
  Record<string, Readonly<Record<string, readonly [number, number]>>>
> = {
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
  const resKey =
    resolution && (resolution === "1K" || resolution === "2K" || resolution === "4K")
      ? resolution
      : "1K";
  const pair = RESOLUTION_TABLE[aspectKey]?.[resKey] ?? [1024, 1024];
  return { width: pair[0], height: pair[1] };
}

export const DESIGNPOD_MEDIA_PROVIDERS: readonly LoomMediaProviderSpec[] = [
  {
    id: "codex",
    label: "Codex CLI",
    hint: "通过本机已登录的 Codex CLI 原生生图（无需额外 API 密钥）",
    transport: "cli",
    integrated: true,
    capabilities: ["image"],
    authMode: "cli",
    docsUrl: "https://github.com/openai/codex",
    credentialsRequired: false,
    cliGuide: {
      binary: "codex",
      installCommand: "npm install -g @openai/codex@latest",
      loginCommand: "codex login",
      cliProviderId: "codex",
      note: "使用 ChatGPT / Codex 本机订阅免密钥生图与透明抠图。",
    },
  },
  {
    id: "grok-cli",
    label: "Grok CLI",
    hint: "通过本机已登录的 Grok CLI 原生生图、改图与生视频（无需额外 API 密钥）",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://docs.x.ai/build/overview",
    credentialsRequired: false,
    cliGuide: {
      binary: "grok",
      installCommand: "前往 https://x.ai/cli 安装 Grok CLI",
      loginCommand: "grok login",
      cliProviderId: "grok",
      note: "支持本机订阅登录或 XAI_API_KEY，直接文生图、改图与生视频。",
    },
  },
  {
    id: "dreamina-cli",
    label: "即梦 Dreamina CLI",
    hint: "字节即梦官方 CLI · 浏览器或抖音扫码登录，直接用网页免费积分与会员生图/Seedance 生视频",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://jimeng.jianying.com",
    credentialsRequired: false,
    cliGuide: {
      binary: "dreamina",
      installCommand: "curl -fsSL https://jimeng.jianying.com/cli | bash",
      loginCommand: "dreamina login",
      cliProviderId: "dreamina-cli",
      note: "支持浏览器授权或 dreamina login --headless 终端扫码登录，直接共享即梦网页积分与 Seedance 视频额度。",
    },
  },
  {
    id: "kling-cli",
    label: "可灵 Kling CLI",
    hint: "快手可灵官方 CLI · 浏览器 OAuth 登录，直接用网页免费积分与会员生图/生视频",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://klingai.com",
    credentialsRequired: false,
    cliGuide: {
      binary: "kling",
      installCommand: "npm i -g @klingai/cli-cn --registry=https://registry.npmjs.org",
      loginCommand: "kling login",
      cliProviderId: "kling-cli",
      note: "国内站安装 @klingai/cli-cn，海外站安装 @klingai/cli-global；登录后自动发现当前账号可用模型与积分。",
    },
  },
  {
    id: "pixverse-cli",
    label: "PixVerse CLI",
    hint: "拍我 AI 官方 CLI · OAuth 设备码登录，直接调用 PixVerse / Seedance / Kling 多模型生图与生视频",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://github.com/PixVerseAI/cli",
    credentialsRequired: false,
    cliGuide: {
      binary: "pixverse",
      installCommand: "npm install -g pixverse",
      loginCommand: "pixverse auth login",
      cliProviderId: "pixverse-cli",
      note: "支持 OAuth 设备码授权，直接使用 PixVerse 订阅账号积分（需 Node.js 22.12+）。",
    },
  },
  {
    id: "minimax-cli",
    label: "MiniMax 海螺 CLI",
    hint: "MiniMax 官方 mmx CLI · OAuth 登录绑定 Token/Coding 套餐，支持 H3 生图与海螺视频生成",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://github.com/MiniMax-AI/cli",
    credentialsRequired: false,
    cliGuide: {
      binary: "mmx",
      installCommand: "npm install -g mmx-cli",
      loginCommand: "mmx auth login",
      cliProviderId: "minimax-cli",
      note: "支持浏览器 OAuth 登录或 API Key 登录，自动适配国际站与国内站。",
    },
  },
  {
    id: "ark-cli",
    label: "火山方舟 Ark CLI",
    hint: "火山方舟官方 arkcli · SSO 登录复用本地 profile，直接生图 (Seedream) 与生视频 (Seedance)",
    transport: "cli",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "cli",
    docsUrl: "https://www.npmjs.com/package/@volcengine/ark-cli",
    credentialsRequired: false,
    cliGuide: {
      binary: "arkcli",
      installCommand: "npm i -g @volcengine/ark-cli@latest --registry=https://registry.npmjs.org",
      loginCommand: "arkcli auth login",
      cliProviderId: "ark-cli",
      note: "直接复用本地 arkcli 激活的 profile 与默认生图/生视频模型。",
    },
  },
  {
    id: "fal",
    label: "FAL.ai",
    hint: "全模态聚合网关 · FLUX 2 / Nano Banana / Veo 3.1 / Kling / Seedance / MiniMax Music",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video", "music"],
    authMode: "api_key",
    defaultBaseUrl: "https://queue.fal.run",
    docsUrl: "https://fal.ai/dashboard/keys",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "fal-ai/flux-2-pro",
  },
  {
    id: "replicate",
    label: "Replicate",
    hint: "全模态云端模型聚合 · FLUX / Wan / Kling / MusicGen / Stable Audio",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video", "music"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.replicate.com/v1",
    docsUrl: "https://replicate.com/account/api-tokens",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "black-forest-labs/flux-1.1-pro-ultra",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "统一聚合网关（生图 + Seedance / Veo 3.1 / Wan / Kling 视频生成）",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/settings/keys",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "google/gemini-3.1-flash-image",
  },
  {
    id: "volcengine",
    label: "火山方舟 Ark（豆包）",
    hint: "Seedream 图像生成与 Seedance 2.0 / 1.0 视频生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    docsUrl: "https://console.volcengine.com/ark",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "doubao-seedream-4-5-251128",
  },
  {
    id: "nanobanana",
    label: "Google Gemini（Nano Banana / Veo / Lyria）",
    hint: "Google Gemini / Imagen 4 生图、Veo 3.1 视频与 Lyria 音乐生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video", "music"],
    authMode: "api_key",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    docsUrl: "https://ai.google.dev",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "gemini-3.1-flash-image-preview",
  },
  {
    id: "openai",
    label: "OpenAI",
    hint: "gpt-image-2 / gpt-image-1.5 透明抠图生图，以及 Sora 2 视频生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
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
    authMode: "api_key",
    defaultBaseUrl: "https://api.x.ai/v1",
    docsUrl: "https://console.x.ai",
    credentialsRequired: true,
  },
  {
    id: "minimax",
    label: "MiniMax（海螺）",
    hint: "image-01 生图、Hailuo 2.3 视频生成与 music-2.0 音乐生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video", "music"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.minimax.io",
    docsUrl: "https://platform.minimaxi.com",
    credentialsRequired: true,
  },
  {
    id: "kling",
    label: "可灵 Kling 官方",
    hint: "可灵官方 AK/SK 鉴权 · Kling 图像与 2.6 / 2.1 视频生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "ak_sk",
    defaultBaseUrl: "https://api-beijing.klingai.com",
    docsUrl: "https://app.klingai.com/cn/dev/document-api",
    credentialsRequired: true,
  },
  {
    id: "dashscope",
    label: "阿里云百炼（通义万相）",
    hint: "通义万相 Wan 2.6 图像与视频异步生成（DASHSCOPE_API_KEY）",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://dashscope.aliyuncs.com",
    docsUrl: "https://bailian.console.aliyun.com",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "wan2.6-t2i",
  },
  {
    id: "siliconflow",
    label: "硅基流动 SiliconFlow",
    hint: "FLUX / Kolors 生图与 Wan 视频国内高速接入",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    docsUrl: "https://cloud.siliconflow.cn/account/ak",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "black-forest-labs/FLUX.1-pro",
  },
  {
    id: "bfl",
    label: "Black Forest Labs（FLUX）",
    hint: "FLUX 2 Pro / Kontext Pro / FLUX 1.1 Ultra 官方极速生图",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.bfl.ai",
    docsUrl: "https://api.bfl.ai",
    credentialsRequired: true,
  },
  {
    id: "ideogram",
    label: "Ideogram",
    hint: "Ideogram v3 高精文字排版与海报设计生图",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.ideogram.ai",
    docsUrl: "https://ideogram.ai/manage-api",
    credentialsRequired: true,
  },
  {
    id: "recraft",
    label: "Recraft",
    hint: "Recraft v3 品牌视觉、图标与矢量风格生图",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    authMode: "api_key",
    defaultBaseUrl: "https://external.api.recraft.ai",
    docsUrl: "https://www.recraft.ai/docs",
    credentialsRequired: true,
  },
  {
    id: "runway",
    label: "Runway",
    hint: "Runway Gen-4 Turbo / Aleph 视频生成与 Gen-4 生图",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.dev.runwayml.com",
    docsUrl: "https://dev.runwayml.com",
    credentialsRequired: true,
  },
  {
    id: "luma",
    label: "Luma Dream Machine",
    hint: "Ray 2 视频生成与 Photon 1 图像生成",
    transport: "api",
    integrated: true,
    capabilities: ["image", "video"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.lumalabs.ai",
    docsUrl: "https://lumalabs.ai/dream-machine/api/keys",
    credentialsRequired: true,
  },
  {
    id: "vidu",
    label: "Vidu（生数）",
    hint: "Vidu Q2 视频生成（文生视频 / 图生视频 / 首尾帧）",
    transport: "api",
    integrated: true,
    capabilities: ["video"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.vidu.cn",
    docsUrl: "https://platform.vidu.cn",
    credentialsRequired: true,
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    hint: "Eleven Music 商用音乐生成与 Sound Effects 音效合成",
    transport: "api",
    integrated: true,
    capabilities: ["music"],
    authMode: "api_key",
    defaultBaseUrl: "https://api.elevenlabs.io",
    docsUrl: "https://elevenlabs.io/app/settings/api-keys",
    credentialsRequired: true,
  },
  {
    id: "midjourney",
    label: "Midjourney 网关",
    hint: "填写第三方 Midjourney 兼容网关地址与密钥",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    authMode: "api_key",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "midjourney",
  },
  {
    id: "suno",
    label: "Suno 音乐网关",
    hint: "填写 Suno / New-API 兼容音乐网关地址与密钥",
    transport: "api",
    integrated: true,
    capabilities: ["music"],
    authMode: "api_key",
    credentialsRequired: true,
    supportsCustomModel: true,
    customModelPlaceholder: "chirp-v4.5",
  },
  {
    id: "custom-image",
    label: "自定义图像 API",
    hint: "OpenAI 兼容 /v1/images/generations 与 /edits 接口",
    transport: "api",
    integrated: true,
    capabilities: ["image"],
    authMode: "api_key",
    credentialsRequired: false,
    supportsCustomModel: true,
    customModelPlaceholder: "my-image-model",
  },
  {
    id: "custom-video",
    label: "自定义视频 API",
    hint: "OpenAI /v1/videos 或兼容中转视频接口",
    transport: "api",
    integrated: true,
    capabilities: ["video"],
    authMode: "api_key",
    credentialsRequired: false,
    supportsCustomModel: true,
    customModelPlaceholder: "sora-2",
  },
  {
    id: "custom-music",
    label: "自定义音乐 API",
    hint: "兼容 /v1/audio/generations 或自建音乐中转接口",
    transport: "api",
    integrated: true,
    capabilities: ["music"],
    authMode: "api_key",
    credentialsRequired: false,
    supportsCustomModel: true,
    customModelPlaceholder: "music-2.0",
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

export const DESIGNPOD_IMAGE_MODELS: readonly LoomMediaModelSpec[] = [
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
    id: "dreamina-cli-image",
    label: "即梦生图 (Dreamina CLI)",
    hint: "即梦 CLI · 本机账号免密钥文生图与参考图编辑",
    provider: "dreamina-cli",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "kling-cli-image",
    label: "可灵生图 (Kling CLI)",
    hint: "可灵 CLI · 本机账号免密钥文生图与参考图生图",
    provider: "kling-cli",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "pixverse-cli-image",
    label: "PixVerse 生图 (PixVerse CLI)",
    hint: "PixVerse CLI · 本机订阅免密钥文生图与参考改图",
    provider: "pixverse-cli",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "minimax-cli-image",
    label: "MiniMax 生图 (海螺 CLI)",
    hint: "MiniMax mmx CLI · 本机订阅免密钥文生图与 H3 多图编辑",
    provider: "minimax-cli",
    transport: "cli",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "ark-cli-image",
    label: "Seedream (火山方舟 CLI)",
    hint: "火山方舟 arkcli · 复用本地 profile 免密钥生图",
    provider: "ark-cli",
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
  {
    id: "fal/flux-2-pro",
    label: "FLUX.2 Pro (FAL)",
    hint: "FAL.ai · Black Forest Labs 最新旗舰生图",
    provider: "fal",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "fal/nano-banana-2",
    label: "Nano Banana 2 (FAL)",
    hint: "FAL.ai · Gemini 图像生成与编辑",
    provider: "fal",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "fal/gpt-image-2",
    label: "gpt-image-2 (FAL)",
    hint: "FAL.ai · OpenAI 多模态生图",
    provider: "fal",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: TRANSPARENT_IMAGE_EDIT,
  },
  {
    id: "fal/recraft-v3",
    label: "Recraft v3 (FAL)",
    hint: "FAL.ai · 品牌与矢量风格生图",
    provider: "fal",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "fal/ideogram-v3",
    label: "Ideogram v3 (FAL)",
    hint: "FAL.ai · 海报文字精准排版",
    provider: "fal",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "replicate/black-forest-labs/flux-1.1-pro-ultra",
    label: "FLUX 1.1 Pro Ultra (Replicate)",
    hint: "Replicate · 高分辨率写实与构图",
    provider: "replicate",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "replicate/ideogram-ai/ideogram-v3-turbo",
    label: "Ideogram v3 Turbo (Replicate)",
    hint: "Replicate · 快速海报与字体渲染",
    provider: "replicate",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "imagen-4.0-generate-001",
    label: "Imagen 4 (Google Gemini)",
    hint: "Google Gemini · 高质感摄影级生图",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "kling-v2-1",
    label: "可灵 Kling v2.1 (官方)",
    hint: "可灵官方 · 高精文生图与参考图生图",
    provider: "kling",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "kling-v2",
    label: "可灵 Kling v2 (官方)",
    hint: "可灵官方 · 经典文生图",
    provider: "kling",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "dashscope/wan2.6-t2i",
    label: "通义万相 Wan 2.6 (百炼)",
    hint: "阿里云百炼 · 高清中英文排版生图",
    provider: "dashscope",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "dashscope/flux-schnell",
    label: "FLUX Schnell (百炼)",
    hint: "阿里云百炼 · 极速生图",
    provider: "dashscope",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "siliconflow/black-forest-labs/FLUX.1-pro",
    label: "FLUX.1 Pro (硅基流动)",
    hint: "硅基流动 · FLUX 旗舰图像生成",
    provider: "siliconflow",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "siliconflow/Kwai-Kolors/Kolors",
    label: "可图 Kolors (硅基流动)",
    hint: "硅基流动 · 中文语境高美感生图",
    provider: "siliconflow",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "bfl/flux-2-pro",
    label: "FLUX.2 Pro (BFL 官方)",
    hint: "Black Forest Labs · 旗舰写实生图与编辑",
    provider: "bfl",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "bfl/flux-pro-1.1-ultra",
    label: "FLUX 1.1 Pro Ultra (BFL 官方)",
    hint: "Black Forest Labs · 4MP 超高分辨率",
    provider: "bfl",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "bfl/flux-kontext-pro",
    label: "FLUX Kontext Pro (BFL 官方)",
    hint: "Black Forest Labs · 一致性参考编辑",
    provider: "bfl",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "ideogram/v3",
    label: "Ideogram v3 (官方)",
    hint: "Ideogram · 精准字体渲染与商业平面",
    provider: "ideogram",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "ideogram/v3-turbo",
    label: "Ideogram v3 Turbo (官方)",
    hint: "Ideogram · 高速排版生图",
    provider: "ideogram",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "recraft/recraftv3",
    label: "Recraft v3 (官方)",
    hint: "Recraft · 商业插画、3D 与设计系统",
    provider: "recraft",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "recraft/recraftv3-svg",
    label: "Recraft v3 SVG (官方)",
    hint: "Recraft · 矢量图标与可编辑图形",
    provider: "recraft",
    transport: "api",
    caps: ["t2i"],
  },
  {
    id: "runway/gen4-image",
    label: "Runway Gen-4 Image",
    hint: "Runway · 电影质感角色一致性生图",
    provider: "runway",
    transport: "api",
    caps: ["t2i", "i2i"],
    imageCapabilities: BASIC_IMAGE_EDIT,
  },
  {
    id: "luma/photon-1",
    label: "Luma Photon 1",
    hint: "Luma Dream Machine · 创意光影生图",
    provider: "luma",
    transport: "api",
    caps: ["t2i"],
  },
];

export const DESIGNPOD_VIDEO_MODELS: readonly LoomMediaModelSpec[] = [
  {
    id: "grok-cli-imagine-video",
    label: "Grok Imagine Video (Grok CLI)",
    hint: "Grok CLI · 本机订阅免密钥文生视频 / 图生视频",
    provider: "grok-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10, 15], audio: true },
    default: true,
  },
  {
    id: "dreamina-cli-video",
    label: "即梦 Seedance (Dreamina CLI)",
    hint: "即梦 CLI · 本机账号免密钥文生视频 / 图生视频 / 首尾帧",
    provider: "dreamina-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "firstlast", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10], audio: true },
  },
  {
    id: "kling-cli-video",
    label: "可灵视频 (Kling CLI)",
    hint: "可灵 CLI · 本机账号免密钥文生视频 / 图生视频 / 首尾帧",
    provider: "kling-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "firstlast", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10], audio: true },
  },
  {
    id: "pixverse-cli-video",
    label: "PixVerse 视频 (PixVerse CLI)",
    hint: "PixVerse CLI · 本机订阅免密钥文生视频 / 图生视频 / 过渡帧",
    provider: "pixverse-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "firstlast", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 8], audio: true },
  },
  {
    id: "minimax-cli-video",
    label: "海螺视频 (MiniMax CLI)",
    hint: "MiniMax mmx CLI · 本机订阅免密钥 Hailuo / H3 文生、图生与首尾帧视频",
    provider: "minimax-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p"], lengths: [6] },
  },
  {
    id: "ark-cli-video",
    label: "Seedance (火山方舟 CLI)",
    hint: "火山方舟 arkcli · 复用本地 profile 免密钥文生视频与首尾帧视频",
    provider: "ark-cli",
    transport: "cli",
    caps: ["t2v", "i2v", "firstlast", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10], audio: true },
  },
  {
    id: "doubao-seedance-2-0-260128",
    label: "Seedance 2.0 (火山方舟)",
    hint: "火山方舟 · 首尾帧与多模态全能参考视频生成",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 8, 10], audio: true },
  },
  {
    id: "doubao-seedance-2-0-fast-260128",
    label: "Seedance 2.0 Fast (火山方舟)",
    hint: "火山方舟 · 高速首尾帧与多模态全能参考",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 8, 10], audio: true },
  },
  {
    id: "doubao-seedance-1-0-pro-250528",
    label: "Seedance 1.0 Pro (火山方舟)",
    hint: "火山方舟 · 稳定旗舰视频生成",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "doubao-seedance-1-0-lite-i2v-250428",
    label: "Seedance 1.0 Lite I2V (火山方舟)",
    hint: "火山方舟 · 轻量图生视频 / 首尾帧",
    provider: "volcengine",
    transport: "api",
    caps: ["i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "doubao-seedance-1-0-lite-t2v-250428",
    label: "Seedance 1.0 Lite T2V (火山方舟)",
    hint: "火山方舟 · 轻量文生视频",
    provider: "volcengine",
    transport: "api",
    caps: ["t2v"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "openrouter/bytedance/seedance-2.0:1080p",
    label: "Seedance 2.0 1080p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 1080p（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["1080p"], lengths: [5, 8, 10], audio: true },
  },
  {
    id: "openrouter/bytedance/seedance-2.0",
    label: "Seedance 2.0 720p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 720p（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 8, 10], audio: true },
  },
  {
    id: "openrouter/bytedance/seedance-2.0:480p",
    label: "Seedance 2.0 480p (OpenRouter)",
    hint: "OpenRouter · ByteDance Seedance 480p 快速预览",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["480p"], lengths: [5, 8, 10], audio: true },
  },
  {
    id: "openrouter/google/veo-3.1",
    label: "Veo 3.1 (OpenRouter)",
    hint: "OpenRouter · Google Veo 3.1 原生音画同步",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 8], audio: true },
  },
  {
    id: "openrouter/alibaba/wan-2.7",
    label: "Wan 2.7 (OpenRouter)",
    hint: "OpenRouter · 通义万相 Wan 2.7",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "openrouter/kwaivgi/kling-v3.0-pro",
    label: "Kling v3.0 Pro (OpenRouter)",
    hint: "OpenRouter · 可灵 v3.0 Pro（支持全能参考）",
    provider: "openrouter",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "omni", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10], audio: true },
  },
  {
    id: "grok-imagine-video",
    label: "Grok Imagine Video (xAI API)",
    hint: "xAI Grok API · 720p 带音频视频生成（最长 15s）",
    provider: "grok",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 8, 10, 15], audio: true },
  },
  {
    id: "fal/veo3.1",
    label: "Veo 3.1 (FAL)",
    hint: "FAL.ai · Google Veo 3.1 原生音画同步",
    provider: "fal",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
  },
  {
    id: "fal/kling-v3-pro",
    label: "Kling v3 Pro (FAL)",
    hint: "FAL.ai · 可灵 v3 Pro 电影级运动",
    provider: "fal",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast", "audio"],
  },
  {
    id: "fal/seedance-v1.5-pro",
    label: "Seedance 1.5 Pro (FAL)",
    hint: "FAL.ai · ByteDance Seedance 视频生成",
    provider: "fal",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
  },
  {
    id: "fal/wan-2.6",
    label: "Wan 2.6 (FAL)",
    hint: "FAL.ai · 通义万相 2.6 视频生成",
    provider: "fal",
    transport: "api",
    caps: ["t2v", "i2v"],
  },
  {
    id: "replicate/wan-video/wan-2.5-t2v",
    label: "Wan 2.5 (Replicate)",
    hint: "Replicate · 通义万相开源视频生成",
    provider: "replicate",
    transport: "api",
    caps: ["t2v", "i2v"],
  },
  {
    id: "replicate/kwaivgi/kling-v2.1",
    label: "Kling v2.1 (Replicate)",
    hint: "Replicate · 可灵 v2.1 视频生成",
    provider: "replicate",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
  },
  {
    id: "veo-3.1-generate-preview",
    label: "Veo 3.1 (Google Gemini)",
    hint: "Google Gemini · 原生音频视频生成",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
    videoCapabilities: {
      resolutions: ["720p", "1080p"],
      lengths: [4, 6, 8],
      aspects: ["16:9", "9:16"],
      audio: true,
    },
  },
  {
    id: "veo-3.0-fast-generate-001",
    label: "Veo 3.0 Fast (Google Gemini)",
    hint: "Google Gemini · 高速音画同步视频生成",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
    videoCapabilities: {
      resolutions: ["720p", "1080p"],
      lengths: [4, 6, 8],
      aspects: ["16:9", "9:16"],
      audio: true,
    },
  },
  {
    id: "sora-2",
    label: "Sora 2 (OpenAI)",
    hint: "OpenAI · 物理一致性与叙事镜头文生视频",
    provider: "openai",
    transport: "api",
    caps: ["t2v", "audio"],
    videoCapabilities: {
      resolutions: ["720p"],
      lengths: [4, 8],
      aspects: ["16:9", "9:16"],
      audio: true,
    },
  },
  {
    id: "sora-2-pro",
    label: "Sora 2 Pro (OpenAI)",
    hint: "OpenAI · 旗舰高分辨率 Sora 文生视频",
    provider: "openai",
    transport: "api",
    caps: ["t2v", "audio"],
    videoCapabilities: {
      resolutions: ["720p"],
      lengths: [4, 8],
      aspects: ["16:9", "9:16"],
      audio: true,
    },
  },
  {
    id: "minimax-hailuo-2.3",
    label: "Hailuo 2.3 (MiniMax)",
    hint: "MiniMax 海螺 · 电影运镜与高表现力生成",
    provider: "minimax",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [6, 10] },
  },
  {
    id: "minimax-hailuo-02",
    label: "Hailuo 02 (MiniMax)",
    hint: "MiniMax 海螺 · 1080p 首尾帧视频生成",
    provider: "minimax",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [6, 10] },
  },
  {
    id: "kling-v2-6",
    label: "可灵 Kling v2.6 (官方)",
    hint: "可灵官方 · 音画同出与自然动作控制",
    provider: "kling",
    transport: "api",
    caps: ["t2v", "i2v", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10], audio: true },
  },
  {
    id: "kling-v2-1-master",
    label: "可灵 Kling v2.1 Master (官方)",
    hint: "可灵官方 · 大师版旗舰运动质量",
    provider: "kling",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "kling-v1-6",
    label: "可灵 Kling v1.6 (官方)",
    hint: "可灵官方 · 高性价比标准版",
    provider: "kling",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10] },
  },
  {
    id: "dashscope/wan2.6-t2v",
    label: "通义万相 Wan 2.6 T2V (百炼)",
    hint: "阿里云百炼 · 多镜头叙事文生视频",
    provider: "dashscope",
    transport: "api",
    caps: ["t2v", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10], audio: true },
  },
  {
    id: "dashscope/wan2.6-i2v",
    label: "通义万相 Wan 2.6 I2V (百炼)",
    hint: "阿里云百炼 · 高保真图生视频",
    provider: "dashscope",
    transport: "api",
    caps: ["i2v", "audio"],
    videoCapabilities: { resolutions: ["720p", "1080p"], lengths: [5, 10], audio: true },
  },
  {
    id: "siliconflow/Wan-AI/Wan2.2-T2V-A14B",
    label: "Wan 2.2 A14B (硅基流动)",
    hint: "硅基流动 · 通义万相 MoE 视频生成",
    provider: "siliconflow",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5] },
  },
  {
    id: "runway/gen4-turbo",
    label: "Runway Gen-4 Turbo",
    hint: "Runway · 极速图生视频与镜头控制",
    provider: "runway",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10] },
  },
  {
    id: "runway/gen4-aleph",
    label: "Runway Gen-4 Aleph",
    hint: "Runway · 旗舰影视级视频创作",
    provider: "runway",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 10] },
  },
  {
    id: "luma/ray-2",
    label: "Luma Ray 2",
    hint: "Luma Dream Machine · 大尺度流畅运镜与首尾帧",
    provider: "luma",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 9] },
  },
  {
    id: "luma/ray-flash-2",
    label: "Luma Ray Flash 2",
    hint: "Luma Dream Machine · 快速出片",
    provider: "luma",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p"], lengths: [5, 9] },
  },
  {
    id: "vidu/q2-pro",
    label: "Vidu Q2 Pro (生数)",
    hint: "Vidu 官方 · 首尾帧与多主体一致性视频",
    provider: "vidu",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p"], lengths: [4, 5, 6, 8] },
  },
  {
    id: "vidu/q2-turbo",
    label: "Vidu Q2 Turbo (生数)",
    hint: "Vidu 官方 · 高速动态生成",
    provider: "vidu",
    transport: "api",
    caps: ["t2v", "i2v", "firstlast"],
    videoCapabilities: { resolutions: ["720p"], lengths: [4, 5, 6, 8] },
  },
  {
    id: "vidu/2.0",
    label: "Vidu 2.0 (生数)",
    hint: "Vidu 官方 · 稳定通用视频生成",
    provider: "vidu",
    transport: "api",
    caps: ["t2v", "i2v"],
    videoCapabilities: { resolutions: ["720p"], lengths: [4, 5, 6, 8] },
  },
  {
    id: "custom-video",
    label: "自定义视频模型",
    hint: "OpenAI /v1/videos 或兼容中转接口",
    provider: "custom-video",
    transport: "api",
    caps: ["t2v", "i2v"],
  },
];

export const DESIGNPOD_MUSIC_MODELS: readonly LoomMediaModelSpec[] = [
  {
    id: "minimax-music-2.0",
    label: "MiniMax Music 2.0",
    hint: "MiniMax · 完整人声歌曲、歌词编曲与广播级立体声",
    provider: "minimax",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
    default: true,
  },
  {
    id: "minimax-music-1.5",
    label: "MiniMax Music 1.5",
    hint: "MiniMax · 快速旋律与人声歌曲生成",
    provider: "minimax",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "elevenlabs/music-v1",
    label: "Eleven Music (ElevenLabs)",
    hint: "ElevenLabs · 商用授权级完整人声与配乐创作",
    provider: "elevenlabs",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "elevenlabs/sound-effects-v2",
    label: "Sound Effects v2 (ElevenLabs)",
    hint: "ElevenLabs · 影视拟音、环境音与转场音效",
    provider: "elevenlabs",
    transport: "api",
    caps: ["t2m", "sfx"],
  },
  {
    id: "lyria-3-clip-preview",
    label: "Lyria 3 Clip (Google Gemini)",
    hint: "Google DeepMind · 30 秒高保真立体声配乐与片段",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "lyria-3-pro-preview",
    label: "Lyria 3 Pro (Google Gemini)",
    hint: "Google DeepMind · 最长 3 分钟完整编曲与人声歌曲",
    provider: "nanobanana",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "fal/minimax-music",
    label: "MiniMax Music (FAL)",
    hint: "FAL.ai · 免单独开户直接调用 MiniMax 人声音乐",
    provider: "fal",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "fal/ace-step",
    label: "ACE-Step (FAL)",
    hint: "FAL.ai · 开源高速完整歌词歌曲模型",
    provider: "fal",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "fal/stable-audio",
    label: "Stable Audio 2 (FAL)",
    hint: "FAL.ai · 背景配乐与音效生成",
    provider: "fal",
    transport: "api",
    caps: ["t2m", "instrumental", "sfx"],
  },
  {
    id: "replicate/meta/musicgen",
    label: "MusicGen (Replicate)",
    hint: "Replicate · Meta 开源旋律与配乐生成",
    provider: "replicate",
    transport: "api",
    caps: ["t2m", "instrumental"],
  },
  {
    id: "replicate/stability-ai/stable-audio-2.5",
    label: "Stable Audio 2.5 (Replicate)",
    hint: "Replicate · 长时长高清立体声配乐与音效",
    provider: "replicate",
    transport: "api",
    caps: ["t2m", "instrumental", "sfx"],
  },
  {
    id: "suno/chirp-v4.5",
    label: "Suno v4.5 (网关)",
    hint: "Suno 兼容网关 · 高表达力人声与复杂编曲",
    provider: "suno",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "suno/chirp-v4",
    label: "Suno v4 (网关)",
    hint: "Suno 兼容网关 · 稳定流行与配乐生成",
    provider: "suno",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "suno/chirp-v3.5",
    label: "Suno v3.5 (网关)",
    hint: "Suno 兼容网关 · 快速歌曲草稿",
    provider: "suno",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "custom-music",
    label: "自定义音乐模型",
    hint: "兼容 /v1/audio/generations 或自建音乐中转接口",
    provider: "custom-music",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental", "sfx"],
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
  return DESIGNPOD_IMAGE_MODELS.find((model) => model.id === canonical);
}

export function findLoomVideoModel(rawId: string | undefined): LoomMediaModelSpec | undefined {
  const canonical = canonicalizeLoomMediaModelId(rawId);
  if (!canonical) return undefined;
  return DESIGNPOD_VIDEO_MODELS.find((model) => model.id === canonical);
}

export function findLoomMusicModel(rawId: string | undefined): LoomMediaModelSpec | undefined {
  const canonical = canonicalizeLoomMediaModelId(rawId);
  if (!canonical) return undefined;
  return DESIGNPOD_MUSIC_MODELS.find((model) => model.id === canonical);
}

export function buildCustomMediaProviderSpec(
  id: LoomMediaProviderId,
  customLabel?: string,
  locale?: string | null,
): LoomMediaProviderSpec | undefined {
  const baseId = getBaseCustomMediaProviderId(id);
  if (!baseId) return undefined;
  const base = DESIGNPOD_MEDIA_PROVIDERS.find((provider) => provider.id === baseId);
  if (!base) return undefined;
  const localized = localizeMediaProvider(base, locale);
  const cleanLabel = customLabel?.trim();
  return {
    ...localized,
    id,
    ...(cleanLabel ? { label: cleanLabel } : {}),
  };
}

export function buildCustomMediaModelSpec(
  providerId: LoomMediaProviderId,
  options?: {
    readonly modelName?: string;
    readonly providerLabel?: string;
    readonly locale?: string | null;
  },
): LoomMediaModelSpec | undefined {
  const baseId = getBaseCustomMediaProviderId(providerId);
  if (!baseId) return undefined;
  const baseModel =
    baseId === "custom-image"
      ? DESIGNPOD_IMAGE_MODELS.find((m) => m.id === "custom-image")
      : baseId === "custom-video"
        ? DESIGNPOD_VIDEO_MODELS.find((m) => m.id === "custom-video")
        : DESIGNPOD_MUSIC_MODELS.find((m) => m.id === "custom-music");
  if (!baseModel) return undefined;
  const localized = localizeMediaModel(baseModel, options?.locale);
  const cleanModel = options?.modelName?.trim();
  const cleanProviderLabel = options?.providerLabel?.trim();
  return {
    ...localized,
    id: providerId,
    provider: providerId,
    ...(cleanModel
      ? { label: cleanModel }
      : cleanProviderLabel
        ? { label: cleanProviderLabel }
        : {}),
    ...(cleanProviderLabel ? { hint: `${cleanProviderLabel} · ${localized.hint}` } : {}),
  };
}

export function findLoomMediaProvider(
  id: LoomMediaProviderId | string,
): LoomMediaProviderSpec | undefined {
  const direct = DESIGNPOD_MEDIA_PROVIDERS.find((provider) => provider.id === id);
  if (direct) return direct;
  if (isDynamicCustomMediaProviderId(id)) {
    return buildCustomMediaProviderSpec(id);
  }
  return undefined;
}

interface LocalizedCopy {
  readonly label?: string;
  readonly hint: string;
  readonly installCommand?: string;
  readonly note?: string;
}

export const DESIGNPOD_MEDIA_PROVIDER_EN: Readonly<
  Record<LoomBuiltInMediaProviderId, LocalizedCopy>
> = {
  codex: {
    hint: "Generate images via locally signed-in Codex CLI (no extra API key required)",
    note: "Uses your local ChatGPT / Codex subscription for keyless image generation and transparent cutouts.",
  },
  "grok-cli": {
    hint: "Generate/edit images and videos via locally signed-in Grok CLI (no extra API key required)",
    installCommand: "Visit https://x.ai/cli to install Grok CLI",
    note: "Supports local subscription login or XAI_API_KEY for direct text-to-image, image editing, and video generation.",
  },
  "dreamina-cli": {
    label: "Dreamina CLI",
    hint: "Official ByteDance Dreamina CLI · OAuth/QR sign-in using your web credits & membership for images and Seedance videos",
    note: "Sign in via browser or `dreamina login --headless` QR code to share your Dreamina web credits and membership.",
  },
  "kling-cli": {
    label: "Kling CLI",
    hint: "Official Kling AI CLI · Browser OAuth sign-in using your web credits & membership for images and videos",
    installCommand: "npm i -g @klingai/cli-global --registry=https://registry.npmjs.org",
    note: "Install `@klingai/cli-global` for global accounts or `@klingai/cli-cn` for China accounts; models are discovered live after sign-in.",
  },
  "pixverse-cli": {
    label: "PixVerse CLI",
    hint: "Official PixVerse CLI · OAuth device login using your subscription credits for video and image generation",
    note: "Uses OAuth device flow with your PixVerse subscription balance (requires Node.js 22.12+).",
  },
  "minimax-cli": {
    label: "MiniMax Hailuo CLI",
    hint: "Official MiniMax mmx CLI · OAuth sign-in for Token/Coding plans supporting H3 image and Hailuo video generation",
    note: "Supports browser OAuth or API key login with automatic Global / CN region detection.",
  },
  "ark-cli": {
    label: "Volcengine Ark CLI",
    hint: "Official Volcengine arkcli · SSO login reusing your local profile for Seedream images and Seedance videos",
    note: "Reuses the active local arkcli profile and its default image/video models.",
  },
  fal: {
    hint: "All-modality gateway · FLUX 2 / Nano Banana / Veo 3.1 / Kling / Seedance / MiniMax Music",
  },
  replicate: {
    hint: "Cloud model hub · FLUX / Wan / Kling / MusicGen / Stable Audio",
  },
  openrouter: {
    hint: "Unified gateway (Image + Seedance / Veo 3.1 / Wan / Kling video generation)",
  },
  volcengine: {
    label: "Volcengine Ark (Doubao)",
    hint: "Seedream image generation and Seedance 2.0 / 1.0 video generation",
  },
  nanobanana: {
    hint: "Google Gemini / Imagen 4 image generation, Veo 3.1 video, and Lyria music",
  },
  openai: {
    hint: "gpt-image-2 / gpt-image-1.5 transparent cutouts and Sora 2 video generation",
  },
  grok: {
    hint: "grok-imagine-image & grok-imagine-video (direct API via XAI_API_KEY)",
  },
  minimax: {
    label: "MiniMax (Hailuo)",
    hint: "image-01 image generation, Hailuo 2.3 video, and music-2.0 music generation",
  },
  kling: {
    label: "Kling Official",
    hint: "Official AK/SK auth · Kling image and 2.6 / 2.1 video generation",
  },
  dashscope: {
    label: "Alibaba Cloud Bailian (Wanx)",
    hint: "Tongyi Wanxiang Wan 2.6 async image and video generation (DASHSCOPE_API_KEY)",
  },
  siliconflow: {
    label: "SiliconFlow",
    hint: "High-speed FLUX / Kolors image and Wan video generation",
  },
  bfl: {
    hint: "Official FLUX 2 Pro / Kontext Pro / FLUX 1.1 Ultra ultra-fast image generation",
  },
  ideogram: {
    hint: "Ideogram v3 precision typography and poster design generation",
  },
  recraft: {
    hint: "Recraft v3 brand visuals, icons, and vector-style image generation",
  },
  runway: {
    hint: "Runway Gen-4 Turbo / Aleph video generation and Gen-4 image generation",
  },
  luma: {
    hint: "Ray 2 video generation and Photon 1 image generation",
  },
  vidu: {
    label: "Vidu (ShengShu)",
    hint: "Vidu Q2 video generation (text-to-video / image-to-video / first-last frame)",
  },
  elevenlabs: {
    hint: "Eleven Music commercial music generation and Sound Effects synthesis",
  },
  midjourney: {
    label: "Midjourney Gateway",
    hint: "Enter a third-party Midjourney-compatible gateway URL and API key",
  },
  suno: {
    label: "Suno Music Gateway",
    hint: "Enter a Suno / New-API compatible music gateway URL and API key",
  },
  "custom-image": {
    label: "Custom Image API",
    hint: "OpenAI-compatible /v1/images/generations and /edits endpoints",
  },
  "custom-video": {
    label: "Custom Video API",
    hint: "OpenAI /v1/videos or compatible relay video endpoint",
  },
  "custom-music": {
    label: "Custom Music API",
    hint: "Compatible with /v1/audio/generations or custom music relay endpoints",
  },
};

export const DESIGNPOD_MEDIA_MODEL_EN: Readonly<Record<string, LocalizedCopy>> = {
  // Image models
  "codex-gpt-image-2": {
    hint: "Codex CLI · Local subscription image generation & transparent cutout without API key",
  },
  "grok-cli-imagine": {
    hint: "Grok CLI · Local subscription image generation & editing without API key",
  },
  "dreamina-cli-image": {
    label: "Dreamina Image (Dreamina CLI)",
    hint: "Dreamina CLI · Keyless local account text-to-image and reference editing",
  },
  "kling-cli-image": {
    label: "Kling Image (Kling CLI)",
    hint: "Kling CLI · Keyless local account text-to-image and reference generation",
  },
  "pixverse-cli-image": {
    label: "PixVerse Image (PixVerse CLI)",
    hint: "PixVerse CLI · Keyless subscription text-to-image and image editing",
  },
  "minimax-cli-image": {
    label: "MiniMax Image (mmx CLI)",
    hint: "MiniMax mmx CLI · Keyless subscription text-to-image and H3 multi-image edits",
  },
  "ark-cli-image": {
    label: "Seedream (Ark CLI)",
    hint: "Volcengine arkcli · Local profile image generation",
  },
  "dreamina-cli-video": {
    label: "Dreamina Seedance (Dreamina CLI)",
    hint: "Dreamina CLI · Keyless text/image/start-end-frame/omni video generation",
  },
  "kling-cli-video": {
    label: "Kling Video (Kling CLI)",
    hint: "Kling CLI · Keyless text/image/start-end-frame/omni video generation",
  },
  "pixverse-cli-video": {
    label: "PixVerse Video (PixVerse CLI)",
    hint: "PixVerse CLI · Keyless video, transition, and reference generation",
  },
  "minimax-cli-video": {
    label: "Hailuo Video (mmx CLI)",
    hint: "MiniMax mmx CLI · Keyless Hailuo / H3 text and image-to-video generation",
  },
  "ark-cli-video": {
    label: "Seedance (Ark CLI)",
    hint: "Volcengine arkcli · Local profile text and start-end-frame video generation",
  },
  "doubao-seedream-4-5-251128": {
    label: "Seedream 4.5 (Doubao)",
    hint: "Volcengine Ark · HD text-to-image and reference image-to-image",
  },
  "doubao-seedream-3-0-t2i-250415": {
    label: "Seedream 3.0 (Doubao)",
    hint: "Volcengine Ark · Text-to-image",
  },
  "doubao-seededit-3-0-i2i-250628": {
    label: "SeedEdit 3.0 (Doubao)",
    hint: "Volcengine Ark · Image editing",
  },
  "gemini-3.1-flash-image-preview": {
    hint: "Google Gemini · Fast image generation and reference editing",
  },
  "gemini-3-pro-image-preview": {
    hint: "Google Gemini · High-precision image generation and text rendering",
  },
  "openrouter/google/gemini-3.1-flash-image": {
    hint: "OpenRouter · Gemini 3.1 Flash Image",
  },
  "openrouter/google/gemini-3-pro-image": {
    hint: "OpenRouter · Gemini 3 Pro Image",
  },
  "openrouter/black-forest-labs/flux.2-pro": {
    hint: "OpenRouter · Black Forest Labs",
  },
  "openrouter/bytedance-seed/seedream-4.5": {
    hint: "OpenRouter · ByteDance Seedream",
  },
  "openrouter/recraft/recraft-v4.1": {
    hint: "OpenRouter · Brand design and vector-style generation",
  },
  "gpt-image-2": {
    hint: "OpenAI · 4K native multimodal generation and transparent background cutout",
  },
  "gpt-image-1.5": {
    hint: "OpenAI · Fast image generation and transparent background cutout",
  },
  "gpt-image-1": {
    hint: "OpenAI · Standard image generation and editing",
  },
  "dall-e-3": {
    hint: "OpenAI · Classic text-to-image",
  },
  "grok-imagine-image": {
    hint: "xAI Grok API · Text-to-image",
  },
  "minimax-image-01": {
    hint: "MiniMax · Text-to-image and subject reference",
  },
  "custom-image": {
    label: "Custom Image Model",
    hint: "OpenAI-compatible endpoint",
  },
  midjourney: {
    hint: "Midjourney Gateway",
  },
  "fal/flux-2-pro": {
    hint: "FAL.ai · Black Forest Labs flagship image generation",
  },
  "fal/nano-banana-2": {
    hint: "FAL.ai · Gemini image generation and editing",
  },
  "fal/gpt-image-2": {
    hint: "FAL.ai · OpenAI multimodal image generation",
  },
  "fal/recraft-v3": {
    hint: "FAL.ai · Brand and vector-style generation",
  },
  "fal/ideogram-v3": {
    hint: "FAL.ai · Precision poster typography",
  },
  "replicate/black-forest-labs/flux-1.1-pro-ultra": {
    hint: "Replicate · High-resolution photorealism and composition",
  },
  "replicate/ideogram-ai/ideogram-v3-turbo": {
    hint: "Replicate · Fast poster and font rendering",
  },
  "imagen-4.0-generate-001": {
    hint: "Google Gemini · Studio-grade photographic generation",
  },
  "kling-v2-1": {
    label: "Kling v2.1 (Official)",
    hint: "Kling Official · High-precision text-to-image and reference editing",
  },
  "kling-v2": {
    label: "Kling v2 (Official)",
    hint: "Kling Official · Classic text-to-image",
  },
  "dashscope/wan2.6-t2i": {
    label: "Wan 2.6 (Bailian)",
    hint: "Alibaba Cloud Bailian · HD bilingual typography image generation",
  },
  "dashscope/flux-schnell": {
    label: "FLUX Schnell (Bailian)",
    hint: "Alibaba Cloud Bailian · Ultra-fast generation",
  },
  "siliconflow/black-forest-labs/FLUX.1-pro": {
    label: "FLUX.1 Pro (SiliconFlow)",
    hint: "SiliconFlow · Flagship FLUX image generation",
  },
  "siliconflow/Kwai-Kolors/Kolors": {
    label: "Kolors (SiliconFlow)",
    hint: "SiliconFlow · High-aesthetic generation",
  },
  "bfl/flux-2-pro": {
    label: "FLUX.2 Pro (BFL Official)",
    hint: "Black Forest Labs · Flagship photorealistic generation and editing",
  },
  "bfl/flux-pro-1.1-ultra": {
    label: "FLUX 1.1 Pro Ultra (BFL Official)",
    hint: "Black Forest Labs · 4MP ultra-high resolution",
  },
  "bfl/flux-kontext-pro": {
    label: "FLUX Kontext Pro (BFL Official)",
    hint: "Black Forest Labs · Consistent reference editing",
  },
  "ideogram/v3": {
    label: "Ideogram v3 (Official)",
    hint: "Ideogram · Precision font rendering and commercial graphics",
  },
  "ideogram/v3-turbo": {
    label: "Ideogram v3 Turbo (Official)",
    hint: "Ideogram · Fast typography image generation",
  },
  "recraft/recraftv3": {
    label: "Recraft v3 (Official)",
    hint: "Recraft · Commercial illustration, 3D, and design systems",
  },
  "recraft/recraftv3-svg": {
    label: "Recraft v3 SVG (Official)",
    hint: "Recraft · Vector icons and editable graphics",
  },
  "runway/gen4-image": {
    hint: "Runway · Cinematic character-consistent generation",
  },
  "luma/photon-1": {
    hint: "Luma Dream Machine · Creative lighting generation",
  },
  // Video models
  "grok-cli-imagine-video": {
    hint: "Grok CLI · Local subscription text/image/omni-reference video without API key",
  },
  "doubao-seedance-2-0-260128": {
    label: "Seedance 2.0 (Volcengine Ark)",
    hint: "Volcengine Ark · First-last frame and multimodal omni-reference video",
  },
  "doubao-seedance-2-0-fast-260128": {
    label: "Seedance 2.0 Fast (Volcengine Ark)",
    hint: "Volcengine Ark · Fast first-last frame and multimodal omni-reference",
  },
  "doubao-seedance-1-0-pro-250528": {
    label: "Seedance 1.0 Pro (Volcengine Ark)",
    hint: "Volcengine Ark · Reliable flagship video generation",
  },
  "doubao-seedance-1-0-lite-i2v-250428": {
    label: "Seedance 1.0 Lite I2V (Volcengine Ark)",
    hint: "Volcengine Ark · Lightweight image-to-video / first-last frame",
  },
  "doubao-seedance-1-0-lite-t2v-250428": {
    label: "Seedance 1.0 Lite T2V (Volcengine Ark)",
    hint: "Volcengine Ark · Lightweight text-to-video",
  },
  "openrouter/bytedance/seedance-2.0:1080p": {
    hint: "OpenRouter · ByteDance Seedance 1080p (omni-reference supported)",
  },
  "openrouter/bytedance/seedance-2.0": {
    hint: "OpenRouter · ByteDance Seedance 720p (omni-reference supported)",
  },
  "openrouter/bytedance/seedance-2.0:480p": {
    hint: "OpenRouter · ByteDance Seedance 480p quick preview",
  },
  "openrouter/google/veo-3.1": {
    hint: "OpenRouter · Google Veo 3.1 native audio-video sync",
  },
  "openrouter/alibaba/wan-2.7": {
    hint: "OpenRouter · Alibaba Wan 2.7",
  },
  "openrouter/kwaivgi/kling-v3.0-pro": {
    hint: "OpenRouter · Kling v3.0 Pro (omni-reference supported)",
  },
  "grok-imagine-video": {
    hint: "xAI Grok API · 720p video with audio (up to 15s)",
  },
  "fal/veo3.1": {
    hint: "FAL.ai · Google Veo 3.1 native audio-video sync",
  },
  "fal/kling-v3-pro": {
    hint: "FAL.ai · Kling v3 Pro cinematic motion",
  },
  "fal/seedance-v1.5-pro": {
    hint: "FAL.ai · ByteDance Seedance video generation",
  },
  "fal/wan-2.6": {
    hint: "FAL.ai · Alibaba Wan 2.6 video generation",
  },
  "replicate/wan-video/wan-2.5-t2v": {
    hint: "Replicate · Alibaba Wan open video generation",
  },
  "replicate/kwaivgi/kling-v2.1": {
    hint: "Replicate · Kling v2.1 video generation",
  },
  "veo-3.1-generate-preview": {
    hint: "Google Gemini · 1080p video with native audio",
  },
  "veo-3.0-fast-generate-001": {
    hint: "Google Gemini · Fast audio-synced video generation",
  },
  "sora-2": {
    hint: "OpenAI · Physics-consistent narrative video generation",
  },
  "sora-2-pro": {
    hint: "OpenAI · Flagship high-resolution Sora video generation",
  },
  "minimax-hailuo-2.3": {
    hint: "MiniMax Hailuo · Cinematic camera motion and expressive video",
  },
  "minimax-hailuo-02": {
    hint: "MiniMax Hailuo · 1080p first-last frame video generation",
  },
  "kling-v2-6": {
    label: "Kling v2.6 (Official)",
    hint: "Kling Official · Synchronized audio and natural motion control",
  },
  "kling-v2-1-master": {
    label: "Kling v2.1 Master (Official)",
    hint: "Kling Official · Master-edition flagship motion quality",
  },
  "kling-v1-6": {
    label: "Kling v1.6 (Official)",
    hint: "Kling Official · Cost-effective standard edition",
  },
  "dashscope/wan2.6-t2v": {
    label: "Wan 2.6 T2V (Bailian)",
    hint: "Alibaba Cloud Bailian · Multi-shot narrative text-to-video",
  },
  "dashscope/wan2.6-i2v": {
    label: "Wan 2.6 I2V (Bailian)",
    hint: "Alibaba Cloud Bailian · High-fidelity image-to-video",
  },
  "siliconflow/Wan-AI/Wan2.2-T2V-A14B": {
    label: "Wan 2.2 A14B (SiliconFlow)",
    hint: "SiliconFlow · Wan MoE video generation",
  },
  "runway/gen4-turbo": {
    hint: "Runway · Ultra-fast image-to-video and camera control",
  },
  "runway/gen4-aleph": {
    hint: "Runway · Flagship cinema-grade video creation",
  },
  "luma/ray-2": {
    hint: "Luma Dream Machine · Smooth large-scale motion and first-last frame",
  },
  "luma/ray-flash-2": {
    hint: "Luma Dream Machine · Fast 720p/1080p rendering",
  },
  "vidu/q2-pro": {
    label: "Vidu Q2 Pro (ShengShu)",
    hint: "Vidu Official · First-last frame and multi-subject consistency",
  },
  "vidu/q2-turbo": {
    label: "Vidu Q2 Turbo (ShengShu)",
    hint: "Vidu Official · High-speed motion generation",
  },
  "vidu/2.0": {
    label: "Vidu 2.0 (ShengShu)",
    hint: "Vidu Official · Reliable general-purpose video generation",
  },
  "custom-video": {
    label: "Custom Video Model",
    hint: "OpenAI /v1/videos or compatible relay endpoint",
  },
  // Music models
  "minimax-music-2.0": {
    hint: "MiniMax · Full vocal songs, lyric arrangement, and broadcast stereo",
  },
  "minimax-music-1.5": {
    hint: "MiniMax · Fast melody and vocal song generation",
  },
  "elevenlabs/music-v1": {
    hint: "ElevenLabs · Commercial-grade full vocal and score creation",
  },
  "elevenlabs/sound-effects-v2": {
    hint: "ElevenLabs · Foley, ambient soundscapes, and transition SFX",
  },
  "lyria-3-clip-preview": {
    hint: "Google DeepMind · 30-second high-fidelity stereo music clips and loops",
  },
  "lyria-3-pro-preview": {
    hint: "Google DeepMind · Full-length songs and arrangements up to 3 minutes",
  },
  "fal/minimax-music": {
    hint: "FAL.ai · Direct MiniMax vocal music without a separate account",
  },
  "fal/ace-step": {
    hint: "FAL.ai · Fast open-source full-lyric song model",
  },
  "fal/stable-audio": {
    hint: "FAL.ai · Background scores and sound effects",
  },
  "replicate/meta/musicgen": {
    hint: "Replicate · Meta open-source melody and score generation",
  },
  "replicate/stability-ai/stable-audio-2.5": {
    hint: "Replicate · Long-form HD stereo scores and SFX",
  },
  "suno/chirp-v4.5": {
    label: "Suno v4.5 (Gateway)",
    hint: "Suno Gateway · Expressive vocals and rich arrangement",
  },
  "suno/chirp-v4": {
    label: "Suno v4 (Gateway)",
    hint: "Suno Gateway · Reliable pop and soundtrack generation",
  },
  "suno/chirp-v3.5": {
    label: "Suno v3.5 (Gateway)",
    hint: "Suno Gateway · Fast song drafts",
  },
  "custom-music": {
    label: "Custom Music Model",
    hint: "Compatible with /v1/audio/generations or custom music relay",
  },
};

export function localizeMediaProvider(
  provider: LoomMediaProviderSpec,
  locale?: string | null,
): LoomMediaProviderSpec {
  if (isLoomZhLocale(locale)) return provider;
  const baseCustom = getBaseCustomMediaProviderId(provider.id);
  const lookupId = (baseCustom ?? provider.id) as LoomBuiltInMediaProviderId;
  const en = DESIGNPOD_MEDIA_PROVIDER_EN[lookupId];
  if (!en) return provider;
  const builtInDefaultLabel = baseCustom
    ? DESIGNPOD_MEDIA_PROVIDERS.find((item) => item.id === baseCustom)?.label
    : undefined;
  const hasCustomLabel =
    Boolean(baseCustom) && Boolean(builtInDefaultLabel) && provider.label !== builtInDefaultLabel;
  return {
    ...provider,
    ...(!hasCustomLabel && en.label ? { label: en.label } : {}),
    hint: en.hint,
    ...(provider.cliGuide
      ? {
          cliGuide: {
            ...provider.cliGuide,
            ...(en.installCommand ? { installCommand: en.installCommand } : {}),
            ...(en.note ? { note: en.note } : {}),
          },
        }
      : {}),
  };
}

export function localizeMediaModel(
  model: LoomMediaModelSpec,
  locale?: string | null,
): LoomMediaModelSpec {
  if (isLoomZhLocale(locale)) return model;
  const en = DESIGNPOD_MEDIA_MODEL_EN[model.id];
  if (!en) return model;
  return {
    ...model,
    ...(en.label ? { label: en.label } : {}),
    hint: en.hint,
  };
}

export function localizeMediaModelCatalog(
  catalog: LoomMediaModelsResult,
  locale?: string | null,
): LoomMediaModelsResult {
  if (isLoomZhLocale(locale)) return catalog;
  return {
    ...catalog,
    image: catalog.image.map((m) => localizeMediaModel(m, locale)),
    video: catalog.video.map((m) => localizeMediaModel(m, locale)),
    ...(catalog.music ? { music: catalog.music.map((m) => localizeMediaModel(m, locale)) } : {}),
    providers: catalog.providers.map((p) => localizeMediaProvider(p, locale)),
  };
}

export function cutoutCapabilityError(
  model: LoomMediaModelSpec,
  locale?: string | null,
): string | null {
  const caps = model.imageCapabilities;
  if (caps?.imageEdit === true && caps?.transparentBackground === true) return null;
  const localizedLabel = localizeMediaModel(model, locale).label;
  return pickLoomText(
    locale,
    `模型“${model.label}”不支持透明底抠图，请改用 Codex CLI (gpt-image-2) 或 OpenAI gpt-image 系列模型。`,
    `Model "${localizedLabel}" does not support transparent background cutout. Please use Codex CLI (gpt-image-2) or an OpenAI gpt-image series model instead.`,
  );
}

export function getLoomMediaModelsCatalog(locale?: string | null): LoomMediaModelsResult {
  const base: LoomMediaModelsResult = {
    aspects: DESIGNPOD_MEDIA_ASPECTS,
    resolutions: DESIGNPOD_MEDIA_RESOLUTIONS,
    videoLengthsSec: DESIGNPOD_VIDEO_LENGTHS_SEC,
    musicLengthsSec: DESIGNPOD_MUSIC_LENGTHS_SEC,
    image: DESIGNPOD_IMAGE_MODELS,
    video: DESIGNPOD_VIDEO_MODELS,
    music: DESIGNPOD_MUSIC_MODELS,
    providers: DESIGNPOD_MEDIA_PROVIDERS,
  };
  return localizeMediaModelCatalog(base, locale);
}

export const getMediaModelsCatalog = getLoomMediaModelsCatalog;
