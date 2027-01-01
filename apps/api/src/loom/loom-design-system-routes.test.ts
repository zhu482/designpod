import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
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

  it("extracts a v6 visual design system from live browser-snapshot and supports HTML quick/deep extraction", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-ds-routes-deep-"));
    tempDirs.push(dir);
    const app = new Hono();
    const actor = {
      userId: "u-test",
      spaceId: "space-alpha",
      role: "owner",
    } as unknown as Actor;
    const validDeepV6 = `---
version: "alpha"
schema: "loom.design-system/v6"
schema_version: "6.0"
depth: "full"
granularity: "site"
name: "HTML Deep Spec"
description: "Warm editorial landing system."
polarity: "light"
acts_total: 4
aesthetic_summary: "Warm paper editorial system with disciplined negative space."
aesthetic_summary_zh: "暖纸白社论风官网规范，留白充沛。"
tags: ["editorial", "社论风", "暖纸白"]
colors:
  background: "#F8F6F2"
  on-background: "#161514"
  surface: "#FFFFFF"
  on-surface: "#161514"
  on-surface-variant: "#66625C"
  primary: "#161514"
  on-primary: "#F8F6F2"
  outline: "#E6E1D8"
typography:
  display-xl: { fontFamily: "Cormorant Garamond, serif", fontSize: "68px", fontWeight: 400, lineHeight: 1.05 }
  headline-lg: { fontFamily: "Cormorant Garamond, serif", fontSize: "38px", fontWeight: 400, lineHeight: 1.15 }
  body-md: { fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: 400, lineHeight: 1.65 }
  label-sm: { fontFamily: "Inter, sans-serif", fontSize: "12px", fontWeight: 500, lineHeight: 1.4 }
rounded:
  none: "0px"
  md: "8px"
  full: "9999px"
motion:
  micro: { duration: "180ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }
---

## 1. GLOBAL WORLD KERNEL
\`\`\`css
:root { --surface-base: #F8F6F2; --ink-primary: #161514; }
\`\`\`

## 2. MODULAR SELF-CONTAINED ACTS

### Act 1 [CORE | role: hero | span: 1.0vh | y_px: [0, 900]]
Editorial hero using \`var(--surface-base)\`.

### Act 2 [CORE | role: gallery | span: 1.0vh | y_px: [900, 1800]]
Asymmetric gallery using \`var(--ink-primary)\`.

### Act 3 [SWAP | role: manifesto | span: 0.8vh | y_px: [1800, 2520]]
Typography manifesto using \`var(--surface-base)\`.

### Act 4 [CORE | role: footer | span: 0.6vh | y_px: [2520, 3060]]
Footer portal using \`var(--ink-primary)\`.

## 3. ELASTICITY & CROSS-TEMPLATE REMIX CONTRACT
Acts 1, 2, 4 form the core spine.
`;
    mountLoomDesignSystemRoutes(app, {
      engineDataRoot: dir,
      requireActor: async () => actor,
      runPersonalAssetPrompt: async () => validDeepV6,
    });

    const snapQuickRes = await app.request("/api/loom/design-systems/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "browser-snapshot",
        captureMode: "quick",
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
    expect(snapQuickRes.status).toBe(201);
    const snapJson = (await snapQuickRes.json()) as {
      ok: boolean;
      extractedDepth: string;
      asset: {
        id: string;
        name: string;
        schemaVersion: string;
        depth: string;
        granularity: string;
        isPreset: boolean;
        audit: { gates: { allPassed: boolean } };
      };
    };
    expect(snapJson.ok).toBe(true);
    expect(snapJson.extractedDepth).toBe("visual");
    expect(snapJson.asset.schemaVersion).toBe("6.0");
    expect(snapJson.asset.depth).toBe("visual");
    expect(snapJson.asset.granularity).toBe("site");
    expect(snapJson.asset.isPreset).toBe(false);
    expect(snapJson.asset.name).toBe("Linear Features");
    expect(snapJson.asset.audit.gates.allPassed).toBe(true);

    // Omitting captureMode on browser-snapshot now defaults to unified `deep` -> `full`
    const snapDefaultRes = await app.request("/api/loom/design-systems/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "browser-snapshot",
        snapshot: {
          url: "https://linear.app/features",
          title: "Linear Features Deep",
          viewportWidth: 1440,
          colors: [
            { hex: "#08090A", role: "页面背景", count: 42 },
            { hex: "#F7F8F8", role: "文字", count: 35 },
          ],
          fonts: [{ role: "display", family: "Inter Display", sizePx: 48, weight: "600" }],
          layoutSummary: "深色高对比导航与卡片网格布局",
        },
      }),
    });
    expect(snapDefaultRes.status).toBe(201);
    const snapDefaultJson = (await snapDefaultRes.json()) as {
      ok: boolean;
      extractedDepth: string;
      asset: { depth: string };
    };
    expect(snapDefaultJson.ok).toBe(true);
    expect(snapDefaultJson.extractedDepth).toBe("full");
    expect(snapDefaultJson.asset.depth).toBe("full");

    // HTML deep mode -> full v6 capsule via runPersonalAssetPrompt
    const htmlDeepRes = await app.request("/api/loom/design-systems/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "html",
        captureMode: "deep",
        name: "HTML Deep Spec",
        html: "<!doctype html><html><head><style>:root{--surface-base:#F8F6F2;--ink-primary:#161514;}</style></head><body><h1>Studio</h1></body></html>",
      }),
    });
    expect(htmlDeepRes.status).toBe(201);
    const htmlDeepJson = (await htmlDeepRes.json()) as {
      ok: boolean;
      extractedDepth: string;
      asset: { schemaVersion: string; depth: string; audit: { gates: { allPassed: boolean } } };
    };
    expect(htmlDeepJson.ok).toBe(true);
    expect(htmlDeepJson.extractedDepth).toBe("full");
    expect(htmlDeepJson.asset.schemaVersion).toBe("6.0");
    expect(htmlDeepJson.asset.depth).toBe("full");
    expect(htmlDeepJson.asset.audit.gates.allPassed).toBe(true);
  });
});
