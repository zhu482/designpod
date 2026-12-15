import { useSyncExternalStore } from "react";

export type HostConnectionState = "online" | "reconnecting" | "reconnected";

const RECONNECTING_DEBOUNCE_MS = 1_500;
const RECONNECTED_BANNER_MS = 2_500;

let state: HostConnectionState = "online";
let reconnectingTimer: ReturnType<typeof setTimeout> | undefined;
let settledTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
let windowListenersAttached = false;

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(next: HostConnectionState) {
  if (state === next) return;
  state = next;
  notifyListeners();
}

function clearTimers() {
  if (reconnectingTimer !== undefined) {
    clearTimeout(reconnectingTimer);
    reconnectingTimer = undefined;
  }
  if (settledTimer !== undefined) {
    clearTimeout(settledTimer);
    settledTimer = undefined;
  }
}

export function reportHostStreamState(streamState: "connected" | "reconnecting"): void {
  if (streamState === "connected") {
    if (reconnectingTimer !== undefined) {
      clearTimeout(reconnectingTimer);
      reconnectingTimer = undefined;
    }
    if (state === "reconnecting") {
      setState("reconnected");
      if (settledTimer !== undefined) clearTimeout(settledTimer);
      settledTimer = setTimeout(() => {
        settledTimer = undefined;
        setState("online");
      }, RECONNECTED_BANNER_MS);
    }
    return;
  }

  // Browser already knows network is down: show reconnecting immediately.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    clearTimers();
    setState("reconnecting");
    return;
  }

  if (state === "reconnecting" || reconnectingTimer !== undefined) return;
  if (settledTimer !== undefined) {
    clearTimeout(settledTimer);
    settledTimer = undefined;
  }
  reconnectingTimer = setTimeout(() => {
    reconnectingTimer = undefined;
    setState("reconnecting");
  }, RECONNECTING_DEBOUNCE_MS);
}

function onBrowserOffline() {
  clearTimers();
  setState("reconnecting");
}

function onBrowserOnline() {
  // Let the live SSE stream confirm actual host reachability via reportHostStreamState("connected").
  if (state === "reconnecting") {
    notifyListeners();
  }
}

function ensureWindowListeners() {
  if (windowListenersAttached || typeof window === "undefined") return;
  window.addEventListener("offline", onBrowserOffline);
  window.addEventListener("online", onBrowserOnline);
  windowListenersAttached = true;
}

function teardownWindowListenersIfIdle() {
  if (!windowListenersAttached || listeners.size > 0 || typeof window === "undefined") return;
  window.removeEventListener("offline", onBrowserOffline);
  window.removeEventListener("online", onBrowserOnline);
  windowListenersAttached = false;
}

function subscribe(listener: () => void): () => void {
  ensureWindowListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    teardownWindowListenersIfIdle();
  };
}

function getSnapshot(): HostConnectionState {
  return state;
}

export function useHostConnectionState(): HostConnectionState {
  return useSyncExternalStore(subscribe, getSnapshot, () => "online");
}

export function resetHostConnectionStateForTests(): void {
  clearTimers();
  state = "online";
  if (windowListenersAttached && typeof window !== "undefined") {
    window.removeEventListener("offline", onBrowserOffline);
    window.removeEventListener("online", onBrowserOnline);
    windowListenersAttached = false;
  }
  listeners.clear();
}
