// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearComposerQueue,
  enqueueComposerMessage,
  getComposerQueue,
  getComposerQueueSnapshot,
  removeComposerQueuedMessage,
  reorderComposerQueuedMessages,
  restoreComposerQueuedMessageFront,
  setComposerQueuePaused,
  shiftComposerQueuedMessage,
  subscribeComposerQueue,
  updateComposerQueuedMessageText,
} from "./composer-queue";
import { DESIGNPOD_HIDDEN_CONTEXT_START } from "../loom/chat-message-display";

describe("composer-queue", () => {
  const chatKey = "bot:bot-queue-test";

  beforeEach(() => {
    window.localStorage.clear();
    clearComposerQueue(chatKey);
  });

  afterEach(() => {
    clearComposerQueue(chatKey);
    window.localStorage.clear();
  });

  it("enqueues, shifts in FIFO order, and persists serializable items to localStorage", () => {
    const first = enqueueComposerMessage(chatKey, {
      displayText: "第一条指令",
      payloadText: "第一条指令",
      mentions: [],
      clientNonce: "nonce-1",
      contextLabels: ["画布卡片"],
      files: [],
      fileNames: [],
    });
    const second = enqueueComposerMessage(chatKey, {
      displayText: "第二条指令",
      payloadText: "第二条指令",
      mentions: [],
      clientNonce: "nonce-2",
      contextLabels: [],
      files: [],
      fileNames: ["ref.png"],
    });

    expect(getComposerQueue(chatKey).map((item) => item.id)).toEqual([first.id, second.id]);
    const stored = JSON.parse(window.localStorage.getItem(`loom.composerQueue.${chatKey}`)!) as Array<{
      id: string;
      fileNames: string[];
    }>;
    expect(stored.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(stored[1]?.fileNames).toEqual(["ref.png"]);

    expect(shiftComposerQueuedMessage(chatKey)?.id).toBe(first.id);
    expect(shiftComposerQueuedMessage(chatKey)?.id).toBe(second.id);
    expect(getComposerQueue(chatKey)).toEqual([]);
    expect(window.localStorage.getItem(`loom.composerQueue.${chatKey}`)).toBeNull();
  });

  it("supports removing, restoring to front, pausing/resuming, and stable snapshots", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeComposerQueue(listener);
    const snapBefore = getComposerQueueSnapshot(chatKey);
    expect(snapBefore.items).toEqual([]);
    expect(snapBefore.paused).toBe(false);

    const a = enqueueComposerMessage(chatKey, {
      displayText: "A",
      payloadText: "A",
      mentions: [],
      clientNonce: "n-a",
      contextLabels: [],
      files: [],
      fileNames: [],
    });
    const b = enqueueComposerMessage(chatKey, {
      displayText: "B",
      payloadText: "B",
      mentions: [],
      clientNonce: "n-b",
      contextLabels: [],
      files: [],
      fileNames: [],
    });

    const snapAfterEnqueue = getComposerQueueSnapshot(chatKey);
    expect(getComposerQueueSnapshot(chatKey)).toBe(snapAfterEnqueue);

    setComposerQueuePaused(chatKey, true);
    expect(getComposerQueueSnapshot(chatKey).paused).toBe(true);

    const removedB = removeComposerQueuedMessage(chatKey, b.id);
    expect(removedB?.id).toBe(b.id);
    expect(getComposerQueue(chatKey).map((item) => item.id)).toEqual([a.id]);

    const shiftedA = shiftComposerQueuedMessage(chatKey)!;
    restoreComposerQueuedMessageFront(chatKey, shiftedA);
    expect(getComposerQueue(chatKey).map((item) => item.id)).toEqual([a.id]);

    setComposerQueuePaused(chatKey, false);
    expect(getComposerQueueSnapshot(chatKey).paused).toBe(false);
    expect(listener).toHaveBeenCalled();

    unsubscribe();
  });

  it("reorders queued messages and updates display text while preserving hidden context", () => {
    const first = enqueueComposerMessage(chatKey, {
      displayText: "原始文本",
      payloadText: `原始文本\n\n${DESIGNPOD_HIDDEN_CONTEXT_START}\n[当前画布项目：A]\n<<<END_LOOM_HIDDEN_CONTEXT>>>`,
      mentions: [],
      clientNonce: "n-1",
      contextLabels: ["A"],
      files: [],
      fileNames: [],
    });
    const second = enqueueComposerMessage(chatKey, {
      displayText: "第二条",
      payloadText: "第二条",
      mentions: [],
      clientNonce: "n-2",
      contextLabels: [],
      files: [],
      fileNames: [],
    });

    reorderComposerQueuedMessages(chatKey, second.id, first.id);
    expect(getComposerQueue(chatKey).map((item) => item.id)).toEqual([second.id, first.id]);

    updateComposerQueuedMessageText(chatKey, first.id, "  更新后的文本  ");
    const updated = getComposerQueue(chatKey).find((item) => item.id === first.id)!;
    expect(updated.displayText).toBe("更新后的文本");
    expect(updated.payloadText).toBe(
      `更新后的文本\n\n${DESIGNPOD_HIDDEN_CONTEXT_START}\n[当前画布项目：A]\n<<<END_LOOM_HIDDEN_CONTEXT>>>`,
    );
  });
});
