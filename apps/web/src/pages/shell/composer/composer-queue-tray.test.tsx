// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueuedComposerMessage } from "../../../lib/composer/composer-queue";
import { ComposerQueueTray } from "./composer-queue-tray";

function makeItem(id: string, displayText: string, extra: Partial<QueuedComposerMessage> = {}) {
  return {
    id,
    displayText,
    payloadText: displayText,
    mentions: [],
    clientNonce: `nonce-${id}`,
    contextLabels: [],
    files: [],
    fileNames: [],
    createdAt: 1,
    ...extra,
  } satisfies QueuedComposerMessage;
}

describe("ComposerQueueTray", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("renders nothing when the queue is empty", () => {
    act(() =>
      root.render(
        <ComposerQueueTray
          items={[]}
          paused={false}
          running={false}
          onSendNow={vi.fn()}
          onUpdateText={vi.fn()}
          onReorder={vi.fn()}
          onRemove={vi.fn()}
          onResume={vi.fn()}
          onClear={vi.fn()}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="composer-queue-tray"]')).toBeNull();
  });

  it("supports inline editing, drag-and-drop reordering, collapsing to next-up preview, and tray actions", () => {
    const onSendNow = vi.fn();
    const onUpdateText = vi.fn();
    const onReorder = vi.fn();
    const onRemove = vi.fn();
    const onResume = vi.fn();
    const onClear = vi.fn();

    const items: QueuedComposerMessage[] = [
      makeItem("q-1", "打开百度搜索建筑图", {
        contextLabels: ["Pinterest · 浏览器"],
        fileNames: ["ref.png"],
      }),
      makeItem("q-2", "再帮我生成一版海报"),
      makeItem("q-3", "整理对比卡片"),
      makeItem("q-4", "提取配色方案"),
    ];

    act(() =>
      root.render(
        <ComposerQueueTray
          items={items}
          paused={true}
          running={false}
          onSendNow={onSendNow}
          onUpdateText={onUpdateText}
          onReorder={onReorder}
          onRemove={onRemove}
          onResume={onResume}
          onClear={onClear}
        />,
      ),
    );

    const tray = host.querySelector('[data-testid="composer-queue-tray"]')!;
    expect(tray.textContent).toContain("Queue");
    expect(host.querySelector('[data-testid="queue-count"]')?.textContent).toBe("4");
    expect(tray.textContent).toContain("Paused");
    expect(host.querySelector('[data-testid="queue-scroll-fade"]')).not.toBeNull();

    const rows = host.querySelectorAll('[data-testid="composer-queue-item"]');
    expect(rows).toHaveLength(4);

    // Drag item 2 onto item 1
    act(() => {
      rows[1]!.dispatchEvent(new Event("dragstart", { bubbles: true }));
    });
    act(() => {
      rows[0]!.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
      rows[0]!.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
    });
    expect(onReorder).toHaveBeenCalledWith("q-2", "q-1");

    // Send now, remove, resume, clear
    act(() => {
      rows[0]!.querySelector<HTMLButtonElement>('[data-testid="queue-item-send-now"]')!.click();
      rows[1]!.querySelector<HTMLButtonElement>('[data-testid="queue-item-remove"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-testid="queue-resume-btn"]')!.click();
    });
    expect(onSendNow).toHaveBeenCalledWith("q-1");
    expect(onRemove).toHaveBeenCalledWith("q-2");
    expect(onResume).toHaveBeenCalledTimes(1);

    // Inline edit
    act(() => {
      rows[0]!.querySelector<HTMLButtonElement>('[data-testid="queue-item-edit"]')!.click();
    });
    const editInput = host.querySelector<HTMLInputElement>('[data-testid="queue-item-edit-input"]')!;
    expect(editInput.value).toBe("打开百度搜索建筑图");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(editInput, "搜索最新现代建筑照片");
      editInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="queue-item-save"]')!.click();
    });
    expect(onUpdateText).toHaveBeenCalledWith("q-1", "搜索最新现代建筑照片");

    // Collapse & expand via preview pill
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="queue-collapse-toggle"]')!.click();
    });
    expect(host.querySelectorAll('[data-testid="composer-queue-item"]')).toHaveLength(0);
    const previewBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="queue-collapsed-preview"]',
    )!;
    expect(previewBtn.textContent).toContain("Next");
    expect(previewBtn.textContent).toContain("打开百度搜索建筑图");

    act(() => {
      previewBtn.click();
    });
    expect(host.querySelectorAll('[data-testid="composer-queue-item"]')).toHaveLength(4);

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="queue-clear-btn"]')!.click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
