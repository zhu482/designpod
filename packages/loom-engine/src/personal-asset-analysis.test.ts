import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isAutoSummarizableAssetKind,
  LoomPersonalAssetAnalysisService,
} from "./personal-asset-analysis.js";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";

const PNG_A = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const PNG_B = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR42mP8z8AARAwMDAwABf8B/0s2L08AAAAASUVORK5CYII=",
  "base64",
);

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

function createStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-pa-analysis-"));
  const store = new LoomPersonalAssetStore(dir);
  cleanups.push(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

describe("LoomPersonalAssetAnalysisService (2x2 visual pipeline)", () => {
  it("only auto-summarizes image, webpage, and slides (skips folders and unsupported kinds)", () => {
    expect(isAutoSummarizableAssetKind("image")).toBe(true);
    expect(isAutoSummarizableAssetKind("webpage")).toBe(true);
    expect(isAutoSummarizableAssetKind("slides")).toBe(true);
    expect(isAutoSummarizableAssetKind("folder")).toBe(false);
    expect(isAutoSummarizableAssetKind("video")).toBe(false);
    expect(isAutoSummarizableAssetKind("audio")).toBe(false);
    expect(isAutoSummarizableAssetKind("file")).toBe(false);

    const store = createStore();
    const runPrompt = vi.fn(async () => "{}");
    const service = new LoomPersonalAssetAnalysisService({
      store,
      runPrompt,
      batchWindowMs: 0,
    });

    const folder = store.create({ name: "My Folder", kind: "folder" });
    const video = store.create(
      { name: "clip.mp4", kind: "video" },
      { bytes: Buffer.from("fake-video"), filename: "clip.mp4", mime: "video/mp4" },
    );
    service.onAssetSaved(folder);
    service.onAssetSaved(video);

    expect(store.countQueuedAnalysisJobs()).toBe(0);
    expect(runPrompt).not.toHaveBeenCalled();
  });

  it("batches multiple visual assets into one 2x2 contact sheet LLM call and persists L0 colors", async () => {
    const store = createStore();
    const a1 = store.create(
      { name: "Coffee Cup", kind: "image" },
      { bytes: PNG_A, filename: "cup.png", mime: "image/png" },
    );
    const a2 = store.create(
      { name: "Landing Hero", kind: "webpage" },
      {
        bytes: Buffer.from(
          "<html><head><title>Studio</title></head><body><h1>Calm UI</h1></body></html>",
        ),
        filename: "hero.html",
        mime: "text/html",
      },
    );

    const runPrompt = vi.fn(async (prompt: string, imagePaths?: readonly string[]) => {
      expect(imagePaths?.length).toBe(1);
      expect(prompt).toContain("#1");
      expect(prompt).toContain("#2");
      return JSON.stringify({
        items: [
          {
            slot: 1,
            description: "极简胡桃木桌面上的哑光黑咖啡杯",
            style: "自然光极简静物",
            usage: "生活方式产品首图",
            aiTags: ["咖啡杯", "胡桃木", "静物"],
            ocrText: "",
            taxonomy: {
              assetRole: "real-product",
              slotFit: "hero-visual",
              cleanliness: "clean-no-text",
              tone: "light",
              colorHue: "neutral",
              style: ["minimal"],
              density: "airy",
            },
          },
          {
            slot: 2,
            description: "浅色高留白工作室官网首屏，极细线网格卡片",
            style: "浅雾细线极简",
            usage: "SaaS 落地页首屏参考",
            aiTags: ["极细线", "工作室官网", "高留白"],
            ocrText: "Calm UI",
            taxonomy: {
              assetRole: "ui-screenshot",
              slotFit: "hero-visual",
              cleanliness: "minimal-brand-text",
              tone: "light",
              colorHue: "neutral",
              style: ["minimal"],
              density: "airy",
            },
          },
        ],
      });
    });

    const composeContactSheet = vi.fn(async (tiles: ReadonlyArray<{ slot: number }>) => ({
      bytes: PNG_B,
      mime: "image/jpeg",
      slots: tiles.map((t) => t.slot),
    }));
    const extractPalette = vi.fn(async () => ({
      colors: [{ hex: "#F5F2EB", weight: 0.7 }],
      tone: "light" as const,
    }));
    const renderVisualPreview = vi.fn(async () => ({ bytes: PNG_B, mime: "image/jpeg" }));

    const service = new LoomPersonalAssetAnalysisService({
      store,
      runPrompt,
      composeContactSheet,
      extractPalette,
      renderVisualPreview,
      batchWindowMs: 0,
    });

    store.enqueueAnalysisJob(a1.id, a1.versions[0]!.id, "metadata");
    store.enqueueAnalysisJob(a2.id, a2.versions[0]!.id, "metadata");
    service.start();

    await vi.waitFor(() => {
      expect(store.getAnalysisState(a1.id).metadataStatus).toBe("ready");
      expect(store.getAnalysisState(a2.id).metadataStatus).toBe("ready");
    });

    // Both assets were analyzed in a single 2x2 contact sheet call.
    expect(runPrompt).toHaveBeenCalledTimes(1);
    expect(composeContactSheet).toHaveBeenCalledTimes(1);

    const updated1 = store.read(a1.id);
    const updated2 = store.read(a2.id);
    expect(updated1.description).toContain("咖啡杯");
    expect(updated1.versions[0]?.imageMetadata?.colors[0]?.hex).toBe("#F5F2EB");
    expect(updated2.style).toBe("浅雾细线极简");
    expect(updated2.taxonomy?.tone).toBe("light");
  });

  it("reuses metadata with zero LLM calls on identical content hash and allows manual overwrite", async () => {
    const store = createStore();
    const first = store.create(
      { name: "Original", kind: "image" },
      { bytes: PNG_A, filename: "orig.png", mime: "image/png" },
    );
    store.applyAnalysisMetadata(first.id, first.versions[0]!.id, {
      description: "老描述：原图静物",
      style: "极简静物",
      aiTags: ["静物", "哑光"],
    });

    const dup = store.create(
      { name: "Duplicate", kind: "image" },
      { bytes: PNG_A, filename: "dup.png", mime: "image/png" },
    );

    const runPrompt = vi.fn(async () =>
      JSON.stringify({
        description: "全新手动重跑描述：暖光木质纹理产品图",
        style: "暖光写实",
        usage: "详情页主图",
        aiTags: ["木质", "暖光"],
        ocrText: "",
      }),
    );

    const service = new LoomPersonalAssetAnalysisService({
      store,
      runPrompt,
      batchWindowMs: 0,
    });
    service.start();
    service.onAssetSaved(dup);

    await vi.waitFor(() => {
      expect(store.getAnalysisState(dup.id).metadataStatus).toBe("ready");
    });
    // Zero LLM calls on duplicate hash.
    expect(runPrompt).not.toHaveBeenCalled();
    expect(store.read(dup.id).description).toBe("老描述：原图静物");

    // Manual re-analyze overwrites stale AI description & style.
    service.enqueue(dup.id, "metadata", { overwriteExisting: true });
    await vi.waitFor(() => {
      expect(runPrompt).toHaveBeenCalledTimes(1);
      expect(store.read(dup.id).description).toContain("全新手动重跑描述");
    });
    expect(store.read(dup.id).style).toBe("暖光写实");
  });

  it("never decodes binary .pptx ZIP bytes into garbled UTF-8 text", async () => {
    const store = createStore();
    const fakeZipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x14, 0x00, 0x08, 0x00]);
    const pptx = store.create(
      { name: "Q3 Review.pptx", kind: "slides" },
      {
        bytes: fakeZipBytes,
        filename: "Q3 Review.pptx",
        mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
    );
    let capturedPrompt = "";
    const service = new LoomPersonalAssetAnalysisService({
      store,
      runPrompt: async (prompt) => {
        capturedPrompt = prompt;
        return JSON.stringify({
          description: "Q3 季度复盘演示文稿",
          style: "",
          usage: "管理层汇报",
          aiTags: ["Q3复盘"],
        });
      },
      batchWindowMs: 0,
    });
    service.start();
    service.enqueue(pptx.id, "metadata");
    await vi.waitFor(() => {
      expect(store.getAnalysisState(pptx.id).metadataStatus).toBe("ready");
    });
    expect(capturedPrompt).not.toContain("PK\u0003\u0004");
    expect(capturedPrompt).toContain("Q3 Review.pptx");
  });

  it("fails the entire visual batch immediately on fatal model config errors instead of retrying each tile", async () => {
    const store = createStore();
    const a1 = store.create(
      { name: "Shot A", kind: "image" },
      { bytes: PNG_A, filename: "a.png", mime: "image/png" },
    );
    const a2 = store.create(
      { name: "Shot B", kind: "image" },
      { bytes: PNG_B, filename: "b.png", mime: "image/png" },
    );

    const runPrompt = vi.fn(async () => {
      const err = new Error("当前默认模型不支持识图") as Error & { code: string };
      err.code = "vision_unsupported";
      throw err;
    });
    const composeContactSheet = vi.fn(async (tiles: ReadonlyArray<{ slot: number }>) => ({
      bytes: PNG_B,
      mime: "image/jpeg",
      slots: tiles.map((t) => t.slot),
    }));

    const service = new LoomPersonalAssetAnalysisService({
      store,
      runPrompt,
      composeContactSheet,
      batchWindowMs: 0,
    });

    store.enqueueAnalysisJob(a1.id, a1.versions[0]!.id, "metadata");
    store.enqueueAnalysisJob(a2.id, a2.versions[0]!.id, "metadata");
    service.start();

    await vi.waitFor(() => {
      expect(store.getAnalysisState(a1.id).metadataStatus).toBe("failed");
      expect(store.getAnalysisState(a2.id).metadataStatus).toBe("failed");
    });

    expect(runPrompt).toHaveBeenCalledTimes(1);
    expect(store.getAnalysisState(a1.id).metadataError).toContain("不支持识图");
    expect(store.getAnalysisState(a2.id).metadataError).toContain("不支持识图");
  });
});
