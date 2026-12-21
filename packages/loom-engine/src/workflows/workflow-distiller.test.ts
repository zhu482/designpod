import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import type { ChatTraceMessage } from "./workflow-distiller.js";
import {
  convertChatTraceToWorkflowGraph,
  distillWorkflowFromCanvas,
  distillWorkflowFromChatTrace,
} from "./workflow-distiller.js";

describe("workflow-distiller (unified canvas & chat distillation)", () => {
  it("extracts a clean multi-step workflow from chat tool history, deduplicating retries and filtering failed/read-only calls", () => {
    const messages: ChatTraceMessage[] = [
      {
        id: "m1",
        role: "user",
        text: "帮我调研竞品官网，做一张双十一咖啡杯 3:4 主图，让我确认方向后再生成落地页",
      },
      {
        id: "m2",
        role: "bot",
        text: "先查一下画布和竞品页面",
        toolCalls: [
          // Read-only & internal meta calls should be ignored
          { tool: "find_tool", args: { query: "browser" } },
          { tool: "search_history", args: { query: "咖啡杯" } },
          { tool: "loom_canvas_query", args: { action: "overview" } },
          // Deferred tool invoked through use_tool should unwrap to its native node
          {
            tool: "use_tool",
            args: {
              name: "loom_browser",
              arguments: {
                action: "collect",
                url: "https://brand.example.com",
                instruction: "提取竞品核心卖点与视觉调性",
              },
            },
          },
          // Failed call should be ignored
          {
            tool: "loom_browser",
            args: { action: "open", url: "https://broken.example.com" },
            failed: true,
          },
          // First attempt of hero image (consecutive retry with same title)
          {
            tool: "loom_media",
            args: {
              action: "generate",
              kind: "image",
              title: "主视觉海报",
              prompt: "初版咖啡杯海报",
              aspect_ratio: "3:4",
            },
          },
          // Second successful attempt should win via consecutive dedupe
          {
            tool: "loom_media",
            args: {
              action: "generate",
              kind: "image",
              title: "主视觉海报",
              prompt: "极简雾白棚拍钛金属咖啡杯主视觉",
              aspect_ratio: "3:4",
            },
          },
        ],
        askQuestion: "主视觉方案已生成，是否按当前构图继续制作落地页？",
        askOptions: ["直接采用", "换暖光重做"],
      },
      {
        id: "m3",
        role: "user",
        text: "直接采用",
      },
      {
        id: "m4",
        role: "bot",
        text: "已生成落地页并发送通知",
        toolCalls: [
          {
            tool: "loom_webpage",
            args: {
              action: "generate",
              title: "新品首发落地页",
              prompt: "制作极简高级咖啡杯发售页",
            },
          },
          {
            tool: "loom_workflow",
            args: { action: "start", workflow_id: "wf-qa-check", title: "质量复核" },
          },
          {
            tool: "loom_notification",
            args: { action: "send", message: "落地页已完成交付" },
          },
        ],
      },
    ];

    const graph = convertChatTraceToWorkflowGraph(messages, { locale: "zh-CN" });
    expect(graph).not.toBeNull();
    expect(graph!.nodes.map((n) => n.kind)).toEqual([
      "trigger",
      "browser",
      "media",
      "approval",
      "artifact",
      "subworkflow",
      "notify",
    ]);

    const mediaNode = graph!.nodes.find((n) => n.kind === "media");
    expect(mediaNode?.config.aspect).toBe("3:4");
    expect(String(mediaNode?.config.prompt)).toContain("极简雾白棚拍钛金属咖啡杯主视觉");
    expect(String(mediaNode?.config.prompt)).not.toContain("初版咖啡杯海报");

    const approvalNode = graph!.nodes.find((n) => n.kind === "approval");
    expect(approvalNode?.config.confirmType).toBe("pick");
    expect(approvalNode?.config.mode).toBe("custom");

    const subworkflowNode = graph!.nodes.find((n) => n.kind === "subworkflow");
    expect(subworkflowNode?.config.workflowId).toBe("wf-qa-check");

    expect(graph!.edges).toHaveLength(graph!.nodes.length - 1);
  });

  it("parameterizes canvas workflows via LLM while strictly preserving node IDs, cardIdByNodeId 1:1 mapping, and disallowed-key safety", async () => {
    const canvasState = {
      workbenchCanvasForms: [
        {
          id: "card-brief",
          role: "trigger",
          title: "咖啡杯需求",
          textValue: "双十一限量雾白咖啡杯首发",
          x: 0,
          y: 0,
        },
      ],
      workbenchImages: [
        {
          id: "card-poster",
          name: "主视觉海报",
          prompt: "双十一限量雾白咖啡杯棚拍 3:4",
          ratio: "3:4",
          x: 420,
          y: 0,
        },
      ],
      workbenchEdges: [{ id: "e1", source: "card-brief", target: "card-poster" }],
    } as unknown as LoomCanvasRecord;

    const runLlmPrompt = vi.fn(async (prompt: string) => {
      expect(prompt).toContain("双十一限量雾白咖啡杯");
      // Extract the generated non-trigger node id dynamically from the draft JSON inside prompt
      const idMatch = prompt.match(/"id":"(n-[^"]+)"[^}]*"kind":"(?:artifact|media)"/);
      const imgNodeId = idMatch?.[1] ?? "n-img-1";
      return [
        "```json",
        JSON.stringify({
          name: "新品视觉首发工作流",
          description: "输入任意产品主题，一键生成 3:4 棚拍主视觉",
          nodes: [
            {
              id: "n-trigger",
              title: "产品主题输入",
              fields: {
                defaultInput: "输入产品名称与卖点",
                triggerType: "SHOULD_BE_IGNORED_NOT_WHITELISTED",
              },
            },
            {
              id: imgNodeId,
              title: "棚拍主视觉生成",
              fields: {
                prompt: "根据 {{trigger.input}} 生成极简高级棚拍 3:4 主视觉",
              },
            },
          ],
        }),
        "```",
      ].join("\n");
    });

    const distilled = await distillWorkflowFromCanvas(canvasState, {
      locale: "zh-CN",
      runLlmPrompt,
    });
    expect(distilled).not.toBeNull();
    expect(distilled!.parameterized).toBe(true);
    expect(distilled!.name).toBe("新品视觉首发工作流");
    expect(distilled!.cardIdByNodeId?.["n-trigger"]).toBe("card-brief");

    const triggerNode = distilled!.nodes.find((n) => n.kind === "trigger");
    expect(triggerNode?.config.defaultInput).toBe("输入产品名称与卖点");
    expect(triggerNode?.config.triggerType).toBe("manual");

    const imgNode = distilled!.nodes.find((n) => n.kind === "artifact" || n.kind === "media");
    expect(imgNode?.title).toBe("棚拍主视觉生成");
    expect(imgNode?.config.prompt).toContain("{{trigger.input}}");
    expect(distilled!.cardIdByNodeId?.[imgNode!.id]).toBe("card-poster");
  });

  it("gracefully falls back to deterministic extraction when LLM parameterization fails or conversation has only text turns", async () => {
    const messages: ChatTraceMessage[] = [
      { id: "u1", role: "user", text: "帮我把产品功能整理成 3 条电梯演讲卖点" },
      { id: "b1", role: "bot", text: "1. 轻量化设计\n2. 续航翻倍\n3. 即开即用" },
    ];

    const failingLlm = vi.fn(async () => {
      throw new Error("model quota exceeded");
    });

    const distilled = await distillWorkflowFromChatTrace(messages, {
      locale: "zh-CN",
      runLlmPrompt: failingLlm,
    });
    expect(distilled).not.toBeNull();
    expect(distilled!.parameterized).toBe(false);
    expect(distilled!.warnings.length).toBeGreaterThan(0);
    expect(distilled!.nodes.map((n) => n.kind)).toEqual(["trigger", "llm"]);
    expect(String(distilled!.nodes[1]?.config.prompt)).toContain("{{input}}");
  });
});
