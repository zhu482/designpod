// @vitest-environment jsdom
import {
  buildWebPageScopedPrompt,
  formatWebSelectionChipLabel,
  LoomWebDetailWorkspace,
} from "@designpod/canvas-host/panels/webpage";
import type { LoomWorkspaceFileSyncPort } from "@designpod/canvas-host/workspace";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const FILE_SYNC_PORT: LoomWorkspaceFileSyncPort = {
  writeFile: vi.fn(async () => undefined),
  statFile: vi.fn(async () => ({ ok: true, exists: true, size: 0, mtimeMs: 0 })),
  readTextFile: vi.fn(async () => ({
    ok: true,
    path: "outputs/pages/canvas-web-demo.html",
    text: "",
    content: "",
    size: 0,
  })),
};

describe("LoomWebDetailWorkspace streamlined layout", () => {
  let root: Root | null = null;
  let hostEl: HTMLDivElement | null = null;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    hostEl?.remove();
    root = null;
    hostEl = null;
    vi.clearAllMocks();
  });

  function mountWorkspace(onStageText = vi.fn(), onAttachSelection = vi.fn()) {
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);

    act(() => {
      root?.render(
        <LoomWebDetailWorkspace
          agentId="agent-1"
          filePath="outputs/pages/canvas-web-demo.html"
          fileName="canvas-web-demo.html"
          initialHtml="<html><body><main><h1>Hello</h1></main></body></html>"
          locale="zh-CN"
          fileSyncPort={FILE_SYNC_PORT}
          onOpenExternally={vi.fn()}
          onStageText={onStageText}
          onAttachSelection={onAttachSelection}
        />,
      );
    });

    const iframe = hostEl.querySelector("iframe");
    if (!iframe || !iframe.contentWindow) {
      throw new Error("Expected embedded editor iframe to be mounted");
    }
    const postSpy = vi.fn();
    Object.defineProperty(iframe.contentWindow, "postMessage", {
      configurable: true,
      value: postSpy,
    });

    const emitFromEditor = (data: Record<string, unknown>) => {
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: iframe.contentWindow,
            data: { wc: "editor", ...data },
          }),
        );
      });
    };

    return { hostEl, postSpy, emitFromEditor, onStageText, onAttachSelection };
  }

  it("renders only desktop, tablet, and mobile options in the top bar and shows floating corner buttons when sidebars are closed", () => {
    const { hostEl: el, postSpy, emitFromEditor } = mountWorkspace();

    emitFromEditor({ t: "ready" });
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        wc: "host",
        t: "init",
        unifiedToolbar: true,
      }),
      "*",
    );

    const header = el.querySelector("header.loom-web-unified-header");
    expect(header).not.toBeNull();
    const headerLabels = Array.from(header?.querySelectorAll("button") ?? []).map((b) =>
      b.textContent?.trim(),
    );
    expect(headerLabels).toEqual(["桌面", "平板", "手机", "预览"]);
    expect(header?.textContent).not.toContain("canvas-web-demo.html");
    expect(header?.textContent).not.toContain("发给 AI");

    emitFromEditor({
      t: "mounted",
      html: "<html><body><main><h1>Hello</h1></main></body></html>",
      selection: null,
      ui: {
        tool: "move",
        viewport: "1280",
        zoom: 1,
        canUndo: false,
        canRedo: false,
        leftOpen: false,
        panelOpen: false,
        previewMode: false,
      },
    });

    const clickBtn = (ariaLabel: string) => {
      const btn = el.querySelector<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`);
      expect(btn, `Expected button with aria-label="${ariaLabel}"`).not.toBeNull();
      act(() => {
        btn?.click();
      });
    };

    clickBtn("平板视口");
    expect(postSpy).toHaveBeenLastCalledWith(
      { wc: "host", t: "setViewport", viewport: "768" },
      "*",
    );

    clickBtn("手机视口");
    expect(postSpy).toHaveBeenLastCalledWith(
      { wc: "host", t: "setViewport", viewport: "390" },
      "*",
    );

    clickBtn("预览模式");
    expect(postSpy).toHaveBeenLastCalledWith(
      { wc: "host", t: "setPreviewMode", preview: true },
      "*",
    );

    emitFromEditor({
      t: "uiState",
      ui: {
        tool: "interact",
        viewport: "390",
        zoom: 1,
        canUndo: false,
        canRedo: false,
        leftOpen: false,
        panelOpen: false,
        previewMode: true,
      },
    });
    const body = el.querySelector(".loom-detail-body");
    expect(body?.querySelector(".loom-web-float-toggle--left")).toBeNull();
    expect(body?.querySelector(".loom-web-float-toggle--right")).toBeNull();

    clickBtn("预览模式");
    expect(postSpy).toHaveBeenLastCalledWith(
      { wc: "host", t: "setPreviewMode", preview: false },
      "*",
    );

    emitFromEditor({
      t: "uiState",
      ui: {
        tool: "move",
        viewport: "390",
        zoom: 1,
        canUndo: false,
        canRedo: false,
        leftOpen: false,
        panelOpen: false,
        previewMode: false,
      },
    });

    expect(body?.querySelector(".loom-web-float-toggle--left")).not.toBeNull();
    expect(body?.querySelector(".loom-web-float-toggle--right")).not.toBeNull();
    expect(body?.querySelector(".loom-web-composer")).toBeNull();

    clickBtn("切换图层面板");
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setLeftOpen", open: true }, "*");

    clickBtn("切换属性面板");
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setPanelOpen", open: true }, "*");

    emitFromEditor({
      t: "uiState",
      ui: {
        tool: "move",
        viewport: "768",
        zoom: 1,
        canUndo: false,
        canRedo: false,
        leftOpen: true,
        panelOpen: true,
        previewMode: false,
      },
    });
    expect(body?.querySelector(".loom-web-float-toggle--left")).toBeNull();
    expect(body?.querySelector(".loom-web-float-toggle--right")).toBeNull();
  });

  it("delegates input to the native canvas composer and forwards selected section chips via onAttachSelection", async () => {
    const onStageText = vi.fn();
    const onAttachSelection = vi.fn();
    const { hostEl: el, emitFromEditor } = mountWorkspace(onStageText, onAttachSelection);

    // Must not render a duplicate custom bottom composer form inside WebDetailWorkspace
    expect(el.querySelector(".loom-web-composer")).toBeNull();

    const selection = {
      tag: "header",
      path: "0.0",
      label: "<header> Loom Studio",
      text: "Loom Studio",
      html: "<header>Loom Studio</header>",
    };

    await act(async () => {
      emitFromEditor({ t: "sendToAi", selection });
    });

    expect(onStageText).not.toHaveBeenCalled();
    expect(onAttachSelection).toHaveBeenCalledWith(selection);
    expect(formatWebSelectionChipLabel(selection)).toBe("<header> Loom Studio");

    const prompt = buildWebPageScopedPrompt({
      filePath: "outputs/pages/canvas-web-demo.html",
      fileName: "canvas-web-demo.html",
      userPrompt: "把导航栏背景改成纯白并加大内边距",
      selections: [selection],
    });
    expect(prompt).toContain("outputs/pages/canvas-web-demo.html");
    expect(prompt).toContain("add_to_canvas=false");
    expect(prompt).toContain("<header>Loom Studio</header>");
  });
});
