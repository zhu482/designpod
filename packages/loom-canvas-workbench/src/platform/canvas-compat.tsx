"use client";

import React from "react";
import { cr } from "../locales/canvas-remainder";
import type { CanvasHostContext } from "./api-base";
import { apiErrorMessage, canvasFetchForContext } from "./api-base";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "./canvas-event-bus";
import type { CanvasHistoryRecordOptions } from "./canvas-history";
import { CanvasHistory } from "./canvas-history";
import { CanvasIdleWorkContext, createCanvasIdleWork } from "./canvas-idle-work";

type CanvasState = Record<string, unknown>;
type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

type CanvasHistoryApi = {
  run: <T>(action: () => T, options?: CanvasHistoryRecordOptions) => T;
  undo: () => boolean;
  redo: () => boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
};

type CanvasContextValue = {
  requestContext: CanvasHostContext;
  getState: () => CanvasState;
  subscribe: (key: string, listener: () => void) => () => void;
  setValue: <T>(key: string, value: React.SetStateAction<T>, defaultValue: T) => void;
  setInteractionActive: (active: boolean) => void;
  isInteractionActive: () => boolean;
  flush: (keys?: readonly string[]) => Promise<void>;
};

type PendingCanvasChange = {
  value: unknown;
  baseValue: unknown;
  version: number;
};

const CANVAS_REVISION_POLL_MS = 1_500;
const CANVAS_REVISION_MAX_RETRY_MS = 30_000;

const CanvasContext = React.createContext<CanvasContextValue | null>(null);
const CanvasHistoryContext = React.createContext<CanvasHistoryApi | null>(null);

async function request<T>(context: CanvasHostContext, url: string, init?: RequestInit): Promise<T> {
  const response = await canvasFetchForContext(context, url, init);
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.ok === false) {
    const error = Object.assign(
      new Error(apiErrorMessage(payload?.error, cr().requestFailedStatus(response.status))),
      { status: response.status },
    );
    throw error;
  }
  return payload as T;
}

const TRANSIENT_SAVE_STATUSES = new Set([408, 502, 503, 504]);

function isTransientSaveError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error && typeof error === "object" && "status" in error) {
    const status = Number((error as { status?: unknown }).status);
    if (TRANSIENT_SAVE_STATUSES.has(status)) return true;
  }
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /failed to fetch|network|econnrefused|econnreset|load failed|temporarily interrupted/i.test(
    msg,
  );
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Structural equality matching JSON serialization semantics (omitting undefined
 * object properties) while short-circuiting on identical object references in O(1).
 * Avoids serializing the entire canvas array twice on every keystroke or drag commit.
 */
function sameValue(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (
    previous === null ||
    next === null ||
    typeof previous !== "object" ||
    typeof next !== "object"
  ) {
    return false;
  }
  if (Array.isArray(previous) || Array.isArray(next)) {
    if (!Array.isArray(previous) || !Array.isArray(next)) return false;
    if (previous.length !== next.length) return false;
    for (let i = 0; i < previous.length; i += 1) {
      if (!sameValue(previous[i], next[i])) return false;
    }
    return true;
  }
  if (isPlainRecord(previous) && isPlainRecord(next)) {
    const prevKeys = Object.keys(previous);
    const nextKeys = Object.keys(next);
    let prevDefinedCount = 0;
    for (let i = 0; i < prevKeys.length; i += 1) {
      const k = prevKeys[i]!;
      const pv = previous[k];
      if (pv === undefined) continue;
      prevDefinedCount += 1;
      if (!sameValue(pv, next[k])) return false;
    }
    let nextDefinedCount = 0;
    for (let i = 0; i < nextKeys.length; i += 1) {
      if (next[nextKeys[i]!] !== undefined) nextDefinedCount += 1;
    }
    return prevDefinedCount === nextDefinedCount;
  }
  return stableStringify(previous) === stableStringify(next);
}

export interface LoomCanvasRefreshDelta {
  basicNodes?: ReadonlyArray<Record<string, unknown>>;
  images?: ReadonlyArray<Record<string, unknown>>;
  edges?: ReadonlyArray<Record<string, unknown>>;
  removedNodeIds?: readonly string[];
  loomLastAiEdit?: Record<string, unknown>;
}

export interface LoomCanvasRefreshStreamPatch {
  cardId: string;
  statusText?: string;
  polishPhase?: "working" | "done" | "clear";
  text?: string;
  html?: string;
  imageSlot?: {
    slot: string;
    url: string;
  };
  tableData?: {
    columns: readonly string[];
    rows: readonly (readonly string[])[];
  };
}

export interface LoomCanvasRefreshEventDetail {
  agentId?: string;
  projectId?: string;
  revision?: number;
  nodeIds?: readonly string[];
  phase?: "creating" | "updated" | "failed" | "streaming";
  delta?: LoomCanvasRefreshDelta;
  streamPatch?: LoomCanvasRefreshStreamPatch;
}

function recordId(value: unknown): string | null {
  if (!isPlainRecord(value)) return null;
  return typeof value.id === "string" && value.id.length > 0 ? value.id : null;
}

/**
 * Field-level 3-way merge for locally dirty canvas state against incoming server revisions.
 * Preserves local unpersisted edits (e.g. card drag x/y or streaming height) while accepting
 * concurrent server-authored fields (e.g. projectFilePath, artifact, generation, resultHistory,
 * newly added process cards) instead of clobbering the entire top-level array.
 */
