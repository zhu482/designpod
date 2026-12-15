import type { Actor } from "@designpod/contracts";
import {
  ClearSharedComposerQueueInput,
  EnqueueSharedComposerMessageInput,
  ReorderSharedComposerQueueInput,
  SetSharedComposerQueuePausedInput,
  threadTarget,
  UpdateSharedComposerMessageInput,
} from "@designpod/contracts";
import type { Context, Hono } from "hono";
import type { z } from "zod";
import type { SharedComposerQueueService } from "./shared-composer-queue.js";
import { SharedQueueHttpError } from "./shared-composer-queue.js";

export interface MountSharedComposerQueueRoutesDeps {
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  readonly service: SharedComposerQueueService;
}

function handleQueueError(c: Context, error: unknown) {
  if (error instanceof SharedQueueHttpError) {
    return c.json({ ok: false, error: error.message }, error.status);
  }
  const message = error instanceof Error ? error.message : String(error);
  const status =
    error && typeof error === "object" && "status" in error && typeof error.status === "number"
      ? (error.status as 400 | 401 | 403 | 404 | 409 | 500)
      : 500;
  return c.json({ ok: false, error: message }, status);
}

async function parseJson<T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "Invalid JSON body" }, 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request payload" },
      400,
    );
  }
  return parsed.data;
}

export function mountSharedComposerQueueRoutes(
  app: Hono,
  deps: MountSharedComposerQueueRoutesDeps,
): void {
  const requireActor = async (c: Context): Promise<Actor | null> =>
    deps.sessionActor(c.req.raw, c.req.header("x-odb-space-id"));

  app.get("/api/loom/composer-queue", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const parsed = threadTarget.safeParse({
      botId: c.req.query("botId") || undefined,
      groupId: c.req.query("groupId") || undefined,
    });
    if (!parsed.success) {
      return c.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid target" }, 400);
    }
    try {
      const snapshot = await deps.service.list(actor, parsed.data);
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.post("/api/loom/composer-queue/items", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, EnqueueSharedComposerMessageInput);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.enqueue(actor, body);
      return c.json(snapshot, 201);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.patch("/api/loom/composer-queue/items/:itemId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, UpdateSharedComposerMessageInput);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.updateText(actor, {
        ...body,
        itemId: c.req.param("itemId"),
      });
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.delete("/api/loom/composer-queue/items/:itemId", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const parsed = threadTarget.safeParse({
      botId: c.req.query("botId") || undefined,
      groupId: c.req.query("groupId") || undefined,
    });
    if (!parsed.success) {
      return c.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid target" }, 400);
    }
    try {
      const snapshot = await deps.service.remove(actor, {
        ...parsed.data,
        itemId: c.req.param("itemId"),
      });
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.post("/api/loom/composer-queue/reorder", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, ReorderSharedComposerQueueInput);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.reorder(actor, body);
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.post("/api/loom/composer-queue/clear", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, ClearSharedComposerQueueInput);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.clear(actor, body);
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.post("/api/loom/composer-queue/pause", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, SetSharedComposerQueuePausedInput);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.setPaused(actor, body);
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });

  app.post("/api/loom/composer-queue/items/:itemId/send-now", async (c) => {
    const actor = await requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = await parseJson(c, threadTarget);
    if (body instanceof Response) return body;
    try {
      const snapshot = await deps.service.sendNow(actor, {
        ...body,
        itemId: c.req.param("itemId"),
      });
      return c.json(snapshot);
    } catch (error) {
      return handleQueueError(c, error);
    }
  });
}
