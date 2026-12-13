import { describe, expect, it } from "vitest";
import { inferWebSearchTrackDefaults } from "./web-track-routing.js";

describe("inferWebSearchTrackDefaults (scene-to-track isolation)", () => {
  it("defaults new website & landing page queries strictly to desktop full-site", () => {
    const res = inferWebSearchTrackDefaults({
      queryText: "手冲咖啡品牌官网 editorial minimal warm paper",
    });
    expect(res.platform).toBe("web");
    expect(res.webScope).toBe("full-site");
    expect(res.scope).toBe("full-site");
    expect(res.inferred).toBe(true);
  });

  it("routes mobile app / H5 queries to the mobile track", () => {
    const res = inferWebSearchTrackDefaults({
      queryText: "健身 App 界面设计 iOS dark minimal",
    });
    expect(res.platform).toBe("mobile");
    expect(res.webScope).toBeUndefined();
    expect(res.inferred).toBe(true);
  });

  it("routes B-end dashboard & admin queries to b-end track", () => {
    const res = inferWebSearchTrackDefaults({
      queryText: "SaaS 订单管理后台 仪表盘 data table",
    });
    expect(res.platform).toBe("web");
    expect(res.webScope).toBe("b-end");
    expect(res.inferred).toBe(true);
  });

  it("routes isolated block/component queries to section module track unless full-site is requested", () => {
    const sectionOnly = inferWebSearchTrackDefaults({
      queryText: "极简定价表 pricing table dark bento",
    });
    expect(sectionOnly.platform).toBe("web");
    expect(sectionOnly.webScope).toBe("section");
    expect(sectionOnly.scope).toBe("module");

    const fullSiteWithPricing = inferWebSearchTrackDefaults({
      queryText: "SaaS 官网首页 包含定价表 minimal landing page",
    });
    expect(fullSiteWithPricing.webScope).toBe("full-site");
    expect(fullSiteWithPricing.scope).toBe("full-site");
  });

  it("never overrides explicit caller filters", () => {
    const explicit = inferWebSearchTrackDefaults({
      queryText: "手冲咖啡官网",
      webScope: "section",
      platform: "web",
    });
    expect(explicit.inferred).toBe(false);
    expect(explicit.webScope).toBe("section");
    expect(explicit.platform).toBe("web");
  });

  it("routes modern software/app prompts and appStyle/viewType facets to b-end desktop track", () => {
    const soft = inferWebSearchTrackDefaults({
      queryText: "液态玻璃 AI 副驾工作区",
    });
    expect(soft.platform).toBe("web");
    expect(soft.webScope).toBe("b-end");

    const facetOnly = inferWebSearchTrackDefaults({
      queryText: "health insights",
      appStyle: "soft-aurora",
      viewType: "dashboard-overview",
    });
    expect(facetOnly.platform).toBe("web");
    expect(facetOnly.webScope).toBe("b-end");
    expect(facetOnly.reason).toBe("app-ui-facet-intent");
  });
});
