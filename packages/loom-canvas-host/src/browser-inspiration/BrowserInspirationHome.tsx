import { ArrowUpRight, Search } from "lucide-react";
import React from "react";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import "./browser-inspiration-home.css";
import {
  BROWSER_INSPIRATION_CATEGORIES,
  BROWSER_INSPIRATION_SITES,
  BROWSER_QUICK_LAUNCH_SITES,
  type BrowserInspirationCategory,
  type BrowserSiteBrandId,
  type LocalizedText,
} from "./catalog";

export function BrowserSiteBrandIcon({ id }: { readonly id: BrowserSiteBrandId }) {
  switch (id) {
    case "godly":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="loom-bh-brand-svg loom-bh-brand-svg--fg"
          fill="currentColor"
        >
          <path d="M8 1.2L9.65 6.35L14.8 8L9.65 9.65L8 14.8L6.35 9.65L1.2 8L6.35 6.35L8 1.2Z" />
        </svg>
      );
    case "mobbin":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="loom-bh-brand-svg loom-bh-brand-svg--fg"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 12V4L5.8 9L8 5.5L10.2 9L13.5 4V12" />
        </svg>
      );
    case "awwwards":
      return (
        <span aria-hidden="true" className="loom-bh-brand-badge loom-bh-brand-badge--awwwards">
          W.
        </span>
      );
    case "dribbble":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="loom-bh-brand-svg loom-bh-brand-svg--dribbble"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
        >
          <circle cx="8" cy="8" r="6.2" />
          <path d="M2.2 6.8C5.4 6.8 9 7.8 11.4 12.8" />
          <path d="M5.2 2.4C8.1 5.2 9.9 8.7 10.6 13.5" />
          <path d="M2.6 11.4C5.4 8.9 9.2 7.6 14 8.2" />
        </svg>
      );
    case "behance":
      return (
        <span aria-hidden="true" className="loom-bh-brand-badge loom-bh-brand-badge--behance">
          Bē
        </span>
      );
    case "fontsinuse":
      return (
        <span aria-hidden="true" className="loom-bh-brand-badge loom-bh-brand-badge--fontsinuse">
          F
        </span>
      );
    case "pinterest":
      return (
        <span aria-hidden="true" className="loom-bh-brand-badge loom-bh-brand-badge--pinterest">
          P
        </span>
      );
    case "huaban":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="loom-bh-brand-svg loom-bh-brand-svg--huaban"
          fill="currentColor"
        >
          <circle cx="8" cy="4" r="2.2" />
          <circle cx="11.8" cy="6.8" r="2.2" />
          <circle cx="10.4" cy="11.2" r="2.2" />
          <circle cx="5.6" cy="11.2" r="2.2" />
          <circle cx="4.2" cy="6.8" r="2.2" />
          <circle cx="8" cy="8" r="1.4" className="loom-bh-brand-huaban-core" />
        </svg>
      );
  }
}

export interface BrowserInspirationHomeProps {
  readonly variant: "full" | "compact";
  readonly locale?: string | null;
  readonly onOpenUrl: (url: string) => void;
  readonly onSubmitQuery?: (rawQuery: string) => void;
  readonly query?: string;
  readonly onQueryChange?: (value: string) => void;
  readonly footerTip?: string;
  readonly testId?: string;
}

