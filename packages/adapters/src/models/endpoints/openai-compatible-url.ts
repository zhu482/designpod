import type { CompatibleEndpointPreset } from "@designpod/contracts";
import {
  ConnectionSetupError,
  ipVersion,
  isCloudMetadataHost,
  isLinkLocalAddress,
  isLoopbackHost,
  isNonPublicAddress,
  matchCompatibleEndpointPreset,
  normalizeHost,
  normalizeOpenAiCompatibleBaseUrl,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@designpod/contracts";
import { parseEnvFlag } from "@designpod/core";
import { modelProviderAllowlist } from "../model-provider-allowlist.js";

export { normalizeOpenAiCompatibleBaseUrl, OPENAI_COMPATIBLE_PROVIDER_ID };

/** Hosted and local compatible services the catalog offers by name. */
export const COMPATIBLE_ENDPOINT_PRESETS: CompatibleEndpointPreset[] = [
  { id: "ollama-cloud", name: "Ollama Cloud", baseUrl: "https://ollama.com/v1" },
  {
    id: "concentrate",
    name: "Concentrate AI",
    baseUrl: "https://api.concentrate.ai/v1",
    publicModels: true,
    apiProtocol: "responses",
  },
  { id: "deepinfra", name: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai" },
  // Coding / Token Plan subscriptions
  {
    id: "volcengine-coding",
    category: "coding-plan",
    name: "火山方舟 Coding Plan",
    nameEn: "Volcengine Ark Coding Plan",
    baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
    badge: "Coding Plan",
    description: "豆包 / 火山方舟代码编程套餐专属接入点",
    descriptionEn: "Dedicated endpoint for Doubao / Volcengine Ark Coding Plan",
    recommendedModels: ["ark-code-latest", "doubao-seed-2.0-code", "kimi-k2.5"],
    consoleUrl: "https://console.volcengine.com/ark",
    keywords: ["volcengine", "ark", "doubao", "火山", "豆包", "方舟", "coding"],
  },
  {
    id: "qwen-coding-cn",
    category: "coding-plan",
    name: "阿里云百炼 Coding Plan (国内)",
    nameEn: "Alibaba Cloud Bailian Coding Plan (China)",
    baseUrl: "https://coding.dashscope.aliyuncs.com/v1",
    badge: "Coding Plan",
    description: "百炼编程订阅套餐国内接入点",
    descriptionEn: "Bailian Coding Plan China mainland endpoint",
    recommendedModels: ["qwen3.5-plus", "qwen3-coder-plus", "glm-5", "kimi-k2.5"],
    consoleUrl: "https://bailian.console.aliyun.com/",
    keywords: [
      "alibaba",
      "aliyun",
      "bailian",
      "dashscope",
      "qwen",
      "百炼",
      "通义",
      "阿里",
      "coding",
    ],
  },
  {
    id: "qwen-coding-global",
    category: "coding-plan",
    name: "阿里云百炼 Coding Plan (国际)",
    nameEn: "Alibaba Cloud Model Studio Coding Plan (Global)",
    baseUrl: "https://coding-intl.dashscope.aliyuncs.com/v1",
    badge: "Coding Plan",
    description: "Model Studio 国际版编程套餐接入点",
    descriptionEn: "Model Studio International Coding Plan endpoint",
    recommendedModels: ["qwen3.5-plus", "qwen3-coder-plus", "glm-5"],
    consoleUrl: "https://modelstudio.console.alibabacloud.com/",
    keywords: ["alibaba", "modelstudio", "dashscope", "qwen", "global", "百炼", "国际", "coding"],
  },
  {
    id: "qwen-token-cn",
    category: "coding-plan",
    name: "阿里云百炼 Token Plan (国内)",
    nameEn: "Alibaba Cloud Bailian Token Plan (China)",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    badge: "Token Plan",
    description: "百炼 Token 订阅套餐国内接入点",
    descriptionEn: "Bailian Token Plan China mainland endpoint",
    recommendedModels: ["qwen-plus", "qwen3.5-plus", "qwen-max"],
    consoleUrl: "https://bailian.console.aliyun.com/",
    keywords: ["alibaba", "aliyun", "bailian", "token", "qwen", "百炼", "通义"],
  },
  {
    id: "qwen-token-global",
    category: "coding-plan",
    name: "阿里云百炼 Token Plan (国际)",
    nameEn: "Alibaba Cloud Model Studio Token Plan (Global)",
    baseUrl: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    badge: "Token Plan",
    description: "Model Studio Token 订阅套餐国际接入点",
    descriptionEn: "Model Studio International Token Plan endpoint",
    recommendedModels: ["qwen-plus", "qwen3.5-plus", "qwen-max"],
    consoleUrl: "https://modelstudio.console.alibabacloud.com/",
    keywords: ["alibaba", "modelstudio", "token", "qwen", "global", "百炼"],
  },
  {
    id: "zhipu-coding",
    category: "coding-plan",
    name: "智谱 GLM Coding Plan",
    nameEn: "Zhipu GLM Coding Plan",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    badge: "Coding Plan",
    description: "智谱清言 GLM 代码编程套餐接入点",
    descriptionEn: "Zhipu BigModel GLM Coding Plan endpoint",
    recommendedModels: ["glm-5", "glm-4.7", "glm-4.5-air"],
    consoleUrl: "https://open.bigmodel.cn/",
    keywords: ["zhipu", "glm", "bigmodel", "智谱", "清言", "coding"],
  },
  {
    id: "zai-coding",
    category: "coding-plan",
    name: "Z.AI Coding Plan (国际)",
    nameEn: "Z.AI Coding Plan (Global)",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    badge: "Coding Plan",
    description: "Z.AI 国际版 GLM 代码编程套餐",
    descriptionEn: "Z.AI International GLM Coding Plan endpoint",
    recommendedModels: ["glm-5", "glm-4.7"],
    consoleUrl: "https://z.ai/",
    keywords: ["zai", "z.ai", "glm", "智谱", "国际", "coding"],
  },
  {
    id: "kimi-code-cn",
    category: "coding-plan",
    name: "Kimi Code",
    baseUrl: "https://api.kimi.com/coding/v1",
    badge: "Coding Plan",
    description: "Kimi 代码编程套餐专属接口",
    descriptionEn: "Dedicated Kimi Coding Plan endpoint",
    recommendedModels: ["kimi-for-coding", "kimi-k2.5"],
    consoleUrl: "https://platform.moonshot.cn/",
    keywords: ["kimi", "moonshot", "月之暗面", "coding"],
  },
  {
    id: "xiaomi-mimo-token",
    category: "coding-plan",
    name: "小米 MiMo Token Plan",
    nameEn: "Xiaomi MiMo Token Plan",
    baseUrl: "https://api.xiaomimimo.com/v1",
    badge: "Token Plan",
    description: "小米 MiMo 开放平台 Token 接入点",
    descriptionEn: "Xiaomi MiMo Open Platform Token Plan endpoint",
    recommendedModels: ["mimo-v2-flash"],
    consoleUrl: "https://platform.xiaomimimo.com/",
    keywords: ["xiaomi", "mimo", "小米", "token"],
  },
  // Domestic & Global Cloud APIs
  {
    id: "volcengine-ark",
    category: "cloud",
    name: "火山方舟 Ark",
    nameEn: "Volcengine Ark",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    description: "火山引擎豆包与多模型推理平台",
    descriptionEn: "Volcengine Doubao & multi-model inference platform",
    recommendedModels: [
      "doubao-seed-2-0-pro-260215",
      "doubao-1-5-pro-32k-250115",
      "deepseek-v3-250324",
    ],
    consoleUrl: "https://console.volcengine.com/ark",
    keywords: ["volcengine", "ark", "doubao", "火山", "豆包", "方舟"],
  },
  {
    id: "qwen-cn",
    category: "cloud",
    name: "阿里云百炼 DashScope (国内)",
    nameEn: "Alibaba Cloud DashScope (China)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    description: "通义千问全系列模型国内 API",
    descriptionEn: "Qwen full model family China mainland API",
    recommendedModels: ["qwen3.5-plus", "qwen-max", "qwen-plus", "qwq-plus"],
    consoleUrl: "https://bailian.console.aliyun.com/",
    keywords: ["alibaba", "aliyun", "dashscope", "qwen", "百炼", "通义", "阿里"],
  },
  {
    id: "qwen-global",
    category: "cloud",
    name: "阿里云百炼 Model Studio (国际)",
    nameEn: "Alibaba Cloud Model Studio (Global)",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    description: "通义千问国际版 API 接入点",
    descriptionEn: "Qwen International API endpoint",
    recommendedModels: ["qwen3.5-plus", "qwen-max", "qwen-plus"],
    consoleUrl: "https://modelstudio.console.alibabacloud.com/",
    keywords: ["alibaba", "modelstudio", "qwen", "global", "通义", "国际"],
  },
  {
    id: "zhipu-cn",
    category: "cloud",
    name: "智谱开放平台 BigModel (国内)",
    nameEn: "Zhipu BigModel (China)",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    description: "智谱 GLM 系列通用推理与视觉模型",
    descriptionEn: "Zhipu GLM general reasoning and vision models",
    recommendedModels: ["glm-5", "glm-4.7", "glm-4.5-air"],
    consoleUrl: "https://open.bigmodel.cn/",
    keywords: ["zhipu", "glm", "bigmodel", "智谱", "清言"],
  },
  {
    id: "zai-global",
    category: "cloud",
    name: "Z.AI (国际)",
    nameEn: "Z.AI (Global)",
    baseUrl: "https://api.z.ai/api/paas/v4",
    description: "Z.AI 国际版 GLM API",
    descriptionEn: "Z.AI International GLM API",
    recommendedModels: ["glm-5", "glm-4.7"],
    consoleUrl: "https://z.ai/",
    keywords: ["zai", "z.ai", "glm", "智谱", "国际"],
  },
  {
    id: "moonshot-cn",
    category: "cloud",
    name: "月之暗面 Moonshot / Kimi (国内)",
    nameEn: "Moonshot / Kimi (China)",
    baseUrl: "https://api.moonshot.cn/v1",
    description: "Kimi 长文本与思考模型国内 API",
    descriptionEn: "Kimi long-context and reasoning models China mainland API",
    recommendedModels: ["kimi-k2.5", "kimi-k2-0905-preview", "moonshot-v1-128k"],
    consoleUrl: "https://platform.moonshot.cn/",
    keywords: ["moonshot", "kimi", "月之暗面"],
  },
  {
    id: "moonshot-global",
    category: "cloud",
    name: "Moonshot AI (国际)",
    nameEn: "Moonshot AI (Global)",
    baseUrl: "https://api.moonshot.ai/v1",
    description: "Moonshot / Kimi 国际版 API",
    descriptionEn: "Moonshot / Kimi International API",
    recommendedModels: ["kimi-k2.5", "kimi-k2-0905-preview"],
    consoleUrl: "https://platform.moonshot.ai/",
    keywords: ["moonshot", "kimi", "global", "国际"],
  },
  {
    id: "minimax-cn",
    category: "cloud",
    name: "MiniMax 开放平台 (国内)",
    nameEn: "MiniMax Open Platform (China)",
    baseUrl: "https://api.minimaxi.com/v1",
    description: "MiniMax M2 / M3 系列模型国内 API",
    descriptionEn: "MiniMax M2 / M3 series models China mainland API",
    recommendedModels: ["MiniMax-M2.5", "MiniMax-Text-01"],
    consoleUrl: "https://platform.minimaxi.com/",
    keywords: ["minimax", "海螺", "稀宇"],
  },
  {
    id: "minimax-global",
    category: "cloud",
    name: "MiniMax Global (国际)",
    nameEn: "MiniMax Global",
    baseUrl: "https://api.minimax.io/v1",
    description: "MiniMax 国际版兼容 API",
    descriptionEn: "MiniMax International compatible API",
    recommendedModels: ["MiniMax-M2.5"],
    consoleUrl: "https://www.minimax.io/",
    keywords: ["minimax", "global", "国际"],
  },
  {
    id: "siliconflow-cn",
    category: "cloud",
    name: "硅基流动 SiliconFlow (国内)",
    nameEn: "SiliconFlow (China)",
    baseUrl: "https://api.siliconflow.cn/v1",
    description: "一站式国内高性价比开源模型聚合 API",
    descriptionEn: "All-in-one China open-source model aggregation API",
    recommendedModels: [
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-72B-Instruct",
    ],
    consoleUrl: "https://cloud.siliconflow.cn/",
    keywords: ["siliconflow", "硅基流动", "deepseek", "qwen"],
  },
  {
    id: "siliconflow-global",
    category: "cloud",
    name: "SiliconFlow (国际)",
    nameEn: "SiliconFlow (Global)",
    baseUrl: "https://api.siliconflow.com/v1",
    description: "SiliconFlow 国际版开源模型聚合 API",
    descriptionEn: "SiliconFlow International open-source model aggregation API",
    recommendedModels: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1"],
    consoleUrl: "https://cloud.siliconflow.com/",
    keywords: ["siliconflow", "global", "硅基流动"],
  },
  {
    id: "qianfan",
    category: "cloud",
    name: "百度智能云千帆",
    nameEn: "Baidu Qianfan",
    baseUrl: "https://qianfan.baidubce.com/v2",
    description: "文心与主流大模型千帆 OpenAI 兼容接口",
    descriptionEn: "ERNIE & flagship models via Baidu Qianfan OpenAI-compatible API",
    recommendedModels: ["ernie-4.5-turbo-128k", "deepseek-v3"],
    consoleUrl: "https://console.bce.baidu.com/qianfan/",
    keywords: ["baidu", "qianfan", "ernie", "百度", "千帆", "文心"],
  },
  {
    id: "stepfun",
    category: "cloud",
    name: "阶跃星辰 StepFun",
    nameEn: "StepFun",
    baseUrl: "https://api.stepfun.com/v1",
    description: "Step 系列多模态与推理模型 API",
    descriptionEn: "Step series multimodal and reasoning models API",
    recommendedModels: ["step-2-16k", "step-1v-8k"],
    consoleUrl: "https://platform.stepfun.com/",
    keywords: ["stepfun", "step", "阶跃星辰", "阶跃"],
  },
  {
    id: "deepseek-compat",
    category: "cloud",
    name: "DeepSeek API (兼容)",
    nameEn: "DeepSeek API (Compatible)",
    baseUrl: "https://api.deepseek.com/v1",
    description: "DeepSeek V3 / R1 官方 OpenAI 兼容接入点",
    descriptionEn: "Official DeepSeek V3 / R1 OpenAI-compatible endpoint",
    recommendedModels: ["deepseek-chat", "deepseek-reasoner"],
    consoleUrl: "https://platform.deepseek.com/",
    keywords: ["deepseek", "深度求索"],
  },
  {
    id: "nvidia-nim",
    category: "cloud",
    name: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    description: "NVIDIA 云端加速推理 API",
    descriptionEn: "NVIDIA GPU-accelerated cloud inference API",
    recommendedModels: ["meta/llama-3.3-70b-instruct", "deepseek-ai/deepseek-r1"],
    consoleUrl: "https://build.nvidia.com/",
    keywords: ["nvidia", "nim", "英伟达"],
  },
  {
    id: "together-ai",
    category: "cloud",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    description: "Together 高速开源模型托管推理",
    descriptionEn: "High-speed hosted open-source model inference on Together AI",
    recommendedModels: ["meta-llama/Llama-3.3-70B-Instruct-Turbo", "deepseek-ai/DeepSeek-V3"],
    consoleUrl: "https://api.together.ai/",
    keywords: ["together", "llama", "开源"],
  },
  {
    id: "fireworks-ai",
    category: "cloud",
    name: "Fireworks AI",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    description: "Fireworks 低延迟开源模型 API",
    descriptionEn: "Low-latency open-source model API on Fireworks AI",
    recommendedModels: [
      "accounts/fireworks/models/deepseek-v3",
      "accounts/fireworks/models/llama-v3p3-70b-instruct",
    ],
    consoleUrl: "https://fireworks.ai/",
    keywords: ["fireworks", "低延迟"],
  },
  // Local model servers
  {
    id: "ollama-local",
    category: "local",
    name: "Ollama (本地)",
    nameEn: "Ollama (Local)",
    baseUrl: "http://127.0.0.1:11434/v1",
    badge: "本地",
    badgeEn: "Local",
    description: "连接本机运行的 Ollama 模型服务（无需 API Key）",
    descriptionEn: "Connect to your local Ollama server (no API key required)",
    publicModels: true,
    keyRequired: false,
    keywords: ["ollama", "local", "本地"],
  },
  {
    id: "lm-studio",
    category: "local",
    name: "LM Studio (本地)",
    nameEn: "LM Studio (Local)",
    baseUrl: "http://127.0.0.1:1234/v1",
    badge: "本地",
    badgeEn: "Local",
    description: "连接本机 LM Studio Local Server（无需 API Key）",
    descriptionEn: "Connect to your local LM Studio server (no API key required)",
    publicModels: true,
    keyRequired: false,
    keywords: ["lmstudio", "lm studio", "local", "本地"],
  },
  {
    id: "vllm-local",
    category: "local",
    name: "vLLM (本地)",
    nameEn: "vLLM (Local)",
    baseUrl: "http://127.0.0.1:8000/v1",
    badge: "本地",
    badgeEn: "Local",
    description: "连接本机 vLLM OpenAI 兼容服务（无需 API Key）",
    descriptionEn: "Connect to your local vLLM OpenAI-compatible server (no API key required)",
    publicModels: true,
    keyRequired: false,
    keywords: ["vllm", "local", "本地"],
  },
];

const BUILT_IN_PUBLIC_MODEL_HOSTS = presetHosts(COMPATIBLE_ENDPOINT_PRESETS);

function presetHosts(presets: CompatibleEndpointPreset[]): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const preset of presets) {
    const parsed = new URL(preset.baseUrl);
    if (parsed.protocol === "https:" && !isPrivateOpenAiCompatibleHostname(parsed.hostname)) {
      hosts.add(normalizeHost(parsed.hostname));
    }
  }
  return hosts;
}

