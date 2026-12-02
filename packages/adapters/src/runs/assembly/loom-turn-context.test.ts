import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLoomTurnContext } from "./loom-turn-context.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-turn-ctx-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("loadLoomTurnContext", () => {
  it("returns empty without creating directories when workspace does not exist", () => {
    const dataDir = makeDataDir();
    const res = loadLoomTurnContext({
      dataDir,
      spaceId: "space-a",
      botId: "bot-a",
      promptText: "你好",
      includeVisualImages: true,
    });

    expect(res).toEqual({ focusedImages: [] });
    expect(existsSync(join(dataDir, "loom-workspaces"))).toBe(false);
  });

  it("loads canvas map and focused images within the budget", () => {
    const dataDir = makeDataDir();
    const ws = join(dataDir, "loom-workspaces", "space-a", "bot-a");
    mkdirSync(join(ws, ".loom", "projects", "proj-2"), { recursive: true });
    mkdirSync(join(ws, "outputs", "images"), { recursive: true });
    writeFileSync(join(ws, "outputs", "images", "hero.png"), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(ws, "outputs", "images", "alt.webp"), Buffer.from([5, 6, 7, 8]));
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({
        activeProjectId: "proj-2",
        projects: [{ id: "proj-2", title: "活动海报" }],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "live-focus.json"),
      JSON.stringify({
        projectId: "proj-2",
        projectTitle: "活动海报",
        activeView: "canvas",
        selectedNodeIds: ["img-1", "img-2"],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "projects", "proj-2", "canvas-state.json"),
      JSON.stringify({
        revision: 2,
        state: {
          workbenchImages: [
            { id: "img-1", path: "outputs/images/hero.png", prompt: "主视觉" },
            { id: "img-2", path: "outputs/images/alt.webp", prompt: "备选" },
          ],
        },
      }),
    );

    const res = loadLoomTurnContext({
      dataDir,
      spaceId: "space-a",
      botId: "bot-a",
      promptText: "[当前聚焦项目：活动海报 (project_id: proj-2)]\n参考选中这张图",
      includeVisualImages: true,
      maxVisualImages: 1,
    });

    expect(res.canvasMap).toContain('<loom-canvas-map project="活动海报" projectId="proj-2"');
    expect(res.focusedImages).toHaveLength(1);
    expect(res.focusedImages[0]).toMatchObject({
      name: "hero.png",
      mimeType: "image/png",
    });
    expect(Array.from(res.focusedImages[0]!.data)).toEqual([1, 2, 3, 4]);
  });

  it("skips oversized images and honors includeVisualImages: false", () => {
    const dataDir = makeDataDir();
    const ws = join(dataDir, "loom-workspaces", "space-a", "bot-a");
    mkdirSync(join(ws, ".loom"), { recursive: true });
    mkdirSync(join(ws, "outputs", "images"), { recursive: true });
    writeFileSync(join(ws, "outputs", "images", "huge.png"), Buffer.alloc(6 * 1024 * 1024 + 10));
    writeFileSync(join(ws, "outputs", "images", "ok.jpg"), Buffer.from([9, 8, 7]));
    writeFileSync(
      join(ws, ".loom", "projects.json"),
      JSON.stringify({ activeProjectId: "default", projects: [{ id: "default", title: "默认" }] }),
    );
    writeFileSync(
      join(ws, ".loom", "live-focus.json"),
      JSON.stringify({
        projectId: "default",
        activeView: "canvas",
        selectedNodeIds: ["img-huge", "img-ok"],
      }),
    );
    writeFileSync(
      join(ws, ".loom", "canvas-state.json"),
      JSON.stringify({
        revision: 1,
        state: {
          workbenchImages: [
            { id: "img-huge", path: "outputs/images/huge.png" },
            { id: "img-ok", path: "outputs/images/ok.jpg" },
          ],
        },
      }),
    );

    const noImages = loadLoomTurnContext({
      dataDir,
      spaceId: "space-a",
      botId: "bot-a",
      promptText: "看画布",
      includeVisualImages: false,
    });
    expect(noImages.canvasMap).toContain("默认");
    expect(noImages.focusedImages).toEqual([]);

    const filtered = loadLoomTurnContext({
      dataDir,
      spaceId: "space-a",
      botId: "bot-a",
      promptText: "看画布",
      includeVisualImages: true,
    });
    expect(filtered.focusedImages).toHaveLength(1);
    expect(filtered.focusedImages[0]).toMatchObject({
      name: "ok.jpg",
      mimeType: "image/jpeg",
    });
  });
});
