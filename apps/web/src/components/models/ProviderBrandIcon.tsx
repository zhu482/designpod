import type { ModelMark } from "@opendesignbot/core";
import { modelMark } from "@opendesignbot/core";
import { cn } from "@opendesignbot/ui-web";
import { Cpu as CpuIcon, Image as ImageIcon, HardDrive as Server, Terminal } from "lucide-react";
import { ModelMarkIcon } from "./ModelMarkIcon";

const NAME_KEYWORD_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/火山|方舟|豆包|volc|seedream|seedance/i, "volcengine"],
  [/智谱|zhipu|bigmodel|\bglm\b|z\.ai/i, "zhipu"],
  [/通义|千问|百炼|阿里|dashscope|qwen|bailian/i, "qwen"],
  [/硅基|siliconflow/i, "siliconflow"],
  [/月之暗面|moonshot|kimi/i, "moonshot"],
  [/minimax|海螺/i, "minimax"],
  [/deepseek|深度求索|\bdsh\b/i, "deepseek"],
  [/claude|anthropic/i, "anthropic"],
  [/openai|codex|chatgpt/i, "openai"],
  [/gemini|google|nanobanana|nano\s*banana/i, "google"],
  [/grok|xai/i, "xai"],
  [/cursor/i, "cursor"],
  [/opencode/i, "opencode"],
  [/antigravity|\bagy\b/i, "antigravity"],
  [/hermes/i, "hermes"],
  [/devin/i, "devin"],
  [/trae/i, "trae"],
  [/\bpi\b|pi\s*coding/i, "pi"],
  [/ollama/i, "ollama"],
  [/midjourney/i, "midjourney"],
  [/openrouter/i, "openrouter"],
  [/mistral/i, "mistral"],
  [/groq/i, "groq"],
  [/perplexity/i, "perplexity"],
  [/bedrock/i, "bedrock"],
  [/azure/i, "azure"],
  [/github|copilot/i, "github"],
];

const URL_HOST_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/volces\.com|volcengine\.com/i, "volcengine"],
  [/bigmodel\.cn|z\.ai/i, "zhipu"],
  [/dashscope|aliyuncs\.com/i, "qwen"],
  [/siliconflow/i, "siliconflow"],
  [/deepseek\.com/i, "deepseek"],
  [/moonshot\.(cn|ai)|kimi\.com/i, "moonshot"],
  [/minimaxi?\.(com|io)/i, "minimax"],
  [/openrouter\.ai/i, "openrouter"],
  [/api\.x\.ai/i, "xai"],
  [/googleapis\.com/i, "google"],
  [/anthropic\.com/i, "anthropic"],
  [/api\.openai\.com/i, "openai"],
  [/api\.groq\.com/i, "groq"],
  [/perplexity\.ai/i, "perplexity"],
  [/:11434\b/i, "ollama"],
];

function isLocalEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    baseUrl.trim(),
  );
}

export function resolveProviderBrandMark({
  providerId,
  name,
  baseUrl,
}: {
  providerId?: string | null;
  name?: string | null;
  baseUrl?: string | null;
}): ModelMark | undefined {
  const direct = modelMark({
    provider: providerId ?? undefined,
    modelLabel: name ?? undefined,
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

  const combined = `${providerId ?? ""} ${name ?? ""}`.trim();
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
  name,
  baseUrl,
  kind = "provider",
  size = "md",
  className,
}: {
  providerId?: string | null;
  name?: string | null;
  baseUrl?: string | null;
  kind?: "provider" | "cli" | "media";
  size?: "sm" | "md";
  className?: string;
}) {
  const mark = resolveProviderBrandMark({ providerId, name, baseUrl });
  const local = isLocalEndpoint(baseUrl ?? undefined);
  const iconClass = size === "sm" ? "size-3.5 shrink-0" : "size-4 shrink-0";

  const iconNode = mark ? (
    <ModelMarkIcon mark={mark} className={iconClass} />
  ) : local ? (
    <Server aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
  ) : kind === "cli" ? (
    <Terminal aria-hidden="true" className={cn(iconClass, "text-muted-foreground")} />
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
