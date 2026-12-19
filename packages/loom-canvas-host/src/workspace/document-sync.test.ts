// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  emitDocumentSavedEvent,
  getDocumentLastSelfWriteAt,
  isSelfDocumentSyncOrigin,
  markDocumentSelfWritten,
  normalizeDocumentSyncPath,
  subscribeDocumentSavedEvent,
} from "./document-sync";

describe("document-sync", () => {
  it("normalizes document paths and tracks self-write timestamps per agent and path", () => {
    expect(normalizeDocumentSyncPath("./sources\\text\\card-1.md")).toBe("sources/text/card-1.md");
    markDocumentSelfWritten("bot-1", "/sources/text/card-1.md", 123456);
    expect(getDocumentLastSelfWriteAt("bot-1", "sources/text/card-1.md")).toBe(123456);
    expect(getDocumentLastSelfWriteAt("bot-2", "sources/text/card-1.md")).toBe(0);
  });

  it("distinguishes self edits from external edits and broadcasts origin-tagged save events", () => {
    expect(isSelfDocumentSyncOrigin("card")).toBe(true);
    expect(isSelfDocumentSyncOrigin("detail")).toBe(true);
    expect(isSelfDocumentSyncOrigin("raw")).toBe(true);
    expect(isSelfDocumentSyncOrigin("external")).toBe(false);

    const received = vi.fn();
    const off = subscribeDocumentSavedEvent(received);
    try {
      emitDocumentSavedEvent({
        agentId: "bot-1",
        path: "./docs/brief.md",
        markdown: "# Brief\n\nUpdated",
        origin: "raw",
        savedAt: 999000,
      });
      expect(received).toHaveBeenCalledWith({
        agentId: "bot-1",
        path: "docs/brief.md",
        markdown: "# Brief\n\nUpdated",
        origin: "raw",
        savedAt: 999000,
      });
      expect(getDocumentLastSelfWriteAt("bot-1", "docs/brief.md")).toBe(999000);
    } finally {
      off();
    }
  });
});
