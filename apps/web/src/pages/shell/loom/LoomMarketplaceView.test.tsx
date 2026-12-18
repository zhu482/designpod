// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { Bot, BotTemplateListing, ConnectionCatalogItem } from "@designpod/contracts";
import { flush } from "@designpod/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  api,
  connectMcpOauthMock,
  getLoomBotSkillsMock,
  assignLoomSkillToBotsMock,
  listAppClisStatusMock,
  installAppCliMock,
  loginAppCliMock,
  configureAppCliTokenMock,
} = vi.hoisted(() => ({
  api: {
    connections: {
      catalog: vi.fn(),
      list: vi.fn(),
      tools: vi.fn(),
    },
    capabilities: {
      list: vi.fn(),
      catalogSearch: vi.fn(),
      sourcePresets: vi.fn(),
    },
    mcp: {
      servers: {
        list: vi.fn(),
        create: vi.fn(),
      },
      assignments: { list: vi.fn() },
    },
    marketplace: {
      catalog: vi.fn(),
    },
    bots: {
      templates: vi.fn(),
      createFromTemplate: vi.fn(),
      create: vi.fn(),
      get: vi.fn(),
      list: vi.fn(),
    },
    agentSkills: {
      list: vi.fn(),
      create: vi.fn(),
      remove: vi.fn(),
    },
    organizations: {
      list: vi.fn(),
    },
  },
  connectMcpOauthMock: vi.fn(),
  getLoomBotSkillsMock: vi.fn(async (): Promise<Record<string, string[]>> => ({})),
  assignLoomSkillToBotsMock: vi.fn(
    async (): Promise<Record<string, string[]>> => ({ "bot-2": ["hallmark"] }),
  ),
  listAppClisStatusMock: vi.fn(async () => []),
  installAppCliMock: vi.fn(async () => ({
    id: "feishu",
    installed: true,
    authenticated: false,
  })),
  loginAppCliMock: vi.fn(async () => ({
    status: { id: "feishu", installed: true, authenticated: true },
    launched: true,
  })),
  configureAppCliTokenMock: vi.fn(async () => ({
    status: { id: "mastergo", installed: true, authenticated: true },
    mcpServerId: "mcp-mastergo-1",
  })),
}));

vi.mock("../../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));

vi.mock("../../../lib/loom/loom-api-client", () => ({
  getLoomBotSkills: getLoomBotSkillsMock,
  assignLoomSkillToBots: assignLoomSkillToBotsMock,
  fetchCuratedAppsCatalog: vi.fn(async () => ({
    items: [],
    totalCount: 0,
    updatedAt: null,
    source: "cache" as const,
  })),
  DESIGNPOD_APP_CLIS_QUERY_KEY: ["loom", "app-clis", "status"] as const,
  loomAppClisApi: {
    listStatus: listAppClisStatusMock,
    install: installAppCliMock,
    login: loginAppCliMock,
    configureToken: configureAppCliTokenMock,
    completeChatConnect: vi.fn(async () => ({ ok: true })),
    disconnect: vi.fn(async () => ({ ok: true })),
  },
}));

vi.mock("../../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({ organizations: [], activeOrganizationId: null }),
}));

vi.mock("../../../lib/integrations/mcp-connect", () => ({
  connectMcpOauth: connectMcpOauthMock,
}));

vi.mock("../../../components/integrations/space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
  reachesOtherSpaces: () => false,
  useOwnSpaces: () => [],
}));

i18n.activate("en");

vi.mock("@lingui/react/macro", () => ({
  Plural: () => null,
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : "") + part, ""),
    i18n,
  }),
}));

