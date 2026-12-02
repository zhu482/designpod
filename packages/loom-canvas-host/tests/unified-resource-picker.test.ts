import assert from "node:assert/strict";
import {
  BUILT_IN_DESIGN_SYSTEMS,
  classifyLibraryFileKind,
  classifyPersonalAssetKind,
  classifyWorkspaceFileKind,
  formatTemplateCategoryLabel,
  isDesignSystemAssetOrFile,
  matchesAcceptedKinds,
  matchesTemplateMode,
  mergeDesignSystems,
  toProjectFileKindForCanvas,
  toSafeWorkspaceImportPath,
  unifiedResourceKindLabel,
} from "../src/unified-resource-picker-helpers";

// 1. Workspace & Library classification
assert.equal(classifyWorkspaceFileKind("outputs/images/dog.png", "image/png"), "image");
assert.equal(classifyWorkspaceFileKind("outputs/videos/demo.mp4", "video/mp4"), "video");
assert.equal(classifyWorkspaceFileKind("outputs/audio/bgm.mp3", "audio/mpeg"), "audio");
assert.equal(classifyWorkspaceFileKind("canvas-123.reasoning.json", "application/json"), "whiteboard");
assert.equal(classifyWorkspaceFileKind("outputs/presentations/q4-deck.html", "text/html"), "slides");
assert.equal(classifyWorkspaceFileKind("outputs/pages/landing.html", "text/html"), "webpage");
assert.equal(classifyWorkspaceFileKind("notes/brief.md", "text/markdown"), "text");
assert.equal(classifyWorkspaceFileKind("archive/pack.zip", "application/zip"), "file");

assert.equal(
  classifyLibraryFileKind({ name: "hero.webp", kind: "image", mimeType: "image/webp" }),
  "image",
);
assert.equal(
  classifyLibraryFileKind({ name: "launch-slides.html", kind: "file", mimeType: "text/html" }),
  "slides",
);
assert.equal(
  classifyLibraryFileKind({ name: "product-brief.md", kind: "file", mimeType: "text/markdown" }),
  "text",
);

// 2. Personal asset classification including whiteboard detection
assert.equal(
  classifyPersonalAssetKind({
    kind: "file",
    versions: [{ id: "v1", hash: "h", filename: "map.reasoning.json", mime: "application/json", size: 100, createdAt: 1 }],
    source: {},
  }),
  "whiteboard",
);
assert.equal(
  classifyPersonalAssetKind({
    kind: "slides",
    versions: [{ id: "v1", hash: "h", filename: "deck.html", mime: "text/html", size: 100, createdAt: 1 }],
    source: {},
  }),
  "slides",
);

// 3. Kind & template matching
assert.equal(matchesAcceptedKinds("image", ["image"]), true);
assert.equal(matchesAcceptedKinds("video", ["image"]), false);
assert.equal(matchesAcceptedKinds("whiteboard", "all"), true);

assert.equal(matchesTemplateMode("slides", "deck"), true);
assert.equal(matchesTemplateMode("webpage", "deck"), false);
assert.equal(matchesTemplateMode("webpage", "prototype"), true);
assert.equal(matchesTemplateMode("text", "text"), true);

// 4. Category localization & labels
assert.equal(formatTemplateCategoryLabel("landing-page", true), "落地页");
assert.equal(formatTemplateCategoryLabel("dashboard", true), "数据看板");
assert.equal(formatTemplateCategoryLabel("custom-tag", true), "custom-tag");
assert.equal(unifiedResourceKindLabel("whiteboard", true), "推演");
assert.equal(toProjectFileKindForCanvas("whiteboard"), "sketch");
assert.equal(toProjectFileKindForCanvas("webpage"), "html");
assert.equal(toProjectFileKindForCanvas("slides"), "presentation");

// 5. Design system discovery & merging
assert.equal(isDesignSystemAssetOrFile("DESIGN.md"), true);
assert.equal(isDesignSystemAssetOrFile("brand.md", ["设计规范"]), true);
assert.equal(isDesignSystemAssetOrFile("random-notes.md", ["会议"]), false);

const merged = mergeDesignSystems([
  {
    id: "asset:my-brand",
    title: "我的品牌规范",
    category: "我的规范 · 资料库",
    summary: "自定义规范",
    swatches: ["#FFFFFF", "#111111"],
    visualStyle: "克制现代",
    source: "personal",
  },
]);
assert.equal(merged.length, BUILT_IN_DESIGN_SYSTEMS.length + 1);
assert.equal(merged[0]?.id, "asset:my-brand");

// 6. Safe workspace import path
assert.equal(
  toSafeWorkspaceImportPath("inputs/library", "产品 需求/brief.md", "abc1"),
  "inputs/library/brief-abc1.md",
);

console.log("UNIFIED_RESOURCE_PICKER_TESTS_OK");
