// @vitest-environment jsdom
import type { LoomPresentationWorkspacePort } from "@designpod/canvas-host/panels/presentation";
import {
  buildPresentationScopedPrompt,
  LoomPresentationDetailWorkspace,
} from "@designpod/canvas-host/panels/presentation";
import { formatWebSelectionChipLabel } from "@designpod/canvas-host/panels/webpage";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const DECK_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>季度复盘汇报</title></head>
<body>
  <section class="loom-slide" data-slide-id="slide-1" data-slide-title="封面页">
    <div style="padding:48px"><h1>季度复盘汇报</h1><p>核心结论与下一步计划</p></div>
  </section>
  <section class="loom-slide" data-slide-id="slide-2" data-slide-title="关键指标">
    <div style="padding:48px"><h2>核心指标增长</h2></div>
  </section>
</body>
</html>`;

const PRESENTATION_PORT: LoomPresentationWorkspacePort = {
  writeFile: vi.fn(async () => undefined),
  statFile: vi.fn(async () => ({ ok: true, exists: true, size: 0, mtimeMs: 0 })),
  readTextFile: vi.fn(async () => ({
    ok: true,
    path: "outputs/presentations/canvas-ppt-demo.html",
    text: DECK_HTML,
    content: DECK_HTML,
    size: DECK_HTML.length,
  })),
  writeBase64File: vi.fn(async () => ({ ok: true })),
  exportHtmlPdf: vi.fn(async () => ({ saved: true })),
  saveBinaryFile: vi.fn(async () => ({ saved: true })),
};

describe("LoomPresentationDetailWorkspace streamlined layout", () => {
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

  function mountWorkspace(
    onStageText = vi.fn(),
    onAttachSelection = vi.fn(),
    onSlideScopeChange = vi.fn(),
  ) {
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);

    act(() => {
      root?.render(
        <LoomPresentationDetailWorkspace
          agentId="agent-1"
          filePath="outputs/presentations/canvas-ppt-demo.html"
          fileName="canvas-ppt-demo.html"
          initialHtml={DECK_HTML}
          locale="zh-CN"
          presentationPort={PRESENTATION_PORT}
          onOpenExternally={vi.fn()}
          onStageText={onStageText}
          onAttachSelection={onAttachSelection}
          onSlideScopeChange={onSlideScopeChange}
        />,
      );
    });

    const iframe = hostEl.querySelector(".loom-ppt-editor-wrap iframe") as HTMLIFrameElement | null;
    if (!iframe || !iframe.contentWindow) {
      throw new Error("Expected embedded presentation editor iframe to be mounted");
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

    return { hostEl, postSpy, emitFromEditor, onStageText, onAttachSelection, onSlideScopeChange };
  }

  it("renders streamlined header, supports unified rail/inspector floating toggles and speaker notes drawer", async () => {
    const { hostEl: el, postSpy, emitFromEditor } = mountWorkspace();

    emitFromEditor({ t: "ready" });
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        wc: "host",
        t: "init",
        mode: "presentation",
      }),
      "*",
    );

    const header = el.querySelector("header.loom-ppt-unified-header");
    expect(header).not.toBeNull();
    const centerLabels = Array.from(
      header?.querySelectorAll(".loom-ppt-header-center button") ?? [],
    ).map((b) => b.textContent?.trim());
    const rightLabels = Array.from(
      header?.querySelectorAll(".loom-ppt-header-right button") ?? [],
    ).map((b) => b.textContent?.trim());
    expect(centerLabels).toEqual(["布局16:9", "图形", "文字", "区块", "插图"]);
    expect(rightLabels).toEqual(["演讲者注释", "导出", "放映"]);
    expect(header?.textContent).not.toContain("主题");
    expect(header?.textContent).not.toContain("1 / 2");
    expect(header?.textContent).not.toContain("canvas-ppt-demo.html");
    expect(header?.textContent).not.toContain("发给 AI");

    // Verify "布局" aspect ratio switcher updates bridge size, thumbnails, and deck HTML
    const ratioTrigger = header?.querySelector<HTMLButtonElement>(
      'button[aria-label="画布比例布局"]',
    );
    expect(ratioTrigger).not.toBeNull();
    act(() => {
      ratioTrigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const ratioItems = Array.from(document.body.querySelectorAll('[role="menuitem"]'));
    const ratio43Item = ratioItems.find((item) => item.textContent?.includes("4:3")) as
      | HTMLElement
      | undefined;
    expect(ratio43Item).toBeDefined();
    await act(async () => {
      ratio43Item?.click();
      await Promise.resolve();
    });
    expect(postSpy).toHaveBeenCalledWith(
      { wc: "host", t: "setSlideSize", width: 1024, height: 768 },
      "*",
    );
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ wc: "host", t: "loadSlide" }),
      "*",
    );
    expect(ratioTrigger?.textContent).toContain("4:3");
    const firstThumbFrame = el.querySelector<HTMLElement>(".loom-ppt-thumb-frame");
    expect(firstThumbFrame?.style.aspectRatio).toBe("1024 / 768");
    expect(PRESENTATION_PORT.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "outputs/presentations/canvas-ppt-demo.html",
        text: expect.stringContaining('<meta name="loom-presentation-ratio" content="4:3"'),
      }),
    );

    // Clicking "文字" activates/toggles Windcraft text tool via bridge
    const textBtn = header?.querySelector<HTMLButtonElement>('button[aria-label="插入文字"]');
    expect(textBtn).not.toBeNull();
    act(() => {
      textBtn?.click();
    });
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setTool", tool: "text" }, "*");
    emitFromEditor({ t: "uiState", ui: { tool: "text" } });
    expect(textBtn?.getAttribute("aria-pressed")).toBe("true");
    const toolHint = el.querySelector(".loom-ppt-tool-hint");
    expect(toolHint?.textContent).toContain("点击或拖拽以放置文字");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setTool", tool: "move" }, "*");
    emitFromEditor({ t: "uiState", ui: { tool: "move" } });
    expect(el.querySelector(".loom-ppt-tool-hint")).toBeNull();

    // Verify "区块" dropdown inserts a block via insertBlock bridge message
    const blockTrigger = header?.querySelector<HTMLButtonElement>('button[aria-label="插入区块"]');
    expect(blockTrigger).not.toBeNull();
    act(() => {
      blockTrigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const menuItems = Array.from(document.body.querySelectorAll('[role="menuitem"]'));
    expect(menuItems.some((item) => item.textContent?.includes("主标题"))).toBe(true);
    const headingItem = menuItems.find((item) => item.textContent?.includes("主标题")) as
      | HTMLElement
      | undefined;
    act(() => {
      headingItem?.click();
    });
    expect(postSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wc: "host",
        t: "insertBlock",
      }),
      "*",
    );

    // Left slide rail collapse -> shows .loom-web-float-toggle--left
    const hideRailBtn = el.querySelector<HTMLButtonElement>('button[aria-label="收起页面栏"]');
    expect(hideRailBtn).not.toBeNull();
    act(() => {
      hideRailBtn?.click();
    });
    const showRailBtn = el.querySelector<HTMLButtonElement>(".loom-web-float-toggle--left");
    expect(showRailBtn).not.toBeNull();
    act(() => {
      showRailBtn?.click();
    });
    expect(el.querySelector(".loom-web-float-toggle--left")).toBeNull();

    // Right inspector collapse -> shows .loom-web-float-toggle--right and clicking calls setPanelOpen(true)
    emitFromEditor({ t: "panelState", open: false, width: 0 });
    const showPanelBtn = el.querySelector<HTMLButtonElement>(".loom-web-float-toggle--right");
    expect(showPanelBtn).not.toBeNull();
    act(() => {
      showPanelBtn?.click();
    });
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setPanelOpen", open: true }, "*");

    emitFromEditor({ t: "panelState", open: true, width: 288 });
    expect(el.querySelector(".loom-web-float-toggle--right")).toBeNull();

    // Speaker notes toggle renders drawer cleanly inside .loom-ppt-bottom-dock
    const notesBtn = el.querySelector<HTMLButtonElement>('button[aria-label="演讲者注释"]');
    expect(el.querySelector(".loom-ppt-notes-drawer")).toBeNull();
    act(() => {
      notesBtn?.click();
    });
    expect(el.querySelector(".loom-ppt-bottom-dock .loom-ppt-notes-drawer")).not.toBeNull();
  });

  it("delegates input to native canvas composer, reports slide scope, forwards selections and Alt key", async () => {
    const onStageText = vi.fn();
    const onAttachSelection = vi.fn();
    const onSlideScopeChange = vi.fn();
    const {
      hostEl: el,
      postSpy,
      emitFromEditor,
    } = mountWorkspace(onStageText, onAttachSelection, onSlideScopeChange);

    emitFromEditor({ t: "ready" });

    // Must not render a duplicate custom bottom composer form inside PresentationDetailWorkspace
    expect(el.querySelector(".loom-web-composer")).toBeNull();

    // Reports active slide scope so native canvas composer stays scoped to this deck/slide
    expect(onSlideScopeChange).toHaveBeenCalledWith(
      expect.objectContaining({
        slideIndex: 0,
        totalSlides: 2,
        slideTitle: "封面页",
        displayTitle: "季度复盘汇报",
      }),
    );

    // Verify top-level Alt / Option forwarding for Figma distance measuring
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
    });
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setAltKey", down: true }, "*");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
    });
    expect(postSpy).toHaveBeenLastCalledWith({ wc: "host", t: "setAltKey", down: false }, "*");

    const selection = {
      tag: "h1",
      path: "0.0",
      label: "<h1> 季度复盘汇报",
      text: "季度复盘汇报",
      html: "<h1>季度复盘汇报</h1>",
    };

    await act(async () => {
      emitFromEditor({ t: "sendToAi", selection });
    });

    expect(onStageText).not.toHaveBeenCalled();
    expect(onAttachSelection).toHaveBeenCalledWith(selection);
    expect(formatWebSelectionChipLabel(selection)).toBe("<h1> 季度复盘汇报");

    const scopedPrompt = buildPresentationScopedPrompt({
      filePath: "outputs/presentations/canvas-ppt-demo.html",
      fileName: "canvas-ppt-demo.html",
      slideIndex: 0,
      totalSlides: 2,
      slideTitle: "封面页",
      outline: "1. 封面页 / 2. 关键指标",
      userPrompt: "把主标题改成更有张力的深海蓝渐变卡片样式",
      selections: [selection],
    });
    expect(scopedPrompt).toContain("outputs/presentations/canvas-ppt-demo.html");
    expect(scopedPrompt).toContain("add_to_canvas=false");
    expect(scopedPrompt).toContain("<h1>季度复盘汇报</h1>");
    expect(scopedPrompt).toContain("把主标题改成更有张力的深海蓝渐变卡片样式");
  });

  it("defers sidebar thumbnail iframes until main editor paints and switches slides without re-posting thumbnail renders", () => {
    const { hostEl: el, postSpy, emitFromEditor } = mountWorkspace();

    // Before main editor paints, zero thumbnail iframes compete for CPU on initial load
    expect(el.querySelectorAll(".loom-ppt-rail-list iframe")).toHaveLength(0);

    emitFromEditor({ t: "ready" });
    emitFromEditor({ t: "painted" });

    // Once main editor paints, thumbnail iframes hydrate
    const thumbFrames = Array.from(
      el.querySelectorAll<HTMLIFrameElement>(".loom-ppt-rail-list iframe"),
    );
    expect(thumbFrames).toHaveLength(2);

    const thumbPostSpies = thumbFrames.map((frame) => {
      const spy = vi.fn();
      if (frame.contentWindow) {
        Object.defineProperty(frame.contentWindow, "postMessage", {
          configurable: true,
          value: spy,
        });
      }
      return spy;
    });

    // Simulate both `onLoad` and `loom-slide-view-ready`: dedup MUST prevent double-posting srcdoc!
    act(() => {
      for (const frame of thumbFrames) {
        frame.dispatchEvent(new Event("load"));
        window.dispatchEvent(
          new MessageEvent("message", {
            source: frame.contentWindow,
            data: { type: "loom-slide-view-ready" },
          }),
        );
      }
    });
    expect(thumbPostSpies[0]).toHaveBeenCalledTimes(1);
    expect(thumbPostSpies[1]).toHaveBeenCalledTimes(1);

    // Switching from Slide 1 -> Slide 2 when unedited sends loadSlide to main editor
    // and MUST NOT trigger any redundant thumbnail re-renders!
    const slide2Btn = el.querySelector<HTMLButtonElement>('button[aria-label="幻灯片 2"]');
    expect(slide2Btn).not.toBeNull();
    act(() => {
      slide2Btn?.click();
    });
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({ wc: "host", t: "loadSlide" }),
      "*",
    );
    expect(thumbPostSpies[0]).toHaveBeenCalledTimes(1);
    expect(thumbPostSpies[1]).toHaveBeenCalledTimes(1);
  });
});
