import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN_DESIGN_SYSTEM_PRESETS, LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoomLibrarySummary,
  clearLoomLibrarySummaryCache,
  loadLoomTurnContext,
} from "./loom-turn-context.js";

const tempDirs: string[] = [];

function makeTempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-turn-ctx-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearLoomLibrarySummaryCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("buildLoomLibrarySummary", () => {
  it("returns undefined on empty spaces without creating any store directories", () => {
    const dataDir = makeTempDataDir();
    expect(buildLoomLibrarySummary(dataDir, "space-empty")).toBeUndefined();
    expect(existsSync(join(dataDir, "loom-engine"))).toBe(false);

    const turnCtx = loadLoomTurnContext({
      dataDir,
      spaceId: "space-empty",
      botId: "bot-1",
      promptText: "你好",
      includeVisualImages: false,
    });
    expect(turnCtx.librarySummary).toBeUndefined();
    expect(turnCtx.focusedImages).toEqual([]);
  });

  it("summarizes personal assets (excluding folders, prioritizing favorites) and design systems", () => {
    const dataDir = makeTempDataDir();
    const spaceId = "space-demo";
    const engineRoot = join(dataDir, "loom-engine");

    const personalDir = join(engineRoot, "personal-assets", spaceId);
    mkdirSync(personalDir, { recursive: true });
    const personalStore = new LoomPersonalAssetStore(personalDir);
    personalStore.create({ kind: "folder", name: "忽略目录" });
    personalStore.create({ kind: "image", name: "常规配图", content: "img" });
    const fav = personalStore.create({ kind: "file", name: "品牌核心视觉", content: "doc" });
    personalStore.patch(fav.id, { favorite: true });

    const dsDir = join(engineRoot, "design-systems", spaceId);
    mkdirSync(dsDir, { recursive: true });
    const dsStore = new LoomDesignSystemStore(dsDir);
    const basePreset = BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!;
    dsStore.upsertBatchFromSpecIrs([
      { ir: basePreset.ir, customId: basePreset.presetId, isPreset: true },
      {
        ir: {
          ...basePreset.ir,
          name: "Acme 品牌规范",
          source: "https://acme.example.com",
        },
        customId: "ds-custom-acme",
        isPreset: false,
      },
    ]);

    const summary = buildLoomLibrarySummary(dataDir, spaceId);
    expect(summary).toBeDefined();
    expect(summary).toContain("<loom-library-summary>");
    expect(summary).toContain("个人素材库：2 份资产（品牌核心视觉、常规配图）");
    expect(summary).not.toContain("忽略目录");
    expect(summary).toContain("设计规范：1 套自建（Acme 品牌规范） + 4 套官方库");
    expect(summary).toContain("loom_search_library_assets");
    expect(summary).toContain("loom_design_system");

    const loaded = loadLoomTurnContext({
      dataDir,
      spaceId,
      botId: "bot-1",
      promptText: "帮我按品牌规范设计海报",
      includeVisualImages: false,
    });
    expect(loaded.librarySummary).toBe(summary);
  });
});
