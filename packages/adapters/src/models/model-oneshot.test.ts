import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdleWatchdog, OneShotModelError, runOneShotModelPrompt } from "./model-oneshot.js";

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
