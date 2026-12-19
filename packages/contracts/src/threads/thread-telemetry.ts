import * as z from "zod";
import { Id } from "../ids.js";

export const ContextBucketKeySchema = z.enum([
  "messages",
  "systemPrompt",
  "builtinTools",
  "skills",
  "rulesAndMemory",
  "subagents",
  "mcpTools",
]);
export type ContextBucketKey = z.infer<typeof ContextBucketKeySchema>;

export const ContextBreakdownSchema = z.object({
  messages: z.number().int().nonnegative(),
  systemPrompt: z.number().int().nonnegative(),
  builtinTools: z.number().int().nonnegative(),
  skills: z.number().int().nonnegative(),
  rulesAndMemory: z.number().int().nonnegative(),
  subagents: z.number().int().nonnegative(),
  mcpTools: z.number().int().nonnegative(),
});
export type ContextBreakdown = z.infer<typeof ContextBreakdownSchema>;

/** Stored inside a thread's `usage.recorded` event payload for live and persisted telemetry. */
export const UsageRecordedEventPayloadSchema = z.object({
  provider: z.string(),
  model: z.string(),
  contextWindow: z.number().int().positive().nullable().optional(),
  inputTokens: z.number().int().nonnegative().nullable().optional(),
  outputTokens: z.number().int().nonnegative().nullable().optional(),
  cacheReadTokens: z.number().int().nonnegative().nullable().optional(),
  cacheWriteTokens: z.number().int().nonnegative().nullable().optional(),
  reasoningTokens: z.number().int().nonnegative().nullable().optional(),
  totalTokens: z.number().int().nonnegative().nullable().optional(),
  costUsd: z.number().nonnegative().nullable().optional(),
  ttftMs: z.number().int().nonnegative().nullable().optional(),
  modelDurationMs: z.number().int().nonnegative().nullable().optional(),
  toolDurationMs: z.number().int().nonnegative().nullable().optional(),
  tokensPerSec: z.number().nonnegative().nullable().optional(),
  streaming: z.boolean().optional(),
  breakdown: ContextBreakdownSchema.nullable().optional(),
});
export type UsageRecordedEventPayload = z.infer<typeof UsageRecordedEventPayloadSchema>;

export const ContextBucketEntrySchema = z.object({
  key: ContextBucketKeySchema,
  tokens: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100),
});
export type ContextBucketEntry = z.infer<typeof ContextBucketEntrySchema>;

export const ThreadLatestContextSchema = z.object({
  contextWindow: z.number().int().positive(),
  usedTokens: z.number().int().nonnegative(),
  usedPercent: z.number().min(0).max(100),
  remainingTokens: z.number().int().nonnegative(),
  remainingPercent: z.number().min(0).max(100),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheReusePercent: z.number().min(0).max(100).nullable(),
  newInputTokens: z.number().int().nonnegative(),
  newInputPercent: z.number().min(0).max(100).nullable(),
  buckets: z.array(ContextBucketEntrySchema),
});
export type ThreadLatestContext = z.infer<typeof ThreadLatestContextSchema>;

export const ThreadTelemetryStepSampleSchema = z.object({
  stepIndex: z.number().int().positive(),
  tokensPerSec: z.number().nonnegative().nullable(),
  cacheHitPercent: z.number().min(0).max(100).nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  ttftMs: z.number().int().nonnegative().nullable(),
  streaming: z.boolean(),
});
export type ThreadTelemetryStepSample = z.infer<typeof ThreadTelemetryStepSampleSchema>;

export const ThreadSessionTelemetrySchema = z.object({
  turns: z.number().int().nonnegative(),
  steps: z.number().int().nonnegative(),
  actualModel: z.string().nullable(),
  actualProvider: z.string().nullable(),
  totalTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
  avgTokensPerSec: z.number().nonnegative().nullable(),
  peakTokensPerSec: z.number().nonnegative().nullable(),
  latestTokensPerSec: z.number().nonnegative().nullable(),
  cacheHitPercent: z.number().min(0).max(100).nullable(),
  modelDurationMs: z.number().int().nonnegative(),
  toolDurationMs: z.number().int().nonnegative(),
  avgTtftMs: z.number().int().nonnegative().nullable(),
  latestTtftMs: z.number().int().nonnegative().nullable(),
  latestOutputTokens: z.number().int().nonnegative().nullable(),
  streaming: z.boolean(),
  recentSteps: z.array(ThreadTelemetryStepSampleSchema),
});
export type ThreadSessionTelemetry = z.infer<typeof ThreadSessionTelemetrySchema>;

export const ThreadTelemetrySchema = z.object({
  threadId: Id,
  hasData: z.boolean(),
  latestContext: ThreadLatestContextSchema.nullable(),
  session: ThreadSessionTelemetrySchema,
});
export type ThreadTelemetry = z.infer<typeof ThreadTelemetrySchema>;
