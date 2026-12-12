import { t } from "@lingui/core/macro";
import {
  buildLoomFileUrl,
  REASONING_PREVIEW_VERSION,
  reasoningPreviewPngPath,
} from "@loom/canvas-host";
import type { LoomCanvasJsonValue } from "@loom/canvas-host/canvas";
import { emitLoomCanvasEvent, getCanvasNodeIdForFile } from "@loom/canvas-workbench";
import { svgToPngBlob } from "@opendesignbot/chat-ui/svg-preview";
import type { CanvasCardRef } from "@opendesignbot/chat-ui/web";
import type { ThreadMessage } from "@opendesignbot/contracts";
import { isAttachmentImageMimeType } from "@opendesignbot/contracts";
import { inferAttachmentMimeType } from "@opendesignbot/core";
import { toast } from "@opendesignbot/ui-web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactTarget } from "../pages/artifact-open";
import { fetchArtifactBytes } from "../pages/artifact-open";
import { mutateCanvasStateWithRetry } from "./canvas-state-mutator";
import type {
  CanvasViewportHint,
  ChatCanvasSyncKind,
  ChatCanvasSyncZone,
  ExistingCanvasBasicNodeLike,
  ExistingCanvasGroupLike,
  ExistingCanvasImageLike,
  SyncableChatItem,
} from "./chat-canvas-sync-layout";
import {
  chatFileCardId,
  chatMoodboardHashCardId,
  classifyChatFileSyncKind,
  collectSyncableChatItems,
  computeBytesShortHash,
  computeCreationZonePosition,
  computeMoodboardPosition,
  estimateImageDisplaySize,
  extractCanvasViewportHint,
} from "./chat-canvas-sync-layout";
import type { CanvasTableData } from "./chat-file-parser";
import {
  extractMarkdownFromBytes,
  isBinarySpreadsheetFile,
  isWordDocumentFile,
  parseSpreadsheetBytes,
} from "./chat-file-parser";
import { createOdbLoomBackend } from "./loom-api-client";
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

export type SendToCanvasPayload =
  | { kind: "svg"; source: string; title?: string }
  | { kind: "mermaid"; source: string; svg: string; title?: string }
  | { kind: "whiteboard"; whiteboardJson: string; svg: string; source: string; title?: string }
  | { kind: "html"; source: string; title?: string }
  | { kind: "table"; columns: string[]; rows: string[][]; title?: string }
  | {
      kind: "chart";
      title?: string;
      svg?: string;
      spec?: Record<string, unknown>;
      data?: unknown[];
    }
  | { kind: "document"; title?: string; content: string; format?: "markdown" | "html" };

