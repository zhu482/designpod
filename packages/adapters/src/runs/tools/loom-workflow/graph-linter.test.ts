import type {
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import { describe, expect, it } from "vitest";
import { lintAndNormalizeWorkflowGraph } from "./graph-linter.js";
import { buildWorkflowRunDiagnostics, formatRunSummary } from "./graph-ops.js";

function node(
  id: string,
  kind: LoomWorkflowNode["kind"],
  title: string,
  config: Record<string, unknown> = {},
): LoomWorkflowNode {
  return { id, kind, title, position: { x: 0, y: 0 }, config };
}

function edge(source: string, target: string, branch?: string): LoomWorkflowEdge {
  return {
    id: `e-${source}-${target}${branch ? `-${branch}` : ""}`,
    source,
    target,
    ...(branch ? { branch } : {}),
  };
}

describe("lintAndNormalizeWorkflowGraph", () => {
  it("passes all built-in Chinese and English preset workflows with zero errors", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      for (const preset of createDefaultPresetWorkflows(locale)) {
        const res = lintAndNormalizeWorkflowGraph(preset.nodes ?? [], preset.edges ?? []);
        expect(res.errors, `preset ${preset.presetId} (${locale})`).toEqual([]);
      }
    }
  });

  it("auto-normalizes legacy media, Chinese scheduleFreq, snake_case artifact fields, and legacy workspace target", () => {
    const res = lintAndNormalizeWorkflowGraph(
      [
        node("n-t", "trigger", "定时入口", {
          triggerType: "schedule",
          scheduleFreq: "每天",
          scheduleTime: "09:00",
        }),
        node("n-m", "media", "生图", {
          aspect: "3:4",
          reference_strategy: "library_first",
          prompt: "{{input}}",
        }),
        node("n-n", "notify", "通知", {
          target: "workspace",
          message: "done",
        }),
      ],
      [edge("n-t", "n-m"), edge("n-m", "n-n")],
    );

    expect(res.errors).toEqual([]);
    expect(res.nodes[0]!.config.scheduleFreq).toBe("daily");
    expect(res.nodes[1]!.kind).toBe("artifact");
    expect(res.nodes[1]!.config.kind).toBe("image");
    expect(res.nodes[1]!.config.referenceStrategy).toBe("library_first");
    expect(res.nodes[2]!.config.target).toBe("notify");
    expect(res.autoFixes.length).toBeGreaterThanOrEqual(4);
  });

  it("blocks broken or non-upstream {{nodeId.output}} template references", () => {
    const res = lintAndNormalizeWorkflowGraph(
      [
        node("n-trig", "trigger", "入口"),
        node("n-a", "llm", "分支A", { prompt: "使用 {{n-missing.output}} 和 {{n-b.output}}" }),
        node("n-b", "llm", "分支B", { prompt: "{{n-trig.output}}" }),
      ],
      [edge("n-trig", "n-a"), edge("n-trig", "n-b")],
    );

    expect(res.errors).toHaveLength(2);
    expect(res.errors[0]!.message).toContain("unknown node");
    expect(res.errors[1]!.message).toContain("not upstream");
  });

  it("blocks invalid enums, unwired condition routes, empty custom approval questions, bad URLs, and self-recursive subworkflows", () => {
    const res = lintAndNormalizeWorkflowGraph(
      [
        node("n-t", "trigger", "入口", { triggerType: "magic" }),
        node("n-c", "condition", "判断", {
          rule: "是否通过",
          routes: [
            { id: "pass", label: "通过" },
            { id: "retry", label: "重写" },
          ],
          maxLoops: 9,
        }),
        node("n-ap", "approval", "审批", { mode: "custom", questions: [] }),
        node("n-art", "artifact", "出图", {
          kind: "image",
          aspect: "99:1",
          resolution: "8K",
          countMode: "random",
          model: "fake-image-model",
          prompt: "test",
        }),
        node("n-br", "browser", "抓取", { action: "extract", url: "not-a-url" }),
        node("n-sub", "subworkflow", "子流程", { workflowId: "wf-self" }),
      ],
      [
        edge("n-t", "n-c"),
        edge("n-c", "n-ap", "pass"),
        edge("n-ap", "n-art"),
        edge("n-art", "n-br"),
        edge("n-br", "n-sub"),
      ],
      {
        currentWorkflowId: "wf-self",
        savedWorkflowIds: new Set(["wf-self", "wf-other"]),
        imageModelIds: new Set(["real-img-model"]),
      },
    );

    const keys = res.errors.map((e) => `${e.nodeId}.${e.field}`);
    expect(keys).toEqual(
      expect.arrayContaining([
        "n-t.triggerType",
        "n-c.maxLoops",
        "n-c.routes",
        "n-ap.questions",
        "n-art.aspect",
        "n-art.resolution",
        "n-art.countMode",
        "n-art.model",
        "n-br.url",
        "n-sub.workflowId",
      ]),
    );
  });

  it("blocks fabricated assetIds, designSystemId, messaging channelIds, and unknown subworkflows", () => {
    const res = lintAndNormalizeWorkflowGraph(
      [
        node("n-a", "asset", "素材", { assetIds: ["fake-asset-1"] }),
        node("n-art", "artifact", "网页", {
          kind: "webpage",
          designSystemId: "fake-ds-1",
          prompt: "{{input}}",
        }),
        node("n-msg", "notify", "推飞书", { target: "messaging", channelIds: ["fake-ch-1"] }),
        node("n-sub", "subworkflow", "子流", { workflowId: "wf-nonexistent" }),
      ],
      [edge("n-a", "n-art"), edge("n-art", "n-msg"), edge("n-msg", "n-sub")],
      {
        assetIds: new Set(["real-asset-1"]),
        channelIds: new Set(["real-ch-1"]),
        savedWorkflowIds: new Set(["wf-real-1"]),
      },
    );

    const keys = res.errors.map((e) => `${e.nodeId}.${e.field}`);
    expect(keys).toEqual(
      expect.arrayContaining([
        "n-a.assetIds",
        "n-art.designSystemId",
        "n-msg.channelIds",
        "n-sub.workflowId",
      ]),
    );
  });

  it("warns on redundant notify(file) directly downstream of an artifact node", () => {
    const res = lintAndNormalizeWorkflowGraph(
      [
        node("n-t", "trigger", "入口"),
        node("n-art", "artifact", "文档", { kind: "document", prompt: "{{input}}" }),
        node("n-file", "notify", "归档", { target: "file", filePath: "outputs/a.md" }),
      ],
      [edge("n-t", "n-art"), edge("n-art", "n-file")],
    );

    expect(res.errors).toEqual([]);
    expect(res.warnings.some((w) => w.includes("Notify(file)"))).toBe(true);
  });

  it("warns when a workflow exceeds 9 processing nodes or an LLM feeds condition/auto-batch with a vague prompt", () => {
    const chainNodes: LoomWorkflowNode[] = [node("n-t", "trigger", "入口")];
    const chainEdges: LoomWorkflowEdge[] = [];
    for (let i = 1; i <= 10; i++) {
      chainNodes.push(
        node(`n-s${i}`, "llm", `步骤${i}`, {
          prompt: `请按固定结构详细整理步骤 ${i} 的输入内容并输出编号结论：{{input}}`,
        }),
      );
      chainEdges.push(edge(i === 1 ? "n-t" : `n-s${i - 1}`, `n-s${i}`));
    }
    const oversized = lintAndNormalizeWorkflowGraph(chainNodes, chainEdges);
    expect(oversized.errors).toEqual([]);
    expect(oversized.warnings.some((w) => w.includes("subworkflow"))).toBe(true);

    const vague = lintAndNormalizeWorkflowGraph(
      [
        node("n-t", "trigger", "入口"),
        node("n-llm", "llm", "随便写点", { prompt: "写一下 {{input}}" }),
        node("n-img", "artifact", "自动组图", {
          kind: "image",
          countMode: "auto",
          maxCount: 4,
          prompt: "{{n-llm.output}}",
        }),
      ],
      [edge("n-t", "n-llm"), edge("n-llm", "n-img")],
    );
    expect(vague.errors).toEqual([]);
    expect(vague.warnings.some((w) => w.includes("structured output contract"))).toBe(true);
  });
});

