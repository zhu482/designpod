// @vitest-environment jsdom
import type { LoomCliCatalogSnapshot, LoomCliJobRecord } from "@designpod/canvas-contracts/ipc";
import { flush } from "@designpod/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoomCliProviderDetailPage } from "./LoomCliProviderDetailPage";
import { LoomCliProvidersSection } from "./LoomCliProvidersSection";

const cliApiMocks = vi.hoisted(() => ({
  list: vi.fn(),
  startAction: vi.fn(),
  getJob: vi.fn(),
  cancelJob: vi.fn(),
  saveConfig: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomCliProvidersApi: cliApiMocks,
}));

const sampleSnapshot: LoomCliCatalogSnapshot = {
  managementEnabled: true,
  activeJobs: [],
  providers: [
    {
      id: "claude-code",
      name: "Claude Code CLI",
      binary: "claude",
      category: "chat",
      description: "Anthropic Claude Code CLI",
      installed: true,
      enabled: true,
      runtimeSupported: true,
      adapterProviderId: "claude-code",
      models: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true }],
      version: "1.0.10",
      latestVersion: "1.0.20",
      updateAvailable: true,
      loggedIn: true,
      authSummary: "已登录 Claude 订阅账号",
      installCommand: "npm install -g @anthropic-ai/claude-code@latest",
      updateCommand: "npm install -g @anthropic-ai/claude-code@latest",
      uninstallCommand: "npm uninstall -g @anthropic-ai/claude-code",
      loginCommand: "claude auth login",
      docsUrl: "https://docs.anthropic.com/en/docs/claude-code",
      managedInstallSupported: true,
      supportsPromptCache: true,
      supportsCompactWindow: true,
      envVars: [{ key: "ANTHROPIC_AUTH_TOKEN", value: "", sensitive: true, stored: true }],
      advanced: { promptCacheTtl: "5m", compactWindowTokens: 120000 },
    },
    {
      id: "codex",
      name: "Codex CLI",
      binary: "codex",
      category: "both",
      description: "OpenAI Codex CLI",
      installed: true,
      enabled: true,
      runtimeSupported: false,
      models: [],
      version: "0.98.0",
      loggedIn: false,
      authSummary: "尚未登录 Codex",
      installCommand: "npm install -g @openai/codex@latest",
      updateCommand: "npm install -g @openai/codex@latest",
      uninstallCommand: "npm uninstall -g @openai/codex",
      loginCommand: "codex login",
      docsUrl: "https://github.com/openai/codex",
      managedInstallSupported: true,
      envVars: [],
      advanced: {},
    },
  ],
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

