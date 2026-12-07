// @vitest-environment jsdom

import { flush } from "@opendesignbot/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Organization } from "../../lib/spaces/organizations";

const { membersList, inviteCreate, inviteCancel, writeClipboard, toast } = vi.hoisted(() => ({
  membersList: vi.fn(),
  inviteCreate: vi.fn(),
  inviteCancel: vi.fn(),
  writeClipboard: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("@opendesignbot/ui-web", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Badge: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    Button: ({ children, ...props }: ComponentProps<"button">) => (
      <button {...props}>{children}</button>
    ),
    CopyTextFallback: ({
      open,
      text,
      label,
    }: {
      open: boolean;
      text: string;
      label: string;
    }) => (open ? <div data-testid="copy-fallback">{`${label}:${text}`}</div> : null),
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogContent: Box,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    DialogFooter: Box,
    DialogHeader: Box,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    Input: ({ autoFocus: _autoFocus, size: _size, ...props }: ComponentProps<"input"> & { size?: string }) => (
      <input {...props} />
    ),
    toast,
    writeClipboard,
  };
});

vi.mock("../../lib/query/rpc", () => {
  const rpc = {
    organizations: {
      list: vi.fn().mockResolvedValue({ organizations: [], activeOrganizationId: "org-1" }),
      members: { list: membersList },
      invitations: { create: inviteCreate, cancel: inviteCancel },
    },
  };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => "space-1",
    selectSpace: () => true,
  };
});

import { QueryUserProvider } from "../../lib/query/query";
import { InviteOrganizationMembersDialog } from "./InviteOrganizationMembersDialog";

const org: Organization = {
  id: "org-1",
  name: "测试",
  defaultSpaceId: "space-1",
  spaceIds: ["space-1"],
  canManage: true,
  role: "owner",
  memberCount: 2,
};

let container: HTMLDivElement;
let root: Root;

async function renderDialog(
  onOpenChange = vi.fn(),
  onManageMembers = vi.fn(),
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="user-1">
          <InviteOrganizationMembersDialog
            open
            onOpenChange={onOpenChange}
            organization={org}
            onManageMembers={onManageMembers}
          />
        </QueryUserProvider>
      </QueryClientProvider>,
    );
  });
  await act(flush);
  return { onOpenChange, onManageMembers };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  membersList.mockReset().mockResolvedValue({
    members: [
      { userId: "user-1", name: "zzh", email: "zzh@example.com", image: null, role: "owner", manageable: false, roleChangeable: false },
      { userId: "user-2", name: "Alex", email: "alex@example.com", image: null, role: "member", manageable: true, roleChangeable: true },
    ],
    invitations: [
      { id: "inv-1", email: "pending@example.com", url: "https://loom.test/invite/abc", expiresAt: "2026-12-20T00:00:00Z" },
    ],
    canManage: true,
  });
  inviteCreate.mockReset();
  inviteCancel.mockReset().mockResolvedValue({ ok: true });
  writeClipboard.mockReset().mockResolvedValue(true);
  toast.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("renders active organization description and copies a link-only invite without email", async () => {
  inviteCreate.mockResolvedValue({
    url: "http://172.16.88.102:5173/join/open-link-1",
    emailed: false,
  });
  await renderDialog();

  expect(container.textContent).toContain("测试");
  expect(container.textContent).toContain("pending@example.com");
  expect(container.querySelector('input[type="email"]')).toBeNull();

  const openLinkBtn = Array.from(container.querySelectorAll("button")).find(
    (btn) => btn.textContent?.trim() === "Copy invite link",
  )!;
  expect(openLinkBtn).toBeTruthy();

  await act(async () => openLinkBtn.click());
  await act(flush);

  expect(inviteCreate).toHaveBeenCalledWith({ organizationId: "org-1" });
  expect(writeClipboard).toHaveBeenCalledWith(
    "http://172.16.88.102:5173/join/open-link-1",
    expect.any(Function),
  );
});

it("supports copying and cancelling pending invitations and jumping to full members settings", async () => {
  const onOpenChange = vi.fn();
  const onManageMembers = vi.fn();
  await renderDialog(onOpenChange, onManageMembers);

  const copyBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Copy invite link"]')!;
  await act(async () => copyBtn.click());
  await act(flush);
  expect(writeClipboard).toHaveBeenCalledWith(
    "https://loom.test/invite/abc",
    expect.any(Function),
  );

  const cancelBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Cancel invitation"]')!;
  await act(async () => cancelBtn.click());
  await act(flush);
  expect(inviteCancel).toHaveBeenCalledWith({
    organizationId: "org-1",
    invitationId: "inv-1",
  });

  const manageBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes("Manage all members"),
  )!;
  await act(async () => manageBtn.click());
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onManageMembers).toHaveBeenCalledOnce();
});
