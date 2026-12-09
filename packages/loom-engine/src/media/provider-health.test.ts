import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LoomCanvasStore } from "../canvas-store.js";
import type { LoomMediaSecretCipher } from "./config-store.js";
import { LoomMediaConfigStore } from "./config-store.js";
import { LoomMediaService } from "./media-service.js";
import {
  classifyMediaErrorKind,
  LoomMediaProviderHealthTracker,
  shouldFallbackOnMediaError,
} from "./provider-health.js";

const noopCipher: LoomMediaSecretCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(value, "utf8"),
  decrypt: (buf) => buf.toString("utf8"),
};

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=",
  "base64",
);

describe("LoomMediaProviderHealthTracker", () => {
  it("classifies errors, degrades immediately on auth/network failures, and resets on success or clear", () => {
    const tracker = new LoomMediaProviderHealthTracker();
    const t0 = 1_700_000_000_000;

    expect(classifyMediaErrorKind("nano-banana HTTP 400: API_KEY_INVALID")).toBe("auth");
    expect(classifyMediaErrorKind("fetch failed: ECONNRESET")).toBe("network");
    expect(classifyMediaErrorKind("HTTP 429 rate limit exceeded")).toBe("rate_limit");
    expect(classifyMediaErrorKind("Grok CLI 生图超时（超过 300 秒）")).toBe("timeout");
    expect(classifyMediaErrorKind("blocked by safety policy")).toBe("policy");

    expect(shouldFallbackOnMediaError("Grok CLI 生图超时（超过 300 秒）")).toBe(true);
    expect(shouldFallbackOnMediaError("blocked by safety policy")).toBe(false);
    expect(shouldFallbackOnMediaError("参考图文件不存在：a.png")).toBe(false);

    // Auth failure degrades immediately.
    tracker.recordFailure("nanobanana", "HTTP 400 API_KEY_INVALID", t0, "zh-CN");
    expect(tracker.isDegraded("nanobanana", t0 + 1000)).toBe(true);
    expect(tracker.getHealth("nanobanana", t0 + 1000)).toMatchObject({
      status: "degraded",
      kind: "auth",
    });

    // Clear restores immediately.
    tracker.clear("nanobanana");
    expect(tracker.isDegraded("nanobanana", t0 + 1000)).toBe(false);

    // Single transient timeout does not degrade yet; 2nd consecutive degrades.
    tracker.recordFailure("grok-cli", "Grok CLI 生图超时（超过 300 秒）", t0);
    expect(tracker.isDegraded("grok-cli", t0 + 1000)).toBe(false);
    tracker.recordFailure("grok-cli", "Grok CLI 生图超时（超过 300 秒）", t0 + 2000);
    expect(tracker.isDegraded("grok-cli", t0 + 3000)).toBe(true);

    // Success resets immediately.
    tracker.recordSuccess("grok-cli", t0 + 4000);
    expect(tracker.isDegraded("grok-cli", t0 + 5000)).toBe(false);

    // Policy errors never degrade provider health.
    tracker.recordFailure("codex", "blocked by safety moderation", t0);
    expect(tracker.isDegraded("codex", t0 + 1000)).toBe(false);
  });

  it("seeds degraded status on startup from latest auth/network failed tasks", () => {
    const tracker = new LoomMediaProviderHealthTracker();
    const now = Date.now();
    tracker.seedFromTasks(
      [
        {
          taskId: "t1",
          agentId: "a1",
          surface: "image",
          status: "failed",
          model: "gemini-3.1-flash-image-preview",
          provider: "nanobanana",
          createdAt: new Date(now - 60_000).toISOString(),
          updatedAt: new Date(now - 60_000).toISOString(),
          error: "nano-banana HTTP 400: API key not valid",
        },
        {
          taskId: "t2",
          agentId: "a1",
          surface: "image",
          status: "failed",
          model: "codex-gpt-image-2",
          provider: "codex",
          createdAt: new Date(now - 120_000).toISOString(),
          updatedAt: new Date(now - 120_000).toISOString(),
          error: "HTTP 401 unauthorized",
        },
        {
          taskId: "t3",
          agentId: "a1",
          surface: "image",
          status: "done",
          model: "codex-gpt-image-2",
          provider: "codex",
          createdAt: new Date(now - 30_000).toISOString(),
          updatedAt: new Date(now - 30_000).toISOString(),
        },
      ],
      now,
    );

    expect(tracker.isDegraded("nanobanana", now)).toBe(true);
    // Codex had a later success, so it remains healthy.
    expect(tracker.isDegraded("codex", now)).toBe(false);
  });

  it("ignores expired historical auth/network failures instead of resetting their TTL on restart", () => {
    const tracker = new LoomMediaProviderHealthTracker();
    const now = Date.now();
    const fourDaysAgo = now - 4 * 24 * 60 * 60_000;
    const twentyMinutesAgo = now - 20 * 60_000;

    tracker.seedFromTasks(
      [
        {
          taskId: "old-auth",
          agentId: "a1",
          surface: "image",
          status: "failed",
          model: "gemini-3.1-flash-image-preview",
          provider: "nanobanana",
          createdAt: new Date(fourDaysAgo).toISOString(),
          updatedAt: new Date(fourDaysAgo).toISOString(),
          error: "nano-banana HTTP 400: API_KEY_INVALID",
        },
        {
          taskId: "recent-auth",
          agentId: "a1",
          surface: "image",
          status: "failed",
          model: "fal-ai/nano-banana-2",
          provider: "fal",
          createdAt: new Date(twentyMinutesAgo).toISOString(),
          updatedAt: new Date(twentyMinutesAgo).toISOString(),
          error: "HTTP 401 unauthorized",
        },
      ],
      now,
    );

    expect(tracker.isDegraded("nanobanana", now)).toBe(false);
    expect(tracker.isDegraded("fal", now)).toBe(true);
    // Remaining TTL is ~10m from failureAtMs (20m ago + 30m TTL), not 30m from restart.
    expect(tracker.isDegraded("fal", now + 11 * 60_000)).toBe(false);
  });
});

