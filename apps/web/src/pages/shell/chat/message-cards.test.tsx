// @vitest-environment jsdom
import { deferred } from "@opendesignbot/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  list: vi.fn(async () => [] as Array<{ id: string; status: string; manageable: boolean }>),
  reconnect: vi.fn(async () => ({ connectionId: "shared-connection", authorizationUrl: null })),
  begin: vi.fn(async () => ({ connectionId: "connection", authorizationUrl: null })),
  complete: vi.fn(async () => ({ status: "connected" })),
  mark: vi.fn(async () => ({ ok: true })),
  oauthBegin: vi.fn(async () => ({
    status: "authorization_required" as const,
    sessionId: "session",
    authorizationUrl: "https://identity.example.test/authorize",
  })),
  approve: vi.fn(async () => ({ ok: true })),
  choose: vi.fn(),
  dismissFocus: vi.fn(),
  configureToken: vi.fn(async () => ({ ok: true, mcpRegistered: false })),
  cliListStatus: vi.fn(
    async () => [] as Array<{ id: string; authenticated: boolean; accountLabel?: string | null }>,
  ),
  cliLogin: vi.fn(async () => ({
    status: { authenticated: true } as { authenticated: boolean; accountLabel?: string | null },
    pending: false,
    authUrl: undefined as string | undefined,
  })),
  completeChatConnect: vi.fn(async () => ({ authenticated: true })),
}));
vi.mock("../../../lib/loom/loom-api-client", async (importActual) => {
  const actual = await importActual<typeof import("../../../lib/loom/loom-api-client")>();
  return {
    ...actual,
    loomAppClisApi: {
      ...actual.loomAppClisApi,
      listStatus: calls.cliListStatus,
      configureToken: calls.configureToken,
      login: calls.cliLogin,
      completeChatConnect: calls.completeChatConnect,
    },
  };
});
vi.mock("../../../lib/query/rpc", () => {
  const rpc = {
    connections: {
      begin: calls.begin,
      complete: calls.complete,
      list: calls.list,
      reconnectOrganization: calls.reconnect,
    },
    onboarding: {
      appConnected: calls.mark,
      choose: calls.choose,
      dismissFocus: calls.dismissFocus,
    },
    mcp: { oauth: { begin: calls.oauthBegin }, assignments: { approve: calls.approve } },
  };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, index) => text + (index ? values[index - 1] : "") + part, ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { connectMcpOauth } from "../../../lib/integrations/mcp-connect";
import { AppConnectCard, ChoiceCard, McpApprovalCard } from "./message-cards";

function popupFlow({ focused }: { focused: boolean }) {
  const channels: FakeChannel[] = [];
  class FakeChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    close = vi.fn();
    constructor(public name: string) {
      channels.push(this);
    }
  }
  // A popup on a COOP provider page reads as closed to the opener.
  const popup = { closed: true, close: vi.fn() };
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  return { popup, channels };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("approves the bot after OAuth completes while a COOP popup keeps focus", async () => {
  vi.useFakeTimers();
  const { channels } = popupFlow({ focused: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <McpApprovalCard
          botId="bot"
          threadId="thread"
          messageId="message"
          block={{
            kind: "mcp_approval",
            name: "Example",
            serverId: "server",
            transport: "streamable_http",
            endpoint: "https://example.test/mcp",
            needsOAuth: true,
            status: "pending",
          }}
        />,
      ),
    );
    await act(async () => host.querySelector("button")?.click());
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(calls.oauthBegin).toHaveBeenCalledWith(
      expect.objectContaining({ card: { botId: "bot", threadId: "thread", messageId: "message" } }),
    );
    expect(calls.approve).not.toHaveBeenCalled();
    await act(async () =>
      channels[0]?.onmessage?.({
        data: { type: "mcp-oauth-complete", sessionId: "session" },
      } as MessageEvent),
    );
    expect(calls.approve).toHaveBeenCalledExactlyOnceWith({
      botId: "bot",
      serverId: "server",
      threadId: "thread",
      messageId: "message",
    });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    await act(async () => root.unmount());
  }
});

