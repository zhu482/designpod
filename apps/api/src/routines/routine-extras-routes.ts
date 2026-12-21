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
  upsertRoutineWorkflowRun,
} from "@designpod/adapters";
import type {
  LoomWorkflowRunOrigin,
  LoomWorkflowRunOriginKind,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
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
import { bestEffort } from "@designpod/logging";
import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import { LoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner";
import {
  computeNextScheduleRunAt,
  workflowScheduleToCron,
} from "@designpod/studio-engine/workflows/workflow-scheduler";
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
    origin?: LoomWorkflowRunOrigin;
    locale?: LoomLocale;
  }) => { id: string; workflowName: string } | null;
  /** Lists workflows with `triggerType === "schedule"` via the shared workflow store. */
  listScheduledWorkflows?: (spaceId: string) => LoomWorkflowSummary[];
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

const ExecutionTargetSchema = z.object({
  kind: z.literal("workflow"),
  workflowId: z.string().trim().min(1).max(120),
  triggerInput: z.string().max(4000).optional(),
});

const PatchExtrasSchema = z.object({
  webhookFilter: WebhookFilterSchema.nullable().optional(),
  missedPolicy: z.enum(["skip", "run-once"]).optional(),
  limitPolicy: z.enum(["wait", "skip"]).optional(),
  quietNoUpdate: z.boolean().optional(),
  deliveryTarget: DeliveryTargetSchema.nullable().optional(),
  handoff: HandoffSchema.nullable().optional(),
  executionTarget: ExecutionTargetSchema.nullable().optional(),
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
    return c.json({ extras: readAllRoutineExtras(ownedIds, deps.dataDir) });
  });

  app.get("/api/loom/routines/scheduled-workflows", async (c) => {
    const actor = await requireActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const summaries = deps.listScheduledWorkflows ? deps.listScheduledWorkflows(actor.spaceId) : [];
    const now = new Date();
    const items = summaries.map((summary) => {
      const trigger = summary.workflow.nodes.find((node) => node.kind === "trigger");
      const config = trigger?.config ?? {};
      const nextAt = computeNextScheduleRunAt(config, now);
      const cron = workflowScheduleToCron(config);
      return {
        workflowId: summary.workflow.id,
        name: summary.workflow.name,
        description: summary.workflow.description,
        icon: summary.workflow.icon ?? null,
        scheduleMode: typeof config.scheduleMode === "string" ? config.scheduleMode : "daily",
        scheduleTime: typeof config.scheduleTime === "string" ? config.scheduleTime : "09:00",
        scheduleTimezone:
          typeof config.scheduleTimezone === "string" && config.scheduleTimezone.trim()
            ? config.scheduleTimezone.trim()
            : null,
        scheduleDate: typeof config.scheduleDate === "string" ? config.scheduleDate : null,
        cron,
        nextRunAt: nextAt ? new Date(nextAt).toISOString() : null,
        latestRun: summary.latestRun
          ? {
              id: summary.latestRun.id,
              status: summary.latestRun.status,
              startedAt: new Date(summary.latestRun.startedAt).toISOString(),
              finishedAt: summary.latestRun.finishedAt
                ? new Date(summary.latestRun.finishedAt).toISOString()
                : null,
              error: summary.latestRun.error ?? null,
            }
          : null,
      };
    });
    return c.json({ workflows: items });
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
    const entry = updateRoutineExtrasConfig(routine.id, parsed.data, deps.dataDir);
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
    const scope = findRoutineFeedByToken(token, deps.dataDir);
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

    if (!botFilter && deps.listScheduledWorkflows) {
      const scheduledWorkflows = deps.listScheduledWorkflows(scope.spaceId);
      for (const summary of scheduledWorkflows) {
        if (totalEvents >= 200) break;
        const trigger = summary.workflow.nodes.find((node) => node.kind === "trigger");
        if (!trigger) continue;
        const wfSummary = `[Workflow] ${summary.workflow.name}`;
        const wfDesc = summary.workflow.description.slice(0, 300);
        let cursor = new Date(now.getTime());
        for (let i = 0; i < 30 && totalEvents < 200; i += 1) {
          const nextMs = computeNextScheduleRunAt(trigger.config, cursor);
          if (nextMs === null || nextMs > horizon.getTime()) break;
          const nextDate = new Date(nextMs);
          const end = new Date(nextMs + 30 * 60_000);
          eventsLines.push(
            "BEGIN:VEVENT",
            `UID:wf-${summary.workflow.id}-${nextMs}@loom`,
            `DTSTAMP:${stamp}`,
            `DTSTART:${formatIcsUtc(nextDate)}`,
            `DTEND:${formatIcsUtc(end)}`,
            `SUMMARY:${escapeIcsText(wfSummary)}`,
            `DESCRIPTION:${escapeIcsText(wfDesc)}`,
            "END:VEVENT",
          );
          totalEvents += 1;
          if (trigger.config.scheduleMode === "once") break;
          cursor = new Date(nextMs + 60_000);
        }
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
    if (Buffer.byteLength(rawBody, "utf8") > 512 * 1024) {
      return c.json({ ok: false, error: "Payload too large" }, 413);
    }
    const locale = resolveRequestLocale(c.req.raw.headers);
    const baseSecret = deps.encryptionKey || process.env.BETTER_AUTH_SECRET || "";
    if (!baseSecret) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    const tsHeader = c.req.header("x-loom-handoff-ts")?.trim();
    const sigHeader = c.req.header("x-loom-handoff-signature")?.trim();
    let sigValid = false;
    if (tsHeader && sigHeader) {
      const tsMs = Number(tsHeader);
      if (Number.isFinite(tsMs) && Math.abs(Date.now() - tsMs) <= 5 * 60 * 1000) {
        const signingKey = createHmac("sha256", baseSecret)
          .update("designpod-routine-handoff-v1")
          .digest();
        const expected = createHmac("sha256", signingKey)
          .update(`${tsHeader}.${rawBody}`)
          .digest("hex");
        const a = Buffer.from(sigHeader, "utf8");
        const b = Buffer.from(expected, "utf8");
        sigValid = a.length === b.length && timingSafeEqual(a, b);
      }
    }
    if (!sigValid) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    let body: {
      spaceId?: string;
      userId?: string;
      botId?: string;
      threadId?: string;
      workflowId?: string;
      routineId?: string;
      runId?: string;
      text?: string;
      instruction?: string;
      triggerInput?: string;
      scheduledFor?: string;
      originKind?: LoomWorkflowRunOriginKind;
    };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    if (!body.spaceId || !body.userId || !body.workflowId) {
      return c.json({ ok: false, error: "Missing workflow target" }, 400);
    }
    const combinedInput = [body.triggerInput?.trim(), body.instruction?.trim(), body.text?.trim()]
      .filter(Boolean)
      .join("\n\n");
    const origin: LoomWorkflowRunOrigin | undefined = body.routineId
      ? {
          kind: body.originKind ?? "routine",
          routineId: body.routineId,
          ...(body.runId ? { routineRunId: body.runId } : {}),
          ...(body.botId ? { botId: body.botId } : {}),
          ...(body.threadId ? { threadId: body.threadId } : {}),
          ...(body.scheduledFor ? { scheduledFor: body.scheduledFor } : {}),
        }
      : undefined;
    if (deps.startWorkflowRun) {
      const started = deps.startWorkflowRun({
        spaceId: body.spaceId,
        userId: body.userId,
        workflowId: body.workflowId,
        ...(body.botId ? { agentId: body.botId } : {}),
        ...(combinedInput ? { triggerInput: combinedInput } : {}),
        ...(origin ? { origin } : {}),
        locale,
      });
      if (!started) {
        return c.json({ ok: false, error: "Workflow not found" }, 404);
      }
      if (body.routineId) {
        const nowIso = new Date().toISOString();
        upsertRoutineWorkflowRun(
          body.routineId,
          {
            workflowRunId: started.id,
            workflowId: body.workflowId,
            workflowName: started.workflowName,
            status: "running",
            startedAt: nowIso,
            updatedAt: nowIso,
            scheduledFor: body.scheduledFor ?? null,
          },
          deps.dataDir,
        );
        await bestEffort(
          "publish routine workflow started receipt",
          deps.events.publishSpaceChange?.(body.spaceId, "routines"),
        );
      }
      return c.json({ ok: true, runId: started.id, workflowName: started.workflowName });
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
        ...(origin ? { origin } : {}),
      },
      locale,
    );
    void runner.waitForIdle(wfRun.id).finally(() => {
      store.close();
    });
    return c.json({ ok: true, runId: wfRun.id, workflowName: workflow.name });
  });
}
