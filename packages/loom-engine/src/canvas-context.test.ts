import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoomCanvasMapForPrompt,
  extractProjectIdFromPromptText,
  resolveLoomFocusedVisualImages,
  resolveUpstreamDesignSystemFromCanvasState,
} from "./canvas-context.js";

const tempDirs: string[] = [];

function makeWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-canvas-ctx-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, ".loom", "projects", "proj-1"), { recursive: true });
  mkdirSync(join(dir, "outputs", "images"), { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("extractProjectIdFromPromptText", () => {
  it("extracts both project_id and projectId formats", () => {
    expect(
      extractProjectIdFromPromptText("[当前聚焦项目：品牌改版 (project_id: proj-1)]\n帮我改一下"),
    ).toBe("proj-1");
    expect(extractProjectIdFromPromptText("[聚焦项目：视觉稿 (projectId: proj_2)]")).toBe("proj_2");
  });

  it("returns undefined for missing or invalid project IDs", () => {
    expect(extractProjectIdFromPromptText("你好")).toBeUndefined();
    expect(extractProjectIdFromPromptText("(project_id: ../escape)")).toBeUndefined();
  });
});

describe("buildLoomCanvasMapForPrompt", () => {
  it("returns chat-only workspace mode when no project is focused or live-focus is none", () => {
    const ws = makeWorkspace();
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "default",
        projects: [{ id: "default", title: "默认画布" }],
      }),
    );
    writeFileSync(join(ws, ".loom", "live-focus.json"), JSON.stringify({ activeView: "none" }));

    const map = buildLoomCanvasMapForPrompt(ws);
    expect(map).not.toBeNull();
    expect(map).toContain('<loom-workspace-mode mode="chat-only"');
    expect(map).toContain("卡片工具");
    expect(map).toContain("[卡片标题](canvas:<projectId>/<cardId>)");
    expect(map).not.toContain("canvas-tool.mjs");
  });

  it("renders canvas map, selected focus, and native tool hints when a project is focused", () => {
    const ws = makeWorkspace();
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "proj-1",
        projects: [
          { id: "default", title: "默认项目" },
          { id: "proj-1", title: "品牌手册" },
        ],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "live-focus.json"),
      JSON.stringify({
        projectId: "proj-1",
        projectTitle: "品牌手册",
        activeView: "canvas",
        selectedNodeIds: ["card-hero"],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "projects", "proj-1", "canvas-state.json"),
      JSON.stringify({
        revision: 3,
        state: {
          workbenchBasicNodes: [
            {
              id: "card-hero",
              kind: "text",
              title: "封面文案",
              text: "极简品牌定位核心摘要",
              x: 100,
              y: 120,
            },
          ],
          workbenchImages: [],
          workbenchEdges: [],
        },
      }),
    );

    const map = buildLoomCanvasMapForPrompt(ws, "proj-1");
    expect(map).not.toBeNull();
    expect(map).toContain('<loom-canvas-map project="品牌手册" projectId="proj-1"');
    expect(map).toContain("【当前用户焦点");
    expect(map).toContain("封面文案(card-hero)");
    expect(map).toContain("★已选中");
    expect(map).toContain("loom_canvas_query");
    expect(map).toContain("[卡片标题](canvas:proj-1/<cardId>)");
    expect(map).not.toContain("canvas-tool.mjs");
  });
});

describe("resolveLoomFocusedVisualImages", () => {
  it("returns existing selected images capped at 3 and ignores unsafe paths", () => {
    const ws = makeWorkspace();
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "proj-1",
        projects: [{ id: "proj-1", title: "视觉测试" }],
      }),
    );
    const pngPaths = ["a.png", "b.png", "c.png", "d.png"].map((name) => `outputs/images/${name}`);
    for (const rel of pngPaths) {
      writeFileSync(join(ws, rel), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }
    writeFileSync(
      join(ws, ".loom", "live-focus.json"),
      JSON.stringify({
        projectId: "proj-1",
        activeView: "canvas",
        selectedNodeIds: ["img-1", "img-2", "img-3", "img-4", "img-escape"],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "projects", "proj-1", "canvas-state.json"),
      JSON.stringify({
        revision: 1,
        state: {
          workbenchImages: [
            { id: "img-1", path: pngPaths[0] },
            { id: "img-2", path: pngPaths[1] },
            { id: "img-3", path: pngPaths[2] },
            { id: "img-4", path: pngPaths[3] },
            { id: "img-escape", path: "../../secret.png" },
          ],
        },
      }),
    );

    const resolved = resolveLoomFocusedVisualImages(ws, "proj-1");
    expect(resolved).toHaveLength(3);
    expect(resolved.every((p) => p.startsWith(join(ws, "outputs", "images")))).toBe(true);
  });
});

