import { deferred } from "@opendesignbot/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { CuaHostScreenOptions, CuaToolClient, CuaToolResult } from "./cua-host-screen.js";
import { countActionableTreeElements, createCuaHostScreen } from "./cua-host-screen.js";
import { HostScreenError } from "./host-screen.js";

const scope = { botId: "bot-1", signal: new AbortController().signal };
const textEdit = { name: "TextEdit", bundle_id: "com.apple.TextEdit", pid: 41, running: true };
const windowState: CuaToolResult = {
  content: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }],
  structuredContent: {
    snapshot_id: "s0000000a",
    tree_markdown: '- [0] AXWindow "Untitled"\n  - [1] AXTextArea',
    window_title: "Untitled",
    screenshot_width: 880,
    screenshot_height: 448,
  },
};

/** A driver that answers from `handlers` and records every call. */
function driver(
  handlers: Record<string, (args: Record<string, unknown>) => CuaToolResult>,
  extra?: {
    reopenApp?: (app: { name: string; bundleId?: string }) => Promise<void>;
    ocr?: CuaHostScreenOptions["ocr"];
  },
) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const client: CuaToolClient = {
    call: async (name, args) => {
      calls.push([name, args]);
      const handler = handlers[name];
      return handler ? handler(args) : { structuredContent: {} };
    },
    close: vi.fn(async () => undefined),
  };
  const connect = vi.fn(async () => client);
  const permissions = vi.fn(async () => undefined);
  const reopenApp = vi.fn(extra?.reopenApp ?? (async () => undefined));
  const screen = createCuaHostScreen({
    connect,
    permissions,
    selfPid: 99,
    idleMs: 60_000,
    reopenApp,
    ...(extra?.ocr ? { ocr: extra.ocr } : {}),
  });
  return { screen, calls, client, connect, permissions, reopenApp };
}

const runningTextEdit = {
  list_apps: () => ({ structuredContent: { apps: [textEdit] } }),
  list_windows: () => ({
    structuredContent: {
      windows: [
        { window_id: 7, pid: 41, layer: 0, is_on_screen: false, z_index: 90, title: "Panel" },
        { window_id: 8, pid: 41, layer: 0, is_on_screen: true, z_index: 10, title: "Untitled" },
      ],
    },
  }),
  get_window_state: () => windowState,
};

