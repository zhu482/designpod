// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { updateUser, prepareUserAvatarFileMock } = vi.hoisted(() => ({
  updateUser: vi.fn(),
  prepareUserAvatarFileMock: vi.fn(),
}));

vi.mock("../../lib/auth/auth", () => ({
  authClient: { updateUser },
}));

vi.mock("../../lib/auth/auth-capabilities", () => ({
  fetchAuthCapabilities: vi.fn(async () => ({ providers: [] })),
}));

vi.mock("../../lib/auth/passkeys", () => ({
  usePasskeysSupported: () => false,
}));

vi.mock("../../lib/avatar/prepare-user-avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/avatar/prepare-user-avatar")>();
  return {
    ...actual,
    prepareUserAvatarFile: prepareUserAvatarFileMock,
  };
});

vi.mock("../../components/account/AccountAccess", () => ({
  AccountAccess: () => null,
  LinkSsoRow: () => null,
}));

vi.mock("../../components/account/PasskeySettings", () => ({
  PasskeySettings: () => null,
}));

vi.mock("../../components/settings/ApiKeysSettings", () => ({
  ApiKeysSettings: () => <div data-testid="mock-api-keys" />,
}));

vi.mock("../../components/settings/McpClientsSettings", () => ({
  McpClientsSettings: () => <div data-testid="mock-mcp-clients" />,
}));

vi.mock("../../components/settings/LoomMcpAccessCard", () => ({
  LoomMcpAccessCard: () => <div data-testid="mock-loom-mcp-access" />,
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, idx) => `${text}${idx > 0 ? values[idx - 1] : ""}${part}`, ""),
    i18n: { locale: "zh-CN" },
  }),
}));

import { PrepareUserAvatarError } from "../../lib/avatar/prepare-user-avatar";
import { LoomApiMcpPanel, LoomProfilePanel } from "./LoomPersonalSettingsPanels";

let activeUnmount: (() => Promise<void>) | null = null;

afterEach(async () => {
  await activeUnmount?.();
  activeUnmount = null;
  vi.clearAllMocks();
});

async function mountProfile(props: {
  name?: string;
  email?: string;
  image?: string | null;
  onNameSaved?: () => Promise<void>;
}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoomProfilePanel
          name={props.name ?? "ZZ"}
          email={props.email ?? "zz@example.com"}
          image={props.image ?? null}
          onNameSaved={props.onNameSaved}
        />
      </QueryClientProvider>,
    );
  });

  activeUnmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return container;
}

describe("LoomProfilePanel avatar upload", () => {
  it("uploads a prepared avatar, calls authClient.updateUser, refreshes session, and renders preview", async () => {
    const encoded = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4";
    prepareUserAvatarFileMock.mockResolvedValue(encoded);
    updateUser.mockResolvedValue({ data: { status: true }, error: null });
    const onNameSaved = vi.fn(async () => undefined);

    const container = await mountProfile({ onNameSaved });
    expect(container.querySelector('[data-testid="profile-avatar-initial"]')?.textContent).toBe("Z");
    expect(container.querySelector('[data-testid="profile-avatar-remove"]')).toBeNull();

    const input = container.querySelector<HTMLInputElement>('[data-testid="profile-avatar-input"]')!;
    const file = new File(["img"], "cat.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(prepareUserAvatarFileMock).toHaveBeenCalledWith(file);
    expect(updateUser).toHaveBeenCalledWith({ image: encoded });
    expect(onNameSaved).toHaveBeenCalledOnce();
    const img = container.querySelector<HTMLImageElement>('[data-testid="profile-avatar-image"]');
    expect(img?.getAttribute("src")).toBe(encoded);
    expect(container.querySelector('[data-testid="profile-avatar-remove"]')).not.toBeNull();
  });

  it("removes an existing avatar by setting image to null", async () => {
    updateUser.mockResolvedValue({ data: { status: true }, error: null });
    const onNameSaved = vi.fn(async () => undefined);
    const existing = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4";

    const container = await mountProfile({ image: existing, onNameSaved });
    expect(container.querySelector('[data-testid="profile-avatar-image"]')?.getAttribute("src")).toBe(
      existing,
    );

    const removeBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="profile-avatar-remove"]',
    )!;
    await act(async () => {
      removeBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(updateUser).toHaveBeenCalledWith({ image: null });
    expect(onNameSaved).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-testid="profile-avatar-image"]')).toBeNull();
    expect(container.querySelector('[data-testid="profile-avatar-initial"]')?.textContent).toBe("Z");
  });

  it("shows an inline alert when an invalid file is selected", async () => {
    prepareUserAvatarFileMock.mockRejectedValue(
      new PrepareUserAvatarError("invalid-type", "bad type"),
    );

    const container = await mountProfile({});
    const input = container.querySelector<HTMLInputElement>('[data-testid="profile-avatar-input"]')!;
    const file = new File(["oops"], "doc.pdf", { type: "application/pdf" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    expect(updateUser).not.toHaveBeenCalled();
    const alert = container.querySelector('[data-testid="profile-avatar-error"]');
    expect(alert?.textContent).toContain("PNG, JPG, WebP, or GIF");
  });

  it("keeps MCP and API keys out of Profile and mounts them inside LoomApiMcpPanel", async () => {
    const profileContainer = await mountProfile({});
    expect(profileContainer.querySelector('[data-testid="mock-loom-mcp-access"]')).toBeNull();
    expect(profileContainer.querySelector('[data-testid="mock-api-keys"]')).toBeNull();
    expect(profileContainer.querySelector('[data-testid="mock-mcp-clients"]')).toBeNull();

    await activeUnmount?.();
    activeUnmount = null;

    const apiMcpContainer = document.createElement("div");
    document.body.appendChild(apiMcpContainer);
    const root = createRoot(apiMcpContainer);
    await act(async () => {
      root.render(<LoomApiMcpPanel />);
    });
    activeUnmount = async () => {
      await act(async () => root.unmount());
      apiMcpContainer.remove();
    };

    expect(apiMcpContainer.querySelector('[data-testid="loom-api-mcp-panel"]')).not.toBeNull();
    expect(apiMcpContainer.querySelector('[data-testid="mock-loom-mcp-access"]')).not.toBeNull();
    expect(apiMcpContainer.querySelector('[data-testid="mock-api-keys"]')).not.toBeNull();
    expect(apiMcpContainer.querySelector('[data-testid="mock-mcp-clients"]')).not.toBeNull();
  });
});
