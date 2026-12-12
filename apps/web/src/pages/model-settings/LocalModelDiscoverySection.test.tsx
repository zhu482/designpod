// @vitest-environment jsdom
import type { LoomLocalModelProbeResponse } from "@designpod/canvas-contracts/ipc";
import { flush } from "@designpod/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalModelDiscoverySection } from "./LocalModelDiscoverySection";

const probeMocks = vi.hoisted(() => ({
  probe: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomLocalModelsApi: probeMocks,
}));

const sampleProbeResponse: LoomLocalModelProbeResponse = {
  scannedAt: "2026-12-01T15:30:00.000Z",
  servers: [
    {
      id: "ollama-local",
      name: "Ollama (本地)",
      baseUrl: "http://127.0.0.1:11434/v1",
      reachable: true,
      models: ["qwen3:8b", "deepseek-r1:14b"],
      latencyMs: 8,
    },
    {
      id: "lm-studio",
      name: "LM Studio (本地)",
      baseUrl: "http://127.0.0.1:1234/v1",
      reachable: false,
      models: [],
      error: "未检测到运行中的本地服务",
    },
    {
      id: "vllm-local",
      name: "vLLM (本地)",
      baseUrl: "http://127.0.0.1:8000/v1",
      reachable: false,
      models: [],
      error: "未检测到运行中的本地服务",
    },
  ],
};

describe("LocalModelDiscoverySection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    probeMocks.probe.mockResolvedValue(sampleProbeResponse);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("scans local model servers on click and triggers one-click connect for reachable server", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onConnectServer = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<LocalModelDiscoverySection onConnectServer={onConnectServer} />);
    });
    expect(probeMocks.probe).not.toHaveBeenCalled();

    try {
      const scanButton = container.querySelector(
        '[data-testid="local-model-probe-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        scanButton?.click();
      });
      await flush();

      expect(probeMocks.probe).toHaveBeenCalledTimes(1);
      const ollamaRow = container.querySelector('[data-testid="local-model-server-ollama-local"]');
      const lmStudioRow = container.querySelector('[data-testid="local-model-server-lm-studio"]');
      expect(ollamaRow?.textContent).toContain("Running · 2 models found");
      expect(ollamaRow?.textContent).toContain("qwen3:8b");
      expect(lmStudioRow?.textContent).toContain("未检测到运行中的本地服务");

      const connectBtn = ollamaRow?.querySelector("button");
      expect(connectBtn?.textContent).toContain("Connect");
      await act(async () => {
        connectBtn?.click();
      });
      expect(onConnectServer).toHaveBeenCalledWith({
        name: "Ollama (本地)",
        baseUrl: "http://127.0.0.1:11434/v1",
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
