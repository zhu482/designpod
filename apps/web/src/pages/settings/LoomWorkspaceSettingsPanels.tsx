import {
  BotAvatar,
  Button,
  Input,
  OptionSelect,
  Spinner,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  HardDrive,
  LayoutGrid,
  RefreshCw,
  Square,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { AuditLog } from "../../components/audit/AuditLog";
import { AccountDataSettings } from "../../components/settings/AccountDataSettings";
import {
  SETTINGS_PILL_BUTTON,
  SETTINGS_SELECT_PILL,
  SettingsGroup,
  SettingsRow,
} from "../../components/settings/SettingsRows";
import { OrganizationMembersSettings } from "../../components/spaces/OrganizationMembersSettings";
import type {
  LoomPersonalityLanguage,
  LoomPersonalityTone,
  LoomPersonalityVerbosity,
  LoomStorageCategory,
  LoomWorkspaceSettings,
} from "../../lib/loom/loom-api-client";
import { loomWorkspaceSettingsApi } from "../../lib/loom/loom-api-client";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { organizationsQuery, useOrganizations } from "../../lib/spaces/organizations";

const WORKSPACE_SETTINGS_QUERY_KEY = ["loom-workspace-settings"] as const;
const WORKSPACE_STORAGE_QUERY_KEY = ["loom-workspace-storage"] as const;

function SettingLabel({
  htmlFor,
  title,
  description,
}: {
  htmlFor?: string;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      {htmlFor ? (
        <label
          htmlFor={htmlFor}
          className="block cursor-pointer text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
        </label>
      ) : (
        <div className="text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </div>
      )}
      {description ? (
        <p className="text-[12px] leading-[18px] text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit += 1;
  }
  const fixed = unit === 0 ? String(Math.round(val)) : val >= 100 ? val.toFixed(0) : val.toFixed(1);
  return `${fixed} ${units[unit]}`;
}

function formatRelativeTime(isoOrMs: string | number): string {
  const ts = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts)) return "刚刚";
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(ts).toLocaleDateString();
}

const DEFAULT_LOCAL_SETTINGS: LoomWorkspaceSettings = {
  personality: {
    tone: "balanced",
    verbosity: "balanced",
    language: "auto",
    customInstructions: "",
  },
  botDefaults: {
    replyMode: "chat",
    computerMode: "team",
    notifyOnFinish: true,
    dailyCheckIns: true,
    defaultInstructions: "",
  },
  browserProfiles: {
    isolationMode: "per_bot",
    persistCookies: true,
    blockPopups: true,
  },
  updatedAt: new Date(0).toISOString(),
};

function useLoomWorkspaceSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: WORKSPACE_SETTINGS_QUERY_KEY,
    queryFn: () => loomWorkspaceSettingsApi.getSettings(),
    staleTime: 10_000,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function savePatch(patch: {
    personality?: Partial<LoomWorkspaceSettings["personality"]>;
    botDefaults?: Partial<LoomWorkspaceSettings["botDefaults"]>;
    browserProfiles?: Partial<LoomWorkspaceSettings["browserProfiles"]>;
  }) {
    setSaving(true);
    setSaveError(null);
    const current = query.data ?? DEFAULT_LOCAL_SETTINGS;
    const optimistic: LoomWorkspaceSettings = {
      personality: { ...current.personality, ...patch.personality },
      botDefaults: { ...current.botDefaults, ...patch.botDefaults },
      browserProfiles: { ...current.browserProfiles, ...patch.browserProfiles },
      updatedAt: new Date().toISOString(),
    };
    queryClient.setQueryData(WORKSPACE_SETTINGS_QUERY_KEY, optimistic);
    try {
      const saved = await loomWorkspaceSettingsApi.saveSettings(patch);
      queryClient.setQueryData(WORKSPACE_SETTINGS_QUERY_KEY, saved);
    } catch (err) {
      setSaveError(errorText(err, "保存设置失败，请重试。"));
    } finally {
      setSaving(false);
    }
  }

  return {
    settings: query.data ?? DEFAULT_LOCAL_SETTINGS,
    loading: query.isLoading,
    saving,
    saveError,
    savePatch,
  };
}

