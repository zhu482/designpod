import { describe, expect, it } from "vitest";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { applyCanvasTextGenerationResults } from "../canvas-text-generation";

function makeRunningTextNode(overrides?: Partial<CanvasBasicNode>): CanvasBasicNode {
  return {
    id: "text-1",
    kind: "text",
    title: "文本卡片",
    x: 0,
    y: 0,
    width: 320,
    height: 240,
    text: "",
    generation: { requestId: "req-1", status: "running", baseText: "" },
    ...overrides,
  };
}

describe("applyCanvasTextGenerationResults", () => {
  it("persists outputPath onto projectFilePath on initial text delivery", () => {
    const initialNodes = [makeRunningTextNode()];
    const next = applyCanvasTextGenerationResults(initialNodes, [
      {
        binding: {
          requestId: "req-1",
          nodeId: "text-1",
          outputKind: "text",
          outputPath: "canvas-basic-text-text-1.md",
        },
        assistantMessageId: "bg:req-1",
        status: "succeeded",
        content: "# 初稿\n\n第一版正文。",
        outputPath: "canvas-basic-text-text-1.md",
      },
    ]);

    expect(next[0]?.text).toBe("# 初稿\n\n第一版正文。");
    expect(next[0]?.projectFilePath).toBe("canvas-basic-text-text-1.md");
    expect(next[0]?.generation?.status).toBe("succeeded");
  });

  it("applies non-blocking QA polish onto an already-succeeded card unless user edited it manually", () => {
    const deliveredNode = makeRunningTextNode({
      text: "# 初稿\n\n[TODO] 补充细节。",
      projectFilePath: "canvas-basic-text-text-1.md",
      generation: { requestId: "req-1", status: "succeeded" },
    });

    const qaResult = {
      binding: {
        requestId: "req-1",
        nodeId: "text-1",
        outputKind: "text" as const,
        outputPath: "canvas-basic-text-text-1.md",
      },
      assistantMessageId: "bg-qa:req-1",
      status: "succeeded" as const,
      content: "# 初稿\n\n已补全上线时间与负责人细节。",
      outputPath: "canvas-basic-text-text-1.md",
      isQaPolish: true,
      previousContent: "# 初稿\n\n[TODO] 补充细节。",
    };

    const polished = applyCanvasTextGenerationResults([deliveredNode], [qaResult]);
    expect(polished[0]?.text).toBe("# 初稿\n\n已补全上线时间与负责人细节。");

    // If user edited manually before QA finished, QA polish must NOT clobber user edits.
    const manuallyEdited = { ...deliveredNode, text: "# 用户手动改写版" };
    const preserved = applyCanvasTextGenerationResults([manuallyEdited], [qaResult]);
    expect(preserved).toBe(preserved);
    expect(preserved[0]?.text).toBe("# 用户手动改写版");
  });
});
