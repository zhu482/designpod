import { listPiCatalog, liveCatalogEntry } from "@designpod/adapters";
import type {
  ContextBreakdown,
  ContextBucketEntry,
  ContextBucketKey,
  ThreadTelemetry,
  ThreadTelemetryStepSample,
  UsageRecordedEventPayload,
} from "@designpod/contracts";
import { UsageRecordedEventPayloadSchema } from "@designpod/contracts";
import { catalogEntryFor } from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { readJsonColumn } from "@designpod/db";
import type { ThreadTarget } from "./thread-target.js";

const RECENT_STEPS_LIMIT = 20;

const BUCKET_ORDER: readonly ContextBucketKey[] = [
  "messages",
  "systemPrompt",
  "builtinTools",
  "skills",
  "rulesAndMemory",
  "subagents",
  "mcpTools",
];

export interface TelemetryStepRecord {
  runId: string | null;
  provider: string;
  model: string;
  contextWindow: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  ttftMs: number | null;
  modelDurationMs: number | null;
  toolDurationMs: number;
  tokensPerSec: number | null;
  streaming: boolean;
  breakdown: ContextBreakdown | null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, round1(value)));
}

function resolveCatalogContextWindow(provider: string, model: string): number | null {
  const entry =
    catalogEntryFor(listPiCatalog(), provider, model) ?? liveCatalogEntry(provider, model);
  return entry?.contextWindow && entry.contextWindow > 0 ? entry.contextWindow : null;
}

function promptTokensOf(step: TelemetryStepRecord): number {
  const sum = (step.inputTokens ?? 0) + (step.cacheReadTokens ?? 0) + (step.cacheWriteTokens ?? 0);
  if (sum > 0) return sum;
  if (step.breakdown) {
    return BUCKET_ORDER.reduce((acc, key) => acc + step.breakdown![key], 0);
  }
  return 0;
}

function stepTotalTokens(step: TelemetryStepRecord): number {
  if (step.totalTokens !== null && step.totalTokens >= 0) return step.totalTokens;
  return promptTokensOf(step) + (step.outputTokens ?? 0);
}

function stepCacheHitPercent(step: TelemetryStepRecord): number | null {
  const prompt = promptTokensOf(step);
  if (prompt <= 0 || step.cacheReadTokens === null) return null;
  return clampPercent((step.cacheReadTokens / prompt) * 100);
}

