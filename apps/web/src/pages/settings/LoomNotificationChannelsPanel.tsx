import { useLingui } from "@lingui/react/macro";
import type {
  LoomNotificationChannel,
  LoomNotificationChannelProvider,
} from "@loom/contracts/workflow-graph";
import { Button, Input, Switch, toast } from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleCheck as CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Send,
  Trash2,
  CircleX as XCircle,
} from "lucide-react";
import { useState } from "react";
import {
  SETTINGS_PILL_BUTTON,
  SettingsGroup,
  SettingsRow,
} from "../../components/settings/SettingsRows";
import {
  LOOM_NOTIFICATION_CHANNELS_QUERY_KEY,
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
    label: "飞书群机器人",
    shortLabel: "飞书",
    badgeClass: "bg-[#3370FF]/12 text-[#245BDB] border-[#3370FF]/25",
    urlPlaceholder: "https://open.feishu.cn/open-apis/bot/v2/hook/...",
    helperText: "在飞书群「设置 → 群机器人 → 添加自定义机器人」中复制 Webhook 地址，可选填签名校验密钥。",
    supportsSecret: true,
  },
  dingtalk: {
    id: "dingtalk",
    label: "钉钉群机器人",
    shortLabel: "钉钉",
    badgeClass: "bg-[#0089FF]/12 text-[#0066CC] border-[#0089FF]/25",
    urlPlaceholder: "https://oapi.dingtalk.com/robot/send?access_token=...",
    helperText: "在钉钉群「群设置 → 智能群助手 → 自定义机器人」复制 Webhook；开启加签时填写 SEC 开头的密钥。",
    supportsSecret: true,
  },
  wecom: {
    id: "wecom",
    label: "企业微信群机器人",
    shortLabel: "企业微信",
    badgeClass: "bg-[#2E9E5B]/12 text-[#1E7A42] border-[#2E9E5B]/25",
    urlPlaceholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...",
    helperText: "在企业微信群「群设置 → 群机器人 → 添加机器人」中复制 Webhook 地址。",
    supportsSecret: false,
  },
  slack: {
    id: "slack",
    label: "Slack Webhook",
    shortLabel: "Slack",
    badgeClass: "bg-[#611F69]/12 text-[#611F69] border-[#611F69]/25 dark:text-[#E0A9E8]",
    urlPlaceholder: "https://hooks.slack.com/services/T.../B.../...",
    helperText: "在 Slack App 的 Incoming Webhooks 中启用并复制目标频道的 Webhook URL。",
    supportsSecret: false,
  },
  telegram: {
    id: "telegram",
    label: "Telegram 机器人",
    shortLabel: "Telegram",
    badgeClass: "bg-[#229ED9]/12 text-[#1982B5] border-[#229ED9]/25",
    urlPlaceholder: "",
    helperText: "通过 @BotFather 创建机器人拿到 Bot Token，再填入接收消息的群组或个人 Chat ID。",
    supportsSecret: false,
  },
  webhook: {
    id: "webhook",
    label: "自定义 Webhook",
    shortLabel: "Webhook",
    badgeClass: "bg-muted text-foreground/80 border-border/80",
    urlPlaceholder: "https://example.com/hooks/loom",
    helperText: "向任意 HTTP 接口推送标准 JSON 消息体，填写真实密钥时将附带 HMAC-SHA256 请求头签名。",
    supportsSecret: true,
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

function defaultNameFor(provider: LoomNotificationChannelProvider): string {
  switch (provider) {
    case "feishu":
      return "飞书通知群";
    case "dingtalk":
      return "钉钉通知群";
    case "wecom":
      return "企业微信通知群";
    case "slack":
      return "Slack 频道";
    case "telegram":
      return "Telegram 通知";
    case "webhook":
      return "自定义推送";
  }
}

export function LoomNotificationChannelsPanel() {
  const { i18n } = useLingui();
  const isZh = i18n.locale.startsWith("zh");
  const queryClient = useQueryClient();

  const { data: channels = [], isLoading } = useQuery({
    queryKey: LOOM_NOTIFICATION_CHANNELS_QUERY_KEY,
    queryFn: () => loomNotificationChannelsApi.list(),
  });

  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: LOOM_NOTIFICATION_CHANNELS_QUERY_KEY });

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
      toast.info(isZh ? "请填写渠道名称" : "Please enter a channel name");
      return;
    }

    setSaving(true);
    try {
      if (form.mode === "create") {
        await loomNotificationChannelsApi.create({
          provider: form.provider,
          name: trimmedName,
          ...(form.provider === "telegram"
            ? { botToken: form.botToken.trim(), chatId: form.chatId.trim() }
            : { webhookUrl: form.webhookUrl.trim() }),
          ...(form.secret.trim() ? { secret: form.secret.trim() } : {}),
        });
        toast.success(isZh ? `已添加渠道「${trimmedName}」，可点击测试验证连通` : `Added ${trimmedName}`);
      } else if (form.editingId) {
        await loomNotificationChannelsApi.update(form.editingId, {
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
        });
        toast.success(isZh ? `已保存「${trimmedName}」` : `Saved ${trimmedName}`);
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
      await loomNotificationChannelsApi.update(channel.id, { enabled });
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
      const res = await loomNotificationChannelsApi.test(channel.id);
      if (res.ok) {
        toast.success(res.summary || `测试消息已发送至「${channel.name}」`);
      } else {
        toast.error(res.error || `「${channel.name}」测试发送失败`);
      }
      await invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (channel: LoomNotificationChannel) => {
    setBusyId(channel.id);
    try {
      await loomNotificationChannelsApi.remove(channel.id);
      toast.success(isZh ? `已移除渠道「${channel.name}」` : `Removed ${channel.name}`);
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

  return (
    <SettingsGroup
      title={isZh ? "推送与通知渠道" : "Notification Channels"}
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
            {isZh ? "添加渠道" : "Add channel"}
          </Button>
        ) : null
      }
    >
      {isLoading ? (
        <SettingsRow
          label={
            <span className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{isZh ? "正在加载已连接渠道..." : "Loading channels..."}</span>
            </span>
          }
        />
      ) : null}

      {!isLoading && channels.length === 0 && !form ? (
        <div className="px-4 py-4">
          <p className="text-body-sm text-muted-foreground">
            {isZh
              ? "连接飞书、钉钉、企业微信、Slack 或 Telegram 后，工作流通知节点即可直接选择并把结果推送到对应群组。"
              : "Connect Feishu, DingTalk, WeCom, Slack, or Telegram here so workflow notify nodes can send updates directly."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PROVIDER_ORDER.map((id) => {
              const meta = NOTIFICATION_PROVIDER_META[id];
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
                  {isZh ? `连接${meta.shortLabel}` : `Connect ${meta.shortLabel}`}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}

      {channels.map((channel) => {
        const meta = NOTIFICATION_PROVIDER_META[channel.provider];
        const isTesting = testingId === channel.id;
        const isBusy = busyId === channel.id || isTesting;

        return (
          <SettingsRow
            key={channel.id}
            label={
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                  >
                    {meta.shortLabel}
                  </span>
                  <span className="text-body font-medium text-foreground">{channel.name}</span>
                  {channel.lastTestStatus === "ok" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="size-3" />
                      {isZh ? "已连通" : "Verified"}
                    </span>
                  ) : channel.lastTestStatus === "error" ? (
                    <span
                      title={channel.lastTestError || "最近一次测试失败"}
                      className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive"
                    >
                      <XCircle className="size-3" />
                      {isZh ? "测试失败" : "Test failed"}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {isZh ? "未测试" : "Untested"}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
                  <span className="font-mono text-[12px]">{channel.endpointPreview}</span>
                  {channel.hasSecret ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                      {isZh ? "已配签名密钥" : "Signed"}
                    </span>
                  ) : null}
                </div>
                {channel.lastTestStatus === "error" && channel.lastTestError ? (
                  <p className="text-[12px] text-destructive">{channel.lastTestError}</p>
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
                    <Loader2 className="mr-1 size-3.5 animate-spin" />
                  ) : (
                    <Send className="mr-1 size-3.5" />
                  )}
                  {isZh ? "测试" : "Test"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  aria-label={isZh ? "编辑渠道" : "Edit channel"}
                  onClick={() => openEditForm(channel)}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  aria-label={isZh ? "删除渠道" : "Delete channel"}
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => void handleDelete(channel)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
                <Switch
                  aria-label={isZh ? `启用 ${channel.name}` : `Enable ${channel.name}`}
                  checked={channel.enabled}
                  disabled={isBusy}
                  onCheckedChange={(checked) => void handleToggleEnabled(channel, checked)}
                />
              </div>
            }
          />
        );
      })}

      {form && providerMeta ? (
        <div className="space-y-4 bg-muted/30 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body font-medium text-foreground">
              {form.mode === "create"
                ? isZh
                  ? "连接新消息渠道"
                  : "Connect notification channel"
                : isZh
                  ? `编辑「${form.name || providerMeta.shortLabel}」`
                  : `Edit ${form.name || providerMeta.shortLabel}`}
            </span>
            {form.mode === "create" ? (
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_ORDER.map((id) => {
                  const meta = NOTIFICATION_PROVIDER_META[id];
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
                                  Object.values(NOTIFICATION_PROVIDER_META).some(
                                    (m) => defaultNameFor(m.id) === prev.name,
                                  )
                                    ? defaultNameFor(id)
                                    : prev.name,
                              }
                            : prev,
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                        active
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {meta.shortLabel}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <p className="text-body-sm text-muted-foreground">{providerMeta.helperText}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-[12px] font-medium text-foreground">
                {isZh ? "渠道名称" : "Channel name"}
              </span>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={defaultNameFor(form.provider)}
              />
            </label>

            {form.provider === "telegram" ? (
              <label className="space-y-1.5">
                <span className="text-[12px] font-medium text-foreground">Chat ID</span>
                <Input
                  value={form.chatId}
                  onChange={(e) => setForm({ ...form, chatId: e.target.value })}
                  placeholder="-1001234567890"
                />
              </label>
            ) : (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-[12px] font-medium text-foreground">
                  {isZh ? "Webhook 地址" : "Webhook URL"}
                </span>
                <Input
                  type="url"
                  value={form.webhookUrl}
                  onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
                  placeholder={
                    form.mode === "edit"
                      ? isZh
                        ? "留空则保留原 Webhook 地址"
                        : "Leave blank to keep existing URL"
                      : providerMeta.urlPlaceholder
                  }
                />
              </label>
            )}

            {form.provider === "telegram" ? (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-[12px] font-medium text-foreground">Bot Token</span>
                <Input
                  type="password"
                  value={form.botToken}
                  onChange={(e) => setForm({ ...form, botToken: e.target.value })}
                  placeholder={
                    form.mode === "edit"
                      ? isZh
                        ? "留空则保留原 Bot Token"
                        : "Leave blank to keep existing token"
                      : "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                  }
                />
              </label>
            ) : null}

            {providerMeta.supportsSecret ? (
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-[12px] font-medium text-foreground">
                  {isZh ? "签名密钥（可选）" : "Signing secret (optional)"}
                </span>
                <Input
                  type="password"
                  value={form.secret}
                  onChange={(e) =>
                    setForm({ ...form, secret: e.target.value, clearSecret: false })
                  }
                  placeholder={
                    form.mode === "edit"
                      ? isZh
                        ? "输入新密钥以替换，或留空保持不变"
                        : "Enter new secret or leave blank"
                      : form.provider === "dingtalk"
                        ? "SEC..."
                        : isZh
                          ? "开启安全签名时填写"
                          : "Optional HMAC secret"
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
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              {form.mode === "create" ? (isZh ? "保存连接" : "Save") : isZh ? "保存修改" : "Update"}
            </Button>
          </div>
        </div>
      ) : null}
    </SettingsGroup>
  );
}

const BUILTIN_TWO_WAY_APPS: ReadonlyArray<{ id: string; name: string; note: string }> = [
  { id: "lark", name: "飞书 / Lark", note: "私聊双向对话（需配置 LARK_APP_ID / LARK_APP_SECRET）" },
  { id: "slack", name: "Slack", note: "工作区与频道双向对话" },
  { id: "telegram", name: "Telegram", note: "机器人私聊与语音消息" },
  { id: "whatsapp", name: "WhatsApp", note: "账号扫码或云端通道" },
  { id: "teams", name: "Microsoft Teams", note: "企业通讯双向会话" },
];

export function MessagingAppsReadinessCard() {
  const { i18n } = useLingui();
  const isZh = i18n.locale.startsWith("zh");

  return (
    <SettingsGroup title={isZh ? "双向通讯应用（对话接入）" : "Two-way Chat Apps"}>
      <SettingsRow
        label={
          <div className="space-y-1">
            <div className="text-body font-medium text-foreground">
              {isZh ? "服务端双向对话通道未开启" : "Two-way chat apps are not configured on this server"}
            </div>
            <p className="text-body-sm text-muted-foreground">
              {isZh
                ? "如果你只需要让工作流把结果推送到飞书、钉钉、企微或 Slack 群里，直接使用上方的「推送与通知渠道」即可，无需配置服务端应用。"
                : "To push workflow notifications into group chats, configure a webhook channel above without server-side app setup."}
            </p>
          </div>
        }
      >
        <div className="mt-3 flex flex-wrap gap-2">
          {BUILTIN_TWO_WAY_APPS.map((item) => (
            <span
              key={item.id}
              title={item.note}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground"
            >
              <span>{item.name}</span>
              <span className="text-[11px] opacity-75">
                {isZh ? "未启用" : "Inactive"}
              </span>
            </span>
          ))}
        </div>
      </SettingsRow>
    </SettingsGroup>
  );
}
