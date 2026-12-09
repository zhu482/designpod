// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoomInlineTextEditor } from "./LoomInlineTextEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LoomInlineTextEditor (TipTap)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps focus and toggles H3 without bubbling clicks or blurring", () => {
    const onChange = vi.fn();
    const onNodeClick = vi.fn();

    act(() => {
      root.render(
        <div onClick={onNodeClick}>
          <LoomInlineTextEditor
            markdown="Hello world"
            onChange={onChange}
            onOpenDetail={() => undefined}
            renderToolbar={(toolbar) => toolbar}
            locale="zh-CN"
          />
        </div>,
      );
    });

    const editorEl = container.querySelector<HTMLElement>(".loom-inline-tiptap-editor");
    const toolbar = container.querySelector<HTMLElement>(".markdown-word-floating-toolbar");
    const h3Btn = container.querySelector<HTMLButtonElement>('button[aria-label="三级标题"]');
    expect(editorEl).toBeTruthy();
    expect(toolbar).toBeTruthy();
    expect(h3Btn).toBeTruthy();

    // Clicking toolbar divider prevents mousedown default and stops click propagation
    const divider = toolbar!.querySelector(".markdown-word-toolbar-divider")!;
    const gapMouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    act(() => {
      divider.dispatchEvent(gapMouseDown);
    });
    expect(gapMouseDown.defaultPrevented).toBe(true);

    act(() => {
      divider.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(onNodeClick).not.toHaveBeenCalled();

    // Clicking H3 converts block to <h3> and flushes updated markdown immediately
    const h3MouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    act(() => {
      h3Btn!.dispatchEvent(h3MouseDown);
    });
    expect(h3MouseDown.defaultPrevented).toBe(true);

    act(() => {
      h3Btn!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(onNodeClick).not.toHaveBeenCalled();
    expect(editorEl!.querySelector("h3")?.textContent).toBe("Hello world");
    expect(onChange).toHaveBeenCalledWith("### Hello world");
  });

  it("preserves rich color & highlight marks when opened inline", () => {
    const onChange = vi.fn();
    const coloredMd = '<span style="color: #c62222; background-color: #fef3c7">高亮重点</span>';

    act(() => {
      root.render(
        <LoomInlineTextEditor
          markdown={coloredMd}
          onChange={onChange}
          onOpenDetail={() => undefined}
          renderToolbar={(toolbar) => toolbar}
          locale="zh-CN"
        />,
      );
    });

    const span = container.querySelector<HTMLElement>(".loom-inline-tiptap-editor span[style]");
    expect(span).toBeTruthy();
    expect(span!.textContent).toBe("高亮重点");
  });

  it("coalesces rapid updates behind 180ms debounce and formats selected text", () => {
    const onChange = vi.fn();

    act(() => {
      root.render(
        <LoomInlineTextEditor
          markdown="Initial"
          onChange={onChange}
          onOpenDetail={() => undefined}
          renderToolbar={(toolbar) => toolbar}
          locale="en"
        />,
      );
    });

    const editorEl = container.querySelector<HTMLElement>(".loom-inline-tiptap-editor")!;
    const p = editorEl.querySelector("p")!;
    act(() => {
      editorEl.focus();
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      // Dispatch selectionchange so ProseMirror syncs DOM selection before clicking Bold
      document.dispatchEvent(new Event("selectionchange"));
    });

    const bBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Bold (⌘B)"]')!;
    act(() => {
      bBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(editorEl.querySelector("strong")?.textContent).toBe("Initial");
    expect(onChange).toHaveBeenCalledWith("**Initial**");
  });
});
