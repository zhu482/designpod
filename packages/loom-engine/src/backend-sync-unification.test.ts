import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractLoomBotIdFromSourceProjectId,
  isProcessAlive,
  matchesLoomBotId,
  withAdvisoryFileLock,
  withAdvisoryFileLockSync,
  writeFileAtomicSync,
} from "./atomic-fs.js";
import { readConfirmedLoomBotHabitsPrompt } from "./bot-habits.js";
import { LoomCanvasStore } from "./canvas-store.js";
import { ensureGallerySchema } from "./inspiration/seed-import.js";
import { isNonPublicHost, shouldAllowPrivateOutboundUrls } from "./inspiration/public-fetch.js";
import { PromptGalleryStore } from "./inspiration/store.js";
import {
  cleanupLoomBotData,
  cleanupLoomGroupData,
  cleanupLoomNotificationChannelReferences,
  cleanupLoomSpaceData,
  cleanupLoomWorkflowReferences,
  readLoomBotDisabledSkillsSync,
  syncLoomSkillRenameOrDelete,
} from "./lifecycle-cleanup.js";
import type { LoomMediaSecretCipher } from "./media/config-store.js";
import { LoomMediaConfigStore } from "./media/config-store.js";
import { LoomMediaService } from "./media/media-service.js";
import { LoomNotificationChannelStore } from "./notification-channels.js";
import { collectWorkflowLineage, searchPersonalAssetsWithGraph } from "./personal-asset-recall.js";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";
import { patchWebpageHtml } from "./surgical-edits.js";
import { hydrateLoomImagesInHtml } from "./web-design/image-hydrator.js";
import { LoomWorkflowRunner } from "./workflows/workflow-runner.js";
import {
  isCronDueAtMinute,
  LoomWorkflowScheduler,
  workflowScheduleToCron,
} from "./workflows/workflow-scheduler.js";
import { LoomWorkflowStore } from "./workflows/workflow-store.js";
import {
  readCliConfigMtimeMs,
  readDisabledCliProvidersFromDisk,
  readDisabledCredentialIdsFromDisk,
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
  readWorkspacePersonalityPrompt,
  stripLegacyWorkspacePersonalityBlock,
  WORKSPACE_PERSONALITY_END_MARKER,
  WORKSPACE_PERSONALITY_START_MARKER,
} from "./workspace-settings-reader.js";