/**
 * Public hosts still exempt from DESIGNPOD_OPENAI_COMPAT_ALLOW_PUBLIC=0: unset keeps the
 * built-in set; set keeps only the hosts of presets the allowlist still offers.
 */
function builtInPublicModelHosts(): ReadonlySet<string> {
  const allowlist = modelProviderAllowlist();
  if (allowlist === null) return BUILT_IN_PUBLIC_MODEL_HOSTS;
  return presetHosts(compatibleEndpointPresetsFor(allowlist));
}

/**
 * The presets a deployment allowlist still offers. A preset needs the id the list names to
 * stay; one the list leaves out also loses its host exemption below.
 */
export function compatibleEndpointPresetsFor(
  allowlist: ReadonlySet<string> | null,
): CompatibleEndpointPreset[] {
  if (allowlist === null) return COMPATIBLE_ENDPOINT_PRESETS;
  return COMPATIBLE_ENDPOINT_PRESETS.filter(
    (preset) => preset.id !== undefined && allowlist.has(preset.id),
  );
}

export function compatibleEndpointPreset(baseUrl: string | undefined) {
  return matchCompatibleEndpointPreset(COMPATIBLE_ENDPOINT_PRESETS, baseUrl);
}

export function openAiCompatAllowPublicHosts(
  source: { DESIGNPOD_OPENAI_COMPAT_ALLOW_PUBLIC?: string } = process.env,
): boolean {
  return parseEnvFlag(
    "DESIGNPOD_OPENAI_COMPAT_ALLOW_PUBLIC",
    source.DESIGNPOD_OPENAI_COMPAT_ALLOW_PUBLIC,
    true,
  );
}

