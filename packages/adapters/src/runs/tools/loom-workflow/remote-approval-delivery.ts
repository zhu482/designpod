import { normalizeWorkflowApprovalQuestions } from "@designpod/canvas-contracts/workflow-graph";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { runAsSystem } from "@designpod/db";
import { getLogger } from "@designpod/logging";
import { pickLoomText } from "@designpod/studio-engine";
import { createRemoteApprovalToken } from "@designpod/studio-engine/workflows/remote-approval-token";
import type { LoomWorkflowRunEvent } from "@designpod/studio-engine/workflows/workflow-runner";
import {
  deliverRoutineNotificationChannel,
  readRoutineExtras,
} from "../../../routines/routine-extras-store.js";
import type { WorkflowOriginCallbackDeps } from "./routine-callback.js";

function resolvePublicBaseUrl(explicit?: string | undefined): string {
  const candidates = [explicit, process.env.PUBLIC_URL, process.env.APP_URL, process.env.WEB_URL];
  for (const raw of candidates) {
    if (typeof raw === "string" && /^https?:\/\//i.test(raw.trim())) {
      return raw.trim().replace(/\/+$/, "");
    }
  }
  const port = process.env.API_PORT || process.env.PORT || "3100";
  return `http://127.0.0.1:${port}`;
}

async function resolveNotificationChannelId(
  deps: WorkflowOriginCallbackDeps,
  event: Extract<LoomWorkflowRunEvent, { type: "waiting_approval" }>,
): Promise<string | null> {
  const nodeChannelId =
    typeof event.node.config.notificationChannelId === "string"
      ? event.node.config.notificationChannelId.trim()
      : "";
  if (nodeChannelId) return nodeChannelId;

  if (event.run.origin?.kind === "routine" && event.run.origin.routineId?.trim()) {
    const routineId = event.run.origin.routineId.trim();
    if (deps.prisma) {
      const owned = await runAsSystem("loom-workflow-remote-approval-routine-check", () =>
        deps.prisma!.routine.findFirst({
          where: { id: routineId, spaceId: deps.spaceId },
          select: { id: true },
        }),
      );
      if (!owned) return null;
    }
    const extras = readRoutineExtras(routineId, deps.dataDir);
    if (extras.config.deliveryTarget?.kind === "notification_channel") {
      const ch = extras.config.deliveryTarget.channelId.trim();
      if (ch) return ch;
    }
  }
  return null;
}

/**
 * Formats a concise external-channel message with questions, options, and a signed remote approval link.
 */
export function buildRemoteApprovalChannelMessage(params: {
  readonly workflowName: string;
  readonly nodeTitle: string;
  readonly questions: readonly {
    readonly title: string;
    readonly options: readonly string[];
  }[];
  readonly approvalUrl: string;
  readonly locale?: string | null | undefined;
}): string {
  const { workflowName, nodeTitle, questions, approvalUrl, locale } = params;
  const lines: string[] = [
    pickLoomText(
      locale,
      `工作流「${workflowName}」已暂停在审批节点「${nodeTitle}」，等待你的确认：`,
      `Workflow "${workflowName}" is waiting for your approval at step "${nodeTitle}":`,
    ),
  ];

  for (let i = 0; i < Math.min(questions.length, 4); i++) {
    const q = questions[i]!;
    lines.push("", `${i + 1}. ${q.title}`);
    q.options.slice(0, 6).forEach((opt, idx) => {
      const letter = String.fromCharCode(65 + idx);
      lines.push(`   ${letter}. ${opt}`);
    });
  }

  lines.push(
    "",
    pickLoomText(
      locale,
      `点击远程拍板（24 小时内有效）：${approvalUrl}`,
      `Open remote approval link (valid for 24h): ${approvalUrl}`,
    ),
  );
  return lines.join("\n");
}

/**
 * Pushes a signed remote-approval notification to a configured external notification channel
 * (Feishu, DingTalk, WeCom, Slack, Telegram, Webhook) when a workflow pauses on an approval step.
 * Idempotent per `(runId, nodeId, attempt)` so repeated events never spam external groups.
 */
export async function deliverWorkflowRemoteApprovalNotification(
  deps: WorkflowOriginCallbackDeps,
  event: LoomWorkflowRunEvent,
): Promise<boolean> {
  if (event.type !== "waiting_approval") return false;
  const channelId = await resolveNotificationChannelId(deps, event);
  if (!channelId) return false;

  const attemptMarker = event.stepRun.startedAt ?? event.stepRun.loopCount ?? 0;
  const dedupeKey = `wf_remote_approval:${event.run.id}:${event.node.id}:${attemptMarker}`;
  if (!deps.store.claimNotificationKey(dedupeKey)) return false;

  const encryptionKey = deps.encryptionKey?.trim() || resolveEncryptionKey(process.env);
  const token = createRemoteApprovalToken(encryptionKey, {
    spaceId: deps.spaceId,
    runId: event.run.id,
    nodeId: event.node.id,
    ...(deps.actorUserId ? { actorUserId: deps.actorUserId } : {}),
    ...(typeof event.stepRun.startedAt === "number"
      ? { stepStartedAt: event.stepRun.startedAt }
      : {}),
  });
  const baseUrl = resolvePublicBaseUrl(deps.publicBaseUrl);
  const approvalUrl = `${baseUrl}/api/loom/public/workflow-approval/${encodeURIComponent(token)}`;
  const locale = event.run.locale ?? deps.locale;
  const questions = normalizeWorkflowApprovalQuestions(event.stepRun.approvalQuestions, {
    maxQuestions: 12,
    maxOptions: 24,
  });

  const message = buildRemoteApprovalChannelMessage({
    workflowName: event.workflow.name,
    nodeTitle: event.node.title,
    questions: questions.map((q) => ({
      title: q.title,
      options: Array.isArray(q.options) ? q.options : [],
    })),
    approvalUrl,
    locale,
  });

  try {
    const res = await deliverRoutineNotificationChannel({
      spaceId: deps.spaceId,
      channelId,
      title: pickLoomText(
        locale,
        `待审批：${event.workflow.name} · ${event.node.title}`,
        `Approval Needed: ${event.workflow.name} · ${event.node.title}`,
      ),
      message,
      runId: event.run.id,
      dataDir: deps.dataDir,
      encryptionKey,
    });
    return res.ok;
  } catch (error) {
    getLogger().warn("workflow.remote_approval_notification_failed", {
      runId: event.run.id,
      nodeId: event.node.id,
      channelId,
      error,
    });
    return false;
  }
}
