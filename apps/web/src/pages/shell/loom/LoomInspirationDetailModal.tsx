import type { MessageDescriptor } from "@lingui/core";
import { msg, t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type {
  InspirationItem,
  PromptGalleryItem,
  PromptGalleryListItem,
} from "@designpod/canvas-contracts/inspiration";
import type { LoomPersonalAssetSpace } from "@designpod/canvas-contracts/ipc";
import { humanizeUiError, InlineFieldError, OptionSelect } from "@designpod/ui-web";
import {
  ArrowLeft,
  Bookmark as BookmarkCheck,
  Bookmark as BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  LoaderCircle,
  PlusSquare,
  Sparkles,
  Star,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  loomInspirationApi,
  loomPersonalAssetsApi,
  resolveInspirationImageUrl,
} from "../../../lib/loom/loom-api-client";
import {
  AssetEditorialCard,
  AssetIconButton,
  AssetPrimaryButton,
  AssetSecondaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

const SOURCE_DISPLAY: Record<string, MessageDescriptor> = {
  "odb-curated": msg`Curated`,
  cosmos: msg`Cosmos`,
  savee: msg`Savee`,
  arena: msg`Are.na`,
  same_energy: msg`Same Energy`,
  designspiration: msg`Designspiration`,
  huaban: msg`Huaban`,
  pinterest: msg`Pinterest`,
  "sref-archive": msg`Sref Archive`,
  designhint: msg`DesignHint`,
  kajimelo: msg`Kajimelo`,
  promptsgalleryai: msg`PromptsGallery`,
  "east-asian-graphics-archive": msg`East Asian Graphics Archive`,
  jimeng: msg`Jimeng`,
};

function formatAspectLabel(aspect: string | null | undefined): string {
  if (!aspect) return "";
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect);
  if (!match) return aspect;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return aspect;
  const ratio = w / h;
  const orient =
    ratio >= 0.95 && ratio <= 1.05
      ? coreT`Square`
      : ratio < 1
        ? coreT`Portrait`
        : coreT`Landscape`;
  if (w > 64 && h > 64) {
    return orient;
  }
  return `${aspect} ${orient}`;
}

export interface InspirationActionPayload {
  readonly id: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly prompt: string;
  readonly source: string;
  readonly sourceLabel: string;
  readonly style?: string | undefined;
  readonly purpose?: string | undefined;
  readonly aspect?: string | undefined;
  readonly tags: readonly string[];
  readonly rating?: number | undefined;
  readonly spaceId?: string | undefined;
  readonly imageUrl: string;
  readonly originalUrl: string;
  readonly thumbnailRawUrl?: string | undefined;
  readonly cardKind?: "image" | "browser" | undefined;
  readonly browserUrl?: string | undefined;
  readonly itemId?: string | undefined;
  readonly itemType?: number | undefined;
}

export function LoomInspirationDetailModal({
  item,
  onClose,
  onPrev,
  onNext,
  onHide,
  onRemix,
  onSaveToLibrary,
  onAddToCanvas,
}: {
  item: PromptGalleryListItem | null;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onHide: (item: PromptGalleryListItem) => void;
  onRemix: (payload: InspirationActionPayload) => Promise<void> | void;
  onSaveToLibrary: (payload: InspirationActionPayload) => Promise<void>;
  onAddToCanvas: (payload: InspirationActionPayload) => Promise<void>;
}) {
  const { t, i18n } = useLingui();
  const [detailItem, setDetailItem] = useState<PromptGalleryItem | InspirationItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [copied, setCopied] = useState(false);
  const [remixing, setRemixing] = useState(false);
  const [savingLibrary, setSavingLibrary] = useState(false);
  const [savedLibrary, setSavedLibrary] = useState(false);
  const [addingCanvas, setAddingCanvas] = useState(false);
  const [addedCanvas, setAddedCanvas] = useState(false);
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(null);

  // Right panel mode: detail preview vs pre-filled save-to-library form
  const [panelMode, setPanelMode] = useState<"detail" | "save">("detail");
  const [spaces, setSpaces] = useState<readonly LoomPersonalAssetSpace[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [styleDraft, setStyleDraft] = useState("");
  const [usageDraft, setUsageDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [promptDraft, setPromptDraft] = useState("");
  const [ratingDraft, setRatingDraft] = useState<number>(0);
  const [spaceIdDraft, setSpaceIdDraft] = useState<string>("");

  useEffect(() => {
    if (!item) {
      setDetailItem(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setDetailItem(null);
    setCopied(false);
    setSavedLibrary(false);
    setAddedCanvas(false);
    setPanelMode("detail");
    setSaveError(null);
    setNaturalDim(null);
    loomInspirationApi
      .getGalleryItem(item.id)
      .then((res) => {
        if (!cancelled) setDetailItem(res.item);
      })
      .catch(() => {
        if (!cancelled) setDetailItem(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  useEffect(() => {
    if (panelMode !== "save" || spaces.length > 0) return;
    let cancelled = false;
    loomPersonalAssetsApi
      .list()
      .then((res) => {
        if (!cancelled && res.spaces?.length) {
          setSpaces(res.spaces);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [panelMode, spaces.length]);

  if (!item) return null;

  const isJimengDetail = detailItem && "images" in detailItem;
  const fullLocal = detailItem && !isJimengDetail ? (detailItem as PromptGalleryItem) : null;
  const jimengFull = isJimengDetail ? (detailItem as InspirationItem) : null;

  const title =
    (jimengFull?.title || fullLocal?.title || item.title || "").trim() ||
    (item.prompt ? item.prompt.slice(0, 32) : t`Inspiration Work`);
  const promptText = jimengFull?.prompt ?? fullLocal?.prompt ?? item.prompt ?? "";
  const descriptionText = fullLocal?.description?.trim() || "";
  const sourceDescriptor = SOURCE_DISPLAY[item.source];
  const sourceLabel = sourceDescriptor ? i18n._(sourceDescriptor) : item.source;
  const modelLabel = jimengFull?.model || fullLocal?.model || item.model || "";
  const authorLabel = jimengFull?.author?.name || fullLocal?.author || item.author || "";
  const categoryBadge = [item.style, item.purpose].filter(Boolean).join(" · ") || t`Reference`;
  const tags = fullLocal?.tags?.length ? fullLocal.tags : item.tags;
  const rawImageUrl =
    jimengFull?.images?.[0]?.url || fullLocal?.imageUrls?.[0] || item.thumbnailUrl || "";
  const previewSrc = resolveInspirationImageUrl(item.thumbnailUrl || rawImageUrl);
  const externalUrl = jimengFull?.sourceUrl || fullLocal?.url || item.url;

  const imgW = jimengFull?.images?.[0]?.width || naturalDim?.w || null;
  const imgH = jimengFull?.images?.[0]?.height || naturalDim?.h || null;
  const dimLabel =
    imgW && imgH ? `${imgW} × ${imgH}` : item.aspect ? item.aspect.replace(":", " × ") : undefined;

  const stageBadgeLeft = [sourceLabel, modelLabel].filter(Boolean).join(" · ");
  const subtitleSpecs = [
    formatAspectLabel(item.aspect),
    authorLabel ? t`by ${authorLabel}` : "",
    item.style && item.purpose ? item.style : "",
  ].filter(Boolean);

  const openSaveForm = () => {
    const prefillTags = [...new Set([sourceLabel, ...tags].filter(Boolean))];
    const prefillDesc =
      descriptionText ||
      [
        t`Source: ${sourceLabel}`,
        authorLabel ? t`Author: ${authorLabel}` : "",
        modelLabel ? t`Model: ${modelLabel}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    setNameDraft(title.slice(0, 60));
    setDescDraft(prefillDesc);
    setStyleDraft(item.style ?? "");
    setUsageDraft(item.purpose ?? "");
    setTagsDraft(prefillTags.join(", "));
    setPromptDraft(promptText);
    setRatingDraft(0);
    setSaveError(null);
    setPanelMode("save");
  };

  const buildPayload = (): InspirationActionPayload => ({
    id: item.id,
    title,
    description: descriptionText || undefined,
    prompt: promptText,
    source: item.source,
    sourceLabel,
    style: item.style,
    purpose: item.purpose,
    aspect: item.aspect ?? undefined,
    tags,
    imageUrl: previewSrc,
    originalUrl: rawImageUrl || item.thumbnailUrl || "",
    thumbnailRawUrl: item.thumbnailUrl || undefined,
    itemId: item.source === "jimeng" ? item.id.replace(/^jimeng:/, "") : undefined,
    itemType: item.itemType,
  });

  const handleConfirmSaveToLibrary = async () => {
    setSavingLibrary(true);
    setSaveError(null);
    try {
      const parsedTags = tagsDraft
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const base = buildPayload();
      await onSaveToLibrary({
        ...base,
        title: nameDraft.trim() || base.title,
        description: descDraft.trim() || undefined,
        style: styleDraft.trim() || undefined,
        purpose: usageDraft.trim() || undefined,
        tags: parsedTags,
        prompt: promptDraft.trim(),
        ...(ratingDraft > 0 ? { rating: ratingDraft } : {}),
        ...(spaceIdDraft ? { spaceId: spaceIdDraft } : {}),
      });
      setSavedLibrary(true);
      setPanelMode("detail");
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : t`Failed to save to library, please try again later`,
      );
    } finally {
      setSavingLibrary(false);
    }
  };

  const handleCopyPrompt = () => {
    if (!promptText) return;
    navigator.clipboard?.writeText(promptText).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const isSaveMode = panelMode === "save";

  return (
    <LoomAssetPreviewModal
      open
      itemKey={item.id}
      title={isSaveMode ? t`Save to Personal Library` : title}
      subtitleSpecs={
        isSaveMode
          ? [
              sourceLabel,
              dimLabel || formatAspectLabel(item.aspect),
              t`Metadata pre-filled`,
            ].filter(Boolean)
          : subtitleSpecs
      }
      categoryBadge={isSaveMode ? t`Save form` : categoryBadge}
      stageBadgeLeft={stageBadgeLeft}
      stageBadgeRight={dimLabel}
      stageMode="image"
      onPrev={isSaveMode ? undefined : onPrev}
      onNext={isSaveMode ? undefined : onNext}
      prevLabel={t`Previous inspiration (←)`}
      nextLabel={t`Next inspiration (→)`}
      onClose={onClose}
      stageContent={
        previewSrc ? (
          <img
            src={previewSrc}
            alt={title}
            draggable={false}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
            className="block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
          />
        ) : (
          <div className="flex h-64 w-80 items-center justify-center text-body-sm text-muted-foreground">
            {t`No preview available`}
          </div>
        )
      }
      fullscreenContent={
        previewSrc ? (
          <img
            src={previewSrc}
            alt={title}
            draggable={false}
            className="block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          />
        ) : undefined
      }
      topRightActions={
        isSaveMode ? (
          <AssetIconButton label={t`Back to details`} onClick={() => setPanelMode("detail")}>
            <ArrowLeft className="size-[18px]" />
          </AssetIconButton>
        ) : (
          <AssetIconButton label={t`Not interested / Hide`} onClick={() => onHide(item)}>
            <EyeOff className="size-[18px]" />
          </AssetIconButton>
        )
      }
      primaryAction={
        isSaveMode ? undefined : (
          <AssetPrimaryButton
            disabled={remixing}
            onClick={async () => {
              setRemixing(true);
              try {
                await onRemix(buildPayload());
              } finally {
                setRemixing(false);
              }
            }}
          >
            {remixing ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            <span>{remixing ? t`Remixing…` : t`Remix Style`}</span>
          </AssetPrimaryButton>
        )
      }
      secondaryActions={
        isSaveMode ? undefined : (
          <>
            <AssetSecondaryButton
              active={addedCanvas}
              disabled={addingCanvas}
              onClick={async () => {
                setAddingCanvas(true);
                setSaveError(null);
                try {
                  await onAddToCanvas(buildPayload());
                  setAddedCanvas(true);
                } catch (err) {
                  setSaveError(
                    err instanceof Error
                      ? err.message
                      : t`Failed to add to canvas, please try again later`,
                  );
                } finally {
                  setAddingCanvas(false);
                }
              }}
            >
              {addingCanvas ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : addedCanvas ? (
                <Check className="size-3.5 text-success" />
              ) : (
                <PlusSquare className="size-3.5" />
              )}
              <span>
                {addingCanvas
                  ? t`Adding to canvas…`
                  : addedCanvas
                    ? t`Added to canvas`
                    : t`Add to canvas`}
              </span>
            </AssetSecondaryButton>
            <AssetSecondaryButton
              active={savedLibrary}
              disabled={savingLibrary}
              onClick={openSaveForm}
            >
              {savedLibrary ? (
                <BookmarkCheck className="size-3.5 text-success" />
              ) : (
                <BookmarkPlus className="size-3.5" />
              )}
              <span>{savedLibrary ? t`Saved to library` : t`Save to library`}</span>
            </AssetSecondaryButton>
          </>
        )
      }
      footerLeft={
        isSaveMode
          ? t`Access anytime in the Library from the left sidebar`
          : t`External source · ${sourceLabel}`
      }
      footerRight={
        isSaveMode ? (
          <button
            type="button"
            onClick={() => setPanelMode("detail")}
            className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>{t`Back to details`}</span>
          </button>
        ) : externalUrl ? (
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-label font-medium text-foreground transition-colors hover:underline"
          >
            <span>{t`View on original site`}</span>
            <ExternalLink className="size-3.5" />
          </a>
        ) : null
      }
    >
      {isSaveMode ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConfirmSaveToLibrary();
          }}
          className="flex flex-col gap-3.5"
        >
          <AssetEditorialCard
            title={t`Asset Details`}
            action={
              <div className="flex items-center gap-0.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={t`${star} stars`}
                    onClick={() => setRatingDraft(ratingDraft === star ? 0 : star)}
                    className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Star
                      className={`size-3.5 ${
                        star <= ratingDraft ? "fill-[#F0B699] text-warning" : ""
                      }`}
                    />
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Asset name`}</span>
                <input
                  type="text"
                  required
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder={t`Give this reference a memorable name`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Visual style`}</span>
                  <input
                    type="text"
                    value={styleDraft}
                    onChange={(e) => setStyleDraft(e.target.value)}
                    placeholder={t`e.g. Vintage · Print`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Use case`}</span>
                  <input
                    type="text"
                    value={usageDraft}
                    onChange={(e) => setUsageDraft(e.target.value)}
                    placeholder={t`e.g. Poster · Brand`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>
              </div>

              {spaces.length > 1 ? (
                <div className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Target space`}</span>
                  <OptionSelect
                    aria-label={t`Target space`}
                    value={spaceIdDraft || "__default__"}
                    options={[
                      { value: "__default__", label: t`Default Space` },
                      ...spaces.map((sp) => ({ value: sp.id, label: sp.name })),
                    ]}
                    onValueChange={(next) => setSpaceIdDraft(next === "__default__" ? "" : next)}
                  />
                </div>
              ) : null}

              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">
                  {t`Tags (comma-separated)`}
                </span>
                <input
                  type="text"
                  value={tagsDraft}
                  onChange={(e) => setTagsDraft(e.target.value)}
                  placeholder={t`Graphic design, poster, layout`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Notes`}</span>
                <textarea
                  rows={2}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder={t`Note why you saved this image for easier search later…`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">
                  {t`Prompt (saved as remix prompt)`}
                </span>
                <textarea
                  rows={3}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder={t`Optional: edit or add prompt…`}
                  className="rounded-lg border border-input bg-card px-3 py-1.5 text-body-sm leading-relaxed text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
            </div>
          </AssetEditorialCard>

          <InlineFieldError message={saveError ? humanizeUiError(saveError) : null} />

          <div className="flex flex-col gap-2">
            <AssetPrimaryButton type="submit" disabled={savingLibrary}>
              {savingLibrary ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <BookmarkPlus className="size-4" />
              )}
              <span>{savingLibrary ? t`Saving image & details…` : t`Confirm Save to Library`}</span>
            </AssetPrimaryButton>
            <AssetSecondaryButton
              disabled={savingLibrary}
              onClick={() => setPanelMode("detail")}
              className="w-full"
            >
              <span>{t`Cancel and return`}</span>
            </AssetSecondaryButton>
          </div>
        </form>
      ) : (
        <>
          <InlineFieldError message={saveError ? humanizeUiError(saveError) : null} />

          {/* Editorial Prompt Card */}
          <AssetEditorialCard
            title={
              item.source === "east-asian-graphics-archive"
                ? t`Curatorial Note / Summary`
                : t`Prompt`
            }
            action={
              <button
                type="button"
                disabled={!promptText}
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-label font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] transition-colors hover:bg-muted disabled:opacity-40"
              >
                {copied ? (
                  <Check className="size-3.5 text-success" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span>{copied ? t`Copied` : t`Copy`}</span>
              </button>
            }
          >
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-body leading-relaxed text-muted-foreground text-pretty">
              {loadingDetail && !promptText
                ? t`Loading prompt…`
                : promptText || t`No text prompt attached to this inspiration`}
            </p>
          </AssetEditorialCard>

          {/* Tags */}
          <AssetTagPills tags={tags} limit={12} />
        </>
      )}
    </LoomAssetPreviewModal>
  );
}
