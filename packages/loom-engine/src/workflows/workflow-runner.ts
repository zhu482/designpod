import { randomUUID } from "node:crypto";
import type { LibraryGraphWorkflowLineage } from "@loom/contracts/library";
import type {
  LoomWorkflowApprovalQuestion,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowBranch,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowRun,
  LoomWorkflowRunStartInput,
  LoomWorkflowStepRun,
} from "@loom/contracts/workflow-graph";
import type { LoomWorkflowStore } from "./workflow-store.js";

export interface LoomWorkflowAssetInfo {
  readonly id: string;
  readonly name: string;
  readonly kind?: string | undefined;
  readonly description: string;
  readonly textContent?: string | undefined;
  readonly style?: string | undefined;
  readonly tags: readonly string[];
  readonly imagePath?: string | undefined;
}

export type LoomWorkflowArtifactModality =
  | "image"
  | "video"
  | "document"
  | "whiteboard"
  | "webpage"
  | "slides";

export interface LoomWorkflowRunnerDeps {
  readonly store: LoomWorkflowStore;
  readonly runLlmPrompt: (
    prompt: string,
    imagePaths?: readonly string[],
    options?: {
      model?: string | undefined;
      agentId?: string | undefined;
      executionMode?: "model" | "agent" | undefined;
      reasoning?: "low" | "medium" | "high" | undefined;
    },
  ) => Promise<string>;
  readonly readCanvasContext?: (input: {
    agentId: string;
    projectId?: string;
  }) => Promise<string | null>;
  readonly generateMedia?: (input: {
    agentId: string;
    surface: "image" | "video";
    prompt: string;
    aspect?: string;
    model?: string;
    resolution?: string;
    length?: number;
    background?: string;
    images?: readonly string[];
    projectId?: string;
  }) => Promise<{ id: string; outputPath?: string; previewUrl?: string }>;
  readonly readAsset?: (assetId: string) => LoomWorkflowAssetInfo | null;
  readonly saveArtifactToCanvas?: (input: {
    agentId: string;
    projectId?: string;
    title: string;
    content?: string;
    imagePath?: string;
    kind: LoomWorkflowArtifactModality;
    deliverToCanvas?: boolean;
  }) => Promise<{ path?: string; assetId?: string }>;
  readonly writeWorkspaceFile?: (input: {
    agentId: string;
    path: string;
    content: string;
    title?: string;
  }) => Promise<{ path: string; assetId?: string }>;
  readonly deliverChannelMessage?: (input: {
    targetBotId: string;
    message: string;
    workflowName: string;
  }) => Promise<{ delivered: boolean; summary?: string }>;
  readonly deliverNotificationChannels?: (input: {
    channelIds: readonly string[];
    title: string;
    message: string;
    workflowName: string;
    runId: string;
  }) => Promise<{ deliveredCount: number; summary: string; errors?: readonly string[] }>;
  readonly sendWebhook?: (input: {
    url: string;
    payload: Record<string, unknown>;
  }) => Promise<{ status: number }>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/);
  return match ? match[1]!.trim() : trimmed;
}

