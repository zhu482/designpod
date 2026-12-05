'use client';
import { localizeDaemonMessage } from '../locales/daemon-messages';
import { vn } from '../locales/video-node';
import styles from './VideoCanvasNode.module.css';
import { CanvasFailedState } from './CanvasFailedState';
import { CanvasEmptyCardSurface } from './CanvasNodeStarter';
import { PROJECT_LAYOUT, projectLayoutPath, videoGenerationLengths } from '@loom/contracts';import { CanvasSaveAssetButton } from './CanvasSaveAssetButton';
import { useCanvasUiHost } from '../platform/ui-host';

import React from 'react';
import { ArrowUp, Download, Eye, Maximize2, Play } from 'lucide-react';
import { CanvasCardMoreMenu } from './CanvasCardMoreMenu';
import { useCanvasMediaCatalog } from '../platform/media-catalog';
import { useCanvasFlush } from '../platform/canvas-compat';
import { useCanvasMediaSubmission } from '../platform/media-submission';
import { useCanvasRenderDetail } from './CanvasRenderPolicy';
import { loadVideoPoster } from './video-poster';
import { Button, Select } from '@loom/components';
import type { MediaTaskResumeRequest, ProjectMediaTasksResponse } from '@loom/contracts';
import { platformFetch, projectFetch, projectFileUrl } from '../platform/api-base';
import { openArtifact } from '../platform/artifact-bridge';
import { CanvasSendToChatButton, type BasicCanvasNodeData, type CanvasVideoResult } from './BasicCanvasNode';
import { useRegisterCascadeRunner } from './canvas-cascade-refresh';
import {
  extractReadableCanvasAttachmentText,
  linkedAttachmentsFingerprint,
  reorderAttachmentPaths,
} from './canvas-linked-attachments';
import { CanvasHostedDialog } from '../platform/ui-host';
import { Icon } from '../ui/Icon';
import { CompositionSafeTextarea } from './CompositionSafeField';
import { CanvasOutputFrame, CanvasOutputNode, CanvasOutputStatus } from './CanvasOutputNode';
import { excludedCanvasDownstreamKinds } from './canvas-node-catalog';
import { ImageReferenceResourcePicker } from './ImageReferenceResourcePicker';
import { getVideoFrameSize, imageAspectFromDimensions, isLegacyVideoFrameSize, VIDEO_FRAME_SIZES } from './video-frame-size';
import { VIDEO_GENERATION_MODES } from './VideoGenerationOptionControls';
import { VideoCameraMoveControl } from './VideoCameraMoveControl';
import { videoCameraMoveInstruction } from './video-camera-move';
import {
  CanvasComposerAttachment,
  CanvasComposerExpandButton,
  CanvasComposerShell,
} from './CanvasComposerChrome';

type VideoModel = {
  id: string;
  label: string;
  hint?: string;
  provider: string;
  caps: string[];
  default?: boolean;
};

type MediaCatalog = {
  providers?: Array<{ id: string; label: string; integrated?: boolean }>;
  video?: VideoModel[];
  aspects?: string[];
  videoLengthsSec?: number[];
};

type MediaConfig = {
  providers?: Record<string, { configured?: boolean }>;
};

let sharedVideoMetaCache: { catalog: MediaCatalog | null; config: MediaConfig | null; fetchedAt: number } | null = null;
let sharedVideoMetaPromise: Promise<{ catalog: MediaCatalog | null; config: MediaConfig | null }> | null = null;
const VIDEO_META_CACHE_TTL_MS = 60_000;

function loadSharedVideoMediaMeta(): Promise<{ catalog: MediaCatalog | null; config: MediaConfig | null }> {
  if (sharedVideoMetaCache && Date.now() - sharedVideoMetaCache.fetchedAt < VIDEO_META_CACHE_TTL_MS) {
    return Promise.resolve({ catalog: sharedVideoMetaCache.catalog, config: sharedVideoMetaCache.config });
  }
  if (!sharedVideoMetaPromise) {
    sharedVideoMetaPromise = Promise.all([
      platformFetch('/api/media/models'),
      platformFetch('/api/media/config'),
    ]).then(async ([modelsResponse, configResponse]) => {
      const catalog = modelsResponse.ok ? (await modelsResponse.json() as MediaCatalog) : null;
      const config = configResponse.ok ? (await configResponse.json() as MediaConfig) : null;
      sharedVideoMetaCache = { catalog, config, fetchedAt: Date.now() };
      return { catalog, config };
    }).catch(() => ({ catalog: null, config: null })).finally(() => {
      sharedVideoMetaPromise = null;
    });
  }
  return sharedVideoMetaPromise;
}

type VideoMode = 't2v' | 'firstlast' | 'omni';
type OmniMediaEntry = NonNullable<BasicCanvasNodeData['node']['videoReferenceMedia']>[number];
type OmniMentionItem = {
  id: string;
  kind: 'image' | 'video' | 'audio';
  tag: string;
  label: string;
  src?: string;
  canRemove: boolean;
  onRemove?: () => void;
};
type PickingTarget = 'first' | 'last' | 'omni';

const MAX_OMNI_IMAGES = 9;
const VIDEO_DRAG_CANCEL_DISTANCE = 6;
type VideoPointerGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
};

const VIDEO_MODES = VIDEO_GENERATION_MODES;
function supportsMode(model: VideoModel, mode: VideoMode, hasLastFrame = false): boolean {
  if (mode === 't2v') return model.caps.includes('t2v');
  if (mode === 'omni') return model.caps.includes('omni');
  return hasLastFrame ? model.caps.includes('firstlast') : model.caps.includes('i2v');
}

function canEnterMode(model: VideoModel, mode: VideoMode): boolean {
  if (mode === 't2v') return model.caps.includes('t2v');
  if (mode === 'omni') return model.caps.includes('omni');
  return model.caps.includes('i2v') || model.caps.includes('firstlast');
}

const FALLBACK_MODEL: VideoModel = {
  id: 'doubao-seedance-2-0-260128',
  label: 'Seedance 2.0',
  hint: 'Volcengine video generation',
  provider: 'volcengine',
  caps: ['t2v', 'i2v', 'firstlast'],
};
const FALLBACK_ASPECTS = ['16:9', '9:16', '1:1'];
function providerLabel(catalog: MediaCatalog | null, model: VideoModel | undefined): string {
  if (!model) return vn().labels.videoModel;
  return catalog?.providers?.find(provider => provider.id === model.provider)?.label ?? model.provider;
}

function mergeResults(results: readonly CanvasVideoResult[] | undefined, next?: CanvasVideoResult): CanvasVideoResult[] {
  const byId = new Map<string, CanvasVideoResult>();
  for (const result of results ?? []) byId.set(result.id, result);
  if (next) byId.set(next.id, next);
  return [...byId.values()].sort((left, right) => left.createdAt - right.createdAt);
}

async function readTextSources(data: BasicCanvasNodeData): Promise<string[]> {
  const sources = (data.node.linkedAttachments ?? []).filter(attachment => !attachment.mimeType.startsWith('image/'));
  const resolved = await Promise.all(sources.map(async attachment => {
    if (attachment.validationError) throw new Error(attachment.validationError);
    const raw = attachment.content !== undefined
      ? attachment.content
      : await (async () => {
          const response = await fetch(projectFileUrl(attachment.path));
          if (!response.ok) throw new Error(vn().errors.readUpstreamFailed(attachment.name));
          return response.text();
        })();
    return extractReadableCanvasAttachmentText(raw, attachment.mimeType, attachment.path, 4_000);
  }));
  return resolved.filter(Boolean);
}

async function generationPrompt(data: BasicCanvasNodeData): Promise<string> {
  const sourceTexts = await readTextSources(data);
  const instruction = data.node.text?.trim() ?? '';
  const content = !sourceTexts.length
    ? instruction
    : !instruction
      ? sourceTexts.join('\n\n')
      : vn().ui.withInstruction(sourceTexts.join('\n\n'), instruction);
  const camera = videoCameraMoveInstruction(data.node.videoCameraMove);
  return camera ? `${content}\n\n${camera}`.trim() : content;
}

