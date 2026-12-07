import { describe, expect, it } from "vitest";
import { dedupeProjectFiles, expandDedupedDeletePaths } from "./project-file-dedup";
import type { LoomCanvasFileInfo } from "./types";

function makeFile(overrides: Partial<LoomCanvasFileInfo> & { path: string }): LoomCanvasFileInfo {
  return {
    size: 1024,
    mtimeMs: 1700000000000,
    mimeType: "application/octet-stream",
    ...overrides,
  };
}

describe("project-file-dedup", () => {
  it("collapses byte-identical files and prefers canvas-referenced or human-named canonical paths", () => {
    const files: LoomCanvasFileInfo[] = [
      makeFile({
        path: "assets/inspiration-1796190576344-bvs9.webp",
        title: "inspiration-1796190576344-bvs9.webp",
        mimeType: "image/webp",
        size: 23008,
        contentHash: "9c5b3882f0c920a0",
      }),
      makeFile({
        path: "chat-sync/moodboard/cmx5pk0oh0000bt9tv8qfq1jl.webp",
        title: "inspiration-ref-1796190682065.webp",
        mimeType: "image/webp",
        size: 23008,
        contentHash: "9c5b3882f0c920a0",
      }),
      makeFile({
        path: "assets/inspiration-1796189668423.png",
        title: "inspiration-1796189668423.png",
        mimeType: "image/png",
        size: 17515289,
        contentHash: "3af5e4c49bbb2668",
      }),
      makeFile({
        path: "inputs/assets/1796367055726-写实厚涂风格_伦勃朗三角光.png",
        title: "写实厚涂风格_伦勃朗三角光.png",
        mimeType: "image/png",
        size: 17515289,
        contentHash: "3af5e4c49bbb2668",
      }),
    ];

    const deduped = dedupeProjectFiles(files, {
      "chat-sync/moodboard/cmx5pk0oh0000bt9tv8qfq1jl.webp": ["node-1"],
    });

    expect(deduped).toHaveLength(2);
    // Canvas-referenced path wins even if in chat-sync/
    expect(deduped[0]!.file.path).toBe("chat-sync/moodboard/cmx5pk0oh0000bt9tv8qfq1jl.webp");
    expect(deduped[0]!.duplicateCount).toBe(2);
    expect(deduped[0]!.totalRefsCount).toBe(1);
    expect(deduped[0]!.duplicatePaths).toEqual([
      "chat-sync/moodboard/cmx5pk0oh0000bt9tv8qfq1jl.webp",
      "assets/inspiration-1796190576344-bvs9.webp",
    ]);

    // Human-readable title wins over auto-generated inspiration-* name
    expect(deduped[1]!.file.path).toBe("inputs/assets/1796367055726-写实厚涂风格_伦勃朗三角光.png");
    expect(deduped[1]!.duplicateCount).toBe(2);
  });

  it("collapses multiple built-in starter templates via dedupKey while keeping edited pages separate", () => {
    const files: LoomCanvasFileInfo[] = [
      makeFile({
        path: "outputs/pages/canvas-web-x4pn2gy-dlmx.html",
        title: "让想法从画布直接生长为真实网页",
        mimeType: "text/html",
        size: 3126,
        dedupKey: "starter:webpage",
      }),
      makeFile({
        path: "outputs/pages/未命名网页-12.html",
        title: "让想法从画布直接生长为真实网页",
        mimeType: "text/html",
        size: 14453,
        dedupKey: "starter:webpage",
      }),
      makeFile({
        path: "outputs/pages/未命名网页-11.html",
        title: "让想法从画布直接",
        mimeType: "text/html",
        size: 11170,
      }),
    ];

    const deduped = dedupeProjectFiles(files);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]!.file.path).toBe("outputs/pages/未命名网页-12.html");
    expect(deduped[0]!.duplicatePaths).toEqual([
      "outputs/pages/未命名网页-12.html",
      "outputs/pages/canvas-web-x4pn2gy-dlmx.html",
    ]);
    expect(deduped[1]!.file.path).toBe("outputs/pages/未命名网页-11.html");
  });

  it("never merges distinct files sharing the same title or 0-byte files of different kinds", () => {
    const files: LoomCanvasFileInfo[] = [
      makeFile({
        path: "outputs/images/1796193795269-金毛.png",
        title: "金毛.png",
        mimeType: "image/png",
        size: 2360255,
      }),
      makeFile({
        path: "outputs/images/1796193911061-金毛.png",
        title: "金毛.png",
        mimeType: "image/png",
        size: 2264600,
      }),
      makeFile({
        path: "未命名文档-1.md",
        title: "未命名文档-1",
        mimeType: "text/markdown",
        size: 0,
        contentHash: "e3b0c44298fc1c149afbf4c8996fb924",
      }),
      makeFile({
        path: "未命名文档-2.md",
        title: "未命名文档-2",
        mimeType: "text/markdown",
        size: 0,
        contentHash: "e3b0c44298fc1c149afbf4c8996fb924",
      }),
      makeFile({
        path: "empty.html",
        title: "empty",
        mimeType: "text/html",
        size: 0,
        contentHash: "e3b0c44298fc1c149afbf4c8996fb924",
      }),
    ];

    const deduped = dedupeProjectFiles(files);
    // 2 distinct images + 1 collapsed empty md + 1 empty html = 4
    expect(deduped).toHaveLength(4);
    expect(deduped.map((d) => d.file.path)).toContain("outputs/images/1796193795269-金毛.png");
    expect(deduped.map((d) => d.file.path)).toContain("outputs/images/1796193911061-金毛.png");
    expect(deduped.map((d) => d.file.path)).toContain("empty.html");
  });

  it("expands primary delete targets to all duplicate paths without repeating entries", () => {
    const deduped = dedupeProjectFiles([
      makeFile({
        path: "outputs/pages/未命名网页-12.html",
        mimeType: "text/html",
        size: 14453,
        dedupKey: "starter:webpage",
      }),
      makeFile({
        path: "outputs/pages/未命名网页-2.html",
        mimeType: "text/html",
        size: 3126,
        dedupKey: "starter:webpage",
      }),
      makeFile({
        path: "outputs/pages/比格犬简史.html",
        mimeType: "text/html",
        size: 19038,
      }),
    ]);

    expect(expandDedupedDeletePaths(["outputs/pages/未命名网页-12.html"], deduped)).toEqual([
      "outputs/pages/未命名网页-12.html",
      "outputs/pages/未命名网页-2.html",
    ]);
    expect(expandDedupedDeletePaths(["outputs/pages/比格犬简史.html"], deduped)).toEqual([
      "outputs/pages/比格犬简史.html",
    ]);
  });
});
