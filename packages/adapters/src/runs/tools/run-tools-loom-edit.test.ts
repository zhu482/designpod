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

describe("loom_edit_canvas surgical file edits", () => {
  it("supports update_slide (update/add/delete), patch_webpage (replace/append), and update_reasoning", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const ws = resolveLoomWorkspacePathForRun(dataDir, "space-edit", "bot-edit", null)!;

    const deckWrite = await runTool("loom_write_file", ctx, {
      path: "outputs/presentations/launch.html",
      card_title: "发布演示",
      text: `<section class="loom-slide" data-loom-slide="1" data-slide-title="首页"><h1>Intro</h1></section>\n<section class="loom-slide" data-loom-slide="2" data-slide-title="方案"><h2>Plan</h2></section>`,
    });
    const deckCardId = (deckWrite.canvasCard as { nodeId: string }).nodeId;

    const slideUpdated = await runTool("loom_edit_canvas", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_index: 2,
      title: "方案 v2",
      body_html: "<h2>Plan v2</h2><p>Updated</p>",
      speaker_notes: "Highlight speed",
    });
    expect(slideUpdated.ok).toBe(true);
    expect(slideUpdated.slideCount).toBe(2);

    const slideAdded = await runTool("loom_edit_canvas", ctx, {
      action: "update_slide",
      card_id: deckCardId,
      slide_action: "add",
      slide_index: 2,
      title: "致谢",
      body_html: "<h2>Thanks</h2>",
    });
    expect(slideAdded.ok).toBe(true);
    expect(slideAdded.slideCount).toBe(3);

    const slideDeleted = await runTool("loom_edit_canvas", ctx, {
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

    const pageWrite = await runTool("loom_write_file", ctx, {
      path: "outputs/pages/home.html",
      card_title: "官网",
      text: "<html><body><h1>Old</h1></body></html>",
    });
    const pageCardId = (pageWrite.canvasCard as { nodeId: string }).nodeId;

    const pagePatched = await runTool("loom_edit_canvas", ctx, {
      action: "patch_webpage",
      card_id: pageCardId,
      find: "<h1>Old</h1>",
      replace: "<h1>New</h1>",
    });
    expect(pagePatched.ok).toBe(true);

    const pageAppended = await runTool("loom_edit_canvas", ctx, {
      action: "patch_webpage",
      card_id: pageCardId,
      append_body: "<footer>Done</footer>",
    });
    expect(pageAppended.ok).toBe(true);
    expect(readFileSync(join(ws, "outputs/pages/home.html"), "utf8")).toContain(
      "<h1>New</h1><footer>Done</footer>\n</body>",
    );

    const reasonWrite = await runTool("loom_write_file", ctx, {
      path: "sources/notes/flow.reasoning.json",
      card_title: "思考白板",
      text: JSON.stringify({ nodes: [], edges: [] }),
    });
    const reasonCardId = (reasonWrite.canvasCard as { nodeId: string }).nodeId;
    const reasonRes = await runTool("loom_edit_canvas", ctx, {
      action: "update_reasoning",
      card_id: reasonCardId,
      title: "核心推理",
      add_note: "先统一视觉语气",
    });
    expect(reasonRes.ok).toBe(true);
    expect(reasonRes.notesCount).toBe(1);
    expect(reasonRes.format).toBe("loom-whiteboard-v3");

    // Also supports updating an active whiteboard directly by file_path with mindmap + branch expansion
    const mindRes = await runTool("loom_edit_canvas", ctx, {
      action: "update_reasoning",
      file_path: "sources/notes/flow.reasoning.json",
      mindmap: {
        topic: "发布路线",
        children: [{ topic: "阶段一" }],
      },
    });
    expect(mindRes.ok).toBe(true);
    expect(Number(mindRes.elementCount)).toBeGreaterThanOrEqual(2);
  });
});

