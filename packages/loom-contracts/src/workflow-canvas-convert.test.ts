import { describe, expect, it } from "vitest";
import type { LoomCanvasRecord } from "./ipc.js";
import {
  convertCanvasStateToWorkflowGraph,
  normalizeCanvasAspect,
} from "./workflow-canvas-convert.js";

describe("workflow-canvas-convert (unified Canvas -> Workflow converter)", () => {
  it("preserves 3:4 aspect ratio and reads workbenchCanvasForms with single trigger, approval fields, condition branches, and BFS layout", () => {
    const canvasState = {
      workbenchCanvasForms: [
        {
          id: "form-trig",
          role: "trigger",
          title: "Campaign Brief",
          textValue: "Autumn coffee cup launch",
          x: 0,
          y: 0,
        },
        {
          id: "form-cond",
          role: "condition",
          title: "Quality Gate",
          description: "Is the image sharp enough?",
          x: 600,
          y: 0,
        },
        {
          id: "form-ap",
          role: "approval",
          title: "Sign Off",
          confirmMode: "select",
          selectMode: "none",
          formMode: "manual",
          feedbackRequired: true,
          allowRegenerate: false,
          description: "Approve hero poster?",
          x: 900,
          y: 0,
        },
      ],
      workbenchImages: [
        {
          id: "img-hero",
          name: "Hero Poster",
          prompt: "Minimal studio product shot",
          ratio: "3:4",
          x: 300,
          y: 0,
        },
      ],
      workbenchEdges: [
        { id: "ce1", source: "form-trig", target: "img-hero" },
        { id: "ce2", source: "img-hero", target: "form-cond" },
        { id: "ce3", source: "form-cond", target: "form-ap" },
      ],
    } as unknown as LoomCanvasRecord;

    const result = convertCanvasStateToWorkflowGraph(canvasState, { locale: "en-US" });
    expect(result).not.toBeNull();
    // Single trigger enforced — primary trigger form merged into root trigger
    const triggers = result!.nodes.filter((n) => n.kind === "trigger");
    expect(triggers).toHaveLength(1);
    expect(triggers[0]?.config.defaultInput).toBe("Autumn coffee cup launch");

    // 3:4 aspect ratio preserved verbatim
    const imgNode = result!.nodes.find((n) => n.kind === "artifact" && n.config.kind === "image");
    expect(imgNode?.config.aspect).toBe("3:4");

    // Approval form card fields preserved
    const apNode = result!.nodes.find((n) => n.kind === "approval");
    expect(apNode?.config.confirmType).toBe("approve");
    expect(apNode?.config.feedbackRequired).toBe(true);
    expect(apNode?.config.allowRegenerate).toBe(false);

    // Condition outgoing edge carries legal branch + English label
    const condNode = result!.nodes.find((n) => n.kind === "condition");
    const condEdge = result!.edges.find((e) => e.source === condNode?.id);
    expect(condEdge?.branch).toBe("yes");
    expect(condEdge?.label).toBe("Pass");

    // BFS topological layout orders columns strictly left-to-right
    expect(imgNode!.position.x).toBeGreaterThan(triggers[0]!.position.x);
    expect(condNode!.position.x).toBeGreaterThan(imgNode!.position.x);
    expect(apNode!.position.x).toBeGreaterThan(condNode!.position.x);

    // Exact 1:1 workflow nodeId -> source canvas card id mapping preserved for in-place upgrade
    expect(result!.cardIdByNodeId[triggers[0]!.id]).toBe("form-trig");
    expect(result!.cardIdByNodeId[imgNode!.id]).toBe("img-hero");
    expect(result!.cardIdByNodeId[condNode!.id]).toBe("form-cond");
    expect(result!.cardIdByNodeId[apNode!.id]).toBe("form-ap");

    expect(normalizeCanvasAspect("3:4")).toBe("3:4");
    expect(normalizeCanvasAspect("invalid")).toBe("1:1");
  });
});
