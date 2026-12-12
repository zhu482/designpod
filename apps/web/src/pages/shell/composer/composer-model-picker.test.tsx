// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { LoomMediaConfigSnapshot, LoomMediaModelsResult } from "@designpod/canvas-contracts/ipc";
import type { Bot } from "@designpod/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerModelKeys } from "./composer-model-picker";

const mediaApiMocks = vi.hoisted(() => ({
  getModels: vi.fn(),
  getConfig: vi.fn(),
  saveConfig: vi.fn(),
}));

const sampleMediaModels: LoomMediaModelsResult = {
  aspects: ["1:1", "16:9"],
  resolutions: ["1K", "2K"],
  videoLengthsSec: [5, 10],
  musicLengthsSec: [30, 60],
  providers: [
    {
      id: "volcengine",
      label: "Volcengine Ark",
      hint: "Seedream image generation",
      transport: "api",
      integrated: true,
      capabilities: ["image"],
      credentialsRequired: true,
    },
    {
      id: "codex",
      label: "Codex CLI",
      hint: "Codex image generation",
      transport: "cli",
      integrated: true,
      capabilities: ["image"],
      credentialsRequired: false,
    },
  ],
  image: [
    {
      id: "doubao-seedream-4-5",
      label: "Seedream 4.5 (Volcengine)",
      hint: "High quality image generation",
      provider: "volcengine",
      transport: "api",
      caps: ["t2i", "i2i"],
    },
    {
      id: "codex-gpt-image-2",
      label: "GPT Image 2 (Codex CLI)",
      hint: "Transparent cutout support",
      provider: "codex",
      transport: "cli",
      caps: ["t2i", "cutout"],
    },
  ],
  video: [],
  music: [],
};

const sampleMediaConfig: LoomMediaConfigSnapshot = {
  defaultImageModel: "doubao-seedream-4-5",
  defaultVideoModel: undefined,
  providers: {
    volcengine: {
      configured: true,
      source: "vault",
      maskedKey: "sk-***45",
    },
    codex: {
      configured: true,
      source: "cli",
      cliVersion: "codex-cli 0.98.0",
    },
  },
  cliStatus: {
    codex: { available: true, version: "codex-cli 0.98.0" },
    grok: { available: false },
  },
};

vi.mock("../../../lib/loom/loom-api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/loom/loom-api-client")>();
  return {
    ...actual,
    loomCliProvidersApi: {
      ...actual.loomCliProvidersApi,
      prewarm: vi.fn(async () => ({ ok: true })),
    },
    loomMediaApi: {
      ...actual.loomMediaApi,
      getModels: mediaApiMocks.getModels,
      getConfig: mediaApiMocks.getConfig,
      saveConfig: mediaApiMocks.saveConfig,
    },
  };
});

vi.mock("../../../lib/query/rpc", () => {
  const rpc = {
    bots: { update: vi.fn(), list: vi.fn(async () => []) },
    models: {
      credentials: vi.fn(async () => [{ provider: "acme", label: "Acme" }]),
      list: vi.fn(async () => [
        { provider: "acme", id: "fast", label: "Fast", thinkingLevels: ["low", "high"] },
        { provider: "acme", id: "smart", label: "Smart" },
        { provider: "acme", id: "steady", label: "Steady", thinkingLevels: ["medium"] },
        { provider: "acme", id: "deep", label: "Deep", thinkingLevels: ["low", "medium", "high"] },
      ]),
    },
    me: vi.fn(async () => ({ defaultProvider: "acme", defaultModel: "fast" })),
    usage: {
      limits: vi.fn(async () => []),
      breakdown: vi.fn(async () => ({ range: "7d", models: [] })),
    },
  };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
  };
});
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  const i18n = {
    locale: "en",
    _: (d: { message?: string; id?: string } | string) =>
      typeof d === "string" ? d : (d.message ?? d.id ?? ""),
  };
  return {
    useLingui: () => ({ t, i18n }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});

const { rpc } = await import("../../../lib/query/rpc");
const { ComposerModelPicker } = await import("./composer-model-picker");

const bot = {
  id: "bot-1",
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
} as unknown as Bot;

