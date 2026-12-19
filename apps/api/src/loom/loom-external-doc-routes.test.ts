import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import type { LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountLoomExternalDocRoutes } from "./loom-external-doc-routes.js";

const ACTOR: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "u@example.com",
  isDeploymentOwner: true,
};

describe("mountLoomExternalDocRoutes", () => {
  const tmpDirs: string[] = [];

  function makeDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "loom-ext-doc-routes-"));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("imports a Feishu doc into workspace Markdown and publishes back with inline images + cover banner", async () => {
    const dataDir = makeDataDir();
    const wsRoot = join(dataDir, "loom-workspaces", "space-1", "chief");
    mkdirSync(join(wsRoot, "outputs/images"), { recursive: true });
    writeFileSync(join(wsRoot, "outputs/images/cover.png"), "png-cover");
    writeFileSync(join(wsRoot, "outputs/images/diagram.png"), "png-diagram");

    const canvasStore = new LoomCanvasStore(() => wsRoot);
    const cliCalls: Array<{
      app: string;
      args: readonly string[];
      cwd?: string;
      allowWrite?: boolean;
      stagedContent?: string;
    }> = [];

    const appCliManager = {
      getStatus: vi.fn().mockResolvedValue({ installed: true, authenticated: true }),
      runCommand: vi.fn().mockImplementation(async (app, args, options) => {
        const contentArg = args.find((a: string) => a.startsWith("@./"));
        let stagedContent: string | undefined;
        if (contentArg && options?.cwd) {
          stagedContent = readFileSync(join(options.cwd, contentArg.slice(1)), "utf8");
        }
        cliCalls.push({
          app,
          args,
          cwd: options?.cwd,
          allowWrite: options?.allowWrite,
          stagedContent,
        });

        if (args[1] === "+fetch") {
          return {
            ok: true,
            exitCode: 0,
            stdout: JSON.stringify({
              document_id: "doxcnOrigin1",
              url: "https://example.feishu.cn/docx/doxcnOrigin1",
              title: "春季产品发布方案",
              markdown: "## 背景\n\n来自飞书的原始需求草稿。",
            }),
            stderr: "",
            truncated: false,
          };
        }
        if (args[1] === "+update" || args[1] === "+create") {
          return {
            ok: true,
            exitCode: 0,
            stdout: JSON.stringify({
              document_id: "doxcnOrigin1",
              url: "https://example.feishu.cn/docx/doxcnOrigin1",
            }),
            stderr: "",
            truncated: false,
          };
        }
        if (args[1] === "+resource-update") {
          return { ok: true, exitCode: 0, stdout: '{"ok":true}', stderr: "", truncated: false };
        }
        return { ok: false, exitCode: 1, stdout: "", stderr: "unexpected", truncated: false };
      }),
    } as unknown as LoomAppCliManager;

    const app = new Hono();
    mountLoomExternalDocRoutes(app, {
      dataDir,
      canvasStore,
      appCliManager,
      requireActor: async () => ACTOR,
    });

    // 1. Import from Feishu URL
    const importRes = await app.request("/api/loom/agents/chief/canvas/external-doc/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        app: "feishu",
        docUrl: "https://example.feishu.cn/docx/doxcnOrigin1",
      }),
    });
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as {
      ok: boolean;
      filePath: string;
      title: string;
      content: string;
    };
    expect(imported.ok).toBe(true);
    expect(imported.title).toBe("春季产品发布方案");
    expect(imported.content).toContain("来自飞书的原始需求草稿");

    // 2. Elevate in DesignPod with a leading hero cover + inline diagram image
    await canvasStore.writeFile({
      agentId: "space-1::chief",
      path: imported.filePath,
      text: [
        "# 春季产品发布方案",
        "",
        "![主视觉封面](outputs/images/cover.png)",
        "",
        "## 核心架构",
        "",
        "![架构图](/api/loom/agents/chief/files/outputs/images/diagram.png)",
      ].join("\n"),
    });

    // 3. Check linked status
    const linkRes = await app.request(
      `/api/loom/agents/chief/canvas/external-doc/link?path=${encodeURIComponent(imported.filePath)}`,
    );
    const linkBody = (await linkRes.json()) as {
      ok: boolean;
      feishuConnected: boolean;
      link: { docId?: string; url?: string } | null;
    };
    expect(linkBody.feishuConnected).toBe(true);
    expect(linkBody.link?.docId).toBe("doxcnOrigin1");

    // 4. Publish back to Feishu (auto-updates linked doc, rewrites local images, uploads cover!)
    const publishRes = await app.request("/api/loom/agents/chief/canvas/external-doc/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        app: "feishu",
        filePath: imported.filePath,
      }),
    });
    expect(publishRes.status).toBe(200);
    const published = (await publishRes.json()) as {
      ok: boolean;
      mode: string;
      embeddedImages: number;
      coverUpdated: boolean;
      url?: string;
    };
    expect(published.ok).toBe(true);
    expect(published.mode).toBe("update");
    expect(published.embeddedImages).toBe(2);
    expect(published.coverUpdated).toBe(true);
    expect(published.url).toBe("https://example.feishu.cn/docx/doxcnOrigin1");

    const updateCall = cliCalls.find((c) => c.args[1] === "+update");
    expect(updateCall?.cwd).toBe(wsRoot);
    expect(updateCall?.allowWrite).toBe(true);
    expect(updateCall?.stagedContent).toContain("![主视觉封面](@./outputs/images/cover.png)");
    expect(updateCall?.stagedContent).toContain("![架构图](@./outputs/images/diagram.png)");

    const coverCall = cliCalls.find((c) => c.args[1] === "+resource-update");
    expect(coverCall?.args).toContain("--type");
    expect(coverCall?.args).toContain("cover");
    expect(coverCall?.args).toContain("./outputs/images/cover.png");
  });
});
