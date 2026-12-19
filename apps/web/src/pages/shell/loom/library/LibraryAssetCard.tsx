import { personalAssetThumbnailCacheKey } from "@designpod/canvas-contracts/library";
import { StaticHtmlThumb } from "@designpod/canvas-host/workspace";
import { useLingui } from "@lingui/react/macro";
import {
  Check,
  Film,
  Globe,
  Monitor,
  Ellipsis as MoreHorizontal,
  Pause,
  Play,
  Scissors,
  Workflow,
} from "lucide-react";
import { loomPersonalAssetsApi } from "../../../../lib/loom/loom-api-client";
import type { LibraryItem } from "../LoomLibraryDetailModal";
import { formatLibraryBytes } from "../LoomLibraryDetailModal";
import { getFileExtBadge } from "./library-helpers";

export interface LibraryAssetCardProps {
  readonly item: LibraryItem;
  readonly batchMode: boolean;
  readonly isChecked: boolean;
  readonly playingAudio: boolean;
  readonly onActivate: (item: LibraryItem) => void;
  readonly onToggleSelect: (key: string) => void;
  readonly onOpenDetail: (item: LibraryItem) => void;
  readonly onUseInChat: (item: LibraryItem) => void;
  readonly onToggleAudio: (item: LibraryItem) => void;
}

const AUDIO_BARS = [12, 8, 5, 10, 4, 9, 6, 11, 3, 9, 13, 7, 10, 5, 11, 8] as const;

