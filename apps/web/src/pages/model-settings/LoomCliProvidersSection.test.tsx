// @vitest-environment jsdom
import type { LoomCliCatalogSnapshot, LoomCliJobRecord } from "@loom/contracts/ipc";
import { flush } from "@opendesignbot/core/test-async";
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
      expect(claudeRow?.textContent).toContain("已登录 · v1.0.10");
      expect(claudeRow?.textContent).toContain("可更新 v1.0.20");
      expect(codexRow?.textContent).toContain("已安装 v0.98.0 · 未登录");
      expect(codexRow?.textContent).toContain("对话 & 生图");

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
      expect(view.container.textContent).toContain("更多本机 CLI 工具");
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
      expect(claudeRow?.textContent).toContain("已登录 · 已停用");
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
});
