import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
