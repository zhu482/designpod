import type { MessageAuthor } from "@designpod/contracts";
import type { ComposerMention } from "@designpod/core";
import { newClientId } from "@designpod/core";
import { useSyncExternalStore } from "react";
import { DESIGNPOD_HIDDEN_CONTEXT_START } from "../loom/chat-message-display";

const COMPOSER_QUEUE_STORAGE_PREFIX = "loom.composerQueue.";

export interface QueuedComposerMessage {
  id: string;
  displayText: string;
  payloadText: string;
  mentions: ComposerMention[];
  clientNonce: string;
  imageHandling?: "file";
  contextLabels: string[];
  artifactIds?: string[];
  files: File[];
  fileNames: string[];
  replyToMessageId?: string;
  replyQuote?: string;
  author?: MessageAuthor;
  createdAt: number;
}

export interface ComposerQueueSnapshot {
  items: readonly QueuedComposerMessage[];
  paused: boolean;
  activeRunUserId?: string | null;
  canManageAll?: boolean;
}

const EMPTY_SNAPSHOT: ComposerQueueSnapshot = Object.freeze({
  items: Object.freeze([]),
  paused: false,
  activeRunUserId: null,
  canManageAll: false,
});

const queuesByChat = new Map<string, QueuedComposerMessage[]>();
const pausedKeys = new Set<string>();
const snapshotsByChat = new Map<string, ComposerQueueSnapshot>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function storageKey(chatKey: string): string {
  return `${COMPOSER_QUEUE_STORAGE_PREFIX}${chatKey}`;
}

function hydrateQueue(chatKey: string): QueuedComposerMessage[] {
  const existing = queuesByChat.get(chatKey);
  if (existing) return existing;
  let loaded: QueuedComposerMessage[] = [];
  try {
    const raw = window.localStorage.getItem(storageKey(chatKey));
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        loaded = parsed
          .filter((entry): entry is Record<string, unknown> =>
            Boolean(
              entry &&
                typeof entry === "object" &&
                typeof (entry as { id?: unknown }).id === "string",
            ),
          )
          .map((entry) => ({
            id: String(entry.id),
            displayText: typeof entry.displayText === "string" ? entry.displayText : "",
            payloadText: typeof entry.payloadText === "string" ? entry.payloadText : "",
            mentions: Array.isArray(entry.mentions) ? (entry.mentions as ComposerMention[]) : [],
            clientNonce: typeof entry.clientNonce === "string" ? entry.clientNonce : newClientId(),
            ...(entry.imageHandling === "file" ? { imageHandling: "file" as const } : {}),
            contextLabels: Array.isArray(entry.contextLabels)
              ? entry.contextLabels.filter((label): label is string => typeof label === "string")
              : [],
            files: [],
            fileNames: Array.isArray(entry.fileNames)
              ? entry.fileNames.filter((name): name is string => typeof name === "string")
              : [],
            createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
          }));
      }
    }
  } catch {
    // Ignore storage unavailability or malformed JSON.
  }
  queuesByChat.set(chatKey, loaded);
  return loaded;
}

function persistQueue(chatKey: string, items: readonly QueuedComposerMessage[]) {
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(storageKey(chatKey));
    } else {
      const serializable = items.map(({ files: _files, ...rest }) => rest);
      window.localStorage.setItem(storageKey(chatKey), JSON.stringify(serializable));
    }
  } catch {
    // Ignore quota or private-mode errors.
  }
}

function updateSnapshot(chatKey: string) {
  const items = hydrateQueue(chatKey);
  const paused = pausedKeys.has(chatKey);
  if (items.length === 0 && !paused) {
    snapshotsByChat.delete(chatKey);
    return;
  }
  snapshotsByChat.set(chatKey, {
    items: items.slice(),
    paused,
  });
}

export function getComposerQueue(chatKey: string): readonly QueuedComposerMessage[] {
  return hydrateQueue(chatKey);
}

export function getComposerQueueSnapshot(chatKey: string | undefined): ComposerQueueSnapshot {
  if (!chatKey) return EMPTY_SNAPSHOT;
  let snapshot = snapshotsByChat.get(chatKey);
  if (!snapshot) {
    const items = hydrateQueue(chatKey);
    const paused = pausedKeys.has(chatKey);
    if (items.length === 0 && !paused) return EMPTY_SNAPSHOT;
    snapshot = { items: items.slice(), paused };
    snapshotsByChat.set(chatKey, snapshot);
  }
  return snapshot;
}

export function replaceComposerQueueSnapshot(
  chatKey: string,
  snapshot: ComposerQueueSnapshot,
): void {
  const nextItems = snapshot.items.slice();
  queuesByChat.set(chatKey, nextItems);
  if (snapshot.paused && nextItems.length > 0) pausedKeys.add(chatKey);
  else pausedKeys.delete(chatKey);
  if (
    nextItems.length === 0 &&
    !snapshot.paused &&
    !snapshot.activeRunUserId &&
    !snapshot.canManageAll
  ) {
    snapshotsByChat.delete(chatKey);
  } else {
    snapshotsByChat.set(chatKey, {
      items: nextItems,
      paused: Boolean(snapshot.paused && nextItems.length > 0),
      ...(snapshot.activeRunUserId !== undefined
        ? { activeRunUserId: snapshot.activeRunUserId }
        : {}),
      ...(snapshot.canManageAll !== undefined ? { canManageAll: snapshot.canManageAll } : {}),
    });
  }
  notify();
}

