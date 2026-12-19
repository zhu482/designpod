import type {
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { Handle, Position } from "@designpod/canvas-workbench";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  ExternalLink,
  Globe,
  LayoutGrid,
  Play,
  RotateCw,
  Trash2,
  Workflow,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

export interface WorkflowOptionItem {
  readonly id: string;
  readonly name: string;
}

export interface WorkflowAdvancedNodeCardProps {
  workflowId?: string | undefined;
  node: LoomWorkflowNode;
  availableWorkflows?: readonly WorkflowOptionItem[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput?: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onOpenCanvasCard?: ((cardId: string) => void) | undefined;
  statusBadge: ReactNode;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function formatJsonDraft(value: unknown): string {
  if (!value || typeof value !== "object") return "{}";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "{}";
  }
}

export function WorkflowAdvancedNodeCard({
  workflowId,
  node,
  availableWorkflows = [],
  stepRun,
  selected,
  hasUpstreamInput = false,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  onOpenCanvasCard,
  statusBadge,
}: WorkflowAdvancedNodeCardProps) {
  const { t } = useLingui();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [argsDraft, setArgsDraft] = useState(() => formatJsonDraft(node.config.args));
  const [argsError, setArgsError] = useState<string | null>(null);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (node.kind === "tool") {
      setArgsDraft(formatJsonDraft(node.config.args));
      setArgsError(null);
    }
  }, [node.kind, node.config.args]);

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== node.title) {
      onUpdateNode({ title: trimmed });
    } else {
      setTitleDraft(node.title);
    }
    setEditingTitle(false);
  };

  const patchConfig = (patch: Record<string, unknown>) => {
    onUpdateNode({ config: { ...node.config, ...patch } });
  };

  const handleRunClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (hasUpstreamInput) {
      onRerunStep();
    } else {
      onRunWorkflow();
    }
  };

  const kindMeta =
    node.kind === "browser"
      ? { label: t`Browser`, Icon: Globe, iconColor: "text-primary" }
      : node.kind === "tool"
        ? { label: t`Tool Call`, Icon: Wrench, iconColor: "text-warning" }
        : node.kind === "canvas_op"
          ? { label: t`Canvas Action`, Icon: LayoutGrid, iconColor: "text-success" }
          : { label: t`Subworkflow`, Icon: Workflow, iconColor: "text-primary" };

  const Icon = kindMeta.Icon;
  const subworkflowChoices = availableWorkflows.filter((item) => item.id !== workflowId);
  const selectedSubworkflowId = asString(node.config.workflowId || node.config.targetWorkflowId);

  const browserActionLabels: Record<string, string> = {
    extract: t`Extract text`,
    snapshot: t`Page snapshot`,
    screenshot: t`Screenshot`,
    open: t`Open URL`,
  };
  const canvasOpLabels: Record<string, string> = {
    upsert_card: t`Create / Update card`,
    touch_card: t`Refresh card`,
  };
  const canvasKindLabels: Record<string, string> = {
    document: t`Document`,
    webpage: t`Webpage`,
    whiteboard: t`Whiteboard`,
    slides: t`Slides`,
  };
  const inputToken = "{{input}}";

  const commitToolArgs = () => {
    const trimmed = argsDraft.trim();
    if (!trimmed) {
      setArgsError(null);
      patchConfig({ args: {} });
      return;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setArgsError(t`Arguments must be a JSON object`);
        return;
      }
      setArgsError(null);
      patchConfig({ args: parsed as Record<string, unknown> });
    } catch {
      setArgsError(t`Invalid JSON format`);
    }
  };

  return (
    <div
      style={{ width: 384 }}
      className={`group/wfnode relative rounded-2xl border bg-card/95 p-3.5 shadow-sm transition-shadow ${
        selected ? "border-foreground ring-[3px] ring-foreground/10" : "border-border"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{
          left: "auto",
          right: "calc(100% + 12px)",
          top: "50%",
          transform: "translateY(-50%)",
          width: 28,
          height: 28,
        }}
        className="!flex !items-center !justify-center !rounded-full !border-0 !bg-transparent !shadow-none"
      >
        <span className="pointer-events-none size-2 rounded-full bg-border ring-2 ring-background transition-all group-hover/wfnode:scale-125 group-hover/wfnode:bg-foreground" />
      </Handle>
      <Handle
        type="source"
        position={Position.Right}
        style={{
          right: "auto",
          left: "calc(100% + 12px)",
          top: "50%",
          transform: "translateY(-50%)",
          width: 28,
          height: 28,
        }}
        className="!flex !items-center !justify-center !rounded-full !border-0 !bg-transparent !shadow-none"
      >
        <span className="pointer-events-none size-2 rounded-full bg-border ring-2 ring-background transition-all group-hover/wfnode:scale-125 group-hover/wfnode:bg-foreground" />
      </Handle>

      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Icon className={`size-3.5 shrink-0 ${kindMeta.iconColor}`} />
            <span className="inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {kindMeta.label}
            </span>
          </div>
          {editingTitle ? (
            <input
              type="text"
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
              className="nodrag mt-1 w-full rounded border border-input bg-background px-1.5 py-0.5 text-body font-medium text-foreground outline-none"
            />
          ) : (
            <button
              type="button"
              onMouseDown={stopCanvasInteraction}
              onDoubleClick={() => setEditingTitle(true)}
              title={t`Double-click to rename node`}
              className="mt-1 block max-w-full truncate text-left text-body font-medium text-foreground hover:opacity-80"
            >
              {node.title}
            </button>
          )}
        </div>
        <div className="nodrag flex shrink-0 items-center gap-1">
          {statusBadge}
          <button
            type="button"
            disabled={isRunningWorkflow}
            title={hasUpstreamInput ? t`Run from this step` : t`Run workflow`}
            aria-label={hasUpstreamInput ? t`Run from this step` : t`Run workflow`}
            onMouseDown={stopCanvasInteraction}
            onClick={handleRunClick}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            {stepRun?.status === "succeeded" || stepRun?.status === "failed" ? (
              <RotateCw className="size-3.5" />
            ) : (
              <Play className="size-3.5" />
            )}
          </button>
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

      {/* Inline Editor Fields */}
      <fieldset className="nodrag nowheel mt-2.5 flex flex-col gap-2 border-0 p-0">
        {node.kind === "browser" && (
          <>
            <div className="flex items-center gap-1.5">
              <Select
                value={asString(node.config.action) || "extract"}
                onValueChange={(next) => {
                  if (next) patchConfig({ action: next });
                }}
              >
                <SelectTrigger aria-label={t`Browser action`} className="w-[122px] shrink-0">
                  <SelectValue>
                    {(val: string) => browserActionLabels[val] ?? browserActionLabels.extract}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="extract">{t`Extract text`}</SelectItem>
                  <SelectItem value="snapshot">{t`Page snapshot`}</SelectItem>
                  <SelectItem value="screenshot">{t`Screenshot`}</SelectItem>
                  <SelectItem value="open">{t`Open URL`}</SelectItem>
                </SelectContent>
              </Select>
              <input
                type="text"
                value={asString(node.config.url)}
                placeholder="https://example.com or {{input}}"
                onChange={(e) => patchConfig({ url: e.target.value })}
                className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
              />
            </div>
            <textarea
              rows={2}
              value={asString(node.config.instruction)}
              placeholder={t`Optional capture or extraction guidance...`}
              onChange={(e) => patchConfig({ instruction: e.target.value })}
              className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
            />
          </>
        )}

        {node.kind === "tool" && (
          <>
            <input
              type="text"
              value={asString(node.config.toolName || node.config.tool)}
              placeholder={t`MCP tool name (e.g. loom_canvas_inspect)`}
              onChange={(e) => patchConfig({ toolName: e.target.value })}
              className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
            />
            <textarea
              rows={3}
              value={argsDraft}
              placeholder='{"query": "{{input}}"}'
              onChange={(e) => {
                setArgsDraft(e.target.value);
                setArgsError(null);
              }}
              onBlur={commitToolArgs}
              className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
            />
            {argsError ? <p className="text-[11px] text-destructive">{argsError}</p> : null}
          </>
        )}

        {node.kind === "canvas_op" && (
          <>
            <div className="flex items-center gap-1.5">
              <Select
                value={asString(node.config.operation || node.config.action) || "upsert_card"}
                onValueChange={(next) => {
                  if (next) patchConfig({ operation: next });
                }}
              >
                <SelectTrigger aria-label={t`Canvas operation`} className="w-[152px] shrink-0">
                  <SelectValue>
                    {(val: string) => canvasOpLabels[val] ?? canvasOpLabels.upsert_card}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="upsert_card">{t`Create / Update card`}</SelectItem>
                  <SelectItem value="touch_card">{t`Refresh card`}</SelectItem>
                </SelectContent>
              </Select>
              {asString(node.config.operation || node.config.action) === "touch_card" ? (
                <input
                  type="text"
                  value={asString(node.config.cardId)}
                  placeholder={t`Target card ID`}
                  onChange={(e) => patchConfig({ cardId: e.target.value })}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 font-mono text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
                />
              ) : (
                <Select
                  value={asString(node.config.kind) || "document"}
                  onValueChange={(next) => {
                    if (next) patchConfig({ kind: next });
                  }}
                >
                  <SelectTrigger aria-label={t`Card kind`} className="min-w-0 flex-1">
                    <SelectValue>
                      {(val: string) => canvasKindLabels[val] ?? canvasKindLabels.document}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="document">{t`Document`}</SelectItem>
                    <SelectItem value="webpage">{t`Webpage`}</SelectItem>
                    <SelectItem value="whiteboard">{t`Whiteboard`}</SelectItem>
                    <SelectItem value="slides">{t`Slides`}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
            {asString(node.config.operation || node.config.action) !== "touch_card" && (
              <>
                <input
                  type="text"
                  value={asString(node.config.title)}
                  placeholder={t`Canvas card title`}
                  onChange={(e) => patchConfig({ title: e.target.value })}
                  className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
                />
                <textarea
                  rows={2}
                  value={asString(node.config.content)}
                  placeholder={`${t`Card content template`} (${inputToken})`}
                  onChange={(e) => patchConfig({ content: e.target.value })}
                  className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
                />
              </>
            )}
          </>
        )}

        {node.kind === "subworkflow" && (
          <>
            <Select
              value={selectedSubworkflowId || "__none__"}
              onValueChange={(next) =>
                patchConfig({ workflowId: !next || next === "__none__" ? "" : next })
              }
            >
              <SelectTrigger aria-label={t`Target subworkflow`} className="w-full">
                <SelectValue placeholder={t`Select a workflow...`}>
                  {(val: string) => {
                    if (!val || val === "__none__") return t`Select a workflow...`;
                    return subworkflowChoices.find((w) => w.id === val)?.name ?? val;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t`Select a workflow...`}</SelectItem>
                {selectedSubworkflowId &&
                  !subworkflowChoices.some((w) => w.id === selectedSubworkflowId) && (
                    <SelectItem value={selectedSubworkflowId}>{selectedSubworkflowId}</SelectItem>
                  )}
                {subworkflowChoices.map((wf) => (
                  <SelectItem key={wf.id} value={wf.id}>
                    {wf.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <textarea
              rows={2}
              value={asString(node.config.inputTemplate || node.config.triggerInput)}
              placeholder={`${t`Input passed to subworkflow`} (${inputToken})`}
              onChange={(e) => patchConfig({ inputTemplate: e.target.value })}
              className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-caption text-foreground outline-none placeholder:text-faint-foreground focus:border-foreground"
            />
          </>
        )}
      </fieldset>

      {/* Execution output or error */}
      {stepRun?.status === "failed" && stepRun.error ? (
        <div className="mt-2 rounded-lg bg-destructive/15 px-2.5 py-1.5 text-[11px] text-destructive">
          {stepRun.error}
        </div>
      ) : stepRun?.outputText ? (
        <div className="mt-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-[12px] text-foreground/85">
          <div className="line-clamp-3 whitespace-pre-wrap">{stepRun.outputText}</div>
          {stepRun.outputCanvasCardId && onOpenCanvasCard ? (
            <button
              type="button"
              onMouseDown={stopCanvasInteraction}
              onClick={(e) => {
                e.stopPropagation();
                onOpenCanvasCard(stepRun.outputCanvasCardId!);
              }}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
              <ExternalLink className="size-3" />
              <span>{t`Open on canvas`}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
