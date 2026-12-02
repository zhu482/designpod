import { buildLoomFileUrl, type LoomCanvasJsonValue } from "@loom/canvas-host/canvas";
import type { CanvasCardRef } from "@rakazo/chat-ui/web";
import { isAttachmentImageMimeType, type ThreadMessage } from "@rakazo/contracts";
import { inferAttachmentMimeType } from "@rakazo/core";
import { toast } from "@rakazo/ui-web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchArtifactBytes, type ArtifactTarget } from "../pages/artifact-open";
import { extractMarkdownFromBytes } from "./chat-file-parser";
import {
  chatFileCardId,
  chatMoodboardHashCardId,
  classifyChatFileSyncKind,
  collectSyncableChatItems,
  computeBytesShortHash,
  computeCreationZonePosition,
  computeMoodboardPosition,
  estimateImageDisplaySize,
  type ChatCanvasSyncKind,
  type ChatCanvasSyncZone,
  type ExistingCanvasBasicNodeLike,
  type ExistingCanvasImageLike,
  type SyncableChatItem,
} from "./chat-canvas-sync-layout";
import { createRakazoLoomBackend } from "./loom-api-client";
import type {
  ChatCanvasLocateTarget,
  PendingAttachmentLocateTarget,
} from "./loom-canvas-navigation";

const SYNC_KNOWN_IDS_KEY = "loomChatSyncKnownIds";

export type PendingSyncAttachment = {
  readonly id: string;
  readonly file: File;
  readonly previewUrl?: string | undefined;
};

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function safeFileExt(
  name: string,
  mimeType: string | undefined,
  kind: ChatCanvasSyncKind,
): string {
  const cleanName = name.split("?")[0]?.split("#")[0] ?? "";
  const dot = cleanName.lastIndexOf(".");
  if (dot > 0 && dot < cleanName.length - 1) {
    const ext = cleanName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (ext.length >= 2 && ext.length <= 6) return ext;
  }
  const lowerMime = (mimeType ?? "").toLowerCase();
  if (lowerMime.includes("png")) return "png";
  if (lowerMime.includes("jpeg") || lowerMime.includes("jpg")) return "jpg";
  if (lowerMime.includes("webp")) return "webp";
  if (lowerMime.includes("gif")) return "gif";
  if (lowerMime.includes("webm")) return "webm";
  if (lowerMime.includes("quicktime")) return "mov";
  switch (kind) {
    case "image":
      return "png";
    case "video":
      return "mp4";
    case "page":
      return "html";
    case "text":
      return "md";
  }
}

function stripExtension(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  return dot > 0 ? trimmed.slice(0, dot) : trimmed;
}

function probeImageDimensions(
  bytes: Uint8Array,
  mimeType?: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined" || typeof URL === "undefined") {
      resolve({ width: 320, height: 240 });
      return;
    }
    const blob = new Blob([new Uint8Array(bytes)], mimeType ? { type: mimeType } : undefined);
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    const finish = (width: number, height: number) => {
      URL.revokeObjectURL(objectUrl);
      resolve({
        width: width > 0 ? width : 320,
        height: height > 0 ? height : 240,
      });
    };
    img.onload = () => finish(img.naturalWidth, img.naturalHeight);
    img.onerror = () => finish(320, 240);
    img.src = objectUrl;
  });
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

type DirectSyncPayload = {
  readonly cardId: string;
  readonly kind: ChatCanvasSyncKind;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly zone: ChatCanvasSyncZone;
  readonly bytes: Uint8Array;
  readonly hash16: string;
};

function resolvePendingAttachmentKind(
  attachment: PendingSyncAttachment,
): { kind: ChatCanvasSyncKind; mimeType: string; zone: ChatCanvasSyncZone } | null {
  const mimeType =
    inferAttachmentMimeType(attachment.file.name, attachment.file.type) || attachment.file.type;
  if (attachment.previewUrl || (mimeType && isAttachmentImageMimeType(mimeType))) {
    return { kind: "image", mimeType: mimeType || "image/png", zone: "moodboard" };
  }
  if (!mimeType) return null;
  const fileKind = classifyChatFileSyncKind(mimeType || "", attachment.file.name);
  if (!fileKind) return null;
  return { kind: fileKind, mimeType: mimeType || "application/octet-stream", zone: "moodboard" };
}

