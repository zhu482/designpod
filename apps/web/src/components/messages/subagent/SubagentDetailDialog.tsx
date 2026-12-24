import { useTimeout } from "@designpod/chat-ui/hooks";
import { ChatMarkdown } from "@designpod/chat-ui/web";
import { helperCardState } from "@designpod/core";
import { cn } from "@designpod/ui-web";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@designpod/ui-web/components/ui/dialog";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  Globe,
  MessageSquare,
  SlidersHorizontal,
  StopCircle,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { RpcClient } from "../../../lib/query/rpc";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import type { ThreadSubagentEntry } from "./subagent-utils";
import { formatDurationMs, SubagentAvatar, SubagentSpinner } from "./subagent-utils";

type SubagentDetail = Awaited<ReturnType<RpcClient["threads"]["subagentDetail"]>>;

interface TimelineItem {
  readonly id: string;
  readonly section: "parent" | "child";
  readonly icon:
    | "dot"
    | "check"
    | "doc"
    | "web"
    | "tune"
    | "running"
    | "failed"
    | "stopped"
    | "steer";
  readonly label: string;
  readonly heading: string;
  readonly summary?: string;
  readonly body: string;
  readonly artifactLabel: string;
  readonly meta?: ReadonlyArray<readonly [string, string]>;
  readonly code?: string;
}

interface TimelineLabels {
  readonly started: string;
  readonly permission: string;
  readonly readOnly: string;
  readonly fullWorkspace: string;
  readonly wakeMode: string;
  readonly waitForBatch: string;
  readonly notifyOnFinish: string;
  readonly delegatedToSubagent: string;
  readonly delegatedBrief: string;
  readonly midRunUpdate: string;
  readonly midRunSteeringDirective: string;
  readonly tool: string;
  readonly source: string;
  readonly category: string;
  readonly followUpResult: string;
  readonly finalReport: string;
  readonly followUpReport: string;
  readonly subagentReport: string;
  readonly runError: string;
  readonly executionError: string;
  readonly liveProgress: string;
  readonly working: string;
  readonly statusLabel: string;
  readonly statusCompleted: string;
  readonly statusRunning: string;
  readonly statusStopped: string;
  readonly statusFailed: string;
  readonly stepOutput: string;
}

function buildTimelineItems(
  entry: ThreadSubagentEntry,
  detail: SubagentDetail | null,
  labels: TimelineLabels,
): TimelineItem[] {
  const statusText = entry.running
    ? labels.statusRunning
    : entry.stopped
      ? labels.statusStopped
      : entry.failed
        ? labels.statusFailed
        : labels.statusCompleted;

  const items: TimelineItem[] = [
    {
      id: "parent:started",
      section: "parent",
      icon: "dot",
      label: labels.started,
      heading: entry.block.name,
      body: entry.block.task,
      artifactLabel: labels.delegatedBrief,
      meta: [
        [
          labels.permission,
          entry.block.access === "read_only" ? labels.readOnly : labels.fullWorkspace,
        ],
        [
          labels.wakeMode,
          entry.block.waitFor === "all" ? labels.waitForBatch : labels.notifyOnFinish,
        ],
      ],
    },
    {
      id: "parent:delegated",
      section: "parent",
      icon: "check",
      label: labels.delegatedToSubagent,
      heading: labels.delegatedBrief,
      body: entry.block.task,
      artifactLabel: labels.delegatedBrief,
      meta: [
        [labels.statusLabel, statusText],
        [
          labels.permission,
          entry.block.access === "read_only" ? labels.readOnly : labels.fullWorkspace,
        ],
      ],
    },
  ];

  if (detail && detail.runs.length > 0) {
    detail.runs.forEach((run, runIndex) => {
      for (const steer of run.steerMessages) {
        items.push({
          id: `steer:${steer.id}`,
          section: "child",
          icon: "steer",
          label: labels.midRunUpdate,
          heading: labels.midRunSteeringDirective,
          body: steer.text,
          artifactLabel: labels.midRunUpdate,
        });
      }
      for (const step of run.steps) {
        const icon: TimelineItem["icon"] =
          step.status === "running"
            ? "running"
            : step.status === "failed"
              ? "failed"
              : step.status === "stopped"
                ? "stopped"
                : step.category === "web"
                  ? "web"
                  : step.category === "file"
                    ? "doc"
                    : step.category === "skill" || step.category === "workflow"
                      ? "tune"
                      : "check";
        const meta: Array<[string, string]> = [];
        if (step.tool) meta.push([labels.tool, step.tool]);
        if (step.source) meta.push([labels.source, step.source]);
        if (step.category) meta.push([labels.category, step.category]);
        const summaries = (step.calls ?? [])
          .map((call) => call.summary || call.arguments)
          .filter(Boolean);
        items.push({
          id: step.id,
          section: "child",
          icon,
          label: step.label,
          heading: step.label,
          body: step.note || summaries[0] || step.label,
          artifactLabel: step.source || step.tool || labels.stepOutput,
          ...(meta.length > 0 ? { meta } : {}),
          ...(summaries.length > 0 ? { code: summaries.join("\n\n") } : {}),
        });
      }
      if (run.replyText) {
        items.push({
          id: `${run.runId}:reply`,
          section: "child",
          icon: run.status === "failed" ? "failed" : "check",
          label: runIndex > 0 ? labels.followUpResult : labels.finalReport,
          heading: runIndex > 0 ? labels.followUpReport : labels.subagentReport,
          body: run.replyText,
          artifactLabel: runIndex > 0 ? labels.followUpReport : labels.subagentReport,
          meta: [
            [
              labels.permission,
              entry.block.access === "read_only" ? labels.readOnly : labels.fullWorkspace,
            ],
            [labels.statusLabel, statusText],
          ],
        });
      } else if (run.error) {
        items.push({
          id: `${run.runId}:error`,
          section: "child",
          icon: "failed",
          label: labels.runError,
          heading: labels.executionError,
          body: run.error,
          artifactLabel: labels.executionError,
        });
      }
    });
  } else {
    const { body, stopped, failed } = helperCardState(entry.block);
    if (body) {
      items.push({
        id: "fallback:result",
        section: "child",
        icon: entry.running ? "running" : failed ? "failed" : stopped ? "stopped" : "check",
        label: entry.running ? labels.liveProgress : labels.finalReport,
        heading: entry.running ? labels.working : labels.subagentReport,
        body,
        artifactLabel: entry.running ? labels.liveProgress : labels.subagentReport,
        meta: [
          [
            labels.permission,
            entry.block.access === "read_only" ? labels.readOnly : labels.fullWorkspace,
          ],
          [labels.statusLabel, statusText],
        ],
      });
    }
  }

  return items;
}

