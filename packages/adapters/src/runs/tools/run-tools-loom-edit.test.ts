import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers, resolveLoomWorkspacePathForRun } from "./run-tools-loom.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-edit-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-edit" },
    bot: { id: "bot-edit" },
    thread: { groupId: null },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

describe("loom_slides, loom_webpage, and loom_whiteboard surgical file edits", () => {
  it("supports loom_slides(update_slide), loom_webpage(patch), and loom_whiteboard", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const ws = resolveLoomWorkspacePathForRun(dataDir, "space-edit", "bot-edit", null)!;

    const deckWrite = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/presentations/launch.html",
      card_title: "发布演示",
      text: `<section class="loom-slide" data-loom-slide="1" data-slide-title="首页"><h1>Intro</h1></section>\n<section class="loom-slide" data-loom-slide="2" data-slide-title="方案"><h2>Plan</h2></section>`,
    });
    const deckCardId = (deckWrite.canvasCard as { nodeId: string }).nodeId;

    const slideUpdated = await runTool("loom_slides", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_index: 2,
      title: "方案 v2",
      body_html: "<h2>Plan v2</h2><p>Updated</p>",
      speaker_notes: "Highlight speed",
    });
    expect(slideUpdated.ok).toBe(true);
    expect(slideUpdated.slideCount).toBe(2);

    const slideAdded = await runTool("loom_slides", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_action: "add",
      slide_index: 2,
      title: "致谢",
      body_html: "<h2>Thanks</h2>",
    });
    expect(slideAdded.ok).toBe(true);
    expect(slideAdded.slideCount).toBe(3);

    const slideDeleted = await runTool("loom_slides", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_action: "delete",
      slide_index: 3,
    });
    expect(slideDeleted.ok).toBe(true);
    expect(slideDeleted.slideCount).toBe(2);
    const finalDeck = readFileSync(join(ws, "outputs/presentations/launch.html"), "utf8");
    expect(finalDeck).toContain("Plan v2");
    expect(finalDeck).not.toContain("Thanks");

    const pageWrite = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/home.html",
      card_title: "官网",
      text: "<html><body><h1>Old</h1></body></html>",
    });
    const pageCardId = (pageWrite.canvasCard as { nodeId: string }).nodeId;

    const pagePatched = await runTool("loom_webpage", ctx, {
      action: "patch",
      card_id: pageCardId,
      find: "<h1>Old</h1>",
      replace: "<h1>New</h1>",
    });
    expect(pagePatched.ok).toBe(true);

    const pageAppended = await runTool("loom_webpage", ctx, {
      action: "patch",
      card_id: pageCardId,
      append_body: "<footer>Done</footer>",
    });
    expect(pageAppended.ok).toBe(true);
    expect(readFileSync(join(ws, "outputs/pages/home.html"), "utf8")).toContain(
      "<h1>New</h1><footer>Done</footer>\n</body>",
    );

    const fonts = await runTool("loom_webpage", ctx, {
      action: "list_fonts",
      mood: "editorial-serif",
    });
    expect(fonts.ok).toBe(true);

    const reasonWrite = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "sources/notes/flow.reasoning.json",
      card_title: "思考白板",
      text: JSON.stringify({ nodes: [], edges: [] }),
    });
    const reasonCardId = (reasonWrite.canvasCard as { nodeId: string }).nodeId;
    const reasonRes = await runTool("loom_whiteboard", ctx, {
      action: "edit",
      card_id: reasonCardId,
      title: "核心推理",
      elements: [{ kind: "note", text: "先统一视觉语气" }],
    });
    expect(reasonRes.ok).toBe(true);
    expect(reasonRes.format).toBe("loom-whiteboard-v3");

    // Also supports updating an active whiteboard directly by file_path with mindmap via unified draw
    const mindRes = await runTool("loom_whiteboard", ctx, {
      action: "draw",
      file_path: "sources/notes/flow.reasoning.json",
      mindmap: {
        topic: "发布路线",
        children: [{ topic: "阶段一" }],
      },
    });
    expect(mindRes.ok).toBe(true);
    expect(mindRes.layoutUsed).toBe("tree");
    expect(Number(mindRes.elementCount)).toBeGreaterThanOrEqual(2);

    // Supports incremental mindmap branch expansion via edit
    const expandRes = await runTool("loom_whiteboard", ctx, {
      action: "edit",
      file_path: "sources/notes/flow.reasoning.json",
      append_to_topic: "阶段一",
      branches: [{ topic: "灰度发布" }],
    });
    expect(expandRes.ok).toBe(true);
  });
});

