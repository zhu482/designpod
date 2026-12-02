'use client';

import React from 'react';
import { CanvasHistory } from './canvas-history';
import { CanvasIdleWorkContext, createCanvasIdleWork } from './canvas-idle-work';
import { cr } from '../locales/canvas-remainder';
import {
  apiErrorMessage,
  canvasFetchForContext,
  type CanvasHostContext,
} from './api-base';

type CanvasState = Record<string, unknown>;
type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

type CanvasHistoryApi = {
  run: <T>(action: () => T) => T;
  undo: () => boolean;
  redo: () => boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
};

type CanvasContextValue = {
  requestContext: CanvasHostContext;
  history: CanvasHistoryApi;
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

async function request<T>(context: CanvasHostContext, url: string, init?: RequestInit): Promise<T> {
  const response = await canvasFetchForContext(context, url, init);
  const payload = await response.json();
  if (!response.ok || payload.ok === false) {
    throw new Error(apiErrorMessage(payload.error, cr().requestFailedStatus(response.status)));
  }
  return payload;
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function sameValue(previous: unknown, next: unknown): boolean {
  return Object.is(previous, next) || stableStringify(previous) === stableStringify(next);
}

function shareUnchangedFields(previous: CanvasState, next: CanvasState): CanvasState {
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  for (const key of Object.keys(next)) {
    if (Object.prototype.hasOwnProperty.call(previous, key) && sameValue(previous[key], next[key])) next[key] = previous[key];
    else changed = true;
  }
  return changed ? next : previous;
}

/** Immutable snapshot provider: no hydration requests, polling, autosave or history writes. */
export function CanvasSnapshotProvider({ children, state, requestContext }: React.PropsWithChildren<{ state: CanvasState; requestContext: CanvasHostContext }>) {
  const value = React.useMemo<CanvasContextValue>(() => ({ requestContext, getState: () => state,
    subscribe: () => () => {}, setValue: () => {}, setInteractionActive: () => {}, isInteractionActive: () => false,
    flush: async () => {}, history: { run: action => action(), undo: () => false, redo: () => false, canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 },
  }), [state, requestContext]);
  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;
}

export function CanvasSurfaceProvider({ snapshot, ...props }: React.ComponentProps<typeof CanvasCompatProvider> & { snapshot?: CanvasState }) {
  return snapshot ? <CanvasSnapshotProvider state={snapshot} requestContext={props.requestContext}>{props.children}</CanvasSnapshotProvider> : <CanvasCompatProvider {...props} />;
}

export function CanvasCompatProvider({ children, hydrateBusinessState, onInteractionActiveChange, requestContext }: React.PropsWithChildren<{
  hydrateBusinessState?: (state: CanvasState) => Promise<CanvasState>;
  onInteractionActiveChange?: (active: boolean) => void;
  requestContext: CanvasHostContext;
}>) {
  const [state, setState] = React.useState<CanvasState>({});
  const idleWork = React.useMemo(createCanvasIdleWork, []);
  const listeners = React.useRef(new Map<string, Set<() => void>>());
  const published = React.useRef(state);
  React.useLayoutEffect(() => {
    const previous = published.current;
    published.current = state;
    for (const [key, subscribers] of listeners.current) {
      if (!Object.is(previous[key], state[key])) subscribers.forEach(notify => notify());
    }
  }, [state]);
  React.useEffect(() => () => idleWork.clear(), [idleWork]);
  const historyRef = React.useRef(new CanvasHistory());
  const [historyMeta, setHistoryMeta] = React.useState({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 });
  const syncHistoryMeta = React.useCallback(() => {
    const next = {
      canUndo: historyRef.current.canUndo,
      canRedo: historyRef.current.canRedo,
      undoCount: historyRef.current.undoCount,
      redoCount: historyRef.current.redoCount,
    };
    setHistoryMeta((prev) =>
      prev.canUndo === next.canUndo &&
      prev.canRedo === next.canRedo &&
      prev.undoCount === next.undoCount &&
      prev.redoCount === next.redoCount
        ? prev
        : next,
    );
    window.dispatchEvent(new CustomEvent('loom:canvas-history-state', { detail: next }));
  }, []);
  const transactionDepthRef = React.useRef(0);
  const historyScope = stableStringify(requestContext);
  React.useEffect(() => {
    historyRef.current.clear();
    syncHistoryMeta();
  }, [historyScope, syncHistoryMeta]);
  const [hydrated, setHydrated] = React.useState(false);
  const stateRef = React.useRef(state);
  const hydrateBusinessStateRef = React.useRef(hydrateBusinessState);
  const revisionRef = React.useRef(0);
  const lastAiEditAtRef = React.useRef(0);
  const processedAiActionIdsRef = React.useRef(new Set<string>());
  const mutationVersionRef = React.useRef(0);
  const dirtyVersionsRef = React.useRef(new Map<string, number>());
  const savedVersionsRef = React.useRef(new Map<string, number>());
  const saveErrorRef = React.useRef<unknown>(undefined);
  const pendingChangesRef = React.useRef(new Map<string, PendingCanvasChange>());
  const saveQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const saveInFlightRef = React.useRef(false);
  const flushScheduledRef = React.useRef(false);
  const retryTimerRef = React.useRef<number | undefined>(undefined);
  const initialLoadSettledRef = React.useRef(false);
  const interactionActiveRef = React.useRef(false);
  const refreshRevisionNowRef = React.useRef<(() => void) | null>(null);
  const cancelRefreshRef = React.useRef<(() => void) | undefined>(undefined);
  stateRef.current = state;
  hydrateBusinessStateRef.current = hydrateBusinessState;

  const setInteractionActive = React.useCallback((active: boolean) => {
    const wasActive = interactionActiveRef.current;
    interactionActiveRef.current = active;
    idleWork.setActive(active);
    if (wasActive !== active) onInteractionActiveChange?.(active);
    if (wasActive && !active && document.visibilityState === 'visible') {
      cancelRefreshRef.current?.();
      cancelRefreshRef.current = idleWork.schedule(() => refreshRevisionNowRef.current?.(), 600);
    }
  }, [onInteractionActiveChange, idleWork]);
  const isInteractionActive = React.useCallback(() => interactionActiveRef.current, []);

  React.useEffect(() => {
    let alive = true;
    let loading = false;
    let revisionPollTimer: number | undefined;
    let revisionPollFailures = 0;
    const loadState = async () => {
      if (loading) return;
      loading = true;
      try {
        const payload = await request<{ ok: true; state: CanvasState; revision: number }>(requestContext, '/api/canvas/state');
        if (alive) {
          if (payload.revision < revisionRef.current) return;
          const remoteState = payload.state || {};
          const nextState = { ...remoteState };
          const overlayDirtyState = () => {
            for (const key of dirtyVersionsRef.current.keys()) {
              if (Object.prototype.hasOwnProperty.call(stateRef.current, key)) {
                nextState[key] = stateRef.current[key];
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
          const aiEdit = (remoteState as { loomLastAiEdit?: { nodeIds?: unknown; at?: unknown; phase?: unknown } }).loomLastAiEdit;
          if (
            aiEdit &&
            Array.isArray(aiEdit.nodeIds) &&
            typeof aiEdit.at === 'number' &&
            aiEdit.at > lastAiEditAtRef.current &&
            Date.now() - aiEdit.at < 12000
          ) {
            lastAiEditAtRef.current = aiEdit.at;
            const touchedIds = aiEdit.nodeIds.filter((item): item is string => typeof item === 'string' && item.length > 0);
            const phase = aiEdit.phase === 'creating' || aiEdit.phase === 'updated' || aiEdit.phase === 'failed'
              ? aiEdit.phase
              : undefined;
            if (touchedIds.length > 0) {
              window.dispatchEvent(new CustomEvent('loom:ai-touched-nodes', { detail: { nodeIds: touchedIds, at: aiEdit.at, phase } }));
            }
          }
          const pendingAiActions: Array<{ id: string; type: 'refresh-downstream' | 'run-node'; nodeId: string; onlyStale?: boolean; at: number }> = [];
          const rawActionQueue = (remoteState as { loomAiActionQueue?: unknown }).loomAiActionQueue;
          if (Array.isArray(rawActionQueue)) {
            const now = Date.now();
            const maxAgeMs = initialLoadSettledRef.current ? 60_000 : 10_000;
            for (const entry of rawActionQueue) {
              if (!entry || typeof entry !== 'object') continue;
              const rec = entry as { id?: unknown; type?: unknown; nodeId?: unknown; onlyStale?: unknown; at?: unknown };
              if (
                typeof rec.id !== 'string' ||
                !rec.id ||
                processedAiActionIdsRef.current.has(rec.id) ||
                typeof rec.nodeId !== 'string' ||
                !rec.nodeId ||
                (rec.type !== 'refresh-downstream' && rec.type !== 'run-node') ||
                typeof rec.at !== 'number'
              ) {
                continue;
              }
              processedAiActionIdsRef.current.add(rec.id);
              if (now - rec.at <= maxAgeMs) {
                pendingAiActions.push({
                  id: rec.id,
                  type: rec.type,
                  nodeId: rec.nodeId,
                  ...(typeof rec.onlyStale === 'boolean' ? { onlyStale: rec.onlyStale } : {}),
                  at: rec.at,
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
            stateRef.current = sharedState;
            setState(sharedState);
          }
          for (const action of pendingAiActions) {
            window.dispatchEvent(new CustomEvent('loom:ai-canvas-action', { detail: action }));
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
      if (document.visibilityState !== 'visible' || (!force && interactionActiveRef.current)) return true;
      if (loading) return true;
      try {
        const payload = await request<{ ok: true; revision: number }>(requestContext, '/api/canvas/revision');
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
              CANVAS_REVISION_POLL_MS * (2 ** revisionPollFailures),
              CANVAS_REVISION_MAX_RETRY_MS,
            );
        scheduleRevisionPoll(nextDelay);
      }, delay);
    };
    const refreshRevisionNow = () => {
      void pollRevision(true);
    };
    refreshRevisionNowRef.current = refreshRevisionNow;
    const onDeliveryChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail;
      if (detail?.projectId === requestContext.projectId) refreshRevisionNow();
    };
    window.addEventListener('loom:canvas-text-delivery-changed', onDeliveryChanged);
    window.addEventListener('loom:canvas-refresh-now', refreshRevisionNow);
    void loadState();
    scheduleRevisionPoll(CANVAS_REVISION_POLL_MS);
    return () => {
      alive = false;
      window.removeEventListener('loom:canvas-text-delivery-changed', onDeliveryChanged);
      window.removeEventListener('loom:canvas-refresh-now', refreshRevisionNow);
      if (refreshRevisionNowRef.current === refreshRevisionNow) {
        refreshRevisionNowRef.current = null;
      }
      if (revisionPollTimer !== undefined) window.clearTimeout(revisionPollTimer);
    };
  }, [requestContext]);

  const flushChanges = React.useCallback(() => {
    flushScheduledRef.current = false;
    if (retryTimerRef.current !== undefined) return saveQueueRef.current;
    if (saveInFlightRef.current) return saveQueueRef.current;
    if (!pendingChangesRef.current.size) return saveQueueRef.current;
    saveInFlightRef.current = true;
    const batch = new Map(pendingChangesRef.current);
    pendingChangesRef.current.clear();
    const changes = Object.fromEntries(Array.from(batch, ([key, entry]) => [key, entry.value]));
    const base = Object.fromEntries(Array.from(batch, ([key, entry]) => [key, entry.baseValue]));
    const expectedRevision = revisionRef.current;
    const requestBody = JSON.stringify({ changes, base, expectedRevision });
    saveQueueRef.current = Promise.resolve()
      .then(async () => {
        try {
          const payload = await request<{ ok: true; state?: CanvasState; revision: number }>(requestContext, '/api/canvas/state', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: requestBody,
            // Small pending mutations should survive a direct refresh. Large
            // canvas snapshots exceed the browser keepalive quota and stay on
            // the normal retry path instead of failing synchronously.
            ...(requestBody.length <= 60_000 ? { keepalive: true } : {}),
          });
          revisionRef.current = Math.max(revisionRef.current, payload.revision);
          for (const [key, entry] of batch) {
            savedVersionsRef.current.set(key, entry.version);
            if (dirtyVersionsRef.current.get(key) === entry.version) {
              dirtyVersionsRef.current.delete(key);
            }
          }
          if (payload.state) {
            const nextState = { ...payload.state };
            for (const key of dirtyVersionsRef.current.keys()) {
              if (Object.prototype.hasOwnProperty.call(stateRef.current, key)) {
                nextState[key] = stateRef.current[key];
              }
            }
            const sharedState = shareUnchangedFields(stateRef.current, nextState);
            if (sharedState !== stateRef.current) {
              stateRef.current = sharedState;
              setState(sharedState);
            }
          }
        } catch (error) {
          saveErrorRef.current = error;
          for (const [key, entry] of batch) {
            if (dirtyVersionsRef.current.get(key) !== entry.version) continue;
            const pending = pendingChangesRef.current.get(key);
            if (!pending || pending.version < entry.version) {
              pendingChangesRef.current.set(key, entry);
            } else {
              // A newer local mutation was queued while this request was in
              // flight. If the request failed, its earlier base must travel
              // with that newer value or the retry would lose the first delta.
              pendingChangesRef.current.set(key, { ...pending, baseValue: entry.baseValue });
            }
          }
          console.error(cr().compatSaveFail, error);
          if (retryTimerRef.current === undefined) {
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = undefined;
              void flushChanges();
            }, 1500);
          }
        }
      })
      .finally(() => {
        saveInFlightRef.current = false;
        if (pendingChangesRef.current.size && retryTimerRef.current === undefined) queueMicrotask(() => void flushChanges());
      });
    return saveQueueRef.current;
  }, [requestContext]);

  const scheduleFlush = React.useCallback(() => {
    if (flushScheduledRef.current) return;
    flushScheduledRef.current = true;
    queueMicrotask(() => void flushChanges());
  }, [flushChanges]);

  React.useEffect(() => {
    const flushNow = () => {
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
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      flushNow();
      if (retryTimerRef.current !== undefined) window.clearTimeout(retryTimerRef.current);
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushChanges]);

  const setValue = React.useCallback(<T,>(
    key: string,
    nextValue: React.SetStateAction<T>,
    defaultValue: T,
  ) => {
    const previous = (Object.prototype.hasOwnProperty.call(stateRef.current, key)
      ? stateRef.current[key]
      : defaultValue) as T;
    const resolved = typeof nextValue === 'function'
      ? (nextValue as (value: T) => T)(previous)
      : nextValue;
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
    stateRef.current = nextState;
    setState(nextState);
    scheduleFlush();
  }, [scheduleFlush]);

  const run = React.useCallback(<T,>(action: () => T): T => {
    const before = stateRef.current;
    const outer = transactionDepthRef.current++ === 0;
    try { return action(); }
    finally {
      transactionDepthRef.current -= 1;
      if (outer && historyRef.current.record(before, stateRef.current)) {
        syncHistoryMeta();
      }
    }
  }, [syncHistoryMeta]);
  const stepHistory = React.useCallback((redo: boolean): boolean => {
    const current = stateRef.current;
    const next = historyRef.current.step(current, redo);
    let changed = false;
    for (const key of new Set([...Object.keys(current), ...Object.keys(next)])) {
      if (!sameValue(current[key], next[key])) {
        changed = true;
        setValue(key, next[key], current[key]);
      }
    }
    syncHistoryMeta();
    if (changed) {
      window.dispatchEvent(
        new CustomEvent('loom:canvas-history-applied', {
          detail: {
            kind: redo ? 'redo' : 'undo',
            undoCount: historyRef.current.undoCount,
            redoCount: historyRef.current.redoCount,
          },
        }),
      );
    }
    return changed;
  }, [setValue, syncHistoryMeta]);
  React.useEffect(() => {
    const onHistoryAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string }>).detail;
      if (detail?.action === 'undo') stepHistory(false);
      else if (detail?.action === 'redo') stepHistory(true);
    };
    window.addEventListener('loom:canvas-history-action', onHistoryAction);
    return () => window.removeEventListener('loom:canvas-history-action', onHistoryAction);
  }, [stepHistory]);
  const history = React.useMemo<CanvasHistoryApi>(
    () => ({
      run,
      undo: () => stepHistory(false),
      redo: () => stepHistory(true),
      canUndo: historyMeta.canUndo,
      canRedo: historyMeta.canRedo,
      undoCount: historyMeta.undoCount,
      redoCount: historyMeta.redoCount,
    }),
    [run, stepHistory, historyMeta],
  );
  const flush = React.useCallback(async (keys?: readonly string[]) => {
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
  }, [flushChanges]);

  const getState = React.useCallback(() => stateRef.current, []);
  const subscribe = React.useCallback((key: string, listener: () => void) => {
    let subscribers = listeners.current.get(key);
    if (!subscribers) { subscribers = new Set(); listeners.current.set(key, subscribers); }
    subscribers.add(listener);
    return () => { subscribers.delete(listener); if (!subscribers.size) listeners.current.delete(key); };
  }, []);
  const contextValue = React.useMemo(() => ({ requestContext, getState, subscribe, setValue, setInteractionActive, isInteractionActive, history, flush }),
    [requestContext, getState, subscribe, setValue, setInteractionActive, isInteractionActive, history, flush]);

  return (
    <CanvasIdleWorkContext.Provider value={idleWork}><CanvasContext.Provider value={contextValue}>
      {/*
        Mounting state consumers against the temporary empty object lets their
        default-seeding effects become dirty local writes before the first GET
        resolves. Those writes can then overwrite persisted card positions.
      */}
      {hydrated ? children : null}
    </CanvasContext.Provider></CanvasIdleWorkContext.Provider>
  );
}

export function useCanvasState<T>(key: string, defaultValue: T): [T, SetState<T>] {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider('useCanvasState'));
  const defaultValueRef = React.useRef(defaultValue);
  if (!sameValue(defaultValueRef.current, defaultValue)) defaultValueRef.current = defaultValue;
  const subscribe = React.useCallback((notify: () => void) => context.subscribe(key, notify), [context.subscribe, key]);
  const getSnapshot = React.useCallback(() => {
    const state = context.getState();
    return Object.prototype.hasOwnProperty.call(state, key) ? state[key] as T : defaultValueRef.current;
  }, [context.getState, key]);
  const value = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const setter = React.useCallback<SetState<T>>(
    next => {
      if (typeof next === 'function') {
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
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error('useCanvasHistory requires CanvasCompatProvider');
  return context.history;
}

export function useCanvasFlush() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error('useCanvasFlush requires CanvasCompatProvider');
  return context.flush;
}

/** Synchronous snapshot for an action that has just persisted a new node. */
export function useCanvasSnapshot() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error('useCanvasSnapshot requires CanvasCompatProvider');
  return context.getState;
}

export function useCanvasRequestContext() {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error('useCanvasRequestContext requires CanvasCompatProvider');
  return context.requestContext;
}

export function useCanvasInteractionActivity(): (active: boolean) => void {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider('useCanvasInteractionActivity'));
  return context.setInteractionActive;
}

export function useCanvasInteractionStatus(): () => boolean {
  const context = React.useContext(CanvasContext);
  if (!context) throw new Error(cr().mustUseProvider('useCanvasInteractionStatus'));
  return context.isInteractionActive;
}
