import { useLingui } from "@lingui/react/macro";
import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import type { BrowserInspirationCategory } from "./browser-inspiration-catalog";
import {
  BROWSER_INSPIRATION_CATEGORIES,
  BROWSER_INSPIRATION_SITES,
} from "./browser-inspiration-catalog";

export function LoomBrowserInspirationShowcase({
  onOpenUrl,
}: {
  readonly onOpenUrl: (url: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [activeCategory, setActiveCategory] = useState<BrowserInspirationCategory>("all");

  const countsByCategory = useMemo(() => {
    const counts: Record<BrowserInspirationCategory, number> = {
      all: BROWSER_INSPIRATION_SITES.length,
      "full-site": 0,
      module: 0,
      "ai-prompt": 0,
      "ui-component": 0,
      "motion-visual": 0,
      "brand-type": 0,
    };
    for (const site of BROWSER_INSPIRATION_SITES) {
      counts[site.category] += 1;
    }
    return counts;
  }, []);

  const visibleSites = useMemo(() => {
    if (activeCategory === "all") return BROWSER_INSPIRATION_SITES;
    return BROWSER_INSPIRATION_SITES.filter((s) => s.category === activeCategory);
  }, [activeCategory]);

  return (
    <section className="flex flex-col gap-5" aria-label={t`Inspiration picks`}>
      {/* Header + Category Filter Pills */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-foreground">
            {t`Inspiration Picks`}
          </h2>
          <span className="font-mono text-label text-muted-foreground tabular-nums">
            {visibleSites.length} / {BROWSER_INSPIRATION_SITES.length}
          </span>
        </div>

        <div
          role="tablist"
          aria-label={t`Inspiration categories`}
          className="flex flex-wrap items-center gap-1.5"
        >
          {BROWSER_INSPIRATION_CATEGORIES.map((cat) => {
            const active = activeCategory === cat.id;
            const count = countsByCategory[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-label leading-[16px] font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-card/85 text-muted-foreground hover:bg-card hover:text-foreground dark:bg-secondary/65 dark:hover:bg-secondary"
                }`}
              >
                <span>{i18n._(cat.label)}</span>
                <span
                  className={`font-mono text-caption tabular-nums ${
                    active ? "opacity-75" : "opacity-60"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-Column Curated Editorial Site Cards */}
      <div
        data-testid="browser-inspiration-sites"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {visibleSites.map((site) => (
          <button
            key={site.id}
            type="button"
            onClick={() => onOpenUrl(site.url)}
            className="group flex flex-col justify-between gap-3.5 rounded-2xl border border-border/65 bg-card/90 p-4 text-left backdrop-blur-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-foreground/25 hover:bg-card hover:shadow-[0_10px_28px_rgba(20,21,24,0.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:shadow-none"
          >
            {/* Top Row: Emblem + Name + Domain + Hover Arrow */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl font-mono text-label font-semibold tracking-tight shadow-2xs"
                  style={{ backgroundColor: site.bg, color: site.fg }}
                >
                  {site.mark}
                </span>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                    {site.name}
                  </span>
                  <span className="truncate font-mono text-label leading-[16px] text-muted-foreground">
                    {site.domain}
                  </span>
                </div>
              </div>
              <ArrowUpRight
                className="mt-0.5 size-4 shrink-0 text-muted-foreground/50 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                aria-hidden="true"
              />
            </div>

            {/* Description */}
            <p className="line-clamp-2 text-label leading-[18px] text-muted-foreground">
              {i18n._(site.summary)}
            </p>

            {/* Footer Metadata Pills */}
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-background px-2.5 py-0.5 text-caption font-medium text-muted-foreground dark:bg-secondary/75">
                {i18n._(site.categoryLabel)}
              </span>
              {site.badge ? (
                <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-caption font-medium text-foreground/80">
                  {i18n._(site.badge)}
                </span>
              ) : null}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
