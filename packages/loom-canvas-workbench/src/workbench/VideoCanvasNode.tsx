'use client';
import { localizeDaemonMessage } from '../locales/daemon-messages';
import { vn } from '../locales/video-node';
import styles from './VideoCanvasNode.module.css';
import { CanvasFailedState } from './CanvasFailedState';
import { CanvasEmptyCardSurface } from './CanvasNodeStarter';
import { PROJECT_LAYOUT, projectLayoutPath, videoGenerationLengths } from '@loom/contracts';import { CanvasSaveAssetButton } from './CanvasSaveAssetButton';
import { requireCanvasMenuRenderer, requireCanvasPopoverRenderer, useCanvasUiHost } from '../platform/ui-host';

import React from 'react';
import { Cpu, Download, Eye, FileText, ImagePlus, Link2, Maximize2, Music, Play, Plus, Video as VideoIcon, X } from 'lucide-react';
import { CanvasCardMoreMenu } from './CanvasCardMoreMenu';
import { useCanvasMediaCatalog } from '../platform/media-catalog';
import { useCanvasFlush } from '../platform/canvas-compat';
import { useCanvasMediaSubmission } from '../platform/media-submission';
import { useCanvasRenderDetail } from './CanvasRenderPolicy';
import { loadVideoPoster } from './video-poster';
import {
  Button,
  extractModelLabelChannel,
  formatCleanModelLabel,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from '@loom/components';
import type { MediaTaskResumeRequest, ProjectMediaTasksResponse } from '@loom/contracts';
import { platformFetch, projectFetch, projectFileUrl } from '../platform/api-base';
import { useCanvasLocale } from '../platform/canvas-locale';
import { openArtifact } from '../platform/artifact-bridge';
import { CanvasSendToChatButton, type BasicCanvasNodeData, type CanvasVideoResult } from './BasicCanvasNode';
import { useRegisterCascadeRunner } from './canvas-cascade-refresh';
import {
  classifyCanvasAttachmentMedia,
  extractReadableCanvasAttachmentText,
  linkedAttachmentsFingerprint,
  reorderAttachmentPaths,
} from './canvas-linked-attachments';
import { CanvasHostedDialog } from '../platform/ui-host';
import { Icon } from '../ui/Icon';
import { CanvasOutputFrame, CanvasOutputNode, CanvasOutputStatus } from './CanvasOutputNode';
import { excludedCanvasDownstreamKinds } from './canvas-node-catalog';
import { ImageReferenceResourcePicker } from './ImageReferenceResourcePicker';
import { getVideoFrameSize, imageAspectFromDimensions, isLegacyVideoFrameSize, VIDEO_FRAME_SIZES } from './video-frame-size';
import { VideoCameraMoveControl } from './VideoCameraMoveControl';
import { videoCameraMoveInstruction } from './video-camera-move';
import { CanvasCardComposer } from './CanvasCardComposer';
import { CanvasSelectionItem } from './CanvasSelectionItem';
import { cr } from '../locales/canvas-remainder';
import {
  useInlineAttachmentEditor,
  type InlineCanvasAttachmentItem,
} from './useInlineCanvasTokens';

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

type EffectiveVideoMode = 't2v' | 'i2v' | 'firstlast' | 'omni';
type OmniMediaEntry = NonNullable<BasicCanvasNodeData['node']['videoReferenceMedia']>[number] & {
  linked?: boolean;
};

const MAX_OMNI_IMAGES = 9;
const VIDEO_DRAG_CANCEL_DISTANCE = 6;
type VideoPointerGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
};

function supportsEffectiveMode(model: VideoModel, mode: EffectiveVideoMode): boolean {
  return model.caps.includes(mode);
}

