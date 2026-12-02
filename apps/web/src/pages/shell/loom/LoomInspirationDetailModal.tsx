import type {
  InspirationItem,
  PromptGalleryItem,
  PromptGalleryListItem,
} from "@loom/contracts/inspiration";
import type { LoomPersonalAssetSpace } from "@loom/contracts/ipc";
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  Loader2,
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

const SOURCE_DISPLAY: Record<string, string> = {
  "sref-archive": "Sref Archive",
  designhint: "DesignHint",
  kajimelo: "Kajimelo",
  promptsgalleryai: "PromptsGallery",
  "east-asian-graphics-archive": "东亚平面档案",
  jimeng: "即梦",
};

function formatAspectLabel(aspect: string | null | undefined): string {
  if (!aspect) return "";
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect);
  if (!match) return aspect;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return aspect;
  const ratio = w / h;
  const orient = ratio >= 0.95 && ratio <= 1.05 ? "方图" : ratio < 1 ? "竖版" : "横版";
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
    (item.prompt ? item.prompt.slice(0, 32) : "灵感作品");
  const promptText = jimengFull?.prompt ?? fullLocal?.prompt ?? item.prompt ?? "";
  const descriptionText = fullLocal?.description?.trim() || "";
  const sourceLabel = SOURCE_DISPLAY[item.source] ?? item.source;
  const modelLabel = jimengFull?.model || fullLocal?.model || item.model || "";
  const authorLabel = jimengFull?.author?.name || fullLocal?.author || item.author || "";
  const categoryBadge = [item.style, item.purpose].filter(Boolean).join(" · ") || "灵感参考";
  const tags = fullLocal?.tags?.length ? fullLocal.tags : item.tags;
  const rawImageUrl =
    jimengFull?.images?.[0]?.url ||
    fullLocal?.imageUrls?.[0] ||
    item.thumbnailUrl ||
    "";
  const previewSrc = resolveInspirationImageUrl(item.thumbnailUrl || rawImageUrl);
  const externalUrl = jimengFull?.sourceUrl || fullLocal?.url || item.url;

  const imgW = jimengFull?.images?.[0]?.width || naturalDim?.w || null;
  const imgH = jimengFull?.images?.[0]?.height || naturalDim?.h || null;
  const dimLabel =
    imgW && imgH
      ? `${imgW} × ${imgH}`
      : item.aspect
        ? item.aspect.replace(":", " × ")
        : undefined;

  const stageBadgeLeft = [sourceLabel, modelLabel].filter(Boolean).join(" · ");
  const subtitleSpecs = [
    formatAspectLabel(item.aspect),
    authorLabel ? `作者 ${authorLabel}` : "",
    item.style && item.purpose ? item.style : "",
  ].filter(Boolean);

  const openSaveForm = () => {
    const prefillTags = [...new Set([sourceLabel, ...tags].filter(Boolean))];
    const prefillDesc =
      descriptionText ||
      [
        `来源：${sourceLabel}`,
        authorLabel ? `作者：${authorLabel}` : "",
        modelLabel ? `模型：${modelLabel}` : "",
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
      setSaveError(err instanceof Error ? err.message : "保存到素材库失败，请稍后重试");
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
      title={isSaveMode ? "保存到个人素材库" : title}
      subtitleSpecs={
        isSaveMode
          ? [sourceLabel, dimLabel || formatAspectLabel(item.aspect), "已自动预填元数据"].filter(Boolean)
          : subtitleSpecs
      }
      categoryBadge={isSaveMode ? "保存表单" : categoryBadge}
      stageBadgeLeft={stageBadgeLeft}
      stageBadgeRight={dimLabel}
      stageMode="image"
      onPrev={isSaveMode ? undefined : onPrev}
      onNext={isSaveMode ? undefined : onNext}
      prevLabel="上一张灵感 (←)"
      nextLabel="下一张灵感 (→)"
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
            暂无预览图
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
          <AssetIconButton label="返回灵感详情" onClick={() => setPanelMode("detail")}>
            <ArrowLeft className="size-[18px]" strokeWidth={1.8} />
          </AssetIconButton>
        ) : (
          <AssetIconButton label="不感兴趣 / 隐藏" onClick={() => onHide(item)}>
            <EyeOff className="size-[18px]" strokeWidth={1.8} />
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
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" strokeWidth={1.8} />
            )}
            <span>{remixing ? "正在带入画布与对话…" : "做同款 · 带入画布创作"}</span>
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
                  setSaveError(err instanceof Error ? err.message : "加入画布失败，请稍后重试");
                } finally {
                  setAddingCanvas(false);
                }
              }}
            >
              {addingCanvas ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : addedCanvas ? (
                <Check className="size-3.5 text-[#2E9E5B]" strokeWidth={2} />
              ) : (
                <PlusSquare className="size-3.5" strokeWidth={1.8} />
              )}
              <span>{addingCanvas ? "正在加入画布…" : addedCanvas ? "已加入画布" : "加入画布"}</span>
            </AssetSecondaryButton>
            <AssetSecondaryButton
              active={savedLibrary}
              disabled={savingLibrary}
              onClick={openSaveForm}
            >
              {savedLibrary ? (
                <BookmarkCheck className="size-3.5 text-[#2E9E5B]" strokeWidth={1.8} />
              ) : (
                <BookmarkPlus className="size-3.5" strokeWidth={1.8} />
              )}
              <span>{savedLibrary ? "已保存到素材库" : "保存到素材库"}</span>
            </AssetSecondaryButton>
          </>
        )
      }
      footerLeft={isSaveMode ? "保存后可在左侧「资料库」随时复用" : `外部灵感来源 · ${sourceLabel}`}
      footerRight={
        isSaveMode ? (
          <button
            type="button"
            onClick={() => setPanelMode("detail")}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.8} />
            <span>返回详情</span>
          </button>
        ) : externalUrl ? (
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-foreground transition-colors hover:underline"
          >
            <span>在原站点查看</span>
            <ExternalLink className="size-3.5" strokeWidth={1.8} />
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
            title="素材档案信息"
            action={
              <div className="flex items-center gap-0.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`${star} 星`}
                    onClick={() => setRatingDraft(ratingDraft === star ? 0 : star)}
                    className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Star
                      className={`size-3.5 ${
                        star <= ratingDraft ? "fill-[#F0B699] text-[#C47000]" : ""
                      }`}
                    />
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">素材名称</span>
                <input
                  type="text"
                  required
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder="给这张参考图起个好找的名字"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">视觉风格</span>
                  <input
                    type="text"
                    value={styleDraft}
                    onChange={(e) => setStyleDraft(e.target.value)}
                    placeholder="如：复古·印刷"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">适用用途</span>
                  <input
                    type="text"
                    value={usageDraft}
                    onChange={(e) => setUsageDraft(e.target.value)}
                    placeholder="如：海报·品牌"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>
              </div>

              {spaces.length > 1 ? (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">存入空间</span>
                  <select
                    value={spaceIdDraft}
                    onChange={(e) => setSpaceIdDraft(e.target.value)}
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  >
                    <option value="">默认空间</option>
                    {spaces.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                  标签（逗号分隔）
                </span>
                <input
                  type="text"
                  value={tagsDraft}
                  onChange={(e) => setTagsDraft(e.target.value)}
                  placeholder="平面设计, 海报, 构图参考"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">说明 / 备注</span>
                <textarea
                  rows={2}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="记录为什么收藏这张图，方便以后检索…"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                  提示词 Prompt（将同步保存为复刻提示词）
                </span>
                <textarea
                  rows={3}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder="可留空或编辑提示词…"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[12.5px] leading-relaxed text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>
            </div>
          </AssetEditorialCard>

          {saveError ? (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
              {saveError}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <AssetPrimaryButton type="submit" disabled={savingLibrary}>
              {savingLibrary ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <BookmarkPlus className="size-4" strokeWidth={1.8} />
              )}
              <span>{savingLibrary ? "正在保存原图与档案…" : "确认保存到素材库"}</span>
            </AssetPrimaryButton>
            <AssetSecondaryButton
              disabled={savingLibrary}
              onClick={() => setPanelMode("detail")}
              className="w-full"
            >
              <span>取消并返回详情</span>
            </AssetSecondaryButton>
          </div>
        </form>
      ) : (
        <>
          {saveError ? (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
              {saveError}
            </p>
          ) : null}

          {/* Editorial Prompt Card */}
          <AssetEditorialCard
            title={
              item.source === "east-asian-graphics-archive" ? "策展说明 / 摘要" : "提示词 Prompt"
            }
            action={
              <button
                type="button"
                disabled={!promptText}
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[12px] font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] transition-colors hover:bg-muted disabled:opacity-40"
              >
                {copied ? (
                  <Check className="size-3.5 text-[#2E9E5B]" strokeWidth={2} />
                ) : (
                  <Copy className="size-3.5" strokeWidth={1.8} />
                )}
                <span>{copied ? "已复制" : "复制"}</span>
              </button>
            }
          >
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted-foreground text-pretty">
              {loadingDetail && !promptText
                ? "正在加载提示词…"
                : promptText || "该灵感暂未附带文字提示词"}
            </p>
          </AssetEditorialCard>

          {/* Tags */}
          <AssetTagPills tags={tags} limit={12} />
        </>
      )}
    </LoomAssetPreviewModal>
  );
}
