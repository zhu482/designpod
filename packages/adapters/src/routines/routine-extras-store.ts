import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { withAdvisoryFileLockSync } from "@designpod/studio-engine/atomic-fs";
import { assertOutboundHttpUrl } from "@designpod/studio-engine/inspiration/public-fetch";
import {
  deliverToNotificationChannel,
  LoomNotificationChannelStore,
} from "@designpod/studio-engine/notification-channels";
import { createAesSecretCipher } from "../runs/tools/run-tools-loom-shared.js";

export type RoutineWebhookFilterRule = {
  pointer: string;
  value: string;
};

export type RoutineWebhookFilterConfig = {
  eventType: string | null;
  filters: RoutineWebhookFilterRule[];
};

export type RoutineMissedPolicy = "skip" | "run-once";
export type RoutineLimitPolicy = "wait" | "skip";

export type RoutineDeliveryTarget =
  | {
      kind: "webhook";
      url: string;
      label?: string;
    }
  | {
      kind: "group";
      groupId: string;
      label?: string;
    }
  | {
      kind: "notification_channel";
      channelId: string;
      label?: string;
    };

export type RoutineHandoffConfig =
  | {
      kind: "bot";
      toBotId: string;
      instruction: string;
    }
  | {
      kind: "workflow";
      workflowId: string;
      instruction: string;
    };

export type RoutineExecutionTarget = {
  kind: "workflow";
  workflowId: string;
  triggerInput?: string;
};

export type RoutineExtrasConfig = {
  webhookFilter?: RoutineWebhookFilterConfig | null;
  missedPolicy?: RoutineMissedPolicy;
  limitPolicy?: RoutineLimitPolicy;
  quietNoUpdate?: boolean;
  deliveryTarget?: RoutineDeliveryTarget | null;
  handoff?: RoutineHandoffConfig | null;
  /** First-class direct execution target. When set to `workflow`, skips the bot LLM turn. */
  executionTarget?: RoutineExecutionTarget | null;
};

export type RoutineWorkflowRunStatus = "running" | "waiting" | "succeeded" | "failed" | "cancelled";

export type RoutineWorkflowRunRecord = {
  workflowRunId: string;
  workflowId: string;
  workflowName: string;
  status: RoutineWorkflowRunStatus;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string | null;
  waitingNodeTitle?: string | null;
  summary?: string | null;
  error?: string | null;
  scheduledFor?: string | null;
};

export type RoutineDeliveryRecord = {
  runId: string;
  status: "sent" | "failed";
  error: string | null;
  targetLabel: string;
  attempts: number;
  updatedAt: string;
  sentAt: string | null;
  textPreview?: string;
};

export type RoutineActivityRecord = {
  id: string;
  kind: "skipped" | "ignored" | "handoff";
  at: string;
  reason: string;
  detail?: string;
};

export type RoutineExtrasEntry = {
  config: RoutineExtrasConfig;
  deliveries: RoutineDeliveryRecord[];
  activity: RoutineActivityRecord[];
  workflowRuns?: RoutineWorkflowRunRecord[];
};

export type RoutineFeedRecord = {
  userId: string;
  spaceId: string;
  token: string;
  createdAt: string;
  updatedAt: string;
};

const MAX_DELIVERIES = 30;
const MAX_ACTIVITY = 50;
const MAX_WORKFLOW_RUNS = 30;

function findWorkspaceRoot(): string {
  let cursor = dirname(new URL(import.meta.url).pathname);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(cursor, "pnpm-workspace.yaml"))) {
      return cursor;
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return process.cwd();
}

/**
 * Resolves the shared Loom data root across `apps/api` and `apps/worker` even when each app runs
 * with a different `process.cwd()`.
 */
export function resolveSharedLoomDataDir(explicitDataDir?: string): string {
  const raw = explicitDataDir?.trim() || process.env.DATA_DIR?.trim() || "data";
  if (isAbsolute(raw)) return raw;
  return resolve(findWorkspaceRoot(), raw);
}

function extrasFilePath(dataDir?: string): string {
  return join(resolveSharedLoomDataDir(dataDir), "loom", "routine-extras.json");
}

function feedsFilePath(dataDir?: string): string {
  return join(resolveSharedLoomDataDir(dataDir), "loom", "routine-feeds.json");
}

