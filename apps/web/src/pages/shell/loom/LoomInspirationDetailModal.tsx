import type {
  InspirationItem,
  PromptGalleryItem,
  PromptGalleryListItem,
} from "@designpod/canvas-contracts/inspiration";
import type { LoomPersonalAssetSpace } from "@designpod/canvas-contracts/ipc";
import { humanizeUiError, InlineFieldError, OptionSelect, toast } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  ArrowLeft,
  Bookmark as BookmarkCheck,
  Bookmark as BookmarkPlus,
  Check,
  Flag,
  LoaderCircle,
  Plus,
  PlusSquare,
  Sparkles,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { InspirationMasonrySkeleton } from "../../../components/inspiration/InspirationLoadingPrimitives";
import {
  resolveAmbientPlaceholderStyle,
  warmImageUrls,
} from "../../../components/inspiration/inspiration-prefetch";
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
    ratio >= 0.95 && ratio <= 1.05 ? coreT`Square` : ratio < 1 ? coreT`Portrait` : coreT`Landscape`;
  if (w > 64 && h > 64) {
    return orient;
  }
  return `${aspect} ${orient}`;
}

function parseTileAspect(aspect: string | null | undefined): {
  cssRatio: string;
  heightWeight: number;
} {
  if (aspect) {
    const match = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect);
    if (match) {
      const w = Number(match[1]);
      const h = Number(match[2]);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        // Clamp extreme tall/wide outliers so masonry columns stay balanced and scannable
        const ratio = Math.min(2.1, Math.max(0.55, h / w));
        return { cssRatio: `${w} / ${h}`, heightWeight: ratio };
      }
    }
  }
  return { cssRatio: "3 / 4", heightWeight: 1.33 };
}