describe("loom_canvas spatial layout, viewport, view_settings, edges, and loom_media", () => {
  it("supports visual updates, move/resize/rename/duplicate/align/auto_layout, group, edges, viewport, view_settings, refresh, and delete", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const n1 = (
      await runTool("loom_canvas", ctx, {
        action: "upsert_card",
        card_id: "note-a",
        title: "A",
        kind: "note",
        content: "A",
        x: 50,
        y: 50,
      })
    ).nodeId as string;
    const n2 = (
      await runTool("loom_canvas", ctx, {
        action: "upsert_card",
        card_id: "note-b",
        title: "B",
        kind: "note",
        content: "B",
        x: 420,
        y: 190,
      })
    ).nodeId as string;

    // Seed a workbenchInstances visual card directly into canvas state to test update_visual
    const snap = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const { getLoomServices, scopedKeyForRun } = await import("./run-tools-loom-shared.js");
    const svc = getLoomServices(dataDir);
    const scoped = scopedKeyForRun(ctx)!;
    await svc.canvasStore.patchCanvasState({
      agentId: scoped.key,
      projectId: "default",
      base: snap.state as never,
      expectedRevision: snap.revision as number,
      changes: {
        workbenchInstances: [
          {
            id: "vis-1",
            type: "visual",
            label: "主视觉生成",
            x: 100,
            y: 100,
            width: 360,
            height: 340,
          },
        ],
      },
    });

    expect(
      (
        await runTool("loom_media", ctx, {
          action: "update_visual",
          card_id: "vis-1",
          prompt: "极简陶瓷咖啡杯",
          ratio: "1:1",
          resolution: "2K",
          run: true,
        })
      ).ok,
    ).toBe(true);

    expect(
      (await runTool("loom_canvas", ctx, { action: "move", card_id: n1, x: 80, y: 90 })).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "resize",
          card_id: n1,
          width: 520,
          height: 320,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await runTool("loom_canvas", ctx, { action: "rename", card_id: n1, title: "A · 精修版" }))
        .ok,
    ).toBe(true);

    const dup = await runTool("loom_canvas", ctx, {
      action: "duplicate",
      card_id: n1,
      title: "A · 副本",
      offset_x: 60,
      offset_y: 40,
    });
    expect(dup.ok).toBe(true);
    const dupId = String(dup.nodeId);
    expect(dupId).toBeTruthy();
    expect(dupId).not.toBe(n1);

    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "align",
          card_ids: [n1, n2],
          align_mode: "top",
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_canvas", ctx, { action: "auto_layout" })).ok).toBe(true);

    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "group",
          group_id: "grp-1",
          name: "核心组",
          card_ids: [n1, n2],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "rename_group",
          group_id: "grp-1",
          name: "重点灵感",
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_canvas", ctx, { action: "ungroup", group_id: "grp-1" })).ok).toBe(
      true,
    );

    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "connect",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "pause_edge",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "resume_edge",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "refresh_downstream",
          card_id: n1,
          only_stale: false,
        })
      ).ok,
    ).toBe(true);

    // Viewport controls (fit_view, zoom_to, focus) & validation guards
    expect((await runTool("loom_canvas", ctx, { action: "viewport", mode: "fit_view" })).ok).toBe(
      true,
    );
    expect(
      (await runTool("loom_canvas", ctx, { action: "viewport", mode: "zoom_to", zoom: 1.25 })).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "viewport",
          mode: "focus",
          card_ids: [n1, dupId],
          select: true,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await runTool("loom_canvas", ctx, { action: "viewport", mode: "zoom_to" })).error,
    ).toMatch(/zoom/i);
    expect(
      (await runTool("loom_canvas", ctx, { action: "viewport", mode: "focus" })).error,
    ).toMatch(/card_id/i);

    // View settings (background, tone, connections_visible) & validation guard
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "view_settings",
          background: "grid",
          tone: "warm-gray",
          connections_visible: false,
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_canvas", ctx, { action: "view_settings" })).error).toMatch(
      /at least one/i,
    );

    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "disconnect",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_canvas", ctx, { action: "delete", card_id: n2 })).ok).toBe(true);

    const finalCanvas = (
      await runTool("loom_canvas_query", ctx, { action: "overview", include_raw_state: true })
    ).state as Record<string, unknown>;
    const basicNodes = finalCanvas.workbenchBasicNodes as Array<Record<string, unknown>>;
    expect(basicNodes.some((n) => n.id === n2)).toBe(false);
    expect(basicNodes.find((n) => n.id === n1)).toMatchObject({
      title: "A · 精修版",
      width: 520,
      height: 320,
    });
    expect(basicNodes.find((n) => n.id === dupId)).toMatchObject({
      title: "A · 副本",
    });
    const queue = finalCanvas.loomAiActionQueue as Array<Record<string, unknown>>;
    expect(Array.isArray(queue)).toBe(true);
    expect(queue.some((item) => item.type === "viewport" && item.mode === "focus")).toBe(true);
    expect(
      queue.some(
        (item) =>
          item.type === "view-settings" &&
          item.background === "grid" &&
          item.tone === "warm-gray" &&
          item.connectionsVisible === false,
      ),
    ).toBe(true);
  });
});

