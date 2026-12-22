import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildDesignSystemPreviewSnapshot } from "@designpod/canvas-contracts/design-system";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  auditDesignSystemMarkdown,
  BUILT_IN_DESIGN_SYSTEM_PRESETS,
  buildSpecIrFromEvidence,
  compileDesignSystemSpec,
  contrastHex,
  DesignSystemReferencedError,
  ensureContrastPair,
  evidenceFromWebPayload,
  extractDesignSystemAsset,
  extractHtmlEvidence,
  LoomDesignSystemStore,
  localizeDesignSystemAsset,
  localizeDesignSystemSummary,
  renderDesignSystemV4Markdown,
  renderDesignSystemV6VisualMarkdown,
  summarizeAsset,
  validateDistilledV6FullMarkdown,
} from "./index.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-ds-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    if (existsSync(d)) rmSync(d, { recursive: true, force: true });
  }
});

describe("design-system compiler, auditor & presets (v2.4)", () => {
  it("compiles all 16 official curated presets with 12/12 hard gates and 100/100 score", () => {
    expect(BUILT_IN_DESIGN_SYSTEM_PRESETS.length).toBe(16);
    for (const preset of BUILT_IN_DESIGN_SYSTEM_PRESETS) {
      const compiled = compileDesignSystemSpec(preset.ir);
      expect(compiled.audit.gates.allPassed, `Preset failed: ${preset.presetId}`).toBe(true);
      expect(compiled.audit.gates.visualizerFlatCoreOk).toBe(true);
      expect(compiled.audit.gates.proseYamlConsistentOk).toBe(true);
      expect(compiled.audit.gates.materialsCraftOk).toBe(true);
      expect(compiled.audit.lightAudit.afterPass).toBe(13);
      expect(compiled.audit.darkAudit.afterPass).toBe(13);
      expect(compiled.audit.totalScore).toBe(100);
      expect(compiled.tokensCss).toContain("--ds-primary:");
      expect(compiled.tokensCss).toContain('[data-theme="dark"]');
      expect(compiled.parsed.colors.light.primary).toBeTruthy();
      expect(compiled.parsed.colors.dark.primary).toBeTruthy();
    }
  });

  it("auto-tunes mid-luminance saturated brand colors (red/orange) to pass >= 4.5:1 WCAG AA", () => {
    const red = ensureContrastPair("#FFFFFF", "#E12D48", 4.5);
    expect(red.tuned).toBe(true);
    expect(contrastHex(red.fg, red.bg)).toBeGreaterThanOrEqual(4.5);

    const orange = ensureContrastPair("#FFFFFF", "#F16C02", 4.5);
    expect(orange.tuned).toBe(true);
    expect(contrastHex(orange.fg, orange.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("synthesizes a 100%-passing v2.4 spec from live web DOM payload", () => {
    const evidence = evidenceFromWebPayload(
      {
        title: "Acme Cloud Console",
        url: "https://acme.example.com/dashboard",
        bodyBg: "#F5F5F7",
        backgrounds: [
          { key: "#F5F5F7", weight: 820 },
          { key: "#FFFFFF", weight: 540 },
          { key: "#2563EB", weight: 80 },
        ],
        texts: [
          { key: "#111827", weight: 400 },
          { key: "#4B5563", weight: 220 },
        ],
        ctas: [{ key: "#2563EB", weight: 60 }],
        borders: [{ key: "#E5E7EB", weight: 30 }],
        displayFonts: [{ key: "Plus Jakarta Sans", weight: 20 }],
        bodyFonts: [{ key: "Inter", weight: 40 }],
        monoFonts: [{ key: "JetBrains Mono", weight: 10 }],
        radii: { card: "16px", button: "9999px", input: "10px", image: "12px" },
        shadows: ["0 8px 24px rgba(17, 24, 39, 0.06)"],
        hasBackdropBlur: true,
        motionMs: 140,
        motionCurve: "cubic-bezier(0.2, 0, 0, 1)",
      },
      120,
    );
    const ir = buildSpecIrFromEvidence(evidence);
    const compiled = compileDesignSystemSpec(ir);
    expect(compiled.audit.gates.allPassed).toBe(true);
    expect(compiled.audit.gates.visualizerFlatCoreOk).toBe(true);
    expect(compiled.audit.lightAudit.afterPass).toBe(13);
    expect(compiled.audit.darkAudit.afterPass).toBe(13);
    expect(compiled.parsed.typography["display-md"]?.fontFamily).toBe("Plus Jakarta Sans");
  });
});

describe("LoomDesignSystemStore lifecycle", () => {
  it("seeds 16 official presets, supports import, metadata/markdown patch, rollback, export & reference-protected delete", () => {
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);

    const initial = store.list();
    expect(initial.assets.length).toBe(16);

    // Official presets are protected from non-force delete
    const delPreset = store.remove("preset-ethereal-mist-obsidian");
    expect(delPreset.deleted).toBe(false);
    expect(delPreset.reason).toBe("preset_protected");

    // Import markdown creates a new user asset
    const sample = store.get("preset-ethereal-mist-obsidian")!;
    const imported = store.importMarkdown({
      markdown: sample.markdown,
      name: "Custom Studio Brand",
      tags: ["自定义"],
    });
    expect(imported.id.startsWith("ds-")).toBe(true);
    expect(imported.versionCount).toBe(1);
    expect(imported.audit.gates.allPassed).toBe(true);

    // Patching name/markdown creates v2 and rollback restores v1
    const v1Id = imported.currentVersionId;
    const edited = store.patch(imported.id, {
      name: "Custom Brand Renamed",
      note: "更新品牌名称",
    })!;
    expect(edited.versionCount).toBe(2);
    expect(edited.name).toBe("Custom Brand Renamed");

    const rolled = store.rollbackVersion(imported.id, v1Id)!;
    expect(rolled.versionCount).toBe(3);
    expect(rolled.name).toBe("Ethereal Mist & Sculpted Obsidian Studio");

    // Export bundle
    const bundle = store.exportBundle(imported.id)!;
    expect(bundle.files["DESIGN.md"]).toContain("## Materials & Surface Craft");
    expect(bundle.files["tokens.css"]).toContain("--ds-primary:");
    expect(JSON.parse(bundle.files["design-tokens.json"]).color.light.primary.$value).toBe(
      "#0C1218",
    );

    // Reference-protected delete blocks unless forced
    expect(() => store.remove(imported.id, { referencedBy: ["canvas-node-1"] })).toThrow(
      DesignSystemReferencedError,
    );
    const forced = store.remove(imported.id, { referencedBy: ["canvas-node-1"], force: true });
    expect(forced.deleted).toBe(true);
    expect(store.get(imported.id)).toBeNull();
  });

  it("parses and audits frozen v4 Google-compatible specimens (OFF+BRAND light & Raycast dark) at 100/100", () => {
    const examplesDir = resolve(import.meta.dirname, "../../../../docs/examples");
    for (const file of ["off-brand-v4.design.md", "raycast-v4.design.md"]) {
      const md = readFileSync(join(examplesDir, file), "utf8");
      const { parsed, audit } = auditDesignSystemMarkdown(md);
      expect(parsed.v3?.schema).toBe("loom.design-system/v4");
      expect(parsed.v3?.tokenRefErrors).toBeUndefined();
      expect(audit.gates.allPassed).toBe(true);
      expect(audit.totalScore).toBe(100);
      expect(parsed.components.length).toBeGreaterThanOrEqual(8);
      expect(parsed.v3?.knownGaps?.length).toBeGreaterThanOrEqual(2);
      expect(Object.keys(parsed.materials).length).toBeGreaterThanOrEqual(4);
      expect(parsed.craft["element-radii"]).toBeDefined();
      expect(parsed.composition?.maxContentWidth).toBeTruthy();
    }

    const raycastMd = readFileSync(join(examplesDir, "raycast-v4.design.md"), "utf8");
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);
    const imported = store.importMarkdown({ markdown: raycastMd });
    const summary = store.list().assets.find((item) => item.id === imported.id);
    expect(summary?.schemaVersion).toBe("4.0");
    expect(summary?.displayFont).toBe("Inter");
    expect((imported.parsed.craft["element-radii"] as Record<string, string>)?.buttons).toBe("8px");
  });

  it("synthesizes a 100%-passing v6 visual DESIGN.md from live web DOM payload via renderDesignSystemV6VisualMarkdown", () => {
    const evidence = evidenceFromWebPayload(
      {
        url: "https://studio.example.com",
        title: "Studio Example",
        bodyBg: "#F7F7F5",
        backgrounds: [
          { key: "#F7F7F5", weight: 8000 },
          { key: "#FFFFFF", weight: 2400 },
        ],
        texts: [
          { key: "#141518", weight: 1500 },
          { key: "#6B7280", weight: 600 },
        ],
        ctas: [{ key: "#141518", weight: 300 }],
        borders: [{ key: "#E5E7EB", weight: 120 }],
        displayFonts: [{ key: "Space Grotesk", weight: 30 }],
        bodyFonts: [{ key: "Inter", weight: 50 }],
        monoFonts: [{ key: "JetBrains Mono", weight: 10 }],
        radii: { card: "12px", button: "8px", input: "8px", image: "16px" },
        shadows: ["0 12px 32px rgba(0, 0, 0, 0.08)"],
        hasBackdropBlur: true,
        motionMs: 180,
        motionCurve: "cubic-bezier(0.2, 0, 0, 1)",
      },
      95,
    );
    const md = renderDesignSystemV6VisualMarkdown(evidence, {
      name: "Studio Example",
      liveUrl: "https://studio.example.com",
    });
    expect(renderDesignSystemV4Markdown).toBe(renderDesignSystemV6VisualMarkdown);
    const { parsed, audit } = auditDesignSystemMarkdown(md);
    expect(parsed.v3?.schema).toBe("loom.design-system/v6");
    expect(parsed.v3?.depth).toBe("visual");
    expect(parsed.v3?.granularity).toBe("site");
    expect(parsed.v3?.aestheticSummary).toBeTruthy();
    expect(md).not.toContain("顶部吸顶半透明单行导航栏");
    expect(audit.gates.allPassed).toBe(true);
    expect(audit.totalScore).toBe(100);
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);
    const imported = store.importMarkdown({ markdown: md });
    expect(imported.schemaVersion).toBe("6.0");
    expect(imported.depth).toBe("visual");
    expect(imported.granularity).toBe("site");
    const snap = buildDesignSystemPreviewSnapshot(imported);
    expect(snap.displayFont).toContain("Space Grotesk");
    expect(snap.previewTheme.isDark).toBe(false);
    expect(snap.depth).toBe("visual");
  });

  it("extracts unified v6 visual from inline HTML and upgrades to v6 full in deep mode with QA fallback", async () => {
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);
    const sampleHtml = `<!doctype html><html><head><title>Monolith Audio</title><style>
      :root {
        --surface-base: #0A0B0E;
        --surface-subtle: #14161B;
        --ink-primary: #F5F6F8;
        --ink-muted: #9AA0AA;
        --surface-accent: #D9FF3F;
        --hairline: #23262F;
        --radius-base: 10px;
      }
      body { background: var(--surface-base); color: var(--ink-primary); font-family: "Instrument Serif", serif; }
      p { font-family: "Inter", sans-serif; }
    </style></head><body><section><h1>Acoustic Precision</h1></section></body></html>`;

    const htmlEv = extractHtmlEvidence(sampleHtml, { sourceLabel: "pages/monolith.html" });
    expect(htmlEv.polarity).toBe("dark");
    expect(htmlEv.canvasColor).toBe("#0A0B0E");

    // 1. Quick mode -> deterministic v6 visual
    const quickRes = await extractDesignSystemAsset({
      store,
      engineDataRoot: dir,
      spaceKey: "space-test",
      input: { mode: "html", html: sampleHtml, captureMode: "quick" },
    });
    expect(quickRes.extractedDepth).toBe("visual");
    expect(quickRes.asset.schemaVersion).toBe("6.0");
    expect(quickRes.asset.depth).toBe("visual");
    expect(quickRes.asset.audit.gates.allPassed).toBe(true);
    const darkSnap = buildDesignSystemPreviewSnapshot(quickRes.asset);
    expect(darkSnap.previewTheme.isDark).toBe(true);
    expect(darkSnap.displayFont).toContain("Instrument Serif");

    // 2. Deep mode with valid v6 full capsule -> depth: "full"
    const validDeepMd = `---
version: "alpha"
schema: "loom.design-system/v6"
schema_version: "6.0"
depth: "full"
granularity: "site"
name: "Monolith Audio Deep"
description: "Dark acoustic editorial flagship."
polarity: "dark"
acts_total: 4
aesthetic_summary: "Dark obsidian acoustic monograph with electric lime accent and sculptural serif contrast."
aesthetic_summary_zh: "暗黑曜石声学杂志风官网，高对比衬线大标与克制荧光青点缀。"
tags: ["dark-editorial", "暗黑杂志风", "声学工业"]
colors:
  background: "#0A0B0E"
  on-background: "#F5F6F8"
  surface: "#14161B"
  on-surface: "#F5F6F8"
  on-surface-variant: "#9AA0AA"
  primary: "#D9FF3F"
  on-primary: "#0A0B0E"
  outline: "#23262F"
typography:
  display-xl: { fontFamily: "Instrument Serif, serif", fontSize: "72px", fontWeight: 400, lineHeight: 1.04 }
  headline-lg: { fontFamily: "Instrument Serif, serif", fontSize: "40px", fontWeight: 400, lineHeight: 1.12 }
  body-md: { fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: 400, lineHeight: 1.65 }
  label-sm: { fontFamily: "Inter, sans-serif", fontSize: "12px", fontWeight: 500, lineHeight: 1.4 }
rounded:
  none: "0px"
  md: "10px"
  full: "9999px"
motion:
  micro: { duration: "180ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }
---

## 1. GLOBAL WORLD KERNEL
\`\`\`css
:root { --surface-base: #0A0B0E; --ink-primary: #F5F6F8; --surface-accent: #D9FF3F; }
\`\`\`

## 2. MODULAR SELF-CONTAINED ACTS

### Act 1 [CORE | role: hero-monograph | span: 1.0vh | y_px: [0, 900]]
Full-bleed dark editorial hero consuming \`var(--surface-base)\` and \`var(--ink-primary)\`.

### Act 2 [CORE | role: acoustic-split | span: 1.1vh | y_px: [900, 1900]]
Asymmetric 12-column showcase using \`var(--surface-subtle)\`.

### Act 3 [SWAP | role: engineering-ledger | span: 0.9vh | y_px: [1900, 2700]]
Hairline specification ledger using \`var(--hairline)\`.

### Act 4 [CORE | role: portal-footer | span: 0.7vh | y_px: [2700, 3300]]
Minimal dark footer consuming \`var(--surface-base)\`.

## 3. ELASTICITY & CROSS-TEMPLATE REMIX CONTRACT
Core acts 1, 2, 4 form the invariant spine; Act 3 may be swapped freely.
`;
    const deepOkRes = await extractDesignSystemAsset({
      store,
      engineDataRoot: dir,
      spaceKey: "space-test",
      input: { mode: "html", html: sampleHtml, captureMode: "deep", name: "Monolith Audio Deep" },
      runMultimodalPrompt: async () => validDeepMd,
    });
    expect(deepOkRes.extractedDepth).toBe("full");
    expect(deepOkRes.asset.depth).toBe("full");
    expect(deepOkRes.asset.schemaVersion).toBe("6.0");
    expect(deepOkRes.asset.aestheticSummary).toContain("暗黑曜石声学杂志风");
    expect(deepOkRes.asset.audit.gates.allPassed).toBe(true);

    // 3. Deep mode with invalid LLM output (raw hex in Section 2) -> graceful fallback to v6 visual
    const pollutedDeepMd = validDeepMd.replace("var(--surface-subtle)", "#14161B");
    expect(validateDistilledV6FullMarkdown(pollutedDeepMd).valid).toBe(false);
    const deepFallbackRes = await extractDesignSystemAsset({
      store,
      engineDataRoot: dir,
      spaceKey: "space-test",
      input: { mode: "html", html: sampleHtml, captureMode: "deep" },
      runMultimodalPrompt: async () => pollutedDeepMd,
    });
    expect(deepFallbackRes.extractedDepth).toBe("visual");
    expect(deepFallbackRes.fallbackReason).toContain("deep-qa-fallback");
    expect(deepFallbackRes.asset.depth).toBe("visual");
    expect(deepFallbackRes.asset.audit.gates.allPassed).toBe(true);
  });
});

