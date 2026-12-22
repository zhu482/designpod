// @vitest-environment jsdom
import { flush } from "@designpod/core/test-async";
import type * as UiWeb from "@designpod/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderPage } from "./provider-page";

type UiWebModule = typeof UiWeb;

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce(
      (text, part, index) => `${text}${index > 0 ? String(values[index - 1]) : ""}${part}`,
      "",
    );
  return {
    useLingui: () => ({ t }),
    Trans: ({ children }: { children?: ReactNode }) => children,
  };
});

vi.mock("@designpod/ui-web", async (importOriginal) => {
  const actual = await importOriginal<UiWebModule>();
  return {
    ...actual,
    Switch: ({
      checked,
      disabled,
      onCheckedChange,
      "aria-label": ariaLabel,
    }: {
      checked?: boolean;
      disabled?: boolean;
      onCheckedChange?: (next: boolean) => void;
      "aria-label"?: string;
    }) => (
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(checked)}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => onCheckedChange?.(!checked)}
      />
    ),
    Button: ({
      children,
      onClick,
      disabled,
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
      <button type="button" disabled={disabled} onClick={onClick} {...props}>
        {children}
      </button>
    ),
  };
});

function mountPage(element: React.ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  return {
    container,
    async render(next: React.ReactElement = element) {
      await act(async () => {
        root.render(next);
      });
      await flush();
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("ProviderPage visibility toggles and connection diagnostic", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const catalogModels = [
    { id: "claude-sonnet-5", label: "Claude Sonnet 5", isDefault: true },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: false },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", isDefault: false },
  ];

  it("renders model visibility switches, keeps default locked, and emits updates + reset", async () => {
    const onToggle = vi.fn();
    const view = mountPage(
      <ProviderPage
        title="Anthropic"
        connection={<div>auth form</div>}
        footer={null}
        models={[]}
        catalogModels={catalogModels}
        enabledModelIds={["claude-sonnet-5", "claude-opus-5-5"]}
        onToggleModelVisibility={onToggle}
        onBack={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );
    await view.render();

    try {
      const section = view.container.querySelector('[data-testid="provider-model-visibility"]');
      expect(section?.textContent).toContain("Enabled models");
      expect(section?.textContent).toContain("2 / 3 enabled");

      const sonnetSwitch = section?.querySelector(
        'button[role="switch"][aria-label="Claude Sonnet 5"]',
      ) as HTMLButtonElement | null;
      const opusSwitch = section?.querySelector(
        'button[role="switch"][aria-label="Claude Opus 5.5"]',
      ) as HTMLButtonElement | null;
      const haikuSwitch = section?.querySelector(
        'button[role="switch"][aria-label="Claude Haiku 5.5"]',
      ) as HTMLButtonElement | null;

      expect(sonnetSwitch?.disabled).toBe(true);
      expect(opusSwitch?.getAttribute("aria-checked")).toBe("true");
      expect(haikuSwitch?.getAttribute("aria-checked")).toBe("false");

      await act(async () => {
        opusSwitch?.click();
      });
      expect(onToggle).toHaveBeenCalledWith(["claude-sonnet-5"], "claude-opus-5-5");

      await act(async () => {
        haikuSwitch?.click();
      });
      expect(onToggle).toHaveBeenCalledWith([], "claude-haiku-5-5");

      const enableAllButton = [...(section?.querySelectorAll("button") ?? [])].find((btn) =>
        btn.textContent?.includes("Enable all"),
      );
      expect(enableAllButton).toBeDefined();
      await act(async () => {
        enableAllButton?.click();
      });
      expect(onToggle).toHaveBeenCalledWith([], "__all__");
    } finally {
      await view.unmount();
    }
  });

  it("renders connection diagnostic card, triggers test callback, and shows result banner", async () => {
    const onTest = vi.fn();
    const view = mountPage(
      <ProviderPage
        title="DeepSeek"
        connection={<div>api key form</div>}
        footer={null}
        models={[]}
        connectionDiagnostic={{
          busy: false,
          result: { ok: true, latencyMs: 142, message: "连接正常，检测到 2 个可用模型" },
          onTest,
        }}
        onBack={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );
    await view.render();

    try {
      const resultBanner = view.container.querySelector(
        '[data-testid="provider-test-connection-result"]',
      );
      expect(resultBanner?.textContent).toContain("连接正常，检测到 2 个可用模型 (142ms)");

      const btn = view.container.querySelector(
        '[data-testid="provider-test-connection-button"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        btn?.click();
      });
      expect(onTest).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it("supports hide-list mode so newly discovered models default to enabled and triggers manual refresh", async () => {
    const onToggleDisabled = vi.fn();
    const onRefresh = vi.fn();
    const modelsWithNew = [
      ...catalogModels,
      { id: "claude-sonnet-6-live", label: "Claude Sonnet 6", isDefault: false },
    ];
    const view = mountPage(
      <ProviderPage
        title="Anthropic"
        connection={<div>auth form</div>}
        footer={null}
        models={[]}
        catalogModels={modelsWithNew}
        disabledModelIds={["claude-haiku-5-5"]}
        onToggleDisabledModels={onToggleDisabled}
        modelCatalogRefresh={{ busy: false, onRefresh }}
        onBack={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );
    await view.render();

    try {
      const section = view.container.querySelector('[data-testid="provider-model-visibility"]');
      expect(section?.textContent).toContain("3 / 4 enabled");
      const newLiveSwitch = section?.querySelector(
        'button[role="switch"][aria-label="Claude Sonnet 6"]',
      ) as HTMLButtonElement | null;
      expect(newLiveSwitch?.getAttribute("aria-checked")).toBe("true");

      await act(async () => {
        newLiveSwitch?.click();
      });
      expect(onToggleDisabled).toHaveBeenCalledWith(
        ["claude-haiku-5-5", "claude-sonnet-6-live"],
        "claude-sonnet-6-live",
      );

      const refreshBtn = section?.querySelector(
        '[data-testid="provider-refresh-models-button"]',
      ) as HTMLButtonElement | null;
      expect(refreshBtn).not.toBeNull();
      await act(async () => {
        refreshBtn?.click();
      });
      expect(onRefresh).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  });

  it("hides its internal SettingsPageHeader when hideHeader is true", async () => {
    const view = mountPage(
      <ProviderPage
        title="Anthropic"
        hideHeader
        connection={<div>auth form</div>}
        footer={null}
        models={[]}
        onBack={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );
    await view.render();

    try {
      expect(view.container.querySelector('button[aria-label="Back"]')).toBeNull();
    } finally {
      await view.unmount();
    }
  });
});
