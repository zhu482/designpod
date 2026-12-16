import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalCliMediaAdapter } from "./local-cli-adapter.js";

function createFakeChildProcess(
  onSpawn: (stdinText: string) => { code: number; stdout?: string; stderr?: string },
) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: { end: (data?: string | Buffer) => void };
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  child.stdin = {
    end: (data?: string | Buffer) => {
      const stdinText = data ? String(data) : "";
      queueMicrotask(() => {
        const result = onSpawn(stdinText);
        if (result.stdout) {
          child.stdout.emit("data", Buffer.from(result.stdout));
        }
        if (result.stderr) {
          child.stderr.emit("data", Buffer.from(result.stderr));
        }
        child.emit("close", result.code, null);
      });
    },
  };
  return child as unknown as ChildProcess;
}

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
]);

describe("createLocalCliMediaAdapter", () => {
  const tempDirs: string[] = [];

  async function makeHome(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "loom-cli-media-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("probes both codex (with custom env) and grok CLI (with local auth.json)", async () => {
    const home = await makeHome();
    await mkdir(path.join(home, ".grok"), { recursive: true });
    await writeFile(path.join(home, ".grok", "auth.json"), JSON.stringify({ token: "grok-tok" }));

    const execFileImpl = vi.fn(async (file: string) => {
      if (file === "codex") return { stdout: "codex-cli 0.99.0\n", stderr: "" };
      if (file === "grok") return { stdout: "grok-cli 1.4.0\n", stderr: "" };
      throw new Error(`unexpected binary: ${file}`);
    });

    const adapter = createLocalCliMediaAdapter({
      resolveProviderEnv: (id): Record<string, string> =>
        id === "codex" ? { OPENAI_API_KEY: "sk-codex-custom" } : {},
      deps: {
        execFileImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin" },
      },
    });

    const status = await adapter.probe(true);
    expect(status.codex).toMatchObject({
      available: true,
      version: "codex-cli 0.99.0",
    });
    expect(status.grok).toMatchObject({
      available: true,
      version: "grok-cli 1.4.0",
    });
    expect(execFileImpl).toHaveBeenCalledWith(
      "codex",
      ["--version"],
      expect.objectContaining({
        env: expect.objectContaining({ OPENAI_API_KEY: "sk-codex-custom" }),
      }),
    );
  });

  it("reports missing credentials, missing binaries, and DESIGNPOD_GROK_CLI_ENABLED=0 disable toggle", async () => {
    const home = await makeHome();
    const execFileImpl = vi.fn(async (file: string) => {
      if (file === "codex") return { stdout: "codex-cli 0.99.0", stderr: "" };
      throw new Error("ENOENT grok");
    });

    const unauthAdapter = createLocalCliMediaAdapter({
      deps: {
        execFileImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin" },
      },
    });

    const unauthStatus = await unauthAdapter.probe(true);
    expect(unauthStatus.codex.available).toBe(false);
    expect(unauthStatus.codex.message).toContain("尚未登录");
    expect(unauthStatus.grok.available).toBe(false);
    expect(unauthStatus.grok.message).toContain("未在本机 PATH 中检测到 grok CLI");

    const disabledExec = vi.fn(async () => ({ stdout: "codex-cli 0.99.0", stderr: "" }));
    const disabledAdapter = createLocalCliMediaAdapter({
      deps: {
        execFileImpl: disabledExec,
        homedir: () => home,
        env: { PATH: "/usr/bin", DESIGNPOD_GROK_CLI_ENABLED: "0" },
      },
    });

    const disabledStatus = await disabledAdapter.probe(true);
    expect(disabledStatus.grok.available).toBe(false);
    expect(disabledStatus.grok.message).toContain("禁用");
    expect(disabledExec).toHaveBeenCalledWith("codex", ["--version"], expect.anything());
    expect(disabledExec).not.toHaveBeenCalledWith("grok", expect.anything(), expect.anything());
  });

  it("renders Codex cutout image and forwards resolveProviderEnv custom env", async () => {
    const home = await makeHome();
    const codexHome = path.join(home, ".codex");
    await mkdir(codexHome, { recursive: true });
    await writeFile(path.join(codexHome, "auth.json"), JSON.stringify({ access_token: "ok" }));

    let seenCustomVar: string | undefined;
    const spawnImpl = vi.fn((_cmd: string, args: readonly string[], opts) => {
      seenCustomVar = opts.env.HTTP_PROXY;
      return createFakeChildProcess(() => {
        const threadDir = path.join(codexHome, "generated_images", "thr_42");
        mkdirSync(threadDir, { recursive: true });
        writeFileSync(path.join(threadDir, "subject-cutout.png"), VALID_PNG);
        expect(args).toContain("--sandbox");
        return {
          code: 0,
          stdout: `${JSON.stringify({ type: "thread.started", thread_id: "thr_42" })}\n`,
        };
      });
    });

    const adapter = createLocalCliMediaAdapter({
      resolveProviderEnv: async (id): Promise<Record<string, string>> =>
        id === "codex" ? { HTTP_PROXY: "http://127.0.0.1:7890" } : {},
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin" },
      },
    });

    const result = await adapter.renderCodexImage({
      prompt: "Remove background around sneaker",
      aspect: "1:1",
      operation: "cutout",
    });

    expect(seenCustomVar).toBe("http://127.0.0.1:7890");
    expect(result.bytes.equals(VALID_PNG)).toBe(true);
    expect(result.suggestedExt).toBe(".png");
    expect(result.providerNote).toContain("codex/gpt-image-2 cutout");
  });

  it("renders Grok CLI image and handles missing output or disabled state", async () => {
    const home = await makeHome();
    const spawnImpl = vi.fn((_cmd: string, _args: readonly string[], opts) =>
      createFakeChildProcess(() => {
        writeFileSync(path.join(opts.cwd, "render.jpg"), VALID_JPG);
        return { code: 0, stdout: "generated render.jpg" };
      }),
    );

    const adapter = createLocalCliMediaAdapter({
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin", XAI_API_KEY: "xai-key" },
      },
    });

    const image = await adapter.renderGrokImage({
      prompt: "Minimal obsidian glass studio pedestal",
      aspect: "3:4",
      resolution: "2K",
    });
    expect(image.bytes.equals(VALID_JPG)).toBe(true);
    expect(image.suggestedExt).toBe(".jpg");
    expect(image.providerNote).toContain("grok-cli/imagine · 3:4 · 2K");

    const disabledAdapter = createLocalCliMediaAdapter({
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin", DESIGNPOD_GROK_CLI_ENABLED: "false" },
      },
    });
    await expect(disabledAdapter.renderGrokImage({ prompt: "test" })).rejects.toThrow(
      "已禁用 Grok CLI",
    );
  });

  it("renders Grok CLI video from nested output dir and reports progress", async () => {
    const home = await makeHome();
    const progressMessages: string[] = [];

    const spawnImpl = vi.fn((_cmd: string, _args: readonly string[], opts) =>
      createFakeChildProcess(() => {
        const outDir = path.join(opts.cwd, "output");
        mkdirSync(outDir, { recursive: true });
        writeFileSync(path.join(outDir, "clip.mp4"), VALID_MP4);
        return { code: 0, stdout: "video saved to output/clip.mp4" };
      }),
    );

    const adapter = createLocalCliMediaAdapter({
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin", XAI_API_KEY: "xai-key" },
      },
    });

    const video = await adapter.renderGrokVideo({
      prompt: "Slow orbit around ceramic bottle",
      videoMode: "i2v",
      aspect: "16:9",
      length: 5,
      onProgress: (msg) => progressMessages.push(msg),
    });

    expect(video.bytes.equals(VALID_MP4)).toBe(true);
    expect(video.suggestedExt).toBe(".mp4");
    expect(video.providerNote).toContain("grok-cli/imagine-video · 16:9 · 5s");
    expect(progressMessages.length).toBeGreaterThanOrEqual(2);
  });

  it("restricts Grok CLI image edit tools and reads output path from streaming-json session output", async () => {
    const home = await makeHome();
    const refImagePath = path.join(home, "annotated-ref.png");
    await writeFile(refImagePath, VALID_PNG);
    const sessionImgDir = path.join(home, ".grok", "sessions", "fake-cwd", "sess-1", "images");
    await mkdir(sessionImgDir, { recursive: true });
    const sessionOutputPath = path.join(sessionImgDir, "1.jpg");
    await writeFile(sessionOutputPath, VALID_JPG);

    let capturedArgs: readonly string[] = [];
    const spawnImpl = vi.fn((_cmd: string, args: readonly string[]) => {
      capturedArgs = args;
      return createFakeChildProcess(() => ({
        code: 0,
        stdout: [
          JSON.stringify({
            type: "tool_call_update",
            status: "completed",
            locations: [{ path: refImagePath }],
            content: [{ type: "content", content: { type: "image", data: "..." } }],
          }),
          JSON.stringify({
            type: "tool_call_update",
            status: "completed",
            content: [
              {
                type: "content",
                content: {
                  type: "text",
                  text: JSON.stringify({ path: sessionOutputPath, filename: "1.jpg" }),
                },
              },
            ],
          }),
          JSON.stringify({ type: "end", sessionId: "sess-1", cwd: "fake-cwd" }),
        ].join("\n"),
      }));
    });

    const adapter = createLocalCliMediaAdapter({
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin", XAI_API_KEY: "xai-key" },
      },
    });

    const edited = await adapter.renderGrokImage({
      prompt: "把狗头换成猫头",
      aspect: "1:1",
      resolution: "2K",
      referencePaths: [refImagePath],
    });

    expect(capturedArgs).toContain("-m");
    expect(capturedArgs).toContain("grok-4.7-build-fast");
    expect(capturedArgs).toContain("--reasoning-effort");
    expect(capturedArgs).toContain("low");
    expect(capturedArgs).toContain("--tools");
    expect(capturedArgs).toContain("read_file,image_edit");
    expect(capturedArgs).toContain("--max-turns");
    expect(capturedArgs).toContain("--no-plan");
    expect(capturedArgs).toContain("--no-subagents");
    expect(capturedArgs).toContain("--disable-web-search");
    expect(capturedArgs).toContain("--always-approve");
    expect(capturedArgs).toContain("--output-format");
    expect(capturedArgs).toContain("streaming-json");
    expect(edited.bytes.equals(VALID_JPG)).toBe(true);
    expect(edited.suggestedExt).toBe(".jpg");
  });

  it("prioritizes Codex account-cached models over unlisted config.toml models and disables plugins/MCP", async () => {
    const home = await makeHome();
    const codexHome = path.join(home, ".codex");
    await mkdir(codexHome, { recursive: true });
    await writeFile(path.join(codexHome, "auth.json"), JSON.stringify({ access_token: "ok" }));
    await writeFile(path.join(codexHome, "config.toml"), 'model = "gpt-6.2-sol"\n');
    await writeFile(
      path.join(codexHome, "models_cache.json"),
      JSON.stringify({
        models: [
          { slug: "gpt-6.1-terra", visibility: "list", priority: 1 },
          { slug: "gpt-6.1-sol", visibility: "list", priority: 3 },
        ],
      }),
    );

    const seenArgs: Array<readonly string[]> = [];
    const spawnImpl = vi.fn((_cmd: string, args: readonly string[]) => {
      seenArgs.push(args);
      return createFakeChildProcess(() => {
        const threadDir = path.join(codexHome, "generated_images", "thr_fast");
        mkdirSync(threadDir, { recursive: true });
        writeFileSync(path.join(threadDir, "gen.png"), VALID_PNG);
        return {
          code: 0,
          stdout: `${JSON.stringify({ type: "thread.started", thread_id: "thr_fast" })}\n`,
        };
      });
    });

    const adapter = createLocalCliMediaAdapter({
      deps: { spawnImpl, homedir: () => home, env: { PATH: "/usr/bin" } },
    });

    const res = await adapter.renderCodexImage({ prompt: "minimal cup", aspect: "1:1" });
    expect(res.bytes.equals(VALID_PNG)).toBe(true);
    expect(seenArgs).toHaveLength(1);
    const firstCall = seenArgs[0]!;
    expect(firstCall[firstCall.indexOf("--model") + 1]).toBe("gpt-6.1-terra");
    expect(firstCall).toContain("mcp_servers={}");
    expect(firstCall).toContain("plugins");
    expect(firstCall).toContain("apps");
  });

  it("falls back to default Grok model if fast orchestrator model is rejected", async () => {
    const home = await makeHome();
    let calls = 0;
    const spawnImpl = vi.fn((_cmd: string, args: readonly string[], opts) => {
      calls += 1;
      if (calls === 1) {
        expect(args).toContain("grok-4.7-build-fast");
        return createFakeChildProcess(() => ({
          code: 1,
          stderr: "Error: unknown model grok-4.7-build-fast",
        }));
      }
      expect(args).not.toContain("-m");
      return createFakeChildProcess(() => {
        writeFileSync(path.join(opts.cwd, "fallback.jpg"), VALID_JPG);
        return { code: 0, stdout: "ok" };
      });
    });

    const adapter = createLocalCliMediaAdapter({
      deps: { spawnImpl, homedir: () => home, env: { PATH: "/usr/bin", XAI_API_KEY: "xai-key" } },
    });

    const img = await adapter.renderGrokImage({ prompt: "studio chair", aspect: "1:1" });
    expect(calls).toBe(2);
    expect(img.bytes.equals(VALID_JPG)).toBe(true);
  });

  it("never returns the input reference image when Grok CLI produces no new output", async () => {
    const home = await makeHome();
    const refImagePath = path.join(home, "annotated-ref.png");
    await writeFile(refImagePath, VALID_PNG);

    const spawnImpl = vi.fn(() =>
      createFakeChildProcess(() => ({
        code: 0,
        stdout: [
          JSON.stringify({
            type: "tool_call_update",
            status: "completed",
            locations: [{ path: refImagePath }],
            content: [
              {
                type: "content",
                content: { type: "text", text: JSON.stringify({ path: refImagePath }) },
              },
            ],
          }),
          JSON.stringify({ type: "text", data: "Unable to edit image" }),
        ].join("\n"),
      })),
    );

    const adapter = createLocalCliMediaAdapter({
      deps: {
        spawnImpl,
        homedir: () => home,
        env: { PATH: "/usr/bin", XAI_API_KEY: "xai-key" },
      },
    });

    await expect(
      adapter.renderGrokImage({
        prompt: "把狗头换成猫头",
        referencePaths: [refImagePath],
      }),
    ).rejects.toThrow("Unable to edit image");
  });
});
