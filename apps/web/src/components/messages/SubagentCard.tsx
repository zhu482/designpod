import { ChatMarkdown } from "@designpod/chat-ui/web";
import type { ThreadMessage } from "@designpod/contracts";
import { helperCardState } from "@designpod/core";
import { cn } from "@designpod/ui-web";
import { Button } from "@designpod/ui-web/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@designpod/ui-web/components/ui/collapsible";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useState } from "react";
import { SubagentAvatar } from "./subagent/subagent-utils";

type SubagentBlock = Extract<ThreadMessage["blocks"][number], { kind: "subagent" }>;

// Remember open state by agent id across live-card -> saved-message transitions.
const openHelpers = new Set<string>();

export interface SubagentInlineItem {
  readonly messageId: string;
  readonly block: SubagentBlock;
  readonly onStop?: () => Promise<unknown>;
  readonly onInspect?: () => void;
}

/**
 * Quiet, borderless inline subagent trace for the chat stream (GPT/Codex-style weak presence).
 * Single or parallel subagents collapse to one muted line with mini pastel glyphs; expanding
 * reveals a hairline vertical timeline where any subagent can be opened in the detail modal.
 */
export function SubagentInlineGroup({ items }: { items: readonly SubagentInlineItem[] }) {
  const { t } = useLingui();
  const groupKey = items.map((item) => item.block.agentId).join("|");
  const [open, setOpen] = useState(() => openHelpers.has(groupKey));
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const anyRunning = items.some((item) => item.block.status === "running");
  const allStopped = items.every((item) => helperCardState(item.block).stopped);
  const anyFailed = items.some((item) => helperCardState(item.block).failed);

  const names = items.map((item) => item.block.name);
  const joinedNames =
    names.length <= 1
      ? (names[0] ?? "")
      : names.length === 2
        ? `${names[0]}、${names[1]}`
        : `${names.slice(0, -1).join("、")} ${t`and`} ${names[names.length - 1]}`;

  const statusSuffix = anyRunning
    ? t`working`
    : allStopped
      ? t`stopped`
      : anyFailed
        ? t`failed`
        : t`completed`;

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        if (next) openHelpers.add(groupKey);
        else openHelpers.delete(groupKey);
        setOpen(next);
      }}
      data-testid="subagent-card"
      className="max-w-full py-0.5"
    >
      <div className="inline-flex max-w-full items-center gap-1">
        <CollapsibleTrigger className="group inline-flex max-w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] leading-5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="inline-flex shrink-0 items-center">
            {items.slice(0, 4).map((item, idx) => (
              <span
                key={item.block.agentId}
                className={cn(
                  "inline-flex rounded-full ring-[1.5px] ring-card",
                  idx > 0 && "-ml-1.5",
                )}
              >
                <SubagentAvatar
                  seed={item.block.name || item.block.agentId}
                  running={item.block.status === "running"}
                  size={18}
                />
              </span>
            ))}
          </span>
          <span data-testid="subagent-task" className="truncate" dir="auto">
            {joinedNames} {statusSuffix}
          </span>
          <ChevronDown
            data-testid="subagent-chevron"
            aria-hidden
            size={13}
            className={cn(
              "shrink-0 text-muted-foreground/80 transition-transform duration-150 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        {!open && items.length === 1 && items[0]?.block.status === "running" && items[0].onStop ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-5 shrink-0 rounded-full px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={stoppingId === items[0].block.agentId}
            onClick={() => {
              const target = items[0]!;
              setStoppingId(target.block.agentId);
              target.onStop?.().catch(() => setStoppingId(null));
            }}
          >
            <Trans>Stop</Trans>
          </Button>
        ) : null}
      </div>

      <CollapsibleContent>
        <div className="mt-1 ml-[9px] space-y-2 border-l border-border/80 py-1 pl-3.5">
          {items.map((item) => {
            const { block, onStop, onInspect } = item;
            const running = block.status === "running";
            const { stopped, failed, body } = helperCardState(block);
            const isStopping = stoppingId === block.agentId;
            return (
              <div key={block.agentId} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] leading-5 text-muted-foreground">
                  <SubagentAvatar seed={block.name || block.agentId} running={running} size={17} />
                  {onInspect ? (
                    <button
                      type="button"
                      onClick={onInspect}
                      className="cursor-pointer font-medium text-foreground/85 transition-colors hover:text-foreground hover:underline"
                    >
                      {block.name}
                    </button>
                  ) : (
                    <span className="font-medium text-foreground/85">{block.name}</span>
                  )}
                  <span>
                    {running ? (
                      <Trans>started working</Trans>
                    ) : stopped ? (
                      <Trans>stopped</Trans>
                    ) : failed ? (
                      <Trans>failed</Trans>
                    ) : (
                      <Trans>completed</Trans>
                    )}
                  </span>
                  {block.access === "read_only" ? (
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10.5px] leading-none text-muted-foreground">
                      <Trans>Read-only</Trans>
                    </span>
                  ) : null}
                  {running && onStop ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 rounded-full px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={isStopping}
                      onClick={() => {
                        setStoppingId(block.agentId);
                        onStop().catch(() => setStoppingId(null));
                      }}
                    >
                      <Trans>Stop</Trans>
                    </Button>
                  ) : null}
                  {onInspect ? (
                    <button
                      type="button"
                      onClick={onInspect}
                      className="cursor-pointer text-[11.5px] text-muted-foreground/80 transition-colors hover:text-foreground"
                    >
                      <Trans>Details</Trans> →
                    </button>
                  ) : null}
                </div>

                <div className="flex items-start gap-1.5 pl-5 text-[12px] leading-5 text-muted-foreground/85">
                  <MessageCircle className="mt-1 size-3 shrink-0 opacity-60" aria-hidden="true" />
                  <span className="wrap-anywhere" dir="auto">
                    {block.task}
                  </span>
                </div>

                {body && !onInspect ? (
                  <div
                    data-testid="subagent-body"
                    className="pl-5 text-[12.5px] leading-relaxed text-foreground/75"
                  >
                    <ChatMarkdown streaming={running}>{body}</ChatMarkdown>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Single subagent inline trace entry — delegates cleanly to SubagentInlineGroup so single
 * and parallel subagents share one consistent quiet visual language.
 */
export function SubagentCard({
  block,
  onStop,
  onInspect,
  messageId = block.agentId,
}: {
  block: SubagentBlock;
  /** Stops this background helper; absent for a helper inside a turn. */
  onStop?: () => Promise<unknown>;
  /** Opens the detail dialog for this subagent. */
  onInspect?: () => void;
  messageId?: string;
}) {
  return (
    <SubagentInlineGroup
      items={[
        {
          messageId,
          block,
          ...(onStop ? { onStop } : {}),
          ...(onInspect ? { onInspect } : {}),
        },
      ]}
    />
  );
}
