import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@opendesignbot/contracts";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

describe("Loom Workspace Settings & Storage routes (/api/loom/settings/*)", () => {
  let tmpDir: string;
  let app: Hono;
  let closeLoom: () => void;
  let currentActor: Actor | null;
  let stopBotRun: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-loom-ws-test-"));
    currentActor = {
      userId: "user-1",
      spaceId: "space-a",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    stopBotRun = vi.fn(async () => true);
    app = new Hono();
    const mounted = mountLoomRoutes(app, {
      dataDir: tmpDir,
      encryptionKey: "test-encryption-key-32-bytes-long",
      sessionActor: async () => currentActor,
      stopBotRun: stopBotRun as never,
    });
    closeLoom = mounted.close;
  });

  afterEach(() => {
    closeLoom();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reads defaults, updates workspace settings cleanly, and rejects unauthenticated calls", async () => {
    currentActor = null;
    const unauth = await app.request("/api/loom/settings/workspace");
    expect(unauth.status).toBe(401);

    currentActor = {
      userId: "user-1",
      spaceId: "space-a",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    const initialRes = await app.request("/api/loom/settings/workspace");
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as {
      ok: boolean;
      settings: { personality: { tone: string }; botDefaults: { replyMode: string } };
    };
    expect(initialJson.ok).toBe(true);
    expect(initialJson.settings.personality.tone).toBe("balanced");
    expect(initialJson.settings.botDefaults.replyMode).toBe("chat");

    const updateRes = await app.request("/api/loom/settings/workspace", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personality: { tone: "concise", language: "zh-CN", customInstructions: "先给结论" },
        botDefaults: { computerMode: "dedicated", notifyOnFinish: false },
        browserProfiles: { isolationMode: "shared" },
      }),
    });
    expect(updateRes.status).toBe(200);

    const fetched = (await (await app.request("/api/loom/settings/workspace")).json()) as {
      settings: {
        personality: { tone: string; language: string; customInstructions: string };
        botDefaults: { computerMode: string; notifyOnFinish: boolean };
        browserProfiles: { isolationMode: string };
      };
    };
    expect(fetched.settings.personality.tone).toBe("concise");
    expect(fetched.settings.personality.language).toBe("zh-CN");
    expect(fetched.settings.personality.customInstructions).toBe("先给结论");
    expect(fetched.settings.botDefaults.computerMode).toBe("dedicated");
    expect(fetched.settings.botDefaults.notifyOnFinish).toBe(false);
    expect(fetched.settings.browserProfiles.isolationMode).toBe("shared");
  });

  it("measures real workspace files on disk and forwards stop-run requests", async () => {
    const projectDir = join(tmpDir, "loom-workspaces", "space-a", "bot-1");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, "poster.html"), "<html>".padEnd(2048, "x"), "utf8");

    const storageRes = await app.request("/api/loom/settings/storage");
    expect(storageRes.status).toBe(200);
    const storageJson = (await storageRes.json()) as {
      ok: boolean;
      snapshot: {
        totalBytes: number;
        categories: Array<{ key: string; bytes: number; percent: number }>;
      };
    };
    expect(storageJson.ok).toBe(true);
    expect(storageJson.snapshot.totalBytes).toBeGreaterThanOrEqual(2048);
    const wsCategory = storageJson.snapshot.categories.find((c) => c.key === "workspaces");
    expect(wsCategory?.bytes).toBeGreaterThanOrEqual(2048);

    const stopRes = await app.request("/api/loom/settings/storage/stop-run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId: "run-123" }),
    });
    expect(stopRes.status).toBe(200);
    expect(stopBotRun).toHaveBeenCalledWith(
      { userId: "user-1", spaceId: "space-a" },
      { runId: "run-123", botId: undefined },
    );
  });

  it("isolates per-space mediaOverrides and deduplicates fallback lists", async () => {
    const resA = await app.request("/api/loom/settings/workspace", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mediaOverrides: {
          enabled: true,
          defaultImageModel: "gpt-image-2",
          fallbackImageModels: ["gpt-image-2", "fal/flux-2-pro", "fal/flux-2-pro"],
          defaultMusicModel: "elevenlabs/music-v1",
          fallbackMusicModels: ["minimax-music-2.0", "elevenlabs/music-v1"],
        },
      }),
    });
    expect(resA.status).toBe(200);
    const jsonA = (await resA.json()) as {
      settings: {
        mediaOverrides: {
          enabled: boolean;
          defaultImageModel: string | null;
          fallbackImageModels: string[];
          defaultMusicModel: string | null;
          fallbackMusicModels: string[];
        };
      };
    };
    expect(jsonA.settings.mediaOverrides.enabled).toBe(true);
    expect(jsonA.settings.mediaOverrides.defaultImageModel).toBe("gpt-image-2");
    expect(jsonA.settings.mediaOverrides.fallbackImageModels).toEqual(["fal/flux-2-pro"]);
    expect(jsonA.settings.mediaOverrides.fallbackMusicModels).toEqual(["minimax-music-2.0"]);

    // Switching to another space should keep independent mediaOverrides defaults.
    currentActor = {
      userId: "user-1",
      spaceId: "space-b",
      email: "user1@example.com",
      isDeploymentOwner: true,
    };
    const resB = await app.request("/api/loom/settings/workspace");
    expect(resB.status).toBe(200);
    const jsonB = (await resB.json()) as {
      settings: { mediaOverrides: { enabled: boolean; defaultImageModel: string | null } };
    };
    expect(jsonB.settings.mediaOverrides.enabled).toBe(false);
    expect(jsonB.settings.mediaOverrides.defaultImageModel).toBeNull();
  });
});