export function mergeDirtyCanvasValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (sameValue(base, local)) return remote;
  if (remote === undefined) return local;

  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    const allIdentified = [...base, ...local, ...remote].every((item) => recordId(item) !== null);
    if (!allIdentified) return local;

    const baseById = new Map<string, unknown>();
    const localById = new Map<string, unknown>();
    const remoteById = new Map<string, unknown>();
    for (const item of base) {
      const id = recordId(item);
      if (id !== null) baseById.set(id, item);
    }
    for (const item of local) {
      const id = recordId(item);
      if (id !== null) localById.set(id, item);
    }
    for (const item of remote) {
      const id = recordId(item);
      if (id !== null) remoteById.set(id, item);
    }

    const mergedById = new Map(remoteById);
    for (const [id, baseItem] of baseById) {
      if (!localById.has(id)) {
        mergedById.delete(id);
        continue;
      }
      const localItem = localById.get(id);
      if (sameValue(baseItem, localItem)) continue;
      mergedById.set(id, mergeDirtyCanvasValue(baseItem, localItem, remoteById.get(id)));
    }
    for (const [id, localItem] of localById) {
      if (!baseById.has(id)) {
        mergedById.set(id, localItem);
      }
    }

    const ordered: unknown[] = [];
    const emitted = new Set<string>();
    for (const item of local) {
      const id = recordId(item);
      if (id !== null && !emitted.has(id)) {
        const value = mergedById.get(id);
        if (value !== undefined) {
          ordered.push(value);
          emitted.add(id);
        }
      }
    }
    for (const item of remote) {
      const id = recordId(item);
      if (id !== null && !emitted.has(id) && !baseById.has(id)) {
        const value = mergedById.get(id);
        if (value !== undefined) {
          ordered.push(value);
          emitted.add(id);
        }
      }
    }
    return ordered;
  }

  if (isPlainRecord(base) && isPlainRecord(local) && isPlainRecord(remote)) {
    const merged: Record<string, unknown> = { ...remote };
    for (const key of Object.keys(base)) {
      if (!Object.hasOwn(local, key)) {
        delete merged[key];
      }
    }
    for (const [key, localVal] of Object.entries(local)) {
      if (!Object.hasOwn(base, key)) {
        // Explicit `undefined` keys produced by object spreads when absent in base carry no local
        // edit and must not erase server-authored fields such as `projectFilePath`.
        if (localVal === undefined) continue;
        merged[key] = localVal;
        continue;
      }
      if (sameValue(base[key], localVal)) {
        if (!Object.hasOwn(remote, key)) {
          delete merged[key];
        }
        continue;
      }
      merged[key] = mergeDirtyCanvasValue(base[key], localVal, remote[key]);
    }
    return merged;
  }

  return local;
}

function upsertById(
  list: unknown,
  incoming: ReadonlyArray<Record<string, unknown>>,
  removedSet?: ReadonlySet<string>,
): Record<string, unknown>[] {
  const base = Array.isArray(list)
    ? list.filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object"),
      )
    : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of incoming) {
    if (typeof item.id === "string" && item.id) {
      byId.set(item.id, item);
    }
  }
  const seen = new Set<string>();
  const next: Record<string, unknown>[] = [];
  for (const item of base) {
    const id = typeof item.id === "string" ? item.id : "";
    if (id && removedSet?.has(id)) continue;
    const replacement = id ? byId.get(id) : undefined;
    if (replacement) {
      next.push(replacement);
      seen.add(id);
    } else {
      next.push(item);
    }
  }
  for (const item of incoming) {
    const id = typeof item.id === "string" ? item.id : "";
    if (id && !seen.has(id) && !removedSet?.has(id)) {
      next.push(item);
      seen.add(id);
    }
  }
  return next;
}

/**
 * Apply an incremental SSE card delta directly into the in-memory canvas state in O(N) without
 * JSON-stringifying unrelated fields or making any HTTP round-trip.
 */
export function applyIncrementalCanvasDelta(
  previous: CanvasState,
  delta: LoomCanvasRefreshDelta,
): CanvasState {
  const removedSet =
    Array.isArray(delta.removedNodeIds) && delta.removedNodeIds.length > 0
      ? new Set(delta.removedNodeIds)
      : undefined;
  let changed = false;
  const next: CanvasState = { ...previous };

  if ((Array.isArray(delta.basicNodes) && delta.basicNodes.length > 0) || removedSet) {
    next.workbenchBasicNodes = upsertById(
      previous.workbenchBasicNodes,
      delta.basicNodes ?? [],
      removedSet,
    );
    changed = true;
  }
  if ((Array.isArray(delta.images) && delta.images.length > 0) || removedSet) {
    next.workbenchImages = upsertById(previous.workbenchImages, delta.images ?? [], removedSet);
    changed = true;
  }
  if ((Array.isArray(delta.edges) && delta.edges.length > 0) || removedSet) {
    const mergedEdges = upsertById(previous.workbenchEdges, delta.edges ?? []);
    next.workbenchEdges = removedSet
      ? mergedEdges.filter((edge) => {
          const source = typeof edge.source === "string" ? edge.source : "";
          const target = typeof edge.target === "string" ? edge.target : "";
          return !removedSet.has(source) && !removedSet.has(target);
        })
      : mergedEdges;
    changed = true;
  }
  if (delta.loomLastAiEdit && typeof delta.loomLastAiEdit === "object") {
    next.loomLastAiEdit = delta.loomLastAiEdit;
    changed = true;
  }
  return changed ? next : previous;
}

/**
 * Keep generating cards on the clean text-free iridescent wave (no text overlay or partial body mutation).
 */
