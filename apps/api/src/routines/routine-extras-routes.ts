import { createHmac, timingSafeEqual } from "node:crypto";
import { join, resolve } from "node:path";
import type { JobPublisher } from "@designpod/adapter-kit";
import {
  appendRoutineActivity,
  deliverRoutineNotificationChannel,
  deliverRoutineResultWebhook,
  disableRoutineFeed,
  findRoutineFeedByToken,
  getOrCreateRoutineFeed,
  matchesRoutineWebhookFilter,
  readAllRoutineExtras,
  readRoutineExtras,
  recordRoutineDelivery,
  resolveSharedLoomDataDir,
  rotateRoutineFeed,
  updateRoutineExtrasConfig,
} from "@designpod/adapters";
import type { Actor } from "@designpod/contracts";
import { isOneShotRoutineCrons, nextCronDateAcross } from "@designpod/core";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  runAsSystem,
  runAsTenant,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@designpod/db";
import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import { LoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import type { Hono } from "hono";
import * as z from "zod";
import { formatWebhookPrompt } from "../webhooks/webhook.js";
import { deliverWebhookEvent } from "../webhooks/webhook-inbound.js";

export interface MountRoutineExtrasRoutesDeps {
  prisma: PrismaClient;
  events: ThreadEvents;
  jobs: JobPublisher;
  dataDir: string;
  encryptionKey: string;
  publishedInboundOrigin?: string;
  sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  runLlmPrompt?: (
    scope: { userId: string; spaceId: string },
    prompt: string,
    imagePaths?: readonly string[],
  ) => Promise<string>;
  /** Shared full-capability workflow runner handle from `mountLoomRoutes`. */
  startWorkflowRun?: (input: {
    spaceId: string;
    userId: string;
    workflowId: string;
    triggerInput?: string;
    agentId?: string;
    locale?: LoomLocale;
  }) => { id: string } | null;
}

const WebhookFilterSchema = z.object({
  eventType: z.string().max(120).nullable(),
  filters: z
    .array(
      z.object({
        pointer: z.string().max(240),
        value: z.string().max(500),
      }),
    )
    .max(20),
});

const DeliveryTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("webhook"),
    url: z.string().trim().min(1).max(2000),
    label: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal("group"),
    groupId: z.string().trim().min(1).max(120),
    label: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal("notification_channel"),
    channelId: z.string().trim().min(1).max(120),
    label: z.string().trim().max(120).optional(),
  }),
]);

const HandoffSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bot"),
    toBotId: z.string().trim().min(1).max(120),
    instruction: z.string().max(2000),
  }),
  z.object({
    kind: z.literal("workflow"),
    workflowId: z.string().trim().min(1).max(120),
    instruction: z.string().max(2000),
  }),
]);

const PatchExtrasSchema = z.object({
  webhookFilter: WebhookFilterSchema.nullable().optional(),
  missedPolicy: z.enum(["skip", "run-once"]).optional(),
  limitPolicy: z.enum(["wait", "skip"]).optional(),
  quietNoUpdate: z.boolean().optional(),
  deliveryTarget: DeliveryTargetSchema.nullable().optional(),
  handoff: HandoffSchema.nullable().optional(),
});

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || "default";
}

function resolveRequestOrigin(request: Request, publishedOrigin?: string): string {
  if (publishedOrigin) return publishedOrigin.replace(/\/+$/, "");
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || url.host;
  return `${proto}://${host}`;
}

function formatIcsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function verifyInternalSignature(
  rawBody: string,
  headerSig: string | undefined,
  secret: string,
): boolean {
  if (!headerSig) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(headerSig.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function mountRoutineExtrasRoutes(app: Hono, deps: MountRoutineExtrasRoutesDeps) {
  const requireActor = async (request: Request) => deps.sessionActor(request);

  app.get("/api/loom/routines/extras", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const idsParam = c.req.query("ids") ?? "";
    const requestedIds = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 200);
    if (requestedIds.length === 0) return c.json({ extras: {} });
    const owned = await runAsTenant(actor, () =>
      deps.prisma.routine.findMany({
        where: { id: { in: requestedIds }, spaceId: actor.spaceId },
        select: { id: true },
      }),
    );
    const ownedIds = owned.map((r) => r.id);
    return c.json({ extras: readAllRoutineExtras(ownedIds) });
  });

  app.patch("/api/loom/routines/:routineId/extras", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const routineId = c.req.param("routineId");
    const routine = await runAsTenant(actor, () =>
      deps.prisma.routine.findFirst({
        where: { id: routineId, spaceId: actor.spaceId },
        select: { id: true, userId: true },
      }),
    );
    if (!routine) return c.json({ ok: false, error: "Not found" }, 404);
    if (routine.userId !== actor.userId) {
      return c.json({ ok: false, error: "Only the routine owner can edit it" }, 403);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = PatchExtrasSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        400,
      );
    }
    const entry = updateRoutineExtrasConfig(routine.id, parsed.data);
    return c.json({ entry });
  });

  app.post("/api/loom/routines/:routineId/test-webhook", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const routineId = c.req.param("routineId");
    const routine = await runAsTenant(actor, () =>
      deps.prisma.routine.findFirst({
        where: { id: routineId, spaceId: actor.spaceId, bot: { archivedAt: null } },
        include: {
          bot: {
            select: {
              id: true,
              spaceId: true,
              userId: true,
              thread: { select: { id: true } },
            },
          },
        },
      }),
    );
    if (!routine?.bot.thread) return c.json({ ok: false, error: "Not found" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      payload?: unknown;
      eventType?: string | null;
      triggerRun?: boolean;
    };
    const payloadObj =
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : { data: body.payload ?? {} };

    const extras = readRoutineExtras(routine.id);
    const match = matchesRoutineWebhookFilter(
      extras.config.webhookFilter,
      payloadObj,
      body.eventType ?? null,
    );
    if (!match.matched) {
      const locale = resolveRequestLocale(c.req.raw.headers);
      appendRoutineActivity(routine.id, {
        kind: "ignored",
        at: new Date().toISOString(),
        reason:
          match.reason === "event-type"
            ? pickLoomText(locale, "测试事件类型不匹配", "Test event type mismatch")
            : pickLoomText(locale, "测试字段过滤未命中", "Test field filter did not match"),
        detail: match.detail,
      });
      return c.json({ ok: true, matched: false, reason: match.reason, detail: match.detail });
    }

    if (!body.triggerRun) {
      return c.json({ ok: true, matched: true, runId: null });
    }

    const threadId = routine.threadId ?? routine.bot.thread.id;
    const delivered = await runAsTenant(actor, () =>
      deliverWebhookEvent(
        { events: deps.events, jobs: deps.jobs },
        {
          bot: {
            id: routine.bot.id,
            spaceId: routine.bot.spaceId,
            userId: routine.bot.userId,
          },
          threadId,
        },
        {
          prompt: formatWebhookPrompt(payloadObj),
          routines: [
            {
              name: routine.name,
              prompt: routine.prompt,
              modelProvider: routine.modelProvider,
              modelId: routine.modelId,
              thinkingLevel: routine.thinkingLevel,
            },
          ],
          source: "webhook",
          allowParallelRun: true,
        },
      ),
    );
    return c.json({
      ok: true,
      matched: true,
      runId: delivered.runId,
      messageId: delivered.messageId,
    });
  });

  app.post("/api/loom/routines/:routineId/deliveries/:runId/resend", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const { routineId, runId } = c.req.param();
    const routine = await runAsTenant(actor, () =>
      deps.prisma.routine.findFirst({
        where: { id: routineId, spaceId: actor.spaceId },
        include: { bot: { select: { id: true, name: true } } },
      }),
    );
    if (!routine) return c.json({ ok: false, error: "Not found" }, 404);

    const extras = readRoutineExtras(routine.id);
    const deliveryTarget = extras.config.deliveryTarget;
    if (!deliveryTarget) {
      return c.json(
        {
          ok: false,
          error: pickLoomText(
            locale,
            "该任务未配置外部投递目标",
            "No external delivery target configured for this routine",
          ),
        },
        400,
      );
    }

    const existing = extras.deliveries.find((d) => d.runId === runId);
    let text = "";
    const botMessage = await runAsTenant(actor, () =>
      deps.prisma.message.findFirst({
        where: { runId, botId: routine.botId, role: "bot" },
        orderBy: { seq: "desc" },
        select: { blocks: true },
      }),
    );
    if (botMessage && Array.isArray(botMessage.blocks)) {
      text = (botMessage.blocks as Array<{ kind?: string; text?: string }>)
        .filter((b) => b.kind === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n")
        .trim();
    }
    if (!text) {
      text = existing?.textPreview ?? "";
    }
    if (!text) {
      return c.json(
        {
          ok: false,
          error: pickLoomText(
            locale,
            "未找到该次运行的输出内容",
            "No output content found for this run",
          ),
        },
        400,
      );
    }

    const nowIso = new Date().toISOString();
    const nextAttempts = (existing?.attempts ?? 0) + 1;

    if (deliveryTarget.kind === "webhook") {
      const res = await deliverRoutineResultWebhook(deliveryTarget.url, {
        routineId: routine.id,
        routineName: routine.name,
        runId,
        botId: routine.bot.id,
        botName: routine.bot.name,
        text,
        completedAt: nowIso,
      });
      const delivery = recordRoutineDelivery(routine.id, {
        runId,
        status: res.ok ? "sent" : "failed",
        error: res.ok ? null : res.error,
        targetLabel: deliveryTarget.label?.trim() || deliveryTarget.url,
        attempts: nextAttempts,
        updatedAt: nowIso,
        sentAt: res.ok ? nowIso : null,
        textPreview: text.slice(0, 2000),
      });
      return c.json({ ok: res.ok, delivery });
    }

    if (deliveryTarget.kind === "notification_channel") {
      const res = await deliverRoutineNotificationChannel({
        spaceId: actor.spaceId,
        channelId: deliveryTarget.channelId,
        title: `${routine.name} · ${routine.bot.name}`,
        message: text,
        runId,
        dataDir: deps.dataDir,
        encryptionKey: deps.encryptionKey,
      });
      const delivery = recordRoutineDelivery(routine.id, {
        runId,
        status: res.ok ? "sent" : "failed",
        error: res.ok ? null : res.error,
        targetLabel: deliveryTarget.label?.trim() || res.channelName || deliveryTarget.channelId,
        attempts: nextAttempts,
        updatedAt: nowIso,
        sentAt: res.ok ? nowIso : null,
        textPreview: text.slice(0, 2000),
      });
      return c.json({ ok: res.ok, delivery });
    }

    const group = await runAsTenant(actor, () =>
      deps.prisma.chatGroup.findFirst({
        where: { id: deliveryTarget.groupId, spaceId: actor.spaceId, archivedAt: null },
        include: { thread: { select: { id: true } } },
      }),
    );
    if (!group?.thread) {
      const delivery = recordRoutineDelivery(routine.id, {
        runId,
        status: "failed",
        error: pickLoomText(locale, "目标群组不存在或已归档", "Target group not found or archived"),
        targetLabel: deliveryTarget.label?.trim() || deliveryTarget.groupId,
        attempts: nextAttempts,
        updatedAt: nowIso,
        sentAt: null,
        textPreview: text.slice(0, 2000),
      });
      return c.json({ ok: false, delivery });
    }
    const targetThreadId = group.thread.id;
    const formatted = `[${routine.name} · ${routine.bot.name}]\n${text}`;
    const blocks = [{ kind: "text" as const, text: formatted }];
    const seq = await runAsTenant(actor, () =>
      deps.prisma.$transaction(async (tx) => {
        const message = await createThreadMessageInTransaction(tx, {
          threadId: targetThreadId,
          botId: routine.bot.id,
          role: "bot",
          blocks,
        });
        const event = await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId: targetThreadId,
          botId: routine.bot.id,
          type: "thread.message.created",
          payload: { messageId: message.id, role: "bot", blocks },
        });
        return event.seq;
      }, THREAD_LOCK_TRANSACTION_OPTIONS),
    );
    await runAsTenant(actor, () => deps.events.notify(targetThreadId, seq));
    const delivery = recordRoutineDelivery(routine.id, {
      runId,
      status: "sent",
      error: null,
      targetLabel: deliveryTarget.label?.trim() || group.name,
      attempts: nextAttempts,
      updatedAt: nowIso,
      sentAt: nowIso,
      textPreview: text.slice(0, 2000),
    });
    return c.json({ ok: true, delivery });
  });

  app.get("/api/loom/routines/feed", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const feed = getOrCreateRoutineFeed(actor, false);
    const origin = resolveRequestOrigin(c.req.raw, deps.publishedInboundOrigin);
    return c.json({
      enabled: Boolean(feed),
      url: feed
        ? `${origin}/api/v1/routines/calendar.ics?token=${encodeURIComponent(feed.token)}`
        : null,
    });
  });

  app.post("/api/loom/routines/feed", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const feed = getOrCreateRoutineFeed(actor, true)!;
    const origin = resolveRequestOrigin(c.req.raw, deps.publishedInboundOrigin);
    return c.json({
      enabled: true,
      url: `${origin}/api/v1/routines/calendar.ics?token=${encodeURIComponent(feed.token)}`,
    });
  });

  app.post("/api/loom/routines/feed/rotate", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const feed = rotateRoutineFeed(actor);
    const origin = resolveRequestOrigin(c.req.raw, deps.publishedInboundOrigin);
    return c.json({
      enabled: true,
      url: `${origin}/api/v1/routines/calendar.ics?token=${encodeURIComponent(feed.token)}`,
    });
  });

  app.delete("/api/loom/routines/feed", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    disableRoutineFeed(actor);
    return c.json({ enabled: false, url: null });
  });

  app.get("/api/v1/routines/calendar.ics", async (c) => {
    const token = c.req.query("token")?.trim() ?? "";
    const scope = findRoutineFeedByToken(token);
    if (!scope) return c.text("Not Found", 404);
    const botFilter = c.req.query("botId")?.trim() || undefined;

    const routines = await runAsSystem("routine ics feed", () =>
      deps.prisma.routine.findMany({
        where: {
          spaceId: scope.spaceId,
          active: true,
          ...(botFilter ? { botId: botFilter } : {}),
          bot: { archivedAt: null },
        },
        include: { bot: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
    );

    const now = new Date();
    const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60_000);
    const stamp = formatIcsUtc(now);
    const eventsLines: string[] = [];
    let totalEvents = 0;

    for (const routine of routines) {
      if (totalEvents >= 200) break;
      const summary = `${routine.name} (${routine.bot.name})`;
      const desc = routine.prompt.slice(0, 300);

      if (isOneShotRoutineCrons(routine.crons)) {
        if (routine.nextRunAt && routine.nextRunAt >= now && routine.nextRunAt <= horizon) {
          const end = new Date(routine.nextRunAt.getTime() + 30 * 60_000);
          eventsLines.push(
            "BEGIN:VEVENT",
            `UID:${routine.id}-once-${routine.nextRunAt.getTime()}@loom`,
            `DTSTAMP:${stamp}`,
            `DTSTART:${formatIcsUtc(routine.nextRunAt)}`,
            `DTEND:${formatIcsUtc(end)}`,
            `SUMMARY:${escapeIcsText(summary)}`,
            `DESCRIPTION:${escapeIcsText(desc)}`,
            "END:VEVENT",
          );
          totalEvents += 1;
        }
        continue;
      }

      if (routine.crons.length === 0) continue;
      let cursor = new Date(now.getTime() - 1000);
      for (let i = 0; i < 30 && totalEvents < 200; i += 1) {
        let next: Date | null = null;
        try {
          next = nextCronDateAcross(routine.crons, cursor, routine.timezone);
        } catch {
          break;
        }
        if (!next || next > horizon) break;
        if (routine.endsAt && next > routine.endsAt) break;
        const end = new Date(next.getTime() + 30 * 60_000);
        eventsLines.push(
          "BEGIN:VEVENT",
          `UID:${routine.id}-${next.getTime()}@loom`,
          `DTSTAMP:${stamp}`,
          `DTSTART:${formatIcsUtc(next)}`,
          `DTEND:${formatIcsUtc(end)}`,
          `SUMMARY:${escapeIcsText(summary)}`,
          `DESCRIPTION:${escapeIcsText(desc)}`,
          "END:VEVENT",
        );
        totalEvents += 1;
        cursor = new Date(next.getTime() + 1000);
      }
    }

    const locale = resolveRequestLocale(c.req.raw.headers);
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//DesignPod//Routines Calendar//CN",
      "CALSCALE:GREGORIAN",
      pickLoomText(locale, "X-WR-CALNAME:DesignPod 自动化日程", "X-WR-CALNAME:DesignPod Routines"),
      ...eventsLines,
      "END:VCALENDAR",
      "",
    ].join("\r\n");

    return new Response(ics, {
      status: 200,
      headers: {
        "content-type": "text/calendar; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  });

  app.post("/api/internal/loom/routines/handoff-workflow", async (c) => {
    const rawBody = await c.req.text();
    const locale = resolveRequestLocale(c.req.raw.headers);
    const secret = deps.encryptionKey || process.env.AUTH_SECRET || "loom-internal-secret";
    if (!verifyInternalSignature(rawBody, c.req.header("x-loom-handoff-signature"), secret)) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    const body = JSON.parse(rawBody) as {
      spaceId?: string;
      userId?: string;
      workflowId?: string;
      routineId?: string;
      runId?: string;
      text?: string;
      instruction?: string;
    };
    if (!body.spaceId || !body.userId || !body.workflowId) {
      return c.json({ ok: false, error: "Missing workflow target" }, 400);
    }
    const combinedInput = [body.instruction?.trim(), body.text?.trim()]
      .filter(Boolean)
      .join("\n\n");
    if (deps.startWorkflowRun) {
      const started = deps.startWorkflowRun({
        spaceId: body.spaceId,
        userId: body.userId,
        workflowId: body.workflowId,
        ...(combinedInput ? { triggerInput: combinedInput } : {}),
        locale,
      });
      if (!started) {
        return c.json({ ok: false, error: "Workflow not found" }, 404);
      }
      return c.json({ ok: true, runId: started.id });
    }
    const engineDataRoot = resolve(resolveSharedLoomDataDir(deps.dataDir), "loom-engine");
    const store = new LoomWorkflowStore(
      join(engineDataRoot, "workflows", sanitizeSegment(body.spaceId)),
      { recoverOnOpen: false },
    );
    const workflow = store.get(body.workflowId);
    if (!workflow) {
      store.close();
      return c.json({ ok: false, error: "Workflow not found" }, 404);
    }
    const runner = new LoomWorkflowRunner({
      store,
      runLlmPrompt: async (prompt, imagePaths) => {
        if (!deps.runLlmPrompt) {
          throw new Error(
            pickLoomText(locale, "未配置模型执行器", "Model runner is not configured"),
          );
        }
        return deps.runLlmPrompt(
          { userId: body.userId!, spaceId: body.spaceId! },
          prompt,
          imagePaths,
        );
      },
    });
    const wfRun = runner.startRun(
      workflow.id,
      {
        ...(combinedInput ? { triggerInput: combinedInput } : {}),
      },
      locale,
    );
    void runner.waitForIdle(wfRun.id).finally(() => {
      store.close();
    });
    return c.json({ ok: true, runId: wfRun.id });
  });
}
