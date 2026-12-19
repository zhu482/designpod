import { describe, expect, it } from "vitest";
import { assembleTextGenerationContext } from "./context-assembler.js";

describe("assembleTextGenerationContext", () => {
  it("keeps system instructions stable across different dynamic requests", () => {
    const first = assembleTextGenerationContext({
      locale: "zh-CN",
      outputKind: "text",
      instruction: "写一段新品发布导语",
      projectContext: "目标：提升转化",
    });
    const second = assembleTextGenerationContext({
      locale: "zh-CN",
      outputKind: "text",
      instruction: "改写为三点清单",
      currentText: "旧正文内容",
      length: "short",
    });

    expect(first.instructions).toBe(second.instructions);
    expect(first.instructions).not.toContain("新品发布");
    expect(second.prompt).toContain("精简");
    expect(second.prompt).toContain("旧正文内容");
    expect(second.prompt).toContain("改写为三点清单");
  });

  it("prioritizes design specs and fairly budgets multiple large upstream attachments", () => {
    const result = assembleTextGenerationContext({
      locale: "en",
      outputKind: "text",
      instruction: "Draft launch announcement",
      currentText: "Original draft body",
      totalCharBudget: 2_600,
      attachments: [
        { name: "notes.md", content: "A".repeat(4_000) },
        { name: "brand-DESIGN.md", content: "Color: obsidian #141518" },
      ],
    });

    const designIdx = result.prompt.indexOf("brand-DESIGN.md");
    const notesIdx = result.prompt.indexOf("notes.md");
    expect(designIdx).toBeGreaterThan(-1);
    expect(notesIdx).toBeGreaterThan(designIdx);
    expect(result.prompt).toContain("Draft launch announcement");
    expect(result.stats.attachmentCount).toBe(2);
    expect(result.stats.truncatedAttachments).toBe(1);
    expect(result.stats.totalChars).toBeLessThanOrEqual(2_900);
  });

  it("preserves legacy pre-formatted prompts and storyboard mode without loss", () => {
    const result = assembleTextGenerationContext({
      locale: "zh-CN",
      outputKind: "storyboard",
      prompt: "生成 6 镜产品短片分镜",
      projectContext: "【当前项目上下文 (p1)】\n目标：品牌传播",
    });

    expect(result.instructions).toContain("分镜");
    expect(result.prompt).toContain("品牌传播");
    expect(result.prompt).toContain("生成 6 镜产品短片分镜");
  });
});
