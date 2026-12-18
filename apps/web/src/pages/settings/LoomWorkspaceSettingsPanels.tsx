import {
  BotAvatar,
  Button,
  Input,
  OptionSelect,
  Spinner,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@designpod/ui-web";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, HardDrive, LayoutGrid, RefreshCw, Square, Trash2 } from "lucide-react";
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
import { JoinTeamDialog } from "../../components/spaces/JoinTeamDialog";
import { OrganizationMembersSettings } from "../../components/spaces/OrganizationMembersSettings";
import type {
  LoomPersonalityLanguage,
  LoomPersonalityTone,
  LoomPersonalityVerbosity,
  LoomStorageCategory,
  LoomWorkspaceMediaOverrides,
  LoomWorkspaceSettings,
} from "../../lib/loom/loom-api-client";
import {
  loomMediaApi,
  loomUserChromeApi,
  loomWorkspaceSettingsApi,
} from "../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../lib/loom/loom-query-keys";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { organizationsQuery, useOrganizations } from "../../lib/spaces/organizations";
import type { LoomMediaModalityTab } from "../model-settings/LoomMediaConfigSection";
import { collectReadyModelsForSurface } from "../model-settings/LoomMediaConfigSection";
import { MediaModelRoleList } from "../model-settings/MediaModelRoleList";
import type { SettingsSpace } from "../shell/create-delete-dialogs";
import { DeleteSpaceDialog } from "../shell/create-delete-dialogs";
import { SpaceSettingOverrides } from "./SpaceSettingOverrides";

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
          className="block cursor-pointer text-body leading-[20px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
        </label>
      ) : (
        <div className="text-body leading-[20px] font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </div>
      )}
      {description ? (
        <p className="text-label leading-[18px] text-muted-foreground">{description}</p>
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
  if (!Number.isFinite(ts)) return coreT`just now`;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return coreT`just now`;
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return coreT`${mins} min ago`;
  }
  if (diffSec < 86_400) {
    const hours = Math.floor(diffSec / 3600);
    return coreT`${hours} hr ago`;
  }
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
    defaultBrowser: "builtin",
    userChromeCdp: "",
    isolationMode: "per_bot",
    persistCookies: true,
    blockPopups: true,
  },
  updatedAt: new Date(0).toISOString(),
};

function workspaceSettingsKey(spaceId?: string | null) {
  return [...WORKSPACE_SETTINGS_QUERY_KEY, spaceId ?? "selected"] as const;
}

function workspaceStorageKey(spaceId?: string | null) {
  return [...WORKSPACE_STORAGE_QUERY_KEY, spaceId ?? "selected"] as const;
}

