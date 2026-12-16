// @vitest-environment jsdom

import type { Bot } from "@designpod/contracts";
import { flush } from "@designpod/core/test-async";
import type * as UiWeb from "@designpod/ui-web";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act, createContext, useContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopUpdatesProvider } from "../../../components/DesktopUpdates";
import { WorkspacePageRail } from "./workspace-page-rail";

type UiWebModule = typeof UiWeb;

const rpcMocks = vi.hoisted(() => ({
  me: vi.fn(),
  credentials: vi.fn(),
  modelsList: vi.fn(),
  usageLimits: vi.fn(),
  usageBreakdown: vi.fn(),
  botsUpdate: vi.fn(),
}));

vi.mock("../../../lib/query/rpc", () => {
  const rpc = {
    me: rpcMocks.me,
    models: {
      credentials: rpcMocks.credentials,
      list: rpcMocks.modelsList,
    },
    usage: {
      limits: rpcMocks.usageLimits,
      breakdown: rpcMocks.usageBreakdown,
    },
    bots: {
      update: rpcMocks.botsUpdate,
      list: vi.fn(async () => []),
    },
  };
  return {
    selectedSpaceId: () => "space-1",
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
  };
});

vi.mock("../../../components/billing/PlanUsage", () => ({
  usePlanUsage: () => ({
    plans: [
      {
        credentialId: "cred-chatgpt",
        name: "ChatGPT 订阅",
        label: "shenzhihui940@gmail.com",
        windows: [
          {
            period: "week" as const,
            usedPercent: 0,
            resetsAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
          },
        ],
      },
    ],
    creditsUsd: null,
    media: undefined,
  }),
}));

vi.mock("../../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));

vi.mock("../../../lib/spaces/organizations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/spaces/organizations")>();
  return {
    ...actual,
    useOrganizations: () => ({ organizations: [], activeOrganizationId: null }),
    switchOrganization: vi.fn(),
  };
});

vi.mock("../../../lib/auth/sign-out", () => ({
  useSignOut: () => ({ signingOut: false, logOut: vi.fn() }),
}));

vi.mock("../shell-overlays", () => ({
  preloadSettingsOverlay: vi.fn(),
}));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    i18n,
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));

