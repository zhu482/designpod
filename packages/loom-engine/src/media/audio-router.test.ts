import type {
  LoomMediaModelSpec,
  LoomMediaSpeechCapability,
} from "@designpod/canvas-contracts/ipc";
import { describe, expect, it } from "vitest";
import {
  inferLoomAudioModeFromPrompt,
  normalizeLoomAudioMode,
  rankMusicOrSfxModels,
  resolveSpeechRoute,
} from "./audio-router.js";

const SAMPLE_MODELS: LoomMediaModelSpec[] = [
  {
    id: "minimax-music-2.0",
    label: "MiniMax Music 2.0",
    hint: "",
    provider: "minimax",
    transport: "api",
    caps: ["t2m", "vocal", "instrumental"],
  },
  {
    id: "elevenlabs/sound-effects-v2",
    label: "Sound Effects v2",
    hint: "",
    provider: "elevenlabs",
    transport: "api",
    caps: ["t2m", "sfx"],
  },
  {
    id: "fal/stable-audio",
    label: "Stable Audio 2",
    hint: "",
    provider: "fal",
    transport: "api",
    caps: ["t2m", "instrumental", "sfx"],
  },
];

const BOTH_CAPABILITY: LoomMediaSpeechCapability = {
  ready: true,
  provider: "elevenlabs",
  source: "dedicated_voice",
  voices: [{ id: "rachel", label: "Rachel" }],
  availableProviders: [
    {
      id: "elevenlabs",
      label: "ElevenLabs",
      source: "dedicated_voice",
      defaultVoiceId: "rachel",
      voices: [{ id: "rachel", label: "Rachel" }],
    },
    {
      id: "openai",
      label: "OpenAI",
      source: "llm_fallback",
      model: "gpt-4o-mini-tts",
      defaultVoiceId: "coral",
      voices: [{ id: "coral", label: "Coral" }],
    },
  ],
};

describe("audio-router", () => {
  it("infers speech, sfx, or music from prompt when routing automatically", () => {
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "帮我配音：欢迎来到 DesignPod",
        hasMusicModels: true,
        hasSfxModels: false,
        hasSpeechProviders: true,
      }),
    ).toBe("speech");
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "Voiceover: Welcome to DesignPod",
        hasMusicModels: true,
        hasSfxModels: true,
        hasSpeechProviders: true,
      }),
    ).toBe("speech");
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "生成一段转场音效",
        hasMusicModels: true,
        hasSfxModels: true,
        hasSpeechProviders: true,
      }),
    ).toBe("sfx");
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "生成一段转场音效",
        hasMusicModels: true,
        hasSfxModels: false,
        hasSpeechProviders: true,
      }),
    ).toBe("music");
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "Warm acoustic piano loop",
        hasMusicModels: true,
        hasSfxModels: true,
        hasSpeechProviders: true,
      }),
    ).toBe("music");
    expect(
      inferLoomAudioModeFromPrompt({
        prompt: "Any prompt",
        hasMusicModels: false,
        hasSfxModels: false,
        hasSpeechProviders: true,
      }),
    ).toBe("speech");
  });

  it("normalizes explicit and inferred audio modes", () => {
    expect(normalizeLoomAudioMode({ audioMode: "sfx" })).toBe("sfx");
    expect(normalizeLoomAudioMode({ audioMode: "speech" })).toBe("speech");
    expect(normalizeLoomAudioMode({ model: "speech:openai" })).toBe("speech");
    expect(normalizeLoomAudioMode({ modelCaps: ["t2m", "sfx"] })).toBe("sfx");
    expect(normalizeLoomAudioMode({ modelCaps: ["t2m", "vocal", "sfx"] })).toBe("music");
    expect(normalizeLoomAudioMode({})).toBe("music");
  });

  it("ranks SFX-only models first for sfx mode and music models first for music mode", () => {
    const sfxRanked = rankMusicOrSfxModels(SAMPLE_MODELS, "sfx");
    expect(sfxRanked.map((m) => m.id)).toEqual([
      "elevenlabs/sound-effects-v2",
      "fal/stable-audio",
      "minimax-music-2.0",
    ]);
    const musicRanked = rankMusicOrSfxModels(SAMPLE_MODELS, "music");
    expect(musicRanked.map((m) => m.id)).toEqual([
      "minimax-music-2.0",
      "fal/stable-audio",
      "elevenlabs/sound-effects-v2",
    ]);
  });

  it("locks user-specified speech provider without rerouting", () => {
    const route = resolveSpeechRoute({
      requestedModel: "speech:openai:gpt-4o-mini-tts",
      capability: BOTH_CAPABILITY,
    });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.provider.id).toBe("openai");
    expect(route.modelOverride).toBe("gpt-4o-mini-tts");
    expect(route.routeReason).toBe("user_specified");
    expect(route.routeSource).toBe("llm");
    expect(route.locked).toBe(true);
    expect(route.fallbackProvider).toBeUndefined();
  });

  it("fails clearly when a user-specified speech provider is not configured", () => {
    const route = resolveSpeechRoute({
      requestedModel: "speech:cartesia",
      capability: BOTH_CAPABILITY,
    });
    expect(route.ok).toBe(false);
    if (route.ok) return;
    expect(route.errorEn).toContain("cartesia");
  });

  it("prefers dedicated voice over LLM fallback and attaches fallback chain when auto-routing", () => {
    const route = resolveSpeechRoute({
      requestedModel: "auto",
      capability: BOTH_CAPABILITY,
    });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.provider.id).toBe("elevenlabs");
    expect(route.routeReason).toBe("dedicated_voice");
    expect(route.routeSource).toBe("voice");
    expect(route.locked).toBe(false);
    expect(route.fallbackProvider?.id).toBe("openai");
  });

  it("falls back automatically to account LLM key when no dedicated voice is configured", () => {
    const llmOnly: LoomMediaSpeechCapability = {
      ready: true,
      provider: "openai",
      source: "llm_fallback",
      voices: [{ id: "coral", label: "Coral" }],
      availableProviders: [
        {
          id: "openai",
          label: "OpenAI",
          source: "llm_fallback",
          model: "gpt-4o-mini-tts",
          defaultVoiceId: "coral",
          voices: [{ id: "coral", label: "Coral" }],
        },
      ],
    };
    const route = resolveSpeechRoute({ capability: llmOnly });
    expect(route.ok).toBe(true);
    if (!route.ok) return;
    expect(route.provider.id).toBe("openai");
    expect(route.routeReason).toBe("llm_fallback");
    expect(route.routeSource).toBe("llm");
    expect(route.locked).toBe(false);
  });

  it("returns actionable setup guidance when neither dedicated voice nor LLM key exists", () => {
    const route = resolveSpeechRoute({
      capability: {
        ready: false,
        provider: null,
        source: "none",
        voices: [],
        availableProviders: [],
      },
    });
    expect(route.ok).toBe(false);
    if (route.ok) return;
    expect(route.errorEn).toContain("OpenAI");
  });
});
