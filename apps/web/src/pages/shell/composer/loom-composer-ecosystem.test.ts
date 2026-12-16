// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { LoomWorkflowSummary } from "@designpod/canvas-contracts/workflow-graph";
import { describe, expect, it } from "vitest";
import { encodeLoomAgentFileUrl } from "../../../lib/loom/loom-api-client";

i18n.load("en", {});
i18n.activate("en");
import {
  buildDesignSystemMentions,
  buildLibraryAssetMentions,
  buildLoomMentionContextBlock,
  buildWorkflowMentions,
  extractCanvasCardMentions,
  extractMentionDesignSystemId,
  filterLoomSlashCommands,
  DESIGNPOD_SLASH_COMMANDS,
} from "./loom-composer-ecosystem";

describe("loom-composer-ecosystem", () => {
  it("extracts canvas cards with thumbnails and localized subtitles", () => {
    const state = {
      workbenchImages: [
        {
          id: "img-1",
          title: "一只柴犬",
          status: "ready",
          ratio: "1:1",
          path: "media/shiba 1.png",
          prompt: "午后日光下的柴犬",
        },
        {
          id: "img-failed",
          title: "失败卡片",
          status: "failed",
          path: "media/broken.png",
        },
      ],
      workbenchBasicNodes: [
        {
          id: "deck-1",
          kind: "page",
          format: "presentation",
          title: "品牌发布会",
          text: "10 页视觉方案",
        },
      ],
    };

    const mentions = extractCanvasCardMentions(state, "proj-1", "bot-chief");
    expect(mentions).toHaveLength(3);
    expect(mentions[0]).toMatchObject({
      kind: "canvas_card",
      id: "img-1",
      name: "一只柴犬",
      projectId: "proj-1",
      cardKind: "image",
      previewUrl: "/api/loom/files/agent/bot-chief/media/shiba%201.png",
      filePath: "media/shiba 1.png",
      subtitle: "Current canvas · Image · 1:1",
    });
    expect(mentions[1]?.previewUrl).toBeUndefined();
    expect(mentions[2]).toMatchObject({
      kind: "canvas_card",
      id: "deck-1",
      name: "品牌发布会",
      cardKind: "presentation",
      subtitle: "Current canvas · Slides",
    });
  });

  it("normalizes loom-file:// and legacy /api/files URLs into browser-loadable /api/loom/files paths", () => {
    expect(
      encodeLoomAgentFileUrl(
        "bot-chief",
        "loom-file://agent/bot-chief/outputs/images/visual-mxd6ccim-f5up.png?v=1",
      ),
    ).toBe("/api/loom/files/agent/bot-chief/outputs/images/visual-mxd6ccim-f5up.png?v=1");
    expect(
      encodeLoomAgentFileUrl(
        "bot-chief",
        "loom-file://remote/srv-1/agent/bot-chief/outputs/images/dog.png",
      ),
    ).toBe("/api/loom/files/agent/bot-chief/outputs/images/dog.png");
    expect(
      encodeLoomAgentFileUrl("bot-chief", "loom-file://personal-asset/asset-1/v1"),
    ).toBe("/api/loom/files/personal-asset/asset-1/v1");
    expect(
      encodeLoomAgentFileUrl("bot-chief", "/api/files?path=outputs%2Fimages%2Fdog%201.png"),
    ).toBe("/api/loom/files/agent/bot-chief/outputs/images/dog%201.png");
    expect(
      encodeLoomAgentFileUrl(
        "bot-chief",
        "/api/projects/proj-1/files?path=outputs%2Fimages%2Fdog.png",
      ),
    ).toBe("/api/loom/files/agent/bot-chief/outputs/images/dog.png");
  });

  it("builds library asset & workflow mentions and skips deleted assets", () => {
    const assets = [
      {
        id: "asset-1",
        owner: "local-personal",
        kind: "image",
        name: "主视觉参考",
        parentId: null,
        description: "浅雾灰极简风格",
        tags: [],
        favorite: false,
        source: { kind: "upload" },
        versions: [{ id: "v1" }],
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
        revision: 1,
      },
      {
        id: "asset-deleted",
        owner: "local-personal",
        kind: "text",
        name: "已删除文档",
        parentId: null,
        description: "",
        tags: [],
        favorite: false,
        source: { kind: "upload" },
        versions: [],
        createdAt: 1,
        updatedAt: 1,
        deletedAt: 123,
        revision: 1,
      },
    ] as unknown as LoomPersonalAsset[];

    const workflows = [
      {
        workflow: {
          id: "wf-1",
          name: "电商详情图流水线",
          description: "自动生成白底与场景图",
          nodes: [{ id: "n1" }, { id: "n2" }],
          edges: [],
          createdAt: 1,
          updatedAt: 1,
        },
        latestRun: null,
        runCount: 0,
      },
    ] as unknown as LoomWorkflowSummary[];

    const assetMentions = buildLibraryAssetMentions(assets);
    expect(assetMentions).toHaveLength(1);
    expect(assetMentions[0]).toMatchObject({
      kind: "library_asset",
      id: "asset-1",
      name: "主视觉参考",
      previewUrl: "/api/loom/files/personal-asset/asset-1/v1",
      subtitle: "Library · Image",
    });

    const wfMentions = buildWorkflowMentions(workflows);
    expect(wfMentions).toHaveLength(1);
    expect(wfMentions[0]).toMatchObject({
      kind: "workflow",
      id: "wf-1",
      name: "电商详情图流水线",
      subtitle: "Workflow · 2 nodes",
    });

    const block = buildLoomMentionContextBlock(
      [...assetMentions, ...wfMentions],
      new Map([["asset-1", ".loom/assets/ref.png"]]),
    );
    expect(block).toContain("[引用资料库资产：name: 主视觉参考, asset_id: asset-1");
    expect(block).toContain("workspace_file: .loom/assets/ref.png");
    expect(block).toContain("[引用工作流：name: 电商详情图流水线, workflow_id: wf-1");
  });

  it("filters Loom slash commands by command, label, aliases, and start-only descriptions", () => {
    expect(
      filterLoomSlashCommands({ start: 0, query: "ppt" }, DESIGNPOD_SLASH_COMMANDS).map((c) => c.id),
    ).toContain("create-presentation");
    expect(
      filterLoomSlashCommands({ start: 0, query: "生图" }, DESIGNPOD_SLASH_COMMANDS).map((c) => c.id),
    ).toEqual(["create-image"]);
    // Mid-message ignores description-only matches
    const mid = filterLoomSlashCommands({ start: 5, query: "幻灯片" }, DESIGNPOD_SLASH_COMMANDS);
    expect(mid.map((c) => c.id)).toContain("create-presentation"); // matched alias
    expect(filterLoomSlashCommands({ start: 5, query: "沉淀保存" }, DESIGNPOD_SLASH_COMMANDS)).toEqual(
      [],
    );
    expect(
      filterLoomSlashCommands({ start: 0, query: "设计规范" }, DESIGNPOD_SLASH_COMMANDS).map((c) => c.id),
    ).toContain("pick-design-system");
  });

  it("extracts design-system canvas cards, builds library design-system mentions, and injects full DESIGN.md", () => {
    const canvasMentions = extractCanvasCardMentions(
      {
        workbenchBasicNodes: [
          {
            id: "node-ds-1",
            kind: "design-system",
            title: "Railway Dark Studio",
            designSystemId: "ds-railway-1",
            designSystemSnapshot: {
              coverImageUrl: "/api/loom/design-systems/media/railway.png",
              description: "Matte dark studio tokens",
            },
          },
        ],
      },
      "proj-1",
      "bot-chief",
    );
    expect(canvasMentions[0]).toMatchObject({
      kind: "canvas_card",
      cardKind: "design-system",
      filePath: "design-system:ds-railway-1",
      subtitle: "Current canvas · Design System",
    });
    expect(extractMentionDesignSystemId(canvasMentions[0]!)).toBe("ds-railway-1");

    const dsMentions = buildDesignSystemMentions([
      {
        id: "ref-preset-1",
        name: "Editorial Light",
        description: "Crisp light palette",
        isPreset: true,
        displayFont: "Inter",
        tags: ["官方精选"],
      } as unknown as DesignSystemAssetSummary,
      {
        id: "ds-my-1",
        name: "My Extracted Brand",
        description: "Extracted from live browser",
        isPreset: false,
        displayFont: "Plus Jakarta Sans",
        tags: ["我的提取"],
      } as unknown as DesignSystemAssetSummary,
    ]);
    expect(dsMentions.map((m) => m.id)).toEqual(["ds:ds-my-1", "ds:ref-preset-1"]);
    expect(extractMentionDesignSystemId(dsMentions[0]!)).toBe("ds-my-1");

    const block = buildLoomMentionContextBlock(
      [dsMentions[0]!],
      undefined,
      new Map([["ds-my-1", { name: "My Extracted Brand", markdown: "# DESIGN.md\nprimary: #141518" }]]),
    );
    expect(block).toContain("[引用设计规范：My Extracted Brand（id: ds-my-1）]");
    expect(block).toContain("primary: #141518");
  });

  it("includes P0 slash commands for Figma, clip editing, export, browser collect, and diagnostics", () => {
    const ids = DESIGNPOD_SLASH_COMMANDS.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "import-figma",
        "edit-clip",
        "export-artifact",
        "browser-collect",
        "workspace-diagnostics",
      ]),
    );
    const diag = filterLoomSlashCommands({ start: 0, query: "/诊断" }, DESIGNPOD_SLASH_COMMANDS);
    expect(diag[0]?.id).toBe("workspace-diagnostics");
    expect(diag[0]?.buildPrompt?.("")).toContain("loom_media(action='list_models'");
  });
});
