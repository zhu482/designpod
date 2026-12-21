import type { VoiceProvider } from "@designpod/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { createLoomSpeechBridge } from "./loom-speech-bridge.js";

function makeMockDeps(options: {
  voiceRows?: Array<{
    id: string;
    provider: string;
    secretId: string;
    voiceId: string;
    speechModel: string | null;
    isDefault: boolean;
  }>;
  modelRows?: Array<{
    id: string;
    userId: string;
    provider: string;
    secretId: string;
  }>;
  secretsById?: Record<string, string>;
  synthesizeImpl?: (
    providerId: string,
    req: { text: string; voiceId: string; model?: string },
  ) => Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    mimeType: string;
  }>;
}) {
  const voiceRows = options.voiceRows ?? [];
  const modelRows = options.modelRows ?? [];
  const secretsById = options.secretsById ?? {};
  const calls: Array<{ providerId: string; voiceId: string; model?: string }> = [];

  const prisma = {
    userVoiceCredential: {
      findMany: vi.fn(async () => voiceRows),
    },
    userModelCredential: {
      findMany: vi.fn(async () => modelRows),
    },
    secret: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
        const val = secretsById[where.id];
        return val !== undefined ? { id: where.id, ciphertext: Buffer.from(val, "utf8") } : null;
      }),
    },
  };

  const secrets = {
    load: vi.fn(async (cipher: Uint8Array) => Buffer.from(cipher).toString("utf8")),
  };

  const createProvider = (providerId: string): VoiceProvider => ({
    describe: () => ({
      id: providerId,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: false, synthesize: true, transcribe: false },
    }),
    verify: async () => ({ ok: true }),
    listVoices: async () => [{ id: "rachel", label: "Rachel" }],
    synthesize: async (req) => {
      calls.push({ providerId, voiceId: req.voiceId, model: req.model });
      if (options.synthesizeImpl) {
        return options.synthesizeImpl(providerId, {
          text: req.text,
          voiceId: req.voiceId,
          model: req.model,
        });
      }
      return { bytes: new Uint8Array(Buffer.from(`audio-${providerId}`)), mimeType: "audio/mpeg" };
    },
  });

  const bridge = createLoomSpeechBridge({
    prisma: prisma as never,
    secrets: secrets as never,
    resolveUserId: () => "user-1",
    createProvider,
  });

  return { bridge, calls };
}