describe("LoomCliProvidersSection and LoomCliProviderDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cliApiMocks.list.mockResolvedValue(sampleSnapshot);
    cliApiMocks.saveConfig.mockResolvedValue(sampleSnapshot.providers[0]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders CLI provider statuses with update badge and opens detail page on click", async () => {
    const onOpenProvider = vi.fn();
    const view = mountView(<LoomCliProvidersSection onOpenProvider={onOpenProvider} />);
    await view.render();

    try {
      const claudeRow = view.container.querySelector(
        '[data-testid="loom-cli-provider-claude-code"]',
      );
      const codexRow = view.container.querySelector('[data-testid="loom-cli-provider-codex"]');

      expect(claudeRow?.textContent).toContain("Claude Code CLI");
      expect(claudeRow?.textContent).toContain("Signed in · v1.0.10");
      expect(claudeRow?.textContent).toContain("Update v1.0.20");
      expect(codexRow?.textContent).toContain("Installed v0.98.0 · Auth needed");
      expect(codexRow?.textContent).toContain("Chat & Image");

      const checkBtn = view.container.querySelector(
        '[data-testid="loom-cli-check-updates"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        checkBtn?.click();
      });
      await flush();
      expect(cliApiMocks.list).toHaveBeenCalledWith(true);

      await act(async () => {
        (claudeRow?.querySelector("button") as HTMLButtonElement | null)?.click();
      });
      expect(onOpenProvider).toHaveBeenCalledWith("claude-code");
    } finally {
      await view.unmount();
    }
  });

  it("triggers CLI login job with verification URL/device code and saves advanced/env settings", async () => {
    const startedJob: LoomCliJobRecord = {
      jobId: "clijob_1",
      providerId: "claude-code",
      action: "login",
      status: "succeeded",
      commandLabel: "claude auth login",
      logs: ["Visit https://auth.example.com/device code WXYZ-5678"],
      verificationUrl: "https://auth.example.com/device",
      deviceCode: "WXYZ-5678",
      startedAt: "2026-12-01T16:00:00.000Z",
      finishedAt: "2026-12-01T16:00:01.000Z",
    };
    cliApiMocks.startAction.mockResolvedValue(startedJob);

    const view = mountView(<LoomCliProviderDetailPage providerId="claude-code" onBack={vi.fn()} />);
    await view.render();

    try {
      const loginBtn = view.container.querySelector(
        '[data-testid="loom-cli-login-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        loginBtn?.click();
      });
      await flush();

      expect(cliApiMocks.startAction).toHaveBeenCalledWith("claude-code", "login");
      expect(
        view.container.querySelector('[data-testid="loom-cli-auth-url"]')?.getAttribute("href"),
      ).toBe("https://auth.example.com/device");
      expect(
        view.container.querySelector('[data-testid="loom-cli-device-code"]')?.textContent,
      ).toContain("WXYZ-5678");

      const saveAdvBtn = view.container.querySelector(
        '[data-testid="loom-cli-save-advanced"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        saveAdvBtn?.click();
      });
      await flush();
      expect(cliApiMocks.saveConfig).toHaveBeenCalledWith("claude-code", {
        advanced: { promptCacheTtl: "5m", compactWindowTokens: 120000 },
      });

      const saveEnvBtn = view.container.querySelector(
        '[data-testid="loom-cli-save-env"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        saveEnvBtn?.click();
      });
      await flush();
      expect(cliApiMocks.saveConfig).toHaveBeenCalledWith("claude-code", {
        envVars: [{ key: "ANTHROPIC_AUTH_TOKEN", value: null, sensitive: true }],
      });
    } finally {
      await view.unmount();
    }
  });

  it("filters CLI providers by searchQuery and supports hideHeader on detail page", async () => {
    const filteredView = mountView(
      <LoomCliProvidersSection searchQuery="codex" onOpenProvider={vi.fn()} />,
    );
    await filteredView.render();
    try {
      expect(
        filteredView.container.querySelector('[data-testid="loom-cli-provider-codex"]'),
      ).not.toBeNull();
      expect(
        filteredView.container.querySelector('[data-testid="loom-cli-provider-claude-code"]'),
      ).toBeNull();
    } finally {
      await filteredView.unmount();
    }

    const detailView = mountView(
      <LoomCliProviderDetailPage providerId="claude-code" hideHeader onBack={vi.fn()} />,
    );
    await detailView.render();
    try {
      expect(detailView.container.querySelector('button[aria-label="Back"]')).toBeNull();
    } finally {
      await detailView.unmount();
    }
  });

  it("renders only unready CLIs in other-only mode with externalSnapshot", async () => {
    cliApiMocks.list.mockClear();
    const onRefreshUpdates = vi.fn();
    const view = mountView(
      <LoomCliProvidersSection
        externalSnapshot={sampleSnapshot}
        filterMode="other-only"
        onRefreshUpdates={onRefreshUpdates}
        onOpenProvider={vi.fn()}
      />,
    );
    await view.render();
    try {
      expect(cliApiMocks.list).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain("More Local CLI Tools");
      expect(
        view.container.querySelector('[data-testid="loom-cli-provider-claude-code"]'),
      ).toBeNull();
      expect(
        view.container.querySelector('[data-testid="loom-cli-provider-codex"]'),
      ).not.toBeNull();

      const refreshBtn = view.container.querySelector(
        '[data-testid="loom-cli-check-updates"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        refreshBtn?.click();
      });
      expect(onRefreshUpdates).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it("hides disabled signed-in CLI in other-only mode and allows toggling in all mode", async () => {
    const disabledSnapshot: LoomCliCatalogSnapshot = {
      ...sampleSnapshot,
      providers: sampleSnapshot.providers.map((p) =>
        p.id === "claude-code" ? { ...p, enabled: false } : p,
      ),
    };
    const otherView = mountView(
      <LoomCliProvidersSection
        externalSnapshot={disabledSnapshot}
        filterMode="other-only"
        onToggleCliEnabled={vi.fn()}
        onOpenProvider={vi.fn()}
      />,
    );
    await otherView.render();
    try {
      expect(
        otherView.container.querySelector('[data-testid="loom-cli-provider-claude-code"]'),
      ).toBeNull();
    } finally {
      await otherView.unmount();
    }

    const onToggleCliEnabled = vi.fn();
    const allView = mountView(
      <LoomCliProvidersSection
        externalSnapshot={disabledSnapshot}
        filterMode="all"
        onToggleCliEnabled={onToggleCliEnabled}
        onOpenProvider={vi.fn()}
      />,
    );
    await allView.render();
    try {
      const claudeRow = allView.container.querySelector(
        '[data-testid="loom-cli-provider-claude-code"]',
      );
      expect(claudeRow).not.toBeNull();
      expect(claudeRow?.textContent).toContain("Signed in · Disabled");
      const toggle = allView.container.querySelector(
        '[data-testid="cli-toggle-claude-code"]',
      ) as HTMLElement | null;
      expect(toggle).not.toBeNull();
      await act(async () => {
        toggle?.click();
      });
      expect(onToggleCliEnabled).toHaveBeenCalledWith("claude-code", true);
    } finally {
      await allView.unmount();
    }
  });

  it("aligns right-column login/install buttons and supports authOptional OpenCode toggle without official login", async () => {
    const mixedSnapshot: LoomCliCatalogSnapshot = {
      ...sampleSnapshot,
      providers: [
        ...sampleSnapshot.providers,
        {
          id: "opencode",
          name: "OpenCode CLI",
          binary: "opencode",
          category: "chat",
          description: "OpenCode CLI",
          installed: true,
          enabled: true,
          runtimeSupported: true,
          authOptional: true,
          adapterProviderId: "opencode-cli",
          models: [{ id: "default", label: "OpenCode 默认模型", images: true }],
          version: "2.1.0",
          loggedIn: false,
          authSummary: "可直接使用免费模型或本机配置",
          installCommand: "npm install -g opencode-ai@latest",
          loginCommand: "opencode auth login",
          docsUrl: "https://opencode.ai/docs",
          managedInstallSupported: true,
          envVars: [],
          advanced: {},
        },
        {
          id: "trae-cli",
          name: "Trae CLI",
          binary: "traecli",
          category: "chat",
          description: "Trae CLI",
          installed: false,
          enabled: false,
          runtimeSupported: true,
          adapterProviderId: "trae-cli",
          models: [{ id: "default", label: "Trae CLI 默认模型" }],
          loggedIn: false,
          authSummary: "尚未安装 CLI",
          installCommand: "brew install trae",
          loginCommand: "traecli login",
          docsUrl: "https://trae.ai",
          managedInstallSupported: false,
          envVars: [],
          advanced: {},
        },
      ],
    };

    const onOpenProvider = vi.fn();
    const onToggleCliEnabled = vi.fn();
    const view = mountView(
      <LoomCliProvidersSection
        externalSnapshot={mixedSnapshot}
        onToggleCliEnabled={onToggleCliEnabled}
        onOpenProvider={onOpenProvider}
      />,
    );
    await view.render();

    try {
      const codexRow = view.container.querySelector('[data-testid="loom-cli-provider-codex"]');
      const codexLoginBtn = view.container.querySelector(
        '[data-testid="cli-login-codex"]',
      ) as HTMLButtonElement | null;
      expect(codexLoginBtn?.textContent).toBe("Sign in");
      // No duplicate "Sign in" badge inside the main title row button
      expect(codexRow?.querySelector("button")?.textContent).not.toContain("Sign in");

      await act(async () => {
        codexLoginBtn?.click();
      });
      expect(onOpenProvider).toHaveBeenCalledWith("codex");

      const opencodeRow = view.container.querySelector(
        '[data-testid="loom-cli-provider-opencode"]',
      );
      expect(opencodeRow?.textContent).toContain("Ready · v2.1.0");
      expect(view.container.querySelector('[data-testid="cli-login-opencode"]')).toBeNull();
      const opencodeToggle = view.container.querySelector(
        '[data-testid="cli-toggle-opencode"]',
      ) as HTMLElement | null;
      expect(opencodeToggle).not.toBeNull();

      const expandUninstalledBtn = view.container.querySelector(
        '[data-testid="cli-uninstalled-toggle"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        expandUninstalledBtn?.click();
      });
      const traeInstallBtn = view.container.querySelector(
        '[data-testid="cli-install-trae-cli"]',
      ) as HTMLButtonElement | null;
      expect(traeInstallBtn?.textContent).toBe("Configure");
    } finally {
      await view.unmount();
    }
  });

  it("hides login and uninstall buttons on detail page when unsupported", async () => {
    cliApiMocks.list.mockResolvedValueOnce({
      managementEnabled: true,
      activeJobs: [],
      providers: [
        {
          id: "deepseek-cli",
          name: "DeepSeek Harness",
          binary: "dsh",
          category: "chat",
          description: "DeepSeek Harness",
          installed: true,
          enabled: false,
          runtimeSupported: true,
          loginSupported: false,
          adapterProviderId: "deepseek-cli",
          models: [{ id: "default", label: "DeepSeek Harness 默认模型" }],
          version: "0.2.0-rc.2",
          loggedIn: false,
          authSummary: "请配置 DEEPSEEK_API_KEY",
          installCommand: "npm install -g @deepseek-ai/dsh@latest",
          updateCommand: "npm install -g @deepseek-ai/dsh@latest",
          loginCommand: "在下方环境变量配置 DEEPSEEK_API_KEY",
          docsUrl: "https://platform.deepseek.com",
          managedInstallSupported: true,
          envVars: [],
          advanced: {},
        },
      ],
    });

    const detailView = mountView(
      <LoomCliProviderDetailPage providerId="deepseek-cli" onBack={vi.fn()} />,
    );
    await detailView.render();

    try {
      expect(
        detailView.container.querySelector('[data-testid="loom-cli-login-button"]'),
      ).toBeNull();
      expect(
        detailView.container.querySelector('[data-testid="loom-cli-uninstall-button"]'),
      ).toBeNull();
      expect(
        detailView.container.querySelector('[data-testid="loom-cli-update-button"]'),
      ).not.toBeNull();
    } finally {
      await detailView.unmount();
    }
  });
});
