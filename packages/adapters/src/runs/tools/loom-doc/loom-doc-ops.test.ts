import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { listArtifactVersions } from "@designpod/studio-engine/artifact-versions";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../../assembly/run-context.js";
import type { ToolCall } from "../run-tool-gate.js";
import { loomAppToolHandlers } from "../run-tools-loom-apps.js";
import { getLoomServices, upsertNodeOnCanvas } from "../run-tools-loom-shared.js";
import { runNativeLoomDocumentGeneration } from "./loom-doc-ops.js";

describe("native loom_doc patch & 3-layer engine bridge", () => {
  const tmpDirs: string[] = [];

  function makeDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "loom-doc-ops-"));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeCtx(
    dataDir: string,
    appendEvent = vi.fn().mockResolvedValue(undefined),
  ): RunContext {
    return {
      runId: "run-doc-1",
      workerId: "worker-1",
      fence: 1,
      scripted: false,
      bot: { id: "bot-doc" },
      thread: { id: "thread-doc", groupId: null },
      run: { spaceId: "space-doc", userId: "user-doc" },
      deps: {
        dataDir,
        events: { append: appendEvent },
      },
    } as unknown as RunContext;
  }

  async function invokeLoomDoc(ctx: RunContext, args: Record<string, unknown>) {
    let result: unknown;
    const call = {
      executionId: "exec-1",
      name: "loom_doc",
      args,
      finish: (payload: unknown) => {
        result = payload;
        return payload;
      },
    } as unknown as ToolCall;
    await loomAppToolHandlers.loom_doc!(ctx, call);
    return result as Record<string, unknown>;
  }

  it("patches an existing canvas document in place by file_path, records surgical-patch version, and notifies canvas", async () => {
    const dataDir = makeDataDir();
    const appendEvent = vi.fn().mockResolvedValue(undefined);
    const ctx = makeCtx(dataDir, appendEvent);
    const { canvasStore } = getLoomServices(dataDir);
    const scopedKey = "space-doc::bot-doc";
    const docPath = "sources/text/release-plan.md";
    const initialMd = [
      "# 发布方案",
      "",
      "背景：待补充。",
      "",
      "目标：待补充。",
      "",
      "结论：保持原样。",
    ].join("\n");

    await canvasStore.writeFile({ agentId: scopedKey, path: docPath, text: initialMd });
    const card = await upsertNodeOnCanvas(canvasStore, scopedKey, {
      title: "发布方案",
      kind: "document",
      content: initialMd,
      filePath: docPath,
      status: "done",
    });

    const res = await invokeLoomDoc(ctx, {
      action: "patch",
      file_path: docPath,
      find: "待补充。",
      replace: "首屏加载速度提升 40%。",
      selected_excerpt: "目标：待补充。",
      append_text: "## 里程碑\n\n五月初开放公测。",
    });

    expect(res.ok).toBe(true);
    expect(res.action).toBe("patch");
    expect(res.cardId).toBe(card.nodeId);
    expect(res.appliedCount).toBe(1);
    expect(res.versionId).toBeTruthy();

    const updated = await canvasStore.readTextFile(scopedKey, docPath);
    expect(updated.content).toContain("背景：待补充。");
    expect(updated.content).toContain("目标：首屏加载速度提升 40%。");
    expect(updated.content).toContain("结论：保持原样。");
    expect(updated.content).toContain("## 里程碑");

    const versions = await listArtifactVersions(canvasStore, scopedKey, card.nodeId);
    expect(versions.versions).toHaveLength(1);
    expect(versions.versions[0]?.source).toBe("surgical-patch");
    expect(appendEvent).toHaveBeenCalled();

    // Unmatched snippet returns an error without corrupting the file.
    const failed = await invokeLoomDoc(ctx, {
      action: "patch",
      file_path: docPath,
      find: "根本不存在的段落",
      replace: "不应写入",
    });
    expect(failed.error).toContain("Could not uniquely match");
    const untouched = readFileSync(
      join(dataDir, "loom-workspaces", "space-doc", "bot-doc", docPath),
      "utf8",
    );
    expect(untouched).toBe(updated.content);
  });

  it("streams progressive outline-first Markdown onto the canvas card for deep native loom_doc generation", async () => {
    const dataDir = makeDataDir();
    const appendEvent = vi.fn().mockResolvedValue(undefined);
    const ctx = makeCtx(dataDir, appendEvent);
    const fakeModel = { provider: "test", model: "test" } as unknown as AgentRunModel;

    let pass = 0;
    const runtime = {
      run: async function* () {
        pass += 1;
        if (pass === 1) {
          yield {
            type: "text" as const,
            text: JSON.stringify({
              title: "AI 原生文档架构白皮书",
              summary: "阐述三层统一文本引擎",
              sections: [
                { heading: "背景", keyPoints: ["痛点"] },
                { heading: "架构", keyPoints: ["三层设计"] },
              ],
            }),
          };
          yield { type: "done" as const, text: "" };
          return;
        }
        if (pass === 2) {
          yield { type: "text" as const, text: "## 背景\n\n第一章节正文。" };
          yield { type: "done" as const, text: "" };
          return;
        }
        yield { type: "text" as const, text: "## 架构\n\n第二章节正文。" };
        yield { type: "done" as const, text: "" };
      },
    } as unknown as AgentRuntime;

    const generated = await runNativeLoomDocumentGeneration({
      runtime,
      runModel: fakeModel,
      ctx,
      botId: "bot-doc",
      spaceId: "space-doc",
      userId: "user-doc",
      locale: "zh-CN",
      instruction: "写一份架构设计白皮书",
      builtPrompt: "写一份架构设计白皮书",
      projectId: "default",
      cardId: "card-native-doc",
      revision: 0,
      title: "白皮书",
    });

    expect(pass).toBe(3);
    expect(generated).toContain("# AI 原生文档架构白皮书");
    expect(generated).toContain("## 背景");
    expect(generated).toContain("## 架构");
    expect(appendEvent).toHaveBeenCalled();
  });

  it("requires explicit confirmation preview before publishing an external Feishu doc", async () => {
    const dataDir = makeDataDir();
    const ctx = makeCtx(dataDir);
    const { canvasStore } = getLoomServices(dataDir);
    const scopedKey = "space-doc::bot-doc";
    const docPath = "sources/text/proposal.md";
    await canvasStore.writeFile({
      agentId: scopedKey,
      path: docPath,
      text: "# 品牌升级提案\n\n正文内容。",
    });

    const preview = await invokeLoomDoc(ctx, {
      action: "publish_external",
      app: "feishu",
      file_path: docPath,
    });
    expect(preview.ok).toBe(false);
    expect(preview.needsConfirmation).toBe(true);
    expect((preview.preview as { title?: string; mode?: string })?.title).toBe("品牌升级提案");
    expect((preview.preview as { mode?: string })?.mode).toBe("create");
  });
});
