import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LOOM_GALLERY_MIRROR_URL,
  isLoomVisualGalleryEnabled,
  resolveDesignSystemsMirrorBase,
  resolveLoomAssetsMirrorUrl,
  resolveLoomGalleryMirrorUrl,
  resolvePrivateVisualGalleryMirror,
  resolveWebInspirationMirrorBase,
} from "../cloud-mirror.js";
import { WebInspirationService } from "./web-inspiration-service.js";

describe("cloud-mirror resolution", () => {
  it("uses the formal HTTPS CDN default with zero raw IPs, resolves env overrides cleanly, and gates private visual gallery by default", () => {
    expect(DEFAULT_LOOM_GALLERY_MIRROR_URL).toBe("https://assets.bezier.top");
    expect(DEFAULT_LOOM_GALLERY_MIRROR_URL).toMatch(/^https:\/\//);
    expect(DEFAULT_LOOM_GALLERY_MIRROR_URL).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
    expect(resolveLoomAssetsMirrorUrl({ NODE_ENV: "production" })).toBe(
      "https://assets.bezier.top",
    );
    expect(resolveLoomGalleryMirrorUrl({ VITEST: "true" })).toBeNull();
    expect(
      resolveLoomAssetsMirrorUrl({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "off",
      }),
    ).toBeNull();
    expect(
      resolveLoomAssetsMirrorUrl({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.loom.design/v2/",
      }),
    ).toBe("https://assets.loom.design/v2");
    expect(
      resolveLoomGalleryMirrorUrl({
        NODE_ENV: "production",
        DESIGNPOD_GALLERY_MIRROR_URL: "https://assets.loom.design/v1/",
      }),
    ).toBe("https://assets.loom.design/v1");
    expect(
      resolveLoomGalleryMirrorUrl({
        NODE_ENV: "production",
        DESIGNPOD_GALLERY_MIRROR_URL: "off",
      }),
    ).toBeNull();
    expect(
      resolveWebInspirationMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.loom.design",
      }),
    ).toBe("https://assets.loom.design/web-inspiration");
    expect(
      resolveDesignSystemsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.loom.design",
      }),
    ).toBe("https://assets.loom.design/design-systems");

    // Private visual gallery is strictly opt-in and supports token header
    expect(isLoomVisualGalleryEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(
      resolvePrivateVisualGalleryMirror({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.loom.design",
      }),
    ).toBeNull();
    expect(
      resolvePrivateVisualGalleryMirror({
        NODE_ENV: "production",
        DESIGNPOD_VISUAL_GALLERY_ENABLED: "1",
        DESIGNPOD_PRIVATE_GALLERY_URL: "https://private.example.test/gallery/",
        DESIGNPOD_PRIVATE_GALLERY_TOKEN: "secret-token-123",
      }),
    ).toEqual({
      baseUrl: "https://private.example.test/gallery",
      headers: { "X-Loom-Mirror-Token": "secret-token-123" },
    });
  });
});

