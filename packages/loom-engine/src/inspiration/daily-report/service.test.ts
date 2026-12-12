import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DailyReport, NewsFeedItem } from "@designpod/canvas-contracts/inspiration";
import { afterEach, describe, expect, it } from "vitest";
import { DailyReportService } from "./service.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeNewsItem(overrides: Partial<NewsFeedItem> & { id: string }): NewsFeedItem {
  return {
    title: "Default English Title",
    titleEn: "Default English Title",
    summary: "Default English summary.",
    summaryEn: "Default English summary.",
    url: `https://example.com/${overrides.id}`,
    sourceId: "smashing",
    sourceName: "Smashing Magazine",
    sourceMark: "SM",
    sourceBg: "#111111",
    sourceFg: "#ffffff",
    category: "design",
    lang: "en",
    publishedAt: 1_765_000_000_000,
    fetchedAt: 1_765_000_000_000,
    ...overrides,
  };
}

function makeReport(overrides: Partial<DailyReport> = {}): DailyReport {
  return {
    id: "design-2026-12-06",
    kind: "design",
    issue: 1,
    date: "2026-12-06",
    dateLabel: "2026 年 12 月 6 日",
    weekday: "星期日",
    generatedAt: "08:00",
    readMinutes: 3,
    headline: "中文日报主标题",
    headlineEn: "English Daily Report Headline",
    lede: "本期从 2 个来源扫描到 10 条内容，以下按相关度选出。",
    ledeEn: "Scanned 10 items across 2 sources, ranked by relevance below.",
    metrics: [{ label: "精选资讯", value: "2", unit: "/ 10", trend: "flat" }],
    highlights: [
      {
        id: "hl-1",
        kicker: "设计",
        headline: "中文设计头条",
        titleZh: "中文设计头条",
        titleEn: "Design Headline in English",
        summary: "中文摘要内容",
        summaryZh: "中文摘要内容",
        summaryEn: "English summary content.",
        why: "值得关注（原文未翻译）",
        whyEn: "Worth reading.",
        source: "smashing",
        time: "昨天 09:30",
        href: "https://example.com/hl-1",
        translated: true,
      },
    ],
    sections: [
      {
        id: "design",
        label: "设计精选",
        title: "视觉与产品精选",
        layout: "list",
        note: "从 10 条中按相关度选出",
        items: [],
      },
    ],
    next: [],
    sourcesScanned: 2,
    nextIssue: "12 月 7 日 06:00",
    sources: {
      smashing: { name: "Smashing Magazine", mark: "SM", bg: "#111", fg: "#fff" },
    },
    ...overrides,
  };
}

