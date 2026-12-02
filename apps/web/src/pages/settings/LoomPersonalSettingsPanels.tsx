import { Trans, useLingui } from "@lingui/react/macro";
import type {
  AccountChatPreferencesPatch,
  AccountSecurity,
  BotAvatarSet,
  RakazoDesktopAgentDockConfig,
  SignInProvider,
} from "@rakazo/contracts";
import { accountDisplay, displayName, localTimezone, sameTimeZone } from "@rakazo/core";
import {
  BotAvatar,
  Button,
  Field,
  FieldLabel,
  Input,
  Label,
  OptionSelect,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, PanelRight, Volume2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { AccountAccess, LinkSsoRow } from "../../components/account/AccountAccess";
import { PasskeySettings } from "../../components/account/PasskeySettings";
import { DesktopUpdateSection } from "../../components/DesktopUpdates";
import { AccountDataSettings } from "../../components/settings/AccountDataSettings";
import { ApiKeysSettings } from "../../components/settings/ApiKeysSettings";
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
import { toolActivityPreference } from "../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../lib/composer/composer-enter-to-send-pref";
import { getActiveUiLocale, setUiLocale } from "../../lib/locale/i18n";
import { keepTimezone } from "../../lib/locale/kept-timezone";
import { timezoneOptions } from "../../lib/locale/local-timezone";
import type { UiLocale } from "../../lib/locale/ui-locale";
import { desktopBridge } from "../../lib/platform/desktop";
import type { BotsSidebarDensity } from "../../lib/preferences/bots-sidebar-density-pref";
import { botsSidebarDensityPreference } from "../../lib/preferences/bots-sidebar-density-pref";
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
  UpdateChannel,
} from "../../lib/preferences/loom-personal-preferences";
import {
  agentDockPreference,
  appBehaviorPreference,
  chatSortPreference,
  compactMessageActionsPreference,
  computerUsePreferences,
  externalLinkBehaviorPreference,
  notificationModePreference,
  notificationSoundPreference,
  pinBotToDock,
  playNotificationChime,
  requestAgentDockExpanded,
  resolveDockBotIds,
  unpinBotFromDock,
  updatePreferences,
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
          className="text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
        </Label>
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
      <SettingsGroup title="对话与输入" meta="7 项偏好">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={enterId}
              title="发送快捷键"
              description="选择在这台设备和浏览器上发送消息的按键。"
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
                { value: "enter", label: "按 Enter 发送" },
                { value: "mod_enter", label: "按 ⌘/Ctrl + Enter" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={sortId}
              title="排序聊天"
              description="选择侧边栏里助手列表的排列方式。"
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
                { value: "unread_first", label: "未读集中显示" },
                { value: "recent", label: "最近活动" },
                { value: "manual", label: "手动排序" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={stepsId}
              title="显示助手步骤"
              description="默认展开每一轮的思考过程、工具调用与记忆变更。"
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
              title="紧凑的消息操作"
              description="开启时仅在鼠标悬停显示操作；关闭后操作按钮与时间常驻显示在气泡下方。"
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
              title="流式输出回复"
              description="助手生成内容时实时逐字显示。"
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
              title="输入框内快速切换模型"
              description="在聊天输入框底部显示模型选择入口。"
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
              title="自动加载网页图片"
              description="在对话中自动拉取外部图片预览。"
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
              title="打开外部链接的方式"
              description="点击对话中的网页链接时是否先经过安全确认弹窗。"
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
                { value: "ask_untrusted", label: "打开未信任站点前询问" },
                { value: "browser_direct", label: "直接用默认浏览器打开" },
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
  const sidebarDensity = botsSidebarDensityPreference.use();
  const [locale, setLocale] = useState<UiLocale>(() => getActiveUiLocale());
  const localeRequestRef = useRef(0);
  const [botStyleError, setBotStyleError] = useState<string | null>(null);

  const densityLabelId = useId();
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
      <SettingsGroup title="界面与主题">
        <SettingsRow
          label={<SettingLabel title="外观模式" description="切换浅色、深色或跟随系统主题。" />}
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

        <SettingsRow
          label={
            <SettingLabel
              title={<span id={densityLabelId}>侧边栏密度</span>}
              description="调整左侧助手列表的间距与视觉紧凑度。"
            />
          }
          control={
            <ToggleGroup
              aria-labelledby={densityLabelId}
              data-testid="bots-sidebar-density-select"
              value={[sidebarDensity]}
              onValueChange={([next]) => {
                if (next) botsSidebarDensityPreference.set(next as BotsSidebarDensity);
              }}
              spacing={1}
              variant="segmented"
              className="grid min-w-0 grid-cols-2"
            >
              <ToggleGroupItem value="comfortable" data-testid="bots-sidebar-density-comfortable">
                舒适
              </ToggleGroupItem>
              <ToggleGroupItem value="compact" data-testid="bots-sidebar-density-compact">
                紧凑
              </ToggleGroupItem>
            </ToggleGroup>
          }
        />

        {onBotAvatarSetChange ? (
          <SettingsRow
            label={
              <SettingLabel
                title={<span id={botStyleLabelId}>助手形象风格</span>}
                description="切换新建和默认助手头像的绘制风格。"
              />
            }
            control={
              <div className="space-y-1">
                <ToggleGroup
                  aria-labelledby={botStyleLabelId}
                  data-testid="bot-style-select"
                  value={botAvatarSet ? [botAvatarSet] : []}
                  onValueChange={([next]) => {
                    if (!next || next === botAvatarSet) return;
                    setBotStyleError(null);
                    onBotAvatarSetChange(next as BotAvatarSet).catch(() =>
                      setBotStyleError(t`Couldn't update bot style`),
                    );
                  }}
                  spacing={1}
                  variant="segmented"
                  className="grid min-w-0 grid-cols-2"
                >
                  <ToggleGroupItem value="organic">经典</ToggleGroupItem>
                  <ToggleGroupItem value="rakazo">Rakazo</ToggleGroupItem>
                </ToggleGroup>
                {botStyleError ? (
                  <p role="alert" className="text-body-sm text-destructive">
                    {botStyleError}
                  </p>
                ) : null}
              </div>
            }
          />
        ) : null}

        <AppIconPicker />
      </SettingsGroup>

      <SettingsGroup title="语言与时区">
        <SettingsRow
          label={<SettingLabel title="界面语言" description="影响界面文案与日期时间显示格式。" />}
          control={<UiLocalePicker value={locale} onChange={chooseLocale} />}
        />

        {onTimezoneChange ? (
          <div data-testid="timezone-settings">
            <SettingsRow
              label={
                <SettingLabel
                  title={<span id={timezoneId}>所在时区</span>}
                  description="用于用量按天汇总与定时任务触发时间。"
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
                  className={`w-52 max-w-full font-mono text-[12px] ${SETTINGS_SELECT_PILL}`}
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
                    使用设备时区（{deviceTimezone.replaceAll("_", " ")}）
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
  const mode = notificationModePreference.use();
  const soundOn = notificationSoundPreference.use();
  const { me, chatSave, chatSaveDisabled } = useSharedChatPreferences();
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
      ? { text: "已开启", tone: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" }
      : permission === "denied"
        ? { text: "已被系统拦截", tone: "bg-destructive/12 text-destructive" }
        : permission === "unsupported"
          ? { text: "当前环境不支持", tone: "bg-secondary text-muted-foreground" }
          : { text: "未授权", tone: "bg-secondary text-muted-foreground" };

  return (
    <div className="space-y-7" data-testid="loom-notifications-panel">
      <SettingsGroup title="系统与桌面通知">
        <SettingsRow
          label={
            <SettingLabel
              title="系统通知权限"
              description={
                permission === "denied"
                  ? "已在浏览器或系统设置中被禁止，请前往站点权限重新允许通知。"
                  : "允许在切到后台或处理其他窗口时接收助手完成与等待确认提醒。"
              }
            />
          }
          control={
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${permissionLabel.tone}`}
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
                  开启通知
                </Button>
              ) : null}
            </div>
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={modeId}
              title="提醒范围"
              description="控制哪些助手事件会弹出桌面通知。"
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
                { value: "all", label: "全部活动（完成与确认）" },
                { value: "mentions", label: "仅需我确认或重要提醒" },
                { value: "dnd", label: "免打扰（暂停弹窗）" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={soundId}
              title="通知提示音"
              description="收到助手提醒时播放轻提示音。"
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
                试听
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
  onNameSaved,
  onAccountImported,
  onImportAgent,
}: Pick<
  SettingsGeneralProps,
  "email" | "name" | "onNameSaved" | "onAccountImported" | "onImportAgent"
>) {
  const { t } = useLingui();
  const account = accountDisplay({ name, email }, t`You`);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameId = useId();
  const [accountSecurity, setAccountSecurity] = useState<AccountSecurity | null>(null);
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const passkeysSupported = usePasskeysSupported();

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
      <SettingsGroup title="个人资料" data-testid="account-card">
        {editingName ? (
          <form
            className="space-y-3 px-4 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveName();
            }}
          >
            <Field>
              <FieldLabel htmlFor={nameId}>昵称</FieldLabel>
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
        <SettingsGroup title="账号安全">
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

      <ApiKeysSettings />
      <McpClientsSettings />

      <SettingsGroup title="账号数据与注销" data-testid="account-data">
        <AccountDataSettings onImported={onAccountImported} onImportAgent={onImportAgent} />
        <AccountAccess onSecurity={setAccountSecurity} />
      </SettingsGroup>
    </div>
  );
}

const SHORTCUT_OPTIONS = [
  { value: "", label: "关闭" },
  { value: "Alt+Space", label: "⌥ Option + Space" },
  { value: "CommandOrControl+Shift+L", label: "⌘ / Ctrl + ⇧ + L" },
  { value: "CommandOrControl+Shift+Space", label: "⌘ / Ctrl + ⇧ + Space" },
];

export function LoomAppBehaviorPanel() {
  const localBehavior = appBehaviorPreference.use();
  const linkBehavior = externalLinkBehaviorPreference.use();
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
      setDesktopError("桌面端系统设置保存失败，请检查系统权限。");
    }
  }

  const launchId = useId();
  const trayId = useId();
  const shortcutId = useId();
  const linksId = useId();

  return (
    <div className="space-y-6" data-testid="loom-app-behavior-panel">
      <SettingsGroup title="启动与窗口">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={launchId}
              title="开机自动启动"
              description="登录电脑时在后台自动启动桌面端。"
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
              title="关闭窗口时保留后台运行"
              description="点击关闭按钮时隐藏主窗口并驻留菜单栏/托盘，确保定时任务和消息提醒不中断。"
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
              title="全局唤醒快捷键"
              description="在任意软件中一键把主窗口呼出到最前面。"
            />
          }
          control={
            <OptionSelect
              id={shortcutId}
              data-testid="app-behavior-shortcut-select"
              className={`w-48 max-w-full font-mono text-[12px] ${SETTINGS_SELECT_PILL}`}
              value={localBehavior.globalShortcut}
              onValueChange={(value) => void updateAppBehavior({ globalShortcut: value })}
              options={SHORTCUT_OPTIONS}
            />
          }
        />
      </SettingsGroup>

      {desktopError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {desktopError}
        </p>
      ) : null}

      <SettingsGroup title="外部链接">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={linksId}
              title="打开外部链接的方式"
              description="选择点击外链时直接跳系统默认浏览器还是先弹窗确认。"
            />
          }
          control={
            <OptionSelect
              id={linksId}
              className={`w-52 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={linkBehavior}
              onValueChange={(next) =>
                externalLinkBehaviorPreference.set(next as ExternalLinkBehavior)
              }
              options={[
                { value: "ask_untrusted", label: "打开未信任站点前询问" },
                { value: "browser_direct", label: "直接用默认浏览器打开" },
              ]}
            />
          }
        />
      </SettingsGroup>

      {desktopBridge()?.server?.change ? (
        <SettingsGroup title="服务器连接">
          <SettingsRow
            label={
              <SettingLabel
                title="当前服务器连接"
                description="在桌面端切换所连接的自托管或本地服务地址。"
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
                切换服务器
              </Button>
            }
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}

const DOCK_SHORTCUT_OPTIONS = [
  { value: "", label: "关闭" },
  { value: "Alt+D", label: "⌥ Option + D" },
  { value: "CommandOrControl+Shift+D", label: "⌘ / Ctrl + ⇧ + D" },
];

export function LoomAgentDockPanel({ onOpenDock }: { onOpenDock?: () => void }) {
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
    const desktopPatch: Partial<RakazoDesktopAgentDockConfig> = {};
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
      setSaveError("桌面端停靠栏更新失败，请检查权限设置。");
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
              <PanelRight className="size-4" strokeWidth={1.85} />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-foreground">多助手屏幕边缘停靠栏</div>
            <p className="text-[12px] leading-[18px] text-muted-foreground">
              竖排多 BOT 随时点开即聊，支持截图粘贴/拖拽、图片高清预览与桌面端跨应用悬浮。
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0 rounded-full bg-primary px-4 py-2 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
          data-testid="agent-dock-preview-btn"
          onClick={handleExpandNow}
        >
          立即展开浮层
        </Button>
      </div>

      <SettingsGroup title="停靠栏配置">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={enabledId}
              title="启用智能体停靠栏"
              description="开启后在屏幕边缘显示多助手竖排停靠条，支持桌面端跨应用悬浮或网页端随手唤出。"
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
              title="停靠位置"
              description="选择停靠栏与对话浮层从屏幕哪一侧滑出。"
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
                { value: "right", label: "屏幕右侧" },
                { value: "left", label: "屏幕左侧" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={triggerId}
              title="展开方式"
              description="点击助手头像展开对话浮窗，或鼠标贴边悬停自动呼出。"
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
                { value: "click", label: "点击头像展开" },
                { value: "hover", label: "悬停自动展开" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={blurId}
              title="点击外部时自动收起"
              description="切回其他工作窗口或点击空白处后自动收起对话浮窗（保留边缘多 BOT 停靠条）。"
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
              title="边缘自动隐藏停靠条"
              description="开启后空闲时自动缩成屏幕边缘细条，鼠标靠近或助手有动态时再滑出头像列。"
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
              title="呼出 / 收起快捷键"
              description="在任意界面一键展开或收起对话浮窗。"
            />
          }
          control={
            <OptionSelect
              id={shortcutId}
              data-testid="agent-dock-shortcut-select"
              className={`w-48 max-w-full font-mono text-[12px] ${SETTINGS_SELECT_PILL}`}
              value={dockConfig.shortcut}
              onValueChange={(value) => void updateDock({ shortcut: value })}
              options={DOCK_SHORTCUT_OPTIONS}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title="停靠栏中的助手"
        meta={
          <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
            已固定 {pinnedIds.length} / {bots.length}
          </span>
        }
      >
        {bots.length === 0 ? (
          <div className="px-5 py-4 text-[12px] text-muted-foreground">当前工作区还没有助手</div>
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
                      <div className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-foreground">
                        {bot.name}
                      </div>
                      {bot.status ? (
                        <div className="truncate text-[12px] leading-[18px] text-muted-foreground">
                          {bot.status === "working" ? "正在处理任务" : "随时待命"}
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
  children,
}: {
  hasCloudOrDevices?: boolean;
  children?: ReactNode;
}) {
  const prefs = computerUsePreferences.use();
  const confirmId = useId();
  const bgId = useId();

  return (
    <div className="space-y-6" data-testid="loom-computer-use-panel">
      <SettingsGroup title="控制与安全策略">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={confirmId}
              title="执行敏感操作前确认"
              description="涉及提交表单、付款、删除文件或系统设置更改时先弹出确认。"
            />
          }
          control={
            <Switch
              id={confirmId}
              data-testid="computer-use-confirm-toggle"
              checked={prefs.requireConfirmation}
              onCheckedChange={(checked) =>
                computerUsePreferences.set({ ...prefs, requireConfirmation: checked })
              }
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={bgId}
              title="允许后台窗口控制"
              description="开启后助手可在非当前焦点的应用窗口内继续执行操作。"
            />
          }
          control={
            <Switch
              id={bgId}
              data-testid="computer-use-bg-toggle"
              checked={prefs.allowBackgroundControl}
              onCheckedChange={(checked) =>
                computerUsePreferences.set({ ...prefs, allowBackgroundControl: checked })
              }
            />
          }
        />
      </SettingsGroup>

      {children}
    </div>
  );
}

export function LoomUpdatesPanel() {
  const prefs = updatePreferences.use();
  const hasDesktopUpdater = Boolean(desktopBridge()?.update);
  const channelId = useId();
  const downloadId = useId();
  const installId = useId();

  return (
    <div className="space-y-6" data-testid="loom-updates-panel">
      {hasDesktopUpdater ? <DesktopUpdateSection /> : null}

      <SettingsGroup title="更新策略">
        <SettingsRow
          label={
            <SettingLabel
              htmlFor={channelId}
              title="更新通道"
              description="稳定版适合日常主力创作；预览版会抢先推送最新功能与体验优化。"
            />
          }
          control={
            <OptionSelect
              id={channelId}
              data-testid="updates-channel-select"
              className={`w-48 max-w-full ${SETTINGS_SELECT_PILL}`}
              value={prefs.channel}
              onValueChange={(value) =>
                updatePreferences.set({ ...prefs, channel: value as UpdateChannel })
              }
              options={[
                { value: "stable", label: "稳定版（推荐）" },
                { value: "beta", label: "预览版（Beta）" },
              ]}
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={downloadId}
              title="自动下载更新"
              description="检测到新版本时在后台静默下载安装包，不打断当前工作。"
            />
          }
          control={
            <Switch
              id={downloadId}
              data-testid="updates-autodownload-toggle"
              checked={prefs.autoDownload}
              onCheckedChange={(checked) =>
                updatePreferences.set({ ...prefs, autoDownload: checked })
              }
            />
          }
        />

        <SettingsRow
          label={
            <SettingLabel
              htmlFor={installId}
              title="空闲时自动安装更新"
              description="助手全部处于空闲状态时自动重启并完成版本更新。"
            />
          }
          control={
            <Switch
              id={installId}
              data-testid="updates-autoinstall-toggle"
              checked={prefs.autoInstall}
              onCheckedChange={(checked) =>
                updatePreferences.set({ ...prefs, autoInstall: checked })
              }
            />
          }
        />
      </SettingsGroup>
    </div>
  );
}
