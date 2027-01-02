import { expect, it, vi } from "vitest";
import { nextOutboxBackoffMs, sendStoredSubmission, submitImageBatch } from "./media-submission";

it("submits at most two requests at once and isolates a rejected batch item", async () => {
  let active = 0,
    peak = 0;
  const visits: number[] = [];
  const results = await submitImageBatch([1, 2, 3, 4], async (i) => {
    visits.push(i);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (i === 2) throw new Error("denied");
    return i;
  });
  expect(peak).toBe(2);
  expect(visits).toEqual([1, 2, 3, 4]);
  expect(results).toEqual([
    { status: "fulfilled", value: 1 },
    { status: "rejected", reason: expect.objectContaining({ message: "denied" }) },
    { status: "fulfilled", value: 3 },
    { status: "fulfilled", value: 4 },
  ]);
});

const body = {
  clientRequestId: "one",
  prompt: "vase",
  canvasDelivery: { kind: "image", nodeId: "slot", basePath: "", baseVersion: "", fileUrl: "" },
} as const;
it("joins an accepted request after a lost response without resubmitting", async () => {
  const task = { taskId: "canvas-scoped-one", clientRequestId: "one", status: "running" };
  const request = vi.fn(async () => Response.json({ tasks: [task] }));
  const result = await sendStoredSubmission(body, true, request);
  expect(await result.json()).toEqual(task);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("/media/tasks?includeDone=1&taskIds=canvas-one");
});
it("resubmits the same request only after a successful empty lookup", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ tasks: [] }))
    .mockResolvedValueOnce(Response.json({ taskId: "canvas-scoped-one" }));
  await sendStoredSubmission(body, true, request);
  expect(request).toHaveBeenNthCalledWith(
    2,
    "/media/generate",
    expect.objectContaining({ method: "POST", body: JSON.stringify(body) }),
  );
});
it.each([429, 503])("retains an uncertain request when lookup returns %i", async (status) => {
  const request = vi.fn(async () => Response.json({ error: "offline" }, { status }));
  expect((await sendStoredSubmission(body, true, request)).status).toBe(status);
  expect(request).toHaveBeenCalledTimes(1);
});
it("caps outbox retry backoff at 30s without halting recovery after 4 attempts", () => {
  let delay = 3_000;
  const sequence: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    sequence.push(delay);
    delay = nextOutboxBackoffMs(delay);
  }
  expect(sequence).toEqual([3_000, 6_000, 12_000, 24_000, 30_000, 30_000]);
});
