import { Handle, Position } from "@designpod/canvas-workbench";
import type {
  LoomWorkflowApprovalQuestion,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { Checkbox, toast } from "@designpod/ui-web";
import {
  CircleAlert as AlertCircle,
  Check,
  ChevronDown,
  Check as ClipboardCheck,
  Eye,
  Lock,
  MessageSquare,
  Plus,
  Sparkles,
  Trash2,
  LockOpen as Unlock,
  X,
} from "lucide-react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

type EditableApprovalQuestion = LoomWorkflowApprovalQuestion & {
  required?: boolean | undefined;
};

const CONFIRM_MODES: ReadonlyArray<{ value: string; label: MessageDescriptor }> = [
  { value: "确认需求", label: msg`Confirm requirements` },
  { value: "方案拍板", label: msg`Approve plan` },
  { value: "风险审批", label: msg`Risk review` },
];
const QUESTION_TYPES: ReadonlyArray<{
  id: "single" | "multiple" | "text";
  label: MessageDescriptor;
}> = [
  { id: "single", label: msg`Single` },
  { id: "multiple", label: msg`Multiple` },
  { id: "text", label: msg`Text` },
];
const MAX_Q_COUNTS = [1, 2, 3, 4, 5] as const;

function getStarterQuestion(t: (strings: TemplateStringsArray) => string): EditableApprovalQuestion {
  return {
    id: "q1",
    type: "single",
    title: t`Who is the target audience?`,
    options: [t`Enterprise clients`, t`Individual creators`, t`Internal team`],
    allowOther: true,
    required: true,
  };
}

function parseOptionsText(raw: string): string[] {
  return raw
    .split(/[/、]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface LoomWorkflowApprovalCardProps {
  node: LoomWorkflowNode;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onSubmitApproval: (input: LoomWorkflowApprovalSubmitInput) => Promise<void>;
  statusBadge?: ReactNode;
}

export function LoomWorkflowApprovalCard({
  node,
  stepRun,
  selected,
  hasUpstreamInput,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onSubmitApproval,
  statusBadge,
}: LoomWorkflowApprovalCardProps) {
  const { t, i18n } = useLingui();
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const isWaitingApproval = stepRun?.status === "waiting";

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [lockedView, setLockedView] = useState(false);
  const [confirmMenuOpen, setConfirmMenuOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState<boolean>(() => isWaitingApproval);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [multiAnswers, setMultiAnswers] = useState<Record<string, string[]>>({});
  const [otherTexts, setOtherTexts] = useState<Record<string, string>>({});
  const [customNote, setCustomNote] = useState("");
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [optionsDraftById, setOptionsDraftById] = useState<Record<string, string>>({});

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (isWaitingApproval) {
      setPreviewOpen(true);
    }
  }, [isWaitingApproval]);

  useEffect(() => {
    if (!confirmMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node)) {
        setConfirmMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [confirmMenuOpen]);

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== node.title) {
      onUpdateNode({ title: trimmed });
    } else {
      setTitleDraft(node.title);
    }
  };

  const confirmType =
    typeof node.config.confirmType === "string" &&
    CONFIRM_MODES.some((m) => m.value === node.config.confirmType)
      ? node.config.confirmType
      : "确认需求";
  const confirmTypeDisplay =
    i18n._(CONFIRM_MODES.find((m) => m.value === confirmType)?.label ?? CONFIRM_MODES[0]!.label);
  const approvalMode: "custom" | "ai" = node.config.mode === "custom" ? "custom" : "ai";
  const questionPrompt =
    typeof node.config.questionPrompt === "string" ? node.config.questionPrompt : "";
  const maxQuestions =
    typeof node.config.maxQuestions === "number" && node.config.maxQuestions >= 1
      ? Math.min(5, node.config.maxQuestions)
      : 3;
  const surface: "both" | "canvas" | "chat" =
    node.config.surface === "canvas" || node.config.surface === "chat"
      ? node.config.surface
      : "both";
  const allowOtherGlobal = node.config.allowOther !== false;

  const allowedTypes: Array<"single" | "multiple" | "text"> = useMemo(() => {
    if (!Array.isArray(node.config.allowedTypes)) {
      return ["single", "multiple", "text"];
    }
    const filtered = (node.config.allowedTypes as unknown[]).filter(
      (x): x is "single" | "multiple" | "text" =>
        x === "single" || x === "multiple" || x === "text",
    );
    return filtered.length > 0 ? filtered : ["single"];
  }, [node.config.allowedTypes]);

  const configuredQuestions: EditableApprovalQuestion[] = useMemo(() => {
    if (!Array.isArray(node.config.questions)) return [];
    return (node.config.questions as EditableApprovalQuestion[]).map((q, idx) => ({
      id: q?.id || `q-${idx + 1}`,
      title: typeof q?.title === "string" ? q.title : "",
      type: q?.type === "multiple" || q?.type === "text" ? q.type : "single",
      options: Array.isArray(q?.options) ? q.options : [],
      selected: q?.selected,
      allowCustom: q?.allowCustom,
      allowOther: q?.allowOther ?? allowOtherGlobal,
      required: q?.required ?? idx === 0,
    }));
  }, [node.config.questions, allowOtherGlobal]);

  const runtimeQuestions: readonly EditableApprovalQuestion[] = useMemo(() => {
    if (isWaitingApproval && stepRun?.approvalQuestions && stepRun.approvalQuestions.length > 0) {
      return stepRun.approvalQuestions;
    }
    if (approvalMode === "custom") {
      return configuredQuestions.length > 0 ? configuredQuestions : [getStarterQuestion(t)];
    }
    return [
      {
        id: "ai-preview-1",
        type: allowedTypes[0] ?? "single",
        title: t`Which expression direction matters most?`,
        options: [t`Minimal & refined`, t`Playful & lively`, t`Crisp & professional`],
        allowOther: true,
        required: true,
      },
      {
        id: "ai-preview-2",
        type: allowedTypes.includes("multiple") ? "multiple" : (allowedTypes[0] ?? "single"),
        title: t`Which audiences or channels should be prioritized?`,
        options: [t`Hero section`, t`Social media`, t`Internal deck`],
        allowOther: true,
        required: false,
      },
      {
        id: "ai-preview-3",
        type: allowedTypes.includes("text") ? "text" : (allowedTypes[0] ?? "single"),
        title: t`Any mandatory constraints or extra requirements?`,
        options: [t`Use current defaults`],
        allowOther: false,
        required: false,
      },
    ].slice(0, Math.min(3, maxQuestions));
  }, [
    isWaitingApproval,
    stepRun?.approvalQuestions,
    approvalMode,
    configuredQuestions,
    allowedTypes,
    maxQuestions,
    t,
  ]);

  useEffect(() => {
    if (runtimeQuestions.length === 0) return;
    const defaults: Record<string, string> = {};
    for (const q of runtimeQuestions) {
      if (q.selected) defaults[q.id] = q.selected;
      else if (q.options[0]) defaults[q.id] = q.options[0];
    }
    setAnswers((prev) => ({ ...defaults, ...prev }));
  }, [isWaitingApproval, stepRun?.startedAt, runtimeQuestions]);

  const saveQuestions = (next: EditableApprovalQuestion[]) => {
    onUpdateNode({
      config: {
        ...node.config,
        mode: "custom",
        questions: next,
      },
    });
  };

  const handleSwitchMode = (nextMode: "custom" | "ai") => {
    if (lockedView) return;
    if (nextMode === "custom" && configuredQuestions.length === 0) {
      onUpdateNode({
        config: {
          ...node.config,
          mode: "custom",
          questions: [getStarterQuestion(t)],
        },
      });
      return;
    }
    onUpdateNode({
      config: { ...node.config, mode: nextMode },
    });
  };

  const handleAddQuestion = () => {
    if (lockedView) return;
    const base = configuredQuestions.length > 0 ? configuredQuestions : [getStarterQuestion(t)];
    saveQuestions([
      ...base,
      {
        id: `q-${Date.now().toString(36)}`,
        type: "single",
        title: "",
        options: [],
        allowOther: true,
        required: false,
      },
    ]);
  };

  const handlePreviewSubmit = async () => {
    if (!isWaitingApproval) {
      if (!hasUpstreamInput) {
        toast.info(t`Connect an upstream input before running this confirmation step`);
        return;
      }
      onRunWorkflow();
      return;
    }
    setSubmittingApproval(true);
    try {
      const mergedMulti: Record<string, string[]> = {};
      for (const q of runtimeQuestions) {
        if (q.type === "multiple") {
          const base = [...(multiAnswers[q.id] ?? [])];
          const extra = otherTexts[q.id]?.trim();
          if (extra) base.push(extra);
          if (base.length > 0) mergedMulti[q.id] = base;
        }
      }
      await onSubmitApproval({
        answers,
        ...(Object.keys(mergedMulti).length > 0 ? { multiAnswers: mergedMulti } : {}),
        ...(customNote.trim() ? { customNote: customNote.trim() } : {}),
      });
    } finally {
      setSubmittingApproval(false);
    }
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "人工拍板" && node.subtitle !== "用户确认"
      ? node.subtitle
      : t`Canvas · Form Card (Approval)`;

  const customList = configuredQuestions.length > 0 ? configuredQuestions : [getStarterQuestion(t)];

  const cardRingClass = isWaitingApproval
    ? "border-foreground ring-[4px] ring-[#C7BEDB]/45 shadow-[0_14px_34px_rgba(20,21,24,0.12)]"
    : selected
      ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
      : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={confirmMenuOpen || previewOpen || isWaitingApproval ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {/* Floating Node Action Toolbar Above Card (Absolute Overlay) */}
      {selected && (
        <div
          role="toolbar"
          aria-label={t`Node actions`}
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? t`Unlock card editing` : t`Lock card`}
            aria-label={lockedView ? t`Unlock card editing` : t`Lock card`}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) setConfirmMenuOpen(false);
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-border" />
          <button
            type="button"
            title={t`Delete node`}
            aria-label={t`Delete node`}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/15 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Outside Eyebrow Header (Matches html (12).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-medium leading-[20px] tracking-[-0.07px] text-foreground">
            <ClipboardCheck className="size-3.5 shrink-0 text-muted-foreground" />
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onMouseDown={stopCanvasInteraction}
                onClick={stopCanvasInteraction}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(node.title);
                    setEditingTitle(false);
                  }
                }}
                className="nodrag w-28 rounded-md border border-input bg-card px-1.5 py-0.5 text-body-sm font-medium text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-foreground"
                title={t`Double-click to rename`}
              >
                {node.title}
              </button>
            )}
          </span>
          <span className="truncate rounded-full border border-border bg-card/90 px-3 py-1 text-label font-medium leading-[16px] tracking-[0.1px] text-muted-foreground">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">{statusBadge}</div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-card p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left Input Port (•) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
        />
        <Handle
          type="target"
          position={Position.Left}
          style={{
            right: "calc(100% + 12px)",
            left: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-success" : "bg-muted-foreground"
            }`}
          />
        </Handle>

        {/* Right Output Port (+) Outside Card — always mounted to keep ReactFlow edges intact */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
        />
        <Handle
          type="source"
          position={Position.Right}
          style={{
            left: "calc(100% + 12px)",
            right: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !text-muted-foreground !shadow-md transition-colors hover:!border-foreground hover:!text-foreground"
        >
          <Plus className="pointer-events-none size-3.5" />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-foreground/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />

        {/* Row 1: Confirm Mode Selector & Preview Toggle */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex items-center gap-1.5 ${confirmMenuOpen ? "z-30" : ""}`}
        >
          <div className="relative flex-1">
            <button
              type="button"
              disabled={lockedView}
              aria-expanded={confirmMenuOpen}
              onClick={() => {
                if (!lockedView) setConfirmMenuOpen((v) => !v);
              }}
              className="flex w-full items-center justify-between rounded-[14px] border border-border/80 bg-background px-3 py-2 text-body font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-75"
            >
              <span className="flex items-center gap-2">
                <MessageSquare className="size-3.5 text-muted-foreground" />
                <span>{confirmTypeDisplay}</span>
              </span>
              <ChevronDown className="size-3.5 text-faint-foreground" />
            </button>

            {confirmMenuOpen && (
              <div
                role="menu"
                aria-label={t`Select confirmation type`}
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute left-0 top-[calc(100%+4px)] z-[var(--z-popover,50)] flex w-full flex-col gap-0.5 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
              >
                {CONFIRM_MODES.map((modeOpt) => {
                  const active = confirmType === modeOpt.value;
                  return (
                    <button
                      key={modeOpt.value}
                      type="button"
                      onClick={() => {
                        onUpdateNode({
                          config: { ...node.config, confirmType: modeOpt.value },
                        });
                        setConfirmMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted ${
                        active ? "bg-muted font-medium" : ""
                      }`}
                    >
                      <span>{i18n._(modeOpt.label)}</span>
                      {active && <Check className="size-3.5 text-foreground" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-body-sm font-medium transition-colors duration-120 ${
              previewOpen
                ? "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover"
                : "border border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            <Eye className="size-3.5" />
            <span>{previewOpen ? t`Hide preview` : t`Preview`}</span>
          </button>
        </div>

        {/* Row 2: Segmented Tab Switcher */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag grid grid-cols-2 gap-1 rounded-xl bg-muted p-1"
        >
          <button
            type="button"
            onClick={() => handleSwitchMode("custom")}
            className={`rounded-lg py-1.5 text-body-sm font-medium transition-colors duration-120 ${
              approvalMode === "custom"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t`Custom questions`}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMode("ai")}
            className={`rounded-lg py-1.5 text-body-sm font-medium transition-colors duration-120 ${
              approvalMode === "ai"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t`AI generated`}
          </button>
        </div>

        {/* Tab 1: 自定义题目 */}
        {approvalMode === "custom" ? (
          <div onMouseDown={stopCanvasInteraction} className="nodrag flex flex-col gap-2">
            {customList.map((q, idx) => {
              const qType = q.type || "single";
              const isText = qType === "text";
              const optionsValue = optionsDraftById[q.id] ?? q.options.join(" / ");
              return (
                <div
                  key={q.id}
                  className="flex flex-col gap-2 rounded-[16px] border border-border/80 bg-background p-3"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <span className="flex size-5 items-center justify-center rounded-full border border-border bg-card font-mono text-caption text-foreground">
                        {idx + 1}
                      </span>
                      {QUESTION_TYPES.map((qt) => {
                        const active = qType === qt.id;
                        return (
                          <button
                            key={qt.id}
                            type="button"
                            disabled={lockedView}
                            onClick={() => {
                              const next = customList.map((item, qIdx) =>
                                qIdx === idx ? { ...item, type: qt.id } : item,
                              );
                              saveQuestions(next);
                            }}
                            className={`rounded-[8px] px-2 py-1 text-label font-medium transition-colors ${
                              active
                                ? "bg-card text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {i18n._(qt.label)}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={lockedView}
                        onClick={() => {
                          const draftedOptions = [
                            t`Minimal & refined`,
                            t`Playful & lively`,
                            t`Crisp & professional`,
                          ];
                          setOptionsDraftById((prev) => ({
                            ...prev,
                            [q.id]: draftedOptions.join(" / "),
                          }));
                          const next = customList.map((item, qIdx) =>
                            qIdx === idx
                              ? {
                                  ...item,
                                  title: t`Which visual direction matters most?`,
                                  options: draftedOptions,
                                }
                              : item,
                          );
                          saveQuestions(next);
                        }}
                        className="inline-flex items-center gap-1 rounded-[8px] border border-border bg-card px-2 py-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
                      >
                        <Sparkles className="size-3" />
                        <span>{t`AI Draft`}</span>
                      </button>
                      {customList.length > 1 && !lockedView && (
                        <button
                          type="button"
                          aria-label={t`Delete question`}
                          onClick={() =>
                            saveQuestions(customList.filter((_, qIdx) => qIdx !== idx))
                          }
                          className="text-faint-foreground hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <input
                    type="text"
                    disabled={lockedView}
                    value={q.title}
                    onChange={(e) => {
                      const next = customList.map((item, qIdx) =>
                        qIdx === idx ? { ...item, title: e.target.value } : item,
                      );
                      saveQuestions(next);
                    }}
                    placeholder={t`Enter question title (e.g., Who is the target audience?)...`}
                    className="w-full rounded-[10px] border border-input bg-card px-2.5 py-1.5 text-body-sm text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none disabled:opacity-75"
                  />

                  {!isText && (
                    <input
                      type="text"
                      disabled={lockedView}
                      value={optionsValue}
                      onChange={(e) => {
                        const rawText = e.target.value;
                        setOptionsDraftById((prev) => ({ ...prev, [q.id]: rawText }));
                        const next = customList.map((item, qIdx) =>
                          qIdx === idx ? { ...item, options: parseOptionsText(rawText) } : item,
                        );
                        saveQuestions(next);
                      }}
                      placeholder={t`Separate options with / (e.g., Minimal / Tech / Warm)...`}
                      className="w-full rounded-[10px] border border-input bg-card px-2.5 py-1.5 text-label text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none disabled:opacity-75"
                    />
                  )}

                  <div className="flex items-center gap-4 pt-0.5 text-label text-foreground">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <Checkbox
                        disabled={lockedView}
                        checked={q.required !== false}
                        onCheckedChange={(checked) => {
                          const next = customList.map((item, qIdx) =>
                            qIdx === idx ? { ...item, required: Boolean(checked) } : item,
                          );
                          saveQuestions(next);
                        }}
                      />
                      <span>{t`Required`}</span>
                    </label>

                    {!isText && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <Checkbox
                          disabled={lockedView}
                          checked={q.allowOther !== false}
                          onCheckedChange={(checked) => {
                            const next = customList.map((item, qIdx) =>
                              qIdx === idx ? { ...item, allowOther: Boolean(checked) } : item,
                            );
                            saveQuestions(next);
                          }}
                        />
                        <span>{t`Allow "Other" custom input`}</span>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              disabled={lockedView}
              onClick={handleAddQuestion}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-foreground/25 py-2 text-body-sm font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-60"
            >
              <Plus className="size-3.5" />
              <span>{t`Add question`}</span>
            </button>
          </div>
        ) : (
          /* Tab 2: AI generated */
          <div
            onMouseDown={stopCanvasInteraction}
            className="nodrag flex flex-col gap-3 rounded-[16px] border border-border/80 bg-background p-3"
          >
            <textarea
              rows={3}
              disabled={lockedView}
              aria-label={t`AI question prompt`}
              value={questionPrompt}
              onChange={(e) =>
                onUpdateNode({
                  config: { ...node.config, questionPrompt: e.target.value },
                })
              }
              placeholder={t`Tell AI what boundaries to clarify (e.g., audience, style tone, output specs)...`}
              className="w-full resize-none rounded-[12px] border border-input bg-card p-2.5 text-label leading-[18px] text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none disabled:opacity-75"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-label text-muted-foreground">{t`Max questions`}</span>
              <div className="flex items-center gap-1">
                {MAX_Q_COUNTS.map((cnt) => {
                  const active = maxQuestions === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      disabled={lockedView}
                      onClick={() =>
                        onUpdateNode({
                          config: { ...node.config, maxQuestions: cnt },
                        })
                      }
                      className={`flex size-7 items-center justify-center rounded-[10px] font-mono text-label transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-card text-foreground hover:bg-muted"
                      }`}
                    >
                      {cnt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-label text-muted-foreground">{t`Allowed types`}</span>
              <div className="flex items-center gap-1">
                {QUESTION_TYPES.map((qt) => {
                  const active = allowedTypes.includes(qt.id);
                  return (
                    <button
                      key={qt.id}
                      type="button"
                      disabled={lockedView}
                      onClick={() => {
                        const nextTypes = active
                          ? allowedTypes.filter((item) => item !== qt.id)
                          : [...allowedTypes, qt.id];
                        onUpdateNode({
                          config: {
                            ...node.config,
                            allowedTypes: nextTypes.length > 0 ? nextTypes : ["single"],
                          },
                        });
                      }}
                      className={`rounded-lg px-2.5 py-1 text-label font-medium transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {i18n._(qt.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-label text-muted-foreground">
                {t`Allow "Other" custom input`}
              </span>
              <button
                type="button"
                disabled={lockedView}
                onClick={() =>
                  onUpdateNode({
                    config: { ...node.config, allowOther: !allowOtherGlobal },
                  })
                }
                className={`rounded-lg px-2.5 py-1 text-label font-medium transition-colors ${
                  allowOtherGlobal
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {allowOtherGlobal ? t`On` : t`Off`}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-label text-muted-foreground">{t`Display surface`}</span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "both", label: t`Chat + Canvas` },
                    { id: "canvas", label: t`Canvas only` },
                    { id: "chat", label: t`Chat only` },
                  ] as const
                ).map((item) => {
                  const active = surface === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={lockedView}
                      onClick={() =>
                        onUpdateNode({
                          config: { ...node.config, surface: item.id },
                        })
                      }
                      className={`rounded-lg px-2 py-1 text-label font-medium transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Unconnected Warning Banner */}
        {!hasUpstreamInput && (
          <div className="flex items-center gap-2 rounded-[14px] border border-[#C47000]/30 bg-[#F0B699]/25 px-3 py-2 text-label text-foreground">
            <AlertCircle className="size-4 shrink-0 text-warning" />
            <span>{t`Connect an upstream input before running this step.`}</span>
          </div>
        )}

        {/* Right-Side Live Ask Me Preview / Active Gate Drawer */}
        {(previewOpen || isWaitingApproval) && (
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
                  onClick={() => setPreviewOpen(false)}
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
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder={t`Type your reply here...`}
                        className="w-full resize-none rounded-[12px] border border-input bg-card p-2 text-label text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                      />
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-1.5">
                          {opts.map((opt) => {
                            const isPicked =
                              qType === "multiple"
                                ? pickedMulti.includes(opt)
                                : answers[q.id] === opt;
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
                                  } ${
                                    isPicked ? "border-primary bg-primary" : "border-border bg-card"
                                  }`}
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
                              if (qType !== "multiple" && val.trim()) {
                                setAnswers((prev) => ({ ...prev, [q.id]: val.trim() }));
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
                  className="rounded-full bg-muted py-2 text-body-sm font-medium text-foreground transition-colors hover:bg-[#C7BEDB]/50 disabled:opacity-50"
                >
                  {t`Reject & regenerate`}
                </button>
              )}

              <button
                type="button"
                disabled={submittingApproval || (!isWaitingApproval && isRunningWorkflow)}
                onClick={() => void handlePreviewSubmit()}
                className="rounded-full bg-primary py-2 text-body-sm font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover disabled:opacity-50"
              >
                {submittingApproval ? t`Submitting...` : t`Submit & continue`}
              </button>
            </div>
          </aside>
        )}
      </article>
    </div>
  );
}