function SimilarMasonryTile({
  sim,
  isQuickAdding,
  isQuickAdded,
  addLabel,
  onSelect,
  onQuickAdd,
}: {
  sim: PromptGalleryListItem;
  isQuickAdding: boolean;
  isQuickAdded: boolean;
  addLabel: string;
  onSelect: () => void;
  onQuickAdd: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const thumb = resolveInspirationImageUrl(sim.thumbnailUrl || sim.url);
  const { cssRatio } = parseTileAspect(sim.aspect);
  const ambientStyle = resolveAmbientPlaceholderStyle(sim.palette?.[0]?.hex, sim.hue);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      style={{ aspectRatio: cssRatio, ...ambientStyle }}
      className="group relative w-full cursor-pointer overflow-hidden rounded-lg bg-muted/55 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {!loaded ? (
        <div
          aria-hidden="true"
          className="loom-insp-shimmer pointer-events-none absolute inset-0 opacity-75"
        />
      ) : null}
      <img
        src={thumb}
        alt={sim.title || sim.purpose || ""}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
        className={`block size-full object-cover transition-[opacity,transform] duration-200 ease-out group-hover:scale-105 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-1 bg-gradient-to-t from-black/65 via-black/20 to-transparent p-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
        <span className="truncate text-caption font-medium text-white">
          {sim.purpose || sim.style || ""}
        </span>
        <button
          type="button"
          aria-label={addLabel}
          disabled={isQuickAdding}
          onClick={(e) => {
            e.stopPropagation();
            onQuickAdd();
          }}
          className="pointer-events-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-card/90 text-foreground shadow-sm transition-transform duration-150 hover:scale-105 hover:bg-card disabled:opacity-60"
        >
          {isQuickAdding ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : isQuickAdded ? (
            <Check className="size-3.5 text-success" />
          ) : (
            <Plus className="size-3.5" />
          )}
        </button>
      </div>
    </article>
  );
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
  searchId,
  onSelectItem,
  onClose,
  onPrev,
  onNext,
  onHide: _onHide,
  onRemix,
  onSaveToLibrary,
  onAddToCanvas,
}: {
  item: PromptGalleryListItem | null;
  searchId?: string | undefined;
  onSelectItem?: ((nextItem: PromptGalleryListItem) => void) | undefined;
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
  const [similarItems, setSimilarItems] = useState<readonly PromptGalleryListItem[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);
  const [quickAddingId, setQuickAddingId] = useState<string | null>(null);
  const [quickAddedIds, setQuickAddedIds] = useState<Record<string, boolean>>({});
  const [savingLibrary, setSavingLibrary] = useState(false);
  const [savedLibrary, setSavedLibrary] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [addingCanvas, setAddingCanvas] = useState(false);
  const [addedCanvas, setAddedCanvas] = useState(false);
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(null);

  // Right panel mode: detail preview vs save-to-library form vs copyright feedback form
  const [panelMode, setPanelMode] = useState<"detail" | "save" | "copyright">("detail");
  const [reportType, setReportType] = useState<"claim" | "takedown">("claim");
  const [reportContact, setReportContact] = useState("");
  const [reportProofUrl, setReportProofUrl] = useState("");
  const [reportNote, setReportNote] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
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
    setDetailItem(null);
    setSavedLibrary(false);
    setAddedCanvas(false);
    setPanelMode("detail");
    setSaveError(null);
    setReportSubmitted(false);
    setReportError(null);
    setReportContact("");
    setReportProofUrl("");
    setReportNote("");
    setNaturalDim(null);
    setSimilarItems([]);
    setQuickAddingId(null);
    setQuickAddedIds({});
    loomInspirationApi
      .getGalleryItem(item.id, searchId)
      .then((res) => {
        if (!cancelled) setDetailItem(res.item);
      })
      .catch(() => {
        if (!cancelled) setDetailItem(null);
      });
    if (!item.id.startsWith("jimeng:")) {
      setLoadingSimilar(true);
      loomInspirationApi
        .similarGallery({ seedId: item.id, searchId, limit: 12 })
        .then((res) => {
          if (cancelled) return;
          setSimilarItems(res.items);
          warmImageUrls(
            res.items.map((sim) => resolveInspirationImageUrl(sim.thumbnailUrl || sim.url)),
            { maxCount: 12 },
          );
        })
        .catch(() => {
          if (!cancelled) setSimilarItems([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingSimilar(false);
        });
    } else {
      setLoadingSimilar(false);
    }
    return () => {
      cancelled = true;
    };
  }, [item, searchId]);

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

  const similarColumns = useMemo(() => {
    const left: PromptGalleryListItem[] = [];
    const right: PromptGalleryListItem[] = [];
    let leftH = 0;
    let rightH = 0;
    for (const sim of similarItems.slice(0, 12)) {
      const { heightWeight } = parseTileAspect(sim.aspect);
      if (leftH <= rightH) {
        left.push(sim);
        leftH += heightWeight + 0.08;
      } else {
        right.push(sim);
        rightH += heightWeight + 0.08;
      }
    }
    return [left, right] as const;
  }, [similarItems]);

  if (!item) return null;

  const isJimengDetail = detailItem && "images" in detailItem;
  const fullLocal = detailItem && !isJimengDetail ? (detailItem as PromptGalleryItem) : null;
  const jimengFull = isJimengDetail ? (detailItem as InspirationItem) : null;

  const rawTitle = (jimengFull?.title || fullLocal?.title || item.title || "").trim();
  const descriptionText = fullLocal?.description?.trim() || "";
  const isMeaningfulTitle = rawTitle.length >= 2 && /[\p{L}\p{N}]/u.test(rawTitle);
  const fallbackDescTitle = descriptionText
    ? descriptionText
        .split(/[。！？\n]/)[0]
        ?.trim()
        .slice(0, 28) || ""
    : "";
  const title = (isMeaningfulTitle ? rawTitle : fallbackDescTitle) || t`Inspiration Work`;
  const promptText = jimengFull?.prompt ?? fullLocal?.prompt ?? item.prompt ?? "";
  const sourceDescriptor = SOURCE_DISPLAY[item.source];
  const sourceLabel = sourceDescriptor ? i18n._(sourceDescriptor) : item.source;
  const modelLabel = jimengFull?.model || fullLocal?.model || item.model || "";
  const authorLabel = jimengFull?.author?.name || fullLocal?.author || item.author || "";
  const categoryBadge = [item.purpose, item.style].filter(Boolean).join(" · ") || t`Reference`;
  const tags = (fullLocal?.tags?.length ? fullLocal.tags : item.tags).filter(Boolean);
  const rawImageUrl =
    jimengFull?.images?.[0]?.url || fullLocal?.imageUrls?.[0] || item.thumbnailUrl || "";
  const previewSrc = resolveInspirationImageUrl(item.thumbnailUrl || rawImageUrl);
  const isZh = i18n.locale.toLowerCase().startsWith("zh");

  const imgW = jimengFull?.images?.[0]?.width || naturalDim?.w || null;
  const imgH = jimengFull?.images?.[0]?.height || naturalDim?.h || null;
  const dimLabel = imgW && imgH ? `${imgW} × ${imgH}` : undefined;
  const aspectLabel = formatAspectLabel(item.aspect);

  // Only show verified real metadata (dimensions + orientation); hide crawler source names and missing fields
  const subtitleSpecs = [dimLabel, aspectLabel].filter(Boolean) as string[];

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

  const buildPayloadForListItem = (target: PromptGalleryListItem): InspirationActionPayload => {
    const targetSrcDesc = SOURCE_DISPLAY[target.source];
    const targetSrcLabel = targetSrcDesc ? i18n._(targetSrcDesc) : target.source;
    const targetRaw = target.thumbnailUrl || target.url || "";
    return {
      id: target.id,
      title: (target.title || target.purpose || t`Inspiration Work`).trim(),
      prompt: target.prompt ?? "",
      source: target.source,
      sourceLabel: targetSrcLabel,
      style: target.style,
      purpose: target.purpose,
      aspect: target.aspect ?? undefined,
      tags: target.tags.filter(Boolean),
      imageUrl: resolveInspirationImageUrl(targetRaw),
      originalUrl: targetRaw,
      thumbnailRawUrl: target.thumbnailUrl || undefined,
      itemId: target.source === "jimeng" ? target.id.replace(/^jimeng:/, "") : undefined,
      itemType: target.itemType,
    };
  };

  const handleQuickAddSimilar = async (sim: PromptGalleryListItem) => {
    if (quickAddingId === sim.id) return;
    setQuickAddingId(sim.id);
    setSaveError(null);
    try {
      await onAddToCanvas(buildPayloadForListItem(sim));
      setQuickAddedIds((prev) => ({ ...prev, [sim.id]: true }));
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : t`Failed to add to canvas, please try again later`,
      );
    } finally {
      setQuickAddingId((cur) => (cur === sim.id ? null : cur));
    }
  };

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

  const handleSubmitCopyrightReport = async () => {
    if (!reportContact.trim()) {
      setReportError(isZh ? "请填写联系邮箱或联系方式" : "Please enter your contact email");
      return;
    }
    setSubmittingReport(true);
    setReportError(null);
    try {
      await loomInspirationApi.submitCopyrightReport({
        itemId: item.id,
        reportType,
        contact: reportContact.trim(),
        proofUrl: reportProofUrl.trim() || undefined,
        note: reportNote.trim() || undefined,
      });
      setReportSubmitted(true);
    } catch (err) {
      setReportError(
        err instanceof Error
          ? err.message
          : isZh
            ? "提交失败，请稍后重试"
            : "Submission failed, please try again later",
      );
    } finally {
      setSubmittingReport(false);
    }
  };

  const isSaveMode = panelMode === "save";
  const isCopyrightMode = panelMode === "copyright";
  const isSubFormMode = isSaveMode || isCopyrightMode;

  return (
    <LoomAssetPreviewModal
      open
      itemKey={item.id}
      title={
        isSaveMode
          ? t`Save to Personal Library`
          : isCopyrightMode
            ? isZh
              ? "版权与署名反馈"
              : "Copyright & Attribution"
            : title
      }
      subtitleSpecs={
        isSaveMode
          ? [dimLabel || aspectLabel, t`Metadata pre-filled`].filter(Boolean)
          : isCopyrightMode
            ? [isZh ? "核实后 24 小时内人工处理" : "Reviewed manually within 24 hours"]
            : subtitleSpecs
      }
      categoryBadge={
        isSaveMode
          ? t`Save form`
          : isCopyrightMode
            ? isZh
              ? "版权反馈"
              : "Copyright"
            : categoryBadge
      }
      categoryBadgeVariant={isSubFormMode ? "pill" : "plain"}
      actionDock={isSubFormMode ? "top" : "bottom"}
      pinnedBody={!isSubFormMode}
      headerExtra={
        !isSubFormMode ? (
          <>
            <AssetTagPills tags={tags} limit={3} />
            <InlineFieldError message={saveError ? humanizeUiError(saveError) : null} />
          </>
        ) : undefined
      }
      stageMode="image"
      onPrev={isSubFormMode ? undefined : onPrev}
      onNext={isSubFormMode ? undefined : onNext}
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
            className="block max-h-[min(672px,84vh)] w-auto max-w-full object-contain"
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
        isSubFormMode ? (
          <AssetIconButton label={t`Back to details`} onClick={() => setPanelMode("detail")}>
            <ArrowLeft className="size-[18px]" />
          </AssetIconButton>
        ) : (
          <>
            <AssetIconButton
              label={isZh ? "用于聊天" : t`Use in chat`}
              disabled={attaching || addingCanvas}
              onClick={async () => {
                setAttaching(true);
                try {
                  await onRemix(buildPayload());
                } catch {
                  toast.error(
                    isZh
                      ? "未能附上参考图，请重试。"
                      : "Could not attach the reference image. Please try again.",
                  );
                } finally {
                  setAttaching(false);
                }
              }}
            >
              {attaching ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}
            </AssetIconButton>
            <button
              type="button"
              onClick={() => {
                setReportSubmitted(false);
                setReportError(null);
                setPanelMode("copyright");
              }}
              className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Flag className="size-3.5" />
              <span>{isZh ? "版权反馈" : "Copyright"}</span>
            </button>
          </>
        )
      }
      primaryAction={undefined}
      secondaryActions={
        isSubFormMode ? undefined : (
          <>
            <AssetSecondaryButton
              active={savedLibrary}
              disabled={savingLibrary}
              onClick={openSaveForm}
              className="py-2.5 text-body-sm"
            >
              {savedLibrary ? (
                <BookmarkCheck className="size-4 text-success" />
              ) : (
                <BookmarkPlus className="size-4" />
              )}
              <span>
                {savedLibrary
                  ? isZh
                    ? "已收藏到灵感库"
                    : t`Saved to library`
                  : isZh
                    ? "收藏到灵感库"
                    : t`Save to library`}
              </span>
            </AssetSecondaryButton>
            <AssetPrimaryButton
              disabled={addingCanvas || attaching}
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
                <LoaderCircle className="size-4 animate-spin" />
              ) : addedCanvas ? (
                <Check className="size-4" />
              ) : (
                <PlusSquare className="size-4" />
              )}
              <span>
                {addingCanvas
                  ? t`Adding to canvas…`
                  : addedCanvas
                    ? t`Added to canvas`
                    : t`Add to canvas`}
              </span>
            </AssetPrimaryButton>
          </>
        )
      }
      footerLeft={
        isSaveMode
          ? t`Access anytime in the Library from the left sidebar`
          : isCopyrightMode
            ? isZh
              ? "仅用于视觉灵感参考，版权归原作者所有"
              : "For visual reference only; copyright belongs to original creators"
            : undefined
      }
      footerRight={
        isSubFormMode ? (
          <button
            type="button"
            onClick={() => setPanelMode("detail")}
            className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>{t`Back to details`}</span>
          </button>
        ) : undefined
      }
    >
      {isCopyrightMode ? (
        reportSubmitted ? (
          <div className="flex flex-col gap-3">
            <AssetEditorialCard title={isZh ? "已收到反馈" : "Report Received"}>
              <p className="text-body leading-relaxed text-muted-foreground">
                {isZh
                  ? "感谢反馈！该条记录已进入人工核实队列（不会自动误删），我们将在 24 小时内核实并处理。"
                  : "Thank you. Your request has been queued for manual review and will be processed within 24 hours."}
              </p>
            </AssetEditorialCard>
            <AssetSecondaryButton onClick={() => setPanelMode("detail")} className="w-full">
              <span>{t`Back to details`}</span>
            </AssetSecondaryButton>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmitCopyrightReport();
            }}
            className="flex flex-col gap-3"
          >
            <AssetEditorialCard title={isZh ? "反馈类型" : "Request Type"}>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setReportType("claim")}
                  className={`rounded-lg border px-3 py-2 text-label font-medium transition-colors ${
                    reportType === "claim"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {isZh ? "认领署名 / 补出处" : "Claim Attribution"}
                </button>
                <button
                  type="button"
                  onClick={() => setReportType("takedown")}
                  className={`rounded-lg border px-3 py-2 text-label font-medium transition-colors ${
                    reportType === "takedown"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {isZh ? "版权方申请下架" : "Request Takedown"}
                </button>
              </div>
              <div className="mt-3 flex flex-col gap-2.5">
                <input
                  type="text"
                  value={reportContact}
                  onChange={(e) => setReportContact(e.target.value)}
                  placeholder={isZh ? "联系邮箱或联系方式（必填）" : "Contact email (required)"}
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-foreground outline-none focus:border-primary"
                />
                <input
                  type="text"
                  value={reportProofUrl}
                  onChange={(e) => setReportProofUrl(e.target.value)}
                  placeholder={
                    reportType === "claim"
                      ? isZh
                        ? "原作者主页或作品链接"
                        : "Original portfolio or work URL"
                      : isZh
                        ? "版权证明链接（可选）"
                        : "Proof of ownership URL (optional)"
                  }
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-foreground outline-none focus:border-primary"
                />
                <textarea
                  rows={3}
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  placeholder={isZh ? "补充说明（可选）" : "Additional notes (optional)"}
                  className="w-full resize-none rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-foreground outline-none focus:border-primary"
                />
              </div>
            </AssetEditorialCard>

            <InlineFieldError message={reportError ? humanizeUiError(reportError) : null} />

            <div className="flex flex-col gap-2">
              <AssetPrimaryButton type="submit" disabled={submittingReport}>
                {submittingReport ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <Flag className="size-4" />
                )}
                <span>
                  {submittingReport
                    ? isZh
                      ? "提交中…"
                      : "Submitting…"
                    : isZh
                      ? "提交人工核实"
                      : "Submit for Review"}
                </span>
              </AssetPrimaryButton>
              <AssetSecondaryButton
                disabled={submittingReport}
                onClick={() => setPanelMode("detail")}
                className="w-full"
              >
                <span>{t`Cancel and return`}</span>
              </AssetSecondaryButton>
            </div>
          </form>
        )
      ) : isSaveMode ? (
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
      ) : loadingSimilar || similarItems.length > 0 ? (
        /* Clean Borderless Infinite Masonry Waterfall directly on card surface */
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 pb-2.5">
            <span className="text-body-sm font-medium text-foreground">
              {t`Similar aesthetics`}
            </span>
          </div>

          <div className="rk-scroll flex-1 overflow-y-auto pe-1 pb-5">
            {loadingSimilar && similarItems.length === 0 ? (
              <InspirationMasonrySkeleton
                variant="similar"
                columns={2}
                itemsPerColumn={3}
                srLabel={t`Finding similar visual references…`}
              />
            ) : (
              <div className="grid grid-cols-2 items-start gap-2.5">
                {similarColumns.map((col, colIdx) => (
                  <div key={colIdx} className="flex min-w-0 flex-col gap-2.5">
                    {col.map((sim) => (
                      <SimilarMasonryTile
                        key={sim.id}
                        sim={sim}
                        isQuickAdding={quickAddingId === sim.id}
                        isQuickAdded={Boolean(quickAddedIds[sim.id])}
                        addLabel={t`Add to canvas`}
                        onSelect={() => onSelectItem?.(sim)}
                        onQuickAdd={() => {
                          void handleQuickAddSimilar(sim);
                        }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </LoomAssetPreviewModal>
  );
}
