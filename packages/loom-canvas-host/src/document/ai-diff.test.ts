import { describe, expect, it } from "vitest";
import { computeDocumentDiffHunks, computeInlineDiff, tokenizeForInlineDiff } from "./ai-diff";

describe("ai-diff engine", () => {
  it("tokenizes CJK by character and Latin by word for clean inline diff", () => {
    expect(tokenizeForInlineDiff("性能提升 fast 2x")).toEqual([
      "性",
      "能",
      "提",
      "升",
      " ",
      "fast",
      " ",
      "2x",
    ]);

    const segs = computeInlineDiff("我们今天完成初步版本开发。", "我们今天完成最终版上线准备。");
    expect(segs.some((s) => s.type === "equal" && s.text.includes("我们今天完成"))).toBe(true);
    expect(segs.some((s) => s.type === "delete" && s.text.includes("初步"))).toBe(true);
    expect(segs.some((s) => s.type === "insert" && s.text.includes("最终"))).toBe(true);
  });

  it("pairs modified paragraphs while reporting added and deleted blocks cleanly", () => {
    const prevDoc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "产品方案" }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第一段保持完全一致，不做改动。" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第二段需要删掉的旧说明。" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第三段我们支持旧版导出流程。" }],
        },
      ],
    };

    const nextDoc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "产品方案" }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第一段保持完全一致，不做改动。" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第三段我们支持新版富文本与 PDF 导出流程。" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第四段为 AI 全新补充的上线检查清单。" }],
        },
      ],
    };

    const hunks = computeDocumentDiffHunks(prevDoc, nextDoc);
    expect(hunks.map((h) => h.kind)).toEqual(["deleted", "modified", "added"]);

    const deleted = hunks[0]!;
    expect(deleted.oldText).toContain("第二段需要删掉的旧说明");
    expect(deleted.insertBeforeIndex).toBe(2);

    const modified = hunks[1]!;
    expect(modified.nextBlockIndex).toBe(2);
    expect(modified.segments.some((s) => s.type === "delete" && s.text.includes("旧"))).toBe(true);
    expect(modified.segments.some((s) => s.type === "insert" && s.text.includes("新"))).toBe(true);

    const added = hunks[2]!;
    expect(added.nextBlockIndex).toBe(3);
    expect(added.newText).toContain("AI 全新补充");
  });
});
