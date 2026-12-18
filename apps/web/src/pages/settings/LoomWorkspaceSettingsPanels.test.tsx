// @vitest-environment jsdom

import { flush } from "@designpod/core/test-async";
import type * as UiWeb from "@designpod/ui-web";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

i18n.load("en", {});
i18n.activate("en");

const apiMocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  applyPersonality: vi.fn(),
  getStorage: vi.fn(),
  stopRun: vi.fn(),
}));

const mediaApiMocks = vi.hoisted(() => ({
  getModels: vi.fn(),
  getConfig: vi.fn(),
}));

const userChromeApiMocks = vi.hoisted(() => ({
  status: vi.fn(),
  connect: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/loom/loom-api-client")>()),
  loomWorkspaceSettingsApi: apiMocks,
  loomMediaApi: mediaApiMocks,
  loomUserChromeApi: userChromeApiMocks,
}));

vi.mock("@designpod/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof UiWeb>()),
  BotAvatar: ({ identity }: { identity?: string }) => (
    <span data-testid={`bot-avatar-${identity ?? "unknown"}`} />
  ),
  OptionSelect: ({
    value,
    onValueChange,
    options,
    ...props
  }: {
    value: string;
    onValueChange: (val: string) => void;
    options: Array<{ value: string; label: string }>;
  } & ComponentProps<"select">) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)} {...props}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  } & ComponentProps<"button">) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange?.(!checked)}
      {...props}
    />
  ),
}));

import {
  LoomBotDefaultsPanel,
  LoomBrowserProfilesPanel,
  LoomPersonalityPanel,
  LoomStorageSettingsPanel,
  LoomWorkspaceMediaOverridesCard,
} from "./LoomWorkspaceSettingsPanels";

const defaultSettings = {
  personality: {
    tone: "balanced" as const,
    verbosity: "balanced" as const,
    language: "auto" as const,
    customInstructions: "",
  },
  botDefaults: {
    replyMode: "chat" as const,
    computerMode: "team" as const,
    notifyOnFinish: true,
    dailyCheckIns: true,
    defaultInstructions: "",
  },
  browserProfiles: {
    isolationMode: "per_bot" as const,
    persistCookies: true,
    blockPopups: true,
  },
  updatedAt: "2026-12-01T12:00:00Z",
};

