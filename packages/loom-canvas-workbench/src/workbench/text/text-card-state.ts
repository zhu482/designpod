export const TEXT_CARD_DEFAULT_WIDTH = 460;
export const TEXT_CARD_DEFAULT_HEIGHT = 340;

export type TextCardViewMode = "inline-edit" | "generating" | "failed" | "empty" | "read";

export interface TextCardUiStateInput {
  readonly isEmpty: boolean;
  readonly isPdf: boolean;
  readonly isPreview: boolean;
  readonly selected: boolean;
  readonly isSoleSelected: boolean;
  readonly running: boolean;
  readonly failed: boolean;
  readonly editingInline: boolean;
  readonly editorFocused: boolean;
}

export interface TextCardUiState {
  readonly viewMode: TextCardViewMode;
  readonly showInlineEditor: boolean;
  readonly showInlineFormatToolbar: boolean;
  readonly showEmptyPrimaryBar: boolean;
  readonly showFilledPrimaryBar: boolean;
  readonly showComposer: boolean;
}

/**
 * Single source of truth for text card UI surfaces.
 * Prevents non-editing primary bars from overlapping an open inline editor when focus leaves
 * the editor surface while the card remains selected.
 */
export function resolveTextCardUiState(input: TextCardUiStateInput): TextCardUiState {
  const showInlineEditor = !input.isPdf && !input.isPreview && input.editingInline;
  const showInlineFormatToolbar = Boolean(
    input.isSoleSelected && showInlineEditor && input.editorFocused,
  );
  const showEmptyPrimaryBar = Boolean(
    !input.isPreview &&
      input.isSoleSelected &&
      input.isEmpty &&
      !showInlineEditor &&
      !input.running &&
      !input.failed,
  );
  const showFilledPrimaryBar = Boolean(
    !input.isPreview &&
      input.isSoleSelected &&
      !input.isEmpty &&
      !showInlineEditor &&
      !input.running,
  );
  const showComposer = Boolean(input.selected && !showInlineEditor);

  let viewMode: TextCardViewMode;
  if (showInlineEditor) {
    viewMode = "inline-edit";
  } else if (input.running && input.isEmpty) {
    viewMode = "generating";
  } else if (input.failed && input.isEmpty) {
    viewMode = "failed";
  } else if (input.isEmpty) {
    viewMode = "empty";
  } else {
    viewMode = "read";
  }

  return {
    viewMode,
    showInlineEditor,
    showInlineFormatToolbar,
    showEmptyPrimaryBar,
    showFilledPrimaryBar,
    showComposer,
  };
}
