import type {
  LoomWorkflowRun,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { assertOutboundHttpUrl } from "../../../inspiration/public-fetch.js";
import { pickLoomText } from "../../../locale-utils.js";
import { asString, interpolateRecordStrings, resolveWorkflowTemplate } from "../graph-utils.js";
import type { WorkflowNodeExecutionContext } from "../types.js";
import { executeArtifactNode } from "./artifact-node.js";
import {
  executeApprovalNode,
  executeAssetNode,
  executeConditionNode,
  executeLlmNode,
  executeTriggerNode,
} from "./core-nodes.js";

const MAX_SUBWORKFLOW_DEPTH = 3;

export async function executeNotifyNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, workflow, run, stepRuns, upstream, startedAt, locale, signal } = ctx;
  const target = asString(node.config.target || node.config.channel, "notify");
  const rawMsg =
    asString(node.config.message).trim() ||
    pickLoomText(
      locale,
      `工作流「${workflow.name}」执行完成`,
      `Workflow "${workflow.name}" completed`,
    );
  const fallbackInput = upstream.rawText || upstream.text || run.triggerInput || "";
  const msg = resolveWorkflowTemplate(rawMsg, workflow, stepRuns, fallbackInput);
  const fullText =
    rawMsg.includes("{{input}}") || rawMsg.includes("{{prev}}")
      ? msg
      : upstream.text
        ? `${msg}\n\n${upstream.text}`
        : msg;

  if (target === "file" && deps.writeWorkspaceFile) {
    const relPath =
      asString(node.config.filePath).trim() || `outputs/notify-${Date.now().toString(36)}.md`;
    const saved = await deps.writeWorkspaceFile({
      agentId: run.agentId || "default",
      path: relPath,
      content: fullText,
      title: node.title || workflow.name,
      signal,
    });
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    const outAssetIds = saved.assetId
      ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
      : upstream.assetIds;
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputPath: saved.path,
      outputText: pickLoomText(
        locale,
        `已保存为文件并同步资料库：${saved.path}`,
        `Saved to file and synced to library: ${saved.path}`,
      ),
      ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
    };
  }

  if (target === "channel" && deps.deliverChannelMessage) {
    const targetBotId = asString(node.config.targetBotId).trim() || run.agentId || "default";
    const delivered = await deps.deliverChannelMessage({
      targetBotId,
      message: fullText,
      workflowName: workflow.name,
      signal,
    });
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputText:
        delivered.summary ||
        pickLoomText(
          locale,
          `已投递到对话频道（助手 ${targetBotId}）：\n${fullText.slice(0, 240)}`,
          `Delivered to chat channel (assistant ${targetBotId}):\n${fullText.slice(0, 240)}`,
        ),
    };
  }

  if (target === "messaging") {
    const rawIds = Array.isArray(node.config.channelIds)
      ? node.config.channelIds.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        )
      : [];
    const singleId = asString(node.config.channelId).trim();
    const channelIds = rawIds.length > 0 ? rawIds : singleId ? [singleId] : [];
    if (channelIds.length === 0) {
      return {
        nodeId: node.id,
        status: "failed",
        startedAt,
        finishedAt: Date.now(),
        error: pickLoomText(
          locale,
          "请先在「设置 → 消息渠道」连接并选择推送渠道",
          "Please connect and select a notification channel in Settings → Channels first",
        ),
      };
    }
    if (!deps.deliverNotificationChannels) {
      return {
        nodeId: node.id,
        status: "failed",
        startedAt,
        finishedAt: Date.now(),
        error: pickLoomText(
          locale,
          "当前运行环境尚未挂载消息渠道投递能力",
          "Notification channel delivery is not available in the current runtime",
        ),
      };
    }
    const delivered = await deps.deliverNotificationChannels({
      channelIds,
      title: node.title || workflow.name,
      message: fullText,
      workflowName: workflow.name,
      runId: run.id,
      signal,
    });
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    if (delivered.deliveredCount === 0) {
      return {
        nodeId: node.id,
        status: "failed",
        startedAt,
        finishedAt: Date.now(),
        error:
          delivered.errors?.join(pickLoomText(locale, "；", "; ")) ||
          delivered.summary ||
          pickLoomText(locale, "消息推送失败", "Notification delivery failed"),
      };
    }
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputText: delivered.summary,
    };
  }

  if (target === "webhook") {
    const url = asString(node.config.webhookUrl).trim();
    if (!url) {
      return {
        nodeId: node.id,
        status: "failed",
        startedAt,
        finishedAt: Date.now(),
        error: pickLoomText(locale, "请填写 Webhook 接收地址", "Please provide a Webhook URL"),
      };
    }
    const payload = {
      workflowId: workflow.id,
      workflowName: workflow.name,
      runId: run.id,
      message: msg,
      output: upstream.text || "",
      timestamp: Date.now(),
    };
    const safeHookUrl = (await assertOutboundHttpUrl(url)).toString();
    const hookRes = deps.sendWebhook
      ? await deps.sendWebhook({ url: safeHookUrl, payload, signal })
      : await fetch(safeHookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        }).then((r) => ({ status: r.status }));
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputText: pickLoomText(
        locale,
        `已推送至 Webhook（HTTP ${hookRes.status}）`,
        `Sent to Webhook (HTTP ${hookRes.status})`,
      ),
    };
  }

  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: upstream.text ? `${msg}\n\n${upstream.text.slice(0, 300)}` : msg,
  };
}

