import { useTimeout } from "@designpod/chat-ui/hooks";
import { useLingui } from "@lingui/react/macro";
import { ArrowUpRight, Star, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { isEditableTarget } from "../../pages/shell/shell-shortcuts";
import type { CommunityLinksConfig } from "./community-links";
import { COMMUNITY_LINKS } from "./community-links";
import {
  applyNudgeAction,
  isStarNudgeEligible,
  markImpressionShown,
  readStarNudgeState,
  recordStarNudgeActiveDay,
  STAR_NUDGE_AUTO_HIDE_MS,
  STAR_NUDGE_MILESTONE_EVENT,
  STAR_NUDGE_PREVIEW_EVENT,
  STAR_NUDGE_SETTLE_DELAY_MS,
  triggerStarNudgePreview,
  writeStarNudgeState,
} from "./star-nudge-state";

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function isQuietEnvironment(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  if (isEditableTarget(document.activeElement)) return false;
  if (document.querySelector('[role="dialog"]')) return false;
  return true;
}

export interface StarNudgeToastProps {
  blocked: boolean;
  popoverOpen: boolean;
  links?: CommunityLinksConfig;
}

/**
 * Non-blocking GitHub Star nudge card anchored beside the `?` rail trigger.
 * Surfaces only after 3 distinct active days, 3+ positive outputs, and a 2.5s quiet settle.
 */
export function StarNudgeToast({
  blocked,
  popoverOpen,
  links = COMMUNITY_LINKS,
}: StarNudgeToastProps) {
  const { t } = useLingui();
  const [visible, setVisible] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [pendingTrigger, setPendingTrigger] = useState<object | null>(null);
  const win = typeof window === "undefined" ? null : window;

  useEffect(() => {
    recordStarNudgeActiveDay();
    if (typeof window !== "undefined") {
      window.__designpodPreviewStarNudge = triggerStarNudgePreview;
    }
    return () => {
      if (
        typeof window !== "undefined" &&
        window.__designpodPreviewStarNudge === triggerStarNudgePreview
      ) {
        delete window.__designpodPreviewStarNudge;
      }
    };
  }, []);

  useEffect(() => {
    if (popoverOpen && visible) {
      setVisible(false);
      setPreviewMode(false);
    }
  }, [popoverOpen, visible]);

  useEventListener(win, STAR_NUDGE_MILESTONE_EVENT, () => {
    if (visible || blocked || popoverOpen) return;
    if (!isStarNudgeEligible(readStarNudgeState())) return;
    setPendingTrigger({});
  });

  useEventListener(win, STAR_NUDGE_PREVIEW_EVENT, () => {
    setPendingTrigger(null);
    setPreviewMode(true);
    setVisible(true);
  });

  const handleSettleReady = useCallback(() => {
    setPendingTrigger(null);
    if (visible || blocked || popoverOpen) return;
    if (!isQuietEnvironment()) return;
    const current = readStarNudgeState();
    if (!isStarNudgeEligible(current)) return;
    writeStarNudgeState(markImpressionShown(current));
    setPreviewMode(false);
    setVisible(true);
  }, [blocked, popoverOpen, visible]);

  useTimeout(handleSettleReady, pendingTrigger ? STAR_NUDGE_SETTLE_DELAY_MS : null, pendingTrigger);

  const handleAutoHide = useCallback(() => {
    setVisible(false);
    if (!previewMode) {
      writeStarNudgeState(applyNudgeAction(readStarNudgeState(), "auto_hide"));
    }
    setPreviewMode(false);
  }, [previewMode]);

  useTimeout(handleAutoHide, visible && !previewMode ? STAR_NUDGE_AUTO_HIDE_MS : null, visible);

  if (!visible || popoverOpen) return null;

  const commitAction = (action: "star" | "later" | "dismiss") => {
    setVisible(false);
    if (!previewMode) {
      writeStarNudgeState(applyNudgeAction(readStarNudgeState(), action));
    }
    setPreviewMode(false);
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      data-testid="star-nudge-card"
      className="app-no-drag absolute bottom-0 left-[calc(100%+12px)] z-[60] flex w-[304px] max-w-[calc(100vw-88px)] flex-col gap-3 rounded-2xl border border-border bg-card/95 p-4 text-start text-foreground shadow-[0_14px_36px_rgba(20,21,24,0.10)] backdrop-blur-md animate-in fade-in-0 slide-in-from-left-2 duration-200"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background/75 text-foreground dark:bg-secondary/70">
            <GitHubMark className="size-4" />
          </div>
          <h3 className="truncate text-[13.5px] leading-[18px] font-semibold tracking-[-0.1px] text-foreground">
            {t`Enjoying DesignPod?`}
          </h3>
        </div>

        <button
          type="button"
          data-testid="star-nudge-dismiss"
          aria-label={t`Don't show again`}
          onClick={() => commitAction("dismiss")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors duration-120 hover:bg-secondary/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <p className="text-[12px] leading-[18px] font-normal text-pretty text-muted-foreground">
        {t`DesignPod is free and open source. If it helps your workflow, consider starring us on GitHub.`}
      </p>

      <div className="flex items-center gap-2 pt-0.5">
        <a
          href={links.githubUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="star-nudge-cta"
          onClick={() => commitAction("star")}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 py-2 text-[12.5px] leading-[18px] font-medium text-primary-foreground transition-colors duration-120 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Star className="size-3.5 fill-current" aria-hidden="true" />
          <span>{t`Give a star`}</span>
          <ArrowUpRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </a>

        <button
          type="button"
          data-testid="star-nudge-later"
          onClick={() => commitAction("later")}
          className="shrink-0 rounded-full px-3 py-2 text-[12px] leading-[18px] font-medium text-muted-foreground transition-colors duration-120 hover:bg-secondary/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t`Maybe later`}
        </button>
      </div>
    </aside>
  );
}
