import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_INSPIRATION_CATEGORIES,
  normalizeUiInspirationItem,
  WebInspirationService,
} from "./web-inspiration-service";

function makeItem(overrides: { id: string } & Record<string, unknown>): WebInspirationItem {
  const item = {
    title: "Sample Screen",
    description: "",
    scope: "module",
    platform: "web",
    webScope: "b-end",
    carrier: "screenshot",
    liveUrl: "https://example.com",
    category: "仪表盘工作台",
    styles: ["极简克制"],
    tags: [],
    sourceId: "appinspo",
    sourceName: "AppInspo",
    fetchedAt: 1796299200000,
    ...overrides,
  };
  return item as unknown as WebInspirationItem;
}

describe("WebInspirationService App taxonomy & relocations", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("relocates mobile dashboards and website marketing strays and normalizes App categories idempotently", () => {
    const mobileCurated = makeItem({
      id: "mob-curated",
      title: "浅色移动端健康指标概览界面",
      sourceId: "pinterest-curated-dataviz",
      imageWidth: 775,
      imageHeight: 1702,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "green",
        domain: ["health"],
        style: ["minimal"],
        density: "comfortable",
        surfaceScope: "section-module",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "bento",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    const normMob = normalizeUiInspirationItem(mobileCurated);
    expect(normMob.platform).toBe("mobile");
    expect(normMob.webScope).toBeUndefined();
    expect(normMob.category).toBe("健康教育");
    expect(normalizeUiInspirationItem(normMob)).toEqual(normMob);

    const marketingStray = makeItem({
      id: "pricing-stray",
      title: "Pricing — Free, Pro and Max plans",
      sourceId: "saasui",
      category: "设置与账单",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "blue",
        domain: ["saas"],
        style: ["minimal"],
        density: "comfortable",
        surfaceScope: "section-module",
        pageType: "pricing",
        heroMedium: "typography-led",
        layout: "centered",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    const normStray = normalizeUiInspirationItem(marketingStray);
    expect(normStray.platform).toBe("web");
    expect(normStray.webScope).toBe("section");
    expect(normStray.category).toBe("定价页");

    const desktopApp = makeItem({
      id: "desk-ai",
      title: "Claude Agent Workspace",
      sourceId: "appinspo",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "orange",
        domain: ["ai"],
        style: ["minimal"],
        density: "comfortable",
        surfaceScope: "desktop-full",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "workspace",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    const normDesk = normalizeUiInspirationItem(desktopApp);
    expect(normDesk.platform).toBe("web");
    expect(normDesk.webScope).toBe("b-end");
    expect(APP_INSPIRATION_CATEGORIES).toContain(normDesk.category);
    expect(normDesk.category).toBe("AI 智能");
  });

  it("filters web/app inspiration by colorHue and serves 8 App categories", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odb-web-insp-"));
    tempDirs.push(dir);
    const jsonPath = path.join(dir, "web-inspiration.json");
    const blueApp = makeItem({
      id: "blue-app",
      title: "Linear Task Board",
      platform: "web",
      webScope: "b-end",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "blue",
        domain: ["saas"],
        style: ["precision"],
        density: "compact",
        surfaceScope: "desktop-full",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "workspace",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    const greenApp = makeItem({
      id: "green-app",
      title: "Robinhood Crypto Wallet",
      platform: "mobile",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "green",
        domain: ["fintech"],
        style: ["minimal"],
        density: "comfortable",
        surfaceScope: "mobile-ui",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "workspace",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    const sectionItem = makeItem({
      id: "swiss-sec",
      title: "Hero Section · Swiss Modular",
      platform: "web",
      webScope: "section",
      category: "Hero 首屏",
      styles: ["极简克制"],
      sourceId: "supahero",
      sourceName: "Supahero",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "neutral",
        domain: ["saas"],
        style: ["swiss-grid"],
        density: "airy",
        surfaceScope: "section-module",
        pageType: "landing",
        heroMedium: "typography-led",
        layout: "centered",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
      },
    });
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        items: [blueApp, greenApp, sectionItem],
        sourceStatus: {},
      }),
      "utf8",
    );

    const service = new WebInspirationService(dir);
    const blueOnly = service.search({ platform: "web", webScope: "b-end", colorHue: "blue" });
    expect(blueOnly.total).toBe(1);
    expect(blueOnly.items[0]?.id).toBe("blue-app");
    expect((blueOnly.categories ?? []).map((c) => c.value)).toEqual(["效率协作"]);

    const mobileRes = service.search({ platform: "mobile", colorHue: "green" });
    expect(mobileRes.total).toBe(1);
    expect(mobileRes.items[0]?.id).toBe("green-app");
    expect((mobileRes.categories ?? []).map((c) => c.value)).toEqual(["金融理财"]);

    const swissSecRes = service.search({
      platform: "web",
      webScope: "section",
      style: "swiss-grid",
    });
    expect(swissSecRes.total).toBe(1);
    expect(swissSecRes.items[0]?.id).toBe("swiss-sec");
  });

  it("recalls English-titled AI dashboards and charts when searching Chinese morphology keywords under AI 智能", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odb-web-insp-morph-"));
    tempDirs.push(dir);
    const jsonPath = path.join(dir, "web-inspiration.json");

    const aiDashboard = makeItem({
      id: "ai-dash-en",
      title: "Perplexity Analytics Workspace",
      description: "Token usage analytics charts and usage ledger rows for AI agents",
      platform: "web",
      webScope: "b-end",
      category: "仪表盘工作台",
      tags: ["ai"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "blue",
        domain: ["ai", "saas"],
        style: ["minimal"],
        density: "compact",
        surfaceScope: "desktop-full",
        pageType: "workspace",
        heroMedium: "data-viz",
        layout: "workspace",
        surfaceCraft: "hairline-grid",
        fontStyle: "sans",
      },
    });
    const aiTableLiteral = makeItem({
      id: "ai-table-literal",
      title: "AI 提示词数据表格",
      platform: "web",
      webScope: "b-end",
      category: "数据表格",
      tags: ["ai"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "neutral",
        domain: ["ai"],
        style: ["minimal"],
        density: "compact",
        surfaceScope: "desktop-full",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "workspace",
        surfaceCraft: "hairline-grid",
        fontStyle: "sans",
      },
    });
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        items: [aiDashboard, aiTableLiteral],
        sourceStatus: {},
      }),
      "utf8",
    );

    const service = new WebInspirationService(dir);
    for (const q of ["仪表盘", "可视化", "数据表格"]) {
      const strictRes = service.search({
        platform: "web",
        webScope: "b-end",
        category: "AI 智能",
        q,
      });
      const divRes = service.search(
        {
          platform: "web",
          webScope: "b-end",
          category: "AI 智能",
          q,
        },
        { diversify: true },
      );
      expect(
        strictRes.items.map((x) => x.id),
        `q=${q} non-diversify`,
      ).toContain("ai-dash-en");
      expect(
        divRes.items.map((x) => x.id),
        `q=${q} diversify`,
      ).toContain("ai-dash-en");
    }
  });

  it("filters and recalls curated App items by appStyle, viewType, components, and preserves desktop auth-paywall scope", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odb-web-insp-app3l-"));
    tempDirs.push(dir);
    const jsonPath = path.join(dir, "web-inspiration.json");

    const auroraDash = makeItem({
      id: "curated-app-5k:app_aurora_1",
      sourceId: "curated-app-5k-pinterest",
      title: "SaaS 团队指标控制台",
      platform: "web",
      webScope: "b-end",
      category: "商业数据",
      styles: ["弥散柔光"],
      tags: ["仪表盘总览", "弥散柔光", "指标卡/KPI"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "purple",
        domain: ["saas", "dev-tech"],
        style: ["minimal", "glass-3d"],
        density: "comfortable",
        aestheticScore: 9,
        surfaceScope: "section-module",
        pageType: "workspace",
        heroMedium: "data-viz",
        layout: "bento",
        surfaceCraft: "glow-gradient",
        fontStyle: "sans",
        appStyle: "soft-aurora",
        viewType: "dashboard-overview",
        components: ["指标卡/KPI", "侧边栏导航"],
        visualSummary: "柔和浅紫弥散渐变衬托悬浮白卡 KPI 仪表盘界面。",
      },
    });

    const glassDrawer = makeItem({
      id: "curated-app-5k:app_glass_1",
      sourceId: "curated-app-5k-nicelydone",
      title: "任务属性配置工作区",
      platform: "web",
      webScope: "b-end",
      category: "效率协作",
      styles: ["液态玻璃"],
      tags: ["表单设置抽屉", "液态玻璃", "右侧详情抽屉"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "blue",
        domain: ["saas"],
        style: ["glass-3d"],
        density: "comfortable",
        aestheticScore: 8,
        surfaceScope: "section-module",
        pageType: "workspace",
        heroMedium: "product-ui",
        layout: "workspace",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "settings-form",
        components: ["右侧详情抽屉", "分步表单/开关组"],
        visualSummary: "深蓝半透明磨砂玻璃右侧属性抽屉配开关控制组。",
      },
    });

    const tactilePlayer = makeItem({
      id: "curated-app-5k:app_tactile_1",
      sourceId: "curated-app-5k-screensdesign",
      title: "黑胶播客音频界面",
      platform: "mobile",
      webScope: undefined,
      category: "社交影音",
      styles: ["轻拟物"],
      tags: ["媒体播放沉浸", "轻拟物", "音视频播放器"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "neutral",
        domain: ["media"],
        style: ["organic"],
        density: "airy",
        aestheticScore: 9,
        surfaceScope: "mobile-ui",
        pageType: "workspace",
        heroMedium: "video-interactive",
        layout: "workspace",
        surfaceCraft: "soft-shadow",
        fontStyle: "sans",
        appStyle: "tactile-skeuo",
        viewType: "media-stage",
        components: ["音视频播放器"],
        visualSummary: "实体旋钮与细腻内阴影打造的白金质感移动音乐播放器。",
      },
    });

    const desktopPaywall = makeItem({
      id: "curated-app-5k:app_paywall_1",
      sourceId: "curated-app-5k-pinterest",
      title: "桌面应用订阅方案升级弹窗",
      platform: "web",
      webScope: "b-end",
      category: "效率协作",
      styles: ["极简主义"],
      tags: ["登录引导定价", "极简主义", "模态弹窗"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "light",
        colorHue: "neutral",
        domain: ["saas"],
        style: ["minimal"],
        density: "airy",
        aestheticScore: 8,
        surfaceScope: "section-module",
        pageType: "auth-onboarding",
        heroMedium: "product-ui",
        layout: "centered",
        surfaceCraft: "flat-open",
        fontStyle: "sans",
        appStyle: "minimalism",
        viewType: "auth-paywall",
        components: ["模态弹窗"],
        visualSummary: "桌面效率应用内的居中极简付费订阅对比弹窗。",
      },
    });

    const normPaywall = normalizeUiInspirationItem(desktopPaywall);
    expect(normPaywall.platform).toBe("web");
    expect(normPaywall.webScope).toBe("b-end");

    fs.writeFileSync(
      jsonPath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        items: [auroraDash, glassDrawer, tactilePlayer, desktopPaywall],
        sourceStatus: {},
      }),
      "utf8",
    );

    const service = new WebInspirationService(dir);

    const desktopRes = service.search({ platform: "web", webScope: "b-end" });
    expect(desktopRes.total).toBe(3);
    expect(desktopRes.styles).toEqual([
      { value: "minimalism", label: "极简主义", count: 1 },
      { value: "liquid-glass", label: "液态玻璃", count: 1 },
      { value: "soft-aurora", label: "弥散柔光", count: 1 },
    ]);

    const glassOnly = service.search({ platform: "web", webScope: "b-end", style: "liquid-glass" });
    expect(glassOnly.items.map((x) => x.id)).toEqual(["curated-app-5k:app_glass_1"]);

    const tactileMobile = service.search({ platform: "mobile", style: "tactile-skeuo" });
    expect(tactileMobile.items.map((x) => x.id)).toEqual(["curated-app-5k:app_tactile_1"]);

    expect(
      service.search({ platform: "web", webScope: "b-end", q: "弥散柔光 仪表盘" }).items[0]?.id,
    ).toBe("curated-app-5k:app_aurora_1");
    expect(
      service.search({ platform: "web", webScope: "b-end", q: "液态玻璃 抽屉" }).items[0]?.id,
    ).toBe("curated-app-5k:app_glass_1");
    expect(service.search({ platform: "mobile", q: "轻拟物 播放器" }).items[0]?.id).toBe(
      "curated-app-5k:app_tactile_1",
    );
  });

  it("filters out wide landscape mockups for default portrait mobile searches when portrait items exist", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-insp-mobile-aspect-"));
    tempDirs.push(dir);
    const jsonPath = path.join(dir, "web-inspiration.json");

    const landscapeVideo = makeItem({
      id: "curated-app-5k:mobile_landscape_video",
      sourceId: "curated-app-5k-pinterest",
      title: "横屏视频播放浮层",
      platform: "mobile",
      scope: "module",
      category: "社交影音",
      imageWidth: 1200,
      imageHeight: 700,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "blue",
        domain: ["media"],
        style: ["glass-3d"],
        density: "airy",
        aestheticScore: 9,
        surfaceScope: "mobile-ui",
        pageType: "media-entertainment",
        heroMedium: "photography",
        layout: "full-bleed",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "media-stage",
        components: ["媒体播放器"],
        visualSummary: "横屏视频播放器界面。",
      },
    });
    const portraitAudio1 = makeItem({
      id: "curated-app-5k:mobile_portrait_audio_1",
      sourceId: "curated-app-5k-pinterest",
      title: "竖屏空间冥想播放器",
      platform: "mobile",
      scope: "module",
      category: "社交影音",
      imageWidth: 800,
      imageHeight: 1350,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "neutral",
        domain: ["media"],
        style: ["glass-3d"],
        density: "airy",
        aestheticScore: 9,
        surfaceScope: "mobile-ui",
        pageType: "media-entertainment",
        heroMedium: "photography",
        layout: "full-bleed",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "media-stage",
        components: ["媒体播放器"],
        visualSummary: "竖屏全屏摄影配液态玻璃控制钮的音乐播放器。",
      },
    });
    const portraitAudio2 = makeItem({
      id: "curated-app-5k:mobile_portrait_audio_2",
      sourceId: "curated-app-5k-pinterest",
      title: "竖屏播客声景页",
      platform: "mobile",
      scope: "module",
      category: "社交影音",
      imageWidth: 780,
      imageHeight: 1400,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "blue",
        domain: ["media"],
        style: ["glass-3d"],
        density: "airy",
        aestheticScore: 8,
        surfaceScope: "mobile-ui",
        pageType: "media-entertainment",
        heroMedium: "photography",
        layout: "full-bleed",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "media-stage",
        components: ["媒体播放器"],
        visualSummary: "竖屏播客声景页。",
      },
    });
    const portraitAudio3 = makeItem({
      id: "curated-app-5k:mobile_portrait_audio_3",
      sourceId: "curated-app-5k-pinterest",
      title: "竖屏睡眠助眠音频页",
      platform: "mobile",
      scope: "module",
      category: "社交影音",
      imageWidth: 750,
      imageHeight: 1334,
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        tone: "dark",
        colorHue: "purple",
        domain: ["media"],
        style: ["glass-3d"],
        density: "airy",
        aestheticScore: 8,
        surfaceScope: "mobile-ui",
        pageType: "media-entertainment",
        heroMedium: "photography",
        layout: "full-bleed",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "media-stage",
        components: ["媒体播放器"],
        visualSummary: "竖屏睡眠助眠音频播放页。",
      },
    });

    fs.writeFileSync(
      jsonPath,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        items: [landscapeVideo, portraitAudio1, portraitAudio2, portraitAudio3],
        sourceStatus: {},
      }),
      "utf8",
    );

    const service = new WebInspirationService(dir);
    const res = service.search(
      { platform: "mobile", appStyle: "liquid-glass", viewType: "media-stage", limit: 3 },
      { triggerAutoRefresh: false, diversify: true },
    );
    expect(res.items.map((x) => x.id)).not.toContain("curated-app-5k:mobile_landscape_video");
    expect(res.items[0]?.id).toMatch(/^curated-app-5k:mobile_portrait_audio_/);
  });
});