describe("WebInspirationService cloud-first + on-demand local cache", () => {
  const prevMirror = process.env.DESIGNPOD_WEB_INSPIRATION_CDN_BASE;
  const tmpDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevMirror === undefined) delete process.env.DESIGNPOD_WEB_INSPIRATION_CDN_BASE;
    else process.env.DESIGNPOD_WEB_INSPIRATION_CDN_BASE = prevMirror;
    for (const dir of tmpDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bootstraps fresh install from cloud index.json and lazily caches previewed images only", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-web-insp-test-"));
    tmpDirs.push(dir);
    process.env.DESIGNPOD_WEB_INSPIRATION_CDN_BASE = "https://cdn.example.test/web-inspiration";

    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://cdn.example.test/web-inspiration/index.json") {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: "2026-12-04T04:00:00.000Z",
            items: [
              {
                id: "web:404:abc123",
                title: "Linear · 404",
                thumbnailUrl: "https://origin.example/linear.webp",
                imagePath: "images/abcdef0123456789abcd.png",
                imageWidth: 1200,
                imageHeight: 750,
                scope: "module",
                carrier: "live-page",
                liveUrl: "https://linear.app/404",
                category: "404 / 空状态",
                styles: ["极简留白"],
                tags: ["minimal"],
                sourceId: "404s-design",
                sourceName: "404s.design",
                fetchedAt: 1764820800000,
              },
            ],
            sourceStatus: { "404s-design": { ok: true } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://cdn.example.test/web-inspiration/images/abcdef0123456789abcd.png") {
        return new Response(fakePng, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const service = new WebInspirationService(dir);
    const res = await service.refresh();

    // Fresh install loads catalog from cloud and maps thumbnailUrl to local read-through route
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.thumbnailUrl).toBe(
      "/api/loom/inspiration/web/image/abcdef0123456789abcd.png",
    );
    expect(res.items[0]?.imagePath).toBe("images/abcdef0123456789abcd.png");
    expect(res.items[0]?.imageWidth).toBe(1200);
    // No thumbnail pre-downloaded on disk until user previews it
    const thumbsDir = path.join(dir, "thumbs");
    expect(fs.existsSync(thumbsDir)).toBe(false);

    // Reject path traversal
    expect(await service.getImage("../secret.png")).toBeNull();

    // First preview fetches from cloud and persists to disk
    const img1 = await service.getImage("abcdef0123456789abcd.png");
    expect(img1?.contentType).toBe("image/png");
    expect(img1?.body.equals(fakePng)).toBe(true);
    expect(fs.existsSync(path.join(thumbsDir, "abcdef0123456789abcd.png"))).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Fresh service instance hits local disk cache without re-fetching from cloud
    const service2 = new WebInspirationService(dir);
    const img2 = await service2.getImage("abcdef0123456789abcd.png");
    expect(img2?.body.equals(fakePng)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("filters by platform, webScope, tone, and industry while linking categories", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-web-insp-tax-"));
    tmpDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, "web-inspiration.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-06T00:00:00.000Z",
        sourceStatus: {},
        items: [
          {
            id: "web:siteinspire:1",
            title: "Alpha Studio",
            thumbnailUrl: "https://example.com/1.jpg",
            scope: "full-site",
            platform: "web",
            webScope: "full-site",
            tone: "light",
            industry: "创意设计",
            carrier: "live-page",
            category: "创意机构",
            styles: ["编辑杂志"],
            tags: ["Studio"],
            sourceId: "siteinspire",
            sourceName: "Siteinspire",
            fetchedAt: 1,
          },
          {
            id: "web:saasui:2",
            title: "Beta Table",
            thumbnailUrl: "https://example.com/2.webp",
            scope: "module",
            platform: "web",
            webScope: "b-end",
            tone: "dark",
            industry: "SaaS",
            carrier: "screenshot",
            category: "数据表格",
            styles: ["科技未来"],
            tags: ["Table"],
            sourceId: "saasui",
            sourceName: "SaaSUI",
            fetchedAt: 2,
          },
          {
            id: "web:60fps:3",
            title: "Gamma Motion",
            thumbnailUrl: "https://example.com/3.webp",
            scope: "module",
            platform: "mobile",
            tone: "dark",
            industry: "金融",
            carrier: "screenshot",
            category: "交互微动效",
            styles: ["3D 立体"],
            tags: ["Onboarding"],
            sourceId: "60fps",
            sourceName: "60fps",
            fetchedAt: 3,
          },
        ],
      }),
    );

    const svc = new WebInspirationService(dir);
    const webRes = svc.search({ platform: "web" });
    expect(webRes.total).toBe(2);
    expect(webRes.platformCounts).toEqual({ web: 2, mobile: 1 });
    expect(webRes.webScopeCounts).toEqual({ all: 2, fullSite: 1, section: 0, bEnd: 1 });

    const bendRes = svc.search({ platform: "web", webScope: "b-end" });
    expect(bendRes.total).toBe(1);
    expect(bendRes.categories).toEqual([{ value: "商业数据", count: 1 }]);
    expect(bendRes.items[0]?.tags).toContain("数据表格");
    expect(bendRes.toneCounts).toEqual({ all: 1, light: 0, dark: 1 });

    const mobRes = svc.search({ platform: "mobile", tone: "dark", industry: "金融" });
    expect(mobRes.total).toBe(1);
    expect(mobRes.items[0]?.id).toBe("web:60fps:3");
    expect(mobRes.items[0]?.tags).toContain("交互微动效");
    expect(mobRes.categories).toEqual([{ value: "金融理财", count: 1 }]);
  });

  it("treats freshly synced cloud manifests with older upstream updatedAt as fresh via syncedAt", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-brand-synced-at-"));
    tmpDirs.push(dir);
    process.env.DESIGNPOD_BRAND_INSPIRATION_CDN_BASE = "https://cdn.example.test/brand-inspiration";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          schemaVersion: 1,
          updatedAt: "2026-12-01T00:00:00.000Z",
          sourceStatus: { "posts-design": { ok: true } },
          items: [
            {
              id: "brand:posts:1",
              title: "Launch Card",
              thumbnailUrl: "https://example.com/launch.webp",
              imagePath: "images/0123456789abcdef0123.webp",
              scope: "module",
              carrier: "screenshot",
              liveUrl: "https://example.com",
              category: "新品与功能发布",
              styles: ["创意动效"],
              tags: ["launch"],
              sourceId: "posts-design",
              sourceName: "Posts.design",
              fetchedAt: 1,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const { resolveBrandInspirationMirrorBase } = await import("../cloud-mirror.js");
    const svc = new WebInspirationService(dir, {
      fileName: "brand-inspiration.json",
      mirrorBaseResolver: resolveBrandInspirationMirrorBase,
      disableInlineFallback: true,
    });
    await svc.refresh();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const after = svc.search();
    expect(after.total).toBe(1);
    expect(after.refreshing).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    delete process.env.DESIGNPOD_BRAND_INSPIRATION_CDN_BASE;
  });
});
