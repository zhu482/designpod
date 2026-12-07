import { t as coreT } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@opendesignbot/chat-ui/web";
import type { ThreadMessage, ToolStepCategory } from "@opendesignbot/contracts";
import { formatCompactDuration } from "@opendesignbot/core";
import { cn } from "@opendesignbot/ui-web";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@opendesignbot/ui-web/components/ui/collapsible";
import { Check, ChevronRight, Loader2, PauseCircle, X } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment } from "react";
import { toolStepCount } from "../../lib/chat/tool-activity-view";
import { ChatEntityPill, type ChatEntityKind } from "./ChatEntityPill";

type ToolStep = Extract<ThreadMessage["blocks"][number], { kind: "steps" }>["steps"][number];

/** While a run is live, only the most recent steps are listed so a long run does not push the chat down. */
export const LIVE_TOOL_STEP_WINDOW = 6;

export type ResolvedToolStepStatus = "running" | "failed" | "stopped" | "succeeded";

export function resolveToolStepStatus(
  step: ToolStep,
  isCurrent: boolean,
): ResolvedToolStepStatus {
  if (isCurrent) return "running";
  const failed = step.outcomes?.failed ?? 0;
  const stopped = step.outcomes?.stopped ?? 0;
  const succeeded = step.outcomes?.succeeded ?? 0;
  if (failed > 0) return "failed";
  if (stopped > 0 && succeeded === 0) return "stopped";
  return "succeeded";
}

export function countFailedSteps(steps: readonly ToolStep[]): number {
  let failed = 0;
  for (const step of steps) {
    if ((step.outcomes?.failed ?? 0) > 0) failed += 1;
  }
  return failed;
}

function inferStepBadge(step: ToolStep): { kind: ChatEntityKind; label: string } | null {
  const category: ToolStepCategory | undefined = step.category;
  const source = step.source?.trim();
  if (category === "skill") {
    return { kind: "skill", label: coreT`Skill` };
  }
  if (category === "mcp") {
    return { kind: "mcp", label: source ? `MCP · ${source}` : "MCP" };
  }
  if (category === "canvas") {
    return { kind: "canvas", label: coreT`Canvas` };
  }
  if (category === "web") {
    return { kind: "web", label: coreT`Web` };
  }
  if (category === "workflow") {
    return { kind: "workflow", label: coreT`Workflow` };
  }
  if (category === "file") {
    return { kind: "file", label: coreT`File` };
  }
  // Lightweight inference for persisted legacy steps that predate structured `category`.
  const lower = step.label.toLowerCase();
  if (lower.startsWith("skill ") || lower.includes("本地技能") || lower.includes("技能广场")) {
    return { kind: "skill", label: coreT`Skill` };
  }
  if (lower.startsWith("mcp ") || lower.includes("mcp")) return { kind: "mcp", label: "MCP" };
  if (
    lower.includes("workflow") ||
    lower.startsWith("schedule ") ||
    lower.includes("工作流") ||
    lower.includes("消息渠道")
  ) {
    return { kind: "workflow", label: coreT`Workflow` };
  }
  if (lower.includes("导出") || lower.includes("个人资料库") || lower.includes("工作区写入") || lower.includes("工作区读取")) {
    return { kind: "file", label: coreT`File` };
  }
  if (
    lower.includes("canvas") ||
    lower.includes("page ") ||
    lower.includes("design system") ||
    lower.includes("设计规范") ||
    lower.includes("画布") ||
    lower.includes("导入 figma") ||
    lower.includes("媒体") ||
    lower.includes("视频剪辑") ||
    lower.includes("审美习惯") ||
    lower.includes("项目管理") ||
    lower.includes("工作区诊断")
  ) {
    return { kind: "canvas", label: coreT`Canvas` };
  }
  if (
    lower.startsWith("web ") ||
    lower.startsWith("browser ") ||
    lower.includes("我的 chrome") ||
    lower.includes("灵感发现")
  ) {
    return { kind: "web", label: coreT`Web` };
  }
  return null;
}

