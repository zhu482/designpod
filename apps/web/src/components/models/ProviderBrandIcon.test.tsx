import { modelMark } from "@opendesignbot/core";
import { describe, expect, it } from "vitest";
import { resolveProviderBrandMark } from "./ProviderBrandIcon";

describe("resolveProviderBrandMark", () => {
  it("resolves dedicated brand marks for openai-compatible presets without falling back to OpenAI", () => {
    const openai = modelMark({ provider: "openai" });
    expect(openai).toBeDefined();

    const cases = [
      { name: "阶跃星辰 StepFun", baseUrl: "https://api.stepfun.com/v1", expected: "stepfun" },
      { name: "Concentrate AI", baseUrl: "https://api.concentrate.ai/v1", expected: "concentrate" },
      { name: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai", expected: "deepinfra" },
      { name: "LM Studio (本地)", baseUrl: "http://127.0.0.1:1234/v1", expected: "lmstudio" },
      { name: "vLLM (本地)", baseUrl: "http://127.0.0.1:8000/v1", expected: "vllm" },
      { name: "百度智能云千帆", baseUrl: "https://qianfan.baidubce.com/v2", expected: "baidu" },
      { name: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1", expected: "nvidia" },
      { name: "Together AI", baseUrl: "https://api.together.xyz/v1", expected: "together" },
      { name: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1", expected: "fireworks" },
      {
        name: "小米 MiMo Token Plan",
        baseUrl: "https://api.xiaomimimo.com/v1",
        expected: "xiaomi",
      },
      { name: "Ollama Cloud", baseUrl: "https://ollama.com/v1", expected: "ollama" },
    ];

    for (const item of cases) {
      const mark = resolveProviderBrandMark({
        providerId: "openai-compatible",
        name: item.name,
        baseUrl: item.baseUrl,
      });
      expect(mark, `Expected mark for ${item.name}`).toBeDefined();
      expect(mark).toBe(modelMark({ provider: item.expected }));
      expect(mark).not.toBe(openai);
    }
  });

  it("returns undefined for generic OpenAI-compatible entries instead of the OpenAI mark", () => {
    expect(
      resolveProviderBrandMark({
        providerId: "openai-compatible",
        name: "OpenAI-compatible",
      }),
    ).toBeUndefined();
  });

  it("resolves official brand marks for all image, video, and music media providers", () => {
    const mediaProviders = [
      "fal",
      "replicate",
      "kling",
      "bfl",
      "flux",
      "ideogram",
      "recraft",
      "runway",
      "luma",
      "vidu",
      "elevenlabs",
      "suno",
      "volcengine",
      "zhipu",
      "midjourney",
      "openai",
      "openrouter",
      "nano-banana",
      "grok-api",
      "siliconflow",
      "minimax",
      "qwen-image",
      "codex",
    ];
    for (const providerId of mediaProviders) {
      const mark = resolveProviderBrandMark({
        providerId,
        name: providerId,
      });
      expect(mark, `Expected official mark for ${providerId}`).toBeDefined();
      const hasGeometry = Boolean(mark?.path) || Boolean(mark?.layers && mark.layers.length > 0);
      expect(hasGeometry, `Expected SVG geometry for ${providerId}`).toBe(true);
    }

    for (const multiLayerId of ["volcengine", "bfl", "luma", "azure"]) {
      const mark = modelMark({ provider: multiLayerId });
      expect(mark?.layers?.length ?? 0).toBeGreaterThan(0);
    }
  });
});
