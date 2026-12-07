import { describe, expect, it } from "vitest";
import { modelMark } from "./model-marks.js";

describe("modelMark", () => {
  it("names the maker from the id prefix, then the catalog label, then the provider", () => {
    const claude = modelMark({ provider: "anthropic" });
    expect(claude).toBeDefined();
    expect(modelMark({ provider: "router", modelId: "anthropic/claude-x" })).toBe(claude);
    expect(modelMark({ provider: "router", modelLabel: "Anthropic: Claude X" })).toBe(claude);
    expect(modelMark({ provider: "openai-codex" })).toBe(modelMark({ provider: "openai" }));
    expect(modelMark({ provider: "router", modelId: "meta-llama/llama-x" })).toBe(
      modelMark({ provider: "meta" }),
    );
  });

  it("recognizes newly added local CLI, cloud, and media provider marks", () => {
    expect(modelMark({ provider: "cursor-agent" })).toBeDefined();
    expect(modelMark({ provider: "grok" })).toBe(modelMark({ provider: "xai" }));
    expect(modelMark({ provider: "kimi" })).toBe(modelMark({ provider: "moonshot" }));
    expect(modelMark({ provider: "hermes" })).toBeDefined();
    expect(modelMark({ provider: "deepseek-cli" })).toBe(modelMark({ provider: "deepseek" }));
    expect(modelMark({ provider: "volcengine" })).toBeDefined();
    expect(modelMark({ provider: "zhipu" })).toBeDefined();
    expect(modelMark({ provider: "opencode" })).toBeDefined();
    expect(modelMark({ provider: "antigravity" })).toBeDefined();
    expect(modelMark({ provider: "midjourney" })).toBeDefined();
    expect(modelMark({ provider: "ollama" })).toBeDefined();
  });

  it("provides dedicated non-OpenAI marks for every Pi runtime provider", () => {
    const openai = modelMark({ provider: "openai" });
    expect(openai).toBeDefined();

    const piProviders = [
      "amazon-bedrock",
      "ant-ling",
      "anthropic",
      "azure",
      "baseten",
      "cerebras",
      "cloudflare-ai-gateway",
      "cloudflare-workers-ai",
      "deepseek",
      "fireworks",
      "github-copilot",
      "google",
      "google-vertex",
      "groq",
      "huggingface",
      "kimi-coding",
      "meta",
      "minimax",
      "minimax-cn",
      "mistral",
      "moonshotai",
      "moonshotai-cn",
      "nvidia",
      "opencode",
      "opencode-go",
      "openrouter",
      "qwen-token-plan",
      "qwen-token-plan-cn",
      "qwen-token-plan-individual",
      "qwen-token-plan-individual-cn",
      "radius",
      "together",
      "typesafe",
      "vercel-ai-gateway",
      "xai",
      "xiaomi",
      "xiaomi-token-plan-ams",
      "xiaomi-token-plan-cn",
      "xiaomi-token-plan-sgp",
      "zai",
      "zai-coding-cn",
    ];

    for (const provider of piProviders) {
      const mark = modelMark({ provider });
      expect(mark, `Expected mark for provider ${provider}`).toBeDefined();
      expect(mark, `Provider ${provider} must not resolve to OpenAI mark`).not.toBe(openai);
    }
  });

  it("resolves true model-maker marks for direct and gateway-routed media models", () => {
    const cases: Array<{ modelId: string; provider: string; expected: string }> = [
      { modelId: "codex-gpt-image-2", provider: "codex", expected: "openai" },
      { modelId: "codex-gpt2", provider: "codex", expected: "openai" },
      { modelId: "grok-cli-imagine", provider: "grok-cli", expected: "xai" },
      { modelId: "grok-cli-imagine-video", provider: "grok-cli", expected: "xai" },
      { modelId: "doubao-seedream-4-5-251128", provider: "volcengine", expected: "volcengine" },
      { modelId: "doubao-seedance-2-0-260128", provider: "volcengine", expected: "volcengine" },
      { modelId: "gemini-3.1-flash-image-preview", provider: "nanobanana", expected: "google" },
      { modelId: "imagen-4.0-generate-001", provider: "nanobanana", expected: "google" },
      { modelId: "veo-3.1-generate-preview", provider: "nanobanana", expected: "google" },
      { modelId: "lyria-002", provider: "nanobanana", expected: "google" },
      { modelId: "openrouter/google/gemini-3.1-flash-image", provider: "openrouter", expected: "google" },
      { modelId: "openrouter/black-forest-labs/flux.2-pro", provider: "openrouter", expected: "flux" },
      { modelId: "openrouter/bytedance-seed/seedream-4.5", provider: "openrouter", expected: "volcengine" },
      { modelId: "openrouter/bytedance/seedance-2.0:1080p", provider: "openrouter", expected: "volcengine" },
      { modelId: "openrouter/kwaivgi/kling-v3.0-pro", provider: "openrouter", expected: "kling" },
      { modelId: "openrouter/alibaba/wan-2.7", provider: "openrouter", expected: "qwen" },
      { modelId: "openrouter/recraft/recraft-v4.1", provider: "openrouter", expected: "recraft" },
      { modelId: "fal/flux-2-pro", provider: "fal", expected: "flux" },
      { modelId: "fal/nano-banana-2", provider: "fal", expected: "google" },
      { modelId: "fal/gpt-image-2", provider: "fal", expected: "openai" },
      { modelId: "fal/recraft-v3", provider: "fal", expected: "recraft" },
      { modelId: "fal/ideogram-v3", provider: "fal", expected: "ideogram" },
      { modelId: "fal/veo3.1", provider: "fal", expected: "google" },
      { modelId: "fal/kling-v3-pro", provider: "fal", expected: "kling" },
      { modelId: "fal/seedance-v1.5-pro", provider: "fal", expected: "volcengine" },
      { modelId: "fal/wan-2.6", provider: "fal", expected: "qwen" },
      { modelId: "fal/minimax-music", provider: "fal", expected: "minimax" },
      { modelId: "fal/stable-audio", provider: "fal", expected: "stability" },
      { modelId: "fal/ace-step", provider: "fal", expected: "fal" },
      { modelId: "replicate/black-forest-labs/flux-1.1-pro-ultra", provider: "replicate", expected: "flux" },
      { modelId: "replicate/ideogram-ai/ideogram-v3-turbo", provider: "replicate", expected: "ideogram" },
      { modelId: "replicate/wan-video/wan-2.5-t2v", provider: "replicate", expected: "qwen" },
      { modelId: "replicate/kwaivgi/kling-v2.1", provider: "replicate", expected: "kling" },
      { modelId: "replicate/meta/musicgen", provider: "replicate", expected: "meta" },
      { modelId: "replicate/stability-ai/stable-audio-2.5", provider: "replicate", expected: "stability" },
      { modelId: "dashscope/wan2.6-t2i", provider: "dashscope", expected: "qwen" },
      { modelId: "dashscope/flux-schnell", provider: "dashscope", expected: "flux" },
      { modelId: "siliconflow/black-forest-labs/FLUX.1-pro", provider: "siliconflow", expected: "flux" },
      { modelId: "siliconflow/Kwai-Kolors/Kolors", provider: "siliconflow", expected: "kling" },
      { modelId: "siliconflow/Wan-AI/Wan2.2-T2V-A14B", provider: "siliconflow", expected: "qwen" },
      { modelId: "sora-2", provider: "openai", expected: "openai" },
      { modelId: "minimax-hailuo-2.3", provider: "minimax", expected: "minimax" },
      { modelId: "runway/gen4-turbo", provider: "runway", expected: "runway" },
      { modelId: "luma/ray-2", provider: "luma", expected: "luma" },
      { modelId: "vidu/q2-pro", provider: "vidu", expected: "vidu" },
      { modelId: "elevenlabs/music-v1", provider: "elevenlabs", expected: "elevenlabs" },
      { modelId: "suno/chirp-v4.5", provider: "suno", expected: "suno" },
      { modelId: "midjourney", provider: "midjourney", expected: "midjourney" },
    ];

    for (const item of cases) {
      expect(
        modelMark({ provider: item.provider, modelId: item.modelId }),
        `Expected ${item.modelId} (${item.provider}) to resolve to ${item.expected}`,
      ).toBe(modelMark({ provider: item.expected }));
    }
  });

  it("has no mark for a maker it does not know", () => {
    expect(modelMark({ provider: "my-server", modelId: "local-model" })).toBeUndefined();
  });
});
