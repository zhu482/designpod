// @vitest-environment jsdom
import type { PlaitBoard, PlaitElement, PlaitTheme, ThemeColorMode, Viewport } from "@plait/core";
import React, { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockDrawnixHarness {
  children: PlaitElement[];
  selected: PlaitElement[];
  viewport: Viewport;
  pointer: string;
  board: PlaitBoard;
  onValueChange?: (children: PlaitElement[]) => void;
  onSelectionChange?: (selection: unknown) => void;
  onViewportChange?: (vp: Viewport) => void;
  onThemeChange?: (mode: ThemeColorMode) => void;
  onChange?: (data: unknown) => void;
  updateViewportOffsetMock: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
  insertChildNodeMock: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
  insertAbstractMock: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
}

const mockHarness: MockDrawnixHarness = (() => {
  const updateViewportOffsetMock = vi.fn<(...args: unknown[]) => void>();
  const insertChildNodeMock = vi.fn<(...args: unknown[]) => void>();
  const insertAbstractMock = vi.fn<(...args: unknown[]) => void>();
  const state: MockDrawnixHarness = {
    children: [],
    selected: [],
    viewport: { zoom: 1, origination: [0, 0] },
    pointer: "selection",
    board: {} as PlaitBoard,
    updateViewportOffsetMock,
    insertChildNodeMock,
    insertAbstractMock,
  };
  state.board = {
    get children() {
      return state.children;
    },
    set children(next: PlaitElement[]) {
      state.children = next;
    },
    get viewport() {
      return state.viewport;
    },
    set viewport(next: Viewport) {
      state.viewport = next;
    },
    get pointer() {
      return state.pointer;
    },
    set pointer(next: string) {
      state.pointer = next;
    },
    options: { readonly: false },
    selection: null,
    history: { undos: [], redos: [] },
    undo: vi.fn(),
    redo: vi.fn(),
    theme: { themeColorMode: "default" } as PlaitTheme,
    host: null,
  } as unknown as PlaitBoard;
  return state;
})();

vi.mock("../whiteboard/drawnix.vendor.css", () => ({}));

vi.mock("@plait-board/react-board", () => ({
  Wrapper: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { className: "mock-preview-wrapper" }, children),
  Board: () => React.createElement("div", { className: "mock-preview-board" }),
}));

vi.mock("@plait-board/mermaid-to-drawnix", () => ({
  parseMermaidToDrawnix: vi.fn(async () => ({
    elements: [
      {
        id: "m1",
        type: "geometry",
        shape: "rectangle",
        points: [
          [0, 0],
          [100, 50],
        ],
      },
    ],
  })),
}));

vi.mock("@drawnix/drawnix", () => {
  const Drawnix = (props: {
    value?: PlaitElement[];
    viewport?: Viewport;
    theme?: PlaitTheme;
    onValueChange?: (children: PlaitElement[]) => void;
    onSelectionChange?: (selection: unknown) => void;
    onViewportChange?: (vp: Viewport) => void;
    onThemeChange?: (mode: ThemeColorMode) => void;
    onChange?: (data: unknown) => void;
    afterInit?: (board: PlaitBoard) => void;
  }) => {
    mockHarness.children = props.value ? [...props.value] : [];
    if (props.viewport) mockHarness.viewport = props.viewport;
    mockHarness.onValueChange = props.onValueChange;
    mockHarness.onSelectionChange = props.onSelectionChange;
    mockHarness.onViewportChange = props.onViewportChange;
    mockHarness.onThemeChange = props.onThemeChange;
    mockHarness.onChange = props.onChange;

    React.useEffect(() => {
      props.afterInit?.(mockHarness.board);
    }, []);

    return React.createElement(
      "div",
      { className: "drawnix", "data-theme-mode": props.theme?.themeColorMode ?? "default" },
      React.createElement(
        "div",
        { className: "island draw-toolbar" },
        React.createElement(
          "div",
          { className: "stack stack_horizontal" },
          React.createElement("button", { type: "button", title: "思维导图 — M" }),
        ),
      ),
      React.createElement(
        "div",
        { className: "island popup-toolbar" },
        React.createElement("div", { className: "stack stack_horizontal" }),
      ),
      React.createElement(
        "div",
        { className: "plait-board-container theme-default" },
        React.createElement("svg", { className: "board-host-svg" }),
      ),
    );
  };
  return { Drawnix };
});