export function aggregateThreadTelemetry(input: {
  threadId: string;
  steps: readonly TelemetryStepRecord[];
  resolveContextWindow?: (provider: string, model: string) => number | null;
}): ThreadTelemetry {
  const { threadId, steps } = input;
  const resolveWindow = input.resolveContextWindow ?? resolveCatalogContextWindow;
  if (steps.length === 0) {
    return {
      threadId,
      hasData: false,
      latestContext: null,
      session: {
        turns: 0,
        steps: 0,
        actualModel: null,
        actualProvider: null,
        totalTokens: 0,
        costUsd: null,
        avgTokensPerSec: null,
        peakTokensPerSec: null,
        latestTokensPerSec: null,
        cacheHitPercent: null,
        modelDurationMs: 0,
        toolDurationMs: 0,
        avgTtftMs: null,
        latestTtftMs: null,
        latestOutputTokens: null,
        streaming: true,
        recentSteps: [],
      },
    };
  }

  const runIds = new Set<string>();
  let totalTokens = 0;
  let costSum = 0;
  let hasCost = false;
  let modelDurationMs = 0;
  let toolDurationMs = 0;
  let promptWithCacheSum = 0;
  let cacheReadSum = 0;
  let hasCacheRead = false;
  const speeds: number[] = [];
  const ttfts: number[] = [];

  for (const step of steps) {
    if (step.runId) runIds.add(step.runId);
    totalTokens += stepTotalTokens(step);
    if (step.costUsd !== null && Number.isFinite(step.costUsd)) {
      costSum += step.costUsd;
      hasCost = true;
    }
    if (step.modelDurationMs !== null) modelDurationMs += step.modelDurationMs;
    toolDurationMs += step.toolDurationMs;
    const prompt = promptTokensOf(step);
    if (step.cacheReadTokens !== null && prompt > 0) {
      hasCacheRead = true;
      promptWithCacheSum += prompt;
      cacheReadSum += step.cacheReadTokens;
    }
    if (step.tokensPerSec !== null && step.tokensPerSec > 0) {
      speeds.push(step.tokensPerSec);
    }
    if (step.ttftMs !== null && step.ttftMs >= 0) {
      ttfts.push(step.ttftMs);
    }
  }

  const latest = steps[steps.length - 1]!;
  const latestContextWindow = latest.contextWindow ?? resolveWindow(latest.provider, latest.model);
  const latestPromptTokens = promptTokensOf(latest);
  const latestCacheRead = latest.cacheReadTokens ?? 0;
  const latestNewInput = Math.max(0, latestPromptTokens - latestCacheRead);

  let latestContext: ThreadTelemetry["latestContext"] = null;
  if (latestContextWindow && latestContextWindow > 0) {
    const usedPercent = clampPercent((latestPromptTokens / latestContextWindow) * 100);
    const remainingTokens = Math.max(0, latestContextWindow - latestPromptTokens);
    const remainingPercent = clampPercent(100 - usedPercent);
    const hasLatestCache = latest.cacheReadTokens !== null && latestPromptTokens > 0;
    const cacheReusePercent = hasLatestCache
      ? clampPercent((latestCacheRead / latestPromptTokens) * 100)
      : null;
    const newInputPercent =
      cacheReusePercent !== null ? clampPercent(100 - cacheReusePercent) : null;

    const buckets: ContextBucketEntry[] = [];
    if (latest.breakdown) {
      for (const key of BUCKET_ORDER) {
        const tokens = latest.breakdown[key];
        if (tokens <= 0 && key !== "messages" && key !== "systemPrompt" && key !== "builtinTools") {
          continue;
        }
        buckets.push({
          key,
          tokens,
          percent: clampPercent((tokens / latestContextWindow) * 100),
        });
      }
    }

    latestContext = {
      contextWindow: latestContextWindow,
      usedTokens: latestPromptTokens,
      usedPercent,
      remainingTokens,
      remainingPercent,
      cacheReadTokens: latestCacheRead,
      cacheReusePercent,
      newInputTokens: latestNewInput,
      newInputPercent,
      buckets,
    };
  }

  const recentSlice = steps.slice(-RECENT_STEPS_LIMIT);
  const offset = steps.length - recentSlice.length;
  const recentSteps: ThreadTelemetryStepSample[] = recentSlice.map((step, idx) => ({
    stepIndex: offset + idx + 1,
    tokensPerSec: step.tokensPerSec,
    cacheHitPercent: stepCacheHitPercent(step),
    outputTokens: step.outputTokens,
    ttftMs: step.ttftMs,
    streaming: step.streaming,
  }));

  const avgTokensPerSec =
    speeds.length > 0 ? round1(speeds.reduce((sum, v) => sum + v, 0) / speeds.length) : null;
  const peakTokensPerSec = speeds.length > 0 ? round1(Math.max(...speeds)) : null;
  const latestTokensPerSec = speeds.length > 0 ? round1(speeds[speeds.length - 1]!) : null;
  const avgTtftMs =
    ttfts.length > 0 ? Math.round(ttfts.reduce((sum, v) => sum + v, 0) / ttfts.length) : null;
  const latestTtftMs = ttfts.length > 0 ? ttfts[ttfts.length - 1]! : null;
  const cacheHitPercent =
    hasCacheRead && promptWithCacheSum > 0
      ? clampPercent((cacheReadSum / promptWithCacheSum) * 100)
      : null;

  return {
    threadId,
    hasData: true,
    latestContext,
    session: {
      turns: runIds.size > 0 ? runIds.size : 1,
      steps: steps.length,
      actualModel: latest.model,
      actualProvider: latest.provider,
      totalTokens,
      costUsd: hasCost ? Math.round(costSum * 10_000) / 10_000 : null,
      avgTokensPerSec,
      peakTokensPerSec,
      latestTokensPerSec,
      cacheHitPercent,
      modelDurationMs,
      toolDurationMs,
      avgTtftMs,
      latestTtftMs,
      latestOutputTokens: latest.outputTokens,
      streaming: latest.streaming,
      recentSteps,
    },
  };
}

