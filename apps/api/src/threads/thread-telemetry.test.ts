import { describe, expect, it } from "vitest";
import type { TelemetryStepRecord } from "./thread-telemetry.js";
import { aggregateThreadTelemetry } from "./thread-telemetry.js";

describe("thread-telemetry", () => {
  it("returns an empty summary when no steps exist", () => {
    const result = aggregateThreadTelemetry({ threadId: "thread-empty", steps: [] });
    expect(result.hasData).toBe(false);
    expect(result.latestContext).toBeNull();
    expect(result.session.steps).toBe(0);
    expect(result.session.turns).toBe(0);
  });

  it("aggregates latest context breakdown, cache reuse, throughput, and latencies", () => {
    const steps: TelemetryStepRecord[] = [
      {
        runId: "run-1",
        provider: "google",
        model: "gemini-4-neon",
        contextWindow: 512_000,
        inputTokens: 40_000,
        outputTokens: 500,
        cacheReadTokens: 60_000,
        cacheWriteTokens: 0,
        reasoningTokens: 100,
        totalTokens: 100_500,
        costUsd: 0.31,
        ttftMs: 4_200,
        modelDurationMs: 12_000,
        toolDurationMs: 3_000,
        tokensPerSec: 119.2,
        streaming: true,
        breakdown: null,
      },
      {
        runId: "run-2",
        provider: "google",
        model: "gemini-4-neon",
        contextWindow: 512_000,
        inputTokens: 3_200,
        outputTokens: 221,
        cacheReadTokens: 111_500,
        cacheWriteTokens: 0,
        reasoningTokens: 50,
        totalTokens: 114_921,
        costUsd: 0.45,
        ttftMs: 7_800,
        modelDurationMs: 18_000,
        toolDurationMs: 15_000,
        tokensPerSec: 55.1,
        streaming: true,
        breakdown: {
          messages: 69_700,
          systemPrompt: 3_000,
          builtinTools: 9_000,
          skills: 17_600,
          rulesAndMemory: 12_500,
          subagents: 2_500,
          mcpTools: 400,
        },
      },
    ];

    const result = aggregateThreadTelemetry({ threadId: "thread-1", steps });
    expect(result.hasData).toBe(true);
    expect(result.session.turns).toBe(2);
    expect(result.session.steps).toBe(2);
    expect(result.session.actualModel).toBe("gemini-4-neon");
    expect(result.session.totalTokens).toBe(215_421);
    expect(result.session.costUsd).toBe(0.76);
    expect(result.session.peakTokensPerSec).toBe(119.2);
    expect(result.session.latestTokensPerSec).toBe(55.1);
    expect(result.session.avgTokensPerSec).toBe(87.2);
    expect(result.session.modelDurationMs).toBe(30_000);
    expect(result.session.toolDurationMs).toBe(18_000);
    expect(result.session.latestTtftMs).toBe(7_800);
    expect(result.session.avgTtftMs).toBe(6_000);
    expect(result.session.recentSteps).toHaveLength(2);

    expect(result.latestContext).not.toBeNull();
    expect(result.latestContext?.usedTokens).toBe(114_700);
    expect(result.latestContext?.usedPercent).toBe(22.4);
    expect(result.latestContext?.remainingTokens).toBe(397_300);
    expect(result.latestContext?.cacheReusePercent).toBe(97.2);
    expect(result.latestContext?.newInputPercent).toBe(2.8);
    expect(result.latestContext?.buckets.map((b) => b.key)).toEqual([
      "messages",
      "systemPrompt",
      "builtinTools",
      "skills",
      "rulesAndMemory",
      "subagents",
      "mcpTools",
    ]);
  });
});
