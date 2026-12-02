import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  LoomNotificationChannel,
  LoomNotificationChannelCreateInput,
  LoomNotificationChannelProvider,
  LoomNotificationChannelUpdateInput,
} from "@loom/contracts/workflow-graph";
import { LOOM_NOTIFICATION_CHANNEL_PROVIDERS } from "@loom/contracts/workflow-graph";
import type { LoomMediaSecretCipher } from "@loom/engine/media/config-store";

interface StoredNotificationChannel {
  id: string;
  provider: LoomNotificationChannelProvider;
  name: string;
  enabled: boolean;
  encryptedWebhookUrl?: string;
  encryptedSecret?: string;
  encryptedBotToken?: string;
  chatId?: string;
  endpointPreview: string;
  lastTestStatus?: "ok" | "error";
  lastTestAt?: number;
  lastTestError?: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredNotificationChannelsFile {
  version: 1;
  spaces: Record<string, StoredNotificationChannel[]>;
}

export interface DecryptedNotificationChannel {
  readonly id: string;
  readonly provider: LoomNotificationChannelProvider;
  readonly name: string;
  readonly enabled: boolean;
  readonly webhookUrl?: string | undefined;
  readonly secret?: string | undefined;
  readonly botToken?: string | undefined;
  readonly chatId?: string | undefined;
}

export interface NotificationDeliveryPayload {
  readonly title: string;
  readonly message: string;
  readonly workflowName?: string | undefined;
  readonly runId?: string | undefined;
}

const PROVIDER_LABELS: Readonly<Record<LoomNotificationChannelProvider, string>> = {
  feishu: "飞书",
  dingtalk: "钉钉",
  wecom: "企业微信",
  slack: "Slack",
  telegram: "Telegram",
  webhook: "Webhook",
};

function isProvider(value: unknown): value is LoomNotificationChannelProvider {
  return (
    typeof value === "string" &&
    (LOOM_NOTIFICATION_CHANNEL_PROVIDERS as readonly string[]).includes(value)
  );
}

function validateHttpUrl(raw: string | undefined, label: string): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) throw new Error(`${label}不能为空`);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label}格式无效，请填写完整 URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label}仅支持 http:// 或 https:// 协议`);
  }
  return parsed.toString();
}

function maskWebhookUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const tail = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
    const shortTail = tail.length > 6 ? `••${tail.slice(-4)}` : tail || "...";
    return `${parsed.origin}/.../${shortTail}`;
  } catch {
    return "Webhook 已配置";
  }
}

function formatTelegramPreview(chatId: string): string {
  const trimmed = chatId.trim();
  if (trimmed.length <= 6) return `Chat ID: ${trimmed}`;
  return `Chat ID: ${trimmed.slice(0, 4)}••${trimmed.slice(-3)}`;
}

/** Manages encrypted notification & messaging channel configs per workspace. */
export class LoomNotificationChannelStore {
  readonly #filePath: string;
  readonly #cipher: LoomMediaSecretCipher;

  constructor(engineDataRoot: string, cipher: LoomMediaSecretCipher) {
    this.#filePath = join(engineDataRoot, "notification-channels.json");
    this.#cipher = cipher;
  }

