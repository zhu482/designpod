import { createHash } from "node:crypto";
import type { LoomMediaGenerateInput, LoomMediaTaskRecord } from "@designpod/canvas-contracts/ipc";

export function isActive(task: LoomMediaTaskRecord): boolean {
  return task.status === "running" || task.status === "queued";
}

export function needsImageDelivery(task: LoomMediaTaskRecord): boolean {
  return (
    task.surface === "image" &&
    Boolean(
      task.file?.name &&
        task.canvasDelivery &&
        (task.canvasDelivery.status === "pending" || task.canvasDelivery.status === "failed"),
    ) &&
    (task.status === "done" || task.status === "failed")
  );
}

// The output URL and presentation locale are host/session-dependent.
// The target, source version and generation inputs are not.
export function requestDigest(
  input: LoomMediaGenerateInput & { readonly locale?: string | null },
): string {
  const { canvasDelivery, locale: _locale, ...rest } = input;
  const data = {
    ...rest,
    canvasDelivery: canvasDelivery && {
      nodeId: canvasDelivery.nodeId,
      kind: canvasDelivery.kind,
      basePath: canvasDelivery.basePath,
      baseVersion: canvasDelivery.baseVersion,
    },
  };
  return createHash("sha256")
    .update(
      JSON.stringify(data, (_, value: unknown) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      ),
    )
    .digest("hex");
}

export function assertReplay(task: LoomMediaTaskRecord, agentId: string, digest: string): void {
  if (task.agentId !== agentId || (task.requestDigest && task.requestDigest !== digest)) {
    throw new Error("This request ID already belongs to a different generation.");
  }
}

export function transitionTask(
  current: LoomMediaTaskRecord,
  next: LoomMediaTaskRecord,
): LoomMediaTaskRecord {
  // Generation is terminal after the file is stored. Only its pending delivery may change.
  if (!isActive(current)) {
    if (
      needsImageDelivery(current) &&
      next.status === "done" &&
      next.file?.name === current.file?.name &&
      next.canvasDelivery?.nodeId === current.canvasDelivery?.nodeId
    ) {
      return {
        ...current,
        status: "done",
        error: undefined,
        updatedAt: next.updatedAt,
        canvasDelivery: next.canvasDelivery,
      };
    }
    return current;
  }
  return { ...current, ...next };
}
