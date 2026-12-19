import { vn } from "../../locales/video-node";
import { projectFileUrl } from "../../platform/api-base";
import type { BasicCanvasNodeData, CanvasVideoResult } from "../BasicCanvasNode";
import {
  classifyCanvasAttachmentMedia,
  extractReadableCanvasAttachmentText,
} from "../canvas-linked-attachments";
import { videoCameraMoveInstruction } from "../video-camera-move";

export type VideoModel = {
  id: string;
  label: string;
  hint?: string;
  provider: string;
  caps: string[];
  default?: boolean;
  videoCapabilities?: {
    readonly resolutions?: readonly string[] | undefined;
    readonly lengths?: readonly number[] | undefined;
    readonly aspects?: readonly string[] | undefined;
    readonly audio?: boolean | undefined;
  };
};

export type EffectiveVideoMode = "t2v" | "i2v" | "firstlast" | "omni";

export type OmniMediaEntry = NonNullable<
  BasicCanvasNodeData["node"]["videoReferenceMedia"]
>[number] & {
  linked?: boolean;
};

export const MAX_OMNI_IMAGES = 9;
export const VIDEO_DRAG_CANCEL_DISTANCE = 6;

export type VideoPointerGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
};

export function supportsEffectiveMode(model: VideoModel, mode: EffectiveVideoMode): boolean {
  return model.caps.includes(mode);
}

export function effectiveModeLabel(mode: EffectiveVideoMode): string {
  switch (mode) {
    case "t2v":
      return vn().labels.textToVideo;
    case "i2v":
      return vn().labels.imageToVideo;
    case "firstlast":
      return vn().labels.firstLast;
    case "omni":
      return vn().labels.omniRef;
  }
}

export const FALLBACK_MODEL: VideoModel = {
  id: "doubao-seedance-2-0-260128",
  label: "Seedance 2.0",
  hint: "Volcengine video generation",
  provider: "volcengine",
  caps: ["t2v", "i2v", "firstlast"],
};

export const FALLBACK_ASPECTS = ["16:9", "9:16", "1:1"];

export function providerLabel(
  providers: readonly { id: string; label?: string }[] | undefined,
  model: VideoModel | undefined,
): string {
  if (!model) return vn().labels.videoModel;
  return providers?.find((provider) => provider.id === model.provider)?.label ?? model.provider;
}

export function mergeResults(
  results: readonly CanvasVideoResult[] | undefined,
  next?: CanvasVideoResult,
): CanvasVideoResult[] {
  const byId = new Map<string, CanvasVideoResult>();
  for (const result of results ?? []) byId.set(result.id, result);
  if (next) byId.set(next.id, next);
  return [...byId.values()].sort((left, right) => left.createdAt - right.createdAt);
}

async function readTextSources(data: BasicCanvasNodeData): Promise<string[]> {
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
              if (!response.ok) throw new Error(vn().errors.readUpstreamFailed(attachment.name));
              return response.text();
            })();
      return extractReadableCanvasAttachmentText(raw, attachment.mimeType, attachment.path, 4_000);
    }),
  );
  return resolved.filter(Boolean);
}

export async function generationPrompt(data: BasicCanvasNodeData): Promise<string> {
  const sourceTexts = await readTextSources(data);
  const instruction = data.node.text?.trim() ?? "";
  const content = !sourceTexts.length
    ? instruction
    : !instruction
      ? sourceTexts.join("\n\n")
      : vn().ui.withInstruction(sourceTexts.join("\n\n"), instruction);
  const camera = videoCameraMoveInstruction(data.node.videoCameraMove);
  return camera ? `${content}\n\n${camera}`.trim() : content;
}

export function resultFromLegacyTask(data: BasicCanvasNodeData): CanvasVideoResult | undefined {
  const task = data.node.videoTask;
  if (task?.status !== "done" || !task.path) return undefined;
  return {
    id: task.id,
    path: task.path,
    // Keep rehydrated legacy results stable across renders while still sorting
    // them after any explicitly timestamped history entries.
    createdAt: task.createdAt ?? Number.MAX_SAFE_INTEGER,
    model: task.model ?? data.node.videoModel ?? FALLBACK_MODEL.id,
    aspect: task.aspect ?? data.node.videoAspect ?? "16:9",
    length: task.length ?? data.node.videoLength ?? 5,
    resolution: task.resolution ?? data.node.videoResolution ?? "720p",
  };
}

export function downloadVideoResult(
  activeResult: CanvasVideoResult | undefined,
  nodeId: string,
  downloadResource:
    | ((input: { url: string; fileName: string; nodeId?: string }) => Promise<void>)
    | undefined,
  onError: (message: string) => void,
) {
  if (!activeResult) return;
  if (downloadResource) {
    void downloadResource({
      url: projectFileUrl(activeResult.path),
      fileName: activeResult.path,
      nodeId,
    }).catch((error) =>
      onError(error instanceof Error ? error.message : vn().errors.downloadFailed),
    );
    return;
  }
  const anchor = document.createElement("a");
  anchor.href = projectFileUrl(activeResult.path);
  anchor.download = activeResult.path.split("/").at(-1) || "video.mp4";
  anchor.click();
}

export function mergeVideoFrameRefs(
  base: NonNullable<BasicCanvasNodeData["node"]["videoReferenceFrames"]>,
  refs: ReadonlyArray<{ name: string; path: string; mimeType: string; size: number }>,
) {
  const mapped = refs.map((ref) => ({ ...ref, sourceNodeId: "" }));
  return [...new Map([...base, ...mapped].map((ref) => [ref.path, ref])).values()].slice(
    0,
    MAX_OMNI_IMAGES,
  );
}

export async function uploadVideoFrameFiles(
  files: readonly File[],
  onUploadReference: BasicCanvasNodeData["onUploadReference"],
) {
  if (!onUploadReference) throw new Error(vn().errors.uploadUnsupported);
  if (files.some((file) => !file.type.startsWith("image/"))) {
    throw new Error(vn().errors.pickImageRef);
  }
  return Promise.all(
    files.map(async (file) => ({
      ...(await onUploadReference(file)),
      name: file.name,
      mimeType: file.type,
      size: file.size,
    })),
  );
}
