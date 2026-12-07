// @vitest-environment jsdom
import type { Bot } from "@opendesignbot/contracts";
import { flush } from "@opendesignbot/core/test-async";
import type * as UiWeb from "@opendesignbot/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentDockPreference } from "../../../lib/preferences/loom-personal-preferences";

const api = vi.hoisted(() => ({
  me: vi.fn(async () => ({ userId: "user-1", phoneCallsEnabled: false, chatPreferences: {} })),
  bots: {
    list: vi.fn(async () => []),
  },
  threads: {
    get: vi.fn(),
    subscribe: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    react: vi.fn(),
    answer: vi.fn(),
  },
  artifacts: {
    get: vi.fn(),
    create: vi.fn(),
  },
  agentSkills: {
    list: vi.fn(async () => []),
  },
  messaging: {
    status: vi.fn(async () => ({ enabled: false, providers: [] })),
  },
  memory: {
    providerConfig: vi.fn(async () => null),
  },
  voice: {
    status: vi.fn(async () => null),
  },
  models: {
    credentials: vi.fn(async () => []),
    list: vi.fn(async () => []),
  },
  usage: {
    limits: vi.fn(async () => []),
    breakdown: vi.fn(async () => ({ models: [] })),
  },
  routines: {
    list: vi.fn(async () => []),
    listForMentions: vi.fn(async () => ({})),
  },
  connections: {
    catalog: vi.fn(async () => []),
    list: vi.fn(async () => []),
  },
  onboarding: {
    start: vi.fn(async () => ({})),
    promptFocus: vi.fn(async () => ({})),
  },
}));

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return {
    useLingui: () => ({
      t,
      i18n: {
        locale: "zh-CN",
        _: (descriptor: { message?: string } | string) =>
          typeof descriptor === "string" ? descriptor : (descriptor.message ?? ""),
      },
    }),
    Trans: ({ children }: { children?: ReactNode }) => children,
  };
});

vi.mock("../../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null, showPlans: () => {} }),
}));

vi.mock("../../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));

vi.mock("@opendesignbot/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof UiWeb>()),
  BotAvatar: ({ identity }: { identity?: string }) => (
    <span data-testid={`bot-avatar-${identity ?? "unknown"}`} />
  ),
  Spinner: () => <span role="status" />,
}));

vi.mock("@opendesignbot/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  RemoteImagesContext: {
    Provider: ({ children }: { children?: ReactNode }) => children,
  },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

import { LoomAgentDockOverlay } from "./LoomAgentDock";

