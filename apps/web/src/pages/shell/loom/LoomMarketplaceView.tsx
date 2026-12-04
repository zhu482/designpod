import { Trans, useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotTemplateListing,
  CapabilityInstall,
  ConnectionCatalogItem,
  PluginMarketplaceEntry,
} from "@rakazo/contracts";
import { mcpServerConnection } from "@rakazo/contracts";
import type { connectedAppMarks } from "@rakazo/core";
import {
  catalogItemKey,
  connectionSharingOrganization,
  customMcpServerInput,
  installedPluginParts,
  installedPluginSelection,
  managedAppFor,
  matchesPluginQuery,
  organizationOfSpace,
} from "@rakazo/core";
import { BotAvatar, Button, FailureStateCard, humanizeUiError, InlineFieldError, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BadgeCheck,
  BookOpen,
  Bot as BotIcon,
  Check,
  ChevronLeft,
  Cloud,
  Code2,
  Cpu,
  CreditCard,
  Database,
  FileText,
  Frame,
  GitPullRequest,
  Globe,
  Inbox,
  Kanban,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Megaphone,
  Palette,
  PenTool,
  Plus,
  Search,
  Shapes,
  Sparkles,
  Sun,
  Telescope,
  Terminal,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useBotTemplateCopy } from "../../../components/bot-templates/bot-template-copy";
