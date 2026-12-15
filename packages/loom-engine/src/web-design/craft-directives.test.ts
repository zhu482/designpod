import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAppGeneratorInstructions,
  buildWebpageGeneratorInstructions,
  loadAppComponentPresetsCss,
  loadAppCraftCoreDirective,
  loadHtmlCraftCoreDirective,
  loadOptionalWebCraftAddons,
  resolveAppDesignReferencesDir,
  resolveWebDesignReferencesDir,
  shouldAttachAppUiCraft,
  shouldAttachPlayTactileCraft,
} from "./craft-directives.js";
import { classifyWebpageTrack } from "./inspiration-retriever.js";

describe("web-design craft-directives (single source of truth)", () => {
  it("resolves skills/dp-web-design/references and loads html-craft-core.md", () => {
    const refsDir = resolveWebDesignReferencesDir();
    expect(refsDir).toBeTruthy();

    const core = loadHtmlCraftCoreDirective();
    expect(core).toBeTruthy();
    expect(core).toContain("用块不用框");
    expect(core).toContain("硬禁大尺寸手绘 SVG");
    expect(core).toContain("cubic-bezier(0.22, 1, 0.36, 1)");
    expect(core).toContain("data-loom-image-prompt");

    const composed = buildWebpageGeneratorInstructions("BASE_INSTRUCTIONS");
    expect(composed.startsWith("BASE_INSTRUCTIONS\n\n")).toBe(true);
    expect(composed).toContain("HTML 网页写码工艺核心铁律");
  });

  it("hot-reloads html-craft-core.md immediately when file mtime changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "odb-craft-core-"));
    try {
      const target = join(dir, "html-craft-core.md");
      writeFileSync(target, "# Craft v1\nRule A", "utf8");
      const first = loadHtmlCraftCoreDirective(dir);
      expect(first).toContain("Rule A");

      writeFileSync(target, "# Craft v2\nRule B", "utf8");
      const future = new Date(Date.now() + 5_000);
      utimesSync(target, future, future);

      const second = loadHtmlCraftCoreDirective(dir);
      expect(second).toContain("Rule B");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads play-and-tactile-interaction.md only when prompt asks for games or tactile toys", () => {
    expect(shouldAttachPlayTactileCraft("做一个精品咖啡品牌官网")).toBe(false);
    expect(loadOptionalWebCraftAddons("做一个精品咖啡品牌官网")).toBeUndefined();

    expect(shouldAttachPlayTactileCraft("做一个赛博风扭蛋抽奖小游戏页面")).toBe(true);
    const playAddon = loadOptionalWebCraftAddons("做一个赛博风扭蛋抽奖小游戏页面");
    expect(playAddon).toBeTruthy();
    expect(playAddon).toContain("游玩与强手感操控界面手册");
    expect(playAddon).toContain("不用手画粗糙 SVG 冒充角色或道具");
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
    expect(classifyWebpageTrack("做一个跨境电商 SKU 毛利测算与广告投放台")).toBe("b-side-dashboard");

    const appAddon = loadOptionalWebCraftAddons("做一个弥散柔光个人健康洞察工作台");
    expect(appAddon).toBeTruthy();
    expect(appAddon).toContain("八大应用视觉风格");

    const presetsCss = loadAppComponentPresetsCss();
    expect(presetsCss).toBeTruthy();
    expect(presetsCss).toContain(':root[data-preset="liquid-glass"]');

    const appInst = buildAppGeneratorInstructions("BASE_APP");
    expect(appInst).toContain("光学级去山寨工艺配方");
    expect(appInst).toContain("mask-composite: exclude");
    expect(appInst).toContain(':root[data-preset="liquid-glass"]');
    expect(appInst).toContain(':root[data-preset="soft-aurora"]');
    expect(appInst).not.toContain("HTML 网页写码工艺核心铁律");
  });
});
