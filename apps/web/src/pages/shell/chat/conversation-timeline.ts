import type { ThreadMessage } from "@designpod/contracts";
import { previewMessageText } from "@designpod/core";
import { parseUserMessageDisplay } from "../../../lib/loom/chat-message-display";

export interface ConversationTurn {
  readonly id: string;
  readonly messageId: string;
  readonly turnIndex: number;
  readonly totalTurns: number;
  readonly createdAt: string;
  readonly timestampMs: number;
  readonly prompt: string;
  readonly reply: string;
}

export interface TimelineTurnNode {
  readonly kind: "turn";
  readonly id: string;
  readonly turn: ConversationTurn;
}

export interface TimelineClusterNode {
  readonly kind: "cluster";
  readonly id: string;
  readonly title: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly turns: readonly ConversationTurn[];
  readonly pillHeight: number;
}

export type TimelineNode = TimelineTurnNode | TimelineClusterNode;

export interface BuildTimelineNodesOptions {
  readonly directThreshold?: number;
  readonly recentLimit?: number;
  readonly maxClusterTurns?: number;
  readonly clusterGapMs?: number;
  readonly maxClusters?: number;
}

const DEFAULT_DIRECT_THRESHOLD = 18;
const DEFAULT_RECENT_LIMIT = 12;
const DEFAULT_MAX_CLUSTER_TURNS = 12;
const DEFAULT_CLUSTER_GAP_MS = 20 * 60 * 1000;
const DEFAULT_MAX_CLUSTERS = 12;

function compactSingleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function parseTimestampMs(createdAt: string): number {
  const ms = Date.parse(createdAt);
  return Number.isFinite(ms) ? ms : 0;
}

function isEphemeralMessage(message: ThreadMessage): boolean {
  return message.id.startsWith("progress:") || message.id.startsWith("subagent:");
}

function stripHiddenContextText(raw: string): string {
  const withoutEnvelope = raw
    .replace(/<<<DESIGNPOD_HIDDEN_CONTEXT>>>[\s\S]*?(?:<<<END_LOOM_HIDDEN_CONTEXT>>>|$)/g, "")
    .replace(/<<<END_LOOM_HIDDEN_CONTEXT>>>/g, "")
    .replace(/\[\[DESIGNPOD_TAG:[^\]]+\]\]/g, "")
    .trim();
  if (!withoutEnvelope) return "";
  return parseUserMessageDisplay(withoutEnvelope).body.trim();
}

function sanitizeMessageForPreview(message: ThreadMessage): ThreadMessage {
  const nextBlocks: ThreadMessage["blocks"] = [];
  for (const block of message.blocks) {
    if (block.kind !== "text") {
      nextBlocks.push(block);
      continue;
    }
    const cleaned = stripHiddenContextText(block.text);
    if (cleaned) {
      nextBlocks.push({ ...block, text: cleaned });
    }
  }
  return { ...message, blocks: nextBlocks };
}

/**
 * Groups linear chat messages into user-initiated conversation turns with
 * compact prompt and reply excerpts for timeline scrubbing.
 */
export function buildConversationTurns(
  messages: readonly ThreadMessage[],
  labels: { photo: string; attachment: string; message: string },
): ConversationTurn[] {
  const rawTurns: Array<{
    id: string;
    messageId: string;
    createdAt: string;
    timestampMs: number;
    prompt: string;
    reply: string;
  }> = [];

  for (const msg of messages) {
    if (isEphemeralMessage(msg)) continue;
    const excerpt = compactSingleLine(
      stripHiddenContextText(previewMessageText(sanitizeMessageForPreview(msg), labels)),
    );
    if (msg.role === "user") {
      rawTurns.push({
        id: msg.id,
        messageId: msg.id,
        createdAt: msg.createdAt,
        timestampMs: parseTimestampMs(msg.createdAt),
        prompt: excerpt || labels.message,
        reply: "",
      });
      continue;
    }

    const active = rawTurns.at(-1);
    if (active && excerpt && excerpt !== labels.message) {
      active.reply = excerpt;
    } else if (active && !active.reply && excerpt) {
      active.reply = excerpt;
    }
  }

  const totalTurns = rawTurns.length;
  return rawTurns.map((turn, idx) => ({
    ...turn,
    turnIndex: idx + 1,
    totalTurns,
  }));
}

/**
 * Builds whisper-quiet scrubber nodes: 1:1 turn dots for short chats or recent
 * turns, plus time-gap/count-bounded cluster pills for earlier turns.
 */
export function buildTimelineNodes(
  turns: readonly ConversationTurn[],
  options: BuildTimelineNodesOptions = {},
): TimelineNode[] {
  if (turns.length === 0) return [];

  const directThreshold = options.directThreshold ?? DEFAULT_DIRECT_THRESHOLD;
  const recentLimit = options.recentLimit ?? DEFAULT_RECENT_LIMIT;
  const maxClusterTurns = options.maxClusterTurns ?? DEFAULT_MAX_CLUSTER_TURNS;
  const clusterGapMs = options.clusterGapMs ?? DEFAULT_CLUSTER_GAP_MS;
  const maxClusters = options.maxClusters ?? DEFAULT_MAX_CLUSTERS;

  if (turns.length <= directThreshold || recentLimit >= turns.length) {
    return turns.map((turn) => ({
      kind: "turn",
      id: `turn:${turn.id}`,
      turn,
    }));
  }

  const splitIndex = turns.length - recentLimit;
  const older = turns.slice(0, splitIndex);
  const recent = turns.slice(splitIndex);

  const groups: ConversationTurn[][] = [];
  for (const turn of older) {
    const current = groups.at(-1);
    const prev = current?.at(-1);
    const timeGapExceeded =
      prev && turn.timestampMs > 0 && prev.timestampMs > 0
        ? turn.timestampMs - prev.timestampMs > clusterGapMs
        : false;
    if (!current || current.length >= maxClusterTurns || timeGapExceeded) {
      groups.push([turn]);
    } else {
      current.push(turn);
    }
  }

  // Coalesce smallest adjacent pairs when very long histories exceed maxClusters.
  while (groups.length > maxClusters && groups.length >= 2) {
    let bestIdx = 0;
    let bestSize = Number.POSITIVE_INFINITY;
    for (let i = 0; i < groups.length - 1; i += 1) {
      const combined = groups[i]!.length + groups[i + 1]!.length;
      if (combined < bestSize) {
        bestSize = combined;
        bestIdx = i;
      }
    }
    const merged = [...groups[bestIdx]!, ...groups[bestIdx + 1]!];
    groups.splice(bestIdx, 2, merged);
  }

  const clusterNodes: TimelineClusterNode[] = groups.map((group, idx) => {
    const first = group[0]!;
    const last = group.at(-1)!;
    return {
      kind: "cluster",
      id: `cluster:${first.id}:${idx}`,
      title: first.prompt,
      startAt: first.createdAt,
      endAt: last.createdAt,
      turns: group,
      pillHeight: Math.max(11, Math.min(18, 10 + Math.round(group.length * 0.5))),
    };
  });

  const recentNodes: TimelineTurnNode[] = recent.map((turn) => ({
    kind: "turn",
    id: `turn:${turn.id}`,
    turn,
  }));

  return [...clusterNodes, ...recentNodes];
}
