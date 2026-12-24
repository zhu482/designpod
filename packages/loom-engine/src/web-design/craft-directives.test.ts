import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAppGeneratorInstructions,
  buildWebpageGeneratorInstructions,
  loadAppCraftCoreDirective,
  loadOptionalWebCraftAddons,
  loadWebEngineeringFloorDirective,
  resolveAppDesignReferencesDir,
  resolveWebDesignReferencesDir,
  shouldAttachAppUiCraft,
  shouldAttachPlayTactileCraft,
} from "./craft-directives.js";
import { classifyWebpageTrack } from "./inspiration-retriever.js";

describe("web-design craft-directives (single source of truth)", () => {
  it("resolves skills/dp-web-design/references and loads the single shared master handbook", () => {
    const refsDir = resolveWebDesignReferencesDir();
    expect(refsDir).toBeTruthy();

    const floor = loadWebEngineeringFloorDirective();
    expect(floor).toBeTruthy();
    expect(floor).toContain("视觉权威与美学创意");
    expect(floor).toContain("反 AI 味硬红线");
    expect(floor).toContain("60fps 底线");
    expect(floor).toContain("tabular-nums");

    const composed = buildWebpageGeneratorInstructions("BASE_INSTRUCTIONS");
    expect(composed.startsWith("BASE_INSTRUCTIONS\n\n")).toBe(true);
    expect(composed).toContain("唯一常驻总纲");
  });

  it("hot-reloads web-engineering-floor.md immediately when file mtime changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "odb-craft-core-"));
    try {
      const target = join(dir, "web-engineering-floor.md");
      writeFileSync(target, "# Floor v1\nRule A", "utf8");
      const first = loadWebEngineeringFloorDirective(dir);
      expect(first).toContain("Rule A");

      writeFileSync(target, "# Floor v2\nRule B", "utf8");
      const future = new Date(Date.now() + 5_000);
      utimesSync(target, future, future);

      const second = loadWebEngineeringFloorDirective(dir);
      expect(second).toContain("Rule B");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("slices tactile play craft from layout-and-media-craft.md only when prompt asks for games or tactile toys", () => {
    expect(shouldAttachPlayTactileCraft("做一个精品咖啡品牌官网")).toBe(false);
    expect(loadOptionalWebCraftAddons("做一个精品咖啡品牌官网")).toBeUndefined();

    expect(shouldAttachPlayTactileCraft("做一个赛博风扭蛋抽奖小游戏页面")).toBe(true);
    const playAddon = loadOptionalWebCraftAddons("做一个赛博风扭蛋抽奖小游戏页面");
    expect(playAddon).toBeTruthy();
    expect(playAddon).toContain("强手感交互与玩法闭环");
    expect(playAddon).toContain("绝不手画粗糙 SVG 冒充道具");
  });

  it("attaches dp-app-design app-craft-core.md for software/app prompts without attaching to marketing sites", () => {
    expect(resolveAppDesignReferencesDir()).toBeTruthy();
    const appCore = loadAppCraftCoreDirective();
    expect(appCore).toBeTruthy();
    expect(appCore).toContain("liquid-glass");

    expect(shouldAttachAppUiCraft("做一个精品咖啡品牌官网")).toBe(false);
    expect(shouldAttachAppUiCraft("做一个产品发布落地页")).toBe(false);
    expect(shouldAttachAppUiCraft("做一个云运维管理后台与审批仪表盘")).toBe(true);
    expect(shouldAttachAppUiCraft("做一个液态玻璃移动端音频播放器 App 界面")).toBe(true);
    expect(shouldAttachAppUiCraft("做一个独立播客 AI 剪辑与逐字稿协作台")).toBe(true);
    expect(shouldAttachAppUiCraft("做一个城市夜骑与耐力训练伴侣 App")).toBe(true);

    expect(classifyWebpageTrack("做一个精品咖啡品牌官网")).toBe("c-side-showcase");
    expect(classifyWebpageTrack("做一个独立播客 AI 剪辑与逐字稿协作台")).toBe("b-side-admin");
    expect(classifyWebpageTrack("做一个城市夜骑与耐力训练伴侣 App")).toBe("b-side-admin");
    expect(classifyWebpageTrack("做一个跨境电商 SKU 毛利测算与广告投放台")).toBe(
      "b-side-dashboard",
    );

    const appAddon = loadOptionalWebCraftAddons("做一个弥散柔光个人健康洞察工作台");
    expect(appAddon).toBeTruthy();
    expect(appAddon).toContain("八大应用视觉风格");

    const appInst = buildAppGeneratorInstructions("BASE_APP");
    expect(appInst).toContain("光学级去山寨工艺配方");
    expect(appInst).toContain("mask-composite: exclude");
    expect(appInst).not.toContain(':root[data-preset="liquid-glass"]');
    expect(appInst).not.toContain("HTML 网页写码工艺核心铁律");
  });
});
