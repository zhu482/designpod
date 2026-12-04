import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LOOM_GALLERY_MIRROR_URL,
  resolveDesignSystemsMirrorBase,
  resolveLoomGalleryMirrorUrl,
  resolveWebInspirationMirrorBase,
} from "../cloud-mirror.js";
import { WebInspirationService } from "./web-inspiration-service.js";

describe("cloud-mirror resolution", () => {
  it("defaults to Tencent Cloud mirror outside test runtime and supports overrides/disabling", () => {
    expect(resolveLoomGalleryMirrorUrl({ NODE_ENV: "production" })).toBe(
      DEFAULT_LOOM_GALLERY_MIRROR_URL,
    );
    expect(resolveLoomGalleryMirrorUrl({ VITEST: "true" })).toBeNull();
    expect(
      resolveLoomGalleryMirrorUrl({
        NODE_ENV: "production",
        LOOM_GALLERY_MIRROR_URL: "https://assets.loom.design/v1/",
      }),
    ).toBe("https://assets.loom.design/v1");
    expect(
      resolveLoomGalleryMirrorUrl({
        NODE_ENV: "production",
        LOOM_GALLERY_MIRROR_URL: "off",
      }),
    ).toBeNull();
    expect(
      resolveWebInspirationMirrorBase({
        NODE_ENV: "production",
        LOOM_GALLERY_MIRROR_URL: "https://assets.loom.design",
      }),
    ).toBe("https://assets.loom.design/web-inspiration");
    expect(
      resolveDesignSystemsMirrorBase({
        NODE_ENV: "production",
        LOOM_GALLERY_MIRROR_URL: "https://assets.loom.design",
      }),
    ).toBe("https://assets.loom.design/design-systems");
  });
});

describe("WebInspirationService cloud-first + on-demand local cache", () => {
  const prevMirror = process.env.LOOM_WEB_INSPIRATION_CDN_BASE;
  const tmpDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevMirror === undefined) delete process.env.LOOM_WEB_INSPIRATION_CDN_BASE;
    else process.env.LOOM_WEB_INSPIRATION_CDN_BASE = prevMirror;
    for (const dir of tmpDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bootstraps fresh install from cloud index.json and lazily caches previewed images only", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-web-insp-test-"));
    tmpDirs.push(dir);
    process.env.LOOM_WEB_INSPIRATION_CDN_BASE = "https://cdn.example.test/web-inspiration";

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
});
