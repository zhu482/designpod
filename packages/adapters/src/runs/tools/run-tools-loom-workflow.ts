import { basename, join, resolve } from "node:path";
import type { AgentRunModel } from "@designpod/adapter-kit";
import type {
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { findCanvasWorkflowMappedCardId } from "@designpod/canvas-contracts/workflow-graph";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { bestEffort } from "@designpod/logging";
import { pickLoomText } from "@designpod/studio-engine";
import { buildLoomCanvasMapForPrompt } from "@designpod/studio-engine/canvas-context";
import { cleanupLoomWorkflowReferences } from "@designpod/studio-engine/lifecycle-cleanup";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { convertCanvasStateToWorkflowGraph } from "@designpod/studio-engine/workflows/canvas-to-workflow";
import { matchWorkflowsByIntent } from "@designpod/studio-engine/workflows/workflow-match";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import type { LoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner";
import { createLoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner-factory";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import { resolveConnectedRunModel } from "../turn/run-model.js";
import { loomDistillWorkflow } from "./loom-workflow/distill-tool.js";
import { lintAndNormalizeWorkflowGraph } from "./loom-workflow/graph-linter.js";
import {
  applyIncrementalWorkflowPatch,
  buildWorkflowCapabilitiesPayload,
  collectWorkflowLintEnvironment,
  compileWorkflowWhiteboardJson,
  formatRunSummary,
  formatWorkflowSummaryPayload,
  isRecord,
  normalizeAndValidateGraph,
} from "./loom-workflow/graph-ops.js";
import {
  createWorkflowCanonicalArtifactBridge,
  deliverWorkflowOriginChatEvent,
  deliverWorkflowOriginEvent,
  deliverWorkflowSummaryCard,
  markChatRunAwaitingWorkflow,
  resolveWorkflowStartAttachments,
} from "./loom-workflow/index.js";
import {
  cacheWorkflowRunner,
  DEFAULT_WORKFLOW_WAIT_MS,
  dropCachedWorkflowRunner,
  getCachedWorkflowRunner,
  isTerminalWorkflowRunStatus,
  MAX_WORKFLOW_WAIT_MS,
  waitForWorkflowWindow,
} from "./loom-workflow/runner-cache.js";
import {
  getWorkflowBlueprintById,
  getWorkflowPatternsCatalog,
  searchWorkflowBlueprints,
} from "./loom-workflow/workflow-blueprints.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  createAesSecretCipher,
  getLoomServices,
  getRunLocale,
  resolveLoomWorkspacePathForRun,
  resolveRunLocale,
  resolveTargetProjectId,
  sanitizeSegment,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

function buildWorkflowRunner(
  ctx: RunContext,
  spaceKey: string,
  explicitLocale?: string | null,
): LoomWorkflowRunner {
  const locale = explicitLocale ?? getRunLocale(ctx);
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const engineDataRoot = join(resolve(dataDir), "loom-engine");
  const notificationChannelStore = new LoomNotificationChannelStore(
    engineDataRoot,
    createAesSecretCipher(resolveEncryptionKey(process.env)),
  );

  const resolveRunModelForWorkflow = async (input: {
    requestedModel?: string | undefined;
    reasoning?: "off" | "low" | "medium" | "high" | undefined;
  }): Promise<AgentRunModel> => {
    if (!ctx.runModel) {
      throw new Error(
        pickLoomText(
          locale,
          "当前运行未配置可用文本模型，无法执行工作流 AI 节点。",
          "No text model is configured for this run to execute workflow AI nodes.",
        ),
      );
    }
    let effectiveModel: AgentRunModel = ctx.runModel;
    const requestedModel = input.requestedModel?.trim();
    if (requestedModel) {
      let reqProvider = "";
      let reqModelId = "";
      if (requestedModel.includes("::")) {
        const [p, ...rest] = requestedModel.split("::");
        reqProvider = (p ?? "").trim();
        reqModelId = rest.join("::").trim();
      } else if (requestedModel.includes("/")) {
        const slashIdx = requestedModel.indexOf("/");
        reqProvider = requestedModel.slice(0, slashIdx).trim();
        reqModelId = requestedModel.slice(slashIdx + 1).trim();
      }
      if (reqProvider && reqModelId) {
        if (reqProvider === ctx.runModel.provider) {
          effectiveModel = { ...effectiveModel, id: reqModelId };
        } else {
          try {
            effectiveModel = await resolveConnectedRunModel(
              ctx.deps,
              { userId: ctx.run.userId, spaceId: ctx.run.spaceId },
              reqProvider,
              reqModelId,
            );
          } catch {
            // Remembered card model's credential/provider was deleted or disconnected:
            // fall back cleanly to the current run's active default model.
          }
        }
      }
    }
    if (input.reasoning) {
      effectiveModel = { ...effectiveModel, thinkingLevel: input.reasoning };
    }
    return effectiveModel;
  };

  return createLoomWorkflowRunner({
    dataDir,
    engineDataRoot,
    spaceId: ctx.run.spaceId,
    spaceKey,
    defaultAgentId: ctx.bot.id,
    store,
    assetStore,
    canvasStore: services.canvasStore,
    notificationChannelStore,
    mediaService: services.mediaService,
    mediaReady: services.mediaReady,
    getLocale: () => locale,
    compileWhiteboardJson: compileWorkflowWhiteboardJson,
    ...(ctx.deps.runtime && ctx.runModel
      ? {
          generateCanonicalArtifact: createWorkflowCanonicalArtifactBridge({
            dataDir,
            spaceId: ctx.run.spaceId,
            runtime: ctx.deps.runtime,
            resolveUserId: async () => ctx.run.userId,
            resolveRunModel: ({ requestedModel }) => resolveRunModelForWorkflow({ requestedModel }),
            getLocale: () => locale,
            shutdownSignal: ctx.deps.shutdownSignal,
            existingRunContext: ctx,
          }),
        }
      : {}),
    onRunUpdated: () => {
      notifyLoomWorkflowsSpaceChanged(ctx);
    },
    onRunEvent: async (event) => {
      await deliverWorkflowOriginEvent(
        {
          spaceId: ctx.run.spaceId,
          store,
          prisma: ctx.deps.prisma,
          events: ctx.deps.events,
          dataDir: ctx.deps.dataDir,
          locale,
        },
        event,
      );
    },
    runLlmPrompt: async (prompt, imagePaths, options) => {
      const effectiveModel = await resolveRunModelForWorkflow({
        requestedModel: options?.model,
        reasoning: options?.reasoning,
      });
      return runOneShotModelPrompt(effectiveModel, {
        prompt,
        imagePaths,
        ...(ctx.deps.runtime ? { runtime: ctx.deps.runtime } : {}),
        scope: {
          userId: ctx.run.userId,
          spaceId: ctx.run.spaceId,
          botId: options?.agentId?.trim() || ctx.bot.id,
        },
        ...(typeof options?.maxTokens === "number" ? { maxTokens: options.maxTokens } : {}),
        ...(typeof options?.timeoutMs === "number" ? { timeoutMs: options.timeoutMs } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      });
    },
    readCanvasContext: async (input) => {
      const wsPath = resolveLoomWorkspacePathForRun(
        dataDir,
        ctx.run.spaceId,
        input.agentId || ctx.bot.id,
        ctx.thread.groupId,
      );
      if (!wsPath) return null;
      return buildLoomCanvasMapForPrompt(wsPath, input.projectId);
    },
    saveArtifactToCanvasOverride: async (input) => {
      const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      const isHtml = input.kind === "webpage" || input.kind === "slides";
      const isWhiteboard = input.kind === "whiteboard";
      const safeSlug =
        input.title
          .replace(/[^\p{L}\p{N}_-]+/gu, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "workflow-output";
      const relPath =
        input.imagePath?.trim() ||
        (isWhiteboard
          ? `outputs/whiteboards/${Date.now().toString(36)}-${safeSlug}.reasoning.json`
          : input.kind === "slides"
            ? `outputs/presentations/${Date.now().toString(36)}-${safeSlug}.html`
            : `workflows/outputs/${Date.now().toString(36)}-${safeSlug}.${isHtml ? "html" : "md"}`);
      if (!input.imagePath && typeof input.content === "string") {
        const textToWrite = isWhiteboard
          ? compileWorkflowWhiteboardJson(input.title, input.content)
          : input.content;
        await services.canvasStore.writeFile({
          agentId: compositeKey,
          path: relPath,
          text: textToWrite,
        });
      }
      const savedLib = await assetStore
        .saveFromWorkspaceFile(services.canvasStore, {
          agentId: compositeKey,
          path: relPath,
          name: input.title || basename(relPath),
        })
        .catch(() => null);
      let cardId: string | undefined;
      if (input.deliverToCanvas !== false) {
        const targetProjectId =
          input.projectId || (await resolveTargetProjectId(services.canvasStore, compositeKey));
        const existingCanvasSnap = await services.canvasStore
          .getCanvasState(compositeKey, targetProjectId)
          .catch(() => null);
        const mappedFlowCardId = !input.batchIndex
          ? findCanvasWorkflowMappedCardId(existingCanvasSnap?.state, {
              workflowId: input.workflowId,
              runId: input.runId,
              nodeId: input.nodeId,
            })
          : null;
        if (mappedFlowCardId) {
          cardId = mappedFlowCardId;
        } else {
          const nodeKind =
            input.kind === "image"
              ? "image"
              : input.kind === "video"
                ? "video"
                : input.kind === "slides"
                  ? "presentation"
                  : input.kind === "webpage"
                    ? "webpage"
                    : isWhiteboard
                      ? "reasoning"
                      : "document";
          const upserted = await upsertNodeOnCanvas(services.canvasStore, compositeKey, {
            projectId: targetProjectId,
            kind: nodeKind,
            title: input.title,
            filePath: relPath,
            ...(typeof input.content === "string" && !isHtml && !isWhiteboard
              ? { content: input.content.slice(0, 2000) }
              : {}),
          }).catch(() => null);
          cardId = upserted?.nodeId;
        }
      }
      return {
        path: relPath,
        ...(savedLib?.id ? { assetId: savedLib.id } : {}),
        ...(cardId ? { cardId } : {}),
      };
    },
    executeCanvasOpOverride: async (input) => {
      const cleanAgent = sanitizeSegment(input.agentId) ?? ctx.bot.id;
      const compositeKey = `${spaceKey}::${cleanAgent}`;
      const projectId =
        input.projectId || (await resolveTargetProjectId(services.canvasStore, compositeKey));
      if (input.operation === "touch_card") {
        const cardId = typeof input.args.cardId === "string" ? input.args.cardId : "";
        if (!cardId) {
          throw new Error(
            pickLoomText(locale, "touch_card 需要提供 cardId", "touch_card requires cardId"),
          );
        }
        const applied = await applyCanvasOpOnProject(
          services.canvasStore,
          compositeKey,
          projectId,
          {
            type: "touch-card",
            id: cardId,
            ...(typeof input.args.note === "string" ? { note: input.args.note } : {}),
          },
        );
        return {
          text: pickLoomText(locale, `已刷新画布卡片 ${cardId}`, `Refreshed canvas card ${cardId}`),
          cardId,
          data: applied,
        };
      }
      const title =
        (typeof input.args.title === "string" && input.args.title.trim()) ||
        pickLoomText(locale, "工作流画布卡片", "Workflow Canvas Card");
      const kind = (typeof input.args.kind === "string" && input.args.kind.trim()) || "document";
      const upserted = await upsertNodeOnCanvas(services.canvasStore, compositeKey, {
        projectId,
        ...(typeof input.args.cardId === "string" && input.args.cardId.trim()
          ? { cardId: input.args.cardId.trim() }
          : {}),
        kind: kind as never,
        title,
        ...(typeof input.args.content === "string" ? { content: input.args.content } : {}),
        ...(typeof input.args.filePath === "string" ? { filePath: input.args.filePath } : {}),
      });
      return {
        text: pickLoomText(
          locale,
          `已更新画布卡片「${title}」(${upserted.nodeId})`,
          `Updated canvas card "${title}" (${upserted.nodeId})`,
        ),
        cardId: upserted.nodeId,
        data: upserted,
      };
    },
  });
}

async function loomListWorkflows(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const { getWorkflowStore } = getLoomServices(ctx.deps.dataDir);
  const store = getWorkflowStore(scoped.spaceKey);
  const workflowId =
    typeof call.args.workflow_id === "string" && call.args.workflow_id.trim()
      ? call.args.workflow_id.trim()
      : undefined;
  const intentText =
    typeof call.args.intent === "string" && call.args.intent.trim() ? call.args.intent.trim() : "";
  const explicitAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : undefined;
  const action = explicitAction ?? (workflowId ? "get" : intentText ? "match_intent" : "list");

  try {
    const locale = await resolveRunLocale(ctx);
    if (action === "capabilities") {
      return call.finish(
        await buildWorkflowCapabilitiesPayload(ctx, scoped.spaceKey, locale ?? null),
      );
    }

    if (action === "list_blueprints") {
      return call.finish({
        ok: true,
        action: "list_blueprints",
        ...getWorkflowPatternsCatalog(),
        blueprints: searchWorkflowBlueprints(intentText || undefined),
      });
    }

    if (action === "get_blueprint") {
      const blueprintId =
        typeof call.args.blueprint_id === "string" ? call.args.blueprint_id.trim() : "";
      if (!blueprintId) {
        return call.finish({
          error:
            "blueprint_id is required when action='get_blueprint'. Call list_blueprints first.",
        });
      }
      const blueprint = getWorkflowBlueprintById(blueprintId);
      if (!blueprint) {
        return call.finish({
          error: `Workflow blueprint not found: ${blueprintId}. Call action='list_blueprints' to see available IDs.`,
        });
      }
      return call.finish({
        ok: true,
        action: "get_blueprint",
        blueprint,
        adaptationHint:
          "Follow blueprint.adaptationGuide (coreNodeIds, optionalNodeRules, parameterSlots) and blueprint.nodeContracts to tailor prompts, platform ratios, and branches to the user's exact request; remove approval nodes for unattended flows, replace placeholder URLs/defaultInput, then call save.",
      });
    }

    if (action === "validate") {
      const validated = normalizeAndValidateGraph(
        call.args.nodes,
        call.args.edges ?? [],
        call.args.auto_layout !== false,
      );
      if ("error" in validated) {
        return call.finish({
          ok: false,
          action: "validate",
          error: validated.error,
        });
      }
      const lintEnv = await collectWorkflowLintEnvironment(
        ctx,
        scoped.spaceKey,
        locale ?? null,
        workflowId || undefined,
      );
      const lint = lintAndNormalizeWorkflowGraph(validated.nodes, validated.edges, lintEnv);
      const warnings = Array.from(new Set([...validated.warnings, ...lint.warnings]));
      return call.finish({
        ok: lint.errors.length === 0,
        action: "validate",
        ...(lint.errors.length > 0 ? { validationErrors: lint.errors } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(lint.autoFixes.length > 0 ? { autoFixes: lint.autoFixes } : {}),
      });
    }

    if (action === "match_intent") {
      if (!intentText) {
        return call.finish({ error: "intent is required when action='match_intent'." });
      }
      const matches = matchWorkflowsByIntent(store.list(locale), intentText);
      return call.finish({ ok: true, action: "match_intent", intent: intentText, matches });
    }

    if (action === "list_presets") {
      const existingNames = new Set(store.list(locale).map((wf) => wf.name.trim().toLowerCase()));
      const presets = createDefaultPresetWorkflows(locale).map((preset, index) => {
        const presetNodes = preset.nodes ?? [];
        const presetEdges = preset.edges ?? [];
        return {
          index: index + 1,
          name: preset.name,
          description: preset.description ?? "",
          nodeCount: presetNodes.length,
          edgeCount: presetEdges.length,
          alreadyInSpace: existingNames.has(preset.name.trim().toLowerCase()),
          nodes: presetNodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            config: n.config,
          })),
          edges: presetEdges,
        };
      });
      return call.finish({ ok: true, action: "list_presets", presets });
    }

    if (action === "get" || workflowId) {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='get'." });
      }
      const wf = store.get(workflowId, locale);
      if (!wf) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      const runs = store.listRuns(wf.id, 10).map(formatRunSummary);
      return call.finish({
        ok: true,
        workflow: {
          id: wf.id,
          name: wf.name,
          description: wf.description,
          nodes: wf.nodes.map((node) => ({
            id: node.id,
            kind: node.kind,
            title: node.title,
            ...(node.subtitle ? { subtitle: node.subtitle } : {}),
            position: node.position,
            config: node.config,
          })),
          edges: wf.edges,
        },
        recentRuns: runs,
      });
    }

    if (action !== "list") {
      return call.finish({ error: `Unsupported loom_workflow query action: ${action}` });
    }

    const workflows = store.list(locale).map((wf) => {
      const latestRun = store.listRuns(wf.id, 1)[0];
      return {
        id: wf.id,
        name: wf.name,
        description: wf.description,
        nodeCount: wf.nodes.length,
        edgeCount: wf.edges.length,
        ...(latestRun
          ? {
              latestRun: {
                id: latestRun.id,
                status: latestRun.status,
                startedAt: latestRun.startedAt,
              },
            }
          : {}),
      };
    });
    return call.finish({ ok: true, workflows });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomRunWorkflow(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const rawAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : "start";
  const action = rawAction === "status" ? "get_status" : rawAction;
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);
  const locale = await resolveRunLocale(ctx);

  const rawWait =
    typeof call.args.wait_ms === "number" && Number.isFinite(call.args.wait_ms)
      ? Math.trunc(call.args.wait_ms)
      : DEFAULT_WORKFLOW_WAIT_MS;
  const waitMs = Math.max(0, Math.min(MAX_WORKFLOW_WAIT_MS, rawWait));

  try {
    if (action === "get_status") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId)
        return call.finish({ error: "run_id is required when inspecting workflow status." });
      const run = store.getRun(runId);
      if (!run) return call.finish({ error: `Workflow run not found: ${runId}` });
      const workflow = store.get(run.workflowId);
      const includeDiagnostics = call.args.include_diagnostics === true;
      return call.finish({
        ok: true,
        run: formatRunSummary(run, { workflow, includeDiagnostics }),
      });
    }

    if (action === "approve_step") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='approve_step'." });
      const existingRun = store.getRun(runId);
      if (!existingRun) return call.finish({ error: `Workflow run not found: ${runId}` });

      const requestedNodeId =
        typeof call.args.node_id === "string" && call.args.node_id.trim()
          ? call.args.node_id.trim()
          : (existingRun.waitingNodeId ?? "");
      if (!requestedNodeId) {
        return call.finish({
          error: "node_id is required when the run does not currently have a waitingNodeId.",
        });
      }

      const rawAnswers = isRecord(call.args.answers) ? call.args.answers : undefined;
      const answers = rawAnswers
        ? Object.fromEntries(
            Object.entries(rawAnswers).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined;
      const rawMulti = isRecord(call.args.multi_answers) ? call.args.multi_answers : undefined;
      const multiAnswers = rawMulti
        ? Object.fromEntries(
            Object.entries(rawMulti)
              .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
              .map(([k, arr]) => [k, arr.filter((v): v is string => typeof v === "string")]),
          )
        : undefined;

      const approvalInput: LoomWorkflowApprovalSubmitInput = {
        ...(answers ? { answers } : {}),
        ...(multiAnswers ? { multiAnswers } : {}),
        ...(typeof call.args.skipped === "boolean" ? { skipped: call.args.skipped } : {}),
        ...(typeof call.args.regenerate === "boolean" ? { regenerate: call.args.regenerate } : {}),
        ...(typeof call.args.custom_note === "string" ? { customNote: call.args.custom_note } : {}),
      };

      const runner =
        getCachedWorkflowRunner(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      cacheWorkflowRunner(runId, runner);
      const releaseInline = markChatRunAwaitingWorkflow(ctx.run.id);
      let latest: LoomWorkflowRun;
      try {
        const updated = runner.submitApproval(runId, requestedNodeId, approvalInput, locale);
        latest = await waitForWorkflowWindow(runner, store, runId, waitMs, updated);
      } finally {
        releaseInline();
      }
      const resultCardPosted = await maybePostInlineTerminalResult(ctx, store, latest, locale);
      const wfForDiag = store.get(latest.workflowId);
      return call.finish({
        ok: true,
        action: "approve_step",
        completed: isTerminalWorkflowRunStatus(latest.status),
        ...(latest.status === "waiting" ? { approvalCardPosted: true } : {}),
        ...(resultCardPosted
          ? { resultCardPosted: true, replyHint: WORKFLOW_RESULT_CARD_REPLY_HINT }
          : {}),
        run: formatRunSummary(latest, { workflow: wfForDiag }),
      });
    }

    if (action === "rerun_step") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='rerun_step'." });
      const nodeId = typeof call.args.node_id === "string" ? call.args.node_id.trim() : "";
      if (!nodeId) return call.finish({ error: "node_id is required when action='rerun_step'." });
      const cascade = call.args.cascade !== false;

      const runner =
        getCachedWorkflowRunner(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      cacheWorkflowRunner(runId, runner);
      const releaseInline = markChatRunAwaitingWorkflow(ctx.run.id);
      let latest: LoomWorkflowRun;
      try {
        const updated = runner.rerunStep(runId, nodeId, cascade, locale);
        latest = await waitForWorkflowWindow(runner, store, runId, waitMs, updated);
      } finally {
        releaseInline();
      }
      const resultCardPosted = await maybePostInlineTerminalResult(ctx, store, latest, locale);
      const wfForDiag = store.get(latest.workflowId);
      return call.finish({
        ok: true,
        action: "rerun_step",
        completed: isTerminalWorkflowRunStatus(latest.status),
        ...(latest.status === "waiting" ? { approvalCardPosted: true } : {}),
        ...(resultCardPosted
          ? { resultCardPosted: true, replyHint: WORKFLOW_RESULT_CARD_REPLY_HINT }
          : {}),
        run: formatRunSummary(latest, { workflow: wfForDiag }),
      });
    }

    if (action === "cancel") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='cancel'." });
      const runner =
        getCachedWorkflowRunner(runId) ?? buildWorkflowRunner(ctx, scoped.spaceKey, locale);
      const cancelled = runner.cancelRun(runId);
      dropCachedWorkflowRunner(runId);
      return call.finish({
        ok: true,
        action: "cancel",
        cancelled: true,
        run: formatRunSummary(cancelled),
      });
    }

    if (action !== "start") {
      return call.finish({ error: `Unsupported loom_workflow run action: ${rawAction}` });
    }

    const workflowId =
      typeof call.args.workflow_id === "string" ? call.args.workflow_id.trim() : "";
    if (!workflowId) return call.finish({ error: "workflow_id is required when action='start'." });
    const wf = store.get(workflowId);
    if (!wf) return call.finish({ error: `Workflow not found: ${workflowId}` });

    const requestedProjectId =
      typeof call.args.project_id === "string" && call.args.project_id.trim()
        ? call.args.project_id.trim()
        : undefined;
    const projectId = requestedProjectId
      ? await resolveTargetProjectId(services.canvasStore, scoped.key, requestedProjectId)
      : undefined;
    const triggerInput =
      typeof call.args.trigger_input === "string" ? call.args.trigger_input : undefined;
    const attachments = await resolveWorkflowStartAttachments({
      args: call.args,
      turnImages: ctx.state?.turnReferenceImages,
      canvasStore: services.canvasStore,
      compositeKey: scoped.key,
    });
    const origin = {
      kind: "chat" as const,
      threadId: ctx.run.threadId,
      botId: ctx.bot.id,
      chatRunId: ctx.run.id,
    };

    const runner = buildWorkflowRunner(ctx, scoped.spaceKey, locale);
    const releaseInline = markChatRunAwaitingWorkflow(ctx.run.id);
    let latest: LoomWorkflowRun;
    try {
      const started = runner.startRun(
        workflowId,
        {
          ...(triggerInput !== undefined ? { triggerInput } : {}),
          ...attachments,
          origin,
          agentId: scoped.agentId,
          ...(projectId ? { projectId } : {}),
        },
        locale,
      );
      cacheWorkflowRunner(started.id, runner);
      latest = await waitForWorkflowWindow(runner, store, started.id, waitMs, started);
    } finally {
      releaseInline();
    }
    const resultCardPosted = await maybePostInlineTerminalResult(ctx, store, latest, locale);
    return call.finish({
      ok: true,
      completed: isTerminalWorkflowRunStatus(latest.status),
      ...(latest.status === "waiting" ? { approvalCardPosted: true } : {}),
      ...(resultCardPosted
        ? { resultCardPosted: true, replyHint: WORKFLOW_RESULT_CARD_REPLY_HINT }
        : {}),
      run: formatRunSummary(latest, { workflow: wf }),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomSaveWorkflow(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);
  const locale = await resolveRunLocale(ctx);

  const explicitAction =
    typeof call.args.action === "string" && call.args.action.trim()
      ? call.args.action.trim()
      : undefined;
  const workflowId =
    typeof call.args.workflow_id === "string" && call.args.workflow_id.trim()
      ? call.args.workflow_id.trim()
      : undefined;
  const fromCanvasProject =
    typeof call.args.from_canvas_project === "string" && call.args.from_canvas_project.trim()
      ? call.args.from_canvas_project.trim()
      : undefined;
  const nodeIdsFilter = Array.isArray(call.args.node_ids)
    ? call.args.node_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const name = typeof call.args.name === "string" ? call.args.name.trim() : undefined;
  const description =
    typeof call.args.description === "string" ? call.args.description.trim() : undefined;
  const icon =
    typeof call.args.icon === "string" && call.args.icon.trim() ? call.args.icon.trim() : undefined;
  const hasExplicitAutoLayout = typeof call.args.auto_layout === "boolean";
  const autoLayout = call.args.auto_layout !== false;

  const patchNodesArg = Array.isArray(call.args.patch_nodes) ? call.args.patch_nodes : undefined;
  const addNodesArg = Array.isArray(call.args.add_nodes) ? call.args.add_nodes : undefined;
  const removeNodeIdsArg = Array.isArray(call.args.remove_node_ids)
    ? call.args.remove_node_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const addEdgesArg = Array.isArray(call.args.add_edges) ? call.args.add_edges : undefined;
  const removeEdgeIdsArg = Array.isArray(call.args.remove_edge_ids)
    ? call.args.remove_edge_ids.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;
  const hasIncrementalOps = Boolean(
    patchNodesArg?.length ||
      addNodesArg?.length ||
      removeNodeIdsArg?.length ||
      addEdgesArg?.length ||
      removeEdgeIdsArg?.length,
  );
  const resolvedAction = explicitAction ?? (workflowId && hasIncrementalOps ? "patch" : "save");

  try {
    if (resolvedAction === "delete") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='delete'." });
      }
      for (const activeRun of store.listRuns(workflowId, 20)) {
        if (activeRun.status === "running" || activeRun.status === "waiting") {
          const cached = getCachedWorkflowRunner(activeRun.id);
          if (cached) {
            try {
              cached.cancelRun(activeRun.id);
            } catch {
              // Ignore if already deleted/cancelled
            }
            dropCachedWorkflowRunner(activeRun.id);
          }
        }
      }
      const deleted = store.delete(workflowId);
      if (!deleted) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      cleanupLoomWorkflowReferences(ctx.deps.dataDir, workflowId);
      return call.finish({ ok: true, action: "deleted", workflowId });
    }

    if (resolvedAction === "duplicate") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='duplicate'." });
      }
      const existing = store.get(workflowId, locale);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      const copyName =
        name || pickLoomText(locale, `${existing.name}（副本）`, `${existing.name} (Copy)`);
      const idSuffix = Date.now().toString(36).slice(-4);
      const nodeIdMap = new Map<string, string>();
      for (let idx = 0; idx < existing.nodes.length; idx += 1) {
        const oldId = existing.nodes[idx]!.id;
        nodeIdMap.set(oldId, `node-${idSuffix}-${idx + 1}`);
      }
      const remapConfigRefs = (value: unknown): unknown => {
        if (typeof value === "string") {
          return value.replace(/\{\{([a-zA-Z0-9_-]+)\.output\}\}/g, (full, refId: string) => {
            const mapped = nodeIdMap.get(refId);
            return mapped ? `{{${mapped}.output}}` : full;
          });
        }
        if (Array.isArray(value)) return value.map(remapConfigRefs);
        if (isRecord(value)) {
          return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapConfigRefs(v)]));
        }
        return value;
      };
      const cloned = store.create({
        name: copyName,
        description: description !== undefined ? description : existing.description,
        ...(icon || existing.icon ? { icon: icon ?? existing.icon } : {}),
        nodes: existing.nodes.map((n) => ({
          ...n,
          id: nodeIdMap.get(n.id) ?? n.id,
          position: { ...n.position },
          config: remapConfigRefs(n.config) as Record<string, unknown>,
        })),
        edges: existing.edges.map((e, idx) => ({
          ...e,
          id: `edge-${idSuffix}-${idx + 1}`,
          source: nodeIdMap.get(e.source) ?? e.source,
          target: nodeIdMap.get(e.target) ?? e.target,
        })),
      });
      const summaryCardPosted = await deliverWorkflowSummaryCard({
        prisma: ctx.deps.prisma,
        events: ctx.deps.events,
        spaceId: ctx.run.spaceId,
        threadId: ctx.run.threadId,
        botId: ctx.bot.id,
        workflow: cloned,
        mode: "created",
        locale,
      });
      return call.finish({
        ok: true,
        action: "duplicated",
        sourceWorkflowId: workflowId,
        ...(summaryCardPosted
          ? { summaryCardPosted: true, replyHint: WORKFLOW_SUMMARY_CARD_REPLY_HINT }
          : {}),
        workflow: formatWorkflowSummaryPayload(cloned),
      });
    }

    if (resolvedAction === "patch") {
      if (!workflowId) {
        return call.finish({ error: "workflow_id is required when action='patch'." });
      }
      const existing = store.get(workflowId);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }

      const patched = applyIncrementalWorkflowPatch(existing, {
        patchNodes: patchNodesArg,
        addNodes: addNodesArg,
        removeNodeIds: removeNodeIdsArg,
        addEdges: addEdgesArg,
        removeEdgeIds: removeEdgeIdsArg,
        hasExplicitAutoLayout,
        autoLayout,
      });
      if ("error" in patched) {
        return call.finish({ error: patched.error });
      }

      const lintEnv = await collectWorkflowLintEnvironment(
        ctx,
        scoped.spaceKey,
        locale ?? null,
        workflowId,
      );
      const lint = lintAndNormalizeWorkflowGraph(patched.nodes, patched.edges, lintEnv);
      const patchWarnings = Array.from(new Set([...patched.warnings, ...lint.warnings]));
      if (lint.errors.length > 0) {
        return call.finish({
          error: `Workflow validation failed with ${lint.errors.length} issue(s). Fix every item in validationErrors and call loom_workflow(action="patch") again.`,
          validationErrors: lint.errors,
          ...(patchWarnings.length > 0 ? { warnings: patchWarnings } : {}),
        });
      }

      const updated = store.update(
        workflowId,
        {
          ...(existing.revision !== undefined ? { expectedRevision: existing.revision } : {}),
          ...(name ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(icon ? { icon } : {}),
          nodes: lint.nodes,
          edges: patched.edges,
        },
        locale,
      );

      const summaryCardPosted = await deliverWorkflowSummaryCard({
        prisma: ctx.deps.prisma,
        events: ctx.deps.events,
        spaceId: ctx.run.spaceId,
        threadId: ctx.run.threadId,
        botId: ctx.bot.id,
        workflow: updated,
        mode: "updated",
        addedNodeIds: patched.addedNodeIds,
        patchedNodeIds: patched.patchedNodeIds,
        removedCount: patched.removedNodeIds.length,
        locale,
      });
      return call.finish({
        ok: true,
        action: "patched",
        ...(summaryCardPosted
          ? { summaryCardPosted: true, replyHint: WORKFLOW_SUMMARY_CARD_REPLY_HINT }
          : {}),
        patchedNodeIds: patched.patchedNodeIds,
        addedNodeIds: patched.addedNodeIds,
        removedNodeIds: patched.removedNodeIds,
        workflow: formatWorkflowSummaryPayload(updated),
        ...(patchWarnings.length > 0 ? { warnings: patchWarnings } : {}),
        ...(lint.autoFixes.length > 0 ? { autoFixes: lint.autoFixes } : {}),
      });
    }

    if (resolvedAction !== "save") {
      return call.finish({ error: `Unsupported loom_workflow save action: ${resolvedAction}` });
    }
    let rawNodesArg = call.args.nodes;
    let rawEdgesArg = call.args.edges;
    let convertedProjectId: string | undefined;
    let convertedTitle: string | undefined;
    let mappedCardCount: number | undefined;

    if (fromCanvasProject && rawNodesArg === undefined) {
      convertedProjectId = await resolveTargetProjectId(
        services.canvasStore,
        scoped.key,
        fromCanvasProject === "active" ? undefined : fromCanvasProject,
      );
      const snap = await services.canvasStore.getCanvasState(scoped.key, convertedProjectId);
      const converted = convertCanvasStateToWorkflowGraph(snap.state, {
        ...(nodeIdsFilter?.length ? { nodeIds: nodeIdsFilter } : {}),
        ...(name ? { defaultTitle: name } : {}),
        locale,
      });
      if (!converted) {
        return call.finish({
          error: `No convertible canvas cards found in project: ${convertedProjectId}`,
        });
      }
      rawNodesArg = converted.nodes;
      rawEdgesArg = converted.edges;
      convertedTitle = converted.title;
      mappedCardCount = converted.mappedCount;
    }

    if (workflowId) {
      const existing = store.get(workflowId);
      if (!existing) {
        return call.finish({ error: `Workflow not found: ${workflowId}` });
      }
      let nextNodes = existing.nodes;
      let nextEdges = existing.edges;
      let warnings: string[] = [];
      let autoFixes: string[] = [];

      if (rawNodesArg !== undefined || rawEdgesArg !== undefined) {
        const validated = normalizeAndValidateGraph(
          rawNodesArg !== undefined ? rawNodesArg : existing.nodes,
          rawEdgesArg !== undefined ? rawEdgesArg : existing.edges,
          autoLayout,
        );
        if ("error" in validated) {
          return call.finish({ error: validated.error });
        }
        const lintEnv = await collectWorkflowLintEnvironment(
          ctx,
          scoped.spaceKey,
          locale ?? null,
          workflowId,
        );
        const lint = lintAndNormalizeWorkflowGraph(validated.nodes, validated.edges, lintEnv);
        warnings = Array.from(new Set([...validated.warnings, ...lint.warnings]));
        if (lint.errors.length > 0) {
          return call.finish({
            error: `Workflow validation failed with ${lint.errors.length} issue(s). Fix every item in validationErrors and call loom_workflow(action="save") again.`,
            validationErrors: lint.errors,
            ...(warnings.length > 0 ? { warnings } : {}),
          });
        }
        nextNodes = lint.nodes;
        nextEdges = validated.edges;
        autoFixes = lint.autoFixes;
      }

      const updated = store.update(
        workflowId,
        {
          ...(existing.revision !== undefined ? { expectedRevision: existing.revision } : {}),
          ...(name ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(icon ? { icon } : {}),
          nodes: nextNodes,
          edges: nextEdges,
        },
        locale,
      );

      const summaryCardPosted = await deliverWorkflowSummaryCard({
        prisma: ctx.deps.prisma,
        events: ctx.deps.events,
        spaceId: ctx.run.spaceId,
        threadId: ctx.run.threadId,
        botId: ctx.bot.id,
        workflow: updated,
        mode: "updated",
        locale,
      });
      return call.finish({
        ok: true,
        action: "updated",
        ...(summaryCardPosted
          ? { summaryCardPosted: true, replyHint: WORKFLOW_SUMMARY_CARD_REPLY_HINT }
          : {}),
        ...(convertedProjectId ? { convertedFromCanvasProject: convertedProjectId } : {}),
        ...(mappedCardCount !== undefined ? { mappedCardCount } : {}),
        workflow: {
          id: updated.id,
          name: updated.name,
          description: updated.description,
          nodeCount: updated.nodes.length,
          edgeCount: updated.edges.length,
          nodes: updated.nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            title: n.title,
            position: n.position,
          })),
          edges: updated.edges,
        },
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(autoFixes.length > 0 ? { autoFixes } : {}),
      });
    }

    const finalName = name || convertedTitle;
    if (!finalName) {
      return call.finish({ error: "name is required when creating a new workflow." });
    }
    const validated = normalizeAndValidateGraph(rawNodesArg, rawEdgesArg ?? [], autoLayout);
    if ("error" in validated) {
      return call.finish({ error: validated.error });
    }
    const lintEnv = await collectWorkflowLintEnvironment(ctx, scoped.spaceKey, locale ?? null);
    const lint = lintAndNormalizeWorkflowGraph(validated.nodes, validated.edges, lintEnv);
    const createWarnings = Array.from(new Set([...validated.warnings, ...lint.warnings]));
    if (lint.errors.length > 0) {
      return call.finish({
        error: `Workflow validation failed with ${lint.errors.length} issue(s). Fix every item in validationErrors and call loom_workflow(action="save") again.`,
        validationErrors: lint.errors,
        ...(createWarnings.length > 0 ? { warnings: createWarnings } : {}),
      });
    }

    const created = store.create({
      name: finalName,
      ...(description !== undefined
        ? { description }
        : convertedProjectId
          ? {
              description: pickLoomText(
                locale,
                `由画布项目（${convertedProjectId}）的 ${mappedCardCount ?? lint.nodes.length} 张卡片自动转化。`,
                `Converted automatically from ${mappedCardCount ?? lint.nodes.length} card(s) in canvas project (${convertedProjectId}).`,
              ),
            }
          : {}),
      ...(icon ? { icon } : {}),
      nodes: lint.nodes,
      edges: validated.edges,
    });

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
      action: "created",
      ...(summaryCardPosted
        ? { summaryCardPosted: true, replyHint: WORKFLOW_SUMMARY_CARD_REPLY_HINT }
        : {}),
      ...(convertedProjectId ? { convertedFromCanvasProject: convertedProjectId } : {}),
      ...(mappedCardCount !== undefined ? { mappedCardCount } : {}),
      workflow: {
        id: created.id,
        name: created.name,
        description: created.description,
        nodeCount: created.nodes.length,
        edgeCount: created.edges.length,
        nodes: created.nodes.map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          position: n.position,
        })),
        edges: created.edges,
      },
      ...(createWarnings.length > 0 ? { warnings: createWarnings } : {}),
      ...(lint.autoFixes.length > 0 ? { autoFixes: lint.autoFixes } : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

const WORKFLOW_QUERY_ACTIONS = new Set([
  "list",
  "get",
  "match_intent",
  "list_presets",
  "list_blueprints",
  "get_blueprint",
  "capabilities",
  "validate",
]);
const WORKFLOW_SAVE_ACTIONS = new Set(["save", "patch", "duplicate", "delete"]);
const WORKFLOW_DISTILL_ACTIONS = new Set(["distill_from_chat", "distill_from_canvas"]);
const WORKFLOW_RUN_ACTIONS = new Set([
  "start",
  "get_status",
  "status",
  "approve_step",
  "rerun_step",
  "cancel",
]);

const WORKFLOW_SUMMARY_CARD_REPLY_HINT =
  "An interactive workflow summary card is already displayed in chat. Reply in 1-2 concise plain sentences without repeating the node list or exposing internal IDs/tool names.";
const WORKFLOW_RESULT_CARD_REPLY_HINT =
  "An interactive workflow result card is already displayed in chat. Reply in 1-2 concise plain sentences without repeating the full output or exposing internal IDs.";

async function maybePostInlineTerminalResult(
  ctx: RunContext,
  store: ReturnType<ReturnType<typeof getLoomServices>["getWorkflowStore"]>,
  run: LoomWorkflowRun,
  locale?: string | null,
): Promise<boolean> {
  if (run.status !== "succeeded" && run.status !== "failed") return false;
  const wf = store.get(run.workflowId, locale);
  if (!wf) return false;
  return deliverWorkflowOriginChatEvent(
    {
      spaceId: ctx.run.spaceId,
      store,
      prisma: ctx.deps.prisma,
      events: ctx.deps.events,
      locale,
    },
    run.status === "succeeded"
      ? { type: "completed", run, workflow: wf }
      : { type: "failed", run, workflow: wf, error: run.error ?? "Workflow failed" },
  );
}

function notifyLoomWorkflowsSpaceChanged(ctx: RunContext): void {
  const publish = ctx.deps.events?.publishSpaceChange;
  if (!publish) return;
  void bestEffort(
    "publish loom workflows change from tool",
    publish(ctx.run.spaceId, "loomWorkflows"),
  );
}

async function loomWorkflow(ctx: RunContext, call: ToolCall) {
  const action =
    typeof call.args.action === "string" && call.args.action.trim() ? call.args.action.trim() : "";
  if (WORKFLOW_QUERY_ACTIONS.has(action)) {
    return loomListWorkflows(ctx, call);
  }
  if (WORKFLOW_SAVE_ACTIONS.has(action)) {
    const res = await loomSaveWorkflow(ctx, call);
    notifyLoomWorkflowsSpaceChanged(ctx);
    return res;
  }
  if (WORKFLOW_DISTILL_ACTIONS.has(action)) {
    const res = await loomDistillWorkflow(ctx, call);
    if (call.args.save !== false) {
      notifyLoomWorkflowsSpaceChanged(ctx);
    }
    return res;
  }
  if (WORKFLOW_RUN_ACTIONS.has(action)) {
    const res = await loomRunWorkflow(ctx, call);
    if (action !== "get_status" && action !== "status") {
      notifyLoomWorkflowsSpaceChanged(ctx);
    }
    return res;
  }
  return call.finish({
    error: `Unsupported loom_workflow action: "${action || "(empty)"}". Use list, get, match_intent, list_presets, capabilities, save, patch, duplicate, delete, distill_from_chat, distill_from_canvas, start, get_status, status, approve_step, rerun_step, or cancel.`,
  });
}

export const loomWorkflowToolHandlers: ToolHandlers = {
  loom_workflow: loomWorkflow,
};
