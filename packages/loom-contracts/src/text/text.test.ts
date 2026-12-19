import { describe, expect, it } from "vitest";
import {
  buildPrintableDocumentHtml,
  computeTextDocumentStats,
  countTextDocumentChars,
  extractLeadingMarkdownHeading,
  isPdfDocumentSource,
  markdownToPrintableHtml,
  resolveTextDocumentSubtype,
  resolveTextDocumentTitle,
  resolveWordDocumentBadge,
  sanitizeDocumentFileName,
} from "./index.js";

describe("@designpod/canvas-contracts text module", () => {
  it("classifies markdown, pdf, and word document sources consistently", () => {
    expect(isPdfDocumentSource("docs/brief.PDF")).toBe(true);
    expect(isPdfDocumentSource("docs/brief.bin", "application/pdf")).toBe(true);
    expect(isPdfDocumentSource("docs/brief.md", "text/markdown")).toBe(false);

    expect(resolveWordDocumentBadge("a.docx")).toBe("DOCX");
    expect(resolveWordDocumentBadge("a.doc")).toBe("DOC");
    expect(resolveWordDocumentBadge("a.rtf", "application/rtf")).toBe("RTF");
    expect(resolveWordDocumentBadge("a.md")).toBe("");

    expect(resolveTextDocumentSubtype("spec.pdf")).toBe("pdf");
    expect(resolveTextDocumentSubtype("spec.docx")).toBe("docx");
    expect(resolveTextDocumentSubtype("spec.md")).toBe("markdown");
  });

  it("extracts leading headings and resolves readable titles without leaking internal ids", () => {
    expect(extractLeadingMarkdownHeading("# **春季发布会** 方案\n正文")).toBe("春季发布会 方案");
    expect(extractLeadingMarkdownHeading("# canvas-basic-text-abc123\n正文")).toBeUndefined();
    expect(extractLeadingMarkdownHeading("## 二级标题\n正文", 2)).toBe("二级标题");

    expect(
      resolveTextDocumentTitle({
        title: "canvas-basic-text-9a8b7c",
        text: "![cover](a.png)\n# 产品定位梳理\n第二行",
        fallback: "文本",
      }),
    ).toBe("产品定位梳理");
    expect(
      resolveTextDocumentTitle({
        title: "",
        text: "",
        fallback: "文本",
      }),
    ).toBe("文本");
  });

  it("computes unified char count, word count, and reading time across CJK and Latin text", () => {
    const sample = "# 标题\n\n这是 **测试** content ![img](a.png)";
    expect(countTextDocumentChars(sample)).toBe(13);
    const stats = computeTextDocumentStats(sample, 1);
    expect(stats).toEqual({
      chars: 13,
      words: 7,
      readingMinutes: 1,
      headings: 1,
    });
    expect(computeTextDocumentStats("", 0)).toEqual({
      chars: 0,
      words: 0,
      readingMinutes: 0,
      headings: 0,
    });
  });

  it("sanitizes export filenames and renders printable Markdown HTML safely", () => {
    expect(sanitizeDocumentFileName("Linear 设计系统 / 官网拆解.md", "document")).toBe(
      "Linear 设计系统 - 官网拆解",
    );
    expect(sanitizeDocumentFileName("///", "fallback")).toBe("fallback");

    const bodyHtml = markdownToPrintableHtml(
      "# <script>alert(1)</script>\n\n| 列A | 列B |\n| --- | --- |\n| **值1** | `code` |\n",
    );
    expect(bodyHtml).not.toContain("<script>");
    expect(bodyHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(bodyHtml).toContain("<table><thead><tr><th>列A</th><th>列B</th></tr></thead>");
    expect(bodyHtml).toContain("<strong>值1</strong>");
    expect(bodyHtml).toContain("<code>code</code>");

    const fullDoc = buildPrintableDocumentHtml({ title: "季度复盘", bodyHtml });
    expect(fullDoc).toContain("<title>季度复盘</title>");
    expect(fullDoc).toContain("@page");
  });
});
