import { describe, expect, it } from "vitest";
import {
  buildLoomDocUrl,
  decodeLinkedDocPageId,
  encodeLinkedDocPageId,
  extractLinkedDocPathsFromMarkdown,
  parseLoomDocUrl,
} from "./linked-doc-url";
import { markdownToTiptapJson, tiptapJsonToMarkdown } from "./markdown-codec";

describe("markdown-codec round-trip", () => {
  it("extracts leading # title when extractTitle=true and preserves headings & marks", () => {
    const src = [
      "# 品牌策划方案",
      "",
      "## 核心定位",
      "",
      "普通文本 **加粗** *斜体* ~~删除~~ <u>下划线</u> `行内代码` [官网](https://example.com)。",
      "",
      "### 重点着色",
      "",
      '<span style="color: #c62222; background-color: #fef3c7">红色高亮文字</span>',
      "",
      "旧格式兼容：<span style=\"color: var(--affine-text-highlight-foreground-blue, #2159d3); background-color: var(--affine-text-highlight-green)\">Affine 兼容色</span>",
      "",
    ].join("\n");

    const parsed = markdownToTiptapJson(src, { extractTitle: true, fallbackTitle: "fallback.md" });
    expect(parsed.title).toBe("品牌策划方案");
    expect(parsed.doc.content?.some((n) => n.type === "heading" && n.attrs?.level === 2)).toBe(true);

    // Check legacy affine color normalization
    const serialized = tiptapJsonToMarkdown(parsed.doc, { title: parsed.title });
    expect(serialized).toContain("# 品牌策划方案");
    expect(serialized).toContain("**加粗**");
    expect(serialized).toContain("*斜体*");
    expect(serialized).toContain("~~删除~~");
    expect(serialized).toContain("<u>下划线</u>");
    expect(serialized).toContain('<span style="color: #c62222; background-color: #fef3c7">红色高亮文字</span>');
    expect(serialized).toContain('<span style="color: #2159d3; background-color: #dcfce7">Affine 兼容色</span>');

    // Second pass round-trip must be 100% stable
    const parsed2 = markdownToTiptapJson(serialized, { extractTitle: true });
    expect(tiptapJsonToMarkdown(parsed2.doc, { title: parsed2.title })).toBe(serialized);
  });

  it("preserves nested lists, task checklists, blockquotes, callouts, code blocks, and dividers", () => {
    const src = [
      "- [x] 完成架构设计",
      "- [ ] 切换富文本引擎",
      "",
      "1. 第一步",
      "2. 第二步",
      "",
      "> 引用说明段落",
      "",
      "> [!WARNING]",
      "> 注意检查数据迁移兼容",
      "",
      "```typescript",
      "const hello: string = 'world';",
      "```",
      "",
      "---",
      "",
    ].join("\n");

    const parsed = markdownToTiptapJson(src, { extractTitle: false });
    const roundTrip = tiptapJsonToMarkdown(parsed.doc);
    expect(roundTrip).toContain("- [x] 完成架构设计");
    expect(roundTrip).toContain("- [ ] 切换富文本引擎");
    expect(roundTrip).toContain("> [!WARNING]\n> 注意检查数据迁移兼容");
    expect(roundTrip).toContain("```typescript\nconst hello: string = 'world';\n```");
    expect(roundTrip).toContain("---");
  });

  it("round-trips plain tables and rich loom-db Kanban/Select tables losslessly", () => {
    const dbMeta = {
      v: 1,
      title: "迭代追踪",
      columns: [
        { name: "任务", type: "rich-text" },
        {
          name: "状态",
          type: "select",
          data: {
            options: [
              { id: "o1", value: "待办", color: "var(--affine-tag-red)" },
              { id: "o2", value: "已完成", color: "var(--affine-tag-green)" },
            ],
          },
        },
        { name: "完成", type: "checkbox" },
      ],
      views: [{ mode: "kanban", groupBy: { colIdx: 1 } }],
    };

    const src = [
      "| 任务 | 状态 | 完成 |",
      "| --- | --- | --- |",
      "| 替换编辑器 | 待办 | false |",
      "| 回归验证 | 已完成 | true |",
      `<!-- loom-db: ${JSON.stringify(dbMeta)} -->`,
      "",
    ].join("\n");

    const parsed = markdownToTiptapJson(src, { extractTitle: false });
    const dbNode = parsed.doc.content?.find((n) => n.type === "loomDatabase");
    expect(dbNode).toBeTruthy();
    expect(dbNode?.attrs?.viewMode).toBe("kanban");
    expect(dbNode?.attrs?.title).toBe("迭代追踪");
    expect((dbNode?.attrs?.rows as Array<{ cells: Record<string, unknown> }>)?.[1]?.cells?.col_3).toBe(true);

    const out = tiptapJsonToMarkdown(parsed.doc);
    expect(out).toContain("| 替换编辑器 | 待办 | false |");
    expect(out).toContain("<!-- loom-db:");
    expect(out).toContain('"mode":"kanban"');
  });

  it("round-trips linked docs (inline & embed card), images with spaces, bookmarks, and attachments", () => {
    const linkedPath = "docs/品牌视觉规范.md";
    const pageId = encodeLinkedDocPageId(linkedPath);
    expect(decodeLinkedDocPageId(pageId)).toBe(linkedPath);

    const inlineUrl = buildLoomDocUrl(linkedPath);
    const embedUrl = buildLoomDocUrl(linkedPath, { embed: true });
    expect(parseLoomDocUrl(inlineUrl)?.filePath).toBe(linkedPath);
    expect(parseLoomDocUrl(embedUrl)?.isEmbed).toBe(true);

    const src = [
      `请参考 [品牌视觉规范](${inlineUrl}) 获取规范。`,
      "",
      `[品牌视觉规范](${embedUrl})`,
      "",
      `![封面图](<./assets/cover photo.png> "主视觉")`,
      "",
      `[OpenAI](https://openai.com "loom-bookmark")`,
      "",
      `[设计附件](<./assets/brief v2.pdf> "loom-attachment")`,
      "",
    ].join("\n");

    expect(extractLinkedDocPathsFromMarkdown(src)).toHaveLength(1);

    const parsed = markdownToTiptapJson(src, { extractTitle: false });
    const nodeTypes = parsed.doc.content?.map((n) => n.type);
    expect(nodeTypes).toContain("loomLinkedDocCard");
    expect(nodeTypes).toContain("loomImage");
    expect(nodeTypes).toContain("loomBookmark");
    expect(nodeTypes).toContain("loomAttachment");

    const out = tiptapJsonToMarkdown(parsed.doc);
    expect(out).toContain(`[品牌视觉规范](${inlineUrl})`);
    expect(out).toContain(`[品牌视觉规范](${embedUrl})`);
    expect(out).toContain('![封面图](<./assets/cover photo.png> "主视觉")');
    expect(out).toContain('[OpenAI](https://openai.com "loom-bookmark")');
    expect(out).toContain('[设计附件](<./assets/brief v2.pdf> "loom-attachment")');
  });

  it("round-trips textAlign (center/right) on paragraphs and headings plus H4 headings", () => {
    const src = [
      '<h2 align="center">居中大标题</h2>',
      "",
      '<p align="right">右对齐说明文字 **加粗**</p>',
      "",
      "#### 四级章节",
      "",
    ].join("\n");

    const parsed = markdownToTiptapJson(src, { extractTitle: false });
    const h2 = parsed.doc.content?.[0];
    const pRight = parsed.doc.content?.[1];
    const h4 = parsed.doc.content?.[2];
    expect(h2?.attrs?.textAlign).toBe("center");
    expect(pRight?.attrs?.textAlign).toBe("right");
    expect(h4?.attrs?.level).toBe(4);

    const out = tiptapJsonToMarkdown(parsed.doc);
    expect(out).toContain('<h2 align="center">居中大标题</h2>');
    expect(out).toContain('<p align="right">右对齐说明文字 **加粗**</p>');
    expect(out).toContain("#### 四级章节");
  });
});
