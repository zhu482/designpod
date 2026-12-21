import type {
  AdapterContext,
  SecretStore,
  SpeechClip,
  VoiceProvider,
} from "@designpod/adapter-kit";
import type {
  LoomMediaSpeechCapability,
  LoomMediaSpeechProviderOption,
  LoomMediaSpeechVoiceOption,
} from "@designpod/canvas-contracts/ipc";
import { canonicalPiProviderId } from "@designpod/contracts";
import { deadlineSignal } from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { currentDbContext, runAsSystem } from "@designpod/db";
import { bestEffort } from "@designpod/logging";
import { resolveSpeechRoute } from "@designpod/studio-engine/media/audio-router";
import type {
  LoomMediaSpeechBridge,
  LoomMediaSpeechSynthesisRequest,
  LoomMediaSpeechSynthesisResult,
} from "@designpod/studio-engine/media/media-service";
import { readDisabledCredentialIdsFromDisk } from "@designpod/studio-engine/workspace-settings-reader";
import { parseModelSecret } from "../models/model-secret.js";
import { loadStoredModelSecret } from "../models/model-selection.js";
import {
  createVoiceProvider,
  isVoiceProviderId,
  voiceCatalogEntry,
} from "../voice/voice-factory.js";
import { parseModelConnectionVoiceSecret } from "../voice/voice-model-connection.js";

const EMPTY_CAPABILITY: LoomMediaSpeechCapability = {
  ready: false,
  provider: null,
  source: "none",
  voices: [],
  availableProviders: [],
};

const LLM_FALLBACK_PROVIDERS: ReadonlyArray<{
  readonly providerId: string;
  readonly defaultModel: string;
  readonly defaultVoiceId: string;
  readonly fallbackVoices: readonly LoomMediaSpeechVoiceOption[];
}> = [
  {
    providerId: "openai",
    defaultModel: "gpt-4o-mini-tts",
    defaultVoiceId: "coral",
    fallbackVoices: [
      { id: "coral", label: "Coral", description: "Bright" },
      { id: "alloy", label: "Alloy", description: "Neutral" },
      { id: "ash", label: "Ash", description: "Clear" },
      { id: "ballad", label: "Ballad", description: "Warm" },
      { id: "fable", label: "Fable", description: "Narrative" },
      { id: "nova", label: "Nova", description: "Energetic" },
      { id: "onyx", label: "Onyx", description: "Deep" },
      { id: "sage", label: "Sage", description: "Calm" },
      { id: "shimmer", label: "Shimmer", description: "Soft" },
      { id: "verse", label: "Verse", description: "Expressive" },
    ],
  },
  {
    providerId: "openrouter",
    defaultModel: "mistralai/voxtral-mini-tts-2603",
    defaultVoiceId: "default",
    fallbackVoices: [{ id: "default", label: "Default" }],
  },
  {
    providerId: "xai",
    defaultModel: "grok-voice",
    defaultVoiceId: "ara",
    fallbackVoices: [{ id: "ara", label: "Ara" }],
  },
  {
    providerId: "google",
    defaultModel: "gemini-2.5-flash-preview-tts",
    defaultVoiceId: "Kore",
    fallbackVoices: [
      { id: "Kore", label: "Kore", description: "Firm" },
      { id: "Puck", label: "Puck", description: "Upbeat" },
      { id: "Zephyr", label: "Zephyr", description: "Bright" },
      { id: "Aoede", label: "Aoede", description: "Breezy" },
      { id: "Charon", label: "Charon", description: "Informative" },
      { id: "Fenrir", label: "Fenrir", description: "Excitable" },
      { id: "Leda", label: "Leda", description: "Youthful" },
      { id: "Orus", label: "Orus", description: "Firm" },
    ],
  },
];

const LLM_FALLBACK_PROVIDER_BY_ID = new Map(
  LLM_FALLBACK_PROVIDERS.map((entry) => [entry.providerId, entry]),
);

const CHAT_PROVIDER_ALIAS_TO_VOICE: Readonly<Record<string, string>> = {
  openai: "openai",
  openrouter: "openrouter",
  xai: "xai",
  grok: "xai",
  google: "google",
  "google-ai": "google",
  "google-gemini": "google",
  gemini: "google",
};

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/mp4": ".m4a",
  "audio/aac": ".m4a",
  "audio/webm": ".webm",
};

interface ResolvedSpeechEntry {
  readonly option: LoomMediaSpeechProviderOption;
  readonly apiKey: string;
}