vi.mock("@plait/core", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    BoardTransforms: {
      updatePointerType: (_board: PlaitBoard, pointer: string) => {
        mockHarness.pointer = pointer;
      },
      updateZoom: vi.fn(),
      fitViewport: vi.fn(),
    },
    getSelectedElements: () => mockHarness.selected,
    updateViewportOffset: (...args: unknown[]) => {
      mockHarness.updateViewportOffsetMock(...args);
    },
    toImage: vi.fn(async () => "data:image/png;base64,AAAA"),
    toSvgData: vi.fn(async () => "<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
  };
});

vi.mock("@plait/mind", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const actualTransforms = (actual.MindTransforms ?? {}) as Record<string, unknown>;
  return {
    ...actual,
    canSetAbstract: (el: { isRoot?: boolean }) => !el?.isRoot,
    MindTransforms: {
      ...actualTransforms,
      insertChildNode: (...args: unknown[]) => {
        mockHarness.insertChildNodeMock(...args);
      },
      insertAbstract: (...args: unknown[]) => {
        mockHarness.insertAbstractMock(...args);
      },
    },
  };
});

import { DESIGNPOD_REASONING_SAVED_EVENT } from "../whiteboard";
import type { LoomReasoningWritePort } from "./ReasoningDetailWorkspace";
import { LoomReasoningDetailWorkspace } from "./ReasoningDetailWorkspace";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function buildV3BoardContent(): string {
  return JSON.stringify({
    format: "loom-whiteboard-v3",
    title: "Test Board",
    updatedAt: "2026-12-07T00:00:00.000Z",
    children: [
      {
        id: "mind_root",
        type: "mind",
        isRoot: true,
        layout: "right",
        points: [[200, 180]],
        data: { topic: { children: [{ text: "中心主题" }] } },
        children: [
          {
            id: "mind_child_1",
            type: "mind_child",
            data: { topic: { children: [{ text: "分支 1" }] } },
            children: [],
          },
        ],
      },
    ],
    viewport: { zoom: 1, origination: [0, 0] },
    theme: { themeColorMode: "default" },
    aiContextMarkdown: "# Test Board",
    stats: {
      notes: 0,
      mindmaps: 2,
      shapes: 0,
      connectors: 0,
      frames: 0,
      links: 0,
      attachments: 0,
      drawings: 0,
    },
  });
}

function createFakePort(): {
  port: LoomReasoningWritePort;
  writes: Array<{ path: string; text: string }>;
  binaryWrites: Array<{ path: string; base64: string }>;
} {
  const writes: Array<{ path: string; text: string }> = [];
  const binaryWrites: Array<{ path: string; base64: string }> = [];
  const port: LoomReasoningWritePort = {
    readTextFile: vi.fn(async () => ({ content: buildV3BoardContent(), mtimeMs: 1, size: 100 })),
    writeFile: vi.fn(async ({ path, text }) => {
      writes.push({ path, text });
      return { ok: true };
    }),
    writeBase64File: vi.fn(async ({ path, base64 }) => {
      binaryWrites.push({ path, base64 });
      return { ok: true };
    }),
    statFile: vi.fn(async () => ({ exists: true, mtimeMs: 1, size: 100 })),
  };
  return { port, writes, binaryWrites };
}

