import { describe, expect, it } from "vitest";
import {
  applySurgicalTextPatches,
  buildSurgicalTextEditPrompt,
  parseSurgicalTextPatches,
} from "./text-surgical-edit.js";

describe("text-surgical-edit", () => {
  const doc = [
    "# 发布方案",
    "",
    "第一段保持原样，包含关键数据 99.9%。",
    "",
    "第二段：四月中旬开启灰度测试。",
    "",
    "第三段保持原样，不要改动。",
  ].join("\n");

  it("parses SEARCH/REPLACE hunks and updates only targeted paragraphs verbatim", () => {
    const modelOutput = [
      "<<<<<<< SEARCH",
      "第二段：四月中旬开启灰度测试。",
      "=======",
      "第二段：五月初开启公开内测，并开放外部报名。",
      ">>>>>>> REPLACE",
    ].join("\n");

    const hunks = parseSurgicalTextPatches(modelOutput);
    expect(hunks).toHaveLength(1);

    const applied = applySurgicalTextPatches(doc, hunks);
    expect(applied.ok).toBe(true);
    expect(applied.appliedCount).toBe(1);
    expect(applied.failedCount).toBe(0);
    expect(applied.content).toContain("第一段保持原样，包含关键数据 99.9%。");
    expect(applied.content).toContain("五月初开启公开内测，并开放外部报名。");
    expect(applied.content).toContain("第三段保持原样，不要改动。");
  });

  it("disambiguates repeated lines using selectedExcerpt without touching other occurrences", () => {
    const repeated = "背景：待补充。\n\n目标：待补充。\n\n风险：待补充。";
    const hunks = parseSurgicalTextPatches(
      "<<<<<<< SEARCH\n待补充。\n=======\n提升首屏加载速度 40%。\n>>>>>>> REPLACE",
    );

    const applied = applySurgicalTextPatches(repeated, hunks, {
      selectedExcerpt: "目标：待补充。",
    });
    expect(applied.ok).toBe(true);
    expect(applied.content).toBe(
      "背景：待补充。\n\n目标：提升首屏加载速度 40%。\n\n风险：待补充。",
    );
  });

  it("fails safely when a search block cannot be matched so original text is never corrupted", () => {
    const hunks = parseSurgicalTextPatches(
      "<<<<<<< SEARCH\n完全不存在的段落\n=======\n新内容\n>>>>>>> REPLACE",
    );
    const applied = applySurgicalTextPatches(doc, hunks);
    expect(applied.ok).toBe(false);
    expect(applied.appliedCount).toBe(0);
    expect(applied.failedCount).toBe(1);
    expect(applied.content).toBe(doc);
  });

  it("supports empty REPLACE deletion blocks without requiring an extra blank line", () => {
    const hunks = parseSurgicalTextPatches(
      "<<<<<<< SEARCH\n\n第三段保持原样，不要改动。\n=======\n>>>>>>> REPLACE",
    );
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.replace).toBe("");
    const applied = applySurgicalTextPatches(doc, hunks);
    expect(applied.ok).toBe(true);
    expect(applied.content).not.toContain("第三段保持原样");
    expect(applied.content).toContain("第二段：四月中旬开启灰度测试。");
  });

  it("builds cache-stable surgical system instructions separate from dynamic document body", () => {
    const p1 = buildSurgicalTextEditPrompt({
      locale: "zh-CN",
      instruction: "改第二段",
      currentText: doc,
    });
    const p2 = buildSurgicalTextEditPrompt({
      locale: "zh-CN",
      instruction: "删掉第三段",
      currentText: "完全不同的文档",
      selectedExcerpt: "完全不同的文档",
    });
    expect(p1.instructions).toBe(p2.instructions);
    expect(p2.prompt).toContain("用户选中的目标片段");
  });
});
