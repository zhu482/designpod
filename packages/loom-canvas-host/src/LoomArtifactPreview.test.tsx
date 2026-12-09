// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./whiteboard", () => ({
  formatReasoningStatsBadge: () => "",
  LOOM_REASONING_SAVED_EVENT: "loom:reasoning-saved",
  parseReasoningFileEnvelope: () => null,
  REASONING_PREVIEW_VERSION: 1,
  reasoningDisplayName: () => "",
  renderWhiteboardEnvelopeFallbackDataUrl: () => null,
}));

import { createLoomCanvasUiHost } from "./LoomCanvasUiHost";
import type { LoomCanvasBackend } from "./types";

const STUB_BACKEND = {
  saveWorkspaceThumbnail: vi.fn(async () => null),
} as unknown as LoomCanvasBackend;

describe("LoomArtifactPreview single-live static screenshot policy", () => {
  let root: Root | null = null;
  let hostEl: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    hostEl?.remove();
    root = null;
    hostEl = null;
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("keeps unselected webpage cards on static screenshots (0 iframes), wakes 1 iframe only when active, and falls back if screenshot errors", () => {
    const uiHost = createLoomCanvasUiHost(STUB_BACKEND, {
      agentId: "bot-1",
      locale: "zh-CN",
    });
    const renderPreview = uiHost.renderArtifactPreview!;

    const renderWith = (props: {
      active: boolean;
      detail: boolean;
      nearby: boolean;
      src?: string;
    }) => {
      act(() => {
        root?.render(
          <div style={{ width: 600, height: 800 }}>
            {renderPreview({
              src: props.src ?? "/api/loom/files/agent/bot-1/outputs/pages/demo-a.html?v=1",
              title: "Demo A",
              presentation: false,
              detail: props.detail,
              nearby: props.nearby,
              active: props.active,
              viewportWidth: 1440,
              allowPointerEvents: false,
              onFrameReady: vi.fn(),
            })}
          </div>,
        );
      });
    };

    // 1. Unselected card at zoomed-in detail=true mounts static <img> and ZERO <iframe>s
    renderWith({ active: false, detail: true, nearby: true });
    expect(hostEl?.querySelector("img")).not.toBeNull();
    expect(hostEl?.querySelector("iframe")).toBeNull();

    // 2. Selecting the card wakes the live <iframe> after the 160ms drag-settle delay
    renderWith({ active: true, detail: true, nearby: true });
    expect(hostEl?.querySelector("iframe")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(180);
    });
    expect(hostEl?.querySelector("iframe")).not.toBeNull();
    // Static image stays underneath until iframe onLoad to prevent white flash
    expect(hostEl?.querySelector("img")).not.toBeNull();

    // 3. Deselecting immediately unmounts the heavy <iframe> back to lightweight static <img>
    renderWith({ active: false, detail: true, nearby: true });
    expect(hostEl?.querySelector("iframe")).toBeNull();
    expect(hostEl?.querySelector("img")).not.toBeNull();

    // 4. If static screenshot fails to load, fall back to live <iframe> so the card never goes blank
    const img = hostEl?.querySelector("img");
    act(() => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(hostEl?.querySelector("iframe")).not.toBeNull();
  });
});
