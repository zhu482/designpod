import { describe, expect, it, vi } from "vitest";
import {
  buildUserChromePrefixArgs,
  LoomUserChromeService,
  normalizeSafeWebUrl,
  normalizeUserChromeCdpTarget,
  parseAgentBrowserTabsOutput,
} from "./user-chrome-service.js";

describe("LoomUserChromeService", () => {
  it("validates CDP targets and restricts endpoints to localhost", () => {
    expect(buildUserChromePrefixArgs()).toEqual(["--session", "loom-user-chrome", "--auto-connect"]);
    expect(buildUserChromePrefixArgs({ cdp: 9222 })).toEqual([
      "--session",
      "loom-user-chrome",
      "--cdp",
      "9222",
    ]);
    expect(normalizeUserChromeCdpTarget("http://127.0.0.1:9222")).toBe("http://127.0.0.1:9222/");
    expect(() => normalizeUserChromeCdpTarget("http://evil.example.com:9222")).toThrow(/本机/);
    expect(() => normalizeUserChromeCdpTarget("99999")).toThrow(/无效/);
  });

  it("validates web URLs and rejects unsafe schemes", () => {
    expect(normalizeSafeWebUrl("https://x.com/home")).toBe("https://x.com/home");
    expect(normalizeSafeWebUrl("github.com")).toBe("https://github.com/");
    expect(normalizeSafeWebUrl("hello world")).toBe("https://www.google.com/search?q=hello%20world");
    expect(() => normalizeSafeWebUrl("javascript:alert(1)")).toThrow(/安全限制/);
    expect(() => normalizeSafeWebUrl("file:///etc/passwd")).toThrow(/安全限制/);
  });

  it("parses both JSON and plain-text tab listings", () => {
    const fromJson = parseAgentBrowserTabsOutput(
      JSON.stringify({
        data: {
          tabs: [
            { index: 0, title: "X", url: "https://x.com/home", active: true },
            { index: 1, title: "GitHub", url: "https://github.com", active: false },
          ],
        },
      }),
    );
    expect(fromJson).toEqual([
      { index: 0, title: "X", url: "https://x.com/home", active: true },
      { index: 1, title: "GitHub", url: "https://github.com", active: false },
    ]);

    const fromText = parseAgentBrowserTabsOutput(
      "→ [0] Pinterest - https://www.pinterest.com/\n[1] Bilibili - https://www.bilibili.com/\n",
    );
    expect(fromText).toEqual([
      { index: 0, title: "Pinterest", url: "https://www.pinterest.com/", active: true },
      { index: 1, title: "Bilibili", url: "https://www.bilibili.com/", active: false },
    ]);
  });

  it("reports approval-pending and setup guide cleanly when Chrome awaits authorization", async () => {
    const exec = vi.fn(async () => {
      throw new Error(
        "Auto-launch failed: Chrome is waiting for remote-debugging approval on port 9222.",
      );
    });
    const service = new LoomUserChromeService({ exec, resolveBin: () => "/bin/agent-browser" });
    const status = await service.status();

    expect(status.connected).toBe(false);
    expect(status.approvalPending).toBe(true);
    expect(status.message).toContain("允许远程调试");
    expect(status.setupGuide).toContain("chrome://inspect/#remote-debugging");
  });

  it("executes batched act + snapshot, open, switchTab, readText, and evalJs over CDP", async () => {
    const calls: string[][] = [];
    const exec = vi.fn(async (_bin: string, args: readonly string[]) => {
      calls.push([...args]);
      const cmd = args.slice(3);
      if (cmd[0] === "get" && cmd[1] === "url") return { stdout: "https://x.com/home\n", stderr: "" };
      if (cmd[0] === "get" && cmd[1] === "title") return { stdout: "Home / X\n", stderr: "" };
      if (cmd[0] === "snapshot") return { stdout: '@e1 button "Post"\n@e2 textbox "Search"\n', stderr: "" };
      if (cmd[0] === "read") return { stdout: "Latest feed content", stderr: "" };
      if (cmd[0] === "eval") return { stdout: "42\n", stderr: "" };
      return { stdout: "", stderr: "" };
    });
    const service = new LoomUserChromeService({ exec, resolveBin: () => "/bin/agent-browser" });

    const opened = await service.open("https://x.com/home");
    expect(opened).toEqual({ url: "https://x.com/home", title: "Home / X", newTab: true });

    const acted = await service.act([
      { action: "fill", target: "e2", text: "Loom" },
      { action: "press", key: "Enter" },
    ]);
    expect(acted.completed).toBe(2);
    expect(acted.snapshot).toContain('@e1 button "Post"');
    expect(calls).toContainEqual([
      "--session",
      "loom-user-chrome",
      "--auto-connect",
      "fill",
      "@e2",
      "Loom",
    ]);

    const read = await service.readText();
    expect(read.text).toBe("Latest feed content");

    const evaluated = await service.evalJs("21 * 2");
    expect(evaluated.result).toBe("42");
  });
});
