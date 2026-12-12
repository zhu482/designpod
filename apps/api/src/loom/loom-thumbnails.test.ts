import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fakeJpeg, renderHtmlThumbnailsToBuffersMock } = vi.hoisted(() => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  return {
    fakeJpeg: jpeg,
    renderHtmlThumbnailsToBuffersMock: vi.fn(
      async (_html: string, options: { isPresentation?: boolean }) => ({
        hero: jpeg,
        canvas: options.isPresentation ? jpeg : jpeg,
      }),
    ),
  };
});

vi.mock("@designpod/studio-engine/web-design/render-html-thumbnail", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@designpod/studio-engine/web-design/render-html-thumbnail")>();
  return {
    ...actual,
    renderHtmlThumbnailsToBuffers: renderHtmlThumbnailsToBuffersMock,
  };
});

import { mountLoomRoutes } from "./loom-routes.js";

describe("Loom HTML/PPT Thumbnail Unified Cache & Non-Blocking Prewarm", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-thumbs-"));
    renderHtmlThumbnailsToBuffersMock.mockClear();
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-thumbs",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("matches prewarmed presentation & canvas-1440 thumbnails in GET /files and hero render fallback", async () => {
    const samplePngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ajWkAAAAASUVORK5CYII=";

    await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/demo-web.html",
        text: "<!DOCTYPE html><html><body><h1>Web</h1></body></html>",
      }),
    });
    await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/presentations/demo-deck.html",
        text: "<!DOCTYPE html><html><body><section class='loom-slide'>Slide 1</section></body></html>",
      }),
    });

    const statWeb = (await (
      await app.request("/api/loom/agents/bot-1/files/stat?path=outputs/pages/demo-web.html")
    ).json()) as { mtimeMs: number };
    const statPpt = (await (
      await app.request(
        "/api/loom/agents/bot-1/files/stat?path=outputs/presentations/demo-deck.html",
      )
    ).json()) as { mtimeMs: number };

    // Persist canvas-1440 for webpage and presentation for PPT (exactly what prewarm saves).
    expect(
      (
        await app.request("/api/loom/agents/bot-1/thumbnails", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            path: "outputs/pages/demo-web.html",
            mtimeMs: statWeb.mtimeMs,
            variant: "canvas-1440",
            dataUrl: `data:image/png;base64,${samplePngBase64}`,
          }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/api/loom/agents/bot-1/thumbnails", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            path: "outputs/presentations/demo-deck.html",
            mtimeMs: statPpt.mtimeMs,
            variant: "presentation",
            dataUrl: `data:image/png;base64,${samplePngBase64}`,
          }),
        })
      ).status,
    ).toBe(200);

    // GET /files must return thumbnailUrl for BOTH webpage (via canvas-1440 fallback) and PPT (via presentation).
    const filesRes = await app.request("/api/loom/agents/bot-1/files");
    expect(filesRes.status).toBe(200);
    const { files } = (await filesRes.json()) as {
      files: Array<{ path: string; thumbnailUrl?: string }>;
    };
    const webEntry = files.find((f) => f.path === "outputs/pages/demo-web.html");
    const pptEntry = files.find((f) => f.path === "outputs/presentations/demo-deck.html");
    expect(webEntry?.thumbnailUrl).toMatch(/^\/api\/loom\/agents\/bot-1\/thumbnails\/[a-f0-9]+-\d+\.jpg$/);
    expect(pptEntry?.thumbnailUrl).toMatch(/^\/api\/loom\/agents\/bot-1\/thumbnails\/[a-f0-9]+-\d+\.jpg$/);

    // GET /thumbnails/render?mode=hero&cacheOnly=1 must also hit canvas-1440 cache without re-rendering.
    const heroHit = await app.request(
      "/api/loom/agents/bot-1/thumbnails/render?path=outputs/pages/demo-web.html&mode=hero&w=1280&cacheOnly=1",
    );
    expect(heroHit.status).toBe(200);
    expect(renderHtmlThumbnailsToBuffersMock).not.toHaveBeenCalled();
  });

  it("POST /thumbnails/prewarm returns immediately with ready/queued, respects checkOnly, and warms both hero + canvas-1440", async () => {
    await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/uncached.html",
        text: "<!DOCTYPE html><html><body><h1>Uncached</h1></body></html>",
      }),
    });

    // checkOnly: true reports queued without triggering render.
    const checkRes = await app.request("/api/loom/agents/bot-1/thumbnails/prewarm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        paths: ["outputs/pages/uncached.html"],
        checkOnly: true,
      }),
    });
    expect(checkRes.status).toBe(200);
    expect(await checkRes.json()).toEqual({
      ok: true,
      ready: {},
      queued: ["outputs/pages/uncached.html"],
    });
    expect(renderHtmlThumbnailsToBuffersMock).not.toHaveBeenCalled();

    // Non-blocking prewarm enqueues low-priority render and returns immediately.
    const warmRes = await app.request("/api/loom/agents/bot-1/thumbnails/prewarm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        paths: ["outputs/pages/uncached.html"],
      }),
    });
    expect(warmRes.status).toBe(200);
    const warmPayload = (await warmRes.json()) as {
      ok: boolean;
      ready: Record<string, string>;
      queued: string[];
    };
    expect(warmPayload.ok).toBe(true);
    expect(warmPayload.queued).toEqual(["outputs/pages/uncached.html"]);

    // Wait briefly for the mocked background render to finish writing both hero & canvas-1440 caches.
    await vi.waitFor(async () => {
      const verifyRes = await app.request("/api/loom/agents/bot-1/thumbnails/prewarm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          paths: ["outputs/pages/uncached.html"],
          checkOnly: true,
        }),
      });
      const data = (await verifyRes.json()) as {
        ready: Record<string, string>;
        queued: string[];
      };
      expect(data.queued).toEqual([]);
      expect(data.ready["outputs/pages/uncached.html"]).toMatch(
        /^\/api\/loom\/agents\/bot-1\/thumbnails\/[a-f0-9]+-\d+\.jpg$/,
      );
    });

    expect(renderHtmlThumbnailsToBuffersMock).toHaveBeenCalledTimes(1);
    expect(renderHtmlThumbnailsToBuffersMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ priority: "low", alsoFullPage: true }),
    );
    const canvasHit = await app.request(
      "/api/loom/agents/bot-1/thumbnails/render?path=outputs/pages/uncached.html&mode=canvas&w=1440&cacheOnly=1",
    );
    expect(canvasHit.status).toBe(200);
  });
});
