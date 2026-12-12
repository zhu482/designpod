// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatCleanModelLabel,
  extractModelLabelChannel,
  insertRichInlineTokensAt,
  removeRichInlineTokenById,
  RICH_INLINE_SENTINEL,
  syncRichInlineTokensWithValue,
} from "@designpod/canvas-components";
import {
  hydrateInlineAttachmentsState,
  parseVideoOmniRichValue,
  serializeInlineAttachmentsPrompt,
  serializeVideoOmniRichValue,
  useInlineAttachmentEditor,
  type VideoOmniTokenDescriptor,
} from "./useInlineCanvasTokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("rich-inline engine & canvas token helpers", () => {
  it("inserts, shifts, syncs, and removes atomic inline tokens without losing surrounding text", () => {
    const step1 = insertRichInlineTokensAt("把背景换成海边", [], 1, 1, [
      { id: "img-a", kind: "image" },
    ]);
    expect(step1.value).toBe(`把${RICH_INLINE_SENTINEL}背景换成海边`);
    expect(step1.caret).toBe(2);
    expect(step1.tokens).toHaveLength(1);
    expect(step1.tokens[0]?.start).toBe(1);

    const step2 = insertRichInlineTokensAt(step1.value, step1.tokens, 5, 5, [
      { id: "img-b", kind: "image" },
    ]);
    expect(step2.value).toBe(`把${RICH_INLINE_SENTINEL}背景换${RICH_INLINE_SENTINEL}成海边`);
    expect(step2.tokens.map((t) => [t.id, t.start])).toEqual([
      ["img-a", 1],
      ["img-b", 5],
    ]);

    // Typing before the first token shifts both tokens accurately.
    const typed = `请${step2.value}`;
    const synced = syncRichInlineTokensWithValue(step2.value, typed, step2.tokens);
    expect(synced.removedIds).toEqual([]);
    expect(synced.tokens.map((t) => [t.id, t.start])).toEqual([
      ["img-a", 2],
      ["img-b", 6],
    ]);

    // Removing the first token removes its sentinel and shifts the second left by 1.
    const removed = removeRichInlineTokenById(typed, synced.tokens, "img-a");
    expect(removed.removed).toBe(true);
    expect(removed.value).toBe(`请把背景换${RICH_INLINE_SENTINEL}成海边`);
    expect(removed.tokens.map((t) => [t.id, t.start])).toEqual([["img-b", 5]]);
  });

  it("serializes image prompts naturally for single leading vs multi/inline image tokens", () => {
    const singleLeading = `${RICH_INLINE_SENTINEL} 把背景换成海边`;
    expect(
      serializeInlineAttachmentsPrompt(singleLeading, [
        { id: "img-1", kind: "image", start: 0, end: 1 },
      ]),
    ).toBe("把背景换成海边");

    const singleMidSentence = `把 ${RICH_INLINE_SENTINEL} 的质感增强`;
    expect(
      serializeInlineAttachmentsPrompt(singleMidSentence, [
        { id: "img-1", kind: "image", start: 2, end: 3 },
      ]),
    ).toBe("把 图1 的质感增强");

    const multiImages = `把 ${RICH_INLINE_SENTINEL} 的服装换成 ${RICH_INLINE_SENTINEL} 的材质`;
    expect(
      serializeInlineAttachmentsPrompt(multiImages, [
        { id: "img-1", kind: "image", start: 2, end: 3 },
        { id: "img-2", kind: "image", start: 10, end: 11 },
      ]),
    ).toBe("把 图1 的服装换成 图2 的材质");
  });

  it("round-trips video omni @图1 / @视频1 tags cleanly between plain text and inline tokens", () => {
    const itemsByTag = new Map<string, VideoOmniTokenDescriptor>([
      ["图1", { id: "img:1", tag: "图1", kind: "image" }],
      ["视频1", { id: "vid:1", tag: "视频1", kind: "video" }],
    ]);

    const raw = "让 @图1 里的小狗走向 @视频1 的海滩";
    const parsed = parseVideoOmniRichValue(raw, itemsByTag);
    expect(parsed.richValue).toBe(`让 ${RICH_INLINE_SENTINEL} 里的小狗走向 ${RICH_INLINE_SENTINEL} 的海滩`);
    expect(parsed.tokens.map((t) => [t.kind, t.start])).toEqual([
      ["image", 2],
      ["pill", 11],
    ]);

    expect(serializeVideoOmniRichValue(parsed.richValue, parsed.tokens, parsed.tokenTagById)).toBe(
      raw,
    );

    // Deleting the @图1 token updates plain text cleanly while preserving @视频1.
    const removed = removeRichInlineTokenById(
      parsed.richValue,
      parsed.tokens,
      parsed.tokens[0]!.id,
    );
    expect(
      serializeVideoOmniRichValue(removed.value, removed.tokens, parsed.tokenTagById),
    ).toBe("让  里的小狗走向 @视频1 的海滩");
  });

  it("hydrates serialized multi-image prompts in-place on remount without duplicating 图1图2", () => {
    const twoImages = [
      { id: "img-1", kind: "image" as const },
      { id: "img-2", kind: "image" as const },
    ];

    // Leading two images: `图1图2按时打算` must NOT become `[图1][图2] 图1图2按时打算`.
    const leading = hydrateInlineAttachmentsState("图1图2按时打算", twoImages);
    expect(leading.value).toBe(`${RICH_INLINE_SENTINEL}${RICH_INLINE_SENTINEL}按时打算`);
    expect(leading.tokens.map((t) => [t.id, t.start])).toEqual([
      ["img-1", 0],
      ["img-2", 1],
    ]);
    expect(serializeInlineAttachmentsPrompt(leading.value, leading.tokens)).toBe("图1图2按时打算");

    // Mid-sentence inline images preserve exact positions across deselect/reselect.
    const mid = hydrateInlineAttachmentsState("把 图1 改成 图2 的质感", twoImages);
    expect(mid.value).toBe(`把 ${RICH_INLINE_SENTINEL} 改成 ${RICH_INLINE_SENTINEL} 的质感`);
    expect(mid.tokens.map((t) => [t.id, t.start])).toEqual([
      ["img-1", 2],
      ["img-2", 7],
    ]);
    expect(serializeInlineAttachmentsPrompt(mid.value, mid.tokens)).toBe("把 图1 改成 图2 的质感");

    // Single leading image (whose `图1` was stripped during serialize) prepends cleanly.
    const single = hydrateInlineAttachmentsState("改成水彩风格", [twoImages[0]!]);
    expect(single.value).toBe(`${RICH_INLINE_SENTINEL} 改成水彩风格`);
    expect(serializeInlineAttachmentsPrompt(single.value, single.tokens)).toBe("改成水彩风格");

    // Non-image pill + two images keeps pill leading without inserting duplicate text.
    const mixed = hydrateInlineAttachmentsState("图1图2按时打算", [
      { id: "doc-1", kind: "pill" },
      ...twoImages,
    ]);
    expect(mixed.value).toBe(
      `${RICH_INLINE_SENTINEL}${RICH_INLINE_SENTINEL}${RICH_INLINE_SENTINEL}按时打算`,
    );
    expect(mixed.tokens.map((t) => [t.id, t.kind, t.start])).toEqual([
      ["doc-1", "pill", 0],
      ["img-1", "image", 1],
      ["img-2", "image", 2],
    ]);

    // Unified video composer: mixes @图1 / 图2 with @视频1 / @音频1 tagged pills cleanly.
    const videoItems = [
      { id: "img:a.png", kind: "image" as const },
      { id: "img:b.png", kind: "image" as const },
      { id: "media:v1", kind: "pill" as const, serializeTag: "@视频1" },
      { id: "media:a1", kind: "pill" as const, serializeTag: "@音频1" },
    ];
    const videoHydrated = hydrateInlineAttachmentsState(
      "让 @图1 跟随 @视频1 的节奏切换到 图2 并配上 @音频1",
      videoItems,
    );
    expect(videoHydrated.value).toBe(
      `让 ${RICH_INLINE_SENTINEL} 跟随 ${RICH_INLINE_SENTINEL} 的节奏切换到 ${RICH_INLINE_SENTINEL} 并配上 ${RICH_INLINE_SENTINEL}`,
    );
    expect(videoHydrated.tokens.map((t) => [t.id, t.kind])).toEqual([
      ["img:a.png", "image"],
      ["media:v1", "pill"],
      ["img:b.png", "image"],
      ["media:a1", "pill"],
    ]);
    const tagById = new Map([
      ["media:v1", "@视频1"],
      ["media:a1", "@音频1"],
    ]);
    expect(
      serializeInlineAttachmentsPrompt(videoHydrated.value, videoHydrated.tokens, "图", tagById),
    ).toBe("让 图1 跟随 @视频1 的节奏切换到 图2 并配上 @音频1");
  });

  it("strips trailing parenthetical suffixes cleanly from model labels", () => {
    expect(formatCleanModelLabel("gpt-image-2 (Codex CLI)")).toBe("gpt-image-2");
    expect(formatCleanModelLabel("Grok Imagine Video (Grok CLI)")).toBe("Grok Imagine Video");
    expect(formatCleanModelLabel("Seedream 4.5 (火山方舟)")).toBe("Seedream 4.5");
    expect(formatCleanModelLabel("Nano Banana 2 (Gemini 3.1 Flash)")).toBe("Nano Banana 2");
    expect(formatCleanModelLabel("FLUX.2 Pro (BFL 官方)")).toBe("FLUX.2 Pro");
    expect(formatCleanModelLabel("Runway Gen-4 Turbo")).toBe("Runway Gen-4 Turbo");
    expect(formatCleanModelLabel("Seedance 2.0（豆包）")).toBe("Seedance 2.0");
    expect(extractModelLabelChannel("gpt-image-2 (Codex CLI)")).toBe("Codex CLI");
    expect(extractModelLabelChannel("Runway Gen-4 Turbo")).toBeUndefined();
  });

  describe("commitDebounceMs & flushPendingTextChange", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("commits empty-to-non-empty immediately, debounces keystrokes, and flushes synchronously", () => {
      vi.useFakeTimers();
      const onTextChange = vi.fn();
      let api: ReturnType<typeof useInlineAttachmentEditor> | null = null;

      function Harness({ externalText }: { externalText: string }) {
        api = useInlineAttachmentEditor({
          ownerKey: "node-1",
          externalText,
          items: [],
          onTextChange,
          commitDebounceMs: 160,
        });
        return null;
      }

      const container = document.createElement("div");
      const root: Root = createRoot(container);
      act(() => {
        root.render(React.createElement(Harness, { externalText: "" }));
      });

      // Empty -> non-empty commits immediately so submit button enables right away.
      act(() => {
        api!.handleEditorChange("a", {
          tokens: [],
          removedTokenIds: [],
          selectionStart: 1,
          selectionEnd: 1,
          isComposing: false,
        });
      });
      expect(onTextChange).toHaveBeenCalledTimes(1);
      expect(onTextChange).toHaveBeenLastCalledWith("a");

      // Subsequent typing is debounced.
      act(() => {
        api!.handleEditorChange("ab", {
          tokens: [],
          removedTokenIds: [],
          selectionStart: 2,
          selectionEnd: 2,
          isComposing: false,
        });
        api!.handleEditorChange("abc", {
          tokens: [],
          removedTokenIds: [],
          selectionStart: 3,
          selectionEnd: 3,
          isComposing: false,
        });
      });
      expect(onTextChange).toHaveBeenCalledTimes(1);

      // Synchronous flush returns latest text and emits immediately.
      let flushed = "";
      act(() => {
        flushed = api!.flushPendingTextChange();
      });
      expect(flushed).toBe("abc");
      expect(onTextChange).toHaveBeenCalledTimes(2);
      expect(onTextChange).toHaveBeenLastCalledWith("abc");

      // Unmount flushes any remaining pending edit.
      act(() => {
        api!.handleEditorChange("abcd", {
          tokens: [],
          removedTokenIds: [],
          selectionStart: 4,
          selectionEnd: 4,
          isComposing: false,
        });
      });
      expect(onTextChange).toHaveBeenCalledTimes(2);
      act(() => {
        root.unmount();
      });
      expect(onTextChange).toHaveBeenCalledTimes(3);
      expect(onTextChange).toHaveBeenLastCalledWith("abcd");
    });
  });
});
