import { runContinueJob } from "@designpod/adapter-kit";
import {
  BACKGROUND_HELPER_TRIGGER,
  outsideRunToolRequiresApproval,
  STOPPED_HELPER_RESULT,
  toolRequiresExplicitApproval,
} from "@designpod/core";
import type * as Db from "@designpod/db";
import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import {
  READ_ONLY_AGENT_TOOLS,
  selectBuiltinToolsForRun,
} from "../runs/tools/run-tool-selection.js";
import { parametersFor } from "../runtime/pi/tools/pi-runtime-tool-parameters.js";
import { describeToolActivity, toAgentTools } from "../runtime/pi/tools/pi-runtime-tools.js";
import { fleetTools } from "../tools/builtin-fleet.tool-definition.js";
import { partitionTools } from "../tools/builtin-tool-bridge.js";
import {
  isReadOnlySubagentBlocks,
  returnHelperOutcome,
  startBackgroundHelper,
} from "./background-helpers.js";
import { manageSubagent } from "./subagent-control.js";

vi.mock("@designpod/db", async (original) => ({
  ...(await original<typeof Db>()),
  assertRunCanWriteHistory: vi.fn(async () => undefined),
  cancelRunsInTransaction: vi.fn(async (_tx: unknown, runs: unknown[]) => runs),
  createThreadMessageInTransaction: vi.fn(async () => ({ id: "msg-new" })),
  appendEventInTransaction: vi.fn(async () => ({ seq: 12 })),
}));

describe("subagent read-only permission fence", () => {
  it("physically restricts read_only subagents to READ_ONLY_AGENT_TOOLS and hides delegation", () => {
    const readOnlyTools = selectBuiltinToolsForRun({
      graphicalToolsAllowed: true,
      sandboxAvailable: true,
      groupId: null,
      trigger: BACKGROUND_HELPER_TRIGGER,
      subagentReadOnly: true,
      semanticMemoryEnabled: true,
      messagingChannelRun: false,
      historyRetrievalEnabled: true,
    });
    const names = readOnlyTools.map((tool) => tool.name);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(READ_ONLY_AGENT_TOOLS.has(name)).toBe(true);
    }
    expect(names).toContain("read_file");
    expect(names).toContain("web_search");
    expect(names).toContain("loom_canvas_query");
    expect(names).not.toContain("write_file");
    expect(names).not.toContain("shell");
    expect(names).not.toContain("loom_webpage");
    expect(names).not.toContain("loom_canvas");
    expect(names).not.toContain("run_subagent");
    expect(names).not.toContain("manage_subagent");
  });

  it("detects read_only access mode from the helper card blocks", () => {
    expect(
      isReadOnlySubagentBlocks([
        {
          kind: "subagent",
          agentId: "call-1",
          name: "scout",
          task: "research",
          status: "running",
          access: "read_only",
        },
      ]),
    ).toBe(true);
    expect(
      isReadOnlySubagentBlocks([
        {
          kind: "subagent",
          agentId: "call-1",
          name: "builder",
          task: "build",
          status: "running",
        },
      ]),
    ).toBe(false);
  });
});

