import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Image as ImageIcon, Sparkles } from "lucide-react";
import { useState } from "react";
import { getLoomBotHabits } from "../../../lib/loom/loom-habits-client";

function MiniAnchorThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-card bg-muted text-muted-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:shadow-none">
      {!failed ? (
        <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <ImageIcon className="size-3.5 opacity-60" />
      )}
    </span>
  );
}

/**
 * Compact Creative Habits card inside `助手主页` (WorkspaceHubPanel).
 * Sits cleanly beneath the 3 metric cards without pushing the project list off-screen.
 */
export function LoomBotHabitsCard({ botId, onOpen }: { botId: string; onOpen: () => void }) {
  const { t } = useLingui();
  const habitsQuery = useQuery({
    queryKey: ["loom", "bot-habits", botId],
    queryFn: () => getLoomBotHabits(botId),
    staleTime: 15_000,
  });

  const overview = habitsQuery.data;
  const summary = overview?.summary;
  const thumbnails = summary?.previewThumbnails ?? [];
  const pendingCount = summary?.pendingCount ?? 0;

  let subtitle = t`Configure preferred visual styles, rules, and aspect ratios`;
  if (summary) {
    if (pendingCount > 0) {
      subtitle = t`${pendingCount} newly summarized preferences awaiting confirmation`;
    } else {
      const parts: string[] = [];
      if (summary.confirmedBoardsCount > 0) {
        parts.push(t`${summary.confirmedBoardsCount} style boards`);
      }
      if (summary.confirmedRulesCount > 0) {
        parts.push(t`${summary.confirmedRulesCount} rules`);
      }
      if (parts.length < 2 && summary.topSkillsCount > 0) {
        parts.push(t`${summary.topSkillsCount} frequent skills`);
      }
      if (overview?.toolbox.defaults.imageRatio) {
        const ratio = overview.toolbox.defaults.imageRatio;
        parts.push(t`Default ${ratio}`);
      }
      if (parts.length > 0) {
        subtitle = parts.join(" · ");
      } else if (summary.certifiedImageCount > 0) {
        subtitle = t`${summary.certifiedImageCount} images in Library ready for style summary`;
      }
    }
  }

  return (
    <button
      type="button"
      data-testid="hub-habits-card"
      onClick={onOpen}
      className={`mt-2.5 flex w-full items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-start transition-all ${
        pendingCount > 0
          ? "border-foreground/20 bg-card shadow-[0_4px_14px_rgba(20,21,24,0.05)] hover:border-foreground/35 dark:shadow-none"
          : "border-border/50 bg-muted/45 hover:border-border hover:bg-muted/75"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="flex shrink-0 items-center -space-x-2">
          {thumbnails.length > 0 ? (
            thumbnails.slice(0, 2).map((src) => <MiniAnchorThumb key={src} src={src} />)
          ) : (
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-card text-foreground/80">
              <Sparkles className="size-3.5" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-body-sm font-semibold text-foreground">{t`Creative Habits`}</div>
          <p className="mt-0.5 truncate text-caption text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {pendingCount > 0 ? (
          <span
            data-testid="hub-habits-pending-badge"
            className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-caption font-medium tabular-nums text-primary-foreground"
          >
            {t`${pendingCount} pending`}
          </span>
        ) : summary &&
          summary.confirmedBoardsCount === 0 &&
          summary.confirmedRulesCount === 0 &&
          summary.certifiedImageCount > 0 ? (
          <span className="inline-flex items-center rounded-full border border-border/70 bg-card px-2 py-0.5 text-caption font-medium text-foreground">
            {t`Summarize`}
          </span>
        ) : null}
        <ChevronRight className="size-3.5 opacity-75" />
      </div>
    </button>
  );
}
