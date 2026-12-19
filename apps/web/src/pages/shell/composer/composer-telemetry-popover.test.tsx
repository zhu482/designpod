// @vitest-environment jsdom

import type { ThreadTelemetry } from "@designpod/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposerTelemetryPopover } from "./composer-telemetry-popover";

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));

const mockTelemetry: ThreadTelemetry = {
  threadId: "thread-1",
  hasData: true,
  latestContext: {
    contextWindow: 512_000,
    usedTokens: 114_700,
    usedPercent: 22.4,
    remainingTokens: 397_300,
    remainingPercent: 77.6,
    cacheReadTokens: 111_500,
    cacheReusePercent: 97.2,
    newInputTokens: 3_200,
    newInputPercent: 2.8,
    buckets: [
      { key: "messages", tokens: 69_700, percent: 13.6 },
      { key: "systemPrompt", tokens: 3_000, percent: 0.6 },
      { key: "builtinTools", tokens: 9_000, percent: 1.8 },
      { key: "skills", tokens: 17_600, percent: 3.4 },
      { key: "rulesAndMemory", tokens: 12_500, percent: 2.4 },
      { key: "subagents", tokens: 2_500, percent: 0.5 },
      { key: "mcpTools", tokens: 400, percent: 0.1 },
    ],
  },
  session: {
    turns: 2,
    steps: 60,
    actualModel: "gemini-4-neon",
    actualProvider: "google",
    totalTokens: 1_900_000,
    costUsd: 0.76,
    avgTokensPerSec: 104.8,
    peakTokensPerSec: 119.2,
    latestTokensPerSec: 55.1,
    cacheHitPercent: 93,
    modelDurationMs: 231_000,
    toolDurationMs: 18_000,
    avgTtftMs: 9_000,
    latestTtftMs: 7_800,
    latestOutputTokens: 221,
    streaming: true,
    recentSteps: [
      {
        stepIndex: 59,
        tokensPerSec: 119.2,
        cacheHitPercent: 92,
        outputTokens: 310,
        ttftMs: 4_500,
        streaming: true,
      },
      {
        stepIndex: 60,
        tokensPerSec: 55.1,
        cacheHitPercent: 97.2,
        outputTokens: 221,
        ttftMs: 7_800,
        streaming: true,
      },
    ],
  },
};

const telemetryFetch = vi.fn(async () => mockTelemetry);

vi.mock("../../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    threads: {
      telemetry: {
        queryOptions: ({ input }: { input: { botId?: string; groupId?: string } }) => ({
          queryKey: ["threads", "telemetry", input],
          queryFn: telemetryFetch,
        }),
      },
    },
  }),
}));

describe("ComposerTelemetryPopover", () => {
  afterEach(() => {
    telemetryFetch.mockClear();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("renders the context ring percentage and switches between context window and session stats tabs", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <ComposerTelemetryPopover target={{ botId: "bot-1" }} />
          </QueryClientProvider>,
        );
      });
      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-testid="composer-telemetry-trigger"]')?.textContent,
        ).toContain("22%");
      });

      const trigger = host.querySelector<HTMLButtonElement>(
        '[data-testid="composer-telemetry-trigger"]',
      )!;
      await act(async () => {
        trigger.click();
      });

      const popover = document.body.querySelector('[data-testid="composer-telemetry-popover"]');
      expect(popover?.textContent).toContain("114.7k / 512.0k");
      expect(popover?.textContent).toContain("69.7k");
      expect(popover?.textContent).toContain("97.2%");

      const statsTab = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="telemetry-tab-stats"]',
      )!;
      await act(async () => {
        statsTab.click();
      });

      expect(popover?.textContent).toContain("2 / 60");
      expect(popover?.textContent).toContain("gemini-4-neon");
      expect(popover?.textContent).toContain("1.9M");
      expect(popover?.textContent).toContain("$0.76");
      expect(popover?.textContent).toContain("104.8 tok/s");
      expect(popover?.textContent).toContain("93%");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
