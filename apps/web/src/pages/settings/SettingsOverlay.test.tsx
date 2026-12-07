// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${values[index - 1] ?? ""}${part}`),
    i18n: { locale: "en" },
  }),
}));

vi.mock("@opendesignbot/ui-web", () => ({
  Button: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogClose: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogContent: ({
    children,
    showCloseButton: _showCloseButton,
    initialFocus: _initialFocus,
    ...props
  }: { children?: ReactNode; showCloseButton?: boolean; initialFocus?: unknown } & Omit<
    React.ComponentProps<"div">,
    "children"
  >) => <div {...props}>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  ListSearchInput: ({
    query,
    setQuery,
    label,
    placeholder,
    clearLabel,
    onKeyDown,
    "data-testid": dataTestId,
  }: {
    query: string;
    setQuery: (next: string) => void;
    label: string;
    placeholder: string;
    clearLabel?: string;
    onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
    "data-testid"?: string;
  }) => (
    <div>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={query}
        data-testid={dataTestId}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {query ? (
        <button type="button" aria-label={clearLabel ?? "清空搜索"} onClick={() => setQuery("")} />
      ) : null}
    </div>
  ),
  OptionSelect: ({
    value,
    onValueChange,
    options,
    ...props
  }: {
    value: string | null;
    onValueChange: (val: string) => void;
    options: readonly { value: string; label: string }[];
  } & React.ComponentProps<"select">) => (
    <select value={value ?? ""} onChange={(e) => onValueChange(e.target.value)} {...props}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("./AccountSettingsOverlay", () => ({
  ComputerSettingsPanel: () => null,
  GeneralSettingsPanels: () => null,
  UpdatesSettingsPanel: () => null,
}));
vi.mock("./LoomPersonalSettingsPanels", () => ({
  LoomAgentDockPanel: () => null,
  LoomApiMcpPanel: () => <div data-testid="loom-api-mcp-panel" />,
  LoomAppBehaviorPanel: () => null,
  LoomAppearancePanel: () => null,
  LoomComputerUsePanel: ({ children }: { children?: ReactNode }) => (
    <div data-testid="loom-computer-use-panel">{children}</div>
  ),
  LoomGeneralPanel: () => null,
  LoomNotificationsPanel: () => null,
  LoomProfilePanel: () => null,
  LoomUpdatesPanel: () => <div data-testid="loom-updates-panel" />,
}));
vi.mock("./LoomWorkspaceSettingsPanels", () => ({
  LoomAuditLogDirectPanel: () => <div data-testid="loom-audit-log-direct" />,
  LoomBotDefaultsPanel: ({
    spaceId,
    showChatModelOverride,
  }: {
    spaceId?: string | null;
    showChatModelOverride?: boolean;
  }) => (
    <div
      data-testid="loom-bot-defaults-panel"
      data-space-id={spaceId ?? ""}
      data-chat-override={showChatModelOverride ? "true" : "false"}
    />
  ),
  LoomBrowserProfilesPanel: () => <div data-testid="loom-browser-profiles-panel" />,
  LoomMembersDirectPanel: () => <div data-testid="loom-members-direct" />,
  LoomMigrationPanel: () => <div data-testid="loom-migration-panel" />,
  LoomNotificationChannelsPanel: () => <div data-testid="loom-notification-channels" />,
  LoomPersonalityPanel: () => <div data-testid="loom-personality-panel" />,
  LoomRemoteDesktopPanel: ({ children }: { children?: ReactNode }) => (
    <div data-testid="loom-remote-desktop-panel">{children}</div>
  ),
  LoomSitesSettingsPanel: () => <div data-testid="loom-sites-panel" />,
  LoomStorageSettingsPanel: () => <div data-testid="loom-storage-panel" />,
  LoomWorkspaceGeneralPanel: ({
    space,
    onDeleteSpace,
  }: {
    space?: { id: string; name: string } | null;
    onDeleteSpace?: (id: string) => Promise<void>;
  }) => (
    <button
      type="button"
      data-testid="loom-workspace-general-panel"
      data-space-id={space?.id ?? ""}
      onClick={() => space && void onDeleteSpace?.(space.id)}
    >
      {space?.name ?? "Workspace"}
    </button>
  ),
}));

vi.mock("../../components/billing/PlanUsage", () => ({ PlanUsage: () => null }));
vi.mock("./UsageSettingsPanel", () => ({ UsageSettingsPanel: () => null }));
const { memoryConfigs, memoryConfigChange, providerConfig, updaterStatus } = vi.hoisted(() => ({
  memoryConfigs: [] as unknown[],
  memoryConfigChange: { current: (_config: unknown) => {} },
  providerConfig: vi.fn(async (_spaceId: string): Promise<unknown> => null),
  updaterStatus: vi.fn(async (): Promise<unknown> => ({ installKind: "compose" })),
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: { updater: { status: updaterStatus } },
  createSpaceRpc: () => ({ memory: { providerConfig: () => providerConfig("") } }),
  selectedSpaceId: () => null,
  rpcForSpace: (spaceId: string) => ({
    memory: { providerConfig: () => providerConfig(spaceId) },
  }),
}));
vi.mock("./PaymentWalletSettingsPanel", () => ({ PaymentWalletSettingsPanel: () => null }));
vi.mock("./MemorySettingsOverlay", () => ({
  MemorySettingsOverlay: ({
    config,
    onConfigChange,
  }: {
    config: unknown;
    onConfigChange: (config: unknown) => void;
  }) => {
    memoryConfigs.push(config);
    memoryConfigChange.current = onConfigChange;
    return null;
  },
}));
vi.mock("../../components/spaces/SpaceMembersSettings", () => ({
  SpaceMembersSettings: ({ space }: { space: { id: string } }) => (
    <div data-testid="space-members">{space.id}</div>
  ),
}));
vi.mock("./SpaceSettingOverrides", () => ({ SpaceSettingOverrides: () => null }));
vi.mock("./SpaceSettingsPanel", () => ({
  SpaceSettingsPanel: ({
    space,
    onDelete,
  }: {
    space: { name: string };
    onDelete: () => Promise<void>;
  }) => (
    <button type="button" data-testid="space-settings" onClick={() => void onDelete()}>
      {space.name}
    </button>
  ),
}));
const { scopes, recordScope } = vi.hoisted(() => {
  const scopes: string[] = [];
  return {
    scopes,
    recordScope:
      (name: string) =>
      ({ scope }: { scope: string }) => {
        scopes.push(`${name}:${scope}`);
        return null;
      },
  };
});
vi.mock("../model-settings/ModelSettingsOverlay", () => ({
  ModelSettingsOverlay: recordScope("models"),
}));
vi.mock("./VoiceSettingsOverlay", () => ({ VoiceSettingsOverlay: recordScope("voice") }));
vi.mock("../../components/settings/ApprovalRulesSettings", () => ({
  ApprovalRulesSettings: recordScope("confirmations"),
}));
vi.mock("../../components/vault/VaultSettings", () => ({ VaultSettings: recordScope("vault") }));
vi.mock("./OrganizationSettingsPanel", () => ({
  OrganizationOptionsMenu: ({ onActivityLog }: { onActivityLog: () => void }) => (
    <button type="button" aria-label="Organization options" onClick={onActivityLog} />
  ),
  OrganizationSettingsPanel: ({
    page,
    onPageChange,
  }: {
    page: string;
    onPageChange: (page: "main" | "members" | "log") => void;
  }) => (
    <div data-testid="organization-page" data-page={page}>
      <button type="button" onClick={() => onPageChange("members")}>
        Members
      </button>
    </div>
  ),
}));
const { cloudComputerCount } = vi.hoisted(() => ({ cloudComputerCount: { current: 0 } }));
vi.mock("../../components/computers/CloudComputerSizes", () => ({
  CloudComputerSizes: () => <div data-testid="cloud-computers" />,
  useCloudComputers: () => ({
    data: { computers: Array.from({ length: cloudComputerCount.current }) },
    isError: false,
  }),
}));
vi.mock("../../components/computers/ComputerDeviceSettings", () => ({
  ComputerDeviceSettings: () => <div data-testid="computer-devices" />,
  useThisComputer: () => ({ thisComputer: null, plainHttp: false }),
  userDevicesQuery: () => ({ queryKey: ["user:", "userDevices"], queryFn: async () => [] }),
}));
vi.mock("../../components/computers/ComputersUnavailableHint", () => ({
  computersAreUnavailable: () => false,
}));

import { SettingsOverlay } from "./SettingsOverlay";

const acme = { id: "space-a", name: "Acme" };
const spaces = [acme, { id: "space-b", name: "Beta" }];

async function render(props: Partial<React.ComponentProps<typeof SettingsOverlay>>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rerender = async (next: Partial<React.ComponentProps<typeof SettingsOverlay>>) => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SettingsOverlay
            name="Jamie"
            timezone={null}
            onTimezoneChange={async () => undefined}
            memoryConfig={null}
            onMemoryConfigChange={() => undefined}
            onClose={() => undefined}
            section="general"
            onSectionChange={() => undefined}
            shellRpc={{} as never}
            {...next}
          />
        </QueryClientProvider>,
      );
    });
  };
  await rerender(props);
  return {
    container,
    rerender,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

function button(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label,
  );
  if (!match) throw new Error(`Missing ${label}`);
  return match;
}

it("renders all standalone global and workspace sections in one unified sidebar without dual-scope toggles", async () => {
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({
    space: acme,
    spaces,
    section: "general",
    onSectionChange,
  });
  try {
    expect(container.querySelector('[data-testid="settings-open-workspace"]')).toBeNull();
    expect(container.querySelector('[data-testid="settings-bottom-personal"]')).toBeNull();

    // Unmerged Global items across AI & Credentials, Core, Account, and Device
    for (const id of [
      "models",
      "confirmations",
      "vault",
      "general",
      "appearance",
      "notifications",
      "voice",
      "profile",
      "usage",
      "app-behavior",
      "agent-dock",
      "screenshot",
      "computer",
      "updates",
    ]) {
      expect(
        container.querySelector(`[data-testid="settings-nav-${id}"]`),
        `Expected global nav item ${id}`,
      ).not.toBeNull();
    }

    // Unmerged Workspace-scoped items below the workspace switcher
    for (const id of [
      "workspace-general",
      "bot-defaults",
      "memory",
      "browser-profiles",
      "messaging",
      "members",
      "audit-log",
      "storage",
      "migration",
    ]) {
      expect(
        container.querySelector(`[data-testid="settings-nav-${id}"]`),
        `Expected workspace nav item ${id}`,
      ).not.toBeNull();
    }

    // Verify the 4-block DOM order: AI & Security -> Workspace -> Personal -> Device
    const orderedIds = [...container.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) =>
      el.getAttribute("data-testid")?.replace("settings-nav-", ""),
    );
    expect(orderedIds.indexOf("models")).toBeLessThan(orderedIds.indexOf("workspace-general"));
    expect(orderedIds.indexOf("workspace-general")).toBeLessThan(
      orderedIds.indexOf("bot-defaults"),
    );
    expect(orderedIds.indexOf("bot-defaults")).toBeLessThan(orderedIds.indexOf("general"));
    expect(orderedIds.indexOf("general")).toBeLessThan(orderedIds.indexOf("app-behavior"));

    const searchInput = container.querySelector<HTMLInputElement>(
      '[data-testid="settings-search-input"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(searchInput, "Vault");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="settings-nav-vault"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="settings-nav-appearance"]')).toBeNull();
  } finally {
    await cleanup();
  }
});

