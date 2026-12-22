import type { CSSProperties } from "react";

const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|(?:rgb|hsl|oklch)a?\(\s*[0-9.%\s,/+-]+\))$/i;

const HUE_TO_OKLCH: Readonly<Record<string, string>> = {
  red: "oklch(0.65 0.14 25)",
  rose: "oklch(0.68 0.13 10)",
  pink: "oklch(0.72 0.12 350)",
  orange: "oklch(0.72 0.13 55)",
  amber: "oklch(0.76 0.12 75)",
  yellow: "oklch(0.82 0.11 95)",
  green: "oklch(0.68 0.11 145)",
  emerald: "oklch(0.68 0.11 155)",
  teal: "oklch(0.68 0.10 185)",
  cyan: "oklch(0.70 0.10 210)",
  blue: "oklch(0.65 0.12 250)",
  indigo: "oklch(0.62 0.12 275)",
  purple: "oklch(0.65 0.12 305)",
  violet: "oklch(0.65 0.12 295)",
  neutral: "oklch(0.72 0.01 250)",
};

/**
 * Checks whether automated background page prefetching and image warming should run.
 * Disabled in unit tests unless explicitly opted in so mock call-count assertions stay deterministic.
 */
export function shouldAutoPrefetch(): boolean {
  if (typeof window === "undefined") return false;
  if (
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test"
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves a subtle, theme-adaptive ambient placeholder tint from a work's dominant color or hue.
 * Uses CSS `color-mix` with the theme's `--muted` token so cards keep an editorial pastel aura
 * in both light and dark modes without harsh neon flashes.
 */
export function resolveAmbientPlaceholderStyle(
  colorHint?: string | null,
  hueHint?: string | null,
): CSSProperties | undefined {
  const trimmedColor = colorHint?.trim();
  const baseColor =
    trimmedColor && SAFE_COLOR_RE.test(trimmedColor)
      ? trimmedColor
      : hueHint
        ? HUE_TO_OKLCH[hueHint.trim().toLowerCase()]
        : undefined;
  if (!baseColor) return undefined;
  return {
    backgroundColor: `color-mix(in srgb, ${baseColor} 18%, var(--muted))`,
  };
}

const MAX_WARMED_URLS = 600;
const warmedUrls = new Set<string>();
const activePreloads = new Set<string>();

function rememberWarmedUrl(url: string): void {
  warmedUrls.add(url);
  if (warmedUrls.size > MAX_WARMED_URLS) {
    const oldest = warmedUrls.values().next().value as string | undefined;
    if (oldest !== undefined) warmedUrls.delete(oldest);
  }
}

function scheduleLowPriorityWork(work: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === "function") {
    const id = win.requestIdleCallback(work, { timeout: 600 });
    return () => {
      win.cancelIdleCallback?.(id);
    };
  }
  let cancelled = false;
  const rafId = window.requestAnimationFrame(() => {
    if (!cancelled) work();
  });
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(rafId);
  };
}

/**
 * Warms a bounded batch of upcoming thumbnail URLs into the browser HTTP cache at low priority
 * so scrolling into the next page reveals decoded images immediately without contending with
 * first-paint viewport requests.
 */
export function warmImageUrls(
  urls: readonly (string | null | undefined)[],
  options?: { readonly maxCount?: number; readonly force?: boolean },
): () => void {
  if (!options?.force && !shouldAutoPrefetch()) return () => undefined;
  if (typeof Image === "undefined") return () => undefined;
  const maxCount = options?.maxCount ?? 18;
  const candidates: string[] = [];
  for (const raw of urls) {
    const clean = raw?.trim();
    if (!clean || warmedUrls.has(clean) || activePreloads.has(clean)) continue;
    candidates.push(clean);
    if (candidates.length >= maxCount) break;
  }
  if (candidates.length === 0) return () => undefined;

  return scheduleLowPriorityWork(() => {
    for (const url of candidates) {
      if (warmedUrls.has(url) || activePreloads.has(url)) continue;
      activePreloads.add(url);
      const img = new Image();
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      if ("fetchPriority" in img) {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      }
      const finish = () => {
        activePreloads.delete(url);
        rememberWarmedUrl(url);
      };
      img.onload = finish;
      img.onerror = () => {
        activePreloads.delete(url);
      };
      img.src = url;
    }
  });
}

interface BufferedPageEntry<TPage> {
  readonly queryKey: string;
  readonly pageToken: string;
  readonly promise: Promise<TPage>;
  resolved?: TPage;
  failed?: boolean;
}

/**
 * Single-slot double-buffer prefetcher for paginated online feeds.
 * Keeps at most one upcoming page warm per active query so normal scrolling appends at 0ms
 * without firing redundant network requests or stale cross-filter results.
 */
export class PrefetchPageBuffer<TPage> {
  private entry: BufferedPageEntry<TPage> | null = null;
  private cancelScheduled: (() => void) | null = null;
  private generation = 0;

  clear(): void {
    this.generation += 1;
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    this.entry = null;
  }

  hasReady(queryKey: string, pageToken: string): boolean {
    return (
      this.entry !== null &&
      this.entry.queryKey === queryKey &&
      this.entry.pageToken === pageToken &&
      this.entry.resolved !== undefined
    );
  }

  prefetch(
    queryKey: string,
    pageToken: string,
    fetcher: () => Promise<TPage>,
    options?: { readonly onResolved?: (page: TPage) => void; readonly force?: boolean },
  ): void {
    if (!options?.force && !shouldAutoPrefetch()) return;
    if (
      this.entry &&
      this.entry.queryKey === queryKey &&
      this.entry.pageToken === pageToken &&
      !this.entry.failed
    ) {
      return;
    }
    this.cancelScheduled?.();
    const gen = this.generation;
    const startFetch = () => {
      if (gen !== this.generation) return;
      if (
        this.entry &&
        this.entry.queryKey === queryKey &&
        this.entry.pageToken === pageToken &&
        !this.entry.failed
      ) {
        return;
      }
      const promise = fetcher();
      const record: BufferedPageEntry<TPage> = {
        queryKey,
        pageToken,
        promise,
      };
      this.entry = record;
      promise.then(
        (page) => {
          if (gen !== this.generation || this.entry !== record) return;
          record.resolved = page;
          options?.onResolved?.(page);
        },
        () => {
          if (gen !== this.generation || this.entry !== record) return;
          record.failed = true;
          this.entry = null;
        },
      );
    };

    if (options?.force) {
      startFetch();
    } else {
      this.cancelScheduled = scheduleLowPriorityWork(startFetch);
    }
  }

  consumeOrFetch(
    queryKey: string,
    pageToken: string,
    fetcher: () => Promise<TPage>,
  ): Promise<TPage> {
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    const current = this.entry;
    if (
      current &&
      current.queryKey === queryKey &&
      current.pageToken === pageToken &&
      !current.failed
    ) {
      this.entry = null;
      if (current.resolved !== undefined) {
        return Promise.resolve(current.resolved);
      }
      return current.promise;
    }
    return fetcher();
  }
}
