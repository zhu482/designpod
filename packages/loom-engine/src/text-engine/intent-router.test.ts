import { describe, expect, it } from "vitest";
import { routeTextGenerationIntent } from "./intent-router.js";

describe("routeTextGenerationIntent", () => {
  const longDoc = [
    "# 春季发布会策划案",
    "",
    "第一段：背景介绍。我们在过去半年完成了核心引擎的全面重构，性能和稳定性都取得了显著突破，同时也沉淀了一整套统一的设计语言与组件规范。",
    "",
    "第二段：发布节奏。计划在四月中旬先进行内部灰度测试，收集首批核心用户的反馈，随后在月底举办正式的线上发布直播活动。",
    "",
    "第三段：传播渠道。覆盖官网首页、产品博客、社区长文以及核心合作伙伴联合推广。",
  ].join("\n");

  it("routes localized edits on existing docs or selected excerpts to surgical track", () => {
    const byExcerpt = routeTextGenerationIntent({
      outputKind: "text",
      instruction: "把语气改得更有力量",
      currentText: "第一段简短正文。",
      selectedExcerpt: "第一段简短正文。",
    });
    expect(byExcerpt.track).toBe("surgical");

    const byParagraph = routeTextGenerationIntent({
      outputKind: "text",
      instruction: "把第二段的发布时间改成五月初",
      currentText: longDoc,
    });
    expect(byParagraph.track).toBe("surgical");
  });

  it("stays on fast track when user explicitly requests a full rewrite", () => {
    const fullRewrite = routeTextGenerationIntent({
      outputKind: "text",
      instruction: "重写全文，改为英文新闻稿风格",
      currentText: longDoc,
    });
    expect(fullRewrite.track).toBe("fast");
  });

  it("routes explicit long length or longform deliverables to deep track, and keeps storyboard on fast", () => {
    expect(
      routeTextGenerationIntent({
        outputKind: "text",
        instruction: "写一份产品需求文档 PRD",
      }).track,
    ).toBe("deep");

    expect(
      routeTextGenerationIntent({
        outputKind: "text",
        instruction: "写一句口号",
        length: "long",
      }).track,
    ).toBe("deep");

    expect(
      routeTextGenerationIntent({
        outputKind: "text",
        instruction: "写一句产品标语",
        length: "short",
      }).track,
    ).toBe("fast");

    expect(
      routeTextGenerationIntent({
        outputKind: "storyboard",
        instruction: "写一份完整策划分镜",
        length: "long",
      }).track,
    ).toBe("fast");
  });
});