it("shows a read-only workspace badge without a switcher dropdown and enables chat model override inside bot defaults", async () => {
  const { container, cleanup } = await render({
    space: acme,
    spaces,
    section: "bot-defaults",
  });
  try {
    expect(container.querySelector('[data-testid="settings-workspace-select"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="settings-workspace-name-badge"]')?.textContent,
    ).toBe("Acme");
    expect(
      container.querySelector('[data-testid="settings-workspace-scope-badge"]')?.textContent,
    ).toBe("Scope: Acme");

    const botDefaults = container.querySelector('[data-testid="loom-bot-defaults-panel"]');
    expect(botDefaults?.getAttribute("data-space-id")).toBe("space-a");
    expect(botDefaults?.getAttribute("data-chat-override")).toBe("true");
  } finally {
    await cleanup();
  }
});

it("routes legacy section deep links into their merged unified sections", async () => {
  const onDeleteSpace = vi.fn(async () => undefined);
  const { container, cleanup } = await render({
    space: { ...acme, canDelete: true },
    spaces,
    onDeleteSpace,
    section: "space",
  });
  try {
    expect(container.querySelector("h2")?.textContent).toBe("Workspace Overview");
    expect(
      container
        .querySelector('[data-testid="settings-nav-workspace-general"]')
        ?.getAttribute("aria-current"),
    ).toBe("page");
    const panel = container.querySelector<HTMLButtonElement>(
      '[data-testid="loom-workspace-general-panel"]',
    );
    await act(async () => panel?.click());
    expect(onDeleteSpace).toHaveBeenCalledWith("space-a");
  } finally {
    await cleanup();
  }
});