/** 1. Workspace General: clean current workspace/organization name editor (no redundant links or Spaces clutter). */
export function LoomWorkspaceGeneralPanel({
  onBusyChange,
}: {
  spaces?: { id: string; name: string }[];
  onOpenSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { organizations, activeOrganizationId } = useOrganizations();
  const organization = organizations.find((candidate) => candidate.id === activeOrganizationId);
  if (!organization) return null;
  return (
    <WorkspaceGeneralEditor
      key={organization.id}
      organization={organization}
      onBusyChange={onBusyChange}
    />
  );
}

function WorkspaceGeneralEditor({
  organization,
  onBusyChange,
}: {
  organization: { id: string; name: string; canManage: boolean };
  onBusyChange?: (busy: boolean) => void;
}) {
  const userId = useQueryUserId();
  const nameId = useId();
  const [draft, setDraft] = useState(organization.name);

  useEffect(() => {
    setDraft(organization.name);
  }, [organization.name]);

  const rename = useSave({
    save: (name: string, rpc) =>
      rpc.organizations.rename({ organizationId: organization.id, name }),
    stale: [organizationsQuery(userId).queryKey],
    onSaved: (_renamed, name) => setDraft(name),
  });

  useEffect(() => {
    onBusyChange?.(rename.pending);
  }, [rename.pending, onBusyChange]);

  function saveName() {
    if (rename.pending) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === organization.name) {
      setDraft(organization.name);
      rename.reset();
      return;
    }
    rename.run(trimmed);
  }

  return (
    <div className="space-y-6" data-testid="loom-workspace-general-panel">
      <SettingsGroup title="工作区信息">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={organization.canManage ? nameId : undefined}
              title="名称"
              description="显示在左上角与工作区切换菜单中的名称。"
            />
          }
          control={
            organization.canManage ? (
              <Input
                id={nameId}
                className="w-56"
                maxLength={60}
                value={draft}
                disabled={rename.pending}
                onChange={(event) => {
                  setDraft(event.target.value);
                  rename.reset();
                }}
                onBlur={saveName}
                onKeyDown={(event) => {
                  if (event.key === "Escape") event.stopPropagation();
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") {
                    setDraft(organization.name);
                    rename.reset();
                  }
                }}
              />
            ) : (
              <p className="break-words text-body text-foreground">{organization.name}</p>
            )
          }
        >
          {rename.error ? (
            <p role="alert" className="pt-2 text-body-sm text-destructive">
              {errorText(rename.error)}
            </p>
          ) : null}
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}

const STYLE_PRESETS: ReadonlyArray<{
  id: "balanced" | "concise" | "direct" | "warm";
  label: string;
  tone: LoomPersonalityTone;
  verbosity: LoomPersonalityVerbosity;
}> = [
  { id: "balanced", label: "均衡自然", tone: "balanced", verbosity: "balanced" },
  { id: "concise", label: "简练直白", tone: "concise", verbosity: "short" },
  { id: "direct", label: "专业详尽", tone: "direct", verbosity: "detailed" },
  { id: "warm", label: "温暖协作", tone: "warm", verbosity: "balanced" },
];

function resolveStylePresetId(
  tone: LoomPersonalityTone,
  verbosity: LoomPersonalityVerbosity,
): "balanced" | "concise" | "direct" | "warm" {
  if (tone === "concise") return "concise";
  if (tone === "direct") return "direct";
  if (tone === "warm") return "warm";
  if (verbosity === "short") return "concise";
  if (verbosity === "detailed") return "direct";
  return "balanced";
}

