import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoomDelegationContextNote,
  clearLoomTurnContextCaches,
  loadLoomTurnContext,
} from "../assembly/loom-turn-context.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { applyLoomDestructiveApprovalHold, type ToolRequest } from "./run-tool-request.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const tempDirs: string[] = [];

afterEach(() => {
  clearLoomTurnContextCaches();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createReq(name: string, args: Record<string, unknown>): ToolRequest {
  return {
    name,
    args,
    rawArgs: args,
  } as unknown as ToolRequest;
}

describe("P0 & P1 Loom enhancements", () => {
  it("enforces single-use destructive/external approval holds across high-risk Loom tools", () => {
    const holds: Array<[string, Record<string, unknown>, string]> = [
      ["loom_canvas", { action: "delete_project", project_id: "proj-1" }, "删除画布项目"],
      ["loom_library", { action: "delete_asset", asset_id: "ast-1" }, "删除个人资料库素材"],
      ["loom_library", { action: "delete_design_system", asset_id: "ds-1" }, "删除个人设计规范（DESIGN.md）"],
      ["loom_canvas", { action: "delete", node_ids: ["n1", "n2"] }, "删除画布卡片"],
      [
        "loom_notification",
        { action: "send", channel_id: "ch-1", message: "日报已发布" },
        "向外部消息渠道发送通知",
      ],
      [
        "loom_skills",
        { action: "install", slug: "brand-guidelines" },
        "安装广场技能到本地工作区",
      ],
      ["loom_habits", { action: "delete", id: "habit-1", kind: "style" }, "删除已沉淀的审美习惯"],
      [
        "loom_user_chrome",
        { action: "eval", script: "document.title" },
        "在用户本机 Chrome 执行脚本",
      ],
      ["loom_user_chrome", { action: "close_tab", tab_id: "t1" }, "关闭用户本机 Chrome 标签页"],
      [
        "loom_user_chrome",
        {
          action: "act",
          actions: [{ type: "click", label: "确认发送并发布文章" }],
        },
        "在用户本机 Chrome 执行高风险交互",
      ],
    ];

    for (const [name, args, expectedTitle] of holds) {
      const req = createReq(name, args);
      applyLoomDestructiveApprovalHold(req);
      expect(req.heldForApproval).toBe(true);
      expect(req.ignoresAllowRules).toBe(true);
      expect(req.fleetSummary?.title).toBe(expectedTitle);
      expect(req.fleetSummary?.onceOnly).toBe(true);
    }

    // Read-only / safe chrome interaction should NOT be held
    const safeChrome = createReq("loom_user_chrome", {
      action: "act",
      actions: [{ type: "click", label: "展开更多筛选" }],
    });
    applyLoomDestructiveApprovalHold(safeChrome);
    expect(safeChrome.heldForApproval).toBeUndefined();

    // English locale holds
    const enProjectDelete = createReq("loom_canvas", {
      action: "delete_project",
      project_id: "proj-1",
    });
    applyLoomDestructiveApprovalHold(enProjectDelete, "en");
    expect(enProjectDelete.heldForApproval).toBe(true);
    expect(enProjectDelete.fleetSummary).toEqual({
      title: "Delete canvas project",
      lines: [
        "Target project: proj-1",
        "This will permanently delete the project and its canvas state.",
      ],
      onceOnly: true,
    });

    const enCardDelete = createReq("loom_canvas", {
      action: "delete",
      node_ids: ["n1", "n2"],
    });
    enCardDelete.locale = "en";
    applyLoomDestructiveApprovalHold(enCardDelete);
    expect(enCardDelete.fleetSummary?.title).toBe("Delete canvas card");
    expect(enCardDelete.fleetSummary?.lines).toEqual([
      "Target cards (2): n1, n2",
      "This will remove the selected node(s) from the canvas.",
    ]);
  });

  it("injects project-meta, workflow intent hints, and delegation context notes", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-p0p1-ctx-"));
    tempDirs.push(dataDir);
    const spaceId = "space-ctx";
    const botId = "bot-designer";

    const wsRoot = join(dataDir, "loom-workspaces", spaceId, botId);
    mkdirSync(join(wsRoot, ".loom"), { recursive: true });
    writeFileSync(
      join(wsRoot, ".loom", "canvas-state.json"),
      JSON.stringify({
        revision: 1,
        state: {
          workbenchBasicNodes: [{ id: "c1", kind: "page", title: "官网落地页" }],
        },
      }),
    );
    writeFileSync(
      join(wsRoot, ".loom", "project-meta.json"),
      JSON.stringify({
        stage: "review",
        designSystemId: "ds-ceramic",
        designSystemName: "Warm Ceramic",
        brief: {
          goal: "打造极简硬件官网",
          audience: "工业设计师与摄影师",
        },
        decisions: [{ id: "d1", summary: "保留浅灰陶土留白", status: "active" }],
        todos: [{ id: "t1", text: "补充移动端适配", done: false }],
      }),
    );

    const wfStore = new LoomWorkflowStore(join(dataDir, "loom-engine", "workflows", spaceId));
    wfStore.create({
      name: "竞品视觉日报流",
      description: "每天早上收集竞品官网设计趋势并生成日报",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "对话触发",
          position: { x: 0, y: 0 },
          config: { triggerType: "chat", scenario: "生成竞品视觉日报" },
        },
      ],
      edges: [],
    });

    const turnCtx = loadLoomTurnContext({
      dataDir,
      spaceId,
      botId,
      promptText: "帮我生成竞品视觉日报",
      includeVisualImages: false,
    });
    expect(turnCtx.projectMetaNote).toContain("<loom-project-meta");
    expect(turnCtx.projectMetaNote).toContain("打造极简硬件官网");
    // A project can carry legacy design metadata. Only explicit card bindings
    // may influence a new turn, while the project's active decisions still apply.
    expect(turnCtx.projectMetaNote).not.toContain("Warm Ceramic");
    expect(turnCtx.projectMetaNote).not.toContain("ds-ceramic");
    expect(turnCtx.projectMetaNote).toContain("保留浅灰陶土留白");
    expect(turnCtx.workflowHint).toContain("竞品视觉日报流");

    const delegation = buildLoomDelegationContextNote({ dataDir, spaceId, botId });
    expect(delegation).toContain("[Loom 协作上下文]");
    expect(delegation).toContain("官网落地页");
    expect(delegation).toContain("打造极简硬件官网");
  });

  it("returns AI slop auditWarnings when patching HTML webpages with slop gradients", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-p0p1-audit-"));
    tempDirs.push(dataDir);
    const services = getLoomServices(dataDir);
    const spaceKey = "space-audit";
    const botId = "bot-audit";
    const compositeKey = `${spaceKey}::${botId}`;

    await services.canvasStore.writeFile({
      agentId: compositeKey,
      path: "outputs/pages/landing.html",
      text: "<!doctype html><html><head><style>.hero{color:#111;}</style></head><body><div class='hero'>Hi</div></body></html>",
    });
    await services.canvasStore.patchCanvasState({
      agentId: compositeKey,
      base: {},
      expectedRevision: 0,
      changes: {
        workbenchBasicNodes: [
          {
            id: "page-1",
            kind: "page",
            artifactFormat: "html",
            title: "Landing",
            projectFilePath: "outputs/pages/landing.html",
            x: 0,
            y: 0,
            width: 480,
            height: 360,
          },
        ],
      } as never,
    });

    let finishedResult: Record<string, unknown> | undefined;
    const call = {
      name: "loom_webpage",
      args: {
        action: "patch",
        card_id: "page-1",
        find: ".hero{color:#111;}",
        replace: ".hero{background:linear-gradient(135deg,#8b5cf6,#06b6d4);}",
      },
      finish: (res: Record<string, unknown>) => {
        finishedResult = res;
        return res;
      },
    } as unknown as ToolCall;

    const ctx = {
      deps: { dataDir },
      run: { spaceId: spaceKey, userId: "u1" },
      bot: { id: botId, name: "AuditBot" },
      thread: { id: "th1", groupId: null },
      tools: { connector: new Map() },
      secrets: [],
    } as unknown as RunContext;

    expect(typeof loomToolHandlers.loom_webpage).toBe("function");
    await loomToolHandlers.loom_webpage!(ctx, call);
    expect(finishedResult?.ok).toBe(true);
    expect(Array.isArray(finishedResult?.auditWarnings)).toBe(true);
    expect(
      (finishedResult?.auditWarnings as Array<{ code: string }>).some(
        (w) => w.code === "slop-purple-blue-gradient",
      ),
    ).toBe(true);
    expect(existsSync(join(dataDir, "loom-workspaces"))).toBe(true);
  });
});
