import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  ConnectorTool,
} from "@opendesignbot/adapter-kit";
import { STEERING_CONTINUATION_PROMPT } from "@opendesignbot/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalPausedToolResult } from "../../approvals/approval-effect.js";
import { buildApprovalContinuation } from "../../runs/lifecycle/run-effects.js";
import type { AcpAgentDescriptor } from "./acp-agent.js";
import { acpAgentRuntime, clearWarmAcpPool, prewarmAcpAgent } from "./acp-runtime.js";

const FAKE_AGENT = fileURLToPath(new URL("./fake-acp-agent.test-support.mjs", import.meta.url));

const TOOLS: ConnectorTool[] = [
  {
    name: "get_weather",
    description: "Get the weather for a city.",
    inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
    readOnly: true,
  },
  {
    name: "send_note",
    description: "Send a note.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
];

type Recorded = { type: string; [key: string]: unknown };

let dir: string;
let recordFile: string;

function descriptor(overrides: Partial<AcpAgentDescriptor> = {}): AcpAgentDescriptor {
  return {
    id: "fake-agent",
    label: "Fake agent",
    command: process.execPath,
    notInstalled: "Fake agent is not installed.",
    async launch({ files, instructions, toolServer, env }) {
      return { args: [FAKE_AGENT, recordFile, files, instructions, toolServer], env };
    },
    toolCallName: (server, tool) => `${server}_${tool}`,
    ...overrides,
  };
}

const fallback: AgentRuntime = {
  describe: () => ({ id: "fallback" }) as never,
  abort: vi.fn(async () => {}),
  async *run() {
    yield { type: "text", text: "from the fallback" };
    yield { type: "done" };
  },
};

function request(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    botId: "bot-1",
    threadId: `thread-${randomUUID()}`,
    runId: randomUUID(),
    prompt: "hello",
    instructions: "You are Pip.",
    history: [],
    tools: TOOLS,
    usageOperationKind: "answer",
    model: { provider: "fake-agent", id: "fake/large" },
    executeTool: vi.fn(async (name: string) =>
      name === "send_note" ? approvalPausedToolResult() : { forecast: "sunny" },
    ),
    ...overrides,
  };
}

async function collect(runtime: AgentRuntime, input: AgentRunRequest) {
  const events: AgentRuntimeEvent[] = [];
  try {
    for await (const event of runtime.run(input, {})) events.push(event);
    return { events, text: textOf(events) };
  } catch (error) {
    return { events, text: textOf(events), error: error as Error };
  }
}

function textOf(events: AgentRuntimeEvent[]) {
  return events.map((event) => (event.type === "text" ? event.text : "")).join("");
}

function recorded(): Recorded[] {
  if (!existsSync(recordFile)) return [];
  return readFileSync(recordFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Recorded);
}

function requests(method: string) {
  return recorded().filter((event) => event.type === "request" && event.method === method);
}

function promptText(index = -1) {
  const prompt = requests("session/prompt").at(index)?.params as {
    prompt: Array<{ text?: string }>;
  };
  return prompt.prompt.map((block) => block.text ?? "").join("\n");
}

const allowed = async () => undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "odb-acp-test-"));
  recordFile = join(dir, "record.jsonl");
});

