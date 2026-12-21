import { runAsSystem } from "@designpod/db";
import { bestEffort, getLogger } from "@designpod/logging";
import type { LoomWorkflowRunEvent } from "@designpod/studio-engine/workflows/workflow-runner";
import {
  deliverRoutineNotificationChannel,
  deliverRoutineResultWebhook,
  readRoutineExtras,
  recordRoutineDelivery,
  upsertRoutineWorkflowRun,
} from "../../../routines/routine-extras-store.js";
import type { WorkflowChatCallbackDeps } from "./chat-callback.js";
import {
  buildWorkflowCompletionMarkdown,
  deliverWorkflowOriginChatEvent,
  postBlocksToOriginThread,
} from "./chat-callback.js";
import { deliverWorkflowRemoteApprovalNotification } from "./remote-approval-delivery.js";

export interface WorkflowOriginCallbackDeps extends WorkflowChatCallbackDeps {
  readonly dataDir?: string | undefined;
  readonly encryptionKey?: string | undefined;
  readonly publicBaseUrl?: string | undefined;
  readonly actorUserId?: string | undefined;
}

/**
 * Handles lifecycle events (`waiting_approval`, `completed`, `failed`) for workflow runs
 * originating from a Routine (`origin.kind === "routine"`):
 * 1. Writes durable execution receipts back to `routine-extras-store` (`workflowRuns`)
 * 2. Publishes a content-free `"routines"` space change so the calendar updates live
 * 3. Pushes native approval cards into the routine's associated chat thread when paused
 * 4. Idempotently delivers completion summaries to configured `deliveryTarget` and/or chat
 */
export async function deliverWorkflowOriginRoutineEvent(
  deps: WorkflowOriginCallbackDeps,
  event: LoomWorkflowRunEvent,
): Promise<boolean> {
  const origin = event.run.origin;
  if (origin?.kind !== "routine") return false;
  const routineId = origin.routineId?.trim();
  if (!routineId) return false;

  // Enforce strict tenant isolation: verify routineId belongs to deps.spaceId before mutating
  // global routine-extras store or delivering to any configured routine webhook/channel.
  if (deps.prisma) {
    const owned = await runAsSystem("loom-workflow-routine-ownership-check", () =>
      deps.prisma!.routine.findFirst({
        where: { id: routineId, spaceId: deps.spaceId },
        select: { id: true },
      }),
    );
    if (!owned) return false;
  }

  const locale = event.run.locale ?? deps.locale;
  const nowIso = new Date().toISOString();
  const startedAtIso = new Date(event.run.startedAt || Date.now()).toISOString();

  if (event.type === "waiting_approval") {
    upsertRoutineWorkflowRun(
      routineId,
      {
        workflowRunId: event.run.id,
        workflowId: event.workflow.id,
        workflowName: event.workflow.name,
        status: "waiting",
        startedAt: startedAtIso,
        updatedAt: nowIso,
        waitingNodeTitle: event.node.title,
        scheduledFor: origin.scheduledFor ?? null,
      },
      deps.dataDir,
    );
    await bestEffort(
      "publish routine workflow waiting receipt",
      deps.events?.publishSpaceChange?.(deps.spaceId, "routines"),
    );
    await deliverWorkflowOriginChatEvent(deps, event, { allowRoutineOrigin: true });
    return true;
  }

  if (event.type === "failed") {
    const err = event.error?.trim() || event.run.error?.trim() || "Workflow failed";
    upsertRoutineWorkflowRun(
      routineId,
      {
        workflowRunId: event.run.id,
        workflowId: event.workflow.id,
        workflowName: event.workflow.name,
        status: "failed",
        startedAt: startedAtIso,
        updatedAt: nowIso,
        finishedAt: event.run.finishedAt ? new Date(event.run.finishedAt).toISOString() : nowIso,
        error: err.slice(0, 600),
        scheduledFor: origin.scheduledFor ?? null,
      },
      deps.dataDir,
    );
    await bestEffort(
      "publish routine workflow failed receipt",
      deps.events?.publishSpaceChange?.(deps.spaceId, "routines"),
    );
    if (await shouldNotifyRoutineChat(deps, routineId)) {
      await deliverWorkflowOriginChatEvent(deps, event, { allowRoutineOrigin: true });
    }
    return true;
  }

  // event.type === "completed"
  const summary = buildWorkflowCompletionMarkdown(event, locale);
  upsertRoutineWorkflowRun(
    routineId,
    {
      workflowRunId: event.run.id,
      workflowId: event.workflow.id,
      workflowName: event.workflow.name,
      status: "succeeded",
      startedAt: startedAtIso,
      updatedAt: nowIso,
      finishedAt: event.run.finishedAt ? new Date(event.run.finishedAt).toISOString() : nowIso,
      summary: summary.slice(0, 1200),
      scheduledFor: origin.scheduledFor ?? null,
    },
    deps.dataDir,
  );
  await bestEffort(
    "publish routine workflow completed receipt",
    deps.events?.publishSpaceChange?.(deps.spaceId, "routines"),
  );

  const deliverKey = `wf_routine_deliver:${event.run.id}:completed:${event.run.finishedAt ?? 0}`;
  if (!deps.store.claimNotificationKey(deliverKey)) return true;

  const extras = readRoutineExtras(routineId, deps.dataDir);
  const deliveryTarget = extras.config.deliveryTarget;
  if (deliveryTarget) {
    await deliverRoutineTargetSummary({
      deps,
      routineId,
      workflowRunId: event.run.id,
      workflowName: event.workflow.name,
      botId: origin.botId,
      deliveryTarget,
      text: summary,
      nowIso,
    });
  }

  if (await shouldNotifyRoutineChat(deps, routineId)) {
    await deliverWorkflowOriginChatEvent(deps, event, { allowRoutineOrigin: true });
  }
  return true;
}

