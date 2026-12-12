import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAssistantsMirrorBase } from "../cloud-mirror.js";
import { createAssistantsMirror, localizeAssistantItem } from "./assistants-mirror.js";

describe("assistants-mirror", () => {
  const tmpDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const dir of tmpDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resolves CDN base from DESIGNPOD_ASSISTANTS_CDN_BASE or DESIGNPOD_ASSETS_MIRROR_URL", () => {
    expect(
      resolveAssistantsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.bezier.top/",
      }),
    ).toBe("https://assets.bezier.top/assistants");
    expect(
      resolveAssistantsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSISTANTS_CDN_BASE: "https://custom.example.test/assistants/",
      }),
    ).toBe("https://custom.example.test/assistants");
    expect(
      resolveAssistantsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSISTANTS_CDN_BASE: "off",
      }),
    ).toBeNull();
  });

  it("loads remote catalog, revalidates via ETag 304, picks up remote updates, and falls back offline", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "loom-assistants-mirror-"));
    tmpDirs.push(dataDir);

    const v1Manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-08T04:00:00.000Z",
      items: [
        {
          id: "chief",
          handle: "@studio/chief",
          name: "主理人 · 首席策略师",
          nameEn: "Chief · Lead Strategist",
          summary: "拆解复杂设计目标",
          summaryEn: "Break down complex design goals",
          instructions: "你是主理人",
          instructionsEn: "You are Chief",
          role: "planning",
          tags: ["任务编排"],
          tagsEn: ["Task Orchestration"],
          skillsCount: 3,
          verified: true,
          public: false,
          tint: "lavender",
          iconKey: "chief",
        },
      ],
    };

    const v2Manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-08T05:00:00.000Z",
      items: [
        ...v1Manifest.items,
        {
          id: "poster-master",
          handle: "@studio/poster-master",
          name: "海报大师",
          summary: "专精电商与品牌视觉海报",
          instructions: "你是海报视觉总监",
          role: "brand",
          tags: ["品牌海报", "排版"],
          skillsCount: 5,
          verified: true,
          public: true,
          tint: "apricot",
          iconKey: "brand",
        },
      ],
    };

    let stage: "v1" | "304" | "v2" | "offline" = "v1";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (stage === "v1") {
        return new Response(JSON.stringify(v1Manifest), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"etag-v1"' },
        });
      }
      if (stage === "304") {
        expect(headers["If-None-Match"]).toBe('"etag-v1"');
        return new Response(null, { status: 304 });
      }
      if (stage === "v2") {
        return new Response(JSON.stringify(v2Manifest), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"etag-v2"' },
        });
      }
      throw new Error("network offline");
    });

    const mirror = createAssistantsMirror({
      dataDir,
      ttlMs: 0,
      env: { DESIGNPOD_ASSISTANTS_CDN_BASE: "https://assets.example.test/assistants" },
    });

    // 1. Initial load from CDN + disk write-through
    const snap1 = await mirror.loadCatalog();
    expect(snap1?.source).toBe("cloud");
    expect(snap1?.items).toHaveLength(1);
    expect(existsSync(join(dataDir, "loom-engine", "assistants-cache", "index.json"))).toBe(true);

    // 2. Conditional ETag 304 keeps snapshot fresh without re-downloading body
    stage = "304";
    const snap304 = await mirror.loadCatalog();
    expect(snap304?.items).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // 3. New assistant published to CDN appears automatically on next refresh
    stage = "v2";
    const snap2 = await mirror.loadCatalog();
    expect(snap2?.source).toBe("cloud");
    expect(snap2?.items.map((i) => i.id)).toEqual(["chief", "poster-master"]);

    // 4. Localization works for bilingual and Chinese-only newly added remote assistants
    const zhNew = localizeAssistantItem(snap2!.items[1]!, "zh-CN");
    const enNew = localizeAssistantItem(snap2!.items[1]!, "en");
    const enChief = localizeAssistantItem(snap2!.items[0]!, "en");
    expect(enChief.name).toBe("Chief · Lead Strategist");
    expect(zhNew.name).toBe("海报大师");
    expect(enNew.name).toBe("海报大师");

    // 5. Fresh mirror instance offline seamlessly serves disk-cached v2 snapshot
    stage = "offline";
    const offlineMirror = createAssistantsMirror({
      dataDir,
      ttlMs: 0,
      env: { DESIGNPOD_ASSISTANTS_CDN_BASE: "https://assets.example.test/assistants" },
    });
    const offlineSnap = await offlineMirror.loadCatalog();
    expect(offlineSnap?.source).toBe("cache");
    expect(offlineSnap?.items.map((i) => i.id)).toEqual(["chief", "poster-master"]);
  });
});
