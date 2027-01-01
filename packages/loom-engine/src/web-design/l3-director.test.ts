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
  it("mounts the slim conflict-free static web engineering floor (<5KB) instead of bloated rules", () => {
    const sys = buildWebpageGeneratorInstructions("BASE_INSTRUCTIONS");
    expect(sys).toContain("BASE_INSTRUCTIONS");
    expect(sys).toContain("网页硬工程与中文排版底线");
    expect(sys.length).toBeLessThan(5000);
  });

  it("routes full v6 site specs to A1-full-site with visual authority lock AND orthogonal motion/SVG collaboration", () => {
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
    expect(decision.enabledSkills).toContain("scroll-motion");
    expect(decision.enabledSkills).toContain("precision-svg");
    expect(decision.enabledSkills).not.toContain("skeleton-cadence");
    expect(decision.selectedMotionRefs).toEqual(["01", "02"]);
    expect(decision.skillBlocks.join("\n")).toContain("动效导演按需切片（已挂载 01, 02");
    expect(decision.skillBlocks.join("\n")).toContain("精细矢量图标、出版级图表与技术图解");
    expect(decision.qaProfile).toEqual({
      route: "A1-full-site",
      preserveNativeMotion: true,
      verifyReferenceFidelity: false,
      sectionOnly: false,
    });
  });

  it("enables V7.7 multi-screen keyframe craft grounding and Visual QA fidelity on loom.design-system/v7 full specs", () => {
    const v7Md = SAMPLE_V6_FULL_SITE_MD.replace(
      'schema: "loom.design-system/v6"',
      'schema: "loom.design-system/v7"',
    ).replace('schema_version: "6.0"', 'schema_version: "7.0"');
    const decision = orchestrateWebpageL3({
      title: "栖声声学官网",
      prompt: "做一个静奢暖石色调的声学健康空间品牌官网",
      designSystem: {
        name: "Sanctuary Flagship · v7",
        markdown: v7Md,
        schemaVersion: "7.0",
        depth: "full",
        granularity: "site",
      },
      mediaCapabilities: { hasImage: true, hasVideo: true },
    });

    expect(decision.route).toBe("A1-full-site");
    expect(decision.singleAuthorityLocked).toBe(true);
    expect(decision.allowReferenceImages).toBe(true);
    expect(decision.qaProfile.preserveNativeMotion).toBe(true);
    expect(decision.qaProfile.verifyReferenceFidelity).toBe(true);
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
    expect(decision.skillBlocks.join("\n")).toContain("100% 继承当前宿主页面的 `:root` 色板");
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
    expect(routeAWithGachaAndDiagram.enabledSkills).toContain("scroll-motion");
    expect(routeAWithGachaAndDiagram.enabledSkills).not.toContain("skeleton-cadence");

    const routeAWithFullMedia = orchestrateWebpageL3({
      title: "旗舰声学发布页",
      prompt: "基于这套规范做一个旗舰音响品牌官网，视觉大胆有前后分层层次感",
      designSystem: {
        name: "Kineta Studio Flagship v6",
        markdown: SAMPLE_V6_FULL_SITE_MD,
        schemaVersion: "6.0",
        depth: "full",
        granularity: "site",
      },
      preferredTier: "full-media",
      mediaCapabilities: { hasImage: true, hasVideo: true },
    });
    expect(routeAWithFullMedia.route).toBe("A1-full-site");
    expect(routeAWithFullMedia.enabledSkills).toContain("scroll-motion");
    expect(routeAWithFullMedia.enabledSkills).toContain("clean-plate-depth");
    expect(routeAWithFullMedia.enabledSkills).not.toContain("signature-fx");

    const cleanPlate = orchestrateWebpageL3({
      title: "高概念视觉官网",
      prompt: "先出视觉稿再做净板重绘和前景遮挡三层景深官网",
      mediaCapabilities: { hasImage: true },
    });
    expect(cleanPlate.enabledSkills).toContain("clean-plate-depth");

    const plainBrandShowcase = orchestrateWebpageL3({
      title: "木作家具官网",
      prompt: "帮我做一个独立家具品牌官网",
      mediaCapabilities: { hasImage: true },
    });
    expect(plainBrandShowcase.enabledSkills).toContain("clean-plate-depth");
    expect(plainBrandShowcase.enabledSkills).toContain("scroll-motion");

    const pureDocsPage = orchestrateWebpageL3({
      title: "隐私政策与服务协议",
      prompt: "做一个极简隐私政策与使用条款文档中心页面",
      mediaCapabilities: { hasImage: true },
    });
    expect(pureDocsPage.enabledSkills).not.toContain("clean-plate-depth");
    expect(pureDocsPage.selectedMotionRefs).toEqual(["01"]);
  });

  it("mounts only targeted dp-motion-director handbooks (01..04) per explicit SPEC or scene instead of dumping all 4", () => {
    const explicitRefs = orchestrateWebpageL3({
      title: "旗舰音响官网",
      prompt: "打造高端声学官网，motion_refs: [01, 03]",
      mediaCapabilities: { hasImage: true },
    });
    expect(explicitRefs.selectedMotionRefs).toEqual(["01", "03"]);
    const explicitText = explicitRefs.skillBlocks.join("\n");
    expect(explicitText).toContain("动效导演按需切片（已挂载 01, 03");

    const microOnly = orchestrateWebpageL3({
      title: "SaaS 定价页",
      prompt: "做一个克制的定价与说明页（micro-only）",
      mediaCapabilities: { hasImage: true },
    });
    expect(microOnly.selectedMotionRefs).toEqual(["01"]);

    const opticsScene = orchestrateWebpageL3({
      title: "3D 空间光影展厅",
      prompt: "做一个带 Three.js 摄影机巡游与液态玻璃折射的品牌发布页",
      mediaCapabilities: { hasImage: true },
    });
    expect(opticsScene.selectedMotionRefs).toEqual(["01", "02", "03"]);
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
