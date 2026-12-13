import { i18n as coreI18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotAvatarSet,
  ComputerMode,
  ModelCatalogEntry,
  ThinkingLevel,
} from "@designpod/contracts";
import {
  BOT_NAME_MAX_LENGTH,
  BUILTIN_TOOL_NAMES,
  resolveBotAvatarSet,
} from "@designpod/contracts";
import { botModelState, modelOptionKey } from "@designpod/core";
import { localizeModelEntry } from "@designpod/i18n/model-provider";
import { Button, Input, Switch, Textarea } from "@designpod/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  Bell,
  BookOpen,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  FileText,
  FolderOpen,
  Gauge,
  MemoryStick,
  Plus,
  Puzzle,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useEffect, useId, useMemo, useState } from "react";
import { ComputerHomeVersions } from "../../../components/computers/ComputerHomeVersions";
import { ErrorBoundary, SectionLoadFailed } from "../../../components/ErrorBoundary";
import { PagesList } from "../../../components/pages/PagesList";
import {
  getLoomBotSkills,
  listLoomAgentFiles,
  saveLoomBotDisabledSkills,
} from "../../../lib/loom/loom-api-client";
import { getLoomBotHabits } from "../../../lib/loom/loom-habits-client";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { KnowledgeSection } from "../../space/KnowledgeSection";
import { AvatarStudioPopover } from "../bots/avatar-studio-popover";
import { ModelRow, SwitchRow, VoiceRow } from "../bots/bot-settings-sections";
import { InstructionSettings } from "../bots/instruction-settings";
import { LoomBotHabitsPanel } from "./LoomBotHabitsPanel";

const ScratchpadSection = lazyComponent(() =>
  import("../../space/ScratchpadSection").then((m) => m.ScratchpadSection),
);

export type BotSettingsSubView =
  | "main"
  | "instructions"
  | "habits"
  | "memory"
  | "skills"
  | "files"
  | "permissions"
  | "advanced";

const BOT_SETTINGS_SUBVIEW_MESSAGES = {
  instructions: msg`Instructions`,
  habits: msg`Creative Habits`,
  memory: msg`Memory`,
  skills: msg`Skills`,
  files: msg`Files`,
  permissions: msg`Permissions & Tools`,
  advanced: msg`Advanced`,
};

function translateSubViewLabel(descriptor: (typeof BOT_SETTINGS_SUBVIEW_MESSAGES)[keyof typeof BOT_SETTINGS_SUBVIEW_MESSAGES]): string {
  return coreI18n.locale ? coreI18n._(descriptor) : (descriptor.message ?? descriptor.id);
}

export const BOT_SETTINGS_SUBVIEW_LABELS: Record<Exclude<BotSettingsSubView, "main">, string> = {
  get instructions() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.instructions);
  },
  get habits() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.habits);
  },
  get memory() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.memory);
  },
  get skills() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.skills);
  },
  get files() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.files);
  },
  get permissions() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.permissions);
  },
  get advanced() {
    return translateSubViewLabel(BOT_SETTINGS_SUBVIEW_MESSAGES.advanced);
  },
};

function formatSkillSourceLabel(source: string, t: ReturnType<typeof useLingui>["t"]): string {
  switch (source) {
    case "builtin":
      return t`Built-in`;
    case "user":
      return t`Custom`;
    case "plugin":
      return t`Plugin`;
    default:
      return source;
  }
}

export type BotSettingsPatch = {
  name?: string;
  description?: string;
  color?: string;
  avatarSet?: BotAvatarSet;
  computerMode?: ComputerMode;
  notifyOnFinish?: boolean;
  autoSpeak?: boolean;
  crossSpaceCommunication?: boolean;
  dailyCheckIns?: boolean;
  fleetManagement?: boolean;
  voiceId?: string | null;
  modelProvider?: string | null;
  modelId?: string | null;
  thinkingLevel?: ThinkingLevel | null;
  disabledBuiltinTools?: string[];
};

