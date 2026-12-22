import { createHash } from "node:crypto";
import type { SecretStore } from "@designpod/adapter-kit";
import type { ModelSettings, ThinkingLevel } from "@designpod/contracts";
import { canonicalPiProviderId, MediaModelRoleSchema } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { ListedModelDetails } from "../../../models/endpoints/listed-model-details.js";
import { parseModelSecret } from "../../../models/model-secret.js";
import type { ModelCredentialAuthKind } from "./pi-catalog-availability.js";
import { LiveCatalogCache, liveModelCatalogEnabled } from "./pi-live-cache.js";
import { isChatModelId, liveModelSibling, withModelCapabilities } from "./pi-live-model.js";
import type { CatalogProviderProbeInput, LiveCatalogModel, PiCatalogEntry } from "./pi-models.js";
import {
  catalogModelLabel,
  catalogProviderProbeBaseUrl,
  isRecommendedCatalogModel,
  listPiCatalog,
  probeCatalogProviderModelEntries,
} from "./pi-models.js";
import { CHATGPT_OAUTH_PROVIDER, loadProviderOAuth } from "./pi-oauth.js";

/** Credential governing each provider/model slot, shared with the run selection path. */
export type CatalogSpaceAuth = {
  byProvider: Partial<Record<string, ModelCredentialAuthKind>>;
  byModel: Partial<
    Record<string, Partial<Record<string, ModelCredentialAuthKind | "disconnected">>>
  >;
  secretIdByProvider?: Partial<Record<string, string>>;
  secretIdByModel?: Partial<Record<string, Partial<Record<string, string>>>>;
};

/** Shared overlay primitive: keep registry order and append additions within their provider. */
export function overlayLiveCatalog(
  base: readonly PiCatalogEntry[],
  candidates: readonly PiCatalogEntry[],
  resolve: (entry: PiCatalogEntry) => PiCatalogEntry | undefined,
  additions: readonly PiCatalogEntry[] = [],
): PiCatalogEntry[] {
  const present = new Set(base);
  const out: PiCatalogEntry[] = [];
  const lastIndex = new Map(candidates.map((entry, index) => [entry.provider, index]));
  candidates.forEach((entry, index) => {
    const resolved = resolve(entry);
    if (resolved) out.push(resolved);
    else if (present.has(entry)) out.push(entry);
    if (lastIndex.get(entry.provider) === index) {
      out.push(
        ...additions
          .filter((addition) => addition.provider === entry.provider)
          .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })),
      );
    }
  });
  return out;
}

export function trustedProviderModels(provider: string, ids: readonly string[]): boolean {
  const bundled = listPiCatalog().filter((entry) => entry.provider === provider);
  const live = new Set(ids);
  return (
    live.size > 0 &&
    bundled.filter((entry) => live.has(entry.id)).length >= Math.ceil(bundled.length / 4)
  );
}

const siblingModels = builtinModels();

export function liveCatalogEntry(
  provider: string,
  id: string,
  settings: ModelSettings = {},
  liveLabel?: string,
): PiCatalogEntry | undefined {
  provider = canonicalPiProviderId(provider);
  const entry = listPiCatalog().find((entry) => entry.provider === provider);
  const sibling = liveModelSibling(siblingModels, provider, id);
  if (!entry || !sibling) return undefined;
  const model = withModelCapabilities(sibling, {
    acceptsImages: settings.images,
    reasoning: settings.reasoning,
  });
  const contextWindow = settings.contextWindow ?? model.contextWindow;
  const maxTokens = settings.maxTokens ?? model.maxTokens;
  const effectiveReasoning = model.reasoning;
  return {
    ...entry,
    id,
    recommended: isRecommendedCatalogModel(provider, id),
    label: catalogModelLabel(id, liveLabel),
    live: true,
    reasoning: effectiveReasoning,
    // Only a model set to think gets levels, borrowed from its closest listed sibling.
    thinkingLevels: effectiveReasoning
      ? (getSupportedThinkingLevels(model) as ThinkingLevel[])
      : ["off"],
    images: model.input.includes("image"),
    contextWindow,
    maxTokens,
  };
}

