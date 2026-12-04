import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@opendesignbot/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { defaultCatalogModelId } from "./model-selection.js";

const mockReliableModelStream = vi.hoisted(() => vi.fn());

vi.mock("../runtime/pi/stream/pi-runtime-stream.js", () => ({
  reliableModelStream: mockReliableModelStream,
}));

import { runOneShotModelPrompt } from "./model-oneshot.js";

function createFakeStream(text: string) {
  return {
    async *[Symbol.asyncIterator]() {
      // Empty drain loop in runOneShotModelPrompt resolves via stream.result().
    },
    async result() {
      return {
        stopReason: "stop",
        content: [{ type: "text", text }],
      };
    },
  };
}

function createMockRuntime(
  events: AgentRuntimeEvent[],
): {
  runtime: AgentRuntime;
  runMock: ReturnType<
    typeof vi.fn<
      (request: AgentRunRequest, context?: Partial<AdapterContext>) => AsyncIterable<AgentRuntimeEvent>
    >
  >;
} {
  const runMock = vi.fn<
    (request: AgentRunRequest, context?: Partial<AdapterContext>) => AsyncIterable<AgentRuntimeEvent>
  >(async function* () {
    for (const event of events) {
      yield event;
    }
  });

  return {
    runMock,
    runtime: {
      describe: () => ({
        id: "mock",
        contractVersion: "1.0.0",
        adapterVersion: "0.1.0",
        capabilities: { streaming: true, compaction: false, tools: true, scripted: false },
      }),
      run: runMock,
      abort: async () => {},
    },
  };
}

describe("runOneShotModelPrompt", () => {
  it("rejects the synthetic scripted fallback model cleanly", async () => {
    await expect(
      runOneShotModelPrompt(
        { provider: "scripted", id: "scripted" },
        { prompt: "生成镜头脚本" },
      ),
    ).rejects.toThrow("请先在设置中连接可用默认模型。");
  });

  it("routes local CLI default models (e.g. grok-cli) through runtime.run", async () => {
    const { runtime, runMock } = createMockRuntime([
      { type: "text", text: "镜头 1：" },
      { type: "text", text: "地铁站台夜景" },
      { type: "done", text: "镜头 1：地铁站台夜景" },
    ]);

    const output = await runOneShotModelPrompt(
      { provider: "grok-cli", id: "grok-4.7-build-fast" },
      {
        prompt: "请生成分镜脚本",
        runtime,
        scope: { userId: "user-1", spaceId: "space-1", botId: "bot-1" },
      },
    );

    expect(output).toBe("镜头 1：地铁站台夜景");
    expect(runMock).toHaveBeenCalledOnce();
    const [request, context] = runMock.mock.calls[0]!;
    expect(request).toMatchObject({
      botId: "bot-1",
      prompt: "请生成分镜脚本",
      history: [],
      tools: [],
      model: { provider: "grok-cli", id: "grok-4.7-build-fast", thinkingLevel: "off" },
      allowSilentEmpty: true,
    });
    expect(context).toMatchObject({
      userId: "user-1",
      spaceId: "space-1",
    });
  });

  it("rejects when a local CLI runtime emits a synthetic error message", async () => {
    const { runtime } = createMockRuntime([
      { type: "done", text: "I hit a problem: CLI binary missing" },
    ]);

    await expect(
      runOneShotModelPrompt(
        { provider: "grok-cli", id: "grok-4.7-build-fast" },
        { prompt: "请生成分镜脚本", runtime },
      ),
    ).rejects.toThrow();
  });

  it("allows OAuth subscription models without an apiKey", async () => {
    mockReliableModelStream.mockReset().mockReturnValue(createFakeStream("分镜生成完成"));
    const codexModelId = defaultCatalogModelId("openai-codex", "oauth") ?? "gpt-5.3-codex";

    const output = await runOneShotModelPrompt(
      {
        provider: "openai-codex",
        id: codexModelId,
        oauth: {
          credential: {
            type: "oauth",
            access: "oauth-access-token",
            refresh: "oauth-refresh-token",
            expires: Date.now() + 60_000,
          },
        },
      },
      { prompt: "请生成分镜脚本" },
    );

    expect(output).toBe("分镜生成完成");
    expect(mockReliableModelStream).toHaveBeenCalledOnce();
    const options = mockReliableModelStream.mock.calls[0]![3] as Record<string, unknown>;
    expect(options.apiKey).toBeUndefined();
  });
});
