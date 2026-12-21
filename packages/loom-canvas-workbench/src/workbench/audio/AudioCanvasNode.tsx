"use client";

import type { LoomMediaAudioMode } from "@designpod/canvas-contracts/ipc";
import React from "react";
import { projectFetch, projectFileUrl } from "../../platform/api-base";
import { useCanvasFlush } from "../../platform/canvas-compat";
import { useCanvasLocale } from "../../platform/canvas-locale";
import { useCanvasMediaCatalog } from "../../platform/media-catalog";
import { useCanvasMediaSubmission } from "../../platform/media-submission";
import { useCanvasUiHost } from "../../platform/ui-host";
import { Icon } from "../../ui/Icon";
import type { BasicCanvasNodeData } from "../BasicCanvasNode";
import { CanvasOutputNode } from "../CanvasOutputNode";
import { useRegisterCascadeRunner } from "../canvas-cascade-refresh";
import {
  classifyCanvasAttachmentMedia,
  linkedAttachmentsFingerprint,
} from "../canvas-linked-attachments";
import { excludedCanvasDownstreamKinds } from "../canvas-node-catalog";
import type { InlineCanvasAttachmentItem } from "../useInlineCanvasTokens";
import { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import { AudioComposerPanel } from "./AudioComposerPanel";
import { AudioOutputPreview } from "./AudioOutputPreview";
import {
  AUDIO_CARD_DEFAULT_HEIGHT,
  AUDIO_CARD_DEFAULT_WIDTH,
  AUDIO_CARD_MIN_HEIGHT,
  AUDIO_CARD_MIN_WIDTH,
  DEFAULT_AUDIO_LENGTHS_SEC,
  downloadAudioResult,
  mergeAudioResults,
  normalizeAudioMode,
  resolveAudioGenerationPrompt,
  selectVisibleMusicModels,
} from "./audio-node-helpers";

export const AudioCanvasNode = React.memo(function AudioCanvasNode({
  data,
  selected = false,
}: {
  data: BasicCanvasNodeData;
  selected?: boolean;
}) {
  const { node: item, onPatch, onDuplicate, onRemove, onAddConnectedNode } = data;
  const uiHost = useCanvasUiHost();
  const isZh = useCanvasLocale() === "zh-CN";
  const media = useCanvasMediaCatalog();
  const flushCanvas = useCanvasFlush();
  const submitMedia = useCanvasMediaSubmission();

  const [openToolbarMenu, setOpenToolbarMenu] = React.useState<"" | "model" | "params" | "voice">(
    "",
  );
  const [expanded, setExpanded] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [acceptedTaskId, setAcceptedTaskId] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");

  const submittingRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const patchRef = React.useRef(onPatch);
  patchRef.current = onPatch;
  const latestNodeRef = React.useRef(item);
  latestNodeRef.current = item;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const task = item.audioTask;
  const busy = task?.status === "running" || item.generation?.status === "running";
  const activeTaskId = task?.status === "running" ? task.id : acceptedTaskId;
  const submissionPending = submitting || Boolean(acceptedTaskId && task?.id !== acceptedTaskId);

  React.useEffect(() => {
    if (acceptedTaskId && task?.id === acceptedTaskId) {
      setAcceptedTaskId(null);
      setNote("");
    }
  }, [acceptedTaskId, task?.id]);

  const mode: LoomMediaAudioMode = normalizeAudioMode(item.audioMode);
  const selectedModel = item.audioModel?.trim() || "auto";
  const lengthOptions = media.musicLengthsSec?.length
    ? media.musicLengthsSec
    : DEFAULT_AUDIO_LENGTHS_SEC;
  const lengthSec =
    typeof item.audioLength === "number" && item.audioLength > 0
      ? item.audioLength
      : (lengthOptions[1] ?? 30);
  const selectedVoiceId = item.audioVoiceId ?? media.speech?.defaultVoiceId ?? "";

  const visibleMusicModels = React.useMemo(
    () => selectVisibleMusicModels(media.music ?? [], mode === "sfx" ? "sfx" : "music"),
    [media.music, mode],
  );
  const modeReady =
    mode === "speech"
      ? Boolean(media.speech?.ready || (media.speech?.availableProviders?.length ?? 0) > 0)
      : visibleMusicModels.length > 0;

  const textSources = React.useMemo(() => {
    const out: Array<{ name: string; path: string; linked: boolean }> = [];
    for (const att of item.linkedAttachments ?? []) {
      const kind = classifyCanvasAttachmentMedia(att);
      if (kind === "text" || kind === "file") {
        out.push({
          name: att.name,
          path: att.path,
          linked: Boolean(att.sourceNodeId),
        });
      }
    }
    return out;
  }, [item.linkedAttachments]);

  const textByTokenId = React.useMemo(() => {
    const map = new Map<string, (typeof textSources)[number]>();
    for (const src of textSources) map.set(`text:${src.path}`, src);
    return map;
  }, [textSources]);

  const inlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(
    () =>
      textSources.map((src) => ({
        id: `text:${src.path}`,
        kind: "pill",
        locked: true,
      })),
    [textSources],
  );

  const handleTextChange = React.useCallback(
    (nextPlain: string) => {
      patchRef.current(item.id, { text: nextPlain });
    },
    [item.id],
  );

  const audioInlineEditor = useInlineAttachmentEditor({
    ownerKey: item.id,
    externalText: item.text ?? "",
    items: inlineItems,
    onTextChange: handleTextChange,
    onRemoveItem: () => {},
    commitDebounceMs: 160,
  });

  const results = React.useMemo(() => mergeAudioResults(item), [item]);
  const activeResultIndex = React.useMemo(() => {
    if (!results.length) return -1;
    const found = results.findIndex((entry) => entry.id === item.activeAudioResultId);
    return found >= 0 ? found : results.length - 1;
  }, [results, item.activeAudioResultId]);
  const activeResult = activeResultIndex >= 0 ? results[activeResultIndex] : undefined;
  const mediaSrc = React.useMemo(() => {
    if (!activeResult?.path) return "";
    try {
      return projectFileUrl(activeResult.path);
    } catch {
      return "";
    }
  }, [activeResult?.path]);

  const hasPromptSource = Boolean((item.text ?? "").trim() || textSources.length > 0);
  const currentInputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
  const upstreamUpdated = Boolean(
    item.lastGeneratedInputsHash &&
      currentInputsHash &&
      item.lastGeneratedInputsHash !== currentInputsHash,
  );
  const canRun = !busy && !submissionPending && hasPromptSource && modeReady;

  const errorText =
    !busy && !submissionPending ? note || task?.error || item.generation?.error || "" : "";
  const audioFailed = Boolean(
    !busy && !submissionPending && (task?.status === "failed" || errorText),
  );

  const statusText =
    task?.progress?.at(-1) ||
    (item.generation as { detail?: string } | undefined)?.detail ||
    (submissionPending && !busy
      ? isZh
        ? "正在提交音频任务…"
        : "Submitting audio task…"
      : mode === "speech"
        ? isZh
          ? "正在合成人声配音…"
          : "Synthesizing voiceover…"
        : mode === "sfx"
          ? isZh
            ? "正在生成音效…"
            : "Generating sound effect…"
          : isZh
            ? "正在生成配乐…"
            : "Generating music…");

  const handleModeChange = (nextMode: LoomMediaAudioMode) => {
    if (nextMode === mode) return;
    setNote("");
    setOpenToolbarMenu("");
    onPatch(item.id, {
      audioMode: nextMode,
      audioModel: "auto",
    });
  };

  const generate = React.useCallback(async () => {
    const flushedText = audioInlineEditor.flushPendingTextChange();
    const effectiveData: BasicCanvasNodeData =
      flushedText === data.node.text
        ? data
        : { ...data, node: { ...data.node, text: flushedText } };
    const effectiveHasPrompt = Boolean(flushedText.trim() || textSources.length > 0);
    if (!modeReady) {
      setNote(
        mode === "speech"
          ? isZh
            ? "请先配置语音渠道或连接 OpenAI / OpenRouter / xAI 密钥"
            : "Configure a voice provider or add an OpenAI / OpenRouter / xAI key first"
          : isZh
            ? "请先在模型设置中配置音乐/音效 API Key"
            : "Configure a music/SFX API key under Model Settings first",
      );
      return;
    }
    if (submittingRef.current || busy || !effectiveHasPrompt) return;

    submittingRef.current = true;
    setSubmitting(true);
    setNote("");
    try {
      const prompt = await resolveAudioGenerationPrompt(effectiveData, flushedText);
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      await flushCanvas();
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;

      const requestId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `audio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const folder = mode === "speech" ? "outputs/audio" : "outputs/music";
      const outputPath = `${folder}/${item.id}-${requestId}.mp3`;

      const response = await submitMedia({
        clientRequestId: requestId,
        canvasDelivery: {
          nodeId: item.id,
          kind: "audio",
          basePath: item.projectFilePath || "",
          baseVersion: item.activeAudioResultId || "",
          fileUrl: projectFileUrl(outputPath),
        },
        surface: "music",
        audioMode: mode,
        prompt,
        ...(selectedModel !== "auto" ? { model: selectedModel } : {}),
        ...(mode !== "speech" ? { length: lengthSec } : {}),
        ...(mode === "speech" && selectedVoiceId ? { voiceId: selectedVoiceId } : {}),
        output: outputPath,
        lineage: { sourceNodeIds: [item.id] },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        taskId?: string;
        canvasDeliveryOwned?: boolean;
        error?: string | { message?: string };
      };
      if (!response.ok || !payload.taskId) {
        throw new Error(
          typeof payload.error === "string"
            ? payload.error
            : payload.error?.message ||
                (isZh ? "音频生成请求未受理" : "Audio generation request was rejected"),
        );
      }
      if (!mountedRef.current || latestNodeRef.current.id !== item.id) return;
      const inputsHash = linkedAttachmentsFingerprint(item.linkedAttachments);
      if (payload.canvasDeliveryOwned) {
        if (inputsHash) patchRef.current(item.id, { lastGeneratedInputsHash: inputsHash });
        setAcceptedTaskId(payload.taskId);
        setNote("");
        return;
      }
      patchRef.current(item.id, {
        ...(inputsHash ? { lastGeneratedInputsHash: inputsHash } : {}),
        audioTask: {
          id: payload.taskId,
          status: "running",
          mode,
          model: selectedModel === "auto" ? "" : selectedModel,
          length: mode === "speech" ? undefined : lengthSec,
          voiceId: mode === "speech" ? selectedVoiceId || undefined : undefined,
          createdAt: Date.now(),
          progress: [],
        },
      });
    } catch (error) {
      if (mountedRef.current) {
        setNote(
          error instanceof Error
            ? error.message
            : isZh
              ? "音频生成请求失败"
              : "Audio generation request failed",
        );
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }, [
    audioInlineEditor,
    busy,
    data,
    flushCanvas,
    isZh,
    item.activeAudioResultId,
    item.id,
    item.linkedAttachments,
    item.projectFilePath,
    lengthSec,
    mode,
    modeReady,
    selectedModel,
    selectedVoiceId,
    submitMedia,
    textSources.length,
  ]);

  const cancelActiveTask = React.useCallback(async () => {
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
      } else {
        setNote(isZh ? `取消失败 (${response.status})` : `Cancel failed (${response.status})`);
      }
    } catch (error) {
      if (mountedRef.current) {
        setNote(
          error instanceof Error ? error.message : isZh ? "取消任务失败" : "Failed to cancel task",
        );
      }
    } finally {
      if (mountedRef.current) setCancelling(false);
    }
  }, [activeTaskId, cancelling, isZh, item.id]);

  const handleDownload = React.useCallback(() => {
    if (!activeResult?.path) return;
    void downloadAudioResult(activeResult.path, item.title || "audio").catch((error) => {
      if (mountedRef.current) {
        setNote(error instanceof Error ? error.message : String(error));
      }
    });
  }, [activeResult?.path, item.title]);

  const stepVersion = (delta: -1 | 1) => {
    if (results.length <= 1) return;
    const nextIdx = (activeResultIndex + delta + results.length) % results.length;
    const target = results[nextIdx];
    if (!target) return;
    onPatch(item.id, {
      activeAudioResultId: target.id,
      projectFilePath: target.path,
      ...(target.mime ? { sourceMime: target.mime } : {}),
    });
  };

  useRegisterCascadeRunner(item.id, {
    title: () => item.title || (isZh ? "音频" : "Audio"),
    trigger: () => generate(),
    isRunning: () => busy || submissionPending,
    isStale: () => upstreamUpdated,
    canRun: () => canRun,
  });

  return (
    <CanvasOutputNode
      className="audio-asset-node"
      excludedNodeKinds={excludedCanvasDownstreamKinds("audio")}
      selected={selected}
      upstreamUpdated={upstreamUpdated}
      onRefreshStale={canRun ? () => void generate() : undefined}
      title={item.title || (isZh ? "音频" : "Audio")}
      icon={<Icon name="music" size={16} />}
      minWidth={AUDIO_CARD_MIN_WIDTH}
      minHeight={AUDIO_CARD_MIN_HEIGHT}
      hideNodeActions={Boolean(
        selected &&
          ((activeResult && !busy && !submissionPending) || (!activeResult && audioFailed)),
      )}
      onRemove={() => onRemove(item.id)}
      onDuplicate={() => onDuplicate(item.id)}
      onDownload={activeResult && !busy && !submissionPending ? handleDownload : undefined}
      downloadLabel={isZh ? "下载音频" : "Download audio"}
      onResizeEnd={(width, height) => onPatch(item.id, { width, height })}
      onRenameTitle={(title) => onPatch(item.id, { title })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: item.width || AUDIO_CARD_DEFAULT_WIDTH,
        height: item.height || AUDIO_CARD_DEFAULT_HEIGHT,
        attachments: item.linkedAttachments,
      }}
      onAddConnectedNode={(kind, origin) => onAddConnectedNode(item.id, kind, origin)}
    >
      <AudioOutputPreview
        item={item}
        selected={selected}
        busy={busy}
        submitting={submissionPending}
        isZh={isZh}
        mode={mode}
        statusText={statusText}
        results={results}
        activeResultIndex={activeResultIndex}
        activeResult={activeResult}
        audioFailed={audioFailed}
        errorText={errorText}
        canRun={canRun}
        mediaSrc={mediaSrc}
        onStepVersion={stepVersion}
        onDownload={handleDownload}
        onDuplicate={() => onDuplicate(item.id)}
        onRemove={() => onRemove(item.id)}
        onRetry={() => void generate()}
      />

      {selected && (
        <AudioComposerPanel
          item={item}
          uiHost={uiHost}
          mode={mode}
          onModeChange={handleModeChange}
          selectedModel={selectedModel}
          onModelChange={(nextModel) => {
            setNote("");
            onPatch(item.id, { audioModel: nextModel });
          }}
          visibleMusicModels={visibleMusicModels}
          speech={media.speech}
          selectedVoiceId={selectedVoiceId}
          onVoiceChange={(nextVoice) => onPatch(item.id, { audioVoiceId: nextVoice })}
          lengthSec={lengthSec}
          lengthOptions={lengthOptions}
          onLengthChange={(nextLength) => onPatch(item.id, { audioLength: nextLength })}
          modeReady={modeReady}
          busy={busy}
          submitting={submissionPending}
          cancelling={cancelling}
          activeTaskId={activeTaskId}
          activeResult={activeResult}
          statusText={statusText}
          hasPromptSource={hasPromptSource}
          isZh={isZh}
          expanded={expanded}
          onToggleExpand={() => setExpanded((prev) => !prev)}
          openToolbarMenu={openToolbarMenu}
          setOpenToolbarMenu={setOpenToolbarMenu}
          audioInlineEditor={audioInlineEditor}
          textByTokenId={textByTokenId}
          onGenerate={() => void generate()}
          onCancelActiveTask={() => void cancelActiveTask()}
        />
      )}
    </CanvasOutputNode>
  );
});
