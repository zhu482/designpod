import type { ModelMark } from "@designpod/core";
import { modelMark } from "@designpod/core";
import { cn } from "@designpod/ui-web";
import {
  Cpu as CpuIcon,
  Image as ImageIcon,
  Music,
  HardDrive as Server,
  Terminal,
  Video,
} from "lucide-react";
import { ModelMarkIcon } from "./ModelMarkIcon";

const NAME_KEYWORD_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/火山|方舟|豆包|即梦|dreamina|jimeng|volc|ark|seedream|seedance/i, "volcengine"],
  [/智谱|zhipu|bigmodel|\bglm\b|z\.ai/i, "zhipu"],
  [/通义|千问|百炼|阿里|dashscope|qwen|bailian|wan2/i, "qwen"],
  [/硅基|siliconflow/i, "siliconflow"],
  [/月之暗面|moonshot|kimi/i, "moonshot"],
  [/minimax|海螺|hailuo/i, "minimax"],
  [/可灵|kling|可图|kolors/i, "kling"],
  [/deepseek|深度求索|\bdsh\b/i, "deepseek"],
  [/ant\s*ling|蚂蚁|百灵|ant\s*group|bailing/i, "antling"],
  [/stepfun|阶跃/i, "stepfun"],
  [/qianfan|千帆|百度|baidu/i, "baidu"],
  [/xiaomi|小米|\bmimo\b/i, "xiaomi"],
  [/claude|anthropic/i, "anthropic"],
  [/gemini|google|nanobanana|nano\s*banana|imagen|veo|lyria/i, "google"],
  [/grok|xai/i, "xai"],
  [/cursor/i, "cursor"],
  [/opencode/i, "opencode"],
  [/antigravity|\bagy\b/i, "antigravity"],
  [/hermes/i, "hermes"],
  [/devin/i, "devin"],
  [/trae/i, "trae"],
  [/\bpi\b|pi\s*coding/i, "pi"],
  [/ollama/i, "ollama"],
  [/lm\s*studio/i, "lmstudio"],
  [/\bvllm\b/i, "vllm"],
  [/midjourney/i, "midjourney"],
  [/openrouter/i, "openrouter"],
  [/bfl|black\s*forest\s*labs|flux/i, "flux"],
  [/runway/i, "runway"],
  [/luma/i, "luma"],
  [/vidu/i, "vidu"],
  [/ideogram/i, "ideogram"],
  [/recraft/i, "recraft"],
  [/fal/i, "fal"],
  [/replicate/i, "replicate"],
  [/elevenlabs/i, "elevenlabs"],
  [/suno/i, "suno"],
  [/stability|stable\s*audio|stable\s*diffusion/i, "stability"],
  [/mistral/i, "mistral"],
  [/groq/i, "groq"],
  [/perplexity/i, "perplexity"],
  [/bedrock/i, "bedrock"],
  [/azure/i, "azure"],
  [/github|copilot/i, "github"],
  [/cloudflare/i, "cloudflare"],
  [/hugging\s*face/i, "huggingface"],
  [/nvidia/i, "nvidia"],
  [/together/i, "together"],
  [/fireworks/i, "fireworks"],
  [/deepinfra/i, "deepinfra"],
  [/cerebras/i, "cerebras"],
  [/baseten/i, "baseten"],
  [/concentrate/i, "concentrate"],
  [/vercel/i, "vercel"],
  [/radius/i, "radius"],
  [/typesafe/i, "typesafe"],
  [/openai|codex|chatgpt|sora/i, "openai"],
];

