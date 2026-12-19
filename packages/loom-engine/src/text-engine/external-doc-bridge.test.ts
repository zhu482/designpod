import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  parseFeishuDocOutput,
  prepareMarkdownForFeishuPublish,
  readExternalDocLink,
  writeExternalDocLink,
} from "./external-doc-bridge.js";

describe("external-doc-bridge", () => {
  const tmpDirs: string[] = [];

  function makeWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "ext-doc-bridge-"));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rewrites workspace and loom file-url images to @./ upload refs and promotes leading hero cover", () => {
    const ws = makeWorkspace();
    mkdirSync(join(ws, "outputs/images"), { recursive: true });
    writeFileSync(join(ws, "outputs/images/cover hero.png"), "fake-png");
    writeFileSync(join(ws, "outputs/images/arch.png"), "fake-png");

    const md = [
      "# Q2 产品增长提案",
      "",
      "![主视觉封面](outputs/images/cover hero.png)",
      "",
      "## 核心架构",
      "",
      "![系统架构](/api/loom/agents/chief/files/outputs/images/arch.png)",
      "",
      "![缺失的本地图](/api/loom/agents/chief/files/outputs/images/missing.png)",
      "",
      "![公网配图](https://example.com/banner.png)",
    ].join("\n");

    const prepared = prepareMarkdownForFeishuPublish(md, { workspaceRoot: ws });
    expect(prepared.title).toBe("Q2 产品增长提案");
    expect(prepared.coverImageRelPath).toBe("outputs/images/cover hero.png");
    expect(prepared.localImageCount).toBe(2);
    expect(prepared.markdown).toContain("![主视觉封面](<@./outputs/images/cover hero.png>)");
    expect(prepared.markdown).toContain("![系统架构](@./outputs/images/arch.png)");
    expect(prepared.markdown).not.toContain("/api/loom/");
    expect(prepared.markdown).toContain("[缺失的本地图]");
    expect(prepared.markdown).toContain("![公网配图](https://example.com/banner.png)");
    expect(prepared.markdown).not.toMatch(/^#\s+Q2 产品增长提案/);
  });

  it("parses JSON and plain-text outputs from lark-cli and persists sidecar links", () => {
    const jsonParsed = parseFeishuDocOutput(
      JSON.stringify({
        ok: true,
        data: {
          document_id: "doxcn123456",
          url: "https://example.feishu.cn/docx/doxcn123456",
          title: "发布会方案",
          markdown: "## 第一章\n\n正文内容",
        },
      }),
    );
    expect(jsonParsed.docId).toBe("doxcn123456");
    expect(jsonParsed.url).toBe("https://example.feishu.cn/docx/doxcn123456");
    expect(jsonParsed.markdown).toContain("正文内容");

    // Real lark-cli docs +fetch schema returns data.document.{content, document_id} without a separate title key.
    const realFetchParsed = parseFeishuDocOutput(
      JSON.stringify({
        ok: true,
        identity: "user",
        data: {
          document: {
            document_id: "KgrmdCHTvo5IRKxUqWhc0imSnXd",
            revision_id: 7,
            content: "# 用户打开你的内容，内心走了三道审判\n\n### 开篇\n\n正文内容。",
          },
        },
      }),
    );
    expect(realFetchParsed.docId).toBe("KgrmdCHTvo5IRKxUqWhc0imSnXd");
    expect(realFetchParsed.title).toBe("用户打开你的内容，内心走了三道审判");
    expect(realFetchParsed.markdown).toContain("正文内容");

    const ws = makeWorkspace();
    writeExternalDocLink(ws, "./sources/text/plan.md", {
      app: "feishu",
      docId: "doxcn123456",
      url: "https://example.feishu.cn/docx/doxcn123456",
      title: "发布会方案",
      syncedAt: "2026-12-18T11:00:00.000Z",
    });
    const loaded = readExternalDocLink(ws, "sources/text/plan.md");
    expect(loaded?.docId).toBe("doxcn123456");
    expect(loaded?.url).toBe("https://example.feishu.cn/docx/doxcn123456");
  });
});