describe("LoomMediaConfigStore credential priority", () => {
  it("prioritizes UI vault and Model Settings external credentials over env vars and avoids env baseUrl hijacking", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-creds-")));
    try {
      const store = new LoomMediaConfigStore(join(root, "media-config.json"), noopCipher, {
        registerSecretValue: () => undefined,
      });
      await store.load();

      const env = {
        GEMINI_API_KEY: "env-gemini-key",
        GOOGLE_GEMINI_BASE_URL: "https://relay.example.invalid/gemini",
      };

      // 1. Env fallback works when no UI config exists.
      expect(store.resolveCredentials("nanobanana", env)).toMatchObject({
        apiKey: "env-gemini-key",
        baseUrl: "https://relay.example.invalid/gemini",
        source: "env",
      });

      // 2. External UI credentials (Model Settings) override env key and ignore env relay baseUrl.
      store.setExternalCredentials({
        nanobanana: { apiKey: "ui-google-key" },
      });
      const fromExternal = store.resolveCredentials("nanobanana", env);
      expect(fromExternal).toMatchObject({
        apiKey: "ui-google-key",
        source: "vault",
      });
      expect(fromExternal.baseUrl).not.toBe("https://relay.example.invalid/gemini");

      // 3. Creative Engine vault credentials override both external and env.
      await store.save(
        {
          providers: {
            nanobanana: { apiKey: "vault-nanobanana-key" },
          },
        },
        { codex: { available: false, message: "off" }, grok: { available: false, message: "off" } },
      );
      const fromVault = store.resolveCredentials("nanobanana", env);
      expect(fromVault).toMatchObject({
        apiKey: "vault-nanobanana-key",
        source: "vault",
      });
      expect(fromVault.baseUrl).not.toBe("https://relay.example.invalid/gemini");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("LoomMediaService automatic same-capability fallback & health degradation", () => {
  it("automatically falls back from Grok CLI to Codex CLI on timeout, but never falls back on cutout or policy block", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-fallback-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      let codexCalls = 0;
      let grokCalls = 0;
      let codexMode: "ok" | "policy" | "fail-cutout" = "ok";

      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: true, message: "ok" },
        }),
        renderGrokCli: async () => {
          grokCalls += 1;
          throw new Error("Grok CLI 生图超时（超过 300 秒）");
        },
        renderCodexCli: async () => {
          codexCalls += 1;
          if (codexMode === "policy") throw new Error("Request blocked by safety policy");
          if (codexMode === "fail-cutout") throw new Error("Codex CLI 生图超时");
          return {
            bytes: TINY_PNG,
            suggestedExt: ".png",
            providerNote: "codex/gpt-image-2 · 1:1",
          };
        },
      });

      // 1. Grok fails with timeout -> auto-rescues on Codex CLI with zero extra config.
      const accepted = await service.generate({
        agentId: "space1::bot1",
        surface: "image",
        model: "grok-cli-imagine",
        prompt: "A sunny cat",
        output: "outputs/images/cat.png",
      });
      const done = await service.waitForTask(accepted.taskId, 5_000);
      expect(done.status).toBe("done");
      expect(done.model).toBe("codex-gpt-image-2");
      expect(done.providerNote).toContain("自动回退自");
      expect(grokCalls).toBe(1);
      expect(codexCalls).toBe(1);

      // 2. Cutout failure on Codex must NOT fall back to Grok (Grok has no transparent cutout).
      await store.writeFile({
        agentId: "space1::bot1",
        path: "outputs/images/src.png",
        base64: TINY_PNG.toString("base64"),
      });
      codexMode = "fail-cutout";
      const cutoutAccepted = await service.generate({
        agentId: "space1::bot1",
        surface: "image",
        model: "codex-gpt-image-2",
        operation: "cutout",
        image: "outputs/images/src.png",
        output: "outputs/images/cutout.png",
      });
      const cutoutDone = await service.waitForTask(cutoutAccepted.taskId, 5_000);
      expect(cutoutDone.status).toBe("failed");
      expect(grokCalls).toBe(1); // still 1 — Grok was NOT called for cutout

      // 3. Policy refusal stops immediately without calling Grok fallback.
      codexMode = "policy";
      const policyAccepted = await service.generate({
        agentId: "space1::bot1",
        surface: "image",
        model: "codex-gpt-image-2",
        prompt: "unsafe prompt",
        output: "outputs/images/unsafe.png",
      });
      const policyDone = await service.waitForTask(policyAccepted.taskId, 5_000);
      expect(policyDone.status).toBe("failed");
      expect(grokCalls).toBe(1); // still 1 — policy error did NOT fallback
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("degrades failing API provider in getConfig snapshot, auto-rescues on free CLI, and clears health on saveConfig", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-media-health-")));
    const workspacesRoot = join(root, "workspaces");
    mkdirSync(workspacesRoot, { recursive: true });
    try {
      const store = new LoomCanvasStore(() => workspacesRoot);
      const service = new LoomMediaService(join(root, "data"), noopCipher, store, {
        host: { registerSecretValue: () => undefined },
        probeCli: async () => ({
          codex: { available: true, message: "ok" },
          grok: { available: false, message: "off" },
        }),
        renderApi: async () => {
          throw new Error("nano-banana HTTP 400: API_KEY_INVALID");
        },
        renderCodexCli: async () => ({
          bytes: TINY_PNG,
          suggestedExt: ".png",
          providerNote: "codex/gpt-image-2",
        }),
      });

      await service.saveConfig({
        providers: {
          nanobanana: { apiKey: "sk-bad-key", baseUrl: "https://example.invalid" },
        },
      });

      const accepted = await service.generate({
        agentId: "space1::bot2",
        surface: "image",
        model: "gemini-3.1-flash-image-preview",
        prompt: "A minimal lamp",
        output: "outputs/images/lamp.png",
      });
      const finished = await service.waitForTask(accepted.taskId, 5_000);
      expect(finished.status).toBe("done");
      expect(finished.model).toBe("codex-gpt-image-2");

      const cfgAfterFail = await service.getConfig();
      expect(cfgAfterFail.providers.nanobanana?.health).toMatchObject({
        status: "degraded",
        kind: "auth",
      });

      // Saving updated credentials clears the degraded badge immediately.
      const cfgAfterSave = await service.saveConfig({
        providers: {
          nanobanana: { apiKey: "AIza-fresh-key" },
        },
      });
      expect(cfgAfterSave.providers.nanobanana?.health).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