it("reports a section picked in the nav so the shell can keep it in the URL", async () => {
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ onSectionChange });
  try {
    const usage = container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-usage"]');
    if (!usage) throw new Error("Missing Usage nav item");
    await act(async () => usage.click());
    expect(onSectionChange).toHaveBeenCalledWith("usage");
  } finally {
    await cleanup();
  }
});

it("opens a linked billing section once billing turns out to be on", async () => {
  const { container, rerender, cleanup } = await render({
    section: "billing",
    billingEnabled: false,
  });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(shown()).toBe("general");
    await rerender({ section: "billing", billingEnabled: true });
    expect(shown()).toBe("billing");
    expect(
      container.querySelector('[data-testid="settings-nav-billing"]')?.getAttribute("aria-current"),
    ).toBe("page");
  } finally {
    await cleanup();
  }
});

it("edits the account's standalone models, voice, confirmations, and vault", async () => {
  scopes.length = 0;
  const props = { space: acme, spaces };
  const { container, rerender, cleanup } = await render({ ...props, section: "models" });
  try {
    for (const section of ["models", "voice", "confirmations", "vault"] as const) {
      await rerender({ ...props, section });
    }
    const vaultNav = container.querySelector('[data-testid="settings-nav-vault"]');
    expect(vaultNav?.textContent).toBe("Vault");
    expect(vaultNav?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector("h2")?.textContent).toBe("Vault");
    expect(new Set(scopes)).toEqual(
      new Set(["models:account", "voice:account", "confirmations:account", "vault:account"]),
    );
  } finally {
    await cleanup();
  }
});

