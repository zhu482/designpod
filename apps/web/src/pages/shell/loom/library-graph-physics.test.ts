// @vitest-environment jsdom
import type { KnowledgeGraphEdge, LoomKnowledgeGraphNode } from "@designpod/canvas-contracts/library";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  extractPinnedGraphPositions,
  readSavedGraphPositions,
  saveGraphPositions,
  stepGraphPhysics,
  syncGraphPhysicsState,
} from "./library-graph-physics";

function makeNode(id: string, x: number, y: number): LoomKnowledgeGraphNode {
  return {
    id,
    kind: "asset",
    label: id,
    subtitle: "",
    x,
    y,
    radius: 32,
    degree: 1,
    clusterId: "cluster-1",
    clusterIndex: 0,
    tags: [],
  };
}

describe("library-graph-physics", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("elastically pulls connected neighbors when dragging a node and keeps dragged node locked 1:1", () => {
    const nodes = [makeNode("a", 0, 0), makeNode("b", 140, 0), makeNode("c", 600, 600)];
    const edges: KnowledgeGraphEdge[] = [
      { id: "e1", source: "a", target: "b", kind: "lineage", label: "derived", strength: 1 },
    ];
    const state = syncGraphPhysicsState(null, nodes, edges, {});

    // Drag node A far to the right
    state.draggingId = "a";
    const bodyA = state.bodies.get("a")!;
    bodyA.x = 360;
    bodyA.y = 80;
    bodyA.pinned = true;

    const neighbors = new Set(["b"]);
    for (let i = 0; i < 12; i += 1) {
      stepGraphPhysics(state, neighbors);
    }

    // Dragged node stays locked exactly where placed
    expect(state.bodies.get("a")?.x).toBe(360);
    expect(state.bodies.get("a")?.y).toBe(80);
    // Connected neighbor B glides toward A
    expect(state.bodies.get("b")!.x).toBeGreaterThan(155);
    expect(state.bodies.get("b")!.y).toBeGreaterThan(5);
    // Unrelated distant node C stays put
    expect(state.bodies.get("c")!.x).toBeCloseTo(600, 1);
  });

  it("persists and restores pinned positions cleanly and settles after drag release", () => {
    const nodes = [makeNode("a", 0, 0), makeNode("b", 120, 0)];
    const edges: KnowledgeGraphEdge[] = [
      { id: "e1", source: "a", target: "b", kind: "concept", label: "tag", strength: 0.7 },
    ];
    const state = syncGraphPhysicsState(null, nodes, edges, {});

    const bodyA = state.bodies.get("a")!;
    bodyA.x = 220;
    bodyA.y = -40;
    bodyA.pinned = true;

    const pinned = extractPinnedGraphPositions(state);
    saveGraphPositions(pinned);
    expect(readSavedGraphPositions()).toEqual({ a: { x: 220, y: -40 } });

    const reloaded = syncGraphPhysicsState(null, nodes, edges, readSavedGraphPositions());
    expect(reloaded.bodies.get("a")?.x).toBe(220);
    expect(reloaded.bodies.get("a")?.y).toBe(-40);
    expect(reloaded.bodies.get("a")?.pinned).toBe(true);

    // Physics settles to rest after release
    let active = true;
    for (let i = 0; i < 200 && active; i += 1) {
      active = stepGraphPhysics(reloaded, new Set(["b"]));
    }
    expect(active).toBe(false);
  });
});
