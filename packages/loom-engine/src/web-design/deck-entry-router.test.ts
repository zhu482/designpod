import { describe, expect, it } from "vitest";
import {
  buildPresentationVisualSearchQuery,
  inferPresentationTone,
  routeL1PresentationEntry,
} from "./deck-entry-router.js";

describe("deck-entry-router (L1 PPT unified routing)", () => {
  it("strips generic PPT filler while preserving real topic and mood keywords", () => {
    expect(
      buildPresentationVisualSearchQuery({
        title: "现代设计史",
        prompt: "请帮我做一份博物馆画册风格的百年设计史 PPT",
      }),
    ).toContain("博物馆画册风格");
    expect(
      buildPresentationVisualSearchQuery({
        title: "AI 推理芯片发布会",
        prompt: "帮我生成一个深色科技发布会演示文稿",
      }),
    ).not.toMatch(/PPT|演示文稿|帮我/);
  });

  it("infers polarity cleanly and marks explicit dark/light overrides", () => {
    expect(
      inferPresentationTone({ title: "年度新品发布会", prompt: "暗黑曜石风格路演" }),
    ).toEqual({ tone: "dark", explicit: true });
    expect(
      inferPresentationTone({ title: "季度经营复盘", prompt: "年度工作汇报材料" }),
    ).toEqual({ tone: "light", explicit: false });
    expect(
      inferPresentationTone({ title: "分布式存储架构", prompt: "底层系统架构方案" }),
    ).toEqual({ tone: "dark", explicit: false });
  });

  it("classifies 4 mutually exclusive input cases cleanly", () => {
    expect(
      routeL1PresentationEntry({
        title: "复盘",
        prompt: "改一下第 3 页数据",
        hasExistingHtml: true,
      }).inputCase,
    ).toBe("edit-existing");

    const explicit = routeL1PresentationEntry({
      title: "品牌汇报",
      prompt: "按品牌规范做 8 页",
      hasExplicitDesignSystem: true,
    });
    expect(explicit.inputCase).toBe("explicit-spec");
    expect(explicit.shouldSynthesizeDeckDesign).toBe(false);
    expect(explicit.shouldSearchPublicAnchors).toBe(false);

    const userRef = routeL1PresentationEntry({
      title: "品牌提案",
      prompt: "按我传的参考图做",
      hasUserReferenceImages: true,
    });
    expect(userRef.inputCase).toBe("user-reference-image");
    expect(userRef.shouldSynthesizeDeckDesign).toBe(true);
    expect(userRef.shouldSearchPublicAnchors).toBe(false);

    const open = routeL1PresentationEntry({
      title: "手工精品咖啡品牌路演",
      prompt: "暖纸白杂志编辑风，8 页融资路演",
    });
    expect(open.inputCase).toBe("open-text");
    expect(open.shouldSynthesizeDeckDesign).toBe(true);
    expect(open.shouldSearchPublicAnchors).toBe(true);
    expect(open.shouldEmitProcessMilestones).toBe(false);
  });

  it("emits canvas process milestones ONLY on the 4 explicit whitelist triggers", () => {
    expect(
      routeL1PresentationEntry({
        title: "季度汇报",
        prompt: "做一份 10 页季度汇报",
      }).shouldEmitProcessMilestones,
    ).toBe(false);

    expect(
      routeL1PresentationEntry({
        title: "季度汇报",
        prompt: "先出大纲和蓝图给我看再生成",
      }).shouldEmitProcessMilestones,
    ).toBe(true);

    expect(
      routeL1PresentationEntry({
        title: "季度汇报",
        prompt: "做一份 10 页季度汇报",
        requirePlanForPause: true,
      }).shouldEmitProcessMilestones,
    ).toBe(true);

    expect(
      routeL1PresentationEntry({
        title: "季度汇报",
        prompt: "做一份 10 页季度汇报",
        hasUserModifiedUpstreamProcess: true,
      }).shouldEmitProcessMilestones,
    ).toBe(true);
  });
});
