import type {
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { Handle, Position, useUpdateNodeInternals } from "@designpod/canvas-workbench";
import type { ConnectedModelChoice } from "@designpod/core";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  CircleAlert as AlertCircle,
  Check,
  ChevronDown,
  GitBranch,
  LoaderCircle,
  Lock,
  Play,
  Plus,
  Sparkles,
  Trash2,
  LockOpen as Unlock,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ModelMarkIcon } from "../../../components/models/ModelMarkIcon";
import { LoomWorkflowModelPopover, resolveWorkflowModelDisplay } from "./LoomWorkflowModelPopover";

export interface ConditionRouteItem {
  id: string;
  label: string;
  condition?: string;
}

export const DEFAULT_CONDITION_ROUTES: readonly ConditionRouteItem[] = [
  { id: "yes", label: "Yes", condition: "" },
  { id: "no", label: "No", condition: "" },
];

const REASONING_LABELS: ReadonlyArray<{
  id: "low" | "medium" | "high";
  label: MessageDescriptor;
  desc: MessageDescriptor;
}> = [
  { id: "low", label: msg`Low`, desc: msg`Quick check` },
  { id: "medium", label: msg`Medium`, desc: msg`Balanced reasoning` },
  { id: "high", label: msg`High`, desc: msg`Deep verification` },
];
const LOOP_CYCLE = [1, 2, 3, 5] as const;

export function normalizeConditionRoutes(raw: unknown): ConditionRouteItem[] {
  const defaultRoutes: ConditionRouteItem[] = [
    { id: "yes", label: coreT`Yes`, condition: "" },
    { id: "no", label: coreT`No`, condition: "" },
  ];
  if (!Array.isArray(raw)) {
    return defaultRoutes;
  }
  const parsed = raw
    .filter((item): item is { id?: unknown; label?: unknown; condition?: unknown } =>
      Boolean(item && typeof item === "object"),
    )
    .map((item, idx) => {
      const fallback = defaultRoutes[idx];
      const id =
        typeof item.id === "string" && item.id.trim().length > 0
          ? item.id.trim()
          : (fallback?.id ?? `route-${idx + 1}`);
      const label =
        typeof item.label === "string"
          ? item.label
          : (fallback?.label ?? coreT`Condition ${idx + 1}`);
      const condition = typeof item.condition === "string" ? item.condition : "";
      return { id, label, condition };
    });
  return parsed.length >= 2 ? parsed : defaultRoutes;
}

function resolveReasoningIndex(raw: unknown): number {
  if (raw === "low" || raw === "低") return 0;
  if (raw === "high" || raw === "高") return 2;
  return 1;
}

export interface LoomWorkflowConditionCardProps {
  node: LoomWorkflowNode;
  connectedModels?: readonly ConnectedModelChoice[];
  defaultModelKey?: string | undefined;
  modelsLoaded?: boolean | undefined;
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
  onRerunStep: () => void;
  statusBadge?: ReactNode;
}

