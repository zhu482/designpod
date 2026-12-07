// @vitest-environment jsdom

import type { ComposerMentionBinding } from "@opendesignbot/core";
import { describe, expect, it } from "vitest";
import type { InlineTokenBinding } from "./inline-attachments";
import { INLINE_TOKEN_SENTINEL } from "./inline-attachments";
import {
  buildRichInlineSegments,
  readRichEditorSnapshot,
  reconcileRichEditorDom,
  setRichEditorSelection,
  TOKEN_HOST_ATTR,
  TRAILING_BR_ATTR,
} from "./rich-inline-dom";

function makeImgToken(id: string, start: number): InlineTokenBinding {
  return {
    kind: "attachment",
    id,
    attachmentId: id,
    start,
    end: start + 1,
    token: INLINE_TOKEN_SENTINEL,
    label: "图1",
    isImage: true,
  };
}

function makeRefToken(id: string, label: string, start: number): InlineTokenBinding {
  return {
    kind: "reference",
    id,
    refId: id,
    start,
    end: start + 1,
    token: INLINE_TOKEN_SENTINEL,
    label,
  };
}

describe("rich-inline-dom", () => {
  it("reconciles mixed text, inline tokens, mentions, and preserves portal host element identity", () => {
    const root = document.createElement("div");
    root.setAttribute("contenteditable", "true");
    document.body.appendChild(root);
    try {
      const hostMap = new Map<string, HTMLSpanElement>();
      const text = `请参考${INLINE_TOKEN_SENTINEL}的光影${INLINE_TOKEN_SENTINEL} @Bob\n第二行`;
      const tokens = [makeImgToken("att:1", 3), makeRefToken("ref:ds-1", "设计规范 · Raycast", 7)];
      const mentions: ComposerMentionBinding[] = [
        {
          start: 9,
          end: 13,
          mention: { kind: "bot", id: "b1", name: "Bob" },
        },
      ];

      const segments = buildRichInlineSegments(text, mentions, tokens);
      const first = reconcileRichEditorDom(root, text, segments, hostMap);
      expect(first.mutated).toBe(true);
      expect(first.hostsChanged).toBe(true);

      const imgHost = hostMap.get("att:1")!;
      const refHost = hostMap.get("ref:ds-1")!;
      expect(imgHost.getAttribute("contenteditable")).toBe("false");
      expect(imgHost.getAttribute(TOKEN_HOST_ATTR)).toBe("att:1");
      expect(refHost.getAttribute(TOKEN_HOST_ATTR)).toBe("ref:ds-1");

      // Second identical reconcile is a strict no-op (zero DOM mutation, preserves caret/IME).
      const second = reconcileRichEditorDom(root, text, segments, hostMap);
      expect(second.mutated).toBe(false);
      expect(second.hostsChanged).toBe(false);

      // Editing text after the tokens preserves the exact same host DOM references for React portals!
      const nextText = `${text}补充`;
      const nextSegments = buildRichInlineSegments(nextText, mentions, tokens);
      const third = reconcileRichEditorDom(root, nextText, nextSegments, hostMap);
      expect(third.mutated).toBe(true);
      expect(third.hostsChanged).toBe(false);
      expect(hostMap.get("att:1")).toBe(imgHost);
      expect(hostMap.get("ref:ds-1")).toBe(refHost);

      const snap = readRichEditorSnapshot(root);
      expect(snap.text).toBe(nextText);
      expect(snap.tokenPositions).toEqual([
        { id: "att:1", offset: 3 },
        { id: "ref:ds-1", offset: 7 },
      ]);
    } finally {
      root.remove();
    }
  });

  it("maps linear selection accurately across text, tokens, and trailing newlines", () => {
    const root = document.createElement("div");
    root.setAttribute("contenteditable", "true");
    document.body.appendChild(root);
    try {
      const hostMap = new Map<string, HTMLSpanElement>();
      const text = `前${INLINE_TOKEN_SENTINEL}后\n`;
      const tokens = [makeImgToken("att:1", 1)];
      const segments = buildRichInlineSegments(text, [], tokens);
      reconcileRichEditorDom(root, text, segments, hostMap);

      // Trailing newline mounts a visual trailing <br> that contributes 0 characters to text.
      const last = root.lastChild as HTMLElement;
      expect(last.tagName).toBe("BR");
      expect(last.hasAttribute(TRAILING_BR_ATTR)).toBe(true);
      expect(readRichEditorSnapshot(root).text).toBe(text);

      // Selecting across the token [0, 3] ("前\uFFFC后") round-trips cleanly.
      setRichEditorSelection(root, 0, 3);
      const snap = readRichEditorSnapshot(root);
      expect(snap.selectionStart).toBe(0);
      expect(snap.selectionEnd).toBe(3);

      // Collapsed caret at the trailing empty line (offset 4) round-trips cleanly.
      setRichEditorSelection(root, 4, 4);
      const snapEnd = readRichEditorSnapshot(root);
      expect(snapEnd.selectionStart).toBe(4);
      expect(snapEnd.selectionEnd).toBe(4);
    } finally {
      root.remove();
    }
  });
});
