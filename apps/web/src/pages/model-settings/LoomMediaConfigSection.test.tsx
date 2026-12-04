// @vitest-environment jsdom
import type { LoomMediaConfigSnapshot, LoomMediaModelsResult } from "@loom/contracts/ipc";
import { flush } from "@opendesignbot/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoomMediaConfigSection } from "./LoomMediaConfigSection";
import { LoomMediaProviderDetailPage } from "./LoomMediaProviderDetailPage";

const mediaApiMocks = vi.hoisted(() => ({
  getModels: vi.fn(),
  getConfig: vi.fn(),
  saveConfig: vi.fn(),
  testProvider: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomMediaApi: mediaApiMocks,
}));

const sampleModels: LoomMediaModelsResult = {
  aspects: ["1:1", "16:9"],
  resolutions: ["1K", "2K"],
  videoLengthsSec: [5, 10],
  providers: [
    {
      id: "codex",
      label: "Codex CLI",
      hint: "本机 Codex 订阅免 Key 生图与透明抠图",
      transport: "cli",
      integrated: true,
      capabilities: ["image"],
      credentialsRequired: false,
    },
    {
      id: "grok-cli",
      label: "Grok CLI",
      hint: "本机 Grok CLI 生图与生视频",
      transport: "cli",
      integrated: true,
      capabilities: ["image", "video"],
      credentialsRequired: false,
    },
    {
      id: "volcengine",
      label: "火山方舟 Ark",
      hint: "Seedream 4.5 / Seedance 视频生成",
      transport: "api",
      integrated: true,
      capabilities: ["image", "video"],
      defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      docsUrl: "https://console.volcengine.com/ark",
      credentialsRequired: true,
    },
  ],
  image: [
    {
      id: "codex-gpt-image-2",
      label: "GPT Image 2 (Codex CLI)",
      hint: "支持透明抠图与高质感生图",
      provider: "codex",
      transport: "cli",
      caps: ["t2i", "i2i", "cutout"],
      imageCapabilities: { imageEdit: true, transparentBackground: true },
    },
    {
      id: "grok-cli-imagine",
      label: "Grok Imagine (Grok CLI)",
      hint: "本机订阅免密钥生图与改图",
      provider: "grok-cli",
      transport: "cli",
      caps: ["t2i", "i2i"],
      imageCapabilities: { imageEdit: true, transparentBackground: false },
    },
    {
      id: "doubao-seedream-4-5",
      label: "Seedream 4.5",
      hint: "中文商业视觉与高清生图",
      provider: "volcengine",
      transport: "api",
      caps: ["t2i", "i2i"],
    },
  ],
  video: [
    {
      id: "grok-cli-imagine-video",
      label: "Grok Imagine Video (Grok CLI)",
      hint: "本机订阅免密钥文生视频 / 图生视频 / 多图全能参考",
      provider: "grok-cli",
      transport: "cli",
      caps: ["t2v", "i2v", "omni", "audio"],
    },
    {
      id: "doubao-seedance-1-5-pro",
      label: "Seedance 1.5 Pro",
      hint: "支持文生视频、图生视频与首尾帧",
      provider: "volcengine",
      transport: "api",
      caps: ["t2v", "i2v", "firstlast"],
    },
  ],
};

const sampleConfig: LoomMediaConfigSnapshot = {
  defaultImageModel: "doubao-seedream-4-5",
  defaultVideoModel: undefined,
  providers: {
    codex: {
      configured: true,
      source: "cli",
      cliVersion: "codex-cli 0.98.0",
      cliMessage: "Codex CLI 已就绪",
    },
    "grok-cli": {
      configured: false,
      source: "none",
      cliMessage: "当前未启用 Grok CLI",
    },
    volcengine: {
      configured: true,
      source: "vault",
      maskedKey: "sk-***45",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    },
  },
  cliStatus: {
    codex: {
      available: true,
      version: "codex-cli 0.98.0",
      message: "Codex CLI 已就绪",
    },
    grok: {
      available: false,
      message: "当前未启用 Grok CLI",
    },
  },
};

