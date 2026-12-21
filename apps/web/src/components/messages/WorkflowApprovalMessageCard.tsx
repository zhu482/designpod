import { normalizeWorkflowApprovalQuestions } from "@designpod/canvas-contracts/workflow-graph";
import type { ThreadMessage } from "@designpod/contracts";
import { toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, RotateCw, SkipForward, Workflow } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { loomWorkflowsApi } from "../../lib/loom/loom-api-client";
import { emitLoomWorkflowsChanged } from "../../lib/loom/loom-workflow-bridge";
import { subscribeLoomWorkflowsChanged } from "../../lib/query/space-changes";
import type { AskBlock } from "./AskCard";
import { AskCard } from "./AskCard";
import { parseAnsweredMultimodalSummary } from "./ask-multimodal";

type WorkflowApprovalBlock = Extract<
  ThreadMessage["blocks"][number],
  { kind: "workflow_approval" }
>;

type StepAnswerDraft = {
  single?: string;
  multi?: string[];
  extraNote?: string;
};

/**
 * Thin state adapter that bridges a durable workflow approval gate onto the shared multimodal
 * `AskCard` component. Zero custom form chrome: inherits `OptionRow`, visual cards, asset picker,
 * outline editing, and answered styling directly from `AskCard`.
 */
export function WorkflowApprovalMessageCard({
  block,
  canAnswer = true,
}: {
  block: WorkflowApprovalBlock;
  canAnswer?: boolean;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["loom-workflow-run", block.runId] as const, [block.runId]);

  const runQuery = useQuery({
    queryKey,
    queryFn: () => loomWorkflowsApi.getRun(block.runId).then((res) => res.run),
    staleTime: 10_000,
    retry: false,
  });

  useEffect(() => {
    return subscribeLoomWorkflowsChanged(() => {
      void queryClient.invalidateQueries({ queryKey });
    });
  }, [queryClient, queryKey]);

  const liveRun = runQuery.data;
  const liveStep = liveRun?.stepRuns[block.nodeId];
  const stepStatus = liveStep?.status;
  const isWaiting =
    stepStatus === "waiting" ||
    (liveRun?.status === "waiting" && liveRun.waitingNodeId === block.nodeId);
  const isResolvingInitial = !liveRun && runQuery.isPending;

  const questions = useMemo(() => {
    const liveNormalized = normalizeWorkflowApprovalQuestions(liveStep?.approvalQuestions);
    if (liveNormalized.length > 0) return liveNormalized;
    const blockNormalized = normalizeWorkflowApprovalQuestions(block.questions);
    if (blockNormalized.length > 0) return blockNormalized;
    return [
      {
        id: "q-confirm",
        title: block.nodeTitle || t`Confirm to continue`,
        type: "single" as const,
        options: [t`Approve`, t`Reject`],
        allowOther: true,
      },
    ];
  }, [block.nodeTitle, block.questions, liveStep?.approvalQuestions, t]);

  const [stepIdx, setStepIdx] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, StepAnswerDraft>>({});

  const safeIdx = Math.min(stepIdx, Math.max(0, questions.length - 1));
  const currentQuestion = questions[safeIdx]!;
  const isMultiStep = questions.length > 1;
  const qType = currentQuestion.type ?? "single";
  const hasOptions = qType !== "text" && currentQuestion.options.length > 0;

  const submitMutation = useMutation({
    mutationFn: async (
      payload:
        | { mode: "skip" }
        | { mode: "regenerate" }
        | {
            mode: "submit";
            answers: Record<string, string>;
            multiAnswers: Record<string, string[]>;
            customNote?: string;
          },
    ) => {
      if (payload.mode === "skip") {
        return loomWorkflowsApi.submitApproval(block.runId, block.nodeId, { skipped: true });
      }
      if (payload.mode === "regenerate") {
        return loomWorkflowsApi.submitApproval(block.runId, block.nodeId, { regenerate: true });
      }
      return loomWorkflowsApi.submitApproval(block.runId, block.nodeId, {
        ...(Object.keys(payload.answers).length > 0 ? { answers: payload.answers } : {}),
        ...(Object.keys(payload.multiAnswers).length > 0
          ? { multiAnswers: payload.multiAnswers }
          : {}),
        ...(payload.customNote ? { customNote: payload.customNote } : {}),
      });
    },
    onSuccess: (res) => {
      queryClient.setQueryData(queryKey, res.run);
      emitLoomWorkflowsChanged(block.workflowId);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t`Failed to submit approval`);
    },
  });

  const statusLabel = (() => {
    if (isWaiting) return null;
    if (stepStatus === "succeeded") return t`Approved`;
    if (stepStatus === "cancelled" || liveRun?.status === "cancelled") return t`Stopped`;
    if (stepStatus === "failed" || liveRun?.status === "failed") return t`Failed`;
    if (stepStatus === "skipped") return t`Skipped`;
    return t`Completed`;
  })();

  const resolvedAnswer = useMemo(() => {
    if (isWaiting) return undefined;
    const byId = liveStep?.approvalAnswers?.[currentQuestion.id];
    if (typeof byId === "string" && byId.trim()) return byId.trim();
    if (liveStep?.approvalAnswers) {
      const joined = Object.values(liveStep.approvalAnswers).filter(Boolean).join(", ");
      if (joined) return joined;
    }
    return liveStep?.outputText?.trim() || statusLabel || t`Completed`;
  }, [
    currentQuestion.id,
    isWaiting,
    liveStep?.approvalAnswers,
    liveStep?.outputText,
    statusLabel,
    t,
  ]);

  const askBlock = useMemo<AskBlock>(() => {
    const actions = hasOptions
      ? currentQuestion.options.map((opt) => ({ id: opt, label: opt }))
      : undefined;
    return {
      kind: "ask",
      text: currentQuestion.title,
      status: isWaiting || isResolvingInitial ? "pending" : "answered",
      ...(actions ? { actions } : {}),
      ...(qType === "multiple" ? { allowMultiple: true } : {}),
      ...(qType === "text" || !hasOptions ? { allowCustomInput: true } : {}),
      ...(!isWaiting && !isResolvingInitial && resolvedAnswer ? { answer: resolvedAnswer } : {}),
      ...(!isWaiting && !isResolvingInitial && !liveStep?.approvalAnswers && runQuery.isError
        ? { expired: true }
        : {}),
    };
  }, [
    currentQuestion.options,
    currentQuestion.title,
    hasOptions,
    isResolvingInitial,
    isWaiting,
    liveStep?.approvalAnswers,
    qType,
    resolvedAnswer,
    runQuery.isError,
  ]);

  const handleAnswer = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const parsed = parseAnsweredMultimodalSummary(trimmed, askBlock.actions);
    const extraParts: string[] = [];
    if (parsed.assetLines.length > 0) extraParts.push(parsed.assetLines.join("\n"));
    if (parsed.customNote) extraParts.push(parsed.customNote);

    const stepDraft: StepAnswerDraft =
      qType === "multiple"
        ? {
            multi: parsed.selectedActionIds.length > 0 ? parsed.selectedActionIds : [trimmed],
            ...(extraParts.length > 0 ? { extraNote: extraParts.join("\n") } : {}),
          }
        : {
            single: parsed.selectedActionIds[0] ?? trimmed,
            ...(extraParts.length > 0 ? { extraNote: extraParts.join("\n") } : {}),
          };

    const nextDrafts = { ...drafts, [currentQuestion.id]: stepDraft };
    setDrafts(nextDrafts);

    if (safeIdx + 1 < questions.length) {
      setStepIdx(safeIdx + 1);
      return;
    }

    const answers: Record<string, string> = {};
    const multiAnswers: Record<string, string[]> = {};
    const notes: string[] = [];
    for (const q of questions) {
      const d = nextDrafts[q.id];
      if (!d) continue;
      if (d.single) answers[q.id] = d.single;
      if (d.multi?.length) multiAnswers[q.id] = d.multi;
      if (d.extraNote) notes.push(d.extraNote);
    }

    await submitMutation.mutateAsync({
      mode: "submit",
      answers,
      multiAnswers,
      ...(notes.length > 0 ? { customNote: notes.join("\n") } : {}),
    });
  };

  const headerMeta = (
    <div className="flex items-center justify-between gap-2 text-caption text-muted-foreground">
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Workflow className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate font-medium text-foreground/80">{block.workflowName}</span>
        {block.nodeTitle && block.nodeTitle !== currentQuestion.title ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="truncate">{block.nodeTitle}</span>
          </>
        ) : null}
      </span>
      <span className="shrink-0 tabular-nums">
        {isWaiting && isMultiStep
          ? `${safeIdx + 1} / ${questions.length}`
          : (statusLabel ?? t`Awaiting confirmation`)}
      </span>
    </div>
  );

  const extraFooter =
    isWaiting && canAnswer ? (
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/50 pt-2 text-caption text-muted-foreground">
        <div>
          {safeIdx > 0 ? (
            <button
              type="button"
              disabled={submitMutation.isPending}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground disabled:opacity-50"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              <span>{t`Back`}</span>
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={submitMutation.isPending}
            onClick={() => submitMutation.mutate({ mode: "skip" })}
            className="inline-flex items-center gap-1 transition-colors hover:text-foreground disabled:opacity-50"
          >
            <SkipForward className="size-3" aria-hidden="true" />
            <span>{t`Skip`}</span>
          </button>
          {block.allowRegenerate !== false ? (
            <button
              type="button"
              disabled={submitMutation.isPending}
              onClick={() => submitMutation.mutate({ mode: "regenerate" })}
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground disabled:opacity-50"
            >
              <RotateCw className="size-3" aria-hidden="true" />
              <span>{t`Regenerate`}</span>
            </button>
          ) : null}
        </div>
      </div>
    ) : null;

  return (
    <AskCard
      key={`${block.runId}:${block.nodeId}:${currentQuestion.id}`}
      testId="workflow-approval-card"
      block={askBlock}
      canAnswer={canAnswer && isWaiting && !submitMutation.isPending}
      canDismiss={false}
      onAnswer={handleAnswer}
      onDismiss={async () => undefined}
      headerMeta={headerMeta}
      extraFooter={extraFooter}
    />
  );
}