describe("design-system localization", () => {
  it("seeds all 16 built-in presets with tagsEn and preserves descriptionEn/tagsEn in summaries", () => {
    for (const preset of BUILT_IN_DESIGN_SYSTEM_PRESETS) {
      expect(preset.tagsEn?.length).toBeGreaterThan(0);
      expect(/[\u4e00-\u9fff]/.test(preset.ir.description)).toBe(false);
      expect(/[\u4e00-\u9fff]/.test((preset.tagsEn ?? []).join(" "))).toBe(false);
    }

    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);
    const listResult = store.list();
    const presetSummary = listResult.assets.find((a) => a.id === "preset-ethereal-mist-obsidian")!;
    expect(presetSummary.tags).toContain("官方精选");
    expect(presetSummary.tagsEn).toEqual(["Official Pick", "AI Studio", "Light Mist", "Obsidian"]);

    const presetAsset = store.get("preset-ethereal-mist-obsidian")!;
    expect(presetAsset.tagsEn).toEqual(["Official Pick", "AI Studio", "Light Mist", "Obsidian"]);

    const customCreated = store.createFromSpecIr(BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!.ir, {
      descriptionEn: "English studio description",
      tags: ["官方精选", "极简"],
      tagsEn: ["Official Pick", "Minimalist"],
    });
    const customSummary = summarizeAsset(customCreated);
    expect(customSummary.descriptionEn).toBe("English studio description");
    expect(customSummary.tagsEn).toEqual(["Official Pick", "Minimalist"]);
  });

  it("localizeDesignSystemSummary & localizeDesignSystemAsset return English in 'en' and Chinese in 'zh-CN'", () => {
    const dir = createTempDir();
    const store = new LoomDesignSystemStore(dir);
    const baseAsset = store.get("preset-ethereal-mist-obsidian")!;
    const bilingualAsset = {
      ...baseAsset,
      description: "极简雾面 alabaster 设计规范。",
      descriptionEn: "Minimalist alabaster mist design system.",
      tags: ["官方精选", "浅色风格", "AI Studio"],
      tagsEn: ["Official Pick", "Light", "AI Studio"],
    };
    const bilingualSummary = summarizeAsset(bilingualAsset);

    // Chinese locale keeps Chinese fields
    const zhSummary = localizeDesignSystemSummary(bilingualSummary, "zh-CN");
    expect(zhSummary.description).toBe("极简雾面 alabaster 设计规范。");
    expect(zhSummary.tags).toEqual(["官方精选", "浅色风格", "AI Studio"]);

    const zhAsset = localizeDesignSystemAsset(bilingualAsset, "zh-CN");
    expect(zhAsset.description).toBe("极简雾面 alabaster 设计规范。");
    expect(zhAsset.tags).toEqual(["官方精选", "浅色风格", "AI Studio"]);

    // English locale switches to English fields
    const enSummary = localizeDesignSystemSummary(bilingualSummary, "en");
    expect(enSummary.description).toBe("Minimalist alabaster mist design system.");
    expect(enSummary.tags).toEqual(["Official Pick", "Light", "AI Studio"]);

    const enAsset = localizeDesignSystemAsset(bilingualAsset, "en");
    expect(enAsset.description).toBe("Minimalist alabaster mist design system.");
    expect(enAsset.tags).toEqual(["Official Pick", "Light", "AI Studio"]);

    // Fallback translation of meta-tags when tagsEn is absent and fallback to description when descriptionEn is blank
    const fallbackAsset = {
      ...baseAsset,
      description: "中文描述回退",
      descriptionEn: "   ",
      tags: ["官方精选", "官方预置", "浅色风格", "暗黑风格", "来自灵感", "CustomTag"],
      tagsEn: undefined,
    };
    const fallbackSummary = summarizeAsset(fallbackAsset);

    const enFallbackSummary = localizeDesignSystemSummary(fallbackSummary, "en-US");
    expect(enFallbackSummary.description).toBe("中文描述回退");
    expect(enFallbackSummary.tags).toEqual([
      "Official Pick",
      "Official Preset",
      "Light",
      "Dark",
      "From Inspiration",
      "CustomTag",
    ]);

    const enFallbackAsset = localizeDesignSystemAsset(fallbackAsset, "en");
    expect(enFallbackAsset.description).toBe("中文描述回退");
    expect(enFallbackAsset.tags).toEqual([
      "Official Pick",
      "Official Preset",
      "Light",
      "Dark",
      "From Inspiration",
      "CustomTag",
    ]);
  });

  it("uses authenticated cloud search with anon session handshake, propagates 429 quota, never fetches public R2 index.json, and still caches R2 media", async () => {
    const parentRoot = createTempDir();
    const spaceDir = join(parentRoot, "default");
    const { CloudAestheticSearchClient, CloudSearchHttpError, clearCachedCloudSearchSessions } =
      await import("../inspiration/cloud-search-client.js");

    const prevSearchUrl = process.env.DESIGNPOD_SEARCH_API_URL;
    const prevCdnBase = process.env.DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE;
    process.env.DESIGNPOD_SEARCH_API_URL = "https://search.example.test";
    process.env.DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE = "https://cdn.example.test/design-systems";
    clearCachedCloudSearchSessions();

    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    const authHeadersSeen: string[] = [];
    let sessionCount = 0;
    let firstSearchRejected401 = false;
    let quotaExceeded = false;

    const sampleStore = new LoomDesignSystemStore(spaceDir);
    const sampleAsset = sampleStore.get("preset-ethereal-mist-obsidian")!;
    const remoteSummary = {
      ...summarizeAsset(sampleAsset),
      id: "v6-site-remote-01",
      name: "Remote Editorial System",
      isPreset: true,
    };
    const remoteFull = {
      ...sampleAsset,
      id: "v6-site-remote-01",
      name: "Remote Editorial System",
      isPreset: true,
    };

    const mockFetch = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization) authHeadersSeen.push(headers.Authorization);

      if (url === "https://search.example.test/v1/session/anon") {
        sessionCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            token: `dp_anon.test-token-${sessionCount}`,
            expiresAt: Date.now() + 86_400_000,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://search.example.test/v1/design-systems/search") {
        if (!firstSearchRejected401) {
          firstSearchRejected401 = true;
          return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            items: [remoteSummary],
            total: 1091,
            browsableTotal: 360,
            catalogTotal: 1091,
            offset: 0,
            limit: 36,
            hasMore: true,
            counts: {
              colorHue: { neutral: 500 },
              domain: { saas: 300 },
              websiteCategory: { editorial: 433 },
              style: { minimal: 600 },
              layout: { centered: 400 },
              fontStyle: { sans: 700 },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://search.example.test/v1/design-systems/v6-site-remote-01") {
        if (quotaExceeded) {
          return new Response(JSON.stringify({ error: "QUOTA_EXCEEDED", retryAfterSec: 120 }), {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "120" },
          });
        }
        return new Response(JSON.stringify({ asset: remoteFull }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/media/ref-alpha-cover.webp")) {
        return new Response(Uint8Array.from([82, 73, 70, 70, 1, 2, 3, 4]), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    globalThis.fetch = mockFetch;
    try {
      const client = new CloudAestheticSearchClient(mockFetch);
      const store = new LoomDesignSystemStore(spaceDir, client);

      // listWithMirror must NEVER hit public R2 index.json
      await store.listWithMirror({ force: true });
      expect(requestedUrls.some((u) => u.endsWith("/index.json"))).toBe(false);

      // searchMarket acquires anon session, retries once on 401, returns paginated summaries + counts
      const searchRes = await store.searchMarket({ offset: 0, limit: 36 });
      expect(sessionCount).toBe(2);
      expect(authHeadersSeen.at(-1)).toBe("Bearer dp_anon.test-token-2");
      expect(searchRes.items.map((i) => i.id)).toEqual(["v6-site-remote-01"]);
      expect(searchRes.catalogTotal).toBe(1091);
      expect(searchRes.counts?.websiteCategory?.editorial).toBe(433);

      // getWithMirror fetches full payload on-demand into memory LRU without polluting local disk items/
      const loaded = await store.getWithMirror("v6-site-remote-01");
      expect(loaded?.id).toBe("v6-site-remote-01");
      expect(loaded?.markdown.length).toBeGreaterThan(20);
      expect(existsSync(join(spaceDir, "items", "v6-site-remote-01.json"))).toBe(false);
      expect(store.exportBundle("v6-site-remote-01")?.files["DESIGN.md"]).toBe(loaded?.markdown);

      // 429 QUOTA_EXCEEDED propagates cleanly for uncached remote IDs
      const store2 = new LoomDesignSystemStore(spaceDir, client);
      quotaExceeded = true;
      await expect(store2.getWithMirror("v6-site-remote-01")).rejects.toThrow(CloudSearchHttpError);

      // Public R2 media cover read-through continues working cleanly
      const cachedMedia = await store.resolveOrFetchLocalMediaPath(
        "/api/loom/design-systems/media/ref-alpha-cover.webp",
      );
      expect(cachedMedia).toBe(join(parentRoot, "shared-media", "ref-alpha-cover.webp"));
      expect(existsSync(cachedMedia!)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
      clearCachedCloudSearchSessions();
      if (prevSearchUrl === undefined) delete process.env.DESIGNPOD_SEARCH_API_URL;
      else process.env.DESIGNPOD_SEARCH_API_URL = prevSearchUrl;
      if (prevCdnBase === undefined) delete process.env.DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE;
      else process.env.DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE = prevCdnBase;
      mkdirSync(join(spaceDir, "media"), { recursive: true });
    }
  });
});