describe("loom_canvas project lifecycle and archive", () => {
  it("lists, creates, selects, renames, updates metadata/todos/decisions/deliverables, and deletes projects", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const created = await runTool("loom_canvas", ctx, {
      action: "create_project",
      title: "新品发布画布",
    });
    expect(created.ok).toBe(true);
    const projectId = (created.project as { id: string }).id;

    const listed = await runTool("loom_canvas", ctx, { action: "list_projects" });
    expect(listed.ok).toBe(true);
    expect((listed.projects as Array<{ id: string }>).some((p) => p.id === projectId)).toBe(true);

    expect(
      (await runTool("loom_canvas", ctx, { action: "select_project", project_id: projectId })).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_canvas", ctx, {
          action: "rename_project",
          project_id: projectId,
          title: "新品春季发布",
        })
      ).ok,
    ).toBe(true);

    const cardRes = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      project_id: projectId,
      card_id: "card-brief",
      title: "定稿方案",
      kind: "note",
      content: "完成",
    });
    expect(cardRes.projectId).toBe(projectId);

    const updatedMeta = await runTool("loom_canvas", ctx, {
      action: "update_project_meta",
      project_id: projectId,
      stage: "review",
      goal: "打造新品发布视觉",
      audience: "年轻设计群体",
      style_notes: "浅灰极简",
      target_deliverables: ["主海报", "官网页"],
      add_todo: "确认主标题文案",
      add_decision: {
        summary: "主色采用黑曜石配雾感白",
        kind: "decision",
        source: "conversation",
      },
    });
    expect(updatedMeta.ok).toBe(true);
    const meta1 = updatedMeta.meta as {
      stage: string;
      todos: Array<{ id: string }>;
      decisions: Array<{ id: string }>;
    };
    expect(meta1.stage).toBe("review");
    expect(meta1.todos).toHaveLength(1);

    const toggled = await runTool("loom_canvas", ctx, {
      action: "update_project_meta",
      project_id: projectId,
      toggle_todo_id: meta1.todos[0]!.id,
      update_decision_status: { id: meta1.decisions[0]!.id, status: "deprecated" },
    });
    expect((toggled.meta as { todos: Array<{ done: boolean }> }).todos[0]?.done).toBe(true);

    const marked = await runTool("loom_canvas", ctx, {
      action: "mark_deliverable",
      project_id: projectId,
      card_id: "card-brief",
      deliverable_note: "最终签收版",
    });
    expect((marked.meta as { deliverables: unknown[] }).deliverables).toHaveLength(1);

    const unmarked = await runTool("loom_canvas", ctx, {
      action: "unmark_deliverable",
      project_id: projectId,
      card_id: "card-brief",
    });
    expect((unmarked.meta as { deliverables: unknown[] }).deliverables).toHaveLength(0);

    const readMeta = await runTool("loom_canvas", ctx, {
      action: "get_project_meta",
      project_id: projectId,
    });
    expect(readMeta.ok).toBe(true);

    const deleted = await runTool("loom_canvas", ctx, {
      action: "delete_project",
      project_id: projectId,
    });
    expect(deleted.ok).toBe(true);
  });

  it("creates, reads back, and reorders a generic non-video ordered table group cleanly", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const briefA = String(
      (
        await runTool("loom_canvas", ctx, {
          action: "upsert_card",
          kind: "note",
          title: "方案 A · 极简白底定位",
          content: "突出留白与产品材质",
        })
      ).nodeId,
    );
    const pageARes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/variant-a.html",
      card_title: "方案 A 首页",
      text: "<!doctype html><html><body><h1>Variant A</h1></body></html>",
    });
    const pageA = (pageARes.canvasCard as { nodeId: string }).nodeId;
    const briefB = String(
      (
        await runTool("loom_canvas", ctx, {
          action: "upsert_card",
          kind: "note",
          title: "方案 B · 暗调科技风定位",
          content: "突出参数对比与动效",
        })
      ).nodeId,
    );
    const pageBRes = await runTool("loom_canvas", ctx, {
      action: "write_file",
      path: "outputs/pages/variant-b.html",
      card_title: "方案 B 首页",
      text: "<!doctype html><html><body><h1>Variant B</h1></body></html>",
    });
    const pageB = (pageBRes.canvasCard as { nodeId: string }).nodeId;

    const created = await runTool("loom_canvas", ctx, {
      action: "group",
      group_id: "grp-design-compare",
      name: "首页双方案对照",
      group_layout: "table",
      rows: [
        [briefA, pageA],
        [briefB, pageB],
      ],
    });
    expect(created.ok).toBe(true);

    const overview1 = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const groups1 = overview1.groups as Array<{
      id: string;
      name: string;
      layoutMode: string;
      memberIds: string[];
      rows?: Array<{ id: string; memberIds: string[] }>;
    }>;
    expect(groups1).toEqual([
      {
        id: "grp-design-compare",
        name: "首页双方案对照",
        layoutMode: "table",
        memberIds: [briefA, pageA, briefB, pageB],
        rows: [
          { id: "row-1", memberIds: [briefA, pageA] },
          { id: "row-2", memberIds: [briefB, pageB] },
        ],
      },
    ]);

    const rawBefore = overview1.state as {
      workbenchOrganizationGroups: Array<Record<string, unknown>>;
    };
    const groupBefore = rawBefore.workbenchOrganizationGroups.find(
      (g) => g.id === "grp-design-compare",
    )!;

    // Reorder rows in place and verify group origin stays anchored with zero drift
    const reordered = await runTool("loom_canvas", ctx, {
      action: "group",
      group_id: "grp-design-compare",
      name: "首页双方案对照",
      group_layout: "table",
      rows: [
        [briefB, pageB],
        [briefA, pageA],
      ],
    });
    expect(reordered.ok).toBe(true);

    const overview2 = await runTool("loom_canvas_query", ctx, {
      action: "overview",
      include_raw_state: true,
    });
    const groups2 = overview2.groups as Array<{
      id: string;
      rows?: Array<{ id: string; memberIds: string[] }>;
    }>;
    expect(groups2[0]?.rows).toEqual([
      { id: "row-1", memberIds: [briefB, pageB] },
      { id: "row-2", memberIds: [briefA, pageA] },
    ]);

    const rawAfter = overview2.state as {
      workbenchOrganizationGroups: Array<Record<string, unknown>>;
    };
    const groupAfter = rawAfter.workbenchOrganizationGroups.find(
      (g) => g.id === "grp-design-compare",
    )!;
    expect(groupAfter.x).toBe(groupBefore.x);
    expect(groupAfter.y).toBe(groupBefore.y);
  });
});
