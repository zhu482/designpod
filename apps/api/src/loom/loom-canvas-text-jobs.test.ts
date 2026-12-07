import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@opendesignbot/contracts";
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

    const resEn = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs/job-crashed", {
      headers: { "x-odb-locale": "en" },
    });
    expect(resEn.status).toBe(200);
    const bodyEn = (await resEn.json()) as { job: { status: string; error?: string } };
    expect(bodyEn.job.status).toBe("failed");
    expect(bodyEn.job.error).toBe("Background service restarted; please click to regenerate");

    const missingEn = await app.request("/api/loom/agents/chief/canvas/generate-text/jobs/missing", {
      headers: { "x-odb-locale": "en" },
    });
    expect(missingEn.status).toBe(404);
    expect(await missingEn.json()).toEqual({ error: "Job not found" });
  });
});