function useLoomWorkspaceSettings(spaceId?: string | null) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const queryKey = workspaceSettingsKey(spaceId);
  const query = useQuery({
    queryKey,
    queryFn: () =>
      spaceId
        ? loomWorkspaceSettingsApi.getSettings(spaceId)
        : loomWorkspaceSettingsApi.getSettings(),
    staleTime: 10_000,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function savePatch(patch: {
    personality?: Partial<LoomWorkspaceSettings["personality"]>;
    botDefaults?: Partial<LoomWorkspaceSettings["botDefaults"]>;
    browserProfiles?: Partial<LoomWorkspaceSettings["browserProfiles"]>;
    mediaOverrides?: Partial<LoomWorkspaceMediaOverrides>;
  }) {
    setSaving(true);
    setSaveError(null);
    const current = query.data ?? DEFAULT_LOCAL_SETTINGS;
    const nextOverrides: LoomWorkspaceMediaOverrides = {
      enabled: current.mediaOverrides?.enabled ?? false,
      defaultImageModel: current.mediaOverrides?.defaultImageModel ?? null,
      defaultVideoModel: current.mediaOverrides?.defaultVideoModel ?? null,
      defaultMusicModel: current.mediaOverrides?.defaultMusicModel ?? null,
      fallbackImageModels: current.mediaOverrides?.fallbackImageModels ?? [],
      fallbackVideoModels: current.mediaOverrides?.fallbackVideoModels ?? [],
      fallbackMusicModels: current.mediaOverrides?.fallbackMusicModels ?? [],
      ...patch.mediaOverrides,
    };
    const optimistic: LoomWorkspaceSettings = {
      personality: { ...current.personality, ...patch.personality },
      botDefaults: { ...current.botDefaults, ...patch.botDefaults },
      browserProfiles: { ...current.browserProfiles, ...patch.browserProfiles },
      mediaOverrides: nextOverrides,
      updatedAt: new Date().toISOString(),
    };
    queryClient.setQueryData(queryKey, optimistic);
    try {
      const saved = spaceId
        ? await loomWorkspaceSettingsApi.saveSettings(patch, spaceId)
        : await loomWorkspaceSettingsApi.saveSettings(patch);
      queryClient.setQueryData(queryKey, saved);
    } catch (err) {
      queryClient.setQueryData(queryKey, current);
      setSaveError(errorText(err, t`Failed to save settings. Please try again.`));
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

const WORKSPACE_MEDIA_SURFACES: ReadonlyArray<{
  surface: LoomMediaModalityTab;
  title: ReturnType<typeof msg>;
  defaultKey: "defaultImageModel" | "defaultVideoModel" | "defaultMusicModel";
  fallbackKey: "fallbackImageModels" | "fallbackVideoModels" | "fallbackMusicModels";
}> = [
  {
    surface: "image",
    title: msg`Default image model`,
    defaultKey: "defaultImageModel",
    fallbackKey: "fallbackImageModels",
  },
  {
    surface: "video",
    title: msg`Default video model`,
    defaultKey: "defaultVideoModel",
    fallbackKey: "fallbackVideoModels",
  },
  {
    surface: "music",
    title: msg`Default music model`,
    defaultKey: "defaultMusicModel",
    fallbackKey: "fallbackMusicModels",
  },
];

/**
 * Allows the current workspace to either inherit global media defaults/backups or pick
 * workspace-specific default & fallback models from the global ready pool without duplicating keys.
 */
export function LoomWorkspaceMediaOverridesCard({ spaceId }: { spaceId?: string | null }) {
  const { t, i18n } = useLingui();
  const { settings, saving, saveError, savePatch } = useLoomWorkspaceSettings(spaceId);
  const overrideToggleId = useId();
  const overrides = settings.mediaOverrides ?? { enabled: false };
  const enabled = Boolean(overrides.enabled);

  const mediaQuery = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.workspaceMediaCatalog,
    queryFn: async () => {
      const [models, config] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(false),
      ]);
      return { models, config };
    },
    staleTime: 30_000,
    retry: false,
  });

  const mediaModels = mediaQuery.data?.models ?? null;
  const mediaConfig = mediaQuery.data?.config ?? null;

  return (
    <SettingsGroup
      title={t`Default Models · Creative`}
      data-testid="loom-workspace-media-overrides"
    >
      <SettingsRow
        label={
          <SettingLabel
            htmlFor={overrideToggleId}
            title={t`Override for this workspace`}
            description={t`When off, uses global defaults from Providers. When on, reuses ready global keys and overrides defaults and fallbacks for this workspace.`}
          />
        }
        control={
          <Switch
            id={overrideToggleId}
            data-testid="workspace-media-override-toggle"
            checked={enabled}
            disabled={saving}
            onCheckedChange={(checked) =>
              void savePatch({ mediaOverrides: { ...overrides, enabled: checked } })
            }
          />
        }
      />

      {enabled && mediaModels && mediaConfig
        ? WORKSPACE_MEDIA_SURFACES.map(({ surface, title, defaultKey, fallbackKey }) => {
            const catalogModels =
              surface === "image"
                ? mediaModels.image
                : surface === "video"
                  ? mediaModels.video
                  : (mediaModels.music ?? []);
            const readyOptions = collectReadyModelsForSurface(surface, mediaModels, mediaConfig);
            return (
              <MediaModelRoleList
                key={surface}
                surface={surface}
                title={i18n._(title)}
                autoLabel={t`Follow global default`}
                readyOptions={readyOptions}
                catalogModels={catalogModels}
                providers={mediaModels.providers}
                defaultModel={overrides[defaultKey]}
                fallbackModels={overrides[fallbackKey] ?? []}
                saving={saving}
                testIdPrefix="workspace-media"
                onChangeDefault={(nextDefault, nextFallbacks) =>
                  void savePatch({
                    mediaOverrides: {
                      ...overrides,
                      [defaultKey]: nextDefault,
                      ...(nextFallbacks !== undefined ? { [fallbackKey]: nextFallbacks } : {}),
                    },
                  })
                }
                onChangeFallbacks={(nextFallbacks) =>
                  void savePatch({
                    mediaOverrides: {
                      ...overrides,
                      [fallbackKey]: nextFallbacks,
                    },
                  })
                }
              />
            );
          })
        : null}

      {saveError ? (
        <p role="alert" className="px-4 pb-3 text-body-sm text-destructive">
          {saveError}
        </p>
      ) : null}
    </SettingsGroup>
  );
}

