import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type {
  LoomNotificationChannel,
  LoomNotificationChannelProvider,
} from "@designpod/canvas-contracts/workflow-graph";
import { Button, Input, Switch, toast } from "@designpod/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleCheck as CheckCircle2,
  LoaderCircle,
  Pencil,
  Plus,
  Send,
  Trash2,
  CircleX as XCircle,
} from "lucide-react";
import { useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  SETTINGS_PILL_BUTTON,
  SettingsGroup,
  SettingsRow,
} from "../../components/settings/SettingsRows";
import {
  DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
  loomNotificationChannelsApi,
} from "../../lib/loom/loom-api-client";

export interface NotificationProviderMeta {
  readonly id: LoomNotificationChannelProvider;
  readonly label: string;
  readonly shortLabel: string;
  readonly badgeClass: string;
  readonly urlPlaceholder: string;
  readonly helperText: string;
  readonly supportsSecret: boolean;
}

export const NOTIFICATION_PROVIDER_META: Readonly<
  Record<LoomNotificationChannelProvider, NotificationProviderMeta>
> = {
  feishu: {
    id: "feishu",
    label: "Feishu Group Bot",
    shortLabel: "Feishu",
    badgeClass: "bg-[#3370FF]/12 text-[#245BDB] border-[#3370FF]/25",
    urlPlaceholder: "https://open.feishu.cn/open-apis/bot/v2/hook/...",
    helperText:
      "In your Feishu group, go to Settings → Group Bots → Add Custom Bot to copy the Webhook URL, and optionally enter the signing secret.",
    supportsSecret: true,
  },
  dingtalk: {
    id: "dingtalk",
    label: "DingTalk Group Bot",
    shortLabel: "DingTalk",
    badgeClass: "bg-[#0089FF]/12 text-[#0066CC] border-[#0089FF]/25",
    urlPlaceholder: "https://oapi.dingtalk.com/robot/send?access_token=...",
    helperText:
      "In your DingTalk group, go to Group Settings → Smart Group Assistant → Custom Robot to copy the Webhook; enter the SEC... secret if signing is enabled.",
    supportsSecret: true,
  },
  wecom: {
    id: "wecom",
    label: "WeCom Group Bot",
    shortLabel: "WeCom",
    badgeClass: "bg-[#2E9E5B]/12 text-[#1E7A42] border-[#2E9E5B]/25",
    urlPlaceholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...",
    helperText: "In your WeCom group, go to Group Settings → Group Bots → Add Bot to copy the Webhook URL.",
    supportsSecret: false,
  },
  slack: {
    id: "slack",
    label: "Slack Webhook",
    shortLabel: "Slack",
    badgeClass: "bg-[#611F69]/12 text-[#611F69] border-[#611F69]/25 dark:text-[#E0A9E8]",
    urlPlaceholder: "https://hooks.slack.com/services/T.../B.../...",
    helperText: "Enable Incoming Webhooks in your Slack App and copy the Webhook URL for the target channel.",
    supportsSecret: false,
  },
  telegram: {
    id: "telegram",
    label: "Telegram Bot",
    shortLabel: "Telegram",
    badgeClass: "bg-[#229ED9]/12 text-[#1982B5] border-[#229ED9]/25",
    urlPlaceholder: "",
    helperText: "Create a bot via @BotFather to obtain a Bot Token, then enter the group or user Chat ID.",
    supportsSecret: false,
  },
  webhook: {
    id: "webhook",
    label: "Custom Webhook",
    shortLabel: "Webhook",
    badgeClass: "bg-muted text-foreground/80 border-border/80",
    urlPlaceholder: "https://example.com/hooks/loom",
    helperText:
      "Send a standard JSON payload to any HTTP endpoint. Providing a secret adds an HMAC-SHA256 signature header.",
    supportsSecret: true,
  },
};

const NOTIFICATION_PROVIDER_I18N: Readonly<
  Record<
    LoomNotificationChannelProvider,
    {
      label: ReturnType<typeof msg>;
      shortLabel: ReturnType<typeof msg>;
      helperText: ReturnType<typeof msg>;
      defaultName: ReturnType<typeof msg>;
    }
  >
