import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualAtlasIndexMirror } from "./visual-atlas-mirror.js";

const SAMPLE_INDEX = JSON.stringify({
  v: 2,
  cellW: 128,
  cellH: 160,
  cols: 16,
  rows: 16,
  sheetBaseUrl: "https://assets.example.com/visual-gallery/atlas/v2/",
  thumbBaseUrl: "https://assets.example.com/visual-gallery/images/",
  purposes: ["商业海报"],
  styles: ["摄影"],
  tones: ["dark"],
  hues: ["blue"],
  aspects: ["portrait"],
  items: [["demo_1", 0, 0, 0, 0, 0, 0, 0, 75, "1F4FD6", "Demo", 0, 0, 128, 160, "1F4FD664"]],
});

describe("VisualAtlasIndexMirror", () => {
  const dirs: string[] = [];
  const origEnv = { ...process.env };

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...origEnv };
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("caches upstream atlas index on disk and falls back to disk when offline", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mirror-"));
    dirs.push(dir);
    process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = "1";
    process.env.DESIGNPOD_PRIVATE_GALLERY_URL = "https://cdn.example.com";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(SAMPLE_INDEX, {
        status: 200,
        headers: { ETag: '"etag-v1"' },
      }),
    );

    const mirror1 = new VisualAtlasIndexMirror(dir);
    const first = await mirror1.getIndex();
    expect(first?.etag).toBe('"etag-v1"');
    expect(first?.bytes.toString("utf8")).toBe(SAMPLE_INDEX);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cold restart while offline must serve the atomic disk cache without failing.
    fetchMock.mockRejectedValueOnce(new Error("network_down"));
    const mirror2 = new VisualAtlasIndexMirror(dir);
    const second = await mirror2.getIndex();
    expect(second?.etag).toBe('"etag-v1"');
    expect(second?.bytes.toString("utf8")).toBe(SAMPLE_INDEX);
  });

  it("resolves atlas index under assets root even when DESIGNPOD_PRIVATE_GALLERY_URL has a /gallery subpath", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mirror-subpath-"));
    dirs.push(dir);
    process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = "1";
    process.env.DESIGNPOD_ASSETS_MIRROR_URL = "https://assets.example.test";
    process.env.DESIGNPOD_PRIVATE_GALLERY_URL = "https://assets.example.test/gallery";

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://assets.example.test/visual-gallery/atlas/v2/index.json") {
        return new Response(SAMPLE_INDEX, {
          status: 200,
          headers: { ETag: '"etag-root"' },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const mirror = new VisualAtlasIndexMirror(dir);
    const payload = await mirror.getIndex();
    expect(payload?.etag).toBe('"etag-root"');
    expect(payload?.bytes.toString("utf8")).toBe(SAMPLE_INDEX);
    expect(requestedUrls).toEqual([
      "https://assets.example.test/visual-gallery/atlas/v2/index.json",
    ]);
  });
});