export function isPrivateOpenAiCompatibleHostname(hostname: string): boolean {
  const normalized = normalizeHost(hostname);
  // mDNS names (`.local`, RFC 6762) name a machine on the local network; as for allowlisted
  // hostnames, every resolved address is still pinned to a non-public one at request time.
  if (
    isLoopbackHost(normalized) ||
    normalized === "host.docker.internal" ||
    normalized.endsWith(".local")
  )
    return true;
  if (isCloudMetadataHost(normalized)) return false;
  if (ipVersion(normalized) !== 0) return isNonPublicAddress(normalized);
  return (process.env.DESIGNPOD_OPENAI_COMPAT_PRIVATE_HOSTS ?? "")
    .split(",")
    .some((entry) => entry.trim() !== "" && normalizeHost(entry.trim()) === normalized);
}

/**
 * Inside a container, loopback is the container itself, so a server the person runs
 * on their own computer is reached through the host address the deployment names.
 */
export function loopbackOnHost(url: URL): URL {
  const host = process.env.DESIGNPOD_LOOPBACK_HOST?.trim();
  if (!host || !isLoopbackHost(normalizeHost(url.hostname))) return url;
  const target = new URL(url);
  target.hostname = host;
  return target;
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = normalizeHost(hostname);
  return (
    isCloudMetadataHost(normalized) ||
    (ipVersion(normalized) !== 0 && isLinkLocalAddress(normalized))
  );
}