function emptyEntry(): RoutineExtrasEntry {
  return {
    config: {},
    deliveries: [],
    activity: [],
    workflowRuns: [],
  };
}

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStore(filePath: string, value: unknown): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const temp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  renameSync(temp, filePath);
}

type StoredExtrasFile = {
  routines?: Record<string, RoutineExtrasEntry>;
};

type StoredFeedsFile = {
  feeds?: RoutineFeedRecord[];
};

function readExtrasStore(dataDir?: string): Record<string, RoutineExtrasEntry> {
  const parsed = readJsonStore<StoredExtrasFile>(extrasFilePath(dataDir), {});
  return parsed.routines && typeof parsed.routines === "object" ? parsed.routines : {};
}

export function readRoutineExtras(routineId: string, dataDir?: string): RoutineExtrasEntry {
  const all = readExtrasStore(dataDir);
  return normalizeEntry(all[routineId]);
}

export function readAllRoutineExtras(
  routineIds: readonly string[],
  dataDir?: string,
): Record<string, RoutineExtrasEntry> {
  const all = readExtrasStore(dataDir);
  const result: Record<string, RoutineExtrasEntry> = {};
  for (const id of routineIds) {
    const found = all[id];
    if (!found) continue;
    result[id] = normalizeEntry(found);
  }
  return result;
}

function mutateExtrasStoreLocked<T>(
  dataDir: string | undefined,
  mutator: (all: Record<string, RoutineExtrasEntry>) => { changed: boolean; result: T },
): T {
  const filePath = extrasFilePath(dataDir);
  return withAdvisoryFileLockSync(`${filePath}.lock`, () => {
    const all = readExtrasStore(dataDir);
    const { changed, result } = mutator(all);
    if (changed) {
      writeJsonStore(filePath, { routines: all });
    }
    return result;
  });
}

function normalizeEntry(found: RoutineExtrasEntry | undefined): RoutineExtrasEntry {
  if (!found) return emptyEntry();
  return {
    config: found.config && typeof found.config === "object" ? found.config : {},
    deliveries: Array.isArray(found.deliveries) ? found.deliveries : [],
    activity: Array.isArray(found.activity) ? found.activity : [],
    workflowRuns: Array.isArray(found.workflowRuns) ? found.workflowRuns : [],
  };
}

export function updateRoutineExtrasConfig(
  routineId: string,
  patch: Partial<RoutineExtrasConfig>,
  dataDir?: string,
): RoutineExtrasEntry {
  return mutateExtrasStoreLocked(dataDir, (all) => {
    const existing = normalizeEntry(all[routineId]);
    const next: RoutineExtrasEntry = {
      ...existing,
      config: {
        ...existing.config,
        ...patch,
      },
    };
    all[routineId] = next;
    return { changed: true, result: next };
  });
}

export function deleteRoutineExtras(routineId: string, dataDir?: string): void {
  mutateExtrasStoreLocked(dataDir, (all) => {
    if (!(routineId in all)) return { changed: false, result: undefined };
    delete all[routineId];
    return { changed: true, result: undefined };
  });
}

export function appendRoutineActivity(
  routineId: string,
  item: Omit<RoutineActivityRecord, "id">,
  dataDir?: string,
): RoutineActivityRecord {
  return mutateExtrasStoreLocked(dataDir, (all) => {
    const existing = normalizeEntry(all[routineId]);
    const record: RoutineActivityRecord = {
      id: randomUUID(),
      ...item,
    };
    all[routineId] = {
      ...existing,
      activity: [record, ...existing.activity].slice(0, MAX_ACTIVITY),
    };
    return { changed: true, result: record };
  });
}

export function recordRoutineDelivery(
  routineId: string,
  record: RoutineDeliveryRecord,
  dataDir?: string,
): RoutineDeliveryRecord {
  return mutateExtrasStoreLocked(dataDir, (all) => {
    const existing = normalizeEntry(all[routineId]);
    const rest = existing.deliveries.filter((item) => item.runId !== record.runId);
    all[routineId] = {
      ...existing,
      deliveries: [record, ...rest].slice(0, MAX_DELIVERIES),
    };
    return { changed: true, result: record };
  });
}