vi.mock("@designpod/ui-web", () => ({
  AlertDialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? <div role="alertdialog">{children}</div> : null,
  AlertDialogAction: ({
    variant: _variant,
    ...props
  }: ComponentProps<"button"> & { variant?: string }) => (
    <button type="button" data-slot="alert-dialog-action" {...props} />
  ),
  AlertDialogCancel: (props: ComponentProps<"button">) => (
    <button type="button" data-slot="alert-dialog-cancel" {...props} />
  ),
  AlertDialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  AlertDialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  BotAvatar: ({ identity }: { identity?: string }) => (
    <span data-testid={`bot-avatar-${identity ?? "unknown"}`} />
  ),
  FailureStateCard: ({ title }: { title?: string }) => <div>{title}</div>,
  InlineFieldError: ({ message }: { message?: string | null }) =>
    message ? <div role="alert">{message}</div> : null,
  humanizeUiError: (error: unknown, fallback?: string) =>
    typeof error === "string" ? error : (fallback ?? "Error"),
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  Checkbox: ({
    checked,
    onCheckedChange,
    ...props
  }: {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    disabled?: boolean;
    className?: string;
    "aria-label"?: string;
  }) => (
    <input
      type="checkbox"
      checked={Boolean(checked)}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
      {...props}
    />
  ),
  ListSearchInput: ({
    query,
    setQuery,
    label,
    placeholder,
  }: {
    query: string;
    setQuery: (next: string) => void;
    label: string;
    placeholder: string;
  }) => (
    <input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
    />
  ),
  Spinner: () => <span role="status" />,
}));

vi.mock("../../../components/integrations/plugin-marketplace", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../components/integrations/plugin-marketplace")>();
  return {
    ...actual,
    PluginLogo: () => null,
    PluginDetail: ({ onBack }: { onBack: () => void }) => (
      <div>
        <span>PluginDetail</span>
        <button type="button" onClick={onBack}>
          Close plugin
        </button>
      </div>
    ),
  };
});

vi.mock("../../plugins/connector-detail", () => ({
  ConnectorDetail: () => <div>ConnectorDetail</div>,
}));

import { LoomMarketplaceView } from "./LoomMarketplaceView";

const catalogApps: ConnectionCatalogItem[] = [
  {
    connectorId: "slack",
    slug: "slack",
    name: "Slack",
    description: "Slack mentions and DMs",
    logo: null,
    connected: true,
    providers: ["slack"],
    managed: true,
    categories: ["productivity"],
    featured: true,
  } as unknown as ConnectionCatalogItem,
];

const templateItem: BotTemplateListing = {
  id: "morning-briefing",
  version: 1,
  name: "Morning briefing",
  summary: "Daily brief of your schedule",
  sample: "Today summary",
  description: "",
  instructions: "Summarize today.",
  skills: [{ name: "brief", description: "Brief", body: "..." }],
  routines: [],
  apps: [],
  botId: null,
};

