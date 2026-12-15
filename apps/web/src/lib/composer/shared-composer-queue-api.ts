import type {
  EnqueueSharedComposerMessageInput,
  SharedComposerQueueMention,
  SharedComposerQueueSnapshot,
} from "@designpod/contracts";
import type { ComposerMention } from "@designpod/core";
import { withSpaceHeaders } from "../query/rpc";
import type { ComposerQueueSnapshot, QueuedComposerMessage } from "./composer-queue";

export type SharedQueueTarget =
  | { botId: string; groupId?: undefined }
  | { groupId: string; botId?: undefined };

function toMentionTarget(mention: SharedComposerQueueMention): ComposerMention | null {
  if (typeof mention === "string") {
    return { kind: "bot", id: mention, name: mention };
  }
  return { kind: mention.kind, id: mention.id, name: mention.id };
}

export function toComposerQueueSnapshot(
  snapshot: SharedComposerQueueSnapshot,
): ComposerQueueSnapshot {
  const items: QueuedComposerMessage[] = snapshot.items.map((item) => ({
    id: item.id,
    displayText: item.displayText,
    payloadText: item.payloadText,
    mentions: item.mentions
      .map(toMentionTarget)
      .filter((mention): mention is ComposerMention => mention !== null),
    clientNonce: item.clientNonce,
    ...(item.imageHandling === "file" ? { imageHandling: "file" as const } : {}),
    contextLabels: item.contextLabels,
    artifactIds: item.artifactIds,
    files: [],
    fileNames: item.fileNames,
    ...(item.replyToMessageId ? { replyToMessageId: item.replyToMessageId } : {}),
    ...(item.replyQuote ? { replyQuote: item.replyQuote } : {}),
    author: item.author,
    createdAt: item.createdAt,
  }));
  return {
    items,
    paused: snapshot.paused,
    activeRunUserId: snapshot.activeRunUserId,
    canManageAll: snapshot.canManageAll,
  };
}

async function queueFetch(url: string, init?: RequestInit): Promise<ComposerQueueSnapshot> {
  const headers = withSpaceHeaders(init?.headers);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const errorMessage =
      parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string"
        ? parsed.error
        : `Queue request failed (${response.status})`;
    const error = new Error(errorMessage) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return toComposerQueueSnapshot(parsed as SharedComposerQueueSnapshot);
}

function targetQuery(target: SharedQueueTarget): string {
  const params = new URLSearchParams();
  if (target.botId) params.set("botId", target.botId);
  if (target.groupId) params.set("groupId", target.groupId);
  return params.toString();
}

export function fetchSharedComposerQueue(
  target: SharedQueueTarget,
): Promise<ComposerQueueSnapshot> {
  return queueFetch(`/api/loom/composer-queue?${targetQuery(target)}`);
}

export function enqueueSharedComposerMessage(
  input: EnqueueSharedComposerMessageInput,
): Promise<ComposerQueueSnapshot> {
  return queueFetch("/api/loom/composer-queue/items", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSharedComposerMessageText(
  target: SharedQueueTarget,
  itemId: string,
  displayText: string,
): Promise<ComposerQueueSnapshot> {
  return queueFetch(`/api/loom/composer-queue/items/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    body: JSON.stringify({ ...target, displayText }),
  });
}

export function removeSharedComposerMessage(
  target: SharedQueueTarget,
  itemId: string,
): Promise<ComposerQueueSnapshot> {
  return queueFetch(
    `/api/loom/composer-queue/items/${encodeURIComponent(itemId)}?${targetQuery(target)}`,
    { method: "DELETE" },
  );
}

export function reorderSharedComposerQueue(
  target: SharedQueueTarget,
  fromId: string,
  toId: string,
): Promise<ComposerQueueSnapshot> {
  return queueFetch("/api/loom/composer-queue/reorder", {
    method: "POST",
    body: JSON.stringify({ ...target, fromId, toId }),
  });
}

export function clearSharedComposerQueue(
  target: SharedQueueTarget,
  scope: "mine" | "all" = "mine",
): Promise<ComposerQueueSnapshot> {
  return queueFetch("/api/loom/composer-queue/clear", {
    method: "POST",
    body: JSON.stringify({ ...target, scope }),
  });
}

export function setSharedComposerQueuePaused(
  target: SharedQueueTarget,
  paused: boolean,
): Promise<ComposerQueueSnapshot> {
  return queueFetch("/api/loom/composer-queue/pause", {
    method: "POST",
    body: JSON.stringify({ ...target, paused }),
  });
}

export function sendNowSharedComposerMessage(
  target: SharedQueueTarget,
  itemId: string,
): Promise<ComposerQueueSnapshot> {
  return queueFetch(`/api/loom/composer-queue/items/${encodeURIComponent(itemId)}/send-now`, {
    method: "POST",
    body: JSON.stringify(target),
  });
}