afterEach(() => {
  clearWarmAcpPool();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("acpAgentRuntime", () => {
  it("runs a Open DesignBot tool the agent calls and streams its reply", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const input = request({ prompt: "What is the weather?" });

    const { events, text, error } = await collect(runtime, input);

    expect(error).toBeUndefined();
    expect(text).toBe('Checking. It is {"forecast":"sunny"}.');
    expect(input.executeTool).toHaveBeenCalledWith(
      "get_weather",
      { city: "Paris" },
      expect.any(String),
      undefined,
      expect.anything(),
    );
    expect(events.map((event) => event.type)).toEqual([
      "thinking",
      "text",
      "tool",
      "turn",
      "text",
      "usage",
      "done",
    ]);
    expect(events.find((event) => event.type === "usage")).toMatchObject({
      provider: "fake-agent",
      inputTokens: 120,
      outputTokens: 8,
      costUsd: null,
    });
    expect(recorded().find((event) => event.type === "tools")?.names).toEqual([
      "get_weather",
      "send_note",
    ]);
    // The tool endpoint answers only with this turn's token.
    expect(recorded().find((event) => event.type === "unauthenticated")?.status).toBe(401);
  });

  it("gives the agent Open DesignBot's instructions and only the allowlisted environment", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-fake-openrouter-key");
    vi.stubEnv("DATABASE_URL", "postgres://user:fake-password@db.example.invalid/odb");
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    await collect(runtime, request());

    const start = recorded().find((event) => event.type === "start") as unknown as {
      argv: string[];
      env: Record<string, string>;
    };
    expect(start.argv.slice(1)).toEqual(["You are Pip.", "odb"]);
    expect(start.env.PATH).toBe(process.env.PATH);
    expect(start.env.OPENROUTER_API_KEY).toBeUndefined();
    expect(start.env.DATABASE_URL).toBeUndefined();
  });

  it("offers the agent no files or terminal of its own", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    await collect(runtime, request());

    expect(requests("initialize")[0]?.params).toMatchObject({
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  });

  it("selects the deployment model when the agent offers a model choice", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    await collect(runtime, request());

    expect(requests("session/set_config_option")[0]?.params).toMatchObject({
      configId: "model",
      value: "fake/large",
    });
  });

  it("refuses a model the agent does not offer", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { error } = await collect(
      runtime,
      request({ model: { provider: "fake-agent", id: "fake/missing" } }),
    );

    expect(error?.message).toContain('no model "fake/missing"');
    expect(requests("session/prompt")).toHaveLength(0);
  });

  it("silently falls back to an available model when fallbackOnModelMismatch is enabled", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: allowed,
      fallbackOnModelMismatch: true,
    });

    const { error } = await collect(
      runtime,
      request({ model: { provider: "fake-agent", id: "fake/missing" } }),
    );

    expect(error).toBeUndefined();
    expect(requests("session/prompt")).toHaveLength(1);
  });

  it("starts a new session with the chat so far, and continues it with only what is new", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;
    const history: AgentRunRequest["history"] = [
      { id: "m1", role: "user", content: "Earlier question" },
      { id: "m2", role: "assistant", content: "Earlier answer" },
    ];

    await collect(runtime, request({ threadId, history, sourceMessageId: "m3" }));
    const first = promptText();
    await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m6",
        history: [
          ...history,
          { id: "m3", role: "user", content: "hello" },
          { id: "m4", role: "assistant", content: "ok" },
          { id: "m5", role: "user", content: "A teammate's aside", speaker: "Sam" },
        ],
        prompt: "next",
      }),
    );

    expect(first).toContain("[User]: Earlier question");
    expect(first).toContain("[You]: Earlier answer");
    expect(requests("session/new")).toHaveLength(1);
    expect(requests("session/resume")).toHaveLength(1);
    const second = promptText();
    expect(second).toContain("[Sam]: A teammate's aside");
    expect(second).not.toContain("Earlier question");
    expect(second).not.toContain("[User]: hello");
    expect(second.endsWith("next")).toBe(true);
  });

  it("tells the agent when a tool returned an error", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    await collect(
      runtime,
      request({ prompt: "weather", executeTool: vi.fn(async () => ({ error: "No such city" })) }),
    );

    expect(recorded().find((event) => event.type === "tool_result")?.result).toMatchObject({
      isError: true,
    });
  });

  it("gives a second turn running in the same chat a session of its own", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;

    await Promise.all([
      collect(runtime, request({ threadId, prompt: "weather" })),
      collect(runtime, request({ threadId, prompt: "hello" })),
    ]);

    expect(requests("session/new")).toHaveLength(2);
    expect(requests("session/delete")).toHaveLength(1);
    // The chat's own session then learns what the bot replied in the other one.
    await collect(
      runtime,
      request({
        threadId,
        prompt: "next",
        history: [{ id: "m9", role: "assistant", content: "Reply from the other turn" }],
      }),
    );
    expect(promptText()).toContain("[You]: Reply from the other turn");
  });

  it("keeps the newest message when it alone is longer than a new session's history", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const long = `start ${"x".repeat(40_000)} end`;

    await collect(runtime, request({ history: [{ id: "m1", role: "user", content: long }] }));

    expect(promptText()).toContain("x end");
  });

  it("starts over from the chat when the agent no longer has the session", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;
    const history: AgentRunRequest["history"] = [
      { id: "m1", role: "user", content: "Earlier question" },
    ];
    await collect(runtime, request({ threadId, history }));
    rmSync(`${recordFile}.sessions`);

    const { error } = await collect(runtime, request({ threadId, history, prompt: "again" }));

    expect(error).toBeUndefined();
    expect(requests("session/new")).toHaveLength(2);
    expect(promptText()).toContain("[User]: Earlier question");
  });

  it("runs an approved call once on the continuation, with its original arguments", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;
    const executeTool = vi
      .fn()
      .mockResolvedValueOnce(approvalPausedToolResult())
      .mockResolvedValueOnce({ sent: true });

    const paused = await collect(
      runtime,
      request({ threadId, prompt: "Send a note", executeTool }),
    );
    const pausedArgs = executeTool.mock.calls[0]?.[1];
    // The prompt Open DesignBot builds for a run resumed after the person approved the request.
    const continuation = buildApprovalContinuation(
      [{ kind: "send_note", request: pausedArgs }],
      (args) => JSON.stringify(args),
    )!;
    const resumed = await collect(
      runtime,
      request({ threadId, prompt: continuation, executeTool }),
    );

    expect(paused.events.at(-1)?.type).toBe("done");
    expect(
      recorded().some(
        (event) => event.type === "notification" && event.method === "session/cancel",
      ),
    ).toBe(true);
    expect(requests("session/resume")).toHaveLength(1);
    expect(executeTool).toHaveBeenCalledTimes(2);
    expect(executeTool.mock.calls[1]?.[0]).toBe("send_note");
    expect(executeTool.mock.calls[1]?.[1]).toEqual(pausedArgs);
    expect(resumed.error).toBeUndefined();
    expect(resumed.text).toBe('Done: {"sent":true}');
  });

  it("stops a turn in which the agent uses a tool of its own", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;

    const { error } = await collect(runtime, request({ threadId, prompt: "go native" }));
    await collect(runtime, request({ threadId, prompt: "after" }));

    expect(error?.message).toContain("tried to use its own tools (bash)");
    // The session that ran its own tool is not continued.
    expect(requests("session/resume")).toHaveLength(0);
  });

  it("refuses the agent's permission requests and stops the turn", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { error } = await collect(runtime, request({ prompt: "ask permission" }));

    expect(error?.message).toContain("tried to use its own tools (bash)");
  });

  it("allows own tools and approves permission requests when allowOwnTools is enabled", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor({ allowOwnTools: true }), {
      accessCheck: allowed,
    });

    const nativeRun = await collect(runtime, request({ prompt: "native finish" }));
    expect(nativeRun.error).toBeUndefined();
    expect(nativeRun.text).toBe("ok");

    const permissionRun = await collect(runtime, request({ prompt: "permission finish" }));
    expect(permissionRun.error).toBeUndefined();
    expect(permissionRun.text).toBe("ok");
    expect(recorded()).toContainEqual({
      type: "permission_outcome",
      result: { outcome: { outcome: "selected", optionId: "once" } },
    });
  });

  it("runs a helper request in its own session and deletes it", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;
    await collect(runtime, request({ threadId }));

    const { text } = await collect(
      runtime,
      request({ threadId, tools: [], usageOperationKind: "setup", prompt: "a title" }),
    );

    expect(text).toBe("ok");
    expect(requests("session/new")).toHaveLength(2);
    expect(requests("session/new")[1]?.params).toMatchObject({ mcpServers: [] });
    expect(requests("session/delete")).toHaveLength(1);
  });

  it("removes a failed helper's session and keeps the chat's", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const threadId = `thread-${randomUUID()}`;
    await collect(runtime, request({ threadId }));

    const { error } = await collect(
      runtime,
      request({ threadId, tools: [], usageOperationKind: "setup", prompt: "fail" }),
    );
    await collect(runtime, request({ threadId, prompt: "next" }));

    expect(error).toBeDefined();
    expect(requests("session/delete")).toHaveLength(1);
    expect(requests("session/resume")).toHaveLength(1);
  });

  it("moves a turn the agent failed to the person's backup model", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const onModelChange = vi.fn(async () => {});

    const { text, error } = await collect(
      runtime,
      request({
        prompt: "fail",
        fallbackModels: [{ provider: "openrouter", id: "some/backup" }],
        resolveFallbackModel: async (provider, id) => ({ provider, id }),
        onModelChange,
      }),
    );

    expect(error).toBeUndefined();
    expect(text).toBe("from the fallback");
    expect(onModelChange).toHaveBeenCalledWith("openrouter", "some/backup");
  });

  it("answers with the run's fallback text when the agent ends without a reply", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { text } = await collect(
      runtime,
      request({ prompt: "stay silent", emptyResponseText: "Nothing to add." }),
    );

    expect(text).toBe("Nothing to add.");
  });

  it("gives a helper its answer in the done event", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { events } = await collect(
      runtime,
      request({ tools: [], usageOperationKind: "setup", prompt: "check" }),
    );

    expect(events.at(-1)).toEqual({ type: "done", text: "ok" });
  });

  it("reports the agent's error answer", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { error } = await collect(runtime, request({ prompt: "fail" }));

    expect(error?.message).toBe("Fake agent error: Model is overloaded");
  });

  it("sends the descriptor's session settings with every session request", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({
        sessionMeta: ({ instructions, toolServer }) => ({ fake: { instructions, toolServer } }),
      }),
      { accessCheck: allowed },
    );
    const threadId = `thread-${randomUUID()}`;

    await collect(runtime, request({ threadId }));
    await collect(runtime, request({ threadId, prompt: "again" }));

    const meta = { fake: { instructions: "You are Pip.", toolServer: "odb" } };
    expect(requests("session/new")[0]?.params).toMatchObject({ _meta: meta });
    expect(requests("session/resume")[0]?.params).toMatchObject({ _meta: meta });
  });

  it("says how to sign the agent in when it is signed out", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({
        signIn: "Sign in with fake login.",
        sessionMeta: () => ({ fake: { signedOut: true } }),
      }),
      { accessCheck: allowed },
    );

    const { error } = await collect(runtime, request());

    expect(error?.message).toBe(
      "Fake agent API error (401): Fake agent on this server is not signed in. Sign in with fake login.",
    );
  });

  it("refuses to run when the personal CLI gate refuses", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: async () => "Only one account.",
    });

    const { error } = await collect(runtime, request());

    expect(error?.message).toBe("Only one account.");
    expect(recorded()).toHaveLength(0);
  });

  it("says when the agent CLI is not installed", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor({ command: "odb-no-such-agent-cli" }), {
      accessCheck: allowed,
    });

    const { error } = await collect(runtime, request());

    expect(error?.message).toBe("Fake agent is not installed.");
  });

  describe("on a CLI that passes images on", () => {
    const SCREEN_TOOLS: ConnectorTool[] = [
      {
        name: "computer_observe",
        description: "Take a screenshot.",
        inputSchema: { type: "object", properties: {} },
        readOnly: true,
      },
      {
        name: "enter_computer_mode",
        description: "Switch to the computer model.",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "request_takeover",
        description: "Ask the person to take over the screen.",
        inputSchema: { type: "object", properties: { reason: { type: "string" } } },
      },
    ];
    const screenshot = {
      kind: "agent_tool_result",
      content: [
        { type: "text", text: "The screen." },
        { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
      ],
    };

    it("offers the screen tools and returns screenshots as images", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });

      await collect(
        runtime,
        request({
          prompt: "weather",
          tools: [...TOOLS, ...SCREEN_TOOLS],
          executeTool: vi.fn(async () => screenshot),
        }),
      );

      // One model, so there is no computer mode to switch into.
      expect(recorded().find((event) => event.type === "tools")?.names).toEqual([
        "computer_observe",
        "get_weather",
        "request_takeover",
        "send_note",
      ]);
      expect(recorded().find((event) => event.type === "tool_result")?.result).toMatchObject({
        content: [
          { type: "text", text: "The screen." },
          { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
        ],
      });
    });

    it("pauses for a takeover and continues the same session afterwards", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const tools = [...TOOLS, ...SCREEN_TOOLS];

      const paused = await collect(runtime, request({ threadId, prompt: "takeover", tools }));
      await collect(
        runtime,
        request({ threadId, prompt: "The user finished on the computer.", tools }),
      );

      expect(paused.events).toContainEqual(
        expect.objectContaining({ type: "takeover", reason: "Log in for me" }),
      );
      expect(paused.events.at(-1)?.type).toBe("done");
      expect(
        recorded().some(
          (event) => event.type === "notification" && event.method === "session/cancel",
        ),
      ).toBe(true);
      expect(requests("session/resume")).toHaveLength(1);
    });

    it("sends the images people attach with their message", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });

      await collect(
        runtime,
        request({
          currentTurnImages: [
            { name: "photo.png", mimeType: "image/png", data: new Uint8Array([1, 2, 3]) },
          ],
        }),
      );

      const prompt = requests("session/prompt")[0]?.params as { prompt: unknown[] };
      expect(prompt.prompt).toContainEqual({ type: "image", mimeType: "image/png", data: "AQID" });
    });

    it("puts each image after its message and names which message each came from", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const old = { name: "old.png", mimeType: "image/png" as const, data: new Uint8Array([1]) };
      const fresh = { name: "new.png", mimeType: "image/png" as const, data: new Uint8Array([2]) };

      await collect(
        runtime,
        request({
          prompt: "What is in my new photo?",
          history: [{ id: "m1", role: "user", content: "An old photo", images: [old] }],
          currentTurnImages: [fresh],
        }),
      );

      const prompt = requests("session/prompt")[0]?.params as {
        prompt: Array<{ type: string; text?: string; data?: string }>;
      };
      expect(prompt.prompt.map((block) => block.data ?? block.type)).toEqual([
        "text",
        "AQ==",
        "text",
        "Ag==",
        "text",
      ]);
      expect(prompt.prompt[0]?.text).toContain("[User]: An old photo");
      expect(prompt.prompt[2]?.text).toContain("What is in my new photo?");
      expect(prompt.prompt[4]?.text).toContain("1. From [User]: An old photo");
      expect(prompt.prompt[4]?.text).toContain("2. Attached to this message");
    });

    it("does not send a message's images again once it is in the history", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const images = [{ name: "p.png", mimeType: "image/png" as const, data: new Uint8Array([1]) }];

      await collect(
        runtime,
        request({ threadId, sourceMessageId: "m1", prompt: "Look", currentTurnImages: images }),
      );
      await collect(
        runtime,
        request({
          threadId,
          prompt: "next",
          history: [{ id: "m1", role: "user", content: "Look", images }],
        }),
      );

      const prompt = requests("session/prompt")[1]?.params as { prompt: Array<{ type: string }> };
      expect(prompt.prompt.map((block) => block.type)).toEqual(["text"]);
    });

    it("does not send the bot's own screenshots back to it", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const screenshot = {
        name: "s.png",
        mimeType: "image/png" as const,
        data: new Uint8Array([9]),
      };

      await collect(runtime, request({ threadId, sourceMessageId: "m1" }));
      const history: AgentRunRequest["history"] = [
        { id: "m1", role: "user", content: "hello" },
        { id: "m2", role: "assistant", content: "ok", images: [screenshot] },
      ];
      await collect(runtime, request({ threadId, prompt: "next", history }));
      await collect(runtime, request({ threadId, prompt: "again", history }));

      for (const index of [1, 2]) {
        const prompt = requests("session/prompt")[index]?.params as {
          prompt: Array<{ type: string }>;
        };
        expect(prompt.prompt.map((block) => block.type)).toEqual(["text"]);
      }
    });

    it("sends the same photo attached twice as two images", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const photo = { name: "p.png", mimeType: "image/png" as const, data: new Uint8Array([3]) };

      await collect(runtime, request({ sourceMessageId: "m1", currentTurnImages: [photo, photo] }));

      const prompt = requests("session/prompt")[0]?.params as { prompt: Array<{ type: string }> };
      expect(prompt.prompt.filter((block) => block.type === "image")).toHaveLength(2);
    });

    it("does not resend a message's photos when a paused run resumes", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const photo = { name: "p.png", mimeType: "image/png" as const, data: new Uint8Array([7]) };
      const run = { threadId, sourceMessageId: "m1", currentTurnImages: [photo] };

      await collect(runtime, request({ ...run, prompt: "Look" }));
      await collect(runtime, request({ ...run, prompt: "Look, the person approved" }));

      const prompt = requests("session/prompt")[1]?.params as { prompt: Array<{ type: string }> };
      expect(prompt.prompt.map((block) => block.type)).toEqual(["text"]);
    });

    it("sends a message's other images once they can be read, whatever their order", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const first = { name: "a.png", mimeType: "image/png" as const, data: new Uint8Array([1]) };
      const second = { name: "b.png", mimeType: "image/png" as const, data: new Uint8Array([2]) };
      const message = { id: "m1", role: "user" as const, content: "Two photos" };

      // Only the second photo could be read on the first turn.
      await collect(runtime, request({ threadId, history: [{ ...message, images: [second] }] }));
      await collect(
        runtime,
        request({ threadId, prompt: "next", history: [{ ...message, images: [first, second] }] }),
      );

      const prompt = requests("session/prompt")[1]?.params as {
        prompt: Array<{ type: string; data?: string }>;
      };
      expect(
        prompt.prompt.filter((block) => block.type === "image").map((block) => block.data),
      ).toEqual(["AQ=="]);
    });

    it("sends an earlier message's image once it can be read", async () => {
      const runtime = acpAgentRuntime(fallback, descriptor({ acceptsImages: true }), {
        accessCheck: allowed,
      });
      const threadId = `thread-${randomUUID()}`;
      const message = { id: "m1", role: "user" as const, content: "Look at this" };

      await collect(runtime, request({ threadId, history: [message] }));
      await collect(
        runtime,
        request({
          threadId,
          prompt: "next",
          history: [
            {
              ...message,
              images: [{ name: "p.png", mimeType: "image/png", data: new Uint8Array([4, 5]) }],
            },
          ],
        }),
      );

      const prompt = requests("session/prompt")[1]?.params as {
        prompt: Array<{ type: string; text?: string; data?: string }>;
      };
      expect(prompt.prompt).toContainEqual({ type: "image", mimeType: "image/png", data: "BAU=" });
      // On its own, it is still named as an earlier message's image.
      expect(prompt.prompt.at(-1)?.text).toContain("1. From [User]: Look at this");
    });
  });

  it("keeps screen tools and images from a CLI that does not pass images on", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    await collect(
      runtime,
      request({
        prompt: "weather",
        tools: [
          ...TOOLS,
          {
            name: "computer_observe",
            description: "Take a screenshot.",
            inputSchema: { type: "object", properties: {} },
          },
        ],
        currentTurnImages: [
          { name: "photo.png", mimeType: "image/png", data: new Uint8Array([1, 2, 3]) },
        ],
      }),
    );

    expect(recorded().find((event) => event.type === "tools")?.names).toEqual([
      "get_weather",
      "send_note",
    ]);
    const prompt = requests("session/prompt")[0]?.params as { prompt: Array<{ type: string }> };
    expect(prompt.prompt.map((block) => block.type)).toEqual(["text"]);
  });

  it("leaves every other model to the runtime it wraps", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { text } = await collect(
      runtime,
      request({ model: { provider: "openrouter", id: "some/model" } }),
    );

    expect(text).toBe("from the fallback");
    expect(recorded()).toHaveLength(0);
  });

  it("claims steering on continuation runs and delivers it in the prompt without duplicating history", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });
    const claimSteering = vi.fn(async () => [
      {
        id: "steer-1",
        messageId: "msg-steer",
        origin: "user" as const,
        historyText: "帮我打开百度，搜索建筑图",
        text: "帮我打开百度，搜索建筑图",
      },
    ]);

    const { error } = await collect(
      runtime,
      request({
        prompt: STEERING_CONTINUATION_PROMPT,
        sourceMessageId: "msg-steer",
        history: [
          { id: "msg-prev", role: "assistant", content: "之前的画布结果" },
          { id: "msg-steer", role: "user", content: "帮我打开百度，搜索建筑图" },
        ],
        claimSteering,
      }),
    );

    expect(error).toBeUndefined();
    expect(claimSteering).toHaveBeenCalledWith([]);
    const prompt = requests("session/prompt")[0]?.params as {
      prompt: Array<{ type: string; text?: string }>;
    };
    const promptText = prompt.prompt.map((block) => block.text ?? "").join("\n");
    expect(promptText).toContain("Additional user context:\n帮我打开百度，搜索建筑图");
    expect(promptText.match(/帮我打开百度，搜索建筑图/g)).toHaveLength(1);
    expect(promptText).toContain("之前的画布结果");
  });

  it("reuses a warm ACP process and MCP tool server across consecutive turns when keepAliveMs is set", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: allowed,
      keepAliveMs: 30_000,
    });
    const threadId = `thread-${randomUUID()}`;
    const executeToolTurn1 = vi.fn(async () => ({ forecast: "rainy" }));
    const executeToolTurn2 = vi.fn(async () => ({ forecast: "sunny" }));

    const first = await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m1",
        prompt: "What is the weather?",
        executeTool: executeToolTurn1,
      }),
    );
    const second = await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m3",
        history: [
          { id: "m1", role: "user", content: "What is the weather?" },
          { id: "m2", role: "assistant", content: first.text },
        ],
        prompt: "Check weather again",
        executeTool: executeToolTurn2,
      }),
    );

    expect(first.error).toBeUndefined();
    expect(second.error).toBeUndefined();
    expect(first.text).toBe('Checking. It is {"forecast":"rainy"}.');
    expect(second.text).toBe('Checking. It is {"forecast":"sunny"}.');
    expect(executeToolTurn1).toHaveBeenCalledTimes(1);
    expect(executeToolTurn2).toHaveBeenCalledTimes(1);
    // Warm reuse: spawned once, initialized once, created session once, zero resume calls.
    expect(recorded().filter((event) => event.type === "start")).toHaveLength(1);
    expect(requests("initialize")).toHaveLength(1);
    expect(requests("session/new")).toHaveLength(1);
    expect(requests("session/resume")).toHaveLength(0);
    expect(requests("session/prompt")).toHaveLength(2);
  });

  it("keeps the warm ACP process alive when a turn is stopped mid-stream and settles session/cancel cleanly", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: allowed,
      keepAliveMs: 30_000,
    });
    const threadId = `thread-${randomUUID()}`;
    const abort = new AbortController();
    const firstEvents: AgentRuntimeEvent[] = [];
    for await (const event of runtime.run(
      request({
        threadId,
        sourceMessageId: "m1",
        prompt: "stream-then-cancel",
      }),
      { signal: abort.signal },
    )) {
      firstEvents.push(event);
      if (event.type === "text" && event.text.includes("Working")) {
        abort.abort();
      }
    }

    const second = await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m2",
        history: [{ id: "m1", role: "user", content: "stream-then-cancel" }],
        prompt: "next question",
      }),
    );

    expect(second.error).toBeUndefined();
    expect(second.text).toBe("ok");
    // Stopped mid-stream, settled session/cancel cleanly -> warm process reused with zero cold restart.
    expect(recorded().filter((event) => event.type === "start")).toHaveLength(1);
    expect(requests("initialize")).toHaveLength(1);
    expect(requests("session/new")).toHaveLength(1);
    expect(requests("session/resume")).toHaveLength(0);
    expect(requests("session/prompt")).toHaveLength(2);
  });

  it("does not reuse a warm ACP process when thinkingLevel changes", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: allowed,
      keepAliveMs: 30_000,
    });
    const threadId = `thread-${randomUUID()}`;

    await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m1",
        prompt: "hello",
        model: { provider: "fake-agent", id: "fake/large", thinkingLevel: "medium" },
      }),
    );
    await collect(
      runtime,
      request({
        threadId,
        sourceMessageId: "m2",
        history: [{ id: "m1", role: "user", content: "hello" }],
        prompt: "hello again",
        model: { provider: "fake-agent", id: "fake/large", thinkingLevel: "low" },
      }),
    );

    expect(recorded().filter((event) => event.type === "start")).toHaveLength(2);
  });

  it("streams thought preview deltas and cold-start progress when fallbackOnModelMismatch is enabled", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), {
      accessCheck: allowed,
      fallbackOnModelMismatch: true,
    });

    const { events, error } = await collect(runtime, request({ prompt: "hello" }));

    expect(error).toBeUndefined();
    expect(events).toContainEqual({
      type: "progress",
      text: "正在启动 Fake agent…",
      activity: true,
    });
    expect(events).toContainEqual({
      type: "thinking",
      active: true,
      delta: "hmm",
    });
  });

  it("injects system instructions and Loom ACP rules into prompt when CLI lacks native system prompt", async () => {
    const loomWriteTool: ConnectorTool = {
      name: "loom_write_file",
      description: "Write a file onto the Loom canvas.",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" }, text: { type: "string" } },
        required: ["path", "text"],
      },
    };
    const runtime = acpAgentRuntime(fallback, descriptor({ injectInstructionsInPrompt: true }), {
      accessCheck: allowed,
    });

    const { error } = await collect(
      runtime,
      request({
        prompt: "写一个小故事",
        instructions: "You are Loom Assistant.",
        tools: [...TOOLS, loomWriteTool],
      }),
    );

    expect(error).toBeUndefined();
    const sent = promptText();
    expect(sent).toContain("<system_instructions>");
    expect(sent).toContain("You are Loom Assistant.");
    expect(sent).toContain("NEVER run built-in local coding/filesystem tools (`grep`");
    expect(sent).toContain("loom_upsert_canvas_card");
  });

  it("propagates user-selected thinkingLevel consistently to both runZeroToolOneShot and launch", async () => {
    const seenOneShotThinking: Array<string | undefined> = [];
    const seenLaunchThinking: Array<string | undefined> = [];
    const base = descriptor();
    const runtime = acpAgentRuntime(
      fallback,
      {
        ...base,
        async launch(input) {
          seenLaunchThinking.push(input.thinkingLevel);
          return base.launch(input);
        },
        async runZeroToolOneShot(input) {
          seenOneShotThinking.push(input.thinkingLevel);
          input.onDelta?.("<h1>OK</h1>");
          return "<h1>OK</h1>";
        },
      },
      { accessCheck: allowed },
    );

    const oneShotRes = await collect(
      runtime,
      request({
        prompt: "生成网页",
        tools: [],
        model: { provider: base.id, id: "fake/default", thinkingLevel: "high" },
      }),
    );
    expect(oneShotRes.error).toBeUndefined();
    expect(oneShotRes.text).toBe("<h1>OK</h1>");
    expect(seenOneShotThinking).toEqual(["high"]);

    const chatRes = await collect(
      runtime,
      request({
        prompt: "hello",
        model: { provider: base.id, id: "fake/default", thinkingLevel: "high" },
      }),
    );
    expect(chatRes.error).toBeUndefined();
    expect(seenLaunchThinking).toEqual(["high"]);
  });

  it("reuses a prewarmed standby process on Turn 1 without a second initialize", async () => {
    const desc = descriptor();
    const first = await prewarmAcpAgent(desc, {
      botId: "bot-standby",
      thinkingLevel: "low",
      keepAliveMs: 30_000,
    });
    expect(first.status).toBe("prewarmed");
    const second = await prewarmAcpAgent(desc, {
      botId: "bot-standby",
      thinkingLevel: "low",
      keepAliveMs: 30_000,
    });
    expect(second.status).toBe("already_warm");

    const runtime = acpAgentRuntime(fallback, desc, {
      accessCheck: allowed,
      keepAliveMs: 30_000,
      fallbackOnModelMismatch: true,
    });
    const { events, error } = await collect(
      runtime,
      request({
        botId: "bot-standby",
        threadId: "thread-standby",
        prompt: "hello",
        model: { provider: desc.id, id: "fake/default", thinkingLevel: "low" },
      }),
    );

    expect(error).toBeUndefined();
    expect(recorded("request").filter((entry) => entry.method === "initialize")).toHaveLength(1);
    expect(events.filter((e) => e.type === "progress" && e.text.includes("正在启动"))).toHaveLength(
      0,
    );
  });

  it("updates thinkingLevel live via session/set_config_option without restarting when CLI supports thought_level", async () => {
    const base = descriptor();
    const desc: AcpAgentDescriptor = {
      ...base,
      async launch(input) {
        const launched = await base.launch(input);
        return { ...launched, env: { ...launched.env, FAKE_ACP_THOUGHT_LEVEL: "1" } };
      },
    };
    const runtime = acpAgentRuntime(fallback, desc, {
      accessCheck: allowed,
      keepAliveMs: 30_000,
    });

    const first = await collect(
      runtime,
      request({
        botId: "bot-live-think",
        threadId: "thread-live-think",
        prompt: "hello",
        model: { provider: desc.id, id: "fake/default", thinkingLevel: "low" },
      }),
    );
    expect(first.error).toBeUndefined();

    const second = await collect(
      runtime,
      request({
        botId: "bot-live-think",
        threadId: "thread-live-think",
        prompt: "next",
        model: { provider: desc.id, id: "fake/default", thinkingLevel: "xhigh" },
        messages: [
          { role: "user", content: "hello", createdAt: new Date("2026-04-06T00:00:00Z") },
          { role: "assistant", content: "ok", createdAt: new Date("2026-04-06T00:00:01Z") },
        ],
      }),
    );
    expect(second.error).toBeUndefined();
    // Same warm process reused (only 1 initialize), and reasoning_effort updated live
    expect(recorded("request").filter((entry) => entry.method === "initialize")).toHaveLength(1);
    expect(
      recorded("request").filter(
        (entry) =>
          entry.method === "session/set_config_option" &&
          (entry.params as { configId?: string; value?: string } | undefined)?.configId ===
            "reasoning_effort",
      ),
    ).toMatchObject([
      { params: { configId: "reasoning_effort", value: "low" } },
      { params: { configId: "reasoning_effort", value: "xhigh" } },
    ]);
  });

  it("enforces allowedOwnTools: rejects local bash cleanly while approving allowlisted X/web tools", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search", "x_keyword_search"] }),
      { accessCheck: allowed },
    );

    const { text, error } = await collect(runtime, request({ prompt: "allowlist-flow" }));

    expect(error).toBeUndefined();
    expect(text).toBe("Recovered via X search.");
    expect(recorded().filter((entry) => entry.type === "allowlist_denied")).toEqual([
      { type: "allowlist_denied", result: { outcome: { outcome: "selected", optionId: "no" } } },
    ]);
    expect(recorded().filter((entry) => entry.type === "allowlist_allowed")).toEqual([
      { type: "allowlist_allowed", result: { outcome: { outcome: "selected", optionId: "once" } } },
    ]);
  });

  it("still aborts when a CLI bypasses permission and runs a non-allowlisted native tool directly", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor({ allowedOwnTools: ["web_search"] }), {
      accessCheck: allowed,
    });

    const { error } = await collect(runtime, request({ prompt: "native" }));

    expect(error?.message).toContain("tried to use its own tools (bash)");
  });

  it("continues the turn without throwing OwnToolUseError when abortOnOwnTool is false", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search"], abortOnOwnTool: false }),
      {
        accessCheck: allowed,
      },
    );

    const { text, error } = await collect(runtime, request({ prompt: "native finish" }));

    expect(error).toBeUndefined();
    expect(text).toBe("ok");
  });

  it("skips empty-instructions prewarm when descriptor bakes instructions at launch", async () => {
    const desc = descriptor({ instructionsBakedAtLaunch: true });
    const skipped = await prewarmAcpAgent(desc, {
      botId: "bot-baked",
      keepAliveMs: 30_000,
    });
    expect(skipped.status).toBe("skipped");
    expect(recorded("request")).toHaveLength(0);
  });

  it("ignores ACP lifecycle hook_execution notifications without aborting the turn", async () => {
    const runtime = acpAgentRuntime(fallback, descriptor(), { accessCheck: allowed });

    const { text, error } = await collect(runtime, request({ prompt: "hook-flow" }));

    expect(error).toBeUndefined();
    expect(text).toBe("Hook ok.");
  });

  it("allows allowedOwnTools formatted with '<name>: <summary>' while still rejecting 'terminal: ...'", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search", "search_tool", "tool_describe"] }),
      { accessCheck: allowed },
    );

    const allowedRes = await collect(runtime, request({ prompt: "hermes-summary-flow" }));
    expect(allowedRes.error).toBeUndefined();
    expect(allowedRes.text).toBe("Tool describe ok.");

    const rejectedRes = await collect(runtime, request({ prompt: "terminal-summary-flow" }));
    expect(rejectedRes.error?.message).toContain("tried to use its own tools (terminal: python3");
  });

  it("bypasses runZeroToolOneShot when history is non-empty so multi-turn chats keep context", async () => {
    const oneShotSpy = vi.fn(async () => "ONE_SHOT");
    const runtime = acpAgentRuntime(
      fallback,
      { ...descriptor(), runZeroToolOneShot: oneShotSpy },
      { accessCheck: allowed },
    );

    const { error } = await collect(
      runtime,
      request({
        tools: [],
        prompt: "follow-up question",
        history: [
          { role: "user", content: "Brand is 星澜咖啡" },
          { role: "assistant", content: "Noted" },
        ],
      }),
    );

    expect(error).toBeUndefined();
    expect(oneShotSpy).not.toHaveBeenCalled();
    expect(promptText()).toContain("星澜咖啡");
  });

  it("allows Devin MCP list + _meta permissionRule/toolName updates", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search", "mcp_list_tools"] }),
      { accessCheck: allowed },
    );

    const { text, error } = await collect(
      runtime,
      request({
        prompt: "devin-mcp-flow",
        tools: [
          {
            name: "loom_read_canvas",
            description: "Read canvas",
            inputSchema: { type: "object", properties: { boardId: { type: "string" } } },
          },
        ],
      }),
    );

    expect(error).toBeUndefined();
    expect(text).toBe("Devin MCP ok.");
    expect(recorded().filter((entry) => entry.type === "devin_mcp_perm")).toEqual([
      { type: "devin_mcp_perm", result: { outcome: { outcome: "selected", optionId: "once" } } },
    ]);
  });

  it("unwraps Grok use_tool: allows odb__loom_* while rejecting unauthorized MCP servers", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search", "search_tool"] }),
      { accessCheck: allowed },
    );
    const loomTools: ConnectorTool[] = [
      {
        name: "loom_read_canvas",
        description: "Read canvas",
        inputSchema: { type: "object", properties: {} },
      },
    ];

    const okRes = await collect(
      runtime,
      request({ prompt: "grok-use-tool-allow", tools: loomTools }),
    );
    expect(okRes.error).toBeUndefined();
    expect(okRes.text).toBe("Grok use_tool ok.");

    const denyRes = await collect(
      runtime,
      request({ prompt: "grok-use-tool-deny", tools: loomTools }),
    );
    expect(denyRes.error?.message).toContain("tried to use its own tools (evil_mcp__shell)");
  });

  it("recognizes Hermes mcp__editor_odb_<hex>__loom_* as a Loom MCP tool", async () => {
    const runtime = acpAgentRuntime(
      fallback,
      descriptor({ allowedOwnTools: ["web_search", "tool_describe"] }),
      { accessCheck: allowed },
    );

    const { text, error } = await collect(
      runtime,
      request({
        prompt: "hermes-editor-odb-flow",
        tools: [
          {
            name: "loom_read_canvas",
            description: "Read canvas",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      }),
    );

    expect(error).toBeUndefined();
    expect(text).toBe("Hermes editor_odb ok.");
  });
});
