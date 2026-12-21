"use client";

import {
  Button,
  extractModelLabelChannel,
  formatCleanModelLabel,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import type {
  LoomMediaAudioMode,
  LoomMediaSpeechCapability,
  LoomMediaSpeechProviderOption,
} from "@designpod/canvas-contracts/ipc";
import { Clock, Cpu, FileText, Link2, Mic, Sparkles } from "lucide-react";
import type { CanvasMediaModel } from "../../platform/media-catalog";
import type { CanvasUiHost } from "../../platform/ui-host";
import { requireCanvasMenuRenderer, requireCanvasPopoverRenderer } from "../../platform/ui-host";
import type { BasicCanvasNodeData, CanvasAudioResult } from "../BasicCanvasNode";
import { CanvasCardComposer, CanvasCardComposerExpandButton } from "../CanvasCardComposer";
import { CanvasSelectionItem } from "../CanvasSelectionItem";
import type { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import styles from "./AudioCanvasNode.module.css";
import { audioModeLabel, audioPromptPlaceholder, formatAudioDuration } from "./audio-node-helpers";

const AUDIO_MODES: readonly LoomMediaAudioMode[] = ["music", "sfx", "speech"];

export interface AudioComposerPanelProps {
  item: BasicCanvasNodeData["node"];
  uiHost: CanvasUiHost | null;
  mode: LoomMediaAudioMode;
  onModeChange: (next: LoomMediaAudioMode) => void;
  selectedModel: string;
  onModelChange: (next: string) => void;
  visibleMusicModels: readonly CanvasMediaModel[];
  speech: LoomMediaSpeechCapability | undefined;
  selectedVoiceId: string;
  onVoiceChange: (next: string) => void;
  lengthSec: number;
  lengthOptions: readonly number[];
  onLengthChange: (next: number) => void;
  modeReady: boolean;
  busy: boolean;
  submitting: boolean;
  cancelling: boolean;
  activeTaskId: string | null;
  activeResult: CanvasAudioResult | undefined;
  statusText: string;
  hasPromptSource: boolean;
  isZh: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  openToolbarMenu: "" | "model" | "params" | "voice";
  setOpenToolbarMenu: (next: "" | "model" | "params" | "voice") => void;
  audioInlineEditor: ReturnType<typeof useInlineAttachmentEditor>;
  textByTokenId: ReadonlyMap<string, { name: string; path: string; linked: boolean }>;
  onGenerate: () => void;
  onCancelActiveTask: () => void;
}

export function AudioComposerPanel({
  item,
  uiHost,
  mode,
  onModeChange,
  selectedModel,
  onModelChange,
  visibleMusicModels,
  speech,
  selectedVoiceId,
  onVoiceChange,
  lengthSec,
  lengthOptions,
  onLengthChange,
  modeReady,
  busy,
  submitting,
  cancelling,
  activeTaskId,
  activeResult,
  statusText,
  hasPromptSource,
  isZh,
  expanded,
  onToggleExpand,
  openToolbarMenu,
  setOpenToolbarMenu,
  audioInlineEditor,
  textByTokenId,
  onGenerate,
  onCancelActiveTask,
}: AudioComposerPanelProps) {
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const renderPopover = requireCanvasPopoverRenderer(uiHost);
  const disabled = busy || submitting;

  const speechProviders: readonly LoomMediaSpeechProviderOption[] =
    speech?.availableProviders ?? [];
  const activeSpeechProvider =
    mode === "speech"
      ? selectedModel !== "auto"
        ? speechProviders.find((entry) => selectedModel === `speech:${entry.id}`)
        : speechProviders[0]
      : undefined;
  const activeMusicModel =
    mode !== "speech" && selectedModel !== "auto"
      ? visibleMusicModels.find((entry) => entry.id === selectedModel)
      : undefined;
  const voiceOptions = activeSpeechProvider?.voices ?? speech?.voices ?? [];
  const activeVoice = voiceOptions.find((voice) => voice.id === selectedVoiceId) ?? voiceOptions[0];

  const autoHint =
    mode === "speech"
      ? speech?.source === "dedicated_voice"
        ? isZh
          ? "专用语音"
          : "Voice"
        : speech?.source === "llm_fallback"
          ? isZh
            ? "大模型兜底"
            : "LLM"
          : undefined
      : visibleMusicModels[0]
        ? formatCleanModelLabel(visibleMusicModels[0].label)
        : undefined;

  const currentModelLabel =
    selectedModel === "auto"
      ? isZh
        ? "自动选路"
        : "Auto"
      : mode === "speech"
        ? activeSpeechProvider?.label || selectedModel.replace(/^speech:/, "")
        : activeMusicModel
          ? formatCleanModelLabel(activeMusicModel.label)
          : formatCleanModelLabel(selectedModel);

  const renderModelIcon = (modelId: string, provider: string | undefined, label: string) =>
    uiHost?.renderModelIcon?.({
      modelId,
      provider,
      label,
      kind: "music",
      className: "minimax-image-model-icon",
    }) ?? (
      <Cpu size={14} strokeWidth={1.75} className="minimax-image-model-icon" aria-hidden="true" />
    );

  const modelMenuItems = (() => {
    const items: Array<{
      id: string;
      value?: string;
      kind?: "item" | "separator";
      content?: React.ReactNode;
      disabled?: boolean;
    }> = [
      {
        id: "auto",
        value: "auto",
        content: (
          <>
            <Sparkles
              size={14}
              strokeWidth={1.75}
              className="minimax-image-model-icon"
              aria-hidden="true"
            />
            <span className="loom-model-menu-name">{isZh ? "自动选路" : "Auto"}</span>
            {autoHint ? <span className="loom-model-menu-channel">{autoHint}</span> : null}
          </>
        ),
      },
    ];

    if (mode === "speech") {
      if (speechProviders.length > 0) {
        items.push({ id: "sep-speech", kind: "separator" });
        for (const entry of speechProviders) {
          const channel =
            entry.source === "llm_fallback"
              ? isZh
                ? "大模型兜底"
                : "LLM"
              : isZh
                ? "专用语音"
                : "Voice";
          items.push({
            id: `speech:${entry.id}`,
            value: `speech:${entry.id}`,
            content: (
              <>
                {renderModelIcon(entry.model || entry.id, entry.id, entry.label)}
                <span className="loom-model-menu-name">{entry.label}</span>
                <span className="loom-model-menu-channel">{channel}</span>
              </>
            ),
          });
        }
      }
      return items;
    }

    if (visibleMusicModels.length > 0) {
      const cleanCounts = new Map<string, number>();
      for (const model of visibleMusicModels) {
        const clean = formatCleanModelLabel(model.label);
        cleanCounts.set(clean, (cleanCounts.get(clean) ?? 0) + 1);
      }
      items.push({ id: "sep-music", kind: "separator" });
      for (const model of visibleMusicModels) {
        const clean = formatCleanModelLabel(model.label);
        const channel =
          (cleanCounts.get(clean) ?? 0) > 1 ? extractModelLabelChannel(model.label) : undefined;
        items.push({
          id: model.id,
          value: model.id,
          content: (
            <>
              {renderModelIcon(model.id, model.provider, model.label)}
              <span className="loom-model-menu-name">{clean}</span>
              {channel ? <span className="loom-model-menu-channel">{channel}</span> : null}
            </>
          ),
        });
      }
    }
    return items;
  })();

  const unconfiguredMessage =
    mode === "speech"
      ? isZh
        ? "未检测到可用语音渠道。请在「设置 → 语音」绑定服务，或连接 OpenAI / OpenRouter / xAI 密钥。"
        : "No speech provider configured. Connect one in Settings → Voice or add an OpenAI, OpenRouter, or xAI key."
      : isZh
        ? "未检测到可用音乐/音效渠道。请在「模型设置 → 音乐」配置 API Key。"
        : "No music/SFX provider configured. Add an API key under Model Settings → Music.";

  return (
    <CanvasCardComposer
      ownerId={item.id}
      variant="audio"
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      hideFloatingExpand
      showAddButton={false}
      className="basic-output-composer image-asset-prompt-composer audio-node-composer"
      ariaLabel={isZh ? "音频生成" : "Audio generation"}
      dataActionUiId="audio-generation-composer"
      onSubmit={(event) => {
        event.preventDefault();
        onGenerate();
      }}
      topSlot={
        <>
          <div className="loom-card-composer-video-head nodrag nopan">
            <div
              className="loom-card-composer-mode-tabs"
              role="tablist"
              aria-label={isZh ? "音频模式" : "Audio mode"}
            >
              {AUDIO_MODES.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  role="tab"
                  className="loom-card-composer-mode-tab"
                  aria-selected={entry === mode}
                  data-testid={`audio-mode-${entry}`}
                  disabled={disabled}
                  onClick={() => onModeChange(entry)}
                >
                  {audioModeLabel(entry, isZh)}
                </button>
              ))}
            </div>
            <CanvasCardComposerExpandButton expanded={expanded} onClick={onToggleExpand} />
          </div>
          {!modeReady ? (
            <div className={styles.unconfiguredHint} role="status">
              <span>{unconfiguredMessage}</span>
            </div>
          ) : null}
        </>
      }
      editor={
        <RichInlineSurface
          editorRef={audioInlineEditor.editorRef}
          value={audioInlineEditor.richValue}
          tokens={audioInlineEditor.tokens}
          maxLength={7500}
          disabled={disabled}
          className="loom-card-composer-editor"
          ariaLabel={isZh ? "音频描述" : "Audio description"}
          placeholder={audioPromptPlaceholder(mode, isZh)}
          onChange={audioInlineEditor.handleEditorChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.closest("form")?.requestSubmit();
            }
          }}
          renderToken={(token, { focusCaret }) => {
            const source = textByTokenId.get(token.id);
            if (!source) return null;
            return (
              <RichInlinePillChip
                label={source.name}
                icon={
                  source.linked ? (
                    <Link2 size={13} strokeWidth={1.75} />
                  ) : (
                    <FileText size={13} strokeWidth={1.75} />
                  )
                }
                title={source.name}
                onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                removeLabel={`${isZh ? "移除" : "Remove"} ${source.name}`}
              />
            );
          }}
        />
      }
      toolbarLeft={
        <div className="loom-card-composer-video-controls">
          {renderMenu({
            open: openToolbarMenu === "model",
            onOpenChange: (next) => setOpenToolbarMenu(next ? "model" : ""),
            ariaLabel: isZh ? "音频模型" : "Audio model",
            side: "top",
            align: "start",
            selectedValue: selectedModel,
            onSelectedValueChange: onModelChange,
            contentClassName: "loom-model-menu",
            trigger: (
              <Button
                type="button"
                variant="ghost"
                className="minimax-image-chip is-video-model"
                data-testid="audio-model-trigger"
                disabled={disabled}
                aria-expanded={openToolbarMenu === "model"}
                title={
                  selectedModel === "auto"
                    ? isZh
                      ? "自动按优先级选择可用渠道"
                      : "Automatically routes to best available provider"
                    : currentModelLabel
                }
              >
                {selectedModel === "auto" ? (
                  <Sparkles
                    size={13.5}
                    strokeWidth={1.75}
                    className="minimax-image-model-icon"
                    aria-hidden="true"
                  />
                ) : (
                  renderModelIcon(
                    selectedModel,
                    mode === "speech" ? activeSpeechProvider?.id : activeMusicModel?.provider,
                    currentModelLabel,
                  )
                )}
                <span className="loom-model-chip-label">{currentModelLabel}</span>
              </Button>
            ),
            items: modelMenuItems,
          })}

          {mode !== "speech" ? (
            <>
              <span className="minimax-image-divider" aria-hidden="true" />
              {renderPopover({
                open: openToolbarMenu === "params",
                onOpenChange: (next) => setOpenToolbarMenu(next ? "params" : ""),
                contentClassName: "is-params-menu",
                ariaLabel: isZh ? "音频时长" : "Audio duration",
                side: "top",
                align: "start",
                trigger: (
                  <Button
                    type="button"
                    variant="ghost"
                    className="minimax-image-chip is-params"
                    data-testid="audio-length-trigger"
                    disabled={disabled}
                    aria-expanded={openToolbarMenu === "params"}
                  >
                    <Clock size={13.5} strokeWidth={1.75} aria-hidden="true" />
                    <span>{formatAudioDuration(lengthSec, isZh)}</span>
                  </Button>
                ),
                children: (
                  <section>
                    <strong>{isZh ? "时长" : "Duration"}</strong>
                    <div className="minimax-image-option-grid is-duration">
                      {lengthOptions.map((sec) => (
                        <CanvasSelectionItem
                          key={sec}
                          selected={lengthSec === sec}
                          onClick={() => {
                            onLengthChange(sec);
                            setOpenToolbarMenu("");
                          }}
                        >
                          {formatAudioDuration(sec, isZh)}
                        </CanvasSelectionItem>
                      ))}
                    </div>
                  </section>
                ),
              })}
            </>
          ) : voiceOptions.length > 0 ? (
            <>
              <span className="minimax-image-divider" aria-hidden="true" />
              {renderMenu({
                open: openToolbarMenu === "voice",
                onOpenChange: (next) => setOpenToolbarMenu(next ? "voice" : ""),
                ariaLabel: isZh ? "音色" : "Voice",
                side: "top",
                align: "start",
                selectedValue: activeVoice?.id ?? "",
                onSelectedValueChange: onVoiceChange,
                trigger: (
                  <Button
                    type="button"
                    variant="ghost"
                    className="minimax-image-chip is-params"
                    data-testid="audio-voice-trigger"
                    disabled={disabled}
                    aria-expanded={openToolbarMenu === "voice"}
                  >
                    <Mic size={13.5} strokeWidth={1.75} aria-hidden="true" />
                    <span>{activeVoice?.label ?? (isZh ? "音色" : "Voice")}</span>
                  </Button>
                ),
                items: voiceOptions.map((voice) => ({
                  id: voice.id,
                  value: voice.id,
                  content: (
                    <>
                      <span className="loom-model-menu-name">{voice.label}</span>
                      {voice.description ? (
                        <span className="loom-model-menu-channel">{voice.description}</span>
                      ) : null}
                    </>
                  ),
                })),
              })}
            </>
          ) : null}

          {disabled && activeTaskId ? (
            <Button
              type="button"
              variant="ghost"
              className="minimax-image-chip"
              data-testid="audio-cancel-btn"
              disabled={cancelling}
              onClick={onCancelActiveTask}
            >
              {cancelling ? (isZh ? "取消中…" : "Cancelling…") : isZh ? "取消生成" : "Cancel"}
            </Button>
          ) : null}
        </div>
      }
      charCount={audioInlineEditor.visibleCharCount}
      maxLength={7500}
      submitDisabled={disabled || !hasPromptSource || !modeReady}
      submitBusy={disabled}
      submitLabel={
        busy
          ? isZh
            ? "生成中"
            : "Generating"
          : submitting
            ? isZh
              ? "提交中"
              : "Submitting"
            : activeResult
              ? isZh
                ? "重新生成"
                : "Regenerate"
              : isZh
                ? "生成音频"
                : "Generate audio"
      }
      submitTitle={busy ? statusText : isZh ? "生成音频" : "Generate audio"}
      submitButtonClassName="minimax-image-submit"
    />
  );
}
