import React from "react";
import { cr } from "../locales/canvas-remainder";
import { projectFetchWithContext } from "./api-base";
import { useCanvasFlush, useCanvasRequestContext, useCanvasState } from "./canvas-compat";
import { emitLoomCanvasEvent } from "./canvas-event-bus";

export type Submission = Record<string, unknown> & {
  clientRequestId: string;
  canvasDelivery: {
    nodeId: string;
    kind: "image" | "video" | "audio";
    basePath: string;
    baseVersion: string;
    fileUrl: string;
  };
};
const pending = new Map<string, Promise<Response>>();
const staged = new Set<string>();
const OUTBOX_RETRY_BASE_MS = 3_000;
const OUTBOX_RETRY_MAX_MS = 30_000;
const keyFor = (projectId: string, body: Submission) =>
  JSON.stringify([projectId, body.clientRequestId]);

export function nextOutboxBackoffMs(currentMs: number): number {
  return Math.min(Math.max(OUTBOX_RETRY_BASE_MS, currentMs * 2), OUTBOX_RETRY_MAX_MS);
}

function isDefinitiveRejection(response: Response) {
  return (
    response.status >= 400 &&
    response.status < 500 &&
    response.status !== 408 &&
    response.status !== 429
  );
}

export async function submitImageBatch<T, R>(items: readonly T[], send: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = { status: "fulfilled", value: await send(items[index]!) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(items.length, 2) }, worker));
  return results;
}

