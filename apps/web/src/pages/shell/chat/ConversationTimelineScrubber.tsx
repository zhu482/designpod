import { i18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type { ThreadMessage } from "@opendesignbot/contracts";
import type { RefObject } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TimelineNode } from "./conversation-timeline";
import { buildConversationTurns, buildTimelineNodes } from "./conversation-timeline";

const MIN_TURNS_TO_SHOW = 3;
/** Fixed distance from the left edge of the chat area to the tick rail (never moves on wide screens). */
const LEFT_GAP_PX = 16;
/** Maximum visual width of the tick rail (hovered turn dot = 6px). */
const TICK_VISUAL_WIDTH_PX = 6;
/** Minimum safe clearance between the tick rail and message bubbles (matches LEFT_GAP_PX). */
const MIN_RIGHT_GAP_PX = LEFT_GAP_PX;
/** Total left gutter required before hiding (16 + 6 + 16 = 38px). */
const _MIN_GUTTER_PX = LEFT_GAP_PX + TICK_VISUAL_WIDTH_PX + MIN_RIGHT_GAP_PX;
const POPOVER_CLOSE_DELAY_MS = 120;

function formatTimeHHMM(createdAt: string, locale: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleTimeString(locale || undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

function formatClusterRange(startAt: string, endAt: string, locale: string): string {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime())) return "";
  const isSameDay =
    !Number.isNaN(end.getTime()) &&
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  try {
    const dayStr = start.toLocaleDateString(locale || undefined, {
      month: "short",
      day: "numeric",
    });
    const startTime = formatTimeHHMM(startAt, locale);
    const endTime = formatTimeHHMM(endAt, locale);
    if (isSameDay) {
      return startTime === endTime
        ? `${dayStr} · ${startTime}`
        : `${dayStr} ${startTime} – ${endTime}`;
    }
    const endDayStr = end.toLocaleDateString(locale || undefined, {
      month: "short",
      day: "numeric",
    });
    return `${dayStr} ${startTime} – ${endDayStr} ${endTime}`;
  } catch {
    return formatTimeHHMM(startAt, locale);
  }
}

/**
 * Whisper-quiet conversation timeline scrubber rendered in the left margin of
 * full Chat mode when native scrollbars are hidden.
 */
