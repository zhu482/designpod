import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "loom-app-cli-tool-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function writeFakeLarkCli(dataDir: string, secretToLeak: string): void {
  const binDir = path.join(dataDir, "loom-engine", "app-clis", "bin");
  mkdirSync(binDir, { recursive: true });
  const scriptPath = path.join(binDir, "lark-cli");
  writeFileSync(
    scriptPath,
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "lark-cli version 1.0.92"
  exit 0
fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  echo '{"brand":"feishu","identities":{"user":{"status":"ready","available":true,"userName":"Test","tokenStatus":"valid"}}}'
  exit 0
fi
if [ "$1" = "docs" ] && [ "$2" = "+fetch" ]; then
  echo "# PRD Title token=${secretToLeak}"
  exit 0
fi
if [ "$1" = "im" ] && [ "$2" = "+messages-send" ]; then
  echo "sent:$*"
  exit 0
fi
echo "unknown:$*" >&2
exit 1
`,
    { mode: 0o755 },
  );
  writeFileSync(
    path.join(dataDir, "loom-engine", "app-clis", "state.json"),
    JSON.stringify({
      version: 1,
      apps: {
        feishu: { authenticated: true, accountLabel: "Test" },
      },
    }),
  );
}

async function callLoomAppCli(
  dataDir: string | undefined,
  args: Record<string, unknown>,
  secrets: string[] = [],
) {
  let output: Record<string, unknown> = {};
  const ctx = {
    deps: { dataDir },
    secrets: new Set(secrets),
  } as unknown as RunContext;
  const call: ToolCall = {
    name: "loom_app_cli",
    args,
    finish(result: unknown) {
      output = (result ?? {}) as Record<string, unknown>;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers.loom_app_cli!(ctx, call);
  return output;
}

describe("run-tools-loom-app-cli", () => {
  it("validates app and args inputs cleanly", async () => {
    const dataDir = makeTempDir();
    const badApp = await callLoomAppCli(dataDir, { app: "mastergo", args: ["--help"] });
    expect(badApp.ok).toBe(false);
    expect(String(badApp.error)).toContain('one of "feishu", "dingtalk", or "google-workspace"');

    const emptyArgs = await callLoomAppCli(dataDir, { app: "feishu", args: [] });
    expect(emptyArgs.ok).toBe(false);
    expect(String(emptyArgs.error)).toContain("non-empty array");
  });

  it("executes authenticated feishu read commands, redacts secrets, and gates writes", async () => {
    const dataDir = makeTempDir();
    const secret = "super_secret_token_999";
    writeFakeLarkCli(dataDir, secret);

    const readOut = await callLoomAppCli(
      dataDir,
      { app: "feishu", args: ["docs", "+fetch", "--doc", "dox123"] },
      [secret],
    );
    expect(readOut.ok).toBe(true);
    expect(readOut.exitCode).toBe(0);
    expect(String(readOut.stdout)).toContain("# PRD Title");
    expect(String(readOut.stdout)).not.toContain(secret);

    const blockedWrite = await callLoomAppCli(dataDir, {
      app: "feishu",
      args: ["im", "+messages-send", "--chat-id", "oc_1", "--text", "hi"],
    });
    expect(blockedWrite.ok).toBe(false);
    expect(blockedWrite.needsConfirmation).toBe(true);

    const confirmedWrite = await callLoomAppCli(dataDir, {
      app: "feishu",
      args: ["im", "+messages-send", "--chat-id", "oc_1", "--text", "hi"],
      confirm_write: true,
    });
    expect(confirmedWrite.ok).toBe(true);
    expect(String(confirmedWrite.stdout)).toContain("sent:im +messages-send");
  });
});
