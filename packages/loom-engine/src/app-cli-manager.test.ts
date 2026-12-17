import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_CLI_DESCRIPTORS,
  isWriteAppCliArgs,
  LoomAppCliManager,
  listConnectedAppCliIds,
} from "./app-cli-manager.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "odb-app-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("LoomAppCliManager", () => {
  it("installs npm CLI packages into managed prefix and reports status", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which") throw new Error("not found");
      if (file === "npm" && args[0] === "install") {
        return { stdout: "added 1 package", stderr: "" };
      }
      return { stdout: "", stderr: "" };
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });
    const status = await manager.install("playwright");
    expect(execFile).toHaveBeenCalledWith(
      "npm",
      expect.arrayContaining(["install", "--prefix", expect.any(String), "@playwright/mcp"]),
      expect.any(Object),
    );
    expect(status.authenticated).toBe(true);
    expect(listConnectedAppCliIds(dataDir)).toEqual(["playwright"]);
  });

  it("refreshes browser_login CLI auth status and records connected user", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "--version") {
        return { stdout: "1.2.0\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "auth" && args[1] === "status") {
        return { stdout: "Logged in\nUser: Zhang San\n", stderr: "" };
      }
      throw new Error("unexpected command");
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });
    const status = await manager.getStatus("feishu", { refresh: true });
    expect(status.installed).toBe(true);
    expect(status.authenticated).toBe(true);
    expect(status.accountLabel).toBe("Zhang San");
    expect(status.version).toBe("1.2.0");
    expect(listConnectedAppCliIds(dataDir)).toEqual(["feishu"]);
  });

  it("opens the initialization URL for an unconfigured Feishu installation", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[1] === "status") {
        throw Object.assign(new Error("not configured"), {
          stderr: JSON.stringify({ error: { subtype: "not_configured" } }),
        });
      }
      return { stdout: "", stderr: "" };
    });
    const spawn = vi.fn(() => {
      const proc = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
      };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      queueMicrotask(() => {
        proc.stdout.emit(
          "data",
          Buffer.from("Open https://open.feishu.cn/oauth/test to authorize\n"),
        );
      });
      return proc as never;
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile, spawn });
    const result = await manager.startLogin("feishu");
    expect(spawn).toHaveBeenCalledWith(
      "/usr/local/bin/lark-cli",
      ["config", "init", "--new"],
      expect.anything(),
    );
    expect(result.pending).toBe(true);
    expect(result.authUrl).toBe("https://open.feishu.cn/oauth/test");
  });

  it("keeps an installed Google CLI without credentials disconnected", async () => {
    const execFile = vi.fn(async (_file: string, args: readonly string[]) => ({
      stdout: args[0] === "gws" ? "/bin/gws" : JSON.stringify({ auth_method: "none" }),
      stderr: "",
    }));
    const manager = new LoomAppCliManager({ dataDir: makeTempDir(), execFile });
    expect((await manager.getStatus("google-workspace", { refresh: true })).authenticated).toBe(
      false,
    );
  });

  it("marks token-configured apps without storing raw tokens on disk", async () => {
    const dataDir = makeTempDir();
    const manager = new LoomAppCliManager({ dataDir });
    const status = await manager.markTokenConfigured("mastergo", "MasterGo Token");
    expect(status.authenticated).toBe(true);
    expect(status.accountLabel).toBe("MasterGo Token");
    expect(APP_CLI_DESCRIPTORS.mastergo.companionSkill?.name).toBe("mastergo-design-sync");
    await manager.disconnect("mastergo");
    expect(listConnectedAppCliIds(dataDir)).toEqual([]);
  });

  it("supports google-workspace (gws CLI) browser auth refresh and figma PAT descriptor", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "gws") {
        return { stdout: "/usr/local/bin/gws\n", stderr: "" };
      }
      if (file === "/usr/local/bin/gws" && args[0] === "--version") {
        return { stdout: "0.9.1\n", stderr: "" };
      }
      if (file === "/usr/local/bin/gws" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify({ loggedIn: true, email: "designer@gmail.com" }),
          stderr: "",
        };
      }
      throw new Error("unexpected command");
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });
    const status = await manager.getStatus("google-workspace", { refresh: true });
    expect(status.installed).toBe(true);
    expect(status.authenticated).toBe(true);
    expect(status.accountLabel).toBe("designer@gmail.com");
    expect(APP_CLI_DESCRIPTORS.figma.tokenEnvVar).toBe("FIGMA_API_KEY");
    expect(APP_CLI_DESCRIPTORS["google-workspace"].companionSkill?.name).toBe(
      "google-workspace-design-workflow",
    );
  });

  it("parses real lark-cli JSON identities.user status and short-circuits startLogin when ready", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "--version") {
        return { stdout: "lark-cli version 1.0.92\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify({
            appId: "cli_abc",
            brand: "feishu",
            identities: {
              bot: { status: "ready", available: true },
              user: {
                status: "ready",
                available: true,
                openId: "ou_123",
                userName: "朱志恒",
                tokenStatus: "valid",
              },
            },
          }),
          stderr: "",
        };
      }
      throw new Error(`unexpected command: ${file} ${args.join(" ")}`);
    });
    const spawn = vi.fn();

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile, spawn });
    const loginResult = await manager.startLogin("feishu");
    expect(spawn).not.toHaveBeenCalled();
    expect(loginResult.pending).toBe(false);
    expect(loginResult.status.authenticated).toBe(true);
    expect(loginResult.status.accountLabel).toBe("朱志恒");
  });

  it("returns authenticated=false when lark-cli bot is ready but user identity is not logged in", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "--version") {
        return { stdout: "lark-cli version 1.0.92\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify({
            appId: "cli_abc",
            brand: "feishu",
            identities: {
              bot: { status: "ready", available: true },
              user: { status: "not_logged_in", available: false, tokenStatus: "none" },
            },
          }),
          stderr: "",
        };
      }
      throw new Error(`unexpected command: ${file} ${args.join(" ")}`);
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });
    const status = await manager.getStatus("feishu", { refresh: true });
    expect(status.authenticated).toBe(false);
    expect(status.accountLabel).toBeNull();
  });

  it("treats lark-cli needs_refresh with available=true as authenticated", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "--version") {
        return { stdout: "lark-cli version 1.0.92\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify({
            appId: "cli_abc",
            brand: "feishu",
            identities: {
              user: { available: true, userName: "朱志恒", tokenStatus: "needs_refresh" },
            },
          }),
          stderr: "",
        };
      }
      throw new Error(`unexpected command: ${file} ${args.join(" ")}`);
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });
    const status = await manager.getStatus("feishu", { refresh: true });
    expect(status.authenticated).toBe(true);
    expect(status.accountLabel).toBe("朱志恒");
  });

  it("executes read-only lark-cli commands, enforces write confirmation, and requires connection", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();

    expect(isWriteAppCliArgs("feishu", ["docs", "+fetch", "--doc", "dox1"])).toBe(false);
    expect(isWriteAppCliArgs("feishu", ["drive", "+search", "--query", "PRD"])).toBe(false);
    expect(
      isWriteAppCliArgs("feishu", ["im", "+messages-send", "--chat-id", "oc_1", "--dry-run"]),
    ).toBe(false);
    expect(isWriteAppCliArgs("feishu", ["im", "+messages-send", "--chat-id", "oc_1"])).toBe(true);

    let authed = false;
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "which" && args[0] === "lark-cli") {
        return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "--version") {
        return { stdout: "lark-cli version 1.0.92\n", stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify({
            brand: "feishu",
            identities: {
              user: authed
                ? { status: "ready", available: true, userName: "朱志恒", tokenStatus: "valid" }
                : { status: "not_logged_in", available: false, tokenStatus: "none" },
            },
          }),
          stderr: "",
        };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "docs" && args[1] === "+fetch") {
        return { stdout: `${"# Design Spec\n".repeat(3000)}END`, stderr: "" };
      }
      if (file === "/usr/local/bin/lark-cli" && args[0] === "im" && args[1] === "+messages-send") {
        return {
          stdout: JSON.stringify({ ok: true, dryRun: args.includes("--dry-run") }),
          stderr: "",
        };
      }
      throw new Error(`unexpected command: ${file} ${args.join(" ")}`);
    });

    const manager = new LoomAppCliManager({ dataDir, homeDir, execFile });

    // Unauthenticated returns needsConnect
    const unauth = await manager.runCommand("feishu", ["docs", "+fetch", "--doc", "abc"]);
    expect(unauth.ok).toBe(false);
    expect(unauth.needsConnect).toBe(true);

    // Authenticated read succeeds and caps large output
    authed = true;
    const readRes = await manager.runCommand("feishu", ["docs", "+fetch", "--doc", "abc"]);
    expect(readRes.ok).toBe(true);
    expect(readRes.truncated).toBe(true);
    expect(readRes.stdout.length).toBe(32_000);

    // Mutating command without allowWrite stops with needsConfirmation
    const blockedWrite = await manager.runCommand("feishu", [
      "im",
      "+messages-send",
      "--chat-id",
      "oc_1",
      "--text",
      "hello",
    ]);
    expect(blockedWrite.ok).toBe(false);
    expect(blockedWrite.needsConfirmation).toBe(true);

    // Dry-run works without allowWrite
    const dryRunRes = await manager.runCommand("feishu", [
      "im",
      "+messages-send",
      "--chat-id",
      "oc_1",
      "--text",
      "hello",
      "--dry-run",
    ]);
    expect(dryRunRes.ok).toBe(true);

    // allowWrite executes the send
    const sentRes = await manager.runCommand(
      "feishu",
      ["im", "+messages-send", "--chat-id", "oc_1", "--text", "hello"],
      { allowWrite: true },
    );
    expect(sentRes.ok).toBe(true);
    expect(sentRes.stdout).toContain('"ok":true');
  });

  it("replaces previous login child process, enforces lifetime timeout, and kills active children on dispose", async () => {
    const dataDir = makeTempDir();
    const spawned: Array<
      EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        kill: ReturnType<typeof vi.fn>;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
      }
    > = [];
    const manager = new LoomAppCliManager({
      dataDir,
      homeDir: dataDir,
      loginTimeoutMs: 60,
      execFile: async (file, args) => {
        if (file === "which" && args[0] === "dws")
          return { stdout: "/usr/local/bin/dws\n", stderr: "" };
        if (args[0] === "--version") return { stdout: "1.0.0\n", stderr: "" };
        return { stdout: "", stderr: "" };
      },
      spawn: () => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          exitCode: null as number | null,
          signalCode: null as NodeJS.Signals | null,
          kill: vi.fn(function (this: { signalCode: NodeJS.Signals | null }, sig?: NodeJS.Signals) {
            this.signalCode = sig ?? "SIGTERM";
            return true;
          }),
        });
        spawned.push(child);
        queueMicrotask(() => {
          child.stdout.emit("data", "Open https://login.dingtalk.com/oauth2/auth?code=1\n");
        });
        return child as never;
      },
    });

    const first = await manager.startLogin("dingtalk");
    expect(first.pending).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.kill).not.toHaveBeenCalled();

    // Clicking login again replaces the previous child instead of stacking zombies.
    const second = await manager.startLogin("dingtalk");
    expect(second.pending).toBe(true);
    expect(spawned).toHaveLength(2);
    expect(spawned[0]!.kill).toHaveBeenCalledWith("SIGTERM");
    expect(spawned[1]!.kill).not.toHaveBeenCalled();

    // Waiting past loginTimeoutMs kills the abandoned login child automatically.
    await new Promise((r) => setTimeout(r, 90));
    expect(spawned[1]!.kill).toHaveBeenCalledWith("SIGTERM");

    // dispose() also cleans up any active login child immediately.
    await manager.startLogin("dingtalk");
    expect(spawned).toHaveLength(3);
    manager.dispose();
    expect(spawned[2]!.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("preserves lastError across unauthenticated refresh probes and isolates per-app npm prefixes", async () => {
    const dataDir = makeTempDir();
    const homeDir = makeTempDir();
    let authed = false;
    const installCalls: Array<{ file: string; args: readonly string[] }> = [];
    const execFile = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === "npm") {
        installCalls.push({ file, args });
        return { stdout: "", stderr: "" };
      }
      if (file === "which" && args[0] === "gws") {
        return { stdout: "/usr/local/bin/gws\n", stderr: "" };
      }
      if (file === "/usr/local/bin/gws" && args[0] === "--version") {
        return { stdout: "0.9.1\n", stderr: "" };
      }
      if (file === "/usr/local/bin/gws" && args[0] === "auth" && args[1] === "status") {
        return {
          stdout: JSON.stringify(
            authed ? { loggedIn: true, email: "a@example.com" } : { auth_method: "none" },
          ),
          stderr: "",
        };
      }
      throw new Error(`unexpected ${file} ${args.join(" ")}`);
    });

    const manager = new LoomAppCliManager({
      dataDir,
      homeDir,
      execFile,
    });
    await manager.install("feishu").catch(() => undefined);
    expect(installCalls[0]?.args).toContain(
      path.resolve(dataDir, "loom-engine", "app-clis", "npm", "feishu"),
    );

    const failedChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn(),
    });
    const managerWithFailedLogin = new LoomAppCliManager({
      dataDir,
      homeDir,
      execFile,
      spawn: () => {
        queueMicrotask(() => {
          failedChild.stderr.emit("data", "access_denied");
          failedChild.emit("exit", 1);
        });
        return failedChild as never;
      },
    });
    await expect(managerWithFailedLogin.startLogin("google-workspace")).rejects.toThrow();

    // Polling refresh while still unauthenticated must keep lastError intact for the UI.
    const stillFailed = await managerWithFailedLogin.getStatus("google-workspace", {
      refresh: true,
    });
    expect(stillFailed.authenticated).toBe(false);
    expect(stillFailed.lastError).toBeTruthy();

    // Once authenticated, refresh clears lastError.
    authed = true;
    const recovered = await managerWithFailedLogin.getStatus("google-workspace", { refresh: true });
    expect(recovered.authenticated).toBe(true);
    expect(recovered.lastError).toBeNull();
  });
});
