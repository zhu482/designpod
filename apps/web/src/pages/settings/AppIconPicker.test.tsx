// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OdbDesktop } from "../../lib/platform/desktop";
import { createQueryRoot } from "../../lib/query/query-root.test-support";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));
vi.mock("@opendesignbot/i18n/app-icon", () => ({ appIconLabel: (icon: string) => icon }));
vi.mock("../../lib/query/rpc", () => ({
  rpc: {},
  rpcForSpace: () => ({}),
  createSpaceRpc: () => ({}),
  selectedSpaceId: () => null,
}));

import { AppIconPicker } from "./AppIconPicker";

let root: ReturnType<typeof createQueryRoot>;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete window.odbDesktop;
  vi.unstubAllGlobals();
});

function pressed() {
  return container.querySelector("[aria-pressed=true]")?.getAttribute("aria-label");
}

it("renders the active default app icon from the desktop bridge", async () => {
  const set = vi.fn(async () => true);
  window.odbDesktop = {
    appIcon: { get: async () => "default", set },
  } as unknown as OdbDesktop;
  await act(async () => root.render(<AppIconPicker />));
  await vi.waitFor(() => expect(pressed()).toBe("default"));
  expect(container.querySelectorAll("img")).toHaveLength(1);
  expect(container.querySelector("img")?.getAttribute("src")).toBe("/app-icons/default.webp");
  expect(set).not.toHaveBeenCalled();
});
