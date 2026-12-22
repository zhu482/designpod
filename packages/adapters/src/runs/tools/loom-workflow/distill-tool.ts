import { pickLoomText } from "@designpod/studio-engine";
import type { WorkflowDistillResult } from "@designpod/studio-engine/workflows/workflow-distiller";
import {
  distillWorkflowFromCanvas,
  distillWorkflowFromChatTrace,
} from "@designpod/studio-engine/workflows/workflow-distiller";
import { runOneShotModelPrompt } from "../../../models/model-oneshot.js";
import type { RunContext } from "../../assembly/run-context.js";
import type { ToolCall } from "../run-tool-gate.js";
import {
  getLoomServices,
  getRunLocale,
  resolveTargetProjectId,
  scopedKeyForRun,
} from "../run-tools-loom-shared.js";
import { deliverWorkflowSummaryCard } from "./chat-callback.js";
import { loadChatTraceForDistillation } from "./chat-trace.js";
import { lintAndNormalizeWorkflowGraph } from "./graph-linter.js";
import {
  collectWorkflowLintEnvironment,
  formatWorkflowSummaryPayload,
  normalizeAndValidateGraph,
} from "./graph-ops.js";

function buildDistillLlmRunner(ctx: RunContext): ((prompt: string) => Promise<string>) | undefined {
  if (!ctx.runModel) return undefined;
  const runModel = ctx.runModel;
  return async (prompt: string) =>
    runOneShotModelPrompt(runModel, {
      prompt,
      ...(ctx.deps.runtime ? { runtime: ctx.deps.runtime } : {}),
      scope: {
        spaceId: ctx.run.spaceId,
        userId: ctx.run.userId,
        botId: ctx.bot.id,
      },
      maxTokens: 2048,
      timeoutMs: 30_000,
    });
}

