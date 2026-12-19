import { describe, expect, it } from "vitest";
import {
  classifyLibraryModality,
  classifyLibrarySubkind,
  DESIGNPOD_LIBRARY_MODALITY_FILTERS,
  formatLibraryModalityLabel,
  inferPersonalAssetKind,
  isUnorganizedPersonalAsset,
  matchesPersonalAssetBotId,
  resolvePersonalAssetBotId,
} from "./library-classification.js";

describe("library-classification", () => {
  it("classifies personal assets consistently across main library and canvas drawer", () => {
    expect(classifyLibraryModality("hero.png", "image/png", "image")).toBe("image");
    expect(classifyLibraryModality("intro.mp4", "video/mp4", "video")).toBe("video");
    expect(classifyLibraryModality("board.storyboard.json", "application/json", "script")).toBe(
      "video",
    );
    expect(classifyLibraryModality("anim.json", "application/json", "motion")).toBe("video");
    expect(classifyLibraryModality("flow.reasoning.json", "application/json", "file")).toBe(
      "whiteboard",
    );
    expect(classifyLibraryModality("deck.ppt.html", "text/html", "slides")).toBe("presentation");
    expect(classifyLibraryModality("landing.html", "text/html", "webpage")).toBe("webpage");
    expect(classifyLibraryModality("metrics.csv", "text/csv", "text")).toBe("table");
    expect(classifyLibraryModality("app.tsx", "text/typescript", "text")).toBe("code");
    expect(classifyLibraryModality("notes.md", "text/markdown", "text")).toBe("doc");
    expect(classifyLibraryModality("voice.mp3", "audio/mpeg", "audio")).toBe("audio");
  });

  it("extracts video subkinds and localized labels", () => {
    expect(classifyLibrarySubkind("edit.timeline.json", "video")).toBe("clip");
    expect(classifyLibrarySubkind("scene.storyboard.json", "script")).toBe("storyboard");
    expect(formatLibraryModalityLabel("video", "clip")).toBe("剪辑");
    expect(formatLibraryModalityLabel("video", "storyboard")).toBe("分镜");
    expect(formatLibraryModalityLabel("whiteboard")).toBe("白板");
    expect(DESIGNPOD_LIBRARY_MODALITY_FILTERS.map((item) => item.id)).toContain("design-systems");
  });

  it("matches both raw and space-scoped projectIds to bot ids", () => {
    expect(matchesPersonalAssetBotId("bot_123", "bot_123")).toBe(true);
    expect(matchesPersonalAssetBotId("sp_abc::bot_123", "bot_123")).toBe(true);
    expect(matchesPersonalAssetBotId("sp_abc__bot_123", "bot_123")).toBe(true);
    expect(matchesPersonalAssetBotId("sp_abc:bot_123", "bot_123")).toBe(true);
    expect(matchesPersonalAssetBotId("sp_abc/bot_123", "bot_123")).toBe(true);
    expect(matchesPersonalAssetBotId("sp_abc__other", "bot_123")).toBe(false);

    expect(resolvePersonalAssetBotId("sp_abc__bot_2", ["bot_1", "bot_2"])).toBe("bot_2");
    expect(resolvePersonalAssetBotId(undefined, ["bot_1"])).toBeNull();
  });

  it("infers canonical storage kind and flags only ownerless tagless assets as unorganized", () => {
    expect(inferPersonalAssetKind("hero.png", "image/png")).toBe("image");
    expect(inferPersonalAssetKind("cut.timeline.json", "application/json")).toBe("video");
    expect(inferPersonalAssetKind("story.storyboard.json", "application/json")).toBe("script");
    expect(inferPersonalAssetKind("q4-deck.ppt.html", "text/html")).toBe("slides");
    expect(inferPersonalAssetKind("landing.html", "text/html")).toBe("webpage");
    expect(inferPersonalAssetKind("notes.md", "text/markdown")).toBe("text");
    expect(inferPersonalAssetKind("archive.bin", "application/octet-stream")).toBe("file");

    expect(isUnorganizedPersonalAsset({ tags: [], aiTags: [] })).toBe(true);
    expect(isUnorganizedPersonalAsset({ botId: "bot-1", tags: [] })).toBe(false);
    expect(isUnorganizedPersonalAsset({ projectId: "space::bot-1", tags: [] })).toBe(false);
    expect(isUnorganizedPersonalAsset({ tags: ["brand"] })).toBe(false);
    expect(isUnorganizedPersonalAsset({ tags: [], aiTags: ["极简"] })).toBe(false);
  });
});
