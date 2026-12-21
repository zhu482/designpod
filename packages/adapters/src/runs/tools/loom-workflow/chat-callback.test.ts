import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { afterEach, describe, expect, it, vi } from "vitest";

const createThreadMessageInTransaction = vi.hoisted(() =>
  vi.fn(async (_tx: unknown, input: { blocks: unknown[] }) => ({
    id: "msg-1",
    blocks: input.blocks,
  })),
);
const appendEventInTransaction = vi.hoisted(() => vi.fn(async () => ({ seq: 42 })));
const runAsSystem = vi.hoisted(() => vi.fn((_reason: string, fn: () => unknown) => fn()));

vi.mock("@designpod/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@designpod/db")>();
  return {
    ...actual,
    createThreadMessageInTransaction,
    appendEventInTransaction,
    runAsSystem,
  };
});

import { deliverWorkflowOriginChatEvent, markChatRunAwaitingWorkflow } from "./chat-callback.js";

const tempDirs: string[] = [];

afterEach(() => {
  createThreadMessageInTransaction.mockClear();
  appendEventInTransaction.mockClear();
  runAsSystem.mockClear();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeStore(): LoomWorkflowStore {
  const dir = mkdtempSync(join(tmpdir(), "wf-chat-cb-"));
  tempDirs.push(dir);
  return new LoomWorkflowStore(dir);
}

const sampleWorkflow: LoomWorkflowDefinition = {
  id: "wf-1",
  name: "Poster Flow",
  description: "",
  nodes: [
    { id: "ap1", kind: "approval", title: "Pick Direction", position: { x: 0, y: 0 }, config: {} },
    { id: "art1", kind: "artifact", title: "Hero Poster", position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: "e1", source: "ap1", target: "art1" }],
  createdAt: 1,
  updatedAt: 1,
};

function makeDeps(store: LoomWorkflowStore) {
  const notify = vi.fn(async () => undefined);
  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        thread: {
          findFirst: async () => ({ id: "thread-1" }),
        },
      }),
  } as unknown as Parameters<typeof deliverWorkflowOriginChatEvent>[0]["prisma"];
  const events = { notify } as unknown as Parameters<
    typeof deliverWorkflowOriginChatEvent
  >[0]["events"];
  return { spaceId: "space-1", store, prisma, events, notify };
}

describe("deliverWorkflowOriginChatEvent", () => {
  it("posts interactive workflow_approval block once and deduplicates repeat events", async () => {
    const store = makeStore();
    const deps = makeDeps(store);
    const run: LoomWorkflowRun = {
      id: "wfr-1",
      workflowId: "wf-1",
      status: "waiting",
      waitingNodeId: "ap1",
      origin: { kind: "chat", threadId: "th-1", botId: "bot-1", chatRunId: "crun-1" },
      stepRuns: {
        ap1: {
          nodeId: "ap1",
          status: "waiting",
          startedAt: 1000,
          approvalQuestions: [{ id: "q1", title: "Style?", type: "single", options: ["A", "B"] }],
        },
      },
      startedAt: 900,
    };

    const first = await deliverWorkflowOriginChatEvent(deps, {
      type: "waiting_approval",
      run,
      workflow: sampleWorkflow,
      node: sampleWorkflow.nodes[0]!,
      stepRun: run.stepRuns.ap1!,
    });
    const second = await deliverWorkflowOriginChatEvent(deps, {
      type: "waiting_approval",
      run,
      workflow: sampleWorkflow,
      node: sampleWorkflow.nodes[0]!,
      stepRun: run.stepRuns.ap1!,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(1);
    const postedBlocks = createThreadMessageInTransaction.mock.calls[0]?.[1].blocks as Array<{
      kind: string;
      runId?: string;
    }>;
    expect(postedBlocks[0]?.kind).toBe("workflow_approval");
    expect(postedBlocks[0]?.runId).toBe("wfr-1");
    expect(deps.notify).toHaveBeenCalledWith("th-1", 42);
    store.close();
  });

  it("suppresses terminal report while inline chat turn is waiting, then delivers canvas preview link asynchronously", async () => {
    const store = makeStore();
    const deps = makeDeps(store);
    const run: LoomWorkflowRun = {
      id: "wfr-2",
      workflowId: "wf-1",
      status: "succeeded",
      projectId: "proj-abc",
      origin: { kind: "chat", threadId: "th-2", botId: "bot-2", chatRunId: "crun-inline" },
      stepRuns: {
        art1: {
          nodeId: "art1",
          status: "succeeded",
          outputCanvasCardId: "card-99",
          outputText: "Done",
        },
      },
      startedAt: 1000,
      finishedAt: 5000,
    };

    const release = markChatRunAwaitingWorkflow("crun-inline");
    try {
      const suppressed = await deliverWorkflowOriginChatEvent(deps, {
        type: "completed",
        run,
        workflow: sampleWorkflow,
      });
      expect(suppressed).toBe(false);
      expect(createThreadMessageInTransaction).not.toHaveBeenCalled();
    } finally {
      release();
    }

    const delivered = await deliverWorkflowOriginChatEvent(deps, {
      type: "completed",
      run,
      workflow: sampleWorkflow,
    });
    expect(delivered).toBe(true);
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(1);
    const blocks = createThreadMessageInTransaction.mock.calls[0]?.[1].blocks as Array<{
      kind: string;
      text?: string;
    }>;
    expect(blocks[0]?.kind).toBe("text");
    expect(blocks[0]?.text).toContain("[Hero Poster](canvas:proj-abc/card-99)");
    store.close();
  });
});