describe("DailyReportService bilingual localization and CJK guard", () => {
  it("localizes news-feed title/summary to English when !isZh and preserves titleEn/summaryEn", () => {
    const dir = makeTempDir("loom-dr-news-en-");
    const items: NewsFeedItem[] = [
      makeNewsItem({
        id: "zh-translated",
        title: "写给产品经理：如何用 AI 来做团队的项目管理",
        titleZh: "写给产品经理：如何用 AI 来做团队的项目管理",
        titleEn: "A Guide for Product Managers: Using AI for Team Project Management",
        summary: "AI 在项目管理中真正能替产品经理干的活只有三件。",
        summaryZh: "AI 在项目管理中真正能替产品经理干的活只有三件。",
        summaryEn: "AI handles three core tasks for PMs in project management.",
        lang: "zh",
        kicker: "行业",
        sourceName: "资讯源",
        translated: true,
      }),
      makeNewsItem({
        id: "cjk-fallback-en",
        title: "原始中文标题",
        titleEn: "这依然是一段中文标题而不是英文",
        summary: "原始中文摘要",
        summaryEn: "这依然是一段中文摘要而不是英文",
        lang: "zh",
      }),
      ...Array.from({ length: 10 }, (_, idx) =>
        makeNewsItem({
          id: `en-${idx}`,
          title: `English Design Story ${idx}`,
          titleEn: `English Design Story ${idx}`,
          summary: `English summary ${idx}`,
          summaryEn: `English summary ${idx}`,
        }),
      ),
    ];

    writeFileSync(
      join(dir, "news-feed.json"),
      JSON.stringify({ updatedAt: new Date(1_765_000_000_000).toISOString(), items, sourceStatus: {} }),
      "utf8",
    );

    const svc = new DailyReportService({ reportDir: dir, now: () => 1_765_000_000_000 });

    const enRes = svc.getNewsFeed({}, { triggerAutoRefresh: false, locale: "en" });
    const translatedItem = enRes.items.find((i) => i.id === "zh-translated");
    expect(translatedItem).toBeDefined();
    expect(translatedItem?.title).toBe(
      "A Guide for Product Managers: Using AI for Team Project Management",
    );
    expect(translatedItem?.titleEn).toBe(
      "A Guide for Product Managers: Using AI for Team Project Management",
    );
    expect(translatedItem?.summary).toBe(
      "AI handles three core tasks for PMs in project management.",
    );
    expect(translatedItem?.summaryEn).toBe(
      "AI handles three core tasks for PMs in project management.",
    );
    expect(translatedItem?.kicker).toBe("AI");
    expect(translatedItem?.sourceName).toBe("News source");

    // Safeguard excludes untranslated/CJK-title item when >= 10 English items remain
    expect(enRes.items.some((i) => i.id === "cjk-fallback-en")).toBe(false);
    expect(enRes.total).toBe(11);
    expect(enRes.categoryCounts.all).toBe(11);

    // Chinese locale keeps all items and original Chinese title/summary
    const zhRes = svc.getNewsFeed({}, { triggerAutoRefresh: false, locale: "zh-CN" });
    expect(zhRes.total).toBe(12);
    expect(zhRes.items.find((i) => i.id === "zh-translated")?.title).toBe(
      "写给产品经理：如何用 AI 来做团队的项目管理",
    );
  });

  it("keeps items when excluding CJK titles would leave fewer than 10 items", () => {
    const dir = makeTempDir("loom-dr-safeguard-floor-");
    const items: NewsFeedItem[] = [
      ...Array.from({ length: 6 }, (_, idx) =>
        makeNewsItem({
          id: `en-${idx}`,
          title: `English Story ${idx}`,
          titleEn: `English Story ${idx}`,
        }),
      ),
      ...Array.from({ length: 4 }, (_, idx) =>
        makeNewsItem({
          id: `zh-${idx}`,
          title: `未翻译的中文快讯 ${idx}`,
          titleEn: undefined,
          summary: `中文内容 ${idx}`,
          summaryEn: undefined,
          lang: "zh",
        }),
      ),
    ];

    writeFileSync(
      join(dir, "news-feed.json"),
      JSON.stringify({ updatedAt: new Date(1_765_000_000_000).toISOString(), items, sourceStatus: {} }),
      "utf8",
    );

    const svc = new DailyReportService({ reportDir: dir, now: () => 1_765_000_000_000 });
    const enRes = svc.getNewsFeed({}, { triggerAutoRefresh: false, locale: "en" });
    expect(enRes.total).toBe(10);
    expect(enRes.items).toHaveLength(10);
  });

  it("does not let CJK report overlay overwrite valid English news-feed translations", () => {
    const dir = makeTempDir("loom-dr-overlay-");
    const reportDir = join(dir, "design", "2026-12-06");
    mkdirSync(reportDir, { recursive: true });
    const report = makeReport({
      highlights: [
        {
          id: "hl-1",
          kicker: "设计",
          headline: "中文标题示例",
          titleZh: "中文标题示例",
          titleEn: "中文标题示例", // legacy fallback where titleEn had CJK
          summary: "中文摘要示例",
          summaryZh: "中文摘要示例",
          summaryEn: "中文摘要示例",
          source: "smashing",
          href: "https://example.com/shared-story",
        },
      ],
    });
    writeFileSync(join(reportDir, "2026-12-06T08-00-00-000Z.json"), JSON.stringify(report), "utf8");

    const items: NewsFeedItem[] = [
      makeNewsItem({
        id: "shared-1",
        url: "https://example.com/shared-story",
        title: "中文标题示例",
        titleZh: "中文标题示例",
        titleEn: "Clean English Story Title",
        summary: "中文摘要示例",
        summaryZh: "中文摘要示例",
        summaryEn: "Clean English Story Summary",
        lang: "zh",
      }),
      ...Array.from({ length: 10 }, (_, idx) =>
        makeNewsItem({
          id: `en-${idx}`,
          title: `English Story ${idx}`,
          titleEn: `English Story ${idx}`,
        }),
      ),
    ];
    writeFileSync(
      join(dir, "news-feed.json"),
      JSON.stringify({ updatedAt: new Date(1_765_000_000_000).toISOString(), items, sourceStatus: {} }),
      "utf8",
    );

    const svc = new DailyReportService({ reportDir: dir, now: () => 1_765_000_000_000 });
    const enRes = svc.getNewsFeed({}, { triggerAutoRefresh: false, locale: "en" });
    const shared = enRes.items.find((i) => i.id === "shared-1");
    expect(shared?.title).toBe("Clean English Story Title");
    expect(shared?.titleEn).toBe("Clean English Story Title");
    expect(shared?.summary).toBe("Clean English Story Summary");
    expect(shared?.kicker).toBe("Design");
  });

  it("localizes listReports, readReport, and collectReportOverlay fallback items for English callers", () => {
    const dir = makeTempDir("loom-dr-report-en-");
    const reportDir = join(dir, "design", "2026-12-06");
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(
      join(reportDir, "2026-12-06T08-00-00-000Z.json"),
      JSON.stringify(makeReport()),
      "utf8",
    );

    const svc = new DailyReportService({ reportDir: dir, now: () => 1_765_000_000_000 });

    const enList = svc.listReports(10, "design", "en");
    expect(enList[0]?.headline).toBe("English Daily Report Headline");
    expect(enList[0]?.versions?.[0]?.headline).toBe("English Daily Report Headline");

    const zhList = svc.listReports(10, "design", "zh-CN");
    expect(zhList[0]?.headline).toBe("中文日报主标题");

    const enReport = svc.readReport("2026-12-06", "design", undefined, "en");
    expect(enReport?.dateLabel).toBe("Dec 6, 2026");
    expect(enReport?.weekday).toBe("Sunday");
    expect(enReport?.nextIssue).toBe("Dec 7 06:00");
    expect(enReport?.metrics[0]?.label).toBe("Featured");
    expect(enReport?.sections[0]?.label).toBe("Featured");
    expect(enReport?.sections[0]?.title).toBe("Design Highlights");
    expect(enReport?.highlights[0]?.kicker).toBe("Design");
    expect(enReport?.highlights[0]?.time).toBe("Yesterday 09:30");

    // No news-feed.json -> uses collectReportOverlay fallbackItems
    const fallbackFeed = svc.getNewsFeed({}, { triggerAutoRefresh: false, locale: "en" });
    expect(fallbackFeed.items[0]?.title).toBe("Design Headline in English");
    expect(fallbackFeed.items[0]?.summary).toBe("English summary content.");
    expect(fallbackFeed.items[0]?.kicker).toBe("Design");
  });
});