> = {
  feishu: {
    label: msg`Feishu Group Bot`,
    shortLabel: msg`Feishu`,
    helperText: msg`In your Feishu group, go to Settings → Group Bots → Add Custom Bot to copy the Webhook URL, and optionally enter the signing secret.`,
    defaultName: msg`Feishu notification group`,
  },
  dingtalk: {
    label: msg`DingTalk Group Bot`,
    shortLabel: msg`DingTalk`,
    helperText: msg`In your DingTalk group, go to Group Settings → Smart Group Assistant → Custom Robot to copy the Webhook; enter the SEC... secret if signing is enabled.`,
    defaultName: msg`DingTalk notification group`,
  },
  wecom: {
    label: msg`WeCom Group Bot`,
    shortLabel: msg`WeCom`,
    helperText: msg`In your WeCom group, go to Group Settings → Group Bots → Add Bot to copy the Webhook URL.`,
    defaultName: msg`WeCom notification group`,
  },
  slack: {
    label: msg`Slack Webhook`,
    shortLabel: msg`Slack`,
    helperText: msg`Enable Incoming Webhooks in your Slack App and copy the Webhook URL for the target channel.`,
    defaultName: msg`Slack channel`,
  },
  telegram: {
    label: msg`Telegram Bot`,
    shortLabel: msg`Telegram`,
    helperText: msg`Create a bot via @BotFather to obtain a Bot Token, then enter the group or user Chat ID.`,
    defaultName: msg`Telegram notification`,
  },
  webhook: {
    label: msg`Custom Webhook`,
    shortLabel: msg`Webhook`,
    helperText: msg`Send a standard JSON payload to any HTTP endpoint. Providing a secret adds an HMAC-SHA256 signature header.`,
    defaultName: msg`Custom webhook`,
  },
};

const PROVIDER_ORDER: readonly LoomNotificationChannelProvider[] = [
  "feishu",
  "dingtalk",
  "wecom",
  "slack",
  "telegram",
  "webhook",
];

type FormState = {
  mode: "create" | "edit";
  editingId?: string;
  provider: LoomNotificationChannelProvider;
  name: string;
  webhookUrl: string;
  secret: string;
  clearSecret: boolean;
  botToken: string;
  chatId: string;
};

