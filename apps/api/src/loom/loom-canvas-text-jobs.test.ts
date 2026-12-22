import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { Actor } from "@designpod/contracts";
import { listArtifactVersions } from "@designpod/studio-engine/artifact-versions";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountLoomCanvasTextJobRoutes } from "./loom-canvas-text-jobs.js";

const ACTOR_A: Actor = {
  userId: "user-a",
  spaceId: "space-a",
  email: "a@example.com",
  isDeploymentOwner: true,
};

const ACTOR_B: Actor = {
  userId: "user-b",
  spaceId: "space-a",
  email: "b@example.com",
  isDeploymentOwner: false,
};

describe("mountLoomCanvasTextJobRoutes", () => {
  const tmpDirs: string[] = [];

  function makeDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "loom-text-jobs-"));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns 202 immediately and transitions job from running to succeeded", async () => {
    let resolveRun!: (value: string) => void;
    const runPromise = new Promise<string>((resolve) => {
      resolveRun = resolve;
    });

    const app = new Hono();
    const runPersonalAssetPrompt = vi.fn().mockReturnValue(runPromise);
    mountLoomCanvasTextJobRoutes(app, {
      dataDir: makeDataDir(),
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "生成分镜脚本", outputKind: "storyboard" }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string; status: string } };
    expect(job.status).toBe("running");

    const runningRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}`,
    );
    expect(runningRes.status).toBe(200);
    expect(((await runningRes.json()) as { job: { status: string } }).job.status).toBe("running");

    resolveRun("# 分镜\n\n镜头 1");
    await new Promise((resolve) => setTimeout(resolve, 20));

    const doneRes = await app.request(`/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}`);
    expect(doneRes.status).toBe(200);
    const doneBody = (await doneRes.json()) as { job: { status: string; content?: string } };
    expect(doneBody.job.status).toBe("succeeded");
    expect(doneBody.job.content).toBe("# 分镜\n\n镜头 1");
  });

  it("scopes job visibility to the creating actor and agent", async () => {
    let currentActor: Actor = ACTOR_A;
    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir: makeDataDir(),
      sessionActor: async () => currentActor,
      runPersonalAssetPrompt: async () => "ok",
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "写一段文案" }),
    });
    const { job } = (await startRes.json()) as { job: { id: string } };

    currentActor = ACTOR_B;
    const otherUserRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}`,
    );
    expect(otherUserRes.status).toBe(404);
  });

  it("marks interrupted running jobs from a previous server process as failed on startup", async () => {
    const dataDir = makeDataDir();
    const engineDir = join(dataDir, "loom-engine");
    mkdirSync(engineDir, { recursive: true });
    writeFileSync(
      join(engineDir, "loom-canvas-text-jobs.json"),
      JSON.stringify([
        {
          id: "job-crashed",
          ownerKey: "space-a::user-a::chief",
          agentId: "chief",
          outputKind: "storyboard",
          status: "running",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]),
      "utf8",
    );

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt: async () => "unused",
    });

    const res = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs/job-crashed");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { job: { status: string; error?: string } };
    expect(body.job.status).toBe("failed");
    expect(body.job.error).toContain("重启");

    const resEn = await app.request(
      "/api/loom/agents/chief/canvas/generate-text/jobs/job-crashed",
      {
        headers: { "x-odb-locale": "en" },
      },
    );
    expect(resEn.status).toBe(200);
    const bodyEn = (await resEn.json()) as { job: { status: string; error?: string } };
    expect(bodyEn.job.status).toBe("failed");
    expect(bodyEn.job.error).toBe("Background service restarted; please click to regenerate");

    const missingEn = await app.request(
      "/api/loom/agents/chief/canvas/generate-text/jobs/missing",
      {
        headers: { "x-odb-locale": "en" },
      },
    );
    expect(missingEn.status).toBe(404);
    expect(await missingEn.json()).toEqual({ error: "Job not found" });
  });

  it("streams live text deltas over SSE and persists markdown file + version snapshot on completion", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", "space-a", "chief");
    mkdirSync(workspaceRoot, { recursive: true });
    const canvasStore = new LoomCanvasStore(() => workspaceRoot);

    let capturedInstructions = "";
    let capturedPrompt = "";
    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    const runtime = {
      run: async function* (input: { instructions?: string; prompt?: string }) {
        capturedInstructions = input.instructions ?? "";
        capturedPrompt = input.prompt ?? "";
        await new Promise((r) => setTimeout(r, 10));
        yield { type: "text" as const, text: "# 春季方案\n\n第一段流式输出" };
        await new Promise((r) => setTimeout(r, 15));
        yield {
          type: "text" as const,
          text: "，继续补充第二段足够长的正文内容触发增量帧推送。",
        };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      canvasStore,
      runtime,
      resolveModel: async () => fakeModel,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "写一份春季发布会导语",
        currentText: "旧草稿内容",
        length: "short",
        cardId: "card-text-1",
        outputPath: "sources/text/card-text-1.md",
        attachments: [{ name: "brand-DESIGN.md", content: "风格克制极简" }],
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await streamRes.text();
    const frames = sseText
      .split("\n\n")
      .map((chunk) => chunk.replace(/^data:\s*/u, "").trim())
      .filter(Boolean)
      .map(
        (raw) =>
          JSON.parse(raw) as {
            type: string;
            content?: string;
            job?: { versionId?: string; content?: string };
          },
      );

    expect(frames.some((f) => f.type === "delta" && f.content?.includes("春季方案"))).toBe(true);
    const doneFrame = frames.find((f) => f.type === "done");
    expect(doneFrame?.job?.content).toContain("第二段足够长的正文内容");
    expect(doneFrame?.job?.versionId).toBeTruthy();

    expect(capturedInstructions).toContain("DesignPod");
    expect(capturedPrompt).toContain("风格克制极简");
    expect(capturedPrompt).toContain("旧草稿内容");
    expect(capturedPrompt).toContain("写一份春季发布会导语");

    const writtenDisk = readFileSync(join(workspaceRoot, "sources/text/card-text-1.md"), "utf8");
    expect(writtenDisk).toBe(doneFrame?.job?.content);

    const manifest = await listArtifactVersions(canvasStore, "space-a::chief", "card-text-1");
    expect(manifest.versions).toHaveLength(1);
    expect(manifest.versions[0]?.source).toBe("rewrite");
  });

  it("routes localized edits to surgical patch mode, preserves untouched paragraphs, and never leaks patch markers over SSE", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", "space-a", "chief");
    mkdirSync(workspaceRoot, { recursive: true });
    const canvasStore = new LoomCanvasStore(() => workspaceRoot);

    const originalDoc = [
      "# 年度产品发布方案",
      "",
      "第一段核心背景说明，包含不可改动的历史数据指标 99.95% 可用性以及核心里程碑要求，保证文档长度达到局部精修阈值以便真实触发手术刀编辑轨道。",
      "",
      "第二段：计划在四月中旬启动首批灰度内测，覆盖 200 位种子用户并收集反馈。",
      "",
      "第三段风险控制与回滚方案保持原样，包含灰度开关与自动熔断机制说明，不需要做任何文字调整。",
    ].join("\n");

    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    const runtime = {
      run: async function* () {
        await new Promise((r) => setTimeout(r, 10));
        yield {
          type: "text" as const,
          text: [
            "<<<<<<< SEARCH",
            "第二段：计划在四月中旬启动首批灰度内测，覆盖 200 位种子用户并收集反馈。",
            "=======",
            "第二段：计划在五月初启动公开内测，覆盖 1,000 位外部报名用户并同步开放反馈通道。",
            ">>>>>>> REPLACE",
          ].join("\n"),
        };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      canvasStore,
      runtime,
      resolveModel: async () => fakeModel,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "把第二段改成五月初公开内测",
        currentText: originalDoc,
        cardId: "card-surgical-1",
        outputPath: "sources/text/card-surgical-1.md",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string; track?: string } };
    expect(job.track).toBe("surgical");

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    const sseText = await streamRes.text();
    expect(sseText).not.toContain("<<<<<<< SEARCH");
    expect(sseText).not.toContain(">>>>>>> REPLACE");

    const frames = sseText
      .split("\n\n")
      .map((chunk) => chunk.replace(/^data:\s*/u, "").trim())
      .filter(Boolean)
      .map(
        (raw) =>
          JSON.parse(raw) as {
            type: string;
            job?: { track?: string; surgicalPatchCount?: number; content?: string };
          },
      );
    const doneFrame = frames.find((f) => f.type === "done");
    expect(doneFrame?.job?.track).toBe("surgical");
    expect(doneFrame?.job?.surgicalPatchCount).toBe(1);
    expect(doneFrame?.job?.content).toContain("99.95% 可用性");
    expect(doneFrame?.job?.content).toContain("五月初启动公开内测");
    expect(doneFrame?.job?.content).toContain("自动熔断机制说明");

    const manifest = await listArtifactVersions(canvasStore, "space-a::chief", "card-surgical-1");
    expect(manifest.versions).toHaveLength(1);
    expect(manifest.versions[0]?.source).toBe("surgical-patch");
  });

  it("falls back cleanly to standard generation when a surgical patch cannot be matched", async () => {
    const dataDir = makeDataDir();
    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    let callCount = 0;
    const runtime = {
      run: async function* () {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 8));
        if (callCount === 1) {
          yield {
            type: "text" as const,
            text: "<<<<<<< SEARCH\n不存在的旧文本\n=======\n替换失败\n>>>>>>> REPLACE",
          };
          yield { type: "done" as const, text: "" };
          return;
        }
        yield { type: "text" as const, text: "# 降级后的完整文档\n\n安全兜底正文。" };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runtime,
      resolveModel: async () => fakeModel,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "修改第二段语气",
        currentText: "原文第一段内容。".repeat(25),
        forceTrack: "surgical",
      }),
    });
    const { job } = (await startRes.json()) as { job: { id: string } };

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    const sseText = await streamRes.text();
    expect(sseText).not.toContain("<<<<<<< SEARCH");
    expect(sseText).toContain("降级后的完整文档");
    expect(callCount).toBe(2);
  });

  it("runs outline-first progressive section streaming on the deep track", async () => {
    const dataDir = makeDataDir();
    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    let callIndex = 0;
    const runtime = {
      run: async function* () {
        callIndex += 1;
        await new Promise((r) => setTimeout(r, 8));
        if (callIndex === 1) {
          yield {
            type: "text" as const,
            text: JSON.stringify({
              title: "统一文本引擎技术方案",
              summary: "阐述三层架构与流式落盘机制",
              sections: [
                { heading: "背景与目标", keyPoints: ["痛点", "收益"] },
                { heading: "三层引擎设计", keyPoints: ["上下文", "分流", "质检"] },
              ],
            }),
          };
          yield { type: "done" as const, text: "" };
          return;
        }
        if (callIndex === 2) {
          yield { type: "text" as const, text: "## 背景与目标\n\n第一章节正文内容扎实完整。" };
          yield { type: "done" as const, text: "" };
          return;
        }
        yield { type: "text" as const, text: "## 三层引擎设计\n\n第二章节详述三层流水线细节。" };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runtime,
      resolveModel: async () => fakeModel,
      enableLightQa: true,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "写一份产品技术方案",
        length: "long",
      }),
    });
    const { job } = (await startRes.json()) as { job: { id: string; track?: string } };
    expect(job.track).toBe("deep");

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    const sseText = await streamRes.text();
    const frames = sseText
      .split("\n\n")
      .map((chunk) => chunk.replace(/^data:\s*/u, "").trim())
      .filter(Boolean)
      .map(
        (raw) =>
          JSON.parse(raw) as {
            type: string;
            content?: string;
            job?: {
              track?: string;
              outlineSectionCount?: number;
              qaStatus?: string;
              content?: string;
            };
          },
      );

    expect(
      frames.some((f) => f.type === "delta" && f.content?.includes("# 统一文本引擎技术方案")),
    ).toBe(true);
    const doneFrame = frames.find((f) => f.type === "done");
    expect(doneFrame?.job?.track).toBe("deep");
    expect(doneFrame?.job?.outlineSectionCount).toBe(2);
    expect(doneFrame?.job?.qaStatus).toBe("passed");
    expect(doneFrame?.job?.content).toContain("## 背景与目标");
    expect(doneFrame?.job?.content).toContain("## 三层引擎设计");
    expect(callIndex).toBe(3);
  });

  it("delivers immediately and runs non-blocking async light QA repair when placeholders or unclosed fences appear", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", "space-a", "chief");
    mkdirSync(workspaceRoot, { recursive: true });
    const canvasStore = new LoomCanvasStore(() => workspaceRoot);

    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    let callCount = 0;
    const runtime = {
      run: async function* () {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        if (callCount === 1) {
          yield {
            type: "text" as const,
            text: "# 发布清单\n\n核心交付说明如下，确保所有关键步骤清晰可执行。\n\n[TODO] 补充最终上线时间表与负责人说明。\n\n其余检查项已全部完成确认。",
          };
          yield { type: "done" as const, text: "" };
          return;
        }
        yield {
          type: "text" as const,
          text: "# 发布清单\n\n核心交付说明如下，确保所有关键步骤清晰可执行。\n\n上线时间定于周五 18:00，由发布负责人统一值守。\n\n其余检查项已全部完成确认。",
        };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      canvasStore,
      runtime,
      resolveModel: async () => fakeModel,
      enableLightQa: true,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "写一份发布清单",
        cardId: "card-qa-1",
        outputPath: "sources/text/card-qa-1.md",
      }),
    });
    const { job } = (await startRes.json()) as { job: { id: string } };

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    const sseText = await streamRes.text();
    const frames = sseText
      .split("\n\n")
      .map((chunk) => chunk.replace(/^data:\s*/u, "").trim())
      .filter(Boolean)
      .map(
        (raw) =>
          JSON.parse(raw) as {
            type: string;
            job?: { qaStatus?: string; content?: string };
          },
      );

    const doneFrame = frames.find((f) => f.type === "done");
    const qaDoneFrame = frames.find((f) => f.type === "qa-done");
    expect(doneFrame?.job?.qaStatus).toBe("checking");
    expect(doneFrame?.job?.content).toContain("[TODO]");
    expect(qaDoneFrame?.job?.qaStatus).toBe("repaired");
    expect(qaDoneFrame?.job?.content).not.toContain("[TODO]");
    expect(qaDoneFrame?.job?.content).toContain("周五 18:00");

    const disk = readFileSync(join(workspaceRoot, "sources/text/card-qa-1.md"), "utf8");
    expect(disk).toContain("周五 18:00");

    const manifest = await listArtifactVersions(canvasStore, "space-a::chief", "card-qa-1");
    expect(manifest.versions).toHaveLength(2);
    expect(manifest.versions[0]?.source).toBe("initial");
    expect(manifest.versions[1]?.source).toBe("auto-polish");
  });

  it("skips post-generation light QA by default when disabled", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", "space-a", "chief");
    mkdirSync(workspaceRoot, { recursive: true });
    const canvasStore = new LoomCanvasStore(() => workspaceRoot);

    const fakeModel: AgentRunModel = {
      provider: "test-provider",
      model: "test-model",
      apiKey: "fake",
    } as unknown as AgentRunModel;

    let callCount = 0;
    const runtime = {
      run: async function* () {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        yield {
          type: "text" as const,
          text: "# 发布清单\n\n核心交付说明如下。\n\n[TODO] 补充最终上线时间表与负责人说明。",
        };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const app = new Hono();
    mountLoomCanvasTextJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      canvasStore,
      runtime,
      resolveModel: async () => fakeModel,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "写一份发布清单",
        cardId: "card-qa-off",
        outputPath: "sources/text/card-qa-off.md",
      }),
    });
    const { job } = (await startRes.json()) as { job: { id: string } };

    const streamRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-text/jobs/${job.id}/stream`,
    );
    const sseText = await streamRes.text();
    const frames = sseText
      .split("\n\n")
      .map((chunk) => chunk.replace(/^data:\s*/u, "").trim())
      .filter(Boolean)
      .map(
        (raw) =>
          JSON.parse(raw) as {
            type: string;
            job?: { qaStatus?: string; content?: string };
          },
      );

    expect(callCount).toBe(1);
    const doneFrame = frames.find((f) => f.type === "done");
    expect(doneFrame?.job?.qaStatus).toBeUndefined();
    expect(doneFrame?.job?.content).toContain("[TODO]");
    expect(frames.some((f) => f.type === "qa-done")).toBe(false);

    const manifest = await listArtifactVersions(canvasStore, "space-a::chief", "card-qa-off");
    expect(manifest.versions).toHaveLength(1);
    expect(manifest.versions[0]?.source).toBe("initial");
  });
});
