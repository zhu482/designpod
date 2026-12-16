import { Popover, PopoverContent, PopoverTrigger } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  FileText,
  MessageSquare,
  QrCode,
  Star,
} from "lucide-react";
import { useId, useState } from "react";
import { useDesktopUpdateMenu } from "../DesktopUpdates";
import { IconTooltip } from "../IconTooltip";
import type { CommunityLinksConfig } from "./community-links";
import { COMMUNITY_LINKS, fetchGitHubStarCount } from "./community-links";
import { StarNudgeToast } from "./StarNudgeToast";
import { markStarNudgeConverted } from "./star-nudge-state";

const GITHUB_STAR_STALE_TIME_MS = 10 * 60_000;

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function XBrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function GeometricQrPlaceholder({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
      <path d="M2 2h12v12H2V2zm3 3v6h6V5H5zm2 2h2v2H7V7zm15-5h12v12H22V2zm3 3v6h6V5h-6zm2 2h2v2h-2V7zM2 22h12v12H2V22zm3 3v6h6v-6H5zm2 2h2v2H7v-2zm10-11h3v3h-3v-3zm5 0h3v3h-3v-3zm-5 5h3v3h-3v-3zm5 5h3v3h-3v-3zm5-5h3v3h-3v-3zm0 5h3v3h-3v-3zm-10 5h3v3h-3v-3zm5 0h3v3h-3v-3z" />
    </svg>
  );
}

export interface CommunityGuideCardProps {
  open: boolean;
  version?: string | null;
  links?: CommunityLinksConfig;
}

