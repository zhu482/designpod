import { describe, expect, it } from "vitest";
import { extractProjectIdFromPromptText } from "../../../../../packages/loom-engine/src/canvas-context";
import {
  encodeHiddenContextPrompt,
  DESIGNPOD_HIDDEN_CONTEXT_END,
  DESIGNPOD_HIDDEN_CONTEXT_START,
  parseInlineUserMentions,
  parseUserMessageDisplay,
} from "./chat-message-display";

describe("chat-message-display", () => {
  it("leaves plain user messages untouched", () => {
    const raw = "帮我整理一下今天的灵感\n保留三点核心";
    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [],
      body: raw,
      hasHiddenContext: false,
    });
  });

  it("roundtrips hidden context while keeping project_id extractable on the backend", () => {
    const encoded = encodeHiddenContextPrompt({
      visibleText: "帮我换个更克制的标题",
      hiddenContext: "[当前聚焦项目：品牌升级 (project_id: proj-123)]\nDOM html snippet...",
      tags: [
        { kind: "focus", label: "品牌升级" },
        { kind: "scope", label: "当前页面 · landing.html" },
      ],
    });

    expect(encoded).toContain(DESIGNPOD_HIDDEN_CONTEXT_START);
    expect(encoded).toContain(DESIGNPOD_HIDDEN_CONTEXT_END);
    expect(extractProjectIdFromPromptText(encoded)).toBe("proj-123");

    expect(parseUserMessageDisplay(encoded)).toEqual({
      tags: [
        { kind: "focus", label: "品牌升级" },
        { kind: "scope", label: "当前页面 · landing.html" },
      ],
      body: "帮我换个更克制的标题",
      hasHiddenContext: true,
    });
  });

  it("parses legacy project focus and side-question prefixes cleanly", () => {
    const raw =
      "[当前聚焦项目：未命名项目 1 (project_id: proj-1)]\n[旁问 · 请简短直接回答以下插话问题，不要偏离或重置当前主线任务]\n字体建议用什么？";
    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [
        { kind: "focus", label: "未命名项目 1" },
        { kind: "side", label: "Side question" },
      ],
      body: "字体建议用什么？",
      hasHiddenContext: true,
    });
  });

  it("parses legacy webpage selection prompts and strips HTML blocks", () => {
    const raw = [
      "[当前网页编辑指令 · 仅修改当前页面：index.html (pages/index.html)]",
      "作用域要求：请仅针对当前这一个网页文件进行修改和回写。",
      "选中区块 1：section#hero · 首屏（DOM 路径：body > section#hero）",
      "```html\n<section>Hero</section>\n```",
      "修改要求：\n把主标题改短一点",
    ].join("\n\n");

    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [
        { kind: "scope", label: "Current page · index.html" },
        { kind: "selection", label: "section#hero · 首屏" },
      ],
      body: "把主标题改短一点",
      hasHiddenContext: true,
    });
  });

  it("strips legacy artifact write instructions and upstream attachment dumps", () => {
    const raw = [
      "生成一份官网首页",
      "【上游附件：brief.md】\n一大段参考文档正文...",
      '[画布落盘要求：请务必使用 loom_canvas(action="write_file") 工具保存最终完整 HTML...]',
    ].join("\n\n");

    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [{ kind: "attachment", label: "Includes upstream assets" }],
      body: "生成一份官网首页",
      hasHiddenContext: true,
    });
  });

  it("strips serialized multiline /Skill prefix into a structured skill tag", () => {
    const raw = "/Loom Workflow Creator\n帮我搭建一个小 红书新品种草图文流";
    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [{ kind: "skill", label: "Loom Workflow Creator" }],
      body: "帮我搭建一个小 红书新品种草图文流",
      hasHiddenContext: true,
    });
  });

  it("strips single-line /Skill prefix before CJK prompt without touching unix paths", () => {
    const raw =
      "/Loom Workflow Creator 帮我搭建一个「小红书新品种草图文流」：手动输入产品卖点。";
    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [{ kind: "skill", label: "Loom Workflow Creator" }],
      body: "帮我搭建一个「小红书新品种草图文流」：手动输入产品卖点。",
      hasHiddenContext: true,
    });

    const unixPath = "/Users/alice/Desktop/brief.md\n请帮我看一下这个文件";
    expect(parseUserMessageDisplay(unixPath)).toEqual({
      tags: [],
      body: unixPath,
      hasHiddenContext: false,
    });
  });

  it("strips Loom slash command brackets into a clean command tag", () => {
    const raw = "[创作指令：请在当前画布生成可交互网页/原型卡片]\n做一页极简科技风落地页";
    expect(parseUserMessageDisplay(raw)).toEqual({
      tags: [{ kind: "command", label: "Generate interactive webpage" }],
      body: "做一页极简科技风落地页",
      hasHiddenContext: true,
    });
  });

  it("splits inline @mentions cleanly while ignoring email addresses", () => {
    expect(
      parseInlineUserMentions("参考 @主视觉海报 并抄送 alice@example.com 给 @文案策划"),
    ).toEqual([
      { type: "text", text: "参考 " },
      { type: "mention", text: "@主视觉海报" },
      { type: "text", text: " 并抄送 alice@example.com 给 " },
      { type: "mention", text: "@文案策划" },
    ]);
  });
});
