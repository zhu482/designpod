// @vitest-environment jsdom

import type { RakazoDesktop } from "@opendesignbot/contracts";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellTopBarOwner } from "./shell-topbar-context";
import { ShellTopBarProvider, ShellTopBarSlot, ShellTrafficZone } from "./shell-topbar-context";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.rakazoDesktop;
  vi.unstubAllGlobals();
});

function TestShell({ activeOwner }: { activeOwner: ShellTopBarOwner }) {
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  return (
    <ShellTopBarProvider slotElement={slotEl} activeOwner={activeOwner}>
      <header data-testid="shell-topbar">
        <ShellTrafficZone />
        <div ref={setSlotEl} data-testid="shell-topbar-slot" />
      </header>
      <main>
        <ShellTopBarSlot owner="chat">
          <span>Chat Slot</span>
        </ShellTopBarSlot>
        <ShellTopBarSlot owner="library">
          <span>Library Slot</span>
        </ShellTopBarSlot>
        <ShellTopBarSlot owner="settings">
          <span>Settings Slot</span>
        </ShellTopBarSlot>
      </main>
    </ShellTopBarProvider>
  );
}

describe("ShellTopBar", () => {
  it("reserves macOS traffic-light clearance without a vertical divider in darwin desktop mode", () => {
    window.rakazoDesktop = { platform: "darwin" } as RakazoDesktop;
    act(() => root.render(<TestShell activeOwner="chat" />));

    const zone = host.querySelector<HTMLElement>('[data-testid="shell-traffic-zone"]');
    expect(zone?.dataset.chromeKind).toBe("darwin");
    expect(zone?.className).toContain("app-drag");
    expect(zone?.className).not.toContain("border-e");
    expect(zone?.className).not.toContain("border-r");
  });

  it("renders frameless controls on Linux and compact spacer on Web", () => {
    window.rakazoDesktop = { platform: "linux" } as RakazoDesktop;
    act(() => root.render(<TestShell activeOwner="chat" />));
    const linuxZone = host.querySelector<HTMLElement>('[data-testid="shell-traffic-zone"]');
    expect(linuxZone?.dataset.chromeKind).toBe("controls");
    expect(linuxZone?.querySelectorAll("button").length).toBe(3);

    delete window.rakazoDesktop;
    act(() => root.render(<TestShell activeOwner="chat" />));
    const webZone = host.querySelector<HTMLElement>('[data-testid="shell-traffic-zone"]');
    expect(webZone?.dataset.chromeKind).toBe("none");
  });

  it("portals only the active owner into the unified topbar slot", () => {
    act(() => root.render(<TestShell activeOwner="chat" />));
    const slot = () => host.querySelector<HTMLElement>('[data-testid="shell-topbar-slot"]');
    expect(slot()?.textContent).toBe("Chat Slot");

    act(() => root.render(<TestShell activeOwner="library" />));
    expect(slot()?.textContent).toBe("Library Slot");

    act(() => root.render(<TestShell activeOwner="settings" />));
    expect(slot()?.textContent).toBe("Settings Slot");
  });

  it("falls back to an inline 48px header when rendered standalone outside ShellTopBarProvider", () => {
    act(() =>
      root.render(
        <ShellTopBarSlot owner="chat" fallbackTestId="standalone-header">
          <span>Standalone Slot</span>
        </ShellTopBarSlot>,
      ),
    );
    const header = host.querySelector<HTMLElement>('[data-testid="standalone-header"]');
    expect(header?.tagName).toBe("HEADER");
    expect(header?.className).toContain("h-12");
    expect(header?.textContent).toBe("Standalone Slot");
  });
});