function normalizeLiveCatalogItems(
  items: readonly (string | LiveCatalogModel)[],
): LiveCatalogModel[] {
  const seen = new Set<string>();
  const out: LiveCatalogModel[] = [];
  for (const item of items) {
    const entry: LiveCatalogModel = typeof item === "string" ? { id: item } : item;
    if (!entry.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}

function isLiveProbedAuthKind(
  provider: string,
  kind: ModelCredentialAuthKind | "disconnected" | undefined,
): boolean {
  return kind === "api_key" || (kind === "oauth" && provider !== CHATGPT_OAUTH_PROVIDER);
}

/** Credential slots, including per-model overrides, use the same selection as execution. */
export function applyProviderLiveCatalog(
  base: readonly PiCatalogEntry[],
  auth: CatalogSpaceAuth,
  live: ReadonlyMap<string, readonly (string | LiveCatalogModel)[]>,
  selected: ReadonlySet<string> = new Set(),
): PiCatalogEntry[] {
  const trusted = new Map<string, Map<string, LiveCatalogModel> | undefined>();
  const effective = (provider: string, id: string) => {
    const override = auth.byModel[provider]?.[id];
    const kind = override ?? auth.byProvider[provider];
    const secret =
      override === undefined
        ? auth.secretIdByProvider?.[provider]
        : auth.secretIdByModel?.[provider]?.[id];
    const rawItems = isLiveProbedAuthKind(provider, kind) && secret ? live.get(secret) : undefined;
    if (!rawItems || !secret) return undefined;
    const key = `${provider}:${secret}`;
    if (!trusted.has(key)) {
      const normalized = normalizeLiveCatalogItems(rawItems);
      const ids = normalized.map((item) => item.id);
      trusted.set(
        key,
        trustedProviderModels(provider, ids)
          ? new Map(normalized.map((item) => [item.id, item]))
          : undefined,
      );
    }
    return trusted.get(key);
  };
  const additions: PiCatalogEntry[] = [];
  for (const provider of new Set(base.map((entry) => entry.provider))) {
    if (!catalogProviderProbeBaseUrl(provider)) continue;
    const candidates = new Map<string, LiveCatalogModel>();
    for (const raw of live.get(auth.secretIdByProvider?.[provider] ?? "") ?? []) {
      const item = typeof raw === "string" ? { id: raw } : raw;
      if (!candidates.has(item.id)) candidates.set(item.id, item);
    }
    for (const secret of Object.values(auth.secretIdByModel?.[provider] ?? {})) {
      for (const raw of live.get(secret ?? "") ?? []) {
        const item = typeof raw === "string" ? { id: raw } : raw;
        if (!candidates.has(item.id)) candidates.set(item.id, item);
      }
    }
    for (const choice of selected) {
      if (choice.startsWith(`${provider}:`)) {
        const id = choice.slice(provider.length + 1);
        if (!candidates.has(id)) candidates.set(id, { id });
      }
    }
    for (const [id, item] of candidates) {
      const liveMap = effective(provider, id);
      if (
        (!liveMap?.has(id) && !selected.has(`${provider}:${id}`)) ||
        base.some((entry) => entry.provider === provider && entry.id === id) ||
        !isChatModelId(id)
      )
        continue;
      if (!liveMap) continue;
      const liveItem = liveMap.get(id) ?? item;
      const settings: ModelSettings = liveItem.details ? { ...liveItem.details } : {};
      const entry = liveCatalogEntry(provider, id, settings, liveItem.label);
      if (entry) additions.push(entry);
    }
  }
  // Explicitly filter retired entries before the overlay; absence otherwise means fallback.
  const retained = base.filter((entry) => {
    if (!entry.catalogProbe) return true;
    const ids = effective(entry.provider, entry.id);
    return !ids || ids.has(entry.id) || selected.has(`${entry.provider}:${entry.id}`);
  });
  return overlayLiveCatalog(retained, retained, (entry) => entry, additions);
}

export type ProviderCatalogAuth = {
  authKind: "api_key" | "oauth";
  apiKey?: string;
  headers?: Record<string, string>;
  baseUrl?: string;
};

export type ProviderCatalogCredential = {
  provider: string;
  secretId: string;
  version: string;
  /** Legacy API-key-only loader; prefer `resolveAuth` when supporting OAuth + API key. */
  apiKey?: () => Promise<string | undefined>;
  /** Returns `"expired"` when an OAuth bearer expired so the cache skips without negative-caching. */
  resolveAuth?: () => Promise<ProviderCatalogAuth | "expired" | undefined>;
};

export type ProviderCatalogProbeFn = (
  input: CatalogProviderProbeInput,
  fetchImpl?: typeof fetch,
  signal?: AbortSignal,
) => Promise<readonly (string | LiveCatalogModel)[]>;

function definedHeaders(
  raw: Record<string, string | null | undefined> | undefined,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1].trim().length > 0,
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Passive SWR catalog cache (4h TTL) shared by API-key and OAuth credentials. No raw secret enters cache identity. */
export class ProviderCatalogCache {
  private readonly cache: LiveCatalogCache<LiveCatalogModel>;
  private readonly probe: ProviderCatalogProbeFn;
  private readonly enabledOverride: boolean | undefined;
  get enabled(): boolean {
    return this.enabledOverride ?? liveModelCatalogEnabled();
  }
  constructor(
    options: {
      enabled?: boolean;
      probe?: ProviderCatalogProbeFn;
      now?: () => number;
      ttlMs?: number;
      failureTtlMs?: number;
      waitMs?: number;
      deadlineMs?: number;
      maxEntries?: number;
    } = {},
  ) {
    this.enabledOverride = options.enabled;
    this.probe = options.probe ?? probeCatalogProviderModelEntries;
    this.cache = new LiveCatalogCache({
      now: options.now,
      ttlMs: options.ttlMs ?? 4 * 60 * 60_000,
      failureTtlMs: options.failureTtlMs ?? 10 * 60_000,
      waitMs: options.waitMs ?? 1_500,
      deadlineMs: options.deadlineMs ?? 5_000,
      staleMaxAgeMs: 24 * 60 * 60_000,
      maxEntries: options.maxEntries ?? 256,
    });
  }
  invalidate(provider?: string): void {
    this.cache.invalidate(provider ? `${canonicalPiProviderId(provider)}:` : "");
  }
  private cacheKey(
    credential: Pick<ProviderCatalogCredential, "provider" | "secretId" | "version">,
  ): string {
    return `${canonicalPiProviderId(credential.provider)}:${credential.secretId}:${credential.version}`;
  }
  /** Peek metadata stored alongside the last `read()` without triggering a fetch. */
  peekEntries(
    credential: Pick<ProviderCatalogCredential, "provider" | "secretId" | "version">,
  ): LiveCatalogModel[] | undefined {
    return this.cache.peek(this.cacheKey(credential));
  }
  /** Seed freshly probed models directly (e.g. after `testConnection`) so the next list read is immediate. */
  seed(
    credential: Pick<ProviderCatalogCredential, "provider" | "secretId" | "version">,
    entries: readonly (string | LiveCatalogModel)[],
  ): void {
    const provider = canonicalPiProviderId(credential.provider);
    if (!this.enabled || !catalogProviderProbeBaseUrl(provider)) return;
    const normalized = normalizeLiveCatalogItems(entries);
    if (
      !trustedProviderModels(
        provider,
        normalized.map((item) => item.id),
      )
    )
      return;
    this.cache.set(this.cacheKey(credential), normalized);
  }
  async read(
    credential: ProviderCatalogCredential,
    waitMs?: number,
  ): Promise<string[] | undefined> {
    const provider = canonicalPiProviderId(credential.provider);
    if (!this.enabled || !catalogProviderProbeBaseUrl(provider)) return undefined;
    const entries = await this.cache.read(
      this.cacheKey(credential),
      async (signal) => {
        const resolved: ProviderCatalogAuth | "expired" | undefined = credential.resolveAuth
          ? await credential.resolveAuth()
          : await credential
              .apiKey?.()
              .then((key): ProviderCatalogAuth | undefined =>
                key ? { authKind: "api_key", apiKey: key } : undefined,
              );
        if (resolved === "expired") return { attempted: false };
        if (!resolved || (!resolved.apiKey && !resolved.headers) || signal.aborted) {
          return { attempted: true, models: undefined };
        }
        const probeInput: CatalogProviderProbeInput = {
          provider,
          ...(resolved.apiKey !== undefined ? { apiKey: resolved.apiKey } : {}),
          ...(resolved.headers !== undefined ? { headers: resolved.headers } : {}),
          ...(resolved.baseUrl !== undefined ? { baseUrl: resolved.baseUrl } : {}),
          ...(resolved.authKind === "oauth" ? { authKind: "oauth" } : {}),
        };
        const raw = await this.probe(probeInput, undefined, signal);
        const normalized = normalizeLiveCatalogItems(raw);
        return {
          attempted: true,
          models: trustedProviderModels(
            provider,
            normalized.map((item) => item.id),
          )
            ? normalized
            : undefined,
        };
      },
      waitMs,
    );
    return entries?.map((entry) => entry.id);
  }
  async readEntries(
    credential: ProviderCatalogCredential,
    waitMs?: number,
  ): Promise<LiveCatalogModel[] | undefined> {
    const ids = await this.read(credential, waitMs);
    if (!ids) return undefined;
    const byId = new Map((this.peekEntries(credential) ?? []).map((entry) => [entry.id, entry]));
    return ids.map((id) => byId.get(id) ?? { id });
  }
}

export async function providerLiveCatalogsForSpace(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  scope: { userId: string; spaceId: string },
  auth: CatalogSpaceAuth,
  cache: ProviderCatalogCache,
  opts?: { onExpiredToken?: (secretId: string, provider: string) => void; waitMs?: number },
): Promise<Map<string, LiveCatalogModel[]>> {
  if (!cache.enabled) return new Map();
  const slots = new Map<string, string>();
  for (const provider of Object.keys(auth.byProvider)) {
    if (
      isLiveProbedAuthKind(provider, auth.byProvider[provider]) &&
      catalogProviderProbeBaseUrl(provider)
    ) {
      const id = auth.secretIdByProvider?.[provider];
      if (id) slots.set(id, provider);
    }
  }
  for (const [provider, models] of Object.entries(auth.byModel)) {
    if (!catalogProviderProbeBaseUrl(provider)) continue;
    for (const [model, kind] of Object.entries(models ?? {})) {
      const id = auth.secretIdByModel?.[provider]?.[model];
      if (isLiveProbedAuthKind(provider, kind) && id) slots.set(id, provider);
    }
  }
  const out = new Map<string, LiveCatalogModel[]>();
  if (!slots.size) return out;
  const rows = await prisma.secret.findMany({
    where: { id: { in: [...slots.keys()] }, userId: scope.userId, spaceId: null },
    select: { id: true, ciphertext: true },
  });
  await Promise.all(
    rows.map(async (row) => {
      const provider = slots.get(row.id);
      if (!provider) return;
      const entries = await readSecretCatalogEntries(cache, secrets, provider, row, opts);
      if (entries) out.set(row.id, entries);
    }),
  );
  return out;
}

export const providerCatalogCache = new ProviderCatalogCache();

export function secretCatalogVersion(ciphertext: string): string {
  return createHash("sha256").update(ciphertext).digest("hex");
}

function secretCatalogCredential(
  secrets: Pick<SecretStore, "load">,
  provider: string,
  row: { id: string; ciphertext: string },
  opts?: { onExpiredToken?: (secretId: string, provider: string) => void },
): ProviderCatalogCredential {
  return {
    provider,
    secretId: row.id,
    version: secretCatalogVersion(row.ciphertext),
    resolveAuth: async () => {
      const secret = parseModelSecret(await secrets.load(row.ciphertext, row.id));
      if (secret.kind === "api_key") {
        return secret.key.trim() ? { authKind: "api_key", apiKey: secret.key } : undefined;
      }
      if (secret.kind === "oauth") {
        if (secret.reconnectRequired || provider === CHATGPT_OAUTH_PROVIDER) return undefined;
        if (secret.credential.expires > 0 && secret.credential.expires <= Date.now()) {
          opts?.onExpiredToken?.(row.id, provider);
          return "expired";
        }
        const oauth = loadProviderOAuth(provider);
        if (!oauth) return undefined;
        const resolved = await oauth.toAuth(secret.credential);
        const headers = definedHeaders(resolved.headers);
        return {
          authKind: "oauth",
          ...(typeof resolved.apiKey === "string" && resolved.apiKey.trim()
            ? { apiKey: resolved.apiKey }
            : {}),
          ...(headers ? { headers } : {}),
          ...(typeof resolved.baseUrl === "string" && resolved.baseUrl.trim()
            ? { baseUrl: resolved.baseUrl }
            : {}),
        };
      }
      return undefined;
    },
  };
}

/** Cache identity is the secret id plus a ciphertext hash; the secret is decrypted only to probe. */
function readSecretCatalogEntries(
  cache: ProviderCatalogCache,
  secrets: Pick<SecretStore, "load">,
  provider: string,
  row: { id: string; ciphertext: string },
  opts?: { onExpiredToken?: (secretId: string, provider: string) => void; waitMs?: number },
): Promise<LiveCatalogModel[] | undefined> {
  return cache.readEntries(secretCatalogCredential(secrets, provider, row, opts), opts?.waitMs);
}

function readSecretCatalog(
  cache: ProviderCatalogCache,
  secrets: Pick<SecretStore, "load">,
  provider: string,
  row: { id: string; ciphertext: string },
): Promise<string[] | undefined> {
  return cache.read(secretCatalogCredential(secrets, provider, row));
}

/** Extract merged details map from a live catalog map for runtime/UI inspection. */
export function liveCatalogDetailsForModel(
  live: ReadonlyMap<string, readonly LiveCatalogModel[]>,
  secretId: string | undefined,
  modelId: string,
): ListedModelDetails | undefined {
  if (!secretId) return undefined;
  return live.get(secretId)?.find((item) => item.id === modelId)?.details;
}

/**
 * Rows one request reads again for every model it checks: each connection's secret and the
 * account's saved choices. Make one per request; never keep it across requests.
 */
export type CatalogReads = Map<string, Promise<unknown>>;

export function readOnce<T>(
  reads: CatalogReads | undefined,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  if (!reads) return read();
  let value = reads.get(key) as Promise<T> | undefined;
  if (!value) {
    value = read();
    reads.set(key, value);
  }
  return value;
}

/** Validation reads the exact credential chosen for the user/model, through the listing cache. */
export async function providerLiveListsModel(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  provider: string,
  modelId: string,
  cache = providerCatalogCache,
  reads?: CatalogReads,
): Promise<boolean> {
  provider = canonicalPiProviderId(provider);
  if (
    !cache.enabled ||
    !catalogProviderProbeBaseUrl(provider) ||
    !liveCatalogEntry(provider, modelId)
  )
    return false;
  const row = await readOnce(reads, `secret:${userId}:${secretId}`, () =>
    prisma.secret.findFirst({
      where: { id: secretId, userId, spaceId: null },
      select: { id: true, ciphertext: true },
    }),
  );
  if (!row) return false;
  const ids = await readSecretCatalog(cache, secrets, provider, row);
  if (!ids) return false;
  if (ids.includes(modelId)) return true;
  const selections = await readOnce(reads, `selections:${userId}`, () =>
    savedCatalogSelections(prisma, userId),
  );
  return selections.has(`${provider}:${modelId}`);
}

/** Saved selections, the account's and every Space's, survive retirement filtering. */
export async function savedCatalogSelections(
  prisma: PrismaClient,
  userId: string,
): Promise<Set<string>> {
  const [credentials, bots, routines, accountRoles, spaceRoles, settings] = await Promise.all([
    // A concurrent disconnect can remove preferences while Prisma loads the relation.
    prisma.userModelCredential.findMany({
      where: { userId },
      select: { provider: true, userPreferences: { select: { modelId: true } } },
    }),
    prisma.bot.findMany({ where: { userId }, select: { modelProvider: true, modelId: true } }),
    prisma.routine.findMany({ where: { userId }, select: { modelProvider: true, modelId: true } }),
    // Image and video choices are not chat models.
    prisma.userModelRoleChoice.findMany({
      where: { userId, role: { notIn: MediaModelRoleSchema.options } },
      select: { provider: true, modelId: true },
    }),
    // A Space's own models count only while it overrides the account's.
    prisma.spaceModelRoleChoice.findMany({
      where: {
        userId,
        role: { notIn: MediaModelRoleSchema.options },
        spaceMember: { settingOverrides: { some: { setting: "models" } } },
      },
      select: { provider: true, modelId: true },
    }),
    prisma.deploymentSettings.findFirst({
      select: { defaultModelProvider: true, defaultModelId: true },
    }),
  ]);
  return new Set([
    ...credentials.flatMap(({ provider, userPreferences }) =>
      userPreferences.flatMap(({ modelId }) =>
        modelId ? [`${canonicalPiProviderId(provider)}:${modelId}`] : [],
      ),
    ),
    ...bots.map(
      (p) => `${p.modelProvider ? canonicalPiProviderId(p.modelProvider) : ""}:${p.modelId}`,
    ),
    ...routines.map(
      (p) => `${p.modelProvider ? canonicalPiProviderId(p.modelProvider) : ""}:${p.modelId}`,
    ),
    ...[...accountRoles, ...spaceRoles].map(
      (p) => `${canonicalPiProviderId(p.provider)}:${p.modelId}`,
    ),
    ...(settings ? [`${settings.defaultModelProvider}:${settings.defaultModelId}`] : []),
  ]);
}
