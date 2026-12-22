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
import { readVoiceJson, voiceRequestError } from "../../../voice/voice-http.js";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";

const API = "https://api.minimax.io/v1";
const PROVIDER = "MiniMax";
const TTS_MODEL = "speech-2.8-hd";
const DEFAULT_VOICE_ID = "English_Wiselady";

function readMiniMaxBaseRespError(body: unknown): { code: number; message: string } | undefined {
  if (!body || typeof body !== "object") return undefined;
  const baseResp = (body as { base_resp?: unknown }).base_resp;
  if (!baseResp || typeof baseResp !== "object") return undefined;
  const code = (baseResp as { status_code?: unknown }).status_code;
  if (typeof code === "number" && code !== 0) {
    const rawMsg = (baseResp as { status_msg?: unknown }).status_msg;
    return {
      code,
      message:
        typeof rawMsg === "string" && rawMsg.trim() ? rawMsg.trim() : "MiniMax request failed",
    };
  }
  return undefined;
}

function formatVoiceDescription(raw: unknown): string | undefined {
  const joined =
    typeof raw === "string"
      ? raw.trim()
      : Array.isArray(raw)
        ? raw
            .filter(
              (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
            )
            .map((entry) => entry.trim())
            .join(" ")
        : "";
  if (!joined) return undefined;
  return joined.length > 120 ? `${joined.slice(0, 119)}…` : joined;
}

function parseMiniMaxVoices(body: unknown): VoiceInfo[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  // Show user's cloned/generated voices ahead of built-in system voices.
  const buckets = [record.voice_cloning, record.voice_generation, record.system_voice];
  const voices: VoiceInfo[] = [];
  const seen = new Set<string>();
  for (const bucket of buckets) {
    if (!Array.isArray(bucket)) continue;
    for (const item of bucket) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const id = typeof entry.voice_id === "string" ? entry.voice_id.trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const rawName = typeof entry.voice_name === "string" ? entry.voice_name.trim() : "";
      const description = formatVoiceDescription(entry.description);
      voices.push({
        id,
        label: rawName || id,
        ...(description ? { description } : {}),
      });
    }
  }
  return voices;
}

/** Speech synthesis and live voice listing through MiniMax's `get_voice` and `t2a_v2` APIs. */
export class MiniMaxVoiceProvider implements VoiceProvider {
  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: "minimax",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: true, synthesize: true, transcribe: false },
    };
  }

  async verify(apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    try {
      const res = await fetch(`${API}/get_voice`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ voice_type: "system" }),
        signal: deadlineSignal(15_000, context.signal),
      });
      const body = await readVoiceJson(res);
      if (!res.ok) {
        return {
          ok: false,
          message: voiceRequestError(res.status, PROVIDER, "checking key", body).message,
        };
      }
      const apiErr = readMiniMaxBaseRespError(body);
      if (apiErr) {
        return { ok: false, message: `${PROVIDER} (${apiErr.code}): ${apiErr.message}` };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async listVoices(apiKey: string, context: AdapterContext): Promise<VoiceInfo[]> {
    const res = await fetch(`${API}/get_voice`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ voice_type: "all" }),
      signal: deadlineSignal(20_000, context.signal),
    });
    const body = await readVoiceJson(res, { requireValid: res.ok });
    if (!res.ok) throw voiceRequestError(res.status, PROVIDER, "listing voices", body);
    const apiErr = readMiniMaxBaseRespError(body);
    if (apiErr) throw new Error(`${PROVIDER} (${apiErr.code}): ${apiErr.message}`);
    return parseMiniMaxVoices(body);
  }

  async synthesize(request: VoiceSynthesizeRequest, context: AdapterContext): Promise<SpeechClip> {
    const signal = deadlineSignal(60_000, request.signal ?? context.signal);
    const res = await fetch(`${API}/t2a_v2`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${request.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: request.model || TTS_MODEL,
        text: request.text,
        stream: false,
        voice_setting: {
          voice_id: request.voiceId || DEFAULT_VOICE_ID,
          speed: 1.0,
          vol: 1.0,
          pitch: 0,
        },
        audio_setting: {
          sample_rate: 32000,
          bitrate: 128000,
          format: "mp3",
          channel: 1,
        },
      }),
      signal,
    });
    const body = await readVoiceJson(res, { requireValid: res.ok });
    if (!res.ok) throw voiceRequestError(res.status, PROVIDER, "speaking", body);
    const apiErr = readMiniMaxBaseRespError(body);
    if (apiErr) throw new Error(`${PROVIDER} (${apiErr.code}): ${apiErr.message}`);

    const data = body && typeof body === "object" ? (body as { data?: unknown }).data : undefined;
    const hex = data && typeof data === "object" ? (data as { audio?: unknown }).audio : undefined;
    if (typeof hex !== "string" || !hex.trim()) {
      throw new Error("MiniMax returned no audio data.");
    }
    const bytes = new Uint8Array(Buffer.from(hex.trim(), "hex"));
    if (bytes.byteLength === 0) {
      throw new Error("MiniMax returned empty audio data.");
    }
    const traceId =
      body &&
      typeof body === "object" &&
      typeof (body as { trace_id?: unknown }).trace_id === "string"
        ? (body as { trace_id: string }).trace_id
        : undefined;
    return {
      ...(traceId ? { providerRequestId: traceId } : {}),
      bytes,
      mimeType: "audio/mpeg",
    };
  }
}

export const minimaxVoice: VoiceProviderDefinition = {
  catalog: {
    name: "MiniMax",
    description: "Expressive multilingual speech with system and cloned voices.",
    transcribe: false,
    speechModel: true,
    speechModels: false,
    freeformVoice: true,
    modelConnection: true,
  },
  create: () => new MiniMaxVoiceProvider(),
};