describe("design system exposure & upstream inheritance", () => {
  it("exposes designSystemId on DS cards, per-card bindings, and summary in <loom-canvas-map>", () => {
    const ws = makeWorkspace();
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "proj-1",
        projects: [{ id: "proj-1", title: "套系官网" }],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "projects", "proj-1", "canvas-state.json"),
      JSON.stringify({
        revision: 4,
        state: {
          workbenchBasicNodes: [
            {
              id: "ds-node-1",
              kind: "design-system",
              title: "Minimalissimo",
              designSystemId: "official-minimalissimo",
            },
            {
              id: "web-home",
              kind: "page",
              artifactFormat: "webpage",
              title: "官网首页",
              projectFilePath: "outputs/pages/home.html",
            },
            {
              id: "web-other",
              kind: "page",
              artifactFormat: "webpage",
              title: "独立实验页",
              projectFilePath: "outputs/pages/lab.html",
            },
          ],
          workbenchEdges: [
            { id: "e-1", source: "ds-node-1", target: "web-home" },
            { id: "e-2", source: "ds-node-1", target: "web-other", data: { paused: true } },
          ],
        },
      }),
    );

    const map = buildLoomCanvasMapForPrompt(ws, "proj-1");
    expect(map).not.toBeNull();
    expect(map).toContain("【画布设计规范（共1套");
    expect(map).toContain("Minimalissimo(designSystemId: official-minimalissimo, 已连1张: web-home)");
    expect(map).toContain("designSystemId:official-minimalissimo");
    expect(map).toContain("官网首页 | 规范:official-minimalissimo");
    // Paused edge must NOT be reported as an active DS binding.
    expect(map).not.toContain("独立实验页 | 规范:official-minimalissimo");
  });

  it("resolves Hop-1 direct DS edges, Hop-2 transitive parent-page DS edges, ignores paused edges, and refuses conflicting parents", () => {
    const state = {
      workbenchBasicNodes: [
        { id: "ds-a", kind: "design-system", title: "Brand A", designSystemId: "sys-a" },
        { id: "ds-b", kind: "design-system", title: "Brand B", designSystemId: "sys-b" },
        { id: "page-home-a", kind: "page", title: "A 首页" },
        { id: "page-detail-a", kind: "page", title: "A 详情页" },
        { id: "page-home-b", kind: "page", title: "B 首页" },
        { id: "page-mixed", kind: "page", title: "对比页" },
        { id: "page-paused", kind: "page", title: "断开页" },
        { id: "page-solo", kind: "page", title: "独立页" },
      ],
      workbenchEdges: [
        { id: "e1", source: "ds-a", target: "page-home-a" },
        { id: "e2", source: "page-home-a", target: "page-detail-a" },
        { id: "e3", source: "ds-b", target: "page-home-b" },
        { id: "e4", source: "page-home-a", target: "page-mixed" },
        { id: "e5", source: "page-home-b", target: "page-mixed" },
        { id: "e6", source: "page-home-a", target: "page-paused", data: { paused: true } },
      ],
    };

    // Hop 1: direct DS -> Homepage
    expect(resolveUpstreamDesignSystemFromCanvasState(state, ["page-home-a"])).toEqual({
      designSystemId: "sys-a",
      designSystemNodeId: "ds-a",
      designSystemTitle: "Brand A",
      depth: 1,
    });

    // Hop 2: DS -> Homepage -> DetailPage
    expect(resolveUpstreamDesignSystemFromCanvasState(state, ["page-detail-a"])).toEqual({
      designSystemId: "sys-a",
      designSystemNodeId: "ds-a",
      designSystemTitle: "Brand A",
      depth: 2,
      viaNodeId: "page-home-a",
    });

    // Conflicting Hop-2 parents (Brand A + Brand B) must NOT guess
    expect(resolveUpstreamDesignSystemFromCanvasState(state, ["page-mixed"])).toBeNull();

    // Paused edge must NOT inherit
    expect(resolveUpstreamDesignSystemFromCanvasState(state, ["page-paused"])).toBeNull();

    // Unlinked standalone card must NOT inherit silently
    expect(resolveUpstreamDesignSystemFromCanvasState(state, ["page-solo"])).toBeNull();

    // 0ms-debounce unsaved derived card passing upstreamCardIds: inherits unambiguous parent DS
    expect(
      resolveUpstreamDesignSystemFromCanvasState(state, ["unsaved-new-card", "page-home-a"]),
    ).toEqual({
      designSystemId: "sys-a",
      designSystemNodeId: "ds-a",
      designSystemTitle: "Brand A",
      depth: 2,
      viaNodeId: "page-home-a",
    });

    // Unsaved card wired to two conflicting parents must NOT guess
    expect(
      resolveUpstreamDesignSystemFromCanvasState(state, [
        "unsaved-mixed-card",
        "page-home-a",
        "page-home-b",
      ]),
    ).toBeNull();
  });

  it("exposes active project Design Systems even in chat-only mode", () => {
    const ws = makeWorkspace();
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "proj-1",
        projects: [{ id: "proj-1", title: "套系官网" }],
      }),
    );
    writeFileSync(join(ws, ".loom", "live-focus.json"), JSON.stringify({ activeView: "none" }));
    writeFileSync(
      join(ws, ".loom", "projects", "proj-1", "canvas-state.json"),
      JSON.stringify({
        revision: 2,
        state: {
          workbenchBasicNodes: [
            {
              id: "ds-node-1",
              kind: "design-system",
              title: "Minimalissimo",
              designSystemId: "official-minimalissimo",
            },
            {
              id: "web-home",
              kind: "page",
              artifactFormat: "webpage",
              title: "官网首页",
            },
          ],
          workbenchEdges: [{ id: "e-1", source: "ds-node-1", target: "web-home" }],
        },
      }),
    );

    const map = buildLoomCanvasMapForPrompt(ws);
    expect(map).not.toBeNull();
    expect(map).toContain('<loom-workspace-mode mode="chat-only"');
    expect(map).toContain("【当前项目画布设计规范（共1套");
    expect(map).toContain("Minimalissimo(designSystemId: official-minimalissimo, 已连: 官网首页(web-home))");
  });
});