export function ToolSteps({
  steps,
  currentIndex,
  limit,
}: {
  steps: readonly ToolStep[];
  currentIndex?: number;
  /** Show only the last `limit` steps, with a count of the earlier ones above them. */
  limit?: number;
}) {
  const { t } = useLingui();
  const hidden = limit !== undefined && steps.length > limit ? steps.length - limit : 0;
  const shown = hidden > 0 ? steps.slice(hidden) : steps;
  return (
    <div className="space-y-1" data-testid="tool-rows">
      {hidden > 0 ? (
        <div className="text-label leading-5 text-muted-foreground" data-testid="tool-rows-hidden">
          <Plural value={hidden} one="+# earlier step" other="+# earlier steps" />
        </div>
      ) : null}
      {shown.map((step, offset) => {
        const index = hidden + offset;
        const isCurrent = index === currentIndex;
        const status = resolveToolStepStatus(step, isCurrent);
        const badge = inferStepBadge(step);

        return (
          <Fragment key={index}>
            {step.note ? (
              <div className="py-1 text-body-sm text-foreground/75" data-testid="tool-step-note">
                <ChatMarkdown>{step.note}</ChatMarkdown>
              </div>
            ) : null}
            <div
              data-step-status={status}
              className={cn(
                "flex min-w-0 items-center gap-2 rounded-md py-0.5 leading-5",
                status === "failed" && "-mx-1.5 bg-destructive/[0.06] px-1.5",
              )}
            >
              <span
                className={cn(
                  "inline-flex shrink-0 items-center",
                  status === "running"
                    ? "text-foreground"
                    : status === "failed"
                      ? "text-destructive"
                      : status === "stopped"
                        ? "text-warning"
                        : "text-success",
                )}
              >
                {status === "running" ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                ) : status === "failed" ? (
                  <X className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                ) : status === "stopped" ? (
                  <PauseCircle className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
                ) : (
                  <Check className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                )}
              </span>
              {badge ? (
                <ChatEntityPill
                  kind={badge.kind}
                  surface="step-badge"
                  label={badge.label}
                  elevated={status === "failed"}
                />
              ) : null}
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-body-sm",
                  status === "running"
                    ? "text-foreground"
                    : status === "failed"
                      ? "text-destructive"
                      : "text-muted-foreground",
                )}
                title={step.label}
              >
                {step.label}
                {step.count > 1 ? ` ×${step.count}` : ""}
              </span>
              {status === "failed" ? (
                <span className="shrink-0 text-[11px] font-medium text-destructive">{t`Failed`}</span>
              ) : status === "stopped" ? (
                <span className="shrink-0 text-[11px] text-muted-foreground">{t`Stopped`}</span>
              ) : status === "running" ? (
                <span className="shrink-0 text-[11px] text-muted-foreground">{t`Running`}</span>
              ) : null}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * The tool-activity card. It starts open while the run is live and folds when the run
 * ends. The keyed default keeps manual toggles until the run changes phase.
 */
export function ToolActivityDisclosure({
  live,
  stepCount,
  failedCount = 0,
  durationMs,
  children,
}: {
  live: boolean;
  stepCount: number;
  failedCount?: number;
  durationMs?: number;
  children: ReactNode;
}) {
  const { t } = useLingui();
  if (stepCount <= 0) return null;
  const duration = formatCompactDuration(durationMs);
  const toolCount = stepCount;
  return (
    <Collapsible
      key={live ? "working" : "actions"}
      defaultOpen={live}
      data-testid="tool-activity"
      data-live={live || undefined}
      className="group"
    >
      <CollapsibleTrigger
        className={`flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 pe-1.5 text-body-sm font-medium outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
          live ? "text-foreground/75" : "text-muted-foreground"
        }`}
      >
        <ChevronRight
          aria-hidden
          size={14}
          className="transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="flex items-center gap-2">
          <span>{live ? <Trans>Working…</Trans> : <Trans>Done</Trans>}</span>
          <span>
            <Plural value={toolCount} one="# tool" other="# tools" />
          </span>
          {!live && failedCount > 0 ? (
            <span
              data-testid="tool-activity-failed-badge"
              className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium leading-4 text-destructive"
            >
              {t`${failedCount} failed`}
            </span>
          ) : null}
          {!live && duration ? (
            <span className="font-mono tabular-nums">{duration}</span>
          ) : null}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <div className="ms-[7px] mt-1 border-s border-border/80 ps-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * A tools-only message: a plain muted line between messages, not a chat bubble.
 */
export function StandaloneToolActivity({
  live,
  steps,
  stepCount,
  durationMs,
}: {
  live: boolean;
  steps: readonly ToolStep[];
  stepCount: number;
  durationMs?: number;
}) {
  if (stepCount <= 0) return null;
  return (
    <div className="flex justify-start" dir="ltr" data-testid="tool-activity-line">
      <div className="max-w-full min-w-0 ps-1">
        <ToolActivityDisclosure
          live={live}
          stepCount={stepCount}
          failedCount={countFailedSteps(steps)}
          durationMs={durationMs}
        >
          <ToolSteps
            steps={steps}
            currentIndex={live ? steps.length - 1 : undefined}
            limit={live ? LIVE_TOOL_STEP_WINDOW : undefined}
          />
        </ToolActivityDisclosure>
      </div>
    </div>
  );
}

/** A bot message whose only visible blocks are tool cards: one slim line per card, no bubble. */
export function ToolOnlyNarration({
  blocks,
  live,
}: {
  blocks: readonly ThreadMessage["blocks"][number][];
  live: boolean;
}) {
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "steps" && block.steps.length > 0 ? (
          <StandaloneToolActivity
            key={i}
            live={live}
            steps={block.steps}
            stepCount={toolStepCount(block.steps)}
            durationMs={block.durationMs}
          />
        ) : null,
      )}
    </>
  );
}
