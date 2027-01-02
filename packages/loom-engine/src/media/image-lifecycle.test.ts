import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { withAdvisoryFileLock, withAdvisoryFileLockSync } from "../atomic-fs.js";
import { applyQueuedOp, LoomCanvasStore } from "../canvas-store.js";
import { renderApiImage } from "./api-providers.js";
import { LoomMediaService } from "./media-service.js";
import { MediaTaskLedger } from "./media-task-ledger.js";
import { bindFetchSignal, isRealNetworkFetch, safeFetchMedia } from "./media-url-guard.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=",
  "base64",
);
const rendered = { bytes: png, suggestedExt: ".png", providerNote: "mock" };
const ctx = { agentId: "lab::bot", projectId: "default" };
const input = {
  ...ctx,
  surface: "image",
  model: "codex-gpt-image-2",
  prompt: "vase",
  clientRequestId: "one",
  canvasDelivery: { kind: "image", nodeId: "img", basePath: "", baseVersion: "", fileUrl: "" },
} as const;
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "dp-image-"));
  dirs.push(dir);
  const store = new LoomCanvasStore(() => join(dir, "ws"));
  const render = vi.fn(async () => rendered);
  const create = () =>
    new LoomMediaService(
      join(dir, "data"),
      { canPersist: () => true, encrypt: (v) => Buffer.from(v), decrypt: (b) => b.toString() },
      store,
      {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderCliImage: render,
      },
    );
  const service = create();
  const set = (taskId: string) =>
    store.patchCanvasState({
      ...ctx,
      expectedRevision: 0,
      base: {},
      changes: { workbenchImages: [{ id: "img", status: "generating", taskId }] },
    });
  const read = async () =>
    (await store.getCanvasState(ctx.agentId, ctx.projectId)).state.workbenchImages;
  await set("canvas-one");
  return { service, render, create, set, read, store };
}
it("claims each request once, even when two workers pass initial validation", async () => {
  const { service, create, render, store } = await fixture();
  const peer = create();
  const resolve = store.resolveSafeFilePath.bind(store);
  let arrivals = 0;
  vi.spyOn(store, "resolveSafeFilePath").mockImplementation(async (...args) => {
    arrivals++;
    await vi.waitFor(() => expect(arrivals).toBeGreaterThanOrEqual(2));
    return resolve(...args);
  });
  const [a, b] = await Promise.all([service.generate(input), peer.generate(input)]);
  const results = await Promise.all([
    service.waitForTask(a.taskId, 3000),
    peer.waitForTask(b.taskId, 3000),
  ]);
  expect(results.map((task) => task.status)).toEqual(["done", "done"]);
  expect(a.taskId).toBe(b.taskId);
  expect(render).toHaveBeenCalledTimes(1);
});
it("does not deliver a late image into a reused slot", async () => {
  const { service, render, set, read } = await fixture();
  render.mockImplementationOnce(async () => {
    await set("canvas-two");
    return rendered;
  });
  const t = await service.generate(input);
  await service.waitForTask(t.taskId);
  expect(await read()).toEqual([{ id: "img", status: "generating", taskId: "canvas-two" }]);
});
it("recovers delivery without regenerating after a canvas write fails", async () => {
  const { service, render, store, read } = await fixture();
  vi.spyOn(store, "patchCanvasState").mockRejectedValueOnce(Error("offline"));
  const t = await service.generate(input);
  const result = await service.waitForTask(t.taskId);
  expect(result.status).toBe("done");
  await service.reconcileCanvasGeneratingCards(ctx.agentId, ctx.projectId);
  expect(await read()).toMatchObject([{ path: result.file?.path, status: "ready" }]);
  expect(render).toHaveBeenCalledTimes(1);
});
it("applies an edited file to a grouped image without changing its siblings", () => {
  const sibling = { id: "b", sourceInstanceId: "group", path: "old-b.png", isPrimary: true };
  const state = applyQueuedOp(
    { workbenchImages: [{ id: "a", sourceInstanceId: "group", path: "old.png" }, sibling] },
    { type: "set-primary-version", id: "a", filePath: "new.png" },
  );
  expect(state?.workbenchImages).toMatchObject([
    { path: "new.png", resultHistory: [{ path: "old.png" }] },
    sibling,
  ]);
});

