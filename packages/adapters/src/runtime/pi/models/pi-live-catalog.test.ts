import { DEFAULT_MODEL_CONTEXT_WINDOW } from "@designpod/contracts";
import type { Deferred } from "@designpod/core/test-async";
import { deferred } from "@designpod/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveRuntimeModel } from "../pi-runtime-models.js";
import { CodexCatalogCache } from "./pi-codex-catalog.js";
import { liveModelCatalogEnabled } from "./pi-live-cache.js";
import {
  applyProviderLiveCatalog,
  liveCatalogEntry,
  ProviderCatalogCache,
  providerLiveCatalogsForSpace,
  savedCatalogSelections,
} from "./pi-live-catalog.js";
import { isChatModelId } from "./pi-live-model.js";
import {
  catalogProviderProbeSpec,
  listPiCatalog,
  probeCatalogProviderModelEntries,
} from "./pi-models.js";

const provider = "openai";
const base = listPiCatalog();
const bundled = base.filter((entry) => entry.provider === provider);
const ids = bundled.map((entry) => entry.id);
const added = "gpt-future-chat";
const credential = {
  provider,
  secretId: "secret-test",
  version: "version-1",
  apiKey: async () => "fake-key-never-in-cache-key",
};
const auth = {
  byProvider: { openai: "api_key" as const },
  byModel: {},
  secretIdByProvider: { openai: credential.secretId },
};
const merge = (live: string[], selected = new Set<string>()) =>
  applyProviderLiveCatalog(base, auth, new Map([[credential.secretId, live]]), selected);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("live catalog merge and execution", () => {
  it("keeps saved models when another connection disappears during the catalog read", async () => {
    const prisma = {
      userModelCredential: {
        findMany: vi.fn().mockResolvedValue([
          { provider: "openai", userPreferences: [] },
          {
            provider: "openai",
            userPreferences: [{ modelId: "gpt-saved" }, { modelId: null }],
          },
        ]),
      },
      userModelPreference: {
        findMany: vi.fn().mockResolvedValue([{ modelId: "gpt-detached", credential: undefined }]),
      },
      bot: { findMany: vi.fn().mockResolvedValue([]) },
      routine: { findMany: vi.fn().mockResolvedValue([]) },
      userModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
      spaceModelRoleChoice: { findMany: vi.fn().mockResolvedValue([]) },
      deploymentSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    };

    await expect(
      savedCatalogSelections(
        prisma as unknown as Parameters<typeof savedCatalogSelections>[0],
        "user-test",
      ),
    ).resolves.toEqual(new Set(["openai:gpt-saved"]));
    expect(prisma.userModelCredential.findMany).toHaveBeenCalledWith({
      where: { userId: "user-test" },
      select: { provider: true, userPreferences: { select: { modelId: true } } },
    });
  });

  it("recomputes recommendations for live IDs instead of inheriting a sibling's flag", () => {
    expect(liveCatalogEntry("openai-codex", "gpt-6.1-sol")?.recommended).toBe(true);
    expect(liveCatalogEntry("openai-codex", "gpt-future-chat")?.recommended).toBe(false);
  });

  it("defaults probing on and honors the deployment off switch", () => {
    expect(liveModelCatalogEnabled({})).toBe(true);
    expect(liveModelCatalogEnabled({ DESIGNPOD_LIVE_MODEL_CATALOG: " off " })).toBe(false);
  });

  it.each(["off", "OFF", "false", "False", "0", "no", "NO"])("reads %s as off", (value) => {
    expect(liveModelCatalogEnabled({ DESIGNPOD_LIVE_MODEL_CATALOG: value })).toBe(false);
  });

  it.each(["on", "ON", "true", "1", "yes", "Yes", "", "  "])("reads %j as on", (value) => {
    expect(liveModelCatalogEnabled({ DESIGNPOD_LIVE_MODEL_CATALOG: value })).toBe(true);
  });

  it.each(["disabled", "of", "2", "nope"])("refuses %s, naming the variable", (value) => {
    expect(() => liveModelCatalogEnabled({ DESIGNPOD_LIVE_MODEL_CATALOG: value })).toThrow(
      /DESIGNPOD_LIVE_MODEL_CATALOG/,
    );
  });
  it("skips credential reads and both provider transports when probing is off", async () => {
    vi.stubEnv("DESIGNPOD_LIVE_MODEL_CATALOG", "off");
    const probe = vi.fn();
    const cache = new ProviderCatalogCache({ probe });
    expect(await cache.read(credential)).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    const findMany = vi.fn();
    const load = vi.fn();
    expect(
      await providerLiveCatalogsForSpace(
        { secret: { findMany } } as unknown as Parameters<typeof providerLiveCatalogsForSpace>[0],
        { load },
        { userId: "user-test", spaceId: "space-test" },
        auth,
        cache,
      ),
    ).toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    const fetch = vi.fn();
    const accessToken = vi.fn();
    expect(
      await new CodexCatalogCache({ fetch }).read("user-test", {
        accountId: "account-test",
        accessToken,
      }),
    ).toBeUndefined();
    expect(accessToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps configured OpenRouter limits and defaults ahead of sibling inference", () => {
    vi.stubEnv("PI_DEFAULT_PROVIDER", "openrouter");
    vi.stubEnv("PI_DEFAULT_MODEL", " vendor/future-chat ");
    const configured = resolveRuntimeModel({
      provider: "openrouter",
      id: "vendor/future-chat",
      contextWindow: 32_768,
      maxTokens: 4096,
    }).model;
    expect(configured).toMatchObject({ reasoning: true, contextWindow: 32_768, maxTokens: 4096 });
    const scripted = resolveRuntimeModel({ provider: "scripted", id: "scripted" }).model;
    expect(scripted).toMatchObject({
      id: "vendor/future-chat",
      reasoning: true,
      contextWindow: 16_384,
    });
  });
  it("gives a live-only model the default window instead of an unrelated sibling's", () => {
    const unrelated = resolveRuntimeModel({ provider: "openrouter", id: "vendor/new-chat:free" });
    expect(unrelated.model?.contextWindow).toBe(DEFAULT_MODEL_CONTEXT_WINDOW);
    const sibling = resolveRuntimeModel({ provider: "openai", id: "gpt-4o" }).model!;
    const dated = resolveRuntimeModel({ provider: "openai", id: "gpt-4o-2099-01-01" }).model;
    expect(dated?.contextWindow).toBe(sibling.contextWindow);
  });
  it("keeps bundled metadata, hides retired models, preserves saved models and appends runnable additions", () => {
    const retired = ids[0]!;
    const saved = ids[1]!;
    const live = [...ids.slice(2), added, "text-embedding-future", "gpt-image-future"];
    const merged = merge(live, new Set([`${provider}:${saved}`]));
    expect(merged.some((entry) => entry.provider === provider && entry.id === retired)).toBe(false);
    expect(merged.find((entry) => entry.provider === provider && entry.id === saved)).toBe(
      bundled[1],
    );
    expect(merged.find((entry) => entry.provider === provider && entry.id === ids[2])).toBe(
      bundled[2],
    );
    const entries = merged.filter((entry) => entry.provider === provider);
    expect(entries.at(-1)).toMatchObject({
      id: added,
      providerName: "OpenAI",
      live: true,
      images: false,
      reasoning: false,
    });
    expect(entries.some((entry) => /embedding|gpt-image/.test(entry.id))).toBe(false);
    const result = resolveRuntimeModel({ provider, id: added, apiKey: "fake-key" });
    expect(result.model).toMatchObject({ id: added, provider, input: ["text"], reasoning: false });
    expect(result.model?.api).toMatch(/^openai-(completions|responses)$/);
    expect(result.model?.baseUrl).toBe("https://api.openai.com/v1");
    expect(result.model?.contextWindow).toBeGreaterThan(0);
    expect(result.model?.maxTokens).toBeGreaterThan(0);
  });
  it("keeps a saved live-only model after retirement and preserves unrelated ordering", () => {
    const selected = new Set([`${provider}:${added}`]);
    const merged = merge(ids, selected);
    expect(merged.find((entry) => entry.provider === provider && entry.id === added)).toMatchObject(
      { live: true },
    );
    expect(merged.filter((entry) => entry.provider !== provider)).toEqual(
      base.filter((entry) => entry.provider !== provider),
    );
  });
  it("does not retire or add through a disconnected per-model override", () => {
    const scoped = {
      ...auth,
      byModel: { openai: { [added]: "disconnected" as const, [ids[0]!]: "disconnected" as const } },
    };
    const merged = applyProviderLiveCatalog(
      base,
      scoped,
      new Map([[credential.secretId, [...ids.slice(1), added]]]),
    );
    expect(merged.some((entry) => entry.provider === provider && entry.id === added)).toBe(false);
    expect(merged.find((entry) => entry.provider === provider && entry.id === ids[0])).toBe(
      bundled[0],
    );
  });
  it("falls back unchanged for missing, empty or implausible lists", () => {
    expect(applyProviderLiveCatalog(base, auth, new Map())).toEqual(base);
    expect(merge([])).toEqual(base);
    expect(merge([ids[0]!, added])).toEqual(base);
  });
  it("overlays OAuth for non-Codex providers while leaving disconnected or other credentials untouched", () => {
    const oauthMerged = applyProviderLiveCatalog(
      base,
      { ...auth, byProvider: { openai: "oauth" } },
      new Map([[credential.secretId, [...ids, added]]]),
    );
    expect(oauthMerged.some((entry) => entry.provider === provider && entry.id === added)).toBe(
      true,
    );
    expect(
      applyProviderLiveCatalog(
        base,
        { ...auth, byProvider: { openai: "disconnected" as unknown as "api_key" } },
        new Map([[credential.secretId, [...ids, added]]]),
      ),
    ).toEqual(base);
    expect(
      applyProviderLiveCatalog(base, auth, new Map([["other-secret", [...ids, added]]])),
    ).toEqual(base);
  });
  it.each([
    "text-embedding-3",
    "tts-1",
    "tts_1",
    "whisper-1",
    "transcribe",
    "gpt-audio",
    "gpt-realtime",
    "dall-e-3",
    "gpt-image-1",
    "moderation-latest",
    "rerank-3",
    "vendor/flux-dev",
    "imagen-4",
    "gemini-nano-banana-2.1",
    "text-to-speech",
    "sora-2",
    "veo-3",
    "gemini-2.5-flash-image",
    "grok-2-image-1212",
    "mistral-ocr-latest",
    "davinci-002",
    "babbage-002",
    "gpt-3.5-turbo-instruct",
    "computer-use-preview",
  ])("filters non-chat id %s", (id) => expect(isChatModelId(id)).toBe(false));
  it.each([
    "gpt-future-chat",
    "vendor/llama-new",
    "deepseek-chat",
    "o9",
    "Mistral-7B-Instruct-v0.3",
    "grok-2-vision-1212",
  ])("allows chat id %s", (id) => expect(isChatModelId(id)).toBe(true));
});

describe("provider catalog cache", () => {
  it("never loads or probes credentials for an unpinned provider", async () => {
    const probe = vi.fn(async () => ids);
    const apiKey = vi.fn(async () => "fake-key");
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    expect(
      await cache.read({ ...credential, provider: "openai-compatible", apiKey }),
    ).toBeUndefined();
    expect(apiKey).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it("dedupes cold reads, caches success, refreshes stale immediately, and never keys by raw key", async () => {
    let now = 0;
    const probe = vi.fn(async () => [...ids, added]);
    const cache = new ProviderCatalogCache({ enabled: true, probe, now: () => now, ttlMs: 100 });
    const [a, b] = await Promise.all([cache.read(credential), cache.read(credential)]);
    expect(a).toEqual(b);
    expect(probe).toHaveBeenCalledTimes(1);
    await cache.read(credential);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(
      [
        ...(cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.keys(),
      ].join(),
    ).not.toContain(await credential.apiKey());
    now = 101;
    expect(await cache.read(credential)).toEqual(a);
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
    cache.invalidate(provider);
    await cache.read(credential);
    expect(probe).toHaveBeenCalledTimes(3);
    await cache.read({ ...credential, version: "version-2" });
    expect(probe).toHaveBeenCalledTimes(4);
  });
  it.each(["failure", "empty", "implausible"])(
    "negative caches %s and retries after its short TTL",
    async (kind) => {
      let now = 0;
      const probe = vi.fn(async () => {
        if (kind === "failure") throw new Error("fake-secret-error");
        return kind === "empty" ? [] : [ids[0]!];
      });
      const cache = new ProviderCatalogCache({
        enabled: true,
        probe,
        now: () => now,
        failureTtlMs: 100,
      });
      expect(await cache.read(credential)).toBeUndefined();
      expect(await cache.read(credential)).toBeUndefined();
      expect(probe).toHaveBeenCalledTimes(1);
      now = 101;
      expect(await cache.read(credential)).toBeUndefined();
      await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
    },
  );
  it("bounds cold latency and cuts off a hung probe; invalidation prevents its result returning", async () => {
    vi.useFakeTimers();
    let finish!: Deferred<string[]>;
    const probe = vi.fn(() => {
      finish = deferred<string[]>();
      return finish.promise;
    });
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe,
      waitMs: 1_500,
      deadlineMs: 5_000,
    });
    const read = cache.read(credential);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await read).toBeUndefined();
    cache.invalidate(provider);
    finish.resolve(ids);
    await vi.advanceTimersByTimeAsync(0);
    expect(
      (cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.size,
    ).toBe(0);
    const second = cache.read(credential);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await second).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it("bounds entries", async () => {
    const cache = new ProviderCatalogCache({
      enabled: true,
      probe: async () => ids,
      maxEntries: 2,
    });
    for (const secretId of ["one", "two", "three"]) await cache.read({ ...credential, secretId });
    expect(
      (cache as unknown as { cache: { entries: Map<string, unknown> } }).cache.entries.size,
    ).toBe(2);
  });

  it("seeds freshly probed models directly into the cache without another fetch", async () => {
    const probe = vi.fn(async () => ids);
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    cache.seed(credential, [...ids, added]);
    await expect(cache.read(credential)).resolves.toEqual([...ids, added]);
    expect(probe).not.toHaveBeenCalled();
  });

  it("probes Anthropic paginated /v1/models for API keys and OAuth and runs newly listed models", async () => {
    expect(catalogProviderProbeSpec("anthropic")).toEqual({
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
    });
    const apiKeyFetch = vi.fn<typeof fetch>(async (url) => {
      const href = String(url);
      if (!href.includes("after_id=")) {
        return Response.json({
          data: [
            {
              id: "claude-sonnet-6",
              display_name: "Claude Sonnet 6",
              max_input_tokens: 400_000,
              max_tokens: 64_000,
              capabilities: { image_input: { supported: true }, thinking: { supported: true } },
            },
          ],
          has_more: true,
          last_id: "claude-sonnet-6",
        });
      }
      return Response.json({
        data: [{ id: "claude-haiku-6", display_name: "Claude Haiku 6" }],
        has_more: false,
      });
    });

    const entries = await probeCatalogProviderModelEntries(
      { provider: "anthropic", apiKey: "sk-ant-api-fixture" },
      apiKeyFetch,
    );
    expect(entries).toEqual([
      {
        id: "claude-sonnet-6",
        label: "Claude Sonnet 6",
        details: { contextWindow: 400_000, maxTokens: 64_000, images: true, reasoning: true },
      },
      { id: "claude-haiku-6", label: "Claude Haiku 6" },
    ]);
    expect(apiKeyFetch).toHaveBeenCalledTimes(2);
    expect(new Headers(apiKeyFetch.mock.calls[0]?.[1]?.headers).get("x-api-key")).toBe(
      "sk-ant-api-fixture",
    );

    const oauthFetch = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ id: "claude-opus-6" }], has_more: false }),
    );
    const oauthEntries = await probeCatalogProviderModelEntries(
      { provider: "anthropic", apiKey: "sk-ant-oat-fixture", authKind: "oauth" },
      oauthFetch,
    );
    expect(oauthEntries.map((entry) => entry.id)).toEqual(["claude-opus-6"]);
    const oauthHeaders = new Headers(oauthFetch.mock.calls[0]?.[1]?.headers);
    expect(oauthHeaders.get("authorization")).toBe("Bearer sk-ant-oat-fixture");
    expect(oauthHeaders.get("anthropic-beta")).toBe("oauth-2025-04-20");
    expect(oauthHeaders.get("x-api-key")).toBeNull();

    const runtime = resolveRuntimeModel({
      provider: "anthropic",
      id: "claude-sonnet-6",
      apiKey: "sk-ant-api-fixture",
    });
    expect(runtime.model).toMatchObject({
      provider: "anthropic",
      id: "claude-sonnet-6",
      api: "anthropic-messages",
      baseUrl: "https://api.anthropic.com",
    });
  });

  it("probes Google Gemini /v1beta/models with pagination, filters non-chat models, and resolves runtime", async () => {
    const googleFetch = vi.fn<typeof fetch>(async (url) => {
      const parsed = new URL(String(url));
      if (!parsed.searchParams.get("pageToken")) {
        return Response.json({
          models: [
            {
              name: "models/gemini-5-pro",
              displayName: "Gemini 5 Pro",
              inputTokenLimit: 2_000_000,
              outputTokenLimit: 65_536,
              thinking: true,
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/text-embedding-004",
              supportedGenerationMethods: ["embedContent"],
            },
          ],
          nextPageToken: "page-2",
        });
      }
      return Response.json({
        models: [
          {
            name: "models/gemini-5-flash",
            displayName: "Gemini 5 Flash",
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      });
    });

    const entries = await probeCatalogProviderModelEntries(
      { provider: "google", apiKey: "google-fixture-key" },
      googleFetch,
    );
    expect(entries).toEqual([
      {
        id: "gemini-5-pro",
        label: "Gemini 5 Pro",
        details: { contextWindow: 2_000_000, maxTokens: 65_536, reasoning: true },
      },
      { id: "gemini-5-flash", label: "Gemini 5 Flash" },
    ]);
    expect(new Headers(googleFetch.mock.calls[0]?.[1]?.headers).get("x-goog-api-key")).toBe(
      "google-fixture-key",
    );

    const runtime = resolveRuntimeModel({
      provider: "google",
      id: "gemini-5-pro",
      apiKey: "google-fixture-key",
    });
    expect(runtime.model).toMatchObject({
      provider: "google",
      id: "gemini-5-pro",
      api: "google-generative-ai",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    });
  });

  it("probes OAuth credentials for non-Codex providers and kicks detached refresh on expired bearer", async () => {
    const kimiIds = base
      .filter((entry) => entry.provider === "kimi-coding")
      .map((entry) => entry.id);
    const probe = vi.fn(async () => [...kimiIds, "kimi-k9-live"]);
    const cache = new ProviderCatalogCache({ enabled: true, probe });
    const onExpiredToken = vi.fn();
    const validOAuth = JSON.stringify({
      kind: "oauth",
      credential: {
        type: "oauth",
        access: "kimi-live-token",
        refresh: "kimi-refresh",
        expires: Date.now() + 3_600_000,
      },
    });
    const expiredOAuth = JSON.stringify({
      kind: "oauth",
      credential: {
        type: "oauth",
        access: "kimi-expired-token",
        refresh: "kimi-refresh",
        expires: Date.now() - 10_000,
      },
    });
    const prisma = {
      secret: {
        findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({
            id,
            ciphertext: id === "sec-valid" ? "ct-valid" : "ct-expired",
          })),
        ),
      },
    } as unknown as Parameters<typeof providerLiveCatalogsForSpace>[0];
    const secrets = {
      load: vi.fn(async (ct: string) => (ct === "ct-valid" ? validOAuth : expiredOAuth)),
    };

    const validResult = await providerLiveCatalogsForSpace(
      prisma,
      secrets,
      { userId: "user-1", spaceId: "space-1" },
      {
        byProvider: { "kimi-coding": "oauth" },
        byModel: {},
        secretIdByProvider: { "kimi-coding": "sec-valid" },
      },
      cache,
      { onExpiredToken },
    );
    expect(validResult.get("sec-valid")?.map((entry) => entry.id)).toContain("kimi-k9-live");
    expect(probe).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "kimi-coding",
        authKind: "oauth",
        headers: { Authorization: "Bearer kimi-live-token" },
      }),
      undefined,
      expect.any(AbortSignal),
    );

    const kimiFetch = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ id: "kimi-k9-live" }] }),
    );
    const kimiProbed = await probeCatalogProviderModelEntries(
      {
        provider: "kimi-coding",
        authKind: "oauth",
        headers: { Authorization: "Bearer kimi-live-token" },
      },
      kimiFetch,
    );
    expect(kimiProbed.map((entry) => entry.id)).toEqual(["kimi-k9-live"]);
    expect(new Headers(kimiFetch.mock.calls[0]?.[1]?.headers).get("authorization")).toBe(
      "Bearer kimi-live-token",
    );

    const expiredResult = await providerLiveCatalogsForSpace(
      prisma,
      secrets,
      { userId: "user-1", spaceId: "space-1" },
      {
        byProvider: { "kimi-coding": "oauth" },
        byModel: {},
        secretIdByProvider: { "kimi-coding": "sec-expired" },
      },
      cache,
      { onExpiredToken },
    );
    expect(expiredResult.size).toBe(0);
    expect(onExpiredToken).toHaveBeenCalledWith("sec-expired", "kimi-coding");
  });
});
