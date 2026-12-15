import { isRetryableError, reconnectDelayMs, retryDelayMs } from "@designpod/core";

/** The first wait between failed stream opens, doubling per consecutive failure. */
const OPEN_RETRY_BASE_MS = 1_000;
/** Longest a stream loop waits between failed opens. */
const OPEN_RETRY_MAX_MS = 30_000;

/**
 * The wait before another stream open after `consecutiveFailures` opens failed in a row: the wait
 * the server asked for when it did, otherwise the jittered backoff.
 */
export function streamOpenRetryMs(error: unknown, consecutiveFailures: number): number {
  return retryDelayMs(
    error,
    Math.min(OPEN_RETRY_BASE_MS * 2 ** consecutiveFailures, OPEN_RETRY_MAX_MS),
  );
}

export interface FollowStreamOptions {
  readonly onStateChange?: (state: "connected" | "reconnecting") => void;
}

/**
 * Follows a server stream until stopped: reconnects after it drops, backs off while it cannot
 * open, and gives up on a refusal, calling `onRefused`. Returns the stop function.
 */
export function followStream<T>(
  open: (signal: AbortSignal) => Promise<AsyncIterable<T>>,
  onFrame: (frame: T) => void,
  onRefused?: () => void,
  options?: FollowStreamOptions,
): () => void {
  let active = true;
  let controller: AbortController | undefined;
  let activeIterator: AsyncIterator<T> | undefined;
  let cancelRetry: (() => void) | undefined;
  let openFailures = 0;
  let hasOpenedOnce = false;
  let reportedState: "connected" | "reconnecting" | null = null;
  const emitState = (next: "connected" | "reconnecting") => {
    if (!active || reportedState === next) return;
    reportedState = next;
    options?.onStateChange?.(next);
  };
  void (async () => {
    while (active) {
      controller = new AbortController();
      let failure: unknown;
      let opened = false;
      try {
        const stream = await open(controller.signal);
        opened = true;
        hasOpenedOnce = true;
        emitState("connected");
        const iterator = stream[Symbol.asyncIterator]();
        activeIterator = iterator;
        while (active) {
          const step = await iterator.next();
          if (step.done || !active) break;
          onFrame(step.value);
        }
      } catch (cause) {
        failure = cause;
      } finally {
        const iter = activeIterator;
        activeIterator = undefined;
        if (iter?.return) void Promise.resolve(iter.return()).catch(() => undefined);
        controller.abort();
      }
      if (!active) return;
      if (failure !== undefined && !isRetryableError(failure)) {
        onRefused?.();
        return;
      }
      // Opens back off while they keep failing; an open stream starts the count over.
      const wait = opened ? reconnectDelayMs(failure) : streamOpenRetryMs(failure, openFailures);
      openFailures = opened ? 0 : openFailures + 1;
      if (hasOpenedOnce || openFailures >= 1) {
        emitState("reconnecting");
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        cancelRetry = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      cancelRetry = undefined;
    }
  })();
  return () => {
    active = false;
    const iter = activeIterator;
    activeIterator = undefined;
    if (iter?.return) void Promise.resolve(iter.return()).catch(() => undefined);
    controller?.abort();
    cancelRetry?.();
  };
}
