import React from 'react';

/** One queue per canvas. Gesture frames never run presentation/background work. */
export function createCanvasIdleWork() {
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rafId: number | undefined;
  let quietUntil = 0;
  let wakeAt = 0;
  const jobs = new Map<() => void, number>();
  const cancelPending = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = undefined;
    }
  };
  const scheduleDrainFrame = () => {
    if (active || !jobs.size) return;
    if (typeof requestAnimationFrame === "function") {
      if (rafId !== undefined) return;
      rafId = requestAnimationFrame(() => {
        rafId = undefined;
        drain();
      });
      return;
    }
    if (timer !== undefined) return;
    wakeAt = Date.now() + 16;
    timer = setTimeout(drain, 16);
  };
  const arm = () => {
    if (active || !jobs.size) return;
    const now = Date.now();
    const due = Math.max(quietUntil, Math.min(...jobs.values()));
    if (due <= now) {
      scheduleDrainFrame();
      return;
    }
    const nextWake = Math.max(now + 16, due);
    if (timer !== undefined && nextWake >= wakeAt) return;
    if (timer !== undefined) clearTimeout(timer);
    wakeAt = nextWake;
    timer = setTimeout(() => {
      timer = undefined;
      scheduleDrainFrame();
    }, nextWake - now);
  };
  const drain = () => {
    timer = undefined;
    rafId = undefined;
    if (active) return;
    const now = Date.now();
    const frameStart = typeof performance !== "undefined" ? performance.now() : now;
    let count = 0;
    // Strict per-frame budget (~3.5ms / max 2 jobs) so cross-threshold zoom wake-ups
    // stagger smoothly across frames without causing a single-frame spike.
    for (const [job, due] of jobs) {
      if (due > now || quietUntil > now) continue;
      jobs.delete(job);
      job();
      count += 1;
      if (active) break;
      const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - frameStart;
      if (count >= 2 || elapsed >= 3.5) break;
    }
    arm();
  };
  return {
    isActive: () => active,
    setActive(value: boolean) {
      if (value === active) return;
      active = value;
      cancelPending();
      if (!value) quietUntil = Date.now() + 180;
      arm();
    },
    schedule(job: () => void, delay = 180) {
      jobs.set(job, Date.now() + delay);
      arm();
      return () => { jobs.delete(job); };
    },
    clear() {
      jobs.clear();
      cancelPending();
    },
  };
}

export const CanvasIdleWorkContext = React.createContext<ReturnType<typeof createCanvasIdleWork> | null>(null);

export function useCanvasIdleWork() {
  const inherited = React.useContext(CanvasIdleWorkContext);
  const local = React.useMemo(createCanvasIdleWork, []);
  React.useEffect(() => () => local.clear(), [local]);
  return inherited ?? local;
}
