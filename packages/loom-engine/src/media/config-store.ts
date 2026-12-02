import { readFile, stat } from "node:fs/promises";
import type {
  LoomMediaCliStatus,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaProviderConfigView,
  LoomMediaProviderId,
} from "@loom/contracts/ipc";
import { isDynamicRecord, isMissingFileError, writeFileAtomically } from "../fs-utils.js";
import type { LoomEngineHost } from "../host.js";
import { findLoomMediaProvider, LOOM_MEDIA_PROVIDERS } from "./models.js";
import { loomMediaRuntimeDefaults } from "./runtime.js";

export interface LoomMediaSecretCipher {
  readonly canPersist: () => boolean;
  readonly encrypt: (value: string) => Buffer;
  readonly decrypt: (value: Buffer) => string;
}

interface StoredProviderRecord {
  encryptedApiKey?: string;
  baseUrl?: string;
  model?: string;
}

interface StoredMediaConfigFile {
  version: 1;
  defaultImageModel?: string;
  defaultVideoModel?: string;
  providers: Record<string, StoredProviderRecord>;
}

export interface ResolvedProviderCredentials {
  readonly provider: LoomMediaProviderId;
  readonly apiKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly source: "vault" | "env" | "cli" | "none";
}

const ENV_KEY_CANDIDATES: Readonly<Partial<Record<LoomMediaProviderId, readonly string[]>>> = {
  volcengine: ["LOOM_VOLCENGINE_API_KEY", "ARK_API_KEY", "VOLCENGINE_API_KEY"],
  nanobanana: ["LOOM_NANOBANANA_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
  openrouter: ["LOOM_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"],
  openai: ["LOOM_OPENAI_API_KEY", "OPENAI_API_KEY", "AZURE_API_KEY", "AZURE_OPENAI_API_KEY"],
  grok: ["LOOM_GROK_API_KEY", "XAI_API_KEY"],
  minimax: ["LOOM_MINIMAX_API_KEY", "MINIMAX_API_KEY"],
  "custom-image": ["LOOM_CUSTOM_IMAGE_API_KEY", "CUSTOM_IMAGE_API_KEY"],
  midjourney: ["LOOM_MIDJOURNEY_API_KEY", "MIDJOURNEY_API_KEY"],
};

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function resolveEnvApiKey(
  provider: LoomMediaProviderId,
  env: NodeJS.ProcessEnv,
  rememberSecret: (secret: string) => void,
): string | undefined {
  const names = ENV_KEY_CANDIDATES[provider] ?? [];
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

  constructor(
    filePath: string,
    cipher: LoomMediaSecretCipher,
    host?: Pick<LoomEngineHost, "registerSecretValue">,
  ) {
    this.#filePath = filePath;
    this.#cipher = cipher;
    const register = host?.registerSecretValue ?? loomMediaRuntimeDefaults().host?.registerSecretValue;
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
    try {
      const raw = await readFile(this.#filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (isDynamicRecord(parsed) && parsed.version === 1 && isDynamicRecord(parsed.providers)) {
        const providers: Record<string, StoredProviderRecord> = {};
        for (const [providerId, entry] of Object.entries(parsed.providers)) {
          if (!isDynamicRecord(entry)) continue;
          const cleanEntry: StoredProviderRecord = {};
          if (typeof entry.encryptedApiKey === "string") cleanEntry.encryptedApiKey = entry.encryptedApiKey;
          if (typeof entry.baseUrl === "string") cleanEntry.baseUrl = entry.baseUrl;
          if (typeof entry.model === "string") cleanEntry.model = entry.model;
          providers[providerId] = cleanEntry;
        }
        this.#data = {
          version: 1,
          ...(typeof parsed.defaultImageModel === "string" && parsed.defaultImageModel.trim()
            ? { defaultImageModel: parsed.defaultImageModel.trim() }
            : {}),
          ...(typeof parsed.defaultVideoModel === "string" && parsed.defaultVideoModel.trim()
            ? { defaultVideoModel: parsed.defaultVideoModel.trim() }
            : {}),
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

  resolveCredentials(provider: LoomMediaProviderId, env: NodeJS.ProcessEnv = process.env): ResolvedProviderCredentials {
    const spec = findLoomMediaProvider(provider);
    if (spec?.transport === "cli") {
      return { provider, source: "cli" };
    }
    const stored = this.#data.providers[provider];
    const vaultKey = this.#decryptedKeys.get(provider);
    const envKey = vaultKey ? undefined : resolveEnvApiKey(provider, env, this.#rememberSecret);
    const apiKey = vaultKey ?? envKey;
    const baseUrl = stored?.baseUrl?.trim() || spec?.defaultBaseUrl;
    const model = stored?.model?.trim() || undefined;
    const source = vaultKey ? "vault" : envKey ? "env" : "none";
    return {
      provider,
      ...(apiKey ? { apiKey } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      ...(model ? { model } : {}),
      source,
    };
  }

  getDefaultImageModel(): string | undefined {
    return this.#data.defaultImageModel;
  }

  getDefaultVideoModel(): string | undefined {
    return this.#data.defaultVideoModel;
  }

  getSnapshot(
    cliStatus: { codex: LoomMediaCliStatus; grok: LoomMediaCliStatus },
    env: NodeJS.ProcessEnv = process.env,
  ): LoomMediaConfigSnapshot {
    const providers: Record<string, LoomMediaProviderConfigView> = {};
    for (const spec of LOOM_MEDIA_PROVIDERS) {
      if (spec.id === "codex") {
        providers[spec.id] = {
          configured: cliStatus.codex.available,
          source: cliStatus.codex.available ? "cli" : "none",
          cliVersion: cliStatus.codex.version,
          cliMessage: cliStatus.codex.message,
        };
        continue;
      }
      if (spec.id === "grok-cli") {
        providers[spec.id] = {
          configured: cliStatus.grok.available,
          source: cliStatus.grok.available ? "cli" : "none",
          cliVersion: cliStatus.grok.version,
          cliMessage: cliStatus.grok.message,
        };
        continue;
      }
      const resolved = this.resolveCredentials(spec.id, env);
      const hasCustomEndpoint = spec.id === "custom-image" && Boolean(resolved.baseUrl && resolved.model);
      const configured = Boolean(resolved.apiKey) || hasCustomEndpoint;
      providers[spec.id] = {
        configured,
        source: resolved.source,
        ...(resolved.apiKey ? { maskedKey: maskApiKey(resolved.apiKey) } : {}),
        ...(resolved.baseUrl ? { baseUrl: resolved.baseUrl } : {}),
        ...(resolved.model ? { model: resolved.model } : {}),
      };
    }

    return {
      ...(this.#data.defaultImageModel ? { defaultImageModel: this.#data.defaultImageModel } : {}),
      ...(this.#data.defaultVideoModel ? { defaultVideoModel: this.#data.defaultVideoModel } : {}),
      providers,
      cliStatus,
    };
  }

  async save(
    patch: LoomMediaConfigSaveInput,
    cliStatus: { codex: LoomMediaCliStatus; grok: LoomMediaCliStatus },
  ): Promise<LoomMediaConfigSnapshot> {
    await this.ensureLoaded();
    await this.#withLock(() => this.#saveUnlocked(patch));
    return this.getSnapshot(cliStatus);
  }

  async #saveUnlocked(patch: LoomMediaConfigSaveInput): Promise<void> {
    const next: StoredMediaConfigFile = {
      version: 1,
      ...(this.#data.defaultImageModel ? { defaultImageModel: this.#data.defaultImageModel } : {}),
      ...(this.#data.defaultVideoModel ? { defaultVideoModel: this.#data.defaultVideoModel } : {}),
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

    if (patch.providers) {
      for (const [providerId, entryPatch] of Object.entries(patch.providers)) {
        if (!entryPatch) continue;
        const current = { ...(next.providers[providerId] ?? {}) };
        if (entryPatch.clearKey) {
          delete current.encryptedApiKey;
          this.#decryptedKeys.delete(providerId);
        } else if (typeof entryPatch.apiKey === "string") {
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

    await writeFileAtomically(this.#filePath, `${JSON.stringify(next, null, 2)}\n`, { createDirectory: true });
    this.#data = next;
    this.#lastLoadedMtimeMs = await stat(this.#filePath)
      .then((info) => info.mtimeMs)
      .catch(() => null);
  }
}
