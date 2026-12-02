// @vitest-environment jsdom
import type { Bot, BotTemplateListing, ConnectionCatalogItem } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { api, connectMcpOauthMock, getLoomBotSkillsMock, assignLoomSkillToBotsMock } = vi.hoisted(
  () => ({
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
    },
    organizations: {
      list: vi.fn(),
    },
  },
  connectMcpOauthMock: vi.fn(),
  getLoomBotSkillsMock: vi.fn(async () => ({})),
  assignLoomSkillToBotsMock: vi.fn(async () => ({ "bot-2": ["competitor-audit"] })),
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

vi.mock("@lingui/react/macro", () => ({
  Plural: () => null,
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : "") + part, ""),
    i18n: { locale: "en" },
  }),
}));

vi.mock("@rakazo/ui-web", () => ({
  BotAvatar: ({ identity }: { identity?: string }) => (
    <span data-testid={`bot-avatar-${identity ?? "unknown"}`} />
  ),
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  Spinner: () => <span role="status" />,
}));

vi.mock("../../../components/integrations/plugin-marketplace", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../components/integrations/plugin-marketplace")
  >();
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
    onOpenSkillsOverlay: () => void;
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
  api.mcp.servers.create.mockResolvedValue({ id: "mcp-figma-1", name: "Figma" });
  api.mcp.assignments.list.mockResolvedValue([]);
  connectMcpOauthMock.mockResolvedValue("connected");
  api.marketplace.catalog.mockResolvedValue({
    entries: [],
    unavailableRegistries: [],
  });
  api.bots.list.mockResolvedValue([]);
  api.bots.templates.mockResolvedValue([templateItem]);
  api.bots.create.mockResolvedValue({ id: "bot-chief", name: "Chief · 总控策划" } as Bot);
  api.bots.createFromTemplate.mockResolvedValue({
    bot: { id: "bot-created", name: "Morning briefing" } as Bot,
  });
  api.agentSkills.list.mockResolvedValue([]);
  api.agentSkills.create.mockResolvedValue({ id: "skill-1", name: "competitor-audit" });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const onOpenCustomMcp = overrides.onOpenCustomMcp ?? vi.fn();
  const onOpenSkillsOverlay = overrides.onOpenSkillsOverlay ?? vi.fn();
  const onOpenBot = overrides.onOpenBot ?? vi.fn();

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoomMarketplaceView
          bots={overrides.bots}
          onOpenCustomMcp={onOpenCustomMcp}
          onOpenSkillsOverlay={onOpenSkillsOverlay}
          onOpenBot={onOpenBot}
        />
      </QueryClientProvider>,
    );
  });
  await act(flush);
  await act(flush);

  return {
    container,
    onOpenBot,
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
  it("renders curated apps, filters by search, and connects Figma via MCP + OAuth", async () => {
    const view = await renderMarketplace();
    try {
      expect(view.container.textContent).toContain("Figma");
      expect(view.container.textContent).toContain("Notion");
      expect(view.container.textContent).toContain("Linear");
      expect(view.container.textContent).not.toContain("Workspace integrations");

      const figmaCard = view.container.querySelector('[data-testid="curated-app-figma"]')!;
      const connectBtn = figmaCard.querySelector("button")!;
      await act(async () => {
        connectBtn.click();
      });
      await act(flush);

      expect(api.mcp.servers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Figma",
          transport: "streamable_http",
          endpoint: "https://mcp.figma.com/mcp",
        }),
      );
      expect(connectMcpOauthMock).toHaveBeenCalledWith("mcp-figma-1");

      const search = view.container.querySelector<HTMLInputElement>('input[aria-label="Search apps"]')!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(search, "Figma");
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(flush);

      expect(view.container.textContent).toContain("Figma");
      expect(view.container.textContent).not.toContain("Linear");
    } finally {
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

      const chiefCard = view.container.querySelector('[data-testid="curated-assistant-chief"]')!;
      expect(chiefCard.textContent).toContain("Chief · 总控策划");
      const addButton = chiefCard.querySelector("button")!;
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      expect(api.bots.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Chief · 总控策划",
          notifyOnFinish: true,
        }),
      );
      expect(view.onOpenBot).toHaveBeenCalledWith({ id: "bot-chief", name: "Chief · 总控策划" });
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

      expect(view.container.querySelector('[data-testid="skills-empty-banner"]')).toBeTruthy();
      const skillCard = view.container.querySelector('[data-testid="curated-skill-competitor-audit"]')!;
      expect(skillCard.textContent).toContain("深度竞品拆解");
      const addButton = skillCard.querySelector("button")!;
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      expect(api.agentSkills.create).toHaveBeenCalledWith({
        content: expect.stringContaining("name: competitor-audit"),
      });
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

      const skillCard = view.container.querySelector('[data-testid="curated-skill-competitor-audit"]')!;
      const addButton = skillCard.querySelector("button")!;
      await act(async () => {
        addButton.click();
      });
      await act(flush);

      const dialog = view.container.querySelector('[data-testid="skill-assign-dialog"]')!;
      expect(dialog).toBeTruthy();
      expect(dialog.textContent).toContain("全选（2 / 2）");

      const checkboxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      // checkboxes[0] is Select All, checkboxes[1] is bot-1, checkboxes[2] is bot-2
      expect(checkboxes.every((c) => c.checked)).toBe(true);
      await act(async () => {
        checkboxes[2]?.click();
      });
      await act(flush);
      expect(dialog.textContent).toContain("全选（1 / 2）");

      const confirmBtn = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("确认安装"),
      )!;
      await act(async () => {
        confirmBtn.click();
      });
      await act(flush);

      expect(api.agentSkills.create).toHaveBeenCalledWith({
        content: expect.stringContaining("name: competitor-audit"),
      });
      expect(assignLoomSkillToBotsMock).toHaveBeenCalledWith({
        skillName: "competitor-audit",
        enabledBotIds: ["bot-1"],
        allBotIds: ["bot-1", "bot-2"],
      });
    } finally {
      await view.unmount();
    }
  });
});
