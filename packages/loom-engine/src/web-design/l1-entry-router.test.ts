import { describe, expect, it } from "vitest";
import {
  classifyWebEntryChannel,
  isLightPolarityHospitalityDomain,
  resolveWebpageEntryRoute,
  shouldRunWebpageProcessPlanner,
} from "./l1-entry-router.js";

describe("L1 unified webpage entry router", () => {
  it("splits Website (Channel A) vs App UI (Channel B) consistently without false triggers on visual craft adjectives", () => {
    // Website showcase + liquid glass visual adjectives MUST stay Website, never misrouted to App UI
    const liquidGlassSite = classifyWebEntryChannel(
      "做一个极简液态玻璃感的高端护肤品牌官网，弥散柔光风格",
    );
    expect(liquidGlassSite.channel).toBe("website");
    expect(liquidGlassSite.isAppUi).toBe(false);
    expect(liquidGlassSite.legacyTrack).toBe("c-side-showcase");

    // Admin / Workbench -> App UI (b-side-admin)
    const adminApp = classifyWebEntryChannel("做一个电商订单履约与库存调度后台管理系统");
    expect(adminApp.channel).toBe("app-ui");
    expect(adminApp.isAppUi).toBe(true);
    expect(adminApp.legacyTrack).toBe("b-side-admin");

    // Dashboard / Telemetry -> App UI (b-side-dashboard)
    const dashboardApp = classifyWebEntryChannel("做一个集群实时监控仪表盘与观测视图");
    expect(dashboardApp.channel).toBe("app-ui");
    expect(dashboardApp.isAppUi).toBe(true);
    expect(dashboardApp.legacyTrack).toBe("b-side-dashboard");

    // Mobile App -> App UI
    const mobileApp = classifyWebEntryChannel("做一个城市夜骑与耐力训练伴侣 App");
    expect(mobileApp.channel).toBe("app-ui");
    expect(mobileApp.isAppUi).toBe(true);

    // Hospitality light-polarity gate
    expect(isLightPolarityHospitalityDomain("做一个京都手冲咖啡馆官网")).toBe(true);
    expect(isLightPolarityHospitalityDomain("做一个量子计算实验室官网")).toBe(false);
  });

  it("enforces mutually exclusive 4-case priority on Website inputs including Case 3 anti-hijack", () => {
    // Case 1: Edit existing HTML -> never auto-match a new site spec, skip planner
    const editRoute = resolveWebpageEntryRoute({
      prompt: "把首屏按钮文案改成立即预约，间距调松一点",
      hasExistingHtml: true,
      editMode: "auto",
    });
    expect(editRoute.inputCase).toBe("edit-existing");
    expect(editRoute.shouldAutoMatchWebsiteSpec).toBe(false);
    expect(editRoute.shouldFetchLegacyWebRefs).toBe(false);
    expect(editRoute.shouldRunProcessPlanner).toBe(false);

    // Case 2: Explicit spec or external URL -> locked, never auto-match over it
    const explicitRoute = resolveWebpageEntryRoute({
      prompt: "参考 https://example.com 做一个品牌官网",
      hasExplicitDesignSystem: true,
      resolvedDesignSystemDepth: "full",
    });
    expect(explicitRoute.inputCase).toBe("explicit-spec-or-url");
    expect(explicitRoute.shouldAutoMatchWebsiteSpec).toBe(false);
    expect(explicitRoute.shouldFetchLegacyWebRefs).toBe(false);

    // Case 3: User uploaded reference image(s) without explicit DS -> ANTI-HIJACK!
    // Must NEVER auto-match an unrelated official Design System that overrides the user's image.
    const userImgRoute = resolveWebpageEntryRoute({
      prompt: "照着我上传的这张图风格做一个陶瓷品牌官网",
      hasUserReferenceImages: true,
    });
    expect(userImgRoute.inputCase).toBe("user-reference-image");
    expect(userImgRoute.shouldAutoMatchWebsiteSpec).toBe(false);
    expect(userImgRoute.shouldFetchLegacyWebRefs).toBe(false);

    // Case 4: Open-text website build -> auto-match via L2; Route A full skips legacy screenshots
    const openTextVisual = resolveWebpageEntryRoute({
      prompt: "做一个独立制表工坊官网",
    });
    expect(openTextVisual.inputCase).toBe("open-text");
    expect(openTextVisual.shouldAutoMatchWebsiteSpec).toBe(true);
    expect(openTextVisual.shouldFetchLegacyWebRefs).toBe(true);
    expect(openTextVisual.granularity).toBe("site");

    const openTextFull = resolveWebpageEntryRoute({
      prompt: "做一个独立制表工坊官网",
      resolvedDesignSystemDepth: "full",
    });
    expect(openTextFull.shouldFetchLegacyWebRefs).toBe(false);
    expect(openTextFull.shouldRunProcessPlanner).toBe(false);

    // Section granularity detection
    const sectionRoute = resolveWebpageEntryRoute({
      prompt: "给我加一个价格表区块，延续当前风格",
    });
    expect(sectionRoute.granularity).toBe("section");
  });

  it("isolates App UI from website design system auto-matching", () => {
    const appRoute = resolveWebpageEntryRoute({
      prompt: "做一个跨平台播客剪辑协作台工作区",
    });
    expect(appRoute.channel).toBe("app-ui");
    expect(appRoute.shouldAutoMatchWebsiteSpec).toBe(false);
    expect(appRoute.shouldFetchLegacyWebRefs).toBe(false);
  });

  it("applies the 3-condition whitelist to skip the 45-95s process planner on 90% of routine builds", () => {
    // Default routine website build -> SKIP (0ms)
    expect(
      shouldRunWebpageProcessPlanner({
        prompt: "做一个京都手冲咖啡馆品牌官网",
      }).shouldRun,
    ).toBe(false);

    // Route A full spec -> SKIP (0ms)
    expect(
      shouldRunWebpageProcessPlanner({
        prompt: "做一个建筑事务所官网",
        resolvedDesignSystemDepth: "full",
      }).shouldRun,
    ).toBe(false);

    // Whitelist 1: Pause-after-plan mode -> RUN
    expect(
      shouldRunWebpageProcessPlanner({
        prompt: "做一个建筑事务所官网",
        requirePlanForPause: true,
        resolvedDesignSystemDepth: "full",
      }).shouldRun,
    ).toBe(true);

    // Whitelist 2: User edited upstream process cards -> RUN
    expect(
      shouldRunWebpageProcessPlanner({
        prompt: "按改过的规范重新生成",
        hasUserModifiedUpstreamProcess: true,
      }).shouldRun,
    ).toBe(true);

    // Whitelist 3: Explicit request for process/blueprint cards -> RUN
    expect(
      shouldRunWebpageProcessPlanner({
        prompt: "先出方案和蓝图再生成这个品牌官网",
      }).shouldRun,
    ).toBe(true);
  });
});
