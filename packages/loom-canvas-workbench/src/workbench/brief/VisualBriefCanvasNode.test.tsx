import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { resolveBriefPrimaryPrompt, VisualBriefCanvasNode } from "./VisualBriefCanvasNode";
import { VisualBriefDiagram } from "./VisualBriefDiagrams";

vi.mock("@xyflow/react", () => ({
  Handle: () => null,
  NodeResizer: () => null,
  Position: { Left: "left", Right: "right" },
}));
vi.mock("../../platform/agent-bridge", () => ({ submitAgentTask: vi.fn() }));
vi.mock("../../platform/api-base", () => ({ projectFileUrl: (p: string) => `/files/${p}` }));
vi.mock("../../platform/canvas-locale", () => ({ useCanvasLocale: () => "zh-CN" }));
vi.mock("../BasicCanvasNode", () => ({ CanvasSendToChatButton: () => null }));
vi.mock("../CanvasCardMoreMenu", () => ({ CanvasCardMoreMenu: () => null }));
vi.mock("../CanvasCardPrimitives", () => ({
  CanvasEditableTitle: ({ title }: { title: string }) => React.createElement("span", null, title),
  handleCanvasCardKeyDown: () => undefined,
}));
vi.mock("../CanvasFailedState", () => ({ CanvasFailedState: () => null }));
vi.mock("../CanvasGeneratingWave", () => ({ CanvasGeneratingWave: () => null }));
vi.mock("../CanvasNodeSourceHandle", () => ({ CanvasNodeSourceHandle: () => null }));
vi.mock("../CanvasSaveAssetButton", () => ({ CanvasSaveAssetButton: () => null }));

