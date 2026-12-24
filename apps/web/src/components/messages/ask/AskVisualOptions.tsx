import type { AskAction } from "@designpod/contracts";
import { AGENT_IMPORT_ASK_ACTION_ID } from "@designpod/contracts";
import { askOptionLetter } from "@designpod/core";
import { cn } from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, ZoomIn } from "lucide-react";
import { useState } from "react";
import { resolveGalleryImageSources } from "../../../lib/loom/gallery-image-url";
import { MediaLightbox } from "../../MediaLightbox";
import { hasAskActionMedia } from "../ask-multimodal";

function ResolvedOptionImage({ src, alt }: { readonly src: string; readonly alt: string }) {
  const { primary, fallback } = resolveGalleryImageSources(src);
  const [useFallback, setUseFallback] = useState(false);
  const activeSrc = useFallback && fallback ? fallback : primary;

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      onError={() => {
        if (!useFallback && fallback && fallback !== primary) {
          setUseFallback(true);
        }
      }}
      className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
    />
  );
}

export function AskVisualOptions({
  actions,
  canvasThumbMap,
  mediaVisualOptionQuestion,
  answered,
  canAnswer,
  submitting,
  pendingAction,
  explicitSubmitMode,
  selectedOptionIds,
  chosenOptionId,
  answeredOptionIds,
  onOpenAgentImport,
  onSelect,
}: {
  readonly actions: readonly AskAction[];
  readonly canvasThumbMap: Readonly<Record<string, string>>;
  readonly mediaVisualOptionQuestion: boolean;
  readonly answered: boolean;
  readonly canAnswer: boolean;
  readonly submitting: boolean;
  readonly pendingAction: string | null;
  readonly explicitSubmitMode: boolean;
  readonly selectedOptionIds: readonly string[];
  readonly chosenOptionId?: string | undefined;
  readonly answeredOptionIds: readonly string[];
  readonly onOpenAgentImport?: (() => void) | undefined;
  readonly onSelect: (actionId: string) => void;
}) {
  const { t } = useLingui();
  const [zoomed, setZoomed] = useState<{
    readonly src: string;
    readonly title: string;
    readonly description?: string | undefined;
  } | null>(null);

  const indexed = actions.map((action, index) => ({
    action,
    index,
    isMedia: hasAskActionMedia(action),
    thumbUrl:
      action.imageUrl ?? (action.canvasCardId ? canvasThumbMap[action.canvasCardId] : undefined),
  }));

  const mediaItems = mediaVisualOptionQuestion ? indexed.filter((item) => item.isMedia) : [];
  const trailingTextItems = mediaVisualOptionQuestion
    ? indexed.filter((item) => !item.isMedia)
    : indexed;

  const isSelected = (actionId: string): boolean | undefined =>
    answered
      ? chosenOptionId === actionId || answeredOptionIds.includes(actionId)
      : explicitSubmitMode
        ? selectedOptionIds.includes(actionId)
        : undefined;

  const handleActionClick = (action: AskAction) => {
    if (action.id === AGENT_IMPORT_ASK_ACTION_ID) {
      onOpenAgentImport?.();
      return;
    }
    onSelect(action.id);
  };

  return (
    <div
      data-testid="ask-visual-options"
      className={cn(
        "grid gap-2",
        mediaItems.length >= 3
          ? "grid-cols-1 @[320px]:grid-cols-2 @[460px]:grid-cols-3"
          : mediaItems.length === 2
            ? "grid-cols-1 @[320px]:grid-cols-2"
            : "grid-cols-1",
      )}
    >
      {mediaItems.map(({ action, index, thumbUrl }) => {
        const selected = isSelected(action.id);
        const resolvedZoomSrc = thumbUrl ? resolveGalleryImageSources(thumbUrl).primary : "";
        return (
          <div key={action.id} className="group/card relative flex">
            <button
              type="button"
              disabled={answered || !canAnswer || submitting}
              aria-pressed={selected}
              onClick={() => handleActionClick(action)}
              className={cn(
                "group flex w-full flex-col overflow-hidden rounded-xl border text-start transition-all",
                selected
                  ? "border-foreground bg-accent/60 ring-2 ring-foreground/20 disabled:opacity-100"
                  : "border-border/80 bg-background/70 hover:border-foreground/40 hover:bg-accent/40",
                (answered || !canAnswer) && !selected && "opacity-75",
              )}
            >
              {thumbUrl ? (
                <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border/60 bg-muted">
                  <ResolvedOptionImage src={thumbUrl} alt={action.label} />
                  {selected ? (
                    <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-foreground text-background ring-2 ring-card">
                      <Check aria-hidden className="size-3" />
                    </span>
                  ) : null}
                </div>
              ) : null}
              {!thumbUrl && action.colors?.length ? (
                <div className="flex h-3.5 w-full overflow-hidden border-b border-border/60">
                  {action.colors.map((color, colorIdx) => (
                    <span
                      key={`${color}-${colorIdx}`}
                      className="h-full flex-1"
                      style={{ backgroundColor: color }}
                      title={color}
                    />
                  ))}
                </div>
              ) : null}
              <div className="flex items-start gap-2.5 px-2.5 py-2">
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-md border text-caption font-medium",
                    selected
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-muted text-muted-foreground",
                  )}
                >
                  {askOptionLetter(index)}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    title={action.label}
                    className="truncate text-body-sm font-medium text-foreground"
                  >
                    {pendingAction === action.id ? <Trans>Sending…</Trans> : action.label}
                  </div>
                  {action.description ? (
                    <div className="mt-0.5 line-clamp-2 text-caption leading-snug text-muted-foreground">
                      {action.description}
                    </div>
                  ) : null}
                </div>
                {!thumbUrl && selected ? (
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-foreground" />
                ) : null}
              </div>
            </button>
            {thumbUrl ? (
              <button
                type="button"
                aria-label={t`Preview ${action.label}`}
                title={t`Preview ${action.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setZoomed({
                    src: resolvedZoomSrc || thumbUrl,
                    title: action.label,
                    description: action.description,
                  });
                }}
                className="absolute top-1.5 left-1.5 inline-flex size-7 items-center justify-center rounded-full bg-black/65 text-white opacity-0 backdrop-blur-md transition-opacity hover:bg-black/80 group-hover/card:opacity-100 focus-visible:opacity-100"
              >
                <ZoomIn aria-hidden className="size-3.5" />
              </button>
            ) : null}
          </div>
        );
      })}

      {trailingTextItems.map(({ action, index }) => {
        const selected = isSelected(action.id);
        return (
          <button
            key={action.id}
            type="button"
            disabled={answered || !canAnswer || submitting}
            aria-pressed={selected}
            onClick={() => handleActionClick(action)}
            className={cn(
              "col-span-full flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-start transition-all",
              selected
                ? "border-foreground bg-accent/60 ring-2 ring-foreground/20 disabled:opacity-100"
                : "border-border/80 bg-background/70 hover:border-foreground/40 hover:bg-accent/40",
              (answered || !canAnswer) && !selected && "opacity-75",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-md border text-caption font-medium",
                selected
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-muted text-muted-foreground",
              )}
            >
              {askOptionLetter(index)}
            </span>
            <div className="min-w-0 flex-1">
              <div
                title={action.label}
                className="whitespace-normal break-words text-body-sm leading-snug font-medium text-foreground"
              >
                {pendingAction === action.id ? <Trans>Sending…</Trans> : action.label}
              </div>
              {action.description ? (
                <div className="mt-0.5 whitespace-normal break-words text-caption leading-relaxed text-muted-foreground">
                  {action.description}
                </div>
              ) : null}
            </div>
            {selected ? (
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-foreground" />
            ) : null}
          </button>
        );
      })}

      {zoomed ? (
        <MediaLightbox
          open
          onClose={() => setZoomed(null)}
          title={zoomed.title}
          subtitle={zoomed.description}
          closeLabel={t`Close preview`}
        >
          <img
            src={zoomed.src}
            alt={zoomed.title}
            className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        </MediaLightbox>
      ) : null}
    </div>
  );
}
