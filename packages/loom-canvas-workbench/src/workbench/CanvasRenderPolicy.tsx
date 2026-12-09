"use client";

import { useStore } from "@xyflow/react";
import React from "react";
import { CanvasIdleWorkContext, useCanvasIdleWork } from "../platform/canvas-idle-work";

type KeyedOwnerStore = {
  activeId: string | null | undefined;
  listeners: Map<string, Set<() => void>>;
  subscribe: (nodeId: string, listener: () => void) => () => void;
  notify: (prevId: string | null | undefined, nextId: string | null | undefined) => void;
};

function createKeyedOwnerStore(initialId: string | null | undefined): KeyedOwnerStore {
  const listeners = new Map<string, Set<() => void>>();
  const store: KeyedOwnerStore = {
    activeId: initialId,
    listeners,
    subscribe(nodeId, listener) {
      let set = listeners.get(nodeId);
      if (!set) {
        set = new Set();
        listeners.set(nodeId, set);
      }
      set.add(listener);
      return () => {
        set!.delete(listener);
        if (set!.size === 0) listeners.delete(nodeId);
      };
    },
    notify(prevId, nextId) {
      if (prevId && prevId !== nextId) {
        listeners.get(prevId)?.forEach((fn) => fn());
      }
      if (nextId && nextId !== prevId) {
        listeners.get(nextId)?.forEach((fn) => fn());
      }
    },
  };
  return store;
}

const OverviewContext = React.createContext(false);
const PreviewScaleContext = React.createContext(1);
export function useCanvasPreviewScale() {
  return React.useContext(PreviewScaleContext);
}
const ActiveDetailOwnerContext = React.createContext<KeyedOwnerStore | null>(null);
const DetailContext = React.createContext({ detail: true, nearby: true, active: false });

/** Hysteresis prevents repeated mounts around the overview boundary. */
export function canvasOverviewAtZoom(zoom: number, wasOverview: boolean): boolean {
  return zoom < (wasOverview ? 0.45 : 0.35);
}

/** Two-tier preview scale with hysteresis: eliminates mid-zoom re-decode storms across 4 buckets. */
export function canvasPreviewScaleAtZoom(zoom: number, previousScale: number): number {
  const highResThreshold = previousScale > 1 ? 0.65 : 0.85;
  return zoom > highResThreshold ? 1.5 : 0.5;
}

export function CanvasRenderPolicyProvider({
  children,
  activeNodeId,
}: {
  children: React.ReactNode;
  activeNodeId?: string | null;
}) {
  const idleWork = useCanvasIdleWork();
  const ownerStore = React.useMemo(() => createKeyedOwnerStore(activeNodeId), []);
  const notifiedOwnerIdRef = React.useRef<string | null | undefined>(activeNodeId);
  ownerStore.activeId = activeNodeId;
  React.useLayoutEffect(() => {
    const prevId = notifiedOwnerIdRef.current;
    if (prevId === activeNodeId) return;
    notifiedOwnerIdRef.current = activeNodeId;
    ownerStore.notify(prevId, activeNodeId);
  }, [activeNodeId, ownerStore]);
  // Start cheap while React Flow restores its persisted camera. Starting in
  // detail would briefly mount every iframe before the first layout effect.
  const [overview, setOverview] = React.useState(true);
  const [scale, setScale] = React.useState(0.5);
  const bucket = useStore((state) => canvasPreviewScaleAtZoom(state.transform[2], scale));
  React.useEffect(() => {
    if (bucket === scale) return;
    return idleWork.schedule(() => setScale(bucket), 320);
  }, [bucket, idleWork, scale]);
  // A boolean subscription, never the changing viewport tuple or nodes array.
  const target = useStore((state) => canvasOverviewAtZoom(state.transform[2], overview));
  React.useEffect(() => {
    if (target === overview) return;
    return idleWork.schedule(() => setOverview(target), 220);
  }, [target, overview, idleWork]);
  return (
    <CanvasIdleWorkContext.Provider value={idleWork}>
      <PreviewScaleContext.Provider value={scale}>
        <ActiveDetailOwnerContext.Provider value={ownerStore}>
          <OverviewContext.Provider value={overview}>{children}</OverviewContext.Provider>
        </ActiveDetailOwnerContext.Provider>
      </PreviewScaleContext.Provider>
    </CanvasIdleWorkContext.Provider>
  );
}

type Listener = (visible: boolean) => void;
const observers = new WeakMap<
  Element,
  { observer: IntersectionObserver; listeners: Map<Element, Listener> }
>();
function observeNode(node: Element, listener: Listener) {
  const root = node.closest(".react-flow");
  if (!root || typeof IntersectionObserver === "undefined") return () => {};
  let entry = observers.get(root);
  if (!entry) {
    const listeners = new Map<Element, Listener>();
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) listeners.get(record.target)?.(record.isIntersecting);
      },
      { root, rootMargin: "400px", threshold: 0 },
    );
    entry = { observer, listeners };
    observers.set(root, entry);
  }
  entry.listeners.set(node, listener);
  entry.observer.observe(node);
  return () => {
    entry.listeners.delete(node);
    entry.observer.unobserve(node);
    if (!entry.listeners.size) {
      entry.observer.disconnect();
      observers.delete(root);
    }
  };
}

/** Only presentation sleeps: generation, drafts, handles and geometry stay mounted. */
export function CanvasNodeRenderBoundary({
  selected,
  nodeId,
  children,
}: {
  selected?: boolean;
  nodeId?: string;
  children: React.ReactNode;
}) {
  const overview = React.useContext(OverviewContext);
  const ownerStore = React.useContext(ActiveDetailOwnerContext);
  const subscribeOwner = React.useCallback(
    (notify: () => void) =>
      ownerStore && nodeId ? ownerStore.subscribe(nodeId, notify) : () => {},
    [ownerStore, nodeId],
  );
  const isActiveOwner = React.useSyncExternalStore(
    subscribeOwner,
    () => {
      if (!ownerStore) return true;
      return ownerStore.activeId === undefined || ownerStore.activeId === nodeId;
    },
    () => true,
  );
  const idleWork = useCanvasIdleWork();
  const anchor = React.useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = React.useState(true);
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    const node = anchor.current?.closest(".react-flow__node");
    if (!node) return;
    let cancel: (() => void) | undefined;
    const stop = observeNode(node, (visible) => {
      cancel?.();
      cancel = idleWork.schedule(() => setNearby(visible));
    });
    return () => {
      cancel?.();
      stop();
    };
  }, [idleWork]);
  // Multi-select is a geometry operation, not a request to wake 300 editors.
  const pinned = Boolean(selected) && isActiveOwner;
  const [settledDetail, setSettledDetail] = React.useState(!overview);
  React.useEffect(() => {
    if (settledDetail === !overview) return;
    return idleWork.schedule(() => setSettledDetail(!overview), 0);
  }, [overview, settledDetail, idleWork]);
  const value = React.useMemo(
    () => ({
      nearby,
      detail: focused || pinned || (nearby && settledDetail),
      active: focused || pinned,
    }),
    [nearby, settledDetail, pinned, focused],
  );
  return (
    <DetailContext.Provider value={value}>
      <div
        ref={anchor}
        style={{ display: "contents" }}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null))
            setFocused(false);
        }}
      >
        {children}
      </div>
    </DetailContext.Provider>
  );
}

export function useCanvasRenderDetail() {
  return React.useContext(DetailContext);
}
