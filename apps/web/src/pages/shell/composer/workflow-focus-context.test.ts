import type { LoomWorkflowDefinition, LoomWorkflowRun } from "@designpod/canvas-contracts/workflow-graph";
import { describe, expect, it } from "vitest";
import {
  buildWorkflowScopeContext,
  formatWorkflowNodeChipLabel,
  getWorkflowSlashCommands,
} from "./workflow-focus-context";

const sampleWorkflow: LoomWorkflowDefinition = {
  id: "wf-poster",
  name: "Launch Poster Flow",
  description: "Generates hero visual posters from a brief",
  nodes: [
    {
      id: "n-trigger",
      kind: "trigger",
      title: "Brief Entry",
      position: { x: 0, y: 0 },
      config: { triggerType: "manual", defaultInput: "Summer campaign" },
    },
    {
      id: "n-llm",
      kind: "llm",
      title: "Creative Concept",
      position: { x: 320, y: 0 },
      config: { executionMode: "model", model: "gpt-4o", prompt: "Draft 3 concepts for {{input}}" },
    },
    {
      id: "n-img",
      kind: "artifact",
      title: "Hero Poster",
      position: { x: 640, y: 0 },
      config: { kind: "image", aspect: "3:4", prompt: "{{input}}" },
    },
  ],
  edges: [
    { id: "e1", source: "n-trigger", target: "n-llm" },
    { id: "e2", source: "n-llm", target: "n-img" },
  ],
  createdAt: 1000,
  updatedAt: 2000,
};

describe("workflow-focus-context", () => {
  it("builds workflow-scoped hidden context including selected node and run errors", () => {
    const failedRun: LoomWorkflowRun = {
      id: "run-9",
      workflowId: "wf-poster",
      status: "failed",
      startedAt: 3000,
      error: "Image model quota exceeded",
      stepRuns: {
        "n-img": {
          nodeId: "n-img",
          status: "failed",
          error: "Image model quota exceeded",
        },
      },
    };

    const ctx = buildWorkflowScopeContext({
      workflow: sampleWorkflow,
      selectedNode: sampleWorkflow.nodes[1]!,
      latestRun: failedRun,
      onClearSelectedNode: () => {},
    });

    expect(ctx).toContain("[Workflow Editor Canvas Context]");
    expect(ctx).toContain('Active workflow: "Launch Poster Flow" (workflow_id: wf-poster)');
    expect(ctx).toContain('n-llm (llm) "Creative Concept" [SELECTED]');
    expect(ctx).toContain('Focused node on canvas: id=n-llm, kind=llm, title="Creative Concept"');
    expect(ctx).toContain("loom_save_workflow(action: \"patch\")");
    expect(ctx).toContain("Failed steps: n-img: Image model quota exceeded");
  });

  it("handles empty workflow state gracefully", () => {
    const ctx = buildWorkflowScopeContext({
      workflow: null,
      selectedNode: null,
      latestRun: null,
      onClearSelectedNode: () => {},
    });

    expect(ctx).toContain("[Workflow Editor Canvas Context]");
    expect(ctx).toContain("Active workflow: none selected yet");
  });

  it("formats selected node chip labels and exposes only workflow-focused slash commands", () => {
    const chip = formatWorkflowNodeChipLabel(
      sampleWorkflow.nodes[1]!,
      (d) => (d.message as string) ?? "",
    );
    expect(chip).toBe("Creative Concept · AI Step");

    const cmds = getWorkflowSlashCommands((d) => (d.message as string) ?? "");
    const names = cmds.map((c) => c.command);
    expect(names).toEqual(["/create", "/optimize", "/add-step", "/capabilities", "/run"]);
    expect(names).not.toContain("/image");
    expect(names).not.toContain("/slides");
    expect(names).not.toContain("/storyboard");
  });
});
