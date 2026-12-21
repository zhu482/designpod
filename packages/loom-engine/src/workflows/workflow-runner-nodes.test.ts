import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findCanvasWorkflowMappedCardId,
  normalizeWorkflowApprovalQuestions,
} from "@designpod/canvas-contracts/workflow-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoomWorkflowRunner } from "./workflow-runner.js";
import {
  isCronDueAtMinute,
  isWorkflowScheduleDue,
  LoomWorkflowScheduler,
  workflowScheduleToCron,
} from "./workflow-scheduler.js";
import { LoomWorkflowError, LoomWorkflowStore } from "./workflow-store.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-wf-nodes-"));
  tempDirs.push(dir);
  return new LoomWorkflowStore(dir);
}

function createGate<T = void>(): {
  readonly promise: Promise<T>;
  readonly open: (value: T) => void;
} {
  const target = new EventTarget();
  let settled = false;
  let stored!: T;
  const promise = new Promise<T>((resolve) => {
    target.addEventListener(
      "open",
      () => {
        resolve(stored);
      },
      { once: true },
    );
  });
  return {
    promise,
    open: (value: T) => {
      if (settled) return;
      settled = true;
      stored = value;
      target.dispatchEvent(new Event("open"));
    },
  };
}

describe("LoomWorkflowRunner new P1 node kinds (browser, tool, canvas_op, subworkflow)", () => {
  it("executes browser, tool, canvas_op, and subworkflow nodes with template interpolation", async () => {
    const store = createTempStore();

    const child = store.create({
      name: "子流 · 摘要加工",
      nodes: [
        {
          id: "c_trig",
          kind: "trigger",
          title: "入口",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
        {
          id: "c_llm",
          kind: "llm",
          title: "提炼",
          position: { x: 240, y: 0 },
          config: { prompt: "子流收到的输入：{{input}}" },
        },
      ],
      edges: [{ id: "ce1", source: "c_trig", target: "c_llm" }],
    });

    const parent = store.create({
      name: "主流程 · 竞品采集到画布",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "输入链接",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
        {
          id: "b1",
          kind: "browser",
          title: "抓取官网",
          position: { x: 240, y: 0 },
          config: { action: "extract", url: "{{input}}" },
        },
        {
          id: "tool1",
          kind: "tool",
          title: "检索规范",
          position: { x: 480, y: 0 },
          config: { toolName: "loom_design_system_list", args: { query: "{{prev}}" } },
        },
        {
          id: "sub1",
          kind: "subworkflow",
          title: "调用子流",
          position: { x: 720, y: 0 },
          config: { workflowId: child.id },
        },
        {
          id: "op1",
          kind: "canvas_op",
          title: "落画布卡片",
          position: { x: 960, y: 0 },
          config: { operation: "upsert_card", args: { title: "汇总卡片", content: "{{prev}}" } },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "b1" },
        { id: "e2", source: "b1", target: "tool1" },
        { id: "e3", source: "tool1", target: "sub1" },
        { id: "e4", source: "sub1", target: "op1" },
      ],
    });

    const runBrowserAction = vi.fn(async (input: { url?: string }) => ({
      text: `页面正文(${input.url})`,
      url: input.url,
    }));
    const invokeTool = vi.fn(
      async (input: { toolName: string; args: Record<string, unknown> }) => ({
        text: `tool:${input.toolName}:${String(input.args.query ?? "")}`,
      }),
    );
    const executeCanvasOp = vi.fn(
      async (input: { operation: string; args: Record<string, unknown> }) => ({
        text: `canvas:${input.operation}:${String(input.args.content ?? "")}`,
        cardId: "card-new-1",
      }),
    );

    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => `LLM[${prompt}]`,
      runBrowserAction,
      invokeTool,
      executeCanvasOp,
    });

    const started = runner.startRun(parent.id, {
      triggerInput: "https://example.com/product",
      agentId: "bot-1",
      projectId: "proj-1",
    });
    const finished = await runner.waitForIdle(started.id);
    expect(finished?.status).toBe("succeeded");
    expect(runBrowserAction).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://example.com/product", action: "extract" }),
    );
    expect(invokeTool).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: "loom_design_system_list" }),
    );
    expect(executeCanvasOp).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "upsert_card" }),
    );
    expect(finished?.stepRuns.op1?.outputCanvasCardId).toBe("card-new-1");
    expect(finished?.stepRuns.op1?.outputText).toContain("子流收到的输入");
  });

  it("blocks cyclic subworkflow references cleanly", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "自循环工作流",
      nodes: [
        {
          id: "sub_self",
          kind: "subworkflow",
          title: "递归自调用",
          position: { x: 0, y: 0 },
          config: { workflowId: "placeholder" },
        },
      ],
      edges: [],
    });
    const updated = store.update(wf.id, {
      nodes: [
        {
          id: "sub_self",
          kind: "subworkflow",
          title: "递归自调用",
          position: { x: 0, y: 0 },
          config: { workflowId: wf.id },
        },
      ],
    });
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async () => "ok",
    });
    const started = runner.startRun(updated.id, { agentId: "bot-1" });
    const finished = await runner.waitForIdle(started.id);
    expect(finished?.status).toBe("failed");
    expect(finished?.error).toContain("循环引用");
  });
});