it("refuses to replay a request ID with changed inputs after restart", async () => {
  const { service, create, render } = await fixture();
  const task = await service.generate(input);
  await service.waitForTask(task.taskId);
  const peer = create();
  await expect(peer.generate({ ...input, prompt: "another vase" })).rejects.toThrow(
    "different generation",
  );
  expect((await peer.generate(input)).status).toBe("done");
  expect(render).toHaveBeenCalledTimes(1);
});

it("leaves a manually replaced image intact if a different worker cancels", async () => {
  const { service, create, store, render, read } = await fixture();
  const peer = create();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  render.mockImplementationOnce(async () => {
    await gate;
    return rendered;
  });
  const task = await service.generate(input);
  await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
  const replacement = {
    id: "img",
    taskId: "canvas-one",
    path: "manual.png",
    status: "ready",
    replacementRequestId: "manual",
  };
  try {
    const prev = await store.getCanvasState(ctx.agentId, ctx.projectId);
    await store.patchCanvasState({
      ...ctx,
      base: prev.state,
      expectedRevision: prev.revision,
      changes: { workbenchImages: [replacement] },
    });
    const cancelled = await peer.cancelTask(ctx.agentId, task.taskId);
    expect(cancelled?.status).toBe("cancelled");
  } finally {
    release();
  }
  expect((await service.waitForTask(task.taskId)).status).toBe("cancelled");
  await peer.reconcileCanvasGeneratingCards(ctx.agentId, ctx.projectId);
  expect(await read()).toEqual([replacement]);
});

it("does not enter a critical section after a lock timeout, even if a live writer is slow", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dp-lock-"));
  dirs.push(dir);
  const lock = join(dir, "tasks.lock");
  writeFileSync(lock, `${String(process.pid)}:1`);
  utimesSync(lock, 1, 1);
  const write = vi.fn(async () => undefined);
  await expect(
    withAdvisoryFileLock(lock, write, { timeoutMs: 30, staleMs: 1 }),
  ).rejects.toMatchObject({ status: 503 });
  expect(write).not.toHaveBeenCalled();
});
it("retains replay receipts after history pruning, without dropping active tasks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dp-history-"));
  dirs.push(dir);
  const now = new Date().toISOString();
  const tasks = Array.from({ length: 200 }, (_, i) => ({
    ...ctx,
    taskId: `canvas-${i}`,
    clientRequestId: String(i),
    model: input.model,
    provider: "codex",
    surface: input.surface,
    prompt: "private",
    requestDigest: "original",
    ownerPid: process.pid,
    status: i === 0 ? ("running" as const) : ("done" as const),
    createdAt: now,
    updatedAt: now,
  }));
  writeFileSync(join(dir, "loom-media-tasks.json"), JSON.stringify({ version: 1, tasks }));
  const ledger = new MediaTaskLedger(dir, () => false);
  await ledger.load();
  await ledger.claim({ ...tasks[0]!, taskId: "canvas-new", clientRequestId: "new" }, "new");
  expect(ledger.get("canvas-0")?.status).toBe("running");
  expect(ledger.has("canvas-1")).toBe(false);
  const reopened = new MediaTaskLedger(dir, () => false);
  await reopened.load();
  const receipt = await reopened.claim(tasks[1]!, "original");
  expect(receipt?.status).toBe("done");
  expect(receipt?.prompt).toBeUndefined();
  await expect(reopened.claim(tasks[1]!, "changed")).rejects.toThrow("different generation");
});

