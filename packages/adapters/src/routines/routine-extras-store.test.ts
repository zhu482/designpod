import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendRoutineActivity,
  deleteRoutineExtras,
  disableRoutineFeed,
  findRoutineFeedByToken,
  getOrCreateRoutineFeed,
  matchesRoutineWebhookFilter,
  readAllRoutineExtras,
  readRoutineExtras,
  recordRoutineDelivery,
  rotateRoutineFeed,
  updateRoutineExtrasConfig,
  upsertRoutineWorkflowRun,
} from "./routine-extras-store.js";

const tempDirs: string[] = [];

function createTempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-routine-extras-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("routine-extras-store", () => {
  it("persists config, activity, deliveries, and deletes cleanly", () => {
    const dir = createTempDataDir();
    updateRoutineExtrasConfig(
      "r1",
      {
        missedPolicy: "skip",
        limitPolicy: "skip",
        quietNoUpdate: true,
        deliveryTarget: { kind: "webhook", url: "https://hooks.example.test/abc", label: "飞书" },
      },
      dir,
    );
    appendRoutineActivity(
      "r1",
      { kind: "skipped", at: "2026-12-01T10:00:00.000Z", reason: "离线错过" },
      dir,
    );
    recordRoutineDelivery(
      "r1",
      {
        runId: "run_1",
        status: "sent",
        error: null,
        targetLabel: "飞书",
        attempts: 1,
        updatedAt: "2026-12-01T10:01:00.000Z",
        sentAt: "2026-12-01T10:01:00.000Z",
      },
      dir,
    );

    const read = readRoutineExtras("r1", dir);
    expect(read.config.missedPolicy).toBe("skip");
    expect(read.config.quietNoUpdate).toBe(true);
    expect(read.activity).toHaveLength(1);
    expect(read.deliveries).toHaveLength(1);

    const batch = readAllRoutineExtras(["r1", "missing"], dir);
    expect(Object.keys(batch)).toEqual(["r1"]);

    deleteRoutineExtras("r1", dir);
    expect(readRoutineExtras("r1", dir).activity).toHaveLength(0);
    expect(readRoutineExtras("r1", dir).config).toEqual({});
  });

  it("matches webhook event type and JSON pointer / dotted field filters", () => {
    const filter = {
      eventType: "order.created",
      filters: [
        { pointer: "/data/order/status", value: "paid" },
        { pointer: "data.amount", value: "100" },
      ],
    };

    expect(
      matchesRoutineWebhookFilter(filter, {
        type: "order.created",
        data: { order: { status: "paid" }, amount: 100 },
      }),
    ).toEqual({ matched: true });

    const badEvent = matchesRoutineWebhookFilter(filter, {
      type: "order.refunded",
      data: { order: { status: "paid" }, amount: 100 },
    });
    expect(badEvent.matched).toBe(false);
    if (!badEvent.matched) expect(badEvent.reason).toBe("event-type");

    const badField = matchesRoutineWebhookFilter(filter, {
      type: "order.created",
      data: { order: { status: "pending" }, amount: 100 },
    });
    expect(badField.matched).toBe(false);
    if (!badField.matched) expect(badField.reason).toBe("filter");
  });

  it("creates, resolves, rotates, and disables iCalendar feeds", () => {
    const dir = createTempDataDir();
    expect(getOrCreateRoutineFeed({ userId: "u1", spaceId: "s1" }, false, dir)).toBeNull();

    const created = getOrCreateRoutineFeed({ userId: "u1", spaceId: "s1" }, true, dir);
    expect(created).not.toBeNull();
    expect(findRoutineFeedByToken(created!.token, dir)).toEqual({ userId: "u1", spaceId: "s1" });

    const rotated = rotateRoutineFeed({ userId: "u1", spaceId: "s1" }, dir);
    expect(rotated.token).not.toBe(created!.token);
    expect(findRoutineFeedByToken(created!.token, dir)).toBeNull();
    expect(findRoutineFeedByToken(rotated.token, dir)).toEqual({ userId: "u1", spaceId: "s1" });

    disableRoutineFeed({ userId: "u1", spaceId: "s1" }, dir);
    expect(findRoutineFeedByToken(rotated.token, dir)).toBeNull();
  });

  it("persists executionTarget and upserts workflow run receipts preserving startedAt and scheduledFor", () => {
    const dir = createTempDataDir();
    updateRoutineExtrasConfig(
      "r-wf",
      {
        executionTarget: {
          kind: "workflow",
          workflowId: "wf-daily",
          triggerInput: "Daily brief",
        },
      },
      dir,
    );

    upsertRoutineWorkflowRun(
      "r-wf",
      {
        workflowRunId: "wfr-1",
        workflowId: "wf-daily",
        workflowName: "Daily Digest",
        status: "running",
        startedAt: "2026-12-19T09:00:00.000Z",
        updatedAt: "2026-12-19T09:00:00.000Z",
        scheduledFor: "2026-12-19T09:00:00.000Z",
      },
      dir,
    );
    upsertRoutineWorkflowRun(
      "r-wf",
      {
        workflowRunId: "wfr-1",
        workflowId: "wf-daily",
        workflowName: "Daily Digest",
        status: "succeeded",
        startedAt: "2026-12-19T09:00:05.000Z",
        updatedAt: "2026-12-19T09:00:05.000Z",
        finishedAt: "2026-12-19T09:00:05.000Z",
        summary: "Digest delivered",
      },
      dir,
    );

    const read = readRoutineExtras("r-wf", dir);
    expect(read.config.executionTarget).toEqual({
      kind: "workflow",
      workflowId: "wf-daily",
      triggerInput: "Daily brief",
    });
    expect(read.workflowRuns).toHaveLength(1);
    expect(read.workflowRuns?.[0]).toMatchObject({
      workflowRunId: "wfr-1",
      status: "succeeded",
      startedAt: "2026-12-19T09:00:00.000Z",
      scheduledFor: "2026-12-19T09:00:00.000Z",
      summary: "Digest delivered",
    });
  });
});
