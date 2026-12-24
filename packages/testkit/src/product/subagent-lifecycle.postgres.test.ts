import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ComposioConnector,
  FakeComposioClient,
  listPiCatalog,
  loadRunOrigin,
  manageSubagent,
  startBackgroundHelper,
} from "@designpod/adapters";
import type { createApp } from "@designpod/api/app";
import { ACTIVE_RUN_STATUSES, STOPPED_HELPER_RESULT } from "@designpod/core";
import { claimSteering, createThreadEvents, runAsSystem } from "@designpod/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createModelConnectionFixtureFetch } from "../model-connection-fixture.js";
import { asSystem } from "../system-db.js";

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describePg = hasDb ? describe : describe.skip;

async function waitForDb(check: () => Promise<boolean>, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("Timed out waiting for PostgreSQL state");
}

describePg("subagent lifecycle end-to-end on real PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof createApp>>["app"];
  let stop: () => Promise<void>;
  let prisma: Awaited<ReturnType<typeof createApp>>["prisma"];
  let appPrisma: Awaited<ReturnType<typeof createApp>>["prisma"];
  let jobs: Awaited<ReturnType<typeof createApp>>["jobs"];
  const stamp = Date.now();
  const dataDir = mkdtempSync(path.join(tmpdir(), "odb-subagent-pg-"));

  beforeAll(async () => {
    const { createApp } = await import("@designpod/api/app");
    const handles = await createApp({
      modelConnectionFetch: createModelConnectionFixtureFetch(listPiCatalog()),
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      composio: new ComposioConnector({ client: new FakeComposioClient() }),
      connectors: [],
    });
    app = handles.app;
    stop = handles.stop;
    prisma = asSystem(handles.prisma);
    appPrisma = handles.prisma;
    jobs = handles.jobs;
  });

  afterAll(async () => {
    await stop?.();
  });

  async function setupBot(label: string) {
    const signup = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `subagent-${label}-${stamp}@odb.test`,
        password: "Password123!",
        name: `Subagent ${label}`,
      }),
    });
    expect(signup.status).toBe(200);
    const cookie = (signup.headers.get("set-cookie") ?? "").split(";")[0]!;
    const createRes = await app.request("/rpc/bots/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        json: {
          name: `Chief ${label}`,
          title: "",
          description: "",
          instructions: "Coordinate subagents.",
          notifyOnFinish: false,
        },
      }),
    });
    const created = (await createRes.json()) as { json: { id: string } };
    const botId = created.json.id;
    await waitForDb(
      async () =>
        (await prisma.run.count({
          where: { botId, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    // Complete one root user turn so we have a real authorized parent run.
    const sendRes = await app.request("/rpc/threads/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ json: { botId, text: "coordinate multi-stage work" } }),
    });
    const sent = (await sendRes.json()) as { json: { runId: string } };
    await waitForDb(async () => {
      const r = await prisma.run.findUnique({ where: { id: sent.json.runId } });
      return r?.status === "completed";
    });
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    const chat = await prisma.thread.findUniqueOrThrow({ where: { botId } });
    const parent = await prisma.run.findUniqueOrThrow({ where: { id: sent.json.runId } });
    return { bot, chat, parent };
  }

  it("executes batch wait_for='all' fan-in, multi-wave relay (read_only), followup context reuse, steer, and cancel on real Postgres", async () => {
    const { bot, chat, parent } = await setupBot("lifecycle");
    const makeCtx = (runRow: typeof parent) =>
      ({
        deps: { prisma: appPrisma, events: createThreadEvents(appPrisma), jobs },
        run: runRow,
        runId: runRow.id,
        bot,
        thread: chat,
      }) as never;

    // 1. Spawn TWO parallel subagents with wait_for="all" (Wave 1)
    const [alpha, beta] = await runAsSystem("background job run.continue", async () => {
      const a = await startBackgroundHelper(makeCtx(parent), {
        name: "research-alpha",
        task: "gather architecture facts",
        instructions: "",
        access: "read_only",
        waitFor: "all",
        modelProvider: "",
        modelId: "",
        executionId: `exec-alpha-${stamp}`,
        effectKey: `eff-alpha-${stamp}`,
      });
      const b = await startBackgroundHelper(makeCtx(parent), {
        name: "research-beta",
        task: "gather motion benchmarks",
        instructions: "",
        access: "read_only",
        waitFor: "all",
        modelProvider: "",
        modelId: "",
        executionId: `exec-beta-${stamp}`,
        effectKey: `eff-beta-${stamp}`,
      });
      return [a, b] as const;
    });
    expect(alpha).toMatchObject({ ok: true, subagent_id: `exec-alpha-${stamp}` });
    expect(beta).toMatchObject({ ok: true, subagent_id: `exec-beta-${stamp}` });

    // Wait for BOTH helpers to complete AND verify they coalesced into EXACTLY ONE batch wake run!
    await waitForDb(async () => {
      const completedHelpers = await prisma.run.count({
        where: { botId: bot.id, trigger: "helper", status: "completed" },
      });
      const wakes = await prisma.run.findMany({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
      });
      return completedHelpers === 2 && wakes.length >= 1 && wakes[0]!.status === "completed";
    });
    const wave1Wakes = await prisma.run.findMany({
      where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
      include: { task: true },
    });
    expect(wave1Wakes).toHaveLength(1);
    expect(wave1Wakes[0]!.clientNonce).toBe(`helper-batch:${parent.id}`);
    expect(wave1Wakes[0]!.task.prompt).toContain("All 2 subagents in your batch have finished");
    expect(wave1Wakes[0]!.task.prompt).toContain("research-alpha");
    expect(wave1Wakes[0]!.task.prompt).toContain("research-beta");

    // 2. Multi-wave relay: from Wave 1's helper_result run, spawn Wave 2 read_only QA subagent!
    const wave1WakeRun = wave1Wakes[0]!;
    const qaStart = await runAsSystem("background job run.continue", () =>
      startBackgroundHelper(makeCtx(wave1WakeRun), {
        name: "qa-reviewer",
        task: "independent read-only review",
        instructions: "",
        access: "read_only",
        waitFor: "any",
        modelProvider: "",
        modelId: "",
        executionId: `exec-qa-${stamp}`,
        effectKey: `eff-qa-${stamp}`,
      }),
    );
    expect(qaStart).toMatchObject({ ok: true, subagent_id: `exec-qa-${stamp}` });

    await waitForDb(async () => {
      const completedHelpers = await prisma.run.count({
        where: { botId: bot.id, trigger: "helper", status: "completed" },
      });
      const wakes = await prisma.run.findMany({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
      });
      return (
        completedHelpers === 3 && wakes.length === 2 && wakes.every((w) => w.status === "completed")
      );
    });

    // Verify loadRunOrigin still resolves Wave 2's helper_result back to the original root user turn!
    const wave2WakeRun = (
      await prisma.run.findMany({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
        orderBy: { createdAt: "desc" },
        take: 1,
      })
    )[0]!;
    const resolvedOrigin = await loadRunOrigin(prisma, wave2WakeRun);
    expect(resolvedOrigin?.id).toBe(parent.id);

    // 3. manage_subagent(action="list") sees all 3 subagents with access='read_only'
    const listed = await runAsSystem("background job run.continue", () =>
      manageSubagent(makeCtx(wave2WakeRun), { action: "list", effectKey: `eff-list-${stamp}` }),
    );
    expect(listed).toMatchObject({ ok: true, action: "list", active_count: 0 });
    expect((listed as { subagents: unknown[] }).subagents).toHaveLength(3);

    // 4. manage_subagent(action="followup") resumes qa-reviewer on its EXACT EXISTING helperThread!
    const qaRunBefore = await prisma.run.findFirstOrThrow({
      where: { botId: bot.id, trigger: "helper", delegatedFromRunId: wave1WakeRun.id },
    });
    const followup = await runAsSystem("background job run.continue", () =>
      manageSubagent(makeCtx(wave2WakeRun), {
        action: "followup",
        target: `exec-qa-${stamp}`,
        message: "re-verify spacing after fix",
        effectKey: `eff-followup-${stamp}`,
      }),
    );
    expect(followup).toMatchObject({ ok: true, action: "followup", name: "qa-reviewer" });

    await waitForDb(async () => {
      const qaRuns = await prisma.run.findMany({
        where: { threadId: qaRunBefore.threadId, trigger: "helper" },
      });
      const wakes = await prisma.run.findMany({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
      });
      return (
        qaRuns.length === 2 &&
        qaRuns.every((r) => r.status === "completed") &&
        wakes.length === 3 &&
        wakes.every((w) => w.status === "completed")
      );
    });
    const qaRunsAfter = await prisma.run.findMany({
      where: { threadId: qaRunBefore.threadId, trigger: "helper" },
    });
    expect(qaRunsAfter).toHaveLength(2);

    // 5. Wave 3 cap enforced: Wave 3's helper_result CANNOT spawn Wave 4!
    const wave3WakeRun = (
      await prisma.run.findMany({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
        orderBy: { createdAt: "desc" },
        take: 1,
      })
    )[0]!;
    const blockedWave4 = await runAsSystem("background job run.continue", () =>
      startBackgroundHelper(makeCtx(wave3WakeRun), {
        name: "too-deep",
        task: "should be refused",
        instructions: "",
        modelProvider: "",
        modelId: "",
        executionId: `exec-w4-${stamp}`,
        effectKey: `eff-w4-${stamp}`,
      }),
    );
    expect(blockedWave4).toEqual({
      error: expect.stringContaining("wave limit (3) reached"),
    });

    // 6. Steer & Cancel on a live running helper (real Postgres SteeringMessage + claimSteering + cancelRunsInTransaction)
    const slowStart = await runAsSystem("background job run.continue", () =>
      startBackgroundHelper(makeCtx(parent), {
        name: "live-scout",
        task: "keep working on the venue list",
        instructions: "",
        modelProvider: "",
        modelId: "",
        executionId: `exec-live-${stamp}`,
        effectKey: `eff-live-${stamp}`,
      }),
    );
    expect(slowStart).toMatchObject({ ok: true, subagent_id: `exec-live-${stamp}` });
    await waitForDb(async () => {
      const running = await prisma.run.findFirst({
        where: { botId: bot.id, trigger: "helper", status: "running" },
      });
      return Boolean(running);
    });
    const liveHelper = await prisma.run.findFirstOrThrow({
      where: { botId: bot.id, trigger: "helper", status: "running" },
    });

    const steered = await runAsSystem("background job run.continue", () =>
      manageSubagent(makeCtx(parent), {
        action: "steer",
        target: `exec-live-${stamp}`,
        message: "prioritize Tokyo venues first",
        effectKey: `eff-steer-${stamp}`,
      }),
    );
    expect(steered).toMatchObject({ ok: true, action: "steer", name: "live-scout" });

    // Real claimSteering picks up the SteeringMessage row on the helper's thread!
    const claimed = await claimSteering(prisma, {
      threadId: liveHelper.threadId,
      botId: bot.id,
      runId: liveHelper.id,
      leaseOwner: liveHelper.leaseOwner!,
      leaseFence: liveHelper.leaseFence,
      seenIds: [],
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.text).toContain("prioritize Tokyo venues first");

    // Cancel ONLY that live helper via manage_subagent(action="cancel")
    const cancelled = await runAsSystem("background job run.continue", () =>
      manageSubagent(makeCtx(parent), {
        action: "cancel",
        target: `exec-live-${stamp}`,
        effectKey: `eff-cancel-${stamp}`,
      }),
    );
    expect(cancelled).toMatchObject({
      ok: true,
      action: "cancel",
      subagent_id: `exec-live-${stamp}`,
      status: "cancelled",
    });
    const afterCancel = await prisma.run.findUniqueOrThrow({ where: { id: liveHelper.id } });
    expect(afterCancel.status).toBe("cancelled");
    const liveCardMsg = await prisma.message.findUniqueOrThrow({
      where: { id: liveHelper.sourceMessageId! },
    });
    expect(JSON.stringify(liveCardMsg.blocks)).toContain(STOPPED_HELPER_RESULT);
  }, 30_000);
});
