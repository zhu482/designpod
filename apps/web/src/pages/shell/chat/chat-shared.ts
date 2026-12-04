import { t } from "@lingui/core/macro";
import type { ThreadMessage } from "@opendesignbot/contracts";
import { previewMessageText as previewText } from "@opendesignbot/core";
import { parseUserMessageDisplay } from "../../../lib/loom/chat-message-display";

export type PendingAttachment = {
  id: string;
  threadKey: string;
  file: File;
  previewUrl?: string;
};

/** Identity colour for bots the roster no longer knows about. */
export const FALLBACK_BOT_COLOR = "#85858A";

export function previewMessageText(message: ThreadMessage): string {
  const raw = previewText(message, {
    photo: t`Photo`,
    attachment: t`Attachment`,
    message: t`Message`,
  });
  if (message.role !== "user") return raw;
  return parseUserMessageDisplay(raw).body;
}
