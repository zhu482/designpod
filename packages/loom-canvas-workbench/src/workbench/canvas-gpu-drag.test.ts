// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import {
  cleanupGpuDragSession,
  createGpuDragSession,
  updateGpuDragSession,
} from "./canvas-gpu-drag";

function buildHost(nodes: Node[], edges: Edge[]): HTMLElement {
  const root = document.createElement("div");
  root.className = "xy-flow-host";

  const nodesWrap = document.createElement("div");
  nodesWrap.className = "react-flow__nodes";
  for (const n of nodes) {
    const el = document.createElement("div");
    el.className = "react-flow__node";
    el.dataset.id = n.id;
    el.style.transform = `translate(${n.position.x}px, ${n.position.y}px)`;
    nodesWrap.appendChild(el);
  }
  root.appendChild(nodesWrap);

  const selWrap = document.createElement("div");
  selWrap.className = "react-flow__nodesselection";
  selWrap.style.transform = "translate(10px, 20px) scale(1)";
  root.appendChild(selWrap);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const e of edges) {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "react-flow__edge");
    g.setAttribute("data-id", e.id);
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", "M10,20 C60,20 140,80 200,80");
    g.appendChild(p);
    svg.appendChild(g);
  }
  root.appendChild(svg);
  return root;
}

describe("canvas-gpu-drag", () => {
  it("moves dragged top-level cards, selection rect, and shifts/stretches edges without React commits", () => {
    const nodes: Node[] = [
      { id: "a", position: { x: 100, y: 50 }, data: {} },
      { id: "b", position: { x: 300, y: 120 }, data: {} },
      { id: "c", position: { x: 500, y: 200 }, data: {} },
    ];
    const edges: Edge[] = [
      { id: "e-ab", source: "a", target: "b" },
      { id: "e-bc", source: "b", target: "c" },
    ];
    const root = buildHost(nodes, edges);

    const session = createGpuDragSession({
      rootEl: root,
      currentNodes: nodes,
      currentEdges: edges,
      draggedIds: ["a", "b"],
    });
    expect(session).not.toBeNull();
    expect(root.classList.contains("is-gpu-dragging")).toBe(true);

    updateGpuDragSession(
      session!,
      new Map([
        ["a", { x: 140, y: 75 }],
        ["b", { x: 340, y: 145 }],
      ]),
    );

    const elA = root.querySelector<HTMLElement>('.react-flow__node[data-id="a"]')!;
    const elB = root.querySelector<HTMLElement>('.react-flow__node[data-id="b"]')!;
    expect(elA.style.transform).toBe("translate(140px, 75px)");
    expect(elB.style.transform).toBe("translate(340px, 145px)");
    expect(elA.classList.contains("dragging")).toBe(true);

    const sel = root.querySelector<HTMLElement>(".react-flow__nodesselection")!;
    expect(sel.style.transform).toContain("translate3d(40px, 25px, 0)");

    // Edge between two dragged nodes shifts as a unit
    const gAB = root.querySelector<SVGGElement>('.react-flow__edge[data-id="e-ab"]')!;
    expect(gAB.style.transform).toBe("translate3d(40px, 25px, 0)");

    // Edge with only source dragged stretches source + control point 1
    const pBC = root.querySelector<SVGPathElement>('.react-flow__edge[data-id="e-bc"] path')!;
    expect(pBC.getAttribute("d")).toBe("M50,45 C100,45 140,80 200,80");

    const committed = cleanupGpuDragSession(session!, root);
    expect(committed.get("a")).toEqual({ x: 140, y: 75 });
    expect(committed.get("b")).toEqual({ x: 340, y: 145 });
    expect(root.classList.contains("is-gpu-dragging")).toBe(false);
    expect(elA.classList.contains("dragging")).toBe(false);
    expect(gAB.style.transform).toBe("");
    expect(pBC.getAttribute("d")).toBe("M10,20 C60,20 140,80 200,80");
  });

  it("moves group descendants in lockstep and falls back when dragging a child node directly", () => {
    const nodes: Node[] = [
      { id: "grp", position: { x: 100, y: 100 }, data: {} },
      { id: "child", parentId: "grp", position: { x: 20, y: 30 }, data: {} },
    ];
    const root = buildHost(
      [
        { id: "grp", position: { x: 100, y: 100 }, data: {} },
        // ReactFlow renders child DOM element at absolute coordinates (120, 130)
        { id: "child", position: { x: 120, y: 130 }, data: {} },
      ],
      [],
    );

    // Direct child drag returns null so ReactFlow's native auto-expand path runs
    expect(
      createGpuDragSession({
        rootEl: root,
        currentNodes: nodes,
        currentEdges: [],
        draggedIds: ["child"],
      }),
    ).toBeNull();

    // Dragging the parent group moves the child in lockstep
    const session = createGpuDragSession({
      rootEl: root,
      currentNodes: nodes,
      currentEdges: [],
      draggedIds: ["grp"],
    });
    expect(session).not.toBeNull();

    updateGpuDragSession(session!, new Map([["grp", { x: 150, y: 140 }]]));
    const childEl = root.querySelector<HTMLElement>('.react-flow__node[data-id="child"]')!;
    expect(childEl.style.transform).toBe("translate(170px, 170px)");

    const committed = cleanupGpuDragSession(session!, root);
    expect(committed.size).toBe(1);
    expect(committed.get("grp")).toEqual({ x: 150, y: 140 });
  });

  it("keeps GPU drag active for collapsed groups with hidden children and moves NodeToolbar in screen-space lockstep", () => {
    const nodes: Node[] = [
      { id: "grp", position: { x: 100, y: 100 }, data: {} },
      { id: "hidden-child", parentId: "grp", hidden: true, position: { x: 16, y: 16 }, data: {} },
    ];
    // Only the collapsed group wrapper is mounted in DOM (hidden child is unmounted)
    const root = buildHost([{ id: "grp", position: { x: 100, y: 100 }, data: {} }], []);

    const viewport = document.createElement("div");
    viewport.className = "react-flow__viewport";
    viewport.style.transform = "translate(0px, 0px) scale(2)";
    root.appendChild(viewport);

    const toolbar = document.createElement("div");
    toolbar.className = "react-flow__node-toolbar loom-group-toolbar";
    toolbar.style.transform = "translate(400px, 200px) translate(-100%, -100%)";
    root.appendChild(toolbar);

    const session = createGpuDragSession({
      rootEl: root,
      currentNodes: nodes,
      currentEdges: [],
      draggedIds: ["grp"],
    });
    expect(session).not.toBeNull();
    expect(session!.viewportZoom).toBe(2);

    updateGpuDragSession(session!, new Map([["grp", { x: 125, y: 110 }]]));
    // Delta is (+25, +10) in flow coords => (+50px, +20px) in screen coords at 2x zoom
    expect(toolbar.style.transform).toBe(
      "translate3d(50px, 20px, 0) translate(400px, 200px) translate(-100%, -100%)",
    );

    cleanupGpuDragSession(session!, root);
    expect(toolbar.style.transform).toBe("translate(400px, 200px) translate(-100%, -100%)");
  });
});
