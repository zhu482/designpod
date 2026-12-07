import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@opendesignbot/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { mountLoomDesignSystemRoutes } from "./loom-design-system-routes.js";

const tempDirs: string[] = [];

function createTestApp(refsByAsset: Record<string, string[]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-ds-routes-"));
  tempDirs.push(dir);
  const app = new Hono();
  const actor = {
    userId: "u-test",
    spaceId: "space-alpha",
    role: "owner",
  } as unknown as Actor;

  mountLoomDesignSystemRoutes(app, {
    engineDataRoot: dir,
    requireActor: async () => actor,
    findCanvasReferences: (_spaceId, dsId) => refsByAsset[dsId] ?? [],
  });

  return { app, dir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (existsSync(d)) rmSync(d, { recursive: true, force: true });
  }
});

describe("loom design-system HTTP routes", () => {
  it("lists seeded presets, imports DESIGN.md, patches, exports bundle, and enforces delete guard", async () => {
    const refs: Record<string, string[]> = {};
    const { app } = createTestApp(refs);

    // 1. List presets
    const listRes = await app.request("/api/loom/design-systems");
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      assets: Array<{ id: string; isPreset: boolean; auditPassed: boolean }>;
    };
    expect(listJson.ok).toBe(true);
    expect(listJson.assets.length).toBe(16);
    expect(listJson.assets.every((a) => a.auditPassed)).toBe(true);

    // 2. Get preset detail
    const detailRes = await app.request("/api/loom/design-systems/preset-ethereal-mist-obsidian");
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      ok: boolean;
      asset: { markdown: string; parsed: { colors: { light: Record<string, string> } } };
    };
    expect(detailJson.asset.parsed.colors.light.primary).toBe("#0C1218");

    // 3. Import markdown
    const importRes = await app.request("/api/loom/design-systems/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Brand Imported System",
        markdown: detailJson.asset.markdown,
      }),
    });
    expect(importRes.status).toBe(201);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      asset: { id: string; currentVersionId: string };
    };
    const createdId = importJson.asset.id;

    // 4. Patch metadata & rollback
    const patchRes = await app.request(`/api/loom/design-systems/${createdId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Brand Updated System",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      asset: { versionCount: number; name: string };
    };
    expect(patchJson.asset.versionCount).toBe(2);
    expect(patchJson.asset.name).toBe("Brand Updated System");

    const rollbackRes = await app.request(`/api/loom/design-systems/${createdId}/rollback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionId: importJson.asset.currentVersionId }),
    });
    expect(rollbackRes.status).toBe(200);

    // 5. Export bundle
    const exportRes = await app.request(`/api/loom/design-systems/${createdId}/export`);
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as {
      bundle: { files: Record<string, string> };
    };
    expect(exportJson.bundle.files["DESIGN.md"]).toContain("## Materials & Surface Craft");
    expect(exportJson.bundle.files["tokens.css"]).toContain("--ds-primary:");

    // 6. Delete reference protection (409 -> force=1 200)
    refs[createdId] = ["canvas-page-card-42"];
    const blockedDel = await app.request(`/api/loom/design-systems/${createdId}`, {
      method: "DELETE",
    });
    expect(blockedDel.status).toBe(409);

    const forcedDel = await app.request(`/api/loom/design-systems/${createdId}?force=1`, {
      method: "DELETE",
    });
    expect(forcedDel.status).toBe(200);
  });

  it("extracts a valid design system from an uploaded base64 image", async () => {
    const { app } = createTestApp();
    // Minimal valid 1x1 PNG
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    const extractRes = await app.request("/api/loom/design-systems/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "image",
        base64: tinyPngBase64,
        filename: "sample-ui.png",
        name: "Uploaded Reference System",
      }),
    });
    expect(extractRes.status).toBe(201);
    const extractJson = (await extractRes.json()) as {
      ok: boolean;
      asset: {
        name: string;
        modality: string;
        audit: { gates: { allPassed: boolean; visualizerFlatCoreOk: boolean } };
      };
    };
    expect(extractJson.ok).toBe(true);
    expect(extractJson.asset.name).toBe("Uploaded Reference System");
    expect(extractJson.asset.modality).toBe("image");
    expect(extractJson.asset.audit.gates.allPassed).toBe(true);
    expect(extractJson.asset.audit.gates.visualizerFlatCoreOk).toBe(true);
  });

  it("extracts a v2.4 design system from live browser-snapshot into user extracted list", async () => {
    const { app } = createTestApp();
    const snapRes = await app.request("/api/loom/design-systems/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "browser-snapshot",
        snapshot: {
          url: "https://linear.app/features",
          title: "Linear Features",
          viewportWidth: 1440,
          colors: [
            { hex: "#08090A", role: "页面背景", count: 42 },
            { hex: "#F7F8F8", role: "文字", count: 35 },
            { hex: "#5E6AD2", role: "按钮主色", count: 14 },
          ],
          fonts: [
            { role: "display", family: "Inter Display", sizePx: 48, weight: "600" },
            { role: "body", family: "Inter", sizePx: 15, weight: "400" },
          ],
          layoutSummary: "深色高对比导航与卡片网格布局",
        },
      }),
    });
    expect(snapRes.status).toBe(201);
    const snapJson = (await snapRes.json()) as {
      ok: boolean;
      asset: {
        id: string;
        name: string;
        isPreset: boolean;
        audit: { gates: { allPassed: boolean } };
      };
    };
    expect(snapJson.ok).toBe(true);
    expect(snapJson.asset.isPreset).toBe(false);
    expect(snapJson.asset.name).toBe("Linear Features");
    expect(snapJson.asset.audit.gates.allPassed).toBe(true);
  });
});
