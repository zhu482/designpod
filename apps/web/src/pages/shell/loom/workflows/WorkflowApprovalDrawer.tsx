import type {
  LoomWorkflowApprovalQuestion,
  LoomWorkflowApprovalSubmitInput,
} from "@designpod/canvas-contracts/workflow-graph";
import { toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import type { Dispatch, SetStateAction, SyntheticEvent } from "react";

export type EditableApprovalQuestion = LoomWorkflowApprovalQuestion & {
  required?: boolean | undefined;
};

export interface WorkflowApprovalDrawerProps {
  confirmTypeDisplay: string;
  approvalMode: "custom" | "ai";
  maxQuestions: number;
  isWaitingApproval: boolean;
  isRunningWorkflow: boolean;
  allowOtherGlobal: boolean;
  runtimeQuestions: readonly EditableApprovalQuestion[];
  answers: Record<string, string>;
  setAnswers: Dispatch<SetStateAction<Record<string, string>>>;
  multiAnswers: Record<string, string[]>;
  setMultiAnswers: Dispatch<SetStateAction<Record<string, string[]>>>;
  otherTexts: Record<string, string>;
  setOtherTexts: Dispatch<SetStateAction<Record<string, string>>>;
  customNote: string;
  setCustomNote: (note: string) => void;
  submittingApproval: boolean;
  setSubmittingApproval: (v: boolean) => void;
  onClosePreview: () => void;
  onSubmitApproval: (input: LoomWorkflowApprovalSubmitInput) => Promise<void>;
  onPreviewSubmit: () => Promise<void>;
  stopCanvasInteraction: (e: SyntheticEvent) => void;
}

export function WorkflowApprovalDrawer({
  confirmTypeDisplay,
  approvalMode,
  maxQuestions,
  isWaitingApproval,
  isRunningWorkflow,
  allowOtherGlobal,
  runtimeQuestions,
  answers,
  setAnswers,
  multiAnswers,
  setMultiAnswers,
  otherTexts,
  setOtherTexts,
  customNote,
  setCustomNote,
  submittingApproval,
  setSubmittingApproval,
  onClosePreview,
  onSubmitApproval,
  onPreviewSubmit,
  stopCanvasInteraction,
}: WorkflowApprovalDrawerProps) {
  const { t } = useLingui();

  return (
    <aside
      aria-label={t`Ask Me live preview`}
      onMouseDown={stopCanvasInteraction}
      className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-96 flex-col gap-3 rounded-[24px] border border-border bg-card/95 p-4 shadow-2xl backdrop-blur-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-heading3 font-semibold leading-[24px] tracking-[-0.24px] text-foreground">
            {approvalMode === "ai" && !isWaitingApproval
              ? t`${confirmTypeDisplay} (up to ${maxQuestions} questions)`
              : t`${confirmTypeDisplay} (${runtimeQuestions.length} questions)`}
          </h3>
          <p className="text-label text-muted-foreground">
            {isWaitingApproval
              ? t`Awaiting decision · Resumes downstream nodes after submit`
              : t`Live preview · Uses the same Ask Me card as runtime`}
          </p>
        </div>
        {!isWaitingApproval && (
          <button
            type="button"
            aria-label={t`Close preview`}
            onClick={onClosePreview}
            className="flex size-6 items-center justify-center rounded-full text-faint-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div className="flex max-h-[380px] flex-col gap-3 overflow-y-auto pr-0.5">
        {runtimeQuestions.map((q, idx) => {
          const qType = q.type || "single";
          const opts =
            q.options.length > 0 ? [...q.options] : [t`Option A`, t`Option B`, t`Option C`];
          const qAllowOther = q.allowOther ?? allowOtherGlobal;
          const pickedMulti = multiAnswers[q.id] ?? [];
          return (
            <div key={q.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-sm font-medium text-foreground">
                  {idx + 1}&nbsp;&nbsp;{q.title || t`Untitled question ${idx + 1}`}{" "}
                  {q.required !== false && <span className="text-destructive">*</span>}
                </span>
                {qType === "multiple" && (
                  <span className="shrink-0 text-label text-muted-foreground">{t`Multi-select`}</span>
                )}
              </div>

              {qType === "text" ? (
                <textarea
                  rows={2}
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder={t`Type your reply here...`}
                  className="w-full resize-none rounded-[12px] border border-input bg-card p-2 text-label text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                />
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {opts.map((opt) => {
                      const isPicked =
                        qType === "multiple" ? pickedMulti.includes(opt) : answers[q.id] === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            if (qType === "multiple") {
                              setMultiAnswers((prev) => {
                                const cur = prev[q.id] ?? [];
                                return {
                                  ...prev,
                                  [q.id]: cur.includes(opt)
                                    ? cur.filter((x) => x !== opt)
                                    : [...cur, opt],
                                };
                              });
                            } else {
                              setAnswers((prev) => ({ ...prev, [q.id]: opt }));
                              setOtherTexts((prev) => {
                                if (!prev[q.id]) return prev;
                                const next = { ...prev };
                                delete next[q.id];
                                return next;
                              });
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-label transition-colors ${
                            isPicked
                              ? "border-foreground bg-muted font-medium text-foreground"
                              : "border-border bg-card text-foreground hover:border-foreground/30"
                          }`}
                        >
                          <span
                            className={`flex size-3.5 items-center justify-center border ${
                              qType === "multiple" ? "rounded-[4px]" : "rounded-full"
                            } ${isPicked ? "border-primary bg-primary" : "border-border bg-card"}`}
                          >
                            {isPicked && (
                              <span className="size-1.5 rounded-full bg-primary-foreground" />
                            )}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                  {qAllowOther && (
                    <input
                      type="text"
                      value={otherTexts[q.id] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOtherTexts((prev) => ({ ...prev, [q.id]: val }));
                        if (qType !== "multiple") {
                          const trimmed = val.trim();
                          setAnswers((prev) => {
                            if (trimmed) return { ...prev, [q.id]: trimmed };
                            if (prev[q.id] && !opts.includes(prev[q.id]!)) {
                              const next = { ...prev };
                              delete next[q.id];
                              return next;
                            }
                            return prev;
                          });
                        }
                      }}
                      placeholder={t`Other (optional note)...`}
                      className="rounded-[10px] border border-input bg-background px-2.5 py-1.5 text-label text-foreground placeholder:text-faint-foreground focus:bg-card focus:outline-none"
                    />
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {isWaitingApproval && (
        <input
          type="text"
          value={customNote}
          onChange={(e) => setCustomNote(e.target.value)}
          placeholder={t`Add decision note or revision feedback (optional)...`}
          className="rounded-[12px] border border-input bg-background px-3 py-2 text-label text-foreground placeholder:text-faint-foreground focus:bg-card focus:outline-none"
        />
      )}

      <div className={`grid gap-2 pt-1 ${isWaitingApproval ? "grid-cols-3" : "grid-cols-2"}`}>
        <button
          type="button"
          disabled={submittingApproval}
          onClick={async () => {
            if (!isWaitingApproval) {
              toast.info(t`Confirmation will be skipped when the workflow reaches this step`);
              return;
            }
            setSubmittingApproval(true);
            try {
              await onSubmitApproval({ skipped: true });
            } finally {
              setSubmittingApproval(false);
            }
          }}
          className="rounded-full bg-muted py-2 text-body-sm font-medium text-foreground transition-colors hover:bg-border disabled:opacity-50"
        >
          {t`Skip`}
        </button>

        {isWaitingApproval && (
          <button
            type="button"
            disabled={submittingApproval}
            onClick={async () => {
              setSubmittingApproval(true);
              try {
                await onSubmitApproval({
                  regenerate: true,
                  ...(customNote.trim() ? { customNote: customNote.trim() } : {}),
                });
              } finally {
                setSubmittingApproval(false);
              }
            }}
            className="rounded-full bg-muted py-2 text-body-sm font-medium text-foreground transition-colors hover:bg-primary/15 disabled:opacity-50"
          >
            {t`Reject & regenerate`}
          </button>
        )}

        <button
          type="button"
          disabled={submittingApproval || (!isWaitingApproval && isRunningWorkflow)}
          onClick={() => void onPreviewSubmit()}
          className="rounded-full bg-primary py-2 text-body-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover disabled:opacity-50"
        >
          {submittingApproval ? t`Submitting...` : t`Submit & continue`}
        </button>
      </div>
    </aside>
  );
}
