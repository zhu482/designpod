"use client";

import { Maximize2 } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { bn } from "../../locales/basic-node";
import { useCanvasUiHost } from "../../platform/ui-host";
import type { CanvasBasicNode } from "../BasicCanvasNode";
import { CanvasTextToolbar } from "../CanvasTextToolbar";
import textToolbarStyles from "../CanvasTextToolbar.module.css";
import { CompositionSafeTextarea } from "../CompositionSafeField";
import { CANVAS_INPUT_SELECTOR, releaseCanvasInputFocus } from "../canvas-interaction";
import { TextCardSharedActions } from "./TextCardActions";

export interface TextCardInlineEditorProps {
  readonly item: CanvasBasicNode;
  readonly isZh: boolean;
  readonly isEmpty: boolean;
  readonly selected: boolean;
  readonly showFormatToolbar: boolean;
  readonly toolbarContainer: HTMLElement | null;
  readonly editorRef: React.RefObject<HTMLDivElement | null>;
  readonly contextActions: React.ReactNode;
  readonly onSelect: () => void;
  readonly onFocusChange: (focused: boolean) => void;
  readonly onExitEditing: () => void;
  readonly onChangeText: (text: string) => void;
  readonly onOpenDetail: () => void;
  readonly onDuplicate: () => void;
  readonly onRemove: () => void;
}

/** Inline rich/plain editor body for text cards with portal formatting toolbar. */
export function TextCardInlineEditor({
  item,
  isZh,
  isEmpty,
  selected,
  showFormatToolbar,
  toolbarContainer,
  editorRef,
  contextActions,
  onSelect,
  onFocusChange,
  onExitEditing,
  onChangeText,
  onOpenDetail,
  onDuplicate,
  onRemove,
}: TextCardInlineEditorProps) {
  const textUiHost = useCanvasUiHost();

  return (
    <div
      ref={editorRef}
      className="basic-text-inline-editor nodrag nopan nowheel"
      onFocusCapture={() => {
        onFocusChange(true);
        if (!selected) onSelect();
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
        if (
          next &&
          (editorRef.current?.contains(next) ||
            (next instanceof Element && next.closest(".basic-text-floating-toolbar-host")))
        ) {
          return;
        }
        onFocusChange(false);
      }}
      onPointerDown={(event) => {
        if (!selected) onSelect();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDownCapture={(event) => {
        if (
          !event.nativeEvent.isComposing &&
          event.key === "Escape" &&
          releaseCanvasInputFocus(event.target)
        ) {
          event.preventDefault();
          event.stopPropagation();
          onExitEditing();
        }
      }}
      onKeyDown={(event) => {
        // Portal toolbars share this React ancestry, but are not text inputs.
        // Only the editor owns typing keys; card controls must reach canvas shortcuts.
        if (!(event.target instanceof Element) || !event.target.closest(CANVAS_INPUT_SELECTOR)) {
          return;
        }
        if (
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.key === "Escape" &&
          releaseCanvasInputFocus(event.target)
        ) {
          event.preventDefault();
          onExitEditing();
        }
        event.stopPropagation();
      }}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className={`basic-text-inline-body ${textToolbarStyles.body}`}>
        {textUiHost?.renderTextEditor ? (
          textUiHost.renderTextEditor({
            markdown: item.text || "",
            onChange: onChangeText,
            onOpenDetail,
            renderToolbar: (toolbar) => {
              if (!showFormatToolbar || !toolbarContainer) return null;
              const trailing = (
                <>
                  <span className="markdown-word-toolbar-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="markdown-word-tool loom-tooltip"
                    data-tooltip={isZh ? "打开详情文档" : "Open detail"}
                    aria-label={isZh ? "打开详情文档" : "Open detail"}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenDetail();
                    }}
                  >
                    <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <TextCardSharedActions
                    item={item}
                    isZh={isZh}
                    isPdf={false}
                    isEmpty={isEmpty}
                    variant="inline-toolbar"
                    onDuplicate={onDuplicate}
                    onRemove={onRemove}
                  />
                </>
              );
              const mergedToolbar = React.isValidElement<{ children?: React.ReactNode }>(
                toolbar,
              ) ? (
                React.cloneElement(toolbar, undefined, toolbar.props.children, trailing)
              ) : (
                <>
                  {toolbar}
                  {trailing}
                </>
              );
              return createPortal(
                <CanvasTextToolbar container={toolbarContainer}>{mergedToolbar}</CanvasTextToolbar>,
                toolbarContainer,
              );
            },
          })
        ) : (
          <CompositionSafeTextarea
            aria-label={bn().panels.bodyInCard}
            value={item.text || ""}
            onValueChange={onChangeText}
          />
        )}
      </div>
      {contextActions}
    </div>
  );
}
