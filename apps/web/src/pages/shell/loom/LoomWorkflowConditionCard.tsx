import { Handle, Position, useUpdateNodeInternals } from "@loom/canvas-workbench";
import type { LoomWorkflowNode, LoomWorkflowStepRun } from "@loom/contracts/workflow-graph";
import type { ConnectedModelChoice } from "@opendesignbot/core";
import {
  CircleAlert as AlertCircle,
  Check,
  ChevronDown,
  GitBranch,
  Loader2,
  Lock,
  Play,
  Plus,
  Sparkles,
  Trash2,
  LockOpen as Unlock,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ModelMarkIcon } from "../../../components/models/ModelMarkIcon";
import {
  LoomWorkflowModelPopover,
  resolveWorkflowModelDisplay,
} from "./LoomWorkflowModelPopover";

export interface ConditionRouteItem {
  id: string;
  label: string;
  condition?: string;
}

export const DEFAULT_CONDITION_ROUTES: readonly ConditionRouteItem[] = [
  { id: "yes", label: "是", condition: "" },
  { id: "no", label: "否", condition: "" },
];

const REASONING_LABELS: ReadonlyArray<{
  id: "low" | "medium" | "high";
  label: string;
  desc: string;
}> = [
  { id: "low", label: "低", desc: "快速判断" },
  { id: "medium", label: "中", desc: "均衡推理" },
  { id: "high", label: "高", desc: "深度校验" },
];
const LOOP_CYCLE = [1, 2, 3, 5] as const;

export function normalizeConditionRoutes(raw: unknown): ConditionRouteItem[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_CONDITION_ROUTES.map((item) => ({ ...item }));
  }
  const parsed = raw
    .filter(
      (item): item is { id?: unknown; label?: unknown; condition?: unknown } =>
        Boolean(item && typeof item === "object"),
    )
    .map((item, idx) => {
      const fallback = DEFAULT_CONDITION_ROUTES[idx];
      const id =
        typeof item.id === "string" && item.id.trim().length > 0
          ? item.id.trim()
          : fallback?.id ?? `route-${idx + 1}`;
      const label =
        typeof item.label === "string" && item.label.trim().length > 0
          ? item.label
          : fallback?.label ?? `条件 ${idx + 1}`;
      const condition = typeof item.condition === "string" ? item.condition : "";
      return { id, label, condition };
    });
  return parsed.length >= 2 ? parsed : DEFAULT_CONDITION_ROUTES.map((item) => ({ ...item }));
}

function resolveReasoningIndex(raw: unknown): number {
  if (raw === "low" || raw === "低") return 0;
  if (raw === "high" || raw === "高") return 2;
  return 1;
}