/** Compact community & open-source card merging GitHub Star hero, social tiles and generous utility rows. */
export function CommunityGuideCard({
  open,
  version,
  links = COMMUNITY_LINKS,
}: CommunityGuideCardProps) {
  const { t } = useLingui();
  const qrPanelId = useId();
  const [qrOpen, setQrOpen] = useState(false);
  const [qrStage, setQrStage] = useState<"primary" | "fallback" | "svg">(() =>
    links.wechatQrImageUrl ? "primary" : links.wechatQrFallbackUrl ? "fallback" : "svg",
  );

  const { data: liveStarCount } = useQuery({
    queryKey: ["designpod-community", "github-stars", links.githubRepo],
    queryFn: ({ signal }) => fetchGitHubStarCount(links.githubRepo, signal),
    enabled: open,
    staleTime: GITHUB_STAR_STALE_TIME_MS,
    retry: false,
  });

  const formattedStarCount =
    typeof liveStarCount === "number" ? liveStarCount.toLocaleString() : null;
  const activeQrSrc =
    qrStage === "primary"
      ? links.wechatQrImageUrl
      : qrStage === "fallback"
        ? (links.wechatQrFallbackUrl ?? null)
        : null;

  const handleQrImageError = () => {
    if (qrStage === "primary" && links.wechatQrFallbackUrl) {
      setQrStage("fallback");
    } else {
      setQrStage("svg");
    }
  };

  return (
    <section
      data-testid="community-guide-popover"
      aria-label="DesignPod"
      className="flex flex-col gap-3 text-start"
    >
      {/* Compact Header */}
      <header className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] leading-5 font-semibold tracking-[-0.15px] text-foreground">
            DesignPod
          </h2>
          <span
            role="status"
            className="inline-flex items-center rounded-full border border-border/80 bg-background/75 px-2 py-0.5 font-mono text-[11px] leading-4 font-medium text-muted-foreground dark:bg-secondary/70"
          >
            {links.licenseLabel}
          </span>
        </div>

        {version ? (
          <span
            data-testid="community-version-label"
            className="font-mono text-[11px] leading-4 text-muted-foreground/80"
          >
            v{version}
          </span>
        ) : null}
      </header>

      {/* Compact GitHub Star Hero */}
      <article className="flex flex-col gap-3 rounded-2xl border border-border/85 bg-background/65 p-3.5 dark:bg-secondary/55">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/85 bg-card text-foreground shadow-xs">
              <GitHubMark className="size-[18px]" />
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="truncate text-[13.5px] leading-[18px] font-semibold tracking-[-0.1px] text-foreground">
                {t`Support us on GitHub`}
              </h3>
              <p className="truncate text-[11.5px] leading-4 font-normal text-muted-foreground">
                {t`Open source, explore code and contribute`}
              </p>
            </div>
          </div>

          {formattedStarCount !== null ? (
            <span
              data-testid="community-star-count"
              role="status"
              aria-label={t`GitHub star count`}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/85 bg-card px-2 py-0.5 font-mono text-[11px] leading-4 font-medium tabular-nums text-foreground"
            >
              <Star className="size-3 fill-current" aria-hidden="true" />
              <span>{formattedStarCount}</span>
            </span>
          ) : null}
        </div>

        <a
          href={links.githubUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="community-github-star-btn"
          onClick={markStarNudgeConverted}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 py-2 text-[13px] leading-[18px] font-medium text-primary-foreground transition-colors duration-120 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Star className="size-3.5 fill-current" aria-hidden="true" />
          <span>{t`Star on GitHub`}</span>
          <ArrowUpRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </a>
      </article>

      {/* Media & Community Dual Tiles */}
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 items-stretch gap-2.5">
          {/* X (Twitter) Card */}
          <a
            href={links.xUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="community-x-link"
            className="flex h-full flex-col justify-between gap-2.5 rounded-xl border border-border/85 bg-card p-3 transition-colors duration-120 hover:border-foreground/50 hover:bg-background/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-secondary/55"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex size-7 items-center justify-center rounded-md border border-border/80 bg-background/75 text-foreground dark:bg-secondary/70">
                <XBrandMark className="size-3.5" />
              </div>
              <ArrowUpRight
                className="size-3.5 text-muted-foreground/80"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <h3 className="truncate text-[13.5px] leading-[18px] font-semibold tracking-[-0.1px] text-foreground">
                X (Twitter)
              </h3>
              <p className="truncate text-[11.5px] leading-4 font-normal text-muted-foreground">
                {t`Updates and design breakdowns`}
              </p>
            </div>
          </a>

          {/* WeChat Community / QR Toggle Card */}
          <button
            type="button"
            data-testid="community-wechat-toggle"
            aria-expanded={qrOpen}
            aria-controls={qrPanelId}
            onClick={() => setQrOpen((prev) => !prev)}
            className="flex h-full flex-col justify-between gap-2.5 rounded-xl border border-border/85 bg-card p-3 text-start transition-colors duration-120 hover:border-foreground/50 hover:bg-background/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-secondary/55"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex size-7 items-center justify-center rounded-md border border-border/80 bg-background/75 text-foreground dark:bg-secondary/70">
                <QrCode className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </div>
              {qrOpen ? (
                <ChevronUp
                  className="size-3.5 text-muted-foreground/80"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : (
                <ChevronDown
                  className="size-3.5 text-muted-foreground/80"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
            </div>
            <div className="flex flex-col gap-0.5">
              <h3 className="truncate text-[13.5px] leading-[18px] font-semibold tracking-[-0.1px] text-foreground">
                {t`WeChat Official`}
              </h3>
              <p className="truncate text-[11.5px] leading-4 font-normal text-muted-foreground">
                {t`Design breakdowns and templates`}
              </p>
            </div>
          </button>
        </div>

        {/* Expandable WeChat QR Panel */}
        {qrOpen ? (
          <div
            id={qrPanelId}
            data-testid="community-wechat-panel"
            className="flex items-center gap-3 rounded-xl border border-border/85 bg-background/65 p-3 dark:bg-secondary/55"
          >
            <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/80 bg-white p-1 text-foreground">
              {activeQrSrc ? (
                <img
                  src={activeQrSrc}
                  alt={t`Scan to follow WeChat`}
                  data-testid="community-wechat-qr-img"
                  className="size-full rounded-xs object-contain"
                  onError={handleQrImageError}
                />
              ) : (
                <GeometricQrPlaceholder className="size-full text-black" />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-[13px] leading-[18px] font-semibold text-foreground">
                {t`Scan to follow WeChat`}
              </span>
              <span className="text-[11.5px] leading-[17px] font-normal text-muted-foreground">
                {t`Follow for release updates, design breakdowns, and templates`}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Generous Utility Action Rows */}
      <div className="flex flex-col gap-0.5 border-t border-border/75 pt-2.5">
        <a
          href={links.releasesUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="community-changelog-link"
          className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13.5px] leading-5 font-medium text-foreground transition-colors duration-120 hover:bg-secondary/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-2.5">
            <FileText
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{t`Changelog`}</span>
          </span>
          <ArrowUpRight
            className="size-4 shrink-0 text-muted-foreground/70"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </a>

        <a
          href={links.feedbackUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="community-feedback-link"
          className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13.5px] leading-5 font-medium text-foreground transition-colors duration-120 hover:bg-secondary/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-2.5">
            <MessageSquare
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{t`Feedback & issues`}</span>
          </span>
          <ArrowUpRight
            className="size-4 shrink-0 text-muted-foreground/70"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </a>
      </div>
    </section>
  );
}

/** Left-rail floating popover trigger matching ModelUsageRingButton's scale and frosted elevation. */
export function CommunityGuidePopover({
  links = COMMUNITY_LINKS,
  nudgeBlocked = false,
}: {
  links?: CommunityLinksConfig;
  nudgeBlocked?: boolean;
}) {
  const { t } = useLingui();
  const desktopUpdate = useDesktopUpdateMenu();
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <Popover open={open} onOpenChange={setOpen}>
        <IconTooltip label={t`Community & help`} side="inline-end">
          <PopoverTrigger
            data-testid="rail-community"
            aria-label={t`Community & help`}
            aria-expanded={open}
            className={`app-no-drag relative flex size-9 items-center justify-center rounded-xl transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              open
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-secondary/90 hover:text-foreground"
            }`}
          >
            <CircleHelp className="size-[18px]" aria-hidden="true" />
          </PopoverTrigger>
        </IconTooltip>
        {open ? (
          <PopoverContent
            side="right"
            align="end"
            sideOffset={12}
            className="w-[344px] max-w-[calc(100vw-80px)] gap-0 rounded-2xl border border-white/80 bg-card/95 p-4 text-start text-foreground shadow-[0_14px_36px_rgba(20,21,24,0.10)] ring-0 backdrop-blur-md data-closed:animate-none dark:border-border"
          >
            <CommunityGuideCard open={open} version={desktopUpdate.currentVersion} links={links} />
          </PopoverContent>
        ) : null}
      </Popover>

      <StarNudgeToast blocked={nudgeBlocked} popoverOpen={open} links={links} />
    </div>
  );
}
