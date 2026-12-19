import { describe, expect, it } from "vitest";
import { resolveTextCardUiState } from "./text-card-state";

describe("resolveTextCardUiState", () => {
  it("shows empty primary bar and composer for a selected blank text card", () => {
    const state = resolveTextCardUiState({
      isEmpty: true,
      isPdf: false,
      isPreview: false,
      selected: true,
      isSoleSelected: true,
      running: false,
      failed: false,
      editingInline: false,
      editorFocused: false,
    });
    expect(state).toEqual({
      viewMode: "empty",
      showInlineEditor: false,
      showInlineFormatToolbar: false,
      showEmptyPrimaryBar: true,
      showFilledPrimaryBar: false,
      showComposer: true,
    });
  });

  it("never overlaps read/empty primary bars over an open inline editor when focus leaves", () => {
    const blurredEmpty = resolveTextCardUiState({
      isEmpty: true,
      isPdf: false,
      isPreview: false,
      selected: true,
      isSoleSelected: true,
      running: false,
      failed: false,
      editingInline: true,
      editorFocused: false,
    });
    expect(blurredEmpty.viewMode).toBe("inline-edit");
    expect(blurredEmpty.showInlineEditor).toBe(true);
    expect(blurredEmpty.showInlineFormatToolbar).toBe(false);
    expect(blurredEmpty.showEmptyPrimaryBar).toBe(false);
    expect(blurredEmpty.showFilledPrimaryBar).toBe(false);
    expect(blurredEmpty.showComposer).toBe(false);

    const blurredFilled = resolveTextCardUiState({
      isEmpty: false,
      isPdf: false,
      isPreview: false,
      selected: true,
      isSoleSelected: true,
      running: false,
      failed: false,
      editingInline: true,
      editorFocused: false,
    });
    expect(blurredFilled.viewMode).toBe("inline-edit");
    expect(blurredFilled.showFilledPrimaryBar).toBe(false);
    expect(blurredFilled.showInlineFormatToolbar).toBe(false);
  });

  it("shows inline formatting toolbar when editing inline and focused", () => {
    const focused = resolveTextCardUiState({
      isEmpty: false,
      isPdf: false,
      isPreview: false,
      selected: true,
      isSoleSelected: true,
      running: false,
      failed: false,
      editingInline: true,
      editorFocused: true,
    });
    expect(focused.viewMode).toBe("inline-edit");
    expect(focused.showInlineFormatToolbar).toBe(true);
    expect(focused.showFilledPrimaryBar).toBe(false);
    expect(focused.showComposer).toBe(false);
  });

  it("keeps PDF cards in read mode and never opens inline editor", () => {
    const pdf = resolveTextCardUiState({
      isEmpty: false,
      isPdf: true,
      isPreview: false,
      selected: true,
      isSoleSelected: true,
      running: false,
      failed: false,
      editingInline: true,
      editorFocused: true,
    });
    expect(pdf.viewMode).toBe("read");
    expect(pdf.showInlineEditor).toBe(false);
    expect(pdf.showFilledPrimaryBar).toBe(true);
    expect(pdf.showComposer).toBe(true);
  });
});
