import { Trans, useLingui } from "@lingui/react/macro";
import type {
  AccountChatPreferencesPatch,
  AccountSecurity,
  BotAvatarSet,
  OdbDesktopAgentDockConfig,
  SignInProvider,
} from "@opendesignbot/contracts";
import { accountDisplay, displayName, localTimezone, sameTimeZone } from "@opendesignbot/core";
import {
  BotAvatar,
  Button,
  Field,
  FieldLabel,
  Input,
  Label,
  OptionSelect,
  Switch,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Camera, Loader2, PanelRight, Trash2, Upload, UserRound, Volume2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { AccountAccess, LinkSsoRow } from "../../components/account/AccountAccess";
import { PasskeySettings } from "../../components/account/PasskeySettings";
import { DesktopUpdateSection } from "../../components/DesktopUpdates";
import { ApiKeysSettings } from "../../components/settings/ApiKeysSettings";
import { LoomMcpAccessCard } from "../../components/settings/LoomMcpAccessCard";
import { McpClientsSettings } from "../../components/settings/McpClientsSettings";
import {
  SETTINGS_PILL_BUTTON,
  SETTINGS_SELECT_PILL,
  SettingsGroup,
  SettingsRow,
} from "../../components/settings/SettingsRows";
import { TrustedLinkSitesSettings } from "../../components/settings/TrustedLinkSitesSettings";
import { authClient } from "../../lib/auth/auth";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import { usePasskeysSupported } from "../../lib/auth/passkeys";
import {
  PrepareUserAvatarError,
  prepareUserAvatarFile,
} from "../../lib/avatar/prepare-user-avatar";
import { toolActivityPreference } from "../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../lib/composer/composer-enter-to-send-pref";
import { getActiveUiLocale, setUiLocale } from "../../lib/locale/i18n";
import { keepTimezone } from "../../lib/locale/kept-timezone";
import { timezoneOptions } from "../../lib/locale/local-timezone";
import type { UiLocale } from "../../lib/locale/ui-locale";
import { desktopBridge } from "../../lib/platform/desktop";
import {
  chatPreferencesQuery,
  deviceChatPreferences,
  useChatPreferences,
} from "../../lib/preferences/chat-preferences";
import type {
  AgentDockPreferences,
  AppBehaviorPreferences,
  ChatSortOrder,
  ExternalLinkBehavior,
  NotificationMode,
} from "../../lib/preferences/loom-personal-preferences";
import {
  agentDockPreference,
  appBehaviorPreference,
  chatSortPreference,
  compactMessageActionsPreference,
  externalLinkBehaviorPreference,
  notificationModePreference,
  notificationSoundPreference,
  pinBotToDock,
  playNotificationChime,
  requestAgentDockExpanded,
  resolveDockBotIds,
  unpinBotFromDock,
} from "../../lib/preferences/loom-personal-preferences";
import { remoteImagesPreference } from "../../lib/preferences/remote-images-preference";
import type { AppearancePreference } from "../../lib/preferences/ui-appearance";
import { getUiAppearancePreference, setUiAppearance } from "../../lib/preferences/ui-appearance";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { authErrorText } from "../../lib/query/user-error";
import type { SettingsGeneralProps } from "./AccountSettingsOverlay";
import { AppearancePicker, ChangePasswordRow, UiLocalePicker } from "./AccountSettingsOverlay";
import { AppIconPicker } from "./AppIconPicker";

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
    <div className="space-y-0.5">
      {htmlFor ? (
        <Label
          htmlFor={htmlFor}
          className="text-body leading-[20px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
        </Label>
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

function useSharedChatPreferences() {
  const queries = useSpaceQueries();
  const queryUserId = useQueryUserId();
  const queryClient = useQueryClient();
  const meRead = chatPreferencesQuery(queries, queryUserId);
  const { data: me, isLoading: loadingAccount } = useQuery(meRead);
  const chat = useChatPreferences(me?.chatPreferences);
  const chatSave = useSave({
    save: async (chatPreferences: AccountChatPreferencesPatch, client) => {
      const saved = await client.preferences.update({ chatPreferences });
      queryClient.setQueryData(
        meRead.queryKey,
        (current) => current && { ...current, chatPreferences: saved.chatPreferences },
      );
    },
    stale: [meRead.queryKey],
  });

  function changeChatPreference(key: keyof typeof deviceChatPreferences, value: boolean) {
    if (me?.chatPreferences) chatSave.run({ [key]: value });
    else deviceChatPreferences[key].set(value);
  }

  return {
    me,
    chat,
    chatSave,
    chatSaveDisabled: chatSave.pending || loadingAccount,
    changeChatPreference,
  };
}

export function LoomGeneralPanel() {
  const { t } = useLingui();
  const enterToSend = composerEnterToSendPreference.use();
  const chatSort = chatSortPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const compactActions = compactMessageActionsPreference.use();
  const loadRemoteImages = remoteImagesPreference.use();
  const linkBehavior = externalLinkBehaviorPreference.use();
  const { chat, chatSave, chatSaveDisabled, changeChatPreference } = useSharedChatPreferences();

  const enterId = useId();
  const sortId = useId();
  const stepsId = useId();
  const compactId = useId();
  const streamId = useId();
  const modelPickerId = useId();
  const imagesId = useId();
  const linksId = useId();

  return (
    <div className="space-y-6" data-testid="loom-general-panel">
      <SettingsGroup title={t`Chat & Input`} meta={t`7 preferences`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={enterId}
              title={t`Send shortcut`}
              description={t`Choose which key sends messages on this device and browser.`}
            />
          }
          control={
            <OptionSelect
              id={enterId}
              data-testid="general-send-shortcut-select"
              className={`w-48 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={enterToSend ? "enter" : "mod_enter"}
              onValueChange={(next) => composerEnterToSendPreference.set(next === "enter")}
              options={[
                { value: "enter", label: t`Press Enter to send` },
                { value: "mod_enter", label: t`Press ⌘/Ctrl + Enter` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={sortId}
              title={t`Sort chats`}
              description={t`Choose how bots are ordered in the sidebar.`}
            />
          }
          control={
            <OptionSelect
              id={sortId}
              data-testid="general-chat-sort-select"
              className={`w-48 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={chatSort}
              onValueChange={(next) => chatSortPreference.set(next as ChatSortOrder)}
              options={[
                { value: "unread_first", label: t`Unread first` },
                { value: "recent", label: t`Recent activity` },
                { value: "manual", label: t`Manual order` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={stepsId}
              title={t`Show bot steps`}
              description={t`Expand reasoning, tool calls, and memory changes in each turn by default.`}
            />
          }
          control={
            <Switch
              id={stepsId}
              data-testid="tool-activity-toggle"
              checked={showToolActivity}
              onCheckedChange={(checked) => toolActivityPreference.set(checked)}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={compactId}
              title={t`Compact message actions`}
              description={t`Only show actions on hover when enabled; otherwise actions and timestamps remain visible below messages.`}
            />
          }
          control={
            <Switch
              id={compactId}
              data-testid="compact-message-actions-toggle"
              checked={compactActions}
              onCheckedChange={(checked) => compactMessageActionsPreference.set(checked)}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={streamId}
              title={t`Stream replies`}
              description={t`Display assistant responses live as they are generated.`}
            />
          }
          control={
            <Switch
              id={streamId}
              data-testid="response-streaming-toggle"
              checked={chat.streamReplies}
              disabled={chatSaveDisabled}
              onCheckedChange={(checked) => changeChatPreference("streamReplies", checked)}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={modelPickerId}
              title={t`Quick model picker in composer`}
              description={t`Show the model selector at the bottom of the chat composer.`}
            />
          }
          control={
            <Switch
              id={modelPickerId}
              data-testid="composer-model-picker-toggle"
              checked={chat.composerModelPicker}
              disabled={chatSaveDisabled}
              onCheckedChange={(checked) => changeChatPreference("composerModelPicker", checked)}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={imagesId}
              title={t`Auto-load web images`}
              description={t`Automatically fetch external image previews in chats.`}
            />
          }
          control={
            <Switch
              id={imagesId}
              data-testid="remote-images-toggle"
              checked={loadRemoteImages}
              onCheckedChange={(checked) => remoteImagesPreference.set(checked)}
            />
          }
        />
      </SettingsGroup>

      <div className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={linksId}
              title={t`External links`}
              description={t`Choose whether to confirm before opening links from chats.`}
            />
          }
          control={
            <OptionSelect
              id={linksId}
              data-testid="external-link-behavior-select"
              className={`w-52 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={linkBehavior}
              onValueChange={(next) =>
                externalLinkBehaviorPreference.set(next as ExternalLinkBehavior)
              }
              options={[
                { value: "ask_untrusted", label: t`Ask before opening untrusted sites` },
                { value: "browser_direct", label: t`Open directly in default browser` },
              ]}
            />
          }
        />
      </div>

      <TrustedLinkSitesSettings />

      {chatSave.error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {t`Could not save`}
        </p>
      ) : null}
    </div>
  );
}

export function LoomAppearancePanel({
  timezone = null,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
}: Pick<
  SettingsGeneralProps,
  "timezone" | "onTimezoneChange" | "botAvatarSet" | "onBotAvatarSetChange"
>) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryUserId = useQueryUserId();
  const [appearance, setAppearance] = useState<AppearancePreference>(() =>
    getUiAppearancePreference(),
  );
  const [locale, setLocale] = useState<UiLocale>(() => getActiveUiLocale());
  const localeRequestRef = useRef(0);
  const [botStyleError, setBotStyleError] = useState<string | null>(null);

  const botStyleLabelId = useId();
  const timezoneId = useId();

  const deviceTimezone = localTimezone();
  const selectedTimezone = timezone ?? deviceTimezone;
  const timezoneSave = useSave({
    save: async (next: string, client: RpcClient) => {
      await onTimezoneChange?.(next, client);
      const device = localTimezone();
      if (queryUserId && !sameTimeZone(next, device)) {
        keepTimezone(queryUserId, { device, account: next });
      }
    },
    stale: [queries.usage.breakdown.key()],
  });
  const timezonePending = timezoneSave.pending;

  function chooseLocale(next: UiLocale) {
    if (next === locale) return;
    const requestId = ++localeRequestRef.current;
    setLocale(next);
    void setUiLocale(next).then((activated) => {
      if (requestId !== localeRequestRef.current) return;
      setLocale(activated);
    });
  }

  function chooseTimezone(next: string) {
    if (!onTimezoneChange || timezonePending || next === timezone) return;
    timezoneSave.run(next);
  }

  return (
    <div className="space-y-7" data-testid="loom-appearance-panel">
      <SettingsGroup title={t`Interface & Theme`}>
        <SettingsRow
          label={
            <SettingLabel
              title={t`Appearance`}
              description={t`Switch between light, dark, or system theme.`}
            />
          }
          control={
            <AppearancePicker
              value={appearance}
              onChange={(next) => {
                setAppearance(next);
                setUiAppearance(next);
              }}
            />
          }
        />

        <AppIconPicker />
      </SettingsGroup>

      <SettingsGroup title={t`Language & timezone`}>
        <SettingsRow
          label={
            <SettingLabel
              title={t`Interface language`}
              description={t`Controls interface copy and date/time formatting.`}
            />
          }
          control={<UiLocalePicker value={locale} onChange={chooseLocale} />}
        />

        {onTimezoneChange ? (
          <div data-testid="timezone-settings">
            <SettingsRow
              label={
                <SettingLabel
                  title={<span id={timezoneId}>{t`Timezone`}</span>}
                  description={t`Used for daily usage summaries and scheduled task triggers.`}
                />
              }
              control={
                <OptionSelect
                  aria-labelledby={timezoneId}
                  data-testid="timezone-select"
                  value={selectedTimezone}
                  disabled={timezonePending}
                  options={timezoneOptions(selectedTimezone).map((zone) => ({
                    value: zone,
                    label: zone.replaceAll("_", " "),
                  }))}
                  onValueChange={chooseTimezone}
                  className={`w-52 max-w-full font-mono text-label ${SETTINGS_SELECT_PILL}`}
                />
              }
            >
              {!sameTimeZone(selectedTimezone, deviceTimezone) ? (
                <div className="mt-2 flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                    disabled={timezonePending}
                    data-testid="timezone-use-device"
                    onClick={() => chooseTimezone(deviceTimezone)}
                  >
                    {t`Use device timezone (${deviceTimezone.replaceAll("_", " ")})`}
                  </Button>
                </div>
              ) : null}
              {timezoneSave.error ? (
                <p role="alert" className="mt-2 text-right text-body-sm text-destructive">
                  {t`Couldn't update your timezone`}
                </p>
              ) : null}
            </SettingsRow>
          </div>
        ) : null}
      </SettingsGroup>
    </div>
  );
}

export function LoomNotificationsPanel() {
  const { t } = useLingui();
  const mode = notificationModePreference.use();
  const localSoundOn = notificationSoundPreference.use();
  const { me, chatSave, chatSaveDisabled } = useSharedChatPreferences();
  const soundOn = me?.chatPreferences?.notificationSounds ?? localSoundOn;
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );
  const modeId = useId();
  const soundId = useId();

  async function requestSystemPermission() {
    if (typeof Notification === "undefined") return;
    try {
      const next = await Notification.requestPermission();
      setPermission(next);
    } catch {
      setPermission(Notification.permission);
    }
  }

  const permissionLabel =
    permission === "granted"
      ? { text: t`Enabled`, tone: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" }
      : permission === "denied"
        ? { text: t`Blocked by system`, tone: "bg-destructive/12 text-destructive" }
        : permission === "unsupported"
          ? { text: t`Unsupported`, tone: "bg-secondary text-muted-foreground" }
          : { text: t`Not authorized`, tone: "bg-secondary text-muted-foreground" };

  return (
    <div className="space-y-7" data-testid="loom-notifications-panel">
      <SettingsGroup title={t`System & Desktop Notifications`}>
        <SettingsRow
          label={
            <SettingLabel
              title={t`System notification permission`}
              description={
                permission === "denied"
                  ? t`Blocked in browser or system settings. Please allow notifications in site permissions.`
                  : t`Receive alerts when bots finish or need approval while you work in another window.`
              }
            />
          }
          control={
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-caption font-medium ${permissionLabel.tone}`}
              >
                <Bell className="size-3" />
                <span>{permissionLabel.text}</span>
              </span>
              {permission === "default" ? (
                <Button
                  type="button"
                  size="sm"
                  className="rounded-full"
                  onClick={() => void requestSystemPermission()}
                >
                  {t`Enable notifications`}
                </Button>
              ) : null}
            </div>
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={modeId}
              title={t`Notification scope`}
              description={t`Choose which bot events trigger desktop notifications.`}
            />
          }
          control={
            <OptionSelect
              id={modeId}
              data-testid="notification-mode-select"
              className={`w-52 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={mode}
              onValueChange={(next) => notificationModePreference.set(next as NotificationMode)}
              options={[
                { value: "all", label: t`All activity (completions & approvals)` },
                { value: "mentions", label: t`Approvals & important alerts only` },
                { value: "dnd", label: t`Do not disturb (mute popups)` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={soundId}
              title={t`Notification sound`}
              description={t`Play a subtle chime when receiving bot alerts.`}
            />
          }
          control={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="rounded-full"
                onClick={() => playNotificationChime()}
              >
                <Volume2 className="me-1 size-3.5" />
                {t`Preview`}
              </Button>
              <Switch
                id={soundId}
                data-testid="notification-sound-toggle"
                checked={soundOn}
                disabled={chatSaveDisabled}
                onCheckedChange={(checked) => {
                  notificationSoundPreference.set(checked);
                  if (me?.chatPreferences?.notificationSounds !== undefined) {
                    chatSave.run({ notificationSounds: checked });
                  }
                }}
              />
            </div>
          }
        />
      </SettingsGroup>
    </div>
  );
}

export function LoomProfilePanel({
  email,
  name,
  image,
  onNameSaved,
}: Pick<
  SettingsGeneralProps,
  "email" | "name" | "image" | "onNameSaved" | "onAccountImported" | "onImportAgent"
>) {
  const { t } = useLingui();
  const account = accountDisplay({ name, email, image }, t`You`);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null | undefined>(undefined);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [avatarDragOver, setAvatarDragOver] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const [accountSecurity, setAccountSecurity] = useState<AccountSecurity | null>(null);
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const passkeysSupported = usePasskeysSupported();

  // Clear local optimistic override once upstream session prop catches up.
  useEffect(() => {
    setAvatarPreview(undefined);
  }, [image]);

  const shownAvatar = avatarPreview !== undefined ? avatarPreview : account.image;

  const avatarSave = useSave({
    save: async (nextImage: string | null) => {
      const result = await authClient.updateUser({ image: nextImage }).catch(() => {
        throw new Error(t`Could not update avatar`);
      });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not update avatar`));
      setAvatarPreview(nextImage);
      setFailedImage(null);
      void Promise.resolve()
        .then(() => onNameSaved?.())
        .catch(() => undefined);
    },
  });
  const avatarPending = avatarSave.pending;
  const shownAvatarError = avatarError ?? avatarSave.error?.message ?? null;

  async function handleAvatarFile(file: File | null | undefined) {
    if (!file || avatarPending) return;
    setAvatarError(null);
    avatarSave.reset();
    try {
      const dataUrl = await prepareUserAvatarFile(file);
      avatarSave.run(dataUrl);
    } catch (err) {
      if (err instanceof PrepareUserAvatarError) {
        if (err.code === "invalid-type") {
          setAvatarError(t`Please choose a PNG, JPG, WebP, or GIF image.`);
        } else if (err.code === "file-too-large") {
          setAvatarError(t`Image file must be 10 MB or smaller.`);
        } else {
          setAvatarError(t`Could not process this image. Please try another one.`);
        }
      } else {
        setAvatarError(t`Could not process this image. Please try another one.`);
      }
    }
  }

  function removeAvatar() {
    if (avatarPending || !shownAvatar) return;
    setAvatarError(null);
    avatarSave.reset();
    avatarSave.run(null);
  }

  const nameSave = useSave({
    save: async (nextName: string) => {
      const result = await authClient.updateUser({ name: nextName }).catch(() => {
        throw new Error(t`Could not update name`);
      });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not update name`));
      void Promise.resolve()
        .then(() => onNameSaved?.())
        .catch(() => undefined);
    },
    onSaved: () => setEditingName(false),
  });
  const namePending = nameSave.pending;
  const shownNameError = nameSave.error?.message ?? nameError;

  function saveName() {
    const nextName = nameDraft.trim();
    if (namePending || !nextName || nextName.length > 80) return;
    nameSave.reset();
    if (!displayName(nextName, "")) {
      setNameError(t`Could not update name`);
      return;
    }
    setNameError(null);
    if (nextName === (account.label === email ? "" : displayName(name, ""))) {
      setEditingName(false);
      return;
    }
    nameSave.run(nextName);
  }

  useEffect(() => {
    let active = true;
    void fetchAuthCapabilities()
      .then((value) => {
        if (active) setProviders(value.providers ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const showPassword = Boolean(
    accountSecurity?.hasPassword && accountSecurity.passwordChangeEnabled !== false,
  );
  const unlinkedProviders = accountSecurity?.linkedProviderIds
    ? providers.filter(
        (provider) =>
          provider.id !== "oidc" && !accountSecurity.linkedProviderIds?.includes(provider.id),
      )
    : [];
  const canLinkSso = Boolean(accountSecurity?.sso && !accountSecurity.ssoLinked);

  return (
    <div className="space-y-7" data-testid="loom-profile-panel">
      <SettingsGroup title={t`Profile`} data-testid="account-card">
        <div
          className="px-6 py-4"
          onDragOver={(event) => {
            event.preventDefault();
            if (!avatarPending) setAvatarDragOver(true);
          }}
          onDragLeave={() => setAvatarDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setAvatarDragOver(false);
            void handleAvatarFile(event.dataTransfer.files?.[0]);
          }}
        >
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 items-center gap-3.5">
              <button
                type="button"
                data-testid="profile-avatar-trigger"
                disabled={avatarPending}
                aria-label={shownAvatar ? t`Change avatar` : t`Upload avatar`}
                onClick={() => avatarInputRef.current?.click()}
                className={`group relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full border bg-secondary text-base font-semibold text-secondary-foreground transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
                  avatarDragOver
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border/80 hover:border-foreground/30"
                }`}
              >
                {shownAvatar && failedImage !== shownAvatar ? (
                  <img
                    src={shownAvatar}
                    alt=""
                    data-testid="profile-avatar-image"
                    className="size-full object-cover"
                    onError={() => setFailedImage(shownAvatar)}
                  />
                ) : account.initial ? (
                  <span data-testid="profile-avatar-initial">{account.initial}</span>
                ) : (
                  <UserRound className="size-5" aria-hidden="true" />
                )}
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-opacity ${
                    avatarPending ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  {avatarPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Camera className="size-4" />
                  )}
                </span>
              </button>
              <div className="min-w-0">
                <p className="text-body font-medium text-foreground">
                  <Trans>Avatar</Trans>
                </p>
                <p className="mt-0.5 text-label text-muted-foreground">
                  <Trans>PNG, JPG, or WebP. Automatically cropped to a circle.</Trans>
                </p>
              </div>
            </div>
            <div className="flex max-w-full min-w-0 items-center gap-2">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                data-testid="profile-avatar-input"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void handleAvatarFile(file);
                }}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className={SETTINGS_PILL_BUTTON}
                disabled={avatarPending}
                onClick={() => avatarInputRef.current?.click()}
              >
                <Upload className="size-3.5" aria-hidden="true" />
                {shownAvatar ? <Trans>Change avatar</Trans> : <Trans>Upload avatar</Trans>}
              </Button>
              {shownAvatar ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="profile-avatar-remove"
                  className={`${SETTINGS_PILL_BUTTON} text-muted-foreground hover:border-destructive/35 hover:bg-destructive/10 hover:text-destructive`}
                  disabled={avatarPending}
                  onClick={removeAvatar}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <Trans>Remove</Trans>
                </Button>
              ) : null}
            </div>
          </div>
          {shownAvatarError ? (
            <p role="alert" data-testid="profile-avatar-error" className="mt-2.5 text-body-sm text-destructive">
              {shownAvatarError}
            </p>
          ) : null}
        </div>
        {editingName ? (
          <form
            className="space-y-3 px-4 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveName();
            }}
          >
            <Field>
              <FieldLabel htmlFor={nameId}>{t`Display name`}</FieldLabel>
              <Input
                id={nameId}
                autoComplete="name"
                autoFocus
                maxLength={80}
                value={nameDraft}
                disabled={namePending}
                onChange={(event) => {
                  setNameDraft(event.target.value);
                  setNameError(null);
                  nameSave.reset();
                }}
              />
            </Field>
            {shownNameError ? (
              <p role="alert" className="text-body-sm text-destructive">
                {shownNameError}
              </p>
            ) : null}
            <div className="flex items-center gap-3">
              <Button
                type="submit"
                className="rounded-full px-4"
                disabled={namePending || !nameDraft.trim()}
              >
                <Trans>Save</Trans>
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                disabled={namePending}
                onClick={() => setEditingName(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </form>
        ) : (
          <SettingsRow
            label={
              <>
                <p className="break-words font-semibold text-foreground">{account.label}</p>
                {email && account.label !== email ? (
                  <p className="mt-0.5 break-words font-mono text-body-sm text-muted-foreground">
                    {email}
                  </p>
                ) : null}
              </>
            }
            control={
              <Button
                variant="secondary"
                size="sm"
                className={SETTINGS_PILL_BUTTON}
                onClick={() => {
                  setNameDraft(account.label === email ? "" : displayName(name, ""));
                  setNameError(null);
                  nameSave.reset();
                  setEditingName(true);
                }}
              >
                <Trans>Edit</Trans>
              </Button>
            }
          />
        )}
      </SettingsGroup>

      {showPassword || canLinkSso || passkeysSupported || unlinkedProviders.length > 0 ? (
        <SettingsGroup title={t`Account security`}>
          {showPassword ? <ChangePasswordRow email={email} /> : null}
          {canLinkSso ? (
            <LinkSsoRow
              provider={
                accountSecurity?.sso ? { id: "oidc", name: accountSecurity.sso.name } : undefined
              }
              onSecurity={setAccountSecurity}
            />
          ) : null}
          {unlinkedProviders.map((provider) => (
            <LinkSsoRow key={provider.id} provider={provider} onSecurity={setAccountSecurity} />
          ))}
          <PasskeySettings />
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={t`Account & Data`} data-testid="account-data">
        <AccountAccess onSecurity={setAccountSecurity} />
      </SettingsGroup>
    </div>
  );
}

export function LoomApiMcpPanel() {
  return (
    <div className="space-y-7" data-testid="loom-api-mcp-panel">
      <LoomMcpAccessCard />
      <ApiKeysSettings />
      <McpClientsSettings />
    </div>
  );
}

export function LoomAppBehaviorPanel() {
  const { t } = useLingui();
  const shortcutOptions = [
    { value: "", label: t`Off` },
    { value: "Alt+Space", label: "⌥ Option + Space" },
    { value: "CommandOrControl+Shift+L", label: "⌘ / Ctrl + ⇧ + L" },
    { value: "CommandOrControl+Shift+Space", label: "⌘ / Ctrl + ⇧ + Space" },
  ];
  const localBehavior = appBehaviorPreference.use();
  const bridge = desktopBridge()?.appBehavior;
  const [desktopError, setDesktopError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge
      .get()
      .then((remote) => {
        if (active) appBehaviorPreference.set(remote);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [bridge]);

  async function updateAppBehavior(patch: Partial<AppBehaviorPreferences>) {
    const next = { ...localBehavior, ...patch };
    appBehaviorPreference.set(next);
    setDesktopError(null);
    if (!bridge) return;
    try {
      const saved = await bridge.set(patch);
      appBehaviorPreference.set(saved);
    } catch {
      setDesktopError(t`Failed to save desktop settings. Please check system permissions.`);
    }
  }

  const launchId = useId();
  const trayId = useId();
  const shortcutId = useId();

  return (
    <div className="space-y-6" data-testid="loom-app-behavior-panel">
      <SettingsGroup title={t`Startup & Window`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={launchId}
              title={t`Launch at login`}
              description={t`Start the desktop app automatically in the background when you log in.`}
            />
          }
          control={
            <Switch
              id={launchId}
              data-testid="app-behavior-launch-toggle"
              checked={localBehavior.launchAtLogin}
              onCheckedChange={(checked) => void updateAppBehavior({ launchAtLogin: checked })}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={trayId}
              title={t`Keep running in background on close`}
              description={t`Hide the main window to the menu bar/tray when closed so scheduled tasks and notifications keep running.`}
            />
          }
          control={
            <Switch
              id={trayId}
              data-testid="app-behavior-tray-toggle"
              checked={localBehavior.closeToTray}
              onCheckedChange={(checked) => void updateAppBehavior({ closeToTray: checked })}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={shortcutId}
              title={t`Global wake shortcut`}
              description={t`Bring the main window to the front from any app.`}
            />
          }
          control={
            <OptionSelect
              id={shortcutId}
              data-testid="app-behavior-shortcut-select"
              className={`w-48 max-w-full font-mono text-label ${SETTINGS_SELECT_PILL}`}
              value={localBehavior.globalShortcut}
              onValueChange={(value) => void updateAppBehavior({ globalShortcut: value })}
              options={shortcutOptions}
            />
          }
        />
      </SettingsGroup>

      {desktopError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {desktopError}
        </p>
      ) : null}

      {desktopBridge()?.server?.change ? (
        <SettingsGroup title={t`Server Connection`}>
          <SettingsRow
            label={
              <SettingLabel
                title={t`Current server connection`}
                description={t`Switch the self-hosted or local server address used by the desktop app.`}
              />
            }
            control={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="rounded-full"
                data-testid="app-behavior-switch-server-btn"
                onClick={() => void desktopBridge()?.server?.change()}
              >
                {t`Switch server`}
              </Button>
            }
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}

export function LoomAgentDockPanel({ onOpenDock }: { onOpenDock?: () => void }) {
  const { t } = useLingui();
  const dockShortcutOptions = [
    { value: "", label: t`Off` },
    { value: "Alt+D", label: "⌥ Option + D" },
    { value: "CommandOrControl+Shift+D", label: "⌘ / Ctrl + ⇧ + D" },
  ];
  const dockConfig = agentDockPreference.use();
  const bridge = desktopBridge()?.agentDock;
  const queries = useSpaceQueries();
  const botsQuery = useQuery(queries.bots.list.queryOptions());
  const bots = botsQuery.data ?? [];
  const allBotIds = bots.map((b) => b.id);
  const pinnedIds = resolveDockBotIds(bots, dockConfig.pinnedBotIds);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge
      .get()
      .then((remote) => {
        if (active) agentDockPreference.set({ ...agentDockPreference.get(), ...remote });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [bridge]);

  async function updateDock(patch: Partial<AgentDockPreferences>) {
    const next = { ...dockConfig, ...patch };
    agentDockPreference.set(next);
    setSaveError(null);
    if (!bridge) return;
    const desktopPatch: Partial<OdbDesktopAgentDockConfig> = {};
    if (patch.enabled !== undefined) desktopPatch.enabled = patch.enabled;
    if (patch.side !== undefined) desktopPatch.side = patch.side;
    if (patch.trigger !== undefined) desktopPatch.trigger = patch.trigger;
    if (patch.autoHideOnBlur !== undefined) desktopPatch.autoHideOnBlur = patch.autoHideOnBlur;
    if (patch.shortcut !== undefined) desktopPatch.shortcut = patch.shortcut;
    if (patch.offsetYPercent !== undefined) desktopPatch.offsetYPercent = patch.offsetYPercent;
    if (Object.keys(desktopPatch).length === 0) return;
    try {
      const saved = await bridge.set(desktopPatch);
      agentDockPreference.set({ ...next, ...saved });
    } catch {
      setSaveError(t`Failed to update desktop dock settings. Please check permissions.`);
    }
  }

  function handleExpandNow() {
    if (!dockConfig.enabled) {
      void updateDock({ enabled: true });
    }
    if (bridge) {
      void bridge.setExpanded(true);
    } else if (onOpenDock) {
      onOpenDock();
    } else {
      requestAgentDockExpanded(true);
    }
  }

  const enabledId = useId();
  const sideId = useId();
  const triggerId = useId();
  const blurId = useId();
  const autoHideRailId = useId();
  const shortcutId = useId();

  return (
    <div className="space-y-6" data-testid="loom-agent-dock-panel">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-border/60 bg-card px-6 py-4 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        <div className="flex min-w-0 items-center gap-3">
          {bots.length > 0 ? (
            <div className="flex shrink-0 items-center -space-x-2" aria-hidden="true">
              {bots.slice(0, 3).map((bot) => (
                <span
                  key={bot.id}
                  className="flex size-8 items-center justify-center overflow-hidden rounded-full bg-secondary ring-2 ring-card"
                >
                  <BotAvatar
                    avatarSet={bot.avatarSet}
                    color={bot.color}
                    identity={bot.id}
                    size={32}
                  />
                </span>
              ))}
            </div>
          ) : (
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary/85 text-foreground">
              <PanelRight className="size-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-body font-semibold text-foreground">
              {t`Multi-bot screen-edge dock`}
            </div>
            <p className="text-label leading-[18px] text-muted-foreground">
              {t`Chat with pinned bots anytime, with screenshot paste/drag, HD image preview, and cross-app desktop overlay.`}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground hover:bg-primary/90"
          data-testid="agent-dock-preview-btn"
          onClick={handleExpandNow}
        >
          {t`Open dock now`}
        </Button>
      </div>

      <SettingsGroup title={t`Dock Configuration`}>
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={enabledId}
              title={t`Enable agent dock`}
              description={t`Show a vertical multi-bot dock on the screen edge for quick access across apps or in the web workspace.`}
            />
          }
          control={
            <Switch
              id={enabledId}
              data-testid="agent-dock-enabled-toggle"
              checked={dockConfig.enabled}
              onCheckedChange={(checked) => void updateDock({ enabled: checked })}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={sideId}
              title={t`Dock position`}
              description={t`Choose which side of the screen the dock slides out from.`}
            />
          }
          control={
            <OptionSelect
              id={sideId}
              data-testid="agent-dock-side-select"
              className={`w-40 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={dockConfig.side}
              onValueChange={(value) => void updateDock({ side: value as "left" | "right" })}
              options={[
                { value: "right", label: t`Right edge` },
                { value: "left", label: t`Left edge` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={triggerId}
              title={t`Expand trigger`}
              description={t`Click a bot avatar to open, or hover near the screen edge to expand automatically.`}
            />
          }
          control={
            <OptionSelect
              id={triggerId}
              data-testid="agent-dock-trigger-select"
              className={`w-40 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={dockConfig.trigger}
              onValueChange={(value) => void updateDock({ trigger: value as "click" | "hover" })}
              options={[
                { value: "click", label: t`Click avatar` },
                { value: "hover", label: t`Hover to expand` },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={blurId}
              title={t`Auto-hide on outside click`}
              description={t`Collapse the chat drawer when clicking outside or switching windows while keeping the edge dock.`}
            />
          }
          control={
            <Switch
              id={blurId}
              data-testid="agent-dock-autohide-toggle"
              checked={dockConfig.autoHideOnBlur}
              onCheckedChange={(checked) => void updateDock({ autoHideOnBlur: checked })}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={autoHideRailId}
              title={t`Auto-hide edge rail`}
              description={t`Shrink into a thin edge strip when idle and slide out on hover or bot activity.`}
            />
          }
          control={
            <Switch
              id={autoHideRailId}
              data-testid="agent-dock-autohide-rail-toggle"
              checked={dockConfig.autoHideRail}
              onCheckedChange={(checked) => void updateDock({ autoHideRail: checked })}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={shortcutId}
              title={t`Toggle shortcut`}
              description={t`Expand or collapse the dock drawer from anywhere.`}
            />
          }
          control={
            <OptionSelect
              id={shortcutId}
              data-testid="agent-dock-shortcut-select"
              className={`w-48 max-w-full font-mono text-label ${SETTINGS_SELECT_PILL}`}
              value={dockConfig.shortcut}
              onValueChange={(value) => void updateDock({ shortcut: value })}
              options={dockShortcutOptions}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title={t`Bots in Dock`}
        meta={
          <span className="font-mono text-label text-muted-foreground tabular-nums">
            {t`Pinned ${pinnedIds.length} / ${bots.length}`}
          </span>
        }
      >
        {bots.length === 0 ? (
          <div className="px-5 py-4 text-label text-muted-foreground">
            {t`No bots in this workspace yet`}
          </div>
        ) : (
          bots.map((bot) => {
            const pinned = pinnedIds.includes(bot.id);
            return (
              <SettingsRow
                key={bot.id}
                label={
                  <div className="flex items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary/80 ring-2 ring-border/70 dark:bg-muted/70">
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={28}
                      />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-body leading-[20px] font-semibold tracking-[-0.01em] text-foreground">
                        {bot.name}
                      </div>
                      {bot.status ? (
                        <div className="truncate text-label leading-[18px] text-muted-foreground">
                          {bot.status === "working" ? t`Working on a task` : t`Ready`}
                        </div>
                      ) : null}
                    </div>
                  </div>
                }
                control={
                  <Switch
                    data-testid={`agent-dock-bot-toggle-${bot.id}`}
                    checked={pinned}
                    disabled={!dockConfig.enabled}
                    onCheckedChange={(checked) => {
                      if (checked) pinBotToDock(bot.id, allBotIds);
                      else unpinBotFromDock(bot.id, allBotIds);
                    }}
                  />
                }
              />
            );
          })
        )}
      </SettingsGroup>

      {saveError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {saveError}
        </p>
      ) : null}
    </div>
  );
}

export function LoomComputerUsePanel({
  hasCloudOrDevices = false,
  children,
}: {
  hasCloudOrDevices?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="space-y-6" data-testid="loom-computer-use-panel">
      {children}
      {!hasCloudOrDevices ? (
        <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-body-sm leading-relaxed text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
          {t`Sign in with this account on the Open DesignBot desktop app and pair this computer to authorize bots to control its screen and input.`}
        </div>
      ) : null}
    </div>
  );
}

export function LoomUpdatesPanel() {
  const { t } = useLingui();
  const hasDesktopUpdater = Boolean(desktopBridge()?.update);

  return (
    <div className="space-y-6" data-testid="loom-updates-panel">
      {hasDesktopUpdater ? (
        <DesktopUpdateSection />
      ) : (
        <div className="rounded-3xl border border-border/60 bg-card px-6 py-5 text-body-sm leading-relaxed text-muted-foreground shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
          {t`Automatic updates are only available in the packaged Open DesignBot desktop app.`}
        </div>
      )}
    </div>
  );
}
