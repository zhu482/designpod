import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoomCanvasMapForPrompt,
  extractProjectIdFromPromptText,
  resolveLoomFocusedVisualImages,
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
    expect(map).toContain("loom_read_canvas");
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
