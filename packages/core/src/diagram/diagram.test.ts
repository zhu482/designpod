import { describe, expect, it } from "vitest";
import {
  compileDiagramToWhiteboardJson,
  isDiagramFence,
  layoutDiagram,
  mergeDiagramIntoWhiteboardJson,
  normalizeDiagramSpec,
  parseDiagramSpec,
  renderStructuredDiagram,
} from "./index.js";
import type { PositionedNode } from "./types.js";

function boxesOverlap(a: PositionedNode, b: PositionedNode): boolean {
  return !(
    a.x + a.w <= b.x + 0.5 ||
    b.x + b.w <= a.x + 0.5 ||
    a.y + a.h <= b.y + 0.5 ||
    b.y + b.h <= a.y + 0.5
  );
}

const COMPLEX_ARCHITECTURE_JSON = JSON.stringify({
  type: "architecture",
  direction: "LR",
  title: "演示文稿全链路架构",
  groups: [
    { id: "supply", title: "素材与标杆供给", variant: "supply" },
    { id: "s1", title: "一、定场合与冻结大纲", variant: "stage", row: 1 },
    { id: "s2", title: "二、锁视觉规范 · 蓝图与配图并行", variant: "stage", row: 1 },
    { id: "s3", title: "三、流式生成、逐页体检与交付", variant: "stage", row: 2 },
  ],
  nodes: [
    { id: "lib_brand", group: "supply", title: "个人品牌库（标志与规范）", kind: "muted" },
    { id: "lib_page", group: "supply", title: "单页灵感库（千余张标杆）", kind: "muted" },
    { id: "lib_chart", group: "supply", title: "图表架构库（近千张图型）", kind: "muted" },
    { id: "req", group: "s1", title: "用户需求", subtitle: "聊天/卡片" },
    { id: "check", group: "s1", title: "场合明确?", kind: "decision" },
    { id: "ask", group: "s1", title: "最多追问一轮", kind: "muted" },
    { id: "outline", group: "s1", title: "冻结大纲", subtitle: "密度流派" },
    {
      id: "spec",
      group: "s2",
      title: "提炼并锁死视觉规范",
      subtitle: "三锚点定色盘与字阶",
      kind: "focus",
    },
    {
      id: "blueprint",
      group: "s2",
      title: "输出每页版式与图表蓝图",
      subtitle: "跨库借骨架，强制剥色重染",
    },
    {
      id: "images",
      group: "s2",
      title: "并发提前生成关键页配图",
      subtitle: "共用同一套视觉美术指导",
    },
    {
      id: "stream",
      group: "s3",
      title: "流式生成整套幻灯片",
      subtitle: "注入工艺铁律与图标配图",
      kind: "focus",
    },
    { id: "audit", group: "s3", title: "逐页渲染硬体检", subtitle: "查溢出重叠对比字数" },
    { id: "qa", group: "s3", title: "截图看图挑刺", subtitle: "审留白质感与节奏" },
    { id: "gate", group: "s3", title: "零阻断?", kind: "decision" },
    { id: "fix", group: "s3", title: "合并手术修补（最多两轮可回滚）", kind: "muted" },
    {
      id: "deliver",
      group: "s3",
      title: "交付画布卡片",
      subtitle: "即看即播可编辑",
      kind: "focus",
    },
    { id: "export", group: "s3", title: "微调导出", subtitle: "改单页转档" },
  ],
  edges: [
    { from: "lib_brand", to: "spec", role: "supply" },
    { from: "lib_page", to: "spec", role: "supply" },
    { from: "lib_chart", to: "blueprint", role: "supply" },
    { from: "req", to: "check" },
    { from: "check", to: "outline" },
    { from: "check", to: "ask", label: "缺关键信息", style: "dashed" },
    { from: "ask", to: "outline", style: "dashed" },
    { from: "outline", to: "spec", emphasis: "spine" },
    { from: "spec", to: "blueprint", label: "复杂页结构规划", emphasis: "spine" },
    { from: "spec", to: "images", label: "关键页并发预生图", emphasis: "spine" },
    { from: "blueprint", to: "stream", emphasis: "spine" },
    { from: "images", to: "stream", emphasis: "spine" },
    { from: "stream", to: "audit", emphasis: "spine" },
    { from: "audit", to: "qa" },
    { from: "qa", to: "gate" },
    { from: "gate", to: "deliver", label: "过关", emphasis: "spine" },
    { from: "gate", to: "fix", label: "有阻断项", style: "dashed", role: "loop" },
    { from: "fix", to: "audit", style: "dashed", role: "loop" },
    { from: "deliver", to: "export" },
  ],
});