describe("Cua host screen", () => {
  it("checks permissions before starting the driver, then observes the app's front window", async () => {
    const { screen, calls, connect, permissions } = driver(runningTextEdit);
    const observed = await screen.observe(scope, "textedit", { query: "Hello" });
    expect(permissions).toHaveBeenCalledBefore(connect);
    expect(observed).toEqual({
      app: "TextEdit",
      title: "Untitled",
      tree: '- [0] AXWindow "Untitled"\n  - [1] AXTextArea',
      image: { mimeType: "image/png", data: "iVBORw0KGgo=", width: 880, height: 448 },
    });
    expect(calls.at(-1)).toEqual([
      "get_window_state",
      expect.objectContaining({ pid: 41, window_id: 8, query: "Hello" }),
    ]);
    await screen.observe(scope, "TextEdit");
    expect(connect).toHaveBeenCalledOnce();
  });

  it("prefers the frontmost window (smaller z_index) when multiple windows share visibility", async () => {
    const { screen, calls } = driver({
      ...runningTextEdit,
      list_windows: () => ({
        structuredContent: {
          windows: [
            {
              window_id: 49706,
              pid: 41,
              layer: 0,
              is_on_screen: false,
              on_current_space: true,
              z_index: 111,
              bounds: { width: 280, height: 380 },
              title: "WeChat",
            },
            {
              window_id: 49721,
              pid: 41,
              layer: 0,
              is_on_screen: false,
              on_current_space: true,
              z_index: 78,
              bounds: { width: 941, height: 755 },
              title: "WeChat",
            },
          ],
        },
      }),
    });
    await screen.observe(scope, "TextEdit");
    expect(calls.at(-1)).toEqual([
      "get_window_state",
      expect.objectContaining({ pid: 41, window_id: 49721 }),
    ]);
  });

  it("reopens off-screen windows and escalates clicks and keys to foreground delivery", async () => {
    let attempts = 0;
    let visible = false;
    const { screen, calls, reopenApp } = driver(
      {
        ...runningTextEdit,
        list_windows: () => ({
          structuredContent: {
            windows: [{ window_id: 49721, pid: 41, layer: 0, is_on_screen: visible, z_index: 78 }],
          },
        }),
        click: (args) => {
          attempts += 1;
          return { structuredContent: { ok: true, mode: args.delivery_mode } };
        },
      },
      {
        reopenApp: async () => {
          visible = true;
        },
      },
    );
    const result = await screen.act(scope, "TextEdit", [
      { kind: "click", x: 100, y: 200 },
      { kind: "key", key: "f", modifiers: ["cmd"] },
    ]);
    expect(result.error).toBeUndefined();
    expect(attempts).toBe(1);
    expect(reopenApp).toHaveBeenCalledWith(
      { name: "TextEdit", bundleId: "com.apple.TextEdit" },
      expect.any(AbortSignal),
    );
    expect(calls.find(([name]) => name === "bring_to_front")?.[1]).toEqual({
      pid: 41,
      window_id: 49721,
    });
    expect(calls.find(([name]) => name === "click")?.[1]).toMatchObject({
      pid: 41,
      window_id: 49721,
      x: 100,
      y: 200,
      delivery_mode: "foreground",
    });
    expect(calls.find(([name]) => name === "hotkey")?.[1]).toMatchObject({
      pid: 41,
      keys: ["cmd", "f"],
    });
  });

  it("carries a preceding pixel click's coordinates into type_text so focus does not bounce on Qt/Electron fields", async () => {
    const { screen, calls } = driver(runningTextEdit);
    const result = await screen.act(scope, "TextEdit", [
      { kind: "click", x: 185, y: 32 },
      { kind: "type", text: "文件传输助手" },
    ]);
    expect(result.error).toBeUndefined();
    expect(result.completed).toBe(2);
    expect(calls.find(([name]) => name === "type_text")?.[1]).toEqual({
      pid: 41,
      window_id: 8,
      x: 185,
      y: 32,
      text: "文件传输助手",
      delivery_mode: "foreground",
    });
  });

  it("refuses a permission the OS has not granted without starting the driver", async () => {
    const { screen, connect, permissions } = driver(runningTextEdit);
    permissions.mockRejectedValueOnce(new HostScreenError("allow Open DesignBot"));
    await expect(screen.observe(scope, "TextEdit")).rejects.toThrow("allow Open DesignBot");
    expect(connect).not.toHaveBeenCalled();
  });

  it("drives only the exact app named, never a near match or itself", async () => {
    const { screen, calls } = driver({
      ...runningTextEdit,
      list_apps: () => ({
        structuredContent: {
          apps: [
            textEdit,
            { name: "Terminal", pid: 50, running: true },
            { name: "Open DesignBot", pid: 99, running: true },
          ],
        },
      }),
    });
    await expect(screen.observe(scope, "Photoshop")).rejects.toThrow(
      'No app named "Photoshop" is installed.',
    );
    await expect(screen.observe(scope, "Text")).rejects.toThrow(
      'No app is named exactly "Text". Installed apps with similar names: TextEdit.',
    );
    await expect(screen.observe(scope, "T")).rejects.toThrow("TextEdit, Terminal");
    await expect(screen.observe(scope, "Open DesignBot")).rejects.toThrow(
      "Open DesignBot can't use its own window.",
    );
    await expect(screen.observe(scope, "com.apple.textedit")).resolves.toMatchObject({
      app: "TextEdit",
    });
    expect(calls.filter(([name]) => name === "list_windows")).toHaveLength(1);
  });

  it("opens an app in the background and asks it to reopen when it shows no window", async () => {
    let launches = 0;
    const { screen, calls } = driver({
      ...runningTextEdit,
      list_apps: () => ({ structuredContent: { apps: [{ ...textEdit, pid: 0, running: false }] } }),
      launch_app: () => {
        launches += 1;
        return { structuredContent: { pid: 41 } };
      },
      list_windows: () =>
        launches < 2 ? { structuredContent: { windows: [] } } : runningTextEdit.list_windows(),
    });
    vi.useFakeTimers();
    try {
      const observed = screen.observe(scope, "TextEdit");
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(observed).resolves.toMatchObject({ app: "TextEdit" });
    } finally {
      vi.useRealTimers();
    }
    expect(calls.filter(([name]) => name === "launch_app")).toEqual([
      ["launch_app", { bundle_id: "com.apple.TextEdit" }],
      ["launch_app", { bundle_id: "com.apple.TextEdit" }],
    ]);
  });

  it("acts on element numbers from the latest observation and returns the window afterwards", async () => {
    const { screen, calls } = driver(runningTextEdit);
    await screen.observe(scope, "TextEdit");
    calls.length = 0;
    const result = await screen.act(scope, "TextEdit", [
      { kind: "click", element: 1 },
      { kind: "click", x: 10, y: 20, double: true },
      { kind: "click", element: 1, button: "right" },
      { kind: "type", text: "Hello", element: 1 },
      { kind: "set", element: 1, value: "Bold" },
      { kind: "key", key: "return" },
      { kind: "key", key: "n", modifiers: ["cmd", "shift"] },
      { kind: "scroll", direction: "down", element: 1 },
      { kind: "menu", path: ["Format", "Font", "Bold"] },
    ]);
    expect(result).toMatchObject({ completed: 9, observation: { app: "TextEdit" } });
    expect(result.error).toBeUndefined();
    const actions = calls.filter(
      ([name]) => !["list_apps", "list_windows", "get_window_state"].includes(name),
    );
    expect(actions).toEqual([
      ["click", { element_token: "s0000000a:1" }],
      ["double_click", { pid: 41, window_id: 8, x: 10, y: 20 }],
      ["click", { element_token: "s0000000a:1", button: "right" }],
      ["type_text", { pid: 41, text: "Hello", element_token: "s0000000a:1" }],
      ["set_value", { element_token: "s0000000a:1", value: "Bold" }],
      ["press_key", { pid: 41, key: "return" }],
      ["hotkey", { pid: 41, keys: ["cmd", "shift", "n"] }],
      ["scroll", { pid: 41, direction: "down", amount: 3, element_token: "s0000000a:1" }],
      ["invoke_menu", { pid: 41, window_id: 8, path: ["Format", "Font", "Bold"] }],
    ]);
  });

  it("follows the front window when an action replaces it", async () => {
    let opened = false;
    const { screen, calls } = driver({
      ...runningTextEdit,
      list_windows: () => ({
        structuredContent: {
          windows: [{ window_id: opened ? 9 : 8, pid: 41, layer: 0, is_on_screen: true }],
        },
      }),
      invoke_menu: () => {
        opened = true;
        return { structuredContent: {} };
      },
    });
    await screen.act(scope, "TextEdit", [
      { kind: "menu", path: ["File", "New"] },
      { kind: "scroll", direction: "down", x: 5, y: 5 },
    ]);
    expect(calls.find(([name]) => name === "scroll")?.[1]).toMatchObject({ window_id: 9 });
    expect(calls.at(-1)).toEqual(["get_window_state", expect.objectContaining({ window_id: 9 })]);
  });

  it("stops at the first refused action and reports why, with the window after it", async () => {
    const { screen, calls } = driver({
      ...runningTextEdit,
      type_text: () => ({ isError: true, content: [{ type: "text", text: "Nothing was sent." }] }),
    });
    const result = await screen.act(scope, "TextEdit", [
      { kind: "key", key: "tab" },
      { kind: "type", text: "Hello" },
      { kind: "key", key: "return" },
    ]);
    expect(result).toMatchObject({
      completed: 1,
      error: "Nothing was sent.",
      observation: { app: "TextEdit" },
    });
    expect(calls.filter(([name]) => name === "press_key")).toHaveLength(1);
  });

  it("keeps the count of actions that ran when the window is gone afterwards", async () => {
    let closed = false;
    const { screen } = driver({
      ...runningTextEdit,
      list_windows: () =>
        closed ? { structuredContent: { windows: [] } } : runningTextEdit.list_windows(),
      invoke_menu: () => {
        closed = true;
        return { structuredContent: {} };
      },
    });
    await expect(
      screen.act(scope, "TextEdit", [{ kind: "menu", path: ["File", "Close"] }]),
    ).resolves.toEqual({
      completed: 1,
      error: "TextEdit is open but shows no window. Ask the user to open one, then try again.",
    });
  });

  it("asks for an observation before element numbers mean anything", async () => {
    const { screen } = driver(runningTextEdit);
    const result = await screen.act(scope, "TextEdit", [{ kind: "click", element: 3 }]);
    expect(result).toMatchObject({
      completed: 0,
      error: "Observe TextEdit before using element numbers.",
    });
  });

  it("restarts a driver that stopped responding", async () => {
    const { screen, client, connect } = driver(runningTextEdit);
    const call = vi.spyOn(client, "call").mockRejectedValueOnce(new Error("EPIPE"));
    await expect(screen.observe(scope, "TextEdit")).rejects.toThrow(
      "Screen control stopped responding. Try again.",
    );
    expect(client.close).toHaveBeenCalled();
    call.mockRestore();
    await expect(screen.observe(scope, "TextEdit")).resolves.toMatchObject({ app: "TextEdit" });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("starts one driver for calls that arrive before it is running", async () => {
    const { screen, client, connect, permissions } = driver(runningTextEdit);
    const granted = deferred<undefined>();
    permissions.mockImplementationOnce(() => granted.promise);
    const first = screen.observe(scope, "TextEdit");
    const second = screen.observe(scope, "TextEdit");
    granted.resolve(undefined);
    await expect(Promise.all([first, second])).resolves.toMatchObject([
      { app: "TextEdit" },
      { app: "TextEdit" },
    ]);
    expect(permissions).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledOnce();
    await screen.close();
    await vi.waitFor(() => expect(client.close).toHaveBeenCalledOnce());
  });

  it("retries the start for every waiting call after a failed connect", async () => {
    const { screen, connect } = driver(runningTextEdit);
    connect.mockRejectedValueOnce(new Error("spawn failed"));
    const failures = await Promise.allSettled([
      screen.observe(scope, "TextEdit"),
      screen.observe(scope, "TextEdit"),
    ]);
    expect(failures.map((failure) => failure.status)).toEqual(["rejected", "rejected"]);
    await expect(screen.observe(scope, "TextEdit")).resolves.toMatchObject({ app: "TextEdit" });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("closes the driver once it sits idle", async () => {
    vi.useFakeTimers();
    try {
      const { screen, client } = driver(runningTextEdit);
      await screen.observe(scope, "TextEdit");
      expect(client.close).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(client.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs OCR fallback on sparse accessibility trees and prioritizes query matches", async () => {
    const ocr = vi.fn(async () => [
      { text: "通讯录", x: 30, y: 120 },
      { text: "文件传输助手", x: 142, y: 238 },
      { text: "发送", x: 820, y: 410 },
    ]);
    const { screen } = driver(runningTextEdit, { ocr });
    const observed = await screen.observe(scope, "TextEdit", { query: "发送" });

    expect(ocr).toHaveBeenCalledOnce();
    expect(observed.tree).toContain("## OCR Text Targets");
    const sendPos = observed.tree.indexOf('"发送" @(820, 410)');
    const filePos = observed.tree.indexOf('"文件传输助手" @(142, 238)');
    expect(sendPos).toBeGreaterThan(-1);
    expect(filePos).toBeGreaterThan(sendPos);
  });

  it("skips OCR when the accessibility tree already has rich actionable elements", async () => {
    const richTree = Array.from({ length: 15 }, (_, i) => `- [${i}] AXButton "Btn ${i}"`).join(
      "\n",
    );
    expect(countActionableTreeElements(richTree)).toBe(15);
    const ocr = vi.fn(async () => [{ text: "Ignored", x: 10, y: 10 }]);
    const { screen } = driver(
      {
        ...runningTextEdit,
        get_window_state: () => ({
          ...windowState,
          structuredContent: { ...windowState.structuredContent, tree_markdown: richTree },
        }),
      },
      { ocr },
    );
    const observed = await screen.observe(scope, "TextEdit");

    expect(ocr).not.toHaveBeenCalled();
    expect(observed.tree).not.toContain("## OCR Text Targets");
  });

  it("degrades gracefully when the OCR helper throws", async () => {
    const ocr = vi.fn(async () => {
      throw new Error("vision failed");
    });
    const { screen } = driver(runningTextEdit, { ocr });
    const observed = await screen.observe(scope, "TextEdit");

    expect(ocr).toHaveBeenCalledOnce();
    expect(observed.app).toBe("TextEdit");
    expect(observed.tree).toContain("AXTextArea");
  });
});
