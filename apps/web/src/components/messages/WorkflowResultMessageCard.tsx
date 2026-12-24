import { normalizeCanvasCardKind, resolveCanvasCardKindLabel } from "@designpod/canvas-contracts";
import type { ThreadMessage } from "@designpod/contracts";
import { Spinner, toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Presentation,
  RotateCw,
  Video,
} from "lucide-react";
import { useState } from "react";
import { loomWorkflowsApi } from "../../lib/loom/loom-api-client";
import { useLoomCanvasContext, useOpenWorkflow } from "../../lib/loom/loom-canvas-navigation";
import { emitLoomWorkflowsChanged } from "../../lib/loom/loom-workflow-bridge";
import { BuiCard } from "../ai/primitives";
import { CanvasCardRefLightbox } from "./canvas-card/CanvasCardLightboxes";

type WorkflowResultBlock = Extract<ThreadMessage["blocks"][number], { kind: "workflow_result" }>;

function DeliverableIcon({ kind }: { kind: string }) {
  switch (kind) {
    case "image":
      return <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
    case "video":
      return <Video className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
    case "webpage":
      return <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
    case "slides":
      return (
        <Presentation className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      );
    case "whiteboard":
      return <Layers className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
    default:
      return <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  }
}

function isRawHtmlSource(text: string | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

export function WorkflowResultMessageCard({
  block,
  compact = false,
}: {
  block: WorkflowResultBlock;
  compact?: boolean;
}) {
  const { t, i18n } = useLingui();
  const { agentId, activeProjectId, onOpenCanvasCard } = useLoomCanvasContext();
  const onOpenWorkflow = useOpenWorkflow();
  const [retrying, setRetrying] = useState(false);
  const [previewDeliverable, setPreviewDeliverable] = useState<{
    cardId: string;
    title: string;
    kind: string;
  } | null>(null);

  const isFailed = block.status === "failed";
  const targetProjectId = block.projectId || activeProjectId || "default";
  const displaySummary = block.summary && !isRawHtmlSource(block.summary) ? block.summary : null;

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await loomWorkflowsApi.startRun(block.workflowId, {
        ...(agentId ? { agentId } : {}),
        ...(targetProjectId ? { projectId: targetProjectId } : {}),
      });
      emitLoomWorkflowsChanged(block.workflowId);
      toast.success(t`Retrying "${block.workflowName}"`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Failed to retry workflow`);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <BuiCard data-testid="workflow-result-card" className="w-full min-w-0 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isFailed ? (
            <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
          )}
          <span className="truncate text-body-sm font-semibold text-foreground">
            {block.workflowName}
          </span>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-caption font-medium ${
              isFailed ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"
            }`}
          >
            {isFailed ? t`Failed` : t`Completed`}
          </span>
        </div>
        {block.totalSteps > 0 ? (
          <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
            {block.completedSteps}/{block.totalSteps}
          </span>
        ) : null}
      </div>

      {block.deliverables && block.deliverables.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {block.deliverables.map((item, idx) => {
            const canPreview = Boolean(item.canvasCardId && agentId);
            const canOpenCanvas = Boolean(item.canvasCardId && onOpenCanvasCard);
            if (canPreview || canOpenCanvas) {
              return (
                <button
                  key={`${item.title}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (canPreview) {
                      setPreviewDeliverable({
                        cardId: item.canvasCardId!,
                        title: item.title,
                        kind: item.kind,
                      });
                    } else if (canOpenCanvas) {
                      onOpenCanvasCard?.({
                        projectId: targetProjectId,
                        cardId: item.canvasCardId!,
                      });
                    }
                  }}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/50 px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-secondary"
                >
                  <DeliverableIcon kind={item.kind} />
                  <span className="truncate">{item.title}</span>
                  <ArrowUpRight
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              );
            }
            return (
              <span
                key={`${item.title}-${idx}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-secondary/40 px-2.5 py-1 text-caption text-foreground"
              >
                <DeliverableIcon kind={item.kind} />
                <span className="truncate">{item.title}</span>
              </span>
            );
          })}
        </div>
      ) : null}

      {isFailed ? (
        <div className="mt-2.5 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-body-sm">
          {block.failedStepTitle ? (
            <div className="font-medium text-foreground">
              {t`Stopped at: ${block.failedStepTitle}`}
            </div>
          ) : null}
          {block.error ? (
            <p className="mt-0.5 break-words text-caption text-muted-foreground">{block.error}</p>
          ) : null}
        </div>
      ) : displaySummary ? (
        <p className="mt-2.5 line-clamp-4 whitespace-pre-line text-body-sm leading-relaxed text-muted-foreground">
          {displaySummary}
        </p>
      ) : null}

      {isFailed || (!compact && onOpenWorkflow) ? (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
          <div>
            {!compact && onOpenWorkflow ? (
              <button
                type="button"
                onClick={() => onOpenWorkflow(block.workflowId)}
                className="inline-flex items-center gap-1 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t`Open in Workflows`}</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {isFailed ? (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {retrying ? (
                <Spinner className="size-3" />
              ) : (
                <RotateCw className="size-3" aria-hidden="true" />
              )}
              <span>{t`Retry run`}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {previewDeliverable && agentId ? (
        <CanvasCardRefLightbox
          agentId={agentId}
          cardRef={{ projectId: targetProjectId, cardId: previewDeliverable.cardId }}
          fallbackTitle={previewDeliverable.title}
          kindLabel={resolveCanvasCardKindLabel(
            normalizeCanvasCardKind(previewDeliverable.kind),
            i18n.locale,
          )}
          onOpenCanvas={
            onOpenCanvasCard
              ? () => {
                  const cardId = previewDeliverable.cardId;
                  setPreviewDeliverable(null);
                  onOpenCanvasCard({ projectId: targetProjectId, cardId });
                }
              : undefined
          }
          onClose={() => setPreviewDeliverable(null)}
        />
      ) : null}
    </BuiCard>
  );
}