export const ConversationTimelineScrubber = memo(function ConversationTimelineScrubber({
  messages,
  scrollRef,
  onJumpToMessage,
}: {
  messages: readonly ThreadMessage[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onJumpToMessage: (messageId: string) => void;
}) {
  const { t } = useLingui();
  const locale = i18n.locale || "en";

  const overlayRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const lastHoveredButtonRef = useRef<HTMLButtonElement | null>(null);

  const [hoveredIndex, setHoveredIndex] = useState<number>(-1);
  const [popoverTop, setPopoverTop] = useState<number>(12);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [hasRoom, setHasRoom] = useState<boolean>(true);

  const photoLabel = t`Photo`;
  const attachmentLabel = t`Attachment`;
  const messageLabel = t`Message`;

  const turns = useMemo(
    () =>
      buildConversationTurns(messages, {
        photo: photoLabel,
        attachment: attachmentLabel,
        message: messageLabel,
      }),
    [attachmentLabel, messageLabel, messages, photoLabel],
  );

  const nodes = useMemo(() => buildTimelineNodes(turns), [turns]);

  const firstTurnIndex = useMemo(() => nodes.findIndex((node) => node.kind === "turn"), [nodes]);

  // Keep rail docked left with fixed LEFT_GAP_PX; compress right gap until it shrinks below MIN_RIGHT_GAP_PX
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateRoom = () => {
      const width = el.clientWidth;
      // Preserve visibility in JSDOM (clientWidth === 0) while hiding narrow split panes
      if (width === 0) {
        setHasRoom(true);
        return;
      }
      const paddingLeft = Number.parseFloat(window.getComputedStyle(el).paddingLeft) || 0;
      const rightGap = paddingLeft - (LEFT_GAP_PX + TICK_VISUAL_WIDTH_PX);
      setHasRoom(rightGap >= MIN_RIGHT_GAP_PX);
    };
    updateRoom();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateRoom);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);

  // Track active turn closest to the top-third reading focal line
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || turns.length < MIN_TURNS_TO_SHOW) {
      setActiveTurnId(null);
      return;
    }

    let rafId = 0;
    const measureActive = () => {
      rafId = 0;
      const containerRect = el.getBoundingClientRect();
      if (containerRect.height === 0) {
        setActiveTurnId(turns.at(-1)?.id ?? null);
        return;
      }
      const focalY = containerRect.top + containerRect.height * 0.35;
      let bestId: string | null = turns[0]?.id ?? null;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const turn of turns) {
        const row = el.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(turn.messageId)}"]`,
        );
        if (!row) continue;
        const rect = row.getBoundingClientRect();
        const midY = rect.top + Math.min(rect.height, 140) * 0.5;
        const dist = Math.abs(midY - focalY);
        if (dist < bestDistance) {
          bestDistance = dist;
          bestId = turn.id;
        }
      }
      setActiveTurnId(bestId);
    };

    measureActive();
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(measureActive);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scrollRef, turns]);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setHoveredIndex(-1);
    }, POPOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  const positionPopoverForButton = useCallback((button: HTMLButtonElement | null) => {
    const overlay = overlayRef.current;
    const pop = popoverRef.current;
    if (!overlay || !button) return;
    const overlayRect = overlay.getBoundingClientRect();
    const btnRect = button.getBoundingClientRect();
    const popHeight = pop?.offsetHeight || 128;
    const maxTop = Math.max(12, overlayRect.height - popHeight - 12);
    const desired = btnRect.top - overlayRect.top + btnRect.height / 2 - popHeight / 2;
    setPopoverTop(Math.max(12, Math.min(maxTop, desired)));
  }, []);

  useEffect(() => {
    if (hoveredIndex >= 0) {
      positionPopoverForButton(lastHoveredButtonRef.current);
    }
  }, [hoveredIndex, positionPopoverForButton]);

  if (turns.length < MIN_TURNS_TO_SHOW || !hasRoom) {
    return null;
  }

  const hoveredNode: TimelineNode | undefined = hoveredIndex >= 0 ? nodes[hoveredIndex] : undefined;
  const popoverVisible = hoveredNode !== undefined;

  return (
    <div
      ref={overlayRef}
      data-testid="conversation-timeline-scrubber"
      className="pointer-events-none absolute inset-y-0 start-0 z-20 hidden w-[340px] md:block print:hidden"
    >
      {/* Left-docked 38px hit gutter (center 19px -> 16px fixed left margin to 6px dot) */}
      <nav
        aria-label={t`Conversation timeline`}
        data-open={popoverVisible ? "true" : "false"}
        onMouseEnter={clearCloseTimer}
        onMouseLeave={scheduleClose}
        className="loom-chat-scrubber-hit pointer-events-auto absolute start-0 top-1/2 flex w-[38px] -translate-y-1/2 items-center justify-center py-4 select-none"
      >
        <div className="loom-chat-scrubber-rail flex flex-col items-center gap-[5px]">
          {nodes.map((node, index) => {
            const isHovered = index === hoveredIndex;
            const isNeighbor = hoveredIndex >= 0 && Math.abs(index - hoveredIndex) === 1;
            const showGroupSpacer = index > 0 && index === firstTurnIndex;

            if (node.kind === "cluster") {
              const width = isHovered ? 3.5 : 2.5;
              const height = isHovered ? node.pillHeight + 3 : node.pillHeight + 2;
              const turnCount = node.turns.length;
              return (
                <div key={node.id} className="contents">
                  {showGroupSpacer ? <div className="h-1" aria-hidden="true" /> : null}
                  <button
                    type="button"
                    data-testid="timeline-scrubber-cluster"
                    aria-label={t`${turnCount} earlier turns`}
                    onMouseEnter={(e) => {
                      clearCloseTimer();
                      lastHoveredButtonRef.current = e.currentTarget;
                      setHoveredIndex(index);
                    }}
                    onFocus={(e) => {
                      clearCloseTimer();
                      lastHoveredButtonRef.current = e.currentTarget;
                      setHoveredIndex(index);
                    }}
                    onBlur={scheduleClose}
                    onClick={() => {
                      const firstTurn = node.turns[0];
                      if (firstTurn) onJumpToMessage(firstTurn.messageId);
                    }}
                    className="flex w-5 cursor-pointer items-center justify-center py-[1px] focus-visible:outline-none"
                  >
                    <span
                      className="loom-chat-scrubber-tick block rounded-full"
                      data-hovered={isHovered ? "true" : "false"}
                      data-neighbor={isNeighbor ? "true" : "false"}
                      data-active="false"
                      style={{ width: `${width}px`, height: `${height}px` }}
                    />
                  </button>
                </div>
              );
            }

            const isActive =
              node.turn.id === activeTurnId ||
              (activeTurnId === null && node.turn.turnIndex === node.turn.totalTurns);
            const size = isHovered ? 6 : isActive ? 5 : 4;
            const { turnIndex, totalTurns } = node.turn;

            return (
              <div key={node.id} className="contents">
                {showGroupSpacer ? <div className="h-1" aria-hidden="true" /> : null}
                <button
                  type="button"
                  data-testid="timeline-scrubber-turn"
                  aria-label={t`Turn ${turnIndex} of ${totalTurns}`}
                  onMouseEnter={(e) => {
                    clearCloseTimer();
                    lastHoveredButtonRef.current = e.currentTarget;
                    setHoveredIndex(index);
                  }}
                  onFocus={(e) => {
                    clearCloseTimer();
                    lastHoveredButtonRef.current = e.currentTarget;
                    setHoveredIndex(index);
                  }}
                  onBlur={scheduleClose}
                  onClick={() => {
                    onJumpToMessage(node.turn.messageId);
                    setHoveredIndex(-1);
                  }}
                  className="flex h-[9px] w-5 cursor-pointer items-center justify-center focus-visible:outline-none"
                >
                  <span
                    className="loom-chat-scrubber-tick block rounded-full"
                    data-hovered={isHovered ? "true" : "false"}
                    data-neighbor={isNeighbor ? "true" : "false"}
                    data-active={isActive ? "true" : "false"}
                    style={{ width: `${size}px`, height: `${size}px` }}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </nav>

      {/* Hover preview popover card */}
      {hoveredNode ? (
        <section
          ref={popoverRef}
          aria-label={t`Conversation timeline`}
          data-testid="timeline-scrubber-popover"
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClose}
          style={{ top: `${popoverTop}px` }}
          className="pointer-events-auto absolute start-[40px] w-[272px] rounded-2xl border border-border/70 bg-card/95 p-3 shadow-lg backdrop-blur-md"
        >
          {hoveredNode.kind === "turn"
            ? (() => {
                const { turnIndex, totalTurns } = hoveredNode.turn;
                return (
                  <>
                    <div className="line-clamp-2 text-body-sm font-medium leading-snug text-foreground">
                      {hoveredNode.turn.prompt}
                    </div>
                    {hoveredNode.turn.reply ? (
                      <div className="mt-1.5 line-clamp-2 text-caption leading-relaxed text-muted-foreground">
                        {hoveredNode.turn.reply}
                      </div>
                    ) : null}
                    <div className="mt-2.5 flex items-center justify-between border-t border-border/50 pt-2 text-caption tabular-nums text-muted-foreground">
                      <span>{t`Turn ${turnIndex} of ${totalTurns}`}</span>
                      <span>{formatTimeHHMM(hoveredNode.turn.createdAt, locale)}</span>
                    </div>
                  </>
                );
              })()
            : (() => {
                const rangeText = formatClusterRange(
                  hoveredNode.startAt,
                  hoveredNode.endAt,
                  locale,
                );
                const turnCount = hoveredNode.turns.length;
                return (
                  <>
                    <div className="line-clamp-2 text-body-sm font-medium leading-snug text-foreground">
                      {hoveredNode.title}
                    </div>
                    <div className="mt-0.5 text-caption tabular-nums text-muted-foreground">
                      {t`${rangeText} · ${turnCount} turns`}
                    </div>
                    <div className="loom-no-scrollbar mt-2 max-h-56 space-y-0.5 overflow-y-auto border-t border-border/50 pt-1.5">
                      {hoveredNode.turns.map((turn) => (
                        <button
                          key={turn.id}
                          type="button"
                          data-testid="timeline-scrubber-cluster-row"
                          onClick={() => {
                            onJumpToMessage(turn.messageId);
                            setHoveredIndex(-1);
                          }}
                          className="flex w-full cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1 text-start transition-colors hover:bg-secondary/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                          <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                            {formatTimeHHMM(turn.createdAt, locale)}
                          </span>
                          <span className="truncate text-caption text-foreground">
                            {turn.prompt}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                );
              })()}
        </section>
      ) : null}
    </div>
  );
});
