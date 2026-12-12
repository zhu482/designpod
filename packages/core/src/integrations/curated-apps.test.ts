import { expectLinearTime } from "@opendesignbot/contracts/test-timing";
import { describe, expect, it } from "vitest";
import {
  CURATED_APP_CATALOG,
  extractUrlsFromText,
  findCuratedApp,
  getActiveCuratedAppCatalog,
  hostnameMatchesDomain,
  matchCuratedAppsByMentions,
  matchCuratedAppsByUrls,
  normalizeCuratedEndpoint,
  searchCuratedApps,
  setRuntimeCuratedAppCatalog,
} from "./curated-apps.js";

describe("curated-apps catalog & matching", () => {
  it("contains domestic and overseas apps with stripe and sentry demoted", () => {
    const ids = new Set(CURATED_APP_CATALOG.map((entry) => entry.id));
    expect(ids.size).toBe(48);
    expect(ids.has("figma")).toBe(true);
    expect(ids.has("figma-desktop")).toBe(true);
    expect(ids.has("google-stitch")).toBe(true);
    expect(ids.has("google-drive")).toBe(true);
    expect(ids.has("google-docs")).toBe(true);
    expect(ids.has("google-sheets")).toBe(true);
    expect(ids.has("google-slides")).toBe(true);
    expect(ids.has("gmail")).toBe(true);
    expect(ids.has("google-calendar")).toBe(true);
    expect(ids.has("lottiefiles")).toBe(true);
    expect(ids.has("21st-dev")).toBe(true);
    expect(ids.has("storybook")).toBe(true);
    expect(ids.has("blender")).toBe(true);
    expect(ids.has("unsplash")).toBe(true);
    expect(ids.has("wecom")).toBe(true);
    expect(ids.has("intercom")).toBe(true);
    expect(ids.has("discord")).toBe(true);
    expect(ids.has("youtube")).toBe(true);
    expect(ids.has("tavily")).toBe(true);
    expect(ids.has("asana")).toBe(true);
    expect(ids.has("hubspot")).toBe(true);
    expect(ids.has("feishu")).toBe(true);
    expect(ids.has("dingtalk")).toBe(true);
    expect(ids.has("mastergo")).toBe(true);
    expect(ids.has("pixso")).toBe(true);
    expect(ids.has("lanhu")).toBe(true);
    expect(ids.has("tencent-docs")).toBe(true);
    expect(ids.has("yuque")).toBe(true);
    expect(ids.has("mobbin")).toBe(true);
    expect(ids.has("miro")).toBe(true);
    expect(ids.has("slack")).toBe(true);
    expect(ids.has("firecrawl")).toBe(true);
    expect(ids.has("playwright")).toBe(true);
    expect(ids.has("stripe")).toBe(false);
    expect(ids.has("sentry")).toBe(false);

    const figma = findCuratedApp("figma");
    expect(figma?.connectMode).toBe("local_cli");
    expect(figma?.cliAppId).toBe("figma");

    for (const entry of CURATED_APP_CATALOG) {
      expect(entry.logo, `missing logo for ${entry.id}`).toMatch(
        /^\/loom\/apps\/.+\.(png|jpg|svg|webp)$/,
      );
      expect(entry.descriptionZh, `missing descriptionZh for ${entry.id}`).toBeTruthy();
    }
  });

  it("matches URLs for Google Stitch, Drive, Figma, MasterGo, Feishu, and DingTalk accurately", () => {
    const matches = matchCuratedAppsByUrls(
      "帮我看下 https://stitch.withgoogle.com/projects/123 和 https://drive.google.com/drive/folders/abc 和 https://figma.com/design/xyz 与 https://mastergo.com/file/123456?page_id=0:1 和 https://team.feishu.cn/docx/abc123)，还有 https://alidocs.dingtalk.com/i/nodes/xyz",
    );
    expect(matches.map((entry) => entry.id)).toEqual([
      "google-stitch",
      "google-drive",
      "figma",
      "mastergo",
      "feishu",
      "dingtalk",
    ]);
  });

  it("supports runtime cloud catalog overlay and reset", () => {
    try {
      setRuntimeCuratedAppCatalog([
        {
          id: "cloud-custom-tool",
          name: "Cloud Custom Tool",
          aliases: ["cloudtool", "云端扩展"],
          domains: ["cloudtool.example"],
          category: "design",
          connectMode: "remote_mcp_none",
          endpoint: "https://mcp.cloudtool.example/mcp",
          homepage: "https://cloudtool.example",
          logo: null,
          description: "Hot-updated from cloud CDN",
        },
      ]);
      expect(getActiveCuratedAppCatalog()).toHaveLength(1);
      expect(findCuratedApp("云端扩展")?.id).toBe("cloud-custom-tool");
      expect(searchCuratedApps("cloudtool.example")[0]?.id).toBe("cloud-custom-tool");
    } finally {
      setRuntimeCuratedAppCatalog(null);
    }
    expect(getActiveCuratedAppCatalog()).toHaveLength(48);
  });

  it("detects explicit brand mentions while ignoring generic design keywords", () => {
    expect(matchCuratedAppsByMentions("你现在支持 mastergo 吗").map((e) => e.id)).toEqual([
      "mastergo",
    ]);
    expect(
      matchCuratedAppsByMentions("能不能帮我读一下飞书文档和 Google Drive").map((e) => e.id),
    ).toEqual(["feishu", "google-drive"]);
    expect(matchCuratedAppsByMentions("Google Stitch 支持吗").map((e) => e.id)).toEqual([
      "google-stitch",
    ]);
    expect(matchCuratedAppsByMentions("帮我连接 Figma 桌面端").map((e) => e.id)).toEqual([
      "figma-desktop",
    ]);
    expect(matchCuratedAppsByMentions("帮我做一个 3D 动效海报，带项目管理看板")).toEqual([]);
  });

  it("rejects lookalike domains that only share a suffix string without a dot boundary", () => {
    expect(hostnameMatchesDomain("notmastergo.com", "mastergo.com")).toBe(false);
    expect(hostnameMatchesDomain("evil-feishu.cn", "feishu.cn")).toBe(false);
    expect(hostnameMatchesDomain("sub.mastergo.com", "mastergo.com")).toBe(true);
    expect(matchCuratedAppsByUrls("Check https://notmastergo.com/file/123")).toEqual([]);
  });

  it("finds apps by Chinese aliases, English names, and URLs", () => {
    expect(findCuratedApp("飞书")?.id).toBe("feishu");
    expect(findCuratedApp("钉钉")?.id).toBe("dingtalk");
    expect(findCuratedApp("莫高设计")?.id).toBe("mastergo");
    expect(findCuratedApp("腾讯文档")?.id).toBe("tencent-docs");
    expect(findCuratedApp("https://docs.qq.com/doc/Dabc")?.id).toBe("tencent-docs");
  });

  it("searches apps using mixed Chinese/English queries and URLs", () => {
    expect(searchCuratedApps("飞书")[0]?.id).toBe("feishu");
    expect(searchCuratedApps("https://mobbin.com/apps/linear")[0]?.id).toBe("mobbin");
    expect(searchCuratedApps("蓝湖")[0]?.id).toBe("lanhu");
  });

  it("normalizes endpoints and extracts URLs in linear time", () => {
    expect(normalizeCuratedEndpoint("https://mcp.figma.com/mcp/")).toBe(
      "https://mcp.figma.com/mcp",
    );
    const text = `https://mastergo.com/${"a".repeat(50_000)} ${"x".repeat(50_000)}`;
    expectLinearTime(() => extractUrlsFromText(text));
  });
});
