import { describe, expect, it } from "vitest";
import {
  base64ToBytes,
  buildIncrementalVideoExportPath,
  bytesToBase64,
  formatSlideSelectionPrompt,
  formatWebSelectionPrompt,
  parseStoryboardDetailView,
} from "../panels";
import { timelineManifestPathForNode } from "../video";
import {
  aggregateBotProjectStats,
  parseCanvasCardsFromStateJson,
  pollPendingArtifactTasks,
  reconcilePendingTextTasks,
  sanitizeOpenProjectIds,
  serializeLoomChatTagReference,
} from "./index";

describe("loom-canvas-host workspace and panel helpers", () => {
  it("roundtrips binary base64 and parses storyboard JSON", () => {
    const sample = new Uint8Array([0, 1, 2, 127, 255]);
    expect(Array.from(base64ToBytes(bytesToBase64(sample)))).toEqual(Array.from(sample));

    const sb = parseStoryboardDetailView(
      JSON.stringify({
        aspectRatio: "16:9",
        visualStyle: "胶片纪实",
        assets: [{ id: "c1", kind: "character", name: "主角", description: "风衣造型" }],
        shots: [
          { id: "s1", description: "街角远景", shotSize: "远景", cameraMovement: "推镜", durationSec: 5 },
          { id: "s2", description: "转身特写", durationSec: 3 },
        ],
      }),
    );
    expect(sb).not.toBeNull();
    expect(sb?.totalSeconds).toBe(8);
    expect(sb?.shots).toHaveLength(2);
    expect(sb?.assets[0]?.name).toBe("主角");
  });

  it("formats slide, web, and video export helpers", () => {
    const slidePrompt = formatSlideSelectionPrompt("deck.html", "deck.html", 1, 6, {
      tag: "h2",
      label: "核心指标",
      text: "增长 120%",
      html: "<h2>增长 120%</h2>",
    });
    expect(slidePrompt).toContain("第 2/6 页");

    const webPrompt = formatWebSelectionPrompt("index.html", "index.html", {
      tag: "section",
      path: "body > section",
      label: "Hero",
      text: "Welcome",
      html: "<section>Welcome</section>",
    });
    expect(webPrompt).toContain("<section> Hero");

    const manifestPath = timelineManifestPathForNode("node-1");
    const videoOut = buildIncrementalVideoExportPath(manifestPath, "out.mp4", "宣传片");
    expect(videoOut).toMatch(/^outputs\/videos\/宣传片-edit-\d{14}\.mp4$/);
  });

  it("reconciles canvas text/artifact tasks and aggregates project dashboard metrics", async () => {
    const textOutcome = reconcilePendingTextTasks({
      tasks: [
        {
          binding: { requestId: "req-1", nodeId: "node-1" },
          baselineIds: new Set(["m-0"]),
          createdAt: 1_000,
          sawWorking: true,
        },
      ],
      messages: [
        { id: "m-0", author: "agent", body: "old" },
        { id: "m-1", author: "agent", body: "新生成的文案结果" },
      ],
      working: false,
      wasWorking: true,
      now: 2_000,
    });
    expect(textOutcome.resolved).toHaveLength(1);
    expect(textOutcome.resolved[0]?.status).toBe("succeeded");
    expect(textOutcome.remaining).toHaveLength(0);

    const artifactOutcome = await pollPendingArtifactTasks({
      tasks: [
        {
          binding: { requestId: "art-1", nodeId: "page-1", format: "html", outputPath: "outputs/pages/a.html" },
          lastMtimeMs: 100,
          revision: 0,
        },
      ],
      working: false,
      statFile: async () => ({ exists: true, mtimeMs: 250 }),
    });
    expect(artifactOutcome.settledResults).toHaveLength(1);
    expect(artifactOutcome.settledResults[0]?.previewRevision).toBe(1);

    const cards = parseCanvasCardsFromStateJson(
      "default",
      JSON.stringify({
        workbenchBasicNodes: [{ id: "n1", title: "分镜卡", kind: "storyboard" }],
        workbenchInstances: [{ id: "p1", title: "官网首页", format: "presentation" }],
      }),
    );
    expect(cards).toEqual([
      { id: "default/n1", title: "分镜卡", kindLabel: "分镜" },
      { id: "default/p1", title: "官网首页", kindLabel: "演示文稿" },
    ]);

    const projects = [
      {
        id: "default",
        title: "默认项目",
        createdAt: new Date(5_000).toISOString(),
        updatedAt: new Date(10_000).toISOString(),
        isDefault: true,
        cardCount: 3,
        deliverableCount: 2,
        decisionCount: 1,
        latestConclusion: "主色定为克莱因蓝",
      },
    ];
    expect(sanitizeOpenProjectIds(["missing", "default"], projects, "default", true)).toEqual(["default"]);
    const stats = aggregateBotProjectStats(projects, 20_000);
    expect(stats.totalProjects).toBe(1);
    expect(stats.totalDeliverables).toBe(2);
    expect(stats.recentConclusions[0]?.conclusion).toBe("主色定为克莱因蓝");

    expect(serializeLoomChatTagReference("canvas", "封面卡", "default/n1")).toBe("@[封面卡](canvas:default/n1)");
  });
});
