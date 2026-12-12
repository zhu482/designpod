import { describe, expect, it } from "vitest";
import {
  extractRecalledAssetIds,
  parseLoomFocusPrefix,
  splitStructuredPayloads,
  stripLoomFocusPrefix,
} from "./chat/index.js";
import {
  decodeLoomCanvasFileList,
  decodeLoomCollectorBrowserState,
  decodeLoomPersonalAsset,
  decodeLoomProjectSummary,
} from "./decoding/index.js";
import {
  assetMetadataYaml,
  buildLibraryKnowledgeGraph,
  classifyLibraryAsset,
  parseAssetMetadataYaml,
  parseDelimitedPreview,
  parseProsePreview,
  personalAssetToStoredRow,
  resolveInspectorModalityProfile,
} from "./library/index.js";

describe("@designpod/canvas-contracts modularization suites", () => {
  it("decodes Loom wire boundaries safely", () => {
    const fileList = decodeLoomCanvasFileList({
      files: [{ path: "outputs/pages/index.html", size: 512, mtimeMs: 1700000000000, mimeType: "text/html" }],
    });
    expect(fileList.files).toHaveLength(1);
    expect(fileList.files[0]?.path).toBe("outputs/pages/index.html");

    const project = decodeLoomProjectSummary({
      id: "proj-1",
      title: "发布会视觉",
      createdAt: "2026-11-29T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z",
      isDefault: false,
      cardCount: 5,
      stage: "explore",
    });
    expect(project.id).toBe("proj-1");
    expect(project.stage).toBe("explore");

    const collector = decodeLoomCollectorBrowserState({
      url: "https://example.com",
      title: "Inspiration",
      loading: false,
      canGoBack: true,
      canGoForward: false,
      visible: true,
    });
    expect(collector.url).toBe("https://example.com");
    expect(collector.canGoBack).toBe(true);
  });

  it("parses Loom chat focus prefixes, structured payloads, and recalled asset IDs", () => {
    const rawMsg = "[聚焦项目：品牌升级 (projectId: p-1) / 作品：deck.html]\n帮我改封面";
    const parsedFocus = parseLoomFocusPrefix(rawMsg);
    expect(parsedFocus.focus?.projectTitle).toBe("品牌升级");
    expect(parsedFocus.focus?.filePath).toBe("deck.html");
    expect(stripLoomFocusPrefix(rawMsg)).toBe("帮我改封面");

    const segments = splitStructuredPayloads(
      JSON.stringify({
        aspectRatio: "16:9",
        shots: [{ id: "s1", description: "开场镜头" }],
      }),
    );
    expect(segments.some((s) => s.type === "payload")).toBe(true);

    const recalled = extractRecalledAssetIds("参考了资料 pa_demo123456", []);
    expect(recalled).toContain("pa_demo123456");
  });

  it("roundtrips YAML asset metadata, classifies cards, and builds knowledge graphs", () => {
    const sampleAsset = decodeLoomPersonalAsset({
      id: "a-1",
      owner: "local-personal",
      kind: "image",
      name: "英雄海报",
      parentId: null,
      spaceId: "brand",
      description: "2026 春季发布会主视觉",
      style: "极简几何",
      usage: "官网首屏",
      tags: ["品牌", "发布会"],
      aiTags: ["高对比"],
      favorite: true,
      rating: 5,
      prompt: { text: "minimal geometric hero poster", versionId: "v1", generatedAt: 1700000000000 },
      source: { projectId: "proj-1", filename: "hero.png" },
      versions: [{ id: "v1", hash: "abc", filename: "hero.png", mime: "image/png", size: 1024, createdAt: 1700000000000 }],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      deletedAt: null,
      revision: 1,
    });

    const yaml = assetMetadataYaml(sampleAsset);
    const parsed = parseAssetMetadataYaml(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.name).toBe("英雄海报");
      expect(parsed.value.style).toBe("极简几何");
      expect(parsed.value.usage).toBe("官网首屏");
      expect(parsed.value.tags).toEqual(["品牌", "发布会"]);
    }

    const modality = resolveInspectorModalityProfile(sampleAsset);
    expect(modality.badgeZh).toBeTruthy();

    expect(
      classifyLibraryAsset({
        name: "brand-tokens.json",
        kind: "file",
        mimeType: "application/json",
        previewKind: "text",
      }),
    ).toBe("code");

    const prose = parseProsePreview("spec.md", "# 设计规范\n正文第一段内容\n- 列表项");
    expect(prose?.kind).toBe("prose");
    if (prose?.kind === "prose") {
      expect(prose.title).toBe("设计规范");
    }

    const table = parseDelimitedPreview("模块,负责人,状态\n画布,Loom,已完成\nPPT,Loom,已完成", ",");
    expect(table?.kind).toBe("table");
    if (table?.kind === "table") {
      expect(table.headers).toEqual(["模块", "负责人", "状态"]);
      expect(table.rows).toHaveLength(2);
    }

    const secondAsset = { ...sampleAsset, id: "a-2", name: "演示稿 B", kind: "slides" as const };
    const agentNames = new Map([["proj-1", "视觉总监"]]);
    const row1 = personalAssetToStoredRow(sampleAsset, agentNames);
    const row2 = personalAssetToStoredRow(secondAsset, agentNames);
    const graph = buildLibraryKnowledgeGraph({
      files: [
        { ...row1, agentId: "bot-1" },
        { ...row2, agentId: "bot-1" },
      ],
      personalByRowId: new Map([
        [row1.id, sampleAsset],
        [row2.id, secondAsset],
      ]),
      agents: [{ id: "bot-1", name: "视觉总监" }],
      folders: [],
      folderOfFile: () => undefined,
      manualLinks: [],
      showConcepts: true,
      showLineage: true,
      showAgents: true,
      showFolders: true,
      isZh: true,
    });
    expect(graph.nodes.length).toBeGreaterThanOrEqual(4);
    expect(graph.edges.length).toBeGreaterThanOrEqual(4);
  });
});
