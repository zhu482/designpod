import type {
  LoomMediaProviderHealth,
  LoomMediaProviderId,
  LoomMediaTaskRecord,
} from "@designpod/canvas-contracts/ipc";
import { pickLoomText } from "../locale-utils.js";

export type MediaFailureKind = "auth" | "network" | "rate_limit" | "timeout" | "policy" | "other";

const AUTH_TTL_MS = 30 * 60_000;
const NETWORK_TTL_MS = 10 * 60_000;
const TRANSIENT_TTL_MS = 5 * 60_000;
const SEED_LOOKBACK_MS = 7 * 24 * 60 * 60_000;

export function classifyMediaErrorKind(message: string): MediaFailureKind {
  const text = message || "";
  if (
    /API_KEY_INVALID|API key not valid|invalid_api_key|incorrect api key|unauthorized|authentication|invalid.*token|HTTP 401\b|HTTP 403\b|尚未登录|缺少本地凭证|未配置.*API Key|已停用/i.test(
      text,
    )
  ) {
    return "auth";
  }
  if (
    /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Connection reset|socket hang up|TLS|certificate|network error|无法连接/i.test(
      text,
    )
  ) {
    return "network";
  }
  if (
    /HTTP 429\b|rate[ _-]?limit|too many requests|quota|余额不足|insufficient.*credit|exceeded.*limit/i.test(
      text,
    )
  ) {
    return "rate_limit";
  }
  if (/超时|timed?\s*out|ETIMEDOUT|AbortError|HTTP 504\b|HTTP 502\b|HTTP 503\b/i.test(text)) {
    return "timeout";
  }
  if (
    /content_policy|safety|moderation|blocked by safety|violat(ed|es).*policy|审核未通过|安全策略/i.test(
      text,
    )
  ) {
    return "policy";
  }
  return "other";
}

/**
 * Errors caused by provider auth, connectivity, throttling, timeouts, or CLI runtime crashes
 * are safe to retry on a healthy same-capability fallback. Prompt policy refusals or invalid
 * local input files should surface directly without wasting a fallback call.
 */
export function shouldFallbackOnMediaError(message: string): boolean {
  const kind = classifyMediaErrorKind(message);
  if (kind === "policy") return false;
  if (
    /参考图文件不存在|超过 16 MB|路径越界|不支持透明底抠图|Reference image file not found|exceeds the 16 MB limit|out of bounds or invalid/i.test(
      message,
    )
  ) {
    return false;
  }
  return true;
}

export function summarizeProviderHealthReason(
  kind: Exclude<MediaFailureKind, "policy">,
  locale?: string | null,
): string {
  switch (kind) {
    case "auth":
      return pickLoomText(locale, "API 密钥无效或未授权", "API key invalid or unauthorized");
    case "network":
      return pickLoomText(locale, "网络或中转地址连接失败", "Network or endpoint unreachable");
    case "rate_limit":
      return pickLoomText(locale, "触发限流或额度不足", "Rate limited or out of quota");
    case "timeout":
      return pickLoomText(locale, "服务连续超时", "Repeated timeouts");
    default:
      return pickLoomText(locale, "近期调用连续失败", "Repeated generation failures");
  }
}

interface ProviderHealthEntry {
  consecutiveFailures: number;
  degradedUntilMs: number;
  lastKind?: Exclude<MediaFailureKind, "policy">;
  lastReason?: string;
  updatedAt: string;
}

export class LoomMediaProviderHealthTracker {
  readonly #entries = new Map<string, ProviderHealthEntry>();

  recordSuccess(provider: LoomMediaProviderId | string, nowMs = Date.now()): void {
    this.#entries.set(provider, {
      consecutiveFailures: 0,
      degradedUntilMs: 0,
      updatedAt: new Date(nowMs).toISOString(),
    });
  }

  recordFailure(
    provider: LoomMediaProviderId | string,
    errorMessage: string,
    nowMs = Date.now(),
    locale?: string | null,
  ): void {
    const kind = classifyMediaErrorKind(errorMessage);
    // Policy refusals reflect prompt content, not provider health.
    if (kind === "policy") return;

    const prev = this.#entries.get(provider);
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    let degradedUntilMs = prev?.degradedUntilMs ?? 0;

    if (kind === "auth") {
      degradedUntilMs = Math.max(degradedUntilMs, nowMs + AUTH_TTL_MS);
    } else if (kind === "network") {
      degradedUntilMs = Math.max(degradedUntilMs, nowMs + NETWORK_TTL_MS);
    } else if (consecutiveFailures >= 2) {
      degradedUntilMs = Math.max(degradedUntilMs, nowMs + TRANSIENT_TTL_MS);
    }

    this.#entries.set(provider, {
      consecutiveFailures,
      degradedUntilMs,
      lastKind: kind,
      lastReason: summarizeProviderHealthReason(kind, locale),
      updatedAt: new Date(nowMs).toISOString(),
    });
  }

  clear(provider: LoomMediaProviderId | string): void {
    this.#entries.delete(provider);
  }

  clearAll(): void {
    this.#entries.clear();
  }

  /**
   * Seed initial health from persisted task history on startup so clearly broken
   * providers (e.g. an invalid env API key that already failed with 400/401) are
   * flagged immediately without issuing live probe traffic.
   */
  seedFromTasks(tasks: Iterable<LoomMediaTaskRecord>, nowMs = Date.now()): void {
    const latestByProvider = new Map<string, LoomMediaTaskRecord>();
    for (const task of tasks) {
      if (!task.provider) continue;
      if (task.status !== "done" && task.status !== "failed") continue;
      const updatedMs = Date.parse(task.updatedAt || task.createdAt || "");
      if (!Number.isFinite(updatedMs) || nowMs - updatedMs > SEED_LOOKBACK_MS) continue;
      const prev = latestByProvider.get(task.provider);
      const prevMs = prev ? Date.parse(prev.updatedAt || prev.createdAt || "") : -1;
      if (!prev || updatedMs >= prevMs) {
        latestByProvider.set(task.provider, task);
      }
    }

    for (const [provider, task] of latestByProvider.entries()) {
      if (this.#entries.has(provider)) continue;
      if (task.status === "failed" && task.error) {
        const kind = classifyMediaErrorKind(task.error);
        if (kind === "auth" || kind === "network") {
          const taskUpdatedMs = Date.parse(task.updatedAt || task.createdAt || "");
          const failureAtMs = Number.isFinite(taskUpdatedMs) ? taskUpdatedMs : nowMs;
          const ttlMs = kind === "auth" ? AUTH_TTL_MS : NETWORK_TTL_MS;
          if (failureAtMs + ttlMs > nowMs) {
            this.recordFailure(provider, task.error, failureAtMs);
          }
        }
      }
    }
  }

  isDegraded(provider: LoomMediaProviderId | string, nowMs = Date.now()): boolean {
    const entry = this.#entries.get(provider);
    if (!entry) return false;
    return entry.degradedUntilMs > nowMs;
  }

  getHealth(
    provider: LoomMediaProviderId | string,
    nowMs = Date.now(),
  ): LoomMediaProviderHealth | undefined {
    const entry = this.#entries.get(provider);
    if (!entry || entry.degradedUntilMs <= nowMs) return undefined;
    return {
      status: "degraded",
      ...(entry.lastKind ? { kind: entry.lastKind } : {}),
      ...(entry.lastReason ? { reason: entry.lastReason } : {}),
      updatedAt: entry.updatedAt,
    };
  }
}