describe("createLoomSpeechBridge", () => {
  it("prefers dedicated voice over account LLM key when auto-routing", async () => {
    const { bridge, calls } = makeMockDeps({
      voiceRows: [
        {
          id: "vc-1",
          provider: "elevenlabs",
          secretId: "sec-el",
          voiceId: "rachel",
          speechModel: "eleven_multilingual_v2",
          isDefault: true,
        },
      ],
      modelRows: [{ id: "mc-1", userId: "user-1", provider: "openai", secretId: "sec-oa" }],
      secretsById: {
        "sec-el": "el-key-12345678",
        "sec-oa": JSON.stringify({ kind: "api_key", key: "sk-openai-12345678" }),
      },
    });

    const cap = await bridge.inspectCapabilities();
    expect(cap.ready).toBe(true);
    expect(cap.provider).toBe("elevenlabs");
    expect(cap.source).toBe("dedicated_voice");
    expect(cap.availableProviders?.map((p) => p.id)).toEqual(["elevenlabs", "openai"]);

    const res = await bridge.synthesize({ text: "Hello world" });
    expect(res.provider).toBe("elevenlabs");
    expect(res.routeReason).toBe("dedicated_voice");
    expect(res.routeSource).toBe("voice");
    expect(calls[0]?.providerId).toBe("elevenlabs");
  });

  it("falls back automatically to account OpenAI key when no dedicated voice exists", async () => {
    const { bridge } = makeMockDeps({
      modelRows: [{ id: "mc-1", userId: "user-1", provider: "openai", secretId: "sec-oa" }],
      secretsById: {
        "sec-oa": JSON.stringify({ kind: "api_key", key: "sk-openai-12345678" }),
      },
    });

    const cap = await bridge.inspectCapabilities();
    expect(cap.ready).toBe(true);
    expect(cap.provider).toBe("openai");
    expect(cap.source).toBe("llm_fallback");

    const res = await bridge.synthesize({ text: "Zero config speech" });
    expect(res.provider).toBe("openai");
    expect(res.routeReason).toBe("llm_fallback");
    expect(res.routeSource).toBe("llm");
  });

  it("locks user-specified LLM provider even when dedicated voice is default", async () => {
    const { bridge, calls } = makeMockDeps({
      voiceRows: [
        {
          id: "vc-1",
          provider: "elevenlabs",
          secretId: "sec-el",
          voiceId: "rachel",
          speechModel: null,
          isDefault: true,
        },
      ],
      modelRows: [{ id: "mc-1", userId: "user-1", provider: "openai", secretId: "sec-oa" }],
      secretsById: {
        "sec-el": "el-key-12345678",
        "sec-oa": JSON.stringify({ kind: "api_key", key: "sk-openai-12345678" }),
      },
    });

    const res = await bridge.synthesize({
      text: "Use OpenAI explicitly",
      requestedModel: "speech:openai",
    });
    expect(res.provider).toBe("openai");
    expect(res.routeReason).toBe("user_specified");
    expect(res.routeSource).toBe("llm");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.providerId).toBe("openai");
  });

  it("fails over from dedicated voice to LLM fallback when auto-routed synthesis throws", async () => {
    const { bridge, calls } = makeMockDeps({
      voiceRows: [
        {
          id: "vc-1",
          provider: "elevenlabs",
          secretId: "sec-el",
          voiceId: "rachel",
          speechModel: null,
          isDefault: true,
        },
      ],
      modelRows: [{ id: "mc-1", userId: "user-1", provider: "openai", secretId: "sec-oa" }],
      secretsById: {
        "sec-el": "el-key-12345678",
        "sec-oa": JSON.stringify({ kind: "api_key", key: "sk-openai-12345678" }),
      },
      synthesizeImpl: async (providerId) => {
        if (providerId === "elevenlabs") {
          throw new Error("Upstream 503");
        }
        return { bytes: new Uint8Array(Buffer.from("openai-fallback")), mimeType: "audio/mpeg" };
      },
    });

    const res = await bridge.synthesize({ text: "Failover test" });
    expect(res.provider).toBe("openai");
    expect(res.routeReason).toBe("fallback_chain");
    expect(res.routeSource).toBe("llm");
    expect(calls.map((c) => c.providerId)).toEqual(["elevenlabs", "openai"]);
  });

  it("does not borrow zeroDataRetention model keys for speech fallback", async () => {
    const { bridge } = makeMockDeps({
      modelRows: [{ id: "mc-1", userId: "user-1", provider: "openai", secretId: "sec-oa" }],
      secretsById: {
        "sec-oa": JSON.stringify({
          kind: "api_key",
          key: "sk-openai-12345678",
          zeroDataRetention: true,
        }),
      },
    });

    const cap = await bridge.inspectCapabilities();
    expect(cap.ready).toBe(false);
    expect(cap.source).toBe("none");
  });

  it("falls back to media-vault Google key when no Voice or LLM DB credentials exist", async () => {
    const { bridge, calls } = makeMockDeps({});
    const resolveMediaApiKey = async (id: string) =>
      id === "google" ? "AIza-media-vault-google-key" : null;

    const cap = await bridge.inspectCapabilities({ resolveMediaApiKey });
    expect(cap.ready).toBe(true);
    expect(cap.provider).toBe("google");
    expect(cap.source).toBe("llm_fallback");
    expect(cap.model).toBe("gemini-2.5-flash-preview-tts");
    expect(cap.defaultVoiceId).toBe("Kore");

    const res = await bridge.synthesize({
      text: "Hello from Gemini TTS",
      resolveMediaApiKey,
    });
    expect(res.provider).toBe("google");
    expect(res.voiceId).toBe("Kore");
    expect(res.routeSource).toBe("llm");
    expect(calls[0]).toMatchObject({
      providerId: "google",
      voiceId: "Kore",
      model: "gemini-2.5-flash-preview-tts",
    });
  });
});
