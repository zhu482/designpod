import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOfficialSkillsMirror } from "./loom-official-skills-mirror.js";

describe("createOfficialSkillsMirror", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function makeDataDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "loom-official-skills-test-"));
    tempDirs.push(dir);
    return dir;
  }

  it("loads catalog from cloud mirror, rewrites URLs, and caches to disk for offline fallback", async () => {
    const dataDir = await makeDataDir();
    const manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-04T10:00:00.000Z",
      totalCount: 1,
      items: [
        {
          id: "taxue-creative-style",
          slug: "taxue-creative-style",
          title: "踏雪影像风格引擎",
          description: "全风格生图引擎",
          category: "image",
          categoryLabel: "图像生成",
          spec: "全风格",
          compatLabel: "适配 Brand",
          previewImage: "previews/taxue-creative-style.jpg",
          previewGallery: [
            "previews/taxue-creative-style.jpg",
            "previews/taxue-creative-style-2.jpg",
          ],
          previewKind: "image",
          contentPath: "md/taxue-creative-style.md",
          keywords: ["生图"],
          samplePrompts: [],
          verified: true,
          public: true,
          content: "# fallback",
        },
      ],
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const mirror = createOfficialSkillsMirror({
      dataDir,
      env: { LOOM_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });

    const snapshot = await mirror.loadCatalog();
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://mirror.example.com/official-skills/index.json",
      expect.any(Object),
    );
    expect(snapshot?.source).toBe("cloud");
    expect(snapshot?.items).toHaveLength(1);
    expect(snapshot?.items[0]?.previewImage).toBe(
      "/api/loom/official-skills/preview/taxue-creative-style.jpg",
    );
    expect(snapshot?.items[0]?.previewGallery).toEqual([
      "/api/loom/official-skills/preview/taxue-creative-style.jpg",
      "/api/loom/official-skills/preview/taxue-creative-style-2.jpg",
    ]);
    expect(snapshot?.items[0]?.contentUrl).toBe(
      "/api/loom/official-skills/md/taxue-creative-style",
    );

    // Wait briefly for async disk write, then verify offline cold boot reads cache.
    await new Promise((r) => setTimeout(r, 30));
    expect(existsSync(join(dataDir, "loom-engine", "official-skills-cache", "index.json"))).toBe(
      true,
    );

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const offlineMirror = createOfficialSkillsMirror({
      dataDir,
      env: { LOOM_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });
    const offlineSnapshot = await offlineMirror.loadCatalog();
    expect(offlineSnapshot?.source).toBe("cache");
    expect(offlineSnapshot?.items[0]?.slug).toBe("taxue-creative-style");
  });

  it("caches preview images on read-through and rejects invalid filenames", async () => {
    const dataDir = await makeDataDir();
    const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(imgBytes, { status: 200 }));

    const mirror = createOfficialSkillsMirror({
      dataDir,
      env: { LOOM_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });

    expect(await mirror.loadPreview("../etc/passwd.jpg")).toBeNull();
    expect(await mirror.loadPreview("evil.js")).toBeNull();

    const first = await mirror.loadPreview("demo-cover.jpg");
    expect(first?.contentType).toBe("image/jpeg");
    expect(first?.body.equals(imgBytes)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await new Promise((r) => setTimeout(r, 30));
    const second = await mirror.loadPreview("demo-cover.jpg");
    expect(second?.body.equals(imgBytes)).toBe(true);
    // Served from disk cache without hitting network a second time.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("fetches SKILL.md on demand cloud-first and falls back to disk cache when offline", async () => {
    const dataDir = await makeDataDir();
    const mdBody = "---\nname: demo-skill\n---\n\n# Full Skill Instructions\n";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(mdBody, { status: 200 }));

    const mirror = createOfficialSkillsMirror({
      dataDir,
      env: { LOOM_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });

    expect(await mirror.loadMarkdown("../escape")).toBeNull();

    const online = await mirror.loadMarkdown("demo-skill");
    expect(online).toEqual({ content: mdBody, source: "cloud" });

    await new Promise((r) => setTimeout(r, 30));
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));

    const offline = await mirror.loadMarkdown("demo-skill");
    expect(offline).toEqual({ content: mdBody, source: "cache" });
  });
});