export function LoomWorkflowConditionCard({
  node,
  connectedModels = [],
  defaultModelKey = "",
  modelsLoaded = false,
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
  const { t, i18n } = useLingui();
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
  const activeModelKey = typeof node.config.model === "string" ? node.config.model.trim() : "";
  const modelDisplay = useMemo(
    () =>
      resolveWorkflowModelDisplay(connectedModels, activeModelKey, {
        defaultModelKey,
        modelsLoaded,
      }),
    [connectedModels, activeModelKey, defaultModelKey, modelsLoaded],
  );
  const activeModelLabel = modelDisplay.label || t`Default model`;
  const reasoningIdx = resolveReasoningIndex(node.config.reasoning);
  const reasoningEntry = REASONING_LABELS[reasoningIdx]!;
  const maxLoops =
    typeof node.config.maxLoops === "number" &&
    LOOP_CYCLE.includes(node.config.maxLoops as (typeof LOOP_CYCLE)[number])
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
      { id: nextId, label: t`Condition ${routes.length + 1}`, condition: "" },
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
      : t`Branch`;

  const cardRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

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
                if (next) setOpenPopover(null);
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

      {/* Outside Eyebrow Header (Matches html (6).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-medium leading-[20px] tracking-[-0.07px] text-foreground">
            <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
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

        <div className="nodrag flex shrink-0 items-center gap-1.5">
          {statusBadge}
          <span
            className="inline-flex items-center gap-1 rounded-full border border-border bg-card/85 px-2.5 py-0.5 text-caption font-medium leading-[16px] text-muted-foreground"
            title={t`Upstream input status`}
          >
            <span
              className={`size-1.5 rounded-full ${
                hasUpstreamInput ? "bg-success" : "bg-[#8E929B]"
              }`}
            />
            <span>{hasUpstreamInput ? t`Input connected` : t`No upstream`}</span>
          </span>
        </div>
      </div>

      {/* Outer White Node Card */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-card p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left-Side Input Port (•) Outside Card */}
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
              hasUpstreamInput ? "bg-success" : "bg-[#8E929B]"
            }`}
          />
        </Handle>

        {/* SECTION 1: Criteria Textarea & Model Controls */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col gap-3 rounded-[16px] border border-border/80 bg-background p-3 ${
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
            placeholder={t`Criteria: e.g., pass if copy matches minimal luxury tone and budget fits, otherwise No...`}
            className="w-full resize-none bg-transparent text-body-sm leading-[1.6] text-foreground placeholder:text-faint-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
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
                  className="flex h-7 max-w-[132px] items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-label font-medium text-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-75"
                >
                  {modelDisplay.mark ? (
                    <ModelMarkIcon mark={modelDisplay.mark} className="size-3.5 shrink-0" />
                  ) : (
                    <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{activeModelLabel}</span>
                  <ChevronDown className="size-3 shrink-0 text-faint-foreground" />
                </button>

                {openPopover === "model" && (
                  <div className="absolute left-0 top-[calc(100%+6px)] z-50">
                    <LoomWorkflowModelPopover
                      connectedModels={connectedModels}
                      defaultModelKey={defaultModelKey}
                      modelsLoaded={modelsLoaded}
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
                  title={t`Select reasoning depth`}
                  className="flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-label font-medium text-muted-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-75"
                >
                  <span>{t`Reasoning`}</span>
                  <span className="text-foreground">{i18n._(reasoningEntry.label)}</span>
                  <ChevronDown className="size-3 text-faint-foreground" />
                </button>

                {openPopover === "reasoning" && (
                  <div
                    role="menu"
                    aria-label={t`Reasoning depth`}
                    onMouseDown={stopCanvasInteraction}
                    className="nodrag absolute left-0 top-[calc(100%+6px)] z-[var(--z-popover,50)] w-44 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
                  >
                    <div className="px-2.5 py-1 text-caption font-medium text-faint-foreground">
                      {t`Reasoning depth`}
                    </div>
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
                          className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted ${
                            isActive ? "bg-muted" : ""
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span className="font-medium">{i18n._(item.label)}</span>
                            <span className="text-caption text-faint-foreground">
                              {i18n._(item.desc)}
                            </span>
                          </span>
                          {isActive && <Check className="size-3.5 text-foreground" />}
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
                title={t`Set maximum loop retries allowed`}
                className="flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-muted-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-75"
              >
                <span>{t`Loop cap`}</span>
                <span className="font-mono text-foreground">{maxLoops}</span>
                <span>{t`×`}</span>
                <ChevronDown className="size-3 text-faint-foreground" />
              </button>

              {openPopover === "loop" && (
                <div
                  role="menu"
                  aria-label={t`Loop cap`}
                  onMouseDown={stopCanvasInteraction}
                  className="nodrag absolute right-0 top-[calc(100%+6px)] z-[var(--z-popover,50)] w-40 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
                >
                  <div className="px-2.5 py-1 text-caption font-medium text-faint-foreground">
                    {t`Loop cap`}
                  </div>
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
                        className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm font-medium text-foreground transition-colors hover:bg-muted ${
                          isActive ? "bg-muted" : ""
                        }`}
                      >
                        <span className="font-mono">{t`${count} loops`}</span>
                        {isActive && <Check className="size-3.5 text-foreground" />}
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
                className="relative flex min-h-[42px] items-center justify-between gap-2 rounded-[16px] border border-border/70 bg-background px-3 py-2"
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
                    placeholder={idx === 0 ? t`Yes` : idx === 1 ? t`No` : t`Condition ${idx + 1}`}
                    aria-label={t`Branch name`}
                    className="min-w-0 flex-1 bg-transparent text-body-sm font-medium text-foreground placeholder:text-faint-foreground focus:outline-none disabled:cursor-not-allowed"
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
                      placeholder={t`Extra condition...`}
                      aria-label={t`Extra condition`}
                      className="w-32 shrink-0 bg-transparent text-right text-label text-muted-foreground placeholder:text-faint-foreground focus:text-foreground focus:outline-none disabled:cursor-not-allowed"
                    />
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isRemovable && (
                    <button
                      type="button"
                      title={t`Delete route`}
                      aria-label={t`Delete route`}
                      onClick={() => handleRemoveRoute(idx)}
                      className="flex size-5 items-center justify-center rounded-full text-faint-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                {/* Per-Branch Right Output Stem + Port (+) Outside White Card */}
                <span
                  aria-hidden="true"
                  style={{ left: "calc(100% + 9px)" }}
                  className="pointer-events-none absolute top-1/2 h-px w-3 -translate-y-1/2 bg-border"
                />
                <Handle
                  id={route.id}
                  type="source"
                  position={Position.Right}
                  title={t`Connect from "${route.label || route.id}" branch`}
                  style={{
                    left: "calc(100% + 21px)",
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
              </div>
            );
          })}
        </div>

        {/* + Add Route Button */}
        <button
          type="button"
          disabled={lockedView}
          onMouseDown={stopCanvasInteraction}
          onClick={handleAddRoute}
          className="nodrag flex items-center justify-center gap-1.5 rounded-lg py-2 text-body-sm font-medium text-muted-foreground transition-colors duration-120 hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus className="size-3.5" />
          <span>{t`Add route`}</span>
        </button>

        {/* Live Step Run Branch Badge (when workflow executed) */}
        {stepRun?.branchTaken && (
          <div className="flex items-center justify-between rounded-[12px] bg-background px-3 py-1.5 text-label">
            <span className="text-muted-foreground">
              {stepRun.loopCount
                ? t`Matched branch (Round ${stepRun.loopCount})`
                : t`Matched branch`}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                stepRun.branchTaken === "yes"
                  ? "bg-success/15 text-success"
                  : "bg-warning/15 text-foreground"
              }`}
            >
              {routes.find((r) => r.id === stepRun.branchTaken)?.label ||
                (stepRun.branchTaken === "yes"
                  ? t`Yes`
                  : stepRun.branchTaken === "no"
                    ? t`No`
                    : stepRun.branchTaken)}
            </span>
          </div>
        )}

        {/* Unconnected Warning Banner */}
        {showUnconnectedWarn && !hasUpstreamInput && (
          <div className="flex items-center gap-2 rounded-[14px] border border-[#C47000]/30 bg-[#F0B699]/25 px-3 py-2 text-label leading-[16px] text-foreground">
            <AlertCircle className="size-4 shrink-0 text-warning" />
            <span>{t`Connect an upstream input before running this step.`}</span>
          </div>
        )}

        {/* Secondary Step Test Action */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={handleRunClick}
          className="nodrag flex w-full items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-background py-2 text-body-sm font-medium text-foreground/85 transition-colors duration-120 hover:bg-muted active:scale-[0.99] disabled:opacity-50"
        >
          {isRunningWorkflow ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <>
              <span>{stepRun ? t`Rerun this step` : t`Test this step`}</span>
              <Play className="size-3 fill-current opacity-75" />
            </>
          )}
        </button>

        {/* Bottom-Right Subtle Corner Handle Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-foreground/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />
      </article>
    </div>
  );
}