export function useChatCanvasSync({
  agentId,
  projectId,
  artifactTarget,
  messages,
  pendingAttachments = [],
  workspaceMode,
  onOpenCanvasCard,
}: {
  agentId?: string | undefined;
  projectId?: string | undefined;
  artifactTarget?: ArtifactTarget | undefined;
  messages: readonly ThreadMessage[];
  pendingAttachments?: readonly PendingSyncAttachment[];
  workspaceMode: "chat" | "canvas";
  onOpenCanvasCard: (ref: CanvasCardRef) => Promise<void> | void;
}) {
  const backend = useMemo(() => createRakazoLoomBackend({ getAgents: () => [] }), []);
  const [unseenCanvasCount, setUnseenCanvasCount] = useState(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const localKnownRef = useRef<Set<string>>(new Set());
  const artifactCardIdMapRef = useRef<Map<string, string>>(new Map());
  const pendingAttachmentCardIdRef = useRef<Map<string, string>>(new Map());
  const scopeKeyRef = useRef("");
  const workspaceModeRef = useRef(workspaceMode);
  workspaceModeRef.current = workspaceMode;

  const scopeKey = `${agentId ?? ""}::${projectId ?? "default"}`;
  if (scopeKeyRef.current !== scopeKey) {
    scopeKeyRef.current = scopeKey;
    localKnownRef.current = new Set();
    artifactCardIdMapRef.current = new Map();
    pendingAttachmentCardIdRef.current = new Map();
  }

  useEffect(() => {
    setUnseenCanvasCount(0);
  }, [agentId, projectId]);

  useEffect(() => {
    if (workspaceMode === "canvas") {
      setUnseenCanvasCount(0);
    }
  }, [workspaceMode]);

  const appendCardFromBytes = useCallback(
    async (
      spec: {
        cardId: string;
        kind: ChatCanvasSyncKind;
        name: string;
        mimeType?: string | undefined;
        zone: ChatCanvasSyncZone;
        bytes: Uint8Array;
        hash16: string;
        artifactId?: string | undefined;
      },
      nextImages: Array<ExistingCanvasImageLike & Record<string, unknown>>,
      nextBasicNodes: Array<ExistingCanvasBasicNodeLike & Record<string, unknown>>,
    ) => {
      if (!agentId) return;
      const ext = safeFileExt(spec.name, spec.mimeType, spec.kind);
      const folder = spec.zone === "moodboard" ? "chat-sync/moodboard" : "chat-sync/outputs";
      const stem = spec.artifactId ?? spec.hash16;
      const relPath =
        spec.kind === "text" ? `${folder}/${stem}.md` : `${folder}/${stem}.${ext}`;

      if (spec.kind === "image") {
        await backend.writeFile({
          agentId,
          path: relPath,
          base64: bytesToBase64(spec.bytes),
        });
        const natural = await probeImageDimensions(spec.bytes, spec.mimeType);
        const displaySize = estimateImageDisplaySize(natural.width, natural.height);
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, displaySize)
            : computeCreationZonePosition(nextImages, nextBasicNodes, displaySize, {
                artifactGroup: "image",
              });
        nextImages.push({
          id: spec.cardId,
          name: spec.name,
          path: relPath,
          src: buildLoomFileUrl(agentId, relPath),
          x: pos.x,
          y: pos.y,
          naturalWidth: natural.width,
          naturalHeight: natural.height,
          status: "ready",
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (spec.kind === "video") {
        await backend.writeFile({
          agentId,
          path: relPath,
          base64: bytesToBase64(spec.bytes),
        });
        const width = 384;
        const height = 216;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : computeCreationZonePosition(nextImages, nextBasicNodes, { width, height }, {
                artifactGroup: "video",
              });
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "video",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || "视频",
          projectFilePath: relPath,
          sourceMime: spec.mimeType || "video/mp4",
          activeVideoResultId: spec.cardId,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
          videoResults: [
            {
              id: spec.cardId,
              path: relPath,
              createdAt: Date.now(),
              model: "chat",
              aspect: "16:9",
              length: 5,
              resolution: "720p",
            },
          ],
        });
      } else if (spec.kind === "page") {
        const text = new TextDecoder("utf-8", { fatal: false }).decode(spec.bytes);
        await backend.writeFile({
          agentId,
          path: relPath,
          text,
        });
        const width = 480;
        const height = 340;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : computeCreationZonePosition(nextImages, nextBasicNodes, { width, height }, {
                artifactGroup: "page",
              });
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "page",
          artifactFormat: "html",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || "网页预览",
          projectFilePath: relPath,
          text,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else {
        const text = await extractMarkdownFromBytes(spec.bytes, spec.name, spec.mimeType);
        await backend.writeFile({
          agentId,
          path: relPath,
          text,
        });
        const width = 420;
        const height = 380;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : computeCreationZonePosition(nextImages, nextBasicNodes, { width, height }, {
                artifactGroup: "text",
              });
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "text",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || "文档",
          projectFilePath: relPath,
          text,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      }
    },
    [agentId, backend],
  );

  const syncPayloadsDirect = useCallback(
    async (
      payloads: readonly DirectSyncPayload[],
      options?: { forceRestore?: boolean },
    ): Promise<{ addedCount: number; restoredCount: number; resolvedCardIds: string[] }> => {
      if (!agentId || payloads.length === 0) {
        return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
      }
      const forceRestore = Boolean(options?.forceRestore);
      const currentScope = `${agentId}::${projectId ?? "default"}`;

      const runSync = async (): Promise<{
        addedCount: number;
        restoredCount: number;
        resolvedCardIds: string[];
      }> => {
        if (scopeKeyRef.current !== currentScope) {
          return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
        }

        const attemptPatch = async (
          retryOnConflict: boolean,
        ): Promise<{ addedCount: number; restoredCount: number; resolvedCardIds: string[] }> => {
          const snapshot = await backend.getCanvasState(agentId, projectId);
          if (scopeKeyRef.current !== currentScope) {
            return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
          }

          const remoteState = snapshot.state ?? {};
          const existingImages = asArray<ExistingCanvasImageLike & Record<string, unknown>>(
            remoteState.workbenchImages,
          );
          const existingBasicNodes = asArray<ExistingCanvasBasicNodeLike & Record<string, unknown>>(
            remoteState.workbenchBasicNodes,
          );
          const remoteKnownIds = asStringArray(remoteState[SYNC_KNOWN_IDS_KEY]);
          const knownSet = new Set<string>(remoteKnownIds);

          const nextImages = [...existingImages];
          const nextBasicNodes = [...existingBasicNodes];
          const nextKnownSet = new Set(remoteKnownIds);
          const resolvedCardIds: string[] = [];
          let addedCount = 0;
          let restoredCount = 0;

          for (const item of payloads) {
            const matchInImages = nextImages.find(
              (img) =>
                img.id === item.cardId ||
                (typeof img.chatSyncHash === "string" && img.chatSyncHash === item.hash16),
            );
            const matchInBasic = nextBasicNodes.find(
              (node) =>
                node.id === item.cardId ||
                (typeof node.chatSyncHash === "string" && node.chatSyncHash === item.hash16),
            );
            const existing = matchInImages ?? matchInBasic;
            if (existing && typeof existing.id === "string") {
              localKnownRef.current.add(item.cardId);
              resolvedCardIds.push(existing.id);
              continue;
            }
            if (!forceRestore && (knownSet.has(item.cardId) || localKnownRef.current.has(item.cardId))) {
              resolvedCardIds.push(item.cardId);
              continue;
            }

            const wasPreviouslyKnown = knownSet.has(item.cardId);
            await appendCardFromBytes(item, nextImages, nextBasicNodes);
            nextKnownSet.add(item.cardId);
            localKnownRef.current.add(item.cardId);
            resolvedCardIds.push(item.cardId);
            addedCount += 1;
            if (wasPreviouslyKnown) restoredCount += 1;
          }

          if (addedCount === 0) {
            return { addedCount: 0, restoredCount: 0, resolvedCardIds };
          }

          try {
            await backend.patchCanvasState({
              agentId,
              ...(projectId ? { projectId } : {}),
              changes: {
                workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
                workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
                [SYNC_KNOWN_IDS_KEY]: Array.from(nextKnownSet),
              },
              base: {
                ...(remoteState.workbenchImages !== undefined
                  ? { workbenchImages: remoteState.workbenchImages }
                  : {}),
                ...(remoteState.workbenchBasicNodes !== undefined
                  ? { workbenchBasicNodes: remoteState.workbenchBasicNodes }
                  : {}),
                ...(remoteState[SYNC_KNOWN_IDS_KEY] !== undefined
                  ? { [SYNC_KNOWN_IDS_KEY]: remoteState[SYNC_KNOWN_IDS_KEY] }
                  : {}),
              },
              expectedRevision: snapshot.revision,
            });
            window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
            return { addedCount, restoredCount, resolvedCardIds };
          } catch (error) {
            if (retryOnConflict) {
              return attemptPatch(false);
            }
            throw error;
          }
        };

        return attemptPatch(true);
      };

      const task = queueRef.current.then(runSync, runSync);
      queueRef.current = task.catch(() => ({
        addedCount: 0,
        restoredCount: 0,
        resolvedCardIds: [],
      }));
      return task;
    },
    [agentId, appendCardFromBytes, backend, projectId],
  );

  const syncItemsToCanvas = useCallback(
    async (
      items: readonly SyncableChatItem[],
      options?: { forceRestore?: boolean; fetchTarget?: ArtifactTarget | undefined },
    ): Promise<{ addedCount: number; restoredCount: number; resolvedCardIds: string[] }> => {
      if (!agentId || items.length === 0) {
        return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
      }
      const forceRestore = Boolean(options?.forceRestore);
      const currentScope = `${agentId}::${projectId ?? "default"}`;

      const runSync = async (): Promise<{
        addedCount: number;
        restoredCount: number;
        resolvedCardIds: string[];
      }> => {
        if (scopeKeyRef.current !== currentScope) {
          return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
        }

        const attemptPatch = async (
          retryOnConflict: boolean,
        ): Promise<{ addedCount: number; restoredCount: number; resolvedCardIds: string[] }> => {
          const snapshot = await backend.getCanvasState(agentId, projectId);
          if (scopeKeyRef.current !== currentScope) {
            return { addedCount: 0, restoredCount: 0, resolvedCardIds: [] };
          }

          const remoteState = snapshot.state ?? {};
          const existingImages = asArray<ExistingCanvasImageLike & Record<string, unknown>>(
            remoteState.workbenchImages,
          );
          const existingBasicNodes = asArray<ExistingCanvasBasicNodeLike & Record<string, unknown>>(
            remoteState.workbenchBasicNodes,
          );
          const remoteKnownIds = asStringArray(remoteState[SYNC_KNOWN_IDS_KEY]);
          const knownSet = new Set<string>(remoteKnownIds);

          const findCardForArtifact = (
            cardId: string,
            artifactId: string,
          ): (Record<string, unknown> & { id: string }) | undefined => {
            for (const img of existingImages) {
              if (typeof img.id !== "string" || !img.id) continue;
              const linkedIds = asStringArray(img.chatArtifactIds);
              if (img.id === cardId || linkedIds.includes(artifactId)) {
                return img as Record<string, unknown> & { id: string };
              }
            }
            for (const node of existingBasicNodes) {
              if (typeof node.id !== "string" || !node.id) continue;
              const linkedIds = asStringArray(node.chatArtifactIds);
              if (node.id === cardId || linkedIds.includes(artifactId)) {
                return node as Record<string, unknown> & { id: string };
              }
            }
            return undefined;
          };

          const resolvedCardIds: string[] = [];
          const pendingItems: SyncableChatItem[] = [];

          for (const item of items) {
            const matched = findCardForArtifact(item.cardId, item.artifactId);
            if (matched) {
              localKnownRef.current.add(item.cardId);
              artifactCardIdMapRef.current.set(item.artifactId, matched.id);
              resolvedCardIds.push(matched.id);
              continue;
            }
            if (!forceRestore && (knownSet.has(item.cardId) || localKnownRef.current.has(item.cardId))) {
              resolvedCardIds.push(artifactCardIdMapRef.current.get(item.artifactId) ?? item.cardId);
              continue;
            }
            pendingItems.push(item);
          }

          if (pendingItems.length === 0) {
            return { addedCount: 0, restoredCount: 0, resolvedCardIds };
          }

          const nextImages = [...existingImages];
          const nextBasicNodes = [...existingBasicNodes];
          const nextKnownSet = new Set(remoteKnownIds);
          let addedCount = 0;
          let restoredCount = 0;
          let metadataUpdated = false;

          const target: ArtifactTarget = options?.fetchTarget ?? artifactTarget ?? { botId: agentId };

          for (const item of pendingItems) {
            const wasPreviouslyKnown = knownSet.has(item.cardId);
            try {
              const bytes = await fetchArtifactBytes(target, item.artifactId);
              const hash16 = await computeBytesShortHash(bytes);

              // Check hash-based deduplication against pending draft cards synced on upload
              const hashMatchImgIdx = nextImages.findIndex(
                (img) => typeof img.chatSyncHash === "string" && img.chatSyncHash === hash16,
              );
              const hashMatchBasicIdx =
                hashMatchImgIdx === -1
                  ? nextBasicNodes.findIndex(
                      (node) => typeof node.chatSyncHash === "string" && node.chatSyncHash === hash16,
                    )
                  : -1;

              if (hashMatchImgIdx !== -1) {
                const matched = nextImages[hashMatchImgIdx]!;
                const matchedId = typeof matched.id === "string" ? matched.id : item.cardId;
                const prevArtifacts = asStringArray(matched.chatArtifactIds);
                if (!prevArtifacts.includes(item.artifactId)) {
                  nextImages[hashMatchImgIdx] = {
                    ...matched,
                    chatArtifactIds: [...prevArtifacts, item.artifactId],
                  };
                  metadataUpdated = true;
                }
                nextKnownSet.add(item.cardId);
                localKnownRef.current.add(item.cardId);
                artifactCardIdMapRef.current.set(item.artifactId, matchedId);
                resolvedCardIds.push(matchedId);
                continue;
              }

              if (hashMatchBasicIdx !== -1) {
                const matched = nextBasicNodes[hashMatchBasicIdx]!;
                const matchedId = typeof matched.id === "string" ? matched.id : item.cardId;
                const prevArtifacts = asStringArray(matched.chatArtifactIds);
                if (!prevArtifacts.includes(item.artifactId)) {
                  nextBasicNodes[hashMatchBasicIdx] = {
                    ...matched,
                    chatArtifactIds: [...prevArtifacts, item.artifactId],
                  };
                  metadataUpdated = true;
                }
                nextKnownSet.add(item.cardId);
                localKnownRef.current.add(item.cardId);
                artifactCardIdMapRef.current.set(item.artifactId, matchedId);
                resolvedCardIds.push(matchedId);
                continue;
              }

              await appendCardFromBytes(
                {
                  cardId: item.cardId,
                  kind: item.kind,
                  name: item.name,
                  mimeType: item.mimeType,
                  zone: item.zone,
                  bytes,
                  hash16,
                  artifactId: item.artifactId,
                },
                nextImages,
                nextBasicNodes,
              );

              nextKnownSet.add(item.cardId);
              localKnownRef.current.add(item.cardId);
              artifactCardIdMapRef.current.set(item.artifactId, item.cardId);
              resolvedCardIds.push(item.cardId);
              addedCount += 1;
              if (wasPreviouslyKnown) restoredCount += 1;
            } catch {
              if (!forceRestore) {
                localKnownRef.current.add(item.cardId);
              }
            }
          }

          if (addedCount === 0 && !metadataUpdated) {
            return { addedCount: 0, restoredCount: 0, resolvedCardIds };
          }

          try {
            await backend.patchCanvasState({
              agentId,
              ...(projectId ? { projectId } : {}),
              changes: {
                workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
                workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
                [SYNC_KNOWN_IDS_KEY]: Array.from(nextKnownSet),
              },
              base: {
                ...(remoteState.workbenchImages !== undefined
                  ? { workbenchImages: remoteState.workbenchImages }
                  : {}),
                ...(remoteState.workbenchBasicNodes !== undefined
                  ? { workbenchBasicNodes: remoteState.workbenchBasicNodes }
                  : {}),
                ...(remoteState[SYNC_KNOWN_IDS_KEY] !== undefined
                  ? { [SYNC_KNOWN_IDS_KEY]: remoteState[SYNC_KNOWN_IDS_KEY] }
                  : {}),
              },
              expectedRevision: snapshot.revision,
            });
            window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
            return { addedCount, restoredCount, resolvedCardIds };
          } catch (error) {
            if (retryOnConflict) {
              return attemptPatch(false);
            }
            throw error;
          }
        };

        return attemptPatch(true);
      };

      const task = queueRef.current.then(runSync, runSync);
      queueRef.current = task.catch(() => ({
        addedCount: 0,
        restoredCount: 0,
        resolvedCardIds: [],
      }));
      return task;
    },
    [agentId, appendCardFromBytes, artifactTarget, backend, projectId],
  );

  // 1. Instant sync whenever the user pastes/picks an attachment in the composer.
  const pendingSignature = useMemo(
    () => pendingAttachments.map((item) => item.id).join("|"),
    [pendingAttachments],
  );

  useEffect(() => {
    if (!agentId || pendingAttachments.length === 0) return;
    const uncached = pendingAttachments.filter(
      (item) => !pendingAttachmentCardIdRef.current.has(item.id),
    );
    if (uncached.length === 0) return;

    let cancelled = false;
    void (async () => {
      const payloads: DirectSyncPayload[] = [];
      const attachmentIds: string[] = [];

      for (const att of uncached) {
        const resolved = resolvePendingAttachmentKind(att);
        if (!resolved) {
          pendingAttachmentCardIdRef.current.set(att.id, "");
          continue;
        }
        try {
          const buffer = await att.file.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          const hash16 = await computeBytesShortHash(bytes);
          const cardId =
            resolved.kind === "image"
              ? chatMoodboardHashCardId(hash16)
              : chatFileCardId(`mb-${hash16}`, resolved.kind);
          pendingAttachmentCardIdRef.current.set(att.id, cardId);
          attachmentIds.push(att.id);
          payloads.push({
            cardId,
            kind: resolved.kind,
            name: att.file.name,
            mimeType: resolved.mimeType,
            zone: resolved.zone,
            bytes,
            hash16,
          });
        } catch {
          // Leave retryable on click-locate.
        }
      }

      if (cancelled || payloads.length === 0) return;
      const result = await syncPayloadsDirect(payloads);
      if (cancelled) return;
      for (let i = 0; i < attachmentIds.length; i += 1) {
        const mapped = result.resolvedCardIds[i];
        if (mapped) {
          pendingAttachmentCardIdRef.current.set(attachmentIds[i]!, mapped);
        }
      }

      const lastCardId = result.resolvedCardIds.at(-1);
      if (result.addedCount > 0) {
        if (workspaceModeRef.current === "canvas" && lastCardId) {
          // User uploaded directly inside Canvas mode: smoothly focus & flash the new moodboard card!
          window.dispatchEvent(
            new CustomEvent("loom:locate-canvas-node", { detail: { nodeId: lastCardId } }),
          );
        } else if (workspaceModeRef.current === "chat") {
          setUnseenCanvasCount((prev) => prev + result.addedCount);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [agentId, pendingAttachments, pendingSignature, projectId, syncPayloadsDirect]);

  // 2. Sync committed chat message images & files in background.
  const syncableItems = useMemo(() => collectSyncableChatItems(messages), [messages]);
  const syncSignature = useMemo(
    () => syncableItems.map((item) => item.cardId).join("|"),
    [syncableItems],
  );

  useEffect(() => {
    if (!agentId || syncableItems.length === 0) return;
    const unsynced = syncableItems.filter((item) => !localKnownRef.current.has(item.cardId));
    if (unsynced.length === 0) return;

    void syncItemsToCanvas(unsynced)
      .then(({ addedCount }) => {
        if (addedCount > 0 && workspaceModeRef.current === "chat") {
          setUnseenCanvasCount((prev) => prev + addedCount);
        }
      })
      .catch(() => undefined);
  }, [agentId, projectId, syncSignature, syncItemsToCanvas, syncableItems]);

  const locateChatArtifact = useCallback(
    async (target: ChatCanvasLocateTarget) => {
      let resolvedId = artifactCardIdMapRef.current.get(target.artifactId) ?? target.cardId;
      if (agentId) {
        try {
          const result = await syncItemsToCanvas(
            [
              {
                cardId: target.cardId,
                artifactId: target.artifactId,
                kind: target.kind,
                name: target.name,
                mimeType: target.mimeType,
                zone: target.zone,
                messageId: "locate",
              },
            ],
            { forceRestore: true, fetchTarget: target.artifactTarget },
          );
          if (result.resolvedCardIds[0]) {
            resolvedId = result.resolvedCardIds[0];
          }
          if (result.restoredCount > 0) {
            toast.success("已重新放回画布并定位");
          }
        } catch {
          toast.error("同步到画布失败，正在尝试定位");
        }
      }

      await onOpenCanvasCard({
        projectId: projectId || "active",
        cardId: resolvedId,
      });
    },
    [agentId, onOpenCanvasCard, projectId, syncItemsToCanvas],
  );

  const locatePendingAttachment = useCallback(
    async (attachment: PendingAttachmentLocateTarget) => {
      const resolvedKind = resolvePendingAttachmentKind({
        id: attachment.id,
        file: attachment.file,
        previewUrl: attachment.file.type.startsWith("image/") ? "preview" : undefined,
      });
      if (!resolvedKind) return;

      let resolvedId = pendingAttachmentCardIdRef.current.get(attachment.id) || "";
      if (agentId) {
        try {
          const bytes = new Uint8Array(await attachment.file.arrayBuffer());
          const hash16 = await computeBytesShortHash(bytes);
          const candidateCardId =
            resolvedId ||
            (resolvedKind.kind === "image"
              ? chatMoodboardHashCardId(hash16)
              : chatFileCardId(`mb-${hash16}`, resolvedKind.kind));
          const result = await syncPayloadsDirect(
            [
              {
                cardId: candidateCardId,
                kind: resolvedKind.kind,
                name: attachment.file.name,
                mimeType: resolvedKind.mimeType,
                zone: resolvedKind.zone,
                bytes,
                hash16,
              },
            ],
            { forceRestore: true },
          );
          resolvedId = result.resolvedCardIds[0] ?? candidateCardId;
          pendingAttachmentCardIdRef.current.set(attachment.id, resolvedId);
          if (result.restoredCount > 0) {
            toast.success("已放回画布并定位");
          }
        } catch {
          toast.error("同步到画布失败，正在尝试定位");
        }
      }

      if (resolvedId) {
        await onOpenCanvasCard({
          projectId: projectId || "active",
          cardId: resolvedId,
        });
      }
    },
    [agentId, onOpenCanvasCard, projectId, syncPayloadsDirect],
  );

  return {
    unseenCanvasCount,
    locateChatArtifact,
    locatePendingAttachment,
  };
}
