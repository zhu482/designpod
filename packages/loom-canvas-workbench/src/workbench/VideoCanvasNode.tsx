"use client";
import {
  PROJECT_LAYOUT,
  projectLayoutPath,
  videoGenerationAspects,
  videoGenerationLengths,
  videoGenerationResolutions,
  videoModelSupportsAudio,
} from "@designpod/canvas-contracts";
import React from "react";
import { localizeDaemonMessage } from "../locales/daemon-messages";
import { vn } from "../locales/video-node";
import { projectFetch, projectFileUrl } from "../platform/api-base";
import { openArtifact } from "../platform/artifact-bridge";
import { useCanvasFlush } from "../platform/canvas-compat";
import { useCanvasLocale } from "../platform/canvas-locale";
import { useCanvasMediaCatalog } from "../platform/media-catalog";
import { useCanvasMediaSubmission } from "../platform/media-submission";
import { useCanvasUiHost } from "../platform/ui-host";
import { Icon } from "../ui/Icon";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import { CanvasOutputNode } from "./CanvasOutputNode";
import { resolveWorkflowStepFailure } from "./CanvasWorkflowStepBadge";
import { useCanvasRenderDetail } from "./CanvasRenderPolicy";
import { useRegisterCascadeRunner } from "./canvas-cascade-refresh";
import {
  classifyCanvasAttachmentMedia,
  linkedAttachmentsFingerprint,
  reorderAttachmentPaths,
} from "./canvas-linked-attachments";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";
import { ImageReferenceResourcePicker } from "./ImageReferenceResourcePicker";
import type { InlineCanvasAttachmentItem } from "./useInlineCanvasTokens";
import { useInlineAttachmentEditor } from "./useInlineCanvasTokens";
import { DisabledVideoCanvasNode } from "./video/DisabledVideoCanvasNode";
import { useVideoPointerGestures } from "./video/use-video-pointer-gestures";
import { useLegacyVideoTaskPoll } from "./video/use-video-task-poll";
import { VideoComposerPanel } from "./video/VideoComposerPanel";
import { VideoOutputPreview } from "./video/VideoOutputPreview";
import { VideoPreviewDialog } from "./video/VideoPreviewDialog";
import type { EffectiveVideoMode, OmniMediaEntry } from "./video/video-node-helpers";
import {
  downloadVideoResult,
  effectiveModeLabel,
  FALLBACK_ASPECTS,
  FALLBACK_MODEL,
  generationPrompt,
  MAX_OMNI_IMAGES,
  mergeResults,
  mergeVideoFrameRefs,
  providerLabel,
  resultFromLegacyTask,
  supportsEffectiveMode,
  uploadVideoFrameFiles,
} from "./video/video-node-helpers";
import {
  getVideoFrameSize,
  imageAspectFromDimensions,
  isLegacyVideoFrameSize,
  VIDEO_FRAME_SIZES,
} from "./video-frame-size";
import { loadVideoPoster } from "./video-poster";

export function VideoCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const media = useCanvasMediaCatalog();
  if (media.ready && !media.video.length) {
    return <DisabledVideoCanvasNode data={data} selected={selected} />;
  }
  return <EnabledVideoCanvasNode data={data} selected={selected} />;
}

function EnabledVideoCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const uiHost = useCanvasUiHost();
  const [openToolbarMenu, setOpenToolbarMenu] = React.useState<"" | "add" | "model" | "params">("");
  const media = useCanvasMediaCatalog();
  const flushCanvas = useCanvasFlush();
  const submitMedia = useCanvasMediaSubmission();
  const { detail, nearby } = useCanvasRenderDetail();
  const [playbackRequested, setPlaybackRequested] = React.useState(false);
  const [poster, setPoster] = React.useState<{ src: string; image: string }>();
  // Keep idle/unselected video cards as lightweight static posters so 10+ videos
  // on a board never hold live hardware decoders at once.
  const showPlayer = playbackRequested || Boolean(selected && detail);
  const item = data.node;
  const frameSize = getVideoFrameSize(item.videoAspect);
  const task = item.videoTask;
  const wfStep = resolveWorkflowStepFailure(data.workflowStepBadge);
  const busy = task?.status === "running" || wfStep.running;
  const [submissionInFlight, setSubmitting] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [acceptedTaskId, setAcceptedTaskId] = React.useState<string | null>(null);
  const activeTaskId = task?.status === "running" ? task.id : acceptedTaskId;
  const submitting = submissionInFlight || Boolean(acceptedTaskId && task?.id !== acceptedTaskId);
  React.useEffect(() => {
    if (acceptedTaskId && task?.id === acceptedTaskId) {
      setAcceptedTaskId(null);
      setNote("");
    }
  }, [acceptedTaskId, task?.id]);
  React.useEffect(() => {
    if (task?.status === "done") {
      setNote("");
    }
  }, [task?.status, task?.id]);
  const submittingRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [note, setNote] = React.useState("");
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = React.useState(false);
  const [urlDraftKind, setUrlDraftKind] = React.useState<"video" | "audio">("video");
  const [urlDraftValue, setUrlDraftValue] = React.useState("");
  const [urlDraftError, setUrlDraftError] = React.useState("");
  const [draggingImagePath, setDraggingImagePath] = React.useState<string | null>(null);
  const [dropImagePath, setDropImagePath] = React.useState<string | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const {
    suppressMediaClickRef,
    handleVideoPointerDown,
    handleVideoPointerMove,
    finishVideoPointer,
    handleVideoClick,
  } = useVideoPointerGestures(videoRef, setPlaybackRequested);
  const patchRef = React.useRef(data.onPatch);
  patchRef.current = data.onPatch;
  const latestNodeRef = React.useRef(item);
  latestNodeRef.current = item;

  const legacyResult = resultFromLegacyTask(data);
  const results = mergeResults(item.videoResults, legacyResult);
  const activeResult =
    results.find((result) => result.id === item.activeVideoResultId) ?? results.at(-1);
  const mediaSrc = activeResult ? projectFileUrl(activeResult.path) : "";
  React.useEffect(() => {
    if (!mediaSrc || showPlayer || !nearby) return;
    const controller = new AbortController();
    loadVideoPoster(mediaSrc, controller.signal).then(
      (image) => {
        if (!controller.signal.aborted) setPoster({ src: mediaSrc, image });
      },
      () => {},
    );
    return () => controller.abort();
  }, [mediaSrc, showPlayer, nearby]);
  React.useEffect(() => {
    if (playbackRequested) void videoRef.current?.play().catch(() => setPlaybackRequested(false));
  }, [playbackRequested]);
  const currentInputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
  const upstreamUpdated = Boolean(
    activeResult?.path &&
      item.lastGeneratedInputsHash &&
      currentInputsHash &&
      item.lastGeneratedInputsHash !== currentInputsHash,
  );
  const linkedImages = React.useMemo(
    () =>
      (item.linkedAttachments ?? []).filter(
        (attachment) => classifyCanvasAttachmentMedia(attachment) === "image",
      ),
    [item.linkedAttachments],
  );
  const manualImages = React.useMemo(
    () =>
      (item.storyboardVideoFrames ?? item.videoReferenceFrames ?? []).filter((attachment) =>
        attachment.mimeType.startsWith("image/"),
      ),
    [item.storyboardVideoFrames, item.videoReferenceFrames],
  );
  const imageSources = React.useMemo(
    () => (item.storyboardVideoFrames ? manualImages : [...linkedImages, ...manualImages]),
    [item.storyboardVideoFrames, linkedImages, manualImages],
  );
  const linkedMediaEntries = React.useMemo<OmniMediaEntry[]>(
    () =>
      (item.linkedAttachments ?? []).flatMap((attachment) => {
        if (attachment.validationError || !attachment.path) return [];
        const kind = classifyCanvasAttachmentMedia(attachment);
        if (kind !== "video" && kind !== "audio") return [];
        return [
          {
            id: `linked:${attachment.path}`,
            kind,
            url: projectFileUrl(attachment.path),
            label: attachment.name,
            linked: true,
          },
        ];
      }),
    [item.linkedAttachments],
  );
  const textSources = React.useMemo(
    () =>
      (item.linkedAttachments ?? []).filter((attachment) => {
        const kind = classifyCanvasAttachmentMedia(attachment);
        return kind === "text" || kind === "file";
      }),
    [item.linkedAttachments],
  );
  const omniMediaList = React.useMemo<OmniMediaEntry[]>(() => {
    const seenUrls = new Set<string>();
    const merged: OmniMediaEntry[] = [];
    for (const entry of [...linkedMediaEntries, ...(item.videoReferenceMedia ?? [])]) {
      if (!entry.url || seenUrls.has(entry.url)) continue;
      seenUrls.add(entry.url);
      merged.push(entry);
    }
    return merged;
  }, [item.videoReferenceMedia, linkedMediaEntries]);

  const firstFrameUrl = item.videoFirstFrameUrl?.trim() ?? "";
  const lastFrameUrl = item.videoLastFrameUrl?.trim() ?? "";
  const omniImages = React.useMemo(() => imageSources.slice(0, MAX_OMNI_IMAGES), [imageSources]);
  const baseEffectiveMode: EffectiveVideoMode =
    item.videoMode === "firstlast" && omniImages.length === 2 && omniMediaList.length === 0
      ? "firstlast"
      : omniImages.length >= 2 || omniMediaList.length > 0
        ? "omni"
        : omniImages.length === 1 || firstFrameUrl
          ? lastFrameUrl
            ? "firstlast"
            : "i2v"
          : "t2v";

  const configuredProviders = new Set(media.video.map((model) => model.provider));
  // HyperFrames consumes a composition directory rather than this card's
  // prompt/image contract, so it belongs to its dedicated workflow surface.
  const catalogModels = media.video;
  // Settings and all canvas cards share one configuration-backed model list.
  const visibleModels = catalogModels;
  const preferredForMode =
    visibleModels.find(
      (model) =>
        configuredProviders.has(model.provider) &&
        model.default &&
        supportsEffectiveMode(model, baseEffectiveMode),
    ) ??
    visibleModels.find(
      (model) =>
        configuredProviders.has(model.provider) && supportsEffectiveMode(model, baseEffectiveMode),
    ) ??
    visibleModels.find(
      (model) => model.default && supportsEffectiveMode(model, baseEffectiveMode),
    ) ??
    visibleModels.find((model) => supportsEffectiveMode(model, baseEffectiveMode)) ??
    visibleModels.find((model) => configuredProviders.has(model.provider)) ??
    visibleModels[0];
  const selectedModel =
    visibleModels.find((model) => model.id === item.videoModel) ??
    (item.videoModel
      ? {
          ...FALLBACK_MODEL,
          id: item.videoModel,
          label: vn().errors.modelUnconfigured(item.videoModel),
          provider: "",
          caps: [],
        }
      : undefined) ??
    preferredForMode ??
    FALLBACK_MODEL;
  // When exactly 2 images are inserted and the chosen model supports first-last frames
  // (but not omni multi-ref), seamlessly submit as firstlast without nagging the user.
  const effectiveMode: EffectiveVideoMode =
    baseEffectiveMode === "omni" &&
    omniImages.length === 2 &&
    omniMediaList.length === 0 &&
    !selectedModel.caps.includes("omni") &&
    selectedModel.caps.includes("firstlast")
      ? "firstlast"
      : baseEffectiveMode;
  const selectedProviderReady =
    media.ready && visibleModels.some((model) => model.id === selectedModel.id);
  const supportsCurrentMode = supportsEffectiveMode(selectedModel, effectiveMode);
  const upgradeModel = !supportsCurrentMode
    ? (visibleModels.find(
        (model) =>
          configuredProviders.has(model.provider) && supportsEffectiveMode(model, effectiveMode),
      ) ?? visibleModels.find((model) => supportsEffectiveMode(model, effectiveMode)))
    : undefined;
  const firstFrameAspect =
    omniImages.length === 1
      ? imageAspectFromDimensions(omniImages[0]?.naturalWidth, omniImages[0]?.naturalHeight)
      : undefined;
  const aspectOptions = videoGenerationAspects(
    selectedModel,
    media.aspects?.length ? media.aspects : FALLBACK_ASPECTS,
  );
  const rawAspect = item.videoAspect ?? firstFrameAspect ?? "16:9";
  const effectiveAspect = aspectOptions.includes(rawAspect) ? rawAspect : aspectOptions[0]!;
  const resolutionOptions = videoGenerationResolutions(selectedModel);
  const effectiveResolution = resolutionOptions.includes(item.videoResolution ?? "720p")
    ? (item.videoResolution ?? "720p")
    : resolutionOptions[0]!;
  const supportsAudio = videoModelSupportsAudio(selectedModel);
  const generateAudio = item.videoGenerateAudio ?? true;
  const hasPromptSource = Boolean(item.text?.trim() || textSources.length);
  const disabled = busy || submitting;
  const lengthOptions = videoGenerationLengths(selectedModel, media.videoLengthsSec);
  const generationLength = lengthOptions.includes(item.videoLength ?? 5)
    ? (item.videoLength ?? 5)
    : lengthOptions[0]!;

  const linkedPathSet = React.useMemo(
    () => new Set(linkedImages.map((img) => img.path)),
    [linkedImages],
  );

  const updateManualFrames = React.useCallback(
    (nextFrames: typeof manualImages, extraPatch: Record<string, unknown> = {}) => {
      const node = latestNodeRef.current;
      patchRef.current(item.id, {
        ...(node.storyboardVideoFrames
          ? { storyboardVideoFrames: nextFrames }
          : { videoReferenceFrames: nextFrames }),
        ...extraPatch,
      });
    },
    [item.id],
  );

  const removeFrameByPath = React.useCallback(
    (targetPath: string) => {
      const node = latestNodeRef.current;
      const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
      const next = base.filter((ref) => ref.path !== targetPath);
      updateManualFrames(next, { ...(next.length < 2 ? { videoFramesSwapped: false } : {}) });
    },
    [updateManualFrames],
  );

  const removeOmniMedia = React.useCallback(
    (id: string) => {
      const currentList = latestNodeRef.current.videoReferenceMedia ?? [];
      patchRef.current(item.id, {
        videoReferenceMedia: currentList.filter((entry) => entry.id !== id),
      });
    },
    [item.id],
  );

  const imageByTokenId = React.useMemo(() => {
    const map = new Map<string, (typeof omniImages)[number]>();
    for (const img of omniImages) map.set(`img:${img.path}`, img);
    return map;
  }, [omniImages]);

  const mediaByTokenId = React.useMemo(() => {
    const map = new Map<string, { entry: OmniMediaEntry; tag: string; shortLabel: string }>();
    let videoRefCount = 0;
    let audioRefCount = 0;
    for (const entry of omniMediaList) {
      const tag =
        entry.kind === "video"
          ? `${vn().labels.videoRefLabel}${++videoRefCount}`
          : `${vn().labels.audioRefLabel}${++audioRefCount}`;
      let shortLabel = entry.label || entry.url;
      try {
        const parsed = new URL(entry.url);
        shortLabel =
          entry.label || parsed.pathname.split("/").filter(Boolean).at(-1) || parsed.hostname;
      } catch {
        // Keep raw label
      }
      map.set(`media:${entry.id}`, { entry, tag, shortLabel });
    }
    return map;
  }, [omniMediaList]);

  const isZh = useCanvasLocale() === "zh-CN";
  const textByTokenId = React.useMemo(() => {
    const map = new Map<string, (typeof textSources)[number]>();
    for (const source of textSources) map.set(`text:${source.path}`, source);
    return map;
  }, [textSources]);

  const inlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(() => {
    const nextItems: InlineCanvasAttachmentItem[] = [];
    for (const img of omniImages) {
      const canRemove = Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(img.path);
      nextItems.push({ id: `img:${img.path}`, kind: "image", locked: !canRemove });
    }
    for (const entry of omniMediaList) {
      const meta = mediaByTokenId.get(`media:${entry.id}`);
      nextItems.push({
        id: `media:${entry.id}`,
        kind: "pill",
        locked: Boolean(entry.linked),
        serializeTag: meta ? `@${meta.tag}` : undefined,
      });
    }
    for (const source of textSources) {
      nextItems.push({ id: `text:${source.path}`, kind: "pill", locked: true });
    }
    return nextItems;
  }, [
    item.storyboardVideoFrames,
    linkedPathSet,
    mediaByTokenId,
    omniImages,
    omniMediaList,
    textSources,
  ]);

  const handleVideoTextChange = React.useCallback(
    (nextPlain: string) => {
      patchRef.current(item.id, { text: nextPlain });
    },
    [item.id],
  );

  const handleRemoveInlineItem = React.useCallback(
    (tokenId: string) => {
      if (tokenId.startsWith("img:")) {
        const targetPath = tokenId.slice("img:".length);
        const canRemove =
          Boolean(latestNodeRef.current.storyboardVideoFrames) || !linkedPathSet.has(targetPath);
        if (canRemove) removeFrameByPath(targetPath);
        return;
      }
      if (tokenId.startsWith("media:")) {
        const mediaId = tokenId.slice("media:".length);
        if (mediaId.startsWith("linked:")) return;
        removeOmniMedia(mediaId);
      }
    },
    [linkedPathSet, removeFrameByPath, removeOmniMedia],
  );

  const videoInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: item.text ?? "",
    items: inlineItems,
    onTextChange: handleVideoTextChange,
    onRemoveItem: handleRemoveInlineItem,
    indexPrefix: vn().labels.imageRefPrefix,
    commitDebounceMs: 160,
  });

  const inlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of videoInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [videoInlineEditor.tokens]);

  const modeImageSources = React.useMemo(() => {
    const placed: typeof omniImages = [];
    const seen = new Set<string>();
    for (const tok of videoInlineEditor.tokens) {
      if (tok.kind !== "image") continue;
      const img = imageByTokenId.get(tok.id);
      if (img && !seen.has(img.path)) {
        seen.add(img.path);
        placed.push(img);
      }
    }
    for (const img of omniImages) {
      if (!seen.has(img.path)) {
        seen.add(img.path);
        placed.push(img);
      }
    }
    return placed;
  }, [imageByTokenId, omniImages, videoInlineEditor.tokens]);

  const handleSwapInlineImages = React.useCallback(
    (fromPath: string, toPath: string) => {
      if (fromPath === toPath) return;
      videoInlineEditor.swapTokenIds(`img:${fromPath}`, `img:${toPath}`);
      const node = latestNodeRef.current;
      const manual = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
      if (
        manual.some((entry) => entry.path === fromPath) &&
        manual.some((entry) => entry.path === toPath)
      ) {
        const nextOrder = reorderAttachmentPaths(
          manual.map((entry) => entry.path),
          fromPath,
          toPath,
        );
        const byPath = new Map(manual.map((entry) => [entry.path, entry]));
        const reordered = nextOrder
          .map((path) => byPath.get(path))
          .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
        updateManualFrames(reordered);
      }
    },
    [updateManualFrames, videoInlineEditor],
  );
  const consumedAutoRequest = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    const request = item.videoSubmitRequestId;
    if (!request || request === consumedAutoRequest.current || !media.ready) return;
    consumedAutoRequest.current = request;
    patchRef.current(item.id, { videoSubmitRequestId: undefined });
    if (disabled) return;
    if (!hasPromptSource || !supportsCurrentMode) {
      setNote(vn().errors.cannotAutoGen);
      return;
    }
    void generate();
  }, [item.videoSubmitRequestId, media.ready, disabled, hasPromptSource, supportsCurrentMode]);

  React.useEffect(() => {
    if (!media.ready || !selectedProviderReady) return;
    if (item.videoModel === selectedModel.id) return;
    patchRef.current(item.id, { videoModel: selectedModel.id });
  }, [media.ready, selectedProviderReady, item.id, item.videoModel, selectedModel.id]);

  React.useEffect(() => {
    if (!isLegacyVideoFrameSize(item.width, item.height)) return;
    const frame = getVideoFrameSize(item.videoAspect);
    patchRef.current(item.id, frame);
  }, [item.height, item.id, item.videoAspect, item.width]);

  React.useEffect(() => {
    if (!firstFrameAspect || item.videoAspect) return;
    patchRef.current(item.id, {
      videoAspect: firstFrameAspect,
      ...(VIDEO_FRAME_SIZES[firstFrameAspect] ?? {}),
    });
  }, [firstFrameAspect, item.id, item.videoAspect]);

  useLegacyVideoTaskPoll({
    busy,
    item,
    selectedModelId: selectedModel.id,
    results,
    isZh,
    patchRef,
    latestNodeRef,
    setNote,
    setAcceptedTaskId,
  });

  async function cancelActiveTask() {
    if (!activeTaskId || cancelling) return;
    setCancelling(true);
    try {
      const response = await projectFetch(
        `/media/tasks/${encodeURIComponent(activeTaskId)}/cancel`,
        { method: "POST" },
      );
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      if (response.ok) {
        setAcceptedTaskId(null);
        setNote("");
        if (task && task.id === activeTaskId && !task.backendOwned) {
          patchRef.current(item.id, {
            videoTask: {
              ...task,
              status: "failed",
              error: isZh ? "视频生成已取消" : "Video generation cancelled",
            },
          });
        }
      } else {
        setNote(isZh ? `取消失败 (${response.status})` : `Cancel failed (${response.status})`);
      }
    } catch (error) {
      if (mountedRef.current) {
        setNote(
          error instanceof Error ? error.message : isZh ? "取消请求失败" : "Failed to cancel task",
        );
      }
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }

  async function generate(cascadeRefresh = false) {
    const flushedText = videoInlineEditor.flushPendingTextChange();
    const effectiveData =
      flushedText === data.node.text
        ? data
        : { ...data, node: { ...data.node, text: flushedText } };
    const effectiveHasPromptSource = Boolean(flushedText.trim() || textSources.length);
    if (!selectedProviderReady) {
      setNote(vn().errors.configureModel);
      return;
    }
    if (submittingRef.current || disabled || !effectiveHasPromptSource || !supportsCurrentMode)
      return;
    submittingRef.current = true;
    setSubmitting(true);
    setNote(vn().status.submitting);
    let targetNodeId = item.id;
    let shouldSpawnDerived = false;
    try {
      const prompt = await generationPrompt(effectiveData);
      // Reading linked references can outlive deletion/navigation. Before
      // acceptance there is no provider job to recover, so do not start one.
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      shouldSpawnDerived =
        !cascadeRefresh && Boolean(activeResult?.path) && Boolean(data.onSpawnDerivedNode);
      targetNodeId = shouldSpawnDerived
        ? (data.onSpawnDerivedNode!(item.id, {
            projectFilePath: undefined,
            videoResults: undefined,
            activeVideoResultId: undefined,
            videoTask: undefined,
            text: flushedText,
            videoReferenceFrames: item.videoReferenceFrames,
            videoReferenceMedia: item.videoReferenceMedia,
          }) ?? item.id)
        : item.id;
      await flushCanvas();
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const requestId = crypto.randomUUID();
      const submitVideoMode = effectiveMode;
      const imagePaths = modeImageSources.map((source) => source.path);
      const imageUrlList =
        imagePaths.length === 0
          ? firstFrameUrl && lastFrameUrl
            ? [firstFrameUrl, lastFrameUrl]
            : firstFrameUrl
              ? [firstFrameUrl]
              : []
          : [];
      const referenceMedia =
        omniMediaList.length > 0
          ? omniMediaList.map((entry) => ({
              kind: entry.kind,
              url: entry.url,
              ...(entry.label ? { label: entry.label } : {}),
            }))
          : undefined;
      const outputPath = projectLayoutPath(
        PROJECT_LAYOUT.videos,
        `${targetNodeId}-${requestId}.mp4`,
      );
      const response = await submitMedia({
        clientRequestId: requestId,
        canvasDelivery: {
          nodeId: targetNodeId,
          kind: "video",
          basePath: shouldSpawnDerived ? "" : item.projectFilePath || "",
          baseVersion: shouldSpawnDerived ? "" : item.activeVideoResultId || "",
          fileUrl: projectFileUrl(outputPath),
        },
        surface: "video",
        videoMode: submitVideoMode,
        model: selectedModel.id,
        prompt,
        length: generationLength,
        resolution: effectiveResolution,
        aspect: effectiveAspect,
        ...(supportsAudio ? { generateAudio } : {}),
        ...(imagePaths.length > 0 ? { image: imagePaths[0]!, images: imagePaths } : {}),
        ...(imagePaths.length === 0 && imageUrlList.length === 1
          ? { imageUrl: imageUrlList[0]! }
          : {}),
        ...(imagePaths.length === 0 && imageUrlList.length > 1 ? { imageUrls: imageUrlList } : {}),
        ...(referenceMedia ? { referenceMedia } : {}),
        output: outputPath,
        lineage: { sourceNodeIds: [item.id] },
      });
      const payload = await response.json();
      if (!response.ok || !payload.taskId) {
        throw new Error(
          typeof payload.error === "string"
            ? payload.error
            : payload.error?.message || vn().status.submitFailed,
        );
      }
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
      if (payload.canvasDeliveryOwned) {
        if (!shouldSpawnDerived && inputsHash)
          data.onPatch(item.id, { lastGeneratedInputsHash: inputsHash });
        if (!shouldSpawnDerived) setAcceptedTaskId(payload.taskId);
        setNote("");
        return;
      }
      const startedAt = Date.now();
      setNote("");
      data.onPatch(targetNodeId, {
        ...(!shouldSpawnDerived && inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        videoTask: {
          id: payload.taskId,
          status: "running",
          model: selectedModel.id,
          aspect: effectiveAspect,
          length: generationLength,
          resolution: effectiveResolution,
          createdAt: startedAt,
          progress: [],
        },
        videoResults: shouldSpawnDerived ? [] : results,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : vn().status.submitFailedRetry;
      if (shouldSpawnDerived && targetNodeId !== item.id) {
        data.onPatch(targetNodeId, {
          videoTask: {
            id: `failed-${Date.now()}`,
            status: "failed",
            error: message,
            model: selectedModel.id,
            aspect: effectiveAspect,
            length: generationLength,
            resolution: effectiveResolution,
            createdAt: Date.now(),
            progress: [],
          },
        });
        setNote("");
      } else {
        setNote(message);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const progressText = task?.progress?.at(-1);
  const statusText = busy
    ? note || (progressText ? localizeDaemonMessage(progressText) : "") || vn().status.generating
    : submitting
      ? note || vn().status.submitting
      : task?.status === "failed"
        ? vn().status.genFailed
        : activeResult
          ? vn().status.done
          : effectiveModeLabel(effectiveMode);
  const taskError =
    task?.status === "failed" && task.error ? localizeDaemonMessage(task.error) : "";
  const providerError =
    media.ready && !selectedProviderReady
      ? vn().errors.providerNotConfigured(providerLabel(media.providers, selectedModel))
      : "";

  const downloadActive = () =>
    downloadVideoResult(activeResult, item.id, uiHost?.downloadResource, setNote);

  const framePickerResources = (data.canvasMediaResources ?? []).filter(
    (resource) =>
      resource.path &&
      (resource.kind === "image" || (resource.mimeType ?? "").startsWith("image/")),
  );

  const addVideoFrames = (
    refs: Array<{ name: string; path: string; mimeType: string; size: number }>,
  ) => {
    if (!refs.length) return;
    const node = latestNodeRef.current;
    const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    updateManualFrames(mergeVideoFrameRefs(base, refs));
  };

  const uploadVideoFrames = async (files: readonly File[]) => {
    try {
      const refs = await uploadVideoFrameFiles(files, data.onUploadReference);
      addVideoFrames(refs);
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(vn().errors.uploadFailed);
      setNote(reason.message);
      throw reason;
    }
  };

  const addOmniMediaUrl = () => {
    const clean = urlDraftValue.trim();
    if (!/^https?:\/\/\S+$/i.test(clean)) {
      setUrlDraftError(vn().ui.omniUrlInvalid);
      return;
    }
    const existingManual = (latestNodeRef.current.videoReferenceMedia ?? []).filter(
      (entry) => !(entry as { linked?: boolean }).linked,
    );
    const nextList: OmniMediaEntry[] = [
      ...existingManual,
      { id: crypto.randomUUID(), kind: urlDraftKind, url: clean },
    ];
    data.onPatch(item.id, { videoReferenceMedia: nextList });
    setUrlDraftValue("");
    setUrlDraftError("");
    setUrlPopoverOpen(false);
  };

  const openVideoDetail = React.useCallback(() => {
    if (!activeResult?.path) return;
    videoRef.current?.pause();
    setPlaybackRequested(false);
    void openArtifact({
      kind: "project-file",
      path: activeResult.path,
      mimeType: item.sourceMime || "video/mp4",
    });
  }, [activeResult]);

  const videoCanRun =
    (!busy &&
      !submitting &&
      !disabled &&
      hasPromptSource &&
      supportsCurrentMode &&
      selectedProviderReady) ||
    Boolean(wfStep.onRetry);
  const videoError = !busy && !submitting ? providerError || taskError || wfStep.error || note : "";
  const videoFailed = Boolean(
    !busy && !submitting && (task?.status === "failed" || wfStep.failed || videoError),
  );
  useRegisterCascadeRunner(item.id, {
    title: () => item.title || vn().labels.video,
    trigger: () => generate(true),
    isRunning: () => busy || submitting,
    isStale: () => upstreamUpdated,
    canRun: () => videoCanRun,
  });

  return (
    <CanvasOutputNode
      className="video-asset-node"
      excludedNodeKinds={excludedCanvasDownstreamKinds("video")}
      selected={selected}
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={
        videoCanRun
          ? () => {
              void generate(true);
            }
          : undefined
      }
      title={item.title || vn().labels.video}
      icon={<Icon name="video" size={16} />}
      minWidth={280}
      minHeight={158}
      keepAspectRatio
      hideNodeActions={Boolean(
        selected && ((activeResult && !busy && !submitting) || (!activeResult && videoFailed)),
      )}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      onDownload={activeResult && !busy && !submitting ? downloadActive : undefined}
      downloadLabel={vn().ui.downloadVideo}
      onResizeEnd={(width, height) => data.onPatch(item.id, { width, height })}
      onRenameTitle={(title) => data.onPatch(item.id, { title })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: item.width || frameSize.width,
        height: item.height || frameSize.height,
        attachments: item.linkedAttachments,
      }}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      <VideoOutputPreview
        item={item}
        selected={selected}
        busy={busy}
        submitting={submitting}
        isZh={isZh}
        activeResult={activeResult}
        videoFailed={videoFailed}
        videoError={videoError}
        taskError={task?.error}
        videoCanRun={videoCanRun}
        showPlayer={showPlayer}
        mediaSrc={mediaSrc}
        poster={poster}
        videoRef={videoRef}
        suppressMediaClickRef={suppressMediaClickRef}
        onOpenDetail={openVideoDetail}
        onDownload={downloadActive}
        onOpenPreview={() => setPreviewOpen(true)}
        onDuplicate={() => data.onDuplicate(item.id)}
        onRemove={() => data.onRemove(item.id)}
        onRetry={() => {
          if (wfStep.onRetry) {
            wfStep.onRetry();
            return;
          }
          void generate();
        }}
        onPlaybackChange={setPlaybackRequested}
        onVideoClick={handleVideoClick}
        onVideoPointerDown={handleVideoPointerDown}
        onVideoPointerMove={handleVideoPointerMove}
        onFinishVideoPointer={finishVideoPointer}
      />

      {pickerOpen ? (
        <ImageReferenceResourcePicker
          open
          singleSelection={false}
          resources={framePickerResources}
          onClose={() => setPickerOpen(false)}
          onUseCanvas={(ids) => {
            addVideoFrames(
              framePickerResources
                .filter((resource) => ids.includes(resource.id) && resource.path)
                .map((resource) => ({
                  name: resource.name,
                  path: resource.path!,
                  mimeType: resource.mimeType || "image/png",
                  size: 0,
                })),
            );
            setPickerOpen(false);
          }}
          onUseLibrary={(files) => uploadVideoFrames(files)}
          onUpload={(files) => uploadVideoFrames(Array.from(files || []))}
        />
      ) : null}

      {selected && (
        <VideoComposerPanel
          item={item}
          onPatch={data.onPatch}
          uiHost={uiHost}
          isZh={isZh}
          expanded={expanded}
          onToggleExpand={() => setExpanded((value) => !value)}
          disabled={disabled}
          busy={busy}
          submitting={submitting}
          cancelling={cancelling}
          activeTaskId={activeTaskId}
          activeResult={activeResult}
          statusText={statusText}
          hasPromptSource={hasPromptSource}
          supportsCurrentMode={supportsCurrentMode}
          selectedProviderReady={selectedProviderReady}
          effectiveMode={effectiveMode}
          selectedModel={selectedModel}
          upgradeModel={upgradeModel}
          visibleModels={visibleModels}
          providers={media.providers}
          aspectOptions={aspectOptions}
          resolutionOptions={resolutionOptions}
          lengthOptions={lengthOptions}
          effectiveAspect={effectiveAspect}
          effectiveResolution={effectiveResolution}
          generationLength={generationLength}
          supportsAudio={supportsAudio}
          generateAudio={generateAudio}
          openToolbarMenu={openToolbarMenu}
          setOpenToolbarMenu={setOpenToolbarMenu}
          urlPopoverOpen={urlPopoverOpen}
          setUrlPopoverOpen={setUrlPopoverOpen}
          urlDraftKind={urlDraftKind}
          setUrlDraftKind={setUrlDraftKind}
          urlDraftValue={urlDraftValue}
          setUrlDraftValue={setUrlDraftValue}
          urlDraftError={urlDraftError}
          setUrlDraftError={setUrlDraftError}
          onAddOmniMediaUrl={addOmniMediaUrl}
          onOpenPicker={() => setPickerOpen(true)}
          setNote={setNote}
          onGenerate={() => void generate()}
          onCancelActiveTask={() => void cancelActiveTask()}
          videoInlineEditor={videoInlineEditor}
          textSources={textSources}
          omniImages={omniImages}
          linkedPathSet={linkedPathSet}
          imageByTokenId={imageByTokenId}
          inlineImageOrder={inlineImageOrder}
          mediaByTokenId={mediaByTokenId}
          textByTokenId={textByTokenId}
          draggingImagePath={draggingImagePath}
          setDraggingImagePath={setDraggingImagePath}
          dropImagePath={dropImagePath}
          setDropImagePath={setDropImagePath}
          onSwapInlineImages={handleSwapInlineImages}
        />
      )}

      {previewOpen && activeResult ? (
        <VideoPreviewDialog
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          title={item.title}
          activeResult={activeResult}
        />
      ) : null}
    </CanvasOutputNode>
  );
}
