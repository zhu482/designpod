// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as UiWeb from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageHoverMetadata } from "../../components/messages/MessageHoverMetadata";
import {
  agentDockPreference,
  appBehaviorPreference,
  chatSortPreference,
  compactMessageActionsPreference,
  computerUsePreferences,
  externalLinkBehaviorPreference,
  notificationModePreference,
  notificationSoundPreference,
  updatePreferences,
} from "../../lib/preferences/loom-personal-preferences";
import { sidebarGroupsForSpaces } from "../shell/sidebar/space-sidebar";

const api = vi.hoisted(() => ({
  me: vi.fn(async () => ({
    id: "user-1",
    chatPreferences: {
      streamReplies: true,
      composerModelPicker: true,
      notificationSounds: true,
    },
  })),
  bots: {
    list: vi.fn(async () => [
      { id: "bot-1", name: "Chief", color: "ink", status: "idle" },
      { id: "bot-2", name: "Nova", color: "plum", status: "working" },
    ]),
  },
  preferences: { update: vi.fn(async ({ chatPreferences }: { chatPreferences: Record<string, unknown> }) => ({ chatPreferences })) },
  trustedLinkSites: { list: vi.fn(async () => []), add: vi.fn(), remove: vi.fn() },
  apiKeys: { list: vi.fn(async () => []) },
  mcpClients: { list: vi.fn(async () => []) },
  usage: { breakdown: vi.fn(async () => ({})) },
}));

vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, idx) => `${text}${idx > 0 ? values[idx - 1] : ""}${part}`, ""),
    i18n: { locale: "zh-CN" },
  }),
}));