beforeEach(() => {
  apiMocks.getSettings.mockResolvedValue(defaultSettings);
  mediaApiMocks.getModels.mockResolvedValue({
    aspects: ["1:1"],
    resolutions: ["1K"],
    providers: [],
    image: [],
    video: [],
    music: [],
  });
  mediaApiMocks.getConfig.mockResolvedValue({
    providers: {},
    cliStatus: { codex: { available: false }, grok: { available: false } },
  });
  apiMocks.saveSettings.mockImplementation(async (patch) => ({
    ...defaultSettings,
    personality: { ...defaultSettings.personality, ...patch.personality },
    botDefaults: { ...defaultSettings.botDefaults, ...patch.botDefaults },
    browserProfiles: { ...defaultSettings.browserProfiles, ...patch.browserProfiles },
    ...(patch.mediaOverrides ? { mediaOverrides: patch.mediaOverrides } : {}),
    updatedAt: "2026-12-01T12:05:00Z",
  }));
  apiMocks.applyPersonality.mockResolvedValue({ updatedCount: 3 });
  apiMocks.getStorage.mockResolvedValue({
    computedAt: "2026-12-01T12:00:00Z",
    diskFreeBytes: 1024 * 1024 * 1024 * 50,
    totalBytes: 1024 * 1024 * 42,
    categories: [
      { key: "workspaces", label: "助手工作区与资产", bytes: 1024 * 1024 * 30, percent: 71.4 },
      { key: "files", label: "对话文件与产物", bytes: 1024 * 1024 * 8, percent: 19.0 },
      { key: "logs", label: "对话记录", bytes: 1024 * 1024 * 3, percent: 7.1 },
      { key: "appData", label: "应用配置与工作流", bytes: 1024 * 1024, percent: 2.4 },
    ],
    activeRuns: [
      {
        runId: "run-active-1",
        botId: "bot-1",
        botName: "Chief",
        trigger: "chat",
        status: "running",
        startedAt: "2026-12-01T11:59:00Z",
      },
    ],
    bots: [
      {
        botId: "bot-1",
        name: "Chief",
        color: "orange",
        avatarSet: "organic",
        fileCount: 12,
        threadCount: 3,
        bytes: 1024 * 1024 * 32,
        percent: 80,
      },
    ],
    largestThreads: [
      {
        threadId: "th-1",
        botId: "bot-1",
        botName: "Chief",
        title: "设计陶瓷双层杯单页",
        fileCount: 12,
        messageCount: 28,
        bytes: 1024 * 1024 * 10,
      },
    ],
  });
  apiMocks.stopRun.mockResolvedValue({ stopped: true });
  userChromeApiMocks.status.mockResolvedValue({
    ok: true,
    connected: false,
    readyToConnect: true,
    detectedBrowser: "Google Chrome",
    approvalPending: false,
    cdpTarget: "auto-connect",
    tabs: [],
    message: "Google Chrome detected",
  });
  userChromeApiMocks.connect.mockResolvedValue({
    ok: true,
    connected: true,
    readyToConnect: false,
    browserName: "Google Chrome",
    approvalPending: false,
    cdpTarget: "ws://127.0.0.1:9222/devtools/browser/test",
    transport: "cdp",
    tabs: [{ index: 0, title: "Figma", url: "https://www.figma.com", active: true }],
    message: "Connected",
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderPanel(node: ReactNode) {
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
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  });
  await act(flush);
  await act(flush);
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("LoomWorkspaceSettingsPanels", () => {
  it("renders LoomStorageSettingsPanel categories, bots, threads, recalculate, and stop-run", async () => {
    const view = await renderPanel(<LoomStorageSettingsPanel />);
    try {
      expect(view.container.querySelector('[data-testid="storage-total-bytes"]')?.textContent).toBe(
        "42.0 MB",
      );
      expect(view.container.textContent).toContain("Chief");
      expect(view.container.textContent).toContain("设计陶瓷双层杯单页");

      const stopBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="storage-stop-run-run-active-1"]',
      )!;
      expect(stopBtn).toBeTruthy();
      await act(async () => stopBtn.click());
      expect(apiMocks.stopRun).toHaveBeenCalledWith({ runId: "run-active-1" });

      const recalcBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="storage-recalculate-btn"]',
      )!;
      await act(async () => recalcBtn.click());
      expect(apiMocks.getStorage).toHaveBeenCalledTimes(3);
    } finally {
      await view.unmount();
    }
  });

  it("saves personality settings and syncs to existing bots", async () => {
    const view = await renderPanel(<LoomPersonalityPanel />);
    try {
      const langSelect = view.container.querySelector<HTMLSelectElement>(
        '[data-testid="personality-language-select"]',
      )!;
      await act(async () => {
        langSelect.value = "zh-CN";
        langSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(apiMocks.saveSettings).toHaveBeenCalledWith({
        personality: { language: "zh-CN" },
      });

      const applyBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="personality-apply-all-btn"]',
      )!;
      await act(async () => applyBtn.click());
      expect(apiMocks.applyPersonality).toHaveBeenCalledTimes(1);
      expect(view.container.textContent).toContain("Synced to 3 bots");
    } finally {
      await view.unmount();
    }
  });

  it("saves unified style, global instructions, and finish notification via LoomBotDefaultsPanel", async () => {
    const view = await renderPanel(<LoomBotDefaultsPanel />);
    try {
      const textarea = view.container.querySelector<HTMLTextAreaElement>(
        '[data-testid="personality-custom-instructions"]',
      )!;
      const setNativeValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setNativeValue?.call(textarea, "优先给结论");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const saveBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="personality-save-btn"]',
      )!;
      await act(async () => saveBtn.click());
      expect(apiMocks.saveSettings).toHaveBeenCalledWith({
        personality: { customInstructions: "优先给结论" },
      });

      const notifyToggle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="bot-defaults-notify-toggle"]',
      )!;
      await act(async () => notifyToggle.click());
      expect(apiMocks.saveSettings).toHaveBeenCalledWith({
        botDefaults: { notifyOnFinish: false },
      });
    } finally {
      await view.unmount();
    }
  });

  it("toggles per-workspace media overrides using only ready global models", async () => {
    mediaApiMocks.getModels.mockResolvedValue({
      aspects: ["1:1"],
      resolutions: ["1K"],
      providers: [
        {
          id: "openai",
          label: "OpenAI",
          hint: "GPT Image",
          transport: "api",
          integrated: true,
          capabilities: ["image"],
          credentialsRequired: true,
        },
        {
          id: "fal",
          label: "fal.ai",
          hint: "Flux",
          transport: "api",
          integrated: true,
          capabilities: ["image"],
          credentialsRequired: true,
        },
        {
          id: "kling",
          label: "Kling",
          hint: "未配置",
          transport: "api",
          integrated: true,
          capabilities: ["image", "video"],
          credentialsRequired: true,
        },
      ],
      image: [
        {
          id: "gpt-image-2",
          label: "GPT Image 2",
          hint: "OpenAI",
          provider: "openai",
          transport: "api",
          caps: ["t2i"],
        },
        {
          id: "fal/flux-2-pro",
          label: "Flux 2 Pro",
          hint: "fal",
          provider: "fal",
          transport: "api",
          caps: ["t2i"],
        },
        {
          id: "kling/kling-v2",
          label: "Kling V2",
          hint: "kling",
          provider: "kling",
          transport: "api",
          caps: ["t2i"],
        },
      ],
      video: [],
      music: [],
    });
    mediaApiMocks.getConfig.mockResolvedValue({
      providers: {
        openai: { configured: true, source: "vault" },
        fal: { configured: true, source: "vault" },
        kling: { configured: false, source: "none" },
      },
      cliStatus: { codex: { available: false }, grok: { available: false } },
    });

    const view = await renderPanel(<LoomWorkspaceMediaOverridesCard spaceId="space-alpha" />);
    try {
      const toggle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="workspace-media-override-toggle"]',
      )!;
      await act(async () => toggle.click());
      await flush();

      expect(apiMocks.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          mediaOverrides: expect.objectContaining({ enabled: true }),
        }),
        "space-alpha",
      );

      const imageTrigger = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="workspace-media-default-trigger-image"]',
      )!;
      expect(imageTrigger).not.toBeNull();
      await act(async () => imageTrigger.click());
      await flush();

      const optionTexts = [...document.querySelectorAll('[role="option"]')].map(
        (el) => el.textContent ?? "",
      );
      expect(optionTexts.some((t) => t.includes("GPT Image 2"))).toBe(true);
      expect(optionTexts.some((t) => t.includes("Flux 2 Pro"))).toBe(true);
      expect(optionTexts.some((t) => t.includes("Kling"))).toBe(false);
    } finally {
      await view.unmount();
    }
  });

  it("auto-prompts Chrome connection without exposing any port configuration input", async () => {
    const view = await renderPanel(<LoomBrowserProfilesPanel />);
    try {
      const browserSelect = view.container.querySelector<HTMLSelectElement>(
        '[data-testid="browser-profiles-default-browser-select"]',
      )!;
      expect(browserSelect.value).toBe("builtin");
      expect(view.container.querySelector('[data-testid="browser-profiles-cdp-input"]')).toBeNull();

      await act(async () => {
        browserSelect.value = "user_chrome";
        browserSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(flush);

      expect(apiMocks.saveSettings).toHaveBeenCalledWith({
        browserProfiles: { defaultBrowser: "user_chrome" },
      });
      expect(view.container.querySelector('[data-testid="browser-profiles-cdp-input"]')).toBeNull();
      expect(userChromeApiMocks.connect).toHaveBeenCalledTimes(1);
      expect(
        view.container.querySelector('[data-testid="user-chrome-connection-badge"]')?.textContent,
      ).toContain("Connected");
    } finally {
      await view.unmount();
    }
  });
});