async function renderMarketplace(
  overrides: Partial<{
    bots: Bot[];
    onOpenCustomMcp: () => void;
    onCreateSkillWithAi: () => void;
    onOpenBot: (bot: Bot) => void;
  }> = {},
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.connections.catalog.mockResolvedValue(catalogApps);
  api.connections.list.mockResolvedValue([]);
  api.capabilities.list.mockResolvedValue([]);
  api.capabilities.catalogSearch.mockResolvedValue({ results: [] });
  api.capabilities.sourcePresets.mockResolvedValue([]);
  api.mcp.servers.list.mockResolvedValue([]);
  api.mcp.servers.create.mockResolvedValue({ id: "mcp-notion-1", name: "Notion" });
  api.mcp.assignments.list.mockResolvedValue([]);
  connectMcpOauthMock.mockResolvedValue("connected");
  listAppClisStatusMock.mockResolvedValue([]);
  api.marketplace.catalog.mockResolvedValue({
    entries: [],
    unavailableRegistries: [],
  });
  api.bots.list.mockResolvedValue([]);
  api.bots.templates.mockResolvedValue([templateItem]);
  api.bots.create.mockResolvedValue({ id: "bot-chief", name: "Chief · Lead Strategist" } as Bot);
  api.bots.createFromTemplate.mockResolvedValue({
    bot: { id: "bot-created", name: "Morning briefing" } as Bot,
  });
  api.agentSkills.list.mockResolvedValue([
    {
      id: "builtin-canvas",
      name: "Loom Canvas",
      description: "System built-in canvas skill",
      source: "builtin",
      readOnly: true,
    },
  ]);
  api.agentSkills.create.mockResolvedValue({ id: "skill-1", name: "hallmark" });
  api.agentSkills.remove.mockResolvedValue({ ok: true });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const onOpenCustomMcp = overrides.onOpenCustomMcp ?? vi.fn();
  const onCreateSkillWithAi = overrides.onCreateSkillWithAi ?? vi.fn();
  const onEditSkillWithAi = vi.fn();
  const onCreateBot = vi.fn();
  const onOpenBot = overrides.onOpenBot ?? vi.fn();
  const onUseSkill = vi.fn();

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoomMarketplaceView
          bots={overrides.bots}
          onOpenCustomMcp={onOpenCustomMcp}
          onCreateSkillWithAi={onCreateSkillWithAi}
          onEditSkillWithAi={onEditSkillWithAi}
          onCreateBot={onCreateBot}
          onOpenBot={onOpenBot}
          onUseSkill={onUseSkill}
        />
      </QueryClientProvider>,
    );
  });
  await act(flush);
  await act(flush);

  return {
    container,
    onCreateBot,
    onCreateSkillWithAi,
    onEditSkillWithAi,
    onOpenBot,
    onUseSkill,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("LoomMarketplaceView", () => {
  it("renders curated apps, connects Figma via PAT modal, connects Notion via MCP + OAuth, and filters Google ecosystem apps", async () => {
    const view = await renderMarketplace();
    try {
      expect(view.container.textContent).toContain("Figma");
      expect(view.container.textContent).toContain("Google Stitch");
      expect(view.container.textContent).toContain("Google Drive");
      expect(view.container.textContent).toContain("Notion");
      expect(view.container.textContent).toContain("Linear");
      expect(view.container.textContent).not.toContain("Workspace integrations");

      const figmaCard = view.container.querySelector('[data-testid="curated-app-figma"]')!;
      await act(async () => {
        figmaCard.querySelector("button")?.click();
      });
      await act(flush);
      expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
      expect(view.container.textContent).not.toContain("https://mcp.figma.com/mcp");

      await act(async () => {
        const cancelBtn = [...view.container.querySelectorAll('[role="dialog"] button')].find(
          (btn) => btn.textContent?.includes("Cancel"),
        ) as HTMLButtonElement | undefined;
        cancelBtn?.click();
      });
      await act(flush);

      const notionCard = view.container.querySelector('[data-testid="curated-app-notion"]')!;
      await act(async () => {
        notionCard.querySelector("button")?.click();
      });
      await act(flush);

      expect(api.mcp.servers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Notion",
          transport: "streamable_http",
          endpoint: "https://mcp.notion.com/mcp",
        }),
      );
      expect(connectMcpOauthMock).toHaveBeenCalledWith("mcp-notion-1");

      const search = view.container.querySelector<HTMLInputElement>(
        'input[aria-label="Search apps"]',
      )!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "stitch");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      expect(view.container.textContent).toContain("Google Stitch");
      expect(view.container.textContent).not.toContain("Linear");

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "谷歌云盘");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      expect(view.container.textContent).toContain("Google Drive");
    } finally {
      await view.unmount();
    }
  });

  it("supports domestic app search aliases and connects Feishu CLI and MasterGo token", async () => {
    const view = await renderMarketplace();
    try {
      expect(view.container.textContent).toContain("Feishu");
      expect(view.container.textContent).toContain("MasterGo");

      const search = view.container.querySelector<HTMLInputElement>(
        'input[aria-label="Search apps"]',
      )!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "飞书");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      expect(view.container.textContent).toContain("Feishu");
      expect(view.container.textContent).not.toContain("Figma");

      const feishuCard = view.container.querySelector('[data-testid="curated-app-feishu"]')!;
      const connectBtn = feishuCard.querySelector("button")!;
      await act(async () => {
        connectBtn.click();
      });
      await act(flush);

      expect(loginAppCliMock).toHaveBeenCalledWith("feishu");
      expect(view.container.textContent).toContain("Feishu connected to workspace.");

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "mastergo");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      const mastergoCard = view.container.querySelector('[data-testid="curated-app-mastergo"]')!;
      await act(async () => {
        mastergoCard.querySelector("button")?.click();
      });
      await act(flush);

      expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      await view.unmount();
    }
  });

  it("renders app icons and switches app names and descriptions when locale toggles zh-CN <-> en", async () => {
    const view = await renderMarketplace();
    try {
      const feishuImg = view.container.querySelector<HTMLImageElement>(
        '[data-testid="curated-app-feishu"] img',
      );
      expect(feishuImg?.getAttribute("src")).toBe("/loom/apps/feishu.png");
      expect(view.container.textContent).toContain("Google Drive");

      await act(async () => {
        i18n.activate("zh-CN");
      });
      // Force re-filter / re-render with active zh-CN locale
      const search = view.container.querySelector<HTMLInputElement>(
        'input[aria-label="Search apps"]',
      )!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "谷歌");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      expect(view.container.textContent).toContain("Google 云端硬盘");
      expect(view.container.textContent).toContain("Google Workspace 官方 CLI");
    } finally {
      i18n.activate("en");
      await view.unmount();
    }
  });

  it("renders curated Chinese assistants and creates one via rpc.bots.create", async () => {
    const view = await renderMarketplace();
    try {
      const assistantsTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-tab-assistants"]',
      )!;
      await act(async () => {
        assistantsTab.click();
      });
      await act(flush);

      const createBotBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-create-bot"]',
      )!;
      expect(createBotBtn.textContent).toContain("New Assistant");
      await act(async () => {
        createBotBtn.click();
      });
      expect(view.onCreateBot).toHaveBeenCalledTimes(1);

      const chiefCard = view.container.querySelector('[data-testid="curated-assistant-chief"]')!;
      expect(chiefCard.textContent).toContain("Chief · Lead Strategist");
      const addButton = chiefCard.querySelector("button")!;
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      expect(api.bots.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Chief · Lead Strategist",
          color: expect.stringMatching(/^#[0-9a-fA-F]{6}::shape_\d+$/),
          notifyOnFinish: true,
        }),
      );
      expect(view.onOpenBot).toHaveBeenCalledWith({
        id: "bot-chief",
        name: "Chief · Lead Strategist",
      });
    } finally {
      await view.unmount();
    }
  });

  it("renders curated skills and installs one via rpc.agentSkills.create", async () => {
    const view = await renderMarketplace();
    try {
      const skillsTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-tab-skills"]',
      )!;
      await act(async () => {
        skillsTab.click();
      });
      await act(flush);

      // Built-in system skills are hidden by default and no separate edit list exists
      expect(view.container.textContent).not.toContain("Loom Canvas");
      expect(view.container.textContent).not.toContain("已装配的技能");
      expect(view.container.textContent).not.toContain("管理全部技能");

      const skillCard = view.container.querySelector('[data-testid="curated-skill-hallmark"]')!;
      expect(skillCard.textContent).toContain("Hallmark Anti-Slop Web Design");
      const addButton = skillCard.querySelector<HTMLButtonElement>(
        '[data-testid="skill-enable-btn"]',
      )!;
      vi.stubGlobal(
        "fetch",
        async () =>
          new Response("---\nname: upstream-name\ndescription: Visual design\n---\n\nKeep this body."),
      );
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      expect(api.agentSkills.create).toHaveBeenCalledWith({
        content: expect.stringMatching(/name: hallmark\n[\s\S]*Keep this body/),
      });

      // AI skill creation routes straight to AI workbench (no edit modal)
      const aiCreateBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-create-skill"]',
      )!;
      await act(async () => {
        aiCreateBtn.click();
      });
      expect(view.onCreateSkillWithAi).toHaveBeenCalledTimes(1);

      // Card "去使用" triggers direct use without force-installing
      const pitchCard = view.container.querySelector(
        '[data-testid="curated-skill-taxue-creative-style"]',
      )!;
      const cardUseBtn = pitchCard.querySelector<HTMLButtonElement>(
        '[data-testid="skill-use-btn"]',
      )!;
      expect(cardUseBtn.textContent).toContain("Use");
      await act(async () => {
        cardUseBtn.click();
      });
      expect(view.onUseSkill).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "taxue-creative-style",
          installed: false,
        }),
      );

      // Clicking cover opens preview modal with preset switcher and "Use"
      const previewCover = pitchCard.querySelector<HTMLButtonElement>(
        'button[aria-label="Preview Taxue Visual Style Engine"]',
      )!;
      await act(async () => {
        previewCover.click();
      });
      await act(flush);

      const modal = document.body.querySelector('[data-testid="skill-preview-modal"]')!;
      expect(modal).toBeTruthy();
      expect(modal.textContent).toContain("Taxue Visual Style Engine");

      const preset1 = modal.querySelector<HTMLButtonElement>('[data-testid="skill-preset-1"]')!;
      await act(async () => {
        preset1.click();
      });
      await act(flush);
      expect(modal.querySelector('[data-testid="skill-preview-prompt"]')?.textContent).toContain(
        "笔意水墨与宣纸留白语法",
      );

      const tryBtn = modal.querySelector<HTMLButtonElement>('[data-testid="skill-modal-try-btn"]')!;
      await act(async () => {
        tryBtn.click();
      });
      await act(flush);
      expect(view.onUseSkill).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "taxue-creative-style",
          prompt: expect.stringContaining("笔意水墨与宣纸留白语法"),
        }),
      );
    } finally {
      await view.unmount();
    }
  });

  it("opens a pre-checked bot picker dialog when adding a skill and assigns selected bots", async () => {
    const view = await renderMarketplace({
      bots: [
        { id: "bot-1", name: "Chief", title: "总控策划" } as Bot,
        { id: "bot-2", name: "Nova", title: "主视觉" } as Bot,
      ],
    });
    try {
      const skillsTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-tab-skills"]',
      )!;
      await act(async () => {
        skillsTab.click();
      });
      await act(flush);

      const skillCard = view.container.querySelector('[data-testid="curated-skill-hallmark"]')!;
      const addButton = skillCard.querySelector<HTMLButtonElement>(
        '[data-testid="skill-enable-btn"]',
      )!;
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      const dialog = view.container.querySelector('[data-testid="skill-assign-dialog"]')!;
      expect(dialog).toBeTruthy();
      expect(dialog.textContent).toContain("Select all (2 / 2)");

      const checkboxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      // checkboxes[0] is Select All, checkboxes[1] is bot-1, checkboxes[2] is bot-2
      expect(checkboxes.every((c) => c.checked)).toBe(true);
      await act(async () => {
        checkboxes[2]?.click();
      });
      await act(flush);
      expect(dialog.textContent).toContain("Select all (1 / 2)");

      const confirmBtn = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("Confirm install"),
      )!;
      api.agentSkills.list.mockResolvedValue([
        {
          id: "skill-1",
          name: "hallmark",
          description: "Hallmark 反 AI 味网页设计",
          source: "user",
          readOnly: false,
        },
      ]);
      getLoomBotSkillsMock.mockResolvedValue({ "bot-2": ["hallmark"] });
      await act(async () => {
        confirmBtn.click();
      });
      await act(flush);
      await act(flush);

      expect(api.agentSkills.create).toHaveBeenCalledWith({
        content: expect.stringContaining("name: hallmark"),
      });
      expect(assignLoomSkillToBotsMock).toHaveBeenCalledWith({
        skillName: "hallmark",
        enabledBotIds: ["bot-1"],
        allBotIds: ["bot-1", "bot-2"],
      });

      // Now card shows "Installed"; clicking it and unchecking all bots flips card back to "Install"
      const enabledBtn = skillCard.querySelector<HTMLButtonElement>(
        '[data-testid="skill-enable-btn"]',
      )!;
      expect(enabledBtn.textContent).toContain("Installed");
      await act(async () => {
        enabledBtn.click();
      });
      await act(flush);

      const assignDialog = view.container.querySelector('[data-testid="skill-assign-dialog"]')!;
      const assignBoxes = [
        ...assignDialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ];
      // Uncheck bot-1 so 0 bots are selected
      await act(async () => {
        assignBoxes[1]?.click();
      });
      await act(flush);

      const disableBtn = [...assignDialog.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("Uninstall"),
      )!;
      expect(disableBtn).toBeTruthy();
      assignLoomSkillToBotsMock.mockResolvedValue({
        "bot-1": ["hallmark"],
        "bot-2": ["hallmark"],
      });
      getLoomBotSkillsMock.mockResolvedValue({
        "bot-1": ["hallmark"],
        "bot-2": ["hallmark"],
      });
      await act(async () => {
        disableBtn.click();
      });
      await act(flush);
      await act(flush);

      expect(
        skillCard.querySelector<HTMLButtonElement>('[data-testid="skill-enable-btn"]')?.textContent,
      ).toContain("Install");
      expect(
        skillCard.querySelector<HTMLButtonElement>('[data-testid="skill-enable-btn"]')?.textContent,
      ).not.toContain("Installed");
    } finally {
      await view.unmount();
    }
  });

  it("separates Official and Mine (Created vs Installed) skills with distinct delete vs uninstall behavior", async () => {
    const view = await renderMarketplace({
      bots: [
        { id: "bot-1", name: "Chief", title: "总控策划" } as Bot,
        { id: "bot-2", name: "Nova", title: "主视觉" } as Bot,
      ],
    });
    try {
      api.agentSkills.list.mockResolvedValue([
        {
          id: "builtin-canvas",
          name: "Loom Canvas",
          description: "System built-in",
          source: "builtin",
          readOnly: true,
        },
        {
          id: "personal-1",
          name: "poster-grid",
          description: "我的海报网格工作流",
          source: "user",
          readOnly: false,
        },
        {
          id: "official-installed-1",
          name: "taxue-creative-style",
          description: "踏雪影像风格引擎",
          source: "user",
          readOnly: false,
        },
      ]);
      getLoomBotSkillsMock.mockResolvedValue({});

      const skillsTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="marketplace-tab-skills"]',
      )!;
      await act(async () => {
        skillsTab.click();
      });
      await act(flush);
      await act(flush);

      // Default is 官方 (Official); no "全部" scope tab
      expect(
        view.container
          .querySelector('[data-testid="skills-scope-official"]')
          ?.getAttribute("aria-selected"),
      ).toBe("true");
      expect(
        view.container.querySelector('[data-testid="curated-skill-taxue-creative-style"]'),
      ).toBeTruthy();

      // Switch to 我的 -> defaults to 我创建的 (Created)
      const mineTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="skills-scope-mine"]',
      )!;
      await act(async () => {
        mineTab.click();
      });
      await act(flush);

      const personalCard = view.container.querySelector('[data-testid="user-skill-poster-grid"]')!;
      expect(personalCard).toBeTruthy();
      expect(personalCard.textContent).toContain("我的海报网格工作流");

      // AI edit button routes to Loom Skill Creator
      await act(async () => {
        personalCard.querySelector<HTMLButtonElement>('[data-testid="skill-ai-edit-btn"]')?.click();
      });
      expect(view.onEditSkillWithAi).toHaveBeenCalledWith({
        name: "poster-grid",
        description: "我的海报网格工作流",
      });

      // Personal skill delete permanently deletes via rpc.agentSkills.remove
      await act(async () => {
        personalCard.querySelector<HTMLButtonElement>('[data-testid="skill-delete-btn"]')?.click();
      });
      await act(async () => {
        document.body
          .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')
          ?.click();
      });
      await act(flush);
      expect(api.agentSkills.remove).toHaveBeenCalledWith({ skillId: "personal-1" });

      // Switch to 我的 -> 已装 (Installed official skills)
      const installedSubTab = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="mine-skills-tab-installed"]',
      )!;
      await act(async () => {
        installedSubTab.click();
      });
      await act(flush);

      const installedOfficialCard = view.container.querySelector(
        '[data-testid="installed-official-skill-taxue-creative-style"]',
      )!;
      expect(installedOfficialCard).toBeTruthy();

      // Removing an installed official skill unassigns all bots WITHOUT deleting the official catalog entry
      assignLoomSkillToBotsMock.mockResolvedValue({
        "bot-1": ["taxue-creative-style"],
        "bot-2": ["taxue-creative-style"],
      });
      await act(async () => {
        installedOfficialCard
          .querySelector<HTMLButtonElement>('[data-testid="skill-uninstall-btn"]')
          ?.click();
      });
      await act(async () => {
        document.body
          .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')
          ?.click();
      });
      await act(flush);
      expect(assignLoomSkillToBotsMock).toHaveBeenCalledWith({
        skillName: "taxue-creative-style",
        enabledBotIds: [],
        allBotIds: ["bot-1", "bot-2"],
      });
    } finally {
      await view.unmount();
    }
  });
});