function parseJsonObject<T>(raw: string): T | null {
  try {
    const cleaned = stripCodeFences(raw);
    const startObj = cleaned.indexOf("{");
    const startArr = cleaned.indexOf("[");
    const start =
      startObj >= 0 && startArr >= 0 ? Math.min(startObj, startArr) : Math.max(startObj, startArr);
    const endObj = cleaned.lastIndexOf("}");
    const endArr = cleaned.lastIndexOf("]");
    const end = Math.max(endObj, endArr);
    if (start < 0 || end <= start) return null;
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

function collectDownstreamIds(
  startIds: readonly string[],
  edges: readonly LoomWorkflowEdge[],
  ignoredEdgeIds?: ReadonlySet<string>,
): Set<string> {
  const visited = new Set<string>();
  const queue = [...startIds];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const edge of edges) {
      if (ignoredEdgeIds?.has(edge.id)) continue;
      if (edge.source === current && !visited.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }
  return visited;
}

/** Identifies cycle back-edges via DFS so loops never deadlock forward topological scheduling. */
function findBackEdgeIds(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Set<string> {
  const backEdges = new Set<string>();
  const state = new Map<string, 0 | 1 | 2>();
  const incomingCount = new Map<string, number>();
  for (const n of nodes) incomingCount.set(n.id, 0);
  for (const e of edges) {
    incomingCount.set(e.target, (incomingCount.get(e.target) ?? 0) + 1);
  }
  const ordered = [...nodes].sort(
    (a, b) => (incomingCount.get(a.id) ?? 0) - (incomingCount.get(b.id) ?? 0),
  );

  const dfs = (nodeId: string) => {
    state.set(nodeId, 1);
    for (const edge of edges) {
      if (edge.source !== nodeId) continue;
      const targetState = state.get(edge.target) ?? 0;
      if (targetState === 1) {
        backEdges.add(edge.id);
      } else if (targetState === 0) {
        dfs(edge.target);
      }
    }
    state.set(nodeId, 2);
  };

  for (const node of ordered) {
    if ((state.get(node.id) ?? 0) === 0) dfs(node.id);
  }
  return backEdges;
}

function formatUpstreamContext(
  node: LoomWorkflowNode,
  workflow: LoomWorkflowDefinition,
  stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
): { text: string; imagePaths: string[]; assetIds: string[]; lastImageUrl?: string } {
  const incomingEdges = workflow.edges.filter((e) => e.target === node.id);
  const parts: string[] = [];
  const imagePaths: string[] = [];
  const assetIds: string[] = [];
  let lastImageUrl: string | undefined;

  for (const edge of incomingEdges) {
    const srcNode = workflow.nodes.find((n) => n.id === edge.source);
    const srcRun = stepRuns[edge.source];
    if (!srcNode || !srcRun || srcRun.status !== "succeeded") continue;

    if (srcRun.outputText?.trim()) {
      parts.push(`【来自「${srcNode.title}」】\n${srcRun.outputText.trim()}`);
    }
    if (srcRun.outputPath) {
      if (/\.(png|jpe?g|webp|gif)$/i.test(srcRun.outputPath)) {
        imagePaths.push(srcRun.outputPath);
      } else {
        parts.push(`【产出于「${srcNode.title}」文件路径】${srcRun.outputPath}`);
      }
    }
    if (srcRun.outputImageUrl) {
      lastImageUrl = srcRun.outputImageUrl;
    }
    if (srcRun.outputAssetIds?.length) {
      assetIds.push(...srcRun.outputAssetIds);
    }
  }

  return {
    text: parts.join("\n\n"),
    imagePaths,
    assetIds,
    ...(lastImageUrl ? { lastImageUrl } : {}),
  };
}

/**
 * Clean-room Loom DAG workflow runner supporting human-in-the-loop gates,
 * conditional branching, single-step reruns, cancellation, and canvas/library outputs.
 */
export class LoomWorkflowRunner {
  readonly #deps: LoomWorkflowRunnerDeps;
  readonly #aborts = new Map<string, AbortController>();
  readonly #activeExecutions = new Map<string, Promise<void>>();

  constructor(deps: LoomWorkflowRunnerDeps) {
    this.#deps = deps;
  }

  startRun(workflowId: string, input?: LoomWorkflowRunStartInput): LoomWorkflowRun {
    const workflow = this.#deps.store.get(workflowId);
    if (!workflow) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }
    const now = Date.now();
    const stepRuns: Record<string, LoomWorkflowStepRun> = {};
    for (const node of workflow.nodes) {
      if (node.kind === "note") continue;
      stepRuns[node.id] = { nodeId: node.id, status: "pending" };
    }

    const run: LoomWorkflowRun = {
      id: `wfr-${randomUUID().slice(0, 10)}`,
      workflowId: workflow.id,
      status: "running",
      ...(input?.triggerInput !== undefined ? { triggerInput: input.triggerInput } : {}),
      ...(input?.agentId !== undefined ? { agentId: input.agentId } : {}),
      ...(input?.projectId !== undefined ? { projectId: input.projectId } : {}),
      waitingNodeId: null,
      stepRuns,
      startedAt: now,
    };
    this.#deps.store.saveRun(run);
    this.#launchExecution(run.id);
    return run;
  }

  rerunStep(runId: string, nodeId: string, cascade = true): LoomWorkflowRun {
    const run = this.#deps.store.getRun(runId);
    if (!run) throw new Error(`Workflow run not found: ${runId}`);
    const workflow = this.#deps.store.get(run.workflowId);
    if (!workflow) throw new Error(`Workflow not found: ${run.workflowId}`);
    if (!workflow.nodes.some((n) => n.id === nodeId)) {
      throw new Error(`Node not found in workflow: ${nodeId}`);
    }

    const resetIds = cascade
      ? collectDownstreamIds([nodeId], workflow.edges)
      : new Set([nodeId]);
    const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };
    for (const id of resetIds) {
      const node = workflow.nodes.find((n) => n.id === id);
      if (!node || node.kind === "note") continue;
      nextSteps[id] = { nodeId: id, status: "pending" };
    }

    const updated: LoomWorkflowRun = {
      ...run,
      status: "running",
      waitingNodeId: null,
      stepRuns: nextSteps,
      finishedAt: undefined,
      error: undefined,
    };
    this.#deps.store.saveRun(updated);
    this.#launchExecution(runId);
    return updated;
  }

  submitApproval(
    runId: string,
    nodeId: string,
    input: LoomWorkflowApprovalSubmitInput,
  ): LoomWorkflowRun {
    const run = this.#deps.store.getRun(runId);
    if (!run) throw new Error(`Workflow run not found: ${runId}`);
    const workflow = this.#deps.store.get(run.workflowId);
    if (!workflow) throw new Error(`Workflow not found: ${run.workflowId}`);
    const existingStep = run.stepRuns[nodeId];
    if (!existingStep) throw new Error(`Step run not found: ${nodeId}`);

    if (input.regenerate) {
      const incomingSources = workflow.edges
        .filter((e) => e.target === nodeId)
        .map((e) => e.source);
      const resetRoots = incomingSources.length > 0 ? incomingSources : [nodeId];
      const backEdges = findBackEdgeIds(workflow.nodes, workflow.edges);
      const resetIds = collectDownstreamIds(resetRoots, workflow.edges, backEdges);
      const feedbackText =
        input.customNote?.trim() || "请换一种视觉角度或表达方向重新生成方案。";
      const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };

      for (const id of resetIds) {
        const node = workflow.nodes.find((n) => n.id === id);
        if (!node || node.kind === "note") continue;
        nextSteps[id] = {
          nodeId: id,
          status: "pending",
          ...(incomingSources.includes(id)
            ? { outputText: `【用户打回重生成要求】\n${feedbackText}` }
            : {}),
        };
      }

      const updated: LoomWorkflowRun = {
        ...run,
        status: "running",
        waitingNodeId: null,
        stepRuns: nextSteps,
        finishedAt: undefined,
        error: undefined,
      };
      this.#deps.store.saveRun(updated);
      this.#launchExecution(runId);
      return updated;
    }

    const summaryLines: string[] = [];
    if (input.skipped) {
      summaryLines.push("用户已跳过人工确认，按默认方案继续推进。");
    } else {
      const questions = existingStep.approvalQuestions ?? [];
      for (const q of questions) {
        const multi = input.multiAnswers?.[q.id];
        if (multi && multi.length > 0) {
          summaryLines.push(`- ${q.title}：${multi.join("、")}`);
          continue;
        }
        const chosen = input.answers?.[q.id];
        if (chosen) summaryLines.push(`- ${q.title}：${chosen}`);
      }
      if (summaryLines.length === 0) {
        if (input.multiAnswers) {
          for (const [k, vals] of Object.entries(input.multiAnswers)) {
            if (vals.length > 0) summaryLines.push(`- ${k}：${vals.join("、")}`);
          }
        }
        if (input.answers) {
          for (const [k, v] of Object.entries(input.answers)) {
            if (v) summaryLines.push(`- ${k}：${v}`);
          }
        }
      }
      if (input.customNote?.trim()) {
        summaryLines.push(`补充要求：${input.customNote.trim()}`);
      }
    }

    const mergedAnswers: Record<string, string> = { ...(input.answers ?? {}) };
    if (input.multiAnswers) {
      for (const [k, vals] of Object.entries(input.multiAnswers)) {
        if (vals.length > 0) mergedAnswers[k] = vals.join("、");
      }
    }

    const nextSteps: Record<string, LoomWorkflowStepRun> = {
      ...run.stepRuns,
      [nodeId]: {
        ...existingStep,
        status: "succeeded",
        finishedAt: Date.now(),
        ...(Object.keys(mergedAnswers).length > 0 ? { approvalAnswers: mergedAnswers } : {}),
        outputText: summaryLines.join("\n") || "用户已确认继续。",
      },
    };

    const updated: LoomWorkflowRun = {
      ...run,
      status: "running",
      waitingNodeId: null,
      stepRuns: nextSteps,
      finishedAt: undefined,
    };
    this.#deps.store.saveRun(updated);
    this.#launchExecution(runId);
    return updated;
  }

  cancelRun(runId: string): LoomWorkflowRun {
    this.#aborts.get(runId)?.abort();
    const run = this.#deps.store.getRun(runId);
    if (!run) throw new Error(`Workflow run not found: ${runId}`);

    const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };
    const now = Date.now();
    for (const [nodeId, step] of Object.entries(nextSteps)) {
      if (step.status === "pending" || step.status === "running" || step.status === "waiting") {
        nextSteps[nodeId] = {
          ...step,
          status: "cancelled",
          finishedAt: now,
        };
      }
    }

    const cancelled: LoomWorkflowRun = {
      ...run,
      status: "cancelled",
      waitingNodeId: null,
      stepRuns: nextSteps,
      finishedAt: now,
    };
    this.#deps.store.saveRun(cancelled);
    return cancelled;
  }

  async waitForIdle(runId: string): Promise<LoomWorkflowRun | null> {
    const active = this.#activeExecutions.get(runId);
    if (active) await active;
    return this.#deps.store.getRun(runId);
  }

  #launchExecution(runId: string): void {
    const controller = new AbortController();
    this.#aborts.set(runId, controller);
    const exec = this.#executeFrom(runId, controller.signal).finally(() => {
      this.#aborts.delete(runId);
      this.#activeExecutions.delete(runId);
    });
    this.#activeExecutions.set(runId, exec);
  }

  async #executeFrom(runId: string, signal: AbortSignal): Promise<void> {
    const initialRun = this.#deps.store.getRun(runId);
    if (!initialRun) return;
    const workflow = this.#deps.store.get(initialRun.workflowId);
    if (!workflow) return;

    const executableNodes = workflow.nodes.filter((n) => n.kind !== "note");
    const backEdgeIds = findBackEdgeIds(executableNodes, workflow.edges);
    const stepRuns: Record<string, LoomWorkflowStepRun> = { ...initialRun.stepRuns };

    const persistRun = (
      status: LoomWorkflowRun["status"],
      extra?: Partial<Pick<LoomWorkflowRun, "waitingNodeId" | "finishedAt" | "error">>,
    ) => {
      const latest = this.#deps.store.getRun(runId) ?? initialRun;
      this.#deps.store.saveRun({
        ...latest,
        status,
        stepRuns: { ...stepRuns },
        waitingNodeId: extra?.waitingNodeId ?? null,
        finishedAt: extra?.finishedAt,
        error: extra?.error,
      });
    };

    try {
      while (!signal.aborted) {
        // Re-check store in case cancelled externally
        const currentStored = this.#deps.store.getRun(runId);
        if (!currentStored || currentStored.status === "cancelled") return;

        // Propagate branch exclusions & upstream skips/failures (along forward DAG edges)
        let markedSkip = false;
        for (const node of executableNodes) {
          const cur = stepRuns[node.id];
          if (!cur || cur.status !== "pending") continue;

          const incoming = workflow.edges.filter(
            (e) => e.target === node.id && !backEdgeIds.has(e.id),
          );
          if (incoming.length === 0) continue;

          const activeIncoming = incoming.filter((edge) => {
            const srcStep = stepRuns[edge.source];
            if (!srcStep) return false;
            if (srcStep.status === "skipped" || srcStep.status === "cancelled") return false;
            if (srcStep.status === "succeeded" && srcStep.branchTaken && edge.branch) {
              return edge.branch === srcStep.branchTaken || edge.branch === "default";
            }
            return true;
          });

          if (activeIncoming.length === 0 && incoming.every((e) => {
            const s = stepRuns[e.source]?.status;
            return s === "succeeded" || s === "skipped" || s === "failed" || s === "cancelled";
          })) {
            stepRuns[node.id] = {
              nodeId: node.id,
              status: "skipped",
              finishedAt: Date.now(),
            };
            markedSkip = true;
          }
        }
        if (markedSkip) {
          persistRun("running");
          continue;
        }

        // Find ready pending nodes whose non-back-edge upstream dependencies are all completed
        const readyNodes = executableNodes.filter((node) => {
          const cur = stepRuns[node.id];
          if (!cur || cur.status !== "pending") return false;
          const incoming = workflow.edges.filter(
            (e) => e.target === node.id && !backEdgeIds.has(e.id),
          );
          if (incoming.length === 0) return true;

          return incoming.every((edge) => {
            const srcStep = stepRuns[edge.source];
            if (!srcStep) return true;
            if (srcStep.status === "skipped") return true;
            if (srcStep.status !== "succeeded") return false;
            return true;
          });
        });

        if (readyNodes.length === 0) {
          // Check if any step failed
          const failedStep = Object.values(stepRuns).find((s) => s.status === "failed");
          if (failedStep) {
            persistRun("failed", {
              finishedAt: Date.now(),
              error: failedStep.error || "部分工作流节点执行失败",
            });
          } else {
            persistRun("succeeded", { finishedAt: Date.now() });
          }
          return;
        }

        // Prioritize non-approval nodes before waiting at an approval gate in the same wave
        const nextNode =
          readyNodes.find((n) => n.kind !== "approval") ?? readyNodes[0]!;

        const priorFeedback = stepRuns[nextNode.id]?.outputText?.trim();
        const prevLoopCount = stepRuns[nextNode.id]?.loopCount ?? 0;
        const startedAt = Date.now();
        stepRuns[nextNode.id] = {
          ...(stepRuns[nextNode.id] ?? { nodeId: nextNode.id }),
          status: "running",
          startedAt,
          ...(priorFeedback ? { outputText: priorFeedback } : {}),
          ...(prevLoopCount > 0 ? { loopCount: prevLoopCount } : {}),
        };
        persistRun("running");

        const result = await this.#executeSingleNode(
          nextNode,
          workflow,
          currentStored,
          stepRuns,
          signal,
        );

        if (signal.aborted) return;

        stepRuns[nextNode.id] = {
          ...result,
          ...(prevLoopCount > 0 ? { loopCount: prevLoopCount } : {}),
        };
        if (result.status === "waiting") {
          persistRun("waiting", { waitingNodeId: nextNode.id });
          return;
        }
        if (result.status === "failed") {
          persistRun("failed", {
            finishedAt: Date.now(),
            error: result.error || `节点「${nextNode.title}」执行失败`,
          });
          return;
        }

        // Handle loop-back edge triggered by condition node
        if (nextNode.kind === "condition" && result.branchTaken) {
          const matchedLoopEdges = workflow.edges.filter(
            (e) =>
              e.source === nextNode.id &&
              (e.branch === result.branchTaken || e.branch === "default") &&
              (backEdgeIds.has(e.id) || stepRuns[e.target]?.status === "succeeded"),
          );
          if (matchedLoopEdges.length > 0) {
            const rawMax =
              typeof nextNode.config.maxLoops === "number"
                ? nextNode.config.maxLoops
                : 2;
            const maxLoops = rawMax <= 0 ? 5 : Math.min(10, rawMax);
            if (prevLoopCount < maxLoops) {
              const nextLoopCount = prevLoopCount + 1;
              const loopTargets = matchedLoopEdges.map((e) => e.target);
              const resetSet = collectDownstreamIds(loopTargets, workflow.edges, backEdgeIds);
              for (const rid of resetSet) {
                const rnode = executableNodes.find((n) => n.id === rid);
                if (!rnode) continue;
                if (rid === nextNode.id) {
                  stepRuns[rid] = {
                    nodeId: rid,
                    status: "pending",
                    loopCount: nextLoopCount,
                  };
                } else {
                  const isDirectTarget = loopTargets.includes(rid);
                  stepRuns[rid] = {
                    nodeId: rid,
                    status: "pending",
                    ...(isDirectTarget && result.outputText
                      ? { outputText: `【条件退回第 ${nextLoopCount} 次修改意见】\n${result.outputText}` }
                      : {}),
                  };
                }
              }
            } else {
              stepRuns[nextNode.id] = {
                ...stepRuns[nextNode.id]!,
                loopCount: prevLoopCount,
                outputText: `${result.outputText || "命中退回分支"}（已达循环上限 ${maxLoops} 次）`,
              };
            }
          }
        }

        persistRun("running");
      }
    } catch (err) {
      if (signal.aborted) return;
      persistRun("failed", {
        finishedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async #executeSingleNode(
    node: LoomWorkflowNode,
    workflow: LoomWorkflowDefinition,
    run: LoomWorkflowRun,
    stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
    signal: AbortSignal,
  ): Promise<LoomWorkflowStepRun> {
    const startedAt = stepRuns[node.id]?.startedAt ?? Date.now();
    const upstream = formatUpstreamContext(node, workflow, stepRuns);

    try {
      switch (node.kind) {
        case "trigger": {
          const baseText =
            run.triggerInput?.trim() || asString(node.config.defaultInput).trim() || "手动触发工作流";
          let fullText = baseText;
          if (node.config.includeCanvasContext === true && this.#deps.readCanvasContext) {
            const ctx = await this.#deps
              .readCanvasContext({
                agentId: run.agentId || "default",
                ...(run.projectId ? { projectId: run.projectId } : {}),
              })
              .catch(() => null);
            if (ctx && ctx.trim()) {
              fullText = `${baseText}\n\n【当前项目画布上下文】\n${ctx.trim()}`;
            }
          }
          return {
            nodeId: node.id,
            status: "succeeded",
            startedAt,
            finishedAt: Date.now(),
            outputText: fullText,
          };
        }

        case "asset": {
          const assetIds = Array.isArray(node.config.assetIds)
            ? node.config.assetIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
            : [];
          const textParts: string[] = [];
          const imagePaths: string[] = [];
          const resolvedIds: string[] = [];
          const aliasToName = new Map<string, string>();
          let imageIdx = 0;
          let fileIdx = 0;

          for (const assetId of assetIds) {
            const info = this.#deps.readAsset?.(assetId);
            if (!info) continue;
            resolvedIds.push(info.id);
            const isImg = info.kind === "image" || Boolean(info.imagePath);
            const alias = isImg ? `图${++imageIdx}` : `文件${++fileIdx}`;
            aliasToName.set(alias, info.name);

            const meta = [
              `[${alias}] ${info.name}`,
              info.style ? `风格：${info.style}` : "",
              info.tags.length > 0 ? `标签：${info.tags.join(", ")}` : "",
              info.description ? `摘要：${info.description}` : "",
            ]
              .filter(Boolean)
              .join(" · ");
            textParts.push(meta);
            if (info.textContent?.trim()) {
              textParts.push(`【${alias}（${info.name}）正文内容】\n${info.textContent.trim()}`);
            }
            if (info.imagePath) imagePaths.push(info.imagePath);
          }

          let inlineText = asString(node.config.text).trim();
          if (inlineText) {
            for (const [alias, name] of aliasToName.entries()) {
              inlineText = inlineText.replaceAll(`@${alias}`, `@${alias}（${name}）`);
            }
            textParts.push(inlineText);
          }

          return {
            nodeId: node.id,
            status: "succeeded",
            startedAt,
            finishedAt: Date.now(),
            outputText: textParts.join("\n") || "参考素材节点已就绪",
            ...(resolvedIds.length > 0 ? { outputAssetIds: resolvedIds } : {}),
            ...(imagePaths[0] ? { outputPath: imagePaths[0] } : {}),
          };
        }

        case "llm": {
          const sys = asString(node.config.system).trim();
          const executionMode =
            node.config.executionMode === "agent" ? "agent" : "model";
          const targetAgentId = asString(node.config.agentId).trim() || run.agentId;
          const targetModel = asString(node.config.model).trim() || undefined;
          const mountedSkills = Array.isArray(node.config.skills)
            ? node.config.skills.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            : [];
          const mountedAssetIds = Array.isArray(node.config.assetIds)
            ? node.config.assetIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
            : [];

          const mountedNotes: string[] = [];
          const mountedImagePaths: string[] = [];
          const mountedResolvedIds: string[] = [];
          for (const assetId of mountedAssetIds) {
            const info = this.#deps.readAsset?.(assetId);
            if (!info) continue;
            mountedResolvedIds.push(info.id);
            const meta = [info.name, info.style ? `风格：${info.style}` : "", info.description]
              .filter(Boolean)
              .join(" · ");
            mountedNotes.push(`- ${meta}`);
            if (info.textContent?.trim()) {
              mountedNotes.push(info.textContent.trim());
            }
            if (info.imagePath) mountedImagePaths.push(info.imagePath);
          }

          let tpl = asString(node.config.prompt).trim() || "请基于上游内容继续创作：\n{{input}}";
          // Resolve cross-card @标题 and {{nodeId.output}} mentions from any succeeded step
          for (const otherNode of workflow.nodes) {
            const otherStep = stepRuns[otherNode.id];
            if (!otherStep || otherStep.status !== "succeeded") continue;
            const otherOut = otherStep.outputText?.trim() || "";
            if (tpl.includes(`{{${otherNode.id}.output}}`)) {
              tpl = tpl.replaceAll(`{{${otherNode.id}.output}}`, otherOut);
            }
            if (otherNode.title && tpl.includes(`@${otherNode.title}`)) {
              tpl = tpl.replaceAll(
                `@${otherNode.title}`,
                otherOut ? `「${otherNode.title}」产出（${otherOut.slice(0, 600)}）` : `「${otherNode.title}」`,
              );
            }
          }

          const promptBody = tpl.includes("{{input}}")
            ? tpl.replaceAll("{{input}}", upstream.text || run.triggerInput || "")
            : [tpl, upstream.text].filter(Boolean).join("\n\n");

          const rerunFeedback =
            stepRuns[node.id]?.status === "running" && stepRuns[node.id]?.outputText?.trim()
              ? stepRuns[node.id]!.outputText!.trim()
              : "";

          const sections: string[] = [];
          if (sys) sections.push(sys);
          if (mountedSkills.length > 0) {
            sections.push(`【已挂载技能与方法论】\n${mountedSkills.map((s) => `- ${s}`).join("\n")}`);
          }
          if (mountedNotes.length > 0) {
            sections.push(`【已指定参考资料】\n${mountedNotes.join("\n")}`);
          }
          if (rerunFeedback) {
            sections.push(rerunFeedback);
          }
          sections.push(promptBody);
          const fullPrompt = sections.join("\n\n");

          const allImages = Array.from(new Set([...upstream.imagePaths, ...mountedImagePaths]));
          const allAssetIds = Array.from(new Set([...upstream.assetIds, ...mountedResolvedIds]));
          const outputText = await this.#deps.runLlmPrompt(
            fullPrompt,
            allImages.length > 0 ? allImages : undefined,
            {
              executionMode,
              ...(targetAgentId ? { agentId: targetAgentId } : {}),
              ...(targetModel ? { model: targetModel } : {}),
            },
          );
          if (signal.aborted) {
            return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
          }
          return {
            nodeId: node.id,
            status: "succeeded",
            startedAt,
            finishedAt: Date.now(),
            outputText,
            ...(allAssetIds.length > 0 ? { outputAssetIds: allAssetIds } : {}),
          };
        }

        case "condition": {
          const targetModel = asString(node.config.model).trim() || undefined;
          const reasoning: "low" | "medium" | "high" | undefined =
            node.config.reasoning === "low" ||
            node.config.reasoning === "medium" ||
            node.config.reasoning === "high"
              ? node.config.reasoning
              : undefined;
          const llmOpts =
            targetModel || reasoning
              ? {
                  ...(targetModel ? { model: targetModel } : {}),
                  ...(reasoning ? { reasoning } : {}),
                }
              : undefined;
          const customRoutes = Array.isArray(node.config.routes)
            ? (node.config.routes as Array<{ id?: unknown; label?: unknown; condition?: unknown }>)
                .filter((r) => r && typeof r.id === "string" && r.id.trim().length > 0)
                .map((r) => ({
                  id: (r.id as string).trim(),
                  label: typeof r.label === "string" && r.label.trim() ? r.label.trim() : (r.id as string).trim(),
                  condition: typeof r.condition === "string" ? r.condition.trim() : "",
                }))
            : [];

          if (customRoutes.length >= 2) {
            const routeDesc = customRoutes
              .map((r) => `- "${r.id}"（${r.label}）：${r.condition || "按标签条件判断"}`)
              .join("\n");
            const rule = asString(node.config.rule).trim();
            const evalPrompt = [
              `请根据输入内容从以下候选路线中严格选择最匹配的一条，仅输出一行 JSON，格式为 {"branch":"${customRoutes[0]!.id}","reason":"一句话原因"}。`,
              rule ? `总体判断标准：${rule}` : "",
              `候选路线：\n${routeDesc}`,
              `输入内容：\n${upstream.text || "(空)"}`,
            ]
              .filter(Boolean)
              .join("\n\n");
            const raw = await this.#deps.runLlmPrompt(evalPrompt, undefined, llmOpts);
            const parsed = parseJsonObject<{ branch?: string; reason?: string }>(raw);
            const matched = customRoutes.find((r) => r.id === parsed?.branch) ?? customRoutes[0]!;
            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              branchTaken: matched.id,
              outputText: parsed?.reason?.trim() || `命中路线：${matched.label}`,
            };
          }

          const rule = asString(node.config.rule).trim() || "内容是否满足继续执行的条件？";
          const evalPrompt = [
            "请根据给定输入内容严格判断条件是否成立，仅输出一行 JSON，格式为 {\"branch\":\"yes\",\"reason\":\"一句话原因\"} 或 {\"branch\":\"no\",\"reason\":\"一句话原因\"}。",
            `判断规则：${rule}`,
            `输入内容：\n${upstream.text || "(空)"}`,
          ].join("\n\n");
          const raw = await this.#deps.runLlmPrompt(evalPrompt, undefined, llmOpts);
          const parsed = parseJsonObject<{ branch?: string; reason?: string }>(raw);
          const branchTaken: LoomWorkflowBranch =
            parsed?.branch === "no" ? "no" : "yes";
          return {
            nodeId: node.id,
            status: "succeeded",
            startedAt,
            finishedAt: Date.now(),
            branchTaken,
            outputText: parsed?.reason?.trim() || `分支结果：${branchTaken}`,
          };
        }

        case "approval": {
          const mode = node.config.mode === "custom" ? "custom" : "ai";
          const maxQuestions =
            typeof node.config.maxQuestions === "number"
              ? Math.max(1, Math.min(5, Math.round(node.config.maxQuestions)))
              : 2;
          const allowOther = node.config.allowOther === true;
          const allowedTypes = Array.isArray(node.config.allowedTypes)
            ? (node.config.allowedTypes as unknown[]).filter(
                (x): x is "single" | "multiple" | "text" =>
                  x === "single" || x === "multiple" || x === "text",
              )
            : ["single" as const];
          const typeList = allowedTypes.length > 0 ? allowedTypes : ["single" as const];

          let questions: LoomWorkflowApprovalQuestion[] = Array.isArray(node.config.questions)
            ? (node.config.questions as LoomWorkflowApprovalQuestion[])
                .filter((q) => q && typeof q.title === "string" && Array.isArray(q.options))
                .map((q) => ({
                  ...q,
                  ...(allowOther ? { allowOther: true } : {}),
                }))
            : [];

          if (mode === "ai" && upstream.text) {
            const genPrompt = [
              `你是一个工作流人工拍板助手。请根据上游产出的内容，生成最多 ${maxQuestions} 个精炼的问题让用户拍板决策。`,
              `允许题型：${typeList.join(" / ")}。严格只输出 JSON 数组，例如：[{"id":"q1","title":"1. 主方向选哪套？","type":"single","options":["方向 A","方向 B","方向 C"]}]`,
              `参考要求：${asString(node.config.questionPrompt).trim() || "提炼关键视觉/内容拍板点"}`,
              `上游内容：\n${upstream.text}`,
            ].join("\n\n");
            try {
              const rawQ = await this.#deps.runLlmPrompt(genPrompt);
              const parsed = parseJsonObject<
                Array<{ id?: string; title?: string; type?: string; options?: unknown[] }>
              >(rawQ);
              if (Array.isArray(parsed) && parsed.length > 0) {
                const valid = parsed
                  .filter((q) => typeof q?.title === "string")
                  .slice(0, maxQuestions)
                  .map((q, idx) => {
                    const rawType =
                      q.type === "multiple" || q.type === "text" || q.type === "single"
                        ? q.type
                        : typeList[0]!;
                    const opts = Array.isArray(q.options)
                      ? q.options
                          .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
                          .slice(0, 6)
                      : [];
                    return {
                      id: q.id?.trim() || `q-${idx + 1}`,
                      title: q.title!.trim(),
                      type: rawType,
                      options: opts,
                      ...(allowOther ? { allowOther: true } : {}),
                    };
                  })
                  .filter((q) => q.type === "text" || q.options.length > 0);
                if (valid.length > 0) questions = valid;
              }
            } catch {
              // Keep preset/fallback questions if LLM generation fails.
            }
          }

          if (questions.length === 0) {
            questions = [
              {
                id: "q-confirm",
                title: "是否确认按当前上游方案继续下游产出？",
                type: typeList[0],
                options: typeList[0] === "text" ? [] : ["确认继续", "微调风格后继续"],
                ...(allowOther ? { allowOther: true } : {}),
              },
            ];
          }

          return {
            nodeId: node.id,
            status: "waiting",
            startedAt,
            approvalQuestions: questions,
            ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
          };
        }

        case "media":
        case "artifact": {
          const explicitKind = asString(node.config.kind);
          const rawKind =
            explicitKind ||
            (node.kind === "media"
              ? node.config.surface === "video"
                ? "video"
                : "image"
              : "document");
          const modality: LoomWorkflowArtifactModality =
            rawKind === "image" ||
            rawKind === "video" ||
            rawKind === "whiteboard" ||
            rawKind === "webpage" ||
            rawKind === "slides"
              ? rawKind
              : "document";
          const title = asString(node.config.title).trim() || node.title || "工作流产物";
          const deliverToCanvas = node.config.deliverToCanvas !== false;
          const tpl = asString(node.config.prompt).trim() || asString(node.config.requirements).trim();
          const composedInput = tpl
            ? tpl.includes("{{input}}")
              ? tpl.replaceAll("{{input}}", upstream.text || run.triggerInput || "")
              : [tpl, upstream.text].filter(Boolean).join("\n\n")
            : upstream.text || run.triggerInput || `产出：${title}`;

          if (modality === "image" || modality === "video") {
            let mediaOutputPath: string | undefined;
            let mediaPreviewUrl: string | undefined;
            let mediaText = `媒体提示词已就绪：\n${composedInput}`;

            if (this.#deps.generateMedia && run.agentId) {
              const durationNum =
                typeof node.config.length === "number"
                  ? node.config.length
                  : typeof node.config.duration === "number"
                    ? node.config.duration
                    : undefined;
              const mediaRes = await this.#deps.generateMedia({
                agentId: run.agentId,
                surface: modality,
                prompt: composedInput,
                ...(asString(node.config.aspect) ? { aspect: asString(node.config.aspect) } : {}),
                ...(asString(node.config.model) ? { model: asString(node.config.model) } : {}),
                ...(asString(node.config.resolution)
                  ? { resolution: asString(node.config.resolution) }
                  : {}),
                ...(durationNum ? { length: durationNum } : {}),
                ...(asString(node.config.background)
                  ? { background: asString(node.config.background) }
                  : {}),
                ...(upstream.imagePaths.length > 0 ? { images: upstream.imagePaths } : {}),
                ...(run.projectId ? { projectId: run.projectId } : {}),
              });
              mediaOutputPath = mediaRes.outputPath;
              mediaPreviewUrl = mediaRes.previewUrl;
              mediaText = mediaOutputPath ? `已生成产物：${mediaOutputPath}` : "媒体生成任务已完成";
            }

            if (deliverToCanvas && this.#deps.saveArtifactToCanvas && mediaOutputPath) {
              const saved = await this.#deps.saveArtifactToCanvas({
                agentId: run.agentId || "default",
                ...(run.projectId ? { projectId: run.projectId } : {}),
                title,
                content: mediaText,
                imagePath: mediaOutputPath,
                kind: modality,
                deliverToCanvas: true,
              });
              const outAssetIds = saved.assetId
                ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
                : upstream.assetIds;
              return {
                nodeId: node.id,
                status: "succeeded",
                startedAt,
                finishedAt: Date.now(),
                outputText: mediaText,
                outputPath: saved.path || mediaOutputPath,
                ...(mediaPreviewUrl ? { outputImageUrl: mediaPreviewUrl } : {}),
                ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
              };
            }

            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              outputText: mediaText,
              ...(mediaOutputPath ? { outputPath: mediaOutputPath } : {}),
              ...(mediaPreviewUrl ? { outputImageUrl: mediaPreviewUrl } : {}),
              ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
            };
          }

          // Textual / structured canvas modalities: document, whiteboard, webpage, slides
          let finalContent = composedInput;
          if (tpl || modality !== "document") {
            const detailLevel = asString(node.config.detailLevel, "standard");
            const detailHint =
              detailLevel === "compact"
                ? "篇幅精简：提炼重点清单，结构紧凑。"
                : detailLevel === "detailed"
                  ? "篇幅详细：充分展开细节、案例与结构化段落。"
                  : "篇幅标准：结构完整、层次清晰。";
            const modalityPrompt =
              modality === "webpage"
                ? `请生成完整的单文件 HTML 互动网页（含现代排版 CSS），直接输出 HTML 代码：\n${detailHint}\n\n标题：${title}\n需求与上游内容：\n${composedInput}`
                : modality === "whiteboard"
                  ? `请生成清晰的白板思维导图 / 推演结构（使用 Markdown 层级大纲与分组）：\n${detailHint}\n\n主题：${title}\n输入：\n${composedInput}`
                  : modality === "slides"
                    ? `请生成结构化的演示文稿（按「第 X 页：标题 / 核心观点 / 视觉建议」分段输出）：\n${detailHint}\n\n汇报主题：${title}\n输入：\n${composedInput}`
                    : `请整理并撰写一份完整清晰的 Markdown 文档：\n${detailHint}\n\n文档标题：${title}\n输入：\n${composedInput}`;
            finalContent = await this.#deps.runLlmPrompt(
              modalityPrompt,
              upstream.imagePaths.length > 0 ? upstream.imagePaths : undefined,
            );
            if (modality === "webpage") {
              finalContent = stripCodeFences(finalContent);
            }
          }

          if (!deliverToCanvas || !this.#deps.saveArtifactToCanvas) {
            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              outputText: finalContent,
              ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
            };
          }

          const saved = await this.#deps.saveArtifactToCanvas({
            agentId: run.agentId || "default",
            ...(run.projectId ? { projectId: run.projectId } : {}),
            title,
            content: finalContent,
            ...(upstream.imagePaths[0] ? { imagePath: upstream.imagePaths[0] } : {}),
            kind: modality,
            deliverToCanvas: true,
          });
          const outAssetIds = saved.assetId
            ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
            : upstream.assetIds;
          return {
            nodeId: node.id,
            status: "succeeded",
            startedAt,
            finishedAt: Date.now(),
            outputText: saved.path ? `已写入画布并同步：${saved.path}` : finalContent,
            ...(saved.path ? { outputPath: saved.path } : {}),
            ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
          };
        }

        case "notify": {
          const target = asString(node.config.target, "notify");
          const msg =
            asString(node.config.message).trim() ||
            `工作流「${workflow.name}」执行完成`;
          const fullText = upstream.text ? `${msg}\n\n${upstream.text}` : msg;

          if (target === "file" && this.#deps.writeWorkspaceFile) {
            const relPath =
              asString(node.config.filePath).trim() ||
              `outputs/notify-${Date.now().toString(36)}.md`;
            const saved = await this.#deps.writeWorkspaceFile({
              agentId: run.agentId || "default",
              path: relPath,
              content: fullText,
              title: node.title || workflow.name,
            });
            const outAssetIds = saved.assetId
              ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
              : upstream.assetIds;
            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              outputPath: saved.path,
              outputText: `已保存为文件并同步资料库：${saved.path}`,
              ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
            };
          }

          if (target === "channel" && this.#deps.deliverChannelMessage) {
            const targetBotId = asString(node.config.targetBotId).trim() || run.agentId || "default";
            const delivered = await this.#deps.deliverChannelMessage({
              targetBotId,
              message: fullText,
              workflowName: workflow.name,
            });
            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              outputText:
                delivered.summary || `已投递到对话频道（助手 ${targetBotId}）：\n${fullText.slice(0, 240)}`,
            };
          }

          if (target === "messaging") {
            const rawIds = Array.isArray(node.config.channelIds)
              ? node.config.channelIds.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
              : [];
            const singleId = asString(node.config.channelId).trim();
            const channelIds = rawIds.length > 0 ? rawIds : singleId ? [singleId] : [];
            if (channelIds.length === 0) {
              return {
                nodeId: node.id,
                status: "failed",
                startedAt,
                finishedAt: Date.now(),
                error: "请先在「设置 → 消息渠道」连接并选择推送渠道",
              };
            }
            if (!this.#deps.deliverNotificationChannels) {
              return {
                nodeId: node.id,
                status: "failed",
                startedAt,
                finishedAt: Date.now(),
                error: "当前运行环境尚未挂载消息渠道投递能力",
              };
            }
            const delivered = await this.#deps.deliverNotificationChannels({
              channelIds,
              title: node.title || workflow.name,
              message: fullText,
              workflowName: workflow.name,
              runId: run.id,
            });
            if (delivered.deliveredCount === 0) {
              return {
                nodeId: node.id,
                status: "failed",
                startedAt,
                finishedAt: Date.now(),
                error: delivered.errors?.join("；") || delivered.summary || "消息推送失败",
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
                error: "请填写 Webhook 接收地址",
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
            const hookRes = this.#deps.sendWebhook
              ? await this.#deps.sendWebhook({ url, payload })
              : await fetch(url, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(payload),
                }).then((r) => ({ status: r.status }));
            return {
              nodeId: node.id,
              status: "succeeded",
              startedAt,
              finishedAt: Date.now(),
              outputText: `已推送至 Webhook（HTTP ${hookRes.status}）`,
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

        default:
          return { nodeId: node.id, status: "succeeded", startedAt, finishedAt: Date.now() };
      }
    } catch (error) {
      return {
        nodeId: node.id,
        status: "failed",
        startedAt,
        finishedAt: Date.now(),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/** Collects verified asset-to-asset derivations produced by workflow runs for the Library Knowledge Graph. */
export function collectWorkflowLineageFromStore(
  store: LoomWorkflowStore,
): LibraryGraphWorkflowLineage[] {
  const out: LibraryGraphWorkflowLineage[] = [];
  for (const wf of store.list()) {
    const runs = store.listRuns(wf.id, 10);
    const fileIds = new Set<string>();
    const derivations: Array<{ fromFileId: string; toFileId: string; label: string }> = [];

    for (const run of runs) {
      for (const edge of wf.edges) {
        const srcAssets = run.stepRuns[edge.source]?.outputAssetIds ?? [];
        const dstAssets = run.stepRuns[edge.target]?.outputAssetIds ?? [];
        for (const a of srcAssets) fileIds.add(a);
        for (const b of dstAssets) fileIds.add(b);
        for (const srcId of srcAssets) {
          for (const dstId of dstAssets) {
            if (srcId !== dstId) {
              derivations.push({
                fromFileId: srcId,
                toFileId: dstId,
                label: edge.label || wf.name,
              });
            }
          }
        }
      }
      for (const step of Object.values(run.stepRuns)) {
        for (const a of step.outputAssetIds ?? []) {
          fileIds.add(a);
        }
      }
    }

    if (fileIds.size > 0) {
      out.push({
        workflowId: wf.id,
        workflowTitle: wf.name,
        fileIds: [...fileIds],
        derivations,
      });
    }
  }
  return out;
}
