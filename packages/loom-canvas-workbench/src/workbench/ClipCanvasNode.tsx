"use client";
import { Button } from "@designpod/canvas-components";
import type { ProjectFileResponse } from "@designpod/canvas-contracts";
import type { Node, NodeProps } from "@xyflow/react";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import { Minus, Plus, Shrink } from "lucide-react";
import React from "react";
import { cn } from "../locales/clip-node";
import { getCanvasHostContext, projectFetch, projectFileUrl } from "../platform/api-base";
import { resolveSavedCardPrompt, retryCanvasCardViaAgent } from "../platform/canvas-card-retry";
import { useCanvasLocale } from "../platform/canvas-locale";
import { ClipEditorHostContext } from "../platform/clip-editor-host";
import { useCanvasUiHost } from "../platform/ui-host";
import { Icon } from "../ui/Icon";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import { CanvasEditableTitle } from "./CanvasCardPrimitives";
import { CanvasFailedState } from "./CanvasFailedState";
import { CanvasGeneratingWave } from "./CanvasGeneratingWave";
import { CanvasSaveAssetButton } from "./CanvasSaveAssetButton";
import type { CanvasLinkedAttachment } from "./canvas-linked-attachments";
import { ClipNodeFooter } from "./clip/ClipNodeFooter";
import { ClipPreviewPlayer } from "./clip/ClipPreviewPlayer";
import { ClipPrimaryActionsBar } from "./clip/ClipPrimaryActionsBar";
import { ClipTrackRow } from "./clip/ClipTrackRow";
import {
  appendCanvasMediaResources,
  CLIP_EMPTY_NODE_HEIGHT,
  mediaKind,
  readMediaDuration,
  ScissorsGlyph,
  uid,
} from "./clip/clip-node-helpers";
import {
  clipCompositionKey,
  clipHistoryFor,
  clipSessionKey,
  hydrateClipDuration,
} from "./clip-editor-session";
import type { CanvasClipMediaKind, CanvasClipTimeline } from "./clip-timeline";
import {
  appendClip,
  CLIP_DEFAULT_IMAGE_DURATION,
  CLIP_DEFAULT_MEDIA_DURATION,
  CLIP_MIN_DURATION,
  clipRuler,
  closeTrackGaps,
  createEmptyClipTimeline,
  duplicateClip,
  formatClipTime,
  moveClip,
  populatedTimelineTrackCount,
  pruneEmptyTimelineTracks,
  removeClip,
  rippleRemoveClip,
  splitClip,
  syncTimelineWithLinkedAttachments,
  timelineDuration,
} from "./clip-timeline";
import { ImageReferenceResourcePicker } from "./ImageReferenceResourcePicker";
import { useClipTimelineInteraction } from "./use-clip-timeline-interaction";

export { appendCanvasMediaResources };

const formatTime = formatClipTime;

