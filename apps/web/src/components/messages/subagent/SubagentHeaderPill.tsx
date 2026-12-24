import { cn, Popover, PopoverContent, PopoverTrigger } from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, ChevronDown, StopCircle, X } from "lucide-react";
import { useState } from "react";
import type { SubagentTimeBucket, ThreadSubagentEntry } from "./subagent-utils";
import { SubagentAvatar, SubagentSpinner } from "./subagent-utils";

/**
 * Compact header toolbar trigger + crisp time-grouped task popover.
 * Styled to match the adjacent 28px ghost icon buttons in the chat header (zero heavy pill chrome).
 */
export function SubagentHeaderPill({
  entries,
  onSelectEntry,
  onStopEntry,
  align = "end",
  className,
}: {
  entries: readonly ThreadSubagentEntry[];
  onSelectEntry: (entry: ThreadSubagentEntry) => void;
  onStopEntry?: (entry: ThreadSubagentEntry) => Promise<unknown>;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Partial<Record<SubagentTimeBucket, boolean>>>({
    yesterday: true,
    earlier: true,
  });
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  if (entries.length === 0) return null;

  const runningEntries = entries.filter((entry) => entry.running);
  const totalCount = entries.length;
  const runningCount = runningEntries.length;
  const triggerAvatars = (runningEntries.length > 0 ? runningEntries : entries).slice(0, 3);

  const runningGroup = entries.filter((entry) => entry.bucket === "running");
  const historyGroups: Array<{
    key: Exclude<SubagentTimeBucket, "running">;
    label: string;
    items: ThreadSubagentEntry[];
  }> = [
    {
      key: "today" as const,
      label: t`Today`,
      items: entries.filter((entry) => entry.bucket === "today"),
    },
    {
      key: "yesterday" as const,
      label: t`Yesterday`,
      items: entries.filter((entry) => entry.bucket === "yesterday"),
    },
    {
      key: "earlier" as const,
      label: t`Earlier`,
      items: entries.filter((entry) => entry.bucket === "earlier"),
    },
  ].filter((group) => group.items.length > 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="subagent-header-pill"
        title={t`Subagent tasks`}
        aria-label={t`Subagent tasks`}
        className={cn(
          "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-1.5 pr-2 text-[12px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          runningCount > 0
            ? "bg-success/10 text-foreground hover:bg-success/15"
            : open
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          className,
        )}
      >
        <span className="inline-flex items-center">
          {triggerAvatars.map((entry, idx) => (
            <span
              key={entry.messageId}
              className={cn(
                "inline-flex rounded-full ring-[1.5px] ring-card",
                idx > 0 && "-ml-1.5",
              )}
            >
              <SubagentAvatar
                seed={entry.block.name || entry.block.agentId}
                running={entry.running}
                size={18}
              />
            </span>
          ))}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[11.5px] leading-none tabular-nums">
          {runningCount > 0 ? (
            <>
              <span className="size-1.5 rounded-full bg-success motion-safe:animate-pulse" />
              <span>
                {runningCount}/{totalCount}
              </span>
            </>
          ) : (
            <span>{totalCount}</span>
          )}
        </span>
      </PopoverTrigger>

      <PopoverContent
        align={align}
        sideOffset={6}
        data-testid="subagent-header-popover"
        className="w-[316px] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-[16px] border border-border bg-popover p-0 shadow-[0_10px_28px_-6px_rgba(17,17,17,0.14)] ring-0"
      >
        {/* Compact Header */}
        <div className="flex items-center justify-between border-b border-border/75 bg-popover px-3.5 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[12.5px] leading-[18px] font-semibold text-foreground">
              <Trans>Subagent tasks</Trans>
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {runningCount > 0
                ? t`${runningCount} running · ${totalCount} total`
                : t`${totalCount} total`}
            </span>
          </div>
          <button
            type="button"
            aria-label={t`Close`}
            onClick={() => setOpen(false)}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Compact Body */}
        <div className="flex max-h-[400px] flex-col gap-2 overflow-y-auto bg-popover p-2">
          {/* Running Group */}
          {runningGroup.length > 0 ? (
            <section className="flex flex-col gap-1">
              <div className="flex items-center justify-between px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-success" />
                  <span>
                    <Trans>In progress</Trans> · {runningGroup.length}
                  </span>
                </span>
                <span className="font-mono text-[10.5px] tabular-nums">
                  <Trans>Live</Trans>
                </span>
              </div>

              {runningGroup.map((entry) => {
                const canStop = Boolean(onStopEntry) && !entry.messageId.startsWith("subagent:");
                const isStopping = stoppingId === entry.messageId;
                return (
                  <div
                    key={entry.messageId}
                    data-testid="subagent-popover-row"
                    className="group flex flex-col gap-1 rounded-[12px] border border-border bg-background/75 p-2.5 transition-colors hover:border-faint-foreground/55"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSelectEntry(entry);
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="relative shrink-0">
                          <SubagentAvatar
                            seed={entry.block.name || entry.block.agentId}
                            running={entry.running}
                            size={22}
                          />
                          <span className="absolute -right-0.5 -bottom-0.5 flex size-2.5 items-center justify-center rounded-full bg-card">
                            <SubagentSpinner className="size-2 border-[1.25px]" />
                          </span>
                        </span>
                        <span
                          className="truncate text-[12.5px] leading-[17px] font-medium text-foreground"
                          dir="auto"
                        >
                          {entry.block.name}
                        </span>
                      </button>
                      {canStop ? (
                        <button
                          type="button"
                          disabled={isStopping}
                          onClick={() => {
                            setStoppingId(entry.messageId);
                            onStopEntry?.(entry).finally(() => setStoppingId(null));
                          }}
                          className="shrink-0 cursor-pointer rounded-full border border-border bg-card px-2 py-0.5 text-[10.5px] leading-none font-medium text-destructive transition-colors duration-120 hover:border-destructive hover:bg-destructive hover:text-destructive-foreground disabled:opacity-50"
                        >
                          <Trans>Stop</Trans>
                        </button>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onSelectEntry(entry);
                      }}
                      className="flex cursor-pointer flex-col gap-1 pl-7.5 text-left"
                    >
                      <p
                        className="truncate text-[11.5px] leading-[16px] text-muted-foreground"
                        dir="auto"
                      >
                        {entry.summary}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] leading-[14px] text-muted-foreground">
                        <span className="font-mono text-foreground/85 tabular-nums">
                          {entry.timeLabel || <Trans>Running</Trans>}
                        </span>
                        <span className="rounded-full border border-border bg-card px-1.5 py-0.5 leading-none">
                          {entry.block.access === "read_only" ? (
                            <Trans>Read-only</Trans>
                          ) : (
                            <Trans>Full</Trans>
                          )}
                        </span>
                        {entry.block.waitFor === "all" ? (
                          <span className="rounded-full border border-border bg-card px-1.5 py-0.5 leading-none">
                            <Trans>Wait for batch</Trans>
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </div>
                );
              })}
            </section>
          ) : null}

          {/* Time-Grouped History */}
          {historyGroups.map((group, groupIndex) => {
            const isCollapsed = Boolean(collapsed[group.key]);
            return (
              <section
                key={group.key}
                className={cn(
                  "flex flex-col gap-0.5",
                  (groupIndex > 0 || runningGroup.length > 0) && "border-t border-border/60 pt-1.5",
                )}
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                  }
                  className="flex w-full cursor-pointer items-center justify-between rounded-[6px] px-1.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-background/75 hover:text-foreground"
                >
                  <span>
                    {group.label} · {group.items.length}
                  </span>
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={cn("transition-transform duration-120", isCollapsed && "-rotate-90")}
                  />
                </button>

                {!isCollapsed ? (
                  <div className="flex flex-col gap-0.5">
                    {group.items.map((entry) => (
                      <div key={entry.messageId} data-testid="subagent-popover-row">
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            onSelectEntry(entry);
                          }}
                          className="group flex w-full cursor-pointer items-start gap-2 rounded-[10px] px-2 py-2 text-left transition-colors hover:bg-background/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="relative mt-0.5 shrink-0">
                            <SubagentAvatar
                              seed={entry.block.name || entry.block.agentId}
                              size={22}
                            />
                            <span className="absolute -right-0.5 -bottom-0.5 flex size-3 items-center justify-center rounded-full bg-card">
                              {entry.stopped ? (
                                <StopCircle
                                  className="size-2.5 text-destructive"
                                  aria-hidden="true"
                                />
                              ) : entry.failed ? (
                                <AlertCircle
                                  className="size-2.5 text-destructive"
                                  aria-hidden="true"
                                />
                              ) : (
                                <CheckCircle2
                                  className={cn(
                                    "size-2.5",
                                    group.key === "today"
                                      ? "text-success"
                                      : "text-muted-foreground",
                                  )}
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                          </span>

                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="truncate text-[12.5px] leading-[17px] font-medium text-foreground"
                                dir="auto"
                              >
                                {entry.block.name}
                              </span>
                              <span className="shrink-0 text-[10.5px] font-medium text-foreground opacity-0 transition-opacity group-hover:opacity-100">
                                <Trans>Details</Trans> →
                              </span>
                            </div>

                            <p
                              className="truncate text-[11.5px] leading-[16px] text-muted-foreground"
                              dir="auto"
                            >
                              {entry.summary}
                            </p>

                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] leading-[14px] text-muted-foreground">
                              {entry.timeLabel ? (
                                <span className="font-mono tabular-nums">{entry.timeLabel}</span>
                              ) : null}
                              <span className="rounded-full border border-border/60 bg-muted/75 px-1.5 py-0.5 leading-none">
                                {entry.block.access === "read_only" ? (
                                  <Trans>Read-only</Trans>
                                ) : (
                                  <Trans>Full</Trans>
                                )}
                              </span>
                            </div>
                          </div>
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
