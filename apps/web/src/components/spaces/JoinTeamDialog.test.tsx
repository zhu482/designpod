// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JoinTeamDialog, parseTeamInviteInput } from "./JoinTeamDialog";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@designpod/ui-web", () => {
  const Plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
      <button {...props} />
    ),
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogContent: Plain,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    DialogFooter: Plain,
    DialogHeader: Plain,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    Input: ({
      size: _size,
      ...props
    }: Omit<ComponentProps<"input">, "size"> & { size?: string }) => <input {...props} />,
  };
});

afterEach(() => {
  delete (window as { odbDesktop?: unknown }).odbDesktop;
  vi.restoreAllMocks();
});

describe("parseTeamInviteInput", () => {
  it("resolves same-origin invite URLs, relative paths, and raw IDs as internal routes", () => {
    expect(
      parseTeamInviteInput(
        "http://127.0.0.1:5173/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "internal",
      path: "/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });

    expect(parseTeamInviteInput("/join/abc12345", "http://127.0.0.1:5173")).toEqual({
      kind: "internal",
      path: "/join/abc12345",
    });

    expect(
      parseTeamInviteInput("074e90e8-8a68-4e2d-a074-a30ec23dab13", "http://127.0.0.1:5173"),
    ).toEqual({
      kind: "internal",
      path: "/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });
  });

  it("resolves cross-origin LAN and tunnel invite URLs as external navigations", () => {
    expect(
      parseTeamInviteInput(
        "https://cool-demo.trycloudflare.com/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "external",
      url: "https://cool-demo.trycloudflare.com/join/074e90e8-8a68-4e2d-a074-a30ec23dab13",
    });

    expect(
      parseTeamInviteInput(
        "http://172.16.88.102:5173/invite/token_123456/",
        "http://127.0.0.1:5173",
      ),
    ).toEqual({
      kind: "external",
      url: "http://172.16.88.102:5173/invite/token_123456",
    });
  });

  it("rejects non-invite URLs, javascript schemes, and garbage input", () => {
    expect(parseTeamInviteInput("javascript:alert(1)", "http://127.0.0.1:5173")).toBeNull();
    expect(
      parseTeamInviteInput("https://evil.example/app/bot-1", "http://127.0.0.1:5173"),
    ).toBeNull();
    expect(parseTeamInviteInput("   ", "http://127.0.0.1:5173")).toBeNull();
  });
});

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("JoinTeamDialog", () => {
  it("switches servers natively via desktopBridge.server.connectInvite when running in Desktop", async () => {
    const connectInvite = vi.fn(async () => ({ ok: true }));
    (window as { odbDesktop?: unknown }).odbDesktop = {
      server: { change: vi.fn(), connectInvite },
    };
    const onOpenChange = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<JoinTeamDialog open={true} onOpenChange={onOpenChange} />);
      });
      const input = host.querySelector<HTMLInputElement>("input")!;
      const form = host.querySelector<HTMLFormElement>("form")!;
      await act(async () => {
        setNativeInputValue(input, "http://172.16.88.182:45173/join/inv-123456");
      });
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(connectInvite).toHaveBeenCalledWith("http://172.16.88.182:45173/join/inv-123456");
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("keeps the dialog open and shows an error when desktop connectInvite fails", async () => {
    const connectInvite = vi.fn(async () => ({
      ok: false,
      error: "Nothing is listening at that address yet.",
    }));
    (window as { odbDesktop?: unknown }).odbDesktop = {
      server: { change: vi.fn(), connectInvite },
    };
    const onOpenChange = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<JoinTeamDialog open={true} onOpenChange={onOpenChange} />);
      });
      const input = host.querySelector<HTMLInputElement>("input")!;
      const form = host.querySelector<HTMLFormElement>("form")!;
      await act(async () => {
        setNativeInputValue(input, "http://172.16.88.182:45173/join/inv-123456");
      });
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Nothing is listening at that address yet.",
      );
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
