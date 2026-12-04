import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Image as ImageIcon, Sparkles } from "lucide-react";
import { useState } from "react";
import { getLoomBotHabits } from "../../../lib/loom/loom-habits-client";

function MiniAnchorThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-card bg-muted text-muted-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:shadow-none">
      {!failed ? (
        <img
          src={src}
          alt=""
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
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
export function LoomBotHabitsCard({
  botId,
  onOpen,
}: {
  botId: string;
  onOpen: () => void;
}) {
  const habitsQuery = useQuery({
    queryKey: ["loom", "bot-habits", botId],
    queryFn: () => getLoomBotHabits(botId),
    staleTime: 15_000,
  });

  const overview = habitsQuery.data;
  const summary = overview?.summary;
  const thumbnails = summary?.previewThumbnails ?? [];
  const pendingCount = summary?.pendingCount ?? 0;

  let subtitle = "设置偏好的画风、规矩与出图比例";
  if (summary) {
    if (pendingCount > 0) {
      subtitle = `${pendingCount} 条新总结的偏好等你确认`;
    } else {
      const parts: string[] = [];
      if (summary.confirmedBoardsCount > 0) parts.push(`${summary.confirmedBoardsCount} 组画风`);
      if (summary.confirmedRulesCount > 0) parts.push(`${summary.confirmedRulesCount} 条规矩`);
      if (parts.length < 2 && summary.topSkillsCount > 0) {
        parts.push(`${summary.topSkillsCount} 个顺手技能`);
      }
      if (overview?.toolbox.defaults.imageRatio) {
        parts.push(`默认 ${overview.toolbox.defaults.imageRatio}`);
      }
      if (parts.length > 0) {
        subtitle = parts.join(" · ");
      } else if (summary.certifiedImageCount > 0) {
        subtitle = `资料库有 ${summary.certifiedImageCount} 张图，可一键总结画风`;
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
          <div className="truncate text-[13px] font-semibold text-foreground">创作习惯</div>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{subtitle}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {pendingCount > 0 ? (
          <span
            data-testid="hub-habits-pending-badge"
            className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary-foreground"
          >
            {pendingCount} 待确认
          </span>
        ) : summary &&
          summary.confirmedBoardsCount === 0 &&
          summary.confirmedRulesCount === 0 &&
          summary.certifiedImageCount > 0 ? (
          <span className="inline-flex items-center rounded-full border border-border/70 bg-card px-2 py-0.5 text-[11px] font-medium text-foreground">
            去总结
          </span>
        ) : null}
        <ChevronRight className="size-3.5 opacity-75" />
      </div>
    </button>
  );
}
