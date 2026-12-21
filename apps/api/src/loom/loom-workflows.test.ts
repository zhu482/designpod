import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import type { Actor } from "@designpod/contracts";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

async function waitForRunStatus(
  probe: () => Promise<LoomWorkflowRun>,
  targetStatuses: readonly string[],
  timeoutMs = 2000,
): Promise<LoomWorkflowRun> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await probe();
    if (targetStatuses.includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for run statuses: ${targetStatuses.join(", ")}`);
}

describe("Loom Workflows Engine & API (/api/loom/workflows/*)", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let llmCalls: string[];
  let llmImageCalls: Array<readonly string[] | undefined>;
  let mediaCalls: Array<{
    surface: "image" | "video";
    prompt: string;
    aspect?: string;
    model?: string;
    resolution?: string;
  }>;
  let webhookCalls: Array<{ url: string; payload: Record<string, unknown> }>;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-wf-"));
    llmCalls = [];
    llmImageCalls = [];
    mediaCalls = [];
    webhookCalls = [];
    const actor: Actor = {
      userId: "user-wf",
      spaceId: "space-wf",
      email: "wf@example.com",
      isDeploymentOwner: true,
    };
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => actor,
      runPersonalAssetPrompt: async (_scope, prompt, imagePaths) => {
        llmCalls.push(prompt);
        llmImageCalls.push(imagePaths);
        if (prompt.includes("【条件退回第 1 次修改意见】")) {
          return "第二版达标输出";
        }
        if (prompt.includes("候选路线：")) {
          if (prompt.includes("第二版达标输出")) {
            return '{"branch":"r-pass","reason":"二版已达标"}';
          }
          if (prompt.includes("重写测试草稿")) {
            return '{"branch":"r-retry","reason":"需要重写一次"}';
          }
          return '{"branch":"r-b","reason":"命中 B 路线"}';
        }
        if (prompt.includes('{"branch":"yes"')) {
          return '{"branch":"yes","reason":"已包含钩子与核心卖点"}';
        }
        if (prompt.includes("单文件 HTML")) {
          return "```html\n<!doctype html><html><body><h1>测试互动网页</h1></body></html>\n```";
        }
        if (prompt.includes("工作流人工拍板助手")) {
          return JSON.stringify([
            {
              id: "q-dir",
              title: "1. 主视觉方向先选哪套？",
              type: prompt.includes("multiple") ? "multiple" : "single",
              options: ["方向 A · 晨光窗台", "方向 B · 通勤切片"],
            },
            {
              id: "q-light",
              title: "2. 光线氛围倾向？",
              type: "single",
              options: ["晨窗软光 5200K", "阴天漫射"],
            },
          ]);
        }
        if (prompt.includes("重写测试")) {
          return "重写测试草稿";
        }
        return "方向 A｜晨光窗台 · 都市松弛感咖啡杯主视觉构图与光线方案";
      },
      generateWorkflowMedia: async (input) => {
        mediaCalls.push({
          surface: input.surface,
          prompt: input.prompt,
          ...(input.aspect ? { aspect: input.aspect } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.resolution ? { resolution: input.resolution } : {}),
        });
        return {
          id: "media-test-1",
          outputPath: "outputs/images/poster-hero.png",
          previewUrl: `/api/loom/agents/${encodeURIComponent(input.agentId)}/files/raw?path=outputs%2Fimages%2Fposter-hero.png`,
        };
      },
      sendWorkflowWebhook: async (input) => {
        webhookCalls.push(input);
        return { status: 202 };
      },
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("starts empty and supports workflow CRUD", async () => {
    const listRes = await app.request("/api/loom/workflows");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { workflows: LoomWorkflowSummary[] };
    expect(listed.workflows).toEqual([]);

    const createRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "自定义测试流", description: "测试描述" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { workflow: LoomWorkflowDefinition };
    expect(created.workflow.name).toBe("自定义测试流");
    expect(created.workflow.nodes.length).toBeGreaterThanOrEqual(2);

    const patchRes = await app.request(`/api/loom/workflows/${created.workflow.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "改名后的工作流" }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { workflow: LoomWorkflowDefinition }).workflow.name).toBe(
      "改名后的工作流",
    );

    const delRes = await app.request(`/api/loom/workflows/${created.workflow.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);

    const getMissing = await app.request(`/api/loom/workflows/${created.workflow.id}`);
    expect(getMissing.status).toBe(404);
  });

  it("runs a DAG to human-approval gate, pauses with AI questions, resumes on submit, and supports rerun", async () => {
    const posterPreset = createDefaultPresetWorkflows().find((w) => w.name === "新品主视觉海报")!;
    const wfCreateRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(posterPreset),
    });
    expect(wfCreateRes.status).toBe(201);
    const posterWf = ((await wfCreateRes.json()) as { workflow: LoomWorkflowDefinition }).workflow;

    // 1. Start run
    const startRes = await app.request(`/api/loom/workflows/${posterWf.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ triggerInput: "秋季胡桃木咖啡杯海报", agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as { run: LoomWorkflowRun };

    // 2. Wait for pause at human-approval gate
    const pausedRun = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${started.run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["waiting", "failed"]);

    expect(pausedRun.status).toBe("waiting");
    expect(pausedRun.waitingNodeId).toBe("node-approval");
    expect(pausedRun.stepRuns["node-llm"]?.status).toBe("succeeded");
    expect(pausedRun.stepRuns["node-approval"]?.approvalQuestions?.length).toBe(2);

    // 3. Submit approval answers and wait for completion
    const approveRes = await app.request(
      `/api/loom/workflows/runs/${started.run.id}/steps/node-approval/approval`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          answers: { "q-dir": "方向 A · 晨光窗台", "q-light": "晨窗软光 5200K" },
        }),
      },
    );
    expect(approveRes.status).toBe(200);

    const doneRun = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${started.run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(doneRun.status).toBe("succeeded");
    expect(doneRun.stepRuns["node-media"]?.status).toBe("succeeded");
    expect(doneRun.stepRuns["node-notify"]?.status).toBe("succeeded");
    expect(doneRun.stepRuns["node-notify"]?.outputText).toContain("已执行完成");

    // 4. Single-step rerun from LLM node resets downstream & pauses again at approval
    const callsBeforeRerun = llmCalls.length;
    const rerunRes = await app.request(
      `/api/loom/workflows/runs/${started.run.id}/steps/node-llm/rerun`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cascade: true }),
      },
    );
    expect(rerunRes.status).toBe(200);

    const rePaused = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${started.run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["waiting", "failed"]);
    expect(rePaused.status).toBe("waiting");
    expect(llmCalls.length).toBeGreaterThan(callsBeforeRerun);

    // 5. Cancel while waiting
    const cancelRes = await app.request(`/api/loom/workflows/runs/${started.run.id}/cancel`, {
      method: "POST",
    });
    expect(cancelRes.status).toBe(200);
    const cancelledBody = (await cancelRes.json()) as { run: LoomWorkflowRun };
    expect(cancelledBody.run.status).toBe("cancelled");
  });

  it("evaluates conditional branch, skips non-matching branch, and saves artifact to canvas & library", async () => {
    const scriptPreset = createDefaultPresetWorkflows().find((w) => w.name === "短视频脚本策划")!;
    const wfCreateRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(scriptPreset),
    });
    expect(wfCreateRes.status).toBe(201);
    const scriptWf = ((await wfCreateRes.json()) as { workflow: LoomWorkflowDefinition }).workflow;

    const startRes = await app.request(`/api/loom/workflows/${scriptWf.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ triggerInput: "便携保温咖啡杯 30 秒种草", agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const finished = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(finished.status).toBe("succeeded");
    expect(finished.stepRuns["s-condition"]?.branchTaken).toBe("yes");
    expect(finished.stepRuns["s-artifact"]?.status).toBe("succeeded");
    expect(finished.stepRuns["s-artifact"]?.outputPath).toBeTruthy();
    expect(finished.stepRuns["s-artifact"]?.outputAssetIds?.length).toBeGreaterThan(0);
    expect(finished.stepRuns["s-notify"]?.status).toBe("skipped");
  });

  it("populates knowledge graph workflow lineage from source personal asset to output artifact", async () => {
    await app.request("/api/loom/personal-assets/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoAnalyzeOnSave: false }),
    });

    const createAssetRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "品牌白皮书.txt",
        kind: "text",
        content: "主色调月岩白 + 浅胡桃木",
      }),
    });
    expect(createAssetRes.status).toBe(201);
    const createdAsset = (await createAssetRes.json()) as { id: string };

    const createWfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "血缘闭环验证流",
        nodes: [
          {
            id: "n-asset",
            kind: "asset",
            title: "参考白皮书",
            position: { x: 80, y: 200 },
            config: { assetIds: [createdAsset.id], text: "" },
          },
          {
            id: "n-llm",
            kind: "llm",
            title: "提炼卖点",
            position: { x: 380, y: 200 },
            config: { prompt: "提炼核心卖点：\n{{input}}" },
          },
          {
            id: "n-out",
            kind: "artifact",
            title: "卖点总结文档",
            position: { x: 700, y: 200 },
            config: { kind: "document", title: "卖点总结文档" },
          },
        ],
        edges: [
          { id: "e1", source: "n-asset", target: "n-llm" },
          { id: "e2", source: "n-llm", target: "n-out" },
        ],
      }),
    });
    expect(createWfRes.status).toBe(201);
    const { workflow } = (await createWfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");

    const lineageRes = await app.request("/api/loom/personal-assets/lineage");
    expect(lineageRes.status).toBe(200);
    const lineageBody = (await lineageRes.json()) as {
      ok: boolean;
      lineage: {
        workflows: Array<{
          workflowId: string;
          workflowTitle: string;
          fileIds: string[];
          derivations: Array<{ fromFileId: string; toFileId: string; label: string }>;
        }>;
      };
    };
    const wfLineage = lineageBody.lineage.workflows.find((w) => w.workflowId === workflow.id);
    expect(wfLineage).toBeDefined();
    expect(wfLineage!.fileIds).toContain(createdAsset.id);
    expect(wfLineage!.fileIds.length).toBeGreaterThanOrEqual(2);
    expect(
      wfLineage!.derivations.some(
        (d) => d.fromFileId === createdAsset.id && d.toFileId !== createdAsset.id,
      ),
    ).toBe(true);
  });

  it("Card 1 (trigger): injects canvas context, validates webhook trigger & secret, and matches chat scenario", async () => {
    // Seed a real canvas project with a card in bot-1 workspace
    const projRes = await app.request("/api/loom/agents/bot-1/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "冬季上新项目" }),
    });
    expect(projRes.status).toBe(201);
    const project = (await projRes.json()) as { id: string };
    const patchCanvasRes = await app.request(
      `/api/loom/agents/bot-1/canvas/state?projectId=${encodeURIComponent(project.id)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          changes: {
            nodes: [
              {
                id: "card-1",
                type: "artifact",
                position: { x: 0, y: 0 },
                data: {
                  title: "冬季暖手杯主文案",
                  kind: "document",
                  text: "突出磨砂手感与 12 小时锁温",
                },
              },
            ],
          },
        }),
      },
    );
    expect(patchCanvasRes.status).toBe(200);

    // Create workflow with chat scenario + webhook secret + includeCanvasContext
    const createRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "冬季上新社媒套餐",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "触发器",
            position: { x: 40, y: 180 },
            config: {
              triggerType: "chat",
              scenario: "策划冬季上新暖手杯宣传海报与社媒文案",
              webhookSecret: "top-secret-888",
              includeCanvasContext: true,
              defaultInput: "生成冬季新品首图",
            },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "AI 创作",
            position: { x: 320, y: 180 },
            config: { prompt: "执行：\n{{input}}" },
          },
        ],
        edges: [{ id: "e-1", source: "t-1", target: "l-1" }],
      }),
    });
    expect(createRes.status).toBe(201);
    const { workflow } = (await createRes.json()) as { workflow: LoomWorkflowDefinition };

    // 1. Chat scenario matching endpoint
    const matchRes = await app.request("/api/loom/workflows/match", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "帮我策划冬季上新暖手杯宣传海报" }),
    });
    expect(matchRes.status).toBe(200);
    const matched = (await matchRes.json()) as {
      matches: Array<{ workflowId: string; score: number }>;
    };
    expect(matched.matches.some((m) => m.workflowId === workflow.id && m.score > 0)).toBe(true);

    // 2. Webhook secret check (403 on wrong secret, 201 on valid secret)
    const badHook = await app.request(`/api/loom/workflows/${workflow.id}/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-loom-webhook-secret": "wrong" },
      body: JSON.stringify({ input: "外部触发" }),
    });
    expect(badHook.status).toBe(403);

    const goodHook = await app.request(`/api/loom/workflows/${workflow.id}/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-loom-webhook-secret": "top-secret-888" },
      body: JSON.stringify({
        input: "Webhook 触发上新文案",
        agentId: "bot-1",
        projectId: project.id,
      }),
    });
    expect(goodHook.status).toBe(201);
    const { run } = (await goodHook.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");
    expect(done.stepRuns["t-1"]?.outputText).toContain("冬季暖手杯主文案");
    expect(llmCalls.some((p) => p.includes("突出磨砂手感与 12 小时锁温"))).toBe(true);
  });

  it("Card 2 (asset): extracts text content, resolves @alias, and passes cached imagePath to multimodal LLM", async () => {
    await app.request("/api/loom/personal-assets/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoAnalyzeOnSave: false }),
    });

    const textAssetRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "包装规格说明.txt",
        kind: "text",
        content: "瓶身采用再生铝材质，高度 185mm，直径 68mm。",
      }),
    });
    expect(textAssetRes.status).toBe(201);
    const textAsset = (await textAssetRes.json()) as { id: string };

    // Minimal 1x1 PNG base64
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const imgAssetRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "参考主图.png",
        kind: "image",
        filename: "hero-ref.png",
        mime: "image/png",
        base64: pngBase64,
      }),
    });
    expect(imgAssetRes.status).toBe(201);
    const imgAsset = (await imgAssetRes.json()) as { id: string };

    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "素材内容与图片多模态注入",
        nodes: [
          {
            id: "a-1",
            kind: "asset",
            title: "参考素材",
            position: { x: 40, y: 180 },
            config: {
              assetIds: [imgAsset.id, textAsset.id],
              text: "请结合 @图1 的构图和 @文件1 的尺寸写详情页文案",
            },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "AI 执行",
            position: { x: 320, y: 180 },
            config: { prompt: "{{input}}" },
          },
        ],
        edges: [{ id: "e-a-l", source: "a-1", target: "l-1" }],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");

    const assetOutput = done.stepRuns["a-1"]?.outputText || "";
    expect(assetOutput).toContain("瓶身采用再生铝材质，高度 185mm");
    expect(assetOutput).toContain("@图1（参考主图.png）");
    expect(assetOutput).toContain("@文件1（包装规格说明.txt）");
    expect(done.stepRuns["a-1"]?.outputPath).toMatch(/workflow-asset-cache/);
    expect(llmImageCalls.some((imgs) => Array.isArray(imgs) && imgs.length === 1)).toBe(true);
  });

  it("Card 3 (AI 执行): injects mounted skills, direct assets, and cross-card @mentions", async () => {
    await app.request("/api/loom/personal-assets/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoAnalyzeOnSave: false }),
    });

    const docRes = await app.request("/api/loom/personal-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "品牌调性手册.md",
        kind: "text",
        content: "品牌关键词：克制、留白、月岩白。",
      }),
    });
    expect(docRes.status).toBe(201);
    const docAsset = (await docRes.json()) as { id: string };

    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "AI 执行增强测试",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "核心命题",
            position: { x: 40, y: 180 },
            config: { defaultInput: "便携钛金属茶具" },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "文案主笔",
            position: { x: 340, y: 180 },
            config: {
              executionMode: "agent",
              agentId: "bot-1",
              skills: ["品牌爆款文案法"],
              assetIds: [docAsset.id],
              prompt: "请参照 @核心命题 输出 3 句主标题",
            },
          },
        ],
        edges: [{ id: "e-1", source: "t-1", target: "l-1" }],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");

    const promptUsed = llmCalls.at(-1) || "";
    expect(promptUsed).toContain("品牌爆款文案法");
    expect(promptUsed).toContain("克制、留白、月岩白");
    expect(promptUsed).toContain("「核心命题」产出（便携钛金属茶具）");
    expect(done.stepRuns["l-1"]?.outputAssetIds).toContain(docAsset.id);
  });

  it("Card 6 (画布产物): unifies 6 modalities (image params, webpage html to canvas, deliverToCanvas=false)", async () => {
    const projRes = await app.request("/api/loom/agents/bot-1/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "产物验收项目" }),
    });
    expect(projRes.status).toBe(201);
    const project = (await projRes.json()) as { id: string };

    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "六形态画布产物测试",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "触发器",
            position: { x: 40, y: 180 },
            config: { defaultInput: "智能调温咖啡杯" },
          },
          {
            id: "art-img",
            kind: "artifact",
            title: "画布海报",
            position: { x: 340, y: 100 },
            config: {
              kind: "image",
              model: "gpt-image-1.5",
              aspect: "3:4",
              resolution: "2K",
              prompt: "极简咖啡杯 {{input}}",
              deliverToCanvas: true,
            },
          },
          {
            id: "art-web",
            kind: "artifact",
            title: "互动落地页",
            position: { x: 340, y: 260 },
            config: {
              kind: "webpage",
              title: "咖啡杯专题页",
              detailLevel: "detailed",
              requirements: "突出双层隔热设计",
              deliverToCanvas: true,
            },
          },
          {
            id: "art-pass",
            kind: "artifact",
            title: "中间稿（不上画布）",
            position: { x: 340, y: 420 },
            config: {
              kind: "document",
              title: "中间大纲",
              requirements: "整理简短要点",
              deliverToCanvas: false,
            },
          },
        ],
        edges: [
          { id: "e-img", source: "t-1", target: "art-img" },
          { id: "e-web", source: "t-1", target: "art-web" },
          { id: "e-pass", source: "t-1", target: "art-pass" },
        ],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1", projectId: project.id }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");

    expect(
      mediaCalls.some(
        (c) => c.model === "gpt-image-1.5" && c.aspect === "3:4" && c.resolution === "2K",
      ),
    ).toBe(true);
    expect(done.stepRuns["art-web"]?.outputPath).toMatch(/\.html$/);
    expect(done.stepRuns["art-pass"]?.outputPath).toBeUndefined();
    expect(done.stepRuns["art-pass"]?.outputText).toBeTruthy();

    const canvasRes = await app.request(
      `/api/loom/agents/bot-1/canvas/state?projectId=${encodeURIComponent(project.id)}`,
    );
    expect(canvasRes.status).toBe(200);
    const canvasData = (await canvasRes.json()) as {
      state: {
        workbenchImages?: Array<{ id: string; name?: string; path?: string; src?: string }>;
        workbenchBasicNodes?: Array<{
          id: string;
          kind?: string;
          artifactFormat?: string;
          title?: string;
          projectFilePath?: string;
        }>;
      };
    };
    const imageNames = (canvasData.state.workbenchImages ?? []).map((img) => img.name);
    const basicTitles = (canvasData.state.workbenchBasicNodes ?? []).map((n) => n.title);
    expect(imageNames).toContain("画布海报");
    expect(basicTitles).toContain("咖啡杯专题页");
    expect(basicTitles).not.toContain("中间大纲");
    expect(done.stepRuns["art-img"]?.outputCanvasCardId).toBeTruthy();
    expect(done.stepRuns["art-web"]?.outputCanvasCardId).toBeTruthy();
    const webCard = (canvasData.state.workbenchBasicNodes ?? []).find(
      (n) => n.title === "咖啡杯专题页",
    );
    expect(webCard?.kind).toBe("page");
    expect(webCard?.artifactFormat).toBe("html");
    expect(webCard?.id).toBe(done.stepRuns["art-web"]?.outputCanvasCardId);
  });

  it("Card 4 (条件分流): evaluates 3+ custom routes and executes bounded loop-back rewrite", async () => {
    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "多路线与退回重写流",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "触发器",
            position: { x: 40, y: 180 },
            config: { defaultInput: "重写测试" },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "AI 起草",
            position: { x: 300, y: 180 },
            config: { prompt: "重写测试：{{input}}" },
          },
          {
            id: "c-1",
            kind: "condition",
            title: "质量检查",
            position: { x: 580, y: 180 },
            config: {
              maxLoops: 2,
              routes: [
                { id: "r-pass", label: "通过", condition: "内容已达标" },
                { id: "r-retry", label: "退回重写", condition: "只是草稿需要重写" },
                { id: "r-b", label: "转人工", condition: "其他情况" },
              ],
            },
          },
          {
            id: "n-pass",
            kind: "notify",
            title: "达标通知",
            position: { x: 880, y: 100 },
            config: { message: "二版已通过校验" },
          },
          {
            id: "n-alt",
            kind: "notify",
            title: "转人工通知",
            position: { x: 880, y: 280 },
            config: { message: "转入人工通道" },
          },
        ],
        edges: [
          { id: "e-1", source: "t-1", target: "l-1" },
          { id: "e-2", source: "l-1", target: "c-1" },
          { id: "e-loop", source: "c-1", target: "l-1", branch: "r-retry", label: "退回重写" },
          { id: "e-pass", source: "c-1", target: "n-pass", branch: "r-pass", label: "通过" },
          { id: "e-alt", source: "c-1", target: "n-alt", branch: "r-b", label: "转人工" },
        ],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(done.status).toBe("succeeded");
    expect(done.stepRuns["c-1"]?.loopCount).toBe(1);
    expect(done.stepRuns["c-1"]?.branchTaken).toBe("r-pass");
    expect(done.stepRuns["l-1"]?.outputText).toBe("第二版达标输出");
    expect(done.stepRuns["n-pass"]?.status).toBe("succeeded");
    expect(done.stepRuns["n-alt"]?.status).toBe("skipped");
  });

  it("Card 5 (用户确认): supports regenerate upstream with feedback and multiAnswers submission", async () => {
    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "打回重生成与多选确认流",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "触发器",
            position: { x: 40, y: 180 },
            config: { defaultInput: "智能桌面音箱" },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "创意提案",
            position: { x: 300, y: 180 },
            config: { prompt: "为 {{input}} 写提案" },
          },
          {
            id: "ap-1",
            kind: "approval",
            title: "用户拍板",
            position: { x: 580, y: 180 },
            config: {
              mode: "ai",
              allowedTypes: ["multiple", "single"],
              maxQuestions: 2,
              allowOther: true,
              surface: "both",
            },
          },
          {
            id: "out-1",
            kind: "notify",
            title: "同步下游",
            position: { x: 860, y: 180 },
            config: { message: "拍板结果已确认" },
          },
        ],
        edges: [
          { id: "e-1", source: "t-1", target: "l-1" },
          { id: "e-2", source: "l-1", target: "ap-1" },
          { id: "e-3", source: "ap-1", target: "out-1" },
        ],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const paused1 = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["waiting", "failed"]);
    expect(paused1.status).toBe("waiting");
    expect(paused1.stepRuns["ap-1"]?.approvalQuestions?.[0]?.type).toBe("multiple");
    expect(paused1.stepRuns["ap-1"]?.approvalQuestions?.[0]?.allowOther).toBe(true);

    // Reject & request upstream regeneration with feedback
    const regenRes = await app.request(`/api/loom/workflows/runs/${run.id}/steps/ap-1/approval`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        regenerate: true,
        customNote: "把氛围改得更偏向北欧原木风",
      }),
    });
    expect(regenRes.status).toBe(200);

    const paused2 = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["waiting", "failed"]);
    expect(paused2.status).toBe("waiting");
    expect(llmCalls.some((p) => p.includes("把氛围改得更偏向北欧原木风"))).toBe(true);

    // Submit multi-select answers
    const submitRes = await app.request(`/api/loom/workflows/runs/${run.id}/steps/ap-1/approval`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        multiAnswers: { "q-dir": ["方向 A · 晨光窗台", "方向 B · 通勤切片"] },
        answers: { "q-light": "晨窗软光 5200K" },
      }),
    });
    expect(submitRes.status).toBe(200);

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);
    expect(done.status).toBe("succeeded");
    expect(done.stepRuns["ap-1"]?.outputText).toContain("方向 A · 晨光窗台、方向 B · 通勤切片");
    expect(done.stepRuns["out-1"]?.outputText).toContain("方向 A · 晨光窗台");
  });

  it("Card 7 (通知与同步): delivers to workspace file, channel bot, and webhook endpoint", async () => {
    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "多目标通知投递流",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "触发器",
            position: { x: 40, y: 180 },
            config: { defaultInput: "周报总结内容" },
          },
          {
            id: "n-file",
            kind: "notify",
            title: "保存文档",
            position: { x: 340, y: 80 },
            config: {
              target: "file",
              filePath: "outputs/weekly-report.md",
              message: "周报已归档：",
            },
          },
          {
            id: "n-chan",
            kind: "notify",
            title: "发给助手",
            position: { x: 340, y: 220 },
            config: { target: "channel", targetBotId: "bot-2", message: "请查收最新结论" },
          },
          {
            id: "n-hook",
            kind: "notify",
            title: "推送 Webhook",
            position: { x: 340, y: 360 },
            config: {
              target: "webhook",
              webhookUrl: "https://hook.example.test/loom",
              message: "完成通知",
            },
          },
        ],
        edges: [
          { id: "e-f", source: "t-1", target: "n-file" },
          { id: "e-c", source: "t-1", target: "n-chan" },
          { id: "e-h", source: "t-1", target: "n-hook" },
        ],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(done.status).toBe("succeeded");
    expect(done.stepRuns["n-file"]?.outputPath).toBe("outputs/weekly-report.md");
    expect(done.stepRuns["n-file"]?.outputAssetIds?.length).toBeGreaterThan(0);
    expect(done.stepRuns["n-chan"]?.outputText).toContain("bot-2");
    expect(done.stepRuns["n-hook"]?.outputText).toContain("HTTP 202");
    expect(webhookCalls.length).toBe(1);
    expect(webhookCalls[0]?.url).toBe("https://hook.example.test/loom");
  });

  it("Canvas-Workflow closed loop: parses __canvasForm payload, reads workbenchBasicNodes context, and honors skipCanvasDelivery", async () => {
    const projRes = await app.request("/api/loom/agents/bot-1/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "画布联动测试项目" }),
    });
    const project = (await projRes.json()) as { id: string };

    // Seed a real native canvas text card on workbenchBasicNodes
    await app.request(
      `/api/loom/agents/bot-1/canvas/state?projectId=${encodeURIComponent(project.id)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          changes: {
            workbenchBasicNodes: [
              {
                id: "card-brief-1",
                kind: "text",
                title: "产品卖点卡片",
                text: "主打低糖冷萃与极简铝罐包装",
                x: 100,
                y: 100,
              },
            ],
          },
          base: {},
          expectedRevision: 0,
        }),
      },
    );

    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "画布内联执行测试流",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "画布入口",
            position: { x: 40, y: 120 },
            config: { triggerType: "manual", includeCanvasContext: true },
          },
          {
            id: "a-1",
            kind: "asset",
            title: "补充素材",
            position: { x: 240, y: 120 },
            config: { text: "固定品牌调性" },
          },
          {
            id: "art-1",
            kind: "artifact",
            title: "最终方案",
            position: { x: 480, y: 120 },
            config: { kind: "document", title: "最终方案", deliverToCanvas: true },
          },
        ],
        edges: [
          { id: "e-1", source: "t-1", target: "art-1" },
          { id: "e-2", source: "a-1", target: "art-1" },
        ],
      }),
    });
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        agentId: "bot-1",
        projectId: project.id,
        skipCanvasDelivery: true,
        triggerInput: JSON.stringify({
          __canvasForm: true,
          brief: "为新品冷萃咖啡写发布方案",
          fields: { "a-1": "来自画布连线的参考素材" },
        }),
      }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const done = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["succeeded", "failed"]);

    expect(done.status).toBe("succeeded");
    expect(done.stepRuns["t-1"]?.outputText).toContain("为新品冷萃咖啡写发布方案");
    expect(done.stepRuns["t-1"]?.outputText).toContain("产品卖点卡片");
    expect(done.stepRuns["a-1"]?.outputText).toContain("来自画布连线的参考素材");
    expect(done.stepRuns["art-1"]?.outputCanvasCardId).toBeUndefined();

    // Canvas still has only the 1 original seeded card (no duplicate appended when skipCanvasDelivery=true)
    const afterCanvasRes = await app.request(
      `/api/loom/agents/bot-1/canvas/state?projectId=${encodeURIComponent(project.id)}`,
    );
    const afterData = (await afterCanvasRes.json()) as {
      state: { workbenchBasicNodes?: Array<{ id: string }> };
    };
    expect(afterData.state.workbenchBasicNodes?.map((n) => n.id)).toEqual(["card-brief-1"]);
  });

  it("persists skipCanvasDelivery in SQLite and recovers orphaned running runs on restart", async () => {
    const { LoomWorkflowStore } = await import("@designpod/studio-engine/workflows/workflow-store");
    const storeDir = join(tmpDir, "restart-recovery-test");
    const store1 = new LoomWorkflowStore(storeDir);
    const wf = store1.create({
      name: "重启恢复校验",
      nodes: [
        { id: "t-1", kind: "trigger", title: "入口", position: { x: 0, y: 0 }, config: {} },
        { id: "ap-1", kind: "approval", title: "确认", position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [{ id: "e-1", source: "t-1", target: "ap-1" }],
    });
    store1.saveRun({
      id: "wfr-orphan-running",
      workflowId: wf.id,
      status: "running",
      skipCanvasDelivery: true,
      waitingNodeId: null,
      stepRuns: {
        "t-1": { nodeId: "t-1", status: "running", startedAt: Date.now() },
        "ap-1": { nodeId: "ap-1", status: "pending" },
      },
      startedAt: Date.now(),
    });
    store1.saveRun({
      id: "wfr-paused-waiting",
      workflowId: wf.id,
      status: "waiting",
      skipCanvasDelivery: true,
      waitingNodeId: "ap-1",
      stepRuns: {
        "t-1": { nodeId: "t-1", status: "succeeded" },
        "ap-1": { nodeId: "ap-1", status: "waiting" },
      },
      startedAt: Date.now(),
    });
    store1.close();

    // Simulate process restart by reopening store
    const store2 = new LoomWorkflowStore(storeDir);
    const recovered = store2.getRun("wfr-orphan-running");
    const stillWaiting = store2.getRun("wfr-paused-waiting");
    store2.close();

    expect(recovered?.status).toBe("failed");
    expect(recovered?.error).toContain("服务重启");
    expect(recovered?.stepRuns["t-1"]?.status).toBe("failed");
    expect(recovered?.skipCanvasDelivery).toBe(true);

    expect(stillWaiting?.status).toBe("waiting");
    expect(stillWaiting?.waitingNodeId).toBe("ap-1");
    expect(stillWaiting?.skipCanvasDelivery).toBe(true);
  });

  it("strips plaintext webhookSecret on reads and accepts unauthenticated external calls on /api/loom/webhook/workflows/:webhookId with secret or HMAC-SHA256", async () => {
    const createRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "外部 Webhook 自动化",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "Webhook 入口",
            position: { x: 40, y: 180 },
            config: {
              triggerType: "webhook",
              webhookSecret: "ultra-secret-token-999",
            },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "处理",
            position: { x: 320, y: 180 },
            config: { prompt: "外部输入：{{input}}" },
          },
        ],
        edges: [{ id: "e-1", source: "t-1", target: "l-1" }],
      }),
    });
    expect(createRes.status).toBe(201);
    const { workflow } = (await createRes.json()) as { workflow: LoomWorkflowDefinition };
    const triggerCfg = workflow.nodes[0]!.config;
    expect(triggerCfg.webhookSecret).toBeUndefined();
    expect(triggerCfg.hasWebhookSecret).toBe(true);
    expect(typeof triggerCfg.webhookId).toBe("string");
    const webhookId = triggerCfg.webhookId as string;

    // Verify GET list & detail never expose plaintext secret
    const detailRes = await app.request(`/api/loom/workflows/${workflow.id}`);
    const detailText = await detailRes.text();
    expect(detailText).not.toContain("ultra-secret-token-999");

    // Mount a second Hono app sharing the same dataDir and encryptionKey where sessionActor ALWAYS
    // returns null (simulating an external caller with zero login cookies).
    const externalApp = new Hono();
    const externalMounted = mountLoomRoutes(externalApp, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => null,
      prisma: {
        spaceMember: {
          findFirst: async () => ({ userId: "user-wf" }),
        },
      } as never,
      runPersonalAssetPrompt: async (_actor, prompt) => `EXT_LLM: ${prompt}`,
    });
    try {
      // Missing credentials -> 401
      const noAuth = await externalApp.request(`/api/loom/webhook/workflows/${webhookId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "anonymous" }),
      });
      expect(noAuth.status).toBe(401);

      // Wrong secret -> 403
      const badAuth = await externalApp.request(`/api/loom/webhook/workflows/${webhookId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer wrong-token",
        },
        body: JSON.stringify({ input: "bad" }),
      });
      expect(badAuth.status).toBe(403);

      // Valid HMAC-SHA256 signature without any login cookie -> 201
      const payload = JSON.stringify({ input: "来自外部系统的 HMAC 触发" });
      const sig = createHmac("sha256", "ultra-secret-token-999")
        .update(payload, "utf8")
        .digest("hex");
      const hmacOk = await externalApp.request(`/api/loom/webhook/workflows/${webhookId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-loom-webhook-signature": `sha256=${sig}`,
        },
        body: payload,
      });
      expect(hmacOk.status).toBe(201);
      const { run } = (await hmacOk.json()) as { run: LoomWorkflowRun };
      const finished = await waitForRunStatus(async () => {
        const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
        return ((await r.json()) as { run: LoomWorkflowRun }).run;
      }, ["succeeded", "failed"]);
      expect(finished.status).toBe("succeeded");
      expect(finished.stepRuns["l-1"]?.outputText).toContain("来自外部系统的 HMAC 触发");
    } finally {
      externalMounted.close();
    }
  });

  it("distills canvas cards via POST /api/loom/workflows/distill in preview and save modes with 1:1 cardIdByNodeId mapping", async () => {
    const canvasState = {
      workbenchCanvasForms: [
        {
          id: "c-brief",
          role: "trigger",
          title: "新品需求",
          textValue: "夏季冰滴咖啡壶海报",
          x: 0,
          y: 0,
        },
      ],
      workbenchImages: [
        {
          id: "c-poster",
          name: "主视觉图",
          prompt: "冰滴咖啡壶棚拍光影",
          ratio: "3:4",
          x: 420,
          y: 0,
        },
      ],
      workbenchEdges: [{ id: "ce-1", source: "c-brief", target: "c-poster" }],
    };

    // Preview mode (save: false) does not persist to store
    const previewRes = await app.request("/api/loom/workflows/distill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "canvas",
        canvasState,
        parameterize: false,
        save: false,
      }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      ok: boolean;
      saved: boolean;
      cardIdByNodeId: Record<string, string>;
      draft: { name: string; nodes: Array<{ id: string; kind: string }> };
    };
    expect(previewBody.ok).toBe(true);
    expect(previewBody.saved).toBe(false);
    expect(Object.values(previewBody.cardIdByNodeId)).toContain("c-brief");
    expect(Object.values(previewBody.cardIdByNodeId)).toContain("c-poster");

    // Save mode persists and returns 201 + workflow
    const saveRes = await app.request("/api/loom/workflows/distill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "canvas",
        canvasState,
        name: "画布蒸馏测试流",
        parameterize: false,
        save: true,
      }),
    });
    expect(saveRes.status).toBe(201);
    const saveBody = (await saveRes.json()) as {
      ok: boolean;
      saved: boolean;
      workflow: LoomWorkflowDefinition;
      cardIdByNodeId: Record<string, string>;
    };
    expect(saveBody.ok).toBe(true);
    expect(saveBody.saved).toBe(true);
    expect(saveBody.workflow.name).toBe("画布蒸馏测试流");
    expect(saveBody.workflow.nodes.length).toBeGreaterThanOrEqual(2);
    expect(Object.values(saveBody.cardIdByNodeId)).toContain("c-poster");

    // Invalid source returns 400
    const badRes = await app.request("/api/loom/workflows/distill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "invalid" }),
    });
    expect(badRes.status).toBe(400);
  });

  it("supports signed sessionless remote approvals (GET HTML, POST form resume, idempotent replay, tampered rejection)", async () => {
    const wfRes = await app.request("/api/loom/workflows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "远程审批闭环测试流",
        nodes: [
          {
            id: "t-1",
            kind: "trigger",
            title: "入口",
            position: { x: 40, y: 180 },
            config: { triggerType: "manual", defaultInput: "春季茶具海报" },
          },
          {
            id: "ap-1",
            kind: "approval",
            title: "方向拍板",
            position: { x: 340, y: 180 },
            config: {
              mode: "custom",
              confirmType: "pick",
              questions: [
                {
                  id: "q1",
                  title: "主视觉方向？",
                  type: "single",
                  options: ["晨光棚拍", "户外自然"],
                },
              ],
            },
          },
          {
            id: "l-1",
            kind: "llm",
            title: "终稿总结",
            position: { x: 640, y: 180 },
            config: { prompt: "按拍板结果输出：{{ap-1.output}}" },
          },
        ],
        edges: [
          { id: "e1", source: "t-1", target: "ap-1" },
          { id: "e2", source: "ap-1", target: "l-1" },
        ],
      }),
    });
    expect(wfRes.status).toBe(201);
    const { workflow } = (await wfRes.json()) as { workflow: LoomWorkflowDefinition };

    const startRes = await app.request(`/api/loom/workflows/${workflow.id}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "bot-1" }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: LoomWorkflowRun };

    const waiting = await waitForRunStatus(async () => {
      const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
      return ((await r.json()) as { run: LoomWorkflowRun }).run;
    }, ["waiting", "failed"]);
    expect(waiting.status).toBe("waiting");

    // Mint signed remote approval link while authenticated
    const linkRes = await app.request(
      `/api/loom/workflows/runs/${run.id}/steps/ap-1/approval-link`,
      { method: "POST" },
    );
    expect(linkRes.status).toBe(200);
    const { path: approvalPath } = (await linkRes.json()) as { token: string; path: string };

    // Mount a completely unauthenticated app sharing the same dataDir & encryptionKey
    const publicApp = new Hono();
    const publicMounted = mountLoomRoutes(publicApp, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => null,
      runPersonalAssetPrompt: async (_scope, prompt) => `已按确认生成：${prompt.slice(0, 60)}`,
    });

    try {
      // 1. Tampered token rejected with 403
      const badTok = await publicApp.request(`${approvalPath}tampered`, {
        headers: { accept: "application/json" },
      });
      expect(badTok.status).toBe(403);

      // 2. Valid GET renders secure HTML confirmation form without login cookie
      const getPage = await publicApp.request(approvalPath);
      expect(getPage.status).toBe(200);
      expect(getPage.headers.get("x-frame-options")).toBe("DENY");
      expect(getPage.headers.get("cache-control")).toBe("no-store");
      const html = await getPage.text();
      expect(html).toContain("远程审批闭环测试流");
      expect(html).toContain("晨光棚拍");

      // 3. Valid POST form submission resumes the workflow
      const postRes = await publicApp.request(approvalPath, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          decision: "approve",
          "answer:q1": "晨光棚拍",
          customNote: "手机端远程批准",
        }).toString(),
      });
      expect(postRes.status).toBe(200);
      const submittedHtml = await postRes.text();
      expect(submittedHtml).toContain("已提交审批");

      const finished = await waitForRunStatus(async () => {
        const r = await app.request(`/api/loom/workflows/runs/${run.id}`);
        return ((await r.json()) as { run: LoomWorkflowRun }).run;
      }, ["succeeded", "failed"]);
      expect(finished.status).toBe("succeeded");

      // 4. Replay POST returns idempotent 200 already_resolved
      const replayRes = await publicApp.request(approvalPath, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ customNote: "duplicate" }),
      });
      expect(replayRes.status).toBe(200);
      const replayJson = (await replayRes.json()) as { ok: boolean; state: string };
      expect(replayJson).toMatchObject({ ok: true, state: "already_resolved" });
    } finally {
      publicMounted.close();
    }
  });
});