export function applyStreamingCanvasPatch(
  previous: CanvasState,
  _patch: LoomCanvasRefreshStreamPatch,
): CanvasState {
  return previous;
}

function shareUnchangedFields(previous: CanvasState, next: CanvasState): CanvasState {
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  for (const key of Object.keys(next)) {
    if (Object.hasOwn(previous, key) && sameValue(previous[key], next[key]))
      next[key] = previous[key];
    else changed = true;
  }
  return changed ? next : previous;
}

const SNAPSHOT_HISTORY: CanvasHistoryApi = {
  run: (action) => action(),
  undo: () => false,
  redo: () => false,
  canUndo: false,
  canRedo: false,
  undoCount: 0,
  redoCount: 0,
};

/** Immutable snapshot provider: no hydration requests, polling, autosave or history writes. */
export function CanvasSnapshotProvider({
  children,
  state,
  requestContext,
}: React.PropsWithChildren<{ state: CanvasState; requestContext: CanvasHostContext }>) {
  const value = React.useMemo<CanvasContextValue>(
    () => ({
      requestContext,
      getState: () => state,
      subscribe: () => () => {},
      setValue: () => {},
      setInteractionActive: () => {},
      isInteractionActive: () => false,
      flush: async () => {},
    }),
    [state, requestContext],
  );
  return (
    <CanvasContext.Provider value={value}>
      <CanvasHistoryContext.Provider value={SNAPSHOT_HISTORY}>
        {children}
      </CanvasHistoryContext.Provider>
    </CanvasContext.Provider>
  );
}

export function CanvasSurfaceProvider({
  snapshot,
  ...props
}: React.ComponentProps<typeof CanvasCompatProvider> & { snapshot?: CanvasState }) {
  return snapshot ? (
    <CanvasSnapshotProvider state={snapshot} requestContext={props.requestContext}>
      {props.children}
    </CanvasSnapshotProvider>
  ) : (
    <CanvasCompatProvider {...props} />
  );
}

