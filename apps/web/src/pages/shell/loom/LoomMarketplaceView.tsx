import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotTemplateListing,
  CapabilityInstall,
  ConnectionCatalogItem,
  PluginMarketplaceEntry,
} from "@designpod/contracts";
import { BOT_COLOR_LIST, mcpServerConnection } from "@designpod/contracts";
import type { connectedAppMarks } from "@designpod/core";
import {
  CROODLES_TOP_COLORS,
  buildSkillMd,
  catalogItemKey,
  connectionSharingOrganization,
  croodlesSpecFromIdentity,
  customMcpServerInput,
  encodeCroodlesAvatarValue,
  installedPluginParts,
  installedPluginSelection,
  managedAppFor,
  organizationOfSpace,
  parseSkillMd,
} from "@designpod/core";
import {
  BotAvatar,
  Button,
  Checkbox,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  ListSearchInput,
  Spinner,
} from "@designpod/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBotTemplateCopy } from "../../../components/bot-templates/bot-template-copy";
import { useConfirm } from "../../../components/ConfirmDialog";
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
import type { LoomAppCliStatus } from "../../../lib/loom/loom-api-client";
import {
  assignLoomSkillToBots,
  fetchAssistantsCatalog,
  fetchCuratedAppsCatalog,
  fetchOfficialSkillsCatalog,
  getLoomBotSkills,
  DESIGNPOD_APP_CLIS_QUERY_KEY,
  loomAppClisApi,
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
  DESIGNPOD_CURATED_APP_CATEGORIES,
  DESIGNPOD_CURATED_APPS,
  DESIGNPOD_CURATED_ASSISTANT_ROLES,
  DESIGNPOD_CURATED_ASSISTANTS,
  DESIGNPOD_CURATED_SKILL_CATEGORIES,
  DESIGNPOD_CURATED_SKILLS,
  mapCuratedAppEntriesToLoomApps,
} from "../../../lib/loom/loom-marketplace-catalog";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { useBoundSpaceId, useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { useOrganizations } from "../../../lib/spaces/organizations";
import { useEventListener } from "../../../lib/use-event-listener";
import { ConnectorDetail } from "../../plugins/connector-detail";
import { useCatalogBrowse } from "../../plugins/use-catalog-browse";
import { usePluginConnections } from "../../plugins/use-plugin-connections";
import { ShellTopBarSlot, useShellTopBar } from "../shell-topbar-context";
import { LoomAppConnectModal } from "./LoomAppConnectModal";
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
      className={`${box} grid shrink-0 place-items-center border border-border/60 bg-secondary text-body font-semibold text-foreground`}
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
      <span>{open.pending ? t`Adding…` : installed ? t`Added` : t`Hire`}</span>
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
  const { t, i18n } = useLingui();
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
  const [tokenModalApp, setTokenModalApp] = useState<LoomCuratedApp | null>(null);
  const [waitingCliAppId, setWaitingCliAppId] = useState<string | null>(null);
  const [appActionMessage, setAppActionMessage] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const [assistantFilter, setAssistantFilter] = useState<SourceFilter>("all");
  const [assistantRole, setAssistantRole] = useState<AssistantRoleFilter>("all");
  const [assistantQuery, setAssistantQuery] = useState("");
  const [creatingAssistantId, setCreatingAssistantId] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  // Assign randomized Croodles BotAvatar palette once per mount so every
  // built-in or remotely added CDN assistant gets a distinct Loom Croodles avatar.
  const shuffledAvatarColors = useMemo(
    () => shuffleCopy([...CROODLES_TOP_COLORS, "#FF5EB1", "#1CC3B0"]),
    [],
  );

  const [skillScope, setSkillScope] = useState<SkillScopeTab>("official");
  const [mineSkillTab, setMineSkillTab] = useState<MineSkillSubTab>("created");
  const [skillCategory, setSkillCategory] = useState<SkillCategoryFilter>("all");
  const [skillQuery, setSkillQuery] = useState("");
  const [previewSkill, setPreviewSkill] = useState<LoomCuratedSkill | null>(null);
  const [installingSkillId, setInstallingSkillId] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);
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

  const appClisQuery = useQuery({
    queryKey: DESIGNPOD_APP_CLIS_QUERY_KEY,
    queryFn: () => loomAppClisApi.listStatus(),
    staleTime: 15_000,
  });
  const appCliById = useMemo(() => {
    const map = new Map<string, LoomAppCliStatus>();
    for (const item of appClisQuery.data ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [appClisQuery.data]);

  useEventListener(window, "focus", () => {
    if (!waitingCliAppId) return;
    void loomAppClisApi.listStatus({ refresh: true }).then((items) => {
      queryClient.setQueryData(DESIGNPOD_APP_CLIS_QUERY_KEY, items);
      const matched = items.find((item) => item.id === waitingCliAppId);
      if (matched?.authenticated) {
        setWaitingCliAppId(null);
        setAppActionMessage({
          kind: "info",
          text: matched.accountLabel
            ? t`${matched.name} connected (${matched.accountLabel}).`
            : t`${matched.name} connected to workspace.`,
        });
      }
    });
  });

  const officialSkillsQuery = useQuery({
    queryKey: ["loom", "official-skills", "catalog"],
    queryFn: () => fetchOfficialSkillsCatalog(),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const officialSkills =
    officialSkillsQuery.data && officialSkillsQuery.data.items.length > 0
      ? officialSkillsQuery.data.items
      : DESIGNPOD_CURATED_SKILLS;

  const curatedAppsQuery = useQuery({
    queryKey: ["loom", "curated-apps", "catalog", i18n.locale],
    queryFn: () => fetchCuratedAppsCatalog(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const curatedApps = useMemo(
    () =>
      curatedAppsQuery.data && curatedAppsQuery.data.items.length > 0
        ? mapCuratedAppEntriesToLoomApps(curatedAppsQuery.data.items, { useEntryText: true })
        : DESIGNPOD_CURATED_APPS,
    [curatedAppsQuery.data, i18n.locale],
  );

  const assistantsQuery = useQuery({
    queryKey: ["loom", "assistants", "catalog", i18n.locale],
    queryFn: () => fetchAssistantsCatalog(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const curatedAssistants =
    assistantsQuery.data && assistantsQuery.data.items.length > 0
      ? assistantsQuery.data.items
      : DESIGNPOD_CURATED_ASSISTANTS;

  const curatedColorById = useMemo(() => {
    const map = new Map<string, string>();
    curatedAssistants.forEach((assistant, idx) => {
      map.set(
        assistant.id,
        buildRandomBotAvatarValue(shuffledAvatarColors, `curated-${assistant.id}`, idx),
      );
    });
    return map;
  }, [curatedAssistants, shuffledAvatarColors]);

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

  const mainScrollRef = useRef<HTMLElement>(null);
  const savedListScrollTopRef = useRef(0);
  const prevDetailOpenRef = useRef(false);
  const isDetailOpen = Boolean(plugin || detailItem);

  useLayoutEffect(() => {
    const wasOpen = prevDetailOpenRef.current;
    prevDetailOpenRef.current = isDetailOpen;
    const scroller = mainScrollRef.current;
    if (!scroller) return;

    if (!wasOpen && isDetailOpen) {
      scroller.scrollTop = 0;
      return undefined;
    }

    if (wasOpen && !isDetailOpen) {
      const targetTop = savedListScrollTopRef.current;
      const applyScroll = () => {
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTop = targetTop;
        }
      };
      applyScroll();
      const rafId = window.requestAnimationFrame(applyScroll);
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [isDetailOpen]);

  useEffect(() => {
    savedListScrollTopRef.current = 0;
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  const curatedAppNames = useMemo(() => {
    const names = new Set<string>();
    for (const app of curatedApps) {
      names.add(app.rawName.toLowerCase());
      names.add(app.name.toLowerCase());
      if (app.nameZh) names.add(app.nameZh.toLowerCase());
    }
    return names;
  }, [curatedApps]);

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
    for (const app of curatedApps) {
      const key = normalizeEndpoint(app.endpoint);
      if (key) map.set(key, app);
    }
    return map;
  }, [curatedApps]);

  const isCuratedAppConnected = (app: LoomCuratedApp): boolean => {
    if (app.connectMode === "local_cli") {
      const cliStatus = app.cliAppId ? appCliById.get(app.cliAppId) : undefined;
      if (cliStatus?.authenticated) return true;
      return mcpServers.some(
        (server) =>
          server.slug.toLowerCase() === app.id.toLowerCase() &&
          mcpServerConnection(server) === "connected",
      );
    }
    const server = mcpByEndpoint.get(normalizeEndpoint(app.endpoint));
    return Boolean(server && mcpServerConnection(server) === "connected");
  };

  const connectedAppsCount = useMemo(() => {
    const connectedMcp = mcpServers.filter((s) => mcpServerConnection(s) === "connected").length;
    const connectedClis = [...appCliById.values()].filter((item) => item.authenticated).length;
    const connectedManaged = catalog.filter(
      (item) => itemConnected(item) && !curatedAppNames.has(item.name.toLowerCase()),
    ).length;
    return connectedMcp + connectedClis + connectedManaged;
  }, [mcpServers, appCliById, catalog, itemConnected, curatedAppNames]);

  const filteredCuratedApps = useMemo(() => {
    const q = browse.query.trim().toLowerCase();
    return curatedApps.filter((app) => {
      if (appScope === "connected" && !isCuratedAppConnected(app)) return false;
      if (appCategory !== "all" && app.category !== appCategory) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.rawName.toLowerCase().includes(q) ||
        (app.nameZh ? app.nameZh.toLowerCase().includes(q) : false) ||
        app.id.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.categoryLabel.toLowerCase().includes(q) ||
        app.endpoint.toLowerCase().includes(q) ||
        app.aliases.some(
          (alias) => alias.toLowerCase().includes(q) || q.includes(alias.toLowerCase()),
        ) ||
        app.domains.some(
          (domain) => domain.toLowerCase().includes(q) || q.includes(domain.toLowerCase()),
        )
      );
    });
  }, [
    curatedApps,
    appScope,
    appCategory,
    browse.query,
    mcpByEndpoint,
    mcpServers,
    appCliById,
    i18n.locale,
  ]);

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
    return curatedAssistants.filter((assistant) => {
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
  }, [curatedAssistants, assistantFilter, assistantRole, assistantQuery]);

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
    curatedApps.length + extraCatalogItems.length + connectorPlugins.length;
  const totalAssistantsCount = curatedAssistants.length + templates.length;
  const totalSkillsCount = officialSkills.length;

  async function handleConnectCuratedApp(app: LoomCuratedApp) {
    if (
      app.connectMode === "remote_mcp_token" ||
      (app.connectMode === "local_cli" && app.auth === "token")
    ) {
      setAppActionMessage(null);
      setTokenModalApp(app);
      return;
    }

    if (app.connectMode === "local_cli" && app.cliAppId) {
      const cliId = app.cliAppId;
      const currentCli = appCliById.get(cliId);
      setConnectingAppId(app.id);
      setAppActionMessage(null);
      try {
        if (currentCli?.authenticated) {
          await loomAppClisApi.disconnect(cliId);
          setAppActionMessage({
            kind: "info",
            text: t`Disconnected ${app.name}.`,
          });
        } else if (app.auth === "none") {
          await loomAppClisApi.install(cliId);
          setAppActionMessage({
            kind: "info",
            text: t`${app.name} installed and ready.`,
          });
        } else {
          const res = await loomAppClisApi.login(cliId);
          if (res.status.authenticated) {
            setAppActionMessage({
              kind: "info",
              text: res.status.accountLabel
                ? t`${app.name} connected (${res.status.accountLabel}).`
                : t`${app.name} connected to workspace.`,
            });
          } else {
            if (res.authUrl) {
              window.open(res.authUrl, "odb-cli-login", "popup,width=560,height=720");
            }
            setWaitingCliAppId(cliId);
            setAppActionMessage({
              kind: "info",
              text: t`Complete ${app.name} sign-in in your browser, then return here.`,
            });
          }
        }
        await queryClient.invalidateQueries({ queryKey: DESIGNPOD_APP_CLIS_QUERY_KEY });
      } catch (err) {
        setAppActionMessage({
          kind: "error",
          text: errorText(err, t`Could not connect ${app.name}`),
        });
      } finally {
        setConnectingAppId(null);
      }
      return;
    }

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
    const assignedColor = curatedColorById.get(assistant.id);
    try {
      const bot = await rpc.bots.create({
        name: assistant.name,
        description: assistant.summary,
        instructions: assistant.instructions,
        ...(assignedColor ? { color: assignedColor } : {}),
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

  async function installCuratedSkill(skill: LoomCuratedSkill) {
    const content = await resolveCuratedSkillContent(skill);
    const parsed = parseSkillMd(content);
    // Assignment and installed-state checks both use the marketplace slug.
    await rpc.agentSkills.create({
      content: "error" in parsed ? content : buildSkillMd({ ...parsed, name: skill.slug }),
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
      await installCuratedSkill(skill);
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
        await installCuratedSkill(dialog.skill);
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

  const { confirm, dialog: confirmDialog } = useConfirm();

  async function handleUninstallOfficialSkill(skill: LoomCuratedSkill) {
    const ok = await confirm({
      title: t`Remove skill "${skill.title}"?`,
      description: t`This will disable the skill for all assigned assistants (the official skill remains available to reinstall anytime).`,
      confirmLabel: t`Remove`,
    });
    if (!ok) return;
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
    const ok = await confirm({
      title: t`Delete personal skill "${skill.name}"?`,
      description: t`This will permanently delete the personal skill and remove it from all assigned assistants. This cannot be undone.`,
      confirmLabel: t`Delete`,
    });
    if (!ok) return;
    setDeletingSkillId(skill.id);
    setSkillActionError(null);
    try {
      await rpc.agentSkills.remove({ skillId: skill.id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() }),
        queryClient.invalidateQueries({ queryKey: ["loom", "bot-skills"] }),
      ]);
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
    const isCli = app.connectMode === "local_cli";
    const cliStatus = isCli && app.cliAppId ? appCliById.get(app.cliAppId) : undefined;
    const server = !isCli ? mcpByEndpoint.get(normalizeEndpoint(app.endpoint)) : undefined;
    const serverStatus = server ? mcpServerConnection(server) : null;
    const connected = isCli ? isCuratedAppConnected(app) : serverStatus === "connected";
    const pendingAuth = Boolean(!isCli && server && !connected);
    const busy = connectingAppId === app.id;
    const host = app.endpoint
      ? extractEndpointHost(app.endpoint)
      : (cliStatus?.accountLabel ?? app.domains[0] ?? extractEndpointHost(app.homepage));
    const protocolBadge = isCli ? "CLI" : "MCP";
    const authBadge =
      app.auth === "oauth"
        ? t`OAuth`
        : app.auth === "token"
          ? t`Token`
          : app.auth === "cli"
            ? app.cliAppId === "google-workspace"
              ? t`Sign in`
              : t`QR Sign-in`
            : t`Direct`;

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
                <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                  {app.name}
                </h3>
                <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-caption text-muted-foreground">
                  {protocolBadge}
                </span>
              </div>
              <span className="text-label text-muted-foreground">{app.categoryLabel}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConnectCuratedApp(app)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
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
            <span>
              {busy
                ? t`Connecting…`
                : connected
                  ? t`Connected`
                  : pendingAuth
                    ? t`Authorize`
                    : t`Connect`}
            </span>
          </button>
        </div>

        <p className="line-clamp-2 flex-1 text-label leading-[18px] text-muted-foreground">
          {app.description}
        </p>

        <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-3">
          <span className="truncate font-mono text-label text-muted-foreground">{host}</span>
          <span className="shrink-0 text-label font-medium text-muted-foreground">{authBadge}</span>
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
            <span className="shrink-0 text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
              {t`Marketplace`}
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
              <h1 className="text-heading3 font-semibold text-foreground">{t`Marketplace`}</h1>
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
      <main
        ref={mainScrollRef}
        onScroll={(e) => {
          if (!isDetailOpen) {
            savedListScrollTopRef.current = e.currentTarget.scrollTop;
          }
        }}
        className="rk-scroll relative z-10 min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6 pb-12 sm:px-8"
      >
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
                {t`Back to Marketplace`}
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
          ) : null}

          <div
            className={isDetailOpen ? "hidden" : "flex flex-col gap-6"}
            aria-hidden={isDetailOpen ? true : undefined}
          >
            {/* TAB 1: APPS */}
            {activeTab === "apps" ? (
              <section
                role="tabpanel"
                aria-label={t`Apps & MCP Connections`}
                className="flex flex-col gap-6"
              >
                {/* Hero Header & Connection Scope Switcher */}
                <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-heading2 leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                        {t`Apps & MCP Connections`}
                      </h2>
                      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                        <span>{t`Connected`}</span>
                        <span className="font-medium text-foreground">{connectedAppsCount}</span>
                      </span>
                    </div>
                    <p className="text-body leading-[21px] text-muted-foreground">
                      {t`Connect external tools and MCP services so your design assistants can read design files, docs, and project status directly from the canvas.`}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    <div
                      role="tablist"
                      aria-label={t`Connection status filter`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={appScope === "all"}
                        onClick={() => setAppScope("all")}
                        className={`rounded-full px-3.5 py-1 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                          appScope === "all"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`All`}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={appScope === "connected"}
                        onClick={() => setAppScope("connected")}
                        className={`rounded-full px-3.5 py-1 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                          appScope === "connected"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`Connected`}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenCustomMcp(true)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{t`Add Custom MCP`}</span>
                    </button>
                  </div>
                </header>

                {/* Search & Category Filter Bar */}
                <div className="flex flex-col gap-3">
                  <ListSearchInput
                    query={browse.query}
                    setQuery={browse.setQuery}
                    label={t`Search apps`}
                    placeholder={t`Search app names, MCP endpoints, or capabilities (e.g. Figma, Notion, Linear, GitHub)…`}
                    shape="pill"
                    size="lg"
                    surface="card"
                  />

                  <fieldset
                    className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                    aria-label={t`Filter by app category`}
                  >
                    <button
                      type="button"
                      onClick={() => setAppCategory("all")}
                      className={`rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                        appCategory === "all"
                          ? "bg-primary text-primary-foreground"
                          : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t`All ${totalAppsCount}`}
                    </button>
                    {DESIGNPOD_CURATED_APP_CATEGORIES.map((cat) => {
                      const count = curatedApps.filter((a) => a.category === cat.id).length;
                      const active = appCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setAppCategory(active ? "all" : cat.id)}
                          className={`rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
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
                        className={`rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                          appCategory === "extensions"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`Extensions ${connectorPlugins.length}`}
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
                    <div className="rounded-2xl border border-border/60 bg-card px-4 py-2.5 text-body-sm text-foreground">
                      {appActionMessage.text}
                    </div>
                  )
                ) : null}

                {catalogError || loadError ? (
                  <div className="rounded-2xl border border-border/50 bg-card/70 px-4 py-2 text-body-sm text-muted-foreground">
                    {catalogError ?? loadError}
                  </div>
                ) : null}

                {/* Active & Pending Configured MCP Channels Strip */}
                {appCategory === "all" && !browse.searching && mcpServers.length > 0 ? (
                  <section aria-label={t`Configured connections`} className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <h3 className="text-body font-semibold text-foreground">{t`Configured Channels`}</h3>
                        <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                          {mcpServers.length}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenCustomMcp(false)}
                        className="text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t`Manage all channels`}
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
                                  <span className="truncate text-body font-semibold text-foreground">
                                    {server.name}
                                  </span>
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 bg-background px-2 py-0.5 text-label font-medium text-foreground">
                                    <span
                                      className={`size-1.5 rounded-full ${
                                        ok ? "bg-emerald-500" : "bg-amber-500"
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span>{ok ? t`Active` : t`Needs Auth`}</span>
                                  </span>
                                </div>
                                <span className="truncate font-mono text-label text-muted-foreground">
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
                              className={`shrink-0 rounded-full px-3.5 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                                ok
                                  ? "border border-border/70 bg-background text-foreground hover:bg-secondary"
                                  : "bg-primary text-primary-foreground hover:opacity-90"
                              }`}
                            >
                              {ok ? t`Configure` : t`Authorize`}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {/* Main 3-Column Connector Directory Grid */}
                {filteredCuratedApps.length > 0 ? (
                  <section
                    aria-label={t`Available apps and MCP services`}
                    className="flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-body font-semibold text-foreground">
                        {appScope === "connected" ? t`Connected Apps` : t`All Connectors`}
                      </h3>
                      <span className="font-mono text-label text-muted-foreground tabular-nums">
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
                      <h3 className="text-body font-semibold text-foreground">{t`More Managed Integrations`}</h3>
                      <span className="font-mono text-label text-muted-foreground tabular-nums">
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
                                    <span className="truncate text-body font-semibold text-foreground">
                                      {item.name}
                                    </span>
                                    <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-caption text-muted-foreground">
                                      OAuth
                                    </span>
                                  </div>
                                  <span className="text-label text-muted-foreground">{t`Managed App`}</span>
                                </div>
                              </button>
                              <button
                                type="button"
                                disabled={connecting}
                                onClick={() =>
                                  connected || organizationName ? openApp(item) : void connect(item)
                                }
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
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
                                  {connecting
                                    ? t`Connecting…`
                                    : connected
                                      ? t`Connected`
                                      : t`Connect`}
                                </span>
                              </button>
                            </div>
                            {item.description ? (
                              <p className="line-clamp-2 flex-1 text-label leading-[18px] text-muted-foreground">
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
                      <h3 className="text-body font-semibold text-foreground">{t`Extension Connector Plugins`}</h3>
                      <span className="font-mono text-label text-muted-foreground tabular-nums">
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
                                  <span className="block truncate text-body font-semibold text-foreground">
                                    {entry.displayName}
                                  </span>
                                  <span className="font-mono text-label text-muted-foreground">
                                    {entry.registry}
                                  </span>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPlugin(pluginSelection(entry), "apps")}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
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
                                <span>{installed ? t`Connected` : t`Connect`}</span>
                              </button>
                            </div>
                            {entry.description ? (
                              <p className="line-clamp-2 flex-1 text-label leading-[18px] text-muted-foreground">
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
                  <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <Search className="size-5" strokeWidth={1.75} />
                    </span>
                    <p className="text-body font-semibold text-foreground">
                      {appScope === "connected"
                        ? t`No connected apps yet`
                        : t`No matching apps or MCP services`}
                    </p>
                    <p className="max-w-sm text-body-sm text-muted-foreground">
                      {appScope === "connected"
                        ? t`Switch back to "All" to connect tools in one click, or click "Add Custom MCP" above.`
                        : t`Try switching category filters or keywords, or click "Add Custom MCP" above to connect a private service.`}
                    </p>
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* TAB 2: ASSISTANTS */}
            {activeTab === "assistants" ? (
              <section
                role="tabpanel"
                aria-label={t`Design Assistants`}
                className="mx-auto flex w-full max-w-[1040px] flex-col gap-6"
              >
                {/* Hero Header, Scope Switcher & New Employee CTA */}
                <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-heading2 leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                        {t`Design Assistants`}
                      </h2>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-0.5 text-label text-muted-foreground">
                        <span>{t`Active in workspace`}</span>
                        <span className="font-mono font-medium tabular-nums text-foreground">
                          {activeWorkspaceBotsCount}
                        </span>
                      </span>
                    </div>
                    <p className="text-body leading-[21px] text-muted-foreground">
                      {t`AI design partners with dedicated aesthetic standards, skill sets, and project memory — add them to your workspace in one click.`}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    <div
                      role="tablist"
                      aria-label={t`Source filter`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
                    >
                      {(
                        [
                          { id: "all", label: t`All` },
                          { id: "verified", label: t`Official`, verifiedIcon: true },
                          { id: "public", label: t`Team Shared` },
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
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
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
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-2 text-label font-medium whitespace-nowrap text-foreground shadow-2xs transition-colors duration-120 hover:bg-secondary dark:shadow-none"
                      >
                        <UserPlus className="size-4" aria-hidden="true" />
                        <span>{t`New Assistant`}</span>
                      </button>
                    ) : null}
                  </div>
                </header>

                {/* Search & Role Category Bar */}
                <div className="flex flex-col gap-3">
                  <ListSearchInput
                    query={assistantQuery}
                    setQuery={setAssistantQuery}
                    label={t`Search assistants`}
                    placeholder={t`Search assistant names, specialties, or skills (e.g. brand palette, storyboard, prototype)…`}
                    shape="pill"
                    size="lg"
                    surface="card"
                  />

                  <fieldset
                    className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                    aria-label={t`Filter by design role`}
                  >
                    <button
                      type="button"
                      onClick={() => setAssistantRole("all")}
                      className={`rounded-full px-3 py-1.5 text-label font-medium transition-colors duration-120 ${
                        assistantRole === "all"
                          ? "bg-primary text-primary-foreground"
                          : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t`All Roles`}
                    </button>
                    {DESIGNPOD_CURATED_ASSISTANT_ROLES.map((roleOpt) => {
                      const active = assistantRole === roleOpt.id;
                      return (
                        <button
                          key={roleOpt.id}
                          type="button"
                          onClick={() => setAssistantRole(active ? "all" : roleOpt.id)}
                          className={`rounded-full px-3 py-1.5 text-label font-medium transition-colors duration-120 ${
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

                <InlineFieldError message={templateError ? humanizeUiError(templateError) : null} />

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
                        matchedBot?.color || curatedColorById.get(assistant.id) || "";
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
                                    title={t`Ready`}
                                  />
                                </div>
                                <div className="flex min-w-0 flex-col">
                                  <div className="flex items-center gap-1.5">
                                    <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                      {assistant.name}
                                    </h3>
                                    {assistant.verified ? (
                                      <BadgeCheck
                                        className="size-[15px] shrink-0 text-muted-foreground"
                                        aria-label={t`Official`}
                                      />
                                    ) : null}
                                  </div>
                                  <span className="font-mono text-label leading-[18px] text-muted-foreground">
                                    {assistant.handle}
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAddCuratedAssistant(assistant)}
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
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
                                <span>{busy ? t`Adding…` : installed ? t`Added` : t`Hire`}</span>
                              </button>
                            </div>

                            <p className="line-clamp-2 text-body-sm leading-[19px] text-muted-foreground">
                              {assistant.summary}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                            {assistant.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-full bg-background px-2.5 py-0.5 text-label font-medium text-muted-foreground dark:bg-secondary/60"
                              >
                                {tag}
                              </span>
                            ))}
                            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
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
                          shuffledAvatarColors,
                          `template-${template.id}`,
                          curatedAssistants.length + index,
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
                                    title={t`Ready`}
                                  />
                                </div>
                                <div className="flex min-w-0 flex-col">
                                  <div className="flex items-center gap-1.5">
                                    <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                      {name}
                                    </h3>
                                    <BadgeCheck
                                      className="size-[15px] shrink-0 text-muted-foreground"
                                      aria-label={t`Official`}
                                    />
                                  </div>
                                  <span className="font-mono text-label leading-[18px] text-muted-foreground">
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

                            <p className="line-clamp-2 text-body-sm leading-[19px] text-muted-foreground">
                              {summary}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                            <span className="rounded-full bg-background px-2.5 py-0.5 text-label font-medium text-muted-foreground dark:bg-secondary/60">
                              {t`Official Template`}
                            </span>
                            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                              {template.skills.length} skills
                            </span>
                            {template.routines.length > 0 ? (
                              <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                                {template.routines.length} routines
                              </span>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <Search className="size-5" strokeWidth={1.75} />
                    </span>
                    <p className="text-body-sm text-muted-foreground">
                      {t`No matching assistants found. Try another keyword or switch role filters.`}
                    </p>
                  </div>
                )}
              </section>
            ) : null}

            {/* TAB 3: SKILLS — Official & Mine Visual Skill Gallery */}
            {activeTab === "skills" ? (
              <section
                role="tabpanel"
                aria-label={t`Design Skills`}
                className="flex flex-col gap-6"
              >
                {/* Hero Header & Top 2-Tab Scope Switcher (Official / Mine) */}
                <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-heading2 leading-[28px] font-semibold tracking-[-0.44px] text-foreground">
                        {t`Design Skills`}
                      </h2>
                      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                        <span>{t`Installed`}</span>
                        <span className="font-medium text-foreground">{enabledSkillsCount}</span>
                      </span>
                    </div>
                    <p className="text-body leading-[21px] text-muted-foreground">
                      {skillScope === "official"
                        ? t`Equip your AI design partners with visual creation skills. Click any card to preview real outputs.`
                        : t`Manage personal skills created with AI and official skills installed onto assistants.`}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    <div
                      role="tablist"
                      aria-label={t`Skill scope switcher`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        data-testid="skills-scope-official"
                        aria-selected={skillScope === "official"}
                        onClick={() => {
                          setSkillScope("official");
                        }}
                        className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                          skillScope === "official"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <BadgeCheck className="size-3.5" />
                        <span>{t`Official`}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        data-testid="skills-scope-mine"
                        aria-selected={skillScope === "mine"}
                        onClick={() => {
                          setSkillScope("mine");
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-label font-medium whitespace-nowrap transition-colors duration-120 ${
                          skillScope === "mine"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>{t`Mine`}</span>
                        {myTotalSkillsCount > 0 ? (
                          <span
                            className={`rounded-full px-1.5 font-mono text-caption tabular-nums ${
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
                        className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        <span>{t`Create Skill`}</span>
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
                    <ListSearchInput
                      query={skillQuery}
                      setQuery={setSkillQuery}
                      label={t`Search skills or paste GitHub link`}
                      placeholder={
                        skillScope === "official"
                          ? t`Search official skills, output types, or visual styles (e.g. Slides, 3D Render, Landing Page), or paste a GitHub URL…`
                          : t`Filter personal or installed skills…`
                      }
                      shape="pill"
                      size="lg"
                      surface="card"
                      className="min-w-60 flex-1"
                    />
                    {canImportGithubSkill ? (
                      <Button type="submit" variant="secondary" className="shrink-0 rounded-full">
                        {t`Preview GitHub Skill Pack`}
                      </Button>
                    ) : null}
                  </form>

                  {skillScope === "official" ? (
                    <fieldset
                      className="m-0 flex flex-wrap items-center gap-2 border-0 p-0"
                      aria-label={t`Filter by creative capability`}
                    >
                      <button
                        type="button"
                        onClick={() => setSkillCategory("all")}
                        className={`rounded-full px-3 py-1.5 text-label font-medium transition-colors duration-120 ${
                          skillCategory === "all"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {t`All Skills`}
                      </button>
                      {DESIGNPOD_CURATED_SKILL_CATEGORIES.map((cat) => {
                        const active = skillCategory === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setSkillCategory(active ? "all" : cat.id)}
                            className={`rounded-full px-3 py-1.5 text-label font-medium transition-colors duration-120 ${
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
                      aria-label={t`My skill categories`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <button
                        type="button"
                        role="tab"
                        data-testid="mine-skills-tab-created"
                        aria-selected={mineSkillTab === "created"}
                        onClick={() => {
                          setMineSkillTab("created");
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-label font-medium transition-colors duration-120 ${
                          mineSkillTab === "created"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>{t`Created by me`}</span>
                        <span
                          className={`font-mono text-caption tabular-nums ${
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
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-label font-medium transition-colors duration-120 ${
                          mineSkillTab === "installed"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>{t`Installed`}</span>
                        <span
                          className={`font-mono text-caption tabular-nums ${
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
                        aria-label={t`Official design skills list`}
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
                                aria-label={t`Preview ${skill.title}`}
                                onClick={() => setPreviewSkill(skill)}
                                className="group relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl border border-border/45 bg-background text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30"
                              >
                                {skill.previewKind === "motion-curve" ? (
                                  <MotionCurveVisualizer compact />
                                ) : skill.previewImage ? (
                                  <img
                                    src={skill.previewImage}
                                    alt={t`${skill.title} preview`}
                                    loading="lazy"
                                    decoding="async"
                                    className="h-full w-full object-cover transition-transform duration-240 ease-out group-hover:scale-105"
                                  />
                                ) : (
                                  <SkillPreviewPlaceholder skill={skill} compact />
                                )}
                                <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-label font-medium text-foreground backdrop-blur-xs">
                                  {skill.categoryLabel}
                                </span>
                                <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-primary/90 px-2.5 py-1 text-label font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity duration-120 group-hover:opacity-100">
                                  <Eye className="size-3.5" aria-hidden="true" />
                                  <span>{t`Preview`}</span>
                                </span>
                              </button>

                              <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                                <div className="flex items-center gap-1.5">
                                  <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                    {skill.title}
                                  </h3>
                                  {skill.verified ? (
                                    <BadgeCheck
                                      className="size-[15px] shrink-0 text-muted-foreground"
                                      aria-label={t`Official pick`}
                                    />
                                  ) : null}
                                </div>
                                <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
                                  {skill.description}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                                <span className="truncate text-label font-medium text-muted-foreground">
                                  {enabled && availableBots.length > 0
                                    ? t`${enabledCount}/${availableBots.length} assistants`
                                    : skill.compatLabel}
                                </span>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid="skill-enable-btn"
                                    disabled={busy}
                                    onClick={() => void handleInstallCuratedSkill(skill)}
                                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-label font-medium whitespace-nowrap transition-colors duration-120 disabled:opacity-60 ${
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
                                    <span>
                                      {busy ? t`Processing…` : enabled ? t`Installed` : t`Install`}
                                    </span>
                                  </button>
                                  {onUseSkill ? (
                                    <button
                                      type="button"
                                      data-testid="skill-use-btn"
                                      onClick={() =>
                                        void handleUseCuratedSkill(skill, { installed: enabled })
                                      }
                                      className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-label font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                    >
                                      <span>{t`Use`}</span>
                                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </section>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
                        <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                          <Search className="size-5" strokeWidth={1.75} />
                        </span>
                        <p className="text-body font-semibold text-foreground">
                          {t`No matching official skills found`}
                        </p>
                        <p className="max-w-sm text-body-sm text-muted-foreground">
                          {t`Try another category or keyword, such as Slides, 3D, Landing Page, or Storyboard.`}
                        </p>
                      </div>
                    )}
                  </>
                ) : mineSkillTab === "created" ? (
                  /* MY CREATED PERSONAL SKILLS */
                  filteredMyCreatedSkills.length > 0 ? (
                    <section
                      aria-label={t`My created personal skills list`}
                      className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 lg:grid-cols-3"
                    >
                      {filteredMyCreatedSkills.map((skill) => {
                        const enabled = isSkillEnabled(skill.name);
                        const enabledCount = enabled ? enabledBotIdsForSkill(skill.name).length : 0;
                        const deleting = deletingSkillId === skill.id;
                        return (
                          <article
                            key={skill.id}
                            data-testid={`user-skill-${skill.name}`}
                            className="flex h-full flex-col gap-3.5 rounded-2xl border border-border/65 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-shadow duration-150 hover:shadow-[0_12px_30px_rgba(20,21,24,0.08)] dark:shadow-none"
                          >
                            <div className="relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-border/45 bg-muted/40 bg-[radial-gradient(color-mix(in_srgb,var(--muted-foreground)_22%,transparent)_1px,transparent_1px)] bg-[length:16px_16px] p-5 text-center">
                              <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-label font-medium text-foreground backdrop-blur-xs">
                                {t`Created by me`}
                              </span>
                              <span className="flex size-10 items-center justify-center rounded-2xl border border-border/60 bg-card text-foreground shadow-2xs">
                                <Wand2 className="size-4.5" />
                              </span>
                              <span className="max-w-full truncate font-mono text-label text-muted-foreground">
                                /{skill.name}
                              </span>
                            </div>

                            <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                              <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                {skill.name}
                              </h3>
                              <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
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
                                  className="truncate text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
                                >
                                  {enabled
                                    ? t`${enabledCount}/${availableBots.length} assistants`
                                    : t`No assistant assigned`}
                                </button>
                              ) : (
                                <span className="truncate text-label font-medium text-muted-foreground">
                                  {t`Personal skill`}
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
                                    className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1.5 text-label font-medium text-foreground transition-colors duration-120 hover:bg-secondary"
                                  >
                                    <Sparkles className="size-3.5" />
                                    <span>{t`Edit with AI`}</span>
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
                                    className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-label font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                  >
                                    <span>{t`Use`}</span>
                                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  data-testid="skill-delete-btn"
                                  aria-label={t`Delete ${skill.name}`}
                                  title={t`Permanently delete personal skill`}
                                  disabled={deleting}
                                  onClick={() => void handleDeletePersonalSkill(skill)}
                                  className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                                >
                                  {deleting ? (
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
                    </section>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                      <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                        <Wand2 className="size-5" strokeWidth={1.75} />
                      </span>
                      <div className="flex flex-col gap-1">
                        <p className="text-body font-semibold text-foreground">
                          {skillQuery.trim()
                            ? t`No matching personal skills found`
                            : t`No personal skills created yet`}
                        </p>
                        <p className="max-w-sm text-body-sm text-muted-foreground">
                          {skillQuery.trim()
                            ? t`Try a different keyword or clear the search to view all personal skills.`
                            : t`Click below to start a chat with your assistant and describe the workflow you want saved as a skill.`}
                        </p>
                      </div>
                      {!skillQuery.trim() && onCreateSkillWithAi ? (
                        <button
                          type="button"
                          onClick={onCreateSkillWithAi}
                          className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground shadow-2xs transition-opacity hover:opacity-90"
                        >
                          <Plus className="size-4" />
                          <span>{t`Create your first skill with AI`}</span>
                        </button>
                      ) : null}
                    </div>
                  )
                ) : /* MY INSTALLED OFFICIAL & REGISTRY SKILLS */
                filteredInstalledOfficialSkills.length > 0 ||
                  filteredInstalledSkillPacks.length > 0 ? (
                  <section
                    aria-label={t`Installed skills list`}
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
                            aria-label={t`Preview ${skill.title}`}
                            onClick={() => setPreviewSkill(skill)}
                            className="group relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl border border-border/45 bg-background text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30"
                          >
                            {skill.previewKind === "motion-curve" || !skill.previewImage ? (
                              <MotionCurveVisualizer compact />
                            ) : (
                              <img
                                src={skill.previewImage}
                                alt={t`${skill.title} preview`}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover transition-transform duration-240 ease-out group-hover:scale-105"
                              />
                            )}
                            <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-label font-medium text-foreground backdrop-blur-xs">
                              {skill.categoryLabel}
                            </span>
                            <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-primary/90 px-2.5 py-1 text-label font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity duration-120 group-hover:opacity-100">
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>{t`Preview`}</span>
                            </span>
                          </button>

                          <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                            <div className="flex items-center gap-1.5">
                              <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                {skill.title}
                              </h3>
                              {skill.verified ? (
                                <BadgeCheck
                                  className="size-[15px] shrink-0 text-muted-foreground"
                                  aria-label={t`Official pick`}
                                />
                              ) : null}
                            </div>
                            <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
                              {skill.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                            <span className="truncate text-label font-medium text-muted-foreground">
                              {availableBots.length > 0
                                ? t`${enabledCount}/${availableBots.length} assistants`
                                : t`Installed workspace-wide`}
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
                                  className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary px-2.5 py-1.5 text-label font-medium text-foreground transition-colors duration-120 hover:bg-accent"
                                >
                                  <Check className="size-3.5" />
                                  <span>{t`Installed`}</span>
                                </button>
                              ) : null}
                              {onUseSkill ? (
                                <button
                                  type="button"
                                  data-testid="skill-use-btn"
                                  onClick={() =>
                                    void handleUseCuratedSkill(skill, { installed: true })
                                  }
                                  className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-label font-medium whitespace-nowrap text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
                                >
                                  <span>{t`Use`}</span>
                                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                data-testid="skill-uninstall-btn"
                                aria-label={t`Uninstall ${skill.title}`}
                                title={t`Remove from all assistants (keeps official skill)`}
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
                            <span className="absolute top-2.5 left-2.5 rounded-full border border-border/50 bg-card/90 px-2.5 py-0.5 text-label font-medium text-foreground backdrop-blur-xs">
                              {t`Extension skill pack`}
                            </span>
                            <PluginLogo name={sel.name} logo={sel.logo} site={sel.site} defer />
                          </button>
                          <div className="flex flex-1 flex-col gap-1.5 px-0.5">
                            <h3 className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                              {sel.name}
                            </h3>
                            <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
                              {sel.description || install.source}
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2 border-t border-border/50 px-0.5 pt-3">
                            <span className="truncate font-mono text-label text-muted-foreground">
                              {install.source}
                            </span>
                            <button
                              type="button"
                              onClick={() => openPlugin(sel, "skills")}
                              className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary px-3 py-1.5 text-label font-medium text-foreground hover:bg-accent"
                            >
                              <span>{t`Manage`}</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <BadgeCheck className="size-5" strokeWidth={1.75} />
                    </span>
                    <div className="flex flex-col gap-1">
                      <p className="text-body font-semibold text-foreground">
                        {skillQuery.trim()
                          ? t`No matching installed skills found`
                          : t`No official skills installed yet`}
                      </p>
                      <p className="max-w-sm text-body-sm text-muted-foreground">
                        {skillQuery.trim()
                          ? t`Try a different keyword or clear the search to view all installed skills.`
                          : t`Pick and enable visual capabilities from the Official Skills marketplace to manage them here.`}
                      </p>
                    </div>
                    {!skillQuery.trim() ? (
                      <button
                        type="button"
                        onClick={() => setSkillScope("official")}
                        className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground shadow-2xs transition-opacity hover:opacity-90"
                      >
                        <span>{t`Browse Official Skills`}</span>
                      </button>
                    ) : null}
                  </div>
                )}
              </section>
            ) : null}
          </div>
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
          className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-foreground/20 p-4 backdrop-blur-[2px]"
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
                {skillAssignDialog.mode === "install"
                  ? t`Install skill & choose assistants`
                  : t`Adjust assigned assistants`}
              </h3>
              <p className="text-body-sm text-muted-foreground">
                {(() => {
                  const targetSkillTitle =
                    skillAssignDialog.mode === "install"
                      ? skillAssignDialog.skill.title
                      : skillAssignDialog.skillTitle;
                  return t`Skill "${targetSkillTitle}" will apply to the selected assistants; unchecking all and saving removes it from the installed list.`;
                })()}
              </p>
            </div>

            <div className="mt-4 flex items-center justify-between px-1">
              <label className="flex cursor-pointer items-center gap-2 text-body-sm font-medium text-foreground">
                <Checkbox
                  checked={
                    availableBots.length > 0 &&
                    skillAssignDialog.selectedBotIds.length === availableBots.length
                  }
                  onCheckedChange={(checked) => {
                    const nextIds = checked ? availableBots.map((b) => b.id) : [];
                    setSkillAssignDialog((prev) =>
                      prev ? { ...prev, selectedBotIds: nextIds } : prev,
                    );
                  }}
                />
                <span>
                  {t`Select all (${skillAssignDialog.selectedBotIds.length} / ${availableBots.length})`}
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
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(isChecked) => {
                          setSkillAssignDialog((prev) => {
                            if (!prev) return prev;
                            const next = isChecked
                              ? [...new Set([...prev.selectedBotIds, bot.id])]
                              : prev.selectedBotIds.filter((id) => id !== bot.id);
                            return { ...prev, selectedBotIds: next };
                          });
                        }}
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
                          <div className="truncate text-caption text-muted-foreground">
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
                {t`Cancel`}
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
                    ? t`Confirm install`
                    : skillAssignDialog.selectedBotIds.length === 0
                      ? t`Uninstall`
                      : t`Save assignment`}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {confirmDialog}
      <LoomAppConnectModal
        app={tokenModalApp}
        open={Boolean(tokenModalApp)}
        onClose={() => setTokenModalApp(null)}
        onConnected={(message) => {
          setAppActionMessage({ kind: "info", text: message });
          void Promise.all([
            refresh(),
            queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
            queryClient.invalidateQueries({ queryKey: DESIGNPOD_APP_CLIS_QUERY_KEY }),
          ]);
        }}
      />
    </div>
  );
}
