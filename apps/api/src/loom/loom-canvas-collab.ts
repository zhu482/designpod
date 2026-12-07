/**
 * In-memory real-time collaboration hub for Loom canvas rooms:
 * - L1: sub-100ms revision broadcast + online collaborator presence & card occupancy
 * - L2: ephemeral live cursors + real-time card drag frames (world coordinates,
 *   never persisted, zero echo to sender, auto-cleaned on disconnect).
 */

export interface CanvasCollabMember {
  readonly clientId: string;
  readonly userId: string;
  readonly name: string;
  readonly email?: string | undefined;
  readonly image?: string | null | undefined;
  readonly color: string;
  readonly selectedNodeIds: readonly string[];
  readonly editingNodeId: string | null;
  readonly connectedAt: number;
  readonly lastSeenAt: number;
}

export interface CanvasCollabDragNodePosition {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface CanvasCollabPresencePayload {
  readonly type: "presence";
  readonly members: readonly CanvasCollabMember[];
  readonly serverTime: number;
}

export interface CanvasCollabRevisionPayload {
  readonly type: "revision";
  readonly agentId: string;
  readonly projectId: string;
  readonly revision: number;
  readonly sourceClientId?: string | undefined;
  readonly updatedBy?: { readonly userId: string; readonly name: string } | undefined;
  readonly at: number;
}

export interface CanvasCollabCursorPayload {
  readonly type: "cursor";
  readonly clientId: string;
  readonly name: string;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
  readonly at: number;
}

export interface CanvasCollabDragPayload {
  readonly type: "drag";
  readonly clientId: string;
  readonly name: string;
  readonly color: string;
  readonly active: boolean;
  readonly nodes: readonly CanvasCollabDragNodePosition[];
  readonly at: number;
}

export type CanvasCollabServerEvent =
  | CanvasCollabPresencePayload
  | CanvasCollabRevisionPayload
  | CanvasCollabCursorPayload
  | CanvasCollabDragPayload;

export type CanvasCollabSender = (event: CanvasCollabServerEvent) => void;

const COLLABORATOR_PALETTE = [
  "#4F46E5", // indigo
  "#059669", // emerald
  "#D97706", // amber
  "#E11D48", // rose
  "#7C3AED", // violet
  "#0284C7", // sky
  "#EA580C", // orange
  "#0D9488", // teal
] as const;

export function pickCollaboratorColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % COLLABORATOR_PALETTE.length;
  return COLLABORATOR_PALETTE[idx] ?? COLLABORATOR_PALETTE[0];
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeSelectedNodeIds(ids: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
    if (unique.length >= 24) break;
  }
  return unique;
}

function normalizeDragNodes(
  nodes: readonly CanvasCollabDragNodePosition[] | undefined,
): readonly CanvasCollabDragNodePosition[] {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const normalized: CanvasCollabDragNodePosition[] = [];
  const seen = new Set<string>();
  for (const item of nodes) {
    if (!item || typeof item.id !== "string") continue;
    const id = item.id.trim();
    if (!id || seen.has(id)) continue;
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    seen.add(id);
    normalized.push({
      id,
      x: Math.round(item.x * 10) / 10,
      y: Math.round(item.y * 10) / 10,
    });
    if (normalized.length >= 64) break;
  }
  return normalized;
}

interface RoomClient {
  member: CanvasCollabMember;
  send: CanvasCollabSender;
  dragging: boolean;
}

export class LoomCanvasCollabHub {
  private readonly rooms = new Map<string, Map<string, RoomClient>>();

  private resolveSlot(
    room: Map<string, RoomClient>,
    clientId: string,
    userId?: string,
  ): { slotKey: string; entry: RoomClient } | null {
    if (userId) {
      const exactKey = `${userId}:${clientId}`;
      const exact = room.get(exactKey);
      if (exact) return { slotKey: exactKey, entry: exact };
    }
    for (const [slotKey, entry] of room) {
      if (entry.member.clientId === clientId && (!userId || entry.member.userId === userId)) {
        return { slotKey, entry };
      }
    }
    return null;
  }

  join(
    roomKey: string,
    identity: {
      clientId: string;
      userId: string;
      name: string;
      email?: string | undefined;
      image?: string | null | undefined;
    },
    send: CanvasCollabSender,
  ): () => void {
    const now = Date.now();
    let room = this.rooms.get(roomKey);
    if (!room) {
      room = new Map();
      this.rooms.set(roomKey, room);
    }

    const slotKey = `${identity.userId}:${identity.clientId}`;
    const member: CanvasCollabMember = {
      clientId: identity.clientId,
      userId: identity.userId,
      name: identity.name,
      ...(identity.email ? { email: identity.email } : {}),
      ...(identity.image !== undefined ? { image: identity.image } : {}),
      color: pickCollaboratorColor(slotKey),
      selectedNodeIds: [],
      editingNodeId: null,
      connectedAt: now,
      lastSeenAt: now,
    };

    room.set(slotKey, { member, send, dragging: false });
    this.broadcastPresence(roomKey);

    let left = false;
    return () => {
      if (left) return;
      left = true;
      const currentRoom = this.rooms.get(roomKey);
      if (!currentRoom) return;
      const existing = currentRoom.get(slotKey);
      const wasDragging = Boolean(existing && existing.send === send && existing.dragging);
      const leavingMember = existing?.member;
      if (existing && existing.send === send) {
        currentRoom.delete(slotKey);
      }
      if (currentRoom.size === 0) {
        this.rooms.delete(roomKey);
      } else {
        if (wasDragging && leavingMember) {
          this.broadcastToPeers(currentRoom, slotKey, {
            type: "drag",
            clientId: leavingMember.clientId,
            name: leavingMember.name,
            color: leavingMember.color,
            active: false,
            nodes: [],
            at: Date.now(),
          });
        }
        this.broadcastPresence(roomKey);
      }
    };
  }

