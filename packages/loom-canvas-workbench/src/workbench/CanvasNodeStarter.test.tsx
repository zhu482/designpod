// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCanvasHostContext } from "../platform/api-base";
import { CanvasEmptyCardSurface, CanvasNodeStarter, CanvasTicketFooter } from "./CanvasNodeStarter";

describe("Unified 03.html card state primitives", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    setCanvasHostContext({ projectId: "proj-test" });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    setCanvasHostContext(null);
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders CanvasNodeStarter with ticket header, icon badge, tear-line notches, and quick actions", () => {
    const onHeaderClick = vi.fn();
    const onAction = vi.fn();

    act(() => {
      root.render(
        <CanvasNodeStarter
          icon="text"
          title="空白文本"
          subtitle="点击直接落笔，或选用下方快捷指令"
          actionsLabel="快捷指令"
          onHeaderClick={onHeaderClick}
          actions={
            <>
              <button type="button" onClick={onAction}>
                自己编写内容
              </button>
              <button type="button" onClick={onAction}>
                拆分镜
              </button>
            </>
          }
        />,
      );
    });

    expect(container.querySelector(".canvas-node-starter-title")?.textContent).toBe("空白文本");
    expect(container.querySelector(".canvas-node-starter-subtitle")?.textContent).toBe(
      "点击直接落笔，或选用下方快捷指令",
    );
    expect(container.querySelector(".loom-card-icon-badge")).not.toBeNull();
    expect(container.querySelectorAll(".loom-ticket-tear-notch")).toHaveLength(2);
    expect(container.querySelector(".loom-ticket-tear-line")).not.toBeNull();
    expect(container.querySelector(".canvas-node-starter-hint")?.textContent).toBe("快捷指令");
    expect(container.querySelectorAll(".canvas-node-starter-actions > button")).toHaveLength(2);

    act(() => {
      container.querySelector<HTMLDivElement>(".canvas-node-starter-head")?.click();
    });
    expect(onHeaderClick).toHaveBeenCalledTimes(1);
  });

  it("renders CanvasTicketFooter with tear line and 3-slot action grid", () => {
    act(() => {
      root.render(
        <CanvasTicketFooter ariaLabel="继续创作">
          <button type="button">拆分镜</button>
          <button type="button">生成图片</button>
          <button type="button">文生视频</button>
        </CanvasTicketFooter>,
      );
    });

    expect(container.querySelector(".loom-ticket-footer")).not.toBeNull();
    expect(container.querySelectorAll(".loom-ticket-tear-notch")).toHaveLength(2);
    expect(container.querySelectorAll(".loom-ticket-footer-grid > button")).toHaveLength(3);
  });

  it("renders CanvasEmptyCardSurface with dotted frame, 48x48 icon badge, and hint", () => {
    const onDoubleClick = vi.fn();

    act(() => {
      root.render(
        <CanvasEmptyCardSurface
          icon={<span data-testid="glyph" />}
          hint="进入详情可视化精修，或在下方让 AI 生成网页"
          onDoubleClick={onDoubleClick}
        />,
      );
    });

    expect(container.querySelector(".loom-empty-card-wrap")).not.toBeNull();
    const frame = container.querySelector<HTMLDivElement>(".loom-empty-card-frame.is-interactive");
    expect(frame).not.toBeNull();
    expect(container.querySelector(".loom-card-icon-badge [data-testid='glyph']")).not.toBeNull();
    expect(container.querySelector(".loom-empty-card-hint")?.textContent).toBe(
      "进入详情可视化精修，或在下方让 AI 生成网页",
    );

    act(() => {
      frame?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(onDoubleClick).toHaveBeenCalledTimes(1);
  });
});