describe("ComposerModelPicker", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = () => undefined;
    mediaApiMocks.getModels.mockReset();
    mediaApiMocks.getConfig.mockReset();
    mediaApiMocks.saveConfig.mockReset();
    mediaApiMocks.getModels.mockResolvedValue(sampleMediaModels);
    mediaApiMocks.getConfig.mockResolvedValue(sampleMediaConfig);
    mediaApiMocks.saveConfig.mockImplementation(
      async (patch: { defaultImageModel?: string | null }) => ({
        ...sampleMediaConfig,
        defaultImageModel:
          patch.defaultImageModel === null
            ? undefined
            : (patch.defaultImageModel ?? sampleMediaConfig.defaultImageModel),
      }),
    );
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it.each([
    ["oauth", "Example Abonnement"],
    ["api_key", "Acme"],
  ])("shows the serving %s connection name in the model list", async (authKind, name) => {
    i18n.load("de", { "Example subscription": "Example Abonnement" });
    i18n.activate("de");
    vi.mocked(rpc.models.credentials).mockResolvedValueOnce([
      { id: "connection", provider: "acme", label: "Acme", authKind, hasKey: true },
    ] as never);
    vi.mocked(rpc.models.list).mockResolvedValueOnce([
      {
        provider: "acme",
        providerName: "Acme",
        subscriptionName: "Example subscription",
        auth: "both",
        id: "fast",
        label: "Fast",
      },
    ] as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={vi.fn()} onConnect={vi.fn()} open />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => {
      const option = document.querySelector('[role="option"][aria-label^="Fast"]');
      expect(option?.getAttribute("aria-label")).toBe(`Fast (${name})`);
    });
  });

  it("names the Space default's model and saves a pick to the bot", async () => {
    const onSaved = vi.fn();
    const updated = { ...bot, modelProvider: "acme", modelId: "smart" };
    vi.mocked(rpc.bots.update).mockResolvedValue(updated as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={onSaved} onConnect={vi.fn()} />
        </QueryClientProvider>,
      ),
    );

    const trigger = await vi.waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Model"]');
      if (!button) throw new Error("not rendered yet");
      return button;
    });
    expect(trigger.textContent).toContain("Fast");
    // The Space default's model thinks, so its default level shows too, as one it offers.
    expect(trigger.textContent).toContain("High");

    act(() => trigger.click());
    const smart = await vi.waitFor(() => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((row) =>
        row.textContent?.includes("Smart"),
      );
      if (!option) throw new Error("list not open");
      return option;
    });
    act(() => smart.click());

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated, "acme::smart"));
    expect(rpc.bots.update).toHaveBeenCalledWith({
      botId: "bot-1",
      modelProvider: "acme",
      modelId: "smart",
      thinkingLevel: null,
    });
  });

  it("opens when its owner asks, as the keyboard shortcut does, and reports closing", async () => {
    const onOpenChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={bot}
            onSaved={vi.fn()}
            onConnect={vi.fn()}
            open
            onOpenChange={onOpenChange}
          />
        </QueryClientProvider>,
      ),
    );
    const option = await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>('[role="option"]');
      if (!row) throw new Error("list not open");
      return row;
    });
    act(() => {
      option.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("steps to the next thinking level from the keyboard, wrapping at the end", async () => {
    const registered: { keys: ComposerModelKeys | null } = { keys: null };
    const register = (next: ComposerModelKeys | null) => {
      registered.keys = next;
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const render = (current: Bot) =>
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <ComposerModelPicker
              bot={current}
              onSaved={vi.fn()}
              onConnect={vi.fn()}
              onKeysChange={register}
            />
          </QueryClientProvider>,
        ),
      );
    vi.mocked(rpc.bots.update).mockResolvedValue({ ...bot, thinkingLevel: "low" } as never);
    render({ ...bot, thinkingLevel: "high" } as Bot);
    await vi.waitFor(() =>
      expect(container.querySelector('button[aria-label^="Model"]')).not.toBeNull(),
    );

    let stepped: boolean | undefined;
    act(() => {
      stepped = registered.keys?.stepThinking();
    });
    expect(stepped).toBe(true);
    await vi.waitFor(() =>
      expect(rpc.bots.update).toHaveBeenLastCalledWith({ botId: "bot-1", thinkingLevel: "low" }),
    );
  });

  it("offers no thinking step for a model without levels", async () => {
    const registered: { keys: ComposerModelKeys | null } = { keys: null };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={{ ...bot, modelProvider: "acme", modelId: "smart" } as Bot}
            onSaved={vi.fn()}
            onConnect={vi.fn()}
            onKeysChange={(next) => {
              registered.keys = next;
            }}
          />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() =>
      expect(container.querySelector('button[aria-label^="Model"]')).not.toBeNull(),
    );
    vi.mocked(rpc.bots.update).mockClear();
    expect(registered.keys?.stepThinking()).toBe(false);
    expect(rpc.bots.update).not.toHaveBeenCalled();
  });

  it("saves Default when a step lands on the default's level, so the bot keeps following it", async () => {
    const registered: { keys: ComposerModelKeys | null } = { keys: null };
    vi.mocked(rpc.bots.update).mockResolvedValue({ ...bot, thinkingLevel: null } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={{ ...bot, modelProvider: "acme", modelId: "deep", thinkingLevel: "low" } as Bot}
            onSaved={vi.fn()}
            onConnect={vi.fn()}
            onKeysChange={(next) => {
              registered.keys = next;
            }}
          />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(registered.keys).not.toBeNull());
    let stepped: boolean | undefined;
    act(() => {
      stepped = registered.keys?.stepThinking();
    });
    expect(stepped).toBe(true);
    await vi.waitFor(() =>
      expect(rpc.bots.update).toHaveBeenLastCalledWith({ botId: "bot-1", thinkingLevel: null }),
    );
  });

  it("keeps a one-level model on its default rather than saving the same level", async () => {
    const registered: { keys: ComposerModelKeys | null } = { keys: null };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={{ ...bot, modelProvider: "acme", modelId: "steady" } as Bot}
            onSaved={vi.fn()}
            onConnect={vi.fn()}
            onKeysChange={(next) => {
              registered.keys = next;
            }}
          />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() =>
      expect(container.querySelector('button[aria-label^="Model"]')).not.toBeNull(),
    );
    vi.mocked(rpc.bots.update).mockClear();
    expect(registered.keys?.stepThinking()).toBe(false);
    expect(rpc.bots.update).not.toHaveBeenCalled();
  });

  it("saves a thinking level from beside the model list", async () => {
    const onSaved = vi.fn();
    const updated = { ...bot, thinkingLevel: "low" };
    vi.mocked(rpc.bots.update).mockResolvedValue(updated as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={onSaved} onConnect={vi.fn()} />
        </QueryClientProvider>,
      ),
    );
    const trigger = await vi.waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Model"]');
      if (!button) throw new Error("not rendered yet");
      return button;
    });
    act(() => trigger.click());
    const level = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (row) => row.textContent === name,
      );
    const low = await vi.waitFor(() => {
      const option = level("Low");
      if (!option) throw new Error("thinking levels not shown");
      return option;
    });
    // The level in use is checked: the model's default, while none is saved.
    expect(level("High")?.dataset.checked).toBe("true");
    act(() => low.click());

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated, "low"));
    expect(rpc.bots.update).toHaveBeenLastCalledWith({ botId: "bot-1", thinkingLevel: "low" });
  });

  it("renders a visual thinking progress slider and saves changes from it", async () => {
    const onSaved = vi.fn();
    const updated = { ...bot, modelProvider: "acme", modelId: "deep", thinkingLevel: "low" };
    vi.mocked(rpc.bots.update).mockResolvedValue(updated as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={{ ...bot, modelProvider: "acme", modelId: "deep", thinkingLevel: "high" } as Bot}
            onSaved={onSaved}
            onConnect={vi.fn()}
            open
          />
        </QueryClientProvider>,
      ),
    );
    const slider = await vi.waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('[data-testid="thinking-level-slider"]');
      if (!el) throw new Error("slider not shown");
      return el;
    });
    expect(slider.min).toBe("0");
    expect(slider.max).toBe("2");
    expect(slider.value).toBe("2");
    expect(document.querySelector('[data-testid="thinking-level-badge"]')?.textContent).toBe(
      "High",
    );

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, "0");
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated, "low"));
    expect(rpc.bots.update).toHaveBeenLastCalledWith({ botId: "bot-1", thinkingLevel: "low" });
  });

  it("shows provider quota micro-rings and model context window badges", async () => {
    vi.mocked(rpc.models.credentials).mockResolvedValueOnce([
      { id: "cred-acme", provider: "acme", label: "Acme", authKind: "oauth", hasKey: true },
    ] as never);
    vi.mocked(rpc.models.list).mockResolvedValueOnce([
      {
        provider: "acme",
        providerName: "Acme",
        id: "deep",
        label: "Deep",
        contextWindow: 256_000,
        thinkingLevels: ["low", "medium", "high"],
      },
    ] as never);
    vi.mocked(rpc.usage.limits).mockResolvedValueOnce([
      {
        credentialId: "cred-acme",
        name: "Acme",
        windows: [{ period: "week", usedPercent: 30, resetsAt: "2026-12-09T00:00:00.000Z" }],
      },
    ] as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker
            bot={{ ...bot, modelProvider: "acme", modelId: "deep" } as Bot}
            onSaved={vi.fn()}
            onConnect={vi.fn()}
            open
          />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="composer-provider-ring-acme"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-testid="model-context-window"]')?.textContent).toBe(
      "256K",
    );
  });

  it("still shows with nothing connected, and offers to connect a model", async () => {
    vi.mocked(rpc.models.credentials).mockResolvedValueOnce([]);
    const onConnect = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={vi.fn()} onConnect={onConnect} />
        </QueryClientProvider>,
      ),
    );
    const trigger = await vi.waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Model"]');
      if (!button) throw new Error("not rendered yet");
      return button;
    });
    act(() => trigger.click());
    const connect = await vi.waitFor(() => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (row) => row.textContent === "Connect a model",
      );
      if (!option) throw new Error("no connect row");
      return option;
    });
    act(() => connect.click());
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("switches to Image mode, lists ready image models, and hides the thinking slider", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={vi.fn()} onConnect={vi.fn()} open />
        </QueryClientProvider>,
      ),
    );

    const imageTab = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-model-mode-image"]',
      );
      if (!btn) throw new Error("mode tabs not rendered");
      return btn;
    });
    expect(document.querySelector('[data-testid="thinking-level-slider"]')).not.toBeNull();

    act(() => imageTab.click());

    await vi.waitFor(() => {
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      expect(options.some((row) => row.textContent?.includes("Seedream 4.5"))).toBe(true);
    });
    expect(document.querySelector('[data-testid="thinking-level-slider"]')).toBeNull();
    expect(document.querySelector('[data-testid="composer-image-default-bar"]')).not.toBeNull();
    expect(
      document.querySelector('[data-testid="composer-image-default-label"]')?.textContent,
    ).toBe("Seedream 4.5");
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label^="Model"]');
    expect(trigger?.textContent).toContain("Fast");
  });

  it("saves the default image model on selection and resets to Auto on click", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={vi.fn()} onConnect={vi.fn()} open />
        </QueryClientProvider>,
      ),
    );

    const imageTab = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-model-mode-image"]',
      );
      if (!btn) throw new Error("mode tabs not rendered");
      return btn;
    });
    act(() => imageTab.click());

    const codexProviderTab = await vi.waitFor(() => {
      const tab = document.querySelector<HTMLButtonElement>(
        '[data-testid="chat-model-provider-rail"] button[aria-label="Codex CLI"]',
      );
      if (!tab) throw new Error("codex provider tab not rendered");
      return tab;
    });
    act(() => codexProviderTab.click());

    const gptImageOption = await vi.waitFor(() => {
      const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
        el.textContent?.includes("GPT Image 2"),
      );
      if (!row) throw new Error("GPT Image 2 option not found");
      return row;
    });
    act(() => gptImageOption.click());

    await vi.waitFor(() => {
      expect(mediaApiMocks.saveConfig).toHaveBeenCalledWith({
        defaultImageModel: "codex-gpt-image-2",
      });
    });
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="composer-image-default-label"]')?.textContent,
      ).toBe("GPT Image 2");
    });

    await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-image-reset-auto"]',
      );
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(false);
    });

    const autoButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="composer-image-reset-auto"]',
    )!;
    act(() => autoButton.click());

    await vi.waitFor(() => {
      expect(mediaApiMocks.saveConfig).toHaveBeenLastCalledWith({ defaultImageModel: null });
    });
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-testid="composer-image-default-label"]')?.textContent,
      ).toBe("Auto");
    });
  });

  it("shows empty image-engine state and opens model settings from Connect CTA", async () => {
    const onConnect = vi.fn();
    mediaApiMocks.getConfig.mockResolvedValue({
      defaultImageModel: undefined,
      defaultVideoModel: undefined,
      providers: {},
      cliStatus: { codex: { available: false }, grok: { available: false } },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <ComposerModelPicker bot={bot} onSaved={vi.fn()} onConnect={onConnect} open />
        </QueryClientProvider>,
      ),
    );

    const imageTab = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-model-mode-image"]',
      );
      if (!btn) throw new Error("mode tabs not rendered");
      return btn;
    });
    act(() => imageTab.click());

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("No ready engines");
    });
    const connectBtn = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (row) => row.textContent === "Connect or manage providers",
    )!;
    act(() => connectBtn.click());
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("resets back to Chat mode when closed and reopened", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderOpen = (open: boolean) =>
      act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <ComposerModelPicker
              bot={bot}
              onSaved={vi.fn()}
              onConnect={vi.fn()}
              open={open}
              onOpenChange={vi.fn()}
            />
          </QueryClientProvider>,
        ),
      );

    renderOpen(true);
    const imageTab = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-model-mode-image"]',
      );
      if (!btn) throw new Error("mode tabs not rendered");
      return btn;
    });
    act(() => imageTab.click());
    expect(imageTab.getAttribute("aria-selected")).toBe("true");

    renderOpen(false);
    renderOpen(true);
    await vi.waitFor(() => {
      const chatTab = document.querySelector<HTMLButtonElement>(
        '[data-testid="composer-model-mode-chat"]',
      );
      expect(chatTab?.getAttribute("aria-selected")).toBe("true");
    });
  });
});
