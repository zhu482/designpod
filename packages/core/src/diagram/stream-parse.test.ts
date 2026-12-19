import { expectLinearTime } from "@designpod/contracts/test-timing";
import { describe, expect, it } from "vitest";
import {
  parseStreamingDiagramSpec,
  renderStreamingStructuredDiagram,
  renderStructuredDiagram,
} from "./index.js";

const SAMPLE_LINE_DIAGRAM = [
  'Diagram("architecture", "订单支付系统架构", "LR")',
  'Group("g1", "接入与路由")',
  'Group("g2", "核心交易引擎")',
  'Node("n1", "客户端请求", "g1", "网页 / 小程序")',
  'Node("n2", "风控分流", "g1", "规则判定", "decision")',
  'Node("n3", "订单服务", "g2", "状态机与落库", "focus")',
  'Node("n4", "支付回调", "g2", "异步对账")',
  'Edge("n1", "n2", "校验")',
  'Edge("n2", "n3", "放行", "solid", "spine")',
  'Edge("n3", "n4", "结算")',
].join("\n");

const SAMPLE_JSON_DIAGRAM = JSON.stringify(
  {
    type: "architecture",
    title: "设计协同引擎",
    direction: "LR",
    groups: [
      { id: "g1", title: "输入层" },
      { id: "g2", title: "渲染层" },
    ],
    nodes: [
      { id: "n1", title: "用户需求", group: "g1" },
      { id: "n2", title: "OpenUI 流式解析", group: "g2", kind: "focus" },
      { id: "n3", title: "画布白板输出", group: "g2" },
    ],
    edges: [
      { from: "n1", to: "n2", label: "流式推送" },
      { from: "n2", to: "n3", label: "一键编辑" },
    ],
  },
  null,
  2,
);

describe("streaming structured diagram parser", () => {
  it("progressively grows nodes and edges char-by-char for OpenUI line-DSL without throwing", () => {
    let maxNodesSeen = 0;
    let maxEdgesSeen = 0;
    let svgRenderedCount = 0;

    for (let i = 1; i <= SAMPLE_LINE_DIAGRAM.length; i += 3) {
      const slice = SAMPLE_LINE_DIAGRAM.slice(0, i);
      const spec = parseStreamingDiagramSpec(slice);
      if (spec) {
        expect(spec.nodes.length).toBeGreaterThanOrEqual(maxNodesSeen);
        maxNodesSeen = spec.nodes.length;
        maxEdgesSeen = Math.max(maxEdgesSeen, spec.edges.length);
      }
    }

    const finalBundle = renderStreamingStructuredDiagram(SAMPLE_LINE_DIAGRAM);
    expect(finalBundle).not.toBeNull();
    expect(finalBundle!.spec.type).toBe("architecture");
    expect(finalBundle!.spec.title).toBe("订单支付系统架构");
    expect(finalBundle!.spec.groups).toHaveLength(2);
    expect(finalBundle!.spec.nodes).toHaveLength(4);
    expect(finalBundle!.spec.edges).toHaveLength(3);
    expect(finalBundle!.svg).toContain("<svg");
    expect(finalBundle!.buildWhiteboardJson()).toContain("订单服务");
    svgRenderedCount += 1;
    expect(svgRenderedCount).toBe(1);
    expect(maxNodesSeen).toBe(4);
    expect(maxEdgesSeen).toBe(3);
  });

  it("progressively renders partial JSON diagrams mid-stream before the closing brace arrives", () => {
    // Cut off right in the middle of the 3rd node's title string
    const cutIdx = SAMPLE_JSON_DIAGRAM.indexOf("画布白板");
    expect(cutIdx).toBeGreaterThan(20);
    const partial = SAMPLE_JSON_DIAGRAM.slice(0, cutIdx + 2);

    const partialBundle = renderStreamingStructuredDiagram(partial);
    expect(partialBundle).not.toBeNull();
    expect(partialBundle!.spec.nodes).toHaveLength(2);
    expect(partialBundle!.spec.groups).toHaveLength(2);
    expect(partialBundle!.svg).toContain("<svg");

    // Full char-by-char sweep must never throw
    for (let i = 1; i <= SAMPLE_JSON_DIAGRAM.length; i += 4) {
      expect(() => parseStreamingDiagramSpec(SAMPLE_JSON_DIAGRAM.slice(0, i))).not.toThrow();
    }

    // Complete JSON also works through standard renderStructuredDiagram
    const fullBundle = renderStructuredDiagram(SAMPLE_JSON_DIAGRAM);
    expect(fullBundle?.spec.nodes).toHaveLength(3);
    expect(fullBundle?.spec.edges).toHaveLength(2);
  });

  it("preserves positional null args, symbol bindings, full-width Chinese punctuation, and multi-row groups", () => {
    const src = [
      'Diagram("architecture", "混合链路", "LR")',
      'g1 = Group("g1", "接入层", "stage", 1)',
      'g2 = Group（"g2"，"底座供给"，"supply"，2）',
      'n1 = Node("n1", "网关", g1, "入口", "focus")',
      'n2 = Node("n2", "无分组节点", null, "说明", "decision")',
      'Edge(n1, n2, null, "dashed", "spine", "loop")',
    ].join("\n");

    const spec = parseStreamingDiagramSpec(src);
    expect(spec).not.toBeNull();
    expect(spec!.groups).toEqual([
      { id: "g1", title: "接入层", variant: "stage", row: 1 },
      { id: "g2", title: "底座供给", variant: "supply", row: 2 },
    ]);
    expect(spec!.nodes[0]).toMatchObject({
      id: "n1",
      title: "网关",
      group: "g1",
      subtitle: "入口",
      kind: "focus",
    });
    expect(spec!.nodes[1]).toMatchObject({
      id: "n2",
      title: "无分组节点",
      subtitle: "说明",
      kind: "decision",
    });
    expect(spec!.nodes[1]?.group).toBeUndefined();
    expect(spec!.edges[0]).toMatchObject({
      from: "n1",
      to: "n2",
      style: "dashed",
      emphasis: "spine",
      role: "loop",
    });
  });

  it("handles truncated JSON primitives, comments, and avoids fake tree root mid-stream", () => {
    const withCommentsAndPrimitives = [
      "{",
      '  "type": "flow",',
      "  // mid-stream comment",
      '  "nodes": [{ "id": "n1", "title": "Start" }],',
      '  "flag": nul',
    ].join("\n");
    const parsed = parseStreamingDiagramSpec(withCommentsAndPrimitives);
    expect(parsed?.nodes).toHaveLength(1);
    expect(parsed?.nodes[0]?.title).toBe("Start");

    // Partial tree without children array yet must NOT invent a fake root node.
    const partialTree = '{"type":"tree","title":"Roadmap"';
    expect(parseStreamingDiagramSpec(partialTree)).toBeNull();
  });

  it("stays linear time on large streaming inputs", () => {
    const buildLarge = (n: number) => {
      const lines = ['Diagram("flow", "Large Flow", "LR")'];
      for (let i = 0; i < n; i += 1) {
        lines.push(`Node("n${i}", "Step ${i}")`);
      }
      return lines.join("\n");
    };
    const small = buildLarge(40);
    const large = buildLarge(400);
    expectLinearTime(() => {
      parseStreamingDiagramSpec(small);
      parseStreamingDiagramSpec(large);
    });
  });
});