// Query only while recovering an uncertain submission. An unreadable lookup
// gives us no permission to assume that the provider never received it.
export async function sendStoredSubmission(
  body: Submission,
  recovery: boolean,
  request: (path: string, init?: RequestInit) => Promise<Response>,
): Promise<Response> {
  if (recovery && body.canvasDelivery.kind === "image") {
    const lookup = await request(
      `/media/tasks?includeDone=1&taskIds=${encodeURIComponent(`canvas-${body.clientRequestId}`)}`,
    );
    if (!lookup.ok) return lookup;
    const result = await lookup.json();
    if (!Array.isArray(result?.tasks)) throw new Error(cr().taskNotAccepted);
    const found = result.tasks.find(
      (t: { clientRequestId?: string }) => t.clientRequestId === body.clientRequestId,
    );
    if (found) return Response.json(found);
  }
  return request("/media/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The outbox stores the exact authorized request; retries never invent an ID. */
export function useCanvasMediaSubmission() {
  const context = useCanvasRequestContext();
  const flush = useCanvasFlush();
  const [outbox, setOutbox] = useCanvasState<Record<string, Submission>>(
    "workbenchMediaSubmissions",
    {},
  );
  const [nodes] = useCanvasState<Array<{ id: string }>>("workbenchBasicNodes", []);
  const [images, setImages] = useCanvasState<Array<Record<string, unknown> & { id: string }>>(
    "workbenchImages",
    [],
  );
  const current = React.useRef({ nodes, images });
  current.current = { nodes, images };
  const remove = (id: string) =>
    setOutbox((entries) => {
      if (!entries[id]) return entries;
      const next = { ...entries };
      delete next[id];
      return next;
    });
  const send = async (body: Submission, recovery = false): Promise<Response> => {
    const key = keyFor(context.projectId, body);
    let request = pending.get(key);
    if (!request) {
      request = sendStoredSubmission(body, recovery, (path, init) =>
        projectFetchWithContext(context, path, init),
      )
        .then(async (response) => {
          // Consume a clone so a truncated/lost response remains recoverable.
          const payload = await response
            .clone()
            .json()
            .catch(() => null);
          const rejected = isDefinitiveRejection(response);
          if (rejected && body.canvasDelivery.kind === "image") {
            const taskId = `canvas-${body.clientRequestId}`;
            setImages((items) =>
              items.map((item) => {
                if (
                  item.id === body.canvasDelivery.nodeId &&
                  item.taskId === taskId &&
                  !item.mediaDelivery
                )
                  return {
                    ...item,
                    status: item.path ? item.status : "failed",
                    cutoutTaskId: undefined,
                    error:
                      typeof payload?.error === "string"
                        ? payload.error
                        : payload?.error?.message || cr().taskNotAccepted,
                  };
                return item.id !== body.canvasDelivery.nodeId && item.cutoutTaskId === taskId
                  ? { ...item, cutoutTaskId: undefined }
                  : item;
              }),
            );
          }
          if ((response.ok && payload?.taskId) || rejected) {
            remove(body.clientRequestId);
            if (recovery && body.canvasDelivery.kind === "image")
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                agentId: context.projectId,
                projectId: context.canvasProjectId,
              });
          }
          return response;
        })
        .finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return (await request).clone();
  };
  React.useEffect(() => {
    if (!Object.keys(outbox).length) return;
    let disposed = false;
    let retrying = false;
    let timer: ReturnType<typeof setTimeout>;
    let backoff = OUTBOX_RETRY_BASE_MS;
    const recover = async () => {
      if (disposed || retrying) return;
      retrying = true;
      clearTimeout(timer);
      try {
        // Do not send until the placeholder and the exact request are durable.
        await flush();
        for (const body of Object.values(outbox)) {
          if (disposed) return;
          if (staged.has(keyFor(context.projectId, body))) continue;
          const targets =
            body.canvasDelivery.kind === "video" || body.canvasDelivery.kind === "audio"
              ? current.current.nodes
              : current.current.images;
          const target = targets.find((node) => node.id === body.canvasDelivery.nodeId);
          if (
            !target ||
            (body.canvasDelivery.kind === "image" &&
              (!("taskId" in target) || target.taskId !== `canvas-${body.clientRequestId}`))
          ) {
            remove(body.clientRequestId);
            continue;
          }
          try {
            await send(body, true);
          } catch {
            /* Exact request remains in the durable outbox. */
          }
        }
      } catch {
        // The canvas save itself can be offline. Keep pending writes for reconnect.
      } finally {
        retrying = false;
        if (!disposed) {
          const waitMs = backoff;
          backoff = nextOutboxBackoffMs(backoff);
          timer = setTimeout(recover, waitMs);
        }
      }
    };
    const retryPending = () => {
      backoff = OUTBOX_RETRY_BASE_MS;
      void recover();
    };
    window.addEventListener("online", retryPending);
    window.addEventListener("focus", retryPending);
    void recover();
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("online", retryPending);
      window.removeEventListener("focus", retryPending);
    };
  }, [outbox, context.projectId, context.canvasProjectId]);

  const enqueue = async (
    bodies: readonly Submission[],
    isCurrent?: (body: Submission) => boolean,
  ) => {
    const keys = bodies.map((body) => keyFor(context.projectId, body));
    for (const key of keys) staged.add(key);
    try {
      // Persist the complete batch and its placeholders in the same canvas snapshot.
      setOutbox((entries) => ({
        ...entries,
        ...Object.fromEntries(bodies.map((body) => [body.clientRequestId, body])),
      }));
      try {
        await flush();
      } catch (error) {
        // No generation was sent. A visible failure must never trigger a later
        // background submission after the user has already retried the card.
        for (const body of bodies) remove(body.clientRequestId);
        throw error;
      }
      return await submitImageBatch(bodies, async (body) => {
        if (isCurrent && !isCurrent(body)) {
          remove(body.clientRequestId);
          throw new Error(cr().taskNotAccepted);
        }
        try {
          const response = await send(body);
          if (body.canvasDelivery.kind !== "image" || isDefinitiveRejection(response))
            return response;
          if (
            response.ok &&
            (
              await response
                .clone()
                .json()
                .catch(() => null)
            )?.taskId
          )
            return response;
        } catch (error) {
          if (body.canvasDelivery.kind !== "image") throw error;
        }
        // Durable but unconfirmed. Track the original ID while the outbox reconciles it.
        return Response.json(
          {
            taskId: `canvas-${body.clientRequestId}`,
            status: "queued",
            canvasDeliveryOwned: true,
            unconfirmed: true,
          },
          { status: 202 },
        );
      });
    } finally {
      for (const key of keys) staged.delete(key);
    }
  };
  return Object.assign(
    async (body: Submission) => {
      const [result] = await enqueue([body]);
      if (!result || result.status === "rejected")
        throw result?.reason ?? new Error(cr().taskNotAccepted);
      return result.value;
    },
    { batch: enqueue },
  );
}