export function LoomNotificationChannelsPanel({ spaceId }: { spaceId?: string | null } = {}) {
  const { t, i18n } = useLingui();
  const defaultNameFor = (provider: LoomNotificationChannelProvider) =>
    i18n._(NOTIFICATION_PROVIDER_I18N[provider].defaultName);
  const queryClient = useQueryClient();
  const queryKey = spaceId
    ? [...DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY, spaceId]
    : DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY;

  const { data: channels = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => loomNotificationChannelsApi.list(spaceId),
  });

  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const openCreateForm = (provider: LoomNotificationChannelProvider = "feishu") => {
    setForm({
      mode: "create",
      provider,
      name: defaultNameFor(provider),
      webhookUrl: "",
      secret: "",
      clearSecret: false,
      botToken: "",
      chatId: "",
    });
  };

  const openEditForm = (channel: LoomNotificationChannel) => {
    setForm({
      mode: "edit",
      editingId: channel.id,
      provider: channel.provider,
      name: channel.name,
      webhookUrl: "",
      secret: "",
      clearSecret: false,
      botToken: "",
      chatId: channel.chatId ?? "",
    });
  };

  const handleSave = async () => {
    if (!form || saving) return;
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast.info(t`Please enter a channel name`);
      return;
    }

    setSaving(true);
    try {
      if (form.mode === "create") {
        await loomNotificationChannelsApi.create(
          {
            provider: form.provider,
            name: trimmedName,
            ...(form.provider === "telegram"
              ? { botToken: form.botToken.trim(), chatId: form.chatId.trim() }
              : { webhookUrl: form.webhookUrl.trim() }),
            ...(form.secret.trim() ? { secret: form.secret.trim() } : {}),
          },
          spaceId,
        );
        toast.success(t`Added channel "${trimmedName}". Click Test to verify connectivity.`);
      } else if (form.editingId) {
        await loomNotificationChannelsApi.update(
          form.editingId,
          {
            name: trimmedName,
            ...(form.provider === "telegram"
              ? {
                  ...(form.botToken.trim() ? { botToken: form.botToken.trim() } : {}),
                  ...(form.chatId.trim() ? { chatId: form.chatId.trim() } : {}),
                }
              : {
                  ...(form.webhookUrl.trim() ? { webhookUrl: form.webhookUrl.trim() } : {}),
                }),
            ...(form.clearSecret
              ? { clearSecret: true }
              : form.secret.trim()
                ? { secret: form.secret.trim() }
                : {}),
          },
          spaceId,
        );
        toast.success(t`Saved "${trimmedName}"`);
      }
      setForm(null);
      await invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (channel: LoomNotificationChannel, enabled: boolean) => {
    setBusyId(channel.id);
    try {
      await loomNotificationChannelsApi.update(channel.id, { enabled }, spaceId);
      await invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (channel: LoomNotificationChannel) => {
    setTestingId(channel.id);
    try {
      const res = await loomNotificationChannelsApi.test(channel.id, spaceId);
      if (res.ok) {
        toast.success(res.summary || t`Test message sent to "${channel.name}"`);
      } else {
        toast.error(res.error || t`Failed to send test message to "${channel.name}"`);
      }
      await invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setTestingId(null);
    }
  };

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDelete = async (channel: LoomNotificationChannel) => {
    const ok = await confirm({
      title: t`Delete channel "${channel.name}"?`,
      description: t`Workflows and scheduled tasks using this channel will stop receiving notifications. This cannot be undone.`,
      confirmLabel: t`Delete`,
    });
    if (!ok) return;
    setBusyId(channel.id);
    try {
      await loomNotificationChannelsApi.remove(channel.id, spaceId);
      toast.success(t`Removed channel "${channel.name}"`);
      if (form?.editingId === channel.id) {
        setForm(null);
      }
      await invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyId(null);
    }
  };

  const providerMeta = form ? NOTIFICATION_PROVIDER_META[form.provider] : null;
  const providerI18n = form ? NOTIFICATION_PROVIDER_I18N[form.provider] : null;

  return (
    <SettingsGroup
      title={t`Notification Channels`}
      data-testid="loom-notification-channels"
      action={
        !form ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={SETTINGS_PILL_BUTTON}
            onClick={() => openCreateForm("feishu")}
          >
            <Plus className="mr-1 size-3.5" />
            {t`Add channel`}
          </Button>
        ) : null
      }
    >
      {isLoading ? (
        <SettingsRow
          label={
            <span className="flex items-center gap-2 text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              <span>{t`Loading connected channels...`}</span>
            </span>
          }
        />
      ) : null}

      {!isLoading && channels.length === 0 && !form ? (
        <div className="px-4 py-4">
          <p className="text-body-sm text-muted-foreground">
            {t`Connect Feishu, DingTalk, WeCom, Slack, or Telegram here so workflow notify nodes can push updates directly to your groups.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PROVIDER_ORDER.map((id) => {
              const shortLabel = i18n._(NOTIFICATION_PROVIDER_I18N[id].shortLabel);
              return (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant="secondary"
                  className={SETTINGS_PILL_BUTTON}
                  onClick={() => openCreateForm(id)}
                >
                  <Plus className="mr-1 size-3.5" />
                  {t`Connect ${shortLabel}`}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}

      {channels.map((channel) => {
        const meta = NOTIFICATION_PROVIDER_META[channel.provider];
        const shortLabel = i18n._(NOTIFICATION_PROVIDER_I18N[channel.provider].shortLabel);
        const isTesting = testingId === channel.id;
        const isBusy = busyId === channel.id || isTesting;

        return (
          <SettingsRow
            key={channel.id}
            label={
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-caption font-medium ${meta.badgeClass}`}
                  >
                    {shortLabel}
                  </span>
                  <span className="text-body font-medium text-foreground">{channel.name}</span>
                  {channel.lastTestStatus === "ok" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-caption font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="size-3" />
                      {t`Verified`}
                    </span>
                  ) : channel.lastTestStatus === "error" ? (
                    <span
                      title={channel.lastTestError || t`Last test failed`}
                      className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-caption font-medium text-destructive"
                    >
                      <XCircle className="size-3" />
                      {t`Test failed`}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                      {t`Untested`}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
                  <span className="font-mono text-label">{channel.endpointPreview}</span>
                  {channel.hasSecret ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-caption">
                      {t`Signed`}
                    </span>
                  ) : null}
                </div>
                {channel.lastTestStatus === "error" && channel.lastTestError ? (
                  <p className="text-label text-destructive">{channel.lastTestError}</p>
                ) : null}
              </div>
            }
            control={
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className={SETTINGS_PILL_BUTTON}
                  disabled={isBusy}
                  onClick={() => void handleTest(channel)}
                >
                  {isTesting ? (
                    <LoaderCircle className="mr-1 size-3.5 animate-spin" />
                  ) : (
                    <Send className="mr-1 size-3.5" />
                  )}
                  {t`Test`}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  aria-label={t`Edit channel`}
                  onClick={() => openEditForm(channel)}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  aria-label={t`Delete channel`}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => void handleDelete(channel)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
                <Switch
                  aria-label={t`Enable ${channel.name}`}
                  checked={channel.enabled}
                  disabled={isBusy}
                  onCheckedChange={(checked) => void handleToggleEnabled(channel, checked)}
                />
              </div>
            }
          />
        );
      })}

      {form && providerMeta && providerI18n ? (
        <div className="space-y-4 bg-muted/30 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body font-medium text-foreground">
              {form.mode === "create"
                ? t`Connect notification channel`
                : t`Edit "${form.name || i18n._(providerI18n.shortLabel)}"`}
            </span>
            {form.mode === "create" ? (
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_ORDER.map((id) => {
                  const shortLabel = i18n._(NOTIFICATION_PROVIDER_I18N[id].shortLabel);
                  const active = form.provider === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        setForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                provider: id,
                                name:
                                  !prev.name ||
                                  Object.values(NOTIFICATION_PROVIDER_I18N).some(
                                    (m) => i18n._(m.defaultName) === prev.name,
                                  )
                                    ? defaultNameFor(id)
                                    : prev.name,
                              }
                            : prev,
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-label font-medium transition-colors ${
                        active
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <p className="text-body-sm text-muted-foreground">{i18n._(providerI18n.helperText)}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-label font-medium text-foreground">{t`Channel name`}</span>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={defaultNameFor(form.provider)}
              />
            </label>

            {form.provider === "telegram" ? (
              <label className="space-y-1.5">
                <span className="text-label font-medium text-foreground">Chat ID</span>
                <Input
                  value={form.chatId}
                  onChange={(e) => setForm({ ...form, chatId: e.target.value })}
                  placeholder="-1001234567890"
                />
              </label>
            ) : (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-label font-medium text-foreground">{t`Webhook URL`}</span>
                <Input
                  type="url"
                  value={form.webhookUrl}
                  onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
                  placeholder={
                    form.mode === "edit"
                      ? t`Leave blank to keep existing URL`
                      : providerMeta.urlPlaceholder
                  }
                />
              </label>
            )}

            {form.provider === "telegram" ? (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-label font-medium text-foreground">Bot Token</span>
                <Input
                  type="password"
                  value={form.botToken}
                  onChange={(e) => setForm({ ...form, botToken: e.target.value })}
                  placeholder={
                    form.mode === "edit"
                      ? t`Leave blank to keep existing token`
                      : "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                  }
                />
              </label>
            ) : null}

            {providerMeta.supportsSecret ? (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-label font-medium text-foreground">
                  {t`Signing secret (optional)`}
                </span>
                <Input
                  type="password"
                  value={form.secret}
                  onChange={(e) => setForm({ ...form, secret: e.target.value, clearSecret: false })}
                  placeholder={
                    form.mode === "edit"
                      ? t`Enter a new secret to replace, or leave blank`
                      : form.provider === "dingtalk"
                        ? "SEC..."
                        : t`Optional HMAC secret`
                  }
                />
              </label>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => setForm(null)}
            >
              {t`Cancel`}
            </Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
              {saving ? <LoaderCircle className="mr-1.5 size-3.5 animate-spin" /> : null}
              {form.mode === "create" ? t`Save connection` : t`Save changes`}
            </Button>
          </div>
        </div>
      ) : null}
      {confirmDialog}
    </SettingsGroup>
  );
}

const BUILTIN_TWO_WAY_APPS = [
  {
    id: "lark",
    name: msg`Feishu / Lark`,
    note: msg`Two-way direct chat (requires LARK_APP_ID / LARK_APP_SECRET)`,
  },
  { id: "slack", name: msg`Slack`, note: msg`Two-way workspace and channel chat` },
  { id: "telegram", name: msg`Telegram`, note: msg`Bot direct messages and voice notes` },
  { id: "whatsapp", name: msg`WhatsApp`, note: msg`QR-linked or cloud channel` },
  { id: "teams", name: msg`Microsoft Teams`, note: msg`Enterprise two-way messaging` },
] as const;

export function MessagingAppsReadinessCard() {
  const { t, i18n } = useLingui();

  return (
    <SettingsGroup title={t`Two-way Chat Apps`}>
      <SettingsRow
        label={
          <div className="space-y-1">
            <div className="text-body font-medium text-foreground">
              {t`Two-way chat apps are not configured on this server`}
            </div>
            <p className="text-body-sm text-muted-foreground">
              {t`To push workflow notifications into Feishu, DingTalk, WeCom, or Slack groups, simply configure a notification channel above without server-side app setup.`}
            </p>
          </div>
        }
      >
        <div className="mt-3 flex flex-wrap gap-2">
          {BUILTIN_TWO_WAY_APPS.map((item) => (
            <span
              key={item.id}
              title={i18n._(item.note)}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-label text-muted-foreground"
            >
              <span>{i18n._(item.name)}</span>
              <span className="text-caption opacity-75">{t`Inactive`}</span>
            </span>
          ))}
        </div>
      </SettingsRow>
    </SettingsGroup>
  );
}
