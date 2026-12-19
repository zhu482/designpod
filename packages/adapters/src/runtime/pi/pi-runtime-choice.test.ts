import type { AgentRuntimeEvent, ConnectorTool } from "@designpod/adapter-kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeAgentState = vi.hoisted(() => ({
  question: "Which city should I use?" as string,
  options: ["Berlin", "Seoul", "Toronto"] as unknown[],
  detail: undefined as string | undefined,
  allowMultiple: undefined as boolean | undefined,
  allowCustomInput: undefined as boolean | undefined,
  assetPicker: undefined as Record<string, unknown> | undefined,
  outline: undefined as unknown[] | undefined,
  tools: [] as Array<{
    name: string;
    prepareArguments?: (args: unknown) => Record<string, unknown>;
    execute: (toolCallId: string, params: Record<string, unknown>) => Promise<unknown>;
  }>,
}));

vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
    state = { errorMessage: undefined, messages: [] };
    private readonly tools: typeof fakeAgentState.tools;

    constructor(options: { initialState: { tools: typeof fakeAgentState.tools } }) {
      this.tools = options.initialState.tools;
      fakeAgentState.tools = this.tools;
    }

    subscribe(_listener: unknown) {}

    async prompt() {
      const askUser = this.tools.find((tool) => tool.name === "ask_user");
      if (!askUser) throw new Error("ask_user tool missing");
      // The real agent prepares the model's arguments before executing them.
      const raw = {
        question: fakeAgentState.question,
        ...(fakeAgentState.options === undefined ? {} : { options: fakeAgentState.options }),
        ...(fakeAgentState.detail === undefined ? {} : { detail: fakeAgentState.detail }),
        ...(fakeAgentState.allowMultiple === undefined
          ? {}
          : { allowMultiple: fakeAgentState.allowMultiple }),
        ...(fakeAgentState.allowCustomInput === undefined
          ? {}
          : { allowCustomInput: fakeAgentState.allowCustomInput }),
        ...(fakeAgentState.assetPicker === undefined
          ? {}
          : { assetPicker: fakeAgentState.assetPicker }),
        ...(fakeAgentState.outline === undefined ? {} : { outline: fakeAgentState.outline }),
      };
      const args = askUser.prepareArguments?.(raw) ?? raw;
      await askUser.execute("call-choice-1", args);
    }

    async waitForIdle() {}

    abort() {}
  },
}));

vi.mock("@earendil-works/pi-ai/providers/all", () => ({
  builtinModels: () => ({
    getModel: (_provider: string, modelId: string) =>
      modelId === "choice-pi-model" ? { provider: "test", id: modelId } : undefined,
    streamSimple: () => {
      throw new Error("the fake agent must not call a provider");
    },
  }),
}));

vi.mock("./models/pi-local-provider.js", () => ({
  registerLocalProvider: (models: unknown) => models,
}));

vi.mock("./models/pi-openai-compatible-provider.js", () => ({
  OPENAI_COMPATIBLE_PROVIDER_ID: "openai-compatible",
  registerOpenAiCompatibleCatalog: (models: unknown) => models,
  registerOpenAiCompatibleRuntime: (models: unknown) => models,
}));

import { PiAgentRuntime } from "./pi-runtime.js";

const choiceTool: ConnectorTool = {
  name: "ask_user",
  description: "Ask a short multiple-choice question",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string" },
      options: { type: "array", items: { type: "string" } },
    },
    required: ["question", "options"],
  },
};