export function CanvasCompatProvider({
  children,
  hydrateBusinessState,
  onInteractionActiveChange,
  requestContext,
}: React.PropsWithChildren<{
  hydrateBusinessState?: (state: CanvasState) => Promise<CanvasState>;
  onInteractionActiveChange?: (active: boolean) => void;
  requestContext: CanvasHostContext;
}>) {
  const stateRef = React.useRef<CanvasState>({});
  const idleWork = React.useMemo(createCanvasIdleWork, []);
  const listeners = React.useRef(new Map<string, Set<() => void>>());
  const commitState = React.useCallback((nextState: CanvasState) => {
    const previous = stateRef.current;
    if (Object.is(previous, nextState)) return;
    stateRef.current = nextState;
    for (const [key, subscribers] of listeners.current) {
      if (!Object.is(previous[key], nextState[key])) {
        for (const notify of subscribers) notify();
      }
    }
  }, []);
  React.useEffect(() => () => idleWork.clear(), [idleWork]);
  const historyRef = React.useRef(new CanvasHistory());
  const syncHistoryMeta = React.useCallback(() => {
    emitLoomCanvasEvent("loom:canvas-history-state", {
      canUndo: historyRef.current.canUndo,
      canRedo: historyRef.current.canRedo,
      undoCount: historyRef.current.undoCount,
      redoCount: historyRef.current.redoCount,
    });
  }, []);
  const transactionDepthRef = React.useRef(0);
  const historyScope = stableStringify(requestContext);
  React.useEffect(() => {
    historyRef.current.clear();
    syncHistoryMeta();
  }, [historyScope, syncHistoryMeta]);
  const [hydrated, setHydrated] = React.useState(false);
  const hydrateBusinessStateRef = React.useRef(hydrateBusinessState);
  const revisionRef = React.useRef(0);
  const lastAiEditAtRef = React.useRef(0);
  const processedAiActionIdsRef = React.useRef(new Set<string>());
  const mutationVersionRef = React.useRef(0);
  const dirtyVersionsRef = React.useRef(new Map<string, number>());
  const savedVersionsRef = React.useRef(new Map<string, number>());
  const saveErrorRef = React.useRef<unknown>(undefined);
  const consecutiveSaveFailuresRef = React.useRef(0);
  const [hasSaveError, setHasSaveError] = React.useState(false);
  const pendingChangesRef = React.useRef(new Map<string, PendingCanvasChange>());
  const inFlightChangesRef = React.useRef(new Map<string, PendingCanvasChange>());
  const saveQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const saveInFlightRef = React.useRef(false);
  const flushTimerRef = React.useRef<number | undefined>(undefined);
  const retryTimerRef = React.useRef<number | undefined>(undefined);
  const initialLoadSettledRef = React.useRef(false);
  const interactionActiveRef = React.useRef(false);
  const refreshRevisionNowRef = React.useRef<(() => void) | null>(null);
  const cancelRefreshRef = React.useRef<(() => void) | undefined>(undefined);
  hydrateBusinessStateRef.current = hydrateBusinessState;

  const setInteractionActive = React.useCallback(
    (active: boolean) => {
      const wasActive = interactionActiveRef.current;
      interactionActiveRef.current = active;
      idleWork.setActive(active);
      if (wasActive !== active) onInteractionActiveChange?.(active);
      if (wasActive && !active && document.visibilityState === "visible") {
        cancelRefreshRef.current?.();
        cancelRefreshRef.current = idleWork.schedule(() => refreshRevisionNowRef.current?.(), 600);
      }
    },
    [onInteractionActiveChange, idleWork],
  );
  const isInteractionActive = React.useCallback(() => interactionActiveRef.current, []);

  React.useEffect(() => {
    saveErrorRef.current = undefined;
    consecutiveSaveFailuresRef.current = 0;
    setHasSaveError(false);
    if (retryTimerRef.current !== undefined) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = undefined;
    }
    let alive = true;
    let loading = false;
    let revisionPollTimer: number | undefined;
    let revisionPollFailures = 0;
    const loadState = async () => {
      if (loading) return;
      loading = true;
      try {
        const payload = await request<{ ok: true; state: CanvasState; revision: number }>(
          requestContext,
          "/api/canvas/state",
        );
        if (alive) {
          if (payload.revision < revisionRef.current) return;
          const remoteState = payload.state || {};
          const nextState = { ...remoteState };
          const overlayDirtyState = () => {
            for (const key of dirtyVersionsRef.current.keys()) {
              if (!Object.hasOwn(stateRef.current, key)) continue;
              const localVal = stateRef.current[key];
              const remoteVal = remoteState[key];
              const pending = pendingChangesRef.current.get(key);
              const inFlight = inFlightChangesRef.current.get(key);
              const baseVal = inFlight ? inFlight.baseValue : pending?.baseValue;
              if (baseVal !== undefined && remoteVal !== undefined) {
                const merged = mergeDirtyCanvasValue(baseVal, localVal, remoteVal);
                nextState[key] = merged;
                if (pending && !inFlight) {
                  pendingChangesRef.current.set(key, {
                    ...pending,
                    value: merged,
                    baseValue: remoteVal,
                  });
                }
              } else {
                nextState[key] = localVal;
              }
            }
          };
          overlayDirtyState();

          if (hydrateBusinessStateRef.current) {
            const projected = await hydrateBusinessStateRef.current(nextState);
            if (!alive) return;
            Object.assign(nextState, projected);
            // Hydration is asynchronous. Text may have changed while it was
            // running, so local dirty values must win a second time here.
            overlayDirtyState();
          }

          revisionRef.current = Math.max(revisionRef.current, payload.revision);
          const aiEdit = (
            remoteState as { loomLastAiEdit?: { nodeIds?: unknown; at?: unknown; phase?: unknown } }
          ).loomLastAiEdit;
          if (
            aiEdit &&
            Array.isArray(aiEdit.nodeIds) &&
            typeof aiEdit.at === "number" &&
            aiEdit.at > lastAiEditAtRef.current &&
            Date.now() - aiEdit.at < 12000
          ) {
            lastAiEditAtRef.current = aiEdit.at;
            const touchedIds = aiEdit.nodeIds.filter(
              (item): item is string => typeof item === "string" && item.length > 0,
            );
            const phase =
              aiEdit.phase === "creating" || aiEdit.phase === "updated" || aiEdit.phase === "failed"
                ? aiEdit.phase
                : undefined;
            if (touchedIds.length > 0) {
              emitLoomCanvasEvent("loom:ai-touched-nodes", {
                nodeIds: touchedIds,
                at: aiEdit.at,
                phase,
              });
            }
          }
          const pendingAiActions: Array<{
            id: string;
            type: "refresh-downstream" | "run-node";
            nodeId: string;
            onlyStale?: boolean;
            at: number;
          }> = [];
          const pendingViewEffects: Array<() => void> = [];
          const rawActionQueue = (remoteState as { loomAiActionQueue?: unknown }).loomAiActionQueue;
          if (Array.isArray(rawActionQueue)) {
            const now = Date.now();
            const maxAgeMs = initialLoadSettledRef.current ? 60_000 : 10_000;
            for (const entry of rawActionQueue) {
              if (!entry || typeof entry !== "object") continue;
              const rec = entry as {
                id?: unknown;
                type?: unknown;
                nodeId?: unknown;
                nodeIds?: unknown;
                onlyStale?: unknown;
                mode?: unknown;
                zoom?: unknown;
                select?: unknown;
                background?: unknown;
                tone?: unknown;
                connectionsVisible?: unknown;
                at?: unknown;
              };
              if (
                typeof rec.id !== "string" ||
                !rec.id ||
                processedAiActionIdsRef.current.has(rec.id) ||
                typeof rec.at !== "number"
              ) {
                continue;
              }
              if (rec.type === "refresh-downstream" || rec.type === "run-node") {
                if (typeof rec.nodeId !== "string" || !rec.nodeId) continue;
                processedAiActionIdsRef.current.add(rec.id);
                if (now - rec.at <= maxAgeMs) {
                  pendingAiActions.push({
                    id: rec.id,
                    type: rec.type,
                    nodeId: rec.nodeId,
                    ...(typeof rec.onlyStale === "boolean" ? { onlyStale: rec.onlyStale } : {}),
                    at: rec.at,
                  });
                }
                continue;
              }
              if (rec.type === "viewport") {
                processedAiActionIdsRef.current.add(rec.id);
                if (now - rec.at > maxAgeMs) continue;
                const mode = typeof rec.mode === "string" ? rec.mode : "";
                const zoom =
                  typeof rec.zoom === "number" && Number.isFinite(rec.zoom) ? rec.zoom : undefined;
                const nodeIds = Array.isArray(rec.nodeIds)
                  ? rec.nodeIds.filter(
                      (v): v is string => typeof v === "string" && v.trim().length > 0,
                    )
                  : [];
                const select = typeof rec.select === "boolean" ? rec.select : true;
                pendingViewEffects.push(() => {
                  if (mode === "fit_view") {
                    emitLoomCanvasEvent("loom:canvas-view-action", { action: "fit-view" });
                  } else if (mode === "zoom_in") {
                    emitLoomCanvasEvent("loom:canvas-view-action", { action: "zoom-in" });
                  } else if (mode === "zoom_out") {
                    emitLoomCanvasEvent("loom:canvas-view-action", { action: "zoom-out" });
                  } else if (mode === "zoom_to" && zoom !== undefined) {
                    emitLoomCanvasEvent("loom:canvas-view-action", { action: "zoom-to", zoom });
                  } else if (mode === "focus" && nodeIds.length > 0) {
                    emitLoomCanvasEvent("loom:locate-canvas-node", {
                      nodeIds,
                      select,
                      ...(zoom !== undefined ? { zoom } : {}),
                    });
                  }
                });
                continue;
              }
              if (rec.type === "view-settings") {
                processedAiActionIdsRef.current.add(rec.id);
                if (now - rec.at > maxAgeMs) continue;
                const background =
                  rec.background === "dots" ||
                  rec.background === "grid" ||
                  rec.background === "none"
                    ? rec.background
                    : undefined;
                const tone =
                  rec.tone === "default" || rec.tone === "warm-gray" || rec.tone === "cool-gray"
                    ? rec.tone
                    : undefined;
                const connectionsVisible =
                  typeof rec.connectionsVisible === "boolean" ? rec.connectionsVisible : undefined;
                pendingViewEffects.push(() => {
                  if (background !== undefined) {
                    emitLoomCanvasEvent("loom:canvas-view-action", {
                      action: "set-background",
                      background,
                    });
                  }
                  if (tone !== undefined) {
                    emitLoomCanvasEvent("loom:canvas-view-action", {
                      action: "set-tone",
                      tone,
                    });
                  }
                  if (connectionsVisible !== undefined) {
                    emitLoomCanvasEvent("loom:canvas-view-action", {
                      action: "toggle-connections",
                      connectionsVisible,
                    });
                  }
                });
              }
            }
          }
          const sharedState = shareUnchangedFields(stateRef.current, nextState);
          if (sharedState !== stateRef.current) {
            // Record external/AI edits into the same 50-step Ctrl+Z undo stack once hydrated.
            if (initialLoadSettledRef.current) {
              if (historyRef.current.record(stateRef.current, sharedState)) {
                syncHistoryMeta();
              }
            }
            commitState(sharedState);
          }
          for (const action of pendingAiActions) {
            emitLoomCanvasEvent("loom:ai-canvas-action", action);
          }
          for (const runEffect of pendingViewEffects) {
            runEffect();
          }
        }
      } catch (error) {
        if (alive) console.error(cr().compatLoadFail, error);
      } finally {
        loading = false;
        if (alive && !initialLoadSettledRef.current) {
          initialLoadSettledRef.current = true;
          setHydrated(true);
        }
      }
    };
    const pollRevision = async (force = false): Promise<boolean> => {
      if (document.visibilityState !== "visible" || (!force && interactionActiveRef.current))
        return true;
      if (loading) return true;
      try {
        const payload = await request<{ ok: true; revision: number }>(
          requestContext,
          "/api/canvas/revision",
        );
        if (alive && payload.revision !== revisionRef.current) {
          await loadState();
        }
        return true;
      } catch (error) {
        if (alive) {
          if (revisionPollFailures === 0) {
            console.error(cr().compatCheckFail, error);
          }
        }
        return false;
      }
    };
    const scheduleRevisionPoll = (delay: number) => {
      revisionPollTimer = window.setTimeout(async () => {
        const succeeded = await pollRevision();
        if (!alive) return;
        revisionPollFailures = succeeded ? 0 : revisionPollFailures + 1;
        const nextDelay = succeeded
          ? CANVAS_REVISION_POLL_MS
          : Math.min(
              CANVAS_REVISION_POLL_MS * 2 ** revisionPollFailures,
              CANVAS_REVISION_MAX_RETRY_MS,
            );
        scheduleRevisionPoll(nextDelay);
      }, delay);
    };
    const refreshRevisionNow = (event?: Event) => {
      const detail =
        event instanceof CustomEvent && event.detail && typeof event.detail === "object"
          ? (event.detail as LoomCanvasRefreshEventDetail)
          : undefined;

      if (detail) {
        if (detail.agentId && detail.agentId !== requestContext.projectId) {
          return;
        }
        const activeSubProject = requestContext.canvasProjectId ?? "default";
        if (detail.projectId && detail.projectId !== activeSubProject) {
          return;
        }

        // Fast Path 1: Ephemeral streaming progress/content patch (<1ms, zero HTTP, zero undo spam).
        if (detail.phase === "streaming" && detail.streamPatch) {
          if (dirtyVersionsRef.current.has("workbenchBasicNodes")) return;
          const patched = applyStreamingCanvasPatch(stateRef.current, detail.streamPatch);
          if (patched !== stateRef.current) {
            commitState(patched);
          }
          return;
        }

        // Fast Path 2: Committed incremental card delta (<1ms, zero HTTP round-trips!).
        if (
          detail.delta &&
          typeof detail.revision === "number" &&
          detail.revision > revisionRef.current &&
          detail.revision <= revisionRef.current + 1 &&
          initialLoadSettledRef.current &&
          !dirtyVersionsRef.current.has("workbenchBasicNodes") &&
          !dirtyVersionsRef.current.has("workbenchImages")
        ) {
          const merged = applyIncrementalCanvasDelta(stateRef.current, detail.delta);
          revisionRef.current = detail.revision;
          if (merged !== stateRef.current) {
            if (historyRef.current.record(stateRef.current, merged)) {
              syncHistoryMeta();
            }
            commitState(merged);
          }
          const aiEdit = detail.delta.loomLastAiEdit as
            | { nodeIds?: unknown; at?: unknown; phase?: unknown }
            | undefined;
          if (
            aiEdit &&
            Array.isArray(aiEdit.nodeIds) &&
            typeof aiEdit.at === "number" &&
            aiEdit.at > lastAiEditAtRef.current
          ) {
            lastAiEditAtRef.current = aiEdit.at;
            const touchedIds = aiEdit.nodeIds.filter(
              (item): item is string => typeof item === "string" && item.length > 0,
            );
            const phase =
              aiEdit.phase === "creating" || aiEdit.phase === "updated" || aiEdit.phase === "failed"
                ? aiEdit.phase
                : undefined;
            if (touchedIds.length > 0) {
              emitLoomCanvasEvent("loom:ai-touched-nodes", {
                nodeIds: touchedIds,
                at: aiEdit.at,
                phase,
              });
            }
          }
          return;
        }

        // Fast Path 3: Known newer revision without inline delta -> loadState directly (skip /revision probe).
        if (typeof detail.revision === "number" && detail.revision > revisionRef.current) {
          void loadState();
          return;
        }
      }

      void pollRevision(true);
    };
    refreshRevisionNowRef.current = () => {
      void pollRevision(true);
    };
    const offDeliveryChanged = onLoomCanvasEvent("loom:canvas-text-delivery-changed", (detail) => {
      if (detail?.projectId === requestContext.projectId) void pollRevision(true);
    });
    const offRefreshNow = onLoomCanvasEvent("loom:canvas-refresh-now", (_detail, event) => {
      refreshRevisionNow(event);
    });
    void loadState();
    scheduleRevisionPoll(CANVAS_REVISION_POLL_MS);
    return () => {
      alive = false;
      offDeliveryChanged();
      offRefreshNow();
      if (refreshRevisionNowRef.current === refreshRevisionNow) {
        refreshRevisionNowRef.current = null;
      }
      if (revisionPollTimer !== undefined) window.clearTimeout(revisionPollTimer);
    };
  }, [requestContext]);

  const flushChanges = React.useCallback(() => {
    if (flushTimerRef.current !== undefined) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = undefined;
    }
    if (retryTimerRef.current !== undefined) return saveQueueRef.current;
    if (saveInFlightRef.current) return saveQueueRef.current;
    if (!pendingChangesRef.current.size) {
      if (saveErrorRef.current !== undefined || consecutiveSaveFailuresRef.current > 0) {
        saveErrorRef.current = undefined;
        consecutiveSaveFailuresRef.current = 0;
        setHasSaveError(false);
      }
      return saveQueueRef.current;
    }
    saveInFlightRef.current = true;
    const batch = new Map(pendingChangesRef.current);
    pendingChangesRef.current.clear();
    inFlightChangesRef.current = new Map(batch);
    const changes = Object.fromEntries(Array.from(batch, ([key, entry]) => [key, entry.value]));
    const base = Object.fromEntries(Array.from(batch, ([key, entry]) => [key, entry.baseValue]));
    const expectedRevision = revisionRef.current;
    const requestBody = JSON.stringify({ changes, base, expectedRevision });
    saveQueueRef.current = Promise.resolve()
      .then(async () => {
        try {
          const payload = await request<{ ok: true; state?: CanvasState; revision: number }>(
            requestContext,
            "/api/canvas/state",
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: requestBody,
              // Small pending mutations should survive a direct refresh. Large
              // canvas snapshots exceed the browser keepalive quota and stay on
              // the normal retry path instead of failing synchronously.
              ...(requestBody.length <= 60_000 ? { keepalive: true } : {}),
            },
          );
          revisionRef.current = Math.max(revisionRef.current, payload.revision);
          saveErrorRef.current = undefined;
          consecutiveSaveFailuresRef.current = 0;
          setHasSaveError(false);
          for (const [key, entry] of batch) {
            savedVersionsRef.current.set(key, entry.version);
            if (dirtyVersionsRef.current.get(key) === entry.version) {
              dirtyVersionsRef.current.delete(key);
            }
          }
          if (payload.state) {
            const nextState = { ...payload.state };
            for (const key of dirtyVersionsRef.current.keys()) {
              if (!Object.hasOwn(stateRef.current, key)) continue;
              const localVal = stateRef.current[key];
              const remoteVal = payload.state[key];
              const pending = pendingChangesRef.current.get(key);
              const baseVal = pending?.baseValue ?? batch.get(key)?.baseValue;
              if (baseVal !== undefined && remoteVal !== undefined) {
                const merged = mergeDirtyCanvasValue(baseVal, localVal, remoteVal);
                nextState[key] = merged;
                if (pending) {
                  pendingChangesRef.current.set(key, {
                    ...pending,
                    value: merged,
                    baseValue: remoteVal,
                  });
                }
              } else {
                nextState[key] = localVal;
              }
            }
            const sharedState = shareUnchangedFields(stateRef.current, nextState);
            if (sharedState !== stateRef.current) {
              commitState(sharedState);
            }
          }
        } catch (error) {
          saveErrorRef.current = error;
          consecutiveSaveFailuresRef.current += 1;
          const transient = isTransientSaveError(error);
          if (!transient || consecutiveSaveFailuresRef.current >= 2) {
            setHasSaveError(true);
          }
          for (const [key, entry] of batch) {
            const currentDirtyVersion = dirtyVersionsRef.current.get(key);
            if (currentDirtyVersion === undefined) continue;
            const pending = pendingChangesRef.current.get(key);
            if (
              currentDirtyVersion === entry.version &&
              (!pending || pending.version < entry.version)
            ) {
              pendingChangesRef.current.set(key, entry);
            } else if (pending && pending.version > entry.version) {
              // A newer local mutation was queued while this request was in
              // flight. If the request failed, its earlier base must travel
              // with that newer value or the retry would lose the first delta.
              pendingChangesRef.current.set(key, { ...pending, baseValue: entry.baseValue });
            }
          }
          if (!transient || consecutiveSaveFailuresRef.current >= 2) {
            console.error(cr().compatSaveFail, error);
          }
          if (pendingChangesRef.current.size > 0 && retryTimerRef.current === undefined) {
            const retryDelayMs = Math.min(
              10_000,
              1_500 * 2 ** Math.min(consecutiveSaveFailuresRef.current - 1, 3),
            );
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = undefined;
              void flushChanges();
            }, retryDelayMs);
          }
        }
      })
      .finally(() => {
        saveInFlightRef.current = false;
        inFlightChangesRef.current.clear();
        if (pendingChangesRef.current.size && retryTimerRef.current === undefined) {
          if (flushTimerRef.current === undefined) {
            flushTimerRef.current = window.setTimeout(() => {
              flushTimerRef.current = undefined;
              void flushChanges();
            }, 120);
          }
        }
      });
    return saveQueueRef.current;
  }, [commitState, requestContext]);

  const scheduleFlush = React.useCallback(() => {
    if (flushTimerRef.current !== undefined) {
      window.clearTimeout(flushTimerRef.current);
    }
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = undefined;
      void flushChanges();
    }, 180);
  }, [flushChanges]);

  React.useEffect(() => {
    const flushNow = () => {
      if (flushTimerRef.current !== undefined) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = undefined;
      }
      if (retryTimerRef.current !== undefined) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = undefined;
      void flushChanges();
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        flushNow();
      } else {
        refreshRevisionNowRef.current?.();
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        pendingChangesRef.current.size > 0 ||
        saveInFlightRef.current ||
        saveErrorRef.current !== undefined
      ) {
        flushNow();
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      flushNow();
      if (flushTimerRef.current !== undefined) window.clearTimeout(flushTimerRef.current);
      if (retryTimerRef.current !== undefined) window.clearTimeout(retryTimerRef.current);
      window.removeEventListener("pagehide", flushNow);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [flushChanges]);

  const setValue = React.useCallback(
    <T,>(key: string, nextValue: React.SetStateAction<T>, defaultValue: T) => {
      const previous = (
        Object.hasOwn(stateRef.current, key) ? stateRef.current[key] : defaultValue
      ) as T;
      const resolved =
        typeof nextValue === "function" ? (nextValue as (value: T) => T)(previous) : nextValue;
      if (sameValue(previous, resolved)) return;
      const nextState = { ...stateRef.current, [key]: resolved };
      const mutationVersion = ++mutationVersionRef.current;
      const pending = pendingChangesRef.current.get(key);
      dirtyVersionsRef.current.set(key, mutationVersion);
      pendingChangesRef.current.set(key, {
        value: resolved,
        baseValue: pending ? pending.baseValue : previous,
        version: mutationVersion,
      });
      commitState(nextState);
      scheduleFlush();
    },
    [commitState, scheduleFlush],
  );

  const run = React.useCallback(
    <T,>(action: () => T, options?: CanvasHistoryRecordOptions): T => {
      const before = stateRef.current;
      const outer = transactionDepthRef.current++ === 0;
      try {
        return action();
      } finally {
        transactionDepthRef.current -= 1;
        if (outer && historyRef.current.record(before, stateRef.current, options)) {
          syncHistoryMeta();
        }
      }
    },
    [syncHistoryMeta],
  );
  const stepHistory = React.useCallback(
    (redo: boolean): boolean => {
      const current = stateRef.current;
      const { next, status } = historyRef.current.stepWithResult(current, redo);
      let changed = false;
      if (status === "applied") {
        for (const key of new Set([...Object.keys(current), ...Object.keys(next)])) {
          if (!sameValue(current[key], next[key])) {
            changed = true;
            setValue(key, next[key], current[key]);
          }
        }
      }
      syncHistoryMeta();
      if (changed || status === "skipped-conflict") {
        emitLoomCanvasEvent("loom:canvas-history-applied", {
          kind: redo ? "redo" : "undo",
          status: changed ? "applied" : "skipped-conflict",
          undoCount: historyRef.current.undoCount,
          redoCount: historyRef.current.redoCount,
        });
      }
      return changed;
    },
    [setValue, syncHistoryMeta],
  );
  React.useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-history-action", (detail) => {
      if (detail?.action === "undo") stepHistory(false);
      else if (detail?.action === "redo") stepHistory(true);
    });
  }, [stepHistory]);
  const history = React.useMemo<CanvasHistoryApi>(
    () => ({
      run,
      undo: () => stepHistory(false),
      redo: () => stepHistory(true),
      get canUndo() {
        return historyRef.current.canUndo;
      },
      get canRedo() {
        return historyRef.current.canRedo;
      },
      get undoCount() {
        return historyRef.current.undoCount;
      },
      get redoCount() {
        return historyRef.current.redoCount;
      },
    }),
    [run, stepHistory],
  );
  const flush = React.useCallback(
    async (keys?: readonly string[]) => {
      // A submission waits for its captured mutation, not for the whole canvas
      // to become idle. Layout/drag updates may continue while this save runs.
      const target = [...dirtyVersionsRef.current].filter(([key]) => !keys || keys.includes(key));
      // Explicit submit/navigation is allowed to retry immediately.
      if (retryTimerRef.current !== undefined) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = undefined;
      saveErrorRef.current = undefined;
      while (target.some(([key, version]) => (savedVersionsRef.current.get(key) ?? 0) < version)) {
        await flushChanges();
        if (saveErrorRef.current) throw saveErrorRef.current;
      }
    },
    [flushChanges],
  );

  const getState = React.useCallback(() => stateRef.current, []);
  const subscribe = React.useCallback((key: string, listener: () => void) => {
    let subscribers = listeners.current.get(key);
    if (!subscribers) {
      subscribers = new Set();
      listeners.current.set(key, subscribers);
    }
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
      if (!subscribers.size) listeners.current.delete(key);
    };
  }, []);
  // Keep CanvasContext permanently referentially stable across history mutations
  // so useCanvasState consumers never re-render just because undoCount incremented.
  const contextValue = React.useMemo(
    () => ({
      requestContext,
      getState,
      subscribe,
      setValue,
      setInteractionActive,
      isInteractionActive,
      flush,
    }),
    [
      requestContext,
      getState,
      subscribe,
      setValue,
      setInteractionActive,
      isInteractionActive,
      flush,
    ],
  );

  const retrySaveNow = React.useCallback(() => {
    if (retryTimerRef.current !== undefined) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = undefined;
    }
    void flushChanges();
  }, [flushChanges]);

  return (
    <CanvasIdleWorkContext.Provider value={idleWork}>
      <CanvasContext.Provider value={contextValue}>
        <CanvasHistoryContext.Provider value={history}>
          {/*
            Mounting state consumers against the temporary empty object lets their
            default-seeding effects become dirty local writes before the first GET
            resolves. Those writes can then overwrite persisted card positions.
          */}
          {hydrated ? children : null}
          {hasSaveError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="canvas-save-error-banner"
              style={{
                position: "fixed",
                top: 14,
                left: "50%",
                transform: "translateX(-50%)",
                zIndex: 9999,
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 14px",
                borderRadius: 999,
                background: "var(--loom-surface-elevated, #ffffff)",
                color: "var(--loom-text-primary, #111827)",
                border: "1px solid var(--loom-border-strong, rgba(220, 38, 38, 0.32))",
                boxShadow: "0 8px 24px rgba(15, 23, 42, 0.14)",
                fontSize: 12,
                lineHeight: 1.4,
                fontWeight: 500,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: "#dc2626",
                  flexShrink: 0,
                }}
              />
              <span>{cr().compatSaveErrorBanner}</span>
              <button
                type="button"
                onClick={retrySaveNow}
                style={{
                  border: "1px solid var(--loom-border-subtle, rgba(15, 23, 42, 0.14))",
                  borderRadius: 999,
                  background: "transparent",
                  color: "inherit",
                  padding: "2px 10px",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {cr().compatSaveRetryNow}
              </button>
            </div>
          ) : null}
        </CanvasHistoryContext.Provider>
      </CanvasContext.Provider>
    </CanvasIdleWorkContext.Provider>
  );
}

