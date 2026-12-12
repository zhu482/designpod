import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localizeOfficialSkillItem } from "@designpod/studio-engine/official-skills-mirror";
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
      env: { DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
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
      env: { DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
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
      env: { DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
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
      env: { DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });

    expect(await mirror.loadMarkdown("../escape")).toBeNull();

    const online = await mirror.loadMarkdown("demo-skill");
    expect(online).toEqual({ content: mdBody, source: "cloud" });

    await new Promise((r) => setTimeout(r, 30));
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));

    const offline = await mirror.loadMarkdown("demo-skill");
    expect(offline).toEqual({ content: mdBody, source: "cache" });
  });

  it("serves local official-skills previews immediately without invoking remote fetch", async () => {
    const dataDir = await makeDataDir();
    const previewsDir = join(dataDir, "loom-engine", "official-skills", "previews");
    await mkdir(previewsDir, { recursive: true });
    const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    await writeFile(join(previewsDir, "local-only.jpg"), imgBytes);

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const mirror = createOfficialSkillsMirror({
      dataDir,
      env: { DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE: "https://mirror.example.com/official-skills" },
    });

    const loaded = await mirror.loadPreview("local-only.jpg");
    expect(loaded?.contentType).toBe("image/jpeg");
    expect(loaded?.body.equals(imgBytes)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("preserves English i18n fields during normalization and localizes items by locale", async () => {
    const dataDir = await makeDataDir();
    const skillsDir = join(dataDir, "loom-engine", "official-skills");
    await mkdir(skillsDir, { recursive: true });
    const manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-06T08:21:23.700Z",
      totalCount: 2,
      items: [
        {
          id: "taxue-creative-style",
          slug: "taxue-creative-style",
          title: "踏雪影像风格引擎",
          titleEn: "Taxue Visual Style Engine",
          description: "全风格生图引擎",
          descriptionEn: "All-style image generation engine",
          category: "image",
          categoryLabel: "图像生成",
          categoryLabelEn: "Image Generation",
          spec: "全风格",
          compatLabel: "适配 Brand · Launch",
          compatLabelEn: "Fits Brand · Launch",
          keywords: ["生图", "水墨"],
          keywordsEn: ["image gen", "ink wash"],
          samplePrompts: [
            {
              label: "治愈插画",
              labelEn: "Cozy Illustration",
              prompt: "用踏雪治愈插画风格画一只熊猫",
              promptEn: "Draw a panda in Taxue cozy illustration style",
            },
          ],
          verified: true,
          public: true,
          content: "# taxue",
        },
        {
          id: "fallback-only-skill",
          slug: "fallback-only-skill",
          title: "仅中文技能",
          description: "暂无英文翻译",
          category: "web",
          categoryLabel: "网页与原型",
          spec: "原型",
          compatLabel: "适配 Builder",
          keywords: ["原型"],
          samplePrompts: [
            {
              label: "默认示例",
              prompt: "中文提示词",
            },
          ],
          verified: true,
          public: true,
          content: "# fallback",
        },
      ],
    };
    await writeFile(join(skillsDir, "catalog.json"), JSON.stringify(manifest), "utf8");

    const mirror = createOfficialSkillsMirror({ dataDir });
    const snapshot = await mirror.loadCatalog();
    expect(snapshot?.items).toHaveLength(2);

    const bilingual = snapshot!.items[0]!;
    expect(bilingual.titleEn).toBe("Taxue Visual Style Engine");
    expect(bilingual.descriptionEn).toBe("All-style image generation engine");
    expect(bilingual.categoryLabelEn).toBe("Image Generation");
    expect(bilingual.compatLabelEn).toBe("Fits Brand · Launch");
    expect(bilingual.keywordsEn).toEqual(["image gen", "ink wash"]);
    expect(bilingual.samplePrompts[0]).toEqual({
      label: "治愈插画",
      labelEn: "Cozy Illustration",
      prompt: "用踏雪治愈插画风格画一只熊猫",
      promptEn: "Draw a panda in Taxue cozy illustration style",
    });

    // Chinese & omitted locales return the item unchanged.
    expect(localizeOfficialSkillItem(bilingual, "zh-CN")).toBe(bilingual);
    expect(localizeOfficialSkillItem(bilingual, null)).toBe(bilingual);
    expect(localizeOfficialSkillItem(bilingual, undefined)).toBe(bilingual);

    // English locales swap user-facing and preset prompt fields.
    const localizedEn = localizeOfficialSkillItem(bilingual, "en-US");
    expect(localizedEn.title).toBe("Taxue Visual Style Engine");
    expect(localizedEn.description).toBe("All-style image generation engine");
    expect(localizedEn.categoryLabel).toBe("Image Generation");
    expect(localizedEn.compatLabel).toBe("Fits Brand · Launch");
    expect(localizedEn.keywords).toEqual(["image gen", "ink wash"]);
    expect(localizedEn.samplePrompts[0]?.label).toBe("Cozy Illustration");
    expect(localizedEn.samplePrompts[0]?.prompt).toBe(
      "Draw a panda in Taxue cozy illustration style",
    );

    // Items without *En fields fall back gracefully to originals.
    const fallbackOnly = snapshot!.items[1]!;
    const localizedFallback = localizeOfficialSkillItem(fallbackOnly, "en");
    expect(localizedFallback.title).toBe("仅中文技能");
    expect(localizedFallback.description).toBe("暂无英文翻译");
    expect(localizedFallback.categoryLabel).toBe("网页与原型");
    expect(localizedFallback.compatLabel).toBe("适配 Builder");
    expect(localizedFallback.keywords).toEqual(["原型"]);
    expect(localizedFallback.samplePrompts[0]?.label).toBe("默认示例");
    expect(localizedFallback.samplePrompts[0]?.prompt).toBe("中文提示词");
  });
});