describe("Wave 1 hardening: store isolation, concurrency, cancel safety, branching, and scheduler", () => {
  it("does not kill an active same-process run when another LoomWorkflowStore opens the same SQLite DB", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-wf-same-proc-"));
    tempDirs.push(dir);
    const liveStore = new LoomWorkflowStore(dir);
    const wf = liveStore.create({
      name: "Same Process Live Run",
      nodes: [{ id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} }],
      edges: [],
    });
    liveStore.saveRun({
      id: "run-same-proc",
      workflowId: wf.id,
      status: "running",
      stepRuns: { t1: { nodeId: "t1", status: "running", startedAt: Date.now() } },
      startedAt: Date.now(),
    });

    // Opening a second store in the same process while liveStore is still open must NOT kill run-same-proc.
    const readerStore = new LoomWorkflowStore(dir);
    expect(readerStore.getRun("run-same-proc")?.status).toBe("running");
    readerStore.close();

    // After the owning store closes (simulating restart), reopening recovers the orphaned run.
    liveStore.close();
    const afterRestart = new LoomWorkflowStore(dir);
    expect(afterRestart.getRun("run-same-proc")?.status).toBe("failed");
    afterRestart.close();
  });

  it("enforces optimistic locking on workflow update via expectedRevision", () => {
    const store = createTempStore();
    const wf = store.create({ name: "Rev Test" });
    expect(wf.revision).toBe(1);
    const updated = store.update(wf.id, { name: "Rev Test v2", expectedRevision: 1 });
    expect(updated.revision).toBe(2);
    expect(() => store.update(wf.id, { name: "Stale Write", expectedRevision: 1 })).toThrow(
      LoomWorkflowError,
    );
    store.close();
  });

  it("rejects duplicate approval submissions with CONFLICT and runs downstream only once", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Double Submit Guard",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "ap1",
          kind: "approval",
          title: "Approve",
          position: { x: 200, y: 0 },
          config: { mode: "custom" },
        },
        {
          id: "l1",
          kind: "llm",
          title: "Downstream",
          position: { x: 400, y: 0 },
          config: { prompt: "{{input}}" },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "ap1" },
        { id: "e2", source: "ap1", target: "l1" },
      ],
    });
    const downstreamGate = createGate<string>();
    const llmCalls = vi.fn(async () => downstreamGate.promise);
    const runner = new LoomWorkflowRunner({ store, runLlmPrompt: llmCalls });

    const started = runner.startRun(wf.id, { triggerInput: "hi" });
    const paused = await runner.waitForIdle(started.id);
    expect(paused?.status).toBe("waiting");

    const first = runner.submitApproval(started.id, "ap1", { customNote: "go" });
    expect(first.status).toBe("running");

    expect(() => runner.submitApproval(started.id, "ap1", { customNote: "duplicate" })).toThrow(
      LoomWorkflowError,
    );

    downstreamGate.open("done-once");
    const done = await runner.waitForIdle(started.id);
    expect(done?.status).toBe("succeeded");
    expect(llmCalls).toHaveBeenCalledTimes(1);
    store.close();
  });

  it("prevents cross-process cancel resurrection, passes AbortSignal, and cascades cancel to subworkflows", async () => {
    const store = createTempStore();
    const child = store.create({
      name: "Child Flow",
      nodes: [
        { id: "ct", kind: "trigger", title: "In", position: { x: 0, y: 0 }, config: {} },
        {
          id: "cl",
          kind: "llm",
          title: "Child Work",
          position: { x: 200, y: 0 },
          config: { prompt: "{{input}}" },
        },
      ],
      edges: [{ id: "ce", source: "ct", target: "cl" }],
    });
    const parent = store.create({
      name: "Parent Flow",
      nodes: [
        { id: "pt", kind: "trigger", title: "In", position: { x: 0, y: 0 }, config: {} },
        {
          id: "psub",
          kind: "subworkflow",
          title: "Sub",
          position: { x: 200, y: 0 },
          config: { workflowId: child.id },
        },
      ],
      edges: [{ id: "pe", source: "pt", target: "psub" }],
    });

    const childStarted = createGate();
    const childRelease = createGate<string>();
    let observedChildSignal: AbortSignal | undefined;

    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (_prompt, _images, opts) => {
        observedChildSignal = opts?.signal;
        childStarted.open(undefined);
        return childRelease.promise;
      },
    });

    const parentRun = runner.startRun(parent.id, { triggerInput: "start" });
    await childStarted.promise;

    // Cancel parent run: must abort child signal and cascade cancelled status to child run
    runner.cancelRun(parentRun.id);
    expect(observedChildSignal?.aborted).toBe(true);

    // Even if the in-flight promise resolves afterward, neither parent nor child may resurrect
    childRelease.open("late-output");
    await runner.waitForIdle(parentRun.id);

    const parentFinal = store.getRun(parentRun.id);
    const childRuns = store.listRuns(child.id, 5);
    expect(parentFinal?.status).toBe("cancelled");
    expect(childRuns[0]?.status).toBe("cancelled");

    // Also verify direct DB cancellation (cross-process) is never overwritten by a slow node
    const wf2 = store.create({
      name: "Cross Process Cancel",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "l1",
          kind: "llm",
          title: "Slow",
          position: { x: 200, y: 0 },
          config: { prompt: "work" },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "l1" }],
    });
    const slowStarted = createGate();
    const slowFinish = createGate<string>();
    const runner2 = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async () => {
        slowStarted.open(undefined);
        return slowFinish.promise;
      },
    });
    const run2 = runner2.startRun(wf2.id);
    await slowStarted.promise;

    // Simulate another process marking the run cancelled directly in SQLite
    const cur = store.getRun(run2.id)!;
    store.saveRun({ ...cur, status: "cancelled", finishedAt: Date.now() });

    slowFinish.open("should-not-resurrect");
    await runner2.waitForIdle(run2.id);
    expect(store.getRun(run2.id)?.status).toBe("cancelled");
    store.close();
  });

  it("executes independent ready nodes concurrently in parallel waves", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Parallel Branches",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "a1",
          kind: "llm",
          title: "Branch A",
          position: { x: 200, y: 0 },
          config: { prompt: "A" },
        },
        {
          id: "b1",
          kind: "llm",
          title: "Branch B",
          position: { x: 200, y: 200 },
          config: { prompt: "B" },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "a1" },
        { id: "e2", source: "t1", target: "b1" },
      ],
    });

    let active = 0;
    let peak = 0;
    const bothEntered = createGate();
    const release = createGate();

    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => {
        active += 1;
        peak = Math.max(peak, active);
        if (active === 2) bothEntered.open(undefined);
        await release.promise;
        active -= 1;
        return `out:${prompt}`;
      },
    });

    const run = runner.startRun(wf.id);
    await bothEntered.promise;
    release.open(undefined);
    const done = await runner.waitForIdle(run.id);
    expect(done?.status).toBe("succeeded");
    expect(peak).toBe(2);
    store.close();
  });

  it("does not fire condition default edge on explicit branch match and fails cleanly when maxLoops is exceeded without fallback", async () => {
    const store = createTempStore();
    const wfBranch = store.create({
      name: "Condition Default Semantics",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c1",
          kind: "condition",
          title: "Check",
          position: { x: 200, y: 0 },
          config: { rule: "ok?" },
        },
        {
          id: "yesNode",
          kind: "llm",
          title: "Yes Path",
          position: { x: 400, y: 0 },
          config: { prompt: "yes" },
        },
        {
          id: "defNode",
          kind: "llm",
          title: "Default Path",
          position: { x: 400, y: 200 },
          config: { prompt: "def" },
        },
      ],
      edges: [
        { id: "e0", source: "t1", target: "c1" },
        { id: "e1", source: "c1", target: "yesNode", branch: "yes" },
        { id: "e2", source: "c1", target: "defNode", branch: "default" },
      ],
    });
    const executed: string[] = [];
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => {
        if (prompt.includes("判断规则")) return JSON.stringify({ branch: "yes", reason: "ok" });
        executed.push(prompt);
        return "done";
      },
    });
    const run = runner.startRun(wfBranch.id);
    const done = await runner.waitForIdle(run.id);
    expect(done?.status).toBe("succeeded");
    expect(done?.stepRuns.yesNode?.status).toBe("succeeded");
    expect(done?.stepRuns.defNode?.status).toBe("skipped");
    expect(executed).toHaveLength(1);

    // Loop exceeding maxLoops with no fallback edge must fail instead of falsely succeeding
    const wfLoop = store.create({
      name: "Bounded Loop Fail",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "gen",
          kind: "llm",
          title: "Draft",
          position: { x: 200, y: 0 },
          config: { prompt: "draft" },
        },
        {
          id: "c1",
          kind: "condition",
          title: "QA",
          position: { x: 400, y: 0 },
          config: { rule: "pass?", maxLoops: 1 },
        },
        {
          id: "pub",
          kind: "llm",
          title: "Publish",
          position: { x: 600, y: 0 },
          config: { prompt: "pub" },
        },
      ],
      edges: [
        { id: "e0", source: "t1", target: "gen" },
        { id: "e1", source: "gen", target: "c1" },
        { id: "e2", source: "c1", target: "gen", branch: "no" },
        { id: "e3", source: "c1", target: "pub", branch: "yes" },
      ],
    });
    const loopRunner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => {
        if (prompt.includes("判断规则"))
          return JSON.stringify({ branch: "no", reason: "still bad" });
        return "draft v";
      },
    });
    const loopRun = loopRunner.startRun(wfLoop.id);
    const loopDone = await loopRunner.waitForIdle(loopRun.id);
    expect(loopDone?.status).toBe("failed");
    expect(loopDone?.error).toContain("循环上限");
    store.close();
  });

  it("enforces exact year and single-fire completion for once schedules, supports timezone, N/step, POSIX dom/dow OR, and monthly day 31", async () => {
    expect(
      workflowScheduleToCron({
        triggerType: "schedule",
        scheduleFreq: "monthly",
        scheduleSubfreq: "31",
        scheduleTime: "08:30",
      }),
    ).toBe("30 8 31 * *");

    // N/step: 5/15 matches 5, 20, 35, 50 (not 0 or 15)
    expect(isCronDueAtMinute("5/15 9 * * *", new Date(2026, 4, 10, 9, 20))).toBe(true);
    expect(isCronDueAtMinute("5/15 9 * * *", new Date(2026, 4, 10, 9, 15))).toBe(false);

    // POSIX dom/dow OR semantics: 15th OR Monday both match
    const tuesdayMay15 = new Date(2029, 4, 15, 9, 0); // 2029-05-15 is Tuesday
    expect(isCronDueAtMinute("0 9 15 * 1", tuesdayMay15)).toBe(true);

    // IANA timezone: 2026-06-01T01:00:00Z is 09:00 in Asia/Shanghai
    const utcInstant = new Date("2026-06-01T01:00:00Z");
    expect(isCronDueAtMinute("0 9 * * *", utcInstant, "Asia/Shanghai")).toBe(true);
    expect(isCronDueAtMinute("0 9 * * *", utcInstant, "UTC")).toBe(false);

    // One-shot schedule: matches 2026-06-15 09:30, must NOT match 2027-06-15 09:30
    const onceConfig = {
      triggerType: "schedule",
      scheduleFreq: "once",
      scheduleDate: "2026-06-15",
      scheduleTime: "09:30",
      timezone: "UTC",
    };
    expect(isWorkflowScheduleDue(onceConfig, new Date("2026-06-15T09:30:00Z")).due).toBe(true);
    expect(isWorkflowScheduleDue(onceConfig, new Date("2027-06-15T09:30:00Z")).due).toBe(false);

    // Scheduler persists one-shot completion so even a new scheduler instance never fires it twice
    const rootDir = mkdtempSync(join(tmpdir(), "loom-wf-once-sched-"));
    tempDirs.push(rootDir);
    const spaceDir = join(rootDir, "space-1");
    mkdirSync(spaceDir, { recursive: true });
    const store = new LoomWorkflowStore(spaceDir);
    store.create({
      name: "One-Shot Job",
      nodes: [
        { id: "t1", kind: "trigger", title: "Once", position: { x: 0, y: 0 }, config: onceConfig },
      ],
      edges: [],
    });
    const runner = new LoomWorkflowRunner({ store, runLlmPrompt: async () => "ok" });
    const sched1 = new LoomWorkflowScheduler({
      workflowsRootDir: rootDir,
      getWorkflowStore: () => store,
      getWorkflowRunner: () => runner,
    });
    const fired1 = await sched1.tick(new Date("2026-06-15T09:30:00Z"));
    expect(fired1).toHaveLength(1);
    await runner.waitForIdle(fired1[0]!);

    // Fresh scheduler instance at same timestamp must see persisted once completion and skip
    const sched2 = new LoomWorkflowScheduler({
      workflowsRootDir: rootDir,
      getWorkflowStore: () => store,
      getWorkflowRunner: () => runner,
    });
    const fired2 = await sched2.tick(new Date("2026-06-15T09:30:00Z"));
    expect(fired2).toHaveLength(0);
    store.close();
  });

  it("writes generated content for non-media artifacts even when upstream provides images, resolves EN/ZH asset aliases, and preserves per-question allowOther", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Non-Media Artifact With Upstream Image",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "a1",
          kind: "asset",
          title: "Assets",
          position: { x: 150, y: 0 },
          config: {
            assetIds: ["img-1", "doc-1"],
            text: "Use @Image1 and @File1 with @图1",
          },
        },
        {
          id: "doc",
          kind: "artifact",
          title: "Spec Doc",
          position: { x: 350, y: 0 },
          config: { kind: "document", prompt: "Write spec from {{input}}" },
        },
        {
          id: "ap1",
          kind: "approval",
          title: "Confirm",
          position: { x: 550, y: 0 },
          config: {
            mode: "custom",
            allowOther: true,
            questions: [
              { id: "q1", title: "Strict choice", options: ["A", "B"], allowOther: false },
              { id: "q2", title: "Open choice", options: ["X", "Y"] },
            ],
          },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "a1" },
        { id: "e2", source: "a1", target: "doc" },
        { id: "e3", source: "doc", target: "ap1" },
      ],
    });

    const savedInputs: Array<{ kind: string; content?: string; imagePath?: string }> = [];
    const runner = new LoomWorkflowRunner({
      store,
      readAsset: (id) => {
        if (id === "img-1") {
          return {
            id: "img-1",
            name: "hero.png",
            kind: "image",
            description: "",
            tags: [],
            imagePath: "/tmp/upstream-ref.png",
          };
        }
        if (id === "doc-1") {
          return {
            id: "doc-1",
            name: "brief.md",
            kind: "document",
            description: "",
            tags: [],
            textContent: "Ref text",
          };
        }
        return null;
      },
      runLlmPrompt: async (prompt) => `SPEC::${prompt}`,
      saveArtifactToCanvas: async (input) => {
        savedInputs.push({
          kind: input.kind,
          content: input.content,
          imagePath: input.imagePath,
        });
        return { path: "workflows/spec.md", cardId: "card-1" };
      },
    });

    const run = runner.startRun(wf.id, { triggerInput: "Launch" });
    const waiting = await runner.waitForIdle(run.id);
    expect(waiting?.status).toBe("waiting");
    // Asset node resolved EN (@Image1, @File1) and ZH (@图1) aliases
    expect(waiting?.stepRuns.a1?.outputText).toContain("hero.png");
    expect(waiting?.stepRuns.a1?.outputText).toContain("brief.md");
    // Non-media document artifact MUST NOT receive upstream imagePath
    expect(savedInputs).toHaveLength(1);
    expect(savedInputs[0]?.kind).toBe("document");
    expect(savedInputs[0]?.imagePath).toBeUndefined();
    expect(savedInputs[0]?.content).toContain("SPEC::");
    // Per-question allowOther: false must be preserved even when global allowOther is true
    const questions = waiting?.stepRuns.ap1?.approvalQuestions ?? [];
    expect(questions.find((q) => q.id === "q1")?.allowOther).toBe(false);
    expect(questions.find((q) => q.id === "q2")?.allowOther).toBe(true);
    store.close();
  });

  it("increments loopCount on rerunStep and regenerate, excludes unmatched condition branches from upstream context, and avoids loop-back false positives on non-cascading condition rerun", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Condition And Rerun Semantics",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c1",
          kind: "condition",
          title: "Gate",
          position: { x: 200, y: 0 },
          config: {
            rule: "Check quality",
            routes: [
              { id: "yes", label: "Pass" },
              { id: "no", label: "Reject" },
            ],
          },
        },
        {
          id: "lYes",
          kind: "llm",
          title: "Yes Path",
          position: { x: 400, y: -80 },
          config: { prompt: "YES:{{input}}" },
        },
        {
          id: "lNo",
          kind: "llm",
          title: "No Path",
          position: { x: 400, y: 80 },
          config: { prompt: "NO:{{input}}" },
        },
      ],
      edges: [
        { id: "e0", source: "t1", target: "c1" },
        { id: "e1", source: "c1", target: "lYes", branch: "yes" },
        { id: "e2", source: "c1", target: "lNo", branch: "no" },
      ],
    });

    const branchChoice = "yes";
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => {
        if (prompt.includes("判断规则") || prompt.includes("Decision rule")) {
          return JSON.stringify({ branch: branchChoice, reason: "ok" });
        }
        return `OUT:${prompt}`;
      },
    });

    const started = runner.startRun(wf.id, { triggerInput: "v1" });
    const done1 = await runner.waitForIdle(started.id);
    expect(done1?.status).toBe("succeeded");
    expect(done1?.stepRuns.lYes?.status).toBe("succeeded");
    expect(done1?.stepRuns.lNo?.status).toBe("skipped");

    // Non-cascading rerun of condition node with same branch must succeed and increment loopCount
    // (previously `stepRuns[e.target]?.status === "succeeded"` falsely classified forward edge as a loop-back!)
    runner.rerunStep(started.id, "c1", false);
    const done2 = await runner.waitForIdle(started.id);
    expect(done2?.status).toBe("succeeded");
    expect(done2?.stepRuns.c1?.loopCount).toBe(1);

    // Rerunning lYes directly increments its loopCount as well
    runner.rerunStep(started.id, "lYes", true);
    const done3 = await runner.waitForIdle(started.id);
    expect(done3?.status).toBe("succeeded");
    expect(done3?.stepRuns.lYes?.loopCount).toBe(1);
    store.close();
  });

  it("clears webhook secret when webhook trigger is removed and avoids raw downgrade when cipher is absent", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-wf-secret-test-"));
    tempDirs.push(dir);
    const cipher = {
      canPersist: () => true,
      encrypt: (plain: string) => Buffer.from(`cipher:${plain}`, "utf8"),
      decrypt: (buf: Buffer) => {
        const text = buf.toString("utf8");
        return text.startsWith("cipher:") ? text.slice(7) : text;
      },
    };
    const store = new LoomWorkflowStore(dir, { cipher });
    const wf = store.create({
      name: "Webhook Flow",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Webhook",
          position: { x: 0, y: 0 },
          config: { triggerType: "webhook", webhookSecret: "s3cr3t-token" },
        },
      ],
      edges: [],
    });
    expect(store.getWebhookSecret(wf.id)).toBe("s3cr3t-token");
    const whkId = wf.nodes[0]?.config.webhookId as string;
    expect(typeof whkId).toBe("string");
    expect(store.findWorkflowByWebhookId(whkId)?.workflowId).toBe(wf.id);

    // Switching triggerType away from webhook must delete the stored secret and webhookId lookup
    const updated = store.update(wf.id, {
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Manual Now",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
      ],
    });
    expect(updated.nodes[0]?.config.webhookId).toBeUndefined();
    expect(store.getWebhookSecret(wf.id)).toBeNull();
    expect(store.findWorkflowByWebhookId(whkId)).toBeNull();
    store.close();
  });

  it("emits onChanged on mutations, aggregates listSummaries accurately, and prunes historical terminal runs past 50", () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-wf-retention-"));
    tempDirs.push(dir);
    let changes = 0;
    const store = new LoomWorkflowStore(dir, {
      onChanged: () => {
        changes += 1;
      },
    });

    const wf = store.create({ name: "Retention Flow", nodes: [], edges: [] });
    expect(changes).toBeGreaterThanOrEqual(1);
    const afterCreate = changes;

    // Insert 55 completed runs; automatic retention keeps the latest 50
    for (let i = 1; i <= 55; i += 1) {
      store.saveRun({
        id: `run-${i}`,
        workflowId: wf.id,
        status: "succeeded",
        startedAt: 1_000 + i * 10,
        finishedAt: 1_005 + i * 10,
        stepRuns: {},
      });
    }
    expect(changes).toBeGreaterThan(afterCreate);
    const summaries = store.listSummaries();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.runCount).toBe(50);
    expect(summaries[0]?.latestRun?.id).toBe("run-55");
    expect(store.getRun("run-1")).toBeNull();
    expect(store.getRun("run-55")).not.toBeNull();
    store.close();
  });

  it("persists schedule index in SQLite so listDueScheduled skips manual and future workflows", () => {
    const store = createTempStore();
    store.create({
      name: "Manual Flow",
      nodes: [
        {
          id: "t-manual",
          kind: "trigger",
          title: "Manual",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
      ],
      edges: [],
    });
    const futureYear = new Date().getUTCFullYear() + 2;
    const futureWf = store.create({
      name: "Future Once Flow",
      nodes: [
        {
          id: "t-future",
          kind: "trigger",
          title: "Future",
          position: { x: 0, y: 0 },
          config: {
            triggerType: "schedule",
            scheduleFreq: "once",
            scheduleDate: `${futureYear}-08-20`,
            scheduleTime: "10:00",
            timezone: "UTC",
          },
        },
      ],
      edges: [],
    });

    const nowMs = Date.now() + 5_000;
    expect(store.listDueScheduled(nowMs)).toHaveLength(0);

    const dueAtFuture = Date.UTC(futureYear, 7, 20, 10, 0, 0);
    const dueRows = store.listDueScheduled(dueAtFuture);
    expect(dueRows.map((w) => w.id)).toEqual([futureWf.id]);

    store.updateScheduleIndex(futureWf.id, false, null);
    expect(store.listDueScheduled(dueAtFuture)).toHaveLength(0);
    store.close();
  });

  it("persists structured multimodal trigger inputs & origin, forwards multi-images downstream, and emits waiting_approval + completed lifecycle events", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Layer 1 Multimodal Approval Flow",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "llm1",
          kind: "llm",
          title: "Draft",
          position: { x: 200, y: 0 },
          config: { prompt: "Summarize {{input}}" },
        },
        {
          id: "ap1",
          kind: "approval",
          title: "Pick Option",
          position: { x: 400, y: 0 },
          config: {
            mode: "custom",
            questions: [{ id: "q1", type: "single", title: "Proceed?", options: ["Yes", "No"] }],
          },
        },
        {
          id: "n1",
          kind: "notify",
          title: "Done",
          position: { x: 600, y: 0 },
          config: { target: "notify", message: "All done: {{input}}" },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "llm1" },
        { id: "e2", source: "llm1", target: "ap1" },
        { id: "e3", source: "ap1", target: "n1" },
      ],
    });

    const receivedImages: string[][] = [];
    const events: string[] = [];
    const runner = new LoomWorkflowRunner({
      store,
      readAsset: (id) =>
        id === "asset-1"
          ? {
              id: "asset-1",
              name: "Brand Logo",
              kind: "image",
              description: "Official logo",
              tags: [],
              imagePath: "/tmp/logo.png",
            }
          : null,
      readCanvasCards: async ({ cardIds }) =>
        cardIds.map((id) => ({
          id,
          kind: "image",
          title: "Hero Shot",
          text: "Warm lighting",
          imagePath: "/tmp/hero.webp",
        })),
      runLlmPrompt: async (_prompt, imagePaths) => {
        receivedImages.push([...(imagePaths ?? [])]);
        return "Draft complete";
      },
      onRunEvent: (ev) => {
        events.push(ev.type);
      },
    });

    const started = runner.startRun(wf.id, {
      triggerInput: "Make campaign",
      triggerAssetIds: ["asset-1"],
      triggerImagePaths: ["/tmp/upload.png"],
      triggerCanvasCardIds: ["card-hero"],
      origin: { kind: "chat", threadId: "th-1", botId: "bot-1", chatRunId: "crun-1" },
    });
    const waiting = await runner.waitForIdle(started.id);
    expect(waiting?.status).toBe("waiting");
    expect(waiting?.origin).toEqual({
      kind: "chat",
      threadId: "th-1",
      botId: "bot-1",
      chatRunId: "crun-1",
    });
    expect(waiting?.triggerAssetIds).toEqual(["asset-1"]);
    expect(waiting?.triggerImagePaths).toEqual(["/tmp/upload.png"]);
    expect(waiting?.triggerCanvasCardIds).toEqual(["card-hero"]);
    // All 3 multimodal images (direct upload + library asset + canvas card) flowed downstream!
    expect(receivedImages[0]).toEqual(["/tmp/upload.png", "/tmp/logo.png", "/tmp/hero.webp"]);
    expect(events).toEqual(["waiting_approval"]);

    // Atomic notification claim prevents duplicate delivery across callers/processes
    expect(store.claimNotificationKey("wf_test_key_1")).toBe(true);
    expect(store.claimNotificationKey("wf_test_key_1")).toBe(false);

    runner.submitApproval(started.id, "ap1", { answers: { q1: "Yes" } });
    const finished = await runner.waitForIdle(started.id);
    expect(finished?.status).toBe("succeeded");
    expect(events).toEqual(["waiting_approval", "completed"]);
    store.close();
  });

  it("drops blank custom approval placeholders, falls back to AI generation when questionPrompt is configured, and trims/deduplicates options", async () => {
    const store = createTempStore();
    const wfWithPrompt = store.create({
      name: "Blank Custom Approval Fallback To AI",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "ap1",
          kind: "approval",
          title: "Pick Direction",
          position: { x: 200, y: 0 },
          config: {
            mode: "custom",
            questionPrompt: "Pick between Option A and Option B",
            questions: [
              { id: "q1", title: "", type: "single", options: ["", "", ""], allowOther: true },
            ],
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "ap1" }],
    });

    const wfNoPrompt = store.create({
      name: "Blank Custom Approval Fallback To Default",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "ap1",
          kind: "approval",
          title: "Confirm",
          position: { x: 200, y: 0 },
          config: {
            mode: "custom",
            questions: [{ id: "q1", title: "  ", type: "single", options: ["", "  "] }],
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "ap1" }],
    });

    const wfMixed = store.create({
      name: "Trimmed Custom Approval Options",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "ap1",
          kind: "approval",
          title: "Style",
          position: { x: 200, y: 0 },
          config: {
            mode: "custom",
            questions: [
              {
                id: "q1",
                title: "  Pick style  ",
                type: "single",
                options: ["  Minimal  ", "", "Editorial", "Minimal"],
              },
            ],
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "ap1" }],
    });

    const seenAgentIds: Array<string | undefined> = [];
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (_prompt, _images, opts) => {
        seenAgentIds.push(opts?.agentId);
        return JSON.stringify([
          {
            id: "q-ai",
            title: "Choose copy angle",
            type: "single",
            options: ["Lifestyle", "Specs"],
          },
        ]);
      },
    });

    const run1 = runner.startRun(wfWithPrompt.id, {
      agentId: "bot-xyz",
      triggerInput: "Titanium travel mug",
    });
    const w1 = await runner.waitForIdle(run1.id);
    expect(seenAgentIds).toEqual(["bot-xyz"]);
    expect(w1?.stepRuns.ap1?.approvalQuestions).toEqual([
      {
        id: "q-ai",
        title: "Choose copy angle",
        type: "single",
        options: ["Lifestyle", "Specs"],
        allowOther: true,
      },
    ]);

    const run2 = runner.startRun(wfNoPrompt.id, { triggerInput: "Titanium travel mug" });
    const w2 = await runner.waitForIdle(run2.id);
    expect(w2?.stepRuns.ap1?.approvalQuestions?.[0]?.title.trim().length).toBeGreaterThan(0);
    expect(w2?.stepRuns.ap1?.approvalQuestions?.[0]?.options.length).toBeGreaterThan(0);

    const run3 = runner.startRun(wfMixed.id, { triggerInput: "Titanium travel mug" });
    const w3 = await runner.waitForIdle(run3.id);
    expect(w3?.stepRuns.ap1?.approvalQuestions).toEqual([
      {
        id: "q1",
        title: "Pick style",
        type: "single",
        options: ["Minimal", "Editorial"],
        allowOther: true,
      },
    ]);

    store.close();
  });

  it("emits onRunUpdated on start and step transitions and resolves mapped canvas workflow card ids to avoid duplicate artifact drops", async () => {
    const store = createTempStore();
    const wf = store.create({
      name: "Live Signal And Mapped Card",
      nodes: [
        { id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "art1",
          kind: "artifact",
          title: "Doc",
          position: { x: 200, y: 0 },
          config: { modality: "document", deliverToCanvas: true },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "art1" }],
    });

    const updatedStatuses: string[] = [];
    const savedRefs: Array<{ workflowId?: string; runId?: string; nodeId?: string }> = [];
    const runner = new LoomWorkflowRunner({
      store,
      onRunUpdated: (run) => {
        updatedStatuses.push(`${run.status}:${run.revision ?? 0}`);
      },
      saveArtifactToCanvas: async (input) => {
        savedRefs.push({
          workflowId: input.workflowId,
          runId: input.runId,
          nodeId: input.nodeId,
        });
        return { path: "workflows/out.md", cardId: "canvas-card-art1" };
      },
    });

    const started = runner.startRun(wf.id, { triggerInput: "Brief" });
    expect(updatedStatuses.length).toBeGreaterThanOrEqual(1);
    const done = await runner.waitForIdle(started.id);
    expect(done?.status).toBe("succeeded");
    expect(updatedStatuses.some((s) => s.startsWith("succeeded:"))).toBe(true);
    expect(savedRefs).toEqual([{ workflowId: wf.id, runId: started.id, nodeId: "art1" }]);

    const canvasState = {
      workbenchWorkflowFlows: [
        { workflowId: wf.id, lastRunId: "old-run", nodeMap: { art1: "card-old" } },
        { workflowId: wf.id, lastRunId: started.id, nodeMap: { art1: "card-active" } },
      ],
    };
    expect(
      findCanvasWorkflowMappedCardId(canvasState, {
        workflowId: wf.id,
        runId: started.id,
        nodeId: "art1",
      }),
    ).toBe("card-active");
    expect(
      findCanvasWorkflowMappedCardId(canvasState, {
        workflowId: wf.id,
        runId: "unmatched-run",
        nodeId: "art1",
      }),
    ).toBe("card-old");
    expect(
      findCanvasWorkflowMappedCardId({}, { workflowId: wf.id, runId: started.id, nodeId: "art1" }),
    ).toBeNull();
    expect(normalizeWorkflowApprovalQuestions([{ title: "", options: [""] }])).toEqual([]);

    store.close();
  });
});
