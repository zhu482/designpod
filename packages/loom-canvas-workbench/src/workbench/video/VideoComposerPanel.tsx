import {
  Button,
  extractModelLabelChannel,
  formatCleanModelLabel,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import { Cpu, FileText, ImagePlus, Link2, Music, Plus, Video as VideoIcon, X } from "lucide-react";
import { cr } from "../../locales/canvas-remainder";
import { vn } from "../../locales/video-node";
import { projectFileUrl } from "../../platform/api-base";
import type { CanvasUiHost } from "../../platform/ui-host";
import { requireCanvasMenuRenderer, requireCanvasPopoverRenderer } from "../../platform/ui-host";
import type { BasicCanvasNodeData, CanvasVideoResult } from "../BasicCanvasNode";
import { CanvasCardComposer } from "../CanvasCardComposer";
import { CanvasSelectionItem } from "../CanvasSelectionItem";
import type { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import { VideoCameraMoveControl } from "../VideoCameraMoveControl";
import styles from "../VideoCanvasNode.module.css";
import { VIDEO_FRAME_SIZES } from "../video-frame-size";
import type { EffectiveVideoMode, OmniMediaEntry, VideoModel } from "./video-node-helpers";
import { effectiveModeLabel, MAX_OMNI_IMAGES, providerLabel } from "./video-node-helpers";

export interface VideoComposerPanelProps {
  item: BasicCanvasNodeData["node"];
  onPatch: BasicCanvasNodeData["onPatch"];
  uiHost: CanvasUiHost | null;
  isZh: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  disabled: boolean;
  busy: boolean;
  submitting: boolean;
  cancelling: boolean;
  activeTaskId: string | null;
  activeResult: CanvasVideoResult | undefined;
  statusText: string;
  hasPromptSource: boolean;
  supportsCurrentMode: boolean;
  selectedProviderReady: boolean;
  effectiveMode: EffectiveVideoMode;
  selectedModel: VideoModel;
  upgradeModel: VideoModel | undefined;
  visibleModels: readonly VideoModel[];
  providers: readonly { id: string; label?: string }[] | undefined;
  aspectOptions: readonly string[];
  resolutionOptions: readonly string[];
  lengthOptions: readonly number[];
  effectiveAspect: string;
  effectiveResolution: string;
  generationLength: number;
  supportsAudio: boolean;
  generateAudio: boolean;
  openToolbarMenu: "" | "add" | "model" | "params";
  setOpenToolbarMenu: (next: "" | "add" | "model" | "params") => void;
  urlPopoverOpen: boolean;
  setUrlPopoverOpen: (open: boolean) => void;
  urlDraftKind: "video" | "audio";
  setUrlDraftKind: (kind: "video" | "audio") => void;
  urlDraftValue: string;
  setUrlDraftValue: (val: string) => void;
  urlDraftError: string;
  setUrlDraftError: (val: string) => void;
  onAddOmniMediaUrl: () => void;
  onOpenPicker: () => void;
  setNote: (val: string) => void;
  onGenerate: () => void;
  onCancelActiveTask: () => void;
  videoInlineEditor: ReturnType<typeof useInlineAttachmentEditor>;
  textSources: ReadonlyArray<{ name: string; path: string }>;
  omniImages: ReadonlyArray<{ name?: string; path: string }>;
  linkedPathSet: ReadonlySet<string>;
  imageByTokenId: ReadonlyMap<string, { name?: string; path: string }>;
  inlineImageOrder: ReadonlyMap<string, number>;
  mediaByTokenId: ReadonlyMap<string, { entry: OmniMediaEntry; tag: string; shortLabel: string }>;
  textByTokenId: ReadonlyMap<string, { name: string; path: string }>;
  draggingImagePath: string | null;
  setDraggingImagePath: (path: string | null) => void;
  dropImagePath: string | null;
  setDropImagePath: (path: string | null) => void;
  onSwapInlineImages: (fromPath: string, toPath: string) => void;
}

export function VideoComposerPanel({
  item,
  onPatch,
  uiHost,
  isZh,
  expanded,
  onToggleExpand,
  disabled,
  busy,
  submitting,
  cancelling,
  activeTaskId,
  activeResult,
  statusText,
  hasPromptSource,
  supportsCurrentMode,
  selectedProviderReady,
  effectiveMode,
  selectedModel,
  upgradeModel,
  visibleModels,
  providers,
  aspectOptions,
  resolutionOptions,
  lengthOptions,
  effectiveAspect,
  effectiveResolution,
  generationLength,
  supportsAudio,
  generateAudio,
  openToolbarMenu,
  setOpenToolbarMenu,
  urlPopoverOpen,
  setUrlPopoverOpen,
  urlDraftKind,
  setUrlDraftKind,
  urlDraftValue,
  setUrlDraftValue,
  urlDraftError,
  setUrlDraftError,
  onAddOmniMediaUrl,
  onOpenPicker,
  setNote,
  onGenerate,
  onCancelActiveTask,
  videoInlineEditor,
  textSources,
  omniImages,
  linkedPathSet,
  imageByTokenId,
  inlineImageOrder,
  mediaByTokenId,
  textByTokenId,
  draggingImagePath,
  setDraggingImagePath,
  dropImagePath,
  setDropImagePath,
  onSwapInlineImages,
}: VideoComposerPanelProps) {
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const renderPopover = requireCanvasPopoverRenderer(uiHost);

  return (
    <CanvasCardComposer
      ownerId={item.id}
      variant="video"
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      className="basic-output-composer image-asset-prompt-composer video-node-composer"
      dataActionUiId="video-generation-composer"
      onSubmit={(event) => {
        event.preventDefault();
        onGenerate();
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
                    aria-pressed={urlDraftKind === "video"}
                    onClick={() => setUrlDraftKind("video")}
                  >
                    {vn().ui.omniUrlVideo}
                  </button>
                  <button
                    type="button"
                    className={styles.omniUrlTypeBtn}
                    aria-pressed={urlDraftKind === "audio"}
                    onClick={() => setUrlDraftKind("audio")}
                  >
                    {vn().ui.omniUrlAudio}
                  </button>
                </div>
                <input
                  className={styles.omniUrlInput}
                  type="url"
                  placeholder={vn().ui.omniUrlPlaceholder}
                  value={urlDraftValue}
                  onChange={(event) => {
                    setUrlDraftValue(event.target.value);
                    if (urlDraftError) setUrlDraftError("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      onAddOmniMediaUrl();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setUrlPopoverOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.omniUrlActionBtn}
                  onClick={onAddOmniMediaUrl}
                >
                  {vn().ui.omniUrlConfirm}
                </button>
                <button
                  type="button"
                  className={styles.omniUrlCloseBtn}
                  aria-label={vn().ui.closePreview}
                  onClick={() => {
                    setUrlPopoverOpen(false);
                    setUrlDraftError("");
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
                  {effectiveMode === "omni"
                    ? vn().hints.multiRefNeedsModel(formatCleanModelLabel(selectedModel.label))
                    : vn().errors.modeUnsupported(
                        formatCleanModelLabel(selectedModel.label),
                        effectiveModeLabel(effectiveMode),
                      )}
                </span>
                {upgradeModel && (
                  <div className={styles.modelSwitchActions}>
                    <button
                      type="button"
                      className={styles.modelSwitchBtn}
                      onClick={() => {
                        setNote("");
                        onPatch(item.id, { videoModel: upgradeModel.id });
                      }}
                    >
                      {effectiveMode === "firstlast"
                        ? vn().hints.switchToFirstLast(formatCleanModelLabel(upgradeModel.label))
                        : isZh
                          ? `切换至 ${formatCleanModelLabel(upgradeModel.label)}`
                          : `Switch to ${formatCleanModelLabel(upgradeModel.label)}`}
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
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.closest("form")?.requestSubmit();
            }
          }}
          renderToken={(token, { focusCaret }) => {
            const img = imageByTokenId.get(token.id);
            if (img) {
              const idx = inlineImageOrder.get(token.id);
              const canRemove =
                !disabled && (Boolean(item.storyboardVideoFrames) || !linkedPathSet.has(img.path));
              const draggable = !disabled && omniImages.length > 1;
              return (
                <RichInlineImageChip
                  src={projectFileUrl(img.path)}
                  alt={img.name || img.path}
                  badge={idx ? `${vn().labels.imageRefPrefix}${idx}` : undefined}
                  title={
                    draggable
                      ? `${img.name || img.path} · ${cr().dragToReorderInput}`
                      : img.name || img.path
                  }
                  draggable={draggable}
                  dropTarget={dropImagePath === img.path && draggingImagePath !== img.path}
                  onDragStart={() => setDraggingImagePath(img.path)}
                  onDragOver={(event) => {
                    if (!draggingImagePath || draggingImagePath === img.path) return;
                    event.preventDefault();
                    setDropImagePath(img.path);
                  }}
                  onDragLeave={() => {
                    if (dropImagePath === img.path) setDropImagePath(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggingImagePath && draggingImagePath !== img.path) {
                      onSwapInlineImages(draggingImagePath, img.path);
                    }
                    setDraggingImagePath(null);
                    setDropImagePath(null);
                  }}
                  onDragEnd={() => {
                    setDraggingImagePath(null);
                    setDropImagePath(null);
                  }}
                  onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                  onRemove={
                    canRemove ? () => videoInlineEditor.removeItemById(token.id) : undefined
                  }
                  removeLabel={`${vn().ui.removeAsset} ${img.name || ""}`.trim()}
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
                    mediaMeta.entry.kind === "video" ? (
                      <VideoIcon size={13} strokeWidth={1.75} />
                    ) : (
                      <Music size={13} strokeWidth={1.75} />
                    )
                  }
                  onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                  onRemove={
                    !disabled && !mediaMeta.entry.linked
                      ? () => videoInlineEditor.removeItemById(token.id)
                      : undefined
                  }
                  title={
                    mediaMeta.entry.linked
                      ? `${mediaMeta.shortLabel} · ${cr().linkedChipLockedHint}`
                      : mediaMeta.shortLabel
                  }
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
                  onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                />
              );
            }
            return null;
          }}
        />
      }
      addControl={renderMenu({
        open: openToolbarMenu === "add",
        onOpenChange: (next) => {
          if (next) videoInlineEditor.captureSelection();
          setOpenToolbarMenu(next ? "add" : "");
        },
        ariaLabel: vn().ui.addReferenceAssets,
        side: "top",
        align: "start",
        trigger: (
          <button
            type="button"
            className="loom-card-composer-add"
            aria-label={vn().ui.addReferenceAssets}
            title={vn().ui.addReferenceAssets}
            aria-expanded={openToolbarMenu === "add"}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={() => videoInlineEditor.captureSelection()}
          >
            <Plus size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        ),
        items: [
          {
            id: "add-image",
            disabled: omniImages.length >= MAX_OMNI_IMAGES,
            content: (
              <>
                <ImagePlus size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{vn().ui.addImageAsset}</span>
              </>
            ),
            onSelect: () => {
              setOpenToolbarMenu("");
              onOpenPicker();
            },
          },
          {
            id: "add-media-url",
            content: (
              <>
                <Link2 size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{vn().ui.addMediaUrl}</span>
              </>
            ),
            onSelect: () => {
              setOpenToolbarMenu("");
              setUrlPopoverOpen(true);
              setUrlDraftError("");
            },
          },
        ],
      })}
      toolbarLeft={
        <div className="loom-card-composer-video-controls">
          {renderMenu({
            open: openToolbarMenu === "model",
            onOpenChange: (next) => setOpenToolbarMenu(next ? "model" : ""),
            contentClassName: "is-model-menu",
            ariaLabel: vn().labels.videoModel,
            label: vn().labels.videoModel,
            side: "top",
            align: "start",
            selectedValue: selectedModel.id,
            onSelectedValueChange: (nextModel) => {
              setNote("");
              onPatch(item.id, { videoModel: nextModel });
            },
            trigger: (
              <Button
                type="button"
                variant="ghost"
                className="minimax-image-chip is-video-model"
                disabled={disabled}
                aria-expanded={openToolbarMenu === "model"}
                title={`${selectedModel.hint ?? selectedModel.label} · ${providerLabel(providers, selectedModel)}`}
              >
                {uiHost?.renderModelIcon?.({
                  modelId: selectedModel.id,
                  provider: selectedModel.provider,
                  label: selectedModel.label,
                  kind: "video",
                  className: "minimax-image-model-icon",
                }) ?? (
                  <Cpu
                    size={14}
                    strokeWidth={1.75}
                    className="minimax-image-model-icon"
                    aria-hidden="true"
                  />
                )}
                <span className="loom-model-chip-label">
                  {formatCleanModelLabel(selectedModel.label)}
                </span>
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
                  kind: "video",
                  className: "minimax-image-model-icon",
                }) ?? (
                  <Cpu
                    size={14}
                    strokeWidth={1.75}
                    className="minimax-image-model-icon"
                    aria-hidden="true"
                  />
                );
              return [
                ...(!visibleModels.some((model) => model.id === selectedModel.id)
                  ? [
                      {
                        id: selectedModel.id,
                        value: selectedModel.id,
                        disabled: true,
                        content: (
                          <>
                            {renderIcon(selectedModel)}
                            <span className="loom-model-menu-name">
                              {formatCleanModelLabel(selectedModel.label)}
                              {vn().ui.unavailable}
                            </span>
                          </>
                        ),
                      },
                    ]
                  : []),
                ...visibleModels.map((model) => {
                  const clean = formatCleanModelLabel(model.label);
                  const channel =
                    (cleanCounts.get(clean) ?? 0) > 1
                      ? extractModelLabelChannel(model.label)
                      : undefined;
                  return {
                    id: model.id,
                    value: model.id,
                    content: (
                      <>
                        {renderIcon(model)}
                        <span className="loom-model-menu-name">{clean}</span>
                        {channel ? (
                          <span className="loom-model-menu-channel">{channel}</span>
                        ) : null}
                      </>
                    ),
                  };
                }),
              ];
            })(),
          })}
          <VideoCameraMoveControl
            value={item.videoCameraMove}
            disabled={disabled}
            onChange={(videoCameraMove) => onPatch(item.id, { videoCameraMove })}
          />
          <span className="minimax-image-divider" aria-hidden="true" />
          {renderPopover({
            open: openToolbarMenu === "params",
            onOpenChange: (next) => setOpenToolbarMenu(next ? "params" : ""),
            contentClassName: "is-params-menu",
            ariaLabel: vn().ui.videoParams,
            side: "top",
            align: "end",
            trigger: (
              <Button
                type="button"
                variant="ghost"
                className="minimax-image-chip is-params"
                disabled={disabled}
                aria-expanded={openToolbarMenu === "params"}
                title={
                  item.videoLength !== undefined && generationLength !== item.videoLength
                    ? vn().ui.lengthMismatch(item.videoLength, generationLength)
                    : vn().ui.videoParams
                }
              >
                <span
                  className="minimax-ratio-icon"
                  aria-hidden="true"
                  style={{ aspectRatio: effectiveAspect.replace(":", " / "), width: "auto" }}
                />
                <span>
                  {effectiveAspect} · {effectiveResolution} · {generationLength}
                  {vn().labels.seconds}
                  {supportsAudio
                    ? generateAudio
                      ? isZh
                        ? " · 有声"
                        : " · Audio"
                      : isZh
                        ? " · 静音"
                        : " · Muted"
                    : ""}
                </span>
              </Button>
            ),
            children: (
              <>
                <section>
                  <strong>{vn().ui.aspect}</strong>
                  <div className="minimax-image-option-grid is-ratio">
                    {aspectOptions.map((aspect) => (
                      <CanvasSelectionItem
                        key={aspect}
                        selected={effectiveAspect === aspect}
                        onClick={() =>
                          onPatch(item.id, {
                            videoAspect: aspect,
                            ...(VIDEO_FRAME_SIZES[aspect] ?? {}),
                          })
                        }
                      >
                        {aspect}
                      </CanvasSelectionItem>
                    ))}
                  </div>
                </section>
                <section>
                  <strong>{vn().ui.resolution}</strong>
                  <div className="minimax-image-option-grid">
                    {resolutionOptions.map((res) => (
                      <CanvasSelectionItem
                        key={res}
                        selected={effectiveResolution === res}
                        onClick={() => onPatch(item.id, { videoResolution: res })}
                      >
                        {res}
                      </CanvasSelectionItem>
                    ))}
                  </div>
                </section>
                <section>
                  <strong>{vn().ui.duration}</strong>
                  <div className="minimax-image-option-grid is-duration">
                    {lengthOptions.map((length) => (
                      <CanvasSelectionItem
                        key={length}
                        selected={generationLength === length}
                        onClick={() => onPatch(item.id, { videoLength: length })}
                      >
                        {length} {vn().labels.seconds}
                      </CanvasSelectionItem>
                    ))}
                  </div>
                </section>
                {supportsAudio ? (
                  <section>
                    <strong>{isZh ? "原生音频" : "Native Audio"}</strong>
                    <div className="minimax-image-option-grid">
                      <CanvasSelectionItem
                        selected={generateAudio}
                        onClick={() => onPatch(item.id, { videoGenerateAudio: true })}
                      >
                        {isZh ? "开启" : "On"}
                      </CanvasSelectionItem>
                      <CanvasSelectionItem
                        selected={!generateAudio}
                        onClick={() => onPatch(item.id, { videoGenerateAudio: false })}
                      >
                        {isZh ? "关闭" : "Off"}
                      </CanvasSelectionItem>
                    </div>
                  </section>
                ) : null}
              </>
            ),
          })}
          {(busy || submitting) && activeTaskId ? (
            <Button
              type="button"
              variant="ghost"
              className="minimax-image-chip"
              disabled={cancelling}
              onClick={onCancelActiveTask}
            >
              {cancelling ? (isZh ? "取消中…" : "Cancelling…") : isZh ? "取消生成" : "Cancel"}
            </Button>
          ) : null}
        </div>
      }
      charCount={videoInlineEditor.visibleCharCount}
      maxLength={7500}
      submitDisabled={
        disabled || !hasPromptSource || !supportsCurrentMode || !selectedProviderReady
      }
      submitBusy={busy || submitting}
      submitLabel={
        busy
          ? vn().status.generatingShort
          : submitting
            ? vn().status.submittingShort
            : activeResult
              ? vn().status.generateAgain
              : vn().labels.generateVideo
      }
      submitTitle={busy ? statusText : vn().labels.generateVideo}
      submitButtonClassName="minimax-image-submit video-node-generate-button"
    />
  );
}