describe("loom_edit_canvas layout, storyboard, visual, edges, and refresh", () => {
  it("supports storyboard, visual updates, move/align/auto_layout, group lifecycle, edges, downstream refresh, and delete", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const sb = await runTool("loom_edit_canvas", ctx, {
      action: "add_storyboard",
      card_id: "sb-1",
      title: "品牌短片分镜",
      aspect_ratio: "16:9",
      visual_style: "电影感暖调",
      shots: [{ description: "全景晨光咖啡馆", durationSec: 4 }],
      assets: [{ kind: "character", name: "主角", description: "亚麻衬衫" }],
    });
    expect(sb.ok).toBe(true);

    const sbUpdated = await runTool("loom_edit_canvas", ctx, {
      action: "update_storyboard",
      card_id: "sb-1",
      storyboard_action: "add",
      shot: { description: "特写手冲蒸汽", durationSec: 3 },
    });
    expect(sbUpdated.ok).toBe(true);

    const n1 = (
      await runTool("loom_upsert_canvas_card", ctx, {
        card_id: "note-a",
        title: "A",
        kind: "note",
        content: "A",
        x: 50,
        y: 50,
      })
    ).nodeId as string;
    const n2 = (
      await runTool("loom_upsert_canvas_card", ctx, {
        card_id: "note-b",
        title: "B",
        kind: "note",
        content: "B",
        x: 420,
        y: 190,
      })
    ).nodeId as string;

    // Seed a workbenchInstances visual card directly into canvas state to test update_visual
    const snap = await runTool("loom_read_canvas", ctx, {});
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
        await runTool("loom_edit_canvas", ctx, {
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
      (await runTool("loom_edit_canvas", ctx, { action: "move", card_id: n1, x: 80, y: 90 })).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "align",
          card_ids: [n1, n2],
          align_mode: "top",
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_edit_canvas", ctx, { action: "auto_layout" })).ok).toBe(true);

    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "group",
          group_id: "grp-1",
          name: "核心组",
          card_ids: [n1, n2],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "rename_group",
          group_id: "grp-1",
          name: "重点灵感",
        })
      ).ok,
    ).toBe(true);
    expect(
      (await runTool("loom_edit_canvas", ctx, { action: "ungroup", group_id: "grp-1" })).ok,
    ).toBe(true);

    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "connect",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "pause_edge",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "resume_edge",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "refresh_downstream",
          card_id: n1,
          only_stale: false,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_edit_canvas", ctx, {
          action: "disconnect",
          from_card_id: n1,
          to_card_id: n2,
        })
      ).ok,
    ).toBe(true);
    expect((await runTool("loom_edit_canvas", ctx, { action: "delete", card_id: n2 })).ok).toBe(
      true,
    );

    const finalCanvas = (await runTool("loom_read_canvas", ctx, {})).state as Record<
      string,
      unknown
    >;
    const basicNodes = finalCanvas.workbenchBasicNodes as Array<Record<string, unknown>>;
    expect(basicNodes.some((n) => n.id === n2)).toBe(false);
    expect(Array.isArray(finalCanvas.loomAiActionQueue)).toBe(true);
  });
});

describe("loom_manage_project", () => {
  it("manages projects, metadata, todos, decisions, and deliverables", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const created = await runTool("loom_manage_project", ctx, {
      action: "create",
      title: "新品发布画布",
    });
    expect(created.ok).toBe(true);
    const projectId = (created.project as { id: string }).id;

    expect(
      (await runTool("loom_manage_project", ctx, { action: "select", project_id: projectId })).ok,
    ).toBe(true);
    expect(
      (
        await runTool("loom_manage_project", ctx, {
          action: "rename",
          project_id: projectId,
          title: "新品春季发布",
        })
      ).ok,
    ).toBe(true);

    const cardRes = await runTool("loom_upsert_canvas_card", ctx, {
      project_id: projectId,
      card_id: "card-brief",
      title: "定稿方案",
      kind: "note",
      content: "完成",
    });
    expect(cardRes.projectId).toBe(projectId);

    const updatedMeta = await runTool("loom_manage_project", ctx, {
      action: "update_meta",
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

    const toggled = await runTool("loom_manage_project", ctx, {
      action: "update_meta",
      project_id: projectId,
      toggle_todo_id: meta1.todos[0]!.id,
      update_decision_status: { id: meta1.decisions[0]!.id, status: "deprecated" },
    });
    expect((toggled.meta as { todos: Array<{ done: boolean }> }).todos[0]?.done).toBe(true);

    const marked = await runTool("loom_manage_project", ctx, {
      action: "mark_deliverable",
      project_id: projectId,
      card_id: "card-brief",
      deliverable_note: "最终签收版",
    });
    expect((marked.meta as { deliverables: unknown[] }).deliverables).toHaveLength(1);

    const unmarked = await runTool("loom_manage_project", ctx, {
      action: "unmark_deliverable",
      project_id: projectId,
      card_id: "card-brief",
    });
    expect((unmarked.meta as { deliverables: unknown[] }).deliverables).toHaveLength(0);

    const readMeta = await runTool("loom_manage_project", ctx, {
      action: "get_meta",
      project_id: projectId,
    });
    expect(readMeta.ok).toBe(true);

    const deleted = await runTool("loom_manage_project", ctx, {
      action: "delete",
      project_id: projectId,
    });
    expect(deleted.ok).toBe(true);
  });
});
