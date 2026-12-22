import { afterEach, describe, expect, it, vi } from "vitest";
import { REASONING_MODEL_MAX_TOKENS } from "../runtime/pi/pi-runtime-limits.js";
import {
  createIdleWatchdog,
  OneShotModelError,
  resolveEmptyLengthRetryMaxTokens,
  resolveOneShotMaxTokens,
  runOneShotModelPrompt,
} from "./model-oneshot.js";

describe("createIdleWatchdog", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays alive indefinitely past idleTimeoutMs as long as touch() is called, then aborts after silence", () => {
    vi.useFakeTimers();
    const watchdog = createIdleWatchdog(10_000);

    // Simulate active streaming over 35s (3.5x the idle timeout)
    for (let i = 0; i < 7; i += 1) {
      vi.advanceTimersByTime(5_000);
      expect(watchdog.signal.aborted).toBe(false);
      watchdog.touch();
    }

    // Complete silence for 10s triggers abort
    vi.advanceTimersByTime(10_000);
    expect(watchdog.signal.aborted).toBe(true);
    watchdog.stop();
  });

  it("propagates external abort signals and cleans up timers on stop()", () => {
    vi.useFakeTimers();
    const external = new AbortController();
    const watchdog = createIdleWatchdog(10_000, [external.signal]);

    external.abort(new Error("user cancelled"));
    expect(watchdog.signal.aborted).toBe(true);
    watchdog.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("resolveOneShotMaxTokens", () => {
  it("never starves reasoning models below REASONING_MODEL_MAX_TOKENS", () => {
    expect(resolveOneShotMaxTokens({ reasoning: true }, undefined)).toBe(
      REASONING_MODEL_MAX_TOKENS,
    );
    expect(resolveOneShotMaxTokens({ reasoning: true }, 4096)).toBe(REASONING_MODEL_MAX_TOKENS);
    expect(resolveOneShotMaxTokens({ reasoning: true }, 40_000)).toBe(40_000);
  });

  it("preserves caller or default cap for non-reasoning models", () => {
    expect(resolveOneShotMaxTokens({ reasoning: false }, undefined)).toBe(1200);
    expect(resolveOneShotMaxTokens({ reasoning: false }, 4096)).toBe(4096);
  });
});

describe("resolveEmptyLengthRetryMaxTokens", () => {
  it("escalates an unconfigured live reasoning model from 4096 to REASONING_MODEL_MAX_TOKENS", () => {
    expect(
      resolveEmptyLengthRetryMaxTokens(
        { maxTokens: 65_536, contextWindow: 1_048_576 },
        undefined,
        4096,
      ),
    ).toBe(REASONING_MODEL_MAX_TOKENS);
  });

  it("respects an explicit user-configured maxTokens cap", () => {
    expect(
      resolveEmptyLengthRetryMaxTokens({ maxTokens: 65_536, contextWindow: 1_048_576 }, 4096, 4096),
    ).toBeUndefined();
  });

  it("bounds escalation by the model card and context reserve", () => {
    expect(
      resolveEmptyLengthRetryMaxTokens(
        { maxTokens: 16_384, contextWindow: 32_768 },
        undefined,
        4096,
      ),
    ).toBe(8192);
  });
});

describe("runOneShotModelPrompt", () => {
  it("fails explicitly with vision_unsupported when imagePaths are passed to a text-only model", async () => {
    await expect(
      runOneShotModelPrompt(
        {
          provider: "deepseek",
          id: "deepseek-chat",
          apiKey: "sk-test-fake-key",
        },
        {
          prompt: "Summarize this image",
          imagePaths: ["/nonexistent/should-never-be-read.png"],
        },
      ),
    ).rejects.toMatchObject({
      name: OneShotModelError.name,
      code: "vision_unsupported",
    });
  });
});