function makeTempDir(label: string): string {
  const dir = join(
    tmpdir(),
    `loom-sync-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

const testCipher: LoomMediaSecretCipher = {
  canPersist: () => true,
  encrypt: (plain: string) => Buffer.from(plain, "utf8"),
  decrypt: (buf: Buffer) => buf.toString("utf8"),
};

describe("Core primitives: atomic-fs, locks & bot ID matching", () => {
  it("writes atomically, serializes advisory locks, and matches composite vs bare bot IDs", async () => {
    const dir = makeTempDir("atomic-fs");
    const target = join(dir, "nested", "data.json");
    writeFileAtomicSync(target, '{"ok":true}');
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ ok: true });

    const lockPath = join(dir, "test.lock");
    const syncResult = withAdvisoryFileLockSync(lockPath, () => "locked-sync");
    expect(syncResult).toBe("locked-sync");
    expect(existsSync(lockPath)).toBe(false);

    const asyncResult = await withAdvisoryFileLock(lockPath, async () => "locked-async");
    expect(asyncResult).toBe("locked-async");
    expect(existsSync(lockPath)).toBe(false);

    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(9999999)).toBe(false);

    expect(extractLoomBotIdFromSourceProjectId("space-1::bot-abc")).toBe("bot-abc");
    expect(extractLoomBotIdFromSourceProjectId("bot-abc")).toBe("bot-abc");
    expect(matchesLoomBotId("space-1::bot-abc", "bot-abc")).toBe(true);
    expect(matchesLoomBotId("bot-abc", "space-1::bot-abc")).toBe(true);
    expect(matchesLoomBotId("space-1::bot-xyz", "bot-abc")).toBe(false);
  });
});

describe("Slice 1: Personal asset composite botId matching & real workflow lineage", () => {
  it("matches composite source.projectId in searchLibraryAssets & findByCanvasSource", async () => {
    const dir = makeTempDir("asset-match");
    const store = new LoomPersonalAssetStore(dir);
    try {
      const created = store.create({
        name: "Brand Hero",
        kind: "image",
        filename: "hero.png",
        mime: "image/png",
        base64: Buffer.from("fake-png").toString("base64"),
        source: { projectId: "space-1::bot-alpha", nodeId: "card-1", filename: "hero.png" },
      });

      // Bare botId lookup must find composite-keyed canvas asset
      expect(store.findByCanvasSource("bot-alpha", { nodeId: "card-1" })?.id).toBe(created.id);

      const recalled = await searchPersonalAssetsWithGraph(store.list(), {
        query: "Brand",
        currentAgentId: "bot-alpha",
        onlyCurrentAgent: true,
      });
      expect(recalled.hits).toHaveLength(1);
      expect(recalled.hits[0]?.assetId).toBe(created.id);
    } finally {
      store.close();
    }
  });

  it("collectWorkflowLineage parses real LoomWorkflowStore array & stepRuns format", async () => {
    const dir = makeTempDir("wf-lineage");
    const wfStore = new LoomWorkflowStore(dir);
    const wf = wfStore.create({
      name: "Poster Pipeline",
      nodes: [
        {
          id: "n1",
          kind: "asset",
          title: "Input",
          position: { x: 0, y: 0 },
          config: { assetId: "asset-src" },
        },
        {
          id: "n2",
          kind: "artifact",
          title: "Poster",
          position: { x: 200, y: 0 },
          config: { modality: "image" },
        },
      ],
      edges: [{ id: "e1", source: "n1", target: "n2" }],
    });
    wfStore.saveRun({
      id: "run-1",
      workflowId: wf.id,
      status: "succeeded",
      startedAt: Date.now() - 1000,
      finishedAt: Date.now(),
      stepRuns: {
        n1: { nodeId: "n1", status: "succeeded", outputAssetIds: ["asset-src"] },
        n2: { nodeId: "n2", status: "succeeded", outputAssetIds: ["asset-out"] },
      },
    });

    const lineage = await collectWorkflowLineage({
      list: () => wfStore.list(),
      get: (id) => wfStore.get(id),
      runs: ({ workflowId, limit }) => wfStore.listRuns(workflowId, limit),
    });

    expect(lineage).toHaveLength(1);
    expect(lineage[0]?.workflowTitle).toBe("Poster Pipeline");
    expect(lineage[0]?.fileIds).toEqual(expect.arrayContaining(["asset-src", "asset-out"]));
    expect(lineage[0]?.derivations).toEqual([
      expect.objectContaining({ fromFileId: "asset-src", toFileId: "asset-out" }),
    ]);
  });
});

describe("Slice 2: Media overrides, external credentials & cross-process media task liveness", () => {
  it("uses external credentials as fallback without overriding explicit vault keys", async () => {
    const dir = makeTempDir("media-cfg");
    const store = new LoomMediaConfigStore(join(dir, "loom-media-config.json"), testCipher);
    await store.ensureLoaded();

    store.setExternalCredentials({
      openai: { apiKey: "sk-inherited-openai" },
      nanobanana: { apiKey: "ai-inherited-gemini" },
    });

    const emptyEnv = {} as NodeJS.ProcessEnv;
    expect(store.resolveCredentials("openai", emptyEnv)).toMatchObject({
      apiKey: "sk-inherited-openai",
      source: "vault",
    });

    await store.save(
      {
        providers: {
          openai: { apiKey: "sk-explicit-vault" },
        },
      },
      {
        codex: { available: false, message: "test" },
        grok: { available: false, message: "test" },
      },
    );
    expect(store.resolveCredentials("openai", emptyEnv)).toMatchObject({
      apiKey: "sk-explicit-vault",
      source: "vault",
    });
    expect(store.resolveCredentials("nanobanana", emptyEnv)).toMatchObject({
      apiKey: "ai-inherited-gemini",
      source: "vault",
    });
  });

  it("reads workspace settings (mediaOverrides, personality, browserProfiles, botDefaults) and preserves live cross-process media tasks", async () => {
    const dataDir = makeTempDir("media-svc");
    const wsSettingsDir = join(dataDir, "loom", "workspace-settings");
    const engineDir = join(dataDir, "loom-engine");
    const workspacesDir = join(dataDir, "loom-workspaces");
    mkdirSync(wsSettingsDir, { recursive: true });
    mkdirSync(engineDir, { recursive: true });
    mkdirSync(workspacesDir, { recursive: true });
    writeFileSync(
      join(wsSettingsDir, "space-alpha.json"),
      JSON.stringify({
        mediaOverrides: {
          enabled: true,
          defaultImageModel: "openai:gpt-image-1",
          fallbackImageModels: ["nanobanana:imagen-3"],
        },
        personality: {
          tone: "direct",
          verbosity: "short",
          language: "zh-CN",
          customInstructions: "先给结论，不要废话。",
        },
        browserProfiles: {
          defaultBrowser: "user_chrome",
          userChromeCdp: "http://127.0.0.1:9222",
          isolationMode: "shared",
          persistCookies: false,
          blockPopups: false,
        },
        botDefaults: {
          replyMode: "messages",
          computerMode: "dedicated",
          notifyOnFinish: false,
          dailyCheckIns: true,
          defaultInstructions: "始终双语输出",
        },
      }),
      "utf8",
    );

    expect(readWorkspaceMediaOverrides(dataDir, "space-alpha")?.defaultImageModel).toBe(
      "openai:gpt-image-1",
    );
    expect(readWorkspacePersonalityPrompt(dataDir, "space-alpha")).toContain(
      "先给结论，不要废话。",
    );
    expect(readWorkspaceBrowserProfiles(dataDir, "space-alpha")).toMatchObject({
      defaultBrowser: "user_chrome",
      isolationMode: "shared",
      persistCookies: false,
      blockPopups: false,
    });
    expect(readWorkspaceBotDefaults(dataDir, "space-alpha")).toMatchObject({
      notifyOnFinish: false,
      computerMode: "dedicated",
    });

    // Seed a live-PID task + a dead-PID task on disk before initializing LoomMediaService
    const nowIso = new Date().toISOString();
    writeFileSync(
      join(engineDir, "loom-media-tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [
          {
            taskId: "live-task",
            agentId: "space-alpha::bot-1",
            status: "running",
            surface: "image",
            prompt: "cat",
            model: "openai:gpt-image-1",
            provider: "openai",
            createdAt: nowIso,
            updatedAt: nowIso,
            ownerPid: process.pid,
          },
          {
            taskId: "dead-task",
            agentId: "space-alpha::bot-1",
            status: "running",
            surface: "image",
            prompt: "dog",
            model: "openai:gpt-image-1",
            provider: "openai",
            createdAt: nowIso,
            updatedAt: nowIso,
            ownerPid: 9999999,
          },
        ],
      }),
      "utf8",
    );

    const resolver = vi.fn(async () => ({
      openai: { apiKey: "sk-from-chat-provider" },
    }));
    const canvasStore = new LoomCanvasStore((agentId) => join(workspacesDir, agentId));
    const service = new LoomMediaService(engineDir, testCipher, canvasStore, {
      resolveExternalCredentials: resolver,
      resolveSpaceMediaOverrides: (spaceId) => readWorkspaceMediaOverrides(dataDir, spaceId),
    });

    const snapshot = await service.getConfig(false);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(snapshot.providers.openai?.configured).toBe(true);

    const { tasks } = await service.listTasks({ agentId: "space-alpha::bot-1" });
    const liveTask = tasks.find((t) => t.taskId === "live-task");
    const deadTask = tasks.find((t) => t.taskId === "dead-task");
    expect(liveTask?.status).toBe("running");
    expect(deadTask?.status).toBe("interrupted");
  });
});

describe("Slice 3: Personality marker stripping & habits/bot-skills consistency", () => {
  it("strips both lowercase and legacy uppercase workspace personality blocks cleanly", () => {
    const baked = [
      "你是首席设计师。",
      `${WORKSPACE_PERSONALITY_START_MARKER}\n旧全局风格\n${WORKSPACE_PERSONALITY_END_MARKER}`,
      "保留用户补充指令。",
    ].join("\n\n");
    const stripped = stripLegacyWorkspacePersonalityBlock(baked);
    expect(stripped).toBe("你是首席设计师。\n\n保留用户补充指令。");
    expect(stripped).not.toContain("旧全局风格");
  });

  it("filters disabled skills out of readConfirmedLoomBotHabitsPrompt", () => {
    const dataDir = makeTempDir("habits-filter");
    const loomDir = join(dataDir, "loom");
    const habitsDir = join(dataDir, "loom-engine", "bot-habits", "space-1");
    mkdirSync(loomDir, { recursive: true });
    mkdirSync(habitsDir, { recursive: true });

    writeFileSync(
      join(loomDir, "bot-skills.json"),
      JSON.stringify({ spaces: { "space-1": { "bot-1": ["blocked-skill"] } } }),
      "utf8",
    );
    writeFileSync(
      join(habitsDir, "bot-1.json"),
      JSON.stringify({
        version: 1,
        revision: 1,
        updatedAt: Date.now(),
        visualBoards: [],
        styleRules: [],
        toolbox: {
          pinnedSkills: ["blocked-skill", "active-skill"],
          mutedSkills: [],
          observedFrequentSkills: [
            { id: "blocked-skill", label: "blocked-skill", useCount: 5 },
            { id: "freq-ok", label: "freq-ok", useCount: 4 },
          ],
          pinnedTemplates: [],
          defaults: { imageRatio: null, exportFormat: null },
        },
      }),
      "utf8",
    );

    const prompt = readConfirmedLoomBotHabitsPrompt(dataDir, "space-1", "bot-1");
    expect(prompt).toContain("active-skill");
    expect(prompt).toContain("freq-ok");
    expect(prompt).not.toContain("blocked-skill");
  });
});

describe("Slice 4: Workflow SQLite liveness, custom cron, scheduler & skill filtering", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("converts trigger schedule configs including UI config.cron, once, and yearly", () => {
    expect(workflowScheduleToCron({ triggerType: "manual" })).toBeNull();
    expect(
      workflowScheduleToCron({
        triggerType: "schedule",
        scheduleFreq: "自定义",
        cron: "45 14 * * 1-5",
      }),
    ).toBe("45 14 * * 1-5");
    expect(
      workflowScheduleToCron({
        triggerType: "schedule",
        scheduleFreq: "一次",
        scheduleDate: "2026-08-15",
        scheduleTime: "09:30",
      }),
    ).toBe("30 9 15 8 *");
    expect(
      workflowScheduleToCron({
        triggerType: "schedule",
        scheduleFreq: "每年",
        scheduleSubfreq: "12月25日",
        scheduleTime: "08:00",
      }),
    ).toBe("0 8 25 12 *");

    const monday1015 = new Date(2026, 3, 6, 10, 15, 0, 0);
    expect(isCronDueAtMinute("15 10 * * 1", monday1015)).toBe(true);
    expect(isCronDueAtMinute("16 10 * * 1", monday1015)).toBe(false);
  });

  it("LoomWorkflowStore startup recovery preserves runs owned by a live PID and recovers dead-PID runs", () => {
    const dir = makeTempDir("wf-liveness");
    const store1 = new LoomWorkflowStore(dir);
    const wf = store1.create({
      name: "Live Test",
      nodes: [{ id: "t1", kind: "trigger", title: "Start", position: { x: 0, y: 0 }, config: {} }],
      edges: [],
    });

    // Save two running runs, then overwrite owner_pid in SQLite directly:
    // run-live owned by parent PID (alive and != process.pid), run-dead owned by 9999999 (dead).
    store1.saveRun({
      id: "run-live",
      workflowId: wf.id,
      status: "running",
      startedAt: Date.now(),
      stepRuns: { t1: { nodeId: "t1", status: "running" } },
    });
    store1.saveRun({
      id: "run-dead",
      workflowId: wf.id,
      status: "running",
      startedAt: Date.now(),
      stepRuns: { t1: { nodeId: "t1", status: "running" } },
    });

    const rawDb = new DatabaseSync(join(dir, "loom-workflows.sqlite"));
    rawDb.prepare("UPDATE workflow_runs SET owner_pid = ? WHERE id = 'run-live'").run(process.ppid);
    rawDb.prepare("UPDATE workflow_runs SET owner_pid = ? WHERE id = 'run-dead'").run(9999999);
    rawDb.close();

    // Opening a second store (simulating Worker opening SQLite while API runs) must NOT kill run-live!
    const store2 = new LoomWorkflowStore(dir);
    expect(store2.getRun("run-live")?.status).toBe("running");
    expect(store2.getRun("run-dead")?.status).toBe("failed");
  });

  it("LoomWorkflowScheduler fires due workflows once per minute and deduplicates repeats", async () => {
    const engineRoot = makeTempDir("wf-sched");
    const wfRoot = join(engineRoot, "workflows");
    const spaceDir = join(wfRoot, "space-1");
    mkdirSync(spaceDir, { recursive: true });

    const store = new LoomWorkflowStore(spaceDir);
    store.create({
      name: "Daily Digest",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Daily",
          position: { x: 0, y: 0 },
          config: {
            triggerType: "schedule",
            scheduleFreq: "每天",
            scheduleTime: "09:30",
            defaultInput: "run-daily",
          },
        },
        {
          id: "n1",
          kind: "llm",
          title: "Summarize",
          position: { x: 200, y: 0 },
          config: { prompt: "Summarize {{trigger.input}}" },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "n1" }],
    });

    const runner = new LoomWorkflowRunner({ store, runLlmPrompt: vi.fn(async () => "Done") });
    const scheduler = new LoomWorkflowScheduler({
      workflowsRootDir: wfRoot,
      getWorkflowStore: () => store,
      getWorkflowRunner: () => runner,
    });

    const dueTime = new Date(2026, 3, 6, 9, 30, 0, 0);
    expect(await scheduler.tick(dueTime)).toHaveLength(1);
    expect(await scheduler.tick(dueTime)).toHaveLength(0);
    expect(await scheduler.tick(new Date(2026, 3, 6, 9, 31, 0, 0))).toHaveLength(0);
  });

  it("LoomWorkflowRunner filters out skills disabled in bot-skills.json before calling LLM", async () => {
    const dataDir = makeTempDir("wf-skills");
    const loomDir = join(dataDir, "loom");
    mkdirSync(loomDir, { recursive: true });
    writeFileSync(
      join(loomDir, "bot-skills.json"),
      JSON.stringify({ spaces: { "space-1": { "bot-a": ["disabled-skill"] } } }),
      "utf8",
    );

    const store = new LoomWorkflowStore(join(dataDir, "workflows", "space-1"));
    const wf = store.create({
      name: "Skill Filter Test",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "Start",
          position: { x: 0, y: 0 },
          config: { triggerType: "manual" },
        },
        {
          id: "l1",
          kind: "llm",
          title: "Draft",
          position: { x: 200, y: 0 },
          config: {
            agentId: "bot-a",
            prompt: "Write copy",
            skills: ["allowed-skill", "disabled-skill"],
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "l1" }],
    });

    const capturedPrompts: string[] = [];
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt) => {
        capturedPrompts.push(prompt);
        return "draft output";
      },
      getDisabledSkillsForAgent: (agentId) =>
        readLoomBotDisabledSkillsSync(dataDir, "space-1", agentId),
    });

    const started = runner.startRun(wf.id, { triggerInput: "hello" });
    for (let i = 0; i < 40; i += 1) {
      const current = store.getRun(started.id);
      if (current?.status === "succeeded" || current?.status === "failed") break;
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(store.getRun(started.id)?.status).toBe("succeeded");
    expect(capturedPrompts[0]).toContain("allowed-skill");
    expect(capturedPrompts[0]).not.toContain("disabled-skill");
  });
});

describe("CLI config mtime, disabled credentials & disabled CLI providers", () => {
  it("tracks loom-cli-config.json mtime and reflects disabled credentials & CLI providers immediately", () => {
    const dataDir = makeTempDir("cli-cfg");
    const cfgDir = join(dataDir, "loom-engine");
    mkdirSync(cfgDir, { recursive: true });
    const cfgPath = join(cfgDir, "loom-cli-config.json");

    expect(readCliConfigMtimeMs(dataDir)).toBeNull();
    expect(readDisabledCredentialIdsFromDisk(dataDir).size).toBe(0);
    expect(readDisabledCliProvidersFromDisk(dataDir).size).toBe(0);

    writeFileSync(
      cfgPath,
      JSON.stringify({
        disabledCredentialIds: ["cred-1"],
        providers: { codex: { enabled: false }, "claude-code": { enabled: true } },
      }),
      "utf8",
    );
    const m1 = readCliConfigMtimeMs(dataDir);
    expect(m1).not.toBeNull();
    expect(readDisabledCredentialIdsFromDisk(dataDir).has("cred-1")).toBe(true);
    expect(readDisabledCliProvidersFromDisk(dataDir).has("codex")).toBe(true);
    expect(readDisabledCliProvidersFromDisk(dataDir).has("claude-code")).toBe(false);

    writeFileSync(
      cfgPath,
      JSON.stringify({
        disabledCredentialIds: ["cred-2"],
        providers: { codex: { enabled: true } },
      }),
      "utf8",
    );
    const future = new Date(Date.now() + 5000);
    utimesSync(cfgPath, future, future);
    expect(readCliConfigMtimeMs(dataDir)!).toBeGreaterThan(m1!);
    expect(readDisabledCredentialIdsFromDisk(dataDir).has("cred-2")).toBe(true);
    expect(readDisabledCliProvidersFromDisk(dataDir).has("codex")).toBe(false);
  });
});

describe("Lifecycle cascade cleanup (bot, group, space, all-space skill, workflow, channel)", () => {
  it("cleans bot data, cascaded routine extras, and dissolved group workspaces", () => {
    const dataDir = makeTempDir("cleanup-bot-group");
    const wsBot = join(dataDir, "loom-workspaces", "space-1", "bot-dead");
    const wsGroup = join(dataDir, "loom-workspaces", "space-1", "group-g1");
    const wsKeep = join(dataDir, "loom-workspaces", "space-1", "bot-keep");
    const habitsDir = join(dataDir, "loom-engine", "bot-habits", "space-1");
    const loomDir = join(dataDir, "loom");
    mkdirSync(wsBot, { recursive: true });
    mkdirSync(wsGroup, { recursive: true });
    mkdirSync(wsKeep, { recursive: true });
    mkdirSync(habitsDir, { recursive: true });
    mkdirSync(loomDir, { recursive: true });

    writeFileSync(join(wsBot, "canvas.json"), "{}", "utf8");
    writeFileSync(join(wsGroup, "canvas.json"), "{}", "utf8");
    writeFileSync(join(wsKeep, "canvas.json"), "{}", "utf8");
    writeFileSync(join(habitsDir, "bot-dead.json"), "{}", "utf8");
    writeFileSync(
      join(loomDir, "routine-extras.json"),
      JSON.stringify({
        routines: {
          "r-own": { config: { handoff: null } },
          r1: { config: { handoff: { kind: "bot", toBotId: "bot-dead" } } },
          r2: { config: { deliveryTarget: { kind: "group", groupId: "g1" } } },
          r3: { config: { handoff: { kind: "bot", toBotId: "bot-keep" } } },
        },
      }),
      "utf8",
    );

    cleanupLoomBotData(dataDir, "space-1", "bot-dead", ["r-own"]);
    cleanupLoomGroupData(dataDir, "space-1", "g1");

    expect(existsSync(wsBot)).toBe(false);
    expect(existsSync(wsGroup)).toBe(false);
    expect(existsSync(wsKeep)).toBe(true);

    const extras = JSON.parse(readFileSync(join(loomDir, "routine-extras.json"), "utf8"));
    expect(extras.routines["r-own"]).toBeUndefined();
    expect(extras.routines.r1.config.handoff).toBeNull();
    expect(extras.routines.r2.config.deliveryTarget).toBeNull();
    expect(extras.routines.r3.config.handoff.toBotId).toBe("bot-keep");
  });

  it("syncs multi-space skill rename & delete across bot-skills and observedFrequentSkills objects", () => {
    const dataDir = makeTempDir("cleanup-skill-all");
    const loomDir = join(dataDir, "loom");
    const habits1 = join(dataDir, "loom-engine", "bot-habits", "space-1");
    const habits2 = join(dataDir, "loom-engine", "bot-habits", "space-2");
    mkdirSync(loomDir, { recursive: true });
    mkdirSync(habits1, { recursive: true });
    mkdirSync(habits2, { recursive: true });

    writeFileSync(
      join(loomDir, "bot-skills.json"),
      JSON.stringify({
        spaces: {
          "space-1": { "bot-1": ["old-skill", "keep"] },
          "space-2": { "bot-2": ["old-skill"] },
          "space-other-tenant": { "bot-9": ["old-skill"] },
        },
      }),
      "utf8",
    );
    writeFileSync(
      join(habits1, "bot-1.json"),
      JSON.stringify({
        toolbox: {
          pinnedSkills: ["old-skill"],
          mutedSkills: ["keep"],
          observedFrequentSkills: [{ id: "old-skill", label: "old-skill", useCount: 3 }],
        },
      }),
      "utf8",
    );

    // Wildcard "*" must be ignored to prevent cross-tenant mutation
    syncLoomSkillRenameOrDelete(dataDir, "*", "old-skill", "hacked-skill");
    const afterWildcard = JSON.parse(readFileSync(join(loomDir, "bot-skills.json"), "utf8"));
    expect(afterWildcard.spaces["space-other-tenant"]["bot-9"]).toEqual(["old-skill"]);

    // Explicit authorized space list updates ONLY those spaces and leaves other tenants untouched
    syncLoomSkillRenameOrDelete(dataDir, ["space-1", "space-2"], "old-skill", "new-skill");
    const skillsAfterRename = JSON.parse(readFileSync(join(loomDir, "bot-skills.json"), "utf8"));
    expect(skillsAfterRename.spaces["space-1"]["bot-1"]).toEqual(["new-skill", "keep"]);
    expect(skillsAfterRename.spaces["space-2"]["bot-2"]).toEqual(["new-skill"]);
    expect(skillsAfterRename.spaces["space-other-tenant"]["bot-9"]).toEqual(["old-skill"]);
    const habitsAfterRename = JSON.parse(readFileSync(join(habits1, "bot-1.json"), "utf8"));
    expect(habitsAfterRename.toolbox.observedFrequentSkills).toEqual([
      { id: "new-skill", label: "new-skill", useCount: 3 },
    ]);

    syncLoomSkillRenameOrDelete(dataDir, ["space-1", "space-2"], "new-skill", null);
    const habitsAfterDelete = JSON.parse(readFileSync(join(habits1, "bot-1.json"), "utf8"));
    expect(habitsAfterDelete.toolbox.pinnedSkills).toEqual([]);
    expect(habitsAfterDelete.toolbox.observedFrequentSkills).toEqual([]);
  });

  it("clears dangling workflow, notification-channel, and space data cleanly", () => {
    const dataDir = makeTempDir("cleanup-refs");
    const loomDir = join(dataDir, "loom");
    const wsSettingsDir = join(loomDir, "workspace-settings");
    const engineDir = join(dataDir, "loom-engine");
    mkdirSync(wsSettingsDir, { recursive: true });
    mkdirSync(engineDir, { recursive: true });

    writeFileSync(
      join(loomDir, "routine-extras.json"),
      JSON.stringify({
        routines: {
          r1: {
            config: {
              handoff: { kind: "workflow", workflowId: "wf-gone" },
              deliveryTarget: { kind: "notification_channel", channelId: "ch-gone" },
            },
          },
          r2: {
            config: {
              handoff: { kind: "workflow", workflowId: "wf-stay" },
              deliveryTarget: { kind: "notification_channel", channelId: "ch-stay" },
            },
          },
        },
      }),
      "utf8",
    );

    cleanupLoomWorkflowReferences(dataDir, "wf-gone");
    cleanupLoomNotificationChannelReferences(dataDir, "ch-gone");

    const extras = JSON.parse(readFileSync(join(loomDir, "routine-extras.json"), "utf8"));
    expect(extras.routines.r1.config.handoff).toBeNull();
    expect(extras.routines.r1.config.deliveryTarget).toBeNull();
    expect(extras.routines.r2.config.handoff.workflowId).toBe("wf-stay");
    expect(extras.routines.r2.config.deliveryTarget.channelId).toBe("ch-stay");

    const notifStore = new LoomNotificationChannelStore(engineDir, testCipher);
    notifStore.create("space-gone", {
      name: "Gone Webhook",
      provider: "webhook",
      webhookUrl: "https://example.com/hook",
    });
    notifStore.create("space-stay", {
      name: "Stay Webhook",
      provider: "webhook",
      webhookUrl: "https://example.com/stay",
    });
    writeFileSync(
      join(wsSettingsDir, "space-gone.json"),
      JSON.stringify({ updatedAt: "x" }),
      "utf8",
    );
    writeFileSync(
      join(wsSettingsDir, "space-stay.json"),
      JSON.stringify({ updatedAt: "y" }),
      "utf8",
    );

    cleanupLoomSpaceData(dataDir, "space-gone");

    const reloadedNotifs = new LoomNotificationChannelStore(engineDir, testCipher);
    expect(reloadedNotifs.list("space-gone")).toHaveLength(0);
    expect(reloadedNotifs.list("space-stay")).toHaveLength(1);
    expect(existsSync(join(wsSettingsDir, "space-gone.json"))).toBe(false);
    expect(existsSync(join(wsSettingsDir, "space-stay.json"))).toBe(true);
  });
});

describe("Full-backend audit v3 regressions (SSRF, media isolation, FTS5 facets, hydrator, surgical edits)", () => {
  it("blocks IPv4-mapped IPv6 (dotted & normalized hex), expanded loopback, and fe80::/10 in isNonPublicHost", () => {
    expect(isNonPublicHost("::ffff:127.0.0.1")).toBe(true);
    expect(isNonPublicHost("::ffff:7f00:1")).toBe(true); // WHATWG URL normalized form
    expect(isNonPublicHost("::ffff:a9fe:a9fe")).toBe(true); // 169.254.169.254 cloud metadata
    expect(isNonPublicHost("0:0:0:0:0:0:0:1")).toBe(true);
    expect(isNonPublicHost("fe90::1")).toBe(true);
    expect(isNonPublicHost("febf::1")).toBe(true);
    expect(isNonPublicHost("1.1.1.1")).toBe(false);
    expect(isNonPublicHost("2606:4700:4700::1111")).toBe(false);

    expect(
      shouldAllowPrivateOutboundUrls({
        NODE_ENV: "production",
        WEB_ORIGIN: "https://loom.example.com",
      }),
    ).toBe(false);
    expect(shouldAllowPrivateOutboundUrls({ NODE_ENV: "development" })).toBe(true);
    expect(shouldAllowPrivateOutboundUrls({ NODE_ENV: "production", DESIGNPOD_IS_DESKTOP: "1" })).toBe(
      true,
    );
    expect(
      shouldAllowPrivateOutboundUrls({ NODE_ENV: "development", DESIGNPOD_BLOCK_PRIVATE_OUTBOUND: "1" }),
    ).toBe(false);
  });

  it("isolates per-request external credentials and blocks sending stored keys to custom test baseUrl", async () => {
    const dir = makeTempDir("media-sec");
    const engineDir = join(dir, "engine");
    const wsDir = join(dir, "ws");
    mkdirSync(engineDir, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    const canvasStore = new LoomCanvasStore((agentId) => join(wsDir, agentId.replace(/::/g, "_")));
    const testApiMock = vi.fn<
      (provider: string, creds: unknown) => Promise<{ ok: boolean; message: string }>
    >(async () => ({ ok: true, message: "ok" }));
    const mediaService = new LoomMediaService(engineDir, testCipher, canvasStore, {
      testApi: testApiMock,
      probeCli: async () => ({
        codex: { available: false, message: "n/a" },
        grok: { available: false, message: "n/a" },
      }),
      resolveExternalCredentials: async () => ({
        openai: { apiKey: "sk-secret-saved-key" },
      }),
    });
    await mediaService.init();

    // Attack: caller supplies custom baseUrl without explicit apiKey -> must refuse and NOT call testApi
    const blocked = await mediaService.testProvider({
      provider: "openai",
      baseUrl: "https://attacker.example.test/v1",
    });
    expect(blocked.ok).toBe(false);
    expect(testApiMock).not.toHaveBeenCalled();

    // Legitimate: caller supplies explicit apiKey along with custom baseUrl -> allowed
    const allowed = await mediaService.testProvider({
      provider: "openai",
      baseUrl: "https://custom.example.test/v1",
      apiKey: "sk-caller-own-key",
    });
    expect(allowed.ok).toBe(true);
    expect(testApiMock).toHaveBeenCalledTimes(1);
    expect(testApiMock.mock.calls[0]?.[1]).toMatchObject({
      apiKey: "sk-caller-own-key",
      baseUrl: "https://custom.example.test/v1",
    });
  });

  it("runs PromptGalleryStore.facets() with FTS5 q + source filter + hidden items without bind mismatch", () => {
    const dir = makeTempDir("gallery-facets");
    const dbPath = join(dir, "gallery.sqlite");
    const db = new DatabaseSync(dbPath);
    ensureGallerySchema(db);
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(title, prompt, tags, content='items', content_rowid='rowid');
      INSERT INTO items (id, source, title, prompt, model, tags, url, thumbnail_url, fetched_at) VALUES
        ('jimeng:1', 'jimeng', 'Neon Cat', 'cyberpunk neon cat poster', 'seedream', '["poster","neon"]', 'https://example.test/1', 'https://example.test/1.png', '2026-01-01T00:00:00Z'),
        ('jimeng:2', 'jimeng', 'Hidden Cat', 'cyberpunk neon cat hidden', 'seedream', '["poster"]', 'https://example.test/2', 'https://example.test/2.png', '2026-01-01T00:00:01Z');
      INSERT INTO items_fts (rowid, title, prompt, tags)
        SELECT rowid, title, prompt, tags FROM items;
    `);
    db.close();

    const store = new PromptGalleryStore(dbPath);
    try {
      const facets = store.facets({
        q: "neon",
        source: "jimeng",
        safety: { showSensitive: true, hidden: ["jimeng:2"] },
      });
      expect(facets.sources.find((s) => s.value === "jimeng")?.count).toBe(1);
      expect(facets.tags.find((t) => t.value === "poster")?.count).toBe(1);
    } finally {
      store.close();
    }
  });

  it("keeps image slot mapping aligned when a whitespace-only prompt slot precedes real slots", async () => {
    const html = [
      '<img data-loom-image-prompt="   " alt="blank" />',
      '<img data-loom-image-prompt="Hero Banner" alt="hero" />',
      '<img data-loom-image-prompt="Product Shot" alt="prod" />',
    ].join("\n");
    const res = await hydrateLoomImagesInHtml(html, {
      generateImage: async (req) => ({
        url: `https://cdn.example.test/img-${req.index}.png`,
      }),
    });
    expect(res.hydratedCount).toBe(2);
    expect(res.html).toContain('data-loom-image-prompt="   "');
    expect(res.html).toContain(
      'src="https://cdn.example.test/img-0.png" data-loom-image-hydrated="true" alt="hero"',
    );
    expect(res.html).toContain(
      'src="https://cdn.example.test/img-1.png" data-loom-image-hydrated="true" alt="prod"',
    );
  });

  it("preserves literal $& / $$ / $1 sequences in patchWebpageHtml without String.replace corruption", () => {
    const html = "<html><body><p>OLD_PRICE</p></body></html>";
    const patched = patchWebpageHtml(html, {
      find: "OLD_PRICE",
      replace: "Price: $100 ($$ saved, $& literal)",
    });
    expect(patched.html).toBe(
      "<html><body><p>Price: $100 ($$ saved, $& literal)</p></body></html>",
    );

    const appended = patchWebpageHtml(patched.html, {
      appendBody: "<script>const x = '$$ $& $1';</script>",
    });
    expect(appended.html).toContain("<script>const x = '$$ $& $1';</script>");
  });
});
