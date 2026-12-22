import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceVerifyResult,
} from "@designpod/adapter-kit";
import { deadlineSignal } from "@designpod/core";
import { parsePcmContentType, pcmToWav } from "../../../voice/pcm-wav.js";
import { readVoiceJson, verifyVoiceHttpGet, voiceRequestError } from "../../../voice/voice-http.js";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";

const API = "https://generativelanguage.googleapis.com/v1beta";
const PROVIDER = "Google Gemini";
const TTS_MODEL = "gemini-2.5-flash-preview-tts";

export const GOOGLE_VOICES: VoiceInfo[] = [
  { id: "Kore", label: "Kore", description: "Firm" },
  { id: "Puck", label: "Puck", description: "Upbeat" },
  { id: "Zephyr", label: "Zephyr", description: "Bright" },
  { id: "Aoede", label: "Aoede", description: "Breezy" },
  { id: "Charon", label: "Charon", description: "Informative" },
  { id: "Fenrir", label: "Fenrir", description: "Excitable" },
  { id: "Leda", label: "Leda", description: "Youthful" },
  { id: "Orus", label: "Orus", description: "Firm" },
  { id: "Callirrhoe", label: "Callirrhoe", description: "Easy-going" },
  { id: "Autonoe", label: "Autonoe", description: "Bright" },
  { id: "Achernar", label: "Achernar" },
  { id: "Achird", label: "Achird" },
  { id: "Algenib", label: "Algenib" },
  { id: "Algieba", label: "Algieba" },
  { id: "Alnilam", label: "Alnilam" },
  { id: "Despina", label: "Despina" },
  { id: "Enceladus", label: "Enceladus" },
  { id: "Erinome", label: "Erinome" },
  { id: "Gacrux", label: "Gacrux" },
  { id: "Iapetus", label: "Iapetus" },
  { id: "Laomedeia", label: "Laomedeia" },
  { id: "Pulcherrima", label: "Pulcherrima" },
  { id: "Rasalgethi", label: "Rasalgethi" },
  { id: "Sadachbia", label: "Sadachbia" },
  { id: "Sadaltager", label: "Sadaltager" },
  { id: "Schedar", label: "Schedar" },
  { id: "Sulafat", label: "Sulafat" },
  { id: "Umbriel", label: "Umbriel" },
  { id: "Vindemiatrix", label: "Vindemiatrix" },
  { id: "Zubenelgenubi", label: "Zubenelgenubi" },
];

const SUPPORTED_AUDIO_MIME: Readonly<Record<string, SpeechClip["mimeType"]>> = {
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/ogg": "audio/ogg",
};

function readInlineAudio(body: unknown): { data: string; mimeType: string } | undefined {
  if (!body || typeof body !== "object") return undefined;
  const candidates = (body as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return undefined;
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const content = (candidate as { content?: unknown }).content;
    if (!content || typeof content !== "object") continue;
    const parts = (content as { parts?: unknown }).parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      const inline =
        (part as { inlineData?: unknown; inline_data?: unknown }).inlineData ??
        (part as { inline_data?: unknown }).inline_data;
      if (!inline || typeof inline !== "object") continue;
      const data = (inline as { data?: unknown }).data;
      const mimeType =
        (inline as { mimeType?: unknown; mime_type?: unknown }).mimeType ??
        (inline as { mime_type?: unknown }).mime_type;
      if (typeof data === "string" && data.trim() && typeof mimeType === "string") {
        return { data, mimeType };
      }
    }
  }
  return undefined;
}

/** Speech synthesis through Google Gemini's native `generateContent` audio modality. */
export class GoogleVoiceProvider implements VoiceProvider {
  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: "google",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: true, synthesize: true, transcribe: false },
    };
  }

  async verify(apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    return verifyVoiceHttpGet({
      url: `${API}/models`,
      headers: { "x-goog-api-key": apiKey },
      signal: context.signal,
      provider: PROVIDER,
    });
  }

  async listVoices(_apiKey: string, _context: AdapterContext): Promise<VoiceInfo[]> {
    return GOOGLE_VOICES;
  }

  async synthesize(request: VoiceSynthesizeRequest, context: AdapterContext): Promise<SpeechClip> {
    const model = request.model || TTS_MODEL;
    const voiceName = request.voiceId || "Kore";
    const signal = deadlineSignal(60_000, request.signal ?? context.signal);
    const res = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": request.apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: request.text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }),
      signal,
    });
    const body = await readVoiceJson(res, { requireValid: res.ok });
    if (!res.ok) throw voiceRequestError(res.status, PROVIDER, "speaking", body);

    const inline = readInlineAudio(body);
    if (!inline) {
      throw new Error("Google Gemini returned no audio data.");
    }
    const raw = new Uint8Array(Buffer.from(inline.data, "base64"));
    if (raw.byteLength === 0) {
      throw new Error("Google Gemini returned empty audio data.");
    }
    const pcmFormat = parsePcmContentType(inline.mimeType);
    if (pcmFormat) {
      return {
        bytes: new Uint8Array(pcmToWav(raw, pcmFormat)),
        mimeType: "audio/wav",
      };
    }
    const baseMime = inline.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
    const normalizedMime = SUPPORTED_AUDIO_MIME[baseMime];
    if (!normalizedMime) {
      throw new Error("Google Gemini returned unsupported speech audio.");
    }
    return {
      bytes: raw,
      mimeType: normalizedMime,
    };
  }
}

export const googleVoice: VoiceProviderDefinition = {
  catalog: {
    name: "Google Gemini",
    description: "Expressive speech synthesis with Gemini TTS.",
    transcribe: false,
    speechModel: true,
    speechModels: false,
    freeformVoice: true,
    modelConnection: true,
  },
  create: () => new GoogleVoiceProvider(),
};
