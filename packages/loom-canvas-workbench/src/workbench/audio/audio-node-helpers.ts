import type { LoomMediaAudioMode } from "@designpod/canvas-contracts/ipc";
import { projectFileUrl } from "../../platform/api-base";
import type { CanvasMediaModel } from "../../platform/media-catalog";
import type { BasicCanvasNodeData, CanvasAudioResult, CanvasBasicNode } from "../BasicCanvasNode";
import {
  classifyCanvasAttachmentMedia,
  extractReadableCanvasAttachmentText,
} from "../canvas-linked-attachments";

export const AUDIO_CARD_DEFAULT_WIDTH = 420;
export const AUDIO_CARD_DEFAULT_HEIGHT = 224;
export const AUDIO_CARD_MIN_WIDTH = 340;
export const AUDIO_CARD_MIN_HEIGHT = 188;

export type AudioComposerMode = "music" | "speech";

export function normalizeAudioMode(raw: unknown): LoomMediaAudioMode {
  return raw === "sfx" || raw === "speech" ? raw : "music";
}

export function normalizeAudioComposerMode(raw: unknown): AudioComposerMode {
  return raw === "speech" ? "speech" : "music";
}

export function audioPromptPlaceholder(mode: AudioComposerMode, isZh: boolean): string {
  if (mode === "speech") {
    return isZh ? "输入要朗读的口播或旁白文案…" : "Enter the script or narration to speak...";
  }
  return isZh
    ? "描述想要的音乐风格、情绪、乐器或时长…"
    : "Describe music style, mood, instruments, or duration...";
}

export function selectVisibleMusicModels(
  models: readonly CanvasMediaModel[],
  mode: "music" | "sfx",
): CanvasMediaModel[] {
  if (models.length <= 1) return [...models];
  const score = (model: CanvasMediaModel): number => {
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

export function mergeAudioResults(node: CanvasBasicNode): CanvasAudioResult[] {
  const byId = new Map<string, CanvasAudioResult>();
  for (const item of node.audioResults ?? []) {
    byId.set(item.id, item);
  }
  const legacyPath = node.projectFilePath?.trim();
  if (legacyPath && ![...byId.values()].some((item) => item.path === legacyPath)) {
    const legacyId = node.audioTask?.id || `legacy-${node.id}`;
    byId.set(legacyId, {
      id: legacyId,
      path: legacyPath,
      mime: node.sourceMime || "audio/mpeg",
      createdAt: node.audioTask?.createdAt ?? 0,
      mode: normalizeAudioMode(node.audioTask?.mode ?? node.audioMode),
      model: node.audioTask?.model ?? "",
      provider: node.audioTask?.provider ?? "",
      ...(node.audioTask?.voiceId ? { voiceId: node.audioTask.voiceId } : {}),
      ...(typeof node.audioTask?.length === "number" ? { length: node.audioTask.length } : {}),
      ...(node.audioTask?.routeReason ? { routeReason: node.audioTask.routeReason } : {}),
      ...(node.audioTask?.routeSource ? { routeSource: node.audioTask.routeSource } : {}),
    });
  }
  return [...byId.values()].sort((left, right) => left.createdAt - right.createdAt);
}

export function buildAudioPromptFromNode(node: CanvasBasicNode, draft: string): string {
  const trimmed = draft.trim();
  const linkedTexts = (node.linkedAttachments ?? [])
    .filter(
      (att) =>
        att.mimeType.startsWith("text/") &&
        typeof att.content === "string" &&
        att.content.trim().length > 0,
    )
    .map((att) => att.content!.trim());
  if (!linkedTexts.length) return trimmed;
  if (!trimmed) return linkedTexts.join("\n\n");
  return `${trimmed}\n\n${linkedTexts.join("\n\n")}`;
}

export async function resolveAudioGenerationPrompt(
  data: BasicCanvasNodeData,
  draftText: string,
): Promise<string> {
  const sources = (data.node.linkedAttachments ?? []).filter((attachment) => {
    const kind = classifyCanvasAttachmentMedia(attachment);
    return kind === "text" || kind === "file";
  });
  const resolved = await Promise.all(
    sources.map(async (attachment) => {
      if (attachment.validationError) throw new Error(attachment.validationError);
      const raw =
        attachment.content !== undefined
          ? attachment.content
          : await (async () => {
              const response = await fetch(projectFileUrl(attachment.path));
              if (!response.ok) {
                throw new Error(`Failed to read linked source "${attachment.name}"`);
              }
              return response.text();
            })();
      return extractReadableCanvasAttachmentText(raw, attachment.mimeType, attachment.path, 4_000);
    }),
  );
  const parts = [draftText.trim(), ...resolved.map((text) => text.trim()).filter(Boolean)];
  return parts.filter(Boolean).join("\n\n");
}

export function formatClockTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Deterministic organic waveform heights (0.22..1.0) keyed by track id/path. */
export function computeWaveformBars(seed: string, count = 28): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    hash ^= i * 31 + 17;
    hash = Math.imul(hash, 16777619);
    const rand = ((hash >>> 0) % 1000) / 1000;
    const pos = i / Math.max(1, count - 1);
    const envelope = 0.45 + 0.55 * Math.sin(pos * Math.PI);
    const value = Math.max(0.22, Math.min(1, envelope * (0.4 + 0.6 * rand)));
    bars.push(Number(value.toFixed(3)));
  }
  return bars;
}

export async function downloadAudioResult(path: string, title: string): Promise<void> {
  const response = await fetch(projectFileUrl(path));
  if (!response.ok) {
    throw new Error(`Failed to download audio (${response.status})`);
  }
  const blob = await response.blob();
  const ext = path.split(".").pop() || "mp3";
  const safeBase = (title || "audio").replace(/[\\/:*?"<>|]+/g, "").trim() || "audio";
  const filename = safeBase.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
    ? safeBase
    : `${safeBase}.${ext}`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
