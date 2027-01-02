import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { getLoomServices } from "../run-tools-loom-shared.js";
import { createWorkflowCanonicalArtifactBridge } from "./canonical-artifact-bridge.js";

vi.mock("../loom-design/poster-director.js", () => ({
  directPosterPrompt: async () => undefined,
}));
const dirs: string[] = [];
const setup = async () => {
  vi.stubGlobal("fetch", async () => {
    throw Error("network disabled");
  });
  const dataDir = mkdtempSync(join(tmpdir(), "dp-routes-"));
  dirs.push(dataDir);
  const services = getLoomServices(dataDir);
  await services.mediaReady;
  const { mediaService, canvasStore } = services;
  const agentId = "demo::chief",
    projectId = "default";
  const generate = vi
    .spyOn(mediaService, "generate")
    .mockResolvedValue({ taskId: "task-a", status: "running" } as never);
  vi.spyOn(mediaService, "waitForTask").mockResolvedValue({
    status: "done",
    taskId: "task-a",
    file: { path: "outputs/images/new.png", name: "outputs/images/new.png" },
  } as never);
  const bridge = createWorkflowCanonicalArtifactBridge({
    dataDir,
    spaceId: "demo",
    resolveUserId: async () => "demo-user",
    resolveRunModel: async () => ({
      provider: "google",
      id: "mock",
      apiKey: "fake-key",
    }),
    getLocale: () => "zh-CN",
  });
  const input = {
    agentId: "chief",
    workflowId: "workflow",
    runId: "run",
    nodeId: "node",
    batchIndex: 0,
    modality: "image",
    title: "image",
    prompt: "ceramic cup",
    referenceStrategy: "off",
    deliverToCanvas: false,
    model: "codex-gpt-image-2",
    aspect: "3:4",
    resolution: "2K",
  } as const;
  return { dataDir, agentId, projectId, canvasStore, generate, bridge, input };
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
it("workflow model survives the real tool boundary", async () => {
  const { generate, bridge, input } = await setup();
  const res = await bridge(input);
  expect(res.outputPath).toBe("outputs/images/new.png");
  const body = generate.mock.calls[0]![0];
  expect(body).toMatchObject({
    aspect: input.aspect,
    resolution: input.resolution,
    model: input.model,
    fallbackModels: [],
    clientRequestId: expect.any(String),
  });
});
it("an ambiguous failure should not start a second generation", async () => {
  const { generate, bridge, input } = await setup();
  generate.mockRejectedValueOnce(Error("simulated lost response"));
  await expect(bridge(input)).rejects.toThrow("simulated lost response");
  expect(generate).toHaveBeenCalledTimes(1);
});

it("preserves one id per workflow output across retries and advances id on step rerun loopCount", async () => {
  const { generate, bridge, input } = await setup();
  await bridge(input);
  await bridge(input);
  await bridge({ ...input, batchIndex: 1 });
  await bridge({ ...input, loopCount: 1 });
  const ids = generate.mock.calls.map(([body]) => body.clientRequestId);
  expect(ids[0]).toBeTruthy();
  expect(ids[0]).toBe(ids[1]);
  expect(ids[0]).not.toBe(ids[2]);
  expect(ids[0]).not.toBe(ids[3]);
});
it("reuses the initial canvas placeholder card when MEDIA_MODEL_REMOVED falls back to default", async () => {
  const { generate, bridge, canvasStore, agentId, projectId, input } = await setup();
  generate.mockRejectedValueOnce(
    Object.assign(new Error("Unknown image model: deleted/old-model"), {
      code: "MEDIA_MODEL_REMOVED",
    }),
  );
  const res = await bridge({
    ...input,
    model: "deleted/old-model",
    deliverToCanvas: true,
  });
  expect(res.outputPath).toBe("outputs/images/new.png");
  const snap = await canvasStore.getCanvasState(agentId, projectId);
  const images = (snap.state.workbenchImages ?? []) as Array<{
    id: string;
    status?: string;
    path?: string;
  }>;
  expect(images).toHaveLength(1);
  expect(images[0]).toMatchObject({ status: "ready", path: "outputs/images/new.png" });
});
it("fails before dispatch if a requested reference cannot be staged", async () => {
  const { generate, bridge, input } = await setup();
  await expect(
    bridge({ ...input, upstreamImagePaths: ["personal-asset:missing-reference"] }),
  ).rejects.toThrow(/参考图|reference image/i);
  expect(generate).not.toHaveBeenCalled();
});