function resultFromLegacyTask(data: BasicCanvasNodeData): CanvasVideoResult | undefined {
  const task = data.node.videoTask;
  if (task?.status !== 'done' || !task.path) return undefined;
  return {
    id: task.id,
    path: task.path,
    // Keep rehydrated legacy results stable across renders while still sorting
    // them after any explicitly timestamped history entries.
    createdAt: task.createdAt ?? Number.MAX_SAFE_INTEGER,
    model: task.model ?? data.node.videoModel ?? FALLBACK_MODEL.id,
    aspect: task.aspect ?? data.node.videoAspect ?? '16:9',
    length: task.length ?? data.node.videoLength ?? 5,
    resolution: task.resolution ?? data.node.videoResolution ?? '720p',
  };
}

const videoVersionPosterCache = new Map<string, string>();

function VideoVersionThumb({ path, index }: { path: string; index: number }) {
  const src = projectFileUrl(path);
  const [poster, setPoster] = React.useState<string>(() => videoVersionPosterCache.get(src) || '');
  React.useEffect(() => {
    const cached = videoVersionPosterCache.get(src);
    if (cached) { setPoster(cached); return; }
    const controller = new AbortController();
    loadVideoPoster(src, controller.signal).then(image => {
      videoVersionPosterCache.set(src, image);
      if (!controller.signal.aborted) setPoster(image);
    }, () => {});
    return () => controller.abort();
  }, [src]);
  return (
    <>
      {poster ? (
        <img src={poster} alt="" draggable={false} />
      ) : (
        <span className="video-version-thumb-fallback" aria-hidden="true">
          <Icon name="video" size={14} />
        </span>
      )}
      <span>{index + 1}</span>
    </>
  );
}

export function VideoCanvasNode({ data, selected }: { data: BasicCanvasNodeData; selected?: boolean }) {
  const media = useCanvasMediaCatalog();
  if (media.ready && !media.video.length) {
    const results = mergeResults(data.node.videoResults, resultFromLegacyTask(data));
    const result = results.find(value => value.id === data.node.activeVideoResultId) ?? results.at(-1);
    return (
      <CanvasOutputNode className="video-asset-node" selected={selected} title={data.node.title || vn().labels.video}
        icon={<Icon name="video" size={16} />} onRemove={() => data.onRemove(data.node.id)}
        minWidth={280} minHeight={158} keepAspectRatio
        onResizeEnd={(width, height) => data.onPatch(data.node.id, { width, height })}
        sourceOrigin={{ x: data.node.x, y: data.node.y, width: data.node.width || 384, height: data.node.height || 216, attachments: data.node.linkedAttachments }}
        onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(data.node.id, kind, origin)}
        onDuplicate={() => data.onDuplicate(data.node.id)}>
        <CanvasOutputFrame state={result ? 'preview' : 'empty'}>
          {result ? (
            <video className="video-node-media nodrag nopan nowheel" aria-label={vn().labels.generatedVideo}
              controls playsInline preload="metadata" src={projectFileUrl(result.path)}
              onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()} />
          ) : (
            <CanvasEmptyCardSurface
              interactive={false}
              icon={<Icon name="video" size={22} strokeWidth={1.75} />}
              hint={vn().errors.noVideoModel}
              ariaLabel={vn().ui.previewArea}
            />
          )}
        </CanvasOutputFrame>
        {result && selected && <p className={styles.unconfiguredNotice} role="status">{vn().errors.noVideoModel}</p>}
      </CanvasOutputNode>
    );
  }
  return <EnabledVideoCanvasNode data={data} selected={selected} />;
}

