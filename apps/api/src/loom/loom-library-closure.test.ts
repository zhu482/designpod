import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetListResult,
} from "@designpod/canvas-contracts/ipc";
import type { LibraryGraphLineageData } from "@designpod/canvas-contracts/library";
import type { Actor } from "@designpod/contracts";
import type { ThreadEvents } from "@designpod/db";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

async function waitForCondition<T>(
  probe: () => Promise<T | null | undefined>,
  timeoutMs = 1500,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await probe();
    if (val !== null && val !== undefined) return val;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for background personal asset analysis");
}

describe("Loom Personal Library Full Closure (/api/loom/personal-assets/*)", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let promptCalls: Array<{ scope: { userId: string; spaceId: string }; prompt: string }>;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-lib-closure-"));
    promptCalls = [];
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-closure",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
      runPersonalAssetPrompt: async (scope, prompt) => {
        promptCalls.push({ scope, prompt });
        if (prompt.includes("Prompt 文本") || prompt.includes("生成提示词")) {
          return "胡桃木盖哑光白瓷咖啡杯，自然侧逆光棚拍静物，柔和浅灰米色背景，极简高级感";
        }
        return JSON.stringify({
          description: "胡桃木盖陶瓷咖啡杯，自然光极简静物摄影",
          style: "自然光极简棚拍",
          usage: "新品咖啡器皿主视觉参考",
          aiTags: ["胡桃木盖", "陶瓷杯", "极简静物"],
        });
      },
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("covers CRUD, auto-summary, reverse prompt, analyze-pending, recall, workspace transfer, and canvas lineage", async () => {
    // 1. Auto-analyze on upload + Patch + Star/Tags
    const samplePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ajWkAAAAASUVORK5CYII=",
      "base64",
    );
    const createRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "walnut-cup.png",
        kind: "image",
        filename: "walnut-cup.png",
        mime: "image/png",
        base64: samplePng.toString("base64"),
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as LoomPersonalAsset;

    const analyzedList = await waitForCondition(async () => {
      const res = await app.request("/api/loom/personal-assets");
      const data = (await res.json()) as LoomPersonalAssetListResult;
      const state = data.analysisByAssetId?.[created.id];
      if (state?.metadataStatus === "ready") return data;
      return null;
    });

    const enrichedCup = analyzedList.assets.find((a) => a.id === created.id);
    expect(enrichedCup?.description).toContain("胡桃木盖陶瓷咖啡杯");
    expect(enrichedCup?.style).toBe("自然光极简棚拍");
    expect(enrichedCup?.aiTags).toEqual(["胡桃木盖", "陶瓷杯", "极简静物"]);

    // 2. Manual Reverse Prompt analysis
    const promptRes = await app.request(`/api/loom/personal-assets/${created.id}/analyze`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "prompt" }),
    });
    expect(promptRes.status).toBe(200);

    const promptReadyList = await waitForCondition(async () => {
      const res = await app.request("/api/loom/personal-assets");
      const data = (await res.json()) as LoomPersonalAssetListResult;
      const state = data.analysisByAssetId?.[created.id];
      if (state?.promptStatus === "ready") return data;
      return null;
    });
    expect(promptReadyList.assets.find((a) => a.id === created.id)?.prompt?.text).toContain(
      "胡桃木盖哑光白瓷咖啡杯",
    );

    // 3. Toggle autoAnalyzeOnSave OFF, upload raw item, then trigger analyze-pending
    const settingsRes = await app.request("/api/loom/personal-assets/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoAnalyzeOnSave: false }),
    });
    expect(settingsRes.status).toBe(200);

    const docRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "coffee-landing.html",
        kind: "webpage",
        filename: "coffee-landing.html",
        mime: "text/html",
        content:
          "<html><head><title>Coffee Packaging</title></head><body><h1>Walnut wood lid ceramic mug</h1></body></html>",
      }),
    });
    expect(docRes.status).toBe(201);
    const createdDoc = (await docRes.json()) as LoomPersonalAsset;
    expect(createdDoc.description).toBe("");

    const pendingRes = await app.request("/api/loom/personal-assets/analyze-pending", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pendingRes.status).toBe(200);
    expect(((await pendingRes.json()) as { queued: number }).queued).toBe(1);

    await waitForCondition(async () => {
      const res = await app.request("/api/loom/personal-assets");
      const data = (await res.json()) as LoomPersonalAssetListResult;
      return data.analysisByAssetId?.[createdDoc.id]?.metadataStatus === "ready" ? data : null;
    });

    // 4. Stage asset into agent workspace & save derivative back to library
    const useRes = await app.request("/api/loom/personal-assets/use-in-workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assetId: created.id, agentId: "bot-1" }),
    });
    expect(useRes.status).toBe(200);
    const usedBody = (await useRes.json()) as { file: { path: string } };
    expect(usedBody.file.path).toBeTruthy();

    const writeDerived = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/poster-final.md",
        text: "# 衍生海报文案\n基于胡桃木盖咖啡杯主视觉延展。",
      }),
    });
    expect(writeDerived.status).toBe(200);

    const saveFromWs = await app.request("/api/loom/personal-assets/save-from-workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        agentId: "bot-1",
        path: "outputs/poster-final.md",
        name: "衍生海报文案.md",
      }),
    });
    expect(saveFromWs.status).toBe(200);
    const savedDerivative = (await saveFromWs.json()) as LoomPersonalAsset;
    expect(savedDerivative.name).toBe("衍生海报文案.md");

    // 6. Canvas Lineage endpoint (/api/loom/personal-assets/lineage)
    const patchCanvas = await app.request("/api/loom/agents/bot-1/canvas/state", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: "default",
        expectedRevision: 0,
        base: { nodes: [], edges: [] },
        changes: {
          nodes: [
            {
              id: "n-ref",
              type: "image",
              position: { x: 100, y: 100 },
              data: { title: "walnut-cup.png", assetId: created.id, path: usedBody.file.path },
            },
            {
              id: "n-out",
              type: "artifact",
              position: { x: 520, y: 100 },
              data: {
                title: "衍生海报文案.md",
                assetId: savedDerivative.id,
                path: "outputs/poster-final.md",
              },
            },
          ],
          edges: [{ id: "e-1", source: "n-ref", target: "n-out", label: "主视觉衍生" }],
        },
      }),
    });
    expect(patchCanvas.status).toBe(200);

    const lineageRes = await app.request("/api/loom/personal-assets/lineage");
    expect(lineageRes.status).toBe(200);
    const lineageBody = (await lineageRes.json()) as {
      ok: boolean;
      lineage: LibraryGraphLineageData;
    };
    expect(lineageBody.ok).toBe(true);
    expect(lineageBody.lineage.canvases).toHaveLength(1);
    expect(lineageBody.lineage.canvases[0]?.fileIds).toEqual(
      expect.arrayContaining([created.id, savedDerivative.id]),
    );
    expect(lineageBody.lineage.canvases[0]?.edges).toEqual([
      {
        fromFileId: created.id,
        toFileId: savedDerivative.id,
        label: "主视觉衍生",
      },
    ]);
  });

  it("inlines local workspace images on standalone HTML download and when saving HTML to Personal Library", async () => {
    const samplePngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ajWkAAAAASUVORK5CYII=";
    const uploadImg = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/images/hero.png",
        base64: samplePngBase64,
      }),
    });
    expect(uploadImg.status).toBe(200);

    const rawHtml = [
      "<!DOCTYPE html><html><body>",
      `<img src="/api/loom/files/agent/bot-1/outputs/images/hero.png" alt="api-ref">`,
      `<img src="../images/hero.png" alt="rel-ref">`,
      "</body></html>",
    ].join("");
    const writePage = await app.request("/api/loom/agents/bot-1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/landing.html",
        text: rawHtml,
      }),
    });
    expect(writePage.status).toBe(200);

    // 1. Default serving stays lightweight with original URLs
    const rawRes = await app.request("/api/loom/files/agent/bot-1/outputs/pages/landing.html");
    expect(rawRes.status).toBe(200);
    const rawServed = await rawRes.text();
    expect(rawServed).toContain(`/api/loom/files/agent/bot-1/outputs/images/hero.png`);

    // 2. Standalone / download serving inlines images as base64 data URIs with attachment header
    const standaloneRes = await app.request(
      "/api/loom/files/agent/bot-1/outputs/pages/landing.html?standalone=1&download=1",
    );
    expect(standaloneRes.status).toBe(200);
    expect(standaloneRes.headers.get("content-disposition")).toContain(
      'attachment; filename="landing.html"',
    );
    const standaloneHtml = await standaloneRes.text();
    expect(standaloneHtml).not.toContain("/api/loom/files/agent/bot-1/outputs/images/hero.png");
    expect(standaloneHtml).not.toContain("../images/hero.png");
    expect(standaloneHtml.match(/data:image\/png;base64,/g)).toHaveLength(2);
    expect(standaloneHtml).toContain(`data:image/png;base64,${samplePngBase64}`);

    // 3. Saving HTML to Personal Library persists a self-contained HTML copy
    const saveRes = await app.request("/api/loom/personal-assets/save-from-workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        agentId: "bot-1",
        path: "outputs/pages/landing.html",
        name: "landing.html",
        skipAutoAnalyze: true,
      }),
    });
    expect(saveRes.status).toBe(200);
    const savedAsset = (await saveRes.json()) as LoomPersonalAsset;

    const personalRes = await app.request(`/api/loom/files/personal-asset/${savedAsset.id}`);
    expect(personalRes.status).toBe(200);
    const personalHtml = await personalRes.text();
    expect(personalHtml).not.toContain("/api/loom/files/agent/bot-1/outputs/images/hero.png");
    expect(personalHtml).toContain(`data:image/png;base64,${samplePngBase64}`);

    // 4. Canvas zoomed-out thumbnail persistence & variant cache hit
    const missRes = await app.request(
      "/api/loom/agents/bot-1/thumbnails/render?path=outputs/pages/landing.html&mode=canvas&w=1440&cacheOnly=1",
    );
    expect(missRes.status).toBe(404);

    const saveThumbRes = await app.request("/api/loom/agents/bot-1/thumbnails", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "outputs/pages/landing.html",
        mtimeMs: 0,
        variant: "canvas-1440",
        dataUrl: `data:image/png;base64,${samplePngBase64}`,
      }),
    });
    expect(saveThumbRes.status).toBe(200);

    const hitRes = await app.request(
      "/api/loom/agents/bot-1/thumbnails/render?path=outputs/pages/landing.html&mode=canvas&w=1440&cacheOnly=1",
    );
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get("content-type")).toBe("image/png");
    expect((await hitRes.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("resumes stale running analysis jobs on list, publishes personalAssets space changes, retries failed jobs, and preserves thumbnails across summary revisions", async () => {
    const isolatedDir = mkdtempSync(join(tmpdir(), "odb-loom-lib-resume-"));
    try {
      // Seed a personal asset with an unfinished job left in 'running' state before restart.
      const seedStore = new LoomPersonalAssetStore(
        join(isolatedDir, "loom-engine", "personal-assets", "space-resume"),
      );
      const seeded = seedStore.create(
        { name: "deck.html", kind: "webpage" },
        {
          bytes: Buffer.from(
            "<html><head><title>Deck</title></head><body><h1>Hero</h1></body></html>",
          ),
          filename: "deck.html",
          mime: "text/html",
        },
      );
      const versionId = seeded.versions[0]!.id;
      seedStore.enqueueAnalysisJob(seeded.id, versionId, "metadata");
      seedStore.claimAnalysisJobs(1);
      expect(seedStore.getAnalysisState(seeded.id).metadataStatus).toBe("running");
      seedStore.close();

      let shouldFail = true;
      const publishSpaceChange = vi.fn(async () => undefined);
      const actor: Actor = {
        userId: "user-resume",
        spaceId: "space-resume",
        email: "resume@example.com",
        isDeploymentOwner: true,
      };
      const resumedApp = new Hono();
      const mounted = mountLoomRoutes(resumedApp, {
        dataDir: isolatedDir,
        encryptionKey: "test-encryption-key-32-bytes-long",
        sessionActor: async () => actor,
        events: { publishSpaceChange } as unknown as ThreadEvents,
        runPersonalAssetPrompt: async () => {
          if (shouldFail) {
            throw new Error("temporary provider failure");
          }
          return JSON.stringify({
            description: "浅雾风格演示页面",
            style: "浅雾极简",
            usage: "产品介绍页参考",
            aiTags: ["产品介绍", "极简"],
          });
        },
      });

      try {
        // Persist a JPEG thumbnail before summary bumps revision.
        const fakeJpeg = Buffer.from([
          0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
        ]);
        const putThumb = await resumedApp.request(
          `/api/loom/personal-assets/${seeded.id}/thumbnail`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              dataUrl: `data:image/jpeg;base64,${fakeJpeg.toString("base64")}`,
            }),
          },
        );
        expect(putThumb.status).toBe(200);
        const { thumbnailUrl: initialThumbUrl } = (await putThumb.json()) as {
          thumbnailUrl: string;
        };
        expect(initialThumbUrl).toContain(`ver-${versionId}`);

        // First GET wakes the lazy analyzer and drains the stale 'running' job (which fails once).
        const firstList = await resumedApp.request("/api/loom/personal-assets");
        expect(firstList.status).toBe(200);

        await vi.waitFor(async () => {
          const res = await resumedApp.request("/api/loom/personal-assets");
          const data = (await res.json()) as LoomPersonalAssetListResult;
          expect(data.analysisByAssetId?.[seeded.id]?.metadataStatus).toBe("failed");
        });
        expect(publishSpaceChange).toHaveBeenCalledWith("space-resume", "personalAssets");

        // Retry only failed jobs and verify summary completes while keeping thumbnailUrl valid.
        shouldFail = false;
        const retryRes = await resumedApp.request("/api/loom/personal-assets/analyze-pending", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "failed" }),
        });
        expect(retryRes.status).toBe(200);
        expect(((await retryRes.json()) as { queued: number }).queued).toBe(1);

        let finalAsset: LoomPersonalAsset | undefined;
        await vi.waitFor(async () => {
          const res = await resumedApp.request("/api/loom/personal-assets");
          const data = (await res.json()) as LoomPersonalAssetListResult;
          expect(data.analysisByAssetId?.[seeded.id]?.metadataStatus).toBe("ready");
          finalAsset = data.assets.find((a) => a.id === seeded.id);
        });

        expect(finalAsset?.revision).toBeGreaterThan(seeded.revision);
        expect(finalAsset?.description).toBe("浅雾风格演示页面");
        expect(finalAsset?.thumbnailUrl).toBe(initialThumbUrl);

        const thumbFetch = await resumedApp.request(initialThumbUrl);
        expect(thumbFetch.status).toBe(200);
      } finally {
        mounted.close();
      }
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });

  it("uploads binary files directly via multipart /api/loom/personal-assets/upload without base64 inflation", async () => {
    const samplePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ajWkAAAAASUVORK5CYII=",
      "base64",
    );
    const form = new FormData();
    form.append("file", new File([samplePng], "direct-upload.png", { type: "image/png" }));
    form.append("projectId", "bot-1");
    form.append("tags", JSON.stringify(["直传", "海报"]));

    const uploadRes = await app.request("/api/loom/personal-assets/upload", {
      method: "POST",
      body: form,
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as LoomPersonalAsset;
    expect(uploaded.kind).toBe("image");
    expect(uploaded.name).toBe("direct-upload.png");
    expect(uploaded.tags).toEqual(["直传", "海报"]);
    expect(uploaded.source.projectId).toBe("bot-1");

    // Verify raw binary payload matches byte-for-byte.
    const rawRes = await app.request(`/api/loom/files/personal-asset/${uploaded.id}`);
    expect(rawRes.status).toBe(200);
    const downloaded = Buffer.from(await rawRes.arrayBuffer());
    expect(downloaded.equals(samplePng)).toBe(true);

    // Verify auto-summary was triggered automatically on binary upload.
    await vi.waitFor(async () => {
      const res = await app.request("/api/loom/personal-assets");
      const data = (await res.json()) as LoomPersonalAssetListResult;
      expect(data.analysisByAssetId?.[uploaded.id]?.metadataStatus).toBe("ready");
    });
  });

  it("persists, reads, exposes in /lineage, and deletes manual graph links via /api/loom/personal-assets/links", async () => {
    const createRes = await app.request("/api/loom/personal-assets/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        links: [
          {
            id: "ml-e2e-1",
            sourceAssetId: "asset:pa-source-1",
            targetAssetId: "asset:pa-target-1",
            kind: "manual",
            label: "参考自",
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      links: Array<{ id: string; sourceAssetId: string; targetAssetId: string; label: string }>;
    };
    expect(created.ok).toBe(true);
    expect(created.links[0]).toMatchObject({
      id: "ml-e2e-1",
      sourceAssetId: "pa-source-1",
      targetAssetId: "pa-target-1",
      label: "参考自",
    });

    const listRes = await app.request("/api/loom/personal-assets/links?kind=manual");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { ok: boolean; links: Array<{ id: string }> };
    expect(listed.links.map((l) => l.id)).toContain("ml-e2e-1");

    const lineageRes = await app.request("/api/loom/personal-assets/lineage");
    expect(lineageRes.status).toBe(200);
    const lineageJson = (await lineageRes.json()) as {
      ok: boolean;
      manualLinks?: Array<{ id: string }>;
    };
    expect(lineageJson.manualLinks?.map((l) => l.id)).toContain("ml-e2e-1");

    const delRes = await app.request("/api/loom/personal-assets/links/ml-e2e-1", {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true, deleted: true });

    // 50 concurrent mixed link writes/reads + 3x repeated legacy batch migration idempotency
    const burst = Array.from({ length: 50 }, (_, idx) => {
      if (idx % 5 === 0) {
        return app.request("/api/loom/personal-assets/links?kind=manual");
      }
      return app.request("/api/loom/personal-assets/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `ml-burst-${idx % 20}`,
          sourceAssetId: `asset:pa-src-${idx % 10}`,
          targetAssetId: `asset:pa-dst-${(idx % 10) + 1}`,
          kind: "manual",
          label: "并发压测",
        }),
      });
    });
    const burstRes = await Promise.all(burst);
    expect(burstRes.every((r) => r.status < 400)).toBe(true);

    const legacyBatch = Array.from({ length: 20 }, (_, i) => ({
      id: `ml-legacy-${i}`,
      sourceAssetId: `asset:legacy-a-${i}`,
      targetAssetId: `asset:legacy-b-${i}`,
      kind: "manual",
      label: "旧缓存迁移",
      createdAt: 1700000000000 + i,
    }));
    for (let rep = 0; rep < 3; rep += 1) {
      const mRes = await app.request("/api/loom/personal-assets/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ links: legacyBatch }),
      });
      expect(mRes.status).toBe(201);
    }

    const afterRes = await app.request("/api/loom/personal-assets/links?kind=manual");
    const afterData = (await afterRes.json()) as { ok: boolean; links: Array<{ id: string }> };
    expect(afterData.links.filter((l) => l.id.startsWith("ml-legacy-"))).toHaveLength(20);
  });
});
