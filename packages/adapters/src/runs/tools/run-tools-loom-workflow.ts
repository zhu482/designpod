import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { LoomWorkflowRun, LoomWorkflowStepRun } from "@loom/contracts/workflow-graph";
import { buildLoomCanvasMapForPrompt } from "@loom/engine/canvas-context";
import { LoomWorkflowRunner } from "@loom/engine/workflows/workflow-runner";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  getLoomServices,
  resolveLoomWorkspacePathForRun,
  resolveTargetProjectId,
  scopedKeyForRun,
} from "./run-tools-loom-shared.js";

const DEFAULT_WAIT_MS = 12_000;
const MAX_WAIT_MS = 25_000;

function formatRunSummary(run: LoomWorkflowRun) {
  const steps = Object.values(run.stepRuns).map((step: LoomWorkflowStepRun) => ({
    nodeId: step.nodeId,
    status: step.status,
    ...(typeof step.outputText === "string" && step.outputText
      ? { outputText: step.outputText.slice(0, 600) }
      : {}),
    ...(step.outputPath ? { outputPath: step.outputPath } : {}),
    ...(step.outputImageUrl ? { outputImageUrl: step.outputImageUrl } : {}),
    ...(step.outputAssetIds?.length ? { outputAssetIds: step.outputAssetIds } : {}),
    ...(step.error ? { error: step.error } : {}),
  }));

  return {
    id: run.id,
    workflowId: run.workflowId,
    status: run.status,
    ...(run.projectId ? { projectId: run.projectId } : {}),
    waitingNodeId: run.waitingNodeId ?? null,
    startedAt: run.startedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    steps,
  };
}

function buildWorkflowRunner(ctx: RunContext, spaceKey: string): LoomWorkflowRunner {
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const imageCacheDir = join(resolve(dataDir), "loom-engine", "workflow-asset-cache", spaceKey);

  return new LoomWorkflowRunner({
    store,
    runLlmPrompt: async (prompt, imagePaths) => {
      if (!ctx.runModel) {
        throw new Error("当前运行未配置可用文本模型，无法执行工作流 AI 节点。");
      }
      return runOneShotModelPrompt(ctx.runModel, { prompt, imagePaths });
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
    readAsset: (assetId) => {
      try {
        const asset = assetStore.read(assetId);
        if (asset.deletedAt) return null;
        const latestVer = asset.versions.at(-1);
        let textContent: string | undefined;
        let imagePath: string | undefined;
        const mime = (latestVer?.mime || "").toLowerCase();
        if (
          asset.kind === "text" ||
          asset.kind === "webpage" ||
          mime.startsWith("text/") ||
          mime === "application/json"
        ) {
          try {
            textContent = assetStore
              .content(asset.id, latestVer?.id)
              .bytes.toString("utf8")
              .slice(0, 4000);
          } catch {
            // Non-fatal if blob is missing
          }
        } else if (asset.kind === "image" && latestVer) {
          try {
            mkdirSync(imageCacheDir, { recursive: true });
            const ext = extname(latestVer.filename || "") || ".png";
            const cachedPath = join(imageCacheDir, `${asset.id}-${latestVer.hash}${ext}`);
            if (!existsSync(cachedPath)) {
              writeFileSync(cachedPath, assetStore.content(asset.id, latestVer.id).bytes);
            }
            imagePath = cachedPath;
          } catch {
            // Non-fatal if image blob is missing
          }
        }
        return {
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          description: asset.description,
          ...(textContent ? { textContent } : {}),
          style: asset.style,
          tags: [...asset.tags, ...(asset.aiTags ?? [])],
          ...(imagePath ? { imagePath } : {}),
        };
      } catch {
        return null;
      }
    },
    generateMedia: async (input) => {
      await services.mediaReady;
      const compositeKey = `${spaceKey}::${input.agentId || "default"}`;
      const task = await services.mediaService.generate({
        agentId: compositeKey,
        surface: input.surface,
        prompt: input.prompt,
        ...(input.aspect ? { aspect: input.aspect } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
        ...(input.length ? { length: input.length } : {}),
        ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
        ...(input.projectId ? { projectId: input.projectId } : {}),
      });
      const done = await services.mediaService.waitForTask(task.taskId, 90_000);
      if (done.status === "failed" || done.status === "interrupted") {
        throw new Error(done.error || "Workflow media generation failed.");
      }
      return {
        id: done.taskId,
        ...(done.file?.name ? { outputPath: done.file.name } : {}),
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

  try {
    if (workflowId) {
      const wf = store.get(workflowId);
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
          })),
          edges: wf.edges,
        },
        recentRuns: runs,
      });
    }

    const workflows = store.list().map((wf) => {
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
  const action = call.args.action === "status" ? "status" : "start";
  const services = getLoomServices(ctx.deps.dataDir);
  const store = services.getWorkflowStore(scoped.spaceKey);

  try {
    if (action === "status") {
      const runId = typeof call.args.run_id === "string" ? call.args.run_id.trim() : "";
      if (!runId) return call.finish({ error: "run_id is required when action='status'." });
      const run = store.getRun(runId);
      if (!run) return call.finish({ error: `Workflow run not found: ${runId}` });
      return call.finish({ ok: true, run: formatRunSummary(run) });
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
    const rawWait =
      typeof call.args.wait_ms === "number" && Number.isFinite(call.args.wait_ms)
        ? Math.trunc(call.args.wait_ms)
        : DEFAULT_WAIT_MS;
    const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, rawWait));

    const runner = buildWorkflowRunner(ctx, scoped.spaceKey);
    const started = runner.startRun(workflowId, {
      ...(triggerInput !== undefined ? { triggerInput } : {}),
      agentId: scoped.agentId,
      ...(projectId ? { projectId } : {}),
    });

    if (waitMs > 0) {
      await Promise.race([
        runner.waitForIdle(started.id),
        new Promise<void>((resolveTimer) => setTimeout(resolveTimer, waitMs)),
      ]);
    }

    const latest = store.getRun(started.id) ?? started;
    return call.finish({
      ok: true,
      completed:
        latest.status === "succeeded" ||
        latest.status === "failed" ||
        latest.status === "cancelled",
      run: formatRunSummary(latest),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomWorkflowToolHandlers: ToolHandlers = {
  loom_list_workflows: loomListWorkflows,
  loom_run_workflow: loomRunWorkflow,
};