/**
 * Who may reach which model endpoints. `allowPrivate` comes from
 * operator configuration; absent means deny.
 */
export type OpenAiCompatibleUrlPolicy = { allowPublic?: boolean; allowPrivate?: boolean };

export const PRIVATE_MODEL_ENDPOINT_MESSAGE =
  "Private model endpoints need MCP_ALLOW_PRIVATE_ENDPOINT=true on the API and worker.";

export function assertAllowedOpenAiCompatibleUrl(
  raw: string,
  opts?: OpenAiCompatibleUrlPolicy,
): URL {
  const normalized = normalizeOpenAiCompatibleBaseUrl(raw);
  return assertAllowedOpenAiCompatibleRequestUrl(normalized, opts);
}

/**
 * When an API key will be sent, refuse public http:// endpoints so the Bearer
 * token is not cleartext on the public internet. Private / loopback http stays
 * allowed (local model servers). https:// is always fine for this check.
 */
export function assertHttpsForKeyedOpenAiCompatibleUrl(
  url: URL,
  apiKey: string | undefined | null,
  hasHeaders = false,
): void {
  if (!apiKey?.trim() && !hasHeaders) return;
  if (url.protocol === "https:") return;
  const hostname = normalizeHost(url.hostname);
  if (isPrivateOpenAiCompatibleHostname(hostname)) return;
  throw new ConnectionSetupError(
    hasHeaders
      ? "OpenAI-compatible endpoints that send an API key or custom headers must use HTTPS. Use an https:// URL, or omit the API key and custom headers on a private HTTP endpoint."
      : "OpenAI-compatible endpoints that send an API key must use HTTPS. Use an https:// URL, or omit the API key on a private HTTP endpoint.",
  );
}

export function assertAllowedOpenAiCompatibleRequestUrl(
  raw: string,
  opts?: OpenAiCompatibleUrlPolicy,
): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConnectionSetupError("Model server URL must be an absolute HTTP(S) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectionSetupError("Model server URL must use http or https");
  }
  if (url.username || url.password) {
    throw new ConnectionSetupError("Model server URL must not contain credentials");
  }
  const hostname = normalizeHost(url.hostname);
  if (isBlockedHostname(hostname)) {
    throw new ConnectionSetupError("Base URL targets a blocked metadata or link-local host");
  }
  const allowPublic = opts?.allowPublic ?? openAiCompatAllowPublicHosts();
  if (isPrivateOpenAiCompatibleHostname(hostname)) {
    if (opts?.allowPrivate !== true) throw new ConnectionSetupError(PRIVATE_MODEL_ENDPOINT_MESSAGE);
    return url;
  }
  const builtInPublicHost =
    url.protocol === "https:" && url.port === "" && builtInPublicModelHosts().has(url.hostname);
  if (!allowPublic && !builtInPublicHost) {
    throw new ConnectionSetupError("Public model endpoints are disabled on this server.");
  }
  return url;
}