function mountView(element: React.ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  return {
    container,
    async render(next: React.ReactElement = element) {
      await act(async () => {
        root.render(next);
      });
      await flush();
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("LoomMediaConfigSection and LoomMediaProviderDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mediaApiMocks.getModels.mockResolvedValue(sampleModels);
    mediaApiMocks.getConfig.mockResolvedValue(sampleConfig);
    mediaApiMocks.saveConfig.mockResolvedValue(sampleConfig);
    mediaApiMocks.testProvider.mockResolvedValue({
      ok: true,
      message: "Codex CLI 已就绪 (codex-cli 0.98.0)",
      latencyMs: 12,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("groups media providers by readiness status with source badges and opens provider details", async () => {
    const onOpenProvider = vi.fn();
    const onReadyCountChange = vi.fn();
    const view = mountView(
      <LoomMediaConfigSection
        onReadyCountChange={onReadyCountChange}
        onOpenProvider={onOpenProvider}
      />,
    );
    await view.render();

    try {
      const codexRow = view.container.querySelector('[data-testid="loom-media-provider-codex"]');
      const grokRow = view.container.querySelector('[data-testid="loom-media-provider-grok-cli"]');
      const volcRow = view.container.querySelector(
        '[data-testid="loom-media-provider-volcengine"]',
      );

      expect(view.container.textContent).toContain("已就绪创作引擎");
      expect(view.container.textContent).toContain("其他创作引擎");
      expect(onReadyCountChange).toHaveBeenCalledWith(2);

      expect(codexRow?.textContent).toContain("Codex CLI");
      expect(codexRow?.textContent).toContain("本机 CLI · 免 Key");
      expect(codexRow?.textContent).toContain("已就绪 · codex-cli 0.98.0");
      expect(grokRow?.textContent).toContain("Grok CLI");
      expect(grokRow?.textContent).toContain("本机 CLI · 免 Key");
      expect(grokRow?.textContent).toContain("未就绪");
      expect(volcRow?.textContent).toContain("火山方舟 Ark");
      expect(volcRow?.textContent).toContain("云端 API");
      expect(volcRow?.textContent).toContain("已配置 · sk-***45");

      await act(async () => {
        (codexRow?.querySelector("button") as HTMLButtonElement | null)?.click();
      });
      expect(onOpenProvider).toHaveBeenCalledWith("codex");
    } finally {
      await view.unmount();
    }
  });

  it("tests CLI provider connectivity and sets default media model from detail page", async () => {
    const updatedConfig: LoomMediaConfigSnapshot = {
      ...sampleConfig,
      defaultImageModel: "codex-gpt-image-2",
    };
    mediaApiMocks.saveConfig.mockResolvedValue(updatedConfig);

    const onBack = vi.fn();
    const onOpenCliProvider = vi.fn();
    const view = mountView(
      <LoomMediaProviderDetailPage
        providerId="codex"
        onOpenCliProvider={onOpenCliProvider}
        onBack={onBack}
      />,
    );
    await view.render();

    try {
      const detail = view.container.querySelector('[data-testid="loom-media-provider-detail"]');
      expect(detail?.textContent).toContain("Codex CLI");
      expect(detail?.textContent).toContain("已就绪 · codex-cli 0.98.0");
      expect(detail?.textContent).toContain("透明抠图");
      const specsStrip = view.container.querySelector('[data-testid="loom-media-specs-strip"]');
      expect(specsStrip?.textContent).toContain("1:1");
      expect(specsStrip?.textContent).toContain("16:9");
      expect(specsStrip?.textContent).toContain("1K");
      expect(specsStrip?.textContent).toContain("2K");

      const manageCliButton = [...view.container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("管理 Codex CLI 安装与登录"),
      );
      expect(manageCliButton).toBeDefined();
      await act(async () => {
        manageCliButton?.click();
      });
      expect(onOpenCliProvider).toHaveBeenCalledWith("codex");

      const testButton = view.container.querySelector(
        '[data-testid="loom-media-test-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        testButton?.click();
      });
      await flush();

      expect(mediaApiMocks.testProvider).toHaveBeenCalledWith({ provider: "codex" });
      expect(
        view.container.querySelector('[data-testid="loom-media-test-result"]')?.textContent,
      ).toContain("Codex CLI 已就绪");

      const setDefaultButton = [...view.container.querySelectorAll("button")].find(
        (btn) => btn.textContent?.trim() === "设为默认",
      );
      expect(setDefaultButton).toBeDefined();
      await act(async () => {
        setDefaultButton?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        defaultImageModel: "codex-gpt-image-2",
      });
    } finally {
      await view.unmount();
    }
  });

  it("tests API provider credentials, saves config, and clears saved API key", async () => {
    mediaApiMocks.testProvider.mockResolvedValue({
      ok: true,
      message: "火山方舟连接正常",
    });

    const view = mountView(
      <LoomMediaProviderDetailPage providerId="volcengine" onBack={vi.fn()} />,
    );
    await view.render();

    try {
      const keyInput = view.container.querySelector(
        'input[type="password"]',
      ) as HTMLInputElement | null;
      expect(keyInput).not.toBeNull();
      await act(async () => {
        if (keyInput) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(keyInput, "ark-live-key");
          keyInput.dispatchEvent(new Event("input", { bubbles: true }));
          keyInput.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });

      const testButton = view.container.querySelector(
        '[data-testid="loom-media-test-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        testButton?.click();
      });
      await flush();
      expect(mediaApiMocks.testProvider).toHaveBeenCalledWith({
        provider: "volcengine",
        apiKey: "ark-live-key",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      });

      const clearButton = [...view.container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("清除密钥"),
      );
      await act(async () => {
        clearButton?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        providers: { volcengine: { clearKey: true } },
      });
    } finally {
      await view.unmount();
    }
  });

  it("renders Grok CLI setup guide, video/image capability badges, and specs strip", async () => {
    mediaApiMocks.testProvider.mockResolvedValue({
      ok: true,
      message: "Grok CLI 已就绪 (grok-cli 1.4.0)",
    });

    const view = mountView(<LoomMediaProviderDetailPage providerId="grok-cli" onBack={vi.fn()} />);
    await view.render();

    try {
      const detail = view.container.querySelector('[data-testid="loom-media-provider-detail"]');
      expect(detail?.textContent).toContain("grok --version");
      expect(detail?.textContent).toContain("XAI_API_KEY");
      expect(detail?.textContent).toContain("全能参考");
      expect(detail?.textContent).toContain("含音效");

      const specsStrip = view.container.querySelector('[data-testid="loom-media-specs-strip"]');
      expect(specsStrip?.textContent).toContain("1K");
      expect(specsStrip?.textContent).toContain("2K");
      expect(specsStrip?.textContent).toContain("5s");
      expect(specsStrip?.textContent).toContain("10s");

      const testButton = view.container.querySelector(
        '[data-testid="loom-media-test-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        testButton?.click();
      });
      await flush();
      expect(mediaApiMocks.testProvider).toHaveBeenCalledWith({ provider: "grok-cli" });
      expect(
        view.container.querySelector('[data-testid="loom-media-test-result"]')?.textContent,
      ).toContain("Grok CLI 已就绪");
    } finally {
      await view.unmount();
    }
  });

  it("filters media engines by searchQuery and supports hideHeader on detail page", async () => {
    const filteredView = mountView(
      <LoomMediaConfigSection searchQuery="Seedream" onOpenProvider={vi.fn()} />,
    );
    await filteredView.render();
    try {
      expect(
        filteredView.container.querySelector('[data-testid="loom-media-provider-volcengine"]'),
      ).not.toBeNull();
      expect(
        filteredView.container.querySelector('[data-testid="loom-media-provider-codex"]'),
      ).toBeNull();
    } finally {
      await filteredView.unmount();
    }

    const hiddenHeaderDetail = mountView(
      <LoomMediaProviderDetailPage providerId="codex" hideHeader onBack={vi.fn()} />,
    );
    await hiddenHeaderDetail.render();
    try {
      expect(hiddenHeaderDetail.container.querySelector('button[aria-label="Back"]')).toBeNull();
    } finally {
      await hiddenHeaderDetail.unmount();
    }
  });

  it("renders brand icons and jumps from Grok CLI media detail to Grok CLI management", async () => {
    const onOpenCliProvider = vi.fn();
    const view = mountView(
      <LoomMediaProviderDetailPage
        providerId="grok-cli"
        onOpenCliProvider={onOpenCliProvider}
        onBack={vi.fn()}
      />,
    );
    await view.render();
    try {
      expect(view.container.querySelector('[data-testid="provider-brand-icon"]')).not.toBeNull();
      const manageGrokBtn = [...view.container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("管理 Grok CLI 安装与登录"),
      );
      expect(manageGrokBtn).toBeDefined();
      await act(async () => {
        manageGrokBtn?.click();
      });
      expect(onOpenCliProvider).toHaveBeenCalledWith("grok");
    } finally {
      await view.unmount();
    }
  });
});