export async function loomDistillWorkflow(ctx: RunContext, call: ToolCall) {
  const dataDir = ctx.deps.dataDir;
  if (!dataDir) {
    return call.finish({ error: "Loom workspace is unavailable (dataDir not configured)." });
  }
  const locale = getRunLocale(ctx);
  const action = typeof call.args.action === "string" ? call.args.action.trim() : "";
  const scoped = scopedKeyForRun(ctx);
  if (!scoped) {
    return call.finish({ error: "Invalid workspace scope for workflow distillation." });
  }
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);

  const name =
    typeof call.args.name === "string" && call.args.name.trim() ? call.args.name.trim() : undefined;
  const description =
    typeof call.args.description === "string" && call.args.description.trim()
      ? call.args.description.trim()
      : undefined;
  const goal =
    typeof call.args.goal === "string" && call.args.goal.trim() ? call.args.goal.trim() : undefined;
  const icon =
    typeof call.args.icon === "string" && call.args.icon.trim() ? call.args.icon.trim() : undefined;
  const parameterize = call.args.parameterize !== false;
  const save = call.args.save !== false;
  const includeApprovalGates = call.args.include_approval_gates !== false;
  const runLlmPrompt = parameterize ? buildDistillLlmRunner(ctx) : undefined;

  try {
    let distilled: WorkflowDistillResult | null;
    let sourceProjectId: string | undefined;
    let sourceThreadId: string | undefined;

    if (action === "distill_from_canvas") {
      const fromCanvasProject =
        typeof call.args.from_canvas_project === "string" && call.args.from_canvas_project.trim()
          ? call.args.from_canvas_project.trim()
          : typeof call.args.project_id === "string" && call.args.project_id.trim()
            ? call.args.project_id.trim()
            : undefined;
      const nodeIds = Array.isArray(call.args.node_ids)
        ? call.args.node_ids.filter(
            (id): id is string => typeof id === "string" && id.trim().length > 0,
          )
        : undefined;

      sourceProjectId = await resolveTargetProjectId(
        services.canvasStore,
        scoped.key,
        fromCanvasProject === "active" ? undefined : fromCanvasProject,
      );
      const snap = await services.canvasStore.getCanvasState(scoped.key, sourceProjectId);
      distilled = await distillWorkflowFromCanvas(snap.state, {
        ...(nodeIds?.length ? { nodeIds } : {}),
        name,
        description,
        goal,
        parameterize,
        locale,
        runLlmPrompt,
      });
      if (!distilled) {
        return call.finish({
          error: pickLoomText(
            locale,
            `画布项目（${sourceProjectId}）中没有可提炼的工作流卡片。`,
            `No distillable canvas cards found in project: ${sourceProjectId}`,
          ),
        });
      }
    } else if (action === "distill_from_chat") {
      const prisma = ctx.deps.prisma;
      if (!prisma) {
        return call.finish({
          error: pickLoomText(
            locale,
            "当前运行环境无法读取对话历史，暂不能从对话提炼工作流。",
            "Conversation history database is unavailable for chat workflow distillation.",
          ),
        });
      }
      sourceThreadId =
        typeof call.args.thread_id === "string" && call.args.thread_id.trim()
          ? call.args.thread_id.trim()
          : ctx.thread.id;
      const messageLimit =
        typeof call.args.message_limit === "number" && Number.isFinite(call.args.message_limit)
          ? Math.trunc(call.args.message_limit)
          : undefined;
      const trace = await loadChatTraceForDistillation(prisma, {
        spaceId: ctx.run.spaceId,
        threadId: sourceThreadId,
        limit: messageLimit,
      });
      if (!trace.found) {
        return call.finish({
          error: pickLoomText(
            locale,
            `未找到可访问的对话记录（${sourceThreadId}）。`,
            `Conversation thread not found: ${sourceThreadId}`,
          ),
        });
      }
      distilled = await distillWorkflowFromChatTrace(trace.messages, {
        name,
        description,
        goal,
        parameterize,
        includeApprovalGates,
        locale,
        runLlmPrompt,
      });
      if (!distilled) {
        return call.finish({
          error: pickLoomText(
            locale,
            "当前对话中还没有足够的操作或创作步骤可提炼为工作流。",
            "Not enough actionable steps in this conversation to distill into a workflow.",
          ),
        });
      }
    } else {
      return call.finish({ error: `Unsupported distill action: ${action}` });
    }

    const validated = normalizeAndValidateGraph(distilled.nodes, distilled.edges, false);
    if ("error" in validated) {
      return call.finish({ error: validated.error });
    }
    const lintEnv = await collectWorkflowLintEnvironment(ctx, scoped.spaceKey, locale ?? null);
    const lint = lintAndNormalizeWorkflowGraph(validated.nodes, validated.edges, lintEnv);
    const allWarnings = Array.from(
      new Set([...distilled.warnings, ...validated.warnings, ...lint.warnings]),
    );

    if (!save) {
      return call.finish({
        ok: lint.errors.length === 0,
        action: "distilled_preview",
        saved: false,
        source: distilled.source,
        parameterized: distilled.parameterized,
        mappedCount: distilled.mappedCount,
        ...(sourceProjectId ? { projectId: sourceProjectId } : {}),
        ...(sourceThreadId ? { threadId: sourceThreadId } : {}),
        ...(distilled.cardIdByNodeId ? { cardIdByNodeId: distilled.cardIdByNodeId } : {}),
        draft: {
          name: distilled.name,
          description: distilled.description,
          nodes: lint.nodes,
          edges: validated.edges,
        },
        ...(lint.errors.length > 0 ? { validationErrors: lint.errors } : {}),
        ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
        ...(lint.autoFixes.length > 0 ? { autoFixes: lint.autoFixes } : {}),
      });
    }

    if (lint.errors.length > 0) {
      return call.finish({
        error: `Distilled workflow validation failed with ${lint.errors.length} issue(s). Inspect validationErrors and save a repaired graph.`,
        validationErrors: lint.errors,
        draft: {
          name: distilled.name,
          description: distilled.description,
          nodes: lint.nodes,
          edges: validated.edges,
        },
        ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
      });
    }

    const created = store.create(
      {
        name: distilled.name,
        description: distilled.description,
        ...(icon ? { icon } : {}),
        nodes: lint.nodes,
        edges: validated.edges,
      },
      locale,
    );

    const summaryCardPosted = await deliverWorkflowSummaryCard({
      prisma: ctx.deps.prisma,
      events: ctx.deps.events,
      spaceId: ctx.run.spaceId,
      threadId: ctx.run.threadId,
      botId: ctx.bot.id,
      workflow: created,
      mode: "created",
      locale,
    });

    return call.finish({
      ok: true,
      action: "distilled",
      saved: true,
      ...(summaryCardPosted
        ? {
            summaryCardPosted: true,
            replyHint:
              "An interactive workflow summary card is already displayed in chat. Reply in 1-2 concise plain sentences without repeating the node list or exposing internal IDs.",
          }
        : {}),
      source: distilled.source,
      parameterized: distilled.parameterized,
      mappedCount: distilled.mappedCount,
      ...(sourceProjectId ? { projectId: sourceProjectId } : {}),
      ...(sourceThreadId ? { threadId: sourceThreadId } : {}),
      ...(distilled.cardIdByNodeId ? { cardIdByNodeId: distilled.cardIdByNodeId } : {}),
      workflow: formatWorkflowSummaryPayload(created),
      ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
      ...(lint.autoFixes.length > 0 ? { autoFixes: lint.autoFixes } : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}