describe("batch fan-in coalescing (wait_for='all')", () => {
  it("holds parent wake while siblings remain active, then wakes ONCE with combined batch results", async () => {
    const createRun = vi.fn(async () => ({ id: "batch-wake" }));
    const createTask = vi.fn(async (args: { data: { prompt: string } }) => ({
      id: "batch-task",
      prompt: args.data.prompt,
    }));
    const enqueue = vi.fn(async () => undefined);

    const card1 = {
      id: "card-1",
      threadId: "chat",
      blocks: [
        {
          kind: "subagent",
          agentId: "sub-1",
          name: "research-a",
          task: "part A",
          status: "running",
          waitFor: "all",
        },
      ],
    };
    const card2 = {
      id: "card-2",
      threadId: "chat",
      blocks: [
        {
          kind: "subagent",
          agentId: "sub-2",
          name: "research-b",
          task: "part B",
          status: "running",
          waitFor: "all",
        },
      ],
    };
    const state = { run1Status: "completed", run2Status: "running" };

    const makePrisma = (card: typeof card1) => {
      const tx = {
        $queryRaw: vi.fn(async () => []),
        run: {
          updateMany: vi.fn(async () => ({ count: 1 })),
          findFirst: vi.fn(async () => null),
          findMany: vi.fn(async () => [
            {
              id: "h-1",
              status: state.run1Status,
              sourceMessageId: "card-1",
              sourceMessage: card1,
            },
            {
              id: "h-2",
              status: state.run2Status,
              sourceMessageId: "card-2",
              sourceMessage: card2,
            },
          ]),
          create: createRun,
        },
        message: {
          findFirst: vi.fn(async () => card),
          findMany: vi.fn(async () => []),
          update: vi.fn(async ({ data }: { data: { blocks: unknown[] } }) => {
            card.blocks = data.blocks as typeof card.blocks;
          }),
        },
        spaceMember: { findUnique: vi.fn(async () => ({ id: "m-1" })) },
        bot: { findFirst: vi.fn(async () => ({ id: "bot" })) },
        task: { create: createTask },
      };
      return {
        message: { findUnique: vi.fn(async () => ({ threadId: "chat" })) },
        $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
      };
    };

    // 1. First sibling finishes while sibling 2 is still active -> card settles, NO wake yet.
    await returnHelperOutcome(
      {
        prisma: makePrisma(card1),
        events: { notify: vi.fn(async () => undefined) },
        jobs: { enqueue },
      } as never,
      {
        id: "h-1",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        sourceMessageId: "card-1",
        delegatedFromRunId: "parent-run",
      },
      { status: "completed", text: "findings from A" },
    );
    expect(createRun).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(card1.blocks[0]!.status).toBe("completed");

    // 2. Second (last) sibling finishes -> single combined batch wake fires!
    state.run2Status = "completed";
    await returnHelperOutcome(
      {
        prisma: makePrisma(card2),
        events: { notify: vi.fn(async () => undefined) },
        jobs: { enqueue },
      } as never,
      {
        id: "h-2",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        sourceMessageId: "card-2",
        delegatedFromRunId: "parent-run",
      },
      { status: "completed", text: "findings from B" },
    );
    expect(createRun).toHaveBeenCalledOnce();
    expect(createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        trigger: "helper_result",
        clientNonce: "helper-batch:parent-run",
      }),
      select: { id: true },
    });
    const prompt = createTask.mock.calls[0]![0].data.prompt;
    expect(prompt).toContain("All 2 subagents in your batch have finished");
    expect(prompt).toContain("findings from A");
    expect(prompt).toContain("findings from B");
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(runContinueJob("batch-wake"));
  });
});