export function upsertRoutineWorkflowRun(
  routineId: string,
  record: RoutineWorkflowRunRecord,
  dataDir?: string,
): RoutineWorkflowRunRecord {
  return mutateExtrasStoreLocked(dataDir, (all) => {
    const existing = normalizeEntry(all[routineId]);
    const currentList = existing.workflowRuns ?? [];
    const prev = currentList.find((item) => item.workflowRunId === record.workflowRunId);
    const merged: RoutineWorkflowRunRecord = {
      ...prev,
      ...record,
      startedAt: prev?.startedAt || record.startedAt,
      scheduledFor: record.scheduledFor ?? prev?.scheduledFor ?? null,
    };
    const rest = currentList.filter((item) => item.workflowRunId !== record.workflowRunId);
    all[routineId] = {
      ...existing,
      workflowRuns: [merged, ...rest].slice(0, MAX_WORKFLOW_RUNS),
    };
    return { changed: true, result: merged };
  });
}

function lookupPointerValue(
  payload: unknown,
  rawPointer: string,
): { found: boolean; value: unknown } {
  const pointer = rawPointer.trim();
  if (!pointer) return { found: true, value: payload };

  const segments = pointer.startsWith("/")
    ? pointer
        .slice(1)
        .split("/")
        .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    : pointer.split(".");

  let current: unknown = payload;
  for (const segment of segments) {
    if (current === null || current === undefined) return { found: false, value: undefined };
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return { found: false, value: undefined };
      const idx = Number(segment);
      if (idx < 0 || idx >= current.length) return { found: false, value: undefined };
      current = current[idx];
      continue;
    }
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (!(segment in record)) return { found: false, value: undefined };
      current = record[segment];
      continue;
    }
    return { found: false, value: undefined };
  }
  return { found: true, value: current };
}

function scalarMatches(actual: unknown, expected: string): boolean {
  const trimmedExpected = expected.trim();
  if (actual === null) return trimmedExpected === "null";
  if (typeof actual === "string") return actual === expected || actual === trimmedExpected;
  if (typeof actual === "number" || typeof actual === "boolean") {
    return String(actual) === trimmedExpected;
  }
  try {
    return JSON.stringify(actual) === trimmedExpected;
  } catch {
    return false;
  }
}

export function matchesRoutineWebhookFilter(
  filter: RoutineWebhookFilterConfig | null | undefined,
  payload: Record<string, unknown>,
  headerEventType?: string | null,
): { matched: true } | { matched: false; reason: "event-type" | "filter"; detail: string } {
  if (!filter) return { matched: true };

  const expectedType = filter.eventType?.trim();
  if (expectedType) {
    const rawCandidate =
      headerEventType?.trim() ||
      (typeof payload.type === "string" ? payload.type.trim() : "") ||
      (typeof payload.event === "string" ? payload.event.trim() : "") ||
      (typeof payload.event_type === "string" ? payload.event_type.trim() : "");
    if (!rawCandidate || rawCandidate !== expectedType) {
      return {
        matched: false,
        reason: "event-type",
        detail: `期望事件类型「${expectedType}」，收到「${rawCandidate || "无"}」`,
      };
    }
  }

  for (const rule of filter.filters ?? []) {
    const pointer = rule.pointer.trim();
    if (!pointer && !rule.value.trim()) continue;
    const looked = lookupPointerValue(payload, pointer);
    if (!looked.found || !scalarMatches(looked.value, rule.value)) {
      return {
        matched: false,
        reason: "filter",
        detail: `字段 ${pointer || "/"} 期望「${rule.value}」，实际为「${
          looked.found ? String(looked.value) : "不存在"
        }」`,
      };
    }
  }

  return { matched: true };
}

export async function deliverRoutineResultWebhook(
  rawUrl: string,
  body: {
    routineId: string;
    routineName: string;
    runId: string;
    botId: string;
    botName: string;
    text: string;
    completedAt: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = await assertOutboundHttpUrl(rawUrl.trim());
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "投递地址格式无效或受安全策略拦截",
    };
  }

  const formattedText = `[${body.routineName} · ${body.botName}]\n${body.text}`;
  const payload = {
    event: "routine.completed",
    msgtype: "text",
    text: { content: formattedText },
    content: formattedText,
    routineId: body.routineId,
    routineName: body.routineName,
    runId: body.runId,
    botId: body.botId,
    botName: body.botName,
    completedAt: body.completedAt,
  };

  try {
    const response = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "投递请求失败",
    };
  }
}

