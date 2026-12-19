import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSafeMediaDownloadUrl,
  normalizeMediaBaseUrl,
  renderApiImage,
  renderApiMusic,
  renderApiVideo,
  resolveProviderWireModel,
  signKlingJwt,
  testApiProviderConnection,
} from "./api-providers.js";
import { downloadBinary } from "./api-providers-extended.js";
import type { LoomMediaSecretCipher } from "./config-store.js";
import { LoomMediaConfigStore } from "./config-store.js";
import { LoomMediaService } from "./media-service.js";
import { headersForSameOrigin, safeFetchMedia } from "./media-url-guard.js";
import {
  DESIGNPOD_IMAGE_MODELS,
  DESIGNPOD_MEDIA_PROVIDERS,
  DESIGNPOD_MUSIC_MODELS,
  DESIGNPOD_VIDEO_MODELS,
  findLoomImageModel,
  findLoomMediaProvider,
  findLoomMusicModel,
  findLoomVideoModel,
} from "./models.js";

const testCipher: LoomMediaSecretCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(value, "utf8"),
  decrypt: (buf) => buf.toString("utf8"),
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("loom media catalog & providers", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ensures every provider declares models matching every listed capability", () => {
    for (const provider of DESIGNPOD_MEDIA_PROVIDERS) {
      expect(provider.capabilities.length).toBeGreaterThan(0);
      if (provider.capabilities.includes("image")) {
        expect(DESIGNPOD_IMAGE_MODELS.some((m) => m.provider === provider.id)).toBe(true);
      }
      if (provider.capabilities.includes("video")) {
        expect(DESIGNPOD_VIDEO_MODELS.some((m) => m.provider === provider.id)).toBe(true);
      }
      if (provider.capabilities.includes("music")) {
        expect(DESIGNPOD_MUSIC_MODELS.some((m) => m.provider === provider.id)).toBe(true);
      }
    }
  });

  it("signs valid HS256 JWT tokens for Kling official AK/SK auth", () => {
    const token = signKlingJwt("ak-demo-123", "sk-secret-456", 1_700_000_000);
    const parts = token.split(".");
    expect(parts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")) as {
      alg: string;
      typ: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      iss: string;
      exp: number;
      nbf: number;
    };
    expect(header).toEqual({ alg: "HS256", typ: "JWT" });
    expect(payload).toEqual({
      iss: "ak-demo-123",
      exp: 1_700_001_800,
      nbf: 1_699_999_995,
    });
    const expectedSig = createHmac("sha256", "sk-secret-456")
      .update(`${parts[0]}.${parts[1]}`)
      .digest("base64url");
    expect(parts[2]).toBe(expectedSig);
  });

  it("encrypts dual AK/SK keys for kling and persists defaultMusicModel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-media-cfg-"));
    tempDirs.push(dir);
    const filePath = join(dir, "media.json");
    const store = new LoomMediaConfigStore(filePath, testCipher);
    const cliStatus = { codex: { available: false }, grok: { available: false } };

    // Only AK without SK should not mark an ak_sk provider as configured.
    const partialSnap = await store.save(
      {
        defaultMusicModel: "minimax-music-2.0",
        providers: { kling: { apiKey: "kling-ak-123456" } },
      },
      cliStatus,
    );
    expect(partialSnap.defaultMusicModel).toBe("minimax-music-2.0");
    expect(partialSnap.providers.kling?.configured).toBe(false);
    expect(partialSnap.providers.kling?.maskedKey).toBe("klin••••3456");

    const fullSnap = await store.save(
      {
        providers: { kling: { secretKey: "kling-sk-654321" } },
      },
      cliStatus,
    );
    expect(fullSnap.providers.kling?.configured).toBe(true);
    expect(fullSnap.providers.kling?.maskedSecretKey).toBe("klin••••4321");

    // Re-load from disk to verify persistence and decryption.
    const reloaded = new LoomMediaConfigStore(filePath, testCipher);
    await reloaded.load();
    const creds = reloaded.resolveCredentials("kling");
    expect(creds.apiKey).toBe("kling-ak-123456");
    expect(creds.secretKey).toBe("kling-sk-654321");
    expect(reloaded.getDefaultMusicModel()).toBe("minimax-music-2.0");
  });

  it("sends accurate auth headers & probe URLs in testApiProviderConnection", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(init.headers)) {
          headers[k.toLowerCase()] = String(v);
        }
      }
      calls.push({ url: String(input), headers });
      return makeJsonResponse({ ok: true }, 200);
    };

    expect(
      (
        await testApiProviderConnection(
          "fal",
          {
            provider: "fal",
            apiKey: "fal-secret",
            baseUrl: "https://queue.fal.run",
            source: "vault",
          },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.fal.ai/v1/models?limit=1",
      headers: { authorization: "Key fal-secret" },
    });

    expect(
      (
        await testApiProviderConnection(
          "replicate",
          { provider: "replicate", apiKey: "rep-token", source: "vault" },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.replicate.com/v1/account",
      headers: { authorization: "Bearer rep-token" },
    });

    expect(
      (
        await testApiProviderConnection(
          "elevenlabs",
          { provider: "elevenlabs", apiKey: "el-key", source: "vault" },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.elevenlabs.io/v1/user",
      headers: { "xi-api-key": "el-key" },
    });

    expect(
      (
        await testApiProviderConnection(
          "bfl",
          { provider: "bfl", apiKey: "bfl-key", source: "vault" },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.bfl.ai/v1/get_result?id=00000000-0000-0000-0000-000000000000",
      headers: { "x-key": "bfl-key" },
    });

    expect(
      (
        await testApiProviderConnection(
          "runway",
          { provider: "runway", apiKey: "rw-key", source: "vault" },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.dev.runwayml.com/v1/organization",
      headers: { authorization: "Bearer rw-key", "x-runway-version": "2024-11-06" },
    });

    expect(
      (
        await testApiProviderConnection(
          "vidu",
          { provider: "vidu", apiKey: "vd-key", source: "vault" },
          mockFetch,
        )
      ).ok,
    ).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: "https://api.vidu.cn/ent/v2/credits",
      headers: { authorization: "Token vd-key" },
    });

    // Kling requires both AK and SK.
    const missingSk = await testApiProviderConnection(
      "kling",
      { provider: "kling", apiKey: "ak-only", source: "vault" },
      mockFetch,
    );
    expect(missingSk.ok).toBe(false);
    expect(missingSk.message).toContain("Access Key");

    const klingOk = await testApiProviderConnection(
      "kling",
      { provider: "kling", apiKey: "ak-1", secretKey: "sk-1", source: "vault" },
      mockFetch,
    );
    expect(klingOk.ok).toBe(true);
    expect(calls.at(-1)?.url).toBe(
      "https://api-beijing.klingai.com/v1/images/generations?pageNum=1&pageSize=1",
    );
    expect(calls.at(-1)?.headers.authorization?.startsWith("Bearer ")).toBe(true);
  });

  it("dispatches mocked image, video, and music rendering across new providers", async () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const mp4Bytes = Buffer.from("ftypmp42-video-bytes");
    const mp3Bytes = Buffer.from("ID3-audio-bytes");

    const falImageRes = await renderApiImage({
      model: findLoomImageModel("fal/flux-2-pro")!,
      credentials: {
        provider: "fal",
        apiKey: "fal-k",
        baseUrl: "https://queue.fal.run",
        source: "vault",
      },
      prompt: "studio lamp",
      referenceImages: [],
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.endsWith("/fal-ai/flux-2-pro")) {
          return makeJsonResponse({ images: [{ url: "https://cdn.fal.test/out.png" }] });
        }
        return new Response(pngBytes, { status: 200 });
      },
    });
    expect(falImageRes.suggestedExt).toBe(".png");
    expect(falImageRes.bytes.equals(pngBytes)).toBe(true);

    const openaiVideoRes = await renderApiVideo({
      model: findLoomVideoModel("sora-2")!,
      credentials: {
        provider: "openai",
        apiKey: "oa-k",
        baseUrl: "https://api.openai.com/v1",
        source: "vault",
      },
      prompt: "city timelapse",
      pollIntervalMs: 0,
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.endsWith("/videos") && init?.method === "POST") {
          return makeJsonResponse({ id: "vid-1", status: "queued" });
        }
        if (u.endsWith("/videos/vid-1")) {
          return makeJsonResponse({ id: "vid-1", status: "completed" });
        }
        return new Response(mp4Bytes, { status: 200 });
      },
    });
    expect(openaiVideoRes.suggestedExt).toBe(".mp4");
    expect(openaiVideoRes.bytes.equals(mp4Bytes)).toBe(true);

    const elevenMusicRes = await renderApiMusic({
      model: findLoomMusicModel("elevenlabs/music-v1")!,
      credentials: {
        provider: "elevenlabs",
        apiKey: "el-k",
        baseUrl: "https://api.elevenlabs.io",
        source: "vault",
      },
      prompt: "chill lofi beats",
      length: 30,
      fetchImpl: async (url) => {
        expect(String(url)).toBe("https://api.elevenlabs.io/v1/music");
        return new Response(mp3Bytes, { status: 200, headers: { "content-type": "audio/mpeg" } });
      },
    });
    expect(elevenMusicRes.suggestedExt).toBe(".mp3");
    expect(elevenMusicRes.bytes.equals(mp3Bytes)).toBe(true);

    const minimaxMusicRes = await renderApiMusic({
      model: findLoomMusicModel("minimax-music-2.0")!,
      credentials: {
        provider: "minimax",
        apiKey: "mm-k",
        baseUrl: "https://api.minimax.io",
        source: "vault",
      },
      prompt: "acoustic sunset",
      fetchImpl: async () =>
        makeJsonResponse({
          base_resp: { status_code: 0 },
          data: { audio: mp3Bytes.toString("hex") },
        }),
    });
    expect(minimaxMusicRes.bytes.equals(mp3Bytes)).toBe(true);

    expect(findLoomMediaProvider("kling")?.authMode).toBe("ak_sk");
  });

  it("enforces explicit catalog wire model precedence over provider credentials.model", () => {
    expect(
      resolveProviderWireModel("fal/flux-2-pro", "fal-ai/custom-override", "fal-ai/fallback"),
    ).toBe("fal/flux-2-pro");
    expect(
      resolveProviderWireModel("doubao-seedream-4-5", "ep-20260101-custom", "doubao-seedream-4-5"),
    ).toBe("doubao-seedream-4-5");
    expect(resolveProviderWireModel("custom-image", "my-custom-lora-v1", "gpt-image-1")).toBe(
      "my-custom-lora-v1",
    );
    expect(resolveProviderWireModel("suno", "chirp-v4", "chirp-v3-5")).toBe("chirp-v4");
    expect(resolveProviderWireModel("suno", undefined, "chirp-v3-5")).toBe("chirp-v3-5");
  });

  it("forwards exact aspect and resolution dimensions for custom-image and custom-video models", async () => {
    const customImage = findLoomImageModel("custom-image")!;
    const customVideo = findLoomVideoModel("custom-video")!;
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const b64Png = pngBytes.toString("base64");
    const sentBodies: Array<{ url: string; body: Record<string, unknown> }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      sentBodies.push({ url, body });
      if (url.endsWith("/videos")) {
        return makeJsonResponse({ url: "https://example.com/out.mp4" });
      }
      if (url === "https://example.com/out.mp4") {
        return new Response(Buffer.from("fake-mp4"), { status: 200 });
      }
      return makeJsonResponse({ data: [{ b64_json: b64Png }] });
    };

    await renderApiImage({
      model: customImage,
      credentials: {
        provider: "custom-image",
        baseUrl: "https://gw.example.com/v1",
        apiKey: "sk-test",
        model: "qwen-image-2.1",
        source: "vault",
      },
      prompt: "a dog",
      aspect: "16:9",
      resolution: "2K",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    await renderApiImage({
      model: customImage,
      credentials: {
        provider: "custom-image",
        baseUrl: "https://gw.example.com/v1",
        apiKey: "sk-test",
        model: "qwen-image-2.1",
        source: "vault",
      },
      prompt: "a portrait dog",
      aspect: "9:16",
      resolution: "1K",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    await renderApiImage({
      model: customImage,
      credentials: {
        provider: "custom-image",
        baseUrl: "https://gw.example.com/v1",
        apiKey: "sk-test",
        model: "gpt-image-1",
        source: "vault",
      },
      prompt: "gpt compatibility check",
      aspect: "16:9",
      resolution: "2K",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    await renderApiVideo({
      model: customVideo,
      credentials: {
        provider: "custom-video",
        baseUrl: "https://gw.example.com/v1",
        apiKey: "sk-test",
        model: "minimax-h3-video",
        source: "vault",
      },
      prompt: "running dog",
      aspect: "9:16",
      resolution: "1080p",
      length: 5,
      fetchImpl: mockFetch,
    });

    expect(sentBodies[0]?.body.size).toBe("2752x1536");
    expect(sentBodies[1]?.body.size).toBe("768x1376");
    expect(sentBodies[2]?.body.size).toBe("1536x1024");
    expect(sentBodies[3]?.body.aspect_ratio).toBe("9:16");
    expect(sentBodies[3]?.body.resolution).toBe("1080p");
  });

  it("persists deduplicated fallback chains per modality and strips active defaults", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-media-fb-cfg-"));
    tempDirs.push(dir);
    const store = new LoomMediaConfigStore(join(dir, "media.json"), testCipher);
    const cliStatus = { codex: { available: false }, grok: { available: false } };

    const snap = await store.save(
      {
        defaultImageModel: "gpt-image-2",
        fallbackImageModels: [
          "gpt-image-2",
          "doubao-seedream-4-5",
          "doubao-seedream-4-5",
          "flux-pro-1.1",
        ],
        defaultVideoModel: "sora-2",
        fallbackVideoModels: ["kling/kling-v2-master", "sora-2"],
        defaultMusicModel: "elevenlabs/music-v1",
        fallbackMusicModels: ["minimax-music-2.0", "elevenlabs/music-v1", "suno"],
      },
      cliStatus,
    );

    expect(snap.fallbackImageModels).toEqual(["doubao-seedream-4-5", "flux-pro-1.1"]);
    expect(snap.fallbackVideoModels).toEqual(["kling/kling-v2-master"]);
    expect(snap.fallbackMusicModels).toEqual(["minimax-music-2.0", "suno"]);

    const reloaded = new LoomMediaConfigStore(join(dir, "media.json"), testCipher);
    await reloaded.load();
    expect(reloaded.getFallbackImageModels()).toEqual(["doubao-seedream-4-5", "flux-pro-1.1"]);
    expect(reloaded.getFallbackVideoModels()).toEqual(["kling/kling-v2-master"]);
    expect(reloaded.getFallbackMusicModels()).toEqual(["minimax-music-2.0", "suno"]);
  });

  it("executes runtime failover across ready backup models and writes music mp3 output", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-media-svc-"));
    tempDirs.push(dir);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const mp3Bytes = Buffer.from("ID3-failover-music");
    const writtenFiles = new Map<string, Buffer>();

    const fakeCanvas = {
      resolveSafeFilePath: async (_agentId: string, relPath: string) => join(dir, relPath),
      writeFile: async ({ path, base64 }: { path: string; base64: string }) => {
        writtenFiles.set(path, Buffer.from(base64, "base64"));
        return { path };
      },
    };

    const triedModels: string[] = [];
    const service = new LoomMediaService(dir, testCipher, fakeCanvas as never, {
      probeCli: async () => ({
        codex: { available: false },
        grok: { available: false },
      }),
      renderApi: async (req) => {
        triedModels.push(req.model.id);
        if (req.model.id === "gpt-image-2") {
          throw new Error("OpenAI temporary rate limit");
        }
        return {
          bytes: pngBytes,
          suggestedExt: ".png",
          providerNote: `api/${req.model.id}`,
        };
      },
      renderApiMusic: async (req) => ({
        bytes: mp3Bytes,
        suggestedExt: ".mp3",
        providerNote: `music/${req.model.id}`,
      }),
    });
    await service.init();

    // Configure OpenAI (primary), Fal (ready backup), and ElevenLabs (music), leaving Replicate unready.
    await service.saveConfig({
      defaultImageModel: "gpt-image-2",
      fallbackImageModels: ["replicate/flux-2-dev", "fal/flux-2-pro"],
      defaultMusicModel: "elevenlabs/music-v1",
      providers: {
        openai: { apiKey: "oa-key" },
        fal: { apiKey: "fal-key" },
        elevenlabs: { apiKey: "el-key" },
      },
    });

    const imageTask = await service.generate({
      agentId: "agent-1",
      prompt: "minimal ceramic vase",
    });
    const doneImage = await service.waitForTask(imageTask.taskId, 5_000);
    expect(doneImage.status).toBe("done");
    // Should skip unready replicate/flux-2-dev and succeed on fal/flux-2-pro.
    expect(triedModels).toEqual(["gpt-image-2", "fal/flux-2-pro"]);
    expect(doneImage.model).toBe("fal/flux-2-pro");
    expect(doneImage.provider).toBe("fal");
    expect(doneImage.providerNote).toContain("自动回退自");
    expect(doneImage.progress?.some((p) => p.includes("切换至备选模型"))).toBe(true);

    const musicTask = await service.generate({
      agentId: "agent-1",
      surface: "music",
      prompt: "calm piano intro",
      length: 30,
    });
    const doneMusic = await service.waitForTask(musicTask.taskId, 5_000);
    expect(doneMusic.status).toBe("done");
    expect(doneMusic.surface).toBe("music");
    expect(doneMusic.file?.mime).toBe("audio/mpeg");
    const musicPath = doneMusic.file?.path ?? "";
    expect(musicPath).not.toBe("");
    expect(writtenFiles.get(musicPath)?.equals(mp3Bytes)).toBe(true);
  });

  it("blocks SSRF media download URLs targeting loopback, private LAN, metadata, or non-HTTP protocols", () => {
    expect(assertSafeMediaDownloadUrl("https://cdn.example.com/out.png").hostname).toBe(
      "cdn.example.com",
    );
    for (const blocked of [
      "http://127.0.0.1:8080/secret",
      "http://localhost:5173/api/internal",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://192.168.1.10/admin",
      "http://10.0.0.5/internal",
      "http://[::1]:3000/secret",
      "http://[fe80::1]/link-local",
      "file:///etc/passwd",
      "https://user:pass@cdn.example.com/a.png",
    ]) {
      expect(() => assertSafeMediaDownloadUrl(blocked)).toThrow();
    }
  });

  it("strips accidentally pasted endpoint suffixes from relay Base URLs across providers", async () => {
    const requestedUrls: string[] = [];
    const tinyPngB64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=";
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("/v1beta/models/")) {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { mimeType: "image/png", data: tinyPngB64 } }] } },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  images: [{ image_url: { url: `data:image/png;base64,${tinyPngB64}` } }],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ data: [{ b64_json: tinyPngB64 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const nanoModel = DESIGNPOD_IMAGE_MODELS.find((m) => m.provider === "nanobanana")!;
    await renderApiImage({
      model: nanoModel,
      credentials: {
        apiKey: "test-key",
        baseUrl: `https://relay.example.com/gemini/v1beta/models/${nanoModel.id}:generateContent`,
      },
      prompt: "test",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    expect(requestedUrls.at(-1)).toBe(
      `https://relay.example.com/gemini/v1beta/models/${encodeURIComponent(nanoModel.id)}:generateContent`,
    );

    const openrouterModel = DESIGNPOD_IMAGE_MODELS.find((m) => m.provider === "openrouter")!;
    await renderApiImage({
      model: openrouterModel,
      credentials: {
        apiKey: "test-key",
        baseUrl: "https://relay.example.com/api/v1/chat/completions/",
      },
      prompt: "test",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    expect(requestedUrls.at(-1)).toBe("https://relay.example.com/api/v1/chat/completions");

    const arkModel = DESIGNPOD_IMAGE_MODELS.find((m) => m.provider === "volcengine")!;
    await renderApiImage({
      model: arkModel,
      credentials: {
        apiKey: "test-key",
        baseUrl: "https://ark.example.com/api/v3/images/generations/",
      },
      prompt: "test",
      referenceImages: [],
      fetchImpl: mockFetch,
    });
    expect(requestedUrls.at(-1)).toBe("https://ark.example.com/api/v3/images/generations");

    expect(
      normalizeMediaBaseUrl(
        "https://api.minimax.io/v1/image_generation/",
        "https://api.minimax.io",
        [/\/v1\/image_generation$/i, /\/v1$/i],
      ),
    ).toBe("https://api.minimax.io");
  });

  it("blocks SSRF in downloadBinary and strips auth headers on cross-origin downloads", async () => {
    const seenHeaders: Array<Record<string, string> | undefined> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      seenHeaders.push(init?.headers as Record<string, string> | undefined);
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    };

    await expect(
      downloadBinary(mockFetch, "http://169.254.169.254/latest/meta-data/", "test-dl"),
    ).rejects.toThrow(/non-public host/i);

    await downloadBinary(
      mockFetch,
      "https://cdn.other-host.example/video.mp4",
      "test-dl",
      { authorization: "Bearer secret-key", "x-goog-api-key": "goog-key", accept: "*/*" },
      5_000,
      "en",
      "https://api.provider.example/v1",
    );
    expect(seenHeaders[0]).toEqual({ accept: "*/*" });

    expect(
      headersForSameOrigin(
        "https://api.provider.example/v1/videos/1/content",
        "https://api.provider.example/v1",
        { authorization: "Bearer secret-key" },
      ),
    ).toEqual({ authorization: "Bearer secret-key" });
  });

  it("blocks IPv6-mapped/NAT64/6to4 SSRF, redirect hops to metadata, and fails closed on missing origin", async () => {
    for (const bypass of [
      "http://[::ffff:169.254.169.254]/latest/meta-data/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:10.0.0.1]/",
      "http://[64:ff9b::169.254.169.254]/",
      "http://[2002:7f00:0001::]/",
      "http://metadata.goog/",
      "http://service.internal/",
    ]) {
      expect(() => assertSafeMediaDownloadUrl(bypass)).toThrow(/non-public host/i);
    }

    // Fail-closed when trustedBaseUrl is omitted, and strips x-key / xi-api-key
    expect(
      headersForSameOrigin("https://cdn.example.com/a.mp4", undefined, {
        authorization: "Bearer secret",
        "x-key": "bfl-secret",
        "xi-api-key": "eleven-secret",
        accept: "*/*",
      }),
    ).toEqual({ accept: "*/*" });

    const redirectFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });
    await expect(
      safeFetchMedia(redirectFetch, "https://public.example.com/redirect"),
    ).rejects.toThrow(/non-public host/i);
  });
});