const URL_HOST_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/volces\.com|volcengine\.com/i, "volcengine"],
  [/bigmodel\.cn|z\.ai/i, "zhipu"],
  [/dashscope|aliyuncs\.com/i, "qwen"],
  [/siliconflow/i, "siliconflow"],
  [/deepseek\.com/i, "deepseek"],
  [/moonshot\.(cn|ai)|kimi\.com/i, "moonshot"],
  [/minimaxi?\.(com|io)/i, "minimax"],
  [/klingai\.com/i, "kling"],
  [/stepfun\.com/i, "stepfun"],
  [/baidubce\.com|qianfan/i, "baidu"],
  [/xiaomimimo\.com/i, "xiaomi"],
  [/openrouter\.ai/i, "openrouter"],
  [/fal\.(run|ai)/i, "fal"],
  [/replicate\.com/i, "replicate"],
  [/runwayml\.com/i, "runway"],
  [/lumalabs\.ai/i, "luma"],
  [/vidu\.(cn|com)/i, "vidu"],
  [/bfl\.ai/i, "flux"],
  [/ideogram\.ai/i, "ideogram"],
  [/recraft\.ai/i, "recraft"],
  [/elevenlabs\.io/i, "elevenlabs"],
  [/api\.x\.ai/i, "xai"],
  [/googleapis\.com/i, "google"],
  [/anthropic\.com/i, "anthropic"],
  [/api\.openai\.com/i, "openai"],
  [/api\.groq\.com/i, "groq"],
  [/perplexity\.ai/i, "perplexity"],
  [/api\.nvidia\.com/i, "nvidia"],
  [/together\.xyz/i, "together"],
  [/fireworks\.ai/i, "fireworks"],
  [/deepinfra\.com/i, "deepinfra"],
  [/concentrate\.ai/i, "concentrate"],
  [/huggingface\.co/i, "huggingface"],
  [/baseten\.co/i, "baseten"],
  [/cerebras\.ai/i, "cerebras"],
  [/cloudflare\.com/i, "cloudflare"],
  [/vercel\.(com|ai)/i, "vercel"],
  [/ollama\.com|:11434\b/i, "ollama"],
  [/:1234\b/i, "lmstudio"],
];

function isLocalEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    baseUrl.trim(),
  );
}

export function resolveProviderBrandMark({
  providerId,
  modelId,
  name,
  baseUrl,
}: {
  providerId?: string | null;
  modelId?: string | null;
  name?: string | null;
  baseUrl?: string | null;
}): ModelMark | undefined {
  const effectiveProviderId =
    providerId && providerId !== "openai-compatible" ? providerId : undefined;
  const effectiveName = name && !/openai[- ]compatible/i.test(name) ? name : undefined;

  const direct = modelMark({
    provider: effectiveProviderId,
    modelId,
    modelLabel: effectiveName,
  });
  if (direct) return direct;

  if (baseUrl) {
    for (const [pattern, maker] of URL_HOST_RULES) {
      if (pattern.test(baseUrl)) {
        const hit = modelMark({ provider: maker });
        if (hit) return hit;
      }
    }
  }

  const combined = `${modelId ?? ""} ${effectiveProviderId ?? ""} ${effectiveName ?? ""}`.trim();
  if (combined) {
    for (const [pattern, maker] of NAME_KEYWORD_RULES) {
      if (pattern.test(combined)) {
        const hit = modelMark({ provider: maker });
        if (hit) return hit;
      }
    }
  }

  return undefined;
}

/**
 * Brand mark badge for connected providers, presets, local CLIs, and creative media engines.
 * Uses semantic theme tokens only so dark and light appearances match the Loom design system.
 */
export function ProviderBrandIcon({
  providerId,
  modelId,
  name,
  baseUrl,
  kind = "provider",
  size = "md",
  className,
}: {
  providerId?: string | null;
  modelId?: string | null;
  name?: string | null;
  baseUrl?: string | null;
  kind?: "provider" | "cli" | "media" | "video" | "music";
  size?: "sm" | "md";
  className?: string;
}) {
  const mark = resolveProviderBrandMark({ providerId, modelId, name, baseUrl });
  const local = isLocalEndpoint(baseUrl ?? undefined);
  const iconClass = size === "sm" ? "size-3.5 shrink-0" : "size-4 shrink-0";

  const iconNode = mark ? (
    <ModelMarkIcon mark={mark} className={iconClass} />
  ) : local ? (
    <Server aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : kind === "cli" ? (
    <Terminal aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : kind === "video" ? (
    <Video aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : kind === "music" ? (
    <Music aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : kind === "media" ? (
    <ImageIcon aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : (
    <CpuIcon aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  );

  if (size === "sm") {
    return (
      <span
        data-testid="provider-brand-icon"
        className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}
        aria-hidden="true"
      >
        {iconNode}
      </span>
    );
  }

  return (
    <span
      data-testid="provider-brand-icon"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary/85 text-foreground",
        className,
      )}
      aria-hidden="true"
    >
      {iconNode}
    </span>
  );
}
