import { describe, expect, it } from "vitest";
import type { PendingAttachment } from "../chat/chat-shared";
import {
  buildInlineAttachmentToken,
  findSafeComposerSlashQuery,
  insertInlineAttachmentTokens,
  reconcileInlineTokens,
  removeInlineAttachmentById,
  resolveInlineAttachmentEdit,
  serializeDraftWithInlineAttachments,
  shiftInlineTokensDuringComposition,
  snapCaretAroundInlineAttachments,
  stripInlineAttachmentsForStorage,
} from "./inline-attachments";

function makeImg(id: string, name: string): PendingAttachment {
  return {
    id,
    threadKey: "bot:b1",
    file: new File(["img"], name, { type: "image/png" }),
    previewUrl: `blob:${id}`,
  };
}

function makeFile(id: string, name: string): PendingAttachment {
  return {
    id,
    threadKey: "bot:b1",
    file: new File(["txt"], name, { type: "text/plain" }),
  };
}

describe("inline-attachments", () => {
  it("inserts an image chip at an arbitrary mid-sentence caret and serializes positionally", () => {
    const img1 = makeImg("a1", "dog.png");
    const inserted = insertInlineAttachmentTokens("把放到草坪上", 1, 1, [], [], [img1]);
    expect(inserted.attachments).toHaveLength(1);
    expect(inserted.attachments[0]?.label).toBe("Image 1");
    expect(inserted.text).toBe(`把${buildInlineAttachmentToken("Image 1", true)}放到草坪上`);
    expect(inserted.caret).toBe(1 + buildInlineAttachmentToken("Image 1", true).length);

    const serialized = serializeDraftWithInlineAttachments(
      inserted.text,
      inserted.mentions,
      inserted.attachments,
    );
    expect(serialized.text).toBe("把[Image 1]放到草坪上");
  });

  it("numbers multiple inline images sequentially and preserves positional serialization", () => {
    const img1 = makeImg("a1", "dog.png");
    const img2 = makeImg("a2", "park.png");
    const step1 = insertInlineAttachmentTokens("把放到里", 1, 1, [], [], [img1]);
    const pos2 = step1.text.indexOf("里");
    const step2 = insertInlineAttachmentTokens(
      step1.text,
      pos2,
      pos2,
      step1.mentions,
      step1.attachments,
      [img2],
    );
    expect(step2.attachments.map((b) => b.label)).toEqual(["Image 1", "Image 2"]);
    const serialized = serializeDraftWithInlineAttachments(
      step2.text,
      step2.mentions,
      step2.attachments,
    );
    expect(serialized.text).toBe("把[Image 1]放到[Image 2]里");
  });

  it("strips standalone or trailing single attachment tokens cleanly on send", () => {
    const img1 = makeImg("a1", "dog.png");
    const onlyImg = insertInlineAttachmentTokens("", 0, 0, [], [], [img1]);
    expect(
      serializeDraftWithInlineAttachments(onlyImg.text, [], onlyImg.attachments).text,
    ).toBe("");

    const file1 = makeFile("f1", "notes.txt");
    const trailing = insertInlineAttachmentTokens("create the task", 15, 15, [], [], [file1]);
    expect(
      serializeDraftWithInlineAttachments(trailing.text, [], trailing.attachments).text,
    ).toBe("create the task");
  });

  it("atomically deletes the entire inline token when Backspace hits its trailing edge", () => {
    const img1 = makeImg("a1", "dog.png");
    const inserted = insertInlineAttachmentTokens("把放到草坪上", 1, 1, [], [], [img1]);
    const tokenEnd = inserted.attachments[0]!.end;
    const afterBackspace = `${inserted.text.slice(0, tokenEnd - 1)}${inserted.text.slice(tokenEnd)}`;
    const resolved = resolveInlineAttachmentEdit(
      inserted.text,
      afterBackspace,
      inserted.attachments,
      tokenEnd,
    );
    expect(resolved.text).toBe("把放到草坪上");
    expect(resolved.attachments).toEqual([]);
    expect(resolved.removedIds).toEqual(["a1"]);
    expect(resolved.caret).toBe(1);
  });

  it("snaps caret around multi-char tokens and strips tokens for localStorage persistence", () => {
    const img1 = makeImg("a1", "dog.png");
    const inserted = insertInlineAttachmentTokens("把放到", 1, 1, [], [], [img1]);
    // Multi-char boundary snapping stays sound for any wider synthetic range.
    const wideBinding = [{ ...inserted.attachments[0]!, start: 1, end: 5 }];
    expect(snapCaretAroundInlineAttachments(3, 3, 5, wideBinding)).toEqual({
      start: 1,
      end: 1,
    });
    expect(snapCaretAroundInlineAttachments(3, 3, 1, wideBinding)).toEqual({
      start: 5,
      end: 5,
    });

    const stored = stripInlineAttachmentsForStorage(inserted.text, [], inserted.attachments);
    expect(stored.text).toBe("把放到");

    const removed = removeInlineAttachmentById(inserted.text, [], inserted.attachments, "a1");
    expect(removed.text).toBe("把放到");
    expect(removed.attachments).toEqual([]);
  });

  it("shifts inline image tokens live during Chinese IME composition without losing them", () => {
    const img1 = makeImg("a1", "dog.png");
    const inserted = insertInlineAttachmentTokens("", 0, 0, [], [], [img1]);
    const token = inserted.attachments[0]!.token;

    // User types Chinese pinyin "ni" BEFORE the image while composing
    const composing1 = shiftInlineTokensDuringComposition(
      inserted.text,
      `ni${token}`,
      inserted.attachments,
      0,
    );
    expect(composing1[0]?.start).toBe(2);
    expect(composing1[0]?.end).toBe(2 + token.length);

    // IME commits "你" (length shrinks from 2 to 1)
    const committed = reconcileInlineTokens(`你${token}`, composing1);
    expect(committed.removed).toEqual([]);
    expect(committed.tokens[0]?.start).toBe(1);
    expect(committed.tokens[0]?.end).toBe(1 + token.length);
  });

  it("disambiguates Backspace between two adjacent identical images and never swallows image on slash", () => {
    const img1 = makeImg("a1", "cat.png");
    const img2 = makeImg("a2", "dog.png");
    const step1 = insertInlineAttachmentTokens("", 0, 0, [], [], [img1]);
    const step2 = insertInlineAttachmentTokens(
      step1.text,
      step1.caret,
      step1.caret,
      [],
      step1.attachments,
      [img2],
    );
    const mid = step2.attachments[0]!.end;

    // Slash right after image 2 must start at slash pos, NOT swallow image tokens
    const slashText = `${step2.text}/`;
    const q = findSafeComposerSlashQuery(slashText, slashText.length, slashText.length, [], step2.attachments, true);
    expect(q).toEqual({ start: step2.text.length, end: slashText.length, query: "" });

    // Backspace at `mid` (between img1 and img2) removes img1, keeping img2 intact
    const afterBackspace = `${step2.text.slice(0, mid - 1)}${step2.text.slice(mid)}`;
    const resolved = resolveInlineAttachmentEdit(step2.text, afterBackspace, step2.attachments, mid);
    expect(resolved.removedIds).toEqual(["a1"]);
    expect(resolved.attachments).toHaveLength(1);
    expect(resolved.attachments[0]?.kind === "attachment" && resolved.attachments[0].attachmentId).toBe("a2");
  });
});
