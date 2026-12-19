"use client";
import {
  Button,
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import { FileText, Link2, Palette } from "lucide-react";
import React from "react";
import { cr } from "../../locales/canvas-remainder";
import { projectFileUrl } from "../../platform/api-base";
import { useCanvasLocale } from "../../platform/canvas-locale";
import { requireCanvasMenuRenderer, useCanvasUiHost } from "../../platform/ui-host";
import { Icon } from "../../ui/Icon";
import { CanvasCardComposer } from "../CanvasCardComposer";
import { openCanvasProjectAssets } from "../CanvasComposerChrome";
import { CanvasNodeStarter } from "../CanvasNodeStarter";
import type { CanvasLinkedAttachment } from "../canvas-linked-attachments";
import { reorderAttachmentPaths } from "../canvas-linked-attachments";
import type { StoryboardGenerationType } from "../storyboard-card";
import type { InlineCanvasAttachmentItem } from "../useInlineCanvasTokens";
import { useInlineAttachmentEditor } from "../useInlineCanvasTokens";
import { useStoryboardCopy } from "./storyboard-node-helpers";

export function StoryboardEntryBody({
  onChooseEdit,
  onChooseGenerate,
}: {
  onChooseEdit: () => void;
  onChooseGenerate: () => void;
}) {
  const isZh = useCanvasLocale() === "zh-CN";
  const sb = useStoryboardCopy();
  return (
    <CanvasNodeStarter
      icon="storyboard"
      title={isZh ? "空白镜头脚本" : "Blank storyboard"}
      subtitle={
        isZh ? "双击自由编写，或在下方输入生成" : "Double-click to write, or generate below"
      }
      actionsLabel={isZh ? "快捷指令" : "Quick actions"}
      onHeaderDoubleClick={(event) => {
        event.stopPropagation();
        onChooseEdit();
      }}
      actions={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onChooseGenerate();
            }}
          >
            <Icon name="sparkle" size={16} />
            <span>{sb.type.fromText}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={(event) => {
              event.stopPropagation();
              onChooseEdit();
            }}
          >
            <Icon name="edit" size={16} />
            <span>{sb.type.freeEdit}</span>
          </Button>
        </>
      }
    />
  );
}