export const ClipCanvasNode = React.memo(function ClipCanvasNode({
  data,
  selected,
}: Pick<NodeProps<Node<BasicCanvasNodeData>>, "data" | "selected">) {
  const editorHost = React.useContext(ClipEditorHostContext);
  const item = data.node;
  const isZh = useCanvasLocale() === "zh-CN";
  const timeline = React.useMemo(() => {
    const persisted = (item.clipTimeline || createEmptyClipTimeline()) as CanvasClipTimeline & {
      texts?: unknown;
      selectedTextId?: unknown;
    };
    // Text overlays were retired. Ignore their legacy JSON without breaking old projects.
    const { texts: _texts, selectedTextId: _selectedTextId, ...mediaTimeline } = persisted;
    return mediaTimeline;
  }, [item.clipTimeline]);
  const [draft, setDraft] = React.useState<CanvasClipTimeline | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [resourcePickerOpen, setResourcePickerOpen] = React.useState(false);
  const [zoom, setZoom] = React.useState(1);
  const [previewOpen, setPreviewOpen] = React.useState(true);
  const [previewMuted, setPreviewMuted] = React.useState(false);
  const history = {
    current: clipHistoryFor(clipSessionKey(getCanvasHostContext(), item.id), timeline),
  };
  const clipUiHost = useCanvasUiHost();
  const [busy, setBusy] = React.useState(false);
  const [bakingHtmlCount, setBakingHtmlCount] = React.useState(0);
  const [, refreshHistory] = React.useReducer((value) => value + 1, 0);
  const probedPathsRef = React.useRef(new Set<string>());
  const inflightHtmlBakeRef = React.useRef(new Map<string, AbortController>());
  const timelineRef = React.useRef(timeline);
  timelineRef.current = timeline;
  const visibleTimeline = draft || timeline;
  const previewTimeline = React.useMemo(() => {
    if (!previewMuted) return visibleTimeline;
    return {
      ...visibleTimeline,
      clips: visibleTimeline.clips.map((clip) => ({ ...clip, muted: true })),
    };
  }, [previewMuted, visibleTimeline]);
  const selectedClip = visibleTimeline.clips.find(
    (clip) => clip.id === visibleTimeline.selectedClipId,
  );
  const total = timelineDuration(visibleTimeline);
  const ruler = clipRuler(timelineDuration(timeline));
  const visualClips = visibleTimeline.clips.filter((clip) => clip.kind !== "audio");
  const audioClips = visibleTimeline.clips.filter((clip) => clip.kind === "audio");
  const previewError = React.useCallback((error: string) => {
    setMessage(error);
    setPlaying(false);
  }, []);

  const commit = React.useCallback(
    (next: CanvasClipTimeline) => {
      next = pruneEmptyTimelineTracks(next);
      next = { ...next, playhead: Math.max(0, Math.min(next.playhead, timelineDuration(next))) };
      if (
        JSON.stringify({ ...next, playhead: 0, selectedClipId: "" }) !==
        JSON.stringify({ ...timelineRef.current, playhead: 0, selectedClipId: "" })
      ) {
        history.current.past = [...history.current.past.slice(-49), timelineRef.current];
        history.current.future = [];
        setMessage("");
        refreshHistory();
      }
      timelineRef.current = next;
      history.current.current = clipCompositionKey(next);
      data.onPatch(item.id, {
        clipTimeline: next,
        ...(item.clipExportKey && item.clipExportKey !== history.current.current
          ? { projectFilePath: undefined }
          : {}),
      });
    },
    [data, item.id],
  );

  const openInDetailEditor = React.useCallback(
    (autoAction?: "export" | "saveToCanvas") => {
      setPlaying(false);
      if (draft) {
        commit(draft);
        setDraft(null);
      }
      if (editorHost.onOpenTimeline) {
        void editorHost.onOpenTimeline({
          nodeId: item.id,
          title: item.title || cn().labels.timeline,
          timeline: timelineRef.current,
          ...(autoAction ? { autoAction } : {}),
        });
        return;
      }
      editorHost.onOpen?.(item.id);
    },
    [commit, draft, editorHost, item.id, item.title],
  );

  React.useEffect(() => {
    const end = timelineDuration(timeline);
    if (timeline.playhead <= end) return;
    commit({ ...timeline, playhead: end });
  }, [commit, timeline]);

  React.useEffect(() => {
    const pruned = pruneEmptyTimelineTracks(timeline);
    if (pruned !== timeline) commit(pruned);
  }, [commit, timeline]);

  const timelineElement = React.useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = React.useState<number | null>(null);
  const autoHeight = contentHeight ?? item.height ?? CLIP_EMPTY_NODE_HEIGHT;
  React.useLayoutEffect(() => {
    if (!timelineElement.current) return;
    const element = timelineElement.current;
    // Unscaled measurements keep persisted bounds independent of canvas zoom.
    const measure = () => {
      if (element.offsetHeight > 0) setContentHeight(Math.max(136, element.offsetHeight + 40));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (contentHeight !== null && item.height !== contentHeight)
      data.onPatch(item.id, { height: contentHeight });
  }, [contentHeight, data, item.height, item.id]);

  // 1) Live source-card sync: hot-swap media clips in place when upstream cards update versions,
  //    and map Ordered Table Group rows (per-row text story + still->video upgrade + row order).
  React.useEffect(() => {
    const linked = item.linkedAttachments || [];

    // Extract per-row narrative metadata & row-level still->video overrides for Ordered Table Groups.
    const rowStoryByKey = new Map<string, { story: string; subtitle: string; nextFlow: string }>();
    const rowStillIdsByKey = new Map<string, string[]>();
    const rowHasVideoByKey = new Set<string>();
    const parseRowText = (raw: string) => {
      const storyLines: string[] = [];
      let subtitle = "";
      let nextFlow = "";
      for (const rawLine of raw.replace(/\r\n/g, "\n").split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        const subMatch =
          /^(?:[-*]\s*)?(?:旁白|字幕|口播|台词|Subtitle|Voiceover)\s*[:：]\s*(.+)$/i.exec(line);
        if (subMatch) {
          subtitle = (subMatch[1] ?? "").replace(/^[「“"]|[」”"]$/g, "").trim();
          continue;
        }
        const transMatch =
          /^(?:[-*]\s*)?(?:过渡|转场|衔接|下一镜|Transition)\s*[:：]\s*(.+)$/i.exec(line);
        if (transMatch) {
          nextFlow = (transMatch[1] ?? "").replace(/^[「“"]|[」”"]$/g, "").trim();
          continue;
        }
        storyLines.push(line);
      }
      return { story: storyLines.join("\n").trim(), subtitle, nextFlow };
    };

    for (const attachment of linked) {
      if (attachment.validationError || attachment.sourceRowIndex === undefined) continue;
      const rowKey = `${attachment.sourceNodeId}::${attachment.sourceRowId ?? attachment.sourceRowIndex}`;
      const isHtml = attachment.mimeType === "text/html" || /\.html?$/i.test(attachment.path || "");
      const kind = mediaKind(attachment.mimeType);
      if (!kind && !isHtml && attachment.content?.trim()) {
        const parsed = parseRowText(attachment.content);
        const prev = rowStoryByKey.get(rowKey);
        rowStoryByKey.set(rowKey, {
          story: [prev?.story, parsed.story].filter(Boolean).join("\n"),
          subtitle: parsed.subtitle || prev?.subtitle || "",
          nextFlow: parsed.nextFlow || prev?.nextFlow || "",
        });
      } else if (kind === "image" && (attachment.sourceMemberId || attachment.sourceNodeId)) {
        const list = rowStillIdsByKey.get(rowKey) ?? [];
        list.push(attachment.sourceMemberId || attachment.sourceNodeId);
        rowStillIdsByKey.set(rowKey, list);
      } else if (kind === "video") {
        rowHasVideoByKey.add(rowKey);
      }
    }

    const mediaInputs = linked
      .filter((attachment) => !attachment.validationError && Boolean(attachment.path))
      .map((attachment) => ({ attachment, kind: mediaKind(attachment.mimeType) }))
      .filter((entry): entry is { attachment: CanvasLinkedAttachment; kind: CanvasClipMediaKind } =>
        Boolean(entry.kind),
      )
      .map(({ attachment, kind }) => {
        const rowKey =
          attachment.sourceRowIndex !== undefined
            ? `${attachment.sourceNodeId}::${attachment.sourceRowId ?? attachment.sourceRowIndex}`
            : null;
        const rowStory = rowKey ? rowStoryByKey.get(rowKey) : undefined;
        const rowStillParents =
          kind === "video" && rowKey && rowHasVideoByKey.has(rowKey)
            ? (rowStillIdsByKey.get(rowKey) ?? [])
            : [];
        const derivedFromNodeIds = [
          ...(attachment.derivedFromNodeIds ?? []),
          ...rowStillParents,
        ].filter((id, idx, arr) => Boolean(id) && arr.indexOf(id) === idx);
        return {
          kind,
          name: attachment.name,
          path: attachment.path,
          mimeType: attachment.mimeType,
          sourceNodeId: attachment.sourceNodeId,
          ...(attachment.sourceMemberId ? { sourceMemberId: attachment.sourceMemberId } : {}),
          ...(attachment.sourceRowIndex !== undefined
            ? { sourceRowIndex: attachment.sourceRowIndex }
            : {}),
          ...(attachment.sourceRowId ? { sourceRowId: attachment.sourceRowId } : {}),
          ...(derivedFromNodeIds.length > 0 ? { derivedFromNodeIds } : {}),
          ...(rowStory?.story ? { story: rowStory.story } : {}),
          ...(rowStory?.subtitle ? { subtitle: rowStory.subtitle } : {}),
          ...(rowStory?.nextFlow ? { nextFlow: rowStory.nextFlow } : {}),
        };
      });
    const scriptAttachment = linked.find(
      (attachment) =>
        !attachment.validationError &&
        attachment.sourceRowIndex === undefined &&
        Boolean(attachment.content?.trim()) &&
        attachment.mimeType !== "text/html" &&
        !/\.html?$/i.test(attachment.path),
    );
    const scriptInput = scriptAttachment?.content
      ? {
          sourceNodeId: scriptAttachment.sourceNodeId,
          content: scriptAttachment.content,
          signature: `${scriptAttachment.sourceNodeId}::${scriptAttachment.content.trim()}`,
        }
      : null;
    const connectedHtmlSourceIds = new Set<string>();
    const connectedHtmlMetaByKey = new Map<
      string,
      {
        sourceRowIndex?: number;
        sourceRowId?: string;
        story?: string;
        subtitle?: string;
        nextFlow?: string;
      }
    >();
    for (const attachment of linked) {
      if (
        attachment.validationError ||
        !attachment.path ||
        !(attachment.mimeType === "text/html" || /\.html?$/i.test(attachment.path))
      ) {
        continue;
      }
      const key = attachment.sourceMemberId || attachment.sourceNodeId;
      connectedHtmlSourceIds.add(key);
      if (attachment.sourceRowIndex !== undefined) {
        const rowKey = `${attachment.sourceNodeId}::${attachment.sourceRowId ?? attachment.sourceRowIndex}`;
        const rowStory = rowStoryByKey.get(rowKey);
        connectedHtmlMetaByKey.set(key, {
          sourceRowIndex: attachment.sourceRowIndex,
          ...(attachment.sourceRowId ? { sourceRowId: attachment.sourceRowId } : {}),
          ...(rowStory?.story ? { story: rowStory.story } : {}),
          ...(rowStory?.subtitle ? { subtitle: rowStory.subtitle } : {}),
          ...(rowStory?.nextFlow ? { nextFlow: rowStory.nextFlow } : {}),
        });
      }
    }
    const { timeline: synced, changed } = syncTimelineWithLinkedAttachments(
      timelineRef.current,
      mediaInputs,
      {
        connectedHtmlSourceIds,
        connectedHtmlMetaByKey,
        scriptInput,
        createId: uid,
      },
    );
    if (changed) commit(synced);
  }, [item.linkedAttachments, commit]);

  // 2) Live webpage/HTML auto-bake: render wired .html cards into frame-accurate video clips and hot-swap on edit.
  React.useEffect(() => {
    const htmlAttachments = (item.linkedAttachments || []).filter(
      (attachment) =>
        !attachment.validationError &&
        Boolean(attachment.path) &&
        (attachment.mimeType === "text/html" || /\.html?$/i.test(attachment.path)),
    );
    const activeKeys = new Set<string>();
    for (const attachment of htmlAttachments) {
      const syncKey = attachment.sourceMemberId || attachment.sourceNodeId;
      const signature = `${attachment.path}::${attachment.sourceUpdatedAt ?? ""}`;
      const bakeKey = `${syncKey}::${signature}`;
      activeKeys.add(bakeKey);

      const existing = timelineRef.current.clips.find(
        (clip) =>
          (clip.sourceMemberId || clip.sourceNodeId) === syncKey && Boolean(clip.sourceHtmlPath),
      );
      if (existing && existing.bakedSourceSignature === signature) continue;
      if (inflightHtmlBakeRef.current.has(bakeKey)) continue;

      const controller = new AbortController();
      inflightHtmlBakeRef.current.set(bakeKey, controller);
      setBakingHtmlCount(inflightHtmlBakeRef.current.size);
      setMessage(
        isZh
          ? `正在渲染网页动效：${attachment.name}…`
          : `Baking webpage motion: ${attachment.name}…`,
      );

      void projectFetch("/video/bake-html", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          htmlPath: attachment.path,
          durationSec: existing?.duration || 4,
          width: timelineRef.current.width || 1280,
          height: timelineRef.current.height || 720,
          fps: 30,
        }),
        signal: controller.signal,
      })
        .then(async (res) => {
          const payload = (await res.json().catch(() => null)) as {
            ok?: boolean;
            outputPath?: string;
            mimeType?: string;
            durationSec?: number;
            error?: string | { message?: string };
          } | null;
          if (!res.ok || !payload?.ok || !payload.outputPath) {
            const errMsg =
              typeof payload?.error === "string"
                ? payload.error
                : payload?.error?.message || `HTTP ${res.status}`;
            throw new Error(errMsg);
          }
          if (controller.signal.aborted) return;
          const current = timelineRef.current;
          const hasMatching = current.clips.some(
            (clip) => (clip.sourceMemberId || clip.sourceNodeId) === syncKey,
          );
          const nextDuration = Math.max(CLIP_MIN_DURATION, payload.durationSec || 4);
          const nextTimeline = hasMatching
            ? {
                ...current,
                clips: current.clips.map((clip) =>
                  (clip.sourceMemberId || clip.sourceNodeId) === syncKey
                    ? {
                        ...clip,
                        kind: "video" as const,
                        name: attachment.name,
                        path: payload.outputPath!,
                        mimeType: payload.mimeType || "video/mp4",
                        sourceNodeId: attachment.sourceNodeId,
                        ...(attachment.sourceMemberId
                          ? { sourceMemberId: attachment.sourceMemberId }
                          : {}),
                        ...(attachment.sourceRowIndex !== undefined
                          ? { sourceRowIndex: attachment.sourceRowIndex }
                          : {}),
                        ...(attachment.sourceRowId ? { sourceRowId: attachment.sourceRowId } : {}),
                        sourceHtmlPath: attachment.path,
                        bakedSourceSignature: signature,
                        sourceDuration: nextDuration,
                      }
                    : clip,
                ),
              }
            : appendClip(current, {
                id: uid(),
                kind: "video",
                name: attachment.name,
                path: payload.outputPath,
                mimeType: payload.mimeType || "video/mp4",
                sourceNodeId: attachment.sourceNodeId,
                ...(attachment.sourceMemberId ? { sourceMemberId: attachment.sourceMemberId } : {}),
                ...(attachment.sourceRowIndex !== undefined
                  ? { sourceRowIndex: attachment.sourceRowIndex }
                  : {}),
                ...(attachment.sourceRowId ? { sourceRowId: attachment.sourceRowId } : {}),
                sourceHtmlPath: attachment.path,
                bakedSourceSignature: signature,
                duration: nextDuration,
                sourceDuration: nextDuration,
              });
          commit(nextTimeline);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          const reason = err instanceof Error ? err.message : String(err);
          setMessage(
            isZh ? `网页动效渲染失败：${reason}` : `Failed to bake webpage motion: ${reason}`,
          );
        })
        .finally(() => {
          inflightHtmlBakeRef.current.delete(bakeKey);
          setBakingHtmlCount(inflightHtmlBakeRef.current.size);
        });
    }

    // Abort stale bakes whose HTML source was disconnected or superseded by a newer edit.
    for (const [key, ctrl] of inflightHtmlBakeRef.current.entries()) {
      if (!activeKeys.has(key)) {
        ctrl.abort();
        inflightHtmlBakeRef.current.delete(key);
      }
    }
    setBakingHtmlCount(inflightHtmlBakeRef.current.size);
  }, [item.linkedAttachments, commit, isZh]);

  React.useEffect(
    () => () => {
      for (const ctrl of inflightHtmlBakeRef.current.values()) {
        ctrl.abort();
      }
      inflightHtmlBakeRef.current.clear();
    },
    [],
  );

  React.useEffect(() => {
    const pending = timeline.clips.filter(
      (clip) =>
        clip.kind !== "image" && !clip.sourceDuration && !probedPathsRef.current.has(clip.path),
    );
    for (const clip of pending) {
      probedPathsRef.current.add(clip.path);
      void readMediaDuration(projectFileUrl(clip.path), clip.kind).then((duration) => {
        if (!duration) return;
        const current = timelineRef.current;
        if (!current.clips.some((entry) => entry.id === clip.id)) return;
        const currentHistory = clipHistoryFor(
          clipSessionKey(getCanvasHostContext(), item.id),
          current,
        );
        const next = hydrateClipDuration(currentHistory, current, clip.path, duration);
        timelineRef.current = next;
        data.onPatch(item.id, { clipTimeline: next });
      });
    }
  }, [timeline.clips, commit]);

  React.useEffect(() => {
    if (!playing) return;
    const startedAt = performance.now() - timelineRef.current.playhead * 1_000;
    let frame = 0;
    let lastFrame = -1;
    const tick = (now: number) => {
      const current = timelineRef.current;
      const currentTotal = timelineDuration(current);
      const playhead = (now - startedAt) / 1_000;
      if (playhead >= currentTotal) {
        setPlaying(false);
        setDraft(null);
        commit({ ...current, playhead: currentTotal });
        return;
      }
      const frameIndex = Math.floor(playhead * 30);
      if (frameIndex !== lastFrame) {
        lastFrame = frameIndex;
        setDraft({ ...current, playhead });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, commit]);

  function stopPlayback() {
    setPlaying(false);
    if (draft) {
      commit(draft);
      setDraft(null);
    }
  }

  const { gesture, begin } = useClipTimelineInteraction({
    timeline: visibleTimeline,
    scaleDuration: ruler.duration,
    onPreview: setDraft,
    onCommit: commit,
    onStart: () => setPlaying(false),
  });
  const scaleDuration = gesture?.duration || ruler.duration;

  function undo(redo = false) {
    setPlaying(false);
    setDraft(null);
    const source = redo ? history.current.future : history.current.past;
    const destination = redo ? history.current.past : history.current.future;
    const previous = source.pop();
    if (!previous) return;
    destination.push(timelineRef.current);
    timelineRef.current = previous;
    history.current.current = clipCompositionKey(previous);
    data.onPatch(item.id, {
      clipTimeline: previous,
      ...(item.clipExportKey && item.clipExportKey !== history.current.current
        ? { projectFilePath: undefined }
        : {}),
    });
    setMessage("");
    refreshHistory();
  }

  function togglePlayback() {
    if (playing) {
      stopPlayback();
      return;
    }
    if (visibleTimeline.playhead >= total) {
      commit({ ...visibleTimeline, playhead: 0 });
      setDraft(null);
    }
    setPlaying(true);
  }

  const edit = React.useCallback(
    (next: CanvasClipTimeline) => {
      setPlaying(false);
      setDraft(null);
      commit(next);
    },
    [commit],
  );

  async function addFiles(files: readonly File[]): Promise<boolean> {
    const requestContext = getCanvasHostContext();
    const accepted = files.filter((file) => mediaKind(file.type));
    if (accepted.length === 0) return false;
    setBusy(true);
    setMessage("");
    try {
      const additions: Array<{
        id: string;
        kind: CanvasClipMediaKind;
        name: string;
        path: string;
        mimeType: string;
        duration: number;
        sourceDuration?: number;
      }> = [];
      for (const file of accepted) {
        const kind = mediaKind(file.type)!;
        const objectUrl = URL.createObjectURL(file);
        const duration = await readMediaDuration(objectUrl, kind).finally(() =>
          URL.revokeObjectURL(objectUrl),
        );
        const form = new FormData();
        form.append("file", file, file.name);
        form.append("name", cn().ui.uploadPath(file.name, Date.now()));
        const response = await projectFetch(
          "/files",
          { method: "POST", body: form },
          requestContext,
        );
        let payload: ProjectFileResponse | { error?: { message?: string } } | null = null;
        try {
          payload = (await response.json()) as
            | ProjectFileResponse
            | { error?: { message?: string } };
        } catch {
          payload = null;
        }
        const uploaded = payload && "file" in payload ? payload.file : undefined;
        if (!response.ok || !uploaded)
          throw new Error(
            payload && "error" in payload
              ? payload.error?.message
              : cn().ui.uploadFailedHttp(response.status),
          );
        additions.push({
          id: uid(),
          kind,
          name: file.name,
          path: uploaded.path || uploaded.name,
          mimeType: uploaded.mime || file.type,
          duration:
            duration ||
            (kind === "image" ? CLIP_DEFAULT_IMAGE_DURATION : CLIP_DEFAULT_MEDIA_DURATION),
          ...(duration ? { sourceDuration: duration } : {}),
        });
      }
      let next = timelineRef.current;
      for (const addition of additions) {
        next = appendClip(next, addition);
      }
      commit(next);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : cn().ui.addMediaFailed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function addCanvasResources(assetIds: string[]) {
    const next = appendCanvasMediaResources(
      timelineRef.current,
      data.canvasMediaResources || [],
      assetIds,
    );
    if (next !== timelineRef.current) commit(next);
    setResourcePickerOpen(false);
  }

  const compositionKey = clipCompositionKey(timeline);

  const canSplit =
    selectedClip &&
    visibleTimeline.playhead > selectedClip.start + CLIP_MIN_DURATION &&
    visibleTimeline.playhead < selectedClip.start + selectedClip.duration - CLIP_MIN_DURATION;
  const editTime =
    gesture?.clipId && selectedClip
      ? selectedClip.start + (gesture.mode === "trim-end" ? selectedClip.duration : 0)
      : undefined;
  const preview = (
    <ClipPreviewPlayer
      selected={Boolean(selected)}
      playing={playing}
      playhead={visibleTimeline.playhead}
      total={total}
      previewMuted={previewMuted}
      previewTimeline={previewTimeline}
      onTogglePlayback={togglePlayback}
      onToggleMute={() => setPreviewMuted((prev) => !prev)}
      onHidePreview={() => {
        setPlaying(false);
        setPreviewOpen(false);
      }}
      onError={previewError}
    />
  );
  const rulerStep = Math.max(0.25, ruler.step / Math.min(zoom, 8));
  const marks = Array.from(
    { length: Math.min(600, Math.floor(scaleDuration / rulerStep) + 1) },
    (_, i) => i * rulerStep,
  );
  const videoTrackCount = populatedTimelineTrackCount(visibleTimeline, "visual");
  const audioTrackCount = populatedTimelineTrackCount(visibleTimeline, "audio");
  const patchTrack = (
    kind: "visual" | "audio",
    index: number,
    values: { locked?: boolean; muted?: boolean; solo?: boolean },
  ) => {
    const states = visibleTimeline.trackStates || [];
    const current = states.find((track) => track.kind === kind && track.index === index) || {
      kind,
      index,
    };
    edit({
      ...visibleTimeline,
      trackStates: [
        ...states.filter((track) => track.kind !== kind || track.index !== index),
        { ...current, ...values },
      ],
    });
  };
  const renderTrack = (clips: typeof visibleTimeline.clips, label: string, index?: number) => (
    <ClipTrackRow
      key={label}
      clips={clips}
      label={label}
      index={index}
      visibleTimeline={visibleTimeline}
      scaleDuration={scaleDuration}
      rulerStep={ruler.step}
      gesture={gesture}
      onPatchTrack={patchTrack}
      onBeginGesture={begin}
      onFocusClip={(clipId) =>
        !gesture && commit({ ...timelineRef.current, selectedClipId: clipId })
      }
    />
  );

  const running = item.generation?.status === "running";

  return (
    <article
      data-canvas-node-surface
      data-generating={running ? "true" : undefined}
      data-compact
      data-preview-visible={Boolean(selected && total > 0 && previewOpen) || undefined}
      style={{ height: autoHeight, minHeight: autoHeight }}
      className={`clip-canvas-node${selected ? " is-selected" : ""}`}
      data-empty={total === 0 || undefined}
      tabIndex={0}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (resourcePickerOpen || target.closest('input,select,textarea,[contenteditable="true"]'))
          return;
        const command = event.metaKey || event.ctrlKey;
        const key = event.key.toLowerCase();
        if (command && key === "z") {
          event.preventDefault();
          event.stopPropagation();
          undo(event.shiftKey);
          return;
        }
        if (gesture) return;
        if (command && key === "d" && selectedClip) {
          event.preventDefault();
          event.stopPropagation();
          edit(duplicateClip(visibleTimeline, selectedClip.id, uid()));
          return;
        }
        if (key === "delete" || key === "backspace") {
          event.preventDefault();
          event.stopPropagation();
          if (event.target === event.currentTarget) {
            data.onRemove(item.id);
            return;
          }
          if (selectedClip && target.closest(".clip-timeline-item,[data-preview-clip]")) {
            edit(
              event.shiftKey
                ? rippleRemoveClip(visibleTimeline, selectedClip.id)
                : removeClip(visibleTimeline, selectedClip.id),
            );
          }
          return;
        }
        if (key === "s" && !command && canSplit) {
          event.preventDefault();
          event.stopPropagation();
          edit(splitClip(visibleTimeline, selectedClip!.id, visibleTimeline.playhead, uid()));
          return;
        }
        if (event.code === "Space" && total) {
          const button = (event.target as HTMLElement).closest("button");
          if (button && !button.classList.contains("clip-timeline-item")) return;
          event.preventDefault();
          event.stopPropagation();
          togglePlayback();
          return;
        }
        if (key === "arrowleft" || key === "arrowright" || key === "home" || key === "end") {
          event.preventDefault();
          event.stopPropagation();
          const delta = (key === "arrowleft" ? -1 : 1) * (event.shiftKey ? 1 : 0.1);
          if (event.altKey && selectedClip && key.startsWith("arrow"))
            edit(moveClip(visibleTimeline, selectedClip.id, selectedClip.start + delta));
          else
            edit({
              ...visibleTimeline,
              playhead:
                key === "home"
                  ? 0
                  : key === "end"
                    ? total
                    : Math.max(0, Math.min(total, visibleTimeline.playhead + delta)),
            });
        }
      }}
    >
      <NodeResizer
        isVisible={selected}
        minWidth={620}
        minHeight={autoHeight}
        maxHeight={autoHeight}
        lineClassName="basic-node-resizer-line"
        handleClassName="basic-node-resizer-handle"
        onResizeEnd={(_, params) =>
          data.onPatch(item.id, { width: params.width, height: autoHeight })
        }
      />
      <header className="clip-node-header node-drag-surface">
        {item.projectFilePath && item.clipExportKey === compositionKey ? (
          <CanvasSaveAssetButton
            nodeId={item.id}
            draft={{
              name: item.title || cn().actions.editVideo,
              filename: item.projectFilePath.split("/").pop()!,
              sourcePath: item.projectFilePath,
              mime: "video/mp4",
              url: projectFileUrl(item.projectFilePath),
            }}
          />
        ) : null}
        <CanvasEditableTitle
          className="clip-node-title"
          inputClassName="clip-node-title-input"
          title={item.title || cn().labels.timeline}
          prefix={<ScissorsGlyph />}
          onRename={(next) => data.onPatch(item.id, { title: next })}
        />
        {selected ? (
          <div
            className="clip-node-actions nodrag"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Button
              variant="ghost"
              size="icon"
              disabled={!history.current.past.length}
              aria-label={cn().actions.undoClip}
              title={cn().actions.undoShortcut}
              onClick={() => undo()}
            >
              <span aria-hidden>↶</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!history.current.future.length}
              aria-label={cn().actions.redoClip}
              title={cn().actions.redoShortcut}
              onClick={() => undo(true)}
            >
              <span aria-hidden>↷</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!canSplit}
              aria-label={cn().actions.splitClip}
              title={cn().ui.splitHint}
              onClick={() =>
                selectedClip &&
                edit(splitClip(visibleTimeline, selectedClip.id, visibleTimeline.playhead, uid()))
              }
            >
              <ScissorsGlyph size={15} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!selectedClip}
              aria-label={cn().actions.duplicateClip}
              title={cn().actions.duplicateClipShortcut}
              onClick={() =>
                selectedClip && edit(duplicateClip(visibleTimeline, selectedClip.id, uid()))
              }
            >
              <Icon name="copy" size={16} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!selectedClip}
              aria-label={cn().actions.deleteClip}
              title={cn().actions.deleteClipShortcut}
              onClick={() => selectedClip && edit(removeClip(visibleTimeline, selectedClip.id))}
            >
              <Icon name="trash" size={16} />
            </Button>
            <span className="clip-node-divider" />
            <Button
              variant="ghost"
              size="icon"
              disabled={!total}
              aria-label={cn().actions.closeGaps}
              title={cn().actions.closeGaps}
              onClick={() => edit(closeTrackGaps(visibleTimeline))}
            >
              <Shrink size={14} strokeWidth={1.75} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={cn().actions.aspectRatio}
              title={cn().actions.aspectRatio}
              onClick={() => {
                const w = visibleTimeline.width || 1280;
                const h = visibleTimeline.height || 720;
                const next =
                  w > h
                    ? { width: 720, height: 1280 }
                    : w < h
                      ? { width: 1080, height: 1080 }
                      : { width: 1280, height: 720 };
                edit({ ...visibleTimeline, ...next });
              }}
            >
              <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: "-0.02em" }}>
                {(visibleTimeline.width || 1280) > (visibleTimeline.height || 720)
                  ? "16:9"
                  : (visibleTimeline.width || 1280) < (visibleTimeline.height || 720)
                    ? "9:16"
                    : "1:1"}
              </span>
            </Button>
            <div className="clip-header-zoom">
              <Button
                variant="ghost"
                size="icon"
                disabled={zoom <= 1 || Boolean(gesture)}
                aria-label={cn().ui.zoomOut}
                title={cn().ui.zoomOut}
                onClick={() => setZoom((v) => Math.max(1, Number((v / 1.5).toFixed(2))))}
              >
                <Minus size={13} strokeWidth={1.75} />
              </Button>
              <span>{zoom === 1 ? "1×" : `${Number(zoom.toFixed(1))}×`}</span>
              <Button
                variant="ghost"
                size="icon"
                disabled={zoom >= 4 || Boolean(gesture)}
                aria-label={cn().ui.zoomIn}
                title={cn().ui.zoomIn}
                onClick={() => setZoom((v) => Math.min(4, Number((v * 1.5).toFixed(2))))}
              >
                <Plus size={13} strokeWidth={1.75} />
              </Button>
            </div>
            {item.projectFilePath && item.clipExportKey === compositionKey ? (
              <>
                <span className="clip-node-divider" />
                <a
                  className="nodrag"
                  href={projectFileUrl(item.projectFilePath)}
                  target="_blank"
                  rel="noreferrer"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  {cn().actions.viewExport}
                </a>
              </>
            ) : null}
            {item.clipExportKey && item.clipExportKey !== compositionKey ? (
              <>
                <span className="clip-node-divider" />
                <span role="status">{cn().actions.needsReexport}</span>
              </>
            ) : null}
          </div>
        ) : total > 0 ? (
          <span className="clip-node-summary">
            {visibleTimeline.clips.length} {cn().labels.clip}
            <i aria-hidden="true" />
            {formatTime(total)}
          </span>
        ) : null}
      </header>
      {selected ? (
        <ClipPrimaryActionsBar
          item={item}
          total={total}
          isZh={isZh}
          previewOpen={previewOpen}
          compositionKey={compositionKey}
          hasDetailEditor={Boolean(editorHost.onOpenTimeline || editorHost.onOpen)}
          clipUiHost={clipUiHost}
          onOpenDetailEditor={openInDetailEditor}
          onTogglePreview={() => {
            if (previewOpen) setPlaying(false);
            setPreviewOpen((prev) => !prev);
          }}
          onDuplicate={() => data.onDuplicate(item.id)}
          onRemove={() => data.onRemove(item.id)}
        />
      ) : null}

      {selected && total > 0 && previewOpen ? preview : null}

      <div
        className={`clip-timeline nodrag nopan${selected ? " nowheel" : ""}`}
        ref={timelineElement}
      >
        <div className="clip-compact-scroll">
          <div style={{ minWidth: `${zoom * 100}%` }}>
            <div>
              <div className="clip-ruler-row">
                <button
                  type="button"
                  className="clip-add-button"
                  disabled={busy}
                  onClick={() => setResourcePickerOpen(true)}
                  aria-label={cn().actions.addClipMedia}
                  aria-haspopup="dialog"
                  aria-expanded={resourcePickerOpen}
                >
                  <Icon name="plus" size={19} />
                </button>
                <div
                  className="clip-ruler"
                  data-clip-ruler
                  onPointerDown={(event) => begin(event, "scrub")}
                >
                  {marks.map((mark) => (
                    <span
                      className="clip-ruler-mark"
                      key={mark}
                      style={{ left: `${(mark / scaleDuration) * 100}%` }}
                    >
                      {formatTime(mark, rulerStep < 1)}
                    </span>
                  ))}
                  {(visibleTimeline.markers || []).map((marker) => (
                    <button
                      key={marker.id}
                      type="button"
                      className="clip-timeline-marker"
                      style={{ left: `${(marker.time / scaleDuration) * 100}%` }}
                      title={cn().ui.markerAria(marker.label, formatTime(marker.time))}
                      onClick={(event) => {
                        event.stopPropagation();
                        edit({ ...visibleTimeline, playhead: marker.time });
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        edit({
                          ...visibleTimeline,
                          markers: (visibleTimeline.markers || []).filter(
                            (item) => item.id !== marker.id,
                          ),
                        });
                      }}
                    >
                      <span>{marker.label}</span>
                    </button>
                  ))}
                  {total > 0 ? (
                    <div
                      className="clip-playhead-label"
                      role="slider"
                      tabIndex={0}
                      aria-label={cn().ui.playhead}
                      aria-valuemin={0}
                      aria-valuemax={total}
                      aria-valuenow={Number(visibleTimeline.playhead.toFixed(2))}
                      aria-valuetext={formatTime(visibleTimeline.playhead)}
                      style={{
                        left: `clamp(0px, ${(visibleTimeline.playhead / scaleDuration) * 100}%, calc(100% - 66px))`,
                      }}
                      onPointerDown={(event) => begin(event, "scrub")}
                    >
                      {formatTime(visibleTimeline.playhead)}
                    </div>
                  ) : null}
                  {editTime !== undefined ? (
                    <div
                      className="clip-playhead-label clip-edit-label"
                      style={{
                        left: `clamp(0px, ${(editTime / scaleDuration) * 100}%, calc(100% - 66px))`,
                      }}
                    >
                      {formatTime(editTime)}
                    </div>
                  ) : null}
                </div>
              </div>
              {total > 0 ? (
                <>
                  {Array.from({ length: videoTrackCount }, (_, index) =>
                    renderTrack(
                      visualClips.filter((clip) => (clip.track || 0) === index),
                      cn().ui.pictureN(index + 1),
                      index,
                    ),
                  ).reverse()}
                  {Array.from({ length: audioTrackCount }, (_, index) =>
                    renderTrack(
                      audioClips.filter((clip) => (clip.track || 0) === index),
                      cn().ui.audioN(index + 1),
                      index,
                    ),
                  ).reverse()}
                </>
              ) : (
                <button
                  type="button"
                  className="clip-empty"
                  onClick={() => setResourcePickerOpen(true)}
                >
                  {cn().ui.connectOrAdd}
                </button>
              )}
            </div>
          </div>
        </div>
        {total > 0 ? (
          <ClipNodeFooter
            playing={playing}
            total={total}
            visibleTimeline={visibleTimeline}
            selectedClip={selectedClip}
            canSplit={Boolean(canSplit)}
            gesture={gesture}
            message={message}
            onTogglePlayback={togglePlayback}
            onEdit={edit}
          />
        ) : null}
      </div>
      <ImageReferenceResourcePicker
        open={resourcePickerOpen}
        resources={data.canvasMediaResources || []}
        acceptedKinds={["image", "video", "audio"]}
        initialSource="library"
        onClose={() => setResourcePickerOpen(false)}
        onUseCanvas={addCanvasResources}
        onUseLibrary={(files) => addFiles(files)}
        onUpload={(files) => addFiles(Array.from(files || []))}
      />
      {running || (bakingHtmlCount > 0 && visibleTimeline.clips.length === 0) ? (
        <CanvasGeneratingWave
          variant={visibleTimeline.clips.length > 0 ? "revise" : "create"}
          label={
            bakingHtmlCount > 0 && !running
              ? isZh
                ? "正在将网页动效渲染为视频片段…"
                : "Baking webpage motion into video…"
              : (item.generation as { detail?: string } | undefined)?.detail ||
                (isZh ? "正在整理剪辑工程…" : "Preparing timeline…")
          }
        />
      ) : item.generation?.status === "failed" ? (
        <CanvasFailedState
          compact={visibleTimeline.clips.length > 0}
          kind="generic"
          error={item.generation?.error}
          onRetry={() => {
            void retryCanvasCardViaAgent({
              nodeId: item.id,
              kindLabel: isZh ? "时间轴" : "timeline",
              title: item.title,
              savedPrompt: resolveSavedCardPrompt({
                textInstruction: item.textInstruction,
                generationPrompt: item.generation?.prompt,
                text: item.text,
                title: item.title,
              }),
              isZh,
              onPatch: (patch) => data.onPatch(item.id, patch),
            });
          }}
        />
      ) : null}
      <Handle
        type="target"
        position={Position.Left}
        className="basic-node-handle basic-node-handle-target"
      />
    </article>
  );
});