it("edits the memory of the space the app is showing, even after another space's page", async () => {
  memoryConfigs.length = 0;
  providerConfig.mockReset();
  const shown = {
    provider: "mem0",
    settings: {},
    defaultMemoryScope: "shared" as const,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const onMemoryConfigChange = vi.fn();
  const { cleanup } = await render({
    space: spaces[1],
    spaces,
    section: "memory",
    memoryConfig: shown,
    onMemoryConfigChange,
  });
  try {
    expect(memoryConfigs.at(-1)).toBe(shown);
    await act(async () => memoryConfigChange.current(null));
    expect(onMemoryConfigChange).toHaveBeenCalledWith(null);
    expect(providerConfig).not.toHaveBeenCalled();
  } finally {
    await cleanup();
  }
});

const updatesNav = (container: HTMLElement) =>
  container.querySelector('[data-testid="settings-nav-updates"]');

it("renders Updates settings on both web and desktop without requesting server authority", async () => {
  const web = await render({ section: "updates" });
  try {
    expect(updatesNav(web.container)).not.toBeNull();
    expect(web.container.querySelector('[data-testid="loom-updates-panel"]')).not.toBeNull();
    expect(updaterStatus).not.toHaveBeenCalled();
  } finally {
    await web.cleanup();
  }

  vi.stubGlobal("odbDesktop", { update: {} });
  const desktop = await render({ section: "updates" });
  try {
    expect(updatesNav(desktop.container)).not.toBeNull();
    expect(desktop.container.querySelector('[data-testid="loom-updates-panel"]')).not.toBeNull();
    expect(updaterStatus).not.toHaveBeenCalled();
  } finally {
    await desktop.cleanup();
  }
});

it("offers Wallet only when the deployment has a wallet provider", async () => {
  const { container, rerender, cleanup } = await render({ section: "wallet" });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).toBeNull();
    expect(shown()).toBe("general");
    await rerender({ section: "wallet", paymentWalletProvider: { id: "link", name: "Link" } });
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).not.toBeNull();
    expect(shown()).toBe("wallet");
  } finally {
    await cleanup();
  }
});

