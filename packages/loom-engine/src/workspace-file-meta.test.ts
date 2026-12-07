import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoomCanvasStore } from "./canvas-store.js";
import { cleanDisplayFileName, extractFileTitleAndExcerpt } from "./workspace-file-meta.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "loom-file-meta-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("workspace-file-meta", () => {
  it("strips leading epoch timestamps and turns internal slugs into friendly Chinese fallbacks", () => {
    expect(cleanDisplayFileName("inputs/1796308743553-快手_AI策略方案.pdf")).toBe("快手_AI策略方案.pdf");
    expect(cleanDisplayFileName("inputs/1796308736419-leads_分析.md")).toBe("leads_分析");
    expect(cleanDisplayFileName("basic-text-mx7nuh8a-ki42.md")).toBe("未命名文档");
    expect(cleanDisplayFileName("canvas-ppt-abc123.html")).toBe("未命名演示文稿");
    expect(cleanDisplayFileName("canvas-page-xyz789.html")).toBe("未命名网页");
    expect(cleanDisplayFileName("basic-sketch-abc123.reasoning.json")).toBe("思考白板");
  });

  it("extracts real titles and excerpts from HTML, PPT, Markdown, and JSON files", () => {
    const htmlMeta = extractFileTitleAndExcerpt(
      "canvas-page-1.html",
      "<!doctype html><html><head><title>2026 产品发布会落地页</title></head><body><h1>极致丝滑创作</h1><p>全链路视觉工作台。</p></body></html>",
      "text/html",
    );
    expect(htmlMeta.title).toBe("2026 产品发布会落地页");
    expect(htmlMeta.isPresentation).toBe(false);
    expect(htmlMeta.excerpt).toContain("全链路视觉工作台");

    const pptMeta = extractFileTitleAndExcerpt(
      "outputs/deck.html",
      '<!doctype html><html><head><title>未命名演示文稿</title></head><body><section class="loom-slide" data-loom-slide="1" data-slide-title="Q4 增长复盘与规划"><h1>Q4 增长复盘与规划</h1></section></body></html>',
      "text/html",
    );
    expect(pptMeta.isPresentation).toBe(true);
    expect(pptMeta.title).toBe("Q4 增长复盘与规划");

    const mdMeta = extractFileTitleAndExcerpt(
      "basic-text-mx7nuh8a-ki42.md",
      "# 视觉设计系统规范\n\n采用浅雾灰底色与纯白玻璃卡片。\n支持 120fps 顺滑交互。",
      "text/markdown",
    );
    expect(mdMeta.title).toBe("视觉设计系统规范");
    expect(mdMeta.excerpt).toContain("采用浅雾灰底色");
    expect(mdMeta.excerpt).not.toContain("视觉设计系统规范");
  });

  it("enriches canvasStore.listFiles with canvas node titles, file headings, and caches disk thumbnails cleanly", async () => {
    const root = await makeTempDir();
    const store = new LoomCanvasStore((id) => join(root, id));
    const agentId = "agent-demo";
    const ws = store.getAgentWorkspaceRoot(agentId);
    await mkdir(join(ws, ".loom"), { recursive: true });
    await mkdir(join(ws, "inputs"), { recursive: true });

    await writeFile(
      join(ws, ".loom", "canvas-state.json"),
      JSON.stringify({
        state: {
          workbenchBasicNodes: [
            {
              id: "node-1",
              kind: "text",
              title: "核心产品定位",
              projectFilePath: "basic-text-mx7nuh8a-ki42.md",
            },
          ],
          workbenchImages: [],
        },
      }),
      "utf8",
    );
    await writeFile(
      join(ws, "basic-text-mx7nuh8a-ki42.md"),
      "这是第一段正文内容。\n第二段补充细节。",
      "utf8",
    );
    await writeFile(
      join(ws, "canvas-page-ab12.html"),
      "<html><head><title>官网改版方案</title></head><body><h1>官网改版方案</h1><p>核心卖点展示</p></body></html>",
      "utf8",
    );
    await writeFile(join(ws, "inputs", "1796308743553-快手_增长复盘.pdf"), "%PDF-1.4\n", "utf8");

    const files = await store.listFiles(agentId);
    const byPath = new Map(files.map((f) => [f.path, f]));

    expect(byPath.get("basic-text-mx7nuh8a-ki42.md")?.title).toBe("核心产品定位");
    expect(byPath.get("basic-text-mx7nuh8a-ki42.md")?.excerpt).toContain("第二段补充细节");
    expect(byPath.get("canvas-page-ab12.html")?.title).toBe("官网改版方案");
    expect(byPath.get("canvas-page-ab12.html")?.isPresentation).toBeUndefined();
    expect(byPath.get("inputs/1796308743553-快手_增长复盘.pdf")?.title).toBe("快手_增长复盘.pdf");

    // Thumbnail cache writes under .loom/thumbs and never leaks into listFiles
    const pageEntry = byPath.get("canvas-page-ab12.html")!;
    const thumbName = await store.writeThumbnail(
      agentId,
      pageEntry.path,
      pageEntry.mtimeMs,
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    const thumbSet = await store.listThumbnailFileNames(agentId);
    expect(thumbSet.has(thumbName)).toBe(true);

    const readBack = await store.readThumbnail(agentId, thumbName);
    expect(readBack?.byteLength).toBe(4);
    expect(await store.readThumbnail(agentId, "../evil.jpg")).toBeNull();

    // Ensure .loom/thumbs is invisible to listFiles
    const afterFiles = await store.listFiles(agentId);
    expect(afterFiles.some((f) => f.path.includes(".loom"))).toBe(false);

    // Writing a newer mtime prunes the older cached thumbnail for the same path
    const nextThumbName = await store.writeThumbnail(
      agentId,
      pageEntry.path,
      pageEntry.mtimeMs + 5000,
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    const nextSet = await store.listThumbnailFileNames(agentId);
    expect(nextSet.has(nextThumbName)).toBe(true);
    expect(nextSet.has(thumbName)).toBe(false);
  });

  it("computes contentHash for colliding-size/empty files and dedupKey for unmodified starter templates only", async () => {
    const root = await makeTempDir();
    const store = new LoomCanvasStore((id) => join(root, id));
    const agentId = "agent-dedup";
    const ws = store.getAgentWorkspaceRoot(agentId);
    await mkdir(join(ws, "outputs/pages"), { recursive: true });
    await mkdir(join(ws, "outputs/presentations"), { recursive: true });
    await mkdir(join(ws, "outputs/videos"), { recursive: true });
    await mkdir(join(ws, "assets"), { recursive: true });
    await mkdir(join(ws, "inputs/assets"), { recursive: true });

    const starterWebV1 =
      "<!doctype html><html><body><div>Loom Studio</div><h1>让想法从画布直接生长为真实网页</h1><p>双击任意文本可直接修改文案</p></body></html>";
    const starterWebV2 =
      "<!doctype html><html><body><div>L Loom Studio 灵感图集</div><h1>让想法从画布直接生长为真实网页</h1><p>点击任意文字可直接改字或调样式，更多细节示例内容</p></body></html>";
    const editedWeb =
      "<!doctype html><html><body><div>Loom Studio</div><h1>让想法从画布直接</h1><p>用户自己改过的标题</p></body></html>";
    const starterPpt =
      '<!doctype html><html><body><section class="loom-slide" data-loom-slide="1"><span>PRESENTATION 01 / 03</span><h1>让想法从画布生长<br/>为专业演示文稿</h1><p>点击左侧页面切换并排序</p></section></body></html>';
    const emptyTimelineA = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      title: "未命名剪辑-2",
      clips: [],
    });
    const emptyTimelineB = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      title: "未命名剪辑-3",
      clips: [],
    });
    const nonEmptyTimeline = JSON.stringify({
      kind: "loom-timeline-manifest",
      version: 1,
      title: "成片剪辑",
      clips: [{ id: "clip-1" }],
    });
    const sameBytes = Buffer.from("identical-image-payload-bytes-12345");
    const uniqueBytes = Buffer.from("unique-image-payload-that-only-exists-once-abcdef");

    await Promise.all([
      writeFile(join(ws, "outputs/pages/未命名网页-2.html"), starterWebV1, "utf8"),
      writeFile(join(ws, "outputs/pages/未命名网页-12.html"), starterWebV2, "utf8"),
      writeFile(join(ws, "outputs/pages/未命名网页-11.html"), editedWeb, "utf8"),
      writeFile(join(ws, "outputs/presentations/未命名演示-2.html"), starterPpt, "utf8"),
      writeFile(join(ws, "outputs/videos/未命名剪辑-2.timeline.json"), emptyTimelineA, "utf8"),
      writeFile(join(ws, "outputs/videos/未命名剪辑-3.timeline.json"), emptyTimelineB, "utf8"),
      writeFile(join(ws, "outputs/videos/成片.timeline.json"), nonEmptyTimeline, "utf8"),
      writeFile(join(ws, "assets/inspiration-1.png"), sameBytes),
      writeFile(join(ws, "inputs/assets/写实海报.png"), sameBytes),
      writeFile(join(ws, "inputs/assets/唯一图片.png"), uniqueBytes),
      writeFile(join(ws, "未命名文档-1.md"), "", "utf8"),
      writeFile(join(ws, "未命名文档-2.md"), "", "utf8"),
    ]);

    const files = await store.listFiles(agentId);
    const byPath = new Map(files.map((f) => [f.path, f]));

    // Starter templates get canonical semantic dedupKey even when template sizes differ
    expect(byPath.get("outputs/pages/未命名网页-2.html")?.dedupKey).toBe("starter:webpage");
    expect(byPath.get("outputs/pages/未命名网页-12.html")?.dedupKey).toBe("starter:webpage");
    expect(byPath.get("outputs/pages/未命名网页-11.html")?.dedupKey).toBeUndefined();
    expect(byPath.get("outputs/presentations/未命名演示-2.html")?.dedupKey).toBe(
      "starter:presentation",
    );
    expect(byPath.get("outputs/videos/未命名剪辑-2.timeline.json")?.dedupKey).toBe(
      "starter:timeline",
    );
    expect(byPath.get("outputs/videos/未命名剪辑-3.timeline.json")?.dedupKey).toBe(
      "starter:timeline",
    );
    expect(byPath.get("outputs/videos/成片.timeline.json")?.dedupKey).toBeUndefined();

    // Byte-identical colliding files share exact contentHash; unique-size file skips hashing
    const imgHashA = byPath.get("assets/inspiration-1.png")?.contentHash;
    const imgHashB = byPath.get("inputs/assets/写实海报.png")?.contentHash;
    expect(imgHashA).toBeTruthy();
    expect(imgHashA).toBe(imgHashB);
    expect(byPath.get("inputs/assets/唯一图片.png")?.contentHash).toBeUndefined();

    // Empty files share constant SHA-256 prefix
    expect(byPath.get("未命名文档-1.md")?.contentHash).toBeTruthy();
    expect(byPath.get("未命名文档-1.md")?.contentHash).toBe(
      byPath.get("未命名文档-2.md")?.contentHash,
    );
  });
});
