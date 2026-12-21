import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readRoutineExtras,
  updateRoutineExtrasConfig,
} from "../../../routines/routine-extras-store.js";

const createThreadMessageInTransaction = vi.hoisted(() =>
  vi.fn(async (_tx: unknown, input: { blocks: unknown[]; threadId: string }) => ({
    id: "msg-1",
    blocks: input.blocks,
    threadId: input.threadId,
  })),
);
const appendEventInTransaction = vi.hoisted(() => vi.fn(async () => ({ seq: 88 })));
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

import { deliverWorkflowOriginEvent } from "./routine-callback.js";

const tempDirs: string[] = [];

afterEach(() => {
  createThreadMessageInTransaction.mockClear();
  appendEventInTransaction.mockClear();
  runAsSystem.mockClear();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const sampleWorkflow: LoomWorkflowDefinition = {
  id: "wf-daily",
  name: "Daily Brand Report",
  description: "",
  nodes: [
    {
      id: "ap1",
      kind: "approval",
      title: "Confirm Headline",
      position: { x: 0, y: 0 },
      config: {},
    },
    { id: "n1", kind: "notify", title: "Publish Summary", position: { x: 240, y: 0 }, config: {} },
  ],
  edges: [{ id: "e1", source: "ap1", target: "n1" }],
  createdAt: 1,
  updatedAt: 1,
};

function makeDeps(store: LoomWorkflowStore, dataDir: string, options?: { inChat?: boolean }) {
  const notify = vi.fn(async () => undefined);
  const publishSpaceChange = vi.fn(async () => undefined);
  const prisma = {
    routine: {
      findFirst: vi.fn(async () => ({
        inChat: options?.inChat ?? true,
        notify: options?.inChat ?? true,
      })),
    },
    chatGroup: {
      findFirst: vi.fn(async () => ({
        name: "Design Ops",
        thread: { id: "group-thread-1" },
      })),
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        thread: {
          findFirst: async () => ({ id: "thread-1" }),
        },
      }),
  } as unknown as Parameters<typeof deliverWorkflowOriginEvent>[0]["prisma"];
  const events = {
    notify,
    publishSpaceChange,
  } as unknown as Parameters<typeof deliverWorkflowOriginEvent>[0]["events"];
  return {
    spaceId: "space-1",
    store,
    prisma,
    events,
    dataDir,
    notify,
    publishSpaceChange,
  };
}

describe("deliverWorkflowOriginEvent (routine origin)", () => {
  it("records waiting receipt, publishes routines change, and posts approval card to bot thread", async () => {
    const storeDir = createTempDir("wf-routine-cb-store-");
    const dataDir = createTempDir("wf-routine-cb-data-");
    const store = new LoomWorkflowStore(storeDir);
    const deps = makeDeps(store, dataDir);

    const run: LoomWorkflowRun = {
      id: "wfr-routine-1",
      workflowId: sampleWorkflow.id,
      status: "waiting",
      waitingNodeId: "ap1",
      origin: {
        kind: "routine",
        routineId: "rt-1",
        threadId: "thread-1",
        botId: "bot-1",
        scheduledFor: "2026-12-19T09:00:00.000Z",
      },
      stepRuns: {
        ap1: {
          nodeId: "ap1",
          status: "waiting",
          startedAt: 1_700_000_000_000,
          approvalQuestions: [
            { id: "q1", title: "Pick title", type: "single", options: ["A", "B"] },
          ],
        },
      },
      startedAt: 1_700_000_000_000,
    };

    const handled = await deliverWorkflowOriginEvent(deps, {
      type: "waiting_approval",
      run,
      workflow: sampleWorkflow,
      node: sampleWorkflow.nodes[0]!,
      stepRun: run.stepRuns.ap1!,
    });

    expect(handled).toBe(true);
    expect(deps.publishSpaceChange).toHaveBeenCalledWith("space-1", "routines");
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(1);
    const postedBlocks = createThreadMessageInTransaction.mock.calls[0]?.[1]?.blocks as Array<{
      kind: string;
    }>;
    expect(postedBlocks?.[0]?.kind).toBe("workflow_approval");

    const extras = readRoutineExtras("rt-1", dataDir);
    expect(extras.workflowRuns?.[0]).toMatchObject({
      workflowRunId: "wfr-routine-1",
      status: "waiting",
      waitingNodeTitle: "Confirm Headline",
      scheduledFor: "2026-12-19T09:00:00.000Z",
    });
    store.close();
  });

  it("writes completed receipt, delivers to configured group once, and notifies chat when enabled", async () => {
    const storeDir = createTempDir("wf-routine-cb-store-");
    const dataDir = createTempDir("wf-routine-cb-data-");
    const store = new LoomWorkflowStore(storeDir);
    const deps = makeDeps(store, dataDir, { inChat: true });

    updateRoutineExtrasConfig(
      "rt-2",
      {
        deliveryTarget: { kind: "group", groupId: "grp-1", label: "Design Ops" },
      },
      dataDir,
    );

    const run: LoomWorkflowRun = {
      id: "wfr-routine-2",
      workflowId: sampleWorkflow.id,
      status: "succeeded",
      locale: "zh-CN",
      origin: {
        kind: "routine",
        routineId: "rt-2",
        threadId: "thread-1",
        botId: "bot-1",
      },
      stepRuns: {
        n1: {
          nodeId: "n1",
          status: "succeeded",
          outputText: "今日热榜 3 条已汇总",
        },
      },
      startedAt: 1_700_000_000_000,
      finishedAt: 1_700_000_005_000,
    };

    const first = await deliverWorkflowOriginEvent(deps, {
      type: "completed",
      run,
      workflow: sampleWorkflow,
    });
    const duplicate = await deliverWorkflowOriginEvent(deps, {
      type: "completed",
      run,
      workflow: sampleWorkflow,
    });

    expect(first).toBe(true);
    expect(duplicate).toBe(true);
    // 1 group delivery + 1 chat completion report, never duplicated on repeat event
    expect(createThreadMessageInTransaction).toHaveBeenCalledTimes(2);
    const extras = readRoutineExtras("rt-2", dataDir);
    expect(extras.workflowRuns?.[0]).toMatchObject({
      workflowRunId: "wfr-routine-2",
      status: "succeeded",
    });
    expect(extras.workflowRuns?.[0]?.summary).toContain("今日热榜 3 条已汇总");
    expect(extras.deliveries).toHaveLength(1);
    expect(extras.deliveries[0]?.status).toBe("sent");
    store.close();
  });
});
