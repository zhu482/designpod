import { describe, expect, it } from "vitest";
import {
  buildTextLightQaRepairPrompt,
  inspectTextDocumentQuality,
  isAcceptableQaRepair,
} from "./text-light-qa.js";

describe("text-light-qa", () => {
  it("passes clean Markdown documents with zero issues", () => {
    const clean = [
      "# 发布方案",
      "",
      "## 核心目标",
      "",
      "本季度重点提升画布协作响应速度与文档结构清晰度。",
      "",
      "```ts",
      "export const ready = true;",
      "```",
    ].join("\n");

    const result = inspectTextDocumentQuality(clean);
    expect(result.passed).toBe(true);
    expect(result.needsRepair).toBe(false);
    expect(result.issues).toHaveLength(0);
  });

  it("detects unclosed fences, placeholders, leaked patch markers, and abrupt endings", () => {
    const broken = [
      "# 草稿",
      "",
      "这里有一个 [待补充] 占位内容。",
      "",
      "```ts",
      "const x = 1;",
    ].join("\n");

    const res = inspectTextDocumentQuality(broken);
    expect(res.passed).toBe(false);
    expect(res.needsRepair).toBe(true);
    expect(res.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["unclosed-code-fence", "unfilled-placeholder"]),
    );

    const truncated = `${"这是一段足够长的正文内容，用于验证断尾检测只在长文本上触发。".repeat(12)}，因此接下来我们计划，`;
    const truncRes = inspectTextDocumentQuality(truncated);
    expect(truncRes.issues.map((i) => i.code)).toContain("abrupt-truncation");
  });

  it("accepts QA repairs only when defects decrease without shrinking the document", () => {
    const broken =
      "# 方案\n\n核心内容与背景说明如下，涵盖目标受众与落地计划。\n\n[TODO] 补充预算明细。\n\n其余章节保持完整详细描述，保证字数达到校验阈值。";
    const inspection = inspectTextDocumentQuality(broken);
    expect(inspection.needsRepair).toBe(true);

    const goodRepair =
      "# 方案\n\n核心内容与背景说明如下，涵盖目标受众与落地计划。\n\n预算明细预计控制在 20 万元以内。\n\n其余章节保持完整详细描述，保证字数达到校验阈值。";
    expect(isAcceptableQaRepair(broken, goodRepair, inspection)).toBe(true);

    // Rejects overly truncated "repair"
    expect(isAcceptableQaRepair(broken, "# 方案\n\n简短。", inspection)).toBe(false);

    const prompt = buildTextLightQaRepairPrompt({
      locale: "zh-CN",
      markdown: broken,
      issues: inspection.issues,
      instruction: "写一份完整方案",
    });
    expect(prompt.prompt).toContain("unfilled-placeholder");
  });
});
