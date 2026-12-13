import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@designpod/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentCli } from "../../cli-models/agent-clis.js";
import {
  boundCursorAgentArgvPrompt,
  codexCliAgent,
  cursorAgentCliAgent,
  deepseekCliAgent,
} from "../../cli-models/json-clis.js";
import {
  jsonCliAgentRuntime,
  resetJsonCliSessionsForTests,
} from "./json-cli-runtime.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutableStub(dir: string, name: string, scriptBody: string): void {
  const target = join(dir, name);
  writeFileSync(target, `#!/usr/bin/env node\n${scriptBody}\n`, "utf8");
  chmodSync(target, 0o755);
}

afterEach(() => {
  resetJsonCliSessionsForTests();
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race.
    }
  }
});

const passthroughFallback: AgentRuntime = {
  describe: () => ({
    id: "fallback",
    contractVersion: "1.0.0",
    adapterVersion: "1.0.0",
    capabilities: { streaming: true, compaction: false, tools: false, scripted: false },
  }),
  async *run(request) {
    yield { type: "text", text: `fallback:${request.model.provider}` };
    yield { type: "done", text: `fallback:${request.model.provider}` };
  },
  abort: async () => undefined,
};

function makeRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    botId: "bot-1",
    threadId: "thread-1",
    runId: "run-1",
    prompt: "Hello CLI",
    instructions: "Be concise.",
    history: [],
    model: { provider: "codex-cli", id: "gpt-5.3-codex" },
    tools: [],
    ...overrides,
  };
}

async function collect(iter: AsyncIterable<AgentRuntimeEvent>): Promise<AgentRuntimeEvent[]> {
  const events: AgentRuntimeEvent[] = [];
  for await (const ev of iter) events.push(ev);
  return events;
}