function readFeedsStore(dataDir?: string): RoutineFeedRecord[] {
  const parsed = readJsonStore<StoredFeedsFile>(feedsFilePath(dataDir), {});
  return Array.isArray(parsed.feeds) ? parsed.feeds : [];
}

function writeFeedsStore(feeds: RoutineFeedRecord[], dataDir?: string): void {
  writeJsonStore(feedsFilePath(dataDir), { feeds });
}

export function getOrCreateRoutineFeed(
  scope: { userId: string; spaceId: string },
  createIfMissing: boolean,
  dataDir?: string,
): RoutineFeedRecord | null {
  const feeds = readFeedsStore(dataDir);
  const existing = feeds.find((f) => f.userId === scope.userId && f.spaceId === scope.spaceId);
  if (existing) return existing;
  if (!createIfMissing) return null;
  const now = new Date().toISOString();
  const created: RoutineFeedRecord = {
    userId: scope.userId,
    spaceId: scope.spaceId,
    token: randomBytes(24).toString("base64url"),
    createdAt: now,
    updatedAt: now,
  };
  writeFeedsStore([...feeds, created], dataDir);
  return created;
}

export function rotateRoutineFeed(
  scope: { userId: string; spaceId: string },
  dataDir?: string,
): RoutineFeedRecord {
  const feeds = readFeedsStore(dataDir);
  const now = new Date().toISOString();
  const existing = feeds.find((f) => f.userId === scope.userId && f.spaceId === scope.spaceId);
  const next: RoutineFeedRecord = {
    userId: scope.userId,
    spaceId: scope.spaceId,
    token: randomBytes(24).toString("base64url"),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const rest = feeds.filter((f) => !(f.userId === scope.userId && f.spaceId === scope.spaceId));
  writeFeedsStore([...rest, next], dataDir);
  return next;
}

export function disableRoutineFeed(
  scope: { userId: string; spaceId: string },
  dataDir?: string,
): void {
  const feeds = readFeedsStore(dataDir);
  const next = feeds.filter((f) => !(f.userId === scope.userId && f.spaceId === scope.spaceId));
  if (next.length !== feeds.length) writeFeedsStore(next, dataDir);
}

export function findRoutineFeedByToken(
  token: string,
  dataDir?: string,
): { userId: string; spaceId: string } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const feeds = readFeedsStore(dataDir);
  const match = feeds.find((f) => f.token === trimmed);
  return match ? { userId: match.userId, spaceId: match.spaceId } : null;
}

/**
 * Delivers a routine output through a configured Loom external notification channel
 * (`notification-channels.json` — Feishu, DingTalk, WeCom, Slack, Telegram, signed Webhook),
 * unifying external notification targets across Workflows and Scheduled Tasks.
 */
export async function deliverRoutineNotificationChannel(input: {
  spaceId: string;
  channelId: string;
  title: string;
  message: string;
  runId: string;
  dataDir?: string;
  encryptionKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<
  { ok: true; channelName: string } | { ok: false; error: string; channelName?: string }
> {
  const engineDataRoot = join(resolveSharedLoomDataDir(input.dataDir), "loom-engine");
  const cipher = createAesSecretCipher(input.encryptionKey || resolveEncryptionKey(process.env));
  const store = new LoomNotificationChannelStore(engineDataRoot, cipher);
  const spaceKey = input.spaceId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || "default";
  const channel = store.getDecrypted(spaceKey, input.channelId);
  if (!channel) {
    return { ok: false, error: `找不到通知渠道 ${input.channelId}` };
  }
  if (!channel.enabled) {
    return { ok: false, error: `通知渠道「${channel.name}」已停用`, channelName: channel.name };
  }
  try {
    await deliverToNotificationChannel(
      channel,
      {
        title: input.title,
        message: input.message,
        runId: input.runId,
      },
      input.fetchImpl,
    );
    return { ok: true, channelName: channel.name };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      channelName: channel.name,
    };
  }
}
