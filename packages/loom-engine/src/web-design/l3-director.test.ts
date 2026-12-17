import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { searchDesignSystemCatalog } from "../design-system/l2-asset-retrieval.js";
import { LoomDesignSystemStore } from "../design-system/store.js";
import { buildWebpageGeneratorInstructions } from "./craft-directives.js";
import { L3_ROUTE_A_MAX_SPEC_CHARS, orchestrateWebpageL3 } from "./l3-director.js";

const SAMPLE_V6_FULL_SITE_MD = `---
version: "6.0"
schema: "loom.design-system/v6"
depth: "full-site"
granularity: "site"
name: "Kineta Studio Flagship v6"
description: "Warm stone minimalist industrial acoustics monograph."
polarity: "light"
tags: ["音响硬件", "工业设计", "极简"]
colors:
  background: "#E5E4E0"
  on-background: "#1D1D1D"
  surface: "#F2F1ED"
  primary: "#1D1D1D"
  on-primary: "#F2F1ED"
---

## 1. Brand & World Kernel
Warm stone canvas with carbon ink.

## 9. Full-Site Modular Acts (0..N)
### Act 0 · Corner Chrome
### Act 1 · Sculptural Hero
### Act 8 · Finale Tail Marker
`;

const SAMPLE_V6_FULL_SECTION_MD = `---
version: "6.0"
schema: "loom.design-system/v6"
depth: "full"
granularity: "section"
name: "Swiss Pricing Ledger Block"
description: "Modular editorial pricing table with interactive billing toggle."
polarity: "light"
tags: ["定价表", "pricing"]
colors:
  background: "#F5F4F0"
  on-background: "#161615"
  surface: "#FFFFFF"
  primary: "#161615"
  on-primary: "#FFFFFF"
---

## 9. Modular Acts
### Act 1 · Pricing Ledger
`;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("L3 Webpage Director & Dynamic Capability Orchestrator", () => {
  it("mounts the slim conflict-free static web engineering floor (<2.5KB) instead of bloated rules", () => {
    const sys = buildWebpageGeneratorInstructions("BASE_INSTRUCTIONS");
    expect(sys).toContain("BASE_INSTRUCTIONS");
    expect(sys).toContain("网页硬工程与中文排版底线");
    expect(sys.length).toBeLessThan(2500);
  });

  it("routes full v6 site specs to A1-full-site with single authority lock and zero competing skills", () => {
    const decision = orchestrateWebpageL3({
      title: "声学耳机官网",
      prompt: "帮我做一个极简工业风耳机品牌官网",
      designSystem: {
        name: "Kineta Studio Flagship v6",
        markdown: SAMPLE_V6_FULL_SITE_MD,
        schemaVersion: "6.0",
        depth: "full",
        granularity: "site",
      },
      mediaCapabilities: { hasImage: true, hasVideo: false },
    });

    expect(decision.route).toBe("A1-full-site");
    expect(decision.singleAuthorityLocked).toBe(true);
    expect(decision.allowReferenceImages).toBe(false);
    expect(decision.allowFallbackTokens).toBe(false);
    expect(decision.allowAutoStyleRecall).toBe(false);
    expect(decision.maxDesignSystemChars).toBe(L3_ROUTE_A_MAX_SPEC_CHARS);
    expect(decision.enabledSkills).toEqual([]);
    expect(decision.qaProfile).toEqual({
      route: "A1-full-site",
      preserveNativeMotion: true,
      verifyReferenceFidelity: false,
      sectionOnly: false,
    });
  });

  it("routes full section specs to A2-full-section and locks host-page theme inheritance", () => {
    const decision = orchestrateWebpageL3({
      title: "定价区块",
      prompt: "新增一个定价表区块",
      designSystem: {
        name: "Swiss Pricing Ledger Block",
        markdown: SAMPLE_V6_FULL_SECTION_MD,
        schemaVersion: "6.0",
        depth: "full",
        granularity: "section",
      },
      mediaCapabilities: { hasImage: true },
    });

    expect(decision.route).toBe("A2-full-section");
    expect(decision.singleAuthorityLocked).toBe(true);
    expect(decision.allowReferenceImages).toBe(false);
    expect(decision.qaProfile.sectionOnly).toBe(true);
    expect(decision.skillBlocks.join("\n")).toContain("严格继承宿主页面皮肤");
  });

  it("routes visual/image sites to B1-visual-site with skeleton + color-neutral scroll motion and NO forced signature-fx", () => {
    const decision = orchestrateWebpageL3({
      title: "陶艺咖啡馆官网",
      prompt: "照着我上传的参考图做一个精品手冲咖啡馆官网",
      hasUserReferenceImages: true,
      mediaCapabilities: { hasImage: true, hasVideo: false },
    });

    expect(decision.route).toBe("B1-visual-site");
    expect(decision.singleAuthorityLocked).toBe(false);
    expect(decision.allowReferenceImages).toBe(true);
    expect(decision.allowFallbackTokens).toBe(false);
    expect(decision.allowAutoStyleRecall).toBe(false);
    expect(decision.enabledSkills).toContain("skeleton-cadence");
    expect(decision.enabledSkills).toContain("scroll-motion");
    expect(decision.enabledSkills).not.toContain("signature-fx");
    expect(decision.skillBlocks.join("\n")).toContain("绝不改色");
  });

  it("enforces hospitality whitelist on code-only signature-fx and activates on-demand high-order skills accurately", () => {
    const codeOnlyCafe = orchestrateWebpageL3({
      title: "手冲咖啡馆",
      prompt: "做一个温暖纸感精品咖啡馆官网",
      preferredTier: "code-only",
      mediaCapabilities: { hasImage: false, hasVideo: false },
    });
    expect(codeOnlyCafe.enabledSkills).not.toContain("signature-fx");
    expect(codeOnlyCafe.enabledSkills).toContain("precision-svg");

    const codeOnlyHardware = orchestrateWebpageL3({
      title: "工业计时器",
      prompt: "做一个精密工业计时器官网",
      preferredTier: "code-only",
      mediaCapabilities: { hasImage: false, hasVideo: false },
    });
    expect(codeOnlyHardware.enabledSkills).toContain("signature-fx");

    const routeAWithGachaAndDiagram = orchestrateWebpageL3({
      title: "盲盒互动展页",
      prompt: "基于这套规范做一个带扭蛋抽奖和架构图的产品专题页",
      designSystem: {
        name: "Kineta Studio Flagship v6",
        markdown: SAMPLE_V6_FULL_SITE_MD,
        schemaVersion: "6.0",
        depth: "full",
        granularity: "site",
      },
      mediaCapabilities: { hasImage: true },
    });
    expect(routeAWithGachaAndDiagram.route).toBe("A1-full-site");
    expect(routeAWithGachaAndDiagram.enabledSkills).toContain("play-tactile");
    expect(routeAWithGachaAndDiagram.enabledSkills).toContain("precision-svg");
    expect(routeAWithGachaAndDiagram.enabledSkills).not.toContain("skeleton-cadence");
    expect(routeAWithGachaAndDiagram.enabledSkills).not.toContain("scroll-motion");

    const cleanPlate = orchestrateWebpageL3({
      title: "高概念视觉官网",
      prompt: "先出视觉稿再做净板重绘和前景遮挡三层景深官网",
      mediaCapabilities: { hasImage: true },
    });
    expect(cleanPlate.enabledSkills).toContain("clean-plate-depth");
  });

  it("routes iterative edits cleanly to edit-patch without re-attaching full skeleton/motion packs", () => {
    const edit = orchestrateWebpageL3({
      title: "现有官网",
      prompt: "把首屏按钮文案改成立即预约",
      hasExistingContent: true,
      mediaCapabilities: { hasImage: true },
    });
    expect(edit.route).toBe("edit-patch");
    expect(edit.enabledSkills).toEqual([]);
    expect(edit.allowFallbackTokens).toBe(false);
  });

  it("integrates L2 -> L3 end-to-end: L2 search picks v6 full spec and hands it straight into L3 Route A", () => {
    const tmp = mkdtempSync(join(tmpdir(), "odb-l2-l3-e2e-"));
    tempDirs.push(tmp);
    const store = new LoomDesignSystemStore(tmp);
    const imported = store.importMarkdown({ markdown: SAMPLE_V6_FULL_SITE_MD });

    const searchRes = searchDesignSystemCatalog(store.list().assets, {
      query: "音响硬件 工业设计 官网",
      scope: "all",
      granularity: "site",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(searchRes.items[0]?.id).toBe(imported.id);
    expect(searchRes.items[0]?.depth).toBe("full");

    const fullAsset = store.get(searchRes.items[0]!.id)!;
    const l3 = orchestrateWebpageL3({
      title: "工业风声学官网",
      prompt: "做一个工业设计音响硬件品牌官网",
      designSystem: {
        name: fullAsset.name,
        markdown: fullAsset.markdown,
        schemaVersion: fullAsset.schemaVersion,
        depth: fullAsset.depth,
        granularity: fullAsset.granularity,
      },
      mediaCapabilities: { hasImage: true, hasVideo: false },
    });

    expect(l3.route).toBe("A1-full-site");
    expect(l3.singleAuthorityLocked).toBe(true);
    expect(l3.allowReferenceImages).toBe(false);
    expect(l3.maxDesignSystemChars).toBe(L3_ROUTE_A_MAX_SPEC_CHARS);
  });
});
