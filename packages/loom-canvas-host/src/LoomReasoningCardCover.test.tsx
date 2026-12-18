// @vitest-environment jsdom

import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLoomCanvasUiHost } from "./LoomCanvasUiHost";
import type { LoomCanvasBackend } from "./types";
import { dispatchReasoningSaved } from "./whiteboard/paths";

describe("LoomReasoningCardCover live refresh", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reloads from empty placeholder to SVG preview and stats on loom:canvas-refresh-now", async () => {
    let fileExists = false;
    const populatedJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "述职逻辑图",
      updatedAt: "2026-12-18T12:00:00.000Z",
      children: [
        {
          id: "g1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [100, 100],
            [260, 160],
          ],
          fill: "#ffffff",
          strokeColor: "#18181b",
          text: { children: [{ text: "核心成果" }] },
        },
        {
          id: "a1",
          type: "arrow-line",
          strokeColor: "#78716c",
          points: [
            [260, 130],
            [340, 130],
          ],
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 1,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    const backend = {
      statFile: vi.fn(async () => ({
        exists: fileExists,
        size: fileExists ? populatedJson.length : 0,
        mtimeMs: fileExists ? 200 : 0,
      })),
      readTextFile: vi.fn(async () => ({
        content: populatedJson,
        size: populatedJson.length,
      })),
    } as unknown as LoomCanvasBackend;

    const onStatsChange = vi.fn();
    const uiHost = createLoomCanvasUiHost(backend, {
      agentId: "bot-1",
      locale: "zh-CN",
    });

    act(() => {
      root.render(
        uiHost.renderSketch!({
          nodeId: "basic-sketch-1",
          path: "outputs/whiteboards/canvas-basic-sketch-1.reasoning.json",
          selected: false,
          pending: true,
          onCreated: async () => undefined,
          onStatsChange,
        }),
      );
    });

    await vi.waitFor(() => {
      const cover = container.querySelector<HTMLElement>(".loom-reasoning-card-cover");
      expect(cover?.dataset.empty).toBe("true");
    });

    // Simulate AI finishing loom_whiteboard write to the exact same path
    fileExists = true;
    act(() => {
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        nodeIds: ["basic-sketch-1"],
        phase: "updated",
      });
    });

    const thumb = await vi.waitFor(() => {
      const img = container.querySelector<HTMLImageElement>("img.loom-reasoning-card-thumb");
      if (!img) throw new Error("waiting for refreshed whiteboard SVG thumbnail");
      return img;
    });
    expect(thumb.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(onStatsChange).toHaveBeenCalledWith("1 节点 · 1 连线");
  });

  it("clears thumbnail on manual empty save and reloads SVG on previewCleared save", async () => {
    const boardPath = "outputs/whiteboards/manual-sync.reasoning.json";
    let currentJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "手动编辑白板",
      updatedAt: "2026-12-18T12:00:00.000Z",
      children: [
        {
          id: "g1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [100, 100],
            [240, 160],
          ],
          fill: "#ffffff",
          strokeColor: "#18181b",
          text: { children: [{ text: "初始节点" }] },
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    const backend = {
      statFile: vi.fn(async () => ({ exists: true, size: currentJson.length, mtimeMs: 100 })),
      readTextFile: vi.fn(async () => ({ content: currentJson, size: currentJson.length })),
    } as unknown as LoomCanvasBackend;

    const onStatsChange = vi.fn();
    const uiHost = createLoomCanvasUiHost(backend, { agentId: "bot-1", locale: "zh-CN" });

    act(() => {
      root.render(
        uiHost.renderSketch!({
          nodeId: "sketch-manual",
          path: boardPath,
          selected: false,
          pending: false,
          onCreated: async () => undefined,
          onStatsChange,
        }),
      );
    });

    await vi.waitFor(() => {
      expect(container.querySelector("img.loom-reasoning-card-thumb")).not.toBeNull();
    });

    // 1. User clears all elements inside PlaitWhiteboard and saves
    act(() => {
      dispatchReasoningSaved({
        agentId: "bot-1",
        path: boardPath,
        previewPngPath: "",
        previewUpdated: false,
        previewCleared: true,
        isEmpty: true,
        aiContextPath: ".loom/reasoning-cache/test.md",
        updatedAt: "2026-12-18T12:01:00.000Z",
        stats: {
          notes: 0,
          mindmaps: 0,
          shapes: 0,
          connectors: 0,
          frames: 0,
          links: 0,
          attachments: 0,
          drawings: 0,
        },
      });
    });

    await vi.waitFor(() => {
      const cover = container.querySelector<HTMLElement>(".loom-reasoning-card-cover");
      expect(cover?.dataset.empty).toBe("true");
      expect(container.querySelector("img.loom-reasoning-card-thumb")).toBeNull();
    });

    // 2. User edits board and unmounts quickly (previewCleared without PNG capture)
    currentJson = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "手动编辑白板",
      updatedAt: "2026-12-18T12:02:00.000Z",
      children: [
        {
          id: "g2",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [120, 120],
            [280, 180],
          ],
          fill: "#ffffff",
          strokeColor: "#18181b",
          text: { children: [{ text: "新加的节点" }] },
        },
      ],
      stats: {
        notes: 0,
        mindmaps: 0,
        shapes: 1,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    act(() => {
      dispatchReasoningSaved({
        agentId: "bot-1",
        path: boardPath,
        previewPngPath: "",
        previewUpdated: false,
        previewCleared: true,
        isEmpty: false,
        aiContextPath: ".loom/reasoning-cache/test.md",
        updatedAt: "2026-12-18T12:02:00.000Z",
        stats: {
          notes: 0,
          mindmaps: 0,
          shapes: 1,
          connectors: 0,
          frames: 0,
          links: 0,
          attachments: 0,
          drawings: 0,
        },
      });
    });

    const reloaded = await vi.waitFor(() => {
      const img = container.querySelector<HTMLImageElement>("img.loom-reasoning-card-thumb");
      if (!img) throw new Error("waiting for reloaded SVG thumbnail");
      return img;
    });
    expect(decodeURIComponent(reloaded.getAttribute("src") ?? "")).toContain("新加的节点");
  });
});
