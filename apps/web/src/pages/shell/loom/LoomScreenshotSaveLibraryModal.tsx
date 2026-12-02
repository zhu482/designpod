import { toast } from "@rakazo/ui-web";
import { BookmarkPlus, Loader2, Star } from "lucide-react";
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
  const [name, setName] = useState("");
  const [style, setStyle] = useState("");
  const [usage, setUsage] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [description, setDescription] = useState("");
  const [rating, setRating] = useState(0);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [spaces, setSpaces] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draft) return;
    setName(draft.defaultName);
    setStyle("");
    setUsage("");
    setSpaceId("");
    setTagsText("");
    setDescription("");
    setRating(0);
    setAutoAnalyze(draft.autoAnalyze);
    setError(null);
    let active = true;
    void fetch("/api/loom/library/spaces", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { spaces?: Array<{ id: string; name: string }> } | null) => {
        if (active && Array.isArray(data?.spaces)) {
          setSpaces(data.spaces.map((s) => ({ id: s.id, name: s.name })));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [draft]);

  if (!draft) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const base64 = draft.dataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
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
        ...(spaceId ? { spaceId } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(rating > 0 ? { rating } : {}),
        skipAutoAnalyze: !autoAnalyze,
      });
      toast.success(
        autoAnalyze ? "截图已存入资料库（AI 正在提炼标签与摘要）" : "截图已存入资料库",
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "存入资料库失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <LoomAssetPreviewModal
      open
      itemKey={draft.defaultName}
      title="保存到个人资料库"
      subtitleSpecs={[
        draft.width > 0 && draft.height > 0 ? `${draft.width} × ${draft.height}` : "",
        "屏幕截图",
      ].filter(Boolean)}
      categoryBadge="保存表单"
      stageBadgeLeft="屏幕截图"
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
      footerLeft="保存后可在左侧「资料库」随时复用"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
        <AssetEditorialCard
          title="素材档案信息"
          action={
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-label={`${star} 星`}
                  onClick={() => setRating((prev) => (prev === star ? 0 : star))}
                  className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Star
                    className={`size-3.5 ${
                      star <= rating ? "fill-amber-400 text-amber-500" : ""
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
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="给这张截图起个好找的名字"
                className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">视觉风格</span>
                <input
                  type="text"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder="如：极简·界面"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">适用用途</span>
                <input
                  type="text"
                  value={usage}
                  onChange={(e) => setUsage(e.target.value)}
                  placeholder="如：UI参考·问题反馈"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>
            </div>

            {spaces.length > 0 ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">存入空间</span>
                <select
                  value={spaceId}
                  onChange={(e) => setSpaceId(e.target.value)}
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
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="截图, 界面参考, 待修改"
                className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">说明 / 备注</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="记录这张截图的背景或想法，方便以后检索…"
                className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[12px] text-foreground">
              <input
                type="checkbox"
                checked={autoAnalyze}
                onChange={(e) => setAutoAnalyze(e.target.checked)}
                className="size-3.5 rounded accent-primary"
              />
              <span>保存后自动开启 AI 分析（自动补全标签与视觉提示词）</span>
            </label>
          </div>
        </AssetEditorialCard>

        {error ? (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <AssetPrimaryButton type="submit" disabled={saving}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <BookmarkPlus className="size-4" strokeWidth={1.8} />
            )}
            <span>{saving ? "正在保存到资料库…" : "确认保存到资料库"}</span>
          </AssetPrimaryButton>
          <AssetSecondaryButton disabled={saving} onClick={onClose} className="w-full">
            <span>取消</span>
          </AssetSecondaryButton>
        </div>
      </form>
    </LoomAssetPreviewModal>
  );
}
