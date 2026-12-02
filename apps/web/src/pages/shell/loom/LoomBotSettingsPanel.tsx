import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotAvatarSet,
  ComputerMode,
  ModelCatalogEntry,
  ThinkingLevel,
} from "@rakazo/contracts";
import { BUILTIN_TOOL_NAMES, BOT_NAME_MAX_LENGTH, resolveBotAvatarSet } from "@rakazo/contracts";
import { botModelState, modelOptionKey } from "@rakazo/core";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import { Button, Input, Switch, Textarea } from "@rakazo/ui-web";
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
  Monitor,
  Plus,
  Puzzle,
  ShieldCheck,
  SlidersHorizontal,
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
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { KnowledgeSection } from "../../space/KnowledgeSection";
import { AvatarStudioPopover } from "../bots/avatar-studio-popover";
import { ModelRow, SwitchRow, VoiceRow } from "../bots/bot-settings-sections";
import { InstructionSettings } from "../bots/instruction-settings";

const ScratchpadSection = lazyComponent(() =>
  import("../../space/ScratchpadSection").then((m) => m.ScratchpadSection),
);

export type BotSettingsSubView =
  | "main"
  | "instructions"
  | "memory"
  | "skills"
  | "files"
  | "permissions"
  | "advanced";

export const BOT_SETTINGS_SUBVIEW_LABELS: Record<Exclude<BotSettingsSubView, "main">, string> = {
  instructions: "指令",
  memory: "记忆",
  skills: "技能",
  files: "文件",
  permissions: "权限与工具",
  advanced: "高级",
};