export async function loadThreadTelemetry(
  prisma: PrismaClient,
  target: ThreadTarget,
): Promise<ThreadTelemetry> {
  const [usageEvents, threadRuns] = await Promise.all([
    prisma.event.findMany({
      where: {
        threadId: target.threadId,
        type: "usage.recorded",
      },
      orderBy: { seq: "asc" },
      select: {
        id: true,
        runId: true,
        payload: true,
      },
    }),
    prisma.run.findMany({
      where: {
        threadId: target.threadId,
        trigger: { in: ["user", "follow_up"] },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);

  const eventSteps: TelemetryStepRecord[] = [];
  const coveredRunIds = new Set<string>();
  for (const row of usageEvents) {
    const parsed = readJsonColumn<UsageRecordedEventPayload | null>(
      UsageRecordedEventPayloadSchema,
      row.payload,
      { table: "events", column: "payload", id: row.id },
      { fallback: null },
    );
    if (!parsed) continue;
    if (row.runId) coveredRunIds.add(row.runId);
    eventSteps.push({
      runId: row.runId,
      provider: parsed.provider,
      model: parsed.model,
      contextWindow: parsed.contextWindow ?? null,
      inputTokens: parsed.inputTokens ?? null,
      outputTokens: parsed.outputTokens ?? null,
      cacheReadTokens: parsed.cacheReadTokens ?? null,
      cacheWriteTokens: parsed.cacheWriteTokens ?? null,
      reasoningTokens: parsed.reasoningTokens ?? null,
      totalTokens: parsed.totalTokens ?? null,
      costUsd: parsed.costUsd ?? null,
      ttftMs: parsed.ttftMs ?? null,
      modelDurationMs: parsed.modelDurationMs ?? null,
      toolDurationMs: parsed.toolDurationMs ?? 0,
      tokensPerSec: parsed.tokensPerSec ?? null,
      streaming: parsed.streaming ?? true,
      breakdown: parsed.breakdown ?? null,
    });
  }

  // Fallback for historical runs or non-Pi runtimes that wrote UsageRecord without usage.recorded events.
  const uncoveredRunIds = threadRuns.map((run) => run.id).filter((id) => !coveredRunIds.has(id));
  const fallbackSteps: TelemetryStepRecord[] = [];
  if (uncoveredRunIds.length > 0) {
    const records = await prisma.usageRecord.findMany({
      where: {
        runId: { in: uncoveredRunIds },
      },
      orderBy: { createdAt: "asc" },
      select: {
        runId: true,
        provider: true,
        model: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        reasoningTokens: true,
        totalTokens: true,
        costUsd: true,
      },
    });
    for (const record of records) {
      fallbackSteps.push({
        runId: record.runId,
        provider: record.provider,
        model: record.model,
        contextWindow: null,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        cacheReadTokens: record.cacheReadTokens,
        cacheWriteTokens: record.cacheWriteTokens,
        reasoningTokens: record.reasoningTokens,
        totalTokens: record.totalTokens,
        costUsd: record.costUsd,
        ttftMs: null,
        modelDurationMs: null,
        toolDurationMs: 0,
        tokensPerSec: null,
        streaming: true,
        breakdown: null,
      });
    }
  }

  return aggregateThreadTelemetry({
    threadId: target.threadId,
    steps: [...fallbackSteps, ...eventSteps],
  });
}