export function StoryboardGenerationComposer({
  generationType,
  generation,
  linkedAttachments,
  versions,
  onGenerationTypeChange,
  onGenerate,
  onPromptChange,
  onRemoveReference: _onRemoveReference,
  onRemoveLocalAttachment,
  onReorderReferences,
  ownerId,
  prompt,
}: {
  generationType: StoryboardGenerationType;
  generation?: { status: "running" | "succeeded" | "failed" | "canceled"; error?: string };
  linkedAttachments: readonly CanvasLinkedAttachment[];
  versions?: React.ReactNode;
  onGenerationTypeChange: (value: StoryboardGenerationType) => void;
  onGenerate: (latestPrompt?: string) => void;
  onPromptChange: (value: string) => void;
  onRemoveReference?: (targetId: string, sourceId: string) => void;
  onRemoveLocalAttachment?: (path: string) => void;
  onReorderReferences?: (nextOrder: string[]) => void;
  ownerId: string;
  prompt: string;
}) {
  const sb = useStoryboardCopy();
  const [expanded, setExpanded] = React.useState(false);
  const [typeMenuOpen, setTypeMenuOpen] = React.useState(false);
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);
  const uiHost = useCanvasUiHost();
  const renderMenu = requireCanvasMenuRenderer(uiHost);
  const linkedSources = React.useMemo(
    () => linkedAttachments.filter((attachment) => !attachment.validationError),
    [linkedAttachments],
  );
  const running = generation?.status === "running";
  const canGenerate = !running && Boolean(linkedSources.length || prompt.trim());

  const sourceByTokenId = React.useMemo(() => {
    const map = new Map<string, CanvasLinkedAttachment>();
    for (const source of linkedSources) {
      map.set(`att:${source.sourceNodeId ? "link" : "local"}:${source.path}`, source);
    }
    return map;
  }, [linkedSources]);

  const inlineItems = React.useMemo<InlineCanvasAttachmentItem[]>(
    () =>
      linkedSources.map((source) => ({
        id: `att:${source.sourceNodeId ? "link" : "local"}:${source.path}`,
        kind: source.mimeType.startsWith("image/") ? "image" : "pill",
        locked: Boolean(source.sourceNodeId),
      })),
    [linkedSources],
  );

  const handleRemoveInlineItem = React.useCallback(
    (tokenId: string) => {
      const target = sourceByTokenId.get(tokenId);
      if (!target || target.sourceNodeId) return;
      onRemoveLocalAttachment?.(target.path);
    },
    [onRemoveLocalAttachment, sourceByTokenId],
  );

  const isZh = useCanvasLocale() === "zh-CN";
  const storyboardInlineEditor = useInlineAttachmentEditor({
    ownerKey: ownerId,
    externalText: prompt,
    items: inlineItems,
    onTextChange: onPromptChange,
    onRemoveItem: handleRemoveInlineItem,
    indexPrefix: isZh ? "图" : "Image",
    commitDebounceMs: 160,
  });

  const inlineImageOrder = React.useMemo(() => {
    const order = new Map<string, number>();
    let n = 0;
    for (const tok of storyboardInlineEditor.tokens) {
      if (tok.kind === "image") {
        n += 1;
        order.set(tok.id, n);
      }
    }
    return order;
  }, [storyboardInlineEditor.tokens]);

  const handleSwapAttachments = React.useCallback(
    (fromPath: string, toPath: string) => {
      if (fromPath === toPath) return;
      const fromSource = linkedSources.find((entry) => entry.path === fromPath);
      const toSource = linkedSources.find((entry) => entry.path === toPath);
      if (fromSource && toSource) {
        storyboardInlineEditor.swapTokenIds(
          `att:${fromSource.sourceNodeId ? "link" : "local"}:${fromSource.path}`,
          `att:${toSource.sourceNodeId ? "link" : "local"}:${toSource.path}`,
        );
      }
      const nextOrder = reorderAttachmentPaths(
        linkedSources.map((entry) => entry.path),
        fromPath,
        toPath,
      );
      onReorderReferences?.(nextOrder);
    },
    [linkedSources, onReorderReferences, storyboardInlineEditor],
  );

  return (
    <CanvasCardComposer
      ownerId={ownerId}
      variant="web"
      expanded={expanded}
      onToggleExpand={() => setExpanded((current) => !current)}
      className="basic-output-composer storyboard-output-composer"
      ariaLabel={sb.panel.scriptPanel}
      dataActionUiId="storyboard-generation-composer"
      onSubmit={(event) => {
        event.preventDefault();
        const latest = storyboardInlineEditor.flushPendingTextChange();
        if (!running && (linkedSources.length || latest.trim())) onGenerate(latest);
      }}
      topSlot={versions}
      editor={
        <RichInlineSurface
          editorRef={storyboardInlineEditor.editorRef}
          value={storyboardInlineEditor.richValue}
          tokens={storyboardInlineEditor.tokens}
          maxLength={7500}
          disabled={running}
          className="loom-card-composer-editor"
          ariaLabel={sb.panel.extraInfo}
          placeholder={sb.panel.extraPlaceholder}
          onChange={storyboardInlineEditor.handleEditorChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              const latest = storyboardInlineEditor.flushPendingTextChange();
              if (!running && (linkedSources.length || latest.trim())) onGenerate(latest);
            }
          }}
          renderToken={(token, { focusCaret }) => {
            const source = sourceByTokenId.get(token.id);
            if (!source) return null;
            const isLinkedEdge = Boolean(source.sourceNodeId);
            const canRemove = !running && !isLinkedEdge;
            if (source.mimeType.startsWith("image/")) {
              const idx = inlineImageOrder.get(token.id);
              const draggable = linkedSources.length > 1 && !running;
              const chipTitle = [
                source.name,
                isLinkedEdge ? cr().linkedChipLockedHint : "",
                draggable ? cr().dragToReorderInput : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <RichInlineImageChip
                  src={projectFileUrl(source.path)}
                  alt={source.name}
                  badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                  title={chipTitle}
                  draggable={draggable}
                  dropTarget={
                    dropAttachmentPath === source.path && draggingAttachmentPath !== source.path
                  }
                  onDragStart={() => setDraggingAttachmentPath(source.path)}
                  onDragOver={(event) => {
                    if (!draggingAttachmentPath || draggingAttachmentPath === source.path) return;
                    event.preventDefault();
                    setDropAttachmentPath(source.path);
                  }}
                  onDragLeave={() => {
                    if (dropAttachmentPath === source.path) setDropAttachmentPath(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggingAttachmentPath && draggingAttachmentPath !== source.path) {
                      handleSwapAttachments(draggingAttachmentPath, source.path);
                    }
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onDragEnd={() => {
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                  onRemove={
                    canRemove ? () => storyboardInlineEditor.removeItemById(token.id) : undefined
                  }
                  removeLabel={source.name}
                />
              );
            }
            const isDesignSystem = /-DESIGN\.md$/i.test(source.path);
            return (
              <RichInlinePillChip
                label={source.name}
                icon={
                  isDesignSystem ? (
                    <Palette size={13} strokeWidth={1.75} />
                  ) : isLinkedEdge ? (
                    <Link2 size={13} strokeWidth={1.75} />
                  ) : (
                    <FileText size={13} strokeWidth={1.75} />
                  )
                }
                title={isLinkedEdge ? `${source.name} · ${cr().linkedChipLockedHint}` : source.name}
                onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                onRemove={
                  canRemove ? () => storyboardInlineEditor.removeItemById(token.id) : undefined
                }
                removeLabel={source.name}
              />
            );
          }}
        />
      }
      showAddButton
      addLabel={sb.panel.addReference}
      addDisabled={running}
      onAddPointerDown={() => storyboardInlineEditor.captureSelection()}
      onAdd={() => {
        if (uiHost?.selectTextReference) {
          uiHost.selectTextReference(ownerId);
        } else {
          openCanvasProjectAssets();
        }
      }}
      toolbarLeft={
        <div className="basic-output-options">
          {renderMenu({
            open: typeMenuOpen,
            onOpenChange: setTypeMenuOpen,
            contentClassName: "basic-output-option-menu storyboard-type-menu",
            ariaLabel: sb.panel.pickType,
            label: sb.panel.type,
            side: "top",
            align: "start",
            selectedValue: generationType,
            onSelectedValueChange: (value) =>
              onGenerationTypeChange(value as StoryboardGenerationType),
            trigger: (
              <Button
                type="button"
                variant="ghost"
                className="minimax-image-chip basic-output-option-chip storyboard-type-trigger nodrag nopan"
                aria-label={sb.panel.pickTypeAria(
                  generationType === "short-drama" ? sb.type.shortDrama : sb.type.general,
                )}
                aria-expanded={typeMenuOpen}
              >
                <Icon name="tag" />
                <span>
                  {generationType === "short-drama" ? sb.type.shortDrama : sb.type.general}
                </span>
              </Button>
            ),
            items: [
              {
                id: "general",
                value: "general",
                content: (
                  <>
                    <Icon name="storyboard" />
                    <span>{sb.type.general}</span>
                  </>
                ),
              },
              {
                id: "short-drama",
                value: "short-drama",
                content: (
                  <>
                    <Icon name="video" />
                    <span>{sb.type.shortDrama}</span>
                  </>
                ),
              },
            ],
          })}
        </div>
      }
      charCount={storyboardInlineEditor.visibleCharCount}
      maxLength={7500}
      submitDisabled={!canGenerate}
      submitBusy={running}
      submitLabel={running ? sb.panel.generatingScript : sb.panel.generateScript}
      submitButtonClassName="minimax-image-submit basic-output-submit"
    />
  );
}
