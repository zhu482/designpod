import type { FlowNodeProps } from "@designpod/canvas-workbench";
import type { LoomMediaModelsResult, LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { Bot } from "@designpod/contracts";
import type { ConnectedModelChoice } from "@designpod/core";
import type {
  LoomNotificationChannel,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import {
  CircleCheck as CheckCircle2,
  Clock as Clock3,
  LoaderCircle,
  FileText as StickyNote,
  Trash2,
  CircleX as XCircle,
} from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { LoomWorkflowApprovalCard } from "./LoomWorkflowApprovalCard";
import { LoomWorkflowArtifactCard } from "./LoomWorkflowArtifactCard";
import { LoomWorkflowAssetCard } from "./LoomWorkflowAssetCard";
import { LoomWorkflowConditionCard } from "./LoomWorkflowConditionCard";
import { LoomWorkflowLlmCard } from "./LoomWorkflowLlmCard";
import { LoomWorkflowNotifyCard } from "./LoomWorkflowNotifyCard";
import { LoomWorkflowTriggerCard } from "./LoomWorkflowTriggerCard";

export function getWorkflowNodeWidth(kind: LoomWorkflowNodeKind): number {
  return kind === "note" ? 320 : 384;
}

export interface LoomWorkflowBotOption {
  readonly id: string;
  readonly name: string;
  readonly model?: string | null | undefined;
  readonly color?: Bot["color"] | undefined;
  readonly avatarSet?: Bot["avatarSet"] | undefined;
}

export interface LoomWorkflowNodeCardProps {
  workflowId?: string | undefined;
  node: LoomWorkflowNode;
  allNodes?: readonly LoomWorkflowNode[];
  bots?: readonly LoomWorkflowBotOption[];
  mediaModels?: LoomMediaModelsResult | null | undefined;
  connectedModels?: readonly ConnectedModelChoice[];
  installedSkills?: readonly {
    name: string;
    description?: string | null;
    source?: string | null;
  }[];
  notificationChannels?: readonly LoomNotificationChannel[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput?: boolean;
  personalAssets: readonly LoomPersonalAsset[];
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onSubmitApproval: (input: LoomWorkflowApprovalSubmitInput) => Promise<void>;
  onOpenAssetPicker: () => void;
  onUploadAssets?: (files: File[]) => Promise<void>;
  onPreviewImage?: (url: string, title: string) => void;
  onOpenCanvasCard?: ((cardId: string) => void) | undefined;
  onOpenMessagingSettings?: () => void;
}

function StepStatusBadge({ stepRun }: { stepRun?: LoomWorkflowStepRun | undefined }) {
  const { t } = useLingui();
  if (!stepRun) return null;
  switch (stepRun.status) {
    case "succeeded":
      return (
        <span title={t`Completed`} className="inline-flex shrink-0 items-center text-success">
          <CheckCircle2 className="size-4 fill-[#2E9E5B]/15" />
        </span>
      );
    case "running":
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-foreground/8 px-2 py-0.5 text-caption font-medium text-foreground">
          <LoaderCircle className="size-3 animate-spin" />
          <span>{t`Running`}</span>
        </span>
      );
    case "waiting":
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#C7BEDB]/40 px-2 py-0.5 text-caption font-medium text-foreground">
          <span className="size-1.5 animate-pulse rounded-full bg-primary" />
          <span>{t`Awaiting confirmation`}</span>
        </span>
      );
    case "failed":
      return (
        <span
          title={stepRun.error || t`Execution failed`}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-caption font-medium text-destructive"
        >
          <XCircle className="size-3" />
          <span>{t`Failed`}</span>
        </span>
      );
    case "skipped":
      return (
        <span className="inline-flex shrink-0 items-center rounded-full bg-background px-2 py-0.5 text-caption text-muted-foreground">
          {t`Skipped`}
        </span>
      );
    case "cancelled":
      return (
        <span className="inline-flex shrink-0 items-center rounded-full bg-background px-2 py-0.5 text-caption text-muted-foreground">
          {t`Stopped`}
        </span>
      );
    default:
      return (
        <span title={t`Pending`} className="inline-flex shrink-0 items-center text-faint-foreground">
          <Clock3 className="size-3.5" />
        </span>
      );
  }
}

export function LoomWorkflowNodeCard({
  workflowId,
  node,
  allNodes = [],
  bots = [],
  mediaModels,
  connectedModels = [],
  installedSkills = [],
  notificationChannels = [],
  stepRun,
  selected,
  hasUpstreamInput = false,
  personalAssets,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  onSubmitApproval,
  onUploadAssets,
  onPreviewImage,
  onOpenCanvasCard,
  onOpenMessagingSettings,
}: LoomWorkflowNodeCardProps) {
  const { t } = useLingui();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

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

  const badge = <StepStatusBadge stepRun={stepRun} />;

  if (node.kind === "trigger") {
    return (
      <LoomWorkflowTriggerCard
        workflowId={workflowId}
        node={node}
        stepRun={stepRun}
        selected={selected}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "asset") {
    return (
      <LoomWorkflowAssetCard
        node={node}
        stepRun={stepRun}
        selected={selected}
        personalAssets={personalAssets}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onUploadAssets={onUploadAssets}
        onPreviewImage={onPreviewImage}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "condition") {
    return (
      <LoomWorkflowConditionCard
        node={node}
        connectedModels={connectedModels}
        stepRun={stepRun}
        selected={selected}
        hasUpstreamInput={hasUpstreamInput}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        onRerunStep={onRerunStep}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "llm") {
    return (
      <LoomWorkflowLlmCard
        node={node}
        allNodes={allNodes}
        bots={bots}
        connectedModels={connectedModels}
        installedSkills={installedSkills}
        stepRun={stepRun}
        selected={selected}
        hasUpstreamInput={hasUpstreamInput}
        personalAssets={personalAssets}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        onRerunStep={onRerunStep}
        onUploadAssets={onUploadAssets}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "approval") {
    return (
      <LoomWorkflowApprovalCard
        node={node}
        stepRun={stepRun}
        selected={selected}
        hasUpstreamInput={hasUpstreamInput}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        onSubmitApproval={onSubmitApproval}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "media" || node.kind === "artifact") {
    return (
      <LoomWorkflowArtifactCard
        node={node}
        mediaModels={mediaModels}
        stepRun={stepRun}
        selected={selected}
        hasUpstreamInput={hasUpstreamInput}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        onRerunStep={onRerunStep}
        onPreviewImage={onPreviewImage}
        onOpenCanvasCard={onOpenCanvasCard}
        statusBadge={badge}
      />
    );
  }

  if (node.kind === "notify") {
    return (
      <LoomWorkflowNotifyCard
        node={node}
        bots={bots}
        notificationChannels={notificationChannels}
        stepRun={stepRun}
        selected={selected}
        hasUpstreamInput={hasUpstreamInput}
        isRunningWorkflow={isRunningWorkflow}
        onUpdateNode={onUpdateNode}
        onDeleteNode={onDeleteNode}
        onRunWorkflow={onRunWorkflow}
        onRerunStep={onRerunStep}
        onOpenMessagingSettings={onOpenMessagingSettings}
        statusBadge={badge}
      />
    );
  }

  if (
    node.kind === "browser" ||
    node.kind === "tool" ||
    node.kind === "canvas_op" ||
    node.kind === "subworkflow"
  ) {
    const kindMeta =
      node.kind === "browser"
        ? {
            label: t`Browser Node`,
            detailKey: "url",
            detailFallback: t`Automatically visit and capture web content`,
          }
        : node.kind === "tool"
          ? {
              label: t`Tool Call`,
              detailKey: "toolName",
              detailFallback: t`Execute DesignPod MCP capability tool`,
            }
          : node.kind === "canvas_op"
            ? {
                label: t`Canvas Action`,
                detailKey: "operation",
                detailFallback: t`Update or arrange current canvas cards`,
              }
            : {
                label: t`Subworkflow`,
                detailKey: "workflowId",
                detailFallback: t`Reuse a saved subworkflow`,
              };
    const cfgDetail =
      typeof node.config[kindMeta.detailKey] === "string" &&
      String(node.config[kindMeta.detailKey]).trim()
        ? String(node.config[kindMeta.detailKey]).trim()
        : kindMeta.detailFallback;

    return (
      <div
        style={{ width: getWorkflowNodeWidth(node.kind) }}
        className={`relative rounded-2xl border bg-card/95 p-3.5 shadow-sm transition-shadow ${
          selected ? "border-foreground ring-[3px] ring-foreground/10" : "border-border"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {kindMeta.label}
            </span>
            <div className="mt-1 truncate text-body font-medium text-foreground">{node.title}</div>
          </div>
          <div className="flex items-center gap-1.5">
            {badge}
            {selected ? (
              <button
                type="button"
                title={t`Delete node`}
                aria-label={t`Delete node`}
                onMouseDown={stopCanvasInteraction}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteNode();
                }}
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        <div className="mt-2 truncate rounded-lg bg-muted/50 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
          {cfgDetail}
        </div>
        {stepRun?.outputText ? (
          <div className="mt-2 line-clamp-2 text-[12px] text-foreground/80">
            {stepRun.outputText}
          </div>
        ) : null}
      </div>
    );
  }

  /* Note sticky card */
  const noteText = typeof node.config.text === "string" ? node.config.text : "";
  const noteRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-amber-200/80 shadow-sm hover:border-amber-300";

  return (
    <div
      style={{ width: getWorkflowNodeWidth("note") }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {selected && (
        <div
          role="toolbar"
          aria-label={t`Node actions`}
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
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

      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-1.5">
          <StickyNote className="size-3.5 shrink-0 text-amber-700" />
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
              className="nodrag w-36 rounded border border-input bg-card px-1.5 py-0.5 text-label font-medium text-foreground outline-none"
            />
          ) : (
            <button
              type="button"
              onMouseDown={stopCanvasInteraction}
              onDoubleClick={() => setEditingTitle(true)}
              title={t`Double-click to rename node`}
              className="truncate text-left text-label font-medium text-muted-foreground hover:text-foreground"
            >
              {node.title}
            </button>
          )}
          <span className="text-caption text-[#C4C7CE]">·</span>
          <span className="truncate text-label text-faint-foreground">
            {node.subtitle || t`Workflow note`}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1" />
      </div>

      <article
        className={`relative flex flex-col gap-3 rounded-[20px] border bg-[#FFFDF5] p-3 transition-all duration-150 ${noteRingClass}`}
      >
        <div onMouseDown={stopCanvasInteraction} className="nodrag nowheel">
          <textarea
            rows={3}
            value={noteText}
            placeholder={t`Write workflow notes or reminders...`}
            onChange={(e) => onUpdateNode({ config: { ...node.config, text: e.target.value } })}
            className="w-full resize-none rounded-[12px] border-0 bg-amber-50/70 p-2.5 text-body-sm leading-[19px] text-foreground placeholder:text-amber-700/50 focus:outline-none"
          />
        </div>
      </article>
    </div>
  );
}

export interface LoomWorkflowFlowNodeData extends Record<string, unknown> {
  nodeProps: Omit<LoomWorkflowNodeCardProps, "selected">;
}

/** ReactFlow node wrapper bridging ReactFlow selection/position with LoomWorkflowNodeCard. */
export function LoomWorkflowFlowNode({ data, selected }: FlowNodeProps) {
  const { nodeProps } = data as LoomWorkflowFlowNodeData;
  return <LoomWorkflowNodeCard {...nodeProps} selected={Boolean(selected)} />;
}