it("keeps real-network DNS SSRF checks active when binding an AbortSignal to fetch", async () => {
  const controller = new AbortController();
  const realWrapped = bindFetchSignal(fetch, controller.signal);
  expect(isRealNetworkFetch(realWrapped)).toBe(true);

  const mockFetch: typeof fetch = vi.fn(async () => new Response(png));
  const mockWrapped = bindFetchSignal(mockFetch, controller.signal);
  expect(isRealNetworkFetch(mockWrapped)).toBe(false);

  // DNS check triggers and blocks a hostname resolving to a private IP even through bound fetch.
  await expect(
    safeFetchMedia(realWrapped, "https://public.example/image.png", {
      resolveHost: async () => ["127.0.0.1"],
    }),
  ).rejects.toThrow(/non-public resolved address/i);

  controller.abort();
  await expect(
    renderApiImage({
      model: {
        id: "gpt-image-2",
        label: "GPT Image 2",
        hint: "",
        provider: "openai",
        transport: "api",
        caps: ["t2i", "i2i"],
      },
      credentials: { provider: "openai", source: "vault", apiKey: "fake-key" },
      prompt: "vase",
      referenceImages: [],
      fetchImpl: mockFetch,
      signal: controller.signal,
    }),
  ).rejects.toThrow();
  expect(mockFetch).not.toHaveBeenCalled();
});

it("allows replaying the same clientRequestId when only locale changes", async () => {
  const { service, create, render } = await fixture();
  const task = await service.generate({ ...input, locale: "zh-CN" });
  await service.waitForTask(task.taskId);
  const peer = create();
  const replayed = await peer.generate({ ...input, locale: "en-US" });
  expect(replayed.taskId).toBe(task.taskId);
  expect(replayed.status).toBe("done");
  expect(render).toHaveBeenCalledTimes(1);
});

it("does not enter a critical section after a sync lock timeout while a live writer holds it", () => {
  const dir = mkdtempSync(join(tmpdir(), "dp-sync-lock-"));
  dirs.push(dir);
  const lock = join(dir, "tasks.lock");
  writeFileSync(lock, `${String(process.pid)}:1`);
  utimesSync(lock, 1, 1);
  const write = vi.fn(() => undefined);
  expect(() => withAdvisoryFileLockSync(lock, write, { timeoutMs: 30, staleMs: 1 })).toThrow(
    /Timed out waiting for exclusive file access/,
  );
  expect(write).not.toHaveBeenCalled();
});

it("reconciles pending image delivery when task omits projectId and caller passes default", async () => {
  const { service, store, read } = await fixture();
  vi.spyOn(store, "patchCanvasState").mockRejectedValueOnce(Error("offline"));
  const { projectId: _omit, ...inputWithoutProject } = input;
  const t = await service.generate(inputWithoutProject);
  const result = await service.waitForTask(t.taskId);
  expect(result.status).toBe("done");
  await service.reconcileCanvasGeneratingCards(ctx.agentId, "default");
  expect(await read()).toMatchObject([{ path: result.file?.path, status: "ready" }]);
});

it("bounds media-receipts directory growth when pruning historical tasks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dp-receipt-cap-"));
  dirs.push(dir);
  const now = new Date().toISOString();
  const tasks = Array.from({ length: 205 }, (_, i) => ({
    ...ctx,
    taskId: `canvas-cap-${i}`,
    clientRequestId: `cap-${i}`,
    model: input.model,
    provider: "codex",
    surface: input.surface,
    requestDigest: `d-${i}`,
    ownerPid: process.pid,
    status: "done" as const,
    createdAt: now,
    updatedAt: now,
  }));
  writeFileSync(join(dir, "loom-media-tasks.json"), JSON.stringify({ version: 1, tasks }));
  const ledger = new MediaTaskLedger(dir, () => false, { maxReceipts: 2 });
  await ledger.load();
  await ledger.claim(
    { ...tasks[0]!, taskId: "canvas-cap-new", clientRequestId: "cap-new" },
    "d-new",
  );
  const files = readdirSync(join(dir, "media-receipts")).filter((name) => name.endsWith(".json"));
  expect(files.length).toBeLessThanOrEqual(2);
});
