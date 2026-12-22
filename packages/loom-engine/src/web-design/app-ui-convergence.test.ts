import type { WebAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { describe, expect, it, vi } from "vitest";
import {
  APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS,
  auditAppUiStaticSignals,
  buildOnDemandAppComponentBundle,
  detectAppViewport,
  orchestrateWebpageL3,
  resolveWebpageEntryRoute,
  retrieveTopAppReference,
  retrieveTopAppReferenceAsync,
  selectNeededAppComponents,
} from "./index.js";

function makeWebTax(overrides: Partial<WebAssetTaxonomy>): WebAssetTaxonomy {
  return {
    taxonomyVersion: 1,
    kind: "web",
    tone: "dark",
    colorHue: "neutral",
    domain: ["media"],
    style: ["glass-3d"],
    density: "comfortable",
    aestheticScore: 9,
    surfaceScope: "mobile-ui",
    pageType: "workspace",
    heroMedium: "product-ui",
    layout: "workspace",
    surfaceCraft: "frosted-glass",
    fontStyle: "sans",
    visualKeywords: [],
    visualSummary: "",
    ...overrides,
  };
}

function makeAppItem(
  overrides: Partial<WebInspirationItem> & { readonly id: string; readonly title: string },
): WebInspirationItem {
  return {
    description: overrides.title,
    thumbnailUrl: "https://example.com/thumb.webp",
    scope: "module",
    platform: "web",
    webScope: "b-end",
    tone: "light",
    carrier: "screenshot",
    category: "效率协作",
    styles: ["极简克制"],
    tags: [],
    sourceId: "curated-app-5k-pinterest",
    sourceName: "App 精选",
    fetchedAt: Date.now(),
    ...overrides,
  };
}

describe("Unified L1–L5 App UI Convergence", () => {
  it("L1 detects desktop vs mobile viewport as single source of truth and guards against hijacking", () => {
    expect(detectAppViewport("做一个液态玻璃移动端冥想播放器 App")).toBe("mobile");
    expect(detectAppViewport("做一个桌面端财务风控审批后台")).toBe("desktop");
    expect(detectAppViewport("做一个桌面端 App 剪辑台")).toBe("desktop");

    const openMobile = resolveWebpageEntryRoute({
      prompt: "做一个暗黑液态玻璃手机端冥想播放器 App",
    });
    expect(openMobile.channel).toBe("app-ui");
    expect(openMobile.appViewport).toBe("mobile");
    expect(openMobile.shouldAutoMatchWebsiteSpec).toBe(false);
    expect(openMobile.shouldAutoMatchAppRef).toBe(true);
    expect(openMobile.shouldRunProcessPlanner).toBe(false);
    expect(openMobile.appSearchHints?.viewType).toBe("media-stage");
    expect(openMobile.appSearchHints?.appStyle).toBe("liquid-glass");
    expect(openMobile.appSearchHints?.tone).toBe("dark");

    // User-uploaded reference image or local edit MUST NOT trigger auto App ref search
    const userImgMobile = resolveWebpageEntryRoute({
      prompt: "照这张参考图做一个手机端播放器 App",
      hasUserReferenceImages: true,
    });
    expect(userImgMobile.shouldAutoMatchAppRef).toBe(false);

    const localEdit = resolveWebpageEntryRoute({
      prompt: "把筛选栏改成暗色",
      hasExistingHtml: true,
    });
    expect(localEdit.shouldAutoMatchAppRef).toBe(false);
  });

  it("L2 enforces viewport lock, rejects landscape mobile & <=7pt legacy items, and aligns bound DESIGN.md tone", () => {
    const mockCatalog: WebInspirationItem[] = [
      // Landscape misfiled in mobile -> MUST be rejected
      makeAppItem({
        id: "curated-app-5k:mob_wide",
        title: "横屏视频播放缩略图",
        platform: "mobile",
        webScope: undefined,
        imageWidth: 1600,
        imageHeight: 900,
        taxonomy: makeWebTax({
          tone: "dark",
          aestheticScore: 9,
          appStyle: "liquid-glass",
          viewType: "media-stage",
          visualSummary: "横屏视频封面",
        }),
      }),
      // Low-score 7pt legacy item -> MUST be rejected
      makeAppItem({
        id: "legacy:mob_7pt",
        title: "冥想播放器低分图",
        sourceId: "60fps",
        platform: "mobile",
        webScope: undefined,
        imageWidth: 390,
        imageHeight: 844,
        taxonomy: makeWebTax({
          tone: "dark",
          aestheticScore: 7,
          visualSummary: "老图",
        }),
      }),
      // Crisp 9pt curated portrait mobile dark glass player -> MUST WIN!
      makeAppItem({
        id: "curated-app-5k:mob_glass_dark",
        title: "深色液态玻璃冥想音频播放器",
        platform: "mobile",
        webScope: undefined,
        tone: "dark",
        imageWidth: 780,
        imageHeight: 1688,
        taxonomy: makeWebTax({
          tone: "dark",
          aestheticScore: 9,
          appStyle: "liquid-glass",
          viewType: "media-stage",
          components: ["播放器控制坞", "悬浮玻璃圆钮"],
          visualSummary: "深蓝夜空氛围摄影叠加透明折射玻璃控制圆钮与波形进度条",
        }),
      }),
      // Crisp 9pt curated portrait mobile light player
      makeAppItem({
        id: "curated-app-5k:mob_glass_light",
        title: "浅色极简播客音频播放器",
        platform: "mobile",
        webScope: undefined,
        tone: "light",
        imageWidth: 780,
        imageHeight: 1688,
        taxonomy: makeWebTax({
          tone: "light",
          aestheticScore: 9,
          appStyle: "liquid-glass",
          viewType: "media-stage",
          components: ["播放器控制坞"],
          visualSummary: "浅色晨雾背景播客播放界面",
        }),
      }),
    ];

    const darkHit = retrieveTopAppReference({
      prompt: "做一个移动端音频播放器 App",
      designSystemMarkdown: ":root { --surface-base: #0A0B0E; --ink-primary: #F5F5F7; }",
      catalogItems: mockCatalog,
    });
    expect(darkHit?.id).toBe("curated-app-5k:mob_glass_dark");
    expect(darkHit?.viewport).toBe("mobile");

    const lightHit = retrieveTopAppReference({
      prompt: "做一个移动端音频播放器 App",
      designSystemMarkdown: ":root { --surface-base: #FAF9F6; --ink-primary: #141414; }",
      catalogItems: mockCatalog,
    });
    expect(lightHit?.id).toBe("curated-app-5k:mob_glass_light");
  });

  it("L3 bridges unified DESIGN.md tokens into uncapped on-demand primitives and gates imagery cleanly", () => {
    expect(APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS).toContain("--surface-base");
    expect(APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS).toContain("--ds-background");
    expect(APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS).toContain("--surface-accent");
    expect(APP_DESIGN_SYSTEM_TOKEN_BRIDGE_CSS).toContain("--ds-primary");

    // Complex enterprise admin workbench gets ALL needed components (uncapped > 6!)
    const adminComponents = selectNeededAppComponents({
      prompt:
        "企业级订单表格管理后台，带筛选搜索、多选批量栏、状态标签、右侧详情抽屉、删除确认弹窗与偏好表单设置",
      viewport: "desktop",
      viewType: "table-list",
    });
    expect(adminComponents.length).toBeGreaterThan(8);
    expect(adminComponents).toContain("DataTable");
    expect(adminComponents).toContain("BulkActionBar");
    expect(adminComponents).toContain("SlideOverDrawer");
    expect(adminComponents).toContain("ConfirmModal");
    expect(adminComponents).toContain("FormSection");

    const bundle = buildOnDemandAppComponentBundle({
      prompt: "企业级订单表格管理后台",
      viewport: "desktop",
      viewType: "table-list",
      hasBoundDesignSystem: true,
    });
    expect(bundle.css).toContain("--surface-base");
    expect(bundle.css).toContain('[data-component="DataTable"]');
    expect(bundle.promptBlock).toContain("已绑定统一 DESIGN.md");

    // L3 gates L4 imagery: pure data console -> 0 AI image gen; visual/mobile player -> imagery enabled
    const adminL3 = orchestrateWebpageL3({
      title: "财务对账台",
      prompt: "企业级财务对账与审批表格控制台",
      isAppUi: true,
      appViewport: "desktop",
      mediaCapabilities: { hasImage: true, hasVideo: false, hasNativeTransparent: false },
    });
    expect(adminL3.route).toBe("app-ui");
    expect(adminL3.appNeedsGeneratedImages).toBe(false);
    expect(adminL3.allowFallbackTokens).toBe(false);
    expect(adminL3.qaProfile.isAppUi).toBe(true);
    expect(adminL3.qaProfile.appViewport).toBe("desktop");

    const playerL3 = orchestrateWebpageL3({
      title: "CalmWave",
      prompt: "移动端液态玻璃冥想音频播放器 App",
      isAppUi: true,
      appViewport: "mobile",
      mediaCapabilities: { hasImage: true, hasVideo: false, hasNativeTransparent: false },
    });
    expect(playerL3.route).toBe("app-ui");
    expect(playerL3.appNeedsGeneratedImages).toBe(true);
    expect(playerL3.enabledSkills).toContain("optical-craft");
    expect(playerL3.qaProfile.appViewport).toBe("mobile");
  });

  it("L5 App hard probes catch unhydrated script icons, native <select>, missing surface attr, and dead static apps", () => {
    const buggyHtml = `<!doctype html>
<html lang="zh-CN">
<head><style>body{margin:0;padding:16px;}</style></head>
<body>
  <main>${"业务数据卡片内容 ".repeat(140)}<select><option>全部</option></select></main>
  <script>
    const row = '<tr><td><i data-loom-icon="lucide:check"></i></td></tr>';
    document.body.insertAdjacentHTML('beforeend', row);
  </script>
</body>
</html>`;

    const issues = auditAppUiStaticSignals(buggyHtml, { isAppUi: true, isMobileApp: false });
    const codes = new Set(issues.map((i) => i.code));
    expect(codes.has("app-missing-surface-attr")).toBe(true);
    expect(codes.has("app-script-unhydrated-icon")).toBe(true);
    expect(codes.has("app-native-select-chrome")).toBe(true);
    expect(codes.has("app-dead-interaction")).toBe(true);

    const cleanHtml = `<!doctype html>
<html lang="zh-CN" data-ui-surface="software-app" data-density="compact">
<body>
  <template id="ico-check"><svg viewBox="0 0 24 24"></svg></template>
  <button id="btn">筛选</button>
  <script>
    document.getElementById('btn').addEventListener('click', () => {
      const icon = document.getElementById('ico-check').innerHTML;
      console.log(icon);
    });
  </script>
</body>
</html>`;
    expect(auditAppUiStaticSignals(cleanHtml, { isAppUi: true })).toHaveLength(0);
  });

  it("L2 async App UI retriever calls cloud first with cleaned query & viewport lock, falls back on timeout, and ranks relevance above fixed bonuses", async () => {
    const cloudSearchSpy = vi.fn(async (_channel, input) => {
      expect(input.platform).toBe("web");
      expect(input.webScope).toBe("b-end");
      expect(input.q).toContain("财务风控审批");
      expect(input.q).not.toContain("帮我做一个");
      return {
        items: [
          makeAppItem({
            id: "curated-app-5k:cloud_finance",
            title: "企业财务风控审批工作台",
            platform: "web",
            webScope: "b-end",
            tone: "light",
            taxonomy: makeWebTax({
              tone: "light",
              aestheticScore: 9,
              viewType: "table-list",
              visualSummary: "财务风控审批与多级对账表格",
            }),
          }),
        ],
        total: 1,
        facets: { categories: [], styles: [], tones: [] },
      };
    });

    const cloudHit = await retrieveTopAppReferenceAsync({
      prompt: "帮我做一个高级感的桌面端财务风控审批后台",
      cloudClient: {
        isConfigured: () => true,
        searchChannel: cloudSearchSpy as never,
      },
    });
    expect(cloudHit?.id).toBe("curated-app-5k:cloud_finance");
    expect(cloudHit?.source).toBe("cloud");
    expect(cloudSearchSpy).toHaveBeenCalled();

    // Timeout fallback to local catalog + semantic relevance beats irrelevant 9pt curated item
    const localFallbackCatalog: WebInspirationItem[] = [
      makeAppItem({
        id: "curated-app-5k:irrelevant_fitness",
        title: "健身打卡日历表格",
        platform: "web",
        webScope: "b-end",
        tone: "light",
        taxonomy: makeWebTax({ tone: "light", aestheticScore: 9, viewType: "table-list" }),
      }),
      makeAppItem({
        id: "verified:finance_8pt",
        title: "企业财务风控审批发票对账后台",
        sourceId: "verified-b-end",
        platform: "web",
        webScope: "b-end",
        tone: "light",
        tags: ["财务", "风控", "审批", "发票"],
        taxonomy: makeWebTax({
          tone: "light",
          aestheticScore: 8,
          viewType: "table-list",
          components: ["审批流抽屉", "风控对账表"],
        }),
      }),
    ];

    const fallbackHit = await retrieveTopAppReferenceAsync({
      prompt: "桌面端企业财务风控审批发票对账后台",
      catalogItems: localFallbackCatalog,
      timeoutMs: 40,
      cloudClient: {
        isConfigured: () => true,
        searchChannel: (() => new Promise(() => {})) as never,
      },
    });
    expect(fallbackHit?.source).toBe("local");
    expect(fallbackHit?.id).toBe("verified:finance_8pt");
  });

  it("routes iPhone and mobile App page phrasing to mobile app-ui instead of website", () => {
    const route = resolveWebpageEntryRoute({
      prompt: "设计一个 iPhone 移动端每日健身运动打卡与步数统计 App 页面",
    });
    expect(route.channel).toBe("app-ui");
    expect(route.isAppUi).toBe(true);
    expect(route.appViewport).toBe("mobile");
    expect(route.shouldAutoMatchAppRef).toBe(true);
    expect(route.shouldAutoMatchWebsiteSpec).toBe(false);
  });
});
