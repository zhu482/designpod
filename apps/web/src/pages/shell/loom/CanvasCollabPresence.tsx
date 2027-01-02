import type {
  LoomCanvasCollabDragNodePosition,
  LoomCanvasCollabLocalCursorDetail,
  LoomCanvasCollabLocalDragDetail,
  LoomCanvasCollabPeer,
} from "@designpod/canvas-workbench";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@designpod/canvas-workbench";
import { memo, useEffect, useRef, useState } from "react";
import {
  buildLoomCanvasCollabWsUrl,
  getLoomCollabClientId,
} from "../../../lib/loom/loom-api-client";

interface CollabPresenceServerPayload {
  type: "presence";
  members?: LoomCanvasCollabPeer[];
}

interface CollabRevisionServerPayload {
  type: "revision";
  agentId?: string;
  projectId?: string;
  revision?: number;
  sourceClientId?: string;
}

interface CollabCursorServerPayload {
  type: "cursor";
  clientId?: string;
  name?: string;
  color?: string;
  x?: number;
  y?: number;
  visible?: boolean;
  at?: number;
}

interface CollabDragServerPayload {
  type: "drag";
  clientId?: string;
  name?: string;
  color?: string;
  active?: boolean;
  nodes?: readonly LoomCanvasCollabDragNodePosition[];
  at?: number;
}

type CollabServerMessage =
  | CollabPresenceServerPayload
  | CollabRevisionServerPayload
  | CollabCursorServerPayload
  | CollabDragServerPayload;

const EPHEMERAL_FRAME_THROTTLE_MS = 42; // ~24fps throttled with trailing flush

function peerInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  return Array.from(trimmed)[0]?.toUpperCase() ?? "?";
}

function isEnglishUi(): boolean {
  if (typeof document !== "undefined") {
    const htmlLang = document.documentElement.lang?.trim().toLowerCase();
    if (htmlLang) return htmlLang.startsWith("en");
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language.toLowerCase().startsWith("en");
  }
  return false;
}

function resolveEditingNodeId(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  if (!target.closest('input, textarea, select, [contenteditable="true"]')) return null;
  return target.closest(".react-flow__node")?.getAttribute("data-id") ?? null;
}

/**
 * Self-contained L1 real-time collaboration controller + floating online avatar stack.
 * - Uses a dedicated WebSocket (`/api/loom/canvas/collab/ws`) so it consumes ZERO HTTP/1.1
 *   connection pool slots even across many open tabs (and is directly extensible for L2 live cursors).
 * - Sends zero presence frames and renders nothing while working solo.
 * - Isolated as a memo leaf component so collaborator activity never re-renders LoomCanvasStage.
 */
