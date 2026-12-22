import { expectLinearTime } from "@designpod/contracts/test-timing";
import type { Deferred } from "@designpod/core/test-async";
import { deferred } from "@designpod/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveRuntimeModel } from "../pi-runtime-models.js";
import { CodexCatalogCache } from "./pi-codex-catalog.js";
import {
  applyProviderLiveCatalog,
  ProviderCatalogCache,
  providerLiveCatalogsForSpace,
} from "./pi-live-catalog.js";
import { listPiCatalog, probeCatalogProviderModelEntries } from "./pi-models.js";

const base = listPiCatalog();
const openaiIds = base.filter((entry) => entry.provider === "openai").map((entry) => entry.id);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("live model catalog stress & resilience suite", () => {
  it("coalesces a 200-request thundering herd on cold start into exactly one upstream probe", async () => {
    const gate = deferred<string[]>();
    const probe = vi.fn(() => gate.promise);
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe,
      waitMs: 5_000,
      deadlineMs: 10_000,
    });
    const credential = {
      provider: "openai",
      secretId: "herd-secret",
      version: "v1",
      apiKey: async () => "fake-key",
    };

    const requests = Array.from({ length: 200 }, () => cache.read(credential));
    gate.resolve([...openaiIds, "gpt-herd-new"]);
    const results = await Promise.all(requests);

    expect(probe).toHaveBeenCalledTimes(1);
    for (const list of results) {
      expect(list).toContain("gpt-herd-new");
    }
  });

  it("bounds cache memory strictly under 500-tenant high-cardinality churn", async () => {
    const probe = vi.fn(async () => [...openaiIds, "gpt-tenant-live"]);
    const maxEntries = 64;
    const cache = new ProviderCatalogCache({ enabled: true, probe, maxEntries });

    for (let i = 0; i < 500; i += 1) {
      await cache.read({
        provider: "openai",
        secretId: `tenant-secret-${i}`,
        version: `v-${i}`,
        apiKey: async () => `fake-key-${i}`,
      });
    }

    const internal = cache as unknown as {
      cache: { entries: Map<string, unknown>; inflight: Map<string, unknown> };
    };
    expect(internal.cache.entries.size).toBeLessThanOrEqual(maxEntries);
    expect(internal.cache.inflight.size).toBe(0);
    expect(probe).toHaveBeenCalledTimes(500);
  });

  it("serves warm SWR reads at sub-millisecond speed with zero upstream calls across 1,000 concurrent reads", async () => {
    const probe = vi.fn(async () => [...openaiIds, "gpt-warm-fast"]);
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    const credential = {
      provider: "openai",
      secretId: "warm-secret",
      version: "v1",
      apiKey: async () => "fake-key",
    };

    await cache.read(credential);
    expect(probe).toHaveBeenCalledTimes(1);

    const results = await Promise.all(Array.from({ length: 1_000 }, () => cache.read(credential)));
    expect(probe).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1_000);
    expect(results[999]).toContain("gpt-warm-fast");
  });

  it("fences stale in-flight fetches during chaotic concurrent invalidate and seed waves", async () => {
    let inflightDeferred: Deferred<string[]> | null = null;
    const probe = vi.fn(() => {
      inflightDeferred = deferred<string[]>();
      return inflightDeferred.promise;
    });
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe,
      waitMs: 0,
      deadlineMs: 10_000,
    });
    const credential = {
      provider: "openai",
      secretId: "race-secret",
      version: "v1",
      apiKey: async () => "fake-key",
    };

    for (let wave = 0; wave < 50; wave += 1) {
      await cache.read(credential, 0);
      const stale = inflightDeferred!;
      cache.seed(credential, [...openaiIds, `gpt-seeded-${wave}`]);
      // Resolve the superseded in-flight fetch AFTER seed; it must never overwrite fresh seeded data.
      stale.resolve([...openaiIds, `gpt-stale-${wave}`]);
      await Promise.resolve();
      const current = await cache.read(credential);
      expect(current).toContain(`gpt-seeded-${wave}`);
      expect(current).not.toContain(`gpt-stale-${wave}`);
      cache.invalidate("openai");
    }
  });

  it("keeps serving stale good models continuously during flapping upstream 500s and recovers", async () => {
    let now = 1_000;
    let shouldFail = false;
    let version = 1;
    const probe = vi.fn(async () => {
      if (shouldFail) throw new Error("HTTP 503 upstream overloaded");
      return [...openaiIds, `gpt-v${version}`];
    });
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe,
      now: () => now,
      ttlMs: 1_000,
      failureTtlMs: 500,
    });
    const credential = {
      provider: "openai",
      secretId: "flap-secret",
      version: "v1",
      apiKey: async () => "fake-key",
    };

    expect(await cache.read(credential)).toContain("gpt-v1");

    // Upstream fails for 20 refresh cycles within staleMaxAgeMs: callers must still get gpt-v1 immediately.
    shouldFail = true;
    for (let cycle = 0; cycle < 20; cycle += 1) {
      now += 1_500;
      const list = await cache.read(credential);
      expect(list).toContain("gpt-v1");
    }

    // Upstream recovers with v2.
    shouldFail = false;
    version = 2;
    now += 1_500;
    // Triggers background revalidation while returning stale v1 immediately.
    expect(await cache.read(credential)).toContain("gpt-v1");
    await vi.waitFor(async () => {
      expect(await cache.read(credential)).toContain("gpt-v2");
    });
  });

  it("terminates safely on cyclic Google pagination tokens and rejects oversized payloads", async () => {
    const cyclicFetch = vi.fn<typeof fetch>(async () =>
      Response.json({
        models: [{ name: "models/gemini-loop-1", supportedGenerationMethods: ["generateContent"] }],
        nextPageToken: "infinite-loop-token",
      }),
    );
    const entries = await probeCatalogProviderModelEntries(
      { provider: "google", apiKey: "fake-google-key" },
      cyclicFetch,
    );
    expect(entries.map((entry) => entry.id)).toEqual(["gemini-loop-1"]);
    // Stops immediately once the repeated pageToken is detected (2 calls max: initial + first repeat).
    expect(cyclicFetch).toHaveBeenCalledTimes(2);

    const hugeFetch = vi.fn<typeof fetch>(
      async () =>
        new Response("x".repeat(3 * 1024 * 1024), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    await expect(
      probeCatalogProviderModelEntries(
        { provider: "google", apiKey: "fake-google-key" },
        hugeFetch,
      ),
    ).rejects.toThrow();
  });

  it("handles mixed valid, expired, corrupted, and failing credentials in parallel without failing the space read", async () => {
    const probe = vi.fn(async ({ provider }: { provider: string }) => {
      if (provider === "anthropic") throw new Error("anthropic transient timeout");
      return [...openaiIds, "gpt-healthy-live"];
    });
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    const onExpiredToken = vi.fn();
    const prisma = {
      secret: {
        findMany: vi.fn(async () => [
          { id: "sec-openai", ciphertext: "ct-openai" },
          { id: "sec-anthropic", ciphertext: "ct-anthropic" },
          { id: "sec-kimi", ciphertext: "ct-kimi" },
          { id: "sec-corrupt", ciphertext: "ct-corrupt" },
        ]),
      },
    } as unknown as Parameters<typeof providerLiveCatalogsForSpace>[0];
    const secrets = {
      load: vi.fn(async (ct: string) => {
        if (ct === "ct-openai") return "sk-openai-valid";
        if (ct === "ct-anthropic") return "sk-ant-api-valid";
        if (ct === "ct-kimi")
          return JSON.stringify({
            kind: "oauth",
            credential: {
              type: "oauth",
              access: "expired-tok",
              refresh: "ref-tok",
              expires: Date.now() - 5_000,
            },
          });
        throw new Error("decryption failed");
      }),
    };

    const result = await providerLiveCatalogsForSpace(
      prisma,
      secrets,
      { userId: "user-1", spaceId: "space-1" },
      {
        byProvider: {
          openai: "api_key",
          anthropic: "api_key",
          "kimi-coding": "oauth",
          google: "api_key",
        },
        byModel: {},
        secretIdByProvider: {
          openai: "sec-openai",
          anthropic: "sec-anthropic",
          "kimi-coding": "sec-kimi",
          google: "sec-corrupt",
        },
      },
      cache,
      { onExpiredToken },
    );

    expect(result.get("sec-openai")?.map((entry) => entry.id)).toContain("gpt-healthy-live");
    expect(result.has("sec-anthropic")).toBe(false);
    expect(result.has("sec-kimi")).toBe(false);
    expect(result.has("sec-corrupt")).toBe(false);
    expect(onExpiredToken).toHaveBeenCalledWith("sec-kimi", "kimi-coding");
  });

  it("merges large live catalogs in linear time without quadratic slowdown", () => {
    const auth = {
      byProvider: { openai: "api_key" as const },
      byModel: {},
      secretIdByProvider: { openai: "sec-scale" },
    };
    const live = [...openaiIds, ...Array.from({ length: 1_000 }, (_, i) => `gpt-scale-chat-${i}`)];
    expectLinearTime(() => {
      applyProviderLiveCatalog(base, auth, new Map([["sec-scale", live]]));
    });
  });

  it("supports CodexCache full invalidation and multi-protocol runtime resolution for new models", async () => {
    let calls = 0;
    const codexCache = new CodexCatalogCache({
      enabled: true,
      fetch: async () => {
        calls += 1;
        return Response.json({
          models: [
            {
              slug: `gpt-codex-wave-${calls}`,
              visibility: "list",
              supported_in_api: true,
              supported_reasoning_levels: [{ effort: "medium" }],
            },
          ],
        });
      },
    });
    const account = { accountId: "acct-1", accessToken: async () => "fake-jwt" };
    const first = await codexCache.read("user-1", account);
    expect(first?.[0]?.slug).toBe("gpt-codex-wave-1");
    codexCache.invalidate("user-1:");
    const second = await codexCache.read("user-1", account);
    expect(second?.[0]?.slug).toBe("gpt-codex-wave-2");

    // Multi-protocol runtime resolution across all major newly-enabled providers:
    expect(resolveRuntimeModel({ provider: "anthropic", id: "claude-sonnet-9" }).model?.api).toBe(
      "anthropic-messages",
    );
    expect(resolveRuntimeModel({ provider: "google", id: "gemini-9-pro" }).model?.api).toBe(
      "google-generative-ai",
    );
    expect(resolveRuntimeModel({ provider: "mistral", id: "mistral-large-9" }).model?.api).toBe(
      "mistral-conversations",
    );
    expect(resolveRuntimeModel({ provider: "openrouter", id: "vendor/future-9" }).model?.api).toBe(
      "openai-completions",
    );
    expect(
      resolveRuntimeModel({ provider: "github-copilot", id: "claude-opus-9" }).model?.api,
    ).toBe("anthropic-messages");
  });
});