  #readStore(): StoredNotificationChannelsFile {
    try {
      if (!existsSync(this.#filePath)) {
        return { version: 1, spaces: {} };
      }
      const raw = readFileSync(this.#filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredNotificationChannelsFile>;
      if (!parsed || typeof parsed !== "object" || !parsed.spaces || typeof parsed.spaces !== "object") {
        return { version: 1, spaces: {} };
      }
      return { version: 1, spaces: parsed.spaces };
    } catch {
      return { version: 1, spaces: {} };
    }
  }

  #writeStore(data: StoredNotificationChannelsFile): void {
    mkdirSync(dirname(this.#filePath), { recursive: true });
    writeFileSync(this.#filePath, JSON.stringify(data, null, 2), "utf8");
  }

  #encryptField(value: string): string {
    return this.#cipher.encrypt(value).toString("base64");
  }

  #decryptField(encoded: string | undefined): string | undefined {
    if (!encoded) return undefined;
    try {
      return this.#cipher.decrypt(Buffer.from(encoded, "base64"));
    } catch {
      return undefined;
    }
  }

  #toPublic(record: StoredNotificationChannel): LoomNotificationChannel {
    return {
      id: record.id,
      provider: record.provider,
      name: record.name,
      enabled: record.enabled,
      endpointPreview: record.endpointPreview,
      hasSecret: Boolean(record.encryptedSecret),
      ...(record.chatId ? { chatId: record.chatId } : {}),
      ...(record.lastTestStatus ? { lastTestStatus: record.lastTestStatus } : {}),
      ...(typeof record.lastTestAt === "number" ? { lastTestAt: record.lastTestAt } : {}),
      ...(record.lastTestError ? { lastTestError: record.lastTestError } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  list(spaceId: string): LoomNotificationChannel[] {
    const store = this.#readStore();
    const list = store.spaces[spaceId] ?? [];
    return list.map((item) => this.#toPublic(item));
  }

  getDecrypted(spaceId: string, id: string): DecryptedNotificationChannel | null {
    const store = this.#readStore();
    const record = (store.spaces[spaceId] ?? []).find((item) => item.id === id);
    if (!record) return null;
    return {
      id: record.id,
      provider: record.provider,
      name: record.name,
      enabled: record.enabled,
      webhookUrl: this.#decryptField(record.encryptedWebhookUrl),
      secret: this.#decryptField(record.encryptedSecret),
      botToken: this.#decryptField(record.encryptedBotToken),
      chatId: record.chatId,
    };
  }

  create(spaceId: string, input: LoomNotificationChannelCreateInput): LoomNotificationChannel {
    if (!isProvider(input.provider)) {
      throw new Error("不支持的消息渠道类型");
    }
    const name = input.name?.trim();
    if (!name) {
      throw new Error("渠道名称不能为空");
    }

    const now = Date.now();
    let encryptedWebhookUrl: string | undefined;
    let encryptedBotToken: string | undefined;
    let chatId: string | undefined;
    let endpointPreview: string;

    if (input.provider === "telegram") {
      const token = input.botToken?.trim();
      const chat = input.chatId?.trim();
      if (!token) throw new Error("Bot Token 不能为空");
      if (!chat) throw new Error("Chat ID 不能为空");
      encryptedBotToken = this.#encryptField(token);
      chatId = chat;
      endpointPreview = formatTelegramPreview(chat);
    } else {
      const url = validateHttpUrl(input.webhookUrl, "Webhook 地址");
      encryptedWebhookUrl = this.#encryptField(url);
      endpointPreview = maskWebhookUrl(url);
    }

    const secret = input.secret?.trim();
    const record: StoredNotificationChannel = {
      id: `ch-${randomUUID().slice(0, 8)}`,
      provider: input.provider,
      name,
      enabled: input.enabled !== false,
      ...(encryptedWebhookUrl ? { encryptedWebhookUrl } : {}),
      ...(secret ? { encryptedSecret: this.#encryptField(secret) } : {}),
      ...(encryptedBotToken ? { encryptedBotToken } : {}),
      ...(chatId ? { chatId } : {}),
      endpointPreview,
      createdAt: now,
      updatedAt: now,
    };

    const store = this.#readStore();
    const list = store.spaces[spaceId] ?? [];
    store.spaces[spaceId] = [...list, record];
    this.#writeStore(store);
    return this.#toPublic(record);
  }

  update(
    spaceId: string,
    id: string,
    input: LoomNotificationChannelUpdateInput,
  ): LoomNotificationChannel {
    const store = this.#readStore();
    const list = store.spaces[spaceId] ?? [];
    const idx = list.findIndex((item) => item.id === id);
    if (idx < 0) {
      throw new Error("找不到该消息渠道");
    }

    const current = list[idx]!;
    const next: StoredNotificationChannel = {
      ...current,
      updatedAt: Date.now(),
    };

    if (typeof input.name === "string") {
      const trimmed = input.name.trim();
      if (!trimmed) throw new Error("渠道名称不能为空");
      next.name = trimmed;
    }
    if (typeof input.enabled === "boolean") {
      next.enabled = input.enabled;
    }

    if (current.provider === "telegram") {
      if (typeof input.botToken === "string" && input.botToken.trim()) {
        next.encryptedBotToken = this.#encryptField(input.botToken.trim());
      }
      if (typeof input.chatId === "string") {
        const trimmedChat = input.chatId.trim();
        if (!trimmedChat) throw new Error("Chat ID 不能为空");
        next.chatId = trimmedChat;
        next.endpointPreview = formatTelegramPreview(trimmedChat);
      }
    } else if (typeof input.webhookUrl === "string" && input.webhookUrl.trim()) {
      const url = validateHttpUrl(input.webhookUrl, "Webhook 地址");
      next.encryptedWebhookUrl = this.#encryptField(url);
      next.endpointPreview = maskWebhookUrl(url);
    }

    if (input.clearSecret) {
      delete next.encryptedSecret;
    } else if (typeof input.secret === "string" && input.secret.trim()) {
      next.encryptedSecret = this.#encryptField(input.secret.trim());
    }

    const updated = [...list];
    updated[idx] = next;
    store.spaces[spaceId] = updated;
    this.#writeStore(store);
    return this.#toPublic(next);
  }

  remove(spaceId: string, id: string): void {
    const store = this.#readStore();
    const list = store.spaces[spaceId] ?? [];
    const filtered = list.filter((item) => item.id !== id);
    if (filtered.length === list.length) {
      throw new Error("找不到该消息渠道");
    }
    store.spaces[spaceId] = filtered;
    this.#writeStore(store);
  }

  recordTestResult(
    spaceId: string,
    id: string,
    status: "ok" | "error",
    error?: string,
  ): LoomNotificationChannel {
    const store = this.#readStore();
    const list = store.spaces[spaceId] ?? [];
    const idx = list.findIndex((item) => item.id === id);
    if (idx < 0) {
      throw new Error("找不到该消息渠道");
    }
    const current = list[idx]!;
    const next: StoredNotificationChannel = {
      ...current,
      lastTestStatus: status,
      lastTestAt: Date.now(),
      updatedAt: Date.now(),
    };
    if (status === "error" && error) {
      next.lastTestError = error;
    } else {
      delete next.lastTestError;
    }
    const updated = [...list];
    updated[idx] = next;
    store.spaces[spaceId] = updated;
    this.#writeStore(store);
    return this.#toPublic(next);
  }
}

async function parseJsonSafe(response: Response): Promise<Record<string, unknown> | null> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Sends a notification payload using the target platform's native bot protocol. */
export async function deliverToNotificationChannel(
  channel: DecryptedNotificationChannel,
  payload: NotificationDeliveryPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<{ summary: string }> {
  const title = payload.title.trim() || "Loom 工作流通知";
  const message = payload.message.trim() || title;
  const providerLabel = PROVIDER_LABELS[channel.provider] ?? channel.provider;

  if (channel.provider === "feishu") {
    if (!channel.webhookUrl) throw new Error("飞书 Webhook 地址缺失");
    const body: Record<string, unknown> = {
      msg_type: "interactive",
      card: {
        config: { wide_screen_mode: true },
        header: {
          title: { tag: "plain_text", content: title },
          template: "blue",
        },
        elements: [
          {
            tag: "markdown",
            content: message,
          },
        ],
      },
    };
    if (channel.secret) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const stringToSign = `${timestamp}\n${channel.secret}`;
      const sign = createHmac("sha256", stringToSign).update("").digest("base64");
      body.timestamp = timestamp;
      body.sign = sign;
    }
    const res = await fetchImpl(channel.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = await parseJsonSafe(res);
    const code = parsed?.code ?? parsed?.StatusCode;
    if (!res.ok || (typeof code === "number" && code !== 0)) {
      const errMsg =
        (typeof parsed?.msg === "string" && parsed.msg) ||
        (typeof parsed?.StatusMessage === "string" && parsed.StatusMessage) ||
        `HTTP ${res.status}`;
      throw new Error(`飞书发送失败：${errMsg}`);
    }
    return { summary: `已发送至${providerLabel}「${channel.name}」` };
  }

  if (channel.provider === "dingtalk") {
    if (!channel.webhookUrl) throw new Error("钉钉 Webhook 地址缺失");
    let targetUrl = channel.webhookUrl;
    if (channel.secret) {
      const timestamp = String(Date.now());
      const stringToSign = `${timestamp}\n${channel.secret}`;
      const sign = createHmac("sha256", channel.secret).update(stringToSign).digest("base64");
      const urlObj = new URL(channel.webhookUrl);
      urlObj.searchParams.set("timestamp", timestamp);
      urlObj.searchParams.set("sign", sign);
      targetUrl = urlObj.toString();
    }
    const res = await fetchImpl(targetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: {
          title,
          text: `### ${title}\n\n${message}`,
        },
      }),
    });
    const parsed = await parseJsonSafe(res);
    if (!res.ok || (typeof parsed?.errcode === "number" && parsed.errcode !== 0)) {
      const errMsg =
        (typeof parsed?.errmsg === "string" && parsed.errmsg) || `HTTP ${res.status}`;
      throw new Error(`钉钉发送失败：${errMsg}`);
    }
    return { summary: `已发送至${providerLabel}「${channel.name}」` };
  }

  if (channel.provider === "wecom") {
    if (!channel.webhookUrl) throw new Error("企业微信 Webhook 地址缺失");
    const res = await fetchImpl(channel.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: {
          content: `**${title}**\n\n${message}`,
        },
      }),
    });
    const parsed = await parseJsonSafe(res);
    if (!res.ok || (typeof parsed?.errcode === "number" && parsed.errcode !== 0)) {
      const errMsg =
        (typeof parsed?.errmsg === "string" && parsed.errmsg) || `HTTP ${res.status}`;
      throw new Error(`企业微信发送失败：${errMsg}`);
    }
    return { summary: `已发送至${providerLabel}「${channel.name}」` };
  }

  if (channel.provider === "slack") {
    if (!channel.webhookUrl) throw new Error("Slack Webhook 地址缺失");
    const res = await fetchImpl(channel.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: `${title}\n\n${message}`,
        blocks: [
          {
            type: "header",
            text: { type: "plain_text", text: title.slice(0, 150) },
          },
          {
            type: "section",
            text: { type: "mrkdwn", text: message.slice(0, 2900) },
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Slack 发送失败：HTTP ${res.status}`);
    }
    return { summary: `已发送至${providerLabel}「${channel.name}」` };
  }

  if (channel.provider === "telegram") {
    if (!channel.botToken || !channel.chatId) {
      throw new Error("Telegram Bot Token 或 Chat ID 缺失");
    }
    const url = `https://api.telegram.org/bot${encodeURIComponent(channel.botToken)}/sendMessage`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: channel.chatId,
        text: `${title}\n\n${message}`.slice(0, 4000),
      }),
    });
    const parsed = await parseJsonSafe(res);
    if (!res.ok || parsed?.ok === false) {
      const errMsg =
        (typeof parsed?.description === "string" && parsed.description) || `HTTP ${res.status}`;
      throw new Error(`Telegram 发送失败：${errMsg}`);
    }
    return { summary: `已发送至${providerLabel}「${channel.name}」` };
  }

  if (!channel.webhookUrl) throw new Error("Webhook 地址缺失");
  const bodyStr = JSON.stringify({
    event: "loom.notification",
    title,
    message,
    ...(payload.workflowName ? { workflowName: payload.workflowName } : {}),
    ...(payload.runId ? { runId: payload.runId } : {}),
    timestamp: Date.now(),
  });
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (channel.secret) {
    headers["x-loom-signature-256"] = `sha256=${createHmac("sha256", channel.secret).update(bodyStr).digest("hex")}`;
  }
  const res = await fetchImpl(channel.webhookUrl, {
    method: "POST",
    headers,
    body: bodyStr,
  });
  if (!res.ok) {
    throw new Error(`Webhook 发送失败：HTTP ${res.status}`);
  }
  return { summary: `已发送至${providerLabel}「${channel.name}」` };
}
