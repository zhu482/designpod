import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getOrCreateRoutineFeed, readRoutineExtras } from "@designpod/adapters";
import type { LoomWorkflowSummary } from "@designpod/canvas-contracts/workflow-graph";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountRoutineExtrasRoutes } from "./routine-extras-routes.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "odb-routine-wf-direct-"));
  tempDirs.push(dir);
  return dir;
}

describe("routine-extras-routes direct workflow & calendar merge", () => {
  it("saves executionTarget, dispatches signed direct workflow with origin + running receipt, and projects scheduled workflows into API & ICS", async () => {
    const dataDir = createTempDir();
    const encryptionKey = "test-secret-key-for-routine-handoff";
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-1",
      email: "owner@example.test",
      isDeploymentOwner: true,
    };

    const startWorkflowRun = vi.fn(() => ({
      id: "wfr-live-1",
      workflowName: "Morning Poster Flow",
    }));
    const publishSpaceChange = vi.fn(async () => undefined);
    const scheduledSummary: LoomWorkflowSummary = {
      workflow: {
        id: "wf-sched-1",
        name: "Daily Inspiration Digest",
        description: "Collects daily references",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "Schedule",
            position: { x: 0, y: 0 },
            config: {
              triggerType: "schedule",
              scheduleMode: "daily",
              scheduleTime: "09:30",
              scheduleTimezone: "Asia/Shanghai",
            },
          },
        ],
        edges: [],
        createdAt: 1,
        updatedAt: 1,
      },
      latestRun: null,
      runCount: 0,
    };

    const prisma = {
      routine: {
        findFirst: vi.fn(async () => ({ id: "rt-1", userId: "user-1" })),
        findMany: vi.fn(async () => []),
      },
    } as never;

    const app = new Hono();
    mountRoutineExtrasRoutes(app, {
      prisma,
      events: { notify: vi.fn(async () => undefined), publishSpaceChange } as never,
      jobs: { enqueue: vi.fn(async () => undefined) } as never,
      dataDir,
      encryptionKey,
      sessionActor: async () => actor,
      startWorkflowRun,
      listScheduledWorkflows: () => [scheduledSummary],
    });

    // 1. Save executionTarget via PATCH /api/loom/routines/:id/extras
    const patchRes = await app.request("/api/loom/routines/rt-1/extras", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        executionTarget: {
          kind: "workflow",
          workflowId: "wf-morning",
          triggerInput: "Generate morning poster",
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { entry: { config: { executionTarget?: unknown } } };
    expect(patched.entry.config.executionTarget).toEqual({
      kind: "workflow",
      workflowId: "wf-morning",
      triggerInput: "Generate morning poster",
    });

    // 2. Signed internal trigger starts workflow with routine origin and records running receipt
    const payload = JSON.stringify({
      spaceId: "space-1",
      userId: "user-1",
      botId: "bot-1",
      threadId: "thread-1",
      workflowId: "wf-morning",
      routineId: "rt-1",
      triggerInput: "Generate morning poster",
      scheduledFor: "2026-12-20T09:00:00.000Z",
      originKind: "routine",
    });
    const ts = String(Date.now());
    const signingKey = createHmac("sha256", encryptionKey)
      .update("designpod-routine-handoff-v1")
      .digest();
    const sig = createHmac("sha256", signingKey).update(`${ts}.${payload}`).digest("hex");
    const triggerRes = await app.request("/api/internal/loom/routines/handoff-workflow", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-loom-handoff-ts": ts,
        "x-loom-handoff-signature": sig,
      },
      body: payload,
    });
    expect(triggerRes.status).toBe(200);
    expect(await triggerRes.json()).toEqual({
      ok: true,
      runId: "wfr-live-1",
      workflowName: "Morning Poster Flow",
    });
    expect(startWorkflowRun).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: "space-1",
        workflowId: "wf-morning",
        agentId: "bot-1",
        triggerInput: "Generate morning poster",
        origin: {
          kind: "routine",
          routineId: "rt-1",
          botId: "bot-1",
          threadId: "thread-1",
          scheduledFor: "2026-12-20T09:00:00.000Z",
        },
      }),
    );
    expect(publishSpaceChange).toHaveBeenCalledWith("space-1", "routines");
    const extras = readRoutineExtras("rt-1", dataDir);
    expect(extras.workflowRuns?.[0]).toMatchObject({
      workflowRunId: "wfr-live-1",
      workflowId: "wf-morning",
      workflowName: "Morning Poster Flow",
      status: "running",
    });

    // 3. GET /api/loom/routines/scheduled-workflows projects scheduled workflows
    const schedRes = await app.request("/api/loom/routines/scheduled-workflows");
    expect(schedRes.status).toBe(200);
    const schedJson = (await schedRes.json()) as {
      workflows: Array<{
        workflowId: string;
        name: string;
        nextRunAt: string | null;
        cron: string | null;
      }>;
    };
    expect(schedJson.workflows).toHaveLength(1);
    expect(schedJson.workflows[0]?.workflowId).toBe("wf-sched-1");
    expect(schedJson.workflows[0]?.nextRunAt).toBeTruthy();
    expect(schedJson.workflows[0]?.cron).toBe("30 9 * * *");

    // 4. GET /api/v1/routines/calendar.ics merges scheduled workflows into calendar feed
    const feed = getOrCreateRoutineFeed({ userId: "user-1", spaceId: "space-1" }, true, dataDir)!;
    const icsRes = await app.request(
      `/api/v1/routines/calendar.ics?token=${encodeURIComponent(feed.token)}`,
    );
    expect(icsRes.status).toBe(200);
    const icsText = await icsRes.text();
    expect(icsText).toContain("SUMMARY:[Workflow] Daily Inspiration Digest");
    expect(icsText).toContain("UID:wf-wf-sched-1-");
  });
});
