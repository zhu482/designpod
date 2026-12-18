import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { LoomCanvasStore } from "@designpod/studio-engine";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import {
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

function makeCanvasStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-hydration-test-"));
  tempDirs.push(dir);
  return new LoomCanvasStore(() => dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("unified canvas card hydration & lifecycle boundaries", () => {
  it("hydrates document, table, storyboard, and clip cards from disk when only filePath is passed", async () => {
    const store = makeCanvasStore();
    const key = "agent-hydrate-1";

    await store.writeFile({
      agentId: key,
      path: "outputs/stories/rain-stop.md",
      text: "# 雨停的那一站\n\n末班车开走的时候，雨还没停。",
    });
    await store.writeFile({
      agentId: key,
      path: "outputs/tables/budget.csv",
      text: "渠道,预算,ROI\n抖音,50万,3.2\n小红书,30万,2.8\n",
    });
    await store.writeFile({
      agentId: key,
      path: "outputs/storyboards/launch.storyboard.json",
      text: JSON.stringify({
        aspectRatio: "16:9",
        visualStyle: "电影胶片",
        shots: [
          { id: "s1", description: "雨夜站台空镜", shotSize: "远景", durationSec: 4 },
          { id: "s2", description: "递伞特写", shotSize: "特写", durationSec: 3 },
        ],
      }),
    });
    await store.writeFile({
      agentId: key,
      path: "outputs/clips/demo.timeline.json",
      text: JSON.stringify({
        version: 1,
        clips: [
          {
            id: "c1",
            kind: "video",
            name: "开场镜头",
            path: "outputs/videos/intro.mp4",
            start: 0,
            duration: 5,
            sourceIn: 0,
          },
        ],
      }),
    });

    const docRes = await upsertNodeOnCanvas(store, key, {
      title: "雨停的那一站",
      kind: "document",
      filePath: "outputs/stories/rain-stop.md",
      status: "done",
    });
    const tableRes = await upsertNodeOnCanvas(store, key, {
      title: "投放预算表",
      kind: "table",
      filePath: "outputs/tables/budget.csv",
      status: "done",
    });
    const sbRes = await upsertNodeOnCanvas(store, key, {
      title: "发布会分镜",
      kind: "storyboard",
      filePath: "outputs/storyboards/launch.storyboard.json",
      status: "done",
    });
    const clipRes = await upsertNodeOnCanvas(store, key, {
      title: "主剪辑工程",
      kind: "clip",
      filePath: "outputs/clips/demo.timeline.json",
      status: "done",
    });

    const snapshot = await store.getCanvasState(key, docRes.projectId);
    const nodes = (snapshot.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const byId = new Map(nodes.map((n) => [String(n.id), n]));

    expect(byId.get(docRes.nodeId)?.text).toContain("末班车开走的时候");
    const tableNode = byId.get(tableRes.nodeId) as {
      tableData?: { columns: string[]; rows: string[][] };
    };
    expect(tableNode.tableData?.columns).toEqual(["渠道", "预算", "ROI"]);
    expect(tableNode.tableData?.rows).toHaveLength(2);

    const sbNode = byId.get(sbRes.nodeId) as {
      storyboard?: { shots: Array<{ description: string }> };
    };
    expect(sbNode.storyboard?.shots).toHaveLength(2);
    expect(sbNode.storyboard?.shots[0]?.description).toBe("雨夜站台空镜");

    const clipNode = byId.get(clipRes.nodeId) as {
      clipTimeline?: { clips: Array<{ name: string }> };
    };
    expect(clipNode.clipTimeline?.clips).toHaveLength(1);
    expect(clipNode.clipTimeline?.clips[0]?.name).toBe("开场镜头");
  });

  it("never hydrates binary files or generating placeholder cards from disk", async () => {
    const store = makeCanvasStore();
    const key = "agent-hydrate-2";

    await store.writeFile({
      agentId: key,
      path: "outputs/docs/report.pdf",
      text: "%PDF-1.7 raw pdf stream",
    });
    await store.writeFile({
      agentId: key,
      path: "outputs/docs/draft.md",
      text: "Old draft body",
    });

    const pdfRes = await upsertNodeOnCanvas(store, key, {
      title: "季度报告",
      kind: "document",
      filePath: "outputs/docs/report.pdf",
      status: "done",
    });
    const genRes = await upsertNodeOnCanvas(store, key, {
      title: "正在写的文档",
      kind: "document",
      filePath: "outputs/docs/draft.md",
      status: "generating",
    });

    const snapshot = await store.getCanvasState(key, pdfRes.projectId);
    const nodes = (snapshot.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const byId = new Map(nodes.map((n) => [String(n.id), n]));

    expect(byId.get(pdfRes.nodeId)?.text).toBe("");
    expect(byId.get(genRes.nodeId)?.text).toBe("");
    expect((byId.get(genRes.nodeId)?.generation as { status?: string } | undefined)?.status).toBe(
      "running",
    );
  });

  it("upgrades phase to creating for brand-new cards even when a custom cardId and updated phase are supplied", async () => {
    const store = makeCanvasStore();
    const key = "agent-phase-1";

    const created = await upsertNodeOnCanvas(store, key, {
      cardId: "basic-text-custom01",
      title: "新故事",
      kind: "document",
      content: "# 新故事\n\n第一行正文",
      status: "done",
      phase: "updated",
    });

    expect(created.existedBefore).toBe(false);
    expect(created.delta?.loomLastAiEdit?.phase).toBe("creating");

    const updated = await upsertNodeOnCanvas(store, key, {
      cardId: "basic-text-custom01",
      title: "新故事（修订）",
      kind: "document",
      content: "# 新故事\n\n修订正文",
      status: "done",
      phase: "updated",
    });
    expect(updated.existedBefore).toBe(true);
    expect(updated.delta?.loomLastAiEdit?.phase).toBe("updated");
  });

  it("expands compact generating storyboard placeholders back to full 980x460 dimensions once populated", async () => {
    const store = makeCanvasStore();
    const key = "agent-sb-resize";

    const placeholder = await upsertNodeOnCanvas(store, key, {
      title: "广告片分镜",
      kind: "storyboard",
      status: "generating",
      phase: "creating",
    });

    let snapshot = await store.getCanvasState(key, placeholder.projectId);
    let nodes = (snapshot.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    let card = nodes.find((n) => n.id === placeholder.nodeId);
    expect(card?.width).toBe(480);
    expect(card?.height).toBe(360);

    await upsertNodeOnCanvas(store, key, {
      projectId: placeholder.projectId,
      cardId: placeholder.nodeId,
      title: "广告片分镜",
      kind: "storyboard",
      content: JSON.stringify({
        aspectRatio: "16:9",
        shots: [
          { id: "s1", description: "城市清晨航拍", shotSize: "大远景", durationSec: 5 },
          { id: "s2", description: "咖啡杯特写", shotSize: "特写", durationSec: 3 },
        ],
      }),
      status: "done",
      phase: "updated",
    });

    snapshot = await store.getCanvasState(key, placeholder.projectId);
    nodes = (snapshot.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    card = nodes.find((n) => n.id === placeholder.nodeId);
    expect(card?.width).toBe(980);
    expect(card?.height).toBe(460);
    expect(card?.generation).toBeUndefined();
  });

  it("reuses existing card by filePath and discards superseded speculative placeholder cards without leaving ghost nodes", async () => {
    const store = makeCanvasStore();
    const key = "agent-ghost-guard";

    // 1. Existing webpage card already owns outputs/pages/gallery.html
    const original = await upsertNodeOnCanvas(store, key, {
      title: "家里的三张图",
      kind: "webpage",
      filePath: "outputs/pages/gallery.html",
      status: "done",
      phase: "creating",
    });

    // 2. Speculative streaming preview arrived before card_id/source_path and created a ghost card
    const ghost = await upsertNodeOnCanvas(store, key, {
      projectId: original.projectId,
      title: "家里的三张图",
      kind: "webpage",
      status: "generating",
      phase: "creating",
    });
    expect(ghost.nodeId).not.toBe(original.nodeId);

    // 3. Matching by filePath resolves back to the original card (ignoring the ghost)
    const snapBefore = await store.getCanvasState(key, original.projectId);
    const matchedId = findExistingCardIdByPath(
      snapBefore.state as LoomCanvasRecord,
      "outputs/pages/gallery.html",
      ghost.nodeId,
    );
    expect(matchedId).toBe(original.nodeId);

    // 4. Discarding the superseded ghost removes it cleanly and emits removedNodeIds delta
    const appendedEvents: Array<Record<string, unknown>> = [];
    const mockCtx = {
      scripted: false,
      runId: "run-1",
      workerId: "w-1",
      fence: 1,
      run: { spaceId: "space-1" },
      bot: { id: "bot-1" },
      thread: { id: "thread-1", groupId: null },
      deps: {
        events: {
          append: vi.fn(async (ev: Record<string, unknown>) => {
            appendedEvents.push(ev);
          }),
        },
      },
    } as unknown as RunContext;

    await discardSupersededPrecreatedCard(
      mockCtx,
      store,
      key,
      {
        cardId: ghost.nodeId,
        projectId: ghost.projectId,
        kind: "webpage",
        title: "家里的三张图",
        existedBefore: false,
      },
      original.nodeId,
    );

    const snapAfter = await store.getCanvasState(key, original.projectId);
    const nodesAfter = (snapAfter.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    expect(nodesAfter.map((n) => n.id)).toEqual([original.nodeId]);
    expect(appendedEvents).toHaveLength(1);
    const payload = appendedEvents[0]?.payload as {
      loomCanvas?: { delta?: { removedNodeIds?: string[] } };
    };
    expect(payload.loomCanvas?.delta?.removedNodeIds).toEqual([ghost.nodeId]);
  });

  it("reads real image dimensions on update-card and resizes a 320x240 generating image placeholder to match", async () => {
    const store = makeCanvasStore();
    const key = "agent-img-ratio-1";

    const placeholder = await upsertNodeOnCanvas(store, key, {
      title: "现代设计史",
      kind: "image",
      status: "generating",
    });
    const pngBytes = await sharp({
      create: { width: 896, height: 1200, channels: 3, background: { r: 30, g: 60, b: 140 } },
    })
      .png()
      .toBuffer();
    await store.writeFile({
      agentId: key,
      path: "outputs/images/modern-design.png",
      base64: pngBytes.toString("base64"),
    });

    const updated = await upsertNodeOnCanvas(store, key, {
      projectId: placeholder.projectId,
      cardId: placeholder.nodeId,
      title: "现代设计史",
      kind: "image",
      filePath: "outputs/images/modern-design.png",
      status: "done",
      aspectRatio: "3:4",
      phase: "updated",
    });

    const snap = await store.getCanvasState(key, updated.projectId);
    const images = (snap.state as { workbenchImages: Array<Record<string, unknown>> })
      .workbenchImages;
    const card = images.find((img) => img.id === placeholder.nodeId);
    expect(card).toMatchObject({
      path: "outputs/images/modern-design.png",
      naturalWidth: 896,
      naturalHeight: 1200,
      width: 269,
      height: 360,
    });
  });

  it("maps sketch/whiteboard/reasoning kinds to sketch cards and clears sketchPending with fresh updatedAt on update", async () => {
    const store = makeCanvasStore();
    const key = "agent-sketch-sync-1";

    const viaSketch = await upsertNodeOnCanvas(store, key, {
      title: "工作流白板",
      kind: "sketch",
      filePath: "outputs/whiteboards/wf-board.reasoning.json",
    });
    const viaWhiteboard = await upsertNodeOnCanvas(store, key, {
      projectId: viaSketch.projectId,
      title: "推演白板",
      kind: "whiteboard",
      filePath: "outputs/whiteboards/plan-board.reasoning.json",
    });

    const snap1 = await store.getCanvasState(key, viaSketch.projectId);
    const nodes1 = ((snap1.state as Record<string, unknown>).workbenchBasicNodes ??
      []) as LoomCanvasRecord[];
    expect(nodes1.find((n) => n.id === viaSketch.nodeId)?.kind).toBe("sketch");
    expect(nodes1.find((n) => n.id === viaWhiteboard.nodeId)?.kind).toBe("sketch");

    // Simulate a blank user-created sketch card (sketchPending: true) updated by AI
    await store.patchCanvasState({
      agentId: key,
      projectId: viaSketch.projectId,
      base: { workbenchBasicNodes: nodes1 },
      changes: {
        workbenchBasicNodes: [
          ...nodes1,
          {
            id: "blank-sketch-1",
            kind: "sketch",
            title: "白板",
            sketchPending: true,
            projectFilePath: "outputs/whiteboards/blank-sketch-1.reasoning.json",
            x: 100,
            y: 100,
            width: 460,
            height: 300,
          },
        ],
      },
    });

    await upsertNodeOnCanvas(store, key, {
      projectId: viaSketch.projectId,
      cardId: "blank-sketch-1",
      title: "述职逻辑图",
      kind: "reasoning",
      status: "done",
    });

    const snap2 = await store.getCanvasState(key, viaSketch.projectId);
    const nodes2 = (snap2.state as { workbenchBasicNodes: Array<Record<string, unknown>> })
      .workbenchBasicNodes;
    const updatedBlank = nodes2.find((n) => n.id === "blank-sketch-1");
    expect(updatedBlank?.title).toBe("述职逻辑图");
    expect(updatedBlank?.sketchPending).toBeUndefined();
    expect(typeof updatedBlank?.updatedAt).toBe("string");
  });
});
