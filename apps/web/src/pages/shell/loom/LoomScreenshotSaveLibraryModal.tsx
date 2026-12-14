import { Checkbox, humanizeUiError, InlineFieldError, toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Bookmark as BookmarkPlus, LoaderCircle, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import {
  AssetEditorialCard,
  AssetPrimaryButton,
  AssetSecondaryButton,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

export interface ScreenshotLibraryDraft {
  dataUrl: string;
  width: number;
  height: number;
  defaultName: string;
  autoAnalyze: boolean;
}

export interface LoomScreenshotSaveLibraryModalProps {
  draft: ScreenshotLibraryDraft | null;
  onClose: () => void;
}

export function LoomScreenshotSaveLibraryModal({
  draft,
  onClose,
}: LoomScreenshotSaveLibraryModalProps) {
  const { t } = useLingui();
  const [name, setName] = useState("");
  const [style, setStyle] = useState("");
  const [usage, setUsage] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [description, setDescription] = useState("");
  const [rating, setRating] = useState(0);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draft) return;
    setName(draft.defaultName);
    setStyle("");
    setUsage("");
    setTagsText("");
    setDescription("");
    setRating(0);
    setAutoAnalyze(draft.autoAnalyze);
    setError(null);
  }, [draft]);

  if (!draft) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const base64 = draft.dataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T.Z]/g, "")
        .slice(0, 14);
      const tags = tagsText
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      await loomPersonalAssetsApi.create({
        name: name.trim() || draft.defaultName,
        kind: "image",
        filename: `screenshot-${stamp}.png`,
        mime: "image/png",
        base64,
        ...(style.trim() ? { style: style.trim() } : {}),
        ...(usage.trim() ? { usage: usage.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(rating > 0 ? { rating } : {}),
        skipAutoAnalyze: !autoAnalyze,
      });
      toast.success(
        autoAnalyze
          ? t`Screenshot saved to Library (AI is extracting tags and summary)`
          : t`Screenshot saved to Library`,
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t`Failed to save to Library. Please try again later.`,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <LoomAssetPreviewModal
      open
      itemKey={draft.defaultName}
      title={t`Save to Personal Library`}
      subtitleSpecs={[
        draft.width > 0 && draft.height > 0 ? `${draft.width} × ${draft.height}` : "",
        t`Screenshot`,
      ].filter(Boolean)}
      categoryBadge={t`Save Form`}
      stageBadgeLeft={t`Screenshot`}
      stageBadgeRight={
        draft.width > 0 && draft.height > 0 ? `${draft.width} × ${draft.height}` : undefined
      }
      stageMode="image"
      allowZoom
      allowFullscreen
      onClose={() => {
        if (!saving) onClose();
      }}
      stageContent={
        <img
          src={draft.dataUrl}
          alt={name || draft.defaultName}
          draggable={false}
          className="block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
        />
      }
      fullscreenContent={
        <img
          src={draft.dataUrl}
          alt={name || draft.defaultName}
          draggable={false}
          className="block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
        />
      }
      footerLeft={t`Saved items can be reused anytime from Library in the left sidebar`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
        <AssetEditorialCard
          title={t`Asset Details`}
          action={
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-label={t`${star} stars`}
                  onClick={() => setRating((prev) => (prev === star ? 0 : star))}
                  className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Star
                    className={`size-3.5 ${star <= rating ? "fill-amber-400 text-amber-500" : ""}`}
                  />
                </button>
              ))}
            </div>
          }
        >
          <div className="flex flex-col gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">{t`Asset Name`}</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t`Give this screenshot a memorable name`}
                className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Visual Style`}</span>
                <input
                  type="text"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder={t`e.g. Minimal · UI`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Intended Use`}</span>
                <input
                  type="text"
                  value={usage}
                  onChange={(e) => setUsage(e.target.value)}
                  placeholder={t`e.g. UI Reference · Bug Report`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">
                {t`Tags (comma-separated)`}
              </span>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder={t`screenshot, UI reference, todo`}
                className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">{t`Notes / Description`}</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t`Note the context or ideas for this screenshot to find it later…`}
                className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-label text-foreground">
              <Checkbox
                checked={autoAnalyze}
                onCheckedChange={(checked) => setAutoAnalyze(Boolean(checked))}
              />
              <span>{t`Auto-run AI analysis after saving (generates tags & visual prompts)`}</span>
            </label>
          </div>
        </AssetEditorialCard>

        <InlineFieldError message={error ? humanizeUiError(error) : null} />

        <div className="flex flex-col gap-2">
          <AssetPrimaryButton type="submit" disabled={saving}>
            {saving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <BookmarkPlus className="size-4" />
            )}
            <span>{saving ? t`Saving to Library…` : t`Save to Library`}</span>
          </AssetPrimaryButton>
          <AssetSecondaryButton disabled={saving} onClick={onClose} className="w-full">
            <span>{t`Cancel`}</span>
          </AssetSecondaryButton>
        </div>
      </form>
    </LoomAssetPreviewModal>
  );
}