function EnabledVideoCanvasNode({ data, selected }: { data: BasicCanvasNodeData; selected?: boolean }) {
  const uiHost = useCanvasUiHost();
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
  const busy = task?.status === 'running';
  const [submissionInFlight, setSubmitting] = React.useState(false);
  const [acceptedTaskId, setAcceptedTaskId] = React.useState<string | null>(null);
  const submitting = submissionInFlight || Boolean(acceptedTaskId && task?.id !== acceptedTaskId);
  React.useEffect(() => {
    if (acceptedTaskId && task?.id === acceptedTaskId) {
      setAcceptedTaskId(null);
      setNote('');
    }
  }, [acceptedTaskId, task?.id]);
  React.useEffect(() => {
    if (task?.status === 'done') {
      setNote('');
    }
  }, [task?.status, task?.id]);
  const submittingRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [note, setNote] = React.useState('');
  const [catalog, setCatalog] = React.useState<MediaCatalog | null>(null);
  const [config, setConfig] = React.useState<MediaConfig | null>(null);
  const [catalogReady, setCatalogReady] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [pickingTarget, setPickingTarget] = React.useState<PickingTarget | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = React.useState(false);
  const [urlDraftKind, setUrlDraftKind] = React.useState<'video' | 'audio'>('video');
  const [urlDraftValue, setUrlDraftValue] = React.useState('');
  const [urlDraftError, setUrlDraftError] = React.useState('');
  const [mentionQuery, setMentionQuery] = React.useState<{ start: number; end: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = React.useState(0);
  const [livePromptDraft, setLivePromptDraft] = React.useState<string | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const mentionBackdropRef = React.useRef<HTMLDivElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const videoGestureRef = React.useRef<VideoPointerGesture | null>(null);
  const suppressMediaClickRef = React.useRef(false);
  const patchRef = React.useRef(data.onPatch);
  patchRef.current = data.onPatch;
  const latestNodeRef = React.useRef(item);
  latestNodeRef.current = item;

  const handleVideoPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    videoGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  }, []);

  const handleVideoPointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = videoGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.moved) return;
    gesture.moved = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > VIDEO_DRAG_CANCEL_DISTANCE;
  }, []);

  const finishVideoPointer = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = videoGestureRef.current;
    if (gesture?.pointerId === event.pointerId && gesture.moved) {
      suppressMediaClickRef.current = true;
      window.setTimeout(() => { suppressMediaClickRef.current = false; }, 0);
    }
    videoGestureRef.current = null;
  }, []);

  const handleVideoClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (suppressMediaClickRef.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const video = videoRef.current;
    if (!video) { setPlaybackRequested(true); return; }
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }, []);

  const legacyResult = resultFromLegacyTask(data);
  const results = mergeResults(item.videoResults, legacyResult);
  const activeResult = results.find(result => result.id === item.activeVideoResultId) ?? results.at(-1);
  const mediaSrc = activeResult ? projectFileUrl(activeResult.path) : '';
  React.useEffect(() => {
    if (!mediaSrc || showPlayer || !nearby) return;
    const controller = new AbortController();
    loadVideoPoster(mediaSrc, controller.signal).then(image => {
      if (!controller.signal.aborted) setPoster({ src: mediaSrc, image });
    }, () => {});
    return () => controller.abort();
  }, [mediaSrc, showPlayer, nearby]);
  React.useEffect(() => {
    if (playbackRequested) void videoRef.current?.play().catch(() => setPlaybackRequested(false));
  }, [playbackRequested]);
  const [draggingTextPath, setDraggingTextPath] = React.useState<string | null>(null);
  const [dropTextPath, setDropTextPath] = React.useState<string | null>(null);
  const currentInputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
  const upstreamUpdated = Boolean(
    activeResult?.path
    && item.lastGeneratedInputsHash
    && currentInputsHash
    && item.lastGeneratedInputsHash !== currentInputsHash,
  );
  const linkedImages = (item.linkedAttachments ?? []).filter(attachment => attachment.mimeType.startsWith('image/'));
  const manualImages = (item.storyboardVideoFrames ?? item.videoReferenceFrames ?? []).filter(attachment => attachment.mimeType.startsWith('image/'));
  const imageSources = item.storyboardVideoFrames
    ? manualImages
    : [...linkedImages, ...manualImages];
  const textSources = (item.linkedAttachments ?? []).filter(attachment => !attachment.mimeType.startsWith('image/'));
  const omniMediaList = item.videoReferenceMedia ?? [];
  const requestedMode: VideoMode = item.videoMode === 'i2v'
    ? 'firstlast'
    : item.videoMode
      ?? (imageSources.length >= 3 || omniMediaList.length > 0 ? 'omni' : imageSources.length >= 1 ? 'firstlast' : 't2v');

  React.useEffect(() => {
    let active = true;
    void loadSharedVideoMediaMeta().then(({ catalog: nextCatalog, config: nextConfig }) => {
      if (!active) return;
      if (nextCatalog) setCatalog(nextCatalog);
      if (nextConfig) setConfig(nextConfig);
      setCatalogReady(true);
    });
    return () => { active = false; };
  }, []);

  const rawFirst = imageSources[0];
  const rawLast = imageSources[1];
  const swapped = requestedMode === 'firstlast' && Boolean(item.videoFramesSwapped && rawFirst && rawLast);
  const slotFirstSource = swapped ? rawLast : rawFirst;
  const slotLastSource = swapped ? rawFirst : rawLast;
  const firstFrameUrl = item.videoFirstFrameUrl?.trim() ?? '';
  const lastFrameUrl = item.videoLastFrameUrl?.trim() ?? '';
  const hasLastFrame = requestedMode === 'firstlast' && Boolean(slotLastSource || lastFrameUrl);

  const configuredProviders = new Set(media.video.map(model => model.provider));
  // HyperFrames consumes a composition directory rather than this card's
  // prompt/image contract, so it belongs to its dedicated workflow surface.
  const catalogModels = media.video;
  // Settings and all canvas cards share one configuration-backed model list.
  const visibleModels = catalogModels;
  const preferredForMode = visibleModels.find(model => configuredProviders.has(model.provider) && model.default && supportsMode(model, requestedMode, hasLastFrame))
    ?? visibleModels.find(model => configuredProviders.has(model.provider) && supportsMode(model, requestedMode, hasLastFrame))
    ?? visibleModels.find(model => model.default && supportsMode(model, requestedMode, hasLastFrame))
    ?? visibleModels.find(model => supportsMode(model, requestedMode, hasLastFrame))
    ?? visibleModels.find(model => configuredProviders.has(model.provider) && canEnterMode(model, requestedMode))
    ?? visibleModels.find(model => canEnterMode(model, requestedMode));
  const selectedModel = visibleModels.find(model => model.id === item.videoModel)
    ?? (item.videoModel ? { ...FALLBACK_MODEL, id: item.videoModel, label: vn().errors.modelUnconfigured(item.videoModel), provider: '', caps: [] } : undefined)
    ?? preferredForMode
    ?? FALLBACK_MODEL;
  const selectedProviderReady = media.ready && visibleModels.some(model => model.id === selectedModel.id);
  const supportsCurrentMode = supportsMode(selectedModel, requestedMode, hasLastFrame);
  const firstLastUpgradeModel = requestedMode === 'firstlast' && hasLastFrame && !selectedModel.caps.includes('firstlast')
    ? visibleModels.find(model => configuredProviders.has(model.provider) && model.caps.includes('firstlast'))
    : undefined;
  const omniImages = imageSources.slice(0, MAX_OMNI_IMAGES);
  const modeImageSources = requestedMode === 't2v'
    ? []
    : requestedMode === 'omni'
      ? omniImages
      : [slotFirstSource, slotLastSource].filter((source): source is NonNullable<typeof slotFirstSource> => Boolean(source));
  const firstFrameAspect = requestedMode === 'firstlast'
    ? imageAspectFromDimensions(slotFirstSource?.naturalWidth, slotFirstSource?.naturalHeight)
    : undefined;
  const effectiveAspect = requestedMode === 'firstlast'
    ? item.videoAspect ?? firstFrameAspect ?? '16:9'
    : item.videoAspect ?? '16:9';
  const hasRequiredImages = requestedMode === 't2v'
    || (requestedMode === 'firstlast' && Boolean(slotFirstSource || firstFrameUrl))
    || (requestedMode === 'omni' && (omniImages.length > 0 || omniMediaList.length > 0));
  const canRetrieve = false;
  const hasPromptSource = Boolean(item.text?.trim() || textSources.length);
  const disabled = busy || submitting;
  const lengthOptions = videoGenerationLengths(selectedModel.id, catalog?.videoLengthsSec);  const generationLength = lengthOptions.includes(item.videoLength ?? 5) ? item.videoLength ?? 5 : lengthOptions[0]!;
  const consumedAutoRequest = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    const request = item.videoSubmitRequestId;
    if (!request || request === consumedAutoRequest.current || !catalogReady || !media.ready) return;
    consumedAutoRequest.current = request;
    patchRef.current(item.id, { videoSubmitRequestId: undefined });
    if (disabled) return;
    if (!hasPromptSource || !supportsCurrentMode || !hasRequiredImages) { setNote(vn().errors.cannotAutoGen); return; }
    void generate();
  }, [item.videoSubmitRequestId, catalogReady, media.ready, disabled, hasPromptSource, supportsCurrentMode, hasRequiredImages]);

  React.useEffect(() => {
    if (!catalog || !config || !media.ready || !selectedProviderReady) return;
    if (item.videoModel === selectedModel.id) return;
    patchRef.current(item.id, { videoModel: selectedModel.id });
  }, [catalog, config, media.ready, selectedProviderReady, item.id, item.videoModel, selectedModel.id]);

  React.useEffect(() => {
    if (!isLegacyVideoFrameSize(item.width, item.height)) return;
    const frame = getVideoFrameSize(item.videoAspect);
    patchRef.current(item.id, frame);
  }, [item.height, item.id, item.videoAspect, item.width]);

  React.useEffect(() => {
    if (requestedMode !== 'firstlast' || !firstFrameAspect || item.videoAspect) return;
    patchRef.current(item.id, {
      videoAspect: firstFrameAspect,
      ...(VIDEO_FRAME_SIZES[firstFrameAspect] ?? {}),
    });
  }, [firstFrameAspect, item.id, item.videoAspect, requestedMode]);

  React.useEffect(() => {
    if (!busy || !task?.id || task.backendOwned) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await projectFetch(`/media/tasks?includeDone=1&taskIds=${encodeURIComponent(task!.id)}`, { signal: controller.signal });
        if (!response.ok) throw new Error(vn().status.progressReconnect);
        const payload: ProjectMediaTasksResponse = await response.json();
        if (controller.signal.aborted || latestNodeRef.current.id !== item.id
          || latestNodeRef.current.videoTask?.id !== task!.id) return;
        const current = payload.tasks.find(value => value.taskId === task!.id);
        if (!current) throw new Error(vn().status.noTaskRecord);
        const progressList = Array.isArray(current.progress) ? current.progress : [];
        if (current.status === 'done') {
          const file = current.file as { name?: string; path?: string; size?: number; stub?: boolean; intentionalStub?: boolean; usedStubFallback?: boolean } | undefined;
          const path = file?.path || file?.name;
          if (!path || file?.size === 0 || file?.stub || file?.intentionalStub || file?.usedStubFallback) {
            patchRef.current(item.id, {
              videoTask: { ...task!, status: 'failed', error: vn().status.noRealVideo },
            });
            setNote('');
            return;
          }
          const result: CanvasVideoResult = {
            id: task!.id,
            path,
            createdAt: task!.createdAt ?? Date.now(),
            model: task!.model ?? item.videoModel ?? selectedModel.id,
            aspect: task!.aspect ?? item.videoAspect ?? '16:9',
            length: task!.length ?? item.videoLength ?? 5,
            resolution: task!.resolution ?? item.videoResolution ?? '720p',
          };
          patchRef.current(item.id, {
            videoTask: { ...task!, status: 'done', path, progress: progressList },
            videoResults: mergeResults(latestNodeRef.current.videoResults ?? results, result),
            activeVideoResultId: result.id,
            projectFilePath: path,
            sourceMime: 'video/mp4',
          });
          setNote('');
          return;
        }
        if (current.status === 'failed' || current.status === 'interrupted') {
          setNote('');
          const errorMessage = typeof current.error === 'string'
            ? current.error
            : current.error?.message || vn().status.taskInterrupted;
          patchRef.current(item.id, {
            videoTask: {
              ...task!,
              status: 'failed',
              progress: progressList,
              error: errorMessage,
            },
          });
          return;
        }
        const latestProgress = progressList.at(-1) || vn().status.generating;
        setNote(localizeDaemonMessage(latestProgress));
        patchRef.current(item.id, { videoTask: { ...task!, progress: progressList } });
      } catch (error) {
        if (controller.signal.aborted) return;
        setNote(error instanceof Error ? localizeDaemonMessage(error.message) : vn().status.reconnecting);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy, item.id, task?.id]);

  async function generate(retrieve = false) {
    if (!retrieve && !selectedProviderReady) { setNote(vn().errors.configureModel); return; }
    if (submittingRef.current || disabled || !hasPromptSource || !supportsCurrentMode || !hasRequiredImages) return;
    submittingRef.current = true;
    setSubmitting(true);
    setNote(retrieve ? vn().status.retrieving : vn().status.submitting);
    try {
      const prompt = await generationPrompt(data);
      // Reading linked references can outlive deletion/navigation. Before
      // acceptance there is no provider job to recover, so do not start one.
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      await flushCanvas();
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const requestId = crypto.randomUUID();
      const submitVideoMode = requestedMode === 'firstlast'
        ? (hasLastFrame ? 'firstlast' : 'i2v')
        : requestedMode;
      const imagePaths = modeImageSources.map(source => source.path);
      const imageUrlList = requestedMode === 'firstlast'
        ? (hasLastFrame && firstFrameUrl && lastFrameUrl ? [firstFrameUrl, lastFrameUrl] : firstFrameUrl ? [firstFrameUrl] : [])
        : [];
      const referenceMedia = requestedMode === 'omni' && omniMediaList.length > 0
        ? omniMediaList.map(entry => ({ kind: entry.kind, url: entry.url, ...(entry.label ? { label: entry.label } : {}) }))
        : undefined;
      const response = await submitMedia({
          clientRequestId: requestId,
          canvasDelivery: { nodeId: item.id, kind: 'video', basePath: item.projectFilePath || '', baseVersion: item.activeVideoResultId || '',
            fileUrl: projectFileUrl(projectLayoutPath(PROJECT_LAYOUT.videos, `${item.id}-${requestId}.mp4`)) },
          ...(retrieve ? { resumeTaskId: task!.id } satisfies MediaTaskResumeRequest : {}),
          surface: 'video',
          videoMode: submitVideoMode,
          model: selectedModel.id,
          prompt,
          length: generationLength,
          resolution: item.videoResolution ?? '720p',
          aspect: effectiveAspect,
          ...(imagePaths.length > 0 ? { image: imagePaths[0]!, images: imagePaths } : {}),
          ...(imagePaths.length === 0 && imageUrlList.length === 1 ? { imageUrl: imageUrlList[0]! } : {}),
          ...(imagePaths.length === 0 && imageUrlList.length > 1 ? { imageUrls: imageUrlList } : {}),
          ...(referenceMedia ? { referenceMedia } : {}),
          output: projectLayoutPath(PROJECT_LAYOUT.videos, `${item.id}-${crypto.randomUUID()}.mp4`),
          lineage: { sourceNodeIds: [item.id] },
      });
      const payload = await response.json();
      if (!response.ok || !payload.taskId) {
        throw new Error(typeof payload.error === 'string' ? payload.error : payload.error?.message || vn().status.submitFailed);
      }
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
      if (payload.canvasDeliveryOwned) {
        if (inputsHash) data.onPatch(item.id, { lastGeneratedInputsHash: inputsHash });
        setAcceptedTaskId(payload.taskId);
        setNote('');
        return;
      }
      const startedAt = Date.now();
      setNote('');
      data.onPatch(item.id, {
        ...(inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        videoTask: {
          id: payload.taskId,
          status: 'running',
          model: selectedModel.id,
          aspect: effectiveAspect,
          length: generationLength,
          resolution: item.videoResolution ?? '720p',
          createdAt: startedAt,
          progress: [],
        },
        videoResults: results,
      });
    } catch (error) {
      setNote(error instanceof Error ? error.message : vn().status.submitFailedRetry);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const progressText = task?.progress?.at(-1);
  const statusText = busy
    ? note || (progressText ? localizeDaemonMessage(progressText) : '') || vn().status.generating
    : submitting
      ? note || vn().status.submitting
      : task?.status === 'failed'
        ? vn().status.genFailed
        : activeResult
          ? vn().status.done
          : vn().labels[VIDEO_MODES.find(mode => mode.id === requestedMode)!.labelKey];
  const taskError = task?.status === 'failed' && task.error ? localizeDaemonMessage(task.error) : '';
  const sourceModeError = !supportsCurrentMode
    ? vn().errors.modeUnsupported(selectedModel.label, vn().labels[VIDEO_MODES.find(mode => mode.id === requestedMode)!.labelKey])
    : '';
  const missingFramesHint = supportsCurrentMode && !hasRequiredImages
    ? requestedMode === 'omni'
      ? vn().hints.needOmniAsset
      : vn().hints.needOneImage
    : '';
  const providerError = media.ready && !selectedProviderReady
    ? vn().errors.providerNotConfigured(providerLabel(catalog, selectedModel))
    : '';

  const downloadActive = () => {
    if (!activeResult) return;
    if (uiHost?.downloadResource) {
      void uiHost.downloadResource({ url: projectFileUrl(activeResult.path), fileName: activeResult.path, nodeId: item.id }).catch(error => setNote(error instanceof Error ? error.message : vn().errors.downloadFailed));
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = projectFileUrl(activeResult.path);
    anchor.download = activeResult.path.split('/').at(-1) || 'video.mp4';
    anchor.click();
  };

  const framePickerResources = (data.canvasMediaResources ?? [])
    .filter(resource => resource.path && (resource.kind === 'image' || (resource.mimeType ?? '').startsWith('image/')));

  const updateManualFrames = (nextFrames: typeof manualImages, extraPatch: Record<string, unknown> = {}) => {
    const node = latestNodeRef.current;
    data.onPatch(item.id, {
      ...(node.storyboardVideoFrames ? { storyboardVideoFrames: nextFrames } : { videoReferenceFrames: nextFrames }),
      ...extraPatch,
    });
  };

  const addVideoFrames = (
    refs: Array<{ name: string; path: string; mimeType: string; size: number }>,
    target: PickingTarget = pickingTarget ?? 'omni',
  ) => {
    if (!refs.length) return;
    const node = latestNodeRef.current;
    const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    const mapped = refs.map(ref => ({ ...ref, sourceNodeId: '' }));
    if (target === 'first') {
      const next = [...base];
      if (node.videoFramesSwapped && next.length >= 2) {
        next[1] = mapped[0]!;
      } else {
        next[0] = mapped[0]!;
      }
      updateManualFrames(next.filter(Boolean));
      return;
    }
    if (target === 'last') {
      const linked = (node.linkedAttachments ?? []).filter(a => a.mimeType.startsWith('image/'));
      const currentTotal = (node.storyboardVideoFrames ? 0 : linked.length) + base.length;
      if (currentTotal === 0) {
        updateManualFrames([mapped[0]!]);
        return;
      }
      const next = [...base];
      const targetIndex = node.storyboardVideoFrames
        ? (node.videoFramesSwapped && next.length >= 2 ? 0 : 1)
        : Math.max(0, 1 - linked.length);
      next[targetIndex] = mapped[0]!;
      updateManualFrames(next.filter(Boolean));
      return;
    }
    const merged = [...new Map([...base, ...mapped].map(ref => [ref.path, ref])).values()].slice(0, MAX_OMNI_IMAGES);
    updateManualFrames(merged);
  };

  const removeFrameByPath = (targetPath: string) => {
    const node = latestNodeRef.current;
    const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    const next = base.filter(ref => ref.path !== targetPath);
    updateManualFrames(next, { ...(next.length < 2 ? { videoFramesSwapped: false } : {}) });
  };

  const uploadVideoFrames = async (files: readonly File[]) => {
    try {
      if (!data.onUploadReference) throw new Error(vn().errors.uploadUnsupported);
      if (files.some(file => !file.type.startsWith('image/'))) throw new Error(vn().errors.pickImageRef);
      const refs = await Promise.all(files.map(async file => ({ ...await data.onUploadReference!(file), name: file.name, mimeType: file.type, size: file.size })));
      addVideoFrames(refs, pickingTarget ?? 'omni');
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
    const nextList: OmniMediaEntry[] = [
      ...omniMediaList,
      { id: crypto.randomUUID(), kind: urlDraftKind, url: clean },
    ];
    data.onPatch(item.id, { videoReferenceMedia: nextList });
    setUrlDraftValue('');
    setUrlDraftError('');
    setUrlPopoverOpen(false);
  };

  const removeOmniMedia = (id: string) => {
    data.onPatch(item.id, { videoReferenceMedia: omniMediaList.filter(entry => entry.id !== id) });
  };

  const linkedPathSet = new Set(linkedImages.map(img => img.path));
  let videoRefCount = 0;
  let audioRefCount = 0;
  const omniMentionItems: OmniMentionItem[] = [
    ...omniImages.map((img, index) => {
      const canRemove = Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(img.path);
      return {
        id: `img:${img.path}`,
        kind: 'image' as const,
        tag: `${vn().labels.imageRefPrefix}${index + 1}`,
        label: img.name || img.path.split('/').at(-1) || `${index + 1}`,
        src: projectFileUrl(img.path),
        canRemove,
        onRemove: canRemove ? () => removeFrameByPath(img.path) : undefined,
      };
    }),
    ...omniMediaList.map((entry) => {
      const tag = entry.kind === 'video'
        ? `${vn().labels.videoRefLabel}${++videoRefCount}`
        : `${vn().labels.audioRefLabel}${++audioRefCount}`;
      let shortLabel = entry.label || entry.url;
      try {
        const parsed = new URL(entry.url);
        shortLabel = entry.label || parsed.pathname.split('/').filter(Boolean).at(-1) || parsed.hostname;
      } catch {
        // Keep raw label
      }
      return {
        id: entry.id,
        kind: entry.kind,
        tag,
        label: shortLabel,
        canRemove: true,
        onRemove: () => removeOmniMedia(entry.id),
      };
    }),
  ];

  const filteredMentions = mentionQuery
    ? omniMentionItems.filter(entry => {
        const q = mentionQuery.query.toLowerCase();
        return !q || entry.tag.toLowerCase().includes(q) || entry.label.toLowerCase().includes(q);
      })
    : [];

  const validOmniTags = React.useMemo(
    () => new Set(omniMentionItems.map(entry => `@${entry.tag}`)),
    [omniMentionItems],
  );
  const renderedPromptText = livePromptDraft ?? (item.text ?? '');
  const promptSegments = React.useMemo(() => {
    if (!renderedPromptText || requestedMode !== 'omni') return [];
    const segments: Array<{ text: string; mention: boolean }> = [];
    const pattern = /@(?:图|视频|音频|文件|Image|Video|Audio|File)\d+/gu;
    let cursor = 0;
    for (const match of renderedPromptText.matchAll(pattern)) {
      const token = match[0];
      const start = match.index ?? 0;
      if (validOmniTags.size > 0 && !validOmniTags.has(token)) continue;
      if (start > cursor) segments.push({ text: renderedPromptText.slice(cursor, start), mention: false });
      segments.push({ text: token, mention: true });
      cursor = start + token.length;
    }
    if (cursor < renderedPromptText.length) {
      segments.push({ text: renderedPromptText.slice(cursor), mention: false });
    }
    return segments;
  }, [renderedPromptText, requestedMode, validOmniTags]);
  const hasPromptMentionTags = requestedMode === 'omni' && promptSegments.some(segment => segment.mention);

  const insertTextWithCursor = (nextText: string, nextCursor: number) => {
    setLivePromptDraft(null);
    data.onPatch(item.id, { text: nextText });
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const applyMentionItem = (entry: OmniMentionItem) => {
    const el = textareaRef.current;
    const current = el?.value ?? item.text ?? '';
    const token = `@${entry.tag} `;
    if (mentionQuery) {
      const nextText = `${current.slice(0, mentionQuery.start)}${token}${current.slice(mentionQuery.end)}`;
      insertTextWithCursor(nextText, mentionQuery.start + token.length);
      return;
    }
    const selStart = el?.selectionStart ?? current.length;
    const selEnd = el?.selectionEnd ?? current.length;
    const before = current.slice(0, selStart);
    const needsSpace = before.length > 0 && !/[\s@]$/.test(before);
    const insertion = `${needsSpace ? ' ' : ''}${token}`;
    const nextText = `${before}${insertion}${current.slice(selEnd)}`;
    insertTextWithCursor(nextText, before.length + insertion.length);
  };

  const syncMentionState = (value: string) => {
    if (requestedMode !== 'omni' || omniMentionItems.length === 0) {
      if (mentionQuery) setMentionQuery(null);
      return;
    }
    const cursor = textareaRef.current?.selectionStart ?? value.length;
    const prefix = value.slice(0, cursor);
    const match = prefix.match(/(?:^|[\s\n，。、,.!?])@([^\s@]{0,20})$/);
    if (!match) {
      if (mentionQuery) setMentionQuery(null);
      return;
    }
    const atIndex = prefix.lastIndexOf('@');
    if (atIndex < 0) return;
    setMentionQuery({ start: atIndex, end: cursor, query: match[1] ?? '' });
    setMentionIndex(0);
  };

  const openVideoDetail = React.useCallback(() => {
    if (!activeResult?.path) return;
    videoRef.current?.pause();
    setPlaybackRequested(false);
    void openArtifact({
      kind: 'project-file',
      path: activeResult.path,
      mimeType: item.sourceMime || 'video/mp4',
    });
  }, [activeResult]);

  const videoCanRun = !busy && !submitting && !disabled && hasPromptSource && supportsCurrentMode && hasRequiredImages && (canRetrieve || selectedProviderReady);
  const videoError = !busy && !submitting ? (providerError || sourceModeError || taskError || note) : '';
  const videoFailed = Boolean(!busy && !submitting && (task?.status === 'failed' || videoError));
  useRegisterCascadeRunner(item.id, {
    title: () => item.title || vn().labels.video,
    trigger: () => generate(canRetrieve),
    isRunning: () => busy || submitting,
    isStale: () => upstreamUpdated,
    canRun: () => videoCanRun,
  });

  return (
    <CanvasOutputNode
      className={`video-asset-node${results.length > 1 ? ' has-multiple-versions' : ''}`}
      excludedNodeKinds={excludedCanvasDownstreamKinds('video')}
      selected={selected}
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={videoCanRun ? () => { void generate(canRetrieve); } : undefined}
      title={item.title || vn().labels.video}
      icon={<Icon name="video" size={16} />}
      minWidth={280}
      minHeight={158}
      keepAspectRatio
      hideNodeActions={Boolean(selected && ((activeResult && !busy && !submitting) || (!activeResult && videoFailed)))}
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
      {selected && activeResult && !busy && !submitting && (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={vn().ui.openDetail}
          onPointerDown={event => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={vn().ui.openDetail}
            aria-label={vn().ui.openDetail}
            onClick={event => {
              event.stopPropagation();
              openVideoDetail();
            }}
          >
            <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{vn().ui.openDetail}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          <CanvasSaveAssetButton nodeId={item.id} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            extraItems={[
              {
                id: 'preview-video',
                label: vn().labels.enlargePreview,
                icon: <Eye size={14} strokeWidth={1.75} aria-hidden="true" />,
                onSelect: () => setPreviewOpen(true),
              },
              {
                id: 'download-video',
                label: vn().ui.downloadVideo,
                icon: <Download size={14} strokeWidth={1.75} aria-hidden="true" />,
                onSelect: downloadActive,
              },
            ]}
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      )}
      <CanvasOutputFrame
        state={busy || submitting ? 'generating' : videoFailed ? 'failed' : activeResult ? 'preview' : 'empty'}
        hasContent={Boolean(activeResult)}
      >
        {(busy || submitting) && !activeResult ? (
          <CanvasOutputStatus />
        ) : activeResult ? (<>
          {showPlayer ? <video
            ref={videoRef}
            className="video-node-media nopan"
            controls
            controlsList="nodownload"
            playsInline
            preload="metadata"
            poster={poster?.src === mediaSrc ? poster.image : undefined}
            src={mediaSrc}
            onPlay={() => setPlaybackRequested(true)}
            onPause={() => setPlaybackRequested(false)}
            onEnded={() => setPlaybackRequested(false)}
            aria-label={vn().labels.generatedVideo}
            onMouseDown={event => event.stopPropagation()}
            onPointerDown={event => event.stopPropagation()}
          /> : poster?.src === mediaSrc ? (
            <>
              <img className="video-node-media" src={poster.image} alt={vn().labels.videoPreview} decoding="async" draggable={false} />
              <span className="video-node-poster-play" aria-hidden="true">
                <Play size={16} fill="currentColor" strokeWidth={1.75} />
              </span>
            </>
          ) : <div className="canvas-static-preview"><Icon name="video" size={48} /></div>}
          <div
            className="video-node-interaction-layer node-drag-surface nopan"
            role="button"
            tabIndex={0}
            aria-label={vn().ui.playOrScrub}
            onClick={handleVideoClick}
            onClickCapture={event => {
              if (!suppressMediaClickRef.current) return;
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerDown={handleVideoPointerDown}
            onPointerMove={handleVideoPointerMove}
            onPointerUp={finishVideoPointer}
            onPointerCancel={finishVideoPointer}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              const video = videoRef.current;
              if (!video) return;
              if (video.paused) void video.play().catch(() => undefined);
              else video.pause();
            }}
            onWheel={event => event.stopPropagation()}
          />
        </>) : videoFailed ? (
          <CanvasFailedState
            kind="video"
            error={videoError || task?.error}
            onRetry={videoCanRun ? () => { void generate(canRetrieve); } : undefined}
          />
        ) : (
          <CanvasEmptyCardSurface
            icon={<Icon name="video" size={22} strokeWidth={1.75} />}
            hint="拖入视频，或点击输入提示词生成"
            ariaLabel={vn().ui.previewArea}
          />
        )}

        {activeResult && videoFailed ? (
          <CanvasFailedState
            compact
            kind="video"
            error={videoError || task?.error}
            onRetry={videoCanRun ? () => { void generate(canRetrieve); } : undefined}
          />
        ) : null}
      </CanvasOutputFrame>

      {results.length > 1 && (
        <div
          className="storyboard-stack-pages video-version-pages nodrag nopan nowheel"
          role="group"
          aria-label={vn().labels.history}
          onPointerDown={event => event.stopPropagation()}
          onWheel={event => event.stopPropagation()}
        >
          {results.map((result, index) => (
            <button
              key={result.id}
              type="button"
              aria-label={vn().ui.viewResult(index + 1)}
              aria-pressed={activeResult?.id === result.id}
              onClick={() => data.onPatch(item.id, { activeVideoResultId: result.id, projectFilePath: result.path })}
            >
              <VideoVersionThumb path={result.path} index={index} />
            </button>
          ))}
        </div>
      )}

      {!busy && !submitting && missingFramesHint ? (
        <p className={styles.unconfiguredNotice} role="status">{missingFramesHint}</p>
      ) : null}

      {pickingTarget ? (
        <ImageReferenceResourcePicker
          open
          singleSelection={pickingTarget !== 'omni'}
          resources={framePickerResources}
          onClose={() => setPickingTarget(null)}
          onUseCanvas={ids => {
            addVideoFrames(framePickerResources
              .filter(resource => ids.includes(resource.id) && resource.path)
              .map(resource => ({ name: resource.name, path: resource.path!, mimeType: resource.mimeType || 'image/png', size: 0 })), pickingTarget);
            setPickingTarget(null);
          }}
          onUseLibrary={files => uploadVideoFrames(files)}
          onUpload={files => uploadVideoFrames(Array.from(files || []))}
        />
      ) : null}

      {selected && (
        <CanvasComposerShell
          ownerId={item.id}
          expanded={expanded}
          className="basic-output-composer image-asset-prompt-composer video-node-composer"
          onSubmit={event => {
            event.preventDefault();
            void generate(canRetrieve);
          }}
          data-action-ui-id="video-generation-composer"
        >
          <div className={styles.modeHeaderRow}>
            <div className={styles.modeBar} role="tablist" aria-label={vn().ui.genMode}>
              {VIDEO_MODES.map(mode => {
                const capableModel = visibleModels.find(model => configuredProviders.has(model.provider) && canEnterMode(model, mode.id))
                  ?? visibleModels.find(model => canEnterMode(model, mode.id));
                return (
                  <Button
                    key={mode.id}
                    type="button"
                    variant="ghost"
                    className={styles.modeButton}
                    role="tab"
                    aria-selected={requestedMode === mode.id}
                    disabled={disabled || !capableModel}
                    title={capableModel
                      ? configuredProviders.has(capableModel.provider)
                        ? vn().labels[mode.labelKey]
                        : vn().errors.modeNeedsProvider(vn().labels[mode.labelKey], providerLabel(catalog, capableModel))
                      : vn().errors.catalogNoMode(vn().labels[mode.labelKey])}
                    onClick={() => {
                      setMentionQuery(null);
                      setUrlPopoverOpen(false);
                      const keepCurrent = canEnterMode(selectedModel, mode.id);
                      data.onPatch(item.id, {
                        videoMode: mode.id,
                        ...(!keepCurrent && capableModel ? { videoModel: capableModel.id } : {}),
                      });
                    }}
                  >
                    {vn().labels[mode.labelKey]}
                  </Button>
                );
              })}
            </div>
            <CanvasComposerExpandButton expanded={expanded} onClick={() => setExpanded(value => !value)} />
          </div>

          {textSources.length > 0 && (
            <div className="minimax-image-attachments" aria-label={vn().ui.upstreamAssets}>
              {textSources.map((source, idx) => (
                <CanvasComposerAttachment
                  key={`${source.path}-text`}
                  name={source.name}
                  mimeType={source.mimeType}
                  className="is-linked"
                  indexLabel={textSources.length > 1 ? String(idx + 1) : undefined}
                  draggable={textSources.length > 1 && !disabled}
                  dropTarget={dropTextPath === source.path && draggingTextPath !== source.path}
                  onDragStart={event => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', source.path);
                    setDraggingTextPath(source.path);
                  }}
                  onDragOver={event => {
                    if (!draggingTextPath || draggingTextPath === source.path) return;
                    event.preventDefault();
                    setDropTextPath(source.path);
                  }}
                  onDragLeave={() => setDropTextPath(cur => cur === source.path ? null : cur)}
                  onDrop={event => {
                    event.preventDefault();
                    const fromPath = event.dataTransfer.getData('text/plain') || draggingTextPath;
                    if (fromPath && fromPath !== source.path) {
                      const allPaths = (item.linkedAttachments || []).map(a => a.path);
                      data.onPatch(item.id, { linkedAttachmentOrder: reorderAttachmentPaths(allPaths, fromPath, source.path) });
                    }
                    setDraggingTextPath(null);
                    setDropTextPath(null);
                  }}
                  onDragEnd={() => { setDraggingTextPath(null); setDropTextPath(null); }}
                />
              ))}
            </div>
          )}

          {requestedMode === 'firstlast' && (
            <div className={styles.frameSlotBar}>
              <div
                role="button"
                tabIndex={disabled ? -1 : 0}
                className={`${styles.frameSlot}${!slotFirstSource && !firstFrameUrl ? ` ${styles.frameSlotEmpty}` : ''}`}
                aria-label={vn().labels.firstFrame}
                onClick={() => { if (!disabled) setPickingTarget('first'); }}
                onKeyDown={event => {
                  if (disabled || (event.key !== 'Enter' && event.key !== ' ')) return;
                  event.preventDefault();
                  setPickingTarget('first');
                }}
              >
                {slotFirstSource || firstFrameUrl ? (
                  <>
                    <img
                      className={styles.frameSlotThumb}
                      src={slotFirstSource ? projectFileUrl(slotFirstSource.path) : firstFrameUrl}
                      alt={vn().labels.firstFrame}
                      draggable={false}
                    />
                    <span className={styles.frameSlotCopy}>
                      <span className={styles.frameSlotLabel}>{vn().labels.firstFrame}</span>
                      <span className={styles.frameSlotName}>{slotFirstSource?.name || firstFrameUrl}</span>
                    </span>
                    {slotFirstSource && (Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(slotFirstSource.path)) && (
                      <button
                        type="button"
                        className={styles.frameSlotRemove}
                        aria-label={`${vn().ui.removeAsset} ${vn().labels.firstFrame}`}
                        disabled={disabled}
                        onClick={event => {
                          event.stopPropagation();
                          removeFrameByPath(slotFirstSource.path);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </>
                ) : (
                  <span>+ {vn().labels.firstFrame}</span>
                )}
              </div>

              <button
                type="button"
                className={styles.frameSwapBtn}
                aria-label={vn().ui.swapFrames}
                title={vn().ui.swapFrames}
                disabled={disabled || !rawFirst || !rawLast}
                onClick={() => {
                  data.onPatch(item.id, { videoFramesSwapped: !item.videoFramesSwapped });
                }}
              >
                ⇄
              </button>

              <div
                role="button"
                tabIndex={disabled ? -1 : 0}
                className={`${styles.frameSlot}${!slotLastSource && !lastFrameUrl ? ` ${styles.frameSlotEmpty}` : ''}`}
                aria-label={vn().labels.lastFrameOptional}
                onClick={() => { if (!disabled) setPickingTarget('last'); }}
                onKeyDown={event => {
                  if (disabled || (event.key !== 'Enter' && event.key !== ' ')) return;
                  event.preventDefault();
                  setPickingTarget('last');
                }}
              >
                {slotLastSource || lastFrameUrl ? (
                  <>
                    <img
                      className={styles.frameSlotThumb}
                      src={slotLastSource ? projectFileUrl(slotLastSource.path) : lastFrameUrl}
                      alt={vn().labels.lastFrame}
                      draggable={false}
                    />
                    <span className={styles.frameSlotCopy}>
                      <span className={styles.frameSlotLabel}>{vn().labels.lastFrame}</span>
                      <span className={styles.frameSlotName}>{slotLastSource?.name || lastFrameUrl}</span>
                    </span>
                    {slotLastSource && (Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(slotLastSource.path)) && (
                      <button
                        type="button"
                        className={styles.frameSlotRemove}
                        aria-label={`${vn().ui.removeAsset} ${vn().labels.lastFrame}`}
                        disabled={disabled}
                        onClick={event => {
                          event.stopPropagation();
                          removeFrameByPath(slotLastSource.path);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </>
                ) : (
                  <span>+ {vn().labels.lastFrameOptional}</span>
                )}
              </div>
            </div>
          )}

          {requestedMode === 'firstlast' && hasLastFrame && !supportsCurrentMode && (
            <div className={styles.modelSwitchHint} role="status">
              <span>{vn().hints.lastFrameNeedsModel(selectedModel.label)}</span>
              {firstLastUpgradeModel && (
                <button
                  type="button"
                  className={styles.modelSwitchBtn}
                  onClick={() => {
                    setNote('');
                    data.onPatch(item.id, { videoModel: firstLastUpgradeModel.id });
                  }}
                >
                  {vn().hints.switchToFirstLast(firstLastUpgradeModel.label)}
                </button>
              )}
            </div>
          )}

          {requestedMode === 'omni' && (
            <>
              <div className={styles.omniPool} aria-label={vn().ui.upstreamAssets}>
                {omniMentionItems.map(entry => (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={disabled ? -1 : 0}
                    className={styles.omniChip}
                    title={vn().ui.clickToMention(`@${entry.tag}`)}
                    onClick={() => applyMentionItem(entry)}
                    onKeyDown={event => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      applyMentionItem(entry);
                    }}
                  >
                    {entry.src ? (
                      <img className={styles.omniChipThumb} src={entry.src} alt={entry.tag} draggable={false} />
                    ) : (
                      <span className={styles.omniChipIcon} aria-hidden="true">
                        <Icon name={entry.kind === 'video' ? 'video' : 'file'} size={14} />
                      </span>
                    )}
                    <span className={styles.omniTag}>@{entry.tag}</span>
                    <span className={styles.omniName}>{entry.label}</span>
                    {entry.canRemove && entry.onRemove && (
                      <button
                        type="button"
                        className={styles.frameSlotRemove}
                        aria-label={`${vn().ui.removeAsset} ${entry.tag}`}
                        disabled={disabled}
                        onClick={event => {
                          event.stopPropagation();
                          entry.onRemove?.();
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
                {omniImages.length < MAX_OMNI_IMAGES && (
                  <button
                    type="button"
                    className={styles.omniAddBtn}
                    disabled={disabled}
                    onClick={() => setPickingTarget('omni')}
                  >
                    {vn().ui.addImageAsset}
                  </button>
                )}
                <button
                  type="button"
                  className={styles.omniAddBtn}
                  disabled={disabled}
                  onClick={() => {
                    setUrlPopoverOpen(value => !value);
                    setUrlDraftError('');
                  }}
                >
                  {vn().ui.addMediaUrl}
                </button>
              </div>

              {urlPopoverOpen && (
                <div className={styles.omniUrlPopover} role="group" aria-label={vn().ui.omniUrlTitle}>
                  <div className={styles.omniUrlTypeGroup}>
                    <button
                      type="button"
                      className={styles.omniUrlTypeBtn}
                      aria-pressed={urlDraftKind === 'video'}
                      onClick={() => setUrlDraftKind('video')}
                    >
                      {vn().ui.omniUrlVideo}
                    </button>
                    <button
                      type="button"
                      className={styles.omniUrlTypeBtn}
                      aria-pressed={urlDraftKind === 'audio'}
                      onClick={() => setUrlDraftKind('audio')}
                    >
                      {vn().ui.omniUrlAudio}
                    </button>
                  </div>
                  <input
                    className={styles.omniUrlInput}
                    type="url"
                    placeholder={vn().ui.omniUrlPlaceholder}
                    value={urlDraftValue}
                    onChange={event => {
                      setUrlDraftValue(event.target.value);
                      if (urlDraftError) setUrlDraftError('');
                    }}
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addOmniMediaUrl();
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        setUrlPopoverOpen(false);
                      }
                    }}
                  />
                  <button type="button" className={styles.omniUrlActionBtn} onClick={addOmniMediaUrl}>
                    {vn().ui.omniUrlConfirm}
                  </button>
                  {urlDraftError && <p className={styles.omniUrlError}>{urlDraftError}</p>}
                </div>
              )}
            </>
          )}

          <div className={`minimax-image-prompt-wrap video-node-prompt-wrap ${styles.promptMentionWrap}`}>
            {mentionQuery && filteredMentions.length > 0 && (
              <div className={styles.mentionMenu} role="listbox" aria-label={vn().ui.mentionHeader}>
                <div className={styles.mentionHeader}>{vn().ui.mentionHeader}</div>
                {filteredMentions.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    aria-selected={idx === mentionIndex}
                    className={styles.mentionItem}
                    onMouseDown={event => {
                      event.preventDefault();
                      applyMentionItem(entry);
                    }}
                  >
                    {entry.src ? (
                      <img className={styles.omniChipThumb} src={entry.src} alt={entry.tag} draggable={false} />
                    ) : (
                      <span className={styles.omniChipIcon} aria-hidden="true">
                        <Icon name={entry.kind === 'video' ? 'video' : 'file'} size={14} />
                      </span>
                    )}
                    <span className={styles.omniTag}>@{entry.tag}</span>
                    <span className={styles.omniName}>{entry.label}</span>
                  </button>
                ))}
              </div>
            )}
            <div
              className={styles.mentionEditor}
              data-has-mentions={hasPromptMentionTags ? '' : undefined}
            >
              {hasPromptMentionTags && (
                <div ref={mentionBackdropRef} className={styles.mentionBackdrop} aria-hidden="true">
                  {promptSegments.map((seg, idx) =>
                    seg.mention ? (
                      <mark key={idx} className={styles.mentionPill}>
                        {seg.text}
                      </mark>
                    ) : (
                      <React.Fragment key={idx}>{seg.text}</React.Fragment>
                    ),
                  )}
                  {renderedPromptText.endsWith('\n') ? '\u200b' : ''}
                </div>
              )}
              <CompositionSafeTextarea
                ref={textareaRef}
                className={styles.mentionTextarea}
                aria-label={vn().ui.description}
                maxLength={7500}
                placeholder={
                  textSources.length
                    ? vn().ui.optionalExtra
                    : requestedMode === 'omni'
                      ? vn().ui.omniPlaceholder
                      : requestedMode === 'firstlast'
                        ? vn().ui.firstLastPlaceholder
                        : vn().ui.describePlaceholder
                }
                value={item.text ?? ''}
                disabled={disabled}
                onInput={event => setLivePromptDraft(event.currentTarget.value)}
                onBlur={() => {
                  setLivePromptDraft(null);
                  setMentionQuery(null);
                }}
                onScroll={event => {
                  if (mentionBackdropRef.current) {
                    mentionBackdropRef.current.scrollTop = event.currentTarget.scrollTop;
                  }
                }}
                onValueChange={text => {
                  setLivePromptDraft(null);
                  data.onPatch(item.id, { text });
                  syncMentionState(text);
                }}
                onClick={event => syncMentionState(event.currentTarget.value)}
                onKeyUp={event => {
                  if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(event.key)) return;
                  syncMentionState(event.currentTarget.value);
                }}
                onKeyDown={event => {
                  if (mentionQuery && filteredMentions.length > 0) {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      setMentionIndex(index => (index + 1) % filteredMentions.length);
                      return;
                    }
                    if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      setMentionIndex(index => (index - 1 + filteredMentions.length) % filteredMentions.length);
                      return;
                    }
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      event.preventDefault();
                      const picked = filteredMentions[mentionIndex] ?? filteredMentions[0];
                      if (picked) applyMentionItem(picked);
                      return;
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setMentionQuery(null);
                      return;
                    }
                  }
                  if (event.key === 'Backspace' && requestedMode === 'omni' && !disabled) {
                    const el = event.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    if (start === end && start > 0) {
                      const before = el.value.slice(0, start);
                      const tagMatch = /(@(?:图|视频|音频|文件|Image|Video|Audio|File)\d+) ?$/u.exec(before);
                      if (tagMatch && (validOmniTags.size === 0 || validOmniTags.has(tagMatch[1] ?? ''))) {
                        event.preventDefault();
                        const cut = start - tagMatch[0].length;
                        const nextText = `${el.value.slice(0, cut)}${el.value.slice(end)}`;
                        insertTextWithCursor(nextText, cut);
                        return;
                      }
                    }
                  }
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            </div>
            <span className="minimax-image-prompt-count">{(item.text ?? '').length} / 7500</span>
          </div>



          <div className="minimax-image-toolbar video-node-toolbar">
            <div className="minimax-image-toolbar-left video-node-toolbar-left">
              <label className="minimax-image-chip image-prompt-select-chip video-node-model-chip">
                <Select
                  aria-label={vn().labels.videoModel}
                  value={selectedModel.id}
                  disabled={disabled}
                  title={`${selectedModel.hint ?? selectedModel.label} · ${providerLabel(catalog, selectedModel)}`}
                  onChange={event => {
                    setNote('');
                    const nextModel = event.target.value;
                    data.onPatch(item.id, {
                      videoModel: nextModel,
                    });
                  }}
                >
                  {!visibleModels.some(model => model.id === selectedModel.id) && <option value={selectedModel.id} disabled>{selectedModel.label}{vn().ui.unavailable}</option>}
                  {visibleModels.map(model => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                </Select>
              </label>
              <VideoCameraMoveControl
                value={item.videoCameraMove}
                disabled={disabled}
                onChange={videoCameraMove => data.onPatch(item.id, { videoCameraMove })}
              />
              <span className="minimax-image-divider" aria-hidden="true" />
              <label className="minimax-image-chip image-prompt-select-chip is-ratio">
                <span className="minimax-ratio-icon" aria-hidden="true" style={{ aspectRatio: effectiveAspect.replace(':', ' / ') }} />
                <Select
                  aria-label={vn().ui.aspect}
                  value={effectiveAspect}
                  disabled={disabled}
                  title={vn().ui.pickAspect}
                  onChange={event => {
                    const aspect = event.target.value;
                    data.onPatch(item.id, { videoAspect: aspect, ...(VIDEO_FRAME_SIZES[aspect] ?? {}) });
                  }}
                >
                  {[...new Set([effectiveAspect, ...(catalog?.aspects?.length ? catalog.aspects : FALLBACK_ASPECTS)])]
                    .map(aspect => <option key={aspect}>{aspect}</option>)}
                </Select>
              </label>
              <label className="minimax-image-chip image-prompt-select-chip">
                <Select aria-label={vn().ui.resolution} value={item.videoResolution ?? '720p'} disabled={disabled} onChange={event => data.onPatch(item.id, { videoResolution: event.target.value })}>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </Select>
              </label>
              <label className="minimax-image-chip image-prompt-select-chip">
                <Select aria-label={vn().ui.duration} value={String(generationLength)} title={item.videoLength !== undefined && generationLength !== item.videoLength ? vn().ui.lengthMismatch(item.videoLength, generationLength) : undefined} disabled={disabled} onChange={event => data.onPatch(item.id, { videoLength: Number(event.target.value) })}>
                  {lengthOptions.map(length => <option key={length} value={length}>{length} {vn().labels.seconds}</option>)}
                </Select>
              </label>
            </div>            <div className="minimax-image-toolbar-right">
              <Button
                type="submit"
                variant="primary"
                size="icon"
                className="minimax-image-submit video-node-generate-button"
                aria-busy={busy || submitting}
                aria-label={busy ? vn().status.generatingShort : submitting ? vn().status.submittingShort : canRetrieve ? vn().status.retrieveResult : activeResult ? vn().status.generateAgain : vn().labels.generateVideo}
                title={busy ? statusText : canRetrieve ? vn().status.retrieveExisting : vn().labels.generateVideo}
                disabled={disabled || !hasPromptSource || !supportsCurrentMode || !hasRequiredImages || !selectedProviderReady}
              >
                {busy || submitting ? <span className="basic-output-spinner" aria-hidden="true" /> : <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />}
              </Button>
            </div>
          </div>
        </CanvasComposerShell>
      )}

      {previewOpen && activeResult ? (
        <CanvasHostedDialog open={previewOpen} onOpenChange={setPreviewOpen} className="video-node-preview-dialog" ariaLabel={vn().labels.videoPreview}>
          <div className="video-node-preview-dialog-header">
            <div><strong>{item.title || vn().labels.video}</strong><span>{activeResult.aspect} · {activeResult.length} {vn().labels.secondsDot} {activeResult.resolution}</span></div>
            <Button variant="ghost" size="icon" aria-label={vn().ui.closePreview} onClick={() => setPreviewOpen(false)}><Icon name="close" size={18} /></Button>
          </div>
          <video controls autoPlay playsInline src={projectFileUrl(activeResult.path)} aria-label={vn().ui.largePreview} />
        </CanvasHostedDialog>
      ) : null}

    </CanvasOutputNode>
  );
}