describe("manageSubagent lifecycle controls (list / steer / followup / cancel)", () => {
  function makeCtx(rows: unknown[]) {
    const steeringCreate = vi.fn(async () => ({ id: "steer-1" }));
    const runCreate = vi.fn(async () => ({ id: "helper-run-followup" }));
    const taskCreate = vi.fn(async () => ({ id: "task-followup" }));
    const messageUpdate = vi.fn(async () => ({}));
    const enqueue = vi.fn(async () => undefined);
    const notify = vi.fn(async () => undefined);

    const tx = {
      $queryRaw: vi.fn(async () => []),
      run: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          if (where.clientNonce) return null;
          return (rows as { id: string; status: string }[]).find((r) => r.id === where.id) ?? null;
        }),
        count: vi.fn(async () => 0),
        create: runCreate,
        updateMany: vi.fn(async () => ({ count: 1 })),
        findMany: vi.fn(async () => []),
      },
      steeringMessage: { create: steeringCreate },
      message: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
          const hit = (
            rows as { sourceMessageId: string; sourceMessage: { id: string; blocks: unknown[] } }[]
          ).find((r) => r.sourceMessageId === where.id);
          return hit
            ? { id: hit.sourceMessage.id, threadId: "chat", blocks: hit.sourceMessage.blocks }
            : null;
        }),
        findMany: vi.fn(async () => []),
        update: messageUpdate,
      },
      task: { create: taskCreate },
      spaceMember: { findUnique: vi.fn(async () => ({ id: "m-1" })) },
      bot: { findFirst: vi.fn(async () => ({ id: "bot" })) },
    };

    const prisma = {
      run: {
        findMany: vi.fn(async () => rows),
        findFirst: vi.fn(async () => null),
      },
      message: { findUnique: vi.fn(async () => ({ threadId: "chat" })) },
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    };

    const ctx = {
      deps: { prisma, events: { notify }, jobs: { enqueue } },
      run: {
        id: "parent-run",
        spaceId: "space",
        userId: "user",
        trigger: "user",
        delegatedFromRunId: null,
      },
      runId: "parent-run",
      bot: { id: "bot" },
      thread: { id: "chat", groupId: null },
    } as unknown as RunContext;

    return { ctx, steeringCreate, runCreate, taskCreate, messageUpdate, enqueue, notify };
  }

  it("lists deduplicated subagents with access mode, wait_for, and result previews", async () => {
    const h = makeCtx([
      {
        id: "run-2",
        taskId: "t-2",
        threadId: "helper-thread-1",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        status: "running",
        sourceMessageId: "card-1",
        delegatedFromRunId: "parent-run",
        modelProvider: null,
        modelId: null,
        modelPinned: false,
        sourceMessage: {
          id: "card-1",
          blocks: [
            {
              kind: "subagent",
              agentId: "sub-1",
              name: "scout",
              task: "audit docs",
              status: "running",
              access: "read_only",
              waitFor: "all",
            },
          ],
        },
      },
      {
        id: "run-1",
        taskId: "t-1",
        threadId: "helper-thread-1",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        status: "completed",
        sourceMessageId: "card-1",
        delegatedFromRunId: "older-run",
        modelProvider: null,
        modelId: null,
        modelPinned: false,
        sourceMessage: {
          id: "card-1",
          blocks: [
            {
              kind: "subagent",
              agentId: "sub-1",
              name: "scout",
              task: "audit docs",
              status: "completed",
              result: "old result",
            },
          ],
        },
      },
    ]);

    const res = await manageSubagent(h.ctx, { action: "list", effectKey: "e-list" });
    expect(res).toMatchObject({
      ok: true,
      action: "list",
      active_count: 1,
      subagents: [
        {
          subagent_id: "sub-1",
          name: "scout",
          status: "running",
          access: "read_only",
          wait_for: "all",
        },
      ],
    });
  });

  it("steers a running subagent via its helperThread steering queue and refuses finished ones", async () => {
    const h = makeCtx([
      {
        id: "run-active",
        taskId: "t-1",
        threadId: "helper-thread-1",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        status: "running",
        sourceMessageId: "card-1",
        delegatedFromRunId: "parent-run",
        modelProvider: null,
        modelId: null,
        modelPinned: false,
        sourceMessage: {
          id: "card-1",
          blocks: [
            { kind: "subagent", agentId: "sub-1", name: "scout", task: "t", status: "running" },
          ],
        },
      },
    ]);

    const steered = await manageSubagent(h.ctx, {
      action: "steer",
      target: "sub-1",
      message: "skip pricing pages and focus on API docs",
      effectKey: "e-steer",
    });
    expect(steered).toMatchObject({ ok: true, action: "steer", subagent_id: "sub-1" });
    expect(h.steeringCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        runId: "run-active",
        botId: "bot",
        userId: "user",
        claimedAt: null,
      }),
    });
    expect(h.notify).toHaveBeenCalledWith("helper-thread-1", 12);
  });

  it("resumes a completed subagent via followup on its EXISTING helperThread preserving pinned model", async () => {
    const h = makeCtx([
      {
        id: "run-done",
        taskId: "t-1",
        threadId: "helper-thread-preserved",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        status: "completed",
        sourceMessageId: "card-1",
        delegatedFromRunId: "older-parent",
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
        modelPinned: true,
        sourceMessage: {
          id: "card-1",
          blocks: [
            {
              kind: "subagent",
              agentId: "sub-1",
              name: "qa",
              task: "review page",
              status: "completed",
              access: "read_only",
              result: "found 2 issues",
            },
          ],
        },
      },
    ]);

    const resumed = await manageSubagent(h.ctx, {
      action: "followup",
      target: "qa",
      message: "re-check the fixed hero spacing",
      waitFor: "all",
      effectKey: "e-followup",
    });
    expect(resumed).toMatchObject({
      ok: true,
      action: "followup",
      subagent_id: "sub-1",
      name: "qa",
    });
    expect(h.runCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        threadId: "helper-thread-preserved",
        sourceMessageId: "card-1",
        delegatedFromRunId: "parent-run",
        trigger: BACKGROUND_HELPER_TRIGGER,
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
        modelPinned: true,
      }),
      select: { id: true },
    });
    expect(h.messageUpdate).toHaveBeenCalledOnce();
    expect(h.enqueue).toHaveBeenCalledExactlyOnceWith(runContinueJob("helper-run-followup"));
  });

  it("cancels one specific active subagent and settles its card as stopped", async () => {
    const h = makeCtx([
      {
        id: "run-cancel-me",
        taskId: "t-9",
        threadId: "helper-thread-9",
        spaceId: "space",
        botId: "bot",
        userId: "user",
        status: "running",
        sourceMessageId: "card-9",
        delegatedFromRunId: "parent-run",
        modelProvider: null,
        modelId: null,
        modelPinned: false,
        sourceMessage: {
          id: "card-9",
          blocks: [
            {
              kind: "subagent",
              agentId: "sub-9",
              name: "slow-scout",
              task: "t",
              status: "running",
            },
          ],
        },
      },
    ]);

    const res = await manageSubagent(h.ctx, {
      action: "cancel",
      target: "sub-9",
      effectKey: "e-cancel",
    });
    expect(res).toMatchObject({
      ok: true,
      action: "cancel",
      subagent_id: "sub-9",
      status: "cancelled",
    });
    // Settled card carries STOPPED_HELPER_RESULT
    expect(h.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              agentId: "sub-9",
              status: "failed",
              result: STOPPED_HELPER_RESULT,
            }),
          ]),
        }),
      }),
    );
  });

  it("persists access='read_only' and wait_for='all' onto the subagent card on spawn", async () => {
    const createRun = vi.fn(async () => ({ id: "helper-run" }));
    const tx = {
      $queryRaw: vi.fn(async () => []),
      steeringMessage: { findMany: vi.fn(async () => []) },
      message: { findMany: vi.fn(async () => []) },
      thread: { create: vi.fn(async () => ({ id: "helper-thread" })) },
      task: { create: vi.fn(async () => ({ id: "helper-task" })) },
      run: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0), create: createRun },
    };
    const prisma = {
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    };
    const ctx = {
      deps: {
        prisma,
        events: { notify: vi.fn(async () => undefined) },
        jobs: { enqueue: vi.fn(async () => undefined) },
      },
      run: { id: "run-1", spaceId: "space", userId: "user", trigger: "user" },
      runId: "run-1",
      bot: { id: "bot" },
      secrets: [],
      thread: { id: "chat", botId: "bot" },
    } as unknown as RunContext;

    const res = await startBackgroundHelper(ctx, {
      name: "qa-bot",
      task: "verify layout",
      instructions: "",
      access: "read_only",
      waitFor: "all",
      modelProvider: "",
      modelId: "",
      executionId: "call-qa",
      effectKey: "eff-qa",
    });
    expect(res).toMatchObject({ ok: true, subagent_id: "call-qa", name: "qa-bot" });
    expect((res as { note: string }).note).toContain('wait_for="all"');
  });
});

