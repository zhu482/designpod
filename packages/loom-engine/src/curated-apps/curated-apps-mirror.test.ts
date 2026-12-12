import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCuratedAppsMirrorBase } from "../cloud-mirror.js";
import { createCuratedAppsMirror, localizeCuratedAppItem } from "./curated-apps-mirror.js";

describe("curated-apps-mirror", () => {
  const tmpDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const dir of tmpDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resolves CDN base from DESIGNPOD_CURATED_APPS_CDN_BASE or DESIGNPOD_ASSETS_MIRROR_URL", () => {
    expect(
      resolveCuratedAppsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_ASSETS_MIRROR_URL: "https://assets.bezier.top/",
      }),
    ).toBe("https://assets.bezier.top/curated-apps");
    expect(
      resolveCuratedAppsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_CURATED_APPS_CDN_BASE: "https://custom.example.test/curated-apps/",
      }),
    ).toBe("https://custom.example.test/curated-apps");
    expect(
      resolveCuratedAppsMirrorBase({
        NODE_ENV: "production",
        DESIGNPOD_CURATED_APPS_CDN_BASE: "off",
      }),
    ).toBeNull();
  });

  it("loads remote curated apps, revalidates via ETag 304, picks up updates, and falls back offline", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "loom-curated-apps-mirror-"));
    tmpDirs.push(dataDir);

    const v1Manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-11T07:00:00.000Z",
      items: [
        {
          id: "google-stitch",
          name: "Google Stitch",
          nameZh: "Google Stitch",
          aliases: ["stitch", "google stitch"],
          domains: ["stitch.withgoogle.com"],
          category: "design",
          connectMode: "remote_mcp_token",
          endpoint: "https://stitch.googleapis.com/mcp",
          tokenHeaderName: "X-Goog-Api-Key",
          tokenPrefix: "",
          homepage: "https://stitch.withgoogle.com",
          logo: null,
          description: "Connect Google Stitch via API key",
          descriptionZh: "通过 API Key 连接 Google Stitch",
        },
      ],
    };

    const v2Manifest = {
      schemaVersion: 1,
      updatedAt: "2026-12-11T08:00:00.000Z",
      items: [
        ...v1Manifest.items,
        {
          id: "google-drive",
          name: "Google Drive",
          nameZh: "Google 云端硬盘",
          aliases: ["google drive", "gdrive"],
          domains: ["drive.google.com"],
          category: "docs",
          connectMode: "local_cli",
          cliAppId: "google-workspace",
          homepage: "https://drive.google.com",
          logo: null,
          description: "Search Drive folders",
          descriptionZh: "检索 Google 云端硬盘目录",
        },
      ],
    };

    let stage: "v1" | "304" | "v2" | "offline" = "v1";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (stage === "v1") {
        return new Response(JSON.stringify(v1Manifest), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"apps-v1"' },
        });
      }
      if (stage === "304") {
        expect(headers["If-None-Match"]).toBe('"apps-v1"');
        return new Response(null, { status: 304 });
      }
      if (stage === "v2") {
        return new Response(JSON.stringify(v2Manifest), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"apps-v2"' },
        });
      }
      throw new Error("network offline");
    });

    const mirror = createCuratedAppsMirror({
      dataDir,
      ttlMs: 0,
      env: { DESIGNPOD_CURATED_APPS_CDN_BASE: "https://assets.example.test/curated-apps" },
    });

    const snap1 = await mirror.loadCatalog();
    expect(snap1?.source).toBe("cloud");
    expect(snap1?.items).toHaveLength(1);
    expect(existsSync(join(dataDir, "loom-engine", "curated-apps-cache", "index.json"))).toBe(true);

    stage = "304";
    const snap304 = await mirror.loadCatalog();
    expect(snap304?.items).toHaveLength(1);

    stage = "v2";
    const snap2 = await mirror.loadCatalog({ forceRefresh: true });
    expect(snap2?.source).toBe("cloud");
    expect(snap2?.items).toHaveLength(2);
    expect(localizeCuratedAppItem(snap2!.items[1]!, "zh-CN").name).toBe("Google 云端硬盘");
    expect(localizeCuratedAppItem(snap2!.items[1]!, "en").name).toBe("Google Drive");

    stage = "offline";
    const mirrorOffline = createCuratedAppsMirror({
      dataDir,
      ttlMs: 0,
      env: { DESIGNPOD_CURATED_APPS_CDN_BASE: "https://assets.example.test/curated-apps" },
    });
    const snapOffline = await mirrorOffline.loadCatalog();
    expect(snapOffline?.source).toBe("cache");
    expect(snapOffline?.items).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalled();
  });
});