  updatePresence(
    roomKey: string,
    clientId: string,
    patch: {
      selectedNodeIds?: readonly string[] | undefined;
      editingNodeId?: string | null | undefined;
    },
    userId?: string,
  ): boolean {
    const room = this.rooms.get(roomKey);
    const resolved = room ? this.resolveSlot(room, clientId, userId) : null;
    if (!room || !resolved) return false;
    const { entry } = resolved;

    const nextSelected =
      patch.selectedNodeIds !== undefined
        ? normalizeSelectedNodeIds(patch.selectedNodeIds)
        : entry.member.selectedNodeIds;
    const nextEditing =
      patch.editingNodeId !== undefined
        ? typeof patch.editingNodeId === "string" && patch.editingNodeId.trim()
          ? patch.editingNodeId.trim()
          : null
        : entry.member.editingNodeId;

    const changed =
      !sameStringArray(entry.member.selectedNodeIds, nextSelected) ||
      entry.member.editingNodeId !== nextEditing;

    entry.member = {
      ...entry.member,
      selectedNodeIds: nextSelected,
      editingNodeId: nextEditing,
      lastSeenAt: Date.now(),
    };

    if (changed) {
      this.broadcastPresence(roomKey);
    }
    return true;
  }

  broadcastCursor(
    roomKey: string,
    clientId: string,
    payload: {
      x?: number | undefined;
      y?: number | undefined;
      visible: boolean;
    },
    userId?: string,
  ): number {
    const room = this.rooms.get(roomKey);
    const resolved = room ? this.resolveSlot(room, clientId, userId) : null;
    if (!room || !resolved) return 0;
    const { slotKey, entry } = resolved;

    entry.member = { ...entry.member, lastSeenAt: Date.now() };
    if (room.size <= 1) return 0;

    const visible = Boolean(payload.visible);
    const x = visible && Number.isFinite(payload.x) ? Math.round((payload.x as number) * 10) / 10 : 0;
    const y = visible && Number.isFinite(payload.y) ? Math.round((payload.y as number) * 10) / 10 : 0;
    if (visible && (!Number.isFinite(payload.x) || !Number.isFinite(payload.y))) {
      return 0;
    }

    return this.broadcastToPeers(room, slotKey, {
      type: "cursor",
      clientId: entry.member.clientId,
      name: entry.member.name,
      color: entry.member.color,
      x,
      y,
      visible,
      at: Date.now(),
    });
  }

  broadcastDrag(
    roomKey: string,
    clientId: string,
    payload: {
      active: boolean;
      nodes?: readonly CanvasCollabDragNodePosition[] | undefined;
    },
    userId?: string,
  ): number {
    const room = this.rooms.get(roomKey);
    const resolved = room ? this.resolveSlot(room, clientId, userId) : null;
    if (!room || !resolved) return 0;
    const { slotKey, entry } = resolved;

    entry.member = { ...entry.member, lastSeenAt: Date.now() };
    const normalizedNodes = payload.active ? normalizeDragNodes(payload.nodes) : [];
    const active = Boolean(payload.active) && normalizedNodes.length > 0;
    const wasDragging = entry.dragging;
    entry.dragging = active;

    if (!active && !wasDragging) return 0;
    if (room.size <= 1) return 0;

    return this.broadcastToPeers(room, slotKey, {
      type: "drag",
      clientId: entry.member.clientId,
      name: entry.member.name,
      color: entry.member.color,
      active,
      nodes: normalizedNodes,
      at: Date.now(),
    });
  }

  broadcastRevision(
    roomKey: string,
    payload: Omit<CanvasCollabRevisionPayload, "type" | "at">,
  ): number {
    const room = this.rooms.get(roomKey);
    if (!room || room.size === 0) return 0;

    const event: CanvasCollabRevisionPayload = {
      type: "revision",
      ...payload,
      at: Date.now(),
    };
    let delivered = 0;
    for (const entry of room.values()) {
      if (
        payload.sourceClientId &&
        entry.member.clientId === payload.sourceClientId &&
        (!payload.updatedBy?.userId || entry.member.userId === payload.updatedBy.userId)
      ) {
        continue;
      }
      try {
        entry.send(event);
        delivered += 1;
      } catch {
        // Closed streams are cleaned up via close/error handlers.
      }
    }
    return delivered;
  }

  getRoomMembers(roomKey: string): readonly CanvasCollabMember[] {
    const room = this.rooms.get(roomKey);
    if (!room) return [];
    return Array.from(room.values(), (entry) => entry.member);
  }

  roomCount(): number {
    return this.rooms.size;
  }

  private broadcastToPeers(
    room: Map<string, RoomClient>,
    excludeClientId: string,
    event: CanvasCollabServerEvent,
  ): number {
    let delivered = 0;
    for (const [peerClientId, entry] of room) {
      if (peerClientId === excludeClientId) continue;
      try {
        entry.send(event);
        delivered += 1;
      } catch {
        // Closed streams are cleaned up via close/error handlers.
      }
    }
    return delivered;
  }

  private broadcastPresence(roomKey: string): void {
    const room = this.rooms.get(roomKey);
    if (!room || room.size === 0) return;
    const event: CanvasCollabPresencePayload = {
      type: "presence",
      members: Array.from(room.values(), (entry) => entry.member),
      serverTime: Date.now(),
    };
    for (const entry of room.values()) {
      try {
        entry.send(event);
      } catch {
        // Closed streams are cleaned up via onAbort.
      }
    }
  }
}