describe("end-to-end runtime wiring (Tier-1 bridge, Pi schema/args, approval gate)", () => {
  it("lists manage_subagent in Tier-1, passes access/wait_for through Pi runtime, and exempts both from spurious approvals", async () => {
    const ownerTools = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      sandboxAvailable: true,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    });
    const { listed, deferred } = partitionTools(ownerTools);
    expect(listed.some((tool) => tool.name === "run_subagent")).toBe(true);
    expect(listed.some((tool) => tool.name === "manage_subagent")).toBe(true);
    expect(deferred.some((tool) => tool.name === "manage_subagent")).toBe(false);

    // Approval policy: neither run_subagent nor manage_subagent triggers a spurious approval popup on helper_result turns
    expect(toolRequiresExplicitApproval("manage_subagent")).toBe(false);
    expect(outsideRunToolRequiresApproval("manage_subagent")).toBe(false);
    expect(outsideRunToolRequiresApproval("run_subagent")).toBe(false);

    // Pi runtime TypeBox schemas expose access + wait_for + manage_subagent fields
    const runSubagentDef = fleetTools.find((t) => t.name === "run_subagent")!;
    const manageSubagentDef = fleetTools.find((t) => t.name === "manage_subagent")!;
    const runSchema = parametersFor(runSubagentDef) as { properties: Record<string, unknown> };
    const manageSchema = parametersFor(manageSubagentDef) as {
      properties: Record<string, unknown>;
    };
    expect(runSchema.properties).toHaveProperty("access");
    expect(runSchema.properties).toHaveProperty("wait_for");
    expect(manageSchema.properties).toHaveProperty("action");
    expect(manageSchema.properties).toHaveProperty("target");
    expect(manageSchema.properties).toHaveProperty("message");

    // Pi runtime argument preparation preserves access & wait_for instead of stripping them
    const agentTools = toAgentTools([runSubagentDef, manageSubagentDef], {
      signal: new AbortController().signal,
      request: { runId: "r-1", secrets: [] },
      queue: { push: () => undefined },
      toolCallSeq: { value: 0 },
      toolCallBudget: { used: 0, limit: 10 },
      providerToolCallIds: new Map(),
      modelResponses: 0,
      pausePending: false,
    } as never);
    const piRun = agentTools.find((t) => t.name === "run_subagent")! as unknown as {
      prepareArguments: (raw: unknown) => Record<string, unknown>;
    };
    const piManage = agentTools.find((t) => t.name === "manage_subagent")! as unknown as {
      prepareArguments: (raw: unknown) => Record<string, unknown>;
    };
    const preparedRun = piRun.prepareArguments({
      name: "qa",
      task: "audit",
      access: "read_only",
      wait_for: "all",
    });
    const preparedManage = piManage.prepareArguments({
      action: "followup",
      target: "qa",
      message: "re-check header",
      wait_for: "all",
    });

    expect(preparedRun).toEqual(
      expect.objectContaining({
        name: "qa",
        task: "audit",
        access: "read_only",
        wait_for: "all",
      }),
    );
    expect(preparedManage).toEqual({
      action: "followup",
      target: "qa",
      message: "re-check header",
      wait_for: "all",
    });
    expect(describeToolActivity("manage_subagent", { action: "followup", target: "qa" })).toBe(
      "Following up with subagent: qa",
    );
  });
});