const runContext = {
  operationId: "choice-pi",
  traceId: "choice-pi",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

const runRequest = {
  botId: "bot",
  threadId: "thread",
  runId: "run",
  prompt: "ask me which city to use",
  instructions: "Use ask_user for a short list of options.",
  history: [],
  tools: [choiceTool],
  model: { provider: "test", id: "choice-pi-model" },
};

describe("Pi choice asks", () => {
  beforeEach(() => {
    fakeAgentState.tools = [];
    fakeAgentState.options = ["Berlin", "Seoul", "Toronto"];
    fakeAgentState.detail = undefined;
    fakeAgentState.allowMultiple = undefined;
    fakeAgentState.allowCustomInput = undefined;
    fakeAgentState.assetPicker = undefined;
    fakeAgentState.outline = undefined;
    fakeAgentState.question = "Which city should I use?";
  });

  it("emits a tappable ask and stops without a finished-work fallback", async () => {
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Which city should I use?",
      actions: [
        { id: "choice-1", label: "Berlin" },
        { id: "choice-2", label: "Seoul" },
        { id: "choice-3", label: "Toronto" },
      ],
    });
    expect(
      events.some((event) => event.type === "text" && event.text.includes("I finished the work.")),
    ).toBe(false);
  });

  it("carries the content the user is deciding on as the ask's detail", async () => {
    fakeAgentState.detail = "To: person@example.test\nSubject: Hello\n\nThe draft body.";
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Which city should I use?",
      detail: "To: person@example.test\nSubject: Hello\n\nThe draft body.",
      actions: [
        { id: "choice-1", label: "Berlin" },
        { id: "choice-2", label: "Seoul" },
        { id: "choice-3", label: "Toronto" },
      ],
    });
  });

  it("rejects a blank question instead of posting a card nobody can answer", async () => {
    fakeAgentState.question = " ";
    fakeAgentState.options = ["ok", "ok2"];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    await expect(async () => {
      for await (const event of runtime.run(runRequest, runContext)) events.push(event);
    }).rejects.toThrow("reply exactly NO_RESPONSE instead");
    expect(events.some((event) => event.type === "ask")).toBe(false);
  });

  it("rejects schema filler instead of pausing the run on it", async () => {
    fakeAgentState.question = "placeholder";
    fakeAgentState.options = ["x", "y"];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    await expect(async () => {
      for await (const event of runtime.run(runRequest, runContext)) events.push(event);
    }).rejects.toThrow("ask_user needs the actual question and choices");
    expect(events.some((event) => event.type === "ask")).toBe(false);
  });

  it("rejects an empty choice set before emitting an ask", async () => {
    fakeAgentState.options = [];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    await expect(async () => {
      for await (const event of runtime.run(runRequest, runContext)) events.push(event);
    }).rejects.toThrow("ask_user requires two to four unique, non-empty options");
    expect(events.some((event) => event.type === "ask")).toBe(false);
  });

  it("supports rich visual options, multi-select, and sanitizes unsafe URLs/colors", async () => {
    fakeAgentState.question = "Which visual direction fits best?";
    fakeAgentState.allowMultiple = true;
    fakeAgentState.allowCustomInput = true;
    fakeAgentState.options = [
      {
        label: "Warm Editorial",
        description: "Crisp white cards with warm sand accents",
        imageUrl: "https://example.test/editorial.png",
        colors: ["#FAF7F2", "#141518", "expression(alert(1))"],
      },
      {
        label: "Unsafe Check",
        imageUrl: "javascript:alert(1)",
        canvasCardId: "card-123",
      },
    ];

    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Which visual direction fits best?",
      allowMultiple: true,
      allowCustomInput: true,
      actions: [
        {
          id: "choice-1",
          label: "Warm Editorial",
          description: "Crisp white cards with warm sand accents",
          imageUrl: "https://example.test/editorial.png",
          colors: ["#FAF7F2", "#141518"],
        },
        {
          id: "choice-2",
          label: "Unsafe Check",
          canvasCardId: "card-123",
        },
      ],
    });
  });

  it("allows empty options when assetPicker is enabled", async () => {
    fakeAgentState.question = "Pick reference images from your canvas or library";
    fakeAgentState.options = [];
    fakeAgentState.assetPicker = {
      enabled: true,
      sources: ["canvas", "library"],
      kinds: ["image"],
      maxItems: 3,
      label: "Select moodboard references",
    };

    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Pick reference images from your canvas or library",
      assetPicker: {
        enabled: true,
        sources: ["canvas", "library"],
        kinds: ["image"],
        maxItems: 3,
        label: "Select moodboard references",
      },
    });
  });

  it("allows empty options when outline is provided and normalizes string & object items", async () => {
    fakeAgentState.question = "确认这版 6 页路演 PPT 大纲骨架？";
    fakeAgentState.options = [];
    fakeAgentState.outline = [
      "封面 | DesignPod",
      { title: "核心能力", note: "单画布全链路联动" },
      { title: "附录", enabled: false },
    ];

    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "确认这版 6 页路演 PPT 大纲骨架？",
      outline: [
        { id: "s1", title: "封面 | DesignPod" },
        { id: "s2", title: "核心能力", note: "单画布全链路联动" },
        { id: "s3", title: "附录", enabled: false },
      ],
    });
  });
});
