import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import {
  exportHtmlOrMarkdownToPdf,
  exportPresentationHtmlToPptxBytes,
  exportTableToFormat,
} from "./artifact-export.js";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("exportPresentationHtmlToPptxBytes", () => {
  it("packages slides, speaker notes, and embedded images into a valid OpenXML .pptx zip", () => {
    const html = `<!doctype html><html><body>
      <section class="loom-slide" data-loom-slide="1" data-slide-title="封面" data-speaker-notes="开场白：欢迎来到演示">
        <h1>Loom Studio</h1>
        <p>无限画布与多模态协作</p>
        <img src="${TINY_PNG_DATA_URI}" alt="hero" />
      </section>
      <section class="loom-slide" data-loom-slide="2" data-slide-title="架构对比" data-speaker-notes="重点强调端云一体">
        <h2>核心优势</h2>
        <ul><li>实时协同</li><li>一键导出 PPTX</li></ul>
      </section>
    </body></html>`;

    const result = exportPresentationHtmlToPptxBytes(html, {
      title: "产品发布会",
      aspectRatio: "4:3",
    });

    expect(result.slideCount).toBe(2);
    expect(result.bytes.byteLength).toBeGreaterThan(500);

    const archive = unzipSync(result.bytes);
    expect(archive["[Content_Types].xml"]).toBeDefined();
    expect(archive["ppt/presentation.xml"]).toBeDefined();
    expect(archive["ppt/slides/slide1.xml"]).toBeDefined();
    expect(archive["ppt/slides/slide2.xml"]).toBeDefined();
    expect(archive["ppt/notesSlides/notesSlide1.xml"]).toBeDefined();
    expect(archive["ppt/media/image1.png"]).toBeDefined();

    const slide1Xml = strFromU8(archive["ppt/slides/slide1.xml"]!);
    expect(slide1Xml).toContain("Loom Studio");
    expect(slide1Xml).toContain("无限画布与多模态协作");

    const notes1Xml = strFromU8(archive["ppt/notesSlides/notesSlide1.xml"]!);
    expect(notes1Xml).toContain("开场白：欢迎来到演示");

    const presXml = strFromU8(archive["ppt/presentation.xml"]!);
    expect(presXml).toContain("p:sldSz");
  });
});

describe("exportTableToFormat", () => {
  it("converts CSV cleanly to normalized CSV, TSV, and JSON records", () => {
    const input = '模块,状态,负责人\n"无限画布, 编辑器",已完成,Alice\n音频引擎,进行中,Bob\n';

    const csvOut = exportTableToFormat(input, "csv");
    expect(csvOut).toContain('"无限画布, 编辑器",已完成,Alice');

    const tsvOut = exportTableToFormat(input, "tsv");
    expect(tsvOut).toContain("无限画布, 编辑器\t已完成\tAlice");

    const jsonOut = JSON.parse(exportTableToFormat(input, "json")) as Array<Record<string, string>>;
    expect(jsonOut).toEqual([
      { 模块: "无限画布, 编辑器", 状态: "已完成", 负责人: "Alice" },
      { 模块: "音频引擎", 状态: "进行中", 负责人: "Bob" },
    ]);
  });
});

describe("exportHtmlOrMarkdownToPdf", () => {
  it(
    "exports markdown to a valid PDF file when headless browser is available, or throws a clear error",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "loom-pdf-test-"));
      tempDirs.push(dir);
      const outPdf = join(dir, "report.pdf");

      try {
        const res = await exportHtmlOrMarkdownToPdf(
          "# 测试报告\n\n- 第1条结论\n- 第2条建议\n",
          {
            format: "markdown",
            title: "测试报告",
            outputPath: outPdf,
          },
        );
        expect(res.ok).toBe(true);
        expect(res.bytes).toBeGreaterThan(100);
        expect(existsSync(outPdf)).toBe(true);
        expect(readFileSync(outPdf).subarray(0, 4).toString("utf8")).toBe("%PDF");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        expect(message).toMatch(/agent-browser|Chrome|Chromium/i);
      }
    },
    20_000,
  );
});