import type {
  ManagedAppLink,
  PluginSelection,
} from "../../../components/integrations/plugin-marketplace";
import {
  PluginDetail,
  PluginLogo,
  pluginSelection,
} from "../../../components/integrations/plugin-marketplace";
import { connectMcpOauth } from "../../../lib/integrations/mcp-connect";
import { assignLoomSkillToBots, getLoomBotSkills } from "../../../lib/loom/loom-api-client";
import type {
  LoomCuratedApp,
  LoomCuratedAppCategory,
  LoomCuratedAppIcon,
  LoomCuratedAssistant,
  LoomCuratedSkill,
} from "../../../lib/loom/loom-marketplace-catalog";
import {
  LOOM_CURATED_APP_CATEGORIES,
  LOOM_CURATED_APPS,
  LOOM_CURATED_ASSISTANTS,
  LOOM_CURATED_SKILLS,
} from "../../../lib/loom/loom-marketplace-catalog";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { useBoundSpaceId, useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { useOrganizations } from "../../../lib/spaces/organizations";
import { ConnectorDetail } from "../../plugins/connector-detail";
import { useCatalogBrowse } from "../../plugins/use-catalog-browse";
import { usePluginConnections } from "../../plugins/use-plugin-connections";
import { ShellTopBarSlot, useShellTopBar } from "../shell-topbar-context";

type MarketplaceTab = "apps" | "assistants" | "skills";
type SourceFilter = "all" | "verified" | "public";
type AppCategoryFilter = "all" | LoomCuratedAppCategory;

const NO_ENTRIES: PluginMarketplaceEntry[] = [];

const APP_ICONS: Record<LoomCuratedAppIcon, LucideIcon> = {
  figma: Shapes,
  canva: Palette,
  webflow: Globe,
  framer: Frame,
  notion: FileText,
  atlassian: Layers,
  context7: BookOpen,
  deepwiki: Code2,
  linear: Kanban,
  github: Terminal,
  stripe: CreditCard,
  sentry: Activity,
  vercel: Cloud,
  supabase: Database,
  cloudflare: Cloud,
  search: Search,
};

const CURATED_ASSISTANT_ICONS: Record<LoomCuratedAssistant["iconKey"], LucideIcon> = {
  chief: Sparkles,
  research: Telescope,
  builder: Code2,
  brand: PenTool,
  launch: Megaphone,
  product: Layers,
};

const TEMPLATE_ICONS: Record<string, LucideIcon> = {
  "morning-briefing": Sun,
  "inbox-triage": Inbox,
  "pr-reviewer": GitPullRequest,
  "topic-watch": Telescope,
};

const TINT_CLASSES: Record<"lavender" | "apricot" | "obsidian" | "neutral", string> = {
  lavender: "bg-[#C7BEDB]/30 text-foreground border-border/50",
  apricot: "bg-[#F0B699]/30 text-foreground border-border/50",
  obsidian: "bg-primary text-primary-foreground border-primary/20",
  neutral: "bg-secondary text-foreground border-border/50",
};

function normalizeEndpoint(url: string | null | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

function looksLikePluginSource(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:#.+)?$/.test(trimmed)
  );
}

function TemplateActionButton({
  template,
  localizedName,
  onOpenBot,
  onChanged,
  onError,
}: {
  template: BotTemplateListing;
  localizedName: string;
  onOpenBot: (bot: Bot) => void;
  onChanged: () => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const open = useSave({
    save: async (input: { create: true } | { botId: string }, rpc) =>
      "botId" in input
        ? rpc.bots.get({ botId: input.botId })
        : (
            await rpc.bots.createFromTemplate({
              templateId: template.id,
              version: template.version,
              name: localizedName,
            })
          ).bot,
    stale: (input) => ("botId" in input ? [] : [queries.bots.list.key()]),
    closesScreen: true,
    onSaved: (bot) => {
      onError(null);
      onChanged();
      onOpenBot(bot);
    },
    onFailed: (error) => {
      onError(errorText(error, t`Could not create assistant from template`));
    },
  });

  const installed = template.botId != null;

  return (
    <button
      type="button"
      disabled={open.pending}
      onClick={() => {
        onError(null);
        void open.run(installed && template.botId ? { botId: template.botId } : { create: true });
      }}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-60 ${
        installed
          ? "bg-secondary text-foreground hover:bg-accent"
          : "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] hover:opacity-90 dark:shadow-none"
      }`}
    >
      {open.pending ? (
        <Spinner className="size-3.5" />
      ) : installed ? (
        <Check className="size-3.5" />
      ) : (
        <Plus className="size-3.5" />
      )}
      <span>
        {open.pending ? (
          <Trans>Adding…</Trans>
        ) : installed ? (
          <Trans>Added</Trans>
        ) : (
          <Trans>Add</Trans>
        )}
      </span>
    </button>
  );
}

export function LoomMarketplaceView({
  activeBotId,
  bots: botsProp,
  initialTab = "apps",
  embedded = false,
  onConnectedAppsChange,
  onOpenCustomMcp,
  onOpenSkillsOverlay,
  onOpenBot,
}: {
  activeBotId?: string;
  bots?: readonly Bot[];
  initialTab?: MarketplaceTab;
  embedded?: boolean;
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onOpenCustomMcp: () => void;
  onOpenSkillsOverlay: () => void;
  onOpenBot: (bot: Bot) => void;
}) {
  const { t } = useLingui();
  const shellTopBar = useShellTopBar();
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const boundSpaceId = useBoundSpaceId();
  const { organizations, activeOrganizationId } = useOrganizations();
  const organizationName = connectionSharingOrganization(
    boundSpaceId
      ? organizationOfSpace(organizations, boundSpaceId)
      : organizations.find(({ id }) => id === activeOrganizationId),
  );

  const [activeTab, setActiveTab] = useState<MarketplaceTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [appCategory, setAppCategory] = useState<AppCategoryFilter>("all");
  const [plugin, setPlugin] = useState<PluginSelection | null>(null);
  const [pluginOrigin, setPluginOrigin] = useState<"apps" | "skills">("apps");
  const [detailKey, setDetailKey] = useState<{ connectorId: string; slug: string } | null>(null);

  const [connectingAppId, setConnectingAppId] = useState<string | null>(null);
  const [appActionMessage, setAppActionMessage] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const [assistantFilter, setAssistantFilter] = useState<SourceFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");
  const [creatingAssistantId, setCreatingAssistantId] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  const [skillFilter, setSkillFilter] = useState<SourceFilter>("all");
  const [skillQuery, setSkillQuery] = useState("");
  const [installingSkillId, setInstallingSkillId] = useState<string | null>(null);
  const [skillActionError, setSkillActionError] = useState<string | null>(null);
  const [savingSkillAssign, setSavingSkillAssign] = useState(false);
  const [skillAssignDialog, setSkillAssignDialog] = useState<
    | {
        mode: "install";
        skill: LoomCuratedSkill;
        selectedBotIds: string[];
      }
    | {
        mode: "assign";
        skillName: string;
        skillTitle: string;
        description?: string;
        selectedBotIds: string[];
      }
    | null
  >(null);

  const state = usePluginConnections({
    activeBotId,
    detailKey,
    closeDetail: () => setDetailKey(null),
    onConnectedAppsChange,
  });

  const {
    mcpServers,
    catalogLoaded,
    loading,
    catalog,
    sources,
    pluginInstalls,
    assigned,
    loadError,
    refresh,
    pending,
    catalogError,
    setCatalogError,
    itemConnected,
    connect,
  } = state;

  const browse = useCatalogBrowse({
    catalog,
    catalogLoaded,
    loadError,
    pluginCatalog: state.pluginCatalog,
  });

  const hasProvidedBots = Boolean(botsProp && botsProp.length > 0);
  const botsQuery = useQuery({
    ...queries.bots.list.queryOptions(),
    enabled: !hasProvidedBots,
    staleTime: 60_000,
  });
  const existingBots = botsQuery.data ?? [];
  const availableBots = hasProvidedBots ? botsProp! : existingBots;

  const botSkillsQuery = useQuery({
    queryKey: ["loom", "bot-skills"],
    queryFn: getLoomBotSkills,
    enabled: activeTab === "skills",
    staleTime: 30_000,
  });
  const disabledByBot = botSkillsQuery.data ?? {};

  const templatesQuery = useQuery({
    ...queries.bots.templates.queryOptions(),
    enabled: activeTab === "assistants",
    staleTime: 60_000,
  });
  const copyTemplate = useBotTemplateCopy();
  const templates = templatesQuery.data ?? [];

  const agentSkillsQuery = useQuery({
    ...queries.agentSkills.list.queryOptions(),
    enabled: activeTab === "skills",
    staleTime: 30_000,
  });
  const customSkills = (agentSkillsQuery.data ?? []).filter((skill) => skill.source !== "plugin");

  const detailItem = useMemo(() => {
    if (!detailKey) return null;
    return (
      catalog.find(
        (entry) => entry.connectorId === detailKey.connectorId && entry.slug === detailKey.slug,
      ) ?? null
    );
  }, [catalog, detailKey]);

  const curatedAppNames = useMemo(
    () => new Set(LOOM_CURATED_APPS.map((app) => app.name.toLowerCase())),
    [],
  );

  const mcpByEndpoint = useMemo(() => {
    const map = new Map<string, (typeof mcpServers)[number]>();
    for (const server of mcpServers) {
      const key = normalizeEndpoint(server.endpoint);
      if (key) map.set(key, server);
    }
    return map;
  }, [mcpServers]);

  const filteredCuratedApps = useMemo(() => {
    const q = browse.query.trim().toLowerCase();
    return LOOM_CURATED_APPS.filter((app) => {
      if (appCategory !== "all" && app.category !== appCategory) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.endpoint.toLowerCase().includes(q)
      );
    });
  }, [appCategory, browse.query]);

  const connectorPlugins = useMemo(
    () =>
      browse.plugins.filter(
        (entry) => entry.hasConnector && !curatedAppNames.has(entry.displayName.toLowerCase()),
      ),
    [browse.plugins, curatedAppNames],
  );

  const filteredConnectorPlugins = useMemo(
    () =>
      browse.pluginMatches.filter(
        (entry) => entry.hasConnector && !curatedAppNames.has(entry.displayName.toLowerCase()),
      ),
    [browse.pluginMatches, curatedAppNames],
  );

  const skillPacks = useMemo(
    () => browse.catalogEntries.filter((entry) => !entry.hasConnector),
    [browse.catalogEntries],
  );

  const installedSkillPacks = useMemo(
    () => pluginInstalls.filter((row) => installedPluginParts(row.config).includes("skills")),
    [pluginInstalls],
  );

  const filteredCuratedSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return LOOM_CURATED_SKILLS.filter((skill) => {
      if (skillFilter === "verified" && !skill.verified) return false;
      if (skillFilter === "public" && !skill.public) return false;
      if (!q) return true;
      return (
        skill.title.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q)
      );
    });
  }, [skillFilter, skillQuery]);

  const filteredSkillPacks = useMemo(
    () =>
      skillPacks.filter((entry) => {
        if (!matchesPluginQuery(entry, skillQuery)) return false;
        if (skillFilter === "verified")
          return entry.registry === "Cursor" || entry.registry === "xAI";
        return true;
      }),
    [skillPacks, skillQuery, skillFilter],
  );

  const filteredCuratedAssistants = useMemo(() => {
    const q = assistantQuery.trim().toLowerCase();
    return LOOM_CURATED_ASSISTANTS.filter((assistant) => {
      if (assistantFilter === "verified" && !assistant.verified) return false;
      if (assistantFilter === "public" && !assistant.public) return false;
      if (!q) return true;
      return (
        assistant.name.toLowerCase().includes(q) ||
        assistant.summary.toLowerCase().includes(q) ||
        assistant.handle.toLowerCase().includes(q) ||
        assistant.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [assistantFilter, assistantQuery]);

  const filteredTemplates = useMemo(() => {
    if (assistantFilter === "public") return [];
    const q = assistantQuery.trim().toLowerCase();
    return templates.filter((template) => {
      if (!q) return true;
      const { name, summary } = copyTemplate(template);
      return (
        name.toLowerCase().includes(q) ||
        summary.toLowerCase().includes(q) ||
        template.id.toLowerCase().includes(q)
      );
    });
  }, [templates, assistantFilter, assistantQuery, copyTemplate]);

  const extraCatalogItems = useMemo(() => {
    if (appCategory !== "all") return [];
    const list = browse.searching
      ? [...browse.strongMatches, ...browse.weakMatches]
      : [
          ...browse.featuredTiles.flatMap((tile) => (tile.item ? [tile.item] : [])),
          ...browse.rendered,
        ];
    const seen = new Set<string>();
    return list.filter((item) => {
      if (curatedAppNames.has(item.name.toLowerCase())) return false;
      const k = catalogItemKey(item);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [
    appCategory,
    browse.searching,
    browse.strongMatches,
    browse.weakMatches,
    browse.featuredTiles,
    browse.rendered,
    curatedAppNames,
  ]);

  const totalAppsCount =
    LOOM_CURATED_APPS.length + extraCatalogItems.length + connectorPlugins.length;
  const totalAssistantsCount = LOOM_CURATED_ASSISTANTS.length + templates.length;
  const totalSkillsCount = LOOM_CURATED_SKILLS.length + skillPacks.length;

  async function handleConnectCuratedApp(app: LoomCuratedApp) {
    const existingServer = mcpByEndpoint.get(normalizeEndpoint(app.endpoint));
    if (existingServer) {
      if (app.auth === "oauth" && mcpServerConnection(existingServer) !== "connected") {
        setConnectingAppId(app.id);
        setAppActionMessage(null);
        try {
          const result = await connectMcpOauth(existingServer.id);
          await Promise.all([
            refresh(),
            queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
          ]);
          if (result === "cancelled") {
            setAppActionMessage({
              kind: "info",
              text: t`Authorization cancelled. Click Manage MCP to complete sign-in.`,
            });
          }
        } catch (err) {
          setAppActionMessage({
            kind: "error",
            text: errorText(err, t`Could not authorize app`),
          });
        } finally {
          setConnectingAppId(null);
        }
      } else {
        onOpenCustomMcp();
      }
      return;
    }

    setConnectingAppId(app.id);
    setAppActionMessage(null);
    try {
      const server = await rpc.mcp.servers.create(customMcpServerInput(app.name, app.endpoint));
      if (app.auth === "oauth") {
        try {
          const result = await connectMcpOauth(server.id);
          if (result === "cancelled") {
            setAppActionMessage({
              kind: "info",
              text: t`${app.name} added. Finish OAuth sign-in in Manage MCP when ready.`,
            });
          }
        } catch (oauthErr) {
          setAppActionMessage({
            kind: "info",
            text: t`${app.name} added (${errorText(oauthErr, t`OAuth setup needed`)}). Manage it in Custom MCP.`,
          });
        }
      } else {
        setAppActionMessage({
          kind: "info",
          text: t`${app.name} connected to workspace.`,
        });
      }
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
      ]);
    } catch (err) {
      setAppActionMessage({
        kind: "error",
        text: errorText(err, t`Could not connect app`),
      });
    } finally {
      setConnectingAppId(null);
    }
  }

  async function handleAddCuratedAssistant(assistant: LoomCuratedAssistant) {
    const existing = existingBots.find((b) => b.name === assistant.name && !b.archivedAt);
    if (existing) {
      onOpenBot(existing);
      return;
    }
    setCreatingAssistantId(assistant.id);
    setTemplateError(null);
    try {
      const bot = await rpc.bots.create({
        name: assistant.name,
        description: assistant.summary,
        instructions: assistant.instructions,
        notifyOnFinish: true,
      });
      await queryClient.invalidateQueries({ queryKey: queries.bots.list.key() });
      onOpenBot(bot);
    } catch (err) {
      setTemplateError(errorText(err, t`Could not create assistant`));
    } finally {
      setCreatingAssistantId(null);
    }
  }

  function enabledBotIdsForSkill(skillName: string): string[] {
    return availableBots
      .filter((bot) => !(disabledByBot[bot.id] ?? []).includes(skillName))
      .map((bot) => bot.id);
  }

  function openAssignSkillDialog(input: {
    skillName: string;
    skillTitle: string;
    description?: string;
  }) {
    setSkillActionError(null);
    setSkillAssignDialog({
      mode: "assign",
      skillName: input.skillName,
      skillTitle: input.skillTitle,
      description: input.description,
      selectedBotIds: enabledBotIdsForSkill(input.skillName),
    });
  }

  async function handleInstallCuratedSkill(skill: LoomCuratedSkill) {
    const existing = customSkills.find((s) => s.name === skill.slug);
    if (existing) {
      if (availableBots.length > 0) {
        openAssignSkillDialog({
          skillName: existing.name,
          skillTitle: skill.title,
          description: skill.description,
        });
      } else {
        onOpenSkillsOverlay();
      }
      return;
    }
    if (availableBots.length > 0) {
      setSkillActionError(null);
      setSkillAssignDialog({
        mode: "install",
        skill,
        selectedBotIds: availableBots.map((bot) => bot.id),
      });
      return;
    }
    setInstallingSkillId(skill.id);
    setSkillActionError(null);
    try {
      await rpc.agentSkills.create({ content: skill.content });
      await queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() });
    } catch (err) {
      setSkillActionError(errorText(err, t`Could not install skill`));
    } finally {
      setInstallingSkillId(null);
    }
  }

  async function handleConfirmSkillAssign() {
    if (!skillAssignDialog) return;
    const dialog = skillAssignDialog;
    setSavingSkillAssign(true);
    setSkillActionError(null);
    const skillName = dialog.mode === "install" ? dialog.skill.slug : dialog.skillName;
    if (dialog.mode === "install") {
      setInstallingSkillId(dialog.skill.id);
    }
    try {
      if (dialog.mode === "install") {
        await rpc.agentSkills.create({ content: dialog.skill.content });
        await queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() });
      }
      const nextDisabledByBot = await assignLoomSkillToBots({
        skillName,
        enabledBotIds: dialog.selectedBotIds,
        allBotIds: availableBots.map((bot) => bot.id),
      });
      queryClient.setQueryData(["loom", "bot-skills"], nextDisabledByBot);
      await queryClient.invalidateQueries({ queryKey: ["loom", "bot-skills"] });
      setSkillAssignDialog(null);
    } catch (err) {
      setSkillActionError(errorText(err, t`Could not install skill`));
    } finally {
      setSavingSkillAssign(false);
      setInstallingSkillId(null);
    }
  }

  function openPlugin(selection: PluginSelection, origin: "apps" | "skills") {
    setCatalogError(null);
    setDetailKey(null);
    setPluginOrigin(origin);
    setPlugin(selection);
  }

  function openDetail(item: ConnectionCatalogItem) {
    setCatalogError(null);
    setPlugin(null);
    setDetailKey({ connectorId: item.connectorId, slug: item.slug });
  }

  function openApp(item: ConnectionCatalogItem) {
    const entry = browse.pluginForApp.get(catalogItemKey(item));
    if (entry) openPlugin(pluginSelection(entry), "apps");
    else openDetail(item);
  }

  function installedSelection(install: CapabilityInstall): PluginSelection {
    return installedPluginSelection(install, browse.catalogEntries ?? NO_ENTRIES);
  }

  function managedLink(selection: PluginSelection): ManagedAppLink | undefined {
    const entry = browse.catalogEntries.find(
      (row) => row.installedSource === selection.installedSource,
    );
    const item = entry ? managedAppFor(entry, catalog) : undefined;
    if (!item) return undefined;
    return {
      name: item.name,
      logo: item.logo,
      connected: itemConnected(item),
      connecting: pending === catalogItemKey(item),
      onConnect: () => {
        if (organizationName) {
          setPlugin(null);
          openDetail(item);
        } else {
          void connect(item);
        }
      },
      onManage: () => {
        setPlugin(null);
        openDetail(item);
      },
    };
  }

  function handleTabSwitch(tab: MarketplaceTab) {
    setActiveTab(tab);
    setPlugin(null);
    setDetailKey(null);
  }

  const sidebarTabs: {
    id: MarketplaceTab;
    label: string;
    icon: LucideIcon;
    count: number;
  }[] = [
    { id: "apps", label: t`Apps`, icon: LayoutGrid, count: totalAppsCount },
    { id: "assistants", label: t`Assistants`, icon: BotIcon, count: totalAssistantsCount },
    { id: "skills", label: t`Skills`, icon: BookOpen, count: totalSkillsCount },
  ];

  const canImportGithubSkill = looksLikePluginSource(skillQuery);

  const renderCuratedAppCard = (app: LoomCuratedApp) => {
    const Icon = APP_ICONS[app.iconKey] ?? Wand2;
    const server = mcpByEndpoint.get(normalizeEndpoint(app.endpoint));
    const serverStatus = server ? mcpServerConnection(server) : null;
    const connected = serverStatus === "connected";
    const pendingAuth = Boolean(server && !connected);
    const busy = connectingAppId === app.id;

    return (
      <article
        key={app.id}
        data-testid={`curated-app-${app.id}`}
        className={`flex h-full items-center justify-between gap-3 rounded-xl border bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] transition-colors dark:shadow-none ${
          connected
            ? "border-primary/25 hover:border-primary/40"
            : "border-border/60 hover:border-border"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div
            className={`flex size-10 shrink-0 items-center justify-center rounded-lg border ${TINT_CLASSES[app.badgeColor]}`}
          >
            <Icon className="size-4.5" strokeWidth={1.8} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-medium text-foreground">{app.name}</div>
            <div className="truncate text-body-sm text-muted-foreground">{app.description}</div>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConnectCuratedApp(app)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors disabled:opacity-60 ${
            connected
              ? "bg-secondary text-foreground hover:bg-accent"
              : pendingAuth
                ? "border border-amber-500/40 bg-amber-500/10 text-foreground hover:bg-amber-500/20"
                : "border border-border bg-card text-foreground hover:bg-secondary"
          }`}
        >
          {busy ? (
            <Spinner className="size-3.5" />
          ) : connected ? (
            <span className="size-1.5 rounded-full bg-emerald-500" />
          ) : pendingAuth ? (
            <span className="size-1.5 rounded-full bg-amber-500" />
          ) : (
            <Plus className="size-3.5" />
          )}
          <span>
            {busy ? (
              <Trans>Connecting…</Trans>
            ) : connected ? (
              <Trans>Connected</Trans>
            ) : pendingAuth ? (
              <Trans>Authorize</Trans>
            ) : (
              <Trans>Connect</Trans>
            )}
          </span>
        </button>
      </article>
    );
  };

  return (
    <div
      data-testid="loom-marketplace-view"
      className="relative z-10 flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent"
    >
      {!embedded && shellTopBar ? (
        <ShellTopBarSlot owner="marketplace">
          <div className="app-no-drag flex min-w-0 items-center gap-3">
            <span className="shrink-0 text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
              <Trans>Marketplace</Trans>
            </span>
          </div>
          <div />
        </ShellTopBarSlot>
      ) : null}

      {/* Secondary Marketplace Sidebar (hidden when embedded in unified Inspiration hub) */}
      {!embedded ? (
        <aside className="flex w-56 shrink-0 flex-col justify-between border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between px-1.5 pt-1">
              <h1 className="text-heading3 font-semibold text-foreground">
                <Trans>Marketplace</Trans>
              </h1>
              <span className="rounded-full bg-card/85 px-2 py-0.5 font-mono text-caption tabular-nums text-muted-foreground">
                3
              </span>
            </div>

            <div
              role="tablist"
              aria-label={t`Marketplace categories`}
              className="flex flex-col gap-1.5"
            >
              {sidebarTabs.map((tab) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`marketplace-tab-${tab.id}`}
                    onClick={() => handleTabSwitch(tab.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-start transition-colors duration-150 ${
                      selected
                        ? "bg-card font-medium text-foreground shadow-[0_4px_16px_rgba(20,21,24,0.06)] dark:shadow-none"
                        : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-body">
                      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                      <span>{tab.label}</span>
                    </span>
                    <span className="font-mono text-caption tabular-nums text-muted-foreground">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      ) : null}

      {/* Main Scrollable Marketplace Content */}
      <main className="rk-scroll relative z-10 min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6 pb-12 sm:px-8">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
          {plugin ? (
            <div className="space-y-4">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPlugin(null)}
                className="-ms-2 text-muted-foreground hover:text-foreground"
              >
                <ChevronLeft className="size-4" />
                <Trans>Back to Marketplace</Trans>
              </Button>
              <div className="rounded-2xl border border-border/60 bg-card/95 p-6 shadow-[0_12px_40px_rgba(20,21,24,0.05)] dark:shadow-none">
                <PluginDetail
                  key={plugin.installId ?? plugin.installedSource}
                  selection={plugin}
                  installs={pluginInstalls}
                  servers={mcpServers}
                  assigned={assigned}
                  activeBotId={activeBotId}
                  managed={managedLink(plugin)}
                  skillsOnly={pluginOrigin === "skills"}
                  onBack={() => setPlugin(null)}
                  onChanged={refresh}
                />
              </div>
            </div>
          ) : detailItem ? (
            <div className="rounded-2xl border border-border/60 bg-card/95 p-6 shadow-[0_12px_40px_rgba(20,21,24,0.05)] dark:shadow-none">
              <ConnectorDetail
                item={detailItem}
                organizationName={organizationName}
                state={state}
                onBack={() => setDetailKey(null)}
              />
            </div>
          ) : (
            <>
              {/* TAB 1: APPS */}
              {activeTab === "apps" ? (
                <section role="tabpanel" aria-label={t`Apps`} className="flex flex-col gap-6">
                  <header className="flex flex-wrap items-end justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <h2 className="text-heading2 font-semibold text-foreground">
                        <Trans>Apps</Trans>
                      </h2>
                      <p className="text-body text-muted-foreground">
                        <Trans>Connect the tools and services your assistants use.</Trans>
                      </p>
                    </div>

                    <div
                      role="group"
                      aria-label={t`App categories`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => setAppCategory("all")}
                        className={`rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-colors ${
                          appCategory === "all"
                            ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] dark:shadow-none"
                            : "border border-border/60 bg-card/90 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`All ${LOOM_CURATED_APPS.length}`}
                      </button>
                      {LOOM_CURATED_APP_CATEGORIES.map((cat) => {
                        const count = LOOM_CURATED_APPS.filter((a) => a.category === cat.id).length;
                        const active = appCategory === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setAppCategory(active ? "all" : cat.id)}
                            className={`rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] dark:shadow-none"
                                : "border border-border/60 bg-card/90 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {`${cat.label} ${count}`}
                          </button>
                        );
                      })}
                    </div>
                  </header>

                  {/* Search + Custom MCP CTA */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex min-w-60 flex-1 items-center gap-2 rounded-full border border-border/60 bg-card/95 px-4 py-2 shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
                      <Search className="size-4 shrink-0 text-muted-foreground" />
                      <input
                        type="search"
                        value={browse.query}
                        onChange={(event) => browse.setQuery(event.target.value)}
                        aria-label={t`Search apps`}
                        placeholder={t`Search apps, MCPs, or descriptions…`}
                        className="w-full border-0 bg-transparent p-0 text-body text-foreground placeholder:text-muted-foreground focus:outline-none"
                      />
                    </div>
                    <Button
                      type="button"
                      onClick={onOpenCustomMcp}
                      className="shrink-0 rounded-full px-4 shadow-[0_4px_12px_rgba(20,21,24,0.14)] dark:shadow-none"
                    >
                      <Plus className="size-4" />
                      <Trans>Add custom</Trans>
                    </Button>
                  </div>

                  {appActionMessage ? (
                    appActionMessage.kind === "error" ? (
                      <FailureStateCard
                        variant="bar"
                        error={appActionMessage.text}
                        reason={humanizeUiError(appActionMessage.text)}
                      />
                    ) : (
                      <div className="rounded-xl border border-border/60 bg-card/90 px-4 py-2.5 text-body-sm text-foreground">
                        {appActionMessage.text}
                      </div>
                    )
                  ) : null}

                  {catalogError || loadError ? (
                    <div className="rounded-xl border border-border/50 bg-card/70 px-4 py-2 text-body-sm text-muted-foreground">
                      {catalogError ?? loadError}
                    </div>
                  ) : null}

                  {/* Configured Custom MCP / Sources Strip */}
                  {appCategory === "all" &&
                  !browse.searching &&
                  (mcpServers.length > 0 || sources.length > 0) ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-baseline gap-2">
                          <h3 className="text-body font-semibold text-foreground">
                            <Trans>Configured tools & MCPs</Trans>
                          </h3>
                          <span className="font-mono text-caption tabular-nums text-muted-foreground">
                            {mcpServers.length + sources.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={onOpenCustomMcp}
                          className="text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <Trans>Manage</Trans>
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {mcpServers.map((server) => {
                          const ok = mcpServerConnection(server) === "connected";
                          return (
                            <article
                              key={server.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] dark:shadow-none"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-secondary text-foreground">
                                  <Cpu className="size-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-body font-medium text-foreground">
                                    {server.name}
                                  </div>
                                  <div className="truncate text-body-sm text-muted-foreground">
                                    {server.transport === "stdio"
                                      ? (server.command ?? "stdio")
                                      : (server.endpoint ?? "MCP")}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={onOpenCustomMcp}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-accent"
                              >
                                <span
                                  className={`size-1.5 rounded-full ${
                                    ok ? "bg-emerald-500" : "bg-amber-500"
                                  }`}
                                />
                                <span>{ok ? <Trans>Connected</Trans> : <Trans>Check</Trans>}</span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Curated Official MCP Apps */}
                  {appCategory === "all" && !browse.searching ? (
                    <div className="flex flex-col gap-6">
                      {LOOM_CURATED_APP_CATEGORIES.map((cat) => {
                        const groupApps = LOOM_CURATED_APPS.filter((a) => a.category === cat.id);
                        return (
                          <div key={cat.id} className="flex flex-col gap-3">
                            <div className="flex items-baseline gap-2">
                              <h3 className="text-body font-semibold text-foreground">
                                {cat.label}
                              </h3>
                              <span className="font-mono text-caption tabular-nums text-muted-foreground">
                                {groupApps.length}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              {groupApps.map(renderCuratedAppCard)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : filteredCuratedApps.length > 0 ? (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {filteredCuratedApps.map(renderCuratedAppCard)}
                    </div>
                  ) : null}

                  {/* Extra Managed Catalog Apps (if configured) */}
                  {extraCatalogItems.length > 0 ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-body font-semibold text-foreground">
                          <Trans>More Integrations</Trans>
                        </h3>
                        <span className="font-mono text-caption tabular-nums text-muted-foreground">
                          {extraCatalogItems.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {extraCatalogItems.map((item) => {
                          const key = catalogItemKey(item);
                          const connected = itemConnected(item);
                          const connecting = pending === key;
                          return (
                            <article
                              key={key}
                              className={`flex h-full items-center justify-between gap-3 rounded-xl border bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] transition-colors dark:shadow-none ${
                                connected
                                  ? "border-primary/25 hover:border-primary/40"
                                  : "border-border/60 hover:border-border"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => openApp(item)}
                                className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
                              >
                                <PluginLogo name={item.name} logo={item.logo} site={null} defer />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-body font-medium text-foreground">
                                    {item.name}
                                  </div>
                                  {item.description ? (
                                    <div className="truncate text-body-sm text-muted-foreground">
                                      {item.description}
                                    </div>
                                  ) : null}
                                </div>
                              </button>
                              <button
                                type="button"
                                disabled={connecting}
                                onClick={() =>
                                  connected || organizationName ? openApp(item) : void connect(item)
                                }
                                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors ${
                                  connected
                                    ? "bg-secondary text-foreground hover:bg-accent"
                                    : "border border-border bg-card text-foreground hover:bg-secondary"
                                }`}
                              >
                                {connecting ? (
                                  <Spinner className="size-3.5" />
                                ) : connected ? (
                                  <span className="size-1.5 rounded-full bg-emerald-500" />
                                ) : (
                                  <Plus className="size-3.5" />
                                )}
                                <span>
                                  {connecting ? (
                                    <Trans>Connecting…</Trans>
                                  ) : connected ? (
                                    <Trans>Connected</Trans>
                                  ) : (
                                    <Trans>Connect</Trans>
                                  )}
                                </span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Connector Plugins from Marketplace Registries */}
                  {appCategory === "all" && filteredConnectorPlugins.length > 0 ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-body font-semibold text-foreground">
                          <Trans>Plugins & Connectors</Trans>
                        </h3>
                        <span className="font-mono text-caption tabular-nums text-muted-foreground">
                          {filteredConnectorPlugins.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {filteredConnectorPlugins.map((entry) => {
                          const installed = pluginInstalls.some(
                            (row) => row.source === entry.installedSource,
                          );
                          return (
                            <article
                              key={entry.installedSource}
                              className="flex h-full items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] transition-colors hover:border-border dark:shadow-none"
                            >
                              <button
                                type="button"
                                onClick={() => openPlugin(pluginSelection(entry), "apps")}
                                className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
                              >
                                <PluginLogo
                                  name={entry.displayName}
                                  logo={entry.logo}
                                  site={entry.homepage}
                                  defer
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-body font-medium text-foreground">
                                    {entry.displayName}
                                  </div>
                                  {entry.description ? (
                                    <div className="truncate text-body-sm text-muted-foreground">
                                      {entry.description}
                                    </div>
                                  ) : null}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPlugin(pluginSelection(entry), "apps")}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors ${
                                  installed
                                    ? "bg-secondary text-foreground hover:bg-accent"
                                    : "border border-border bg-card text-foreground hover:bg-secondary"
                                }`}
                              >
                                {installed ? (
                                  <Check className="size-3.5" />
                                ) : (
                                  <Plus className="size-3.5" />
                                )}
                                <span>
                                  {installed ? <Trans>Connected</Trans> : <Trans>Connect</Trans>}
                                </span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {!loading &&
                  filteredCuratedApps.length === 0 &&
                  extraCatalogItems.length === 0 &&
                  filteredConnectorPlugins.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border bg-card/80 px-6 py-10 text-center text-body-sm text-muted-foreground">
                      <Trans>
                        No matching apps found. Try another keyword or add a custom MCP.
                      </Trans>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* TAB 2: ASSISTANTS */}
              {activeTab === "assistants" ? (
                <section role="tabpanel" aria-label={t`Assistants`} className="flex flex-col gap-6">
                  <header className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <h2 className="text-heading2 font-semibold text-foreground">
                        <Trans>Assistants</Trans>
                      </h2>
                      <p className="text-body text-muted-foreground">
                        <Trans>Ready-made assistants with their own instructions and skills.</Trans>
                      </p>
                    </div>

                    <div
                      role="group"
                      aria-label={t`Assistant source filter`}
                      className="inline-flex items-center rounded-full border border-border/60 bg-card/90 p-1 shadow-xs dark:shadow-none"
                    >
                      {(
                        [
                          { id: "all", label: t`All` },
                          { id: "verified", label: t`Verified`, verifiedIcon: true },
                          { id: "public", label: t`Public` },
                        ] as const
                      ).map((item) => {
                        const active = assistantFilter === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setAssistantFilter(item.id)}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {"verifiedIcon" in item ? <BadgeCheck className="size-3.5" /> : null}
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </header>

                  <div className="flex items-center gap-2 rounded-full border border-border/60 bg-card/95 px-4 py-2 shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
                    <Search className="size-4 shrink-0 text-muted-foreground" />
                    <input
                      type="search"
                      value={assistantQuery}
                      onChange={(event) => setAssistantQuery(event.target.value)}
                      aria-label={t`Search assistants`}
                      placeholder={t`Search ready-made assistants, instructions, or use cases…`}
                      className="w-full border-0 bg-transparent p-0 text-body text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>

                  <InlineFieldError message={templateError ? humanizeUiError(templateError) : null} />

                  {filteredCuratedAssistants.length > 0 || filteredTemplates.length > 0 ? (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {filteredCuratedAssistants.map((assistant) => {
                        const Icon = CURATED_ASSISTANT_ICONS[assistant.iconKey] ?? Sparkles;
                        const installed = existingBots.some(
                          (b) => b.name === assistant.name && !b.archivedAt,
                        );
                        const busy = creatingAssistantId === assistant.id;
                        return (
                          <article
                            key={assistant.id}
                            data-testid={`curated-assistant-${assistant.id}`}
                            className="flex h-full flex-col justify-between gap-4 rounded-xl border border-border/60 bg-card/95 p-4 shadow-[0_4px_16px_rgba(20,21,24,0.04)] dark:shadow-none"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <div
                                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl border ${TINT_CLASSES[assistant.tint]}`}
                                >
                                  <Icon className="size-5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1">
                                    <span className="truncate text-body font-semibold text-foreground">
                                      {assistant.name}
                                    </span>
                                    {assistant.verified ? (
                                      <BadgeCheck className="size-4 shrink-0 text-foreground" />
                                    ) : null}
                                  </div>
                                  <span className="font-mono text-caption text-muted-foreground">
                                    {assistant.handle}
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAddCuratedAssistant(assistant)}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-60 ${
                                  installed
                                    ? "bg-secondary text-foreground hover:bg-accent"
                                    : "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] hover:opacity-90 dark:shadow-none"
                                }`}
                              >
                                {busy ? (
                                  <Spinner className="size-3.5" />
                                ) : installed ? (
                                  <Check className="size-3.5" />
                                ) : (
                                  <Plus className="size-3.5" />
                                )}
                                <span>
                                  {busy ? (
                                    <Trans>Adding…</Trans>
                                  ) : installed ? (
                                    <Trans>Added</Trans>
                                  ) : (
                                    <Trans>Add</Trans>
                                  )}
                                </span>
                              </button>
                            </div>

                            <p className="line-clamp-2 text-body-sm text-muted-foreground">
                              {assistant.summary}
                            </p>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {assistant.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-[#C7BEDB]/25 px-2.5 py-0.5 text-caption font-medium text-foreground"
                                >
                                  {tag}
                                </span>
                              ))}
                              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption text-muted-foreground tabular-nums">
                                {t`${assistant.skillsCount} skills`}
                              </span>
                            </div>
                          </article>
                        );
                      })}

                      {filteredTemplates.map((template, index) => {
                        const { name, summary } = copyTemplate(template);
                        const Icon = TEMPLATE_ICONS[template.id] ?? LayoutTemplate;
                        const tint = index % 2 === 0 ? TINT_CLASSES.lavender : TINT_CLASSES.apricot;
                        return (
                          <article
                            key={template.id}
                            data-testid="marketplace-assistant-card"
                            className="flex h-full flex-col justify-between gap-4 rounded-xl border border-border/60 bg-card/95 p-4 shadow-[0_4px_16px_rgba(20,21,24,0.04)] dark:shadow-none"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <div
                                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl border ${tint}`}
                                >
                                  <Icon className="size-5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1">
                                    <span className="truncate text-body font-semibold text-foreground">
                                      {name}
                                    </span>
                                    <BadgeCheck className="size-4 shrink-0 text-foreground" />
                                  </div>
                                  <span className="font-mono text-caption text-muted-foreground">
                                    @{template.id}
                                  </span>
                                </div>
                              </div>
                              <TemplateActionButton
                                template={template}
                                localizedName={name}
                                onOpenBot={onOpenBot}
                                onChanged={() => void templatesQuery.refetch()}
                                onError={setTemplateError}
                              />
                            </div>

                            <p className="line-clamp-2 text-body-sm text-muted-foreground">
                              {summary}
                            </p>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-[#C7BEDB]/25 px-2.5 py-0.5 text-caption font-medium text-foreground">
                                <Trans>Official template</Trans>
                              </span>
                              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption text-muted-foreground tabular-nums">
                                {t`${template.skills.length} skills`}
                              </span>
                              {template.routines.length > 0 ? (
                                <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption text-muted-foreground tabular-nums">
                                  {t`${template.routines.length} routines`}
                                </span>
                              ) : null}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border bg-card/80 px-6 py-10 text-center text-body-sm text-muted-foreground">
                      <Trans>No matching assistants found.</Trans>
                    </div>
                  )}
                </section>
              ) : null}

              {/* TAB 3: SKILLS */}
              {activeTab === "skills" ? (
                <section role="tabpanel" aria-label={t`Skills`} className="flex flex-col gap-6">
                  <header className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <h2 className="text-heading2 font-semibold text-foreground">
                        <Trans>Skills</Trans>
                      </h2>
                      <p className="text-body text-muted-foreground">
                        <Trans>
                          Instructions that teach assistants how to complete a task or use a tool.
                        </Trans>
                      </p>
                    </div>

                    <div
                      role="group"
                      aria-label={t`Skill source filter`}
                      className="inline-flex items-center rounded-full border border-border/60 bg-card/90 p-1 shadow-xs dark:shadow-none"
                    >
                      {(
                        [
                          { id: "all", label: t`All` },
                          { id: "verified", label: t`Verified`, verifiedIcon: true },
                          { id: "public", label: t`Public` },
                        ] as const
                      ).map((item) => {
                        const active = skillFilter === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setSkillFilter(item.id)}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {"verifiedIcon" in item ? <BadgeCheck className="size-3.5" /> : null}
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </header>

                  {/* Search + GitHub Import / Create Skill */}
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (canImportGithubSkill) {
                        const source = skillQuery.trim().replace(/\/$/, "");
                        openPlugin(
                          {
                            source,
                            installedSource: source,
                            name: source.split("/").pop() ?? source,
                          },
                          "skills",
                        );
                      }
                    }}
                    className="flex flex-wrap items-center gap-3"
                  >
                    <div className="flex min-w-60 flex-1 items-center gap-2 rounded-full border border-border/60 bg-card/95 px-4 py-2 shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
                      <Search className="size-4 shrink-0 text-muted-foreground" />
                      <input
                        type="search"
                        value={skillQuery}
                        onChange={(event) => setSkillQuery(event.target.value)}
                        aria-label={t`Search skills or paste GitHub link`}
                        placeholder={t`Search, or paste a GitHub link…`}
                        className="w-full border-0 bg-transparent p-0 text-body text-foreground placeholder:text-muted-foreground focus:outline-none"
                      />
                    </div>
                    {canImportGithubSkill ? (
                      <Button type="submit" variant="secondary" className="shrink-0 rounded-full">
                        <Trans>Preview GitHub</Trans>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      onClick={onOpenSkillsOverlay}
                      className="shrink-0 rounded-full px-4 shadow-[0_4px_12px_rgba(20,21,24,0.14)] dark:shadow-none"
                    >
                      <Plus className="size-4" />
                      <Trans>Create skill</Trans>
                    </Button>
                  </form>

                  <InlineFieldError message={skillActionError ? humanizeUiError(skillActionError) : null} />

                  {/* Your Skills */}
                  <div className="flex flex-col gap-3">
                    <h3 className="text-body font-semibold text-foreground">
                      <Trans>Your skills</Trans>
                    </h3>
                    {installedSkillPacks.length === 0 && customSkills.length === 0 ? (
                      <div
                        data-testid="skills-empty-banner"
                        className="flex items-center gap-3.5 rounded-xl border border-dashed border-border bg-card/85 p-4"
                      >
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-[#C7BEDB]/25 text-foreground">
                          <Sparkles className="size-5" />
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-body font-medium text-foreground">
                            <Trans>No assistants have skills yet.</Trans>
                          </span>
                          <span className="text-body-sm text-muted-foreground">
                            <Trans>
                              Skills teach an assistant how to do a task. Add one below, or create
                              your own.
                            </Trans>
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {installedSkillPacks.map((install) => {
                          const sel = installedSelection(install);
                          return (
                            <article
                              key={install.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] dark:shadow-none"
                            >
                              <button
                                type="button"
                                onClick={() => openPlugin(sel, "skills")}
                                className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
                              >
                                <PluginLogo name={sel.name} logo={sel.logo} site={sel.site} defer />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-body font-medium text-foreground">
                                    {sel.name}
                                  </div>
                                  <div className="truncate text-body-sm text-muted-foreground">
                                    {sel.description || install.source}
                                  </div>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPlugin(sel, "skills")}
                                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary px-3 py-1.5 text-label font-medium text-foreground hover:bg-accent"
                              >
                                <Check className="size-3.5" />
                                <Trans>Added</Trans>
                              </button>
                            </article>
                          );
                        })}
                        {customSkills.map((skill) => {
                          const enabledCount = enabledBotIdsForSkill(skill.name).length;
                          return (
                            <article
                              key={skill.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-3.5 shadow-[0_4px_16px_rgba(20,21,24,0.04)] dark:shadow-none"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-[#F0B699]/25 text-foreground">
                                  <BookOpen className="size-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-body font-medium text-foreground">
                                      {skill.name}
                                    </span>
                                    {availableBots.length > 0 ? (
                                      <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                                        {enabledCount}/{availableBots.length} 个助手可用
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="truncate text-body-sm text-muted-foreground">
                                    {skill.description}
                                  </div>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {availableBots.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openAssignSkillDialog({
                                        skillName: skill.name,
                                        skillTitle: skill.name,
                                        description: skill.description,
                                      })
                                    }
                                    className="inline-flex shrink-0 items-center rounded-full border border-border bg-card px-3 py-1.5 text-label font-medium text-foreground hover:bg-secondary"
                                  >
                                    分配助手
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={onOpenSkillsOverlay}
                                  className="inline-flex shrink-0 items-center rounded-full bg-secondary px-3 py-1.5 text-label font-medium text-foreground hover:bg-accent"
                                >
                                  <Trans>Edit</Trans>
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Featured Curated & Registry Skills */}
                  <div className="flex flex-col gap-3">
                    <div className="flex items-baseline gap-2">
                      <h3 className="text-body font-semibold text-foreground">
                        <Trans>Featured skills</Trans>
                      </h3>
                      <span className="font-mono text-caption tabular-nums text-muted-foreground">
                        {filteredCuratedSkills.length + filteredSkillPacks.length}
                      </span>
                    </div>

                    {filteredCuratedSkills.length > 0 || filteredSkillPacks.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {filteredCuratedSkills.map((skill, idx) => {
                          const installed = customSkills.some((s) => s.name === skill.slug);
                          const busy = installingSkillId === skill.id;
                          const tint = idx % 2 === 0 ? "bg-[#C7BEDB]/25" : "bg-[#F0B699]/25";
                          return (
                            <article
                              key={skill.id}
                              data-testid={`curated-skill-${skill.id}`}
                              className="flex h-full items-start justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-4 shadow-[0_4px_16px_rgba(20,21,24,0.04)] transition-colors hover:border-border dark:shadow-none"
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-3">
                                <div
                                  className={`flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/50 text-foreground ${tint}`}
                                >
                                  <BookOpen className="size-4.5" strokeWidth={1.8} />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1">
                                    <span className="truncate text-body font-medium text-foreground">
                                      {skill.title}
                                    </span>
                                    {skill.verified ? (
                                      <BadgeCheck className="size-3.5 shrink-0 text-foreground" />
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">
                                    {skill.description}
                                  </p>
                                  <span className="mt-1.5 inline-block font-mono text-[11px] text-muted-foreground">
                                    skill/{skill.slug}
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleInstallCuratedSkill(skill)}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors disabled:opacity-60 ${
                                  installed
                                    ? "bg-secondary text-foreground hover:bg-accent"
                                    : "border border-border bg-card text-foreground hover:bg-secondary"
                                }`}
                              >
                                {busy ? (
                                  <Spinner className="size-3.5" />
                                ) : installed ? (
                                  <Check className="size-3.5" />
                                ) : (
                                  <Plus className="size-3.5" />
                                )}
                                <span>
                                  {busy ? (
                                    <Trans>Adding…</Trans>
                                  ) : installed ? (
                                    <Trans>Added</Trans>
                                  ) : (
                                    <Trans>Add</Trans>
                                  )}
                                </span>
                              </button>
                            </article>
                          );
                        })}

                        {filteredSkillPacks.map((entry) => {
                          const installed = pluginInstalls.some(
                            (row) => row.source === entry.installedSource,
                          );
                          return (
                            <article
                              key={entry.installedSource}
                              data-testid="marketplace-skill-card"
                              className="flex h-full items-start justify-between gap-3 rounded-xl border border-border/60 bg-card/95 p-4 shadow-[0_4px_16px_rgba(20,21,24,0.04)] transition-colors hover:border-border dark:shadow-none"
                            >
                              <button
                                type="button"
                                onClick={() => openPlugin(pluginSelection(entry), "skills")}
                                className="flex min-w-0 flex-1 items-start gap-3 text-start focus-visible:outline-none"
                              >
                                <PluginLogo
                                  name={entry.displayName}
                                  logo={entry.logo}
                                  site={entry.homepage}
                                  defer
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1">
                                    <span className="truncate text-body font-medium text-foreground">
                                      {entry.displayName}
                                    </span>
                                    {entry.registry === "Cursor" || entry.registry === "xAI" ? (
                                      <BadgeCheck className="size-3.5 shrink-0 text-foreground" />
                                    ) : null}
                                  </div>
                                  {entry.description ? (
                                    <p className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">
                                      {entry.description}
                                    </p>
                                  ) : null}
                                  <span className="mt-1.5 inline-block font-mono text-[11px] text-muted-foreground">
                                    {entry.registry}
                                  </span>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPlugin(pluginSelection(entry), "skills")}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors ${
                                  installed
                                    ? "bg-secondary text-foreground hover:bg-accent"
                                    : "border border-border bg-card text-foreground hover:bg-secondary"
                                }`}
                              >
                                {installed ? (
                                  <Check className="size-3.5" />
                                ) : (
                                  <Plus className="size-3.5" />
                                )}
                                <span>{installed ? <Trans>Added</Trans> : <Trans>Add</Trans>}</span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-border bg-card/80 px-6 py-8 text-center text-body-sm text-muted-foreground">
                        <Trans>No matching skill packs found.</Trans>
                      </div>
                    )}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      </main>

      {skillAssignDialog ? (
        <div
          data-testid="skill-assign-dialog"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/20 p-4 backdrop-blur-[2px]"
          onClick={() => {
            if (!savingSkillAssign) setSkillAssignDialog(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h3 className="text-body-lg font-semibold text-foreground">
                {skillAssignDialog.mode === "install" ? "安装技能并选择助手" : "分配适用助手"}
              </h3>
              <p className="text-body-sm text-muted-foreground">
                技能「
                <span className="font-medium text-foreground">
                  {skillAssignDialog.mode === "install"
                    ? skillAssignDialog.skill.title
                    : skillAssignDialog.skillTitle}
                </span>
                」将对所选助手生效（默认全选，后续也可在单个助手设置中单独移除）。
              </p>
            </div>

            <div className="mt-4 flex items-center justify-between px-1">
              <label className="flex cursor-pointer items-center gap-2 text-body-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={
                    availableBots.length > 0 &&
                    skillAssignDialog.selectedBotIds.length === availableBots.length
                  }
                  onChange={(e) => {
                    const nextIds = e.target.checked ? availableBots.map((b) => b.id) : [];
                    setSkillAssignDialog((prev) =>
                      prev ? { ...prev, selectedBotIds: nextIds } : prev,
                    );
                  }}
                  className="size-4 rounded border-border accent-primary"
                />
                <span>
                  全选（{skillAssignDialog.selectedBotIds.length} / {availableBots.length}）
                </span>
              </label>
            </div>

            <div className="mt-2 max-h-64 divide-y divide-border/50 overflow-y-auto rounded-xl border border-border/60 bg-card/60">
              {availableBots.map((bot) => {
                const checked = skillAssignDialog.selectedBotIds.includes(bot.id);
                return (
                  <label
                    key={bot.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-secondary/45"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const isChecked = e.target.checked;
                          setSkillAssignDialog((prev) => {
                            if (!prev) return prev;
                            const next = isChecked
                              ? [...new Set([...prev.selectedBotIds, bot.id])]
                              : prev.selectedBotIds.filter((id) => id !== bot.id);
                            return { ...prev, selectedBotIds: next };
                          });
                        }}
                        className="size-4 shrink-0 rounded border-border accent-primary"
                      />
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={28}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-body-sm font-medium text-foreground">
                          {bot.name}
                        </div>
                        {bot.title ? (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {bot.title}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {skillActionError ? (
              <p className="mt-3 text-body-sm text-destructive">{skillActionError}</p>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingSkillAssign}
                onClick={() => setSkillAssignDialog(null)}
                className="inline-flex h-9 items-center rounded-full px-4 text-label font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingSkillAssign}
                onClick={() => void handleConfirmSkillAssign()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-label font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] transition-opacity hover:opacity-90 disabled:opacity-60 dark:shadow-none"
              >
                {savingSkillAssign ? <Spinner className="size-3.5" /> : null}
                <span>{skillAssignDialog.mode === "install" ? "确认安装" : "保存分配"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