/** 2. Unified Bot Defaults (style, language, global instructions, and finish notification). */
export function LoomBotDefaultsPanel() {
  const { settings, saving, saveError, savePatch } = useLoomWorkspaceSettings();
  const [customDraft, setCustomDraft] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<string | null>(null);

  const langId = useId();
  const customId = useId();
  const notifyId = useId();

  // Merge legacy `botDefaults.defaultInstructions` cleanly so existing user text is never lost.
  const storedInstructions =
    settings.personality.customInstructions.trim() !== ""
      ? settings.personality.customInstructions
      : settings.botDefaults.defaultInstructions;
  const displayedInstructions = customDraft ?? storedInstructions;
  const activeStyleId = resolveStylePresetId(
    settings.personality.tone,
    settings.personality.verbosity,
  );

  async function saveGlobalInstructions(nextText: string) {
    await savePatch({
      personality: { customInstructions: nextText },
      ...(settings.botDefaults.defaultInstructions
        ? { botDefaults: { defaultInstructions: "" } }
        : {}),
    });
    setCustomDraft(null);
  }

  async function applyToExistingBots() {
    setApplying(true);
    setApplyResult(null);
    try {
      if (customDraft !== null && customDraft !== storedInstructions) {
        await saveGlobalInstructions(customDraft);
      } else if (
        settings.personality.customInstructions.trim() === "" &&
        settings.botDefaults.defaultInstructions.trim() !== ""
      ) {
        await saveGlobalInstructions(settings.botDefaults.defaultInstructions);
      }
      const res = await loomWorkspaceSettingsApi.applyPersonality();
      setApplyResult(`已同步到 ${res.updatedCount} 位助手`);
    } catch (err) {
      setApplyResult(errorText(err, "同步失败"));
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="loom-bot-defaults-panel">
      <SettingsGroup
        title={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>沟通风格与全局指令</span>
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-primary px-3.5 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              disabled={applying || saving}
              data-testid="personality-apply-all-btn"
              onClick={() => void applyToExistingBots()}
            >
              {applying ? "同步中…" : "同步到现有助手"}
            </Button>
          </div>
        }
      >
        {applyResult ? (
          <div className="border-b border-border/50 bg-emerald-500/8 px-6 py-2.5 text-[12px] text-emerald-700 dark:text-emerald-300">
            {applyResult}
          </div>
        ) : null}

        <SettingsRow
          label={
            <SettingLabel
              title="表达风格"
              description="统一设定助手默认的回复语气与详略程度。"
            />
          }
          control={
            <ToggleGroup
              aria-label="表达风格"
              data-testid="personality-tone-group"
              value={[activeStyleId]}
              onValueChange={([next]) => {
                const preset = STYLE_PRESETS.find((item) => item.id === next);
                if (preset) {
                  void savePatch({
                    personality: { tone: preset.tone, verbosity: preset.verbosity },
                  });
                }
              }}
              spacing={1}
              variant="segmented"
              className="flex flex-wrap rounded-full border border-border/60 bg-secondary/80 p-1"
            >
              {STYLE_PRESETS.map((preset) => (
                <ToggleGroupItem key={preset.id} value={preset.id}>
                  {preset.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={langId}
              title="默认回复语言"
              description="自动跟随你的提问语言，或固定使用指定语言回答。"
            />
          }
          control={
            <OptionSelect
              id={langId}
              data-testid="personality-language-select"
              className={`w-48 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={settings.personality.language}
              onValueChange={(value) =>
                void savePatch({ personality: { language: value as LoomPersonalityLanguage } })
              }
              options={[
                { value: "auto", label: "跟随提问语言" },
                { value: "zh-CN", label: "简体中文" },
                { value: "en", label: "English" },
              ]}
            />
          }
        />

        <div className="space-y-3 p-6">
          <SettingLabel
            htmlFor={customId}
            title="全局默认指令"
            description="新建助手时自动带入，点右上角「同步到现有助手」可批量应用（单个助手里仍可随时覆盖）。"
          />
          <textarea
            id={customId}
            rows={4}
            data-testid="personality-custom-instructions"
            value={displayedInstructions}
            placeholder="例如：优先给结论再给细节；涉及代码改动前先列出影响面…"
            onChange={(e) => setCustomDraft(e.target.value)}
            onBlur={() => {
              if (customDraft !== null && customDraft !== storedInstructions) {
                void saveGlobalInstructions(customDraft);
              }
            }}
            className="w-full resize-none rounded-2xl border border-border/70 bg-secondary/60 p-3 text-[14px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-primary px-4 py-1.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              disabled={saving}
              data-testid="personality-save-btn"
              onClick={() => void saveGlobalInstructions(displayedInstructions)}
            >
              {saving ? "保存中…" : "保存指令"}
            </Button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="任务提醒">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={notifyId}
              title="长任务完成提醒"
              description="新助手完成耗时较长的任务后主动发送完成通知。"
            />
          }
          control={
            <Switch
              id={notifyId}
              data-testid="bot-defaults-notify-toggle"
              checked={settings.botDefaults.notifyOnFinish}
              onCheckedChange={(checked) =>
                void savePatch({ botDefaults: { notifyOnFinish: checked } })
              }
            />
          }
        />
      </SettingsGroup>

      {saveError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {saveError}
        </p>
      ) : null}
    </div>
  );
}

/** Kept as an alias so existing imports and tests stay compatible. */
export function LoomPersonalityPanel() {
  return <LoomBotDefaultsPanel />;
}

/** 4. Browser Profiles & Trusted Sites. */
export function LoomBrowserProfilesPanel() {
  const { settings, saveError, savePatch } = useLoomWorkspaceSettings();
  const isoId = useId();
  const cookieId = useId();
  const popupId = useId();

  return (
    <div className="space-y-6" data-testid="loom-browser-profiles-panel">
      <SettingsGroup title="浏览器配置文件策略">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={isoId}
              title="会话配置模式"
              description="按助手独立保存登录态，或同一工作区内所有助手共用一份浏览器会话。"
            />
          }
          control={
            <OptionSelect
              id={isoId}
              data-testid="browser-profiles-isolation-select"
              className={`w-48 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={settings.browserProfiles.isolationMode}
              onValueChange={(value) =>
                void savePatch({
                  browserProfiles: { isolationMode: value as "shared" | "per_bot" },
                })
              }
              options={[
                { value: "per_bot", label: "每个助手独立配置" },
                { value: "shared", label: "工作区共享同一配置" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={cookieId}
              title="记住站点登录态（Cookies）"
              description="跨对话保留已授权网页的登录状态，免去每次重新扫码登录。"
            />
          }
          control={
            <Switch
              id={cookieId}
              checked={settings.browserProfiles.persistCookies}
              onCheckedChange={(checked) =>
                void savePatch({ browserProfiles: { persistCookies: checked } })
              }
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={popupId}
              title="拦截非预期弹窗"
              description="自动屏蔽第三方网页主动弹出的广告框与跳转窗口。"
            />
          }
          control={
            <Switch
              id={popupId}
              checked={settings.browserProfiles.blockPopups}
              onCheckedChange={(checked) =>
                void savePatch({ browserProfiles: { blockPopups: checked } })
              }
            />
          }
        />
      </SettingsGroup>

      {saveError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {saveError}
        </p>
      ) : null}
    </div>
  );
}

/** 5. Published Pages & Sites Management. */
export function LoomSitesSettingsPanel() {
  const queries = useSpaceQueries();
  const pagesQuery = useQuery(queries.pages.list.queryOptions({ input: { limit: 30 } }));
  const items = pagesQuery.data?.items ?? [];
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function pageUrl(id: string): string {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/app/artifacts/${id}`;
  }

  async function copyLink(id: string) {
    try {
      await navigator.clipboard.writeText(pageUrl(id));
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore restricted clipboard environments.
    }
  }

  const visibilityLabel = (v: string) =>
    v === "link" ? "公开链接访问" : v === "people" ? "空间成员可见" : "仅自己可见";

  return (
    <div className="space-y-6" data-testid="loom-sites-settings-panel">
      <SettingsGroup
        title={
          <div className="flex items-center justify-between gap-2">
            <span>已生成页面与托管站点</span>
            <span className="text-caption font-normal text-muted-foreground tabular-nums">
              {items.length} 个
            </span>
          </div>
        }
      >
        {pagesQuery.isLoading ? (
          <div className="flex items-center gap-2 px-5 py-4 text-[13px] text-muted-foreground">
            <Spinner className="size-4" />
            <span>正在读取页面列表…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex items-center gap-2.5 px-5 py-4 text-[13px] text-muted-foreground">
            <LayoutGrid className="size-4 shrink-0" />
            <span>当前工作区还没有托管页面，助手生成的交互页与站点会集中显示在这里。</span>
          </div>
        ) : (
          items.map((item) => (
            <SettingsRow
              key={item.id}
              label={
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-[14px] font-semibold text-foreground">
                    {item.title || "未命名页面"}
                  </div>
                  <div className="truncate text-[12px] text-muted-foreground">
                    {visibilityLabel(item.visibility)} · v{item.currentVersion} · 更新于{" "}
                    {formatRelativeTime(item.updatedAt)}
                  </div>
                </div>
              }
              control={
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className={SETTINGS_PILL_BUTTON}
                    onClick={() => void copyLink(item.id)}
                  >
                    {copiedId === item.id ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedId === item.id ? "已复制" : "复制链接"}</span>
                  </Button>
                </div>
              }
            />
          ))
        )}
      </SettingsGroup>
    </div>
  );
}

/** 7. Direct Members Panel (surfaced out of Organization subpage). */
export function LoomMembersDirectPanel() {
  const { organizations, activeOrganizationId } = useOrganizations();
  const org = organizations.find((c) => c.id === activeOrganizationId) ?? organizations[0];
  if (!org) {
    return (
      <div
        data-testid="loom-members-empty"
        className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-[13px] text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
      >
        当前处于个人工作区，暂无团队组织成员。创建或加入组织后，可在这里管理成员角色与邀请。
      </div>
    );
  }
  return <OrganizationMembersSettings organization={org} />;
}

/** 8. Direct Audit Log Panel (surfaced out of Organization menu). */
export function LoomAuditLogDirectPanel() {
  const { organizations, activeOrganizationId } = useOrganizations();
  const org = organizations.find((c) => c.id === activeOrganizationId) ?? organizations[0];
  if (!org) {
    return (
      <div
        data-testid="loom-audit-empty"
        className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-[13px] text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
      >
        加入或创建组织工作区后，可在这里查看完整的操作日志与审计导出。
      </div>
    );
  }
  return <AuditLog organizationId={org.id} spaceId={org.defaultSpaceId} />;
}

const STORAGE_CATEGORY_COLORS: Record<LoomStorageCategory["key"], string> = {
  workspaces: "bg-sky-500",
  files: "bg-amber-500",
  logs: "bg-emerald-500",
  appData: "bg-slate-400 dark:bg-slate-500",
};

/** 9. Storage Panel (mirrors LOOM NEXT Storage view with live API stats + active runs stop). */
export function LoomStorageSettingsPanel() {
  const queryClient = useQueryClient();
  const storageQuery = useQuery({
    queryKey: WORKSPACE_STORAGE_QUERY_KEY,
    queryFn: () => loomWorkspaceSettingsApi.getStorage(),
    staleTime: 5_000,
  });
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);

  async function handleStopRun(runId: string) {
    setStoppingRunId(runId);
    try {
      await loomWorkspaceSettingsApi.stopRun({ runId });
      await queryClient.invalidateQueries({ queryKey: WORKSPACE_STORAGE_QUERY_KEY });
    } finally {
      setStoppingRunId(null);
    }
  }

  const snapshot = storageQuery.data;

  return (
    <div className="space-y-6" data-testid="loom-storage-panel">
      {/* 后台进程 / 运行中任务 */}
      <SettingsGroup title="后台进程">
        {storageQuery.isLoading && !snapshot ? (
          <div className="flex items-center gap-2 px-5 py-4 text-[13px] text-muted-foreground">
            <Spinner className="size-4" />
            <span>正在检测运行中的任务与进程…</span>
          </div>
        ) : !snapshot || snapshot.activeRuns.length === 0 ? (
          <div className="px-5 py-4 text-[13px] text-muted-foreground">
            当前没有运行中的后台助手任务或驻留进程。
          </div>
        ) : (
          snapshot.activeRuns.map((run) => (
            <SettingsRow
              key={run.runId}
              label={
                <div className="flex items-center gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-300">
                    <HardDrive className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-foreground">
                      {run.botName} · {run.trigger}
                    </div>
                    <div className="truncate text-[12px] text-muted-foreground">
                      状态：{run.status} · 启动于 {formatRelativeTime(run.startedAt)}
                    </div>
                  </div>
                </div>
              }
              control={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className={SETTINGS_PILL_BUTTON}
                  disabled={stoppingRunId === run.runId}
                  data-testid={`storage-stop-run-${run.runId}`}
                  onClick={() => void handleStopRun(run.runId)}
                >
                  <Square className="size-3 fill-current" />
                  <span>{stoppingRunId === run.runId ? "停止中…" : "停止"}</span>
                </Button>
              }
            />
          ))
        )}
      </SettingsGroup>

      {/* 存储总览与分段条 */}
      <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-muted-foreground">工作区已占用空间</div>
            <div
              data-testid="storage-total-bytes"
              className="mt-1 font-mono text-[28px] leading-tight font-bold tracking-tight text-foreground tabular-nums"
            >
              {snapshot ? formatBytes(snapshot.totalBytes) : "—"}
            </div>
            <div className="mt-1 text-[12px] text-muted-foreground">
              统计于 {snapshot ? formatRelativeTime(snapshot.computedAt) : "—"}
              {snapshot?.diskFreeBytes !== null && snapshot?.diskFreeBytes !== undefined
                ? ` · 该磁盘剩余 ${formatBytes(snapshot.diskFreeBytes)}`
                : ""}
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            disabled={storageQuery.isFetching}
            data-testid="storage-recalculate-btn"
            onClick={() => void storageQuery.refetch()}
          >
            <RefreshCw className={`size-3.5 ${storageQuery.isFetching ? "animate-spin" : ""}`} />
            <span>{storageQuery.isFetching ? "统计中…" : "重新统计"}</span>
          </Button>
        </div>

        {/* Multi-segment breakdown bar */}
        <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-secondary">
          {(snapshot?.categories ?? []).map((cat) => {
            if (cat.percent <= 0) return null;
            return (
              <div
                key={cat.key}
                title={`${cat.label}：${formatBytes(cat.bytes)} (${cat.percent}%)`}
                style={{ width: `${Math.max(cat.percent, 1.5)}%` }}
                className={`h-full transition-all duration-300 ${STORAGE_CATEGORY_COLORS[cat.key]}`}
              />
            );
          })}
        </div>

        {/* Legend grid */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(snapshot?.categories ?? []).map((cat) => (
            <div key={cat.key} className="flex items-center justify-between gap-3 text-[12px]">
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <span
                  className={`size-2.5 shrink-0 rounded-full ${STORAGE_CATEGORY_COLORS[cat.key]}`}
                />
                <span className="truncate">{cat.label}</span>
              </span>
              <span className="shrink-0 font-mono text-foreground tabular-nums">
                {formatBytes(cat.bytes)}{" "}
                <span className="text-muted-foreground">{cat.percent}%</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 按助手占用 */}
      <SettingsGroup title="助手">
        {!snapshot || snapshot.bots.length === 0 ? (
          <div className="px-5 py-4 text-[13px] text-muted-foreground">暂无助手存储记录。</div>
        ) : (
          snapshot.bots.map((bot) => (
            <SettingsRow
              key={bot.botId}
              label={
                <div className="flex items-center gap-3">
                  <BotAvatar
                    avatarSet={(bot.avatarSet as "organic" | "rakazo") ?? "organic"}
                    color={bot.color}
                    identity={bot.botId}
                    size={28}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-semibold text-foreground">
                      {bot.name}
                    </div>
                    <div className="text-[12px] text-muted-foreground">
                      {bot.fileCount} 个文件 · {bot.threadCount} 个对话
                    </div>
                  </div>
                </div>
              }
              control={
                <div className="flex items-center gap-3">
                  <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-secondary sm:block">
                    <div
                      style={{
                        width: `${Math.min(100, Math.max(bot.percent, bot.bytes > 0 ? 4 : 0))}%`,
                      }}
                      className="h-full rounded-full bg-primary/75"
                    />
                  </div>
                  <div className="text-right font-mono text-[12px] tabular-nums">
                    <div className="font-medium text-foreground">{formatBytes(bot.bytes)}</div>
                    <div className="text-[11px] text-muted-foreground">{bot.percent}%</div>
                  </div>
                </div>
              }
            />
          ))
        )}
      </SettingsGroup>

      {/* 最大的对话 */}
      <SettingsGroup title="最大的对话">
        {!snapshot || snapshot.largestThreads.length === 0 ? (
          <div className="px-5 py-4 text-[13px] text-muted-foreground">暂无对话占用数据。</div>
        ) : (
          snapshot.largestThreads.map((th) => (
            <SettingsRow
              key={th.threadId}
              label={
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-[13px] font-semibold text-foreground">
                    {th.title}
                  </div>
                  <div className="truncate text-[12px] text-muted-foreground">
                    {th.botName} · {th.fileCount} 个文件 · {th.messageCount} 条消息
                  </div>
                </div>
              }
              control={
                <span className="font-mono text-[12px] font-medium text-foreground tabular-nums">
                  {formatBytes(th.bytes)}
                </span>
              }
            />
          ))
        )}
      </SettingsGroup>
    </div>
  );
}

/** 10. Remote Desktop & Cloud Sandbox panel in Workspace System group. */
export function LoomRemoteDesktopPanel({
  showComputer,
  children,
}: {
  showComputer: boolean;
  children?: ReactNode;
}) {
  const hasServerSwitch = Boolean(desktopBridge()?.server?.change);

  return (
    <div className="space-y-6" data-testid="loom-remote-desktop-panel">
      {!showComputer && !hasServerSwitch ? (
        <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-[13px] text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
          当前工作区尚未配置远程云端桌面或配对电脑；连接桌面端或云主机提供商后即可在这里统一分配。
        </div>
      ) : null}

      {children}

      {hasServerSwitch ? (
        <SettingsGroup title="远程主机连接">
          <SettingsRow
            label={
              <SettingLabel
                title="切换工作区主机"
                description="切换当前桌面端连接的远程或本地主机地址。"
              />
            }
            control={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="rounded-full"
                onClick={() => void desktopBridge()?.server?.change()}
              >
                切换主机
              </Button>
            }
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}

/** 10. Merged Import, Migration & Export Panel. */
export function LoomMigrationPanel({
  onAccountImported,
  onImportAgent,
}: {
  onAccountImported?: () => Promise<void>;
  onImportAgent?: () => void;
}) {
  return (
    <div className="space-y-6" data-testid="loom-migration-panel">
      <SettingsGroup title="备份导出与导入">
        <AccountDataSettings onImported={onAccountImported} onImportAgent={onImportAgent} />
      </SettingsGroup>
    </div>
  );
}
