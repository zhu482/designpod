import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LoomCanvasStore } from "../canvas-store.js";
import type { LoomMediaSecretCipher } from "./config-store.js";
import { LoomMediaService } from "./media-service.js";

const noopCipher: LoomMediaSecretCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(value, "utf8"),
  decrypt: (buf) => buf.toString("utf8"),
};

// Minimal valid 1x1 PNG bytes for image rendering tests.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=",
  "base64",
);

describe("LoomMediaService clientRequestId & canvas taskId alignment", () => {
  it("lists scoped canvas tasks by either real taskId or optimistic canvas-<clientRequestId> without leaking across agents", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-sync-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async () => ({
          bytes: TINY_PNG,
          suggestedExt: ".png",
          providerNote: "mock-codex",
        }),
      });

      const agentA = "spaceA::bot1";
      const agentB = "spaceB::bot1";
      const requestId = "11111111-2222-4333-8444-555555555555";
      const accepted = await service.generate({
        agentId: agentA,
        projectId: "proj-1",
        surface: "image",
        model: "codex-gpt-image-2",
        prompt: "a dog",
        clientRequestId: requestId,
        output: "outputs/images/dog.png",
      });

      expect(accepted.clientRequestId).toBe(requestId);
      expect(accepted.taskId).toMatch(new RegExp(`^canvas-[0-9a-f]{10}-${requestId}$`));

      const done = await service.waitForTask(accepted.taskId, 5_000);
      expect(done.status).toBe("done");

      // Query by canonical taskId succeeds.
      const byCanonical = await service.listTasks({
        agentId: agentA,
        taskIds: [accepted.taskId],
        includeDone: true,
      });
      expect(byCanonical.tasks).toHaveLength(1);
      expect(byCanonical.tasks[0]?.taskId).toBe(accepted.taskId);
      expect(byCanonical.tasks[0]?.clientRequestId).toBe(requestId);

      // Query by pre-202 optimistic canvas-<clientRequestId> also resolves for the same agent.
      const byOptimistic = await service.listTasks({
        agentId: agentA,
        taskIds: [`canvas-${requestId}`],
        includeDone: true,
      });
      expect(byOptimistic.tasks).toHaveLength(1);
      expect(byOptimistic.tasks[0]?.taskId).toBe(accepted.taskId);

      // Tenant isolation: another agent cannot resolve Agent A's task even with same clientRequestId or canonical ID.
      const byOtherAgent = await service.listTasks({
        agentId: agentB,
        taskIds: [`canvas-${requestId}`, accepted.taskId],
        includeDone: true,
      });
      expect(byOtherAgent.tasks).toHaveLength(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reconciles running/failed cards and clears cutoutTaskId even when canvas state still holds optimistic canvas-<clientRequestId>", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-reconcile-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      let releaseRender!: () => void;
      const renderGate = new Promise<void>((resolve) => {
        releaseRender = resolve;
      });
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async () => {
          await renderGate;
          return {
            bytes: TINY_PNG,
            suggestedExt: ".png",
            providerNote: "mock-codex-cutout",
          };
        },
      });

      const agentId = "spaceA::bot2";
      const projectId = "default";
      const requestId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
      const optimisticTaskId = `canvas-${requestId}`;
      const derivativeId = "cutout-card-1";
      const sourceId = "source-img-1";

      await store.writeFile({
        agentId,
        path: "outputs/images/source.png",
        base64: TINY_PNG.toString("base64"),
      });

      await store.patchCanvasState({
        agentId,
        projectId,
        base: {},
        expectedRevision: 0,
        changes: {
          workbenchImages: [
            {
              id: sourceId,
              name: "source.png",
              path: "outputs/images/source.png",
              status: "ready",
              cutoutTaskId: optimisticTaskId,
            },
            {
              id: derivativeId,
              name: "source-cutout.png",
              status: "generating",
              taskId: optimisticTaskId,
              cutoutTaskId: optimisticTaskId,
              cutoutSourceImageId: sourceId,
              generatingStartedAt: Date.now() - 10 * 60 * 1000,
            },
          ],
        },
      });

      const accepted = await service.generate({
        agentId,
        projectId,
        surface: "image",
        model: "codex-gpt-image-2",
        operation: "cutout",
        image: "outputs/images/source.png",
        clientRequestId: requestId,
        output: "outputs/images/cutout.png",
        canvasDelivery: {
          nodeId: derivativeId,
          kind: "image",
          basePath: "",
          baseVersion: "",
          fileUrl: "loom-file://agent/spaceA::bot2/outputs/images/cutout.png",
        },
      });

      // While running in-flight, startup/stale reconciliation must NOT falsely mark the card failed.
      const changedWhileRunning = await service.reconcileCanvasGeneratingCards(agentId, projectId, {
        isStartupRecovery: true,
      });
      expect(changedWhileRunning).toBe(false);

      releaseRender();
      const finished = await service.waitForTask(accepted.taskId, 5_000);
      expect(finished.status).toBe("done");

      // After delivery, the derivative is ready with canonical taskId AND source cutoutTaskId is cleared.
      const canvas = await store.getCanvasState(agentId, projectId);
      const images = canvas.state.workbenchImages as Array<Record<string, unknown>>;
      const updatedSource = images.find((item) => item.id === sourceId);
      const updatedDerivative = images.find((item) => item.id === derivativeId);
      expect(updatedSource?.cutoutTaskId).toBeUndefined();
      expect(updatedDerivative?.status).toBe("ready");
      expect(updatedDerivative?.taskId).toBe(accepted.taskId);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("marks orphaned running tasks interrupted with failed canvasDelivery on reload and heals optimistic canvas cards", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-orphan-")));
    const workspacesRoot = join(root, "workspaces");
    const dataDir = join(root, "data");
    mkdirSync(workspacesRoot, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const agentId = "spaceA::bot3";
      const projectId = "default";
      const requestId = "99999999-8888-4777-8666-555555555555";
      const optimisticTaskId = `canvas-${requestId}`;
      const nodeId = `img-slot-media-${optimisticTaskId}`;

      await store.patchCanvasState({
        agentId,
        projectId,
        base: {},
        expectedRevision: 0,
        changes: {
          workbenchImages: [
            {
              id: nodeId,
              name: "gen.png",
              status: "generating",
              taskId: optimisticTaskId,
              slotId: `media-${optimisticTaskId}`,
              generatingStartedAt: Date.now(),
            },
          ],
        },
      });

      // Simulate a previous process that died mid-run (dead ownerPid).
      const { createHash } = await import("node:crypto");
      const { writeFileSync } = await import("node:fs");
      const scopedTaskId = `canvas-${createHash("sha1").update(agentId).digest("hex").slice(0, 10)}-${requestId}`;
      writeFileSync(
        join(dataDir, "loom-media-tasks.json"),
        JSON.stringify({
          version: 1,
          tasks: [
            {
              taskId: scopedTaskId,
              agentId,
              projectId,
              clientRequestId: requestId,
              surface: "image",
              status: "running",
              model: "grok-cli-imagine",
              provider: "grok-cli",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              canvasDeliveryOwned: true,
              canvasDelivery: { nodeId, status: "pending" },
              ownerPid: 999999,
            },
          ],
        }),
      );

      const service = new LoomMediaService(dataDir, noopCipher, store, {
        host: { registerSecretValue: () => undefined },
      });

      // Frontend polling with optimistic canvas-<clientRequestId> immediately gets the interrupted record.
      const listed = await service.listTasks({
        agentId,
        taskIds: [optimisticTaskId],
        includeDone: true,
      });
      expect(listed.tasks).toHaveLength(1);
      expect(listed.tasks[0]?.taskId).toBe(scopedTaskId);
      expect(listed.tasks[0]?.status).toBe("interrupted");
      expect(listed.tasks[0]?.canvasDelivery?.status).toBe("failed");

      // Reconcile heals the generating card to failed with the task's actual error.
      await service.reconcileCanvasGeneratingCards(agentId, projectId);
      const canvas = await store.getCanvasState(agentId, projectId);
      const healed = (canvas.state.workbenchImages as Array<Record<string, unknown>>).find(
        (item) => item.id === nodeId,
      );
      expect(healed?.status).toBe("failed");
      expect(String(healed?.error || "")).toContain("中断");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("clears orphaned source cutoutTaskId when cutout is interrupted or its derivative card was deleted", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-cutout-heal-")));
    const workspacesRoot = join(root, "workspaces");
    const dataDir = join(root, "data");
    mkdirSync(workspacesRoot, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const agentId = "spaceA::bot4";
      const projectId = "default";
      const reqInterrupted = "11111111-2222-4333-8444-555555555555";
      const reqDeleted = "66666666-7777-4888-8999-aaaaaaaaaaaa";
      const { createHash } = await import("node:crypto");
      const { writeFileSync } = await import("node:fs");
      const hash = createHash("sha1").update(agentId).digest("hex").slice(0, 10);
      const interruptedTaskId = `canvas-${hash}-${reqInterrupted}`;
      const deletedTaskId = `canvas-${hash}-${reqDeleted}`;

      await store.patchCanvasState({
        agentId,
        projectId,
        base: {},
        expectedRevision: 0,
        changes: {
          workbenchImages: [
            {
              id: "src-interrupted",
              name: "dog.png",
              path: "outputs/images/dog.png",
              status: "ready",
              cutoutTaskId: interruptedTaskId,
            },
            {
              id: "cut-interrupted",
              name: "dog-cutout.png",
              status: "generating",
              assetKind: "cutout",
              taskId: interruptedTaskId,
              cutoutTaskId: interruptedTaskId,
              cutoutSourceImageId: "src-interrupted",
              generatingStartedAt: Date.now(),
            },
            {
              id: "src-orphan",
              name: "cat.png",
              path: "outputs/images/cat.png",
              status: "ready",
              // Derivative card was already deleted/removed, leaving source stuck on cutoutTaskId.
              cutoutTaskId: deletedTaskId,
            },
          ],
        },
      });

      writeFileSync(
        join(dataDir, "loom-media-tasks.json"),
        JSON.stringify({
          version: 1,
          tasks: [
            {
              taskId: interruptedTaskId,
              agentId,
              projectId,
              clientRequestId: reqInterrupted,
              surface: "image",
              status: "running",
              model: "codex-gpt-image-2",
              provider: "codex-cli",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              canvasDeliveryOwned: true,
              canvasDelivery: { nodeId: "cut-interrupted", status: "pending" },
              ownerPid: 999999,
            },
            {
              taskId: deletedTaskId,
              agentId,
              projectId,
              clientRequestId: reqDeleted,
              surface: "image",
              status: "interrupted",
              error: "应用重启，生图任务已中断",
              model: "codex-gpt-image-2",
              provider: "codex-cli",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              canvasDeliveryOwned: true,
              canvasDelivery: { nodeId: "cut-deleted", status: "failed" },
              ownerPid: 999999,
            },
          ],
        }),
      );

      const service = new LoomMediaService(dataDir, noopCipher, store, {
        host: { registerSecretValue: () => undefined },
      });

      await service.reconcileCanvasGeneratingCards(agentId, projectId, {
        isStartupRecovery: true,
      });

      const canvas = await store.getCanvasState(agentId, projectId);
      const images = canvas.state.workbenchImages as Array<Record<string, unknown>>;
      const srcInterrupted = images.find((item) => item.id === "src-interrupted");
      const cutInterrupted = images.find((item) => item.id === "cut-interrupted");
      const srcOrphan = images.find((item) => item.id === "src-orphan");

      expect(cutInterrupted?.status).toBe("failed");
      expect(cutInterrupted?.cutoutTaskId).toBeUndefined();
      expect(srcInterrupted?.cutoutTaskId).toBeUndefined();
      expect(srcOrphan?.cutoutTaskId).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("clears source cutoutTaskId when a cutout job fails after its derivative card was deleted", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-cutout-del-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      let releaseFail!: () => void;
      const failGate = new Promise<void>((resolve) => {
        releaseFail = resolve;
      });
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async () => {
          await failGate;
          throw new Error("codex transient error");
        },
      });

      const agentId = "spaceA::bot5";
      const projectId = "default";
      const requestId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
      const optimisticTaskId = `canvas-${requestId}`;

      await store.writeFile({
        agentId,
        path: "outputs/images/source.png",
        base64: TINY_PNG.toString("base64"),
      });

      // Derivative card was deleted by user while source still holds cutoutTaskId.
      await store.patchCanvasState({
        agentId,
        projectId,
        base: {},
        expectedRevision: 0,
        changes: {
          workbenchImages: [
            {
              id: "src-1",
              name: "source.png",
              path: "outputs/images/source.png",
              status: "ready",
              cutoutTaskId: optimisticTaskId,
            },
          ],
        },
      });

      const accepted = await service.generate({
        agentId,
        projectId,
        surface: "image",
        model: "codex-gpt-image-2",
        operation: "cutout",
        image: "outputs/images/source.png",
        clientRequestId: requestId,
        output: "outputs/images/cutout.png",
        canvasDelivery: {
          nodeId: "cut-already-deleted",
          kind: "image",
          basePath: "",
          baseVersion: "",
          fileUrl: "loom-file://agent/spaceA::bot5/outputs/images/cutout.png",
        },
      });

      releaseFail();
      const finished = await service.waitForTask(accepted.taskId, 5_000);
      expect(finished.status).toBe("failed");

      const canvas = await store.getCanvasState(agentId, projectId);
      const src = (canvas.state.workbenchImages as Array<Record<string, unknown>>).find(
        (item) => item.id === "src-1",
      );
      expect(src?.cutoutTaskId).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("LoomMediaService multi-instance custom media APIs", () => {
  it("supports multiple named custom image, video, and music APIs, dispatches each independently, and cleans up defaults on delete", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-multi-custom-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const renderedCalls: Array<{
        kind: "image" | "video" | "music";
        provider: string;
        baseUrl?: string;
        model?: string;
        apiKey?: string;
      }> = [];
      const testedCalls: Array<{ provider: string; baseUrl?: string; apiKey?: string }> = [];

      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: false, message: "off" },
          grok: { available: false, message: "off" },
        }),
        testApi: async (provider, credentials) => {
          testedCalls.push({
            provider,
            baseUrl: credentials.baseUrl,
            apiKey: credentials.apiKey,
          });
          return { ok: true, message: "reachable", latencyMs: 18 };
        },
        renderApi: async (req) => {
          renderedCalls.push({
            kind: "image",
            provider: req.model.provider,
            baseUrl: req.credentials.baseUrl,
            model: req.credentials.model,
            apiKey: req.credentials.apiKey,
          });
          return { bytes: TINY_PNG, suggestedExt: ".png", providerNote: "custom-img" };
        },
        renderApiVideo: async (req) => {
          renderedCalls.push({
            kind: "video",
            provider: req.model.provider,
            baseUrl: req.credentials.baseUrl,
            model: req.credentials.model,
            apiKey: req.credentials.apiKey,
          });
          return {
            bytes: Buffer.from("mp4-bytes"),
            suggestedExt: ".mp4",
            providerNote: "custom-vid",
          };
        },
        renderApiMusic: async (req) => {
          renderedCalls.push({
            kind: "music",
            provider: req.model.provider,
            baseUrl: req.credentials.baseUrl,
            model: req.credentials.model,
            apiKey: req.credentials.apiKey,
          });
          return {
            bytes: Buffer.from("mp3-bytes"),
            suggestedExt: ".mp3",
            providerNote: "custom-mus",
          };
        },
      });
      await service.init();

      // 1. Keyless test works for an unsaved dynamic custom API URL.
      const preSaveTest = await service.testProvider({
        provider: "custom-image:local-comfy",
        baseUrl: "http://127.0.0.1:8188/v1",
        model: "flux-pro",
      });
      expect(preSaveTest.ok).toBe(true);
      expect(testedCalls[0]).toEqual({
        provider: "custom-image:local-comfy",
        baseUrl: "http://127.0.0.1:8188/v1",
        apiKey: undefined,
      });

      // 2. Save two custom image APIs (even with the SAME wire model name!), plus custom video and music APIs.
      const saved = await service.saveConfig({
        defaultImageModel: "custom-image:gateway-b",
        fallbackImageModels: ["custom-image:gateway-a"],
        providers: {
          "custom-image:gateway-a": {
            label: "Company Gateway A",
            baseUrl: "https://gw-a.example/v1",
            apiKey: "key-a-secret-1234",
            model: "flux-pro",
          },
          "custom-image:gateway-b": {
            label: "Local ComfyUI",
            baseUrl: "http://127.0.0.1:8188/v1",
            model: "flux-pro",
          },
          "custom-video:vid-relay": {
            label: "Video Relay",
            baseUrl: "https://vid.example/v1",
            apiKey: "vid-key-9999",
            model: "sora-2",
          },
          "custom-music:mus-relay": {
            label: "Music Relay",
            baseUrl: "https://mus.example/v1",
            model: "music-2.0",
          },
        },
      });

      expect(saved.providers["custom-image:gateway-a"]).toMatchObject({
        configured: true,
        label: "Company Gateway A",
        baseUrl: "https://gw-a.example/v1",
        model: "flux-pro",
      });
      expect(saved.providers["custom-image:gateway-b"]).toMatchObject({
        configured: true,
        label: "Local ComfyUI",
        baseUrl: "http://127.0.0.1:8188/v1",
        model: "flux-pro",
      });

      // 3. getModels() surfaces all dynamic providers & non-colliding model IDs.
      const catalog = service.getModels("zh-CN");
      expect(catalog.providers.find((p) => p.id === "custom-image:gateway-a")?.label).toBe(
        "Company Gateway A",
      );
      expect(catalog.providers.find((p) => p.id === "custom-image:gateway-b")?.label).toBe(
        "Local ComfyUI",
      );
      expect(catalog.image.find((m) => m.id === "custom-image:gateway-a")?.label).toBe("flux-pro");
      expect(catalog.image.find((m) => m.id === "custom-image:gateway-b")?.label).toBe("flux-pro");
      expect(catalog.video.find((m) => m.id === "custom-video:vid-relay")?.label).toBe("sora-2");
      expect(catalog.music?.find((m) => m.id === "custom-music:mus-relay")?.label).toBe(
        "music-2.0",
      );

      // 4. Generate routes to each distinct dynamic custom API with its own credentials & baseUrl.
      const imgTaskA = await service.generate({
        agentId: "spaceA::bot-custom",
        projectId: "p1",
        model: "custom-image:gateway-a",
        prompt: "cat",
        output: "outputs/images/a.png",
      });
      await service.waitForTask(imgTaskA.taskId, 5_000);

      const vidTask = await service.generate({
        agentId: "spaceA::bot-custom",
        projectId: "p1",
        model: "custom-video:vid-relay",
        prompt: "ocean waves",
        output: "outputs/videos/v.mp4",
      });
      await service.waitForTask(vidTask.taskId, 5_000);

      const musTask = await service.generate({
        agentId: "spaceA::bot-custom",
        projectId: "p1",
        model: "custom-music:mus-relay",
        prompt: "ambient piano",
        output: "outputs/audio/m.mp3",
      });
      await service.waitForTask(musTask.taskId, 5_000);

      expect(renderedCalls).toEqual([
        {
          kind: "image",
          provider: "custom-image:gateway-a",
          baseUrl: "https://gw-a.example/v1",
          model: "flux-pro",
          apiKey: "key-a-secret-1234",
        },
        {
          kind: "video",
          provider: "custom-video:vid-relay",
          baseUrl: "https://vid.example/v1",
          model: "sora-2",
          apiKey: "vid-key-9999",
        },
        {
          kind: "music",
          provider: "custom-music:mus-relay",
          baseUrl: "https://mus.example/v1",
          model: "music-2.0",
          apiKey: undefined,
        },
      ]);

      // 5. Deleting a dynamic custom API removes it from config, catalog, default, and fallbacks.
      const afterDelete = await service.saveConfig({
        providers: {
          "custom-image:gateway-b": { delete: true },
          "custom-image:gateway-a": { delete: true },
        },
      });
      expect(afterDelete.providers["custom-image:gateway-a"]).toBeUndefined();
      expect(afterDelete.providers["custom-image:gateway-b"]).toBeUndefined();
      expect(afterDelete.defaultImageModel).toBeUndefined();
      expect(afterDelete.fallbackImageModels).toBeUndefined();
      const catalogAfter = service.getModels("zh-CN");
      expect(catalogAfter.providers.some((p) => p.id === "custom-image:gateway-a")).toBe(false);
      expect(catalogAfter.image.some((m) => m.id === "custom-image:gateway-b")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("auto-compresses oversized (>16 MB) reference images instead of hard-failing", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-oversize-ref-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const agentId = "spaceA::bot-oversize";
      const workspaceDir = join(workspacesRoot, "spaceA__bot-oversize");
      const inputsDir = join(workspaceDir, "inputs");
      mkdirSync(inputsDir, { recursive: true });

      // Build a real 2400x2400 uncompressed 24-bit BMP (~17.28 MB > 16 MB limit).
      const width = 2400;
      const height = 2400;
      const rowSize = width * 3;
      const pixelDataSize = rowSize * height;
      const fileSize = 54 + pixelDataSize;
      const bmp = Buffer.alloc(fileSize);
      bmp.write("BM", 0, 2, "ascii");
      bmp.writeUInt32LE(fileSize, 2);
      bmp.writeUInt32LE(54, 10);
      bmp.writeUInt32LE(40, 14);
      bmp.writeInt32LE(width, 18);
      bmp.writeInt32LE(height, 22);
      bmp.writeUInt16LE(1, 26);
      bmp.writeUInt16LE(24, 28);
      bmp.writeUInt32LE(pixelDataSize, 34);
      // Fill with a smooth gradient so it compresses cleanly into a valid JPEG.
      for (let y = 0; y < height; y += 1) {
        const offset = 54 + y * rowSize;
        bmp.fill((y * 255) / height, offset, offset + rowSize);
      }
      const oversizeRel = "inputs/huge-ref.bmp";
      const oversizeAbs = await store.resolveSafeFilePath(agentId, oversizeRel);
      mkdirSync(join(oversizeAbs, ".."), { recursive: true });
      writeFileSync(oversizeAbs, bmp);
      expect(statSync(oversizeAbs).size).toBeGreaterThan(16 * 1024 * 1024);

      const receivedRefPaths: string[] = [];
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async (req) => {
          receivedRefPaths.push(...(req.referencePaths ?? []));
          return {
            bytes: TINY_PNG,
            suggestedExt: ".png",
            providerNote: "mock-codex-oversize",
          };
        },
      });

      const accepted = await service.generate({
        agentId,
        projectId: "proj-oversize",
        surface: "image",
        model: "codex-gpt-image-2",
        prompt: "enhance lighting",
        image: oversizeRel,
        output: "outputs/images/enhanced.png",
      });
      const done = await service.waitForTask(accepted.taskId, 15_000);
      expect(done.status).toBe("done");
      expect(receivedRefPaths).toHaveLength(1);
      expect(receivedRefPaths[0]).not.toBe(oversizeAbs);
      expect(receivedRefPaths[0]?.endsWith(".jpg")).toBe(true);
      const compressedSize = statSync(receivedRefPaths[0]!).size;
      expect(compressedSize).toBeGreaterThan(0);
      expect(compressedSize).toBeLessThan(2 * 1024 * 1024);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("retries once automatically on transient network/429 error when only one CLI provider is configured", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-single-retry-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      let attempts = 0;
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error("fetch failed: ECONNRESET");
          }
          return {
            bytes: TINY_PNG,
            suggestedExt: ".png",
            providerNote: "mock-codex-retried",
          };
        },
      });

      const accepted = await service.generate({
        agentId: "spaceA::bot-retry",
        projectId: "proj-retry",
        surface: "image",
        model: "codex-gpt-image-2",
        prompt: "minimal ceramic vase",
        output: "outputs/images/vase.png",
      });
      const done = await service.waitForTask(accepted.taskId, 5_000);
      expect(done.status).toBe("done");
      expect(attempts).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("cancels a running task via cancelTask and marks status cancelled", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-cancel-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      let releaseRender!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseRender = resolve;
      });
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCodexCli: async () => {
          await gate;
          return {
            bytes: TINY_PNG,
            suggestedExt: ".png",
            providerNote: "mock-codex",
          };
        },
      });

      const accepted = await service.generate({
        agentId: "spaceA::bot-cancel",
        projectId: "proj-cancel",
        surface: "image",
        model: "codex-gpt-image-2",
        prompt: "stormy coastline",
        output: "outputs/images/coast.png",
      });
      const cancelled = await service.cancelTask("spaceA::bot-cancel", accepted.taskId, "en");
      expect(cancelled).not.toBeNull();
      expect(cancelled?.status).toBe("cancelled");
      releaseRender();
      const settled = await service.waitForTask(accepted.taskId, 5_000);
      expect(settled.status).toBe("cancelled");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("delivers speech synthesis audio to canvas audio node with multi-version history and route metadata", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-audio-speech-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const agentId = "spaceA::bot-audio";
      const projectId = "default";
      await store.patchCanvasState({
        agentId,
        projectId,
        expectedRevision: 0,
        base: {},
        changes: {
          workbenchBasicNodes: [
            { id: "audio-node-1", kind: "audio", title: "Voiceover", x: 0, y: 0 },
          ],
        },
      });
      const fakeMp3 = Buffer.from("ID3-speech-bytes");
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        speechBridge: {
          inspectCapabilities: async () => ({
            ready: true,
            provider: "elevenlabs",
            providerLabel: "ElevenLabs",
            source: "dedicated_voice",
            defaultVoiceId: "rachel",
            voices: [{ id: "rachel", label: "Rachel" }],
            availableProviders: [
              {
                id: "elevenlabs",
                label: "ElevenLabs",
                source: "dedicated_voice",
                defaultVoiceId: "rachel",
                voices: [{ id: "rachel", label: "Rachel" }],
              },
            ],
          }),
          synthesize: async (req) => ({
            bytes: fakeMp3,
            suggestedExt: ".mp3",
            mime: "audio/mpeg",
            model: "eleven_multilingual_v2",
            provider: "elevenlabs",
            voiceId: req.voiceId ?? "rachel",
            routeReason: "dedicated_voice",
            routeSource: "voice",
            providerNote: "elevenlabs/rachel",
          }),
        },
      });

      const first = await service.generate({
        agentId,
        projectId,
        surface: "music",
        audioMode: "speech",
        prompt: "Welcome to DesignPod.",
        canvasDelivery: {
          nodeId: "audio-node-1",
          kind: "audio",
          basePath: "",
          baseVersion: "",
          fileUrl: "",
        },
      });
      expect(first.audioMode).toBe("speech");
      expect(first.routeReason).toBe("dedicated_voice");
      expect(first.routeSource).toBe("voice");
      const firstDone = await service.waitForTask(first.taskId, 5_000);
      expect(firstDone.status).toBe("done");
      expect(firstDone.file?.path).toMatch(/^outputs\/audio\/.+\.mp3$/);

      const second = await service.generate({
        agentId,
        projectId,
        surface: "music",
        audioMode: "speech",
        prompt: "Second take.",
        canvasDelivery: {
          nodeId: "audio-node-1",
          kind: "audio",
          basePath: "",
          baseVersion: "",
          fileUrl: "",
        },
      });
      const secondDone = await service.waitForTask(second.taskId, 5_000);
      expect(secondDone.status).toBe("done");

      const state = await store.getCanvasState(agentId, projectId);
      const nodes = state.state.workbenchBasicNodes as Array<Record<string, unknown>>;
      const node = nodes.find((n) => n.id === "audio-node-1");
      expect(node?.projectFilePath).toBe(secondDone.file?.path);
      expect(node?.activeAudioResultId).toBe(second.taskId);
      expect(Array.isArray(node?.audioResults)).toBe(true);
      expect((node?.audioResults as Array<unknown>).length).toBe(2);
      const audioTask = node?.audioTask as Record<string, unknown>;
      expect(audioTask?.status).toBe("done");
      expect(audioTask?.backendOwned).toBe(true);
      expect(audioTask?.routeReason).toBe("dedicated_voice");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ranks SFX-capable models first when audioMode is sfx and user did not lock a model", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-sfx-rank-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const usedModels: string[] = [];
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        renderApiMusic: async (req) => {
          usedModels.push(req.model.id);
          return {
            bytes: Buffer.from("ID3-sfx"),
            suggestedExt: ".mp3",
            providerNote: req.model.id,
          };
        },
      });
      await service.init();
      await service.saveConfig({
        providers: {
          elevenlabs: { apiKey: "el-test-key-123456" },
        },
      });

      const sfxTask = await service.generate({
        agentId: "spaceA::bot-sfx",
        projectId: "proj-sfx",
        surface: "music",
        audioMode: "sfx",
        prompt: "rain hitting a glass window",
      });
      const done = await service.waitForTask(sfxTask.taskId, 5_000);
      expect(done.status).toBe("done");
      expect(done.audioMode).toBe("sfx");
      expect(done.routeReason).toBe("dedicated_music");
      expect(usedModels[0]).toBe("elevenlabs/sound-effects-v2");

      const lockedTask = await service.generate({
        agentId: "spaceA::bot-sfx",
        projectId: "proj-sfx",
        surface: "music",
        audioMode: "sfx",
        model: "elevenlabs/music-v1",
        prompt: "rain hitting a glass window",
      });
      const lockedDone = await service.waitForTask(lockedTask.taskId, 5_000);
      expect(lockedDone.status).toBe("done");
      expect(lockedDone.routeReason).toBe("user_specified");
      expect(usedModels[1]).toBe("elevenlabs/music-v1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prioritizes dedicated video providers over image-first proxies and auto-falls back across configured video providers", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "odb-media-vid-fb-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const attempted: string[] = [];
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { installed: false, loggedIn: false, available: false },
          grok: { installed: false, loggedIn: false, available: false },
          dreamina: { installed: false, loggedIn: false, available: false },
          kling: { installed: false, loggedIn: false, available: false },
          pixverse: { installed: false, loggedIn: false, available: false },
          minimax: { installed: false, loggedIn: false, available: false },
          ark: { installed: false, loggedIn: false, available: false },
        }),
        renderApiVideo: async (req) => {
          attempted.push(`${req.model.provider}:${req.model.id}`);
          if (req.model.provider === "custom-video") {
            throw new Error("custom-video upstream temporary error");
          }
          return {
            bytes: Buffer.from("fake-mp4-bytes"),
            suggestedExt: ".mp4",
            providerNote: req.model.id,
          };
        },
      });
      await service.init();
      await service.saveConfig({
        providers: {
          nanobanana: { apiKey: "nb-test-key-123456" },
          "custom-video": {
            apiKey: "cv-test-key-123456",
            baseUrl: "https://video.example.com/v1",
            model: "demo-video-v1",
          },
        },
      });

      const vidTask = await service.generate({
        agentId: "spaceA::bot-vid",
        projectId: "proj-vid",
        surface: "video",
        prompt: "slow light across brushed aluminum",
        aspect: "16:9",
      });
      const done = await service.waitForTask(vidTask.taskId, 5_000);
      expect(done.status).toBe("done");
      expect(attempted[0]).toBe("custom-video:custom-video");
      expect(attempted[1]).toBe("nanobanana:veo-3.1-generate-preview");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