/** 1. Workspace Overview: name, media routing overrides, chat/voice/approval/vault overrides, and delete action. */
export function LoomWorkspaceGeneralPanel({
  space,
  onRenameSpace,
  onDeleteSpace,
  onClose,
  onBusyChange,
}: {
  space?: SettingsSpace | null;
  spaces?: { id: string; name: string }[];
  onOpenSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { organizations, activeOrganizationId } = useOrganizations();
  const organization = organizations.find((candidate) => candidate.id === activeOrganizationId);

  if (space) {
    return (
      <WorkspaceSpaceOverview
        key={space.id}
        space={space}
        onRenameSpace={onRenameSpace}
        onDeleteSpace={onDeleteSpace}
        onClose={onClose}
        onBusyChange={onBusyChange}
      />
    );
  }

  return (
    <div className="space-y-6" data-testid="loom-workspace-general-panel">
      {organization ? (
        <WorkspaceGeneralEditor
          key={organization.id}
          organization={organization}
          onBusyChange={onBusyChange}
        />
      ) : null}
    </div>
  );
}

function WorkspaceSpaceOverview({
  space,
  onRenameSpace,
  onDeleteSpace,
  onClose,
  onBusyChange,
}: {
  space: SettingsSpace;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const nameId = useId();
  const [draft, setDraft] = useState(space.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [overridesBusy, setOverridesBusy] = useState(false);

  useEffect(() => {
    setDraft(space.name);
  }, [space.name]);

  const rename = useSave({
    save: (nextName: string, client) =>
      onRenameSpace ? onRenameSpace(space.id, nextName, client) : Promise.resolve(),
    onSaved: (_res, nextName) => setDraft(nextName),
  });

  useEffect(() => {
    onBusyChange?.(rename.pending || overridesBusy);
  }, [rename.pending, overridesBusy, onBusyChange]);

  function saveName() {
    if (rename.pending) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === space.name) {
      setDraft(space.name);
      rename.reset();
      return;
    }
    rename.run(trimmed);
  }

  return (
    <div className="space-y-6" data-testid="loom-workspace-general-panel">
      {space.canRename ? (
        <SettingsGroup title={t`Workspace Info`}>
          <SettingsRow
            label={
              <SettingLabel
                htmlFor={nameId}
                title={t`Name`}
                description={t`Shown in the top-left corner and the workspace switcher menu.`}
              />
            }
            control={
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
                    setDraft(space.name);
                    rename.reset();
                  }
                }}
              />
            }
          >
            {rename.error ? (
              <p role="alert" className="pt-2 text-body-sm text-destructive">
                {errorText(rename.error)}
              </p>
            ) : null}
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      <SpaceSettingOverrides
        exclude={["models"]}
        hideUntilCustomized={false}
        onClose={onClose ?? (() => undefined)}
        onBusyChange={setOverridesBusy}
      />

      {space.canDelete && onDeleteSpace ? (
        <div>
          <Button
            type="button"
            variant="destructive-secondary"
            className="rounded-full px-4"
            onClick={() => setConfirmingDelete(true)}
          >
            <Trash2 data-icon="inline-start" />
            <span>{t`Delete this workspace`}</span>
          </Button>
          {confirmingDelete ? (
            <DeleteSpaceDialog
              space={space}
              onCancel={() => setConfirmingDelete(false)}
              onConfirm={() => onDeleteSpace(space.id)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function WorkspaceGeneralEditor({
  organization,
  onBusyChange,
}: {
  organization: { id: string; name: string; canManage: boolean };
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLingui();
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
      <SettingsGroup title={t`Workspace Info`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={organization.canManage ? nameId : undefined}
              title={t`Name`}
              description={t`Shown in the top-left corner and the workspace switcher menu.`}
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
  label: ReturnType<typeof msg>;
  tone: LoomPersonalityTone;
  verbosity: LoomPersonalityVerbosity;
}> = [
  { id: "balanced", label: msg`Balanced`, tone: "balanced", verbosity: "balanced" },
  { id: "concise", label: msg`Concise`, tone: "concise", verbosity: "short" },
  { id: "direct", label: msg`Thorough`, tone: "direct", verbosity: "detailed" },
  { id: "warm", label: msg`Warm`, tone: "warm", verbosity: "balanced" },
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

/** 2. Unified Bot Defaults (default models, style, language, global instructions, and finish notification). */
export function LoomBotDefaultsPanel({
  spaceId,
  showChatModelOverride = false,
  onClose,
  onBusyChange,
}: {
  spaceId?: string | null;
  showChatModelOverride?: boolean;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
} = {}) {
  const { t, i18n } = useLingui();
  const { settings, saving, saveError, savePatch } = useLoomWorkspaceSettings(spaceId);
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
      const res = spaceId
        ? await loomWorkspaceSettingsApi.applyPersonality(spaceId)
        : await loomWorkspaceSettingsApi.applyPersonality();
      setApplyResult(t`Synced to ${res.updatedCount} bots`);
    } catch (err) {
      setApplyResult(errorText(err, t`Sync failed`));
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="loom-bot-defaults-panel">
      {showChatModelOverride ? (
        <SpaceSettingOverrides
          include={["models"]}
          title={t`Default Models · Chat`}
          hideUntilCustomized={false}
          onClose={onClose ?? (() => undefined)}
          onBusyChange={onBusyChange}
        />
      ) : null}

      <LoomWorkspaceMediaOverridesCard spaceId={spaceId} />

      <SettingsGroup
        title={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t`Writing Style & Global Instructions`}</span>
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-primary px-3.5 py-1.5 text-label font-medium text-primary-foreground hover:bg-primary/90"
              disabled={applying || saving}
              data-testid="personality-apply-all-btn"
              onClick={() => void applyToExistingBots()}
            >
              {applying ? t`Syncing…` : t`Sync to existing bots`}
            </Button>
          </div>
        }
      >
        {applyResult ? (
          <div className="border-b border-border/50 bg-emerald-500/8 px-6 py-2.5 text-label text-emerald-700 dark:text-emerald-300">
            {applyResult}
          </div>
        ) : null}

        <SettingsRow
          label={
            <SettingLabel
              title={t`Writing style`}
              description={t`Set the default reply tone and verbosity for bots.`}
            />
          }
          control={
            <ToggleGroup
              aria-label={t`Writing style`}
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
                  {i18n._(preset.label)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={langId}
              title={t`Default reply language`}
              description={t`Follow your prompt language automatically, or lock to a specific language.`}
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
                { value: "auto", label: t`Match prompt language` },
                { value: "zh-CN", label: "简体中文" },
                { value: "en", label: "English" },
              ]}
            />
          }
        />

        <div className="space-y-3 p-6">
          <SettingLabel
            htmlFor={customId}
            title={t`Global default instructions`}
            description={t`Applied automatically to new bots; click "Sync to existing bots" above to apply in bulk (can still be overridden per bot).`}
          />
          <textarea
            id={customId}
            rows={4}
            data-testid="personality-custom-instructions"
            value={displayedInstructions}
            placeholder={t`e.g. Lead with the conclusion before details; list affected areas before making code changes…`}
            onChange={(e) => setCustomDraft(e.target.value)}
            onBlur={() => {
              if (customDraft !== null && customDraft !== storedInstructions) {
                void saveGlobalInstructions(customDraft);
              }
            }}
            className="w-full resize-none rounded-lg border border-input bg-secondary/60 p-3 text-body text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              className="rounded-full bg-primary px-4 py-1.5 text-label font-medium text-primary-foreground hover:bg-primary/90"
              disabled={saving}
              data-testid="personality-save-btn"
              onClick={() => void saveGlobalInstructions(displayedInstructions)}
            >
              {saving ? t`Saving…` : t`Save instructions`}
            </Button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t`Task Notifications`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={notifyId}
              title={t`Notify when long tasks finish`}
              description={t`Send a completion notification when new bots finish long-running tasks.`}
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
export function LoomBrowserProfilesPanel({ spaceId }: { spaceId?: string | null } = {}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { settings, saveError, savePatch } = useLoomWorkspaceSettings(spaceId);
  const defaultBrowserId = useId();
  const isoId = useId();
  const cookieId = useId();
  const popupId = useId();
  const defaultBrowser = settings.browserProfiles.defaultBrowser ?? "builtin";
  const [connectingChrome, setConnectingChrome] = useState(false);
  const [copiedInspectUrl, setCopiedInspectUrl] = useState(false);
  const showUserChromeControls = defaultBrowser === "user_chrome" || defaultBrowser === "auto";

  const userChromeStatusQuery = useQuery({
    queryKey: ["loom-user-chrome-status"] as const,
    queryFn: () => loomUserChromeApi.status(),
    enabled: showUserChromeControls,
    staleTime: 15_000,
    retry: false,
  });

  async function handleConnectChrome() {
    if (connectingChrome) return;
    setConnectingChrome(true);
    try {
      await queryClient.cancelQueries({ queryKey: ["loom-user-chrome-status"] });
      const next = await loomUserChromeApi.connect();
      await queryClient.cancelQueries({ queryKey: ["loom-user-chrome-status"] });
      queryClient.setQueryData(["loom-user-chrome-status"], next);
    } catch {
      void userChromeStatusQuery.refetch();
    } finally {
      setConnectingChrome(false);
    }
  }

  function handleCopyInspectUrl() {
    void navigator.clipboard?.writeText("chrome://inspect/#remote-debugging");
    setCopiedInspectUrl(true);
    window.setTimeout(() => setCopiedInspectUrl(false), 1800);
  }

  const chromeStatus = userChromeStatusQuery.data;
  const isConnected = Boolean(chromeStatus?.connected);
  const isWaitingApproval = connectingChrome || Boolean(chromeStatus?.approvalPending);
  const detectedName = chromeStatus?.detectedBrowser || chromeStatus?.browserName || "Chrome";

  return (
    <div className="space-y-6" data-testid="loom-browser-profiles-panel">
      <SettingsGroup title={t`Browser Profile Policy`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={defaultBrowserId}
              title={t`Default AI browser`}
              description={t`Choose which browser bots use by default for web browsing and automation tasks.`}
            />
          }
          control={
            <OptionSelect
              id={defaultBrowserId}
              data-testid="browser-profiles-default-browser-select"
              className={`w-52 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={defaultBrowser}
              onValueChange={(value) => {
                const nextMode = value as "builtin" | "user_chrome" | "auto";
                void savePatch({
                  browserProfiles: {
                    defaultBrowser: nextMode,
                  },
                });
                if (nextMode === "user_chrome" && !isConnected) {
                  void handleConnectChrome();
                }
              }}
              options={[
                { value: "builtin", label: t`Built-in browser` },
                { value: "user_chrome", label: t`My Chrome` },
                { value: "auto", label: t`Auto by scenario` },
              ]}
            />
          }
        />

        {showUserChromeControls ? (
          <SettingsRow
            label={
              <SettingLabel
                title={t`Local browser connection`}
                description={
                  isWaitingApproval
                    ? t`Check your ${detectedName} window and click Allow to finish connecting.`
                    : isConnected
                      ? t`Connected to ${detectedName} (${chromeStatus?.tabs.length ?? 0} open tabs).`
                      : chromeStatus?.readyToConnect
                        ? t`${detectedName} detected on this device. Click Connect and approve the browser prompt to share your signed-in tabs.`
                        : t`Turn on remote debugging once at chrome://inspect/#remote-debugging, then click Connect. No port setup needed.`
                }
              />
            }
            control={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span
                  data-testid="user-chrome-connection-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-secondary/70 px-2.5 py-1 text-caption font-medium text-foreground"
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 rounded-full ${
                      isConnected
                        ? "bg-emerald-500"
                        : isWaitingApproval
                          ? "animate-pulse bg-amber-500"
                          : chromeStatus?.readyToConnect
                            ? "bg-primary"
                            : "bg-muted-foreground/50"
                    }`}
                  />
                  <span>
                    {isConnected
                      ? t`Connected`
                      : isWaitingApproval
                        ? t`Waiting for Allow`
                        : chromeStatus?.readyToConnect
                          ? t`Ready to connect`
                          : t`Not connected`}
                  </span>
                </span>
                {!isConnected && !chromeStatus?.readyToConnect ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={SETTINGS_PILL_BUTTON}
                    onClick={handleCopyInspectUrl}
                  >
                    {copiedInspectUrl ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedInspectUrl ? t`Copied link` : t`Copy Chrome link`}</span>
                  </Button>
                ) : null}
                {isConnected ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={SETTINGS_PILL_BUTTON}
                    disabled={userChromeStatusQuery.isFetching}
                    onClick={() => void userChromeStatusQuery.refetch()}
                  >
                    <RefreshCw
                      className={`size-3.5 ${userChromeStatusQuery.isFetching ? "animate-spin" : ""}`}
                    />
                    <span>{t`Refresh`}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    data-testid="user-chrome-connect-btn"
                    className={SETTINGS_PILL_BUTTON}
                    disabled={connectingChrome}
                    onClick={() => void handleConnectChrome()}
                  >
                    {connectingChrome ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                    <span>{connectingChrome ? t`Waiting for Chrome…` : t`Connect browser`}</span>
                  </Button>
                )}
              </div>
            }
          />
        ) : null}

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={isoId}
              title={t`Session isolation mode`}
              description={t`Keep login sessions separate per bot, or share one browser session across the workspace.`}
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
                { value: "per_bot", label: t`Separate per bot` },
                { value: "shared", label: t`Shared across workspace` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={cookieId}
              title={t`Remember site logins (Cookies)`}
              description={t`Preserve authenticated site sessions across chats so you do not have to sign in again.`}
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
              title={t`Block unexpected popups`}
              description={t`Automatically block ad popups and unexpected redirect windows from third-party sites.`}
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
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const pagesQuery = useQuery(queries.pages.list.queryOptions({ input: { limit: 30 } }));
  const items = pagesQuery.data?.items ?? [];
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function pageUrl(id: string): string {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/review/${id}`;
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
    v === "link" ? t`Public link` : v === "people" ? t`Workspace members` : t`Private`;

  return (
    <div className="space-y-6" data-testid="loom-sites-settings-panel">
      <SettingsGroup
        title={
          <div className="flex items-center justify-between gap-2">
            <span>{t`Generated Pages & Hosted Sites`}</span>
            <span className="text-caption font-normal text-muted-foreground tabular-nums">
              {t`${items.length} items`}
            </span>
          </div>
        }
      >
        {pagesQuery.isLoading ? (
          <div className="flex items-center gap-2 px-5 py-4 text-body-sm text-muted-foreground">
            <Spinner className="size-4" />
            <span>{t`Loading pages…`}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex items-center gap-2.5 px-5 py-4 text-body-sm text-muted-foreground">
            <LayoutGrid className="size-4 shrink-0" />
            <span>
              {t`No hosted pages in this workspace yet. Interactive pages and sites created by bots will appear here.`}
            </span>
          </div>
        ) : (
          items.map((item) => (
            <SettingsRow
              key={item.id}
              label={
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-body font-semibold text-foreground">
                    {item.title || t`Untitled page`}
                  </div>
                  <div className="truncate text-label text-muted-foreground">
                    {t`${visibilityLabel(item.visibility)} · v${item.currentVersion} · Updated ${formatRelativeTime(item.updatedAt)}`}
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
                    <span>{copiedId === item.id ? t`Copied` : t`Copy link`}</span>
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
  const { t } = useLingui();
  const { organizations, activeOrganizationId } = useOrganizations();
  const [joiningTeam, setJoiningTeam] = useState(false);
  const org = organizations.find((c) => c.id === activeOrganizationId) ?? organizations[0];
  if (!org) {
    return (
      <>
        <div
          data-testid="loom-members-empty"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/60 bg-card px-6 py-5 text-body-sm text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
        >
          <p className="min-w-0 flex-1">
            {t`You are in a personal workspace with no team members yet. Create or join an organization to manage member roles and invitations here.`}
          </p>
          <Button
            type="button"
            className="shrink-0 rounded-full px-4"
            onClick={() => setJoiningTeam(true)}
          >
            {t`Join team`}
          </Button>
        </div>
        <JoinTeamDialog open={joiningTeam} onOpenChange={setJoiningTeam} />
      </>
    );
  }
  return <OrganizationMembersSettings organization={org} />;
}

/** 8. Direct Audit Log Panel (surfaced out of Organization menu). */
export function LoomAuditLogDirectPanel() {
  const { t } = useLingui();
  const { organizations, activeOrganizationId } = useOrganizations();
  const org = organizations.find((c) => c.id === activeOrganizationId) ?? organizations[0];
  if (!org) {
    return (
      <div
        data-testid="loom-audit-empty"
        className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-body-sm text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
      >
        {t`Join or create an organization workspace to view full activity logs and export audit records here.`}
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
export function LoomStorageSettingsPanel({ spaceId }: { spaceId?: string | null } = {}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const storageKey = workspaceStorageKey(spaceId);
  const storageQuery = useQuery({
    queryKey: storageKey,
    queryFn: () =>
      spaceId
        ? loomWorkspaceSettingsApi.getStorage(spaceId)
        : loomWorkspaceSettingsApi.getStorage(),
    staleTime: 5_000,
  });
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);

  async function handleStopRun(runId: string) {
    setStoppingRunId(runId);
    try {
      if (spaceId) {
        await loomWorkspaceSettingsApi.stopRun({ runId }, spaceId);
      } else {
        await loomWorkspaceSettingsApi.stopRun({ runId });
      }
      await queryClient.invalidateQueries({ queryKey: storageKey });
    } finally {
      setStoppingRunId(null);
    }
  }

  const snapshot = storageQuery.data;

  return (
    <div className="space-y-6" data-testid="loom-storage-panel">
      {/* Background processes / active runs */}
      <SettingsGroup title={t`Background Processes`}>
        {storageQuery.isLoading && !snapshot ? (
          <div className="flex items-center gap-2 px-5 py-4 text-body-sm text-muted-foreground">
            <Spinner className="size-4" />
            <span>{t`Checking active runs and processes…`}</span>
          </div>
        ) : !snapshot || snapshot.activeRuns.length === 0 ? (
          <div className="px-5 py-4 text-body-sm text-muted-foreground">
            {t`No active background bot runs or resident processes right now.`}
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
                    <div className="truncate text-body-sm font-semibold text-foreground">
                      {run.botName} · {run.trigger}
                    </div>
                    <div className="truncate text-label text-muted-foreground">
                      {t`Status: ${run.status} · Started ${formatRelativeTime(run.startedAt)}`}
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
                  <span>{stoppingRunId === run.runId ? t`Stopping…` : t`Stop`}</span>
                </Button>
              }
            />
          ))
        )}
      </SettingsGroup>

      {/* Storage overview & breakdown bar */}
      <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-label font-medium text-muted-foreground">
              {t`Workspace storage used`}
            </div>
            <div
              data-testid="storage-total-bytes"
              className="mt-1 font-mono text-[28px] leading-tight font-bold tracking-tight text-foreground tabular-nums"
            >
              {snapshot ? formatBytes(snapshot.totalBytes) : "—"}
            </div>
            <div className="mt-1 text-label text-muted-foreground">
              {snapshot ? t`Measured ${formatRelativeTime(snapshot.computedAt)}` : t`Measured —`}
              {snapshot?.diskFreeBytes !== null && snapshot?.diskFreeBytes !== undefined
                ? ` · ${t`${formatBytes(snapshot.diskFreeBytes)} free on disk`}`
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
            onClick={() => {
              void loomWorkspaceSettingsApi
                .getStorage(spaceId, { refresh: true })
                .then((fresh) => {
                  queryClient.setQueryData(
                    ["loom", "workspace-storage", spaceId ?? "current"],
                    fresh,
                  );
                })
                .catch(() => void storageQuery.refetch());
            }}
          >
            <RefreshCw className={`size-3.5 ${storageQuery.isFetching ? "animate-spin" : ""}`} />
            <span>{storageQuery.isFetching ? t`Calculating…` : t`Recalculate`}</span>
          </Button>
        </div>

        {/* Multi-segment breakdown bar */}
        <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-secondary">
          {(snapshot?.categories ?? []).map((cat) => {
            if (cat.percent <= 0) return null;
            return (
              <div
                key={cat.key}
                title={`${cat.label}: ${formatBytes(cat.bytes)} (${cat.percent}%)`}
                style={{ width: `${Math.max(cat.percent, 1.5)}%` }}
                className={`h-full transition-all duration-300 ${STORAGE_CATEGORY_COLORS[cat.key]}`}
              />
            );
          })}
        </div>

        {/* Legend grid */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(snapshot?.categories ?? []).map((cat) => (
            <div key={cat.key} className="flex items-center justify-between gap-3 text-label">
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

      {/* By bot */}
      <SettingsGroup title={t`Bots`}>
        {!snapshot || snapshot.bots.length === 0 ? (
          <div className="px-5 py-4 text-body-sm text-muted-foreground">
            {t`No bot storage records yet.`}
          </div>
        ) : (
          snapshot.bots.map((bot) => (
            <SettingsRow
              key={bot.botId}
              label={
                <div className="flex items-center gap-3">
                  <BotAvatar
                    avatarSet={(bot.avatarSet as "organic" | "odb") ?? "organic"}
                    color={bot.color}
                    identity={bot.botId}
                    size={28}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-body font-semibold text-foreground">
                      {bot.name}
                    </div>
                    <div className="text-label text-muted-foreground">
                      {t`${bot.fileCount} files · ${bot.threadCount} threads`}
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
                  <div className="text-right font-mono text-label tabular-nums">
                    <div className="font-medium text-foreground">{formatBytes(bot.bytes)}</div>
                    <div className="text-caption text-muted-foreground">{bot.percent}%</div>
                  </div>
                </div>
              }
            />
          ))
        )}
      </SettingsGroup>

      {/* Largest threads */}
      <SettingsGroup title={t`Largest Threads`}>
        {!snapshot || snapshot.largestThreads.length === 0 ? (
          <div className="px-5 py-4 text-body-sm text-muted-foreground">
            {t`No thread storage data yet.`}
          </div>
        ) : (
          snapshot.largestThreads.map((th) => (
            <SettingsRow
              key={th.threadId}
              label={
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-body-sm font-semibold text-foreground">
                    {th.title}
                  </div>
                  <div className="truncate text-label text-muted-foreground">
                    {t`${th.botName} · ${th.fileCount} files · ${th.messageCount} messages`}
                  </div>
                </div>
              }
              control={
                <span className="font-mono text-label font-medium text-foreground tabular-nums">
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
  const { t } = useLingui();
  const hasServerSwitch = Boolean(desktopBridge()?.server?.change);

  return (
    <div className="space-y-6" data-testid="loom-remote-desktop-panel">
      {!showComputer && !hasServerSwitch ? (
        <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-body-sm text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
          {t`No cloud desktops or paired computers configured for this workspace yet. Connect the desktop app or a cloud host provider to manage them here.`}
        </div>
      ) : null}

      {children}

      {hasServerSwitch ? (
        <SettingsGroup title={t`Remote Host Connection`}>
          <SettingsRow
            label={
              <SettingLabel
                title={t`Switch workspace host`}
                description={t`Switch the remote or local host address connected to this desktop app.`}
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
                {t`Switch host`}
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
  const { t } = useLingui();
  return (
    <div className="space-y-6" data-testid="loom-migration-panel">
      <SettingsGroup title={t`Backup Export & Import`}>
        <AccountDataSettings onImported={onAccountImported} onImportAgent={onImportAgent} />
      </SettingsGroup>
    </div>
  );
}
