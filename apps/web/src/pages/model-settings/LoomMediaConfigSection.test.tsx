// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { LoomMediaConfigSnapshot, LoomMediaModelsResult } from "@designpod/canvas-contracts/ipc";
import { flush } from "@designpod/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectReadyModelsForSurface, LoomMediaConfigSection } from "./LoomMediaConfigSection";
import { LoomMediaProviderDetailPage } from "./LoomMediaProviderDetailPage";

i18n.load("en", {});
i18n.activate("en");

const mediaApiMocks = vi.hoisted(() => ({
  getModels: vi.fn(),
  getConfig: vi.fn(),
  saveConfig: vi.fn(),
  testProvider: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomMediaApi: mediaApiMocks,
}));

vi.mock("../../components/ConfirmDialog", () => ({
  useConfirm: () => ({
    confirm: async () => true,
    dialog: null,
  }),
}));

const sampleModels: LoomMediaModelsResult = {
  aspects: ["1:1", "16:9"],
  resolutions: ["1K", "2K"],
  videoLengthsSec: [5, 10],
  musicLengthsSec: [30, 60],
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
    {
      id: "kling",
      label: "可灵 Kling 官方",
      hint: "可灵官方 AK/SK 鉴权",
      transport: "api",
      integrated: true,
      capabilities: ["image", "video"],
      authMode: "ak_sk",
      defaultBaseUrl: "https://api-beijing.klingai.com",
      credentialsRequired: true,
    },
    {
      id: "elevenlabs",
      label: "ElevenLabs",
      hint: "Eleven Music 音乐生成与音效合成",
      transport: "api",
      integrated: true,
      capabilities: ["music"],
      defaultBaseUrl: "https://api.elevenlabs.io",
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
  music: [
    {
      id: "elevenlabs/music-v1",
      label: "Eleven Music (ElevenLabs)",
      hint: "商用授权级完整人声与配乐创作",
      provider: "elevenlabs",
      transport: "api",
      caps: ["t2m", "vocal", "instrumental"],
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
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

  it("groups media providers into 3 tiers with capability badges and aligned right status column", async () => {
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
      const subscriptionGroup = view.container.querySelector(
        '[data-testid="loom-media-group-subscription"]',
      );
      const apiGroup = view.container.querySelector('[data-testid="loom-media-group-api"]');
      const customGroup = view.container.querySelector('[data-testid="loom-media-group-custom"]');
      const codexRow = view.container.querySelector('[data-testid="loom-media-provider-codex"]');
      const grokRow = view.container.querySelector('[data-testid="loom-media-provider-grok-cli"]');
      const volcRow = view.container.querySelector(
        '[data-testid="loom-media-provider-volcengine"]',
      );
      const customRow = view.container.querySelector(
        '[data-testid="loom-media-provider-custom-image"]',
      );

      expect(subscriptionGroup?.textContent).toContain("Official Subscriptions · Local No-Key");
      expect(apiGroup?.textContent).toContain("Official & Aggregator APIs");
      expect(customGroup?.textContent).toContain("Custom & Third-Party Gateways");
      expect(onReadyCountChange).toHaveBeenCalledWith(2);

      expect(codexRow?.textContent).toContain("Codex CLI");
      expect(codexRow?.textContent).toContain("Image");
      expect(codexRow?.textContent).toContain("Ready · codex-cli 0.98.0");
      expect(grokRow?.textContent).toContain("Grok CLI");
      expect(grokRow?.textContent).toContain("Image");
      expect(grokRow?.textContent).toContain("Video");
      expect(grokRow?.textContent).toContain("Not ready");
      expect(volcRow?.textContent).toContain("火山方舟 Ark");
      expect(volcRow?.textContent).toContain("Image");
      expect(volcRow?.textContent).toContain("Video");
      expect(volcRow?.textContent).toContain("Configured · sk-***45");
      expect(customRow?.textContent).toContain("自定义图像 API");
      expect(customRow?.textContent).toContain("Not configured");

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
      expect(detail?.textContent).toContain("Ready · codex-cli 0.98.0");
      expect(detail?.textContent).toContain("Transparent Cutout");
      const specsStrip = view.container.querySelector('[data-testid="loom-media-specs-strip"]');
      expect(specsStrip?.textContent).toContain("1:1");
      expect(specsStrip?.textContent).toContain("16:9");
      expect(specsStrip?.textContent).toContain("1K");
      expect(specsStrip?.textContent).toContain("2K");

      const manageCliButton = [...view.container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("Manage Codex CLI install & sign-in"),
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
        (btn) => btn.textContent?.trim() === "Set as default",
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
        btn.textContent?.includes("Clear key"),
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
      expect(detail?.textContent).toContain("Omni Reference");
      expect(detail?.textContent).toContain("With Audio");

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
        btn.textContent?.includes("Manage Grok CLI install & sign-in"),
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

  it("scopes providers and default model selectors cleanly per modality (image / video / music)", async () => {
    const onReadyCountsChange = vi.fn();

    const imageView = mountView(
      <LoomMediaConfigSection
        modality="image"
        onReadyCountsChange={onReadyCountsChange}
        onOpenProvider={vi.fn()}
      />,
    );
    await imageView.render();
    try {
      expect(onReadyCountsChange).toHaveBeenCalledWith({ image: 2, video: 1, music: 0 });
      expect(imageView.container.textContent).toContain("Default image model");
      expect(imageView.container.textContent).not.toContain("Default video model");
      expect(imageView.container.textContent).not.toContain("Default music model");
      expect(
        imageView.container.querySelector('[data-testid="loom-media-provider-elevenlabs"]'),
      ).toBeNull();
    } finally {
      await imageView.unmount();
    }

    const videoView = mountView(
      <LoomMediaConfigSection modality="video" onOpenProvider={vi.fn()} />,
    );
    await videoView.render();
    try {
      expect(videoView.container.textContent).toContain("Default video model");
      expect(videoView.container.textContent).not.toContain("Default image model");
      expect(
        videoView.container.querySelector('[data-testid="loom-media-provider-codex"]'),
      ).toBeNull();
      expect(
        videoView.container.querySelector('[data-testid="loom-media-provider-kling"]'),
      ).not.toBeNull();
    } finally {
      await videoView.unmount();
    }

    const musicView = mountView(
      <LoomMediaConfigSection modality="music" onOpenProvider={vi.fn()} />,
    );
    await musicView.render();
    try {
      expect(musicView.container.textContent).toContain("Default music model");
      expect(musicView.container.textContent).not.toContain("Default image model");
      expect(
        musicView.container.querySelector('[data-testid="loom-media-provider-elevenlabs"]'),
      ).not.toBeNull();
      expect(
        musicView.container.querySelector('[data-testid="loom-media-provider-volcengine"]'),
      ).toBeNull();
    } finally {
      await musicView.unmount();
    }
  });

  it("supports AK/SK dual inputs on kling and music specs/defaults on elevenlabs", async () => {
    mediaApiMocks.testProvider.mockResolvedValue({ ok: true, message: "Kling JWT ok" });
    const klingView = mountView(
      <LoomMediaProviderDetailPage providerId="kling" onBack={vi.fn()} />,
    );
    await klingView.render();
    try {
      const inputs = klingView.container.querySelectorAll('input[type="password"]');
      expect(inputs).toHaveLength(2);
      const akInput = inputs[0] as HTMLInputElement;
      const skInput = klingView.container.querySelector(
        '[data-testid="loom-media-secret-key-input"]',
      ) as HTMLInputElement;
      expect(skInput).not.toBeNull();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(akInput, "kling-ak-99");
        akInput.dispatchEvent(new Event("input", { bubbles: true }));
        setter?.call(skInput, "kling-sk-88");
        skInput.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const testButton = klingView.container.querySelector(
        '[data-testid="loom-media-test-button"]',
      ) as HTMLButtonElement;
      await act(async () => {
        testButton.click();
      });
      await flush();

      expect(mediaApiMocks.testProvider).toHaveBeenCalledWith({
        provider: "kling",
        apiKey: "kling-ak-99",
        secretKey: "kling-sk-88",
        baseUrl: "https://api-beijing.klingai.com",
      });
    } finally {
      await klingView.unmount();
    }

    mediaApiMocks.getConfig.mockResolvedValueOnce(sampleConfig);
    const unreadyMusicView = mountView(
      <LoomMediaProviderDetailPage providerId="elevenlabs" onBack={vi.fn()} />,
    );
    await unreadyMusicView.render();
    try {
      const specsStrip = unreadyMusicView.container.querySelector(
        '[data-testid="loom-media-specs-strip"]',
      );
      expect(specsStrip?.textContent).toContain("30s");
      expect(specsStrip?.textContent).toContain("60s");
      expect(unreadyMusicView.container.textContent).toContain("Text to Music");

      const defaultBtn = unreadyMusicView.container.querySelector(
        '[data-testid="loom-media-detail-default-elevenlabs/music-v1"]',
      ) as HTMLButtonElement | null;
      const fallbackBtn = unreadyMusicView.container.querySelector(
        '[data-testid="loom-media-detail-fallback-elevenlabs/music-v1"]',
      ) as HTMLButtonElement | null;
      expect(defaultBtn?.disabled).toBe(true);
      expect(defaultBtn?.textContent).toContain("Setup required");
      expect(fallbackBtn?.disabled).toBe(true);
    } finally {
      await unreadyMusicView.unmount();
    }

    const readyMusicConfig: LoomMediaConfigSnapshot = {
      ...sampleConfig,
      providers: {
        ...sampleConfig.providers,
        elevenlabs: { configured: true, source: "vault", maskedKey: "el-***1" },
      },
    };
    mediaApiMocks.getConfig.mockResolvedValueOnce(readyMusicConfig);
    mediaApiMocks.saveConfig.mockResolvedValueOnce({
      ...readyMusicConfig,
      fallbackMusicModels: ["elevenlabs/music-v1"],
    });
    const readyMusicView = mountView(
      <LoomMediaProviderDetailPage providerId="elevenlabs" onBack={vi.fn()} />,
    );
    await readyMusicView.render();
    try {
      const fallbackBtn = readyMusicView.container.querySelector(
        '[data-testid="loom-media-detail-fallback-elevenlabs/music-v1"]',
      ) as HTMLButtonElement | null;
      expect(fallbackBtn?.disabled).toBe(false);
      await act(async () => {
        fallbackBtn?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        fallbackMusicModels: ["elevenlabs/music-v1"],
      });

      const defaultBtn = readyMusicView.container.querySelector(
        '[data-testid="loom-media-detail-default-elevenlabs/music-v1"]',
      ) as HTMLButtonElement | null;
      expect(defaultBtn?.disabled).toBe(false);
      await act(async () => {
        defaultBtn?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        defaultMusicModel: "elevenlabs/music-v1",
        fallbackMusicModels: [],
      });
    } finally {
      await readyMusicView.unmount();
    }
  });

  it("restricts default and backup pickers strictly to ready models and supports ordered backup management", async () => {
    const configWithTwoReadyImageAndFallbacks: LoomMediaConfigSnapshot = {
      ...sampleConfig,
      defaultImageModel: "doubao-seedream-4-5",
      fallbackImageModels: ["codex-gpt-image-2", "grok-cli-imagine"],
      providers: {
        ...sampleConfig.providers,
        "custom-image": {
          configured: true,
          source: "vault",
          baseUrl: "https://custom.local/v1",
          model: "my-custom-flux",
        },
      },
    };
    mediaApiMocks.getConfig.mockResolvedValue(configWithTwoReadyImageAndFallbacks);
    mediaApiMocks.saveConfig.mockResolvedValue(configWithTwoReadyImageAndFallbacks);

    const view = mountView(<LoomMediaConfigSection modality="image" onOpenProvider={vi.fn()} />);
    await view.render();
    try {
      const defaultTrigger = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="loom-media-default-trigger-image"]',
      )!;
      expect(defaultTrigger).not.toBeNull();
      await act(async () => {
        defaultTrigger.click();
      });
      await flush();
      const optionTexts = [...document.querySelectorAll('[role="option"]')].map(
        (el) => el.textContent ?? "",
      );
      expect(optionTexts.some((t) => t.includes("Seedream"))).toBe(true);
      expect(optionTexts.some((t) => t.includes("GPT Image"))).toBe(true);
      expect(optionTexts.some((t) => t.includes("my-custom-flux"))).toBe(true);
      // Unready grok-cli-imagine must NEVER appear as a selectable option.
      expect(optionTexts.some((t) => t.toLowerCase().includes("grok"))).toBe(false);
      await act(async () => {
        defaultTrigger.click();
      });
      await flush();

      // Already-saved fallback grok-cli-imagine is marked Not ready in the active list.
      const unreadyChip = view.container.querySelector(
        '[data-testid="loom-media-fallback-item-grok-cli-imagine"]',
      );
      expect(unreadyChip?.textContent).toContain("Not ready");

      // Reorder #2 -> up via DropdownMenu row action
      const openMenu = async () => {
        const menuTrigger = unreadyChip?.querySelector<HTMLButtonElement>(
          'button[aria-label^="More actions"]',
        );
        expect(menuTrigger).not.toBeNull();
        await act(async () => {
          menuTrigger?.click();
        });
        await flush();
      };

      await openMenu();
      const moveUpItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (el) => el.textContent?.trim() === "Move up",
      );
      expect(moveUpItem).toBeDefined();
      await act(async () => {
        moveUpItem?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        fallbackImageModels: ["grok-cli-imagine", "codex-gpt-image-2"],
      });

      // Remove a fallback via DropdownMenu row action
      await openMenu();
      const removeItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (el) => el.textContent?.trim() === "Remove",
      );
      expect(removeItem).toBeDefined();
      await act(async () => {
        removeItem?.click();
      });
      await flush();
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        fallbackImageModels: ["codex-gpt-image-2"],
      });
    } finally {
      await view.unmount();
    }
  });

  it("allows adding multiple custom media APIs, saving with custom name, and deleting a dynamic custom API", async () => {
    const onOpenProvider = vi.fn();
    const listView = mountView(
      <LoomMediaConfigSection modality="image" onOpenProvider={onOpenProvider} />,
    );
    await listView.render();
    try {
      const addButton = listView.container.querySelector<HTMLButtonElement>(
        '[data-testid="loom-media-add-custom-button"]',
      );
      expect(addButton).not.toBeNull();
      await act(async () => {
        addButton?.click();
      });
      expect(onOpenProvider).toHaveBeenCalledTimes(1);
      const createdId = onOpenProvider.mock.calls[0]?.[0] as string;
      expect(createdId).toMatch(/^custom-image:[a-zA-Z0-9_-]+$/);
    } finally {
      await listView.unmount();
    }

    // Opening a brand-new unsaved dynamic custom API renders the form immediately with Name, Base URL, and Model ID.
    const onBack = vi.fn();
    const dynamicId = "custom-image:gw-team" as const;
    const savedDynamicConfig: LoomMediaConfigSnapshot = {
      ...sampleConfig,
      providers: {
        ...sampleConfig.providers,
        [dynamicId]: {
          configured: true,
          source: "vault",
          label: "Team Flux Relay",
          baseUrl: "https://team-flux.example/v1",
          model: "flux-pro",
        },
      },
    };
    mediaApiMocks.saveConfig.mockResolvedValueOnce(savedDynamicConfig);

    const detailView = mountView(
      <LoomMediaProviderDetailPage providerId={dynamicId} onBack={onBack} />,
    );
    await detailView.render();
    try {
      const nameInput = detailView.container.querySelector<HTMLInputElement>(
        '[data-testid="loom-media-label-input"]',
      );
      const textInputs = [...detailView.container.querySelectorAll<HTMLInputElement>('input[type="text"]')];
      const baseUrlInput = textInputs[1];
      const modelInput = textInputs[2];
      expect(nameInput).not.toBeNull();
      expect(baseUrlInput).toBeDefined();
      expect(modelInput).toBeDefined();

      const setInputValue = (el: HTMLInputElement | null | undefined, val: string) => {
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(el, val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };

      await act(async () => {
        setInputValue(nameInput, "Team Flux Relay");
        setInputValue(baseUrlInput, "https://team-flux.example/v1");
        setInputValue(modelInput, "flux-pro");
      });

      const saveBtn = [...detailView.container.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("Save configuration"),
      );
      await act(async () => {
        saveBtn?.click();
      });
      await flush();

      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        providers: {
          [dynamicId]: {
            label: "Team Flux Relay",
            baseUrl: "https://team-flux.example/v1",
            model: "flux-pro",
          },
        },
      });

      // Now delete button is visible and sends { delete: true } + navigates back.
      const deleteBtn = detailView.container.querySelector<HTMLButtonElement>(
        '[data-testid="loom-media-delete-button"]',
      );
      expect(deleteBtn).not.toBeNull();
      mediaApiMocks.saveConfig.mockResolvedValueOnce(sampleConfig);
      await act(async () => {
        deleteBtn?.click();
      });
      await flush();

      expect(mediaApiMocks.saveConfig).toHaveBeenLastCalledWith({
        providers: {
          [dynamicId]: { delete: true },
        },
      });
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      await detailView.unmount();
    }

    // Verify collectReadyModelsForSurface surfaces multiple dynamic custom image APIs with distinct IDs & zero duplicates.
    const multiModels: LoomMediaModelsResult = {
      ...sampleModels,
      providers: [
        ...sampleModels.providers,
        {
          id: "custom-image:gw-1",
          label: "Gateway One",
          hint: "OpenAI-compatible",
          transport: "api",
          integrated: true,
          capabilities: ["image"],
          credentialsRequired: false,
          supportsCustomModel: true,
        },
        {
          id: "custom-image:gw-2",
          label: "Gateway Two",
          hint: "OpenAI-compatible",
          transport: "api",
          integrated: true,
          capabilities: ["image"],
          credentialsRequired: false,
          supportsCustomModel: true,
        },
      ],
      image: [
        ...sampleModels.image,
        {
          id: "custom-image:gw-1",
          label: "flux-pro",
          hint: "Gateway One",
          provider: "custom-image:gw-1",
          transport: "api",
          caps: ["t2i", "i2i"],
        },
        {
          id: "custom-image:gw-2",
          label: "flux-pro",
          hint: "Gateway Two",
          provider: "custom-image:gw-2",
          transport: "api",
          caps: ["t2i", "i2i"],
        },
      ],
    };
    const multiConfig: LoomMediaConfigSnapshot = {
      ...sampleConfig,
      providers: {
        ...sampleConfig.providers,
        "custom-image:gw-1": {
          configured: true,
          label: "Gateway One",
          baseUrl: "https://one.example/v1",
          model: "flux-pro",
        },
        "custom-image:gw-2": {
          configured: true,
          label: "Gateway Two",
          baseUrl: "https://two.example/v1",
          model: "flux-pro",
        },
      },
    };
    const readyOptions = collectReadyModelsForSurface("image", multiModels, multiConfig);
    const customOptions = readyOptions.filter((opt) => opt.model.id.startsWith("custom-image:"));
    expect(customOptions).toHaveLength(2);
    expect(customOptions.map((o) => ({ id: o.model.id, providerLabel: o.providerLabel }))).toEqual([
      { id: "custom-image:gw-1", providerLabel: "Gateway One" },
      { id: "custom-image:gw-2", providerLabel: "Gateway Two" },
    ]);
  });
});
