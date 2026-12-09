import { describe, expect, it } from "vitest";
import { renderCachedMarkdownHtml } from "./ResultCard";

describe("ResultCard renderCachedMarkdownHtml", () => {
  it("renders color spans, highlights, underline, and linked doc pills without leaking raw HTML tags", () => {
    const md = [
      '这是 <span style="color: #c62222; background-color: #fef3c7">**红色高亮**</span> 与 <u>下划线</u>。',
      "",
      "参考 [需求文档](loom-doc://doc/loom-doc-ZGVzaWduL2EubWQ)",
      "",
      "| 列1 | 列2 |",
      "| --- | --- |",
      "| 值A | 值B |",
      '<!-- loom-db: {"v":1,"columns":[],"views":[{"mode":"kanban"}]} -->',
    ].join("\n");

    const html = renderCachedMarkdownHtml(md);
    expect(html).toContain('<span style="color:#c62222;background-color:#fef3c7"><strong>红色高亮</strong></span>');
    expect(html).toContain("<u>下划线</u>");
    expect(html).toContain('<span class="loom-card-doc-pill">需求文档</span>');
    expect(html).not.toContain("loom-db");
    expect(html).toContain("<table>");
  });

  it("maps legacy var(--affine-text-highlight-*) spans and escapes unsafe HTML", () => {
    const md = [
      '<span style="color: var(--affine-text-highlight-foreground-blue, #2159d3)">蓝字</span>',
      "",
      '<script>alert(1)</script><img src=x onerror=alert(2)>',
      "",
      "```html",
      '<span style="color: red">code literal</span>',
      "```",
    ].join("\n");

    const html = renderCachedMarkdownHtml(md);
    expect(html).toContain('<span style="color:#2159d3">蓝字</span>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;span style=&quot;color: red&quot;&gt;code literal&lt;/span&gt;");
  });

  it("supports aligned paragraphs and headings safely while still blocking XSS", () => {
    const md = '<p align="center">居中 **文本**</p>\n\n<script>xss()</script>';
    const html = renderCachedMarkdownHtml(md);
    expect(html).toContain('<p style="text-align:center">居中 <strong>文本</strong></p>');
    expect(html).not.toContain("<script>");
  });
});