function formatSkillSourceLabel(source: string): string {
  switch (source) {
    case "builtin":
      return "系统内置";
    case "user":
      return "自定义";
    case "plugin":
      return "插件";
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
        <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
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
  return (
    <div className="mb-4 flex items-center gap-2 border-b border-border/50 pb-3">
      <button
        type="button"
        onClick={onBack}
        aria-label="返回"
        className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-2.5 py-1 text-label font-medium text-foreground transition-colors hover:bg-secondary"
      >
        <ChevronLeft className="size-3.5" />
        <span>返回</span>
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
  onOpenSkillsOverlay,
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
  onOpenSkillsOverlay?: () => void;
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
  const [computerMode, setComputerMode] = useState<ComputerMode>(bot.computerMode);
  const [autoSpeak, setAutoSpeak] = useState(bot.autoSpeak);
  const [voiceId, setVoiceId] = useState(bot.voiceId ?? "");
  const [dailyCheckIns, setDailyCheckIns] = useState(bot.dailyCheckIns ?? true);
  const [crossSpaceCommunication, setCrossSpaceCommunication] = useState(
    bot.crossSpaceCommunication ?? true,
  );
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
    setComputerMode(bot.computerMode);
    setAutoSpeak(bot.autoSpeak);
    setVoiceId(bot.voiceId ?? "");
    setDailyCheckIns(bot.dailyCheckIns ?? true);
    setCrossSpaceCommunication(bot.crossSpaceCommunication ?? true);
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
      await queryClient.invalidateQueries({ queryKey: queries.mcp.assignments.key() });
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
        {!isControlledSubView ? <SubViewHeader title="指令" onBack={() => setSubView("main")} /> : null}
        <InstructionSettings key={bot.id} bot={bot} />
      </div>
    );
  }

  if (subView === "memory") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? <SubViewHeader title="记忆" onBack={() => setSubView("main")} /> : null}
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
        {!isControlledSubView ? <SubViewHeader title="技能" onBack={() => setSubView("main")} /> : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-caption font-medium text-muted-foreground">
            当前助手技能 · {enabledSkills.length}
          </span>
          {onOpenMarketplace ? (
            <button
              type="button"
              onClick={() => onOpenMarketplace("skills")}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-opacity hover:opacity-90 dark:shadow-none"
            >
              <Plus className="size-3.5" strokeWidth={2} />
              <span>添加技能</span>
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
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {formatSkillSourceLabel(skill.source)}
                  </span>
                  <button
                    type="button"
                    disabled={skillSaving}
                    aria-label={`移除 ${skill.name}`}
                    title="从此助手移除"
                    onClick={() => void toggleBotSkill(skill.name, false)}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    <X className="size-3.5" strokeWidth={1.9} />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <p className="px-4 py-5 text-center text-body-sm text-muted-foreground">
              当前助手暂未启用技能，可点击上方「+ 添加技能」或从下方重新启用。
            </p>
          )}
        </div>
        {disabledSkills.length > 0 ? (
          <div className="space-y-2 pt-1">
            <div className="px-1 text-caption font-medium text-muted-foreground">
              工作区其他可用技能 · {disabledSkills.length}
            </div>
            <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/65 divide-y divide-border/40">
              {disabledSkills.map((skill) => (
                <div key={skill.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-body-sm font-medium text-foreground">
                        {skill.name}
                      </span>
                      <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {formatSkillSourceLabel(skill.source)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={skillSaving}
                    onClick={() => void toggleBotSkill(skill.name, true)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-card px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                  >
                    <Plus className="size-3" strokeWidth={2} />
                    <span>启用</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {onOpenSkillsOverlay ? (
          <button
            type="button"
            onClick={onOpenSkillsOverlay}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border/70 bg-transparent px-4 py-2.5 text-body-sm font-medium text-muted-foreground transition-colors hover:border-border hover:bg-card/80 hover:text-foreground"
          >
            <SlidersHorizontal className="size-3.5" strokeWidth={1.8} />
            <span>管理与新建自定义技能</span>
          </button>
        ) : null}
      </div>
    );
  }

  if (subView === "files") {
    return (
      <div data-testid="loom-bot-settings-subview" className="space-y-4">
        {!isControlledSubView ? <SubViewHeader title="文件" onBack={() => setSubView("main")} /> : null}
        <PagesList botId={bot.id} />
        <ErrorBoundary fallback={<SectionLoadFailed />}>
          <Suspense fallback={null}>
            <ScratchpadSection botId={bot.id} />
          </Suspense>
        </ErrorBoundary>
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-caption font-medium text-muted-foreground">工作区文件</span>
            {onOpenLibrary ? (
              <button
                type="button"
                onClick={onOpenLibrary}
                className="text-caption font-medium text-foreground transition-colors hover:underline"
              >
                打开资料库
              </button>
            ) : null}
          </div>
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
            {files.length > 0 ? (
              files.map((file) => (
                <div key={file.path} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="truncate font-mono text-caption text-foreground">{file.path}</span>
                  <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
                    {formatBytes(file.size)}
                  </span>
                </div>
              ))
            ) : (
              <p className="px-4 py-4 text-center text-body-sm text-muted-foreground">
                该助手工作区暂无文件。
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
        {!isControlledSubView ? <SubViewHeader title="权限与工具" onBack={() => setSubView("main")} /> : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}

        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-caption font-medium text-muted-foreground">
              此助手启用的 MCP 应用
            </span>
            {onOpenMarketplace ? (
              <button
                type="button"
                onClick={() => onOpenMarketplace("apps")}
                className="text-caption font-medium text-foreground hover:underline"
              >
                市场
              </button>
            ) : null}
          </div>
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 divide-y divide-border/50">
            {mcpServers.length > 0 ? (
              mcpServers.map((server) => {
                const assignedOn = assignedServerIds.has(server.id);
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
                暂未连接外部 MCP 应用，可前往市场一键连接。
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="px-1 text-caption font-medium text-muted-foreground">内置工具</div>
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
        {!isControlledSubView ? <SubViewHeader title="高级" onBack={() => setSubView("main")} /> : null}
        {error ? <p className="text-body-sm text-destructive">{error}</p> : null}

        {computer ? <div className="space-y-2">{computer}</div> : null}

        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 px-4 py-1 divide-y divide-border/50">
          <SwitchRow
            id={`${ids}-daily-check-ins`}
            label="每日跟进未完成任务"
            checked={dailyCheckIns}
            disabled={saving}
            onChange={(checked) => {
              setDailyCheckIns(checked);
              void commitPatch({ dailyCheckIns: checked });
            }}
          />
          <SwitchRow
            id={`${ids}-cross-space`}
            label="允许跨空间助手协作"
            checked={crossSpaceCommunication}
            disabled={saving}
            onChange={(checked) => {
              setCrossSpaceCommunication(checked);
              void commitPatch({ crossSpaceCommunication: checked });
            }}
          />
          <SwitchRow
            id={`${ids}-fleet-management`}
            label="管理其他助手"
            checked={fleetManagement}
            disabled={saving}
            onChange={(checked) => {
              setFleetManagement(checked);
              void commitPatch({ fleetManagement: checked });
            }}
          />
          <SwitchRow
            id={`${ids}-auto-speak`}
            label="自动朗读回复"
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
            导出助手配置
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-full text-destructive hover:text-destructive"
            onClick={onClear}
          >
            <Trash2 className="size-3.5" />
            清空对话记录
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
          <label htmlFor={`${ids}-name`} className="block px-1 text-caption font-medium text-muted-foreground">
            名称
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
          <label htmlFor={`${ids}-desc`} className="block px-1 text-caption font-medium text-muted-foreground">
            描述
          </label>
          <Textarea
            id={`${ids}-desc`}
            rows={2}
            value={description}
            placeholder="描述这个助手擅长做什么…"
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
        <h3 className="px-1 text-caption font-medium text-muted-foreground">核心</h3>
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
        <h3 className="px-1 text-caption font-medium text-muted-foreground">已知</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-instructions"
            icon={FileText}
            label="指令"
            onClick={() => setSubView("instructions")}
          />
          <NavRow
            testId="bot-nav-memory"
            icon={MemoryStick}
            label="记忆"
            value={`已保存 ${memoryDocs.length} 条`}
            onClick={() => setSubView("memory")}
          />
          <NavRow
            testId="bot-nav-skills"
            icon={BookOpen}
            label="技能"
            value={`已启用 ${enabledSkills.length} 个`}
            onClick={() => setSubView("skills")}
          />
          <NavRow
            testId="bot-nav-files"
            icon={FolderOpen}
            label="文件"
            value={`${files.length} 个 · ${formatBytes(totalBytes)}`}
            onClick={() => setSubView("files")}
          />
        </div>
      </section>

      {/* Behavior: Routines & Usage */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">行为</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-routines"
            icon={CalendarClock}
            label="自动化任务"
            value={`已配置 ${routinesCount} 个`}
            onClick={() => onOpenSchedule?.()}
          />
          <NavRow
            testId="bot-nav-usage"
            icon={Gauge}
            label="用量"
            value={usageSummaryLabel}
            onClick={() => onOpenUsage?.()}
          />
        </div>
      </section>

      {/* Rules: Permissions, Own computer, Advanced */}
      <section className="space-y-1.5">
        <h3 className="px-1 text-caption font-medium text-muted-foreground">规则</h3>
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/95 shadow-[0_4px_16px_rgba(20,21,24,0.03)] dark:shadow-none divide-y divide-border/50">
          <NavRow
            testId="bot-nav-permissions"
            icon={ShieldCheck}
            label="权限与工具"
            value={`${mcpAssignments.length} 应用 · ${enabledBuiltinCount} 工具`}
            onClick={() => setSubView("permissions")}
          />
          <label
            htmlFor={`${ids}-own-computer`}
            className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-body text-foreground"
          >
            <span className="flex items-center gap-2.5">
              <Monitor className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span>专属电脑</span>
            </span>
            <Switch
              id={`${ids}-own-computer`}
              checked={computerMode === "dedicated"}
              disabled={saving}
              onCheckedChange={(checked) => {
                const nextMode: ComputerMode = checked ? "dedicated" : "team";
                setComputerMode(nextMode);
                void commitPatch({ computerMode: nextMode });
              }}
            />
          </label>
          <NavRow
            testId="bot-nav-advanced"
            icon={SlidersHorizontal}
            label="高级"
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
              <Bell className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span>通知我</span>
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
          此选择在你的所有设备上同步生效，助手完成任务或需要确认时会提醒你。
        </p>
      </section>

      {error ? <p className="px-1 text-body-sm text-destructive">{error}</p> : null}
    </div>
  );
}
