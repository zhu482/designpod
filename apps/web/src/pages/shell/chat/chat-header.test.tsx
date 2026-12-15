// @vitest-environment jsdom

import type { Bot } from "@designpod/contracts";
import { BOT_COLORS } from "@designpod/contracts";
import type * as UiWeb from "@designpod/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const writeText = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));
vi.mock("@designpod/ui-web", async (importOriginal) => {
  const { useCopyText } = await importOriginal<typeof UiWeb>();
  const Plain = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    useCopyText,
    BotAvatar: () => null,
    Input: (props: Record<string, unknown>) => <input {...props} />,
    GroupAvatar: () => null,
    Button: ({
      variant: _v,
      size: _s,
      ...props
    }: ComponentProps<"button"> & Record<string, unknown>) => <button type="button" {...props} />,
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Plain,
    DialogHeader: Plain,
    DialogTitle: Plain,
    Popover: Plain,
    PopoverContent: Plain,
    PopoverTrigger: ({ children, ...props }: ComponentProps<"button">) => (
      <button type="button" {...props}>
        {children}
      </button>
    ),
  };
});
vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => children,
}));

import { ChatHeader } from "./chat-header";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  writeText.mockClear();
  delete window.odbDesktop;
  vi.unstubAllGlobals();
});

function renderHeader({
  inGroup = false,
  waitingForReply = false,
  status,
}: { inGroup?: boolean; waitingForReply?: boolean; status?: Bot["status"] } = {}) {
  act(() =>
    root.render(
      <ChatHeader
        inGroup={inGroup}
        active={
          inGroup
            ? undefined
            : ({ id: "bot-1", name: "Helper", color: BOT_COLORS[0], status } as Bot)
        }
        activeGroup={undefined}
        activeSnapshot={null}
        waitingForReply={waitingForReply}
        phoneCallsEnabled={false}
        voiceReady={false}
        inCall={false}
        panelOpen={false}
        onOpenNavigation={() => undefined}
        onTogglePanel={() => undefined}
        onCall={() => undefined}
      />,
    ),
  );
}

const gift = () => container.querySelector<HTMLButtonElement>('[aria-label="Invite a friend"]');

it("clears the macOS traffic lights beside Open navigation on a narrow desktop window", () => {
  window.odbDesktop = { platform: "darwin" } as never;
  renderHeader();
  expect(container.querySelector('[aria-label="Open navigation"]')!.className).toContain(
    "md:hidden",
  );
  const spacer = container.querySelector<HTMLElement>('[aria-hidden="true"].app-drag');
  expect(spacer?.className).toContain("md:hidden");
  expect(spacer?.style.width).toBe("72px");

  delete window.odbDesktop;
  renderHeader();
  expect(container.querySelector('[aria-hidden="true"].app-drag')).toBeNull();
});

it("never renders the removed referral gift invite button", () => {
  renderHeader();
  expect(gift()).toBeNull();
  renderHeader({ inGroup: true });
  expect(gift()).toBeNull();
});

it("renders an amber waiting-for-reply dot when waiting on the user and green otherwise", () => {
  renderHeader();
  const defaultDot = container.querySelector('[data-testid="bot-settings-trigger"] > span');
  expect(defaultDot?.className).toContain("bg-success");
  expect(defaultDot?.getAttribute("data-waiting-for-reply")).toBeNull();

  renderHeader({ waitingForReply: true });
  const waitingDot = container.querySelector('[data-testid="bot-settings-trigger"] > span');
  expect(waitingDot?.className).toContain("bg-amber-500");
  expect(waitingDot?.getAttribute("data-waiting-for-reply")).toBe("true");
});