export interface CreateLoomSpeechBridgeDeps {
  readonly prisma?:
    | Pick<PrismaClient, "userVoiceCredential" | "userModelCredential" | "secret">
    | undefined;
  readonly secrets?: Pick<SecretStore, "load"> | undefined;
  readonly dataDir?: string | undefined;
  readonly allowPrivateEndpoint?: boolean | undefined;
  readonly resolveUserId?: (() => string | undefined) | undefined;
  readonly createProvider?:
    | ((providerId: string, options: { allowPrivateEndpoint?: boolean }) => VoiceProvider)
    | undefined;
}

function makeAdapterContext(userId: string, signal?: AbortSignal): AdapterContext {
  return {
    operationId: "loom-speech",
    traceId: "loom-speech",
    userId,
    spaceId: "default",
    signal: signal ?? new AbortController().signal,
  };
}

function extFromMime(mimeType: string | undefined): string {
  const clean = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  return EXT_BY_MIME[clean] ?? ".mp3";
}

function mergeVoiceOptions(
  primary: readonly LoomMediaSpeechVoiceOption[],
  defaultVoiceId?: string,
): LoomMediaSpeechVoiceOption[] {
  const out: LoomMediaSpeechVoiceOption[] = [];
  const seen = new Set<string>();
  const add = (entry: LoomMediaSpeechVoiceOption) => {
    const id = entry.id.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({
      id,
      label: entry.label?.trim() || id,
      ...(entry.description ? { description: entry.description } : {}),
    });
  };
  if (defaultVoiceId?.trim()) {
    const matched = primary.find((v) => v.id === defaultVoiceId.trim());
    add(matched ?? { id: defaultVoiceId.trim(), label: defaultVoiceId.trim() });
  }
  for (const item of primary) {
    add(item);
  }
  return out;
}

/**
 * Bridges DesignPod's existing Voice credentials and account LLM credentials into
 * `LoomMediaService` so users never re-enter API keys for audio generation.
 */
