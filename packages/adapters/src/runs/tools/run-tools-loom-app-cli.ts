import { isExecutableBrowserCliId, LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import { redactSecrets } from "@designpod/core";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

async function loomAppCli(ctx: RunContext, call: ToolCall) {
  if (!ctx.deps.dataDir) {
    return call.finish({
      ok: false,
      error: "Loom data directory is not configured in this runtime.",
    });
  }

  const rawApp = typeof call.args.app === "string" ? call.args.app.trim().toLowerCase() : "";
  if (!isExecutableBrowserCliId(rawApp)) {
    return call.finish({
      ok: false,
      error:
        'app must be one of "feishu", "dingtalk", or "google-workspace". Call find_tool or connect_app for other integrations.',
    });
  }

  if (!Array.isArray(call.args.args) || call.args.args.length === 0) {
    return call.finish({
      ok: false,
      error: "args must be a non-empty array of CLI arguments.",
    });
  }

  const cliArgs = call.args.args.map((entry) =>
    typeof entry === "string" ? entry : String(entry),
  );
  const confirmWrite = call.args.confirm_write === true;
  const timeoutMs =
    typeof call.args.timeout_ms === "number" && Number.isFinite(call.args.timeout_ms)
      ? call.args.timeout_ms
      : undefined;

  const manager = new LoomAppCliManager({ dataDir: ctx.deps.dataDir });
  const result = await manager.runCommand(rawApp, cliArgs, {
    allowWrite: confirmWrite,
    timeoutMs,
  });

  return call.finish({
    app: rawApp,
    ok: result.ok,
    exitCode: result.exitCode,
    stdout: redactSecrets(result.stdout, ctx.secrets),
    stderr: redactSecrets(result.stderr, ctx.secrets),
    truncated: result.truncated,
    ...(result.binary ? { binary: result.binary } : {}),
    ...(result.needsConnect ? { needsConnect: true } : {}),
    ...(result.needsConfirmation ? { needsConfirmation: true } : {}),
    ...(result.error ? { error: redactSecrets(result.error, ctx.secrets) } : {}),
  });
}

export const loomAppCliToolHandlers: ToolHandlers = {
  loom_app_cli: loomAppCli,
};