const TREE_JSON = JSON.stringify({
  type: "tree",
  direction: "LR",
  title: "ODB 图表引擎能力树",
  root: {
    title: "统一图谱引擎",
    subtitle: "结构驱动",
    children: [
      {
        title: "三大内置图型",
        children: ["逻辑流程图", "多阶段架构图", "思维导图 / 树图"],
      },
      {
        title: "图形优美保障",
        children: ["真字体测宽与均衡折行", "克制中性色盘与黑曜石锚点", "白底避让边标签"],
      },
      {
        title: "白板无缝编辑",
        children: ["树图直转原生脑图", "架构图直转绑定卡片箭头"],
      },
    ],
  },
});

describe("structured diagram engine", () => {
  it("detects diagram fence languages accurately", () => {
    expect(isDiagramFence("diagram")).toBe(true);
    expect(isDiagramFence("odb-diagram")).toBe(true);
    expect(isDiagramFence("architecture")).toBe(true);
    expect(isDiagramFence("svg")).toBe(false);
    expect(isDiagramFence("mermaid")).toBe(false);
  });

  it("lays out a complex 17-node multi-stage architecture with zero node overlaps and group containment", () => {
    const bundle = renderStructuredDiagram(COMPLEX_ARCHITECTURE_JSON);
    expect(bundle).not.toBeNull();
    const { layout, svg } = bundle!;

    expect(layout.groups).toHaveLength(4);
    expect(layout.nodes).toHaveLength(17);
    expect(layout.edges).toHaveLength(19);
    expect(svg).toContain('data-diagram="architecture"');
    expect(svg).toContain("<polygon"); // decision diamonds
    expect(svg).toContain('stroke="#18181b"'); // focus obsidian nodes

    // Invariant 1: zero pairwise node overlaps
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        const a = layout.nodes[i]!;
        const b = layout.nodes[j]!;
        expect(boxesOverlap(a, b), `Nodes "${a.id}" and "${b.id}" overlapped`).toBe(false);
      }
    }

    // Invariant 2: every grouped node is fully contained within its group container
    const groupById = new Map(layout.groups.map((g) => [g.id, g]));
    for (const n of layout.nodes) {
      if (!n.group) continue;
      const g = groupById.get(n.group)!;
      expect(n.x).toBeGreaterThanOrEqual(g.x);
      expect(n.y).toBeGreaterThanOrEqual(g.y);
      expect(n.x + n.w).toBeLessThanOrEqual(g.x + g.w);
      expect(n.y + n.h).toBeLessThanOrEqual(g.y + g.h);
    }

    // Invariant 3: supply lane sits cleanly above Row 1, and Row 2 sits cleanly below Row 1
    const supply = groupById.get("supply")!;
    const s1 = groupById.get("s1")!;
    const s2 = groupById.get("s2")!;
    const s3 = groupById.get("s3")!;
    expect(supply.y + supply.h).toBeLessThan(s2.y);
    expect(s1.h).toBe(s2.h); // Row 1 equalized heights
    expect(s3.y).toBeGreaterThan(s1.y + s1.h + 30); // generous inter-row corridor
  });

  it("lays out tidy trees with zero overlaps and compiles to native PlaitMind whiteboard JSON", () => {
    const spec = parseDiagramSpec(TREE_JSON);
    expect(spec?.type).toBe("tree");
    const layout = layoutDiagram(spec!);

    expect(layout.nodes.length).toBe(12);
    expect(layout.edges.length).toBe(11);
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        expect(boxesOverlap(layout.nodes[i]!, layout.nodes[j]!)).toBe(false);
      }
    }

    const wbJson = compileDiagramToWhiteboardJson(spec!, layout);
    const parsed = JSON.parse(wbJson) as {
      format: string;
      children: Array<{ type: string; isRoot?: boolean; children?: unknown[] }>;
      stats: { mindmaps: number };
    };
    expect(parsed.format).toBe("loom-whiteboard-v3");
    expect(parsed.stats.mindmaps).toBe(1);
    expect(parsed.children[0]?.type).toBe("mind");
    expect(parsed.children[0]?.isRoot).toBe(true);
    expect(parsed.children[0]?.children).toHaveLength(3);
  });

  it("compiles flow/architecture diagrams into native bound PlaitGeometry + PlaitArrowLine elements", () => {
    const bundle = renderStructuredDiagram(COMPLEX_ARCHITECTURE_JSON)!;
    const wbJson = bundle.buildWhiteboardJson();
    const parsed = JSON.parse(wbJson) as {
      format: string;
      children: Array<{
        type: string;
        source?: { boundId?: string };
        target?: { boundId?: string };
      }>;
      stats: { frames: number; shapes: number; connectors: number };
    };
    expect(parsed.format).toBe("loom-whiteboard-v3");
    expect(parsed.stats.frames).toBe(4);
    expect(parsed.stats.shapes).toBe(17);
    expect(parsed.stats.connectors).toBe(19);
    const arrows = parsed.children.filter((c) => c.type === "arrow-line");
    expect(arrows).toHaveLength(19);
    expect(arrows.every((a) => Boolean(a.source?.boundId && a.target?.boundId))).toBe(true);
  });

  it("handles relaxed JSON (trailing commas & line comments) cleanly", () => {
    const relaxed = `{
      // Simple flow
      "type": "flow",
      "nodes": [
        { "id": "a", "title": "开始", },
        { "id": "b", "title": "结束", },
      ],
      "edges": [
        { "from": "a", "to": "b", },
      ],
    }`;
    const bundle = renderStructuredDiagram(relaxed);
    expect(bundle).not.toBeNull();
    expect(bundle?.layout.nodes).toHaveLength(2);
    expect(bundle?.layout.edges).toHaveLength(1);
  });

  it("normalizes direct object specs and merges into existing whiteboard with replaceBoard=true/false", () => {
    const firstSpec = normalizeDiagramSpec({
      type: "flow",
      title: "第一张图",
      nodes: [
        { id: "a", title: "需求入口", kind: "focus" },
        { id: "b", title: "交付", kind: "card" },
      ],
      edges: [{ from: "a", to: "b", label: "通过" }],
    });
    expect(firstSpec).not.toBeNull();
    const firstLayout = layoutDiagram(firstSpec!);
    const firstWb = mergeDiagramIntoWhiteboardJson("", firstSpec!, firstLayout, {
      replaceBoard: true,
    });
    const firstParsed = JSON.parse(firstWb.json) as {
      format: string;
      children: Array<{ id: string; points?: Array<[number, number]> }>;
    };
    expect(firstParsed.format).toBe("loom-whiteboard-v3");
    expect(firstWb.nodeCount).toBe(2);
    expect(firstWb.edgeCount).toBe(1);

    const existingMaxY = Math.max(
      ...firstParsed.children.flatMap((el) => (el.points ?? []).map((pt) => pt[1])),
    );

    // Append second diagram below existing content without overlap
    const secondSpec = normalizeDiagramSpec({
      type: "architecture",
      title: "第二张图",
      groups: [{ id: "g1", title: "核心阶段", variant: "stage" }],
      nodes: [
        { id: "c", title: "设计评审", group: "g1" },
        { id: "d", title: "上线发布", group: "g1", kind: "focus" },
      ],
      edges: [{ from: "c", to: "d" }],
    });
    expect(secondSpec).not.toBeNull();
    const secondLayout = layoutDiagram(secondSpec!);
    const appended = mergeDiagramIntoWhiteboardJson(firstWb.json, secondSpec!, secondLayout, {
      replaceBoard: false,
    });
    const appendedParsed = JSON.parse(appended.json) as {
      children: Array<{ id: string; points?: Array<[number, number]> }>;
    };
    expect(appendedParsed.children.length).toBe(
      firstParsed.children.length + appended.addedIds.length,
    );
    const addedSet = new Set(appended.addedIds);
    const newMinY = Math.min(
      ...appendedParsed.children
        .filter((el) => addedSet.has(el.id))
        .flatMap((el) => (el.points ?? []).map((pt) => pt[1])),
    );
    expect(newMinY).toBeGreaterThan(existingMaxY);

    // Replace existing board cleanly
    const replaced = mergeDiagramIntoWhiteboardJson(firstWb.json, secondSpec!, secondLayout, {
      replaceBoard: true,
    });
    const replacedParsed = JSON.parse(replaced.json) as {
      children: Array<{ id: string }>;
      previewPngPath?: string;
    };
    expect(replacedParsed.children.length).toBe(replaced.addedIds.length);
    expect(replacedParsed.previewPngPath).toBeUndefined();
  });

  it("avoids stacked obstacles for supply feeders, upward return loops, and separates reject lanes", () => {
    const spec = normalizeDiagramSpec({
      type: "architecture",
      direction: "LR",
      title: "AI 设计素材审核与入库流",
      groups: [
        { id: "supply", title: "素材与规范供给层", variant: "supply" },
        { id: "s1", title: "01 素材接收", variant: "stage", row: 1 },
        { id: "s2", title: "02 并行预检与审核", variant: "stage", row: 1 },
        { id: "s3", title: "03 打回修补", variant: "stage", row: 2 },
        { id: "s4", title: "04 正式入库", variant: "stage", row: 2 },
      ],
      nodes: [
        { id: "pool", title: "候选素材池", group: "supply" },
        { id: "brand", title: "品牌规范库", group: "supply" },
        { id: "policy", title: "权利与政策库", group: "supply" },
        { id: "intake", title: "统一提报", group: "s1", kind: "focus" },
        { id: "visual", title: "视觉与规格预检", group: "s2" },
        { id: "comply", title: "合规预检", group: "s2" },
        { id: "review", title: "人工审核通过？", group: "s2", kind: "decision" },
        { id: "reject_log", title: "记录退回原因", group: "s3", kind: "muted" },
        { id: "fix", title: "定点修补", group: "s3", kind: "muted" },
        { id: "archive", title: "归档与索引", group: "s4" },
        { id: "lib", title: "正式素材库", group: "s4", kind: "focus" },
      ],
      edges: [
        { from: "pool", to: "intake", label: "提交候选", style: "dashed", role: "supply" },
        { from: "brand", to: "visual", label: "加载规范", style: "dashed", role: "supply" },
        { from: "policy", to: "comply", label: "加载规则", style: "dashed", role: "supply" },
        { from: "intake", to: "visual", label: "视觉检查" },
        { from: "intake", to: "comply", label: "合规检查" },
        { from: "visual", to: "review", label: "视觉结论" },
        { from: "comply", to: "review", label: "风险提示" },
        { from: "review", to: "archive", label: "审核通过", emphasis: "spine" },
        { from: "archive", to: "lib", label: "发布入库", emphasis: "spine" },
        { from: "review", to: "reject_log", label: "不通过", style: "dashed", role: "loop" },
        { from: "reject_log", to: "fix", label: "派发问题", style: "dashed" },
        { from: "fix", to: "intake", label: "返回复检", style: "dashed", role: "loop" },
      ],
    })!;

    const layout = layoutDiagram(spec);
    const groupById = new Map(layout.groups.map((g) => [g.id, g]));
    const edgeByPair = (a: string, b: string) =>
      layout.edges.find((e) => e.from === a && e.to === b)!;

    // 1. Supply feeder label sits cleanly above stage 1 header (never collides with "01 素材接收")
    const supplyIntake = edgeByPair("pool", "intake");
    expect(supplyIntake.labelY!).toBeLessThan(groupById.get("s1")!.y);

    // 2. Supply feeder to bottom stacked card routes around obstacle instead of slicing through top card
    const policyComply = edgeByPair("policy", "comply");
    expect(policyComply.routeKind).toBe("elbow");
    expect(policyComply.points.length).toBeGreaterThanOrEqual(4);

    // 3. Upward rework edge from stacked card sweeps cleanly along outer left gutter
    const fixIntake = edgeByPair("fix", "intake");
    expect(fixIntake.routeKind).toBe("elbow");
    expect(fixIntake.srcConn).toEqual([0, 0.5]);
    expect(fixIntake.dstConn).toEqual([0, 0.5]);

    // 4. Reject branch exits from diamond bottom port on a distinct corridor lane from solid pass edge
    const passEdge = edgeByPair("review", "archive");
    const rejectEdge = edgeByPair("review", "reject_log");
    expect(rejectEdge.srcConn).toEqual([0.5, 1]);
    expect(rejectEdge.labelY).not.toBe(passEdge.labelY);

    // 5. Compiled Plait JSON preserves non-default label position on supply feeder
    const wb = mergeDiagramIntoWhiteboardJson("", spec, layout, { replaceBoard: true });
    const parsed = JSON.parse(wb.json) as {
      children: Array<{
        type: string;
        texts?: Array<{ position?: number; text?: { children?: Array<{ text?: string }> } }>;
      }>;
    };
    const supplyArrow = parsed.children.find(
      (el) =>
        el.type === "arrow-line" &&
        el.texts?.some((t) => t.text?.children?.some((c) => c.text === "提交候选")),
    );
    expect(supplyArrow?.texts?.[0]?.position).toBeLessThan(0.45);
  });

  it("routes same-row skip edges underneath row 0 when a top supply lane exists instead of slicing through supply headers", () => {
    const spec = parseDiagramSpec(
      JSON.stringify({
        type: "architecture",
        direction: "LR",
        title: "夏日新品全链路架构",
        groups: [
          { id: "sup", title: "底层资产与运营支撑", variant: "supply" },
          { id: "s1", title: "一、公域触达", variant: "stage", row: 1 },
          { id: "s2", title: "二、深度转化", variant: "stage", row: 1 },
        ],
        nodes: [
          { id: "vis", group: "sup", title: "视觉系统" },
          { id: "chain", group: "sup", title: "冷萃供应链" },
          { id: "a", group: "s1", title: "首页承接" },
          { id: "b", group: "s1", title: "限定菜单" },
          { id: "c", group: "s2", title: "工艺拆解" },
          { id: "d", group: "s2", title: "领券核销", kind: "focus" },
        ],
        edges: [
          { from: "vis", to: "a", role: "supply", style: "dashed" },
          { from: "chain", to: "c", role: "supply", style: "dashed" },
          { from: "a", to: "b" },
          { from: "b", to: "c" },
          { from: "c", to: "d" },
          // Skip edge spanning across b & c while supply lane sits directly above
          { from: "a", to: "d", label: "直达核销" },
        ],
      }),
    );
    expect(spec).not.toBeNull();
    const layout = layoutDiagram(spec!);
    const supGroup = layout.groups.find((g) => g.id === "sup")!;
    const skipEdge = layout.edges.find((e) => e.from === "a" && e.to === "d")!;
    expect(skipEdge.routeKind).toBe("elbow");
    expect(skipEdge.srcConn).toEqual([0.5, 1]);
    expect(skipEdge.dstConn).toEqual([0.5, 1]);
    // Every waypoint of the skip edge stays strictly below the supply group
    for (const [, py] of skipEdge.points) {
      expect(py).toBeGreaterThan(supGroup.y + supGroup.h);
    }
  });
});