function effectiveModeLabel(mode: EffectiveVideoMode): string {
  switch (mode) {
    case 't2v':
      return vn().labels.textToVideo;
    case 'i2v':
      return vn().labels.imageToVideo;
    case 'firstlast':
      return vn().labels.firstLast;
    case 'omni':
      return vn().labels.omniRef;
  }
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
  const sources = (data.node.linkedAttachments ?? []).filter(attachment => {
    const kind = classifyCanvasAttachmentMedia(attachment);
    return kind === 'text' || kind === 'file';
  });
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
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const renderPopover = requireCanvasPopoverRenderer(uiHost);
  const [openToolbarMenu, setOpenToolbarMenu] = React.useState<'' | 'add' | 'model' | 'params'>('');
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
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = React.useState(false);
  const [urlDraftKind, setUrlDraftKind] = React.useState<'video' | 'audio'>('video');
  const [urlDraftValue, setUrlDraftValue] = React.useState('');
  const [urlDraftError, setUrlDraftError] = React.useState('');
  const [draggingImagePath, setDraggingImagePath] = React.useState<string | null>(null);
  const [dropImagePath, setDropImagePath] = React.useState<string | null>(null);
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
  const currentInputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
  const upstreamUpdated = Boolean(
    activeResult?.path
    && item.lastGeneratedInputsHash
    && currentInputsHash
    && item.lastGeneratedInputsHash !== currentInputsHash,
  );
  const linkedImages = React.useMemo(
    () => (item.linkedAttachments ?? []).filter(attachment => classifyCanvasAttachmentMedia(attachment) === 'image'),
    [item.linkedAttachments],
  );
  const manualImages = React.useMemo(
    () => (item.storyboardVideoFrames ?? item.videoReferenceFrames ?? []).filter(attachment => attachment.mimeType.startsWith('image/')),
    [item.storyboardVideoFrames, item.videoReferenceFrames],
  );
  const imageSources = React.useMemo(
    () => (item.storyboardVideoFrames ? manualImages : [...linkedImages, ...manualImages]),
    [item.storyboardVideoFrames, linkedImages, manualImages],
  );
  const linkedMediaEntries = React.useMemo<OmniMediaEntry[]>(
    () => (item.linkedAttachments ?? []).flatMap(attachment => {
      if (attachment.validationError || !attachment.path) return [];
      const kind = classifyCanvasAttachmentMedia(attachment);
      if (kind !== 'video' && kind !== 'audio') return [];
      return [{
        id: `linked:${attachment.path}`,
        kind,
        url: projectFileUrl(attachment.path),
        label: attachment.name,
        linked: true,
      }];
    }),
    [item.linkedAttachments],
  );
  const textSources = React.useMemo(
    () => (item.linkedAttachments ?? []).filter(attachment => {
      const kind = classifyCanvasAttachmentMedia(attachment);
      return kind === 'text' || kind === 'file';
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

  const firstFrameUrl = item.videoFirstFrameUrl?.trim() ?? '';
  const lastFrameUrl = item.videoLastFrameUrl?.trim() ?? '';
  const omniImages = React.useMemo(
    () => imageSources.slice(0, MAX_OMNI_IMAGES),
    [imageSources],
  );
  const baseEffectiveMode: EffectiveVideoMode =
    omniImages.length >= 2 || omniMediaList.length > 0
      ? 'omni'
      : omniImages.length === 1 || Boolean(firstFrameUrl)
        ? (lastFrameUrl ? 'firstlast' : 'i2v')
        : 't2v';

  const configuredProviders = new Set(media.video.map(model => model.provider));
  // HyperFrames consumes a composition directory rather than this card's
  // prompt/image contract, so it belongs to its dedicated workflow surface.
  const catalogModels = media.video;
  // Settings and all canvas cards share one configuration-backed model list.
  const visibleModels = catalogModels;
  const preferredForMode = visibleModels.find(model => configuredProviders.has(model.provider) && model.default && supportsEffectiveMode(model, baseEffectiveMode))
    ?? visibleModels.find(model => configuredProviders.has(model.provider) && supportsEffectiveMode(model, baseEffectiveMode))
    ?? visibleModels.find(model => model.default && supportsEffectiveMode(model, baseEffectiveMode))
    ?? visibleModels.find(model => supportsEffectiveMode(model, baseEffectiveMode))
    ?? visibleModels.find(model => configuredProviders.has(model.provider))
    ?? visibleModels[0];
  const selectedModel = visibleModels.find(model => model.id === item.videoModel)
    ?? (item.videoModel ? { ...FALLBACK_MODEL, id: item.videoModel, label: vn().errors.modelUnconfigured(item.videoModel), provider: '', caps: [] } : undefined)
    ?? preferredForMode
    ?? FALLBACK_MODEL;
  // When exactly 2 images are inserted and the chosen model supports first-last frames
  // (but not omni multi-ref), seamlessly submit as firstlast without nagging the user.
  const effectiveMode: EffectiveVideoMode =
    baseEffectiveMode === 'omni'
    && omniImages.length === 2
    && omniMediaList.length === 0
    && !selectedModel.caps.includes('omni')
    && selectedModel.caps.includes('firstlast')
      ? 'firstlast'
      : baseEffectiveMode;
  const selectedProviderReady = media.ready && visibleModels.some(model => model.id === selectedModel.id);
  const supportsCurrentMode = supportsEffectiveMode(selectedModel, effectiveMode);
  const upgradeModel = !supportsCurrentMode
    ? (visibleModels.find(model => configuredProviders.has(model.provider) && supportsEffectiveMode(model, effectiveMode))
      ?? visibleModels.find(model => supportsEffectiveMode(model, effectiveMode)))
    : undefined;
  const firstFrameAspect = omniImages.length === 1
    ? imageAspectFromDimensions(omniImages[0]?.naturalWidth, omniImages[0]?.naturalHeight)
    : undefined;
  const effectiveAspect = item.videoAspect ?? firstFrameAspect ?? '16:9';
  const hasRequiredImages = true;
  const canRetrieve = false;
  const hasPromptSource = Boolean(item.text?.trim() || textSources.length);
  const disabled = busy || submitting;
  const lengthOptions = videoGenerationLengths(selectedModel.id, catalog?.videoLengthsSec);  const generationLength = lengthOptions.includes(item.videoLength ?? 5) ? item.videoLength ?? 5 : lengthOptions[0]!;

  const linkedPathSet = React.useMemo(
    () => new Set(linkedImages.map(img => img.path)),
    [linkedImages],
  );

  const updateManualFrames = React.useCallback((nextFrames: typeof manualImages, extraPatch: Record<string, unknown> = {}) => {
    const node = latestNodeRef.current;
    patchRef.current(item.id, {
      ...(node.storyboardVideoFrames ? { storyboardVideoFrames: nextFrames } : { videoReferenceFrames: nextFrames }),
      ...extraPatch,
    });
  }, [item.id]);

  const removeFrameByPath = React.useCallback((targetPath: string) => {
    const node = latestNodeRef.current;
    const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    const next = base.filter(ref => ref.path !== targetPath);
    updateManualFrames(next, { ...(next.length < 2 ? { videoFramesSwapped: false } : {}) });
  }, [updateManualFrames]);

  const removeOmniMedia = React.useCallback((id: string) => {
    const currentList = latestNodeRef.current.videoReferenceMedia ?? [];
    patchRef.current(item.id, { videoReferenceMedia: currentList.filter(entry => entry.id !== id) });
  }, [item.id]);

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
      map.set(`media:${entry.id}`, { entry, tag, shortLabel });
    }
    return map;
  }, [omniMediaList]);

  const isZh = useCanvasLocale() === 'zh-CN';
  const textByTokenId = React.useMemo(() => {
    const map = new Map<string, (typeof textSources)[number]>();
    for (const source of textSources) map.set(`text:${source.path}`, source);
    return map;
  }, [textSources]);

  const inlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(() => {
    const nextItems: InlineCanvasAttachmentItem[] = [];
    for (const img of omniImages) {
      const canRemove = Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(img.path);
      nextItems.push({ id: `img:${img.path}`, kind: 'image', locked: !canRemove });
    }
    for (const entry of omniMediaList) {
      const meta = mediaByTokenId.get(`media:${entry.id}`);
      nextItems.push({
        id: `media:${entry.id}`,
        kind: 'pill',
        locked: Boolean(entry.linked),
        serializeTag: meta ? `@${meta.tag}` : undefined,
      });
    }
    for (const source of textSources) {
      nextItems.push({ id: `text:${source.path}`, kind: 'pill', locked: true });
    }
    return nextItems;
  }, [item.storyboardVideoFrames, linkedPathSet, mediaByTokenId, omniImages, omniMediaList, textSources]);

  const handleVideoTextChange = React.useCallback((nextPlain: string) => {
    patchRef.current(item.id, { text: nextPlain });
  }, [item.id]);

  const handleRemoveInlineItem = React.useCallback((tokenId: string) => {
    if (tokenId.startsWith('img:')) {
      const targetPath = tokenId.slice('img:'.length);
      const canRemove = Boolean(latestNodeRef.current.storyboardVideoFrames) || !linkedPathSet.has(targetPath);
      if (canRemove) removeFrameByPath(targetPath);
      return;
    }
    if (tokenId.startsWith('media:')) {
      const mediaId = tokenId.slice('media:'.length);
      if (mediaId.startsWith('linked:')) return;
      removeOmniMedia(mediaId);
    }
  }, [linkedPathSet, removeFrameByPath, removeOmniMedia]);

  const videoInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: item.text ?? '',
    items: inlineItems,
    onTextChange: handleVideoTextChange,
    onRemoveItem: handleRemoveInlineItem,
    indexPrefix: vn().labels.imageRefPrefix,
  });

  const inlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of videoInlineEditor.tokens) {
      if (tok.kind === 'image') {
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
      if (tok.kind !== 'image') continue;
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

  const handleSwapInlineImages = React.useCallback((fromPath: string, toPath: string) => {
    if (fromPath === toPath) return;
    videoInlineEditor.swapTokenIds(`img:${fromPath}`, `img:${toPath}`);
    const node = latestNodeRef.current;
    const manual = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    if (manual.some(entry => entry.path === fromPath) && manual.some(entry => entry.path === toPath)) {
      const nextOrder = reorderAttachmentPaths(manual.map(entry => entry.path), fromPath, toPath);
      const byPath = new Map(manual.map(entry => [entry.path, entry]));
      const reordered = nextOrder
        .map(path => byPath.get(path))
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      updateManualFrames(reordered);
    }
  }, [updateManualFrames, videoInlineEditor]);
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
    if (!firstFrameAspect || item.videoAspect) return;
    patchRef.current(item.id, {
      videoAspect: firstFrameAspect,
      ...(VIDEO_FRAME_SIZES[firstFrameAspect] ?? {}),
    });
  }, [firstFrameAspect, item.id, item.videoAspect]);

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

  async function generate(retrieve = false, cascadeRefresh = false) {
    if (!retrieve && !selectedProviderReady) { setNote(vn().errors.configureModel); return; }
    if (submittingRef.current || disabled || !hasPromptSource || !supportsCurrentMode || !hasRequiredImages) return;
    submittingRef.current = true;
    setSubmitting(true);
    setNote(retrieve ? vn().status.retrieving : vn().status.submitting);
    let targetNodeId = item.id;
    let shouldSpawnDerived = false;
    try {
      const prompt = await generationPrompt(data);
      // Reading linked references can outlive deletion/navigation. Before
      // acceptance there is no provider job to recover, so do not start one.
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      shouldSpawnDerived =
        !cascadeRefresh
        && !retrieve
        && Boolean(activeResult?.path)
        && Boolean(data.onSpawnDerivedNode);
      targetNodeId = shouldSpawnDerived
        ? (data.onSpawnDerivedNode!(item.id, {
            projectFilePath: undefined,
            videoResults: undefined,
            activeVideoResultId: undefined,
            videoTask: undefined,
            text: item.text,
            videoReferenceFrames: item.videoReferenceFrames,
            videoReferenceMedia: item.videoReferenceMedia,
          }) ?? item.id)
        : item.id;
      await flushCanvas();
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const requestId = crypto.randomUUID();
      const submitVideoMode = effectiveMode;
      const imagePaths = modeImageSources.map(source => source.path);
      const imageUrlList = imagePaths.length === 0
        ? (firstFrameUrl && lastFrameUrl ? [firstFrameUrl, lastFrameUrl] : firstFrameUrl ? [firstFrameUrl] : [])
        : [];
      const referenceMedia = omniMediaList.length > 0
        ? omniMediaList.map(entry => ({ kind: entry.kind, url: entry.url, ...(entry.label ? { label: entry.label } : {}) }))
        : undefined;
      const response = await submitMedia({
          clientRequestId: requestId,
          canvasDelivery: {
            nodeId: targetNodeId,
            kind: 'video',
            basePath: shouldSpawnDerived ? '' : (item.projectFilePath || ''),
            baseVersion: shouldSpawnDerived ? '' : (item.activeVideoResultId || ''),
            fileUrl: projectFileUrl(projectLayoutPath(PROJECT_LAYOUT.videos, `${targetNodeId}-${requestId}.mp4`)),
          },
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
          output: projectLayoutPath(PROJECT_LAYOUT.videos, `${targetNodeId}-${crypto.randomUUID()}.mp4`),
          lineage: { sourceNodeIds: [item.id] },
      });
      const payload = await response.json();
      if (!response.ok || !payload.taskId) {
        throw new Error(typeof payload.error === 'string' ? payload.error : payload.error?.message || vn().status.submitFailed);
      }
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
      if (payload.canvasDeliveryOwned) {
        if (!shouldSpawnDerived && inputsHash) data.onPatch(item.id, { lastGeneratedInputsHash: inputsHash });
        if (!shouldSpawnDerived) setAcceptedTaskId(payload.taskId);
        setNote('');
        return;
      }
      const startedAt = Date.now();
      setNote('');
      data.onPatch(targetNodeId, {
        ...(!shouldSpawnDerived && inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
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
        videoResults: shouldSpawnDerived ? [] : results,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : vn().status.submitFailedRetry;
      if (shouldSpawnDerived && targetNodeId !== item.id) {
        data.onPatch(targetNodeId, {
          videoTask: {
            id: `failed-${Date.now()}`,
            status: 'failed',
            error: message,
            model: selectedModel.id,
            aspect: effectiveAspect,
            length: generationLength,
            resolution: item.videoResolution ?? '720p',
            createdAt: Date.now(),
            progress: [],
          },
        });
        setNote('');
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
    ? note || (progressText ? localizeDaemonMessage(progressText) : '') || vn().status.generating
    : submitting
      ? note || vn().status.submitting
      : task?.status === 'failed'
        ? vn().status.genFailed
        : activeResult
          ? vn().status.done
          : effectiveModeLabel(effectiveMode);
  const taskError = task?.status === 'failed' && task.error ? localizeDaemonMessage(task.error) : '';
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

  const addVideoFrames = (
    refs: Array<{ name: string; path: string; mimeType: string; size: number }>,
  ) => {
    if (!refs.length) return;
    const node = latestNodeRef.current;
    const base = node.storyboardVideoFrames ?? node.videoReferenceFrames ?? [];
    const mapped = refs.map(ref => ({ ...ref, sourceNodeId: '' }));
    const merged = [...new Map([...base, ...mapped].map(ref => [ref.path, ref])).values()].slice(0, MAX_OMNI_IMAGES);
    updateManualFrames(merged);
  };

  const uploadVideoFrames = async (files: readonly File[]) => {
    try {
      if (!data.onUploadReference) throw new Error(vn().errors.uploadUnsupported);
      if (files.some(file => !file.type.startsWith('image/'))) throw new Error(vn().errors.pickImageRef);
      const refs = await Promise.all(files.map(async file => ({ ...await data.onUploadReference!(file), name: file.name, mimeType: file.type, size: file.size })));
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
    const nextList: OmniMediaEntry[] = [
      ...omniMediaList,
      { id: crypto.randomUUID(), kind: urlDraftKind, url: clean },
    ];
    data.onPatch(item.id, { videoReferenceMedia: nextList });
    setUrlDraftValue('');
    setUrlDraftError('');
    setUrlPopoverOpen(false);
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
  const videoError = !busy && !submitting ? (providerError || taskError || note) : '';
  const videoFailed = Boolean(!busy && !submitting && (task?.status === 'failed' || videoError));
  useRegisterCascadeRunner(item.id, {
    title: () => item.title || vn().labels.video,
    trigger: () => generate(canRetrieve, true),
    isRunning: () => busy || submitting,
    isStale: () => upstreamUpdated,
    canRun: () => videoCanRun,
  });

  return (
    <CanvasOutputNode
      className="video-asset-node"
      excludedNodeKinds={excludedCanvasDownstreamKinds('video')}
      selected={selected}
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={videoCanRun ? () => { void generate(canRetrieve, true); } : undefined}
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
            hint={isZh ? '拖入视频，或点击输入提示词生成' : 'Drop a video or enter a prompt below'}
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

      {pickerOpen ? (
        <ImageReferenceResourcePicker
          open
          singleSelection={false}
          resources={framePickerResources}
          onClose={() => setPickerOpen(false)}
          onUseCanvas={ids => {
            addVideoFrames(framePickerResources
              .filter(resource => ids.includes(resource.id) && resource.path)
              .map(resource => ({ name: resource.name, path: resource.path!, mimeType: resource.mimeType || 'image/png', size: 0 })));
            setPickerOpen(false);
          }}
          onUseLibrary={files => uploadVideoFrames(files)}
          onUpload={files => uploadVideoFrames(Array.from(files || []))}
        />
      ) : null}

      {selected && (
        <CanvasCardComposer
          ownerId={item.id}
          variant="video"
          expanded={expanded}
          onToggleExpand={() => setExpanded(value => !value)}
          className="basic-output-composer image-asset-prompt-composer video-node-composer"
          dataActionUiId="video-generation-composer"
          onSubmit={event => {
            event.preventDefault();
            void generate(canRetrieve);
          }}
          topSlot={
            urlPopoverOpen || !supportsCurrentMode ? (
              <>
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
                    <button
                      type="button"
                      className={styles.omniUrlCloseBtn}
                      aria-label={vn().ui.closePreview}
                      onClick={() => {
                        setUrlPopoverOpen(false);
                        setUrlDraftError('');
                      }}
                    >
                      <X size={12} strokeWidth={2} aria-hidden="true" />
                    </button>
                    {urlDraftError && <p className={styles.omniUrlError}>{urlDraftError}</p>}
                  </div>
                )}

                {!supportsCurrentMode && (
                  <div className={styles.modelSwitchHint} role="status">
                    <span>
                      {effectiveMode === 'omni'
                        ? vn().hints.multiRefNeedsModel(formatCleanModelLabel(selectedModel.label))
                        : vn().errors.modeUnsupported(formatCleanModelLabel(selectedModel.label), effectiveModeLabel(effectiveMode))}
                    </span>
                    {upgradeModel && (
                      <div className={styles.modelSwitchActions}>
                        <button
                          type="button"
                          className={styles.modelSwitchBtn}
                          onClick={() => {
                            setNote('');
                            data.onPatch(item.id, { videoModel: upgradeModel.id });
                          }}
                        >
                          {vn().hints.switchToFirstLast(formatCleanModelLabel(upgradeModel.label))}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : undefined
          }
          editor={
            <RichInlineSurface
              editorRef={videoInlineEditor.editorRef}
              value={videoInlineEditor.richValue}
              tokens={videoInlineEditor.tokens}
              maxLength={7500}
              disabled={disabled}
              ariaLabel={vn().ui.description}
              className="loom-card-composer-editor"
              placeholder={textSources.length ? vn().ui.optionalExtra : vn().ui.unifiedPlaceholder}
              onChange={videoInlineEditor.handleEditorChange}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.closest('form')?.requestSubmit();
                }
              }}
              renderToken={(token, { focusCaret }) => {
                const img = imageByTokenId.get(token.id);
                if (img) {
                  const idx = inlineImageOrder.get(token.id);
                  const canRemove = !disabled && (Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(img.path));
                  const draggable = !disabled && omniImages.length > 1;
                  return (
                    <RichInlineImageChip
                      src={projectFileUrl(img.path)}
                      alt={img.name || img.path}
                      badge={idx ? `${vn().labels.imageRefPrefix}${idx}` : undefined}
                      title={
                        draggable
                          ? `${img.name || img.path} · ${cr().dragToReorderInput}`
                          : (img.name || img.path)
                      }
                      draggable={draggable}
                      dropTarget={dropImagePath === img.path && draggingImagePath !== img.path}
                      onDragStart={() => setDraggingImagePath(img.path)}
                      onDragOver={event => {
                        if (!draggingImagePath || draggingImagePath === img.path) return;
                        event.preventDefault();
                        setDropImagePath(img.path);
                      }}
                      onDragLeave={() => {
                        if (dropImagePath === img.path) setDropImagePath(null);
                      }}
                      onDrop={event => {
                        event.preventDefault();
                        if (draggingImagePath && draggingImagePath !== img.path) {
                          handleSwapInlineImages(draggingImagePath, img.path);
                        }
                        setDraggingImagePath(null);
                        setDropImagePath(null);
                      }}
                      onDragEnd={() => {
                        setDraggingImagePath(null);
                        setDropImagePath(null);
                      }}
                      onFocusEdge={side => focusCaret(side === 'before' ? token.start : token.end)}
                      onRemove={canRemove ? () => videoInlineEditor.removeItemById(token.id) : undefined}
                      removeLabel={`${vn().ui.removeAsset} ${img.name || ''}`.trim()}
                    />
                  );
                }

                const mediaMeta = mediaByTokenId.get(token.id);
                if (mediaMeta) {
                  return (
                    <RichInlinePillChip
                      tag={`@${mediaMeta.tag}`}
                      label={mediaMeta.shortLabel}
                      icon={
                        mediaMeta.entry.kind === 'video' ? (
                          <VideoIcon size={13} strokeWidth={1.75} />
                        ) : (
                          <Music size={13} strokeWidth={1.75} />
                        )
                      }
                      onFocusEdge={side => focusCaret(side === 'before' ? token.start : token.end)}
                      onRemove={!disabled && !mediaMeta.entry.linked ? () => videoInlineEditor.removeItemById(token.id) : undefined}
                      title={mediaMeta.entry.linked ? `${mediaMeta.shortLabel} · ${cr().linkedChipLockedHint}` : mediaMeta.shortLabel}
                      removeLabel={`${vn().ui.removeAsset} @${mediaMeta.tag}`}
                    />
                  );
                }

                const textSource = textByTokenId.get(token.id);
                if (textSource) {
                  return (
                    <RichInlinePillChip
                      label={textSource.name}
                      icon={<FileText size={13} strokeWidth={1.75} />}
                      title={textSource.name}
                      onFocusEdge={side => focusCaret(side === 'before' ? token.start : token.end)}
                    />
                  );
                }
                return null;
              }}
            />
          }
          addControl={renderMenu({
            open: openToolbarMenu === 'add',
            onOpenChange: next => {
              if (next) videoInlineEditor.captureSelection();
              setOpenToolbarMenu(next ? 'add' : '');
            },
            ariaLabel: vn().ui.addReferenceAssets,
            side: 'top',
            align: 'start',
            trigger: (
              <button
                type="button"
                className="loom-card-composer-add"
                aria-label={vn().ui.addReferenceAssets}
                title={vn().ui.addReferenceAssets}
                aria-expanded={openToolbarMenu === 'add'}
                disabled={disabled}
                onMouseDown={event => event.preventDefault()}
                onPointerDown={() => videoInlineEditor.captureSelection()}
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            ),
            items: [
              {
                id: 'add-image',
                disabled: omniImages.length >= MAX_OMNI_IMAGES,
                content: (
                  <>
                    <ImagePlus size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{vn().ui.addImageAsset}</span>
                  </>
                ),
                onSelect: () => {
                  setOpenToolbarMenu('');
                  setPickerOpen(true);
                },
              },
              {
                id: 'add-media-url',
                content: (
                  <>
                    <Link2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{vn().ui.addMediaUrl}</span>
                  </>
                ),
                onSelect: () => {
                  setOpenToolbarMenu('');
                  setUrlPopoverOpen(true);
                  setUrlDraftError('');
                },
              },
            ],
          })}
          toolbarLeft={
            <div className="loom-card-composer-video-controls">
              {renderMenu({
                open: openToolbarMenu === 'model',
                onOpenChange: next => setOpenToolbarMenu(next ? 'model' : ''),
                contentClassName: 'is-model-menu',
                ariaLabel: vn().labels.videoModel,
                label: vn().labels.videoModel,
                side: 'top',
                align: 'start',
                selectedValue: selectedModel.id,
                onSelectedValueChange: nextModel => {
                  setNote('');
                  data.onPatch(item.id, { videoModel: nextModel });
                },
                trigger: (
                  <Button
                    type="button"
                    variant="ghost"
                    className="minimax-image-chip is-video-model"
                    disabled={disabled}
                    aria-expanded={openToolbarMenu === 'model'}
                    title={`${selectedModel.hint ?? selectedModel.label} · ${providerLabel(catalog, selectedModel)}`}
                  >
                    {uiHost?.renderModelIcon?.({
                      modelId: selectedModel.id,
                      provider: selectedModel.provider,
                      label: selectedModel.label,
                      kind: 'video',
                      className: 'minimax-image-model-icon',
                    }) ?? <Cpu size={14} strokeWidth={1.75} className="minimax-image-model-icon" aria-hidden="true" />}
                    <span className="loom-model-chip-label">{formatCleanModelLabel(selectedModel.label)}</span>
                  </Button>
                ),
                items: (() => {
                  const cleanCounts = new Map<string, number>();
                  for (const model of visibleModels) {
                    const clean = formatCleanModelLabel(model.label);
                    cleanCounts.set(clean, (cleanCounts.get(clean) ?? 0) + 1);
                  }
                  const renderIcon = (model: { id: string; provider: string; label: string }) =>
                    uiHost?.renderModelIcon?.({
                      modelId: model.id,
                      provider: model.provider,
                      label: model.label,
                      kind: 'video',
                      className: 'minimax-image-model-icon',
                    }) ?? <Cpu size={14} strokeWidth={1.75} className="minimax-image-model-icon" aria-hidden="true" />;
                  return [
                    ...(!visibleModels.some(model => model.id === selectedModel.id)
                      ? [{
                          id: selectedModel.id,
                          value: selectedModel.id,
                          disabled: true,
                          content: <>
                            {renderIcon(selectedModel)}
                            <span className="loom-model-menu-name">{formatCleanModelLabel(selectedModel.label)}{vn().ui.unavailable}</span>
                          </>,
                        }]
                      : []),
                    ...visibleModels.map(model => {
                      const clean = formatCleanModelLabel(model.label);
                      const channel = (cleanCounts.get(clean) ?? 0) > 1
                        ? extractModelLabelChannel(model.label)
                        : undefined;
                      return {
                        id: model.id,
                        value: model.id,
                        content: <>
                          {renderIcon(model)}
                          <span className="loom-model-menu-name">{clean}</span>
                          {channel ? <span className="loom-model-menu-channel">{channel}</span> : null}
                        </>,
                      };
                    }),
                  ];
                })(),
              })}
              <VideoCameraMoveControl
                value={item.videoCameraMove}
                disabled={disabled}
                onChange={videoCameraMove => data.onPatch(item.id, { videoCameraMove })}
              />
              <span className="minimax-image-divider" aria-hidden="true" />
              {renderPopover({
                open: openToolbarMenu === 'params',
                onOpenChange: next => setOpenToolbarMenu(next ? 'params' : ''),
                contentClassName: 'is-params-menu',
                ariaLabel: vn().ui.videoParams,
                side: 'top',
                align: 'end',
                trigger: (
                  <Button
                    type="button"
                    variant="ghost"
                    className="minimax-image-chip is-params"
                    disabled={disabled}
                    aria-expanded={openToolbarMenu === 'params'}
                    title={
                      item.videoLength !== undefined && generationLength !== item.videoLength
                        ? vn().ui.lengthMismatch(item.videoLength, generationLength)
                        : vn().ui.videoParams
                    }
                  >
                    <span className="minimax-ratio-icon" aria-hidden="true" style={{ aspectRatio: effectiveAspect.replace(':', ' / '), width: 'auto' }} />
                    <span>{effectiveAspect} · {item.videoResolution ?? '720p'} · {generationLength}{vn().labels.seconds}</span>
                  </Button>
                ),
                children: (
                  <>
                    <section>
                      <strong>{vn().ui.aspect}</strong>
                      <div className="minimax-image-option-grid is-ratio">
                        {[...new Set([effectiveAspect, ...(catalog?.aspects?.length ? catalog.aspects : FALLBACK_ASPECTS)])].map(aspect => (
                          <CanvasSelectionItem
                            key={aspect}
                            selected={effectiveAspect === aspect}
                            onClick={() => data.onPatch(item.id, { videoAspect: aspect, ...(VIDEO_FRAME_SIZES[aspect] ?? {}) })}
                          >
                            {aspect}
                          </CanvasSelectionItem>
                        ))}
                      </div>
                    </section>
                    <section>
                      <strong>{vn().ui.resolution}</strong>
                      <div className="minimax-image-option-grid">
                        {(['720p', '1080p'] as const).map(res => (
                          <CanvasSelectionItem
                            key={res}
                            selected={(item.videoResolution ?? '720p') === res}
                            onClick={() => data.onPatch(item.id, { videoResolution: res })}
                          >
                            {res}
                          </CanvasSelectionItem>
                        ))}
                      </div>
                    </section>
                    <section>
                      <strong>{vn().ui.duration}</strong>
                      <div className="minimax-image-option-grid is-duration">
                        {lengthOptions.map(length => (
                          <CanvasSelectionItem
                            key={length}
                            selected={generationLength === length}
                            onClick={() => data.onPatch(item.id, { videoLength: length })}
                          >
                            {length} {vn().labels.seconds}
                          </CanvasSelectionItem>
                        ))}
                      </div>
                    </section>
                  </>
                ),
              })}
            </div>
          }
          charCount={videoInlineEditor.visibleCharCount}
          maxLength={7500}
          submitDisabled={disabled || !hasPromptSource || !supportsCurrentMode || !hasRequiredImages || !selectedProviderReady}
          submitBusy={busy || submitting}
          submitLabel={busy ? vn().status.generatingShort : submitting ? vn().status.submittingShort : canRetrieve ? vn().status.retrieveResult : activeResult ? vn().status.generateAgain : vn().labels.generateVideo}
          submitTitle={busy ? statusText : canRetrieve ? vn().status.retrieveExisting : vn().labels.generateVideo}
          submitButtonClassName="minimax-image-submit video-node-generate-button"
        />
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
