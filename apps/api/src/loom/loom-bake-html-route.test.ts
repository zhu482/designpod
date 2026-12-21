import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

const MOTION_HTML_V1 = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><style>
  body { margin: 0; background: #0f172a; color: #f8fafc; display: grid; place-items: center; height: 100vh; font: 600 42px sans-serif; }
</style></head>
<body>
  <div id="title">V1</div>
  <script>
    window.__dpRenderAt = (t) => {
      document.getElementById("title").textContent = "V1 · " + t.toFixed(2);
    };
  </script>
</body>
</html>`;

const MOTION_HTML_V2 = MOTION_HTML_V1.replaceAll("V1", "V2");

describe("POST /api/loom/agents/:agentId/video/bake-html", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-bake-html-"));
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-a",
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

  it("bakes a workspace HTML page into MP4, serves cache hit on unchanged content, and re-bakes on edit", async () => {
    // 1. Write v1 HTML page into workspace
    const writeV1 = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/hero.motion.html",
        text: MOTION_HTML_V1,
      }),
    });
    expect(writeV1.status).toBe(200);

    // 2. First bake -> renders fresh MP4 via real Chrome + FFmpeg
    const bake1Res = await app.request("/api/loom/agents/bot-1/video/bake-html", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        htmlPath: "outputs/pages/hero.motion.html",
        durationSec: 0.6,
        fps: 12,
        width: 320,
        height: 180,
      }),
    });
    expect(bake1Res.status).toBe(200);
    const bake1 = (await bake1Res.json()) as {
      ok: boolean;
      outputPath: string;
      mimeType: string;
      cached: boolean;
      hash: string;
      width: number;
      height: number;
    };
    expect(bake1.ok).toBe(true);
    expect(bake1.cached).toBe(false);
    expect(bake1.mimeType).toBe("video/mp4");
    expect(bake1.outputPath).toMatch(/^\.loom\/video-baked\/html-[0-9a-f]{16}\.mp4$/);

    // Baked file is immediately readable from workspace
    const statBaked = await app.request(
      `/api/loom/agents/bot-1/files/stat?path=${encodeURIComponent(bake1.outputPath)}`,
    );
    expect(statBaked.status).toBe(200);
    const statPayload = (await statBaked.json()) as { exists: boolean; size: number };
    expect(statPayload.exists).toBe(true);
    expect(statPayload.size).toBeGreaterThan(1000);

    // 3. Second bake with identical HTML -> instant cache hit
    const bake2Res = await app.request("/api/loom/agents/bot-1/video/bake-html", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        htmlPath: "outputs/pages/hero.motion.html",
        durationSec: 0.6,
        fps: 12,
        width: 320,
        height: 180,
      }),
    });
    expect(bake2Res.status).toBe(200);
    const bake2 = (await bake2Res.json()) as {
      ok: boolean;
      outputPath: string;
      cached: boolean;
      hash: string;
    };
    expect(bake2.cached).toBe(true);
    expect(bake2.hash).toBe(bake1.hash);
    expect(bake2.outputPath).toBe(bake1.outputPath);

    // 4. Edit HTML to v2 -> produces new content hash & fresh MP4
    const writeV2 = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/hero.motion.html",
        text: MOTION_HTML_V2,
      }),
    });
    expect(writeV2.status).toBe(200);

    const bake3Res = await app.request("/api/loom/agents/bot-1/video/bake-html", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        htmlPath: "outputs/pages/hero.motion.html",
        durationSec: 0.6,
        fps: 12,
        width: 320,
        height: 180,
      }),
    });
    expect(bake3Res.status).toBe(200);
    const bake3 = (await bake3Res.json()) as {
      ok: boolean;
      outputPath: string;
      cached: boolean;
      hash: string;
    };
    expect(bake3.cached).toBe(false);
    expect(bake3.hash).not.toBe(bake1.hash);
    expect(bake3.outputPath).not.toBe(bake1.outputPath);
    expect(existsSync(tmpDir)).toBe(true);
  }, 30_000);
});
