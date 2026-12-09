// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FloatingDrawerController } from "./chat-column";
import {
  FloatingCanvasDock,
  readFloatingChatPlacement,
  setFloatingChatPlacement,
} from "./chat-column";

describe("FloatingCanvasDock right-floating mode", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    i18n.load("en", {});
    i18n.activate("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("renders as a right-floating sidebar by default, remembers user choice, and supports bottom-centered mode", () => {
    const controllerRef = createRef<FloatingDrawerController | null>();

    act(() => {
      root.render(
        <I18nProvider i18n={i18n}>
          <FloatingCanvasDock
            floating
            dropZone={null}
            floatingDrawerEnabled
            floatingDrawerControllerRef={controllerRef}
            floatingDrawer={<div data-testid="drawer-body">Transcript</div>}
            composer={<div data-testid="composer-body">Input</div>}
          />
        </I18nProvider>,
      );
    });

    // First-time default: right-floating sidebar, expanded without needing setOpen(true).
    expect(readFloatingChatPlacement()).toBe("right");
    expect(controllerRef.current?.isOpen()).toBe(true);
    const wrapper = container.querySelector('[data-floating-placement="right"]');
    expect(wrapper?.className).toContain("top-6");
    expect(wrapper?.className).toContain("bottom-6");
    const rightPanel = container.querySelector(
      '[data-testid="floating-right-chat-panel"]',
    ) as HTMLDivElement | null;
    expect(rightPanel).not.toBeNull();
    expect(rightPanel?.className).toContain("h-full");
    expect(container.querySelector('[data-testid="floating-right-resize-handle"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="floating-right-height-handle"]')).not.toBeNull();

    // Clicking outside on canvas or calling setOpen(false) keeps right-floating panel expanded.
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      controllerRef.current?.setOpen(false);
    });
    expect(controllerRef.current?.isOpen()).toBe(true);
    expect(rightPanel?.className).toContain("h-full");

    // Switch to bottom-centered mode: choice persists and clicking outside collapses the drawer.
    act(() => {
      setFloatingChatPlacement("bottom");
    });
    expect(readFloatingChatPlacement()).toBe("bottom");
    expect(container.querySelector('[data-floating-placement="bottom"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="floating-right-chat-panel"]')).toBeNull();

    act(() => {
      controllerRef.current?.setOpen(true);
    });
    expect(controllerRef.current?.isOpen()).toBe(true);

    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(controllerRef.current?.isOpen()).toBe(false);

    // Switch back to right-floating mode: persists again.
    act(() => {
      setFloatingChatPlacement("right");
    });
    expect(readFloatingChatPlacement()).toBe("right");
    expect(container.querySelector('[data-testid="floating-right-chat-panel"]')).not.toBeNull();
  });
});