it("says what a page is for only where its name does not", async () => {
  const notifications = await render({ section: "notifications" });
  try {
    expect(notifications.container.querySelector('[data-testid="settings-header"] p')).toBeNull();
  } finally {
    await notifications.cleanup();
  }
  const voice = await render({ section: "voice" });
  try {
    expect(voice.container.querySelector('[data-testid="settings-header"] p')?.textContent).toBe(
      "Calls, dictation, and replies read aloud.",
    );
  } finally {
    await voice.cleanup();
  }
});

it("offers Computer Use unconditionally and shows cloud/paired computers once configured", async () => {
  const none = await render({ section: "computer" });
  try {
    expect(none.container.querySelector('[data-testid="settings-nav-computer"]')?.textContent).toBe(
      "Computer Use",
    );
    expect(none.container.querySelector('[data-testid="loom-computer-use-panel"]')).not.toBeNull();
    expect(none.container.querySelector('[data-testid="cloud-computers"]')).toBeNull();
  } finally {
    await none.cleanup();
  }
  cloudComputerCount.current = 1;
  const some = await render({ section: "computer" });
  try {
    expect(some.container.querySelector('[data-testid="settings-nav-computer"]')?.textContent).toBe(
      "Computer Use",
    );
    expect(some.container.querySelector('[data-testid="loom-computer-use-panel"]')).not.toBeNull();
    expect(some.container.querySelector('[data-testid="cloud-computers"]')).not.toBeNull();
    expect(some.container.querySelector('[data-testid="computer-devices"]')).not.toBeNull();
  } finally {
    cloudComputerCount.current = 0;
    await some.cleanup();
  }
});

it("keeps audit-log standalone and maps organization into Workspace Overview", async () => {
  const { container, rerender, cleanup } = await render({
    space: acme,
    spaces,
    section: "audit-log",
  });
  try {
    expect(
      container
        .querySelector('[data-testid="settings-nav-audit-log"]')
        ?.getAttribute("aria-current"),
    ).toBe("page");
    expect(container.querySelector('[data-testid="loom-audit-log-direct"]')).not.toBeNull();

    await rerender({ space: acme, spaces, section: "organization" });
    expect(
      container
        .querySelector('[data-testid="settings-nav-workspace-general"]')
        ?.getAttribute("aria-current"),
    ).toBe("page");
    expect(container.querySelector('[data-testid="loom-workspace-general-panel"]')).not.toBeNull();
  } finally {
    await cleanup();
  }
});

it("exposes API & MCP as its own global settings tab", async () => {
  const { container, cleanup } = await render({ section: "api-mcp" });
  try {
    const navButton = container.querySelector('[data-testid="settings-nav-api-mcp"]');
    expect(navButton?.textContent).toBe("API & MCP");
    expect(navButton?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector('[data-testid="loom-api-mcp-panel"]')).not.toBeNull();
  } finally {
    await cleanup();
  }
});