function safeFileExt(name: string, mimeType: string | undefined, kind: ChatCanvasSyncKind): string {
  const cleanName = name.split("?")[0]?.split("#")[0] ?? "";
  const dot = cleanName.lastIndexOf(".");
  if (dot > 0 && dot < cleanName.length - 1) {
    const ext = cleanName
      .slice(dot + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (ext.length >= 2 && ext.length <= 6) return ext;
  }
  const lowerMime = (mimeType ?? "").toLowerCase();
  if (lowerMime.includes("svg")) return "svg";
  if (lowerMime.includes("png")) return "png";
  if (lowerMime.includes("jpeg") || lowerMime.includes("jpg")) return "jpg";
  if (lowerMime.includes("webp")) return "webp";
  if (lowerMime.includes("gif")) return "gif";
  if (lowerMime.includes("pdf")) return "pdf";
  if (lowerMime.includes("mpeg") || lowerMime.includes("mp3")) return "mp3";
  if (lowerMime.includes("wav")) return "wav";
  if (lowerMime.includes("ogg")) return "ogg";
  if (lowerMime.includes("audio/mp4") || lowerMime.includes("m4a")) return "m4a";
  if (lowerMime.includes("spreadsheetml")) return "xlsx";
  if (lowerMime.includes("ms-excel")) return "xls";
  if (lowerMime.includes("wordprocessingml")) return "docx";
  if (lowerMime.includes("msword")) return "doc";
  if (lowerMime.includes("rtf")) return "rtf";
  if (lowerMime.includes("csv")) return "csv";
  if (lowerMime.includes("webm")) return "webm";
  if (lowerMime.includes("quicktime")) return "mov";
  switch (kind) {
    case "image":
      return "png";
    case "video":
      return "mp4";
    case "page":
      return "html";
    case "table":
      return "csv";
    case "chart":
      return "svg";
    case "audio":
      return "mp3";
    case "whiteboard":
      return "json";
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
  readonly tableData?: CanvasTableData | undefined;
  readonly chartData?:
    | { svg?: string; spec?: Record<string, unknown>; data?: unknown[] }
    | undefined;
  readonly whiteboardSvg?: string | undefined;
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
  const backend = useMemo(() => createOdbLoomBackend({ getAgents: () => [] }), []);
  const [unseenCanvasCount, setUnseenCanvasCount] = useState(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const localKnownRef = useRef<Set<string>>(new Set());
  const artifactCardIdMapRef = useRef<Map<string, string>>(new Map());
  const pendingAttachmentCardIdRef = useRef<Map<string, string>>(new Map());
  const existingCanvasNodeByHashRef = useRef<Map<string, string>>(new Map());
  const scopeKeyRef = useRef("");
  const workspaceModeRef = useRef(workspaceMode);
  workspaceModeRef.current = workspaceMode;

  const scopeKey = `${agentId ?? ""}::${projectId ?? "default"}`;
  if (scopeKeyRef.current !== scopeKey) {
    scopeKeyRef.current = scopeKey;
    localKnownRef.current = new Set();
    artifactCardIdMapRef.current = new Map();
    pendingAttachmentCardIdRef.current = new Map();
    existingCanvasNodeByHashRef.current = new Map();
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
        tableData?: CanvasTableData | undefined;
        chartData?: { svg?: string; spec?: Record<string, unknown>; data?: unknown[] } | undefined;
        whiteboardSvg?: string | undefined;
      },
      nextImages: Array<ExistingCanvasImageLike & Record<string, unknown>>,
      nextBasicNodes: Array<ExistingCanvasBasicNodeLike & Record<string, unknown>>,
      placementContext?: {
        instances?: readonly ExistingCanvasBasicNodeLike[];
        organizationGroups?: readonly ExistingCanvasGroupLike[];
        imageGroups?: readonly ExistingCanvasGroupLike[];
        viewport?: CanvasViewportHint;
      },
    ) => {
      if (!agentId) return;
      const placeInCreation = (
        size: { width: number; height: number },
        artifactGroup: "image" | "video" | "page" | "table" | "chart" | "audio" | "text",
      ) =>
        computeCreationZonePosition(
          nextImages,
          nextBasicNodes,
          size,
          { artifactGroup, viewport: placementContext?.viewport },
          placementContext?.instances,
          {
            organizationGroups: placementContext?.organizationGroups,
            imageGroups: placementContext?.imageGroups,
          },
        );
      const isPdf =
        spec.kind === "text" &&
        (spec.mimeType?.toLowerCase() === "application/pdf" || /\.pdf$/i.test(spec.name));
      const isWord = spec.kind === "text" && isWordDocumentFile(spec.mimeType ?? "", spec.name);
      const ext = safeFileExt(spec.name, spec.mimeType, spec.kind);
      const folder = spec.zone === "moodboard" ? "chat-sync/moodboard" : "chat-sync/outputs";
      const stem = spec.artifactId ?? spec.hash16;
      const relPath =
        spec.kind === "whiteboard"
          ? `${folder}/${stem}.reasoning.json`
          : spec.kind === "text"
            ? isPdf
              ? `${folder}/${stem}.pdf`
              : isWord
                ? `${folder}/${stem}.${ext}`
                : `${folder}/${stem}.md`
            : `${folder}/${stem}.${ext}`;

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
            : placeInCreation(displaySize, "image");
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
            : placeInCreation({ width, height }, "video");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "video",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Video`,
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
            : placeInCreation({ width, height }, "page");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "page",
          artifactFormat: "html",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Web Preview`,
          projectFilePath: relPath,
          text,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (spec.kind === "table") {
        if (isBinarySpreadsheetFile(spec.mimeType ?? "", spec.name)) {
          await backend.writeFile({
            agentId,
            path: relPath,
            base64: bytesToBase64(spec.bytes),
          });
        } else {
          const text = new TextDecoder("utf-8", { fatal: false }).decode(spec.bytes);
          await backend.writeFile({
            agentId,
            path: relPath,
            text,
          });
        }
        const tableData = spec.tableData ??
          (await parseSpreadsheetBytes(spec.bytes, spec.name, spec.mimeType)) ?? {
            columns: [t`Notice`],
            rows: [
              [
                t`No displayable data could be extracted from this spreadsheet (it may be encrypted or empty). The original file is saved and can be downloaded or sent to AI for analysis.`,
              ],
            ],
          };
        const wideTable = tableData.columns.length >= 4 || (tableData.sheets?.length ?? 0) > 1;
        const width = wideTable ? 520 : 460;
        const height = wideTable ? 360 : 320;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "table");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "table",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Spreadsheet`,
          projectFilePath: relPath,
          sourceMime: spec.mimeType || "text/csv",
          tableData,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (spec.kind === "chart") {
        const text =
          spec.chartData?.svg ?? new TextDecoder("utf-8", { fatal: false }).decode(spec.bytes);
        await backend.writeFile({
          agentId,
          path: relPath,
          text,
        });
        const chartData = spec.chartData
          ? {
              ...spec.chartData,
              ...(spec.chartData.svg ? { svgMarkup: spec.chartData.svg } : {}),
            }
          : { svg: text, svgMarkup: text };
        const width = 460;
        const height = 320;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "chart");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "chart",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Chart`,
          projectFilePath: relPath,
          sourceMime: "image/svg+xml",
          chartData,
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (spec.kind === "whiteboard") {
        let text = new TextDecoder("utf-8", { fatal: false }).decode(spec.bytes);
        if (spec.whiteboardSvg) {
          try {
            const pngBlob = await svgToPngBlob(spec.whiteboardSvg, 2, "#ffffff");
            if (pngBlob) {
              const previewPath = reasoningPreviewPngPath(relPath);
              const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
              await backend.writeFile({
                agentId,
                path: previewPath,
                base64: bytesToBase64(pngBytes),
              });
              try {
                const parsed = JSON.parse(text) as Record<string, unknown>;
                parsed.previewPngPath = previewPath;
                parsed.previewVersion = REASONING_PREVIEW_VERSION;
                text = `${JSON.stringify(parsed, null, 2)}\n`;
              } catch {
                // keep original json if non-object
              }
            }
          } catch {
            // Non-fatal: fallback thumbnail renderer handles missing preview PNG.
          }
        }
        await backend.writeFile({
          agentId,
          path: relPath,
          text,
        });
        const width = 540;
        const height = 360;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "chart");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "sketch",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name).replace(/\.reasoning$/i, "") || t`Whiteboard`,
          projectFilePath: relPath,
          sourceMime: "application/json",
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (spec.kind === "audio") {
        await backend.writeFile({
          agentId,
          path: relPath,
          base64: bytesToBase64(spec.bytes),
        });
        const width = 340;
        const height = 168;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "audio");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "audio",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Audio`,
          projectFilePath: relPath,
          sourceMime: spec.mimeType || "audio/mpeg",
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else if (isPdf) {
        await backend.writeFile({
          agentId,
          path: relPath,
          base64: bytesToBase64(spec.bytes),
        });
        const width = 420;
        const height = 520;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "text");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "text",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`PDF Document`,
          projectFilePath: relPath,
          sourceMime: "application/pdf",
          text: "",
          chatSyncZone: spec.zone,
          chatSyncHash: spec.hash16,
          ...(spec.artifactId ? { chatArtifactIds: [spec.artifactId] } : { chatArtifactIds: [] }),
        });
      } else {
        const docxMediaPrefix = `docx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        let docxImgSeq = 0;
        const text = await extractMarkdownFromBytes(spec.bytes, spec.name, spec.mimeType, {
          resolveImageUrl: isWord
            ? async (img) => {
                const imgExt = img.fileName.split(".").pop()?.toLowerCase() || "png";
                const imgPath = `assets/docx-media/${docxMediaPrefix}-${++docxImgSeq}.${imgExt}`;
                await backend.writeFile({
                  agentId,
                  path: imgPath,
                  base64: bytesToBase64(img.bytes),
                });
                return buildLoomFileUrl(agentId, imgPath);
              }
            : undefined,
        });
        if (isWord) {
          await backend.writeFile({
            agentId,
            path: relPath,
            base64: bytesToBase64(spec.bytes),
          });
        } else {
          await backend.writeFile({
            agentId,
            path: relPath,
            text,
          });
        }
        const width = 420;
        const height = 380;
        const pos =
          spec.zone === "moodboard"
            ? computeMoodboardPosition(nextImages, nextBasicNodes, { width, height })
            : placeInCreation({ width, height }, "text");
        nextBasicNodes.push({
          id: spec.cardId,
          kind: "text",
          x: pos.x,
          y: pos.y,
          width,
          height,
          title: stripExtension(spec.name) || t`Document`,
          projectFilePath: relPath,
          ...(isWord && spec.mimeType ? { sourceMime: spec.mimeType } : {}),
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

        return mutateCanvasStateWithRetry({
          backend,
          agentId,
          projectId,
          shouldAbort: () => scopeKeyRef.current !== currentScope,
          plan: async (remoteState) => {
            if (scopeKeyRef.current !== currentScope) {
              return {
                skip: true,
                result: { addedCount: 0, restoredCount: 0, resolvedCardIds: [] },
              };
            }

            const existingImages = asArray<ExistingCanvasImageLike & Record<string, unknown>>(
              remoteState.workbenchImages,
            );
            const existingBasicNodes = asArray<
              ExistingCanvasBasicNodeLike & Record<string, unknown>
            >(remoteState.workbenchBasicNodes);
            const existingInstances = asArray<
              ExistingCanvasBasicNodeLike & Record<string, unknown>
            >(remoteState.workbenchInstances);
            const placementContext = {
              instances: existingInstances,
              organizationGroups: asArray<ExistingCanvasGroupLike & Record<string, unknown>>(
                remoteState.workbenchOrganizationGroups,
              ),
              imageGroups: asArray<ExistingCanvasGroupLike & Record<string, unknown>>(
                remoteState.workbenchImageGroups,
              ),
              viewport: extractCanvasViewportHint(remoteState.workbenchViewport),
            };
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
              if (
                !forceRestore &&
                (knownSet.has(item.cardId) || localKnownRef.current.has(item.cardId))
              ) {
                resolvedCardIds.push(item.cardId);
                continue;
              }

              const wasPreviouslyKnown = knownSet.has(item.cardId);
              await appendCardFromBytes(item, nextImages, nextBasicNodes, placementContext);
              nextKnownSet.add(item.cardId);
              localKnownRef.current.add(item.cardId);
              resolvedCardIds.push(item.cardId);
              addedCount += 1;
              if (wasPreviouslyKnown) restoredCount += 1;
            }

            if (addedCount === 0) {
              return { skip: true, result: { addedCount: 0, restoredCount: 0, resolvedCardIds } };
            }

            return {
              changes: {
                workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
                workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
                [SYNC_KNOWN_IDS_KEY]: Array.from(nextKnownSet),
              },
              result: { addedCount, restoredCount, resolvedCardIds },
            };
          },
        });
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

        return mutateCanvasStateWithRetry({
          backend,
          agentId,
          projectId,
          shouldAbort: () => scopeKeyRef.current !== currentScope,
          plan: async (remoteState) => {
            if (scopeKeyRef.current !== currentScope) {
              return {
                skip: true,
                result: { addedCount: 0, restoredCount: 0, resolvedCardIds: [] },
              };
            }

            const existingImages = asArray<ExistingCanvasImageLike & Record<string, unknown>>(
              remoteState.workbenchImages,
            );
            const existingBasicNodes = asArray<
              ExistingCanvasBasicNodeLike & Record<string, unknown>
            >(remoteState.workbenchBasicNodes);
            const existingInstances = asArray<
              ExistingCanvasBasicNodeLike & Record<string, unknown>
            >(remoteState.workbenchInstances);
            const placementContext = {
              instances: existingInstances,
              organizationGroups: asArray<ExistingCanvasGroupLike & Record<string, unknown>>(
                remoteState.workbenchOrganizationGroups,
              ),
              imageGroups: asArray<ExistingCanvasGroupLike & Record<string, unknown>>(
                remoteState.workbenchImageGroups,
              ),
              viewport: extractCanvasViewportHint(remoteState.workbenchViewport),
            };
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
              if (
                !forceRestore &&
                (knownSet.has(item.cardId) || localKnownRef.current.has(item.cardId))
              ) {
                resolvedCardIds.push(
                  artifactCardIdMapRef.current.get(item.artifactId) ?? item.cardId,
                );
                continue;
              }
              pendingItems.push(item);
            }

            if (pendingItems.length === 0) {
              return { skip: true, result: { addedCount: 0, restoredCount: 0, resolvedCardIds } };
            }

            const nextImages = [...existingImages];
            const nextBasicNodes = [...existingBasicNodes];
            const nextKnownSet = new Set(remoteKnownIds);
            let addedCount = 0;
            let restoredCount = 0;
            let metadataUpdated = false;

            const target: ArtifactTarget = options?.fetchTarget ??
              artifactTarget ?? { botId: agentId };

            for (const item of pendingItems) {
              const wasPreviouslyKnown = knownSet.has(item.cardId);
              try {
                const bytes = await fetchArtifactBytes(target, item.artifactId);
                const hash16 = await computeBytesShortHash(bytes);

                // Check hash-based deduplication against pending draft cards synced on upload
                // and existing canvas cards that were sent to chat via "Add to chat".
                const existingMappedNodeId = existingCanvasNodeByHashRef.current.get(hash16);
                const hashMatchImgIdx = nextImages.findIndex(
                  (img) =>
                    (existingMappedNodeId !== undefined && img.id === existingMappedNodeId) ||
                    (typeof img.chatSyncHash === "string" && img.chatSyncHash === hash16),
                );
                const hashMatchBasicIdx =
                  hashMatchImgIdx === -1
                    ? nextBasicNodes.findIndex(
                        (node) =>
                          (existingMappedNodeId !== undefined &&
                            node.id === existingMappedNodeId) ||
                          (typeof node.chatSyncHash === "string" && node.chatSyncHash === hash16),
                      )
                    : -1;

                if (hashMatchImgIdx !== -1) {
                  const matched = nextImages[hashMatchImgIdx]!;
                  const matchedId = typeof matched.id === "string" ? matched.id : item.cardId;
                  const prevArtifacts = asStringArray(matched.chatArtifactIds);
                  if (!prevArtifacts.includes(item.artifactId) || matched.chatSyncHash !== hash16) {
                    nextImages[hashMatchImgIdx] = {
                      ...matched,
                      chatSyncHash: hash16,
                      chatArtifactIds: prevArtifacts.includes(item.artifactId)
                        ? prevArtifacts
                        : [...prevArtifacts, item.artifactId],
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
                  if (!prevArtifacts.includes(item.artifactId) || matched.chatSyncHash !== hash16) {
                    nextBasicNodes[hashMatchBasicIdx] = {
                      ...matched,
                      chatSyncHash: hash16,
                      chatArtifactIds: prevArtifacts.includes(item.artifactId)
                        ? prevArtifacts
                        : [...prevArtifacts, item.artifactId],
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
                  placementContext,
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
              return { skip: true, result: { addedCount: 0, restoredCount: 0, resolvedCardIds } };
            }

            return {
              changes: {
                workbenchImages: nextImages as unknown as LoomCanvasJsonValue,
                workbenchBasicNodes: nextBasicNodes as unknown as LoomCanvasJsonValue,
                [SYNC_KNOWN_IDS_KEY]: Array.from(nextKnownSet),
              },
              result: { addedCount, restoredCount, resolvedCardIds },
            };
          },
        });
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
        const existingNodeId = getCanvasNodeIdForFile(att.file);
        if (existingNodeId) {
          // Reuse the original canvas card instead of duplicating it onto the canvas.
          pendingAttachmentCardIdRef.current.set(att.id, existingNodeId);
          try {
            const buffer = await att.file.arrayBuffer();
            const hash16 = await computeBytesShortHash(new Uint8Array(buffer));
            existingCanvasNodeByHashRef.current.set(hash16, existingNodeId);
          } catch {
            // Keep existingNodeId mapping even if hashing fails.
          }
          continue;
        }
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
          emitLoomCanvasEvent("loom:locate-canvas-node", { nodeId: lastCardId });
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
  // Streaming chunks only mutate ephemeral `progress:*` rows; skip rescanning
  // historical committed messages while their references remain unchanged.
  const prevSyncScanRef = useRef<{
    committed: ThreadMessage[];
    items: SyncableChatItem[];
    signature: string;
  }>({ committed: [], items: [], signature: "" });

  const { syncableItems, syncSignature } = useMemo(() => {
    const prev = prevSyncScanRef.current;
    let committedCount = 0;
    let sameCommitted = true;
    for (const message of messages) {
      if (!message.id || message.id.startsWith("progress:")) continue;
      if (sameCommitted && prev.committed[committedCount] !== message) {
        sameCommitted = false;
      }
      committedCount += 1;
    }
    if (sameCommitted && committedCount === prev.committed.length) {
      return { syncableItems: prev.items, syncSignature: prev.signature };
    }

    const nextCommitted: ThreadMessage[] = [];
    for (const message of messages) {
      if (message.id && !message.id.startsWith("progress:")) {
        nextCommitted.push(message);
      }
    }
    const nextItems = collectSyncableChatItems(nextCommitted);
    const nextSignature = nextItems.map((item) => item.cardId).join("|");
    const stableItems = nextSignature === prev.signature ? prev.items : nextItems;
    prevSyncScanRef.current = {
      committed: nextCommitted,
      items: stableItems,
      signature: nextSignature,
    };
    return { syncableItems: stableItems, syncSignature: nextSignature };
  }, [messages]);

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
            toast.success(t`Restored to canvas and focused`);
          }
        } catch {
          toast.error(t`Failed to sync to canvas; trying to locate`);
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
      const existingNodeId = getCanvasNodeIdForFile(attachment.file);
      if (existingNodeId) {
        pendingAttachmentCardIdRef.current.set(attachment.id, existingNodeId);
        await onOpenCanvasCard({
          projectId: projectId || "active",
          cardId: existingNodeId,
        });
        return;
      }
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
            toast.success(t`Restored to canvas and focused`);
          }
        } catch {
          toast.error(t`Failed to sync to canvas; trying to locate`);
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

  const sendRichOutputToCanvas = useCallback(
    async (payload: SendToCanvasPayload) => {
      if (!agentId) return;
      const encoder = new TextEncoder();
      let kind: ChatCanvasSyncKind = "text";
      let name = payload.title?.trim() || t`Content`;
      let mimeType = "text/plain";
      let bytes: Uint8Array;
      let tableData: { columns: string[]; rows: string[][] } | undefined;
      let chartData: { svg?: string; spec?: Record<string, unknown>; data?: unknown[] } | undefined;
      let whiteboardSvg: string | undefined;

      if (payload.kind === "svg") {
        kind = "image";
        name = payload.title?.trim() || t`Vector Graphic.svg`;
        mimeType = "image/svg+xml";
        bytes = encoder.encode(payload.source);
      } else if (payload.kind === "mermaid") {
        kind = "image";
        name = payload.title?.trim() || t`Flowchart.svg`;
        mimeType = "image/svg+xml";
        bytes = encoder.encode(payload.svg);
      } else if (payload.kind === "whiteboard") {
        kind = "whiteboard";
        name = `${payload.title?.trim() || t`Diagram`}.reasoning.json`;
        mimeType = "application/json";
        bytes = encoder.encode(payload.whiteboardJson);
        whiteboardSvg = payload.svg;
      } else if (payload.kind === "html") {
        kind = "page";
        name = payload.title?.trim() || t`Web Preview.html`;
        mimeType = "text/html";
        bytes = encoder.encode(payload.source);
      } else if (payload.kind === "table") {
        kind = "table";
        name = payload.title?.trim() || t`Data Table.csv`;
        mimeType = "text/csv";
        const escapeCell = (cell: string) =>
          /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
        const csv = [
          payload.columns.map(escapeCell).join(","),
          ...payload.rows.map((r) => r.map(escapeCell).join(",")),
        ].join("\n");
        bytes = encoder.encode(csv);
        tableData = { columns: payload.columns, rows: payload.rows };
      } else if (payload.kind === "chart") {
        kind = "chart";
        name = payload.title?.trim() || t`Chart.svg`;
        mimeType = "image/svg+xml";
        const serialized =
          payload.svg ??
          JSON.stringify({ spec: payload.spec ?? {}, data: payload.data ?? [] }, null, 2);
        bytes = encoder.encode(serialized);
        chartData = {
          ...(payload.svg ? { svg: payload.svg } : {}),
          ...(payload.spec ? { spec: payload.spec } : {}),
          ...(payload.data ? { data: payload.data } : {}),
        };
      } else {
        const isHtmlDoc = payload.format === "html";
        kind = isHtmlDoc ? "page" : "text";
        name = payload.title?.trim() || (isHtmlDoc ? t`Page.html` : t`Document.md`);
        mimeType = isHtmlDoc ? "text/html" : "text/markdown";
        bytes = encoder.encode(payload.content);
      }

      try {
        const hash16 = await computeBytesShortHash(bytes);
        const cardId = `chat-out-${payload.kind}-${hash16}`;
        const result = await syncPayloadsDirect(
          [
            {
              cardId,
              kind,
              name,
              mimeType,
              zone: "creation",
              bytes,
              hash16,
              ...(tableData ? { tableData } : {}),
              ...(chartData ? { chartData } : {}),
              ...(whiteboardSvg ? { whiteboardSvg } : {}),
            },
          ],
          { forceRestore: true },
        );
        const resolvedId = result.resolvedCardIds[0] ?? cardId;
        await onOpenCanvasCard({
          projectId: projectId || "active",
          cardId: resolvedId,
        });
        toast.success(t`Sent to canvas`);
      } catch {
        toast.error(t`Failed to send to canvas. Try again.`);
      }
    },
    [agentId, onOpenCanvasCard, projectId, syncPayloadsDirect],
  );

  const restoreCanvasCard = useCallback(
    async (cardId: string): Promise<boolean> => {
      if (!agentId || !cardId) return false;
      const match = syncableItems.find(
        (item) =>
          item.cardId === cardId || artifactCardIdMapRef.current.get(item.artifactId) === cardId,
      );
      if (!match) return false;
      try {
        const result = await syncItemsToCanvas([match], { forceRestore: true });
        return result.resolvedCardIds.length > 0;
      } catch {
        return false;
      }
    },
    [agentId, syncItemsToCanvas, syncableItems],
  );

  return {
    unseenCanvasCount,
    locateChatArtifact,
    locatePendingAttachment,
    sendRichOutputToCanvas,
    restoreCanvasCard,
  };
}
