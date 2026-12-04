// @vitest-environment jsdom

import { flush } from "@opendesignbot/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as UiWeb from "@opendesignbot/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  applyPersonality: vi.fn(),
  getStorage: vi.fn(),
  stopRun: vi.fn(),
}));

vi.mock("../../lib/loom/loom-api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/loom/loom-api-client")>()),
  loomWorkspaceSettingsApi: apiMocks,
}));

vi.mock("@opendesignbot/ui-web", async (importOriginal) => ({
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
  LoomPersonalityPanel,
  LoomStorageSettingsPanel,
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
  apiMocks.saveSettings.mockImplementation(async (patch) => ({
    ...defaultSettings,
    personality: { ...defaultSettings.personality, ...patch.personality },
    botDefaults: { ...defaultSettings.botDefaults, ...patch.botDefaults },
    browserProfiles: { ...defaultSettings.browserProfiles, ...patch.browserProfiles },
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
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderPanel(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
      expect(view.container.textContent).toContain("已同步到 3 位助手");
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
});
