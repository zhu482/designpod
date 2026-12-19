import { describe, expect, it } from "vitest";
import type { CanvasWorkflowDetail } from "../platform/workflow-bridge";
import { buildSpreadWorkflowFlow } from "./workflow-to-canvas";

describe("workflow-to-canvas buildSpreadWorkflowFlow", () => {
  it("materializes browser, tool, canvas_op, and subworkflow nodes with all edges intact while excluding notes", () => {
    const detail: CanvasWorkflowDetail = {
      summary: {
        id: "wf-spread-1",
        title: "Full Node Kinds",
        steps: 6,
        updatedAt: new Date(1000).toISOString(),
        lastRun: null,
      },
      revision: 1000,
      graph: {
        nodes: [
          { id: "n-trig", kind: "trigger", at: { x: 0, y: 0 }, fields: { label: "Start" } },
          {
            id: "n-browser",
            kind: "browser",
            at: { x: 200, y: 0 },
            fields: { label: "Fetch", action: "extract", url: "https://example.com" },
          },
          {
            id: "n-tool",
            kind: "tool",
            at: { x: 400, y: 0 },
            fields: { label: "Lookup", toolName: "loom_design_system_list" },
          },
          {
            id: "n-sub",
            kind: "subworkflow",
            at: { x: 600, y: 0 },
            fields: { label: "Subflow", workflowId: "wf-child" },
          },
          {
            id: "n-op",
            kind: "canvas_op",
            at: { x: 800, y: 0 },
            fields: { label: "Arrange", operation: "upsert_card" },
          },
          { id: "n-out", kind: "output", at: { x: 1000, y: 0 }, fields: { title: "Done" } },
          { id: "n-note", kind: "note", at: { x: 0, y: 300 }, fields: { text: "Annotation" } },
        ],
        edges: [
          { id: "e1", from: "n-trig", to: "n-browser", type: "text" },
          { id: "e2", from: "n-browser", to: "n-tool", type: "text" },
          { id: "e3", from: "n-tool", to: "n-sub", type: "text" },
          { id: "e4", from: "n-sub", to: "n-op", type: "text" },
          { id: "e5", from: "n-op", to: "n-out", type: "text" },
        ],
        strokes: [],
      },
    };

    const spread = buildSpreadWorkflowFlow(detail, { x: 100, y: 100 }, []);
    expect(spread).not.toBeNull();
    expect(spread!.flow.stepOrder).toHaveLength(6);
    expect(spread!.edges).toHaveLength(5);
    expect(spread!.flow.nodeMap["n-browser"]).toBeDefined();
    expect(spread!.flow.nodeMap["n-tool"]).toBeDefined();
    expect(spread!.flow.nodeMap["n-sub"]).toBeDefined();
    expect(spread!.flow.nodeMap["n-op"]).toBeDefined();
    expect(spread!.flow.nodeMap["n-note"]).toBeUndefined();
    expect(
      spread!.basicNodes.find((b) => b.id === spread!.flow.nodeMap["n-browser"])?.text,
    ).toContain("https://example.com");
  });
});
