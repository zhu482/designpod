import { describe, expect, it } from "vitest";
import {
  assembleLongDocProgressiveMarkdown,
  buildLongDocOutlinePrompt,
  buildLongDocSectionPrompt,
  normalizeDraftedSectionMarkdown,
  parseLongDocOutline,
} from "./long-doc-pipeline.js";

describe("long-doc-pipeline", () => {
  it("parses JSON outline with or without code fences and caps sections cleanly", () => {
    const raw = [
      "```json",
      JSON.stringify({
        title: "# 2026 产品技术白皮书",
        summary: "面向企业客户阐述统一画布架构",
        sections: [
          { heading: "## 背景与挑战", keyPoints: ["孤岛问题", "协作延迟"] },
          { heading: "核心架构设计", keyPoints: ["三层引擎", "流式同步"] },
          { heading: "落地路线图", keyPoints: ["阶段一", "阶段二"] },
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseLongDocOutline(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.title).toBe("2026 产品技术白皮书");
    expect(parsed?.sections).toHaveLength(3);
    expect(parsed?.sections[0]?.heading).toBe("背景与挑战");
  });

  it("returns null on malformed or too-short outline so caller falls back safely", () => {
    expect(parseLongDocOutline("not valid json")).toBeNull();
    expect(
      parseLongDocOutline(JSON.stringify({ title: "单章", sections: [{ heading: "唯一章节" }] })),
    ).toBeNull();
  });

  it("builds cache-stable outline/section prompts and assembles progressive Markdown cleanly", () => {
    const o1 = buildLongDocOutlinePrompt({ locale: "zh-CN", instruction: "写一份 PRD" });
    const o2 = buildLongDocOutlinePrompt({ locale: "zh-CN", instruction: "写一份技术方案" });
    expect(o1.instructions).toBe(o2.instructions);

    const outline = {
      title: "发布白皮书",
      summary: "核心架构",
      sections: [
        { heading: "背景", keyPoints: ["痛点"] },
        { heading: "方案", keyPoints: ["三层设计"] },
      ],
    };
    const s2 = buildLongDocSectionPrompt({
      locale: "zh-CN",
      instruction: "写白皮书",
      outline,
      sectionIndex: 1,
      previousTail: "上一章总结了核心痛点。",
    });
    expect(s2.prompt).toContain("👉 [当前撰写]");
    expect(s2.prompt).toContain("上一章总结了核心痛点");

    expect(normalizeDraftedSectionMarkdown("背景", "这里是正文内容。")).toBe(
      "## 背景\n\n这里是正文内容。",
    );

    const progressive = assembleLongDocProgressiveMarkdown({
      title: "发布白皮书",
      completedSections: ["## 背景\n\n第一段已完成。"],
      activeSectionHeading: "方案",
      activeSectionPartial: "正在流式输出第二章...",
    });
    expect(progressive).toBe(
      "# 发布白皮书\n\n## 背景\n\n第一段已完成。\n\n## 方案\n\n正在流式输出第二章...",
    );
  });
});
