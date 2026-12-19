"use client";

import {
  RichInlineImageChip,
  RichInlinePillChip,
  RichInlineSurface,
} from "@designpod/canvas-components";
import { FileText, Link2, Palette } from "lucide-react";
import React from "react";
import { bn } from "../../locales/basic-node";
import { cr } from "../../locales/canvas-remainder";
import { projectFileUrl } from "../../platform/api-base";
import { useCanvasUiHost } from "../../platform/ui-host";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { CanvasCardComposer } from "../CanvasCardComposer";
import type { CanvasLinkedAttachment } from "../canvas-linked-attachments";
import { TextGenerationOptionControls } from "../TextGenerationOptionControls";
import type { useInlineAttachmentEditor } from "../useInlineCanvasTokens";

export interface TextCardComposerProps {
  readonly item: CanvasBasicNode;
  readonly isZh: boolean;
  readonly running: boolean;
  readonly hasInstruction: boolean;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onSubmit: () => void;
  readonly onPatchOptions: (textOptions: NonNullable<CanvasBasicNode["textOptions"]>) => void;
  readonly inlineEditor: ReturnType<typeof useInlineAttachmentEditor>;
  readonly linkedAttachments: readonly CanvasLinkedAttachment[];
  readonly attachmentByTokenId: ReadonlyMap<string, CanvasLinkedAttachment>;
  readonly inlineImageOrder: ReadonlyMap<string, number>;
  readonly onSwapAttachments: (fromPath: string, toPath: string) => void;
}

export function TextCardComposer({
  item,
  isZh,
  running,
  hasInstruction,
  expanded,
  onToggleExpand,
  onSubmit,
  onPatchOptions,
  inlineEditor,
  linkedAttachments,
  attachmentByTokenId,
  inlineImageOrder,
  onSwapAttachments,
}: TextCardComposerProps) {
  const uiHost = useCanvasUiHost();
  const [draggingAttachmentPath, setDraggingAttachmentPath] = React.useState<string | null>(null);
  const [dropAttachmentPath, setDropAttachmentPath] = React.useState<string | null>(null);

  return (
    <CanvasCardComposer
      ownerId={item.id}
      variant="text"
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      className="basic-output-composer basic-text-composer"
      ariaLabel={bn().panels.textGenerationPanel}
      dataActionUiId="text-generation-composer"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      editor={
        <RichInlineSurface
          editorRef={inlineEditor.editorRef}
          value={inlineEditor.richValue}
          tokens={inlineEditor.tokens}
          maxLength={7500}
          disabled={running}
          className="loom-card-composer-editor"
          ariaLabel={bn().panels.textPrompt}
          placeholder={bn().panels.textPromptPlaceholder}
          onChange={inlineEditor.handleEditorChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onSubmit();
            }
          }}
          renderToken={(token, { focusCaret }) => {
            const attachment = attachmentByTokenId.get(token.id);
            if (!attachment) return null;
            const isLinkedEdge = Boolean(attachment.sourceNodeId);
            const canRemove = !running && !isLinkedEdge;
            if (attachment.mimeType.startsWith("image/")) {
              const idx = inlineImageOrder.get(token.id);
              const draggable = linkedAttachments.length > 1 && !running;
              const chipTitle = [
                attachment.name,
                isLinkedEdge ? cr().linkedChipLockedHint : "",
                draggable ? cr().dragToReorderInput : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <RichInlineImageChip
                  src={projectFileUrl(attachment.path)}
                  alt={attachment.name}
                  badge={idx ? (isZh ? `图${idx}` : `Image${idx}`) : undefined}
                  title={chipTitle}
                  draggable={draggable}
                  dropTarget={
                    dropAttachmentPath === attachment.path &&
                    draggingAttachmentPath !== attachment.path
                  }
                  onDragStart={() => setDraggingAttachmentPath(attachment.path)}
                  onDragOver={(event) => {
                    if (!draggingAttachmentPath || draggingAttachmentPath === attachment.path) {
                      return;
                    }
                    event.preventDefault();
                    setDropAttachmentPath(attachment.path);
                  }}
                  onDragLeave={() => {
                    if (dropAttachmentPath === attachment.path) setDropAttachmentPath(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggingAttachmentPath && draggingAttachmentPath !== attachment.path) {
                      onSwapAttachments(draggingAttachmentPath, attachment.path);
                    }
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onDragEnd={() => {
                    setDraggingAttachmentPath(null);
                    setDropAttachmentPath(null);
                  }}
                  onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                  onRemove={canRemove ? () => inlineEditor.removeItemById(token.id) : undefined}
                  removeLabel={bn().actions.removeReference(attachment.name)}
                />
              );
            }
            const isDesignSystem = /-DESIGN\.md$/i.test(attachment.path);
            return (
              <RichInlinePillChip
                label={attachment.name}
                icon={
                  isDesignSystem ? (
                    <Palette size={13} strokeWidth={1.75} />
                  ) : isLinkedEdge ? (
                    <Link2 size={13} strokeWidth={1.75} />
                  ) : (
                    <FileText size={13} strokeWidth={1.75} />
                  )
                }
                title={
                  isLinkedEdge
                    ? `${attachment.name} · ${cr().linkedChipLockedHint}`
                    : attachment.name
                }
                onFocusEdge={(side) => focusCaret(side === "before" ? token.start : token.end)}
                onRemove={canRemove ? () => inlineEditor.removeItemById(token.id) : undefined}
                removeLabel={bn().actions.removeReference(attachment.name)}
              />
            );
          }}
        />
      }
      showAddButton
      addLabel={bn().actions.addReference}
      addDisabled={!uiHost?.selectTextReference || running}
      onAddPointerDown={() => inlineEditor.captureSelection()}
      onAdd={() => uiHost?.selectTextReference?.(item.id)}
      toolbarLeft={
        <TextGenerationOptionControls value={item.textOptions || {}} onChange={onPatchOptions} />
      }
      charCount={inlineEditor.visibleCharCount}
      maxLength={7500}
      submitDisabled={running || !hasInstruction}
      submitBusy={running}
      submitLabel={running ? bn().status.generating : bn().actions.generateText}
      submitButtonClassName="minimax-image-submit basic-output-submit"
    />
  );
}