const NO_CREDENTIALS: never[] = [];
const NO_CATALOG: ModelCatalogEntry[] = [];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function humanizeToolName(name: string): string {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function NavRow({
  icon: Icon,
  label,
  value,
  onClick,
  testId,
}: {
  icon: LucideIcon;
  label: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2.5 text-start transition-colors hover:bg-secondary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex min-w-0 items-center gap-2.5 text-body text-foreground">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-body-sm text-muted-foreground tabular-nums">
        {value ? <span>{value}</span> : null}
        <ChevronRight className="size-4 text-muted-foreground/70" />
      </span>
    </button>
  );
}

function SubViewHeader({ title, onBack }: { title: ReactNode; onBack: () => void }) {
  const { t } = useLingui();
  return (
    <div className="mb-4 flex items-center gap-2 border-b border-border/50 pb-3">
      <button
        type="button"
        onClick={onBack}
        aria-label={t`Back`}
        className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-2.5 py-1 text-label font-medium text-foreground transition-colors hover:bg-secondary"
      >
        <ChevronLeft className="size-3.5" />
        <span>{t`Back`}</span>
      </button>
      <h3 className="truncate text-body font-semibold text-foreground">{title}</h3>
    </div>
  );
}

export function LoomBotSettingsPanel({
  bot,
  routinesCount = 0,
  computer,
  subView: controlledSubView,
  onSubViewChange,
  onSave,
  onExport,
  onClear,
  onOpenSchedule,
  onOpenUsage,
  onOpenMarketplace,
  onOpenLibrary,
}: {
  bot: Bot;
  routinesCount?: number;
  computer?: ReactNode;
  subView?: BotSettingsSubView;
  onSubViewChange?: (next: BotSettingsSubView) => void;
  onSave: (patch: BotSettingsPatch) => Promise<void>;
  onExport: () => Promise<void>;
  onClear: () => void;
  onOpenSchedule?: () => void;
  onOpenUsage?: () => void;
  onOpenMarketplace?: (tab?: "apps" | "assistants" | "skills") => void;
  onOpenLibrary?: () => void;
}) {
  const { t, i18n } = useLingui();
  const ids = useId();
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();

  const [internalSubView, setInternalSubView] = useState<BotSettingsSubView>("main");
  const isControlledSubView = onSubViewChange !== undefined;
  const subView = controlledSubView ?? internalSubView;
  const setSubView = onSubViewChange ?? setInternalSubView;
  const [name, setName] = useState(bot.name);
  const [description, setDescription] = useState(bot.description ?? "");
  const [color, setColor] = useState(bot.color);
  const [avatarSet, setAvatarSet] = useState(() => resolveBotAvatarSet(bot.avatarSet));
  const [notifyOnFinish, setNotifyOnFinish] = useState(bot.notifyOnFinish ?? true);
  const [autoSpeak, setAutoSpeak] = useState(bot.autoSpeak);
  const [voiceId, setVoiceId] = useState(bot.voiceId ?? "");
  const [dailyCheckIns, setDailyCheckIns] = useState(bot.dailyCheckIns ?? true);
  const [fleetManagement, setFleetManagement] = useState(bot.fleetManagement);
  const [disabledBuiltinTools, setDisabledBuiltinTools] = useState<string[]>(
    bot.disabledBuiltinTools ?? [],
  );
  const [modelKey, setModelKey] = useState(
    bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "",
  );
  const [thinkingLevel, setThinkingLevel] = useState(bot.thinkingLevel ?? "");
  const [saving, setSaving] = useState(false);
  const [mcpSaving, setMcpSaving] = useState(false);
  const [skillSaving, setSkillSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(bot.name);
    setDescription(bot.description ?? "");
    setColor(bot.color);
    setAvatarSet(resolveBotAvatarSet(bot.avatarSet));
    setNotifyOnFinish(bot.notifyOnFinish ?? true);
    setAutoSpeak(bot.autoSpeak);
    setVoiceId(bot.voiceId ?? "");
    setDailyCheckIns(bot.dailyCheckIns ?? true);
    setFleetManagement(bot.fleetManagement);
    setDisabledBuiltinTools(bot.disabledBuiltinTools ?? []);
    setModelKey(
      bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "",
    );
    setThinkingLevel(bot.thinkingLevel ?? "");
  }, [bot]);

  const credentialsQuery = useQuery(queries.models.credentials.queryOptions());
  const catalogQuery = useQuery(queries.models.list.queryOptions());
  const meQuery = useQuery(queries.me.queryOptions());
  const voicesQuery = useQuery(queries.voice.voices.queryOptions({ input: {} }));
  const memoryQuery = useQuery(
    queries.memory.list.queryOptions({ input: { botId: bot.id, scope: "bot" } }),
  );
  const skillsQuery = useQuery(queries.agentSkills.list.queryOptions());
  const botSkillsQuery = useQuery({
    queryKey: ["loom", "bot-skills"],
    queryFn: getLoomBotSkills,
    staleTime: 15_000,
  });
  const mcpServersQuery = useQuery(queries.mcp.servers.list.queryOptions());
  const mcpAssignmentsQuery = useQuery(
    queries.mcp.assignments.list.queryOptions({ input: { botId: bot.id } }),
  );
  const usageQuery = useQuery(
    queries.usage.breakdown.queryOptions({ input: { range: "30d", botId: bot.id } }),
  );
  const filesQuery = useQuery({
    queryKey: ["loom", "agent-files", bot.id],
    queryFn: () => listLoomAgentFiles(bot.id),
    staleTime: 30_000,
  });
  const habitsQuery = useQuery({
    queryKey: ["loom", "bot-habits", bot.id],
    queryFn: () => getLoomBotHabits(bot.id),
    staleTime: 15_000,
  });

  const credentials = credentialsQuery.data ?? NO_CREDENTIALS;
  const catalog = catalogQuery.data ?? NO_CATALOG;
  const me = meQuery.data ?? null;
  const voices = voicesQuery.data;
  const memoryDocs = memoryQuery.data ?? [];
  const skillsList = skillsQuery.data ?? [];
  const disabledByBot = botSkillsQuery.data ?? {};
  const disabledSkillNames = useMemo(
    () => new Set(disabledByBot[bot.id] ?? []),
    [disabledByBot, bot.id],
  );
  const enabledSkills = useMemo(
    () => skillsList.filter((skill) => !disabledSkillNames.has(skill.name)),
    [skillsList, disabledSkillNames],
  );
  const disabledSkills = useMemo(
    () => skillsList.filter((skill) => disabledSkillNames.has(skill.name)),
    [skillsList, disabledSkillNames],
  );
  const mcpServers = mcpServersQuery.data ?? [];
  const mcpAssignments = mcpAssignmentsQuery.data ?? [];
  const files = filesQuery.data ?? [];
  const habitsSummary = habitsQuery.data?.summary;
  const habitsRowValue = habitsSummary
    ? habitsSummary.pendingCount > 0
      ? t`${habitsSummary.pendingCount} pending`
      : habitsSummary.confirmedBoardsCount + habitsSummary.confirmedRulesCount > 0
        ? [
            habitsSummary.confirmedBoardsCount > 0
              ? t`${habitsSummary.confirmedBoardsCount} style boards`
              : null,
            habitsSummary.confirmedRulesCount > 0
              ? t`${habitsSummary.confirmedRulesCount} rules`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : habitsSummary.certifiedImageCount > 0
          ? t`${habitsSummary.certifiedImageCount} images to summarize`
          : t`Set up`
    : undefined;
  const totalBytes = useMemo(() => files.reduce((sum, f) => sum + (f.size || 0), 0), [files]);

  const modelRef = { current: null } as React.RefObject<HTMLDivElement | null>;
  const {
    shownKey,
    choices: modelChoices,
    thinkingLevels: thinkingOptions,
    defaultThinkingLevel,
    savedModelKey,
    savedThinkingLevel,
  } = botModelState({
    credentials,
    catalog: catalog.map(localizeModelEntry),
    me,
    modelKey,
  });

  const assignedServerIds = useMemo(
    () => new Set(mcpAssignments.map((row) => row.serverId)),
    [mcpAssignments],
  );
  const enabledBuiltinCount = BUILTIN_TOOL_NAMES.length - disabledBuiltinTools.length;

  const usd = new Intl.NumberFormat(i18n.locale, { style: "currency", currency: "USD" });
  const usageSummaryLabel = (() => {
    const totals = usageQuery.data?.totals;
    if (!totals) return undefined;
    if (totals.costUsd != null) {
      return totals.costUsd > 0 && totals.costUsd < 0.01
        ? `<${usd.format(0.01)}`
        : usd.format(totals.costUsd);
    }
    if (totals.totalTokens != null) {
      return `${new Intl.NumberFormat(i18n.locale).format(totals.totalTokens)} tokens`;
    }
    return undefined;
  })();

  async function commitPatch(patch: BotSettingsPatch) {
    try {
      setSaving(true);
      setError(null);
      await onSave(patch);
    } catch (err) {
      setError(errorText(err, t`Could not save settings`));
    } finally {
      setSaving(false);
    }
  }

  async function toggleMcpServer(serverId: string, enabled: boolean) {
    setMcpSaving(true);
    setError(null);
    try {
      const targetServer = mcpServers.find((s) => s.id === serverId);
      if (!enabled && targetServer?.allBots) {
        // Turning off an all-bots MCP server for a single bot atomically switches it to explicit
        // per-bot assignment for all other active bots, genuinely disabling it for this bot at runtime.
        const spaceBots = queryClient.getQueryData<Bot[]>(queries.bots.list.queryKey()) ?? [];
        const otherActiveBotIds = spaceBots
          .filter((other) => other.id !== bot.id && !other.archivedAt)
          .map((other) => other.id);
        await rpc.mcp.servers.agents({
          id: serverId,
          allBots: false,
          botIds: otherActiveBotIds,
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queries.mcp.assignments.key() }),
          queryClient.invalidateQueries({ queryKey: queries.mcp.servers.key() }),
        ]);
        return;
      }

      const nextAssignments = enabled
        ? mcpAssignments.some((a) => a.serverId === serverId)
          ? mcpAssignments.map((a) => ({
              serverId: a.serverId,
              allowAllTools: a.allowAllTools,
              allowedTools: a.allowedTools,
            }))
          : [
              ...mcpAssignments.map((a) => ({
                serverId: a.serverId,
                allowAllTools: a.allowAllTools,
                allowedTools: a.allowedTools,
              })),
              { serverId, allowAllTools: true, allowedTools: [] },
            ]
        : mcpAssignments
            .filter((a) => a.serverId !== serverId)
            .map((a) => ({
              serverId: a.serverId,
              allowAllTools: a.allowAllTools,
              allowedTools: a.allowedTools,
            }));

      await rpc.mcp.assignments.replace({
        botId: bot.id,
        assignments: nextAssignments,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queries.mcp.assignments.key() }),
        queryClient.invalidateQueries({ queryKey: queries.mcp.servers.key() }),
      ]);
    } catch (err) {
      setError(errorText(err, t`Could not update app permissions`));
    } finally {
      setMcpSaving(false);
    }
  }

  async function toggleBotSkill(skillName: string, enable: boolean) {
    setSkillSaving(true);
    setError(null);
    const nextDisabled = new Set(disabledSkillNames);
    if (enable) {
      nextDisabled.delete(skillName);
    } else {
      nextDisabled.add(skillName);
    }
    const nextList = [...nextDisabled];
    try {
      const savedList = await saveLoomBotDisabledSkills(bot.id, nextList);
      queryClient.setQueryData<Record<string, string[]>>(["loom", "bot-skills"], (prev) => ({
        ...(prev ?? {}),
        [bot.id]: savedList,
      }));
      await queryClient.invalidateQueries({ queryKey: ["loom", "bot-skills"] });
    } catch (err) {
      setError(errorText(err, t`Could not update skills for this assistant`));
    } finally {
      setSkillSaving(false);
    }
  }

  function handleModelSelect(rawKey: string) {
    const nextKey = savedModelKey(rawKey);
    setModelKey(nextKey);
    setThinkingLevel("");
    const nextState = botModelState({
      credentials,
      catalog: catalog.map(localizeModelEntry),
      me,
      modelKey: nextKey,
    });
    void commitPatch({
      modelProvider: nextState.selectedModel?.provider ?? null,
      modelId: nextState.selectedModel?.modelId ?? null,
      thinkingLevel: null,
    });
  }

  function handleThinkingSelect(rawLevel: string) {
    const nextThinking = savedThinkingLevel(rawLevel as ThinkingLevel) ?? "";
    setThinkingLevel(nextThinking);
    void commitPatch({
      thinkingLevel: (nextThinking || null) as ThinkingLevel | null,
    });
  }

  if (subView === "instructions") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Instructions`} onBack={() => setSubView("main")} />
        ) : null}
        <InstructionSettings key={bot.id} bot={bot} />
      </div>
    );
  }

  if (subView === "habits") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Creative Habits`} onBack={() => setSubView("main")} />
        ) : null}
        <LoomBotHabitsPanel botId={bot.id} />
      </div>
    );
  }

  if (subView === "memory") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Memory`} onBack={() => setSubView("main")} />
        ) : null}
        <ErrorBoundary fallback={<SectionLoadFailed />}>
          <Suspense fallback={null}>
            <KnowledgeSection botId={bot.id} />
          </Suspense>
        </ErrorBoundary>
      </div>
    );
  }

  if (subView === "skills") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Skills`} onBack={() => setSubView("main")} />
        ) : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-caption font-medium text-muted-foreground">
            {t`Active Assistant Skills · ${enabledSkills.length}`}
          </span>
          {onOpenMarketplace ? (
            <button
              type="button"
              onClick={() => onOpenMarketplace("skills")}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-opacity hover:opacity-90 dark:shadow-none"
            >
              <Plus className="size-3.5" />
              <span>{t`Add Skill`}</span>
            </button>
          ) : null}
        </div>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
          {enabledSkills.length > 0 ? (
            enabledSkills.map((skill) => (
              <div key={skill.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-medium text-foreground">{skill.name}</div>
                  {skill.description ? (
                    <div className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">
                      {skill.description}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 text-caption font-medium text-muted-foreground">
                    {formatSkillSourceLabel(skill.source, t)}
                  </span>
                  <button
                    type="button"
                    disabled={skillSaving}
                    aria-label={t`Remove ${skill.name}`}
                    title={t`Remove from this assistant`}
                    onClick={() => void toggleBotSkill(skill.name, false)}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <p className="px-4 py-5 text-center text-body-sm text-muted-foreground">
              {t`No skills enabled for this assistant yet. Click "+ Add Skill" above or re-enable one below.`}
            </p>
          )}
        </div>
        {disabledSkills.length > 0 ? (
          <div className="space-y-2 pt-1">
            <div className="px-1 text-caption font-medium text-muted-foreground">
              {t`Other workspace skills · ${disabledSkills.length}`}
            </div>
            <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/65 divide-y divide-border/40">
              {disabledSkills.map((skill) => (
                <div key={skill.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-body-sm font-medium text-foreground">
                        {skill.name}
                      </span>
                      <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-caption font-medium text-muted-foreground">
                        {formatSkillSourceLabel(skill.source, t)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={skillSaving}
                    onClick={() => void toggleBotSkill(skill.name, true)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                  >
                    <Plus className="size-3" />
                    <span>{t`Enable`}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (subView === "files") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Files`} onBack={() => setSubView("main")} />
        ) : null}
        <PagesList botId={bot.id} />
        <ErrorBoundary fallback={<SectionLoadFailed />}>
          <Suspense fallback={null}>
            <ScratchpadSection botId={bot.id} />
          </Suspense>
        </ErrorBoundary>
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-caption font-medium text-muted-foreground">{t`Workspace Files`}</span>
            {onOpenLibrary ? (
              <button
                type="button"
                onClick={onOpenLibrary}
                className="text-caption font-medium text-foreground transition-colors hover:underline"
              >
                {t`Open Library`}
              </button>
            ) : null}
          </div>
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
            {files.length > 0 ? (
              files.map((file) => (
                <div
                  key={file.path}
                  className="flex items-center justify-between gap-3 px-4 py-2.5"
                >
                  <span className="truncate font-mono text-caption text-foreground">
                    {file.path}
                  </span>
                  <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
                    {formatBytes(file.size)}
                  </span>
                </div>
              ))
            ) : (
              <p className="px-4 py-4 text-center text-body-sm text-muted-foreground">
                {t`No files in this assistant workspace yet.`}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (subView === "permissions") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-5">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Permissions & Tools`} onBack={() => setSubView("main")} />
        ) : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}

        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-caption font-medium text-muted-foreground">
              {t`MCP Apps Enabled for This Assistant`}
            </span>
            {onOpenMarketplace ? (
              <button
                type="button"
                onClick={() => onOpenMarketplace("apps")}
                className="text-caption font-medium text-foreground hover:underline"
              >
                {t`Marketplace`}
              </button>
            ) : null}
          </div>
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
            {mcpServers.length > 0 ? (
              mcpServers.map((server) => {
                const assignedOn = Boolean(server.allBots) || assignedServerIds.has(server.id);
                return (
                  <label
                    key={server.id}
                    className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-body font-medium text-foreground">
                        {server.name}
                      </div>
                      <div className="truncate text-caption text-muted-foreground">
                        {server.transport === "stdio"
                          ? (server.command ?? "stdio")
                          : (server.endpoint ?? "MCP")}
                      </div>
                    </div>
                    <Switch
                      checked={assignedOn}
                      disabled={mcpSaving}
                      onCheckedChange={(checked) => void toggleMcpServer(server.id, checked)}
                    />
                  </label>
                );
              })
            ) : (
              <div className="px-4 py-4 text-center text-body-sm text-muted-foreground">
                {t`No external MCP apps connected yet. Visit Marketplace to connect one.`}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="px-1 text-caption font-medium text-muted-foreground">{t`Built-in Tools`}</div>
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
            {BUILTIN_TOOL_NAMES.map((toolName) => {
              const enabled = !disabledBuiltinTools.includes(toolName);
              return (
                <label
                  key={toolName}
                  className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-body text-foreground"
                >
                  <span>{humanizeToolName(toolName)}</span>
                  <Switch
                    checked={enabled}
                    disabled={saving}
                    onCheckedChange={(nextOn) => {
                      const next = nextOn
                        ? disabledBuiltinTools.filter((entry) => entry !== toolName)
                        : [...new Set([...disabledBuiltinTools, toolName])];
                      setDisabledBuiltinTools(next);
                      void commitPatch({ disabledBuiltinTools: next });
                    }}
                  />
                </label>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (subView === "advanced") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-5">
        {!isControlledSubView ? (
          <SubViewHeader title={t`Advanced`} onBack={() => setSubView("main")} />
        ) : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}

        {computer ? <div className="space-y-2">{computer}</div> : null}

        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 px-4 py-1 divide-y divide-border/50">
          <SwitchRow
            id={`${ids}-daily-check-ins`}
            label={t`Daily follow-up on open tasks`}
            checked={dailyCheckIns}
            disabled={saving}
            onChange={(checked) => {
              setDailyCheckIns(checked);
              void commitPatch({ dailyCheckIns: checked });
            }}
          />
          <SwitchRow
            id={`${ids}-fleet-management`}
            label={t`Manage other assistants`}
            checked={fleetManagement}
            disabled={saving}
            onChange={(checked) => {
              setFleetManagement(checked);
              void commitPatch({ fleetManagement: checked });
            }}
          />
          <SwitchRow
            id={`${ids}-auto-speak`}
            label={t`Auto-read replies`}
            checked={autoSpeak}
            disabled={saving}
            onChange={(checked) => {
              setAutoSpeak(checked);
              void commitPatch({ autoSpeak: checked });
            }}
          />
          {voices?.length ? (
            <VoiceRow
              ids={ids}
              voices={voices}
              voiceId={voiceId}
              onVoiceIdChange={(nextVoice) => {
                setVoiceId(nextVoice);
                void commitPatch({ voiceId: nextVoice || null });
              }}
            />
          ) : null}
        </div>

        <ComputerHomeVersions botId={bot.id} />

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-full"
            onClick={() => void onExport()}
          >
            <Download className="size-3.5" />
            {t`Export assistant config`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-full text-destructive hover:text-destructive"
            onClick={onClear}
          >
            <Trash2 className="size-3.5" />
            {t`Clear conversation`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="loom-bot-settings" className="space-y-5">
      {/* Identity Header */}
      <div className="flex flex-col items-center gap-3">
        <AvatarStudioPopover
          value={color}
          identity={bot.id}
          status={bot.status}
          size={72}
          avatarSet={avatarSet}
          onChange={(newColor, nextAvatarSet) => {
            setColor(newColor);
            if (nextAvatarSet !== undefined) setAvatarSet(nextAvatarSet);
            void commitPatch({
              color: newColor,
              ...(nextAvatarSet !== undefined ? { avatarSet: nextAvatarSet } : {}),
            });
          }}
        />
      </div>

      {/* Name & Description */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <label
            htmlFor={`${ids}-name`}
            className="block px-1 text-caption font-medium text-muted-foreground"
          >
            {t`Name`}
          </label>
          <Input
            id={`${ids}-name`}
            value={name}
            maxLength={BOT_NAME_MAX_LENGTH}
            className="rounded-xl border-border/60 bg-card/95 shadow-[0_2px_8px_rgba(20,21,24,0.02)] dark:shadow-none"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              const trimmed = name.trim();
              if (trimmed && trimmed !== bot.name.trim()) {
                void commitPatch({ name: trimmed });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${ids}-desc`}
            className="block px-1 text-caption font-medium text-muted-foreground"
          >
            {t`Description`}
          </label>
          <Textarea
            id={`${ids}-desc`}
            rows={2}
            value={description}
            placeholder={t`Describe what this assistant specializes in…`}
            className="resize-none rounded-xl border-border/60 bg-card/95 shadow-[0_2px_8px_rgba(20,21,24,0.02)] dark:shadow-none"
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => {
              const trimmed = description.trim();
              if (trimmed !== (bot.description ?? "").trim()) {
                void commitPatch({ description: trimmed });
              }
            }}
          />
        </div>
      </div>

      {/* Core: Model */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">{t`Core`}</h3>
        <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card/95 px-4 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none">
          <ModelRow
            ids={ids}
            containerRef={modelRef}
            choices={modelChoices}
            value={shownKey}
            onModelChange={handleModelSelect}
            thinkingOptions={thinkingOptions}
            thinkingLevel={(thinkingLevel || defaultThinkingLevel) as ThinkingLevel}
            onThinkingLevelChange={handleThinkingSelect}
          />
        </div>
      </section>

      {/* Knowledge: Instructions, Memory, Skills, Files */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">{t`Knowledge`}</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-instructions"
            icon={FileText}
            label={t`Instructions`}
            onClick={() => setSubView("instructions")}
          />
          <NavRow
            testId="bot-nav-habits"
            icon={Sparkles}
            label={t`Creative Habits`}
            value={habitsRowValue}
            onClick={() => setSubView("habits")}
          />
          <NavRow
            testId="bot-nav-memory"
            icon={MemoryStick}
            label={t`Memory`}
            value={t`${memoryDocs.length} saved`}
            onClick={() => setSubView("memory")}
          />
          <NavRow
            testId="bot-nav-skills"
            icon={BookOpen}
            label={t`Skills`}
            value={t`${enabledSkills.length} enabled`}
            onClick={() => setSubView("skills")}
          />
          <NavRow
            testId="bot-nav-files"
            icon={FolderOpen}
            label={t`Files`}
            value={`${files.length} · ${formatBytes(totalBytes)}`}
            onClick={() => setSubView("files")}
          />
        </div>
      </section>

      {/* Behavior: Routines & Usage */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">{t`Behavior`}</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-routines"
            icon={CalendarClock}
            label={t`Scheduled Tasks`}
            value={t`${routinesCount} configured`}
            onClick={() => onOpenSchedule?.()}
          />
          <NavRow
            testId="bot-nav-usage"
            icon={Gauge}
            label={t`Usage`}
            value={usageSummaryLabel}
            onClick={() => onOpenUsage?.()}
          />
        </div>
      </section>

      {/* Rules: Permissions & Advanced */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">{t`Rules`}</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-permissions"
            icon={ShieldCheck}
            label={t`Permissions & Tools`}
            value={t`${mcpAssignments.length} apps · ${enabledBuiltinCount} tools`}
            onClick={() => setSubView("permissions")}
          />
          <NavRow
            testId="bot-nav-advanced"
            icon={SlidersHorizontal}
            label={t`Advanced`}
            onClick={() => setSubView("advanced")}
          />
        </div>
      </section>

      {/* Notifications */}
      <section className="space-y-1.5">
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 px-4 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none">
          <label
            htmlFor={`${ids}-notify-finish`}
            className="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-2.5 text-body text-foreground"
          >
            <span className="flex items-center gap-2.5">
              <Bell className="size-4 shrink-0 text-muted-foreground" />
              <span>{t`Notify me`}</span>
            </span>
            <Switch
              id={`${ids}-notify-finish`}
              checked={notifyOnFinish}
              disabled={saving}
              onCheckedChange={(checked) => {
                setNotifyOnFinish(checked);
                void commitPatch({ notifyOnFinish: checked });
              }}
            />
          </label>
        </div>
        <p className="px-1 text-caption leading-relaxed text-muted-foreground">
          {t`Applies across all your devices. You'll be notified when the assistant finishes a task or needs confirmation.`}
        </p>
      </section>

      {error ? <p className="px-1 text-body-sm text-destructive">{error}</p> : null}
    </div>
  );
}
