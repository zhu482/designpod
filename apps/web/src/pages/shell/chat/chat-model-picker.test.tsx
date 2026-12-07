// @vitest-environment jsdom

import type { ChatModelChoice } from "@opendesignbot/core";
import type { PopoverContent } from "@opendesignbot/ui-web/components/ui/popover";
import type { ComponentProps, ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatModelPicker } from "./chat-model-picker";

const { popoverProps } = vi.hoisted(() => ({ popoverProps: vi.fn() }));

vi.mock("@opendesignbot/ui-web/components/ui/popover", async (importOriginal) => {
  const actual = await importOriginal<{ PopoverContent: typeof PopoverContent }>();
  return {
    ...actual,
    PopoverContent: (props: ComponentProps<typeof PopoverContent>) => {
      popoverProps(props);
      return createElement(actual.PopoverContent, props);
    },
  };
});

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

/** Models of different families (`model-1a`, `model-2b`, ...), so none waits behind Show more. */
function choices(count: number): ChatModelChoice[] {
  const id = (index: number) => `vendor/model-${index + 1}${String.fromCharCode(97 + index)}`;
  return [
    { key: "", label: "Space default" },
    ...Array.from({ length: count }, (_, index) => ({
      key: `openrouter::${id(index)}`,
      label: `Model ${index + 1} (OpenRouter)`,
      provider: "openrouter",
      providerLabel: "OpenRouter",
      modelLabel: `Model ${index + 1}`,
      modelId: id(index),
    })),
  ];
}

