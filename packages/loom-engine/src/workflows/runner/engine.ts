import { randomUUID } from "node:crypto";
import type {
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowDefinition,
  LoomWorkflowNode,
  LoomWorkflowRun,
  LoomWorkflowRunStartInput,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../../locale-utils.js";
import { LoomWorkflowError } from "../workflow-store.js";
import { executeWorkflowNode } from "./executors/action-nodes.js";
import {
  collectDownstreamIds,
  findBackEdgeIds,
  formatUpstreamContext,
  isConditionEdgeMatched,
} from "./graph-utils.js";
import type { LoomWorkflowRunnerDeps, WorkflowSubworkflowTrail } from "./types.js";

const DEFAULT_MAX_PARALLEL_NODES = 4;

/**
 * Clean-room Loom DAG workflow runner supporting human-in-the-loop gates,
 * conditional branching, single-step reruns, cancellation, and canvas/library outputs.
 */
export class LoomWorkflowRunner {
  readonly #deps: LoomWorkflowRunnerDeps;
  readonly #aborts = new Map<string, AbortController>();
  readonly #executionTokens = new Map<string, string>();
  readonly #activeExecutions = new Map<string, Promise<void>>();
  readonly #childRunsByParent = new Map<string, Set<string>>();
  readonly #skipCanvasDeliveryRuns = new Set<string>();
  readonly #runLocales = new Map<string, string | null | undefined>();
  readonly #subworkflowTrails = new Map<string, WorkflowSubworkflowTrail>();

  constructor(deps: LoomWorkflowRunnerDeps) {
    this.#deps = deps;
  }

  #localeFor(runId?: string, override?: string | null): string | null | undefined {
    if (override !== undefined) return override;
    if (runId && this.#runLocales.has(runId)) return this.#runLocales.get(runId);
    if (runId) {
      const persistedLocale = this.#deps.store.getRun(runId)?.locale;
      if (persistedLocale) return persistedLocale;
    }
    return this.#deps.getLocale?.() ?? this.#deps.locale;
  }

  /** Returns true when `runId` currently has an active in-flight execution in this runner. */
  hasActiveExecution(runId: string): boolean {
    return this.#activeExecutions.has(runId);
  }

  /** Called by host realtime listeners when another process cancels `runId`. */
  handleExternalCancel(runId: string): void {
    this.#abortLocalExecution(runId);
  }

  /** Aborts all in-flight local executions on host shutdown without touching SQLite. */
  dispose(): void {
    for (const controller of this.#aborts.values()) {
      controller.abort();
    }
    this.#aborts.clear();
    this.#executionTokens.clear();
    this.#childRunsByParent.clear();
  }

  #abortLocalExecution(runId: string): void {
    this.#aborts.get(runId)?.abort();
    const children = this.#childRunsByParent.get(runId);
    if (children) {
      for (const childId of children) {
        try {
          this.cancelRun(childId);
        } catch {
          this.#abortLocalExecution(childId);
        }
      }
    }
  }

  startRun(
    workflowId: string,
    input?: LoomWorkflowRunStartInput,
    locale?: string | null,
  ): LoomWorkflowRun {
    return this.#startRunInternal(workflowId, input, undefined, locale);
  }

  #startRunInternal(
    workflowId: string,
    input?: LoomWorkflowRunStartInput,
    trail?: WorkflowSubworkflowTrail,
    locale?: string | null,
  ): LoomWorkflowRun {
    const effectiveLocale = this.#localeFor(undefined, locale);
    const workflow = this.#deps.store.get(workflowId);
    if (!workflow) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `未找到工作流：${workflowId}`,
          `Workflow not found: ${workflowId}`,
        ),
      );
    }
    const now = Date.now();
    const stepRuns: Record<string, LoomWorkflowStepRun> = {};
    const fromNodeId =
      input?.fromNodeId &&
      workflow.nodes.some((n) => n.id === input.fromNodeId && n.kind !== "note")
        ? input.fromNodeId
        : undefined;
    const targetDownstream = fromNodeId
      ? collectDownstreamIds(
          [fromNodeId],
          workflow.edges,
          findBackEdgeIds(workflow.nodes, workflow.edges),
        )
      : null;
    const priorRun = fromNodeId ? this.#deps.store.listRuns(workflow.id, 1)[0] : undefined;

    for (const node of workflow.nodes) {
      if (node.kind === "note") continue;
      if (targetDownstream && !targetDownstream.has(node.id)) {
        const prevStep = priorRun?.stepRuns[node.id];
        if (prevStep && prevStep.status === "succeeded") {
          stepRuns[node.id] = { ...prevStep };
        } else {
          stepRuns[node.id] = { nodeId: node.id, status: "skipped", finishedAt: now };
        }
        continue;
      }
      stepRuns[node.id] = { nodeId: node.id, status: "pending" };
    }

    const run: LoomWorkflowRun = {
      id: `wfr-${randomUUID().slice(0, 10)}`,
      workflowId: workflow.id,
      status: "running",
      ...(input?.triggerInput !== undefined ? { triggerInput: input.triggerInput } : {}),
      ...(input?.triggerAssetIds?.length ? { triggerAssetIds: [...input.triggerAssetIds] } : {}),
      ...(input?.triggerImagePaths?.length
        ? { triggerImagePaths: [...input.triggerImagePaths] }
        : {}),
      ...(input?.triggerCanvasCardIds?.length
        ? { triggerCanvasCardIds: [...input.triggerCanvasCardIds] }
        : {}),
      ...(input?.origin ? { origin: input.origin } : {}),
      ...(input?.agentId !== undefined ? { agentId: input.agentId } : {}),
      ...(input?.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(typeof effectiveLocale === "string" && effectiveLocale.trim()
        ? { locale: effectiveLocale.trim() }
        : {}),
      ...(input?.skipCanvasDelivery ? { skipCanvasDelivery: true } : {}),
      waitingNodeId: null,
      stepRuns,
      startedAt: now,
    };
    const saved = this.#deps.store.saveRun(run);
    this.#deps.onRunUpdated?.(saved);
    this.#subworkflowTrails.set(saved.id, trail ?? { depth: 0, visited: new Set([workflow.id]) });
    if (locale !== undefined) {
      this.#runLocales.set(saved.id, locale);
    }
    if (input?.skipCanvasDelivery) {
      this.#skipCanvasDeliveryRuns.add(saved.id);
    }
    this.#launchExecution(saved.id);
    return saved;
  }

  rerunStep(
    runId: string,
    nodeId: string,
    cascade = true,
    locale?: string | null,
  ): LoomWorkflowRun {
    const effectiveLocale = this.#localeFor(runId, locale);
    const run = this.#deps.store.getRun(runId);
    if (!run) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `未找到工作流运行记录：${runId}`,
          `Workflow run not found: ${runId}`,
        ),
      );
    }
    const workflow = this.#deps.store.get(run.workflowId);
    if (!workflow) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `未找到工作流：${run.workflowId}`,
          `Workflow not found: ${run.workflowId}`,
        ),
      );
    }
    if (!workflow.nodes.some((n) => n.id === nodeId)) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `工作流中未找到节点：${nodeId}`,
          `Node not found in workflow: ${nodeId}`,
        ),
      );
    }
    if (locale !== undefined) this.#runLocales.set(runId, locale);

    const previousExec = this.#activeExecutions.get(runId);
    if (previousExec) {
      this.#abortLocalExecution(runId);
    }

    const backEdgeIds = findBackEdgeIds(workflow.nodes, workflow.edges);
    const resetIds = cascade
      ? collectDownstreamIds([nodeId], workflow.edges, backEdgeIds)
      : new Set([nodeId]);
    const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };
    for (const id of resetIds) {
      const node = workflow.nodes.find((n) => n.id === id);
      if (!node || node.kind === "note") continue;
      const prevLoopCount = run.stepRuns[id]?.loopCount ?? 0;
      nextSteps[id] = {
        nodeId: id,
        status: "pending",
        loopCount: prevLoopCount + 1,
      };
    }

    const updated: LoomWorkflowRun = {
      ...run,
      status: "running",
      waitingNodeId: null,
      ...(typeof effectiveLocale === "string" && effectiveLocale.trim()
        ? { locale: effectiveLocale.trim() }
        : {}),
      stepRuns: nextSteps,
      finishedAt: undefined,
      error: undefined,
    };
    const saved = this.#deps.store.saveRun(updated);
    this.#deps.onRunUpdated?.(saved);
    this.#launchExecution(runId, previousExec);
    return saved;
  }

  submitApproval(
    runId: string,
    nodeId: string,
    input: LoomWorkflowApprovalSubmitInput,
    locale?: string | null,
  ): LoomWorkflowRun {
    const effectiveLocale = this.#localeFor(runId, locale);
    const run = this.#deps.store.getRun(runId);
    if (!run) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `未找到工作流运行记录：${runId}`,
          `Workflow run not found: ${runId}`,
        ),
      );
    }
    const workflow = this.#deps.store.get(run.workflowId);
    if (!workflow) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(
          effectiveLocale,
          `未找到工作流：${run.workflowId}`,
          `Workflow not found: ${run.workflowId}`,
        ),
      );
    }
    const existingStep = run.stepRuns[nodeId];
    if (!existingStep) {
      throw new LoomWorkflowError(
        "NOT_FOUND",
        pickLoomText(effectiveLocale, `未找到步骤记录：${nodeId}`, `Step run not found: ${nodeId}`),
      );
    }
    if (
      run.status !== "waiting" ||
      run.waitingNodeId !== nodeId ||
      existingStep.status !== "waiting"
    ) {
      throw new LoomWorkflowError(
        "CONFLICT",
        pickLoomText(
          effectiveLocale,
          `当前节点「${nodeId}」未处于等待审批状态（当前运行状态：${run.status}），请勿重复提交`,
          `Node "${nodeId}" is not awaiting approval (current run status: ${run.status}).`,
        ),
        "WORKFLOW_APPROVAL_NOT_WAITING",
      );
    }
    if (locale !== undefined) this.#runLocales.set(runId, locale);

    if (input.regenerate) {
      const incomingSources = workflow.edges
        .filter((e) => e.target === nodeId)
        .map((e) => e.source);
      const resetRoots = incomingSources.length > 0 ? incomingSources : [nodeId];
      const backEdges = findBackEdgeIds(workflow.nodes, workflow.edges);
      const resetIds = collectDownstreamIds(resetRoots, workflow.edges, backEdges);
      const feedbackText =
        input.customNote?.trim() ||
        pickLoomText(
          effectiveLocale,
          "请换一种视觉角度或表达方向重新生成方案。",
          "Please regenerate the proposal with a different visual angle or creative direction.",
        );
      const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };

      for (const id of resetIds) {
        const node = workflow.nodes.find((n) => n.id === id);
        if (!node || node.kind === "note") continue;
        const prevLoopCount = run.stepRuns[id]?.loopCount ?? 0;
        nextSteps[id] = {
          nodeId: id,
          status: "pending",
          loopCount: prevLoopCount + 1,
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
      const cas = this.#deps.store.saveRunConditional(updated, {
        expectedStatus: "waiting",
        expectedRevision: run.revision,
      });
      if (!cas.saved || !cas.run) {
        throw new LoomWorkflowError(
          "CONFLICT",
          pickLoomText(
            effectiveLocale,
            "该审批节点已被处理，请刷新状态",
            "This approval step has already been handled.",
          ),
          "WORKFLOW_APPROVAL_CONFLICT",
        );
      }
      this.#deps.onRunUpdated?.(cas.run);
      this.#launchExecution(runId, this.#activeExecutions.get(runId));
      return cas.run;
    }

    const summaryLines: string[] = [];
    const sep = pickLoomText(effectiveLocale, "、", ", ");
    const colon = pickLoomText(effectiveLocale, "：", ": ");
    if (input.skipped) {
      summaryLines.push(
        pickLoomText(
          effectiveLocale,
          "用户已跳过人工确认，按默认方案继续推进。",
          "Approval skipped by user; continuing with default plan.",
        ),
      );
    } else {
      const questions = existingStep.approvalQuestions ?? [];
      for (const q of questions) {
        const multi = input.multiAnswers?.[q.id];
        if (multi && multi.length > 0) {
          summaryLines.push(`- ${q.title}${colon}${multi.join(sep)}`);
          continue;
        }
        const chosen = input.answers?.[q.id];
        if (chosen) summaryLines.push(`- ${q.title}${colon}${chosen}`);
      }
      if (summaryLines.length === 0) {
        if (input.multiAnswers) {
          for (const [k, vals] of Object.entries(input.multiAnswers)) {
            if (vals.length > 0) summaryLines.push(`- ${k}${colon}${vals.join(sep)}`);
          }
        }
        if (input.answers) {
          for (const [k, v] of Object.entries(input.answers)) {
            if (v) summaryLines.push(`- ${k}${colon}${v}`);
          }
        }
      }
      if (input.customNote?.trim()) {
        summaryLines.push(
          pickLoomText(
            effectiveLocale,
            `补充要求：${input.customNote.trim()}`,
            `Additional notes: ${input.customNote.trim()}`,
          ),
        );
      }
    }

    const mergedAnswers: Record<string, string> = { ...(input.answers ?? {}) };
    if (input.multiAnswers) {
      for (const [k, vals] of Object.entries(input.multiAnswers)) {
        if (vals.length > 0) mergedAnswers[k] = vals.join(sep);
      }
    }

    const nextSteps: Record<string, LoomWorkflowStepRun> = {
      ...run.stepRuns,
      [nodeId]: {
        ...existingStep,
        status: "succeeded",
        finishedAt: Date.now(),
        ...(Object.keys(mergedAnswers).length > 0 ? { approvalAnswers: mergedAnswers } : {}),
        outputText:
          summaryLines.join("\n") ||
          pickLoomText(effectiveLocale, "用户已确认继续。", "Approved by user to continue."),
      },
    };

    const updated: LoomWorkflowRun = {
      ...run,
      status: "running",
      waitingNodeId: null,
      stepRuns: nextSteps,
      finishedAt: undefined,
    };
    const cas = this.#deps.store.saveRunConditional(updated, {
      expectedStatus: "waiting",
      expectedRevision: run.revision,
    });
    if (!cas.saved || !cas.run) {
      throw new LoomWorkflowError(
        "CONFLICT",
        pickLoomText(
          effectiveLocale,
          "该审批节点已被处理，请刷新状态",
          "This approval step has already been handled.",
        ),
        "WORKFLOW_APPROVAL_CONFLICT",
      );
    }
    this.#deps.onRunUpdated?.(cas.run);
    this.#launchExecution(runId, this.#activeExecutions.get(runId));
    return cas.run;
  }

  cancelRun(runId: string): LoomWorkflowRun {
    this.#abortLocalExecution(runId);
    const run = this.#deps.store.getRun(runId);
    if (!run) {
      throw new LoomWorkflowError("NOT_FOUND", `Workflow run not found: ${runId}`);
    }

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
    const saved = this.#deps.store.saveRun(cancelled);
    this.#deps.onRunUpdated?.(saved);
    this.#skipCanvasDeliveryRuns.delete(runId);
    this.#subworkflowTrails.delete(runId);
    this.#runLocales.delete(runId);
    this.#deps.onRunCancelled?.(runId);
    return saved;
  }

  async waitForIdle(runId: string): Promise<LoomWorkflowRun | null> {
    while (true) {
      const active = this.#activeExecutions.get(runId);
      if (!active) break;
      await active;
      if (this.#activeExecutions.get(runId) === active) break;
    }
    return this.#deps.store.getRun(runId);
  }

  #launchExecution(runId: string, waitForPrevious?: Promise<void>): void {
    const token = randomUUID();
    const controller = new AbortController();
    this.#executionTokens.set(runId, token);
    this.#aborts.set(runId, controller);

    const exec = (async () => {
      if (waitForPrevious) {
        await waitForPrevious.catch(() => undefined);
      }
      if (controller.signal.aborted || this.#executionTokens.get(runId) !== token) {
        return;
      }
      await this.#executeFrom(runId, controller.signal, controller);
    })().finally(() => {
      if (this.#executionTokens.get(runId) === token) {
        this.#executionTokens.delete(runId);
        this.#aborts.delete(runId);
        this.#activeExecutions.delete(runId);
      }
      if (this.#deps.store.isClosed) {
        this.#skipCanvasDeliveryRuns.delete(runId);
        this.#subworkflowTrails.delete(runId);
        this.#runLocales.delete(runId);
        return;
      }
      const latest = this.#deps.store.getRun(runId);
      if (!latest || (latest.status !== "running" && latest.status !== "waiting")) {
        this.#skipCanvasDeliveryRuns.delete(runId);
        this.#subworkflowTrails.delete(runId);
        this.#runLocales.delete(runId);
      }
    });
    this.#activeExecutions.set(runId, exec);
  }

  async #executeFrom(
    runId: string,
    signal: AbortSignal,
    controller: AbortController,
  ): Promise<void> {
    const initialRun = this.#deps.store.getRun(runId);
    if (!initialRun || initialRun.status === "cancelled") return;
    const workflow = this.#deps.store.get(initialRun.workflowId);
    if (!workflow) return;

    const effectiveLocale = this.#localeFor(runId);
    const executableNodes = workflow.nodes.filter((n) => n.kind !== "note");
    const nodeById = new Map(executableNodes.map((n) => [n.id, n]));
    const backEdgeIds = findBackEdgeIds(executableNodes, workflow.edges);
    const stepRuns: Record<string, LoomWorkflowStepRun> = { ...initialRun.stepRuns };
    const maxParallel = Math.max(
      1,
      Math.min(8, this.#deps.maxParallelNodes ?? DEFAULT_MAX_PARALLEL_NODES),
    );

    let expectedRevision = initialRun.revision;

    const persistRun = (
      status: LoomWorkflowRun["status"],
      extra?: Partial<Pick<LoomWorkflowRun, "waitingNodeId" | "finishedAt" | "error">>,
    ): boolean => {
      if (this.#deps.store.isClosed) {
        controller.abort();
        return false;
      }
      const latest = this.#deps.store.getRun(runId);
      if (!latest || latest.status === "cancelled") {
        controller.abort();
        return false;
      }
      if (expectedRevision !== undefined && latest.revision !== expectedRevision) {
        controller.abort();
        return false;
      }
      const res = this.#deps.store.saveRunConditional(
        {
          ...latest,
          status,
          stepRuns: { ...stepRuns },
          waitingNodeId: extra?.waitingNodeId ?? null,
          finishedAt: extra?.finishedAt,
          error: extra?.error,
        },
        {
          rejectIfCancelled: true,
          ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        },
      );
      if (!res.saved || !res.run) {
        controller.abort();
        return false;
      }
      expectedRevision = res.run.revision;
      this.#deps.onRunUpdated?.(res.run);
      if (this.#deps.onRunEvent) {
        const savedRun = res.run;
        const emit = () => {
          if (status === "waiting" && savedRun.waitingNodeId) {
            const waitingNode = nodeById.get(savedRun.waitingNodeId);
            const waitingStep = savedRun.stepRuns[savedRun.waitingNodeId];
            if (waitingNode && waitingStep) {
              return this.#deps.onRunEvent?.({
                type: "waiting_approval",
                run: savedRun,
                workflow,
                node: waitingNode,
                stepRun: waitingStep,
              });
            }
          } else if (status === "succeeded") {
            return this.#deps.onRunEvent?.({ type: "completed", run: savedRun, workflow });
          } else if (status === "failed") {
            return this.#deps.onRunEvent?.({
              type: "failed",
              run: savedRun,
              workflow,
              error: savedRun.error,
            });
          }
          return undefined;
        };
        try {
          void Promise.resolve(emit()).catch(() => undefined);
        } catch {
          // Host notification hook errors must never disrupt workflow execution.
        }
      }
      return true;
    };

    try {
      while (!signal.aborted) {
        const currentStored = this.#deps.store.getRun(runId);
        if (!currentStored || currentStored.status === "cancelled") {
          controller.abort();
          return;
        }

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
            if (srcStep.status === "succeeded") {
              return isConditionEdgeMatched(
                edge,
                nodeById.get(edge.source),
                srcStep,
                workflow.edges,
                backEdgeIds,
              );
            }
            return true;
          });

          if (
            activeIncoming.length === 0 &&
            incoming.every((e) => {
              const s = stepRuns[e.source]?.status;
              return s === "succeeded" || s === "skipped" || s === "failed" || s === "cancelled";
            })
          ) {
            stepRuns[node.id] = {
              nodeId: node.id,
              status: "skipped",
              finishedAt: Date.now(),
            };
            markedSkip = true;
          }
        }
        if (markedSkip) {
          if (!persistRun("running")) return;
          continue;
        }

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
          const failedStep = Object.values(stepRuns).find((s) => s.status === "failed");
          if (failedStep) {
            persistRun("failed", {
              finishedAt: Date.now(),
              error:
                failedStep.error ||
                pickLoomText(
                  effectiveLocale,
                  "部分工作流节点执行失败",
                  "One or more workflow nodes failed",
                ),
            });
          } else {
            persistRun("succeeded", { finishedAt: Date.now() });
          }
          return;
        }

        const nonApprovalReady = readyNodes.filter((n) => n.kind !== "approval");
        const batch =
          nonApprovalReady.length > 0 ? nonApprovalReady.slice(0, maxParallel) : [readyNodes[0]!];

        const batchMeta = new Map<string, { prevLoopCount: number }>();
        const startedAt = Date.now();
        for (const node of batch) {
          const priorFeedback = stepRuns[node.id]?.outputText?.trim();
          const prevLoopCount = stepRuns[node.id]?.loopCount ?? 0;
          batchMeta.set(node.id, { prevLoopCount });
          stepRuns[node.id] = {
            ...(stepRuns[node.id] ?? { nodeId: node.id }),
            status: "running",
            startedAt,
            ...(priorFeedback ? { outputText: priorFeedback } : {}),
            ...(prevLoopCount > 0 ? { loopCount: prevLoopCount } : {}),
          };
        }
        if (!persistRun("running")) return;

        const stepRunsSnapshot: Readonly<Record<string, LoomWorkflowStepRun>> = { ...stepRuns };
        const results = await Promise.all(
          batch.map(async (node) => ({
            node,
            result: await this.#executeSingleNode(
              node,
              workflow,
              currentStored,
              stepRunsSnapshot,
              signal,
            ),
          })),
        );

        if (signal.aborted) return;
        const postBatchStored = this.#deps.store.getRun(runId);
        if (!postBatchStored || postBatchStored.status === "cancelled") {
          controller.abort();
          return;
        }

        let waitingNodeId: string | null = null;
        let firstFailure: { node: LoomWorkflowNode; error: string } | null = null;

        for (const { node, result } of results) {
          const prevLoopCount = batchMeta.get(node.id)?.prevLoopCount ?? 0;
          stepRuns[node.id] = {
            ...result,
            ...(prevLoopCount > 0 ? { loopCount: prevLoopCount } : {}),
          };
          if (result.status === "waiting" && !waitingNodeId) {
            waitingNodeId = node.id;
          }
          if (result.status === "failed" && !firstFailure) {
            firstFailure = {
              node,
              error:
                result.error ||
                pickLoomText(
                  effectiveLocale,
                  `节点「${node.title}」执行失败`,
                  `Node "${node.title}" failed`,
                ),
            };
          }
        }

        if (firstFailure) {
          persistRun("failed", {
            finishedAt: Date.now(),
            error: firstFailure.error,
          });
          return;
        }

        if (waitingNodeId) {
          persistRun("waiting", { waitingNodeId });
          return;
        }

        for (const { node, result } of results) {
          if (node.kind !== "condition" || !result.branchTaken) continue;
          const prevLoopCount = batchMeta.get(node.id)?.prevLoopCount ?? 0;
          const outgoing = workflow.edges.filter((e) => e.source === node.id);
          const hasExplicitBranch = outgoing.some((e) => e.branch === result.branchTaken);
          const matchedLoopEdges = outgoing.filter(
            (e) =>
              (hasExplicitBranch ? e.branch === result.branchTaken : e.branch === "default") &&
              backEdgeIds.has(e.id),
          );
          if (matchedLoopEdges.length === 0) continue;

          const rawMax = typeof node.config.maxLoops === "number" ? node.config.maxLoops : 2;
          const maxLoops = rawMax <= 0 ? 5 : Math.min(10, rawMax);
          if (prevLoopCount < maxLoops) {
            const nextLoopCount = prevLoopCount + 1;
            const loopTargets = matchedLoopEdges.map((e) => e.target);
            const resetSet = collectDownstreamIds(loopTargets, workflow.edges, backEdgeIds);
            for (const rid of resetSet) {
              const rnode = executableNodes.find((n) => n.id === rid);
              if (!rnode) continue;
              if (rid === node.id) {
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
                    ? {
                        outputText: `【条件退回第 ${nextLoopCount} 次修改意见】\n${result.outputText}`,
                      }
                    : {}),
                };
              }
            }
          } else {
            const fallbackEdge = outgoing.find(
              (e) =>
                !backEdgeIds.has(e.id) &&
                (e.branch === "loop_exceeded" ||
                  (e.branch === "default" && e.branch !== result.branchTaken)),
            );
            if (fallbackEdge?.branch) {
              stepRuns[node.id] = {
                ...stepRuns[node.id]!,
                branchTaken: fallbackEdge.branch,
                loopCount: prevLoopCount,
                outputText: `${result.outputText || pickLoomText(effectiveLocale, "命中退回分支", "Matched loop-back branch")}（${pickLoomText(effectiveLocale, `已达循环上限 ${maxLoops} 次，转入兜底分支`, `Loop limit (${maxLoops}) reached; routing to fallback branch`)}）`,
              };
            } else {
              const limitErr = pickLoomText(
                effectiveLocale,
                `节点「${node.title}」已达最大循环上限（${maxLoops} 次），流程中止`,
                `Node "${node.title}" exceeded maximum loop limit (${maxLoops})`,
              );
              stepRuns[node.id] = {
                ...stepRuns[node.id]!,
                status: "failed",
                loopCount: prevLoopCount,
                finishedAt: Date.now(),
                error: limitErr,
              };
              persistRun("failed", {
                finishedAt: Date.now(),
                error: limitErr,
              });
              return;
            }
          }
        }

        if (!persistRun("running")) return;
      }
    } catch (err) {
      if (signal.aborted) return;
      persistRun("failed", {
        finishedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  #executeSingleNode(
    node: LoomWorkflowNode,
    workflow: LoomWorkflowDefinition,
    run: LoomWorkflowRun,
    stepRuns: Readonly<Record<string, LoomWorkflowStepRun>>,
    signal: AbortSignal,
  ): Promise<LoomWorkflowStepRun> {
    return executeWorkflowNode({
      deps: this.#deps,
      node,
      workflow,
      run,
      stepRuns,
      upstream: formatUpstreamContext(node, workflow, stepRuns),
      startedAt: stepRuns[node.id]?.startedAt ?? Date.now(),
      locale: this.#localeFor(run.id),
      signal,
      shouldSkipCanvasDelivery: (id) => this.#skipCanvasDeliveryRuns.has(id),
      getSubworkflowTrail: (id, wfId) =>
        this.#subworkflowTrails.get(id) ?? { depth: 0, visited: new Set([wfId]) },
      startSubworkflowRun: (workflowId, input, trail, locale) =>
        this.#startRunInternal(workflowId, input, trail, locale),
      trackChildRun: (parentRunId, childRunId) => {
        let tracked = this.#childRunsByParent.get(parentRunId);
        if (!tracked) {
          tracked = new Set();
          this.#childRunsByParent.set(parentRunId, tracked);
        }
        tracked.add(childRunId);
        return () => {
          tracked.delete(childRunId);
          if (tracked.size === 0) {
            this.#childRunsByParent.delete(parentRunId);
          }
        };
      },
      cancelRun: (childRunId) => {
        try {
          this.cancelRun(childRunId);
        } catch {
          this.#abortLocalExecution(childRunId);
        }
      },
      waitForIdle: (childRunId) => this.waitForIdle(childRunId),
    });
  }
}