beforeEach(() => {
  vi.useFakeTimers();
  mockHarness.children = [];
  mockHarness.selected = [];
  mockHarness.viewport = { zoom: 1, origination: [0, 0] };
  mockHarness.pointer = "hand";
  mockHarness.updateViewportOffsetMock.mockClear();
  mockHarness.insertChildNodeMock.mockClear();
  mockHarness.insertAbstractMock.mockClear();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("LoomReasoningDetailWorkspace (Drawnix)", () => {
  it("keeps pan/zoom zero-write, persists loom-whiteboard-v3 + theme, exposes mindmap bar, and exports to AI", async () => {
    const { port, writes, binaryWrites } = createFakePort();
    const onSaved = vi.fn();
    const savedEvents: unknown[] = [];
    const offEvent = (e: Event) => savedEvents.push((e as CustomEvent).detail);
    window.addEventListener(DESIGNPOD_REASONING_SAVED_EVENT, offEvent);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root?.render(
        React.createElement(LoomReasoningDetailWorkspace, {
          agentId: "agent-1",
          filePath: "boards/demo.reasoning.json",
          initialRawContent: buildV3BoardContent(),
          isActive: true,
          locale: "zh-CN",
          fileSyncPort: port,
          onStageText: vi.fn(),
          onSaved,
        }),
      );
    });

    // Drawnix mounts inside .loom-wb-root with unified 44px .loom-detail-header (no left title block),
    // default selection pointer, Ethereal Mist Obsidian mindmap theme colors, and hidden scrollbars
    expect(host.querySelector(".loom-wb-root .drawnix")).not.toBeNull();
    expect(host.querySelector(".loom-detail-header.loom-wb-unified-header")).not.toBeNull();
    expect(host.querySelector(".loom-detail-title")).toBeNull();
    expect(host.querySelector(".loom-wb-header-right")).not.toBeNull();
    expect(mockHarness.pointer).toBe("selection");
    expect(mockHarness.board.options.hideScrollbar).toBe(true);
    expect(mockHarness.children.length).toBeGreaterThan(0);

    // 1. Pan/zoom only -> zero whiteboard disk writes & live HUD zoom readout updates imperatively
    await act(async () => {
      mockHarness.onViewportChange?.({ zoom: 1.45, origination: [180, -90] });
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(writes.filter((w) => w.path !== ".loom/live-focus.json")).toHaveLength(0);
    expect(binaryWrites).toHaveLength(0);
    const hudZoomBtn = host.querySelector<HTMLButtonElement>(".loom-wb-hud-zoom-btn");
    expect(hudZoomBtn?.textContent).toBe("145%");

    // Bottom-left unified main-canvas HUD switches background style & tone cleanly
    const appearanceBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="画布外观与缩放"]',
    );
    expect(appearanceBtn).not.toBeNull();
    await act(async () => {
      appearanceBtn?.click();
    });
    const gridBtn = Array.from(host.querySelectorAll(".loom-wb-hud-seg-btn")).find(
      (btn) => btn.textContent?.trim() === "网格",
    ) as HTMLButtonElement | undefined;
    const mistBtn = Array.from(host.querySelectorAll(".loom-wb-hud-seg-btn")).find(
      (btn) => btn.textContent?.trim() === "雾灰",
    ) as HTMLButtonElement | undefined;
    await act(async () => {
      gridBtn?.click();
      mistBtn?.click();
    });
    const wbRoot = host.querySelector<HTMLElement>(".loom-wb-root");
    expect(wbRoot?.dataset.canvasPattern).toBe("grid");
    expect(wbRoot?.dataset.canvasTone).toBe("default");

    // Drawnix toolbar titles are promoted to instant hover bubbles (`data-wb-tip`)
    const mindToolBtn = host.querySelector<HTMLButtonElement>(".draw-toolbar button");
    expect(mindToolBtn?.getAttribute("data-wb-tip")).toBe("思维导图 — M");
    expect(mindToolBtn?.hasAttribute("title")).toBe(false);

    // Import Mermaid trigger is portaled onto top dock and opens ODB-native modal (zero Drawnix copy)
    const mermaidTrigger = host.querySelector<HTMLButtonElement>(".loom-wb-mermaid-trigger");
    expect(mermaidTrigger?.getAttribute("data-wb-tip")).toBe("导入 Mermaid");
    await act(async () => {
      mermaidTrigger?.click();
      await Promise.resolve();
    });
    const mermaidDialog = document.body.querySelector(".loom-wb-modal");
    expect(mermaidDialog).not.toBeNull();
    expect(mermaidDialog?.textContent).toContain("导入 Mermaid 图表");
    expect(mermaidDialog?.textContent).not.toContain("Drawnix");
    const closeDialogBtn = mermaidDialog?.querySelector<HTMLButtonElement>(".loom-wb-modal-close");
    await act(async () => {
      closeDialogBtn?.click();
    });
    expect(document.body.querySelector(".loom-wb-modal")).toBeNull();

    // Export button is portaled onto top-center dock (PNG + SVG only; no top-right More or Clear)
    expect(host.querySelector(".loom-wb-more-btn")).toBeNull();
    const exportTrigger = host.querySelector<HTMLButtonElement>(
      ".draw-toolbar .loom-wb-export-trigger",
    );
    expect(exportTrigger?.getAttribute("data-wb-tip")).toBe("导出");
    await act(async () => {
      exportTrigger?.click();
    });
    const exportMenu = host.querySelector(".loom-wb-export-menu");
    expect(exportMenu).not.toBeNull();
    expect(exportMenu?.textContent).toContain("导出 PNG 图片");
    expect(exportMenu?.textContent).toContain("导出 SVG 矢量");
    expect(exportMenu?.textContent).not.toContain("清空白板");
    await act(async () => {
      exportTrigger?.click();
    });
    expect(host.querySelector(".loom-wb-export-menu")).toBeNull();

    // 2. Selecting a mindmap child node merges ONLY Add Child + Summary into .popup-toolbar (no bottom bar)
    const rootMind = mockHarness.children[0] as PlaitElement & { children?: PlaitElement[] };
    const childMind = rootMind.children?.[0] as PlaitElement;
    mockHarness.selected = [childMind];
    await act(async () => {
      mockHarness.onSelectionChange?.({ anchor: [0, 0], focus: [10, 10] });
    });
    expect(host.querySelector(".loom-wb-mind-bar")).toBeNull();
    const popupBar = host.querySelector(".popup-toolbar");
    const addChildBtn = popupBar?.querySelector<HTMLButtonElement>(
      'button[aria-label="添加子节点"]',
    );
    const addSummaryBtn = popupBar?.querySelector<HTMLButtonElement>(
      'button[aria-label="添加概要"]',
    );
    expect(addChildBtn?.getAttribute("data-wb-tip")).toBe("添加子节点 — Tab");
    expect(addSummaryBtn?.getAttribute("data-wb-tip")).toBe("添加概要");
    await act(async () => {
      addChildBtn?.click();
      addSummaryBtn?.click();
    });
    expect(mockHarness.insertChildNodeMock).toHaveBeenCalledTimes(1);
    expect(mockHarness.insertAbstractMock).toHaveBeenCalledTimes(1);

    // 3. Mutate board children -> triggers debounced loom-whiteboard-v3 + md + png save
    await act(async () => {
      mockHarness.onValueChange?.([...mockHarness.children]);
      await vi.advanceTimersByTimeAsync(1350);
    });
    const boardWrite = writes.find((w) => w.path === "boards/demo.reasoning.json");
    expect(boardWrite).toBeDefined();
    expect(boardWrite?.text).toContain("loom-whiteboard-v3");
    expect(writes.some((w) => w.path.endsWith(".md"))).toBe(true);
    expect(binaryWrites.some((w) => w.path.endsWith(".png"))).toBe(true);
    expect(onSaved).toHaveBeenCalled();
    expect(savedEvents.length).toBeGreaterThan(0);

    // 4. Top-right Send-to-AI pill is removed; icon-only AI button lives inside floating .popup-toolbar
    expect(host.querySelector(".loom-wb-header-right .loom-wb-ai-btn")).toBeNull();
    expect(host.querySelector(".loom-wb-header-right .loom-wb-sel-btn")).toBeNull();
    const sendSelBtn = popupBar?.querySelector<HTMLButtonElement>(".loom-wb-popup-ai-icon-btn");
    expect(sendSelBtn).not.toBeNull();
    expect(sendSelBtn?.getAttribute("data-wb-tip")).toBe("将所选内容发给 AI");
    await act(async () => {
      sendSelBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(writes.some((w) => w.path.includes("-sel-") && w.path.endsWith(".md"))).toBe(true);
    expect(binaryWrites.some((w) => w.path.includes("-sel-") && w.path.endsWith(".png"))).toBe(
      true,
    );

    // Multi-selection updates tooltip count right inside floating .popup-toolbar icon button
    mockHarness.selected = [rootMind, childMind];
    await act(async () => {
      mockHarness.onSelectionChange?.({ anchor: [0, 0], focus: [100, 100] });
    });
    expect(
      popupBar?.querySelector(".loom-wb-popup-ai-icon-btn")?.getAttribute("data-wb-tip"),
    ).toContain("2 项");

    // 6. Keep-alive isActive false -> true syncs viewport offset
    await act(async () => {
      root?.render(
        React.createElement(LoomReasoningDetailWorkspace, {
          agentId: "agent-1",
          filePath: "boards/demo.reasoning.json",
          initialRawContent: buildV3BoardContent(),
          isActive: false,
          locale: "zh-CN",
          fileSyncPort: port,
          onStageText: vi.fn(),
        }),
      );
    });
    await act(async () => {
      root?.render(
        React.createElement(LoomReasoningDetailWorkspace, {
          agentId: "agent-1",
          filePath: "boards/demo.reasoning.json",
          initialRawContent: buildV3BoardContent(),
          isActive: true,
          locale: "zh-CN",
          fileSyncPort: port,
          onStageText: vi.fn(),
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120);
    });
    expect(mockHarness.updateViewportOffsetMock).toHaveBeenCalled();

    window.removeEventListener(DESIGNPOD_REASONING_SAVED_EVENT, offEvent);
  });

  it("attaches selected nested mindmap branch into native bottom composer and registers flushSave", async () => {
    const { port } = createFakePort();
    const attached: Array<{ path: string; label: string; text: string }> = [];
    let registeredFlush: (() => Promise<void>) | null = null;

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root?.render(
        React.createElement(LoomReasoningDetailWorkspace, {
          agentId: "agent-1",
          filePath: "boards/demo.reasoning.json",
          initialRawContent: buildV3BoardContent(),
          isActive: true,
          locale: "zh-CN",
          fileSyncPort: port,
          onStageText: vi.fn(),
          onAttachSelection: (sel) => attached.push(sel),
          onRegisterFlushSave: (fn) => {
            registeredFlush = fn;
          },
        }),
      );
    });

    expect(typeof registeredFlush).toBe("function");

    const rootMind = mockHarness.children[0] as PlaitElement & { children?: PlaitElement[] };
    const childMind = rootMind.children?.[0] as PlaitElement;
    mockHarness.selected = [childMind];
    await act(async () => {
      mockHarness.onSelectionChange?.({ anchor: [0, 0], focus: [10, 10] });
    });

    const sendSelBtn = host.querySelector<HTMLButtonElement>(
      ".popup-toolbar .loom-wb-popup-ai-icon-btn",
    );
    expect(sendSelBtn).not.toBeNull();
    await act(async () => {
      sendSelBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(attached).toHaveLength(1);
    expect(attached[0]?.path.startsWith("wb-selection:")).toBe(true);
    expect(attached[0]?.text).toContain("分支 1");
  });
});