export async function executeBrowserNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, workflow, run, stepRuns, upstream, startedAt, locale, signal } = ctx;
  if (!deps.runBrowserAction) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "当前运行环境尚未挂载浏览器工作流节点能力",
        "Browser workflow node capability is not available in the current runtime",
      ),
    };
  }
  const fallbackInput = upstream.rawText || run.triggerInput || "";
  const rawUrl = asString(node.config.url).trim();
  const url = rawUrl
    ? resolveWorkflowTemplate(rawUrl, workflow, stepRuns, fallbackInput).trim()
    : undefined;
  if (url) {
    await assertOutboundHttpUrl(url);
  }
  const rawAction = asString(node.config.action, "extract").trim();
  const action: "open" | "snapshot" | "extract" | "screenshot" =
    rawAction === "open" ||
    rawAction === "snapshot" ||
    rawAction === "extract" ||
    rawAction === "screenshot"
      ? rawAction
      : "extract";
  const rawInstruction = asString(node.config.instruction).trim();
  const instruction = rawInstruction
    ? resolveWorkflowTemplate(rawInstruction, workflow, stepRuns, fallbackInput)
    : undefined;
  const browserRes = await deps.runBrowserAction({
    ...(url ? { url } : {}),
    action,
    ...(instruction ? { instruction } : {}),
    agentId: run.agentId || "default",
    ...(run.projectId ? { projectId: run.projectId } : {}),
    signal,
  });
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: browserRes.text,
    ...(browserRes.screenshotPath ? { outputPath: browserRes.screenshotPath } : {}),
    ...(browserRes.cardId ? { outputCanvasCardId: browserRes.cardId } : {}),
    ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
  };
}

export async function executeToolNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, workflow, run, stepRuns, upstream, startedAt, locale, signal } = ctx;
  if (!deps.invokeTool) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "当前运行环境尚未挂载通用工具调用节点能力",
        "Tool invocation node capability is not available in the current runtime",
      ),
    };
  }
  const toolName = asString(node.config.toolName || node.config.tool).trim();
  if (!toolName) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "tool 节点缺少 toolName 配置",
        "tool node is missing toolName configuration",
      ),
    };
  }
  if (toolName === "loom_workflow") {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "tool 节点禁止递归调用 loom_workflow，请改用 subworkflow 节点",
        "tool node cannot recursively invoke loom_workflow; use a subworkflow node instead",
      ),
    };
  }
  const fallbackInput = upstream.rawText || run.triggerInput || "";
  const interpolatedArgs = interpolateRecordStrings(
    node.config.args,
    workflow,
    stepRuns,
    fallbackInput,
  );
  const toolRes = await deps.invokeTool({
    toolName,
    args: interpolatedArgs,
    agentId: run.agentId || "default",
    ...(run.projectId ? { projectId: run.projectId } : {}),
    signal,
  });
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: toolRes.text,
    ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
  };
}

export async function executeCanvasOpNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { deps, node, workflow, run, stepRuns, upstream, startedAt, locale, signal } = ctx;
  if (!deps.executeCanvasOp) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "当前运行环境尚未挂载画布操作节点能力",
        "Canvas operation node capability is not available in the current runtime",
      ),
    };
  }
  const operation = asString(node.config.operation || node.config.action).trim();
  if (!operation) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "canvas_op 节点缺少 operation 配置",
        "canvas_op node is missing operation configuration",
      ),
    };
  }
  const fallbackInput = upstream.rawText || run.triggerInput || "";
  const interpolatedArgs = interpolateRecordStrings(
    node.config.args ?? node.config,
    workflow,
    stepRuns,
    fallbackInput,
  );
  const canvasRes = await deps.executeCanvasOp({
    operation,
    args: interpolatedArgs,
    agentId: run.agentId || "default",
    ...(run.projectId ? { projectId: run.projectId } : {}),
    signal,
  });
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: canvasRes.text,
    ...(canvasRes.cardId ? { outputCanvasCardId: canvasRes.cardId } : {}),
    ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
  };
}

