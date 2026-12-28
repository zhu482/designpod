import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MOTION_CATEGORIES, MotionLibraryService } from "./motion-library-service.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-motion-lib-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("MotionLibraryService", () => {
  it("loads all 7 canonical categories from bundled resources with facets", () => {
    const service = new MotionLibraryService();
    const facets = service.getFacets();

    expect(facets.total).toBeGreaterThanOrEqual(7);
    for (const category of MOTION_CATEGORIES) {
      const hit = facets.categories.find((c) => c.value === category);
      expect(hit?.count ?? 0).toBeGreaterThanOrEqual(1);
    }
    expect(facets.mediums.find((m) => m.value === "web")?.count ?? 0).toBeGreaterThanOrEqual(7);
    expect(facets.mediums.find((m) => m.value === "slides")?.count ?? 0).toBeGreaterThanOrEqual(4);
    expect(facets.mediums.find((m) => m.value === "video")?.count ?? 0).toBeGreaterThanOrEqual(4);
  });

  it("enforces hard availableAssets compatibility filtering (none always allowed)", () => {
    const service = new MotionLibraryService();

    // Only single-image available: must exclude dual-aligned-image and multi-image blocks
    const singleOnly = service.search({
      availableAssets: ["single-image"],
      minScore: 0,
      limit: 500,
    });
    const ids = singleOnly.items.map((item) => item.id);
    expect(ids).toContain("mb-portal-clip-expand");
    expect(ids).toContain("mb-kinetic-line-mask"); // requires_assets: ["none"]
    expect(ids).not.toContain("mb-dual-liquid-xray");
    expect(ids).not.toContain("mb-velocity-horizontal-reel");
    expect(ids).not.toContain("mb-staggered-metric-bars");

    // Empty asset list: only pure code blocks (requires_assets: ["none"])
    const noAssets = service.search({ availableAssets: [], minScore: 0, limit: 50 });
    expect(noAssets.items.length).toBeGreaterThanOrEqual(3);
    for (const item of noAssets.items) {
      expect(item.requires_assets.every((req) => req === "none")).toBe(true);
    }
  });

  it("uses medium as soft ranking boost without hiding adaptable blocks, while enforcing supportsProgressT", () => {
    const service = new MotionLibraryService();

    // Soft boost: passing medium='slides' ranks native slides blocks first without hiding adaptable blocks
    const slidesRanked = service.search({
      medium: "slides",
      contentShape: "feature-to-metric-pair",
      minScore: 0,
      limit: 50,
    });
    expect(slidesRanked.items[0]?.mediums).toContain("slides");
    expect(slidesRanked.items.map((item) => item.id)).toContain("mb-card-flip-3d-reveal");

    // Hard technical contract: supportsProgressT strictly returns setProgress(t)-capable blocks
    const videoTimelineBlocks = service.search({
      supportsProgressT: true,
      minScore: 0,
      limit: 50,
    });
    expect(videoTimelineBlocks.items.length).toBeGreaterThanOrEqual(8);
    for (const item of videoTimelineBlocks.items) {
      expect(item.supports_progress_t).toBe(true);
    }

    // Tiered soft fallback: overly strict feel + contentShape combo gracefully relaxes instead of returning 0
    const relaxed = service.search({
      contentShape: "sortable-list",
      feel: "heavy",
      minScore: 0,
    });
    expect(relaxed.items.map((item) => item.id)).toContain("mb-drag-reorder-list");
    expect(relaxed.relaxedFilters).toContain("feel");
  });

  it("ranks bilingual Chinese and English queries to the exact matching block", () => {
    const service = new MotionLibraryService();

    const xrayCn = service.search({ q: "双图液态透视拆解" });
    expect(xrayCn.items[0]?.id).toBe("mb-dual-liquid-xray");

    const morphEn = service.search({ q: "morphing shared element dialog" });
    expect(morphEn.items[0]?.id).toBe("mb-morphing-card-dialog");

    const holdCn = service.search({ q: "长按防误触确认按钮" });
    expect(holdCn.items[0]?.id).toBe("mb-hold-to-confirm-button");

    const miss = service.search({ q: "zzzznonexistentmotionxyz" });
    expect(miss.items).toHaveLength(0);
  });

  it("matches multi-surface queries accurately across web, slides, video, and app with placement & intent filters", () => {
    const service = new MotionLibraryService();
    const facets = service.getFacets();

    expect(facets.total).toBeGreaterThanOrEqual(18);
    expect(facets.mediums.find((m) => m.value === "app")?.count ?? 0).toBeGreaterThanOrEqual(4);
    expect(facets.placements.find((p) => p.value === "card")?.count ?? 0).toBeGreaterThanOrEqual(5);
    expect(facets.intents.find((i) => i.value === "morph")?.count ?? 0).toBeGreaterThanOrEqual(1);

    // Web: pricing mechanical odometer
    expect(service.search({ medium: "web", q: "定价页按月按年数字滚轮跳动" }).items[0]?.id).toBe(
      "mb-sliding-mechanical-number",
    );
    // Web: App Store card morph dialog
    expect(
      service.search({
        medium: "web",
        driver: "click",
        placement: "card",
        intent: "morph",
        q: "卡片原地变形展开详情",
      }).items[0]?.id,
    ).toBe("mb-morphing-card-dialog");
    // Web: scroll depth stacking cards
    expect(
      service.search({
        medium: "web",
        driver: "scroll",
        intent: "scroll-story",
        q: "滚轮堆叠叙事卡片",
      }).items[0]?.id,
    ).toBe("mb-scroll-stacking-cards");
    // Web: hold-to-confirm control
    expect(
      service.search({ medium: "web", placement: "control", q: "长按防误触确认按钮" }).items[0]?.id,
    ).toBe("mb-hold-to-confirm-button");
    // Web: macOS dock nav
    expect(
      service.search({ medium: "web", placement: "nav", q: "macOS 底部悬浮物理放大 Dock" }).items[0]
        ?.id,
    ).toBe("mb-macos-physics-dock");
    // Web: hover marquee
    expect(
      service.search({ medium: "web", intent: "showcase", q: "客户 Logo 墙无限跑马灯悬停减速" })
        .items[0]?.id,
    ).toBe("mb-infinite-hover-marquee");
    // Web: media between text
    expect(
      service.search({ medium: "web", placement: "hero", q: "滚轮撑开文字夹图" }).items[0]?.id,
    ).toBe("mb-media-between-text-scroll");
    // Slides: 3D card flip outcome reveal via content_shape + narrative_job
    const slidesFlip = service.search({
      contentShape: "feature-to-metric-pair",
      narrativeJob: "reveal-payoff",
      q: "3D 翻面结论指标",
    });
    expect(slidesFlip.items[0]?.id).toBe("mb-card-flip-3d-reveal");
    // Video: before-after compare slider with deterministic setProgress(t)
    expect(
      service.search({
        supportsProgressT: true,
        contentShape: "before-after-pair",
        narrativeJob: "prove-contrast",
        availableAssets: ["dual-aligned-image"],
        q: "前后对比拉杆擦除",
      }).items[0]?.id,
    ).toBe("mb-spring-before-after-compare");
    // Reorder list via content_shape + narrative_job
    expect(
      service.search({
        contentShape: "sortable-list",
        narrativeJob: "organize-items",
        q: "拖拽列表排序",
      }).items[0]?.id,
    ).toBe("mb-drag-reorder-list");
  });

  it("plans a full-page director cast with rhythm budget, quiet breathing sections, zero duplicate IDs, and feel coherence", () => {
    const service = new MotionLibraryService();
    const cast = service.planCast({
      sections: [
        {
          name: "Hero 开屏",
          contentShape: "single-hero-media",
          narrativeJob: "establish-atmosphere",
          availableAssets: ["single-image"],
        },
        {
          name: "双图拆解对比",
          contentShape: "before-after-pair",
          narrativeJob: "prove-contrast",
          availableAssets: ["dual-aligned-image"],
        },
        {
          name: "定价数字",
          contentShape: "single-kpi-number",
          narrativeJob: "elevate-number",
          availableAssets: [],
        },
        {
          name: "行动按钮 CTA",
          contentShape: "action-button",
          narrativeJob: "reward-interaction",
          availableAssets: [],
        },
      ],
    });

    expect(cast.budget.signaturesUsed).toBeLessThanOrEqual(1);
    expect(cast.budget.choreographedUsed).toBeLessThanOrEqual(1);
    expect(cast.budget.microUsed).toBeLessThanOrEqual(2);
    expect(cast.budget.quietCount).toBeGreaterThanOrEqual(1);
    expect(cast.lockedFeel).not.toBeNull();
    const assignedIds = cast.assignments.filter((a) => a.block).map((a) => a.block!.id);
    expect(new Set(assignedIds).size).toBe(assignedIds.length);
    // Verify no two consecutive sections both receive heavy (signature/choreographed) blocks
    for (let i = 1; i < cast.assignments.length; i += 1) {
      const prevRole = cast.assignments[i - 1]?.block?.energy_role;
      const curRole = cast.assignments[i]?.block?.energy_role;
      const prevHeavy = prevRole === "signature" || prevRole === "choreographed";
      const curHeavy = curRole === "signature" || curRole === "choreographed";
      expect(prevHeavy && curHeavy).toBe(false);
    }
  });

  it("returns verbatim lossless templateHtml, de-shelling adaptationContract, and full meta from getItem, and rejects traversal", () => {
    const service = new MotionLibraryService();
    const detail = service.getItem("mb-dual-liquid-xray");
    expect(detail).not.toBeNull();
    expect(detail?.meta.id).toBe("mb-dual-liquid-xray");
    expect(detail?.meta.runtime.supports_progress_t).toBe(true);
    expect(detail?.adaptationContract).toContain("DE-SHELL BEFORE INTEGRATING");
    expect(detail?.templateHtml).toContain("setProgress");
    expect(detail?.templateHtml).toContain("prefers-reduced-motion");
    expect(detail?.templateHtml).toContain("var(--");
    expect(detail?.origin).toBe("bundled");

    expect(service.getItem("../etc/passwd")).toBeNull();
    expect(service.getItem("mb-does-not-exist")).toBeNull();
    expect(service.getItem("not-mb-prefix")).toBeNull();
  });

  it("supports runtime overlay directory for hot-updated or user custom blocks", () => {
    const overlayDir = makeTempDir();
    const customDir = path.join(overlayDir, "items", "mb-custom-overlay-test");
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(
      path.join(customDir, "meta.json"),
      JSON.stringify({
        id: "mb-custom-overlay-test",
        name: "自定义测试动效",
        category: "typography",
        tags: ["custom", "overlay"],
        mediums: ["web", "video"],
        drivers: ["timeline"],
        requires_assets: ["none"],
        feel: "crisp",
        quality_score: 9.8,
        risk_tier: "safe",
        summary: "Overlay test block verifying runtime extension without rebuilding bundle.",
        runtime: {
          engine: "vanilla-js",
          dependencies: [],
          supports_progress_t: true,
          fallback: "static text",
        },
        tokens_contract: ["--bg", "--ink"],
        slots: [{ key: "headline", type: "text", required: true }],
        files: { template: "template.html" },
      }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(customDir, "template.html"),
      `<div data-motion-id="mb-custom-overlay-test"><style>@media (prefers-reduced-motion: reduce){}</style><script>function setProgress(t){return t;}</script></div>`,
      "utf8",
    );

    const service = new MotionLibraryService({ overlayDir });
    const search = service.search({ q: "自定义测试动效" });
    expect(search.items[0]?.id).toBe("mb-custom-overlay-test");
    expect(search.items[0]?.origin).toBe("overlay");

    const detail = service.getItem("mb-custom-overlay-test");
    expect(detail?.origin).toBe("overlay");
    expect(detail?.templateHtml).toContain("mb-custom-overlay-test");

    // Target translation hints for React / Vue from single HTML source of truth
    const reactDetail = service.getItem("mb-custom-overlay-test", { target: "react" });
    expect(reactDetail?.requestedTarget).toBe("react");
    expect(reactDetail?.adapterHint).toContain("useEffect");

    const vueDetail = service.getItem("mb-custom-overlay-test", { target: "vue" });
    expect(vueDetail?.requestedTarget).toBe("vue");
    expect(vueDetail?.adapterHint).toContain("onMounted");

    // Offline preview HTML generation
    const previewHtml = service.getPreviewHtml("mb-custom-overlay-test", {
      theme: "obsidian",
      mode: "card",
    });
    expect(previewHtml).toContain("<!doctype html>");
    expect(previewHtml).toContain("dp-motion-theme");
    expect(previewHtml).toContain("mb-custom-overlay-test");
  });

  it("validates enum inputs strictly", () => {
    const service = new MotionLibraryService();
    expect(() => service.search({ category: "invalid-cat" })).toThrow(/Invalid motion category/);
    expect(() => service.search({ medium: "print" })).toThrow(/Invalid motion medium/);
    expect(() => service.getItem("mb-kinetic-line-mask", { target: "svelte" })).toThrow(
      /Invalid motion target/,
    );
    expect(() => service.search({ availableAssets: ["magic-3d"] })).toThrow(
      /Invalid available_assets/,
    );
  });
});
