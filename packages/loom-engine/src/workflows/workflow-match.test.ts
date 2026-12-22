import type { LoomWorkflowDefinition } from "@designpod/canvas-contracts/workflow-graph";
import { describe, expect, it } from "vitest";
import { matchWorkflowsByIntent } from "./workflow-match.js";

function makeWorkflow(
  id: string,
  name: string,
  triggerType: "manual" | "chat" | "schedule",
  options: { description?: string; scenario?: string } = {},
): LoomWorkflowDefinition {
  return {
    id,
    name,
    description: options.description ?? "",
    nodes: [
      {
        id: "n-trigger",
        kind: "trigger",
        title: "入口",
        position: { x: 0, y: 0 },
        config: {
          triggerType,
          ...(options.scenario ? { scenario: options.scenario } : {}),
        },
      },
    ],
    edges: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("matchWorkflowsByIntent", () => {
  it("matches manual and scheduled workflows by name/description as well as legacy chat keywords", () => {
    const workflows = [
      makeWorkflow("wf-manual-xhs", "小红书瑞士网格图文生产流", "manual", {
        description: "输入主题自动生成小红书干货图文与配图",
      }),
      makeWorkflow("wf-weekly", "团队汇报流水线", "chat", { scenario: "周报, 复盘" }),
      makeWorkflow("wf-poster", "海报速出流", "chat", { scenario: "poster-gen / 海报" }),
    ];

    const manualMatch = matchWorkflowsByIntent(workflows, "帮我跑一下小红书瑞士网格图文生产流");
    expect(manualMatch[0]?.workflowId).toBe("wf-manual-xhs");
    expect(manualMatch[0]?.score).toBeGreaterThanOrEqual(10);

    const zhMatch = matchWorkflowsByIntent(workflows, "帮我整理一下本周的周报内容");
    expect(zhMatch[0]?.workflowId).toBe("wf-weekly");
    expect(zhMatch[0]?.score).toBeGreaterThanOrEqual(8);

    const enMatch = matchWorkflowsByIntent(workflows, "please run poster-gen for our winter mug");
    expect(enMatch[0]?.workflowId).toBe("wf-poster");
    expect(enMatch[0]?.score).toBeGreaterThanOrEqual(8);

    expect(matchWorkflowsByIntent(workflows, "今天天气真不错")).toEqual([]);
  });
});