describe("buildWorkflowRunDiagnostics & formatRunSummary", () => {
  it("builds secret-redacted failure diagnostics with rendered prompt, upstream inputs, unresolved placeholders, and repairHint", () => {
    const workflow: LoomWorkflowDefinition = {
      id: "wf-diag-1",
      name: "诊断测试流",
      description: "",
      nodes: [
        node("n-t", "trigger", "入口", { triggerType: "manual", webhookSecret: "top-secret-123" }),
        node("n-web", "artifact", "网页", { kind: "webpage", prompt: "{{input}}" }),
        node("n-fail", "llm", "失败步骤", {
          prompt: "根据 {{n-t.output}} 与 {{n-missing.output}} 生成方案",
          apiKey: "sk-fake-should-redact",
        }),
      ],
      edges: [edge("n-t", "n-fail"), edge("n-web", "n-fail")],
      createdAt: 1,
      updatedAt: 1,
    };
    const run: LoomWorkflowRun = {
      id: "wfr-diag-1",
      workflowId: "wf-diag-1",
      status: "failed",
      triggerInput: "极简咖啡杯",
      startedAt: 1000,
      finishedAt: 3500,
      error: "Model error",
      stepRuns: {
        "n-t": { nodeId: "n-t", status: "succeeded", outputText: "极简咖啡杯" },
        "n-web": {
          nodeId: "n-web",
          status: "succeeded",
          outputText: "<!DOCTYPE html><html><body>huge</body></html>",
          outputPath: "outputs/pages/a.html",
        },
        "n-fail": {
          nodeId: "n-fail",
          status: "failed",
          startedAt: 1500,
          finishedAt: 3500,
          error: "Model error",
        },
      },
    };

    const diags = buildWorkflowRunDiagnostics(run, workflow);
    expect(diags).toHaveLength(1);
    const d = diags[0]!;
    expect(d.nodeId).toBe("n-fail");
    expect(d.durationMs).toBe(2000);
    expect(d.nodeConfig.apiKey).toBe("[REDACTED]");
    expect(d.renderedInputPreview).toContain("根据 极简咖啡杯");
    expect(d.unresolvedPlaceholders).toEqual(["{{n-missing.output}}"]);
    expect(d.upstreamInputs.find((u) => u.nodeId === "n-web")?.outputPreview).toBe(
      "[HTML deliverable omitted]",
    );
    expect(d.repairHint).toContain('action="patch"');
    expect(d.repairHint).toContain('action="rerun_step"');

    // formatRunSummary automatically attaches diagnostics for failed runs and strips raw HTML from steps
    const summary = formatRunSummary(run, { workflow });
    expect(summary.diagnostics).toHaveLength(1);
    expect(summary.steps.find((s) => s.nodeId === "n-web")?.outputText).toBeUndefined();
  });
});