const bots = [
  { id: "bot-1", name: "Chief", color: "ink", status: "idle" } as Bot,
  { id: "bot-2", name: "Nova", color: "plum", status: "working" } as Bot,
];

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderDockOverlay(onOpenInMain = vi.fn()) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:dock-preview-1"),
    revokeObjectURL: vi.fn(),
  });
  api.artifacts.get.mockResolvedValue({
    id: "art-img-1",
    name: "poster.png",
    mimeType: "image/png",
    contentBase64: "iVBORw0KGgo=",
  });
  api.artifacts.create.mockResolvedValue({ id: "art-upload-1" });
  api.threads.get.mockResolvedValue({
    thread: { id: "th-1", botId: "bot-1", ownerUserId: "user-1", nextMessageSeq: 3 },
    cursor: 3,
    runs: [],
    messages: [
      {
        id: "m-1",
        threadId: "th-1",
        seq: 1,
        role: "user",
        createdAt: "2026-12-01T10:00:00Z",
        blocks: [{ kind: "text", text: "给我看海报效果" }],
      },
      {
        id: "m-2",
        threadId: "th-1",
        seq: 2,
        role: "bot",
        createdAt: "2026-12-01T10:00:05Z",
        blocks: [
          { kind: "text", text: "已经生成主视觉图：" },
          {
            kind: "image",
            artifactId: "art-img-1",
            name: "poster.png",
            mimeType: "image/png",
          },
        ],
      },
    ],
  });
  api.threads.subscribe.mockImplementation(async function* () {
    // idle stream for test
  });
  api.threads.send.mockResolvedValue({
    id: "m-3",
    threadId: "th-1",
    seq: 3,
    role: "user",
    createdAt: "2026-12-01T10:01:00Z",
    blocks: [{ kind: "text", text: "按这个方向继续" }],
  });

  agentDockPreference.set({
    enabled: true,
    side: "right",
    trigger: "click",
    autoHideOnBlur: true,
    autoHideRail: false,
    shortcut: "Alt+D",
    offsetYPercent: 50,
    pinnedBotIds: null,
  });

  const onOpenSettings = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoomAgentDockOverlay
          bots={bots}
          activeBotId="bot-1"
          onOpenInMain={onOpenInMain}
          onOpenSettings={onOpenSettings}
        />
      </QueryClientProvider>,
    );
  });
  await act(flush);

  return {
    container,
    onOpenInMain,
    onOpenSettings,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("LoomAgentDockOverlay", () => {
  it("renders multi-bot vertical rail, opens chat popover with artifact images, and sends messages", async () => {
    const view = await renderDockOverlay();
    try {
      const seat1 = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-seat-bot-1"]',
      );
      const seat2 = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-seat-bot-2"]',
      );
      expect(seat1).toBeTruthy();
      expect(seat2).toBeTruthy();
      expect(view.container.querySelector('[data-testid="agent-dock-rail"]')).toBeTruthy();

      await act(async () => {
        seat1?.click();
      });
      await act(flush);
      await act(flush);

      expect(view.container.querySelector('[data-testid="agent-dock-drawer"]')).toBeTruthy();
      expect(view.container.querySelector('[data-testid="bot-avatar-bot-1"]')).toBeTruthy();
      expect(view.container.textContent).toContain("已经生成主视觉图");

      // Artifact image fetched and rendered as real <img>, clicking opens lightbox
      const imageBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="dock-image-art-img-1"]',
      );
      expect(imageBtn).toBeTruthy();
      const imgEl = imageBtn?.querySelector("img");
      expect(imgEl?.getAttribute("src")).toBe("blob:dock-preview-1");

      await act(async () => {
        imageBtn?.click();
      });
      expect(document.querySelector('[data-testid="agent-dock-lightbox"]')).toBeTruthy();
      await act(async () => {
        document.querySelector<HTMLButtonElement>('button[aria-label="Close preview"]')?.click();
      });

      // Type and send a message via the shared canvas Composer
      expect(view.container.querySelector('[data-testid="composer-bar"]')).toBeTruthy();
      expect(view.container.querySelector('[data-testid="composer-plus-trigger"]')).toBeTruthy();
      const input = view.container.querySelector<HTMLDivElement & { value: string }>(
        '[data-testid="composer-bar"] [data-testid="composer-input"]',
      )!;
      await act(async () => {
        input.value = "按这个方向继续";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const sendBtn = view.container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
      await act(async () => {
        sendBtn.click();
      });
      await act(flush);
      await act(flush);

      expect(api.threads.send).toHaveBeenCalledWith(
        expect.objectContaining({
          botId: "bot-1",
          text: "按这个方向继续",
        }),
      );

      // Jump to main window
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="agent-dock-open-main"]')
          ?.click();
      });
      expect(view.onOpenInMain).toHaveBeenCalledWith("bot-1");
    } finally {
      await view.unmount();
    }
  });

  it("preserves per-bot drafts when switching seats and supports unpin/re-pin via + menu", async () => {
    const view = await renderDockOverlay();
    try {
      const seat1 = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-seat-bot-1"]',
      )!;
      const seat2 = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-seat-bot-2"]',
      )!;

      await act(async () => seat1.click());
      await act(flush);

      let input = view.container.querySelector<HTMLDivElement & { value: string }>(
        '[data-testid="composer-bar"] [data-testid="composer-input"]',
      )!;
      await act(async () => {
        input.value = "Chief 的草稿";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });

      // Switch directly to bot-2 on vertical rail
      await act(async () => seat2.click());
      await act(flush);
      input = view.container.querySelector<HTMLDivElement & { value: string }>(
        '[data-testid="composer-bar"] [data-testid="composer-input"]',
      )!;
      expect(input.value).toBe("");

      // Switch back to bot-1 -> draft preserved via shared composer-draft store
      await act(async () => seat1.click());
      await act(flush);
      input = view.container.querySelector<HTMLDivElement & { value: string }>(
        '[data-testid="composer-bar"] [data-testid="composer-input"]',
      )!;
      expect(input.value).toBe("Chief 的草稿");

      // Switch to bot-2, unpin from header menu, then re-pin from + menu
      await act(async () => seat2.click());
      await act(flush);
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="agent-dock-more-btn"]')
          ?.click();
      });
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="agent-dock-header-unpin"]')
          ?.click();
      });
      await act(flush);
      expect(agentDockPreference.get().pinnedBotIds).toEqual(["bot-1"]);
      expect(view.container.querySelector('[data-testid="agent-dock-seat-bot-2"]')).toBeNull();

      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="agent-dock-add-btn"]')
          ?.click();
      });
      const addItem = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-add-item-bot-2"]',
      );
      expect(addItem).toBeTruthy();
      await act(async () => {
        addItem?.click();
      });
      await act(flush);
      expect(agentDockPreference.get().pinnedBotIds).toEqual(["bot-1", "bot-2"]);
      expect(view.container.querySelector('[data-testid="agent-dock-seat-bot-2"]')).toBeTruthy();
    } finally {
      await view.unmount();
    }
  });

  it("supports dragging the vertical rail handle to reposition and double-clicking to center", async () => {
    const view = await renderDockOverlay();
    try {
      vi.stubGlobal("innerHeight", 1000);
      const rail = view.container.querySelector<HTMLElement>('[data-testid="agent-dock-rail"]')!;
      const handle = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-dock-drag-handle"]',
      )!;
      expect(rail.style.top).toBe("50%");
      expect(handle).toBeTruthy();

      await act(async () => {
        handle.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, clientY: 500, button: 0 }),
        );
      });
      await act(async () => {
        window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientY: 250 }));
      });
      expect(rail.style.top).toBe("25%");

      await act(async () => {
        window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientY: 250 }));
      });
      expect(agentDockPreference.get().offsetYPercent).toBe(25);

      await act(async () => {
        handle.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, clientY: 250, button: 0 }),
        );
      });
      await act(async () => {
        window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientY: 50 }));
        window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientY: 50 }));
      });
      expect(agentDockPreference.get().offsetYPercent).toBe(14);

      await act(async () => {
        handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      expect(agentDockPreference.get().offsetYPercent).toBe(50);
      expect(rail.style.top).toBe("50%");
    } finally {
      await view.unmount();
    }
  });
});
