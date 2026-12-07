// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Icon } from "../ui/Icon";
import { CanvasUiHostProvider, type CanvasUiHost } from "../platform/ui-host";
import { CanvasEditableTitle, handleCanvasCardKeyDown } from "./CanvasCardPrimitives";
import { ImageGenerationOptionControls } from "./ImageGenerationOptionControls";
import type { CanvasNodeCreationKind } from "./canvas-node-catalog";
import { canvasNodeIconName } from "./canvas-node-catalog";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("unified canvas card primitives", () => {
  it("supports double-click inline title rename with Enter commit, Escape cancel, and whitespace guard", () => {
    const onRename = vi.fn();
    act(() => {
      root.render(<CanvasEditableTitle title="原始标题" onRename={onRename} />);
    });

    const label = container.querySelector("span")!;
    expect(label.textContent).toBe("原始标题");

    // Double-click enters inline editing and focuses the input
    act(() => {
      label.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const input = container.querySelector<HTMLInputElement>("input.basic-node-inline-title-input")!;
    expect(input).not.toBeNull();
    expect(input.value).toBe("原始标题");

    // Escape cancels without calling onRename
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onRename).not.toHaveBeenCalled();
    expect(container.querySelector("input")).toBeNull();

    // Double-click again, type new title, press Enter -> commits trimmed value
    act(() => {
      container.querySelector("span")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const input2 = container.querySelector<HTMLInputElement>(
      "input.basic-node-inline-title-input",
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input2, "  新卡片标题  ");
      input2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith("新卡片标题");
  });

  it("handles Delete/Backspace on card root but never while typing inside an inner input", () => {
    const onRemove = vi.fn();
    act(() => {
      root.render(
        // biome-ignore lint/a11y/noStaticElementInteractions: Focusable canvas card root test harness.
        <div
          data-testid="card-root"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Focusable canvas node container under test.
          tabIndex={0}
          onKeyDown={(event) => handleCanvasCardKeyDown(event, { onRemove })}
        >
          <input type="text" defaultValue="hello" />
        </div>,
      );
    });

    const cardRoot = container.querySelector<HTMLDivElement>('[data-testid="card-root"]')!;
    const innerInput = container.querySelector("input")!;

    // Pressing Backspace inside inner input must NOT delete the card
    act(() => {
      innerInput.focus();
      innerInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    });
    expect(onRemove).not.toHaveBeenCalled();

    // Pressing Delete on focused card root deletes cleanly
    act(() => {
      cardRoot.focus();
      cardRoot.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("maps semantically distinct icons for design-system, table, chart, and audio cards", () => {
    expect(canvasNodeIconName("design-system")).toBe("palette");
    expect(canvasNodeIconName("table")).toBe("table");
    expect(canvasNodeIconName("chart")).toBe("bar-chart");
    expect(canvasNodeIconName("audio")).toBe("music");

    const allKinds: CanvasNodeCreationKind[] = [
      "image",
      "text",
      "sketch",
      "storyboard",
      "video",
      "clip",
      "page",
      "presentation",
      "browser",
      "design-system",
      "table",
      "chart",
      "audio",
    ];
    act(() => {
      root.render(
        <div>
          {allKinds.map((kind) => (
            <span key={kind} data-kind={kind}>
              <Icon name={canvasNodeIconName(kind)} size={14} />
            </span>
          ))}
        </div>,
      );
    });
    for (const kind of allKinds) {
      const svg = container.querySelector(`[data-kind="${kind}"] svg`);
      expect(svg).not.toBeNull();
    }
  });

  it("renders host brand icons and strips parenthetical suffixes in ImageGenerationOptionControls", () => {
    const iconCalls: Array<{ modelId?: string; provider?: string; kind?: string }> = [];
    const uiHost: CanvasUiHost = {
      renderPopover: ({ trigger }) => trigger,
      renderHoverCard: ({ trigger }) => trigger,
      renderDialog: () => null,
      renderTabs: () => null,
      renderModelIcon: (props) => {
        iconCalls.push({ modelId: props.modelId, provider: props.provider, kind: props.kind });
        return <span data-testid={`brand-${props.provider ?? props.modelId}`} className={props.className} />;
      },
      renderMenu: ({ trigger, open, items }) => (
        <div>
          {trigger}
          {open ? (
            <div role="menu">
              {items.map((item) => (
                <div key={item.id} role="menuitem">
                  {item.content}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ),
    };

    act(() => {
      root.render(
        <CanvasUiHostProvider value={uiHost}>
          <ImageGenerationOptionControls
            model="codex-gpt2"
            modelOptions={[
              { value: "codex-gpt2", label: "gpt-image-2 (Codex CLI)", provider: "codex" },
              { value: "gpt-image-2", label: "gpt-image-2 (OpenAI)", provider: "openai" },
              { value: "grok-cli-imagine", label: "Grok Imagine (Grok CLI)", provider: "grok-cli" },
            ]}
            ratio="1:1"
            ratioOptions={["1:1", "16:9"]}
            resolution="2K"
            resolutionOptions={["1K", "2K"]}
            onModelChange={() => {}}
            onRatioChange={() => {}}
            onResolutionChange={() => {}}
            testIdPrefix="img-opt"
          />
        </CanvasUiHostProvider>,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="img-opt-model"]')!;
    expect(trigger.textContent?.trim()).toBe("gpt-image-2");
    expect(trigger.textContent).not.toContain("(");
    expect(trigger.querySelector('[data-testid="brand-codex"]')).not.toBeNull();
    expect(iconCalls.some((call) => call.modelId === "codex-gpt2" && call.provider === "codex" && call.kind === "image")).toBe(true);
  });
});