const MockPopoverContext = createContext<{
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>({});

vi.mock("@designpod/ui-web", async (importOriginal) => {
  const actual = await importOriginal<UiWebModule>();
  return {
    ...actual,
    Popover: ({
      open,
      onOpenChange,
      children,
    }: {
      open?: boolean;
      onOpenChange?: (open: boolean) => void;
      children?: ReactNode;
    }) => (
      <MockPopoverContext.Provider value={{ open, onOpenChange }}>
        <div data-popover-open={open ? "true" : "false"}>{children}</div>
      </MockPopoverContext.Provider>
    ),
    PopoverTrigger: ({ children, onClick, ...props }: ComponentProps<"button">) => {
      const ctx = useContext(MockPopoverContext);
      return (
        <button
          type="button"
          {...props}
          onClick={(event) => {
            onClick?.(event);
            ctx.onOpenChange?.(!ctx.open);
          }}
        >
          {children}
        </button>
      );
    },
    PopoverContent: ({
      children,
      className,
      onPointerEnter,
      onPointerLeave,
    }: ComponentProps<"div">) => (
      <div className={className} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
        {children}
      </div>
    ),
    Tooltip: ({ children }: { children?: ReactNode }) => <>{children}</>,
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>,
    TooltipContent: ({ children }: { children?: ReactNode }) => (
      <div data-tooltip-content="true">{children}</div>
    ),
  };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const sampleBot: Bot = {
  id: "bot-1",
  name: "Loom",
  color: "#111111",
  avatarSet: null,
  unread: false,
  modelProvider: "openai-codex",
  modelId: "gpt-6.1-terra",
  thinkingLevel: "medium",
} as unknown as Bot;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.loadAndActivate({ locale: "zh-CN", messages: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);

  rpcMocks.me.mockResolvedValue({
    userId: "user-1",
    spaceId: "space-1",
    defaultProvider: "openai-codex",
    defaultModel: "gpt-6.1-terra",
    needsModel: false,
  });
  rpcMocks.credentials.mockResolvedValue([
    {
      id: "cred-chatgpt",
      provider: "openai-codex",
      label: "ChatGPT 订阅",
      hasKey: false,
      isDefault: true,
      authKind: "oauth",
    },
    {
      id: "cli:grok-cli",
      provider: "grok-cli",
      label: "Grok CLI",
      hasKey: false,
      isDefault: false,
      enabledModelIds: ["grok-4.7", "grok-4.6"],
    },
    {
      id: "cred-deepseek",
      provider: "deepseek",
      label: "DeepSeek",
      hasKey: true,
      isDefault: false,
      authKind: "api_key",
    },
  ]);
  rpcMocks.modelsList.mockResolvedValue([
    {
      provider: "openai-codex",
      providerName: "ChatGPT 订阅",
      id: "gpt-6.1-terra",
      label: "GPT-6.1 Terra",
      billing: "订阅",
      credentialIds: ["cred-chatgpt"],
    },
    {
      provider: "openai-codex",
      providerName: "ChatGPT 订阅",
      id: "gpt-6.1-sol",
      label: "GPT-6.1 Sol",
      billing: "订阅",
      credentialIds: ["cred-chatgpt"],
    },
    {
      provider: "grok-cli",
      providerName: "Grok CLI",
      id: "grok-4.7",
      label: "Grok 4.7",
      billing: "本机 CLI",
      credentialIds: ["cli:grok-cli"],
    },
    {
      provider: "grok-cli",
      providerName: "Grok CLI",
      id: "grok-4.6",
      label: "Grok 4.6",
      billing: "本机 CLI",
      credentialIds: ["cli:grok-cli"],
    },
    {
      provider: "deepseek",
      providerName: "DeepSeek",
      id: "deepseek-chat",
      label: "DeepSeek V3",
      billing: "API",
      credentialIds: ["cred-deepseek"],
    },
  ]);
  rpcMocks.usageLimits.mockResolvedValue([]);
  rpcMocks.usageBreakdown.mockResolvedValue({
    models: [
      {
        provider: "openai-codex",
        model: "gpt-6.1-terra",
        inputTokens: 200_000,
        cachedTokens: 50_000,
        outputTokens: 45_600,
        costUsd: 0.19,
        modelCalls: 12,
      },
      {
        provider: "openai-codex",
        model: "gpt-6.1-sol",
        inputTokens: 80_000,
        cachedTokens: 0,
        outputTokens: 12_000,
        costUsd: 0.06,
        modelCalls: 22,
      },
      {
        provider: "grok-cli",
        model: "grok-4.7",
        inputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        modelCalls: 4,
      },
      {
        provider: "kimi-cli",
        model: "kimi-code/k3",
        inputTokens: 40_000,
        cachedTokens: 0,
        outputTokens: 10_000,
        costUsd: 0.04,
        modelCalls: 6,
      },
      {
        provider: "claude-code",
        model: "claude-sonnet-4-6",
        inputTokens: 30_000,
        cachedTokens: 0,
        outputTokens: 5_000,
        costUsd: 0.03,
        modelCalls: 3,
      },
    ],
  });
  rpcMocks.botsUpdate.mockResolvedValue({
    ...sampleBot,
    modelProvider: "grok-cli",
    modelId: "grok-4.7",
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (window as Window & { odbDesktop?: unknown }).odbDesktop;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WorkspacePageRail model & usage quick switcher", () => {
  it("shows multi-provider models on hover and switches active bot model directly", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onBotSaved = vi.fn();
    const openSettings = vi.fn();

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkspacePageRail
            overlay={null}
            setOverlay={vi.fn()}
            panel={null}
            setPanel={vi.fn()}
            activityMode={false}
            toggleActivityMode={vi.fn()}
            bots={[sampleBot]}
            activeBot={sampleBot}
            onBotSaved={onBotSaved}
            user={{ name: "Demo", email: "shenzhihui940@gmail.com" }}
            navLinks={[]}
            navigate={vi.fn()}
            openSettings={openSettings}
            openIntegrations={vi.fn()}
            openSkills={vi.fn()}
            openAgentImport={vi.fn()}
            openSpaceChat={vi.fn()}
          />
        </QueryClientProvider>,
      );
      await flush();
    });

    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="rail-models-usage"]');
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      await flush();
    });

    await vi.waitFor(() => {
      // Top bulky current-model banner & middle standalone quota block are removed
      expect(host.querySelector('[data-testid="rail-current-model-name"]')).toBeNull();
      expect(host.querySelector('[data-testid="rail-models-donut"]')).toBeNull();

      // Active provider tab is selected & rendered with micro-ring + hover quota details
      const codexTab = host.querySelector('[data-testid="rail-provider-tab-openai-codex"]');
      expect(codexTab?.getAttribute("aria-selected")).toBe("true");
      expect(host.querySelector('[data-testid="rail-provider-ring-openai-codex"]')).not.toBeNull();
      const tooltipTexts = [...host.querySelectorAll('[data-tooltip-content="true"]')].map(
        (el) => el.textContent ?? "",
      );
      expect(
        tooltipTexts.some((txt) => txt.includes("Weekly limit") && txt.includes("100% left")),
      ).toBe(true);

      // Default channel view shows all connected channels (subscription + CLIs + API)
      expect(host.querySelector('[data-testid="rail-usage-bar"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="rail-usage-channel-openai-codex"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="rail-usage-channel-grok-cli"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="rail-usage-channel-deepseek"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="rail-usage-channel-kimi-cli"]')).not.toBeNull();
    });

    // Switch bottom breakdown to per-model mode showing all used + unused models
    const modelsModeBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="rail-usage-mode-models"]',
    );
    expect(modelsModeBtn).not.toBeNull();
    await act(async () => {
      modelsModeBtn?.click();
      await flush();
    });
    expect(
      host.querySelector('[data-testid="rail-chart-model-openai-codex:gpt-6.1-terra"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('[data-testid="rail-chart-model-kimi-cli:kimi-code/k3"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('[data-testid="rail-chart-model-deepseek::deepseek-chat"]'),
    ).not.toBeNull();

    const grokTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="rail-provider-tab-grok-cli"]',
    );
    expect(grokTab).not.toBeNull();
    await act(async () => {
      grokTab?.click();
      await flush();
    });

    const grok47Btn = host.querySelector<HTMLButtonElement>(
      '[data-testid="rail-quick-model-grok-cli::grok-4.7"]',
    );
    expect(grok47Btn).not.toBeNull();
    await act(async () => {
      grok47Btn?.click();
      await flush();
    });

    expect(rpcMocks.botsUpdate).toHaveBeenCalledWith({
      botId: "bot-1",
      modelProvider: "grok-cli",
      modelId: "grok-4.7",
      thinkingLevel: null,
    });
    expect(onBotSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        modelProvider: "grok-cli",
        modelId: "grok-4.7",
      }),
    );

    const detailsBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="rail-usage-open-details"]',
    );
    await act(async () => {
      detailsBtn?.click();
      await flush();
    });
    expect(openSettings).toHaveBeenCalledWith("usage");
  });

  it("checks for updates in place from the account popover without navigating to settings", async () => {
    let resolveCheck!: (value: {
      phase: "idle";
      currentVersion: string;
      availableVersion: null;
      percent: null;
      checkedAt: string;
      message: null;
    }) => void;
    const check = vi.fn(
      () =>
        new Promise<{
          phase: "idle";
          currentVersion: string;
          availableVersion: null;
          percent: null;
          checkedAt: string;
          message: null;
        }>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const download = vi.fn(async () => ({
      phase: "downloading" as const,
      currentVersion: "0.16.3",
      availableVersion: "0.16.4",
      percent: 12,
      checkedAt: "2026-12-15T03:40:00.000Z",
      message: null,
    }));
    const state = vi.fn(async () => ({
      phase: "idle" as const,
      currentVersion: "0.16.3",
      availableVersion: null,
      percent: null,
      checkedAt: null,
      message: null,
    }));
    (window as Window & { odbDesktop?: unknown }).odbDesktop = {
      platform: "darwin",
      update: {
        state,
        check,
        download,
        install: vi.fn(),
      },
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const openSettings = vi.fn();
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <DesktopUpdatesProvider>
            <WorkspacePageRail
              overlay={null}
              setOverlay={vi.fn()}
              panel={null}
              setPanel={vi.fn()}
              activityMode={false}
              toggleActivityMode={vi.fn()}
              bots={[sampleBot]}
              activeBot={sampleBot}
              onBotSaved={vi.fn()}
              user={{ name: "Demo", email: "shenzhihui940@gmail.com" }}
              navLinks={[]}
              navigate={vi.fn()}
              openSettings={openSettings}
              openIntegrations={vi.fn()}
              openSkills={vi.fn()}
              openAgentImport={vi.fn()}
              openSpaceChat={vi.fn()}
            />
          </DesktopUpdatesProvider>
        </QueryClientProvider>,
      );
      await flush();
    });

    const accountBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="rail-account-trigger"]',
    );
    expect(accountBtn).not.toBeNull();
    await act(async () => {
      accountBtn?.click();
      await flush();
    });

    const updateBtn = () =>
      host.querySelector<HTMLButtonElement>('[data-testid="rail-account-updates"]');
    expect(updateBtn()?.textContent).toContain("Check for updates");

    await act(async () => {
      updateBtn()?.click();
      await flush();
    });

    expect(check).toHaveBeenCalledTimes(1);
    expect(openSettings).not.toHaveBeenCalled();
    expect(updateBtn()?.disabled).toBe(true);
    expect(updateBtn()?.textContent).toContain("Checking for updates…");

    await act(async () => {
      resolveCheck({
        phase: "idle",
        currentVersion: "0.16.3",
        availableVersion: null,
        percent: null,
        checkedAt: new Date().toISOString(),
        message: null,
      });
      await flush();
    });

    expect(openSettings).not.toHaveBeenCalled();
    expect(updateBtn()?.disabled).toBe(true);
    expect(updateBtn()?.textContent).toContain("No updates available");
  });

  it("opens the community guide popover from the left rail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ stargazers_count: 42 }), { status: 200 }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <DesktopUpdatesProvider>
            <WorkspacePageRail
              overlay={null}
              setOverlay={vi.fn()}
              panel={null}
              setPanel={vi.fn()}
              activityMode={false}
              toggleActivityMode={vi.fn()}
              bots={[sampleBot]}
              activeBot={sampleBot}
              onBotSaved={vi.fn()}
              user={{ name: "Demo", email: "demo@example.com" }}
              navLinks={[]}
              navigate={vi.fn()}
              openSettings={vi.fn()}
              openIntegrations={vi.fn()}
              openSkills={vi.fn()}
              openAgentImport={vi.fn()}
              openSpaceChat={vi.fn()}
            />
          </DesktopUpdatesProvider>
        </QueryClientProvider>,
      );
      await flush();
    });

    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="rail-community"]');
    expect(trigger).not.toBeNull();

    await act(async () => {
      trigger?.click();
      await flush();
    });

    expect(document.querySelector('[data-testid="community-guide-popover"]')).not.toBeNull();
    expect(
      document.querySelector<HTMLAnchorElement>('[data-testid="community-changelog-link"]')?.href,
    ).toBe("https://github.com/zhu482/designpod/releases");
    expect(
      document.querySelector<HTMLAnchorElement>('[data-testid="community-feedback-link"]')?.href,
    ).toBe("https://github.com/zhu482/designpod/issues");
  });
});
