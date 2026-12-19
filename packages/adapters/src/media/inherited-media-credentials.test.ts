import { describe, expect, it, vi } from "vitest";
import { resolveInheritedMediaCredentials } from "./inherited-media-credentials.js";

describe("resolveInheritedMediaCredentials", () => {
  it("inherits media credentials from direct providers, aliases, and openai-compatible baseUrls", async () => {
    const rows = [
      { id: "cred-1", userId: "u1", provider: "openai-compatible", secretId: "s-volc" },
      { id: "cred-2", userId: "u1", provider: "openai-compatible", secretId: "s-dash" },
      { id: "cred-3", userId: "u1", provider: "openai-compatible", secretId: "s-sf" },
      { id: "cred-4", userId: "u1", provider: "doubao", secretId: "s-doubao" },
      { id: "cred-5", userId: "u1", provider: "google-ai", secretId: "s-google" },
      { id: "cred-6", userId: "u1", provider: "openai-compatible", secretId: "s-unknown" },
    ];

    const secretsById: Record<string, string> = {
      "s-volc": JSON.stringify({
        kind: "openai_compatible",
        apiKey: "volc-key",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      }),
      "s-dash": JSON.stringify({
        kind: "openai_compatible",
        apiKey: "dash-key",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      }),
      "s-sf": JSON.stringify({
        kind: "openai_compatible",
        apiKey: "sf-key",
        baseUrl: "https://api.siliconflow.cn/v1",
      }),
      "s-doubao": JSON.stringify({ kind: "api_key", key: "older-volc-key" }),
      "s-google": JSON.stringify({ kind: "api_key", key: "google-key" }),
      "s-unknown": JSON.stringify({
        kind: "openai_compatible",
        apiKey: "custom-key",
        baseUrl: "https://my-private-gateway.example.com/v1",
      }),
    };

    const prisma = {
      userModelCredential: {
        findMany: vi.fn(async () => rows),
      },
      secret: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
          secretsById[where.id] ? { id: where.id, ciphertext: `enc:${where.id}` } : null,
        ),
      },
    };
    const secretStore = {
      load: vi.fn(async (_ciphertext: string, id: string) => secretsById[id] ?? null),
    };

    const inherited = await resolveInheritedMediaCredentials(
      prisma as never,
      secretStore as never,
      undefined,
      "u1",
    );

    expect(inherited.volcengine).toEqual({
      apiKey: "volc-key",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    });
    expect(inherited.dashscope).toEqual({
      apiKey: "dash-key",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    });
    expect(inherited.siliconflow).toEqual({
      apiKey: "sf-key",
      baseUrl: "https://api.siliconflow.cn/v1",
    });
    expect(inherited.nanobanana).toEqual({ apiKey: "google-key" });
  });

  it("refuses to query credentials when neither userId nor tenant context is present", async () => {
    const findMany = vi.fn(async () => [
      { id: "cred-other", userId: "u-other", provider: "google", secretId: "s-other" },
    ]);
    const prisma = {
      userModelCredential: { findMany },
      secret: { findFirst: vi.fn(async () => null) },
    };
    const secretStore = { load: vi.fn(async () => null) };

    const inherited = await resolveInheritedMediaCredentials(
      prisma as never,
      secretStore as never,
      undefined,
      undefined,
    );

    expect(inherited).toEqual({});
    expect(findMany).not.toHaveBeenCalled();
  });
});
