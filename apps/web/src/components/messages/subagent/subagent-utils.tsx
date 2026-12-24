import type { ThreadMessage } from "@designpod/contracts";
import { BOT_COLOR_LIST } from "@designpod/contracts";
import { helperCardState } from "@designpod/core";
import { BotAvatar, cn } from "@designpod/ui-web";

export type SubagentBlock = Extract<ThreadMessage["blocks"][number], { kind: "subagent" }>;

export type SubagentTimeBucket = "running" | "today" | "yesterday" | "earlier";

export interface ThreadSubagentEntry {
  readonly messageId: string;
  readonly botId: string | undefined;
  readonly createdAt: string;
  readonly block: SubagentBlock;
  readonly running: boolean;
  readonly stopped: boolean;
  readonly failed: boolean;
  readonly summary: string;
  readonly timeLabel: string;
  readonly bucket: SubagentTimeBucket;
}

const SUBAGENT_AVATAR_COLORS = BOT_COLOR_LIST.filter((c) => c.id !== "white");

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Deterministic subagent portrait powered by DesignPod's shared `BotAvatar` Croodles library,
 * so each subagent keeps one consistent face across the chat trace, header popover, and detail modal.
 */
export function SubagentAvatar({
  seed,
  running = false,
  size = 18,
  showWorkingRing = false,
  className,
}: {
  seed: string;
  running?: boolean;
  size?: number;
  showWorkingRing?: boolean;
  className?: string;
}) {
  const normalized = seed.trim() || "subagent";
  const colorDef = SUBAGENT_AVATAR_COLORS[hashSeed(normalized) % SUBAGENT_AVATAR_COLORS.length];
  return (
    <BotAvatar
      avatarSet="croodles"
      identity={`subagent:${normalized}`}
      color={colorDef?.hex ?? ""}
      size={size}
      status={running && showWorkingRing ? "running" : undefined}
      className={className}
    />
  );
}

/** Monochrome 14px ring spinner matching DesignPod's calm studio aesthetic. */
export function SubagentSpinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-3.5 shrink-0 rounded-full border-[1.75px] border-border border-t-foreground motion-safe:animate-spin",
        className,
      )}
    />
  );
}

export function formatDurationMs(
  startedAt: string | null,
  completedAt: string | null,
): string | null {
  if (!startedAt || !completedAt) return null;
  const start = new Date(startedAt).getTime();
  const end = new Date(completedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const seconds = (end - start) / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

function classifyDayBucket(iso: string, running: boolean, now: Date): SubagentTimeBucket {
  if (running) return "running";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "today";
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const ts = date.getTime();
  if (ts >= startOfToday) return "today";
  if (ts >= startOfYesterday) return "yesterday";
  return "earlier";
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function stripMarkdownNoise(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\s+#{1,6}\s+/g, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\s*-{3,}\s*/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
}

function summarizeSubagent(block: SubagentBlock): string {
  const { body, stopped } = helperCardState(block);
  if (stopped) return stripMarkdownNoise(block.task);
  const raw = stripMarkdownNoise(body || block.task || "");
  return raw.length > 72 ? `${raw.slice(0, 71)}…` : raw;
}

/** True when a thread message holds only subagent block(s) and can be grouped into one inline trace. */
export function isSubagentOnlyMessage(message: ThreadMessage): boolean {
  return (
    message.role === "bot" &&
    message.blocks.length > 0 &&
    message.blocks.every((block) => block.kind === "subagent")
  );
}

/** Extracts all subagent entries in reverse chronological order (newest first) from live thread messages. */
export function extractThreadSubagents(
  messages: readonly ThreadMessage[],
  now: Date = new Date(),
): ThreadSubagentEntry[] {
  const entries: ThreadSubagentEntry[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;
    for (const block of msg.blocks) {
      if (block.kind !== "subagent") continue;
      const running = block.status === "running";
      const { stopped, failed } = helperCardState(block);
      entries.push({
        messageId: msg.id,
        botId: msg.botId,
        createdAt: msg.createdAt,
        block,
        running,
        stopped,
        failed,
        summary: summarizeSubagent(block),
        timeLabel: formatShortTime(msg.createdAt),
        bucket: classifyDayBucket(msg.createdAt, running, now),
      });
    }
  }
  return entries;
}