function StepIcon({ icon }: { icon: TimelineItem["icon"] }) {
  if (icon === "dot") {
    return <span className="size-2 rounded-full bg-faint-foreground" />;
  }
  if (icon === "running") {
    return <SubagentSpinner />;
  }
  if (icon === "failed") {
    return <AlertCircle className="size-[15px] text-destructive" />;
  }
  if (icon === "stopped") {
    return <StopCircle className="size-[15px] text-destructive" />;
  }
  if (icon === "doc") {
    return <FileText className="size-[15px] text-muted-foreground" />;
  }
  if (icon === "web") {
    return <Globe className="size-[15px] text-muted-foreground" />;
  }
  if (icon === "tune") {
    return <SlidersHorizontal className="size-[15px] text-muted-foreground" />;
  }
  if (icon === "steer") {
    return <MessageSquare className="size-[15px] text-foreground/80" />;
  }
  return <CheckCircle2 className="size-[15px] text-success" />;
}

/**
 * Monochrome 2-column subagent detail modal matching DesignPod's crisp white & mist studio
 * hierarchy: pure-white header & detail pane (`bg-dialog` / `bg-card`), soft-mist left execution
 * trace (`bg-background/70`), rounded-[24px] shell, and real supported actions only.
 */
export function SubagentDetailDialog({
  entry,
  target,
  onClose,
  onStop,
}: {
  entry: ThreadSubagentEntry | null;
  target: { botId: string } | { groupId: string } | null;
  onClose: () => void;
  onStop?: (entry: ThreadSubagentEntry) => Promise<unknown>;
}) {
  const { t } = useLingui();
  const rpc = useSpaceRpc();
  const [detail, setDetail] = useState<SubagentDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [copied, setCopied] = useState(false);

  const messageId = entry?.messageId;
  const statusSignal = `${entry?.block.status ?? ""}:${entry?.block.result ?? ""}`;
  const targetBotId = target && "botId" in target ? target.botId : undefined;
  const targetGroupId = target && "groupId" in target ? target.groupId : undefined;

  useEffect(() => {
    setSelectedId(null);
    setCopied(false);
  }, [messageId]);

  useEffect(() => {
    if (!messageId || messageId.startsWith("subagent:") || (!targetBotId && !targetGroupId)) {
      setDetail(null);
      return;
    }
    const rpcTarget = targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! };
    let cancelled = false;
    setLoading(true);
    rpc.threads
      .subagentDetail({ ...rpcTarget, messageId })
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, messageId, statusSignal, targetBotId, targetGroupId]);

  const labels = useMemo<TimelineLabels>(
    () => ({
      started: t`Started`,
      permission: t`Permission`,
      readOnly: t`Read-only`,
      fullWorkspace: t`Full workspace`,
      wakeMode: t`Wake mode`,
      waitForBatch: t`Wait for batch`,
      notifyOnFinish: t`Notify on finish`,
      delegatedToSubagent: t`Delegated to subagent`,
      delegatedBrief: t`Delegated Brief`,
      midRunUpdate: t`Mid-run update`,
      midRunSteeringDirective: t`Mid-run Steering Directive`,
      tool: t`Tool`,
      source: t`Source`,
      category: t`Category`,
      followUpResult: t`Follow-up result`,
      finalReport: t`Final report`,
      followUpReport: t`Follow-up Report`,
      subagentReport: t`Subagent Report`,
      runError: t`Run error`,
      executionError: t`Execution Error`,
      liveProgress: t`Live progress`,
      working: t`Working…`,
      statusLabel: t`Status`,
      statusCompleted: t`Completed`,
      statusRunning: t`Running`,
      statusStopped: t`Stopped`,
      statusFailed: t`Failed`,
      stepOutput: t`Step output`,
    }),
    [t],
  );

  const items = useMemo(
    () => (entry ? buildTimelineItems(entry, detail, labels) : []),
    [entry, detail, labels],
  );

  const activeItem = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((item) => item.id === selectedId) ?? items[items.length - 1] ?? null;
  }, [items, selectedId]);

  const parentItems = items.filter((item) => item.section === "parent");
  const childItems = items.filter((item) => item.section === "child");

  const durationLabel = useMemo(() => {
    const lastRun = detail?.runs[detail.runs.length - 1];
    if (!lastRun) return null;
    return formatDurationMs(lastRun.startedAt, lastRun.completedAt);
  }, [detail]);

  useTimeout(() => setCopied(false), copied ? 1800 : null);

  const handleCopyActive = () => {
    if (!activeItem) return;
    const textToCopy =
      activeItem.code && activeItem.code !== activeItem.body
        ? `${activeItem.body}\n\n${activeItem.code}`
        : activeItem.body;
    navigator.clipboard?.writeText(textToCopy).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  return (
    <Dialog open={Boolean(entry)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="xl"
        showCloseButton={false}
        overlayClassName="bg-primary/15 backdrop-blur-[2px]"
        data-testid="subagent-detail-dialog"
        className="h-[640px] w-[920px] max-w-[calc(100%-2rem)] overflow-hidden rounded-[24px] border border-border bg-dialog p-0 shadow-[0_24px_60px_-12px_rgba(17,17,17,0.18)]"
      >
        {entry ? (
          <>
            {/* Header — Pure White (`bg-dialog`) */}
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border bg-dialog px-6 py-4">
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] leading-[16px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/75 px-2.5 py-0.5 font-medium text-foreground">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        entry.running
                          ? "bg-success motion-safe:animate-pulse"
                          : entry.failed || entry.stopped
                            ? "bg-destructive"
                            : "bg-success",
                      )}
                    />
                    <span>
                      {entry.running ? (
                        <Trans>Running</Trans>
                      ) : entry.stopped ? (
                        <Trans>Stopped</Trans>
                      ) : entry.failed ? (
                        <Trans>Failed</Trans>
                      ) : (
                        <Trans>Completed</Trans>
                      )}
                    </span>
                  </span>

                  <span className="rounded-full border border-border bg-background/75 px-2.5 py-0.5 text-muted-foreground">
                    {entry.block.access === "read_only" ? (
                      <Trans>Read-only</Trans>
                    ) : (
                      <Trans>Full workspace</Trans>
                    )}
                  </span>

                  {entry.block.waitFor === "all" ? (
                    <span className="rounded-full border border-border bg-background/75 px-2.5 py-0.5 text-muted-foreground">
                      <Trans>Wait for batch</Trans>
                    </span>
                  ) : null}

                  {entry.timeLabel || durationLabel ? (
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {[entry.timeLabel, durationLabel ? t`Duration ${durationLabel}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : null}
                </div>

                <DialogTitle className="truncate text-[18px] leading-[24px] font-semibold tracking-[-0.2px] text-foreground">
                  {entry.block.name}
                </DialogTitle>
              </div>

              <DialogClose
                aria-label={t`Close`}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-background/75 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-[17px]" aria-hidden="true" />
              </DialogClose>
            </header>

            {/* Split Body */}
            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[296px_1fr]">
              {/* Left Execution Timeline — Soft Mist (`bg-background/70`) */}
              <aside className="flex flex-col gap-1.5 overflow-y-auto border-b border-border bg-background/70 p-4 md:border-r md:border-b-0">
                <div className="px-2.5 py-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  <Trans>Execution trace</Trans>
                </div>

                <div className="flex flex-col gap-1.5">
                  {parentItems.map((item) => {
                    const isActive = activeItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(item.id);
                          setCopied(false);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] px-3 text-left text-[12.5px] leading-[18px] transition-colors",
                          isActive
                            ? "border border-border bg-card py-2.5 font-medium text-foreground shadow-xs"
                            : "py-2 text-muted-foreground hover:bg-card/70 hover:text-foreground",
                        )}
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          <StepIcon icon={item.icon} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="my-1.5 border-t border-border/70" />

                <div className="flex items-center gap-2 px-2.5 py-1 text-[11.5px] font-semibold text-foreground">
                  <SubagentAvatar
                    seed={entry.block.name || entry.block.agentId}
                    running={entry.running}
                    size={18}
                  />
                  <span className="truncate">
                    <Trans>Subagent</Trans> · {entry.block.name}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  {childItems.map((item) => {
                    const isActive = activeItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(item.id);
                          setCopied(false);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] px-3 text-left text-[12.5px] leading-[18px] transition-colors",
                          isActive
                            ? "border border-border bg-card py-2.5 font-medium text-foreground shadow-xs"
                            : "py-2 text-muted-foreground hover:bg-card/70 hover:text-foreground",
                        )}
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          <StepIcon icon={item.icon} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                  {loading && childItems.length === 0 ? (
                    <div className="flex items-center gap-2 px-3 py-2 text-[12px] text-muted-foreground">
                      <SubagentSpinner />
                      <span>
                        <Trans>Loading steps…</Trans>
                      </span>
                    </div>
                  ) : null}
                </div>
              </aside>

              {/* Right Detail Pane — Pure White (`bg-card`) */}
              <section className="flex min-h-0 min-w-0 flex-col gap-5 overflow-y-auto bg-card p-6">
                {activeItem ? (
                  <>
                    <div className="flex flex-col gap-2">
                      <h3 className="text-[18px] leading-[24px] font-semibold tracking-[-0.2px] text-foreground">
                        {activeItem.heading}
                      </h3>
                      {activeItem.summary ? (
                        <p className="text-[13.5px] leading-relaxed text-muted-foreground">
                          {activeItem.summary}
                        </p>
                      ) : null}
                    </div>

                    {activeItem.meta && activeItem.meta.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {activeItem.meta.map(([label, value]) => (
                          <div
                            key={label}
                            className="flex items-center justify-between gap-2 rounded-[16px] border border-border bg-background/75 px-3.5 py-2.5"
                          >
                            <span className="text-[12px] text-muted-foreground">{label}</span>
                            <span className="truncate font-mono text-[12px] font-medium text-foreground">
                              {value}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {/* Structured Output Block — Soft Mist (`bg-background/75`) */}
                    <div className="overflow-hidden rounded-[16px] border border-border bg-background/75">
                      <div className="flex items-center justify-between border-b border-border/80 px-4 py-2 text-[11.5px] text-muted-foreground">
                        <span className="truncate font-mono">{activeItem.artifactLabel}</span>
                        <button
                          type="button"
                          onClick={handleCopyActive}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 transition-colors hover:text-foreground"
                        >
                          {copied ? (
                            <>
                              <Check className="size-3.5 text-success" aria-hidden="true" />
                              <span>
                                <Trans>Copied</Trans>
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-3.5" aria-hidden="true" />
                              <span>
                                <Trans>Copy</Trans>
                              </span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="min-w-0 p-4 text-[13px] leading-relaxed text-foreground">
                        <ChatMarkdown streaming={entry.running}>{activeItem.body}</ChatMarkdown>
                        {activeItem.code && activeItem.code !== activeItem.body ? (
                          <pre className="mt-3 overflow-x-auto rounded-[12px] border border-border/80 bg-card p-3.5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-foreground">
                            {activeItem.code}
                          </pre>
                        ) : null}
                      </div>
                    </div>
                  </>
                ) : null}
              </section>
            </div>

            {/* Footer — Subtle Mist (`bg-background/60`) */}
            <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-border bg-background/60 px-6 py-3.5">
              <span className="text-[12.5px] text-muted-foreground">
                {entry.running ? (
                  <Trans>
                    Subagent is running in the background. You can stop it anytime or wait for its
                    report.
                  </Trans>
                ) : entry.stopped ? (
                  <Trans>Task stopped. Execution steps prior to stopping are preserved.</Trans>
                ) : (
                  <Trans>Execution trace and output are saved in this conversation.</Trans>
                )}
              </span>

              <div className="flex shrink-0 items-center gap-2">
                {entry.running && onStop && !entry.messageId.startsWith("subagent:") ? (
                  <button
                    type="button"
                    disabled={stopping}
                    onClick={() => {
                      setStopping(true);
                      onStop(entry).finally(() => setStopping(false));
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-[12.5px] leading-none font-medium text-destructive transition-colors hover:border-destructive hover:bg-destructive hover:text-destructive-foreground disabled:opacity-50"
                  >
                    <Trans>Stop task</Trans>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12.5px] leading-none font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  <Trans>Close</Trans>
                </button>
              </div>
            </footer>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
