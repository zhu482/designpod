import type { KnowledgeGraphEdge, LoomKnowledgeGraphNode } from "@designpod/canvas-contracts/library";

export interface GraphNodePosition {
  x: number;
  y: number;
}

export interface GraphPhysicsBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  radius: number;
  pinned: boolean;
}

export interface GraphPhysicsEdge {
  source: string;
  target: string;
  restLength: number;
  strength: number;
}

export interface GraphPhysicsState {
  bodies: Map<string, GraphPhysicsBody>;
  edges: GraphPhysicsEdge[];
  draggingId: string | null;
}

const NODE_POSITIONS_STORAGE_KEY = "loom.library.graph.nodePositions.v1";

export function readSavedGraphPositions(): Record<string, GraphNodePosition> {
  try {
    const raw = window.localStorage.getItem(NODE_POSITIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, GraphNodePosition> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        value &&
        typeof value === "object" &&
        typeof (value as GraphNodePosition).x === "number" &&
        typeof (value as GraphNodePosition).y === "number" &&
        Number.isFinite((value as GraphNodePosition).x) &&
        Number.isFinite((value as GraphNodePosition).y)
      ) {
        out[id] = {
          x: Math.round((value as GraphNodePosition).x * 10) / 10,
          y: Math.round((value as GraphNodePosition).y * 10) / 10,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveGraphPositions(positions: Record<string, GraphNodePosition>): void {
  try {
    if (Object.keys(positions).length === 0) {
      window.localStorage.removeItem(NODE_POSITIONS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(NODE_POSITIONS_STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Ignore storage quota errors
  }
}

export function syncGraphPhysicsState(
  prev: GraphPhysicsState | null,
  nodes: readonly LoomKnowledgeGraphNode[],
  edges: readonly KnowledgeGraphEdge[],
  savedPositions: Readonly<Record<string, GraphNodePosition>>,
): GraphPhysicsState {
  const bodies = new Map<string, GraphPhysicsBody>();
  for (const node of nodes) {
    const existing = prev?.bodies.get(node.id);
    const saved = savedPositions[node.id];
    if (existing) {
      bodies.set(node.id, {
        ...existing,
        homeX: node.x,
        homeY: node.y,
        radius: Math.max(24, node.radius || 32),
      });
    } else if (saved) {
      bodies.set(node.id, {
        x: saved.x,
        y: saved.y,
        vx: 0,
        vy: 0,
        homeX: node.x,
        homeY: node.y,
        radius: Math.max(24, node.radius || 32),
        pinned: true,
      });
    } else {
      bodies.set(node.id, {
        x: node.x,
        y: node.y,
        vx: 0,
        vy: 0,
        homeX: node.x,
        homeY: node.y,
        radius: Math.max(24, node.radius || 32),
        pinned: false,
      });
    }
  }

  const physicsEdges: GraphPhysicsEdge[] = [];
  for (const edge of edges) {
    const s = bodies.get(edge.source);
    const t = bodies.get(edge.target);
    if (!s || !t) continue;
    const baseDist = Math.hypot(t.homeX - s.homeX, t.homeY - s.homeY);
    const restLength = Math.max(105, Math.min(260, baseDist || 145));
    const strength =
      edge.kind === "lineage" || edge.kind === "manual"
        ? 0.042
        : edge.kind === "concept"
          ? 0.026
          : 0.03;
    physicsEdges.push({
      source: edge.source,
      target: edge.target,
      restLength,
      strength,
    });
  }

  return {
    bodies,
    edges: physicsEdges,
    draggingId: prev?.draggingId && bodies.has(prev.draggingId) ? prev.draggingId : null,
  };
}

/**
 * Advances one damped spring-relaxation tick so neighbors follow a dragged node organically
 * and nearby nodes softly avoid overlapping, while keeping the dragged node locked 1:1 to the pointer.
 * Returns `true` while motion is still active and needs another animation frame.
 */
export function stepGraphPhysics(
  state: GraphPhysicsState,
  activeNeighborIds: ReadonlySet<string> | null,
): boolean {
  const draggingId = state.draggingId;
  const entries = Array.from(state.bodies.entries());
  if (entries.length === 0) return false;

  const forces = new Map<string, { fx: number; fy: number }>();
  for (const [id] of entries) {
    forces.set(id, { fx: 0, fy: 0 });
  }

  // 1. Elastic spring along edges connected to the dragged node (or gently settling neighbors)
  for (const edge of state.edges) {
    const a = state.bodies.get(edge.source);
    const b = state.bodies.get(edge.target);
    if (!a || !b) continue;
    const touchesActive =
      draggingId === edge.source ||
      draggingId === edge.target ||
      Boolean(activeNeighborIds && (activeNeighborIds.has(edge.source) || activeNeighborIds.has(edge.target)));
    if (!touchesActive) continue;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 0.001;
    const stretch = dist - edge.restLength;
    // Only pull/push gently when stretched or compressed past a soft deadzone
    if (Math.abs(stretch) < 6) continue;
    const pull = stretch * edge.strength;
    const fx = (dx / dist) * pull;
    const fy = (dy / dist) * pull;

    if (edge.source !== draggingId && !a.pinned) {
      const fa = forces.get(edge.source)!;
      fa.fx += fx;
      fa.fy += fy;
    }
    if (edge.target !== draggingId && !b.pinned) {
      const fb = forces.get(edge.target)!;
      fb.fx -= fx;
      fb.fy -= fy;
    }
  }

  // 2. Soft local collision avoidance so moved nodes & pulled neighbors never stack directly on top of each other
  const count = entries.length;
  for (let i = 0; i < count; i++) {
    const [idA, a] = entries[i]!;
    for (let j = i + 1; j < count; j++) {
      const [idB, b] = entries[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minGap = a.radius + b.radius + 26;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minGap * minGap) continue;
      const dist = Math.sqrt(distSq) || 0.001;
      const overlap = (minGap - dist) * 0.06;
      const rx = (dx / dist) * overlap;
      const ry = (dy / dist) * overlap;

      const aMovable = idA !== draggingId && !a.pinned;
      const bMovable = idB !== draggingId && !b.pinned;
      if (aMovable) {
        const fa = forces.get(idA)!;
        fa.fx -= rx;
        fa.fy -= ry;
      }
      if (bMovable) {
        const fb = forces.get(idB)!;
        fb.fx += rx;
        fb.fy += ry;
      }
    }
  }

  // 3. Very subtle tether toward home anchor for unpinned nodes so the graph stays balanced & never drifts away
  let maxSpeed = 0;
  const damping = 0.8;
  const maxStep = 14;

  for (const [id, body] of entries) {
    if (id === draggingId || body.pinned) {
      body.vx = 0;
      body.vy = 0;
      continue;
    }
    const f = forces.get(id)!;
    // Gentle tether keeps non-dragged nodes grounded when nothing pulls them
    const tetherStrength = draggingId && activeNeighborIds?.has(id) ? 0.006 : 0.012;
    f.fx += (body.homeX - body.x) * tetherStrength;
    f.fy += (body.homeY - body.y) * tetherStrength;

    body.vx = (body.vx + f.fx) * damping;
    body.vy = (body.vy + f.fy) * damping;

    const speed = Math.hypot(body.vx, body.vy);
    if (speed > maxStep) {
      body.vx = (body.vx / speed) * maxStep;
      body.vy = (body.vy / speed) * maxStep;
    }

    if (speed > 0.08) {
      body.x += body.vx;
      body.y += body.vy;
      if (speed > maxSpeed) maxSpeed = speed;
    } else {
      body.vx = 0;
      body.vy = 0;
    }
  }

  return draggingId !== null || maxSpeed > 0.14;
}

export function snapshotGraphPositions(
  state: GraphPhysicsState,
): Record<string, GraphNodePosition> {
  const out: Record<string, GraphNodePosition> = {};
  for (const [id, body] of state.bodies) {
    out[id] = { x: body.x, y: body.y };
  }
  return out;
}

export function extractPinnedGraphPositions(
  state: GraphPhysicsState,
): Record<string, GraphNodePosition> {
  const out: Record<string, GraphNodePosition> = {};
  for (const [id, body] of state.bodies) {
    if (body.pinned) {
      out[id] = {
        x: Math.round(body.x * 10) / 10,
        y: Math.round(body.y * 10) / 10,
      };
    }
  }
  return out;
}