export function LibraryAssetCard({
  item,
  batchMode,
  isChecked,
  playingAudio,
  onActivate,
  onToggleSelect,
  onOpenDetail,
  onUseInChat,
  onToggleAudio,
}: LibraryAssetCardProps) {
  const { t } = useLingui();

  const cardShellClass = `group relative flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs transition-shadow hover:shadow-md focus-within:ring-2 focus-within:ring-ring ${
    isChecked ? "border-primary ring-2 ring-primary/20" : "border-border/70"
  }`;

  const hitTarget = (
    <button
      type="button"
      aria-label={batchMode ? t`Select ${item.name}` : item.name}
      onClick={() => onActivate(item)}
      className="absolute inset-0 z-10 cursor-pointer rounded-[inherit] focus-visible:outline-none"
    />
  );

  const selectOverlay = batchMode ? (
    <button
      type="button"
      aria-label={t`Select ${item.name}`}
      onClick={(e) => {
        e.stopPropagation();
        onToggleSelect(item.key);
      }}
      className={`absolute left-2.5 top-2.5 z-20 flex size-6 items-center justify-center rounded-full border shadow-xs transition-colors ${
        isChecked
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card/90 text-muted-foreground"
      }`}
    >
      {isChecked ? <Check className="size-3.5" /> : null}
    </button>
  ) : null;

  const footer = (badgeText: string, badgeTone = "bg-secondary text-foreground") => (
    <div className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={`shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-caption font-medium ${badgeTone}`}
        >
          {badgeText}
        </span>
        <span className="truncate text-body-sm text-foreground">{item.name}</span>
      </div>
      <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
        {formatLibraryBytes(item.sizeBytes)}
      </span>
    </div>
  );

  if (item.modality === "image") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="relative overflow-hidden bg-muted/40">
          {item.previewUrl ? (
            <img
              src={item.previewUrl}
              alt={item.name}
              loading="lazy"
              decoding="async"
              className="block max-h-[320px] w-full object-cover transition-transform duration-200 group-hover:scale-[1.015]"
            />
          ) : (
            <div className="flex h-44 w-full items-center justify-center bg-gradient-to-br from-muted via-card to-secondary/50 p-4 text-center text-body-sm font-medium text-foreground/80">
              {item.name}
            </div>
          )}
          <button
            type="button"
            aria-label={t`More actions`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail(item);
            }}
            className="absolute right-2.5 top-2.5 z-20 flex size-7 items-center justify-center rounded-full bg-card/90 text-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          >
            <MoreHorizontal className="size-4" />
          </button>
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUseInChat(item);
              }}
              className="pointer-events-auto rounded-full bg-primary/90 px-4 py-1 text-label font-medium text-primary-foreground shadow-sm hover:bg-primary"
            >
              {t`Use`}
            </button>
          </div>
        </div>
        {footer(item.extLabel)}
      </article>
    );
  }

  if (item.modality === "video") {
    const isClip = item.subkind === "clip";
    const isStoryboard = item.subkind === "storyboard";
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="relative flex h-36 w-full items-center justify-center overflow-hidden bg-muted/60">
          {!isClip && !isStoryboard && item.previewUrl ? (
            <video
              src={item.previewUrl}
              muted
              preload="none"
              className="block h-full w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 text-center">
              <div className="flex size-10 items-center justify-center rounded-2xl bg-card/90 text-foreground shadow-xs ring-1 ring-border/50">
                {isClip ? <Scissors className="size-4" /> : <Film className="size-4" />}
              </div>
              <span className="line-clamp-2 text-label font-medium text-foreground/85">
                {item.name}
              </span>
            </div>
          )}
          <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-foreground/75 px-2 py-0.5 text-caption font-medium text-background backdrop-blur-xs">
            {isClip ? t`Edit Project` : isStoryboard ? t`Storyboard` : t`Video`}
          </span>
        </div>
        {footer(getFileExtBadge(item), "bg-warning/20 text-foreground")}
      </article>
    );
  }

  if (item.modality === "webpage" || item.modality === "presentation") {
    const isPpt = item.modality === "presentation";
    const thumbKey = item.personalAsset ? personalAssetThumbnailCacheKey(item.personalAsset) : "r1";
    const fallbackCover = (
      <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-muted via-card to-secondary/40 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50">
            {isPpt ? (
              <Monitor className="size-3 text-muted-foreground" />
            ) : (
              <Globe className="size-3 text-muted-foreground" />
            )}
            <span>{isPpt ? t`Presentation` : t`Webpage`}</span>
          </span>
          {item.projectTitle ? (
            <span className="max-w-[110px] truncate text-caption text-muted-foreground">
              {item.projectTitle}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <p className="line-clamp-2 text-body font-semibold leading-snug text-foreground">
            {item.name}
          </p>
          {item.description ? (
            <p className="line-clamp-1 text-caption text-muted-foreground">{item.description}</p>
          ) : null}
        </div>
      </div>
    );
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="relative h-36 w-full overflow-hidden bg-muted/40">
          <StaticHtmlThumb
            cacheKey={`pa:${item.id}@${thumbKey}`}
            sourceUrl={item.previewUrl ?? null}
            cachedThumbnailUrl={item.personalAsset?.thumbnailUrl ?? null}
            isPresentation={isPpt}
            onPersist={(dataUrl) =>
              loomPersonalAssetsApi
                .saveThumbnail({ assetId: item.id, cacheKey: thumbKey, dataUrl })
                .then((res) => (res?.thumbnailUrl ? { thumbnailUrl: res.thumbnailUrl } : null))
                .catch(() => null)
            }
            className={`block h-full w-full [&_img]:h-full [&_img]:w-full [&_img]:object-cover ${
              isPpt ? "[&_img]:object-center" : "[&_img]:object-top"
            }`}
            fallback={fallbackCover}
          />
          <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50 backdrop-blur-xs">
            {isPpt ? (
              <Monitor className="size-3 text-muted-foreground" />
            ) : (
              <Globe className="size-3 text-muted-foreground" />
            )}
            <span>{isPpt ? t`Presentation` : t`Webpage`}</span>
          </span>
        </div>
        {footer(getFileExtBadge(item))}
      </article>
    );
  }

  if (item.modality === "whiteboard") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="relative flex h-32 w-full flex-col justify-between overflow-hidden bg-muted/35 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-card/95 px-2 py-0.5 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/50">
              <Workflow className="size-3 text-muted-foreground" />
              <span>{t`Whiteboard`}</span>
            </span>
            {item.projectTitle ? (
              <span className="max-w-[110px] truncate text-caption text-muted-foreground">
                {item.projectTitle}
              </span>
            ) : null}
          </div>
          <p className="line-clamp-2 text-body font-semibold leading-snug text-foreground">
            {item.name}
          </p>
        </div>
        {footer(t`Board`)}
      </article>
    );
  }

  if (item.modality === "audio") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="m-2 flex flex-col gap-2 rounded-lg bg-muted/60 p-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label={playingAudio ? t`Pause audio` : t`Play audio`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleAudio(item);
              }}
              className="relative z-20 flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-foreground shadow-xs"
            >
              {playingAudio ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <svg className="h-8 flex-1" viewBox="0 0 180 32" fill="none" aria-hidden="true">
              {AUDIO_BARS.map((y, idx) => (
                <rect
                  key={idx}
                  x={4 + idx * 8}
                  y={y}
                  width="3"
                  height={32 - y * 2}
                  rx="1.5"
                  fill="currentColor"
                  className={
                    idx === 1 || idx === 2 || idx === 4
                      ? "text-foreground"
                      : "text-muted-foreground/60"
                  }
                />
              ))}
            </svg>
          </div>
        </div>
        {footer(item.extLabel, "bg-warning/20 text-foreground")}
      </article>
    );
  }

  if (item.modality === "table") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="p-2.5">
          <p className="mb-1.5 truncate text-caption font-medium text-muted-foreground">
            {item.description || t`Data Table`}
          </p>
          <div className="overflow-hidden rounded-lg border border-border/60 text-caption">
            <div className="grid grid-cols-2 bg-success/10 px-2.5 py-1 font-medium text-foreground">
              <span>{t`Field`}</span>
              <span>{t`Value`}</span>
            </div>
            <div className="grid grid-cols-2 border-t border-border/40 px-2.5 py-1 text-muted-foreground">
              <span className="truncate">{item.name.replace(/\.[^.]+$/, "")}</span>
              <span className="text-foreground">{t`Ready`}</span>
            </div>
          </div>
        </div>
        {footer(item.extLabel, "bg-success/15 text-foreground")}
      </article>
    );
  }

  if (item.modality === "code") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="m-2 rounded-lg bg-muted/60 p-2.5 font-mono text-caption leading-relaxed text-foreground">
          <p className="truncate">
            <span className="mr-1.5 text-muted-foreground">1</span>
            {item.name}
          </p>
          <p className="truncate text-muted-foreground">
            <span className="mr-1.5">2</span>
            {item.description || item.mimeType}
          </p>
        </div>
        {footer(item.extLabel, "bg-muted text-foreground")}
      </article>
    );
  }

  if (item.mimeType === "application/pdf") {
    return (
      <article className={cardShellClass}>
        {hitTarget}
        {selectOverlay}
        <div className="m-2 flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
          <div className="flex items-center justify-between">
            <span className="rounded-sm bg-destructive/15 px-1.5 py-0.5 font-mono text-caption font-medium text-destructive">
              PDF
            </span>
            <span className="text-caption text-muted-foreground">
              {formatLibraryBytes(item.sizeBytes)}
            </span>
          </div>
          <p className="truncate text-body-sm font-semibold text-foreground">
            {item.name.replace(/\.pdf$/i, "")}
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="h-1.5 w-3/4 rounded-full bg-border" />
            <span className="h-1.5 w-1/2 rounded-full bg-border" />
          </div>
        </div>
        {footer("PDF", "bg-destructive/15 text-destructive")}
      </article>
    );
  }

  return (
    <article className={cardShellClass}>
      {hitTarget}
      {selectOverlay}
      <div className="flex flex-col gap-1.5 p-3.5">
        <h3 className="truncate text-body font-semibold text-foreground">{item.name}</h3>
        {item.description ? (
          <p className="line-clamp-3 text-body-sm leading-relaxed text-muted-foreground">
            {item.description}
          </p>
        ) : null}
      </div>
      {footer(item.extLabel)}
    </article>
  );
}