export const CanvasCollabPresence = memo(function CanvasCollabPresence({
  agentId,
  projectId,
  hidden = false,
}: {
  agentId: string;
  projectId?: string | undefined;
  hidden?: boolean;
}) {
  const [peers, setPeers] = useState<readonly LoomCanvasCollabPeer[]>([]);
  const [pageVisible, setPageVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );
  const peersCountRef = useRef(0);
  const selectedIdsRef = useRef<string[]>([]);
  const editingNodeIdRef = useRef<string | null>(null);
  const pushTimerRef = useRef<number | null>(null);

  const normalizedProjectId = projectId?.trim() || "default";

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => setPageVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const streamActive = Boolean(agentId) && !hidden && pageVisible;

  useEffect(() => {
    if (!streamActive) {
      peersCountRef.current = 0;
      setPeers((prev) => (prev.length === 0 ? prev : []));
      emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: [] });
      return;
    }

    const clientId = getLoomCollabClientId();
    let alive = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectDelayMs = 1_500;

    // L2 throttled trailing-flush queues for cursor & live drag frames (zero frames sent when solo)
    let lastCursorSentAt = 0;
    let pendingCursor: LoomCanvasCollabLocalCursorDetail | null = null;
    let cursorFlushTimer: number | null = null;

    let lastDragSentAt = 0;
    let pendingDrag: LoomCanvasCollabLocalDragDetail | null = null;
    let dragFlushTimer: number | null = null;

    const sendRaw = (payload: Record<string, unknown>) => {
      if (!alive || peersCountRef.current === 0) return;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify(payload));
    };

    const flushCursor = () => {
      if (cursorFlushTimer !== null) {
        window.clearTimeout(cursorFlushTimer);
        cursorFlushTimer = null;
      }
      const next = pendingCursor;
      pendingCursor = null;
      if (!next) return;
      lastCursorSentAt = performance.now();
      sendRaw(
        next.visible
          ? { type: "cursor", x: next.x, y: next.y, visible: true }
          : { type: "cursor", visible: false },
      );
    };

    const scheduleCursorSend = (detail: LoomCanvasCollabLocalCursorDetail) => {
      if (!alive || peersCountRef.current === 0) return;
      pendingCursor = detail;
      if (!detail.visible) {
        flushCursor();
        return;
      }
      const elapsed = performance.now() - lastCursorSentAt;
      if (elapsed >= EPHEMERAL_FRAME_THROTTLE_MS) {
        flushCursor();
      } else if (cursorFlushTimer === null) {
        cursorFlushTimer = window.setTimeout(
          flushCursor,
          Math.max(8, EPHEMERAL_FRAME_THROTTLE_MS - elapsed),
        );
      }
    };

    const flushDrag = () => {
      if (dragFlushTimer !== null) {
        window.clearTimeout(dragFlushTimer);
        dragFlushTimer = null;
      }
      const next = pendingDrag;
      pendingDrag = null;
      if (!next) return;
      lastDragSentAt = performance.now();
      sendRaw({
        type: "drag",
        active: next.active,
        nodes: next.active ? next.nodes : [],
      });
    };

    const scheduleDragSend = (detail: LoomCanvasCollabLocalDragDetail) => {
      if (!alive || peersCountRef.current === 0) return;
      pendingDrag = detail;
      if (!detail.active) {
        flushDrag();
        return;
      }
      const elapsed = performance.now() - lastDragSentAt;
      if (elapsed >= EPHEMERAL_FRAME_THROTTLE_MS) {
        flushDrag();
      } else if (dragFlushTimer === null) {
        dragFlushTimer = window.setTimeout(
          flushDrag,
          Math.max(8, EPHEMERAL_FRAME_THROTTLE_MS - elapsed),
        );
      }
    };

    const pushPresenceNow = () => {
      if (!alive || peersCountRef.current === 0) return;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(
        JSON.stringify({
          type: "presence",
          selectedNodeIds: selectedIdsRef.current,
          editingNodeId: editingNodeIdRef.current,
        }),
      );
    };

    const schedulePresencePush = () => {
      if (peersCountRef.current === 0) return;
      if (pushTimerRef.current !== null) window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = window.setTimeout(() => {
        pushTimerRef.current = null;
        pushPresenceNow();
      }, 100);
    };

    const scheduleReconnect = () => {
      if (!alive || reconnectTimer !== null) return;
      const delay = reconnectDelayMs;
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15_000);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (!alive || typeof WebSocket === "undefined") return;
      const url = buildLoomCanvasCollabWsUrl(agentId, normalizedProjectId, clientId);
      const ws = new WebSocket(url);
      socket = ws;

      ws.addEventListener("open", () => {
        if (!alive || socket !== ws) return;
        reconnectDelayMs = 1_500;
        emitLoomCanvasEvent("loom:canvas-refresh-now", { agentId, projectId: normalizedProjectId });
      });

      ws.addEventListener("message", (event) => {
        if (!alive || typeof event.data !== "string") return;
        try {
          const parsed = JSON.parse(event.data) as CollabServerMessage;
          if (parsed.type === "presence") {
            const allMembers = Array.isArray(parsed.members) ? parsed.members : [];
            const nextPeers = allMembers.filter((m) => m.clientId !== clientId);
            const prevCount = peersCountRef.current;
            peersCountRef.current = nextPeers.length;
            setPeers(nextPeers);
            emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: nextPeers });
            if (
              prevCount === 0 &&
              nextPeers.length > 0 &&
              (selectedIdsRef.current.length > 0 || editingNodeIdRef.current)
            ) {
              pushPresenceNow();
            }
          } else if (parsed.type === "revision") {
            if (parsed.sourceClientId === clientId) return;
            if (typeof parsed.revision === "number") {
              emitLoomCanvasEvent("loom:canvas-refresh-now", {
                agentId,
                projectId: parsed.projectId ?? normalizedProjectId,
                revision: parsed.revision,
              });
            }
          } else if (parsed.type === "cursor") {
            if (!parsed.clientId || parsed.clientId === clientId) return;
            emitLoomCanvasEvent("loom:canvas-collab-remote-cursor", {
              clientId: parsed.clientId,
              name: typeof parsed.name === "string" ? parsed.name : "",
              color: typeof parsed.color === "string" ? parsed.color : "#4F46E5",
              x: typeof parsed.x === "number" ? parsed.x : 0,
              y: typeof parsed.y === "number" ? parsed.y : 0,
              visible: parsed.visible !== false,
              at: typeof parsed.at === "number" ? parsed.at : Date.now(),
            });
          } else if (parsed.type === "drag") {
            if (!parsed.clientId || parsed.clientId === clientId) return;
            emitLoomCanvasEvent("loom:canvas-collab-remote-drag", {
              clientId: parsed.clientId,
              name: typeof parsed.name === "string" ? parsed.name : "",
              color: typeof parsed.color === "string" ? parsed.color : "#4F46E5",
              active: Boolean(parsed.active),
              nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
              at: typeof parsed.at === "number" ? parsed.at : Date.now(),
            });
          }
        } catch {
          // Ignore malformed payloads.
        }
      });

      ws.addEventListener("close", () => {
        if (socket === ws) socket = null;
        pendingCursor = null;
        pendingDrag = null;
        if (cursorFlushTimer !== null) {
          window.clearTimeout(cursorFlushTimer);
          cursorFlushTimer = null;
        }
        if (dragFlushTimer !== null) {
          window.clearTimeout(dragFlushTimer);
          dragFlushTimer = null;
        }
        if (peersCountRef.current > 0) {
          peersCountRef.current = 0;
          setPeers([]);
          emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: [] });
        }
        scheduleReconnect();
      });

      ws.addEventListener("error", () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      });
    };

    const offSelection = onLoomCanvasEvent("loom:canvas-selection-changed", (detail) => {
      const ids = Array.isArray(detail?.selectedIds)
        ? detail.selectedIds.filter((id): id is string => typeof id === "string")
        : [];
      selectedIdsRef.current = ids;
      schedulePresencePush();
    });

    const offLocalCursor = onLoomCanvasEvent("loom:canvas-collab-local-cursor", (detail) => {
      if (!detail) return;
      scheduleCursorSend(detail);
    });

    const offLocalDrag = onLoomCanvasEvent("loom:canvas-collab-local-drag", (detail) => {
      if (!detail) return;
      scheduleDragSend(detail);
    });

    const onFocusIn = (event: FocusEvent) => {
      const nextEditing = resolveEditingNodeId(event.target);
      if (nextEditing !== editingNodeIdRef.current) {
        editingNodeIdRef.current = nextEditing;
        schedulePresencePush();
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      const nextEditing = resolveEditingNodeId(event.relatedTarget);
      if (nextEditing !== editingNodeIdRef.current) {
        editingNodeIdRef.current = nextEditing;
        schedulePresencePush();
      }
    };

    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("focusout", onFocusOut, true);
    connect();

    return () => {
      alive = false;
      offSelection();
      offLocalCursor();
      offLocalDrag();
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("focusout", onFocusOut, true);
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      if (cursorFlushTimer !== null) {
        window.clearTimeout(cursorFlushTimer);
        cursorFlushTimer = null;
      }
      if (dragFlushTimer !== null) {
        window.clearTimeout(dragFlushTimer);
        dragFlushTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        socket.close();
      }
      socket = null;
      peersCountRef.current = 0;
      setPeers([]);
      emitLoomCanvasEvent("loom:canvas-collab-presence", { peers: [] });
    };
  }, [agentId, normalizedProjectId, streamActive]);

  if (hidden || peers.length === 0) return null;

  const isEn = isEnglishUi();
  const visiblePeers = peers.slice(0, 4);
  const overflowCount = Math.max(0, peers.length - visiblePeers.length);
  const tooltipText = peers
    .map((peer) =>
      peer.editingNodeId
        ? isEn
          ? `${peer.name} (editing)`
          : `${peer.name}（正在编辑）`
        : isEn
          ? `${peer.name} (online)`
          : `${peer.name}（在线）`,
    )
    .join(isEn ? ", " : "、");

  const handleFocusPeer = (peer: LoomCanvasCollabPeer) => {
    const targetNodeId = peer.editingNodeId ?? peer.selectedNodeIds[0];
    if (targetNodeId) {
      emitLoomCanvasEvent("loom:locate-canvas-node", {
        nodeId: targetNodeId,
        select: false,
      });
    } else {
      emitLoomCanvasEvent("loom:canvas-collab-focus-peer", {
        clientId: peer.clientId,
      });
    }
  };

  return (
    <div
      data-testid="canvas-collab-presence"
      title={isEn ? `Collaborating: ${tooltipText}` : `正在协作：${tooltipText}`}
      className="pointer-events-auto absolute end-4 top-3.5 z-30 inline-flex h-8 items-center gap-2 rounded-full border border-black/[0.06] bg-card/95 px-2.5 text-caption text-foreground shadow-[0_2px_10px_rgba(20,21,24,0.06)] dark:border-border"
    >
      <div className="flex items-center -space-x-1.5">
        {visiblePeers.map((peer) => {
          const peerLabel = peer.editingNodeId
            ? isEn
              ? `${peer.name} (editing) — click to locate`
              : `${peer.name}（正在编辑）— 点击定位`
            : isEn
              ? `${peer.name} — click to locate`
              : `${peer.name} — 点击定位`;
          return (
            <button
              key={peer.clientId}
              type="button"
              onClick={() => handleFocusPeer(peer)}
              title={peerLabel}
              aria-label={peerLabel}
              className="relative inline-flex size-5 cursor-pointer items-center justify-center overflow-hidden rounded-full text-[10px] font-semibold text-white ring-2 ring-card transition-transform duration-150 hover:z-10 hover:scale-110 focus:outline-none focus-visible:ring-primary"
              style={{ backgroundColor: peer.color }}
            >
              {peer.image ? (
                <img
                  src={peer.image}
                  alt={peer.name}
                  className="size-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                peerInitial(peer.name)
              )}
            </button>
          );
        })}
        {overflowCount > 0 ? (
          <span className="inline-flex size-5 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-card">
            +{overflowCount}
          </span>
        ) : null}
      </div>
      <span className="whitespace-nowrap text-caption font-medium text-muted-foreground">
        {isEn
          ? `${peers.length} ${peers.length === 1 ? "collaborator" : "collaborators"}`
          : `${peers.length} 人正在协作`}
      </span>
    </div>
  );
});
