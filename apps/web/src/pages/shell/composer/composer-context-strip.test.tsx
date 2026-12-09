// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { formatFocusedCardTitle } from "./canvas-focus-context";
import type { ContextStripItem } from "./composer-context-strip";
import {
  CanvasCardKindIcon,
  ComposerContextStrip,
  partitionSingleRowChips,
} from "./composer-context-strip";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
});

describe("composer-context-strip", () => {
  it("cleans markdown emphasis from focused card titles", () => {
    expect(
      formatFocusedCardTitle({
        id: "t1",
        kind: "text",
        title: "**一、项目管理，本质是上下文的传递**",
      }),
    ).toBe("一、项目管理，本质是上下文的传递");

    expect(
      formatFocusedCardTitle({
        id: "w1",
        kind: "sketch",
        title: "怎么讲一个故事",
      }),
    ).toBe("怎么讲一个故事");

    expect(
      formatFocusedCardTitle({
        id: "empty-1",
        kind: "sketch",
        title: "   ",
      }),
    ).toBe("Whiteboard");
  });

  it("partitions chips into a single row and moves excess items to overflow", () => {
    const items: ContextStripItem[] = [
      { id: "1", label: "怎么讲一个故事", onRemove: () => {} },
      { id: "2", label: "一、项目管理，本质是上下文的传递", onRemove: () => {} },
      { id: "3", label: "AI 简史时间轴", onRemove: () => {} },
      { id: "4", label: "第二杯是热的", onRemove: () => {} },
      { id: "5", label: "品牌视觉参考图", onRemove: () => {} },
    ];

    const wide = partitionSingleRowChips(items, 580);
    expect(wide.visible.length).toBeGreaterThanOrEqual(2);
    expect(wide.visible.length).toBeLessThan(items.length);
    expect(wide.visible.length + wide.overflow.length).toBe(items.length);
    expect(wide.maxChipWidthPx).toBe(172);

    const narrow = partitionSingleRowChips(items, 380);
    expect(narrow.maxChipWidthPx).toBe(144);
    expect(narrow.visible.length).toBeLessThanOrEqual(wide.visible.length);
    expect(narrow.visible.length + narrow.overflow.length).toBe(items.length);
  });

  it("renders single-row chips with +X overflow and opens upward popover on hover", () => {
    const onRemoveFourth = vi.fn();
    const items: ContextStripItem[] = [
      {
        id: "1",
        testId: "focused-card-chip",
        label: "怎么讲一个故事",
        icon: <CanvasCardKindIcon kind="sketch" />,
        onRemove: vi.fn(),
      },
      {
        id: "2",
        testId: "focused-card-chip",
        label: "一、项目管理，本质是上下文的传递",
        icon: <CanvasCardKindIcon kind="text" />,
        onRemove: vi.fn(),
      },
      {
        id: "3",
        testId: "focused-card-chip",
        label: "AI 简史时间轴与阶段复盘",
        icon: <CanvasCardKindIcon kind="sketch" />,
        onRemove: vi.fn(),
      },
      {
        id: "4",
        testId: "focused-card-chip",
        label: "第二杯是热的脚本草稿",
        icon: <CanvasCardKindIcon kind="video" />,
        removeLabel: "Remove fourth card",
        onRemove: onRemoveFourth,
      },
      {
        id: "5",
        testId: "focused-card-chip",
        label: "剪辑时间轴",
        icon: <CanvasCardKindIcon kind="clip" />,
        onRemove: vi.fn(),
      },
    ];

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <I18nProvider i18n={i18n}>
          <ComposerContextStrip items={items} />
        </I18nProvider>,
      );
    });

    const strip = container.querySelector('[data-testid="composer-top-strip"]');
    expect(strip?.className).toContain("flex-nowrap");
    expect(strip?.textContent).not.toContain("Focused card");

    const overflowBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="focused-card-chip-overflow"]',
    );
    expect(overflowBtn).not.toBeNull();
    expect(overflowBtn?.textContent).toMatch(/^\+\d+$/);

    // Hover opens the upward popover with overflow items
    act(() => {
      overflowBtn?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });

    const popover = document.body.querySelector('[data-testid="composer-overflow-popover"]');
    expect(popover).not.toBeNull();
    const overflowRows = popover?.querySelectorAll('[data-testid="composer-overflow-item"]');
    expect(overflowRows?.length).toBeGreaterThanOrEqual(2);
    expect(popover?.textContent).toContain("第二杯是热的脚本草稿");

    const removeBtn = popover?.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove fourth card"]',
    );
    expect(removeBtn).not.toBeNull();
    act(() => {
      removeBtn?.click();
    });
    expect(onRemoveFourth).toHaveBeenCalledOnce();
  });
});
