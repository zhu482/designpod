import { AsyncLocalStorage } from "node:async_hooks";
import { readFile, stat } from "node:fs/promises";
import {
  isCustomMediaProviderId,
  isDynamicCustomMediaProviderId,
  type LoomDynamicCustomMediaProviderId,
  type LoomMediaCliStatus,
  type LoomMediaConfigSaveInput,
  type LoomMediaConfigSnapshot,
  type LoomMediaProviderConfigView,
  type LoomMediaProviderHealth,
  type LoomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import { isDynamicRecord, isMissingFileError, writeFileAtomically } from "../fs-utils.js";
import type { LoomEngineHost } from "../host.js";
import { findLoomMediaProvider, DESIGNPOD_MEDIA_PROVIDERS } from "./models.js";
import { loomMediaRuntimeDefaults } from "./runtime.js";

export interface LoomMediaSecretCipher {
  readonly canPersist: () => boolean;
  readonly encrypt: (value: string) => Buffer;
  readonly decrypt: (value: Buffer) => string;
}

interface StoredProviderRecord {
  label?: string;
  encryptedApiKey?: string;
  encryptedSecretKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface StoredCustomMediaProviderEntry {
  readonly id: LoomMediaProviderId;
  readonly label?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
}

interface StoredMediaConfigFile {
  version: 1;
  defaultImageModel?: string;
  defaultVideoModel?: string;
  defaultMusicModel?: string;
  fallbackImageModels?: string[];
  fallbackVideoModels?: string[];
  fallbackMusicModels?: string[];
  providers: Record<string, StoredProviderRecord>;
}

function sanitizeModelList(raw: unknown, max = 8, excludeModel?: string): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleanExclude = excludeModel?.trim();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === cleanExclude || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export interface ExternalMediaProviderCredential {
  readonly apiKey: string;
  readonly baseUrl?: string | undefined;
}

export interface ResolvedProviderCredentials {
  readonly provider: LoomMediaProviderId;
  readonly apiKey?: string | undefined;
  readonly secretKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly source: "vault" | "env" | "cli" | "none";
}

const ENV_KEY_CANDIDATES: Readonly<Partial<Record<LoomMediaProviderId, readonly string[]>>> = {
  fal: ["DESIGNPOD_FAL_API_KEY", "FAL_KEY"],
  replicate: ["DESIGNPOD_REPLICATE_API_TOKEN", "REPLICATE_API_TOKEN"],
  openrouter: ["DESIGNPOD_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"],
  volcengine: ["DESIGNPOD_VOLCENGINE_API_KEY", "ARK_API_KEY", "VOLCENGINE_API_KEY"],
  nanobanana: ["DESIGNPOD_NANOBANANA_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
  openai: ["DESIGNPOD_OPENAI_API_KEY", "OPENAI_API_KEY", "AZURE_API_KEY", "AZURE_OPENAI_API_KEY"],
  grok: ["DESIGNPOD_GROK_API_KEY", "XAI_API_KEY"],
  minimax: ["DESIGNPOD_MINIMAX_API_KEY", "MINIMAX_API_KEY"],
  kling: ["DESIGNPOD_KLING_ACCESS_KEY", "KLING_ACCESS_KEY"],
  dashscope: ["DESIGNPOD_DASHSCOPE_API_KEY", "DASHSCOPE_API_KEY"],
  siliconflow: ["DESIGNPOD_SILICONFLOW_API_KEY", "SILICONFLOW_API_KEY"],
  bfl: ["DESIGNPOD_BFL_API_KEY", "BFL_API_KEY"],
  ideogram: ["DESIGNPOD_IDEOGRAM_API_KEY", "IDEOGRAM_API_KEY"],
  recraft: ["DESIGNPOD_RECRAFT_API_KEY", "RECRAFT_API_KEY"],
  runway: ["DESIGNPOD_RUNWAY_API_KEY", "RUNWAYML_API_SECRET", "RUNWAY_API_KEY"],
  luma: ["DESIGNPOD_LUMA_API_KEY", "LUMAAI_API_KEY", "LUMA_API_KEY"],
  vidu: ["DESIGNPOD_VIDU_API_KEY", "VIDU_API_KEY"],
  elevenlabs: ["DESIGNPOD_ELEVENLABS_API_KEY", "ELEVENLABS_API_KEY"],
  midjourney: ["DESIGNPOD_MIDJOURNEY_API_KEY", "MIDJOURNEY_API_KEY"],
  suno: ["DESIGNPOD_SUNO_API_KEY", "SUNO_API_KEY"],
  "custom-image": ["DESIGNPOD_CUSTOM_IMAGE_API_KEY", "CUSTOM_IMAGE_API_KEY"],
  "custom-video": ["DESIGNPOD_CUSTOM_VIDEO_API_KEY", "CUSTOM_VIDEO_API_KEY"],
  "custom-music": ["DESIGNPOD_CUSTOM_MUSIC_API_KEY", "CUSTOM_MUSIC_API_KEY"],
};

const ENV_SECRET_KEY_CANDIDATES: Readonly<Partial<Record<LoomMediaProviderId, readonly string[]>>> =
  {
    kling: ["DESIGNPOD_KLING_SECRET_KEY", "KLING_SECRET_KEY"],
  };

const ENV_BASE_URL_CANDIDATES: Readonly<Partial<Record<LoomMediaProviderId, readonly string[]>>> = {
  nanobanana: ["DESIGNPOD_NANOBANANA_BASE_URL", "GOOGLE_GEMINI_BASE_URL", "GEMINI_BASE_URL"],
  openai: ["DESIGNPOD_OPENAI_BASE_URL", "OPENAI_BASE_URL"],
  volcengine: ["DESIGNPOD_VOLCENGINE_BASE_URL", "ARK_BASE_URL"],
  openrouter: ["DESIGNPOD_OPENROUTER_BASE_URL", "OPENROUTER_BASE_URL"],
  grok: ["DESIGNPOD_GROK_BASE_URL", "XAI_BASE_URL"],
};

function resolveEnvBaseUrl(
  names: readonly string[] | undefined,
  env: NodeJS.ProcessEnv,
): string | undefined {
  if (!names) return undefined;
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function resolveEnvFromCandidates(
  names: readonly string[] | undefined,
  env: NodeJS.ProcessEnv,
  rememberSecret: (secret: string) => void,
): string | undefined {
  if (!names) return undefined;
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) {
      rememberSecret(value);
      return value;
    }
  }
  return undefined;
}

export class LoomMediaConfigStore {
  readonly #filePath: string;
  readonly #cipher: LoomMediaSecretCipher;
  readonly #rememberSecret: (secret: string) => void;
  #lockQueue: Promise<void> = Promise.resolve();
  #loaded = false;
  #lastLoadedMtimeMs: number | null = null;
  #data: StoredMediaConfigFile = { version: 1, providers: {} };
  #decryptedKeys = new Map<string, string>();
  #decryptedSecretKeys = new Map<string, string>();
  #externalCredentials = new Map<LoomMediaProviderId, ExternalMediaProviderCredential>();
  readonly #requestExternalCredentials = new AsyncLocalStorage<
    ReadonlyMap<LoomMediaProviderId, ExternalMediaProviderCredential>
  >();

  constructor(
    filePath: string,
    cipher: LoomMediaSecretCipher,
    host?: Pick<LoomEngineHost, "registerSecretValue">,
  ) {
    this.#filePath = filePath;
    this.#cipher = cipher;
    const register =
      host?.registerSecretValue ?? loomMediaRuntimeDefaults().host?.registerSecretValue;
    this.#rememberSecret = register ?? (() => undefined);
  }

  #withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#lockQueue.then(fn, fn);
    this.#lockQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async load(): Promise<void> {
    await this.#withLock(() => this.#loadUnlocked());
  }

  async #loadUnlocked(): Promise<void> {
    this.#decryptedKeys.clear();
    this.#decryptedSecretKeys.clear();
    try {
      const raw = await readFile(this.#filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (isDynamicRecord(parsed) && parsed.version === 1 && isDynamicRecord(parsed.providers)) {
        const providers: Record<string, StoredProviderRecord> = {};
        for (const [providerId, entry] of Object.entries(parsed.providers)) {
          if (!isDynamicRecord(entry)) continue;
          const cleanEntry: StoredProviderRecord = {};
          if (typeof entry.label === "string" && entry.label.trim()) {
            cleanEntry.label = entry.label.trim();
          }
          if (typeof entry.encryptedApiKey === "string")
            cleanEntry.encryptedApiKey = entry.encryptedApiKey;
          if (typeof entry.encryptedSecretKey === "string")
            cleanEntry.encryptedSecretKey = entry.encryptedSecretKey;
          if (typeof entry.baseUrl === "string") cleanEntry.baseUrl = entry.baseUrl;
          if (typeof entry.model === "string") cleanEntry.model = entry.model;
          providers[providerId] = cleanEntry;
        }
        const fallbackImageModels = sanitizeModelList(
          parsed.fallbackImageModels,
          8,
          typeof parsed.defaultImageModel === "string" ? parsed.defaultImageModel : undefined,
        );
        const fallbackVideoModels = sanitizeModelList(
          parsed.fallbackVideoModels,
          8,
          typeof parsed.defaultVideoModel === "string" ? parsed.defaultVideoModel : undefined,
        );
        const fallbackMusicModels = sanitizeModelList(
          parsed.fallbackMusicModels,
          8,
          typeof parsed.defaultMusicModel === "string" ? parsed.defaultMusicModel : undefined,
        );
        this.#data = {
          version: 1,
          ...(typeof parsed.defaultImageModel === "string" && parsed.defaultImageModel.trim()
            ? { defaultImageModel: parsed.defaultImageModel.trim() }
            : {}),
          ...(typeof parsed.defaultVideoModel === "string" && parsed.defaultVideoModel.trim()
            ? { defaultVideoModel: parsed.defaultVideoModel.trim() }
            : {}),
          ...(typeof parsed.defaultMusicModel === "string" && parsed.defaultMusicModel.trim()
            ? { defaultMusicModel: parsed.defaultMusicModel.trim() }
            : {}),
          ...(fallbackImageModels.length > 0 ? { fallbackImageModels } : {}),
          ...(fallbackVideoModels.length > 0 ? { fallbackVideoModels } : {}),
          ...(fallbackMusicModels.length > 0 ? { fallbackMusicModels } : {}),
          providers,
        };
        for (const [providerId, entry] of Object.entries(this.#data.providers)) {
          if (typeof entry?.encryptedApiKey === "string" && entry.encryptedApiKey.trim()) {
            try {
              const plain = this.#cipher.decrypt(Buffer.from(entry.encryptedApiKey, "base64"));
              if (plain.trim()) {
                const secret = plain.trim();
                this.#rememberSecret(secret);
                this.#decryptedKeys.set(providerId, secret);
              }
            } catch {
              // Keep the encrypted envelope intact if OS keychain temporarily declines decryption.
            }
          }
          if (typeof entry?.encryptedSecretKey === "string" && entry.encryptedSecretKey.trim()) {
            try {
              const plain = this.#cipher.decrypt(Buffer.from(entry.encryptedSecretKey, "base64"));
              if (plain.trim()) {
                const secret = plain.trim();
                this.#rememberSecret(secret);
                this.#decryptedSecretKeys.set(providerId, secret);
              }
            } catch {
              // Keep encrypted secret intact if keychain temporarily declines decryption.
            }
          }
        }
      } else {
        this.#data = { version: 1, providers: {} };
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        this.#data = { version: 1, providers: {} };
      }
    }
    this.#lastLoadedMtimeMs = await stat(this.#filePath)
      .then((info) => info.mtimeMs)
      .catch(() => null);
    this.#loaded = true;
  }

  async ensureLoaded(): Promise<void> {
    if (!this.#loaded) {
      await this.load();
      return;
    }
    const currentMtimeMs = await stat(this.#filePath)
      .then((info) => info.mtimeMs)
      .catch(() => null);
    if (currentMtimeMs !== this.#lastLoadedMtimeMs) {
      await this.load();
    }
  }

  setExternalCredentials(
    credentials: Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>>,
  ): void {
    this.#externalCredentials.clear();
    for (const [provider, entry] of Object.entries(credentials)) {
      if (!entry?.apiKey?.trim()) continue;
      const cleanKey = entry.apiKey.trim();
      this.#rememberSecret(cleanKey);
      this.#externalCredentials.set(provider as LoomMediaProviderId, {
        apiKey: cleanKey,
        ...(entry.baseUrl?.trim() ? { baseUrl: entry.baseUrl.trim() } : {}),
      });
    }
  }

  runWithExternalCredentials<T>(
    credentials: Partial<Record<LoomMediaProviderId, ExternalMediaProviderCredential>>,
    fn: () => T,
  ): T {
    const scoped = new Map<LoomMediaProviderId, ExternalMediaProviderCredential>();
    for (const [provider, entry] of Object.entries(credentials)) {
      if (!entry?.apiKey?.trim()) continue;
      const cleanKey = entry.apiKey.trim();
      this.#rememberSecret(cleanKey);
      scoped.set(provider as LoomMediaProviderId, {
        apiKey: cleanKey,
        ...(entry.baseUrl?.trim() ? { baseUrl: entry.baseUrl.trim() } : {}),
      });
    }
    return this.#requestExternalCredentials.run(scoped, fn);
  }

  resolveCredentials(
    provider: LoomMediaProviderId,
    env: NodeJS.ProcessEnv = process.env,
  ): ResolvedProviderCredentials {
    const spec = findLoomMediaProvider(provider);
    if (spec?.transport === "cli") {
      return { provider, source: "cli" };
    }
    const stored = this.#data.providers[provider];
    const vaultKey = this.#decryptedKeys.get(provider);
    const scopedExternal = this.#requestExternalCredentials.getStore();
    const external = vaultKey
      ? undefined
      : scopedExternal !== undefined
        ? scopedExternal.get(provider)
        : this.#externalCredentials.get(provider);
    const envKey =
      vaultKey || external?.apiKey
        ? undefined
        : resolveEnvFromCandidates(ENV_KEY_CANDIDATES[provider], env, this.#rememberSecret);
    const apiKey = vaultKey ?? external?.apiKey ?? envKey;
    const vaultSecret = this.#decryptedSecretKeys.get(provider);
    const envSecret = vaultSecret
      ? undefined
      : resolveEnvFromCandidates(ENV_SECRET_KEY_CANDIDATES[provider], env, this.#rememberSecret);
    const secretKey = vaultSecret ?? envSecret;
    const hasUiCredentials = Boolean(vaultKey || external?.apiKey);
    const envBaseUrl =
      stored?.baseUrl?.trim() || external?.baseUrl || hasUiCredentials
        ? undefined
        : resolveEnvBaseUrl(ENV_BASE_URL_CANDIDATES[provider], env);
    const baseUrl =
      stored?.baseUrl?.trim() || external?.baseUrl || envBaseUrl || spec?.defaultBaseUrl;
    const model = stored?.model?.trim() || undefined;
    const source =
      vaultKey || vaultSecret || external?.apiKey ? "vault" : envKey || envSecret ? "env" : "none";
    return {
      provider,
      ...(apiKey ? { apiKey } : {}),
      ...(secretKey ? { secretKey } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      ...(model ? { model } : {}),
      source,
    };
  }

  getProviderLabel(provider: LoomMediaProviderId): string | undefined {
    const label = this.#data.providers[provider]?.label?.trim();
    return label || undefined;
  }

  listDynamicCustomProviders(): readonly StoredCustomMediaProviderEntry[] {
    const out: StoredCustomMediaProviderEntry[] = [];
    for (const [providerId, entry] of Object.entries(this.#data.providers)) {
      if (!isDynamicCustomMediaProviderId(providerId)) continue;
      out.push({
        id: providerId as LoomDynamicCustomMediaProviderId,
        ...(entry.label?.trim() ? { label: entry.label.trim() } : {}),
        ...(entry.baseUrl?.trim() ? { baseUrl: entry.baseUrl.trim() } : {}),
        ...(entry.model?.trim() ? { model: entry.model.trim() } : {}),
      });
    }
    return out;
  }

  getDefaultImageModel(): string | undefined {
    return this.#data.defaultImageModel;
  }

  getDefaultVideoModel(): string | undefined {
    return this.#data.defaultVideoModel;
  }

  getDefaultMusicModel(): string | undefined {
    return this.#data.defaultMusicModel;
  }

  getFallbackImageModels(): readonly string[] {
    return this.#data.fallbackImageModels ?? [];
  }

  getFallbackVideoModels(): readonly string[] {
    return this.#data.fallbackVideoModels ?? [];
  }

  getFallbackMusicModels(): readonly string[] {
    return this.#data.fallbackMusicModels ?? [];
  }

  getSnapshot(
    cliStatus: { codex: LoomMediaCliStatus; grok: LoomMediaCliStatus },
    env: NodeJS.ProcessEnv = process.env,
    getProviderHealth?: (provider: LoomMediaProviderId) => LoomMediaProviderHealth | undefined,
  ): LoomMediaConfigSnapshot {
    const providers: Record<string, LoomMediaProviderConfigView> = {};
    const buildApiProviderView = (
      providerId: LoomMediaProviderId,
      authMode?: "cli" | "api_key" | "ak_sk",
    ): LoomMediaProviderConfigView => {
      const health = getProviderHealth?.(providerId);
      const resolved = this.resolveCredentials(providerId, env);
      const label = this.getProviderLabel(providerId);
      const isCustom = isCustomMediaProviderId(providerId);
      const hasCustomEndpoint = isCustom && Boolean(resolved.baseUrl && resolved.model);
      const configured =
        authMode === "ak_sk"
          ? Boolean(resolved.apiKey && resolved.secretKey)
          : Boolean(resolved.apiKey) || hasCustomEndpoint;
      return {
        configured,
        source: resolved.source,
        ...(label ? { label } : {}),
        ...(resolved.apiKey ? { maskedKey: maskApiKey(resolved.apiKey) } : {}),
        ...(resolved.secretKey ? { maskedSecretKey: maskApiKey(resolved.secretKey) } : {}),
        ...(resolved.baseUrl ? { baseUrl: resolved.baseUrl } : {}),
        ...(resolved.model ? { model: resolved.model } : {}),
        ...(configured && health ? { health } : {}),
      };
    };

    for (const spec of DESIGNPOD_MEDIA_PROVIDERS) {
      const health = getProviderHealth?.(spec.id);
      if (spec.id === "codex") {
        providers[spec.id] = {
          configured: cliStatus.codex.available,
          source: cliStatus.codex.available ? "cli" : "none",
          cliVersion: cliStatus.codex.version,
          cliMessage: cliStatus.codex.message,
          ...(health ? { health } : {}),
        };
        continue;
      }
      if (spec.id === "grok-cli") {
        providers[spec.id] = {
          configured: cliStatus.grok.available,
          source: cliStatus.grok.available ? "cli" : "none",
          cliVersion: cliStatus.grok.version,
          cliMessage: cliStatus.grok.message,
          ...(health ? { health } : {}),
        };
        continue;
      }
      providers[spec.id] = buildApiProviderView(spec.id, spec.authMode);
    }

    for (const custom of this.listDynamicCustomProviders()) {
      providers[custom.id] = buildApiProviderView(custom.id, "api_key");
    }

    return {
      ...(this.#data.defaultImageModel ? { defaultImageModel: this.#data.defaultImageModel } : {}),
      ...(this.#data.defaultVideoModel ? { defaultVideoModel: this.#data.defaultVideoModel } : {}),
      ...(this.#data.defaultMusicModel ? { defaultMusicModel: this.#data.defaultMusicModel } : {}),
      ...(this.#data.fallbackImageModels?.length
        ? { fallbackImageModels: [...this.#data.fallbackImageModels] }
        : {}),
      ...(this.#data.fallbackVideoModels?.length
        ? { fallbackVideoModels: [...this.#data.fallbackVideoModels] }
        : {}),
      ...(this.#data.fallbackMusicModels?.length
        ? { fallbackMusicModels: [...this.#data.fallbackMusicModels] }
        : {}),
      providers,
      cliStatus,
    };
  }

  async save(
    patch: LoomMediaConfigSaveInput,
    cliStatus: { codex: LoomMediaCliStatus; grok: LoomMediaCliStatus },
    getProviderHealth?: (provider: LoomMediaProviderId) => LoomMediaProviderHealth | undefined,
  ): Promise<LoomMediaConfigSnapshot> {
    await this.ensureLoaded();
    await this.#withLock(() => this.#saveUnlocked(patch));
    return this.getSnapshot(cliStatus, process.env, getProviderHealth);
  }

  async #saveUnlocked(patch: LoomMediaConfigSaveInput): Promise<void> {
    const next: StoredMediaConfigFile = {
      version: 1,
      ...(this.#data.defaultImageModel ? { defaultImageModel: this.#data.defaultImageModel } : {}),
      ...(this.#data.defaultVideoModel ? { defaultVideoModel: this.#data.defaultVideoModel } : {}),
      ...(this.#data.defaultMusicModel ? { defaultMusicModel: this.#data.defaultMusicModel } : {}),
      ...(this.#data.fallbackImageModels?.length
        ? { fallbackImageModels: [...this.#data.fallbackImageModels] }
        : {}),
      ...(this.#data.fallbackVideoModels?.length
        ? { fallbackVideoModels: [...this.#data.fallbackVideoModels] }
        : {}),
      ...(this.#data.fallbackMusicModels?.length
        ? { fallbackMusicModels: [...this.#data.fallbackMusicModels] }
        : {}),
      providers: { ...this.#data.providers },
    };

    if (patch.defaultImageModel === null) {
      delete next.defaultImageModel;
    } else if (typeof patch.defaultImageModel === "string") {
      const trimmed = patch.defaultImageModel.trim();
      if (trimmed) next.defaultImageModel = trimmed;
      else delete next.defaultImageModel;
    }

    if (patch.defaultVideoModel === null) {
      delete next.defaultVideoModel;
    } else if (typeof patch.defaultVideoModel === "string") {
      const trimmed = patch.defaultVideoModel.trim();
      if (trimmed) next.defaultVideoModel = trimmed;
      else delete next.defaultVideoModel;
    }

    if (patch.defaultMusicModel === null) {
      delete next.defaultMusicModel;
    } else if (typeof patch.defaultMusicModel === "string") {
      const trimmed = patch.defaultMusicModel.trim();
      if (trimmed) next.defaultMusicModel = trimmed;
      else delete next.defaultMusicModel;
    }

    if (patch.fallbackImageModels === null) {
      delete next.fallbackImageModels;
    } else if (patch.fallbackImageModels !== undefined) {
      const cleaned = sanitizeModelList(patch.fallbackImageModels, 8, next.defaultImageModel);
      if (cleaned.length > 0) next.fallbackImageModels = cleaned;
      else delete next.fallbackImageModels;
    } else if (next.fallbackImageModels?.length && next.defaultImageModel) {
      const filtered = sanitizeModelList(next.fallbackImageModels, 8, next.defaultImageModel);
      if (filtered.length > 0) next.fallbackImageModels = filtered;
      else delete next.fallbackImageModels;
    }

    if (patch.fallbackVideoModels === null) {
      delete next.fallbackVideoModels;
    } else if (patch.fallbackVideoModels !== undefined) {
      const cleaned = sanitizeModelList(patch.fallbackVideoModels, 8, next.defaultVideoModel);
      if (cleaned.length > 0) next.fallbackVideoModels = cleaned;
      else delete next.fallbackVideoModels;
    } else if (next.fallbackVideoModels?.length && next.defaultVideoModel) {
      const filtered = sanitizeModelList(next.fallbackVideoModels, 8, next.defaultVideoModel);
      if (filtered.length > 0) next.fallbackVideoModels = filtered;
      else delete next.fallbackVideoModels;
    }

    if (patch.fallbackMusicModels === null) {
      delete next.fallbackMusicModels;
    } else if (patch.fallbackMusicModels !== undefined) {
      const cleaned = sanitizeModelList(patch.fallbackMusicModels, 8, next.defaultMusicModel);
      if (cleaned.length > 0) next.fallbackMusicModels = cleaned;
      else delete next.fallbackMusicModels;
    } else if (next.fallbackMusicModels?.length && next.defaultMusicModel) {
      const filtered = sanitizeModelList(next.fallbackMusicModels, 8, next.defaultMusicModel);
      if (filtered.length > 0) next.fallbackMusicModels = filtered;
      else delete next.fallbackMusicModels;
    }

    if (patch.providers) {
      for (const [providerId, entryPatch] of Object.entries(patch.providers)) {
        if (!entryPatch) continue;
        if (entryPatch.delete) {
          delete next.providers[providerId];
          this.#decryptedKeys.delete(providerId);
          this.#decryptedSecretKeys.delete(providerId);
          if (next.defaultImageModel === providerId) delete next.defaultImageModel;
          if (next.defaultVideoModel === providerId) delete next.defaultVideoModel;
          if (next.defaultMusicModel === providerId) delete next.defaultMusicModel;
          if (next.fallbackImageModels?.length) {
            const filtered = next.fallbackImageModels.filter((id) => id !== providerId);
            if (filtered.length > 0) next.fallbackImageModels = filtered;
            else delete next.fallbackImageModels;
          }
          if (next.fallbackVideoModels?.length) {
            const filtered = next.fallbackVideoModels.filter((id) => id !== providerId);
            if (filtered.length > 0) next.fallbackVideoModels = filtered;
            else delete next.fallbackVideoModels;
          }
          if (next.fallbackMusicModels?.length) {
            const filtered = next.fallbackMusicModels.filter((id) => id !== providerId);
            if (filtered.length > 0) next.fallbackMusicModels = filtered;
            else delete next.fallbackMusicModels;
          }
          continue;
        }
        const current = { ...(next.providers[providerId] ?? {}) };
        if (entryPatch.label === null) {
          delete current.label;
        } else if (typeof entryPatch.label === "string") {
          const trimmedLabel = entryPatch.label.trim();
          if (trimmedLabel) current.label = trimmedLabel;
          else delete current.label;
        }
        if (entryPatch.clearKey) {
          delete current.encryptedApiKey;
          this.#decryptedKeys.delete(providerId);
          delete current.encryptedSecretKey;
          this.#decryptedSecretKeys.delete(providerId);
        } else {
          if (typeof entryPatch.apiKey === "string") {
            const trimmedKey = entryPatch.apiKey.trim();
            if (trimmedKey) {
              if (!this.#cipher.canPersist()) {
                throw new Error("系统密钥存储当前不可用，无法加密保存 API Key。");
              }
              this.#rememberSecret(trimmedKey);
              current.encryptedApiKey = this.#cipher.encrypt(trimmedKey).toString("base64");
              this.#decryptedKeys.set(providerId, trimmedKey);
            }
          }
          if (entryPatch.clearSecretKey) {
            delete current.encryptedSecretKey;
            this.#decryptedSecretKeys.delete(providerId);
          } else if (typeof entryPatch.secretKey === "string") {
            const trimmedSecret = entryPatch.secretKey.trim();
            if (trimmedSecret) {
              if (!this.#cipher.canPersist()) {
                throw new Error("系统密钥存储当前不可用，无法加密保存 Secret Key。");
              }
              this.#rememberSecret(trimmedSecret);
              current.encryptedSecretKey = this.#cipher.encrypt(trimmedSecret).toString("base64");
              this.#decryptedSecretKeys.set(providerId, trimmedSecret);
            }
          }
        }
        if (entryPatch.baseUrl === null) {
          delete current.baseUrl;
        } else if (typeof entryPatch.baseUrl === "string") {
          const trimmedUrl = entryPatch.baseUrl.trim();
          if (trimmedUrl) current.baseUrl = trimmedUrl;
          else delete current.baseUrl;
        }
        if (entryPatch.model === null) {
          delete current.model;
        } else if (typeof entryPatch.model === "string") {
          const trimmedModel = entryPatch.model.trim();
          if (trimmedModel) current.model = trimmedModel;
          else delete current.model;
        }
        if (Object.keys(current).length === 0) {
          delete next.providers[providerId];
        } else {
          next.providers[providerId] = current;
        }
      }
    }

    await writeFileAtomically(this.#filePath, `${JSON.stringify(next, null, 2)}\n`, {
      createDirectory: true,
    });
    this.#data = next;
    this.#lastLoadedMtimeMs = await stat(this.#filePath)
      .then((info) => info.mtimeMs)
      .catch(() => null);
  }
}
