import { pickLocaleText } from "../locale-utils";
import type { LoomCanvasObjectReference } from "../types";

export type LoomChatTagKind = "agent" | "skill" | "mcp" | "quote" | "tab" | "thread" | "reasoning" | "canvas";

const UNSAFE_QUOTE_NAME = /[[\]\\`<\r\n]/u;

function encodeChatTagComponent(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function serializeLoomChatTagReference(kind: LoomChatTagKind, name: string, id: string): string {
  const unsafeName =
    kind === "quote" || kind === "tab" || kind === "thread" || kind === "reasoning" || kind === "canvas"
      ? UNSAFE_QUOTE_NAME
      : /[\]\r\n]/u;
  if (name && id && !unsafeName.test(name) && !/[)\r\n]/u.test(id)) {
    return `@[${name}](${kind}:${id})`;
  }
  return `@[${encodeChatTagComponent(name)}](${kind}+uri:${encodeChatTagComponent(id)})`;
}

export function formatReasoningChatTag(label: string, tagRefId: string, locale?: string | null): string {
  return serializeLoomChatTagReference("reasoning", label.trim() || pickLocaleText(locale, "白板", "Whiteboard"), tagRefId);
}

export function parseReasoningTagFilePath(refId: string): string {
  const hashIndex = refId.indexOf("#sel=");
  return hashIndex >= 0 ? refId.slice(0, hashIndex) : refId;
}

export function formatCanvasObjectReferenceText(reference: LoomCanvasObjectReference, locale?: string | null): string {
  const detail = reference.path ? `(${reference.path})` : reference.text.slice(0, 200);
  return pickLocaleText(locale, `[画布卡片：${reference.label}] ${detail}`, `[Canvas Card: ${reference.label}] ${detail}`).trim();
}
