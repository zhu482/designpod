// @vitest-environment jsdom
import type { DesktopUpdateState, OdbDesktop } from "@designpod/contracts";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stableT = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce(
    (acc, part, idx) => acc + part + (idx < values.length ? String(values[idx]) : ""),
    "",
  );

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: stableT,
  }),
}));

vi.mock("@designpod/ui-web", () => ({
  Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  toast: {
    custom: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { DesktopUpdatesProvider, DesktopUpdateSection, useDesktopUpdateMenu } from "./DesktopUpdates";

function idleState(checkedAt: string | null): DesktopUpdateState {
  return {
    phase: "idle",
    currentVersion: "0.16.1",
    availableVersion: null,
    percent: null,
    message: null,
    checkedAt,
  };
}

function MenuProbe() {
  const menu = useDesktopUpdateMenu();
  return (
    <span data-testid="menu-status" data-up-to-date={String(menu.upToDate)}>
      {menu.upToDate ? "No updates available" : "Check for updates"}
    </span>
  );
}

describe("DesktopUpdates", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T15:00:00.000Z"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete window.odbDesktop;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function renderWithBridge(updateBridge: OdbDesktop["update"]) {
    window.odbDesktop = { update: updateBridge } as unknown as OdbDesktop;
    await act(async () => {
      root.render(
        <DesktopUpdatesProvider>
          <DesktopUpdateSection />
          <MenuProbe />
        </DesktopUpdatesProvider>,
      );
      await Promise.resolve();
    });
  }

  function actionButton(): HTMLButtonElement {
    const button = container.querySelector(
      '[data-testid="desktop-update-settings"] button',
    ) as HTMLButtonElement | null;
    if (!button) throw new Error("Expected update action button to render");
    return button;
  }

  it("disables the check button and shows No updates available when check returns idle with a new checkedAt", async () => {
    let current = idleState(null);
    const check = vi.fn(async () => {
      current = idleState(new Date().toISOString());
      return current;
    });
    await renderWithBridge({
      state: vi.fn(async () => current),
      check,
      download: vi.fn(async () => current),
      install: vi.fn(async () => current),
    });

    expect(actionButton().textContent).toBe("Check for updates");
    expect(actionButton().disabled).toBe(false);

    await act(async () => {
      actionButton().click();
      await Promise.resolve();
    });

    expect(check).toHaveBeenCalledTimes(1);
    expect(actionButton().textContent).toBe("No updates available");
    expect(actionButton().disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Up to date");
    expect(container.querySelector('[data-testid="menu-status"]')?.getAttribute("data-up-to-date")).toBe(
      "true",
    );
  });

  it("still disables the button with No updates available when backend 60s throttle returns the same checkedAt", async () => {
    // checkedAt was 2 minutes ago so initial load is outside cooldown,
    // and check() returns the exact same timestamp to simulate a throttled no-op response.
    const staleCheckedAt = new Date(Date.now() - 120_000).toISOString();
    const current = idleState(staleCheckedAt);
    const check = vi.fn(async () => current);

    await renderWithBridge({
      state: vi.fn(async () => current),
      check,
      download: vi.fn(async () => current),
      install: vi.fn(async () => current),
    });

    expect(actionButton().textContent).toBe("Check for updates");
    expect(actionButton().disabled).toBe(false);

    await act(async () => {
      actionButton().click();
      await Promise.resolve();
    });

    expect(check).toHaveBeenCalledTimes(1);
    expect(actionButton().textContent).toBe("No updates available");
    expect(actionButton().disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Up to date");
  });

  it("re-enables the button and switches back to Check for updates after the 60s cooldown expires", async () => {
    let current = idleState(null);
    const check = vi.fn(async () => {
      current = idleState(new Date().toISOString());
      return current;
    });

    await renderWithBridge({
      state: vi.fn(async () => current),
      check,
      download: vi.fn(async () => current),
      install: vi.fn(async () => current),
    });

    await act(async () => {
      actionButton().click();
      await Promise.resolve();
    });

    expect(actionButton().disabled).toBe(true);
    expect(actionButton().textContent).toBe("No updates available");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(actionButton().disabled).toBe(false);
    expect(actionButton().textContent).toBe("Check for updates");
    expect(container.querySelector('[data-testid="menu-status"]')?.getAttribute("data-up-to-date")).toBe(
      "false",
    );
  });

  it("immediately enables Download update when polled state transitions to available", async () => {
    let current: DesktopUpdateState = idleState(null);
    const check = vi.fn(async () => {
      current = idleState(new Date().toISOString());
      return current;
    });

    await renderWithBridge({
      state: vi.fn(async () => current),
      check,
      download: vi.fn(async () => current),
      install: vi.fn(async () => current),
    });

    await act(async () => {
      actionButton().click();
      await Promise.resolve();
    });

    expect(actionButton().disabled).toBe(true);
    expect(actionButton().textContent).toBe("No updates available");

    current = {
      phase: "available",
      currentVersion: "0.16.1",
      availableVersion: "0.16.2",
      percent: null,
      message: null,
      checkedAt: new Date().toISOString(),
    };

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100);
    });

    expect(actionButton().disabled).toBe(false);
    expect(actionButton().textContent).toBe("Download update");
  });
});
