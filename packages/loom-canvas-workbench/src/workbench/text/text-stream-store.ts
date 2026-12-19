"use client";

import React from "react";
import type { LoomCanvasRefreshEventDetail } from "../../platform/canvas-compat";
import { onLoomCanvasEvent } from "../../platform/canvas-event-bus";

export interface TextCardStreamEntry {
  readonly text: string;
  readonly statusText?: string | undefined;
  readonly updatedAt: number;
}

class TextCardStreamStore {
  private readonly entries = new Map<string, TextCardStreamEntry>();
  private readonly listenersByCard = new Map<string, Set<() => void>>();
  private busBound = false;

  private ensureBusBound(): void {
    if (this.busBound || typeof window === "undefined") return;
    this.busBound = true;
    onLoomCanvasEvent("loom:canvas-refresh-now", (raw) => {
      const detail = raw as LoomCanvasRefreshEventDetail | undefined;
      if (!detail || typeof detail !== "object") return;
      if (detail.phase === "streaming" && detail.streamPatch) {
        const patch = detail.streamPatch;
        if (typeof patch.cardId === "string" && patch.cardId && typeof patch.text === "string") {
          this.push(patch.cardId, patch.text, patch.statusText);
        }
        return;
      }
      if (
        (detail.phase === "updated" || detail.phase === "failed") &&
        Array.isArray(detail.nodeIds)
      ) {
        for (const id of detail.nodeIds) {
          if (typeof id === "string" && this.entries.has(id)) {
            this.clear(id);
          }
        }
      }
    });
  }

  private notify(cardId: string): void {
    const subs = this.listenersByCard.get(cardId);
    if (!subs) return;
    for (const listener of subs) {
      listener();
    }
  }

  push(cardId: string, text: string, statusText?: string): void {
    if (!cardId) return;
    const prev = this.entries.get(cardId);
    if (prev && prev.text === text && prev.statusText === statusText) return;
    this.entries.set(cardId, {
      text,
      ...(statusText ? { statusText } : {}),
      updatedAt: Date.now(),
    });
    this.notify(cardId);
  }

  clear(cardId: string): void {
    if (!this.entries.delete(cardId)) return;
    this.notify(cardId);
  }

  get(cardId: string): TextCardStreamEntry | null {
    this.ensureBusBound();
    return this.entries.get(cardId) ?? null;
  }

  subscribe(cardId: string, listener: () => void): () => void {
    this.ensureBusBound();
    let set = this.listenersByCard.get(cardId);
    if (!set) {
      set = new Set();
      this.listenersByCard.set(cardId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listenersByCard.delete(cardId);
      }
    };
  }
}

export const textCardStreamStore = new TextCardStreamStore();

/** Subscribes a single text card to live streaming text without re-rendering sibling nodes. */
export function useTextCardStream(cardId: string, active: boolean): TextCardStreamEntry | null {
  const entry = React.useSyncExternalStore(
    React.useCallback(
      (onStoreChange) =>
        active && cardId ? textCardStreamStore.subscribe(cardId, onStoreChange) : () => {},
      [active, cardId],
    ),
    () => (active && cardId ? textCardStreamStore.get(cardId) : null),
    () => null,
  );
  return entry;
}
