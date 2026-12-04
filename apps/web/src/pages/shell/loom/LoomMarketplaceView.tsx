import { Trans, useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotTemplateListing,
  CapabilityInstall,
  ConnectionCatalogItem,
  PluginMarketplaceEntry,
} from "@opendesignbot/contracts";
import { BOT_COLOR_LIST, mcpServerConnection } from "@opendesignbot/contracts";
import type { connectedAppMarks } from "@opendesignbot/core";
import {
  catalogItemKey,
  connectionSharingOrganization,
  CROODLES_TOP_COLORS,
  croodlesSpecFromIdentity,
  customMcpServerInput,
  encodeCroodlesAvatarValue,
  installedPluginParts,
  installedPluginSelection,
  managedAppFor,
  matchesPluginQuery,
  organizationOfSpace,
} from "@opendesignbot/core";
import {
  BotAvatar,
  Button,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  Spinner,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon as LucideIcon } from "lucide-react";
import {
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  Bot as BotIcon,
  Check,
  ChevronLeft,
  Eye,
  LayoutGrid,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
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
import {
  assignLoomSkillToBots,
  fetchOfficialSkillsCatalog,
  getLoomBotSkills,
} from "../../../lib/loom/loom-api-client";
import type {
  LoomCuratedApp,
  LoomCuratedAppCategory,
  LoomCuratedAssistant,
  LoomCuratedAssistantRole,
  LoomCuratedSkill,
  LoomCuratedSkillCategory,
} from "../../../lib/loom/loom-marketplace-catalog";
import {
  LOOM_CURATED_APP_CATEGORIES,
  LOOM_CURATED_APPS,
  LOOM_CURATED_ASSISTANT_ROLES,
  LOOM_CURATED_ASSISTANTS,
  LOOM_CURATED_SKILL_CATEGORIES,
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
import {
  LoomSkillPreviewModal,
  MotionCurveVisualizer,
  SkillPreviewPlaceholder,
} from "./LoomSkillPreviewModal";

type MarketplaceTab = "apps" | "assistants" | "skills";
type SourceFilter = "all" | "verified" | "public";
type SkillScopeTab = "official" | "mine";
type MineSkillSubTab = "created" | "installed";
type AssistantRoleFilter = "all" | LoomCuratedAssistantRole;
type SkillCategoryFilter = "all" | LoomCuratedSkillCategory;
type AppCategoryFilter = "all" | "extensions" | LoomCuratedAppCategory;

export interface UseLoomSkillPayload {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly content?: string;
  readonly categoryLabel?: string;
  readonly spec?: string;
  readonly installed: boolean;
  readonly prompt?: string;
}

function shuffleCopy<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

function buildRandomBotAvatarValue(
  palette: readonly string[],
  identity: string,
  index: number,
): string {
  const color = palette[index % palette.length] ?? CROODLES_TOP_COLORS[0];
  return encodeCroodlesAvatarValue(color, croodlesSpecFromIdentity(identity));
}

const NO_ENTRIES: PluginMarketplaceEntry[] = [];

function extractEndpointHost(endpoint: string | null | undefined): string {
  if (!endpoint) return "";
  try {
    return new URL(endpoint).hostname;
  } catch {
    return endpoint;
  }
}

function AppNativeLogo({
  name,
  logo,
  size = "md",
}: {
  name: string;
  logo?: string | null;
  size?: "sm" | "md";
}) {
  const [failed, setFailed] = useState(false);
  const box = size === "sm" ? "size-10 rounded-xl p-1.5" : "size-11 rounded-xl p-2";
  if (logo && !failed) {
    return (
      <img
        src={logo}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`${box} shrink-0 border border-border/60 bg-favicon-plate object-contain`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${box} grid shrink-0 place-items-center border border-border/60 bg-secondary text-[14px] font-semibold text-foreground`}
    >
      {Array.from(name)[0]?.toUpperCase() ?? "M"}
    </span>
  );
}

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
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-60 ${
        installed
          ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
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
      <span>{open.pending ? "入驻中…" : installed ? "已入驻" : "雇佣"}</span>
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
  onCreateSkillWithAi,
  onEditSkillWithAi,
  onCreateBot,
  onOpenBot,
  onUseSkill,
}: {
  activeBotId?: string;
  bots?: readonly Bot[];
  initialTab?: MarketplaceTab;
  embedded?: boolean;
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onOpenCustomMcp: (add?: boolean) => void;
  onCreateSkillWithAi?: () => void;
  onEditSkillWithAi?: (skill: { name: string; description: string }) => void;
  onCreateBot?: () => void;
  onOpenBot: (bot: Bot) => void;
  onUseSkill?: (payload: UseLoomSkillPayload) => void;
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
  const [appScope, setAppScope] = useState<"all" | "connected">("all");
  const [plugin, setPlugin] = useState<PluginSelection | null>(null);
  const [pluginOrigin, setPluginOrigin] = useState<"apps" | "skills">("apps");
  const [detailKey, setDetailKey] = useState<{ connectorId: string; slug: string } | null>(null);

  const [connectingAppId, setConnectingAppId] = useState<string | null>(null);
  const [appActionMessage, setAppActionMessage] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const [assistantFilter, setAssistantFilter] = useState<SourceFilter>("all");
  const [assistantRole, setAssistantRole] = useState<AssistantRoleFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");
  const [creatingAssistantId, setCreatingAssistantId] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  // Assign randomized Croodles BotAvatar presets once per mount
  // so every digital employee displays a distinct Loom Croodles avatar.
  const randomAvatarSpec = useMemo(() => {
    const shuffledColors = shuffleCopy([...CROODLES_TOP_COLORS, "#FF5EB1", "#1CC3B0"]);
    const curatedColorById = new Map<string, string>();
    LOOM_CURATED_ASSISTANTS.forEach((assistant, idx) => {
      curatedColorById.set(
        assistant.id,
        buildRandomBotAvatarValue(shuffledColors, `curated-${assistant.id}`, idx),
      );
    });
    return { shuffledColors, curatedColorById };
  }, []);

  const [skillScope, setSkillScope] = useState<SkillScopeTab>("official");
  const [mineSkillTab, setMineSkillTab] = useState<MineSkillSubTab>("created");
  const [skillCategory, setSkillCategory] = useState<SkillCategoryFilter>("all");
  const [skillQuery, setSkillQuery] = useState("");
  const [previewSkill, setPreviewSkill] = useState<LoomCuratedSkill | null>(null);
  const [installingSkillId, setInstallingSkillId] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);
  const [confirmDeleteSkillId, setConfirmDeleteSkillId] = useState<string | null>(null);
  const [skillActionError, setSkillActionError] = useState<string | null>(null);
  const [savingSkillAssign, setSavingSkillAssign] = useState(false);
  const [skillAssignDialog, setSkillAssignDialog] = useState<
    | {
        mode: "install";
        skill: LoomCuratedSkill;
        alreadyExists: boolean;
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

  const officialSkillsQuery = useQuery({
    queryKey: ["loom", "official-skills", "catalog"],
    queryFn: () => fetchOfficialSkillsCatalog(),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const officialSkills =
    officialSkillsQuery.data && officialSkillsQuery.data.items.length > 0
      ? officialSkillsQuery.data.items
      : LOOM_CURATED_SKILLS;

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
  // System built-in skills stay hidden by default on the Skills gallery; only user skills are tracked here.
  const userSkills = useMemo(
    () => (agentSkillsQuery.data ?? []).filter((skill) => skill.source === "user"),
    [agentSkillsQuery.data],
  );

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

  const curatedAppByEndpoint = useMemo(() => {
    const map = new Map<string, LoomCuratedApp>();
    for (const app of LOOM_CURATED_APPS) {
      map.set(normalizeEndpoint(app.endpoint), app);
    }
    return map;
  }, []);

  const connectedAppsCount = useMemo(() => {
    const connectedMcp = mcpServers.filter((s) => mcpServerConnection(s) === "connected").length;
    const connectedManaged = catalog.filter(
      (item) => itemConnected(item) && !curatedAppNames.has(item.name.toLowerCase()),
    ).length;
    return connectedMcp + connectedManaged;
  }, [mcpServers, catalog, itemConnected, curatedAppNames]);

  const filteredCuratedApps = useMemo(() => {
    const q = browse.query.trim().toLowerCase();
    return LOOM_CURATED_APPS.filter((app) => {
      if (appScope === "connected") {
        const server = mcpByEndpoint.get(normalizeEndpoint(app.endpoint));
        if (!server || mcpServerConnection(server) !== "connected") return false;
      }
      if (appCategory !== "all" && app.category !== appCategory) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.categoryLabel.toLowerCase().includes(q) ||
        app.endpoint.toLowerCase().includes(q)
      );
    });
  }, [appScope, appCategory, browse.query, mcpByEndpoint]);

  const connectorPlugins = useMemo(
    () =>
      browse.plugins.filter(
        (entry) => entry.hasConnector && !curatedAppNames.has(entry.displayName.toLowerCase()),
      ),
    [browse.plugins, curatedAppNames],
  );

  const installedPluginSources = useMemo(
    () => new Set(pluginInstalls.map((row) => row.source)),
    [pluginInstalls],
  );

  const filteredConnectorPlugins = useMemo(
    () =>
      browse.pluginMatches.filter((entry) => {
        if (!entry.hasConnector || curatedAppNames.has(entry.displayName.toLowerCase())) {
          return false;
        }
        if (appScope === "connected" && !installedPluginSources.has(entry.installedSource)) {
          return false;
        }
        return true;
      }),
    [browse.pluginMatches, curatedAppNames, appScope, installedPluginSources],
  );

  const installedSkillPacks = useMemo(
    () => pluginInstalls.filter((row) => installedPluginParts(row.config).includes("skills")),
    [pluginInstalls],
  );

  const filteredCuratedSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return officialSkills.filter((skill) => {
      if (skillCategory !== "all" && skill.category !== skillCategory) return false;
      if (!q) return true;
      return (
        skill.title.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.categoryLabel.toLowerCase().includes(q) ||
        skill.compatLabel.toLowerCase().includes(q) ||
        skill.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [officialSkills, skillCategory, skillQuery]);

  const curatedSkillSlugs = useMemo(
    () => new Set(officialSkills.map((skill) => skill.slug)),
    [officialSkills],
  );

  const myCreatedSkillsAll = useMemo(
    () => userSkills.filter((skill) => !curatedSkillSlugs.has(skill.name)),
    [userSkills, curatedSkillSlugs],
  );

  const filteredMyCreatedSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return myCreatedSkillsAll.filter((skill) => {
      if (!q) return true;
      return skill.name.toLowerCase().includes(q) || skill.description.toLowerCase().includes(q);
    });
  }, [myCreatedSkillsAll, skillQuery]);

  const installedOfficialSkillsAll = useMemo(
    () =>
      officialSkills.filter((skill) => {
        const installed = userSkills.some((s) => s.name === skill.slug);
        if (!installed) return false;
        if (availableBots.length === 0) return true;
        return availableBots.some((bot) => !(disabledByBot[bot.id] ?? []).includes(skill.slug));
      }),
    [officialSkills, userSkills, availableBots, disabledByBot],
  );

  const filteredInstalledOfficialSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return installedOfficialSkillsAll.filter((skill) => {
      if (!q) return true;
      return (
        skill.title.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.categoryLabel.toLowerCase().includes(q) ||
        skill.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [installedOfficialSkillsAll, skillQuery]);

  const filteredInstalledSkillPacks = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return installedSkillPacks.filter((install) => {
      if (!q) return true;
      const sel = installedSelection(install);
      return (
        sel.name.toLowerCase().includes(q) ||
        (sel.description ?? "").toLowerCase().includes(q) ||
        install.source.toLowerCase().includes(q)
      );
    });
  }, [installedSkillPacks, skillQuery, browse.catalogEntries]);

  const myInstalledTotalCount = installedOfficialSkillsAll.length + installedSkillPacks.length;
  const myTotalSkillsCount = myCreatedSkillsAll.length + myInstalledTotalCount;

  const enabledSkillsCount =
    userSkills.filter((skill) =>
      availableBots.length === 0 ? true : enabledBotIdsForSkill(skill.name).length > 0,
    ).length + installedSkillPacks.length;

  const filteredCuratedAssistants = useMemo(() => {
    const q = assistantQuery.trim().toLowerCase();
    return LOOM_CURATED_ASSISTANTS.filter((assistant) => {
      if (assistantFilter === "verified" && !assistant.verified) return false;
      if (assistantFilter === "public" && !assistant.public) return false;
      if (assistantRole !== "all" && assistant.role !== assistantRole) return false;
      if (!q) return true;
      return (
        assistant.name.toLowerCase().includes(q) ||
        assistant.summary.toLowerCase().includes(q) ||
        assistant.handle.toLowerCase().includes(q) ||
        assistant.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [assistantFilter, assistantRole, assistantQuery]);

  const filteredTemplates = useMemo(() => {
    if (assistantFilter === "public") return [];
    if (assistantRole !== "all" && assistantRole !== "research" && assistantRole !== "planning") {
      return [];
    }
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
  }, [templates, assistantFilter, assistantRole, assistantQuery, copyTemplate]);

  const activeWorkspaceBotsCount = useMemo(
    () => availableBots.filter((b) => !b.archivedAt).length,
    [availableBots],
  );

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
  const totalSkillsCount = officialSkills.length;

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
    const existing = availableBots.find((b) => b.name === assistant.name && !b.archivedAt);
    if (existing) {
      onOpenBot(existing);
      return;
    }
    setCreatingAssistantId(assistant.id);
    setTemplateError(null);
    const assignedColor = randomAvatarSpec.curatedColorById.get(assistant.id);
    try {
      const bot = await rpc.bots.create({
        name: assistant.name,
        description: assistant.summary,
        instructions: assistant.instructions,
        ...(assignedColor ? { color: assignedColor } : {}),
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

  function isSkillEnabled(skillSlug: string): boolean {
    const installed = userSkills.some((s) => s.name === skillSlug);
    if (!installed) return false;
    if (availableBots.length === 0) return true;
    return enabledBotIdsForSkill(skillSlug).length > 0;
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

  async function resolveCuratedSkillContent(skill: LoomCuratedSkill): Promise<string> {
    if (!skill.contentUrl || typeof fetch !== "function") return skill.content;
    try {
      const resp = await fetch(skill.contentUrl, {
        cache: "no-store",
        credentials: "include",
      });
      if (!resp.ok) return skill.content;
      const text = await resp.text();
      return text.trim().length > 0 ? text : skill.content;
    } catch {
      return skill.content;
    }
  }

  async function handleUseCuratedSkill(
    skill: LoomCuratedSkill,
    options?: { installed?: boolean; prompt?: string },
  ) {
    if (!onUseSkill) return;
    const content = await resolveCuratedSkillContent(skill);
    onUseSkill({
      name: skill.slug,
      title: skill.title,
      description: skill.description,
      content,
      categoryLabel: skill.categoryLabel,
      spec: skill.spec,
      installed: options?.installed ?? isSkillEnabled(skill.slug),
      prompt: options?.prompt,
    });
  }

  async function handleInstallCuratedSkill(skill: LoomCuratedSkill) {
    const existing = userSkills.find((s) => s.name === skill.slug);
    const enabled = isSkillEnabled(skill.slug);

    if (enabled) {
      if (availableBots.length > 0) {
        openAssignSkillDialog({
          skillName: skill.slug,
          skillTitle: skill.title,
          description: skill.description,
        });
        return;
      }
      if (existing) {
        setInstallingSkillId(skill.id);
        setSkillActionError(null);
        try {
          await rpc.agentSkills.remove({ skillId: existing.id });
          await queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() });
        } catch (err) {
          setSkillActionError(errorText(err, t`Could not disable skill`));
        } finally {
          setInstallingSkillId(null);
        }
      }
      return;
    }

    if (availableBots.length > 0) {
      setSkillActionError(null);
      setSkillAssignDialog({
        mode: "install",
        skill,
        alreadyExists: Boolean(existing),
        selectedBotIds: availableBots.map((bot) => bot.id),
      });
      return;
    }

    setInstallingSkillId(skill.id);
    setSkillActionError(null);
    try {
      const content = await resolveCuratedSkillContent(skill);
      await rpc.agentSkills.create({ content });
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
    if (dialog.mode === "install" && dialog.selectedBotIds.length === 0) {
      setSkillAssignDialog(null);
      return;
    }
    setSavingSkillAssign(true);
    setSkillActionError(null);
    const skillName = dialog.mode === "install" ? dialog.skill.slug : dialog.skillName;
    if (dialog.mode === "install") {
      setInstallingSkillId(dialog.skill.id);
    }
    try {
      if (dialog.mode === "install" && !dialog.alreadyExists) {
        const content = await resolveCuratedSkillContent(dialog.skill);
        await rpc.agentSkills.create({ content });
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

  async function handleUninstallOfficialSkill(skill: LoomCuratedSkill) {
    setDeletingSkillId(skill.id);
    setSkillActionError(null);
    try {
      if (availableBots.length > 0) {
        const nextDisabledByBot = await assignLoomSkillToBots({
          skillName: skill.slug,
          enabledBotIds: [],
          allBotIds: availableBots.map((bot) => bot.id),
        });
        queryClient.setQueryData(["loom", "bot-skills"], nextDisabledByBot);
        await queryClient.invalidateQueries({ queryKey: ["loom", "bot-skills"] });
      } else {
        const existing = userSkills.find((s) => s.name === skill.slug);
        if (existing) {
          await rpc.agentSkills.remove({ skillId: existing.id });
          await queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() });
        }
      }
    } catch (err) {
      setSkillActionError(errorText(err, t`Could not remove skill`));
    } finally {
      setDeletingSkillId(null);
    }
  }

  async function handleDeletePersonalSkill(skill: { id: string; name: string }) {
    setDeletingSkillId(skill.id);
    setSkillActionError(null);
    try {
      await rpc.agentSkills.remove({ skillId: skill.id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() }),
        queryClient.invalidateQueries({ queryKey: ["loom", "bot-skills"] }),
      ]);
      setConfirmDeleteSkillId(null);
    } catch (err) {
      setSkillActionError(errorText(err, t`Could not delete skill`));
    } finally {
      setDeletingSkillId(null);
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
    const server = mcpByEndpoint.get(normalizeEndpoint(app.endpoint));
    const serverStatus = server ? mcpServerConnection(server) : null;
    const connected = serverStatus === "connected";
    const pendingAuth = Boolean(server && !connected);
    const busy = connectingAppId === app.id;
    const host = extractEndpointHost(app.endpoint);

    return (
      <article
        key={app.id}
        data-testid={`curated-app-${app.id}`}
        className={`flex h-full flex-col gap-3.5 rounded-2xl border bg-card p-4 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all duration-150 hover:shadow-[0_12px_28px_rgba(20,21,24,0.07)] dark:shadow-none ${
          connected
            ? "border-primary/25 hover:border-primary/40"
            : "border-border/65 hover:border-border"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <AppNativeLogo name={app.name} logo={app.logo} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                  {app.name}
                </h3>
                <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  MCP
                </span>
              </div>
              <span className="text-[12px] text-muted-foreground">{app.categoryLabel}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConnectCuratedApp(app)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
              connected
                ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                : pendingAuth
                  ? "border border-amber-500/40 bg-amber-500/10 text-foreground hover:bg-amber-500/20"
                  : "bg-primary text-primary-foreground shadow-2xs hover:opacity-90 dark:shadow-none"
            }`}
          >
            {busy ? (
              <Spinner className="size-3.5" />
            ) : connected ? (
              <Check className="size-3.5" />
            ) : pendingAuth ? (
              <span className="size-1.5 rounded-full bg-amber-500" />
            ) : (
              <Plus className="size-3.5" />
            )}
            <span>{busy ? "连接中…" : connected ? "已连接" : pendingAuth ? "去授权" : "连接"}</span>
          </button>
        </div>

        <p className="line-clamp-2 flex-1 text-[12px] leading-[18px] text-muted-foreground">
          {app.description}
        </p>

        <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-3">
          <span className="truncate font-mono text-[11.5px] text-muted-foreground">{host}</span>
          <span className="shrink-0 text-[11.5px] font-medium text-muted-foreground">
            {app.auth === "oauth" ? "OAuth 授权" : "免密直连"}
          </span>
        </div>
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
                      <Icon className="size-4 shrink-0" />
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
              {/* TAB 1: APPS — Ethereal Mist 应用与 MCP 连接 */}
              {activeTab === "apps" ? (
                <section
                  role="tabpanel"
                  aria-label="应用与 MCP 连接"
                  className="flex flex-col gap-6"
                >
                  {/* Hero Header & Connection Scope Switcher */}
                  <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-[22px] leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                          应用与 MCP 连接
                        </h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                          <span>已连接</span>
                          <span className="font-medium text-foreground">{connectedAppsCount}</span>
                          <span>个</span>
                        </span>
                      </div>
                      <p className="text-[14px] leading-[21px] text-muted-foreground">
                        为你的设计数字员工接入外部工具与 MCP
                        服务，让画布直接读取设计稿、文档与项目进度。
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                      <div
                        role="tablist"
                        aria-label="连接状态筛选"
                        className="inline-flex items-center rounded-full border border-border/70 bg-card p-1 shadow-2xs dark:shadow-none"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={appScope === "all"}
                          onClick={() => setAppScope("all")}
                          className={`rounded-full px-3.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                            appScope === "all"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          全部
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={appScope === "connected"}
                          onClick={() => setAppScope("connected")}
                          className={`rounded-full px-3.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                            appScope === "connected"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          已连接
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenCustomMcp(true)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12px] font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        <span>添加自定义 MCP</span>
                      </button>
                    </div>
                  </header>

                  {/* Search & Category Filter Bar */}
                  <div className="flex flex-col gap-3">
                    <div className="relative flex w-full items-center rounded-full border border-border/80 bg-card px-4 py-2.5 shadow-2xs transition-colors duration-120 focus-within:border-foreground dark:shadow-none">
                      <Search
                        className="mr-2.5 size-[18px] shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={browse.query}
                        onChange={(event) => browse.setQuery(event.target.value)}
                        aria-label={t`Search apps`}
                        placeholder="搜索应用名称、MCP 服务地址或能力（如：Figma、Notion、Linear、GitHub）…"
                        className="w-full border-0 bg-transparent p-0 text-[14px] leading-[21px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                      />
                    </div>

                    <fieldset
                      className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                      aria-label="按应用分类筛选"
                    >
                      <button
                        type="button"
                        onClick={() => setAppCategory("all")}
                        className={`rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                          appCategory === "all"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {`全部 ${totalAppsCount}`}
                      </button>
                      {LOOM_CURATED_APP_CATEGORIES.map((cat) => {
                        const count = LOOM_CURATED_APPS.filter((a) => a.category === cat.id).length;
                        const active = appCategory === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setAppCategory(active ? "all" : cat.id)}
                            className={`rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {`${cat.label} ${count}`}
                          </button>
                        );
                      })}
                      {connectorPlugins.length > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setAppCategory(appCategory === "extensions" ? "all" : "extensions")
                          }
                          className={`rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                            appCategory === "extensions"
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {`扩展插件 ${connectorPlugins.length}`}
                        </button>
                      ) : null}
                    </fieldset>
                  </div>

                  {appActionMessage ? (
                    appActionMessage.kind === "error" ? (
                      <FailureStateCard
                        variant="bar"
                        error={appActionMessage.text}
                        reason={humanizeUiError(appActionMessage.text)}
                      />
                    ) : (
                      <div className="rounded-2xl border border-border/60 bg-card px-4 py-2.5 text-[13px] text-foreground">
                        {appActionMessage.text}
                      </div>
                    )
                  ) : null}

                  {catalogError || loadError ? (
                    <div className="rounded-2xl border border-border/50 bg-card/70 px-4 py-2 text-[13px] text-muted-foreground">
                      {catalogError ?? loadError}
                    </div>
                  ) : null}

                  {/* Active & Pending Configured MCP Channels Strip */}
                  {appCategory === "all" && !browse.searching && mcpServers.length > 0 ? (
                    <section aria-label="当前已配置连接" className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[14px] font-semibold text-foreground">已配置通道</h3>
                          <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                            {mcpServers.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenCustomMcp(false)}
                          className="text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          管理全部通道
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {mcpServers.map((server) => {
                          const ok = mcpServerConnection(server) === "connected";
                          const matchedCurated = curatedAppByEndpoint.get(
                            normalizeEndpoint(server.endpoint),
                          );
                          return (
                            <article
                              key={server.id}
                              className="flex items-center justify-between gap-4 rounded-2xl border border-border/70 bg-card px-4 py-3.5 shadow-2xs dark:shadow-none"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                {matchedCurated ? (
                                  <AppNativeLogo
                                    name={matchedCurated.name}
                                    logo={matchedCurated.logo}
                                    size="sm"
                                  />
                                ) : (
                                  <PluginLogo
                                    name={server.name}
                                    site={server.endpoint ?? null}
                                    defer
                                  />
                                )}
                                <div className="flex min-w-0 flex-col">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-[14px] font-semibold text-foreground">
                                      {server.name}
                                    </span>
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 bg-background px-2 py-0.5 text-[11.5px] font-medium text-foreground">
                                      <span
                                        className={`size-1.5 rounded-full ${
                                          ok ? "bg-emerald-500" : "bg-amber-500"
                                        }`}
                                        aria-hidden="true"
                                      />
                                      <span>{ok ? "运行中" : "待授权"}</span>
                                    </span>
                                  </div>
                                  <span className="truncate font-mono text-[12px] text-muted-foreground">
                                    {server.transport === "stdio"
                                      ? (server.command ?? "stdio")
                                      : (server.endpoint ?? "MCP")}
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  matchedCurated && !ok
                                    ? void handleConnectCuratedApp(matchedCurated)
                                    : onOpenCustomMcp()
                                }
                                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                                  ok
                                    ? "border border-border/70 bg-background text-foreground hover:bg-secondary"
                                    : "bg-primary text-primary-foreground hover:opacity-90"
                                }`}
                              >
                                {ok ? "配置" : "完成授权"}
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {/* Main 3-Column Connector Directory Grid */}
                  {filteredCuratedApps.length > 0 ? (
                    <section aria-label="可接入应用与 MCP 列表" className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold text-foreground">
                          {appScope === "connected" ? "已连接应用" : "全部连接器"}
                        </h3>
                        <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                          {filteredCuratedApps.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {filteredCuratedApps.map(renderCuratedAppCard)}
                      </div>
                    </section>
                  ) : null}

                  {/* Extra Managed Catalog Apps (if configured) */}
                  {extraCatalogItems.length > 0 && appScope === "all" ? (
                    <section className="flex flex-col gap-3">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-[14px] font-semibold text-foreground">更多托管集成</h3>
                        <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                          {extraCatalogItems.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {extraCatalogItems.map((item) => {
                          const key = catalogItemKey(item);
                          const connected = itemConnected(item);
                          const connecting = pending === key;
                          return (
                            <article
                              key={key}
                              className={`flex h-full flex-col gap-3.5 rounded-2xl border bg-card p-4 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all duration-150 hover:shadow-[0_12px_28px_rgba(20,21,24,0.07)] dark:shadow-none ${
                                connected
                                  ? "border-primary/25 hover:border-primary/40"
                                  : "border-border/65 hover:border-border"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <button
                                  type="button"
                                  onClick={() => openApp(item)}
                                  className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
                                >
                                  <PluginLogo name={item.name} logo={item.logo} site={null} defer />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-[14px] font-semibold text-foreground">
                                        {item.name}
                                      </span>
                                      <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                        OAuth
                                      </span>
                                    </div>
                                    <span className="text-[12px] text-muted-foreground">
                                      托管应用
                                    </span>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  disabled={connecting}
                                  onClick={() =>
                                    connected || organizationName
                                      ? openApp(item)
                                      : void connect(item)
                                  }
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                                    connected
                                      ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                                      : "bg-primary text-primary-foreground shadow-2xs hover:opacity-90 dark:shadow-none"
                                  }`}
                                >
                                  {connecting ? (
                                    <Spinner className="size-3.5" />
                                  ) : connected ? (
                                    <Check className="size-3.5" />
                                  ) : (
                                    <Plus className="size-3.5" />
                                  )}
                                  <span>
                                    {connecting ? "连接中…" : connected ? "已连接" : "连接"}
                                  </span>
                                </button>
                              </div>
                              {item.description ? (
                                <p className="line-clamp-2 flex-1 text-[12px] leading-[18px] text-muted-foreground">
                                  {item.description}
                                </p>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {/* Connector Plugins from Marketplace Registries */}
                  {(appCategory === "all" || appCategory === "extensions") &&
                  filteredConnectorPlugins.length > 0 ? (
                    <section className="flex flex-col gap-3">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-[14px] font-semibold text-foreground">
                          扩展连接器插件
                        </h3>
                        <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                          {filteredConnectorPlugins.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {filteredConnectorPlugins.map((entry) => {
                          const installed = pluginInstalls.some(
                            (row) => row.source === entry.installedSource,
                          );
                          return (
                            <article
                              key={entry.installedSource}
                              className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-4 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all duration-150 hover:border-border hover:shadow-[0_12px_28px_rgba(20,21,24,0.07)] dark:shadow-none"
                            >
                              <div className="flex items-start justify-between gap-3">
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
                                    <span className="block truncate text-[14px] font-semibold text-foreground">
                                      {entry.displayName}
                                    </span>
                                    <span className="font-mono text-[11.5px] text-muted-foreground">
                                      {entry.registry}
                                    </span>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openPlugin(pluginSelection(entry), "apps")}
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                                    installed
                                      ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                                      : "bg-primary text-primary-foreground shadow-2xs hover:opacity-90 dark:shadow-none"
                                  }`}
                                >
                                  {installed ? (
                                    <Check className="size-3.5" />
                                  ) : (
                                    <Plus className="size-3.5" />
                                  )}
                                  <span>{installed ? "已连接" : "连接"}</span>
                                </button>
                              </div>
                              {entry.description ? (
                                <p className="line-clamp-2 flex-1 text-[12px] leading-[18px] text-muted-foreground">
                                  {entry.description}
                                </p>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {!loading &&
                  filteredCuratedApps.length === 0 &&
                  filteredConnectorPlugins.length === 0 &&
                  (appScope === "connected" || extraCatalogItems.length === 0) ? (
                    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card/85 p-12 text-center">
                      <Search className="size-7 text-muted-foreground/70" />
                      <p className="text-[14px] font-semibold text-foreground">
                        {appScope === "connected"
                          ? "当前还没有已连接的应用"
                          : "没有找到匹配的应用或 MCP 服务"}
                      </p>
                      <p className="text-[12px] text-muted-foreground">
                        {appScope === "connected"
                          ? "切回「全部」挑选常用工具一键连接，或点击右上角添加自定义 MCP。"
                          : "试试切换分类筛选或换个关键词，也可以点击右上角「添加自定义 MCP」接入私有服务。"}
                      </p>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* TAB 2: ASSISTANTS — 设计数字员工 */}
              {activeTab === "assistants" ? (
                <section
                  role="tabpanel"
                  aria-label="设计数字员工"
                  className="mx-auto flex w-full max-w-[1040px] flex-col gap-6"
                >
                  {/* Hero Header, Scope Switcher & New Employee CTA */}
                  <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="text-[22px] leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                          设计数字员工
                        </h2>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-0.5 text-[12px] text-muted-foreground">
                          <span>已入驻工作台</span>
                          <span className="font-mono font-medium tabular-nums text-foreground">
                            {activeWorkspaceBotsCount} 位
                          </span>
                        </span>
                      </div>
                      <p className="text-[14px] leading-[21px] text-muted-foreground">
                        具备独立审美规范、技能组合与项目记忆的 AI 设计搭档，一键雇佣入驻你的工作台。
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                      <div
                        role="tablist"
                        aria-label="来源筛选"
                        className="inline-flex items-center rounded-full border border-border/70 bg-card p-1 shadow-2xs dark:shadow-none"
                      >
                        {(
                          [
                            { id: "all", label: "全部" },
                            { id: "verified", label: "官方严选", verifiedIcon: true },
                            { id: "public", label: "团队共享" },
                          ] as const
                        ).map((item) => {
                          const active = assistantFilter === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setAssistantFilter(item.id)}
                              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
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

                      {onCreateBot ? (
                        <button
                          type="button"
                          data-testid="marketplace-create-bot"
                          onClick={onCreateBot}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-2 text-[12px] font-medium whitespace-nowrap text-foreground shadow-2xs transition-colors duration-120 hover:bg-secondary dark:shadow-none"
                        >
                          <UserPlus className="size-4" aria-hidden="true" />
                          <span>新建员工</span>
                        </button>
                      ) : null}
                    </div>
                  </header>

                  {/* Search & Role Category Bar */}
                  <div className="flex flex-col gap-3">
                    <div className="relative flex w-full items-center rounded-full border border-border/80 bg-card px-4 py-2.5 shadow-2xs transition-colors duration-120 focus-within:border-foreground dark:shadow-none">
                      <Search
                        className="mr-2.5 size-[18px] shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={assistantQuery}
                        onChange={(event) => setAssistantQuery(event.target.value)}
                        aria-label="搜索数字员工"
                        placeholder="搜索数字员工名称、擅长领域或技能（如：品牌色板、分镜、原型）…"
                        className="w-full border-0 bg-transparent p-0 text-[14px] leading-[21px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                      />
                    </div>

                    <fieldset
                      className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                      aria-label="按设计职能筛选"
                    >
                      <button
                        type="button"
                        onClick={() => setAssistantRole("all")}
                        className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                          assistantRole === "all"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        全部职能
                      </button>
                      {LOOM_CURATED_ASSISTANT_ROLES.map((roleOpt) => {
                        const active = assistantRole === roleOpt.id;
                        return (
                          <button
                            key={roleOpt.id}
                            type="button"
                            onClick={() => setAssistantRole(active ? "all" : roleOpt.id)}
                            className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {roleOpt.label}
                          </button>
                        );
                      })}
                    </fieldset>
                  </div>

                  <InlineFieldError
                    message={templateError ? humanizeUiError(templateError) : null}
                  />

                  {/* Digital Employee 2-Column Grid */}
                  {filteredCuratedAssistants.length > 0 || filteredTemplates.length > 0 ? (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {filteredCuratedAssistants.map((assistant) => {
                        const matchedBot = availableBots.find(
                          (b) => b.name === assistant.name && !b.archivedAt,
                        );
                        const installed = Boolean(matchedBot);
                        const busy = creatingAssistantId === assistant.id;
                        const avatarColor =
                          matchedBot?.color ||
                          randomAvatarSpec.curatedColorById.get(assistant.id) ||
                          "";
                        const avatarIdentity = matchedBot?.id || `curated-${assistant.id}`;
                        return (
                          <article
                            key={assistant.id}
                            data-testid={`curated-assistant-${assistant.id}`}
                            className="group flex h-full flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card p-5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all duration-150 hover:border-border hover:shadow-[0_10px_28px_rgba(20,21,24,0.07)] dark:shadow-none"
                          >
                            <div className="flex flex-col gap-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="relative flex size-12 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/70">
                                    <BotAvatar
                                      color={avatarColor}
                                      avatarSet={matchedBot?.avatarSet}
                                      identity={avatarIdentity}
                                      size={42}
                                    />
                                    <span
                                      className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card"
                                      title="在线就绪"
                                    />
                                  </div>
                                  <div className="flex min-w-0 flex-col">
                                    <div className="flex items-center gap-1.5">
                                      <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                        {assistant.name}
                                      </h3>
                                      {assistant.verified ? (
                                        <BadgeCheck
                                          className="size-[15px] shrink-0 text-muted-foreground"
                                          aria-label="官方严选"
                                        />
                                      ) : null}
                                    </div>
                                    <span className="font-mono text-[12px] leading-[18px] text-muted-foreground">
                                      {assistant.handle}
                                    </span>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAddCuratedAssistant(assistant)}
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
                                    installed
                                      ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                                      : "bg-primary text-primary-foreground shadow-2xs hover:opacity-90 dark:shadow-none"
                                  }`}
                                >
                                  {busy ? (
                                    <Spinner className="size-3.5" />
                                  ) : installed ? (
                                    <Check className="size-3.5" />
                                  ) : (
                                    <Plus className="size-3.5" />
                                  )}
                                  <span>{busy ? "入驻中…" : installed ? "已入驻" : "雇佣"}</span>
                                </button>
                              </div>

                              <p className="line-clamp-2 text-[12.5px] leading-[19px] text-muted-foreground">
                                {assistant.summary}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                              {assistant.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-background px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground dark:bg-secondary/60"
                                >
                                  {tag}
                                </span>
                              ))}
                              <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                                {assistant.skillsCount} skills
                              </span>
                            </div>
                          </article>
                        );
                      })}

                      {filteredTemplates.map((template, index) => {
                        const { name, summary } = copyTemplate(template);
                        const matchedBot = template.botId
                          ? availableBots.find((b) => b.id === template.botId && !b.archivedAt)
                          : undefined;
                        const avatarColor =
                          matchedBot?.color ||
                          buildRandomBotAvatarValue(
                            randomAvatarSpec.shuffledColors,
                            `template-${template.id}`,
                            LOOM_CURATED_ASSISTANTS.length + index,
                          );
                        const avatarIdentity = matchedBot?.id || `template-${template.id}`;
                        return (
                          <article
                            key={template.id}
                            data-testid="marketplace-assistant-card"
                            className="group flex h-full flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card p-5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all duration-150 hover:border-border hover:shadow-[0_10px_28px_rgba(20,21,24,0.07)] dark:shadow-none"
                          >
                            <div className="flex flex-col gap-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="relative flex size-12 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/70">
                                    <BotAvatar
                                      color={avatarColor}
                                      avatarSet={matchedBot?.avatarSet}
                                      identity={avatarIdentity}
                                      size={42}
                                    />
                                    <span
                                      className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card"
                                      title="在线就绪"
                                    />
                                  </div>
                                  <div className="flex min-w-0 flex-col">
                                    <div className="flex items-center gap-1.5">
                                      <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                        {name}
                                      </h3>
                                      <BadgeCheck
                                        className="size-[15px] shrink-0 text-muted-foreground"
                                        aria-label="官方严选"
                                      />
                                    </div>
                                    <span className="font-mono text-[12px] leading-[18px] text-muted-foreground">
                                      @studio/{template.id}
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

                              <p className="line-clamp-2 text-[12.5px] leading-[19px] text-muted-foreground">
                                {summary}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                              <span className="rounded-full bg-background px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground dark:bg-secondary/60">
                                官方模板
                              </span>
                              <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                                {template.skills.length} skills
                              </span>
                              {template.routines.length > 0 ? (
                                <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                                  {template.routines.length} routines
                                </span>
                              ) : null}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-border bg-card/80 px-6 py-12 text-center text-[13px] text-muted-foreground">
                      没有找到匹配的数字员工，试试换个关键词或切换职能筛选。
                    </div>
                  )}
                </section>
              ) : null}

              {/* TAB 3: SKILLS — Official & Mine Visual Skill Gallery */}
              {activeTab === "skills" ? (
                <section role="tabpanel" aria-label="设计技能" className="flex flex-col gap-6">
                  {/* Hero Header & Top 2-Tab Scope Switcher (官方 / 我的) */}
                  <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-[22px] leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                          设计技能
                        </h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                          <span>已装</span>
                          <span className="font-medium text-foreground">{enabledSkillsCount}</span>
                          <span>个</span>
                        </span>
                      </div>
                      <p className="text-[14px] leading-[21px] text-muted-foreground">
                        {skillScope === "official"
                          ? "为你的 AI 设计搭档装配可视化创作能力，点击任意技能卡片即可预览真实成片效果。"
                          : "管理你通过 AI 创建的个人技能，以及从官方市场已装配到助手的技能。"}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                      <div
                        role="tablist"
                        aria-label="技能范围切换"
                        className="inline-flex items-center rounded-full border border-border/70 bg-card p-1 shadow-2xs dark:shadow-none"
                      >
                        <button
                          type="button"
                          role="tab"
                          data-testid="skills-scope-official"
                          aria-selected={skillScope === "official"}
                          onClick={() => {
                            setSkillScope("official");
                            setConfirmDeleteSkillId(null);
                          }}
                          className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                            skillScope === "official"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <BadgeCheck className="size-3.5" />
                          <span>官方</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          data-testid="skills-scope-mine"
                          aria-selected={skillScope === "mine"}
                          onClick={() => {
                            setSkillScope("mine");
                            setConfirmDeleteSkillId(null);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                            skillScope === "mine"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <span>我的</span>
                          {myTotalSkillsCount > 0 ? (
                            <span
                              className={`rounded-full px-1.5 font-mono text-[11px] tabular-nums ${
                                skillScope === "mine"
                                  ? "bg-primary-foreground/20 text-primary-foreground"
                                  : "bg-secondary text-muted-foreground"
                              }`}
                            >
                              {myTotalSkillsCount}
                            </span>
                          ) : null}
                        </button>
                      </div>

                      {onCreateSkillWithAi ? (
                        <button
                          type="button"
                          data-testid="marketplace-create-skill"
                          onClick={onCreateSkillWithAi}
                          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12px] font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          <span>创建技能</span>
                        </button>
                      ) : null}
                    </div>
                  </header>

                  {/* Search & Sub-Tab Filter Bar */}
                  <div className="flex flex-col gap-3">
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
                      className="flex flex-wrap items-center gap-2.5"
                    >
                      <div className="relative flex min-w-60 flex-1 items-center rounded-full border border-border/80 bg-card px-4 py-2.5 shadow-2xs transition-colors duration-120 focus-within:border-foreground dark:shadow-none">
                        <Search
                          className="mr-2.5 size-[18px] shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={skillQuery}
                          onChange={(event) => setSkillQuery(event.target.value)}
                          aria-label={t`Search skills or paste GitHub link`}
                          placeholder={
                            skillScope === "official"
                              ? "搜索官方技能名称、产出类型或视觉风格（如：PPT、3D 渲染、落地页），或粘贴 GitHub 链接…"
                              : "快速筛选我创建的个人技能或已装技能…"
                          }
                          className="w-full border-0 bg-transparent p-0 text-[14px] leading-[21px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                        />
                      </div>
                      {canImportGithubSkill ? (
                        <Button type="submit" variant="secondary" className="shrink-0 rounded-full">
                          预览 GitHub 技能包
                        </Button>
                      ) : null}
                    </form>

                    {skillScope === "official" ? (
                      <fieldset
                        className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                        aria-label="按创作能力筛选"
                      >
                        <button
                          type="button"
                          onClick={() => setSkillCategory("all")}
                          className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                            skillCategory === "all"
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          全部技能
                        </button>
                        {LOOM_CURATED_SKILL_CATEGORIES.map((cat) => {
                          const active = skillCategory === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setSkillCategory(active ? "all" : cat.id)}
                              className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                                active
                                  ? "bg-primary text-primary-foreground"
                                  : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {cat.label}
                            </button>
                          );
                        })}
                      </fieldset>
                    ) : (
                      <div
                        role="tablist"
                        aria-label="我的技能分类"
                        className="flex flex-wrap items-center gap-2"
                      >
                        <button
                          type="button"
                          role="tab"
                          data-testid="mine-skills-tab-created"
                          aria-selected={mineSkillTab === "created"}
                          onClick={() => {
                            setMineSkillTab("created");
                            setConfirmDeleteSkillId(null);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                            mineSkillTab === "created"
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <span>我创建的</span>
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              mineSkillTab === "created"
                                ? "text-primary-foreground/80"
                                : "text-muted-foreground"
                            }`}
                          >
                            {myCreatedSkillsAll.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          data-testid="mine-skills-tab-installed"
                          aria-selected={mineSkillTab === "installed"}
                          onClick={() => {
                            setMineSkillTab("installed");
                            setConfirmDeleteSkillId(null);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors duration-120 ${
                            mineSkillTab === "installed"
                              ? "bg-primary text-primary-foreground"
                              : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <span>已装</span>
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              mineSkillTab === "installed"
                                ? "text-primary-foreground/80"
                                : "text-muted-foreground"
                            }`}
                          >
                            {myInstalledTotalCount}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  <InlineFieldError
                    message={skillActionError ? humanizeUiError(skillActionError) : null}
                  />

                  {/* OFFICIAL SKILLS GALLERY */}
                  {skillScope === "official" ? (
                    <>
                      {filteredCuratedSkills.length > 0 ? (
                        <section
                          aria-label="官方设计技能列表"
                          className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 lg:grid-cols-3"
                        >
                          {filteredCuratedSkills.map((skill) => {
                            const enabled = isSkillEnabled(skill.slug);
                            const busy = installingSkillId === skill.id;
                            const enabledCount = enabled
                              ? enabledBotIdsForSkill(skill.slug).length
                              : 0;
                            return (
                              <article
                                key={skill.id}
                                data-testid={`curated-skill-${skill.id}`}
                                className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-shadow duration-150 hover:shadow-[0_12px_30px_rgba(20,21,24,0.08)] dark:shadow-none"
                              >
                                <button
                                  type="button"
                                  aria-label={`预览 ${skill.title} 效果`}
                                  onClick={() => setPreviewSkill(skill)}
                                  className="group relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl border border-border/45 bg-background text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30"
                                >
                                  {skill.previewKind === "motion-curve" ? (
                                    <MotionCurveVisualizer compact />
                                  ) : skill.previewImage ? (
                                    <img
                                      src={skill.previewImage}
                                      alt={`${skill.title} 效果预览`}
                                      loading="lazy"
                                      decoding="async"
                                      className="h-full w-full object-cover transition-transform duration-240 ease-out group-hover:scale-105"
                                    />
                                  ) : (
                                    <SkillPreviewPlaceholder skill={skill} compact />
                                  )}
                                  <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-[11.5px] font-medium text-foreground backdrop-blur-xs">
                                    {skill.categoryLabel}
                                  </span>
                                  <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-primary/90 px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity duration-120 group-hover:opacity-100">
                                    <Eye
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>预览效果</span>
                                  </span>
                                </button>

                                <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                      {skill.title}
                                    </h3>
                                    {skill.verified ? (
                                      <BadgeCheck
                                        className="size-[15px] shrink-0 text-muted-foreground"
                                        aria-label="官方严选"
                                      />
                                    ) : null}
                                  </div>
                                  <p className="line-clamp-2 text-[12px] leading-[18px] text-muted-foreground">
                                    {skill.description}
                                  </p>
                                </div>

                                <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                                  <span className="truncate text-[12px] font-medium text-muted-foreground">
                                    {enabled && availableBots.length > 0
                                      ? `${enabledCount}/${availableBots.length} 助手`
                                      : skill.compatLabel}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <button
                                      type="button"
                                      data-testid="skill-enable-btn"
                                      disabled={busy}
                                      onClick={() => void handleInstallCuratedSkill(skill)}
                                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
                                        enabled
                                          ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                                          : "border border-border bg-card text-foreground hover:bg-secondary"
                                      }`}
                                    >
                                      {busy ? (
                                        <Spinner className="size-3.5" />
                                      ) : enabled ? (
                                        <Check className="size-3.5" />
                                      ) : (
                                        <Plus className="size-3.5" />
                                      )}
                                      <span>{busy ? "处理中…" : enabled ? "已装" : "安装"}</span>
                                    </button>
                                    {onUseSkill ? (
                                      <button
                                        type="button"
                                        data-testid="skill-use-btn"
                                        onClick={() =>
                                          void handleUseCuratedSkill(skill, { installed: enabled })
                                        }
                                        className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                      >
                                        <span>去使用</span>
                                        <ArrowUpRight
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              </article>
                            );
                          })}
                        </section>
                      ) : (
                        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card/85 p-12 text-center">
                          <Search className="size-7 text-muted-foreground/70" />
                          <p className="text-[14px] font-semibold text-foreground">
                            没有找到匹配的官方技能
                          </p>
                          <p className="text-[12px] text-muted-foreground">
                            试试切换分类筛选或搜索关键词，如 PPT、3D、落地页、分镜。
                          </p>
                        </div>
                      )}
                    </>
                  ) : mineSkillTab === "created" ? (
                    /* MY CREATED PERSONAL SKILLS */
                    filteredMyCreatedSkills.length > 0 ? (
                      <section
                        aria-label="我创建的个人技能列表"
                        className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 lg:grid-cols-3"
                      >
                        {filteredMyCreatedSkills.map((skill) => {
                          const enabled = isSkillEnabled(skill.name);
                          const enabledCount = enabled
                            ? enabledBotIdsForSkill(skill.name).length
                            : 0;
                          const deleting = deletingSkillId === skill.id;
                          const confirming = confirmDeleteSkillId === skill.id;
                          return (
                            <article
                              key={skill.id}
                              data-testid={`user-skill-${skill.name}`}
                              className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-shadow duration-150 hover:shadow-[0_12px_30px_rgba(20,21,24,0.08)] dark:shadow-none"
                            >
                              <div className="relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-border/45 bg-muted/40 bg-[radial-gradient(color-mix(in_srgb,var(--muted-foreground)_22%,transparent)_1px,transparent_1px)] bg-[length:16px_16px] p-5 text-center">
                                <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-[11.5px] font-medium text-foreground backdrop-blur-xs">
                                  我创建的
                                </span>
                                <span className="flex size-10 items-center justify-center rounded-2xl border border-border/60 bg-card text-foreground shadow-2xs">
                                  <Wand2 className="size-4.5" />
                                </span>
                                <span className="max-w-full truncate font-mono text-[11.5px] text-muted-foreground">
                                  /{skill.name}
                                </span>
                              </div>

                              <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                                <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                  {skill.name}
                                </h3>
                                <p className="line-clamp-2 text-[12px] leading-[18px] text-muted-foreground">
                                  {skill.description}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                                {availableBots.length > 0 ? (
                                  <button
                                    type="button"
                                    data-testid="skill-enable-btn"
                                    onClick={() =>
                                      openAssignSkillDialog({
                                        skillName: skill.name,
                                        skillTitle: skill.name,
                                        description: skill.description,
                                      })
                                    }
                                    className="truncate text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                                  >
                                    {enabled
                                      ? `${enabledCount}/${availableBots.length} 助手`
                                      : "未分配助手"}
                                  </button>
                                ) : (
                                  <span className="truncate text-[12px] font-medium text-muted-foreground">
                                    个人技能
                                  </span>
                                )}
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {onEditSkillWithAi ? (
                                    <button
                                      type="button"
                                      data-testid="skill-ai-edit-btn"
                                      onClick={() =>
                                        onEditSkillWithAi({
                                          name: skill.name,
                                          description: skill.description,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1.5 text-[12px] font-medium text-foreground transition-colors duration-120 hover:bg-secondary"
                                    >
                                      <Sparkles className="size-3.5" />
                                      <span>AI 修改</span>
                                    </button>
                                  ) : null}
                                  {onUseSkill ? (
                                    <button
                                      type="button"
                                      data-testid="skill-use-btn"
                                      onClick={() =>
                                        onUseSkill({
                                          name: skill.name,
                                          title: skill.name,
                                          description: skill.description,
                                          installed: true,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                    >
                                      <span>去使用</span>
                                      <ArrowUpRight
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                    </button>
                                  ) : null}
                                  {confirming ? (
                                    <button
                                      type="button"
                                      data-testid="skill-confirm-delete-btn"
                                      disabled={deleting}
                                      onClick={() => void handleDeletePersonalSkill(skill)}
                                      className="inline-flex items-center gap-1 rounded-full bg-destructive px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
                                    >
                                      {deleting ? <Spinner className="size-3" /> : null}
                                      <span>确认删除</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      data-testid="skill-delete-btn"
                                      aria-label={`删除 ${skill.name}`}
                                      title="永久删除个人技能"
                                      disabled={deleting}
                                      onClick={() => setConfirmDeleteSkillId(skill.id)}
                                      className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </section>
                    ) : (
                      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card/85 p-12 text-center">
                        <span className="flex size-11 items-center justify-center rounded-2xl bg-secondary text-foreground">
                          <Wand2 className="size-5" />
                        </span>
                        <div className="flex flex-col gap-1">
                          <p className="text-[14px] font-semibold text-foreground">
                            {skillQuery.trim() ? "没有找到匹配的个人技能" : "还没有自己创建的技能"}
                          </p>
                          <p className="text-[12px] text-muted-foreground">
                            {skillQuery.trim()
                              ? "换个关键词试试，或清空搜索查看全部个人技能。"
                              : "点下方按钮直接进入助手对话，告诉 AI 你想沉淀的工作流即可自动写入技能库。"}
                          </p>
                        </div>
                        {!skillQuery.trim() && onCreateSkillWithAi ? (
                          <button
                            type="button"
                            onClick={onCreateSkillWithAi}
                            className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12px] font-medium text-primary-foreground shadow-2xs transition-opacity hover:opacity-90"
                          >
                            <Plus className="size-4" />
                            <span>用 AI 创建第一个技能</span>
                          </button>
                        ) : null}
                      </div>
                    )
                  ) : /* MY INSTALLED OFFICIAL & REGISTRY SKILLS */
                  filteredInstalledOfficialSkills.length > 0 ||
                    filteredInstalledSkillPacks.length > 0 ? (
                    <section
                      aria-label="已装技能列表"
                      className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 lg:grid-cols-3"
                    >
                      {filteredInstalledOfficialSkills.map((skill) => {
                        const enabledCount = enabledBotIdsForSkill(skill.slug).length;
                        const removing = deletingSkillId === skill.id;
                        return (
                          <article
                            key={skill.id}
                            data-testid={`installed-official-skill-${skill.id}`}
                            className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-shadow duration-150 hover:shadow-[0_12px_30px_rgba(20,21,24,0.08)] dark:shadow-none"
                          >
                            <button
                              type="button"
                              aria-label={`预览 ${skill.title} 效果`}
                              onClick={() => setPreviewSkill(skill)}
                              className="group relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl border border-border/45 bg-background text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30"
                            >
                              {skill.previewKind === "motion-curve" || !skill.previewImage ? (
                                <MotionCurveVisualizer compact />
                              ) : (
                                <img
                                  src={skill.previewImage}
                                  alt={`${skill.title} 效果预览`}
                                  loading="lazy"
                                  decoding="async"
                                  className="h-full w-full object-cover transition-transform duration-240 ease-out group-hover:scale-105"
                                />
                              )}
                              <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-[11.5px] font-medium text-foreground backdrop-blur-xs">
                                {skill.categoryLabel}
                              </span>
                              <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-primary/90 px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity duration-120 group-hover:opacity-100">
                                <Eye className="size-3.5" aria-hidden="true" />
                                <span>预览效果</span>
                              </span>
                            </button>

                            <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                              <div className="flex items-center gap-1.5">
                                <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                  {skill.title}
                                </h3>
                                {skill.verified ? (
                                  <BadgeCheck
                                    className="size-[15px] shrink-0 text-muted-foreground"
                                    aria-label="官方严选"
                                  />
                                ) : null}
                              </div>
                              <p className="line-clamp-2 text-[12px] leading-[18px] text-muted-foreground">
                                {skill.description}
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                              <span className="truncate text-[12px] font-medium text-muted-foreground">
                                {availableBots.length > 0
                                  ? `${enabledCount}/${availableBots.length} 助手`
                                  : "全空间已装"}
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {availableBots.length > 0 ? (
                                  <button
                                    type="button"
                                    data-testid="skill-assign-btn"
                                    onClick={() =>
                                      openAssignSkillDialog({
                                        skillName: skill.slug,
                                        skillTitle: skill.title,
                                        description: skill.description,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary px-2.5 py-1.5 text-[12px] font-medium text-foreground transition-colors duration-120 hover:bg-accent"
                                  >
                                    <Check className="size-3.5" />
                                    <span>已装</span>
                                  </button>
                                ) : null}
                                {onUseSkill ? (
                                  <button
                                    type="button"
                                    data-testid="skill-use-btn"
                                    onClick={() =>
                                      void handleUseCuratedSkill(skill, { installed: true })
                                    }
                                    className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                  >
                                    <span>去使用</span>
                                    <ArrowUpRight
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  data-testid="skill-uninstall-btn"
                                  aria-label={`移除 ${skill.title}`}
                                  title="从全部助手移除（保留官方技能）"
                                  disabled={removing}
                                  onClick={() => void handleUninstallOfficialSkill(skill)}
                                  className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                                >
                                  {removing ? (
                                    <Spinner className="size-3.5" />
                                  ) : (
                                    <Trash2 className="size-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}

                      {filteredInstalledSkillPacks.map((install) => {
                        const sel = installedSelection(install);
                        return (
                          <article
                            key={install.id}
                            className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-shadow duration-150 hover:shadow-[0_12px_30px_rgba(20,21,24,0.08)] dark:shadow-none"
                          >
                            <button
                              type="button"
                              onClick={() => openPlugin(sel, "skills")}
                              className="relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-border/45 bg-muted/40 p-5 text-center"
                            >
                              <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-[11.5px] font-medium text-foreground backdrop-blur-xs">
                                扩展技能包
                              </span>
                              <PluginLogo name={sel.name} logo={sel.logo} site={sel.site} defer />
                            </button>
                            <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                              <h3 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                {sel.name}
                              </h3>
                              <p className="line-clamp-2 text-[12px] leading-[18px] text-muted-foreground">
                                {sel.description || install.source}
                              </p>
                            </div>
                            <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                              <span className="truncate font-mono text-[11.5px] text-muted-foreground">
                                {install.source}
                              </span>
                              <button
                                type="button"
                                onClick={() => openPlugin(sel, "skills")}
                                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-accent"
                              >
                                <span>管理</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </section>
                  ) : (
                    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card/85 p-12 text-center">
                      <span className="flex size-11 items-center justify-center rounded-2xl bg-secondary text-foreground">
                        <BadgeCheck className="size-5" />
                      </span>
                      <div className="flex flex-col gap-1">
                        <p className="text-[14px] font-semibold text-foreground">
                          {skillQuery.trim() ? "没有找到匹配的已装技能" : "还没有已装的官方技能"}
                        </p>
                        <p className="text-[12px] text-muted-foreground">
                          {skillQuery.trim()
                            ? "换个关键词试试，或清空搜索查看全部已装技能。"
                            : "去官方技能市场挑选喜欢的视觉能力并启用，就会汇总到这里方便统一管理。"}
                        </p>
                      </div>
                      {!skillQuery.trim() ? (
                        <button
                          type="button"
                          onClick={() => setSkillScope("official")}
                          className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-[12px] font-medium text-primary-foreground shadow-2xs transition-opacity hover:opacity-90"
                        >
                          <span>去官方技能市场挑选</span>
                        </button>
                      ) : null}
                    </div>
                  )}
                </section>
              ) : null}
            </>
          )}
        </div>
      </main>

      <LoomSkillPreviewModal
        skill={previewSkill}
        installed={previewSkill ? isSkillEnabled(previewSkill.slug) : false}
        busy={previewSkill ? installingSkillId === previewSkill.id : false}
        onClose={() => setPreviewSkill(null)}
        onToggleEnable={(skill) => void handleInstallCuratedSkill(skill)}
        onTryOnCanvas={
          onUseSkill
            ? ({ skill, prompt }) =>
                void handleUseCuratedSkill(skill, {
                  installed: isSkillEnabled(skill.slug),
                  prompt,
                })
            : undefined
        }
      />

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
                {skillAssignDialog.mode === "install" ? "安装技能并选择助手" : "调整适用助手"}
              </h3>
              <p className="text-body-sm text-muted-foreground">
                技能「
                <span className="font-medium text-foreground">
                  {skillAssignDialog.mode === "install"
                    ? skillAssignDialog.skill.title
                    : skillAssignDialog.skillTitle}
                </span>
                」将对所选助手生效；全部取消勾选并保存后将从已装列表移除。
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
                disabled={
                  savingSkillAssign ||
                  (skillAssignDialog.mode === "install" &&
                    skillAssignDialog.selectedBotIds.length === 0)
                }
                onClick={() => void handleConfirmSkillAssign()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-label font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] transition-opacity hover:opacity-90 disabled:opacity-60 dark:shadow-none"
              >
                {savingSkillAssign ? <Spinner className="size-3.5" /> : null}
                <span>
                  {skillAssignDialog.mode === "install"
                    ? "确认安装"
                    : skillAssignDialog.selectedBotIds.length === 0
                      ? "移除安装"
                      : "保存分配"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