export async function executeSubworkflowNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const {
    deps,
    node,
    workflow,
    run,
    stepRuns,
    upstream,
    startedAt,
    locale,
    signal,
    shouldSkipCanvasDelivery,
    getSubworkflowTrail,
    startSubworkflowRun,
    trackChildRun,
    cancelRun,
    waitForIdle,
  } = ctx;

  const targetWorkflowId = asString(node.config.workflowId || node.config.targetWorkflowId).trim();
  if (!targetWorkflowId) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        "subworkflow 节点缺少目标 workflowId",
        "subworkflow node is missing target workflowId",
      ),
    };
  }
  const targetWorkflow = deps.store.get(targetWorkflowId);
  if (!targetWorkflow) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        `未找到子工作流：${targetWorkflowId}`,
        `Subworkflow not found: ${targetWorkflowId}`,
      ),
    };
  }
  const trail = getSubworkflowTrail(run.id, workflow.id);
  if (trail.visited.has(targetWorkflowId)) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        `检测到子工作流循环引用：${targetWorkflowId}`,
        `Cyclic subworkflow reference detected: ${targetWorkflowId}`,
      ),
    };
  }
  if (trail.depth + 1 > MAX_SUBWORKFLOW_DEPTH) {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error: pickLoomText(
        locale,
        `子工作流嵌套深度超过上限 (${MAX_SUBWORKFLOW_DEPTH})`,
        `Subworkflow nesting depth exceeded limit (${MAX_SUBWORKFLOW_DEPTH})`,
      ),
    };
  }
  const fallbackInput = upstream.rawText || run.triggerInput || "";
  const rawTriggerInput = asString(node.config.inputTemplate || node.config.triggerInput).trim();
  const childInput = rawTriggerInput
    ? resolveWorkflowTemplate(rawTriggerInput, workflow, stepRuns, fallbackInput)
    : fallbackInput;
  const nextVisited = new Set(trail.visited);
  nextVisited.add(targetWorkflowId);
  const childRun = startSubworkflowRun(
    targetWorkflowId,
    {
      triggerInput: childInput,
      agentId: run.agentId,
      ...(run.projectId ? { projectId: run.projectId } : {}),
      ...(run.skipCanvasDelivery || shouldSkipCanvasDelivery(run.id)
        ? { skipCanvasDelivery: true }
        : {}),
    },
    { depth: trail.depth + 1, visited: nextVisited },
    locale,
  );
  const untrack = trackChildRun(run.id, childRun.id);
  const onParentAbort = () => cancelRun(childRun.id);
  if (signal.aborted) {
    onParentAbort();
  } else {
    signal.addEventListener("abort", onParentAbort, { once: true });
  }
  let finishedChild: LoomWorkflowRun | null;
  try {
    finishedChild = await waitForIdle(childRun.id);
  } finally {
    signal.removeEventListener("abort", onParentAbort);
    untrack();
  }
  if (signal.aborted || finishedChild?.status === "cancelled") {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  if (!finishedChild || finishedChild.status !== "succeeded") {
    return {
      nodeId: node.id,
      status: "failed",
      startedAt,
      finishedAt: Date.now(),
      error:
        finishedChild?.error ||
        pickLoomText(
          locale,
          `子工作流「${targetWorkflow.name}」执行状态为 ${finishedChild?.status ?? "unknown"}`,
          `Subworkflow "${targetWorkflow.name}" ended with status ${finishedChild?.status ?? "unknown"}`,
        ),
    };
  }
  const childSteps = Object.values(finishedChild.stepRuns).filter((s) => s.status === "succeeded");
  const lastText =
    [...childSteps].reverse().find((s) => s.outputText?.trim())?.outputText ??
    pickLoomText(
      locale,
      `子工作流「${targetWorkflow.name}」执行完成`,
      `Subworkflow "${targetWorkflow.name}" completed`,
    );
  const lastPath = [...childSteps].reverse().find((s) => s.outputPath)?.outputPath;
  const lastCardId = [...childSteps]
    .reverse()
    .find((s) => s.outputCanvasCardId)?.outputCanvasCardId;
  const childAssetIds = childSteps.flatMap((s) => s.outputAssetIds ?? []);
  const mergedAssetIds = Array.from(new Set([...upstream.assetIds, ...childAssetIds]));
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: lastText,
    ...(lastPath ? { outputPath: lastPath } : {}),
    ...(lastCardId ? { outputCanvasCardId: lastCardId } : {}),
    ...(mergedAssetIds.length > 0 ? { outputAssetIds: mergedAssetIds } : {}),
  };
}

export async function executeWorkflowNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  try {
    switch (ctx.node.kind) {
      case "trigger":
        return await executeTriggerNode(ctx);
      case "asset":
        return executeAssetNode(ctx);
      case "llm":
        return await executeLlmNode(ctx);
      case "condition":
        return await executeConditionNode(ctx);
      case "approval":
        return await executeApprovalNode(ctx);
      case "media":
      case "artifact":
        return await executeArtifactNode(ctx);
      case "notify":
        return await executeNotifyNode(ctx);
      case "browser":
        return await executeBrowserNode(ctx);
      case "tool":
        return await executeToolNode(ctx);
      case "canvas_op":
        return await executeCanvasOpNode(ctx);
      case "subworkflow":
        return await executeSubworkflowNode(ctx);
      default:
        return {
          nodeId: ctx.node.id,
          status: "succeeded",
          startedAt: ctx.startedAt,
          finishedAt: Date.now(),
        };
    }
  } catch (error) {
    return {
      nodeId: ctx.node.id,
      status: "failed",
      startedAt: ctx.startedAt,
      finishedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
