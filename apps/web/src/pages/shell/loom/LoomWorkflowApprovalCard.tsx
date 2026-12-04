import { Handle, Position } from "@loom/canvas-workbench";
import type {
  LoomWorkflowApprovalQuestion,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@loom/contracts/workflow-graph";
import { toast } from "@opendesignbot/ui-web";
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
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

type EditableApprovalQuestion = LoomWorkflowApprovalQuestion & {
  required?: boolean | undefined;
};

const CONFIRM_MODES = ["确认需求", "方案拍板", "风险审批"] as const;
const QUESTION_TYPES: ReadonlyArray<{ id: "single" | "multiple" | "text"; label: string }> = [
  { id: "single", label: "单选" },
  { id: "multiple", label: "多选" },
  { id: "text", label: "文本" },
];
const MAX_Q_COUNTS = [1, 2, 3, 4, 5] as const;

const STARTER_QUESTION: EditableApprovalQuestion = {
  id: "q1",
  type: "single",
  title: "目标受众是谁？",
  options: ["企业客户", "个人创作者", "内部团队"],
  allowOther: true,
  required: true,
};

function parseOptionsText(raw: string): string[] {
  return raw
    .split(/[\/、]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface LoomWorkflowApprovalCardProps {
  node: LoomWorkflowNode;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: { title?: string; subtitle?: string; config?: Record<string, unknown> }) => void;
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
    CONFIRM_MODES.includes(node.config.confirmType as (typeof CONFIRM_MODES)[number])
      ? node.config.confirmType
      : "确认需求";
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
      return configuredQuestions.length > 0 ? configuredQuestions : [STARTER_QUESTION];
    }
    return [
      {
        id: "ai-preview-1",
        type: allowedTypes[0] ?? "single",
        title: "最看重哪一类表达方向？",
        options: ["克制高级", "轻快活泼", "专业干练"],
        allowOther: true,
        required: true,
      },
      {
        id: "ai-preview-2",
        type: allowedTypes.includes("multiple") ? "multiple" : (allowedTypes[0] ?? "single"),
        title: "希望重点覆盖哪些受众或渠道？",
        options: ["官网首屏", "社媒传播", "内部提案"],
        allowOther: true,
        required: false,
      },
      {
        id: "ai-preview-3",
        type: allowedTypes.includes("text") ? "text" : (allowedTypes[0] ?? "single"),
        title: "还有哪些必须遵守的约束或补充要求？",
        options: ["按当前默认执行"],
        allowOther: false,
        required: false,
      },
    ].slice(0, Math.min(3, maxQuestions));
  }, [isWaitingApproval, stepRun?.approvalQuestions, approvalMode, configuredQuestions, allowedTypes, maxQuestions]);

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
          questions: [{ ...STARTER_QUESTION }],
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
    const base = configuredQuestions.length > 0 ? configuredQuestions : [{ ...STARTER_QUESTION }];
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
        toast.info("连接一个输入后即可运行人工确认节点");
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
      : "画布 · 表单卡(确认)";

  const customList =
    configuredQuestions.length > 0 ? configuredQuestions : [STARTER_QUESTION];

  const cardRingClass = isWaitingApproval
    ? "border-[#141518] ring-[4px] ring-[#C7BEDB]/45 shadow-[0_14px_34px_rgba(20,21,24,0.12)]"
    : selected
      ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
      : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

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
          aria-label="节点操作"
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[#E6E7EB] bg-white/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            aria-label={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) setConfirmMenuOpen(false);
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-[#EFEFF2] text-[#141518]"
                : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-[#E6E7EB]" />
          <button
            type="button"
            title="删除节点"
            aria-label="删除节点"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#FFDAD6] hover:text-[#93000A]"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Outside Eyebrow Header (Matches html (12).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium leading-[20px] tracking-[-0.07px] text-[#141518]">
            <ClipboardCheck className="size-3.5 shrink-0 text-[#5B5E66]" />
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
                className="nodrag w-28 rounded-md border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[13px] font-medium text-[#141518] outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-black"
                title="双击重命名"
              >
                {node.title}
              </button>
            )}
          </span>
          <span className="truncate rounded-full border border-[#E6E7EB] bg-white/90 px-3 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">
          {statusBadge}
        </div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-white p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left Input Port (•) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-[#2E9E5B]" : "bg-[#5B5E66]"
            }`}
          />
        </Handle>

        {/* Right Output Port (+) Outside Card — always mounted to keep ReactFlow edges intact */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !text-[#5B5E66] !shadow-md transition-colors hover:!border-[#141518] hover:!text-[#141518]"
        >
          <Plus className="pointer-events-none size-3.5" />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-[#141518]/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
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
              className="flex w-full items-center justify-between rounded-[14px] border border-[#E6E7EB]/80 bg-[#F5F5F7] px-3 py-2 text-[13.5px] font-semibold text-[#141518] transition-colors hover:bg-[#EFEFF2] disabled:opacity-75"
            >
              <span className="flex items-center gap-2">
                <MessageSquare className="size-3.5 text-[#5B5E66]" />
                <span>{confirmType}</span>
              </span>
              <ChevronDown className="size-3.5 text-[#8E929B]" />
            </button>

            {confirmMenuOpen && (
              <div
                role="menu"
                aria-label="选择确认类型"
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute left-0 top-[calc(100%+4px)] z-50 flex w-full flex-col gap-0.5 rounded-[14px] border border-[#E6E7EB] bg-white/95 p-1 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-2xl"
              >
                {CONFIRM_MODES.map((modeLabel) => {
                  const active = confirmType === modeLabel;
                  return (
                    <button
                      key={modeLabel}
                      type="button"
                      onClick={() => {
                        onUpdateNode({
                          config: { ...node.config, confirmType: modeLabel },
                        });
                        setConfirmMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-[#141518] transition-colors hover:bg-[#EFEFF2] ${
                        active ? "bg-[#EFEFF2] font-medium" : ""
                      }`}
                    >
                      <span>{modeLabel}</span>
                      {active && <Check className="size-3.5 text-[#141518]" />}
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
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-[14px] px-3 py-2 text-[12.5px] font-medium transition-colors duration-120 ${
              previewOpen
                ? "bg-[#141518] text-white shadow-xs hover:bg-[#26282E]"
                : "border border-[#E6E7EB] bg-white text-[#141518] hover:bg-[#EFEFF2]"
            }`}
          >
            <Eye className="size-3.5" />
            <span>{previewOpen ? "收起预览" : "预览"}</span>
          </button>
        </div>

        {/* Row 2: Segmented Tab Switcher (自定义题目 / AI 自动出题) */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag grid grid-cols-2 gap-1 rounded-[14px] bg-[#EFEFF2] p-1"
        >
          <button
            type="button"
            onClick={() => handleSwitchMode("custom")}
            className={`rounded-[10px] py-1.5 text-[12.5px] font-medium transition-colors duration-120 ${
              approvalMode === "custom"
                ? "bg-white text-[#141518] shadow-xs"
                : "text-[#5B5E66] hover:text-[#141518]"
            }`}
          >
            自定义题目
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMode("ai")}
            className={`rounded-[10px] py-1.5 text-[12.5px] font-medium transition-colors duration-120 ${
              approvalMode === "ai"
                ? "bg-white text-[#141518] shadow-xs"
                : "text-[#5B5E66] hover:text-[#141518]"
            }`}
          >
            AI 自动出题
          </button>
        </div>

        {/* Tab 1: 自定义题目 */}
        {approvalMode === "custom" ? (
          <div onMouseDown={stopCanvasInteraction} className="nodrag flex flex-col gap-2">
            {customList.map((q, idx) => {
              const qType = q.type || "single";
              const isText = qType === "text";
              const optionsValue =
                optionsDraftById[q.id] ?? q.options.join(" / ");
              return (
                <div
                  key={q.id}
                  className="flex flex-col gap-2 rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] p-3"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <span className="flex size-5 items-center justify-center rounded-full border border-[#E6E7EB] bg-white font-mono text-[11px] text-[#141518]">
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
                            className={`rounded-[8px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
                              active
                                ? "bg-white text-[#141518] shadow-xs"
                                : "text-[#5B5E66] hover:text-[#141518]"
                            }`}
                          >
                            {qt.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={lockedView}
                        onClick={() => {
                          const draftedOptions = ["克制高级", "轻快活泼", "专业干练"];
                          setOptionsDraftById((prev) => ({
                            ...prev,
                            [q.id]: draftedOptions.join(" / "),
                          }));
                          const next = customList.map((item, qIdx) =>
                            qIdx === idx
                              ? {
                                  ...item,
                                  title: "最看重哪一类视觉表达方向？",
                                  options: draftedOptions,
                                }
                              : item,
                          );
                          saveQuestions(next);
                        }}
                        className="inline-flex items-center gap-1 rounded-[8px] border border-[#E6E7EB] bg-white px-2 py-1 text-[11.5px] font-medium text-[#5B5E66] transition-colors hover:text-[#141518] disabled:opacity-60"
                      >
                        <Sparkles className="size-3" />
                        <span>AI 拟题</span>
                      </button>
                      {customList.length > 1 && !lockedView && (
                        <button
                          type="button"
                          aria-label="删除问题"
                          onClick={() =>
                            saveQuestions(customList.filter((_, qIdx) => qIdx !== idx))
                          }
                          className="text-[#8E929B] hover:text-[#141518]"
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
                    placeholder="输入问题标题（如：目标受众是谁？）..."
                    className="w-full rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5 text-[13px] text-[#141518] placeholder:text-[#8E929B] focus:border-[#8E929B] focus:outline-none disabled:opacity-75"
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
                          qIdx === idx
                            ? { ...item, options: parseOptionsText(rawText) }
                            : item,
                        );
                        saveQuestions(next);
                      }}
                      placeholder="选项用 / 分隔（如：极简 / 科技感 / 温暖叙事）"
                      className="w-full rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5 text-[12px] text-[#141518] placeholder:text-[#8E929B] focus:border-[#8E929B] focus:outline-none disabled:opacity-75"
                    />
                  )}

                  <div className="flex items-center gap-4 pt-0.5 text-[12px] text-[#141518]">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        disabled={lockedView}
                        checked={q.required !== false}
                        onChange={(e) => {
                          const next = customList.map((item, qIdx) =>
                            qIdx === idx ? { ...item, required: e.target.checked } : item,
                          );
                          saveQuestions(next);
                        }}
                        className="size-3.5 rounded border-[#8E929B] accent-[#141518]"
                      />
                      <span>必填</span>
                    </label>

                    {!isText && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          disabled={lockedView}
                          checked={q.allowOther !== false}
                          onChange={(e) => {
                            const next = customList.map((item, qIdx) =>
                              qIdx === idx ? { ...item, allowOther: e.target.checked } : item,
                            );
                            saveQuestions(next);
                          }}
                          className="size-3.5 rounded border-[#8E929B] accent-[#141518]"
                        />
                        <span>允许“其他”手填</span>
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
              className="flex w-full items-center justify-center gap-1.5 rounded-[14px] border border-dashed border-[#8E929B]/60 py-2 text-[12.5px] font-medium text-[#5B5E66] transition-colors hover:border-[#8E929B] hover:text-[#141518] disabled:opacity-60"
            >
              <Plus className="size-3.5" />
              <span>添加问题</span>
            </button>
          </div>
        ) : (
          /* Tab 2: AI 自动出题 */
          <div
            onMouseDown={stopCanvasInteraction}
            className="nodrag flex flex-col gap-3 rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] p-3"
          >
            <textarea
              rows={3}
              disabled={lockedView}
              aria-label="AI 出题引导"
              value={questionPrompt}
              onChange={(e) =>
                onUpdateNode({
                  config: { ...node.config, questionPrompt: e.target.value },
                })
              }
              placeholder="告诉 AI 应该围绕哪些边界追问（例如：目标人群、风格调性、输出规格）..."
              className="w-full resize-none rounded-[12px] border border-[#E6E7EB] bg-white p-2.5 text-[12px] leading-[18px] text-[#141518] placeholder:text-[#8E929B] focus:border-[#8E929B] focus:outline-none disabled:opacity-75"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#5B5E66]">最多题数</span>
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
                      className={`flex size-7 items-center justify-center rounded-[10px] font-mono text-[12px] transition-colors ${
                        active
                          ? "bg-[#141518] text-white"
                          : "border border-[#E6E7EB] bg-white text-[#141518] hover:bg-[#EFEFF2]"
                      }`}
                    >
                      {cnt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#5B5E66]">允许题型</span>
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
                          ? allowedTypes.filter((t) => t !== qt.id)
                          : [...allowedTypes, qt.id];
                        onUpdateNode({
                          config: {
                            ...node.config,
                            allowedTypes: nextTypes.length > 0 ? nextTypes : ["single"],
                          },
                        });
                      }}
                      className={`rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                        active
                          ? "bg-[#141518] text-white"
                          : "border border-[#E6E7EB] bg-white text-[#5B5E66] hover:text-[#141518]"
                      }`}
                    >
                      {qt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#5B5E66]">允许“其他”手填</span>
              <button
                type="button"
                disabled={lockedView}
                onClick={() =>
                  onUpdateNode({
                    config: { ...node.config, allowOther: !allowOtherGlobal },
                  })
                }
                className={`rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  allowOtherGlobal
                    ? "bg-[#141518] text-white"
                    : "border border-[#E6E7EB] bg-white text-[#5B5E66] hover:text-[#141518]"
                }`}
              >
                {allowOtherGlobal ? "已开启" : "已关闭"}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#5B5E66]">呈现位置</span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "both", label: "对话+画布" },
                    { id: "canvas", label: "仅画布" },
                    { id: "chat", label: "仅对话" },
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
                      className={`rounded-[10px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
                        active
                          ? "bg-[#141518] text-white"
                          : "border border-[#E6E7EB] bg-white text-[#5B5E66] hover:text-[#141518]"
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
          <div className="flex items-center gap-2 rounded-[14px] border border-[#C47000]/30 bg-[#F0B699]/25 px-3 py-2 text-[12px] text-[#141518]">
            <AlertCircle className="size-4 shrink-0 text-[#C47000]" />
            <span>连接一个输入后才能运行该步骤。</span>
          </div>
        )}

        {/* Right-Side Live Ask Me Preview / Active Gate Drawer (Top-Aligned to Outer White Card) */}
        {(previewOpen || isWaitingApproval) && (
          <aside
            aria-label="Ask Me 实时预览"
            onMouseDown={stopCanvasInteraction}
            className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-96 flex-col gap-3 rounded-[24px] border border-[#E6E7EB] bg-white/95 p-4 shadow-2xl backdrop-blur-2xl"
          >
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-[17px] font-semibold leading-[24px] tracking-[-0.24px] text-[#141518]">
                {approvalMode === "ai" && !isWaitingApproval
                  ? `请${confirmType}（最多 ${maxQuestions} 题）`
                  : `请${confirmType}（${runtimeQuestions.length} 题）`}
              </h3>
              <p className="text-[12px] text-[#5B5E66]">
                {isWaitingApproval
                  ? "等待拍板 · 提交后自动恢复后续节点"
                  : "实时预览 · 与运行态共用同一套 Ask Me 卡片"}
              </p>
            </div>
            {!isWaitingApproval && (
              <button
                type="button"
                aria-label="关闭预览"
                onClick={() => setPreviewOpen(false)}
                className="flex size-6 items-center justify-center rounded-full text-[#8E929B] hover:bg-[#EFEFF2] hover:text-[#141518]"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div className="flex max-h-[380px] flex-col gap-3 overflow-y-auto pr-0.5">
            {runtimeQuestions.map((q, idx) => {
              const qType = q.type || "single";
              const opts =
                q.options.length > 0 ? [...q.options] : ["选项 A", "选项 B", "选项 C"];
              const qAllowOther = q.allowOther ?? allowOtherGlobal;
              const pickedMulti = multiAnswers[q.id] ?? [];
              return (
                <div key={q.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#141518]">
                      {idx + 1}&nbsp;&nbsp;{q.title || `未命名问题 ${idx + 1}`}{" "}
                      {q.required !== false && <span className="text-[#BA1A1A]">*</span>}
                    </span>
                    {qType === "multiple" && (
                      <span className="shrink-0 text-[11.5px] text-[#5B5E66]">多选</span>
                    )}
                  </div>

                  {qType === "text" ? (
                    <textarea
                      rows={2}
                      value={answers[q.id] ?? ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      placeholder="在这里填写回复..."
                      className="w-full resize-none rounded-[12px] border border-[#E6E7EB] bg-white p-2 text-[12px] text-[#141518] placeholder:text-[#8E929B] focus:border-[#8E929B] focus:outline-none"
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
                              className={`inline-flex items-center gap-1.5 rounded-[12px] border px-2.5 py-1.5 text-[12px] transition-colors ${
                                isPicked
                                  ? "border-[#141518] bg-[#F4F2F7] font-medium text-[#141518]"
                                  : "border-[#E6E7EB] bg-white text-[#141518] hover:border-[#8E929B]"
                              }`}
                            >
                              <span
                                className={`flex size-3.5 items-center justify-center border ${
                                  qType === "multiple" ? "rounded-[4px]" : "rounded-full"
                                } ${
                                  isPicked
                                    ? "border-[#141518] bg-[#141518]"
                                    : "border-[#8E929B] bg-white"
                                }`}
                              >
                                {isPicked && <span className="size-1.5 rounded-full bg-white" />}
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
                          placeholder="其他（手动补充说明）..."
                          className="rounded-[10px] border border-[#E6E7EB] bg-[#F5F5F7] px-2.5 py-1.5 text-[12px] text-[#141518] placeholder:text-[#8E929B] focus:bg-white focus:outline-none"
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
              placeholder="补充拍板说明或打回修改意见（可选）..."
              className="rounded-[12px] border border-[#E6E7EB] bg-[#F5F5F7] px-3 py-2 text-[12px] text-[#141518] placeholder:text-[#8E929B] focus:bg-white focus:outline-none"
            />
          )}

          <div className={`grid gap-2 pt-1 ${isWaitingApproval ? "grid-cols-3" : "grid-cols-2"}`}>
            <button
              type="button"
              disabled={submittingApproval}
              onClick={async () => {
                if (!isWaitingApproval) {
                  toast.info("将在工作流运行至该节点时跳过人工确认");
                  return;
                }
                setSubmittingApproval(true);
                try {
                  await onSubmitApproval({ skipped: true });
                } finally {
                  setSubmittingApproval(false);
                }
              }}
              className="rounded-full bg-[#EFEFF2] py-2 text-[13px] font-medium text-[#141518] transition-colors hover:bg-[#E6E7EB] disabled:opacity-50"
            >
              跳过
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
                className="rounded-full bg-[#F4F2F7] py-2 text-[13px] font-medium text-[#141518] transition-colors hover:bg-[#C7BEDB]/50 disabled:opacity-50"
              >
                打回重生成
              </button>
            )}

            <button
              type="button"
              disabled={submittingApproval || (!isWaitingApproval && isRunningWorkflow)}
              onClick={() => void handlePreviewSubmit()}
              className="rounded-full bg-[#141518] py-2 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#26282E] disabled:opacity-50"
            >
              {submittingApproval ? "提交中..." : "提交并继续"}
            </button>
          </div>
          </aside>
        )}
      </article>
    </div>
  );
}
