import type {
  LoomMediaAudioMode,
  LoomMediaAudioRouteReason,
  LoomMediaModelSpec,
  LoomMediaSpeechCapability,
  LoomMediaSpeechProviderOption,
} from "@designpod/canvas-contracts/ipc";

export function isExplicitAudioModelId(raw: string | undefined): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.toLowerCase() !== "auto";
}

const SPEECH_PROMPT_HINT =
  /配音|旁白|口播|朗读|播报|解说词|念一下|人声朗读|\b(?:voiceover|narrat(?:e|ion|or)|read aloud|tts|text[- ]to[- ]speech)\b|^(?:say|speak)\s*:/i;

const SFX_PROMPT_HINT = /音效|拟音|环境音|转场音|提示音|\b(?:sound effect|sfx|foley|whoosh)\b/i;

/** Infers music vs sfx vs speech from the prompt when the user leaves routing on Auto. */
export function inferLoomAudioModeFromPrompt(input: {
  prompt?: string | undefined;
  hasMusicModels: boolean;
  hasSfxModels: boolean;
  hasSpeechProviders: boolean;
}): LoomMediaAudioMode {
  if (!input.hasMusicModels && input.hasSpeechProviders) return "speech";
  const trimmed = input.prompt?.trim() ?? "";
  if (trimmed) {
    if (input.hasSpeechProviders && SPEECH_PROMPT_HINT.test(trimmed)) return "speech";
    if (input.hasSfxModels && SFX_PROMPT_HINT.test(trimmed)) return "sfx";
  }
  return "music";
}

export function normalizeLoomAudioMode(input: {
  audioMode?: LoomMediaAudioMode | undefined;
  model?: string | undefined;
  modelCaps?: readonly string[] | undefined;
}): LoomMediaAudioMode {
  if (input.audioMode === "music" || input.audioMode === "sfx" || input.audioMode === "speech") {
    return input.audioMode;
  }
  const trimmedModel = input.model?.trim().toLowerCase() ?? "";
  if (trimmedModel.startsWith("speech:")) {
    return "speech";
  }
  if (input.modelCaps?.includes("sfx")) {
    const isMusicCapable =
      input.modelCaps.includes("vocal") || input.modelCaps.includes("instrumental");
    if (!isMusicCapable) return "sfx";
  }
  return "music";
}

export function rankMusicOrSfxModels(
  models: readonly LoomMediaModelSpec[],
  mode: "music" | "sfx",
): LoomMediaModelSpec[] {
  if (models.length <= 1) return [...models];
  const score = (model: LoomMediaModelSpec): number => {
    const hasSfx = model.caps.includes("sfx");
    const hasMusic = model.caps.includes("vocal") || model.caps.includes("instrumental");
    if (mode === "sfx") {
      if (hasSfx && !hasMusic) return 3;
      if (hasSfx) return 2;
      return 0;
    }
    if (hasMusic) return 3;
    if (!hasSfx) return 2;
    return 0;
  };
  return [...models]
    .map((model, idx) => ({ model, idx, score: score(model) }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((entry) => entry.model);
}

export type ResolvedSpeechRoute =
  | {
      readonly ok: true;
      readonly provider: LoomMediaSpeechProviderOption;
      readonly modelOverride?: string | undefined;
      readonly routeReason: LoomMediaAudioRouteReason;
      readonly routeSource: "voice" | "llm";
      readonly locked: boolean;
      readonly fallbackProvider?: LoomMediaSpeechProviderOption | undefined;
    }
  | {
      readonly ok: false;
      readonly errorZh: string;
      readonly errorEn: string;
    };

function parseRequestedSpeechSelector(raw: string): {
  providerId: string;
  modelOverride?: string | undefined;
} {
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith("speech:")) {
    return { providerId: trimmed };
  }
  const rest = trimmed.slice("speech:".length).trim();
  const sepIdx = rest.indexOf(":");
  if (sepIdx <= 0) {
    return { providerId: rest };
  }
  const providerId = rest.slice(0, sepIdx).trim();
  const modelOverride = rest.slice(sepIdx + 1).trim();
  return {
    providerId,
    ...(modelOverride ? { modelOverride } : {}),
  };
}

/**
 * Deterministic 3-tier audio routing for speech synthesis:
 * 1. Explicit user model/provider selection -> lock strictly, never silently reroute.
 * 2. Auto route -> prefer dedicated Voice credential over account LLM fallback.
 * 3. Execution failover -> attach first LLM fallback when auto-routing to a dedicated Voice provider.
 */
export function resolveSpeechRoute(input: {
  requestedModel?: string | undefined;
  capability: LoomMediaSpeechCapability;
}): ResolvedSpeechRoute {
  const available = input.capability.availableProviders ?? [];
  if (isExplicitAudioModelId(input.requestedModel)) {
    const parsed = parseRequestedSpeechSelector(input.requestedModel);
    const match = available.find((entry) => entry.id === parsed.providerId);
    if (!match) {
      return {
        ok: false,
        errorZh: `指定的语音渠道「${parsed.providerId}」当前未就绪，请先在设置中完成连接或切回「自动选路」。`,
        errorEn: `Requested speech provider "${parsed.providerId}" is not configured. Connect it in Settings or switch back to Auto.`,
      };
    }
    return {
      ok: true,
      provider: match,
      ...(parsed.modelOverride ? { modelOverride: parsed.modelOverride } : {}),
      routeReason: "user_specified",
      routeSource: match.source === "dedicated_voice" ? "voice" : "llm",
      locked: true,
    };
  }

  const dedicated = available.find((entry) => entry.source === "dedicated_voice");
  const llmFallback = available.find((entry) => entry.source === "llm_fallback");
  if (dedicated) {
    return {
      ok: true,
      provider: dedicated,
      routeReason: "dedicated_voice",
      routeSource: "voice",
      locked: false,
      ...(llmFallback ? { fallbackProvider: llmFallback } : {}),
    };
  }
  if (llmFallback) {
    return {
      ok: true,
      provider: llmFallback,
      routeReason: "llm_fallback",
      routeSource: "llm",
      locked: false,
    };
  }
  return {
    ok: false,
    errorZh:
      "当前没有可用的语音合成渠道。请在「设置 → 语音」中绑定专用语音服务，或在「模型」中连接 OpenAI、OpenRouter 或 xAI 密钥。",
    errorEn:
      "No speech synthesis provider is configured. Connect a dedicated voice provider in Settings → Voice, or add an OpenAI, OpenRouter, or xAI key under Models.",
  };
}
