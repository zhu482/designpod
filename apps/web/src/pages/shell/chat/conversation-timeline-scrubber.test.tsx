// @vitest-environment jsdom
import type { ThreadMessage } from "@opendesignbot/contracts";
import type { ReactNode, RefObject } from "react";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationTimelineScrubber } from "./ConversationTimelineScrubber";

const stableT = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce(
    (acc, part, idx) => acc + part + (idx < values.length ? String(values[idx]) : ""),
    "",
  );

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: stableT }),
}));

function buildHistory(turnCount: number, baseMs = Date.UTC(2026, 11, 7, 10, 0)): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (let i = 0; i < turnCount; i += 1) {
    const gap = i >= 12 && i < 20 ? 30 * 60_000 : 0;
    const ms = baseMs + i * 60_000 + gap;
    out.push({
      id: `u-${i + 1}`,
      threadId: "t-1",
      seq: i * 2 + 1,
      role: "user",
      blocks: [{ kind: "text", text: `第 ${i + 1} 轮提问内容` }],
      createdAt: new Date(ms).toISOString(),
    });
    out.push({
      id: `b-${i + 1}`,
      threadId: "t-1",
      seq: i * 2 + 2,
      role: "bot",
      blocks: [{ kind: "text", text: `第 ${i + 1} 轮助手回复` }],
      createdAt: new Date(ms + 5000).toISOString(),
    });
  }
  return out;
}

describe("ConversationTimelineScrubber", () => {
  let host: HTMLDivElement;
  let root: Root;
  let scrollRef: RefObject<HTMLDivElement | null>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    scrollRef = createRef<HTMLDivElement>();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  function renderScrubber(messages: ThreadMessage[], onJumpToMessage = vi.fn()) {
    act(() => {
      root.render(
        <div className="relative">
          <div ref={scrollRef} />
          <ConversationTimelineScrubber
            messages={messages}
            scrollRef={scrollRef}
            onJumpToMessage={onJumpToMessage}
          />
        </div>,
      );
    });
    return { onJumpToMessage };
  }

  it("stays hidden when fewer than 3 turns exist", () => {
    renderScrubber(buildHistory(2));
    expect(host.querySelector('[data-testid="conversation-timeline-scrubber"]')).toBeNull();
  });

  it("renders dots for short chats, reveals turn preview on hover, and jumps on click", () => {
    const { onJumpToMessage } = renderScrubber(buildHistory(5));
    const dots = host.querySelectorAll<HTMLButtonElement>('[data-testid="timeline-scrubber-turn"]');
    expect(dots).toHaveLength(5);

    act(() => {
      dots[1]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const popover = host.querySelector('[data-testid="timeline-scrubber-popover"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("第 2 轮提问内容");
    expect(popover?.textContent).toContain("第 2 轮助手回复");
    expect(popover?.textContent).toContain("Turn 2 of 5");

    act(() => {
      dots[1]!.click();
    });
    expect(onJumpToMessage).toHaveBeenCalledWith("u-2");
  });

  it("aggregates older turns into cluster pills and jumps from cluster popover rows", () => {
    const { onJumpToMessage } = renderScrubber(buildHistory(24));
    const clusters = host.querySelectorAll<HTMLButtonElement>(
      '[data-testid="timeline-scrubber-cluster"]',
    );
    const recentDots = host.querySelectorAll<HTMLButtonElement>(
      '[data-testid="timeline-scrubber-turn"]',
    );
    expect(clusters.length).toBeGreaterThan(0);
    expect(recentDots).toHaveLength(12);

    act(() => {
      clusters[0]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const rows = host.querySelectorAll<HTMLButtonElement>(
      '[data-testid="timeline-scrubber-cluster-row"]',
    );
    expect(rows.length).toBeGreaterThan(0);

    act(() => {
      rows[1]!.click();
    });
    expect(onJumpToMessage).toHaveBeenCalledWith("u-2");
  });

  it("hides when right clearance shrinks below fixed left gap (boundary 37px vs 38px)", () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class MockResizeObserver {
        constructor(cb: () => void) {
          callbacks.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );

    renderScrubber(buildHistory(5));
    const scrollEl = scrollRef.current!;
    Object.defineProperty(scrollEl, "clientWidth", { configurable: true, value: 900 });

    scrollEl.style.paddingLeft = "28px";
    act(() => {
      for (const cb of callbacks) cb();
    });
    expect(host.querySelector('[data-testid="conversation-timeline-scrubber"]')).toBeNull();

    // 37px gutter -> 15px right gap (< 16px left gap) -> stays hidden
    scrollEl.style.paddingLeft = "37px";
    act(() => {
      for (const cb of callbacks) cb();
    });
    expect(host.querySelector('[data-testid="conversation-timeline-scrubber"]')).toBeNull();

    // 38px gutter -> 16px right gap (=== 16px left gap) -> visible & docked left
    scrollEl.style.paddingLeft = "38px";
    act(() => {
      for (const cb of callbacks) cb();
    });
    expect(host.querySelector('[data-testid="conversation-timeline-scrubber"]')).not.toBeNull();
  });

  it("stays docked to the left edge on wide screens with popover anchored beside it", () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class MockResizeObserver {
        constructor(cb: () => void) {
          callbacks.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );

    renderScrubber(buildHistory(5));
    const scrollEl = scrollRef.current!;
    Object.defineProperty(scrollEl, "clientWidth", { configurable: true, value: 1672 });
    scrollEl.style.paddingLeft = "356px";

    act(() => {
      for (const cb of callbacks) cb();
    });

    const nav = host.querySelector<HTMLElement>(
      '[data-testid="conversation-timeline-scrubber"] nav',
    );
    expect(nav).not.toBeNull();
    expect(nav!.style.left).toBe("");
    expect(nav!.className).toContain("start-0");

    const dots = host.querySelectorAll<HTMLButtonElement>('[data-testid="timeline-scrubber-turn"]');
    act(() => {
      dots[0]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const popover = host.querySelector<HTMLElement>('[data-testid="timeline-scrubber-popover"]');
    expect(popover).not.toBeNull();
    expect(popover!.style.left).toBe("");
    expect(popover!.className).toContain("start-[40px]");
  });
});
