import type { CSSProperties } from "react";

const PUBLIC_GALLERY_CDN_ORIGIN = "https://assets.bezier.top";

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
 * Resolves local gallery proxy image URLs to the direct HTTP/2 public CDN mirror while keeping
 * the local proxy URL as an automatic `onError` fallback (matching the main Inspiration Hub).
 */
export function resolveDrawerGalleryImageSources(
  rawUrl: string | null | undefined,
  options?: { readonly allowDirectCdn?: boolean },
): { readonly primary: string; readonly fallback: string } {
  const clean = (rawUrl ?? "").trim();
  if (!clean) return { primary: "", fallback: "" };
  if (options?.allowDirectCdn === false) {
    return { primary: clean, fallback: clean };
  }
  const webMatch = /^\/api\/loom\/inspiration\/web\/image\/([^/?#]+)$/.exec(clean);
  if (webMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/web-inspiration/images/${webMatch[1]}`,
      fallback: clean,
    };
  }
  const datavizMatch = /^\/api\/loom\/inspiration\/dataviz\/image\/([^/?#]+)$/.exec(clean);
  if (datavizMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/dataviz-inspiration/images/${datavizMatch[1]}`,
      fallback: clean,
    };
  }
  const slidesMatch = /^\/api\/loom\/inspiration\/slides\/image\/([^/?#]+)$/.exec(clean);
  if (slidesMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/slides-inspiration/images/${slidesMatch[1]}`,
      fallback: clean,
    };
  }
  const dsMatch = /^\/api\/loom\/design-systems\/media\/([^/?#]+)$/.exec(clean);
  if (dsMatch?.[1]) {
    return {
      primary: `${PUBLIC_GALLERY_CDN_ORIGIN}/design-systems/media/${dsMatch[1]}`,
      fallback: clean,
    };
  }
  return { primary: clean, fallback: clean };
}

export function resolveDrawerAmbientStyle(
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
    backgroundColor: `color-mix(in srgb, ${baseColor} 18%, var(--openbot-bg-grouped))`,
  };
}

function shouldAutoPrefetch(): boolean {
  if (typeof window === "undefined") return false;
  const g = globalThis as { process?: { env?: { VITEST?: string } } };
  if (g.process?.env?.VITEST === "true") return false;
  return true;
}

function scheduleIdleWork(work: () => void): () => void {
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

const MAX_WARMED = 400;
const drawerWarmedUrls = new Set<string>();
const drawerActivePreloads = new Set<string>();

export function warmDrawerImageUrls(
  urls: readonly (string | null | undefined)[],
  maxCount = 16,
): () => void {
  if (!shouldAutoPrefetch() || typeof Image === "undefined") return () => undefined;
  const batch: string[] = [];
  for (const raw of urls) {
    const clean = raw?.trim();
    if (!clean || drawerWarmedUrls.has(clean) || drawerActivePreloads.has(clean)) continue;
    batch.push(clean);
    if (batch.length >= maxCount) break;
  }
  if (batch.length === 0) return () => undefined;

  return scheduleIdleWork(() => {
    for (const url of batch) {
      if (drawerWarmedUrls.has(url) || drawerActivePreloads.has(url)) continue;
      drawerActivePreloads.add(url);
      const img = new Image();
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      if ("fetchPriority" in img) {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      }
      img.onload = () => {
        drawerActivePreloads.delete(url);
        drawerWarmedUrls.add(url);
        if (drawerWarmedUrls.size > MAX_WARMED) {
          const oldest = drawerWarmedUrls.values().next().value as string | undefined;
          if (oldest !== undefined) drawerWarmedUrls.delete(oldest);
        }
      };
      img.onerror = () => {
        drawerActivePreloads.delete(url);
      };
      img.src = url;
    }
  });
}

interface DrawerPrefetchEntry<TPage> {
  readonly queryKey: string;
  readonly token: string;
  readonly promise: Promise<TPage>;
  resolved?: TPage;
  failed?: boolean;
}

export class DrawerPagePrefetcher<TPage> {
  private entry: DrawerPrefetchEntry<TPage> | null = null;
  private cancelScheduled: (() => void) | null = null;
  private generation = 0;

  clear(): void {
    this.generation += 1;
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    this.entry = null;
  }

  prefetch(
    queryKey: string,
    token: string,
    fetcher: () => Promise<TPage>,
    onResolved?: (page: TPage) => void,
  ): void {
    if (!shouldAutoPrefetch()) return;
    if (
      this.entry &&
      this.entry.queryKey === queryKey &&
      this.entry.token === token &&
      !this.entry.failed
    ) {
      return;
    }
    this.cancelScheduled?.();
    const gen = this.generation;
    this.cancelScheduled = scheduleIdleWork(() => {
      if (gen !== this.generation) return;
      const promise = fetcher();
      const record: DrawerPrefetchEntry<TPage> = { queryKey, token, promise };
      this.entry = record;
      promise.then(
        (page) => {
          if (gen !== this.generation || this.entry !== record) return;
          record.resolved = page;
          onResolved?.(page);
        },
        () => {
          if (gen !== this.generation || this.entry !== record) return;
          record.failed = true;
          this.entry = null;
        },
      );
    });
  }

  consumeOrFetch(queryKey: string, token: string, fetcher: () => Promise<TPage>): Promise<TPage> {
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    const current = this.entry;
    if (current && current.queryKey === queryKey && current.token === token && !current.failed) {
      this.entry = null;
      if (current.resolved !== undefined) {
        return Promise.resolve(current.resolved);
      }
      return current.promise;
    }
    return fetcher();
  }
}
