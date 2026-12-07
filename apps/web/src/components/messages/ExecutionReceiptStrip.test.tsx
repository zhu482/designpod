import type { MessageBlock } from "@opendesignbot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { deriveExecutionReceipts, ExecutionReceiptStrip } from "./ExecutionReceiptStrip";

describe("ExecutionReceiptStrip", () => {
  it("derives activated skill receipts, aggregated MCP receipts, and failure states", () => {
    const blocks: MessageBlock[] = [
      {
        kind: "steps",
        activatedSkills: ["Loom Workflow Creator"],
        steps: [
          {
            label: "Skill read",
            count: 1,
            category: "skill",
            source: "Loom Workflow Creator",
            outcomes: { succeeded: 1 },
          },
          {
            label: "Feishu doc read",
            count: 2,
            category: "mcp",
            source: "飞书文档",
            outcomes: { succeeded: 2 },
          },
          {
            label: "Notion sync",
            count: 1,
            category: "mcp",
            source: "Notion",
            outcomes: { failed: 1 },
          },
        ],
      },
    ];

    expect(deriveExecutionReceipts(blocks, false)).toEqual([
      {
        key: "skill:loom workflow creator",
        kind: "skill",
        label: "Skill enabled · Loom Workflow Creator",
        state: "default",
        actionIcon: "check",
      },
      {
        key: "mcp:飞书文档",
        kind: "mcp",
        label: "Called MCP · 飞书文档 ×2",
        state: "default",
        actionIcon: "check",
      },
      {
        key: "mcp:notion",
        kind: "mcp",
        label: "MCP failed · Notion",
        state: "error",
        actionIcon: "check",
      },
    ]);

    const html = renderToStaticMarkup(<ExecutionReceiptStrip blocks={blocks} />);
    expect(html).toContain('data-testid="execution-receipt-strip"');
    expect(html).toContain("Skill enabled · Loom Workflow Creator");
    expect(html).toContain("Called MCP · 飞书文档 ×2");
    expect(html).toContain("MCP failed · Notion");
  });

  it("renders nothing for plain messages with no skill/MCP receipts", () => {
    const html = renderToStaticMarkup(
      <ExecutionReceiptStrip blocks={[{ kind: "text", text: "你好" }]} />,
    );
    expect(html).toBe("");
  });

  it("derives Loom design system, export, figma, and external notification receipts", () => {
    const blocks: MessageBlock[] = [
      {
        kind: "steps",
        steps: [
          { label: "设计规范 · 从网页提取", count: 1, category: "canvas", outcomes: { succeeded: 1 } },
          { label: "导入 Figma 设计稿", count: 1, category: "canvas", outcomes: { succeeded: 1 } },
          { label: "导出交付产物 · PDF", count: 1, category: "file", outcomes: { succeeded: 1 } },
          { label: "消息渠道 · 推送通知", count: 1, category: "workflow", outcomes: { succeeded: 1 } },
        ],
      },
    ];
    const receipts = deriveExecutionReceipts(blocks, false);
    expect(receipts.map((r) => r.label)).toEqual([
      "Applied design system",
      "Imported Figma design",
      "Exported deliverables",
      "Sent external notification",
    ]);
  });
});