describe("ChatModelPicker", () => {
  let root: Root;
  let container: HTMLDivElement;
  const onChange = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = () => undefined;
    onChange.mockReset();
    popoverProps.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const render = (list: ChatModelChoice[], value: string) =>
    act(() =>
      root.render(<ChatModelPicker id="model" choices={list} value={value} onChange={onChange} />),
    );
  const options = () => [...document.querySelectorAll('[role="option"]')];
  const search = (text: string) =>
    act(() => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("lists a short list in the popover without a search box", () => {
    render(choices(9), "");
    expect(container.querySelector("select")).toBeNull();
    const trigger = container.querySelector<HTMLButtonElement>("button#model")!;
    expect(trigger.textContent).toBe("ModelSpace default");
    act(() => trigger.click());
    expect(options()).toHaveLength(10);
    expect(document.querySelector('input[aria-label="Search models"]')).toBeNull();
  });

  it("omits text-only image-off warning icons on the trigger and model rows", () => {
    const list = choices(11).map((choice) =>
      choice.modelId === "vendor/model-3c" ? { ...choice, images: false } : choice,
    );
    render(list, "openrouter::vendor/model-3c");
    const trigger = container.querySelector<HTMLButtonElement>("button#model")!;
    expect(trigger.querySelector('[title="Can\'t read images"]')).toBeNull();
    act(() => trigger.click());
    const marked = options().filter((option) =>
      option.querySelector('[title="Can\'t read images"]'),
    );
    expect(marked).toHaveLength(0);
  });

  it("searches a long list by name or id and picks from it", () => {
    render(choices(11), "openrouter::vendor/model-2b");
    expect(container.querySelector("select")).toBeNull();
    const trigger = container.querySelector<HTMLButtonElement>("button#model")!;
    expect(trigger.textContent).toBe("ModelModel 2 (OpenRouter)");

    act(() => trigger.click());
    expect(options()).toHaveLength(12);
    expect(document.querySelector("[cmdk-group-heading]")?.textContent).toBe("OpenRouter");
    expect(options()[1]?.textContent).toBe("Model 11");
    expect(options()[10]?.getAttribute("aria-label")).toBe("Model 2 (OpenRouter)");
    const checked = options().filter((option) => option.getAttribute("data-checked") === "true");
    expect(checked.map((option) => option.textContent)).toEqual(["Model 2"]);

    search("MODEL 1");
    expect(options().map((option) => option.textContent)).toEqual([
      "Model 11",
      "Model 10",
      "Model 1",
    ]);
    search("vendor/model-7");
    expect(options().map((option) => option.textContent)).toEqual(["Model 7"]);

    act(() => (options()[0] as HTMLElement).click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("openrouter::vendor/model-7g");
    expect(options()).toHaveLength(0);
  });

  it("starts unfiltered after its owner closes and reopens it", () => {
    const show = (open: boolean) =>
      act(() =>
        root.render(
          <ChatModelPicker
            compact
            choices={choices(11)}
            value=""
            onChange={onChange}
            open={open}
            onOpenChange={vi.fn()}
          />,
        ),
      );
    show(true);
    search("vendor/model-7");
    expect(options()).toHaveLength(1);
    show(false);
    show(true);
    expect(options()).toHaveLength(12);
  });

  it("names its keys on the compact button's tooltip, and hides it while the list is open", async () => {
    act(() =>
      root.render(
        <ChatModelPicker
          compact
          choices={choices(2)}
          value=""
          onChange={onChange}
          hint="Model ⌘⇧M"
          keyShortcuts="Meta+Shift+M"
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label^="Model"]')!;
    expect(trigger.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+M");
    const tooltip = () => document.querySelector('[data-slot="tooltip-content"]');
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    await vi.waitFor(() => expect(tooltip()?.textContent).toContain("Model ⌘⇧M"));
    act(() => trigger.click());
    expect(options().length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(tooltip()).toBeNull());
  });

  it("shows each model's newest version until Show more lists the older ones", () => {
    const versions = ["4.5", "5.5", "5"].map((version) => ({
      key: `openrouter::vendor/model-${version}`,
      label: `Model ${version} (OpenRouter)`,
      provider: "openrouter",
      providerLabel: "OpenRouter",
      modelLabel: `Model ${version}`,
      modelId: `vendor/model-${version}`,
    }));
    render(versions, "");
    act(() => container.querySelector<HTMLButtonElement>("button#model")!.click());
    expect(options().map((option) => option.textContent)).toEqual(["Model 5.5", "Show more"]);
    act(() => (options()[1] as HTMLElement).click());
    expect(options().map((option) => option.textContent)).toEqual([
      "Model 5.5",
      "Model 5",
      "Model 4.5",
    ]);
  });

  it("says when nothing matches", () => {
    render(choices(11), "");
    act(() => container.querySelector<HTMLButtonElement>("button#model")!.click());
    search("no such model");
    expect(options()).toHaveLength(0);
    expect(document.querySelector("[cmdk-group-heading]")).toBeNull();
    expect(document.body.textContent).toContain("No matching models");
  });

  it("lets the popup flip vertically without switching axes", () => {
    render(choices(11), "");
    act(() => container.querySelector<HTMLButtonElement>("button#model")!.click());
    expect(popoverProps.mock.lastCall?.[0]).toMatchObject({
      side: "bottom",
      align: "start",
      collisionAvoidance: { side: "flip", align: "shift", fallbackAxisSide: "none" },
    });
  });

  it("renders horizontal provider pills in compact mode, cycles providers by keyboard, and opens onConnect without duplicate list row", () => {
    const onConnect = vi.fn();
    const multiProviderChoices: ChatModelChoice[] = [
      {
        key: "openai::gpt-5",
        label: "GPT-5 (OpenAI)",
        provider: "openai",
        providerLabel: "OpenAI",
        modelLabel: "GPT-5",
        modelId: "gpt-5",
      },
      {
        key: "anthropic::claude-sonnet-5",
        label: "Claude Sonnet 5 (Anthropic)",
        provider: "anthropic",
        providerLabel: "Anthropic",
        modelLabel: "Claude Sonnet 5",
        modelId: "claude-sonnet-5",
      },
    ];
    act(() =>
      root.render(
        <ChatModelPicker
          compact
          choices={multiProviderChoices}
          value="openai::gpt-5"
          onChange={onChange}
          onConnect={onConnect}
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      "button[data-composer-model-trigger]",
    )!;
    act(() => trigger.click());

    const rail = document.querySelector('[data-testid="chat-model-provider-rail"]');
    expect(rail?.getAttribute("aria-orientation")).toBe("horizontal");
    const tabs = [...(rail?.querySelectorAll('button[role="tab"]') ?? [])] as HTMLButtonElement[];
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["OpenAI", "Anthropic"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(options().map((opt) => opt.getAttribute("aria-label"))).toEqual(["GPT-5 (OpenAI)"]);

    act(() => {
      tabs[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(options().map((opt) => opt.getAttribute("aria-label"))).toEqual([
      "Claude Sonnet 5 (Anthropic)",
    ]);

    const addButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="chat-model-rail-add"]',
    )!;
    act(() => addButton.click());
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="chat-model-provider-rail"]')).toBeNull();
  });

  it("renders compact context window badges and places search in the top-right header when long", () => {
    const longChoices: ChatModelChoice[] = [
      ...choices(11).slice(1),
      {
        key: "google::gemini-3.1-pro-preview",
        label: "Gemini 3.1 Pro Preview (Google)",
        provider: "google",
        providerLabel: "Google",
        modelLabel: "Gemini 3.1 Pro Preview",
        modelId: "gemini-3.1-pro-preview",
        contextWindow: 1_048_576,
      },
      {
        key: "grok-cli::grok-4.7-build-fast",
        label: "Grok 4.7 Build Fast (Grok CLI)",
        provider: "grok-cli",
        providerLabel: "Grok CLI",
        modelLabel: "Grok 4.7 Build Fast",
        modelId: "grok-4.7-build-fast",
        contextWindow: 256_000,
      },
    ];
    act(() =>
      root.render(
        <ChatModelPicker
          compact
          choices={longChoices}
          value="grok-cli::grok-4.7-build-fast"
          onChange={onChange}
          onConnect={vi.fn()}
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(
      "button[data-composer-model-trigger]",
    )!;
    act(() => trigger.click());

    const headerSearch = document.querySelector<HTMLInputElement>(
      'input[aria-label="Search models"]',
    );
    expect(headerSearch).not.toBeNull();
    expect(
      [...document.querySelectorAll('[data-testid="model-context-window"]')].map(
        (el) => el.textContent,
      ),
    ).toContain("256K");

    const googleTab = document.querySelector<HTMLButtonElement>(
      '[data-testid="chat-model-provider-rail"] button[aria-label="Google"]',
    )!;
    act(() => googleTab.click());
    expect(
      [...document.querySelectorAll('[data-testid="model-context-window"]')].map(
        (el) => el.textContent,
      ),
    ).toContain("1M");
  });

  it("shows all model versions expanded by default in compact mode", () => {
    const versions = ["4.5", "5.5", "5"].map((version) => ({
      key: `openrouter::vendor/model-${version}`,
      label: `Model ${version} (OpenRouter)`,
      provider: "openrouter",
      providerLabel: "OpenRouter",
      modelLabel: `Model ${version}`,
      modelId: `vendor/model-${version}`,
    }));
    act(() =>
      root.render(<ChatModelPicker compact choices={versions} value="" onChange={onChange} open />),
    );
    expect(options().map((opt) => opt.getAttribute("aria-label"))).toEqual([
      "Model 5.5 (OpenRouter)",
      "Model 5 (OpenRouter)",
      "Model 4.5 (OpenRouter)",
    ]);
  });

  it("renders a custom headerSlot and resets search and provider tab when resetKey changes", () => {
    const multiChoices: ChatModelChoice[] = [
      ...choices(10).slice(1),
      {
        key: "anthropic::claude-sonnet-5",
        label: "Claude Sonnet 5 (Anthropic)",
        provider: "anthropic",
        providerLabel: "Anthropic",
        modelLabel: "Claude Sonnet 5",
        modelId: "claude-sonnet-5",
      },
    ];
    const renderMode = (mode: string) =>
      act(() =>
        root.render(
          <ChatModelPicker
            compact
            choices={multiChoices}
            value="openrouter::vendor/model-1a"
            onChange={onChange}
            open
            resetKey={mode}
            headerSlot={<div data-testid="custom-header">{mode}</div>}
          />,
        ),
      );

    renderMode("chat");
    expect(document.querySelector('[data-testid="custom-header"]')?.textContent).toBe("chat");
    const anthropicTab = document.querySelector<HTMLButtonElement>(
      '[data-testid="chat-model-provider-rail"] button[aria-label="Anthropic"]',
    )!;
    act(() => anthropicTab.click());
    expect(anthropicTab.getAttribute("aria-selected")).toBe("true");
    search("Claude");
    expect(options()).toHaveLength(1);

    renderMode("image");
    expect(document.querySelector('[data-testid="custom-header"]')?.textContent).toBe("image");
    expect(
      document.querySelector<HTMLInputElement>('input[aria-label="Search models"]')?.value,
    ).toBe("");
    const openrouterTab = document.querySelector<HTMLButtonElement>(
      '[data-testid="chat-model-provider-rail"] button[aria-label="OpenRouter"]',
    )!;
    expect(openrouterTab.getAttribute("aria-selected")).toBe("true");
  });
});
