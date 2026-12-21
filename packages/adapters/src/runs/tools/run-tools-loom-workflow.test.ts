import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { findBuiltinTools, partitionTools } from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

vi.mock("../../models/model-oneshot.js", () => ({
  runOneShotModelPrompt: vi.fn().mockResolvedValue("模拟 AI 产出内容"),
}));

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-wf-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient SQLite handle locks during Windows/macOS teardown.
    }
  }
});

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-wf" },
    bot: { id: "bot-wf" },
    thread: { groupId: null },
    runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" },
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

describe("loom_media list_models", () => {
  it("lists configured catalog metadata and provides setup hint when unconfigured", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const res = await runTool("loom_media", ctx, { action: "list_models", surface: "all" });
    expect(res.ok).toBe(true);
    expect(Array.isArray(res.availableImageModels)).toBe(true);
    expect(Array.isArray(res.availableVideoModels)).toBe(true);
    expect(Array.isArray(res.aspects)).toBe(true);
    expect(Array.isArray(res.resolutions)).toBe(true);
  });
});

describe("loom workflow tools", () => {
  it("lists seeded presets, inspects a workflow, runs a trigger -> llm graph, and checks run status", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const { getWorkflowStore } = getLoomServices(dataDir);
    const store = getWorkflowStore("space-wf");

    const listed = await runTool("loom_workflow", ctx, { action: "list" });
    expect(listed.ok).toBe(true);
    expect(Array.isArray(listed.workflows)).toBe(true);

    const presetsRes = await runTool("loom_workflow", ctx, { action: "list_presets" });
    expect(presetsRes.ok).toBe(true);
    const presets = presetsRes.presets as Array<{ id: string; name: string }>;
    expect(presets.length).toBeGreaterThan(0);

    const simpleWf = store.create({
      name: "本地轻量生成测试流",
      description: "验证触发器 -> 模型节点执行与产出回传",
      nodes: [
        {
          id: "trig-1",
          kind: "trigger",
          title: "输入入口",
          position: { x: 80, y: 120 },
          config: { triggerType: "manual", defaultInput: "默认输入" },
        },
        {
          id: "llm-1",
          kind: "llm",
          title: "生成正文",
          position: { x: 340, y: 120 },
          config: { promptTemplate: "请根据输入整理要点：{{input}}" },
        },
      ],
      edges: [{ id: "e-1", source: "trig-1", target: "llm-1" }],
    });

    const listedAfterCreate = await runTool("loom_workflow", ctx, { action: "list" });
    expect(listedAfterCreate.ok).toBe(true);
    const workflows = listedAfterCreate.workflows as Array<{ id: string; name: string }>;
    expect(workflows.some((w) => w.id === simpleWf.id)).toBe(true);

    const detail = await runTool("loom_workflow", ctx, { action: "get", workflow_id: simpleWf.id });
    expect(detail.ok).toBe(true);
    const detailNodes = (
      detail.workflow as { nodes: Array<{ id: string; config?: Record<string, unknown> }> }
    ).nodes;
    expect(detailNodes).toHaveLength(2);
    expect(detailNodes[0]?.config?.triggerType).toBe("manual");

    const started = await runTool("loom_workflow", ctx, {
      action: "start",
      workflow_id: simpleWf.id,
      trigger_input: "你好，开始测试",
      wait_ms: 5000,
    });
    expect(started.ok).toBe(true);
    expect(started.completed).toBe(true);
    const runObj = started.run as {
      id: string;
      status: string;
      steps: Array<{ nodeId: string; status: string; outputText?: string }>;
    };
    expect(runObj.status).toBe("succeeded");
    expect(runObj.steps.every((s) => s.status === "succeeded")).toBe(true);
    const llmStep = runObj.steps.find((s) => s.nodeId === "llm-1");
    expect(llmStep?.outputText).toBe("模拟 AI 产出内容");

    const statusCheck = await runTool("loom_workflow", ctx, {
      action: "status",
      run_id: runObj.id,
    });
    expect(statusCheck.ok).toBe(true);
    expect((statusCheck.run as { id: string }).id).toBe(runObj.id);
  });

  it("creates, auto-layouts, validates, and updates workflows via loom_workflow(save)", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // Rejects invalid edge targeting trigger
    const invalidRes = await runTool("loom_workflow", ctx, {
      action: "save",
      name: "非法连线流",
      nodes: [
        { id: "n-trig", kind: "trigger", title: "入口" },
        { id: "n-llm", kind: "llm", title: "处理" },
      ],
      edges: [{ source: "n-llm", target: "n-trig" }],
    });
    expect(invalidRes.error).toContain("cannot receive incoming edges");

    // Creates a branching workflow with auto-layout and condition branch normalization
    const created = await runTool("loom_workflow", ctx, {
      action: "save",
      name: "AI 搭建的新品策划流",
      description: "自动排布与分支校验测试",
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "需求入口",
          config: {
            triggerType: "manual",
            defaultInput: "秋季新品手冲咖啡",
            includeCanvasContext: true,
          },
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "创意策划",
          config: { prompt: "围绕 {{input}} 撰写策划" },
        },
        {
          id: "n-cond",
          kind: "condition",
          title: "质量检查",
          config: {
            rule: "方案完整走 yes，否则走 no",
            routes: [
              { id: "yes", label: "通过产出" },
              { id: "no", label: "退回提醒" },
            ],
          },
        },
        {
          id: "n-doc",
          kind: "artifact",
          title: "创意简报",
          config: { kind: "document", title: "新品创意简报", deliverToCanvas: true },
        },
        {
          id: "n-no",
          kind: "notify",
          title: "退回提示",
          config: { target: "notify", message: "方案待补全" },
        },
      ],
      edges: [
        { source: "n-trig", target: "n-llm" },
        { source: "n-llm", target: "n-cond" },
        { source: "n-cond", target: "n-doc", branch: "yes" },
        { source: "n-cond", target: "n-no", branch: "no" },
      ],
    });

    expect(created.ok).toBe(true);
    expect(created.action).toBe("created");
    const wf = created.workflow as {
      id: string;
      name: string;
      nodes: Array<{ id: string; position: { x: number; y: number } }>;
      edges: Array<{ source: string; target: string; branch?: string; label?: string }>;
    };
    expect(wf.nodes).toHaveLength(5);
    // Auto-layout advances x monotonically along DAG depth
    const xById = new Map(wf.nodes.map((n) => [n.id, n.position.x]));
    expect(xById.get("n-trig")!).toBeLessThan(xById.get("n-llm")!);
    expect(xById.get("n-llm")!).toBeLessThan(xById.get("n-cond")!);
    expect(xById.get("n-cond")!).toBeLessThan(xById.get("n-doc")!);
    // Condition edge labels automatically hydrated from route labels
    expect(wf.edges.find((e) => e.target === "n-doc")?.label).toBe("通过产出");
    expect(wf.edges.find((e) => e.target === "n-no")?.label).toBe("退回提醒");

    // Updates workflow in-place by workflow_id
    const updated = await runTool("loom_workflow", ctx, {
      action: "save",
      workflow_id: wf.id,
      name: "AI 搭建的新品策划流 v2",
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "入口",
          config: { triggerType: "schedule", scheduleFreq: "每天", scheduleTime: "09:00" },
        },
        { id: "n-appr", kind: "approval", title: "人工拍板", config: { mode: "ai" } },
      ],
      edges: [{ source: "n-trig", target: "n-appr" }],
    });
    expect(updated.ok).toBe(true);
    expect(updated.action).toBe("updated");
    expect((updated.workflow as { name: string }).name).toBe("AI 搭建的新品策划流 v2");
    expect((updated.warnings as string[])[0]).toContain("schedule/webhook");
  });

  it("exposes live workflow capabilities and supports incremental patch, duplicate, and delete", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    // 1. Capabilities introspection
    const caps = await runTool("loom_workflow", ctx, { action: "capabilities" });
    expect(caps.ok).toBe(true);
    expect(caps.action).toBe("capabilities");
    const catalog = caps.nodeCatalog as Array<{ kind: string }>;
    expect(catalog.map((c) => c.kind)).toEqual(
      expect.arrayContaining([
        "trigger",
        "asset",
        "llm",
        "condition",
        "approval",
        "artifact",
        "notify",
      ]),
    );
    expect(Array.isArray(caps.notificationChannels)).toBe(true);
    expect(caps.librarySummary).toBeTruthy();

    // 2. Create base workflow
    const created = await runTool("loom_workflow", ctx, {
      action: "save",
      name: "主视觉海报流",
      nodes: [
        {
          id: "n-trig",
          kind: "trigger",
          title: "入口",
          config: { triggerType: "manual", defaultInput: "新品发布" },
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "创意策划",
          config: { executionMode: "model", model: "gpt-4o", prompt: "策划：{{input}}" },
        },
        {
          id: "n-img",
          kind: "artifact",
          title: "生成海报",
          config: { kind: "image", aspect: "3:4", prompt: "{{input}}" },
        },
      ],
      edges: [
        { source: "n-trig", target: "n-llm" },
        { source: "n-llm", target: "n-img" },
      ],
    });
    expect(created.ok).toBe(true);
    const wfId = (created.workflow as { id: string }).id;

    // 3. Surgical patch: merge config on n-llm (keeping model='gpt-4o'), insert approval, rewire edges
    const patched = await runTool("loom_workflow", ctx, {
      action: "patch",
      workflow_id: wfId,
      patch_nodes: [
        { id: "n-llm", title: "资深创意策划", config: { prompt: "深度策划：{{input}}" } },
      ],
      add_nodes: [{ id: "n-appr", kind: "approval", title: "风格拍板", config: { mode: "ai" } }],
      remove_edge_ids: ["n-llm->n-img"],
      add_edges: [
        { source: "n-llm", target: "n-appr" },
        { source: "n-appr", target: "n-img" },
      ],
    });
    expect(patched.ok).toBe(true);
    expect(patched.action).toBe("patched");
    expect(patched.patchedNodeIds).toEqual(["n-llm"]);
    expect(patched.addedNodeIds).toEqual(["n-appr"]);

    const inspected = await runTool("loom_workflow", ctx, { action: "get", workflow_id: wfId });
    const inspectedWf = inspected.workflow as {
      nodes: Array<{ id: string; title: string; config: Record<string, unknown> }>;
      edges: Array<{ source: string; target: string }>;
    };
    const llmNode = inspectedWf.nodes.find((n) => n.id === "n-llm");
    expect(llmNode?.title).toBe("资深创意策划");
    expect(llmNode?.config.model).toBe("gpt-4o");
    expect(llmNode?.config.prompt).toBe("深度策划：{{input}}");
    expect(inspectedWf.edges.some((e) => e.source === "n-llm" && e.target === "n-appr")).toBe(true);
    expect(inspectedWf.edges.some((e) => e.source === "n-appr" && e.target === "n-img")).toBe(true);
    expect(inspectedWf.edges.some((e) => e.source === "n-llm" && e.target === "n-img")).toBe(false);

    // 4. Duplicate and delete
    const dup = await runTool("loom_workflow", ctx, {
      action: "duplicate",
      workflow_id: wfId,
      name: "主视觉海报流 · 备份",
    });
    expect(dup.ok).toBe(true);
    expect(dup.action).toBe("duplicated");
    const dupId = (dup.workflow as { id: string }).id;
    expect(dupId).not.toBe(wfId);

    const del = await runTool("loom_workflow", ctx, {
      action: "delete",
      workflow_id: dupId,
    });
    expect(del.ok).toBe(true);
    expect(del.action).toBe("deleted");
    const missing = await runTool("loom_workflow", ctx, { action: "get", workflow_id: dupId });
    expect(missing.error).toContain("Workflow not found");
  });

  it("distills active canvas cards via loom_workflow(distill_from_canvas) with 1:1 cardIdByNodeId", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    // Seed a real canvas card via loom_canvas
    const cardRes = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "document",
      title: "主视觉创意说明",
      content: "极简雾白咖啡杯棚拍方案",
    });
    expect(cardRes.ok).toBe(true);

    const distilled = await runTool("loom_workflow", ctx, {
      action: "distill_from_canvas",
      name: "工具蒸馏画布测试流",
      parameterize: false,
      save: true,
    });
    expect(distilled.ok).toBe(true);
    expect(distilled.action).toBe("distilled");
    expect(distilled.saved).toBe(true);
    expect(distilled.source).toBe("canvas");
    expect((distilled.workflow as { name: string }).name).toBe("工具蒸馏画布测试流");
    expect(
      Object.keys((distilled.cardIdByNodeId as Record<string, string>) ?? {}).length,
    ).toBeGreaterThanOrEqual(1);
  });
});