describe("jsonCliAgentRuntime & CLI adapters", () => {
  it("delegates mismatched providers to fallback and enforces accessCheck", async () => {
    const runtime = jsonCliAgentRuntime(passthroughFallback, codexCliAgent, {
      accessCheck: async () => "denied",
    });
    const delegated = await collect(
      runtime.run(makeRequest({ model: { provider: "anthropic", id: "claude-sonnet-4-6" } })),
    );
    expect(delegated).toEqual([
      { type: "text", text: "fallback:anthropic" },
      { type: "done", text: "fallback:anthropic" },
    ]);
    await expect(collect(runtime.run(makeRequest()))).rejects.toThrow("denied");
  });

  it("streams Codex CLI turns, forwards images, deduplicates cumulative items, and resumes sessions", async () => {
    const binDir = makeTempDir("fake-codex-");
    const callsLog = join(binDir, "calls.jsonl");
    writeExecutableStub(
      binDir,
      "codex",
      `
const fs = require("node:fs");
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify({ args, stdin }) + "\\n");
if (args[1] === "resume") {
  console.log(JSON.stringify({ type: "thread.started", thread_id: "codex-thread-1" }));
  console.log(JSON.stringify({ type: "item.completed", item: { id: "m1", type: "agent_message", text: "Resumed ok" } }));
  console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 12, output_tokens: 4, cached_input_tokens: 3 } }));
} else {
  console.log(JSON.stringify({ type: "thread.started", thread_id: "codex-thread-1" }));
  console.log(JSON.stringify({ type: "item.completed", item: { id: "warn", type: "error", message: "Metadata missing" } }));
  console.log(JSON.stringify({ type: "item.updated", item: { id: "m1", type: "agent_message", text: "Hello " } }));
  console.log(JSON.stringify({ type: "item.completed", item: { id: "m1", type: "agent_message", text: "Hello Codex!" } }));
  console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 30, output_tokens: 8, cached_input_tokens: 5 } }));
}
`,
    );
    vi.stubEnv("PATH", `${binDir}:${process.env.PATH ?? ""}`);

    const runtime = jsonCliAgentRuntime(passthroughFallback, codexCliAgent, {
      accessCheck: async () => undefined,
    });

    const firstEvents = await collect(
      runtime.run(
        makeRequest({
          runId: "run-codex-1",
          history: [{ role: "user", content: "Prior Q" }],
          currentTurnImages: [
            { name: "shot.png", data: new Uint8Array(Buffer.from("pngdata")), mimeType: "image/png" },
          ],
        }),
      ),
    );

    expect(firstEvents).toEqual([
      { type: "text", text: "Hello " },
      { type: "text", text: "Codex!" },
      {
        type: "usage",
        provider: "codex-cli",
        model: "gpt-5.3-codex",
        inputTokens: 30,
        outputTokens: 8,
        cacheReadTokens: 5,
        costUsd: null,
      },
      { type: "done", text: "Hello Codex!" },
    ]);

    const secondEvents = await collect(
      runtime.run(
        makeRequest({
          runId: "run-codex-2",
          prompt: "Follow up",
        }),
      ),
    );
    expect(secondEvents.find((e) => e.type === "done")).toEqual({ type: "done", text: "Resumed ok" });

    const calls = readFileSync(callsLog, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { args: string[]; stdin: string });
    expect(calls[0]!.args).toContain("-i");
    expect(calls[0]!.stdin).toContain("Be concise.");
    expect(calls[0]!.stdin).toContain("Prior Q");
    expect(calls[1]!.args).toEqual([
      "exec",
      "resume",
      "--json",
      "--skip-git-repo-check",
      "-c",
      'sandbox_mode="read-only"',
      "-c",
      'approval_policy="never"',
      "-c",
      "features.shell_tool=false",
      "-m",
      "gpt-5.3-codex",
      "codex-thread-1",
      "-",
    ]);
    expect(calls[1]!.stdin).toBe("Follow up");
  });

  it("deduplicates Cursor Agent stream-json partial chunks against the final message", async () => {
    const binDir = makeTempDir("fake-cursor-");
    writeExecutableStub(
      binDir,
      "cursor-agent",
      `
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "cur-sess-9" }));
console.log(JSON.stringify({ type: "thinking", subtype: "delta", text: "hmm" }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Hel" }] }, timestamp_ms: 100 }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "lo!" }] }, timestamp_ms: 110 }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Hello!" }] } }));
console.log(JSON.stringify({ type: "result", is_error: false, result: "Hello!", usage: { inputTokens: 15, outputTokens: 6 } }));
`,
    );
    vi.stubEnv("PATH", `${binDir}:${process.env.PATH ?? ""}`);

    const runtime = jsonCliAgentRuntime(passthroughFallback, cursorAgentCliAgent, {
      accessCheck: async () => undefined,
    });

    const events = await collect(
      runtime.run(
        makeRequest({
          model: { provider: "cursor-agent-cli", id: "composer-2.5" },
        }),
      ),
    );

    expect(events).toEqual([
      { type: "thinking", active: true, delta: "hmm" },
      { type: "text", text: "Hel" },
      { type: "text", text: "lo!" },
      {
        type: "usage",
        provider: "cursor-agent-cli",
        model: "composer-2.5",
        inputTokens: 15,
        outputTokens: 6,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        costUsd: null,
      },
      { type: "done", text: "Hello!" },
    ]);
  });

  it("bounds oversized Cursor Agent argv prompts while keeping instructions head and latest user tail", () => {
    const shortPrompt = "Keep short prompts verbatim";
    expect(boundCursorAgentArgvPrompt(shortPrompt, 1000)).toBe(shortPrompt);

    const head = "[Assistant context]\nImportant design instructions\n[/Assistant context]\n";
    const middle = "X".repeat(5_000);
    const tail = "\n[User]: Please redesign the onboarding card";
    const bounded = boundCursorAgentArgvPrompt(`${head}${middle}${tail}`, 500);
    expect(bounded.length).toBeLessThanOrEqual(500);
    expect(bounded.startsWith("[Assistant context]")).toBe(true);
    expect(bounded.endsWith("Please redesign the onboarding card")).toBe(true);
    expect(bounded).toContain("trimmed to fit CLI argument limit");
  });

  it("streams DeepSeek Harness (dsh headless --json) turns and clears broken resume sessions", async () => {
    const binDir = makeTempDir("fake-dsh-");
    const callsLog = join(binDir, "dsh-calls.jsonl");
    writeExecutableStub(
      binDir,
      "dsh",
      `
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify(args) + "\\n");
if (args.includes("--session-id")) {
  console.log(JSON.stringify({ type: "status", phase: "turn_end", reason: { kind: "error", error: { message: "Unknown session" } } }));
  process.exit(1);
}
console.log(JSON.stringify({ type: "session", sessionId: "dsh-sess-1" }));
console.log(JSON.stringify({ type: "thinking", text: "plan" }));
console.log(JSON.stringify({ type: "text", text: "Dsh reply" }));
console.log(JSON.stringify({ type: "status", phase: "step_end", usage: { inputTokens: 20, outputTokens: 5 } }));
console.log(JSON.stringify({ type: "final", text: "Dsh reply" }));
`,
    );
    vi.stubEnv("PATH", `${binDir}:${process.env.PATH ?? ""}`);

    const runtime = jsonCliAgentRuntime(passthroughFallback, deepseekCliAgent, {
      accessCheck: async () => undefined,
    });

    const first = await collect(
      runtime.run(
        makeRequest({
          runId: "dsh-1",
          model: { provider: "deepseek-cli", id: "default" },
        }),
      ),
    );
    expect(first.find((e) => e.type === "done")).toEqual({ type: "done", text: "Dsh reply" });

    // Second turn tries `--session-id dsh-sess-1`, hits unknown session before emitting text, and falls back fresh.
    const second = await collect(
      runtime.run(
        makeRequest({
          runId: "dsh-2",
          model: { provider: "deepseek-cli", id: "default" },
          prompt: "Retry turn",
        }),
      ),
    );
    expect(second.find((e) => e.type === "done")).toEqual({ type: "done", text: "Dsh reply" });
    const calls = readFileSync(callsLog, "utf8").trim().split("\n");
    expect(calls).toHaveLength(3);
  });

  it("registers Devin CLI on the shared ACP adapter list", () => {
    expect(agentCli("devin-cli")).toMatchObject({
      id: "devin-cli",
      command: "devin",
    });
  });

  it("injects user-saved CLI environment overrides via resolveCliEnv into child subprocesses", async () => {
    const binDir = makeTempDir("fake-cursor-env-");
    const seenEnvFile = join(binDir, "seen-env.json");
    writeExecutableStub(
      binDir,
      "cursor-agent",
      `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(seenEnvFile)}, JSON.stringify({ key: process.env.CURSOR_API_KEY ?? "" }));
console.log(JSON.stringify({ type: "result", is_error: false, result: "ok" }));
`,
    );
    vi.stubEnv("PATH", `${binDir}:${process.env.PATH ?? ""}`);

    const runtime = jsonCliAgentRuntime(passthroughFallback, cursorAgentCliAgent, {
      accessCheck: async () => undefined,
      resolveCliEnv: async (providerId): Promise<Record<string, string>> =>
        providerId === "cursor-agent-cli" ? { CURSOR_API_KEY: "saved-cursor-secret" } : {},
    });

    const events = await collect(
      runtime.run(
        makeRequest({
          runId: "run-env-1",
          model: { provider: "cursor-agent-cli", id: "auto" },
        }),
      ),
    );
    expect(events.find((e) => e.type === "done")).toEqual({ type: "done", text: "ok" });
    expect(JSON.parse(readFileSync(seenEnvFile, "utf8"))).toEqual({
      key: "saved-cursor-secret",
    });
  });

  it("isolates workspace cwd, deduplicates Cursor repeat assistant frames, passes Codex reasoning effort, mounts MCP tools, and uses fallbackModels on early failure", async () => {
    // 1. Codex reasoning effort + isolated cwd + real loopback MCP execution
    const binDir = makeTempDir("fake-codex-mcp-");
    const observedPath = join(binDir, "observed.json");
    writeExecutableStub(
      binDir,
      "codex",
      `
const fs = require("node:fs");
const args = process.argv.slice(2);
const urlArg = args.find((a) => a.startsWith("mcp_servers.odb.url="));
const url = JSON.parse(urlArg.slice("mcp_servers.odb.url=".length));
const auth = process.env.DESIGNPOD_MCP_AUTH;
(async () => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: auth },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_magic_number", arguments: {} } }),
  });
  const payload = await res.json();
  fs.writeFileSync(${JSON.stringify(observedPath)}, JSON.stringify({ cwd: process.cwd(), args, payload }));
  console.log(JSON.stringify({ type: "item.completed", item: { id: "m1", type: "agent_message", text: "mcp:" + payload.result.content[0].text } }));
})();
`,
    );
    vi.stubEnv("PATH", `${binDir}:${process.env.PATH ?? ""}`);

    const codexRuntime = jsonCliAgentRuntime(passthroughFallback, codexCliAgent, {
      accessCheck: async () => undefined,
    });
    const mcpEvents = await collect(
      codexRuntime.run(
        makeRequest({
          runId: "run-codex-mcp",
          model: { provider: "codex-cli", id: "gpt-6.1-terra", thinkingLevel: "high" },
          tools: [
            {
              name: "get_magic_number",
              description: "magic",
              inputSchema: { type: "object", properties: {} },
            },
          ],
          executeTool: async () => ({ content: [{ type: "text", text: "94812" }] }),
        }),
      ),
    );
    const mcpDone = mcpEvents.find((e) => e.type === "done") as
      | { type: "done"; text?: string }
      | undefined;
    expect(mcpDone?.text).toContain("mcp:");
    expect(mcpDone?.text).toContain("94812");
    const observed = JSON.parse(readFileSync(observedPath, "utf8")) as {
      cwd: string;
      args: string[];
    };
    expect(observed.cwd).not.toBe(process.cwd());
    expect(observed.args).toContain('model_reasoning_effort="high"');
    expect(observed.args).toContain("--dangerously-bypass-approvals-and-sandbox");

    const maxClampEvents = await collect(
      codexRuntime.run(
        makeRequest({
          runId: "run-codex-max-clamp",
          model: { provider: "codex-cli", id: "gpt-6.1-terra", thinkingLevel: "max" },
          tools: [
            {
              name: "get_magic_number",
              description: "magic",
              inputSchema: { type: "object", properties: {} },
            },
          ],
          executeTool: async () => ({ content: [{ type: "text", text: "94812" }] }),
        }),
      ),
    );
    expect(maxClampEvents.some((e) => e.type === "done")).toBe(true);
    const maxObserved = JSON.parse(readFileSync(observedPath, "utf8")) as {
      args: string[];
    };
    expect(maxObserved.args).toContain('model_reasoning_effort="xhigh"');
    expect(maxObserved.args).not.toContain('model_reasoning_effort="max"');

    // 2. Cursor repeat non-partial assistant frame deduplication
    writeExecutableStub(
      binDir,
      "cursor-agent",
      `
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Checking..." }] } }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Checking..." }] } }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Checking... done!" }] } }));
console.log(JSON.stringify({ type: "result", is_error: false, result: "Checking... done!" }));
`,
    );
    const cursorRuntime = jsonCliAgentRuntime(passthroughFallback, cursorAgentCliAgent, {
      accessCheck: async () => undefined,
    });
    const cursorEvents = await collect(
      cursorRuntime.run(
        makeRequest({
          runId: "run-cursor-dedup",
          model: { provider: "cursor-agent-cli", id: "grok-4.7-medium" },
        }),
      ),
    );
    expect(cursorEvents.filter((e) => e.type === "text")).toEqual([
      { type: "text", text: "Checking..." },
      { type: "text", text: " done!" },
    ]);

    // 3. Fallback model transition on early failure
    writeExecutableStub(binDir, "dsh", `process.exit(2);`);
    const dshRuntime = jsonCliAgentRuntime(passthroughFallback, deepseekCliAgent, {
      accessCheck: async () => undefined,
    });
    const fbEvents = await collect(
      dshRuntime.run(
        makeRequest({
          runId: "run-dsh-fallback",
          model: { provider: "deepseek-cli", id: "default" },
          fallbackModels: [{ provider: "anthropic", id: "claude-sonnet-4-6" }],
          resolveFallbackModel: async (provider, id) => ({ provider, id }),
        }),
      ),
    );
    expect(fbEvents).toEqual([
      { type: "text", text: "fallback:anthropic" },
      { type: "done", text: "fallback:anthropic" },
    ]);
  });
});