export function BrowserInspirationHome({
  variant,
  locale,
  onOpenUrl,
  onSubmitQuery,
  query,
  onQueryChange,
  footerTip,
  testId,
}: BrowserInspirationHomeProps) {
  const zh = isZhLocale(locale);
  const t = (zhText: string, enText: string) => pickLocaleText(locale, zhText, enText);
  const pick = (text: LocalizedText) => (zh ? text.zh : text.en);

  const [internalQuery, setInternalQuery] = React.useState("");
  const [activeCategory, setActiveCategory] = React.useState<BrowserInspirationCategory>("all");

  const searchValue = query ?? internalQuery;
  const setSearchValue = onQueryChange ?? setInternalQuery;

  const countsByCategory = React.useMemo(() => {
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

  const visibleSites = React.useMemo(() => {
    if (activeCategory === "all") return BROWSER_INSPIRATION_SITES;
    return BROWSER_INSPIRATION_SITES.filter((site) => site.category === activeCategory);
  }, [activeCategory]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const raw = searchValue.trim();
    if (!raw) return;
    if (onSubmitQuery) {
      onSubmitQuery(raw);
    } else {
      onOpenUrl(raw);
    }
  };

  const isCompact = variant === "compact";

  return (
    <div
      className={`loom-browser-home ${isCompact ? "loom-browser-home--compact" : "loom-browser-home--full"}`}
      data-testid={testId ?? "loom-browser-inspiration-home"}
    >
      <div aria-hidden="true" className="loom-bh-ambient">
        <div className="loom-bh-orb loom-bh-orb--violet" />
        <div className="loom-bh-orb loom-bh-orb--peach" />
      </div>

      <div className="loom-bh-inner">
        <section className="loom-bh-hero">
          <div className="loom-bh-hero-copy">
            <h1 className="loom-bh-title">
              {t("发现并采集设计灵感", "Discover & Capture Design Inspiration")}
            </h1>
            <p className="loom-bh-subtitle">
              {isCompact
                ? t(
                    "手机视图快速浏览精选站点，一键采集到画布。",
                    "Browse curated design sites in mobile view and capture straight to canvas.",
                  )
                : t(
                    "浏览精选设计站点，实时检视色彩与字体排印，并一键采集到画布。",
                    "Browse curated design sites, inspect live colors and typography, and capture straight to your canvas.",
                  )}
            </p>
          </div>

          <div className="loom-bh-search-stack">
            <form onSubmit={handleSubmit} className="loom-bh-search-form">
              <Search className="loom-bh-search-icon" aria-hidden="true" />
              <input
                type="text"
                value={searchValue}
                onChange={(event) => setSearchValue(event.target.value)}
                placeholder={
                  isCompact
                    ? t("输入 URL 或搜索灵感…", "Enter URL or search inspiration…")
                    : t(
                        '输入 URL（如 godly.website）或搜索 "minimal architecture"、"SaaS dashboard"…',
                        'Enter URL (e.g. godly.website) or search "minimal architecture" or "SaaS dashboard"…',
                      )
                }
                aria-label={t("快速打开网址或搜索灵感", "Quick open URL or search inspiration")}
                className="loom-bh-search-input"
              />
              <button type="submit" className="loom-bh-search-submit">
                {t("打开", "Open")}
              </button>
            </form>

            <div className="loom-bh-quick-dock" aria-label={t("快捷灵感站点", "Quick launch sites")}>
              {BROWSER_QUICK_LAUNCH_SITES.map((site) => (
                <button
                  key={site.url}
                  type="button"
                  onClick={() => onOpenUrl(site.url)}
                  className="loom-bh-quick-pill"
                >
                  <BrowserSiteBrandIcon id={site.id} />
                  <span>{zh && site.nameZh ? site.nameZh : site.name}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section
          className="loom-bh-showcase"
          aria-label={t("灵感精选", "Inspiration picks")}
        >
          <div className="loom-bh-showcase-header">
            <div className="loom-bh-showcase-heading">
              <h2 className="loom-bh-section-title">{t("灵感精选", "Inspiration Picks")}</h2>
              <span className="loom-bh-section-count">
                {visibleSites.length} / {BROWSER_INSPIRATION_SITES.length}
              </span>
            </div>

            <div
              role="tablist"
              aria-label={t("灵感分类", "Inspiration categories")}
              className="loom-bh-categories"
            >
              {BROWSER_INSPIRATION_CATEGORIES.map((cat) => {
                const isActive = activeCategory === cat.id;
                const count = countsByCategory[cat.id];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`loom-bh-cat-pill${isActive ? " is-active" : ""}`}
                  >
                    <span>{pick(cat.label)}</span>
                    <span className="loom-bh-cat-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            data-testid="browser-inspiration-sites"
            className="loom-bh-grid"
          >
            {visibleSites.map((site) => (
              <button
                key={site.id}
                type="button"
                onClick={() => onOpenUrl(site.url)}
                className="loom-bh-card"
              >
                <div className="loom-bh-card-top">
                  <div className="loom-bh-card-identity">
                    <span
                      aria-hidden="true"
                      className="loom-bh-card-emblem"
                      style={{ backgroundColor: site.bg, color: site.fg }}
                    >
                      {site.mark}
                    </span>
                    <div className="loom-bh-card-names">
                      <span className="loom-bh-card-name">{site.name}</span>
                      <span className="loom-bh-card-domain">{site.domain}</span>
                    </div>
                  </div>
                  <ArrowUpRight className="loom-bh-card-arrow" aria-hidden="true" />
                </div>

                <p className="loom-bh-card-summary">{pick(site.summary)}</p>

                <div className="loom-bh-card-tags">
                  <span className="loom-bh-card-tag">{pick(site.categoryLabel)}</span>
                  {site.badge ? (
                    <span className="loom-bh-card-tag loom-bh-card-tag--accent">
                      {pick(site.badge)}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </section>

        {footerTip ? <p className="loom-bh-footer-tip">{footerTip}</p> : null}
      </div>
    </div>
  );
}