describe("deferred Step 2 loom tools bridge", () => {
  it("defers Step 2 loom tools and discovers them via find_tool", () => {
    const { listed, deferred } = partitionTools(loomTools);
    const listedNames = new Set(listed.map((tool) => tool.name));
    const deferredNames = new Set(deferred.map((tool) => tool.name));

    const expectedDeferred = ["loom_doc", "loom_clip", "loom_skills"];

    for (const name of expectedDeferred) {
      expect(deferredNames.has(name)).toBe(true);
      expect(listedNames.has(name)).toBe(false);
    }

    // loom_canvas, loom_webpage, loom_slides, loom_media and loom_workflow are Tier-1 core native tools
    expect(listedNames.has("loom_canvas")).toBe(true);
    expect(listedNames.has("loom_webpage")).toBe(true);
    expect(listedNames.has("loom_slides")).toBe(true);
    expect(listedNames.has("loom_media")).toBe(true);
    expect(listedNames.has("loom_workflow")).toBe(true);
    expect(deferredNames.has("loom_workflow")).toBe(false);

    expect(listedNames.has("find_tool")).toBe(true);
    expect(listedNames.has("use_tool")).toBe(true);

    const exactHits = findBuiltinTools(deferred, { names: expectedDeferred });
    expect(exactHits.map((hit) => hit.name).sort()).toEqual([...expectedDeferred].sort());

    const skillsHits = findBuiltinTools(deferred, { query: "skills marketplace" });
    expect(skillsHits.map((hit) => hit.name)).toContain("loom_skills");
  });
});