it("cancels once the popup is closed and the app has focus again", async () => {
  vi.useFakeTimers();
  const { channels } = popupFlow({ focused: true });
  const flow = connectMcpOauth("server");
  await vi.advanceTimersByTimeAsync(500);
  expect(window.open).toHaveBeenCalledWith(
    "https://identity.example.test/authorize",
    "odb-mcp-oauth:session",
    "popup,width=560,height=720",
  );
  await expect(flow).resolves.toBe("cancelled");
  expect(channels[0]?.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("authorizes a card in a normal chat and marks its thread connected", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <AppConnectCard
          botId="bot"
          threadId="normal-chat"
          block={{
            kind: "app_connect",
            connectorId: "fake",
            provider: "gmail",
            name: "Gmail",
            description: "",
            logo: null,
            status: "pending",
          }}
        />,
      ),
    );
    expect(host.querySelector("button")?.textContent).toBe("Connect");
    await act(async () => host.querySelector("button")?.click());
    expect(calls.mark).toHaveBeenCalledWith({
      botId: "bot",
      threadId: "normal-chat",
      connectorId: "fake",
      provider: "gmail",
    });
    expect(host.textContent).toContain("Connected");
    expect(host.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("reconnects the organization account named by a chat card", async () => {
  calls.list.mockResolvedValueOnce([
    { id: "shared-connection", status: "error", manageable: true },
  ]);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <AppConnectCard
          botId="bot"
          threadId="normal-chat"
          block={{
            kind: "app_connect",
            organizationConnectionId: "shared-connection",
            connectorId: "fixture",
            provider: "mail",
            name: "Mail",
            description: "",
            logo: null,
            status: "pending",
          }}
        />,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector("button")?.textContent).toBe("Reconnect"));
    await act(async () => host.querySelector("button")?.click());
    expect(calls.reconnect).toHaveBeenCalledWith({ connectionId: "shared-connection" });
    expect(calls.begin).not.toHaveBeenCalled();
    expect(calls.mark).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationConnectionId: "shared-connection",
      }),
    );
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ["Gmail", "G"],
  ["🦞 OpenClaw", "🦞"],
  ["𠮷野", "𠮷"],
])("starts a logo-less %s card with a whole first character", async (name, initial) => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <AppConnectCard
          botId="bot"
          threadId="normal-chat"
          block={{
            kind: "app_connect",
            connectorId: "fake",
            provider: "custom",
            name,
            description: "",
            logo: null,
            status: "pending",
          }}
        />,
      ),
    );
    expect(host.querySelector("span.grid")?.textContent).toBe(initial);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("links OAuth failures in chat to the shared recovery guide without approving the server", async () => {
  calls.oauthBegin.mockRejectedValueOnce(
    Object.assign(new Error("Sign-in configuration mismatch"), {
      code: "MCP_OAUTH_REDIRECT_MISMATCH",
    }),
  );
  const approvalsBefore = calls.approve.mock.calls.length;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <McpApprovalCard
          botId="bot"
          threadId="thread"
          block={{
            kind: "mcp_approval",
            name: "Example",
            serverId: "server",
            transport: "streamable_http",
            endpoint: "https://example.test/mcp",
            needsOAuth: true,
            status: "pending",
          }}
        />,
      ),
    );
    await act(async () => host.querySelector("button")?.click());
    expect(host.querySelector('[role="alert"] a')?.getAttribute("href")).toBe(
      "https://opendesignbot.dev/docs/troubleshooting/#mcp-oauth-redirect-mismatch",
    );
    expect(calls.approve.mock.calls).toHaveLength(approvalsBefore);
    expect(host.querySelector("button")?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("rejects OAuth callback failures and clears its timers", async () => {
  vi.useFakeTimers();
  const { channels } = popupFlow({ focused: false });
  const flow = connectMcpOauth("server");
  const rejection = expect(flow).rejects.toThrow("Consent denied");
  await vi.advanceTimersByTimeAsync(0);
  channels[0]?.onmessage?.({
    data: { type: "mcp-oauth-failed", sessionId: "other-session", message: "Unrelated" },
  } as MessageEvent);
  expect(channels[0]?.close).not.toHaveBeenCalled();
  channels[0]?.onmessage?.({
    data: { type: "mcp-oauth-failed", sessionId: "session", message: "Consent denied" },
  } as MessageEvent);
  await rejection;
  expect(channels[0]?.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

describe("the onboarding choice card", () => {
  const onBotChanged = vi.fn<() => Promise<void>>();
  async function renderChoice() {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    calls.choose.mockReset();
    calls.dismissFocus.mockReset();
    onBotChanged.mockReset().mockResolvedValue(undefined);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ChoiceCard
            botId="bot"
            block={{
              kind: "choice",
              question: "Which city?",
              options: [
                { id: "paris", letter: "A", label: "Paris" },
                { id: "rome", letter: "B", label: "Rome" },
              ],
            }}
            onBotChanged={onBotChanged}
          />
        </QueryClientProvider>,
      ),
    );
    const buttons = () => [...host.querySelectorAll("button")];
    return {
      host,
      option: (label: string) => buttons().find((button) => button.textContent?.endsWith(label))!,
      dismiss: () => host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!,
      buttons,
      async cleanup() {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }

  it("sends one answer, holds every control meanwhile, and stays held once the thread is read again", async () => {
    const card = await renderChoice();
    try {
      const choosing = deferred<{ ok: true }>();
      calls.choose.mockReturnValue(choosing.promise);
      await act(async () => {
        card.option("Paris").click();
        card.option("Rome").click();
      });
      expect(calls.choose.mock.calls).toEqual([[{ botId: "bot", optionId: "paris" }]]);
      expect(card.buttons().every((button) => button.disabled)).toBe(true);
      expect(onBotChanged).not.toHaveBeenCalled();

      await act(async () => choosing.resolve({ ok: true }));
      expect(onBotChanged).toHaveBeenCalledOnce();
      expect(card.buttons().every((button) => button.disabled)).toBe(true);
    } finally {
      await card.cleanup();
    }
  });

  it("says why a choice was not saved and offers the options again", async () => {
    const card = await renderChoice();
    try {
      calls.choose.mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
      await act(async () => card.option("Paris").click());
      expect(card.host.textContent).toContain("Could not save this choice");
      expect(card.buttons().every((button) => !button.disabled)).toBe(true);
      expect(onBotChanged).not.toHaveBeenCalled();
    } finally {
      await card.cleanup();
    }
  });

  it("says why it could not be dismissed", async () => {
    const card = await renderChoice();
    try {
      calls.dismissFocus.mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
      await act(async () => card.dismiss().click());
      expect(card.host.textContent).toContain("Could not dismiss");
      expect(card.dismiss().disabled).toBe(false);
    } finally {
      await card.cleanup();
    }
  });

  it("goes away once dismissed, whether or not the thread can be read again", async () => {
    const card = await renderChoice();
    try {
      calls.dismissFocus.mockResolvedValue({ ok: true });
      onBotChanged.mockRejectedValue(new Error("offline"));
      await act(async () => card.dismiss().click());
      expect(calls.dismissFocus.mock.calls).toEqual([[{ botId: "bot" }]]);
      expect(onBotChanged).toHaveBeenCalledOnce();
      expect(card.host.textContent).toBe("");
    } finally {
      await card.cleanup();
    }
  });
});

describe("CuratedAppConnectCard via AppConnectCard", () => {
  it("expands inline token input for MasterGo and saves encrypted credential", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <AppConnectCard
            botId="bot-1"
            threadId="thread-1"
            messageId="msg-1"
            block={{
              kind: "app_connect",
              connectorId: "curated-cli",
              provider: "mastergo",
              name: "MasterGo",
              description: "Read MasterGo layers",
              logo: null,
              status: "pending",
              connectMode: "local_cli",
              cliAppId: "mastergo",
              tokenHelpUrl: "https://mastergo.com",
            }}
          />,
        ),
      );
      const connectBtn = host.querySelector("button")!;
      expect(connectBtn.textContent).toBe("Connect");
      await act(async () => connectBtn.click());

      const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
      expect(input).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          "mg-token-abc",
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const saveBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
      await act(async () => saveBtn.click());
      expect(calls.configureToken).toHaveBeenCalledWith("mastergo", {
        token: "mg-token-abc",
        botId: "bot-1",
        threadId: "thread-1",
        messageId: "msg-1",
      });
      expect(host.textContent).toContain("Connected");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("auto-syncs an already authenticated browser CLI on mount", async () => {
    calls.cliListStatus
      .mockReset()
      .mockResolvedValue([{ id: "feishu", authenticated: true, accountLabel: "朱志恒" }]);
    calls.completeChatConnect.mockReset().mockResolvedValue({ authenticated: true });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <AppConnectCard
            botId="bot-1"
            threadId="thread-1"
            messageId="msg-feishu-1"
            block={{
              kind: "app_connect",
              connectorId: "curated-cli",
              provider: "feishu",
              name: "Feishu",
              description: "Read Feishu docs",
              logo: null,
              status: "pending",
              connectMode: "local_cli",
              cliAppId: "feishu",
            }}
          />,
        ),
      );
      expect(calls.cliListStatus).toHaveBeenCalledTimes(1);
      expect(calls.completeChatConnect).toHaveBeenCalledWith("feishu", {
        botId: "bot-1",
        threadId: "thread-1",
        providerSlug: "feishu",
        messageId: "msg-feishu-1",
      });
      expect(host.textContent).toContain("CLI · MCP");
      expect(host.textContent).toContain("Connected");
      expect(host.textContent).toContain("朱志恒");
      expect(host.querySelector("button")?.textContent).toBe("Verify again");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("polls during browser login, shows Checking on manual click, and surfaces backend errors", async () => {
    vi.useFakeTimers();
    calls.cliListStatus.mockReset().mockResolvedValue([{ id: "feishu", authenticated: false }]);
    calls.cliLogin.mockReset().mockResolvedValue({
      status: { authenticated: false },
      pending: true,
      authUrl: "https://open.feishu.cn/oauth/test",
    });
    calls.completeChatConnect.mockReset();
    vi.spyOn(window, "open").mockReturnValue(null);

    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <AppConnectCard
            botId="bot-1"
            threadId="thread-1"
            messageId="msg-feishu-2"
            block={{
              kind: "app_connect",
              connectorId: "curated-cli",
              provider: "feishu",
              name: "Feishu",
              description: "Read Feishu docs",
              logo: null,
              status: "pending",
              connectMode: "local_cli",
              cliAppId: "feishu",
            }}
          />,
        ),
      );
      expect(host.textContent).toContain("Not connected");
      await act(async () => host.querySelector("button")?.click());
      expect(host.textContent).toContain("Awaiting browser sign-in");
      expect(host.querySelector("button")?.textContent).toBe("Check sign-in");

      // Manual check before sign-in completes surfaces clear feedback.
      await act(async () => host.querySelector("button")?.click());
      expect(host.textContent).toContain("Sign-in is not finished yet");

      // Background poll detects completed login and fails loudly if completeChatConnect rejects.
      calls.cliListStatus.mockResolvedValue([{ id: "feishu", authenticated: true }]);
      calls.completeChatConnect.mockRejectedValueOnce(new Error("Tenant isolation failed"));
      await act(async () => host.querySelector("button")?.click());
      expect(host.textContent).toContain("Tenant isolation failed");

      // Next poll succeeds and resolves to Connected + Verify again pill.
      calls.completeChatConnect.mockResolvedValue({ authenticated: true });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_600);
      });
      expect(host.textContent).toContain("Connected");
      expect(host.querySelector("button")?.textContent).toBe("Verify again");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