export function subscribeComposerQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useComposerQueue(chatKey: string | undefined): ComposerQueueSnapshot {
  return useSyncExternalStore(
    subscribeComposerQueue,
    () => getComposerQueueSnapshot(chatKey),
    () => EMPTY_SNAPSHOT,
  );
}

export function enqueueComposerMessage(
  chatKey: string,
  item: Omit<QueuedComposerMessage, "id" | "createdAt">,
): QueuedComposerMessage {
  const queue = hydrateQueue(chatKey);
  const entry: QueuedComposerMessage = {
    ...item,
    id: newClientId(),
    createdAt: Date.now(),
  };
  const next = [...queue, entry];
  queuesByChat.set(chatKey, next);
  persistQueue(chatKey, next);
  updateSnapshot(chatKey);
  notify();
  return entry;
}

export function removeComposerQueuedMessage(
  chatKey: string,
  id: string,
): QueuedComposerMessage | undefined {
  const queue = hydrateQueue(chatKey);
  const index = queue.findIndex((item) => item.id === id);
  if (index < 0) return undefined;
  const removed = queue[index];
  const next = [...queue.slice(0, index), ...queue.slice(index + 1)];
  queuesByChat.set(chatKey, next);
  if (next.length === 0) pausedKeys.delete(chatKey);
  persistQueue(chatKey, next);
  updateSnapshot(chatKey);
  notify();
  return removed;
}

export function shiftComposerQueuedMessage(chatKey: string): QueuedComposerMessage | undefined {
  const queue = hydrateQueue(chatKey);
  if (queue.length === 0) return undefined;
  const [head, ...rest] = queue;
  queuesByChat.set(chatKey, rest);
  if (rest.length === 0) pausedKeys.delete(chatKey);
  persistQueue(chatKey, rest);
  updateSnapshot(chatKey);
  notify();
  return head;
}

export function restoreComposerQueuedMessageFront(
  chatKey: string,
  item: QueuedComposerMessage,
): void {
  const queue = hydrateQueue(chatKey);
  if (queue.some((existing) => existing.id === item.id)) return;
  const next = [item, ...queue];
  queuesByChat.set(chatKey, next);
  persistQueue(chatKey, next);
  updateSnapshot(chatKey);
  notify();
}

export function setComposerQueuePaused(chatKey: string, paused: boolean): void {
  const queue = hydrateQueue(chatKey);
  const currentlyPaused = pausedKeys.has(chatKey);
  const effectivePaused = paused && queue.length > 0;
  if (currentlyPaused === effectivePaused) return;
  if (effectivePaused) pausedKeys.add(chatKey);
  else pausedKeys.delete(chatKey);
  updateSnapshot(chatKey);
  notify();
}

export function clearComposerQueue(chatKey: string): void {
  const queue = hydrateQueue(chatKey);
  if (queue.length === 0 && !pausedKeys.has(chatKey)) return;
  queuesByChat.set(chatKey, []);
  pausedKeys.delete(chatKey);
  persistQueue(chatKey, []);
  updateSnapshot(chatKey);
  notify();
}

export function reorderComposerQueuedMessages(chatKey: string, fromId: string, toId: string): void {
  if (fromId === toId) return;
  const queue = hydrateQueue(chatKey);
  const fromIdx = queue.findIndex((item) => item.id === fromId);
  const toIdx = queue.findIndex((item) => item.id === toId);
  if (fromIdx < 0 || toIdx < 0) return;
  const next = [...queue];
  const [moved] = next.splice(fromIdx, 1);
  if (!moved) return;
  next.splice(toIdx, 0, moved);
  queuesByChat.set(chatKey, next);
  persistQueue(chatKey, next);
  updateSnapshot(chatKey);
  notify();
}

export function updateComposerQueuedMessageText(
  chatKey: string,
  id: string,
  nextDisplayText: string,
): void {
  const trimmed = nextDisplayText.trim();
  if (!trimmed) return;
  const queue = hydrateQueue(chatKey);
  const index = queue.findIndex((item) => item.id === id);
  if (index < 0) return;
  const item = queue[index]!;
  const hiddenIdx = item.payloadText.indexOf(DESIGNPOD_HIDDEN_CONTEXT_START);
  const nextPayloadText =
    hiddenIdx >= 0 ? `${trimmed}\n\n${item.payloadText.slice(hiddenIdx)}` : trimmed;
  const next = queue.map((entry, idx) =>
    idx === index ? { ...entry, displayText: trimmed, payloadText: nextPayloadText } : entry,
  );
  queuesByChat.set(chatKey, next);
  persistQueue(chatKey, next);
  updateSnapshot(chatKey);
  notify();
}
