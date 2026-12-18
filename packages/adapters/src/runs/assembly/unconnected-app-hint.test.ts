import { describe, expect, it } from "vitest";
import { buildConnectedAppCliHint, buildUnconnectedAppHint } from "./unconnected-app-hint.js";

describe("buildUnconnectedAppHint", () => {
  it("detects unconnected MasterGo and Feishu URLs and emits connect_app guidance", () => {
    const hint = buildUnconnectedAppHint(
      "请参考 https://mastergo.com/file/12345 和 https://team.feishu.cn/docx/abc",
      {
        mcpEndpoints: new Set(),
        mcpSlugs: new Set(),
        cliIds: new Set(),
      },
    );
    expect(hint).toContain("<unconnected_app_hint>");
    expect(hint).toContain('MasterGo (app="mastergo")');
    expect(hint).toContain('Feishu (app="feishu")');
    expect(hint).toContain('call connect_app with app="mastergo"');
  });

  it("ignores public marketing homepages like https://linear.app shared for design inspiration", () => {
    const empty = {
      mcpEndpoints: new Set<string>(),
      mcpSlugs: new Set<string>(),
      cliIds: new Set<string>(),
    };
    expect(buildUnconnectedAppHint("帮我分析 https://linear.app 官网设计规范", empty)).toBeUndefined();
    expect(
      buildUnconnectedAppHint("参考 https://linear.app/features 的暗色质感做落地页", empty),
    ).toBeUndefined();
    const deep = buildUnconnectedAppHint("看下这个 issue https://linear.app/acme/issue/ENG-42", empty);
    expect(deep).toContain('Linear (app="linear")');
  });

  it("returns undefined once the matching app is connected", () => {
    const hint = buildUnconnectedAppHint("看下 https://mastergo.com/file/12345", {
      mcpEndpoints: new Set(),
      mcpSlugs: new Set(["mastergo"]),
      cliIds: new Set(["mastergo"]),
    });
    expect(hint).toBeUndefined();
  });

  it("ignores unrelated public webpage URLs", () => {
    const hint = buildUnconnectedAppHint("Clone https://example.com/landing", {
      mcpEndpoints: new Set(),
      mcpSlugs: new Set(),
      cliIds: new Set(),
    });
    expect(hint).toBeUndefined();
  });

  it("detects plain brand-name capability questions like MasterGo and triggers connect_app", () => {
    const hint = buildUnconnectedAppHint("你现在支持 mastergo 吗", {
      mcpEndpoints: new Set(),
      mcpSlugs: new Set(),
      cliIds: new Set(),
    });
    expect(hint).toContain("<unconnected_app_hint>");
    expect(hint).toContain('MasterGo (app="mastergo")');
    expect(hint).toContain('Call connect_app with app="mastergo" ONLY when');
    expect(hint).toContain("Do NOT call connect_app when");
  });

  it("skips mention hint once already connected and ignores generic words", () => {
    expect(
      buildUnconnectedAppHint("你现在支持 mastergo 吗", {
        mcpEndpoints: new Set(),
        mcpSlugs: new Set(),
        cliIds: new Set(["mastergo"]),
      }),
    ).toBeUndefined();
    expect(
      buildUnconnectedAppHint("帮我做一个 3D 动效海报，带项目管理看板", {
        mcpEndpoints: new Set(),
        mcpSlugs: new Set(),
        cliIds: new Set(),
      }),
    ).toBeUndefined();
  });

  it("emits connected_app_cli_hint with loom_app_cli when Feishu is connected and referenced", () => {
    const connected = {
      mcpEndpoints: new Set<string>(),
      mcpSlugs: new Set<string>(),
      cliIds: new Set<string>(["feishu"]),
    };
    const prompt = "帮我读取这篇飞书文档 https://team.feishu.cn/docx/abc123";
    expect(buildUnconnectedAppHint(prompt, connected)).toBeUndefined();

    const hint = buildConnectedAppCliHint(prompt, connected);
    expect(hint).toContain("<connected_app_cli_hint>");
    expect(hint).toContain('app="feishu"');
    expect(hint).toContain("loom_app_cli");
    expect(hint).toContain("docs");
    expect(hint).toContain("+fetch");
  });

  it("skips connected_app_cli_hint when the referenced CLI is not connected", () => {
    expect(
      buildConnectedAppCliHint("帮我读下飞书文档", {
        mcpEndpoints: new Set(),
        mcpSlugs: new Set(),
        cliIds: new Set(),
      }),
    ).toBeUndefined();
  });
});
