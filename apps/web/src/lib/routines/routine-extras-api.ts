import { t } from "@lingui/core/macro";
import { withSpaceHeaders } from "../query/rpc";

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

export type RoutineExtrasConfig = {
  webhookFilter?: RoutineWebhookFilterConfig | null;
  missedPolicy?: RoutineMissedPolicy;
  limitPolicy?: RoutineLimitPolicy;
  quietNoUpdate?: boolean;
  deliveryTarget?: RoutineDeliveryTarget | null;
  handoff?: RoutineHandoffConfig | null;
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
};

export type RoutineFeedState = {
  enabled: boolean;
  url: string | null;
};

export type RoutineWebhookTestResult = {
  ok: boolean;
  matched: boolean;
  reason?: "event-type" | "filter";
  detail?: string;
  runId?: string | null;
  messageId?: string;
};

async function extrasFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = withSpaceHeaders(init?.headers);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const status = response.status;
    const message =
      parsed &&
      typeof parsed === "object" &&
      "error" in parsed &&
      typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : t`Request failed (${status})`;
    throw new Error(message);
  }
  return parsed as T;
}

export const routineExtrasApi = {
  async getBatchExtras(routineIds: readonly string[]): Promise<Record<string, RoutineExtrasEntry>> {
    if (routineIds.length === 0) return {};
    const res = await extrasFetch<{ extras?: Record<string, RoutineExtrasEntry> }>(
      `/api/loom/routines/extras?ids=${encodeURIComponent(routineIds.join(","))}`,
    );
    return res.extras ?? {};
  },

  async patchRoutineExtras(
    routineId: string,
    patch: Partial<RoutineExtrasConfig>,
  ): Promise<RoutineExtrasEntry> {
    const res = await extrasFetch<{ entry: RoutineExtrasEntry }>(
      `/api/loom/routines/${encodeURIComponent(routineId)}/extras`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    return res.entry;
  },

  testRoutineWebhook(
    routineId: string,
    input: { payload: Record<string, unknown>; eventType?: string | null; triggerRun?: boolean },
  ): Promise<RoutineWebhookTestResult> {
    return extrasFetch(`/api/loom/routines/${encodeURIComponent(routineId)}/test-webhook`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async resendDelivery(routineId: string, runId: string): Promise<RoutineDeliveryRecord> {
    const res = await extrasFetch<{ ok: boolean; delivery: RoutineDeliveryRecord }>(
      `/api/loom/routines/${encodeURIComponent(routineId)}/deliveries/${encodeURIComponent(runId)}/resend`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
    return res.delivery;
  },

  getFeed(): Promise<RoutineFeedState> {
    return extrasFetch("/api/loom/routines/feed");
  },

  enableFeed(): Promise<RoutineFeedState> {
    return extrasFetch("/api/loom/routines/feed", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  rotateFeed(): Promise<RoutineFeedState> {
    return extrasFetch("/api/loom/routines/feed/rotate", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  disableFeed(): Promise<RoutineFeedState> {
    return extrasFetch("/api/loom/routines/feed", {
      method: "DELETE",
    });
  },
};
