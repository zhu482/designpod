import { t } from "@lingui/core/macro";
import {
  computeCreationZonePlacement,
  computeMoodboardPlacement,
  estimateCanvasImageDisplaySize,
  extractCanvasViewportHint,
  MODALITY_LANE_GAP_X,
  MOODBOARD_BUFFER_TO_CREATION,
  MOODBOARD_COL_GAP,
  MOODBOARD_COL_WIDTH,
  MOODBOARD_COLS,
  MOODBOARD_LABEL_CLEARANCE,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
  MOODBOARD_ROW_GAP,
  MOODBOARD_STRIDE_X,
  type CanvasArtifactGroup,
  type CanvasLayoutBox,
  type CanvasPlacementZone,
  type CanvasViewportHint,
  type CreationPlacementOptions,
  type ExistingCanvasBasicNodeLike,
  type ExistingCanvasGroupLike,
  type ExistingCanvasImageLike,
} from "@designpod/canvas-contracts/canvas-layout";
import type { ThreadMessage } from "@designpod/contracts";
import { classifyImportableFile, type SyncableModality } from "./chat-file-parser";

export type ChatCanvasSyncKind = SyncableModality | "whiteboard";
export type ChatCanvasSyncZone = CanvasPlacementZone;

export type SyncableChatItem = {
  readonly cardId: string;
  readonly artifactId: string;
  readonly kind: ChatCanvasSyncKind;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly zone: ChatCanvasSyncZone;
  readonly messageId: string;
};

export {
  extractCanvasViewportHint,
  MODALITY_LANE_GAP_X,
  MOODBOARD_BUFFER_TO_CREATION,
  MOODBOARD_COL_GAP,
  MOODBOARD_COL_WIDTH,
  MOODBOARD_COLS,
  MOODBOARD_LABEL_CLEARANCE,
  MOODBOARD_ORIGIN_Y,
  MOODBOARD_RIGHT_EDGE,
  MOODBOARD_ROW_GAP,
  MOODBOARD_STRIDE_X,
  type CanvasArtifactGroup,
  type CanvasLayoutBox,
  type CanvasViewportHint,
  type CreationPlacementOptions,
  type ExistingCanvasBasicNodeLike,
  type ExistingCanvasGroupLike,
  type ExistingCanvasImageLike,
};

export function chatImageCardId(artifactId: string): string {
  return `chat-img-${artifactId}`;
}

export function chatMoodboardHashCardId(hash16: string): string {
  return `chat-mb-${hash16}`;
}

export function chatFileCardId(artifactId: string, kind: ChatCanvasSyncKind): string {
  if (kind === "image") return chatImageCardId(artifactId);
  return `chat-${kind}-${artifactId}`;
}

export async function computeBytesShortHash(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
      return Array.from(new Uint8Array(digest))
        .slice(0, 8)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below if subtle digest throws on restricted contexts.
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i]!;
    h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (v + (i & 0xff)), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function estimateImageDisplaySize(
  naturalWidth?: number,
  naturalHeight?: number,
): { width: number; height: number } {
  return estimateCanvasImageDisplaySize(naturalWidth, naturalHeight);
}

/**
 * Invisible 3-column masonry pack for user-uploaded/pasted chat images on the left side
 * of the canvas. Respects cards the user manually dragged outside the moodboard strip.
 */
export function computeMoodboardPosition(
  existingImages: readonly ExistingCanvasImageLike[],
  existingBasicNodes: readonly ExistingCanvasBasicNodeLike[],
  size: { width: number; height: number },
): { x: number; y: number } {
  return computeMoodboardPlacement(
    { images: existingImages, basicNodes: existingBasicNodes },
    size,
  );
}

/**
 * Places AI outputs and user-initiated creation cards via the shared unified layout engine.
 */
export function computeCreationZonePosition(
  existingImages: readonly ExistingCanvasImageLike[],
  existingBasicNodes: readonly ExistingCanvasBasicNodeLike[],
  size: { width: number; height: number },
  options?: CreationPlacementOptions,
  existingInstances?: readonly ExistingCanvasBasicNodeLike[],
  extraGroups?: {
    organizationGroups?: readonly ExistingCanvasGroupLike[];
    imageGroups?: readonly ExistingCanvasGroupLike[];
  },
): { x: number; y: number } {
  return computeCreationZonePlacement(
    {
      images: existingImages,
      basicNodes: existingBasicNodes,
      ...(existingInstances ? { instances: existingInstances } : {}),
      ...(extraGroups?.organizationGroups
        ? { organizationGroups: extraGroups.organizationGroups }
        : {}),
      ...(extraGroups?.imageGroups ? { imageGroups: extraGroups.imageGroups } : {}),
    },
    size,
    options,
  );
}

export function classifyChatFileSyncKind(
  mimeType: string,
  fileName = "",
): "image" | "video" | "text" | "page" | "table" | "audio" | null {
  const kind = classifyImportableFile(mimeType, fileName);
  if (
    kind === "image" ||
    kind === "video" ||
    kind === "text" ||
    kind === "page" ||
    kind === "table" ||
    kind === "audio"
  ) {
    return kind;
  }
  return null;
}

function defaultChatSyncName(kind: ChatCanvasSyncKind): string {
  switch (kind) {
    case "image":
      return t`Image`;
    case "video":
      return t`Video`;
    case "page":
      return t`Webpage`;
    case "table":
      return t`Table`;
    case "chart":
      return t`Chart`;
    case "audio":
      return t`Audio`;
    case "text":
    default:
      return t`Document`;
  }
}

export function collectSyncableChatItems(
  messages: readonly ThreadMessage[],
): SyncableChatItem[] {
  const items: SyncableChatItem[] = [];
  const seenCardIds = new Set<string>();

  for (const message of messages) {
    // Ignore ephemeral live streaming progress rows until the message settles.
    if (!message.id || message.id.startsWith("progress:")) continue;
    const isUser = message.role === "user";

    for (const block of message.blocks) {
      if (block.kind === "image") {
        const cardId = chatImageCardId(block.artifactId);
        if (seenCardIds.has(cardId)) continue;
        seenCardIds.add(cardId);
        items.push({
          cardId,
          artifactId: block.artifactId,
          kind: "image",
          name: block.name || defaultChatSyncName("image"),
          mimeType: block.mimeType,
          zone: isUser ? "moodboard" : "creation",
          messageId: message.id,
        });
      } else if (block.kind === "file") {
        const syncKind = classifyChatFileSyncKind(block.mimeType, block.name);
        if (!syncKind) continue;
        const cardId =
          syncKind === "image"
            ? chatImageCardId(block.artifactId)
            : chatFileCardId(block.artifactId, syncKind);
        if (seenCardIds.has(cardId)) continue;
        seenCardIds.add(cardId);
        items.push({
          cardId,
          artifactId: block.artifactId,
          kind: syncKind,
          name: block.name || defaultChatSyncName(syncKind),
          mimeType: block.mimeType,
          zone: isUser ? "moodboard" : "creation",
          messageId: message.id,
        });
      }
    }
  }

  return items;
}