export function useCanvasState<T>(key: string, defaultValue: T): [T, SetState<T>] {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider("useCanvasState"));
  const defaultValueRef = React.useRef(defaultValue);
  if (!sameValue(defaultValueRef.current, defaultValue)) defaultValueRef.current = defaultValue;
  const subscribe = React.useCallback(
    (notify: () => void) => context.subscribe(key, notify),
    [context.subscribe, key],
  );
  const getSnapshot = React.useCallback(() => {
    const state = context.getState();
    return Object.hasOwn(state, key) ? (state[key] as T) : defaultValueRef.current;
  }, [context.getState, key]);
  const value = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const setter = React.useCallback<SetState<T>>(
    (next) => {
      if (typeof next === "function") {
        const updater = next as (value: T) => T;
        context.setValue<T>(
          key,
          (prev: T) => updater(prev === undefined ? defaultValueRef.current : prev),
          defaultValueRef.current,
        );
      } else {
        context.setValue<T>(key, next, defaultValueRef.current);
      }
    },
    [context.setValue, key],
  );
  return [value, setter];
}

export function useCanvasHistory() {
  const history = React.useContext(CanvasHistoryContext);
  if (!history) throw new Error("useCanvasHistory requires CanvasCompatProvider");
  return history;
}

export function useCanvasFlush() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error("useCanvasFlush requires CanvasCompatProvider");
  return context.flush;
}

/** Synchronous snapshot for an action that has just persisted a new node. */
export function useCanvasSnapshot() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error("useCanvasSnapshot requires CanvasCompatProvider");
  return context.getState;
}

export function useCanvasRequestContext() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error("useCanvasRequestContext requires CanvasCompatProvider");
  return context.requestContext;
}

export function useCanvasInteractionActivity(): (active: boolean) => void {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider("useCanvasInteractionActivity"));
  return context.setInteractionActive;
}

export function useCanvasInteractionStatus(): () => boolean {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider("useCanvasInteractionStatus"));
  return context.isInteractionActive;
}
