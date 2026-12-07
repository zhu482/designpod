import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  localizeWebInspirationDescription,
  localizeWebInspirationLabel,
  localizeWebInspirationTitle,
  WebInspirationService,
} from "./web-inspiration-service.js";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff\u3000-\u303f\uff00-\uffef\uac00-\ud7af]/;

describe("web & brand inspiration English localization", () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("localizes all Chinese tags and labels into English while preserving zh-CN", () => {
    const chineseTags = [
      "效率工具",
      "金融",
      "创意设计",
      "健康",
      "电商",
      "媒体内容",
      "出行",
      "CTA 行动召唤",
      "社交",
      "定价页",
      "导航栏",
      "页脚",
      "Bento 网格",
      "关于与团队",
      "登录与注册",
    ];

    for (const tag of chineseTags) {
      const en = localizeWebInspirationLabel(tag, "en");
      expect(en).not.toBe(tag);
      expect(CJK_RE.test(en)).toBe(false);
      expect(localizeWebInspirationLabel(tag, "zh-CN")).toBe(tag);
    }

    expect(localizeWebInspirationLabel("UniRemote：Universal TV Remote", "en")).toBe(
      "UniRemote: Universal TV Remote",
    );
    expect(localizeWebInspirationLabel("MuseScore－Sheet Music & Chords", "en")).toBe(
      "MuseScore - Sheet Music & Chords",
    );
    expect(localizeWebInspirationLabel("Cosmo AI：Hairstyle・Photo・Video", "en")).toBe(
      "Cosmo AI: Hairstyle · Photo · Video",
    );
  });

  it("translates all Chinese description templates cleanly into idiomatic English", () => {
    const cases: Array<[string, string]> = [
      ["Linear — 60fps 精选 iOS 交互动效", "Linear — Featured iOS interaction from 60fps"],
      ["Linear — SaaSUI 真实 B 端产品界面", "Linear — Real B2B SaaS UI screen from SaaSUI"],
      [
        "Raycast — Siteinspire 精选整站灵感",
        "Raycast — Featured full-site showcase on Siteinspire",
      ],
      [
        "Trophée en bois personnalisé — Woodid — Siteinspire 精选整站灵感",
        "Trophée en bois personnalisé — Woodid — Featured full-site showcase on Siteinspire",
      ],
      [
        "PETHROOM（ペスルーム）日本公式オンラインストア — Siteinspire 精选整站灵感",
        "PETHROOM Japan Official Online Store — Featured full-site showcase on Siteinspire",
      ],
      [
        "Editorial Co — Siteinspire 编辑与设计类精选整站灵感",
        "Editorial Co — Editorial & design showcase on Siteinspire",
      ],
      [
        "Gradient Bgs 系列网页视觉背景素材 · Backgrounds.supply",
        "Gradient Bgs web visual background asset · Backgrounds.supply",
      ],
      [
        "Acme — 移动端 App 界面设计灵感（by @0xSphere）",
        "Acme — Mobile app UI design inspiration (by @0xSphere)",
      ],
      [
        "Acme — 桌面产品界面设计灵感（by @Osha_Lion）",
        "Acme — Desktop product UI design inspiration (by @Osha_Lion)",
      ],
      ["Settings — 桌面产品界面设计灵感", "Settings — Desktop product UI design inspiration"],
      ["Airbnb — 移动端 App 界面设计灵感", "Airbnb — Mobile app UI design inspiration"],
      [
        "Billing — SaaS Interface 精选 B 端页面 (Billing / Plan)",
        "Billing — Featured SaaS Interface screen (Billing / Plan)",
      ],
      [
        "icons animation — 应用图标设计设计灵感（by @![）",
        "icons animation — App icon design inspiration",
      ],
      [
        "Widget — 桌面产品界面设计灵感（by @https://x.com/_cassarino_）",
        "Widget — Desktop product UI design inspiration (by @_cassarino_)",
      ],
      [
        "Spatial Dock — 空间计算界面设计灵感（by @annuskabarta）",
        "Spatial Dock — Spatial computing UI design inspiration (by @annuskabarta)",
      ],
      [
        "Fitness Ring — 智能手表界面设计灵感（by @apple）",
        "Fitness Ring — Smartwatch UI design inspiration (by @apple)",
      ],
      [
        "Mascot — 产品插画视觉设计灵感（by @guerriero_se）",
        "Mascot — Product illustration visual inspiration (by @guerriero_se)",
      ],
    ];

    for (const [raw, expected] of cases) {
      expect(localizeWebInspirationDescription(raw, "en")).toBe(expected);
      expect(localizeWebInspirationDescription(raw, "zh-CN")).toBe(raw);
    }

    expect(localizeWebInspirationDescription(undefined, "en")).toBeUndefined();
  });

  it("localizes search items in English mode without mutating canonical category/styles", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-web-insp-i18n-"));
    tmpDirs.push(dir);

    fs.writeFileSync(
      path.join(dir, "brand-inspiration.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-06T00:00:00.000Z",
        sourceStatus: {},
        items: [
          {
            id: "brand:posts:328a7f4d780d3a",
            title: "日更栏目《999 个小技巧，让你 Vibe 的产品更有质感》 (Nov 2026)",
            titleEn:
              "Daily Series: 999 Micro-Tips to Make Your Vibe-Coded Product Feel More Polished (Nov 2026)",
            description:
              "A video from Nov 4, 2026. 001–010 都在我主页，关注我，每天一个让产品更有质感的小技巧. A 39-second vertical video with about 131K views on X. Posted on X by 枯白啃设计. Main colour: blue.",
            descriptionEn:
              "A video from Nov 4, 2026 showcasing daily UI craft tips (episodes 001–010 on the creator's profile). A 39-second vertical video with about 131K views on X, posted by @kubai087. Main colour: blue.",
            thumbnailUrl: "https://example.com/1.webp",
            scope: "module",
            carrier: "screenshot",
            category: "新品与功能发布",
            styles: ["创意动效"],
            tags: ["CTA 行动召唤", "Bento 网格"],
            sourceId: "posts-design",
            sourceName: "Posts.design",
            fetchedAt: 1,
          },
          {
            id: "web:siteinspire:b8add9d94baf70",
            title: "PETHROOM（ペスルーム）日本公式オンラインストア",
            description: "PETHROOM（ペスルーム）日本公式オンラインストア — Siteinspire 精选整站灵感",
            thumbnailUrl: "https://example.com/2.webp",
            scope: "full-site",
            carrier: "live-page",
            category: "电商消费",
            styles: ["编辑杂志"],
            tags: ["E-Commerce", "电商"],
            sourceId: "siteinspire",
            sourceName: "Siteinspire",
            fetchedAt: 2,
          },
        ],
      }),
    );

    const svc = new WebInspirationService(dir, { fileName: "brand-inspiration.json" });

    const enRes = svc.search({ q: "Featured full-site showcase" }, { locale: "en" });
    expect(enRes.total).toBe(1);
    expect(enRes.items[0]?.title).toBe("PETHROOM Japan Official Online Store");
    expect(enRes.items[0]?.description).toBe(
      "PETHROOM Japan Official Online Store — Featured full-site showcase on Siteinspire",
    );
    expect(enRes.items[0]?.tags).toEqual(["E-Commerce"]);
    expect(enRes.items[0]?.category).toBe("电商消费");
    expect(enRes.items[0]?.styles).toEqual(["编辑杂志"]);

    const enAll = svc.search({}, { locale: "en" });
    expect(enAll.items[0]?.title).toBe(
      "Daily Series: 999 Micro-Tips to Make Your Vibe-Coded Product Feel More Polished (Nov 2026)",
    );
    expect(enAll.items[0]?.description).toContain("@kubai087");
    expect(enAll.items[0]?.tags).toEqual(["Call to Action", "Bento Grid"]);
    expect("titleEn" in (enAll.items[0] ?? {})).toBe(false);
    expect("descriptionEn" in (enAll.items[0] ?? {})).toBe(false);

    const zhAll = svc.search({}, { locale: "zh-CN" });
    expect(zhAll.items[0]?.title).toBe("日更栏目《999 个小技巧，让你 Vibe 的产品更有质感》 (Nov 2026)");
    expect(zhAll.items[0]?.description).toContain("枯白啃设计");
    expect(zhAll.items[0]?.tags).toEqual(["CTA 行动召唤", "Bento 网格"]);
    expect(zhAll.items[1]?.title).toBe("PETHROOM（ペスルーム）日本公式オンラインストア");
    expect(localizeWebInspirationTitle("PETHROOM（ペスルーム）日本公式オンラインストア", "zh-CN")).toBe(
      "PETHROOM（ペスルーム）日本公式オンラインストア",
    );
  });
});
