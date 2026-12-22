// @vitest-environment jsdom

import { act, createRef, useEffect } from "react";
import { createPortal } from "react-dom";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatColumn } from "./chat-column";

describe("ChatColumn floating canvas composer", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.removeItem("loom.canvas.floatingChatHeight");
    window.localStorage.removeItem("loom.canvas.floatingChatPlacement");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.removeItem("loom.canvas.floatingChatHeight");
    window.localStorage.removeItem("loom.canvas.floatingChatPlacement");
    vi.unstubAllGlobals();
  });

  it("ignores portaled popover focus/pointer events and model trigger clicks, while expanding on textarea focus", () => {
    const onInteract = vi.fn();
    function ComposerFixture() {
      return (
        <div>
          <textarea aria-label="Message" />
          <button type="button" data-composer-model-trigger="true">
            Grok
          </button>
          {createPortal(
            <div data-slot="popover-content">
              <input type="search" aria-label="Search models" />
              <input type="range" aria-label="Thinking" />
            </div>,
            document.body,
          )}
        </div>
      );
    }

    act(() =>
      root.render(
        <ChatColumn
          drawerOpen={false}
          covered={false}
          floatingComposer
          floatingPlacement="bottom"
          floatingDrawerOpen={false}
          onFloatingComposerInteract={onInteract}
          findOpen={false}
          findInputRef={createRef<HTMLInputElement>()}
          onCloseFind={vi.fn()}
          header={null}
          composer={<ComposerFixture />}
        >
          <div />
        </ChatColumn>,
      ),
    );

    const modelButton = container.querySelector<HTMLButtonElement>(
      'button[data-composer-model-trigger="true"]',
    )!;
    act(() => {
      modelButton.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      modelButton.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      modelButton.click();
    });
    expect(onInteract).not.toHaveBeenCalled();

    const portalSearch = document.querySelector<HTMLInputElement>(
      'input[aria-label="Search models"]',
    )!;
    const portalSlider = document.querySelector<HTMLInputElement>('input[aria-label="Thinking"]')!;
    act(() => {
      portalSearch.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      portalSearch.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      portalSlider.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      portalSlider.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(onInteract).not.toHaveBeenCalled();

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Message"]',
    )!;
    act(() => {
      textarea.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(onInteract).toHaveBeenCalledTimes(1);
  });

  it("resizes the expanded floating canvas drawer vertically via top handle drag and resets on double click", () => {
    act(() =>
      root.render(
        <ChatColumn
          drawerOpen={false}
          covered={false}
          floatingComposer
          floatingPlacement="bottom"
          floatingDrawerOpen
          floatingDrawer={<div>Mini transcript</div>}
          findOpen={false}
          findInputRef={createRef<HTMLInputElement>()}
          onCloseFind={vi.fn()}
          header={null}
          composer={<div>Composer</div>}
        >
          <div />
        </ChatColumn>,
      ),
    );

    const card = container.querySelector<HTMLElement>('[data-floating-chat-drop-zone="true"]')!;
    expect(card.style.getPropertyValue("--floating-drawer-height")).toBe("340px");

    const handle = container.querySelector<HTMLButtonElement>(
      '[data-testid="floating-drawer-resize-handle"]',
    )!;
    expect(handle).not.toBeNull();

    act(() => {
      handle.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0, clientY: 300 }),
      );
      window.dispatchEvent(new MouseEvent("pointermove", { clientY: 200 }));
      window.dispatchEvent(new MouseEvent("pointerup", { clientY: 200 }));
    });
    expect(card.style.getPropertyValue("--floating-drawer-height")).toBe("440px");

    act(() => {
      handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(card.style.getPropertyValue("--floating-drawer-height")).toBe("340px");
  });

  it("blurs focused composer elements when the floating canvas drawer collapses so it does not auto-reopen", () => {
    const onInteract = vi.fn();
    const renderColumn = (floatingDrawerOpen: boolean) =>
      root.render(
        <ChatColumn
          drawerOpen={false}
          covered={false}
          floatingComposer
          floatingPlacement="bottom"
          floatingDrawerOpen={floatingDrawerOpen}
          floatingDrawer={<div>Mini transcript</div>}
          onFloatingComposerInteract={onInteract}
          findOpen={false}
          findInputRef={createRef<HTMLInputElement>()}
          onCloseFind={vi.fn()}
          header={null}
          composer={<textarea aria-label="Message" />}
        >
          <div />
        </ChatColumn>,
      );

    act(() => renderColumn(true));

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Message"]',
    )!;
    act(() => {
      textarea.focus();
    });
    expect(document.activeElement).toBe(textarea);

    act(() => renderColumn(false));

    expect(document.activeElement).not.toBe(textarea);
    expect(onInteract).not.toHaveBeenCalled();
  });

  it("does not expand the collapsed canvas drawer when interacting inside the floating queue tray", () => {
    const onInteract = vi.fn();
    act(() =>
      root.render(
        <ChatColumn
          drawerOpen={false}
          covered={false}
          floatingComposer
          floatingPlacement="bottom"
          floatingDrawerOpen={false}
          onFloatingComposerInteract={onInteract}
          findOpen={false}
          findInputRef={createRef<HTMLInputElement>()}
          onCloseFind={vi.fn()}
          header={null}
          composer={
            <div>
              <section data-testid="composer-queue-tray">
                <div data-testid="composer-queue-item">排队任务</div>
                <input data-testid="queue-item-edit-input" aria-label="Edit queue item" />
              </section>
              <textarea aria-label="Message" />
            </div>
          }
        >
          <div />
        </ChatColumn>,
      ),
    );

    const queueItem = container.querySelector<HTMLElement>('[data-testid="composer-queue-item"]')!;
    const queueInput = container.querySelector<HTMLInputElement>(
      '[data-testid="queue-item-edit-input"]',
    )!;
    act(() => {
      queueItem.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      queueInput.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      queueInput.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });

    expect(onInteract).not.toHaveBeenCalled();
  });

  it("keeps the composer mounted without remounting when toggling floatingComposer between chat and canvas", () => {
    let mountCount = 0;
    let unmountCount = 0;
    function CountingComposer() {
      useEffect(() => {
        mountCount += 1;
        return () => {
          unmountCount += 1;
        };
      }, []);
      return <textarea aria-label="Message" />;
    }

    const renderMode = (
      floatingComposer: boolean,
      floatingPlacement?: "bottom" | "right",
      dockedRightComposer = false,
    ) =>
      root.render(
        <ChatColumn
          drawerOpen={false}
          covered={false}
          floatingComposer={floatingComposer}
          floatingPlacement={floatingPlacement}
          dockedRightComposer={dockedRightComposer}
          floatingDrawerOpen={false}
          findOpen={false}
          findInputRef={createRef<HTMLInputElement>()}
          onCloseFind={vi.fn()}
          header={null}
          composer={<CountingComposer />}
        >
          <div />
        </ChatColumn>,
      );

    act(() => renderMode(false));
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    // Default floating placement ("right"), switch to "bottom", docked right split, and back to chat
    act(() => renderMode(true));
    act(() => renderMode(true, "bottom"));
    act(() => renderMode(true, "right", true));
    expect(container.querySelector('[data-testid="docked-right-chat-panel"]')).not.toBeNull();
    act(() => renderMode(true, "right", false));
    act(() => renderMode(false));
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
  });
});