export interface LoomWorkflowConditionCardProps {
  node: LoomWorkflowNode;
  connectedModels?: readonly ConnectedModelChoice[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: { title?: string; subtitle?: string; config?: Record<string, unknown> }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  statusBadge?: ReactNode;
}

export function LoomWorkflowConditionCard({
  node,
  connectedModels = [],
  stepRun,
  selected,
  hasUpstreamInput,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  statusBadge,
}: LoomWorkflowConditionCardProps) {
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const updateNodeInternals = useUpdateNodeInternals();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [lockedView, setLockedView] = useState(false);
  const [openPopover, setOpenPopover] = useState<"model" | "reasoning" | "loop" | null>(null);
  const [showUnconnectedWarn, setShowUnconnectedWarn] = useState(false);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (hasUpstreamInput) {
      setShowUnconnectedWarn(false);
    }
  }, [hasUpstreamInput]);

  useEffect(() => {
    if (!openPopover) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openPopover]);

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

  const routes = useMemo(() => normalizeConditionRoutes(node.config.routes), [node.config.routes]);
  const routeSignature = routes.map((r) => r.id).join("|");

  useEffect(() => {
    updateNodeInternals(node.id);
  }, [node.id, routeSignature, updateNodeInternals]);

  const ruleText = typeof node.config.rule === "string" ? node.config.rule : "";
  const activeModelKey =
    typeof node.config.model === "string" ? node.config.model.trim() : "";
  const modelDisplay = useMemo(
    () => resolveWorkflowModelDisplay(connectedModels, activeModelKey),
    [connectedModels, activeModelKey],
  );
  const activeModelLabel = modelDisplay.label || "默认模型";
  const reasoningIdx = resolveReasoningIndex(node.config.reasoning);
  const reasoningEntry = REASONING_LABELS[reasoningIdx]!;
  const maxLoops =
    typeof node.config.maxLoops === "number" && LOOP_CYCLE.includes(node.config.maxLoops as (typeof LOOP_CYCLE)[number])
      ? node.config.maxLoops
      : 2;

  const updateRoutes = (nextRoutes: ConditionRouteItem[]) => {
    onUpdateNode({
      config: {
        ...node.config,
        routes: nextRoutes,
      },
    });
  };

  const handleAddRoute = () => {
    if (lockedView) return;
    const existingIds = new Set(routes.map((r) => r.id));
    let seq = routes.length + 1;
    let nextId = `route-${seq}`;
    while (existingIds.has(nextId)) {
      seq += 1;
      nextId = `route-${seq}`;
    }
    updateRoutes([
      ...routes,
      { id: nextId, label: `条件 ${routes.length + 1}`, condition: "" },
    ]);
  };

  const handleRemoveRoute = (idx: number) => {
    if (lockedView || idx < 2 || routes.length <= 2) return;
    updateRoutes(routes.filter((_, rIdx) => rIdx !== idx));
  };

  const handleRunClick = () => {
    if (!hasUpstreamInput) {
      setShowUnconnectedWarn(true);
      return;
    }
    setShowUnconnectedWarn(false);
    if (stepRun) onRerunStep();
    else onRunWorkflow();
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "条件分流" && node.subtitle !== "分支判断"
      ? node.subtitle
      : "画布 · 表单卡(分流)";

  const cardRingClass = selected
    ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={openPopover !== null ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {/* Floating Node Action Toolbar Above Card (Matches html (6).html) */}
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
                if (next) setOpenPopover(null);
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

      {/* Outside Eyebrow Header (Matches html (6).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium leading-[20px] tracking-[-0.07px] text-[#141518]">
            <GitBranch className="size-3.5 shrink-0 text-[#5B5E66]" />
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

        <div className="nodrag flex shrink-0 items-center gap-1.5">
          {statusBadge}
          <span
            className="inline-flex items-center gap-1 rounded-full border border-[#E6E7EB] bg-white/85 px-2.5 py-0.5 text-[11px] font-medium leading-[16px] text-[#5B5E66]"
            title="上游输入状态"
          >
            <span
              className={`size-1.5 rounded-full ${
                hasUpstreamInput ? "bg-[#2E9E5B]" : "bg-[#8E929B]"
              }`}
            />
            <span>{hasUpstreamInput ? "已接上游" : "未接上游"}</span>
          </span>
        </div>
      </div>

      {/* Outer White Node Card */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-white p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left-Side Input Port (•) Outside Card */}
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
              hasUpstreamInput ? "bg-[#2E9E5B]" : "bg-[#8E929B]"
            }`}
          />
        </Handle>

        {/* SECTION 1: Criteria Textarea & Model Controls */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col gap-3 rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] p-3 ${
            openPopover !== null ? "z-30" : ""
          }`}
        >
          <textarea
            rows={3}
            disabled={lockedView}
            value={ruleText}
            onChange={(e) => {
              onUpdateNode({ config: { ...node.config, rule: e.target.value } });
            }}
            placeholder="判断标准：例如，如果文案符合极简轻奢风且预算合理则通过，否则走否..."
            className="w-full resize-none bg-transparent text-[13px] leading-[1.6] text-[#141518] placeholder:text-[#8E929B] focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
          />

          {/* Bottom Controls Bar inside Criteria Box */}
          <div className="flex items-center justify-between gap-2 pt-1">
            {/* Model Dropdown + Reasoning Dropdown */}
            <div className="flex items-center gap-1.5">
              {/* Model Control */}
              <div className="relative">
                <button
                  type="button"
                  disabled={lockedView}
                  aria-expanded={openPopover === "model"}
                  onClick={() => {
                    if (lockedView) return;
                    setOpenPopover((v) => (v === "model" ? null : "model"));
                  }}
                  className="flex h-7 max-w-[132px] items-center gap-1.5 rounded-full border border-[#E6E7EB] bg-white px-2.5 text-[12px] font-medium text-[#141518] shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-[#EFEFF2] disabled:cursor-not-allowed disabled:opacity-75"
                >
                  {modelDisplay.mark ? (
                    <ModelMarkIcon mark={modelDisplay.mark} className="size-3.5 shrink-0" />
                  ) : (
                    <Sparkles className="size-3.5 shrink-0 text-[#5B5E66]" />
                  )}
                  <span className="truncate">{activeModelLabel}</span>
                  <ChevronDown className="size-3 shrink-0 text-[#8E929B]" />
                </button>

                {openPopover === "model" && (
                  <div className="absolute left-0 top-[calc(100%+6px)] z-50">
                    <LoomWorkflowModelPopover
                      connectedModels={connectedModels}
                      value={activeModelKey}
                      onSelect={(key) => {
                        onUpdateNode({ config: { ...node.config, model: key } });
                        setOpenPopover(null);
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Reasoning Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  disabled={lockedView}
                  aria-expanded={openPopover === "reasoning"}
                  onClick={() => {
                    if (lockedView) return;
                    setOpenPopover((v) => (v === "reasoning" ? null : "reasoning"));
                  }}
                  title="选择推理深度"
                  className="flex h-7 items-center gap-1 rounded-full border border-[#E6E7EB] bg-white px-2.5 text-[12px] font-medium text-[#5B5E66] shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-[#EFEFF2] hover:text-[#141518] disabled:cursor-not-allowed disabled:opacity-75"
                >
                  <span>推理</span>
                  <span className="text-[#141518]">{reasoningEntry.label}</span>
                  <ChevronDown className="size-3 text-[#8E929B]" />
                </button>

                {openPopover === "reasoning" && (
                  <div
                    role="menu"
                    aria-label="推理深度"
                    onMouseDown={stopCanvasInteraction}
                    className="nodrag absolute left-0 top-[calc(100%+6px)] z-50 w-44 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.12)] backdrop-blur-xl"
                  >
                    <div className="px-2.5 py-1 text-[11px] font-medium text-[#8E929B]">推理深度</div>
                    {REASONING_LABELS.map((item) => {
                      const isActive = reasoningEntry.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onUpdateNode({ config: { ...node.config, reasoning: item.id } });
                            setOpenPopover(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[12.5px] text-[#141518] transition-colors hover:bg-[#EFEFF2] ${
                            isActive ? "bg-[#EFEFF2]" : ""
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span className="font-medium">{item.label}</span>
                            <span className="text-[11px] text-[#8E929B]">{item.desc}</span>
                          </span>
                          {isActive && <Check className="size-3.5 text-[#141518]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Loop Cap Dropdown */}
            <div className="relative">
              <button
                type="button"
                disabled={lockedView}
                aria-expanded={openPopover === "loop"}
                onClick={() => {
                  if (lockedView) return;
                  setOpenPopover((v) => (v === "loop" ? null : "loop"));
                }}
                title="设置允许的最大回流判断次数"
                className="flex h-7 items-center gap-1 rounded-full border border-[#E6E7EB] bg-white px-2.5 text-[11px] font-medium text-[#5B5E66] shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-[#EFEFF2] hover:text-[#141518] disabled:cursor-not-allowed disabled:opacity-75"
              >
                <span>循环上限</span>
                <span className="font-mono text-[#141518]">{maxLoops}</span>
                <span>次</span>
                <ChevronDown className="size-3 text-[#8E929B]" />
              </button>

              {openPopover === "loop" && (
                <div
                  role="menu"
                  aria-label="循环上限"
                  onMouseDown={stopCanvasInteraction}
                  className="nodrag absolute right-0 top-[calc(100%+6px)] z-50 w-40 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.12)] backdrop-blur-xl"
                >
                  <div className="px-2.5 py-1 text-[11px] font-medium text-[#8E929B]">循环上限</div>
                  {LOOP_CYCLE.map((count) => {
                    const isActive = maxLoops === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => {
                          onUpdateNode({ config: { ...node.config, maxLoops: count } });
                          setOpenPopover(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[12.5px] font-medium text-[#141518] transition-colors hover:bg-[#EFEFF2] ${
                          isActive ? "bg-[#EFEFF2]" : ""
                        }`}
                      >
                        <span className="font-mono">{count} 次</span>
                        {isActive && <Check className="size-3.5 text-[#141518]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* SECTION 2: Dynamic Branch Rows With Individual Output Handles */}
        <div onMouseDown={stopCanvasInteraction} className="nodrag flex flex-col gap-1.5">
          {routes.map((route, idx) => {
            const isRemovable = idx >= 2 && !lockedView;
            return (
              <div
                key={route.id}
                className="relative flex min-h-[42px] items-center justify-between gap-2 rounded-[16px] border border-[#E6E7EB]/70 bg-[#F5F5F7] px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    type="text"
                    disabled={lockedView}
                    value={route.label}
                    onChange={(e) => {
                      const updated = routes.map((r, rIdx) =>
                        rIdx === idx ? { ...r, label: e.target.value } : r,
                      );
                      updateRoutes(updated);
                    }}
                    placeholder={idx === 0 ? "是" : idx === 1 ? "否" : `条件 ${idx + 1}`}
                    aria-label="分支名称"
                    className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[#141518] placeholder:text-[#8E929B] focus:outline-none disabled:cursor-not-allowed"
                  />
                  {idx >= 2 && (
                    <input
                      type="text"
                      disabled={lockedView}
                      value={route.condition ?? ""}
                      onChange={(e) => {
                        const updated = routes.map((r, rIdx) =>
                          rIdx === idx ? { ...r, condition: e.target.value } : r,
                        );
                        updateRoutes(updated);
                      }}
                      placeholder="补充条件..."
                      aria-label="补充条件"
                      className="w-32 shrink-0 bg-transparent text-right text-[11.5px] text-[#5B5E66] placeholder:text-[#9EA3AE] focus:text-[#141518] focus:outline-none disabled:cursor-not-allowed"
                    />
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isRemovable && (
                    <button
                      type="button"
                      title="删除路线"
                      aria-label="删除路线"
                      onClick={() => handleRemoveRoute(idx)}
                      className="flex size-5 items-center justify-center rounded-full text-[#8E929B] transition-colors hover:bg-[#EFEFF2] hover:text-[#141518]"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                {/* Per-Branch Right Output Stem + Port (+) Outside White Card */}
                <span
                  aria-hidden="true"
                  style={{ left: "calc(100% + 9px)" }}
                  className="pointer-events-none absolute top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
                />
                <Handle
                  id={route.id}
                  type="source"
                  position={Position.Right}
                  title={`从「${route.label || route.id}」分支连线`}
                  style={{
                    left: "calc(100% + 21px)",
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
              </div>
            );
          })}
        </div>

        {/* + 添加路线 Button */}
        <button
          type="button"
          disabled={lockedView}
          onMouseDown={stopCanvasInteraction}
          onClick={handleAddRoute}
          className="nodrag flex items-center justify-center gap-1.5 rounded-[14px] py-2 text-[13px] font-medium text-[#5B5E66] transition-colors duration-120 hover:bg-[#EFEFF2] hover:text-[#141518] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus className="size-3.5" />
          <span>添加路线</span>
        </button>

        {/* Live Step Run Branch Badge (when workflow executed) */}
        {stepRun?.branchTaken && (
          <div className="flex items-center justify-between rounded-[12px] bg-[#F5F5F7] px-3 py-1.5 text-[11.5px]">
            <span className="text-[#5B5E66]">
              命中分支{stepRun.loopCount ? `（第 ${stepRun.loopCount} 轮）` : ""}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                stepRun.branchTaken === "yes"
                  ? "bg-[#2E9E5B]/15 text-[#2E9E5B]"
                  : "bg-[#C47000]/15 text-[#141518]"
              }`}
            >
              {routes.find((r) => r.id === stepRun.branchTaken)?.label ||
                (stepRun.branchTaken === "yes"
                  ? "是"
                  : stepRun.branchTaken === "no"
                    ? "否"
                    : stepRun.branchTaken)}
            </span>
          </div>
        )}

        {/* Unconnected Warning Banner (Triggered when clicking 运行 without upstream connection) */}
        {showUnconnectedWarn && !hasUpstreamInput && (
          <div className="flex items-center gap-2 rounded-[14px] border border-[#C47000]/30 bg-[#F0B699]/25 px-3 py-2 text-[12px] leading-[16px] text-[#141518]">
            <AlertCircle className="size-4 shrink-0 text-[#C47000]" />
            <span>连接一个输入后才能运行该步骤。</span>
          </div>
        )}

        {/* Primary CTA Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={handleRunClick}
          className="nodrag flex w-full items-center justify-center gap-1.5 rounded-[16px] bg-[#141518] py-2.5 text-[14px] font-medium text-white shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-all duration-120 hover:bg-black active:scale-[0.99] disabled:opacity-50"
        >
          {isRunningWorkflow ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <>
              <span>运行</span>
              <Play className="size-3.5 fill-current" />
            </>
          )}
        </button>

        {/* Bottom-Right Subtle Corner Handle Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-[#141518]/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />
      </article>
    </div>
  );
}