vi.mock("@rakazo/ui-web", async (importOriginal) => ({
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
  LoomAgentDockPanel,
  LoomAppBehaviorPanel,
  LoomComputerUsePanel,
  LoomGeneralPanel,
  LoomNotificationsPanel,
  LoomUpdatesPanel,
} from "./LoomPersonalSettingsPanels";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderNode(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("LoomPersonalSettingsPanels & preferences wiring", () => {
  it("persists General panel controls (chat sort, compact actions, external links)", async () => {
    const view = await renderNode(<LoomGeneralPanel />);
    try {
      const sortSelect = view.container.querySelector<HTMLSelectElement>(
        '[data-testid="general-chat-sort-select"]',
      )!;
      await act(async () => {
        sortSelect.value = "recent";
        sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(chatSortPreference.get()).toBe("recent");

      const compactToggle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="compact-message-actions-toggle"]',
      )!;
      await act(async () => compactToggle.click());
      expect(compactMessageActionsPreference.get()).toBe(false);

      const linkSelect = view.container.querySelector<HTMLSelectElement>(
        '[data-testid="external-link-behavior-select"]',
      )!;
      await act(async () => {
        linkSelect.value = "browser_direct";
        linkSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(externalLinkBehaviorPreference.get()).toBe("browser_direct");
    } finally {
      await view.unmount();
    }
  });

  it("persists notification mode, sound, and desktop app behavior bridge", async () => {
    const setBehavior = vi.fn(async (patch) => ({
      launchAtLogin: Boolean(patch.launchAtLogin),
      closeToTray: true,
      globalShortcut: patch.globalShortcut ?? "",
    }));
    vi.stubGlobal("rakazoDesktop", {
      appBehavior: {
        get: vi.fn(async () => ({ launchAtLogin: false, closeToTray: true, globalShortcut: "" })),
        set: setBehavior,
      },
    });

    const notifView = await renderNode(<LoomNotificationsPanel />);
    try {
      const modeSelect = notifView.container.querySelector<HTMLSelectElement>(
        '[data-testid="notification-mode-select"]',
      )!;
      await act(async () => {
        modeSelect.value = "dnd";
        modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(notificationModePreference.get()).toBe("dnd");

      const soundToggle = notifView.container.querySelector<HTMLButtonElement>(
        '[data-testid="notification-sound-toggle"]',
      )!;
      await act(async () => soundToggle.click());
      expect(notificationSoundPreference.get()).toBe(false);
    } finally {
      await notifView.unmount();
    }

    const appView = await renderNode(<LoomAppBehaviorPanel />);
    try {
      const launchToggle = appView.container.querySelector<HTMLButtonElement>(
        '[data-testid="app-behavior-launch-toggle"]',
      )!;
      await act(async () => launchToggle.click());
      expect(setBehavior).toHaveBeenCalledWith({ launchAtLogin: true });
      expect(appBehaviorPreference.get().launchAtLogin).toBe(true);
    } finally {
      await appView.unmount();
    }
  });

  it("sorts sidebar chats by unread_first and recent", () => {
    const space = {
      id: "sp-1",
      name: "Personal",
      botSections: [],
      groups: [],
      bots: [
        {
          id: "b-old-read",
          name: "Alpha",
          pinned: false,
          sectionId: null,
          unread: false,
          updatedAt: "2026-12-01T08:00:00Z",
        },
        {
          id: "b-new-read",
          name: "Beta",
          pinned: false,
          sectionId: null,
          unread: false,
          updatedAt: "2026-12-01T12:00:00Z",
        },
        {
          id: "b-unread",
          name: "Gamma",
          pinned: false,
          sectionId: null,
          unread: true,
          updatedAt: "2026-12-01T10:00:00Z",
        },
      ],
    };

    const [unreadFirst] = sidebarGroupsForSpaces([space], "", undefined, Date.now(), "unread_first");
    expect(unreadFirst?.bots.map((b) => b.id)).toEqual(["b-unread", "b-old-read", "b-new-read"]);

    const [recent] = sidebarGroupsForSpaces([space], "", undefined, Date.now(), "recent");
    expect(recent?.bots.map((b) => b.id)).toEqual(["b-new-read", "b-unread", "b-old-read"]);
  });

  it("renders non-compact message actions inline below the bubble with timestamp", () => {
    const html = renderToStaticMarkup(
      <MessageHoverMetadata side="end" compact={false} timestamp="14:30">
        <span>actions</span>
      </MessageHoverMetadata>,
    );
    expect(html).toContain('data-compact="false"');
    expect(html).toContain("14:30");
    expect(html).not.toContain("opacity-0");
  });

  it("manages multi-bot dock pins and autoHideRail in LoomAgentDockPanel", async () => {
    const view = await renderNode(<LoomAgentDockPanel />);
    try {
      await act(async () => {
        await Promise.resolve();
      });

      const autoHideRailToggle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-autohide-rail-toggle"]',
      )!;
      expect(autoHideRailToggle).toBeTruthy();
      await act(async () => autoHideRailToggle.click());
      expect(agentDockPreference.get().autoHideRail).toBe(true);

      const bot2Toggle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-bot-toggle-bot-2"]',
      )!;
      expect(bot2Toggle).toBeTruthy();
      expect(bot2Toggle.getAttribute("aria-checked")).toBe("true");
      await act(async () => bot2Toggle.click());
      expect(agentDockPreference.get().pinnedBotIds).toEqual(["bot-1"]);
    } finally {
      await view.unmount();
    }
  });

  it("persists Computer Use safety controls and Updates channel/auto toggles", async () => {
    const cuView = await renderNode(<LoomComputerUsePanel />);
    try {
      const confirmToggle = cuView.container.querySelector<HTMLButtonElement>(
        '[data-testid="computer-use-confirm-toggle"]',
      )!;
      const bgToggle = cuView.container.querySelector<HTMLButtonElement>(
        '[data-testid="computer-use-bg-toggle"]',
      )!;
      expect(confirmToggle.getAttribute("aria-checked")).toBe("true");
      expect(bgToggle.getAttribute("aria-checked")).toBe("false");

      await act(async () => confirmToggle.click());
      await act(async () => bgToggle.click());
      expect(computerUsePreferences.get()).toEqual({
        requireConfirmation: false,
        allowBackgroundControl: true,
      });
    } finally {
      await cuView.unmount();
    }

    const updView = await renderNode(<LoomUpdatesPanel />);
    try {
      const channelSelect = updView.container.querySelector<HTMLSelectElement>(
        '[data-testid="updates-channel-select"]',
      )!;
      const autoDownloadToggle = updView.container.querySelector<HTMLButtonElement>(
        '[data-testid="updates-autodownload-toggle"]',
      )!;
      const autoInstallToggle = updView.container.querySelector<HTMLButtonElement>(
        '[data-testid="updates-autoinstall-toggle"]',
      )!;

      await act(async () => {
        channelSelect.value = "beta";
        channelSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => autoDownloadToggle.click());
      await act(async () => autoInstallToggle.click());

      expect(updatePreferences.get()).toEqual({
        channel: "beta",
        autoDownload: false,
        autoInstall: true,
      });
    } finally {
      await updView.unmount();
    }
  });
});