/**
 * Unified workflow lifecycle event dispatcher shared across API and Copilot runners.
 * Routes `chat` runs to chat callbacks and `routine` runs to calendar receipts + delivery.
 */
export async function deliverWorkflowOriginEvent(
  deps: WorkflowOriginCallbackDeps,
  event: LoomWorkflowRunEvent,
): Promise<boolean> {
  let delivered = false;
  const kind = event.run.origin?.kind;
  if (kind === "chat") {
    delivered = await deliverWorkflowOriginChatEvent(deps, event);
  } else if (kind === "routine") {
    delivered = await deliverWorkflowOriginRoutineEvent(deps, event);
  }
  if (event.type === "waiting_approval") {
    const remoteSent = await deliverWorkflowRemoteApprovalNotification(deps, event);
    delivered = delivered || remoteSent;
  }
  return delivered;
}

async function shouldNotifyRoutineChat(
  deps: WorkflowOriginCallbackDeps,
  routineId: string,
): Promise<boolean> {
  if (!deps.prisma) return false;
  try {
    const row = await runAsSystem("loom-workflow-routine-callback", () =>
      deps.prisma!.routine.findFirst({
        where: { id: routineId, spaceId: deps.spaceId },
        select: { inChat: true, notify: true },
      }),
    );
    return Boolean(row && (row.inChat || row.notify));
  } catch {
    return false;
  }
}

async function deliverRoutineTargetSummary(params: {
  deps: WorkflowOriginCallbackDeps;
  routineId: string;
  workflowRunId: string;
  workflowName: string;
  botId?: string | undefined;
  deliveryTarget: NonNullable<ReturnType<typeof readRoutineExtras>["config"]["deliveryTarget"]>;
  text: string;
  nowIso: string;
}): Promise<void> {
  const { deps, routineId, workflowRunId, workflowName, botId, deliveryTarget, text, nowIso } =
    params;

  if (deliveryTarget.kind === "webhook") {
    const res = await deliverRoutineResultWebhook(deliveryTarget.url, {
      routineId,
      routineName: workflowName,
      botId: botId || "",
      botName: workflowName,
      runId: workflowRunId,
      text,
      completedAt: nowIso,
    });
    recordRoutineDelivery(
      routineId,
      {
        runId: workflowRunId,
        status: res.ok ? "sent" : "failed",
        error: res.ok ? null : res.error || "Webhook delivery failed",
        targetLabel: deliveryTarget.label?.trim() || deliveryTarget.url,
        attempts: 1,
        updatedAt: nowIso,
        sentAt: res.ok ? nowIso : null,
        textPreview: text.slice(0, 2000),
      },
      deps.dataDir,
    );
    return;
  }

  if (deliveryTarget.kind === "notification_channel") {
    const res = await deliverRoutineNotificationChannel({
      spaceId: deps.spaceId,
      channelId: deliveryTarget.channelId,
      title: workflowName,
      message: text,
      runId: workflowRunId,
      dataDir: deps.dataDir,
      encryptionKey: deps.encryptionKey,
    });
    recordRoutineDelivery(
      routineId,
      {
        runId: workflowRunId,
        status: res.ok ? "sent" : "failed",
        error: res.ok ? null : res.error || "Channel delivery failed",
        targetLabel: deliveryTarget.label?.trim() || res.channelName || deliveryTarget.channelId,
        attempts: 1,
        updatedAt: nowIso,
        sentAt: res.ok ? nowIso : null,
        textPreview: text.slice(0, 2000),
      },
      deps.dataDir,
    );
    return;
  }

  if (deliveryTarget.kind === "group" && deps.prisma && deps.events && botId) {
    try {
      const group = await runAsSystem("loom-workflow-routine-group-delivery", () =>
        deps.prisma!.chatGroup.findFirst({
          where: { id: deliveryTarget.groupId, spaceId: deps.spaceId, archivedAt: null },
          select: { name: true, thread: { select: { id: true } } },
        }),
      );
      if (!group?.thread?.id) {
        recordRoutineDelivery(
          routineId,
          {
            runId: workflowRunId,
            status: "failed",
            error: "Target group not found or archived",
            targetLabel: deliveryTarget.label?.trim() || deliveryTarget.groupId,
            attempts: 1,
            updatedAt: nowIso,
            sentAt: null,
            textPreview: text.slice(0, 2000),
          },
          deps.dataDir,
        );
        return;
      }
      await postBlocksToOriginThread({
        prisma: deps.prisma,
        events: deps.events,
        spaceId: deps.spaceId,
        threadId: group.thread.id,
        botId,
        blocks: [{ kind: "text", text }],
      });
      recordRoutineDelivery(
        routineId,
        {
          runId: workflowRunId,
          status: "sent",
          error: null,
          targetLabel: deliveryTarget.label?.trim() || group.name,
          attempts: 1,
          updatedAt: nowIso,
          sentAt: nowIso,
          textPreview: text.slice(0, 2000),
        },
        deps.dataDir,
      );
    } catch (error) {
      getLogger().warn("workflow.routine_group_delivery_failed", {
        routineId,
        workflowRunId,
        error,
      });
    }
  }
}