export function createLoomSpeechBridge(deps: CreateLoomSpeechBridgeDeps): LoomMediaSpeechBridge {
  const providerFactory =
    deps.createProvider ??
    ((providerId: string, options: { allowPrivateEndpoint?: boolean }) =>
      createVoiceProvider(providerId, options));

  const resolveEffectiveUserId = (): string | undefined => {
    const explicit = deps.resolveUserId?.()?.trim();
    if (explicit) return explicit;
    const ctx = currentDbContext();
    return ctx?.kind === "tenant" ? ctx.userId : undefined;
  };

  const resolveEntries = async (
    userId: string | undefined,
    includeVoiceListing: boolean,
    resolveMediaApiKey?: (voiceProviderId: string) => Promise<string | null>,
  ): Promise<ResolvedSpeechEntry[]> => {
    const canQueryDb = Boolean(userId && deps.prisma && deps.secrets);
    if (!canQueryDb && !resolveMediaApiKey) return [];
    const effectiveUserId = userId || "local";
    const disabledIds = readDisabledCredentialIdsFromDisk(deps.dataDir);
    const entries: ResolvedSpeechEntry[] = [];
    const dedicatedProviderIds = new Set<string>();

    let voiceRows: Array<{
      id: string;
      provider: string;
      secretId: string;
      voiceId: string;
      speechModel: string | null;
      isDefault: boolean;
    }> = [];
    if (canQueryDb && deps.prisma) {
      try {
        voiceRows = await runAsSystem("load user voice credentials for loom audio", () =>
          deps.prisma!.userVoiceCredential.findMany({
            where: { userId: effectiveUserId },
            select: {
              id: true,
              provider: true,
              secretId: true,
              voiceId: true,
              speechModel: true,
              isDefault: true,
            },
            orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
          }),
        );
      } catch {
        voiceRows = [];
      }
    }

    let modelRows: Array<{
      id: string;
      userId: string;
      provider: string;
      secretId: string;
    }> = [];
    if (canQueryDb && deps.prisma) {
      try {
        modelRows = await runAsSystem("load user model credentials for loom audio fallback", () =>
          deps.prisma!.userModelCredential.findMany({
            where: { userId: effectiveUserId },
            select: { id: true, userId: true, provider: true, secretId: true },
            orderBy: [{ updatedAt: "desc" }],
          }),
        );
      } catch {
        modelRows = [];
      }
    }

    const loadModelApiKey = async (
      providerId: string,
      credentialId?: string,
    ): Promise<string | null> => {
      if (!canQueryDb || !deps.prisma || !deps.secrets) return null;
      const prisma = deps.prisma;
      const secrets = deps.secrets;
      const candidateRows = modelRows.filter((row) => {
        if (disabledIds.has(row.id)) return false;
        if (credentialId && row.id !== credentialId) return false;
        const raw = row.provider.trim().toLowerCase();
        const canonical = canonicalPiProviderId(row.provider).toLowerCase();
        return (
          (CHAT_PROVIDER_ALIAS_TO_VOICE[raw] ?? CHAT_PROVIDER_ALIAS_TO_VOICE[canonical]) ===
          providerId
        );
      });
      for (const row of candidateRows) {
        try {
          const loaded = await runAsSystem("load model key for loom audio", () =>
            loadStoredModelSecret(prisma, secrets, row.userId, row.secretId),
          );
          if (loaded.status !== "loaded") continue;
          const parsed = parseModelSecret(loaded.plaintext);
          if (parsed.kind === "api_key" && !parsed.zeroDataRetention && parsed.key.trim()) {
            return parsed.key.trim();
          }
          if (parsed.kind === "openai_compatible" && parsed.apiKey?.trim()) {
            return parsed.apiKey.trim();
          }
        } catch {
          // Skip unreadable credentials; try next row.
        }
      }
      return null;
    };

    for (const row of voiceRows) {
      const providerId = row.provider.trim();
      if (!isVoiceProviderId(providerId) || dedicatedProviderIds.has(providerId)) continue;
      const catalog = voiceCatalogEntry(providerId);
      let apiKey: string | null = null;
      if (catalog?.keyless) {
        apiKey = providerId;
      } else if (canQueryDb && deps.prisma && deps.secrets) {
        const prisma = deps.prisma;
        const secrets = deps.secrets;
        try {
          const loaded = await runAsSystem("load voice secret for loom audio", () =>
            loadStoredModelSecret(prisma, secrets, effectiveUserId, row.secretId),
          );
          if (loaded.status !== "loaded") continue;
          const link = parseModelConnectionVoiceSecret(loaded.plaintext);
          if (link) {
            apiKey = await loadModelApiKey(providerId, link.credentialId);
          } else if (loaded.plaintext.trim()) {
            apiKey = loaded.plaintext.trim();
          }
        } catch {
          continue;
        }
      }
      if (!apiKey) continue;

      const llmPreset = LLM_FALLBACK_PROVIDER_BY_ID.get(providerId);
      const model = row.speechModel?.trim() || llmPreset?.defaultModel || undefined;
      const defaultVoiceId = row.voiceId?.trim() || llmPreset?.defaultVoiceId || undefined;
      let voices: LoomMediaSpeechVoiceOption[] = llmPreset
        ? [...llmPreset.fallbackVoices]
        : defaultVoiceId
          ? [{ id: defaultVoiceId, label: defaultVoiceId }]
          : [];

      if (includeVoiceListing) {
        try {
          const provider = providerFactory(providerId, {
            allowPrivateEndpoint: deps.allowPrivateEndpoint,
          });
          if (provider.listVoices) {
            const listed = await bestEffort(
              `loom.speech.listVoices.${providerId}`,
              provider.listVoices(
                apiKey,
                makeAdapterContext(effectiveUserId, deadlineSignal(3_000)),
                model ? { model } : {},
              ),
            );
            if (Array.isArray(listed) && listed.length > 0) {
              voices = listed.map((v) => ({
                id: v.id,
                label: v.label,
                ...(v.description ? { description: v.description } : {}),
              }));
            }
          }
        } catch {
          // Static/default voices remain usable when listing times out or fails.
        }
      }

      dedicatedProviderIds.add(providerId);
      entries.push({
        apiKey,
        option: {
          id: providerId,
          label: catalog?.name ?? providerId,
          source: "dedicated_voice",
          ...(model ? { model } : {}),
          ...(defaultVoiceId ? { defaultVoiceId } : {}),
          voices: mergeVoiceOptions(voices, defaultVoiceId),
        },
      });
    }

    for (const preset of LLM_FALLBACK_PROVIDERS) {
      if (dedicatedProviderIds.has(preset.providerId)) continue;
      if (!isVoiceProviderId(preset.providerId)) continue;
      const apiKey =
        (await loadModelApiKey(preset.providerId)) ??
        (await resolveMediaApiKey?.(preset.providerId))?.trim() ??
        null;
      if (!apiKey) continue;
      const catalog = voiceCatalogEntry(preset.providerId);
      entries.push({
        apiKey,
        option: {
          id: preset.providerId,
          label: catalog?.name ?? preset.providerId,
          source: "llm_fallback",
          model: preset.defaultModel,
          defaultVoiceId: preset.defaultVoiceId,
          voices: [...preset.fallbackVoices],
        },
      });
    }

    return entries;
  };

  const toCapability = (entries: readonly ResolvedSpeechEntry[]): LoomMediaSpeechCapability => {
    const primary = entries[0]?.option;
    if (!primary) return EMPTY_CAPABILITY;
    return {
      ready: true,
      provider: primary.id,
      providerLabel: primary.label,
      ...(primary.model ? { model: primary.model } : {}),
      source: primary.source,
      ...(primary.defaultVoiceId ? { defaultVoiceId: primary.defaultVoiceId } : {}),
      voices: primary.voices,
      availableProviders: entries.map((entry) => entry.option),
    };
  };

  return {
    async inspectCapabilities(options): Promise<LoomMediaSpeechCapability> {
      const userId = resolveEffectiveUserId();
      if ((!userId || !deps.prisma || !deps.secrets) && !options?.resolveMediaApiKey) {
        return EMPTY_CAPABILITY;
      }
      const entries = await resolveEntries(userId, true, options?.resolveMediaApiKey);
      return toCapability(entries);
    },

    async synthesize(
      req: LoomMediaSpeechSynthesisRequest,
    ): Promise<LoomMediaSpeechSynthesisResult> {
      const userId = resolveEffectiveUserId();
      if ((!userId || !deps.prisma || !deps.secrets) && !req.resolveMediaApiKey) {
        throw new Error(
          req.locale?.startsWith("zh")
            ? "未获取到当前账号信息，无法调用语音合成。"
            : "Missing account context for speech synthesis.",
        );
      }
      const effectiveUserId = userId || "local";
      const entries = await resolveEntries(userId, false, req.resolveMediaApiKey);
      const capability = toCapability(entries);
      const route = resolveSpeechRoute({
        requestedModel: req.requestedModel,
        capability,
      });
      if (!route.ok) {
        throw new Error(req.locale?.startsWith("zh") ? route.errorZh : route.errorEn);
      }

      const entryById = new Map(entries.map((entry) => [entry.option.id, entry]));
      const runWithEntry = async (
        entry: ResolvedSpeechEntry,
        modelOverride?: string,
      ): Promise<{ clip: SpeechClip; model: string; voiceId: string }> => {
        const provider = providerFactory(entry.option.id, {
          allowPrivateEndpoint: deps.allowPrivateEndpoint,
        });
        const chosenModel = modelOverride || entry.option.model || entry.option.id;
        const chosenVoiceId =
          req.voiceId?.trim() ||
          entry.option.defaultVoiceId ||
          entry.option.voices[0]?.id ||
          "default";
        const clip = await provider.synthesize(
          {
            text: req.text,
            voiceId: chosenVoiceId,
            apiKey: entry.apiKey,
            ...(modelOverride || entry.option.model
              ? { model: modelOverride || entry.option.model }
              : {}),
            ...(req.signal ? { signal: req.signal } : {}),
          },
          makeAdapterContext(effectiveUserId, req.signal),
        );
        return { clip, model: chosenModel, voiceId: chosenVoiceId };
      };

      const primaryEntry = entryById.get(route.provider.id);
      if (!primaryEntry) {
        throw new Error(`Speech provider "${route.provider.id}" credentials could not be loaded.`);
      }

      try {
        const result = await runWithEntry(primaryEntry, route.modelOverride);
        const bytes = Buffer.from(result.clip.bytes);
        const mime = result.clip.mimeType || "audio/mpeg";
        return {
          bytes,
          suggestedExt: extFromMime(mime),
          mime,
          model: result.model,
          provider: primaryEntry.option.id,
          voiceId: result.voiceId,
          routeReason: route.routeReason,
          routeSource: route.routeSource,
          providerNote: `${primaryEntry.option.id}/${result.voiceId} · ${route.routeReason}`,
        };
      } catch (primaryErr) {
        if (req.signal?.aborted || route.locked || !route.fallbackProvider) {
          throw primaryErr;
        }
        const fallbackEntry = entryById.get(route.fallbackProvider.id);
        if (!fallbackEntry) throw primaryErr;
        const fallbackResult = await runWithEntry(fallbackEntry);
        const bytes = Buffer.from(fallbackResult.clip.bytes);
        const mime = fallbackResult.clip.mimeType || "audio/mpeg";
        return {
          bytes,
          suggestedExt: extFromMime(mime),
          mime,
          model: fallbackResult.model,
          provider: fallbackEntry.option.id,
          voiceId: fallbackResult.voiceId,
          routeReason: "fallback_chain",
          routeSource: fallbackEntry.option.source === "dedicated_voice" ? "voice" : "llm",
          providerNote: `${fallbackEntry.option.id}/${fallbackResult.voiceId} · auto-fallback from ${primaryEntry.option.id}`,
        };
      }
    },
  };
}