describe("VisualBriefDiagram", () => {
  it("renders all 5 preset diagrams cleanly and sanitizes custom SVG", () => {
    const curveHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "curve",
          points: [
            { label: "钩子", time: "0-3s", level: 0.78, note: "反差抓人" },
            { label: "高潮", time: "14s", level: 0.95, note: "三维叠层" },
          ],
        },
      }),
    );
    expect(curveHtml).toContain("情绪与节奏起伏曲线");
    expect(curveHtml).toContain("钩子");

    const flowHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "flow",
          steps: [
            { title: "定调", sub: "钩子与曲线" },
            { title: "分镜", sub: "生图与代码", highlight: true },
          ],
        },
      }),
    );
    expect(flowHtml).toContain("定调");
    expect(flowHtml).toContain("分镜");

    const layersHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "layers",
          layers: [{ label: "前端", items: ["画布卡片"] }],
        },
      }),
    );
    expect(layersHtml).toContain("画布卡片");

    const timelineHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "timeline",
          milestones: [{ tag: "M1", title: "定调", detail: "先定钩子" }],
        },
      }),
    );
    expect(timelineHtml).toContain("先定钩子");

    const matrixHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "matrix",
          quadrants: [{ title: "高价值", items: ["视觉简报卡"] }],
        },
      }),
    );
    expect(matrixHtml).toContain("视觉简报卡");

    const svgHtml = renderToStaticMarkup(
      React.createElement(VisualBriefDiagram, {
        isZh: true,
        block: {
          type: "diagram",
          preset: "svg",
          svgMarkup:
            '<svg viewBox="0 0 100 100"><script>alert(1)</script><rect onload="x()" width="100" height="100"/></svg>',
        },
      }),
    );
    const decoded = decodeURIComponent(svgHtml);
    expect(decoded).not.toContain("<script");
    expect(decoded).not.toContain("onload=");
    expect(decoded).toContain("<rect");
  });

  it("keeps CanvasBasicNode brief typing valid", () => {
    const sample: Partial<CanvasBasicNode> = {
      kind: "brief",
      briefData: {
        version: 1,
        template: "video-direction",
        blocks: [{ type: "header", headline: "测试标题" }],
      },
    };
    expect(sample.kind).toBe("brief");
  });

  it("appends selected option label to custom primary prompt when not already present", () => {
    expect(
      resolveBriefPrimaryPrompt({
        customPrompt: "确认后直接生成分镜墙。",
        picked: "方案 B · 晨光清透",
        isZh: true,
      }),
    ).toBe("确认后直接生成分镜墙。（已选定：方案 B · 晨光清透）");

    expect(
      resolveBriefPrimaryPrompt({
        customPrompt: "Proceed with 方案 A · 暗调科技.",
        picked: "方案 A · 暗调科技",
        isZh: false,
      }),
    ).toBe("Proceed with 方案 A · 暗调科技.");
  });

  it("pins actions footer outside scroll body, uses primary CTA variant, and skips fake wireframe tone previews", () => {
    const html = renderToStaticMarkup(
      React.createElement(VisualBriefCanvasNode, {
        selected: false,
        onPatch: () => undefined,
        onDuplicate: () => undefined,
        onRemove: () => undefined,
        node: {
          id: "brief-1",
          kind: "brief",
          title: "30s 竖屏宣传片 · 视觉定调卡",
          x: 0,
          y: 0,
          width: 560,
          height: 500,
          briefData: {
            version: 1,
            template: "video-direction",
            blocks: [
              { type: "header", headline: "2 秒抓停" },
              {
                type: "moodboard",
                references: [
                  { title: "路线 A", tone: "dark" },
                  { title: "路线 B", tone: "daylight" },
                ],
              },
              {
                type: "actions",
                options: [
                  { id: "A", label: "晨光清透" },
                  { id: "B", label: "暗调科技（推荐）" },
                ],
                secondary: { label: "换一版风格" },
                primary: { label: "确认方向，生成分镜" },
              },
            ],
          },
        } as CanvasBasicNode,
      }),
    );

    const scrollIdx = html.indexOf("vb-scroll");
    const footerIdx = html.indexOf("vb-footer");
    expect(scrollIdx).toBeGreaterThan(-1);
    expect(footerIdx).toBeGreaterThan(scrollIdx);
    // Ensure .vb-scroll closes before .vb-footer starts
    const scrollCloseIdx = html.indexOf('</div><div class="vb-footer');
    expect(scrollCloseIdx).toBeGreaterThan(-1);
    // Single-row footer: no stacked options/actions sub-rows, no secondary button when options exist
    expect(html).not.toContain("vb-footer-options");
    expect(html).not.toContain("vb-footer-actions");
    expect(html).not.toContain("换一版风格");
    // Recommended option is selected by default
    expect(html).toMatch(
      /aria-pressed="true"[^>]*class="vb-option-pill is-active"[^>]*>.*暗调科技（推荐）/,
    );
    // Primary button uses solid obsidian primary variant
    expect(html).toContain("vb-primary-cta");
    expect(html).toMatch(/primary[^>]*vb-primary-cta|vb-primary-cta[^>]*primary/);
    // No fake wireframe tone cards rendered when imagePath is absent
    expect(html).not.toContain("路线 A");
    expect(html).not.toContain("路线 B");
    expect(html).not.toContain("vb-ref-card");
  });

  it("renders interactive fields block with choice pills and editable text inputs for video-plan", () => {
    const html = renderToStaticMarkup(
      React.createElement(VisualBriefCanvasNode, {
        selected: false,
        onPatch: () => undefined,
        onDuplicate: () => undefined,
        onRemove: () => undefined,
        node: {
          id: "brief-plan-1",
          kind: "brief",
          title: "视频策划确认",
          x: 0,
          y: 0,
          width: 620,
          height: 620,
          briefData: {
            version: 1,
            template: "video-plan",
            blocks: [
              { type: "header", headline: "30 秒现萃一杯", subtitle: "通勤路上一键现萃。" },
              {
                type: "fields",
                items: [
                  {
                    id: "ratio",
                    label: "尺寸比例",
                    value: "9:16 竖屏",
                    choices: ["9:16 竖屏", "16:9 横屏", "1:1 方形"],
                  },
                  {
                    id: "music",
                    label: "音乐风格",
                    value: "轻快电子 Lo-Fi，保留按键与出水声",
                    editable: true,
                  },
                ],
              },
              {
                type: "beats",
                items: [
                  {
                    id: "b1",
                    code: "01",
                    time: "0:00–0:03",
                    duration: "3s",
                    camera: "微距推镜",
                    tag: "实景",
                    line: "拇指干脆按下顶盖按键，边缘闪过一道冷光",
                    visual: "拇指干脆按下顶盖按键，边缘闪过一道冷光",
                    caption: "按一下就行",
                    audio: "清脆咔哒声，鼓点起拍",
                    transition: "硬切",
                  },
                ],
              },
              {
                type: "actions",
                primary: { label: "确认方案，生成分镜" },
              },
            ],
          },
        } as CanvasBasicNode,
      }),
    );

    expect(html).toContain("vb-fields");
    expect(html).toContain("尺寸比例");
    expect(html).toMatch(/aria-pressed="true"[^>]*class="vb-choice-pill is-active"[^>]*>9:16 竖屏/);
    expect(html).toContain("音乐风格");
    expect(html).toContain("轻快电子 Lo-Fi，保留按键与出水声");
    expect(html).toContain("分镜大纲（1 镜）");
    expect(html).toContain("微距推镜");
    expect(html).toContain("→ 硬切");
    expect(html).toContain("拇指干脆按下顶盖按键，边缘闪过一道冷光");
    expect(html).toContain("按一下就行");
    expect(html).toContain("清脆咔哒声，鼓点起拍");
    expect(html).toContain('vb-beat-av-badge">字<');
    expect(html).toContain('vb-beat-av-badge">声<');
  });
});
