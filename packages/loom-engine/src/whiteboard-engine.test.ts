import { describe, expect, it } from "vitest";
import {
  addWhiteboardElements,
  deleteWhiteboardElements,
  drawWhiteboardFlowchart,
  drawWhiteboardMindmap,
  inspectWhiteboard,
  parseMermaidFlowchart,
  updateWhiteboardElement,
  wrapBalancedLines,
} from "./whiteboard-engine.js";

describe("whiteboard-engine", () => {
  it("wraps CJK paragraphs evenly without tiny 1-2 char orphan lines", () => {
    const lines = wrapBalancedLines("停在画面上。多写的那句道理，删掉。", 180, false);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("lays out cyclic story flowchart with center-aligned spine, straight vertical arrows, side loop lane, and overflow-free diamonds/capsules", () => {
    const res = drawWhiteboardFlowchart("{}", {
      title: "讲故事方法论",
      direction: "TD",
      nodes: [
        {
          id: "n1",
          label: "先定一个人",
          kind: "start",
          note: "一个名字，加上他此刻的动作。先别写主题。",
        },
        {
          id: "n2",
          label: "给他一件正在做的事",
          kind: "process",
          note: "要具体到能拍下来：按咖啡、举相机、站在站台。",
        },
        {
          id: "n3",
          label: "用一件小事打破它",
          kind: "process",
          note: "打断必须是一件事，不是一段心情。",
        },
        {
          id: "n4",
          label: "逼他选一边",
          kind: "process",
          note: "两条路就够。选了就不能两头都要。",
        },
        {
          id: "n5",
          label: "选择要有代价",
          kind: "process",
          note: "代价可以很小：一杯被收回的咖啡，一张写反的纸条。",
        },
        { id: "n6", label: "收在一个画面", kind: "process", note: "最后一句要能被眼睛看见。" },
        {
          id: "n7",
          label: "还记得这个画面吗",
          kind: "decision",
          note: "听的人记不住，就删掉解释，不要再加一句。",
        },
        {
          id: "n8",
          label: "只改一刀",
          kind: "process",
          note: "回到「用一件小事打破它」。改打断，别再加解释。",
        },
        {
          id: "n9",
          label: "讲完，别解释",
          kind: "end",
          note: "停在画面上。多写的那句道理，删掉。",
        },
      ],
      edges: [
        { from: "n1", to: "n2" },
        { from: "n2", to: "n3" },
        { from: "n3", to: "n4" },
        { from: "n4", to: "n5" },
        { from: "n5", to: "n6" },
        { from: "n6", to: "n7" },
        { from: "n7", to: "n8", label: "不记得" },
        { from: "n8", to: "n3" },
        { from: "n7", to: "n9", label: "记得" },
      ],
    });

    const parsed = JSON.parse(res.json) as {
      children: Array<{
        id: string;
        type: string;
        shape?: string;
        points?: Array<[number, number]>;
        text?: { align?: string; children?: Array<{ text: string; bold?: boolean }> };
      }>;
    };

    const geos = parsed.children.filter((el) => el.type === "geometry");
    const arrows = parsed.children.filter((el) => el.type === "arrow-line");
    expect(geos).toHaveLength(9);
    expect(arrows).toHaveLength(9);

    // Every geometry node uses centered styled Slate paragraphs with bold title
    for (const g of geos) {
      expect(g.text?.align).toBe("center");
      expect(g.text?.children?.[0]?.bold).toBe(true);
    }

    // All spine nodes (n1..n7 + n9) share the exact same center X -> zero zigzag vertical arrows!
    const spineGeos = geos.filter((_, idx) => idx !== 7); // idx 7 is n8 ("只改一刀")
    const spineCenters = spineGeos.map((g) =>
      Math.round((g.points![0]![0] + g.points![1]![0]) / 2),
    );
    for (const cx of spineCenters) {
      expect(Math.abs(cx - spineCenters[0]!)).toBeLessThanOrEqual(1);
    }

    // Spine vertical arrows n1->n2..n6->n7 & n7->n9 must be razor-straight
    expect(arrows.slice(0, 6).every((a) => a.shape === "straight")).toBe(true);

    // Diamond n7 must be large enough that inscribed rhombus (0.5*W x 0.5*H) easily fits wrapped text
    const diamond = geos.find((g) => g.shape === "diamond")!;
    const dW = diamond.points![1]![0] - diamond.points![0]![0];
    const dH = diamond.points![1]![1] - diamond.points![0]![1];
    expect(dW).toBeGreaterThanOrEqual(300);
    expect(dH).toBeGreaterThanOrEqual(180);

    // Side-loop node n8 ("只改一刀") sits cleanly to the left of the spine with zero bounding overlap
    const loopNode = geos[7]!;
    const spineMinX = Math.min(...spineGeos.map((g) => g.points![0]![0]));
    expect(loopNode.points![1]![0]).toBeLessThan(spineMinX - 40);
  });

  it("parses Mermaid flowcharts with subgraphs, shapes, and labeled dashed edges", () => {
    const parsed = parseMermaidFlowchart(`
      flowchart LR
        subgraph 输入阶段
          A([用户需求]) --> B{是否明确?}
        end
        B -->|是| C[生成方案]
        B -.->|否| D[追问澄清]
        D --> B
    `);
    expect(parsed.direction).toBe("LR");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]?.title).toBe("输入阶段");
    expect(parsed.nodes.map((n) => n.id)).toEqual(["A", "B", "C", "D"]);
    expect(parsed.nodes[0]?.kind).toBe("terminal");
    expect(parsed.nodes[1]?.kind).toBe("decision");
    expect(parsed.edges[2]?.strokeStyle).toBe("dashed");
    expect(parsed.edges[2]?.label).toBe("否");

    const rendered = drawWhiteboardFlowchart("{}", {
      mermaid: `flowchart TD\nA([开始]) --> B{判断}\nB -->|通过| C[完成]`,
    });
    expect(rendered.nodeCount).toBe(3);
    expect(rendered.edgeCount).toBe(2);
  });

  it("supports full mindmap create, append, rename, delete, and native Plait summary brackets", () => {
    const created = drawWhiteboardMindmap("{}", {
      mindmap: {
        topic: "产品架构",
        children: ["交互层", "引擎层", "数据层"],
      },
    });
    const renamed = drawWhiteboardMindmap(created.json, {
      updateTopic: { target: "交互层", newTopic: "画布交互层" },
      addSummary: {
        parentTopic: "产品架构",
        childTopics: ["画布交互层", "引擎层"],
        summaryText: "核心前端链路",
      },
    });
    expect(renamed.updatedIds).toHaveLength(1);
    expect(renamed.addedIds).toHaveLength(1);

    const inspected = inspectWhiteboard(renamed.json);
    expect(inspected.elements[0]?.childrenTopics).toContain("画布交互层");
    expect(inspected.elements[0]?.childrenTopics).toContain("核心前端链路");

    const deleted = drawWhiteboardMindmap(renamed.json, { deleteTopic: "数据层" });
    expect(deleted.deletedIds).toHaveLength(1);
    expect(inspectWhiteboard(deleted.json).elements[0]?.childrenTopics).not.toContain("数据层");
  });

  it("supports inspect, add_elements (text/note/image/arrow), update_element, and cascading delete_elements", () => {
    const added = addWhiteboardElements("{}", [
      { kind: "text", id: "t1", text: "架构说明标题", bold: true },
      { kind: "shape", id: "s1", title: "前端画布", shape: "process" },
      {
        kind: "image",
        id: "img1",
        imageUrl: "data:image/png;base64,iVBORw0KGgo=",
        width: 300,
        height: 200,
      },
      { kind: "arrow", id: "a1", fromId: "t1", toId: "s1", label: "对应" },
    ]);
    expect(added.elementCount).toBe(4);

    const updated = updateWhiteboardElement(added.json, "s1", {
      title: "新版前端画布",
      note: "支持 120FPS 缩放",
      fill: "#f0f7ff",
    });
    expect(updated.updatedIds).toEqual(["s1"]);
    expect(inspectWhiteboard(updated.json).elements.find((e) => e.id === "s1")?.text).toContain(
      "新版前端画布",
    );

    // Deleting s1 should also automatically remove dangling arrow a1
    const deleted = deleteWhiteboardElements(updated.json, ["s1"]);
    expect(deleted.deletedIds).toEqual(["s1", "a1"]);
    expect(deleted.elementCount).toBe(2);
  });

  it("auto-selects widescreen equal-height horizontal stage columns when 2+ groups exist", () => {
    const res = drawWhiteboardFlowchart("{}", {
      title: "讲故事四阶段",
      groups: [
        { id: "g1", title: "立人" },
        { id: "g2", title: "开口" },
        { id: "g3", title: "转折" },
        { id: "g4", title: "收住" },
      ],
      nodes: [
        { id: "s1", group: "g1", kind: "start", label: "先定一个人", note: "一个名字 + 此刻动作" },
        { id: "s2", group: "g2", kind: "process", label: "正在做的事", note: "具体到能拍下来" },
        {
          id: "s3",
          group: "g2",
          kind: "process",
          label: "选定叙事视角",
          note: "用他的短句或只写看见的",
        },
        {
          id: "s4",
          group: "g3",
          kind: "process",
          label: "一件小事打断",
          note: "具体事件，不是心情",
        },
        {
          id: "s5",
          group: "g3",
          kind: "process",
          label: "二选一与代价",
          note: "选了就不能两头都要",
        },
        {
          id: "s6",
          group: "g4",
          kind: "process",
          label: "停在一个画面",
          note: "最后一句能被眼睛看见",
        },
        { id: "s7", group: "g4", kind: "decision", label: "画面记得住吗" },
        { id: "s8", group: "g4", kind: "end", label: "讲完，别解释" },
        { id: "loop", kind: "note", label: "只改这一刀", note: "重改打断，不重写整篇" },
      ],
      edges: [
        { from: "s1", to: "s2" },
        { from: "s2", to: "s3" },
        { from: "s3", to: "s4" },
        { from: "s4", to: "s5" },
        { from: "s5", to: "s6" },
        { from: "s6", to: "s7" },
        { from: "s7", to: "s8", label: "记得" },
        { from: "s7", to: "loop", label: "不记得" },
        { from: "loop", to: "s4" },
      ],
    });

    expect(res.layoutUsed).toBe("stages");
    const parsed = JSON.parse(res.json) as {
      children: Array<{ id: string; type: string; points?: Array<[number, number]> }>;
    };
    const grpFrames = parsed.children.filter((el) => el.id.startsWith("grp_"));
    expect(grpFrames).toHaveLength(4);
    // All 4 stage columns share identical top Y and identical height -> magazine-clean alignment!
    const topYs = grpFrames.map((f) => f.points![0]![1]);
    const heights = grpFrames.map((f) => f.points![1]![1] - f.points![0]![1]);
    expect(new Set(topYs).size).toBe(1);
    expect(new Set(heights).size).toBe(1);
    // Widescreen composition (total width > total height)
    const minX = Math.min(...grpFrames.map((f) => f.points![0]![0]));
    const maxX = Math.max(...grpFrames.map((f) => f.points![1]![0]));
    expect(maxX - minX).toBeGreaterThan(heights[0]!);
  });

  it("renders equal-width architecture tiers, 2x2 matrix quadrants, and aligned horizontal timeline", () => {
    const arch = drawWhiteboardFlowchart("{}", {
      diagramType: "architecture",
      theme: "slate",
      groups: [
        { id: "ui", title: "表现层" },
        { id: "core", title: "引擎层" },
      ],
      nodes: [
        { id: "a1", group: "ui", label: "Web 画布" },
        { id: "a2", group: "ui", label: "桌面端" },
        { id: "b1", group: "core", label: "自动布局引擎" },
        { id: "b2", group: "core", label: "工具调度器" },
        { id: "b3", group: "core", label: "资产同步" },
      ],
      edges: [{ from: "a1", to: "b1" }],
    });
    expect(arch.layoutUsed).toBe("architecture");
    const archFrames = (
      JSON.parse(arch.json) as { children: Array<{ id: string; points?: Array<[number, number]> }> }
    ).children.filter((c) => c.id.startsWith("grp_"));
    expect(archFrames).toHaveLength(2);
    // Both tiers have identical left X and identical width!
    expect(archFrames[0]!.points![0]![0]).toBe(archFrames[1]!.points![0]![0]);
    expect(archFrames[0]!.points![1]![0]).toBe(archFrames[1]!.points![1]![0]);

    const matrix = drawWhiteboardFlowchart("{}", {
      diagramType: "matrix",
      groups: [
        { id: "q1", title: "Q1 高价值·低成本" },
        { id: "q2", title: "Q2 高价值·高成本" },
        { id: "q3", title: "Q3 低价值·低成本" },
        { id: "q4", title: "Q4 低价值·高成本" },
      ],
      nodes: [
        { id: "m1", group: "q1", label: "自动排版" },
        { id: "m2", group: "q2", label: "多人实时协同" },
        { id: "m3", group: "q3", label: "主题微调" },
        { id: "m4", group: "q4", label: "3D 白板" },
      ],
    });
    expect(matrix.layoutUsed).toBe("matrix");
    const matFrames = (
      JSON.parse(matrix.json) as {
        children: Array<{ id: string; points?: Array<[number, number]> }>;
      }
    ).children.filter((c) => c.id.startsWith("grp_"));
    expect(matFrames).toHaveLength(4);
    expect(new Set(matFrames.map((f) => f.points![1]![0] - f.points![0]![0])).size).toBe(1);
    expect(new Set(matFrames.map((f) => f.points![1]![1] - f.points![0]![1])).size).toBe(1);

    const timeline = drawWhiteboardFlowchart("{}", {
      diagramType: "timeline",
      nodes: [
        { id: "t1", label: "立项", kind: "start" },
        { id: "t2", label: "内测" },
        { id: "t3", label: "发布", kind: "end" },
      ],
      edges: [
        { from: "t1", to: "t2" },
        { from: "t2", to: "t3" },
      ],
    });
    expect(timeline.layoutUsed).toBe("timeline");
    const tParsed = JSON.parse(timeline.json) as {
      children: Array<{ type: string; shape?: string; points?: Array<[number, number]> }>;
    };
    const tGeos = tParsed.children.filter((c) => c.type === "geometry");
    const tArrows = tParsed.children.filter((c) => c.type === "arrow-line");
    expect(
      new Set(tGeos.map((g) => Math.round((g.points![0]![1] + g.points![1]![1]) / 2))).size,
    ).toBe(1);
    expect(tArrows.every((a) => a.shape === "straight")).toBe(true);
  });
});
